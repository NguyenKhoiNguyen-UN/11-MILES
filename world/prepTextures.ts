import * as THREE from 'three';

export interface PrepTextureSet {
  plasterColor: THREE.CanvasTexture;
  plasterBump: THREE.CanvasTexture;
  woodFloorColor: THREE.CanvasTexture;
  woodFloorBump: THREE.CanvasTexture;
  concreteColor: THREE.CanvasTexture;
  concreteBump: THREE.CanvasTexture;
  corrugatedColor: THREE.CanvasTexture;
  corrugatedBump: THREE.CanvasTexture;
  sidingColor: THREE.CanvasTexture;
  sidingBump: THREE.CanvasTexture;
  asphaltColor: THREE.CanvasTexture;
  asphaltBump: THREE.CanvasTexture;
  billsTexture: THREE.CanvasTexture;
  calendarTexture: THREE.CanvasTexture;
  forumScreenTexture: THREE.CanvasTexture;
  desktopDimTexture: THREE.CanvasTexture;
  stationSignTexture: THREE.CanvasTexture;
  highwaySignTexture: THREE.CanvasTexture;
  familyPhotoTexture: THREE.CanvasTexture;
  contactShadowTexture: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  aniso: number,
  options: {
    srgb?: boolean;
    repeatX?: number;
    repeatY?: number;
  } = {},
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = options.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  if (options.repeatX !== undefined || options.repeatY !== undefined) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(options.repeatX ?? 1, options.repeatY ?? 1);
  }
  tex.needsUpdate = true;
  return tex;
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Generates high-craft procedural PBR albedo + linear bump textures and diegetic 2013 signage/documents
 * for Phase 02 Opening Cinematic and Interactive Preparation scenes.
 */
export function createPrepTextures(renderer: THREE.WebGLRenderer): PrepTextureSet {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const all: THREE.CanvasTexture[] = [];
  const track = (t: THREE.CanvasTexture): THREE.CanvasTexture => {
    all.push(t);
    return t;
  };

  // 1. Aged matte interior plaster wall (warm muted sage/taupe with subtle wear)
  const [pCanvas, pCtx] = makeCanvas(256, 256);
  const [pbCanvas, pbCtx] = makeCanvas(256, 256);
  pCtx.fillStyle = '#4c4940';
  pCtx.fillRect(0, 0, 256, 256);
  pbCtx.fillStyle = '#808080';
  pbCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2400; i++) {
    const x = hash2(i, 1) * 256;
    const y = hash2(i, 2) * 256;
    const r = 1 + hash2(i, 3) * 4;
    const v = hash2(i, 4);
    pCtx.fillStyle = v > 0.5 ? 'rgba(255,244,225,0.035)' : 'rgba(22,19,14,0.045)';
    pCtx.fillRect(x, y, r, r);
    const bVal = Math.floor(116 + v * 26);
    pbCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
    pbCtx.fillRect(x, y, r, r);
  }
  // Subtle damp gradient near floor baseboard
  const grad = pCtx.createLinearGradient(0, 180, 0, 256);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(18,16,12,0.22)');
  pCtx.fillStyle = grad;
  pCtx.fillRect(0, 180, 256, 76);
  const plasterColor = track(configureTexture(pCanvas, aniso, { repeatX: 3, repeatY: 2 }));
  const plasterBump = track(configureTexture(pbCanvas, aniso, { srgb: false, repeatX: 3, repeatY: 2 }));

  // 2. Weathered oak hardwood planks
  const [wCanvas, wCtx] = makeCanvas(512, 512);
  const [wbCanvas, wbCtx] = makeCanvas(512, 512);
  wCtx.fillStyle = '#4a3524';
  wCtx.fillRect(0, 0, 512, 512);
  wbCtx.fillStyle = '#888888';
  wbCtx.fillRect(0, 0, 512, 512);
  const plankRows = 8;
  const plankH = 512 / plankRows;
  for (let r = 0; r < plankRows; r++) {
    const y0 = r * plankH;
    const shade = Math.floor((hash2(r, 9) - 0.5) * 18);
    wCtx.fillStyle = `rgb(${78 + shade},${55 + Math.floor(shade * 0.7)},${37 + Math.floor(shade * 0.5)})`;
    wCtx.fillRect(0, y0, 512, plankH - 2);
    // Wood grain streaks
    for (let g = 0; g < 22; g++) {
      const gy = y0 + hash2(r * 31 + g, 5) * (plankH - 4);
      wCtx.fillStyle = g % 2 === 0 ? 'rgba(30,18,10,0.22)' : 'rgba(135,96,62,0.12)';
      wCtx.fillRect(0, gy, 512, 1.5);
      wbCtx.fillStyle = g % 2 === 0 ? '#747474' : '#969696';
      wbCtx.fillRect(0, gy, 512, 1.5);
    }
    // Plank seam
    wCtx.fillStyle = '#20150d';
    wCtx.fillRect(0, y0 + plankH - 2, 512, 2);
    wbCtx.fillStyle = '#252525';
    wbCtx.fillRect(0, y0 + plankH - 2, 512, 2);
    // Vertical butt joint
    const jointX = Math.floor(((r * 173 + 90) % 440) + 36);
    wCtx.fillRect(jointX, y0, 2, plankH);
    wbCtx.fillRect(jointX, y0, 2, plankH);
  }
  const woodFloorColor = track(configureTexture(wCanvas, aniso, { repeatX: 4, repeatY: 4 }));
  const woodFloorBump = track(configureTexture(wbCanvas, aniso, { srgb: false, repeatX: 4, repeatY: 4 }));

  // 3. Oil-stained garage concrete
  const [cCanvas, cCtx] = makeCanvas(512, 512);
  const [cbCanvas, cbCtx] = makeCanvas(512, 512);
  cCtx.fillStyle = '#47494b';
  cCtx.fillRect(0, 0, 512, 512);
  cbCtx.fillStyle = '#808080';
  cbCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 4200; i++) {
    const x = hash2(i, 11) * 512;
    const y = hash2(i, 12) * 512;
    const sz = 1 + hash2(i, 13) * 5;
    const tone = hash2(i, 14) > 0.5 ? 'rgba(215,220,225,0.05)' : 'rgba(18,20,22,0.08)';
    cCtx.fillStyle = tone;
    cCtx.fillRect(x, y, sz, sz);
    const bv = Math.floor(105 + hash2(i, 15) * 46);
    cbCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    cbCtx.fillRect(x, y, sz, sz);
  }
  // Oil stain patches
  for (let s = 0; s < 5; s++) {
    const ox = 80 + hash2(s, 21) * 350;
    const oy = 80 + hash2(s, 22) * 350;
    const orad = 28 + hash2(s, 23) * 42;
    const og = cCtx.createRadialGradient(ox, oy, 4, ox, oy, orad);
    og.addColorStop(0, 'rgba(14,16,18,0.42)');
    og.addColorStop(1, 'rgba(14,16,18,0)');
    cCtx.fillStyle = og;
    cCtx.beginPath();
    cCtx.arc(ox, oy, orad, 0, Math.PI * 2);
    cCtx.fill();
  }
  // Expansion joint cracks
  cCtx.strokeStyle = 'rgba(20,22,24,0.55)';
  cCtx.lineWidth = 2;
  cCtx.beginPath();
  cCtx.moveTo(0, 256);
  cCtx.lineTo(512, 256);
  cCtx.moveTo(256, 0);
  cCtx.lineTo(256, 512);
  cCtx.stroke();
  const concreteColor = track(configureTexture(cCanvas, aniso, { repeatX: 3, repeatY: 3 }));
  const concreteBump = track(configureTexture(cbCanvas, aniso, { srgb: false, repeatX: 3, repeatY: 3 }));

  // 4. Corrugated industrial steel (Factory facade)
  const [mCanvas, mCtx] = makeCanvas(512, 512);
  const [mbCanvas, mbCtx] = makeCanvas(512, 512);
  for (let x = 0; x < 512; x++) {
    const wave = Math.sin((x / 512) * Math.PI * 32) * 0.5 + 0.5;
    const lum = Math.floor(46 + wave * 34);
    mCtx.fillStyle = `rgb(${lum},${lum + 4},${lum + 8})`;
    mCtx.fillRect(x, 0, 1, 512);
    const bl = Math.floor(60 + wave * 135);
    mbCtx.fillStyle = `rgb(${bl},${bl},${bl})`;
    mbCtx.fillRect(x, 0, 1, 512);
  }
  // Rust streaks near bottom
  for (let r = 0; r < 24; r++) {
    const rx = hash2(r, 31) * 512;
    const rw = 6 + hash2(r, 32) * 18;
    const rh = 60 + hash2(r, 33) * 180;
    const rg = mCtx.createLinearGradient(0, 512 - rh, 0, 512);
    rg.addColorStop(0, 'rgba(92,48,26,0)');
    rg.addColorStop(1, 'rgba(84,42,22,0.45)');
    mCtx.fillStyle = rg;
    mCtx.fillRect(rx, 512 - rh, rw, rh);
  }
  const corrugatedColor = track(configureTexture(mCanvas, aniso, { repeatX: 4, repeatY: 2 }));
  const corrugatedBump = track(configureTexture(mbCanvas, aniso, { srgb: false, repeatX: 4, repeatY: 2 }));

  // 5. House clapboard exterior siding (weathered blue-grey timber)
  const [sCanvas, sCtx] = makeCanvas(512, 512);
  const [sbCanvas, sbCtx] = makeCanvas(512, 512);
  const boards = 14;
  const bh = 512 / boards;
  for (let i = 0; i < boards; i++) {
    const y0 = i * bh;
    const bg = sCtx.createLinearGradient(0, y0, 0, y0 + bh);
    bg.addColorStop(0, '#5a6369');
    bg.addColorStop(0.84, '#474f55');
    bg.addColorStop(1, '#262b30');
    sCtx.fillStyle = bg;
    sCtx.fillRect(0, y0, 512, bh);

    const bbg = sbCtx.createLinearGradient(0, y0, 0, y0 + bh);
    bbg.addColorStop(0, '#a8a8a8');
    bbg.addColorStop(0.88, '#707070');
    bbg.addColorStop(1, '#202020');
    sbCtx.fillStyle = bbg;
    sbCtx.fillRect(0, y0, 512, bh);
  }
  const sidingColor = track(configureTexture(sCanvas, aniso, { repeatX: 3, repeatY: 2 }));
  const sidingBump = track(configureTexture(sbCanvas, aniso, { srgb: false, repeatX: 3, repeatY: 2 }));

  // 6. Wet residential asphalt with double yellow center line & white shoulders
  const [aCanvas, aCtx] = makeCanvas(512, 512);
  const [abCanvas, abCtx] = makeCanvas(512, 512);
  aCtx.fillStyle = '#25292e';
  aCtx.fillRect(0, 0, 512, 512);
  abCtx.fillStyle = '#787878';
  abCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 6500; i++) {
    const x = hash2(i, 41) * 512;
    const y = hash2(i, 42) * 512;
    const v = hash2(i, 43);
    aCtx.fillStyle = v > 0.5 ? 'rgba(180,195,210,0.06)' : 'rgba(8,10,12,0.14)';
    aCtx.fillRect(x, y, 2, 2);
    const bv = Math.floor(90 + v * 70);
    abCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    abCtx.fillRect(x, y, 2, 2);
  }
  // Double center yellow dashed/solid
  aCtx.fillStyle = 'rgba(205,165,68,0.72)';
  aCtx.fillRect(249, 0, 5, 512);
  aCtx.fillRect(258, 0, 5, 512);
  // White edge lines
  aCtx.fillStyle = 'rgba(215,220,224,0.58)';
  aCtx.fillRect(22, 0, 8, 512);
  aCtx.fillRect(482, 0, 8, 512);
  const asphaltColor = track(configureTexture(aCanvas, aniso, { repeatX: 1, repeatY: 16 }));
  const asphaltBump = track(configureTexture(abCanvas, aniso, { srgb: false, repeatX: 1, repeatY: 16 }));

  // 7. Overdue Bills & Bank Balance ($28,450 debt / $47.50 cash)
  const [bCanvas, bCtx] = makeCanvas(512, 512);
  bCtx.fillStyle = '#e7dfd0';
  bCtx.fillRect(0, 0, 512, 512);
  bCtx.strokeStyle = '#9b917e';
  bCtx.lineWidth = 4;
  bCtx.strokeRect(18, 18, 476, 476);
  bCtx.fillStyle = '#1b1d20';
  bCtx.font = 'bold 28px monospace';
  bCtx.fillText('FINAL NOTICE — PAST DUE', 42, 74);
  bCtx.font = '18px monospace';
  bCtx.fillText('ACCOUNT: DANIEL MILLER', 42, 118);
  bCtx.fillText('STATEMENT DATE: OCT 2013', 42, 148);
  bCtx.fillStyle = '#33363b';
  bCtx.fillRect(42, 172, 428, 2);
  bCtx.font = 'bold 22px monospace';
  bCtx.fillText('MORTGAGE ARREARS:  $21,800.00', 42, 218);
  bCtx.fillText('UTILITY & TAX:      $4,150.00', 42, 254);
  bCtx.fillText('MEDICAL BALANCE:    $2,500.00', 42, 290);
  bCtx.fillStyle = '#9e1c1c';
  bCtx.font = 'bold 34px monospace';
  bCtx.fillText('TOTAL DUE: $28,450', 42, 354);
  // Red stamped OVERDUE badge
  bCtx.save();
  bCtx.translate(340, 142);
  bCtx.rotate(-0.18);
  bCtx.strokeStyle = '#b91c1c';
  bCtx.lineWidth = 5;
  bCtx.strokeRect(-95, -26, 190, 52);
  bCtx.fillStyle = '#b91c1c';
  bCtx.font = 'bold 30px monospace';
  bCtx.fillText('OVERDUE', -72, 10);
  bCtx.restore();
  // Bottom bank slip strip
  bCtx.fillStyle = '#d3cbb9';
  bCtx.fillRect(36, 392, 440, 80);
  bCtx.fillStyle = '#1c242b';
  bCtx.font = 'bold 24px monospace';
  bCtx.fillText('AVAILABLE CASH: $47.50', 54, 442);
  const billsTexture = track(configureTexture(bCanvas, aniso));

  // 8. OCTOBER 2013 Wall Calendar
  const [calCanvas, calCtx] = makeCanvas(256, 320);
  calCtx.fillStyle = '#ece8df';
  calCtx.fillRect(0, 0, 256, 320);
  calCtx.fillStyle = '#7f2424';
  calCtx.fillRect(0, 0, 256, 72);
  calCtx.fillStyle = '#f5f2ea';
  calCtx.font = 'bold 26px monospace';
  calCtx.fillText('OCTOBER 2013', 28, 46);
  calCtx.fillStyle = '#222426';
  calCtx.font = 'bold 14px monospace';
  calCtx.fillText('S  M  T  W  T  F  S', 22, 104);
  let day = 1;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 7; col++) {
      if (row === 0 && col < 2) continue;
      if (day > 31) break;
      const dx = 20 + col * 32;
      const dy = 136 + row * 34;
      calCtx.fillStyle = day === 18 ? '#9e1c1c' : '#26282b';
      calCtx.fillText(String(day).padStart(2, ' '), dx, dy);
      if (day < 18) {
        calCtx.strokeStyle = 'rgba(130,30,30,0.55)';
        calCtx.lineWidth = 2;
        calCtx.beginPath();
        calCtx.moveTo(dx, dy - 12);
        calCtx.lineTo(dx + 18, dy + 2);
        calCtx.stroke();
      } else if (day === 18) {
        calCtx.strokeStyle = '#9e1c1c';
        calCtx.lineWidth = 2.5;
        calCtx.beginPath();
        calCtx.arc(dx + 10, dy - 5, 13, 0, Math.PI * 2);
        calCtx.stroke();
      }
      day++;
    }
  }
  const calendarTexture = track(configureTexture(calCanvas, aniso));

  // 9. 2013 Archived Internet Forum Monitor Screen (strictly fictional, zero real-world ritual instructions)
  const [fCanvas, fCtx] = makeCanvas(512, 320);
  fCtx.fillStyle = '#121820';
  fCtx.fillRect(0, 0, 512, 320);
  // Browser chrome
  fCtx.fillStyle = '#26303d';
  fCtx.fillRect(0, 0, 512, 34);
  fCtx.fillStyle = '#151c24';
  fCtx.fillRect(82, 7, 380, 20);
  fCtx.fillStyle = '#8fa4bd';
  fCtx.font = '11px monospace';
  fCtx.fillText('http://archive.pinecrest-board.local/thread-409', 92, 21);
  // Forum header
  fCtx.fillStyle = '#1a2533';
  fCtx.fillRect(14, 46, 484, 38);
  fCtx.fillStyle = '#d7e2ec';
  fCtx.font = 'bold 16px monospace';
  fCtx.fillText('NIGHT ROADS ARCHIVE · OCT 2013', 26, 70);
  // Thread post
  fCtx.fillStyle = '#161e28';
  fCtx.fillRect(14, 94, 484, 198);
  fCtx.strokeStyle = '#2d3f54';
  fCtx.strokeRect(14, 94, 484, 198);
  fCtx.fillStyle = '#e5a853';
  fCtx.font = 'bold 14px monospace';
  fCtx.fillText('RE: The Unmarked Timber Stretch (Urban Legend)', 26, 118);
  fCtx.fillStyle = '#b9c7d6';
  fCtx.font = '13px monospace';
  const lines = [
    'Posted Oct 2013 by @mill_nightwatch (Archived):',
    '',
    'Old-timers around the county line still talk about',
    'an unmarked eleven-mile forest road that appears',
    'in heavy autumn rain when you have nothing left.',
    '',
    'Nobody agrees if it is real or just exhaustion.',
    'They only say: bring a full tank, keep your eyes',
    'ahead, and do not step outside once the trees close.',
  ];
  lines.forEach((line, idx) => {
    fCtx.fillText(line, 26, 142 + idx * 17);
  });
  const forumScreenTexture = track(configureTexture(fCanvas, aniso));

  // 10. Dimmed standby desktop screen (when forum closed)
  const [dCanvas, dCtx] = makeCanvas(256, 160);
  const dg = dCtx.createLinearGradient(0, 0, 0, 160);
  dg.addColorStop(0, '#0c1118');
  dg.addColorStop(1, '#141d26');
  dCtx.fillStyle = dg;
  dCtx.fillRect(0, 0, 256, 160);
  dCtx.fillStyle = '#1c2836';
  dCtx.fillRect(0, 142, 256, 18);
  dCtx.fillStyle = '#4e6378';
  dCtx.font = '10px monospace';
  dCtx.fillText('OCT 18 2013 · 22:41', 142, 155);
  const desktopDimTexture = track(configureTexture(dCanvas, aniso));

  // 11. Illuminated Pinecrest Fuel & Mart Gas Station Sign
  const [stCanvas, stCtx] = makeCanvas(512, 160);
  stCtx.fillStyle = '#132620';
  stCtx.fillRect(0, 0, 512, 160);
  stCtx.strokeStyle = '#d49a45';
  stCtx.lineWidth = 8;
  stCtx.strokeRect(8, 8, 496, 144);
  stCtx.fillStyle = '#f4ebd4';
  stCtx.font = 'bold 42px monospace';
  stCtx.fillText('PINECREST FUEL', 54, 72);
  stCtx.fillStyle = '#f0a742';
  stCtx.font = 'bold 30px monospace';
  stCtx.fillText('24H MART  ·  $0.90 / L', 62, 124);
  const stationSignTexture = track(configureTexture(stCanvas, aniso));

  // 12. County Route 11 Outskirts Sign
  const [hwCanvas, hwCtx] = makeCanvas(512, 256);
  hwCtx.fillStyle = '#153b27';
  hwCtx.fillRect(0, 0, 512, 256);
  hwCtx.strokeStyle = '#e5ece8';
  hwCtx.lineWidth = 10;
  hwCtx.strokeRect(12, 12, 488, 232);
  hwCtx.fillStyle = '#f1f5f2';
  hwCtx.font = 'bold 40px monospace';
  hwCtx.fillText('COUNTY LINE AHEAD', 48, 86);
  hwCtx.font = 'bold 34px monospace';
  hwCtx.fillStyle = '#e6c88a';
  hwCtx.fillText('TIMBER ROUTE 11', 84, 148);
  hwCtx.font = '22px monospace';
  hwCtx.fillStyle = '#d1dcd5';
  hwCtx.fillText('NO SERVICES BEYOND THIS POINT', 48, 204);
  const highwaySignTexture = track(configureTexture(hwCanvas, aniso));

  // 13. Faded Family Photograph
  const [phCanvas, phCtx] = makeCanvas(256, 256);
  const pg = phCtx.createLinearGradient(0, 0, 0, 256);
  pg.addColorStop(0, '#c8b698');
  pg.addColorStop(0.55, '#9d8a70');
  pg.addColorStop(1, '#5d4f3d');
  phCtx.fillStyle = pg;
  phCtx.fillRect(0, 0, 256, 256);
  // Warm silhouettes of two smiling figures in autumn light
  phCtx.fillStyle = '#3c3024';
  phCtx.beginPath();
  phCtx.arc(98, 112, 24, 0, Math.PI * 2);
  phCtx.arc(158, 122, 21, 0, Math.PI * 2);
  phCtx.fill();
  phCtx.fillRect(72, 138, 52, 82);
  phCtx.fillRect(136, 144, 46, 76);
  phCtx.strokeStyle = '#e8dfd0';
  phCtx.lineWidth = 14;
  phCtx.strokeRect(7, 7, 242, 242);
  const familyPhotoTexture = track(configureTexture(phCanvas, aniso));

  // 14. Soft radial contact shadow decal texture (works cleanly on both GPU & SwiftShader)
  const [shCanvas, shCtx] = makeCanvas(128, 128);
  const sg = shCtx.createRadialGradient(64, 64, 12, 64, 64, 62);
  sg.addColorStop(0, 'rgba(0,0,0,0.72)');
  sg.addColorStop(0.65, 'rgba(0,0,0,0.34)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  shCtx.fillStyle = sg;
  shCtx.fillRect(0, 0, 128, 128);
  const contactShadowTexture = track(configureTexture(shCanvas, aniso));

  return {
    plasterColor,
    plasterBump,
    woodFloorColor,
    woodFloorBump,
    concreteColor,
    concreteBump,
    corrugatedColor,
    corrugatedBump,
    sidingColor,
    sidingBump,
    asphaltColor,
    asphaltBump,
    billsTexture,
    calendarTexture,
    forumScreenTexture,
    desktopDimTexture,
    stationSignTexture,
    highwaySignTexture,
    familyPhotoTexture,
    contactShadowTexture,
    dispose: () => {
      for (const tex of all) {
        tex.dispose();
      }
    },
  };
}
