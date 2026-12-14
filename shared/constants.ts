export const FFA_CONFIG = {
  SCORE_LIMIT: 25,
  MATCH_DURATION_SECONDS: 300, // 05:00
  RESPAWN_DELAY_SECONDS: 3.0,
  POST_MATCH_SECONDS: 8.0,
  MAX_PLAYERS: 12,
  BOT_BACKFILL_TARGET: 8,
  SERVER_TICK_HZ: 25,
  SERVER_TICK_MS: 40,
  INTERPOLATION_DELAY_MS: 100,
  MAX_HP: 100,
  MAX_ARMOR: 50,
  MAX_TEMP_ARMOR: 150,
  PLAYER_RADIUS: 0.42,
  STAND_HEIGHT: 1.78,
  CROUCH_HEIGHT: 1.2,
  STAND_EYE: 1.62,
  CROUCH_EYE: 1.04,
  // Ultimate charge rules (authoritative in GameRoomDO, persists across deaths)
  ULT_PASSIVE_INTERVAL_MS: 1200, // +1% every 1.2s
  ULT_PER_KILL: 15,
  ULT_PER_50_DMG: 5,
  ULT_PER_ORB: 12,
  ORB_RESPAWN_MS: 20_000,
  ORB_PICKUP_RADIUS: 1.6,
  // Survival loop & spawn protection
  KILL_HEAL_HP: 25,
  SPAWN_PROTECTION_MS: 1500,
  PICKUP_RESPAWN_MS: 18_000,
  HEALTH_PACK_AMOUNT: 45,
  ARMOR_PACK_AMOUNT: 35,
  PICKUP_RADIUS: 1.6,
  LAG_COMP_MAX_MS: 260
} as const;

export type HitZone = 'head' | 'torso' | 'limbs';

export const HIT_ZONE_MULTIPLIERS: Record<HitZone, number> = {
  head: 2.0,
  torso: 1.0,
  limbs: 0.8
};

export const BOT_CALLSIGNS = [
  'Viper',
  'Ninja',
  'SpectreX',
  'Falcon',
  'Kodiak',
  'Reaper',
  'Nova',
  'Hammer',
  'Ghost',
  'Titan',
  'Raptor',
  'Cipher'
];
