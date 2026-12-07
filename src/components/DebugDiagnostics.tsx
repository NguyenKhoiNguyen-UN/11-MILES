import React from 'react';
import type { EngineDiagnostics } from '../core/schemas';
import type { GraphicsQualityPreset } from '../rendering/graphicsPresets';

interface DebugDiagnosticsProps {
  diagnostics: EngineDiagnostics | null;
  vhsEnabled?: boolean;
  reducedEffects?: boolean;
  graphicsQuality?: GraphicsQualityPreset;
  onJumpToMile?: (mile: number) => void;
  onSkipCinematic?: () => void;
  onToggleVhs?: () => void;
  onToggleReducedEffects?: () => void;
  onSetGraphicsQuality?: (quality: GraphicsQualityPreset) => void;
}

/**
 * Developer-only Story, World & Rendering Inspector. Strictly hidden from release UI; rendered ONLY when ?debug=1 is present.
 * Displays Phase 04 world metrics + Phase 05 StoryDirector lifecycle + Phase 06 WebGL rendering & performance telemetry.
 */
export const DebugDiagnostics: React.FC<DebugDiagnosticsProps> = ({
  diagnostics,
  vhsEnabled = true,
  reducedEffects = false,
  graphicsQuality = 'high',
  onJumpToMile,
  onSkipCinematic,
  onToggleVhs,
  onToggleReducedEffects,
  onSetGraphicsQuality,
}) => {
  if (!diagnostics) return null;

  const mandatoryDone = diagnostics.storyCompletedMandatoryIds?.length ?? 0;
  const mandatoryPending = diagnostics.storyPendingMandatoryIds?.length ?? 12;
  const mandatoryTotal = diagnostics.storyTotalMandatoryCount ?? 12;
  const rt = diagnostics.renderTelemetry;

  return (
    <aside
      data-testid="debug-diagnostics"
      aria-label="Story, World & Rendering Diagnostics"
      className="pointer-events-auto fixed top-20 right-4 z-40 w-[23rem] max-h-[calc(100vh-7rem)] overflow-y-auto bg-[#07090c]/94 border border-[#e5e2d9]/25 p-3 font-mono-hud text-[11px] leading-snug text-[#cbd5e1]"
    >
      <div className="flex items-center justify-between text-[#f59e0b] font-semibold mb-1.5">
        <span>DEV INSPECTOR (P06)</span>
        <span className="text-[10px] text-[#94a3b8]">
          {diagnostics.worldGeneratorVersion ?? 'p04'}
        </span>
      </div>

      {/* Core Engine & World Telemetry */}
      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
        <span className="text-[#94a3b8]">State:</span>
        <span>
          {diagnostics.state}
          {diagnostics.paused ? ' [PAUSED]' : ''}
        </span>
        <span className="text-[#94a3b8]">Seed:</span>
        <span className="truncate">{diagnostics.worldSeed}</span>
        <span className="text-[#94a3b8]">Mile / Chunk:</span>
        <span>
          M{String(diagnostics.mileIndex).padStart(2, '0')} / C
          {String(diagnostics.chunkIndex ?? 0).padStart(2, '0')} (93)
        </span>
        <span className="text-[#94a3b8]">RouteS / Max:</span>
        <span>
          {diagnostics.routeS.toFixed(1)} / {diagnostics.maxRouteS.toFixed(1)} m
        </span>
        <span className="text-[#94a3b8]">Chunks Act/Peak:</span>
        <span>
          {diagnostics.activeChunkCount ?? 0} / {diagnostics.peakActiveChunkCount ?? 0} (
          {diagnostics.graphicsQuality ?? graphicsQuality})
        </span>
        <span className="text-[#94a3b8]">Loops / Inputs:</span>
        <span>
          {diagnostics.activeLoops} / {diagnostics.activeInputListeners}
        </span>
      </div>

      {/* Phase 06 Rendering & Performance Telemetry */}
      {rt && (
        <div className="mt-2 pt-2 border-t border-[#e5e2d9]/18">
          <div className="flex items-center justify-between text-[#34d399] font-semibold mb-1">
            <span>RENDERING &amp; PERF (P06)</span>
            <span className="text-[10px] text-[#94a3b8]">
              {rt.isSoftwareGl ? 'SW-GL' : 'HW-GPU'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
            <span className="text-[#94a3b8]">FPS / Med / p95:</span>
            <span>
              {rt.fps.toFixed(1)} / {rt.medianFrameMs.toFixed(1)}ms / {rt.p95FrameMs.toFixed(1)}ms
            </span>
            <span className="text-[#94a3b8]">Calls / Tris:</span>
            <span>
              {rt.drawCalls} / {rt.renderedTriangles.toLocaleString()}
            </span>
            <span className="text-[#94a3b8]">Geo / Tex Mem:</span>
            <span>
              {rt.geometries} / {rt.textures}
            </span>
            <span className="text-[#94a3b8]">Render Scale:</span>
            <span>
              {Math.round(rt.renderScale * 100)}% ({rt.adaptiveResolutionEnabled ? 'AUTO' : 'FIXED'})
            </span>
            <span className="text-[#94a3b8]">Shadows / Mirror:</span>
            <span>
              {rt.shadowMapEnabled ? `${rt.shadowMapSize}px` : 'OFF'} /{' '}
              {rt.mirrorPassActive ? rt.mirrorMode : 'fallback'}
            </span>
            <span className="text-[#94a3b8]">VHS / Target:</span>
            <span>
              {rt.vhsPostPassActive ? 'WebGL ON' : 'BYPASS'} / {rt.hdrRenderTarget ? 'HDR16F' : 'LDR8'}
            </span>
          </div>
          <div className="mt-1 text-[10px] text-[#94a3b8] truncate" title={rt.gpuRenderer}>
            GPU: {rt.gpuRenderer}
          </div>
        </div>
      )}

      {/* Phase 05 StoryDirector Telemetry */}
      <div className="mt-2 pt-2 border-t border-[#e5e2d9]/18">
        <div className="text-[#38bdf8] font-semibold mb-1">STORY DIRECTOR</div>
        <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
          <span className="text-[#94a3b8]">Profile:</span>
          <span className="truncate">{diagnostics.storyProfileId ?? 'none'}</span>
          <span className="text-[#94a3b8]">Active Beat:</span>
          <span className="truncate text-[#fde68a]">{diagnostics.storyEventId ?? 'idle'}</span>
          <span className="text-[#94a3b8]">Lifecycle:</span>
          <span>{diagnostics.storyEventState ?? 'PENDING'}</span>
          <span className="text-[#94a3b8]">Mandatory:</span>
          <span>
            {mandatoryDone} / {mandatoryTotal} done ({mandatoryPending} pending)
          </span>
          <span className="text-[#94a3b8]">Tension (int):</span>
          <span>{(diagnostics.storyInternalTension ?? 0).toFixed(2)} / 10</span>
        </div>

        <div className="mt-1 text-[10px] text-[#94a3b8] truncate">
          Entities: {(diagnostics.storyActiveEntities ?? []).join(', ') || 'none'}
        </div>
      </div>

      {/* Debug-Only Story Mile Jump, Graphics Preset & Accessibility Controls */}
      {onJumpToMile && (
        <div className="mt-2 pt-2 border-t border-[#e5e2d9]/18">
          <div className="text-[10px] text-[#94a3b8] mb-1">DEBUG JUMP TO MILE (1–11 + FINAL):</div>
          <div className="grid grid-cols-6 gap-1">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((mile) => (
              <button
                key={mile}
                type="button"
                onClick={() => onJumpToMile(mile)}
                className={`px-1 py-1 text-[10px] border transition-colors cursor-pointer ${
                  diagnostics.mileIndex === mile
                    ? 'bg-[#3b2d12] border-[#f59e0b] text-[#fde68a]'
                    : 'bg-[#10141b] border-[#e5e2d9]/18 text-[#cbd5e1] hover:border-[#e5e2d9]/50'
                }`}
              >
                {mile === 12 ? 'FIN' : `M${mile}`}
              </button>
            ))}
          </div>

          <div className="mt-1.5 flex flex-wrap gap-1">
            {onSetGraphicsQuality &&
              (['low', 'medium', 'high'] as GraphicsQualityPreset[]).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => onSetGraphicsQuality(q)}
                  className={`px-2 py-1 text-[10px] border uppercase cursor-pointer ${
                    (diagnostics.graphicsQuality ?? graphicsQuality) === q
                      ? 'bg-[#16382c] border-[#34d399] text-[#a7f3d0]'
                      : 'bg-[#10141b] border-[#e5e2d9]/20 text-[#94a3b8]'
                  }`}
                >
                  {q}
                </button>
              ))}
            {diagnostics.storyCinematicActive && onSkipCinematic && (
              <button
                type="button"
                onClick={onSkipCinematic}
                className="px-2 py-1 text-[10px] bg-[#451014] border border-[#ef4444]/70 text-[#fecaca] cursor-pointer"
              >
                Skip Cinematic
              </button>
            )}
            {onToggleVhs && (
              <button
                type="button"
                onClick={onToggleVhs}
                className="px-2 py-1 text-[10px] bg-[#10141b] border border-[#e5e2d9]/22 text-[#cbd5e1] cursor-pointer"
              >
                VHS: {vhsEnabled ? 'ON' : 'OFF'}
              </button>
            )}
            {onToggleReducedEffects && (
              <button
                type="button"
                onClick={onToggleReducedEffects}
                className="px-2 py-1 text-[10px] bg-[#10141b] border border-[#e5e2d9]/22 text-[#cbd5e1] cursor-pointer"
              >
                ReducedFX: {reducedEffects ? 'ON' : 'OFF'}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="mt-1.5 pt-1.5 border-t border-[#e5e2d9]/15 text-[10px] text-[#94a3b8] truncate">
        Ledger ({diagnostics.triggeredEventIds.length}):{' '}
        {diagnostics.triggeredEventIds.slice(-4).join(', ') || 'none'}
      </div>
    </aside>
  );
};

