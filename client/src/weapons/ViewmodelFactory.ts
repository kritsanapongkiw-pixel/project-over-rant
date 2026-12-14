import * as THREE from 'three';
import { HEROES, HeroId } from '../../../shared/heroes';
import { WeaponId } from '../../../shared/weapons';

export interface GunViewmodelRig {
  root: THREE.Group;
  magMesh?: THREE.Object3D;
  movingPart?: THREE.Object3D; // Shotgun pump, AWP bolt, or Pistol slide
  leftHand: THREE.Group;
  rightHand: THREE.Group;
  shellMesh?: THREE.Object3D; // Visible red shotgun shell in left hand during M870 reload!
  baseLeftHandPos: THREE.Vector3;
  baseLeftHandRot: THREE.Euler;
  baseRightHandPos: THREE.Vector3;
  baseRightHandRot: THREE.Euler;
  muzzleAnchor: THREE.Object3D;
  ejectAnchor: THREE.Object3D;
  muzzleFlash: THREE.Group;
  hipPos: THREE.Vector3;
  adsPos: THREE.Vector3;
  baseMagY: number;
  baseMagZ: number;
  basePartZ: number;
}

export interface ArsenalViewmodels {
  container: THREE.Group;
  guns: Record<'m4a1' | 'mp5k' | 'm870' | 'awp' | 'p250' | 'railgun', GunViewmodelRig>;
  knife: THREE.Group;
  skillHand: THREE.Group;
  skillOrbMat: THREE.MeshBasicMaterial;
  heroArmorMat: THREE.MeshStandardMaterial;
  heroAccentMat: THREE.MeshBasicMaterial;
  sharedMats: THREE.MeshStandardMaterial[];
  muzzleLight: THREE.PointLight;
  setHeroPalette: (heroId: HeroId) => void;
}

/**
 * Restrained, crisp tactical muzzle flash (soft warm amber glow without blinding the screen).
 */
function createMuzzleFlashGroup(colorHex = 0xffc857): THREE.Group {
  const g = new THREE.Group();
  const flashMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.56,
    depthWrite: false
  });
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xfff3c4,
    transparent: true,
    opacity: 0.64,
    depthWrite: false
  });
  const finA = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.022, 0.022), flashMat);
  const finB = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.14, 0.022), flashMat);
  const finC = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.13, 5), flashMat);
  finC.rotation.x = -Math.PI / 2;
  finC.position.z = -0.055;
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.028, 0), coreMat);
  g.add(finA, finB, finC, core);
  g.visible = false;
  return g;
}

function addPicatinnyRail(
  parent: THREE.Object3D,
  mat: THREE.Material,
  y: number,
  zStart: number,
  zEnd: number,
  teethCount: number,
  width = 0.03
): void {
  const len = Math.abs(zEnd - zStart);
  const zMid = (zStart + zEnd) * 0.5;
  parent.add(new THREE.Mesh(new THREE.BoxGeometry(width, 0.009, len), mat).translateY(y).translateZ(zMid));
  const step = len / Math.max(1, teethCount);
  for (let i = 0; i < teethCount; i++) {
    const z = zStart - (i + 0.5) * step;
    parent.add(
      new THREE.Mesh(new THREE.BoxGeometry(width + 0.005, 0.006, step * 0.52), mat)
        .translateY(y + 0.006)
        .translateZ(z)
    );
  }
}

/**
 * Builds a sleek 1st-person tactical gloved hand + angled armored forearm sleeve
 * tinted automatically with the active Hero's color & glowing wrist strip!
 */
function createArmGroup(
  side: 'left' | 'right',
  gloveMat: THREE.MeshStandardMaterial,
  sleeveMat: THREE.MeshStandardMaterial,
  heroArmorMat: THREE.MeshStandardMaterial,
  heroAccentMat: THREE.MeshBasicMaterial
): THREE.Group {
  const g = new THREE.Group();
  const sx = side === 'left' ? -1 : 1;

  // Rounded gloved palm & thumb wrap
  const palm = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.036, 5, 10), gloveMat);
  palm.rotation.x = Math.PI / 2;
  palm.scale.set(1.06, 1.0, 0.92);
  g.add(palm);

  // Armored knuckle guard
  const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.018, 0.036), heroArmorMat);
  knuckle.position.set(sx * 0.004, 0.027, -0.018);
  g.add(knuckle);

  // Tactical sleeve & forearm extending naturally back toward shoulder
  const forearm = new THREE.Group();
  forearm.position.set(sx * 0.045, -0.032, 0.14);
  forearm.rotation.set(-0.24, sx * -0.32, sx * 0.12);

  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.049, 0.34, 10), sleeveMat);
  sleeve.rotation.x = Math.PI / 2;
  sleeve.position.z = 0.05;
  forearm.add(sleeve);

  // Hero-colored armored vambrace cuff + subtle glowing conduit strip!
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.13, 10), heroArmorMat);
  cuff.rotation.x = Math.PI / 2;
  cuff.position.z = -0.01;
  forearm.add(cuff);

  const strip = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.115), heroAccentMat);
  strip.position.set(sx * 0.048, 0.018, -0.01);
  forearm.add(strip);

  g.add(forearm);
  return g;
}

/**
 * High-detail procedural 1st-person arsenal viewmodels for all 4 Primary weapons,
 * P250 Sidearm, Tactical Knife, Pulse Railgun, and Hero-Matched Tactical Arms.
 */
export function createArsenalViewmodels(): ArsenalViewmodels {
  const container = new THREE.Group();
  // Compact 0.5x perspective-invariant scale keeps gun inside player capsule to prevent wall clipping
  container.scale.setScalar(0.5);

  const gunDark = new THREE.MeshStandardMaterial({ color: 0x181e27, roughness: 0.44, metalness: 0.68 });
  const gunBody = new THREE.MeshStandardMaterial({ color: 0x2c3543, roughness: 0.46, metalness: 0.62 });
  const gunSteel = new THREE.MeshStandardMaterial({ color: 0x627082, roughness: 0.32, metalness: 0.84 });
  const gunChrome = new THREE.MeshStandardMaterial({ color: 0x9aa6b5, roughness: 0.22, metalness: 0.92 });
  const gunPolymer = new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.78, metalness: 0.16 });
  const gunTan = new THREE.MeshStandardMaterial({ color: 0x8b7659, roughness: 0.62, metalness: 0.18 });
  const awpOlive = new THREE.MeshStandardMaterial({ color: 0x455b3e, roughness: 0.58, metalness: 0.2 });
  const shotWood = new THREE.MeshStandardMaterial({ color: 0x6e4322, roughness: 0.68, metalness: 0.08 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x161d26, roughness: 0.86, metalness: 0.08 });
  const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x222a36, roughness: 0.82, metalness: 0.12 });
  const heroArmorMat = new THREE.MeshStandardMaterial({
    color: HEROES.vanguard.colorNum,
    roughness: 0.44,
    metalness: 0.38
  });
  const heroAccentMat = new THREE.MeshBasicMaterial({ color: HEROES.vanguard.visorNum });
  const redDotMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
  const greenDotMat = new THREE.MeshBasicMaterial({ color: 0x4ade80 });
  const lensGlassMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.08,
    metalness: 0.2,
    transparent: true,
    opacity: 0.24
  });
  const shellRedMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.42, metalness: 0.25 });
  const shellBrassMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.28, metalness: 0.88 });
  const copperCoilMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.3, metalness: 0.88 });

  const muzzleLight = new THREE.PointLight(0xffcb66, 0, 4.2);
  muzzleLight.position.set(0, 0.04, -0.72);
  container.add(muzzleLight);

  // =========================================================================
  // 1. M4A1 TACTICAL CARBINE (M-LOK Handguard, Picatinny Rail, EOTech Holo, PEQ Laser)
  // =========================================================================
  const m4Root = new THREE.Group();
  // Upper & lower receiver split + bevelled dust cover & forward assist
  m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.052, 0.32), gunBody).translateY(0.018).translateZ(-0.02));
  m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.044, 0.25), gunDark).translateY(-0.022).translateZ(-0.03));
  m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.022, 0.095), gunSteel).translateX(0.034).translateY(0.018).translateZ(-0.04));
  // Charging handle + forward assist button
  m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.012, 0.022), gunSteel).translateY(0.044).translateZ(0.145));
  const m4Assist = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.026, 8), gunSteel);
  m4Assist.rotation.z = -Math.PI / 2;
  m4Assist.position.set(0.038, 0.018, 0.065);
  m4Root.add(m4Assist);

  // Ventilated M-LOK handguard with octagonal profile + vent slots
  const m4Handguard = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.038, 0.3, 8), gunDark);
  m4Handguard.rotation.x = Math.PI / 2;
  m4Handguard.rotation.z = Math.PI / 8;
  m4Handguard.position.set(0, 0.012, -0.33);
  m4Root.add(m4Handguard);
  for (let i = 0; i < 4; i++) {
    const z = -0.22 - i * 0.062;
    m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.012, 0.034), gunSteel).translateY(0.012).translateZ(z));
  }
  // Full top Picatinny rail
  addPicatinnyRail(m4Root, gunSteel, 0.047, 0.11, -0.46, 14, 0.028);

  // Compact tactical PEQ-15 laser module on right rail
  m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.024, 0.088), gunTan).translateX(0.036).translateY(0.022).translateZ(-0.37));
  m4Root.add(new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.012, 8), greenDotMat).rotateX(Math.PI / 2).translateX(0.04).translateY(0.024).translateZ(-0.415));

  // Angled foregrip under handguard
  const m4Foregrip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.036, 0.11), gunPolymer);
  m4Foregrip.position.set(0, -0.034, -0.31);
  m4Foregrip.rotation.x = 0.18;
  m4Root.add(m4Foregrip);

  // Free-float barrel + gas block + birdcage flash hider
  const m4Barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.25, 10), gunSteel);
  m4Barrel.rotation.x = Math.PI / 2;
  m4Barrel.position.set(0, 0.012, -0.57);
  m4Root.add(m4Barrel);
  const m4FlashHider = new THREE.Mesh(new THREE.CylinderGeometry(0.0155, 0.014, 0.062, 8), gunDark);
  m4FlashHider.rotation.x = Math.PI / 2;
  m4FlashHider.position.set(0, 0.012, -0.7);
  m4Root.add(m4FlashHider);

  // Buffer tube + collapsible tactical buttstock + pistol grip + trigger guard
  const m4Tube = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.22, 10), gunSteel);
  m4Tube.rotation.x = Math.PI / 2;
  m4Tube.position.set(0, 0.014, 0.23);
  m4Root.add(m4Tube);
  m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.115, 0.16), gunPolymer).translateY(-0.014).translateZ(0.3));
  m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.118, 0.022), gunDark).translateY(-0.014).translateZ(0.382));
  const m4Grip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.115, 0.052), gunPolymer);
  m4Grip.position.set(0, -0.088, 0.068);
  m4Grip.rotation.x = 0.28;
  m4Root.add(m4Grip);
  m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.008, 0.065), gunDark).translateY(-0.058).translateZ(-0.005));

  // Ribbed curved PMAG magazine (animated on reload!)
  const m4Mag = new THREE.Group();
  m4Mag.position.set(0, -0.11, -0.095);
  m4Mag.rotation.x = -0.18;
  m4Mag.add(new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.155, 0.068), gunPolymer));
  m4Mag.add(new THREE.Mesh(new THREE.BoxGeometry(0.043, 0.018, 0.074), gunDark).translateY(-0.078));
  for (let r = -2; r <= 2; r++) {
    m4Mag.add(new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.01, 0.056), gunBody).translateY(r * 0.024));
  }
  m4Root.add(m4Mag);

  // Detailed EOTech-style Holographic Optic centered at y = +0.098
  m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.024, 0.105), gunDark).translateY(0.064).translateZ(-0.02));
  m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.056, 0.074), gunBody).translateX(-0.023).translateY(0.098).translateZ(-0.02));
  m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.056, 0.074), gunBody).translateX(0.023).translateY(0.098).translateZ(-0.02));
  m4Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.009, 0.076), gunDark).translateY(0.126).translateZ(-0.02));
  m4Root.add(new THREE.Mesh(new THREE.PlaneGeometry(0.038, 0.046), lensGlassMat).translateY(0.098).translateZ(-0.025));
  m4Root.add(new THREE.Mesh(new THREE.SphereGeometry(0.0022, 6, 6), redDotMat).translateY(0.098).translateZ(-0.026));

  const m4Left = createArmGroup('left', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  m4Left.position.set(-0.022, -0.055, -0.3);
  m4Left.rotation.set(0.06, 0.12, 0.14);
  m4Root.add(m4Left);

  const m4Right = createArmGroup('right', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  m4Right.position.set(0.024, -0.088, 0.065);
  m4Right.rotation.set(0.16, -0.06, -0.05);
  m4Root.add(m4Right);

  const m4Muzzle = new THREE.Object3D();
  m4Muzzle.position.set(0, 0.012, -0.74);
  m4Root.add(m4Muzzle);
  const m4Eject = new THREE.Object3D();
  m4Eject.position.set(0.045, 0.025, -0.04);
  m4Root.add(m4Eject);
  const m4Flash = createMuzzleFlashGroup();
  m4Flash.position.copy(m4Muzzle.position);
  m4Root.add(m4Flash);
  container.add(m4Root);

  // =========================================================================
  // 2. MP5-K TACTICAL SUBMACHINE GUN (Fluted Suppressor, Cocking Tube, Micro Reflex)
  // =========================================================================
  const mp5Root = new THREE.Group();
  // Stamped receiver + rounded upper spine
  mp5Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.078, 0.34), gunDark).translateY(-0.004).translateZ(-0.05));
  const mp5Upper = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.34, 10), gunBody);
  mp5Upper.rotation.x = Math.PI / 2;
  mp5Upper.position.set(0, 0.032, -0.05);
  mp5Root.add(mp5Upper);
  // Iconic MP5 cocking tube + angled left charging handle
  const mp5Tube = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.24, 10), gunSteel);
  mp5Tube.rotation.x = Math.PI / 2;
  mp5Tube.position.set(0, 0.034, -0.24);
  mp5Root.add(mp5Tube);
  const mp5Handle = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.042, 8), gunPolymer);
  mp5Handle.rotation.z = Math.PI / 2.4;
  mp5Handle.position.set(-0.032, 0.04, -0.28);
  mp5Root.add(mp5Handle);

  // Ribbed tactical suppressor with cooling grooves
  const mp5Supp = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.2, 12), gunDark);
  mp5Supp.rotation.x = Math.PI / 2;
  mp5Supp.position.set(0, 0.008, -0.42);
  mp5Root.add(mp5Supp);
  for (let i = 0; i < 3; i++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0225, 0.0025, 6, 12), gunSteel);
    ring.position.set(0, 0.008, -0.35 - i * 0.06);
    mp5Root.add(ring);
  }
  // Vertical stubby foregrip + pistol grip + folding stock endcap
  const mp5Vfg = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.1, 8), gunPolymer);
  mp5Vfg.position.set(0, -0.075, -0.24);
  mp5Root.add(mp5Vfg);
  const mp5Grip = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.11, 0.048), gunPolymer);
  mp5Grip.position.set(0, -0.082, 0.055);
  mp5Grip.rotation.x = 0.22;
  mp5Root.add(mp5Grip);
  mp5Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.088, 0.05), gunBody).translateY(-0.004).translateZ(0.14));

  // Curved steel SMG magazine
  const mp5Mag = new THREE.Group();
  mp5Mag.position.set(0, -0.12, -0.13);
  mp5Mag.rotation.x = -0.24;
  mp5Mag.add(new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.19, 0.044), gunSteel));
  mp5Mag.add(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.016, 0.048), gunDark).translateY(-0.095));
  mp5Root.add(mp5Mag);

  // Claw mount + micro reflex ring optic
  addPicatinnyRail(mp5Root, gunSteel, 0.058, 0.03, -0.11, 6, 0.026);
  mp5Root.add(new THREE.Mesh(new THREE.TorusGeometry(0.023, 0.0045, 8, 16), gunDark).translateY(0.088).translateZ(-0.04));
  mp5Root.add(new THREE.Mesh(new THREE.CircleGeometry(0.02, 14), lensGlassMat).translateY(0.088).translateZ(-0.04));
  mp5Root.add(new THREE.Mesh(new THREE.SphereGeometry(0.0022, 6, 6), greenDotMat).translateY(0.088).translateZ(-0.042));

  const mp5Left = createArmGroup('left', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  mp5Left.position.set(-0.018, -0.085, -0.24);
  mp5Left.rotation.set(0.08, 0.15, 0.15);
  mp5Root.add(mp5Left);

  const mp5Right = createArmGroup('right', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  mp5Right.position.set(0.022, -0.085, 0.06);
  mp5Right.rotation.set(0.14, -0.06, -0.05);
  mp5Root.add(mp5Right);

  const mp5Muzzle = new THREE.Object3D();
  mp5Muzzle.position.set(0, 0.008, -0.54);
  mp5Root.add(mp5Muzzle);
  const mp5Eject = new THREE.Object3D();
  mp5Eject.position.set(0.042, 0.022, -0.06);
  mp5Root.add(mp5Eject);
  const mp5Flash = createMuzzleFlashGroup();
  mp5Flash.position.copy(mp5Muzzle.position);
  mp5Flash.scale.setScalar(0.55);
  mp5Root.add(mp5Flash);
  mp5Root.visible = false;
  container.add(mp5Root);

  // =========================================================================
  // 3. M870 TACTICAL PUMP SHOTGUN (Heatshield, Ribbed Wood Pump, Side Saddle Shells)
  // =========================================================================
  const m870Root = new THREE.Group();
  // Machined steel receiver + ejection port + side saddle with 4 red shells
  m870Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.09, 0.31), gunDark).translateZ(-0.01));
  m870Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.032, 0.09), gunChrome).translateX(0.034).translateY(0.012).translateZ(-0.03));
  for (let i = 0; i < 4; i++) {
    const s = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.048, 8), shellRedMat);
    s.position.set(-0.039, 0.005, 0.05 - i * 0.024);
    m870Root.add(s);
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.012, 8), shellBrassMat);
    b.position.set(-0.039, -0.02, 0.05 - i * 0.024);
    m870Root.add(b);
  }

  // Heavy 12-gauge barrel + perforated heatshield + underbarrel mag tube + barrel clamp
  const sgBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0185, 0.0205, 0.58, 12), gunSteel);
  sgBarrel.rotation.x = Math.PI / 2;
  sgBarrel.position.set(0, 0.024, -0.43);
  m870Root.add(sgBarrel);
  const sgHeatshield = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.36, 10, 1, true, -Math.PI * 0.65, Math.PI * 1.3), gunDark);
  sgHeatshield.rotation.x = Math.PI / 2;
  sgHeatshield.position.set(0, 0.025, -0.35);
  m870Root.add(sgHeatshield);

  const sgTube = new THREE.Mesh(new THREE.CylinderGeometry(0.0165, 0.0165, 0.5, 10), gunDark);
  sgTube.rotation.x = Math.PI / 2;
  sgTube.position.set(0, -0.015, -0.39);
  m870Root.add(sgTube);
  m870Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.068, 0.022), gunSteel).translateY(0.004).translateZ(-0.59));

  // Classic walnut stock + rubber recoil pad
  m870Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.105, 0.27), shotWood).translateY(-0.032).translateZ(0.26));
  m870Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.11, 0.024), gunPolymer).translateY(-0.032).translateZ(0.4));

  // Ribbed cylindrical pump forend (slides on cycle!)
  const sgPump = new THREE.Group();
  sgPump.position.set(0, -0.018, -0.34);
  const pumpCore = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.22, 12), shotWood);
  pumpCore.rotation.x = Math.PI / 2;
  sgPump.add(pumpCore);
  for (let r = -3; r <= 3; r++) {
    const groove = new THREE.Mesh(new THREE.TorusGeometry(0.0315, 0.003, 6, 12), gunDark);
    groove.position.z = r * 0.026;
    sgPump.add(groove);
  }
  m870Root.add(sgPump);

  const m870Left = createArmGroup('left', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  m870Left.position.set(-0.018, -0.06, -0.34);
  m870Left.rotation.set(0.05, 0.14, 0.14);
  // Visible red buckshot shell held in fingers during shell-by-shell reload!
  const sgShell = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.055, 8), shellRedMat);
  hull.rotation.x = Math.PI / 2;
  const brass = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.0135, 0.018, 8), shellBrassMat);
  brass.rotation.x = Math.PI / 2;
  brass.position.z = 0.032;
  sgShell.add(hull, brass);
  sgShell.position.set(0.02, 0.042, -0.02);
  sgShell.visible = false;
  m870Left.add(sgShell);
  m870Root.add(m870Left);

  const m870Right = createArmGroup('right', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  m870Right.position.set(0.024, -0.088, 0.1);
  m870Right.rotation.set(0.16, -0.06, -0.05);
  m870Root.add(m870Right);

  // Ghost-ring rear sight + fiber-optic front bead
  m870Root.add(new THREE.Mesh(new THREE.TorusGeometry(0.015, 0.0035, 8, 14), gunSteel).translateY(0.066).translateZ(-0.04));
  m870Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.024, 0.022), gunDark).translateY(0.046).translateZ(-0.68));
  m870Root.add(new THREE.Mesh(new THREE.SphereGeometry(0.005, 8, 8), redDotMat).translateY(0.058).translateZ(-0.68));

  const m870Muzzle = new THREE.Object3D();
  m870Muzzle.position.set(0, 0.024, -0.74);
  m870Root.add(m870Muzzle);
  const m870Eject = new THREE.Object3D();
  m870Eject.position.set(0.048, 0.018, -0.04);
  m870Root.add(m870Eject);
  const m870Flash = createMuzzleFlashGroup();
  m870Flash.position.copy(m870Muzzle.position);
  m870Flash.scale.setScalar(1.1);
  m870Root.add(m870Flash);
  m870Root.visible = false;
  container.add(m870Root);

  // =========================================================================
  // 4. AWP .338 BOLT-ACTION SNIPER RIFLE (Thumbhole Chassis, Bipod, Precision 4x Scope)
  // =========================================================================
  const awpRoot = new THREE.Group();
  // Olive-drab thumbhole chassis + cheek rest + buttpad
  awpRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.088, 0.5), awpOlive).translateY(-0.01).translateZ(-0.08));
  awpRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.036, 0.34), gunDark).translateY(0.032).translateZ(-0.02));
  awpRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.046, 0.25), awpOlive).translateY(0.006).translateZ(0.28));
  awpRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.038, 0.23), awpOlive).translateY(-0.062).translateZ(0.27));
  awpRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.118, 0.032), gunPolymer).translateY(-0.025).translateZ(0.4));
  // Adjustable cheek riser
  awpRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.028, 0.12), gunPolymer).translateY(0.038).translateZ(0.27));

  // Heavy fluted free-float barrel + multi-port muzzle brake
  const awpBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.64, 12), gunDark);
  awpBarrel.rotation.x = Math.PI / 2;
  awpBarrel.position.set(0, 0.024, -0.58);
  awpRoot.add(awpBarrel);
  awpRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.034, 0.095), gunSteel).translateY(0.024).translateZ(-0.91));
  awpRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.016, 0.02), gunDark).translateY(0.024).translateZ(-0.89));
  awpRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.016, 0.02), gunDark).translateY(0.024).translateZ(-0.93));

  // Folded bipod legs under forend
  for (const sx of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.22, 8), gunSteel);
    leg.rotation.x = Math.PI / 2;
    leg.position.set(sx * 0.036, -0.048, -0.44);
    awpRoot.add(leg);
  }

  // Box magazine
  const awpMag = new THREE.Group();
  awpMag.position.set(0, -0.095, -0.08);
  awpMag.add(new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.105, 0.092), gunDark));
  awpMag.add(new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.014, 0.096), gunSteel).translateY(-0.052));
  awpRoot.add(awpMag);

  // Precision 4x Scope with twin mount rings, elevation/windage turrets & glass lenses
  addPicatinnyRail(awpRoot, gunSteel, 0.053, 0.06, -0.24, 10, 0.028);
  for (const rz of [-0.04, -0.18]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.007, 8, 14), gunSteel);
    ring.position.set(0, 0.102, rz);
    awpRoot.add(ring);
    awpRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.032, 0.024), gunSteel).translateY(0.072).translateZ(rz));
  }
  const scopeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.34, 14), gunDark);
  scopeTube.rotation.x = Math.PI / 2;
  scopeTube.position.set(0, 0.102, -0.12);
  awpRoot.add(scopeTube);
  const scopeBell = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.023, 0.1, 14), gunDark);
  scopeBell.rotation.x = Math.PI / 2;
  scopeBell.position.set(0, 0.102, -0.32);
  awpRoot.add(scopeBell);
  const scopeEye = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.022, 0.07, 14), gunBody);
  scopeEye.rotation.x = Math.PI / 2;
  scopeEye.position.set(0, 0.102, 0.065);
  awpRoot.add(scopeEye);
  // Turrets
  awpRoot.add(new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.024, 10), gunSteel).translateY(0.128).translateZ(-0.11));
  awpRoot.add(new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.022, 10), gunSteel).rotateZ(Math.PI / 2).translateX(0.026).translateY(0.102).translateZ(-0.11));
  awpRoot.add(new THREE.Mesh(new THREE.CircleGeometry(0.028, 14), lensGlassMat).translateY(0.102).translateZ(-0.371));

  // Articulated Bolt Handle
  const awpBolt = new THREE.Group();
  awpBolt.position.set(0.044, 0.028, 0.05);
  awpBolt.add(new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.048, 8), gunChrome).rotateZ(Math.PI / 2));
  awpBolt.add(new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 10), gunDark).translateX(0.028));
  awpRoot.add(awpBolt);

  const awpLeft = createArmGroup('left', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  awpLeft.position.set(-0.02, -0.056, -0.28);
  awpLeft.rotation.set(0.06, 0.12, 0.14);
  awpRoot.add(awpLeft);

  const awpRight = createArmGroup('right', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  awpRight.position.set(0.025, -0.088, 0.09);
  awpRight.rotation.set(0.16, -0.06, -0.05);
  awpRoot.add(awpRight);

  const awpMuzzle = new THREE.Object3D();
  awpMuzzle.position.set(0, 0.024, -0.97);
  awpRoot.add(awpMuzzle);
  const awpEject = new THREE.Object3D();
  awpEject.position.set(0.048, 0.03, -0.02);
  awpRoot.add(awpEject);
  const awpFlash = createMuzzleFlashGroup();
  awpFlash.position.copy(awpMuzzle.position);
  awpFlash.scale.setScalar(1.05);
  awpRoot.add(awpFlash);
  awpRoot.visible = false;
  container.add(awpRoot);

  // =========================================================================
  // 5. P250 TACTICAL SIDEARM PISTOL (Serrated Slide, Under-Rail Light, Tritium Sights)
  // =========================================================================
  const p250Root = new THREE.Group();
  p250Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.038, 0.22), gunPolymer).translateY(0.002).translateZ(-0.08));
  // Under-barrel tactical light
  p250Root.add(new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.065, 10), gunDark).rotateX(Math.PI / 2).translateY(-0.022).translateZ(-0.145));
  // Trigger guard
  p250Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.007, 0.055), gunPolymer).translateY(-0.036).translateZ(-0.058));
  p250Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.028, 0.008), gunPolymer).translateY(-0.022).translateZ(-0.086));

  // Two-tone machined slide with rear serrations & ejection port
  const p250Slide = new THREE.Group();
  p250Slide.position.set(0, 0.036, -0.085);
  p250Slide.add(new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.042, 0.23), gunSteel));
  p250Slide.add(new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.02, 0.055), gunDark).translateY(0.012).translateZ(-0.015));
  for (let s = 0; s < 4; s++) {
    p250Slide.add(new THREE.Mesh(new THREE.BoxGeometry(0.0465, 0.028, 0.005), gunDark).translateZ(0.055 + s * 0.014));
  }
  p250Root.add(p250Slide);

  const p250Grip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.13, 0.066), gunPolymer);
  p250Grip.position.set(0, -0.062, 0.01);
  p250Grip.rotation.x = 0.24;
  p250Root.add(p250Grip);
  const p250Mag = new THREE.Group();
  p250Mag.position.set(0, -0.068, 0.014);
  p250Mag.rotation.x = 0.24;
  p250Mag.add(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 0.048), gunBody));
  p250Mag.add(new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.014, 0.058), gunDark).translateY(-0.062));
  p250Root.add(p250Mag);

  // 3-dot tritium sights
  p250Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.011, 0.008), greenDotMat).translateY(0.063).translateZ(-0.19));
  p250Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.01, 0.008), greenDotMat).translateX(-0.013).translateY(0.062).translateZ(0.018));
  p250Root.add(new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.01, 0.008), greenDotMat).translateX(0.013).translateY(0.062).translateZ(0.018));

  const p250Left = createArmGroup('left', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  p250Left.position.set(-0.024, -0.066, 0.018);
  p250Left.rotation.set(0.1, 0.28, 0.12);
  p250Root.add(p250Left);

  const p250Right = createArmGroup('right', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  p250Right.position.set(0.016, -0.068, 0.03);
  p250Right.rotation.set(0.12, -0.14, -0.06);
  p250Root.add(p250Right);

  const p250Muzzle = new THREE.Object3D();
  p250Muzzle.position.set(0, 0.036, -0.23);
  p250Root.add(p250Muzzle);
  const p250Eject = new THREE.Object3D();
  p250Eject.position.set(0.032, 0.042, -0.08);
  p250Root.add(p250Eject);
  const p250Flash = createMuzzleFlashGroup();
  p250Flash.position.copy(p250Muzzle.position);
  p250Flash.scale.setScalar(0.5);
  p250Root.add(p250Flash);
  p250Root.visible = false;
  container.add(p250Root);

  // =========================================================================
  // 6. TACTICAL TANTO COMBAT KNIFE (+ Articulated Hero Forearm)
  // =========================================================================
  const knife = new THREE.Group();
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.2, metalness: 0.94 });
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.13, 10), gunPolymer);
  grip.rotation.x = Math.PI / 2;
  grip.position.z = 0.06;
  knife.add(grip);
  knife.add(new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.004, 6, 12), gunSteel).translateZ(0.132));
  knife.add(new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.072, 0.016), gunSteel).translateY(0.004).translateZ(-0.008));
  knife.add(new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.038, 0.22), bladeMat).translateY(0.005).translateZ(-0.125));
  knife.add(new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.16), gunDark).translateY(0.01).translateZ(-0.11));
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.021, 0.078, 4), bladeMat);
  tip.rotation.x = -Math.PI / 2;
  tip.scale.set(0.24, 1, 1);
  tip.position.set(0, 0.005, -0.272);
  knife.add(tip);
  const knifeArm = createArmGroup('right', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  knifeArm.position.set(0.012, -0.02, 0.075);
  knifeArm.rotation.set(0.08, -0.1, -0.06);
  knife.add(knifeArm);
  knife.visible = false;
  container.add(knife);

  // =========================================================================
  // 7. PULSE RAILGUN OVERCHARGE (Twin Magnetic Rails, Copper Induction Coils, Energy Cells)
  // =========================================================================
  const railRoot = new THREE.Group();
  const railWhite = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.34, metalness: 0.52 });
  const railCyan = new THREE.MeshBasicMaterial({ color: 0x22d3ee });

  railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.1, 0.44), railWhite).translateZ(-0.04));
  railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.12, 0.24), gunDark).translateY(-0.015).translateZ(0.26));
  // Twin accelerator rails + glowing plasma core + copper induction coils
  railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.024, 0.66), railWhite).translateY(0.034).translateZ(-0.56));
  railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.024, 0.66), railWhite).translateY(-0.026).translateZ(-0.56));
  railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.018, 0.68), railCyan).translateY(0.004).translateZ(-0.56));
  for (let c = 0; c < 5; c++) {
    const z = -0.32 - c * 0.12;
    railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.012, 0.024), copperCoilMat).translateY(0.004).translateZ(z));
  }
  // Side capacitor cells
  for (const sx of [-1, 1]) {
    railRoot.add(new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.18, 10), railCyan).rotateX(Math.PI / 2).translateX(sx * 0.046).translateY(0.005).translateZ(-0.06));
  }
  // Open-window holographic railgun optic (clear sightline when ADS — zero solid center block!)
  railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.012, 0.16), gunDark).translateY(0.056).translateZ(-0.06));
  railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.056, 0.022), gunDark).translateX(-0.027).translateY(0.088).translateZ(-0.09));
  railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.056, 0.022), gunDark).translateX(0.027).translateY(0.088).translateZ(-0.09));
  railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.006, 0.024), gunDark).translateY(0.116).translateZ(-0.09));
  railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.003, 0.012), railCyan).translateY(0.112).translateZ(-0.09));
  railRoot.add(new THREE.Mesh(new THREE.PlaneGeometry(0.048, 0.048), lensGlassMat).translateY(0.09).translateZ(-0.092));
  railRoot.add(new THREE.Mesh(new THREE.SphereGeometry(0.0022, 6, 6), railCyan).translateY(0.09).translateZ(-0.094));
  railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.0018, 0.0018), railCyan).translateX(-0.013).translateY(0.09).translateZ(-0.094));
  railRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.0018, 0.0018), railCyan).translateX(0.013).translateY(0.09).translateZ(-0.094));

  const railLeft = createArmGroup('left', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  railLeft.position.set(-0.02, -0.058, -0.3);
  railLeft.rotation.set(0.06, 0.12, 0.14);
  railRoot.add(railLeft);

  const railRight = createArmGroup('right', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  railRight.position.set(0.024, -0.09, 0.07);
  railRight.rotation.set(0.16, -0.06, -0.05);
  railRoot.add(railRight);

  const railMuzzle = new THREE.Object3D();
  railMuzzle.position.set(0, 0.004, -0.92);
  railRoot.add(railMuzzle);
  const railEject = new THREE.Object3D();
  railEject.position.set(0.05, 0.02, -0.04);
  railRoot.add(railEject);
  const railFlash = createMuzzleFlashGroup(0x38bdf8);
  railFlash.position.copy(railMuzzle.position);
  railFlash.scale.setScalar(1.0);
  railRoot.add(railFlash);
  railRoot.visible = false;
  container.add(railRoot);

  // =========================================================================
  // 8. DEDICATED LEFT-HAND SKILL CASTING GAUNTLET (Matches Active Hero!)
  // =========================================================================
  const skillHand = createArmGroup('left', gloveMat, sleeveMat, heroArmorMat, heroAccentMat);
  const skillOrbMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.92 });
  const skillOrb = new THREE.Mesh(new THREE.OctahedronGeometry(0.065, 0), skillOrbMat);
  skillOrb.position.set(0, 0.042, -0.09);
  skillHand.add(skillOrb);
  skillHand.visible = false;
  container.add(skillHand);

  const sharedMats = [
    gunDark,
    gunBody,
    gunSteel,
    gunChrome,
    gunPolymer,
    gunTan,
    awpOlive,
    shotWood,
    gloveMat,
    sleeveMat,
    heroArmorMat,
    railWhite,
    copperCoilMat
  ];

  const setHeroPalette = (heroId: HeroId): void => {
    const h = HEROES[heroId];
    heroArmorMat.color.setHex(h.colorNum);
    heroAccentMat.color.setHex(h.visorNum);
  };

  return {
    container,
    guns: {
      m4a1: {
        root: m4Root,
        magMesh: m4Mag,
        leftHand: m4Left,
        rightHand: m4Right,
        baseLeftHandPos: m4Left.position.clone(),
        baseLeftHandRot: m4Left.rotation.clone(),
        baseRightHandPos: m4Right.position.clone(),
        baseRightHandRot: m4Right.rotation.clone(),
        muzzleAnchor: m4Muzzle,
        ejectAnchor: m4Eject,
        muzzleFlash: m4Flash,
        hipPos: new THREE.Vector3(0.23, -0.21, -0.34),
        adsPos: new THREE.Vector3(0, -0.098, -0.24),
        baseMagY: -0.11,
        baseMagZ: -0.095,
        basePartZ: 0
      },
      mp5k: {
        root: mp5Root,
        magMesh: mp5Mag,
        leftHand: mp5Left,
        rightHand: mp5Right,
        baseLeftHandPos: mp5Left.position.clone(),
        baseLeftHandRot: mp5Left.rotation.clone(),
        baseRightHandPos: mp5Right.position.clone(),
        baseRightHandRot: mp5Right.rotation.clone(),
        muzzleAnchor: mp5Muzzle,
        ejectAnchor: mp5Eject,
        muzzleFlash: mp5Flash,
        hipPos: new THREE.Vector3(0.21, -0.2, -0.32),
        adsPos: new THREE.Vector3(0, -0.088, -0.22),
        baseMagY: -0.12,
        baseMagZ: -0.13,
        basePartZ: 0
      },
      m870: {
        root: m870Root,
        movingPart: sgPump,
        leftHand: m870Left,
        rightHand: m870Right,
        shellMesh: sgShell,
        baseLeftHandPos: m870Left.position.clone(),
        baseLeftHandRot: m870Left.rotation.clone(),
        baseRightHandPos: m870Right.position.clone(),
        baseRightHandRot: m870Right.rotation.clone(),
        muzzleAnchor: m870Muzzle,
        ejectAnchor: m870Eject,
        muzzleFlash: m870Flash,
        hipPos: new THREE.Vector3(0.24, -0.22, -0.34),
        adsPos: new THREE.Vector3(0, -0.066, -0.24),
        baseMagY: 0,
        baseMagZ: -0.06,
        basePartZ: -0.34
      },
      awp: {
        root: awpRoot,
        magMesh: awpMag,
        movingPart: awpBolt,
        leftHand: awpLeft,
        rightHand: awpRight,
        baseLeftHandPos: awpLeft.position.clone(),
        baseLeftHandRot: awpLeft.rotation.clone(),
        baseRightHandPos: awpRight.position.clone(),
        baseRightHandRot: awpRight.rotation.clone(),
        muzzleAnchor: awpMuzzle,
        ejectAnchor: awpEject,
        muzzleFlash: awpFlash,
        hipPos: new THREE.Vector3(0.25, -0.22, -0.36),
        adsPos: new THREE.Vector3(0, -0.102, -0.18),
        baseMagY: -0.095,
        baseMagZ: -0.08,
        basePartZ: 0.05
      },
      p250: {
        root: p250Root,
        magMesh: p250Mag,
        movingPart: p250Slide,
        leftHand: p250Left,
        rightHand: p250Right,
        baseLeftHandPos: p250Left.position.clone(),
        baseLeftHandRot: p250Left.rotation.clone(),
        baseRightHandPos: p250Right.position.clone(),
        baseRightHandRot: p250Right.rotation.clone(),
        muzzleAnchor: p250Muzzle,
        ejectAnchor: p250Eject,
        muzzleFlash: p250Flash,
        hipPos: new THREE.Vector3(0.2, -0.19, -0.36),
        adsPos: new THREE.Vector3(0, -0.064, -0.26),
        baseMagY: -0.068,
        baseMagZ: 0.014,
        basePartZ: -0.085
      },
      railgun: {
        root: railRoot,
        leftHand: railLeft,
        rightHand: railRight,
        baseLeftHandPos: railLeft.position.clone(),
        baseLeftHandRot: railLeft.rotation.clone(),
        baseRightHandPos: railRight.position.clone(),
        baseRightHandRot: railRight.rotation.clone(),
        muzzleAnchor: railMuzzle,
        ejectAnchor: railEject,
        muzzleFlash: railFlash,
        hipPos: new THREE.Vector3(0.23, -0.21, -0.35),
        adsPos: new THREE.Vector3(0, -0.09, -0.22),
        baseMagY: 0,
        baseMagZ: 0,
        basePartZ: 0
      }
    },
    knife,
    skillHand,
    skillOrbMat,
    heroArmorMat,
    heroAccentMat,
    sharedMats,
    muzzleLight,
    setHeroPalette
  };
}

export function isGunViewmodelId(
  id: WeaponId
): id is 'm4a1' | 'mp5k' | 'm870' | 'awp' | 'p250' | 'railgun' {
  return (
    id === 'm4a1' ||
    id === 'mp5k' ||
    id === 'm870' ||
    id === 'awp' ||
    id === 'p250' ||
    id === 'railgun'
  );
}
