import * as THREE from 'three';
import { FFA_CONFIG, HitZone } from '../../../shared/constants';
import { HERO_ORDER, HEROES, HeroId, isHeroId, SkillSlot } from '../../../shared/heroes';
import { Vec3Tuple } from '../../../shared/physicsMath';
import {
  BotDifficulty,
  ChatMsg,
  GameMode,
  KillFeedMsg,
  LocalSkillState,
  NetPlayerState,
  RoomBrowserEntry,
  RoomSettings,
  SnapshotMsg,
  TeamId
} from '../../../shared/protocol';
import { PRIMARY_WEAPON_ORDER, PrimaryWeaponId, WEAPONS } from '../../../shared/weapons';
import { CareerStatsData, getMostPlayedHero } from '../core/CareerStats';
import {
  CROSSHAIR_PRESETS,
  CrosshairStyleId,
  FpsCapOption,
  GameSettings,
  GraphicsQuality,
  InputToggleMode
} from '../core/Settings';
import { MinimapRect } from '../map/ContainerArena';
import { WeaponHudSnapshot } from '../weapons/WeaponSystem';
import { RadarMinimap } from './RadarMinimap';

interface DamageArcItem {
  el: HTMLDivElement;
  sourceX: number;
  sourceZ: number;
  life: number;
  maxLife: number;
}

interface FloatingDamageNumber {
  el: HTMLDivElement;
  worldX: number;
  worldY: number;
  worldZ: number;
  velY: number;
  offsetX: number;
  life: number;
  maxLife: number;
}

export interface UIHandlers {
  onQuickPlay: (mode: 'ffa' | 'tdm', nickname: string, heroId: HeroId, primaryWeapon: PrimaryWeaponId) => void;
  onPracticeRange: (nickname: string, heroId: HeroId, primaryWeapon: PrimaryWeaponId) => void;
  onJoinRoom: (
    roomId: string,
    nickname: string,
    heroId: HeroId,
    primaryWeapon: PrimaryWeaponId,
    settings?: RoomSettings
  ) => void;
  onRefreshRooms: () => void;
  onSelectHero: (heroId: HeroId) => void;
  onSelectPrimaryWeapon: (weapon: PrimaryWeaponId) => void;
  onResume: () => void;
  onLeaveRoom: () => void;
  onClickResumeHint: () => void;
  onSettingsChange: (settings: GameSettings) => void;
  onEnablePotatoMode: () => void;
  onDismissLowFpsToast: () => void;
  onSendChat: (text: string) => void;
  onCloseChat: () => void;
}

const ULT_CIRCUMFERENCE = 2 * Math.PI * 27; // ~169.65
const SKILL_SLOTS: SkillSlot[] = ['q', 'e', 'f', 'x'];

export class HUDManager {
  private readonly radar: RadarMinimap;
  public selectedHero: HeroId = 'vanguard';
  public selectedPrimary: PrimaryWeaponId = 'm4a1';
  public activeHeroInMatch: HeroId = 'vanguard';

  // Overlays & status layers
  private readonly hudEl = document.getElementById('hud')!;
  private readonly lobbyOverlay = document.getElementById('lobby-overlay')!;
  private readonly pauseOverlay = document.getElementById('pause-overlay')!;
  private readonly respawnOverlay = document.getElementById('respawn-overlay')!;
  private readonly scoreboardOverlay = document.getElementById('scoreboard-overlay')!;
  private readonly endOverlay = document.getElementById('end-overlay')!;
  private readonly sniperScopeEl = document.getElementById('sniper-scope')!;
  private readonly flashOverlayEl = document.getElementById('flash-overlay')!;
  private readonly empOverlayEl = document.getElementById('emp-overlay')!;
  private readonly phantomOverlayEl = document.getElementById('phantom-overlay')!;
  private readonly cloakOverlayEl = document.getElementById('cloak-overlay')!;
  private readonly smokeOverlayEl = document.getElementById('smoke-overlay')!;
  private readonly overdriveOverlayEl = document.getElementById('overdrive-overlay')!;
  private readonly speedLinesEl = document.getElementById('speed-lines')!;
  private readonly buffStripEl = document.getElementById('buff-strip')!;
  private readonly clickResumeHintEl = document.getElementById('click-resume-hint')!;
  private readonly lowFpsToastEl = document.getElementById('low-fps-toast')!;
  private readonly dmgLayerEl = document.getElementById('damage-numbers-layer')!;
  private readonly streakBannerEl = document.getElementById('streak-banner')!;
  private readonly streakTitleEl = document.getElementById('streak-banner-title')!;
  private readonly streakSubEl = document.getElementById('streak-banner-sub')!;
  private readonly practiceBarEl = document.getElementById('practice-bar')!;
  private readonly chatMessagesEl = document.getElementById('chat-messages')!;
  private readonly chatInputWrapEl = document.getElementById('chat-input-wrap')!;
  private readonly chatInputEl = document.getElementById('chat-input') as HTMLInputElement;

  // Lobby elements & tabs
  private readonly nicknameInput = document.getElementById('nickname-input') as HTMLInputElement;
  private readonly roomInput = document.getElementById('room-input') as HTMLInputElement;
  private readonly quickplayBtn = document.getElementById('quickplay-btn') as HTMLButtonElement;
  private readonly quickplayTdmBtn = document.getElementById('quickplay-tdm-btn') as HTMLButtonElement;
  private readonly practiceBtn = document.getElementById('practice-btn') as HTMLButtonElement;
  private readonly joinRoomBtn = document.getElementById('join-room-btn') as HTMLButtonElement;
  private readonly refreshRoomsBtn = document.getElementById('refresh-rooms-btn') as HTMLButtonElement;
  private readonly roomBrowserListEl = document.getElementById('room-browser-list')!;
  private readonly roomsCountBadgeEl = document.getElementById('rooms-count-badge')!;
  private readonly careerStatsStripEl = document.getElementById('career-stats-strip')!;
  private readonly inviteBannerEl = document.getElementById('invite-banner')!;
  private readonly inviteRoomCodeEl = document.getElementById('invite-room-code')!;
  private readonly inviteJoinBtn = document.getElementById('invite-join-btn') as HTMLButtonElement;
  private readonly crModeEl = document.getElementById('cr-mode') as HTMLSelectElement;
  private readonly crGoalEl = document.getElementById('cr-goal') as HTMLSelectElement;
  private readonly crBotsEl = document.getElementById('cr-bots') as HTMLSelectElement;
  private readonly crDiffEl = document.getElementById('cr-diff') as HTMLSelectElement;
  private readonly crPrivEl = document.getElementById('cr-priv') as HTMLSelectElement;
  private readonly lobbyStatusEl = document.getElementById('lobby-status')!;
  private readonly selectedHeroSummaryEl = document.getElementById('selected-hero-summary')!;
  private readonly lobbyHeroGrid = document.getElementById('lobby-hero-cards')!;
  private readonly respawnHeroGrid = document.getElementById('respawn-hero-cards')!;
  private readonly lobbyWeaponGrid = document.getElementById('lobby-weapon-cards')!;
  private readonly respawnWeaponGrid = document.getElementById('respawn-weapon-cards')!;

  // Hero Skill Inspector (Lobby + Respawn + Pause)
  private readonly heroInspectorEl = document.getElementById('hero-inspector')!;
  private readonly hiPortraitEl = document.getElementById('hi-portrait') as HTMLImageElement;
  private readonly hiNameEl = document.getElementById('hi-name')!;
  private readonly hiRoleEl = document.getElementById('hi-role')!;
  private readonly hiDiffEl = document.getElementById('hi-diff')!;
  private readonly hiTaglineEl = document.getElementById('hi-tagline')!;
  private readonly hiPassiveBarEl = document.getElementById('hi-passive-bar')!;
  private readonly hiSkillsGridEl = document.getElementById('hi-skills-grid')!;
  private readonly respawnHeroSkillsEl = document.getElementById('respawn-hero-skills')!;
  private readonly pauseHeroSkillsEl = document.getElementById('pause-hero-skills')!;

  // Top-left & Top-center
  private readonly fpsEl = document.getElementById('fps-counter')!;
  private readonly zoneEl = document.getElementById('zone-readout')!;
  private readonly hudRoomCodeEl = document.getElementById('hud-room-code')!;
  private readonly hudPingEl = document.getElementById('hud-ping')!;
  private readonly modeBadgeEl = document.getElementById('mode-badge')!;
  private readonly ffaScoreStripEl = document.getElementById('ffa-score-strip')!;
  private readonly tdmScoreStripEl = document.getElementById('tdm-score-strip')!;
  private readonly tdmRedScoreEl = document.getElementById('tdm-red-score')!;
  private readonly tdmBlueScoreEl = document.getElementById('tdm-blue-score')!;
  private readonly tdmTimerEl = document.getElementById('tdm-match-timer')!;
  private readonly tdmGoalEl = document.getElementById('tdm-goal')!;
  private readonly ffaRankEl = document.getElementById('ffa-rank')!;
  private readonly ffaYouKillsEl = document.getElementById('ffa-you-kills')!;
  private readonly ffaLeaderKillsEl = document.getElementById('ffa-leader-kills')!;
  private readonly ffaGoalEl = document.getElementById('ffa-goal')!;
  private readonly ffaLeaderBarEl = document.getElementById('ffa-leader-bar')!;
  private readonly ffaYouBarEl = document.getElementById('ffa-you-bar')!;
  private readonly timerEl = document.getElementById('match-timer')!;
  private readonly killFeedEl = document.getElementById('kill-feed')!;

  // Center crosshair & hitmarker
  private readonly crosshairEl = document.getElementById('crosshair')!;
  private readonly chTop = document.getElementById('ch-top')!;
  private readonly chBottom = document.getElementById('ch-bottom')!;
  private readonly chLeft = document.getElementById('ch-left')!;
  private readonly chRight = document.getElementById('ch-right')!;
  private readonly shotgunRingEl = document.getElementById('shotgun-ring')!;
  private readonly hitmarkerEl = document.getElementById('hitmarker')!;
  private readonly killBannerEl = document.getElementById('kill-banner')!;
  private readonly killBannerTextEl = document.getElementById('kill-banner-text')!;
  private readonly reloadBannerEl = document.getElementById('reload-banner')!;
  private readonly reloadBarFillEl = document.getElementById('reload-bar-fill')!;
  private readonly damageVignetteEl = document.getElementById('damage-vignette')!;
  private readonly damageContainerEl = document.getElementById('damage-indicator-container')!;

  // Bottom-left vitals & Hero badge
  private readonly hudHeroImg = document.getElementById('hud-hero-img') as HTMLImageElement;
  private readonly hudHeroName = document.getElementById('hud-hero-name')!;
  private readonly hudHeroRole = document.getElementById('hud-hero-role')!;
  private readonly hpValEl = document.getElementById('hp-value')!;
  private readonly hpBarEl = document.getElementById('hp-bar')!;
  private readonly armorValEl = document.getElementById('armor-value')!;
  private readonly armorBarEl = document.getElementById('armor-bar')!;

  // Bottom-center 4-slot Hero Ability Bar
  private readonly skillQEl = document.getElementById('skill-q')!;
  private readonly skillQIcon = document.getElementById('skill-q-icon')!;
  private readonly skillQName = document.getElementById('skill-q-name')!;
  private readonly skillQCharges = document.getElementById('skill-q-charges')!;
  private readonly skillQRecast = document.getElementById('skill-q-recast')!;
  private readonly skillQCd = document.getElementById('skill-q-cd')!;
  private readonly skillEEl = document.getElementById('skill-e')!;
  private readonly skillEIcon = document.getElementById('skill-e-icon')!;
  private readonly skillEName = document.getElementById('skill-e-name')!;
  private readonly skillERecast = document.getElementById('skill-e-recast')!;
  private readonly skillECd = document.getElementById('skill-e-cd')!;
  private readonly skillFEl = document.getElementById('skill-f')!;
  private readonly skillFIcon = document.getElementById('skill-f-icon')!;
  private readonly skillFName = document.getElementById('skill-f-name')!;
  private readonly skillFRecast = document.getElementById('skill-f-recast')!;
  private readonly skillFCd = document.getElementById('skill-f-cd')!;
  private readonly skillXEl = document.getElementById('skill-x')!;
  private readonly skillXName = document.getElementById('skill-x-name')!;
  private readonly ultRingFg = document.getElementById('ult-ring-fg') as unknown as SVGCircleElement;
  private readonly ultPctEl = document.getElementById('ult-pct')!;

  // Bottom-right weapon panel
  private readonly weaponNameEl = document.getElementById('weapon-name-tag')!;
  private readonly ammoCurrEl = document.getElementById('ammo-current')!;
  private readonly ammoResEl = document.getElementById('ammo-reserve')!;
  private readonly slotPrimaryEl = document.getElementById('slot-primary')!;
  private readonly slotPrimaryLabelEl = document.getElementById('slot-primary-label')!;
  private readonly slotPistolEl = document.getElementById('slot-pistol')!;
  private readonly slotKnifeEl = document.getElementById('slot-knife')!;

  // Pause, Respawn, Leaderboard, End
  private readonly pauseRoomCodeEl = document.getElementById('pause-room-code')!;
  private readonly copyLinkBtn = document.getElementById('copy-link-btn')!;
  private readonly respawnKillerEl = document.getElementById('respawn-killer')!;
  private readonly respawnWeaponEl = document.getElementById('respawn-weapon')!;
  private readonly respawnCountdownEl = document.getElementById('respawn-countdown')!;
  private readonly sbMetaEl = document.getElementById('sb-meta')!;
  private readonly sbBodyEl = document.getElementById('sb-body')!;
  private readonly endWinnerEl = document.getElementById('end-winner-banner')!;
  private readonly endNextTimerEl = document.getElementById('end-next-timer')!;
  private readonly endStatsRowEl = document.getElementById('end-player-stats')!;

  // Timers & DOM cache to eliminate per-frame thrashing
  private hitmarkerTimer = 0;
  private killBannerTimer = 0;
  private streakBannerTimer = 0;
  private vignetteAlpha = 0;
  private flashDuration = 0;
  private flashRemaining = 0;
  private flashMaxIntensity = 1;
  private empRemaining = 0;
  private speedLinesTimer = 0;
  private readonly damageArcs: DamageArcItem[] = [];
  private readonly dmgNumPool: FloatingDamageNumber[] = [];
  private dmgNumCursor = 0;
  private readonly tmpProj = new THREE.Vector3();
  private scoreboardVisible = false;
  public isChatOpen = false;
  private currentRoomId = '';
  private invitedRoomId = '';
  private activeMode: GameMode = 'ffa';
  private activeTeam: TeamId = 'none';

  private cacheFps = -1;
  private cachePing = -1;
  private cacheZone = '';
  private cacheHp = -1;
  private cacheArmor = -1;
  private cacheTimer = '';
  private cacheUlt = -1;
  private cacheBuffKey = '';
  private cacheClickHint = false;
  private cacheCrosshairKey = '';
  private cacheWeaponAmmoKey = '';
  private cacheScoreHeaderKey = '';
  private cacheSkillsKey = '';
  private settings: GameSettings;

  constructor(
    minimapRects: MinimapRect[],
    arenaBounds: { halfX: number; halfZ: number },
    initialSettings: GameSettings,
    private readonly handlers: UIHandlers
  ) {
    this.settings = { ...initialSettings };
    const radarCanvas = document.getElementById('radar-canvas') as HTMLCanvasElement;
    this.radar = new RadarMinimap(radarCanvas, minimapRects, arenaBounds);

    this.restoreIdentity();
    this.renderHeroCards(this.lobbyHeroGrid);
    this.renderHeroCards(this.respawnHeroGrid);
    this.renderWeaponCards(this.lobbyWeaponGrid);
    this.renderWeaponCards(this.respawnWeaponGrid);
    this.renderHeroInspector(this.selectedHero);
    this.renderCompactHeroSkills(this.respawnHeroSkillsEl, this.selectedHero, 'สกิลฮีโร่ที่เลือกไว้สำหรับเกิดใหม่');
    this.applyActiveHeroHud(this.selectedHero);
    this.applyCrosshairSettings();
    this.initDamageNumberPool();
    this.bindEvents();
  }

  private initDamageNumberPool(): void {
    this.dmgLayerEl.innerHTML = '';
    for (let i = 0; i < 20; i++) {
      const el = document.createElement('div');
      el.className = 'dmg-num hidden';
      this.dmgLayerEl.appendChild(el);
      this.dmgNumPool.push({
        el,
        worldX: 0,
        worldY: 0,
        worldZ: 0,
        velY: 1.4,
        offsetX: 0,
        life: 0,
        maxLife: 0.72
      });
    }
  }

  private restoreIdentity(): void {
    this.nicknameInput.value =
      window.localStorage.getItem('ironyard_name') || `ผู้เล่น_${Math.floor(100 + Math.random() * 899)}`;

    const savedHero = window.localStorage.getItem('ironyard_hero');
    if (isHeroId(savedHero)) this.selectedHero = savedHero;

    const savedWep = window.localStorage.getItem('ironyard_weapon');
    if (savedWep === 'm4a1' || savedWep === 'mp5k' || savedWep === 'm870' || savedWep === 'awp') {
      this.selectedPrimary = savedWep;
    }

    const urlRoom = new URLSearchParams(window.location.search).get('room');
    if (urlRoom) {
      const clean = urlRoom.toUpperCase().slice(0, 16);
      this.roomInput.value = clean;
      this.invitedRoomId = clean;
      this.inviteRoomCodeEl.textContent = clean;
      this.inviteBannerEl.classList.remove('hidden');
    }
  }

  private renderHeroCards(container: HTMLElement): void {
    container.innerHTML = '';
    HERO_ORDER.forEach((id, idx) => {
      const h = HEROES[id];
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `hero-card${id === this.selectedHero ? ' selected' : ''}`;
      card.dataset.hero = id;
      card.style.setProperty('--hero-color', h.colorHex);
      card.title = `${h.name} (${h.role})\nPassive: ${h.passive.name} — ${h.passive.shortDesc}\nQ: ${h.skills.q.name}\nE: ${h.skills.e.name}\nF: ${h.skills.f.name}\nX: ${h.skills.x.name}`;
      card.innerHTML = `
        <div class="hc-portrait-wrap">
          <img class="hc-portrait" src="${h.portraitUrl}" alt="${h.name}" />
          <div class="hc-top-badges">
            <span class="hc-fkey">F${idx + 1}</span>
            <span class="hc-diff">${h.difficulty}</span>
          </div>
        </div>
        <div class="hc-name-bar">
          <span class="hc-name">${h.name}</span>
          <span class="hc-role">${h.badgeIcon} ${h.roleShort}</span>
        </div>
      `;
      card.addEventListener('click', () => this.selectHero(id));
      container.appendChild(card);
    });
    this.updateHeroSummary();
  }

  private renderHeroInspector(heroId: HeroId): void {
    const h = HEROES[heroId];
    this.heroInspectorEl.style.setProperty('--hero-color', h.colorHex);
    this.hiPortraitEl.src = h.portraitUrl;
    this.hiPortraitEl.alt = h.name;
    this.hiNameEl.textContent = h.name;
    this.hiNameEl.style.color = h.colorHex;
    this.hiRoleEl.textContent = `${h.badgeIcon} ${h.role}`;
    this.hiDiffEl.textContent = `ระดับ: ${h.difficulty}`;
    this.hiTaglineEl.textContent = h.tagline;

    this.hiPassiveBarEl.innerHTML = `
      <span class="hi-passive-tag">พาสซีฟติดตัว</span>
      <span class="hi-passive-ico">${h.passive.icon}</span>
      <strong class="hi-passive-name">${h.passive.name}:</strong>
      <span class="hi-passive-desc">${h.passive.shortDesc}</span>
    `;

    this.hiSkillsGridEl.innerHTML = SKILL_SLOTS.map((slot) => {
      const sk = h.skills[slot];
      const isUlt = slot === 'x';
      const cdLabel = isUlt
        ? 'อัลติเมท 100%'
        : sk.maxCharges > 1
          ? `คูลดาวน์ ${sk.cooldownSec} วิ • ${sk.maxCharges} ชาร์จ`
          : `คูลดาวน์ ${sk.cooldownSec} วิ`;
      return `
        <div class="hi-skill-card${isUlt ? ' is-ult' : ''}">
          <div class="hi-sk-top">
            <div class="hi-sk-keywrap">
              <span class="hi-sk-key">${sk.keyLabel}</span>
              <span class="hi-sk-icon">${sk.icon}</span>
            </div>
            <span class="hi-sk-cd">${cdLabel}</span>
          </div>
          <div class="hi-sk-name">${sk.name}</div>
          <div class="hi-sk-desc">${sk.shortDesc}</div>
          <div class="hi-sk-tip">💡 ${sk.tip}</div>
        </div>
      `;
    }).join('');
  }

  private renderCompactHeroSkills(container: HTMLElement, heroId: HeroId, titlePrefix: string): void {
    const h = HEROES[heroId];
    container.style.setProperty('--hero-color', h.colorHex);
    container.innerHTML = `
      <div class="mini-skills-head">
        <span>${titlePrefix}: <strong style="color:${h.colorHex}">${h.name}</strong> (${h.role})</span>
        <span>กด Q / E / F ใช้สกิล (กดซ้ำทำ Recast) • X อัลติ</span>
      </div>
      <div class="mini-passive-row">
        <span class="mini-passive-tag">พาสซีฟ</span>
        <strong>${h.passive.icon} ${h.passive.name}:</strong>
        <span>${h.passive.shortDesc}</span>
      </div>
      <div class="mini-skills-grid">
        ${SKILL_SLOTS.map((slot) => {
          const sk = h.skills[slot];
          const cd = slot === 'x' ? 'อัลติ 100%' : `${sk.cooldownSec}วิ`;
          return `
            <div class="mini-skill-item">
              <div class="mini-skill-title"><kbd>${sk.keyLabel}</kbd> <span>${sk.icon} ${sk.name}</span></div>
              <div class="mini-skill-desc">${sk.shortDesc} (${cd})</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  private getWeaponPreviewSvg(id: PrimaryWeaponId): string {
    if (id === 'm4a1') {
      return `<svg class="wc-svg" viewBox="0 0 220 76" aria-hidden="true">
        <defs><linearGradient id="m4g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#64748b"/><stop offset="100%" stop-color="#1e293b"/></linearGradient></defs>
        <rect x="8" y="25" width="38" height="22" rx="3" fill="#1e242c" stroke="#475569" stroke-width="1.2"/>
        <rect x="44" y="29" width="22" height="9" fill="#475569"/>
        <rect x="64" y="24" width="54" height="19" rx="2" fill="url(#m4g)" stroke="#64748b" stroke-width="1"/>
        <rect x="118" y="26" width="56" height="14" rx="2" fill="#1e293b" stroke="#475569" stroke-width="1"/>
        <rect x="124" y="30" width="12" height="4" rx="1" fill="#475569"/>
        <rect x="142" y="30" width="12" height="4" rx="1" fill="#475569"/>
        <rect x="158" y="30" width="10" height="4" rx="1" fill="#475569"/>
        <rect x="174" y="30" width="28" height="5" fill="#64748b"/>
        <rect x="200" y="28" width="12" height="9" rx="1" fill="#334155"/>
        <rect x="82" y="13" width="24" height="11" rx="2" fill="#0f172a" stroke="#64748b" stroke-width="1.2"/>
        <circle cx="94" cy="18.5" r="1.8" fill="#ef4444"/>
        <rect x="150" y="21" width="18" height="5" rx="1" fill="#8b7659"/>
        <path d="M92 43 L106 43 L112 68 L98 69 Z" fill="#1e242c" stroke="#475569" stroke-width="1"/>
        <path d="M68 43 L79 43 L73 63 L62 61 Z" fill="#0f172a" stroke="#475569" stroke-width="1"/>
        <rect x="134" y="40" width="20" height="6" rx="2" fill="#0f172a"/>
      </svg>`;
    }
    if (id === 'mp5k') {
      return `<svg class="wc-svg" viewBox="0 0 220 76" aria-hidden="true">
        <rect x="22" y="25" width="18" height="22" rx="2" fill="#334155" stroke="#64748b" stroke-width="1"/>
        <rect x="40" y="23" width="84" height="19" rx="3" fill="#1e293b" stroke="#64748b" stroke-width="1.1"/>
        <rect x="52" y="19" width="66" height="6" rx="2" fill="#475569"/>
        <rect x="124" y="26" width="54" height="12" rx="3" fill="#0f172a" stroke="#64748b" stroke-width="1.2"/>
        <line x1="138" y1="26" x2="138" y2="38" stroke="#475569" stroke-width="1.5"/>
        <line x1="154" y1="26" x2="154" y2="38" stroke="#475569" stroke-width="1.5"/>
        <line x1="168" y1="26" x2="168" y2="38" stroke="#475569" stroke-width="1.5"/>
        <circle cx="82" cy="14" r="6" fill="#0f172a" stroke="#64748b" stroke-width="1.8"/>
        <circle cx="82" cy="14" r="1.6" fill="#4ade80"/>
        <path d="M90 42 L101 42 L110 69 L98 70 Z" fill="#475569" stroke="#94a3b8" stroke-width="0.9"/>
        <path d="M54 42 L65 42 L60 63 L49 61 Z" fill="#0f172a" stroke="#475569" stroke-width="1"/>
        <rect x="112" y="42" width="10" height="18" rx="2" fill="#0f172a" stroke="#475569" stroke-width="1"/>
      </svg>`;
    }
    if (id === 'm870') {
      return `<svg class="wc-svg" viewBox="0 0 220 76" aria-hidden="true">
        <path d="M10 34 L54 27 L64 38 L52 46 L10 53 Z" fill="#7c4a24" stroke="#a16236" stroke-width="1.1"/>
        <rect x="6" y="34" width="6" height="19" rx="1" fill="#0f172a"/>
        <rect x="58" y="23" width="52" height="19" rx="2" fill="#1e293b" stroke="#64748b" stroke-width="1.1"/>
        <rect x="74" y="26" width="18" height="7" rx="1" fill="#94a3b8"/>
        <rect x="64" y="34" width="5" height="9" rx="1" fill="#dc2626"/>
        <rect x="71" y="34" width="5" height="9" rx="1" fill="#dc2626"/>
        <rect x="78" y="34" width="5" height="9" rx="1" fill="#dc2626"/>
        <rect x="110" y="23" width="98" height="7" rx="1" fill="#64748b" stroke="#94a3b8" stroke-width="0.8"/>
        <rect x="110" y="31" width="82" height="6" rx="1" fill="#334155"/>
        <rect x="128" y="30" width="44" height="12" rx="3" fill="#7c4a24" stroke="#a16236" stroke-width="1.1"/>
        <line x1="138" y1="30" x2="138" y2="42" stroke="#451a03" stroke-width="1.4"/>
        <line x1="148" y1="30" x2="148" y2="42" stroke="#451a03" stroke-width="1.4"/>
        <line x1="158" y1="30" x2="158" y2="42" stroke="#451a03" stroke-width="1.4"/>
        <circle cx="204" cy="21" r="2.2" fill="#ef4444"/>
      </svg>`;
    }
    return `<svg class="wc-svg" viewBox="0 0 220 76" aria-hidden="true">
      <path d="M8 29 L56 27 L64 46 L46 47 L42 38 L22 39 L20 49 L8 49 Z" fill="#4b6344" stroke="#6b8a62" stroke-width="1.1"/>
      <rect x="6" y="29" width="5" height="20" rx="1" fill="#0f172a"/>
      <rect x="24" y="23" width="22" height="5" rx="2" fill="#1e293b"/>
      <rect x="56" y="27" width="84" height="17" rx="2" fill="#4b6344" stroke="#6b8a62" stroke-width="1"/>
      <rect x="66" y="24" width="48" height="6" fill="#1e293b"/>
      <rect x="140" y="26" width="60" height="6" fill="#334155"/>
      <rect x="198" y="23" width="16" height="11" rx="1" fill="#64748b"/>
      <line x1="204" y1="23" x2="204" y2="34" stroke="#0f172a" stroke-width="2"/>
      <line x1="210" y1="23" x2="210" y2="34" stroke="#0f172a" stroke-width="2"/>
      <rect x="70" y="10" width="56" height="9" rx="2" fill="#0f172a" stroke="#64748b" stroke-width="1.2"/>
      <rect x="124" y="8" width="18" height="13" rx="2" fill="#0f172a" stroke="#64748b" stroke-width="1.2"/>
      <rect x="78" y="19" width="6" height="6" fill="#64748b"/>
      <rect x="108" y="19" width="6" height="6" fill="#64748b"/>
      <rect x="92" y="44" width="20" height="15" rx="1" fill="#1e293b" stroke="#475569" stroke-width="1"/>
      <line x1="138" y1="44" x2="164" y2="52" stroke="#64748b" stroke-width="2.5" stroke-linecap="round"/>
    </svg>`;
  }

  private renderWeaponCards(container: HTMLElement): void {
    container.innerHTML = '';
    PRIMARY_WEAPON_ORDER.forEach((id, idx) => {
      const w = WEAPONS[id];
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `weapon-card${id === this.selectedPrimary ? ' selected' : ''}`;
      card.dataset.weapon = id;
      card.innerHTML = `
        <div class="wc-head">
          <span class="wc-name">${w.name}</span>
          <span class="wc-key">กด ${idx + 1}</span>
        </div>
        <div class="wc-visual">${this.getWeaponPreviewSvg(id)}</div>
        <div class="wc-role">${w.roleTag}</div>
        <div class="wc-desc">${w.description}</div>
        <div class="wc-stats">
          <div class="wc-stat-row"><span>ความแรง</span><div class="wc-stat-track"><div class="wc-stat-fill" style="width:${w.uiStats.damage}%"></div></div></div>
          <div class="wc-stat-row"><span>ยิงไว</span><div class="wc-stat-track"><div class="wc-stat-fill" style="width:${w.uiStats.fireRate}%"></div></div></div>
          <div class="wc-stat-row"><span>คล่องตัว</span><div class="wc-stat-track"><div class="wc-stat-fill" style="width:${w.uiStats.mobility}%"></div></div></div>
          <div class="wc-stat-row"><span>ระยะยิง</span><div class="wc-stat-track"><div class="wc-stat-fill" style="width:${w.uiStats.range}%"></div></div></div>
        </div>
      `;
      card.addEventListener('click', () => this.selectPrimaryWeapon(id));
      container.appendChild(card);
    });
  }

  public selectHero(heroId: HeroId): void {
    this.selectedHero = heroId;
    window.localStorage.setItem('ironyard_hero', heroId);
    for (const grid of [this.lobbyHeroGrid, this.respawnHeroGrid]) {
      grid.querySelectorAll<HTMLElement>('.hero-card').forEach((el) => {
        el.classList.toggle('selected', el.dataset.hero === heroId);
      });
    }
    this.updateHeroSummary();
    this.renderHeroInspector(heroId);
    this.renderCompactHeroSkills(this.respawnHeroSkillsEl, heroId, 'สกิลฮีโร่ที่เลือกไว้สำหรับเกิดใหม่');
    this.handlers.onSelectHero(heroId);
  }

  public cycleSelectedHero(dir: 1 | -1): void {
    const idx = HERO_ORDER.indexOf(this.selectedHero);
    const next = HERO_ORDER[(idx + dir + HERO_ORDER.length) % HERO_ORDER.length];
    this.selectHero(next);
  }

  public setClickResumeHintVisible(visible: boolean): void {
    if (visible === this.cacheClickHint) return;
    this.cacheClickHint = visible;
    this.clickResumeHintEl.classList.toggle('hidden', !visible);
  }

  public setLowPowerMode(lowPower: boolean): void {
    this.radar.setLowPowerMode(lowPower);
  }

  public setLowFpsToastVisible(visible: boolean): void {
    this.lowFpsToastEl.classList.toggle('hidden', !visible);
  }

  public syncSettingsControls(next: GameSettings): void {
    this.settings = { ...next };
    const syncGroup = (groupId: string, val: string) => {
      const group = document.getElementById(groupId);
      if (!group) return;
      group.querySelectorAll<HTMLButtonElement>('button[data-val]').forEach((b) => {
        b.classList.toggle('active', b.dataset.val === val);
      });
    };
    syncGroup('gfx-quality-group', next.graphicsQuality);
    syncGroup('lobby-perf-group', next.graphicsQuality);
    syncGroup('fps-cap-group', String(next.fpsCap));
    const resSlider = document.getElementById('res-scale-slider') as HTMLInputElement | null;
    const resVal = document.getElementById('res-scale-val');
    const pct = Math.round(next.resolutionScale * 100);
    if (resSlider) resSlider.value = String(pct);
    if (resVal) resVal.textContent = `${pct}%`;
  }

  private applyCrosshairSettings(): void {
    this.crosshairEl.dataset.style = this.settings.crosshairStyle;
    this.crosshairEl.style.setProperty('--ch-color', this.settings.crosshairColor);
    this.crosshairEl.style.setProperty('--ch-scale', String(this.settings.crosshairSize));
    this.shotgunRingEl.style.setProperty('--ch-color', this.settings.crosshairColor);
    this.cacheCrosshairKey = '';
  }

  private updateHeroSummary(): void {
    const h = HEROES[this.selectedHero];
    this.selectedHeroSummaryEl.textContent = `${h.badgeIcon} ${h.name} • ${h.role}`;
    this.selectedHeroSummaryEl.style.color = h.colorHex;
  }

  public selectPrimaryWeapon(weapon: PrimaryWeaponId): void {
    this.selectedPrimary = weapon;
    window.localStorage.setItem('ironyard_weapon', weapon);
    for (const grid of [this.lobbyWeaponGrid, this.respawnWeaponGrid]) {
      grid.querySelectorAll<HTMLElement>('.weapon-card').forEach((el) => {
        el.classList.toggle('selected', el.dataset.weapon === weapon);
      });
    }
    this.handlers.onSelectPrimaryWeapon(weapon);
  }

  public applyActiveHeroHud(heroId: HeroId): void {
    this.activeHeroInMatch = heroId;
    const h = HEROES[heroId];
    this.hudHeroImg.src = h.portraitUrl;
    this.hudHeroImg.style.borderColor = h.colorHex;
    this.hudHeroName.textContent = h.name;
    this.hudHeroName.style.color = h.colorHex;
    this.hudHeroRole.textContent = h.role;

    this.skillQIcon.textContent = h.skills.q.icon;
    this.skillQName.textContent = h.skills.q.hudLabel;
    this.skillEIcon.textContent = h.skills.e.icon;
    this.skillEName.textContent = h.skills.e.hudLabel;
    this.skillFIcon.textContent = h.skills.f.icon;
    this.skillFName.textContent = h.skills.f.hudLabel;
    this.skillXName.textContent = h.skills.x.hudLabel;
    this.skillXEl.style.setProperty('--ult-color', h.colorHex);
    this.skillQCharges.classList.toggle('hidden', h.skills.q.maxCharges <= 1);
    this.cacheArmor = -1;
    this.cacheSkillsKey = '';
    this.renderCompactHeroSkills(this.pauseHeroSkillsEl, heroId, 'สกิลฮีโร่ที่กำลังเล่น');
  }

  private switchLobbyTab(tabName: 'play' | 'rooms' | 'guide'): void {
    const tabsWrap = document.getElementById('lobby-tabs')!;
    tabsWrap.querySelectorAll<HTMLButtonElement>('.lobby-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.getElementById('tab-panel-play')!.classList.toggle('hidden', tabName !== 'play');
    document.getElementById('tab-panel-rooms')!.classList.toggle('hidden', tabName !== 'rooms');
    document.getElementById('tab-panel-guide')!.classList.toggle('hidden', tabName !== 'guide');
    if (tabName === 'rooms') {
      this.handlers.onRefreshRooms();
    }
  }

  private bindEvents(): void {
    const getNick = () => {
      const clean = this.nicknameInput.value.trim().slice(0, 16) || 'ผู้เล่น';
      window.localStorage.setItem('ironyard_name', clean);
      return clean;
    };

    const getCustomSettings = (): RoomSettings => ({
      mode: this.crModeEl.value === 'tdm' ? 'tdm' : 'ffa',
      scoreLimit: parseInt(this.crGoalEl.value, 10) || 25,
      botsEnabled: this.crBotsEl.value !== '0',
      botDifficulty: (this.crDiffEl.value === 'easy' || this.crDiffEl.value === 'hard'
        ? this.crDiffEl.value
        : 'normal') as BotDifficulty,
      isPrivate: this.crPrivEl.value === '1'
    });

    // Lobby navigation tabs
    document.getElementById('lobby-tabs')!.querySelectorAll<HTMLButtonElement>('.lobby-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = btn.dataset.tab;
        if (t === 'play' || t === 'rooms' || t === 'guide') {
          this.switchLobbyTab(t);
        }
      });
    });

    // 1-click invite join button
    this.inviteJoinBtn.addEventListener('click', () => {
      if (!this.invitedRoomId) return;
      this.handlers.onJoinRoom(this.invitedRoomId, getNick(), this.selectedHero, this.selectedPrimary);
    });

    this.quickplayBtn.addEventListener('click', () => {
      this.handlers.onQuickPlay('ffa', getNick(), this.selectedHero, this.selectedPrimary);
    });
    this.quickplayTdmBtn.addEventListener('click', () => {
      this.handlers.onQuickPlay('tdm', getNick(), this.selectedHero, this.selectedPrimary);
    });
    this.practiceBtn.addEventListener('click', () => {
      this.handlers.onPracticeRange(getNick(), this.selectedHero, this.selectedPrimary);
    });
    this.joinRoomBtn.addEventListener('click', () => {
      this.handlers.onJoinRoom(
        this.roomInput.value.trim(),
        getNick(),
        this.selectedHero,
        this.selectedPrimary,
        getCustomSettings()
      );
    });
    this.roomInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        this.handlers.onJoinRoom(
          this.roomInput.value.trim(),
          getNick(),
          this.selectedHero,
          this.selectedPrimary,
          getCustomSettings()
        );
      }
    });
    this.refreshRoomsBtn.addEventListener('click', () => this.handlers.onRefreshRooms());

    // In-game Chat send & quick callouts
    const submitChat = () => {
      const txt = this.chatInputEl.value.trim();
      this.chatInputEl.value = '';
      if (txt) this.handlers.onSendChat(txt);
      this.closeChat();
      this.handlers.onCloseChat();
    };
    document.getElementById('chat-send-btn')!.addEventListener('click', submitChat);
    this.chatInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitChat();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.chatInputEl.value = '';
        this.closeChat();
        this.handlers.onCloseChat();
      }
    });
    document.getElementById('quick-callouts')!.querySelectorAll<HTMLButtonElement>('.callout-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const txt = btn.dataset.text || '';
        if (txt) this.handlers.onSendChat(txt);
        this.closeChat();
        this.handlers.onCloseChat();
      });
    });

    document.getElementById('resume-btn')!.addEventListener('click', () => this.handlers.onResume());
    document.getElementById('leave-room-btn')!.addEventListener('click', () => this.handlers.onLeaveRoom());
    this.clickResumeHintEl.addEventListener('click', () => this.handlers.onClickResumeHint());
    document.getElementById('low-fps-enable-btn')!.addEventListener('click', () => this.handlers.onEnablePotatoMode());
    document.getElementById('low-fps-close-btn')!.addEventListener('click', () => this.handlers.onDismissLowFpsToast());

    this.copyLinkBtn.addEventListener('click', () => {
      if (!this.currentRoomId) return;
      const invite = `${window.location.origin}/?room=${encodeURIComponent(this.currentRoomId)}`;
      void navigator.clipboard?.writeText(invite);
      this.copyLinkBtn.textContent = 'คัดลอกลิงก์แล้ว!';
      window.setTimeout(() => {
        this.copyLinkBtn.textContent = 'คัดลอกลิงก์เชิญเพื่อน';
      }, 1500);
    });

    const emitSettings = () => {
      this.applyCrosshairSettings();
      this.handlers.onSettingsChange({ ...this.settings });
    };

    const sensSlider = document.getElementById('sens-slider') as HTMLInputElement;
    const sensVal = document.getElementById('sens-val')!;
    sensSlider.value = String(this.settings.sensitivity);
    sensVal.textContent = this.settings.sensitivity.toFixed(1);
    sensSlider.addEventListener('input', () => {
      this.settings.sensitivity = parseFloat(sensSlider.value);
      sensVal.textContent = this.settings.sensitivity.toFixed(1);
      emitSettings();
    });

    const volSlider = document.getElementById('vol-slider') as HTMLInputElement;
    const volVal = document.getElementById('vol-val')!;
    const initVolPct = Math.round(this.settings.volume * 100);
    volSlider.value = String(initVolPct);
    volVal.textContent = `${initVolPct}%`;
    volSlider.addEventListener('input', () => {
      const pct = parseInt(volSlider.value, 10);
      this.settings.volume = pct / 100;
      volVal.textContent = `${pct}%`;
      emitSettings();
    });

    const fovSlider = document.getElementById('fov-slider') as HTMLInputElement;
    const fovVal = document.getElementById('fov-val')!;
    fovSlider.value = String(this.settings.baseFov);
    fovVal.textContent = `${this.settings.baseFov}°`;
    fovSlider.addEventListener('input', () => {
      this.settings.baseFov = parseInt(fovSlider.value, 10);
      fovVal.textContent = `${this.settings.baseFov}°`;
      emitSettings();
    });

    const chSizeSlider = document.getElementById('ch-size-slider') as HTMLInputElement;
    const chSizeVal = document.getElementById('ch-size-val')!;
    chSizeSlider.value = String(this.settings.crosshairSize);
    chSizeVal.textContent = `${this.settings.crosshairSize.toFixed(1)}x`;
    chSizeSlider.addEventListener('input', () => {
      this.settings.crosshairSize = parseFloat(chSizeSlider.value);
      chSizeVal.textContent = `${this.settings.crosshairSize.toFixed(1)}x`;
      emitSettings();
    });

    const wireToggleGroup = <T extends string>(groupId: string, currentVal: T, onSet: (v: T) => void) => {
      const group = document.getElementById(groupId)!;
      const btns = Array.from(group.querySelectorAll<HTMLButtonElement>('.toggle-btn'));
      const syncActive = (val: T) => {
        btns.forEach((b) => b.classList.toggle('active', b.dataset.val === val));
      };
      syncActive(currentVal);
      btns.forEach((b) => {
        b.addEventListener('click', () => {
          const val = b.dataset.val as T;
          onSet(val);
          syncActive(val);
          emitSettings();
        });
      });
    };

    wireToggleGroup<InputToggleMode>('ads-mode-group', this.settings.adsMode, (v) => {
      this.settings.adsMode = v;
    });
    wireToggleGroup<InputToggleMode>('crouch-mode-group', this.settings.crouchMode, (v) => {
      this.settings.crouchMode = v;
    });
    wireToggleGroup<CrosshairStyleId>('ch-style-group', this.settings.crosshairStyle, (v) => {
      this.settings.crosshairStyle = v;
    });

    // Resolution scale slider (50% - 100%) for ultra-smooth FPS on low-spec GPUs
    const resSlider = document.getElementById('res-scale-slider') as HTMLInputElement;
    const resVal = document.getElementById('res-scale-val')!;
    const initResPct = Math.round(this.settings.resolutionScale * 100);
    resSlider.value = String(initResPct);
    resVal.textContent = `${initResPct}%`;
    resSlider.addEventListener('input', () => {
      const pct = parseInt(resSlider.value, 10);
      this.settings.resolutionScale = pct / 100;
      resVal.textContent = `${pct}%`;
      emitSettings();
    });

    // FPS Cap toggle (Unlimited / 60 / 30) to prevent overheating & thermal throttling on weak laptops
    const fpsGroup = document.getElementById('fps-cap-group')!;
    const fpsBtns = Array.from(fpsGroup.querySelectorAll<HTMLButtonElement>('.toggle-btn'));
    const syncFpsBtns = (cap: FpsCapOption) => {
      fpsBtns.forEach((b) => b.classList.toggle('active', b.dataset.val === String(cap)));
    };
    syncFpsBtns(this.settings.fpsCap);
    fpsBtns.forEach((b) => {
      b.addEventListener('click', () => {
        const parsed = parseInt(b.dataset.val || '0', 10);
        const cap: FpsCapOption = parsed === 30 ? 30 : parsed === 60 ? 60 : 0;
        this.settings.fpsCap = cap;
        syncFpsBtns(cap);
        emitSettings();
      });
    });

    // Synced Graphics Quality selector (both Pause Settings & 1-click Lobby Subbar!)
    const applyQualitySelection = (q: GraphicsQuality) => {
      this.settings.graphicsQuality = q;
      if (q === 'potato' && this.settings.resolutionScale > 0.7) {
        this.settings.resolutionScale = 0.65;
      } else if (q === 'low' && this.settings.resolutionScale < 0.8) {
        this.settings.resolutionScale = 0.85;
      } else if (q === 'high' && this.settings.resolutionScale < 0.9) {
        this.settings.resolutionScale = 1.0;
      }
      this.syncSettingsControls(this.settings);
      emitSettings();
    };

    for (const groupId of ['gfx-quality-group', 'lobby-perf-group']) {
      const grp = document.getElementById(groupId);
      if (!grp) continue;
      grp.querySelectorAll<HTMLButtonElement>('button[data-val]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const v = btn.dataset.val;
          if (v === 'high' || v === 'low' || v === 'potato') {
            applyQualitySelection(v);
          }
        });
      });
    }
    this.syncSettingsControls(this.settings);

    const swatchWrap = document.getElementById('ch-color-swatches')!;
    swatchWrap.innerHTML = '';
    for (const hex of CROSSHAIR_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `color-swatch${this.settings.crosshairColor === hex ? ' active' : ''}`;
      btn.style.background = hex;
      btn.dataset.color = hex;
      btn.addEventListener('click', () => {
        this.settings.crosshairColor = hex;
        swatchWrap.querySelectorAll<HTMLElement>('.color-swatch').forEach((el) => {
          el.classList.toggle('active', el.dataset.color === hex);
        });
        emitSettings();
      });
      swatchWrap.appendChild(btn);
    }
  }

  public setLobbyBusy(busy: boolean, statusText: string): void {
    this.quickplayBtn.disabled = busy;
    this.quickplayTdmBtn.disabled = busy;
    this.practiceBtn.disabled = busy;
    this.joinRoomBtn.disabled = busy;
    this.inviteJoinBtn.disabled = busy;
    this.lobbyStatusEl.textContent = statusText;
  }

  public setMatchModeHud(mode: GameMode, team: TeamId): void {
    this.activeMode = mode;
    this.activeTeam = team;
    this.ffaScoreStripEl.classList.toggle('hidden', mode === 'tdm');
    this.tdmScoreStripEl.classList.toggle('hidden', mode !== 'tdm');
    this.practiceBarEl.classList.toggle('hidden', mode !== 'practice');
    if (mode === 'tdm') {
      const sideTag = team === 'red' ? ' • คุณอยู่ทีมแดง' : team === 'blue' ? ' • คุณอยู่ทีมน้ำเงิน' : '';
      this.modeBadgeEl.textContent = `ทีมเดธแมตช์${sideTag}`;
    } else if (mode === 'practice') {
      this.modeBadgeEl.textContent = 'สนามฝึกซ้อม (ยิงเป้า & ลองสกิล)';
    } else {
      this.modeBadgeEl.textContent = 'ฟรีฟอร์ออล (เดี่ยว)';
    }
  }

  public renderCareerStats(stats: CareerStatsData): void {
    const kd = stats.totalDeaths === 0 ? stats.totalKills.toFixed(2) : (stats.totalKills / stats.totalDeaths).toFixed(2);
    const hsPct = stats.totalShotsHit > 0 ? Math.round((stats.totalHeadshots / stats.totalShotsHit) * 100) : 0;
    const topHero = HEROES[getMostPlayedHero(stats)];
    this.careerStatsStripEl.innerHTML = `
      <span class="cs-pill">แมตช์ <strong>${stats.matchesPlayed}</strong></span>
      <span class="cs-pill">ชนะ <strong>${stats.wins}</strong></span>
      <span class="cs-pill">คิลสะสม <strong>${stats.totalKills}</strong></span>
      <span class="cs-pill">K/D <strong>${kd}</strong></span>
      <span class="cs-pill">เฮดช็อต <strong>${hsPct}%</strong></span>
      <span class="cs-pill">สตรีคสูงสุด <strong>${stats.bestKillstreak}</strong></span>
      <span class="cs-pill">ฮีโร่ถนัด <strong style="color:${topHero.colorHex}">${topHero.name}</strong></span>
    `;
  }

  public renderRoomBrowser(rooms: RoomBrowserEntry[], errorMsg?: string): void {
    this.roomsCountBadgeEl.textContent = String(rooms.length);
    this.roomsCountBadgeEl.classList.toggle('hidden', rooms.length === 0);

    if (errorMsg) {
      this.roomBrowserListEl.innerHTML = `<div class="rb-empty">${this.escapeHtml(errorMsg)}</div>`;
      return;
    }
    if (rooms.length === 0) {
      this.roomBrowserListEl.innerHTML =
        '<div class="rb-empty">ยังไม่มีห้องสาธารณะที่เปิดอยู่ตอนนี้ — กด "เล่นเลย" ด้านล่าง หรือสร้างห้องใหม่ทางขวาได้เลย!</div>';
      return;
    }
    this.roomBrowserListEl.innerHTML = '';
    for (const r of rooms) {
      const row = document.createElement('div');
      row.className = 'rb-row';
      const modeText = r.mode === 'tdm' ? 'ทีม TDM' : 'เดี่ยว FFA';
      row.innerHTML = `
        <span class="rb-code">${this.escapeHtml(r.roomId)}</span>
        <span class="rb-mode${r.mode === 'tdm' ? ' tdm' : ''}">${modeText}</span>
        <span class="rb-pop">ผู้เล่น ${r.humanCount}/${r.maxPlayers} • เป้าหมาย ${r.scoreLimit} คิล</span>
        <button type="button" class="mini-btn accent">เข้าร่วม</button>
      `;
      row.querySelector('button')!.addEventListener('click', () => {
        const nick = this.nicknameInput.value.trim().slice(0, 16) || 'ผู้เล่น';
        window.localStorage.setItem('ironyard_name', nick);
        this.handlers.onJoinRoom(r.roomId, nick, this.selectedHero, this.selectedPrimary);
      });
      this.roomBrowserListEl.appendChild(row);
    }
  }

  public openChat(): void {
    this.isChatOpen = true;
    this.chatInputWrapEl.classList.remove('hidden');
    this.chatInputEl.focus();
  }

  public closeChat(): void {
    this.isChatOpen = false;
    this.chatInputEl.blur();
    this.chatInputWrapEl.classList.add('hidden');
  }

  public clearChat(): void {
    this.chatMessagesEl.innerHTML = '';
    this.closeChat();
  }

  public pushChatMessage(msg: ChatMsg): void {
    const row = document.createElement('div');
    row.className = 'chat-msg';
    const hero = HEROES[msg.senderHero];
    const teamTag =
      msg.team === 'red'
        ? '<span class="sb-team-red">[แดง]</span>'
        : msg.team === 'blue'
          ? '<span class="sb-team-blue">[น้ำเงิน]</span>'
          : '';
    row.innerHTML = `${teamTag}<strong style="color:${hero.colorHex}">${this.escapeHtml(msg.senderName)}:</strong> ${this.escapeHtml(msg.text)}`;
    this.chatMessagesEl.appendChild(row);
    while (this.chatMessagesEl.children.length > 6) {
      this.chatMessagesEl.firstElementChild?.remove();
    }
    window.setTimeout(() => {
      row.style.opacity = '0.35';
    }, 9000);
  }

  public spawnDamageNumber(
    worldPos: Vec3Tuple,
    damage: number,
    zone: HitZone,
    armorHit: boolean,
    immune = false
  ): void {
    const item = this.dmgNumPool[this.dmgNumCursor];
    this.dmgNumCursor = (this.dmgNumCursor + 1) % this.dmgNumPool.length;
    item.worldX = worldPos[0];
    item.worldY = worldPos[1];
    item.worldZ = worldPos[2];
    item.velY = 1.45;
    item.offsetX = (Math.random() - 0.5) * 28;
    item.maxLife = 0.72;
    item.life = 0.72;
    if (immune) {
      item.el.textContent = 'IMMUNE';
      item.el.className = 'dmg-num dmg-immune';
    } else {
      item.el.textContent = zone === 'head' ? `${damage}!` : String(damage);
      item.el.className =
        zone === 'head' ? 'dmg-num dmg-head' : armorHit ? 'dmg-num dmg-armor' : 'dmg-num';
    }
  }

  public triggerStreakBanner(title: string, subtitle: string, isShutdown = false): void {
    this.streakBannerTimer = 2.1;
    this.streakTitleEl.textContent = title;
    this.streakSubEl.textContent = subtitle;
    this.streakBannerEl.classList.toggle('tier-shutdown', isShutdown);
    this.streakBannerEl.classList.remove('hidden');
  }

  public setRoomCode(roomId: string): void {
    this.currentRoomId = roomId;
    this.hudRoomCodeEl.textContent = roomId;
    this.pauseRoomCodeEl.textContent = roomId;
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    window.history.replaceState({}, '', url.toString());
  }

  public showLobby(statusMsg = 'พร้อมเชื่อมต่อ • เซิร์ฟเวอร์ Cloudflare Edge ความหน่วงต่ำ'): void {
    this.lobbyOverlay.classList.remove('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.respawnOverlay.classList.add('hidden');
    this.endOverlay.classList.add('hidden');
    this.scoreboardOverlay.classList.add('hidden');
    this.sniperScopeEl.classList.add('hidden');
    this.empOverlayEl.classList.add('hidden');
    this.phantomOverlayEl.classList.add('hidden');
    this.cloakOverlayEl.classList.add('hidden');
    this.smokeOverlayEl.classList.add('hidden');
    this.overdriveOverlayEl.classList.add('hidden');
    this.speedLinesEl.classList.add('hidden');
    this.buffStripEl.classList.add('hidden');
    this.streakBannerEl.classList.add('hidden');
    this.practiceBarEl.classList.add('hidden');
    this.closeChat();
    this.setClickResumeHintVisible(false);
    this.flashOverlayEl.style.opacity = '0';
    this.hudEl.classList.add('hidden');
    this.setLobbyBusy(false, statusMsg);
  }

  public showPlayingHud(): void {
    this.lobbyOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.endOverlay.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
  }

  public showPause(): void {
    this.pauseOverlay.classList.remove('hidden');
    this.scoreboardOverlay.classList.add('hidden');
    this.sniperScopeEl.classList.add('hidden');
  }

  public hidePause(): void {
    this.pauseOverlay.classList.add('hidden');
  }

  public showRespawn(killerName: string, weaponTag: string, headshot: boolean): void {
    this.respawnKillerEl.textContent = killerName;
    this.respawnWeaponEl.textContent = headshot ? `[${weaponTag}] • ยิงเข้าหัว (เฮดช็อต)` : `[${weaponTag}]`;
    this.respawnOverlay.classList.remove('hidden');
    this.sniperScopeEl.classList.add('hidden');
    this.flashRemaining = 0;
    this.flashOverlayEl.style.opacity = '0';
  }

  public updateRespawnTimer(seconds: number): void {
    this.respawnCountdownEl.textContent = `${Math.max(0, seconds).toFixed(1)} วิ`;
  }

  public hideRespawn(): void {
    this.respawnOverlay.classList.add('hidden');
  }

  public setScoreboardVisible(visible: boolean): void {
    this.scoreboardVisible = visible;
    this.scoreboardOverlay.classList.toggle('hidden', !visible);
  }

  public clearKillFeed(): void {
    this.killFeedEl.innerHTML = '';
  }

  public triggerFlashbang(durationMs: number, intensity = 1): void {
    this.flashDuration = durationMs / 1000;
    this.flashRemaining = this.flashDuration;
    this.flashMaxIntensity = intensity;
  }

  public triggerEmpGlitch(durationMs: number): void {
    this.empRemaining = Math.max(this.empRemaining, durationMs / 1000);
  }

  public triggerSpeedLines(durationSec = 0.36): void {
    this.speedLinesTimer = Math.max(this.speedLinesTimer, durationSec);
  }

  public pushKillFeed(msg: KillFeedMsg, localPlayerId: string | null): void {
    const row = document.createElement('div');
    const involvesMe = msg.killerId === localPlayerId || msg.victimId === localPlayerId;
    row.className = `kf-entry${involvesMe ? ' kf-highlight' : ''}`;

    const kHero = HEROES[msg.killerHero];
    const vHero = HEROES[msg.victimHero];
    const hs = msg.headshot ? '<span class="kf-hs">⌖หัว</span>' : '';

    row.innerHTML = `
      <span style="color:${kHero.colorHex}">${this.escapeHtml(msg.killerName)}</span>
      <span class="kf-weapon">[${this.escapeHtml(msg.weaponTag)}]</span>
      ${hs}
      <span style="color:${vHero.colorHex}">${this.escapeHtml(msg.victimName)}</span>
    `;
    this.killFeedEl.prepend(row);
    while (this.killFeedEl.children.length > 5) this.killFeedEl.lastElementChild?.remove();

    window.setTimeout(() => {
      row.style.opacity = '0';
      window.setTimeout(() => row.remove(), 380);
    }, 5500);
  }

  public triggerHitmarker(headshot: boolean): void {
    this.hitmarkerTimer = headshot ? 0.2 : 0.14;
    this.hitmarkerEl.classList.add('active');
    this.hitmarkerEl.classList.toggle('headshot', headshot);
  }

  public triggerKillBanner(victimName: string, headshot: boolean): void {
    this.killBannerTimer = 1.5;
    this.killBannerTextEl.textContent = headshot
      ? `⌖ เฮดช็อตสังหาร • ${victimName}`
      : `สังหารสำเร็จ • ${victimName}`;
    this.killBannerEl.classList.remove('hidden');
  }

  public triggerDamageFeedback(sourceX: number, sourceZ: number, amount: number): void {
    this.vignetteAlpha = Math.min(0.92, this.vignetteAlpha + 0.34 + amount * 0.008);
    const el = document.createElement('div');
    el.className = 'damage-arc';
    this.damageContainerEl.appendChild(el);
    this.damageArcs.push({ el, sourceX, sourceZ, life: 0.72, maxLife: 0.72 });
  }

  public update(
    dt: number,
    fps: number,
    pingMs: number,
    zoneName: string,
    localId: string | null,
    playerPos: { x: number; z: number },
    playerYaw: number,
    hp: number,
    armor: number,
    weaponHud: WeaponHudSnapshot,
    skills: LocalSkillState | null,
    snapshot: SnapshotMsg | null,
    serverNowMs: number,
    camera: THREE.PerspectiveCamera
  ): void {
    if (fps !== this.cacheFps) {
      this.cacheFps = fps;
      this.fpsEl.textContent = `${fps} FPS`;
    }
    if (zoneName !== this.cacheZone) {
      this.cacheZone = zoneName;
      this.zoneEl.textContent = zoneName;
    }
    if (pingMs !== this.cachePing) {
      this.cachePing = pingMs;
      this.hudPingEl.textContent = `${pingMs} ms`;
    }

    // Flashbang whiteout smooth decay
    if (this.flashRemaining > 0) {
      this.flashRemaining = Math.max(0, this.flashRemaining - dt);
      const ratio = this.flashRemaining / Math.max(0.1, this.flashDuration);
      const alpha = Math.min(1, ratio * 1.4) * this.flashMaxIntensity;
      this.flashOverlayEl.style.opacity = alpha.toFixed(3);
    } else if (this.flashOverlayEl.style.opacity !== '0') {
      this.flashOverlayEl.style.opacity = '0';
    }

    // EMP Glitch overlay
    const serverSilenced = (skills?.silencedMs ?? 0) > 0;
    if (this.empRemaining > 0) this.empRemaining = Math.max(0, this.empRemaining - dt);
    const empActive = this.empRemaining > 0 || serverSilenced;
    this.empOverlayEl.classList.toggle('hidden', !empActive);

    // Phantom Hunt, Phase Cloak, Smoke Veil interior (with MING GAY KING One-Way Owner Vision), Overdrive & Speed Lines
    const phantomActive = (skills?.phantomHuntMs ?? 0) > 0;
    const cloakActive = (skills?.cloakMs ?? 0) > 0;
    const overdriveOrAdren = (skills?.overdriveMs ?? 0) > 0 || (skills?.adrenalineMs ?? 0) > 0;
    const meSnap = snapshot?.players.find((p) => p.id === localId);

    let inOwnSmoke = false;
    let inOtherSmoke = false;
    if (meSnap?.alive && snapshot) {
      const camPos = camera.position;
      for (const d of snapshot.deployables) {
        if (d.kind !== 'smoke') continue;
        const dist = Math.hypot(camPos.x - d.x, camPos.y - d.y, camPos.z - d.z);
        if (dist <= d.radius) {
          if (this.activeHeroInMatch === 'spectre' && d.ownerId === localId) {
            inOwnSmoke = true;
          } else {
            inOtherSmoke = true;
          }
        }
      }
    }
    const ownSmokeClearVision = inOwnSmoke && !inOtherSmoke;
    const showSmokeOverlay = Boolean(meSnap?.alive && inOtherSmoke);

    this.phantomOverlayEl.classList.toggle('hidden', !phantomActive);
    this.cloakOverlayEl.classList.toggle('hidden', !cloakActive);
    this.smokeOverlayEl.classList.toggle('hidden', !showSmokeOverlay);
    this.overdriveOverlayEl.classList.toggle('hidden', !overdriveOrAdren);

    if (this.speedLinesTimer > 0) {
      this.speedLinesTimer = Math.max(0, this.speedLinesTimer - dt);
      this.speedLinesEl.classList.remove('hidden');
    } else {
      this.speedLinesEl.classList.add('hidden');
    }

    // Active Thai Buff Pills (Passives, Recasts & Synergies)
    const buffs: string[] = [];
    if ((skills?.spawnProtectedMs ?? 0) > 0) buffs.push(`🛡️ โล่กันเกิด ${(skills!.spawnProtectedMs / 1000).toFixed(1)}วิ`);
    if (ownSmokeClearVision) buffs.push('☁ ควันตัวเอง • มองทะลุ + คูลดาวน์ Q/F ไว 2x');
    if ((skills?.overdriveMs ?? 0) > 0) buffs.push(`★ ยิงคลั่งไร้กระสุนหมด ${(skills!.overdriveMs / 1000).toFixed(1)}วิ`);
    if ((skills?.adrenalineMs ?? 0) > 0) buffs.push(`🩸 เร่งสปีด + ดูดเลือด 20% ${(skills!.adrenalineMs / 1000).toFixed(1)}วิ`);
    if ((skills?.bloodlustMs ?? 0) > 0) buffs.push(`⚡ กระหายศึก +15% สปีด ${(skills!.bloodlustMs / 1000).toFixed(1)}วิ`);
    if ((skills?.absorbMs ?? 0) > 0) buffs.push(`🛡️ ดูดซับกระสุน → เกราะ ${(skills!.absorbMs / 1000).toFixed(1)}วิ`);
    if ((skills?.reactiveShieldMs ?? 0) > 0) buffs.push(`🛡️ เกราะสะท้อน -30% ดาเมจ ${(skills!.reactiveShieldMs / 1000).toFixed(1)}วิ`);
    if ((skills?.cloakMs ?? 0) > 0) buffs.push(`◌ ล่องหนเงามืด ${(skills!.cloakMs / 1000).toFixed(1)}วิ`);
    if (phantomActive) buffs.push(`◉ ล่าเงามรณะ ${(skills!.phantomHuntMs / 1000).toFixed(1)}วิ`);
    if ((skills?.hoverMs ?? 0) > 0) buffs.push('⇪ ลอยเล็งกลางอากาศ (คลิกขวาค้าง)');
    if ((skills?.railgunShots ?? 0) > 0) buffs.push(`═ เรลกันเหลือ ${skills!.railgunShots} นัด`);
    if ((skills?.eRecastMs ?? 0) > 0) buffs.push('✦ กด [E] ระเบิดแฟลชกลางอากาศ!');
    if ((skills?.fRecastMs ?? 0) > 0) buffs.push(`⇢ กด [F] วาร์ปกลับได้ ${(skills!.fRecastMs / 1000).toFixed(1)}วิ`);
    if ((skills?.qRecastMs ?? 0) > 0) {
      if (this.activeHeroInMatch === 'aegis') buffs.push('⛨ กด [Q] ระเบิดโล่กระแทก!');
      else if (this.activeHeroInMatch === 'spark') buffs.push('⚙ กด [Q] โอเวอร์คล็อกป้อม 2x!');
    }
    if (skills?.nearSentry) buffs.push('⚙ ใกล้ป้อม (+20% รีโหลด / ป้อมยิงไว)');
    if (skills?.inDome) buffs.push('⛨ ในโดม (+15% ดาเมจ / -30% ดาเมจเข้า)');
    if (skills?.inEnemyDome) buffs.push('⚠ ในโดมศัตรู (-25% สปีด)');
    if ((skills?.slowedMs ?? 0) > 0) buffs.push('⚠ ติดสโลว์');
    const buffKey = buffs.join('|');
    if (buffKey !== this.cacheBuffKey) {
      this.cacheBuffKey = buffKey;
      this.buffStripEl.classList.toggle('hidden', buffs.length === 0);
      this.buffStripEl.innerHTML = buffs.map((b) => `<span class="buff-pill">${b}</span>`).join('');
    }

    // HP & Armor bars (Aegis passive base armor = 75)
    const rHp = Math.ceil(hp);
    const rArmor = Math.ceil(armor);
    if (rHp !== this.cacheHp) {
      this.cacheHp = rHp;
      this.hpValEl.textContent = String(rHp);
      this.hpBarEl.style.width = `${(rHp / FFA_CONFIG.MAX_HP) * 100}%`;
      this.hpBarEl.classList.toggle('low-hp', rHp <= 30);
    }
    if (rArmor !== this.cacheArmor) {
      this.cacheArmor = rArmor;
      this.armorValEl.textContent = String(rArmor);
      const baseMaxArmor = this.activeHeroInMatch === 'aegis' ? 75 : FFA_CONFIG.MAX_ARMOR;
      this.armorBarEl.style.width = `${Math.min(100, (rArmor / Math.max(baseMaxArmor, rArmor)) * 100)}%`;
    }

    // Hero Ability Bar ([Q][E][F] with Recast glow + [X] Circular Ultimate Gauge) — cached!
    if (skills) {
      const qr = Math.ceil((skills.qRecastMs ?? 0) / 100);
      const er = Math.ceil((skills.eRecastMs ?? 0) / 100);
      const fr = Math.ceil((skills.fRecastMs ?? 0) / 100);
      const skillsKey = `${skills.qCd}|${skills.qCharges}|${qr}|${skills.eCd}|${er}|${skills.fCd}|${fr}|${empActive ? 1 : 0}`;
      if (skillsKey !== this.cacheSkillsKey) {
        this.cacheSkillsKey = skillsKey;
        this.updateSkillSlot(this.skillQEl, this.skillQCd, this.skillQRecast, skills.qCd, skills.qRecastMs ?? 0, empActive);
        this.skillQCharges.textContent = String(skills.qCharges);
        this.updateSkillSlot(this.skillEEl, this.skillECd, this.skillERecast, skills.eCd, skills.eRecastMs ?? 0, empActive);
        this.updateSkillSlot(this.skillFEl, this.skillFCd, this.skillFRecast, skills.fCd, skills.fRecastMs ?? 0, empActive);
      }

      const pct = Math.min(100, Math.max(0, skills.ultCharge));
      if (pct !== this.cacheUlt) {
        this.cacheUlt = pct;
        this.ultPctEl.textContent = pct >= 100 ? 'พร้อม!' : `${pct}%`;
        this.ultRingFg.style.strokeDashoffset = String(ULT_CIRCUMFERENCE * (1 - pct / 100));
        this.skillXEl.classList.toggle('ready', pct >= 100);
      }
    }

    // Scope & Dynamic Crosshair (cached)
    const isShotgun = weaponHud.crosshairStyle === 'shotgun';
    const userStyle = this.settings.crosshairStyle;
    const gap = userStyle === 'cross' ? Math.max(2, Math.round(weaponHud.crosshairSpreadPx * 0.25)) : weaponHud.crosshairSpreadPx;
    const chArm = Math.round(10 * this.settings.crosshairSize);
    const chOpacity = (isShotgun ? 0.48 : Math.max(0.12, 1 - weaponHud.adsProgress * 0.88)).toFixed(2);
    const chKey = `${weaponHud.sniperScopeActive ? 1 : 0}|${isShotgun ? 1 : 0}|${userStyle}|${gap}|${chArm}|${chOpacity}`;
    if (chKey !== this.cacheCrosshairKey) {
      this.cacheCrosshairKey = chKey;
      this.sniperScopeEl.classList.toggle('hidden', !weaponHud.sniperScopeActive);
      this.shotgunRingEl.classList.toggle('hidden', !isShotgun || weaponHud.sniperScopeActive);
      this.crosshairEl.classList.toggle('hidden', weaponHud.sniperScopeActive);
      this.crosshairEl.dataset.style = userStyle;

      this.chTop.style.transform = `translateY(${-(gap + chArm)}px)`;
      this.chBottom.style.transform = `translateY(${gap}px)`;
      this.chLeft.style.transform = `translateX(${-(gap + chArm)}px)`;
      this.chRight.style.transform = `translateX(${gap}px)`;
      this.crosshairEl.style.opacity = chOpacity;

      if (isShotgun) {
        const ringSize = Math.round(44 + gap * 1.45);
        this.shotgunRingEl.style.width = `${ringSize}px`;
        this.shotgunRingEl.style.height = `${ringSize}px`;
      }
    }

    if (weaponHud.isReloading) {
      this.reloadBannerEl.classList.remove('hidden');
      this.reloadBarFillEl.style.width = `${Math.round(weaponHud.reloadProgress * 100)}%`;
    } else if (!this.reloadBannerEl.classList.contains('hidden')) {
      this.reloadBannerEl.classList.add('hidden');
    }

    // Weapon & Ammo readout (cached!)
    const wepKey = `${weaponHud.activeWeaponId}|${weaponHud.primaryWeapon}|${weaponHud.slot}|${weaponHud.ammoCurrent}|${weaponHud.ammoReserve}|${weaponHud.isInfiniteMag ? 1 : 0}`;
    if (wepKey !== this.cacheWeaponAmmoKey) {
      this.cacheWeaponAmmoKey = wepKey;
      this.weaponNameEl.textContent = weaponHud.activeWeaponName;
      if (weaponHud.activeWeaponId === 'knife') {
        this.ammoCurrEl.textContent = '∞';
        this.ammoResEl.textContent = '—';
        this.ammoCurrEl.classList.remove('low-ammo');
      } else if (weaponHud.isInfiniteMag) {
        this.ammoCurrEl.textContent = '∞';
        this.ammoResEl.textContent = 'ไม่จำกัด';
        this.ammoCurrEl.classList.remove('low-ammo');
      } else {
        this.ammoCurrEl.textContent = String(weaponHud.ammoCurrent);
        this.ammoResEl.textContent = weaponHud.activeWeaponId === 'railgun' ? 'อัลติ' : String(weaponHud.ammoReserve);
        this.ammoCurrEl.classList.toggle(
          'low-ammo',
          weaponHud.ammoCurrent <= Math.ceil(WEAPONS[weaponHud.activeWeaponId].magSize * 0.25)
        );
      }

      this.slotPrimaryLabelEl.textContent = WEAPONS[weaponHud.primaryWeapon].shortTag;
      this.slotPrimaryEl.classList.toggle('active', weaponHud.slot === 'primary');
      this.slotPistolEl.classList.toggle('active', weaponHud.slot === 'pistol');
      this.slotKnifeEl.classList.toggle('active', weaponHud.slot === 'knife');
    }

    if (this.hitmarkerTimer > 0) {
      this.hitmarkerTimer -= dt;
      if (this.hitmarkerTimer <= 0) this.hitmarkerEl.classList.remove('active', 'headshot');
    }
    if (this.killBannerTimer > 0) {
      this.killBannerTimer -= dt;
      if (this.killBannerTimer <= 0) this.killBannerEl.classList.add('hidden');
    }
    if (this.streakBannerTimer > 0) {
      this.streakBannerTimer -= dt;
      if (this.streakBannerTimer <= 0) this.streakBannerEl.classList.add('hidden');
    }

    // Pooled 3D-projected floating damage numbers
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    for (let i = 0; i < this.dmgNumPool.length; i++) {
      const dn = this.dmgNumPool[i];
      if (dn.life <= 0) continue;
      dn.life -= dt;
      if (dn.life <= 0) {
        dn.el.classList.add('hidden');
        continue;
      }
      dn.worldY += dn.velY * dt;
      this.tmpProj.set(dn.worldX, dn.worldY, dn.worldZ).project(camera);
      if (this.tmpProj.z > 1) {
        dn.el.classList.add('hidden');
        continue;
      }
      const sx = (this.tmpProj.x * 0.5 + 0.5) * vw + dn.offsetX;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * vh;
      dn.el.classList.remove('hidden');
      dn.el.style.transform = `translate3d(${Math.round(sx)}px, ${Math.round(sy)}px, 0) translate(-50%, -50%)`;
      dn.el.style.opacity = Math.min(1, (dn.life / dn.maxLife) * 1.4).toFixed(2);
    }

    if (this.vignetteAlpha > 0) {
      this.vignetteAlpha = Math.max(0, this.vignetteAlpha - dt * 1.9);
      this.damageVignetteEl.style.opacity = this.vignetteAlpha.toFixed(3);
    }
    for (let i = this.damageArcs.length - 1; i >= 0; i--) {
      const arc = this.damageArcs[i];
      arc.life -= dt;
      if (arc.life <= 0) {
        arc.el.remove();
        this.damageArcs.splice(i, 1);
        continue;
      }
      const dx = arc.sourceX - playerPos.x;
      const dz = arc.sourceZ - playerPos.z;
      arc.el.style.transform = `rotate(${playerYaw - Math.atan2(-dx, -dz)}rad)`;
      arc.el.style.opacity = (arc.life / arc.maxLife).toFixed(2);
    }

    // Snapshot-driven Radar, Rank/Team Header & Tab Leaderboard
    if (snapshot) {
      this.radar.render(
        dt,
        localId,
        playerPos,
        playerYaw,
        snapshot.players,
        snapshot.deployables,
        snapshot.orbs,
        snapshot.pickups ?? [],
        serverNowMs,
        empActive,
        phantomActive,
        snapshot.mode,
        this.activeTeam
      );

      const sorted = [...snapshot.players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
      const myRankIdx = sorted.findIndex((p) => p.id === localId);
      const me = myRankIdx >= 0 ? sorted[myRankIdx] : null;
      const leader = sorted[0] ?? null;
      const goal = snapshot.scoreLimit || FFA_CONFIG.SCORE_LIMIT;

      const scoreKey =
        snapshot.mode === 'tdm' && snapshot.teamScores
          ? `tdm|${snapshot.teamScores.red}|${snapshot.teamScores.blue}|${goal}`
          : `${snapshot.mode}|${myRankIdx}|${me?.kills ?? 0}|${leader?.kills ?? 0}|${goal}`;
      if (scoreKey !== this.cacheScoreHeaderKey) {
        this.cacheScoreHeaderKey = scoreKey;
        if (snapshot.mode === 'tdm' && snapshot.teamScores) {
          this.tdmRedScoreEl.textContent = String(snapshot.teamScores.red);
          this.tdmBlueScoreEl.textContent = String(snapshot.teamScores.blue);
          this.tdmGoalEl.textContent = String(goal);
          this.ffaLeaderBarEl.style.width = `${Math.min(100, (snapshot.teamScores.red / goal) * 100)}%`;
          this.ffaYouBarEl.style.width = `${Math.min(100, (snapshot.teamScores.blue / goal) * 100)}%`;
        } else {
          this.ffaRankEl.textContent =
            snapshot.mode === 'practice' ? 'ฝึกซ้อม' : `อันดับ #${myRankIdx >= 0 ? myRankIdx + 1 : '-'}`;
          this.ffaYouKillsEl.textContent = String(me?.kills ?? 0);
          this.ffaLeaderKillsEl.textContent = String(leader?.kills ?? 0);
          this.ffaGoalEl.textContent = snapshot.mode === 'practice' ? '∞' : String(goal);
          this.ffaLeaderBarEl.style.width =
            snapshot.mode === 'practice' ? '0%' : `${Math.min(100, ((leader?.kills ?? 0) / goal) * 100)}%`;
          this.ffaYouBarEl.style.width =
            snapshot.mode === 'practice' ? '100%' : `${Math.min(100, ((me?.kills ?? 0) / goal) * 100)}%`;
        }
      }

      const timeStr = snapshot.mode === 'practice' ? '∞' : this.formatTime(snapshot.timeRemaining);
      if (timeStr !== this.cacheTimer) {
        this.cacheTimer = timeStr;
        this.timerEl.textContent = timeStr;
        this.tdmTimerEl.textContent = timeStr;
        this.timerEl.classList.toggle('low-time', snapshot.mode !== 'practice' && snapshot.timeRemaining <= 30);
      }

      if (this.scoreboardVisible) this.renderLeaderboard(sorted, localId, snapshot);
      if (snapshot.matchPhase === 'ended') this.showPostMatch(snapshot, me, myRankIdx + 1);
      else this.endOverlay.classList.add('hidden');
    }
  }

  private updateSkillSlot(
    slotEl: HTMLElement,
    cdEl: HTMLElement,
    recastEl: HTMLElement,
    cdSec: number,
    recastMs: number,
    silenced: boolean
  ): void {
    slotEl.classList.toggle('silenced', silenced);
    if (silenced) {
      slotEl.classList.remove('recast-ready');
      recastEl.classList.add('hidden');
      slotEl.classList.add('on-cd');
      cdEl.classList.remove('hidden');
      cdEl.textContent = 'EMP';
    } else if (recastMs > 0) {
      slotEl.classList.remove('on-cd');
      cdEl.classList.add('hidden');
      slotEl.classList.add('recast-ready');
      recastEl.classList.remove('hidden');
      const sec = recastMs / 1000;
      recastEl.textContent = sec >= 9 ? 'กดซ้ำ!' : `ซ้ำ ${sec.toFixed(1)}`;
    } else if (cdSec > 0) {
      slotEl.classList.remove('recast-ready');
      recastEl.classList.add('hidden');
      slotEl.classList.add('on-cd');
      cdEl.classList.remove('hidden');
      cdEl.textContent = cdSec >= 10 ? `${Math.ceil(cdSec)}` : cdSec.toFixed(1);
    } else {
      slotEl.classList.remove('on-cd', 'recast-ready');
      recastEl.classList.add('hidden');
      cdEl.classList.add('hidden');
    }
  }

  private renderLeaderboard(sorted: NetPlayerState[], localId: string | null, snap: SnapshotMsg): void {
    const modeLabel =
      snap.mode === 'tdm' ? 'ทีมเดธแมตช์' : snap.mode === 'practice' ? 'สนามฝึกซ้อม' : 'ฟรีฟอร์ออล';
    this.sbMetaEl.textContent = `ห้อง ${this.currentRoomId} • ${modeLabel} • ${this.formatTime(snap.timeRemaining)} • เป้าหมาย ${snap.scoreLimit} คิล`;
    this.sbBodyEl.innerHTML = sorted
      .map((p, idx) => {
        const hero = HEROES[p.heroId];
        const kd = p.deaths === 0 ? p.kills.toFixed(2) : (p.kills / p.deaths).toFixed(2);
        const cls = [p.id === localId ? 'sb-row-self' : '', !p.alive ? 'sb-row-dead' : '']
          .filter(Boolean)
          .join(' ');
        const teamPill =
          p.team === 'red'
            ? '<span class="sb-team-red">[แดง]</span>'
            : p.team === 'blue'
              ? '<span class="sb-team-blue">[น้ำเงิน]</span>'
              : '';
        const botTag = p.isBot ? '<span class="sb-bot-pill">บอท</span>' : '';
        return `<tr class="${cls}">
          <td>#${idx + 1}</td>
          <td>${teamPill}${this.escapeHtml(p.name)}${p.id === localId ? ' (คุณ)' : ''}${botTag}</td>
          <td><span class="sb-hero-pill" style="color:${hero.colorHex}">${hero.badgeIcon} ${hero.name}</span></td>
          <td>${WEAPONS[p.weaponId]?.shortTag ?? 'M4A1'}</td>
          <td>${p.kills}</td>
          <td>${p.deaths}</td>
          <td>${kd}</td>
          <td>${p.isBot ? 'AI' : `${p.pingMs} ms`}</td>
        </tr>`;
      })
      .join('');
  }

  private showPostMatch(snap: SnapshotMsg, me: NetPlayerState | null, rank: number): void {
    this.respawnOverlay.classList.add('hidden');
    this.sniperScopeEl.classList.add('hidden');
    this.endOverlay.classList.remove('hidden');
    if (snap.mode === 'tdm') {
      const won = snap.winnerTeam && snap.winnerTeam !== 'none' && snap.winnerTeam === this.activeTeam;
      const winTeamThai = snap.winnerTeam === 'red' ? 'ทีมแดง' : snap.winnerTeam === 'blue' ? 'ทีมน้ำเงิน' : 'เสมอ';
      this.endWinnerEl.textContent = won
        ? `🏆 ชัยชนะ! — ${winTeamThai} ชนะการแข่งขัน`
        : `${winTeamThai} เป็นฝ่ายชนะ`;
    } else {
      const isWinner = me && snap.winnerId === me.id;
      this.endWinnerEl.textContent = isWinner
        ? '🏆 ชัยชนะ! — แชมป์สนามรบอันดับ 1'
        : `แชมป์รอบนี้: ${snap.winnerName || 'ผู้เล่น'}`;
    }
    const modeThai = this.activeMode === 'tdm' ? 'ทีมเดธแมตช์' : 'ฟรีฟอร์ออล';
    this.endNextTimerEl.textContent = `รอบ${modeThai}ถัดไปจะเริ่มใน ${Math.max(0, snap.postMatchTimer).toFixed(1)} วินาที...`;

    const kills = me?.kills ?? 0;
    const deaths = me?.deaths ?? 0;
    const kd = deaths === 0 ? kills.toFixed(2) : (kills / deaths).toFixed(2);
    this.endStatsRowEl.innerHTML = `
      <div class="end-stat-pill"><div class="end-stat-val">#${rank || '-'}</div><div class="end-stat-lbl">อันดับ</div></div>
      <div class="end-stat-pill"><div class="end-stat-val">${kills}</div><div class="end-stat-lbl">คิล</div></div>
      <div class="end-stat-pill"><div class="end-stat-val">${deaths}</div><div class="end-stat-lbl">ตาย</div></div>
      <div class="end-stat-pill"><div class="end-stat-val">${kd}</div><div class="end-stat-lbl">K/D</div></div>
    `;
  }

  private formatTime(sec: number): string {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
}
