import * as THREE from 'three';
import { WeaponId } from '../../../shared/weapons';

export type ExtendedWeaponAudioId = WeaponId | 'deagle' | 'dmr' | 'lmg';

/**
 * Studio-Grade Procedural Web Audio FPS Sound Engine (Valorant / Apex / CS2 Inspired):
 * - Master Bus: [Dry + Reverb] -> DynamicsCompressor Limiter -> MasterGain -> Destination
 * - Procedural Container-Yard Stereo Reverb (0.62s slapback reflections + 240Hz HPF / 3.6kHz LPF)
 * - Pre-generated 2.0s White & Pink Noise Buffers played from random offsets (zero mechanical repetition)
 * - Soft-clip & Hard-clip WaveShaper Saturation curves (`Math.tanh`)
 * - 3D Spatial Audio Bus: Distance Attenuation + StereoPannerNode + Air-Absorption Lowpass + Distance Reverb Send
 * - Multi-layered Ballistic Weapons, Hero Skills (all 25+ events), Combat Feedback, Surface-Aware Footsteps/Slides
 * - Immersion Layer: Subtle Container-Yard Wind Bed, Low-HP Heartbeat (< 25 HP), Final 10s Countdown Ticks
 * - Strictly ZERO 8-bit square beeps, ZERO Mario-coin arpeggios, ZERO naked oscillator slides.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private reverbSend: GainNode | null = null;
  private reverbHp: BiquadFilterNode | null = null;
  private reverbConnected = false;
  private lowPowerMode = false;
  private whiteNoise: AudioBuffer | null = null;
  private pinkNoise: AudioBuffer | null = null;
  private softClipCurve: Float32Array<ArrayBuffer> | null = null;
  private hardClipCurve: Float32Array<ArrayBuffer> | null = null;
  private volume = 0.72;

  // Ambient container-yard outdoor bed (subtle filtered stereo wind + industrial hum)
  private ambientGain: GainNode | null = null;
  private ambientStarted = false;
  private ambientActive = false;

  // Low-HP Heartbeat & 10-second Match Countdown Tension state
  private heartbeatAccum = 0;
  private lastCountdownSec = -1;
  private lastImpactAudioMs = 0;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Master Signal Chain: [Dry + Reverb] -> DynamicsCompressor Limiter -> MasterGain -> Destination
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -9;
      compressor.knee.value = 12;
      compressor.ratio.value = 6.5;
      compressor.attack.value = 0.002;
      compressor.release.value = 0.13;

      const masterGain = ctx.createGain();
      masterGain.gain.value = this.volume;

      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);

      // Procedural Container-Yard Reverb Bus (HPF 240Hz + LPF 3600Hz to keep low-end tight)
      const reverbSend = ctx.createGain();
      reverbSend.gain.value = 0.44;

      const revHp = ctx.createBiquadFilter();
      revHp.type = 'highpass';
      revHp.frequency.value = 240;

      const revLp = ctx.createBiquadFilter();
      revLp.type = 'lowpass';
      revLp.frequency.value = 3600;

      const convolver = ctx.createConvolver();
      convolver.buffer = this.createContainerYardIR(ctx);

      if (!this.lowPowerMode) {
        reverbSend.connect(revHp);
        this.reverbConnected = true;
      }
      revHp.connect(convolver);
      convolver.connect(revLp);
      revLp.connect(compressor);

      this.compressor = compressor;
      this.masterGain = masterGain;
      this.reverbSend = reverbSend;
      this.reverbHp = revHp;
      this.whiteNoise = this.createWhiteNoiseBuffer(ctx, 2.0);
      this.pinkNoise = this.createPinkNoiseBuffer(ctx, 2.0);
      this.softClipCurve = this.createSaturationCurve(2.8);
      this.hardClipCurve = this.createSaturationCurve(6.8);

      this.initAmbientBed(ctx, compressor, this.pinkNoise);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.syncAmbientGain();
  }

  public setVolume(v: number): void {
    this.volume = THREE.MathUtils.clamp(v, 0, 1);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    }
  }

  /**
   * Smoothly fades the subtle outdoor industrial container-yard ambience in during active matches
   * and fades it down in the Lobby.
   */
  public setAmbientActive(active: boolean): void {
    if (this.ambientActive === active) return;
    this.ambientActive = active;
    this.syncAmbientGain();
  }

  /**
   * Potato-PC Audio Mode: bypasses ConvolverNode FFT reverb & ambient wind bed
   * to free audio-thread CPU cycles on 2-core / low-end laptops while keeping punchy dry SFX.
   */
  public setLowPowerMode(lowPower: boolean): void {
    if (this.lowPowerMode === lowPower) return;
    this.lowPowerMode = lowPower;
    if (this.reverbSend && this.reverbHp) {
      if (lowPower && this.reverbConnected) {
        try {
          this.reverbSend.disconnect(this.reverbHp);
        } catch {
          // Already disconnected
        }
        this.reverbConnected = false;
      } else if (!lowPower && !this.reverbConnected) {
        this.reverbSend.connect(this.reverbHp);
        this.reverbConnected = true;
      }
    }
    this.syncAmbientGain();
  }

  private initAmbientBed(ctx: AudioContext, out: DynamicsCompressorNode, pink: AudioBuffer): void {
    if (this.ambientStarted) return;
    this.ambientStarted = true;

    const ambGain = ctx.createGain();
    ambGain.gain.value = 0.0001;
    ambGain.connect(out);
    this.ambientGain = ambGain;

    // Layer 1: Gentle outdoor shipping-yard breeze (slowly drifting bandpass pink noise)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = pink;
    windSrc.loop = true;

    const windBp = ctx.createBiquadFilter();
    windBp.type = 'bandpass';
    windBp.frequency.value = 340;
    windBp.Q.value = 1.6;

    const windLfo = ctx.createOscillator();
    windLfo.type = 'sine';
    windLfo.frequency.value = 0.11;
    const windLfoGain = ctx.createGain();
    windLfoGain.gain.value = 135;
    windLfo.connect(windLfoGain);
    windLfoGain.connect(windBp.frequency);

    const windLevel = ctx.createGain();
    windLevel.gain.value = 0.042;
    windSrc.connect(windBp);
    windBp.connect(windLevel);
    windLevel.connect(ambGain);

    // Layer 2: Distant low industrial port/yard rumble (deep warm floor)
    const airSrc = ctx.createBufferSource();
    airSrc.buffer = pink;
    airSrc.loop = true;
    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.value = 130;
    const airLevel = ctx.createGain();
    airLevel.gain.value = 0.055;
    airSrc.connect(airLp);
    airLp.connect(airLevel);
    airLevel.connect(ambGain);

    windSrc.start(0, Math.random() * 1.2);
    airSrc.start(0, Math.random() * 1.2);
    windLfo.start();
  }

  private syncAmbientGain(): void {
    if (!this.ctx || !this.ambientGain) return;
    const target = this.ambientActive && !this.lowPowerMode ? 1.0 : 0.0001;
    this.ambientGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.35);
  }

  /**
   * Drives subtle Low-HP Heartbeat (< 25 HP) and Final 10-Second Match Countdown Ticks.
   * Safe to call every frame in GameApp.tick() with zero allocations when idle.
   */
  public updateMatchTension(
    dt: number,
    hp: number,
    alive: boolean,
    timeRemaining: number,
    countdownEnabled: boolean
  ): void {
    // 1. Low-HP biological double-thump heartbeat (< 25 HP)
    if (alive && hp > 0 && hp < 25) {
      const severity = THREE.MathUtils.clamp((25 - hp) / 20, 0.15, 1.0);
      const interval = THREE.MathUtils.lerp(0.86, 0.54, severity);
      this.heartbeatAccum += dt;
      if (this.heartbeatAccum >= interval) {
        this.heartbeatAccum = 0;
        this.playHeartbeatPulse(severity);
      }
    } else {
      this.heartbeatAccum = 0.45; // Fire quickly upon dropping below 25 HP
    }

    // 2. Final 10-second tactical countdown ticks
    if (countdownEnabled && timeRemaining > 0 && timeRemaining <= 10) {
      const sec = Math.ceil(timeRemaining);
      if (sec !== this.lastCountdownSec && sec >= 1 && sec <= 10) {
        this.lastCountdownSec = sec;
        this.playCountdownTick(sec);
      }
    } else {
      this.lastCountdownSec = -1;
    }
  }

  public playHeartbeatPulse(intensity = 0.65): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out, pink } = ready;
    const now = ctx.currentTime;
    const vol = 0.14 + THREE.MathUtils.clamp(intensity, 0, 1) * 0.22;

    // Lub (primary ventricular thump)
    this.playSubPunch(ctx, out, now, 62, 30, 0.14, vol, 'sine', true);
    this.playNoiseBurst(ctx, out, pink, now, 0.09, vol * 0.28, 'lowpass', 170, 75, 0.9, 0.008);
    // Dub (tighter secondary valve thump 150ms later)
    this.playSubPunch(ctx, out, now + 0.15, 72, 34, 0.11, vol * 0.72, 'sine', false);
  }

  public playCountdownTick(secondsLeft: number): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out, rev, white } = ready;
    const now = ctx.currentTime;
    const urgent = secondsLeft <= 3;

    // Tactile chronometer metallic tick + subtle resonant tension pulse (never 8-bit beep)
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(urgent ? 0.28 : 0.18, now);
    bus.connect(out);
    const send = ctx.createGain();
    send.gain.value = urgent ? 0.42 : 0.22;
    bus.connect(send);
    send.connect(rev);

    this.playMetalClack(ready, bus, now, urgent ? 2450 : 1850, 0.55, 0.022);
    this.playNoiseBurst(ctx, bus, white, now, 0.018, 0.24, 'bandpass', urgent ? 4200 : 3000, 1800, 4.0, 0.001);
    if (urgent) {
      this.playSubPunch(ctx, bus, now, 110, 48, 0.11, 0.55, 'sine', true);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(secondsLeft === 1 ? 880 : 659.25, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.24, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
      osc.connect(g);
      g.connect(bus);
      osc.start(now);
      osc.stop(now + 0.18);
    }
  }

  // ===========================================================================
  // PRE-GENERATED BUFFERS & DSP CURVES
  // ===========================================================================

  private createWhiteNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Paul Kellet's refined pink-noise filter for warm, full-bodied gunfire & impacts
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.14;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  private createContainerYardIR(ctx: AudioContext): AudioBuffer {
    const duration = 0.62;
    const sr = ctx.sampleRate;
    const length = Math.floor(sr * duration);
    const ir = ctx.createBuffer(2, length, sr);

    // Metallic shipping-container slapback reflections + fast open-air decay
    const reflections: Array<[number, number, number]> = [
      [0.015, 0.44, 0.34],
      [0.032, 0.28, 0.38],
      [0.056, 0.24, 0.19],
      [0.092, 0.15, 0.17],
      [0.145, 0.09, 0.08]
    ];

    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const t = i / sr;
        const env = Math.pow(1 - t / duration, 3.15);
        d[i] = (Math.random() * 2 - 1) * env * 0.32;
      }
      for (const [sec, gainL, gainR] of reflections) {
        const idx = Math.floor(sec * sr);
        const g = ch === 0 ? gainL : gainR;
        for (let k = 0; k < 24 && idx + k < length; k++) {
          d[idx + k] += (Math.random() * 2 - 1) * g * (1 - k / 24);
        }
      }
    }
    return ir;
  }

  private createSaturationCurve(drive: number): Float32Array<ArrayBuffer> {
    const n = 512;
    const curve = new Float32Array(new ArrayBuffer(n * 4));
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = Math.tanh(x * drive);
    }
    return curve;
  }

  private getReady(): {
    ctx: AudioContext;
    out: DynamicsCompressorNode;
    rev: GainNode;
    white: AudioBuffer;
    pink: AudioBuffer;
  } | null {
    if (!this.ctx || !this.compressor || !this.reverbSend || !this.whiteNoise || !this.pinkNoise) {
      return null;
    }
    if (this.ctx.state !== 'running') return null;
    return {
      ctx: this.ctx,
      out: this.compressor,
      rev: this.reverbSend,
      white: this.whiteNoise,
      pink: this.pinkNoise
    };
  }

  // ===========================================================================
  // ACOUSTIC ROUTING & SYNTHESIS PRIMITIVES
  // ===========================================================================

  private createSpatialBus(
    ready: NonNullable<ReturnType<AudioEngine['getReady']>>,
    distance: number,
    pan: number,
    baseVol: number,
    reverbAmt = 0.25,
    maxDist = 56
  ): GainNode | null {
    const { ctx, out, rev } = ready;
    const isLocal = distance <= 0.15;
    const att = isLocal ? 1.0 : Math.max(0, 1 / (1 + distance * 0.082)) * Math.max(0, 1 - distance / maxDist);
    if (!isLocal && att < 0.022) return null;

    const now = ctx.currentTime;
    const input = ctx.createGain();
    input.gain.setValueAtTime(baseVol * att, now);

    let chain: AudioNode = input;

    // Air-absorption distance lowpass (far gunshots/skills lose harsh top-end naturally)
    if (!isLocal && distance > 4.5) {
      const airLp = ctx.createBiquadFilter();
      airLp.type = 'lowpass';
      const cutoff = THREE.MathUtils.clamp(16500 / (1 + distance * 0.155), 1350, 15500);
      airLp.frequency.setValueAtTime(cutoff, now);
      chain.connect(airLp);
      chain = airLp;
    }

    if (!isLocal && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(THREE.MathUtils.clamp(pan, -0.92, 0.92), now);
      chain.connect(panner);
      chain = panner;
    }

    chain.connect(out);

    // Distant sounds sit deeper in the container-yard reverb tail
    const effectiveRev = isLocal ? reverbAmt : Math.min(0.88, reverbAmt + distance * 0.013);
    if (effectiveRev > 0.01) {
      const send = ctx.createGain();
      send.gain.setValueAtTime(effectiveRev, now);
      chain.connect(send);
      send.connect(rev);
    }

    return input;
  }

  private playNoiseBurst(
    ctx: AudioContext,
    dest: AudioNode,
    buffer: AudioBuffer,
    startTime: number,
    duration: number,
    gainPeak: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    q = 1.0,
    attackSec = 0.002,
    saturate: 'none' | 'soft' | 'hard' = 'none'
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const offset = Math.random() * Math.max(0.05, buffer.duration - duration - 0.05);

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, startTime);
    filter.frequency.setValueAtTime(Math.max(25, freqStart), startTime);
    if (Math.abs(freqEnd - freqStart) > 1) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(25, freqEnd), startTime + duration);
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + Math.min(attackSec, duration * 0.35));
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

    src.connect(filter);
    if (saturate !== 'none' && this.softClipCurve && this.hardClipCurve) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = saturate === 'hard' ? this.hardClipCurve : this.softClipCurve;
      filter.connect(shaper);
      shaper.connect(gain);
    } else {
      filter.connect(gain);
    }
    gain.connect(dest);

    src.start(startTime, offset, duration + 0.02);
  }

  private playSubPunch(
    ctx: AudioContext,
    dest: AudioNode,
    startTime: number,
    freqStart: number,
    freqEnd: number,
    duration: number,
    gainPeak: number,
    type: OscillatorType = 'sine',
    saturate = false
  ): void {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(18, freqEnd), startTime + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

    if (saturate && this.softClipCurve) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = this.softClipCurve;
      osc.connect(shaper);
      shaper.connect(gain);
    } else {
      osc.connect(gain);
    }
    gain.connect(dest);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.015);
  }

  /**
   * Realistic gunmetal latch / bolt / slide clack built from high-Q resonant bandpass noise
   * + tiny low body thunk (zero 8-bit square waves!).
   */
  private playMetalClack(
    ready: NonNullable<ReturnType<AudioEngine['getReady']>>,
    dest: AudioNode,
    time: number,
    centerFreq: number,
    vol: number,
    duration = 0.036
  ): void {
    const { ctx, white } = ready;
    const jitter = 0.93 + Math.random() * 0.14;
    const f = centerFreq * jitter;
    // Primary metallic impact resonance
    this.playNoiseBurst(ctx, dest, white, time, duration, vol, 'bandpass', f * 1.4, f * 0.72, 4.8, 0.001);
    // High steel harmonic shimmer
    this.playNoiseBurst(ctx, dest, white, time, duration * 0.55, vol * 0.65, 'bandpass', f * 3.1, f * 2.4, 7.5, 0.001);
    // Short physical receiver thunk
    this.playSubPunch(ctx, dest, time, f * 0.3, f * 0.14, 0.022, vol * 0.36, 'triangle');
  }

  /**
   * Subtle spent brass casing / shotgun hull clink hitting ground after local gunfire.
   */
  private playShellCasingDrop(
    ready: NonNullable<ReturnType<AudioEngine['getReady']>>,
    time: number,
    isShotgunHull = false
  ): void {
    const { ctx, out, white } = ready;
    const j = 0.88 + Math.random() * 0.24;
    if (isShotgunHull) {
      // Hollow plastic+brass 12-gauge hull bounce
      this.playNoiseBurst(ctx, out, white, time, 0.028, 0.045, 'bandpass', 1800 * j, 1100 * j, 5.5, 0.001);
      this.playNoiseBurst(ctx, out, white, time + 0.075, 0.02, 0.025, 'bandpass', 2100 * j, 1400 * j, 6.0, 0.001);
    } else {
      // Crisp tiny brass clink-tink
      this.playNoiseBurst(ctx, out, white, time, 0.022, 0.038, 'bandpass', 5800 * j, 4900 * j, 11.0, 0.001);
      this.playNoiseBurst(ctx, out, white, time + 0.068, 0.016, 0.022, 'bandpass', 6400 * j, 5400 * j, 12.0, 0.001);
    }
  }

  // ===========================================================================
  // WEAPON FIRE (ALL ARSENAL PROFILES — LAYERED BALLISTIC + MECHANICAL + REVERB)
  // ===========================================================================

  public playWeaponFire(weaponId: ExtendedWeaponAudioId, distance = 0, pan = 0): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, white, pink, out } = ready;
    const now = ctx.currentTime;
    const isLocal = distance <= 0.15;
    const j = 0.95 + Math.random() * 0.1; // Natural per-shot pitch variation

    if (weaponId === 'railgun') {
      const bus = this.createSpatialBus(ready, distance, pan, 0.74, 0.54, 88);
      if (!bus) return;
      // 1. Razor electromagnetic crack transient
      this.playNoiseBurst(ctx, bus, white, now, 0.046, 0.96, 'highpass', 2500 * j, 1150, 1.0, 0.001, 'hard');
      // 2. Massive sub-drop + FM harmonic core
      this.playSubPunch(ctx, bus, now, 185 * j, 32, 0.36, 0.96, 'sine', true);
      const carrier = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modGain = ctx.createGain();
      const cGain = ctx.createGain();
      carrier.type = 'sawtooth';
      carrier.frequency.setValueAtTime(540 * j, now);
      carrier.frequency.exponentialRampToValueAtTime(76, now + 0.3);
      mod.type = 'sine';
      mod.frequency.setValueAtTime(295, now);
      mod.frequency.exponentialRampToValueAtTime(42, now + 0.3);
      modGain.gain.setValueAtTime(360, now);
      modGain.gain.exponentialRampToValueAtTime(12, now + 0.3);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3600, now);
      lp.frequency.exponentialRampToValueAtTime(420, now + 0.33);
      cGain.gain.setValueAtTime(0.42, now);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      mod.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(lp);
      lp.connect(cGain);
      cGain.connect(bus);
      mod.start(now);
      carrier.start(now);
      mod.stop(now + 0.36);
      carrier.stop(now + 0.36);
      // 3. Ionized plasma crackle tail
      this.playNoiseBurst(ctx, bus, pink, now + 0.015, 0.4, 0.56, 'bandpass', 3700, 920, 1.4, 0.008);
      return;
    }

    if (weaponId === 'm870') {
      const bus = this.createSpatialBus(ready, distance, pan, 0.84, 0.46, 68);
      if (!bus) return;
      // 1. Heavy 12-gauge chest-slam sub boom
      this.playSubPunch(ctx, bus, now, 124 * j, 25, 0.2, 1.0, 'sine', true);
      // 2. Concussive hard-clipped transient crack
      this.playNoiseBurst(ctx, bus, white, now, 0.036, 0.92, 'bandpass', 2450 * j, 820, 0.8, 0.001, 'hard');
      // 3. Broad explosive blast roar
      this.playNoiseBurst(ctx, bus, pink, now, 0.28, 1.0, 'lowpass', 3200 * j, 210, 0.7, 0.002, 'soft');
      // 4. Crisp 2-stroke steel pump-action rack (chk-CHCK!) + hull clatter
      if (isLocal) {
        this.playNoiseBurst(ctx, out, white, now + 0.24, 0.075, 0.13, 'bandpass', 1750, 1100, 2.5, 0.005);
        this.playMetalClack(ready, out, now + 0.25, 1160, 0.24, 0.032);
        this.playNoiseBurst(ctx, out, white, now + 0.37, 0.065, 0.15, 'bandpass', 1200, 2250, 2.8, 0.004);
        this.playMetalClack(ready, out, now + 0.39, 1540, 0.28, 0.036);
        this.playShellCasingDrop(ready, now + 0.56, true);
      }
      return;
    }

    if (weaponId === 'awp') {
      const bus = this.createSpatialBus(ready, distance, pan, 0.9, 0.62, 95);
      if (!bus) return;
      // 1. Supersonic .338 whip crack (hard-clipped HPF)
      this.playNoiseBurst(ctx, bus, white, now, 0.042, 1.0, 'highpass', 2650 * j, 880, 0.7, 0.001, 'hard');
      // 2. Massive cannon sub-punch
      this.playSubPunch(ctx, bus, now, 138 * j, 23, 0.3, 1.0, 'sine', true);
      // 3. Resonant deep bark + rolling container-yard tail
      this.playNoiseBurst(ctx, bus, pink, now, 0.38, 0.96, 'bandpass', 1360 * j, 250, 0.65, 0.002, 'soft');
      this.playNoiseBurst(ctx, bus, pink, now + 0.04, 0.46, 0.45, 'lowpass', 740, 155, 0.6, 0.01);
      // 4. Crisp 3-stage steel bolt-action cycle (lift -> pull -> lock!) + brass drop
      if (isLocal) {
        this.playMetalClack(ready, out, now + 0.43, 1880, 0.22, 0.028);
        this.playNoiseBurst(ctx, out, white, now + 0.56, 0.09, 0.12, 'bandpass', 2150, 1280, 3.0, 0.006);
        this.playMetalClack(ready, out, now + 0.62, 1280, 0.24, 0.032);
        this.playNoiseBurst(ctx, out, white, now + 0.74, 0.07, 0.13, 'bandpass', 1420, 2450, 3.0, 0.005);
        this.playMetalClack(ready, out, now + 0.80, 1700, 0.27, 0.034);
        this.playShellCasingDrop(ready, now + 0.86, false);
      }
      return;
    }

    if (weaponId === 'mp5k') {
      const bus = this.createSpatialBus(ready, distance, pan, 0.58, 0.2, 50);
      if (!bus) return;
      // Tight, short, surgical high-RPM SMG snap (zero mud during 900 RPM bursts!)
      this.playSubPunch(ctx, bus, now, 218 * j, 62, 0.046, 0.76, 'triangle', true);
      this.playNoiseBurst(ctx, bus, white, now, 0.02, 0.74, 'bandpass', 3250 * j, 1450, 1.15, 0.001, 'soft');
      this.playNoiseBurst(ctx, bus, pink, now, 0.068, 0.68, 'bandpass', 1680 * j, 600, 0.95, 0.001, 'soft');
      if (isLocal) {
        this.playMetalClack(ready, bus, now + 0.015, 2450, 0.14, 0.017);
      }
      return;
    }

    if (weaponId === 'deagle') {
      const bus = this.createSpatialBus(ready, distance, pan, 0.82, 0.44, 72);
      if (!bus) return;
      // Thunderous .50 AE handcannon crack + heavy steel slide slam
      this.playNoiseBurst(ctx, bus, white, now, 0.034, 0.96, 'highpass', 2100 * j, 820, 0.85, 0.001, 'hard');
      this.playSubPunch(ctx, bus, now, 152 * j, 36, 0.14, 0.96, 'sine', true);
      this.playNoiseBurst(ctx, bus, pink, now, 0.22, 0.94, 'bandpass', 1180 * j, 300, 0.75, 0.002, 'soft');
      if (isLocal) {
        this.playMetalClack(ready, bus, now + 0.026, 1780, 0.24, 0.026);
        this.playShellCasingDrop(ready, now + 0.34, false);
      }
      return;
    }

    if (weaponId === 'dmr') {
      const bus = this.createSpatialBus(ready, distance, pan, 0.78, 0.38, 76);
      if (!bus) return;
      // Crisp 7.62 semi-auto marksman crack + sharp gas-piston snap
      this.playNoiseBurst(ctx, bus, white, now, 0.03, 0.94, 'highpass', 2550 * j, 980, 0.8, 0.001, 'hard');
      this.playSubPunch(ctx, bus, now, 148 * j, 38, 0.11, 0.92, 'sine', true);
      this.playNoiseBurst(ctx, bus, pink, now, 0.17, 0.9, 'bandpass', 1420 * j, 340, 0.8, 0.002, 'soft');
      if (isLocal) {
        this.playMetalClack(ready, bus, now + 0.02, 2050, 0.2, 0.022);
        this.playShellCasingDrop(ready, now + 0.32, false);
      }
      return;
    }

    if (weaponId === 'lmg') {
      const bus = this.createSpatialBus(ready, distance, pan, 0.76, 0.36, 70);
      if (!bus) return;
      // Heavy belt-fed suppressive thump + metallic feed-link clatter
      this.playNoiseBurst(ctx, bus, white, now, 0.028, 0.86, 'highpass', 2100 * j, 850, 0.85, 0.001, 'hard');
      this.playSubPunch(ctx, bus, now, 138 * j, 38, 0.095, 0.94, 'sine', true);
      this.playNoiseBurst(ctx, bus, pink, now, 0.15, 0.92, 'bandpass', 1120 * j, 320, 0.75, 0.002, 'soft');
      if (isLocal) {
        this.playMetalClack(ready, bus, now + 0.016, 1920, 0.22, 0.022);
        this.playMetalClack(ready, bus, now + 0.032, 2750, 0.12, 0.015);
      }
      return;
    }

    if (weaponId === 'p250') {
      const bus = this.createSpatialBus(ready, distance, pan, 0.64, 0.24, 54);
      if (!bus) return;
      // Snappy tactical 9mm pistol crack + crisp slide snap
      this.playSubPunch(ctx, bus, now, 225 * j, 58, 0.058, 0.8, 'sine', true);
      this.playNoiseBurst(ctx, bus, white, now, 0.024, 0.82, 'highpass', 2250 * j, 1100, 0.9, 0.001, 'hard');
      this.playNoiseBurst(ctx, bus, pink, now, 0.092, 0.76, 'bandpass', 1580 * j, 460, 0.85, 0.002, 'soft');
      if (isLocal) {
        this.playMetalClack(ready, bus, now + 0.024, 2180, 0.17, 0.02);
        this.playShellCasingDrop(ready, now + 0.34, false);
      }
      return;
    }

    // Default: M4A1 4-layer punchy tactical carbine
    const bus = this.createSpatialBus(ready, distance, pan, 0.73, 0.32, 65);
    if (!bus) return;
    // 1. Razor HPF muzzle crack (25ms)
    this.playNoiseBurst(ctx, bus, white, now, 0.025, 0.9, 'highpass', 2400 * j, 960, 0.8, 0.001, 'hard');
    // 2. Chest-thump Sub-punch (160 -> 44 Hz)
    this.playSubPunch(ctx, bus, now, 160 * j, 44, 0.072, 0.92, 'sine', true);
    // 3. Pink-noise gunpowder bark body
    this.playNoiseBurst(ctx, bus, pink, now, 0.128, 0.94, 'bandpass', 1340 * j, 390, 0.78, 0.002, 'soft');
    // 4. Crisp bolt-carrier metal snap + soft brass drop
    if (isLocal) {
      this.playMetalClack(ready, bus, now + 0.018, 2280, 0.16, 0.02);
      if (Math.random() < 0.45) {
        this.playShellCasingDrop(ready, now + 0.33, false);
      }
    }
  }

  /**
   * Subtle spatial bullet impact crack / concrete chip / flesh thud near camera.
   * Rate-limited so 8-pellet shotgun bursts never spam audio nodes.
   */
  public playBulletImpact(flesh: boolean, distance: number, pan: number): void {
    if (distance > 18) return;
    const perfNow = performance.now();
    if (perfNow - this.lastImpactAudioMs < 35) return;
    this.lastImpactAudioMs = perfNow;

    const ready = this.getReady();
    if (!ready) return;
    const { ctx, white, pink } = ready;
    const bus = this.createSpatialBus(ready, distance, pan, 0.36, 0.18, 19);
    if (!bus) return;
    const now = ctx.currentTime;
    const j = 0.9 + Math.random() * 0.2;

    if (flesh) {
      this.playSubPunch(ctx, bus, now, 130 * j, 48, 0.055, 0.45, 'sine');
      this.playNoiseBurst(ctx, bus, pink, now, 0.045, 0.35, 'lowpass', 720 * j, 220, 1.1, 0.002);
    } else {
      // Concrete/steel ricochet chip
      this.playNoiseBurst(ctx, bus, white, now, 0.042, 0.48, 'bandpass', 2900 * j, 1100 * j, 2.4, 0.001, 'soft');
      this.playSubPunch(ctx, bus, now, 220 * j, 85, 0.032, 0.28, 'triangle');
    }
  }

  // ===========================================================================
  // HITMARKER, HEADSHOT DINK, KILL CONFIRM & VALORANT-STYLE MULTI-KILL FANFARE
  // ===========================================================================

  public playHitmarker(headshot: boolean): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out, rev, white } = ready;
    const now = ctx.currentTime;
    const j = 0.96 + Math.random() * 0.08;

    if (!headshot) {
      // Tight, tactile non-fatiguing body hit tick + muted chest thud
      this.playNoiseBurst(ctx, out, white, now, 0.024, 0.28, 'bandpass', 2400 * j, 1100, 1.8, 0.001);
      this.playSubPunch(ctx, out, now, 420 * j, 150, 0.032, 0.19, 'triangle');
      return;
    }

    // Visceral helmet-crunch + crisp dual-harmonic metallic dink!
    this.playNoiseBurst(ctx, out, white, now, 0.046, 0.44, 'bandpass', 3900 * j, 1450, 1.4, 0.001, 'soft');
    this.playSubPunch(ctx, out, now, 285 * j, 92, 0.058, 0.3, 'sine');

    for (const [freq, amp, dur] of [
      [2520 * j, 0.23, 0.088],
      [3840 * j, 0.17, 0.115]
    ] as const) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.94, now + dur);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(amp, now + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      osc.connect(g);
      g.connect(out);
      g.connect(rev);
      osc.start(now);
      osc.stop(now + dur + 0.015);
    }
  }

  public playKillConfirm(): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out, rev, white } = ready;
    const now = ctx.currentTime;

    // Dark punchy Valorant-style kill confirmation: sub-thump + metallic resonance + filtered fifth
    this.playSubPunch(ctx, out, now, 118, 40, 0.17, 0.38, 'sine', true);
    this.playNoiseBurst(ctx, out, white, now, 0.036, 0.17, 'bandpass', 3200, 1800, 2.5, 0.002);

    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.24, now);
    bus.connect(out);
    const send = ctx.createGain();
    send.gain.value = 0.58;
    bus.connect(send);
    send.connect(rev);

    for (const [freq, delay, dur, amp] of [
      [587.33, 0, 0.25, 0.58],
      [880.0, 0.026, 0.32, 0.48],
      [1760.0, 0.026, 0.16, 0.15]
    ] as const) {
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3400, now + delay);
      lp.frequency.exponentialRampToValueAtTime(880, now + delay + dur);
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + delay);
      g.gain.setValueAtTime(0.0001, now + delay);
      g.gain.linearRampToValueAtTime(amp, now + delay + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0008, now + delay + dur);
      osc.connect(lp);
      lp.connect(g);
      g.connect(bus);
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.02);
    }
  }

  public playAnnouncerFanfare(tier: 'double' | 'triple' | 'quad' | 'rampage' | 'shutdown'): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out, rev, pink } = ready;
    const now = ctx.currentTime;

    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.34, now);
    bus.connect(out);
    const revGain = ctx.createGain();
    revGain.gain.value = 0.68;
    bus.connect(revGain);
    revGain.connect(rev);

    if (tier === 'shutdown') {
      // Heavy cinematic power-down sub drop + metallic impact clang
      this.playSubPunch(ctx, bus, now, 132, 26, 0.5, 0.88, 'sine', true);
      this.playMetalClack(ready, bus, now, 760, 0.58, 0.095);
      this.playNoiseBurst(ctx, bus, pink, now, 0.38, 0.38, 'lowpass', 1450, 135, 1.0, 0.005);
      return;
    }

    // Dark-heroic Valorant-style detuned synth power chords (never bright major C-E-G arpeggios!)
    const motifs: Record<'double' | 'triple' | 'quad' | 'rampage', Array<[number, number, number]>> = {
      double: [
        [293.66, 0.0, 0.28], // D4
        [440.0, 0.078, 0.38] // A4 (dark power fifth)
      ],
      triple: [
        [293.66, 0.0, 0.24],
        [349.23, 0.072, 0.26], // F4 (minor third)
        [440.0, 0.145, 0.46]
      ],
      quad: [
        [293.66, 0.0, 0.24],
        [349.23, 0.068, 0.26],
        [440.0, 0.136, 0.32],
        [587.33, 0.205, 0.58] // D5 dark octave climax
      ],
      rampage: [
        [220.0, 0.0, 0.34],
        [261.63, 0.072, 0.32], // A minor brooding power stack
        [329.63, 0.144, 0.38],
        [440.0, 0.215, 0.62]
      ]
    };

    this.playSubPunch(ctx, bus, now, 96, 32, 0.38, 0.76, 'sine', true);

    for (const [freq, delay, dur] of motifs[tier]) {
      const t = now + delay;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2150, t);
      lp.frequency.exponentialRampToValueAtTime(480, t + dur);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.32, t + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);

      for (const detune of [-8, 8]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, t);
        osc.detune.setValueAtTime(detune, t);
        osc.connect(lp);
        osc.start(t);
        osc.stop(t + dur + 0.02);
      }

      lp.connect(g);
      g.connect(bus);
    }
  }

  // ===========================================================================
  // RELOAD (WEAPON-AWARE METALLIC MECHANICS), DRY FIRE & KNIFE
  // ===========================================================================

  public playReloadStage(stage: 'out' | 'in' | 'rack', weaponId?: WeaponId): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out, white, pink } = ready;
    const now = ctx.currentTime;

    if (weaponId === 'm870') {
      if (stage === 'in') {
        // 12-gauge shell thumb-shove into tubular magazine (shk-CLICK!)
        this.playNoiseBurst(ctx, out, white, now, 0.042, 0.15, 'bandpass', 1650, 920, 2.6, 0.004);
        this.playSubPunch(ctx, out, now + 0.015, 180, 68, 0.036, 0.18, 'triangle');
        this.playMetalClack(ready, out, now + 0.028, 1780, 0.24, 0.022);
      } else if (stage === 'rack') {
        // Heavy M870 pump-action cycle after filling tube
        this.playNoiseBurst(ctx, out, white, now, 0.07, 0.14, 'bandpass', 1700, 1080, 2.6, 0.004);
        this.playMetalClack(ready, out, now + 0.012, 1180, 0.25, 0.032);
        this.playNoiseBurst(ctx, out, white, now + 0.12, 0.065, 0.15, 'bandpass', 1200, 2300, 2.8, 0.004);
        this.playMetalClack(ready, out, now + 0.135, 1620, 0.29, 0.036);
      } else {
        this.playMetalClack(ready, out, now, 1480, 0.2, 0.024);
      }
      return;
    }

    const isPistol = weaponId === 'p250';
    const isHeavy = weaponId === 'awp';
    const pitchScale = isPistol ? 1.28 : isHeavy ? 0.8 : 1.0;

    if (stage === 'out') {
      // Magazine release catch click + polymer/steel slide-out friction
      this.playMetalClack(ready, out, now, 1750 * pitchScale, 0.21, 0.022);
      this.playNoiseBurst(ctx, out, pink, now + 0.016, 0.11, 0.14, 'bandpass', 960 * pitchScale, 520 * pitchScale, 2.1, 0.006);
    } else if (stage === 'in') {
      // Solid mag seating thump + crisp steel latch lock
      this.playSubPunch(ctx, out, now, 195 * pitchScale, 68, 0.048, 0.24, 'triangle');
      this.playNoiseBurst(ctx, out, white, now, 0.046, 0.15, 'bandpass', 1220 * pitchScale, 750, 2.2, 0.004);
      this.playMetalClack(ready, out, now + 0.024, 1440 * pitchScale, 0.26, 0.03);
    } else {
      // Charging handle / slide release pull-back & steel bolt slap (chk-CLACK!)
      this.playNoiseBurst(ctx, out, white, now, 0.065, 0.14, 'bandpass', 1800 * pitchScale, 2650 * pitchScale, 2.8, 0.004);
      this.playMetalClack(ready, out, now + 0.01, 1550 * pitchScale, 0.21, 0.026);
      this.playMetalClack(ready, out, now + 0.092, 1980 * pitchScale, 0.29, 0.036);
      this.playSubPunch(ctx, out, now + 0.092, 240 * pitchScale, 82, 0.034, 0.17, 'triangle');
    }
  }

  public playEmptyClick(): void {
    const ready = this.getReady();
    if (!ready) return;
    // Dry firing-pin steel click (zero 8-bit beep)
    this.playMetalClack(ready, ready.out, ready.ctx.currentTime, 2680, 0.23, 0.018);
  }

  public playImmuneDeflect(): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;
    const j = 0.94 + Math.random() * 0.12;
    // Subtle metallic spawn-shield deflect tick (distinct from flesh/armor hit)
    this.playMetalClack(ready, out, now, 2950 * j, 0.2, 0.028);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1180 * j, now);
    osc.frequency.exponentialRampToValueAtTime(640 * j, now + 0.065);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.075);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  public playKnifeSwing(heavy: boolean): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out, white, pink } = ready;
    const now = ctx.currentTime;
    const j = 0.92 + Math.random() * 0.16;
    const dur = heavy ? 0.22 : 0.135;

    // Blade slicing air swept bandpass whoosh
    this.playNoiseBurst(
      ctx,
      out,
      pink,
      now,
      dur,
      heavy ? 0.4 : 0.28,
      'bandpass',
      (heavy ? 500 : 820) * j,
      (heavy ? 2450 : 2850) * j,
      1.75,
      0.012
    );
    // Sharp cold steel edge glint
    this.playNoiseBurst(
      ctx,
      out,
      white,
      now + 0.018,
      dur * 0.65,
      heavy ? 0.15 : 0.1,
      'bandpass',
      4900 * j,
      3200 * j,
      6.4,
      0.008
    );
    if (heavy) {
      this.playSubPunch(ctx, out, now + 0.02, 145, 52, 0.11, 0.18, 'sine');
    }
  }

  // ===========================================================================
  // EXPLOSIONS, FOOTSTEPS, SLIDE, PICKUPS & DAMAGE TAKEN
  // ===========================================================================

  public playExplosion(distance = 0, pan = 0): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, white, pink } = ready;
    const bus = this.createSpatialBus(ready, distance, pan, 0.96, 0.64, 92);
    if (!bus) return;
    const now = ctx.currentTime;
    const j = 0.93 + Math.random() * 0.14;

    // 1. Massive concussive pressure drop
    this.playSubPunch(ctx, bus, now, 118 * j, 22, 0.58, 1.0, 'sine', true);
    // 2. Sharp shrapnel snap
    this.playNoiseBurst(ctx, bus, white, now, 0.068, 0.92, 'bandpass', 2650 * j, 620, 0.8, 0.002, 'hard');
    // 3. Rolling low-end debris rumble
    this.playNoiseBurst(ctx, bus, pink, now, 0.84, 1.0, 'lowpass', 1580 * j, 118, 0.7, 0.004, 'soft');
    // 4. Scattered shrapnel/metal debris ticks
    for (let i = 0; i < 4; i++) {
      const t = now + 0.11 + Math.random() * 0.34;
      this.playNoiseBurst(ctx, bus, white, t, 0.032, 0.15, 'bandpass', 1400 + Math.random() * 2200, 780, 3.8, 0.002);
    }
  }

  public playFootstep(onMetal: boolean): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out, white, pink } = ready;
    const now = ctx.currentTime;
    const j = 0.88 + Math.random() * 0.24;

    if (onMetal) {
      // Hollow steel catwalk deck thump + damped metallic plate clang
      this.playSubPunch(ctx, out, now, 178 * j, 62, 0.052, 0.115, 'triangle');
      this.playNoiseBurst(ctx, out, white, now, 0.066, 0.115, 'bandpass', 1060 * j, 760, 4.8, 0.002);
      this.playNoiseBurst(ctx, out, white, now + 0.006, 0.042, 0.062, 'bandpass', 2450 * j, 1900, 6.2, 0.002);
    } else {
      // Tactical boot on gritty concrete (heel thud + subtle gravel scuff)
      this.playSubPunch(ctx, out, now, 118 * j, 48, 0.045, 0.115, 'sine');
      this.playNoiseBurst(ctx, out, pink, now, 0.058, 0.105, 'bandpass', 470 * j, 240, 1.4, 0.003);
      this.playNoiseBurst(ctx, out, white, now + 0.012, 0.032, 0.038, 'bandpass', 1820 * j, 1100, 1.8, 0.003);
    }
  }

  public playRemoteFootstep(onMetal: boolean, distance: number, pan: number): void {
    if (distance >= 24) return;
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, white, pink } = ready;

    const falloff = Math.max(0, 1 - distance / 24);
    const att = falloff * falloff;
    if (att < 0.025) return;

    const bus = this.createSpatialBus(ready, distance, pan, 0.56 * att, onMetal ? 0.34 : 0.18, 26);
    if (!bus) return;
    const now = ctx.currentTime;
    const j = 0.88 + Math.random() * 0.24;

    if (onMetal) {
      this.playSubPunch(ctx, bus, now, 185 * j, 68, 0.056, 0.35, 'triangle');
      this.playNoiseBurst(ctx, bus, white, now, 0.075, 0.4, 'bandpass', 1120 * j, 780, 4.9, 0.002);
      this.playNoiseBurst(ctx, bus, white, now + 0.007, 0.045, 0.18, 'bandpass', 2500 * j, 1950, 6.2, 0.002);
    } else {
      this.playSubPunch(ctx, bus, now, 125 * j, 52, 0.048, 0.33, 'sine');
      this.playNoiseBurst(ctx, bus, pink, now, 0.068, 0.35, 'bandpass', 485 * j, 250, 1.5, 0.003);
    }
  }

  public playSlide(onMetal = false): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out, white, pink } = ready;
    const now = ctx.currentTime;
    const j = 0.94 + Math.random() * 0.12;

    // Knee-pad impact thud + surface-specific skid scrape
    this.playSubPunch(ctx, out, now, (onMetal ? 185 : 145) * j, 48, 0.095, 0.24, onMetal ? 'triangle' : 'sine');
    if (onMetal) {
      this.playNoiseBurst(ctx, out, white, now, 0.44, 0.22, 'bandpass', 2400 * j, 950, 3.4, 0.015);
      this.playNoiseBurst(ctx, out, pink, now, 0.42, 0.24, 'bandpass', 1200 * j, 360, 1.8, 0.012);
    } else {
      this.playNoiseBurst(ctx, out, pink, now, 0.44, 0.28, 'bandpass', 1180 * j, 250, 1.1, 0.015);
      this.playNoiseBurst(ctx, out, white, now + 0.02, 0.36, 0.13, 'bandpass', 2650 * j, 720, 1.8, 0.02);
    }
  }

  public playPickup(kind: 'health' | 'armor', distance = 0, pan = 0): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, white, pink } = ready;
    const bus = this.createSpatialBus(ready, distance, pan, 0.48, 0.28, 26);
    if (!bus) return;
    const now = ctx.currentTime;

    if (kind === 'health') {
      // Tactical pressurized Med-Stim latch + aerosol hiss + warm restorative swell (zero coin beeps!)
      this.playMetalClack(ready, bus, now, 2120, 0.3, 0.024);
      this.playNoiseBurst(ctx, bus, white, now + 0.014, 0.24, 0.28, 'highpass', 3400, 5800, 1.25, 0.01);
      this.playSubPunch(ctx, bus, now + 0.02, 195, 310, 0.24, 0.26, 'sine');
      this.playNoiseBurst(ctx, bus, pink, now + 0.03, 0.26, 0.18, 'bandpass', 520, 1280, 2.6, 0.02);
    } else {
      // Heavy ballistic kevlar armor plate lock-in + metallic velcro/strap snap + shield hum
      this.playSubPunch(ctx, bus, now, 172, 62, 0.085, 0.48, 'triangle');
      this.playMetalClack(ready, bus, now + 0.014, 1320, 0.46, 0.036);
      this.playMetalClack(ready, bus, now + 0.078, 1880, 0.4, 0.03);
      this.playNoiseBurst(ctx, bus, pink, now + 0.05, 0.26, 0.22, 'bandpass', 620, 1480, 2.6, 0.015);
    }
  }

  public playDamageTaken(armorHit: boolean): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out, white, pink } = ready;
    const now = ctx.currentTime;
    const j = 0.92 + Math.random() * 0.16;

    if (armorHit) {
      // Kevlar/ceramic armor plate impact crunch + metallic resonance
      this.playSubPunch(ctx, out, now, 168 * j, 52, 0.088, 0.38, 'triangle', true);
      this.playNoiseBurst(ctx, out, white, now, 0.062, 0.32, 'bandpass', 2250 * j, 750, 1.85, 0.001, 'soft');
      this.playMetalClack(ready, out, now, 1480 * j, 0.26, 0.028);
    } else {
      // Visceral low flesh chest thump + muffled breath punch
      this.playSubPunch(ctx, out, now, 98 * j, 32, 0.115, 0.46, 'sine', true);
      this.playNoiseBurst(ctx, out, pink, now, 0.09, 0.34, 'lowpass', 540 * j, 175, 0.9, 0.002);
    }
  }

  public playFlashTinnitus(durationMs = 2500, intensity = 1): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out, pink } = ready;
    const now = ctx.currentTime;
    const dur = THREE.MathUtils.clamp((durationMs / 1000) * 0.74, 0.65, 2.3);
    const amp = 0.088 * THREE.MathUtils.clamp(intensity, 0.35, 1);

    // Subtle concussive ear pressure dip + gentle high-frequency ringing decay (non-piercing)
    this.playNoiseBurst(ctx, out, pink, now, 0.45, 0.18 * intensity, 'lowpass', 240, 80, 0.8, 0.01);

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(4120, now);
    osc.frequency.linearRampToValueAtTime(3820, now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.045);
    g.gain.exponentialRampToValueAtTime(0.0005, now + dur);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  public playEmpDisrupt(): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, out, white, pink } = ready;
    const now = ctx.currentTime;
    // Personal visor static glitch + downward power-loss zap
    this.playSubPunch(ctx, out, now, 155, 30, 0.34, 0.45, 'sawtooth', true);
    this.playNoiseBurst(ctx, out, pink, now, 0.32, 0.25, 'bandpass', 1400, 220, 2.0, 0.005, 'soft');
    for (let i = 0; i < 4; i++) {
      const t = now + i * 0.062;
      this.playNoiseBurst(ctx, out, white, t, 0.045, 0.22, 'bandpass', 3500 - i * 520, 1180, 3.4, 0.002, 'hard');
    }
  }

  // ===========================================================================
  // ALL 25+ HERO SKILLS — CUSTOM MULTI-LAYERED MODERN TACTICAL FPS SOUND DESIGN
  // ===========================================================================

  public playSkillSfx(kind: string, distance = 0, pan = 0): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, white, pink } = ready;
    const now = ctx.currentTime;
    const j = 0.95 + Math.random() * 0.1;

    if (kind === 'pickup_health') {
      this.playPickup('health', distance, pan);
      return;
    }
    if (kind === 'pickup_armor') {
      this.playPickup('armor', distance, pan);
      return;
    }

    const bus = this.createSpatialBus(ready, distance, pan, 0.58, 0.34, 62);
    if (!bus) return;

    switch (kind) {
      // --- VANGUARD ---
      case 'dash': {
        // Compressed-air tactical thruster whoosh + chest air-punch
        this.playSubPunch(ctx, bus, now, 168 * j, 46, 0.13, 0.68, 'sine', true);
        this.playNoiseBurst(ctx, bus, pink, now, 0.23, 0.74, 'bandpass', 420 * j, 2200 * j, 1.3, 0.008);
        this.playNoiseBurst(ctx, bus, white, now + 0.025, 0.17, 0.34, 'bandpass', 2500 * j, 740, 1.5, 0.01);
        break;
      }

      case 'flash_bang': {
        // Concussive stun-grenade CRACK-BANG (metallic fuse pop + razor stun impulse + sub pressure)
        this.playMetalClack(ready, bus, now, 2850, 0.42, 0.02);
        this.playSubPunch(ctx, bus, now, 195 * j, 36, 0.19, 0.95, 'sine', true);
        this.playNoiseBurst(ctx, bus, white, now, 0.065, 1.0, 'highpass', 1850 * j, 620, 0.8, 0.001, 'hard');
        this.playNoiseBurst(ctx, bus, pink, now, 0.3, 0.84, 'bandpass', 1650 * j, 320, 0.8, 0.002, 'soft');
        break;
      }

      case 'adrenaline': {
        // Pneumatic stim-shot click + pressurized hiss + rising adrenaline pulse
        this.playMetalClack(ready, bus, now, 1950, 0.38, 0.024);
        this.playNoiseBurst(ctx, bus, white, now + 0.018, 0.28, 0.38, 'highpass', 2800, 5400, 1.4, 0.012);
        this.playSubPunch(ctx, bus, now + 0.025, 62, 148, 0.32, 0.58, 'sine', true);
        this.playSubPunch(ctx, bus, now + 0.18, 74, 118, 0.19, 0.44, 'sine');
        break;
      }

      case 'overdrive': {
        // Dual-detuned turbine mechanical spin-up + molten sub-drop roar + bolt clack
        this.playMetalClack(ready, bus, now, 1420, 0.42, 0.032);
        this.playSubPunch(ctx, bus, now, 144, 34, 0.45, 0.88, 'sine', true);
        this.playNoiseBurst(ctx, bus, pink, now, 0.55, 0.68, 'bandpass', 320, 2500, 1.8, 0.04, 'soft');
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(850, now);
        lp.frequency.exponentialRampToValueAtTime(2900, now + 0.4);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.24, now + 0.05);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
        for (const det of [-10, 10]) {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(112, now);
          osc.frequency.exponentialRampToValueAtTime(348, now + 0.4);
          osc.detune.setValueAtTime(det, now);
          osc.connect(lp);
          osc.start(now);
          osc.stop(now + 0.52);
        }
        lp.connect(g);
        g.connect(bus);
        break;
      }

      // --- AEGIS ---
      case 'barricade': {
        // Heavy hydraulic anchor THUD + steel lock + magnetic hex-shield unfurl
        this.playSubPunch(ctx, bus, now, 132, 32, 0.25, 0.88, 'sine', true);
        this.playMetalClack(ready, bus, now, 920, 0.58, 0.048);
        this.playNoiseBurst(ctx, bus, pink, now + 0.025, 0.36, 0.46, 'bandpass', 380, 1720, 2.4, 0.02);
        this.playSubPunch(ctx, bus, now + 0.035, 175, 355, 0.34, 0.28, 'triangle');
        break;
      }

      case 'nano_repair': {
        // High-tech nanite shimmer pulse + warm restorative low-mid harmonic hum
        this.playSubPunch(ctx, bus, now, 130, 196, 0.5, 0.34, 'sine');
        this.playNoiseBurst(ctx, bus, pink, now, 0.45, 0.22, 'bandpass', 480, 1150, 2.4, 0.04);
        for (let i = 0; i < 4; i++) {
          const t = now + i * 0.095;
          this.playNoiseBurst(ctx, bus, white, t, 0.11, 0.17, 'bandpass', 2200 + i * 520, 3500 + i * 380, 4.8, 0.015);
        }
        break;
      }

      case 'shockwave': {
        // Ground-shaking seismic slam + concrete shatter + pressure ring
        this.playSubPunch(ctx, bus, now, 110, 22, 0.5, 1.0, 'sine', true);
        this.playNoiseBurst(ctx, bus, pink, now, 0.44, 0.94, 'lowpass', 1850, 155, 0.8, 0.002, 'hard');
        this.playNoiseBurst(ctx, bus, white, now, 0.2, 0.52, 'bandpass', 2250, 500, 1.4, 0.002);
        for (let i = 0; i < 3; i++) {
          this.playNoiseBurst(ctx, bus, white, now + 0.08 + i * 0.055, 0.035, 0.18, 'bandpass', 1900 + i * 400, 900, 3.2, 0.002);
        }
        break;
      }

      case 'dome': {
        // Massive deep bass BWOOM + resonant energy dome expansion echoing into reverb
        const domeBus = this.createSpatialBus(ready, distance, pan, 0.68, 0.62, 75) ?? bus;
        this.playSubPunch(ctx, domeBus, now, 118, 28, 0.66, 0.98, 'sine', true);
        this.playNoiseBurst(ctx, domeBus, pink, now, 0.68, 0.6, 'bandpass', 260, 1450, 1.8, 0.03);
        for (const freq of [146.83, 220.0, 293.66]) {
          const osc = ctx.createOscillator();
          const lp = ctx.createBiquadFilter();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq * 0.84, now);
          osc.frequency.exponentialRampToValueAtTime(freq, now + 0.24);
          lp.type = 'lowpass';
          lp.frequency.value = 1250;
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(0.16, now + 0.05);
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
          osc.connect(lp);
          lp.connect(g);
          g.connect(domeBus);
          osc.start(now);
          osc.stop(now + 0.74);
        }
        break;
      }

      // --- SPECTRE (MING GAY KING) ---
      case 'cloak': {
        // Ghostly phase-out vacuum whisper (smooth LPF downward swoop + air vanish)
        this.playNoiseBurst(ctx, bus, pink, now, 0.38, 0.56, 'bandpass', 2000, 220, 2.3, 0.025);
        this.playNoiseBurst(ctx, bus, white, now, 0.22, 0.2, 'bandpass', 3600, 900, 3.5, 0.02);
        this.playSubPunch(ctx, bus, now, 225, 64, 0.3, 0.36, 'sine');
        break;
      }

      case 'cloak_break': {
        // Crisp plasma-glass phase shatter reappear snap
        this.playNoiseBurst(ctx, bus, white, now, 0.15, 0.48, 'bandpass', 3400, 880, 3.0, 0.002, 'soft');
        this.playNoiseBurst(ctx, bus, pink, now, 0.22, 0.4, 'bandpass', 420, 1850, 1.6, 0.006);
        this.playMetalClack(ready, bus, now, 3100, 0.28, 0.024);
        this.playSubPunch(ctx, bus, now, 145, 56, 0.13, 0.36, 'triangle');
        break;
      }

      case 'smoke': {
        // Pressurized canister POP + thick billowing gas hiss (0.75s)
        this.playSubPunch(ctx, bus, now, 185, 50, 0.095, 0.62, 'sine', true);
        this.playMetalClack(ready, bus, now, 1480, 0.38, 0.028);
        this.playNoiseBurst(ctx, bus, pink, now + 0.02, 0.76, 0.66, 'lowpass', 1500, 260, 0.9, 0.03);
        this.playNoiseBurst(ctx, bus, white, now + 0.02, 0.52, 0.3, 'bandpass', 2850, 1080, 1.4, 0.025);
        break;
      }

      case 'shadow_step': {
        // Dark dimensional rift tear: hollow air suction -> void bass arrival snap
        this.playNoiseBurst(ctx, bus, pink, now, 0.25, 0.58, 'bandpass', 240, 1950, 2.5, 0.08);
        this.playSubPunch(ctx, bus, now + 0.14, 170, 30, 0.28, 0.78, 'sine', true);
        this.playNoiseBurst(ctx, bus, white, now + 0.14, 0.14, 0.4, 'bandpass', 2700, 620, 2.0, 0.003, 'soft');
        break;
      }

      case 'phantom_hunt': {
        // Eerie predator dread: deep sub swell + haunted hollow wind + detuned dark drone
        const huntBus = this.createSpatialBus(ready, distance, pan, 0.64, 0.58, 70) ?? bus;
        this.playSubPunch(ctx, huntBus, now, 86, 32, 0.82, 0.88, 'sine', true);
        this.playNoiseBurst(ctx, huntBus, pink, now, 0.78, 0.5, 'bandpass', 980, 240, 2.9, 0.06);
        this.playNoiseBurst(ctx, huntBus, white, now + 0.05, 0.62, 0.18, 'bandpass', 2200, 720, 4.5, 0.08);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1100, now);
        lp.frequency.exponentialRampToValueAtTime(340, now + 0.74);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.22, now + 0.09);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
        for (const [fStart, fEnd, det] of [
          [233.08, 174.61, -9],
          [233.08, 174.61, 9]
        ] as const) {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(fStart, now);
          osc.frequency.exponentialRampToValueAtTime(fEnd, now + 0.68);
          osc.detune.setValueAtTime(det, now);
          osc.connect(lp);
          osc.start(now);
          osc.stop(now + 0.8);
        }
        lp.connect(g);
        g.connect(huntBus);
        break;
      }

      // --- PULSE ---
      case 'sonar_pulse': {
        // Authentic tactical recon sonar PING echoing across the container yard
        const sonarBus = this.createSpatialBus(ready, distance, pan, 0.52, 0.68, 65) ?? bus;
        this.playNoiseBurst(ctx, sonarBus, white, now, 0.085, 0.2, 'bandpass', 2600, 4400, 3.8, 0.005);
        for (const [freq, amp, dur] of [
          [1174.66, 0.28, 0.46],
          [2349.32, 0.11, 0.26],
          [587.33, 0.12, 0.36]
        ] as const) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(amp, now + 0.006);
          g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
          osc.connect(g);
          g.connect(sonarBus);
          osc.start(now);
          osc.stop(now + dur + 0.02);
        }
        break;
      }

      case 'emp_blast': {
        // High-voltage EMP detonation: heavy sub-drop + crackling electric arc discharge
        this.playSubPunch(ctx, bus, now, 178, 22, 0.5, 0.96, 'sine', true);
        this.playNoiseBurst(ctx, bus, white, now, 0.17, 0.78, 'bandpass', 4300, 800, 1.5, 0.002, 'hard');
        this.playNoiseBurst(ctx, bus, pink, now, 0.48, 0.68, 'lowpass', 1850, 175, 1.0, 0.004, 'soft');
        for (let i = 0; i < 4; i++) {
          const t = now + 0.04 + i * 0.058;
          this.playNoiseBurst(ctx, bus, white, t, 0.042, 0.36, 'bandpass', 3700 - i * 440, 1480, 4.2, 0.001, 'hard');
        }
        break;
      }

      case 'thruster_leap': {
        // Twin jump-jet ignition WHOOSH-ROAR + turbine kick
        this.playSubPunch(ctx, bus, now, 134 * j, 40, 0.28, 0.76, 'sine', true);
        this.playNoiseBurst(ctx, bus, pink, now, 0.46, 0.82, 'bandpass', 520, 2050, 1.0, 0.015, 'soft');
        this.playNoiseBurst(ctx, bus, white, now + 0.02, 0.34, 0.38, 'bandpass', 2250, 880, 1.4, 0.02);
        break;
      }

      case 'railgun_equip': {
        // Heavy mechanical rail lock + dual-harmonic electromagnetic capacitor charge whine
        this.playMetalClack(ready, bus, now, 1180, 0.5, 0.04);
        this.playMetalClack(ready, bus, now + 0.09, 1800, 0.44, 0.032);
        this.playNoiseBurst(ctx, bus, white, now + 0.04, 0.4, 0.24, 'bandpass', 920, 4400, 4.5, 0.05);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(620, now + 0.03);
        lp.frequency.exponentialRampToValueAtTime(3000, now + 0.44);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now + 0.03);
        g.gain.linearRampToValueAtTime(0.2, now + 0.15);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.47);
        for (const [f0, f1] of [
          [160, 760],
          [240, 1140]
        ] as const) {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(f0, now + 0.03);
          osc.frequency.exponentialRampToValueAtTime(f1, now + 0.44);
          osc.connect(lp);
          osc.start(now + 0.03);
          osc.stop(now + 0.5);
        }
        lp.connect(g);
        g.connect(bus);
        break;
      }

      // --- SPARK ---
      case 'sentry_deploy': {
        // Heavy tripod drop + 3-stage steel unfold clacks + servo targeting lock
        this.playSubPunch(ctx, bus, now, 148, 50, 0.13, 0.65, 'sine');
        this.playMetalClack(ready, bus, now, 1020, 0.46, 0.036);
        this.playMetalClack(ready, bus, now + 0.09, 1650, 0.4, 0.028);
        this.playMetalClack(ready, bus, now + 0.18, 2280, 0.34, 0.024);
        this.playNoiseBurst(ctx, bus, white, now + 0.22, 0.085, 0.16, 'bandpass', 2800, 3900, 6.2, 0.005);
        break;
      }

      case 'sentry_fire': {
        // Tight rapid mechanical auto-turret pop-clack
        this.playSubPunch(ctx, bus, now, 265 * j, 76, 0.042, 0.56, 'triangle', true);
        this.playNoiseBurst(ctx, bus, white, now, 0.038, 0.6, 'bandpass', 2450 * j, 960, 1.5, 0.001, 'soft');
        this.playMetalClack(ready, bus, now + 0.01, 2550, 0.25, 0.018);
        break;
      }

      case 'mine_blast': {
        // Proximity trigger snap + heavy shrapnel blast + metallic fragmentation ping
        this.playMetalClack(ready, bus, now, 3100, 0.42, 0.018);
        this.playExplosion(distance, pan);
        for (let i = 0; i < 3; i++) {
          this.playMetalClack(ready, bus, now + 0.07 + i * 0.065, 2200 + i * 550, 0.22, 0.024);
        }
        break;
      }

      case 'grapple': {
        // Pneumatic anchor THWUNK + taut steel cable high-speed zip
        this.playSubPunch(ctx, bus, now, 198 * j, 56, 0.11, 0.7, 'triangle', true);
        this.playMetalClack(ready, bus, now, 1580, 0.48, 0.032);
        this.playNoiseBurst(ctx, bus, white, now + 0.028, 0.36, 0.46, 'bandpass', 1420, 4400, 2.7, 0.015);
        break;
      }

      case 'orbital_strike': {
        // Sky-splitting plasma beam BWWWOOOOM + thunderous shockwave + seismic explosion
        const orbBus = this.createSpatialBus(ready, distance, pan, 0.84, 0.72, 95) ?? bus;
        this.playExplosion(distance, pan);
        this.playSubPunch(ctx, orbBus, now, 94, 20, 1.0, 1.0, 'sine', true);
        this.playNoiseBurst(ctx, orbBus, pink, now, 1.0, 0.86, 'bandpass', 1450, 210, 1.1, 0.02, 'hard');
        this.playNoiseBurst(ctx, orbBus, white, now + 0.035, 0.68, 0.48, 'bandpass', 3900, 920, 1.8, 0.02);
        // Resonant plasma sky-column roar
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1600, now);
        lp.frequency.exponentialRampToValueAtTime(180, now + 0.95);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.32, now + 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.98);
        for (const det of [-14, 14]) {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(128, now);
          osc.frequency.exponentialRampToValueAtTime(34, now + 0.92);
          osc.detune.setValueAtTime(det, now);
          osc.connect(lp);
          osc.start(now);
          osc.stop(now + 1.0);
        }
        lp.connect(g);
        g.connect(orbBus);
        break;
      }

      case 'barricade_blast': {
        // Directional hard-light shield shatter + heavy shockwave launch
        const blastBus = this.createSpatialBus(ready, distance, pan, 0.72, 0.56, 75) ?? bus;
        this.playSubPunch(ctx, blastBus, now, 165 * j, 34, 0.34, 0.94, 'sine', true);
        this.playNoiseBurst(ctx, blastBus, white, now, 0.16, 0.72, 'bandpass', 3400, 760, 1.8, 0.002, 'hard');
        this.playNoiseBurst(ctx, blastBus, pink, now + 0.015, 0.36, 0.62, 'lowpass', 1650, 220, 1.0, 0.004, 'soft');
        this.playMetalClack(ready, blastBus, now + 0.01, 2150, 0.44, 0.032);
        this.playMetalClack(ready, blastBus, now + 0.055, 2950, 0.28, 0.024);
        break;
      }

      case 'meteor_slam': {
        // Earth-shattering aerial slam: seismic sub-drop + concrete crack + steel resonance
        const slamBus = this.createSpatialBus(ready, distance, pan, 0.82, 0.64, 85) ?? bus;
        this.playSubPunch(ctx, slamBus, now, 118, 22, 0.68, 1.0, 'sine', true);
        this.playNoiseBurst(ctx, slamBus, pink, now, 0.56, 0.86, 'lowpass', 1720, 145, 1.1, 0.002, 'hard');
        this.playNoiseBurst(ctx, slamBus, white, now + 0.01, 0.24, 0.64, 'bandpass', 2450, 480, 1.6, 0.002, 'soft');
        for (let i = 0; i < 3; i++) {
          this.playMetalClack(ready, slamBus, now + 0.03 + i * 0.05, 860 + i * 380, 0.32, 0.03);
        }
        break;
      }

      case 'reactive_shield': {
        // Magnetic armor-break failsafe lock + warm blue hard-light deflection hum
        this.playMetalClack(ready, bus, now, 1340, 0.46, 0.032);
        this.playNoiseBurst(ctx, bus, white, now + 0.01, 0.22, 0.28, 'bandpass', 1600, 3200, 3.2, 0.01);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1600, now);
        lp.frequency.exponentialRampToValueAtTime(520, now + 0.4);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.24, now + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
        for (const freq of [261.63, 392.0] as const) {
          const osc = ctx.createOscillator();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now);
          osc.connect(lp);
          osc.start(now);
          osc.stop(now + 0.44);
        }
        lp.connect(g);
        g.connect(bus);
        break;
      }

      case 'decoy_spawn': {
        // Quick holographic violet projection shimmer + vacuum step
        this.playNoiseBurst(ctx, bus, pink, now, 0.2, 0.34, 'bandpass', 1400, 520, 2.2, 0.012);
        this.playNoiseBurst(ctx, bus, white, now + 0.02, 0.16, 0.22, 'bandpass', 2600, 4600, 4.8, 0.015);
        this.playSubPunch(ctx, bus, now, 210 * j, 92, 0.14, 0.28, 'sine');
        break;
      }

      case 'decoy_pop': {
        // Holographic glass-plasma shatter + crisp hunter reveal chime
        const popBus = this.createSpatialBus(ready, distance, pan, 0.58, 0.54, 65) ?? bus;
        this.playSubPunch(ctx, popBus, now, 240, 62, 0.22, 0.62, 'triangle', true);
        this.playNoiseBurst(ctx, popBus, white, now, 0.26, 0.56, 'bandpass', 4200, 1250, 2.6, 0.002, 'soft');
        this.playMetalClack(ready, popBus, now + 0.015, 2900, 0.36, 0.024);
        for (const [freq, delay] of [
          [880, 0.02],
          [1318.5, 0.065]
        ] as const) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + delay);
          g.gain.setValueAtTime(0.0001, now + delay);
          g.gain.linearRampToValueAtTime(0.18, now + delay + 0.008);
          g.gain.exponentialRampToValueAtTime(0.0008, now + delay + 0.26);
          osc.connect(g);
          g.connect(popBus);
          osc.start(now + delay);
          osc.stop(now + delay + 0.28);
        }
        break;
      }

      case 'shadow_return': {
        // Reverse-dimension void recall snap + warm dark bass implosion
        this.playNoiseBurst(ctx, bus, pink, now, 0.18, 0.52, 'bandpass', 2400, 320, 1.9, 0.01);
        this.playSubPunch(ctx, bus, now + 0.03, 95, 240, 0.16, 0.56, 'sine');
        this.playSubPunch(ctx, bus, now + 0.11, 220 * j, 48, 0.22, 0.68, 'triangle', true);
        break;
      }

      case 'sentry_overclock': {
        // Supercharged rotary turbine rev-up + twin metallic hyper-lock
        this.playMetalClack(ready, bus, now, 1480, 0.46, 0.032);
        this.playMetalClack(ready, bus, now + 0.07, 2320, 0.42, 0.026);
        this.playNoiseBurst(ctx, bus, white, now + 0.02, 0.42, 0.32, 'bandpass', 1200, 4800, 4.0, 0.04);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(750, now);
        lp.frequency.exponentialRampToValueAtTime(3400, now + 0.44);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.24, now + 0.12);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
        for (const [f0, f1] of [
          [190, 920],
          [285, 1380]
        ] as const) {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(f0, now);
          osc.frequency.exponentialRampToValueAtTime(f1, now + 0.44);
          osc.connect(lp);
          osc.start(now);
          osc.stop(now + 0.5);
        }
        lp.connect(g);
        g.connect(bus);
        break;
      }

      case 'tripwire_blast': {
        // Laser wire snap + twin linked shrapnel detonation
        this.playMetalClack(ready, bus, now, 3600, 0.48, 0.016);
        this.playExplosion(distance, pan);
        this.playSubPunch(ctx, bus, now + 0.04, 132, 24, 0.48, 0.9, 'sine', true);
        for (let i = 0; i < 4; i++) {
          this.playMetalClack(ready, bus, now + 0.05 + i * 0.055, 2100 + i * 480, 0.24, 0.022);
        }
        break;
      }

      case 'grapple_enemy': {
        // Pneumatic claw latch + heavy high-tension winch yank
        this.playSubPunch(ctx, bus, now, 225 * j, 58, 0.14, 0.78, 'triangle', true);
        this.playMetalClack(ready, bus, now, 1850, 0.54, 0.028);
        this.playMetalClack(ready, bus, now + 0.055, 1280, 0.46, 0.034);
        this.playNoiseBurst(ctx, bus, white, now + 0.02, 0.34, 0.5, 'bandpass', 2200, 820, 2.2, 0.01, 'soft');
        break;
      }

      // --- MING THE CLOWN ---
      case 'jackbox_deploy': {
        // Wooden-steel trap box drop + ratchet crank clacks + coiled spring tension hum
        this.playSubPunch(ctx, bus, now, 155 * j, 52, 0.14, 0.62, 'sine');
        this.playMetalClack(ready, bus, now + 0.02, 1280, 0.42, 0.03);
        this.playMetalClack(ready, bus, now + 0.095, 1780, 0.34, 0.024);
        this.playMetalClack(ready, bus, now + 0.165, 2280, 0.3, 0.02);
        this.playNoiseBurst(ctx, bus, pink, now + 0.04, 0.2, 0.24, 'bandpass', 520, 1400, 2.2, 0.01);
        break;
      }

      case 'jackbox_pop': {
        // Spring-loaded trap detonation: metallic lid snap + resonant coil boing + concussive air pop!
        const popBus = this.createSpatialBus(ready, distance, pan, 0.76, 0.58, 72) ?? bus;
        this.playSubPunch(ctx, popBus, now, 165 * j, 34, 0.34, 0.92, 'sine', true);
        this.playMetalClack(ready, popBus, now, 2650, 0.52, 0.026);
        this.playNoiseBurst(ctx, popBus, white, now, 0.12, 0.78, 'bandpass', 3400, 920, 1.5, 0.001, 'hard');
        this.playNoiseBurst(ctx, popBus, pink, now + 0.015, 0.36, 0.58, 'lowpass', 1750, 240, 1.0, 0.004, 'soft');
        // Elastic coiled-spring twang harmonic
        const springOsc = ctx.createOscillator();
        const springMod = ctx.createOscillator();
        const modG = ctx.createGain();
        const sGain = ctx.createGain();
        springOsc.type = 'triangle';
        springOsc.frequency.setValueAtTime(190 * j, now + 0.01);
        springOsc.frequency.exponentialRampToValueAtTime(480 * j, now + 0.24);
        springMod.type = 'sine';
        springMod.frequency.setValueAtTime(34, now + 0.01);
        modG.gain.setValueAtTime(95, now + 0.01);
        modG.gain.exponentialRampToValueAtTime(12, now + 0.32);
        sGain.gain.setValueAtTime(0.0001, now + 0.01);
        sGain.gain.linearRampToValueAtTime(0.32, now + 0.025);
        sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        springMod.connect(modG);
        modG.connect(springOsc.frequency);
        springOsc.connect(sGain);
        sGain.connect(popBus);
        springMod.start(now + 0.01);
        springOsc.start(now + 0.01);
        springMod.stop(now + 0.38);
        springOsc.stop(now + 0.38);
        break;
      }

      case 'gas_burst': {
        // Pressurized emerald laughing-gas canister POP + dense toxic aerosol cloud hiss
        this.playSubPunch(ctx, bus, now, 172 * j, 46, 0.12, 0.68, 'sine', true);
        this.playMetalClack(ready, bus, now, 1680, 0.42, 0.026);
        this.playNoiseBurst(ctx, bus, pink, now + 0.018, 0.82, 0.72, 'bandpass', 1420, 320, 1.0, 0.025);
        this.playNoiseBurst(ctx, bus, white, now + 0.02, 0.56, 0.34, 'bandpass', 3200, 1280, 1.8, 0.02);
        break;
      }

      case 'clown_bounce': {
        // Elastic pneumatic spring recoil + upward compressed-air launch whoosh
        this.playSubPunch(ctx, bus, now, 120 * j, 290 * j, 0.22, 0.74, 'sine', true);
        this.playMetalClack(ready, bus, now, 1420, 0.38, 0.028);
        this.playNoiseBurst(ctx, bus, pink, now, 0.38, 0.72, 'bandpass', 380, 2250, 1.15, 0.012, 'soft');
        this.playNoiseBurst(ctx, bus, white, now + 0.02, 0.26, 0.32, 'bandpass', 2400, 920, 1.5, 0.015);
        break;
      }

      case 'clown_bomb_blast': {
        // Punchy bouncing mini-bomb explosion + festive spark crackle
        this.playExplosion(distance, pan);
        this.playMetalClack(ready, bus, now + 0.03, 2400, 0.32, 0.024);
        this.playNoiseBurst(ctx, bus, white, now + 0.04, 0.22, 0.36, 'bandpass', 3800, 1500, 2.2, 0.006);
        break;
      }

      case 'clown_fiesta': {
        // Hype carnival-brass tactical synth swell + heavy sub drop + energetic burst
        const fBus = this.createSpatialBus(ready, distance, pan, 0.7, 0.56, 75) ?? bus;
        this.playSubPunch(ctx, fBus, now, 136, 30, 0.52, 0.94, 'sine', true);
        this.playNoiseBurst(ctx, fBus, white, now, 0.16, 0.44, 'bandpass', 3400, 1400, 1.8, 0.004, 'soft');
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(950, now);
        lp.frequency.exponentialRampToValueAtTime(3200, now + 0.22);
        lp.frequency.exponentialRampToValueAtTime(780, now + 0.65);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.24, now + 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
        for (const [freq, det] of [
          [261.63, -8],
          [329.63, 6],
          [392.0, -5],
          [523.25, 8]
        ] as const) {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(freq * 0.94, now);
          osc.frequency.exponentialRampToValueAtTime(freq, now + 0.12);
          osc.detune.setValueAtTime(det, now);
          osc.connect(lp);
          osc.start(now);
          osc.stop(now + 0.72);
        }
        lp.connect(g);
        g.connect(fBus);
        break;
      }

      case 'clown_confetti': {
        // Festive party-popper CRACK + glittering high-bandpass confetti flutter
        this.playSubPunch(ctx, bus, now, 210 * j, 58, 0.14, 0.68, 'triangle', true);
        this.playNoiseBurst(ctx, bus, white, now, 0.055, 0.82, 'highpass', 2200 * j, 950, 0.9, 0.001, 'hard');
        for (let i = 0; i < 4; i++) {
          this.playNoiseBurst(
            ctx,
            bus,
            white,
            now + 0.03 + i * 0.045,
            0.05,
            0.22,
            'bandpass',
            3200 + i * 680,
            1800,
            4.2,
            0.004
          );
        }
        break;
      }

      case 'orb_pickup': {
        // Futuristic energy absorption pull (filtered air suction + warm low-pass harmonic swell)
        this.playNoiseBurst(ctx, bus, pink, now, 0.3, 0.34, 'bandpass', 380, 2300, 2.3, 0.03);
        this.playSubPunch(ctx, bus, now, 145, 295, 0.28, 0.38, 'sine');
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1900, now);
        lp.frequency.exponentialRampToValueAtTime(620, now + 0.32);
        lp.connect(bus);
        for (const [freq, delay] of [
          [293.66, 0.02],
          [440.0, 0.055]
        ] as const) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now + delay);
          g.gain.setValueAtTime(0.0001, now + delay);
          g.gain.linearRampToValueAtTime(0.2, now + delay + 0.015);
          g.gain.exponentialRampToValueAtTime(0.0008, now + delay + 0.28);
          osc.connect(g);
          g.connect(lp);
          osc.start(now + delay);
          osc.stop(now + delay + 0.3);
        }
        break;
      }

      default: {
        // Subtle tactile activation whoosh
        this.playNoiseBurst(ctx, bus, pink, now, 0.18, 0.36, 'bandpass', 650, 1800, 1.8, 0.01);
        this.playMetalClack(ready, bus, now, 1600, 0.26, 0.025);
        break;
      }
    }
  }

  public playHoverPulse(): void {
    const ready = this.getReady();
    if (!ready) return;
    const { ctx, pink } = ready;
    const now = ctx.currentTime;
    const bus = this.createSpatialBus(ready, 0, 0, 0.14, 0.2, 20);
    if (!bus) return;
    // Soft futuristic stabilizer air-jet pulse (warm lowpass hiss + muted turbine harmonic)
    this.playNoiseBurst(ctx, bus, pink, now, 0.22, 0.48, 'bandpass', 580, 920, 1.8, 0.04);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(760, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.16, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    for (const freq of [185, 277.5] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.connect(lp);
      osc.start(now);
      osc.stop(now + 0.25);
    }
    lp.connect(g);
    g.connect(bus);
  }
}
