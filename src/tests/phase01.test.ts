import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { AssetManager } from '../assets/assetManager';
import {
  CANONICAL_ELEVEN_MILES_METERS,
  CANONICAL_METERS_PER_MILE,
  CANONICAL_TOTAL_JOURNEY_METERS,
  FIXED_TIMESTEP_S,
} from '../core/constants';
import { EventBus, StoryEventLedger } from '../core/eventBus';
import { FixedStepRunner } from '../core/fixedStepLoop';
import { InputRouter } from '../core/inputRouter';
import { RandomStreams } from '../core/prng';
import { GameStateMachine } from '../core/stateMachine';
import { CANONICAL_MILE_PROFILES, resolveCanonicalMileProfile } from '../world/mileProfiles';

test('GameStateMachine enforces transition validation, exit hooks, and pause overlay permissions', () => {
  const bus = new EventBus();
  const sm = new GameStateMachine(bus, 'BOOT');
  const exitLog: string[] = [];

  sm.onExit('MENU', (from, to) => exitLog.push(`${from}->${to}`));

  // Invalid transition from BOOT directly to RESULTS must be rejected
  assert.equal(sm.canTransition('RESULTS'), false);
  assert.equal(sm.transition('RESULTS'), false);
  assert.equal(sm.getState(), 'BOOT');

  // Valid transition BOOT -> MENU -> JOURNEY
  assert.equal(sm.transition('MENU'), true);
  assert.equal(sm.getPermissions().simulationActive, false);
  assert.equal(sm.setPaused(true), false, 'cannot pause in MENU');

  assert.equal(sm.transition('JOURNEY'), true);
  assert.deepEqual(exitLog, ['MENU->JOURNEY']);
  assert.equal(sm.getPermissions().simulationActive, true);
  assert.equal(sm.getPermissions().drivingInputAllowed, true);

  // STORY_CINEMATIC disables driving input
  assert.equal(sm.transition('STORY_CINEMATIC'), true);
  assert.equal(sm.getPermissions().drivingInputAllowed, false);
  assert.equal(sm.getPermissions().simulationActive, true);
  assert.equal(sm.transition('JOURNEY'), true);

  // Pause overlay halts simulation & driving without losing JOURNEY state
  assert.equal(sm.setPaused(true), true);
  assert.equal(sm.getState(), 'JOURNEY');
  assert.equal(sm.isPaused(), true);
  assert.equal(sm.getPermissions().simulationActive, false);
  assert.equal(sm.getPermissions().drivingInputAllowed, false);
  assert.equal(sm.getBodyDatasetState(), 'paused');

  assert.equal(sm.setPaused(false), true);
  assert.equal(sm.getBodyDatasetState(), 'playing');

  sm.dispose();
  bus.dispose();
});

test('FixedStepRunner steps deterministically at 60Hz and never advances clock while paused', () => {
  let simActive = true;
  let elapsedSim = 0;
  let renders = 0;

  const runner = new FixedStepRunner({
    shouldSimulate: () => simActive,
    onFixedUpdate: (dt) => {
      elapsedSim += dt;
    },
    onRender: () => {
      renders += 1;
    },
  });

  // Step 3 frames of 1/30s (should produce 6 fixed updates of 1/60s = 0.1s)
  for (let i = 0; i < 3; i++) {
    runner.stepFrame(1 / 30);
  }
  assert.equal(runner.getFixedTickCount(), 6);
  assert.ok(Math.abs(elapsedSim - 6 * FIXED_TIMESTEP_S) < 1e-6);

  // Pause: rendering continues, but simulation clock MUST NOT advance
  simActive = false;
  const ticksBeforePause = runner.getFixedTickCount();
  const elapsedBeforePause = elapsedSim;
  for (let i = 0; i < 10; i++) {
    runner.stepFrame(0.05);
  }
  assert.equal(runner.getFixedTickCount(), ticksBeforePause);
  assert.equal(elapsedSim, elapsedBeforePause);
  assert.equal(renders, 13);
});

test('RandomStreams isolates terrain/decor/event/audio streams and resets deterministically', () => {
  const streamsA = new RandomStreams('SEED-11M');
  const streamsB = new RandomStreams('SEED-11M');

  // Heavily consume audio & decor streams on A only
  for (let i = 0; i < 50; i++) {
    streamsA.get('audio').next();
    streamsA.get('decor').next();
  }

  // Terrain and event streams must remain bit-identical between A and B
  for (let i = 0; i < 10; i++) {
    assert.equal(streamsA.get('terrain').next(), streamsB.get('terrain').next());
    assert.equal(streamsA.get('event').next(), streamsB.get('event').next());
  }

  // Reset reproduces exact sequence
  const firstEventBeforeReset = new RandomStreams('SEED-11M').get('event').next();
  streamsA.reset('SEED-11M');
  assert.equal(streamsA.get('event').next(), firstEventBeforeReset);
});

test('EventBus cleans up unsubscribed handlers and StoryEventLedger is idempotent per run', () => {
  const bus = new EventBus();
  const ledger = new StoryEventLedger();
  let calls = 0;

  const unsub = bus.on('story:event_triggered', () => {
    calls += 1;
  });
  assert.equal(bus.getListenerCount(), 1);

  assert.equal(ledger.triggerOnce('evt_m01_chill_onset', 1, 0, 0, bus), true);
  assert.equal(ledger.triggerOnce('evt_m01_chill_onset', 1, 10, 1, bus), false);
  assert.equal(calls, 1);
  assert.deepEqual(ledger.getIds(), ['evt_m01_chill_onset']);

  unsub();
  assert.equal(bus.getListenerCount(), 0);

  // Reset allows next run to trigger cleanly again
  ledger.reset();
  assert.equal(ledger.hasTriggered('evt_m01_chill_onset'), false);
  assert.equal(ledger.triggerOnce('evt_m01_chill_onset', 1, 0, 0, bus), true);
  bus.dispose();
});

test('InputRouter enforces permissions and disables driving controls during vision lock', () => {
  const sm = new GameStateMachine(undefined, 'JOURNEY');
  let drivingLocked = false;
  const actions: string[] = [];

  const router = new InputRouter({
    getPermissions: () => sm.getPermissions(),
    getControlLocks: () => ({
      drivingLocked,
      cabinExitLocked: true,
      exteriorCameraLocked: true,
      lockReason: drivingLocked ? 'cinematic' : null,
    }),
    isMenuState: () => sm.getState() === 'MENU',
    isPaused: () => sm.isPaused(),
    onAction: (a) => actions.push(a),
  });

  // Normal driving in JOURNEY
  router.simulateKeyEvent('KeyW', true);
  router.simulateKeyEvent('KeyA', true);
  assert.equal(router.getDrivingInput().accelerate, true);
  assert.equal(router.getDrivingInput().steerLeft, true);

  // Loss-of-vision hold [C] MUST disable manual driving inputs
  router.simulateKeyEvent('KeyC', true);
  const lockedFrame = router.getDrivingInput();
  assert.equal(lockedFrame.visionObscuredRequested, true);
  assert.equal(lockedFrame.accelerate, false);
  assert.equal(lockedFrame.steerLeft, false);
  router.simulateKeyEvent('KeyC', false);

  // Explicit controlLocks.drivingLocked disables driving inputs
  drivingLocked = true;
  assert.equal(router.getDrivingInput().accelerate, false);
  drivingLocked = false;

  // One-shot cabin controls fire once and ignore key repeats
  router.simulateKeyEvent('KeyF', true, false);
  router.simulateKeyEvent('KeyF', true, true);
  assert.deepEqual(actions, ['toggle_headlights']);

  router.dispose();
  sm.dispose();
});

test('AssetManager records Volvo master as unavailable fallback and disposes cleanly', async () => {
  const manager = new AssetManager();
  const volvoEntry = manager.getManifestEntry('volvo_240_master');
  assert.ok(volvoEntry);
  assert.equal(volvoEntry.available, false);
  assert.equal(volvoEntry.preserveOriginalGeometry, true);

  const loaded = await manager.loadModel('volvo_240_master', () => {
    const g = new THREE.Group();
    g.name = 'temporary_procedural_sedan';
    return g;
  });
  assert.equal(loaded.usedFallback, true);
  assert.equal(loaded.asset.name, 'temporary_procedural_sedan');

  manager.dispose();
  assert.equal(manager.getStats().cachedModels, 0);
});

test('Canonical MileProfiles span exact 1:1 18,702.784 m without seams or gaps', () => {
  assert.equal(CANONICAL_MILE_PROFILES.length, 12);
  assert.equal(CANONICAL_MILE_PROFILES[0].startM, 0);

  for (let i = 1; i < CANONICAL_MILE_PROFILES.length; i++) {
    assert.ok(
      Math.abs(CANONICAL_MILE_PROFILES[i].startM - CANONICAL_MILE_PROFILES[i - 1].endM) < 1e-6,
      `Seam mismatch at index ${i}`,
    );
  }

  const mile11 = CANONICAL_MILE_PROFILES[10];
  assert.ok(Math.abs(mile11.endM - CANONICAL_ELEVEN_MILES_METERS) < 1e-6);

  const finalStretch = CANONICAL_MILE_PROFILES[11];
  assert.ok(Math.abs(finalStretch.endM - CANONICAL_TOTAL_JOURNEY_METERS) < 1e-6);
  assert.equal(resolveCanonicalMileProfile(CANONICAL_METERS_PER_MILE * 5.2).mile, 6);
});
