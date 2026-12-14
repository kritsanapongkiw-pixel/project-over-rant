import { HitZone } from './constants';
import { HeroId, SkillSlot } from './heroes';
import { MapPickupKind } from './mapData';
import { Vec3Tuple } from './physicsMath';
import { EquipSlot, PrimaryWeaponId, WeaponId } from './weapons';

export type GameMode = 'ffa' | 'tdm' | 'practice';
export type TeamId = 'red' | 'blue' | 'none';
export type BotDifficulty = 'easy' | 'normal' | 'hard';

export interface RoomSettings {
  mode: GameMode;
  scoreLimit: number;
  botsEnabled: boolean;
  botDifficulty: BotDifficulty;
  isPrivate: boolean;
}

export interface RoomBrowserEntry {
  roomId: string;
  mode: GameMode;
  scoreLimit: number;
  humanCount: number;
  maxPlayers: number;
  botsEnabled: boolean;
  botDifficulty: BotDifficulty;
  updatedAt: number;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  mode: 'ffa',
  scoreLimit: 25,
  botsEnabled: true,
  botDifficulty: 'normal',
  isPrivate: false
};

// ===== CLIENT -> SERVER MESSAGES =====

export interface JoinMsg {
  type: 'join';
  name: string;
  heroId: HeroId;
  primaryWeapon: PrimaryWeaponId;
}

export interface InputStateMsg {
  type: 'input';
  seq: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  sprinting: boolean;
  sliding?: boolean;
  hovering?: boolean;
  slot: EquipSlot;
  ts: number;
}

export interface ShootMsg {
  type: 'shoot';
  seq: number;
  weaponId: WeaponId;
  origin: Vec3Tuple;
  dir: Vec3Tuple;
  pellets?: Vec3Tuple[];
  ts: number;
}

export interface ReloadMsg {
  type: 'reload';
  weaponId: WeaponId;
}

export interface MeleeMsg {
  type: 'melee';
  origin: Vec3Tuple;
  dir: Vec3Tuple;
  heavy: boolean;
  ts: number;
}

export interface CastSkillMsg {
  type: 'cast_skill';
  slot: SkillSlot;
  origin: Vec3Tuple;
  dir: Vec3Tuple;
  moveDir?: Vec3Tuple;
  ts: number;
}

export interface SetLoadoutMsg {
  type: 'set_loadout';
  heroId?: HeroId;
  primaryWeapon?: PrimaryWeaponId;
}

export interface PingMsg {
  type: 'ping';
  clientTime: number;
  rttMs?: number;
}

export interface ChatSendMsg {
  type: 'chat_send';
  text: string;
}

export interface PracticeCmdMsg {
  type: 'practice_cmd';
  action: 'reset_cd' | 'fill_ult' | 'swap_loadout';
  heroId?: HeroId;
  primaryWeapon?: PrimaryWeaponId;
}

export type ClientMessage =
  | JoinMsg
  | InputStateMsg
  | ShootMsg
  | ReloadMsg
  | MeleeMsg
  | CastSkillMsg
  | SetLoadoutMsg
  | PingMsg
  | ChatSendMsg
  | PracticeCmdMsg;

// ===== SERVER -> CLIENT MESSAGES =====

export type DeployableKind =
  | 'barricade'
  | 'dome'
  | 'smoke'
  | 'sonar'
  | 'sentry'
  | 'mine'
  | 'orbital'
  | 'portal'
  | 'decoy'
  | 'flash_proj'
  | 'emp_proj'
  | 'jackbox'
  | 'gas_proj'
  | 'gas_cloud'
  | 'clown_bomb';

export interface NetDeployable {
  id: number;
  kind: DeployableKind;
  ownerId: string;
  team: TeamId;
  heroId: HeroId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  radius: number;
  ttl: number; // Remaining seconds
  overclocked?: boolean;
  linkedId?: number;
}

export interface NetEnergyOrb {
  id: number;
  x: number;
  y: number;
  z: number;
  active: boolean;
}

export interface NetPickup {
  id: number;
  kind: MapPickupKind;
  x: number;
  y: number;
  z: number;
  active: boolean;
}

export interface LocalSkillState {
  qCd: number;
  qCharges: number;
  eCd: number;
  fCd: number;
  ultCharge: number; // 0..100
  silencedMs: number;
  slowedMs: number;
  adrenalineMs: number;
  overdriveMs: number;
  cloakMs: number;
  phantomHuntMs: number;
  railgunShots: number;
  inDome: boolean;
  inEnemyDome: boolean;
  spawnProtectedMs: number;
  qRecastMs: number;
  eRecastMs: number;
  fRecastMs: number;
  hoverMs: number;
  absorbMs: number;
  nearSentry: boolean;
  bloodlustMs: number;
  reactiveShieldMs: number;
  clownFiestaMs: number;
  inGas: boolean;
}

export interface NetPlayerState {
  id: string;
  name: string;
  isBot: boolean;
  team: TeamId;
  heroId: HeroId;
  alive: boolean;
  hp: number;
  armor: number;
  kills: number;
  deaths: number;
  pingMs: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  sprinting: boolean;
  sliding?: boolean;
  reloading?: boolean;
  lastMeleeMs?: number;
  weaponId: WeaponId;
  lastFireMs: number;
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
  analyzed?: boolean;
  absorbing?: boolean;
  hovering?: boolean;
  lowHpMark?: boolean;
  grappleTarget?: Vec3Tuple;
}

export interface WelcomeMsg {
  type: 'welcome';
  playerId: string;
  roomId: string;
  team: TeamId;
  settings: RoomSettings;
  heroId: HeroId;
  serverTime: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  primaryWeapon: PrimaryWeaponId;
  primaryAmmo: number;
  primaryReserve: number;
  pistolAmmo: number;
  pistolReserve: number;
  skills: LocalSkillState;
}

export interface SnapshotMsg {
  type: 'snapshot';
  serverTime: number;
  mode: GameMode;
  teamScores?: { red: number; blue: number };
  matchPhase: 'playing' | 'ended';
  timeRemaining: number;
  scoreLimit: number;
  postMatchTimer: number;
  winnerId?: string;
  winnerName?: string;
  winnerTeam?: TeamId;
  ackSeq?: number;
  players: NetPlayerState[];
  deployables: NetDeployable[];
  orbs: NetEnergyOrb[];
  pickups: NetPickup[];
  localSkills?: LocalSkillState;
}

export interface ShotFxImpact {
  point: Vec3Tuple;
  normal: Vec3Tuple;
  flesh: boolean;
}

export interface ShotFxMsg {
  type: 'shot_fx';
  shooterId: string;
  weaponId: WeaponId;
  muzzle: Vec3Tuple;
  impacts: ShotFxImpact[];
  piercing?: boolean;
}

export interface SkillFxMsg {
  type: 'skill_fx';
  casterId: string;
  heroId: HeroId;
  slot: SkillSlot;
  kind:
    | 'dash'
    | 'flash_bang'
    | 'adrenaline'
    | 'overdrive'
    | 'barricade'
    | 'nano_repair'
    | 'shockwave'
    | 'dome'
    | 'cloak'
    | 'cloak_break'
    | 'smoke'
    | 'shadow_step'
    | 'phantom_hunt'
    | 'sonar_pulse'
    | 'emp_blast'
    | 'thruster_leap'
    | 'railgun_equip'
    | 'sentry_deploy'
    | 'sentry_fire'
    | 'mine_blast'
    | 'grapple'
    | 'orbital_strike'
    | 'orb_pickup'
    | 'pickup_health'
    | 'pickup_armor'
    | 'barricade_blast'
    | 'meteor_slam'
    | 'decoy_spawn'
    | 'decoy_pop'
    | 'shadow_return'
    | 'sentry_overclock'
    | 'tripwire_blast'
    | 'grapple_enemy'
    | 'reactive_shield'
    | 'jackbox_deploy'
    | 'jackbox_pop'
    | 'gas_burst'
    | 'clown_bounce'
    | 'clown_bomb_blast'
    | 'clown_fiesta'
    | 'clown_confetti';
  pos: Vec3Tuple;
  targetPos?: Vec3Tuple;
  radius?: number;
}

export interface StatusEffectMsg {
  type: 'status_effect';
  kind:
    | 'flash'
    | 'emp'
    | 'knockback'
    | 'teleport'
    | 'grapple_pull'
    | 'dash_impulse'
    | 'leap_impulse'
    | 'meteor_drop'
    | 'enemy_yank';
  durationMs?: number;
  intensity?: number;
  vec?: Vec3Tuple;
}

export interface HitConfirmMsg {
  type: 'hit_confirm';
  targetId: string;
  targetName: string;
  zone: HitZone;
  damage: number;
  armorHit: boolean;
  killed: boolean;
  immune?: boolean;
  victimPos?: Vec3Tuple;
  multiKill?: number;
  streak?: number;
  shutdown?: boolean;
}

export interface DamagedMsg {
  type: 'damaged';
  amount: number;
  hp: number;
  armor: number;
  armorHit: boolean;
  sourcePos: Vec3Tuple;
  attackerId: string;
  attackerName: string;
  weaponTag: string;
  zone: HitZone;
  died: boolean;
  respawnDelay: number;
}

export interface KillFeedMsg {
  type: 'kill_feed';
  id: number;
  killerId: string;
  killerName: string;
  killerHero: HeroId;
  victimId: string;
  victimName: string;
  victimHero: HeroId;
  weaponTag: string;
  headshot: boolean;
}

export interface AmmoSyncMsg {
  type: 'ammo_sync';
  primaryWeapon: PrimaryWeaponId;
  primaryAmmo: number;
  primaryReserve: number;
  pistolAmmo: number;
  pistolReserve: number;
  railgunShots: number;
  reloadingUntil: number;
}

export interface RespawnedMsg {
  type: 'respawned';
  heroId: HeroId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  armor: number;
  primaryWeapon: PrimaryWeaponId;
  primaryAmmo: number;
  primaryReserve: number;
  pistolAmmo: number;
  pistolReserve: number;
}

export interface PongMsg {
  type: 'pong';
  clientTime: number;
  serverTime: number;
}

export interface ChatMsg {
  type: 'chat';
  id: number;
  senderId: string;
  senderName: string;
  senderHero: HeroId;
  team: TeamId;
  text: string;
  ts: number;
}

export type ServerMessage =
  | WelcomeMsg
  | SnapshotMsg
  | ShotFxMsg
  | SkillFxMsg
  | StatusEffectMsg
  | HitConfirmMsg
  | DamagedMsg
  | KillFeedMsg
  | AmmoSyncMsg
  | RespawnedMsg
  | PongMsg
  | ChatMsg;
