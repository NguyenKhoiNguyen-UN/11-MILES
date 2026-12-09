export interface DebugToolsPolicyInput {
  isDev: boolean;
  enableDebugEnvFlag: boolean;
  urlSearch: string;
}

export interface DebugToolsPolicy {
  /** Whether the build itself permits diagnostic tools (dev mode or explicit VITE_ENABLE_DEBUG_TOOLS=true) */
  diagnosticBuildEnabled: boolean;
  /** Whether ?debug=1 is present in URL query string */
  debugQueryRequested: boolean;
  /** Whether the on-screen Dev Inspector & Benchmark panel may be displayed */
  inspectorVisible: boolean;
  /** Whether state-mutating debug helpers (mile jump, teleport, trigger ending, window hooks) are active */
  mutatingCommandsAllowed: boolean;
}

/**
 * Pure, unit-testable release gating policy (Phase 09 §16 & §22).
 *
 * Strictly enforces:
 * - Standard production builds (`isDev === false && enableDebugEnvFlag === false`) disable BOTH
 *   the debug inspector overlay AND state-mutating debug commands even if `?debug=1` is passed.
 * - Development builds (`isDev === true`) or explicit diagnostic builds (`VITE_ENABLE_DEBUG_TOOLS=true`)
 *   enable the inspector and benchmark controls ONLY when `?debug=1` is explicitly present.
 */
export function resolveDebugToolsPolicy(input: DebugToolsPolicyInput): DebugToolsPolicy {
  const diagnosticBuildEnabled = Boolean(input.isDev || input.enableDebugEnvFlag);
  const params = new URLSearchParams(input.urlSearch || '');
  const debugQueryRequested = params.get('debug') === '1';

  return {
    diagnosticBuildEnabled,
    debugQueryRequested,
    inspectorVisible: diagnosticBuildEnabled && debugQueryRequested,
    mutatingCommandsAllowed: diagnosticBuildEnabled,
  };
}

export function getRuntimeDebugToolsPolicy(): DebugToolsPolicy {
  const metaEnv =
    typeof import.meta !== 'undefined'
      ? ((import.meta as unknown as {
          env?: { DEV?: boolean; VITE_ENABLE_DEBUG_TOOLS?: string };
        }).env ?? undefined)
      : undefined;
  const isDev = Boolean(metaEnv?.DEV);
  const enableDebugEnvFlag = metaEnv?.VITE_ENABLE_DEBUG_TOOLS === 'true';
  const urlSearch = typeof window !== 'undefined' ? window.location.search : '';
  return resolveDebugToolsPolicy({ isDev, enableDebugEnvFlag, urlSearch });
}
