import * as THREE from 'three';
import { HEROES, HeroId, SkillSlot } from '../../../shared/heroes';
import { getZoneNameAt } from '../../../shared/mapData';
import {
  getSupportFloorY,
  rayIntersectArena,
  resolveBotHorizontalCollision,
  Vec3Tuple
} from '../../../shared/physicsMath';
import {
  GameMode,
  LocalSkillState,
  RoomSettings,
  ServerMessage,
  SnapshotMsg,
  TeamId
} from '../../../shared/protocol';
import { PRIMARY_WEAPON_ORDER, PrimaryWeaponId, WEAPONS } from '../../../shared/weapons';
import { DeployablesRenderer, PlacementPreviewKind } from '../entities/DeployablesRenderer';
import { RemoteEntitiesManager } from '../entities/RemoteEntities';
import { ContainerArena } from '../map/ContainerArena';
import { NetClient } from '../network/NetClient';
import { PlayerController } from '../player/PlayerController';
import { HUDManager } from '../ui/HUDManager';
import { EffectsPool } from '../weapons/EffectsPool';
import { WeaponSystem } from '../weapons/WeaponSystem';
import { AudioEngine } from './AudioEngine';
import { CareerStatsData, loadCareerStats, saveCareerStats } from './CareerStats';
import { GameLoop } from './GameLoop';
import { SceneManager } from './SceneManager';
import { GameSettings, getAutoDetectedTier, loadSettings, saveSettings } from './Settings';

type AppScreen = 'lobby' | 'playing' | 'paused';

export class GameApp {
  private readonly sceneManager: SceneManager;
  private readonly audio: AudioEngine;
  private readonly arena: ContainerArena;
  private readonly effects: EffectsPool;
  private readonly deployables: DeployablesRenderer;
  private readonly remoteEntities: RemoteEntitiesManager;
  private readonly player: PlayerController;
  private readonly weapons: WeaponSystem;
  private readonly net: NetClient;
  private readonly hud: HUDManager;
  private readonly loop: GameLoop;

  private screen: AppScreen = 'lobby';
  private isConnecting = false;
  private localPlayerId: string | null = null;
  private localTeam: TeamId = 'none';
  private activeMode: GameMode = 'ffa';
  private matchRecordedEnded = false;
  private latestSnapshot: SnapshotMsg | null = null;
  private localSkills: LocalSkillState | null = null;
  private respawnCountdown = 0;
  private inputSendAccum = 0;
  private menuOrbitAngle = 0.55;
  private wasLockedOnce = false;
  private previewSkillSlot: SkillSlot | null = null;
  private settings: GameSettings;
  private careerStats: CareerStatsData;
  private lobbyRenderAccum = 0;
  private lobbyRenderedOnce = false;
  private lowFpsSeconds = 0;
  private lowFpsBannerShown = false;
  private lowFpsDismissed = false;

  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpCamRight = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.settings = loadSettings();
    this.careerStats = loadCareerStats();
    this.sceneManager = new SceneManager(canvas, this.settings.graphicsQuality, this.settings.resolutionScale);
    this.audio = new AudioEngine();
    this.arena = new ContainerArena(this.sceneManager.scene);
    this.effects = new EffectsPool(this.sceneManager.scene);
    this.deployables = new DeployablesRenderer(this.sceneManager.scene);
    this.remoteEntities = new RemoteEntitiesManager(this.sceneManager.scene, this.audio);
    this.net = new NetClient();

    this.weapons = new WeaponSystem(this.sceneManager.camera, this.audio, this.effects, {
      onFire: (action) => {
        this.net.send({
          type: 'shoot',
          seq: ++this.player.inputSeq,
          weaponId: action.weaponId,
          origin: action.origin,
          dir: action.dir,
          pellets: action.pellets,
          ts: Date.now()
        });
      },
      onReload: (weaponId) => {
        this.net.send({ type: 'reload', weaponId });
      },
      onMelee: (action) => {
        this.net.send({
          type: 'melee',
          origin: action.origin,
          dir: action.dir,
          heavy: action.heavy,
          ts: Date.now()
        });
      }
    });

    this.player = new PlayerController(this.sceneManager.camera, canvas, this.audio, {
      onPointerLockChange: (locked) => this.handlePointerLockChange(locked),
      onSelectSlot: (slot) => this.weapons.selectSlot(slot),
      onCycleSlot: (dir) => {
        if (this.player.adsMode === 'toggle') this.player.isAiming = false;
        this.weapons.cycleSlot(dir);
      },
      onQuickMelee: () => this.weapons.triggerQuickMelee(),
      onInspectWeapon: () => this.weapons.triggerInspect(),
      onReloadRequest: () => this.weapons.requestReload(this.getReloadSpeedMult()),
      onSkillKeyDown: (slot, moveDir) => this.handleSkillKeyDown(slot, moveDir),
      onSkillKeyUp: (slot, moveDir) => this.handleSkillKeyUp(slot, moveDir),
      onCancelSkillPreview: () => {
        if (this.previewSkillSlot !== null) {
          this.previewSkillSlot = null;
          this.deployables.hidePlacementPreview();
          return true;
        }
        return false;
      },
      onScoreboardToggle: (vis) => this.hud.setScoreboardVisible(vis),
      onLobbyQuickWeapon: (weapon) => this.hud.selectPrimaryWeapon(weapon),
      onLobbyQuickHero: (hero) => this.hud.selectHero(hero),
      onCycleHero: (dir) => this.hud.cycleSelectedHero(dir),
      onSlideStart: () => this.hud.triggerSpeedLines(0.35),
      onJumpPadLaunch: () => this.hud.triggerSpeedLines(0.55),
      onOpenChat: () => this.openInGameChat(),
      onPracticeResetCd: () => {
        if (this.activeMode === 'practice' && this.net.connected) {
          this.net.send({ type: 'practice_cmd', action: 'reset_cd' });
          this.audio.playPickup('armor', 0);
        }
      },
      onPracticeFillUlt: () => {
        if (this.activeMode === 'practice' && this.net.connected) {
          this.net.send({ type: 'practice_cmd', action: 'fill_ult' });
          this.audio.playSkillSfx('orb_pickup', 0);
        }
      },
      onPracticeCycleWeapon: () => {
        if (this.activeMode === 'practice' && this.net.connected) {
          const idx = PRIMARY_WEAPON_ORDER.indexOf(this.weapons.primaryWeapon);
          const nextWep = PRIMARY_WEAPON_ORDER[(idx + 1) % PRIMARY_WEAPON_ORDER.length];
          this.hud.selectPrimaryWeapon(nextWep);
          this.net.send({ type: 'practice_cmd', action: 'swap_loadout', primaryWeapon: nextWep });
        }
      },
      onPracticeSwitchHero: (hero) => {
        if (this.activeMode === 'practice' && this.net.connected) {
          this.hud.selectHero(hero);
          this.hud.applyActiveHeroHud(hero);
          this.weapons.setHeroVisual(hero);
          this.net.send({ type: 'practice_cmd', action: 'swap_loadout', heroId: hero });
        }
      }
    });

    this.hud = new HUDManager(this.arena.minimapRects, this.arena.bounds, this.settings, {
      onQuickPlay: (mode, nick, hero, weapon) => void this.startQuickPlay(mode, nick, hero, weapon),
      onPracticeRange: (nick, hero, weapon) => void this.startPracticeRange(nick, hero, weapon),
      onJoinRoom: (roomId, nick, hero, weapon, roomSettings) =>
        void this.startCustomRoom(roomId, nick, hero, weapon, roomSettings),
      onRefreshRooms: () => void this.refreshRoomBrowser(),
      onSelectHero: (hero) => {
        if (this.net.connected) {
          this.net.send({ type: 'set_loadout', heroId: hero });
        }
      },
      onSelectPrimaryWeapon: (weapon) => {
        if (this.net.connected) {
          this.net.send({ type: 'set_loadout', primaryWeapon: weapon });
        }
      },
      onResume: () => this.resumeMatch(),
      onLeaveRoom: () => this.leaveToLobby(),
      onClickResumeHint: () => {
        this.audio.unlock();
        this.player.requestPointerLock();
      },
      onSettingsChange: (next) => this.applySettings(next),
      onEnablePotatoMode: () => {
        const next: GameSettings = {
          ...this.settings,
          graphicsQuality: 'potato',
          resolutionScale: Math.min(this.settings.resolutionScale, 0.65)
        };
        this.lowFpsDismissed = true;
        this.lowFpsBannerShown = false;
        this.hud.setLowFpsToastVisible(false);
        this.hud.syncSettingsControls(next);
        this.applySettings(next, true);
      },
      onDismissLowFpsToast: () => {
        this.lowFpsDismissed = true;
        this.lowFpsBannerShown = false;
        this.hud.setLowFpsToastVisible(false);
      },
      onSendChat: (text) => {
        if (this.net.connected) this.net.send({ type: 'chat_send', text });
      },
      onCloseChat: () => {
        if (this.screen === 'playing' && this.player.alive) {
          this.player.requestPointerLock();
        }
      }
    });

    this.loop = new GameLoop((dt, elapsed) => this.tick(dt, elapsed));
    this.applySettings(this.settings, false);
    this.hud.renderCareerStats(this.careerStats);

    canvas.addEventListener('click', () => {
      if (this.screen === 'playing' && this.player.alive && !this.player.isLocked && !this.hud.isChatOpen) {
        this.audio.unlock();
        this.player.requestPointerLock();
      }
    });

    // Global F9 shortcut to instantly activate Potato Mode during lag spikes
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F9') {
        e.preventDefault();
        const next: GameSettings = {
          ...this.settings,
          graphicsQuality: 'potato',
          resolutionScale: Math.min(this.settings.resolutionScale, 0.65)
        };
        this.lowFpsDismissed = true;
        this.lowFpsBannerShown = false;
        this.hud.setLowFpsToastVisible(false);
        this.hud.syncSettingsControls(next);
        this.applySettings(next, true);
      }
    });

    this.weapons.viewmodels.container.visible = false;
    const autoTier = getAutoDetectedTier();
    const initialStatus =
      autoTier === 'potato'
        ? '⚡ ตรวจพบคอมสเปคประหยัดพลังงาน — เปิด "โหมดสเปคกาก (ลื่นสุด)" ให้อัตโนมัติ!'
        : autoTier === 'low'
          ? '⚡ ตรวจพบการ์ดจอออนบอร์ด — ปรับกราฟิก "กลาง (ปิดเงา)" เพื่อความลื่นอัตโนมัติ'
          : undefined;
    this.hud.showLobby(initialStatus);
    void this.refreshRoomBrowser();

    this.loop.start();
  }

  private applySettings(next: GameSettings, persist = true): void {
    this.settings = { ...next };
    const isPotato = next.graphicsQuality === 'potato';
    this.player.sensitivity = next.sensitivity;
    this.player.baseFov = next.baseFov;
    this.player.adsMode = next.adsMode;
    this.player.crouchMode = next.crouchMode;
    this.audio.setVolume(next.volume);
    this.audio.setLowPowerMode(isPotato);
    this.sceneManager.applyGraphics(next.graphicsQuality, next.resolutionScale);
    this.arena.setGraphicsQuality(next.graphicsQuality);
    this.effects.setGraphicsQuality(next.graphicsQuality);
    this.deployables.setLowPowerMode(isPotato);
    this.weapons.setLowPowerMode(isPotato);
    this.hud.setLowPowerMode(isPotato);
    document.body.classList.toggle('low-fx', isPotato);
    this.loop.fpsCap = next.fpsCap;
    this.lobbyRenderedOnce = false;
    if (isPotato) {
      this.lowFpsSeconds = 0;
      this.lowFpsBannerShown = false;
      this.hud.setLowFpsToastVisible(false);
    }
    if (persist) saveSettings(this.settings);
  }

  private getPlacementPreviewKind(heroId: HeroId, slot: SkillSlot): PlacementPreviewKind | null {
    if (heroId === 'spectre' && slot === 'f') return 'shadow_step';
    if (heroId === 'aegis' && slot === 'q') return 'barricade';
    if (heroId === 'spark' && slot === 'q') return 'sentry';
    if (heroId === 'spark' && slot === 'x') return 'orbital';
    if (heroId === 'clown' && slot === 'q') return 'jackbox';
    return null;
  }

  private getReloadSpeedMult(): number {
    return ((this.localSkills?.adrenalineMs ?? 0) > 0 ? 1.4 : 1.0) * (this.localSkills?.nearSentry ? 1.2 : 1.0);
  }

  private getSlotRecastMs(slot: SkillSlot): number {
    if (slot === 'q') return this.localSkills?.qRecastMs ?? 0;
    if (slot === 'e') return this.localSkills?.eRecastMs ?? 0;
    if (slot === 'f') return this.localSkills?.fRecastMs ?? 0;
    return 0;
  }

  private isSkillLocallyReady(slot: SkillSlot): boolean {
    if ((this.localSkills?.silencedMs ?? 0) > 0) return false;
    if (this.getSlotRecastMs(slot) > 0) return true;
    if (slot === 'q') return (this.localSkills?.qCharges ?? 1) > 0;
    if (slot === 'e') return (this.localSkills?.eCd ?? 0) <= 0;
    if (slot === 'f') return (this.localSkills?.fCd ?? 0) <= 0;
    return (this.localSkills?.ultCharge ?? 0) >= 100;
  }

  private handleSkillKeyDown(slot: SkillSlot, moveDir: Vec3Tuple): void {
    if (!this.net.connected || !this.player.alive) return;
    if ((this.localSkills?.silencedMs ?? 0) > 0) {
      this.audio.playEmptyClick();
      return;
    }
    // Instant Recast bypasses placement preview completely (Pop-Flash, Barricade Blast, Shadow Return, Sentry Overclock)
    if (this.getSlotRecastMs(slot) > 0) {
      if (this.previewSkillSlot !== null) {
        this.previewSkillSlot = null;
        this.deployables.hidePlacementPreview();
      }
      this.castHeroSkill(slot, moveDir);
      return;
    }
    const kind = this.getPlacementPreviewKind(this.hud.activeHeroInMatch, slot);
    if (kind && this.isSkillLocallyReady(slot)) {
      this.previewSkillSlot = slot;
      return;
    }
    this.castHeroSkill(slot, moveDir);
  }

  private handleSkillKeyUp(slot: SkillSlot, moveDir: Vec3Tuple): void {
    if (this.previewSkillSlot === slot) {
      this.previewSkillSlot = null;
      this.deployables.hidePlacementPreview();
      if (this.net.connected && this.player.alive) {
        this.castHeroSkill(slot, moveDir);
      }
    }
  }

  private updateSkillPlacementPreview(elapsed: number): void {
    if (!this.previewSkillSlot || !this.player.alive || !this.player.isLocked) {
      if (this.previewSkillSlot !== null) {
        this.previewSkillSlot = null;
      }
      this.deployables.hidePlacementPreview();
      return;
    }
    const kind = this.getPlacementPreviewKind(this.hud.activeHeroInMatch, this.previewSkillSlot);
    if (!kind || !this.isSkillLocallyReady(this.previewSkillSlot)) {
      this.previewSkillSlot = null;
      this.deployables.hidePlacementPreview();
      return;
    }

    this.sceneManager.camera.getWorldPosition(this.tmpVecA);
    this.sceneManager.camera.getWorldDirection(this.tmpVecB);
    const origin: Vec3Tuple = [this.tmpVecA.x, this.tmpVecA.y, this.tmpVecA.z];
    const dir: Vec3Tuple = [this.tmpVecB.x, this.tmpVecB.y, this.tmpVecB.z];
    const py = this.player.position.y;
    const yaw = this.player.yaw;

    if (kind === 'shadow_step') {
      const hit = rayIntersectArena(origin, dir, 12.5);
      const dist = hit ? Math.max(1.2, hit.dist - 0.75) : 12.0;
      const tx = origin[0] + dir[0] * dist;
      const ty = origin[1] + dir[1] * dist;
      const tz = origin[2] + dir[2] * dist;
      const safe = resolveBotHorizontalCollision(tx, Math.max(0, ty), tz);
      const floorY = getSupportFloorY(safe.x, safe.z, Math.max(py, ty) + 0.5);
      this.deployables.updatePlacementPreview('shadow_step', safe.x, floorY, safe.z, yaw, elapsed);
    } else if (kind === 'barricade') {
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      const bx = this.player.position.x + fx * 2.5;
      const bz = this.player.position.z + fz * 2.5;
      const by = getSupportFloorY(bx, bz, py);
      this.deployables.updatePlacementPreview('barricade', bx, by, bz, yaw, elapsed);
    } else if (kind === 'sentry') {
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      const safe = resolveBotHorizontalCollision(this.player.position.x + fx * 2.1, py, this.player.position.z + fz * 2.1, 0.5);
      const floorY = getSupportFloorY(safe.x, safe.z, py);
      this.deployables.updatePlacementPreview('sentry', safe.x, floorY, safe.z, yaw, elapsed);
    } else if (kind === 'orbital') {
      const hit = rayIntersectArena(origin, dir, 38);
      const dist = hit ? Math.max(2.0, hit.dist - 0.5) : 20;
      const tx = origin[0] + dir[0] * dist;
      const tz = origin[2] + dir[2] * dist;
      const safe = resolveBotHorizontalCollision(tx, py, tz, 0.5);
      const floorY = getSupportFloorY(safe.x, safe.z, py + 4);
      this.deployables.updatePlacementPreview('orbital', safe.x, floorY, safe.z, yaw, elapsed);
    } else if (kind === 'jackbox') {
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      const wallCheck = rayIntersectArena([this.player.position.x, py + 0.8, this.player.position.z], [fx, 0, fz], 2.5);
      const placeDist = wallCheck ? Math.max(0.75, wallCheck.dist - 0.55) : 2.3;
      const safe = resolveBotHorizontalCollision(
        this.player.position.x + fx * placeDist,
        py,
        this.player.position.z + fz * placeDist,
        0.5
      );
      const floorY = getSupportFloorY(safe.x, safe.z, py + 1.0);
      this.deployables.updatePlacementPreview('jackbox', safe.x, floorY, safe.z, yaw, elapsed);
    }
  }

  private castHeroSkill(slot: SkillSlot, moveDir: Vec3Tuple): void {
    if (!this.net.connected || !this.player.alive) return;
    if ((this.localSkills?.silencedMs ?? 0) > 0) {
      this.audio.playEmptyClick();
      return;
    }

    // Check local readiness (including Recast windows) before playing 1st-person casting gesture
    const ready = this.isSkillLocallyReady(slot);

    if (ready) {
      const hero = HEROES[this.hud.activeHeroInMatch];
      const style: 'throw' | 'pulse' | 'thrust' =
        slot === 'e' &&
        (hero.id === 'vanguard' || hero.id === 'spectre' || hero.id === 'pulse' || hero.id === 'clown')
          ? 'throw'
          : slot === 'q' || slot === 'f'
            ? 'thrust'
            : 'pulse';
      this.weapons.triggerSkillGesture(style, hero.colorNum);
    }

    this.sceneManager.camera.getWorldPosition(this.tmpVecA);
    this.sceneManager.camera.getWorldDirection(this.tmpVecB);
    this.net.send({
      type: 'cast_skill',
      slot,
      origin: [this.tmpVecA.x, this.tmpVecA.y, this.tmpVecA.z],
      dir: [this.tmpVecB.x, this.tmpVecB.y, this.tmpVecB.z],
      moveDir,
      ts: Date.now()
    });
  }

  private openInGameChat(): void {
    if (this.screen !== 'playing' || this.hud.isChatOpen) return;
    this.previewSkillSlot = null;
    this.deployables.hidePlacementPreview();
    this.hud.openChat();
    this.player.releasePointerLock();
  }

  private async refreshRoomBrowser(): Promise<void> {
    try {
      const rooms = await this.net.fetchRooms();
      this.hud.renderRoomBrowser(rooms);
    } catch {
      this.hud.renderRoomBrowser([], 'ไม่สามารถโหลดรายการห้องได้ในขณะนี้');
    }
  }

  private async startQuickPlay(
    mode: 'ffa' | 'tdm',
    nickname: string,
    hero: HeroId,
    weapon: PrimaryWeaponId
  ): Promise<void> {
    if (this.isConnecting) return;
    this.isConnecting = true;
    this.audio.unlock();
    this.player.requestPointerLock();
    const modeThai = mode === 'tdm' ? 'ทีมเดธแมตช์ (TDM)' : 'ฟรีฟอร์ออล (FFA)';
    this.hud.setLobbyBusy(true, `กำลังค้นหาห้อง ${modeThai} บน Cloudflare Edge...`);
    try {
      const { roomId, settings } = await this.net.quickPlay(mode);
      this.connectToRoom(roomId, nickname, hero, weapon, settings);
    } catch (err) {
      this.isConnecting = false;
      this.player.releasePointerLock();
      this.hud.setLobbyBusy(false, `เชื่อมต่อห้องไม่สำเร็จ: ${(err as Error).message}`);
    }
  }

  private async startPracticeRange(nickname: string, hero: HeroId, weapon: PrimaryWeaponId): Promise<void> {
    if (this.isConnecting) return;
    this.isConnecting = true;
    this.audio.unlock();
    this.player.requestPointerLock();
    this.hud.setLobbyBusy(true, 'กำลังเปิดสนามฝึกซ้อมส่วนตัว...');
    try {
      const practiceSettings: RoomSettings = {
        mode: 'practice',
        scoreLimit: 999,
        botsEnabled: true,
        botDifficulty: 'easy',
        isPrivate: true
      };
      const { roomId, settings } = await this.net.createOrJoinRoom(undefined, practiceSettings);
      this.connectToRoom(roomId, nickname, hero, weapon, settings ?? practiceSettings);
    } catch (err) {
      this.isConnecting = false;
      this.player.releasePointerLock();
      this.hud.setLobbyBusy(false, `เปิดสนามฝึกซ้อมไม่สำเร็จ: ${(err as Error).message}`);
    }
  }

  private async startCustomRoom(
    roomCode: string,
    nickname: string,
    hero: HeroId,
    weapon: PrimaryWeaponId,
    customSettings?: RoomSettings
  ): Promise<void> {
    if (this.isConnecting) return;
    this.isConnecting = true;
    this.audio.unlock();
    this.player.requestPointerLock();
    this.hud.setLobbyBusy(
      true,
      roomCode ? `กำลังเข้าร่วมห้อง ${roomCode.toUpperCase()}...` : 'กำลังสร้างห้องกำหนดเองบน Cloudflare Edge...'
    );
    try {
      const { roomId, settings } = await this.net.createOrJoinRoom(roomCode || undefined, customSettings);
      this.connectToRoom(roomId, nickname, hero, weapon, settings ?? customSettings);
    } catch (err) {
      this.isConnecting = false;
      this.player.releasePointerLock();
      this.hud.setLobbyBusy(false, `ไม่สามารถเข้าห้องได้: ${(err as Error).message}`);
    }
  }

  private connectToRoom(
    roomId: string,
    nickname: string,
    hero: HeroId,
    weapon: PrimaryWeaponId,
    roomSettings?: Partial<RoomSettings>
  ): void {
    this.hud.clearKillFeed();
    this.hud.clearChat();
    this.hud.setRoomCode(roomId);
    this.latestSnapshot = null;
    this.localSkills = null;
    this.localPlayerId = null;
    this.matchRecordedEnded = false;
    this.wasLockedOnce = this.player.isLocked;
    this.remoteEntities.clearAll();
    this.deployables.clearAll();

    this.player.requestPointerLock();

    this.net.connect(
      roomId,
      nickname,
      hero,
      weapon,
      {
        onMessage: (msg) => this.handleServerMessage(msg),
        onClose: (reason) => {
          this.isConnecting = false;
          if (this.screen !== 'lobby') {
            this.leaveToLobby(`การเชื่อมต่อถูกตัด: ${reason}`);
          } else {
            this.hud.setLobbyBusy(false, reason);
          }
        }
      },
      roomSettings
    );
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'welcome': {
        this.isConnecting = false;
        this.localPlayerId = msg.playerId;
        this.localTeam = msg.team;
        this.activeMode = msg.settings.mode;
        this.matchRecordedEnded = false;
        this.player.practiceMode = msg.settings.mode === 'practice';
        this.localSkills = msg.skills;
        this.hud.setRoomCode(msg.roomId);
        this.hud.setMatchModeHud(msg.settings.mode, msg.team);
        this.hud.applyActiveHeroHud(msg.heroId);
        this.weapons.setHeroVisual(msg.heroId);
        this.player.inputSeq = 0;
        this.player.spawnAt(msg.x, msg.y, msg.z, msg.yaw);
        this.weapons.syncFromServerSpawn(
          msg.primaryWeapon,
          msg.primaryAmmo,
          msg.primaryReserve,
          msg.pistolAmmo,
          msg.pistolReserve
        );
        this.screen = 'playing';
        this.player.setLobbyHotkeyMode(false);
        this.audio.setAmbientActive(true);
        this.hud.showPlayingHud();
        this.hud.hideRespawn();
        break;
      }

      case 'snapshot': {
        // Never render remote entities before receiving welcome (prevents rendering local player as a clone!)
        if (!this.localPlayerId) return;
        this.latestSnapshot = msg;
        if (msg.localSkills) this.localSkills = msg.localSkills;
        this.remoteEntities.pushSnapshot(this.localPlayerId, msg.serverTime, msg.players);
        this.deployables.syncState(msg.deployables, msg.orbs, msg.pickups ?? []);

        if (this.localPlayerId) {
          const me = msg.players.find((p) => p.id === this.localPlayerId);
          if (me) {
            this.player.hp = me.hp;
            this.player.armor = me.armor;
            this.player.alive = me.alive;
            if (me.alive) this.player.reconcileWithServer(me.x, me.y, me.z, msg.ackSeq);
          }
        }

        // Persist Career Stats once per completed live match (ignore Practice Range)
        if (msg.matchPhase === 'ended' && !this.matchRecordedEnded && msg.mode !== 'practice') {
          this.matchRecordedEnded = true;
          this.careerStats.matchesPlayed++;
          this.careerStats.heroMatches[this.hud.activeHeroInMatch]++;
          const won =
            msg.mode === 'tdm'
              ? Boolean(msg.winnerTeam && msg.winnerTeam !== 'none' && msg.winnerTeam === this.localTeam)
              : msg.winnerId === this.localPlayerId;
          if (won) this.careerStats.wins++;
          saveCareerStats(this.careerStats);
          this.hud.renderCareerStats(this.careerStats);
        } else if (msg.matchPhase === 'playing') {
          this.matchRecordedEnded = false;
        }
        break;
      }

      case 'shot_fx': {
        if (msg.shooterId === this.localPlayerId) return;
        this.remoteEntities.triggerMuzzleFlash(msg.shooterId);
        const wDef = WEAPONS[msg.weaponId];
        const muzzle = this.tmpVecA.set(msg.muzzle[0], msg.muzzle[1], msg.muzzle[2]);

        const camPos = this.sceneManager.camera.position;
        const dist = muzzle.distanceTo(camPos);
        this.tmpCamRight.setFromMatrixColumn(this.sceneManager.camera.matrixWorld, 0).normalize();
        if (dist < 92) {
          const toShot = this.tmpVecB.subVectors(muzzle, camPos).normalize();
          this.audio.playWeaponFire(msg.weaponId, dist, toShot.dot(this.tmpCamRight));
        }

        const thick = msg.weaponId === 'railgun' ? 3.2 : msg.weaponId === 'awp' ? 1.85 : msg.weaponId === 'm870' ? 0.85 : 1.0;
        const dur = msg.weaponId === 'railgun' ? 0.32 : msg.weaponId === 'awp' ? 0.2 : 0.095;
        for (const imp of msg.impacts) {
          const pt = this.tmpVecB.set(imp.point[0], imp.point[1], imp.point[2]);
          const norm = this.tmpNormal.set(imp.normal[0], imp.normal[1], imp.normal[2]);
          this.effects.spawnTracer(muzzle, pt, wDef.tracerColor, thick, dur);
          this.effects.spawnImpactSparks(pt, norm, imp.flesh);
          const impDist = pt.distanceTo(camPos);
          if (impDist < 16 && impDist > 0.3) {
            const impPan =
              ((pt.x - camPos.x) * this.tmpCamRight.x +
                (pt.y - camPos.y) * this.tmpCamRight.y +
                (pt.z - camPos.z) * this.tmpCamRight.z) /
              impDist;
            this.audio.playBulletImpact(imp.flesh, impDist, impPan);
          }
        }
        break;
      }

      case 'skill_fx': {
        this.deployables.spawnSkillFx(msg);
        this.remoteEntities.triggerSkillAnimation(msg.casterId, msg.kind);
        const pos = this.tmpVecA.set(msg.pos[0], msg.pos[1], msg.pos[2]);
        const camPos = this.sceneManager.camera.position;
        const isSelf = msg.casterId === this.localPlayerId;
        const isBodyLocalSkill =
          msg.kind === 'dash' ||
          msg.kind === 'adrenaline' ||
          msg.kind === 'overdrive' ||
          msg.kind === 'nano_repair' ||
          msg.kind === 'cloak' ||
          msg.kind === 'cloak_break' ||
          msg.kind === 'decoy_spawn' ||
          msg.kind === 'shadow_return' ||
          msg.kind === 'phantom_hunt' ||
          msg.kind === 'reactive_shield' ||
          msg.kind === 'thruster_leap' ||
          msg.kind === 'railgun_equip' ||
          msg.kind === 'clown_bounce' ||
          msg.kind === 'clown_fiesta' ||
          msg.kind === 'pickup_health' ||
          msg.kind === 'pickup_armor' ||
          msg.kind === 'orb_pickup';
        const treatAsLocal = isSelf && isBodyLocalSkill;
        const dist = treatAsLocal ? 0 : pos.distanceTo(camPos);
        let pan = 0;
        if (!treatAsLocal && dist > 0.2) {
          this.tmpCamRight.setFromMatrixColumn(this.sceneManager.camera.matrixWorld, 0).normalize();
          const toSkill = this.tmpVecB.subVectors(pos, camPos).divideScalar(dist);
          pan = toSkill.dot(this.tmpCamRight);
        }
        this.audio.playSkillSfx(msg.kind, dist, pan);
        if (
          msg.kind === 'mine_blast' ||
          msg.kind === 'tripwire_blast' ||
          msg.kind === 'orbital_strike' ||
          msg.kind === 'clown_bomb_blast'
        ) {
          this.effects.spawnExplosion(pos);
          if (dist < 16) this.player.addScreenShake((1 - dist / 16) * 0.38);
        } else if (msg.kind === 'jackbox_pop' || msg.kind === 'clown_confetti') {
          this.effects.spawnExplosion(pos);
          if (dist < 12) this.player.addScreenShake((1 - dist / 12) * 0.3);
        } else if (msg.kind === 'meteor_slam') {
          this.effects.spawnExplosion(pos);
          if (dist < 14) this.player.addScreenShake((1 - dist / 14) * 0.42);
        } else if (msg.kind === 'barricade_blast' && dist < 10) {
          this.player.addScreenShake((1 - dist / 10) * 0.28);
        } else if (msg.kind === 'shockwave' && dist < 8) {
          this.player.addScreenShake(0.24);
        }
        break;
      }

      case 'status_effect': {
        if (msg.kind === 'flash') {
          this.hud.triggerFlashbang(msg.durationMs ?? 2500, msg.intensity ?? 1);
          this.audio.playFlashTinnitus(msg.durationMs ?? 2500, msg.intensity ?? 1);
        } else if (msg.kind === 'emp') {
          this.hud.triggerEmpGlitch(msg.durationMs ?? 4000);
          this.audio.playEmpDisrupt();
        } else if (msg.kind === 'dash_impulse' && msg.vec) {
          this.player.applyDashImpulse(msg.vec, msg.intensity ?? 24);
          this.hud.triggerSpeedLines(0.32);
        } else if (msg.kind === 'leap_impulse' && msg.vec) {
          this.player.applyImpulse(msg.vec);
          this.hud.triggerSpeedLines(0.45);
        } else if (msg.kind === 'knockback' && msg.vec) {
          this.player.applyImpulse(msg.vec);
          this.player.addScreenShake(0.22);
        } else if (msg.kind === 'grapple_pull' && msg.vec) {
          this.player.startGrapple(msg.vec);
          this.hud.triggerSpeedLines(0.75);
        } else if (msg.kind === 'teleport' && msg.vec) {
          this.player.teleportTo(msg.vec[0], msg.vec[1], msg.vec[2]);
          this.player.triggerFovPunch(24);
          this.hud.triggerSpeedLines(0.35);
        } else if (msg.kind === 'meteor_drop' && msg.vec) {
          this.player.meteorDropTo(msg.vec[0], msg.vec[1], msg.vec[2]);
          this.hud.triggerSpeedLines(0.45);
        } else if (msg.kind === 'enemy_yank' && msg.vec) {
          this.player.applyYank(msg.vec);
          this.hud.triggerSpeedLines(0.45);
        }
        break;
      }

      case 'hit_confirm': {
        if (msg.immune) {
          this.audio.playImmuneDeflect();
          this.hud.triggerHitmarker(false);
          if (msg.victimPos) {
            this.hud.spawnDamageNumber(msg.victimPos, 0, msg.zone, true, true);
          }
          break;
        }

        const isHead = msg.zone === 'head';
        this.audio.playHitmarker(isHead);
        this.hud.triggerHitmarker(isHead);

        // Enemy Floating HP Bar (2.0s) & Floating Damage Number!
        if (!msg.targetId.startsWith('dep_')) {
          this.remoteEntities.markEnemyDamaged(msg.targetId, 2.0);
        }
        if (msg.victimPos) {
          this.hud.spawnDamageNumber(msg.victimPos, msg.damage, msg.zone, msg.armorHit);
        }

        // Update Career Stats (excluding Practice Range & deployable hits)
        if (this.activeMode !== 'practice' && !msg.targetId.startsWith('dep_')) {
          this.careerStats.totalShotsHit++;
          if (isHead) this.careerStats.totalHeadshots++;
          if (msg.killed) {
            this.careerStats.totalKills++;
            this.careerStats.heroKills[this.hud.activeHeroInMatch]++;
            if ((msg.streak ?? 0) > this.careerStats.bestKillstreak) {
              this.careerStats.bestKillstreak = msg.streak ?? 0;
            }
          }
          saveCareerStats(this.careerStats);
        }

        if (msg.killed) {
          this.audio.playKillConfirm();
          this.hud.triggerKillBanner(msg.targetName, isHead);

          // Multi-Kill, Rampage Streak & Shut Down Announcer (Thai)
          const mk = msg.multiKill ?? 1;
          const st = msg.streak ?? 1;
          if (mk >= 4) {
            this.hud.triggerStreakBanner(mk === 4 ? 'ควอดราคิล!' : 'ไร้เทียมทาน!', `สังหารต่อเนื่อง ${mk} ศพ!`);
            this.audio.playAnnouncerFanfare('quad');
          } else if (mk === 3) {
            this.hud.triggerStreakBanner('ทริปเปิลคิล!', 'สังหารต่อเนื่อง 3 ศพ');
            this.audio.playAnnouncerFanfare('triple');
          } else if (mk === 2) {
            this.hud.triggerStreakBanner('ดับเบิลคิล!', 'สังหารต่อเนื่อง 2 ศพ');
            this.audio.playAnnouncerFanfare('double');
          } else if (st >= 5) {
            this.hud.triggerStreakBanner('อาละวาด!', `สังหารติดกัน ${st} ศพไร้พ่าย`);
            this.audio.playAnnouncerFanfare('rampage');
          } else if (msg.shutdown) {
            this.hud.triggerStreakBanner('หยุดสตรีค!', `ดับความร้อนแรงของ ${msg.targetName}`, true);
            this.audio.playAnnouncerFanfare('shutdown');
          }
        }
        break;
      }

      case 'damaged': {
        this.player.hp = msg.hp;
        this.player.armor = msg.armor;
        this.audio.playDamageTaken(msg.armorHit);
        this.player.addScreenShake(0.08 + Math.min(msg.amount * 0.0025, 0.14));
        this.hud.triggerDamageFeedback(msg.sourcePos[0], msg.sourcePos[2], msg.amount);

        if (msg.died) {
          if (this.activeMode !== 'practice') {
            this.careerStats.totalDeaths++;
            saveCareerStats(this.careerStats);
          }
          this.player.alive = false;
          this.previewSkillSlot = null;
          this.deployables.hidePlacementPreview();
          this.player.clearInputs();
          // Release Pointer Lock cleanly so player can click Hero & Weapon cards without triggering Pause!
          this.player.releasePointerLock();
          this.respawnCountdown = msg.respawnDelay;
          this.hud.setClickResumeHintVisible(false);
          this.hud.showRespawn(msg.attackerName, msg.weaponTag, msg.zone === 'head');
        }
        break;
      }

      case 'chat': {
        this.hud.pushChatMessage(msg);
        break;
      }

      case 'kill_feed': {
        this.hud.pushKillFeed(msg, this.localPlayerId);
        break;
      }

      case 'ammo_sync': {
        this.weapons.syncAmmoFromServer(
          msg.primaryWeapon,
          msg.primaryAmmo,
          msg.primaryReserve,
          msg.pistolAmmo,
          msg.pistolReserve,
          msg.railgunShots,
          msg.reloadingUntil
        );
        break;
      }

      case 'respawned': {
        this.respawnCountdown = 0;
        this.hud.applyActiveHeroHud(msg.heroId);
        this.weapons.setHeroVisual(msg.heroId);
        this.player.spawnAt(msg.x, msg.y, msg.z, msg.yaw);
        this.weapons.syncFromServerSpawn(
          msg.primaryWeapon,
          msg.primaryAmmo,
          msg.primaryReserve,
          msg.pistolAmmo,
          msg.pistolReserve
        );
        this.hud.hideRespawn();
        // Attempt smooth auto re-lock; if browser blocks auto-lock, #click-resume-hint guides a single click
        if (this.screen === 'playing') {
          this.player.requestPointerLock();
        }
        break;
      }
    }
  }

  private handlePointerLockChange(locked: boolean): void {
    if (locked) {
      this.wasLockedOnce = true;
      if (this.screen === 'paused') {
        this.screen = 'playing';
        this.hud.hidePause();
      }
    } else if (this.wasLockedOnce && this.screen === 'playing') {
      if (this.player.alive && !this.hud.isChatOpen) {
        this.screen = 'paused';
        this.hud.showPause();
      }
    }
  }

  private resumeMatch(): void {
    this.audio.unlock();
    this.screen = 'playing';
    this.hud.hidePause();
    this.player.requestPointerLock();
  }

  private leaveToLobby(statusMsg?: string): void {
    this.isConnecting = false;
    this.net.disconnect();
    this.audio.setAmbientActive(false);
    this.player.releasePointerLock();
    this.player.clearInputs();
    this.player.setLobbyHotkeyMode(true);
    this.player.practiceMode = false;
    this.previewSkillSlot = null;
    this.remoteEntities.clearAll();
    this.deployables.clearAll();
    this.weapons.viewmodels.container.visible = false;
    this.latestSnapshot = null;
    this.localSkills = null;
    this.localPlayerId = null;
    this.screen = 'lobby';
    this.lobbyRenderedOnce = false;
    this.lowFpsSeconds = 0;
    this.hud.setLowFpsToastVisible(false);
    this.hud.renderCareerStats(this.careerStats);
    this.hud.showLobby(statusMsg);
    void this.refreshRoomBrowser();
  }

  private tick(dt: number, elapsed: number): void {
    if (this.screen === 'lobby') {
      // Save 100% GPU in Lobby on Potato PCs (render 1 static backdrop frame) & throttle to 15 FPS on Low
      if (this.settings.graphicsQuality === 'potato' && this.lobbyRenderedOnce) {
        return;
      }
      if (this.settings.graphicsQuality === 'low' && this.lobbyRenderedOnce) {
        this.lobbyRenderAccum += dt;
        if (this.lobbyRenderAccum < 0.066) return;
        this.lobbyRenderAccum = 0;
      }
      this.menuOrbitAngle += dt * 0.14;
      const cam = this.sceneManager.camera;
      if (Math.abs(cam.fov - 62) > 0.01) {
        cam.fov = 62;
        cam.updateProjectionMatrix();
      }
      cam.position.set(
        Math.cos(this.menuOrbitAngle) * 29,
        14.5 + Math.sin(this.menuOrbitAngle * 2) * 1.4,
        Math.sin(this.menuOrbitAngle) * 29
      );
      cam.lookAt(0, 2.5, 0);
      this.sceneManager.update(dt);
      this.arena.update(dt, elapsed);
      this.deployables.update(dt, elapsed);
      this.effects.update(dt);
      this.sceneManager.render();
      this.lobbyRenderedOnce = true;
      return;
    }

    // Smart Low-FPS Guardian: suggest 1-click Potato Mode if FPS stays < 28 for 5 seconds
    if (
      this.screen === 'playing' &&
      this.settings.graphicsQuality !== 'potato' &&
      !this.lowFpsDismissed &&
      !this.lowFpsBannerShown &&
      this.settings.fpsCap !== 30
    ) {
      if (this.loop.currentFps > 0 && this.loop.currentFps < 28) {
        this.lowFpsSeconds += dt;
        if (this.lowFpsSeconds >= 5.0) {
          this.lowFpsBannerShown = true;
          this.hud.setLowFpsToastVisible(true);
        }
      } else {
        this.lowFpsSeconds = Math.max(0, this.lowFpsSeconds - dt * 2);
      }
    }

    const serverNow = this.net.getEstimatedServerTime();
    const phantomHuntActive = (this.localSkills?.phantomHuntMs ?? 0) > 0;
    this.sceneManager.update(dt);
    this.arena.update(dt, elapsed);
    this.remoteEntities.update(dt, elapsed, serverNow, phantomHuntActive, this.sceneManager.camera);
    this.deployables.update(
      dt,
      elapsed,
      this.player.alive ? this.localPlayerId : null,
      this.player.alive ? this.hud.activeHeroInMatch : null,
      this.sceneManager.camera.position,
      this.localTeam
    );
    this.effects.update(dt);

    // Live 1st-person Spark Grapple Hook cable stretched from left hand to anchor
    const grappleTarget = this.player.getActiveGrappleTarget();
    if (this.player.alive && grappleTarget) {
      this.tmpVecA.copy(this.sceneManager.camera.position);
      this.tmpCamRight.setFromMatrixColumn(this.sceneManager.camera.matrixWorld, 0).normalize();
      this.tmpVecA.addScaledVector(this.tmpCamRight, -0.35);
      this.tmpVecA.y -= 0.25;
      this.deployables.updateLocalGrapple(true, this.tmpVecA, grappleTarget);
    } else {
      this.deployables.updateLocalGrapple(false, this.tmpVecA, null);
    }

    // Live 1st-person Pulse Railgun cyan targeting warning laser
    if (this.player.alive && this.weapons.activeWeaponId === 'railgun') {
      this.weapons.getRailgunMuzzleWorldPos(this.tmpVecA);
      this.sceneManager.camera.getWorldPosition(this.tmpNormal);
      this.sceneManager.camera.getWorldDirection(this.tmpVecB);
      const hit = rayIntersectArena(
        [this.tmpNormal.x, this.tmpNormal.y, this.tmpNormal.z],
        [this.tmpVecB.x, this.tmpVecB.y, this.tmpVecB.z],
        60
      );
      const dist = hit ? hit.dist : 60;
      this.tmpVecB.multiplyScalar(dist).add(this.tmpNormal);
      this.deployables.updateLocalRailLaser(true, this.tmpVecA, this.tmpVecB);
    } else {
      this.deployables.updateLocalRailLaser(false, this.tmpVecA, this.tmpVecB);
    }

    // Real-time 3D hologram Skill Placement Preview (Spectre F, Aegis Q, Spark Q, Spark X)
    this.updateSkillPlacementPreview(elapsed);

    if (!this.player.alive && this.respawnCountdown > 0) {
      this.respawnCountdown = Math.max(0, this.respawnCountdown - dt);
      this.hud.updateRespawnTimer(this.respawnCountdown);
    }

    const canControl = this.screen === 'playing' && this.latestSnapshot?.matchPhase !== 'ended';
    const targetFov = canControl
      ? this.weapons.getTargetFov(this.player.isAiming, this.settings.baseFov)
      : this.settings.baseFov;

    // Show clean "Click to resume" pill when alive & playing without pointer lock (e.g. after auto-respawn)
    this.hud.setClickResumeHintVisible(canControl && this.player.alive && !this.player.isLocked && !this.hud.isChatOpen);

    // Combine weapon mobility + Hero skill buffs/debuffs (Adrenaline/Fiesta +25%, Bloodlust/LastLaugh +15%/+20%, Phantom Hunt +20%, Slow -30%, Enemy Dome -25%)
    let speedMult = this.weapons.getMoveSpeedMultiplier();
    if ((this.localSkills?.adrenalineMs ?? 0) > 0 || (this.localSkills?.clownFiestaMs ?? 0) > 0) speedMult *= 1.25;
    if ((this.localSkills?.bloodlustMs ?? 0) > 0) {
      speedMult *= this.hud.activeHeroInMatch === 'clown' ? 1.2 : 1.15;
    }
    if (phantomHuntActive) speedMult *= 1.2;
    if ((this.localSkills?.slowedMs ?? 0) > 0) speedMult *= 0.7;
    if (this.localSkills?.inEnemyDome) speedMult *= 0.75;
    const silentSteps = (this.localSkills?.cloakMs ?? 0) > 0;
    const hoverAllowed = (this.localSkills?.hoverMs ?? 0) > 0;

    if (canControl) {
      this.player.update(dt, this.arena, speedMult, targetFov, silentSteps, hoverAllowed);
    }

    // Immersion audio: Low-HP heartbeat (< 25 HP) & Final 10-second match countdown ticks
    this.audio.updateMatchTension(
      dt,
      this.player.hp,
      this.player.alive,
      this.latestSnapshot?.timeRemaining ?? 99,
      this.screen === 'playing' && this.latestSnapshot?.matchPhase === 'playing' && this.activeMode !== 'practice'
    );

    const weaponHud = this.weapons.update(
      dt,
      this.player,
      this.arena.colliders,
      this.localSkills,
      this.remoteEntities.getLivingTargetQueries()
    );

    // Send 25 Hz predicted input to GameRoomDO & record exact sent position per seq for AckSeq reconciliation
    this.inputSendAccum += dt;
    if (this.net.connected && this.inputSendAccum >= 0.04) {
      this.inputSendAccum = 0;
      const seq = ++this.player.inputSeq;
      const sx = Math.round(this.player.position.x * 100) / 100;
      const sy = Math.round(this.player.position.y * 100) / 100;
      const sz = Math.round(this.player.position.z * 100) / 100;
      this.player.recordSentPosition(seq, sx, sy, sz);
      this.net.send({
        type: 'input',
        seq,
        x: sx,
        y: sy,
        z: sz,
        yaw: Math.round(this.player.yaw * 1000) / 1000,
        pitch: Math.round(this.player.pitch * 1000) / 1000,
        crouching: this.player.isCrouching,
        sprinting: this.player.isSprinting,
        sliding: this.player.isSliding(),
        hovering: this.player.isHovering,
        slot: this.weapons.slot,
        ts: Date.now()
      });
    }

    this.sceneManager.render();

    const zone = getZoneNameAt(this.player.position.x, this.player.position.y, this.player.position.z);
    this.hud.update(
      dt,
      this.loop.currentFps,
      this.net.rttMs,
      zone,
      this.localPlayerId,
      this.player.position,
      this.player.yaw,
      this.player.hp,
      this.player.armor,
      weaponHud,
      this.localSkills,
      this.latestSnapshot,
      serverNow,
      this.sceneManager.camera
    );
  }
}
