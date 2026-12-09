import React from 'react';
import type { RepresentativeSceneId } from '../core/engineFacade';
import type { EngineDiagnostics } from '../core/schemas';
import {
  ALL_GRAPHICS_PRESETS,
  type GraphicsQualityPreset,
} from '../rendering/graphicsPresets';

interface DebugDiagnosticsProps {
  diagnostics: EngineDiagnostics | null;
  vhsEnabled?: boolean;
  reducedEffects?: boolean;
  graphicsQuality?: GraphicsQualityPreset;
  onJumpToMile?: (mile: number) => void;
  onLoadRepresentativeScene?: (sceneId: RepresentativeSceneId) => void;
  onStartBenchmark?: () => void;
  onStopBenchmark?: () => void;
  onResetBenchmark?: () => void;
  onExportBenchmarkJson?: () => void;
  onExportBenchmarkCsv?: () => void;
  onSkipCinematic?: () => void;
  onTriggerEnding?: () => void;
  onToggleVhs?: () => void;
  onToggleReducedEffects?: () => void;
  onSetGraphicsQuality?: (quality: GraphicsQualityPreset) => void;
}

const REPRESENTATIVE_SCENES: ReadonlyArray<{ id: RepresentativeSceneId; label: string }> = [
  { id: 'menu', label: 'Menu' },
  { id: 'opening', label: 'Open' },
  { id: 'house', label: 'House' },
  { id: 'station', label: 'Station' },
  { id: 'mile2', label: 'M2' },
  { id: 'mile5', label: 'M5' },
  { id: 'mile6', label: 'M6' },
  { id: 'mile8', label: 'M8' },
  { id: 'mile11', label: 'M11' },
  { id: 'final_stretch', label: 'Final' },
  { id: 'epilogue', label: 'Epil' },
];

/**
 * Developer-only Story, World, Rendering, Mirror & Benchmark Inspector.
 * Strictly gated by debugGate.ts — disabled in standard production builds and hidden unless ?debug=1.
 */
export const DebugDiagnostics: React.FC<DebugDiagnosticsProps> = ({
  diagnostics,
  vhsEnabled = true,
  reducedEffects = false,
  graphicsQuality = 'medium',
  onJumpToMile,
  onLoadRepresentativeScene,
  onStartBenchmark,
  onStopBenchmark,
  onResetBenchmark,
  onExportBenchmarkJson,
  onExportBenchmarkCsv,
  onSkipCinematic,
  onTriggerEnding,
  onToggleVhs,
  onToggleReducedEffects,
  onSetGraphicsQuality,
}) => {
  if (!diagnostics) return null;

  const mandatoryDone = diagnostics.storyCompletedMandatoryIds?.length ?? 0;
  const mandatoryPending = diagnostics.storyPendingMandatoryIds?.length ?? 12;
  const mandatoryTotal = diagnostics.storyTotalMandatoryCount ?? 12;
  const rt = diagnostics.renderTelemetry;
  const ad = diagnostics.audioDiagnostics;
  const mirrors = rt?.mirrors;
  const bench = diagnostics.benchmarkSummary;
  const volvoStats = diagnostics.sharedVolvoStats;

  return (
    <aside
      data-testid="debug-diagnostics"
      aria-label="Story, World, Rendering, Mirrors and Benchmark Diagnostics"
      className="pointer-events-auto fixed top-20 right-4 z-40 w-[24rem] max-h-[calc(100vh-7rem)] overflow-y-auto bg-[#07090c]/94 border border-[#e5e2d9]/25 p-3 font-mono-hud text-[11px] leading-snug text-[#cbd5e1]"
    >
      <div className="flex items-center justify-between text-[#f59e0b] font-semibold mb-1.5">
        <span>DEV INSPECTOR (P09)</span>
        <span className="text-[10px] text-[#94a3b8]">
          {diagnostics.worldGeneratorVersion ?? 'p04'} · {diagnostics.language?.toUpperCase() ?? 'VI'}
        </span>
      </div>

      {/* Core Engine & World Telemetry */}
      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
        <span className="text-[#94a3b8]">State:</span>
        <span>
          {diagnostics.state}
          {diagnostics.paused ? ' [PAUSED]' : ''}
          {diagnostics.webglContextLost ? ' [CTX LOST]' : ''}
        </span>
        <span className="text-[#94a3b8]">Seed:</span>
        <span className="truncate">{diagnostics.worldSeed}</span>
        <span className="text-[#94a3b8]">Segment / Chunk:</span>
        <span>
          {diagnostics.mileIndex >= 12 ? 'FINAL' : `M${String(diagnostics.mileIndex).padStart(2, '0')}`} / C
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

      {/* Phase 09 Unified Volvo 240 Asset Telemetry */}
      <div className="mt-2 pt-2 border-t border-[#e5e2d9]/18">
        <div className="flex items-center justify-between text-[#60a5fa] font-semibold mb-1">
          <span>UNIFIED VOLVO 240 (P09)</span>
          <span className="text-[10px] text-[#94a3b8]">
            {volvoStats?.status ?? 'idle'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
          <span className="text-[#94a3b8]">Journey / Prep:</span>
          <span className="truncate">
            {diagnostics.vehicleAssetSource === 'supplied_volvo_240_glb' ? 'GLB' : diagnostics.vehicleAssetSource ?? '?'} /{' '}
            {diagnostics.prepVehicleAssetSource === 'supplied_volvo_240_glb' ? 'GLB' : diagnostics.prepVehicleAssetSource ?? '?'}
          </span>
          <span className="text-[#94a3b8]">Loads / Inst:</span>
          <span>
            {volvoStats?.networkLoadCount ?? 0} dl / {volvoStats?.instanceCount ?? 0} inst (
            {volvoStats?.sharedGeometryCount ?? 0}g/{volvoStats?.sharedTextureCount ?? 0}t)
          </span>
        </div>
      </div>

      {/* Phase 09 Independent Three-Mirror Diagnostics */}
      {mirrors && (
        <div className="mt-2 pt-2 border-t border-[#e5e2d9]/18">
          <div className="flex items-center justify-between text-[#2dd4bf] font-semibold mb-1">
            <span>MIRRORS L / R / INT (P09)</span>
            <span className="text-[10px] text-[#94a3b8]">
              upd: {mirrors.totalMirrorUpdates} (max {mirrors.staggeredMaxPerFrame}/f)
            </span>
          </div>
          <div className="space-y-0.5 text-[10px]">
            {([
              ['L', mirrors.leftExterior],
              ['R', mirrors.rightExterior],
              ['I', mirrors.interior],
            ] as const).map(([tag, m]) => (
              <div key={m.id} className="flex items-center justify-between gap-1">
                <span className="text-[#94a3b8] truncate">
                  {tag}: {m.meshName ?? 'unbound'}
                </span>
                <span className={m.active ? 'text-[#a7f3d0]' : 'text-[#94a3b8]'}>
                  {m.bound ? 'BND' : 'NO'} · {m.active ? `${m.width}x${m.height}@${m.targetHz}Hz` : 'FB'} ·{' '}
                  {m.visibleToDriver ? 'VIS' : 'OFF'} · #{m.renderCount}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Phase 06/09 Rendering & Performance Telemetry */}
      {rt && (
        <div className="mt-2 pt-2 border-t border-[#e5e2d9]/18">
          <div className="flex items-center justify-between text-[#34d399] font-semibold mb-1">
            <span>RENDERING &amp; PERF (P09)</span>
            <span className="text-[10px] text-[#94a3b8]">
              {rt.isSoftwareGl ? 'SW-GL' : 'HW-GPU'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
            <span className="text-[#94a3b8]">FPS / Med / p95:</span>
            <span>
              {rt.fps.toFixed(1)} / {rt.medianFrameMs.toFixed(1)}ms / {rt.p95FrameMs.toFixed(1)}ms
            </span>
            <span className="text-[#94a3b8]">p99 / 1% Low:</span>
            <span>
              {(rt.p99FrameMs ?? rt.p95FrameMs).toFixed(1)}ms / {(rt.onePercentLowFps ?? rt.fps).toFixed(1)} fps
            </span>
            <span className="text-[#94a3b8]">Calls / Tris:</span>
            <span>
              {rt.drawCalls} / {rt.renderedTriangles.toLocaleString()}
            </span>
            <span className="text-[#94a3b8]">Geo / Tex Mem:</span>
            <span>
              {rt.geometries} / {rt.textures}
            </span>
            <span className="text-[#94a3b8]">Scale / Internal:</span>
            <span>
              {Math.round(rt.renderScale * 100)}% ({rt.internalWidth ?? 0}x{rt.internalHeight ?? 0})
            </span>
            <span className="text-[#94a3b8]">Shadows / Upd/s:</span>
            <span>
              {rt.shadowMapEnabled ? `${rt.shadowMapSize}px` : 'OFF'} / {rt.shadowUpdatesPerSec ?? 0}/s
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

      {/* Phase 09 Benchmark Profiler Controls & Export */}
      {bench && (
        <div className="mt-2 pt-2 border-t border-[#e5e2d9]/18">
          <div className="flex items-center justify-between text-[#f472b6] font-semibold mb-1">
            <span>BENCHMARK PROFILER</span>
            <span className="text-[10px] text-[#94a3b8]">
              {bench.running ? 'REC' : 'IDLE'} · {bench.sampleCount}f ({bench.durationS}s)
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px]">
            <span className="text-[#94a3b8]">Avg / 1% Low:</span>
            <span>
              {bench.avgFps} fps / {bench.onePercentLowFps} fps
            </span>
            <span className="text-[#94a3b8]">Med / P95 / P99:</span>
            <span>
              {bench.medianFrameMs} / {bench.p95FrameMs} / {bench.p99FrameMs} ms
            </span>
            <span className="text-[#94a3b8]">Long / Spikes:</span>
            <span>
              {bench.longFrameCount} (&gt;33ms) / {bench.spikeFrameCount} (&gt;50ms)
            </span>
            <span className="text-[#94a3b8]">CPU Sim/Str/Rnd:</span>
            <span>
              {bench.avgSimCpuMs} / {bench.avgStreamingCpuMs} / {bench.avgRenderCpuMs} ms
            </span>
            <span className="text-[#94a3b8]">GPU Timer:</span>
            <span>
              {bench.avgGpuMs !== null ? `${bench.avgGpuMs} ms` : bench.gpuTimerStatus}
            </span>
            <span className="text-[#94a3b8]">Mir / Shd Upds:</span>
            <span>
              {bench.totalMirrorUpdates} / {bench.totalShadowUpdates}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {onStartBenchmark && !bench.running && (
              <button
                type="button"
                onClick={onStartBenchmark}
                className="px-2 py-1 text-[10px] bg-[#16382c] border border-[#34d399] text-[#a7f3d0] cursor-pointer"
              >
                Start Bench
              </button>
            )}
            {onStopBenchmark && bench.running && (
              <button
                type="button"
                onClick={onStopBenchmark}
                className="px-2 py-1 text-[10px] bg-[#451014] border border-[#ef4444] text-[#fecaca] cursor-pointer"
              >
                Stop Bench
              </button>
            )}
            {onResetBenchmark && (
              <button
                type="button"
                onClick={onResetBenchmark}
                className="px-2 py-1 text-[10px] bg-[#10141b] border border-[#e5e2d9]/22 text-[#cbd5e1] cursor-pointer"
              >
                Reset
              </button>
            )}
            {onExportBenchmarkJson && (
              <button
                type="button"
                onClick={onExportBenchmarkJson}
                className="px-2 py-1 text-[10px] bg-[#10141b] border border-[#60a5fa]/50 text-[#bfdbfe] cursor-pointer"
              >
                JSON
              </button>
            )}
            {onExportBenchmarkCsv && (
              <button
                type="button"
                onClick={onExportBenchmarkCsv}
                className="px-2 py-1 text-[10px] bg-[#10141b] border border-[#60a5fa]/50 text-[#bfdbfe] cursor-pointer"
              >
                CSV
              </button>
            )}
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

      {/* Phase 07 Spatial Audio & Vehicle Acoustics Telemetry */}
      {ad && (
        <div className="mt-2 pt-2 border-t border-[#e5e2d9]/18">
          <div className="flex items-center justify-between text-[#c084fc] font-semibold mb-1">
            <span>AUDIO ENGINE (P07)</span>
            <span className="text-[10px] text-[#94a3b8]">
              {ad.contextState} · {ad.outputMode}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
            <span className="text-[#94a3b8]">Voices / Pool:</span>
            <span>
              {ad.activeVoiceCount} / {ad.pooledVoiceLimit} (Buf: {ad.decodedBufferCount})
            </span>
            <span className="text-[#94a3b8]">Spatial Act/Virt:</span>
            <span>
              {ad.spatialEmitterActive} / {ad.spatialEmitterVirtualized} (Tot {ad.spatialEmitterTotal})
            </span>
            <span className="text-[#94a3b8]">Env Profile:</span>
            <span className="truncate">{ad.currentEnvProfile}</span>
            <span className="text-[#94a3b8]">Story Audio:</span>
            <span className="truncate">{ad.currentStoryAudioEvent ?? 'none'}</span>
            <span className="text-[#94a3b8]">Radio:</span>
            <span className="truncate">
              {ad.activeRadioStation}
              {ad.activeRadioOverride ? ' [M6]' : ''}
            </span>
            <span className="text-[#94a3b8]">Peak / Mem:</span>
            <span>
              {ad.peakLevelDb.toFixed(1)} dB / {Math.round(ad.estimatedMemoryBytes / 1024)} KB
            </span>
          </div>
        </div>
      )}

      {/* Phase 08 Ending, Input Context, Pointer Lock & Checkpoint Telemetry */}
      <div className="mt-2 pt-2 border-t border-[#e5e2d9]/18">
        <div className="flex items-center justify-between text-[#fbbf24] font-semibold mb-1">
          <span>ENDING, INPUT &amp; UI (P08)</span>
          <span className="text-[10px] text-[#94a3b8]">
            ctx: {diagnostics.inputContext ?? 'menu'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
          <span className="text-[#94a3b8]">Final Stretch:</span>
          <span>{Math.round((diagnostics.finalStretchProgress ?? 0) * 100)}%</span>
          <span className="text-[#94a3b8]">Ending Stage:</span>
          <span>
            {diagnostics.endingStage ?? 'INACTIVE'} (x{diagnostics.endingTriggerCount ?? 0})
          </span>
          <span className="text-[#94a3b8]">Pointer Lock:</span>
          <span>{diagnostics.pointerLockStatus ?? 'unlocked'}</span>
          <span className="text-[#94a3b8]">Pause / Recov:</span>
          <span>
            {diagnostics.pauseReason ?? 'none'} / #{diagnostics.recoveryCount ?? 0}
          </span>
        </div>
      </div>

      {/* Phase 10.2.2-A2 Flux Runtime Engine Foundation Telemetry */}
      {diagnostics.assetRuntimeDiagnostics && (
        <div className="mt-2 pt-2 border-t border-[#e5e2d9]/18">
          <div className="flex items-center justify-between text-[#38bdf8] font-semibold mb-1">
            <span>FLUX RUNTIME (A2)</span>
            <span className="text-[10px] text-[#94a3b8]">
              {diagnostics.assetRuntimeDiagnostics.famf.hardwareProfile}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px]">
            <span className="text-[#94a3b8]">Preset / AutoDG:</span>
            <span>
              {diagnostics.assetRuntimeDiagnostics.qualityPolicy.committedPreset} /{' '}
              {diagnostics.assetRuntimeDiagnostics.qualityPolicy.forcedDowngradeCount}
            </span>
            <span className="text-[#94a3b8]">FAMF / AIMD:</span>
            <span>
              {diagnostics.assetRuntimeDiagnostics.famf.pressureState} /{' '}
              {diagnostics.assetRuntimeDiagnostics.famf.aimdRate.toFixed(2)}
            </span>
            <span className="text-[#94a3b8]">Ledger Peak:</span>
            <span>
              {Math.round(
                diagnostics.assetRuntimeDiagnostics.memory.ledger.utilizationRatio * 100,
              )}
              % (res {diagnostics.assetRuntimeDiagnostics.memory.ledger.activeReservationCount})
            </span>
            <span className="text-[#94a3b8]">Workers / Stalls:</span>
            <span>
              {diagnostics.assetRuntimeDiagnostics.workerPool.activeWorkers}/
              {diagnostics.assetRuntimeDiagnostics.workerPool.maxWorkers} /{' '}
              {diagnostics.assetRuntimeDiagnostics.watchdog.totalStallsDetected}
            </span>
          </div>
        </div>
      )}

      {/* Representative Benchmark Scene Selector */}
      {onLoadRepresentativeScene && (
        <div className="mt-2 pt-2 border-t border-[#e5e2d9]/18">
          <div className="text-[10px] text-[#94a3b8] mb-1">BENCHMARK SCENES (P09):</div>
          <div className="flex flex-wrap gap-1">
            {REPRESENTATIVE_SCENES.map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => onLoadRepresentativeScene(sc.id)}
                className="px-1.5 py-0.5 text-[10px] bg-[#10141b] border border-[#e5e2d9]/20 text-[#cbd5e1] hover:border-[#e5e2d9]/60 cursor-pointer"
              >
                {sc.label}
              </button>
            ))}
          </div>
        </div>
      )}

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
              ALL_GRAPHICS_PRESETS.map((q) => (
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
            {onTriggerEnding && (
              <button
                type="button"
                onClick={onTriggerEnding}
                className="px-2 py-1 text-[10px] bg-[#3b2d12] border border-[#f59e0b]/70 text-[#fde68a] cursor-pointer"
              >
                Trigger Ending
              </button>
            )}
            {(diagnostics.storyCinematicActive ||
              diagnostics.state === 'ENDING' ||
              diagnostics.state === 'EPILOGUE' ||
              diagnostics.state === 'CREDITS') &&
              onSkipCinematic && (
                <button
                  type="button"
                  onClick={onSkipCinematic}
                  className="px-2 py-1 text-[10px] bg-[#451014] border border-[#ef4444]/70 text-[#fecaca] cursor-pointer"
                >
                  Skip Stage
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


