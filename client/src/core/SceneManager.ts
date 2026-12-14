import * as THREE from 'three';
import { GraphicsQuality } from './Settings';

interface CloudCluster {
  group: THREE.Group;
  speed: number;
  limitX: number;
}

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly cloudsGroup = new THREE.Group();
  private readonly fog: THREE.Fog;
  private readonly clouds: CloudCluster[] = [];
  private graphicsQuality: GraphicsQuality = 'high';
  private resolutionScale = 1.0;

  constructor(canvas: HTMLCanvasElement, initialQuality: GraphicsQuality = 'high', initialScale = 1.0) {
    this.graphicsQuality = initialQuality;
    this.resolutionScale = initialScale;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x7cc0ed);
    this.fog = new THREE.Fog(0xbadcf2, 66, 175);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(78, window.innerWidth / window.innerHeight, 0.06, 250);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    // Disable MSAA automatically on low/potato GPUs (saves 40-60% GPU fillrate & VRAM bandwidth!)
    const wantAA = initialQuality === 'high';
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: false,
        antialias: wantAA,
        powerPreference: 'high-performance',
        stencil: false,
        failIfMajorPerformanceCaveat: false
      });
    } catch {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: false,
        antialias: false,
        powerPreference: 'default',
        stencil: false,
        failIfMajorPerformanceCaveat: false
      });
    }
    this.renderer = renderer;

    canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
      },
      false
    );

    this.renderer.shadowMap.enabled = initialQuality === 'high';
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = initialQuality === 'potato' ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // Vibrant Golden-Afternoon Hemisphere Bounce (crisp azure sky + warm sunlit concrete bounce)
    this.hemiLight = new THREE.HemisphereLight(0xdbf0ff, 0x8c7b69, 1.02);
    this.hemiLight.position.set(0, 48, 0);
    this.scene.add(this.hemiLight);

    // Primary Golden-Afternoon Sun Light with crisp shadows
    this.sunLight = new THREE.DirectionalLight(0xfff0d1, 1.78);
    this.sunLight.position.set(38, 48, 28);
    this.sunLight.castShadow = initialQuality === 'high';
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 140;
    this.sunLight.shadow.camera.left = -42;
    this.sunLight.shadow.camera.right = 42;
    this.sunLight.shadow.camera.top = 42;
    this.sunLight.shadow.camera.bottom = -42;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.045;
    this.scene.add(this.sunLight);

    // Cool sky Rim / Fill Light from opposite angle (disabled in potato mode to slash per-pixel shader loops)
    this.rimLight = new THREE.DirectionalLight(0x7cc8ff, 0.52);
    this.rimLight.position.set(-34, 24, -30);
    this.scene.add(this.rimLight);

    this.buildSkyDome();
    this.buildFloatingClouds();
    this.applyGraphics(initialQuality, initialScale);
    window.addEventListener('resize', this.handleResize);
  }

  private buildSkyDome(): void {
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 32;
    skyCanvas.height = 128;
    const ctx = skyCanvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0.0, '#1462b8');
    grad.addColorStop(0.36, '#4ba5e8');
    grad.addColorStop(0.54, '#a6daf8');
    grad.addColorStop(0.64, '#f9e2c1');
    grad.addColorStop(0.74, '#dfeaf2');
    grad.addColorStop(1.0, '#9ba8b5');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 32, 128);

    const skyTex = new THREE.CanvasTexture(skyCanvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const skyMesh = new THREE.Mesh(
      new THREE.SphereGeometry(185, 16, 10),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false, fog: false })
    );
    skyMesh.frustumCulled = false;
    this.scene.add(skyMesh);

    // Golden sunlit disc + soft atmospheric halo
    const sunPos = new THREE.Vector3(88, 108, 66);
    const sunDisc = new THREE.Mesh(
      new THREE.CircleGeometry(8.5, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff8dc, fog: false })
    );
    sunDisc.position.copy(sunPos);
    sunDisc.lookAt(0, 0, 0);
    this.scene.add(sunDisc);

    const sunHalo = new THREE.Mesh(
      new THREE.CircleGeometry(20, 16),
      new THREE.MeshBasicMaterial({
        color: 0xffd584,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        fog: false
      })
    );
    sunHalo.position.copy(sunPos).multiplyScalar(0.99);
    sunHalo.lookAt(0, 0, 0);
    this.cloudsGroup.add(sunHalo);
  }

  private buildFloatingClouds(): void {
    const cloudMat = new THREE.MeshBasicMaterial({
      color: 0xfffaf2,
      transparent: true,
      opacity: 0.84,
      fog: false
    });
    const puffGeo = new THREE.SphereGeometry(1, 8, 6);
    const specs: Array<[number, number, number, number, number]> = [
      [-65, 52, -55, 1.35, 1.4],
      [42, 58, -72, 1.6, 1.1],
      [-28, 64, 62, 1.45, 1.25],
      [74, 50, 34, 1.25, 1.5],
      [8, 68, -22, 1.75, 0.95],
      [-82, 55, 24, 1.3, 1.3],
      [56, 62, -14, 1.15, 1.15]
    ];

    for (const [x, y, z, scale, speed] of specs) {
      const g = new THREE.Group();
      const puffs: Array<[number, number, number, number, number, number]> = [
        [0, 0, 0, 7.5, 2.8, 4.4],
        [-5.2, -0.5, 0.8, 5.4, 2.2, 3.8],
        [5.5, -0.4, -0.6, 5.8, 2.3, 4.0],
        [1.4, 1.2, -0.5, 4.8, 2.2, 3.4]
      ];
      for (const [px, py, pz, sx, sy, sz] of puffs) {
        const m = new THREE.Mesh(puffGeo, cloudMat);
        m.position.set(px, py, pz);
        m.scale.set(sx, sy, sz);
        g.add(m);
      }
      g.position.set(x, y, z);
      g.scale.setScalar(scale);
      this.cloudsGroup.add(g);
      this.clouds.push({ group: g, speed, limitX: 125 });
    }
    this.scene.add(this.cloudsGroup);
  }

  public update(dt: number): void {
    if (!this.cloudsGroup.visible) return;
    for (const c of this.clouds) {
      c.group.position.x += c.speed * dt;
      if (c.group.position.x > c.limitX) {
        c.group.position.x = -c.limitX;
      }
    }
  }

  private computeEffectivePixelRatio(): number {
    const scale = Math.max(0.5, Math.min(1.0, this.resolutionScale));
    if (this.graphicsQuality === 'potato') {
      // Never upscale for Retina in Potato Mode — render pure sub-native resolution for max FPS!
      return scale;
    }
    const maxDpr = this.graphicsQuality === 'high' ? 1.5 : 1.0;
    return Math.min(window.devicePixelRatio || 1, maxDpr) * scale;
  }

  public applyGraphics(quality: GraphicsQuality, resolutionScale: number): void {
    this.graphicsQuality = quality;
    this.resolutionScale = resolutionScale;

    const isHigh = quality === 'high';
    const isPotato = quality === 'potato';

    if (this.renderer.shadowMap.enabled !== isHigh) {
      this.renderer.shadowMap.enabled = isHigh;
      this.sunLight.castShadow = isHigh;
      this.renderer.shadowMap.needsUpdate = true;
    }

    const nextTone = isPotato ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    if (this.renderer.toneMapping !== nextTone) {
      this.renderer.toneMapping = nextTone;
    }

    // Drop rim light in Potato Mode & compensate with hemi bounce so players remain super readable
    this.rimLight.visible = !isPotato;
    this.hemiLight.intensity = isPotato ? 1.32 : 1.02;
    this.sunLight.intensity = isPotato ? 1.45 : 1.78;
    this.cloudsGroup.visible = !isPotato;

    const nextFar = isPotato ? 135 : isHigh ? 250 : 195;
    if (this.camera.far !== nextFar) {
      this.camera.far = nextFar;
      this.camera.updateProjectionMatrix();
    }
    this.fog.near = isPotato ? 44 : isHigh ? 66 : 56;
    this.fog.far = isPotato ? 115 : isHigh ? 175 : 150;

    const nextDpr = this.computeEffectivePixelRatio();
    this.renderer.setPixelRatio(nextDpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.computeEffectivePixelRatio());
    this.renderer.setSize(w, h, false);
  };

  public render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
