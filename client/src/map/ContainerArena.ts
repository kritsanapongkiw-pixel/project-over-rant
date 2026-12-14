import * as THREE from 'three';
import { Octree } from 'three/examples/jsm/math/Octree.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  ARENA_BOUNDS,
  ARENA_BOXES,
  ARENA_JUMP_PADS,
  ARENA_RAMPS,
  ArenaMaterialKey,
  ArenaRampDef
} from '../../../shared/mapData';
import { ArenaTextures, createArenaTextures } from '../core/Textures';
import { GraphicsQuality } from '../core/Settings';

export interface MinimapRect {
  x: number;
  z: number;
  w: number;
  d: number;
  color: string;
  elevation: 'ground' | 'upper' | 'ramp' | 'catwalk';
}

interface JumpPadVisual {
  ring: THREE.Mesh;
  core: THREE.Mesh;
  chevrons: THREE.Mesh[];
  phaseOffset: number;
}

function normalizeGeo(geo: THREE.BufferGeometry, matrix?: THREE.Matrix4): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (matrix) g.applyMatrix4(matrix);
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'uv') {
      g.deleteAttribute(k);
    }
  }
  return g;
}

function makeBoxGeo(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rotY = 0
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
  const out = normalizeGeo(geo, m);
  geo.dispose();
  return out;
}

function makeCylGeo(
  rt: number,
  rb: number,
  h: number,
  segs: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rt, rb, h, segs);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
  const out = normalizeGeo(geo, m);
  geo.dispose();
  return out;
}

function makeRampWedgeGeo(ramp: ArenaRampDef): THREE.BufferGeometry {
  const x0 = ramp.centerX - ramp.width / 2;
  const x1 = ramp.centerX + ramp.width / 2;
  const climbsNegZ = ramp.zTop < ramp.zBottom;

  const pBL0 = new THREE.Vector3(x0, 0, ramp.zBottom);
  const pBR0 = new THREE.Vector3(x1, 0, ramp.zBottom);
  const pTL0 = new THREE.Vector3(x0, 0, ramp.zTop);
  const pTR0 = new THREE.Vector3(x1, 0, ramp.zTop);
  const pTL1 = new THREE.Vector3(x0, ramp.height, ramp.zTop);
  const pTR1 = new THREE.Vector3(x1, ramp.height, ramp.zTop);

  const positions: number[] = [];
  const uvs: number[] = [];

  const tri = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    ua: [number, number],
    ub: [number, number],
    uc: [number, number]
  ) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
  };

  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, u = 1, v = 1) => {
    tri(a, b, c, [0, 0], [u, 0], [u, v]);
    tri(a, c, d, [0, 0], [u, v], [0, v]);
  };

  if (climbsNegZ) {
    quad(pBL0, pBR0, pTR1, pTL1, 1, 3);
    quad(pTR0, pTL0, pTL1, pTR1, 1, 1);
    tri(pTL0, pBL0, pTL1, [0, 0], [1, 0], [0, 1]);
    tri(pBR0, pTR0, pTR1, [0, 0], [1, 0], [1, 1]);
    quad(pTL0, pTR0, pBR0, pBL0, 1, 1);
  } else {
    quad(pBR0, pBL0, pTL1, pTR1, 1, 3);
    quad(pTL0, pTR0, pTR1, pTL1, 1, 1);
    tri(pBL0, pTL0, pTL1, [0, 0], [1, 0], [1, 1]);
    tri(pTR0, pBR0, pTR1, [0, 0], [1, 0], [0, 1]);
    quad(pBL0, pBR0, pTR0, pTL0, 1, 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function createBannerTexture(
  title: string,
  subtitle: string,
  accentHex: string,
  bgHex = '#0b1322'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 144;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 512, 144);

  // Subtle diagonal tactical stripes
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  for (let x = -144; x < 650; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 12, 0);
    ctx.lineTo(x + 12 - 144, 144);
    ctx.lineTo(x - 144, 144);
    ctx.closePath();
    ctx.fill();
  }

  // Glowing top/bottom neon accent borders
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 512, 10);
  ctx.fillRect(0, 134, 512, 10);
  ctx.fillRect(14, 24, 10, 96);
  ctx.fillRect(488, 24, 10, 96);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 46px Segoe UI, sans-serif';
  ctx.fillText(title, 256, 62);

  ctx.fillStyle = accentHex;
  ctx.font = '800 22px Consolas, monospace';
  ctx.fillText(subtitle, 256, 106);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Procedural Industrial Container Arena built from shared/mapData.ts
 * so client solid colliders & Octree align 100% with GameRoomDO server physics,
 * layered with visual-only esports architecture, lighting, banners, skyline & Jump Pads.
 */
export class ContainerArena {
  public readonly group = new THREE.Group();
  public readonly octree = new Octree();
  public readonly colliders: THREE.Mesh[] = [];
  public readonly minimapRects: MinimapRect[] = [];
  public readonly bounds = { halfX: ARENA_BOUNDS.halfX, halfZ: ARENA_BOUNDS.halfZ };

  private readonly textures: ArenaTextures;
  private readonly colliderEntries: Array<{
    mesh: THREE.Mesh;
    stdMat: THREE.MeshStandardMaterial;
    fastMat: THREE.MeshLambertMaterial;
  }> = [];
  private readonly trimGroup = new THREE.Group();
  private readonly skylineGroup = new THREE.Group();
  private radarDish: THREE.Group | null = null;
  private beaconMat: THREE.MeshBasicMaterial | null = null;
  private readonly jumpPadVisuals: JumpPadVisual[] = [];
  private quality: GraphicsQuality = 'high';

  constructor(scene: THREE.Scene) {
    this.textures = createArenaTextures();

    const buckets: Record<ArenaMaterialKey, THREE.BufferGeometry[]> = {
      concreteFloor: [],
      concreteWall: [],
      containerRust: [],
      containerTeal: [],
      containerOchre: [],
      containerSteel: [],
      woodCrate: [],
      sandbag: [],
      catwalkMetal: [],
      rampConcrete: [],
      darkSteel: []
    };

    for (const box of ARENA_BOXES) {
      buckets[box.material].push(makeBoxGeo(box.w, box.h, box.d, box.x, box.y, box.z, box.rotY ?? 0));

      // Add corner casting trims on shipping containers
      if (box.material.startsWith('container')) {
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            buckets.darkSteel.push(
              makeBoxGeo(
                0.26,
                0.22,
                0.26,
                box.x + sx * (box.w / 2 - 0.14),
                box.y + box.h / 2 - 0.1,
                box.z + sz * (box.d / 2 - 0.14)
              )
            );
          }
        }
      }

      if (box.minimapColor) {
        this.minimapRects.push({
          x: box.x,
          z: box.z,
          w: box.w,
          d: box.d,
          color: box.minimapColor,
          elevation: box.elevation ?? 'ground'
        });
      }
    }

    for (const ramp of ARENA_RAMPS) {
      buckets.rampConcrete.push(makeRampWedgeGeo(ramp));
      this.minimapRects.push({
        x: ramp.centerX,
        z: (ramp.zBottom + ramp.zTop) / 2,
        w: ramp.width,
        d: Math.abs(ramp.zTop - ramp.zBottom),
        color: ramp.minimapColor,
        elevation: 'ramp'
      });
    }

    const materials: Record<ArenaMaterialKey, THREE.MeshStandardMaterial> = {
      concreteFloor: new THREE.MeshStandardMaterial({ map: this.textures.concreteFloor, roughness: 0.9, metalness: 0.05 }),
      concreteWall: new THREE.MeshStandardMaterial({ map: this.textures.concreteWall, roughness: 0.85, metalness: 0.08 }),
      containerRust: new THREE.MeshStandardMaterial({ map: this.textures.containerRust, roughness: 0.56, metalness: 0.3 }),
      containerTeal: new THREE.MeshStandardMaterial({ map: this.textures.containerTeal, roughness: 0.56, metalness: 0.3 }),
      containerOchre: new THREE.MeshStandardMaterial({ map: this.textures.containerOchre, roughness: 0.56, metalness: 0.26 }),
      containerSteel: new THREE.MeshStandardMaterial({ map: this.textures.containerSteel, roughness: 0.52, metalness: 0.36 }),
      woodCrate: new THREE.MeshStandardMaterial({ map: this.textures.woodCrate, roughness: 0.82, metalness: 0.04 }),
      sandbag: new THREE.MeshStandardMaterial({ map: this.textures.sandbag, roughness: 0.95, metalness: 0.0 }),
      catwalkMetal: new THREE.MeshStandardMaterial({ map: this.textures.catwalkMetal, roughness: 0.44, metalness: 0.62 }),
      rampConcrete: new THREE.MeshStandardMaterial({ map: this.textures.rampConcrete, roughness: 0.84, metalness: 0.08 }),
      darkSteel: new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.68 })
    };

    const fastMaterials: Record<ArenaMaterialKey, THREE.MeshLambertMaterial> = {
      concreteFloor: new THREE.MeshLambertMaterial({ map: this.textures.concreteFloor }),
      concreteWall: new THREE.MeshLambertMaterial({ map: this.textures.concreteWall }),
      containerRust: new THREE.MeshLambertMaterial({ map: this.textures.containerRust }),
      containerTeal: new THREE.MeshLambertMaterial({ map: this.textures.containerTeal }),
      containerOchre: new THREE.MeshLambertMaterial({ map: this.textures.containerOchre }),
      containerSteel: new THREE.MeshLambertMaterial({ map: this.textures.containerSteel }),
      woodCrate: new THREE.MeshLambertMaterial({ map: this.textures.woodCrate }),
      sandbag: new THREE.MeshLambertMaterial({ map: this.textures.sandbag }),
      catwalkMetal: new THREE.MeshLambertMaterial({ map: this.textures.catwalkMetal }),
      rampConcrete: new THREE.MeshLambertMaterial({ map: this.textures.rampConcrete }),
      darkSteel: new THREE.MeshLambertMaterial({ color: 0x334155 })
    };

    for (const key of Object.keys(buckets) as ArenaMaterialKey[]) {
      const geos = buckets[key];
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;

      const mesh = new THREE.Mesh(merged, materials[key]);
      mesh.name = `arena_${key}`;
      mesh.receiveShadow = true;
      mesh.castShadow = key !== 'concreteFloor';
      this.group.add(mesh);
      this.colliders.push(mesh);
      this.colliderEntries.push({ mesh, stdMat: materials[key], fastMat: fastMaterials[key] });
    }

    // Build Octree strictly from authoritative colliders BEFORE adding visual-only decor!
    const colliderGroup = new THREE.Group();
    for (const m of this.colliders) {
      colliderGroup.add(m.clone());
    }
    this.octree.fromGraphNode(colliderGroup);

    // Visual-only architectural Polish, Banners, Stadium Lights, Skyline & Animated Jump Pads
    this.group.add(this.trimGroup, this.skylineGroup);
    this.buildArchitecturalTrim();
    this.buildFloorMarkings();
    this.buildStadiumFloodlights();
    this.buildArenaBanners();
    this.buildSkyline();
    this.buildJumpPads();

    scene.add(this.group);
  }

  public setGraphicsQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    const isPotato = quality === 'potato';
    const aniso = isPotato ? 1 : quality === 'low' ? 2 : 4;
    for (const tex of Object.values(this.textures)) {
      if (tex.anisotropy !== aniso) {
        tex.anisotropy = aniso;
        tex.needsUpdate = true;
      }
    }
    for (const entry of this.colliderEntries) {
      const targetMat = isPotato ? entry.fastMat : entry.stdMat;
      if (entry.mesh.material !== targetMat) {
        entry.mesh.material = targetMat;
      }
    }
    this.trimGroup.visible = !isPotato;
    this.skylineGroup.visible = !isPotato;
  }

  /**
   * Visual-only catwalk railings, ramp handrails & perimeter cap beams (merged to 1 draw call).
   */
  private buildArchitecturalTrim(): void {
    const steelGeos: THREE.BufferGeometry[] = [];
    const accentGeos: THREE.BufferGeometry[] = [];

    const addRailingSegment = (x0: number, z0: number, x1: number, z1: number, baseY: number) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      const midX = (x0 + x1) * 0.5;
      const midZ = (z0 + z1) * 0.5;
      const rotY = Math.atan2(dx, dz);
      // Top & mid rail bars
      accentGeos.push(makeBoxGeo(0.06, 0.06, len, midX, baseY + 0.96, midZ, rotY));
      steelGeos.push(makeBoxGeo(0.045, 0.045, len, midX, baseY + 0.52, midZ, rotY));
      // Vertical stanchion posts
      const posts = Math.max(2, Math.round(len / 2.2) + 1);
      for (let i = 0; i < posts; i++) {
        const t = i / (posts - 1);
        steelGeos.push(makeBoxGeo(0.06, 0.98, 0.06, x0 + dx * t, baseY + 0.49, z0 + dz * t));
      }
    };

    // Central Bridge railings between the tactical cover plates (y = 3.2)
    for (const sideZ of [-1.42, 1.42]) {
      addRailingSegment(-12.1, sideZ, -8.25, sideZ, 3.2);
      addRailingSegment(-4.75, sideZ, -1.75, sideZ, 3.2);
      addRailingSegment(1.75, sideZ, 4.75, sideZ, 3.2);
      addRailingSegment(8.25, sideZ, 12.1, sideZ, 3.2);
    }

    // Outer West & East Upper Deck safety railings (leaving outer jump-pad landing zones clean/pass-through)
    addRailingSegment(-15.72, 1.4, -15.72, 9.2, 3.2);
    addRailingSegment(15.72, -9.2, 15.72, -1.4, 3.2);

    // Perimeter upper steel cap beams & vertical wall buttresses
    for (let x = -22; x <= 22; x += 11) {
      steelGeos.push(makeBoxGeo(0.45, 7.5, 0.35, x, 3.75, -ARENA_BOUNDS.halfZ + 0.16));
      steelGeos.push(makeBoxGeo(0.45, 7.5, 0.35, x, 3.75, ARENA_BOUNDS.halfZ - 0.16));
    }
    for (let z = -28; z <= 28; z += 14) {
      steelGeos.push(makeBoxGeo(0.35, 7.5, 0.45, -ARENA_BOUNDS.halfX + 0.16, 3.75, z));
      steelGeos.push(makeBoxGeo(0.35, 7.5, 0.45, ARENA_BOUNDS.halfX - 0.16, 3.75, z));
    }

    const mergedSteel = mergeGeometries(steelGeos, false);
    steelGeos.forEach((g) => g.dispose());
    if (mergedSteel) {
      this.trimGroup.add(
        new THREE.Mesh(mergedSteel, new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.72 }))
      );
    }

    const mergedAccent = mergeGeometries(accentGeos, false);
    accentGeos.forEach((g) => g.dispose());
    if (mergedAccent) {
      this.trimGroup.add(
        new THREE.Mesh(mergedAccent, new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45, metalness: 0.35 }))
      );
    }
  }

  /**
   * High-contrast painted court markings & yellow-black hazard stripes (polygonOffset = zero Z-fighting).
   */
  private buildFloorMarkings(): void {
    const hazardMat = new THREE.MeshBasicMaterial({
      map: this.textures.hazardStripe,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });

    const addHazardStrip = (w: number, d: number, x: number, z: number, rotY = 0) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), hazardMat);
      m.rotation.set(-Math.PI / 2, 0, rotY);
      m.position.set(x, 0.018, z);
      this.group.add(m);
    };

    // Ramp entrance safety strips & archway caution lines
    addHazardStrip(3.9, 0.65, -14, 19.35);
    addHazardStrip(3.9, 0.65, 14, -19.35);
    addHazardStrip(3.6, 0.45, -14, 1.3);
    addHazardStrip(3.6, 0.45, -14, -1.3);
    addHazardStrip(3.6, 0.45, 14, 1.3);
    addHazardStrip(3.6, 0.45, 14, -1.3);

    // Center Arena tactical court ring + lane guide lines
    const lineMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    const cyanLineMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });

    const centerRing = new THREE.Mesh(new THREE.RingGeometry(4.4, 4.72, 48), cyanLineMat);
    centerRing.rotation.x = -Math.PI / 2;
    centerRing.position.set(0, 0.02, 0);
    this.group.add(centerRing);

    const midAxis = new THREE.Mesh(new THREE.PlaneGeometry(24, 0.24), lineMat);
    midAxis.rotation.x = -Math.PI / 2;
    midAxis.position.set(0, 0.018, 0);
    this.group.add(midAxis);

    const nsAxis = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 52), lineMat);
    nsAxis.rotation.x = -Math.PI / 2;
    nsAxis.position.set(0, 0.018, 0);
    this.group.add(nsAxis);
  }

  /**
   * 4 towering corner stadium floodlight masts with bright angled lamp arrays & aviation beacons.
   */
  private buildStadiumFloodlights(): void {
    const mastGeos: THREE.BufferGeometry[] = [];
    const lampGeos: THREE.BufferGeometry[] = [];
    const beaconGeos: THREE.BufferGeometry[] = [];

    const corners: Array<[number, number]> = [
      [-ARENA_BOUNDS.halfX - 1.2, -ARENA_BOUNDS.halfZ - 1.2],
      [ARENA_BOUNDS.halfX + 1.2, -ARENA_BOUNDS.halfZ - 1.2],
      [-ARENA_BOUNDS.halfX - 1.2, ARENA_BOUNDS.halfZ + 1.2],
      [ARENA_BOUNDS.halfX + 1.2, ARENA_BOUNDS.halfZ + 1.2]
    ];

    for (const [cx, cz] of corners) {
      const aimYaw = Math.atan2(-cx, -cz);
      // Tapered steel mast pole + base plinth + cross-arm light rack
      mastGeos.push(makeBoxGeo(1.1, 1.4, 1.1, cx, 0.7, cz));
      mastGeos.push(makeCylGeo(0.22, 0.38, 18.5, 8, cx, 9.5, cz));
      mastGeos.push(makeBoxGeo(4.2, 1.2, 0.55, cx, 18.2, cz, aimYaw));

      // Glowing warm-white floodlight bank facing inward toward arena center
      const inX = Math.sin(aimYaw) * 0.32;
      const inZ = Math.cos(aimYaw) * 0.32;
      lampGeos.push(makeBoxGeo(3.8, 0.9, 0.14, cx + inX, 18.15, cz + inZ, aimYaw));

      // Red aviation warning beacon perched at top of mast
      beaconGeos.push(makeCylGeo(0.18, 0.18, 0.32, 8, cx, 19.1, cz));
    }

    const mMast = mergeGeometries(mastGeos, false);
    mastGeos.forEach((g) => g.dispose());
    if (mMast) {
      this.skylineGroup.add(new THREE.Mesh(mMast, new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.7 })));
    }

    const mLamp = mergeGeometries(lampGeos, false);
    lampGeos.forEach((g) => g.dispose());
    if (mLamp) {
      this.skylineGroup.add(new THREE.Mesh(mLamp, new THREE.MeshBasicMaterial({ color: 0xfff8dc })));
    }

    const mBeacon = mergeGeometries(beaconGeos, false);
    beaconGeos.forEach((g) => g.dispose());
    if (mBeacon) {
      this.beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2a3a, transparent: true, opacity: 1.0 });
      this.skylineGroup.add(new THREE.Mesh(mBeacon, this.beaconMat));
    }
  }

  /**
   * Vibrant esports arena banners & directional zone signboards (MID, WEST, EAST, IRONYARD ARENA).
   */
  private buildArenaBanners(): void {
    const placeBanner = (
      title: string,
      subtitle: string,
      accent: string,
      w: number,
      h: number,
      x: number,
      y: number,
      z: number,
      ry: number
    ) => {
      const tex = createBannerTexture(title, subtitle, accent);
      const mat = new THREE.MeshBasicMaterial({ map: tex });
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      sign.position.set(x, y, z);
      sign.rotation.y = ry;
      this.group.add(sign);
    };

    // Main illuminated stadium headers on North & South perimeter walls
    placeBanner('IRONYARD ARENA', 'SECTOR 01 // HERO COMBAT ZONE', '#38bdf8', 11.5, 3.0, 0, 5.4, -ARENA_BOUNDS.halfZ + 0.08, 0);
    placeBanner('IRONYARD ARENA', 'SECTOR 02 // HERO COMBAT ZONE', '#f59e0b', 11.5, 3.0, 0, 5.4, ARENA_BOUNDS.halfZ - 0.08, Math.PI);

    // Side wing Zone Callout Signs (WEST / EAST)
    placeBanner('WEST DECK', 'FLANK // JUMP PAD ACCESS', '#2dd4bf', 7.4, 2.0, -ARENA_BOUNDS.halfX + 0.08, 5.3, 0, Math.PI / 2);
    placeBanner('EAST DECK', 'FLANK // JUMP PAD ACCESS', '#fb923c', 7.4, 2.0, ARENA_BOUNDS.halfX - 0.08, 5.3, 0, -Math.PI / 2);

    // Central Bridge MID signs facing North & South
    placeBanner('MID BRIDGE', 'HIGH GROUND CONTROL', '#facc15', 3.0, 0.85, 0, 3.72, 1.63, 0);
    placeBanner('MID BRIDGE', 'HIGH GROUND CONTROL', '#facc15', 3.0, 0.85, 0, 3.72, -1.63, Math.PI);
  }

  /**
   * Rich coastal port skyline: lit warehouse windows, detailed gantry cranes, rotating rooftop radar dish!
   */
  private buildSkyline(): void {
    const bGeos: THREE.BufferGeometry[] = [];
    const roofTrimGeos: THREE.BufferGeometry[] = [];
    const winGeos: THREE.BufferGeometry[] = [];
    const cGeos: THREE.BufferGeometry[] = [];
    const craneAccentGeos: THREE.BufferGeometry[] = [];

    const warehouses: [number, number, number, number, number][] = [
      [-52, -32, 16, 17, 26],
      [-56, 14, 18, 14, 30],
      [54, -18, 18, 16, 28],
      [52, 26, 16, 20, 24],
      [-18, -62, 28, 15, 16],
      [22, -64, 24, 21, 18],
      [-24, 62, 26, 17, 16],
      [20, 64, 28, 14, 18]
    ];

    for (const [x, z, w, h, d] of warehouses) {
      bGeos.push(makeBoxGeo(w, h, d, x, h / 2 - 0.5, z));
      roofTrimGeos.push(makeBoxGeo(w + 0.6, 0.7, d + 0.6, x, h - 0.3, z));

      // Lit architectural window strips on the face turned toward the arena
      const rows = Math.max(2, Math.floor((h - 4) / 4.2));
      for (let r = 0; r < rows; r++) {
        const wy = 4.5 + r * 4.0;
        if (Math.abs(x) > Math.abs(z)) {
          const faceX = x > 0 ? x - w / 2 - 0.08 : x + w / 2 + 0.08;
          winGeos.push(makeBoxGeo(0.14, 1.1, d * 0.65, faceX, wy, z));
        } else {
          const faceZ = z > 0 ? z - d / 2 - 0.08 : z + d / 2 + 0.08;
          winGeos.push(makeBoxGeo(w * 0.65, 1.1, 0.14, x, wy, faceZ));
        }
      }
    }

    // Giant Port Gantry Cranes with cross-bracing & glowing safety beacons
    for (const [cx, cz, rot] of [
      [-42, -52, 0.25],
      [44, 52, -0.3]
    ]) {
      cGeos.push(makeBoxGeo(1.7, 30, 1.7, cx - 4, 15, cz, rot));
      cGeos.push(makeBoxGeo(1.7, 30, 1.7, cx + 4, 15, cz, rot));
      cGeos.push(makeBoxGeo(28, 2.0, 2.4, cx + 2, 29, cz, rot));
      cGeos.push(makeBoxGeo(12, 1.5, 1.9, cx, 19, cz, rot));
      craneAccentGeos.push(makeBoxGeo(5.5, 2.4, 2.8, cx + 5, 27.6, cz, rot));
    }

    const bMerged = mergeGeometries(bGeos, false);
    bGeos.forEach((g) => g.dispose());
    if (bMerged) {
      this.skylineGroup.add(new THREE.Mesh(bMerged, new THREE.MeshStandardMaterial({ color: 0x6f8299, roughness: 0.88 })));
    }

    const rMerged = mergeGeometries(roofTrimGeos, false);
    roofTrimGeos.forEach((g) => g.dispose());
    if (rMerged) {
      this.skylineGroup.add(new THREE.Mesh(rMerged, new THREE.MeshStandardMaterial({ color: 0x3b4a5e, roughness: 0.72 })));
    }

    const wMerged = mergeGeometries(winGeos, false);
    winGeos.forEach((g) => g.dispose());
    if (wMerged) {
      this.skylineGroup.add(new THREE.Mesh(wMerged, new THREE.MeshBasicMaterial({ color: 0xffe4a0 })));
    }

    const cMerged = mergeGeometries(cGeos, false);
    cGeos.forEach((g) => g.dispose());
    if (cMerged) {
      this.skylineGroup.add(
        new THREE.Mesh(cMerged, new THREE.MeshStandardMaterial({ color: 0xd9612b, roughness: 0.62, metalness: 0.3 }))
      );
    }

    const caMerged = mergeGeometries(craneAccentGeos, false);
    craneAccentGeos.forEach((g) => g.dispose());
    if (caMerged) {
      this.skylineGroup.add(new THREE.Mesh(caMerged, new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.5 })));
    }

    // Animated Rotating Radar Dish atop the North-East tall warehouse (22, 21, -64)
    const radarGroup = new THREE.Group();
    radarGroup.position.set(22, 21.2, -64);
    const mast = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.48, 3.6, 10),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.7 })
    );
    mast.position.y = 1.8;
    const dish = new THREE.Mesh(
      new THREE.CylinderGeometry(3.4, 1.4, 1.1, 14, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.4, side: THREE.DoubleSide })
    );
    dish.rotation.x = Math.PI * 0.38;
    dish.position.set(0, 4.1, 0.6);
    const feed = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
    feed.position.set(0, 4.5, 2.2);
    radarGroup.add(mast, dish, feed);
    this.radarDish = radarGroup;
    this.skylineGroup.add(radarGroup);
  }

  /**
   * 2 Symmetrical Animated Glowing Jump Pads (West & East flanks) with rising holographic chevrons.
   */
  private buildJumpPads(): void {
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.78 });
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.55,
      depthWrite: false
    });
    const chevGeo = new THREE.TorusGeometry(0.75, 0.048, 6, 3); // Sleek triangular energy ring rising upward!

    for (let idx = 0; idx < ARENA_JUMP_PADS.length; idx++) {
      const pad = ARENA_JUMP_PADS[idx];
      const padGroup = new THREE.Group();
      padGroup.position.set(pad.x, pad.y + 0.04, pad.z);

      const housing = new THREE.Mesh(new THREE.CylinderGeometry(pad.radius + 0.14, pad.radius + 0.24, 0.1, 18), baseMat);
      const ring = new THREE.Mesh(new THREE.RingGeometry(pad.radius - 0.22, pad.radius, 24), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.06;

      const core = new THREE.Mesh(new THREE.CircleGeometry(pad.radius - 0.24, 24), coreMat);
      core.rotation.x = -Math.PI / 2;
      core.position.y = 0.058;

      const chevrons: THREE.Mesh[] = [];
      for (let i = 0; i < 3; i++) {
        const cm = new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? 0x34d399 : 0x38bdf8,
          transparent: true,
          opacity: 0.8,
          depthWrite: false
        });
        const c = new THREE.Mesh(chevGeo, cm);
        c.rotation.x = Math.PI / 2;
        c.position.y = 0.35 + i * 0.55;
        padGroup.add(c);
        chevrons.push(c);
      }

      padGroup.add(housing, ring, core);
      this.group.add(padGroup);
      this.jumpPadVisuals.push({ ring, core, chevrons, phaseOffset: idx * 0.45 });
    }
  }

  public update(dt: number, elapsed: number): void {
    const isPotato = this.quality === 'potato';
    if (!isPotato) {
      if (this.radarDish) {
        this.radarDish.rotation.y += dt * 1.15;
      }
      if (this.beaconMat) {
        this.beaconMat.opacity = Math.sin(elapsed * 4.2) > 0 ? 1.0 : 0.18;
      }
    }
    for (const jp of this.jumpPadVisuals) {
      jp.ring.rotation.z = elapsed * 1.6 + jp.phaseOffset;
      if (isPotato) {
        for (let i = 0; i < jp.chevrons.length; i++) jp.chevrons[i].visible = false;
        continue;
      }
      const corePulse = 0.94 + Math.sin(elapsed * 5.2 + jp.phaseOffset) * 0.06;
      jp.core.scale.setScalar(corePulse);
      for (let i = 0; i < jp.chevrons.length; i++) {
        const ch = jp.chevrons[i];
        ch.visible = true;
        const phase = (elapsed * 1.35 + jp.phaseOffset + i / 3) % 1;
        ch.position.y = 0.14 + phase * 1.75;
        ch.rotation.z = elapsed * 1.4 + i;
        const s = 1.05 - phase * 0.35;
        ch.scale.setScalar(s);
        const mat = ch.material as THREE.MeshBasicMaterial;
        mat.opacity = Math.sin(phase * Math.PI) * 0.85;
      }
    }
  }

  public isElevatedMetalSurface(pos: THREE.Vector3): boolean {
    return pos.y > 2.6;
  }
}
