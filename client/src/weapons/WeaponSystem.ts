import * as THREE from 'three';
import { HeroId } from '../../../shared/heroes';
import { LocalSkillState } from '../../../shared/protocol';
import {
  rayIntersectAllPlayers,
  rayIntersectArena,
  rayIntersectArenaPiercing,
  rayIntersectPlayers,
  TargetHitboxQuery,
  Vec3Tuple
} from '../../../shared/physicsMath';
import { EquipSlot, PrimaryWeaponId, WeaponDef, WeaponId, WEAPONS } from '../../../shared/weapons';
import { AudioEngine } from '../core/AudioEngine';
import { PlayerController } from '../player/PlayerController';
import { EffectsPool } from './EffectsPool';
import { ArsenalViewmodels, createArsenalViewmodels, isGunViewmodelId } from './ViewmodelFactory';

export interface LocalShotAction {
  weaponId: WeaponId;
  origin: Vec3Tuple;
  dir: Vec3Tuple;
  pellets?: Vec3Tuple[];
}

export interface LocalMeleeAction {
  origin: Vec3Tuple;
  dir: Vec3Tuple;
  heavy: boolean;
}

export interface WeaponHudSnapshot {
  slot: EquipSlot;
  primaryWeapon: PrimaryWeaponId;
  activeWeaponId: WeaponId;
  activeWeaponName: string;
  ammoCurrent: number;
  ammoReserve: number;
  isInfiniteMag: boolean;
  isReloading: boolean;
  reloadProgress: number;
  adsProgress: number;
  sniperScopeActive: boolean;
  crosshairSpreadPx: number;
  crosshairStyle: WeaponDef['crosshairStyle'];
}

export interface WeaponNetworkCallbacks {
  onFire: (action: LocalShotAction) => void;
  onReload: (weaponId: WeaponId) => void;
  onMelee: (action: LocalMeleeAction) => void;
}

export class WeaponSystem {
  public readonly viewmodels: ArsenalViewmodels;
  public slot: EquipSlot = 'primary';
  public primaryWeapon: PrimaryWeaponId = 'm4a1';

  public primaryAmmo = WEAPONS.m4a1.magSize;
  public primaryReserve = WEAPONS.m4a1.reserveAmmo;
  public pistolAmmo = WEAPONS.p250.magSize;
  public pistolReserve = WEAPONS.p250.reserveAmmo;
  public railgunShots = 0;

  private fireCooldown = 0;
  private isReloading = false;
  private isShellReloading = false;
  private reloadTimer = 0;
  private reloadDuration = 1.85;
  private reloadStage = 0;

  private bloom = 0;
  private adsProgress = 0;
  private equipAnim = 0;
  private recoilKickZ = 0;
  private recoilVelZ = 0;
  private recoilKickRot = 0;
  private recoilVelRot = 0;
  private recoilRoll = 0;
  private recoilVelRoll = 0;
  private pumpCycleAnim = 0;
  private muzzleFlashTimer = 0;
  private knifeSwingTimer = 0;
  private knifeHeavySwing = false;
  private knifeComboIndex = 0;
  private bobTimer = 0;
  private breatheTimer = 0;
  private swayX = 0;
  private swayY = 0;
  private airDip = 0;
  private slideBlend = 0;
  private inspectTimer = 0;
  private wasFiringLastFrame = false;
  private lastVisibleWeapon: WeaponId = 'm4a1';
  private skillGestureTimer = 0;
  private skillGestureStyle: 'throw' | 'pulse' | 'thrust' = 'pulse';
  private landBounce = 0;
  private landBounceVel = 0;
  private sprintBlend = 0;
  private lastCloakVisual = false;
  private lastOverdriveVisual = false;
  private lastFiestaVisual = false;
  private quickMeleeReturnSlot: EquipSlot | null = null;
  private quickMeleeReturnTimer = 0;
  private lowPowerMode = false;

  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpPelletDir = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpMuzzle = new THREE.Vector3();
  private readonly tmpEject = new THREE.Vector3();
  private readonly tmpEnd = new THREE.Vector3();
  private readonly tmpNormal = new THREE.Vector3();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly audio: AudioEngine,
    private readonly effects: EffectsPool,
    private readonly callbacks: WeaponNetworkCallbacks
  ) {
    this.viewmodels = createArsenalViewmodels();
    this.camera.add(this.viewmodels.container);
    this.applyVisibility();
  }

  public get activeWeaponId(): WeaponId {
    if (this.railgunShots > 0) return 'railgun';
    if (this.slot === 'pistol') return 'p250';
    if (this.slot === 'knife') return 'knife';
    return this.primaryWeapon;
  }

  public get activeDef(): WeaponDef {
    return WEAPONS[this.activeWeaponId];
  }

  public syncFromServerSpawn(
    primaryWeapon: PrimaryWeaponId,
    primaryAmmo: number,
    primaryReserve: number,
    pistolAmmo: number,
    pistolReserve: number
  ): void {
    this.primaryWeapon = primaryWeapon;
    this.primaryAmmo = primaryAmmo;
    this.primaryReserve = primaryReserve;
    this.pistolAmmo = pistolAmmo;
    this.pistolReserve = pistolReserve;
    this.railgunShots = 0;
    this.slot = 'primary';
    this.quickMeleeReturnSlot = null;
    this.quickMeleeReturnTimer = 0;
    this.isReloading = false;
    this.isShellReloading = false;
    this.reloadTimer = 0;
    this.fireCooldown = 0.2;
    this.adsProgress = 0;
    this.bloom = 0;
    this.inspectTimer = 0;
    this.recoilKickZ = 0;
    this.recoilVelZ = 0;
    this.recoilKickRot = 0;
    this.recoilVelRot = 0;
    this.recoilRoll = 0;
    this.recoilVelRoll = 0;
    this.landBounce = 0;
    this.landBounceVel = 0;
    this.equipAnim = 0.9;
    this.viewmodels.container.visible = true;
    this.applyVisibility();
  }

  public syncAmmoFromServer(
    primaryWeapon: PrimaryWeaponId,
    primaryAmmo: number,
    primaryReserve: number,
    pistolAmmo: number,
    pistolReserve: number,
    railgunShots: number,
    reloadingUntil: number
  ): void {
    const prevRail = this.railgunShots;
    this.primaryWeapon = primaryWeapon;
    this.primaryAmmo = primaryAmmo;
    this.primaryReserve = primaryReserve;
    this.pistolAmmo = pistolAmmo;
    this.pistolReserve = pistolReserve;
    this.railgunShots = railgunShots;

    if (prevRail !== railgunShots) {
      this.equipAnim = 0.6;
      this.applyVisibility();
    }
    if (reloadingUntil <= Date.now()) {
      this.isReloading = false;
      this.isShellReloading = false;
      this.reloadTimer = 0;
    }
  }

  public setHeroVisual(heroId: HeroId): void {
    this.viewmodels.setHeroPalette(heroId);
  }

  public setLowPowerMode(lowPower: boolean): void {
    if (this.lowPowerMode === lowPower) return;
    this.lowPowerMode = lowPower;
    const ml = this.viewmodels.muzzleLight;
    if (lowPower) {
      ml.intensity = 0;
      if (ml.parent) ml.parent.remove(ml);
    } else if (!ml.parent) {
      this.viewmodels.container.add(ml);
    }
  }

  public triggerInspect(): void {
    if (this.isReloading || this.adsProgress > 0.15 || this.fireCooldown > 0.05 || this.inspectTimer > 0.15) return;
    this.inspectTimer = 1.9;
  }

  public getRailgunMuzzleWorldPos(out: THREE.Vector3): void {
    this.viewmodels.guns.railgun.muzzleAnchor.getWorldPosition(out);
  }

  public selectSlot(slot: EquipSlot): void {
    if (this.railgunShots > 0 || slot === this.slot) return;
    this.quickMeleeReturnSlot = null;
    this.quickMeleeReturnTimer = 0;
    this.slot = slot;
    this.isReloading = false;
    this.isShellReloading = false;
    this.reloadTimer = 0;
    this.adsProgress = 0;
    this.inspectTimer = 0;
    this.equipAnim = 1.0;
    this.fireCooldown = Math.max(this.fireCooldown, 0.2);
    this.applyVisibility();
  }

  public cycleSlot(dir: 1 | -1): void {
    if (this.railgunShots > 0) return;
    const order: EquipSlot[] = ['primary', 'pistol', 'knife'];
    const idx = order.indexOf(this.slot);
    const next = order[(idx + dir + order.length) % order.length];
    this.selectSlot(next);
  }

  public triggerQuickMelee(): void {
    if (this.fireCooldown > 0.05 || this.quickMeleeReturnTimer > 0) return;
    if (this.slot !== 'knife') {
      this.quickMeleeReturnSlot = this.slot;
      this.slot = 'knife';
      this.isReloading = false;
      this.reloadTimer = 0;
      this.adsProgress = 0;
      this.equipAnim = 0.25;
      this.applyVisibility();
      this.quickMeleeReturnTimer = 0.36;
    }
    this.swingKnife(false);
  }

  public requestReload(reloadSpeedMult = 1.0): void {
    if (this.isReloading || this.slot === 'knife' || this.railgunShots > 0) return;
    const def = this.activeDef;
    const cur = this.slot === 'primary' ? this.primaryAmmo : this.pistolAmmo;
    const res = this.slot === 'primary' ? this.primaryReserve : this.pistolReserve;
    if (cur >= def.magSize || res <= 0) return;

    this.isReloading = true;
    this.inspectTimer = 0;
    this.isShellReloading = Boolean(def.shellReloadMs && this.slot === 'primary');
    const baseMs = this.isShellReloading && def.shellReloadMs ? def.shellReloadMs : def.reloadMs;
    this.reloadDuration = (baseMs / 1000) / Math.max(0.5, reloadSpeedMult);
    this.reloadTimer = this.reloadDuration;
    this.reloadStage = 0;
    this.audio.playReloadStage(this.isShellReloading ? 'in' : 'out', this.activeWeaponId);
    this.callbacks.onReload(this.activeWeaponId);
  }

  public getTargetFov(isAiming: boolean, baseFov = 78): number {
    if (isAiming && !this.isReloading && this.activeWeaponId !== 'knife') {
      if (this.activeDef.hasSniperScope) return this.activeDef.adsFov;
      const ratio = this.activeDef.adsFov / 78;
      return Math.max(24, Math.min(this.activeDef.adsFov, baseFov * ratio));
    }
    return baseFov;
  }

  public getMoveSpeedMultiplier(): number {
    return this.activeDef.moveSpeedMult;
  }

  public triggerSkillGesture(style: 'throw' | 'pulse' | 'thrust', colorHex: number): void {
    this.skillGestureStyle = style;
    this.skillGestureTimer = 0.42;
    this.viewmodels.skillOrbMat.color.setHex(colorHex);
    this.viewmodels.skillHand.visible = true;
  }

  public update(
    dt: number,
    player: PlayerController,
    _mapColliders: THREE.Object3D[],
    skills: LocalSkillState | null,
    remoteTargets: TargetHitboxQuery[]
  ): WeaponHudSnapshot {
    if (skills && skills.railgunShots !== this.railgunShots) {
      this.railgunShots = skills.railgunShots;
      this.applyVisibility();
    }

    if (this.lastVisibleWeapon !== this.activeWeaponId) {
      this.applyVisibility();
    }

    if (!player.alive) {
      this.viewmodels.container.visible = false;
      this.viewmodels.muzzleLight.intensity = 0;
      this.adsProgress = 0;
      return this.buildHud(player, false);
    }

    const overdriveActive = (skills?.overdriveMs ?? 0) > 0;
    const fiestaActive = (skills?.clownFiestaMs ?? 0) > 0;
    const adrenalineActive = (skills?.adrenalineMs ?? 0) > 0;
    const nearSentryActive = Boolean(skills?.nearSentry);
    const reloadSpeedMult = (adrenalineActive ? 1.4 : 1.0) * (nearSentryActive ? 1.2 : 1.0);
    const cloakedActive = (skills?.cloakMs ?? 0) > 0;

    // 1st-person Cloak stealth translucency, Overdrive molten glow & Clown Fiesta emerald glow (only mutates on state flip!)
    if (
      cloakedActive !== this.lastCloakVisual ||
      overdriveActive !== this.lastOverdriveVisual ||
      fiestaActive !== this.lastFiestaVisual
    ) {
      this.lastCloakVisual = cloakedActive;
      this.lastOverdriveVisual = overdriveActive;
      this.lastFiestaVisual = fiestaActive;
      for (const m of this.viewmodels.sharedMats) {
        m.transparent = cloakedActive;
        m.opacity = cloakedActive ? 0.34 : 1.0;
        if (cloakedActive) {
          m.emissive.setHex(0x8b5cf6);
          m.emissiveIntensity = 0.45;
        } else if (overdriveActive) {
          m.emissive.setHex(0xff3b1f);
          m.emissiveIntensity = 0.32;
        } else if (fiestaActive) {
          m.emissive.setHex(0x10b981);
          m.emissiveIntensity = 0.28;
        } else {
          m.emissive.setHex(0x000000);
          m.emissiveIntensity = 0;
        }
        m.needsUpdate = true;
      }
    }

    // Consume player landing impact for crisp 2nd-order spring weapon bounce
    if (player.landImpact > 0) {
      this.landBounceVel += Math.min(1.6, player.landImpact * 1.15);
      player.landImpact = 0;
    }
    this.landBounceVel += (-180 * this.landBounce - 18 * this.landBounceVel) * dt;
    this.landBounce = THREE.MathUtils.clamp(this.landBounce + this.landBounceVel * dt, -0.035, 0.095);
    this.skillGestureTimer = Math.max(0, this.skillGestureTimer - dt);

    if (this.inspectTimer > 0) {
      if (player.isFiring || player.isAiming || player.isSprinting || player.isSliding() || this.isReloading) {
        this.inspectTimer = 0;
      } else {
        this.inspectTimer = Math.max(0, this.inspectTimer - dt);
      }
    }

    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.equipAnim = Math.max(0, this.equipAnim - dt * 4.2);
    this.knifeSwingTimer = Math.max(0, this.knifeSwingTimer - dt * (this.knifeHeavySwing ? 2.4 : 3.6));
    this.pumpCycleAnim = Math.max(0, this.pumpCycleAnim - dt * (this.activeWeaponId === 'awp' ? 1.55 : 2.35));
    this.bloom = Math.max(0, this.bloom - dt * 0.085);

    if (this.quickMeleeReturnTimer > 0) {
      this.quickMeleeReturnTimer -= dt;
      if (this.quickMeleeReturnTimer <= 0 && this.quickMeleeReturnSlot) {
        const ret = this.quickMeleeReturnSlot;
        this.quickMeleeReturnSlot = null;
        if (this.railgunShots === 0 && this.slot === 'knife') {
          this.slot = ret;
          this.equipAnim = 0.65;
          this.applyVisibility();
        }
      }
    }

    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer -= dt;
      if (this.muzzleFlashTimer <= 0) {
        this.viewmodels.muzzleLight.intensity = 0;
        for (const g of Object.values(this.viewmodels.guns)) g.muzzleFlash.visible = false;
      }
    }

    const canAds = this.activeWeaponId !== 'knife' && player.isAiming && !this.isReloading;
    this.adsProgress = THREE.MathUtils.lerp(this.adsProgress, canAds ? 1 : 0, Math.min(1, dt * 15));

    if (this.isReloading) {
      this.reloadTimer -= dt;
      if (this.isShellReloading) {
        if (this.reloadTimer <= 0) {
          const def = this.activeDef;
          if (this.primaryAmmo < def.magSize && this.primaryReserve > 0) {
            this.primaryAmmo++;
            this.primaryReserve--;
            this.pumpCycleAnim = 0.55;
            this.audio.playReloadStage('in', this.activeWeaponId);
          }
          if (this.primaryAmmo < def.magSize && this.primaryReserve > 0) {
            const baseMs = def.shellReloadMs ?? 420;
            this.reloadDuration = (baseMs / 1000) / reloadSpeedMult;
            this.reloadTimer = this.reloadDuration;
          } else {
            this.isReloading = false;
            this.isShellReloading = false;
            this.audio.playReloadStage('rack', this.activeWeaponId);
          }
        }
      } else {
        const p = 1 - this.reloadTimer / Math.max(0.1, this.reloadDuration);
        if (this.reloadStage === 0 && p > 0.42) {
          this.reloadStage = 1;
          this.audio.playReloadStage('in', this.activeWeaponId);
        } else if (this.reloadStage === 1 && p > 0.78) {
          this.reloadStage = 2;
          this.audio.playReloadStage('rack', this.activeWeaponId);
        }
        if (this.reloadTimer <= 0) {
          this.isReloading = false;
          const def = this.activeDef;
          if (this.slot === 'primary') {
            const need = def.magSize - this.primaryAmmo;
            const take = Math.min(need, this.primaryReserve);
            this.primaryAmmo += take;
            this.primaryReserve -= take;
          } else if (this.slot === 'pistol') {
            const need = def.magSize - this.pistolAmmo;
            const take = Math.min(need, this.pistolReserve);
            this.pistolAmmo += take;
            this.pistolReserve -= take;
          }
        }
      }
    }

    const triggerFresh = player.isFiring && !this.wasFiringLastFrame;
    const triggerActive = this.activeDef.automatic ? player.isFiring : triggerFresh;

    // Allow cancelling M870 shell-by-shell reload instantly on fire if >= 1 shell is loaded!
    if (triggerActive && this.isReloading && this.isShellReloading && this.primaryAmmo > 0) {
      this.isReloading = false;
      this.isShellReloading = false;
      this.reloadTimer = 0;
    }

    if (triggerActive && this.fireCooldown <= 0 && !this.isReloading && this.equipAnim < 0.25) {
      if (this.activeWeaponId === 'knife') {
        this.swingKnife(false);
      } else {
        this.fireGun(player, overdriveActive, fiestaActive, reloadSpeedMult, remoteTargets);
      }
    } else if (
      this.activeWeaponId === 'knife' &&
      player.isSecondaryClick &&
      this.fireCooldown <= 0 &&
      this.equipAnim < 0.25
    ) {
      this.swingKnife(true);
      player.isSecondaryClick = false;
    }

    this.wasFiringLastFrame = player.isFiring;

    const sniperScopeActive = this.activeDef.hasSniperScope && this.adsProgress > 0.72;
    this.viewmodels.container.visible = !sniperScopeActive;

    this.animateViewmodels(dt, player);
    return this.buildHud(player, overdriveActive);
  }

  private fireGun(
    player: PlayerController,
    overdriveActive: boolean,
    fiestaActive: boolean,
    reloadSpeedMult: number,
    remoteTargets: TargetHitboxQuery[]
  ): void {
    const def = this.activeDef;
    const wId = this.activeWeaponId;

    if (wId === 'railgun') {
      if (this.railgunShots <= 0) return;
      this.railgunShots--;
    } else if (!overdriveActive) {
      const curAmmo = this.slot === 'primary' ? this.primaryAmmo : this.pistolAmmo;
      const curRes = this.slot === 'primary' ? this.primaryReserve : this.pistolReserve;
      if (curAmmo <= 0) {
        this.fireCooldown = 0.22;
        this.audio.playEmptyClick();
        if (curRes > 0) this.requestReload(reloadSpeedMult);
        return;
      }
      if (this.slot === 'primary') this.primaryAmmo--;
      else this.pistolAmmo--;
    }

    const overdriveMult = wId === 'awp' || wId === 'm870' ? 1.15 : 1.35;
    const fiestaMult = wId === 'awp' || wId === 'm870' ? 1.12 : 1.25;
    const rateMult = overdriveActive ? overdriveMult : fiestaActive ? fiestaMult : 1.0;
    this.fireCooldown = (def.fireIntervalMs / 1000) / rateMult;
    const spread = this.computeSpread(player);
    this.bloom = Math.min(def.maxBloom, this.bloom + def.bloomPerShot);

    this.camera.getWorldPosition(this.tmpOrigin);
    this.camera.getWorldDirection(this.tmpDir);
    this.tmpRight.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
    this.tmpUp.setFromMatrixColumn(this.camera.matrixWorld, 1).normalize();

    const gunRig = isGunViewmodelId(wId) ? this.viewmodels.guns[wId] : this.viewmodels.guns.m4a1;
    gunRig.muzzleAnchor.getWorldPosition(this.tmpMuzzle);

    const pelletDirs: Vec3Tuple[] = [];
    for (let p = 0; p < def.pellets; p++) {
      const totalSpread = spread + def.pelletSpread;
      const rx = (Math.random() - 0.5) * 2 * totalSpread;
      const ry = (Math.random() - 0.5) * 2 * totalSpread;
      this.tmpPelletDir
        .copy(this.tmpDir)
        .addScaledVector(this.tmpRight, rx)
        .addScaledVector(this.tmpUp, ry)
        .normalize();
      pelletDirs.push([this.tmpPelletDir.x, this.tmpPelletDir.y, this.tmpPelletDir.z]);

      const thickness = wId === 'railgun' ? 3.2 : wId === 'awp' ? 1.85 : wId === 'm870' ? 0.85 : 1.0;
      const duration = wId === 'railgun' ? 0.32 : wId === 'awp' ? 0.2 : 0.09;
      const originTuple: Vec3Tuple = [this.tmpOrigin.x, this.tmpOrigin.y, this.tmpOrigin.z];
      const dirTuple: Vec3Tuple = [this.tmpPelletDir.x, this.tmpPelletDir.y, this.tmpPelletDir.z];

      if (wId === 'railgun') {
        // Collateral Multi-Pierce hyper-beam: pierces all lined-up enemies + 1 wall layer!
        const wallHit = rayIntersectArenaPiercing(originTuple, dirTuple, def.range);
        const maxDist = wallHit ? wallHit.dist : def.range;
        const enemyHits = rayIntersectAllPlayers(originTuple, dirTuple, maxDist, remoteTargets);
        this.tmpNormal.copy(this.tmpPelletDir).negate();
        for (const eh of enemyHits) {
          this.tmpEnd.set(eh.point[0], eh.point[1], eh.point[2]);
          this.effects.spawnImpactSparks(this.tmpEnd, this.tmpNormal, true);
        }
        if (wallHit) {
          this.tmpEnd.set(wallHit.point[0], wallHit.point[1], wallHit.point[2]);
          this.tmpNormal.set(wallHit.normal[0], wallHit.normal[1], wallHit.normal[2]);
          this.effects.spawnTracer(this.tmpMuzzle, this.tmpEnd, def.tracerColor, thickness, duration);
          this.effects.spawnImpactSparks(this.tmpEnd, this.tmpNormal, false);
        } else {
          this.tmpEnd.copy(this.tmpOrigin).addScaledVector(this.tmpPelletDir, Math.min(def.range, 110));
          this.effects.spawnTracer(this.tmpMuzzle, this.tmpEnd, def.tracerColor, thickness, duration);
        }
      } else {
        // Ultra-fast pure AABB/Ramp math raycast (matches server 100% & ~100x faster than triangle Raycaster!)
        const wallHit = rayIntersectArena(originTuple, dirTuple, def.range);
        const wallDist = wallHit ? wallHit.dist : def.range;
        const enemyHit = rayIntersectPlayers(originTuple, dirTuple, wallDist, remoteTargets);

        if (enemyHit) {
          this.tmpEnd.set(enemyHit.point[0], enemyHit.point[1], enemyHit.point[2]);
          this.tmpNormal.copy(this.tmpPelletDir).negate();
          this.effects.spawnTracer(this.tmpMuzzle, this.tmpEnd, def.tracerColor, thickness, duration);
          this.effects.spawnImpactSparks(this.tmpEnd, this.tmpNormal, true);
        } else if (wallHit) {
          this.tmpEnd.set(wallHit.point[0], wallHit.point[1], wallHit.point[2]);
          this.tmpNormal.set(wallHit.normal[0], wallHit.normal[1], wallHit.normal[2]);
          this.effects.spawnTracer(this.tmpMuzzle, this.tmpEnd, def.tracerColor, thickness, duration);
          this.effects.spawnImpactSparks(this.tmpEnd, this.tmpNormal, false);
        } else {
          this.tmpEnd.copy(this.tmpOrigin).addScaledVector(this.tmpPelletDir, Math.min(def.range, 90));
          this.effects.spawnTracer(this.tmpMuzzle, this.tmpEnd, def.tracerColor, thickness, duration);
        }
      }
    }

    gunRig.muzzleFlash.visible = true;
    gunRig.muzzleFlash.rotation.z = Math.random() * Math.PI * 2;
    if (!this.lowPowerMode) {
      this.viewmodels.muzzleLight.intensity = wId === 'railgun' || wId === 'm870' || wId === 'awp' ? 1.45 : 0.95;
    }
    this.muzzleFlashTimer = 0.032;

    if (wId !== 'railgun' && !this.lowPowerMode) {
      gunRig.ejectAnchor.getWorldPosition(this.tmpEject);
      this.effects.spawnShellCasing(this.tmpEject, this.tmpRight, this.tmpUp, this.tmpDir, wId === 'm870');
    }

    if (wId === 'm870' || wId === 'awp' || wId === 'p250') {
      this.pumpCycleAnim = 1.0;
    }

    const adsMult = THREE.MathUtils.lerp(1.0, 0.56, this.adsProgress);
    const crouchMult = player.isCrouching ? 0.72 : 1.0;
    player.addRecoil(
      def.recoilPitch * adsMult * crouchMult,
      (Math.random() - 0.5) * 2 * def.recoilYaw * adsMult
    );
    const heavyGun = wId === 'm870' || wId === 'awp' || wId === 'railgun';
    this.recoilVelZ += (heavyGun ? 1.55 : 0.72) * (1 - this.adsProgress * 0.35);
    this.recoilVelRot += (heavyGun ? 2.4 : 1.05) * (1 - this.adsProgress * 0.42);
    this.recoilVelRoll += (Math.random() - 0.5) * (heavyGun ? 1.6 : 0.95);
    this.inspectTimer = 0;

    this.audio.playWeaponFire(wId, 0, 0);

    this.callbacks.onFire({
      weaponId: wId,
      origin: [this.tmpOrigin.x, this.tmpOrigin.y, this.tmpOrigin.z],
      dir: pelletDirs[0],
      pellets: def.pellets > 1 ? pelletDirs : undefined
    });

    if (wId === 'railgun' && this.railgunShots <= 0) {
      this.applyVisibility();
    } else if (!overdriveActive && wId !== 'railgun') {
      const rem = this.slot === 'primary' ? this.primaryAmmo : this.pistolAmmo;
      const res = this.slot === 'primary' ? this.primaryReserve : this.pistolReserve;
      if (rem === 0 && res > 0) this.requestReload(reloadSpeedMult);
    }
  }

  private swingKnife(heavy: boolean): void {
    this.fireCooldown = heavy ? 0.58 : WEAPONS.knife.fireIntervalMs / 1000;
    this.knifeHeavySwing = heavy;
    if (!heavy) this.knifeComboIndex = (this.knifeComboIndex + 1) % 2;
    this.knifeSwingTimer = 1.0;
    this.inspectTimer = 0;
    this.audio.playKnifeSwing(heavy);

    this.camera.getWorldPosition(this.tmpOrigin);
    this.camera.getWorldDirection(this.tmpDir);

    this.callbacks.onMelee({
      origin: [this.tmpOrigin.x, this.tmpOrigin.y, this.tmpOrigin.z],
      dir: [this.tmpDir.x, this.tmpDir.y, this.tmpDir.z],
      heavy
    });
  }

  private computeSpread(player: PlayerController): number {
    const def = this.activeDef;
    const base = THREE.MathUtils.lerp(def.hipSpread, def.adsSpread, this.adsProgress);
    const speedRatio = Math.min(1, player.getHorizontalSpeed() / 9.0);
    const moveAdd = speedRatio * def.moveSpreadPenalty * (1 - this.adsProgress * 0.65);
    const airAdd = player.onGround ? 0 : def.airSpreadPenalty * (player.isHovering ? 0.2 : 1.0);
    const sliding = player.isSliding();
    // Sliding sacrifices shooting accuracy for mobility — never inherits stationary crouch bonus
    const slideAdd = sliding ? def.moveSpreadPenalty * 1.25 : 0;
    const crouchMult = player.isCrouching && !sliding ? 0.68 : 1.0;
    return (base + moveAdd + airAdd + slideAdd + this.bloom) * crouchMult;
  }

  private animateViewmodels(dt: number, player: PlayerController): void {
    const speed = player.getHorizontalSpeed();
    const sliding = player.isSliding();
    const damp12 = Math.min(1, dt * 12);

    // 2nd-order Spring-Damper recoil physics (snappy punch + realistic physical settle!)
    this.recoilVelZ += (-240 * this.recoilKickZ - 24 * this.recoilVelZ) * dt;
    this.recoilKickZ = THREE.MathUtils.clamp(this.recoilKickZ + this.recoilVelZ * dt, -0.015, 0.13);

    this.recoilVelRot += (-210 * this.recoilKickRot - 22 * this.recoilVelRot) * dt;
    this.recoilKickRot = THREE.MathUtils.clamp(this.recoilKickRot + this.recoilVelRot * dt, -0.03, 0.24);

    this.recoilVelRoll += (-190 * this.recoilRoll - 19 * this.recoilVelRoll) * dt;
    this.recoilRoll = THREE.MathUtils.clamp(this.recoilRoll + this.recoilVelRoll * dt, -0.14, 0.14);

    // Organic Figure-8 walk/sprint bob + idle breathing drift
    this.breatheTimer += dt;
    const movingOnGround = player.onGround && !sliding && speed > 0.45;
    if (movingOnGround) {
      this.bobTimer += dt * (player.isSprinting ? 11.4 : player.isCrouching ? 6.6 : 8.4);
    }

    const adsDamp = 1 - this.adsProgress * 0.88;
    const moveScale = movingOnGround ? Math.min(1, speed / 7.5) * adsDamp : 0;
    const fig8X = Math.sin(this.bobTimer) * (player.isSprinting ? 0.017 : 0.011) * moveScale;
    const fig8Y = Math.sin(this.bobTimer * 2) * (player.isSprinting ? 0.012 : 0.0075) * moveScale;
    const fig8Roll = Math.cos(this.bobTimer) * (player.isSprinting ? 0.032 : 0.016) * moveScale;

    const idleX = Math.cos(this.breatheTimer * 1.4) * 0.0022 * adsDamp;
    const idleY = Math.sin(this.breatheTimer * 2.1) * 0.0032 * adsDamp;

    // Smooth mouse-look inertia & airborne vertical lag
    this.swayX = THREE.MathUtils.lerp(this.swayX, player.lookDeltaX * 1.25, damp12);
    this.swayY = THREE.MathUtils.lerp(this.swayY, player.lookDeltaY * 1.25, damp12);
    const targetAirDip = player.onGround ? 0 : THREE.MathUtils.clamp(-player.velocity.y * 0.0048, -0.04, 0.045);
    this.airDip = THREE.MathUtils.lerp(this.airDip, targetAirDip, damp12);

    const wantsSprintPose =
      player.isSprinting && !sliding && !this.isReloading && this.adsProgress < 0.1 && this.fireCooldown <= 0;
    this.sprintBlend = THREE.MathUtils.lerp(this.sprintBlend, wantsSprintPose ? 1 : 0, damp12);
    this.slideBlend = THREE.MathUtils.lerp(this.slideBlend, sliding ? 1 : 0, damp12);

    // Weighted equip draw curve with slight settle bounce
    const eqT = 1 - this.equipAnim;
    const equipDrop = this.equipAnim > 0 ? Math.pow(this.equipAnim, 1.7) * 0.28 - Math.sin(eqT * Math.PI) * 0.016 : 0;
    const equipTilt = this.equipAnim * 0.42;

    // Animate dedicated 1st-person Left-Hand Skill Casting Gauntlet
    if (this.skillGestureTimer > 0) {
      const p = 1 - this.skillGestureTimer / 0.42;
      const arc = Math.sin(p * Math.PI);
      this.viewmodels.skillHand.visible = true;
      if (this.skillGestureStyle === 'throw') {
        this.viewmodels.skillHand.position.set(-0.24 + arc * 0.2, -0.3 + arc * 0.26, -0.22 - arc * 0.34);
        this.viewmodels.skillHand.rotation.set(arc * 0.95, -0.28, 0.26);
      } else if (this.skillGestureStyle === 'thrust') {
        this.viewmodels.skillHand.position.set(-0.24, -0.21 + arc * 0.12, -0.24 - arc * 0.34);
        this.viewmodels.skillHand.rotation.set(0.12, -0.14, 0);
      } else {
        this.viewmodels.skillHand.position.set(-0.18, -0.25 + arc * 0.18, -0.28 - arc * 0.16);
        this.viewmodels.skillHand.rotation.set(-arc * 0.38, 0.28, -arc * 0.35);
      }
    } else {
      this.viewmodels.skillHand.visible = false;
    }

    const wId = this.activeWeaponId;
    if (isGunViewmodelId(wId)) {
      const gun = this.viewmodels.guns[wId];

      // Reset articulated hands & shell to rest pose cleanly before layering reload / bolt / pump offsets
      gun.leftHand.position.copy(gun.baseLeftHandPos);
      gun.leftHand.rotation.copy(gun.baseLeftHandRot);
      gun.rightHand.position.copy(gun.baseRightHandPos);
      gun.rightHand.rotation.copy(gun.baseRightHandRot);
      if (gun.shellMesh) gun.shellMesh.visible = false;

      // Multi-phase 2-Handed Reload Choreography!
      let reloadTiltZ = 0;
      let reloadPitch = 0;
      let reloadYaw = 0;
      let reloadBumpY = 0;
      let reloadBumpZ = 0;

      if (this.isReloading) {
        const p = THREE.MathUtils.clamp(1 - this.reloadTimer / Math.max(0.1, this.reloadDuration), 0, 1);

        if (this.isShellReloading && wId === 'm870') {
          // M870 Shotgun Shell-by-Shell: cant gun side-up + left hand physically feeds red buckshot shell!
          reloadTiltZ = -0.54;
          reloadPitch = 0.22;
          reloadYaw = 0.2;
          if (gun.shellMesh) gun.shellMesh.visible = p < 0.78;
          const feed = Math.sin(p * Math.PI);
          const pushBump = p > 0.55 && p < 0.86 ? Math.sin(((p - 0.55) / 0.31) * Math.PI) : 0;
          gun.leftHand.position.set(
            gun.baseLeftHandPos.x + 0.04,
            gun.baseLeftHandPos.y - 0.19 + feed * 0.175,
            -0.04 - feed * 0.03
          );
          gun.leftHand.rotation.set(0.45 - feed * 0.3, 0.35, -0.45);
          reloadBumpY = pushBump * 0.018;
        } else {
          // Mag-Fed 4-Phase Reload (Cant & Grab -> Pull Out -> Slam Fresh Mag -> Slap Bolt/Slide!)
          const smoothEase = Math.sin(Math.min(1, p / 0.18) * (Math.PI / 2)) *
            (p > 0.85 ? Math.cos(((p - 0.85) / 0.15) * (Math.PI / 2)) : 1);
          reloadTiltZ = 0.52 * smoothEase;
          reloadPitch = -0.22 * smoothEase;
          reloadYaw = 0.18 * smoothEase;

          if (p < 0.18) {
            // Phase 1: Left hand leaves handguard & grips magazine
            const t = p / 0.18;
            gun.leftHand.position.set(
              THREE.MathUtils.lerp(gun.baseLeftHandPos.x, -0.025, t),
              THREE.MathUtils.lerp(gun.baseLeftHandPos.y, gun.baseMagY - 0.02, t),
              THREE.MathUtils.lerp(gun.baseLeftHandPos.z, gun.baseMagZ, t)
            );
          } else if (p < 0.45) {
            // Phase 2: Left hand pulls spent mag down out of receiver
            const t = (p - 0.18) / 0.27;
            const drop = t * t * 0.3;
            if (gun.magMesh) gun.magMesh.position.y = gun.baseMagY - drop;
            gun.leftHand.position.set(-0.025, gun.baseMagY - 0.02 - drop, gun.baseMagZ + t * 0.04);
            reloadBumpY = -t * 0.014;
          } else if (p < 0.74) {
            // Phase 3: Left hand drives fresh magazine straight up into magwell with tactile seat jolt!
            const t = (p - 0.45) / 0.29;
            const rise = (1 - t) * (1 - t) * 0.3;
            if (gun.magMesh) gun.magMesh.position.y = gun.baseMagY - rise;
            gun.leftHand.position.set(-0.025, gun.baseMagY - 0.02 - rise, gun.baseMagZ);
            if (t > 0.82) {
              const jolt = Math.sin(((t - 0.82) / 0.18) * Math.PI);
              reloadBumpY = jolt * 0.024;
              reloadPitch += jolt * 0.07;
            }
          } else {
            // Phase 4: Left hand slaps charging handle / slide release & returns to handguard!
            if (gun.magMesh) gun.magMesh.position.y = gun.baseMagY;
            const t = (p - 0.74) / 0.26;
            if (t < 0.55) {
              const s = t / 0.55;
              const slap = Math.sin(s * Math.PI);
              gun.leftHand.position.set(-0.065 + slap * 0.025, 0.015, gun.baseMagZ + 0.03 + slap * 0.05);
              reloadBumpZ = slap * 0.022;
              reloadTiltZ -= slap * 0.14;
            } else {
              const ret = (t - 0.55) / 0.45;
              gun.leftHand.position.set(
                THREE.MathUtils.lerp(-0.065, gun.baseLeftHandPos.x, ret),
                THREE.MathUtils.lerp(0.015, gun.baseLeftHandPos.y, ret),
                THREE.MathUtils.lerp(gun.baseMagZ + 0.03, gun.baseLeftHandPos.z, ret)
              );
            }
          }
        }
      } else if (gun.magMesh) {
        gun.magMesh.position.y = gun.baseMagY;
      }

      // Hide left support hand while left skill gauntlet is casting!
      gun.leftHand.visible = this.skillGestureTimer <= 0.02;

      // Weapon Mechanical Cycling (Shotgun forend + left hand pump, AWP bolt + right hand cycle, P250 slide)
      let boltGunRoll = 0;
      if (gun.movingPart) {
        const cycle = Math.sin(this.pumpCycleAnim * Math.PI);
        if (wId === 'm870') {
          const pumpPull = cycle * 0.105;
          gun.movingPart.position.z = gun.basePartZ + pumpPull;
          if (!this.isReloading) {
            gun.leftHand.position.z = gun.baseLeftHandPos.z + pumpPull;
            gun.leftHand.position.y = gun.baseLeftHandPos.y - cycle * 0.012;
          }
          boltGunRoll = cycle * 0.07;
        } else if (wId === 'awp') {
          const lift = Math.sin(Math.min(1, this.pumpCycleAnim * 2.2) * Math.PI);
          const pull = Math.sin(Math.max(0, (this.pumpCycleAnim - 0.15) / 0.7) * Math.PI);
          gun.movingPart.position.z = gun.basePartZ + pull * 0.085;
          gun.movingPart.rotation.z = lift * 0.85;
          // Right hand physically lifts off grip to work the bolt handle!
          if (this.pumpCycleAnim > 0.04) {
            const handTrack = Math.sin(this.pumpCycleAnim * Math.PI);
            gun.rightHand.position.set(
              THREE.MathUtils.lerp(gun.baseRightHandPos.x, 0.075, handTrack),
              THREE.MathUtils.lerp(gun.baseRightHandPos.y, 0.018, handTrack),
              THREE.MathUtils.lerp(gun.baseRightHandPos.z, gun.basePartZ + pull * 0.085 + 0.02, handTrack)
            );
            boltGunRoll = -handTrack * 0.18;
          }
        } else if (wId === 'p250') {
          gun.movingPart.position.z = gun.basePartZ + cycle * 0.062;
        }
      }

      // Sleek Weapon Inspect (Key T): tilts & rotates weapon to admire both sides + hero gauntlets
      let inspectX = 0;
      let inspectY = 0;
      let inspectPitch = 0;
      let inspectYaw = 0;
      let inspectRoll = 0;
      if (this.inspectTimer > 0) {
        const ip = 1 - this.inspectTimer / 1.9;
        const env = Math.sin(ip * Math.PI);
        inspectX = -0.075 * env;
        inspectY = 0.042 * env;
        inspectPitch = 0.16 * env;
        inspectYaw = Math.sin(ip * Math.PI * 2) * 0.58;
        inspectRoll = 0.55 * env;
      }

      // Tactical Slide Cant (32° John-Wick / Apex Legends canted weapon hold!)
      const slideX = -0.045 * this.slideBlend * adsDamp;
      const slideY = -0.032 * this.slideBlend * adsDamp;
      const slideRoll = 0.56 * this.slideBlend * adsDamp;
      const slideYaw = 0.22 * this.slideBlend * adsDamp;

      const strafeRollGun = -player.getStrafeInput() * 0.048 * adsDamp;

      const rx =
        THREE.MathUtils.lerp(gun.hipPos.x, gun.adsPos.x, this.adsProgress) +
        fig8X +
        idleX +
        inspectX +
        slideX -
        this.sprintBlend * 0.055 +
        this.swayX * adsDamp;
      const ry =
        THREE.MathUtils.lerp(gun.hipPos.y, gun.adsPos.y, this.adsProgress) +
        fig8Y +
        idleY +
        inspectY +
        slideY +
        reloadBumpY -
        equipDrop -
        this.landBounce -
        this.airDip -
        this.sprintBlend * 0.062 +
        this.swayY * adsDamp;
      const rz =
        THREE.MathUtils.lerp(gun.hipPos.z, gun.adsPos.z, this.adsProgress) +
        this.recoilKickZ +
        reloadBumpZ;
      gun.root.position.set(rx, ry, rz);

      gun.root.rotation.set(
        this.recoilKickRot + reloadPitch + inspectPitch - equipTilt - this.sprintBlend * 0.22 + this.swayY * 1.1 * adsDamp,
        this.swayX * 0.9 * adsDamp + reloadYaw + inspectYaw + slideYaw + this.sprintBlend * 0.44,
        reloadTiltZ +
          inspectRoll +
          slideRoll +
          boltGunRoll +
          this.recoilRoll +
          fig8Roll +
          strafeRollGun -
          this.sprintBlend * 0.28
      );
    } else if (wId === 'knife') {
      // Alternating Left/Right Diagonal Slash Combo + Heavy Overhead Lunge!
      const p = 1 - this.knifeSwingTimer;
      const swing = this.knifeSwingTimer > 0 ? Math.sin(p * Math.PI) : 0;
      const comboSign = this.knifeComboIndex === 0 ? 1 : -1;

      if (this.knifeHeavySwing && this.knifeSwingTimer > 0) {
        // Heavy right-click overhead wind-up -> lethal forward stab!
        const wind = p < 0.3 ? p / 0.3 : 0;
        const thrust = p >= 0.3 ? Math.sin(((p - 0.3) / 0.7) * Math.PI) : 0;
        this.viewmodels.knife.position.set(
          0.22 + fig8X - thrust * 0.14 + this.swayX,
          -0.2 + fig8Y + wind * 0.18 - thrust * 0.06 - equipDrop - this.landBounce,
          -0.34 + wind * 0.12 - thrust * 0.36
        );
        this.viewmodels.knife.rotation.set(
          0.35 * wind - thrust * 1.15,
          0.25 + thrust * 0.42,
          -0.15 - thrust * 0.55
        );
      } else {
        this.viewmodels.knife.position.set(
          0.25 + fig8X + idleX - swing * 0.34 * comboSign + this.swayX,
          -0.22 + fig8Y + idleY - equipDrop - this.landBounce - this.airDip + swing * 0.1,
          -0.36 - swing * 0.26
        );
        this.viewmodels.knife.rotation.set(
          -swing * 0.78 - equipTilt * 0.8 + this.sprintBlend * 0.15,
          0.32 + swing * 1.25 * comboSign + this.swayX * 0.8,
          -0.22 - swing * 1.05 * comboSign + fig8Roll
        );
      }
    }
  }

  private applyVisibility(): void {
    const active = this.activeWeaponId;
    this.lastVisibleWeapon = active;
    for (const [id, rig] of Object.entries(this.viewmodels.guns)) {
      rig.root.visible = id === active;
      rig.muzzleFlash.visible = false;
    }
    this.viewmodels.knife.visible = active === 'knife';
  }

  private buildHud(player: PlayerController, overdriveActive: boolean): WeaponHudSnapshot {
    const def = this.activeDef;
    const wId = this.activeWeaponId;
    const spreadRad = wId === 'knife' ? 0.008 : this.computeSpread(player) + def.pelletSpread * 0.65;
    const spreadPx = Math.round(THREE.MathUtils.clamp(6 + spreadRad * 540, 5, 44));

    return {
      slot: this.slot,
      primaryWeapon: this.primaryWeapon,
      activeWeaponId: wId,
      activeWeaponName: def.name,
      ammoCurrent:
        wId === 'railgun'
          ? this.railgunShots
          : this.slot === 'primary'
            ? this.primaryAmmo
            : this.slot === 'pistol'
              ? this.pistolAmmo
              : 1,
      ammoReserve:
        wId === 'railgun'
          ? 0
          : this.slot === 'primary'
            ? this.primaryReserve
            : this.slot === 'pistol'
              ? this.pistolReserve
              : 0,
      isInfiniteMag: overdriveActive && wId !== 'railgun' && wId !== 'knife',
      isReloading: this.isReloading,
      reloadProgress: this.isReloading ? 1 - this.reloadTimer / Math.max(0.1, this.reloadDuration) : 0,
      adsProgress: this.adsProgress,
      sniperScopeActive: def.hasSniperScope && this.adsProgress > 0.72,
      crosshairSpreadPx: spreadPx,
      crosshairStyle: def.crosshairStyle
    };
  }
}
