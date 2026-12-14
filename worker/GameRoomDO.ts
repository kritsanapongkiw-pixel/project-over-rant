import { DurableObject } from 'cloudflare:workers';
import { BOT_CALLSIGNS, FFA_CONFIG, HitZone } from '../shared/constants';
import { HERO_ORDER, HEROES, HeroId, isHeroId, SkillSlot } from '../shared/heroes';
import {
  ARENA_BOUNDS,
  ARENA_JUMP_PADS,
  ENERGY_ORB_PADS,
  FFA_SPAWN_POINTS,
  MAP_PICKUP_PADS,
  MapPickupKind,
  NAV_WAYPOINTS,
  NavNodeDef
} from '../shared/mapData';
import {
  getSupportFloorY,
  hasArenaLineOfSight,
  pointToSegmentDist,
  rayIntersectAllPlayers,
  rayIntersectArena,
  rayIntersectArenaPiercingDetailed,
  rayIntersectCustomBox,
  rayIntersectPlayers,
  rayIntersectSphere,
  resolveBotHorizontalCollision,
  segmentIntersectsSphere,
  TargetHitboxQuery,
  Vec3Tuple
} from '../shared/physicsMath';
import {
  BotDifficulty,
  ClientMessage,
  DEFAULT_ROOM_SETTINGS,
  DeployableKind,
  GameMode,
  LocalSkillState,
  NetDeployable,
  NetEnergyOrb,
  NetPickup,
  NetPlayerState,
  RoomSettings,
  ServerMessage,
  ShotFxImpact,
  TeamId
} from '../shared/protocol';
import {
  computeDamageFalloff,
  EquipSlot,
  isPrimaryWeaponId,
  PRIMARY_WEAPON_ORDER,
  PrimaryWeaponId,
  WeaponId,
  WEAPONS
} from '../shared/weapons';

interface SocketAttachment {
  playerId: string;
  roomId: string;
  clientId?: string;
}

type BotState = 'PATROL' | 'ENGAGE' | 'STRAFE' | 'TAKE_COVER';

interface PositionHistorySample {
  time: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  crouching: boolean;
}

interface ServerCombatant {
  id: string;
  clientId: string;
  name: string;
  isBot: boolean;
  team: TeamId;
  heroId: HeroId;
  pendingHeroId: HeroId;
  alive: boolean;
  hp: number;
  armor: number;
  kills: number;
  deaths: number;
  pingMs: number;
  x: number;
  y: number;
  z: number;
  vy: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  sprinting: boolean;
  sliding: boolean;
  hovering: boolean;
  primaryWeapon: PrimaryWeaponId;
  pendingPrimaryWeapon: PrimaryWeaponId;
  slot: EquipSlot;
  primaryAmmo: number;
  primaryReserve: number;
  pistolAmmo: number;
  pistolReserve: number;
  reloadingUntil: number;
  reloadingWeapon: WeaponId | null;
  lastFireMs: number;
  lastMeleeMs: number;
  respawnAt: number;
  ackSeq: number;
  lastInputMs: number;
  lastPingMs: number;

  // Authoritative Hero Cooldowns, Ultimate & Status Timers
  qCharges: number;
  qRechargeAt: number;
  eReadyAt: number;
  fReadyAt: number;
  ultCharge: number; // 0..100 persists across deaths!
  damageUltPool: number; // Accumulates damage for +5% per 50 dmg
  lastPassiveUltMs: number;

  silencedUntil: number;
  slowedUntil: number;
  flashedUntil: number;
  adrenalineUntil: number;
  overdriveUntil: number;
  cloakUntil: number;
  phantomHuntUntil: number;
  revealedBy: Map<string, number>;
  analyzedBy: Map<string, number>;
  railgunShots: number;
  railgunRefundCount: number;
  nanoRepairAt: number;
  absorbGained: number;
  shadowStepAt: number;
  shadowStepTarget: Vec3Tuple | null;
  shadowAnchorPos: Vec3Tuple | null;
  shadowAnchorUntil: number;
  grappleTarget: Vec3Tuple | null;
  grappleUntil: number;
  lastDashAt: number;
  lastLeapAt: number;
  hoverUntil: number;
  airborneSinceMs: number;
  bloodlustUntil: number;
  activeFlashId: number | null;
  overdriveStartMs: number;
  reactiveShieldUntil: number;
  reactiveShieldCdUntil: number;
  sparkFocusedTargetId: string | null;
  sparkFocusedUntil: number;
  clownFiestaUntil: number;
  clownPanicReadyAt: number;
  spawnProtectedUntil: number;
  posHistory: PositionHistorySample[];
  killStreak: number;
  multiKillCount: number;
  lastKillMs: number;
  lastChatMs: number;

  // Practice Dummy fields
  practiceLane?: {
    baseX: number;
    baseY: number;
    baseZ: number;
    yaw: number;
    strafeAmp: number;
    strafeSpeed: number;
    phase: number;
  };

  // Bot AI fields
  botState: BotState;
  botPath: number[];
  botPathIdx: number;
  botTargetId: string | null;
  botReactionUntil: number;
  botBurstLeft: number;
  botBurstPauseUntil: number;
  botStrafeDir: number;
  botStrafeSwitchAt: number;
  botCoverUntil: number;
  botScanAt: number;
  botStuckAt: number;
  botLastCheckX: number;
  botLastCheckZ: number;
  botSpread: number;
  botNextSkillAt: number;
  botThreatSentryId: number | null;
}

interface ServerDeployable {
  id: number;
  kind: DeployableKind;
  ownerId: string;
  team: TeamId;
  heroId: HeroId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  hp: number;
  maxHp: number;
  radius: number;
  expiresAt: number;
  nextActionAt: number; // Sonar pulse / Sentry shot / Orbital tick / Projectile fuse
  armedAt: number;
  overclocked?: boolean;
  linkedId?: number;
}

interface ServerEnergyOrb {
  id: number;
  x: number;
  y: number;
  z: number;
  respawnAt: number; // 0 means active
}

interface ServerMapPickup {
  id: number;
  kind: MapPickupKind;
  x: number;
  y: number;
  z: number;
  respawnAt: number; // 0 means active
}

const NAV_MAP = new Map<number, NavNodeDef>();
for (const wp of NAV_WAYPOINTS) {
  NAV_MAP.set(wp.id, { ...wp, neighbors: [...wp.neighbors] });
}
for (const wp of NAV_MAP.values()) {
  for (const nId of wp.neighbors) {
    const n = NAV_MAP.get(nId);
    if (n && !n.neighbors.includes(wp.id)) n.neighbors.push(wp.id);
  }
}

function findNearestNavId(x: number, y: number, z: number): number {
  let bestId = NAV_WAYPOINTS[0].id;
  let bestScore = Infinity;
  for (const wp of NAV_MAP.values()) {
    const dx = wp.x - x;
    const dy = (wp.y - y) * 2.8;
    const dz = wp.z - z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestScore) {
      bestScore = d2;
      bestId = wp.id;
    }
  }
  return bestId;
}

function findCoverNavId(x: number, y: number, z: number, tx: number, tz: number): number {
  let bestId = NAV_WAYPOINTS[0].id;
  let bestScore = Infinity;
  for (const wp of NAV_MAP.values()) {
    if (!wp.isCover) continue;
    const dSelf = Math.hypot(wp.x - x, wp.z - z);
    if (dSelf < 2.2) continue;
    const dThreat = Math.hypot(wp.x - tx, wp.z - tz);
    const score = dSelf - Math.min(dThreat, 18) * 0.45 + Math.abs(wp.y - y) * 2.5;
    if (score < bestScore) {
      bestScore = score;
      bestId = wp.id;
    }
  }
  return bestId;
}

function findNavPath(startId: number, goalId: number): number[] {
  if (startId === goalId) return [goalId];
  const goal = NAV_MAP.get(goalId);
  const start = NAV_MAP.get(startId);
  if (!goal || !start) return [goalId];

  const open = new Set<number>([startId]);
  const cameFrom = new Map<number, number>();
  const gScore = new Map<number, number>([[startId, 0]]);
  const fScore = new Map<number, number>([
    [startId, Math.hypot(goal.x - start.x, goal.y - start.y, goal.z - start.z)]
  ]);

  while (open.size > 0) {
    let curr = -1;
    let bestF = Infinity;
    for (const id of open) {
      const f = fScore.get(id) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        curr = id;
      }
    }
    if (curr === goalId) {
      const path: number[] = [];
      let node: number | undefined = curr;
      while (node !== undefined) {
        path.push(node);
        node = cameFrom.get(node);
      }
      path.reverse();
      return path;
    }
    open.delete(curr);
    const currNode = NAV_MAP.get(curr);
    if (!currNode) continue;
    const currG = gScore.get(curr) ?? Infinity;

    for (const nId of currNode.neighbors) {
      const nNode = NAV_MAP.get(nId);
      if (!nNode) continue;
      const step = Math.hypot(nNode.x - currNode.x, nNode.y - currNode.y, nNode.z - currNode.z);
      const tentativeG = currG + step;
      if (tentativeG < (gScore.get(nId) ?? Infinity)) {
        cameFrom.set(nId, curr);
        gScore.set(nId, tentativeG);
        fScore.set(nId, tentativeG + Math.hypot(goal.x - nNode.x, goal.y - nNode.y, goal.z - nNode.z));
        open.add(nId);
      }
    }
  }

  return [goalId];
}

function sanitizeNickname(raw: unknown): string {
  if (typeof raw !== 'string') return 'Operative';
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_\- ]/g, '').slice(0, 16);
  return cleaned.length >= 2 ? cleaned : 'Operative';
}

function normalizeVec3(v: Vec3Tuple): Vec3Tuple | null {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len < 1e-5) return null;
  return [v[0] / len, v[1] / len, v[2] / len];
}

export class GameRoomDO extends DurableObject<Env> {
  private roomId = 'ARENA';
  private settings: RoomSettings = { ...DEFAULT_ROOM_SETTINGS };
  private settingsLocked = false;
  private readonly combatants = new Map<string, ServerCombatant>();
  private readonly sockets = new Map<string, WebSocket>();
  private readonly deployables: ServerDeployable[] = [];
  private readonly orbs: ServerEnergyOrb[];
  private readonly pickups: ServerMapPickup[];

  private matchPhase: 'playing' | 'ended' = 'playing';
  private timeRemaining: number = FFA_CONFIG.MATCH_DURATION_SECONDS;
  private postMatchTimer = 0;
  private winnerId: string | undefined;
  private winnerName: string | undefined;
  private winnerTeam: TeamId | undefined;
  private teamScores: { red: number; blue: number } = { red: 0, blue: 0 };

  private tickHandle: ReturnType<typeof setInterval> | null = null;
  private lastTickMs = 0;
  private nextKillFeedId = 1;
  private nextChatId = 1;
  private nextDeployableId = 1;
  private botCounter = 0;
  private lastMatchmakerSyncMs = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.orbs = ENERGY_ORB_PADS.map((p) => ({
      id: p.id,
      x: p.x,
      y: p.y,
      z: p.z,
      respawnAt: 0
    }));
    this.pickups = MAP_PICKUP_PADS.map((p) => ({
      id: p.id,
      kind: p.kind,
      x: p.x,
      y: p.y,
      z: p.z,
      respawnAt: 0
    }));

    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att?.playerId) {
        this.roomId = att.roomId || this.roomId;
        this.sockets.set(att.playerId, ws);
      }
    }
  }

  public async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const qRoom = url.searchParams.get('roomId');
    if (qRoom) this.roomId = qRoom;

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return Response.json({
        roomId: this.roomId,
        humans: this.getHumanCount(),
        totalCombatants: this.combatants.size,
        matchPhase: this.matchPhase,
        timeRemaining: Math.ceil(this.timeRemaining)
      });
    }

    // Deduplicate same browser-tab session (cid): evict any stale zombie/previous connection BEFORE room capacity check
    const rawCid = url.searchParams.get('cid') || '';
    const clientId = rawCid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
    if (clientId.length >= 4) {
      const staleIds: string[] = [];
      for (const c of this.combatants.values()) {
        if (!c.isBot && c.clientId === clientId) {
          staleIds.push(c.id);
        }
      }
      for (const oldId of staleIds) {
        this.removePlayerById(oldId, true);
      }
      for (const existingWs of this.ctx.getWebSockets()) {
        const att = existingWs.deserializeAttachment() as SocketAttachment | null;
        if (att?.clientId === clientId) {
          if (att.playerId) this.removePlayerById(att.playerId, true);
          else {
            try {
              existingWs.close(1000, 'Replaced by new session');
            } catch {
              // Ignore already closed
            }
          }
        }
      }
    }

    const maxHumans = this.settings.mode === 'practice' ? 1 : FFA_CONFIG.MAX_PLAYERS;
    if (this.getHumanCount() >= maxHumans) {
      return new Response(`Room is full (${maxHumans}/${maxHumans} players)`, { status: 409 });
    }

    // Lock room settings from creator's URL params when room is empty
    if (!this.settingsLocked && this.getHumanCount() === 0) {
      const qMode = url.searchParams.get('mode');
      const mode: GameMode = qMode === 'tdm' || qMode === 'practice' || qMode === 'ffa' ? qMode : 'ffa';
      const qScore = Number(url.searchParams.get('scoreLimit'));
      const scoreLimit =
        mode === 'practice' ? 999 : qScore === 15 || qScore === 25 || qScore === 40 ? qScore : mode === 'tdm' ? 40 : 25;
      const botsEnabled = mode === 'practice' ? true : url.searchParams.get('bots') !== '0';
      const qDiff = url.searchParams.get('diff');
      const botDifficulty: BotDifficulty = qDiff === 'easy' || qDiff === 'hard' ? qDiff : 'normal';
      const isPrivate = mode === 'practice' ? true : url.searchParams.get('priv') === '1';

      this.settings = { mode, scoreLimit, botsEnabled, botDifficulty, isPrivate };
      this.settingsLocked = true;
      this.teamScores = { red: 0, blue: 0 };
      this.timeRemaining = mode === 'practice' ? 999 : FFA_CONFIG.MATCH_DURATION_SECONDS;
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    const playerId = `p_${crypto.randomUUID().slice(0, 8)}`;
    const attachment: SocketAttachment = { playerId, roomId: this.roomId, clientId: clientId || undefined };
    this.ctx.acceptWebSocket(server, [playerId]);
    server.serializeAttachment(attachment);
    this.sockets.set(playerId, server);

    const reqName = sanitizeNickname(url.searchParams.get('name') || 'Operative');
    const reqHero = url.searchParams.get('hero');
    const reqWeapon = url.searchParams.get('weapon');
    const heroId: HeroId = isHeroId(reqHero) ? reqHero : 'vanguard';
    const primaryWeapon: PrimaryWeaponId = isPrimaryWeaponId(reqWeapon) ? reqWeapon : 'm4a1';

    const combatant = this.createHumanCombatant(playerId, clientId, reqName, heroId, primaryWeapon);
    this.combatants.set(playerId, combatant);

    this.syncBotBackfill();
    this.ensureLoopRunning();
    this.reportCountToMatchmaker(true);

    const now = Date.now();
    this.sendTo(server, {
      type: 'welcome',
      playerId,
      roomId: this.roomId,
      team: combatant.team,
      settings: this.settings,
      heroId: combatant.heroId,
      serverTime: now,
      x: combatant.x,
      y: combatant.y,
      z: combatant.z,
      yaw: combatant.yaw,
      primaryWeapon: combatant.primaryWeapon,
      primaryAmmo: combatant.primaryAmmo,
      primaryReserve: combatant.primaryReserve,
      pistolAmmo: combatant.pistolAmmo,
      pistolReserve: combatant.pistolReserve,
      skills: this.buildLocalSkillState(combatant, now)
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  public async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    if (typeof rawMessage !== 'string') return;
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att?.playerId) return;

    const player = this.combatants.get(att.playerId);
    if (!player) return;

    let msg: ClientMessage;
    try {
      msg = JSON.parse(rawMessage) as ClientMessage;
    } catch {
      return;
    }

    const now = Date.now();

    switch (msg.type) {
      case 'join': {
        player.name = sanitizeNickname(msg.name);
        if (isHeroId(msg.heroId)) {
          player.pendingHeroId = msg.heroId;
          if (player.kills === 0 && player.deaths === 0) {
            player.heroId = msg.heroId;
            player.qCharges = HEROES[msg.heroId].skills.q.maxCharges;
          }
        }
        if (isPrimaryWeaponId(msg.primaryWeapon)) {
          player.pendingPrimaryWeapon = msg.primaryWeapon;
          if (player.kills === 0 && player.deaths === 0) {
            this.equipPrimaryFresh(player, msg.primaryWeapon);
            this.sendAmmoSync(ws, player);
          }
        }
        break;
      }

      case 'set_loadout': {
        if (isHeroId(msg.heroId)) player.pendingHeroId = msg.heroId;
        if (isPrimaryWeaponId(msg.primaryWeapon)) player.pendingPrimaryWeapon = msg.primaryWeapon;
        break;
      }

      case 'input':
        this.handlePlayerInput(player, msg, now);
        break;

      case 'shoot':
        this.handlePlayerShoot(ws, player, msg, now);
        break;

      case 'reload':
        this.handleReloadRequest(ws, player, msg.weaponId, now);
        break;

      case 'melee':
        this.handlePlayerMelee(player, msg, now);
        break;

      case 'cast_skill':
        this.handleCastSkill(player, msg.slot, msg.origin, msg.dir, msg.moveDir, now);
        break;

      case 'chat_send':
        this.handleChatSend(player, msg.text, now);
        break;

      case 'practice_cmd':
        this.handlePracticeCmd(ws, player, msg, now);
        break;

      case 'ping': {
        player.lastPingMs = now;
        if (typeof msg.rttMs === 'number' && Number.isFinite(msg.rttMs)) {
          player.pingMs = Math.max(1, Math.min(999, Math.round(msg.rttMs)));
        }
        this.sendTo(ws, { type: 'pong', clientTime: msg.clientTime, serverTime: now });
        break;
      }
    }
  }

  public async webSocketClose(ws: WebSocket): Promise<void> {
    this.removeSocket(ws);
  }

  public async webSocketError(ws: WebSocket): Promise<void> {
    this.removeSocket(ws);
  }

  private removeSocket(ws: WebSocket): void {
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att?.playerId) return;
    // Only remove if this socket is still the active one (or combatant still exists)
    const active = this.sockets.get(att.playerId);
    if (active && active !== ws) return;
    this.removePlayerById(att.playerId, false);
  }

  private removePlayerById(playerId: string, closeSocket = true): void {
    const ws = this.sockets.get(playerId);
    const existed = this.sockets.delete(playerId) || this.combatants.delete(playerId);
    this.combatants.delete(playerId);

    // Clean up deployables owned by disconnected/evicted player
    for (let i = this.deployables.length - 1; i >= 0; i--) {
      if (this.deployables[i].ownerId === playerId) {
        this.deployables.splice(i, 1);
      }
    }

    if (closeSocket && ws) {
      try {
        ws.close(1000, 'Session closed or replaced');
      } catch {
        // Already closed
      }
    }

    if (!existed) return;

    if (this.getHumanCount() === 0) {
      this.stopLoop();
      this.combatants.clear();
      this.deployables.length = 0;
      this.matchPhase = 'playing';
      this.settingsLocked = false;
      this.settings = { ...DEFAULT_ROOM_SETTINGS };
      this.timeRemaining = FFA_CONFIG.MATCH_DURATION_SECONDS;
      this.teamScores = { red: 0, blue: 0 };
      this.winnerId = undefined;
      this.winnerName = undefined;
      this.winnerTeam = undefined;
    } else {
      this.syncBotBackfill();
    }

    this.reportCountToMatchmaker(true);
  }

  private getHumanCount(): number {
    let count = 0;
    for (const c of this.combatants.values()) {
      if (!c.isBot) count++;
    }
    return count;
  }

  private isAlly(a: ServerCombatant, b: ServerCombatant): boolean {
    return this.settings.mode === 'tdm' && a.team !== 'none' && a.team === b.team;
  }

  private isDeployableFriendly(dep: ServerDeployable, c: ServerCombatant): boolean {
    if (dep.ownerId === c.id) return true;
    return this.settings.mode === 'tdm' && dep.team !== 'none' && dep.team === c.team;
  }

  private assignTeam(isBot: boolean): TeamId {
    if (this.settings.mode === 'practice') {
      return isBot ? 'red' : 'blue';
    }
    if (this.settings.mode !== 'tdm') return 'none';
    let redCount = 0;
    let blueCount = 0;
    for (const c of this.combatants.values()) {
      if (c.team === 'red') redCount++;
      else if (c.team === 'blue') blueCount++;
    }
    return blueCount <= redCount ? 'blue' : 'red';
  }

  private handleChatSend(player: ServerCombatant, rawText: string, now: number): void {
    if (now - player.lastChatMs < 900) return;
    if (typeof rawText !== 'string') return;
    const cleaned = rawText
      .replace(/[\r\n\t\u0000-\u001F\u007F]/g, ' ')
      .trim()
      .slice(0, 120);
    if (!cleaned) return;
    player.lastChatMs = now;
    this.broadcast({
      type: 'chat',
      id: this.nextChatId++,
      senderId: player.id,
      senderName: player.name,
      senderHero: player.heroId,
      team: player.team,
      text: cleaned,
      ts: now
    });
  }

  private handlePracticeCmd(
    ws: WebSocket,
    player: ServerCombatant,
    msg: Extract<ClientMessage, { type: 'practice_cmd' }>,
    now: number
  ): void {
    if (this.settings.mode !== 'practice') return;
    if (msg.action === 'reset_cd') {
      player.qCharges = HEROES[player.heroId].skills.q.maxCharges;
      player.qRechargeAt = 0;
      player.eReadyAt = 0;
      player.fReadyAt = 0;
      player.silencedUntil = 0;
      player.slowedUntil = 0;
      player.flashedUntil = 0;
      player.hp = FFA_CONFIG.MAX_HP;
      player.armor = this.getBaseMaxArmor(player.heroId);
      const pDef = WEAPONS[player.primaryWeapon];
      player.primaryAmmo = pDef.magSize;
      player.primaryReserve = pDef.reserveAmmo;
      player.pistolAmmo = WEAPONS.p250.magSize;
      player.pistolReserve = WEAPONS.p250.reserveAmmo;
      this.sendAmmoSync(ws, player);
    } else if (msg.action === 'fill_ult') {
      player.ultCharge = 100;
    } else if (msg.action === 'swap_loadout') {
      if (isHeroId(msg.heroId)) {
        player.heroId = msg.heroId;
        player.pendingHeroId = msg.heroId;
        player.qCharges = HEROES[msg.heroId].skills.q.maxCharges;
        player.qRechargeAt = 0;
        player.eReadyAt = 0;
        player.fReadyAt = 0;
        player.railgunShots = 0;
        player.clownFiestaUntil = 0;
      }
      if (isPrimaryWeaponId(msg.primaryWeapon)) {
        this.equipPrimaryFresh(player, msg.primaryWeapon);
      }
      player.hp = FFA_CONFIG.MAX_HP;
      player.armor = this.getBaseMaxArmor(player.heroId);
      this.sendTo(ws, {
        type: 'respawned',
        heroId: player.heroId,
        x: player.x,
        y: player.y,
        z: player.z,
        yaw: player.yaw,
        hp: player.hp,
        armor: player.armor,
        primaryWeapon: player.primaryWeapon,
        primaryAmmo: player.primaryAmmo,
        primaryReserve: player.primaryReserve,
        pistolAmmo: player.pistolAmmo,
        pistolReserve: player.pistolReserve
      });
    }
    void now;
  }

  private createHumanCombatant(
    id: string,
    clientId: string,
    name: string,
    heroId: HeroId,
    primaryWeapon: PrimaryWeaponId
  ): ServerCombatant {
    const team = this.assignTeam(false);
    const spawn =
      this.settings.mode === 'practice'
        ? { x: 0, y: 0.08, z: 16.5, yaw: 0 }
        : this.selectSafeFFASpawn(id, team);
    const wDef = WEAPONS[primaryWeapon];
    const now = Date.now();
    return {
      id,
      clientId,
      name,
      isBot: false,
      team,
      heroId,
      pendingHeroId: heroId,
      alive: true,
      hp: FFA_CONFIG.MAX_HP,
      armor: this.getBaseMaxArmor(heroId),
      kills: 0,
      deaths: 0,
      pingMs: 20,
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      vy: 0,
      yaw: spawn.yaw,
      pitch: 0,
      crouching: false,
      sprinting: false,
      sliding: false,
      hovering: false,
      primaryWeapon,
      pendingPrimaryWeapon: primaryWeapon,
      slot: 'primary',
      primaryAmmo: wDef.magSize,
      primaryReserve: wDef.reserveAmmo,
      pistolAmmo: WEAPONS.p250.magSize,
      pistolReserve: WEAPONS.p250.reserveAmmo,
      reloadingUntil: 0,
      reloadingWeapon: null,
      lastFireMs: 0,
      lastMeleeMs: 0,
      respawnAt: 0,
      ackSeq: 0,
      lastInputMs: now,
      lastPingMs: now,

      qCharges: HEROES[heroId].skills.q.maxCharges,
      qRechargeAt: 0,
      eReadyAt: 0,
      fReadyAt: 0,
      ultCharge: this.settings.mode === 'practice' ? 100 : 0,
      damageUltPool: 0,
      lastPassiveUltMs: now,

      silencedUntil: 0,
      slowedUntil: 0,
      flashedUntil: 0,
      adrenalineUntil: 0,
      overdriveUntil: 0,
      cloakUntil: 0,
      phantomHuntUntil: 0,
      revealedBy: new Map(),
      analyzedBy: new Map(),
      railgunShots: 0,
      railgunRefundCount: 0,
      nanoRepairAt: 0,
      absorbGained: 0,
      shadowStepAt: 0,
      shadowStepTarget: null,
      shadowAnchorPos: null,
      shadowAnchorUntil: 0,
      grappleTarget: null,
      grappleUntil: 0,
      lastDashAt: 0,
      lastLeapAt: 0,
      hoverUntil: 0,
      airborneSinceMs: 0,
      bloodlustUntil: 0,
      activeFlashId: null,
      overdriveStartMs: 0,
      reactiveShieldUntil: 0,
      reactiveShieldCdUntil: 0,
      sparkFocusedTargetId: null,
      sparkFocusedUntil: 0,
      clownFiestaUntil: 0,
      clownPanicReadyAt: 0,
      spawnProtectedUntil: now + FFA_CONFIG.SPAWN_PROTECTION_MS,
      posHistory: [{ time: now, x: spawn.x, y: spawn.y, z: spawn.z, yaw: spawn.yaw, crouching: false }],
      killStreak: 0,
      multiKillCount: 0,
      lastKillMs: 0,
      lastChatMs: 0,

      botState: 'PATROL',
      botPath: [],
      botPathIdx: 0,
      botTargetId: null,
      botReactionUntil: 0,
      botBurstLeft: 4,
      botBurstPauseUntil: 0,
      botStrafeDir: 1,
      botStrafeSwitchAt: 0,
      botCoverUntil: 0,
      botScanAt: 0,
      botStuckAt: 0,
      botLastCheckX: spawn.x,
      botLastCheckZ: spawn.z,
      botSpread: 0.05,
      botNextSkillAt: 0,
      botThreatSentryId: null
    };
  }

  private getBotDifficultyMult(): { spread: number; reactionBase: number } {
    if (this.settings.botDifficulty === 'easy') return { spread: 1.55, reactionBase: 480 };
    if (this.settings.botDifficulty === 'hard') return { spread: 0.58, reactionBase: 145 };
    return { spread: 1.0, reactionBase: 280 };
  }

  private createBotCombatant(): ServerCombatant {
    this.botCounter++;
    const id = `bot_${this.botCounter}`;
    const usedNames = new Set([...this.combatants.values()].map((c) => c.name));
    const name = BOT_CALLSIGNS.find((n) => !usedNames.has(n)) ?? `Bot_${this.botCounter}`;
    const heroId = HERO_ORDER[this.botCounter % HERO_ORDER.length];
    const weapon = PRIMARY_WEAPON_ORDER[this.botCounter % PRIMARY_WEAPON_ORDER.length];
    const team = this.assignTeam(true);
    const spawn = this.selectSafeFFASpawn(id, team);
    const wDef = WEAPONS[weapon];
    const diffMult = this.getBotDifficultyMult();
    const baseSpread = weapon === 'awp' ? 0.036 : weapon === 'm870' ? 0.05 : 0.048 + Math.random() * 0.03;
    const now = Date.now();

    return {
      id,
      clientId: '',
      name,
      isBot: true,
      team,
      heroId,
      pendingHeroId: heroId,
      alive: true,
      hp: FFA_CONFIG.MAX_HP,
      armor: this.getBaseMaxArmor(heroId),
      kills: 0,
      deaths: 0,
      pingMs: 0,
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      vy: 0,
      yaw: spawn.yaw,
      pitch: 0,
      crouching: false,
      sprinting: false,
      sliding: false,
      hovering: false,
      primaryWeapon: weapon,
      pendingPrimaryWeapon: weapon,
      slot: 'primary',
      primaryAmmo: wDef.magSize,
      primaryReserve: wDef.reserveAmmo,
      pistolAmmo: WEAPONS.p250.magSize,
      pistolReserve: WEAPONS.p250.reserveAmmo,
      reloadingUntil: 0,
      reloadingWeapon: null,
      lastFireMs: 0,
      lastMeleeMs: 0,
      respawnAt: 0,
      ackSeq: 0,
      lastInputMs: now,
      lastPingMs: now,

      qCharges: HEROES[heroId].skills.q.maxCharges,
      qRechargeAt: 0,
      eReadyAt: 0,
      fReadyAt: 0,
      ultCharge: 0,
      damageUltPool: 0,
      lastPassiveUltMs: now,

      silencedUntil: 0,
      slowedUntil: 0,
      flashedUntil: 0,
      adrenalineUntil: 0,
      overdriveUntil: 0,
      cloakUntil: 0,
      phantomHuntUntil: 0,
      revealedBy: new Map(),
      analyzedBy: new Map(),
      railgunShots: 0,
      railgunRefundCount: 0,
      nanoRepairAt: 0,
      absorbGained: 0,
      shadowStepAt: 0,
      shadowStepTarget: null,
      shadowAnchorPos: null,
      shadowAnchorUntil: 0,
      grappleTarget: null,
      grappleUntil: 0,
      lastDashAt: 0,
      lastLeapAt: 0,
      hoverUntil: 0,
      airborneSinceMs: 0,
      bloodlustUntil: 0,
      activeFlashId: null,
      overdriveStartMs: 0,
      reactiveShieldUntil: 0,
      reactiveShieldCdUntil: 0,
      sparkFocusedTargetId: null,
      sparkFocusedUntil: 0,
      clownFiestaUntil: 0,
      clownPanicReadyAt: 0,
      spawnProtectedUntil: now + FFA_CONFIG.SPAWN_PROTECTION_MS,
      posHistory: [{ time: now, x: spawn.x, y: spawn.y, z: spawn.z, yaw: spawn.yaw, crouching: false }],
      killStreak: 0,
      multiKillCount: 0,
      lastKillMs: 0,
      lastChatMs: 0,

      botState: 'PATROL',
      botPath: [],
      botPathIdx: 0,
      botTargetId: null,
      botReactionUntil: 0,
      botBurstLeft: 4,
      botBurstPauseUntil: 0,
      botStrafeDir: Math.random() < 0.5 ? -1 : 1,
      botStrafeSwitchAt: now + 1000,
      botCoverUntil: 0,
      botScanAt: now + Math.random() * 260,
      botStuckAt: now + 1200,
      botLastCheckX: spawn.x,
      botLastCheckZ: spawn.z,
      botSpread: baseSpread * diffMult.spread,
      botNextSkillAt: now + 3500 + Math.random() * 5000,
      botThreatSentryId: null
    };
  }

  private createPracticeDummies(): void {
    const lanes = [
      { label: 'STATIC_CLOSE', hero: 'vanguard' as HeroId, x: -4.2, y: 0.08, z: 7.2, strafeAmp: 0, strafeSpeed: 0, phase: 0 },
      { label: 'STATIC_MID', hero: 'aegis' as HeroId, x: 4.5, y: 0.08, z: 4.2, strafeAmp: 0, strafeSpeed: 0, phase: 0 },
      { label: 'STATIC_HIGH', hero: 'pulse' as HeroId, x: 0.0, y: 3.24, z: 0.0, strafeAmp: 0, strafeSpeed: 0, phase: 0 },
      { label: 'STRAFE_NEAR', hero: 'spectre' as HeroId, x: 0.0, y: 0.08, z: 6.2, strafeAmp: 3.2, strafeSpeed: 1.9, phase: 0.4 },
      { label: 'STRAFE_MID', hero: 'spark' as HeroId, x: 0.0, y: 0.08, z: -4.5, strafeAmp: 4.8, strafeSpeed: 2.3, phase: 1.7 },
      { label: 'STRAFE_BRIDGE', hero: 'clown' as HeroId, x: 0.0, y: 3.24, z: 0.0, strafeAmp: 5.5, strafeSpeed: 1.5, phase: 3.1 }
    ];
    const now = Date.now();
    for (let i = 0; i < lanes.length; i++) {
      const l = lanes[i];
      const id = `dummy_${i + 1}`;
      const bot = this.createBotCombatant();
      bot.id = id;
      bot.name = l.label;
      bot.heroId = l.hero;
      bot.pendingHeroId = l.hero;
      bot.team = 'red';
      bot.x = l.x;
      bot.y = l.y;
      bot.z = l.z;
      bot.yaw = Math.PI;
      bot.spawnProtectedUntil = 0;
      bot.posHistory = [{ time: now, x: l.x, y: l.y, z: l.z, yaw: Math.PI, crouching: false }];
      bot.practiceLane = {
        baseX: l.x,
        baseY: l.y,
        baseZ: l.z,
        yaw: Math.PI,
        strafeAmp: l.strafeAmp,
        strafeSpeed: l.strafeSpeed,
        phase: l.phase
      };
      this.combatants.set(id, bot);
    }
  }

  private syncBotBackfill(): void {
    const humans = this.getHumanCount();
    if (humans === 0) return;

    const bots = [...this.combatants.values()].filter((c) => c.isBot);

    if (this.settings.mode === 'practice') {
      if (bots.length === 0) {
        this.createPracticeDummies();
      }
      return;
    }

    const desiredBots = this.settings.botsEnabled
      ? Math.max(0, FFA_CONFIG.BOT_BACKFILL_TARGET - humans)
      : 0;

    if (bots.length < desiredBots) {
      for (let i = 0; i < desiredBots - bots.length; i++) {
        const bot = this.createBotCombatant();
        this.combatants.set(bot.id, bot);
      }
    } else if (bots.length > desiredBots) {
      bots.sort((a, b) => Number(a.alive) - Number(b.alive) || a.kills - b.kills);
      for (let i = 0; i < bots.length - desiredBots; i++) {
        this.combatants.delete(bots[i].id);
      }
    }
  }

  private selectSafeFFASpawn(excludeId?: string, team: TeamId = 'none'): { x: number; y: number; z: number; yaw: number } {
    const others = [...this.combatants.values()].filter((c) => c.alive && c.id !== excludeId);
    let best = FFA_SPAWN_POINTS[0];
    let bestScore = -Infinity;

    for (const sp of FFA_SPAWN_POINTS) {
      let minEnemyDist = 120;
      let visibleEnemies = 0;
      let overlapPenalty = 0;
      const spEye: Vec3Tuple = [sp.x, sp.y + 1.55, sp.z];

      for (const o of others) {
        const d = Math.hypot(o.x - sp.x, o.y - sp.y, o.z - sp.z);
        if (d < 3.0) overlapPenalty += 80;
        const isFriendly = this.settings.mode === 'tdm' && team !== 'none' && o.team === team;
        if (!isFriendly) {
          if (d < minEnemyDist) minEnemyDist = d;
          if (d < 48 && hasArenaLineOfSight(spEye, [o.x, o.y + 1.55, o.z])) {
            visibleEnemies++;
          }
        }
      }

      // TDM team-side preference: Blue spawns prefer South (+Z), Red spawns prefer North (-Z)
      let teamSideBonus = 0;
      if (this.settings.mode === 'tdm') {
        if (team === 'blue' && sp.z > 8) teamSideBonus = 24;
        else if (team === 'red' && sp.z < -8) teamSideBonus = 24;
      }

      const score = minEnemyDist * 1.8 - visibleEnemies * 120 - overlapPenalty + teamSideBonus + Math.random() * 5;
      if (score > bestScore) {
        bestScore = score;
        best = sp;
      }
    }
    return { x: best.x, y: best.y, z: best.z, yaw: best.yaw };
  }

  private equipPrimaryFresh(c: ServerCombatant, weapon: PrimaryWeaponId): void {
    c.primaryWeapon = weapon;
    c.pendingPrimaryWeapon = weapon;
    const def = WEAPONS[weapon];
    c.primaryAmmo = def.magSize;
    c.primaryReserve = def.reserveAmmo;
    c.reloadingUntil = 0;
    c.reloadingWeapon = null;
  }

  private getEquippedWeaponId(c: ServerCombatant): WeaponId {
    if (c.railgunShots > 0) return 'railgun';
    if (c.slot === 'pistol') return 'p250';
    if (c.slot === 'knife') return 'knife';
    return c.primaryWeapon;
  }

  private addUltCharge(c: ServerCombatant, amount: number): void {
    // Do not accumulate ultimate while an active Ultimate is currently running
    const now = Date.now();
    if (c.overdriveUntil > now || c.phantomHuntUntil > now || c.railgunShots > 0 || c.clownFiestaUntil > now) return;
    c.ultCharge = Math.min(100, c.ultCharge + amount);
  }

  private getBaseMaxArmor(heroId: HeroId): number {
    return heroId === 'aegis' ? 75 : FFA_CONFIG.MAX_ARMOR;
  }

  private isInsideOwnDome(c: ServerCombatant): boolean {
    for (const d of this.deployables) {
      if (d.kind === 'dome' && this.isDeployableFriendly(d, c)) {
        const dist = Math.hypot(c.x - d.x, c.y - d.y, c.z - d.z);
        if (dist <= d.radius) return true;
      }
    }
    return false;
  }

  private isInsideEnemyDome(c: ServerCombatant): boolean {
    for (const d of this.deployables) {
      if (d.kind === 'dome' && !this.isDeployableFriendly(d, c)) {
        const dist = Math.hypot(c.x - d.x, c.y - d.y, c.z - d.z);
        if (dist <= d.radius) return true;
      }
    }
    return false;
  }

  private isInsideEnemyGas(c: ServerCombatant): boolean {
    for (const d of this.deployables) {
      if (d.kind === 'gas_cloud' && !this.isDeployableFriendly(d, c)) {
        if (Math.abs(c.y - d.y) <= 3.0 && Math.hypot(c.x - d.x, c.z - d.z) <= d.radius) {
          return true;
        }
      }
    }
    return false;
  }

  private isInsideOwnSmoke(c: ServerCombatant): boolean {
    if (c.heroId !== 'spectre') return false;
    for (const d of this.deployables) {
      if (d.kind === 'smoke' && d.ownerId === c.id) {
        const dist = Math.hypot(c.x - d.x, c.y - d.y, c.z - d.z);
        if (dist <= d.radius) return true;
      }
    }
    return false;
  }

  private isNearOwnSentry(c: ServerCombatant): boolean {
    if (c.heroId !== 'spark') return false;
    for (const d of this.deployables) {
      if (d.kind === 'sentry' && d.ownerId === c.id && d.hp > 0) {
        const dist = Math.hypot(c.x - d.x, c.y - d.y, c.z - d.z);
        if (dist <= 8.0) return true;
      }
    }
    return false;
  }

  private isInsideAnySmoke(c: ServerCombatant): boolean {
    for (const d of this.deployables) {
      if (d.kind === 'smoke') {
        const dist = Math.hypot(c.x - d.x, c.y - d.y, c.z - d.z);
        if (dist <= d.radius) return true;
      }
    }
    return false;
  }

  private isLineBlockedBySmoke(a: Vec3Tuple, b: Vec3Tuple): boolean {
    for (const d of this.deployables) {
      if (d.kind === 'smoke') {
        if (segmentIntersectsSphere(a, b, d.x, d.y + 1.5, d.z, d.radius * 0.92)) {
          return true;
        }
      }
    }
    return false;
  }

  private isLineBlockedByEnemyBarricade(a: Vec3Tuple, b: Vec3Tuple, owner: ServerCombatant): boolean {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.1) return false;
    const dir: Vec3Tuple = [dx / dist, dy / dist, dz / dist];
    for (const d of this.deployables) {
      if (d.kind !== 'barricade' || this.isDeployableFriendly(d, owner)) continue;
      if (rayIntersectCustomBox(a, dir, dist, d.x, d.y + 1.15, d.z, 3.3, 2.3, 0.35, d.yaw)) {
        return true;
      }
    }
    return false;
  }

  private revealTargetFor(
    victim: ServerCombatant,
    viewerOwnerId: string,
    viewerTeam: TeamId,
    expiresAt: number
  ): void {
    const key =
      this.settings.mode === 'tdm' && viewerTeam !== 'none' ? `team:${viewerTeam}` : `id:${viewerOwnerId}`;
    const prev = victim.revealedBy.get(key) ?? 0;
    if (expiresAt > prev) {
      victim.revealedBy.set(key, expiresAt);
    }
  }

  private isRevealedTo(target: ServerCombatant, viewer: ServerCombatant | undefined, now: number): boolean {
    if (!viewer || target.revealedBy.size === 0) return false;
    const idExp = target.revealedBy.get(`id:${viewer.id}`) ?? 0;
    if (idExp > now) return true;
    if (this.settings.mode === 'tdm' && viewer.team !== 'none') {
      const teamExp = target.revealedBy.get(`team:${viewer.team}`) ?? 0;
      if (teamExp > now) return true;
    }
    return false;
  }

  private markAnalyzedFor(
    victim: ServerCombatant,
    viewerOwnerId: string,
    viewerTeam: TeamId,
    expiresAt: number
  ): void {
    const key =
      this.settings.mode === 'tdm' && viewerTeam !== 'none' ? `team:${viewerTeam}` : `id:${viewerOwnerId}`;
    const prev = victim.analyzedBy.get(key) ?? 0;
    if (expiresAt > prev) {
      victim.analyzedBy.set(key, expiresAt);
    }
  }

  private isAnalyzedBy(target: ServerCombatant, viewer: ServerCombatant | undefined, now: number): boolean {
    if (!viewer || target.analyzedBy.size === 0) return false;
    const idExp = target.analyzedBy.get(`id:${viewer.id}`) ?? 0;
    if (idExp > now) return true;
    if (this.settings.mode === 'tdm' && viewer.team !== 'none') {
      const teamExp = target.analyzedBy.get(`team:${viewer.team}`) ?? 0;
      if (teamExp > now) return true;
    }
    return false;
  }

  private isAnalyzedByAnyone(target: ServerCombatant, now: number): boolean {
    for (const exp of target.analyzedBy.values()) {
      if (exp > now) return true;
    }
    return false;
  }

  private getReloadSpeedBonus(c: ServerCombatant, now: number): number {
    let mult = 1.0;
    if (c.adrenalineUntil > now) mult *= 1.4;
    if (this.isNearOwnSentry(c)) mult *= 1.2;
    return mult;
  }

  private getOverdriveFireRateMult(weaponId: WeaponId): number {
    return weaponId === 'awp' || weaponId === 'm870' ? 1.15 : 1.35;
  }

  private buildLocalSkillState(c: ServerCombatant, now: number): LocalSkillState {
    const qCd = c.qCharges > 0 ? 0 : Math.max(0, (c.qRechargeAt - now) / 1000);

    // Recast windows for Q / E / F
    let qRecastMs = 0;
    let eRecastMs = 0;
    const fRecastMs = c.heroId === 'spectre' && c.shadowAnchorPos ? Math.max(0, c.shadowAnchorUntil - now) : 0;

    if (c.heroId === 'aegis') {
      const bar = this.deployables.find((d) => d.kind === 'barricade' && d.ownerId === c.id && d.hp > 0);
      if (bar) qRecastMs = Math.max(0, bar.expiresAt - now);
    } else if (c.heroId === 'spark') {
      const sen = this.deployables.find(
        (d) => d.kind === 'sentry' && d.ownerId === c.id && d.hp > 0 && !d.overclocked
      );
      if (sen) qRecastMs = Math.max(0, sen.expiresAt - now);
    } else if (c.heroId === 'vanguard' && c.activeFlashId !== null) {
      const fl = this.deployables.find((d) => d.kind === 'flash_proj' && d.id === c.activeFlashId);
      if (fl) eRecastMs = Math.max(0, fl.expiresAt - now);
    } else if (c.heroId === 'clown') {
      const jb = this.deployables.find((d) => d.kind === 'jackbox' && d.ownerId === c.id && d.hp > 0);
      if (jb) qRecastMs = Math.max(0, jb.expiresAt - now);
    }

    return {
      qCd: Math.round(qCd * 10) / 10,
      qCharges: c.qCharges,
      eCd: Math.round(Math.max(0, (c.eReadyAt - now) / 1000) * 10) / 10,
      fCd: Math.round(Math.max(0, (c.fReadyAt - now) / 1000) * 10) / 10,
      ultCharge: Math.floor(c.ultCharge),
      silencedMs: Math.max(0, c.silencedUntil - now),
      slowedMs: Math.max(0, c.slowedUntil - now),
      adrenalineMs: Math.max(0, c.adrenalineUntil - now),
      overdriveMs: Math.max(0, c.overdriveUntil - now),
      cloakMs: Math.max(0, c.cloakUntil - now),
      phantomHuntMs: Math.max(0, c.phantomHuntUntil - now),
      railgunShots: c.railgunShots,
      inDome: this.isInsideOwnDome(c),
      inEnemyDome: this.isInsideEnemyDome(c),
      spawnProtectedMs: Math.max(0, c.spawnProtectedUntil - now),
      qRecastMs,
      eRecastMs,
      fRecastMs,
      hoverMs: c.heroId === 'pulse' ? Math.max(0, c.hoverUntil - now) : 0,
      absorbMs: c.heroId === 'aegis' ? Math.max(0, c.nanoRepairAt - now) : 0,
      nearSentry: this.isNearOwnSentry(c),
      bloodlustMs: Math.max(0, c.bloodlustUntil - now),
      reactiveShieldMs: Math.max(0, c.reactiveShieldUntil - now),
      clownFiestaMs: Math.max(0, c.clownFiestaUntil - now),
      inGas: this.isInsideEnemyGas(c)
    };
  }

  private handlePlayerInput(
    player: ServerCombatant,
    msg: Extract<ClientMessage, { type: 'input' }>,
    now: number
  ): void {
    player.ackSeq = msg.seq;
    if (!player.alive || this.matchPhase !== 'playing') return;

    const dtSec = Math.max(0.016, Math.min(0.4, (now - player.lastInputMs) / 1000));
    player.lastInputMs = now;

    const clampedX = Math.max(-ARENA_BOUNDS.halfX + 0.4, Math.min(ARENA_BOUNDS.halfX - 0.4, msg.x));
    const clampedZ = Math.max(-ARENA_BOUNDS.halfZ + 0.4, Math.min(ARENA_BOUNDS.halfZ - 0.4, msg.z));
    const clampedY = Math.max(0, Math.min(11.5, msg.y));

    // Authorize arena Jump Pad launches so server anti-fly/speed validation permits the full vertical arc!
    if (Math.min(player.y, clampedY) < 1.35) {
      for (const pad of ARENA_JUMP_PADS) {
        if (Math.hypot(clampedX - pad.x, clampedZ - pad.z) <= pad.radius + 0.65) {
          player.lastLeapAt = now;
          break;
        }
      }
    }

    // Context-aware movement budget (scales up only during Dash / Grapple / Thruster Leap / Slide)
    const hasBurstMove =
      now - player.lastDashAt < 850 ||
      now - player.lastLeapAt < 1300 ||
      player.grappleUntil > now - 400;
    const maxSpeed = hasBurstMove ? 28.0 : msg.sliding ? 17.5 : 13.5;
    const maxAllowedMove = maxSpeed * dtSec + (hasBurstMove ? 2.2 : 1.05);
    const dx = clampedX - player.x;
    const dz = clampedZ - player.z;
    const horizDist = Math.hypot(dx, dz);

    if (horizDist <= maxAllowedMove) {
      player.x = clampedX;
      player.z = clampedZ;
    } else if (horizDist > 0.001) {
      const scale = maxAllowedMove / horizDist;
      player.x += dx * scale;
      player.z += dz * scale;
    }

    // Server-side solid arena horizontal collision with margin slightly smaller than Client Octree PLAYER_RADIUS
    // so brushing container corners, angled crates, or ramp lips never bounces legitimate players back
    const colFeetY = Math.max(player.y, Math.min(clampedY, player.y + 1.2));
    const safePos = resolveBotHorizontalCollision(
      player.x,
      colFeetY,
      player.z,
      FFA_CONFIG.PLAYER_RADIUS * 0.85
    );
    player.x = safePos.x;
    player.z = safePos.z;

    // Server-side floor & anti-fly validation (supports Pulse Mid-Air Hover, Thruster Leap, Grapple & Jump Pads)
    const supportY = getSupportFloorY(player.x, player.z, clampedY);
    const hasHover = player.heroId === 'pulse' && player.hoverUntil > now - 400;
    const hasAerialSkill = now - player.lastLeapAt < 2600 || player.grappleUntil > now - 700 || hasHover;
    const maxAllowedY = supportY + (hasAerialSkill ? 8.5 : 4.2);
    let nextY = Math.min(clampedY, maxAllowedY);
    if (nextY > supportY + 0.55) {
      if (player.airborneSinceMs === 0) {
        player.airborneSinceMs = now;
      } else {
        const maxAirMs = hasHover ? 3600 : hasAerialSkill ? 2800 : 1850;
        if (now - player.airborneSinceMs > maxAirMs) {
          nextY = Math.max(supportY, player.y - 16.0 * dtSec);
        }
      }
    } else {
      player.airborneSinceMs = 0;
    }
    player.y = Math.max(0, nextY);
    player.yaw = Number.isFinite(msg.yaw) ? msg.yaw : player.yaw;
    player.pitch = Number.isFinite(msg.pitch)
      ? Math.max(-1.55, Math.min(1.55, msg.pitch))
      : player.pitch;
    player.crouching = Boolean(msg.crouching);
    player.sprinting = Boolean(msg.sprinting);
    player.sliding = Boolean(msg.sliding);
    player.hovering = Boolean(msg.hovering) && player.heroId === 'pulse' && player.hoverUntil > now;

    if (
      player.railgunShots === 0 &&
      (msg.slot === 'primary' || msg.slot === 'pistol' || msg.slot === 'knife')
    ) {
      if (player.slot !== msg.slot) {
        player.slot = msg.slot;
        player.reloadingUntil = 0;
        player.reloadingWeapon = null;
      }
    }
  }

  private handleReloadRequest(
    ws: WebSocket,
    player: ServerCombatant,
    weaponId: WeaponId,
    now: number
  ): void {
    if (!player.alive || this.matchPhase !== 'playing') return;
    if (player.reloadingUntil > now) return;

    const equipped = this.getEquippedWeaponId(player);
    if (equipped !== weaponId || weaponId === 'knife' || weaponId === 'railgun') return;

    const def = WEAPONS[weaponId];
    const isPrimary = weaponId === player.primaryWeapon;
    const curAmmo = isPrimary ? player.primaryAmmo : player.pistolAmmo;
    const curReserve = isPrimary ? player.primaryReserve : player.pistolReserve;
    if (curAmmo >= def.magSize || curReserve <= 0) return;

    // Vanguard Adrenaline (+40%) & Spark Field Engineer near Sentry (+20%) reload speed
    const speedBonus = this.getReloadSpeedBonus(player, now);
    const stepMs = def.shellReloadMs ?? def.reloadMs;
    player.reloadingUntil = now + Math.round(stepMs / speedBonus);
    player.reloadingWeapon = weaponId;
    this.sendAmmoSync(ws, player);
  }

  private handlePlayerShoot(
    ws: WebSocket,
    player: ServerCombatant,
    msg: Extract<ClientMessage, { type: 'shoot' }>,
    now: number
  ): void {
    if (!player.alive || this.matchPhase !== 'playing') return;

    const equipped = this.getEquippedWeaponId(player);
    if (msg.weaponId !== equipped || equipped === 'knife') return;
    const def = WEAPONS[equipped];

    if (player.reloadingUntil > now) {
      // M870 shell-by-shell reload can be cancelled immediately to shoot if >= 1 shell is loaded!
      if (def.shellReloadMs && equipped === player.primaryWeapon && player.primaryAmmo > 0) {
        player.reloadingUntil = 0;
        player.reloadingWeapon = null;
      } else {
        return;
      }
    }
    // Vanguard Bullet Overdrive (+35% / +15% & infinite mag) or MING THE CLOWN Fiesta (+25% / +12%)
    const overdriveActive = player.overdriveUntil > now;
    const fiestaActive = player.clownFiestaUntil > now;
    const fireRateMult = overdriveActive
      ? this.getOverdriveFireRateMult(equipped)
      : fiestaActive
        ? equipped === 'awp' || equipped === 'm870'
          ? 1.12
          : 1.25
        : 1.0;
    const fireInterval = def.fireIntervalMs / fireRateMult;
    if (now - player.lastFireMs < fireInterval * 0.8) return;

    if (equipped === 'railgun') {
      if (player.railgunShots <= 0) return;
      player.railgunShots--;
    } else if (!overdriveActive) {
      const isPrimary = equipped === player.primaryWeapon;
      if (isPrimary) {
        if (player.primaryAmmo <= 0) {
          this.sendAmmoSync(ws, player);
          return;
        }
        player.primaryAmmo--;
      } else {
        if (player.pistolAmmo <= 0) {
          this.sendAmmoSync(ws, player);
          return;
        }
        player.pistolAmmo--;
      }
    }

    // Firing breaks Spectre's Phase Cloak immediately with visible reappear burst!
    if (player.cloakUntil > now) {
      player.cloakUntil = 0;
      this.broadcast({
        type: 'skill_fx',
        casterId: player.id,
        heroId: player.heroId,
        slot: 'q',
        kind: 'cloak_break',
        pos: [player.x, player.y + 1.0, player.z]
      });
    }

    player.lastFireMs = now;
    player.spawnProtectedUntil = 0;

    const eyeY = player.y + (player.crouching ? FFA_CONFIG.CROUCH_EYE : FFA_CONFIG.STAND_EYE);
    const serverEye: Vec3Tuple = [player.x, eyeY, player.z];
    const originDist = Math.hypot(
      msg.origin[0] - serverEye[0],
      msg.origin[1] - serverEye[1],
      msg.origin[2] - serverEye[2]
    );
    const validatedOrigin: Vec3Tuple = originDist <= 1.9 ? msg.origin : serverEye;

    const dirs: Vec3Tuple[] = [];
    if (def.pellets > 1 && Array.isArray(msg.pellets) && msg.pellets.length > 0) {
      const count = Math.min(def.pellets, msg.pellets.length);
      for (let i = 0; i < count; i++) {
        const n = normalizeVec3(msg.pellets[i]);
        if (n) dirs.push(n);
      }
    } else {
      const n = normalizeVec3(msg.dir);
      if (n) dirs.push(n);
    }
    if (dirs.length === 0) return;

    this.processAuthoritativeShot(player, equipped, validatedOrigin, dirs, now);
    this.sendAmmoSync(ws, player);
  }

  private handlePlayerMelee(
    player: ServerCombatant,
    msg: Extract<ClientMessage, { type: 'melee' }>,
    now: number
  ): void {
    if (!player.alive || this.matchPhase !== 'playing') return;
    const cooldown = msg.heavy ? 540 : WEAPONS.knife.fireIntervalMs * 0.85;
    if (now - player.lastMeleeMs < cooldown) return;
    player.lastMeleeMs = now;
    player.spawnProtectedUntil = 0;
    player.reloadingUntil = 0;
    player.reloadingWeapon = null;

    if (player.cloakUntil > now) {
      player.cloakUntil = 0;
      this.broadcast({
        type: 'skill_fx',
        casterId: player.id,
        heroId: player.heroId,
        slot: 'q',
        kind: 'cloak_break',
        pos: [player.x, player.y + 1.0, player.z]
      });
    }

    const dir = normalizeVec3(msg.dir);
    if (!dir) return;

    const eyeY = player.y + (player.crouching ? FFA_CONFIG.CROUCH_EYE : FFA_CONFIG.STAND_EYE);
    const origin: Vec3Tuple = [player.x, eyeY, player.z];
    const range = WEAPONS.knife.range;

    const wallHit = rayIntersectArena(origin, dir, range);
    const maxDist = wallHit ? wallHit.dist : range;
    const rewindMs = player.isBot
      ? 0
      : Math.max(0, Math.min(FFA_CONFIG.LAG_COMP_MAX_MS, player.pingMs * 0.5 + FFA_CONFIG.INTERPOLATION_DELAY_MS));
    const hit = rayIntersectPlayers(origin, dir, maxDist, this.buildTargetQueries(player.id, now - rewindMs, player.team));

    if (hit) {
      const dmg = msg.heavy ? 115 : hit.zone === 'head' ? 120 : WEAPONS.knife.damage;
      this.applyCombatDamage(player, hit.targetId, dmg, hit.zone, WEAPONS.knife.shortTag, origin, now);
      this.broadcast({
        type: 'shot_fx',
        shooterId: player.id,
        weaponId: 'knife',
        muzzle: origin,
        impacts: [{ point: hit.point, normal: [-dir[0], -dir[1], -dir[2]], flesh: true }]
      });
    }
  }

  // ===========================================================================
  // AUTHORITATIVE 5-HERO x 4-SKILL ENGINE (Q / E / F / X)
  // ===========================================================================
  private handleCastSkill(
    c: ServerCombatant,
    slot: SkillSlot,
    rawOrigin: Vec3Tuple,
    rawDir: Vec3Tuple,
    rawMoveDir: Vec3Tuple | undefined,
    now: number
  ): void {
    if (!c.alive || this.matchPhase !== 'playing') return;
    if (c.silencedUntil > now) return; // Silenced by Pulse EMP!

    const hero = HEROES[c.heroId];
    const skillMeta = hero.skills[slot];
    const ws = !c.isBot ? this.sockets.get(c.id) : undefined;

    // ===== RECAST CHECKS (Run BEFORE cooldown gates so players can press the same key again!) =====
    if (c.heroId === 'vanguard' && slot === 'e' && c.activeFlashId !== null) {
      const fIdx = this.deployables.findIndex(
        (d) => d.kind === 'flash_proj' && d.id === c.activeFlashId && d.ownerId === c.id
      );
      if (fIdx >= 0) {
        const flashProj = this.deployables[fIdx];
        this.deployables.splice(fIdx, 1);
        c.activeFlashId = null;
        this.detonateFlashbang(flashProj, now, true);
        return;
      }
      c.activeFlashId = null;
    }

    if (c.heroId === 'aegis' && slot === 'q') {
      const bIdx = this.deployables.findIndex(
        (d) => d.kind === 'barricade' && d.ownerId === c.id && d.hp > 0
      );
      if (bIdx >= 0) {
        const bar = this.deployables[bIdx];
        this.deployables.splice(bIdx, 1);
        const fx = -Math.sin(bar.yaw);
        const fz = -Math.cos(bar.yaw);
        const blastCenter: Vec3Tuple = [bar.x, bar.y + 1.1, bar.z];
        const blastTip: Vec3Tuple = [bar.x + fx * 5.5, bar.y + 1.1, bar.z + fz * 5.5];
        const blastDmg = 25 + Math.round((Math.max(0, bar.hp) / Math.max(1, bar.maxHp)) * 35);
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: 'aegis',
          slot: 'q',
          kind: 'barricade_blast',
          pos: blastCenter,
          targetPos: blastTip,
          radius: 5.5
        });
        for (const other of this.combatants.values()) {
          if (!other.alive || other.id === c.id || this.isAlly(c, other) || now < other.spawnProtectedUntil) continue;
          const dx = other.x - bar.x;
          const dy = other.y + 1.0 - (bar.y + 1.1);
          const dz = other.z - bar.z;
          const dist = Math.hypot(dx, dy, dz);
          if (dist > 5.5) continue;
          const hDist = Math.hypot(dx, dz) || 1;
          const dot = (dx * fx + dz * fz) / hDist;
          if (dot < 0.15 && dist > 2.0) continue;
          if (!hasArenaLineOfSight(blastCenter, [other.x, other.y + 1.0, other.z])) continue;
          const pushVec: Vec3Tuple = [(fx * 0.65 + (dx / hDist) * 0.35) * 16.5, 6.2, (fz * 0.65 + (dz / hDist) * 0.35) * 16.5];
          if (!other.isBot) {
            const ows = this.sockets.get(other.id);
            if (ows) this.sendTo(ows, { type: 'status_effect', kind: 'knockback', vec: pushVec });
          } else {
            const p = resolveBotHorizontalCollision(other.x + fx * 3.4, other.y, other.z + fz * 3.4);
            other.x = p.x;
            other.z = p.z;
          }
          this.applyCombatDamage(c, other.id, blastDmg, 'torso', 'SHIELD BLAST', blastCenter, now);
        }
        return;
      }
    }

    if (c.heroId === 'spectre' && slot === 'f' && c.shadowAnchorPos && now < c.shadowAnchorUntil && c.shadowStepAt === 0) {
      const anchor = c.shadowAnchorPos;
      const fromPos: Vec3Tuple = [c.x, c.y + 1.0, c.z];
      c.shadowAnchorPos = null;
      c.shadowAnchorUntil = 0;
      c.x = anchor[0];
      c.y = anchor[1];
      c.z = anchor[2];
      c.airborneSinceMs = 0;
      if (ws) {
        this.sendTo(ws, { type: 'status_effect', kind: 'teleport', vec: anchor });
      }
      this.broadcast({
        type: 'skill_fx',
        casterId: c.id,
        heroId: 'spectre',
        slot: 'f',
        kind: 'shadow_return',
        pos: fromPos,
        targetPos: anchor
      });
      return;
    }

    if (c.heroId === 'spark' && slot === 'q') {
      const sen = this.deployables.find(
        (d) => d.kind === 'sentry' && d.ownerId === c.id && d.hp > 0 && !d.overclocked
      );
      if (sen) {
        sen.overclocked = true;
        sen.expiresAt = now + 2500;
        sen.nextActionAt = Math.min(sen.nextActionAt, now + 90);
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: 'spark',
          slot: 'q',
          kind: 'sentry_overclock',
          pos: [sen.x, sen.y + 0.85, sen.z]
        });
        return;
      }
    }

    if (c.heroId === 'clown' && slot === 'q') {
      const jIdx = this.deployables.findIndex(
        (d) => d.kind === 'jackbox' && d.ownerId === c.id && d.hp > 0
      );
      if (jIdx >= 0) {
        const jb = this.deployables[jIdx];
        this.deployables.splice(jIdx, 1);
        this.detonateJackbox(jb, c, now);
        return;
      }
    }

    // Validate Cooldown or Ultimate Charge
    if (slot === 'q') {
      if (c.qCharges <= 0) return;
    } else if (slot === 'e') {
      if (now < c.eReadyAt) return;
    } else if (slot === 'f') {
      if (now < c.fReadyAt) return;
    } else if (slot === 'x') {
      if (c.ultCharge < 100) return;
    }

    const dir = normalizeVec3(rawDir) ?? [-Math.sin(c.yaw), 0, -Math.cos(c.yaw)];
    const eyeY = c.y + (c.crouching ? FFA_CONFIG.CROUCH_EYE : FFA_CONFIG.STAND_EYE);
    const origin: Vec3Tuple = [
      Number.isFinite(rawOrigin[0]) ? c.x : c.x,
      eyeY,
      Number.isFinite(rawOrigin[2]) ? c.z : c.z
    ];

    const consumeCooldown = (overrideCdSec?: number) => {
      c.spawnProtectedUntil = 0;
      const cdMs = (overrideCdSec ?? skillMeta.cooldownSec) * 1000;
      if (slot === 'q') {
        if (c.qCharges === skillMeta.maxCharges) {
          c.qRechargeAt = now + cdMs;
        }
        c.qCharges = Math.max(0, c.qCharges - 1);
      } else if (slot === 'e') {
        c.eReadyAt = now + cdMs;
      } else if (slot === 'f') {
        c.fReadyAt = now + cdMs;
      } else if (slot === 'x') {
        c.ultCharge = 0;
      }
    };

    // --- 1. VANGUARD ---
    if (c.heroId === 'vanguard') {
      if (slot === 'q') {
        // Tactical Dash (8m burst in move direction, 2 charges + 25 dmg & knockback grazing enemies within 1.9m!)
        consumeCooldown();
        c.lastDashAt = now;
        let dashDir: Vec3Tuple = [-Math.sin(c.yaw), 0, -Math.cos(c.yaw)];
        if (rawMoveDir) {
          const hLen = Math.hypot(rawMoveDir[0], rawMoveDir[2]);
          if (hLen > 0.1) dashDir = [rawMoveDir[0] / hLen, 0, rawMoveDir[2] / hLen];
        }
        const segStart: Vec3Tuple = [c.x, c.y + 1.0, c.z];
        const dashWall = rayIntersectArena(segStart, dashDir, 7.6);
        const dashLen = dashWall ? Math.max(1.0, dashWall.dist - 0.35) : 7.6;
        const segEnd: Vec3Tuple = [c.x + dashDir[0] * dashLen, c.y + 1.0, c.z + dashDir[2] * dashLen];

        for (const other of this.combatants.values()) {
          if (!other.alive || other.id === c.id || this.isAlly(c, other) || now < other.spawnProtectedUntil) continue;
          const otherPt: Vec3Tuple = [other.x, other.y + 1.0, other.z];
          if (pointToSegmentDist(otherPt, segStart, segEnd) <= 1.9 && hasArenaLineOfSight(segStart, otherPt)) {
            const pushVec: Vec3Tuple = [dashDir[0] * 10.5, 4.2, dashDir[2] * 10.5];
            if (!other.isBot) {
              const ows = this.sockets.get(other.id);
              if (ows) this.sendTo(ows, { type: 'status_effect', kind: 'knockback', vec: pushVec });
            } else {
              const p = resolveBotHorizontalCollision(other.x + dashDir[0] * 1.8, other.y, other.z + dashDir[2] * 1.8);
              other.x = p.x;
              other.z = p.z;
            }
            this.applyCombatDamage(c, other.id, 25, 'torso', 'DASH', segStart, now);
          }
        }

        if (ws) {
          this.sendTo(ws, { type: 'status_effect', kind: 'dash_impulse', vec: dashDir, intensity: 24 });
        } else {
          const pushed = resolveBotHorizontalCollision(c.x + dashDir[0] * 5.2, c.y, c.z + dashDir[2] * 5.2);
          c.x = pushed.x;
          c.z = pushed.z;
        }
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'dash',
          pos: [c.x, c.y + 0.9, c.z],
          targetPos: [c.x + dashDir[0] * 6, c.y + 0.9, c.z + dashDir[2] * 6]
        });
      } else if (slot === 'e') {
        // Flashbang grenade (can Recast E in flight for instant Pop-Flash!)
        consumeCooldown();
        c.activeFlashId = this.spawnProjectileDeployable('flash_proj', c, origin, dir, 19, 4.2, 1150, 16, now);
      } else if (slot === 'f') {
        // Adrenaline Surge (+25% speed, +40% reload speed, +20% lifesteal for 5s)
        consumeCooldown();
        c.adrenalineUntil = now + 5000;
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'adrenaline',
          pos: [c.x, c.y + 1.0, c.z]
        });
      } else if (slot === 'x') {
        // Bullet Overdrive (+35% fire rate, infinite mag, kills reset Q & extend duration +2.5s up to 14s)
        consumeCooldown();
        c.overdriveStartMs = now;
        c.overdriveUntil = now + 8000;
        c.qCharges = hero.skills.q.maxCharges;
        c.qRechargeAt = 0;
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'overdrive',
          pos: [c.x, c.y + 1.1, c.z]
        });
      }
      return;
    }

    // --- 2. AEGIS ---
    if (c.heroId === 'aegis') {
      if (slot === 'q') {
        // Energy Barricade (350 HP curved front shield, 10s, owner shoots through)
        consumeCooldown();
        this.removeOwnerDeployablesOfKind(c.id, 'barricade');
        const fx = -Math.sin(c.yaw);
        const fz = -Math.cos(c.yaw);
        const wallHit = rayIntersectArena([c.x, c.y + 1.0, c.z], [fx, 0, fz], 2.5);
        const placeDist = wallHit ? Math.max(0.85, wallHit.dist - 0.55) : 2.5;
        const safeBar = resolveBotHorizontalCollision(
          c.x + fx * placeDist,
          c.y,
          c.z + fz * placeDist,
          0.55
        );
        const bx = safeBar.x;
        const bz = safeBar.z;
        const by = getSupportFloorY(bx, bz, c.y);
        this.deployables.push({
          id: this.nextDeployableId++,
          kind: 'barricade',
          ownerId: c.id,
          team: c.team,
          heroId: 'aegis',
          x: bx,
          y: by,
          z: bz,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: c.yaw,
          hp: 350,
          maxHp: 350,
          radius: 1.8,
          expiresAt: now + 10_000,
          nextActionAt: 0,
          armedAt: now
        });
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'barricade',
          pos: [bx, by + 1.1, bz]
        });
      } else if (slot === 'e') {
        // Kinetic Absorb + Nano-Repair (0.9s channel: absorbs 50% dmg -> +Armor up to +60, ends with +35 HP)
        consumeCooldown();
        c.nanoRepairAt = now + 900;
        c.absorbGained = 0;
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'nano_repair',
          pos: [c.x, c.y + 1.0, c.z]
        });
      } else if (slot === 'f') {
        // Shockwave Slam (5.5m / 28 dmg on ground; Air Meteor Slam 7.5m / 55 dmg if >1.35m above floor!)
        consumeCooldown();
        const floorY = getSupportFloorY(c.x, c.z, c.y);
        const heightAboveFloor = c.y - floorY;
        const isMeteor = heightAboveFloor > 1.35;
        const blastRadius = isMeteor ? 7.5 : 5.5;
        const blastDmg = isMeteor ? 55 : 28;
        const center: Vec3Tuple = isMeteor ? [c.x, floorY + 0.5, c.z] : [c.x, c.y + 0.6, c.z];

        if (isMeteor) {
          c.y = floorY;
          c.airborneSinceMs = 0;
          if (ws) {
            this.sendTo(ws, { type: 'status_effect', kind: 'meteor_drop', vec: [c.x, floorY, c.z] });
          }
        }

        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: isMeteor ? 'meteor_slam' : 'shockwave',
          pos: center,
          radius: blastRadius
        });
        for (const other of this.combatants.values()) {
          if (!other.alive || other.id === c.id || this.isAlly(c, other) || now < other.spawnProtectedUntil) continue;
          const dx = other.x - center[0];
          const dy = other.y - center[1];
          const dz = other.z - center[2];
          const dist = Math.hypot(dx, dy, dz);
          if (dist > blastRadius) continue;
          if (!hasArenaLineOfSight([center[0], center[1] + 0.5, center[2]], [other.x, other.y + 1.0, other.z])) continue;
          other.slowedUntil = Math.max(other.slowedUntil, now + 2500);
          const inv = 1 / Math.max(0.25, dist);
          const pushHoriz = isMeteor ? 16.5 : 14;
          const pushUp = isMeteor ? 9.5 : 6.5;
          const pushVec: Vec3Tuple = [(dx * inv) * pushHoriz, pushUp, (dz * inv) * pushHoriz];
          if (!other.isBot) {
            const ows = this.sockets.get(other.id);
            if (ows) this.sendTo(ows, { type: 'status_effect', kind: 'knockback', vec: pushVec });
          } else {
            const p = resolveBotHorizontalCollision(other.x + (dx * inv) * 3.2, other.y, other.z + (dz * inv) * 3.2);
            other.x = p.x;
            other.z = p.z;
          }
          this.applyCombatDamage(
            c,
            other.id,
            blastDmg,
            'torso',
            isMeteor ? 'METEOR SLAM' : 'SHOCKWAVE',
            center,
            now
          );
        }
      } else if (slot === 'x') {
        // Juggernaut Dome (7m dome for 8s, +100 temporary Armor, 30% DR inside)
        consumeCooldown();
        this.removeOwnerDeployablesOfKind(c.id, 'dome');
        c.armor = Math.min(FFA_CONFIG.MAX_TEMP_ARMOR, c.armor + 100);
        this.deployables.push({
          id: this.nextDeployableId++,
          kind: 'dome',
          ownerId: c.id,
          team: c.team,
          heroId: 'aegis',
          x: c.x,
          y: c.y,
          z: c.z,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: 0,
          hp: 600,
          maxHp: 600,
          radius: 7.0,
          expiresAt: now + 8000,
          nextActionAt: 0,
          armedAt: now
        });
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'dome',
          pos: [c.x, c.y, c.z],
          radius: 7.0
        });
      }
      return;
    }

    // --- 3. SPECTRE (MING GAY KING) ---
    if (c.heroId === 'spectre') {
      if (slot === 'q') {
        // Phase Cloak (5s stealth + silent footsteps) + Shadow Decoy Runner (2.6s, 40 HP, reveals shooter 3.5s!)
        consumeCooldown();
        c.cloakUntil = now + 5000;
        this.removeOwnerDeployablesOfKind(c.id, 'decoy');
        let runDir: Vec3Tuple = [-Math.sin(c.yaw), 0, -Math.cos(c.yaw)];
        if (rawMoveDir) {
          const hLen = Math.hypot(rawMoveDir[0], rawMoveDir[2]);
          if (hLen > 0.1) runDir = [rawMoveDir[0] / hLen, 0, rawMoveDir[2] / hLen];
        }
        const decoyYaw = Math.atan2(-runDir[0], -runDir[2]);
        this.deployables.push({
          id: this.nextDeployableId++,
          kind: 'decoy',
          ownerId: c.id,
          team: c.team,
          heroId: 'spectre',
          x: c.x,
          y: c.y,
          z: c.z,
          vx: runDir[0] * 6.8,
          vy: 0,
          vz: runDir[2] * 6.8,
          yaw: decoyYaw,
          hp: 40,
          maxHp: 40,
          radius: 0.7,
          expiresAt: now + 2600,
          nextActionAt: 0,
          armedAt: now
        });
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'cloak',
          pos: [c.x, c.y + 1.0, c.z]
        });
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'decoy_spawn',
          pos: [c.x, c.y + 0.9, c.z]
        });
      } else if (slot === 'e') {
        // Smoke Veil (5m opaque cloud for 8s hiding from radar)
        consumeCooldown();
        const hit = rayIntersectArena(origin, dir, 18);
        const dist = hit ? Math.max(1.5, hit.dist - 0.8) : 14;
        const sx = origin[0] + dir[0] * dist;
        const sz = origin[2] + dir[2] * dist;
        const clamped = resolveBotHorizontalCollision(sx, c.y, sz, 0.5);
        const sy = getSupportFloorY(clamped.x, clamped.z, Math.max(c.y, origin[1] + dir[1] * dist));
        this.deployables.push({
          id: this.nextDeployableId++,
          kind: 'smoke',
          ownerId: c.id,
          team: c.team,
          heroId: 'spectre',
          x: clamped.x,
          y: sy,
          z: clamped.z,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: 0,
          hp: 100,
          maxHp: 100,
          radius: 5.0,
          expiresAt: now + 8000,
          nextActionAt: 0,
          armedAt: now
        });
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'smoke',
          pos: [clamped.x, sy + 1.2, clamped.z],
          radius: 5.0
        });
      } else if (slot === 'f') {
        // Shadow Step (12m targeted ground teleport, 0.5s cast delay with visible twin portals!)
        consumeCooldown();
        if (c.cloakUntil > now) {
          c.cloakUntil = 0;
          this.broadcast({
            type: 'skill_fx',
            casterId: c.id,
            heroId: c.heroId,
            slot: 'q',
            kind: 'cloak_break',
            pos: [c.x, c.y + 1.0, c.z]
          });
        }
        const hit = rayIntersectArena(origin, dir, 12.5);
        const dist = hit ? Math.max(1.2, hit.dist - 0.75) : 12.0;
        const tx = origin[0] + dir[0] * dist;
        const ty = origin[1] + dir[1] * dist;
        const tz = origin[2] + dir[2] * dist;
        const safe = resolveBotHorizontalCollision(tx, Math.max(0, ty), tz);
        const floorY = getSupportFloorY(safe.x, safe.z, Math.max(c.y, ty) + 0.5);
        c.shadowAnchorPos = [c.x, c.y + 0.08, c.z];
        c.shadowAnchorUntil = now + 4000; // 3.5s Recast Return window after 0.5s cast!
        c.shadowStepTarget = [safe.x, floorY + 0.08, safe.z];
        c.shadowStepAt = now + 500;
        // Spawn glowing violet portal rings at both origin and target for 0.85s
        for (const pPos of [
          [c.x, c.y, c.z] as Vec3Tuple,
          [safe.x, floorY, safe.z] as Vec3Tuple
        ]) {
          this.deployables.push({
            id: this.nextDeployableId++,
            kind: 'portal',
            ownerId: c.id,
            team: c.team,
            heroId: 'spectre',
            x: pPos[0],
            y: pPos[1],
            z: pPos[2],
            vx: 0,
            vy: 0,
            vz: 0,
            yaw: 0,
            hp: 100,
            maxHp: 100,
            radius: 1.1,
            expiresAt: now + 850,
            nextActionAt: 0,
            armedAt: now
          });
        }
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'shadow_step',
          pos: [c.x, c.y + 1.0, c.z],
          targetPos: c.shadowStepTarget
        });
      } else if (slot === 'x') {
        // Phantom Hunt (red glowing wallhack silhouettes + 20% speed for 9s)
        consumeCooldown();
        c.phantomHuntUntil = now + 9000;
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'phantom_hunt',
          pos: [c.x, c.y + 1.1, c.z]
        });
      }
      return;
    }

    // --- 4. PULSE ---
    if (c.heroId === 'pulse') {
      if (slot === 'q') {
        // Sonar Dart (sticky dart pulsing every 1.5s for 6s revealing enemies within 18m)
        consumeCooldown();
        const hit = rayIntersectArena(origin, dir, 48);
        const pt: Vec3Tuple = hit
          ? [hit.point[0] + hit.normal[0] * 0.12, hit.point[1] + hit.normal[1] * 0.12, hit.point[2] + hit.normal[2] * 0.12]
          : [origin[0] + dir[0] * 24, Math.max(0.2, origin[1] + dir[1] * 24), origin[2] + dir[2] * 24];
        this.deployables.push({
          id: this.nextDeployableId++,
          kind: 'sonar',
          ownerId: c.id,
          team: c.team,
          heroId: 'pulse',
          x: pt[0],
          y: pt[1],
          z: pt[2],
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: 0,
          hp: 40,
          maxHp: 40,
          radius: 18.0,
          expiresAt: now + 6200,
          nextActionAt: now, // Pulse immediately
          armedAt: now
        });
      } else if (slot === 'e') {
        // EMP Grenade (6m blast destroying enemy shields/turrets/mines & silencing 4s)
        consumeCooldown();
        this.spawnProjectileDeployable('emp_proj', c, origin, dir, 19.5, 4.0, 1000, 6.0, now);
      } else if (slot === 'f') {
        // Thruster Leap + 2.4s Mid-Air ADS Hover window
        consumeCooldown();
        c.lastLeapAt = now;
        c.hoverUntil = now + 2400;
        const fx = -Math.sin(c.yaw);
        const fz = -Math.cos(c.yaw);
        const leapVec: Vec3Tuple = [fx * 8.5, 13.8, fz * 8.5];
        if (ws) {
          this.sendTo(ws, { type: 'status_effect', kind: 'leap_impulse', vec: leapVec });
        } else {
          c.vy = 12.0;
        }
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'thruster_leap',
          pos: [c.x, c.y + 0.5, c.z]
        });
      } else if (slot === 'x') {
        // Railgun Overcharge (3-shot collateral wall-piercing 150-dmg Railgun; up to +2 refunded shots on Sonar Mark!)
        consumeCooldown();
        c.railgunShots = 3;
        c.railgunRefundCount = 0;
        c.reloadingUntil = 0;
        c.reloadingWeapon = null;
        if (ws) this.sendAmmoSync(ws, c);
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'railgun_equip',
          pos: [c.x, c.y + 1.2, c.z]
        });
      }
      return;
    }

    // --- 5. SPARK ---
    if (c.heroId === 'spark') {
      if (slot === 'q') {
        // Auto-Sentry (120 HP, 15s, auto-targets enemies within 15m for 12 dmg/shot)
        consumeCooldown();
        this.removeOwnerDeployablesOfKind(c.id, 'sentry');
        const fx = -Math.sin(c.yaw);
        const fz = -Math.cos(c.yaw);
        const safe = resolveBotHorizontalCollision(c.x + fx * 2.1, c.y, c.z + fz * 2.1, 0.5);
        const floorY = getSupportFloorY(safe.x, safe.z, c.y);
        this.deployables.push({
          id: this.nextDeployableId++,
          kind: 'sentry',
          ownerId: c.id,
          team: c.team,
          heroId: 'spark',
          x: safe.x,
          y: floorY,
          z: safe.z,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: c.yaw,
          hp: 120,
          maxHp: 120,
          radius: 15.0,
          expiresAt: now + 15_000,
          nextActionAt: now + 550,
          armedAt: now + 500
        });
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'sentry_deploy',
          pos: [safe.x, floorY + 0.5, safe.z]
        });
      } else if (slot === 'e') {
        // Proximity Mine (75 dmg + reveals target, max 2 mines active per Spark)
        consumeCooldown();
        const myMines = this.deployables.filter((d) => d.kind === 'mine' && d.ownerId === c.id);
        if (myMines.length >= 2) {
          const oldest = myMines[0];
          const idx = this.deployables.indexOf(oldest);
          if (idx >= 0) this.deployables.splice(idx, 1);
        }
        const fx = -Math.sin(c.yaw);
        const fz = -Math.cos(c.yaw);
        const safe = resolveBotHorizontalCollision(c.x + fx * 1.4, c.y, c.z + fz * 1.4, 0.35);
        const floorY = getSupportFloorY(safe.x, safe.z, c.y);
        this.deployables.push({
          id: this.nextDeployableId++,
          kind: 'mine',
          ownerId: c.id,
          team: c.team,
          heroId: 'spark',
          x: safe.x,
          y: floorY + 0.06,
          z: safe.z,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: 0,
          hp: 40,
          maxHp: 40,
          radius: 2.8,
          expiresAt: now + 35_000,
          nextActionAt: 0,
          armedAt: now + 800
        });
      } else if (slot === 'f') {
        // Dual-Use Grapple Hook: Enemy Yank (22m, 30 dmg) OR Wall/Container Tether Pull (26m)!
        const wallHit = rayIntersectArena(origin, dir, 26);
        const enemyMaxDist = wallHit ? Math.min(22, wallHit.dist) : 22;
        const rewindMs = c.isBot
          ? 0
          : Math.max(0, Math.min(FFA_CONFIG.LAG_COMP_MAX_MS, c.pingMs * 0.5 + FFA_CONFIG.INTERPOLATION_DELAY_MS));
        const enemyHit = rayIntersectPlayers(
          origin,
          dir,
          enemyMaxDist,
          this.buildTargetQueries(c.id, now - rewindMs, c.team)
        );

        if (enemyHit) {
          const victim = this.combatants.get(enemyHit.targetId);
          if (victim && victim.alive && !this.isAlly(c, victim)) {
            consumeCooldown();
            const toSparkX = c.x - victim.x;
            const toSparkY = c.y + 0.4 - victim.y;
            const toSparkZ = c.z - victim.z;
            const hDist = Math.hypot(toSparkX, toSparkZ) || 1;
            const pullSpeed = Math.min(23, Math.max(12, hDist * 2.1));
            const yankVec: Vec3Tuple = [
              (toSparkX / hDist) * pullSpeed,
              Math.max(4.6, Math.min(9.5, toSparkY * 1.4 + 4.8)),
              (toSparkZ / hDist) * pullSpeed
            ];
            if (!victim.isBot) {
              const vws = this.sockets.get(victim.id);
              if (vws) {
                victim.lastLeapAt = now; // Permit pull impulse cleanly on server input validation
                this.sendTo(vws, { type: 'status_effect', kind: 'enemy_yank', vec: yankVec });
              }
            } else {
              const pullFrac = Math.max(0, Math.min(0.75, (hDist - 2.4) / hDist));
              const pulled = resolveBotHorizontalCollision(
                victim.x + toSparkX * pullFrac,
                Math.max(victim.y, c.y),
                victim.z + toSparkZ * pullFrac
              );
              victim.x = pulled.x;
              victim.z = pulled.z;
              victim.y = getSupportFloorY(pulled.x, pulled.z, Math.max(victim.y, c.y) + 0.5);
            }
            this.broadcast({
              type: 'skill_fx',
              casterId: c.id,
              heroId: c.heroId,
              slot,
              kind: 'grapple_enemy',
              pos: origin,
              targetPos: [victim.x, victim.y + 1.1, victim.z]
            });
            this.applyCombatDamage(c, victim.id, 30, 'torso', 'GRAPPLE', origin, now);
            return;
          }
        }

        if (!wallHit || wallHit.dist < 2.2) {
          // Missed into empty sky — short 1.2s refund
          consumeCooldown(1.2);
          return;
        }
        consumeCooldown();
        const anchor: Vec3Tuple = [
          wallHit.point[0] + wallHit.normal[0] * 0.65,
          wallHit.point[1] + Math.max(0.25, wallHit.normal[1] * 0.5),
          wallHit.point[2] + wallHit.normal[2] * 0.65
        ];
        c.grappleTarget = wallHit.point;
        c.grappleUntil = now + 950;
        if (ws) {
          this.sendTo(ws, { type: 'status_effect', kind: 'grapple_pull', vec: anchor });
        } else {
          const safeBot = resolveBotHorizontalCollision(
            c.x + (anchor[0] - c.x) * 0.72,
            Math.max(0, anchor[1]),
            c.z + (anchor[2] - c.z) * 0.72
          );
          c.x = safeBot.x;
          c.z = safeBot.z;
          c.y = getSupportFloorY(safeBot.x, safeBot.z, Math.max(c.y, anchor[1]) + 0.5);
          c.vy = 0;
        }
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'grapple',
          pos: origin,
          targetPos: wallHit.point
        });
      } else if (slot === 'x') {
        // Orbital Barrage (9m plasma sky-beam over 4s heavy AoE)
        consumeCooldown();
        const hit = rayIntersectArena(origin, dir, 38);
        const dist = hit ? Math.max(2.0, hit.dist - 0.5) : 20;
        const tx = origin[0] + dir[0] * dist;
        const tz = origin[2] + dir[2] * dist;
        const safe = resolveBotHorizontalCollision(tx, c.y, tz, 0.5);
        const floorY = getSupportFloorY(safe.x, safe.z, c.y + 4);
        this.deployables.push({
          id: this.nextDeployableId++,
          kind: 'orbital',
          ownerId: c.id,
          team: c.team,
          heroId: 'spark',
          x: safe.x,
          y: floorY,
          z: safe.z,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: 0,
          hp: 9999,
          maxHp: 9999,
          radius: 9.0,
          expiresAt: now + 4200,
          nextActionAt: now + 450,
          armedAt: now + 450
        });
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot,
          kind: 'orbital_strike',
          pos: [safe.x, floorY, safe.z],
          radius: 9.0
        });
      }
    } else if (c.heroId === 'clown') {
      if (slot === 'q') {
        // Jack-in-the-Box (90 HP trap, 14s TTL, triggers at 4.2m or Recast Q -> 50 dmg + launch enemies!)
        consumeCooldown();
        this.removeOwnerDeployablesOfKind(c.id, 'jackbox');
        const fwdX = -Math.sin(c.yaw);
        const fwdZ = -Math.cos(c.yaw);
        const wallCheck = rayIntersectArena([c.x, c.y + 0.8, c.z], [fwdX, 0, fwdZ], 2.5);
        const placeDist = wallCheck ? Math.max(0.75, wallCheck.dist - 0.55) : 2.3;
        const safe = resolveBotHorizontalCollision(c.x + fwdX * placeDist, c.y, c.z + fwdZ * placeDist, 0.5);
        const floorY = getSupportFloorY(safe.x, safe.z, c.y + 1.0);
        this.deployables.push({
          id: this.nextDeployableId++,
          kind: 'jackbox',
          ownerId: c.id,
          team: c.team,
          heroId: 'clown',
          x: safe.x,
          y: floorY,
          z: safe.z,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: c.yaw,
          hp: 90,
          maxHp: 90,
          radius: 4.2,
          expiresAt: now + 14_000,
          nextActionAt: now + 600,
          armedAt: now + 600
        });
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: 'clown',
          slot,
          kind: 'jackbox_deploy',
          pos: [safe.x, floorY + 0.4, safe.z]
        });
      } else if (slot === 'e') {
        // Laughing Gas Grenade -> creates 5.2m emerald cloud (6.5s): 18 dmg/s + slow to enemies, +10 HP/s heal to allies!
        consumeCooldown();
        this.spawnProjectileDeployable('gas_proj', c, origin, dir, 19, 4.6, 920, 5.2, now);
      } else if (slot === 'f') {
        // Clown Bounce: high spring leap + drops a 0.85s mini-bomb at takeoff spot!
        consumeCooldown();
        c.lastLeapAt = now;
        const fwdX = -Math.sin(c.yaw);
        const fwdZ = -Math.cos(c.yaw);
        let bounceDirX = fwdX;
        let bounceDirZ = fwdZ;
        if (rawMoveDir) {
          const hLen = Math.hypot(rawMoveDir[0], rawMoveDir[2]);
          if (hLen > 0.1) {
            bounceDirX = rawMoveDir[0] / hLen;
            bounceDirZ = rawMoveDir[2] / hLen;
          }
        }
        const bombOrigin: Vec3Tuple = [c.x, c.y + 0.55, c.z];
        this.spawnProjectileDeployable('clown_bomb', c, bombOrigin, [-bounceDirX, 0.25, -bounceDirZ], 1.6, 2.0, 850, 4.2, now);

        const leapVec: Vec3Tuple = [bounceDirX * 10.2, 12.2, bounceDirZ * 10.2];
        if (ws) {
          this.sendTo(ws, { type: 'status_effect', kind: 'leap_impulse', vec: leapVec });
        } else {
          const safe = resolveBotHorizontalCollision(c.x + bounceDirX * 5.2, c.y + 2.4, c.z + bounceDirZ * 5.2);
          c.x = safe.x;
          c.z = safe.z;
          c.y = Math.min(8.0, c.y + 3.2);
          c.vy = 4.2;
        }
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: 'clown',
          slot,
          kind: 'clown_bounce',
          pos: [c.x, c.y + 0.3, c.z]
        });
      } else if (slot === 'x') {
        // Clown Fiesta: spawns 3 running Clown Decoys + +50 temp armor + +25% speed/fire-rate for 7s!
        consumeCooldown();
        c.clownFiestaUntil = now + 7000;
        c.armor = Math.min(FFA_CONFIG.MAX_TEMP_ARMOR, c.armor + 50);
        const angles = [-0.48, 0, 0.48];
        for (const offset of angles) {
          const dYaw = c.yaw + offset;
          const dx = -Math.sin(dYaw);
          const dz = -Math.cos(dYaw);
          const safe = resolveBotHorizontalCollision(c.x + dx * 1.15, c.y, c.z + dz * 1.15, 0.4);
          const floorY = getSupportFloorY(safe.x, safe.z, c.y + 0.5);
          this.deployables.push({
            id: this.nextDeployableId++,
            kind: 'decoy',
            ownerId: c.id,
            team: c.team,
            heroId: 'clown',
            x: safe.x,
            y: floorY,
            z: safe.z,
            vx: dx * 6.8,
            vy: 0,
            vz: dz * 6.8,
            yaw: dYaw,
            hp: 45,
            maxHp: 45,
            radius: 0.65,
            expiresAt: now + 5000,
            nextActionAt: now + 5000,
            armedAt: now
          });
        }
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: 'clown',
          slot,
          kind: 'clown_fiesta',
          pos: [c.x, c.y + 1.1, c.z],
          radius: 4.5
        });
      }
    }
  }

  private spawnProjectileDeployable(
    kind: 'flash_proj' | 'emp_proj' | 'gas_proj' | 'clown_bomb',
    owner: ServerCombatant,
    origin: Vec3Tuple,
    dir: Vec3Tuple,
    speed: number,
    upBoost: number,
    fuseMs: number,
    radius: number,
    now: number
  ): number {
    const id = this.nextDeployableId++;
    this.deployables.push({
      id,
      kind,
      ownerId: owner.id,
      team: owner.team,
      heroId: owner.heroId,
      x: origin[0] + dir[0] * 0.55,
      y: origin[1] + dir[1] * 0.55,
      z: origin[2] + dir[2] * 0.55,
      vx: dir[0] * speed,
      vy: dir[1] * speed + upBoost,
      vz: dir[2] * speed,
      yaw: owner.yaw,
      hp: 10,
      maxHp: 10,
      radius,
      expiresAt: now + fuseMs,
      nextActionAt: now + fuseMs,
      armedAt: now
    });
    return id;
  }

  private removeOwnerDeployablesOfKind(ownerId: string, kind: DeployableKind): void {
    for (let i = this.deployables.length - 1; i >= 0; i--) {
      if (this.deployables[i].ownerId === ownerId && this.deployables[i].kind === kind) {
        this.deployables.splice(i, 1);
      }
    }
  }

  /**
   * Authoritative hitscan solver handling:
   * - Wall-piercing Railgun (1 container/wall layer)
   * - Enemy Aegis Energy Barricade blocking (owner shoots right through!)
   * - Shootable enemy Auto-Sentry & Proximity Mines
   * - Head (2.0x), Torso (1.0x), Limbs (0.8x) hitboxes + distance falloff
   */
  private processAuthoritativeShot(
    shooter: ServerCombatant,
    weaponId: WeaponId,
    origin: Vec3Tuple,
    rayDirs: Vec3Tuple[],
    now: number
  ): void {
    const def = WEAPONS[weaponId];
    const rewindMs = shooter.isBot
      ? 0
      : Math.max(0, Math.min(FFA_CONFIG.LAG_COMP_MAX_MS, shooter.pingMs * 0.5 + FFA_CONFIG.INTERPOLATION_DELAY_MS));
    const targets = this.buildTargetQueries(shooter.id, now - rewindMs, shooter.team);
    const impacts: ShotFxImpact[] = [];
    const victimAgg = new Map<string, { totalDmg: number; bestZone: HitZone }>();

    for (const dir of rayDirs) {
      let wallHit = null;
      let firstWallDist = Infinity;
      if (def.pierceWalls > 0) {
        const pRes = rayIntersectArenaPiercingDetailed(origin, dir, def.range);
        wallHit = pRes.hit;
        firstWallDist = pRes.firstWallDist;
      } else {
        wallHit = rayIntersectArena(origin, dir, def.range);
        if (wallHit) firstWallDist = wallHit.dist;
      }
      let maxDist = wallHit ? wallHit.dist : def.range;

      // Test shootable enemy deployables (Barricades & outer Dome shells block enemy bullets; owner & TDM allies shoot cleanly through!)
      let hitDeployable: { dep: ServerDeployable; dist: number; point: Vec3Tuple; normal: Vec3Tuple } | null = null;
      for (const dep of this.deployables) {
        if (this.isDeployableFriendly(dep, shooter)) continue;
        let boxHit = null;
        if (dep.kind === 'barricade') {
          boxHit = rayIntersectCustomBox(origin, dir, maxDist, dep.x, dep.y + 1.15, dep.z, 3.3, 2.3, 0.35, dep.yaw);
        } else if (dep.kind === 'dome') {
          // Only intercept shots fired from OUTSIDE the 7m Juggernaut Dome shell
          const shooterDistFromDome = Math.hypot(origin[0] - dep.x, origin[1] - dep.y, origin[2] - dep.z);
          if (shooterDistFromDome > dep.radius) {
            const sphereHit = rayIntersectSphere(origin, dir, maxDist, dep.x, dep.y, dep.z, dep.radius);
            if (sphereHit && sphereHit.point[1] >= dep.y - 0.15) {
              boxHit = sphereHit;
            }
          }
        } else if (dep.kind === 'sentry') {
          boxHit = rayIntersectCustomBox(origin, dir, maxDist, dep.x, dep.y + 0.55, dep.z, 0.9, 1.0, 0.9, 0);
        } else if (dep.kind === 'mine') {
          boxHit = rayIntersectCustomBox(origin, dir, maxDist, dep.x, dep.y + 0.12, dep.z, 0.55, 0.28, 0.55, 0);
        } else if (dep.kind === 'jackbox') {
          boxHit = rayIntersectCustomBox(origin, dir, maxDist, dep.x, dep.y + 0.4, dep.z, 0.78, 0.78, 0.78, dep.yaw);
        } else if (dep.kind === 'decoy') {
          boxHit = rayIntersectCustomBox(origin, dir, maxDist, dep.x, dep.y + 0.95, dep.z, 0.72, 1.85, 0.56, dep.yaw);
        }
        if (boxHit && (!hitDeployable || boxHit.dist < hitDeployable.dist)) {
          hitDeployable = { dep, dist: boxHit.dist, point: boxHit.point, normal: boxHit.normal };
        }
      }

      if (
        hitDeployable &&
        (hitDeployable.dep.kind === 'barricade' || hitDeployable.dep.kind === 'dome') &&
        def.pierceWalls === 0
      ) {
        // Barricade & outer Juggernaut Dome shell intercept enemy bullets before players behind/inside
        maxDist = hitDeployable.dist;
      }

      // Pulse Railgun supports Collateral Multi-Pierce through multiple lined-up enemies!
      const playerHits =
        weaponId === 'railgun'
          ? rayIntersectAllPlayers(origin, dir, maxDist, targets)
          : (() => {
              const one = rayIntersectPlayers(origin, dir, maxDist, targets);
              return one ? [one] : [];
            })();

      const decoyHitCloser =
        hitDeployable &&
        hitDeployable.dep.kind === 'decoy' &&
        (playerHits.length === 0 || hitDeployable.dist < playerHits[0].dist);

      if (playerHits.length > 0 && !decoyHitCloser) {
        let refundedAnalyzedShot = false;
        for (const playerHit of playerHits) {
          const falloff = computeDamageFalloff(def, playerHit.dist);
          const piercedWall = def.pierceWalls > 0 && playerHit.dist > firstWallDist;
          const baseDmg = piercedWall && def.wallPiercedDamage ? def.wallPiercedDamage : def.damage;
          const dmg = Math.max(1, Math.round(baseDmg * playerHit.multiplier * falloff));
          impacts.push({
            point: playerHit.point,
            normal: [-dir[0], -dir[1], -dir[2]],
            flesh: true
          });

          if (weaponId === 'railgun' && !refundedAnalyzedShot && shooter.railgunRefundCount < 2) {
            const targetC = this.combatants.get(playerHit.targetId);
            if (targetC && this.isAnalyzedBy(targetC, shooter, now)) {
              refundedAnalyzedShot = true;
              shooter.railgunRefundCount++;
              shooter.railgunShots++;
            }
          }

          const prev = victimAgg.get(playerHit.targetId);
          if (!prev) {
            victimAgg.set(playerHit.targetId, { totalDmg: dmg, bestZone: playerHit.zone });
          } else {
            prev.totalDmg += dmg;
            if (playerHit.zone === 'head' || (playerHit.zone === 'torso' && prev.bestZone === 'limbs')) {
              prev.bestZone = playerHit.zone;
            }
          }
        }
      } else if (hitDeployable && hitDeployable.dist <= maxDist) {
        const dep = hitDeployable.dep;
        if (dep.kind === 'decoy') {
          dep.hp = 0;
          const idx = this.deployables.indexOf(dep);
          if (idx >= 0) this.deployables.splice(idx, 1);
          impacts.push({ point: hitDeployable.point, normal: hitDeployable.normal, flesh: false });
          this.revealTargetFor(shooter, dep.ownerId, dep.team, now + 3500);

          if (dep.heroId === 'clown') {
            // Shooting MING THE CLOWN's Fiesta Decoy pops into confetti blast + retaliates with prank damage!
            const popPos: Vec3Tuple = [dep.x, dep.y + 1.0, dep.z];
            this.broadcast({
              type: 'skill_fx',
              casterId: dep.ownerId,
              heroId: 'clown',
              slot: 'x',
              kind: 'clown_confetti',
              pos: popPos,
              radius: 4.2
            });
            const depOwner = this.combatants.get(dep.ownerId);
            if (depOwner) {
              let shooterHitByAoe = false;
              for (const other of this.combatants.values()) {
                if (!other.alive || this.isDeployableFriendly(dep, other)) continue;
                const d = Math.hypot(other.x - dep.x, other.y + 0.9 - popPos[1], other.z - dep.z);
                if (d <= 4.2 && hasArenaLineOfSight(popPos, [other.x, other.y + 1.0, other.z])) {
                  if (other.id === shooter.id) shooterHitByAoe = true;
                  this.applyCombatDamage(depOwner, other.id, 40, 'torso', 'CLOWN CLONE', popPos, now);
                }
              }
              if (!shooterHitByAoe && shooter.alive && !this.isDeployableFriendly(dep, shooter)) {
                this.applyCombatDamage(depOwner, shooter.id, 25, 'torso', 'CLOWN PRANK', popPos, now);
              }
            }
          } else {
            // Shooting MING GAY KING's Shadow Decoy pops it into violet smoke & reveals the shooter for 3.5s!
            this.broadcast({
              type: 'skill_fx',
              casterId: dep.ownerId,
              heroId: 'spectre',
              slot: 'q',
              kind: 'decoy_pop',
              pos: [dep.x, dep.y + 1.0, dep.z]
            });
          }
        } else {
          dep.hp -= def.damage;
          impacts.push({ point: hitDeployable.point, normal: hitDeployable.normal, flesh: false });
          if (dep.hp <= 0) {
            const idx = this.deployables.indexOf(dep);
            if (idx >= 0) this.deployables.splice(idx, 1);
          }
        }
        // Give shooter hitmarker feedback on shield/turret/decoy hit
        if (!shooter.isBot) {
          const sws = this.sockets.get(shooter.id);
          if (sws) {
            this.sendTo(sws, {
              type: 'hit_confirm',
              targetId: `dep_${dep.id}`,
              targetName: dep.kind === 'decoy' ? 'DECOY' : dep.kind.toUpperCase(),
              zone: 'torso',
              damage: dep.kind === 'decoy' ? 0 : def.damage,
              armorHit: dep.kind === 'barricade' || dep.kind === 'dome',
              killed: dep.hp <= 0,
              victimPos: hitDeployable.point
            });
          }
        }
      } else if (wallHit) {
        impacts.push({ point: wallHit.point, normal: wallHit.normal, flesh: false });
      } else {
        impacts.push({
          point: [
            origin[0] + dir[0] * Math.min(def.range, 90),
            origin[1] + dir[1] * Math.min(def.range, 90),
            origin[2] + dir[2] * Math.min(def.range, 90)
          ],
          normal: [-dir[0], -dir[1], -dir[2]],
          flesh: false
        });
      }
    }

    const fxOrigin: Vec3Tuple = [
      origin[0] + rayDirs[0][0] * 0.55,
      origin[1] - 0.12 + rayDirs[0][1] * 0.55,
      origin[2] + rayDirs[0][2] * 0.55
    ];

    this.broadcast({
      type: 'shot_fx',
      shooterId: shooter.id,
      weaponId,
      muzzle: fxOrigin,
      impacts,
      piercing: def.pierceWalls > 0
    });

    for (const [targetId, agg] of victimAgg) {
      this.applyCombatDamage(shooter, targetId, agg.totalDmg, agg.bestZone, def.shortTag, origin, now);
    }
  }

  private sampleCombatantAtTime(c: ServerCombatant, targetTime: number): TargetHitboxQuery {
    const hist = c.posHistory;
    if (hist.length === 0 || targetTime >= hist[hist.length - 1].time) {
      return { id: c.id, x: c.x, y: c.y, z: c.z, yaw: c.yaw, crouching: c.crouching };
    }
    if (targetTime <= hist[0].time) {
      const first = hist[0];
      return { id: c.id, x: first.x, y: first.y, z: first.z, yaw: first.yaw, crouching: first.crouching };
    }

    for (let i = hist.length - 2; i >= 0; i--) {
      const a = hist[i];
      const b = hist[i + 1];
      if (a.time <= targetTime && b.time >= targetTime) {
        const span = Math.max(1, b.time - a.time);
        const alpha = (targetTime - a.time) / span;
        const jumpDist = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        if (jumpDist > 4.5) {
          return { id: c.id, x: b.x, y: b.y, z: b.z, yaw: b.yaw, crouching: b.crouching };
        }
        let dYaw = b.yaw - a.yaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        return {
          id: c.id,
          x: a.x + (b.x - a.x) * alpha,
          y: a.y + (b.y - a.y) * alpha,
          z: a.z + (b.z - a.z) * alpha,
          yaw: a.yaw + dYaw * alpha,
          crouching: b.crouching
        };
      }
    }
    return { id: c.id, x: c.x, y: c.y, z: c.z, yaw: c.yaw, crouching: c.crouching };
  }

  private buildTargetQueries(excludeId: string, targetTime?: number, shooterTeam: TeamId = 'none'): TargetHitboxQuery[] {
    const list: TargetHitboxQuery[] = [];
    for (const c of this.combatants.values()) {
      if (!c.alive || c.id === excludeId) continue;
      if (this.settings.mode === 'tdm' && shooterTeam !== 'none' && c.team === shooterTeam) continue;
      if (targetTime !== undefined) {
        list.push(this.sampleCombatantAtTime(c, targetTime));
      } else {
        list.push({ id: c.id, x: c.x, y: c.y, z: c.z, yaw: c.yaw, crouching: c.crouching });
      }
    }
    return list;
  }

  private applyCombatDamage(
    attacker: ServerCombatant,
    victimId: string,
    rawDamage: number,
    zone: HitZone,
    weaponTag: string,
    sourcePos: Vec3Tuple,
    now: number
  ): void {
    const victim = this.combatants.get(victimId);
    if (!victim || !victim.alive) return;

    // TDM Mode: Friendly Fire is disabled!
    if (attacker.id !== victim.id && this.isAlly(attacker, victim)) return;

    // Spawn Protection (1.5s invulnerability after spawning; cancelled on shoot/melee/skill)
    if (now < victim.spawnProtectedUntil) {
      if (!attacker.isBot && attacker.id !== victim.id) {
        const aws = this.sockets.get(attacker.id);
        if (aws) {
          this.sendTo(aws, {
            type: 'hit_confirm',
            targetId: victim.id,
            targetName: victim.name,
            zone,
            damage: 0,
            armorHit: true,
            killed: false,
            immune: true,
            victimPos: [victim.x, victim.y + (zone === 'head' ? 1.75 : 1.2), victim.z]
          });
        }
      }
      return;
    }

    // ===== OUTGOING DAMAGE MODIFIERS (Dome Amp, Pulse Sonar Vulnerability, MING GAY KING Backstab) =====
    let effectiveDamage = rawDamage;
    if (attacker.id !== victim.id) {
      // Aegis Juggernaut Dome grants +15% outgoing damage to owner & TDM allies shooting from inside
      if (this.isInsideOwnDome(attacker)) {
        effectiveDamage = Math.round(effectiveDamage * 1.15);
      }
      // Pulse Sonar Dart Vulnerability Mark: +12% incoming damage from Pulse
      if (attacker.heroId === 'pulse' && this.isAnalyzedBy(victim, attacker, now)) {
        effectiveDamage = Math.round(effectiveDamage * 1.12);
      }
      // MING GAY KING Passive (Silent Backstab): +20% dmg from behind (Knife backstab = 150 instant kill!)
      if (attacker.heroId === 'spectre') {
        const ax = victim.x - sourcePos[0];
        const az = victim.z - sourcePos[2];
        const aLen = Math.hypot(ax, az);
        if (aLen > 0.05) {
          const vfx = -Math.sin(victim.yaw);
          const vfz = -Math.cos(victim.yaw);
          const rearDot = (ax * vfx + az * vfz) / aLen;
          if (rearDot > 0.35) {
            if (weaponTag === WEAPONS.knife.shortTag) {
              effectiveDamage = Math.max(effectiveDamage, 150);
            } else {
              effectiveDamage = Math.round(effectiveDamage * 1.2);
            }
          }
        }
      }
    }

    // ===== INCOMING DAMAGE REDUCTIONS (Aegis Dome 30%, Reactive Plating 30%, Kinetic Absorb 50% -> Armor!) =====
    if (this.isInsideOwnDome(victim)) {
      effectiveDamage = Math.max(1, Math.round(effectiveDamage * 0.7));
    }
    if (victim.reactiveShieldUntil > now) {
      effectiveDamage = Math.max(1, Math.round(effectiveDamage * 0.7));
    }
    if (victim.heroId === 'aegis' && victim.nanoRepairAt > now && effectiveDamage > 0) {
      const absorbed = Math.round(effectiveDamage * 0.5);
      effectiveDamage = Math.max(1, effectiveDamage - absorbed);
      const roomForAbsorb = Math.max(0, 60 - victim.absorbGained);
      const armorGain = Math.min(roomForAbsorb, absorbed);
      if (armorGain > 0) {
        victim.absorbGained += armorGain;
        victim.armor = Math.min(FFA_CONFIG.MAX_TEMP_ARMOR, victim.armor + armorGain);
      }
    }

    const prevArmor = victim.armor;
    let remaining = effectiveDamage;
    let armorHit = false;
    if (victim.armor > 0) {
      armorHit = true;
      const absorbRatio = zone === 'head' ? 0.32 : 0.52;
      const armorDmg = Math.min(victim.armor, Math.round(remaining * absorbRatio));
      victim.armor = Math.max(0, victim.armor - armorDmg);
      remaining -= armorDmg;
    }

    victim.hp = Math.max(0, victim.hp - remaining);
    const died = victim.hp <= 0;

    // Aegis Passive (Reactive Plating): breaking armor from >0 to 0 grants 1.5s of 30% DR (15s CD)
    if (
      !died &&
      victim.heroId === 'aegis' &&
      prevArmor > 0 &&
      victim.armor === 0 &&
      now >= victim.reactiveShieldCdUntil
    ) {
      victim.reactiveShieldUntil = now + 1500;
      victim.reactiveShieldCdUntil = now + 15_000;
      this.broadcast({
        type: 'skill_fx',
        casterId: victim.id,
        heroId: 'aegis',
        slot: 'e',
        kind: 'reactive_shield',
        pos: [victim.x, victim.y + 1.0, victim.z]
      });
    }

    // MING THE CLOWN Passive (Last Laugh): dropping below 50 HP grants +20% panic speed burst for 2.5s (12s CD)
    if (!died && victim.heroId === 'clown' && victim.hp < 50 && now >= victim.clownPanicReadyAt) {
      victim.clownPanicReadyAt = now + 12_000;
      victim.bloodlustUntil = Math.max(victim.bloodlustUntil, now + 2500);
      this.broadcast({
        type: 'skill_fx',
        casterId: victim.id,
        heroId: 'clown',
        slot: 'f',
        kind: 'clown_confetti',
        pos: [victim.x, victim.y + 1.1, victim.z],
        radius: 2.4
      });
    }

    // On-Hit Hero Passives & Synergies
    if (attacker.id !== victim.id && effectiveDamage > 0) {
      // Vanguard F Adrenaline Surge: 20% Lifesteal on damage dealt!
      if (attacker.heroId === 'vanguard' && attacker.alive && attacker.adrenalineUntil > now) {
        attacker.hp = Math.min(FFA_CONFIG.MAX_HP, attacker.hp + Math.max(1, Math.round(effectiveDamage * 0.2)));
      }
      // Vanguard Q: Headshots reduce Tactical Dash charge cooldown by 2.0s!
      if (attacker.heroId === 'vanguard' && zone === 'head') {
        const qMeta = HEROES.vanguard.skills.q;
        if (attacker.qCharges < qMeta.maxCharges) {
          attacker.qRechargeAt -= 2000;
          if (attacker.qRechargeAt <= now) {
            attacker.qCharges++;
            attacker.qRechargeAt =
              attacker.qCharges < qMeta.maxCharges ? now + qMeta.cooldownSec * 1000 : 0;
          }
        }
      }
      // Pulse Passive (Target Tag): hitting an enemy mini-reveals them for 1.2s
      if (attacker.heroId === 'pulse') {
        this.revealTargetFor(victim, attacker.id, attacker.team, now + 1200);
      }
      // Spark Q Smart Target Focus: turret prioritizes the enemy Spark hit within the last 4s
      if (attacker.heroId === 'spark' && weaponTag !== 'SENTRY') {
        attacker.sparkFocusedTargetId = victim.id;
        attacker.sparkFocusedUntil = now + 4000;
      }
    }

    // Taking damage breaks MING GAY KING's Phase Cloak immediately!
    if (!died && effectiveDamage > 0 && victim.cloakUntil > now) {
      victim.cloakUntil = 0;
      this.broadcast({
        type: 'skill_fx',
        casterId: victim.id,
        heroId: victim.heroId,
        slot: 'q',
        kind: 'cloak_break',
        pos: [victim.x, victim.y + 1.0, victim.z]
      });
    }

    // Ultimate Charge: +5% per 50 damage dealt
    if (attacker.id !== victim.id) {
      attacker.damageUltPool += effectiveDamage;
      while (attacker.damageUltPool >= 50) {
        attacker.damageUltPool -= 50;
        this.addUltCharge(attacker, FFA_CONFIG.ULT_PER_50_DMG);
      }
    }

    let multiKill: number | undefined;
    let streak: number | undefined;
    let shutdown = false;

    if (died) {
      victim.alive = false;
      victim.deaths++;
      const victimWasOnStreak = victim.killStreak >= 3;
      victim.killStreak = 0;
      victim.multiKillCount = 0;
      victim.respawnAt = now + (victim.practiceLane ? 1200 : FFA_CONFIG.RESPAWN_DELAY_SECONDS * 1000);
      victim.reloadingUntil = 0;
      victim.cloakUntil = 0;
      victim.railgunShots = 0;
      victim.nanoRepairAt = 0;
      victim.shadowStepAt = 0;

      if (attacker.id !== victim.id) {
        attacker.kills++;
        attacker.killStreak++;
        streak = attacker.killStreak;
        if (now - attacker.lastKillMs <= 4500) {
          attacker.multiKillCount++;
        } else {
          attacker.multiKillCount = 1;
        }
        attacker.lastKillMs = now;
        multiKill = attacker.multiKillCount;
        shutdown = victimWasOnStreak;

        // +15% Ultimate charge per kill
        this.addUltCharge(attacker, FFA_CONFIG.ULT_PER_KILL);

        // On-Kill Survival Siphon: +25 HP, +1 primary mag reserve, +1 pistol mag reserve
        const primDef = WEAPONS[attacker.primaryWeapon];
        attacker.primaryReserve = Math.min(primDef.reserveAmmo, attacker.primaryReserve + primDef.magSize);
        attacker.pistolReserve = Math.min(WEAPONS.p250.reserveAmmo, attacker.pistolReserve + WEAPONS.p250.magSize);
        if (attacker.alive) {
          attacker.hp = Math.min(FFA_CONFIG.MAX_HP, attacker.hp + FFA_CONFIG.KILL_HEAL_HP);
        }

        // Vanguard Passive (Bloodlust): +15% speed for 2.5s & +35% instant active mag refill on kill!
        if (attacker.heroId === 'vanguard') {
          attacker.bloodlustUntil = now + 2500;
          const eqWep = this.getEquippedWeaponId(attacker);
          if (eqWep === attacker.primaryWeapon) {
            attacker.primaryAmmo = Math.min(
              primDef.magSize,
              attacker.primaryAmmo + Math.ceil(primDef.magSize * 0.35)
            );
          } else if (eqWep === 'p250') {
            attacker.pistolAmmo = Math.min(
              WEAPONS.p250.magSize,
              attacker.pistolAmmo + Math.ceil(WEAPONS.p250.magSize * 0.35)
            );
          }
        }

        // Vanguard Chain Overdrive (X): kills reset Q charges AND extend Overdrive by +2.5s (max 14s total)!
        if (attacker.heroId === 'vanguard' && attacker.overdriveUntil > now) {
          attacker.qCharges = HEROES.vanguard.skills.q.maxCharges;
          attacker.qRechargeAt = 0;
          const maxEnd = attacker.overdriveStartMs + 14_000;
          attacker.overdriveUntil = Math.min(maxEnd, attacker.overdriveUntil + 2500);
        }

        // MING GAY KING Phantom Hunt (X): kills grant 2.0s instant Auto-Cloak!
        if (attacker.heroId === 'spectre' && attacker.alive && attacker.phantomHuntUntil > now) {
          attacker.cloakUntil = Math.max(attacker.cloakUntil, now + 2000);
          this.broadcast({
            type: 'skill_fx',
            casterId: attacker.id,
            heroId: 'spectre',
            slot: 'q',
            kind: 'cloak',
            pos: [attacker.x, attacker.y + 1.0, attacker.z]
          });
        }

        // MING THE CLOWN Passive (Last Laugh): kills detonate a 4.5m confetti blast around the corpse for 30 AoE dmg!
        if (attacker.heroId === 'clown' && weaponTag !== 'CONFETTI') {
          const blastPos: Vec3Tuple = [victim.x, victim.y + 0.9, victim.z];
          this.broadcast({
            type: 'skill_fx',
            casterId: attacker.id,
            heroId: 'clown',
            slot: 'x',
            kind: 'clown_confetti',
            pos: blastPos,
            radius: 4.5
          });
          for (const other of this.combatants.values()) {
            if (!other.alive || other.id === attacker.id || other.id === victim.id || this.isAlly(attacker, other)) {
              continue;
            }
            const d = Math.hypot(other.x - victim.x, other.y + 0.9 - blastPos[1], other.z - victim.z);
            if (d <= 4.5 && hasArenaLineOfSight(blastPos, [other.x, other.y + 1.0, other.z])) {
              this.applyCombatDamage(attacker, other.id, 30, 'torso', 'CONFETTI', blastPos, now);
            }
          }
        }

        if (!attacker.isBot) {
          const aws = this.sockets.get(attacker.id);
          if (aws) this.sendAmmoSync(aws, attacker);
        }

        // TDM Team Score tracking
        if (this.settings.mode === 'tdm' && (attacker.team === 'red' || attacker.team === 'blue')) {
          this.teamScores[attacker.team]++;
        }
      }

      this.broadcast({
        type: 'kill_feed',
        id: this.nextKillFeedId++,
        killerId: attacker.id,
        killerName: attacker.name,
        killerHero: attacker.heroId,
        victimId: victim.id,
        victimName: victim.name,
        victimHero: victim.heroId,
        weaponTag,
        headshot: zone === 'head'
      });

      if (this.matchPhase === 'playing' && this.settings.mode !== 'practice') {
        if (this.settings.mode === 'tdm') {
          if (this.teamScores.red >= this.settings.scoreLimit) {
            this.finishMatch(undefined, 'RED TEAM', 'red');
          } else if (this.teamScores.blue >= this.settings.scoreLimit) {
            this.finishMatch(undefined, 'BLUE TEAM', 'blue');
          }
        } else if (attacker.kills >= this.settings.scoreLimit) {
          this.finishMatch(attacker.id, attacker.name);
        }
      }
    } else if (victim.isBot && !victim.practiceLane && attacker.id !== victim.id) {
      const dx = sourcePos[0] - victim.x;
      const dz = sourcePos[2] - victim.z;
      victim.yaw = Math.atan2(-dx, -dz);
      if (victim.hp < 45 && victim.botState !== 'TAKE_COVER') {
        victim.botState = 'TAKE_COVER';
        victim.botCoverUntil = now + 2300;
        const sId = findNearestNavId(victim.x, victim.y, victim.z);
        const cId = findCoverNavId(victim.x, victim.y, victim.z, sourcePos[0], sourcePos[2]);
        victim.botPath = findNavPath(sId, cId);
        victim.botPathIdx = 0;
      }
    }

    if (!attacker.isBot && attacker.id !== victim.id) {
      const sws = this.sockets.get(attacker.id);
      if (sws) {
        this.sendTo(sws, {
          type: 'hit_confirm',
          targetId: victim.id,
          targetName: victim.name,
          zone,
          damage: effectiveDamage,
          armorHit,
          killed: died,
          victimPos: [victim.x, victim.y + (zone === 'head' ? 1.65 : 1.15), victim.z],
          multiKill,
          streak,
          shutdown: shutdown || undefined
        });
      }
    }

    if (!victim.isBot) {
      const vws = this.sockets.get(victim.id);
      if (vws) {
        this.sendTo(vws, {
          type: 'damaged',
          amount: effectiveDamage,
          hp: victim.hp,
          armor: victim.armor,
          armorHit,
          sourcePos,
          attackerId: attacker.id,
          attackerName: attacker.name,
          weaponTag,
          zone,
          died,
          respawnDelay: FFA_CONFIG.RESPAWN_DELAY_SECONDS
        });
      }
    }
  }

  private ensureLoopRunning(): void {
    if (this.tickHandle !== null) return;
    this.lastTickMs = Date.now();
    this.tickHandle = setInterval(() => this.tick(), FFA_CONFIG.SERVER_TICK_MS);
  }

  private stopLoop(): void {
    if (this.tickHandle !== null) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
    }
  }

  private tick(): void {
    if (this.getHumanCount() === 0) {
      this.stopLoop();
      return;
    }

    const now = Date.now();

    // Zombie Reaper: evict human combatants silent for >12s (no input & no ping) or missing socket
    const zombieIds: string[] = [];
    for (const c of this.combatants.values()) {
      if (c.isBot) continue;
      const missingSocket = !this.sockets.has(c.id);
      const timedOut = now - c.lastInputMs > 12_000 && now - c.lastPingMs > 12_000;
      if (missingSocket || timedOut) {
        zombieIds.push(c.id);
      }
    }
    if (zombieIds.length > 0) {
      for (const zid of zombieIds) {
        this.removePlayerById(zid, true);
      }
      if (this.getHumanCount() === 0) return;
    }

    const dt = Math.min(0.1, Math.max(0.01, (now - this.lastTickMs) / 1000));
    this.lastTickMs = now;

    if (now - this.lastMatchmakerSyncMs > 30_000) {
      this.reportCountToMatchmaker(false);
    }

    if (this.matchPhase === 'playing') {
      if (this.settings.mode !== 'practice') {
        this.timeRemaining = Math.max(0, this.timeRemaining - dt);
        if (this.timeRemaining <= 0) {
          if (this.settings.mode === 'tdm') {
            if (this.teamScores.red > this.teamScores.blue) {
              this.finishMatch(undefined, 'RED TEAM', 'red');
            } else if (this.teamScores.blue > this.teamScores.red) {
              this.finishMatch(undefined, 'BLUE TEAM', 'blue');
            } else {
              this.finishMatch(undefined, 'DRAW', 'none');
            }
          } else {
            const leader = this.getScoreLeader();
            this.finishMatch(leader?.id, leader?.name);
          }
        }
      }
    } else {
      this.postMatchTimer = Math.max(0, this.postMatchTimer - dt);
      if (this.postMatchTimer <= 0) {
        this.restartMatch(now);
      }
    }

    // Combatant timers: passive Ult (+1% / 1.2s), Q recharge, Nano-Repair, Shadow Step, Reload, Respawn
    for (const c of this.combatants.values()) {
      if (this.matchPhase === 'playing' && now - c.lastPassiveUltMs >= FFA_CONFIG.ULT_PASSIVE_INTERVAL_MS) {
        c.lastPassiveUltMs = now;
        this.addUltCharge(c, 1);
      }

      // MING GAY KING Own-Smoke Synergy: standing inside own smoke accelerates Q & F cooldowns 2x!
      if (c.alive && c.heroId === 'spectre' && this.isInsideOwnSmoke(c)) {
        const extraMs = Math.round(dt * 1000);
        if (c.qCharges < HEROES.spectre.skills.q.maxCharges && c.qRechargeAt > now) {
          c.qRechargeAt -= extraMs;
        }
        if (c.fReadyAt > now) {
          c.fReadyAt = Math.max(now, c.fReadyAt - extraMs);
        }
      }

      // Recharge Q charges (supports Vanguard 2-charge Tactical Dash)
      const qMeta = HEROES[c.heroId].skills.q;
      if (c.qCharges < qMeta.maxCharges && now >= c.qRechargeAt) {
        c.qCharges++;
        if (c.qCharges < qMeta.maxCharges) {
          c.qRechargeAt = now + qMeta.cooldownSec * 1000;
        }
      }

      // Decay temporary dome / absorb armor down to hero's base max armor (75 for Aegis, 50 for others)
      const baseMaxArmor = this.getBaseMaxArmor(c.heroId);
      if (c.armor > baseMaxArmor && !this.isInsideOwnDome(c) && c.nanoRepairAt <= now) {
        c.armor = Math.max(baseMaxArmor, c.armor - Math.ceil(35 * dt));
      }

      // Expire MING GAY KING Shadow Return anchor cleanly
      if (c.shadowAnchorPos && now >= c.shadowAnchorUntil) {
        c.shadowAnchorPos = null;
        c.shadowAnchorUntil = 0;
      }

      // Broadcast Spectre phase shimmer when Phase Cloak naturally expires
      if (c.alive && c.cloakUntil > 0 && now >= c.cloakUntil) {
        c.cloakUntil = 0;
        this.broadcast({
          type: 'skill_fx',
          casterId: c.id,
          heroId: c.heroId,
          slot: 'q',
          kind: 'cloak_break',
          pos: [c.x, c.y + 1.0, c.z]
        });
      }

      // Clear Spark grapple tether cleanly once arrived near anchor
      if (c.grappleUntil > now && c.grappleTarget) {
        const dG = Math.hypot(
          c.x - c.grappleTarget[0],
          c.y + 1.0 - c.grappleTarget[1],
          c.z - c.grappleTarget[2]
        );
        if (dG < 2.2) {
          c.grappleUntil = 0;
          c.grappleTarget = null;
        }
      }

      // Aegis Kinetic Absorb + Nano-Repair completion (0.9s -> +35 HP; armor absorbed during channel)
      if (c.alive && c.nanoRepairAt > 0 && now >= c.nanoRepairAt) {
        c.nanoRepairAt = 0;
        c.absorbGained = 0;
        if (c.silencedUntil <= now) {
          c.hp = Math.min(FFA_CONFIG.MAX_HP, c.hp + 35);
        }
      }

      // Spectre Shadow Step teleport completion (0.5s cast)
      if (c.alive && c.shadowStepAt > 0 && now >= c.shadowStepAt) {
        c.shadowStepAt = 0;
        const target = c.shadowStepTarget;
        c.shadowStepTarget = null;
        if (target && c.silencedUntil <= now) {
          c.x = target[0];
          c.y = target[1];
          c.z = target[2];
          c.airborneSinceMs = 0;
          if (c.cloakUntil > now) {
            c.cloakUntil = 0;
            this.broadcast({
              type: 'skill_fx',
              casterId: c.id,
              heroId: c.heroId,
              slot: 'q',
              kind: 'cloak_break',
              pos: target
            });
          }
          if (!c.isBot) {
            const ws = this.sockets.get(c.id);
            if (ws) this.sendTo(ws, { type: 'status_effect', kind: 'teleport', vec: target });
          }
          this.broadcast({
            type: 'skill_fx',
            casterId: c.id,
            heroId: 'spectre',
            slot: 'f',
            kind: 'shadow_step',
            pos: target
          });
        }
      }

      if (c.alive && c.reloadingUntil > 0 && now >= c.reloadingUntil) {
        this.completeReload(c, now);
      }

      if (!c.alive && this.matchPhase === 'playing' && now >= c.respawnAt) {
        this.respawnCombatant(c);
      }
    }

    if (this.matchPhase === 'playing') {
      this.stepEnergyOrbs(now);
      this.stepPickups(now);
      this.stepDeployables(dt, now);
      this.stepBots(dt, now);
    }

    // Record 500ms+ position history buffer for server-authoritative Lag Compensation
    for (const c of this.combatants.values()) {
      if (!c.alive) continue;
      c.posHistory.push({ time: now, x: c.x, y: c.y, z: c.z, yaw: c.yaw, crouching: c.crouching });
      if (c.posHistory.length > 15) c.posHistory.shift();
    }

    this.broadcastSnapshots(now);
  }

  private stepPickups(now: number): void {
    for (const p of this.pickups) {
      if (p.respawnAt > 0) {
        if (now >= p.respawnAt) p.respawnAt = 0;
        continue;
      }

      for (const c of this.combatants.values()) {
        if (!c.alive) continue;
        const maxArm = this.getBaseMaxArmor(c.heroId);
        if (p.kind === 'health' && c.hp >= FFA_CONFIG.MAX_HP) continue;
        if (p.kind === 'armor' && c.armor >= maxArm) continue;

        const dist = Math.hypot(c.x - p.x, c.y + 0.72 - p.y, c.z - p.z);
        if (dist <= FFA_CONFIG.PICKUP_RADIUS) {
          p.respawnAt = now + FFA_CONFIG.PICKUP_RESPAWN_MS;
          if (p.kind === 'health') {
            c.hp = Math.min(FFA_CONFIG.MAX_HP, c.hp + FFA_CONFIG.HEALTH_PACK_AMOUNT);
          } else {
            c.armor = Math.min(maxArm, c.armor + FFA_CONFIG.ARMOR_PACK_AMOUNT);
          }
          this.broadcast({
            type: 'skill_fx',
            casterId: c.id,
            heroId: c.heroId,
            slot: 'e',
            kind: p.kind === 'health' ? 'pickup_health' : 'pickup_armor',
            pos: [p.x, p.y, p.z]
          });
          break;
        }
      }
    }
  }

  private stepEnergyOrbs(now: number): void {
    for (const orb of this.orbs) {
      if (orb.respawnAt > 0) {
        if (now >= orb.respawnAt) orb.respawnAt = 0;
        continue;
      }

      for (const c of this.combatants.values()) {
        if (!c.alive || c.ultCharge >= 100) continue;
        // Never waste Energy Orbs while an active Ultimate is currently running
        if (c.overdriveUntil > now || c.phantomHuntUntil > now || c.railgunShots > 0 || c.clownFiestaUntil > now) continue;
        const dist = Math.hypot(c.x - orb.x, c.y + 0.85 - orb.y, c.z - orb.z);
        if (dist <= FFA_CONFIG.ORB_PICKUP_RADIUS) {
          orb.respawnAt = now + FFA_CONFIG.ORB_RESPAWN_MS;
          this.addUltCharge(c, FFA_CONFIG.ULT_PER_ORB);
          this.broadcast({
            type: 'skill_fx',
            casterId: c.id,
            heroId: c.heroId,
            slot: 'x',
            kind: 'orb_pickup',
            pos: [orb.x, orb.y, orb.z]
          });
          break;
        }
      }
    }
  }

  private stepDeployables(dt: number, now: number): void {
    for (let i = this.deployables.length - 1; i >= 0; i--) {
      const d = this.deployables[i];
      const owner = this.combatants.get(d.ownerId);

      // Projectile bounce physics (Flashbang, EMP Grenade, Clown Laughing Gas & Mini-Bomb)
      if (d.kind === 'flash_proj' || d.kind === 'emp_proj' || d.kind === 'gas_proj' || d.kind === 'clown_bomb') {
        d.vy -= 24 * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.z += d.vz * dt;
        const floorY = getSupportFloorY(d.x, d.z, d.y);
        if (d.y < floorY + 0.14) {
          d.y = floorY + 0.14;
          d.vy = d.vy < -1 ? -d.vy * 0.42 : 0;
          d.vx *= 0.72;
          d.vz *= 0.72;
        }
        const pushed = resolveBotHorizontalCollision(d.x, d.y, d.z, 0.18);
        if (Math.abs(pushed.x - d.x) > 0.005) {
          d.vx = -d.vx * 0.55;
          d.x = pushed.x;
        }
        if (Math.abs(pushed.z - d.z) > 0.005) {
          d.vz = -d.vz * 0.55;
          d.z = pushed.z;
        }

        if (now >= d.expiresAt) {
          if (d.kind === 'flash_proj') {
            if (owner && owner.activeFlashId === d.id) owner.activeFlashId = null;
            this.detonateFlashbang(d, now, false);
          } else if (d.kind === 'emp_proj') {
            this.detonateEMP(d, owner, now);
          } else if (d.kind === 'gas_proj') {
            const gFloor = getSupportFloorY(d.x, d.z, d.y + 0.4);
            this.deployables.push({
              id: this.nextDeployableId++,
              kind: 'gas_cloud',
              ownerId: d.ownerId,
              team: d.team,
              heroId: 'clown',
              x: d.x,
              y: gFloor,
              z: d.z,
              vx: 0,
              vy: 0,
              vz: 0,
              yaw: 0,
              hp: 9999,
              maxHp: 9999,
              radius: d.radius,
              expiresAt: now + 6500,
              nextActionAt: now + 220,
              armedAt: now
            });
            this.broadcast({
              type: 'skill_fx',
              casterId: d.ownerId,
              heroId: 'clown',
              slot: 'e',
              kind: 'gas_burst',
              pos: [d.x, gFloor + 0.8, d.z],
              radius: d.radius
            });
          } else {
            this.detonateClownBomb(d, owner, now);
          }
          this.deployables.splice(i, 1);
        }
        continue;
      }

      if (now >= d.expiresAt || d.hp <= 0) {
        this.deployables.splice(i, 1);
        continue;
      }

      // MING GAY KING Shadow Decoy Runner: sprints forward at 6.8 m/s until hitting a wall or expiring
      if (d.kind === 'decoy') {
        const nextX = d.x + d.vx * dt;
        const nextZ = d.z + d.vz * dt;
        const pushed = resolveBotHorizontalCollision(nextX, d.y, nextZ, 0.36);
        if (Math.hypot(pushed.x - nextX, pushed.z - nextZ) > 0.08) {
          d.vx = 0;
          d.vz = 0;
        }
        d.x = pushed.x;
        d.z = pushed.z;
        d.y = getSupportFloorY(d.x, d.z, d.y);
        continue;
      }

      // Pulse Sonar Dart: reveals enemies & marks them Analyzed (+12% Pulse dmg + Railgun refund) within 18m
      if (d.kind === 'sonar' && now >= d.nextActionAt) {
        d.nextActionAt = now + 1500;
        this.broadcast({
          type: 'skill_fx',
          casterId: d.ownerId,
          heroId: 'pulse',
          slot: 'q',
          kind: 'sonar_pulse',
          pos: [d.x, d.y, d.z],
          radius: d.radius
        });
        for (const c of this.combatants.values()) {
          if (!c.alive || this.isDeployableFriendly(d, c)) continue;
          const dist = Math.hypot(c.x - d.x, c.y + 1.0 - d.y, c.z - d.z);
          if (dist <= d.radius) {
            this.revealTargetFor(c, d.ownerId, d.team, now + 1850);
            this.markAnalyzedFor(c, d.ownerId, d.team, now + 2000);
          }
        }
        continue;
      }

      // Spark Auto-Sentry: prioritizes Spark's recently damaged target; fires faster near Spark (300ms) or Overclocked (190ms)!
      if (d.kind === 'sentry' && owner && now >= d.nextActionAt) {
        const origin: Vec3Tuple = [d.x, d.y + 0.78, d.z];
        const canSeeTarget = (c: ServerCombatant): number | null => {
          if (!c.alive || this.isDeployableFriendly(d, c) || c.cloakUntil > now) return null;
          if (this.isInsideAnySmoke(c)) return null;
          const targetPt: Vec3Tuple = [c.x, c.y + 1.1, c.z];
          const dist = Math.hypot(c.x - d.x, c.y + 1.0 - origin[1], c.z - d.z);
          if (
            dist <= d.radius &&
            hasArenaLineOfSight(origin, targetPt) &&
            !this.isLineBlockedBySmoke(origin, targetPt) &&
            !this.isLineBlockedByEnemyBarricade(origin, targetPt, owner)
          ) {
            return dist;
          }
          return null;
        };

        let bestTarget: ServerCombatant | null = null;
        if (owner.sparkFocusedTargetId && owner.sparkFocusedUntil > now) {
          const focused = this.combatants.get(owner.sparkFocusedTargetId);
          if (focused && canSeeTarget(focused) !== null) {
            bestTarget = focused;
          }
        }
        if (!bestTarget) {
          let bestDist = d.radius;
          for (const c of this.combatants.values()) {
            const dist = canSeeTarget(c);
            if (dist !== null && dist <= bestDist) {
              bestDist = dist;
              bestTarget = c;
            }
          }
        }
        if (bestTarget) {
          const fireInterval = d.overclocked ? 190 : this.isNearOwnSentry(owner) ? 300 : 380;
          d.nextActionAt = now + fireInterval;
          const dx = bestTarget.x - d.x;
          const dz = bestTarget.z - d.z;
          d.yaw = Math.atan2(-dx, -dz);
          const hitPt: Vec3Tuple = [bestTarget.x, bestTarget.y + 1.05, bestTarget.z];
          this.broadcast({
            type: 'skill_fx',
            casterId: d.ownerId,
            heroId: 'spark',
            slot: 'q',
            kind: 'sentry_fire',
            pos: origin,
            targetPos: hitPt
          });
          this.broadcast({
            type: 'shot_fx',
            shooterId: `sentry_${d.id}`,
            weaponId: 'mp5k',
            muzzle: origin,
            impacts: [{ point: hitPt, normal: [0, 1, 0], flesh: true }]
          });
          this.applyCombatDamage(owner, bestTarget.id, 12, 'torso', 'SENTRY', origin, now);
          if (bestTarget.isBot && bestTarget.alive) {
            bestTarget.botThreatSentryId = d.id;
          }
        } else {
          d.nextActionAt = now + 180;
        }
        continue;
      }

      // Spark Proximity Mine + Laser Tripwire (2 armed mines <= 8.0m with LOS link together!)
      if (d.kind === 'mine' && owner && now >= d.armedAt) {
        // Maintain live Laser Tripwire link to partner armed mine of the same Spark
        let partner: ServerDeployable | undefined;
        for (const other of this.deployables) {
          if (
            other.id !== d.id &&
            other.kind === 'mine' &&
            other.ownerId === d.ownerId &&
            other.hp > 0 &&
            now >= other.armedAt
          ) {
            const pairDist = Math.hypot(other.x - d.x, other.y - d.y, other.z - d.z);
            if (
              pairDist <= 8.0 &&
              hasArenaLineOfSight([d.x, d.y + 0.35, d.z], [other.x, other.y + 0.35, other.z])
            ) {
              partner = other;
              break;
            }
          }
        }
        d.linkedId = partner ? partner.id : undefined;

        const mineEye: Vec3Tuple = [d.x, d.y + 0.35, d.z];
        let triggered = false;
        let tripwireTriggered = false;
        for (const c of this.combatants.values()) {
          if (!c.alive || this.isDeployableFriendly(d, c)) continue;
          if (Math.abs(c.y - d.y) <= 2.2) {
            const dist = Math.hypot(c.x - d.x, c.y + 0.5 - d.y, c.z - d.z);
            if (dist <= d.radius && hasArenaLineOfSight(mineEye, [c.x, c.y + 0.9, c.z])) {
              triggered = true;
              break;
            }
          }
          if (partner && d.id < partner.id) {
            const segDist = pointToSegmentDist(
              [c.x, c.y + 0.85, c.z],
              [d.x, d.y + 0.45, d.z],
              [partner.x, partner.y + 0.45, partner.z]
            );
            if (segDist < 0.75) {
              triggered = true;
              tripwireTriggered = true;
              break;
            }
          }
        }
        if (triggered) {
          this.detonateSparkMine(d, owner, now, tripwireTriggered ? 'tripwire_blast' : 'mine_blast');
          d.hp = 0;
          if (tripwireTriggered && partner && partner.hp > 0) {
            this.detonateSparkMine(partner, owner, now, 'tripwire_blast');
            partner.hp = 0;
          }
          this.deployables.splice(i, 1);
        }
        continue;
      }

      // MING THE CLOWN Jack-in-the-Box: pops when an enemy gets within 4.2m (with LOS) -> 50 dmg + launch!
      if (d.kind === 'jackbox' && owner && now >= d.armedAt) {
        const boxEye: Vec3Tuple = [d.x, d.y + 0.45, d.z];
        let triggered = false;
        for (const c of this.combatants.values()) {
          if (!c.alive || this.isDeployableFriendly(d, c)) continue;
          if (Math.abs(c.y - d.y) > 2.4) continue;
          const dist = Math.hypot(c.x - d.x, c.y + 0.6 - d.y, c.z - d.z);
          if (dist <= d.radius && hasArenaLineOfSight(boxEye, [c.x, c.y + 0.9, c.z])) {
            triggered = true;
            break;
          }
        }
        if (triggered) {
          this.detonateJackbox(d, owner, now);
          d.hp = 0;
          this.deployables.splice(i, 1);
        }
        continue;
      }

      // MING THE CLOWN Laughing Gas Cloud: 9 dmg/0.5s + slow to enemies; +5 HP/0.5s heal to owner & TDM allies!
      if (d.kind === 'gas_cloud' && now >= d.nextActionAt) {
        d.nextActionAt = now + 500;
        const center: Vec3Tuple = [d.x, d.y + 0.85, d.z];
        for (const c of this.combatants.values()) {
          if (!c.alive || Math.abs(c.y - d.y) > 3.0) continue;
          const dist = Math.hypot(c.x - d.x, c.z - d.z);
          if (dist > d.radius) continue;
          if (this.isDeployableFriendly(d, c)) {
            c.hp = Math.min(FFA_CONFIG.MAX_HP, c.hp + 5);
          } else if (owner) {
            c.slowedUntil = Math.max(c.slowedUntil, now + 700);
            this.applyCombatDamage(owner, c.id, 9, 'torso', 'LAUGH GAS', center, now);
          }
        }
        continue;
      }

      // Spark Orbital Barrage: 9m plasma sky-beam smoothly tracking closest enemy within 12m at 3.2 m/s!
      if (d.kind === 'orbital' && owner) {
        let nearestEnemy: ServerCombatant | null = null;
        let nearestDist = 12.0;
        for (const c of this.combatants.values()) {
          if (!c.alive || this.isDeployableFriendly(d, c)) continue;
          const hd = Math.hypot(c.x - d.x, c.z - d.z);
          if (hd < nearestDist) {
            nearestDist = hd;
            nearestEnemy = c;
          }
        }
        if (nearestEnemy && nearestDist > 0.35) {
          const step = Math.min(nearestDist, 3.2 * dt);
          d.x += ((nearestEnemy.x - d.x) / nearestDist) * step;
          d.z += ((nearestEnemy.z - d.z) / nearestDist) * step;
          d.y = getSupportFloorY(d.x, d.z, d.y + 1.0);
        }

        if (now >= d.nextActionAt) {
          d.nextActionAt = now + 400;
          const center: Vec3Tuple = [d.x, d.y + 1.0, d.z];
          for (const c of this.combatants.values()) {
            if (!c.alive || this.isDeployableFriendly(d, c)) continue;
            const horizDist = Math.hypot(c.x - d.x, c.z - d.z);
            if (horizDist <= d.radius) {
              const skyBlocked = rayIntersectArena([c.x, c.y + 1.5, c.z], [0, 1, 0], 18);
              if (skyBlocked) continue;
              const falloff = Math.max(0.5, 1 - horizDist / d.radius);
              this.applyCombatDamage(owner, c.id, Math.round(34 * falloff), 'torso', 'ORBITAL', center, now);
            }
          }
        }
      }
    }
  }

  private detonateSparkMine(
    d: ServerDeployable,
    owner: ServerCombatant,
    now: number,
    kind: 'mine_blast' | 'tripwire_blast'
  ): void {
    const mineEye: Vec3Tuple = [d.x, d.y + 0.35, d.z];
    const center: Vec3Tuple = [d.x, d.y + 0.25, d.z];
    this.broadcast({
      type: 'skill_fx',
      casterId: d.ownerId,
      heroId: 'spark',
      slot: 'e',
      kind,
      pos: center,
      radius: 4.5
    });
    for (const c of this.combatants.values()) {
      if (!c.alive || this.isDeployableFriendly(d, c)) continue;
      if (Math.abs(c.y - d.y) > 2.2) continue;
      const dist = Math.hypot(c.x - d.x, c.y + 0.8 - d.y, c.z - d.z);
      if (dist <= 4.5 && hasArenaLineOfSight(mineEye, [c.x, c.y + 0.9, c.z])) {
        this.revealTargetFor(c, d.ownerId, d.team, now + 4500);
        // Arc Tether Slow: slows enemies hit by Mine / Laser Tripwire for 2.0s!
        c.slowedUntil = Math.max(c.slowedUntil, now + 2000);
        const falloff = Math.max(0.45, 1 - dist / 4.5);
        this.applyCombatDamage(
          owner,
          c.id,
          Math.round(75 * falloff),
          'torso',
          kind === 'tripwire_blast' ? 'TRIPWIRE' : 'MINE',
          center,
          now
        );
      }
    }
  }

  private detonateJackbox(d: ServerDeployable, owner: ServerCombatant, now: number): void {
    const boxEye: Vec3Tuple = [d.x, d.y + 0.45, d.z];
    const center: Vec3Tuple = [d.x, d.y + 0.4, d.z];
    this.broadcast({
      type: 'skill_fx',
      casterId: d.ownerId,
      heroId: 'clown',
      slot: 'q',
      kind: 'jackbox_pop',
      pos: center,
      radius: 4.6
    });
    for (const c of this.combatants.values()) {
      if (!c.alive || this.isDeployableFriendly(d, c) || now < c.spawnProtectedUntil) continue;
      if (Math.abs(c.y - d.y) > 2.6) continue;
      const dx = c.x - d.x;
      const dz = c.z - d.z;
      const dist = Math.hypot(dx, c.y + 0.7 - d.y, dz);
      if (dist <= 4.6 && hasArenaLineOfSight(boxEye, [c.x, c.y + 0.9, c.z])) {
        const hDist = Math.hypot(dx, dz) || 1;
        const pushVec: Vec3Tuple = [(dx / hDist) * 8.5, 11.5, (dz / hDist) * 8.5];
        c.slowedUntil = Math.max(c.slowedUntil, now + 2000);
        c.lastLeapAt = now;
        if (!c.isBot) {
          const cws = this.sockets.get(c.id);
          if (cws) this.sendTo(cws, { type: 'status_effect', kind: 'knockback', vec: pushVec });
        } else {
          const pushed = resolveBotHorizontalCollision(c.x + (dx / hDist) * 2.2, c.y + 1.5, c.z + (dz / hDist) * 2.2);
          c.x = pushed.x;
          c.z = pushed.z;
          c.y = Math.min(7.5, c.y + 2.4);
          c.vy = 6.0;
        }
        this.applyCombatDamage(owner, c.id, 50, 'torso', 'JACKBOX', center, now);
      }
    }
  }

  private detonateClownBomb(d: ServerDeployable, owner: ServerCombatant | undefined, now: number): void {
    const center: Vec3Tuple = [d.x, d.y + 0.35, d.z];
    this.broadcast({
      type: 'skill_fx',
      casterId: d.ownerId,
      heroId: 'clown',
      slot: 'f',
      kind: 'clown_bomb_blast',
      pos: center,
      radius: d.radius
    });
    if (!owner) return;
    for (const c of this.combatants.values()) {
      if (!c.alive || this.isDeployableFriendly(d, c) || now < c.spawnProtectedUntil) continue;
      const dx = c.x - d.x;
      const dz = c.z - d.z;
      const dist = Math.hypot(dx, c.y + 0.8 - d.y, dz);
      if (dist <= d.radius && hasArenaLineOfSight(center, [c.x, c.y + 0.9, c.z])) {
        const falloff = Math.max(0.5, 1 - dist / d.radius);
        const hDist = Math.hypot(dx, dz) || 1;
        if (!c.isBot) {
          const cws = this.sockets.get(c.id);
          if (cws) {
            this.sendTo(cws, {
              type: 'status_effect',
              kind: 'knockback',
              vec: [(dx / hDist) * 9.5, 5.2, (dz / hDist) * 9.5]
            });
          }
        }
        this.applyCombatDamage(owner, c.id, Math.round(45 * falloff), 'torso', 'CLOWN BOMB', center, now);
      }
    }
  }

  private detonateFlashbang(d: ServerDeployable, now: number, isPopFlash = false): void {
    const pos: Vec3Tuple = [d.x, d.y + 0.25, d.z];
    this.broadcast({
      type: 'skill_fx',
      casterId: d.ownerId,
      heroId: 'vanguard',
      slot: 'e',
      kind: 'flash_bang',
      pos,
      radius: d.radius
    });

    const directDur = isPopFlash ? 3000 : 2500;
    const glancDur = isPopFlash ? 1750 : 1350;

    for (const c of this.combatants.values()) {
      // Skip TDM teammates, but allow self-flash if the thrower looks straight at their own flashbang!
      const isTdmAlly =
        this.settings.mode === 'tdm' && d.team !== 'none' && c.team === d.team && c.id !== d.ownerId;
      if (!c.alive || isTdmAlly || now < c.spawnProtectedUntil) continue;
      const eye: Vec3Tuple = [c.x, c.y + 1.55, c.z];
      const dx = pos[0] - eye[0];
      const dy = pos[1] - eye[1];
      const dz = pos[2] - eye[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist > d.radius || !hasArenaLineOfSight(eye, pos)) continue;

      const fx = -Math.sin(c.yaw) * Math.cos(c.pitch);
      const fy = Math.sin(c.pitch);
      const fz = -Math.cos(c.yaw) * Math.cos(c.pitch);
      const dot = (dx * fx + dy * fy + dz * fz) / Math.max(0.1, dist);

      const isSelf = c.id === d.ownerId;
      if (isSelf) {
        if (dot > 0.35) {
          const durationMs = Math.round(directDur * 0.65);
          c.flashedUntil = Math.max(c.flashedUntil, now + durationMs);
          if (!c.isBot) {
            const ws = this.sockets.get(c.id);
            if (ws) {
              this.sendTo(ws, { type: 'status_effect', kind: 'flash', durationMs, intensity: 0.85 });
            }
          }
        }
      } else if (dot > 0.2 || dist < 5.5) {
        const durationMs = dot > 0.35 ? directDur : glancDur;
        c.flashedUntil = Math.max(c.flashedUntil, now + durationMs);
        if (!c.isBot) {
          const ws = this.sockets.get(c.id);
          if (ws) {
            this.sendTo(ws, { type: 'status_effect', kind: 'flash', durationMs, intensity: dot > 0.35 ? 1 : 0.7 });
          }
        }
      }
    }
  }

  private detonateEMP(d: ServerDeployable, owner: ServerCombatant | undefined, now: number): void {
    const pos: Vec3Tuple = [d.x, d.y + 0.3, d.z];
    this.broadcast({
      type: 'skill_fx',
      casterId: d.ownerId,
      heroId: 'pulse',
      slot: 'e',
      kind: 'emp_blast',
      pos,
      radius: d.radius
    });

    let disruptedCount = 0;

    // Destroy all enemy shields, domes, turrets, mines, smoke, decoys, and sonar within 6m
    for (let j = this.deployables.length - 1; j >= 0; j--) {
      const other = this.deployables[j];
      if (other.id === d.id || other.ownerId === d.ownerId) continue;
      if (this.settings.mode === 'tdm' && d.team !== 'none' && other.team === d.team) continue;
      if (
        other.kind === 'orbital' ||
        other.kind === 'flash_proj' ||
        other.kind === 'emp_proj' ||
        other.kind === 'gas_proj' ||
        other.kind === 'clown_bomb'
      ) {
        continue;
      }
      const dist = Math.hypot(other.x - d.x, other.y - d.y, other.z - d.z);
      if (dist <= d.radius + 1.5) {
        this.deployables.splice(j, 1);
        disruptedCount++;
      }
    }

    // Silence enemy skills, strip armor & trigger HUD/radar glitch for 4s
    for (const c of this.combatants.values()) {
      if (!c.alive || this.isDeployableFriendly(d, c) || now < c.spawnProtectedUntil) continue;
      const dist = Math.hypot(c.x - d.x, c.y + 0.8 - d.y, c.z - d.z);
      if (dist > d.radius) continue;

      c.silencedUntil = Math.max(c.silencedUntil, now + 4000);
      c.cloakUntil = 0;
      c.nanoRepairAt = 0;
      c.shadowStepAt = 0;
      if (c.armor > 0) {
        c.armor = Math.max(0, c.armor - 25);
        disruptedCount++;
      }

      if (!c.isBot) {
        const ws = this.sockets.get(c.id);
        if (ws) this.sendTo(ws, { type: 'status_effect', kind: 'emp', durationMs: 4000 });
      }
      if (owner) {
        this.applyCombatDamage(owner, c.id, 18, 'torso', 'EMP', pos, now);
      }
    }

    // Pulse EMP Reward on Disrupt: -4.0s CD & +8% Ult charge per disrupt (max +16% per grenade)
    if (owner && disruptedCount > 0) {
      owner.eReadyAt = Math.max(now, owner.eReadyAt - 4000);
      this.addUltCharge(owner, Math.min(16, disruptedCount * 8));
    }
  }

  private completeReload(c: ServerCombatant, now: number): void {
    const wId = c.reloadingWeapon;
    c.reloadingUntil = 0;
    c.reloadingWeapon = null;
    if (!wId) return;

    const def = WEAPONS[wId];
    if (wId === c.primaryWeapon) {
      if (def.shellReloadMs) {
        // M870 shell-by-shell reload (+1 shell per cycle, continues until full or empty reserve)
        if (c.primaryAmmo < def.magSize && c.primaryReserve > 0) {
          c.primaryAmmo++;
          c.primaryReserve--;
        }
        if (c.primaryAmmo < def.magSize && c.primaryReserve > 0) {
          const speedBonus = this.getReloadSpeedBonus(c, now);
          c.reloadingUntil = now + Math.round(def.shellReloadMs / speedBonus);
          c.reloadingWeapon = wId;
        }
      } else {
        const need = def.magSize - c.primaryAmmo;
        const take = Math.min(need, c.primaryReserve);
        c.primaryAmmo += take;
        c.primaryReserve -= take;
      }
    } else if (wId === 'p250') {
      const need = def.magSize - c.pistolAmmo;
      const take = Math.min(need, c.pistolReserve);
      c.pistolAmmo += take;
      c.pistolReserve -= take;
    }

    if (!c.isBot) {
      const ws = this.sockets.get(c.id);
      if (ws) this.sendAmmoSync(ws, c);
    }
  }

  private respawnCombatant(c: ServerCombatant): void {
    const now = Date.now();
    const spawn = c.practiceLane
      ? { x: c.practiceLane.baseX, y: c.practiceLane.baseY, z: c.practiceLane.baseZ, yaw: c.practiceLane.yaw }
      : this.settings.mode === 'practice' && !c.isBot
        ? { x: 0, y: 0.08, z: 16.5, yaw: 0 }
        : this.selectSafeFFASpawn(c.id, c.team);
    c.heroId = c.pendingHeroId;
    c.alive = true;
    c.hp = FFA_CONFIG.MAX_HP;
    c.armor = this.getBaseMaxArmor(c.heroId);
    c.x = spawn.x;
    c.y = spawn.y;
    c.z = spawn.z;
    c.vy = 0;
    c.yaw = spawn.yaw;
    c.pitch = 0;
    c.crouching = false;
    c.hovering = false;
    c.slot = 'primary';
    c.railgunShots = 0;
    c.railgunRefundCount = 0;
    c.silencedUntil = 0;
    c.slowedUntil = 0;
    c.flashedUntil = 0;
    c.cloakUntil = 0;
    c.adrenalineUntil = 0;
    c.overdriveUntil = 0;
    c.overdriveStartMs = 0;
    c.phantomHuntUntil = 0;
    c.revealedBy.clear();
    c.analyzedBy.clear();
    c.nanoRepairAt = 0;
    c.absorbGained = 0;
    c.shadowStepAt = 0;
    c.shadowStepTarget = null;
    c.shadowAnchorPos = null;
    c.shadowAnchorUntil = 0;
    c.grappleTarget = null;
    c.grappleUntil = 0;
    c.lastDashAt = 0;
    c.lastLeapAt = 0;
    c.hoverUntil = 0;
    c.airborneSinceMs = 0;
    c.bloodlustUntil = 0;
    c.activeFlashId = null;
    c.reactiveShieldUntil = 0;
    c.sparkFocusedTargetId = null;
    c.sparkFocusedUntil = 0;
    c.clownFiestaUntil = 0;
    c.spawnProtectedUntil = c.practiceLane ? 0 : now + FFA_CONFIG.SPAWN_PROTECTION_MS;
    c.posHistory = [{ time: now, x: spawn.x, y: spawn.y, z: spawn.z, yaw: spawn.yaw, crouching: false }];
    c.qCharges = HEROES[c.heroId].skills.q.maxCharges;
    // NOTE: c.ultCharge PERSISTS across deaths!

    this.equipPrimaryFresh(c, c.pendingPrimaryWeapon);
    c.pistolAmmo = WEAPONS.p250.magSize;
    c.pistolReserve = WEAPONS.p250.reserveAmmo;

    c.botState = 'PATROL';
    c.botPath = [];
    c.botPathIdx = 0;
    c.botTargetId = null;
    c.botThreatSentryId = null;

    if (!c.isBot) {
      const ws = this.sockets.get(c.id);
      if (ws) {
        this.sendTo(ws, {
          type: 'respawned',
          heroId: c.heroId,
          x: c.x,
          y: c.y,
          z: c.z,
          yaw: c.yaw,
          hp: c.hp,
          armor: c.armor,
          primaryWeapon: c.primaryWeapon,
          primaryAmmo: c.primaryAmmo,
          primaryReserve: c.primaryReserve,
          pistolAmmo: c.pistolAmmo,
          pistolReserve: c.pistolReserve
        });
      }
    }
  }

  private stepBots(dt: number, now: number): void {
    const diffMult = this.getBotDifficultyMult();
    for (const bot of this.combatants.values()) {
      if (!bot.isBot || !bot.alive) continue;

      // Practice Firing Range Target Dummies: stationary or smooth strafing, never shooting back!
      if (bot.practiceLane) {
        const lane = bot.practiceLane;
        if (lane.strafeAmp > 0) {
          const t = (now / 1000) * lane.strafeSpeed + lane.phase;
          bot.x = lane.baseX + Math.sin(t) * lane.strafeAmp;
          bot.sprinting = Math.abs(Math.cos(t)) > 0.6;
        } else {
          bot.x = lane.baseX;
          bot.sprinting = false;
        }
        bot.y = lane.baseY;
        bot.z = lane.baseZ;
        bot.yaw = lane.yaw;
        bot.pitch = 0;
        continue;
      }

      // Flashed AI bots stop targeting and stumble blindly!
      const isFlashed = bot.flashedUntil > now;
      let visibleEnemy: ServerCombatant | null = null;
      if (isFlashed) {
        bot.botTargetId = null;
      } else if (now >= bot.botScanAt) {
        bot.botScanAt = now + 200 + Math.random() * 80;
        visibleEnemy = this.findVisibleEnemyForBot(bot, now);
        if (visibleEnemy) {
          if (bot.botTargetId !== visibleEnemy.id) {
            bot.botTargetId = visibleEnemy.id;
            bot.botReactionUntil = now + diffMult.reactionBase + Math.random() * 180;
            bot.botBurstLeft =
              bot.primaryWeapon === 'awp' || bot.primaryWeapon === 'm870' ? 1 : 3 + Math.floor(Math.random() * 4);
          }
        } else {
          bot.botTargetId = null;
        }
      } else if (bot.botTargetId) {
        const cand = this.combatants.get(bot.botTargetId);
        if (
          cand &&
          cand.alive &&
          cand.cloakUntil <= now &&
          !this.isInsideAnySmoke(cand) &&
          !this.isLineBlockedBySmoke([bot.x, bot.y + 1.5, bot.z], [cand.x, cand.y + 1.32, cand.z]) &&
          this.canBotSee(bot, cand, 46)
        ) {
          visibleEnemy = cand;
        } else {
          bot.botTargetId = null;
        }
      }

      // Check if an enemy Spark Auto-Sentry is shooting this bot (or visible nearby when patrolling)
      const threatSentry = isFlashed ? null : this.findEnemySentryForBot(bot);

      if (bot.botState === 'TAKE_COVER') {
        if (now >= bot.botCoverUntil || bot.botPathIdx >= bot.botPath.length) {
          bot.botState = visibleEnemy ? 'STRAFE' : 'PATROL';
        }
      } else if (visibleEnemy) {
        const dist = Math.hypot(visibleEnemy.x - bot.x, visibleEnemy.z - bot.z);
        bot.botState = dist < 24 ? 'STRAFE' : 'ENGAGE';
      } else {
        bot.botState = 'PATROL';
      }

      const activeWeaponId: WeaponId = bot.railgunShots > 0 ? 'railgun' : bot.primaryWeapon;
      const wDef = WEAPONS[activeWeaponId];
      const slowMult = (bot.slowedUntil > now ? 0.7 : 1.0) * (this.isInsideEnemyDome(bot) ? 0.75 : 1.0);
      const buffMult =
        (bot.adrenalineUntil > now || bot.clownFiestaUntil > now ? 1.25 : bot.phantomHuntUntil > now ? 1.2 : 1.0) *
        (bot.bloodlustUntil > now ? 1.15 : 1.0);
      let moveX = 0;
      let moveZ = 0;
      let speed = 5.0 * wDef.moveSpeedMult * slowMult * buffMult;

      if (bot.botState === 'PATROL' || bot.botState === 'TAKE_COVER') {
        speed = (bot.botState === 'TAKE_COVER' ? 5.9 : 5.0) * wDef.moveSpeedMult * slowMult * buffMult;

        // Opportunistic Energy Orb / Medkit / Armor Pack seeking!
        const pickupTarget = this.findBotPickupTarget(bot, now);
        if (pickupTarget) {
          const pdx = pickupTarget[0] - bot.x;
          const pdz = pickupTarget[2] - bot.z;
          const pd = Math.hypot(pdx, pdz);
          if (pd > 0.35) {
            moveX = pdx / pd;
            moveZ = pdz / pd;
            bot.yaw = this.lerpAngle(bot.yaw, Math.atan2(-moveX, -moveZ), dt * 8.0);
            bot.pitch *= Math.max(0, 1 - dt * 6);
          }
        } else {
          if (bot.botPath.length === 0 || bot.botPathIdx >= bot.botPath.length) {
            const startId = findNearestNavId(bot.x, bot.y, bot.z);
            const pool = Math.random() < 0.28 ? NAV_WAYPOINTS.filter((w) => w.isElevated) : NAV_WAYPOINTS;
            const goal = pool[Math.floor(Math.random() * pool.length)];
            bot.botPath = findNavPath(startId, goal.id);
            bot.botPathIdx = bot.botPath.length > 1 ? 1 : 0;
          }

          const wp = NAV_MAP.get(bot.botPath[bot.botPathIdx]);
          if (wp) {
            const dx = wp.x - bot.x;
            const dz = wp.z - bot.z;
            const d = Math.hypot(dx, dz);
            if (d < 1.3) bot.botPathIdx++;
            else {
              moveX = dx / d;
              moveZ = dz / d;
              bot.yaw = this.lerpAngle(bot.yaw, Math.atan2(-moveX, -moveZ), dt * 7.5);
              bot.pitch *= Math.max(0, 1 - dt * 6);
            }
          }
        }

        // Patrol / defensive hero skills (Spectre Cloak, Spark Mine/Grapple, Aegis Repair, Pulse Leap/Sonar, Spectre Phantom Hunt)
        if (!isFlashed && now >= bot.botNextSkillAt && bot.silencedUntil <= now) {
          this.useBotPatrolSkill(bot, now);
        }

        // Turn and destroy enemy Spark Auto-Sentry if taking fire from it!
        if (threatSentry && !visibleEnemy) {
          const sdx = threatSentry.x - bot.x;
          const sdy = threatSentry.y + 0.55 - (bot.y + 1.5);
          const sdz = threatSentry.z - bot.z;
          const shDist = Math.hypot(sdx, sdz) || 1;
          bot.yaw = this.lerpAngle(bot.yaw, Math.atan2(-sdx, -sdz), dt * 11.0);
          bot.pitch = Math.max(-0.9, Math.min(0.9, Math.atan2(sdy, shDist)));

          // Pulse bots prioritize EMP against enemy turrets!
          if (bot.heroId === 'pulse' && now >= bot.eReadyAt && bot.silencedUntil <= now && shDist < 19) {
            this.handleCastSkill(
              bot,
              'e',
              [bot.x, bot.y + 1.5, bot.z],
              [sdx / shDist, Math.max(-0.25, Math.min(0.35, sdy / shDist)), sdz / shDist],
              undefined,
              now
            );
            bot.botNextSkillAt = now + 3200;
          } else if (bot.reloadingUntil <= now && now - bot.lastFireMs >= Math.max(wDef.fireIntervalMs, 130)) {
            if (bot.railgunShots === 0 && bot.primaryAmmo <= 0) {
              bot.reloadingUntil = now + (WEAPONS[bot.primaryWeapon].shellReloadMs ?? WEAPONS[bot.primaryWeapon].reloadMs);
              bot.reloadingWeapon = bot.primaryWeapon;
              bot.primaryReserve = Math.max(bot.primaryReserve, WEAPONS[bot.primaryWeapon].magSize * 2);
            } else {
              this.fireBotAtPoint(bot, [threatSentry.x, threatSentry.y + 0.55, threatSentry.z], now);
            }
          }
        }

        if (now >= bot.botStuckAt) {
          const moved = Math.hypot(bot.x - bot.botLastCheckX, bot.z - bot.botLastCheckZ);
          bot.botLastCheckX = bot.x;
          bot.botLastCheckZ = bot.z;
          bot.botStuckAt = now + 1150;
          if (moved < 0.5) {
            bot.botPath = [];
            bot.botPathIdx = 0;
          }
        }
      } else if (visibleEnemy) {
        const dx = visibleEnemy.x - bot.x;
        const dy = visibleEnemy.y + 1.2 - (bot.y + 1.5);
        const dz = visibleEnemy.z - bot.z;
        const hDist = Math.hypot(dx, dz) || 1;

        bot.yaw = this.lerpAngle(bot.yaw, Math.atan2(-dx, -dz), dt * 11.5);
        bot.pitch = Math.max(-0.9, Math.min(0.9, Math.atan2(dy, hDist)));

        speed = 4.3 * wDef.moveSpeedMult * slowMult * buffMult;
        if (now >= bot.botStrafeSwitchAt) {
          bot.botStrafeSwitchAt = now + 750 + Math.random() * 1000;
          bot.botStrafeDir = -bot.botStrafeDir;
        }

        const rightX = -dz / hDist;
        const rightZ = dx / hDist;
        moveX = rightX * bot.botStrafeDir;
        moveZ = rightZ * bot.botStrafeDir;

        const idealMax = bot.primaryWeapon === 'm870' ? 9 : bot.primaryWeapon === 'mp5k' ? 15 : 22;
        const idealMin = bot.primaryWeapon === 'awp' ? 14 : 6;
        if (hDist > idealMax) {
          moveX += (dx / hDist) * 0.7;
          moveZ += (dz / hDist) * 0.7;
        } else if (hDist < idealMin) {
          moveX -= (dx / hDist) * 0.55;
          moveZ -= (dz / hDist) * 0.55;
        }
        const mLen = Math.hypot(moveX, moveZ) || 1;
        moveX /= mLen;
        moveZ /= mLen;

        // Contextual full-kit Hero Skills (Q / E / F + Ultimate X at 100%)
        if (now >= bot.botNextSkillAt && bot.silencedUntil <= now) {
          this.useBotCombatSkill(bot, visibleEnemy, hDist, dx, dy, dz, [moveX, 0, moveZ], now);
        }

        // M870 bots interrupt shell-by-shell reload when enemy is close (< 12m) & >= 2 shells ready
        if (
          bot.primaryWeapon === 'm870' &&
          bot.reloadingUntil > now &&
          bot.primaryAmmo >= 2 &&
          hDist < 12
        ) {
          bot.reloadingUntil = 0;
          bot.reloadingWeapon = null;
        }

        if (bot.reloadingUntil <= now && now >= bot.botReactionUntil && now >= bot.botBurstPauseUntil) {
          const overdriveActive = bot.overdriveUntil > now;
          const fiestaActive = bot.clownFiestaUntil > now;
          const botRateMult = overdriveActive
            ? this.getOverdriveFireRateMult(activeWeaponId)
            : fiestaActive
              ? 1.25
              : 1.0;
          const rawInterval = wDef.fireIntervalMs / botRateMult;
          const interval = Math.max(rawInterval, 110);
          if (now - bot.lastFireMs >= interval) {
            if (bot.railgunShots === 0 && !overdriveActive && bot.primaryAmmo <= 0) {
              const pDef = WEAPONS[bot.primaryWeapon];
              bot.reloadingUntil = now + (pDef.shellReloadMs ?? pDef.reloadMs);
              bot.reloadingWeapon = bot.primaryWeapon;
              bot.primaryReserve = Math.max(bot.primaryReserve, pDef.magSize * 2);
            } else {
              this.fireBotWeapon(bot, visibleEnemy, now);
            }
          }
        }
      }

      bot.sprinting = bot.botState === 'PATROL' && Math.hypot(moveX, moveZ) > 0.5 && bot.adrenalineUntil > now;

      bot.x += moveX * speed * dt;
      bot.z += moveZ * speed * dt;
      const pushed = resolveBotHorizontalCollision(bot.x, bot.y, bot.z);
      bot.x = pushed.x;
      bot.z = pushed.z;

      const floorY = getSupportFloorY(bot.x, bot.z, bot.y);
      if (bot.y > floorY + 0.04) {
        bot.vy -= 26 * dt;
        bot.y += bot.vy * dt;
        if (bot.y <= floorY) {
          bot.y = floorY;
          bot.vy = 0;
        }
      } else {
        bot.y = bot.y + (floorY - bot.y) * Math.min(1, dt * 16);
        bot.vy = 0;
      }
    }
  }

  private findBotPickupTarget(bot: ServerCombatant, now: number): Vec3Tuple | null {
    // 1. Seek Health Pack if wounded & nearby on same level
    if (bot.hp < 72) {
      let best: Vec3Tuple | null = null;
      let bestD = 22;
      for (const pk of this.pickups) {
        if (pk.respawnAt !== 0 || pk.kind !== 'health') continue;
        if (Math.abs(pk.y - bot.y) > 2.0) continue;
        const d = Math.hypot(pk.x - bot.x, pk.z - bot.z);
        if (d < bestD && hasArenaLineOfSight([bot.x, bot.y + 1.1, bot.z], [pk.x, pk.y, pk.z])) {
          bestD = d;
          best = [pk.x, pk.y, pk.z];
        }
      }
      if (best) return best;
    }

    // 2. Seek Armor Pack if armor low & nearby
    if (bot.armor < 25) {
      let best: Vec3Tuple | null = null;
      let bestD = 16;
      for (const pk of this.pickups) {
        if (pk.respawnAt !== 0 || pk.kind !== 'armor') continue;
        if (Math.abs(pk.y - bot.y) > 2.0) continue;
        const d = Math.hypot(pk.x - bot.x, pk.z - bot.z);
        if (d < bestD && hasArenaLineOfSight([bot.x, bot.y + 1.1, bot.z], [pk.x, pk.y, pk.z])) {
          bestD = d;
          best = [pk.x, pk.y, pk.z];
        }
      }
      if (best) return best;
    }

    // 3. Seek Energy Orb if ult < 100, not currently ulting & close on same floor
    if (
      bot.ultCharge < 100 &&
      bot.overdriveUntil <= now &&
      bot.phantomHuntUntil <= now &&
      bot.clownFiestaUntil <= now &&
      bot.railgunShots === 0
    ) {
      let best: Vec3Tuple | null = null;
      let bestD = 14;
      for (const o of this.orbs) {
        if (o.respawnAt !== 0) continue;
        if (Math.abs(o.y - (bot.y + 0.85)) > 1.8) continue;
        const d = Math.hypot(o.x - bot.x, o.z - bot.z);
        if (d < bestD && hasArenaLineOfSight([bot.x, bot.y + 1.1, bot.z], [o.x, o.y, o.z])) {
          bestD = d;
          best = [o.x, o.y, o.z];
        }
      }
      if (best) return best;
    }

    return null;
  }

  private findEnemySentryForBot(bot: ServerCombatant): ServerDeployable | null {
    const botEye: Vec3Tuple = [bot.x, bot.y + 1.5, bot.z];
    if (bot.botThreatSentryId !== null) {
      const s = this.deployables.find((d) => d.id === bot.botThreatSentryId && d.kind === 'sentry' && d.hp > 0);
      if (s && !this.isDeployableFriendly(s, bot)) {
        const d = Math.hypot(s.x - bot.x, s.z - bot.z);
        const sPt: Vec3Tuple = [s.x, s.y + 0.55, s.z];
        if (d < 20 && hasArenaLineOfSight(botEye, sPt) && !this.isLineBlockedBySmoke(botEye, sPt)) return s;
      } else {
        bot.botThreatSentryId = null;
      }
    }

    for (const d of this.deployables) {
      if (d.kind !== 'sentry' || this.isDeployableFriendly(d, bot) || d.hp <= 0) continue;
      const dist = Math.hypot(d.x - bot.x, d.z - bot.z);
      const sPt: Vec3Tuple = [d.x, d.y + 0.55, d.z];
      if (dist < 15 && hasArenaLineOfSight(botEye, sPt) && !this.isLineBlockedBySmoke(botEye, sPt)) {
        bot.botThreatSentryId = d.id;
        return d;
      }
    }
    return null;
  }

  private useBotPatrolSkill(bot: ServerCombatant, now: number): void {
    const botEye: Vec3Tuple = [bot.x, bot.y + 1.5, bot.z];
    const fwd: Vec3Tuple = [-Math.sin(bot.yaw), 0, -Math.cos(bot.yaw)];

    if (bot.heroId === 'spectre') {
      if (bot.ultCharge >= 100) {
        this.handleCastSkill(bot, 'x', botEye, fwd, undefined, now);
        bot.botNextSkillAt = now + 5000;
        return;
      }
      if (bot.qCharges > 0 && Math.random() < 0.45) {
        this.handleCastSkill(bot, 'q', botEye, fwd, undefined, now);
        bot.botNextSkillAt = now + 6000;
        return;
      }
    } else if (bot.heroId === 'aegis' && bot.hp < 75 && now >= bot.eReadyAt) {
      this.handleCastSkill(bot, 'e', botEye, fwd, undefined, now);
      bot.botNextSkillAt = now + 4500;
      return;
    } else if (bot.heroId === 'spark') {
      if (now >= bot.eReadyAt && Math.random() < 0.35) {
        this.handleCastSkill(bot, 'e', botEye, fwd, undefined, now);
        bot.botNextSkillAt = now + 5500;
        return;
      }
      if (now >= bot.fReadyAt && bot.y < 1.0 && Math.random() < 0.25) {
        const upDir = normalizeVec3([fwd[0], 0.35, fwd[2]]) ?? fwd;
        this.handleCastSkill(bot, 'f', botEye, upDir, undefined, now);
        bot.botNextSkillAt = now + 6000;
        return;
      }
    } else if (bot.heroId === 'pulse') {
      if (bot.qCharges > 0 && Math.random() < 0.35) {
        this.handleCastSkill(bot, 'q', botEye, fwd, undefined, now);
        bot.botNextSkillAt = now + 6000;
        return;
      }
      if (bot.botState === 'TAKE_COVER' && now >= bot.fReadyAt) {
        this.handleCastSkill(bot, 'f', botEye, fwd, undefined, now);
        bot.botNextSkillAt = now + 5000;
        return;
      }
    } else if (bot.heroId === 'vanguard' && bot.botState === 'TAKE_COVER' && now >= bot.fReadyAt) {
      this.handleCastSkill(bot, 'f', botEye, fwd, undefined, now);
      bot.botNextSkillAt = now + 5000;
      return;
    } else if (bot.heroId === 'clown' && bot.qCharges > 0 && Math.random() < 0.35) {
      this.handleCastSkill(bot, 'q', botEye, fwd, undefined, now);
      bot.botNextSkillAt = now + 6000;
      return;
    }

    bot.botNextSkillAt = now + 2600 + Math.random() * 2400;
  }

  private useBotCombatSkill(
    bot: ServerCombatant,
    enemy: ServerCombatant,
    hDist: number,
    dx: number,
    dy: number,
    dz: number,
    moveDir: Vec3Tuple,
    now: number
  ): void {
    const botEye: Vec3Tuple = [bot.x, bot.y + 1.5, bot.z];
    const aimDir: Vec3Tuple = [dx / hDist, Math.max(-0.35, Math.min(0.35, dy / hDist)), dz / hDist];
    bot.botNextSkillAt = now + 3800 + Math.random() * 3400;

    // 1. Prioritize Ultimate (X) when at 100% and enemy is in effective range
    if (bot.ultCharge >= 100) {
      if (bot.heroId === 'vanguard' && hDist < 28) {
        this.handleCastSkill(bot, 'x', botEye, aimDir, moveDir, now);
        return;
      }
      if (bot.heroId === 'aegis' && (bot.hp < 80 || hDist < 16)) {
        this.handleCastSkill(bot, 'x', botEye, aimDir, moveDir, now);
        return;
      }
      if (bot.heroId === 'spectre') {
        this.handleCastSkill(bot, 'x', botEye, aimDir, moveDir, now);
        return;
      }
      if (bot.heroId === 'pulse' && hDist < 38) {
        this.handleCastSkill(bot, 'x', botEye, aimDir, moveDir, now);
        return;
      }
      if (bot.heroId === 'spark' && hDist >= 5 && hDist < 34) {
        const groundDir = normalizeVec3([enemy.x - bot.x, enemy.y - (bot.y + 1.5), enemy.z - bot.z]) ?? aimDir;
        this.handleCastSkill(bot, 'x', botEye, groundDir, moveDir, now);
        return;
      }
      if (bot.heroId === 'clown' && hDist < 24) {
        this.handleCastSkill(bot, 'x', botEye, aimDir, moveDir, now);
        return;
      }
    }

    // 2. Hero-specific Q / E / F tactical decisions
    if (bot.heroId === 'vanguard') {
      if (now >= bot.eReadyAt && hDist >= 7 && hDist <= 22) {
        const arcDir = normalizeVec3([aimDir[0], aimDir[1] + 0.14, aimDir[2]]) ?? aimDir;
        this.handleCastSkill(bot, 'e', botEye, arcDir, moveDir, now);
      } else if (now >= bot.fReadyAt && (bot.hp < 78 || hDist < 18)) {
        this.handleCastSkill(bot, 'f', botEye, aimDir, moveDir, now);
      } else if (bot.qCharges > 0 && hDist < 20) {
        this.handleCastSkill(bot, 'q', botEye, aimDir, moveDir, now);
      }
    } else if (bot.heroId === 'aegis') {
      if (now >= bot.fReadyAt && hDist < 5.2) {
        this.handleCastSkill(bot, 'f', botEye, aimDir, moveDir, now);
      } else if (now >= bot.eReadyAt && (bot.hp < 72 || bot.armor < 20)) {
        this.handleCastSkill(bot, 'e', botEye, aimDir, moveDir, now);
      } else if (bot.qCharges > 0 && hDist >= 5 && hDist <= 26) {
        this.handleCastSkill(bot, 'q', botEye, aimDir, moveDir, now);
      }
    } else if (bot.heroId === 'spectre') {
      if (now >= bot.eReadyAt && (bot.hp < 68 || hDist < 14)) {
        this.handleCastSkill(bot, 'e', botEye, aimDir, moveDir, now);
      } else if (now >= bot.fReadyAt && hDist >= 9 && hDist <= 22) {
        // Flank shadow-step sideways toward enemy
        const flankDir = normalizeVec3([aimDir[0] * 0.7 + moveDir[0] * 0.65, -0.08, aimDir[2] * 0.7 + moveDir[2] * 0.65]) ?? aimDir;
        this.handleCastSkill(bot, 'f', botEye, flankDir, moveDir, now);
      } else if (bot.qCharges > 0 && bot.hp < 55) {
        this.handleCastSkill(bot, 'q', botEye, aimDir, moveDir, now);
      }
    } else if (bot.heroId === 'pulse') {
      // Check for nearby enemy deployables (Barricade / Sentry / Dome) to EMP!
      const enemyDep = this.deployables.find(
        (d) =>
          d.ownerId !== bot.id &&
          (d.kind === 'barricade' || d.kind === 'sentry' || d.kind === 'dome') &&
          Math.hypot(d.x - bot.x, d.z - bot.z) < 20
      );
      if (now >= bot.eReadyAt && (enemyDep || (hDist >= 6 && hDist <= 20))) {
        const tx = enemyDep ? enemyDep.x : enemy.x;
        const ty = enemyDep ? enemyDep.y + 0.8 : enemy.y + 1.0;
        const tz = enemyDep ? enemyDep.z : enemy.z;
        const empDir = normalizeVec3([tx - bot.x, ty - (bot.y + 1.5) + 0.12, tz - bot.z]) ?? aimDir;
        this.handleCastSkill(bot, 'e', botEye, empDir, moveDir, now);
      } else if (now >= bot.fReadyAt && bot.y < 1.0 && bot.hp < 65) {
        this.handleCastSkill(bot, 'f', botEye, aimDir, moveDir, now);
      } else if (bot.qCharges > 0) {
        this.handleCastSkill(bot, 'q', botEye, aimDir, moveDir, now);
      }
    } else if (bot.heroId === 'spark') {
      if (bot.qCharges > 0 && hDist < 22) {
        this.handleCastSkill(bot, 'q', botEye, aimDir, moveDir, now);
      } else if (now >= bot.eReadyAt && hDist < 12) {
        this.handleCastSkill(bot, 'e', botEye, aimDir, moveDir, now);
      } else if (now >= bot.fReadyAt && hDist > 16) {
        const upDir = normalizeVec3([aimDir[0], 0.28, aimDir[2]]) ?? aimDir;
        this.handleCastSkill(bot, 'f', botEye, upDir, moveDir, now);
      }
    } else if (bot.heroId === 'clown') {
      if (now >= bot.eReadyAt && hDist >= 5 && hDist <= 22) {
        const gasDir = normalizeVec3([aimDir[0], aimDir[1] + 0.14, aimDir[2]]) ?? aimDir;
        this.handleCastSkill(bot, 'e', botEye, gasDir, moveDir, now);
      } else if (now >= bot.fReadyAt && (bot.hp < 65 || hDist < 7.5)) {
        this.handleCastSkill(bot, 'f', botEye, aimDir, moveDir, now);
      } else if (bot.qCharges > 0 && hDist < 14) {
        this.handleCastSkill(bot, 'q', botEye, aimDir, moveDir, now);
      }
    }
  }

  private fireBotWeapon(bot: ServerCombatant, target: ServerCombatant, now: number): void {
    this.fireBotAtPoint(bot, [target.x, target.y + 1.18, target.z], now);
  }

  private fireBotAtPoint(bot: ServerCombatant, targetPos: Vec3Tuple, now: number): void {
    const useRailgun = bot.railgunShots > 0;
    const wId: WeaponId = useRailgun ? 'railgun' : bot.primaryWeapon;
    const wDef = WEAPONS[wId];
    bot.lastFireMs = now;
    bot.spawnProtectedUntil = 0;

    if (useRailgun) {
      bot.railgunShots--;
    } else if (bot.overdriveUntil <= now) {
      bot.primaryAmmo = Math.max(0, bot.primaryAmmo - 1);
    }
    if (bot.cloakUntil > now) bot.cloakUntil = 0;

    bot.botBurstLeft--;
    if (bot.botBurstLeft <= 0) {
      bot.botBurstLeft = wId === 'awp' || wId === 'm870' || useRailgun ? 1 : 3 + Math.floor(Math.random() * 4);
      bot.botBurstPauseUntil = now + (wId === 'awp' || useRailgun ? 380 : 300 + Math.random() * 260);
    }

    const origin: Vec3Tuple = [bot.x, bot.y + 1.5, bot.z];
    const dx = targetPos[0] - origin[0];
    const dy = targetPos[1] - origin[1];
    const dz = targetPos[2] - origin[2];
    const dist = Math.hypot(dx, dy, dz) || 1;
    const baseDir: Vec3Tuple = [dx / dist, dy / dist, dz / dist];
    const spread = (useRailgun ? 0.018 : bot.botSpread) * (0.85 + Math.min(dist / 36, 1.1));

    const dirs: Vec3Tuple[] = [];
    for (let p = 0; p < wDef.pellets; p++) {
      const s = spread + wDef.pelletSpread;
      const n = normalizeVec3([
        baseDir[0] + (Math.random() - 0.5) * 2 * s,
        baseDir[1] + (Math.random() - 0.5) * 1.6 * s,
        baseDir[2] + (Math.random() - 0.5) * 2 * s
      ]);
      if (n) dirs.push(n);
    }
    if (dirs.length > 0) {
      this.processAuthoritativeShot(bot, wId, origin, dirs, now);
    }
  }

  private findVisibleEnemyForBot(bot: ServerCombatant, now: number): ServerCombatant | null {
    let best: ServerCombatant | null = null;
    let bestDist = bot.primaryWeapon === 'm870' ? 24 : 46;
    const fx = -Math.sin(bot.yaw);
    const fz = -Math.cos(bot.yaw);

    for (const c of this.combatants.values()) {
      if (!c.alive || c.id === bot.id || this.isAlly(bot, c)) continue;
      if (c.cloakUntil > now && Math.hypot(c.x - bot.x, c.z - bot.z) > 4.5) continue;
      if (this.isInsideAnySmoke(c)) continue;
      if (this.isLineBlockedBySmoke([bot.x, bot.y + 1.5, bot.z], [c.x, c.y + 1.32, c.z])) continue;

      const dx = c.x - bot.x;
      const dz = c.z - bot.z;
      const dist = Math.hypot(dx, dz);
      if (dist > bestDist) continue;
      if (dist > 9 && (dx * fx + dz * fz) / (dist || 1) < -0.15) continue;
      if (this.canBotSee(bot, c, dist)) {
        bestDist = dist;
        best = c;
      }
    }
    return best;
  }

  private canBotSee(bot: ServerCombatant, target: ServerCombatant, maxDist: number): boolean {
    const a: Vec3Tuple = [bot.x, bot.y + 1.5, bot.z];
    const b: Vec3Tuple = [target.x, target.y + 1.32, target.z];
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    return dist <= maxDist && hasArenaLineOfSight(a, b);
  }

  private lerpAngle(a: number, b: number, maxDelta: number): number {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + Math.max(-maxDelta, Math.min(maxDelta, diff));
  }

  private getScoreLeader(): ServerCombatant | undefined {
    let leader: ServerCombatant | undefined;
    for (const c of this.combatants.values()) {
      if (!leader || c.kills > leader.kills || (c.kills === leader.kills && c.deaths < leader.deaths)) {
        leader = c;
      }
    }
    return leader;
  }

  private finishMatch(winnerId?: string, winnerName?: string, winnerTeam?: TeamId): void {
    this.matchPhase = 'ended';
    this.postMatchTimer = FFA_CONFIG.POST_MATCH_SECONDS;
    this.winnerId = winnerId;
    this.winnerName = winnerName ?? 'Draw';
    this.winnerTeam = winnerTeam;
    this.deployables.length = 0;
  }

  private restartMatch(now: number): void {
    this.matchPhase = 'playing';
    this.timeRemaining = this.settings.mode === 'practice' ? 999 : FFA_CONFIG.MATCH_DURATION_SECONDS;
    this.postMatchTimer = 0;
    this.winnerId = undefined;
    this.winnerName = undefined;
    this.winnerTeam = undefined;
    this.teamScores = { red: 0, blue: 0 };
    this.deployables.length = 0;
    for (const orb of this.orbs) orb.respawnAt = 0;
    for (const p of this.pickups) p.respawnAt = 0;

    for (const c of this.combatants.values()) {
      c.kills = 0;
      c.deaths = 0;
      c.killStreak = 0;
      c.multiKillCount = 0;
      c.ultCharge = 0;
      c.damageUltPool = 0;
      c.lastFireMs = now;
      this.respawnCombatant(c);
    }
  }

  private broadcastSnapshots(now: number): void {
    const basePlayers: NetPlayerState[] = [];
    let anyPerViewerFlags = false;
    for (const c of this.combatants.values()) {
      // Prune expired per-viewer reveal & analyze records
      if (c.revealedBy.size > 0) {
        for (const [k, exp] of c.revealedBy) {
          if (exp <= now) c.revealedBy.delete(k);
        }
        if (c.revealedBy.size > 0) anyPerViewerFlags = true;
      }
      if (c.analyzedBy.size > 0) {
        for (const [k, exp] of c.analyzedBy) {
          if (exp <= now) c.analyzedBy.delete(k);
        }
        if (c.analyzedBy.size > 0) anyPerViewerFlags = true;
      }
      if (c.phantomHuntUntil > now) anyPerViewerFlags = true;

      basePlayers.push({
        id: c.id,
        name: c.name,
        isBot: c.isBot,
        team: c.team,
        heroId: c.heroId,
        alive: c.alive,
        hp: c.hp,
        armor: c.armor,
        kills: c.kills,
        deaths: c.deaths,
        pingMs: c.pingMs,
        x: Math.round(c.x * 100) / 100,
        y: Math.round(c.y * 100) / 100,
        z: Math.round(c.z * 100) / 100,
        yaw: Math.round(c.yaw * 1000) / 1000,
        pitch: Math.round(c.pitch * 1000) / 1000,
        crouching: c.crouching,
        sprinting: c.sprinting,
        sliding: c.alive && c.sliding,
        reloading: c.alive && c.reloadingUntil > now,
        lastMeleeMs: c.lastMeleeMs,
        weaponId: this.getEquippedWeaponId(c),
        lastFireMs: c.lastFireMs,
        cloaked: c.cloakUntil > now,
        inSmoke: this.isInsideAnySmoke(c),
        revealed: false,
        overdrive: c.overdriveUntil > now,
        adrenaline: c.adrenalineUntil > now || c.clownFiestaUntil > now,
        silenced: c.silencedUntil > now,
        slowed: c.slowedUntil > now || this.isInsideEnemyDome(c),
        flashed: c.flashedUntil > now,
        repairing: c.nanoRepairAt > now,
        spawnProtected: c.spawnProtectedUntil > now,
        analyzed: this.isAnalyzedByAnyone(c, now) || undefined,
        absorbing: (c.heroId === 'aegis' && c.nanoRepairAt > now) || undefined,
        hovering: (c.heroId === 'pulse' && c.hovering && c.hoverUntil > now) || undefined,
        lowHpMark: undefined,
        grappleTarget: c.grappleUntil > now && c.grappleTarget ? c.grappleTarget : undefined
      });
    }

    const deployables: NetDeployable[] = this.deployables.map((d) => ({
      id: d.id,
      kind: d.kind,
      ownerId: d.ownerId,
      team: d.team,
      heroId: d.heroId,
      x: Math.round(d.x * 100) / 100,
      y: Math.round(d.y * 100) / 100,
      z: Math.round(d.z * 100) / 100,
      yaw: Math.round(d.yaw * 1000) / 1000,
      hp: Math.max(0, Math.round(d.hp)),
      maxHp: d.maxHp,
      radius: d.radius,
      ttl: Math.max(0, Math.round(((d.expiresAt - now) / 1000) * 10) / 10),
      overclocked: d.overclocked || undefined,
      linkedId: d.linkedId
    }));

    const orbs: NetEnergyOrb[] = this.orbs.map((o) => ({
      id: o.id,
      x: o.x,
      y: o.y,
      z: o.z,
      active: o.respawnAt === 0
    }));

    const pickups: NetPickup[] = this.pickups.map((pk) => ({
      id: pk.id,
      kind: pk.kind,
      x: pk.x,
      y: pk.y,
      z: pk.z,
      active: pk.respawnAt === 0
    }));

    for (const [playerId, ws] of this.sockets) {
      const p = this.combatants.get(playerId);
      const viewerPhantom = Boolean(p && p.phantomHuntUntil > now);
      const viewerPlayers = anyPerViewerFlags
        ? basePlayers.map((bp) => {
            const target = this.combatants.get(bp.id);
            const rev = target ? this.isRevealedTo(target, p, now) : false;
            const ana = target ? this.isAnalyzedBy(target, p, now) : false;
            const lowMark =
              viewerPhantom &&
              Boolean(target && p && target.alive && target.id !== p.id && !this.isAlly(p, target) && target.hp < 45);
            if (!rev && !ana && !lowMark && !bp.analyzed) return bp;
            return {
              ...bp,
              revealed: rev,
              analyzed: ana || undefined,
              lowHpMark: lowMark || undefined
            };
          })
        : basePlayers;

      const msg: ServerMessage = {
        type: 'snapshot',
        serverTime: now,
        mode: this.settings.mode,
        teamScores: this.settings.mode === 'tdm' ? { ...this.teamScores } : undefined,
        matchPhase: this.matchPhase,
        timeRemaining: Math.round(this.timeRemaining * 10) / 10,
        scoreLimit: this.settings.scoreLimit,
        postMatchTimer: Math.round(this.postMatchTimer * 10) / 10,
        winnerId: this.winnerId,
        winnerName: this.winnerName,
        winnerTeam: this.winnerTeam,
        ackSeq: p?.ackSeq,
        players: viewerPlayers,
        deployables,
        orbs,
        pickups,
        localSkills: p ? this.buildLocalSkillState(p, now) : undefined
      };
      this.sendTo(ws, msg);
    }
  }

  private sendAmmoSync(ws: WebSocket, p: ServerCombatant): void {
    this.sendTo(ws, {
      type: 'ammo_sync',
      primaryWeapon: p.primaryWeapon,
      primaryAmmo: p.primaryAmmo,
      primaryReserve: p.primaryReserve,
      pistolAmmo: p.pistolAmmo,
      pistolReserve: p.pistolReserve,
      railgunShots: p.railgunShots,
      reloadingUntil: p.reloadingUntil
    });
  }

  private sendTo(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att?.playerId) {
        this.removePlayerById(att.playerId, true);
      }
    }
  }

  private broadcast(msg: ServerMessage): void {
    const serialized = JSON.stringify(msg);
    let deadIds: string[] | null = null;
    for (const [playerId, ws] of this.sockets) {
      try {
        ws.send(serialized);
      } catch {
        if (!deadIds) deadIds = [];
        deadIds.push(playerId);
      }
    }
    if (deadIds) {
      for (const pid of deadIds) {
        this.removePlayerById(pid, true);
      }
    }
  }

  private reportCountToMatchmaker(force: boolean): void {
    const now = Date.now();
    if (!force && now - this.lastMatchmakerSyncMs < 25_000) return;
    this.lastMatchmakerSyncMs = now;
    const mm = this.env.MATCHMAKER.getByName('global');
    const maxP = this.settings.mode === 'practice' ? 1 : FFA_CONFIG.MAX_PLAYERS;
    this.ctx.waitUntil(
      mm.reportRoomCount(this.roomId, this.getHumanCount(), maxP, this.settings).catch(() => {})
    );
  }
}
