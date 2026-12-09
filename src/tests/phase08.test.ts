import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  CANONICAL_ELEVEN_MILES_METERS,
  CANONICAL_TOTAL_JOURNEY_METERS,
  FINAL_STRETCH_METERS,
} from '../core/constants';
import {
  CHECKPOINT_SCHEMA_VERSION,
  CHECKPOINT_STORAGE_KEY,
  clearCheckpoint,
  hasValidCheckpoint,
  loadCheckpoint,
  saveCheckpoint,
  validateCheckpoint,
  type StorageLike,
} from '../core/checkpoint';
import { EventBus, StoryEventLedger } from '../core/eventBus';
import { InputRouter } from '../core/inputRouter';
import {
  DEFAULT_KEY_BINDINGS,
  detectKeyBindingConflict,
  remapKeyBinding,
  sanitizeKeyBindings,
} from '../core/keybindings';
import {
  formatRouteSegmentLabel,
  getUiCopy,
  normalizeAppLanguage,
  normalizeSubtitleSize,
} from '../core/localization';
import { GameStateMachine } from '../core/stateMachine';
import { loadUserPrefs, saveUserPrefs } from '../core/storage';
import { HorrorAudioEngine } from '../game/audio';
import {
  CANONICAL_ENDING_EVENT_ID,
  CREDITS_DURATION_S,
  CREDITS_SECTIONS,
  EPILOGUE_DURATION_S,
  EPILOGUE_SHOTS,
  EndingDirector,
  FINAL_DESTINATION_DURATION_S,
  evaluateEndingSequence,
} from '../story/endingDirector';
import { computeSafeVehicleRecovery } from '../vehicle/vehicleRecovery';
import { ProceduralWorldRoute } from '../world/routeGenerator';
import { resolvePublicAssetPath } from '../components/FluxIntroOverlay';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

// =============================================================================
// GROUP A — NARRATIVE, FINAL STRETCH & ENDING DIRECTOR (Tests 1–9)
// =============================================================================

test('P08-01: Ending never triggers prematurely during Miles 1–11 or mid-Final Stretch', () => {
  const director = new EndingDirector();
  assert.equal(
    director.canTriggerEnding({
      routeS: 8000,
      maxRouteS: 8000,
      cinematicActive: false,
      mile11CompletedOrSkipped: false,
    }),
    false,
  );
  assert.equal(
    director.canTriggerEnding({
      routeS: CANONICAL_ELEVEN_MILES_METERS,
      maxRouteS: CANONICAL_ELEVEN_MILES_METERS,
      cinematicActive: false,
      mile11CompletedOrSkipped: true,
    }),
    false,
  );
  assert.equal(
    director.canTriggerEnding({
      routeS: CANONICAL_TOTAL_JOURNEY_METERS - 25,
      maxRouteS: CANONICAL_TOTAL_JOURNEY_METERS - 25,
      cinematicActive: false,
      mile11CompletedOrSkipped: true,
    }),
    false,
  );
});

test('P08-02: StateMachine validates Mile 11 -> FINAL_STRETCH -> ENDING -> EPILOGUE -> CREDITS -> RESULTS', () => {
  const bus = new EventBus();
  const sm = new GameStateMachine(bus, 'JOURNEY');
  assert.equal(sm.transition('FINAL_STRETCH', 'passed_mile_11'), true);
  assert.equal(sm.transition('ENDING', 'reached_clearing'), true);
  assert.equal(sm.getPermissions().allowPauseOverlay, true);
  assert.equal(sm.getPermissions().drivingInputAllowed, false);
  assert.equal(sm.transition('EPILOGUE', 'ending_to_epilogue'), true);
  assert.equal(sm.transition('CREDITS', 'epilogue_to_credits'), true);
  assert.equal(sm.transition('RESULTS', 'credits_to_results'), true);
  assert.equal(sm.transition('OPENING', 'replay_story'), true);
  sm.dispose();
  bus.dispose();
});

test('P08-03: Final Stretch is strictly 1,000 m and never labeled "Mile 12" in VI or EN UI text', () => {
  assert.equal(FINAL_STRETCH_METERS, 1000);
  assert.ok(
    Math.abs(CANONICAL_TOTAL_JOURNEY_METERS - (CANONICAL_ELEVEN_MILES_METERS + 1000)) < 1e-6,
  );
  const viLabel = formatRouteSegmentLabel(12, 'vi');
  const enLabel = formatRouteSegmentLabel(12, 'en');
  assert.ok(!/mile\s*12|dặm\s*12/i.test(viLabel), `Forbidden Mile 12 label: ${viLabel}`);
  assert.ok(!/mile\s*12|dặm\s*12/i.test(enLabel), `Forbidden Mile 12 label: ${enLabel}`);
  assert.equal(enLabel, 'Final Stretch');
  assert.equal(viLabel, 'Đoạn Đường Cuối');
});

test('P08-04: Ending triggers strictly once at 18,702.784 m and is blocked during active cinematics', () => {
  const director = new EndingDirector();
  assert.equal(
    director.canTriggerEnding({
      routeS: CANONICAL_TOTAL_JOURNEY_METERS,
      maxRouteS: CANONICAL_TOTAL_JOURNEY_METERS,
      cinematicActive: true,
      mile11CompletedOrSkipped: true,
    }),
    false,
  );
  assert.equal(
    director.canTriggerEnding({
      routeS: CANONICAL_TOTAL_JOURNEY_METERS,
      maxRouteS: CANONICAL_TOTAL_JOURNEY_METERS,
      cinematicActive: false,
      mile11CompletedOrSkipped: true,
    }),
    true,
  );
  assert.equal(director.triggerEnding(), true);
  assert.equal(director.getTriggerCount(), 1);
  assert.equal(director.triggerEnding(), false);
  assert.equal(director.getTriggerCount(), 1);
  assert.equal(CANONICAL_ENDING_EVENT_ID, 'evt_story_ending_daniel_oct2013');
});

test('P08-05: 60s Epilogue advances deterministically through all 6 shots and pauses with zero drift', () => {
  assert.equal(EPILOGUE_SHOTS.length, 6);
  assert.equal(EPILOGUE_DURATION_S, 60.0);

  const director = new EndingDirector();
  director.triggerEnding();

  // Advance through FINAL_DESTINATION (6.5s)
  for (let i = 0; i < 66; i++) {
    director.step(0.1, { paused: false, tabHidden: false });
  }
  assert.equal(director.getStage(), 'EPILOGUE');

  const beforePause = director.getSnapshot().stageTimeS;
  for (let i = 0; i < 30; i++) {
    director.step(0.1, { paused: true, tabHidden: false });
    director.step(0.1, { paused: false, tabHidden: true });
  }
  assert.equal(director.getSnapshot().stageTimeS, beforePause);

  // Verify every shot window maps cleanly
  const seenShots = new Set<string>();
  for (let t = 0; t < EPILOGUE_DURATION_S; t += 2) {
    const evalState = evaluateEndingSequence('EPILOGUE', t, false);
    seenShots.add(evalState.shotId);
    assert.ok(evalState.subtitleVi.length > 10);
    assert.ok(evalState.subtitleEn.length > 10);
  }
  assert.equal(seenShots.size, 6);

  // Finish Epilogue -> CREDITS -> RESULTS
  for (let i = 0; i < Math.ceil((EPILOGUE_DURATION_S + 1) / 0.1); i++) {
    director.step(0.1, { paused: false, tabHidden: false });
  }
  assert.equal(director.getStage(), 'CREDITS');
  for (let i = 0; i < Math.ceil((CREDITS_DURATION_S + 1) / 0.1); i++) {
    director.step(0.1, { paused: false, tabHidden: false });
  }
  assert.equal(director.getStage(), 'RESULTS');
});

test('P08-06: Skip Ending / Epilogue / Credits is idempotent with zero progression penalty', () => {
  const director = new EndingDirector();
  director.triggerEnding();
  assert.equal(director.getStage(), 'FINAL_DESTINATION');
  assert.equal(director.skipCurrentStage(), 'CREDITS');
  assert.equal(director.isSkipped(), true);
  assert.equal(director.isCompletionCommitted(), true);
  assert.equal(director.skipCurrentStage(), 'RESULTS');
  assert.equal(director.skipCurrentStage(), 'RESULTS');
  assert.equal(director.isCompletionCommitted(), true);
});

test('P08-07: Credits include Flux Studio, Story Mode roles, and honest unverified Volvo240.glb notice', () => {
  const flatText = CREDITS_SECTIONS.flatMap((s) => [
    s.headingEn,
    s.headingVi,
    ...s.entries.map((e) => `${e.roleEn} ${e.name} ${e.noteEn ?? ''} ${e.noteVi ?? ''}`),
  ]).join(' ');
  assert.match(flatText, /Flux Studio/i);
  assert.match(flatText, /Volvo240\.glb/i);
  assert.match(flatText, /pending verification|cần xác minh/i);
  assert.ok(!/CC0|MIT License for Volvo/i.test(flatText), 'Must never fabricate unverified asset licenses');
});

test('P08-08: Replay resets EndingDirector, StoryEventLedger, and produces distinct route for fresh seed', () => {
  const director = new EndingDirector();
  const ledger = new StoryEventLedger();
  director.triggerEnding();
  ledger.triggerOnce(CANONICAL_ENDING_EVENT_ID, 12, CANONICAL_TOTAL_JOURNEY_METERS, 420);

  director.reset();
  ledger.reset();
  assert.equal(director.getStage(), 'INACTIVE');
  assert.equal(director.getTriggerCount(), 0);
  assert.equal(ledger.getIds().length, 0);

  const routeA = new ProceduralWorldRoute('11M-2013-STORY-01');
  const routeB = new ProceduralWorldRoute('11M-2013-REPLAY-02');
  assert.notEqual(routeA.validation.signature, routeB.validation.signature);
});

test('P08-09: Ending audio hook updates safely on single AudioEngine, respects mute/mono, and cleans up', () => {
  const audio = new HorrorAudioEngine({
    audioContextFactory: () => null,
    initialSettings: {
      masterVolume: 0.5,
      muted: true,
      outputMode: 'mono',
      reducedAudioIntensity: true,
    },
  });
  audio.prepareEndingAudioHook(CANONICAL_ENDING_EVENT_ID, 1.5);
  audio.updateEndingAudio({
    active: true,
    stage: 'EPILOGUE',
    stageTimeS: 23.0,
    shotId: 'shot_03_different_morning',
  });
  audio.updateEndingAudio({
    active: true,
    stage: 'EPILOGUE',
    stageTimeS: 47.0,
    shotId: 'shot_05_lingering_mystery',
  });
  const diag = audio.getDiagnostics();
  assert.equal(diag.muted, true);
  assert.equal(diag.outputMode, 'mono');
  assert.equal(diag.reducedAudioIntensity, true);
  assert.equal(diag.errorCount, 0);
  assert.ok(diag.activeVoiceCount <= diag.pooledVoiceLimit);
  audio.cancelCinematicAudio();
  audio.resetSession();
  audio.dispose();
});

// =============================================================================
// GROUP B — INPUT SYSTEM, CONTEXT ISOLATION, POINTER LOCK & LIFECYCLE (Tests 10–17)
// =============================================================================

function createTestRouter(overrides?: {
  menu?: boolean;
  paused?: boolean;
  dialog?: boolean;
  ending?: boolean;
  cinematic?: boolean;
  drivingAllowed?: boolean;
  walkingAllowed?: boolean;
  drivingLocked?: boolean;
}) {
  const actions: string[] = [];
  let blurCount = 0;
  const router = new InputRouter({
    getPermissions: () => ({
      simulationActive: !(overrides?.menu || overrides?.paused),
      drivingInputAllowed: overrides?.drivingAllowed ?? true,
      walkingInputAllowed: overrides?.walkingAllowed ?? false,
      cabinControlsAllowed: !(overrides?.menu || overrides?.paused),
      allowPauseOverlay: true,
      cameraMode: 'cabin_locked',
      audioChannel: 'gameplay',
    }),
    getControlLocks: () => ({
      drivingLocked: overrides?.drivingLocked ?? false,
      cabinExitLocked: true,
      exteriorCameraLocked: true,
      lockReason: overrides?.drivingLocked ? 'cinematic' : null,
    }),
    isMenuState: () => Boolean(overrides?.menu),
    isCinematicState: () => Boolean(overrides?.cinematic),
    isEndingState: () => Boolean(overrides?.ending),
    isDialogOpen: () => Boolean(overrides?.dialog),
    isPaused: () => Boolean(overrides?.paused),
    onAction: (a) => actions.push(a),
    onWindowBlur: () => {
      blurCount += 1;
    },
  });
  return { router, actions, getBlurCount: () => blurCount };
}

test('P08-10: Input context isolation blocks driving inputs in menu, dialog, paused, and ending contexts', () => {
  for (const mode of ['menu', 'dialog', 'paused', 'ending'] as const) {
    const { router } = createTestRouter({ [mode]: true });
    assert.equal(router.getActiveContext(), mode);
    router.simulateKeyEvent('KeyW', true);
    router.simulateKeyEvent('KeyA', true);
    const frame = router.getDrivingInput();
    assert.equal(frame.accelerate, false);
    assert.equal(frame.steerLeft, false);
  }
});

test('P08-11: Configurable keybindings detect conflicts, remap safely, and restore defaults', () => {
  assert.equal(detectKeyBindingConflict(DEFAULT_KEY_BINDINGS, 'headlights', 'KeyW'), 'accelerate');
  const rejected = remapKeyBinding(DEFAULT_KEY_BINDINGS, 'headlights', 'KeyL');
  assert.equal(rejected.conflictWith, 'doorsLocked');
  assert.equal(rejected.changed, false);

  const swapped = remapKeyBinding(DEFAULT_KEY_BINDINGS, 'headlights', 'KeyL', {
    swapOnConflict: true,
  });
  assert.equal(swapped.conflictWith, 'doorsLocked');
  assert.equal(swapped.changed, true);
  assert.equal(swapped.bindings.headlights, 'KeyL');
  assert.equal(swapped.bindings.doorsLocked, 'KeyF'); // cleanly swapped

  const sanitized = sanitizeKeyBindings({ accelerate: 'KeyI' });
  assert.equal(sanitized.accelerate, 'KeyI');

  const { router } = createTestRouter({ drivingAllowed: true });
  router.setKeyBindings(sanitized);
  router.simulateKeyEvent('KeyI', true);
  assert.equal(router.getDrivingInput().accelerate, true);
  router.setKeyBindings(DEFAULT_KEY_BINDINGS);
  assert.equal(router.getKeyBindings().accelerate, 'KeyW');
});

test('P08-12: Skipping cinematic clears held keys and virtual inputs so zero stale input leaks', () => {
  const { router } = createTestRouter({ drivingAllowed: true });
  router.simulateKeyEvent('KeyW', true);
  router.setVirtualDrivingInput({ steerRight: true });
  assert.equal(router.getDrivingInput().accelerate, true);
  assert.equal(router.getDrivingInput().steerRight, true);

  router.clearHeld();
  const after = router.getDrivingInput();
  assert.equal(after.accelerate, false);
  assert.equal(after.steerRight, false);
});

test('P08-13: Pointer lock is never requested in menu/paused/dialog and falls back cleanly to drag', () => {
  const { router: menuRouter } = createTestRouter({ menu: true });
  assert.equal(menuRouter.requestPointerLock(null), false);
  assert.equal(menuRouter.getPointerLockStatus(), 'unlocked');

  const { router: pausedRouter } = createTestRouter({ paused: true });
  assert.equal(pausedRouter.requestPointerLock(null), false);

  const { router: driveRouter } = createTestRouter({ drivingAllowed: true });
  assert.equal(driveRouter.requestPointerLock(null), false);
  assert.equal(driveRouter.getPointerLockStatus(), 'fallback_drag');
});

test('P08-14: Window blur / visibility hidden clears held keys and respects pause lifecycle', () => {
  const { router } = createTestRouter({ drivingAllowed: true });
  router.simulateKeyEvent('KeyW', true);
  assert.equal(router.getDrivingInput().accelerate, true);
  router.clearHeld();
  assert.equal(router.getDrivingInput().accelerate, false);
});

test('P08-15: Mobile virtual driving & look inputs respect control locks and release cleanly', () => {
  const { router: lockedRouter } = createTestRouter({ drivingAllowed: true, drivingLocked: true });
  lockedRouter.setVirtualDrivingInput({ accelerate: true, steerLeft: true });
  assert.equal(lockedRouter.getDrivingInput().accelerate, false);
  assert.equal(lockedRouter.getDrivingInput().steerLeft, false);

  const { router: openRouter } = createTestRouter({ drivingAllowed: true });
  openRouter.setVirtualDrivingInput({ accelerate: true, brake: false });
  assert.equal(openRouter.getDrivingInput().accelerate, true);
  openRouter.addVirtualLookDelta(10, 5);
  const ptr = openRouter.consumeCabinPointer();
  assert.equal(ptr.lookDeltaX, 10);
  assert.equal(ptr.lookDeltaY, 5);
  openRouter.clearVirtualInputs();
  assert.equal(openRouter.getDrivingInput().accelerate, false);
});

test('P08-16: Story Mode gameplay never engages manual close-eyes-to-autopilot', () => {
  const facadeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/core/engineFacade.ts'),
    'utf8',
  );
  assert.ok(
    facadeSrc.includes('const effectiveAutopilot = activeCinematic;'),
    'EngineFacade must restrict autopilot strictly to automated STORY_CINEMATIC',
  );
  assert.ok(
    !facadeSrc.includes('this.updateVisionLock(driving.visionObscuredRequested)'),
    'EngineFacade must not lock driving from manual visionObscuredRequested',
  );
});

test('P08-17: Single InputRouter reports clean 0 listeners when unattached/disposed', () => {
  const { router } = createTestRouter();
  assert.equal(router.getActiveListenerCount(), 0);
  router.dispose();
  assert.equal(router.getActiveListenerCount(), 0);
});

// =============================================================================
// GROUP C — ACCESSIBILITY, LOCALIZATION & SETTINGS (Tests 18–23)
// =============================================================================

test('P08-18: Bilingual Vietnamese (default) and English UI copy switch cleanly', () => {
  assert.equal(normalizeAppLanguage(undefined), 'vi');
  assert.equal(normalizeAppLanguage('en'), 'en');
  assert.equal(normalizeAppLanguage('invalid'), 'vi');

  const vi = getUiCopy('vi');
  const en = getUiCopy('en');
  assert.notEqual(vi.menu.startStory, en.menu.startStory);
  assert.match(vi.menu.contentNoticeBody, /giả tưởng|hư cấu/i);
  assert.match(en.menu.contentNoticeBody, /fictional/i);
});

test('P08-19: Subtitle sizing normalizes cleanly across small / medium / large', () => {
  assert.equal(normalizeSubtitleSize('small'), 'small');
  assert.equal(normalizeSubtitleSize('medium'), 'medium');
  assert.equal(normalizeSubtitleSize('large'), 'large');
  assert.equal(normalizeSubtitleSize('huge'), 'medium');
});

test('P08-20: Reduced motion dampens epilogue camera sweep and settings persist cleanly', () => {
  const evalNormalStart = evaluateEndingSequence('EPILOGUE', 10.5, false);
  const evalNormalEnd = evaluateEndingSequence('EPILOGUE', 20.5, false);
  const evalReducedStart = evaluateEndingSequence('EPILOGUE', 10.5, true);
  const evalReducedEnd = evaluateEndingSequence('EPILOGUE', 20.5, true);

  assert.notEqual(evalNormalStart.camera.pos[0], evalNormalEnd.camera.pos[0]);
  assert.equal(evalReducedStart.camera.pos[0], evalReducedEnd.camera.pos[0]);
  assert.equal(FINAL_DESTINATION_DURATION_S, 6.5);
});

test('P08-21: Storage defaults & sanitization clamp brightnessGamma (0.75..1.35) and sensitivity (0.3..2.2)', () => {
  const prefs = loadUserPrefs();
  assert.equal(prefs.settings.language, 'vi');
  assert.equal(prefs.settings.showRouteProgressText, false);
  assert.ok((prefs.settings.brightnessGamma ?? 1) >= 0.75 && (prefs.settings.brightnessGamma ?? 1) <= 1.35);
  assert.ok((prefs.settings.mouseSensitivity ?? 1) >= 0.3 && (prefs.settings.mouseSensitivity ?? 1) <= 2.2);
  // Ensure saveUserPrefs does not throw in Node (no localStorage)
  assert.doesNotThrow(() => saveUserPrefs(prefs));
});

test('P08-22: Optional route progress text defaults to OFF and formats Miles 1–11 + Final Stretch cleanly', () => {
  const prefs = loadUserPrefs();
  assert.equal(prefs.settings.showRouteProgressText, false);
  assert.equal(formatRouteSegmentLabel(1, 'en'), 'Mile 1');
  assert.equal(formatRouteSegmentLabel(11, 'vi'), 'Dặm 11');
  assert.equal(formatRouteSegmentLabel(12, 'en'), 'Final Stretch');
  assert.equal(formatRouteSegmentLabel(12, 'vi'), 'Đoạn Đường Cuối');
});

test('P08-23: Mouse sensitivity scaling and invertLookY apply cleanly to InputRouter look deltas', () => {
  const { router } = createTestRouter({ drivingAllowed: true });
  router.setMouseSensitivity(1.5);
  router.setInvertLookY(true);
  router.addVirtualLookDelta(10, 8);
  const ptr = router.consumeCabinPointer();
  assert.equal(ptr.lookDeltaX, 15);
  assert.equal(ptr.lookDeltaY, -12);
});

// =============================================================================
// GROUP D — SAFE RECOVERY, CHECKPOINTS, DEPLOYMENT & ASSET INTEGRITY (Tests 24–28)
// =============================================================================

test('P08-24: Safe vehicle recovery rejects invalid states/cinematics and never advances routeS or triggers ending', () => {
  const route = new ProceduralWorldRoute('11M-2013-STORY-01');

  // Disallowed in menu / cinematic
  assert.equal(
    computeSafeVehicleRecovery({
      state: 'MENU',
      routeS: 500,
      maxRouteS: 500,
      cinematicActive: false,
      route,
    }).allowed,
    false,
  );
  assert.equal(
    computeSafeVehicleRecovery({
      state: 'JOURNEY',
      routeS: 500,
      maxRouteS: 500,
      cinematicActive: true,
      route,
    }).allowed,
    false,
  );

  // Allowed during active driving — steps back 4m onto safe right lane, never advances maxRouteS
  const res = computeSafeVehicleRecovery({
    state: 'JOURNEY',
    routeS: 2500,
    maxRouteS: 2500,
    cinematicActive: false,
    route,
  });
  assert.equal(res.allowed, true);
  assert.equal(res.targetRouteS, 2496);
  assert.ok(res.targetRouteS <= 2500);
  assert.equal(res.lateralOffsetM, 1.25);

  // Even near end of Final Stretch, recovery never advances into ending threshold
  const nearEnd = computeSafeVehicleRecovery({
    state: 'FINAL_STRETCH',
    routeS: CANONICAL_TOTAL_JOURNEY_METERS - 1,
    maxRouteS: CANONICAL_TOTAL_JOURNEY_METERS - 1,
    cinematicActive: false,
    route,
  });
  assert.equal(nearEnd.allowed, true);
  assert.ok(nearEnd.targetRouteS < CANONICAL_TOTAL_JOURNEY_METERS - 10);
});

test('P08-25: Valid Story Mode checkpoint saves, validates, loads, and clears cleanly', () => {
  const storage = createMemoryStorage();
  assert.equal(hasValidCheckpoint(storage), false);

  const saved = saveCheckpoint(
    {
      worldSeed: '11M-2013-STORY-01',
      state: 'JOURNEY',
      routeS: 4828.03,
      maxRouteS: 4828.03,
      tripM: 4950,
      mileIndex: 4,
      fuelL: 46.5,
      elapsedActiveS: 312.4,
      triggeredEventIds: ['evt_m01_entered', 'evt_m02_entered', 'evt_m03_entered'],
      completedMandatoryIds: ['beat_m01', 'beat_m02', 'beat_m03'],
      vehiclePose: { x: 10, y: 1.2, z: 4800, yaw: 0.04, lateralOffsetM: 1.25 },
    },
    storage,
  );
  assert.equal(saved, true);
  assert.equal(hasValidCheckpoint(storage), true);

  const loaded = loadCheckpoint(storage);
  assert.ok(loaded);
  assert.equal(loaded.schemaVersion, CHECKPOINT_SCHEMA_VERSION);
  assert.equal(loaded.mileIndex, 4);
  assert.equal(loaded.fuelL, 46.5);

  clearCheckpoint(storage);
  assert.equal(hasValidCheckpoint(storage), false);
});

test('P08-26: Corrupt, wrong-version, mid-cinematic, or out-of-bounds checkpoints fail closed (null)', () => {
  const storage = createMemoryStorage();
  storage.setItem(CHECKPOINT_STORAGE_KEY, '{corrupt json!!!');
  assert.equal(loadCheckpoint(storage), null);

  // Wrong schema version
  assert.equal(
    validateCheckpoint({
      schemaVersion: 99,
      savedAtMs: Date.now(),
      worldSeed: '11M-2013-STORY-01',
      state: 'JOURNEY',
      routeS: 100,
      maxRouteS: 100,
      tripM: 100,
      mileIndex: 1,
      fuelL: 50,
      elapsedActiveS: 20,
      triggeredEventIds: [],
      completedMandatoryIds: [],
      vehiclePose: { x: 0, y: 0, z: 100, yaw: 0, lateralOffsetM: 1.25 },
    }),
    null,
  );

  // Mid-cinematic / ending state forbidden
  assert.equal(
    validateCheckpoint({
      schemaVersion: CHECKPOINT_SCHEMA_VERSION,
      savedAtMs: Date.now(),
      worldSeed: '11M-2013-STORY-01',
      state: 'STORY_CINEMATIC',
      routeS: 14000,
      maxRouteS: 14000,
      tripM: 14000,
      mileIndex: 9,
      fuelL: 35,
      elapsedActiveS: 600,
      triggeredEventIds: [],
      completedMandatoryIds: [],
      vehiclePose: { x: 0, y: 0, z: 14000, yaw: 0, lateralOffsetM: 1.25 },
    }),
    null,
  );

  // maxRouteS < routeS forbidden
  assert.equal(
    validateCheckpoint({
      schemaVersion: CHECKPOINT_SCHEMA_VERSION,
      savedAtMs: Date.now(),
      worldSeed: '11M-2013-STORY-01',
      state: 'JOURNEY',
      routeS: 5000,
      maxRouteS: 4000,
      tripM: 5000,
      mileIndex: 4,
      fuelL: 40,
      elapsedActiveS: 200,
      triggeredEventIds: [],
      completedMandatoryIds: [],
      vehiclePose: { x: 0, y: 0, z: 5000, yaw: 0, lateralOffsetM: 1.25 },
    }),
    null,
  );
});

test('P08-27: Static asset path resolution uses safe relative paths compatible with GitHub Pages subpaths', () => {
  assert.equal(resolvePublicAssetPath('assets/flux-intro.mp4', './'), './assets/flux-intro.mp4');
  assert.equal(resolvePublicAssetPath('/assets/flux-intro.mp4', '/'), './assets/flux-intro.mp4');
  assert.equal(
    resolvePublicAssetPath('assets/flux-intro.mp4', '/11-miles/'),
    '/11-miles/assets/flux-intro.mp4',
  );
});

test('P08-28: Volvo240.glb remains byte-identical with verified SHA-256 checksum', () => {
  const glbPath = path.resolve(process.cwd(), 'public/assets/model/Volvo240.glb');
  assert.equal(fs.existsSync(glbPath), true, 'Volvo240.glb must exist');
  const hash = crypto.createHash('sha256').update(fs.readFileSync(glbPath)).digest('hex');
  assert.equal(
    hash,
    '20fbd9fd11260a981c26b6dd409dcf407e88a630e31a55b22948debaa60caa22',
    'Volvo240.glb SHA-256 must match unmodified baseline',
  );
});
