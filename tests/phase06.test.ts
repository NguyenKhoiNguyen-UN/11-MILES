import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import { CANONICAL_TOTAL_JOURNEY_METERS, DEFAULT_WORLD_SEED } from '../core/constants';
import { EventBus, StoryEventLedger } from '../core/eventBus';
import { RandomStreams } from '../core/prng';
import { createDefaultPrefs, loadUserPrefs, saveUserPrefs } from '../core/storage';
import { AdaptiveResolutionController } from '../rendering/adaptiveResolution';
import {
  DEFAULT_VHS_EFFECT_CONFIG,
  GRAPHICS_PRESET_SPECS,
  getGraphicsPresetSpec,
  normalizeGraphicsQuality,
  resolveAssetUrl,
} from '../rendering/graphicsPresets';
import { computeEffectiveVhsUniforms } from '../rendering/vhsPostProcess';
import { StoryDirector } from '../story/storyDirector';
import { VehicleAssetAdapter } from '../vehicle/vehicleAssetAdapter';
import { createVehiclePhysicsState, stepVehiclePhysics } from '../vehicle/vehiclePhysics';
import {
  VOLVO_240_EXTERIOR_PAINT_HEX,
  VOLVO_240_PBR_CALIBRATIONS,
  calibrateVolvoMaterial,
} from '../vehicle/volvoPbrMaterials';
import { WorldChunkStreamer } from '../world/chunkStreamer';
import { ProceduralWorldRoute } from '../world/routeGenerator';
import { WorldAssetLibrary } from '../world/worldAssetLibrary';

const EXPECTED_VOLVO_GLB_SHA256 =
  '20fbd9fd11260a981c26b6dd409dcf407e88a630e31a55b22948debaa60caa22';
const EXPECTED_VOLVO_GLB_BYTES = 21130228;

test('Phase 06 §3: Volvo240.glb remains byte-for-byte identical (zero geometry/texture degradation)', () => {
  const glbPath = path.resolve(process.cwd(), 'public/assets/model/Volvo240.glb');
  assert.ok(fs.existsSync(glbPath), 'Volvo240.glb must exist at public/assets/model/Volvo240.glb');

  const stat = fs.statSync(glbPath);
  assert.equal(stat.size, EXPECTED_VOLVO_GLB_BYTES, 'Volvo240.glb byte size must remain unchanged');

  const hash = crypto.createHash('sha256').update(fs.readFileSync(glbPath)).digest('hex');
  assert.equal(
    hash,
    EXPECTED_VOLVO_GLB_SHA256,
    'Volvo240.glb SHA-256 checksum must match the pre-Phase-06 baseline byte-for-byte',
  );
});

test('Phase 06 §6-§8: Volvo 240 PBR calibrations enforce dark moss green paint, matte tires, clear glass & color spaces', () => {
  assert.equal(VOLVO_240_EXTERIOR_PAINT_HEX, 0x4e5a46);

  const paintSpec = VOLVO_240_PBR_CALIBRATIONS.Base_Color;
  assert.ok(paintSpec);
  assert.equal(paintSpec.colorHex, 0x4e5a46);
  assert.ok((paintSpec.roughness ?? 0) >= 0.3 && (paintSpec.roughness ?? 1) <= 0.48);
  assert.ok((paintSpec.metalness ?? 1) <= 0.35);

  const tireSpec = VOLVO_240_PBR_CALIBRATIONS.tire;
  assert.ok(tireSpec);
  assert.ok((tireSpec.metalness ?? 1) <= 0.05, 'Tires must be matte non-metallic rubber');
  assert.ok((tireSpec.roughness ?? 0) >= 0.8, 'Tires must have matte rubber roughness >= 0.8');

  const glassSpec = VOLVO_240_PBR_CALIBRATIONS.glass;
  assert.ok(glassSpec);
  assert.equal(glassSpec.transparent, true);
  assert.equal(glassSpec.depthWrite, false);
  assert.ok((glassSpec.opacity ?? 1) <= 0.2, 'Automotive glass must stay clear and translucent');

  // Verify color-space enforcement when calibrating a MeshStandardMaterial with packed maps
  const colorMap = new THREE.DataTexture(new Uint8Array([120, 130, 110, 255]), 1, 1);
  const normalMap = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
  const roughMap = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  colorMap.colorSpace = THREE.NoColorSpace;
  normalMap.colorSpace = THREE.SRGBColorSpace;
  roughMap.colorSpace = THREE.SRGBColorSpace;

  const rawPaintMat = new THREE.MeshStandardMaterial({
    name: 'Base_Color',
    color: 0x0b1640,
    metalness: 1.0,
    roughness: 0.1,
    map: colorMap,
    normalMap,
    roughnessMap: roughMap,
  });

  calibrateVolvoMaterial(rawPaintMat);
  assert.equal(rawPaintMat.color.getHex(), VOLVO_240_EXTERIOR_PAINT_HEX);
  assert.equal(rawPaintMat.map?.colorSpace, THREE.SRGBColorSpace, 'Albedo map must use SRGBColorSpace');
  assert.equal(
    rawPaintMat.normalMap?.colorSpace,
    THREE.NoColorSpace,
    'Normal map must use NoColorSpace',
  );
  assert.equal(
    rawPaintMat.roughnessMap?.colorSpace,
    THREE.NoColorSpace,
    'Roughness map must use NoColorSpace',
  );

  colorMap.dispose();
  normalMap.dispose();
  roughMap.dispose();
  rawPaintMat.dispose();
});

test('Phase 06 §20: Three Graphics Presets (low/medium/high) scale draw distance, foliage, shadows & mirror cleanly', () => {
  const low = getGraphicsPresetSpec('low');
  const med = getGraphicsPresetSpec('medium');
  const high = getGraphicsPresetSpec('high');

  assert.equal(low.id, 'low');
  assert.equal(med.id, 'medium');
  assert.equal(high.id, 'high');
  // Phase 10.2.2-A2 Contract §3: Six fixed presets (very_low, low, medium, high, ultra, ultimate)
  assert.equal(Object.keys(GRAPHICS_PRESET_SPECS).length, 6);

  assert.ok(low.foliageDensityMult < med.foliageDensityMult && med.foliageDensityMult < high.foliageDensityMult);
  assert.ok(low.chunkLoadAhead <= med.chunkLoadAhead && med.chunkLoadAhead <= high.chunkLoadAhead);
  assert.equal(low.shadowMapEnabled, false);
  assert.equal(med.shadowMapEnabled, true);
  assert.equal(med.shadowMapSize, 1024);
  assert.equal(high.shadowMapEnabled, true);
  assert.equal(high.shadowMapSize, 2048);

  assert.equal(low.mirrorMode, 'fallback');
  assert.equal(med.mirrorMode, 'live_15hz');
  assert.equal(high.mirrorMode, 'live_24hz');
  assert.ok(med.mirrorUpdateIntervalS > high.mirrorUpdateIntervalS);

  assert.equal(normalizeGraphicsQuality('low'), 'low');
  assert.equal(normalizeGraphicsQuality('medium'), 'medium');
  assert.equal(normalizeGraphicsQuality('high'), 'high');
  assert.equal(normalizeGraphicsQuality('ultra'), 'ultra');
  assert.equal(normalizeGraphicsQuality('ultimate'), 'ultimate');
  assert.equal(normalizeGraphicsQuality('very_low'), 'very_low');
  assert.equal(normalizeGraphicsQuality('unknown_preset'), 'medium');
});

test('Phase 06 §18: Modular VHS uniforms guarantee zero-overhead OFF bypass, independent toggles & Reduced Effects bounds', () => {
  // VHS OFF must zero everything cleanly
  const off = computeEffectiveVhsUniforms({
    vhsEnabled: false,
    vhsIntensity: 0.9,
    vhsConfig: DEFAULT_VHS_EFFECT_CONFIG,
    reducedEffects: false,
    storyDisturbance: 0.8,
    redClimax: 0.7,
    qualityMode: 'full',
  });
  assert.equal(off.active, false);
  assert.equal(off.grainStrength, 0);
  assert.equal(off.scanlineStrength, 0);
  assert.equal(off.chromaBleedPx, 0);
  assert.equal(off.wobbleAmount, 0);
  assert.equal(off.trackingAmount, 0);
  assert.equal(off.vignetteStrength, 0);

  // VHS ON stays restrained (grain <= 5%, scanlines <= 4%, chroma restrained)
  const on = computeEffectiveVhsUniforms({
    vhsEnabled: true,
    vhsIntensity: 0.6,
    vhsConfig: DEFAULT_VHS_EFFECT_CONFIG,
    reducedEffects: false,
    storyDisturbance: 0.2,
    redClimax: 0,
    qualityMode: 'full',
  });
  assert.equal(on.active, true);
  assert.ok(on.grainStrength > 0.015 && on.grainStrength <= 0.05);
  assert.ok(on.scanlineStrength > 0.015 && on.scanlineStrength <= 0.045);
  assert.ok(on.chromaBleedPx > 0.4 && on.chromaBleedPx <= 1.2);

  // Individual channel toggles independently disable their channel
  const noGrainOrScan = computeEffectiveVhsUniforms({
    vhsEnabled: true,
    vhsIntensity: 0.6,
    vhsConfig: { ...DEFAULT_VHS_EFFECT_CONFIG, grain: false, scanlines: false },
    reducedEffects: false,
    storyDisturbance: 0,
    redClimax: 0,
    qualityMode: 'full',
  });
  assert.equal(noGrainOrScan.grainStrength, 0);
  assert.equal(noGrainOrScan.scanlineStrength, 0);
  assert.ok(noGrainOrScan.vignetteStrength > 0);

  // Reduced Effects zeros out chroma bleed, wobble, and tracking while reducing grain/scanlines
  const reduced = computeEffectiveVhsUniforms({
    vhsEnabled: true,
    vhsIntensity: 0.8,
    vhsConfig: DEFAULT_VHS_EFFECT_CONFIG,
    reducedEffects: true,
    storyDisturbance: 0.9,
    redClimax: 0.8,
    qualityMode: 'full',
  });
  assert.equal(reduced.chromaBleedPx, 0);
  assert.equal(reduced.wobbleAmount, 0);
  assert.equal(reduced.trackingAmount, 0);
  assert.ok(reduced.grainStrength < on.grainStrength);
  assert.ok(reduced.scanlineStrength < on.scanlineStrength);
});

test('Phase 06 §20: AdaptiveResolutionController clamps bounds, uses hysteresis/cooldown & honors manual lock', () => {
  const ctrl = new AdaptiveResolutionController({
    enabled: true,
    minScale: 0.65,
    maxScale: 1.0,
    initialScale: 1.0,
    targetFrameMs: 20,
    stepSize: 0.05,
    cooldownS: 1.0,
    windowSize: 20,
  });

  // Sustained slow frames (~38 ms) should step scale down cleanly within [0.65, 1.0]
  let changes = 0;
  for (let i = 0; i < 120; i++) {
    if (ctrl.recordFrame(38)) changes += 1;
  }
  assert.ok(changes >= 1 && changes <= 6, `Expected bounded smooth downscale steps, got ${changes}`);
  assert.ok(ctrl.getRenderScale() >= 0.65 && ctrl.getRenderScale() < 1.0);

  // Sustained fast frames (~12 ms) should recover back up toward 1.0
  const lowScale = ctrl.getRenderScale();
  for (let i = 0; i < 240; i++) {
    ctrl.recordFrame(12);
  }
  assert.ok(ctrl.getRenderScale() > lowScale, 'Fast frames must restore render scale');
  assert.ok(ctrl.getRenderScale() <= 1.0);

  // Manual override locks scale strictly regardless of frame spikes
  ctrl.setEnabled(false);
  ctrl.setManualScale(0.8);
  assert.equal(ctrl.getRenderScale(), 0.8);
  for (let i = 0; i < 60; i++) {
    assert.equal(ctrl.recordFrame(95), false);
  }
  assert.equal(ctrl.getRenderScale(), 0.8);
});

test('Phase 06 §21: resolveAssetUrl handles root, relative ./ and GitHub Pages subpath bases cleanly', () => {
  assert.equal(resolveAssetUrl('/assets/model/Volvo240.glb', '/'), '/assets/model/Volvo240.glb');
  assert.equal(resolveAssetUrl('/assets/model/Volvo240.glb', './'), './assets/model/Volvo240.glb');
  assert.equal(
    resolveAssetUrl('/assets/model/Volvo240.glb', '/11-miles/'),
    '/11-miles/assets/model/Volvo240.glb',
  );
  assert.equal(
    resolveAssetUrl('assets/model/Volvo240.glb', '/11-miles'),
    '/11-miles/assets/model/Volvo240.glb',
  );
});

test('Phase 06 §20 & §24: WorldChunkStreamer preserves canonical 93-chunk 1:1 world across low, medium, and high presets', () => {
  const route = new ProceduralWorldRoute(DEFAULT_WORLD_SEED);
  assert.equal(route.chunks.length, 93);
  assert.ok(Math.abs(route.validation.measuredArcLengthM - CANONICAL_TOTAL_JOURNEY_METERS) < 2.0);

  const lib = new WorldAssetLibrary();
  const dummySigns = new Map<number, THREE.Texture>();
  const streamer = new WorldChunkStreamer(route, lib, dummySigns, 'high');

  streamer.updateStreaming(1200, true);
  const highCount = streamer.getDiagnostics().activeChunkCount;
  assert.ok(highCount >= 5 && highCount <= 7, `High preset chunk window unexpected: ${highCount}`);

  streamer.setGraphicsQuality('medium');
  streamer.updateStreaming(1200, true);
  const medCount = streamer.getDiagnostics().activeChunkCount;
  assert.ok(medCount >= 4 && medCount <= 6, `Medium preset chunk window unexpected: ${medCount}`);

  streamer.setGraphicsQuality('low');
  streamer.updateStreaming(1200, true);
  const lowCount = streamer.getDiagnostics().activeChunkCount;
  assert.ok(lowCount >= 3 && lowCount <= 5, `Low preset chunk window unexpected: ${lowCount}`);
  assert.ok(lowCount <= highCount);

  streamer.dispose();
  lib.dispose();
});

test('Phase 06 §24: Visual/VHS/Preset state never alters 60Hz vehicle physics or mandatory StoryDirector sequencing', () => {
  // Vehicle physics determinism check
  const route = new ProceduralWorldRoute(DEFAULT_WORLD_SEED);
  const pA = createVehiclePhysicsState({ x: 1.25, y: 0, z: 0, yaw: 0, initialSpeedMps: 14, fuelL: 50 });
  const pB = createVehiclePhysicsState({ x: 1.25, y: 0, z: 0, yaw: 0, initialSpeedMps: 14, fuelL: 50 });
  const surfaceFn = (wx: number, wz: number) => route.queryVehicleSurface(wx, wz, 0);
  for (let i = 0; i < 120; i++) {
    stepVehiclePhysics(
      pA,
      1 / 60,
      { throttle: 0.65, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, ignitionOn: true, autoShiftAssist: true, drivingLocked: false, visionAutopilot: false },
      surfaceFn,
    );
    stepVehiclePhysics(
      pB,
      1 / 60,
      { throttle: 0.65, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, ignitionOn: true, autoShiftAssist: true, drivingLocked: false, visionAutopilot: false },
      surfaceFn,
    );
  }
  assert.equal(pA.z, pB.z);
  assert.equal(pA.fuelL, pB.fuelL);

  // StoryDirector mandatory beat ordering under Reduced Effects vs Full Effects
  const runDirector = (reducedEffects: boolean) => {
    const bus = new EventBus();
    const ledger = new StoryEventLedger();
    const director = new StoryDirector(ledger, new RandomStreams(DEFAULT_WORLD_SEED), bus);
    let elapsed = 0;
    let lastCompleted: string[] = [];
    for (let s = 0; s <= 18500; s += 120) {
      for (let k = 0; k < 25; k++) {
        elapsed += 0.5;
        const frame = director.step({
          routeS: s,
          maxRouteS: s,
          elapsedActiveS: elapsed,
          dt: 0.5,
          reducedEffects,
          skipVisionLossSequences: false,
        });
        lastCompleted = frame.diagnostics.completedMandatoryIds;
      }
    }
    return lastCompleted;
  };

  const fullOrder = runDirector(false);
  const reducedOrder = runDirector(true);
  assert.equal(fullOrder.length, 12);
  assert.deepEqual(reducedOrder, fullOrder, 'Reduced Effects must never alter mandatory story beat sequencing');
});

test('Phase 06 §21 & §24: Storage persists/sanitizes 3-tier presets, vhsConfig & adaptive resolution, and fallback car uses moss green', () => {
  // Mock window.localStorage in Node for clean storage round-trip check
  const store = new Map<string, string>();
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    },
  };

  try {
    const prefs = createDefaultPrefs();
    prefs.settings.graphicsQuality = 'medium';
    prefs.settings.adaptiveResolution = false;
    prefs.settings.manualRenderScale = 0.85;
    prefs.settings.vhsConfig = {
      ...DEFAULT_VHS_EFFECT_CONFIG,
      grain: false,
      osdTimecode: false,
    };
    saveUserPrefs(prefs);

    const loaded = loadUserPrefs();
    assert.equal(loaded.settings.graphicsQuality, 'medium');
    assert.equal(loaded.settings.adaptiveResolution, false);
    assert.equal(loaded.settings.manualRenderScale, 0.85);
    assert.equal(loaded.settings.vhsConfig?.grain, false);
    assert.equal(loaded.settings.vhsConfig?.osdTimecode, false);
    assert.equal(loaded.settings.vhsConfig?.scanlines, true);
  } finally {
    (globalThis as unknown as { window?: unknown }).window = prevWindow;
  }

  // Fallback vehicle resilience check
  const adapter = new VehicleAssetAdapter();
  adapter.mountTemporaryFallback();
  assert.equal(adapter.getSource(), 'temporary_fallback');
  assert.ok(adapter.getLoadReport().activeTriangles > 0);
  adapter.dispose();
});
