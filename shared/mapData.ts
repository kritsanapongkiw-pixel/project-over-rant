export type ArenaMaterialKey =
  | 'concreteFloor'
  | 'concreteWall'
  | 'containerRust'
  | 'containerTeal'
  | 'containerOchre'
  | 'containerSteel'
  | 'woodCrate'
  | 'sandbag'
  | 'catwalkMetal'
  | 'rampConcrete'
  | 'darkSteel';

export interface ArenaBoxDef {
  x: number;
  y: number; // Center Y
  z: number;
  w: number;
  h: number;
  d: number;
  rotY?: number;
  material: ArenaMaterialKey;
  minimapColor?: string;
  elevation?: 'ground' | 'upper' | 'catwalk';
  solid?: boolean; // Defaults to true
}

export interface ArenaRampDef {
  centerX: number;
  width: number;
  height: number;
  zBottom: number;
  zTop: number;
  minimapColor: string;
}

export interface FFASpawnDef {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  elevated: boolean;
}

export interface NavNodeDef {
  id: number;
  x: number;
  y: number;
  z: number;
  isCover?: boolean;
  isElevated?: boolean;
  zone: string;
  neighbors: number[];
}

export const ARENA_BOUNDS = {
  halfX: 28,
  halfZ: 36,
  wallHeight: 7.4
} as const;

export const ARENA_RAMPS: ArenaRampDef[] = [
  // Sloped Concrete Ramp 1 (South-West: ground Z=+19.0 up to West Deck Z=+9.4, y=3.2)
  { centerX: -14, width: 3.6, height: 3.2, zBottom: 19.0, zTop: 9.4, minimapColor: '#cbd5e1' },
  // Sloped Concrete Ramp 2 (North-East: ground Z=-19.0 up to East Deck Z=-9.4, y=3.2)
  { centerX: 14, width: 3.6, height: 3.2, zBottom: -19.0, zTop: -9.4, minimapColor: '#cbd5e1' }
];

function makeContainer(
  material: 'containerRust' | 'containerTeal' | 'containerOchre' | 'containerSteel',
  x: number,
  yBase: number,
  z: number,
  w: number,
  h: number,
  d: number,
  minimapColor: string,
  elevation: 'ground' | 'upper' = 'ground'
): ArenaBoxDef {
  return {
    x,
    y: yBase + h / 2,
    z,
    w,
    h,
    d,
    material,
    minimapColor: yBase < 1.0 ? minimapColor : undefined,
    elevation
  };
}

function makeBarrier(x: number, z: number, length: number, rotY = 0): ArenaBoxDef[] {
  return [
    {
      x,
      y: 0.18,
      z,
      w: length,
      h: 0.36,
      d: 0.72,
      rotY,
      material: 'concreteWall',
      minimapColor: '#9ca3af',
      elevation: 'ground'
    },
    {
      x,
      y: 0.745,
      z,
      w: length,
      h: 0.75,
      d: 0.34,
      rotY,
      material: 'concreteWall'
    }
  ];
}

function makeSandbagWall(x: number, z: number, length: number, rotY = 0): ArenaBoxDef[] {
  return [
    {
      x,
      y: 0.2,
      z,
      w: length,
      h: 0.4,
      d: 0.92,
      rotY,
      material: 'sandbag',
      minimapColor: '#c2b28f',
      elevation: 'ground'
    },
    { x, y: 0.58, z, w: length - 0.18, h: 0.38, d: 0.78, rotY, material: 'sandbag' },
    { x, y: 0.94, z, w: length - 0.42, h: 0.36, d: 0.62, rotY, material: 'sandbag' }
  ];
}

function makeCrateCluster(x: number, z: number, stacked: boolean): ArenaBoxDef[] {
  const list: ArenaBoxDef[] = [
    {
      x,
      y: 0.675,
      z,
      w: 1.35,
      h: 1.35,
      d: 1.35,
      rotY: 0.08,
      material: 'woodCrate',
      minimapColor: '#b98b54',
      elevation: 'ground'
    }
  ];
  if (stacked) {
    list.push(
      { x: x + 1.18, y: 0.575, z: z + 0.35, w: 1.15, h: 1.15, d: 1.15, rotY: -0.18, material: 'woodCrate' },
      { x: x + 0.45, y: 1.88, z: z + 0.12, w: 1.05, h: 1.05, d: 1.05, rotY: 0.24, material: 'woodCrate' }
    );
  }
  return list;
}

const { halfX, halfZ, wallHeight } = ARENA_BOUNDS;
const wallT = 2.0;

/**
 * Shared authoritative arena solid geometry used by BOTH Three.js rendering/Octree
 * AND Cloudflare Durable Object server raycasting, LOS, and bot collision.
 */
export const ARENA_BOXES: ArenaBoxDef[] = [
  // Floor slab
  { x: 0, y: -0.5, z: 0, w: halfX * 2 + 4, h: 1.0, d: halfZ * 2 + 4, material: 'concreteFloor' },

  // Perimeter containment walls
  { x: 0, y: wallHeight / 2, z: halfZ + wallT / 2, w: halfX * 2 + wallT * 2, h: wallHeight, d: wallT, material: 'concreteWall' },
  { x: 0, y: wallHeight / 2, z: -halfZ - wallT / 2, w: halfX * 2 + wallT * 2, h: wallHeight, d: wallT, material: 'concreteWall' },
  { x: -halfX - wallT / 2, y: wallHeight / 2, z: 0, w: wallT, h: wallHeight, d: halfZ * 2, material: 'concreteWall' },
  { x: halfX + wallT / 2, y: wallHeight / 2, z: 0, w: wallT, h: wallHeight, d: halfZ * 2, material: 'concreteWall' },

  // West Upper Deck containers + catwalk archway (inset slightly to prevent coplanar Z-fighting)
  makeContainer('containerTeal', -14, 0, 5.4, 3.6, 3.2, 8.0, '#2d7a7b', 'upper'),
  makeContainer('containerOchre', -14, 0, -5.4, 3.6, 3.2, 8.0, '#c79638', 'upper'),
  { x: -14, y: 3.075, z: 0, w: 3.56, h: 0.24, d: 2.76, material: 'catwalkMetal', minimapColor: '#64748b', elevation: 'catwalk' },

  // East Upper Deck containers + catwalk archway
  makeContainer('containerTeal', 14, 0, -5.4, 3.6, 3.2, 8.0, '#2d7a7b', 'upper'),
  makeContainer('containerOchre', 14, 0, 5.4, 3.6, 3.2, 8.0, '#c79638', 'upper'),
  { x: 14, y: 3.075, z: 0, w: 3.56, h: 0.24, d: 2.76, material: 'catwalkMetal', minimapColor: '#64748b', elevation: 'catwalk' },

  // Central Elevated Metal Catwalk Bridge connecting West & East Decks
  { x: 0, y: 3.075, z: 0, w: 24.36, h: 0.24, d: 2.76, material: 'catwalkMetal', minimapColor: '#64748b', elevation: 'catwalk' },

  // Bridge support columns
  { x: -6.8, y: 1.5, z: -1.35, w: 0.42, h: 3.0, d: 0.42, material: 'darkSteel' },
  { x: -6.8, y: 1.5, z: 1.35, w: 0.42, h: 3.0, d: 0.42, material: 'darkSteel' },
  { x: 6.8, y: 1.5, z: -1.35, w: 0.42, h: 3.0, d: 0.42, material: 'darkSteel' },
  { x: 6.8, y: 1.5, z: 1.35, w: 0.42, h: 3.0, d: 0.42, material: 'darkSteel' },

  // Waist-high tactical steel cover plates on central bridge & upper decks
  { x: -6.5, y: 3.71, z: 1.5, w: 3.2, h: 1.02, d: 0.22, material: 'darkSteel' },
  { x: -6.5, y: 3.71, z: -1.5, w: 3.2, h: 1.02, d: 0.22, material: 'darkSteel' },
  { x: 0, y: 3.71, z: 1.5, w: 3.2, h: 1.02, d: 0.22, material: 'darkSteel' },
  { x: 0, y: 3.71, z: -1.5, w: 3.2, h: 1.02, d: 0.22, material: 'darkSteel' },
  { x: 6.5, y: 3.71, z: 1.5, w: 3.2, h: 1.02, d: 0.22, material: 'darkSteel' },
  { x: 6.5, y: 3.71, z: -1.5, w: 3.2, h: 1.02, d: 0.22, material: 'darkSteel' },
  { x: -12.3, y: 3.71, z: 5.4, w: 0.22, h: 1.02, d: 3.2, material: 'darkSteel' },
  { x: -12.3, y: 3.71, z: -5.4, w: 0.22, h: 1.02, d: 3.2, material: 'darkSteel' },
  { x: 12.3, y: 3.71, z: -5.4, w: 0.22, h: 1.02, d: 3.2, material: 'darkSteel' },
  { x: 12.3, y: 3.71, z: 5.4, w: 0.22, h: 1.02, d: 3.2, material: 'darkSteel' },

  // Outer flank double-stacked 2nd-tier shipping containers
  makeContainer('containerRust', -23.6, 0, -4.2, 3.4, 3.2, 8.4, '#a74334', 'ground'),
  makeContainer('containerSteel', -23.6, 3.208, -2.2, 3.4, 3.2, 8.4, '#436582', 'upper'),
  makeContainer('containerRust', 23.6, 0, 4.2, 3.4, 3.2, 8.4, '#a74334', 'ground'),
  makeContainer('containerSteel', 23.6, 3.208, 2.2, 3.4, 3.2, 8.4, '#436582', 'upper'),

  // Corner & South/North sightline-breaker containers
  makeContainer('containerOchre', 23.2, 0, 20.0, 3.4, 3.2, 8.4, '#c79638', 'ground'),
  makeContainer('containerOchre', -23.2, 0, -20.0, 3.4, 3.2, 8.4, '#c79638', 'ground'),
  makeContainer('containerSteel', 0, 0, 22.8, 8.8, 3.2, 3.4, '#436582', 'ground'),
  makeContainer('containerRust', 11.8, 0, 25.2, 3.4, 3.2, 7.6, '#a74334', 'ground'),
  makeContainer('containerSteel', 0, 0, -22.8, 8.8, 3.2, 3.4, '#436582', 'ground'),
  makeContainer('containerRust', -11.8, 0, -25.2, 3.4, 3.2, 7.6, '#a74334', 'ground'),

  // Ground-level sandbags, Jersey barriers & wooden crates
  ...makeSandbagWall(0, 9.2, 4.6, 0),
  ...makeSandbagWall(0, -9.2, 4.6, 0),
  ...makeSandbagWall(-7.4, 12.2, 3.4, 0.35),
  ...makeSandbagWall(7.4, -12.2, 3.4, 0.35),
  ...makeBarrier(-4.8, 4.4, 3.6, 0.15),
  ...makeBarrier(4.8, -4.4, 3.6, 0.15),
  ...makeBarrier(7.4, 15.2, 3.0, -0.2),
  ...makeBarrier(-7.4, -15.2, 3.0, -0.2),
  ...makeBarrier(-17.8, 9.2, 2.6, 0),
  ...makeBarrier(17.8, -9.2, 2.6, 0),
  ...makeCrateCluster(-2.6, 0, false),
  ...makeCrateCluster(2.6, 0, false),
  ...makeCrateCluster(8.4, 4.6, true),
  ...makeCrateCluster(-8.4, -4.6, true),
  ...makeCrateCluster(-17.8, -11.6, false),
  ...makeCrateCluster(17.8, 11.6, false),
  ...makeCrateCluster(-9.6, 24.4, false),
  ...makeCrateCluster(9.6, -24.4, false)
];

/**
 * 12 distributed FFA spawn points across ground level (8) and upper container rooftops/catwalks (4).
 */
export const FFA_SPAWN_POINTS: FFASpawnDef[] = [
  // Ground level (8 points spread symmetrically around the yard)
  { id: 0, x: -4.0, y: 0.08, z: 31.0, yaw: 0, elevated: false },
  { id: 1, x: 17.5, y: 0.08, z: 30.2, yaw: 0.35, elevated: false },
  { id: 2, x: -21.2, y: 0.08, z: 24.5, yaw: -0.35, elevated: false },
  { id: 3, x: -20.4, y: 0.08, z: -13.5, yaw: -Math.PI * 0.45, elevated: false },
  { id: 4, x: 4.0, y: 0.08, z: -31.0, yaw: Math.PI, elevated: false },
  { id: 5, x: -17.5, y: 0.08, z: -30.2, yaw: Math.PI + 0.35, elevated: false },
  { id: 6, x: 21.2, y: 0.08, z: -24.5, yaw: Math.PI - 0.35, elevated: false },
  { id: 7, x: 20.4, y: 0.08, z: 13.5, yaw: Math.PI * 0.55, elevated: false },

  // Elevated container rooftops & catwalk decks (4 points)
  { id: 8, x: -14.0, y: 3.28, z: 6.2, yaw: -Math.PI * 0.35, elevated: true },
  { id: 9, x: -14.0, y: 3.28, z: -6.2, yaw: -Math.PI * 0.65, elevated: true },
  { id: 10, x: 14.0, y: 3.28, z: -6.2, yaw: Math.PI * 0.65, elevated: true },
  { id: 11, x: 14.0, y: 3.28, z: 6.2, yaw: Math.PI * 0.35, elevated: true }
];

/**
 * Connected multi-level waypoint graph used by server AI bots & HUD zone readout.
 */
export const NAV_WAYPOINTS: NavNodeDef[] = [
  // South Wing
  { id: 0, x: 0, y: 0, z: 29.5, zone: 'ลานใต้', neighbors: [1, 2, 3] },
  { id: 1, x: -9.5, y: 0, z: 28.5, zone: 'เลนตะวันตกเฉียงใต้', neighbors: [0, 4, 5] },
  { id: 2, x: 6.5, y: 0, z: 27.5, zone: 'เลนตะวันออกเฉียงใต้', neighbors: [0, 6] },
  { id: 3, x: 18.0, y: 0, z: 29.0, zone: 'มุมตะวันออกเฉียงใต้', neighbors: [0, 2, 7] },
  { id: 4, x: -20.4, y: 0, z: 22.0, zone: 'ซอยตะวันตกเฉียงใต้', neighbors: [1, 5, 8] },
  { id: 5, x: -14.0, y: 0, z: 20.8, zone: 'ทางลาดตะวันตก', neighbors: [1, 4, 9, 10] },
  { id: 6, x: 4.5, y: 0, z: 18.2, isCover: true, zone: 'กลางฝั่งใต้', neighbors: [2, 9, 12, 7] },
  { id: 7, x: 18.5, y: 0, z: 15.8, isCover: true, zone: 'ซอยตะวันออกเฉียงใต้', neighbors: [3, 6, 13] },

  // West Flank Alley + Archway
  { id: 8, x: -20.4, y: 0, z: 6.5, isCover: true, zone: 'ปีกตะวันตก', neighbors: [4, 46] },
  { id: 46, x: -20.2, y: 0, z: 0.0, zone: 'ปีกตะวันตก', neighbors: [8, 14, 15] },
  { id: 14, x: -20.4, y: 0, z: -7.5, zone: 'ปีกตะวันตก', neighbors: [46, 16] },
  { id: 16, x: -18.5, y: 0, z: -15.8, isCover: true, zone: 'ซอยตะวันตกเฉียงเหนือ', neighbors: [14, 23, 25] },

  // Mid Yard (clear around barriers, sandbags & crates)
  { id: 9, x: -4.2, y: 0, z: 15.2, isCover: true, zone: 'กลางฝั่งใต้', neighbors: [5, 6, 11, 17] },
  { id: 11, x: 0.0, y: 0, z: 12.2, isCover: true, zone: 'ลานกลางใต้', neighbors: [9, 12] },
  { id: 12, x: 4.5, y: 0, z: 11.2, zone: 'ลานกลางตะวันออก', neighbors: [6, 11, 18] },
  { id: 17, x: -9.2, y: 0, z: 5.5, isCover: true, zone: 'ลานกลางตะวันตก', neighbors: [9, 47, 19] },
  { id: 15, x: -14.0, y: 0, z: 0.0, zone: 'ซุ้มทางลอดตะวันตก', neighbors: [46, 47] },
  { id: 47, x: -9.2, y: 0, z: 0.0, zone: 'ลานกลางตะวันตก', neighbors: [15, 17, 43] },
  { id: 18, x: 4.5, y: 0, z: 3.2, zone: 'ลานกลางตะวันออก', neighbors: [12, 19, 49] },
  { id: 19, x: 0.0, y: 0, z: 3.4, isCover: true, zone: 'ใจกลางสนาม', neighbors: [17, 18, 42] },
  { id: 42, x: 0.0, y: 0, z: -3.4, isCover: true, zone: 'ใจกลางสนาม', neighbors: [19, 20, 43] },
  { id: 43, x: -4.5, y: 0, z: -3.2, zone: 'ลานกลางตะวันตก', neighbors: [42, 47, 44] },
  { id: 49, x: 9.2, y: 0, z: 0.0, zone: 'ลานกลางตะวันออก', neighbors: [18, 20, 45] },
  { id: 45, x: 14.0, y: 0, z: 0.0, zone: 'ซุ้มทางลอดตะวันออก', neighbors: [49, 48] },
  { id: 20, x: 9.2, y: 0, z: -5.5, isCover: true, zone: 'ลานกลางตะวันออก', neighbors: [49, 42, 24] },
  { id: 22, x: 0.0, y: 0, z: -12.2, isCover: true, zone: 'ลานกลางเหนือ', neighbors: [24, 44] },
  { id: 44, x: -4.5, y: 0, z: -11.2, zone: 'ลานกลางตะวันตก', neighbors: [22, 43, 23] },
  { id: 23, x: -4.5, y: 0, z: -18.2, isCover: true, zone: 'กลางฝั่งเหนือ', neighbors: [16, 44, 24, 26] },
  { id: 24, x: 4.2, y: 0, z: -15.2, isCover: true, zone: 'กลางฝั่งเหนือ', neighbors: [20, 22, 23, 28] },

  // East Flank Alley + Archway
  { id: 13, x: 20.4, y: 0, z: 7.5, zone: 'ปีกตะวันออก', neighbors: [7, 48] },
  { id: 48, x: 20.2, y: 0, z: 0.0, zone: 'ปีกตะวันออก', neighbors: [13, 21, 45] },
  { id: 21, x: 20.4, y: 0, z: -6.5, isCover: true, zone: 'ปีกตะวันออก', neighbors: [48, 29] },
  { id: 29, x: 20.4, y: 0, z: -22.0, zone: 'ซอยตะวันออกเฉียงเหนือ', neighbors: [21, 28, 30] },

  // North Wing
  { id: 25, x: -18.0, y: 0, z: -29.0, zone: 'มุมตะวันตกเฉียงเหนือ', neighbors: [16, 26, 31] },
  { id: 26, x: -6.5, y: 0, z: -27.5, zone: 'เลนตะวันตกเฉียงเหนือ', neighbors: [23, 25, 31] },
  { id: 27, x: 9.5, y: 0, z: -28.5, zone: 'เลนตะวันออกเฉียงเหนือ', neighbors: [23, 28, 30, 31] },
  { id: 28, x: 14.0, y: 0, z: -20.8, zone: 'ทางลาดตะวันออก', neighbors: [24, 27, 29, 32] },
  { id: 30, x: 15.5, y: 0, z: -27.0, zone: 'เลนตะวันออกเฉียงเหนือ', neighbors: [27, 29] },
  { id: 31, x: 0, y: 0, z: -29.5, zone: 'ลานเหนือ', neighbors: [25, 26, 27] },

  // Elevated West Ramp -> West Deck -> Central Bridge -> East Deck -> East Ramp
  { id: 10, x: -14.0, y: 1.6, z: 14.2, isElevated: true, zone: 'ทางลาดตะวันตก', neighbors: [5, 33] },
  { id: 33, x: -14.0, y: 3.2, z: 6.0, isElevated: true, isCover: true, zone: 'ดาดฟ้าตะวันตก', neighbors: [10, 34] },
  { id: 34, x: -14.0, y: 3.2, z: 0.0, isElevated: true, zone: 'ดาดฟ้าตะวันตก', neighbors: [33, 35, 36] },
  { id: 35, x: -14.0, y: 3.2, z: -5.5, isElevated: true, isCover: true, zone: 'ดาดฟ้าตะวันตก', neighbors: [34] },
  { id: 36, x: -6.0, y: 3.2, z: 0.0, isElevated: true, isCover: true, zone: 'สะพานกลาง', neighbors: [34, 37] },
  { id: 37, x: 0.0, y: 3.2, z: 0.0, isElevated: true, isCover: true, zone: 'สะพานกลาง', neighbors: [36, 38] },
  { id: 38, x: 6.0, y: 3.2, z: 0.0, isElevated: true, isCover: true, zone: 'สะพานกลาง', neighbors: [37, 39] },
  { id: 39, x: 14.0, y: 3.2, z: 0.0, isElevated: true, zone: 'ดาดฟ้าตะวันออก', neighbors: [38, 40, 41] },
  { id: 40, x: 14.0, y: 3.2, z: 5.5, isElevated: true, isCover: true, zone: 'ดาดฟ้าตะวันออก', neighbors: [39] },
  { id: 41, x: 14.0, y: 3.2, z: -6.0, isElevated: true, isCover: true, zone: 'ดาดฟ้าตะวันออก', neighbors: [39, 32] },
  { id: 32, x: 14.0, y: 1.6, z: -14.2, isElevated: true, zone: 'ทางลาดตะวันออก', neighbors: [28, 41] }
];

export interface EnergyOrbPadDef {
  id: number;
  x: number;
  y: number;
  z: number;
  label: string;
}

/**
 * 3 symmetrical Energy Orb pickup pads granting +12% Ultimate Charge every 20s.
 */
export const ENERGY_ORB_PADS: EnergyOrbPadDef[] = [
  { id: 0, x: 0, y: 0.85, z: 0, label: 'CENTER MID' },
  { id: 1, x: -14.0, y: 4.05, z: 0, label: 'WEST CATWALK' },
  { id: 2, x: 14.0, y: 4.05, z: 0, label: 'EAST CATWALK' }
];

export type MapPickupKind = 'health' | 'armor';

export interface MapPickupPadDef {
  id: number;
  kind: MapPickupKind;
  x: number;
  y: number;
  z: number;
  label: string;
}

/**
 * 4 symmetrical Health (+45 HP) & Armor (+35 Armor) pickup pads respawning every 18s.
 */
export const MAP_PICKUP_PADS: MapPickupPadDef[] = [
  { id: 0, kind: 'health', x: -19.8, y: 0.72, z: 0, label: 'WEST FLANK MEDKIT' },
  { id: 1, kind: 'health', x: 19.8, y: 0.72, z: 0, label: 'EAST FLANK MEDKIT' },
  { id: 2, kind: 'armor', x: 0, y: 0.72, z: 16.5, label: 'SOUTH MID ARMOR' },
  { id: 3, kind: 'armor', x: 0, y: 0.72, z: -16.5, label: 'NORTH MID ARMOR' }
];

export interface JumpPadDef {
  id: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  launchVel: [number, number, number];
  label: string;
}

/**
 * 2 symmetrical Jump Pads on West & East flanks launching players smoothly onto the upper container decks.
 */
export const ARENA_JUMP_PADS: JumpPadDef[] = [
  { id: 0, x: -18.6, y: 0, z: -5.4, radius: 1.35, launchVel: [6.2, 14.6, 0.3], label: 'WEST JUMP PAD' },
  { id: 1, x: 18.6, y: 0, z: 5.4, radius: 1.35, launchVel: [-6.2, 14.6, -0.3], label: 'EAST JUMP PAD' }
];

export function getZoneNameAt(x: number, y: number, z: number): string {
  let best = NAV_WAYPOINTS[0];
  let bestScore = Infinity;
  for (const wp of NAV_WAYPOINTS) {
    const dx = wp.x - x;
    const dy = (wp.y - y) * 2.8;
    const dz = wp.z - z;
    const score = dx * dx + dy * dy + dz * dz;
    if (score < bestScore) {
      bestScore = score;
      best = wp;
    }
  }
  return best.zone;
}
