import { ARENA_JUMP_PADS } from '../../../shared/mapData';
import { GameMode, NetDeployable, NetEnergyOrb, NetPickup, NetPlayerState, TeamId } from '../../../shared/protocol';
import { MinimapRect } from '../map/ContainerArena';

/**
 * Optimized Circular Radar Minimap:
 * - Pre-bakes all static arena containers, ramps, and catwalks ONCE onto an offscreen canvas!
 * - Throttled to 30 Hz so 144 FPS gameplay incurs negligible 2D canvas overhead.
 * - Respects Spectre Smoke Veil & Phase Cloak stealth, and scrambles cleanly under Pulse EMP!
 */
export class RadarMinimap {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly size: number;
  private readonly half: number;
  private readonly scale = 2.65;
  private readonly mapCanvas: HTMLCanvasElement;
  private readonly mapHalfW: number;
  private readonly mapHalfH: number;
  private accumDt = 0;
  private minRenderInterval = 0.033;

  public setLowPowerMode(lowPower: boolean): void {
    this.minRenderInterval = lowPower ? 0.066 : 0.033; // 15 Hz on Potato PC vs 30 Hz normal
  }

  constructor(
    canvas: HTMLCanvasElement,
    rects: MinimapRect[],
    arenaBounds: { halfX: number; halfZ: number }
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.size = canvas.width;
    this.half = this.size / 2;

    // Pre-bake static arena layout once onto offscreen canvas
    const pad = 10;
    const w = Math.ceil(arenaBounds.halfX * 2 * this.scale) + pad * 2;
    const h = Math.ceil(arenaBounds.halfZ * 2 * this.scale) + pad * 2;
    this.mapHalfW = w / 2;
    this.mapHalfH = h / 2;

    this.mapCanvas = document.createElement('canvas');
    this.mapCanvas.width = w;
    this.mapCanvas.height = h;
    const mctx = this.mapCanvas.getContext('2d')!;
    mctx.translate(this.mapHalfW, this.mapHalfH);

    const bw = arenaBounds.halfX * 2 * this.scale;
    const bh = arenaBounds.halfZ * 2 * this.scale;
    mctx.fillStyle = 'rgba(30, 41, 59, 0.78)';
    mctx.fillRect(-bw / 2, -bh / 2, bw, bh);
    mctx.strokeStyle = 'rgba(203, 213, 225, 0.48)';
    mctx.lineWidth = 2;
    mctx.strokeRect(-bw / 2, -bh / 2, bw, bh);

    for (const r of rects) {
      if (r.elevation === 'catwalk' || r.elevation === 'ramp') continue;
      mctx.fillStyle = r.color;
      mctx.globalAlpha = 0.85;
      mctx.fillRect((r.x - r.w / 2) * this.scale, (r.z - r.d / 2) * this.scale, r.w * this.scale, r.d * this.scale);
    }
    for (const r of rects) {
      if (r.elevation !== 'catwalk' && r.elevation !== 'ramp') continue;
      mctx.fillStyle = r.elevation === 'ramp' ? '#cbd5e1' : '#94a3b8';
      mctx.globalAlpha = 0.56;
      mctx.fillRect((r.x - r.w / 2) * this.scale, (r.z - r.d / 2) * this.scale, r.w * this.scale, r.d * this.scale);
      mctx.strokeStyle = 'rgba(255,255,255,0.35)';
      mctx.lineWidth = 1;
      mctx.strokeRect((r.x - r.w / 2) * this.scale, (r.z - r.d / 2) * this.scale, r.w * this.scale, r.d * this.scale);
    }
  }

  public render(
    dt: number,
    localId: string | null,
    playerPos: { x: number; z: number },
    playerYaw: number,
    players: NetPlayerState[],
    deployables: NetDeployable[],
    orbs: NetEnergyOrb[],
    pickups: NetPickup[],
    serverNowMs: number,
    empGlitched: boolean,
    localPhantomHuntActive: boolean,
    mode: GameMode = 'ffa',
    localTeam: TeamId = 'none'
  ): void {
    // Throttle radar redraws (30 Hz normal / 15 Hz Potato Mode) for smooth gameplay
    this.accumDt += dt;
    if (this.accumDt < this.minRenderInterval) return;
    this.accumDt = 0;

    const ctx = this.ctx;
    const half = this.half;
    const scale = this.scale;

    ctx.clearRect(0, 0, this.size, this.size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = 'rgba(10, 17, 29, 0.94)';
    ctx.fillRect(0, 0, this.size, this.size);

    if (empGlitched) {
      // EMP static interference
      for (let i = 0; i < 24; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(6, 182, 212, 0.25)' : 'rgba(255, 255, 255, 0.14)';
        ctx.fillRect(Math.random() * this.size, Math.random() * this.size, 36 + Math.random() * 60, 3);
      }
      ctx.font = '900 13px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#22d3ee';
      ctx.fillText('EMP JAMMED', half, half);
      ctx.restore();
      return;
    }

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (const r of [30, 58, 84]) {
      ctx.beginPath();
      ctx.arc(half, half, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(playerYaw);
    ctx.translate(-playerPos.x * scale, -playerPos.z * scale);

    // Single fast blit of pre-rendered arena map
    ctx.drawImage(this.mapCanvas, -this.mapHalfW, -this.mapHalfH);

    // Symmetrical Jump Pads (emerald-cyan launch rings)
    for (const jp of ARENA_JUMP_PADS) {
      const jx = jp.x * scale;
      const jz = jp.z * scale;
      ctx.beginPath();
      ctx.arc(jx, jz, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.35)';
      ctx.fill();
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    // Smoke Veil clouds & Aegis Dome on radar
    for (const d of deployables) {
      if (d.kind === 'smoke') {
        ctx.beginPath();
        ctx.arc(d.x * scale, d.z * scale, d.radius * scale, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(139, 92, 246, 0.35)';
        ctx.fill();
      } else if (d.kind === 'gas_cloud') {
        ctx.beginPath();
        ctx.arc(d.x * scale, d.z * scale, d.radius * scale, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(16, 185, 129, 0.36)';
        ctx.fill();
      } else if (d.kind === 'dome') {
        ctx.beginPath();
        ctx.arc(d.x * scale, d.z * scale, d.radius * scale, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(59, 130, 246, 0.7)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else if (d.kind === 'orbital') {
        ctx.beginPath();
        ctx.arc(d.x * scale, d.z * scale, d.radius * scale, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.32)';
        ctx.fill();
      } else if (d.kind === 'decoy') {
        // Enemy Shadow Decoy mimics a sprinting player dot within 12m to bait radar readers!
        const isFriendlyDecoy =
          d.ownerId === localId || (mode === 'tdm' && localTeam !== 'none' && d.team === localTeam);
        if (!isFriendlyDecoy && Math.hypot(d.x - playerPos.x, d.z - playerPos.z) < 12) {
          ctx.beginPath();
          ctx.arc(d.x * scale, d.z * scale, 3.6, 0, Math.PI * 2);
          ctx.fillStyle = '#ff3b3b';
          ctx.fill();
        }
      }
    }

    // Active Energy Orbs (cyan diamonds)
    for (const o of orbs) {
      if (!o.active) continue;
      const ox = o.x * scale;
      const oz = o.z * scale;
      ctx.fillStyle = '#38f2ff';
      ctx.beginPath();
      ctx.moveTo(ox, oz - 4);
      ctx.lineTo(ox + 4, oz);
      ctx.lineTo(ox, oz + 4);
      ctx.lineTo(ox - 4, oz);
      ctx.closePath();
      ctx.fill();
    }

    // Active Map Pickups (green '+' for Medkits, cyan shield diamond for Armor Packs)
    for (const pk of pickups) {
      if (!pk.active) continue;
      const px = pk.x * scale;
      const pz = pk.z * scale;
      if (pk.kind === 'health') {
        ctx.fillStyle = '#4ade80';
        ctx.fillRect(px - 3.5, pz - 1.2, 7, 2.4);
        ctx.fillRect(px - 1.2, pz - 3.5, 2.4, 7);
      } else {
        ctx.fillStyle = '#38bdf8';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(px, pz - 4);
        ctx.lineTo(px + 3.4, pz - 1.5);
        ctx.lineTo(px + 2.4, pz + 3.5);
        ctx.lineTo(px, pz + 4.5);
        ctx.lineTo(px - 2.4, pz + 3.5);
        ctx.lineTo(px - 3.4, pz - 1.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // Tactical Radar Blips:
    // - TDM Teammates: always visible in bright cobalt/cyan
    // - Enemies: visible only if (1) Fired <1.8s, (2) Revealed/Phantom Hunt, or (3) Sprinting <12m (not cloaked/inSmoke)
    for (const p of players) {
      if (!p.alive || p.id === localId) continue;

      const isTeammate = mode === 'tdm' && localTeam !== 'none' && p.team === localTeam;
      const cx = p.x * scale;
      const cz = p.z * scale;

      if (isTeammate) {
        ctx.beginPath();
        ctx.arc(cx, cz, 3.8, 0, Math.PI * 2);
        ctx.fillStyle = '#38bdf8';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.stroke();
        continue;
      }

      const detectedBySkill = p.revealed || localPhantomHuntActive;
      if ((p.inSmoke || p.cloaked) && !detectedBySkill) continue;

      const recentlyFired = p.lastFireMs > 0 && serverNowMs - p.lastFireMs < 1800;
      const sprintHearRange = p.heroId === 'spectre' ? 6 : 12;
      const nearSprint =
        p.sprinting &&
        !p.cloaked &&
        !p.inSmoke &&
        Math.hypot(p.x - playerPos.x, p.z - playerPos.z) < sprintHearRange;

      if (!recentlyFired && !detectedBySkill && !nearSprint) continue;

      if (recentlyFired) {
        ctx.beginPath();
        ctx.arc(cx, cz, 7.0, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 90, 90, 0.88)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else if (detectedBySkill) {
        ctx.beginPath();
        ctx.arc(cx, cz, 6.4, 0, Math.PI * 2);
        ctx.strokeStyle = localPhantomHuntActive ? 'rgba(225, 29, 72, 0.85)' : 'rgba(34, 211, 238, 0.85)';
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(cx, cz, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = '#ff3b30';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.restore();

    // Forward view cone
    const coneGrad = ctx.createRadialGradient(half, half, 4, half, half, 54);
    coneGrad.addColorStop(0, 'rgba(248, 250, 252, 0.34)');
    coneGrad.addColorStop(1, 'rgba(56, 189, 248, 0.02)');
    ctx.fillStyle = coneGrad;
    ctx.beginPath();
    ctx.moveTo(half, half);
    ctx.arc(half, half, 54, -Math.PI / 2 - 0.62, -Math.PI / 2 + 0.62);
    ctx.closePath();
    ctx.fill();

    // Player chevron
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(half, half - 6.5);
    ctx.lineTo(half + 4.8, half + 4.5);
    ctx.lineTo(half, half + 2);
    ctx.lineTo(half - 4.8, half + 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Rotating North marker
    const northAngle = playerYaw - Math.PI / 2;
    ctx.font = '800 10px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fbbf24';
    ctx.fillText('N', half + Math.cos(northAngle) * (half - 11), half + Math.sin(northAngle) * (half - 11));

    ctx.restore();
  }
}
