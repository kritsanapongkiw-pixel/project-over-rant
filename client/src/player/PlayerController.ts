import * as THREE from 'three';
import { Capsule } from 'three/examples/jsm/math/Capsule.js';
import { Octree } from 'three/examples/jsm/math/Octree.js';
import { FFA_CONFIG } from '../../../shared/constants';
import { HERO_ORDER, HeroId, SkillSlot } from '../../../shared/heroes';
import { ARENA_JUMP_PADS } from '../../../shared/mapData';
import { Vec3Tuple } from '../../../shared/physicsMath';
import { EquipSlot, PrimaryWeaponId, PRIMARY_WEAPON_ORDER } from '../../../shared/weapons';
import { AudioEngine } from '../core/AudioEngine';
import { InputToggleMode } from '../core/Settings';
import { ContainerArena } from '../map/ContainerArena';

const GRAVITY = 27;
const PLAYER_RADIUS = FFA_CONFIG.PLAYER_RADIUS;
const STAND_HEIGHT = FFA_CONFIG.STAND_HEIGHT;
const CROUCH_HEIGHT = FFA_CONFIG.CROUCH_HEIGHT;
const STAND_EYE = FFA_CONFIG.STAND_EYE;
const CROUCH_EYE = FFA_CONFIG.CROUCH_EYE;
const WALK_SPEED = 6.3;
const SPRINT_SPEED = 8.6;
const CROUCH_SPEED = 3.4;
const ADS_SPEED = 3.9;
const JUMP_VELOCITY = 9.2;
const PHYSICS_SUBSTEPS = 4;
const SLIDE_DURATION = 0.55;
const SLIDE_COOLDOWN = 1.2;
const SLIDE_INITIAL_SPEED = 13.4;
const SENT_POS_RING_SIZE = 32;

interface SentPosSample {
  seq: number;
  x: number;
  y: number;
  z: number;
}

type RawPointerLockElement = HTMLElement & {
  requestPointerLock(options?: { unadjustedMovement?: boolean }): Promise<void> | void;
};

export interface PlayerInputCallbacks {
  onPointerLockChange: (locked: boolean) => void;
  onSelectSlot: (slot: EquipSlot) => void;
  onCycleSlot: (dir: 1 | -1) => void;
  onQuickMelee: () => void;
  onInspectWeapon: () => void;
  onReloadRequest: () => void;
  onSkillKeyDown: (slot: SkillSlot, moveDir: Vec3Tuple) => void;
  onSkillKeyUp: (slot: SkillSlot, moveDir: Vec3Tuple) => void;
  onCancelSkillPreview: () => boolean;
  onScoreboardToggle: (visible: boolean) => void;
  onLobbyQuickWeapon: (weapon: PrimaryWeaponId) => void;
  onLobbyQuickHero: (hero: HeroId) => void;
  onCycleHero: (dir: 1 | -1) => void;
  onSlideStart: () => void;
  onJumpPadLaunch: () => void;
  onOpenChat: () => void;
  onPracticeResetCd: () => void;
  onPracticeFillUlt: () => void;
  onPracticeCycleWeapon: () => void;
  onPracticeSwitchHero: (hero: HeroId) => void;
}

export class PlayerController {
  public readonly position = new THREE.Vector3(0, 0.1, 30);
  public readonly capsule: Capsule;
  public readonly velocity = new THREE.Vector3();

  public alive = true;
  public hp: number = FFA_CONFIG.MAX_HP;
  public armor: number = FFA_CONFIG.MAX_ARMOR;
  public pitch = 0;
  public yaw = 0;
  public isLocked = false;
  public onGround = false;
  public isSprinting = false;
  public isCrouching = false;
  public isHovering = false;
  public isFiring = false;
  public isAiming = false;
  public isSecondaryClick = false;
  public sensitivity = 1.0;
  public baseFov = 78;
  public adsMode: InputToggleMode = 'hold';
  public crouchMode: InputToggleMode = 'hold';
  public inputSeq = 0;

  // Skill locomotion states (Dash burst, Grapple Hook tether pull, Tactical Slide, Hover, Yank, landing bounce & FOV punch)
  private dashTimer = 0;
  private slideTimer = 0;
  private slideCooldown = 0;
  private jumpPadCooldown = 0;
  private spawnGraceTimer = 0;
  private yankGraceTimer = 0;
  private hoverFuel = 1.4;
  private hoverAudioTimer = 0;
  private readonly slideDir = new THREE.Vector3();
  private crouchToggled = false;
  private lastWheelMs = 0;
  private grappleTarget: THREE.Vector3 | null = null;
  private grappleTimer = 0;
  private fovPunch = 0;
  private wasOnGround = true;
  private strafeRoll = 0;
  private strafeInputVal = 0;
  private camBobTimer = 0;
  private camBobY = 0;
  private camBobRoll = 0;
  private camLandDip = 0;
  private camLandVel = 0;
  public landImpact = 0;

  // Recoil & screen shake
  private recoilPitch = 0;
  private recoilYaw = 0;
  private recoilVelPitch = 0;
  private recoilVelYaw = 0;
  private shakeIntensity = 0;

  public lookDeltaX = 0;
  public lookDeltaY = 0;
  private lockWarmupEvents = 0;
  private lastRawDx = 0;
  private lastRawDy = 0;
  private lastMouseMoveMs = 0;

  // Zero-GC ring buffer of client positions sent per inputSeq for AckSeq-matched reconciliation
  private readonly sentPosRing: SentPosSample[] = Array.from({ length: SENT_POS_RING_SIZE }, () => ({
    seq: -1,
    x: 0,
    y: 0,
    z: 0
  }));
  private sentPosCursor = 0;
  private minValidAckSeq = 0;

  private currentEyeHeight: number = STAND_EYE;
  private currentCapsuleTop: number = STAND_HEIGHT - PLAYER_RADIUS;
  private coyoteTimer = 0;
  private footstepDist = 0;
  private keys = new Set<string>();
  private canUseLobbyKeys = true;
  private inMatchMode = false;
  public practiceMode = false;

  private readonly tmpVec = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly moveWish = new THREE.Vector3();
  private readonly testCapStart = new THREE.Vector3();
  private readonly testCapEnd = new THREE.Vector3();
  private readonly testCap = new Capsule(new THREE.Vector3(), new THREE.Vector3(), PLAYER_RADIUS * 0.95);

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly domElement: HTMLElement,
    private readonly audio: AudioEngine,
    private readonly callbacks: PlayerInputCallbacks
  ) {
    this.capsule = new Capsule(
      new THREE.Vector3(0, PLAYER_RADIUS + 0.1, 30),
      new THREE.Vector3(0, STAND_HEIGHT - PLAYER_RADIUS + 0.1, 30),
      PLAYER_RADIUS
    );
    this.bindEvents();
  }

  public setLobbyHotkeyMode(enabled: boolean): void {
    this.canUseLobbyKeys = enabled;
    this.inMatchMode = !enabled;
  }

  public isSliding(): boolean {
    return this.slideTimer > 0;
  }

  public getStrafeInput(): number {
    return this.strafeInputVal;
  }

  public requestPointerLock(): void {
    if (document.pointerLockElement === this.domElement) return;
    const rawEl = this.domElement as RawPointerLockElement;
    const fallbackLock = () => {
      try {
        const fp = this.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
        if (fp && typeof fp.catch === 'function') fp.catch(() => {});
      } catch {
        // Ignore synchronous refusal
      }
    };
    try {
      const p = rawEl.requestPointerLock({ unadjustedMovement: true });
      if (p && typeof p.catch === 'function') {
        p.catch((err: unknown) => {
          const name =
            err && typeof err === 'object' && 'name' in err
              ? String((err as { name: unknown }).name)
              : '';
          // Only retry standard pointer lock when unadjustedMovement option is unsupported
          if (name === 'NotSupportedError' || name === 'TypeError') {
            fallbackLock();
          }
        });
      }
    } catch {
      fallbackLock();
    }
  }

  public releasePointerLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  public spawnAt(x: number, y: number, z: number, yaw: number): void {
    this.alive = true;
    this.hp = FFA_CONFIG.MAX_HP;
    this.armor = FFA_CONFIG.MAX_ARMOR;
    this.position.set(x, y, z);
    this.yaw = yaw;
    this.pitch = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.recoilVelPitch = 0;
    this.recoilVelYaw = 0;
    this.shakeIntensity = 0;
    this.camLandDip = 0;
    this.camLandVel = 0;
    this.camBobY = 0;
    this.camBobRoll = 0;
    this.velocity.set(0, 0, 0);
    this.dashTimer = 0;
    this.slideTimer = 0;
    this.slideCooldown = 0;
    this.jumpPadCooldown = 0;
    this.spawnGraceTimer = 0.65;
    this.yankGraceTimer = 0;
    this.hoverFuel = 1.4;
    this.hoverAudioTimer = 0;
    this.crouchToggled = false;
    this.grappleTarget = null;
    this.grappleTimer = 0;
    this.isCrouching = false;
    this.isHovering = false;
    this.isSprinting = false;
    this.isAiming = false;
    this.currentEyeHeight = STAND_EYE;
    this.currentCapsuleTop = STAND_HEIGHT - PLAYER_RADIUS;

    this.capsule.start.set(x, y + PLAYER_RADIUS, z);
    this.capsule.end.set(x, y + this.currentCapsuleTop, z);
    this.clearSentPositionHistory();
    this.syncCamera(0, this.baseFov);
  }

  public teleportTo(x: number, y: number, z: number): void {
    const dx = x - this.position.x;
    const dy = y - this.position.y;
    const dz = z - this.position.z;
    this.capsule.start.x += dx;
    this.capsule.start.y += dy;
    this.capsule.start.z += dz;
    this.capsule.end.x += dx;
    this.capsule.end.y += dy;
    this.capsule.end.z += dz;
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
    this.grappleTarget = null;
    this.clearSentPositionHistory();
  }

  public recordSentPosition(seq: number, x: number, y: number, z: number): void {
    const slot = this.sentPosRing[this.sentPosCursor];
    slot.seq = seq;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    this.sentPosCursor = (this.sentPosCursor + 1) % SENT_POS_RING_SIZE;
  }

  private clearSentPositionHistory(): void {
    for (let i = 0; i < SENT_POS_RING_SIZE; i++) {
      this.sentPosRing[i].seq = -1;
    }
    this.sentPosCursor = 0;
    this.minValidAckSeq = this.inputSeq;
  }

  public applyDashImpulse(dir: Vec3Tuple, speed = 24): void {
    this.velocity.x = dir[0] * speed;
    this.velocity.z = dir[2] * speed;
    this.velocity.y = Math.max(this.velocity.y, 1.8);
    this.dashTimer = 0.24;
    this.fovPunch = 15;
  }

  public applyImpulse(vec: Vec3Tuple): void {
    this.velocity.x += vec[0];
    this.velocity.y = Math.max(this.velocity.y, vec[1]);
    this.velocity.z += vec[2];
    this.onGround = false;
    this.hoverFuel = 1.4;
    this.fovPunch = 12;
  }

  public meteorDropTo(x: number, y: number, z: number): void {
    this.teleportTo(x, y, z);
    this.onGround = true;
    this.isHovering = false;
    this.slideTimer = 0;
    this.dashTimer = 0;
    this.grappleTarget = null;
    this.landImpact = 1.4;
    this.camLandVel += 3.2;
    this.fovPunch = 16;
    this.addScreenShake(0.32);
  }

  public applyYank(vec: Vec3Tuple): void {
    this.velocity.set(vec[0], vec[1], vec[2]);
    this.onGround = false;
    this.isHovering = false;
    this.slideTimer = 0;
    this.dashTimer = 0;
    this.grappleTarget = null;
    this.yankGraceTimer = 0.42;
    this.fovPunch = 14;
    this.addScreenShake(0.22);
  }

  public startGrapple(anchor: Vec3Tuple): void {
    this.grappleTarget = new THREE.Vector3(anchor[0], anchor[1], anchor[2]);
    this.grappleTimer = 1.15;
    this.onGround = false;
    this.fovPunch = 13;
  }

  public triggerFovPunch(amount: number): void {
    this.fovPunch = Math.max(this.fovPunch, amount);
  }

  public getActiveGrappleTarget(): THREE.Vector3 | null {
    return this.grappleTarget;
  }

  public reconcileWithServer(
    serverX: number,
    serverY: number,
    serverZ: number,
    ackSeq?: number
  ): void {
    if (
      !this.alive ||
      this.dashTimer > 0 ||
      this.slideTimer > 0 ||
      this.jumpPadCooldown > 0 ||
      this.spawnGraceTimer > 0 ||
      this.yankGraceTimer > 0 ||
      this.grappleTarget !== null
    ) {
      return;
    }

    let predX = this.position.x;
    let predY = this.position.y;
    let predZ = this.position.z;

    if (ackSeq !== undefined) {
      if (ackSeq <= this.minValidAckSeq) return;
      let matched: SentPosSample | null = null;
      for (let i = 0; i < SENT_POS_RING_SIZE; i++) {
        const entry = this.sentPosRing[i];
        if (entry.seq === ackSeq) {
          matched = entry;
          break;
        }
      }
      if (!matched) {
        // Ignore stale snapshots whose ackSeq has already fallen outside the ring buffer
        return;
      }
      predX = matched.x;
      predY = matched.y;
      predZ = matched.z;
    }

    const dx = serverX - predX;
    const dy = serverY - predY;
    const dz = serverZ - predZ;
    const err = Math.hypot(dx, dy, dz);

    if (err < 0.75) return;
    if (err >= 4.5) {
      this.teleportTo(serverX, serverY, serverZ);
      return;
    }

    const blend = 0.16;
    const corrX = dx * blend;
    const corrY = dy * blend;
    const corrZ = dz * blend;
    this.capsule.start.x += corrX;
    this.capsule.start.y += corrY;
    this.capsule.start.z += corrZ;
    this.capsule.end.x += corrX;
    this.capsule.end.y += corrY;
    this.capsule.end.z += corrZ;
    this.position.x += corrX;
    this.position.y += corrY;
    this.position.z += corrZ;

    // Shift subsequent still-unacked predictions by the same correction to prevent oscillation/overshoot
    if (ackSeq !== undefined) {
      for (let i = 0; i < SENT_POS_RING_SIZE; i++) {
        const entry = this.sentPosRing[i];
        if (entry.seq >= ackSeq) {
          entry.x += corrX;
          entry.y += corrY;
          entry.z += corrZ;
        }
      }
    }
  }

  public addRecoil(pitchKick: number, yawKick: number): void {
    this.recoilVelPitch += pitchKick * 12;
    this.recoilVelYaw += yawKick * 10;
    this.pitch = THREE.MathUtils.clamp(this.pitch + pitchKick * 0.28, -Math.PI * 0.48, Math.PI * 0.48);
  }

  public addScreenShake(intensity: number): void {
    this.shakeIntensity = Math.min(0.65, this.shakeIntensity + intensity);
  }

  public getHorizontalSpeed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  public getMoveWishDir(): Vec3Tuple {
    const f = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const s = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const wx = fx * f + rx * s;
    const wz = fz * f + rz * s;
    const len = Math.hypot(wx, wz);
    return len > 0.05 ? [wx / len, 0, wz / len] : [fx, 0, fz];
  }

  public clearInputs(): void {
    this.keys.clear();
    this.isFiring = false;
    this.isAiming = false;
    this.isSecondaryClick = false;
    this.crouchToggled = false;
    this.slideTimer = 0;
    this.callbacks.onScoreboardToggle(false);
  }

  public update(
    dt: number,
    arena: ContainerArena,
    speedMultiplier: number,
    targetFov: number,
    silentFootsteps = false,
    hoverAllowed = false
  ): void {
    if (!this.alive) {
      this.isHovering = false;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.8);
      this.currentEyeHeight = THREE.MathUtils.lerp(this.currentEyeHeight, 0.42, Math.min(1, dt * 6));
      this.camera.position.set(this.position.x, this.position.y + this.currentEyeHeight, this.position.z);
      this.camera.rotation.z = THREE.MathUtils.lerp(this.camera.rotation.z, 0.34, Math.min(1, dt * 5));
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, this.baseFov, Math.min(1, dt * 10));
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld(true);
      return;
    }

    // Spring-damper recoil
    this.recoilVelPitch += (-135 * this.recoilPitch - 18 * this.recoilVelPitch) * dt;
    this.recoilVelYaw += (-135 * this.recoilYaw - 18 * this.recoilVelYaw) * dt;
    this.recoilPitch = THREE.MathUtils.clamp(this.recoilPitch + this.recoilVelPitch * dt, -0.15, 0.28);
    this.recoilYaw = THREE.MathUtils.clamp(this.recoilYaw + this.recoilVelYaw * dt, -0.15, 0.15);
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.2);

    this.dashTimer = Math.max(0, this.dashTimer - dt);
    if (this.jumpPadCooldown > 0) this.jumpPadCooldown = Math.max(0, this.jumpPadCooldown - dt);
    if (this.spawnGraceTimer > 0) this.spawnGraceTimer = Math.max(0, this.spawnGraceTimer - dt);
    if (this.yankGraceTimer > 0) this.yankGraceTimer = Math.max(0, this.yankGraceTimer - dt);
    this.isHovering = false;
    if (this.slideTimer > 0) {
      this.slideTimer = Math.max(0, this.slideTimer - dt);
      if (this.slideTimer <= 0) {
        this.slideCooldown = SLIDE_COOLDOWN;
      }
    } else if (this.slideCooldown > 0) {
      this.slideCooldown = Math.max(0, this.slideCooldown - dt);
    }

    // Crouch (supports Hold & Toggle modes + forced crouch during Tactical Slide)
    const crouchHeld = this.keys.has('KeyC') || this.keys.has('ControlLeft');
    const wantsCrouch = this.slideTimer > 0 || (this.crouchMode === 'toggle' ? this.crouchToggled : crouchHeld);
    if (wantsCrouch) this.isCrouching = true;
    else if (this.isCrouching && this.canStandUp(arena.octree)) this.isCrouching = false;

    const desiredEye = this.slideTimer > 0 ? CROUCH_EYE - 0.14 : this.isCrouching ? CROUCH_EYE : STAND_EYE;
    const desiredTop = (this.isCrouching ? CROUCH_HEIGHT : STAND_HEIGHT) - PLAYER_RADIUS;
    const stanceBlend = 1 - Math.exp(-14 * dt);
    this.currentEyeHeight = THREE.MathUtils.lerp(this.currentEyeHeight, desiredEye, stanceBlend);
    this.currentCapsuleTop = THREE.MathUtils.lerp(this.currentCapsuleTop, desiredTop, stanceBlend);
    this.capsule.end.y = this.capsule.start.y + (this.currentCapsuleTop - PLAYER_RADIUS);

    // Spark Grapple Hook tether pull
    if (this.grappleTarget) {
      this.slideTimer = 0;
      this.grappleTimer -= dt;
      const toAnchor = this.tmpVec.subVectors(this.grappleTarget, this.position);
      const dist = toAnchor.length();
      if (dist < 1.85 || this.grappleTimer <= 0 || this.keys.has('Space')) {
        if (this.keys.has('Space')) {
          // Spark Grapple Slingshot: jump-cancel launches player upward & forward for aerial flanks
          this.velocity.y = Math.max(this.velocity.y, 12.2);
          this.velocity.x *= 1.18;
          this.velocity.z *= 1.18;
          this.fovPunch = 16;
          this.audio.playSkillSfx('thruster_leap', 0, 0);
        }
        this.grappleTarget = null;
      } else {
        toAnchor.divideScalar(dist);
        this.velocity.copy(toAnchor).multiplyScalar(22.5);
        this.velocity.y += 2.2;
      }
    } else if (this.slideTimer > 0) {
      // Tactical Slide physics: fast forward burst smoothly decaying to crouch speed; Space jumps out!
      this.isSprinting = false;
      const t = this.slideTimer / SLIDE_DURATION; // 1 -> 0
      const slideSpd = THREE.MathUtils.lerp(CROUCH_SPEED + 0.8, SLIDE_INITIAL_SPEED, t * t) * speedMultiplier;
      this.velocity.x = this.slideDir.x * slideSpd;
      this.velocity.z = this.slideDir.z * slideSpd;
      if (this.keys.has('Space') && this.onGround) {
        this.velocity.y = JUMP_VELOCITY * 0.96;
        this.onGround = false;
        this.slideTimer = 0;
        this.slideCooldown = SLIDE_COOLDOWN;
        this.crouchToggled = false;
      }
      this.velocity.y -= GRAVITY * dt;
    } else if (this.dashTimer <= 0) {
      // Standard WASD arcade movement
      const fInput = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
      const sInput = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);

      this.forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      this.moveWish.set(0, 0, 0);
      if (fInput !== 0) this.moveWish.addScaledVector(this.forward, fInput);
      if (sInput !== 0) this.moveWish.addScaledVector(this.right, sInput);
      if (this.moveWish.lengthSq() > 0) this.moveWish.normalize();

      const shiftHeld = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      if (shiftHeld && fInput > 0 && this.crouchToggled && this.canStandUp(arena.octree)) {
        this.crouchToggled = false;
        this.isCrouching = false;
      }

      const wantsSprint = shiftHeld && fInput > 0 && !this.isCrouching && !this.isAiming;
      this.isSprinting = wantsSprint && this.moveWish.lengthSq() > 0.1;

      let maxSpeed = WALK_SPEED;
      if (this.isCrouching) maxSpeed = CROUCH_SPEED;
      else if (this.isAiming) maxSpeed = ADS_SPEED;
      else if (this.isSprinting) maxSpeed = SPRINT_SPEED;
      maxSpeed *= speedMultiplier;

      // Frame-rate independent exponential accel/decel: crisp start, gentle glide-to-stop (identical feel at 30-144 FPS)
      const hasInput = this.moveWish.lengthSq() > 0.01;
      if (this.onGround) {
        this.coyoteTimer = 0.095;
        const groundBlend = 1 - Math.exp(-(hasInput ? 12.0 : 9.5) * dt);
        this.velocity.x += (this.moveWish.x * maxSpeed - this.velocity.x) * groundBlend;
        this.velocity.z += (this.moveWish.z * maxSpeed - this.velocity.z) * groundBlend;
      } else {
        this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
        const airBlend = 1 - Math.exp(-(hasInput ? 4.6 : 1.2) * dt);
        this.velocity.x += (this.moveWish.x * maxSpeed - this.velocity.x) * airBlend;
        this.velocity.z += (this.moveWish.z * maxSpeed - this.velocity.z) * airBlend;
      }

      if (this.keys.has('Space') && this.coyoteTimer > 0) {
        this.velocity.y = JUMP_VELOCITY;
        this.onGround = false;
        this.coyoteTimer = 0;
        this.crouchToggled = false;
        this.camLandVel -= 0.45; // Subtle upward takeoff buoyancy
      }

      // Pulse Mid-Air Hover: hold ADS while airborne after Thruster Leap to stabilize flight (-80% spread)
      const wantHover = !this.onGround && hoverAllowed && this.isAiming && this.hoverFuel > 0;
      if (wantHover) {
        this.isHovering = true;
        this.hoverFuel = Math.max(0, this.hoverFuel - dt);
        this.velocity.y -= GRAVITY * 0.12 * dt;
        if (this.velocity.y < -1.2) this.velocity.y = -1.2;
        this.hoverAudioTimer -= dt;
        if (this.hoverAudioTimer <= 0) {
          this.hoverAudioTimer = 0.24;
          this.audio.playHoverPulse();
        }
      } else {
        this.hoverAudioTimer = 0;
        this.velocity.y -= GRAVITY * dt;
      }
    }

    const prevX = this.position.x;
    const prevZ = this.position.z;
    const preFallVy = this.velocity.y;
    this.stepPhysics(dt, arena.octree);
    if (this.onGround) {
      this.hoverFuel = 1.4;
      this.isHovering = false;
    }

    // Arena Jump Pads: smooth vertical arc launch onto upper container decks (0.8s cooldown)
    if (this.jumpPadCooldown <= 0 && this.position.y < 1.15) {
      for (const pad of ARENA_JUMP_PADS) {
        const dPad = Math.hypot(this.position.x - pad.x, this.position.z - pad.z);
        if (dPad <= pad.radius) {
          this.jumpPadCooldown = 0.8;
          this.slideTimer = 0;
          this.grappleTarget = null;
          this.velocity.x = pad.launchVel[0] + this.velocity.x * 0.25;
          this.velocity.y = pad.launchVel[1];
          this.velocity.z = pad.launchVel[2] + this.velocity.z * 0.25;
          this.onGround = false;
          this.fovPunch = 14;
          this.audio.playSkillSfx('thruster_leap', 0, 0);
          this.callbacks.onJumpPadLaunch();
          break;
        }
      }
    }

    // Detect landing for crisp 1st-person spring bounce (both camera dip & weapon bounce!)
    if (this.onGround && !this.wasOnGround && preFallVy < -3.6) {
      this.landImpact = Math.min(1.4, Math.abs(preFallVy) / 10.5);
      this.camLandVel += Math.min(2.6, Math.abs(preFallVy) * 0.19);
      if (!silentFootsteps) this.audio.playFootstep(arena.isElevatedMetalSurface(this.position));
    }
    this.wasOnGround = this.onGround;

    // Spring-damped landing camera compression
    this.camLandVel += (-155 * this.camLandDip - 17 * this.camLandVel) * dt;
    this.camLandDip = THREE.MathUtils.clamp(this.camLandDip + this.camLandVel * dt, -0.05, 0.22);

    // Subtle organic walk/sprint head-bob (frame-rate independent exponential smoothing, damped in ADS!)
    const hSpeed = this.getHorizontalSpeed();
    const bobBlend = 1 - Math.exp(-14 * dt);
    const settleBlend = 1 - Math.exp(-12 * dt);
    if (this.onGround && this.slideTimer <= 0 && hSpeed > 0.45) {
      this.camBobTimer += dt * (this.isSprinting ? 10.6 : this.isCrouching ? 6.2 : 8.0);
      const bobMult = Math.min(1, hSpeed / 6.5) * (this.isAiming ? 0.14 : 1.0);
      const ampY = (this.isSprinting ? 0.04 : this.isCrouching ? 0.015 : 0.023) * bobMult;
      const ampR = (this.isSprinting ? 0.0075 : 0.0032) * bobMult;
      this.camBobY = THREE.MathUtils.lerp(this.camBobY, Math.sin(this.camBobTimer * 2) * ampY, bobBlend);
      this.camBobRoll = THREE.MathUtils.lerp(this.camBobRoll, Math.cos(this.camBobTimer) * ampR, bobBlend);
    } else {
      this.camBobY = THREE.MathUtils.lerp(this.camBobY, 0, settleBlend);
      this.camBobRoll = THREE.MathUtils.lerp(this.camBobRoll, 0, settleBlend);
    }

    // Subtle arcade strafe roll tilt (±1.6 deg) + crisp Tactical Slide bank
    const sInput = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    this.strafeInputVal = THREE.MathUtils.lerp(this.strafeInputVal, sInput, settleBlend);
    const targetRoll = this.slideTimer > 0 ? 0.068 : this.isAiming ? 0 : -sInput * 0.026;
    this.strafeRoll = THREE.MathUtils.lerp(this.strafeRoll, targetRoll, 1 - Math.exp(-10 * dt));
    this.fovPunch = THREE.MathUtils.lerp(this.fovPunch, 0, 1 - Math.exp(-7.5 * dt));

    if (this.onGround && !this.isCrouching && this.slideTimer <= 0 && !silentFootsteps) {
      const moved = Math.hypot(this.position.x - prevX, this.position.z - prevZ);
      this.footstepDist += moved;
      const stride = this.isSprinting ? 2.4 : 2.05;
      if (this.footstepDist >= stride) {
        this.footstepDist = 0;
        this.audio.playFootstep(arena.isElevatedMetalSurface(this.position));
      }
    }

    const finalFov = targetFov + (this.isSprinting ? 4.5 : 0) + (this.slideTimer > 0 ? 6.5 : 0) + this.fovPunch;
    this.syncCamera(dt, finalFov);

    const lookDecay = 1 - Math.exp(-16 * dt);
    this.lookDeltaX = THREE.MathUtils.lerp(this.lookDeltaX, 0, lookDecay);
    this.lookDeltaY = THREE.MathUtils.lerp(this.lookDeltaY, 0, lookDecay);
  }

  private canStandUp(octree: Octree): boolean {
    this.testCapStart.copy(this.capsule.start);
    this.testCapEnd.set(
      this.capsule.start.x,
      this.capsule.start.y + (STAND_HEIGHT - PLAYER_RADIUS * 2),
      this.capsule.start.z
    );
    this.testCap.start.copy(this.testCapStart);
    this.testCap.end.copy(this.testCapEnd);
    const hit = octree.capsuleIntersect(this.testCap);
    return !hit || hit.normal.y > 0.4;
  }

  private stepPhysics(dt: number, octree: Octree): void {
    const stepDt = dt / PHYSICS_SUBSTEPS;
    let groundedAny = false;

    for (let i = 0; i < PHYSICS_SUBSTEPS; i++) {
      this.capsule.translate(this.tmpVec.copy(this.velocity).multiplyScalar(stepDt));
      const result = octree.capsuleIntersect(this.capsule);
      if (result) {
        const isFloor = result.normal.y > 0.48;
        if (isFloor) {
          groundedAny = true;
          if (this.velocity.y < 0) this.velocity.y = 0;
        } else {
          this.velocity.addScaledVector(result.normal, -result.normal.dot(this.velocity));
        }
        if (result.depth >= 1e-5) {
          this.capsule.translate(result.normal.multiplyScalar(result.depth));
        }
      }
    }

    this.onGround = groundedAny;
    if (this.capsule.start.y < -4) {
      this.teleportTo(0, 0.5, 0);
    }
    this.position.set(this.capsule.start.x, this.capsule.start.y - PLAYER_RADIUS, this.capsule.start.z);
  }

  private syncCamera(dt: number, targetFov: number): void {
    const nextFov = dt > 0 ? THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-16 * dt)) : targetFov;
    if (Math.abs(this.camera.fov - nextFov) > 0.002) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }

    const shakeX = (Math.random() - 0.5) * this.shakeIntensity * 0.14;
    const shakeY = (Math.random() - 0.5) * this.shakeIntensity * 0.14;

    const eyeY = this.position.y + this.currentEyeHeight - this.camLandDip + this.camBobY;
    this.camera.position.set(this.position.x, eyeY, this.position.z);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw + this.recoilYaw + shakeX;
    this.camera.rotation.x = THREE.MathUtils.clamp(
      this.pitch + this.recoilPitch + shakeY - this.camLandDip * 0.14,
      -Math.PI * 0.49,
      Math.PI * 0.49
    );
    this.camera.rotation.z = THREE.MathUtils.lerp(
      this.camera.rotation.z,
      this.strafeRoll + this.camBobRoll,
      dt > 0 ? 1 - Math.exp(-12 * dt) : 1
    );
    this.camera.updateMatrixWorld(true);
  }

  private bindEvents(): void {
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('blur', this.onBlur);
  }

  private onWheel = (e: WheelEvent): void => {
    if (!this.isLocked || !this.alive) return;
    if (Math.abs(e.deltaY) < 4) return;
    const now = performance.now();
    if (now - this.lastWheelMs < 90) return;
    this.lastWheelMs = now;
    this.callbacks.onCycleSlot(e.deltaY > 0 ? 1 : -1);
  };

  private onPointerLockChange = (): void => {
    const wasLocked = this.isLocked;
    this.isLocked = document.pointerLockElement === this.domElement;
    if (this.isLocked && !wasLocked) {
      // Drop the first 2 mousemove events right after acquiring Pointer Lock to prevent initial view snap
      this.lockWarmupEvents = 2;
      this.lastRawDx = 0;
      this.lastRawDy = 0;
      this.lastMouseMoveMs = performance.now();
    } else if (!this.isLocked) {
      this.lockWarmupEvents = 0;
      this.lastRawDx = 0;
      this.lastRawDy = 0;
      this.clearInputs();
    }
    this.callbacks.onPointerLockChange(this.isLocked);
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.isLocked || !this.alive) return;
    const now = performance.now();
    if (this.lockWarmupEvents > 0) {
      this.lockWarmupEvents--;
      this.lastRawDx = 0;
      this.lastRawDy = 0;
      this.lastMouseMoveMs = now;
      return;
    }

    const rawDx = e.movementX;
    const rawDy = e.movementY;
    const absX = Math.abs(rawDx);
    const absY = Math.abs(rawDy);
    const dtMs = now - this.lastMouseMoveMs;
    this.lastMouseMoveMs = now;

    // Reject only impossible Chromium OS warp glitches — NEVER drop legitimate fast 180-deg flicks!
    const impossibleSpike = absX > 750 || absY > 750;
    const isolatedJumpX = dtMs < 40 && Math.abs(this.lastRawDx) < 25 && absX > 420;
    const isolatedJumpY = dtMs < 40 && Math.abs(this.lastRawDy) < 25 && absY > 420;
    if (impossibleSpike || isolatedJumpX || isolatedJumpY) {
      return;
    }

    this.lastRawDx = rawDx;
    this.lastRawDy = rawDy;

    const fovRatio = THREE.MathUtils.clamp(this.camera.fov / Math.max(60, this.baseFov), 0.24, 1.0);
    const sens = 0.0021 * this.sensitivity * fovRatio;
    const dx = THREE.MathUtils.clamp(rawDx, -520, 520);
    const dy = THREE.MathUtils.clamp(rawDy, -520, 520);

    this.yaw -= dx * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sens, -Math.PI * 0.485, Math.PI * 0.485);
    this.lookDeltaX = THREE.MathUtils.clamp(this.lookDeltaX - dx * 0.0012, -0.06, 0.06);
    this.lookDeltaY = THREE.MathUtils.clamp(this.lookDeltaY - dy * 0.0012, -0.05, 0.05);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const activeTag = document.activeElement?.tagName;
    const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA';

    // Lobby OR Respawn screen hotkeys (works cleanly while Pointer Lock is released!)
    const inLoadoutScreen = this.canUseLobbyKeys || (this.inMatchMode && !this.alive);
    if (inLoadoutScreen && !isTyping) {
      if (e.code === 'Digit1') this.callbacks.onLobbyQuickWeapon(PRIMARY_WEAPON_ORDER[0]);
      else if (e.code === 'Digit2') this.callbacks.onLobbyQuickWeapon(PRIMARY_WEAPON_ORDER[1]);
      else if (e.code === 'Digit3') this.callbacks.onLobbyQuickWeapon(PRIMARY_WEAPON_ORDER[2]);
      else if (e.code === 'Digit4') this.callbacks.onLobbyQuickWeapon(PRIMARY_WEAPON_ORDER[3]);
      else if (e.code === 'F1') { e.preventDefault(); this.callbacks.onLobbyQuickHero(HERO_ORDER[0]); }
      else if (e.code === 'F2') { e.preventDefault(); this.callbacks.onLobbyQuickHero(HERO_ORDER[1]); }
      else if (e.code === 'F3') { e.preventDefault(); this.callbacks.onLobbyQuickHero(HERO_ORDER[2]); }
      else if (e.code === 'F4') { e.preventDefault(); this.callbacks.onLobbyQuickHero(HERO_ORDER[3]); }
      else if (e.code === 'F5') { e.preventDefault(); this.callbacks.onLobbyQuickHero(HERO_ORDER[4]); }
      else if (e.code === 'F6') { e.preventDefault(); this.callbacks.onLobbyQuickHero(HERO_ORDER[5]); }
      else if (!this.alive && this.inMatchMode && e.code === 'KeyQ') this.callbacks.onCycleHero(-1);
      else if (!this.alive && this.inMatchMode && e.code === 'KeyE') this.callbacks.onCycleHero(1);
    }

    if (e.code === 'Tab') {
      e.preventDefault();
      if (this.isLocked || (this.inMatchMode && !this.alive)) this.callbacks.onScoreboardToggle(true);
      return;
    }

    // Enter opens In-Game Text Chat when playing and not typing
    if (e.code === 'Enter' && this.inMatchMode && !isTyping && this.isLocked) {
      e.preventDefault();
      this.callbacks.onOpenChat();
      return;
    }

    // Practice Range live hotkeys (F1-F6 Hero, F7 Reset CD, F8 Fill 100% Ult, F10 Next Primary Gun)
    if (this.practiceMode && this.inMatchMode && this.alive && !isTyping) {
      if (e.code === 'F1') { e.preventDefault(); this.callbacks.onPracticeSwitchHero(HERO_ORDER[0]); return; }
      if (e.code === 'F2') { e.preventDefault(); this.callbacks.onPracticeSwitchHero(HERO_ORDER[1]); return; }
      if (e.code === 'F3') { e.preventDefault(); this.callbacks.onPracticeSwitchHero(HERO_ORDER[2]); return; }
      if (e.code === 'F4') { e.preventDefault(); this.callbacks.onPracticeSwitchHero(HERO_ORDER[3]); return; }
      if (e.code === 'F5') { e.preventDefault(); this.callbacks.onPracticeSwitchHero(HERO_ORDER[4]); return; }
      if (e.code === 'F6') { e.preventDefault(); this.callbacks.onPracticeSwitchHero(HERO_ORDER[5]); return; }
      if (e.code === 'F7') { e.preventDefault(); this.callbacks.onPracticeResetCd(); return; }
      if (e.code === 'F8') { e.preventDefault(); this.callbacks.onPracticeFillUlt(); return; }
      if (e.code === 'F10') { e.preventDefault(); this.callbacks.onPracticeCycleWeapon(); return; }
    }

    if (!this.isLocked || !this.alive) return;
    if (e.repeat) return;
    this.keys.add(e.code);

    // Tactical Slide (C / Ctrl while sprinting on ground) & Toggle Crouch handling
    if (e.code === 'KeyC' || e.code === 'ControlLeft') {
      if (this.onGround && this.isSprinting && this.slideTimer <= 0 && this.slideCooldown <= 0 && this.dashTimer <= 0) {
        const hLen = Math.hypot(this.velocity.x, this.velocity.z);
        if (hLen > 1.5) {
          this.slideDir.set(this.velocity.x / hLen, 0, this.velocity.z / hLen);
        } else {
          this.slideDir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
        }
        this.slideTimer = SLIDE_DURATION;
        this.isCrouching = true;
        this.isAiming = false;
        this.fovPunch = Math.max(this.fovPunch, 7.5);
        this.audio.playSlide(this.position.y > 2.6);
        this.callbacks.onSlideStart();
      } else if (this.crouchMode === 'toggle') {
        this.crouchToggled = !this.crouchToggled;
      }
    }

    if (e.code === 'Digit1') {
      if (this.adsMode === 'toggle') this.isAiming = false;
      this.callbacks.onSelectSlot('primary');
    } else if (e.code === 'Digit2') {
      if (this.adsMode === 'toggle') this.isAiming = false;
      this.callbacks.onSelectSlot('pistol');
    } else if (e.code === 'Digit3') {
      if (this.adsMode === 'toggle') this.isAiming = false;
      this.callbacks.onSelectSlot('knife');
    } else if (e.code === 'KeyV') {
      if (this.adsMode === 'toggle') this.isAiming = false;
      this.callbacks.onQuickMelee();
    } else if (e.code === 'KeyT') {
      this.callbacks.onInspectWeapon();
    } else if (e.code === 'KeyR') {
      if (this.adsMode === 'toggle') this.isAiming = false;
      this.callbacks.onReloadRequest();
    } else if (e.code === 'KeyQ') this.callbacks.onSkillKeyDown('q', this.getMoveWishDir());
    else if (e.code === 'KeyE') this.callbacks.onSkillKeyDown('e', this.getMoveWishDir());
    else if (e.code === 'KeyF') this.callbacks.onSkillKeyDown('f', this.getMoveWishDir());
    else if (e.code === 'KeyX') this.callbacks.onSkillKeyDown('x', this.getMoveWishDir());
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Tab') {
      e.preventDefault();
      this.callbacks.onScoreboardToggle(false);
      return;
    }
    this.keys.delete(e.code);
    if (!this.isLocked || !this.alive) return;
    if (e.code === 'KeyQ') this.callbacks.onSkillKeyUp('q', this.getMoveWishDir());
    else if (e.code === 'KeyE') this.callbacks.onSkillKeyUp('e', this.getMoveWishDir());
    else if (e.code === 'KeyF') this.callbacks.onSkillKeyUp('f', this.getMoveWishDir());
    else if (e.code === 'KeyX') this.callbacks.onSkillKeyUp('x', this.getMoveWishDir());
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (!this.isLocked || !this.alive) return;
    if (e.button === 0) this.isFiring = true;
    else if (e.button === 2) {
      if (this.callbacks.onCancelSkillPreview()) return;
      if (this.adsMode === 'toggle') {
        this.isAiming = !this.isAiming;
      } else {
        this.isAiming = true;
      }
      this.isSecondaryClick = true;
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.isFiring = false;
    else if (e.button === 2) {
      if (this.adsMode === 'hold') {
        this.isAiming = false;
      }
      this.isSecondaryClick = false;
    }
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onBlur = (): void => {
    this.clearInputs();
  };
}
