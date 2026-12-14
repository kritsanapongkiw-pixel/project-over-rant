import * as THREE from 'three';
import { GraphicsQuality } from '../core/Settings';

interface TracerItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

interface ShellItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  velocity: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
}

interface SparkItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface ExplosionFlash {
  sphere: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

export class EffectsPool {
  private readonly tracers: TracerItem[] = [];
  private readonly shells: ShellItem[] = [];
  private readonly sparks: SparkItem[] = [];
  private readonly decals: THREE.Mesh[] = [];
  private readonly explosions: ExplosionFlash[] = [];

  private tracerCursor = 0;
  private shellCursor = 0;
  private sparkCursor = 0;
  private decalCursor = 0;
  private explosionCursor = 0;
  private quality: GraphicsQuality = 'high';

  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpMid = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly zAxis = new THREE.Vector3(0, 0, 1);

  constructor(scene: THREE.Scene) {
    // 64 pooled bullet tracers (supports 8-pellet M870 bursts + 10-player gunfights cleanly)
    const tracerGeo = new THREE.CylinderGeometry(0.015, 0.015, 1, 4, 1, true);
    for (let i = 0; i < 64; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffe066,
        transparent: true,
        opacity: 0,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(tracerGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.tracers.push({ mesh, mat, life: 0, maxLife: 0.1 });
    }

    // 32 pooled shell casings (brass for rifles/SMG/pistol, red hull for M870 shotgun)
    const shellGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.038, 5);
    for (let i = 0; i < 32; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xd9a838,
        roughness: 0.3,
        metalness: 0.8
      });
      const mesh = new THREE.Mesh(shellGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.shells.push({
        mesh,
        mat,
        velocity: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        life: 0
      });
    }

    // 120 pooled wall/flesh impact sparks
    const sparkGeo = new THREE.BoxGeometry(0.045, 0.045, 0.14);
    for (let i = 0; i < 120; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffb703,
        transparent: true,
        opacity: 1
      });
      const mesh = new THREE.Mesh(sparkGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.sparks.push({
        mesh,
        mat,
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 0.28
      });
    }

    // 60 pooled bullet impact decals with polygonOffset for crisp zero-z-fighting wall marks
    const decalGeo = new THREE.CircleGeometry(0.075, 8);
    const decalMat = new THREE.MeshBasicMaterial({
      color: 0x161b22,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
    for (let i = 0; i < 60; i++) {
      const mesh = new THREE.Mesh(decalGeo, decalMat);
      mesh.visible = false;
      scene.add(mesh);
      this.decals.push(mesh);
    }

    // 8 pooled frag explosions
    const sphereGeo = new THREE.IcosahedronGeometry(1.0, 1);
    const ringGeo = new THREE.RingGeometry(0.75, 1.0, 20);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff7b00,
        transparent: true,
        opacity: 0.9,
        depthWrite: false
      });
      const sphere = new THREE.Mesh(sphereGeo, mat);
      sphere.visible = false;
      scene.add(sphere);

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffd166,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.8,
        depthWrite: false
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.visible = false;
      scene.add(ring);
      this.explosions.push({ sphere, mat, ring, ringMat, life: 0, maxLife: 0.44 });
    }
  }

  public spawnTracer(
    start: THREE.Vector3,
    end: THREE.Vector3,
    colorHex = 0xffe066,
    thickness = 1.0,
    duration = 0.095
  ): void {
    const item = this.tracers[this.tracerCursor];
    this.tracerCursor = (this.tracerCursor + 1) % this.tracers.length;

    const dir = this.tmpVec.subVectors(end, start);
    const dist = dir.length();
    if (dist < 0.25) return;

    this.tmpMid.addVectors(start, end).multiplyScalar(0.5);
    item.mesh.position.copy(this.tmpMid);
    item.mesh.scale.set(thickness, dist, thickness);
    item.mesh.quaternion.setFromUnitVectors(this.upAxis, dir.divideScalar(dist));

    item.mat.color.setHex(colorHex);
    item.mat.opacity = 0.9;
    item.maxLife = duration;
    item.life = duration;
    item.mesh.visible = true;
  }

  public setGraphicsQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    if (quality === 'potato') {
      for (const sh of this.shells) {
        sh.life = 0;
        sh.mesh.visible = false;
      }
      for (const d of this.decals) {
        d.visible = false;
      }
    }
  }

  public spawnShellCasing(
    worldPos: THREE.Vector3,
    rightDir: THREE.Vector3,
    upDir: THREE.Vector3,
    forwardDir: THREE.Vector3,
    isShotgunHull = false
  ): void {
    if (this.quality === 'potato') return;
    const item = this.shells[this.shellCursor];
    this.shellCursor = (this.shellCursor + 1) % this.shells.length;

    item.mesh.position.copy(worldPos);
    item.mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    item.mesh.scale.setScalar(isShotgunHull ? 1.55 : 1.0);
    item.mat.color.setHex(isShotgunHull ? 0xdc2626 : 0xd9a838);

    const sideSpeed = 2.0 + Math.random() * 1.1;
    const upSpeed = 1.5 + Math.random() * 0.9;
    const backSpeed = -0.35 + (Math.random() - 0.5) * 0.55;
    item.velocity
      .set(0, 0, 0)
      .addScaledVector(rightDir, sideSpeed)
      .addScaledVector(upDir, upSpeed)
      .addScaledVector(forwardDir, backSpeed);

    item.rotVel.set(
      (Math.random() - 0.5) * 26,
      (Math.random() - 0.5) * 26,
      (Math.random() - 0.5) * 26
    );
    item.life = 0.95;
    item.mesh.visible = true;
  }

  public spawnImpactSparks(point: THREE.Vector3, normal: THREE.Vector3, isFlesh: boolean): void {
    const count =
      this.quality === 'potato'
        ? isFlesh
          ? 2
          : 0
        : this.quality === 'low'
          ? isFlesh
            ? 2
            : 3
          : isFlesh
            ? 5
            : 6;
    const color = isFlesh ? 0xef4444 : 0xffbe0b;

    for (let i = 0; i < count; i++) {
      const s = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % this.sparks.length;
      s.mesh.position.copy(point).addScaledVector(normal, 0.04);
      s.velocity
        .copy(normal)
        .multiplyScalar(2.4 + Math.random() * 3.8)
        .add(
          this.tmpVec.set(
            (Math.random() - 0.5) * 4.5,
            Math.random() * 2.5,
            (Math.random() - 0.5) * 4.5
          )
        );
      s.mat.color.setHex(color);
      s.mat.opacity = 1;
      s.maxLife = isFlesh ? 0.22 : 0.28;
      s.life = s.maxLife;
      s.mesh.scale.setScalar(isFlesh ? 1.15 : 0.9);
      s.mesh.visible = true;
    }

    if (!isFlesh && this.quality !== 'potato') {
      const decal = this.decals[this.decalCursor];
      this.decalCursor = (this.decalCursor + 1) % this.decals.length;
      decal.position.copy(point).addScaledVector(normal, 0.018);
      decal.quaternion.setFromUnitVectors(this.zAxis, normal);
      decal.visible = true;
    }
  }

  public spawnExplosion(center: THREE.Vector3): void {
    const ex = this.explosions[this.explosionCursor];
    this.explosionCursor = (this.explosionCursor + 1) % this.explosions.length;

    ex.sphere.position.copy(center);
    ex.sphere.scale.setScalar(0.5);
    ex.mat.opacity = 0.92;
    ex.sphere.visible = true;

    ex.ring.position.set(center.x, center.y + 0.12, center.z);
    ex.ring.scale.setScalar(0.6);
    ex.ringMat.opacity = 0.85;
    ex.ring.visible = true;
    ex.life = ex.maxLife;

    const sparkCount = this.quality === 'potato' ? 6 : this.quality === 'low' ? 12 : 24;
    for (let i = 0; i < sparkCount; i++) {
      const s = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % this.sparks.length;
      s.mesh.position.copy(center);
      const theta = Math.random() * Math.PI * 2;
      const up = 0.25 + Math.random() * 0.9;
      const spd = 6.5 + Math.random() * 10;
      s.velocity.set(Math.cos(theta) * spd, up * spd, Math.sin(theta) * spd);
      s.mat.color.setHex(i % 2 === 0 ? 0xff9500 : 0xffe066);
      s.mat.opacity = 1;
      s.maxLife = 0.55;
      s.life = s.maxLife;
      s.mesh.scale.setScalar(1.8);
      s.mesh.visible = true;
    }
  }

  public update(dt: number): void {
    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      if (t.life <= 0) t.mesh.visible = false;
      else t.mat.opacity = (t.life / t.maxLife) * 0.9;
    }

    for (const sh of this.shells) {
      if (sh.life <= 0) continue;
      sh.life -= dt;
      if (sh.life <= 0) {
        sh.mesh.visible = false;
        continue;
      }
      sh.velocity.y -= 14 * dt;
      sh.mesh.position.addScaledVector(sh.velocity, dt);
      sh.mesh.rotation.x += sh.rotVel.x * dt;
      sh.mesh.rotation.y += sh.rotVel.y * dt;
      sh.mesh.rotation.z += sh.rotVel.z * dt;
      if (sh.mesh.position.y < 0.03) {
        sh.mesh.position.y = 0.03;
        sh.velocity.y *= -0.35;
        sh.velocity.x *= 0.6;
        sh.velocity.z *= 0.6;
      }
    }

    for (const sp of this.sparks) {
      if (sp.life <= 0) continue;
      sp.life -= dt;
      if (sp.life <= 0) {
        sp.mesh.visible = false;
        continue;
      }
      sp.velocity.y -= 15 * dt;
      sp.mesh.position.addScaledVector(sp.velocity, dt);
      sp.mat.opacity = sp.life / sp.maxLife;
      if (sp.velocity.lengthSq() > 0.1) {
        this.tmpVec.copy(sp.mesh.position).add(sp.velocity);
        sp.mesh.lookAt(this.tmpVec);
      }
    }

    for (const ex of this.explosions) {
      if (ex.life <= 0) continue;
      ex.life -= dt;
      if (ex.life <= 0) {
        ex.sphere.visible = false;
        ex.ring.visible = false;
        continue;
      }
      const p = 1 - ex.life / ex.maxLife;
      ex.sphere.scale.setScalar(0.6 + p * 4.4);
      ex.mat.opacity = (1 - p) * 0.85;
      ex.ring.scale.setScalar(0.8 + p * 7.2);
      ex.ringMat.opacity = (1 - p) * 0.72;
    }
  }
}
