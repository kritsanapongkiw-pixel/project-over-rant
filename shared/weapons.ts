export type PrimaryWeaponId = 'm4a1' | 'mp5k' | 'm870' | 'awp';
export type WeaponId = PrimaryWeaponId | 'p250' | 'knife' | 'railgun';
export type EquipSlot = 'primary' | 'pistol' | 'knife';

export interface WeaponUIStats {
  damage: number;
  fireRate: number;
  mobility: number;
  range: number;
}

export interface WeaponDef {
  id: WeaponId;
  name: string;
  roleTag: string;
  shortTag: string;
  isPrimary: boolean;
  automatic: boolean;
  fireIntervalMs: number;
  damage: number;
  pellets: number;
  range: number;
  falloffStart: number;
  falloffEnd: number;
  minFalloffMult: number;
  magSize: number;
  reserveAmmo: number;
  reloadMs: number;
  shellReloadMs?: number;
  wallPiercedDamage?: number;
  hipSpread: number;
  adsSpread: number;
  pelletSpread: number;
  moveSpreadPenalty: number;
  airSpreadPenalty: number;
  bloomPerShot: number;
  maxBloom: number;
  recoilPitch: number;
  recoilYaw: number;
  adsFov: number;
  hasSniperScope: boolean;
  moveSpeedMult: number;
  tracerColor: number;
  pierceWalls: number;
  crosshairStyle: 'rifle' | 'smg' | 'shotgun' | 'sniper' | 'pistol' | 'knife';
  description: string;
  uiStats: WeaponUIStats;
}

export const PRIMARY_WEAPON_ORDER: PrimaryWeaponId[] = ['m4a1', 'mp5k', 'm870', 'awp'];

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  m4a1: {
    id: 'm4a1',
    name: 'M4A1',
    roleTag: 'ปืนไรเฟิลจู่โจม',
    shortTag: 'M4A1',
    isPrimary: true,
    automatic: true,
    fireIntervalMs: 92,
    damage: 28,
    pellets: 1,
    range: 140,
    falloffStart: 32,
    falloffEnd: 75,
    minFalloffMult: 0.72,
    magSize: 30,
    reserveAmmo: 90,
    reloadMs: 1850,
    hipSpread: 0.011,
    adsSpread: 0.0022,
    pelletSpread: 0,
    moveSpreadPenalty: 0.022,
    airSpreadPenalty: 0.055,
    bloomPerShot: 0.0042,
    maxBloom: 0.036,
    recoilPitch: 0.021,
    recoilYaw: 0.008,
    adsFov: 52,
    hasSniperScope: false,
    moveSpeedMult: 1.0,
    tracerColor: 0xffe066,
    pierceWalls: 0,
    crosshairStyle: 'rifle',
    description: 'สมดุลทุกระยะ • ยิงออโต้ 30 นัด • เล็งโฮโล 1.5x',
    uiStats: { damage: 64, fireRate: 74, mobility: 76, range: 82 }
  },
  mp5k: {
    id: 'mp5k',
    name: 'MP5-K',
    roleTag: 'ปืนกลมือวิ่งไว',
    shortTag: 'MP5-K',
    isPrimary: true,
    automatic: true,
    fireIntervalMs: 68,
    damage: 21,
    pellets: 1,
    range: 95,
    falloffStart: 16,
    falloffEnd: 46,
    minFalloffMult: 0.45,
    magSize: 35,
    reserveAmmo: 105,
    reloadMs: 1550,
    hipSpread: 0.0075,
    adsSpread: 0.0032,
    pelletSpread: 0,
    moveSpreadPenalty: 0.011,
    airSpreadPenalty: 0.034,
    bloomPerShot: 0.003,
    maxBloom: 0.028,
    recoilPitch: 0.015,
    recoilYaw: 0.009,
    adsFov: 62,
    hasSniperScope: false,
    moveSpeedMult: 1.15,
    tracerColor: 0x7dd3fc,
    pierceWalls: 0,
    crosshairStyle: 'smg',
    description: 'ยิงรัวสุด • วิ่งไว +15% • ยิงไม่เล็งแม่นมาก (35 นัด)',
    uiStats: { damage: 46, fireRate: 96, mobility: 95, range: 48 }
  },
  m870: {
    id: 'm870',
    name: 'M870',
    roleTag: 'ลูกซองประชิด',
    shortTag: 'M870',
    isPrimary: true,
    automatic: false,
    fireIntervalMs: 820,
    damage: 19,
    pellets: 8,
    range: 42,
    falloffStart: 8,
    falloffEnd: 26,
    minFalloffMult: 0.25,
    magSize: 8,
    reserveAmmo: 32,
    reloadMs: 2250,
    shellReloadMs: 420,
    hipSpread: 0.018,
    adsSpread: 0.01,
    pelletSpread: 0.056,
    moveSpreadPenalty: 0.014,
    airSpreadPenalty: 0.032,
    bloomPerShot: 0.016,
    maxBloom: 0.03,
    recoilPitch: 0.068,
    recoilYaw: 0.018,
    adsFov: 66,
    hasSniperScope: false,
    moveSpeedMult: 0.98,
    tracerColor: 0xff9f1c,
    pierceWalls: 0,
    crosshairStyle: 'shotgun',
    description: 'ลูกปราย 8 เม็ด • ระยะใกล้ทีเดียวร่วง • ใส่กระสุนทีละนัด',
    uiStats: { damage: 94, fireRate: 28, mobility: 72, range: 26 }
  },
  awp: {
    id: 'awp',
    name: 'AWP',
    roleTag: 'สไนเปอร์โบลต์',
    shortTag: 'AWP',
    isPrimary: true,
    automatic: false,
    fireIntervalMs: 1450,
    damage: 85,
    pellets: 1,
    range: 200,
    falloffStart: 90,
    falloffEnd: 180,
    minFalloffMult: 0.92,
    magSize: 5,
    reserveAmmo: 20,
    reloadMs: 2550,
    hipSpread: 0.062,
    adsSpread: 0.0004,
    pelletSpread: 0,
    moveSpreadPenalty: 0.055,
    airSpreadPenalty: 0.09,
    bloomPerShot: 0.025,
    maxBloom: 0.04,
    recoilPitch: 0.088,
    recoilYaw: 0.016,
    adsFov: 20,
    hasSniperScope: true,
    moveSpeedMult: 0.9,
    tracerColor: 0xfef08a,
    pierceWalls: 0,
    crosshairStyle: 'sniper',
    description: 'ยิงตัว 85 / ยิงหัวตายทันที • กล้องสโคป 4x (5 นัด)',
    uiStats: { damage: 100, fireRate: 18, mobility: 54, range: 100 }
  },
  p250: {
    id: 'p250',
    name: 'P250',
    roleTag: 'ปืนพกสำรอง',
    shortTag: 'P250',
    isPrimary: false,
    automatic: false,
    fireIntervalMs: 165,
    damage: 30,
    pellets: 1,
    range: 85,
    falloffStart: 20,
    falloffEnd: 52,
    minFalloffMult: 0.55,
    magSize: 13,
    reserveAmmo: 52,
    reloadMs: 1350,
    hipSpread: 0.01,
    adsSpread: 0.0028,
    pelletSpread: 0,
    moveSpreadPenalty: 0.014,
    airSpreadPenalty: 0.036,
    bloomPerShot: 0.0055,
    maxBloom: 0.028,
    recoilPitch: 0.026,
    recoilYaw: 0.007,
    adsFov: 64,
    hasSniperScope: false,
    moveSpeedMult: 1.06,
    tracerColor: 0xffe066,
    pierceWalls: 0,
    crosshairStyle: 'pistol',
    description: 'ปืนพกกึ่งออโต้ชักไว ยิงแม่นระยะใกล้-กลาง',
    uiStats: { damage: 55, fireRate: 62, mobility: 88, range: 54 }
  },
  knife: {
    id: 'knife',
    name: 'มีดยุทธวิธี',
    roleTag: 'ระยะประชิด',
    shortTag: 'มีด',
    isPrimary: false,
    automatic: false,
    fireIntervalMs: 420,
    damage: 65,
    pellets: 1,
    range: 2.8,
    falloffStart: 2.8,
    falloffEnd: 2.8,
    minFalloffMult: 1.0,
    magSize: 1,
    reserveAmmo: 0,
    reloadMs: 0,
    hipSpread: 0,
    adsSpread: 0,
    pelletSpread: 0,
    moveSpreadPenalty: 0,
    airSpreadPenalty: 0,
    bloomPerShot: 0,
    maxBloom: 0,
    recoilPitch: 0,
    recoilYaw: 0,
    adsFov: 78,
    hasSniperScope: false,
    moveSpeedMult: 1.18,
    tracerColor: 0xffffff,
    pierceWalls: 0,
    crosshairStyle: 'knife',
    description: 'มีดสั้นถือวิ่งไว +18% • กด [V] ฟันด่วนได้ทันที',
    uiStats: { damage: 85, fireRate: 60, mobility: 100, range: 10 }
  },
  railgun: {
    id: 'railgun',
    name: 'เรลกันอัลติ',
    roleTag: 'อัลติของ PULSE',
    shortTag: 'RAILGUN',
    isPrimary: false,
    automatic: false,
    fireIntervalMs: 760,
    damage: 150,
    pellets: 1,
    range: 220,
    falloffStart: 220,
    falloffEnd: 220,
    minFalloffMult: 1.0,
    magSize: 3,
    reserveAmmo: 0,
    reloadMs: 0,
    wallPiercedDamage: 115,
    hipSpread: 0.002,
    adsSpread: 0.0002,
    pelletSpread: 0,
    moveSpreadPenalty: 0.003,
    airSpreadPenalty: 0.008,
    bloomPerShot: 0,
    maxBloom: 0,
    recoilPitch: 0.055,
    recoilYaw: 0.008,
    adsFov: 44,
    hasSniperScope: false,
    moveSpeedMult: 1.05,
    tracerColor: 0x22d3ee,
    pierceWalls: 1,
    crosshairStyle: 'rifle',
    description: 'ปืนลำแสง 3 นัด แรง 150 ยิงทะลุกำแพงได้ 1 ชั้น',
    uiStats: { damage: 100, fireRate: 35, mobility: 82, range: 100 }
  }
};

export function isPrimaryWeaponId(val: unknown): val is PrimaryWeaponId {
  return val === 'm4a1' || val === 'mp5k' || val === 'm870' || val === 'awp';
}

export function computeDamageFalloff(weapon: WeaponDef, distance: number): number {
  if (distance <= weapon.falloffStart) return 1.0;
  if (distance >= weapon.falloffEnd) return weapon.minFalloffMult;
  const t = (distance - weapon.falloffStart) / Math.max(0.001, weapon.falloffEnd - weapon.falloffStart);
  return 1.0 - t * (1.0 - weapon.minFalloffMult);
}
