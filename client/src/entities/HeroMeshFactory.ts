import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HEROES, HeroId } from '../../../shared/heroes';
import { TeamId } from '../../../shared/protocol';

const WAIST_Y = 0.78;
const HIP_Y = 0.72;

export interface HeroRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  hipsGroup: THREE.Group;
  upperBody: THREE.Group;
  headGroup: THREE.Group;
  leftLeg: THREE.Group;
  leftKnee: THREE.Group;
  rightLeg: THREE.Group;
  rightKnee: THREE.Group;
  leftArm: THREE.Group;
  leftForearm: THREE.Group;
  rightArm: THREE.Group;
  rightForearm: THREE.Group;
  gunMount: THREE.Group;
  gunMeshes: Record<'rifle' | 'smg' | 'shotgun' | 'sniper' | 'pistol' | 'knife' | 'railgun', THREE.Group>;
  muzzleFlash: THREE.Mesh;
  wallhackGroup: THREE.Group;
  wallhackMat: THREE.MeshBasicMaterial;
  auraRing: THREE.Mesh;
  auraMat: THREE.MeshBasicMaterial;
  overheadHalo: THREE.Mesh;
  overheadHaloMat: THREE.MeshBasicMaterial;
  jetFlames?: THREE.Group;
  nameSprite: THREE.Sprite;
  hpBarGroup: THREE.Group;
  hpBarFill: THREE.Mesh;
  armorBarFill: THREE.Mesh;
  bodyMat: THREE.MeshStandardMaterial;
  armorMat: THREE.MeshStandardMaterial;
  glowMat: THREE.MeshBasicMaterial;
  holoShieldMat?: THREE.MeshBasicMaterial;
  shoulderOffsetX: number;
}

type PartFinish = 'fabric' | 'armor' | 'glow';

interface PartSpec {
  geo: THREE.BufferGeometry;
  color: number;
  finish?: PartFinish;
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

interface BakedTriBucket {
  fabric: THREE.BufferGeometry | null;
  armor: THREE.BufferGeometry | null;
  glow: THREE.BufferGeometry | null;
}

interface CachedHeroGeos {
  torso: BakedTriBucket;
  head: BakedTriBucket;
  thigh: BakedTriBucket;
  shin: BakedTriBucket;
  upperArm: BakedTriBucket;
  leftForearm: BakedTriBucket;
  rightForearm: BakedTriBucket;
  wallhackTorso: THREE.BufferGeometry;
  wallhackHead: THREE.BufferGeometry;
  hasHoloBuckler: boolean;
  shoulderOffsetX: number;
}

const HERO_GEO_CACHE = new Map<HeroId, CachedHeroGeos>();
const TMP_COLOR = new THREE.Color();

let cachedClownFaceMat: THREE.MeshStandardMaterial | null = null;
export const CLOWN_FACE_PLATE_GEO = new THREE.CylinderGeometry(
  0.194,
  0.174,
  0.305,
  14,
  1,
  true,
  Math.PI - 0.8,
  1.6
);

export function getClownFaceMaterial(): THREE.MeshStandardMaterial {
  if (cachedClownFaceMat) return cachedClownFaceMat;
  const loader = new THREE.TextureLoader();
  const tex = loader.load('/heroes/clown_face.jpg');
  tex.colorSpace = THREE.SRGBColorSpace;
  // Crop slightly from bottom so Android nav icons never appear & face fills the 3D mask cleanly
  tex.repeat.set(0.88, 0.8);
  tex.offset.set(0.06, 0.13);
  tex.needsUpdate = true;
  cachedClownFaceMat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.76,
    metalness: 0.0,
    emissive: 0x241c17,
    emissiveIntensity: 0.18
  });
  return cachedClownFaceMat;
}
// ============================================================================
// LOW-POLY FACETED TACTICAL HERO GEOMETRY (matches Ironyard Heroes concept art:
// chunky faceted armor plates, harness straps, belt pouches, knee pads, combat boots)
// ============================================================================

function lathe(
  profile: Array<[number, number]>,
  segments = 8,
  phiStart = 0,
  phiLength = Math.PI * 2
): THREE.BufferGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.0005, r), y));
  return new THREE.LatheGeometry(pts, segments, phiStart, phiLength);
}

/** Chunky trapezoid armor plate (faces -Z / +Z), centered on origin. */
function plate(topW: number, botW: number, h: number, d: number, bevel = 0.012): THREE.BufferGeometry {
  const hwT = topW * 0.5;
  const hwB = botW * 0.5;
  const hh = h * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hwB, -hh);
  shape.lineTo(hwB, -hh);
  shape.lineTo(hwT, hh);
  shape.lineTo(-hwT, hh);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: d,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 1
  });
  geo.translate(0, 0, -d * 0.5);
  return geo;
}

function box(w: number, h: number, d: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d);
}

function cyl(rt: number, rb: number, h: number, segs = 6): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(rt, rb, h, segs);
}

function gem(r: number, detail = 0): THREE.BufferGeometry {
  return new THREE.IcosahedronGeometry(r, detail);
}

function ball(r: number, segW = 8, segH = 6): THREE.BufferGeometry {
  return new THREE.SphereGeometry(r, segW, segH);
}

function dome(r: number, segW = 7, segH = 3, cover = 0.56): THREE.BufferGeometry {
  return new THREE.SphereGeometry(r, segW, segH, 0, Math.PI * 2, 0, Math.PI * cover);
}

/** Open faceted wrap-around band facing -Z (visors, goggle straps). */
function band(radius: number, height: number, arc: number, segs = 7): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(radius, radius * 0.96, height, segs, 1, true, Math.PI - arc * 0.5, arc);
}

/**
 * Bakes part specs into per-finish merged buckets with vertex colors.
 * Faceted look comes from `flatShading: true` on the shared materials.
 */
function bakeBucket(parts: PartSpec[], offsetY = 0): BakedTriBucket {
  const fabricList: THREE.BufferGeometry[] = [];
  const armorList: THREE.BufferGeometry[] = [];
  const glowList: THREE.BufferGeometry[] = [];

  for (const p of parts) {
    const src = p.geo.clone();
    p.geo.dispose();
    if (!src.getAttribute('normal')) src.computeVertexNormals();

    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(p.x ?? 0, (p.y ?? 0) + offsetY, p.z ?? 0),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0)),
      new THREE.Vector3(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1)
    );
    src.applyMatrix4(m);

    const g = src.index ? src.toNonIndexed() : src;
    if (g !== src) src.dispose();

    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    }

    const count = g.getAttribute('position').count;
    TMP_COLOR.setHex(p.color);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = TMP_COLOR.r;
      colors[i * 3 + 1] = TMP_COLOR.g;
      colors[i * 3 + 2] = TMP_COLOR.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const finish = p.finish ?? 'armor';
    if (finish === 'glow') glowList.push(g);
    else if (finish === 'fabric') fabricList.push(g);
    else armorList.push(g);
  }

  const mergeAndFree = (list: THREE.BufferGeometry[]): THREE.BufferGeometry | null => {
    if (list.length === 0) return null;
    const merged = mergeGeometries(list, false);
    list.forEach((g) => g.dispose());
    return merged ?? null;
  };

  return {
    fabric: mergeAndFree(fabricList),
    armor: mergeAndFree(armorList),
    glow: mergeAndFree(glowList)
  };
}

function mergeForWallhack(bucket: BakedTriBucket): THREE.BufferGeometry {
  const list: THREE.BufferGeometry[] = [];
  if (bucket.fabric) list.push(bucket.fabric.clone());
  if (bucket.armor) list.push(bucket.armor.clone());
  const merged = list.length > 1 ? mergeGeometries(list, false)! : list[0];
  if (list.length > 1) list.forEach((g) => g.dispose());
  return merged;
}

function attachBucket(
  parent: THREE.Object3D,
  bucket: BakedTriBucket,
  fabricMat: THREE.Material,
  armorMat: THREE.Material,
  glowMat: THREE.Material,
  castShadow = true
): void {
  if (bucket.fabric) {
    const m = new THREE.Mesh(bucket.fabric, fabricMat);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
  }
  if (bucket.armor) {
    const m = new THREE.Mesh(bucket.armor, armorMat);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
  }
  if (bucket.glow) {
    parent.add(new THREE.Mesh(bucket.glow, glowMat));
  }
}

// ---------------------------------------------------------------------------
// Shared limb / torso builders
// ---------------------------------------------------------------------------

interface LegPalette {
  suit: number;
  armor: number;
  knee: number;
  shin: number;
  boot: number;
  strap: number;
  pouch: number;
  glow?: number;
  bulky?: boolean;
}

/** Thigh (0..-0.35) with plate, strap, side pouches & knee pad; Shin (0..-0.375) with greave & chunky boot. */
function buildLegs(p: LegPalette): { thigh: PartSpec[]; shin: PartSpec[] } {
  const r = p.bulky ? 0.13 : 0.1;
  const thigh: PartSpec[] = [
    { geo: gem(r * 1.02, 0), color: p.suit, finish: 'fabric', y: -0.02 },
    { geo: cyl(r * 1.06, r * 0.86, 0.33, 7), color: p.suit, finish: 'fabric', y: -0.175 },
    { geo: plate(r * 1.65, r * 1.35, 0.17, 0.05), color: p.armor, finish: 'armor', y: -0.15, z: -r * 0.82 },
    { geo: cyl(r * 1.12, r * 1.1, 0.035, 7), color: p.strap, finish: 'fabric', y: -0.255 },
    { geo: box(0.05, 0.1, r * 1.2), color: p.pouch, finish: 'fabric', x: -r * 1.08, y: -0.2 },
    { geo: box(0.05, 0.1, r * 1.2), color: p.pouch, finish: 'fabric', x: r * 1.08, y: -0.2 },
    { geo: gem(r * 0.8, 0), color: p.knee, finish: 'armor', y: -0.34, z: -r * 0.68, sz: 0.62 }
  ];

  const shin: PartSpec[] = [
    { geo: gem(r * 0.86, 0), color: p.suit, finish: 'fabric', y: -0.01 },
    { geo: cyl(r * 0.9, r * 0.72, 0.27, 7), color: p.suit, finish: 'fabric', y: -0.15 },
    { geo: plate(r * 1.5, r * 1.15, 0.2, 0.05), color: p.shin, finish: 'armor', y: -0.15, z: -r * 0.74 },
    { geo: cyl(r * 0.98, r * 0.98, 0.03, 7), color: p.strap, finish: 'fabric', y: -0.255 },
    { geo: cyl(r * 0.94, r * 1.0, 0.1, 7), color: p.boot, finish: 'fabric', y: -0.31 },
    { geo: box(r * 1.75, 0.08, r * 2.8), color: p.boot, finish: 'fabric', y: -0.33, z: -r * 0.55 },
    { geo: box(r * 1.85, 0.03, r * 2.95), color: 0x0d0f12, finish: 'fabric', y: -0.36, z: -r * 0.55 },
    { geo: box(r * 1.6, 0.055, r * 0.85), color: p.shin, finish: 'armor', y: -0.315, z: -r * 1.55 }
  ];
  if (p.glow !== undefined) {
    shin.push({ geo: gem(0.03, 0), color: p.glow, finish: 'glow', x: r * 0.95, y: -0.25 });
  }
  return { thigh, shin };
}

interface ArmPalette {
  suit: number;
  plate: number;
  gauntlet: number;
  glove: number;
  elbow: number;
  glow?: number;
  bulky?: boolean;
}

/** Upper arm (0..-0.26) with armor band & elbow pad; Forearm (0..-0.26) with gauntlet + gloved fist. */
function buildArms(
  p: ArmPalette,
  extraLeft: PartSpec[] = []
): { upper: PartSpec[]; leftFore: PartSpec[]; rightFore: PartSpec[] } {
  const r = p.bulky ? 0.1 : 0.076;
  const upper: PartSpec[] = [
    { geo: gem(r * 1.08, 0), color: p.suit, finish: 'fabric', y: -0.01 },
    { geo: cyl(r * 1.0, r * 0.84, 0.25, 6), color: p.suit, finish: 'fabric', y: -0.13 },
    { geo: cyl(r * 1.14, r * 1.06, 0.1, 6), color: p.plate, finish: 'armor', y: -0.09 },
    { geo: gem(r * 0.82, 0), color: p.elbow, finish: 'armor', y: -0.255, z: 0.02, sz: 0.8 }
  ];

  const fore = (extras: PartSpec[]): PartSpec[] => {
    const list: PartSpec[] = [
      { geo: gem(r * 0.8, 0), color: p.suit, finish: 'fabric', y: -0.01 },
      { geo: cyl(r * 0.86, r * 0.72, 0.22, 6), color: p.suit, finish: 'fabric', y: -0.12 },
      { geo: cyl(r * 1.06, r * 0.92, 0.15, 6), color: p.gauntlet, finish: 'armor', y: -0.14 },
      { geo: box(r * 1.35, 0.085, r * 1.55), color: p.glove, finish: 'fabric', y: -0.258 },
      { geo: box(r * 1.4, 0.03, r * 0.55), color: p.elbow, finish: 'armor', y: -0.262, z: -r * 0.6 }
    ];
    if (p.glow !== undefined) {
      list.push({ geo: box(r * 0.32, 0.1, 0.014), color: p.glow, finish: 'glow', y: -0.14, z: -r * 1.06 });
    }
    return list.concat(extras);
  };

  return { upper, leftFore: fore(extraLeft), rightFore: fore([]) };
}

interface TorsoCoreOpts {
  waistR: number;
  chestR: number;
  depth: number;
  suit: number;
  belt: number;
  buckle: number;
  pouch: number;
}

/** Undersuit torso + neck + utility belt with buckle and pouches (world-space Y, faces -Z). */
function torsoCore(o: TorsoCoreOpts): PartSpec[] {
  const beltDepth = Math.max(0.74, o.depth + 0.08);
  const beltR = o.waistR * 1.12;
  return [
    {
      geo: lathe(
        [
          [o.waistR, 0.7],
          [o.waistR * 1.06, 0.84],
          [o.chestR * 0.88, 1.02],
          [o.chestR, 1.2],
          [o.chestR * 0.9, 1.34],
          [0.11, 1.43]
        ],
        8
      ),
      color: o.suit,
      finish: 'fabric',
      sz: o.depth
    },
    { geo: cyl(0.075, 0.09, 0.12, 6), color: o.suit, finish: 'fabric', y: 1.45 },
    { geo: cyl(beltR, beltR * 1.02, 0.075, 8), color: o.belt, finish: 'fabric', y: 0.76, sz: beltDepth },
    { geo: box(0.085, 0.06, 0.03), color: o.buckle, finish: 'armor', y: 0.76, z: -beltR * beltDepth - 0.012 },
    { geo: box(0.05, 0.1, 0.09), color: o.pouch, finish: 'fabric', x: -(beltR + 0.02), y: 0.74 },
    { geo: box(0.05, 0.1, 0.09), color: o.pouch, finish: 'fabric', x: beltR + 0.02, y: 0.74 },
    { geo: box(0.12, 0.09, 0.05), color: o.pouch, finish: 'fabric', y: 0.75, z: beltR * beltDepth + 0.02 }
  ];
}

/** Tactical harness: V-shaped shoulder straps + chest cross strap with buckle (front & back). */
function harness(frontZ: number, backZ: number, color: number, spread = 0.12, buckle = 0x6b7686): PartSpec[] {
  const len = 0.56;
  return [
    { geo: box(0.045, len, 0.02), color, finish: 'fabric', x: -spread, y: 1.04, z: frontZ, rz: 0.1 },
    { geo: box(0.045, len, 0.02), color, finish: 'fabric', x: spread, y: 1.04, z: frontZ, rz: -0.1 },
    { geo: box(spread * 2 + 0.08, 0.04, 0.02), color, finish: 'fabric', y: 1.02, z: frontZ - 0.004 },
    { geo: box(0.05, 0.05, 0.02), color: buckle, finish: 'armor', y: 1.02, z: frontZ - 0.014 },
    { geo: box(0.045, len, 0.02), color, finish: 'fabric', x: -spread, y: 1.04, z: backZ, rz: 0.1 },
    { geo: box(0.045, len, 0.02), color, finish: 'fabric', x: spread, y: 1.04, z: backZ, rz: -0.1 }
  ];
}

/** Layered faceted shoulder pauldrons (main dome + lower trim dome) on both sides. */
function shoulderPads(x: number, y: number, r: number, color: number, trim: number): PartSpec[] {
  const out: PartSpec[] = [];
  for (const s of [-1, 1]) {
    out.push({ geo: dome(r, 7, 3, 0.56), color, finish: 'armor', x: s * x, y, rz: -s * 0.5, sx: 1.05, sz: 1.18 });
    out.push({
      geo: dome(r * 0.82, 7, 2, 0.5),
      color: trim,
      finish: 'armor',
      x: s * (x + 0.035),
      y: y - r * 0.5,
      rz: -s * 0.85,
      sz: 1.12
    });
  }
  return out;
}

/**
 * Builds & caches low-poly faceted tactical hero geometries matching the concept art:
 * 1. VANGUARD: crimson helmet + black respirator mask, red twin-lens visor, headset antenna, harness & red plates
 * 2. AEGIS: heavy cobalt juggernaut armor, huge layered pauldrons, steel faceplate + blue visor slit, power pack
 * 3. MING GAY KING (spectre): faceted purple hood, angular black mask with glowing violet visor, segmented plates
 * 4. PULSE: white/cyan recon armor, twin-lens cyan visor + antennas, twin-pod jetpack with swept wings
 * 5. SPARK: orange engineer helmet, round glowing goggles over a bearded face, chest pouches, glowing belt cells
 */
function getOrBuildHeroGeos(heroId: HeroId): CachedHeroGeos {
  const cached = HERO_GEO_CACHE.get(heroId);
  if (cached) return cached;

  const suit = 0x1c2028;
  const carbon = 0x2a303b;
  const strap = 0x14171c;
  const steel = 0x6b7686;
  const pouch = 0x3a3f47;
  const boot = 0x191c22;
  const glove = 0x15181d;

  let torsoParts: PartSpec[] = [];
  let headParts: PartSpec[] = [];
  let legBuilt: { thigh: PartSpec[]; shin: PartSpec[] };
  let armBuilt: { upper: PartSpec[]; leftFore: PartSpec[]; rightFore: PartSpec[] };
  let hasHoloBuckler = false;
  let shoulderOffsetX = 0.35;

  if (heroId === 'vanguard') {
    const red = 0xd62828;
    const redLight = 0xef4444;
    const redDark = 0x9f1d1d;
    const glow = 0xff3b3b;
    const chestR = 0.28;
    const depth = 0.66;
    const frontZ = -chestR * depth;
    shoulderOffsetX = 0.35;

    torsoParts = [
      ...torsoCore({ waistR: 0.19, chestR, depth, suit, belt: carbon, buckle: steel, pouch }),
      { geo: plate(0.44, 0.34, 0.3, 0.07), color: red, finish: 'armor', y: 1.16, z: frontZ - 0.02 },
      { geo: plate(0.11, 0.03, 0.07, 0.02, 0.006), color: redDark, finish: 'armor', y: 1.21, z: frontZ - 0.07 },
      { geo: plate(0.28, 0.25, 0.075, 0.045), color: red, finish: 'armor', y: 0.97, z: frontZ + 0.005 },
      { geo: plate(0.25, 0.22, 0.07, 0.045), color: redLight, finish: 'armor', y: 0.885, z: frontZ + 0.02 },
      { geo: plate(0.13, 0.11, 0.22, 0.04), color: redDark, finish: 'armor', x: -0.25, y: 1.06, ry: Math.PI / 2 },
      { geo: plate(0.13, 0.11, 0.22, 0.04), color: redDark, finish: 'armor', x: 0.25, y: 1.06, ry: Math.PI / 2 },
      ...harness(frontZ - 0.075, -frontZ + 0.03, strap, 0.13),
      ...shoulderPads(0.35, 1.25, 0.15, red, redDark),
      { geo: cyl(0.13, 0.15, 0.06, 7), color: carbon, finish: 'fabric', y: 1.39 },
      { geo: box(0.06, 0.09, 0.04), color: pouch, finish: 'fabric', x: -0.1, y: 0.79, z: -0.2 },
      { geo: box(0.06, 0.09, 0.04), color: pouch, finish: 'fabric', x: 0.1, y: 0.79, z: -0.2 },
      // Back radio pack + whip antenna
      { geo: box(0.22, 0.24, 0.1), color: carbon, finish: 'armor', y: 1.12, z: -frontZ + 0.06 },
      { geo: box(0.16, 0.04, 0.02), color: glow, finish: 'glow', y: 1.18, z: -frontZ + 0.112 },
      { geo: cyl(0.006, 0.008, 0.3, 4), color: steel, finish: 'armor', x: 0.08, y: 1.38, z: -frontZ + 0.08 }
    ];

    headParts = [
      { geo: ball(0.2, 8, 6), color: red, finish: 'armor', y: 0.07, sy: 1.02, sz: 1.08 },
      { geo: box(0.05, 0.045, 0.3), color: redDark, finish: 'armor', y: 0.27 },
      { geo: ball(0.165, 8, 5), color: carbon, finish: 'armor', y: -0.02, z: -0.04, sy: 0.85 },
      { geo: plate(0.12, 0.08, 0.08, 0.04), color: strap, finish: 'armor', y: -0.06, z: -0.18 },
      { geo: box(0.08, 0.012, 0.012), color: steel, finish: 'armor', y: -0.05, z: -0.207 },
      { geo: band(0.212, 0.075, 1.7, 7), color: glow, finish: 'glow', y: 0.06, sz: 1.06 },
      { geo: box(0.02, 0.085, 0.02), color: carbon, finish: 'armor', y: 0.06, z: -0.226 },
      { geo: cyl(0.055, 0.055, 0.05, 6), color: carbon, finish: 'armor', x: -0.2, y: 0.04, rz: Math.PI / 2 },
      { geo: cyl(0.055, 0.055, 0.05, 6), color: carbon, finish: 'armor', x: 0.2, y: 0.04, rz: Math.PI / 2 },
      { geo: cyl(0.005, 0.008, 0.24, 4), color: steel, finish: 'armor', x: 0.21, y: 0.18, z: 0.04, rz: -0.1 }
    ];

    legBuilt = buildLegs({ suit, armor: red, knee: red, shin: red, boot, strap, pouch, glow });
    armBuilt = buildArms({ suit, plate: red, gauntlet: red, glove, elbow: carbon });
  } else if (heroId === 'aegis') {
    const blue = 0x2563eb;
    const blueLight = 0x3b82f6;
    const blueDark = 0x1e40af;
    const glow = 0x38bdf8;
    const chestR = 0.36;
    const depth = 0.72;
    const frontZ = -chestR * depth;
    hasHoloBuckler = true;
    shoulderOffsetX = 0.44;

    torsoParts = [
      ...torsoCore({ waistR: 0.24, chestR, depth, suit, belt: steel, buckle: blueDark, pouch }),
      { geo: plate(0.6, 0.46, 0.36, 0.12, 0.018), color: blue, finish: 'armor', y: 1.16, z: frontZ - 0.03 },
      { geo: box(0.06, 0.3, 0.04), color: blueDark, finish: 'armor', y: 1.14, z: frontZ - 0.11 },
      { geo: plate(0.26, 0.22, 0.12, 0.05), color: blueLight, finish: 'armor', x: -0.15, y: 1.27, z: frontZ - 0.09 },
      { geo: plate(0.26, 0.22, 0.12, 0.05), color: blueLight, finish: 'armor', x: 0.15, y: 1.27, z: frontZ - 0.09 },
      { geo: plate(0.38, 0.33, 0.08, 0.06), color: blue, finish: 'armor', y: 0.97, z: frontZ + 0.01 },
      { geo: plate(0.34, 0.3, 0.075, 0.06), color: blueLight, finish: 'armor', y: 0.885, z: frontZ + 0.03 },
      { geo: box(0.2, 0.09, 0.05), color: steel, finish: 'armor', y: 0.76, z: -0.27 },
      { geo: plate(0.15, 0.13, 0.17, 0.035), color: blue, finish: 'armor', x: -0.13, y: 0.64, z: -0.24, rx: 0.15 },
      { geo: plate(0.15, 0.13, 0.17, 0.035), color: blue, finish: 'armor', x: 0.13, y: 0.64, z: -0.24, rx: 0.15 },
      { geo: plate(0.15, 0.12, 0.26, 0.05), color: blueDark, finish: 'armor', x: -0.33, y: 1.05, ry: Math.PI / 2 },
      { geo: plate(0.15, 0.12, 0.26, 0.05), color: blueDark, finish: 'armor', x: 0.33, y: 1.05, ry: Math.PI / 2 },
      ...shoulderPads(0.46, 1.29, 0.24, blue, steel),
      { geo: cyl(0.2, 0.25, 0.09, 8), color: steel, finish: 'armor', y: 1.39 },
      // Shield-generator power pack
      { geo: box(0.36, 0.34, 0.16), color: blueDark, finish: 'armor', y: 1.12, z: -frontZ + 0.07 },
      { geo: cyl(0.09, 0.09, 0.03, 6), color: glow, finish: 'glow', y: 1.13, z: -frontZ + 0.16, rx: Math.PI / 2 },
      { geo: box(0.05, 0.22, 0.03), color: steel, finish: 'armor', x: -0.13, y: 1.12, z: -frontZ + 0.155 },
      { geo: box(0.05, 0.22, 0.03), color: steel, finish: 'armor', x: 0.13, y: 1.12, z: -frontZ + 0.155 }
    ];

    headParts = [
      { geo: ball(0.225, 8, 6), color: blue, finish: 'armor', y: 0.06, sz: 1.06 },
      { geo: box(0.06, 0.05, 0.32), color: steel, finish: 'armor', y: 0.29 },
      { geo: plate(0.26, 0.2, 0.13, 0.06), color: steel, finish: 'armor', y: -0.06, z: -0.21 },
      { geo: box(0.14, 0.014, 0.014), color: carbon, finish: 'armor', y: -0.06, z: -0.255 },
      { geo: band(0.236, 0.065, 1.45, 7), color: glow, finish: 'glow', y: 0.07, sz: 1.04 },
      { geo: box(0.05, 0.15, 0.15), color: blueDark, finish: 'armor', x: -0.2, y: 0.0, z: -0.04 },
      { geo: box(0.05, 0.15, 0.15), color: blueDark, finish: 'armor', x: 0.2, y: 0.0, z: -0.04 }
    ];

    legBuilt = buildLegs({ suit, armor: blue, knee: steel, shin: blue, boot: carbon, strap, pouch, bulky: true });
    armBuilt = buildArms({ suit, plate: blue, gauntlet: blue, glove, elbow: steel, bulky: true });
  } else if (heroId === 'spectre') {
    const purple = 0x8b5cf6;
    const violet = 0x7c3aed;
    const purpleDark = 0x4c1d95;
    const hood = 0x6a4bb0;
    const mask = 0x1c1828;
    const glow = 0xc084fc;
    const chestR = 0.26;
    const depth = 0.62;
    const frontZ = -chestR * depth;
    shoulderOffsetX = 0.33;

    torsoParts = [
      ...torsoCore({ waistR: 0.175, chestR, depth, suit: 0x16141c, belt: carbon, buckle: steel, pouch }),
      { geo: plate(0.19, 0.16, 0.15, 0.05), color: purple, finish: 'armor', x: -0.095, y: 1.19, z: frontZ - 0.015, rz: 0.05 },
      { geo: plate(0.19, 0.16, 0.15, 0.05), color: purple, finish: 'armor', x: 0.095, y: 1.19, z: frontZ - 0.015, rz: -0.05 },
      ...[1.04, 0.955, 0.87].flatMap((ry, row) =>
        [-0.056, 0.056].map(
          (rx): PartSpec => ({
            geo: plate(0.1, 0.09, 0.07, 0.035, 0.008),
            color: row === 1 ? purpleDark : violet,
            finish: 'armor',
            x: rx,
            y: ry,
            z: frontZ + 0.012 + row * 0.012
          })
        )
      ),
      { geo: box(0.012, 0.14, 0.012), color: glow, finish: 'glow', y: 1.1, z: frontZ - 0.035 },
      ...harness(frontZ - 0.06, -frontZ + 0.03, strap, 0.12),
      ...shoulderPads(0.33, 1.24, 0.14, purple, purpleDark),
      { geo: cyl(0.16, 0.2, 0.09, 7), color: hood, finish: 'fabric', y: 1.38 },
      { geo: plate(0.24, 0.3, 0.22, 0.03, 0.006), color: hood, finish: 'fabric', y: 1.28, z: -frontZ + 0.04, rx: -0.22 }
    ];

    const hoodProfile: Array<[number, number]> = [
      [0.235, -0.2],
      [0.25, -0.05],
      [0.235, 0.1],
      [0.17, 0.24],
      [0.07, 0.32],
      [0.005, 0.335]
    ];
    headParts = [
      { geo: ball(0.165, 8, 6), color: mask, finish: 'fabric', y: 0.04 },
      { geo: plate(0.2, 0.12, 0.2, 0.06), color: 0x231d33, finish: 'armor', y: 0.0, z: -0.13 },
      { geo: plate(0.19, 0.17, 0.035, 0.02, 0), color: glow, finish: 'glow', y: 0.06, z: -0.172 },
      // Faceted hood shell (open in front) + mirrored inner lining so the interior never shows through
      { geo: lathe(hoodProfile, 7, Math.PI + 0.75, Math.PI * 2 - 1.5), color: hood, finish: 'fabric', sz: 1.08 },
      {
        geo: lathe(
          hoodProfile.map(([r, y]): [number, number] => [r * 0.95, y]),
          7,
          Math.PI + 0.75,
          Math.PI * 2 - 1.5
        ),
        color: 0x120f18,
        finish: 'fabric',
        sx: -1,
        sz: 1.06
      }
    ];

    legBuilt = buildLegs({ suit: 0x16141c, armor: purple, knee: violet, shin: purple, boot, strap, pouch });
    armBuilt = buildArms({ suit: 0x16141c, plate: purple, gauntlet: purple, glove, elbow: purpleDark, glow });
  } else if (heroId === 'pulse') {
    const white = 0xe5e9ef;
    const cyan = 0x06b6d4;
    const cyanLight = 0x22d3ee;
    const gray = 0x8a94a3;
    const glow = 0x67e8f9;
    const chestR = 0.28;
    const depth = 0.66;
    const frontZ = -chestR * depth;
    const backZ = -frontZ;
    shoulderOffsetX = 0.35;

    torsoParts = [
      ...torsoCore({ waistR: 0.19, chestR, depth, suit: 0x232832, belt: carbon, buckle: cyan, pouch }),
      { geo: plate(0.44, 0.34, 0.3, 0.07), color: white, finish: 'armor', y: 1.16, z: frontZ - 0.02 },
      { geo: plate(0.14, 0.12, 0.1, 0.03), color: cyan, finish: 'armor', x: -0.11, y: 1.24, z: frontZ - 0.07 },
      { geo: plate(0.14, 0.12, 0.1, 0.03), color: cyan, finish: 'armor', x: 0.11, y: 1.24, z: frontZ - 0.07 },
      { geo: box(0.05, 0.2, 0.02), color: cyanLight, finish: 'armor', y: 1.1, z: frontZ - 0.067 },
      { geo: plate(0.28, 0.24, 0.08, 0.045), color: cyan, finish: 'armor', y: 0.95, z: frontZ + 0.005 },
      { geo: plate(0.25, 0.22, 0.07, 0.045), color: white, finish: 'armor', y: 0.87, z: frontZ + 0.02 },
      ...shoulderPads(0.36, 1.26, 0.155, cyan, white),
      { geo: cyl(0.13, 0.15, 0.06, 7), color: gray, finish: 'armor', y: 1.39 },
      // Twin-pod recon jetpack with swept wings & glowing thruster strips
      { geo: box(0.2, 0.3, 0.12), color: gray, finish: 'armor', y: 1.12, z: backZ + 0.07 },
      { geo: cyl(0.085, 0.075, 0.36, 6), color: white, finish: 'armor', x: -0.18, y: 1.05, z: backZ + 0.1 },
      { geo: cyl(0.085, 0.075, 0.36, 6), color: white, finish: 'armor', x: 0.18, y: 1.05, z: backZ + 0.1 },
      { geo: cyl(0.09, 0.09, 0.05, 6), color: cyan, finish: 'armor', x: -0.18, y: 1.24, z: backZ + 0.1 },
      { geo: cyl(0.09, 0.09, 0.05, 6), color: cyan, finish: 'armor', x: 0.18, y: 1.24, z: backZ + 0.1 },
      { geo: cyl(0.06, 0.08, 0.08, 6), color: carbon, finish: 'armor', x: -0.18, y: 0.84, z: backZ + 0.1 },
      { geo: cyl(0.06, 0.08, 0.08, 6), color: carbon, finish: 'armor', x: 0.18, y: 0.84, z: backZ + 0.1 },
      { geo: box(0.022, 0.2, 0.02), color: glow, finish: 'glow', x: -0.18, y: 1.04, z: backZ + 0.185 },
      { geo: box(0.022, 0.2, 0.02), color: glow, finish: 'glow', x: 0.18, y: 1.04, z: backZ + 0.185 },
      { geo: plate(0.06, 0.2, 0.32, 0.03), color: white, finish: 'armor', x: -0.32, y: 1.24, z: backZ + 0.12, rz: 0.75 },
      { geo: plate(0.06, 0.2, 0.32, 0.03), color: white, finish: 'armor', x: 0.32, y: 1.24, z: backZ + 0.12, rz: -0.75 },
      { geo: box(0.02, 0.18, 0.035), color: cyan, finish: 'armor', x: -0.33, y: 1.25, z: backZ + 0.12, rz: 0.75 },
      { geo: box(0.02, 0.18, 0.035), color: cyan, finish: 'armor', x: 0.33, y: 1.25, z: backZ + 0.12, rz: -0.75 }
    ];

    headParts = [
      { geo: ball(0.205, 8, 6), color: white, finish: 'armor', y: 0.06, sz: 1.06 },
      { geo: box(0.1, 0.05, 0.28), color: cyan, finish: 'armor', y: 0.255 },
      { geo: band(0.212, 0.075, 1.5, 7), color: carbon, finish: 'armor', y: 0.05, sz: 1.04 },
      { geo: plate(0.075, 0.065, 0.04, 0.02, 0), color: glow, finish: 'glow', x: -0.055, y: 0.05, z: -0.226, rz: 0.12 },
      { geo: plate(0.075, 0.065, 0.04, 0.02, 0), color: glow, finish: 'glow', x: 0.055, y: 0.05, z: -0.226, rz: -0.12 },
      { geo: plate(0.2, 0.13, 0.12, 0.05), color: white, finish: 'armor', y: -0.06, z: -0.19 },
      { geo: box(0.05, 0.1, 0.12), color: cyan, finish: 'armor', x: -0.19, y: -0.01, z: -0.06 },
      { geo: box(0.05, 0.1, 0.12), color: cyan, finish: 'armor', x: 0.19, y: -0.01, z: -0.06 },
      { geo: cyl(0.05, 0.05, 0.05, 6), color: cyan, finish: 'armor', x: -0.205, y: 0.06, rz: Math.PI / 2 },
      { geo: cyl(0.05, 0.05, 0.05, 6), color: cyan, finish: 'armor', x: 0.205, y: 0.06, rz: Math.PI / 2 },
      { geo: cyl(0.005, 0.008, 0.2, 4), color: steel, finish: 'armor', x: -0.15, y: 0.3, z: 0.05, rz: 0.25 },
      { geo: cyl(0.005, 0.008, 0.2, 4), color: steel, finish: 'armor', x: 0.15, y: 0.3, z: 0.05, rz: -0.25 },
      { geo: gem(0.014, 0), color: glow, finish: 'glow', x: -0.175, y: 0.4, z: 0.05 },
      { geo: gem(0.014, 0), color: glow, finish: 'glow', x: 0.175, y: 0.4, z: 0.05 }
    ];

    legBuilt = buildLegs({ suit: 0x232832, armor: cyan, knee: cyan, shin: white, boot, strap, pouch, glow });
    armBuilt = buildArms({ suit: 0x232832, plate: cyan, gauntlet: white, glove, elbow: gray, glow });
  } else if (heroId === 'clown') {
    // MING THE CLOWN — emerald-green faceted tactical armor (Image 1) + real 3D photo face mask (Image 2)
    const green = 0x2d7a4f;
    const greenBright = 0x10b981;
    const greenDark = 0x1a4d33;
    const glow = 0x4ade80;
    const olive = 0x524c3c;
    const hair = 0x16181f;
    const hairHi = 0x242833;
    const skin = 0xd9a27e;
    const chestR = 0.29;
    const depth = 0.67;
    const frontZ = -chestR * depth;
    const backZ = -frontZ;
    shoulderOffsetX = 0.36;

    torsoParts = [
      ...torsoCore({ waistR: 0.195, chestR, depth, suit, belt: olive, buckle: steel, pouch: olive }),
      // Layered emerald faceted chest armor plates matching Image 1
      { geo: plate(0.21, 0.17, 0.18, 0.065), color: green, finish: 'armor', x: -0.105, y: 1.2, z: frontZ - 0.025, rz: 0.06 },
      { geo: plate(0.21, 0.17, 0.18, 0.065), color: green, finish: 'armor', x: 0.105, y: 1.2, z: frontZ - 0.025, rz: -0.06 },
      { geo: plate(0.13, 0.11, 0.14, 0.055), color: greenDark, finish: 'armor', y: 1.13, z: frontZ - 0.032 },
      { geo: plate(0.29, 0.25, 0.085, 0.048), color: green, finish: 'armor', y: 0.98, z: frontZ + 0.002 },
      { geo: plate(0.25, 0.22, 0.075, 0.045), color: greenDark, finish: 'armor', y: 0.89, z: frontZ + 0.018 },
      // Olive tactical harness + front chest ammo pouch
      ...harness(frontZ - 0.072, backZ + 0.03, olive, 0.135, steel),
      { geo: box(0.085, 0.11, 0.055), color: olive, finish: 'fabric', x: 0.12, y: 0.99, z: frontZ - 0.03 },
      // Emerald layered shoulder pauldrons + glowing neon-mint edge trim
      ...shoulderPads(0.36, 1.26, 0.165, green, greenDark),
      { geo: box(0.022, 0.09, 0.15), color: glow, finish: 'glow', x: -0.49, y: 1.22, z: -0.01, rz: 0.35 },
      { geo: box(0.022, 0.09, 0.15), color: glow, finish: 'glow', x: 0.49, y: 1.22, z: -0.01, rz: -0.35 },
      // Collar rim + back pack with mint glow core
      { geo: cyl(0.135, 0.16, 0.065, 7), color: greenDark, finish: 'armor', y: 1.39 },
      { geo: box(0.24, 0.28, 0.12), color: greenDark, finish: 'armor', y: 1.12, z: backZ + 0.065 },
      { geo: plate(0.19, 0.16, 0.2, 0.03), color: greenBright, finish: 'armor', y: 1.13, z: backZ + 0.13 },
      { geo: box(0.045, 0.16, 0.02), color: glow, finish: 'glow', y: 1.13, z: backZ + 0.15 }
    ];

    // Sculpted head + wavy parted black hair + emerald headset + boom mic (curved photo face plate attached in createHeroRig!)
    headParts = [
      { geo: ball(0.18, 8, 6), color: skin, finish: 'fabric', y: 0.015, sy: 1.08, sz: 0.94 },
      // Wavy parted black hair crown, side locks & back volume framing the face
      { geo: dome(0.215, 8, 4, 0.56), color: hair, finish: 'fabric', y: 0.07, z: 0.015, sy: 1.04, sz: 1.08 },
      { geo: gem(0.105, 0), color: hair, finish: 'fabric', x: -0.09, y: 0.21, z: -0.06, sx: 1.2, sy: 0.72, sz: 1.05 },
      { geo: gem(0.105, 0), color: hairHi, finish: 'fabric', x: 0.09, y: 0.21, z: -0.06, sx: 1.2, sy: 0.72, sz: 1.05 },
      { geo: gem(0.088, 0), color: hair, finish: 'fabric', x: -0.175, y: 0.11, z: -0.02, sy: 1.25 },
      { geo: gem(0.088, 0), color: hair, finish: 'fabric', x: 0.175, y: 0.11, z: -0.02, sy: 1.25 },
      { geo: ball(0.185, 7, 5), color: hair, finish: 'fabric', y: 0.04, z: 0.075, sy: 1.05 },
      // Emerald tactical headset ear-cups + glowing neon-mint accents + boom microphone
      { geo: cyl(0.062, 0.062, 0.052, 7), color: green, finish: 'armor', x: -0.195, y: 0.02, rz: Math.PI / 2 },
      { geo: cyl(0.062, 0.062, 0.052, 7), color: green, finish: 'armor', x: 0.195, y: 0.02, rz: Math.PI / 2 },
      { geo: cyl(0.042, 0.042, 0.058, 7), color: glow, finish: 'glow', x: -0.198, y: 0.02, rz: Math.PI / 2 },
      { geo: cyl(0.042, 0.042, 0.058, 7), color: glow, finish: 'glow', x: 0.198, y: 0.02, rz: Math.PI / 2 },
      { geo: box(0.014, 0.014, 0.15), color: carbon, finish: 'armor', x: -0.145, y: -0.055, z: -0.1, ry: -0.52 },
      { geo: gem(0.018, 0), color: glow, finish: 'glow', x: -0.08, y: -0.06, z: -0.175 }
    ];

    legBuilt = buildLegs({
      suit,
      armor: green,
      knee: greenBright,
      shin: green,
      boot,
      strap,
      pouch: olive,
      glow
    });
    armBuilt = buildArms({
      suit,
      plate: green,
      gauntlet: greenBright,
      glove,
      elbow: greenDark,
      glow
    });
  } else {
    // SPARK — orange field engineer
    const orange = 0xf59e0b;
    const orangeDark = 0xc2710c;
    const glow = 0xff9a3c;
    const skin = 0xd8a57f;
    const beard = 0x3b2f28;
    const tan = 0x4a4438;
    const chestR = 0.29;
    const depth = 0.68;
    const frontZ = -chestR * depth;
    const backZ = -frontZ;
    shoulderOffsetX = 0.36;

    const beltR = 0.2 * 1.12;
    const beltDepth = Math.max(0.74, depth + 0.08);
    const beltFrontZ = (bx: number): number =>
      -Math.sqrt(Math.max(0, 1 - (bx / beltR) ** 2)) * beltR * beltDepth - 0.022;

    torsoParts = [
      ...torsoCore({ waistR: 0.2, chestR, depth, suit: 0x2a2e36, belt: carbon, buckle: steel, pouch: tan }),
      { geo: plate(0.46, 0.36, 0.26, 0.07), color: orange, finish: 'armor', y: 1.19, z: frontZ - 0.02 },
      { geo: box(0.09, 0.1, 0.06), color: tan, finish: 'fabric', x: -0.11, y: 0.98, z: frontZ - 0.005 },
      { geo: box(0.09, 0.1, 0.06), color: tan, finish: 'fabric', y: 0.98, z: frontZ - 0.01 },
      { geo: box(0.09, 0.1, 0.06), color: tan, finish: 'fabric', x: 0.11, y: 0.98, z: frontZ - 0.005 },
      { geo: box(0.018, 0.12, 0.012), color: steel, finish: 'armor', x: 0.02, y: 1.02, z: frontZ - 0.05, rz: 0.4 },
      ...harness(frontZ - 0.075, backZ + 0.03, strap, 0.13),
      ...shoulderPads(0.36, 1.25, 0.16, orange, orangeDark),
      { geo: cyl(0.13, 0.15, 0.06, 7), color: carbon, finish: 'fabric', y: 1.39 },
      // Glowing power cells clipped along the belt (signature detail from concept art)
      ...[-0.17, -0.09, 0.09, 0.17].flatMap((bx): PartSpec[] => [
        { geo: cyl(0.045, 0.045, 0.04, 6), color: steel, finish: 'armor', x: bx, y: 0.76, z: beltFrontZ(bx), rx: Math.PI / 2 },
        { geo: cyl(0.033, 0.033, 0.02, 6), color: glow, finish: 'glow', x: bx, y: 0.76, z: beltFrontZ(bx) - 0.025, rx: Math.PI / 2 }
      ]),
      // Battery & tool backpack canisters
      { geo: cyl(0.095, 0.095, 0.3, 6), color: tan, finish: 'fabric', x: -0.1, y: 1.12, z: backZ + 0.08 },
      { geo: cyl(0.095, 0.095, 0.3, 6), color: carbon, finish: 'armor', x: 0.1, y: 1.12, z: backZ + 0.08 },
      { geo: box(0.03, 0.18, 0.02), color: glow, finish: 'glow', x: 0.1, y: 1.12, z: backZ + 0.18 }
    ];

    headParts = [
      { geo: ball(0.16, 8, 6), color: skin, finish: 'fabric', y: 0.0, sy: 1.08 },
      {
        geo: new THREE.SphereGeometry(0.163, 8, 4, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45),
        color: beard,
        finish: 'fabric',
        y: -0.005,
        sz: 1.03
      },
      { geo: box(0.035, 0.05, 0.04), color: skin, finish: 'fabric', y: -0.005, z: -0.165 },
      { geo: new THREE.SphereGeometry(0.195, 8, 4, 0, Math.PI * 2, 0, Math.PI * 0.5), color: orange, finish: 'armor', y: 0.06, sz: 1.06 },
      { geo: cyl(0.205, 0.205, 0.03, 8), color: orangeDark, finish: 'armor', y: 0.06, sz: 1.06 },
      { geo: box(0.08, 0.06, 0.05), color: carbon, finish: 'armor', y: 0.22, z: -0.12 },
      { geo: cyl(0.06, 0.06, 0.05, 6), color: carbon, finish: 'armor', x: -0.18, y: 0.02, rz: Math.PI / 2 },
      { geo: cyl(0.06, 0.06, 0.05, 6), color: carbon, finish: 'armor', x: 0.18, y: 0.02, rz: Math.PI / 2 },
      { geo: box(0.012, 0.012, 0.13), color: carbon, finish: 'armor', x: 0.15, y: -0.07, z: -0.08, ry: 0.5 },
      // Iconic round glowing engineer goggles + strap
      { geo: band(0.172, 0.025, Math.PI * 2, 8), color: carbon, finish: 'fabric', y: 0.06 },
      { geo: new THREE.TorusGeometry(0.052, 0.016, 5, 8), color: carbon, finish: 'armor', x: -0.065, y: 0.06, z: -0.162 },
      { geo: new THREE.TorusGeometry(0.052, 0.016, 5, 8), color: carbon, finish: 'armor', x: 0.065, y: 0.06, z: -0.162 },
      { geo: cyl(0.046, 0.046, 0.02, 8), color: glow, finish: 'glow', x: -0.065, y: 0.06, z: -0.17, rx: Math.PI / 2 },
      { geo: cyl(0.046, 0.046, 0.02, 8), color: glow, finish: 'glow', x: 0.065, y: 0.06, z: -0.17, rx: Math.PI / 2 },
      { geo: box(0.03, 0.015, 0.015), color: carbon, finish: 'armor', y: 0.06, z: -0.17 }
    ];

    legBuilt = buildLegs({ suit: 0x2a2e36, armor: orange, knee: orange, shin: orange, boot, strap, pouch: tan });
    armBuilt = buildArms({ suit: 0x2a2e36, plate: orange, gauntlet: orange, glove, elbow: carbon }, [
      // Grapple launcher + claw on the left gauntlet
      { geo: cyl(0.05, 0.05, 0.12, 6), color: steel, finish: 'armor', x: -0.09, y: -0.15, rz: Math.PI / 2 },
      { geo: cyl(0.04, 0.04, 0.02, 6), color: glow, finish: 'glow', x: -0.155, y: -0.15, rz: Math.PI / 2 },
      { geo: new THREE.ConeGeometry(0.012, 0.06, 4), color: steel, finish: 'armor', x: -0.11, y: -0.225, z: -0.02, rx: Math.PI },
      { geo: new THREE.ConeGeometry(0.012, 0.06, 4), color: steel, finish: 'armor', x: -0.07, y: -0.225, z: -0.02, rx: Math.PI },
      { geo: new THREE.ConeGeometry(0.012, 0.06, 4), color: steel, finish: 'armor', x: -0.09, y: -0.225, z: 0.02, rx: Math.PI }
    ]);
  }

  // Offset torso parts by -WAIST_Y so upperBody rotates cleanly right at the waist!
  const torso = bakeBucket(torsoParts, -WAIST_Y);
  const head = bakeBucket(headParts);
  const thigh = bakeBucket(legBuilt.thigh);
  const shin = bakeBucket(legBuilt.shin);
  const upperArm = bakeBucket(armBuilt.upper);
  const leftForearm = bakeBucket(armBuilt.leftFore);
  const rightForearm = bakeBucket(armBuilt.rightFore);

  const built: CachedHeroGeos = {
    torso,
    head,
    thigh,
    shin,
    upperArm,
    leftForearm,
    rightForearm,
    wallhackTorso: mergeForWallhack(torso),
    wallhackHead: mergeForWallhack(head),
    hasHoloBuckler,
    shoulderOffsetX
  };

  HERO_GEO_CACHE.set(heroId, built);
  return built;
}

const HOLO_BUCKLER_GEO = new THREE.CylinderGeometry(0.45, 0.45, 0.032, 6);
const HOLO_BUCKLER_RIM_GEO = new THREE.TorusGeometry(0.45, 0.022, 6, 6);
const MUZZLE_FLASH_GEO = new THREE.OctahedronGeometry(0.14, 0);
const AURA_RING_GEO = new THREE.TorusGeometry(0.62, 0.045, 6, 18);
const HALO_RING_GEO = new THREE.TorusGeometry(0.32, 0.035, 6, 14);
const JET_CONE_GEO = new THREE.ConeGeometry(0.075, 0.66, 6);
const HP_BG_GEO = new THREE.PlaneGeometry(1.06, 0.14);
const HP_FILL_GEO = new THREE.PlaneGeometry(1.0, 0.08);
const ARMOR_FILL_GEO = new THREE.PlaneGeometry(1.0, 0.045);
const HP_BG_MAT = new THREE.MeshBasicMaterial({ color: 0x090e1a, side: THREE.DoubleSide, transparent: true, opacity: 0.85 });
const HP_FILL_MAT = new THREE.MeshBasicMaterial({ color: 0x22c55e, side: THREE.DoubleSide });
const HP_ENEMY_FILL_MAT = new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide });
const ARMOR_FILL_MAT = new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide });

// Shared 3rd-person weapon materials (smooth metallic shading)
const GUN_DARK_MAT = new THREE.MeshStandardMaterial({ color: 0x222933, roughness: 0.36, metalness: 0.78 });
const GUN_ACCENT_MAT = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.65 });
const GUN_AWP_MAT = new THREE.MeshStandardMaterial({ color: 0x466341, roughness: 0.5, metalness: 0.25 });
const GUN_RAIL_MAT = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.26, metalness: 0.65 });
const GUN_KNIFE_MAT = new THREE.MeshStandardMaterial({ color: 0xdbe4ee, roughness: 0.2, metalness: 0.92 });
const GUN_RAIL_GLOW_MAT = new THREE.MeshBasicMaterial({ color: 0x22d3ee });

function createNameplateSprite(name: string, heroId: HeroId, isBot: boolean, team: TeamId): THREE.Sprite {
  const hero = HEROES[heroId];
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 56;
  const ctx = canvas.getContext('2d')!;

  const borderColor = team === 'red' ? '#ef4444' : team === 'blue' ? '#3b82f6' : hero.colorHex;
  ctx.fillStyle =
    team === 'red'
      ? 'rgba(69, 10, 10, 0.84)'
      : team === 'blue'
        ? 'rgba(12, 34, 74, 0.84)'
        : 'rgba(10, 15, 25, 0.78)';
  ctx.beginPath();
  ctx.roundRect(10, 8, 236, 40, 10);
  ctx.fill();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.font = '800 19px Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = team === 'red' ? '#fecaca' : team === 'blue' ? '#bfdbfe' : '#ffffff';
  const prefix = team === 'red' ? '[แดง] ' : team === 'blue' ? '[น้ำเงิน] ' : '';
  const label = isBot ? `${prefix}${name}` : `${prefix}${name}`;
  ctx.fillText(label.slice(0, 18), 128, 29);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true }));
  sprite.scale.set(1.55, 0.34, 1);
  sprite.position.set(0, 2.26, 0);
  return sprite;
}

function buildSculpted3rdPersonGun(
  kind: 'rifle' | 'smg' | 'shotgun' | 'sniper' | 'pistol' | 'knife' | 'railgun'
): THREE.Group {
  const g = new THREE.Group();
  g.position.set(0, 0.02, -0.14);

  if (kind === 'knife') {
    const blade = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.24, 4), GUN_KNIFE_MAT);
    blade.rotation.x = -Math.PI / 2;
    blade.scale.set(0.42, 1, 1.45);
    blade.position.set(0, 0.01, -0.14);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.12, 8), GUN_DARK_MAT);
    grip.rotation.x = Math.PI / 2;
    grip.position.set(0, 0, 0.02);
    g.add(blade, grip);
    return g;
  }

  const bodyMat = kind === 'sniper' ? GUN_AWP_MAT : kind === 'railgun' ? GUN_RAIL_MAT : GUN_DARK_MAT;
  const len =
    kind === 'pistol' ? 0.22 : kind === 'smg' ? 0.38 : kind === 'shotgun' ? 0.54 : kind === 'rifle' ? 0.56 : 0.66;
  const barrelLen =
    kind === 'pistol' ? 0.04 : kind === 'smg' ? 0.18 : kind === 'shotgun' ? 0.42 : kind === 'rifle' ? 0.3 : 0.54;

  const receiver = new THREE.Mesh(new THREE.CapsuleGeometry(kind === 'pistol' ? 0.03 : 0.044, len, 4, 10), bodyMat);
  receiver.rotation.x = Math.PI / 2;
  receiver.scale.set(0.82, 1, 1.22);
  g.add(receiver);

  if (barrelLen > 0) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, barrelLen, 8), GUN_ACCENT_MAT);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.014, -(len * 0.5 + barrelLen * 0.5));
    g.add(barrel);
  }

  if (kind === 'rifle' || kind === 'smg') {
    const mag = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.14, 4, 8), GUN_ACCENT_MAT);
    mag.position.set(0, -0.09, -0.06);
    mag.rotation.x = 0.22;
    g.add(mag);
  } else if (kind === 'sniper') {
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.024, 0.3, 10), GUN_DARK_MAT);
    scope.rotation.x = Math.PI / 2;
    scope.position.set(0, 0.085, -0.05);
    g.add(scope);
  } else if (kind === 'railgun') {
    const rail = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, len + barrelLen * 0.72, 4, 8), GUN_RAIL_GLOW_MAT);
    rail.rotation.x = Math.PI / 2;
    rail.position.set(0, 0.015, -barrelLen * 0.32);
    g.add(rail);
  }

  return g;
}

export function createHeroRig(heroId: HeroId, name: string, isBot: boolean, team: TeamId = 'none'): HeroRig {
  const geos = getOrBuildHeroGeos(heroId);
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Matte tactical fabric / carbon undersuit material (faceted low-poly shading like the concept art)
  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.04,
    flatShading: true
  });

  // Painted faceted armor plate material (semi-matte with a hint of metal)
  const armorMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.5,
    metalness: 0.22,
    flatShading: true
  });

  const glowMat = new THREE.MeshBasicMaterial({
    vertexColors: true
  });

  // ===== LOWER BODY (Hips + Articulated 2-Segment Thigh/Knee Legs) =====
  const hipsGroup = new THREE.Group();
  hipsGroup.position.set(0, HIP_Y, 0);
  bodyPivot.add(hipsGroup);

  const buildLeg = (sideX: number): { leg: THREE.Group; knee: THREE.Group } => {
    const leg = new THREE.Group();
    leg.position.set(sideX, 0, 0);
    attachBucket(leg, geos.thigh, bodyMat, armorMat, glowMat, true);

    const knee = new THREE.Group();
    knee.position.set(0, -0.35, 0);
    attachBucket(knee, geos.shin, bodyMat, armorMat, glowMat, true);
    leg.add(knee);
    return { leg, knee };
  };

  const leftBuilt = buildLeg(-0.155);
  const rightBuilt = buildLeg(0.155);
  hipsGroup.add(leftBuilt.leg, rightBuilt.leg);

  // ===== UPPER BODY (Spine/Waist Pivot at WAIST_Y = 0.78) =====
  const upperBody = new THREE.Group();
  upperBody.position.set(0, WAIST_Y, 0);
  bodyPivot.add(upperBody);

  attachBucket(upperBody, geos.torso, bodyMat, armorMat, glowMat, true);

  // Head group attached to upperBody (0.78 + 0.76 = 1.54 world Y)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.54 - WAIST_Y, 0);
  attachBucket(headGroup, geos.head, bodyMat, armorMat, glowMat, true);
  if (heroId === 'clown') {
    const faceMesh = new THREE.Mesh(CLOWN_FACE_PLATE_GEO, getClownFaceMaterial());
    faceMesh.position.set(0, 0.015, -0.01);
    headGroup.add(faceMesh);
  }
  upperBody.add(headGroup);

  // Articulated Left Arm (Shoulder + Elbow Forearm + Aegis Holo-Buckler)
  const leftArm = new THREE.Group();
  leftArm.position.set(-geos.shoulderOffsetX, 1.22 - WAIST_Y, -0.02);
  attachBucket(leftArm, geos.upperArm, bodyMat, armorMat, glowMat, false);

  const leftForearm = new THREE.Group();
  leftForearm.position.set(0, -0.26, 0);
  attachBucket(leftForearm, geos.leftForearm, bodyMat, armorMat, glowMat, false);

  let holoShieldMat: THREE.MeshBasicMaterial | undefined;
  if (geos.hasHoloBuckler) {
    holoShieldMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const buckler = new THREE.Mesh(HOLO_BUCKLER_GEO, holoShieldMat);
    buckler.rotation.set(0, 0, Math.PI / 2);
    buckler.position.set(-0.15, -0.15, 0);
    const rim = new THREE.Mesh(
      HOLO_BUCKLER_RIM_GEO,
      new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.78 })
    );
    rim.rotation.set(0, Math.PI / 2, 0);
    rim.position.copy(buckler.position);
    leftForearm.add(buckler, rim);
  }
  leftArm.add(leftForearm);
  upperBody.add(leftArm);

  // Articulated Right Arm (Shoulder + Elbow Forearm + 3rd-Person Weapon Mount)
  const rightArm = new THREE.Group();
  rightArm.position.set(geos.shoulderOffsetX, 1.22 - WAIST_Y, -0.02);
  attachBucket(rightArm, geos.upperArm, bodyMat, armorMat, glowMat, false);

  const rightForearm = new THREE.Group();
  rightForearm.position.set(0, -0.26, 0);
  attachBucket(rightForearm, geos.rightForearm, bodyMat, armorMat, glowMat, false);

  // Weapon mount sits cleanly in the gloved right hand and aligns -Z forward when forearm is horizontal!
  const gunMount = new THREE.Group();
  gunMount.position.set(-0.04, -0.27, -0.02);
  gunMount.rotation.x = -Math.PI / 2;
  rightForearm.add(gunMount);

  const gunMeshes = {
    rifle: buildSculpted3rdPersonGun('rifle'),
    smg: buildSculpted3rdPersonGun('smg'),
    shotgun: buildSculpted3rdPersonGun('shotgun'),
    sniper: buildSculpted3rdPersonGun('sniper'),
    pistol: buildSculpted3rdPersonGun('pistol'),
    knife: buildSculpted3rdPersonGun('knife'),
    railgun: buildSculpted3rdPersonGun('railgun')
  };
  for (const g of Object.values(gunMeshes)) {
    g.visible = false;
    gunMount.add(g);
  }

  const muzzleFlash = new THREE.Mesh(
    MUZZLE_FLASH_GEO,
    new THREE.MeshBasicMaterial({ color: 0xffdd55, transparent: true, opacity: 0.95 })
  );
  muzzleFlash.position.set(0, 0.03, -0.76);
  muzzleFlash.visible = false;
  gunMount.add(muzzleFlash);

  rightArm.add(rightForearm);
  upperBody.add(rightArm);

  // Pulse twin jetpack flames attached to upperBody so they tilt naturally with torso!
  let jetFlames: THREE.Group | undefined;
  if (heroId === 'pulse') {
    jetFlames = new THREE.Group();
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0x38f2ff,
      transparent: true,
      opacity: 0.88,
      depthWrite: false
    });
    const fL = new THREE.Mesh(JET_CONE_GEO, flameMat);
    fL.rotation.x = Math.PI;
    fL.position.set(-0.18, 0.5 - WAIST_Y, 0.285);
    const fR = new THREE.Mesh(JET_CONE_GEO, flameMat);
    fR.rotation.x = Math.PI;
    fR.position.set(0.18, 0.5 - WAIST_Y, 0.285);
    jetFlames.add(fL, fR);
    jetFlames.visible = false;
    upperBody.add(jetFlames);
  }

  // Articulated Red Glowing Wallhack Silhouette reusing merged smooth torso + head geos
  const wallhackMat = new THREE.MeshBasicMaterial({
    color: 0xff2a3a,
    transparent: true,
    opacity: 0.56,
    depthTest: false,
    depthWrite: false
  });
  const wallhackGroup = new THREE.Group();
  const whTorso = new THREE.Mesh(geos.wallhackTorso, wallhackMat);
  whTorso.position.set(0, WAIST_Y, 0);
  const whHead = new THREE.Mesh(geos.wallhackHead, wallhackMat);
  whHead.position.set(0, 1.54, 0);
  whTorso.renderOrder = 999;
  whHead.renderOrder = 999;
  wallhackGroup.add(whTorso, whHead);
  wallhackGroup.visible = false;
  root.add(wallhackGroup);

  // Dynamic body aura ring
  const auraMat = new THREE.MeshBasicMaterial({
    color: 0xef4444,
    transparent: true,
    opacity: 0.78,
    depthWrite: false
  });
  const auraRing = new THREE.Mesh(AURA_RING_GEO, auraMat);
  auraRing.rotation.x = Math.PI / 2;
  auraRing.position.set(0, 0.95, 0);
  auraRing.visible = false;
  root.add(auraRing);

  // Overhead status halo
  const overheadHaloMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.92,
    depthWrite: false
  });
  const overheadHalo = new THREE.Mesh(HALO_RING_GEO, overheadHaloMat);
  overheadHalo.rotation.x = Math.PI / 2;
  overheadHalo.position.set(0, 1.92, 0);
  overheadHalo.visible = false;
  root.add(overheadHalo);

  const nameSprite = createNameplateSprite(name, heroId, isBot, team);
  root.add(nameSprite);

  // Floating Health & Armor Bar
  const hpBarGroup = new THREE.Group();
  hpBarGroup.position.set(0, 2.02, 0);
  const hpBg = new THREE.Mesh(HP_BG_GEO, HP_BG_MAT);
  const hpBarFill = new THREE.Mesh(HP_FILL_GEO, team === 'blue' ? HP_FILL_MAT : HP_ENEMY_FILL_MAT);
  hpBarFill.position.set(0, -0.028, 0.012);
  const armorBarFill = new THREE.Mesh(ARMOR_FILL_GEO, ARMOR_FILL_MAT);
  armorBarFill.position.set(0, 0.042, 0.012);
  hpBarGroup.add(hpBg, hpBarFill, armorBarFill);
  hpBarGroup.visible = false;
  root.add(hpBarGroup);

  return {
    root,
    bodyPivot,
    hipsGroup,
    upperBody,
    headGroup,
    leftLeg: leftBuilt.leg,
    leftKnee: leftBuilt.knee,
    rightLeg: rightBuilt.leg,
    rightKnee: rightBuilt.knee,
    leftArm,
    leftForearm,
    rightArm,
    rightForearm,
    gunMount,
    gunMeshes,
    muzzleFlash,
    wallhackGroup,
    wallhackMat,
    auraRing,
    auraMat,
    overheadHalo,
    overheadHaloMat,
    jetFlames,
    nameSprite,
    hpBarGroup,
    hpBarFill,
    armorBarFill,
    bodyMat,
    armorMat,
    glowMat,
    holoShieldMat,
    shoulderOffsetX: geos.shoulderOffsetX
  };
}
