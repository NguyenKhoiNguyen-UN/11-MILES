import { useCallback, useEffect, useRef, useState } from 'react';
import { ControlsModal } from './components/ControlsModal';
import { DebugDiagnostics } from './components/DebugDiagnostics';
import { DepartureModal } from './components/DepartureModal';
import { EndingOverlay } from './components/EndingOverlay';
import { FluxIntroOverlay } from './components/FluxIntroOverlay';
import { FuelMinigameModal } from './components/FuelMinigameModal';
import { GameHud } from './components/GameHud';
import { MobileControls } from './components/MobileControls';
import { OpeningOverlay } from './components/OpeningOverlay';
import { PreparationHud } from './components/PreparationHud';
import { SettingsModal } from './components/SettingsModal';
import { StatusModals } from './components/StatusModals';
import { TitleScreen } from './components/TitleScreen';
import { VhsOverlay } from './components/VhsOverlay';
import { getRuntimeDebugToolsPolicy } from './core/debugGate';
import {
  GameEngineFacade,
  type Phase02UiSnapshot,
  type RepresentativeSceneId,
} from './core/engineFacade';
import type { VirtualDrivingPatch } from './core/inputRouter';
import { DEFAULT_KEY_BINDINGS, type KeyBindingMap } from './core/keybindings';
import {
  normalizeAppLanguage,
  normalizeSubtitleSize,
  type AppLanguage,
} from './core/localization';
import type { AccessibilitySettings, EngineDiagnostics } from './core/schemas';
import { createInitialState, extractHudSnapshot } from './game/simulation';
import type { HudSnapshot } from './game/types';
import {
  DEFAULT_VHS_EFFECT_CONFIG,
  isGraphicsQualityPreset,
  type GraphicsQualityPreset,
  type VhsEffectConfig,
} from './rendering/graphicsPresets';
import { EndingDirector } from './story/endingDirector';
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
    __ELEVEN_MILES_STORY__?: {
      jumpToMile: (mile: number, triggerBeat?: boolean) => EngineDiagnostics | null;
      skipCinematic: () => boolean;
      triggerEnding: () => EngineDiagnostics | null;
      recoverVehicle: () => boolean;
      replayStory: (reuseSeed?: boolean) => void;
      setReducedEffects: (enabled: boolean) => void;
      setVhsEnabled: (enabled: boolean) => void;
      setVhsConfig: (patch: Partial<VhsEffectConfig>) => void;
      setGraphicsQuality: (quality: GraphicsQualityPreset) => void;
      setSkipVisionLoss: (enabled: boolean) => void;
      setCabinLook: (yawRad: number, pitchRad: number) => void;
      loadRepresentativeScene: (sceneId: RepresentativeSceneId) => EngineDiagnostics | null;
      startBenchmark: (sceneLabel?: string) => void;
      stopBenchmark: () => unknown;
      resetBenchmark: () => void;
      exportBenchmarkJson: () => string;
      exportBenchmarkCsv: () => string;
      getDiagnostics: () => EngineDiagnostics | null;
    };
  }
}

const DEFAULT_SETTINGS: AccessibilitySettings = {
  vhsEnabled: true,
  vhsIntensity: 0.45,
  vhsConfig: { ...DEFAULT_VHS_EFFECT_CONFIG },
  steeringAssist: false,
  autoShiftAssist: true,
  fovDeg: 64,
  cameraShakeScale: 0.75,
  subtitlesEnabled: true,
  skipVisionLossSequences: false,
  reducedEffects: false,
  masterVolume: 0.42,
  muted: false,
  graphicsQuality: 'medium',
  adaptiveResolution: false,
  manualRenderScale: 1.0,
  language: 'vi',
  subtitleSize: 'medium',
  reducedMotion: false,
  disableFlashing: false,
  brightnessGamma: 1.0,
  highContrastPrompts: false,
  showRouteProgressText: false,
  mouseSensitivity: 1.0,
  invertLookY: false,
  keyBindings: { ...DEFAULT_KEY_BINDINGS },
};

const INITIAL_ENDING_SNAPSHOT = new EndingDirector().getSnapshot(false);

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
  const [controlsOpen, setControlsOpen] = useState(false);
  const [fluxIntroActive, setFluxIntroActive] = useState(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') !== '1' && !params.get('phase');
  });
  const [debugPolicy] = useState(() => getRuntimeDebugToolsPolicy());
  const debugMode = debugPolicy.inspectorVisible;
  const [diagnostics, setDiagnostics] = useState<EngineDiagnostics | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(() => extractHudSnapshot(createInitialState('')));
  const [phase02, setPhase02] = useState<Phase02UiSnapshot>(() => ({
    state: 'MENU',
    paused: false,
    pauseReason: null,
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
    tripMeters: 0,
    fuelL: 60,
    mileIndex: 0,
    elapsedActiveS: 0,
    worldSeed: '11M-2013-STORY-01',
    storyVisual: null,
    storyCinematicActive: false,
    storyCinematicId: null,
    storyCinematicProgress: 0,
    storyCinematicSubtitle: null,
    storyDrivingLocked: false,
    audioSubtitle: null,
    ending: INITIAL_ENDING_SNAPSHOT,
    pointerLockStatus: 'unlocked',
    hasCheckpoint: false,
    canRecoverVehicle: false,
    recoveryFeedback: null,
    sharedVolvoStatus: 'idle',
    sharedVolvoError: null,
    pendingStartStory: false,
    webglContextLost: false,
    sceneTransaction: null,
  }));

  // Keep engine dialog isolation synchronized with Settings / Controls modals
  useEffect(() => {
    engineRef.current?.setDialogOpen(settingsOpen || controlsOpen);
  }, [settingsOpen, controlsOpen]);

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
    const reducedParam = params.get('reduced');
    const skipCinematicParam = params.get('skipCinematic');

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

    // Strictly gate mutating debug commands & inspection hooks in standard release builds (Phase 09 §16)
    if (debugPolicy.mutatingCommandsAllowed) {
      window.__ELEVEN_MILES_DEBUG__ = () => engineRef.current?.getDiagnostics() ?? null;
      window.__ELEVEN_MILES_WORLD__ = {
        teleportToRouteS: (routeS: number) =>
          engineRef.current?.debugTeleportToRouteS(routeS) ?? null,
        setSeed: (seed: string) => engineRef.current?.debugSetWorldSeed(seed) ?? null,
        getValidationReport: () => engineRef.current?.getWorldValidationReport() ?? null,
      };
      window.__ELEVEN_MILES_STORY__ = {
        jumpToMile: (mile: number, triggerBeat = true) =>
          engineRef.current?.debugJumpToMile(mile, triggerBeat) ?? null,
        skipCinematic: () => engineRef.current?.skipEndingOrCinematic() ?? false,
        triggerEnding: () => engineRef.current?.debugTriggerEnding() ?? null,
        recoverVehicle: () => engineRef.current?.recoverVehicle() ?? false,
        replayStory: (reuseSeed = false) => engineRef.current?.replayStory({ reuseSeed }),
        setReducedEffects: (enabled: boolean) =>
          engineRef.current?.updateSettings({ reducedEffects: enabled }),
        setVhsEnabled: (enabled: boolean) =>
          engineRef.current?.updateSettings({ vhsEnabled: enabled }),
        setVhsConfig: (patch: Partial<VhsEffectConfig>) =>
          engineRef.current?.debugSetVhsConfig(patch),
        setGraphicsQuality: (quality: GraphicsQualityPreset) =>
          engineRef.current?.debugSetGraphicsQuality(quality),
        setSkipVisionLoss: (enabled: boolean) =>
          engineRef.current?.updateSettings({ skipVisionLossSequences: enabled }),
        setCabinLook: (yawRad: number, pitchRad: number) =>
          engineRef.current?.debugSetCabinLook(yawRad, pitchRad),
        loadRepresentativeScene: (sceneId: RepresentativeSceneId) =>
          engineRef.current?.debugLoadRepresentativeScene(sceneId) ?? null,
        startBenchmark: (sceneLabel?: string) => engineRef.current?.startBenchmark(sceneLabel),
        stopBenchmark: () => engineRef.current?.stopBenchmark() ?? null,
        resetBenchmark: () => engineRef.current?.resetBenchmark(),
        exportBenchmarkJson: () => engineRef.current?.exportBenchmarkJson() ?? '{}',
        exportBenchmarkCsv: () => engineRef.current?.exportBenchmarkCsv() ?? '',
        getDiagnostics: () => engineRef.current?.getDiagnostics() ?? null,
      };
    }

    engine.boot({
      autostart: debugPolicy.mutatingCommandsAllowed ? autostart : false,
      phase: debugPolicy.mutatingCommandsAllowed ? phaseParam : null,
      openingTimeS: debugPolicy.mutatingCommandsAllowed && tParam !== null ? Number(tParam) : null,
      freezeOpening: debugPolicy.mutatingCommandsAllowed ? freezeParam : false,
      inCar: debugPolicy.mutatingCommandsAllowed ? inCarParam : false,
      vhsOverride: vhsParam === '0' ? false : vhsParam === '1' ? true : null,
      reducedEffects: reducedParam === '1' ? true : reducedParam === '0' ? false : null,
      skipVisionLoss:
        skipCinematicParam === '1' ? true : skipCinematicParam === '0' ? false : null,
      inspectCam:
        debugPolicy.mutatingCommandsAllowed && camParam && VALID_INSPECT_CAMS.has(camParam)
          ? camParam
          : null,
      inspectLighting:
        debugPolicy.mutatingCommandsAllowed &&
        (lightingParam === 'neutral' || lightingParam === 'night')
          ? lightingParam
          : null,
      inspectDiag: debugPolicy.mutatingCommandsAllowed ? diagParam : false,
      initialRouteS:
        debugPolicy.mutatingCommandsAllowed && routeSParam !== null ? Number(routeSParam) : null,
      graphicsQuality: isGraphicsQualityPreset(qualityParam) ? qualityParam : null,
    });

    return () => {
      delete window.__ELEVEN_MILES_DEBUG__;
      delete window.__ELEVEN_MILES_WORLD__;
      delete window.__ELEVEN_MILES_STORY__;
      engine.dispose();
      engineRef.current = null;
    };
  }, [debugMode, debugPolicy]);

  // Pause background 3D rendering while Flux Studio startup intro is actively playing
  useEffect(() => {
    engineRef.current?.setFluxIntroPlaying(fluxIntroActive);
  }, [fluxIntroActive]);

  const handleStartStory = useCallback(() => {
    engineRef.current?.startStory();
  }, []);

  const handleContinueStory = useCallback(() => {
    engineRef.current?.continueFromCheckpoint();
  }, []);

  const handleReplayStory = useCallback(() => {
    engineRef.current?.replayStory();
  }, []);

  const handleSkipOpening = useCallback(() => {
    engineRef.current?.skipOpening();
  }, []);

  const handleSkipCinematic = useCallback(() => {
    engineRef.current?.skipEndingOrCinematic();
  }, []);

  const handleRestartJourney = useCallback(() => {
    engineRef.current?.startJourney();
  }, []);

  const handlePause = useCallback(() => {
    engineRef.current?.pause('user');
  }, []);

  const handleResume = useCallback(() => {
    engineRef.current?.resume();
  }, []);

  const handleReturnTitle = useCallback(() => {
    setSettingsOpen(false);
    setControlsOpen(false);
    engineRef.current?.returnToMenu();
  }, []);

  const handleOpenCreditsFromMenu = useCallback(() => {
    engineRef.current?.openCreditsFromMenu();
  }, []);

  const handleOpenCreditsFromResults = useCallback(() => {
    engineRef.current?.openCreditsFromResults();
  }, []);

  const handleRecoverVehicle = useCallback(() => {
    engineRef.current?.recoverVehicle();
  }, []);

  const handleToggleMute = useCallback(() => {
    engineRef.current?.toggleMute();
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<AccessibilitySettings>) => {
    engineRef.current?.updateSettings(patch);
  }, []);

  const handleChangeLanguage = useCallback((lang: AppLanguage) => {
    engineRef.current?.updateSettings({ language: lang });
  }, []);

  const handleUpdateKeyBindings = useCallback((nextBindings: KeyBindingMap) => {
    engineRef.current?.updateSettings({ keyBindings: nextBindings });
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

  const handleDebugJumpToMile = useCallback((mile: number) => {
    engineRef.current?.debugJumpToMile(mile, true);
  }, []);

  const handleDebugTriggerEnding = useCallback(() => {
    engineRef.current?.debugTriggerEnding();
  }, []);

  const handleLoadRepresentativeScene = useCallback((sceneId: RepresentativeSceneId) => {
    engineRef.current?.debugLoadRepresentativeScene(sceneId);
  }, []);

  const triggerTextDownload = useCallback((filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  const handleExportBenchmarkJson = useCallback(() => {
    const json = engineRef.current?.exportBenchmarkJson();
    if (json) {
      triggerTextDownload(`11miles-benchmark-${Date.now()}.json`, json, 'application/json');
    }
  }, [triggerTextDownload]);

  const handleExportBenchmarkCsv = useCallback(() => {
    const csv = engineRef.current?.exportBenchmarkCsv();
    if (csv) {
      triggerTextDownload(`11miles-benchmark-${Date.now()}.csv`, csv, 'text/csv');
    }
  }, [triggerTextDownload]);

  const handleVirtualDrivingChange = useCallback((patch: VirtualDrivingPatch) => {
    engineRef.current?.setVirtualDrivingInput(patch);
  }, []);

  const handleVirtualLookDelta = useCallback((dx: number, dy: number) => {
    engineRef.current?.addVirtualLookDelta(dx, dy);
  }, []);

  const st = phase02.state;
  const language = normalizeAppLanguage(phase02.settings.language);
  const subtitleSize = normalizeSubtitleSize(phase02.settings.subtitleSize);
  const reducedMotion = Boolean(phase02.settings.reducedMotion);
  const disableFlashing = Boolean(phase02.settings.disableFlashing);
  const highContrastPrompts = Boolean(phase02.settings.highContrastPrompts);
  const showRouteProgressText = Boolean(phase02.settings.showRouteProgressText);
  const brightnessGamma = Math.max(0.75, Math.min(1.35, phase02.settings.brightnessGamma ?? 1.0));
  const keyBindings = phase02.settings.keyBindings ?? DEFAULT_KEY_BINDINGS;

  const isJourneyActive =
    st === 'JOURNEY' || st === 'FINAL_STRETCH' || st === 'STORY_CINEMATIC';
  const isPreparationActive =
    st === 'PREPARATION_HOME' || st === 'PREPARATION_STATION' || st === 'DEPARTURE';
  const isEndingSequenceActive =
    st === 'ENDING' || st === 'EPILOGUE' || st === 'CREDITS' || st === 'RESULTS';
  const anyDialogOpen =
    settingsOpen ||
    controlsOpen ||
    phase02.activeLore !== null ||
    phase02.fuelModalOpen ||
    phase02.inventoryOpen ||
    phase02.departureModalOpen;

  const handleViewportClick = useCallback(() => {
    if (
      (isJourneyActive || isPreparationActive) &&
      !phase02.paused &&
      !anyDialogOpen &&
      !phase02.storyCinematicActive
    ) {
      engineRef.current?.requestPointerLock();
    }
  }, [
    isJourneyActive,
    isPreparationActive,
    phase02.paused,
    anyDialogOpen,
    phase02.storyCinematicActive,
  ]);

  const vhsGlitch =
    st === 'OPENING'
      ? (phase02.opening?.shot.vhsPulse ?? 0.1)
      : st === 'FICTIONAL_TRANSITION'
        ? 0.25 + phase02.transitionProgress * 0.35
        : hud.vhsGlitch;

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#060708]">
      {/* Non-blocking Flux Studio Intro Video Overlay (fails open cleanly if asset is absent) */}
      <FluxIntroOverlay
        active={fluxIntroActive}
        onComplete={() => setFluxIntroActive(false)}
      />

      {/* Isolated Single WebGL Canvas Mount Container with Safe Brightness/Gamma Calibration */}
      <div
        ref={canvasMountRef}
        data-testid="game-viewport"
        onClick={handleViewportClick}
        style={brightnessGamma !== 1.0 ? { filter: `brightness(${brightnessGamma})` } : undefined}
        className="fixed inset-0 z-0 w-full h-full"
      />

      {/* Restrained Toggleable VHS / Story Cinematic Overlay */}
      <VhsOverlay
        glitch={vhsGlitch}
        sanity={hud.sanity}
        eyesClosed={hud.switches.eyesClosed}
        redLightProximity={hud.redLightProximity}
        isPlaying={isJourneyActive && !phase02.paused}
        vhsEnabled={phase02.settings.vhsEnabled}
        vhsIntensity={phase02.settings.vhsIntensity}
        webglVhsActive={isJourneyActive}
        reducedEffects={phase02.settings.reducedEffects}
        reducedMotion={reducedMotion}
        disableFlashing={disableFlashing}
        subtitleSize={subtitleSize}
        highContrastPrompts={highContrastPrompts}
        language={language}
        storyVisual={phase02.storyVisual}
        cinematicActive={phase02.storyCinematicActive}
        cinematicSubtitle={phase02.storyCinematicSubtitle}
        subtitlesEnabled={phase02.settings.subtitlesEnabled}
        onSkipCinematic={handleSkipCinematic}
      />

      {/* Story Mode Title Screen (October 2013) */}
      {(st === 'MENU' || st === 'BOOT') && !phase02.vehicleInspectActive && (
        <TitleScreen
          language={language}
          hasCheckpoint={phase02.hasCheckpoint}
          onStartStory={handleStartStory}
          onContinueStory={handleContinueStory}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenControls={() => setControlsOpen(true)}
          onOpenCredits={handleOpenCreditsFromMenu}
          onChangeLanguage={handleChangeLanguage}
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

      {/* Active 11-Mile Journey Diegetic Gameplay HUD */}
      {isJourneyActive && !phase02.paused && (
        <GameHud
          hud={hud}
          muted={muted}
          language={language}
          hoveredCockpitControl={phase02.hoveredCockpitControl}
          noticeToast={phase02.noticeToast}
          audioSubtitle={phase02.audioSubtitle}
          subtitlesEnabled={phase02.settings.subtitlesEnabled}
          subtitleSize={subtitleSize}
          highContrastPrompts={highContrastPrompts}
          showRouteProgressText={showRouteProgressText}
          mileIndex={phase02.mileIndex}
          pointerLockStatus={phase02.pointerLockStatus}
          vehicleGear={phase02.vehicleGear}
          tripMiles={phase02.tripMiles}
          fuelL={phase02.fuelL}
          cinematicActive={phase02.storyCinematicActive}
          showOsdTimecode={phase02.settings.vhsConfig?.osdTimecode !== false}
          onToggleHeadlights={handleToggleHeadlights}
          onToggleHeater={handleToggleHeater}
          onToggleRadio={handleToggleRadio}
          onToggleDoors={handleToggleDoors}
          onToggleMute={handleToggleMute}
          onOpenSettings={() => setSettingsOpen(true)}
          onPause={handlePause}
          onRestart={handleRestartJourney}
        />
      )}

      {/* Authoritative Ending, Daniel Miller Epilogue, Flux Studio Credits & Completion Summary */}
      {isEndingSequenceActive && !phase02.paused && (
        <EndingOverlay
          gameState={st}
          ending={phase02.ending}
          language={language}
          subtitlesEnabled={phase02.settings.subtitlesEnabled}
          subtitleSize={subtitleSize}
          highContrastPrompts={highContrastPrompts}
          reducedMotion={reducedMotion}
          tripMeters={phase02.tripMeters}
          fuelRemainingL={phase02.fuelL}
          elapsedActiveS={phase02.elapsedActiveS}
          worldSeed={phase02.worldSeed}
          onSkipStage={handleSkipCinematic}
          onReplayStory={handleReplayStory}
          onOpenCredits={handleOpenCreditsFromResults}
          onReturnToMenu={handleReturnTitle}
        />
      )}

      {/* Touch / Mobile Virtual Controls (Coarse-pointer viewports only) */}
      <MobileControls
        gameState={st}
        paused={phase02.paused}
        dialogOpen={anyDialogOpen}
        language={language}
        onVirtualDrivingChange={handleVirtualDrivingChange}
        onVirtualLookDelta={handleVirtualLookDelta}
        onInteract={handleInteract}
        onToggleHeadlights={handleToggleHeadlights}
      />

      {/* Complete Pause & Failure Modals (Zero Wish/Sanity Arcade Victory) */}
      <StatusModals
        hud={hud}
        language={language}
        pauseReason={phase02.pauseReason}
        canRecoverVehicle={phase02.canRecoverVehicle}
        recoveryFeedback={phase02.recoveryFeedback}
        onResume={handleResume}
        onOpenControls={() => setControlsOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onRecoverVehicle={handleRecoverVehicle}
        onRestart={isJourneyActive ? handleRestartJourney : handleReplayStory}
        onReturnTitle={handleReturnTitle}
      />

      {/* Settings Modal (Language, Accessibility, Comfort, VHS, 6 Fixed Quality Presets, Audio Mixer) */}
      <SettingsModal
        open={settingsOpen}
        settings={phase02.settings}
        onUpdate={handleUpdateSettings}
        evaluatePresetWarning={(preset) =>
          engineRef.current?.getHardwareWarningForPreset(preset) ?? null
        }
        onOpenControls={() => {
          setSettingsOpen(false);
          setControlsOpen(true);
        }}
        onClose={() => setSettingsOpen(false)}
      />

      {/* Dedicated Controls & Keyboard Remapping Modal */}
      <ControlsModal
        open={controlsOpen}
        language={language}
        keyBindings={keyBindings}
        onUpdateBindings={handleUpdateKeyBindings}
        onClose={() => setControlsOpen(false)}
      />

      {/* Non-intrusive Volvo 240 Preload Readiness / Asset Error / WebGL Context-Loss / Transactional Loading Banner */}
      {(phase02.webglContextLost ||
        phase02.sharedVolvoStatus === 'error' ||
        phase02.pendingStartStory ||
        phase02.sceneTransaction?.active ||
        phase02.sceneTransaction?.stage === 'FAILED') && (
        <div
          role="alert"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-md w-[92vw] bg-[#0b0e13]/95 border border-[#e5e2d9]/25 px-5 py-4 text-center text-[#e5e2d9] font-serif-story"
        >
          {phase02.webglContextLost ? (
            <p className="text-sm">
              {language === 'en'
                ? 'Graphics context interrupted. Simulation paused while waiting for WebGL recovery...'
                : 'Kết nối đồ họa WebGL tạm ngắt. Trò chơi đã tạm dừng để chờ khôi phục...'}
            </p>
          ) : phase02.sharedVolvoStatus === 'error' ? (
            <div className="space-y-3">
              <p className="text-sm text-[#fecaca]">
                {language === 'en'
                  ? 'Unable to load Volvo 240 vehicle model. Check asset availability and retry.'
                  : 'Không thể tải mô hình xe Volvo 240. Vui lòng kiểm tra kết nối và thử lại.'}
              </p>
              <button
                type="button"
                onClick={() => void engineRef.current?.retryVolvoAssetLoad()}
                className="px-4 py-1.5 text-xs uppercase tracking-widest border border-[#e5e2d9]/40 bg-[#151a22] hover:bg-[#1f2632] cursor-pointer"
              >
                {language === 'en' ? 'Retry Load' : 'Thử tải lại'}
              </button>
            </div>
          ) : phase02.sceneTransaction?.active || phase02.sceneTransaction?.stage === 'FAILED' ? (
            <div className="space-y-2.5">
              <p className="text-sm text-[#e5e2d9]">
                {phase02.sceneTransaction.stage === 'FAILED'
                  ? phase02.sceneTransaction.errorMessage ||
                    (language === 'en'
                      ? 'Scene transition failed and rolled back to prior committed state.'
                      : 'Chuyển cảnh không thành công, đã khôi phục trạng thái trước đó.')
                  : phase02.sceneTransaction.waitingForMemory
                    ? phase02.sceneTransaction.waitReason ||
                      (language === 'en'
                        ? `Waiting for memory budget (${phase02.sceneTransaction.requestedPreset})...`
                        : `Đang chờ giải phóng bộ nhớ (${phase02.sceneTransaction.requestedPreset})...`)
                    : language === 'en'
                      ? `Loading ${phase02.sceneTransaction.stage} · ${phase02.sceneTransaction.requestedPreset.toUpperCase()}${
                          phase02.sceneTransaction.indeterminate
                            ? ' (indeterminate)'
                            : ` (${phase02.sceneTransaction.completedItems}/${phase02.sceneTransaction.totalItems})`
                        }`
                      : `Đang tải ${phase02.sceneTransaction.stage} · ${phase02.sceneTransaction.requestedPreset.toUpperCase()}${
                          phase02.sceneTransaction.indeterminate
                            ? ' (đang tính toán)'
                            : ` (${phase02.sceneTransaction.completedItems}/${phase02.sceneTransaction.totalItems})`
                        }`}
              </p>
              <div className="flex items-center justify-center gap-3">
                {phase02.sceneTransaction.canCancel && (
                  <button
                    type="button"
                    onClick={() => engineRef.current?.cancelSceneTransaction()}
                    className="px-3 py-1 text-xs uppercase tracking-widest border border-[#e5e2d9]/35 bg-[#151a22] hover:bg-[#1f2632] cursor-pointer"
                  >
                    {language === 'en' ? 'Cancel' : 'Hủy'}
                  </button>
                )}
                {phase02.sceneTransaction.canRetry && (
                  <button
                    type="button"
                    onClick={() => void engineRef.current?.retrySceneTransaction()}
                    className="px-3 py-1 text-xs uppercase tracking-widest border border-[#e5e2d9]/40 bg-[#151a22] hover:bg-[#1f2632] cursor-pointer"
                  >
                    {language === 'en' ? 'Retry' : 'Thử lại'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-[#cbd5e1]">
              {language === 'en'
                ? 'Preparing Volvo 240 for October 2013 Story Mode...'
                : 'Đang chuẩn bị xe Volvo 240 cho hành trình...'}
            </p>
          )}
        </div>
      )}

      {/* Hidden-by-default developer Story, World, Rendering, Mirror & Benchmark Inspector (dev/diagnostic builds + ?debug=1 only) */}
      {debugMode && (
        <DebugDiagnostics
          diagnostics={diagnostics}
          vhsEnabled={phase02.settings.vhsEnabled}
          reducedEffects={phase02.settings.reducedEffects}
          graphicsQuality={phase02.settings.graphicsQuality}
          onJumpToMile={handleDebugJumpToMile}
          onLoadRepresentativeScene={handleLoadRepresentativeScene}
          onStartBenchmark={() => engineRef.current?.startBenchmark()}
          onStopBenchmark={() => engineRef.current?.stopBenchmark()}
          onResetBenchmark={() => engineRef.current?.resetBenchmark()}
          onExportBenchmarkJson={handleExportBenchmarkJson}
          onExportBenchmarkCsv={handleExportBenchmarkCsv}
          onSkipCinematic={handleSkipCinematic}
          onTriggerEnding={handleDebugTriggerEnding}
          onToggleVhs={() => handleUpdateSettings({ vhsEnabled: !phase02.settings.vhsEnabled })}
          onToggleReducedEffects={() =>
            handleUpdateSettings({ reducedEffects: !phase02.settings.reducedEffects })
          }
          onSetGraphicsQuality={(quality) => handleUpdateSettings({ graphicsQuality: quality })}
        />
      )}
    </div>
  );
}
