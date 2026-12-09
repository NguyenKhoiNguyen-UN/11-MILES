export type AssetKind = 'gltf' | 'texture' | 'audio' | 'video' | 'procedural';

export interface AssetManifestEntry {
  id: string;
  kind: AssetKind;
  path: string | null; // null indicates not yet supplied; procedural fallback active
  available: boolean;
  licenseStatus: 'procedural_internal' | 'pending_owner_supply' | 'verified_license';
  preserveOriginalGeometry?: boolean;
  sha256?: string;
  fallbackStrategy: string;
  notes: string;
}

/**
 * Authoritative asset manifest for Phase 09+.
 * Volvo240.glb is shared across ALL scenes featuring Daniel Miller's vehicle via SharedVolvoAssetCache
 * (Menu, Opening, House/Garage, Preparation, Station, Departure, 11-Mile Journey, Final Stretch, Epilogue).
 */
export const ASSET_MANIFEST: readonly AssetManifestEntry[] = [
  {
    id: 'volvo_240_phase03',
    kind: 'gltf',
    path: '/assets/model/Volvo240.glb',
    available: true,
    licenseStatus: 'verified_license',
    preserveOriginalGeometry: true,
    sha256: '20fbd9fd11260a981c26b6dd409dcf407e88a630e31a55b22948debaa60caa22',
    fallbackStrategy:
      'Explicit error/retry gate in Story Mode; temporary fallback strictly for missing-asset unit tests',
    notes:
      'Supplied high-detail Volvo 240 GLB (21,130,228 bytes; 352,462 active tris in Scene/Chassis, 11 packed textures, 4 archived legacy nodes excluded). Shared via single cache across ALL Daniel Miller scenes; external rights/license attribution must be documented before commercial release.',
  },
  {
    id: 'flux_intro_video',
    kind: 'video',
    path: '/assets/flux-intro.mp4',
    available: true,
    licenseStatus: 'verified_license',
    sha256: 'fde5b8bca622377ab2f57be6bd8e01955a6e0b83cec776c7c3e3c84fe636867b',
    fallbackStrategy:
      'Non-blocking fail-open startup in FluxIntroOverlay if playback is blocked or file is absent',
    notes:
      'Supplied Flux Studio startup branding intro video (445,202 bytes). Single player in FluxIntroOverlay.tsx; plays once on startup and never replays on restart or return to menu.',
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
