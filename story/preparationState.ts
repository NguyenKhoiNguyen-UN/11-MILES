import {
  DANIEL_PROFILE,
  PREP_ITEMS,
  getPrepItemDef,
  type PrepItemId,
  type VehicleStorageSlot,
} from './phase02Data';

export interface StoredPrepItem {
  id: PrepItemId;
  slot: VehicleStorageSlot;
  accessibleInCabin: boolean;
}

export interface PreparationState {
  cashUsd: number;
  debtUsd: number;
  fuelL: number;
  fuelCapacityL: number;
  fuelPricePerL: number;
  collected: Record<PrepItemId, StoredPrepItem | undefined>;
  inspectedIds: string[];
  talkedToAttendant: boolean;
  visitedStation: boolean;
  inVehicle: boolean;
  exteriorInspectionCam: boolean;
  houseDoorOpen: boolean;
  garageExitOpen: boolean;
  storeDoorOpen: boolean;
  departureConfirmed: boolean;
}

export function createInitialPreparationState(): PreparationState {
  const keysDef = getPrepItemDef('car_keys');
  return {
    cashUsd: DANIEL_PROFILE.startingCashUsd,
    debtUsd: DANIEL_PROFILE.debtUsd,
    fuelL: DANIEL_PROFILE.initialFuelL,
    fuelCapacityL: DANIEL_PROFILE.fuelCapacityL,
    fuelPricePerL: DANIEL_PROFILE.fuelPricePerL,
    collected: {
      // Daniel picks up his car keys at the end of the opening cinematic (75-88s)
      car_keys: {
        id: 'car_keys',
        slot: keysDef.defaultSlot,
        accessibleInCabin: true,
      },
      wallet: undefined,
      narrative_notes: undefined,
      flashlight: undefined,
      spare_batteries: undefined,
      water_bottle: undefined,
      jacket: undefined,
      family_photo: undefined,
    },
    inspectedIds: [],
    talkedToAttendant: false,
    visitedStation: false,
    inVehicle: false,
    exteriorInspectionCam: false,
    houseDoorOpen: false,
    garageExitOpen: true,
    storeDoorOpen: false,
    departureConfirmed: false,
  };
}

export function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Exact USD cost required to top up the tank to 100% (60L).
 */
export function getRemainingFullTankCost(state: PreparationState): number {
  const missingLiters = Math.max(0, state.fuelCapacityL - state.fuelL);
  return roundCents(missingLiters * state.fuelPricePerL);
}

/**
 * Discretionary funds above the guaranteed full-tank reserve.
 * Guarantees optional purchases can NEVER prevent the player from affording a full tank.
 */
export function getDiscretionaryCash(state: PreparationState): number {
  return Math.max(0, roundCents(state.cashUsd - getRemainingFullTankCost(state)));
}

export function getMissingMandatoryItems(state: PreparationState): PrepItemId[] {
  return PREP_ITEMS.filter((item) => item.mandatory && !state.collected[item.id]).map(
    (item) => item.id,
  );
}

export function isItemAccessibleAfterDeparture(slot: VehicleStorageSlot): boolean {
  return slot !== 'trunk';
}

export function collectPrepItem(
  state: PreparationState,
  itemId: PrepItemId,
  slotOverride?: VehicleStorageSlot,
): { ok: boolean; reason?: string; costUsd: number } {
  if (state.departureConfirmed) {
    return { ok: false, reason: 'departure_locked', costUsd: 0 };
  }
  if (state.collected[itemId]) {
    return { ok: false, reason: 'already_collected', costUsd: 0 };
  }

  const def = getPrepItemDef(itemId);
  const price = roundCents(def.priceUsd);

  if (price > 0) {
    // Budget protection: optional purchases cannot encroach on full-tank fuel reserve
    const spendable = def.mandatory ? state.cashUsd : getDiscretionaryCash(state);
    if (price > spendable + 1e-6) {
      return { ok: false, reason: 'reserved_for_fuel', costUsd: 0 };
    }
    if (price > state.cashUsd + 1e-6) {
      return { ok: false, reason: 'insufficient_funds', costUsd: 0 };
    }
    state.cashUsd = Math.max(0, roundCents(state.cashUsd - price));
  }

  const slot = slotOverride ?? def.defaultSlot;
  state.collected[itemId] = {
    id: itemId,
    slot,
    accessibleInCabin: isItemAccessibleAfterDeparture(slot),
  };

  return { ok: true, costUsd: price };
}

export function assignItemStorageSlot(
  state: PreparationState,
  itemId: PrepItemId,
  slot: VehicleStorageSlot,
): boolean {
  if (state.departureConfirmed) return false;
  const existing = state.collected[itemId];
  if (!existing) return false;
  existing.slot = slot;
  existing.accessibleInCabin = isItemAccessibleAfterDeparture(slot);
  return true;
}

export function calculateFuelPurchase(
  state: PreparationState,
  requestedLiters: number,
): { litersToAdd: number; costUsd: number; canAfford: boolean } {
  const spaceL = Math.max(0, state.fuelCapacityL - state.fuelL);
  const clampedL = Math.max(0, Math.min(spaceL, requestedLiters));
  const rawCost = roundCents(clampedL * state.fuelPricePerL);
  if (rawCost <= state.cashUsd + 1e-6) {
    return {
      litersToAdd: Math.round(clampedL * 100) / 100,
      costUsd: rawCost,
      canAfford: clampedL > 0.01,
    };
  }
  const affordableL = Math.floor((state.cashUsd / state.fuelPricePerL) * 10) / 10;
  const boundedL = Math.max(0, Math.min(spaceL, affordableL));
  return {
    litersToAdd: boundedL,
    costUsd: roundCents(boundedL * state.fuelPricePerL),
    canAfford: boundedL > 0.01,
  };
}

export function purchaseFuel(
  state: PreparationState,
  requestedLiters: number,
): { ok: boolean; litersAdded: number; costUsd: number; reason?: string } {
  if (state.departureConfirmed) {
    return { ok: false, litersAdded: 0, costUsd: 0, reason: 'departure_locked' };
  }
  const quote = calculateFuelPurchase(state, requestedLiters);
  if (!quote.canAfford || quote.litersToAdd <= 0) {
    return { ok: false, litersAdded: 0, costUsd: 0, reason: 'tank_full_or_no_funds' };
  }
  state.fuelL = Math.min(
    state.fuelCapacityL,
    Math.round((state.fuelL + quote.litersToAdd) * 100) / 100,
  );
  state.cashUsd = Math.max(0, roundCents(state.cashUsd - quote.costUsd));
  state.visitedStation = true;
  return { ok: true, litersAdded: quote.litersToAdd, costUsd: quote.costUsd };
}

export function markInspected(state: PreparationState, loreId: string): void {
  if (!state.inspectedIds.includes(loreId)) {
    state.inspectedIds.push(loreId);
  }
  if (loreId === 'attendant_dialogue') {
    state.talkedToAttendant = true;
    state.visitedStation = true;
  }
}

export function canConfirmDeparture(state: PreparationState): {
  allowed: boolean;
  missingMandatory: PrepItemId[];
  tankFull: boolean;
} {
  const missingMandatory = getMissingMandatoryItems(state);
  const tankFull = state.fuelL >= state.fuelCapacityL - 0.1;
  return {
    allowed: missingMandatory.length === 0,
    missingMandatory,
    tankFull,
  };
}

export function getCabinAccessibleItems(state: PreparationState): StoredPrepItem[] {
  return Object.values(state.collected).filter(
    (entry): entry is StoredPrepItem => Boolean(entry && entry.accessibleInCabin),
  );
}
