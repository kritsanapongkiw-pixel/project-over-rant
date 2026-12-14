import * as THREE from 'three';
import { FFA_CONFIG } from '../../../shared/constants';
import { HeroId } from '../../../shared/heroes';
import { rayIntersectArena, TargetHitboxQuery, Vec3Tuple } from '../../../shared/physicsMath';
import { NetPlayerState, TeamId } from '../../../shared/protocol';
import { WeaponId } from '../../../shared/weapons';
import { AudioEngine } from '../core/AudioEngine';
import { createHeroRig, HeroRig } from './HeroMeshFactory';

interface SnapshotSample {
  time: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  hp: number;
  armor: number;
  crouching: boolean;
  sprinting: boolean;
  sliding: boolean;
  reloading: boolean;
  lastMeleeMs: number;
  alive: boolean;
  weaponId: WeaponId;
  cloaked: boolean;
  inSmoke: boolean;
  revealed: boolean;
  overdrive: boolean;
  adrenaline: boolean;
  silenced: boolean;
  slowed: boolean;
  flashed: boolean;
  repairing: boolean;
  spawnProtected: boolean;
  analyzed: boolean;
  absorbing: boolean;
  hovering: boolean;
  lowHpMark: boolean;
  grappleTarget?: Vec3Tuple;
}

type SkillAnimStyle = 'throw' | 'thrust' | 'channel';

interface RemoteEntity {
  id: string;
  heroId: HeroId;
  name: string;
  isBot: boolean;
  team: TeamId;
  rig: HeroRig;
  grappleCable: THREE.Mesh;
  railLaser: THREE.Mesh;
  samples: SnapshotSample[];
  walkCycle: number;
  reloadCycle: number;
  footstepDist: number;
  deathProgress: number;
  deathRollSign: number;
  muzzleTimer: number;
  recoilKick: number;
  recoilVel: number;
  skillAnimTimer: number;
  skillAnimDuration: number;
  skillAnimStyle: SkillAnimStyle;
  meleeAnimTimer: number;
  lastSeenMeleeMs: number;
  flinchAmount: number;
  flinchDir: number;
  lastTotalHealth: number;
  jetBoostTimer: number;
  hpBarTimer: number;
  wasAirborne: boolean;
  landSquash: number;
  smoothFwdSpeed: number;
  smoothStrafeSpeed: number;
  smoothVy: number;
  lastAlive: boolean;
  lastCrouching: boolean;
  lastYaw: number;
  lastPos: THREE.Vector3;
  renderPos: THREE.Vector3;
  renderYaw: number;
}

const GRAPPLE_CABLE_GEO = new THREE.CylinderGeometry(0.032, 0.032, 1, 5, 1, true);
const GRAPPLE_CABLE_MAT = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
const RAIL_LASER_GEO = new THREE.CylinderGeometry(0.014, 0.014, 1, 5, 1, true);
const RAIL_LASER_MAT = new THREE.MeshBasicMaterial({
  color: 0x22d3ee,
  transparent: true,
  opacity: 0.78,
  depthWrite: false
});
const UP_AXIS = new THREE.Vector3(0, 1, 0);

function mapWeaponToCategory(
  w: WeaponId
): 'rifle' | 'smg' | 'shotgun' | 'sniper' | 'pistol' | 'knife' | 'railgun' {
  if (w === 'mp5k') return 'smg';
  if (w === 'm870') return 'shotgun';
  if (w === 'awp') return 'sniper';
  if (w === 'p250') return 'pistol';
  if (w === 'knife') return 'knife';
  if (w === 'railgun') return 'railgun';
  return 'rifle';
}

export class RemoteEntitiesManager {
  private readonly entities = new Map<string, RemoteEntity>();
  private readonly tmpStart = new THREE.Vector3();
  private readonly tmpEnd = new THREE.Vector3();
  private readonly tmpDiff = new THREE.Vector3();
  private readonly tmpCamRight = new THREE.Vector3();
  private readonly tmpToEnt = new THREE.Vector3();
  private readonly targetQueryPool: TargetHitboxQuery[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly audio: AudioEngine
  ) {}

  public pushSnapshot(
    localPlayerId: string | null,
    serverTime: number,
    players: NetPlayerState[]
  ): void {
    const activeIds = new Set<string>();

    for (const p of players) {
      if (p.id === localPlayerId) continue;
      activeIds.add(p.id);

      let ent = this.entities.get(p.id);
      if (!ent || ent.heroId !== p.heroId || ent.name !== p.name || ent.team !== p.team) {
        if (ent) {
          this.scene.remove(ent.rig.root);
          this.scene.remove(ent.grappleCable);
          this.scene.remove(ent.railLaser);
        }
        const rig = createHeroRig(p.heroId, p.name, p.isBot, p.team);
        rig.root.position.set(p.x, p.y, p.z);
        rig.root.rotation.y = p.yaw;
        this.scene.add(rig.root);

        const grappleCable = new THREE.Mesh(GRAPPLE_CABLE_GEO, GRAPPLE_CABLE_MAT);
        grappleCable.visible = false;
        grappleCable.frustumCulled = false;
        this.scene.add(grappleCable);

        const railLaser = new THREE.Mesh(RAIL_LASER_GEO, RAIL_LASER_MAT);
        railLaser.visible = false;
        railLaser.frustumCulled = false;
        this.scene.add(railLaser);

        ent = {
          id: p.id,
          heroId: p.heroId,
          name: p.name,
          isBot: p.isBot,
          team: p.team,
          rig,
          grappleCable,
          railLaser,
          samples: ent ? ent.samples : [],
          walkCycle: Math.random() * Math.PI * 2,
          reloadCycle: 0,
          footstepDist: 0,
          deathProgress: 0,
          deathRollSign: Math.random() > 0.5 ? 1 : -1,
          muzzleTimer: 0,
          recoilKick: 0,
          recoilVel: 0,
          skillAnimTimer: 0,
          skillAnimDuration: 0.45,
          skillAnimStyle: 'channel',
          meleeAnimTimer: 0,
          lastSeenMeleeMs: p.lastMeleeMs ?? 0,
          flinchAmount: 0,
          flinchDir: 1,
          lastTotalHealth: p.hp + p.armor,
          jetBoostTimer: 0,
          hpBarTimer: 0,
          wasAirborne: false,
          landSquash: 0,
          smoothFwdSpeed: 0,
          smoothStrafeSpeed: 0,
          smoothVy: 0,
          lastAlive: p.alive,
          lastCrouching: p.crouching,
          lastYaw: p.yaw,
          lastPos: new THREE.Vector3(p.x, p.y, p.z),
          renderPos: new THREE.Vector3(p.x, p.y, p.z),
          renderYaw: p.yaw
        };
        this.entities.set(p.id, ent);
      }

      // Trigger realistic 3rd-person hit flinch whenever entity takes damage!
      const totalHealth = p.hp + p.armor;
      if (p.alive && ent.lastAlive && totalHealth < ent.lastTotalHealth - 2) {
        ent.flinchAmount = Math.min(1.0, ent.flinchAmount + 0.65);
        ent.flinchDir = Math.random() > 0.5 ? 1 : -1;
      }
      ent.lastTotalHealth = totalHealth;

      // Detect remote melee swing cleanly from snapshot timestamp
      const meleeMs = p.lastMeleeMs ?? 0;
      if (meleeMs > ent.lastSeenMeleeMs) {
        ent.lastSeenMeleeMs = meleeMs;
        ent.meleeAnimTimer = 0.36;
      }

      ent.samples.push({
        time: serverTime,
        x: p.x,
        y: p.y,
        z: p.z,
        yaw: p.yaw,
        pitch: p.pitch,
        hp: p.hp,
        armor: p.armor,
        crouching: p.crouching,
        sprinting: p.sprinting,
        sliding: Boolean(p.sliding),
        reloading: Boolean(p.reloading),
        lastMeleeMs: meleeMs,
        alive: p.alive,
        weaponId: p.weaponId,
        cloaked: p.cloaked,
        inSmoke: p.inSmoke,
        revealed: p.revealed,
        overdrive: p.overdrive,
        adrenaline: p.adrenaline,
        silenced: p.silenced,
        slowed: p.slowed,
        flashed: p.flashed,
        repairing: p.repairing,
        spawnProtected: p.spawnProtected,
        analyzed: Boolean(p.analyzed),
        absorbing: Boolean(p.absorbing),
        hovering: Boolean(p.hovering),
        lowHpMark: Boolean(p.lowHpMark),
        grappleTarget: p.grappleTarget
      });
      if (ent.samples.length > 14) ent.samples.shift();
    }

    for (const [id, ent] of this.entities) {
      if (!activeIds.has(id)) {
        this.scene.remove(ent.rig.root);
        this.scene.remove(ent.grappleCable);
        this.scene.remove(ent.railLaser);
        this.entities.delete(id);
      }
    }
  }

  public triggerMuzzleFlash(shooterId: string): void {
    const ent = this.entities.get(shooterId);
    if (!ent) return;
    ent.rig.muzzleFlash.visible = true;
    ent.rig.muzzleFlash.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    ent.muzzleTimer = 0.055;
    ent.recoilVel += 11.5;
    ent.recoilKick = Math.min(1.2, ent.recoilKick + 0.55);
  }

  public triggerSkillAnimation(casterId: string, kind: string): void {
    const ent = this.entities.get(casterId);
    if (!ent) return;
    if (
      kind === 'flash_throw' ||
      kind === 'smoke_deploy' ||
      kind === 'emp_throw' ||
      kind === 'sonar_dart' ||
      kind === 'orbital_strike' ||
      kind === 'mine_place' ||
      kind === 'jackbox_deploy' ||
      kind === 'gas_burst'
    ) {
      ent.skillAnimStyle = 'throw';
      ent.skillAnimDuration = 0.48;
      ent.skillAnimTimer = 0.48;
    } else if (
      kind === 'dash' ||
      kind === 'thruster_leap' ||
      kind === 'grapple' ||
      kind === 'grapple_enemy' ||
      kind === 'shockwave' ||
      kind === 'meteor_slam' ||
      kind === 'barricade_blast' ||
      kind === 'clown_bounce' ||
      kind === 'clown_fiesta'
    ) {
      ent.skillAnimStyle = 'thrust';
      ent.skillAnimDuration = 0.44;
      ent.skillAnimTimer = 0.44;
    } else {
      ent.skillAnimStyle = 'channel';
      ent.skillAnimDuration = 0.52;
      ent.skillAnimTimer = 0.52;
    }
    if (kind === 'thruster_leap') {
      ent.jetBoostTimer = 0.9;
    }
  }

  public markEnemyDamaged(targetId: string, durationSec = 2.0): void {
    const ent = this.entities.get(targetId);
    if (!ent) return;
    ent.hpBarTimer = Math.max(ent.hpBarTimer, durationSec);
    ent.flinchAmount = Math.min(1.0, ent.flinchAmount + 0.7);
    ent.flinchDir = Math.random() > 0.5 ? 1 : -1;
  }

  public clearAll(): void {
    for (const ent of this.entities.values()) {
      this.scene.remove(ent.rig.root);
      this.scene.remove(ent.grappleCable);
      this.scene.remove(ent.railLaser);
    }
    this.entities.clear();
  }

  public getLivingTargetQueries(): TargetHitboxQuery[] {
    let count = 0;
    for (const ent of this.entities.values()) {
      if (!ent.lastAlive) continue;
      let q = this.targetQueryPool[count];
      if (!q) {
        q = {
          id: ent.id,
          x: ent.lastPos.x,
          y: ent.lastPos.y,
          z: ent.lastPos.z,
          yaw: ent.lastYaw,
          crouching: ent.lastCrouching
        };
        this.targetQueryPool.push(q);
      } else {
        q.id = ent.id;
        q.x = ent.lastPos.x;
        q.y = ent.lastPos.y;
        q.z = ent.lastPos.z;
        q.yaw = ent.lastYaw;
        q.crouching = ent.lastCrouching;
      }
      count++;
    }
    this.targetQueryPool.length = count;
    return this.targetQueryPool;
  }

  public update(
    dt: number,
    elapsed: number,
    estimatedServerTime: number,
    localPhantomHuntActive: boolean,
    camera: THREE.PerspectiveCamera
  ): void {
    const renderTime = estimatedServerTime - FFA_CONFIG.INTERPOLATION_DELAY_MS;
    this.tmpCamRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    const camPos = camera.position;
    const damp10 = 1 - Math.exp(-10 * dt);
    const damp14 = 1 - Math.exp(-14 * dt);
    const damp18 = 1 - Math.exp(-18 * dt);
    const posSmooth = 1 - Math.exp(-26 * dt);
    const yawSmooth = 1 - Math.exp(-22 * dt);

    for (const ent of this.entities.values()) {
      const rig = ent.rig;
      if (ent.muzzleTimer > 0) {
        ent.muzzleTimer -= dt;
        if (ent.muzzleTimer <= 0) rig.muzzleFlash.visible = false;
      }

      // Spring-damped weapon recoil on remote combatants
      ent.recoilVel += (-140 * ent.recoilKick - 18 * ent.recoilVel) * dt;
      ent.recoilKick = THREE.MathUtils.clamp(ent.recoilKick + ent.recoilVel * dt, 0, 1.3);

      ent.skillAnimTimer = Math.max(0, ent.skillAnimTimer - dt);
      ent.meleeAnimTimer = Math.max(0, ent.meleeAnimTimer - dt);
      ent.jetBoostTimer = Math.max(0, ent.jetBoostTimer - dt);
      ent.hpBarTimer = Math.max(0, ent.hpBarTimer - dt);
      ent.flinchAmount = Math.max(0, ent.flinchAmount - dt * 5.2);
      ent.landSquash = Math.max(0, ent.landSquash - dt * 4.5);

      const samples = ent.samples;
      if (samples.length === 0) continue;

      let prev = samples[0];
      let next = samples[samples.length - 1];
      for (let i = 0; i < samples.length - 1; i++) {
        if (samples[i].time <= renderTime && samples[i + 1].time >= renderTime) {
          prev = samples[i];
          next = samples[i + 1];
          break;
        }
      }

      let x = next.x;
      let y = next.y;
      let z = next.z;
      let yaw = next.yaw;
      let pitch = next.pitch;
      let snapVisual = prev.alive !== next.alive;

      if (renderTime <= prev.time) {
        x = prev.x;
        y = prev.y;
        z = prev.z;
        yaw = prev.yaw;
        pitch = prev.pitch;
      } else if (next.time > prev.time && renderTime <= next.time) {
        const alpha = THREE.MathUtils.clamp((renderTime - prev.time) / (next.time - prev.time), 0, 1);
        const jumpDist = Math.hypot(next.x - prev.x, next.y - prev.y, next.z - prev.z);
        if (jumpDist > 4.5 || prev.alive !== next.alive) {
          x = next.x;
          y = next.y;
          z = next.z;
          yaw = next.yaw;
          pitch = next.pitch;
          snapVisual = true;
        } else {
          x = THREE.MathUtils.lerp(prev.x, next.x, alpha);
          y = THREE.MathUtils.lerp(prev.y, next.y, alpha);
          z = THREE.MathUtils.lerp(prev.z, next.z, alpha);
          yaw = this.lerpAngle(prev.yaw, next.yaw, alpha);
          pitch = THREE.MathUtils.lerp(prev.pitch, next.pitch, alpha);
        }
      } else if (renderTime > next.time && samples.length >= 2 && next.alive) {
        // Gentle bounded micro-extrapolation (up to 65ms) prevents micro-stutter on late packets
        const sPrev = samples[samples.length - 2];
        const spanSec = (next.time - sPrev.time) / 1000;
        const extrapSec = Math.min(0.065, (renderTime - next.time) / 1000);
        if (spanSec > 0.01 && spanSec < 0.25 && sPrev.alive) {
          const stepDist = Math.hypot(next.x - sPrev.x, next.y - sPrev.y, next.z - sPrev.z);
          if (stepDist < 3.2) {
            const ratio = extrapSec / spanSec;
            x = next.x + (next.x - sPrev.x) * ratio;
            y = next.y + (next.y - sPrev.y) * ratio;
            z = next.z + (next.z - sPrev.z) * ratio;
          }
        }
      }

      const wasDead = !ent.lastAlive;
      const deltaToTarget = Math.hypot(x - ent.renderPos.x, y - ent.renderPos.y, z - ent.renderPos.z);
      if (snapVisual || deltaToTarget > 3.2 || wasDead !== !next.alive) {
        ent.renderPos.set(x, y, z);
        ent.renderYaw = yaw;
      } else {
        ent.renderPos.x += (x - ent.renderPos.x) * posSmooth;
        ent.renderPos.y += (y - ent.renderPos.y) * posSmooth;
        ent.renderPos.z += (z - ent.renderPos.z) * posSmooth;
        ent.renderYaw = this.lerpAngle(ent.renderYaw, yaw, yawSmooth);
      }

      x = ent.renderPos.x;
      y = ent.renderPos.y;
      z = ent.renderPos.z;
      yaw = ent.renderYaw;

      const dx = x - ent.lastPos.x;
      const dy = y - ent.lastPos.y;
      const dz = z - ent.lastPos.z;
      const movedDist = Math.hypot(dx, dz);
      const safeDt = Math.max(dt, 0.004);

      // Compute velocity in character-local Forward / Right space for realistic directional legs!
      const isTeleportJump = movedDist > 2.8;
      const rawVx = isTeleportJump ? 0 : dx / safeDt;
      const rawVz = isTeleportJump ? 0 : dz / safeDt;
      const rawVy = isTeleportJump ? 0 : dy / safeDt;

      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      const rx = Math.cos(yaw);
      const rz = -Math.sin(yaw);
      const instFwd = rawVx * fx + rawVz * fz;
      const instStrafe = rawVx * rx + rawVz * rz;

      ent.smoothFwdSpeed = THREE.MathUtils.lerp(ent.smoothFwdSpeed, instFwd, damp14);
      ent.smoothStrafeSpeed = THREE.MathUtils.lerp(ent.smoothStrafeSpeed, instStrafe, damp14);
      ent.smoothVy = THREE.MathUtils.lerp(ent.smoothVy, rawVy, damp14);

      ent.lastPos.set(x, y, z);
      ent.lastAlive = next.alive;
      ent.lastCrouching = next.crouching;
      ent.lastYaw = yaw;

      rig.root.position.set(x, y, z);
      rig.root.rotation.y = yaw;

      // TRUE 100% INVISIBILITY FOR MING GAY KING (SPECTRE) PHASE CLOAK + SMOKE CONCEALMENT!
      const isCloaked = next.alive && next.cloaked;
      const showWallhack = next.alive && (localPhantomHuntActive || next.revealed || next.lowHpMark);
      const hiddenBySmoke = next.inSmoke && !showWallhack;
      rig.bodyPivot.visible = !isCloaked;
      rig.wallhackGroup.visible = showWallhack;
      if (showWallhack) {
        if (next.lowHpMark) {
          rig.wallhackMat.color.setHex(0xfacc15); // Gold execute mark (<45 HP in MING GAY KING Ult)
        } else if (next.analyzed) {
          rig.wallhackMat.color.setHex(0x22d3ee); // Pulse Sonar Analyzed cyan mark (+12% dmg)
        } else {
          rig.wallhackMat.color.setHex(0xff2a3a); // Standard crimson wallhack
        }
      }
      rig.nameSprite.visible = next.alive && !hiddenBySmoke && (!isCloaked || showWallhack);

      // Floating Health & Armor Bar shown for 2.0s after local player hits target (hidden inside smoke unless revealed)
      const showHpBar = next.alive && !isCloaked && !hiddenBySmoke && ent.hpBarTimer > 0;
      rig.hpBarGroup.visible = showHpBar;
      if (showHpBar) {
        const hpRatio = THREE.MathUtils.clamp(next.hp / FFA_CONFIG.MAX_HP, 0.01, 1);
        const armorRatio = THREE.MathUtils.clamp(next.armor / FFA_CONFIG.MAX_ARMOR, 0, 1);
        rig.hpBarFill.scale.x = hpRatio;
        rig.hpBarFill.position.x = -(1 - hpRatio) * 0.5;
        rig.armorBarFill.visible = armorRatio > 0.01;
        rig.armorBarFill.scale.x = Math.max(0.01, armorRatio);
        rig.armorBarFill.position.x = -(1 - armorRatio) * 0.5;
        rig.hpBarGroup.lookAt(camera.position);
      }

      // Live 3D Grapple Hook cable while Spark is zipping
      if (next.alive && next.grappleTarget) {
        this.tmpStart.set(x, y + 1.15, z);
        this.tmpEnd.set(next.grappleTarget[0], next.grappleTarget[1], next.grappleTarget[2]);
        this.tmpDiff.subVectors(this.tmpEnd, this.tmpStart);
        const len = this.tmpDiff.length();
        if (len > 0.3) {
          ent.grappleCable.position.addVectors(this.tmpStart, this.tmpEnd).multiplyScalar(0.5);
          ent.grappleCable.scale.set(1, len, 1);
          ent.grappleCable.quaternion.setFromUnitVectors(UP_AXIS, this.tmpDiff.divideScalar(len));
          ent.grappleCable.visible = true;
        } else {
          ent.grappleCable.visible = false;
        }
      } else {
        ent.grappleCable.visible = false;
      }

      // Pulse Railgun cyan warning laser sight
      if (next.alive && !isCloaked && next.weaponId === 'railgun') {
        const eyeY = y + (next.crouching ? FFA_CONFIG.CROUCH_EYE : FFA_CONFIG.STAND_EYE) - 0.14;
        const cosP = Math.cos(pitch);
        const dirX = -Math.sin(yaw) * cosP;
        const dirY = Math.sin(pitch);
        const dirZ = -Math.cos(yaw) * cosP;
        this.tmpStart.set(x + dirX * 0.65, eyeY + dirY * 0.65, z + dirZ * 0.65);
        const hit = rayIntersectArena([this.tmpStart.x, this.tmpStart.y, this.tmpStart.z], [dirX, dirY, dirZ], 55);
        const len = hit ? Math.max(0.4, hit.dist) : 55;
        this.tmpEnd.set(
          this.tmpStart.x + dirX * len,
          this.tmpStart.y + dirY * len,
          this.tmpStart.z + dirZ * len
        );
        this.tmpDiff.subVectors(this.tmpEnd, this.tmpStart);
        ent.railLaser.position.addVectors(this.tmpStart, this.tmpEnd).multiplyScalar(0.5);
        ent.railLaser.scale.set(1, len, 1);
        ent.railLaser.quaternion.setFromUnitVectors(UP_AXIS, this.tmpDiff.divideScalar(len));
        ent.railLaser.visible = true;
      } else {
        ent.railLaser.visible = false;
      }

      // 3rd-person Hero Active Buff / Debuff & Spawn Protection Aura Rings
      if (next.alive && !isCloaked) {
        if (next.spawnProtected) {
          rig.auraRing.visible = true;
          rig.auraMat.color.setHex(0xfde047);
          rig.auraRing.position.y = 0.95 + Math.sin(elapsed * 4.5) * 0.14;
          rig.auraRing.rotation.z = elapsed * 2.4;
          rig.auraRing.scale.setScalar(1.18 + Math.sin(elapsed * 5) * 0.04);
        } else if (next.absorbing) {
          rig.auraRing.visible = true;
          rig.auraMat.color.setHex(0x38bdf8);
          rig.auraRing.position.y = 1.0 + Math.sin(elapsed * 16) * 0.22;
          rig.auraRing.rotation.z = elapsed * 10;
          rig.auraRing.scale.setScalar(1.34 + Math.sin(elapsed * 20) * 0.1);
        } else if (next.overdrive) {
          rig.auraRing.visible = true;
          rig.auraMat.color.setHex(0xff3b30);
          rig.auraRing.position.y = 0.95 + Math.sin(elapsed * 12) * 0.28;
          rig.auraRing.rotation.z = elapsed * 6;
          rig.auraRing.scale.setScalar(1.15 + Math.sin(elapsed * 14) * 0.12);
        } else if (next.adrenaline) {
          rig.auraRing.visible = true;
          rig.auraMat.color.setHex(ent.heroId === 'clown' ? 0x10b981 : 0xef4444);
          rig.auraRing.position.y = 0.7 + ((elapsed * 2.2) % 1) * 0.9;
          rig.auraRing.scale.setScalar(1.0);
        } else if (next.repairing) {
          rig.auraRing.visible = true;
          rig.auraMat.color.setHex(0x22c55e);
          rig.auraRing.position.y = 0.35 + ((elapsed * 2.8) % 1) * 1.25;
          rig.auraRing.scale.setScalar(1.05);
        } else if (next.slowed) {
          rig.auraRing.visible = true;
          rig.auraMat.color.setHex(0x38bdf8);
          rig.auraRing.position.y = 0.16;
          rig.auraRing.scale.setScalar(1.12);
        } else {
          rig.auraRing.visible = false;
        }

        if (next.flashed) {
          rig.overheadHalo.visible = true;
          rig.overheadHaloMat.color.setHex(0xffffff);
          rig.overheadHalo.rotation.z = elapsed * 8;
          rig.overheadHalo.scale.setScalar(1.1 + Math.sin(elapsed * 18) * 0.18);
        } else if (next.silenced) {
          rig.overheadHalo.visible = true;
          rig.overheadHaloMat.color.setHex(0x22d3ee);
          rig.overheadHalo.rotation.z = -elapsed * 10;
          rig.overheadHalo.scale.setScalar(1.05);
        } else if (next.analyzed) {
          rig.overheadHalo.visible = true;
          rig.overheadHaloMat.color.setHex(0x38f2ff);
          rig.overheadHalo.rotation.z = elapsed * 5;
          rig.overheadHalo.scale.setScalar(0.95 + Math.sin(elapsed * 10) * 0.08);
        } else {
          rig.overheadHalo.visible = false;
        }
      } else {
        rig.auraRing.visible = false;
        rig.overheadHalo.visible = false;
      }

      // Pulse twin jetpack flames when jumping, Thruster Leaping, or Mid-Air Hovering
      if (rig.jetFlames) {
        const showFlames = next.alive && !isCloaked && (ent.jetBoostTimer > 0 || next.hovering || ent.smoothVy > 2.2);
        rig.jetFlames.visible = showFlames;
        if (showFlames) {
          rig.jetFlames.scale.set(1, 0.85 + Math.random() * 0.65, 1);
        }
      }

      const cat = mapWeaponToCategory(next.weaponId);
      for (const [k, mesh] of Object.entries(rig.gunMeshes)) {
        mesh.visible = k === cat && !isCloaked;
      }

      // =========================================================================
      // ARTICULATED 3RD-PERSON HUMANOID PROCEDURAL ANIMATION
      // =========================================================================
      if (!next.alive) {
        if (!wasDead) {
          ent.deathRollSign = Math.random() > 0.5 ? 1 : -1;
        }
        // Smooth articulated ragdoll-style collapse: knees buckle, spine crumples, arms splay!
        ent.deathProgress = Math.min(1, ent.deathProgress + dt * 3.2);
        const dp = ent.deathProgress;
        const easeOut = 1 - (1 - dp) * (1 - dp);
        const kneeBuckle = Math.sin(Math.min(1, dp * 1.6) * Math.PI * 0.5);

        rig.bodyPivot.position.y = -easeOut * 0.52;
        rig.bodyPivot.rotation.x = easeOut * 1.48;
        rig.bodyPivot.rotation.z = easeOut * 0.24 * ent.deathRollSign;

        rig.hipsGroup.rotation.set(0, 0, 0);
        rig.upperBody.rotation.set(easeOut * 0.18, easeOut * 0.14 * ent.deathRollSign, 0);
        rig.headGroup.rotation.set(-easeOut * 0.42, easeOut * 0.35 * ent.deathRollSign, easeOut * 0.25 * ent.deathRollSign);

        rig.leftLeg.rotation.set(kneeBuckle * 0.55, 0, -easeOut * 0.18);
        rig.leftKnee.rotation.x = -kneeBuckle * 1.05;
        rig.rightLeg.rotation.set(kneeBuckle * 0.32, 0, easeOut * 0.24);
        rig.rightKnee.rotation.x = -kneeBuckle * 0.72;

        rig.leftArm.rotation.set(0.35 * (1 - easeOut), 0, -easeOut * 1.15);
        rig.leftForearm.rotation.set(0.35, 0, 0);
        rig.rightArm.rotation.set(0.25 * (1 - easeOut), 0, easeOut * 0.95);
        rig.rightForearm.rotation.set(0.45, 0, 0);
        rig.muzzleFlash.visible = false;
        continue;
      }

      // Reset death state upon respawn
      ent.deathProgress = 0;

      const horizSpeed = Math.hypot(ent.smoothFwdSpeed, ent.smoothStrafeSpeed);
      const airborne = Math.abs(ent.smoothVy) > 1.85 && y > 0.22 && Math.abs(y - 3.2) > 0.22;

      // Landing impact compression squash!
      if (ent.wasAirborne && !airborne && ent.smoothVy < -1.2) {
        ent.landSquash = THREE.MathUtils.clamp(Math.abs(ent.smoothVy) / 14, 0.2, 0.62);
      }
      ent.wasAirborne = airborne;

      // 3D Spatial Enemy Footsteps (silent when crouching, sliding, MING GAY KING cloaked, or airborne)
      if (!airborne && !next.crouching && !next.sliding && !isCloaked && movedDist > 0.001 && movedDist < 2.5) {
        ent.footstepDist += movedDist;
        const stride = next.sprinting ? 2.45 : 2.1;
        if (ent.footstepDist >= stride) {
          ent.footstepDist = 0;
          this.tmpToEnt.set(x - camPos.x, y + 0.5 - camPos.y, z - camPos.z);
          const dist = this.tmpToEnt.length();
          // MING GAY KING Passive: 50% quieter footsteps (hearing range halved from 24m to 12m!)
          const maxHearDist = ent.heroId === 'spectre' ? 12 : 24;
          if (dist > 0.2 && dist < maxHearDist) {
            const pan = this.tmpToEnt.divideScalar(dist).dot(this.tmpCamRight);
            this.audio.playRemoteFootstep(y > 2.6, dist, pan);
          }
        }
      }

      // ---- 1. LEGS, KNEES, PELVIS & BODY HEIGHT ----
      const idleBreath = Math.sin(elapsed * 2.5 + x * 0.7) * 0.015;
      let targetBodyY = idleBreath - ent.landSquash * 0.22;
      let targetHipYaw = 0;
      let targetHipRoll = 0;
      let lHipRx = 0.04;
      let lKneeRx = -0.09;
      let rHipRx = -0.04;
      let rKneeRx = -0.09;
      let lLegRz = 0;
      let rLegRz = 0;

      if (next.sliding) {
        // Low-profile Apex/COD Tactical Knee Slide!
        targetBodyY = -0.43;
        targetHipYaw = -0.22;
        lHipRx = 1.18;
        lKneeRx = -0.18;
        rHipRx = 0.36;
        rKneeRx = -1.68;
      } else if (airborne) {
        // Dynamic jump ascent tuck vs falling reach!
        const rising = ent.smoothVy > 0.4;
        targetBodyY = rising ? 0.04 : -0.02;
        lHipRx = rising ? 0.68 : 0.34;
        lKneeRx = rising ? -1.18 : -0.52;
        rHipRx = rising ? -0.22 : -0.14;
        rKneeRx = rising ? -0.78 : -0.35;
      } else if (horizSpeed > 0.35) {
        // Natural multi-directional bipedal gait with realistic knee flexion + hip bounce!
        const moveSign = ent.smoothFwdSpeed >= -0.4 ? 1 : -1;
        const cycleRate = next.crouching ? 1.95 : next.sprinting ? 1.95 : 2.15;
        ent.walkCycle += dt * Math.min(horizSpeed, 10.5) * cycleRate * moveSign;

        const speedFactor = THREE.MathUtils.clamp(horizSpeed / 6.5, 0.25, 1.2);
        const strideAmp = (next.crouching ? 0.46 : next.sprinting ? 0.78 : 0.56) * Math.min(1.1, speedFactor);
        const kneeAmp = next.crouching ? 0.7 : next.sprinting ? 1.05 : 0.78;

        const sL = Math.sin(ent.walkCycle);
        const cL = Math.cos(ent.walkCycle);
        const sR = Math.sin(ent.walkCycle + Math.PI);
        const cR = Math.cos(ent.walkCycle + Math.PI);

        lHipRx = sL * strideAmp;
        rHipRx = sR * strideAmp;

        // Anatomically accurate knee flexion: bends sharply when leg trails/recovers, straightens on heel strike!
        lKneeRx = -(Math.max(0, -cL * 0.76 * moveSign + (sL < 0 ? -sL * 0.42 : 0.1)) * kneeAmp + 0.08);
        rKneeRx = -(Math.max(0, -cR * 0.76 * moveSign + (sR < 0 ? -sR * 0.42 : 0.1)) * kneeAmp + 0.08);

        // Turn lower hips partially toward strafe velocity while upper torso stays aimed on target!
        targetHipYaw = THREE.MathUtils.clamp(
          Math.atan2(ent.smoothStrafeSpeed, Math.abs(ent.smoothFwdSpeed) + 2.6) * 0.52,
          -0.52,
          0.52
        );
        targetHipRoll = sL * (next.sprinting ? 0.06 : 0.035);
        targetBodyY += Math.abs(sL) * (next.sprinting ? 0.065 : 0.04) - (next.sprinting ? 0.04 : 0.015);
      }

      // Grounded tactical crouch squat (keeps boots planted on concrete instead of sinking!)
      if (next.crouching && !next.sliding) {
        targetBodyY -= 0.24;
        lHipRx += 0.74;
        rHipRx += 0.62;
        lKneeRx = Math.max(-1.85, lKneeRx - 1.28);
        rKneeRx = Math.max(-1.85, rKneeRx - 1.18);
      } else if (ent.landSquash > 0.02 && !next.sliding && !airborne) {
        lHipRx += ent.landSquash * 0.65;
        rHipRx += ent.landSquash * 0.65;
        lKneeRx -= ent.landSquash * 1.15;
        rKneeRx -= ent.landSquash * 1.15;
      }

      rig.bodyPivot.position.y = THREE.MathUtils.lerp(rig.bodyPivot.position.y, targetBodyY, damp14);
      rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(rig.bodyPivot.rotation.x, 0, damp14);
      rig.bodyPivot.rotation.z = THREE.MathUtils.lerp(rig.bodyPivot.rotation.z, 0, damp14);

      rig.hipsGroup.rotation.y = THREE.MathUtils.lerp(rig.hipsGroup.rotation.y, targetHipYaw, damp10);
      rig.hipsGroup.rotation.z = THREE.MathUtils.lerp(rig.hipsGroup.rotation.z, targetHipRoll, damp14);

      rig.leftLeg.rotation.x = THREE.MathUtils.lerp(rig.leftLeg.rotation.x, lHipRx, damp18);
      rig.leftLeg.rotation.z = THREE.MathUtils.lerp(rig.leftLeg.rotation.z, lLegRz, damp14);
      rig.leftKnee.rotation.x = THREE.MathUtils.lerp(rig.leftKnee.rotation.x, lKneeRx, damp18);
      rig.rightLeg.rotation.x = THREE.MathUtils.lerp(rig.rightLeg.rotation.x, rHipRx, damp18);
      rig.rightLeg.rotation.z = THREE.MathUtils.lerp(rig.rightLeg.rotation.z, rLegRz, damp14);
      rig.rightKnee.rotation.x = THREE.MathUtils.lerp(rig.rightKnee.rotation.x, rKneeRx, damp18);

      // ---- 2. UPPER BODY SPINE LEAN, STRAFE BANK, BREATHING & HIT FLINCH ----
      const flinchKick = ent.flinchAmount * 0.24;
      const meleeProgress = ent.meleeAnimTimer > 0 ? 1 - ent.meleeAnimTimer / 0.36 : 0;
      const meleeArc = ent.meleeAnimTimer > 0 ? Math.sin(meleeProgress * Math.PI) : 0;
      const meleeTwist = ent.meleeAnimTimer > 0 ? Math.sin(meleeProgress * Math.PI * 1.4 - 0.5) * 0.55 : 0;

      const sprintActive = next.sprinting && horizSpeed > 3.5 && !next.reloading && !next.sliding && ent.recoilKick < 0.08;
      let spineRx = 0;
      if (next.sliding) {
        spineRx = 0.52; // Lean back during tactical knee slide!
      } else if (sprintActive) {
        spineRx = -0.18; // Athletic forward lean while sprinting!
      } else if (next.crouching) {
        spineRx = -0.15; // Compact tactical crouch hunch
      } else if (ent.jetBoostTimer > 0 || next.hovering || next.grappleTarget) {
        spineRx = -0.24; // Dynamic jetpack/grapple surge lean
      } else {
        spineRx = -0.04 + Math.sin(elapsed * 2.5 + x) * 0.015;
      }
      spineRx += ent.recoilKick * 0.08 + flinchKick;

      // Counter-twist spine so upper body keeps aiming forward while hips angle into strafe!
      const walkTwist = !airborne && !next.sliding && horizSpeed > 0.6 ? Math.sin(ent.walkCycle) * (sprintActive ? 0.14 : 0.05) : 0;
      const spineRy = -rig.hipsGroup.rotation.y + walkTwist + meleeTwist + ent.flinchAmount * 0.14 * ent.flinchDir;
      const strafeBank = THREE.MathUtils.clamp(-ent.smoothStrafeSpeed * 0.018, -0.13, 0.13);
      const spineRz = strafeBank + ent.flinchAmount * 0.11 * ent.flinchDir;

      rig.upperBody.rotation.x = THREE.MathUtils.lerp(rig.upperBody.rotation.x, spineRx, damp14);
      rig.upperBody.rotation.y = THREE.MathUtils.lerp(rig.upperBody.rotation.y, spineRy, damp14);
      rig.upperBody.rotation.z = THREE.MathUtils.lerp(rig.upperBody.rotation.z, spineRz, damp14);

      // Head tracks aim pitch cleanly & snaps sharply on hit flinch!
      const targetHeadRx = THREE.MathUtils.clamp(pitch * 0.58 - spineRx * 0.45 + flinchKick * 1.15, -0.58, 0.62);
      const targetHeadRy = THREE.MathUtils.clamp(-walkTwist * 0.65 + ent.flinchAmount * 0.25 * ent.flinchDir, -0.45, 0.45);
      rig.headGroup.rotation.x = THREE.MathUtils.lerp(rig.headGroup.rotation.x, targetHeadRx, damp18);
      rig.headGroup.rotation.y = THREE.MathUtils.lerp(rig.headGroup.rotation.y, targetHeadRy, damp18);

      // ---- 3. ARTICULATED TWO-HANDED ARMS (AIM, SPRINT, RELOAD, MELEE, SKILL CAST) ----
      const clampedPitch = THREE.MathUtils.clamp(pitch, -0.85, 0.85);
      const isKnife = cat === 'knife';
      const isPistol = cat === 'pistol';
      const armAimPitch = clampedPitch - spineRx * 0.8;
      const recoilUp = ent.recoilKick * 0.18;

      let rArmRx = 0.58 + armAimPitch * 0.55 + recoilUp;
      let rArmRy = 0.12;
      let rArmRz = -0.06;
      let rForeRx = 0.99 + armAimPitch * 0.45;
      let rForeRz = 0;

      let lArmRx = 0.64 + armAimPitch * 0.52 + recoilUp * 0.65;
      let lArmRy = -0.38;
      let lArmRz = 0.14;
      let lForeRx = 0.93 + armAimPitch * 0.42;
      let lForeRz = 0;

      if (isKnife) {
        // Athletic melee guard + dramatic diagonal cross-body slash!
        const pump = !airborne && horizSpeed > 0.8 ? Math.sin(ent.walkCycle) * 0.35 : 0;
        rArmRx = 0.52 - pump + meleeArc * 1.35;
        rArmRy = -0.18 + meleeArc * 0.95;
        rArmRz = 0.15 - meleeArc * 0.65;
        rForeRx = 0.95 - meleeArc * 0.45;

        lArmRx = 0.45 + pump - meleeArc * 0.35;
        lArmRy = -0.15;
        lArmRz = -0.16;
        lForeRx = 0.9;
      } else if (isPistol) {
        // Crisp two-handed tactical pistol grip
        rArmRx = 0.72 + armAimPitch * 0.58 + recoilUp * 1.25;
        rArmRy = 0.24;
        rForeRx = 0.85 + armAimPitch * 0.42;

        lArmRx = 0.7 + armAimPitch * 0.56 + recoilUp;
        lArmRy = -0.44;
        lForeRx = 0.86 + armAimPitch * 0.42;
      }

      // Tactical low-ready diagonal chest-carry while sprinting (unless knife/reloading)
      if (sprintActive && !isKnife) {
        const pump = Math.sin(ent.walkCycle);
        rArmRx = 0.36 + pump * 0.14;
        rArmRy = 0.58;
        rArmRz = -0.12;
        rForeRx = 1.05 - pump * 0.1;

        lArmRx = 0.48 - pump * 0.14;
        lArmRy = -0.52;
        lArmRz = 0.16;
        lForeRx = 1.12;
      }

      // Visible 3rd-person Reload Choreography!
      if (next.reloading && !isKnife) {
        ent.reloadCycle += dt * 4.4;
        const p = (ent.reloadCycle % (Math.PI * 2)) / (Math.PI * 2); // 0..1 loop
        // Cant weapon sideways toward chest
        rArmRx = 0.48 + armAimPitch * 0.35;
        rArmRy = 0.44;
        rForeRx = 1.18;
        rForeRz = 0.38;

        // Left arm reaches to waist mag pouch -> inserts mag up into receiver -> slaps bolt!
        if (p < 0.35) {
          const t = p / 0.35;
          lArmRx = THREE.MathUtils.lerp(0.6, 0.08, t);
          lArmRy = THREE.MathUtils.lerp(-0.35, -0.12, t);
          lForeRx = THREE.MathUtils.lerp(0.95, 0.55, t);
        } else if (p < 0.75) {
          const t = (p - 0.35) / 0.4;
          lArmRx = THREE.MathUtils.lerp(0.08, 0.68, t);
          lArmRy = THREE.MathUtils.lerp(-0.12, -0.46, t);
          lForeRx = THREE.MathUtils.lerp(0.55, 1.25, t);
        } else {
          const t = (p - 0.75) / 0.25;
          const slap = Math.sin(t * Math.PI);
          lArmRx = 0.68 + slap * 0.16;
          lArmRy = -0.42;
          lForeRx = 1.15 - slap * 0.2;
        }
      } else {
        ent.reloadCycle = 0;
      }

      // Expressive 3rd-Person Left-Arm Skill Casting Override!
      if (ent.skillAnimTimer > 0) {
        const p = 1 - ent.skillAnimTimer / Math.max(0.1, ent.skillAnimDuration);
        if (ent.skillAnimStyle === 'throw') {
          // Overhand grenade/beacon throw: wind up high -> whip forward!
          const wind = p < 0.35 ? p / 0.35 : 1 - (p - 0.35) / 0.65;
          const release = p >= 0.35 ? Math.sin(((p - 0.35) / 0.65) * Math.PI) : 0;
          lArmRx = 0.5 + wind * 1.95 - release * 0.85;
          lArmRy = -0.15;
          lArmRz = -0.25 * wind;
          lForeRx = 1.15 * wind + 0.35;
        } else if (ent.skillAnimStyle === 'thrust') {
          // Power lunge / grapple / shockwave forward punch
          const arc = Math.sin(p * Math.PI);
          lArmRx = 0.65 + arc * 0.95;
          lArmRy = -0.08;
          lForeRx = 0.95 - arc * 0.75;
        } else {
          // Chest/palm activation (Cloak, Repair, Barricade, Phantom Hunt)
          const arc = Math.sin(p * Math.PI);
          lArmRx = 0.65 + arc * 0.58;
          lArmRy = -0.45 - arc * 0.22;
          lForeRx = 1.1 + arc * 0.45;
        }
      } else if (next.repairing) {
        // Sustained Aegis Nano-Repair channeling pose
        lArmRx = 0.82 + Math.sin(elapsed * 12) * 0.08;
        lArmRy = -0.58;
        lForeRx = 1.35;
      } else if (next.flashed) {
        // Shielding eyes reflexively with left forearm when blinded by Flashbang!
        lArmRx = 1.52;
        lArmRy = -0.62;
        lForeRx = 1.38;
      }

      rig.rightArm.rotation.x = THREE.MathUtils.lerp(rig.rightArm.rotation.x, rArmRx, damp18);
      rig.rightArm.rotation.y = THREE.MathUtils.lerp(rig.rightArm.rotation.y, rArmRy, damp18);
      rig.rightArm.rotation.z = THREE.MathUtils.lerp(rig.rightArm.rotation.z, rArmRz, damp18);
      rig.rightForearm.rotation.x = THREE.MathUtils.lerp(rig.rightForearm.rotation.x, rForeRx, damp18);
      rig.rightForearm.rotation.z = THREE.MathUtils.lerp(rig.rightForearm.rotation.z, rForeRz, damp18);
      rig.gunMount.position.y = -0.27 + ent.recoilKick * 0.075;

      rig.leftArm.rotation.x = THREE.MathUtils.lerp(rig.leftArm.rotation.x, lArmRx, damp18);
      rig.leftArm.rotation.y = THREE.MathUtils.lerp(rig.leftArm.rotation.y, lArmRy, damp18);
      rig.leftArm.rotation.z = THREE.MathUtils.lerp(rig.leftArm.rotation.z, lArmRz, damp18);
      rig.leftForearm.rotation.x = THREE.MathUtils.lerp(rig.leftForearm.rotation.x, lForeRx, damp18);
      rig.leftForearm.rotation.z = THREE.MathUtils.lerp(rig.leftForearm.rotation.z, lForeRz, damp18);
    }
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }
}
