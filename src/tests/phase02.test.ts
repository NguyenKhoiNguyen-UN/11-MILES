import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../core/eventBus';
import { InputRouter } from '../core/inputRouter';
import { GameStateMachine } from '../core/stateMachine';
import {
  evaluateOpeningStoryboard,
  OPENING_SHOTS,
  OPENING_SUBTITLES,
  OPENING_TOTAL_DURATION_S,
} from '../story/openingStoryboard';
import { DANIEL_PROFILE, INSPECTABLE_LORE } from '../story/phase02Data';
import {
  assignItemStorageSlot,
  calculateFuelPurchase,
  canConfirmDeparture,
  collectPrepItem,
  createInitialPreparationState,
  getCabinAccessibleItems,
  getDiscretionaryCash,
  getRemainingFullTankCost,
  markInspected,
  purchaseFuel,
} from '../story/preparationState';
import {
  computePrepCamera,
  createInitialPrepControllerState,
  resolveCircleAabbCollisions,
  stepPrepController,
} from '../world/prepController';

test('Story profile and 108s Opening Storyboard cover all 8 canonical segments without seams or ritual instructions', () => {
  assert.equal(DANIEL_PROFILE.fullName, 'Daniel Miller');
  assert.equal(DANIEL_PROFILE.dateLabel, 'October 2013');
  assert.equal(DANIEL_PROFILE.debtUsd, 28450);
  assert.equal(DANIEL_PROFILE.startingCashUsd, 47.5);
  assert.equal(OPENING_TOTAL_DURATION_S, 108);
  assert.equal(OPENING_SHOTS.length, 8);

  // Verify contiguous coverage from 0s to 108s
  assert.equal(OPENING_SHOTS[0].startS, 0);
  for (let i = 1; i < OPENING_SHOTS.length; i++) {
    assert.equal(OPENING_SHOTS[i].startS, OPENING_SHOTS[i - 1].endS);
  }
  assert.equal(OPENING_SHOTS[OPENING_SHOTS.length - 1].endS, 108);

  // Sample key storyboard moments
  const factoryEval = evaluateOpeningStoryboard(5);
  assert.equal(factoryEval.shot.id, 'factory_exit');
  assert.equal(factoryEval.letterboxAlpha, 1);

  const billsEval = evaluateOpeningStoryboard(46);
  assert.equal(billsEval.shot.id, 'overdue_bills_closeup');
  assert.ok(billsEval.subtitle?.en.includes('There has to be another way.'));

  const forumEval = evaluateOpeningStoryboard(62);
  assert.equal(forumEval.shot.id, 'forum_discovery');
  assert.equal(forumEval.monitorLit, true);

  const keysEval = evaluateOpeningStoryboard(85);
  assert.equal(keysEval.shot.id, 'hesitation_keys');
  assert.ok(keysEval.keysLiftedProgress > 0.5);

  const garageEval = evaluateOpeningStoryboard(94);
  assert.equal(garageEval.shot.id, 'garage_reveal');
  assert.equal(garageEval.garageLightIntensity, 1);

  const titleEval = evaluateOpeningStoryboard(103);
  assert.equal(titleEval.shot.id, 'title_reveal_handoff');
  assert.equal(titleEval.titleCardAlpha, 1);

  const endEval = evaluateOpeningStoryboard(108);
  assert.equal(endEval.finished, true);
  assert.equal(endEval.letterboxAlpha, 0);

  // Bilingual EN + VI subtitles exist for every subtitle entry
  for (const sub of OPENING_SUBTITLES) {
    assert.ok(sub.en.length > 0 && sub.vi.length > 0);
  }
  // Ensure inspectable lore stays strictly fictional with no actionable ritual instructions
  assert.ok(INSPECTABLE_LORE.computer_forum.bodyEn.includes('fictional'));
});

test('Phase 02 fuel economy ($47.50 start, 20->60L at $0.90/L = $36.00) and budget reserve protection hold strictly', () => {
  const prep = createInitialPreparationState();
  assert.equal(prep.cashUsd, 47.5);
  assert.equal(prep.fuelL, 20);
  assert.equal(prep.fuelCapacityL, 60);
  assert.equal(prep.fuelPricePerL, 0.9);

  // Full tank cost from 20L to 60L = 40 * $0.90 = $36.00; discretionary cash = $11.50
  assert.equal(getRemainingFullTankCost(prep), 36);
  assert.equal(getDiscretionaryCash(prep), 11.5);

  // Buying optional Spare Batteries ($3.50) succeeds because $11.50 discretionary covers it
  const buyBat = collectPrepItem(prep, 'spare_batteries');
  assert.equal(buyBat.ok, true);
  assert.equal(buyBat.costUsd, 3.5);
  assert.equal(prep.cashUsd, 44.0);
  assert.equal(getDiscretionaryCash(prep), 8.0);

  // Player can STILL afford a complete 60L refill ($36.00), leaving $8.00 (>= 0)
  const quote = calculateFuelPurchase(prep, 40);
  assert.equal(quote.canAfford, true);
  assert.equal(quote.litersToAdd, 40);
  assert.equal(quote.costUsd, 36.0);

  const refill = purchaseFuel(prep, 40);
  assert.equal(refill.ok, true);
  assert.equal(prep.fuelL, 60);
  assert.equal(prep.cashUsd, 8.0);
  assert.ok(prep.cashUsd >= 0);

  // Trying to overfill when full fails cleanly without charging negative cash
  const overfill = purchaseFuel(prep, 10);
  assert.equal(overfill.ok, false);
  assert.equal(prep.cashUsd, 8.0);
});

test('Budget protection blocks optional purchase if it would prevent affording a full tank', () => {
  const prep = createInitialPreparationState();
  // Simulate player having only $37.00 left while needing $36.00 for full tank (only $1.00 discretionary)
  prep.cashUsd = 37.0;
  assert.equal(getDiscretionaryCash(prep), 1.0);

  const blocked = collectPrepItem(prep, 'spare_batteries'); // $3.50 > $1.00
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'reserved_for_fuel');
  assert.equal(prep.cashUsd, 37.0);
});

test('Mandatory items gate departure and trunk items become inaccessible after departure', () => {
  const prep = createInitialPreparationState();
  // Car keys are carried from opening, but wallet & narrative_notes are still missing
  assert.equal(canConfirmDeparture(prep).allowed, false);
  assert.deepEqual(canConfirmDeparture(prep).missingMandatory, ['wallet', 'narrative_notes']);

  assert.equal(collectPrepItem(prep, 'wallet').ok, true);
  assert.equal(collectPrepItem(prep, 'narrative_notes').ok, true);
  assert.equal(collectPrepItem(prep, 'flashlight').ok, true);
  assert.equal(collectPrepItem(prep, 'jacket').ok, true);

  // Move jacket to trunk -> must NOT be cabin-accessible after departure
  assert.equal(assignItemStorageSlot(prep, 'jacket', 'trunk'), true);
  const cabinIds = getCabinAccessibleItems(prep).map((i) => i.id);
  assert.ok(cabinIds.includes('flashlight'));
  assert.ok(!cabinIds.includes('jacket'));

  markInspected(prep, 'attendant_dialogue');
  assert.equal(prep.talkedToAttendant, true);
  assert.equal(canConfirmDeparture(prep).allowed, true);

  // Once departureConfirmed = true, no further slot moves or purchases are allowed
  prep.departureConfirmed = true;
  assert.equal(assignItemStorageSlot(prep, 'jacket', 'passenger_seat'), false);
  assert.equal(purchaseFuel(prep, 10).ok, false);
});

test('First-person collision, pre-departure exterior cam, and post-departure cabin/camera locks work strictly', () => {
  const prep = createInitialPreparationState();
  const ctrl = createInitialPrepControllerState();

  // Circle vs AABB prevents walking through solid wall at x = 1.5
  const blocked = resolveCircleAabbCollisions(1.42, 0.0, 0.34, [
    { id: 'wall', minX: 1.39, maxX: 1.61, minZ: -2, maxZ: 2, active: true },
  ]);
  assert.ok(blocked.x <= 1.06, `Expected wall pushback, got x=${blocked.x}`);

  // Walking forward moves player smoothly
  const startZ = ctrl.playerZ;
  stepPrepController(
    ctrl,
    prep,
    {
      forward: true,
      backward: false,
      left: false,
      right: false,
      turnLeft: false,
      turnRight: false,
      lookDeltaX: 0,
      lookDeltaY: 0,
    },
    [],
    0.25,
  );
  assert.notEqual(ctrl.playerZ, startZ);

  // Exterior camera works ONLY before departure confirmation
  prep.inVehicle = true;
  prep.exteriorInspectionCam = true;
  const extCam = computePrepCamera(ctrl, prep, 0);
  const extPosY = extCam.position.y;
  assert.ok(extPosY > 2.0, 'Pre-departure exterior camera elevates behind car');

  // After departureConfirmed = true, computePrepCamera forces cabin-locked view even if flag was true
  prep.departureConfirmed = true;
  const lockedCam = computePrepCamera(ctrl, prep, 0);
  assert.ok(lockedCam.position.y < 1.4, 'Post-departure forces driver cabin height');

  // InputRouter blocks toggle_exterior_cam when exteriorCameraLocked = true
  const sm = new GameStateMachine(new EventBus(), 'PREPARATION_HOME');
  const fired: string[] = [];
  let extLocked = false;
  const router = new InputRouter({
    getPermissions: () => sm.getPermissions(),
    getControlLocks: () => ({
      drivingLocked: false,
      cabinExitLocked: extLocked,
      exteriorCameraLocked: extLocked,
      lockReason: null,
    }),
    isMenuState: () => false,
    isPaused: () => false,
    onAction: (a) => fired.push(a),
  });

  router.simulateKeyEvent('KeyV', true);
  assert.deepEqual(fired, ['toggle_exterior_cam']);

  extLocked = true;
  router.simulateKeyEvent('KeyV', true);
  assert.deepEqual(fired, ['toggle_exterior_cam'], 'KeyV must NOT fire once exteriorCameraLocked');

  router.dispose();
  sm.dispose();
});

test('State machine supports complete Story Mode flow MENU -> OPENING -> PREPARATION_HOME -> PREPARATION_STATION -> DEPARTURE -> FICTIONAL_TRANSITION -> JOURNEY', () => {
  const sm = new GameStateMachine(new EventBus(), 'MENU');
  assert.equal(sm.transition('OPENING'), true);
  assert.equal(sm.getPermissions().drivingInputAllowed, false);

  // Skipping opening goes to PREPARATION_HOME
  assert.equal(sm.transition('PREPARATION_HOME'), true);
  assert.equal(sm.getPermissions().walkingInputAllowed, true);

  assert.equal(sm.transition('PREPARATION_STATION'), true);
  assert.equal(sm.transition('DEPARTURE'), true);
  // Canceling departure returns safely to preparation
  assert.equal(sm.transition('PREPARATION_STATION'), true);
  assert.equal(sm.transition('DEPARTURE'), true);

  // Confirmed departure enters FICTIONAL_TRANSITION with drivingInputAllowed = false
  assert.equal(sm.transition('FICTIONAL_TRANSITION'), true);
  assert.equal(sm.getPermissions().drivingInputAllowed, false);
  assert.equal(sm.getPermissions().walkingInputAllowed, false);

  assert.equal(sm.transition('JOURNEY'), true);
  assert.equal(sm.getPermissions().drivingInputAllowed, true);
  sm.dispose();
});
