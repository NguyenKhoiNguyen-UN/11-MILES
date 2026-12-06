import { useCallback, useEffect, useRef, useState } from 'react';
import { DebugDiagnostics } from './components/DebugDiagnostics';
import { DepartureModal } from './components/DepartureModal';
import { FuelMinigameModal } from './components/FuelMinigameModal';
import { GameHud } from './components/GameHud';
import { OpeningOverlay } from './components/OpeningOverlay';
import { PreparationHud } from './components/PreparationHud';
import { SettingsModal } from './components/SettingsModal';
import { StatusModals } from './components/StatusModals';
import { TitleScreen } from './components/TitleScreen';
import { VhsOverlay } from './components/VhsOverlay';
import {
  GameEngineFacade,
  type Phase02UiSnapshot,
} from './core/engineFacade';
import type { AccessibilitySettings, EngineDiagnostics } from './core/schemas';
import { createInitialState, extractHudSnapshot } from './game/simulation';
import type { HudSnapshot } from './game/types';
import type { PrepItemId, VehicleStorageSlot } from './story/phase02Data';
import { createInitialPreparationState } from './story/preparationState';

import type { VehicleCameraPresetId } from './vehicle/vehicleAssetAdapter';

declare global {
  interface Window {
    __ELEVEN_MILES_DEBUG__?: () => EngineDiagnostics | null;
    __ELEVEN_MILES_WORLD__?: {
      teleportToRouteS: (routeS: number) => EngineDiagnostics | null;
      setSeed: (seed: string) => EngineDiagnostics | null;
      getValidationReport: () => unknown;
    };
  }
}

const DEFAULT_SETTINGS: AccessibilitySettings = {
  vhsEnabled: true,
  vhsIntensity: 0.45,
  steeringAssist: false,
  autoShiftAssist: true,
  fovDeg: 64,
  cameraShakeScale: 0.75,
  subtitlesEnabled: true,
  skipVisionLossSequences: false,
  masterVolume: 0.42,
  muted: false,
  graphicsQuality: 'high',
};

const VALID_INSPECT_CAMS = new Set<VehicleCameraPresetId>([
  'exterior',
  'driver',
  'cluster',
  'steering',
  'radio',
  'console',
  'rear',
  'headlights',
  'diag',
]);

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngineFacade | null>(null);

  const [muted, setMuted] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [debugMode] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('debug') === '1';
  });
  const [diagnostics, setDiagnostics] = useState<EngineDiagnostics | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(() => extractHudSnapshot(createInitialState('')));
  const [phase02, setPhase02] = useState<Phase02UiSnapshot>(() => ({
    state: 'MENU',
    paused: false,
    settings: DEFAULT_SETTINGS,
    opening: null,
    prep: createInitialPreparationState(),
    activeInteractable: null,
    activeLore: null,
    fuelModalOpen: false,
    inventoryOpen: false,
    departureModalOpen: false,
    transitionProgress: 0,
    noticeToast: null,
    cabinExitLocked: false,
    exteriorCameraLocked: false,
    prepSpeedKmh: 0,
    hoveredCockpitControl: null,
    vehicleInspectActive: false,
    vehicleGear: 1,
    tripMiles: 0,
    fuelL: 60,
  }));

  // Mount the single authoritative GameEngineFacade ONCE
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';
    const seedParam = params.get('seed') || undefined;
    const phaseParam = params.get('phase');
    const tParam = params.get('t');
    const freezeParam = params.get('freeze') === '1';
    const inCarParam = params.get('inCar') === '1';
    const vhsParam = params.get('vhs');
    const camParam = params.get('cam') as VehicleCameraPresetId | null;
    const lightingParam = params.get('lighting');
    const diagParam = params.get('diag') === '1';
    const routeSParam = params.get('routeS');
    const qualityParam = params.get('quality');

    const engine = new GameEngineFacade(
      mountEl,
      {
        onHudUpdate: (snap) => setHud(snap),
        onPhase02Update: (snap) => setPhase02(snap),
        onMutedChange: (nextMuted) => setMuted(nextMuted),
        onDiagnosticsUpdate: debugMode ? (diag) => setDiagnostics(diag) : undefined,
      },
      seedParam,
    );

    engineRef.current = engine;
    window.__ELEVEN_MILES_DEBUG__ = () => engineRef.current?.getDiagnostics() ?? null;
    window.__ELEVEN_MILES_WORLD__ = {
      teleportToRouteS: (routeS: number) =>
        engineRef.current?.debugTeleportToRouteS(routeS) ?? null,
      setSeed: (seed: string) => engineRef.current?.debugSetWorldSeed(seed) ?? null,
      getValidationReport: () => engineRef.current?.getWorldValidationReport() ?? null,
    };

    engine.boot({
      autostart,
      phase: phaseParam,
      openingTimeS: tParam !== null ? Number(tParam) : null,
      freezeOpening: freezeParam,
      inCar: inCarParam,
      vhsOverride: vhsParam === '0' ? false : vhsParam === '1' ? true : null,
      inspectCam: camParam && VALID_INSPECT_CAMS.has(camParam) ? camParam : null,
      inspectLighting:
        lightingParam === 'neutral' || lightingParam === 'night' ? lightingParam : null,
      inspectDiag: diagParam,
      initialRouteS: routeSParam !== null ? Number(routeSParam) : null,
      graphicsQuality: qualityParam === 'low' || qualityParam === 'high' ? qualityParam : null,
    });

    return () => {
      delete window.__ELEVEN_MILES_DEBUG__;
      delete window.__ELEVEN_MILES_WORLD__;
      engine.dispose();
      engineRef.current = null;
    };
  }, [debugMode]);

  const handleStartStory = useCallback(() => {
    engineRef.current?.startStory();
  }, []);

  const handleSkipOpening = useCallback(() => {
    engineRef.current?.skipOpening();
  }, []);

  const handleRestartJourney = useCallback(() => {
    engineRef.current?.startJourney();
  }, []);

  const handlePause = useCallback(() => {
    engineRef.current?.pause();
  }, []);

  const handleResume = useCallback(() => {
    engineRef.current?.resume();
  }, []);

  const handleReturnTitle = useCallback(() => {
    engineRef.current?.returnToMenu();
  }, []);

  const handleToggleMute = useCallback(() => {
    engineRef.current?.toggleMute();
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<AccessibilitySettings>) => {
    engineRef.current?.updateSettings(patch);
  }, []);

  const handleToggleHeadlights = useCallback(() => {
    engineRef.current?.toggleSwitch('headlights');
  }, []);

  const handleToggleHeater = useCallback(() => {
    engineRef.current?.toggleSwitch('heater');
  }, []);

  const handleToggleRadio = useCallback(() => {
    engineRef.current?.toggleSwitch('radio');
  }, []);

  const handleToggleDoors = useCallback(() => {
    engineRef.current?.toggleSwitch('doorsLocked');
  }, []);

  const handleEyesHoldStart = useCallback(() => {
    engineRef.current?.setPointerVisionHold(true);
  }, []);

  const handleEyesHoldEnd = useCallback(() => {
    engineRef.current?.setPointerVisionHold(false);
  }, []);

  const handleInteract = useCallback(() => {
    engineRef.current?.interactNow();
  }, []);

  const handleToggleInventory = useCallback(() => {
    engineRef.current?.setInventoryOpen(!phase02.inventoryOpen);
  }, [phase02.inventoryOpen]);

  const handleMoveItemSlot = useCallback((id: PrepItemId, slot: VehicleStorageSlot) => {
    engineRef.current?.moveItemToSlot(id, slot);
  }, []);

  const handleBuyFuel = useCallback((liters: number) => {
    return engineRef.current?.buyFuelLiters(liters) ?? { ok: false, litersAdded: 0, costUsd: 0 };
  }, []);

  const handleBuyOptionalItem = useCallback((id: PrepItemId) => {
    return engineRef.current?.buyOptionalStoreItem(id) ?? { ok: false };
  }, []);

  const st = phase02.state;
  const isJourneyActive =
    st === 'JOURNEY' || st === 'FINAL_STRETCH' || st === 'STORY_CINEMATIC';
  const isPreparationActive =
    st === 'PREPARATION_HOME' || st === 'PREPARATION_STATION' || st === 'DEPARTURE';

  const vhsGlitch =
    st === 'OPENING'
      ? (phase02.opening?.shot.vhsPulse ?? 0.1)
      : st === 'FICTIONAL_TRANSITION'
        ? 0.25 + phase02.transitionProgress * 0.35
        : hud.vhsGlitch;

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#060708]">
      {/* Isolated Single WebGL Canvas Mount Container */}
      <div
        ref={canvasMountRef}
        data-testid="game-viewport"
        className="fixed inset-0 z-0 w-full h-full"
      />

      {/* Restrained Toggleable VHS / Vision-Lock Overlay */}
      <VhsOverlay
        glitch={vhsGlitch}
        sanity={hud.sanity}
        eyesClosed={hud.switches.eyesClosed}
        redLightProximity={hud.redLightProximity}
        isPlaying={isJourneyActive && !phase02.paused}
        vhsEnabled={phase02.settings.vhsEnabled}
        vhsIntensity={phase02.settings.vhsIntensity}
      />

      {/* Story Mode Title Screen (October 2013) */}
      {(st === 'MENU' || st === 'BOOT') && !phase02.vehicleInspectActive && (
        <TitleScreen
          onStartStory={handleStartStory}
          onOpenSettings={() => setSettingsOpen(true)}
          muted={muted}
          onToggleMute={handleToggleMute}
        />
      )}

      {/* 108s Opening Cinematic & 6s Fictional Departure Transition */}
      {(st === 'OPENING' || st === 'FICTIONAL_TRANSITION') && (
        <OpeningOverlay
          mode={st}
          opening={phase02.opening}
          transitionProgress={phase02.transitionProgress}
          subtitlesEnabled={phase02.settings.subtitlesEnabled}
          onSkipOpening={handleSkipOpening}
        />
      )}

      {/* Interactive First-Person & Vehicle Preparation HUD */}
      {isPreparationActive && !phase02.paused && (
        <PreparationHud
          zone={st}
          prep={phase02.prep}
          activeInteractable={phase02.activeInteractable}
          activeLore={phase02.activeLore}
          inventoryOpen={phase02.inventoryOpen}
          noticeToast={phase02.noticeToast}
          cabinExitLocked={phase02.cabinExitLocked}
          exteriorCameraLocked={phase02.exteriorCameraLocked}
          speedKmh={phase02.prepSpeedKmh}
          onInteract={handleInteract}
          onToggleInventory={handleToggleInventory}
          onMoveItemSlot={handleMoveItemSlot}
          onExitVehicle={() => engineRef.current?.exitVehicleDuringPreparation()}
          onToggleExteriorCam={() => engineRef.current?.toggleExteriorCamera()}
          onQuickDriveToStation={() => engineRef.current?.quickDriveToStation()}
          onOpenDeparture={() => engineRef.current?.openDepartureConfirmation()}
          onCloseLore={() => engineRef.current?.closeLoreModal()}
          onPause={handlePause}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {/* Abstract Pinecrest Fuel & Mart Refueling Modal */}
      <FuelMinigameModal
        open={phase02.fuelModalOpen}
        prep={phase02.prep}
        onBuyFuel={handleBuyFuel}
        onBuyOptionalItem={handleBuyOptionalItem}
        onClose={() => engineRef.current?.setFuelModalOpen(false)}
      />

      {/* Final Departure Confirmation Modal */}
      <DepartureModal
        open={phase02.departureModalOpen}
        prep={phase02.prep}
        onConfirm={() => engineRef.current?.confirmDeparture()}
        onCancel={() => engineRef.current?.cancelDepartureConfirmation()}
      />

      {/* Active 11-Mile Journey Gameplay HUD */}
      {isJourneyActive && !phase02.paused && (
        <GameHud
          hud={hud}
          muted={muted}
          hoveredCockpitControl={phase02.hoveredCockpitControl}
          noticeToast={phase02.noticeToast}
          vehicleGear={phase02.vehicleGear}
          tripMiles={phase02.tripMiles}
          fuelL={phase02.fuelL}
          onToggleHeadlights={handleToggleHeadlights}
          onToggleHeater={handleToggleHeater}
          onToggleRadio={handleToggleRadio}
          onToggleDoors={handleToggleDoors}
          onEyesHoldStart={handleEyesHoldStart}
          onEyesHoldEnd={handleEyesHoldEnd}
          onToggleMute={handleToggleMute}
          onOpenSettings={() => setSettingsOpen(true)}
          onPause={handlePause}
          onRestart={handleRestartJourney}
        />
      )}

      {/* Pause, Game Over, and Victory Status Modals */}
      <StatusModals
        hud={hud}
        onResume={handleResume}
        onRestart={isJourneyActive ? handleRestartJourney : handleStartStory}
        onReturnTitle={handleReturnTitle}
      />

      {/* Settings Modal (VHS ON/OFF, Intensity, Subtitles, Audio) */}
      <SettingsModal
        open={settingsOpen}
        settings={phase02.settings}
        onUpdate={handleUpdateSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {/* Hidden-by-default developer diagnostics (?debug=1 only) */}
      {debugMode && <DebugDiagnostics diagnostics={diagnostics} />}
    </div>
  );
}
