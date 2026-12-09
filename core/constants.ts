// Canonical SI & journey constants (1 world unit = 1 meter)
export const CANONICAL_METERS_PER_MILE = 1609.344;
export const STORY_MILE_COUNT = 11;
export const FINAL_STRETCH_METERS = 1000;
export const CANONICAL_ELEVEN_MILES_METERS = CANONICAL_METERS_PER_MILE * STORY_MILE_COUNT; // 17,702.784 m
export const CANONICAL_TOTAL_JOURNEY_METERS =
  CANONICAL_ELEVEN_MILES_METERS + FINAL_STRETCH_METERS; // 18,702.784 m

// Existing prototype preview scale preserved during Phase 01 transition until Phase 04 streaming
export const PROTOTYPE_METERS_PER_MILE = 300;
export const PROTOTYPE_TOTAL_METERS = PROTOTYPE_METERS_PER_MILE * STORY_MILE_COUNT;

// Fixed-timestep simulation parameters
export const FIXED_TIMESTEP_HZ = 60;
export const FIXED_TIMESTEP_S = 1 / FIXED_TIMESTEP_HZ;
export const MAX_FRAME_DELTA_S = 0.1;
export const MAX_SIM_SUBSTEPS = 5;

// Schema & storage versioning
export const SAVE_SCHEMA_VERSION = 1;
export const SETTINGS_STORAGE_KEY = 'eleven_miles_web_settings_v1';
export const DEFAULT_WORLD_SEED = '11M-2013-OCT-DANIEL';
