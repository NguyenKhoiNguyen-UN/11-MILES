import * as THREE from 'three';

export interface ProceduralTextureSet {
  roadColor: THREE.CanvasTexture;
  roadBump: THREE.CanvasTexture;
  groundColor: THREE.CanvasTexture;
  dashVinyl: THREE.CanvasTexture;
  gaugeDial: THREE.CanvasTexture;
  wishSlip: THREE.CanvasTexture;
  mileSigns: Map<number, THREE.CanvasTexture>;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function createRoadTextures(maxAniso: number): {
  color: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const [c, ctx] = makeCanvas(512, 512);
  // Dark damp midnight asphalt base
  ctx.fillStyle = '#1b1d20';
  ctx.fillRect(0, 0, 512, 512);

  // Asphalt aggregate speckle & tire wear ruts
  for (let i = 0; i < 9500; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 18 + Math.floor(Math.random() * 28);
    ctx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Darker worn tire tracks in left and right lanes
  const drawRut = (cx: number) => {
    const grad = ctx.createLinearGradient(cx - 42, 0, cx + 42, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.5, 'rgba(6,8,10,0.45)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - 42, 0, 84, 512);
  };
  drawRut(142);
  drawRut(370);

  // Subtle asphalt cracks
  ctx.strokeStyle = 'rgba(8, 9, 11, 0.72)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 14; i++) {
    ctx.beginPath();
    let x = Math.random() * 512;
    let y = Math.random() * 512;
    ctx.moveTo(x, y);
    for (let s = 0; s < 6; s++) {
      x += (Math.random() - 0.5) * 34;
      y += Math.random() * 28;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Faded weathered white shoulder edge lines
  ctx.fillStyle = 'rgba(225, 224, 212, 0.88)';
  ctx.fillRect(26, 0, 12, 512);
  ctx.fillRect(474, 0, 12, 512);

  // Crisp ochre-yellow dashed center divider
  ctx.fillStyle = 'rgba(232, 182, 68, 0.94)';
  ctx.fillRect(249, 20, 14, 178);
  ctx.fillRect(249, 276, 14, 178);

  // Dirt/gravel bleed on outermost road edges
  const leftEdge = ctx.createLinearGradient(0, 0, 30, 0);
  leftEdge.addColorStop(0, 'rgba(14, 13, 11, 0.94)');
  leftEdge.addColorStop(1, 'rgba(14, 13, 11, 0)');
  ctx.fillStyle = leftEdge;
  ctx.fillRect(0, 0, 30, 512);

  const rightEdge = ctx.createLinearGradient(482, 0, 512, 0);
  rightEdge.addColorStop(0, 'rgba(14, 13, 11, 0)');
  rightEdge.addColorStop(1, 'rgba(14, 13, 11, 0.94)');
  ctx.fillStyle = rightEdge;
  ctx.fillRect(482, 0, 30, 512);

  const color = new THREE.CanvasTexture(c);
  color.colorSpace = THREE.SRGBColorSpace;
  color.wrapS = THREE.RepeatWrapping;
  color.wrapT = THREE.RepeatWrapping;
  color.anisotropy = maxAniso;

  // Grayscale bump map (linear space)
  const [bc, bctx] = makeCanvas(256, 256);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4500; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const g = 90 + Math.floor(Math.random() * 75);
    bctx.fillStyle = `rgb(${g},${g},${g})`;
    bctx.fillRect(x, y, 2, 2);
  }
  const bump = new THREE.CanvasTexture(bc);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.anisotropy = maxAniso;

  return { color, bump };
}

function createForestGroundTexture(maxAniso: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#070a07';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3800; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const r = 7 + Math.floor(Math.random() * 12);
    const g = 10 + Math.floor(Math.random() * 15);
    const b = 7 + Math.floor(Math.random() * 10);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(x, y, 3, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 48);
  tex.anisotropy = maxAniso;
  return tex;
}

function createDashVinylTexture(maxAniso: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#16171a';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4000; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const v = 18 + Math.floor(Math.random() * 16);
    ctx.fillStyle = `rgb(${v},${v},${v + 2})`;
    ctx.fillRect(x, y, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  tex.anisotropy = maxAniso;
  return tex;
}

function createGaugeDialTexture(maxAniso: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 160);
  ctx.fillStyle = '#0a0c0e';
  ctx.fillRect(0, 0, 512, 160);

  // Two classic 1988 amber-green analog dials
  const drawDial = (cx: number, cy: number, r: number, label: string) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#0e1114';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#333b3f';
    ctx.stroke();

    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * 0.78 + (i / 10) * Math.PI * 1.44;
      const x1 = cx + Math.cos(a) * (r - 12);
      const y1 = cy + Math.sin(a) * (r - 12);
      const x2 = cx + Math.cos(a) * (r - 4);
      const y2 = cy + Math.sin(a) * (r - 4);
      ctx.strokeStyle = i >= 8 ? '#c94338' : '#d6a354';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    ctx.fillStyle = '#c89b52';
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(label, cx, cy + 28);
  };

  drawDial(136, 82, 58, 'KM/H');
  drawDial(376, 82, 58, 'TEMP');

  // Center odometer box
  ctx.fillStyle = '#15191d';
  ctx.fillRect(216, 56, 80, 44);
  ctx.strokeStyle = '#3e4449';
  ctx.lineWidth = 2;
  ctx.strokeRect(216, 56, 80, 44);
  ctx.fillStyle = '#d4b27a';
  ctx.font = 'bold 18px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('11 MI', 256, 84);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createWishSlipTexture(maxAniso: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 128);
  ctx.fillStyle = '#cfc5ab';
  ctx.fillRect(0, 0, 256, 128);

  // Paper fold & grime
  ctx.strokeStyle = 'rgba(72, 60, 44, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 64);
  ctx.lineTo(256, 60);
  ctx.stroke();

  ctx.fillStyle = '#2c241d';
  ctx.font = 'bold 20px monospace';
  ctx.fillText('11 DAM DUONG', 24, 38);
  ctx.font = '15px monospace';
  ctx.fillText('1. DUNG NGHE RADIO', 24, 68);
  ctx.fillText('2. KHOA CUA · DAM 6', 24, 92);
  ctx.fillText('3. NHAM MAT · DAM 11', 24, 114);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createMileSignTexture(mile: number, maxAniso: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  // Weathered dark forest-green or rusted crimson sign (Mile 10-11 turns blood-rusted)
  ctx.fillStyle = mile >= 10 ? '#4d1014' : '#1b3526';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = mile >= 10 ? '#d8b4a8' : '#c7cec2';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 228, 228);

  // Grime streaks
  for (let i = 0; i < 650; i++) {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 3, 6);
  }

  ctx.fillStyle = '#e6e4d8';
  ctx.textAlign = 'center';
  ctx.font = 'bold 42px monospace';
  ctx.fillText('MILE', 128, 92);
  ctx.font = 'bold 104px monospace';
  ctx.fillText(String(mile).padStart(2, '0'), 128, 196);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

export function createProceduralTextures(renderer: THREE.WebGLRenderer): ProceduralTextureSet {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const road = createRoadTextures(maxAniso);
  const groundColor = createForestGroundTexture(maxAniso);
  const dashVinyl = createDashVinylTexture(maxAniso);
  const gaugeDial = createGaugeDialTexture(maxAniso);
  const wishSlip = createWishSlipTexture(maxAniso);
  const mileSigns = new Map<number, THREE.CanvasTexture>();
  for (let m = 1; m <= 11; m++) {
    mileSigns.set(m, createMileSignTexture(m, maxAniso));
  }

  return {
    roadColor: road.color,
    roadBump: road.bump,
    groundColor,
    dashVinyl,
    gaugeDial,
    wishSlip,
    mileSigns,
    dispose() {
      road.color.dispose();
      road.bump.dispose();
      groundColor.dispose();
      dashVinyl.dispose();
      gaugeDial.dispose();
      wishSlip.dispose();
      mileSigns.forEach((t) => t.dispose());
    },
  };
}
