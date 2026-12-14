import { FFA_CONFIG, HIT_ZONE_MULTIPLIERS, HitZone } from './constants';
import { ARENA_BOUNDS, ARENA_BOXES, ARENA_RAMPS, ArenaBoxDef, ArenaRampDef } from './mapData';

export type Vec3Tuple = [number, number, number];

export interface RayHitResult {
  dist: number;
  point: Vec3Tuple;
  normal: Vec3Tuple;
}

export interface TargetHitboxQuery {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw?: number;
  crouching: boolean;
}

export interface PlayerHitResult {
  targetId: string;
  dist: number;
  zone: HitZone;
  multiplier: number;
  point: Vec3Tuple;
}

function rayIntersectOrientedBox(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  box: ArenaBoxDef
): RayHitResult | null {
  // Transform ray into box local frame
  const rx = ox - box.x;
  const ry = oy - box.y;
  const rz = oz - box.z;

  const rotY = box.rotY ?? 0;
  let lox = rx;
  let loz = rz;
  let ldx = dx;
  let ldz = dz;
  let cos = 1;
  let sin = 0;

  if (rotY !== 0) {
    cos = Math.cos(rotY);
    sin = Math.sin(rotY);
    lox = rx * cos - rz * sin;
    loz = rx * sin + rz * cos;
    ldx = dx * cos - dz * sin;
    ldz = dx * sin + dz * cos;
  }

  const hx = box.w * 0.5;
  const hy = box.h * 0.5;
  const hz = box.d * 0.5;

  let tMin = 0.001;
  let tMax = maxDist;
  let nx = 0;
  let ny = 0;
  let nz = 0;

  // X slab
  if (Math.abs(ldx) < 1e-8) {
    if (lox < -hx || lox > hx) return null;
  } else {
    const inv = 1 / ldx;
    let t1 = (-hx - lox) * inv;
    let t2 = (hx - lox) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      nx = sign;
      ny = 0;
      nz = 0;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  // Y slab
  if (Math.abs(dy) < 1e-8) {
    if (ry < -hy || ry > hy) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (-hy - ry) * inv;
    let t2 = (hy - ry) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      nx = 0;
      ny = sign;
      nz = 0;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  // Z slab
  if (Math.abs(ldz) < 1e-8) {
    if (loz < -hz || loz > hz) return null;
  } else {
    const inv = 1 / ldz;
    let t1 = (-hz - loz) * inv;
    let t2 = (hz - loz) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      nx = 0;
      ny = 0;
      nz = sign;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  // Rotate normal back to world space
  let wnx = nx;
  let wnz = nz;
  if (rotY !== 0) {
    wnx = nx * cos + nz * sin;
    wnz = -nx * sin + nz * cos;
  }

  return {
    dist: tMin,
    point: [ox + dx * tMin, oy + dy * tMin, oz + dz * tMin],
    normal: [wnx, ny, wnz]
  };
}

function rayIntersectRamp(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  ramp: ArenaRampDef
): RayHitResult | null {
  const minX = ramp.centerX - ramp.width * 0.5;
  const maxX = ramp.centerX + ramp.width * 0.5;
  const minZ = Math.min(ramp.zBottom, ramp.zTop);
  const maxZ = Math.max(ramp.zBottom, ramp.zTop);

  // Intersect bounding box of ramp first, then clip against sloped top plane
  const run = ramp.zTop - ramp.zBottom; // Negative for West ramp, positive for East ramp
  const slopeLen = Math.hypot(run, ramp.height);
  // Outward unit normal of top sloped surface: y*(|run|) - (z - zBottom)*sign(run)*height <= 0 -> normal (0, |run|/L, -sign(run)*height/L)
  const s = run < 0 ? 1 : -1;
  const pNy = Math.abs(run) / slopeLen;
  const pNz = (s * ramp.height) / slopeLen;
  // Plane passes through (0, 0, zBottom): pNy * y + pNz * (z - zBottom) <= 0 is inside the wedge

  const planes: Array<{ nx: number; ny: number; nz: number; d: number }> = [
    { nx: -1, ny: 0, nz: 0, d: -minX },
    { nx: 1, ny: 0, nz: 0, d: maxX },
    { nx: 0, ny: -1, nz: 0, d: 0 },
    { nx: 0, ny: 0, nz: -1, d: -minZ },
    { nx: 0, ny: 0, nz: 1, d: maxZ },
    { nx: 0, ny: pNy, nz: pNz, d: pNz * ramp.zBottom }
  ];

  let tEnter = 0.001;
  let tExit = maxDist;
  let hitNormal: Vec3Tuple = [0, 1, 0];

  for (const p of planes) {
    const denom = p.nx * dx + p.ny * dy + p.nz * dz;
    const dist = p.nx * ox + p.ny * oy + p.nz * oz - p.d;
    if (Math.abs(denom) < 1e-8) {
      if (dist > 0) return null;
    } else {
      const t = -dist / denom;
      if (denom < 0) {
        if (t > tEnter) {
          tEnter = t;
          hitNormal = [p.nx, p.ny, p.nz];
        }
      } else {
        if (t < tExit) tExit = t;
      }
      if (tEnter > tExit) return null;
    }
  }

  return {
    dist: tEnter,
    point: [ox + dx * tEnter, oy + dy * tEnter, oz + dz * tEnter],
    normal: hitNormal
  };
}

export function rayIntersectArena(
  origin: Vec3Tuple,
  dir: Vec3Tuple,
  maxDist: number
): RayHitResult | null {
  return rayIntersectArenaSkipBox(origin, dir, maxDist, -1).hit;
}

function rayIntersectArenaSkipBox(
  origin: Vec3Tuple,
  dir: Vec3Tuple,
  maxDist: number,
  skipBoxIdx: number
): { hit: RayHitResult | null; boxIdx: number } {
  let closest: RayHitResult | null = null;
  let bestDist = maxDist;
  let hitIdx = -1;

  for (let i = 0; i < ARENA_BOXES.length; i++) {
    if (i === skipBoxIdx) continue;
    const box = ARENA_BOXES[i];
    if (box.solid === false) continue;
    const hit = rayIntersectOrientedBox(
      origin[0],
      origin[1],
      origin[2],
      dir[0],
      dir[1],
      dir[2],
      bestDist,
      box
    );
    if (hit && hit.dist < bestDist) {
      bestDist = hit.dist;
      closest = hit;
      hitIdx = i;
    }
  }

  for (let i = 0; i < ARENA_RAMPS.length; i++) {
    const hit = rayIntersectRamp(
      origin[0],
      origin[1],
      origin[2],
      dir[0],
      dir[1],
      dir[2],
      bestDist,
      ARENA_RAMPS[i]
    );
    if (hit && hit.dist < bestDist) {
      bestDist = hit.dist;
      closest = hit;
      hitIdx = -2 - i;
    }
  }

  return { hit: closest, boxIdx: hitIdx };
}

export interface PiercingRayHitResult {
  hit: RayHitResult | null;
  firstWallDist: number;
}

/**
 * Computes maximum ray distance allowing piercing through 1 wall/container layer
 * and reports the distance to the first wall layer so server can distinguish wallbangs.
 */
export function rayIntersectArenaPiercingDetailed(
  origin: Vec3Tuple,
  dir: Vec3Tuple,
  maxDist: number
): PiercingRayHitResult {
  const first = rayIntersectArenaSkipBox(origin, dir, maxDist, -1);
  if (!first.hit) return { hit: null, firstWallDist: Infinity };
  // Indices 0..4 are floor & outer perimeter walls (impenetrable)
  if (first.boxIdx >= 0 && first.boxIdx <= 4) {
    return { hit: first.hit, firstWallDist: first.hit.dist };
  }

  // Step past the first hit box by casting again from first hit point skipping that box
  const remDist = maxDist - first.hit.dist;
  if (remDist <= 0.2) return { hit: first.hit, firstWallDist: first.hit.dist };

  const nextOrigin: Vec3Tuple = [
    first.hit.point[0] + dir[0] * 0.08,
    first.hit.point[1] + dir[1] * 0.08,
    first.hit.point[2] + dir[2] * 0.08
  ];
  const second = rayIntersectArenaSkipBox(nextOrigin, dir, remDist, first.boxIdx);
  if (!second.hit) return { hit: null, firstWallDist: first.hit.dist };
  return {
    hit: {
      dist: first.hit.dist + 0.08 + second.hit.dist,
      point: second.hit.point,
      normal: second.hit.normal
    },
    firstWallDist: first.hit.dist
  };
}

/**
 * Computes maximum ray distance allowing piercing through 1 wall/container layer
 * (used by Pulse's Railgun Overcharge Ultimate). Floor & perimeter walls do not pierce.
 */
export function rayIntersectArenaPiercing(
  origin: Vec3Tuple,
  dir: Vec3Tuple,
  maxDist: number
): RayHitResult | null {
  return rayIntersectArenaPiercingDetailed(origin, dir, maxDist).hit;
}

/**
 * Ray-vs-oriented-box helper exposed for deployable shields, turrets, and mines.
 */
export function rayIntersectCustomBox(
  origin: Vec3Tuple,
  dir: Vec3Tuple,
  maxDist: number,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  rotY = 0
): RayHitResult | null {
  return rayIntersectOrientedBox(origin[0], origin[1], origin[2], dir[0], dir[1], dir[2], maxDist, {
    x,
    y,
    z,
    w,
    h,
    d,
    rotY,
    material: 'darkSteel'
  });
}

export function rayIntersectSphere(
  origin: Vec3Tuple,
  dir: Vec3Tuple,
  maxDist: number,
  cx: number,
  cy: number,
  cz: number,
  radius: number
): RayHitResult | null {
  const ocx = origin[0] - cx;
  const ocy = origin[1] - cy;
  const ocz = origin[2] - cz;
  const b = ocx * dir[0] + ocy * dir[1] + ocz * dir[2];
  const c = ocx * ocx + ocy * ocy + ocz * ocz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sqrtDisc = Math.sqrt(disc);
  let t = -b - sqrtDisc;
  if (t < 0.001) {
    t = -b + sqrtDisc;
    if (t < 0.001) return null;
  }
  if (t > maxDist) return null;
  const px = origin[0] + dir[0] * t;
  const py = origin[1] + dir[1] * t;
  const pz = origin[2] + dir[2] * t;
  const invR = radius > 1e-6 ? 1 / radius : 1;
  return {
    dist: t,
    point: [px, py, pz],
    normal: [(px - cx) * invR, (py - cy) * invR, (pz - cz) * invR]
  };
}

export function segmentIntersectsSphere(
  a: Vec3Tuple,
  b: Vec3Tuple,
  cx: number,
  cy: number,
  cz: number,
  radius: number
): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const lenSq = dx * dx + dy * dy + dz * dz;
  if (lenSq < 1e-8) {
    const ox = a[0] - cx;
    const oy = a[1] - cy;
    const oz = a[2] - cz;
    return ox * ox + oy * oy + oz * oz <= radius * radius;
  }
  const t = Math.max(
    0,
    Math.min(1, ((cx - a[0]) * dx + (cy - a[1]) * dy + (cz - a[2]) * dz) / lenSq)
  );
  const px = a[0] + dx * t - cx;
  const py = a[1] + dy * t - cy;
  const pz = a[2] + dz * t - cz;
  return px * px + py * py + pz * pz <= radius * radius;
}

export function hasArenaLineOfSight(a: Vec3Tuple, b: Vec3Tuple): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.25) return true;
  const inv = 1 / dist;
  const hit = rayIntersectArena(a, [dx * inv, dy * inv, dz * inv], dist - 0.2);
  return hit === null;
}

/**
 * Authoritative server hitbox raycast testing Head (2.0x), Torso (1.0x), and Limbs (0.8x).
 */
export function rayIntersectPlayers(
  origin: Vec3Tuple,
  dir: Vec3Tuple,
  maxDist: number,
  targets: TargetHitboxQuery[]
): PlayerHitResult | null {
  let best: PlayerHitResult | null = null;
  let bestDist = maxDist;

  for (const t of targets) {
    // Quick horizontal broadphase cull
    const vx = t.x - origin[0];
    const vy = t.y + 0.9 - origin[1];
    const vz = t.z - origin[2];
    const proj = vx * dir[0] + vy * dir[1] + vz * dir[2];
    if (proj < -0.5 || proj > bestDist + 0.8) continue;

    const yaw = t.yaw ?? 0;

    const headBox: ArenaBoxDef = t.crouching
      ? { x: t.x, y: t.y + 1.04, z: t.z, w: 0.44, h: 0.42, d: 0.44, rotY: yaw, material: 'darkSteel' }
      : { x: t.x, y: t.y + 1.57, z: t.z, w: 0.44, h: 0.42, d: 0.44, rotY: yaw, material: 'darkSteel' };

    const torsoBox: ArenaBoxDef = t.crouching
      ? { x: t.x, y: t.y + 0.62, z: t.z, w: 0.68, h: 0.46, d: 0.48, rotY: yaw, material: 'darkSteel' }
      : { x: t.x, y: t.y + 1.04, z: t.z, w: 0.68, h: 0.68, d: 0.48, rotY: yaw, material: 'darkSteel' };

    const limbsBox: ArenaBoxDef = t.crouching
      ? { x: t.x, y: t.y + 0.2, z: t.z, w: 0.64, h: 0.4, d: 0.44, rotY: yaw, material: 'darkSteel' }
      : { x: t.x, y: t.y + 0.35, z: t.z, w: 0.56, h: 0.7, d: 0.42, rotY: yaw, material: 'darkSteel' };

    const checks: Array<{ zone: HitZone; box: ArenaBoxDef }> = [
      { zone: 'head', box: headBox },
      { zone: 'torso', box: torsoBox },
      { zone: 'limbs', box: limbsBox }
    ];

    let targetClosest: { dist: number; zone: HitZone; point: Vec3Tuple } | null = null;
    for (const c of checks) {
      const hit = rayIntersectOrientedBox(
        origin[0],
        origin[1],
        origin[2],
        dir[0],
        dir[1],
        dir[2],
        bestDist,
        c.box
      );
      if (hit) {
        // Favor head if distances are nearly identical (edge grazing)
        const headBias = c.zone === 'head' ? -0.08 : 0;
        const currentBias = targetClosest?.zone === 'head' ? -0.08 : 0;
        if (!targetClosest || hit.dist + headBias < targetClosest.dist + currentBias) {
          targetClosest = { dist: hit.dist, zone: c.zone, point: hit.point };
        }
      }
    }

    if (targetClosest && targetClosest.dist < bestDist) {
      bestDist = targetClosest.dist;
      best = {
        targetId: t.id,
        dist: targetClosest.dist,
        zone: targetClosest.zone,
        multiplier: HIT_ZONE_MULTIPLIERS[targetClosest.zone],
        point: targetClosest.point
      };
    }
  }

  return best;
}

/**
 * Collateral multi-pierce raycast for Pulse Railgun Overcharge:
 * returns ALL players intersected along the ray from 0..maxDist sorted by distance ascending.
 */
export function rayIntersectAllPlayers(
  origin: Vec3Tuple,
  dir: Vec3Tuple,
  maxDist: number,
  targets: TargetHitboxQuery[]
): PlayerHitResult[] {
  const hits: PlayerHitResult[] = [];

  for (const t of targets) {
    const vx = t.x - origin[0];
    const vy = t.y + 0.9 - origin[1];
    const vz = t.z - origin[2];
    const proj = vx * dir[0] + vy * dir[1] + vz * dir[2];
    if (proj < -0.5 || proj > maxDist + 0.8) continue;

    const yaw = t.yaw ?? 0;
    const headBox: ArenaBoxDef = t.crouching
      ? { x: t.x, y: t.y + 1.04, z: t.z, w: 0.44, h: 0.42, d: 0.44, rotY: yaw, material: 'darkSteel' }
      : { x: t.x, y: t.y + 1.57, z: t.z, w: 0.44, h: 0.42, d: 0.44, rotY: yaw, material: 'darkSteel' };
    const torsoBox: ArenaBoxDef = t.crouching
      ? { x: t.x, y: t.y + 0.62, z: t.z, w: 0.68, h: 0.46, d: 0.48, rotY: yaw, material: 'darkSteel' }
      : { x: t.x, y: t.y + 1.04, z: t.z, w: 0.68, h: 0.68, d: 0.48, rotY: yaw, material: 'darkSteel' };
    const limbsBox: ArenaBoxDef = t.crouching
      ? { x: t.x, y: t.y + 0.2, z: t.z, w: 0.64, h: 0.4, d: 0.44, rotY: yaw, material: 'darkSteel' }
      : { x: t.x, y: t.y + 0.35, z: t.z, w: 0.56, h: 0.7, d: 0.42, rotY: yaw, material: 'darkSteel' };

    const checks: Array<{ zone: HitZone; box: ArenaBoxDef }> = [
      { zone: 'head', box: headBox },
      { zone: 'torso', box: torsoBox },
      { zone: 'limbs', box: limbsBox }
    ];

    let targetClosest: { dist: number; zone: HitZone; point: Vec3Tuple } | null = null;
    for (const c of checks) {
      const hit = rayIntersectOrientedBox(
        origin[0],
        origin[1],
        origin[2],
        dir[0],
        dir[1],
        dir[2],
        maxDist,
        c.box
      );
      if (hit) {
        const headBias = c.zone === 'head' ? -0.08 : 0;
        const currentBias = targetClosest?.zone === 'head' ? -0.08 : 0;
        if (!targetClosest || hit.dist + headBias < targetClosest.dist + currentBias) {
          targetClosest = { dist: hit.dist, zone: c.zone, point: hit.point };
        }
      }
    }

    if (targetClosest) {
      hits.push({
        targetId: t.id,
        dist: targetClosest.dist,
        zone: targetClosest.zone,
        multiplier: HIT_ZONE_MULTIPLIERS[targetClosest.zone],
        point: targetClosest.point
      });
    }
  }

  hits.sort((a, b) => a.dist - b.dist);
  return hits;
}

/**
 * Computes closest distance between point P and 3D segment AB (used for Spark Laser Tripwire & Vanguard Dash collision).
 */
export function pointToSegmentDist(p: Vec3Tuple, a: Vec3Tuple, b: Vec3Tuple): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq < 1e-8) {
    return Math.hypot(p[0] - a[0], p[1] - a[1], p[2] - a[2]);
  }
  const t = Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / lenSq)
  );
  const cx = a[0] + abx * t;
  const cy = a[1] + aby * t;
  const cz = a[2] + abz * t;
  return Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz);
}

/**
 * Analytic ground/ramp/upper-deck elevation query for server bot physics & position validation.
 */
export function getSupportFloorY(x: number, z: number, feetY: number): number {
  let supportY = 0;

  // Check sloped concrete ramps
  for (const r of ARENA_RAMPS) {
    const minX = r.centerX - r.width * 0.5 - 0.15;
    const maxX = r.centerX + r.width * 0.5 + 0.15;
    const minZ = Math.min(r.zBottom, r.zTop) - 0.15;
    const maxZ = Math.max(r.zBottom, r.zTop) + 0.15;
    if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) {
      const t = Math.max(0, Math.min(1, (z - r.zBottom) / (r.zTop - r.zBottom)));
      const rampY = t * r.height;
      if (rampY <= feetY + 0.85 && rampY > supportY) {
        supportY = rampY;
      }
    }
  }

  // Check walkable boxes (containers, catwalks, crates)
  for (let i = 1; i < ARENA_BOXES.length; i++) {
    const b = ARENA_BOXES[i];
    if (b.solid === false) continue;
    const topY = b.y + b.h * 0.5;
    if (topY > feetY + 0.72 || topY <= supportY) continue;

    const dx = x - b.x;
    const dz = z - b.z;
    let lx = dx;
    let lz = dz;
    if (b.rotY) {
      const c = Math.cos(b.rotY);
      const s = Math.sin(b.rotY);
      lx = dx * c - dz * s;
      lz = dx * s + dz * c;
    }
    if (Math.abs(lx) <= b.w * 0.5 + 0.22 && Math.abs(lz) <= b.d * 0.5 + 0.22) {
      supportY = topY;
    }
  }

  return supportY;
}

/**
 * Horizontal circle-vs-arena pushout for authoritative server bot locomotion.
 */
export function resolveBotHorizontalCollision(
  x: number,
  feetY: number,
  z: number,
  radius: number = FFA_CONFIG.PLAYER_RADIUS
): { x: number; z: number } {
  let px = Math.max(-ARENA_BOUNDS.halfX + radius, Math.min(ARENA_BOUNDS.halfX - radius, x));
  let pz = Math.max(-ARENA_BOUNDS.halfZ + radius, Math.min(ARENA_BOUNDS.halfZ - radius, z));

  for (let i = 5; i < ARENA_BOXES.length; i++) {
    const b = ARENA_BOXES[i];
    if (b.solid === false) continue;
    const minY = b.y - b.h * 0.5;
    const maxY = b.y + b.h * 0.5;
    // Skip if clearly above or below the bot's body
    if (maxY <= feetY + 0.48 || minY >= feetY + 1.65) continue;

    const dx = px - b.x;
    const dz = pz - b.z;
    const rotY = b.rotY ?? 0;
    const cos = rotY ? Math.cos(rotY) : 1;
    const sin = rotY ? Math.sin(rotY) : 0;

    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;

    const hx = b.w * 0.5;
    const hz = b.d * 0.5;
    const clampedX = Math.max(-hx, Math.min(hx, lx));
    const clampedZ = Math.max(-hz, Math.min(hz, lz));

    const diffX = lx - clampedX;
    const diffZ = lz - clampedZ;
    const distSq = diffX * diffX + diffZ * diffZ;

    if (distSq < radius * radius) {
      let pushX = 0;
      let pushZ = 0;
      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const pen = radius - dist;
        pushX = (diffX / dist) * pen;
        pushZ = (diffZ / dist) * pen;
      } else {
        const penX = hx - Math.abs(lx) + radius;
        const penZ = hz - Math.abs(lz) + radius;
        if (penX < penZ) {
          pushX = lx >= 0 ? penX : -penX;
        } else {
          pushZ = lz >= 0 ? penZ : -penZ;
        }
      }

      px += pushX * cos + pushZ * sin;
      pz += -pushX * sin + pushZ * cos;
    }
  }

  return { x: px, z: pz };
}
