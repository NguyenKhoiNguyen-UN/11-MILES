export type AssetKind = 'gltf' | 'texture' | 'audio' | 'procedural';

export interface AssetManifestEntry {
  id: string;
  kind: AssetKind;
  path: string | null; // null indicates not yet supplied; procedural fallback active
  available: boolean;
  licenseStatus: 'procedural_internal' | 'pending_owner_supply' | 'verified_license';
  preserveOriginalGeometry?: boolean;
  fallbackStrategy: string;
  notes: string;
}

/**
 * Authoritative asset manifest for Phase 01+.
 * Explicitly records that no external GLB/audio files are present in the workspace yet.
 * When the owner supplies the high-detail Volvo 240 master asset (139,737 tris), it mounts at
 * /assets/models/volvo_240_master.glb without decimation or texture downscaling.
 */
export const ASSET_MANIFEST: readonly AssetManifestEntry[] = [
  {
    id: 'volvo_240_phase03',
    kind: 'gltf',
    path: '/assets/model/Volvo240.glb',
    available: true,
    licenseStatus: 'verified_license',
    preserveOriginalGeometry: true,
    fallbackStrategy:
      'Temporary procedural 1980s sedan in VehicleAssetAdapter when GLB is absent or load fails',
    notes:
      'Supplied high-detail Volvo 240 GLB (352,462 active tris in Scene/Chassis, 11 packed textures, 4 archived legacy nodes excluded from rendering). Preserved without decimation or texture downscaling.',
  },
  {
    id: 'volvo_240_master',
    kind: 'gltf',
    path: '/assets/models/volvo_240_master.glb',
    available: false,
    licenseStatus: 'pending_owner_supply',
    preserveOriginalGeometry: true,
    fallbackStrategy:
      'Retained unavailable master path for AssetManager missing-GLB fallback regression validation; active runtime uses volvo_240_phase03 (/assets/model/Volvo240.glb).',
    notes:
      'Blender master reference entry retained so Phase 01 missing-asset fallback tests stay deterministic; active supplied GLB is registered under volvo_240_phase03.',
  },
  {
    id: 'phase02_prep_pbr_textures',
    kind: 'procedural',
    path: null,
    available: true,
    licenseStatus: 'procedural_internal',
    fallbackStrategy:
      'CanvasTexture sRGB albedo + linear bump maps (plaster, oak planks, concrete, corrugated steel, siding, wet asphalt, 2013 documents & signage)',
    notes: 'Generated deterministically in src/world/prepTextures.ts for Phase 02 Opening & Preparation.',
  },
  {
    id: 'road_asphalt_procedural',
    kind: 'procedural',
    path: null,
    available: true,
    licenseStatus: 'procedural_internal',
    fallbackStrategy:
      'Phase 04 WorldAssetLibrary procedural PBR CanvasTexture sets (damp_asphalt, rough_patched Mile 2, cracked_asphalt, ash_asphalt, gravel shoulders) with sRGB albedo + roughness + bump maps',
    notes:
      'Generated deterministically in src/world/worldAssetLibrary.ts (zero external downloads required).',
  },
  {
    id: 'forest_ground_procedural',
    kind: 'procedural',
    path: null,
    available: true,
    licenseStatus: 'procedural_internal',
    fallbackStrategy:
      'Phase 04 WorldAssetLibrary vertex-colored procedural terrain + composite botanical multi-species meshes (pine, spruce, birch, snag, ferns, shrubs, boulders, fallen logs, timber/wire fences, animated Moonlit Lake water shader)',
    notes:
      'Generated deterministically in src/world/worldAssetLibrary.ts & streamed via src/world/chunkStreamer.ts across 93 1:1 chunks.',
  },
  {
    id: 'audio_procedural_synth',
    kind: 'procedural',
    path: null,
    available: true,
    licenseStatus: 'procedural_internal',
    fallbackStrategy:
      'Web Audio API procedural synthesizer (engine, indoor/outdoor rain, factory hum, fluorescent buzz, pump fill, knocks, stingers)',
    notes: 'Generated in src/game/audio.ts; spatial & layered audio upgrade in Phase 07.',
  },
];
