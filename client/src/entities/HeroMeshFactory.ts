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

// ============================================================================
// SMOOTH SCULPTED PROCEDURAL GEOMETRY HELPERS (Stylized Overwatch / Valorant)
// ============================================================================

/**
 * Builds a smooth contoured anatomical lathe profile (torso, thigh, calf, hood, helmet shell).
 * Profile points are [radius, localY] from bottom to top.
 */
function makeLatheProfile(
  profile: Array<[number, number]>,
  segments = 16,
  phiStart = 0,
  phiLength = Math.PI * 2
): THREE.BufferGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.0005, r), y));
  const geo = new THREE.LatheGeometry(pts, segments, phiStart, phiLength);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a smooth tapered beveled armor plate centered on origin using ExtrudeGeometry.
 */
function makeBeveledPlate(
  topWidth: number,
  botWidth: number,
  height: number,
  depth: number,
  bevel = 0.022
): THREE.BufferGeometry {
  const hwT = topWidth * 0.5;
  const hwB = botWidth * 0.5;
  const hh = height * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hwB, -hh);
  shape.lineTo(hwB, -hh);
  shape.lineTo(hwT, hh);
  shape.lineTo(-hwT, hh);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 8
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a sleek contoured wrap-around visor shell curving around -Z (face front).
 */
function makeCurvedVisor(radius: number, height: number, arcRad: number, segments = 14): THREE.BufferGeometry {
  // CylinderGeometry angle 0 is +Z; PI is -Z (face front)
  const geo = new THREE.CylinderGeometry(
    radius,
    radius * 0.96,
    height,
    segments,
    1,
    true,
    Math.PI - arcRad * 0.5,
    arcRad
  );
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a contoured rounded shoulder pauldron dome shell.
 */
function makePauldronShell(radius: number, segsW = 14, segsH = 10): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(radius, segsW, segsH, 0, Math.PI * 2, 0, Math.PI * 0.62);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a smooth stylized flowing cloth tail / scarf panel with bevels.
 */
function makeClothPanel(topW: number, botW: number, len: number, thick = 0.025): THREE.BufferGeometry {
  const hwT = topW * 0.5;
  const hwB = botW * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hwT, 0);
  shape.lineTo(hwT, 0);
  shape.quadraticCurveTo(hwB * 1.08, -len * 0.55, hwB, -len);
  shape.quadraticCurveTo(0, -len * 1.07, -hwB, -len);
  shape.quadraticCurveTo(-hwB * 1.08, -len * 0.55, -hwT, 0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thick,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 1
  });
  geo.translate(0, 0, -thick * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Preserves smooth vertex normals across transformation & mergeGeometries!
 * IMPORTANT: Never call computeVertexNormals() AFTER toNonIndexed(), or smooth shading flattens into facets!
 */
function bakeBucket(parts: PartSpec[], offsetY = 0): BakedTriBucket {
  const fabricList: THREE.BufferGeometry[] = [];
  const armorList: THREE.BufferGeometry[] = [];
  const glowList: THREE.BufferGeometry[] = [];

  for (const p of parts) {
    const src = p.geo.clone();
    p.geo.dispose();

    // Ensure smooth normals exist BEFORE converting to non-indexed
    if (!src.getAttribute('normal')) {
      src.computeVertexNormals();
    }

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

function attachBucket(parent: THREE.Object3D, bucket: BakedTriBucket, fabricMat: THREE.Material, armorMat: THREE.Material, glowMat: THREE.Material, castShadow = true): void {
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

/**
 * Sculpted anatomical 2-segment leg:
 * - Thigh: contoured LatheGeometry thigh + curved beveled quad armor + domed knee cap (0..-0.35)
 * - Shin: smooth knee sphere + tapered LatheGeometry greave + sculpted tactical combat boot (0..-0.37)
 */
function buildSculptedLegParts(
  primary: number,
  dark: number,
  bootColor: number,
  shinArmorColor: number,
  bulky = false,
  ankleGlow?: number
): { thigh: PartSpec[]; shin: PartSpec[] } {
  const r = bulky ? 0.125 : 0.098;
  const thigh: PartSpec[] = [
    // Smooth hip ball joint so leg bends seamlessly without gaps
    { geo: new THREE.SphereGeometry(r * 1.04, 12, 10), color: dark, finish: 'fabric', y: -0.02 },
    // Sculpted anatomical thigh muscle
    {
      geo: makeLatheProfile(
        [
          [r * 0.84, -0.35],
          [r * 0.94, -0.24],
          [r * 1.08, -0.11],
          [r * 1.02, -0.02]
        ],
        14
      ),
      color: dark,
      finish: 'fabric',
      sz: 1.08
    },
    // Contoured front/outer thigh armor plate
    {
      geo: makeBeveledPlate(r * 1.7, r * 1.45, 0.19, 0.055, 0.018),
      color: primary,
      finish: 'armor',
      y: -0.17,
      z: -r * 0.72
    },
    // Domed knee guard protecting the knee pivot
    {
      geo: new THREE.SphereGeometry(r * 0.84, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
      color: primary,
      finish: 'armor',
      y: -0.33,
      z: -r * 0.55,
      rx: -Math.PI * 0.48,
      sy: 0.72
    }
  ];

  const shin: PartSpec[] = [
    // Smooth rounded knee joint capsule core
    { geo: new THREE.SphereGeometry(r * 0.86, 12, 10), color: dark, finish: 'fabric', y: -0.015 },
    // Contoured athletic calf/shin tube
    {
      geo: makeLatheProfile(
        [
          [r * 0.76, -0.3],
          [r * 0.94, -0.16],
          [r * 0.98, -0.07],
          [r * 0.84, 0.0]
        ],
        14
      ),
      color: dark,
      finish: 'fabric',
      sz: 1.06
    },
    // Sculpted glossy shin greave wrapping front of calf
    {
      geo: new THREE.CylinderGeometry(r * 0.98, r * 0.82, 0.23, 12, 1, false, Math.PI * 0.55, Math.PI * 0.9),
      color: shinArmorColor,
      finish: 'armor',
      y: -0.155,
      z: -0.015
    },
    // Tactical combat boot (rounded ankle cuff + sleek toe cap; bottom cleanly at y = -0.37)
    {
      geo: new THREE.CylinderGeometry(r * 0.92, r * 0.98, 0.09, 12),
      color: bootColor,
      finish: 'fabric',
      y: -0.325,
      z: 0.005
    },
    {
      geo: new THREE.CapsuleGeometry(r * 0.62, 0.12, 6, 12),
      color: bootColor,
      finish: 'fabric',
      y: -0.312,
      z: -0.07,
      rx: Math.PI / 2,
      sx: 1.18,
      sz: 0.92
    },
    // Armored boot toe cap
    {
      geo: new THREE.SphereGeometry(r * 0.62, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
      color: primary,
      finish: 'armor',
      y: -0.335,
      z: -0.11,
      sx: 1.16,
      sy: 0.78,
      sz: 1.25
    }
  ];

  if (ankleGlow) {
    shin.push({
      geo: new THREE.SphereGeometry(0.036, 10, 8),
      color: ankleGlow,
      finish: 'glow',
      x: r * 0.95,
      y: -0.26,
      z: 0.01
    });
  }

  return { thigh, shin };
}

/**
 * Sculpted anatomical 2-segment arm:
 * - Upper arm: rounded deltoid + tapered bicep + smooth elbow sphere (0..-0.26)
 * - Forearm: tapered forearm + contoured gauntlet armor + smooth gloved fist (0..-0.28)
 */
function buildSculptedArmParts(
  primary: number,
  dark: number,
  gauntletColor: number,
  bulky = false,
  extraLeftParts: PartSpec[] = []
): { upper: PartSpec[]; leftFore: PartSpec[]; rightFore: PartSpec[] } {
  const r = bulky ? 0.096 : 0.074;
  const upper: PartSpec[] = [
    { geo: new THREE.SphereGeometry(r * 1.08, 12, 10), color: dark, finish: 'fabric', y: -0.01 },
    {
      geo: makeLatheProfile(
        [
          [r * 0.84, -0.26],
          [r * 0.98, -0.15],
          [r * 1.05, -0.06],
          [r * 0.96, 0.0]
        ],
        12
      ),
      color: dark,
      finish: 'fabric'
    },
    // Curved bicep armor band
    {
      geo: new THREE.CylinderGeometry(r * 1.1, r * 1.02, 0.13, 12),
      color: primary,
      finish: 'armor',
      y: -0.115
    },
    // Rounded elbow cap at joint y = -0.26
    {
      geo: new THREE.SphereGeometry(r * 0.88, 10, 8),
      color: 0x334155,
      finish: 'armor',
      y: -0.255,
      z: 0.018
    }
  ];

  const makeFore = (extras: PartSpec[]): PartSpec[] => [
    { geo: new THREE.SphereGeometry(r * 0.82, 10, 8), color: dark, finish: 'fabric', y: -0.01 },
    {
      geo: makeLatheProfile(
        [
          [r * 0.72, -0.23],
          [r * 0.86, -0.13],
          [r * 0.94, -0.04],
          [r * 0.84, 0.0]
        ],
        12
      ),
      color: dark,
      finish: 'fabric'
    },
    // Contoured glossy gauntlet cuff
    {
      geo: new THREE.CylinderGeometry(r * 1.02, r * 0.88, 0.155, 12),
      color: gauntletColor,
      finish: 'armor',
      y: -0.13
    },
    // Smooth tactical gloved hand at wrist y = -0.26
    {
      geo: new THREE.CapsuleGeometry(r * 0.62, 0.055, 5, 10),
      color: 0x161b22,
      finish: 'fabric',
      y: -0.255,
      sz: 1.15
    },
    ...extras
  ];

  return {
    upper,
    leftFore: makeFore(extraLeftParts),
    rightFore: makeFore([])
  };
}

/**
 * Sculpts & caches smooth stylized Hero-Shooter geometries for all 5 Heroes:
 * 1. VANGUARD: Aero pilot helmet, curved visor, dynamic swept crimson scarf/fins, sleek athletic armor
 * 2. AEGIS: Broad curved Juggernaut power armor, giant domed pauldrons, titanium collar, round dome helmet + holo-buckler
 * 3. MING GAY KING (spectre): Sculpted tactical hood, sleek cyber-mask + glowing neon violet visor slit, flowing split cloak
 * 4. PULSE: Glossy white & cyan recon armor, curved cyber-lens helmet + twin antennae, sculpted cylindrical jetpack pods
 * 5. SPARK: Rounded engineer helmet, iconic circular glowing amber goggles, dual battery backpack canisters, belt mines & grapple reel
 */
function getOrBuildHeroGeos(heroId: HeroId): CachedHeroGeos {
  const cached = HERO_GEO_CACHE.get(heroId);
  if (cached) return cached;

  const dark = 0x1e2430;
  const carbon = 0x2b3342;
  const steel = 0x64748b;
  const pouchBrown = 0x5c4d3c;
  const skin = 0xd9b08c;

  let torsoParts: PartSpec[] = [];
  let headParts: PartSpec[] = [];
  let legBuilt: { thigh: PartSpec[]; shin: PartSpec[] };
  let armBuilt: { upper: PartSpec[]; leftFore: PartSpec[]; rightFore: PartSpec[] };
  let hasHoloBuckler = false;
  let shoulderOffsetX = 0.35;

  if (heroId === 'vanguard') {
    const red = 0xdc2626;
    const redLight = 0xef4444;
    const redGlow = 0xff3b3b;
    shoulderOffsetX = 0.35;

    torsoParts = [
      // Athletic V-tapered undersuit torso (waist 0.72 -> neck 1.43)
      {
        geo: makeLatheProfile(
          [
            [0.19, 0.71],
            [0.2, 0.84],
            [0.24, 1.02],
            [0.28, 1.22],
            [0.25, 1.35],
            [0.1, 1.43]
          ],
          16
        ),
        color: dark,
        finish: 'fabric',
        sz: 0.65
      },
      // Contoured crimson beveled chest armor
      {
        geo: makeBeveledPlate(0.46, 0.34, 0.31, 0.08, 0.028),
        color: red,
        finish: 'armor',
        y: 1.16,
        z: -0.145
      },
      // Lower abdominal armor segments
      {
        geo: makeBeveledPlate(0.32, 0.27, 0.16, 0.06, 0.02),
        color: redLight,
        finish: 'armor',
        y: 0.92,
        z: -0.13
      },
      // Glowing crimson chest striker chevron core
      {
        geo: makeBeveledPlate(0.11, 0.03, 0.1, 0.025, 0.008),
        color: redGlow,
        finish: 'glow',
        y: 1.18,
        z: -0.198
      },
      // Sleek curved utility belt torus
      {
        geo: new THREE.TorusGeometry(0.21, 0.044, 8, 18),
        color: carbon,
        finish: 'fabric',
        y: 0.75,
        rx: Math.PI / 2,
        sx: 1.12,
        sy: 0.8
      },
      // Contoured aero shoulder pauldrons + glowing red edge trim
      {
        geo: makePauldronShell(0.165),
        color: redLight,
        finish: 'armor',
        x: -0.35,
        y: 1.24,
        rz: 0.42,
        sz: 1.15
      },
      {
        geo: makePauldronShell(0.165),
        color: redLight,
        finish: 'armor',
        x: 0.35,
        y: 1.24,
        rz: -0.42,
        sz: 1.15
      },
      {
        geo: new THREE.TorusGeometry(0.135, 0.015, 6, 14, Math.PI),
        color: redGlow,
        finish: 'glow',
        x: -0.36,
        y: 1.26,
        ry: Math.PI / 2,
        rz: 0.35
      },
      {
        geo: new THREE.TorusGeometry(0.135, 0.015, 6, 14, Math.PI),
        color: redGlow,
        finish: 'glow',
        x: 0.36,
        y: 1.26,
        ry: -Math.PI / 2,
        rz: -0.35
      },
      // Aero scarf collar + twin swept crimson velocity fins / scarf tails on back!
      {
        geo: new THREE.TorusGeometry(0.135, 0.036, 8, 16),
        color: red,
        finish: 'fabric',
        y: 1.37,
        rx: Math.PI / 2,
        sz: 1.05
      },
      {
        geo: makeClothPanel(0.16, 0.06, 0.48, 0.02),
        color: redLight,
        finish: 'fabric',
        x: -0.07,
        y: 1.35,
        z: 0.17,
        rx: -0.34,
        rz: -0.12
      },
      {
        geo: makeClothPanel(0.13, 0.04, 0.38, 0.018),
        color: red,
        finish: 'fabric',
        x: 0.08,
        y: 1.34,
        z: 0.18,
        rx: -0.42,
        rz: 0.14
      },
      // Streamlined back boost pack
      {
        geo: new THREE.CapsuleGeometry(0.11, 0.2, 6, 12),
        color: carbon,
        finish: 'armor',
        y: 1.12,
        z: 0.19,
        sx: 1.3,
        sz: 0.72
      }
    ];

    headParts = [
      // Sleek sculpted combat pilot helmet
      { geo: new THREE.SphereGeometry(0.205, 16, 12), color: red, finish: 'armor', y: 0.055, sy: 1.08, sz: 1.12 },
      // Sleek aero dorsal helmet crest
      {
        geo: makeBeveledPlate(0.055, 0.075, 0.1, 0.28, 0.018),
        color: carbon,
        finish: 'armor',
        y: 0.21,
        z: 0.03,
        rx: -0.22
      },
      // Contoured dark chin/jaw respirator guard
      {
        geo: new THREE.SphereGeometry(0.155, 14, 10, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.5),
        color: carbon,
        finish: 'armor',
        y: 0.01,
        z: -0.05,
        sy: 0.92
      },
      // Smooth curved wrap-around glowing crimson pilot visor!
      { geo: makeCurvedVisor(0.212, 0.095, 1.85), color: redGlow, finish: 'glow', y: 0.055, z: -0.01 },
      // Comms whip antenna
      { geo: new THREE.CylinderGeometry(0.006, 0.012, 0.26, 8), color: steel, finish: 'armor', x: 0.195, y: 0.17, z: 0.03, rz: -0.12 }
    ];

    legBuilt = buildSculptedLegParts(red, dark, carbon, redLight, false, redGlow);
    armBuilt = buildSculptedArmParts(red, dark, redLight, false);
  } else if (heroId === 'aegis') {
    const blue = 0x2563eb;
    const blueLight = 0x3b82f6;
    const visorGlow = 0x38bdf8;
    hasHoloBuckler = true;
    shoulderOffsetX = 0.44;

    torsoParts = [
      // Heavy Juggernaut broad curved Lathe torso
      {
        geo: makeLatheProfile(
          [
            [0.24, 0.71],
            [0.27, 0.85],
            [0.32, 1.05],
            [0.36, 1.24],
            [0.32, 1.38],
            [0.14, 1.44]
          ],
          16
        ),
        color: dark,
        finish: 'fabric',
        sz: 0.74
      },
      // Thick contoured cobalt chest breastplate
      {
        geo: makeBeveledPlate(0.58, 0.44, 0.36, 0.12, 0.035),
        color: blue,
        finish: 'armor',
        y: 1.17,
        z: -0.18
      },
      // Lower abdominal heavy plating
      {
        geo: makeBeveledPlate(0.42, 0.36, 0.2, 0.08, 0.025),
        color: blueLight,
        finish: 'armor',
        y: 0.89,
        z: -0.17
      },
      // Glowing cyan chest core emblem
      {
        geo: new THREE.CylinderGeometry(0.068, 0.068, 0.03, 6),
        color: visorGlow,
        finish: 'glow',
        y: 1.18,
        z: -0.265,
        rx: Math.PI / 2
      },
      // Heavy brushed-steel protective gorilla collar ring
      {
        geo: new THREE.TorusGeometry(0.24, 0.055, 10, 18),
        color: steel,
        finish: 'armor',
        y: 1.37,
        rx: Math.PI / 2,
        sx: 1.15,
        sz: 0.92
      },
      // Heavy armored belt
      {
        geo: new THREE.TorusGeometry(0.27, 0.055, 8, 18),
        color: carbon,
        finish: 'armor',
        y: 0.75,
        rx: Math.PI / 2,
        sx: 1.12,
        sy: 0.84
      },
      // Giant rounded Juggernaut dome pauldrons + steel outer trim bands!
      {
        geo: makePauldronShell(0.245, 16, 10),
        color: blue,
        finish: 'armor',
        x: -0.45,
        y: 1.27,
        rz: 0.35,
        sz: 1.12
      },
      {
        geo: new THREE.TorusGeometry(0.22, 0.028, 8, 16),
        color: steel,
        finish: 'armor',
        x: -0.46,
        y: 1.25,
        rx: Math.PI / 2,
        ry: 0.35
      },
      {
        geo: makePauldronShell(0.245, 16, 10),
        color: blue,
        finish: 'armor',
        x: 0.45,
        y: 1.27,
        rz: -0.35,
        sz: 1.12
      },
      {
        geo: new THREE.TorusGeometry(0.22, 0.028, 8, 16),
        color: steel,
        finish: 'armor',
        x: 0.46,
        y: 1.25,
        rx: Math.PI / 2,
        ry: -0.35
      },
      // Rounded shield-generator power pack on back + glowing cyan energy ring
      {
        geo: new THREE.CapsuleGeometry(0.18, 0.22, 8, 14),
        color: blue,
        finish: 'armor',
        y: 1.12,
        z: 0.25,
        sx: 1.24,
        sz: 0.78
      },
      {
        geo: new THREE.TorusGeometry(0.11, 0.022, 8, 16),
        color: visorGlow,
        finish: 'glow',
        y: 1.13,
        z: 0.39
      }
    ];

    headParts = [
      // Rounded heavy Juggernaut full-dome helmet
      { geo: new THREE.SphereGeometry(0.225, 16, 12), color: blue, finish: 'armor', y: 0.06, sy: 1.02, sz: 1.06 },
      // Contoured titanium brow & cheek armor
      {
        geo: new THREE.TorusGeometry(0.19, 0.032, 8, 16, Math.PI),
        color: steel,
        finish: 'armor',
        y: 0.135,
        z: -0.02,
        rx: Math.PI * 0.42,
        rz: Math.PI
      },
      {
        geo: new THREE.CylinderGeometry(0.18, 0.155, 0.13, 14),
        color: steel,
        finish: 'armor',
        y: -0.04,
        z: -0.03
      },
      // Curved electric-blue glowing tank visor slit
      { geo: makeCurvedVisor(0.224, 0.075, 1.5), color: visorGlow, finish: 'glow', y: 0.06, z: -0.01 }
    ];

    legBuilt = buildSculptedLegParts(blue, dark, carbon, blueLight, true);
    armBuilt = buildSculptedArmParts(blue, dark, steel, true);
  } else if (heroId === 'spectre') {
    // MING GAY KING — Sleek hooded cyber-shadow assassin with flowing cloak!
    const purple = 0x7c3aed;
    const violet = 0x9333ea;
    const neonPink = 0xe879f9;
    const hoodDark = 0x221d33;
    shoulderOffsetX = 0.33;

    torsoParts = [
      // Lithe, sleek athletic silhouette
      {
        geo: makeLatheProfile(
          [
            [0.175, 0.71],
            [0.185, 0.86],
            [0.225, 1.05],
            [0.26, 1.24],
            [0.23, 1.36],
            [0.095, 1.44]
          ],
          16
        ),
        color: dark,
        finish: 'fabric',
        sz: 0.62
      },
      // Sleek beveled cyber-violet chest armor
      {
        geo: makeBeveledPlate(0.42, 0.28, 0.34, 0.065, 0.022),
        color: purple,
        finish: 'armor',
        y: 1.15,
        z: -0.135
      },
      // Glowing neon violet-pink sternum accent strip
      {
        geo: new THREE.CapsuleGeometry(0.016, 0.18, 4, 8),
        color: neonPink,
        finish: 'glow',
        y: 1.15,
        z: -0.188
      },
      // Draped fabric shoulder mantle / hood collar
      {
        geo: new THREE.TorusGeometry(0.2, 0.062, 10, 18),
        color: hoodDark,
        finish: 'fabric',
        y: 1.34,
        rx: Math.PI / 2,
        sx: 1.12,
        sz: 0.88
      },
      // Sleek crescent blade-like shoulder guards
      {
        geo: makePauldronShell(0.15, 14, 8),
        color: violet,
        finish: 'armor',
        x: -0.33,
        y: 1.24,
        rz: 0.5,
        sy: 0.85,
        sz: 1.25
      },
      {
        geo: makePauldronShell(0.15, 14, 8),
        color: violet,
        finish: 'armor',
        x: 0.33,
        y: 1.24,
        rz: -0.5,
        sy: 0.85,
        sz: 1.25
      },
      // Sash belt
      {
        geo: new THREE.TorusGeometry(0.19, 0.04, 8, 16),
        color: hoodDark,
        finish: 'fabric',
        y: 0.75,
        rx: Math.PI / 2,
        sx: 1.1,
        sy: 0.78
      },
      // Flowing split assassin cloak / coattails draping smoothly behind back!
      {
        geo: makeClothPanel(0.36, 0.44, 0.72, 0.022),
        color: hoodDark,
        finish: 'fabric',
        y: 1.32,
        z: 0.165,
        rx: -0.18
      },
      // Subtle glowing violet hem trim along cloak spine
      {
        geo: new THREE.CapsuleGeometry(0.012, 0.44, 4, 8),
        color: neonPink,
        finish: 'glow',
        y: 0.99,
        z: 0.245,
        rx: -0.18
      }
    ];

    headParts = [
      // Rounded draped assassin hood cowl (centered on +Z back, wrapping over cheeks, opening cleanly toward -Z face!)
      {
        geo: new THREE.SphereGeometry(0.245, 16, 12, -Math.PI * 0.18, Math.PI * 1.36, 0, Math.PI * 0.8),
        color: hoodDark,
        finish: 'fabric',
        y: 0.065,
        z: 0.025,
        sy: 1.12,
        sz: 1.18
      },
      // Dark inner cowl shadow fill so hood interior looks solid from every angle
      {
        geo: new THREE.SphereGeometry(0.2, 14, 10),
        color: 0x110e1c,
        finish: 'fabric',
        y: 0.055,
        z: 0.02,
        sy: 1.06
      },
      // Soft draped hood tail peak behind head
      {
        geo: new THREE.ConeGeometry(0.155, 0.28, 12),
        color: hoodDark,
        finish: 'fabric',
        y: 0.15,
        z: 0.17,
        rx: 0.95
      },
      // Sleek sculpted cyber face-mask inside hood
      { geo: new THREE.SphereGeometry(0.175, 16, 12), color: purple, finish: 'armor', y: 0.035, z: -0.03, sy: 1.08 },
      // Contoured dark respirator mouth plate
      {
        geo: makeBeveledPlate(0.16, 0.09, 0.11, 0.06, 0.016),
        color: carbon,
        finish: 'armor',
        y: -0.05,
        z: -0.155
      },
      // Razor-sharp curved glowing neon violet-pink cyber visor slit!
      { geo: makeCurvedVisor(0.184, 0.048, 1.55), color: neonPink, finish: 'glow', y: 0.065, z: -0.03 }
    ];

    legBuilt = buildSculptedLegParts(violet, dark, hoodDark, purple, false);
    armBuilt = buildSculptedArmParts(purple, dark, violet, false, [
      { geo: new THREE.CapsuleGeometry(0.014, 0.1, 4, 8), color: neonPink, finish: 'glow', x: -0.075, y: -0.135 }
    ]);
  } else if (heroId === 'pulse') {
    const cyan = 0x06b6d4;
    const white = 0xeef2f7;
    const cyanGlow = 0x38f2ff;
    shoulderOffsetX = 0.35;

    torsoParts = [
      // Sleek aero recon undersuit
      {
        geo: makeLatheProfile(
          [
            [0.185, 0.71],
            [0.195, 0.85],
            [0.235, 1.04],
            [0.275, 1.23],
            [0.245, 1.36],
            [0.1, 1.43]
          ],
          16
        ),
        color: dark,
        finish: 'fabric',
        sz: 0.65
      },
      // Glossy ceramic-white sculpted chest armor shell
      {
        geo: makeBeveledPlate(0.44, 0.32, 0.32, 0.08, 0.028),
        color: white,
        finish: 'armor',
        y: 1.17,
        z: -0.145
      },
      // Electric cyan mid-torso harness plate
      {
        geo: makeBeveledPlate(0.38, 0.3, 0.16, 0.065, 0.02),
        color: cyan,
        finish: 'armor',
        y: 0.93,
        z: -0.135
      },
      // Belt
      {
        geo: new THREE.TorusGeometry(0.205, 0.042, 8, 16),
        color: carbon,
        finish: 'armor',
        y: 0.75,
        rx: Math.PI / 2,
        sx: 1.12,
        sy: 0.8
      },
      // Smooth contoured cyan aero pauldrons
      {
        geo: makePauldronShell(0.16, 14, 10),
        color: cyan,
        finish: 'armor',
        x: -0.35,
        y: 1.24,
        rz: 0.38,
        sz: 1.12
      },
      {
        geo: makePauldronShell(0.16, 14, 10),
        color: cyan,
        finish: 'armor',
        x: 0.35,
        y: 1.24,
        rz: -0.38,
        sz: 1.12
      },
      // Central glossy white jetpack chassis + twin rounded cylindrical thruster pods!
      {
        geo: new THREE.CapsuleGeometry(0.12, 0.2, 6, 12),
        color: white,
        finish: 'armor',
        y: 1.16,
        z: 0.2,
        sx: 1.35,
        sz: 0.72
      },
      {
        geo: new THREE.CapsuleGeometry(0.072, 0.22, 6, 12),
        color: carbon,
        finish: 'armor',
        x: -0.24,
        y: 1.16,
        z: 0.26,
        rz: 0.14
      },
      {
        geo: new THREE.CapsuleGeometry(0.072, 0.22, 6, 12),
        color: carbon,
        finish: 'armor',
        x: 0.24,
        y: 1.16,
        z: 0.26,
        rz: -0.14
      },
      // Sleek swept aero thruster winglets
      {
        geo: makeBeveledPlate(0.05, 0.16, 0.18, 0.025, 0.008),
        color: white,
        finish: 'armor',
        x: -0.34,
        y: 1.2,
        z: 0.28,
        ry: 0.35,
        rz: 0.32
      },
      {
        geo: makeBeveledPlate(0.05, 0.16, 0.18, 0.025, 0.008),
        color: white,
        finish: 'armor',
        x: 0.34,
        y: 1.2,
        z: 0.28,
        ry: -0.35,
        rz: -0.32
      },
      // Glowing cyan jet nozzles (aligned cleanly above jetFlames at x = ±0.24, y = 1.0, z = 0.28!)
      { geo: new THREE.CylinderGeometry(0.062, 0.048, 0.07, 12), color: cyanGlow, finish: 'glow', x: -0.24, y: 1.01, z: 0.27 },
      { geo: new THREE.CylinderGeometry(0.062, 0.048, 0.07, 12), color: cyanGlow, finish: 'glow', x: 0.24, y: 1.01, z: 0.27 }
    ];

    headParts = [
      // Rounded recon helmet in ceramic white & electric cyan
      { geo: new THREE.SphereGeometry(0.205, 16, 12), color: cyan, finish: 'armor', y: 0.055, sy: 1.06, sz: 1.08 },
      // Sleek white crown dome shell
      {
        geo: new THREE.SphereGeometry(0.214, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.44),
        color: white,
        finish: 'armor',
        y: 0.06,
        sy: 1.05,
        sz: 1.08
      },
      // Smooth white chin mask
      {
        geo: makeBeveledPlate(0.18, 0.11, 0.11, 0.07, 0.018),
        color: white,
        finish: 'armor',
        y: -0.055,
        z: -0.155
      },
      // Glowing electric-cyan curved cyber recon visor + scanner lens
      { geo: makeCurvedVisor(0.213, 0.068, 1.42), color: cyanGlow, finish: 'glow', y: 0.05, z: -0.01 },
      // Twin swept recon antennae
      { geo: new THREE.CylinderGeometry(0.006, 0.011, 0.24, 8), color: white, finish: 'armor', x: -0.195, y: 0.18, z: 0.03, rz: 0.12 },
      { geo: new THREE.CylinderGeometry(0.006, 0.011, 0.24, 8), color: white, finish: 'armor', x: 0.195, y: 0.18, z: 0.03, rz: -0.12 }
    ];

    legBuilt = buildSculptedLegParts(cyan, dark, carbon, white, false);
    armBuilt = buildSculptedArmParts(white, dark, cyan, false, [
      { geo: new THREE.CapsuleGeometry(0.016, 0.1, 4, 8), color: cyanGlow, finish: 'glow', x: -0.076, y: -0.135 }
    ]);
  } else {
    // SPARK — Tactical Engineer with round glowing goggles, battery pack & heavy gauntlets
    const amber = 0xd97706;
    const amberLight = 0xf59e0b;
    const orangeGlow = 0xffa62b;
    shoulderOffsetX = 0.37;

    torsoParts = [
      // Sturdy contoured engineer torso
      {
        geo: makeLatheProfile(
          [
            [0.205, 0.71],
            [0.22, 0.86],
            [0.26, 1.06],
            [0.295, 1.24],
            [0.265, 1.36],
            [0.11, 1.43]
          ],
          16
        ),
        color: dark,
        finish: 'fabric',
        sz: 0.69
      },
      // Contoured glossy amber chest armor rig
      {
        geo: makeBeveledPlate(0.48, 0.38, 0.31, 0.09, 0.03),
        color: amberLight,
        finish: 'armor',
        y: 1.16,
        z: -0.16
      },
      // Rounded canvas tool pouches across abdomen
      { geo: new THREE.CapsuleGeometry(0.055, 0.08, 5, 10), color: pouchBrown, finish: 'fabric', x: -0.145, y: 0.91, z: -0.185 },
      { geo: new THREE.CapsuleGeometry(0.055, 0.08, 5, 10), color: pouchBrown, finish: 'fabric', x: 0, y: 0.91, z: -0.195 },
      { geo: new THREE.CapsuleGeometry(0.055, 0.08, 5, 10), color: pouchBrown, finish: 'fabric', x: 0.145, y: 0.91, z: -0.185 },
      // Heavy utility belt + two glowing circular proximity-mine cores!
      {
        geo: new THREE.TorusGeometry(0.225, 0.048, 8, 18),
        color: carbon,
        finish: 'fabric',
        y: 0.75,
        rx: Math.PI / 2,
        sx: 1.12,
        sy: 0.82
      },
      { geo: new THREE.CylinderGeometry(0.068, 0.068, 0.05, 12), color: orangeGlow, finish: 'glow', x: 0.16, y: 0.77, z: -0.22, rx: Math.PI / 2 },
      { geo: new THREE.CylinderGeometry(0.06, 0.06, 0.05, 12), color: orangeGlow, finish: 'glow', x: 0.27, y: 0.77, z: -0.14, ry: 0.55, rx: Math.PI / 2 },
      // Rounded sturdy amber engineer shoulder pads
      {
        geo: makePauldronShell(0.175, 14, 10),
        color: amberLight,
        finish: 'armor',
        x: -0.37,
        y: 1.24,
        rz: 0.36,
        sz: 1.12
      },
      {
        geo: makePauldronShell(0.175, 14, 10),
        color: amberLight,
        finish: 'armor',
        x: 0.37,
        y: 1.24,
        rz: -0.36,
        sz: 1.12
      },
      // Dual cylindrical engineer battery & tool backpack canisters + glowing charge bar
      { geo: new THREE.CapsuleGeometry(0.095, 0.24, 6, 12), color: pouchBrown, finish: 'fabric', x: -0.1, y: 1.12, z: 0.24 },
      { geo: new THREE.CapsuleGeometry(0.095, 0.24, 6, 12), color: carbon, finish: 'armor', x: 0.1, y: 1.12, z: 0.24 },
      { geo: new THREE.CylinderGeometry(0.032, 0.032, 0.18, 10), color: orangeGlow, finish: 'glow', x: 0.1, y: 1.12, z: 0.33 }
    ];

    headParts = [
      // Smooth rounded head & chin
      { geo: new THREE.SphereGeometry(0.165, 16, 12), color: skin, finish: 'fabric', y: 0.0, sy: 1.08 },
      // Rounded amber tactical engineer helmet dome
      {
        geo: new THREE.SphereGeometry(0.205, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.54),
        color: amberLight,
        finish: 'armor',
        y: 0.05,
        z: 0.015,
        sz: 1.08
      },
      // Helmet front NVG/lamp mount + ear-cup comms headphones
      { geo: makeBeveledPlate(0.08, 0.07, 0.06, 0.05, 0.012), color: carbon, finish: 'armor', y: 0.16, z: -0.17 },
      { geo: new THREE.CylinderGeometry(0.065, 0.065, 0.055, 12), color: carbon, finish: 'armor', x: -0.18, y: 0.03, rz: Math.PI / 2 },
      { geo: new THREE.CylinderGeometry(0.065, 0.065, 0.055, 12), color: carbon, finish: 'armor', x: 0.18, y: 0.03, rz: Math.PI / 2 },
      { geo: new THREE.CylinderGeometry(0.006, 0.01, 0.2, 8), color: steel, finish: 'armor', x: 0.195, y: 0.16, z: 0.02 },
      // Iconic oversized circular glowing amber engineer goggles!
      { geo: new THREE.TorusGeometry(0.058, 0.016, 8, 14), color: carbon, finish: 'armor', x: -0.068, y: 0.048, z: -0.168 },
      { geo: new THREE.SphereGeometry(0.05, 12, 10), color: orangeGlow, finish: 'glow', x: -0.068, y: 0.048, z: -0.172, sz: 0.55 },
      { geo: new THREE.TorusGeometry(0.064, 0.017, 8, 14), color: carbon, finish: 'armor', x: 0.068, y: 0.048, z: -0.168 },
      { geo: new THREE.SphereGeometry(0.056, 12, 10), color: orangeGlow, finish: 'glow', x: 0.068, y: 0.048, z: -0.172, sz: 0.55 }
    ];

    legBuilt = buildSculptedLegParts(amber, dark, carbon, amberLight, false);
    armBuilt = buildSculptedArmParts(amber, dark, amberLight, false, [
      // Wrist grapple winch coil cylinder on left engineer gauntlet
      { geo: new THREE.CylinderGeometry(0.054, 0.054, 0.11, 12), color: steel, finish: 'armor', x: -0.095, y: -0.155, rz: Math.PI / 2 },
      { geo: new THREE.TorusGeometry(0.042, 0.012, 6, 12), color: orangeGlow, finish: 'glow', x: -0.145, y: -0.155, ry: Math.PI / 2 }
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
const AURA_RING_GEO = new THREE.TorusGeometry(0.62, 0.045, 8, 22);
const HALO_RING_GEO = new THREE.TorusGeometry(0.32, 0.035, 8, 18);
const JET_CONE_GEO = new THREE.ConeGeometry(0.092, 0.66, 10);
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

  // Matte tactical fabric / carbon undersuit material (smooth shaded!)
  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.08,
    flatShading: false
  });

  // Glossy metallic/ceramic sculpted armor material (smooth shaded!)
  const armorMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.28,
    metalness: 0.56,
    flatShading: false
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
    fL.position.set(-0.24, 0.67 - WAIST_Y, 0.27);
    const fR = new THREE.Mesh(JET_CONE_GEO, flameMat);
    fR.rotation.x = Math.PI;
    fR.position.set(0.24, 0.67 - WAIST_Y, 0.27);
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
