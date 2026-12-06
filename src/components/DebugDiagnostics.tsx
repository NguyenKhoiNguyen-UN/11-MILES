import React from 'react';
import type { EngineDiagnostics } from '../core/schemas';

interface DebugDiagnosticsProps {
  diagnostics: EngineDiagnostics | null;
}

/**
 * Developer-only diagnostics panel. Strictly hidden from release UI; rendered ONLY when ?debug=1 is present.
 * Logs non-PII technical metrics only (state, seed, routeS, tripM, event IDs, resource counts).
 */
export const DebugDiagnostics: React.FC<DebugDiagnosticsProps> = ({ diagnostics }) => {
  if (!diagnostics) return null;

  return (
    <aside
      data-testid="debug-diagnostics"
      aria-label="Engine Diagnostics"
      className="pointer-events-none fixed top-20 right-4 z-40 w-80 bg-[#07090c]/92 border border-[#e5e2d9]/25 p-3 font-mono-hud text-[11px] leading-snug text-[#cbd5e1]"
    >
      <div className="text-[#f59e0b] font-semibold mb-1.5">
        WORLD INSPECTOR ({diagnostics.worldGeneratorVersion ?? 'p04'})
      </div>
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
        <span className="text-[#94a3b8]">Trip Odo:</span>
        <span>
          {diagnostics.tripM.toFixed(1)} m ({(diagnostics.tripMiles ?? 0).toFixed(2)} mi)
        </span>
        <span className="text-[#94a3b8]">Chunks Act/Peak:</span>
        <span>
          {diagnostics.activeChunkCount ?? 0} / {diagnostics.peakActiveChunkCount ?? 0} (
          {diagnostics.graphicsQuality ?? 'high'})
        </span>
        <span className="text-[#94a3b8]">Build Last/Max:</span>
        <span>
          {(diagnostics.lastChunkBuildMs ?? 0).toFixed(1)} /{' '}
          {(diagnostics.maxChunkBuildMs ?? 0).toFixed(1)} ms
        </span>
        <span className="text-[#94a3b8]">Built / Disposed:</span>
        <span>
          {diagnostics.totalChunksBuilt ?? 0} / {diagnostics.totalChunksDisposed ?? 0} (rebased:{' '}
          {diagnostics.renderOriginRebaseCount ?? 0})
        </span>
        <span className="text-[#94a3b8]">Route Len / Err:</span>
        <span>
          {(diagnostics.measuredRouteLengthM ?? 0).toFixed(1)} m (
          {(diagnostics.routeArcLengthErrorPct ?? 0).toFixed(4)}%)
        </span>
        <span className="text-[#94a3b8]">Driving Lock:</span>
        <span>{diagnostics.drivingLocked ? 'LOCKED (AUTO)' : 'UNLOCKED'}</span>
        <span className="text-[#94a3b8]">Loops / Inputs:</span>
        <span>
          {diagnostics.activeLoops} / {diagnostics.activeInputListeners}
        </span>
        <span className="text-[#94a3b8]">Ticks / Frames:</span>
        <span>
          {diagnostics.fixedTickCount} / {diagnostics.renderFrameCount}
        </span>
      </div>
      {diagnostics.loadedChunkIds && diagnostics.loadedChunkIds.length > 0 && (
        <div className="mt-1.5 pt-1.5 border-t border-[#e5e2d9]/15 text-[10px] text-[#94a3b8] truncate">
          Chunks: {diagnostics.loadedChunkIds.join(', ')}
        </div>
      )}
      <div className="mt-1 pt-1 border-t border-[#e5e2d9]/15 text-[10px] text-[#94a3b8] truncate">
        Events ({diagnostics.triggeredEventIds.length}):{' '}
        {diagnostics.triggeredEventIds.join(', ') || 'none'}
      </div>
    </aside>
  );
};
