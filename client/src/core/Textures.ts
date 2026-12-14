import * as THREE from 'three';

function createCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, width, height);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export interface ArenaTextures {
  concreteFloor: THREE.CanvasTexture;
  concreteWall: THREE.CanvasTexture;
  containerRust: THREE.CanvasTexture;
  containerTeal: THREE.CanvasTexture;
  containerOchre: THREE.CanvasTexture;
  containerSteel: THREE.CanvasTexture;
  woodCrate: THREE.CanvasTexture;
  sandbag: THREE.CanvasTexture;
  catwalkMetal: THREE.CanvasTexture;
  rampConcrete: THREE.CanvasTexture;
  hazardStripe: THREE.CanvasTexture;
}

function makeContainerTexture(
  baseHex: string,
  darkHex: string,
  lightHex: string,
  stripeHex: string,
  code: string
): THREE.CanvasTexture {
  return createCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, w, h);

    // Crisp corrugated steel ribs with specular highlight + deep groove shadow
    for (let x = 0; x < w; x += 12) {
      ctx.fillStyle = darkHex;
      ctx.fillRect(x, 0, 3, h);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(x + 3, 0, 2, h);
      ctx.fillStyle = lightHex;
      ctx.fillRect(x + 5, 0, 3, h);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(x + 8, 0, 1, h);
    }

    // Heavy structural top & bottom rails
    ctx.fillStyle = darkHex;
    ctx.fillRect(0, 0, w, 18);
    ctx.fillRect(0, h - 18, w, 18);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(0, 18, w, 3);
    ctx.fillRect(0, h - 21, w, 3);

    // Subtle weathered lower grime gradient
    const grime = ctx.createLinearGradient(0, h - 75, 0, h);
    grime.addColorStop(0, 'rgba(15, 20, 28, 0)');
    grime.addColorStop(1, 'rgba(15, 20, 28, 0.22)');
    ctx.fillStyle = grime;
    ctx.fillRect(0, h - 75, w, 75);

    // Accent racing / shipping stripe + bold cargo stencil
    ctx.fillStyle = stripeHex;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(0, h * 0.66, w, 10);
    ctx.globalAlpha = 1;

    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.font = '900 26px Consolas, monospace';
    ctx.fillText(code, 22, 62);
    ctx.fillStyle = 'rgba(255,255,255,0.38)';
    ctx.fillRect(22, 72, 62, 5);
    ctx.fillRect(22, 82, 38, 4);
  });
}

export function createArenaTextures(): ArenaTextures {
  const concreteFloor = createCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#aeb6bf';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 900; i++) {
        const rx = (i * 73) % w;
        const ry = (i * 139) % h;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.07)' : 'rgba(25,35,48,0.06)';
        ctx.fillRect(rx, ry, 3, 3);
      }
      // Subtle slab joints & corner bolts
      ctx.strokeStyle = 'rgba(55, 68, 84, 0.34)';
      ctx.lineWidth = 3;
      ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
      ctx.beginPath();
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(3, 3, w / 2 - 5, 2);
      ctx.fillRect(w / 2 + 2, w / 2 + 2, w / 2 - 5, 2);
    },
    14,
    18
  );

  const concreteWall = createCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#929da8';
    ctx.fillRect(0, 0, w, h);
    // Warm architectural trim stripe & weathered base
    ctx.fillStyle = 'rgba(35, 45, 58, 0.2)';
    ctx.fillRect(0, h - 38, w, 38);
    ctx.fillStyle = '#eab308';
    ctx.globalAlpha = 0.72;
    ctx.fillRect(0, h - 46, w, 8);
    ctx.globalAlpha = 1;

    ctx.strokeStyle = 'rgba(50, 62, 76, 0.3)';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.beginPath();
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w / 2, h);
    ctx.stroke();

    ctx.fillStyle = 'rgba(35, 45, 56, 0.45)';
    for (const bx of [32, 96, 160, 224]) {
      for (const by of [44, 150]) {
        ctx.beginPath();
        ctx.arc(bx, by, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });

  const woodCrate = createCanvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#c49356';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#9e6f38';
    for (let y = 16; y < h; y += 22) ctx.fillRect(0, y, w, 3);
    ctx.strokeStyle = '#ad7d43';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(10, 10);
    ctx.lineTo(w - 10, h - 10);
    ctx.stroke();
    ctx.strokeStyle = '#7e5628';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, w - 14, h - 14);
    ctx.fillStyle = 'rgba(255, 220, 120, 0.55)';
    ctx.fillRect(20, 20, 16, 6);
  });

  const sandbag = createCanvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#bfad88';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(78, 66, 46, 0.14)';
    for (let y = 0; y < h; y += 6) ctx.fillRect(0, y, w, 2);
    for (let x = 0; x < w; x += 6) ctx.fillRect(x, 0, 2, h);
    ctx.strokeStyle = 'rgba(65, 52, 34, 0.36)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.33);
    ctx.lineTo(w, h * 0.33);
    ctx.moveTo(0, h * 0.66);
    ctx.lineTo(w, h * 0.66);
    ctx.stroke();
  });

  const catwalkMetal = createCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = '#475569';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#2d3748';
      ctx.lineWidth = 3;
      for (let i = -h; i < w + h; i += 14) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + h, h);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(i + h, 0);
        ctx.lineTo(i, h);
        ctx.stroke();
      }
      // High-visibility safety yellow edge rails
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(0, 0, 8, h);
      ctx.fillRect(w - 8, 0, 8, h);
      ctx.fillStyle = '#1e293b';
      for (let y = 0; y < h; y += 16) {
        ctx.fillRect(0, y, 8, 6);
        ctx.fillRect(w - 8, y, 8, 6);
      }
    },
    1,
    3
  );

  const rampConcrete = createCanvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#9aa6b2';
    ctx.fillRect(0, 0, w, h);
    // Traction grooves + directional climb chevrons
    ctx.fillStyle = 'rgba(42, 52, 64, 0.24)';
    for (let y = 8; y < h; y += 14) ctx.fillRect(10, y, w - 20, 4);
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.68)';
    ctx.lineWidth = 4;
    for (const cy of [34, 96]) {
      ctx.beginPath();
      ctx.moveTo(34, cy + 12);
      ctx.lineTo(64, cy - 8);
      ctx.lineTo(94, cy + 12);
      ctx.stroke();
    }
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 0, 9, h);
    ctx.fillRect(w - 9, 0, 9, h);
  });

  const hazardStripe = createCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = '#facc15';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#111827';
      for (let i = -h; i < w + h; i += 32) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + 16, 0);
        ctx.lineTo(i + 16 - h, h);
        ctx.lineTo(i - h, h);
        ctx.closePath();
        ctx.fill();
      }
    },
    6,
    1
  );

  return {
    concreteFloor,
    concreteWall,
    containerRust: makeContainerTexture('#c24736', '#8a2d20', '#de6552', '#fde047', 'IY-01'),
    containerTeal: makeContainerTexture('#1d8485', '#125c5d', '#2fa7a8', '#38bdf8', 'IY-02'),
    containerOchre: makeContainerTexture('#d89c2b', '#9e6d14', '#efb94d', '#f8fafc', 'IY-03'),
    containerSteel: makeContainerTexture('#3b6991', '#254766', '#568bb8', '#f59e0b', 'IY-04'),
    woodCrate,
    sandbag,
    catwalkMetal,
    rampConcrete,
    hazardStripe
  };
}
