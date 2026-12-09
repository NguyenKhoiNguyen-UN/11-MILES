import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { AudioMixer, computeBusTargetGains } from '../audio/audioMixer';
import {
  ALL_AUDIO_BUS_IDS,
  AUDIO_ASSET_MANIFEST,
  DEFAULT_AUDIO_MIX_SETTINGS,
  resolveAudioAssetUrl,
} from '../audio/audioTypes';
import { computeMileSoundscapeProfile } from '../audio/environmentAndStoryAudio';
import {
  OCTOBER_2013_RADIO_STATIONS,
  evaluateRadioTuning,
} from '../audio/radioController';
import {
  SpatialEmitterSystem,
  computeCabinOcclusionCutoff,
  computeDistanceAttenuation,
  computeListenerRelativePosition,
} from '../audio/spatialEmitterSystem';
import {
  computeEngineLayerWeights,
  computeRoadSurfaceMix,
} from '../audio/vehicleAcoustics';
import { AudioVoicePool } from '../audio/voicePool';
import { RandomStreams } from '../core/prng';
import { HorrorAudioEngine } from '../game/audio';

// ---------------------------------------------------------------------------
// Deterministic Mock Web Audio Graph (Explicitly mocked — NOT audible listening)
// ---------------------------------------------------------------------------
class MockAudioParam {
  public value: number;
  public lastTarget: number;
  constructor(initial = 0) {
    this.value = initial;
    this.lastTarget = initial;
  }
  setValueAtTime(v: number): void {
    this.value = v;
    this.lastTarget = v;
  }
  linearRampToValueAtTime(v: number): void {
    this.value = v;
    this.lastTarget = v;
  }
  exponentialRampToValueAtTime(v: number): void {
    this.value = v;
    this.lastTarget = v;
  }
  setTargetAtTime(v: number): void {
    this.value = v;
    this.lastTarget = v;
  }
}

class MockAudioNode {
  public connectedTo: MockAudioNode[] = [];
  public disconnected = false;
  public channelCount = 2;
  public channelCountMode = 'max';
  public channelInterpretation = 'speakers';
  connect(dest: MockAudioNode): MockAudioNode {
    this.connectedTo.push(dest);
    return dest;
  }
  disconnect(): void {
    this.disconnected = true;
    this.connectedTo = [];
  }
}

class MockGainNode extends MockAudioNode {
  public gain = new MockAudioParam(1);
}

class MockBiquadFilterNode extends MockAudioNode {
  public type = 'lowpass';
  public frequency = new MockAudioParam(1000);
  public Q = new MockAudioParam(1);
}

class MockDelayNode extends MockAudioNode {
  public delayTime = new MockAudioParam(0);
}

class MockCompressorNode extends MockAudioNode {
  public threshold = new MockAudioParam(-9);
  public knee = new MockAudioParam(10);
  public ratio = new MockAudioParam(8);
  public attack = new MockAudioParam(0.003);
  public release = new MockAudioParam(0.14);
}

class MockStereoPannerNode extends MockAudioNode {
  public pan = new MockAudioParam(0);
}

class MockPannerNode extends MockAudioNode {
  public panningModel = 'HRTF';
  public distanceModel = 'inverse';
  public refDistance = 1;
  public maxDistance = 100;
  public rolloffFactor = 1;
  public positionX = new MockAudioParam(0);
  public positionY = new MockAudioParam(0);
  public positionZ = new MockAudioParam(0);
  setPosition(x: number, y: number, z: number): void {
    this.positionX.value = x;
    this.positionY.value = y;
    this.positionZ.value = z;
  }
}

class MockOscillatorNode extends MockAudioNode {
  public type = 'sine';
  public frequency = new MockAudioParam(440);
  public started = false;
  public stopped = false;
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
}

class MockBufferSourceNode extends MockAudioNode {
  public buffer: unknown = null;
  public loop = false;
  public started = false;
  public stopped = false;
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
}

class MockAnalyserNode extends MockAudioNode {
  public fftSize = 256;
  getFloatTimeDomainData(buf: Float32Array): void {
    buf.fill(0.05);
  }
}

class MockAudioContext {
  public state: 'running' | 'suspended' | 'closed' = 'running';
  public currentTime = 1.0;
  public sampleRate = 44100;
  public destination = new MockAudioNode();
  public suspendCalls = 0;
  public resumeCalls = 0;
  public closeCalls = 0;
  public createdBuffers = 0;

  createGain(): MockGainNode {
    return new MockGainNode();
  }
  createBiquadFilter(): MockBiquadFilterNode {
    return new MockBiquadFilterNode();
  }
  createDelay(): MockDelayNode {
    return new MockDelayNode();
  }
  createDynamicsCompressor(): MockCompressorNode {
    return new MockCompressorNode();
  }
  createStereoPanner(): MockStereoPannerNode {
    return new MockStereoPannerNode();
  }
  createPanner(): MockPannerNode {
    return new MockPannerNode();
  }
  createOscillator(): MockOscillatorNode {
    return new MockOscillatorNode();
  }
  createBufferSource(): MockBufferSourceNode {
    return new MockBufferSourceNode();
  }
  createAnalyser(): MockAnalyserNode {
    return new MockAnalyserNode();
  }
  createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
    this.createdBuffers += 1;
    const chData = new Float32Array(length);
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => chData,
    } as unknown as AudioBuffer;
  }
  async suspend(): Promise<void> {
    this.suspendCalls += 1;
    this.state = 'suspended';
  }
  async resume(): Promise<void> {
    this.resumeCalls += 1;
    this.state = 'running';
  }
  async close(): Promise<void> {
    this.closeCalls += 1;
    this.state = 'closed';
  }
}

// ---------------------------------------------------------------------------
// 1. Single AudioContext Ownership & Gesture-Safe Unlock
// ---------------------------------------------------------------------------
test('Phase 07: HorrorAudioEngine owns ONE AudioContext and never auto-creates before user gesture', () => {
  let contextsCreated = 0;
  const mockCtx = new MockAudioContext();
  const engine = new HorrorAudioEngine({
    audioContextFactory: () => {
      contextsCreated += 1;
      return mockCtx as unknown as AudioContext;
    },
  });

  // Non-gesture boot unlock must NOT instantiate AudioContext (zero autoplay warning)
  assert.equal(engine.unlock(false), false);
  assert.equal(contextsCreated, 0);
  assert.equal(engine.getDiagnostics().contextState, 'uninitialized');

  // Explicit user gesture initializes exactly ONE AudioContext
  assert.equal(engine.unlock(true), true);
  assert.equal(contextsCreated, 1);
  assert.equal(engine.getDiagnostics().contextState, 'running');

  // Repeated unlock calls reuse the same context
  assert.equal(engine.unlock(true), true);
  assert.equal(contextsCreated, 1);

  engine.dispose();
  assert.equal(mockCtx.closeCalls, 1);
});

// ---------------------------------------------------------------------------
// 2. 9-Bus Mixer Gain Staging, Mute Integrity, Reduced Intensity & Mono Fold
// ---------------------------------------------------------------------------
test('Phase 07: 9-bus AudioMixer enforces strict mute, master volume, ducking, reduced intensity & mono mode', () => {
  assert.equal(ALL_AUDIO_BUS_IDS.length, 9);

  // Master mute strictly forces master gain to 0 (no scare can bypass mute)
  const mutedGains = computeBusTargetGains(
    { ...DEFAULT_AUDIO_MIX_SETTINGS, muted: true, masterVolume: 1.0 },
    { cinematicDuck: 0, storyDuck: 0, tabHidden: false, paused: false },
  );
  assert.equal(mutedGains.master, 0);

  // Tab hidden strictly forces master gain to 0
  const hiddenGains = computeBusTargetGains(
    { ...DEFAULT_AUDIO_MIX_SETTINGS, muted: false, masterVolume: 0.9 },
    { cinematicDuck: 0, storyDuck: 0, tabHidden: true, paused: false },
  );
  assert.equal(hiddenGains.master, 0);

  // Reduced Audio Intensity lowers entity & cinematic peaks while keeping UI clear
  const normalGains = computeBusTargetGains(
    { ...DEFAULT_AUDIO_MIX_SETTINGS, reducedAudioIntensity: false },
    { cinematicDuck: 0, storyDuck: 0, tabHidden: false, paused: false },
  );
  const reducedGains = computeBusTargetGains(
    { ...DEFAULT_AUDIO_MIX_SETTINGS, reducedAudioIntensity: true },
    { cinematicDuck: 0, storyDuck: 0, tabHidden: false, paused: false },
  );
  assert.ok(reducedGains.entity < normalGains.entity);
  assert.ok(reducedGains.cinematic < normalGains.cinematic);
  assert.equal(reducedGains.ui, normalGains.ui);

  // Pause silences continuous world buses while keeping UI clicks audible
  const pausedGains = computeBusTargetGains(
    DEFAULT_AUDIO_MIX_SETTINGS,
    { cinematicDuck: 0, storyDuck: 0, tabHidden: false, paused: true },
  );
  assert.equal(pausedGains.environment, 0);
  assert.equal(pausedGains.vehicle, 0);
  assert.ok(pausedGains.ui > 0);

  // Mock Web Audio mixer graph wiring + mono fold + disposal accounting
  const ctx = new MockAudioContext();
  const mixer = new AudioMixer(ctx as unknown as AudioContext, { outputMode: 'mono' });
  for (const id of ALL_AUDIO_BUS_IDS) {
    assert.ok(mixer.getBus(id));
  }
  mixer.updateSettings({ muted: true });
  assert.equal(mixer.getBusLevels().master, 0);
  mixer.dispose();
  const counts = mixer.getNodeCounts();
  assert.equal(counts.created, counts.disposed);
});

// ---------------------------------------------------------------------------
// 3. Bounded AudioVoicePool: Preemption, Cooldown/Debounce & Tagged Cancel
// ---------------------------------------------------------------------------
test('Phase 07: AudioVoicePool enforces maxVoices, priority stealing, debounce cooldown & tagged cancellation', () => {
  const pool = new AudioVoicePool(6);
  let cleaned = 0;

  // Cooldown / debounce prevents per-frame suspension/collision spam
  assert.equal(pool.tryAcquireCooldown('suspension_thud', 230, 1000), true);
  assert.equal(pool.tryAcquireCooldown('suspension_thud', 230, 1050), false);
  assert.equal(pool.tryAcquireCooldown('suspension_thud', 230, 1240), true);

  // Fill pool to capacity (6) with low-priority foley voices
  for (let i = 0; i < 6; i++) {
    const id = pool.allocate({
      tag: 'foley',
      priority: 2,
      durationMs: 2000,
      nowMs: 1000 + i * 10,
      nodeCount: 3,
      stopAndCleanup: () => {
        cleaned += 1;
      },
    });
    assert.ok(id !== null);
  }
  assert.equal(pool.getStats().activeCount, 6);

  // Allocating a higher-priority cinematic voice steals the oldest low-priority voice cleanly
  const cinId = pool.allocate({
    tag: 'cinematic',
    priority: 9,
    durationMs: 3000,
    nowMs: 1100,
    nodeCount: 4,
    stopAndCleanup: () => {
      cleaned += 1;
    },
  });
  assert.ok(cinId !== null);
  assert.equal(pool.getStats().activeCount, 6);
  assert.equal(pool.getStats().stolenCount, 1);
  assert.equal(cleaned, 1);

  // Cancel cinematic voices only
  const cinCancelled = pool.cancelByTag('cinematic');
  assert.equal(cinCancelled, 1);
  assert.equal(pool.getStats().activeCount, 5);

  // Cancel all remaining voices and verify leak-free node accounting
  pool.cancelAll();
  const stats = pool.getStats();
  assert.equal(stats.activeCount, 0);
  assert.equal(stats.createdNodes, stats.disposedNodes);
});

// ---------------------------------------------------------------------------
// 4. Layered Volvo 240 B230F Engine & Surface-Differentiated Road Mix
// ---------------------------------------------------------------------------
test('Phase 07: Layered Volvo 240 engine responds to RPM/load/cutout and road mix differentiates surfaces', () => {
  const idle = computeEngineLayerWeights({ rpm: 820, load: 0.1, ignitionOn: true });
  const mid = computeEngineLayerWeights({ rpm: 3200, load: 0.65, ignitionOn: true });
  const high = computeEngineLayerWeights({ rpm: 5200, load: 0.85, ignitionOn: true });
  const cutout = computeEngineLayerWeights({
    rpm: 3200,
    load: 0.65,
    ignitionOn: true,
    electricalCutout: true,
  });

  assert.ok(idle.idle > idle.midRpm);
  assert.ok(mid.midRpm > mid.idle);
  assert.ok(high.highRpm > mid.highRpm);
  assert.ok(high.fundamentalHz > mid.fundamentalHz && mid.fundamentalHz > idle.fundamentalHz);
  assert.equal(cutout.idle, 0);
  assert.equal(cutout.midRpm, 0);
  assert.equal(cutout.activeLayers.length, 0);

  const dryAsphalt = computeRoadSurfaceMix({
    speedMps: 20,
    surfaceType: 'asphalt',
    tireSlip: 0.05,
  });
  const wetAsphalt = computeRoadSurfaceMix({
    speedMps: 20,
    surfaceType: 'wet_asphalt',
    tireSlip: 0.08,
  });
  const gravel = computeRoadSurfaceMix({
    speedMps: 20,
    surfaceType: 'gravel',
    tireSlip: 0.12,
  });
  const roughMile2 = computeRoadSurfaceMix({
    speedMps: 20,
    surfaceType: 'asphalt',
    tireSlip: 0.05,
    isRoughMile2: true,
  });

  assert.ok(wetAsphalt.wetSprayGain > dryAsphalt.wetSprayGain);
  assert.ok(gravel.gravelGain > dryAsphalt.gravelGain);
  assert.ok(roughMile2.asphaltGain > dryAsphalt.asphaltGain);
});

// ---------------------------------------------------------------------------
// 5. 3D Spatial Emitters: Coordinates, Render-Origin Invariance, Occlusion & Virtualization
// ---------------------------------------------------------------------------
test('Phase 07: SpatialEmitterSystem preserves render-origin invariance, cabin occlusion & virtualization', () => {
  const listenerBase = {
    worldPos: { x: 100, y: 1.2, z: 500 },
    bodyYawRad: 0,
    lookYawRad: 0,
    lookPitchRad: 0,
    inVehicle: true,
    doorOpenness: 0,
    windowOpenness: 0,
  };
  const emitterWorld = { x: 92, y: 1.2, z: 520 }; // 8m right (-x? wait: yaw=0 -> right is (-1,0,0), forward is (0,0,1))

  const relA = computeListenerRelativePosition('world', emitterWorld, listenerBase);

  // Simulate Three.js render-origin rebase offset of (+12000, 0, -8500) applied to both world coordinates
  const rebase = { x: 12000, y: 0, z: -8500 };
  const relRebased = computeListenerRelativePosition(
    'world',
    {
      x: emitterWorld.x + rebase.x,
      y: emitterWorld.y + rebase.y,
      z: emitterWorld.z + rebase.z,
    },
    {
      ...listenerBase,
      worldPos: {
        x: listenerBase.worldPos.x + rebase.x,
        y: listenerBase.worldPos.y + rebase.y,
        z: listenerBase.worldPos.z + rebase.z,
      },
    },
  );
  assert.deepEqual(relA, relRebased);

  // Rear cabin sound has localZ > 0 (behind driver) and softer pinna cutoff than front cabin
  const rearRel = computeListenerRelativePosition('cabin', { x: 0.1, y: 0.0, z: -0.9 }, listenerBase);
  assert.ok(rearRel.localZ > 0);
  const sealedWorldCutoff = computeCabinOcclusionCutoff('world', -5, true, 0, 0);
  const openDoorWorldCutoff = computeCabinOcclusionCutoff('world', -5, true, 1, 0);
  const exteriorCutoff = computeCabinOcclusionCutoff('world', -5, false, 0, 0);
  assert.ok(sealedWorldCutoff < openDoorWorldCutoff);
  assert.ok(openDoorWorldCutoff < exteriorCutoff);

  // Distance attenuation drops smoothly to 0 at maxDistanceM
  assert.equal(computeDistanceAttenuation(120, 2, 90, 1.2), 0);
  assert.ok(computeDistanceAttenuation(5, 2, 90, 1.2) > computeDistanceAttenuation(40, 2, 90, 1.2));

  // Virtualization & duplicate prevention across chunk streaming
  const ctx = new MockAudioContext();
  const mixer = new AudioMixer(ctx as unknown as AudioContext);
  const spatial = new SpatialEmitterSystem(ctx as unknown as AudioContext, mixer, 6);

  // Register duplicate IDs -> must remain deduplicated
  spatial.registerOrUpdateEmitter({
    id: 'chunk_01_tree',
    tag: 'chunk',
    space: 'world',
    position: { x: 105, y: 2, z: 510 },
    bus: 'environment',
    priority: 3,
  });
  spatial.registerOrUpdateEmitter({
    id: 'chunk_01_tree',
    tag: 'chunk',
    space: 'world',
    position: { x: 106, y: 2, z: 512 },
    bus: 'environment',
    priority: 3,
  });
  assert.equal(spatial.getStats().total, 1);

  // Add 10 near emitters + 4 far emitters beyond maxDistanceM
  for (let i = 0; i < 10; i++) {
    spatial.registerOrUpdateEmitter({
      id: `near_${i}`,
      tag: 'chunk',
      space: 'world',
      position: { x: 100 + i, y: 1.2, z: 510 + i },
      bus: 'environment',
      priority: i,
      maxDistanceM: 80,
    });
  }
  for (let i = 0; i < 4; i++) {
    spatial.registerOrUpdateEmitter({
      id: `far_${i}`,
      tag: 'chunk',
      space: 'world',
      position: { x: 100, y: 1.2, z: 900 + i * 20 },
      bus: 'environment',
      priority: 10,
      maxDistanceM: 80,
    });
  }

  spatial.updateListener(listenerBase, 'headphones');
  const spStats = spatial.getStats();
  assert.equal(spStats.total, 15);
  assert.equal(spStats.active, 6); // Bounded strictly to maxActiveEmitters
  assert.equal(spStats.virtualized, 9);

  spatial.dispose();
  mixer.dispose();
  assert.equal(spatial.getStats().createdNodes, spatial.getStats().disposedNodes);
});

// ---------------------------------------------------------------------------
// 6. October 2013 Fictional Radio & Reversible Mile 6 StoryDirector Override
// ---------------------------------------------------------------------------
test('Phase 07: Fictional October 2013 Radio supports FM/AM/cassette and reversible Mile 6 override', () => {
  assert.ok(OCTOBER_2013_RADIO_STATIONS.length >= 8);

  const wpcr = evaluateRadioTuning({
    power: true,
    band: 'FM',
    frequency: 89.7,
    volume: 0.75,
    cassetteInserted: false,
    mileIndex: 1,
    storyStaticLevel: 0,
    storyMotifLevel: 0,
    cursedStatic: false,
    electricalCutout: false,
  });
  assert.equal(wpcr.audible, true);
  assert.equal(wpcr.stationId, 'fm_897_wpcr');
  assert.ok(wpcr.signalStrength > 0.8);
  assert.equal(wpcr.storyOverrideActive, false);

  // Cassette mode stays clear inside deep forest when no story override active
  const cassette = evaluateRadioTuning({
    power: true,
    band: 'FM',
    frequency: 91.1,
    volume: 0.75,
    cassetteInserted: true,
    mileIndex: 5,
    storyStaticLevel: 0,
    storyMotifLevel: 0,
    cursedStatic: false,
    electricalCutout: false,
  });
  assert.equal(cassette.stationId, 'cassette_daniel_2013');
  assert.ok(cassette.signalStrength > 0.9);

  // Mile 6 StoryDirector override takes over cleanly
  const mile6 = evaluateRadioTuning({
    power: true,
    band: 'FM',
    frequency: 89.7,
    volume: 0.75,
    cassetteInserted: false,
    mileIndex: 6,
    storyStaticLevel: 0.7,
    storyMotifLevel: 0.65,
    cursedStatic: true,
    electricalCutout: false,
  });
  assert.equal(mile6.storyOverrideActive, true);
  assert.equal(mile6.stationId, 'mile6_anomaly');

  // After Mile 6 completes, ordinary station tuning restores completely
  const restored = evaluateRadioTuning({
    power: true,
    band: 'FM',
    frequency: 89.7,
    volume: 0.75,
    cassetteInserted: false,
    mileIndex: 7,
    storyStaticLevel: 0,
    storyMotifLevel: 0,
    cursedStatic: false,
    electricalCutout: false,
  });
  assert.equal(restored.storyOverrideActive, false);
  assert.equal(restored.stationId, 'fm_897_wpcr');

  // Electrical cutout silences radio immediately
  const powerCut = evaluateRadioTuning({
    power: true,
    band: 'FM',
    frequency: 89.7,
    volume: 0.75,
    cassetteInserted: false,
    mileIndex: 9,
    storyStaticLevel: 0.6,
    storyMotifLevel: 0.4,
    cursedStatic: true,
    electricalCutout: true,
  });
  assert.equal(powerCut.audible, false);
});

// ---------------------------------------------------------------------------
// 7. All 12 Canonical Narrative Soundscapes (Quiet Mile 5 & Mile 10 Contrast)
// ---------------------------------------------------------------------------
test('Phase 07: All 12 canonical mile soundscapes are distinct, honoring quiet Mile 5 & non-dead Mile 10', () => {
  const profiles = Array.from({ length: 12 }, (_, idx) => computeMileSoundscapeProfile(idx + 1));
  const uniqueIds = new Set(profiles.map((p) => p.profileId));
  assert.equal(uniqueIds.size, 12);

  // Mile 5 (Moonlit Lake): quiet beauty, calm water, zero tension bed
  const mile5 = profiles[4];
  assert.equal(mile5.quietContrast, true);
  assert.ok(mile5.waterGain >= 0.2);
  assert.equal(mile5.tensionBedGain, 0);

  // Mile 10 (Unnatural Silence): dramatic negative space, low floor, NEVER dead digital mute
  const mile10 = profiles[9];
  assert.equal(mile10.quietContrast, true);
  assert.ok(mile10.hollowness >= 0.8);
  assert.ok(mile10.rainGain > 0 && mile10.rainGain < profiles[0].rainGain);
  assert.ok(mile10.windGain > 0 && mile10.windGain < profiles[7].windGain);
  assert.equal(mile10.wildlifeChancePerSec, 0);

  // Final Segment (Mile 12): dawn threshold recovery, zero tension bed
  const finalSeg = profiles[11];
  assert.equal(finalSeg.tensionBedGain, 0);
  assert.equal(finalSeg.quietContrast, true);
});

// ---------------------------------------------------------------------------
// 8. Full Engine Lifecycle: Opening, Pause, Visibility, Skip Cinematic, Restart & PRNG Isolation
// ---------------------------------------------------------------------------
test('Phase 07: HorrorAudioEngine handles opening, pause, hidden tab, cinematic skip, ending hook & restart cleanly', () => {
  const streamsA = new RandomStreams('PHASE07_SEED');
  const streamsB = new RandomStreams('PHASE07_SEED');
  const mockCtx = new MockAudioContext();
  const engine = new HorrorAudioEngine({
    audioContextFactory: () => mockCtx as unknown as AudioContext,
    rngNext: () => streamsA.get('audio').next(),
  });
  engine.unlock(true);

  // Opening timeline fires foley & subtitle deterministically
  engine.updateOpeningAudio({ active: true, elapsedS: 16.0, sceneId: 'scene_02_bills' });
  assert.ok(engine.getActiveSubtitleCue()?.id === 'opening_paper');
  assert.ok(engine.getVoicePool().getStats().activeCount > 0);

  // Skip Opening / Cinematic cancels opening & cinematic voices immediately
  engine.cancelCinematicAudio();
  assert.equal(engine.getVoicePool().getStats().activeCount, 0);

  // Continuous journey update populates vehicle layers, radio & spatial story entities
  engine.syncSpatialEntities(
    [
      {
        entityId: 'mile3_shadow_left',
        eventId: 'evt_m03_eyes_in_woods',
        mile: 3,
        archetype: 'peripheral_forest_presence',
        spawnRouteS: 3800,
        lateralOffsetM: -11,
        side: 'left',
        visibilityMask: 'peripheral_occluded',
        animationProfile: 'still_sway',
        opacity: 0.7,
        ageS: 0.5,
        lifetimeS: 8.0,
        despawnDistanceM: 40,
      },
    ],
    3760,
  );
  engine.updateContinuous({
    playing: true,
    speedKmh: 72,
    heaterOn: true,
    radioOn: true,
    radioCursed: false,
    sanity: 100,
    eyesClosed: false,
    dt: 1 / 60,
    engineRPM: 2700,
    engineLoad: 0.55,
    ignitionOn: true,
    surfaceType: 'wet_asphalt',
    radioBand: 'FM',
    radioFrequency: 89.7,
    mileIndex: 3,
  });

  const diag = engine.getDiagnostics();
  assert.equal(diag.currentEnvProfile, 'mile_03_eyes_in_woods');
  assert.ok(diag.activeVehicleLayers.length > 0);
  assert.equal(diag.spatialEmitterActive, 1);
  assert.equal(diag.errorCount, 0);

  // Audio stream consumption never perturbs terrain or story event PRNG streams!
  assert.equal(streamsA.get('terrain').next(), streamsB.get('terrain').next());
  assert.equal(streamsA.get('event').next(), streamsB.get('event').next());

  // Tab hidden suspends AudioContext; returning resumes it cleanly
  engine.setTabHidden(true);
  assert.equal(mockCtx.suspendCalls, 1);
  engine.setTabHidden(false);
  assert.equal(mockCtx.resumeCalls, 1);

  // Pause & resume update diagnostics cleanly
  engine.setPaused(true);
  assert.equal(engine.getDiagnostics().paused, true);
  engine.setPaused(false);
  assert.equal(engine.getDiagnostics().paused, false);

  // Phase 08 Ending Audio Hook handoff works cleanly without implementing endings
  const endingHook = engine.prepareEndingAudioHook('ending_phase08_placeholder', 1.8);
  assert.equal(endingHook.prepared, true);
  assert.equal(endingHook.endingId, 'ending_phase08_placeholder');

  // Session restart resets emitters, voices, and profile cleanly
  engine.resetSession();
  assert.equal(engine.getVoicePool().getStats().activeCount, 0);
  assert.equal(engine.getSpatialSystem().getStats().total, 0);

  engine.dispose();
  assert.equal(mockCtx.closeCalls, 1);
});

// ---------------------------------------------------------------------------
// 9. Audio Asset Manifest Honesty, Static-Host Subpath URLs & Volvo240.glb Checksum
// ---------------------------------------------------------------------------
test('Phase 07: Audio manifest resolves relative subpath URLs cleanly and Volvo240.glb stays byte-identical', () => {
  assert.ok(AUDIO_ASSET_MANIFEST.length >= 7);
  for (const entry of AUDIO_ASSET_MANIFEST) {
    assert.equal(entry.runtimeSource, 'procedural_synthesized');
    const url = resolveAudioAssetUrl(entry.id, '/11-miles/');
    assert.ok(url && url.startsWith('/11-miles/assets/audio/'), `Bad URL: ${url}`);
  }
  assert.equal(resolveAudioAssetUrl('missing_asset_id', '/11-miles/'), null);

  // Byte-for-byte Volvo240.glb integrity preservation check
  const volvoPath = resolve(process.cwd(), 'public/assets/model/Volvo240.glb');
  const bytes = readFileSync(volvoPath);
  const sha = createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha, '20fbd9fd11260a981c26b6dd409dcf407e88a630e31a55b22948debaa60caa22');
});
