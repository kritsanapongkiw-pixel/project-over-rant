import * as THREE from 'three';
import { HeroId } from '../../../shared/heroes';
import { ENERGY_ORB_PADS, MAP_PICKUP_PADS } from '../../../shared/mapData';
import { NetDeployable, NetEnergyOrb, NetPickup, SkillFxMsg, TeamId } from '../../../shared/protocol';
import { CLOWN_FACE_PLATE_GEO, getClownFaceMaterial } from './HeroMeshFactory';

interface DeployableVisual {
  group: THREE.Group;
  kind: NetDeployable['kind'];
  ownerId: string;
  team: TeamId;
  radius: number;
  age: number;
  overclocked?: boolean;
  linkedId?: number;
  headPivot?: THREE.Group;
  sentryBody?: THREE.Mesh;
  sentryLaser?: THREE.Mesh;
  muzzleFlash?: THREE.Mesh;
  muzzleTimer?: number;
  pulseMesh?: THREE.Mesh;
  wireShell?: THREE.Mesh;
  hpBarFill?: THREE.Mesh;
  smokePuffs?: THREE.Mesh[];
  ownBorderRing?: THREE.Mesh;
  isOwnTransparent?: boolean;
  decoyLeftLeg?: THREE.Mesh;
  decoyRightLeg?: THREE.Mesh;
  trapWallhackMesh?: THREE.Mesh;
}

interface TransientRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxRadius: number;
}

interface TransientSphere {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxRadius: number;
  baseOpacity: number;
}

interface TransientGhost {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

function createHexShieldTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(37, 99, 235, 0.28)';
  ctx.fillRect(0, 0, 128, 128);

  ctx.strokeStyle = 'rgba(125, 211, 252, 0.85)';
  ctx.lineWidth = 2;
  const r = 16;
  const dx = r * 1.5;
  const dy = r * Math.sqrt(3);
  for (let row = -1; row < 6; row++) {
    for (let col = -1; col < 7; col++) {
      const cx = col * dx;
      const cy = row * dy + (col % 2 === 0 ? 0 : dy / 2);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        const x = cx + r * Math.cos(a);
        const y = cy + r * Math.sin(a);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export type PlacementPreviewKind = 'shadow_step' | 'barricade' | 'sentry' | 'orbital' | 'jackbox';

export class DeployablesRenderer {
  private readonly visuals = new Map<number, DeployableVisual>();
  private readonly orbMeshes = new Map<number, { core: THREE.Mesh; padRing: THREE.Mesh }>();
  private readonly pickupMeshes = new Map<number, { core: THREE.Group; padRing: THREE.Mesh; baseY: number }>();
  private readonly rings: TransientRing[] = [];
  private readonly spheres: TransientSphere[] = [];
  private readonly ghosts: TransientGhost[] = [];
  private readonly tripwireMeshes: THREE.Mesh[] = [];
  private readonly localGrappleMesh: THREE.Mesh;
  private readonly localRailLaserMesh: THREE.Mesh;
  private readonly previewGroup: THREE.Group;
  private readonly previewShadowStep: THREE.Group;
  private readonly previewBarricade: THREE.Group;
  private readonly previewSentry: THREE.Group;
  private readonly previewOrbital: THREE.Group;
  private readonly previewJackbox: THREE.Group;
  private readonly flashLight: THREE.PointLight;
  private flashLightTimer = 0;
  private lowPowerMode = false;

  private ringCursor = 0;
  private sphereCursor = 0;
  private ghostCursor = 0;

  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpDiff = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);

  // Shared materials (minimal GPU state changes)
  private readonly barricadeMat: THREE.MeshBasicMaterial;
  private readonly barricadeWireMat = new THREE.MeshBasicMaterial({
    color: 0xbae6fd,
    wireframe: true,
    transparent: true,
    opacity: 0.55
  });
  private readonly domeMat = new THREE.MeshBasicMaterial({
    color: 0x2563eb,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  private readonly domeWireMat = new THREE.MeshBasicMaterial({
    color: 0x60a5fa,
    wireframe: true,
    transparent: true,
    opacity: 0.42
  });
  private readonly smokeMat = new THREE.MeshStandardMaterial({
    color: 0x2a213b,
    roughness: 0.96,
    metalness: 0.0,
    flatShading: true,
    transparent: true,
    opacity: 0.94
  });
  private readonly ownSmokeInsideMat = new THREE.MeshBasicMaterial({
    color: 0x7c3aed,
    transparent: true,
    opacity: 0.07,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  private readonly ownSmokeRingMat = new THREE.MeshBasicMaterial({
    color: 0xa855f7,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  private readonly portalMat = new THREE.MeshBasicMaterial({
    color: 0xa855f7,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  private readonly amberMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.45,
    metalness: 0.28,
    flatShading: true
  });
  private readonly darkSteelMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.45,
    metalness: 0.72,
    flatShading: true
  });
  private readonly amberGlowMat = new THREE.MeshBasicMaterial({ color: 0xffa62b });
  private readonly cyanGlowMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
  private readonly orbitalBeamMat = new THREE.MeshBasicMaterial({
    color: 0xff9500,
    transparent: true,
    opacity: 0.48,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  private readonly orbitalCoreMat = new THREE.MeshBasicMaterial({
    color: 0xfff8d6,
    transparent: true,
    opacity: 0.88,
    depthWrite: false
  });
  private readonly hpBgMat = new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.DoubleSide });
  private readonly hpFillMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide });
  private readonly sentryHpFillMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide });
  private readonly sentryLaserMat = new THREE.MeshBasicMaterial({
    color: 0xff6b00,
    transparent: true,
    opacity: 0.45,
    depthWrite: false
  });
  private readonly overclockSentryMat = new THREE.MeshStandardMaterial({
    color: 0xff7b00,
    emissive: 0xff3b00,
    emissiveIntensity: 0.85,
    roughness: 0.25,
    metalness: 0.55,
    flatShading: true
  });
  private readonly overclockLaserMat = new THREE.MeshBasicMaterial({
    color: 0xff2a00,
    transparent: true,
    opacity: 0.88,
    depthWrite: false
  });
  private readonly tripwireLaserMat = new THREE.MeshBasicMaterial({
    color: 0xff6b00,
    transparent: true,
    opacity: 0.85,
    depthWrite: false
  });
  private readonly trapWallhackMat = new THREE.MeshBasicMaterial({
    color: 0xf97316,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false
  });
  private readonly decoyBodyMat = new THREE.MeshStandardMaterial({
    color: 0x8b5cf6,
    emissive: 0x7c3aed,
    emissiveIntensity: 0.52,
    roughness: 0.35,
    metalness: 0.2,
    transparent: true,
    opacity: 0.84
  });
  private readonly decoyDarkMat = new THREE.MeshStandardMaterial({
    color: 0x1e1633,
    emissive: 0x4c1d95,
    emissiveIntensity: 0.35,
    roughness: 0.6,
    metalness: 0.15,
    transparent: true,
    opacity: 0.86
  });
  private readonly decoyGlowMat = new THREE.MeshBasicMaterial({
    color: 0xe879f9,
    transparent: true,
    opacity: 0.94
  });
  private readonly emeraldMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    roughness: 0.42,
    metalness: 0.25,
    flatShading: true
  });
  private readonly emeraldDarkMat = new THREE.MeshStandardMaterial({
    color: 0x164e35,
    roughness: 0.55,
    metalness: 0.2,
    flatShading: true
  });
  private readonly emeraldGlowMat = new THREE.MeshBasicMaterial({ color: 0x4ade80 });
  private readonly gasCloudMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x059669,
    emissiveIntensity: 0.45,
    roughness: 0.9,
    metalness: 0.0,
    flatShading: true,
    transparent: true,
    opacity: 0.52,
    depthWrite: false
  });
  private readonly gasRingMat = new THREE.MeshBasicMaterial({
    color: 0x34d399,
    transparent: true,
    opacity: 0.65,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  private readonly clownDecoyBodyMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x059669,
    emissiveIntensity: 0.35,
    roughness: 0.45,
    metalness: 0.2,
    flatShading: true
  });
  private readonly clownDecoyDarkMat = new THREE.MeshStandardMaterial({
    color: 0x1a2229,
    roughness: 0.72,
    metalness: 0.1,
    flatShading: true
  });

  constructor(private readonly scene: THREE.Scene) {
    this.barricadeMat = new THREE.MeshBasicMaterial({
      map: createHexShieldTexture(),
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.68,
      side: THREE.DoubleSide,
      depthWrite: false
    });

    // Dedicated local 1st-person Grapple Hook cable
    this.localGrappleMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.028, 1, 5, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b })
    );
    this.localGrappleMesh.visible = false;
    this.localGrappleMesh.frustumCulled = false;
    this.scene.add(this.localGrappleMesh);

    // Dedicated local 1st-person Pulse Railgun cyan warning laser
    this.localRailLaserMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011, 0.011, 1, 5, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.65,
        depthWrite: false
      })
    );
    this.localRailLaserMesh.visible = false;
    this.localRailLaserMesh.frustumCulled = false;
    this.scene.add(this.localRailLaserMesh);

    // Real-time 3D Skill Placement Preview holograms (zero per-frame GC!)
    this.previewGroup = new THREE.Group();
    this.previewGroup.visible = false;
    this.scene.add(this.previewGroup);

    const previewVioletMat = new THREE.MeshBasicMaterial({
      color: 0xc084fc,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const previewCyanMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const previewAmberMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false
    });

    // 1. Spectre F (Shadow Step) preview
    this.previewShadowStep = new THREE.Group();
    const ssCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.65, 2.0, 14, 1, true), previewVioletMat);
    ssCyl.position.y = 1.0;
    const ssRing = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.85, 20), previewVioletMat);
    ssRing.rotation.x = -Math.PI / 2;
    ssRing.position.y = 0.08;
    this.previewShadowStep.add(ssCyl, ssRing);
    this.previewShadowStep.visible = false;
    this.previewGroup.add(this.previewShadowStep);

    // 2. Aegis Q (Energy Barricade) preview
    this.previewBarricade = new THREE.Group();
    const barGeo = new THREE.CylinderGeometry(2.6, 2.6, 2.3, 12, 1, true, Math.PI - 0.62, 1.24);
    const barPanel = new THREE.Mesh(barGeo, previewCyanMat);
    barPanel.position.set(0, 1.15, 2.45);
    const barWire = new THREE.Mesh(
      barGeo,
      new THREE.MeshBasicMaterial({ color: 0xbae6fd, wireframe: true, transparent: true, opacity: 0.55 })
    );
    barWire.position.copy(barPanel.position);
    this.previewBarricade.add(barPanel, barWire);
    this.previewBarricade.visible = false;
    this.previewGroup.add(this.previewBarricade);

    // 3. Spark Q (Auto-Sentry) preview + range ring
    this.previewSentry = new THREE.Group();
    const senBody = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.5, 0.52), previewAmberMat);
    senBody.position.y = 0.55;
    const senBase = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.55, 16), previewAmberMat);
    senBase.rotation.x = -Math.PI / 2;
    senBase.position.y = 0.08;
    const senRange = new THREE.Mesh(
      new THREE.RingGeometry(14.7, 15.0, 36),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0.25, depthWrite: false })
    );
    senRange.rotation.x = -Math.PI / 2;
    senRange.position.y = 0.09;
    this.previewSentry.add(senBody, senBase, senRange);
    this.previewSentry.visible = false;
    this.previewGroup.add(this.previewSentry);

    // 4. Spark X (Orbital Barrage) preview (9m danger circle + sky beacon)
    this.previewOrbital = new THREE.Group();
    const orbRing = new THREE.Mesh(new THREE.RingGeometry(8.55, 9.0, 36), previewAmberMat);
    orbRing.rotation.x = -Math.PI / 2;
    orbRing.position.y = 0.12;
    const orbFill = new THREE.Mesh(
      new THREE.CircleGeometry(8.55, 32),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0.14, depthWrite: false })
    );
    orbFill.rotation.x = -Math.PI / 2;
    orbFill.position.y = 0.11;
    const orbBeacon = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.35, 28, 10, 1, true), previewAmberMat);
    orbBeacon.position.y = 14;
    this.previewOrbital.add(orbRing, orbFill, orbBeacon);
    this.previewOrbital.visible = false;
    this.previewGroup.add(this.previewOrbital);

    // 5. MING THE CLOWN Q (Jack-in-the-Box) preview + 4.2m trigger radius ring
    const previewEmeraldMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.previewJackbox = new THREE.Group();
    const jbCube = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.62), previewEmeraldMat);
    jbCube.position.y = 0.34;
    const jbRing = new THREE.Mesh(
      new THREE.RingGeometry(4.0, 4.25, 32),
      new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide, transparent: true, opacity: 0.34, depthWrite: false })
    );
    jbRing.rotation.x = -Math.PI / 2;
    jbRing.position.y = 0.09;
    this.previewJackbox.add(jbCube, jbRing);
    this.previewJackbox.visible = false;
    this.previewGroup.add(this.previewJackbox);

    // Single reusable dynamic flash/EMP burst light (0 cost when intensity = 0)
    this.flashLight = new THREE.PointLight(0xffffff, 0, 26);
    this.scene.add(this.flashLight);

    this.initEnergyOrbs();
    this.initMapPickups();
    this.initPools();
  }

  private initMapPickups(): void {
    const padGeo = new THREE.RingGeometry(0.56, 0.86, 20);
    const discGeo = new THREE.CircleGeometry(0.55, 20);
    const hpPadMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1
    });
    const hpDiscMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1
    });
    const armPadMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1
    });
    const armDiscMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1
    });

    const whiteCaseMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.38,
      metalness: 0.12,
      flatShading: true
    });
    const greenCrossMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
    const armorBodyMat = new THREE.MeshStandardMaterial({
      color: 0x1d4ed8,
      roughness: 0.32,
      metalness: 0.48,
      flatShading: true
    });
    const armorTrimMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

    const medBoxGeo = new THREE.BoxGeometry(0.56, 0.36, 0.32);
    const crossHGeo = new THREE.BoxGeometry(0.28, 0.09, 0.356);
    const crossVGeo = new THREE.BoxGeometry(0.09, 0.24, 0.364);
    const armorPlateGeo = new THREE.CylinderGeometry(0.32, 0.24, 0.44, 6);
    const armorBandGeo = new THREE.TorusGeometry(0.3, 0.045, 6, 12);

    for (const pad of MAP_PICKUP_PADS) {
      const padRing = new THREE.Mesh(padGeo, pad.kind === 'health' ? hpPadMat : armPadMat);
      padRing.rotation.x = -Math.PI / 2;
      padRing.position.set(pad.x, 0.06, pad.z);
      this.scene.add(padRing);

      const padDisc = new THREE.Mesh(discGeo, pad.kind === 'health' ? hpDiscMat : armDiscMat);
      padDisc.rotation.x = -Math.PI / 2;
      padDisc.position.set(pad.x, 0.055, pad.z);
      this.scene.add(padDisc);

      const core = new THREE.Group();
      if (pad.kind === 'health') {
        core.add(
          new THREE.Mesh(medBoxGeo, whiteCaseMat),
          new THREE.Mesh(crossHGeo, greenCrossMat),
          new THREE.Mesh(crossVGeo, greenCrossMat)
        );
      } else {
        const plate = new THREE.Mesh(armorPlateGeo, armorBodyMat);
        const band = new THREE.Mesh(armorBandGeo, armorTrimMat);
        band.rotation.x = Math.PI / 2;
        core.add(plate, band);
      }
      core.position.set(pad.x, pad.y, pad.z);
      this.scene.add(core);
      this.pickupMeshes.set(pad.id, { core, padRing, baseY: pad.y });
    }
  }

  private initEnergyOrbs(): void {
    const padGeo = new THREE.RingGeometry(0.62, 0.94, 22);
    const padDiscGeo = new THREE.CircleGeometry(0.6, 22);
    const padMat = new THREE.MeshBasicMaterial({
      color: 0x38f2ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.82,
      depthWrite: false
    });
    const padDiscMat = new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.26,
      depthWrite: false
    });
    const orbGeo = new THREE.OctahedronGeometry(0.44, 0);
    const orbMat = new THREE.MeshBasicMaterial({ color: 0x38f2ff });

    for (const pad of ENERGY_ORB_PADS) {
      const padRing = new THREE.Mesh(padGeo, padMat);
      padRing.rotation.x = -Math.PI / 2;
      padRing.position.set(pad.x, pad.y - 0.8, pad.z);
      this.scene.add(padRing);

      const padDisc = new THREE.Mesh(padDiscGeo, padDiscMat);
      padDisc.rotation.x = -Math.PI / 2;
      padDisc.position.set(pad.x, pad.y - 0.81, pad.z);
      this.scene.add(padDisc);

      const core = new THREE.Mesh(orbGeo, orbMat);
      core.position.set(pad.x, pad.y, pad.z);
      this.scene.add(core);
      this.orbMeshes.set(pad.id, { core, padRing });
    }
  }

  private initPools(): void {
    const ringGeo = new THREE.RingGeometry(0.8, 1.0, 24);
    for (let i = 0; i < 20; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.scene.add(mesh);
      this.rings.push({ mesh, mat, life: 0, maxLife: 0.5, maxRadius: 6 });
    }

    const sphereGeo = new THREE.IcosahedronGeometry(1.0, 2);
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        wireframe: false,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(sphereGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.spheres.push({ mesh, mat, life: 0, maxLife: 0.6, maxRadius: 10, baseOpacity: 0.4 });
    }

    // Pooled translucent afterimage ghosts for Vanguard Tactical Dash & Spectre Cloak vanish
    const ghostGeo = new THREE.CapsuleGeometry(0.34, 0.96, 4, 7);
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(ghostGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.ghosts.push({ mesh, mat, life: 0, maxLife: 0.4 });
    }

    // Pooled glowing laser beams connecting paired Spark Laser Tripwire Mines
    const tripGeo = new THREE.CylinderGeometry(0.022, 0.022, 1, 6, 1, true);
    for (let i = 0; i < 12; i++) {
      const beam = new THREE.Mesh(tripGeo, this.tripwireLaserMat);
      beam.visible = false;
      beam.frustumCulled = false;
      this.scene.add(beam);
      this.tripwireMeshes.push(beam);
    }
  }

  public updateLocalGrapple(active: boolean, start: THREE.Vector3, target: THREE.Vector3 | null): void {
    if (!active || !target) {
      this.localGrappleMesh.visible = false;
      return;
    }
    this.tmpDiff.subVectors(target, start);
    const dist = this.tmpDiff.length();
    if (dist < 0.35) {
      this.localGrappleMesh.visible = false;
      return;
    }
    this.localGrappleMesh.position.addVectors(start, target).multiplyScalar(0.5);
    this.localGrappleMesh.scale.set(1, dist, 1);
    this.localGrappleMesh.quaternion.setFromUnitVectors(this.upAxis, this.tmpDiff.divideScalar(dist));
    this.localGrappleMesh.visible = true;
  }

  public updateLocalRailLaser(active: boolean, start: THREE.Vector3, end: THREE.Vector3): void {
    if (!active) {
      this.localRailLaserMesh.visible = false;
      return;
    }
    this.tmpDiff.subVectors(end, start);
    const dist = this.tmpDiff.length();
    if (dist < 0.3) {
      this.localRailLaserMesh.visible = false;
      return;
    }
    this.localRailLaserMesh.position.addVectors(start, end).multiplyScalar(0.5);
    this.localRailLaserMesh.scale.set(1, dist, 1);
    this.localRailLaserMesh.quaternion.setFromUnitVectors(this.upAxis, this.tmpDiff.divideScalar(dist));
    this.localRailLaserMesh.visible = true;
  }

  public updatePlacementPreview(
    kind: PlacementPreviewKind,
    x: number,
    y: number,
    z: number,
    yaw: number,
    elapsed: number
  ): void {
    this.previewGroup.visible = true;
    this.previewGroup.position.set(x, y, z);
    this.previewGroup.rotation.y = kind === 'barricade' || kind === 'sentry' || kind === 'jackbox' ? yaw : 0;
    this.previewShadowStep.visible = kind === 'shadow_step';
    this.previewBarricade.visible = kind === 'barricade';
    this.previewSentry.visible = kind === 'sentry';
    this.previewOrbital.visible = kind === 'orbital';
    this.previewJackbox.visible = kind === 'jackbox';
    const pulse = 0.96 + Math.sin(elapsed * 8) * 0.04;
    if (kind === 'orbital') this.previewOrbital.scale.set(pulse, 1, pulse);
    else if (kind === 'shadow_step') this.previewShadowStep.rotation.y = elapsed * 2.5;
    else if (kind === 'jackbox') this.previewJackbox.scale.set(pulse, 1, pulse);
  }

  public hidePlacementPreview(): void {
    this.previewGroup.visible = false;
  }

  public syncState(deployables: NetDeployable[], orbs: NetEnergyOrb[], pickups: NetPickup[] = []): void {
    for (const o of orbs) {
      const entry = this.orbMeshes.get(o.id);
      if (entry) entry.core.visible = o.active;
    }
    for (const pk of pickups) {
      const entry = this.pickupMeshes.get(pk.id);
      if (entry) entry.core.visible = pk.active;
    }

    const activeIds = new Set<number>();
    for (const d of deployables) {
      activeIds.add(d.id);
      let vis = this.visuals.get(d.id);
      if (!vis) {
        vis = this.createDeployableVisual(d);
        this.scene.add(vis.group);
        this.visuals.set(d.id, vis);
      }

      vis.team = d.team;
      vis.linkedId = d.linkedId;
      vis.group.position.set(d.x, d.y, d.z);
      if (d.kind === 'barricade' || d.kind === 'decoy' || d.kind === 'jackbox') {
        vis.group.rotation.y = d.yaw;
      } else if (d.kind === 'sentry' && vis.headPivot) {
        vis.headPivot.rotation.y = d.yaw;
        const isOc = Boolean(d.overclocked);
        if (isOc !== Boolean(vis.overclocked)) {
          vis.overclocked = isOc;
          if (vis.sentryBody) vis.sentryBody.material = isOc ? this.overclockSentryMat : this.amberMat;
          if (vis.sentryLaser) vis.sentryLaser.material = isOc ? this.overclockLaserMat : this.sentryLaserMat;
        }
      }

      if (vis.hpBarFill && d.maxHp > 0) {
        vis.hpBarFill.scale.x = Math.max(0.01, d.hp / d.maxHp);
      }
    }

    // Update Spark Laser Tripwire beams between paired armed Mines (zero per-frame allocations!)
    let tripIdx = 0;
    for (let i = 0; i < deployables.length && tripIdx < this.tripwireMeshes.length; i++) {
      const a = deployables[i];
      if (a.kind !== 'mine' || a.linkedId === undefined || a.id > a.linkedId) continue;
      const b = deployables.find((x) => x.id === a.linkedId);
      if (!b) continue;
      this.tmpA.set(a.x, a.y + 0.3, a.z);
      this.tmpB.set(b.x, b.y + 0.3, b.z);
      this.tmpDiff.subVectors(this.tmpB, this.tmpA);
      const len = this.tmpDiff.length();
      if (len < 0.15) continue;
      const beam = this.tripwireMeshes[tripIdx++];
      beam.position.addVectors(this.tmpA, this.tmpB).multiplyScalar(0.5);
      beam.scale.set(1, len, 1);
      beam.quaternion.setFromUnitVectors(this.upAxis, this.tmpDiff.divideScalar(len));
      beam.visible = true;
    }
    for (let i = tripIdx; i < this.tripwireMeshes.length; i++) {
      this.tripwireMeshes[i].visible = false;
    }

    for (const [id, vis] of this.visuals) {
      if (!activeIds.has(id)) {
        this.scene.remove(vis.group);
        this.visuals.delete(id);
      }
    }
  }

  public spawnSkillFx(msg: SkillFxMsg): void {
    const pos = this.tmpA.set(msg.pos[0], msg.pos[1], msg.pos[2]);

    if (msg.kind === 'dash' && msg.targetPos) {
      // Spawn 3 crimson afterimage ghosts along Vanguard's dash trail + launch ring!
      this.spawnRing(pos, 2.4, 0xef4444, 0.32);
      const end = this.tmpB.set(msg.targetPos[0], msg.targetPos[1], msg.targetPos[2]);
      for (let i = 0; i < 3; i++) {
        const t = i / 2.5;
        this.spawnGhost(
          THREE.MathUtils.lerp(pos.x, end.x, t),
          THREE.MathUtils.lerp(pos.y, end.y, t),
          THREE.MathUtils.lerp(pos.z, end.z, t),
          0xef4444,
          0.38 - i * 0.05
        );
      }
    } else if (msg.kind === 'flash_bang') {
      this.spawnSphere(pos, 5.2, 0xffffff, false, 0.35, 0.92);
      this.spawnRing(pos, 6.5, 0xfef08a, 0.38);
      this.triggerLightFlash(pos, 0xffffff, 14, 0.25);
    } else if (msg.kind === 'adrenaline') {
      this.spawnRing(pos, 2.6, 0xef4444, 0.42);
      this.spawnSphere(pos, 1.8, 0xef4444, true, 0.4, 0.55);
    } else if (msg.kind === 'overdrive') {
      this.spawnRing(pos, 4.2, 0xff4500, 0.5);
      this.spawnSphere(pos, 3.0, 0xff6b00, true, 0.48, 0.65);
    } else if (msg.kind === 'nano_repair') {
      this.spawnRing(pos, 2.4, 0x22c55e, 0.5);
      this.spawnSphere(pos, 1.6, 0x4ade80, true, 0.55, 0.5);
    } else if (msg.kind === 'shockwave') {
      this.spawnRing(pos, msg.radius ?? 5.5, 0x3b82f6, 0.48);
      this.spawnSphere(pos, msg.radius ?? 5.5, 0x38bdf8, true, 0.42, 0.58);
      this.triggerLightFlash(pos, 0x38bdf8, 8, 0.22);
    } else if (msg.kind === 'meteor_slam') {
      const r = msg.radius ?? 7.5;
      this.spawnRing(pos, r, 0x38bdf8, 0.62);
      this.spawnRing(pos, r * 0.65, 0x60a5fa, 0.45);
      this.spawnSphere(pos, r, 0x2563eb, true, 0.52, 0.72);
      this.triggerLightFlash(pos, 0x38bdf8, 15, 0.36);
    } else if (msg.kind === 'barricade_blast') {
      const r = msg.radius ?? 5.5;
      this.spawnRing(pos, r, 0x38bdf8, 0.46);
      this.spawnSphere(pos, r * 0.85, 0x60a5fa, true, 0.4, 0.68);
      this.triggerLightFlash(pos, 0x60a5fa, 12, 0.28);
    } else if (msg.kind === 'reactive_shield') {
      this.spawnRing(pos, 2.4, 0x38bdf8, 0.45);
      this.spawnSphere(pos, 1.85, 0x60a5fa, true, 0.45, 0.65);
    } else if (msg.kind === 'dome') {
      this.spawnRing(pos, msg.radius ?? 7.0, 0x60a5fa, 0.55);
    } else if (msg.kind === 'cloak' || msg.kind === 'cloak_break') {
      this.spawnGhost(pos.x, pos.y, pos.z, 0xa855f7, 0.45);
      this.spawnRing(pos, 2.2, 0xc084fc, 0.42);
      this.spawnSphere(pos, 1.8, 0x9333ea, true, 0.35, 0.55);
    } else if (msg.kind === 'decoy_spawn') {
      this.spawnRing(pos, 2.0, 0xa855f7, 0.35);
    } else if (msg.kind === 'decoy_pop') {
      this.spawnGhost(pos.x, pos.y + 0.9, pos.z, 0xe879f9, 0.45);
      this.spawnRing(pos, 4.2, 0xe879f9, 0.5);
      this.spawnSphere(pos, 3.0, 0xa855f7, true, 0.42, 0.72);
      this.triggerLightFlash(pos, 0xd946ef, 10, 0.24);
    } else if (msg.kind === 'shadow_step' || msg.kind === 'shadow_return') {
      this.spawnGhost(pos.x, pos.y, pos.z, 0x8b5cf6, 0.5);
      this.spawnRing(pos, 2.5, 0xa855f7, 0.48);
      if (msg.targetPos) {
        const dest = this.tmpB.set(msg.targetPos[0], msg.targetPos[1] + 0.15, msg.targetPos[2]);
        this.spawnRing(dest, 2.6, 0xd946ef, 0.55);
      }
    } else if (msg.kind === 'phantom_hunt') {
      this.spawnRing(pos, 5.0, 0xe11d48, 0.55);
      this.spawnSphere(pos, 3.5, 0x8b5cf6, true, 0.5, 0.55);
    } else if (msg.kind === 'sonar_pulse') {
      // Dramatic 18m 3D expanding cyan Sonar Radar Sphere visible across the yard!
      this.spawnSphere(pos, msg.radius ?? 18, 0x22d3ee, true, 0.9, 0.38);
      this.spawnRing(pos, msg.radius ?? 18, 0x38f2ff, 0.85);
    } else if (msg.kind === 'emp_blast') {
      this.spawnSphere(pos, msg.radius ?? 6.0, 0x06b6d4, true, 0.55, 0.78);
      this.spawnRing(pos, msg.radius ?? 6.0, 0x67e8f9, 0.52);
      this.triggerLightFlash(pos, 0x22d3ee, 12, 0.3);
    } else if (msg.kind === 'thruster_leap') {
      this.spawnRing(pos, 3.2, 0x22d3ee, 0.42);
      this.spawnSphere(pos, 1.9, 0x38f2ff, false, 0.28, 0.55);
    } else if (msg.kind === 'railgun_equip') {
      this.spawnRing(pos, 3.0, 0x38f2ff, 0.45);
    } else if (msg.kind === 'sentry_fire') {
      // Pop muzzle flash on nearest Spark Auto-Sentry!
      for (const vis of this.visuals.values()) {
        if (vis.kind === 'sentry' && vis.muzzleFlash) {
          if (vis.group.position.distanceTo(pos) < 1.5) {
            vis.muzzleFlash.visible = true;
            vis.muzzleTimer = 0.065;
          }
        }
      }
    } else if (msg.kind === 'mine_blast' || msg.kind === 'tripwire_blast') {
      this.spawnRing(pos, msg.radius ?? 4.8, 0xf59e0b, 0.48);
      this.spawnSphere(pos, 3.8, 0xff9500, false, 0.38, 0.8);
      this.triggerLightFlash(pos, 0xff9500, 12, 0.28);
    } else if (msg.kind === 'sentry_overclock') {
      this.spawnRing(pos, 3.2, 0xff5500, 0.48);
      this.spawnSphere(pos, 2.2, 0xff9500, true, 0.42, 0.72);
      this.triggerLightFlash(pos, 0xff6b00, 10, 0.28);
    } else if (msg.kind === 'grapple_enemy') {
      this.spawnRing(pos, 2.4, 0xfbbf24, 0.38);
      this.spawnSphere(pos, 1.5, 0xf59e0b, true, 0.32, 0.65);
    } else if (msg.kind === 'orbital_strike') {
      this.spawnRing(pos, msg.radius ?? 9.0, 0xfbbf24, 0.7);
      this.triggerLightFlash(pos, 0xffb703, 14, 0.45);
    } else if (msg.kind === 'orb_pickup') {
      this.spawnRing(pos, 3.2, 0x38f2ff, 0.4);
      this.spawnSphere(pos, 1.6, 0x38f2ff, false, 0.3, 0.65);
    } else if (msg.kind === 'pickup_health') {
      this.spawnRing(pos, 2.8, 0x22c55e, 0.4);
      this.spawnSphere(pos, 1.4, 0x4ade80, false, 0.3, 0.6);
    } else if (msg.kind === 'pickup_armor') {
      this.spawnRing(pos, 2.8, 0x38bdf8, 0.4);
      this.spawnSphere(pos, 1.4, 0x60a5fa, false, 0.3, 0.6);
    } else if (msg.kind === 'jackbox_deploy') {
      this.spawnRing(pos, 2.6, 0x10b981, 0.36);
      this.spawnSphere(pos, 1.3, 0x4ade80, true, 0.3, 0.55);
    } else if (msg.kind === 'jackbox_pop') {
      const r = msg.radius ?? 4.6;
      this.spawnRing(pos, r, 0x10b981, 0.48);
      this.spawnRing(pos, r * 0.72, 0xfacc15, 0.36);
      this.spawnSphere(pos, r * 0.85, 0x34d399, true, 0.42, 0.78);
      this.triggerLightFlash(pos, 0x4ade80, 12, 0.3);
    } else if (msg.kind === 'gas_burst') {
      const r = msg.radius ?? 5.2;
      this.spawnRing(pos, r, 0x10b981, 0.52);
      this.spawnSphere(pos, r * 0.78, 0x34d399, false, 0.45, 0.48);
      this.triggerLightFlash(pos, 0x10b981, 8, 0.25);
    } else if (msg.kind === 'clown_bounce') {
      this.spawnRing(pos, 3.2, 0x4ade80, 0.38);
      this.spawnSphere(pos, 1.8, 0xfacc15, true, 0.3, 0.58);
    } else if (msg.kind === 'clown_bomb_blast') {
      const r = msg.radius ?? 4.2;
      this.spawnRing(pos, r, 0xfacc15, 0.44);
      this.spawnSphere(pos, r * 0.8, 0x10b981, false, 0.36, 0.75);
      this.triggerLightFlash(pos, 0xfacc15, 11, 0.26);
    } else if (msg.kind === 'clown_fiesta') {
      const r = msg.radius ?? 4.5;
      this.spawnRing(pos, r, 0x10b981, 0.55);
      this.spawnRing(pos, r * 0.65, 0xfacc15, 0.42);
      this.spawnSphere(pos, 3.0, 0x4ade80, true, 0.46, 0.65);
      this.triggerLightFlash(pos, 0x34d399, 12, 0.32);
    } else if (msg.kind === 'clown_confetti') {
      const r = msg.radius ?? 4.5;
      this.spawnRing(pos, r, 0x10b981, 0.46);
      this.spawnRing(pos, r * 0.75, 0xfacc15, 0.38);
      this.spawnSphere(pos, r * 0.7, 0xf43f5e, true, 0.38, 0.72);
      this.triggerLightFlash(pos, 0xfacc15, 10, 0.24);
    }
  }

  public setLowPowerMode(lowPower: boolean): void {
    if (this.lowPowerMode === lowPower) return;
    this.lowPowerMode = lowPower;
    if (lowPower) {
      this.flashLight.intensity = 0;
      this.flashLightTimer = 0;
      if (this.flashLight.parent) this.scene.remove(this.flashLight);
    } else if (!this.flashLight.parent) {
      this.scene.add(this.flashLight);
    }
  }

  private triggerLightFlash(pos: THREE.Vector3, color: number, intensity: number, dur: number): void {
    if (this.lowPowerMode) return;
    this.flashLight.position.set(pos.x, pos.y + 1.2, pos.z);
    this.flashLight.color.setHex(color);
    this.flashLight.intensity = intensity;
    this.flashLightTimer = dur;
  }

  private spawnRing(pos: THREE.Vector3, maxRadius: number, color: number, duration: number): void {
    const r = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.rings.length;
    r.mesh.position.set(pos.x, Math.max(0.14, pos.y), pos.z);
    r.mesh.scale.setScalar(0.35);
    r.mat.color.setHex(color);
    r.mat.opacity = 0.9;
    r.maxRadius = maxRadius;
    r.maxLife = duration;
    r.life = duration;
    r.mesh.visible = true;
  }

  private spawnSphere(
    pos: THREE.Vector3,
    maxRadius: number,
    color: number,
    wireframe: boolean,
    duration: number,
    baseOpacity: number
  ): void {
    const s = this.spheres[this.sphereCursor];
    this.sphereCursor = (this.sphereCursor + 1) % this.spheres.length;
    s.mesh.position.copy(pos);
    s.mesh.scale.setScalar(0.4);
    s.mat.color.setHex(color);
    s.mat.wireframe = wireframe;
    s.mat.opacity = baseOpacity;
    s.baseOpacity = baseOpacity;
    s.maxRadius = maxRadius;
    s.maxLife = duration;
    s.life = duration;
    s.mesh.visible = true;
  }

  private spawnGhost(x: number, y: number, z: number, color: number, duration: number): void {
    const g = this.ghosts[this.ghostCursor];
    this.ghostCursor = (this.ghostCursor + 1) % this.ghosts.length;
    g.mesh.position.set(x, y, z);
    g.mat.color.setHex(color);
    g.mat.opacity = 0.58;
    g.maxLife = duration;
    g.life = duration;
    g.mesh.visible = true;
  }

  private createDeployableVisual(d: NetDeployable): DeployableVisual {
    const group = new THREE.Group();
    group.position.set(d.x, d.y, d.z);

    if (d.kind === 'barricade') {
      // FIXED ORIENTATION: Curved hex shield sits directly on top of emitter at z=0, bulging forward toward -Z!
      const curveGeo = new THREE.CylinderGeometry(2.6, 2.6, 2.3, 12, 2, true, Math.PI - 0.62, 1.24);
      const panel = new THREE.Mesh(curveGeo, this.barricadeMat);
      panel.position.set(0, 1.15, 2.45);
      const wire = new THREE.Mesh(curveGeo, this.barricadeWireMat);
      wire.position.copy(panel.position);

      // Base projector bar + twin glowing side pylons
      const baseBar = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.2, 0.34), this.darkSteelMat);
      baseBar.position.set(0, 0.1, 0);
      const pylonL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.35, 0.16), this.darkSteelMat);
      pylonL.position.set(-1.52, 1.18, 0.25);
      const pylonR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.35, 0.16), this.darkSteelMat);
      pylonR.position.set(1.52, 1.18, 0.25);

      // Floating HP bar above Barricade
      const hpBg = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.14), this.hpBgMat);
      hpBg.position.set(0, 2.52, 0);
      const hpFill = new THREE.Mesh(new THREE.PlaneGeometry(1.74, 0.1), this.hpFillMat);
      hpFill.position.set(0, 2.52, -0.01);

      group.add(panel, wire, baseBar, pylonL, pylonR, hpBg, hpFill);
      group.rotation.y = d.yaw;
      group.scale.y = 0.05; // Pop-up deploy animation!
      return { group, kind: d.kind, ownerId: d.ownerId, team: d.team, radius: d.radius, age: 0, hpBarFill: hpFill };
    }

    if (d.kind === 'dome') {
      const domeGeo = new THREE.SphereGeometry(d.radius, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
      const dome = new THREE.Mesh(domeGeo, this.domeMat);
      const wire = new THREE.Mesh(domeGeo, this.domeWireMat);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(d.radius - 0.25, d.radius, 32),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.72, depthWrite: false })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.1;
      const emitter = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 0.3, 8), this.darkSteelMat);
      emitter.position.y = 0.15;
      group.add(dome, wire, ring, emitter);
      group.scale.setScalar(0.1);
      return { group, kind: d.kind, ownerId: d.ownerId, team: d.team, radius: d.radius, age: 0, wireShell: wire };
    }

    if (d.kind === 'smoke') {
      const offsets: [number, number, number, number][] = [
        [0, 1.8, 0, 2.8],
        [-2.0, 1.4, 0.9, 2.3],
        [2.0, 1.5, -0.8, 2.3],
        [0.6, 1.4, 2.0, 2.2],
        [-0.9, 1.5, -1.9, 2.2],
        [0, 3.1, 0, 2.3]
      ];
      const puffs: THREE.Mesh[] = [];
      for (const [ox, oy, oz, r] of offsets) {
        const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), this.smokeMat);
        puff.position.set(ox, oy, oz);
        group.add(puff);
        puffs.push(puff);
      }
      // Subtle floor boundary ring visible ONLY to MING GAY KING while standing inside his own smoke
      const ownBorderRing = new THREE.Mesh(
        new THREE.RingGeometry(Math.max(0.5, d.radius - 0.16), d.radius, 36),
        this.ownSmokeRingMat
      );
      ownBorderRing.rotation.x = -Math.PI / 2;
      ownBorderRing.position.y = 0.09;
      ownBorderRing.visible = false;
      group.add(ownBorderRing);

      group.scale.setScalar(0.15);
      return {
        group,
        kind: d.kind,
        ownerId: d.ownerId,
        team: d.team,
        radius: d.radius,
        age: 0,
        smokePuffs: puffs,
        ownBorderRing,
        isOwnTransparent: false
      };
    }

    if (d.kind === 'decoy') {
      if (d.heroId === 'clown') {
        // MING THE CLOWN Fiesta Decoy runner — emerald tactical body + his actual 3D face photo!
        const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.48, 5, 8), this.clownDecoyDarkMat);
        torso.position.y = 1.08;
        const chest = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.36, 0.26), this.clownDecoyBodyMat);
        chest.position.set(0, 1.15, -0.04);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), this.clownDecoyDarkMat);
        head.position.set(0, 1.56, 0);
        const faceMesh = new THREE.Mesh(CLOWN_FACE_PLATE_GEO, getClownFaceMaterial());
        faceMesh.position.set(0, 1.56, -0.01);
        const armL = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.38, 4, 7), this.clownDecoyBodyMat);
        armL.position.set(-0.32, 1.06, -0.12);
        armL.rotation.x = 0.6;
        const armR = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.38, 4, 7), this.clownDecoyBodyMat);
        armR.position.set(0.32, 1.06, -0.12);
        armR.rotation.x = 0.6;
        const legGeo = new THREE.CapsuleGeometry(0.09, 0.5, 4, 7);
        const decoyLeftLeg = new THREE.Mesh(legGeo, this.clownDecoyDarkMat);
        decoyLeftLeg.position.set(-0.14, 0.42, 0);
        const decoyRightLeg = new THREE.Mesh(legGeo, this.clownDecoyDarkMat);
        decoyRightLeg.position.set(0.14, 0.42, 0);
        const footRing = new THREE.Mesh(new THREE.RingGeometry(0.38, 0.5, 18), this.gasRingMat);
        footRing.rotation.x = -Math.PI / 2;
        footRing.position.y = 0.06;
        group.add(torso, chest, head, faceMesh, armL, armR, decoyLeftLeg, decoyRightLeg, footRing);
        group.rotation.y = d.yaw;
        return {
          group,
          kind: d.kind,
          ownerId: d.ownerId,
          team: d.team,
          radius: d.radius,
          age: 0,
          decoyLeftLeg,
          decoyRightLeg
        };
      }

      // MING GAY KING Shadow Decoy holographic runner (hooded silhouette + animated legs!)
      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.48, 6, 10), this.decoyDarkMat);
      torso.position.y = 1.08;
      const chest = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.34, 0.24), this.decoyBodyMat);
      chest.position.set(0, 1.15, -0.05);
      const hood = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), this.decoyDarkMat);
      hood.position.set(0, 1.56, 0);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.08), this.decoyGlowMat);
      visor.position.set(0, 1.56, -0.18);
      const armL = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.38, 4, 8), this.decoyBodyMat);
      armL.position.set(-0.3, 1.06, -0.12);
      armL.rotation.x = 0.6;
      const armR = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.38, 4, 8), this.decoyBodyMat);
      armR.position.set(0.3, 1.06, -0.12);
      armR.rotation.x = 0.6;
      const legGeo = new THREE.CapsuleGeometry(0.09, 0.5, 4, 8);
      const decoyLeftLeg = new THREE.Mesh(legGeo, this.decoyDarkMat);
      decoyLeftLeg.position.set(-0.14, 0.42, 0);
      const decoyRightLeg = new THREE.Mesh(legGeo, this.decoyDarkMat);
      decoyRightLeg.position.set(0.14, 0.42, 0);
      const footRing = new THREE.Mesh(
        new THREE.RingGeometry(0.36, 0.48, 18),
        this.ownSmokeRingMat
      );
      footRing.rotation.x = -Math.PI / 2;
      footRing.position.y = 0.06;
      group.add(torso, chest, hood, visor, armL, armR, decoyLeftLeg, decoyRightLeg, footRing);
      group.rotation.y = d.yaw;
      return {
        group,
        kind: d.kind,
        ownerId: d.ownerId,
        team: d.team,
        radius: d.radius,
        age: 0,
        decoyLeftLeg,
        decoyRightLeg
      };
    }

    if (d.kind === 'portal') {
      // Spectre Shadow Step glowing violet portal vortex!
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.85, 2.6, 12, 1, true), this.portalMat);
      pillar.position.y = 1.3;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.7, 1.1, 18),
        new THREE.MeshBasicMaterial({ color: 0xe879f9, side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.08;
      group.add(pillar, ring);
      return { group, kind: d.kind, ownerId: d.ownerId, team: d.team, radius: d.radius, age: 0, pulseMesh: pillar };
    }

    if (d.kind === 'sonar') {
      const dart = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), this.cyanGlowMat);
      const trapWallhackMesh = this.createTrapWallhackRing(0.45);
      group.add(dart, trapWallhackMesh);
      return {
        group,
        kind: d.kind,
        ownerId: d.ownerId,
        team: d.team,
        radius: d.radius,
        age: 0,
        pulseMesh: dart,
        trapWallhackMesh
      };
    }

    if (d.kind === 'sentry') {
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.22, 7), this.darkSteelMat);
      hub.position.y = 0.28;
      group.add(hub);
      for (let i = 0; i < 3; i++) {
        const ang = (i * Math.PI * 2) / 3;
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 0.08), this.darkSteelMat);
        leg.position.set(Math.sin(ang) * 0.24, 0.16, Math.cos(ang) * 0.24);
        leg.rotation.set(Math.cos(ang) * 0.55, 0, -Math.sin(ang) * 0.55);
        group.add(leg);
      }
      const headPivot = new THREE.Group();
      headPivot.position.y = 0.62;
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.34, 0.44),
        d.overclocked ? this.overclockSentryMat : this.amberMat
      );
      const barrelL = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.44, 6), this.darkSteelMat);
      barrelL.rotation.x = Math.PI / 2;
      barrelL.position.set(-0.08, 0.02, -0.35);
      const barrelR = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.44, 6), this.darkSteelMat);
      barrelR.rotation.x = Math.PI / 2;
      barrelR.position.set(0.08, 0.02, -0.35);
      const optic = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.16), this.amberMat);
      optic.position.set(0, 0.23, -0.06);
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.06, 8), this.amberGlowMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(0, 0.23, -0.15);

      // Visible laser targeting beam + twin-barrel muzzle flash
      const laser = new THREE.Mesh(
        new THREE.CylinderGeometry(0.008, 0.008, 4.5, 4),
        d.overclocked ? this.overclockLaserMat : this.sentryLaserMat
      );
      laser.rotation.x = Math.PI / 2;
      laser.position.set(0, 0.23, -2.4);

      const muzzleFlash = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.16, 0),
        new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95 })
      );
      muzzleFlash.position.set(0, 0.02, -0.62);
      muzzleFlash.visible = false;

      headPivot.add(body, barrelL, barrelR, optic, lens, laser, muzzleFlash);

      const hpBg = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.1), this.hpBgMat);
      hpBg.position.set(0, 1.25, 0);
      const hpFill = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.07), this.sentryHpFillMat);
      hpFill.position.set(0, 1.25, -0.01);

      const trapWallhackMesh = this.createTrapWallhackRing(0.75);
      trapWallhackMesh.position.y = 0.62;

      group.add(headPivot, hpBg, hpFill, trapWallhackMesh);
      group.scale.setScalar(0.1);
      return {
        group,
        kind: d.kind,
        ownerId: d.ownerId,
        team: d.team,
        radius: d.radius,
        age: 0,
        overclocked: Boolean(d.overclocked),
        headPivot,
        sentryBody: body,
        sentryLaser: laser,
        muzzleFlash,
        muzzleTimer: 0,
        hpBarFill: hpFill,
        trapWallhackMesh
      };
    }

    if (d.kind === 'mine') {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.1, 8), this.darkSteelMat);
      const core = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.14, 8), this.amberGlowMat);
      const triggerRing = new THREE.Mesh(
        new THREE.RingGeometry(d.radius - 0.08, d.radius, 24),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0.22, depthWrite: false })
      );
      triggerRing.rotation.x = -Math.PI / 2;
      triggerRing.position.y = 0.05;
      const trapWallhackMesh = this.createTrapWallhackRing(0.5);
      trapWallhackMesh.position.y = 0.2;
      group.add(disc, core, triggerRing, trapWallhackMesh);
      return {
        group,
        kind: d.kind,
        ownerId: d.ownerId,
        team: d.team,
        radius: d.radius,
        age: 0,
        linkedId: d.linkedId,
        pulseMesh: core,
        trapWallhackMesh
      };
    }

    if (d.kind === 'orbital') {
      const outerBeam = new THREE.Mesh(
        new THREE.CylinderGeometry(d.radius * 0.42, d.radius * 0.92, 65, 18, 1, true),
        this.orbitalBeamMat
      );
      outerBeam.position.y = 32.5;
      const coreBeam = new THREE.Mesh(
        new THREE.CylinderGeometry(1.2, 2.2, 65, 12, 1, true),
        this.orbitalCoreMat
      );
      coreBeam.position.y = 32.5;
      const wireVortex = new THREE.Mesh(
        new THREE.CylinderGeometry(d.radius * 0.65, d.radius, 65, 12, 4, true),
        new THREE.MeshBasicMaterial({ color: 0xfde047, wireframe: true, transparent: true, opacity: 0.35, depthWrite: false })
      );
      wireVortex.position.y = 32.5;
      const dangerRing = new THREE.Mesh(
        new THREE.RingGeometry(d.radius - 0.45, d.radius, 32),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false })
      );
      dangerRing.rotation.x = -Math.PI / 2;
      dangerRing.position.y = 0.14;
      group.add(outerBeam, coreBeam, wireVortex, dangerRing);
      return {
        group,
        kind: d.kind,
        ownerId: d.ownerId,
        team: d.team,
        radius: d.radius,
        age: 0,
        pulseMesh: outerBeam,
        wireShell: wireVortex
      };
    }

    if (d.kind === 'jackbox') {
      // MING THE CLOWN Jack-in-the-Box trap: striped emerald & gold box + bouncing spring crown + HP bar
      const baseBox = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.52, 0.58), this.emeraldMat);
      baseBox.position.y = 0.28;
      const bandH = new THREE.Mesh(new THREE.BoxGeometry(0.61, 0.11, 0.61), this.amberMat);
      bandH.position.y = 0.28;
      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.08, 0.64), this.emeraldDarkMat);
      lid.position.y = 0.57;
      const topOrb = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), this.emeraldGlowMat);
      topOrb.position.y = 0.78;
      const triggerRing = new THREE.Mesh(
        new THREE.RingGeometry(d.radius - 0.12, d.radius, 28),
        new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide, transparent: true, opacity: 0.25, depthWrite: false })
      );
      triggerRing.rotation.x = -Math.PI / 2;
      triggerRing.position.y = 0.06;
      const hpBg = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.1), this.hpBgMat);
      hpBg.position.set(0, 1.18, 0);
      const hpFill = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.07), this.emeraldGlowMat);
      hpFill.position.set(0, 1.18, -0.01);
      const trapWallhackMesh = this.createTrapWallhackRing(0.65);
      trapWallhackMesh.position.y = 0.45;
      group.add(baseBox, bandH, lid, topOrb, triggerRing, hpBg, hpFill, trapWallhackMesh);
      group.rotation.y = d.yaw;
      group.scale.setScalar(0.15);
      return {
        group,
        kind: d.kind,
        ownerId: d.ownerId,
        team: d.team,
        radius: d.radius,
        age: 0,
        pulseMesh: topOrb,
        hpBarFill: hpFill,
        trapWallhackMesh
      };
    }

    if (d.kind === 'gas_cloud') {
      // MING THE CLOWN Laughing Gas toxic emerald zone (5.2m radius)
      const offsets: [number, number, number, number][] = [
        [0, 1.4, 0, 2.7],
        [-2.2, 1.2, 1.1, 2.2],
        [2.2, 1.3, -1.0, 2.2],
        [0.9, 1.2, 2.1, 2.1],
        [-1.1, 1.2, -2.0, 2.1]
      ];
      const puffs: THREE.Mesh[] = [];
      for (const [ox, oy, oz, r] of offsets) {
        const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), this.gasCloudMat);
        puff.position.set(ox, oy, oz);
        group.add(puff);
        puffs.push(puff);
      }
      const borderRing = new THREE.Mesh(
        new THREE.RingGeometry(Math.max(0.5, d.radius - 0.18), d.radius, 34),
        this.gasRingMat
      );
      borderRing.rotation.x = -Math.PI / 2;
      borderRing.position.y = 0.09;
      group.add(borderRing);
      group.scale.setScalar(0.18);
      return {
        group,
        kind: d.kind,
        ownerId: d.ownerId,
        team: d.team,
        radius: d.radius,
        age: 0,
        smokePuffs: puffs
      };
    }

    // Flashbang, EMP, Laughing Gas canister, or Clown Mini-Bomb projectile
    const projMat =
      d.kind === 'emp_proj'
        ? this.cyanGlowMat
        : d.kind === 'gas_proj'
          ? this.emeraldGlowMat
          : d.kind === 'clown_bomb'
            ? this.amberGlowMat
            : new THREE.MeshBasicMaterial({ color: 0xffffff });
    const grenade = new THREE.Mesh(new THREE.OctahedronGeometry(d.kind === 'clown_bomb' ? 0.22 : 0.18, 0), projMat);
    group.add(grenade);
    return { group, kind: d.kind, ownerId: d.ownerId, team: d.team, radius: d.radius, age: 0, pulseMesh: grenade };
  }

  private createTrapWallhackRing(radius: number): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.RingGeometry(radius * 0.68, radius, 6), this.trapWallhackMat);
    mesh.renderOrder = 998;
    mesh.visible = false;
    return mesh;
  }

  public update(
    dt: number,
    elapsed: number,
    localPlayerId?: string | null,
    localHeroId?: HeroId | null,
    cameraPos?: THREE.Vector3,
    localTeam?: TeamId
  ): void {
    if (this.flashLightTimer > 0) {
      this.flashLightTimer -= dt;
      if (this.flashLightTimer <= 0) this.flashLight.intensity = 0;
      else this.flashLight.intensity *= Math.max(0, 1 - dt * 6);
    }

    for (const [id, entry] of this.orbMeshes) {
      if (entry.core.visible) {
        entry.core.rotation.y = elapsed * 2.2 + id;
        entry.core.rotation.x = elapsed * 1.1;
        entry.core.position.y = ENERGY_ORB_PADS[id].y + Math.sin(elapsed * 3.0 + id) * 0.18;
      }
      entry.padRing.rotation.z = elapsed * 0.8;
    }

    for (const [id, entry] of this.pickupMeshes) {
      if (entry.core.visible) {
        entry.core.rotation.y = elapsed * 1.9 + id * 1.3;
        entry.core.position.y = entry.baseY + Math.sin(elapsed * 2.8 + id) * 0.14;
      }
      entry.padRing.rotation.z = -elapsed * 0.7;
    }

    for (const vis of this.visuals.values()) {
      vis.age += dt;

      if (vis.kind === 'barricade') {
        const rise = Math.min(1, vis.age / 0.22);
        vis.group.scale.y = 0.05 + rise * 0.95;
      } else if (vis.kind === 'dome') {
        const expand = Math.min(1, vis.age / 0.32);
        vis.group.scale.setScalar(0.1 + expand * 0.9);
        if (vis.wireShell) vis.wireShell.rotation.y += dt * 0.65;
      } else if (vis.kind === 'smoke') {
        const expand = Math.min(1, vis.age / 0.42);
        vis.group.scale.setScalar(0.15 + expand * 0.85);
        // MING GAY KING One-Way Owner Vision: clear view ONLY when standing inside OWN smoke
        const insideOwn = Boolean(
          localPlayerId &&
            localHeroId === 'spectre' &&
            vis.ownerId === localPlayerId &&
            cameraPos &&
            Math.hypot(
              cameraPos.x - vis.group.position.x,
              cameraPos.y - vis.group.position.y,
              cameraPos.z - vis.group.position.z
            ) <= vis.radius
        );
        if (vis.smokePuffs) {
          if (insideOwn !== Boolean(vis.isOwnTransparent)) {
            vis.isOwnTransparent = insideOwn;
            const targetMat = insideOwn ? this.ownSmokeInsideMat : this.smokeMat;
            for (const puff of vis.smokePuffs) {
              puff.material = targetMat;
            }
            if (vis.ownBorderRing) {
              vis.ownBorderRing.visible = insideOwn;
            }
          }
          for (let idx = 0; idx < vis.smokePuffs.length; idx++) {
            vis.smokePuffs[idx].rotation.y += dt * (idx % 2 === 0 ? 0.45 : -0.35);
          }
        }
      } else if (vis.kind === 'decoy') {
        const stride = Math.sin(vis.age * 13.5);
        if (vis.decoyLeftLeg) vis.decoyLeftLeg.rotation.x = stride * 0.65;
        if (vis.decoyRightLeg) vis.decoyRightLeg.rotation.x = -stride * 0.65;
        vis.group.scale.y = 0.96 + Math.abs(stride) * 0.05;
      } else if (vis.kind === 'sentry') {
        const unpack = Math.min(1, vis.age / 0.25);
        const ocPulse = vis.overclocked ? 1 + Math.sin(elapsed * 26) * 0.04 : 1;
        vis.group.scale.setScalar((0.1 + unpack * 0.9) * ocPulse);
        if (vis.muzzleTimer && vis.muzzleTimer > 0) {
          vis.muzzleTimer -= dt;
          if (vis.muzzleTimer <= 0 && vis.muzzleFlash) vis.muzzleFlash.visible = false;
        }
      } else if (vis.kind === 'mine' && vis.pulseMesh) {
        const s = 0.85 + Math.sin(elapsed * 9) * 0.28;
        vis.pulseMesh.scale.set(s, 1, s);
      } else if (vis.kind === 'portal' && vis.pulseMesh) {
        vis.pulseMesh.rotation.y += dt * 7.5;
        const s = 0.9 + Math.sin(elapsed * 18) * 0.14;
        vis.pulseMesh.scale.set(s, 1, s);
      } else if (vis.kind === 'orbital' && vis.pulseMesh) {
        vis.pulseMesh.rotation.y += dt * 5.0;
        if (vis.wireShell) vis.wireShell.rotation.y -= dt * 3.8;
        const pulse = 0.92 + Math.sin(elapsed * 22) * 0.1;
        vis.pulseMesh.scale.set(pulse, 1, pulse);
      } else if (vis.kind === 'jackbox') {
        const unpack = Math.min(1, vis.age / 0.22);
        vis.group.scale.setScalar(0.15 + unpack * 0.85);
        if (vis.pulseMesh) {
          vis.pulseMesh.position.y = 0.78 + Math.sin(elapsed * 8.5) * 0.09;
          vis.pulseMesh.rotation.y += dt * 4.5;
        }
      } else if (vis.kind === 'gas_cloud') {
        const expand = Math.min(1, vis.age / 0.38);
        vis.group.scale.setScalar(0.18 + expand * 0.82);
        if (vis.smokePuffs) {
          for (let idx = 0; idx < vis.smokePuffs.length; idx++) {
            vis.smokePuffs[idx].rotation.y += dt * (idx % 2 === 0 ? 0.6 : -0.45);
          }
        }
      } else if (
        (vis.kind === 'flash_proj' ||
          vis.kind === 'emp_proj' ||
          vis.kind === 'gas_proj' ||
          vis.kind === 'clown_bomb') &&
        vis.pulseMesh
      ) {
        vis.pulseMesh.rotation.x += dt * 14;
        vis.pulseMesh.rotation.y += dt * 11;
      }

      // Spark Passive: see enemy Mines / Sentries / Sonar Darts through walls within 14m!
      if (vis.trapWallhackMesh) {
        const showTrap = Boolean(
          localHeroId === 'spark' &&
            localPlayerId &&
            vis.ownerId !== localPlayerId &&
            !(localTeam && localTeam !== 'none' && vis.team === localTeam) &&
            cameraPos &&
            Math.hypot(
              cameraPos.x - vis.group.position.x,
              cameraPos.y - vis.group.position.y,
              cameraPos.z - vis.group.position.z
            ) <= 14.2
        );
        vis.trapWallhackMesh.visible = showTrap;
        if (showTrap && cameraPos) {
          vis.trapWallhackMesh.lookAt(cameraPos);
          vis.trapWallhackMesh.scale.setScalar(0.88 + Math.sin(elapsed * 9) * 0.16);
        }
      }
    }

    this.tripwireLaserMat.opacity = 0.76 + Math.sin(elapsed * 22) * 0.18;

    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      if (r.life <= 0) r.mesh.visible = false;
      else {
        const p = 1 - r.life / r.maxLife;
        r.mesh.scale.setScalar(0.35 + p * r.maxRadius);
        r.mat.opacity = (1 - p) * 0.88;
      }
    }

    for (const s of this.spheres) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) s.mesh.visible = false;
      else {
        const p = 1 - s.life / s.maxLife;
        s.mesh.scale.setScalar(0.4 + p * s.maxRadius);
        s.mat.opacity = (1 - p) * s.baseOpacity;
      }
    }

    for (const g of this.ghosts) {
      if (g.life <= 0) continue;
      g.life -= dt;
      if (g.life <= 0) g.mesh.visible = false;
      else g.mat.opacity = (g.life / g.maxLife) * 0.58;
    }
  }

  public clearAll(): void {
    for (const vis of this.visuals.values()) this.scene.remove(vis.group);
    this.visuals.clear();
    for (const b of this.tripwireMeshes) b.visible = false;
    this.localGrappleMesh.visible = false;
    this.localRailLaserMesh.visible = false;
    this.previewGroup.visible = false;
    this.flashLight.intensity = 0;
  }
}
