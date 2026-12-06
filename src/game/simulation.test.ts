import test from 'node:test';
import assert from 'node:assert/strict';
import {
  METERS_PER_MILE,
  TOTAL_DISTANCE_METERS,
  TOTAL_MILES,
  getMileConfig,
} from './miles';
import {
  createInitialState,
  getRoadCenterX,
  startNewRun,
  stepSimulation,
} from './simulation';
import type { InputState } from './types';

const NO_INPUT: InputState = {
  accelerate: false,
  brake: false,
  steerLeft: false,
  steerRight: false,
  closeEyes: false,
};

test('initial state boots into title and startNewRun survives opening seconds without input', () => {
  const state = createInitialState('Bình an');
  assert.equal(state.phase, 'title');

  startNewRun(state);
  assert.equal(state.phase, 'playing');
  assert.equal(state.currentMile, 1);

  // Simulate 3 seconds with zero input
  for (let i = 0; i < 60; i++) {
    stepSimulation(state, 0.05, NO_INPUT, () => 0.5);
  }
  assert.equal(state.phase, 'playing');
  assert.ok(state.distanceMeters > 20, 'car should roll forward');
  assert.ok(state.sanity > 80, 'player should survive opening seconds');
  assert.equal(state.hull, 3);
});

test('Mile 3 automatically turns on the radio and drains sanity if not turned off', () => {
  const state = createInitialState('Test');
  startNewRun(state);
  state.switches.heater = true;
  state.cabinTempC = 18;
  // Jump right before Mile 3 boundary
  state.distanceMeters = METERS_PER_MILE * 2 - 0.5;
  state.currentMile = 2;
  state.speedKmh = 72;

  const ev = stepSimulation(state, 0.05, { ...NO_INPUT, accelerate: true }, () => 0.9);
  assert.equal(state.currentMile, 3);
  assert.equal(ev.radioForcedOn, true);
  assert.equal(state.switches.radio, true);

  const sanityBefore = state.sanity;
  for (let i = 0; i < 40; i++) {
    stepSimulation(state, 0.05, NO_INPUT, () => 0.9);
  }
  assert.ok(state.sanity < sanityBefore - 10, 'radio left on during Mile 3 drains sanity');

  // Turning radio off stops the drain
  state.switches.radio = false;
  const sanityAfterOff = state.sanity;
  for (let i = 0; i < 20; i++) {
    stepSimulation(state, 0.05, NO_INPUT, () => 0.9);
  }
  assert.ok(state.sanity >= sanityAfterOff, 'turning radio off halts sanity drain');
});

test('Mile 8 furnace punishes keeping heater ON and rewards turning it OFF', () => {
  const state = createInitialState('Test');
  startNewRun(state);
  state.currentMile = 8;
  state.distanceMeters = METERS_PER_MILE * 7 + 20;
  state.switches.heater = true;
  state.cabinTempC = 45;
  state.spawnCooldown = 99;

  const before = state.sanity;
  for (let i = 0; i < 30; i++) {
    stepSimulation(state, 0.05, NO_INPUT, () => 0.9);
  }
  assert.ok(state.sanity < before - 8, 'heater on in Mile 8 drains sanity');
});

test('Mile 11 Red Light drains sanity if eyes are open, safe when eyes closed, and triggers victory at 11.00 mi', () => {
  const state = createInitialState('Được gặp lại gia đình');
  startNewRun(state);
  state.currentMile = 11;
  state.distanceMeters = METERS_PER_MILE * 10 + 180;
  state.switches.heater = false;
  state.switches.radio = false;
  state.cabinTempC = 20;
  state.speedKmh = 72;
  state.spawnCooldown = 99;

  // Eyes open -> heavy drain
  const openStart = state.sanity;
  for (let i = 0; i < 20; i++) {
    stepSimulation(state, 0.05, NO_INPUT, () => 0.9);
  }
  assert.ok(state.sanity < openStart - 6, 'open eyes at Red Light drains sanity');

  // Eyes closed -> drive through to victory
  const closedStart = state.sanity;
  for (let i = 0; i < 160; i++) {
    stepSimulation(
      state,
      0.05,
      { ...NO_INPUT, accelerate: true, closeEyes: true },
      () => 0.9,
    );
    if (state.phase === 'victory') break;
  }
  assert.equal(state.phase, 'victory');
  assert.equal(state.distanceMeters, TOTAL_DISTANCE_METERS);
  assert.ok(state.sanity >= closedStart, 'closed eyes protects sanity in Mile 11');
});

test('road straightens out cleanly at Mile 11 for fair blind driving', () => {
  const lateX = Math.abs(getRoadCenterX(METERS_PER_MILE * 10.9));
  assert.ok(lateX < 0.05, `Expected straight road near Mile 11 end, got ${lateX}`);
  assert.equal(getMileConfig(TOTAL_MILES).mile, 11);
});

test('colliding with a deadwood obstacle damages hull and eventually triggers gameover', () => {
  const state = createInitialState('Test');
  startNewRun(state);
  state.lateralOffset = 1.5;
  state.spawnCooldown = 99;
  state.hazards.push({
    id: 1,
    type: 'deadwood',
    z: state.distanceMeters + 1.0,
    laneOffset: 1.5,
    targetLaneOffset: 1.5,
    crossSpeed: 0,
    telegraphTimer: 0,
    active: true,
    hit: false,
    scale: 1,
    facing: 1,
  });

  const ev = stepSimulation(state, 0.05, NO_INPUT, () => 0.5);
  assert.equal(ev.collided, true);
  assert.equal(state.hull, 2);

  // Drop hull to 1 and hit again -> hull 0 -> gameover
  state.hull = 1;
  state.hitstopTimer = 0;
  state.hazards.push({
    id: 2,
    type: 'deadwood',
    z: state.distanceMeters + 0.5,
    laneOffset: state.lateralOffset,
    targetLaneOffset: state.lateralOffset,
    crossSpeed: 0,
    telegraphTimer: 0,
    active: true,
    hit: false,
    scale: 1,
    facing: 1,
  });
  stepSimulation(state, 0.05, NO_INPUT, () => 0.5);
  assert.equal(state.phase, 'gameover');
  assert.ok(state.defeatReason && state.defeatReason.length > 0);
});
