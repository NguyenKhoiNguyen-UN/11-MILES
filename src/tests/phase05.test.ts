import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CANONICAL_ELEVEN_MILES_METERS,
  CANONICAL_METERS_PER_MILE,
  CANONICAL_TOTAL_JOURNEY_METERS,
} from '../core/constants';
import { EventBus, StoryEventLedger } from '../core/eventBus';
import { RandomStreams } from '../core/prng';
import type { StoryEventLifecycleState } from '../core/schemas';
import {
  createNeutralVehicleEffects,
  StoryDirector,
  type StoryDirectorFrame,
} from '../story/storyDirector';
import {
  ALL_MANDATORY_STORY_BEATS,
  ALL_OPTIONAL_STORY_BEATS,
  getStoryProfileByMile,
  getStoryProfileForRouteS,
  STORY_MILE_PROFILES,
} from '../story/storyProfiles';
import { createInitialCockpitState, stepCockpitState } from '../vehicle/cockpitState';

function createDirector(seed = 'phase05-test-seed') {
  const bus = new EventBus();
  const ledger = new StoryEventLedger();
  const random = new RandomStreams(seed);
  const director = new StoryDirector(ledger, random, bus);
  return { bus, ledger, random, director };
}

test('Phase 05 — 12 canonical Story Mode profiles cover 1:1 18,702.784 m seamlessly with safe entity offsets', () => {
  assert.equal(STORY_MILE_PROFILES.length, 12);
  assert.equal(ALL_MANDATORY_STORY_BEATS.length, 12);
  assert.ok(ALL_OPTIONAL_STORY_BEATS.length >= 6);

  for (let i = 0; i < 12; i++) {
    const p = STORY_MILE_PROFILES[i];
    assert.equal(p.mile, i + 1);
    const expectedStart = i < 11 ? i * CANONICAL_METERS_PER_MILE : CANONICAL_ELEVEN_MILES_METERS;
    const expectedEnd =
      i < 11 ? (i + 1) * CANONICAL_METERS_PER_MILE : CANONICAL_TOTAL_JOURNEY_METERS;
    assert.ok(Math.abs(p.startM - expectedStart) < 1e-6);
    assert.ok(Math.abs(p.endM - expectedEnd) < 1e-6);
    assert.ok(p.requiredBeats.length >= 1, `Mile ${p.mile} must have at least 1 mandatory beat`);

    for (const beat of [...p.requiredBeats, ...p.optionalVariations]) {
      assert.ok(
        beat.triggerRouteS >= p.startM && beat.triggerRouteS < p.endM,
        `Beat ${beat.eventId} triggerRouteS must lie within Mile ${p.mile}`,
      );
      if (beat.entitySpawn && beat.entitySpawn.preferredSide !== 'cabin') {
        assert.ok(
          beat.entitySpawn.lateralMinM >= 9.5,
          `Outdoor entity ${beat.eventId} must stay off road (lateralMinM >= 9.5 m)`,
        );
      }
      for (const cue of beat.audioCues) {
        assert.ok(cue.gain <= 0.42, `Audio cue gain must stay restrained (${beat.eventId})`);
      }
    }
  }

  // Mile 5 Moonlit Lake must serve as emotional relief contrast (lower tension than Mile 4 and Mile 6, zero jumpscares)
  const m4 = getStoryProfileByMile(4);
  const m5 = getStoryProfileByMile(5);
  const m6 = getStoryProfileByMile(6);
  assert.ok(m5.baselineTension < m4.baselineTension, 'Mile 5 must relieve tension vs Mile 4');
  assert.ok(m5.baselineTension < m6.baselineTension, 'Mile 5 must be calmer than Mile 6');
  assert.ok(m5.relativeLight > m4.relativeLight, 'Mile 5 Moonlit Lake must be brighter than Mile 4');
  assert.equal(m5.allowedEntityArchetypes.length, 0, 'Mile 5 must NOT spawn frightening entities');

  // Boundary lookup checks
  assert.equal(getStoryProfileForRouteS(0).mile, 1);
  assert.equal(getStoryProfileForRouteS(CANONICAL_METERS_PER_MILE * 4.5).mile, 5);
  assert.equal(getStoryProfileForRouteS(CANONICAL_ELEVEN_MILES_METERS - 1).mile, 11);
  assert.equal(getStoryProfileForRouteS(CANONICAL_ELEVEN_MILES_METERS + 50).mile, 12);
  assert.equal(getStoryProfileForRouteS(CANONICAL_TOTAL_JOURNEY_METERS).mile, 12);
});

test('Phase 05 — All 12 mandatory beats trigger in canonical order across 5 seeds with zero duplicates', () => {
  const seeds = ['seed-alpha-2013', 'seed-beta-2013', 'seed-gamma-2013', 'seed-delta-2013', 'seed-omega-2013'];

  for (const seed of seeds) {
    const { director, ledger } = createDirector(seed);
    let routeS = 0;
    let maxRouteS = 0;
    let elapsedS = 0;
    const mandatoryTriggerOrder: string[] = [];
    const seenMandatory = new Set<string>();
    const dt = 0.25;
    const speedMps = 18; // ~65 km/h

    while (routeS < CANONICAL_TOTAL_JOURNEY_METERS) {
      routeS = Math.min(CANONICAL_TOTAL_JOURNEY_METERS, routeS + speedMps * dt);
      maxRouteS = Math.max(maxRouteS, routeS);
      elapsedS += dt;

      const frame = director.step({
        routeS,
        maxRouteS,
        elapsedActiveS: elapsedS,
        dt,
        reducedEffects: false,
        skipVisionLossSequences: false,
      });

      if (
        frame.activeEventId &&
        ALL_MANDATORY_STORY_BEATS.some((b) => b.eventId === frame.activeEventId) &&
        !seenMandatory.has(frame.activeEventId)
      ) {
        seenMandatory.add(frame.activeEventId);
        mandatoryTriggerOrder.push(frame.activeEventId);
      }
    }

    // Finish any active beat at the end of Final Segment
    for (let i = 0; i < 60; i++) {
      elapsedS += dt;
      director.step({
        routeS: CANONICAL_TOTAL_JOURNEY_METERS,
        maxRouteS: CANONICAL_TOTAL_JOURNEY_METERS,
        elapsedActiveS: elapsedS,
        dt,
        reducedEffects: false,
        skipVisionLossSequences: false,
      });
    }

    assert.equal(
      mandatoryTriggerOrder.length,
      12,
      `Seed ${seed}: expected all 12 mandatory beats, got ${mandatoryTriggerOrder.length}`,
    );
    assert.deepEqual(
      mandatoryTriggerOrder,
      ALL_MANDATORY_STORY_BEATS.map((b) => b.eventId),
      `Seed ${seed}: mandatory beats must trigger in exact canonical Mile 1..12 order`,
    );

    // Every mandatory beat must exist exactly once in StoryEventLedger
    const triggeredIds = ledger.getIds();
    assert.equal(new Set(triggeredIds).size, triggeredIds.length, 'Ledger must never duplicate IDs');
    for (const beat of ALL_MANDATORY_STORY_BEATS) {
      assert.ok(ledger.hasTriggered(beat.eventId), `Ledger missing ${beat.eventId}`);
    }
  }
});

test('Phase 05 — Deterministic optional variations & entity spawns match identically for the same seed', () => {
  const runTrace = (seed: string) => {
    const { director } = createDirector(seed);
    const trace: string[] = [];
    let routeS = 0;
    let elapsedS = 0;
    const dt = 0.25;
    while (routeS < CANONICAL_METERS_PER_MILE * 6) {
      routeS += 16 * dt;
      elapsedS += dt;
      const frame = director.step({
        routeS,
        maxRouteS: routeS,
        elapsedActiveS: elapsedS,
        dt,
        reducedEffects: false,
        skipVisionLossSequences: false,
      });
      if (frame.activeEventId && frame.lifecycleState === 'FORESHADOW') {
        const entStr = frame.entities
          .map((e) => `${e.archetype}:${e.lateralOffsetM.toFixed(2)}`)
          .join(',');
        const entry = `${frame.activeEventId}|${entStr}`;
        if (trace[trace.length - 1] !== entry) {
          trace.push(entry);
        }
      }
    }
    return trace;
  };

  const traceA1 = runTrace('det-seed-11miles');
  const traceA2 = runTrace('det-seed-11miles');
  assert.deepEqual(traceA1, traceA2, 'Identical world seeds must yield identical story trace');
});

test('Phase 05 — Explicit lifecycle transitions, reverse-driving idempotency, pause freeze, and dt jitter', () => {
  const { director, ledger } = createDirector('lifecycle-seed');
  const m3Beat = getStoryProfileByMile(3).requiredBeats[0];
  const triggerS = m3Beat.triggerRouteS + 5;

  // Step through full explicit lifecycle: FORESHADOW -> REVEAL -> HOLD -> RECOVERY -> COMPLETED (idle PENDING)
  const visitedPhases: StoryEventLifecycleState[] = [];
  let elapsedS = 10;
  const jitterDts = [0.016, 0.033, 0.05, 0.012, 0.025];
  let idx = 0;

  for (let step = 0; step < 900; step++) {
    const dt = jitterDts[idx % jitterDts.length];
    idx++;
    elapsedS += dt;
    const frame = director.step({
      routeS: triggerS,
      maxRouteS: triggerS,
      elapsedActiveS: elapsedS,
      dt,
      reducedEffects: false,
      skipVisionLossSequences: false,
    });
    if (frame.activeEventId === m3Beat.eventId) {
      if (visitedPhases[visitedPhases.length - 1] !== frame.lifecycleState) {
        visitedPhases.push(frame.lifecycleState);
      }
    } else if (visitedPhases.length >= 4) {
      break;
    }

    // Inject pause/background-tab freeze mid-REVEAL (dt = 0 for 20 ticks)
    if (frame.lifecycleState === 'REVEAL' && step % 50 === 0) {
      const frozenState = frame.lifecycleState;
      const frozenEntityCount = frame.entities.length;
      for (let p = 0; p < 20; p++) {
        const pausedFrame = director.step({
          routeS: triggerS,
          maxRouteS: triggerS,
          elapsedActiveS: elapsedS,
          dt: 0,
          reducedEffects: false,
          skipVisionLossSequences: false,
        });
        assert.equal(pausedFrame.lifecycleState, frozenState, 'Pause dt=0 must freeze lifecycle');
        assert.equal(pausedFrame.entities.length, frozenEntityCount);
      }
    }
  }

  assert.deepEqual(visitedPhases, ['FORESHADOW', 'REVEAL', 'HOLD', 'RECOVERY']);
  assert.ok(ledger.hasTriggered(m3Beat.eventId));

  // Reverse driving back and forth across Mile 3 trigger must NEVER re-trigger the completed mandatory beat
  const countBefore = ledger.getIds().length;
  for (let rev = 0; rev < 40; rev++) {
    const oscillatingS = triggerS - 180 + (rev % 2 === 0 ? 0 : 220);
    elapsedS += 0.2;
    const frame = director.step({
      routeS: oscillatingS,
      maxRouteS: triggerS + 40,
      elapsedActiveS: elapsedS,
      dt: 0.2,
      reducedEffects: false,
      skipVisionLossSequences: false,
    });
    assert.notEqual(
      frame.activeEventId,
      m3Beat.eventId,
      'Completed mandatory beat must never duplicate on reverse driving',
    );
  }
  assert.equal(
    ledger.getIds().filter((id) => id === m3Beat.eventId).length,
    1,
    'StoryEventLedger must contain m3 mandatory beat exactly once',
  );
  assert.ok(ledger.getIds().length >= countBefore);
});

test('Phase 05 — Automated Mile 9 & Mile 11 cinematics lock controls BEFORE obscurity and restore visibility BEFORE control', () => {
  for (const mile of [9, 11] as const) {
    const { director } = createDirector(`cinematic-m${mile}`);
    const beat = getStoryProfileByMile(mile).requiredBeats[0];
    assert.equal(beat.isCinematic, true);

    const s = beat.triggerRouteS + 5;
    let entered = false;
    let exited = false;
    let clearedInputsOnExit = false;
    let maxObscurity = 0;
    let maxRed = 0;
    let lastFrameWhileLocked: StoryDirectorFrame | null = null;
    let elapsedS = 100;

    for (let i = 0; i < 600; i++) {
      elapsedS += 0.05;
      const frame = director.step({
        routeS: s,
        maxRouteS: s,
        elapsedActiveS: elapsedS,
        dt: 0.05,
        reducedEffects: false,
        skipVisionLossSequences: false,
      });

      if (frame.enteredCinematicId === beat.eventId) {
        entered = true;
        // On the very first frame of cinematic entry, driving is locked BEFORE obscurity builds
        assert.equal(frame.vehicleEffects.drivingInputLocked, true);
        assert.equal(frame.visualEffects.visionObscurity, 0);
      }

      // Fundamental safety invariant: visionObscurity > 0 NEVER happens while driving is unlocked
      if (frame.visualEffects.visionObscurity > 0.001) {
        assert.equal(
          frame.vehicleEffects.drivingInputLocked,
          true,
          `Mile ${mile}: visionObscurity=${frame.visualEffects.visionObscurity} while unlocked!`,
        );
      }

      if (frame.vehicleEffects.drivingInputLocked) {
        lastFrameWhileLocked = frame;
      }

      maxObscurity = Math.max(maxObscurity, frame.visualEffects.visionObscurity);
      maxRed = Math.max(maxRed, frame.visualEffects.redClimaxIntensity);

      if (frame.exitedCinematicId === beat.eventId) {
        exited = true;
        clearedInputsOnExit = frame.shouldClearStaleInputs;
        assert.equal(frame.vehicleEffects.drivingInputLocked, false);
        assert.equal(frame.visualEffects.visionObscurity, 0);
        break;
      }
    }

    assert.equal(entered, true, `Mile ${mile} cinematic must enter`);
    assert.equal(exited, true, `Mile ${mile} cinematic must exit cleanly`);
    assert.equal(clearedInputsOnExit, true, `Mile ${mile} must clear stale held inputs on exit`);
    assert.ok(lastFrameWhileLocked !== null);
    assert.equal(
      lastFrameWhileLocked!.visualEffects.visionObscurity,
      0,
      `Mile ${mile}: visibility must already be 100% clear BEFORE control returns`,
    );

    if (mile === 9) {
      assert.ok(maxObscurity > 0.5, 'Mile 9 must produce automated vision obscurity');
    } else {
      assert.ok(maxRed > 0.5, 'Mile 11 must produce controlled red horizon climax');
    }
  }
});

test('Phase 05 — Accessible Skip Cinematic, skipVisionLossSequences, and Reduced Effects work safely', () => {
  // 1. Mid-cinematic manual skip
  {
    const { director } = createDirector('skip-mid-m9');
    const m9Beat = getStoryProfileByMile(9).requiredBeats[0];
    const s = m9Beat.triggerRouteS + 5;

    let frame = director.step({
      routeS: s,
      maxRouteS: s,
      elapsedActiveS: 10,
      dt: 0.1,
      reducedEffects: false,
      skipVisionLossSequences: false,
    });
    assert.equal(frame.vehicleEffects.cinematicActive, true);

    const skipped = director.skipActiveCinematic();
    assert.equal(skipped, true);

    frame = director.step({
      routeS: s,
      maxRouteS: s,
      elapsedActiveS: 10.1,
      dt: 0.1,
      reducedEffects: false,
      skipVisionLossSequences: false,
    });
    assert.equal(frame.vehicleEffects.cinematicActive, false);
    assert.equal(frame.vehicleEffects.drivingInputLocked, false);
    assert.equal(frame.visualEffects.visionObscurity, 0);
    assert.equal(frame.shouldClearStaleInputs, true);
    assert.ok(frame.diagnostics.cancelledCount >= 1);
    assert.ok(frame.diagnostics.cleanupCount >= 1);
  }

  // 2. Automatic bypass when skipVisionLossSequences is enabled
  {
    const { director, ledger } = createDirector('auto-skip-m9');
    const m9Beat = getStoryProfileByMile(9).requiredBeats[0];
    const s = m9Beat.triggerRouteS + 5;

    const frame = director.step({
      routeS: s,
      maxRouteS: s,
      elapsedActiveS: 10,
      dt: 0.1,
      reducedEffects: false,
      skipVisionLossSequences: true,
    });
    assert.equal(frame.vehicleEffects.cinematicActive, false);
    assert.equal(frame.vehicleEffects.drivingInputLocked, false);
    assert.equal(frame.visualEffects.visionObscurity, 0);
    assert.ok(ledger.hasTriggered(m9Beat.eventId), 'Bypassed cinematic is still recorded in ledger');
  }

  // 3. Reduced Effects caps flicker, VHS disturbance, red climax, and vision obscurity
  {
    const { director } = createDirector('reduced-fx-m11');
    const m11Beat = getStoryProfileByMile(11).requiredBeats[0];
    const s = m11Beat.triggerRouteS + 5;
    let peakRed = 0;
    let peakFlicker = 0;
    let peakVhs = 0;
    for (let i = 0; i < 160; i++) {
      const f = director.step({
        routeS: s,
        maxRouteS: s,
        elapsedActiveS: i * 0.1,
        dt: 0.1,
        reducedEffects: true,
        skipVisionLossSequences: false,
      });
      peakRed = Math.max(peakRed, f.visualEffects.redClimaxIntensity);
      peakFlicker = Math.max(peakFlicker, f.vehicleEffects.instrumentFlicker);
      peakVhs = Math.max(peakVhs, f.visualEffects.vhsDisturbance);
    }
    assert.ok(peakRed <= 0.46, `Reduced Effects redClimaxIntensity (${peakRed}) must stay capped`);
    assert.ok(peakFlicker <= 0.35, `Reduced Effects flicker (${peakFlicker}) must stay restrained`);
    assert.ok(peakVhs <= 0.3, `Reduced Effects vhsDisturbance (${peakVhs}) must stay restrained`);
  }
});

test('Phase 05 — Reversible vehicle overrides never corrupt authoritative CockpitState & headlights stay readable during manual driving', () => {
  const { director } = createDirector('reversible-m7-m8');
  const cockpit = createInitialCockpitState();
  cockpit.ignitionOn = true;
  cockpit.headlightsMode = 'low';
  cockpit.radio.power = false;

  // Mile 7 Rearview mirror anomaly must NOT force camera away from free_cabin
  const m7Beat = getStoryProfileByMile(7).requiredBeats[0];
  let sawMirrorAnomaly = false;
  for (let i = 0; i < 120; i++) {
    const f = director.step({
      routeS: m7Beat.triggerRouteS + 5,
      maxRouteS: m7Beat.triggerRouteS + 5,
      elapsedActiveS: i * 0.1,
      dt: 0.1,
      reducedEffects: false,
      skipVisionLossSequences: false,
    });
    assert.equal(f.visualEffects.cameraPolicy, 'free_cabin');
    assert.equal(f.vehicleEffects.drivingInputLocked, false);
    if (f.visualEffects.rearMirrorAnomaly > 0.2) {
      sawMirrorAnomaly = true;
    }
  }
  assert.equal(sawMirrorAnomaly, true, 'Mile 7 must produce rearview mirror anomaly');

  // Mile 8 Frost & unstable instruments must keep headlights >= 0.72 during manual driving
  const m8Beat = getStoryProfileByMile(8).requiredBeats[0];
  let sawFrost = false;
  for (let i = 0; i < 200; i++) {
    const f = director.step({
      routeS: m8Beat.triggerRouteS + 5,
      maxRouteS: m8Beat.triggerRouteS + 5,
      elapsedActiveS: 20 + i * 0.1,
      dt: 0.1,
      reducedEffects: false,
      skipVisionLossSequences: false,
    });
    assert.ok(
      f.vehicleEffects.headlightMultiplier >= 0.72,
      `Mile 8 manual driving headlightMultiplier (${f.vehicleEffects.headlightMultiplier}) must keep road readable`,
    );
    if (f.vehicleEffects.windshieldFrost > 0.3) {
      sawFrost = true;
    }
    stepCockpitState(
      cockpit,
      {
        speedMps: 18,
        engineRPM: 2400,
        fuelL: 40,
        fuelCapacityL: 60,
        coolantTempC: 88,
        distanceDeltaM: 1.8,
        postDepartureLocked: true,
        radioCursed: f.vehicleEffects.radioInterference > 0.25,
        elapsedS: 20 + i * 0.1,
      },
      0.1,
    );
  }
  assert.equal(sawFrost, true, 'Mile 8 must produce windshield frost');

  // Authoritative CockpitState remains completely uncorrupted
  assert.equal(cockpit.ignitionOn, true);
  assert.equal(cockpit.headlightsMode, 'low');
  assert.equal(cockpit.radio.power, false);

  // Clean reset returns neutral effects & zero active entities
  director.reset();
  const neutral = createNeutralVehicleEffects();
  const afterReset = director.step({
    routeS: 0,
    maxRouteS: 0,
    elapsedActiveS: 0,
    dt: 0,
    reducedEffects: false,
    skipVisionLossSequences: false,
  });
  assert.equal(afterReset.vehicleEffects.radioInterference, neutral.radioInterference);
  assert.equal(afterReset.vehicleEffects.instrumentFlicker, neutral.instrumentFlicker);
  assert.equal(afterReset.vehicleEffects.electricalCutout, neutral.electricalCutout);
  assert.equal(afterReset.vehicleEffects.drivingInputLocked, false);
  assert.equal(afterReset.entities.length, 0);
});

test('Phase 05 — Final Segment (17,702.784 m -> 18,702.784 m) tapers tension cleanly into calm recovery', () => {
  const { director } = createDirector('final-recovery-seed');
  const startFinal = CANONICAL_ELEVEN_MILES_METERS + 20;
  const endFinal = CANONICAL_TOTAL_JOURNEY_METERS - 20;

  const earlyFinal = director.step({
    routeS: startFinal,
    maxRouteS: startFinal,
    elapsedActiveS: 500,
    dt: 0.1,
    reducedEffects: false,
    skipVisionLossSequences: false,
  });
  assert.equal(earlyFinal.profile.mile, 12);

  // Advance across Final Segment
  let lateFinal = earlyFinal;
  for (let i = 0; i < 120; i++) {
    const s = startFinal + ((endFinal - startFinal) * i) / 119;
    lateFinal = director.step({
      routeS: s,
      maxRouteS: s,
      elapsedActiveS: 500 + i * 0.25,
      dt: 0.25,
      reducedEffects: false,
      skipVisionLossSequences: false,
    });
  }

  assert.equal(lateFinal.profile.mile, 12);
  assert.equal(lateFinal.visualEffects.redClimaxIntensity, 0, 'Final Segment must clear red climax');
  assert.equal(lateFinal.visualEffects.visionObscurity, 0, 'Final Segment must have full visibility');
  assert.equal(lateFinal.entities.length, 0, 'Final Segment must have zero horror entities');
  assert.ok(
    lateFinal.internalTension < 3.5,
    `Final Segment must taper tension cleanly (got ${lateFinal.internalTension})`,
  );
});
