export class HorrorAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private hissGain: GainNode | null = null;
  private radioGain: GainNode | null = null;
  private radioOsc: OscillatorNode | null = null;
  private heaterGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private factoryGain: GainNode | null = null;
  private muted = false;
  private initialized = false;
  private heartbeatAcc = 0;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.42;
      master.connect(ctx.destination);
      this.masterGain = master;

      // 1. Low car engine rumble oscillator (sawtooth through heavy lowpass)
      const engineOsc = ctx.createOscillator();
      engineOsc.type = 'sawtooth';
      engineOsc.frequency.value = 44;
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 135;
      const engineGain = ctx.createGain();
      engineGain.gain.value = 0.0;
      engineOsc.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(master);
      engineOsc.start();
      this.engineOsc = engineOsc;
      this.engineGain = engineGain;

      // 2. Shared procedural noise buffer for VHS hiss, road wind, radio static, and heater fan
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        // Soft brownian noise blend
        lastOut = (lastOut + 0.04 * white) / 1.04;
        data[i] = lastOut * 2.4 + white * 0.22;
      }

      // VHS tape hiss + wind bed
      const hissSrc = ctx.createBufferSource();
      hissSrc.buffer = noiseBuffer;
      hissSrc.loop = true;
      const hissFilter = ctx.createBiquadFilter();
      hissFilter.type = 'bandpass';
      hissFilter.frequency.value = 1850;
      hissFilter.Q.value = 0.7;
      const hissGain = ctx.createGain();
      hissGain.gain.value = 0.025;
      hissSrc.connect(hissFilter);
      hissFilter.connect(hissGain);
      hissGain.connect(master);
      hissSrc.start();
      this.hissGain = hissGain;

      // Heater fan hum
      const heaterSrc = ctx.createBufferSource();
      heaterSrc.buffer = noiseBuffer;
      heaterSrc.loop = true;
      const heaterFilter = ctx.createBiquadFilter();
      heaterFilter.type = 'lowpass';
      heaterFilter.frequency.value = 420;
      const heaterGain = ctx.createGain();
      heaterGain.gain.value = 0;
      heaterSrc.connect(heaterFilter);
      heaterFilter.connect(heaterGain);
      heaterGain.connect(master);
      heaterSrc.start();
      this.heaterGain = heaterGain;

      // Haunted radio static + eerie ghostly dissonant whine
      const radioSrc = ctx.createBufferSource();
      radioSrc.buffer = noiseBuffer;
      radioSrc.loop = true;
      const radioFilter = ctx.createBiquadFilter();
      radioFilter.type = 'bandpass';
      radioFilter.frequency.value = 1150;
      radioFilter.Q.value = 1.8;
      const radioGain = ctx.createGain();
      radioGain.gain.value = 0;
      radioSrc.connect(radioFilter);
      radioFilter.connect(radioGain);
      radioGain.connect(master);
      radioSrc.start();
      this.radioGain = radioGain;

      const radioOsc = ctx.createOscillator();
      radioOsc.type = 'triangle';
      radioOsc.frequency.value = 212;
      const radioOscGain = ctx.createGain();
      radioOscGain.gain.value = 0.25;
      radioOsc.connect(radioOscGain);
      radioOscGain.connect(radioGain);
      radioOsc.start();
      this.radioOsc = radioOsc;

      // Ambient autumn rain bed (outdoor wide band <-> muffled indoor lowpass)
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = noiseBuffer;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'lowpass';
      rainFilter.frequency.value = 1800;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(master);
      rainSrc.start();
      this.rainFilter = rainFilter;
      this.rainGain = rainGain;

      // Distant industrial factory hum (used during 0-12s opening)
      const factoryOsc = ctx.createOscillator();
      factoryOsc.type = 'triangle';
      factoryOsc.frequency.value = 58;
      const factoryFilter = ctx.createBiquadFilter();
      factoryFilter.type = 'lowpass';
      factoryFilter.frequency.value = 120;
      const factoryGain = ctx.createGain();
      factoryGain.gain.value = 0;
      factoryOsc.connect(factoryFilter);
      factoryFilter.connect(factoryGain);
      factoryGain.connect(master);
      factoryOsc.start();
      this.factoryGain = factoryGain;

      this.initialized = true;
    } catch {
      // Headless or restricted audio contexts fail silently without breaking gameplay
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public updateContinuous(params: {
    playing: boolean;
    speedKmh: number;
    heaterOn: boolean;
    radioOn: boolean;
    radioCursed: boolean;
    sanity: number;
    eyesClosed: boolean;
    dt: number;
    engineRPM?: number;
    engineLoad?: number;
    ignitionOn?: boolean;
    surfaceType?: 'asphalt' | 'wet_asphalt' | 'gravel' | 'shoulder';
    maxSuspensionVel?: number;
    radioVolume?: number;
    climateFanSpeed?: number;
    wiperActive?: boolean;
    windIntensity?: number;
    waterAmbienceMix?: number;
    emberParticleMix?: number;
  }): void {
    if (!this.initialized || !this.ctx || !this.engineOsc || !this.engineGain) return;
    const now = this.ctx.currentTime;

    if (!params.playing) {
      this.engineGain.gain.setTargetAtTime(0.0, now, 0.15);
      this.engineOsc.frequency.setTargetAtTime(36, now, 0.15);
      this.heaterGain?.gain.setTargetAtTime(0, now, 0.1);
      this.radioGain?.gain.setTargetAtTime(0, now, 0.1);
      return;
    }

    const speedRatio = Math.min(1, params.speedKmh / 115);
    const ignition = params.ignitionOn ?? true;
    const rpmNorm =
      params.engineRPM !== undefined
        ? Math.max(0, Math.min(1, (params.engineRPM - 650) / 5350))
        : speedRatio;
    const load = params.engineLoad ?? 0.35;

    if (ignition && (params.engineRPM === undefined || params.engineRPM > 200)) {
      this.engineOsc.frequency.setTargetAtTime(34 + rpmNorm * 88, now, 0.06);
      this.engineGain.gain.setTargetAtTime(0.06 + rpmNorm * 0.09 + load * 0.06, now, 0.07);
    } else {
      this.engineGain.gain.setTargetAtTime(0.0, now, 0.12);
    }

    const gravelBoost =
      params.surfaceType === 'gravel' || params.surfaceType === 'shoulder' ? 0.045 : 0;
    const windBoost = (params.windIntensity ?? 0.3) * 0.022;
    const emberBoost = (params.emberParticleMix ?? 0) * 0.018;
    this.hissGain?.gain.setTargetAtTime(
      0.018 + speedRatio * 0.03 + gravelBoost + windBoost + emberBoost,
      now,
      0.08,
    );

    const fanLevel =
      params.climateFanSpeed !== undefined
        ? (params.climateFanSpeed / 3) * 0.095
        : params.heaterOn
          ? 0.085
          : 0;
    this.heaterGain?.gain.setTargetAtTime(fanLevel, now, 0.12);

    if (params.radioOn) {
      const vol = params.radioVolume ?? 0.65;
      const baseGain = params.radioCursed ? 0.24 : 0.11;
      this.radioGain?.gain.setTargetAtTime(baseGain * Math.max(0.2, vol), now, 0.08);
      if (this.radioOsc) {
        const wobble = Math.sin(now * 5.3) * 18 + Math.cos(now * 11.7) * 7;
        this.radioOsc.frequency.setTargetAtTime(
          (params.radioCursed ? 178 : 240) + wobble,
          now,
          0.06,
        );
      }
    } else {
      this.radioGain?.gain.setTargetAtTime(0, now, 0.06);
    }

    if ((params.maxSuspensionVel ?? 0) > 1.35) {
      this.playSuspensionThud(Math.min(1, ((params.maxSuspensionVel ?? 0) - 1.2) / 2.0));
    }

    const waterMix = params.waterAmbienceMix ?? 0;
    this.rainFilter?.frequency.setTargetAtTime(waterMix > 0.25 ? 620 : 1250, now, 0.25);
    this.rainGain?.gain.setTargetAtTime(
      (params.wiperActive ? 0.026 : 0.014) + waterMix * 0.032,
      now,
      0.2,
    );
    this.factoryGain?.gain.setTargetAtTime(0, now, 0.2);

    // Heartbeat thump when eyes closed or low sanity
    const stress = params.eyesClosed ? 0.85 : params.sanity < 42 ? (42 - params.sanity) / 42 : 0;
    if (stress > 0.1) {
      this.heartbeatAcc += params.dt * (1.1 + stress * 1.15);
      if (this.heartbeatAcc >= 1) {
        this.heartbeatAcc = 0;
        this.playHeartbeat(0.18 + stress * 0.22);
      }
    } else {
      this.heartbeatAcc = 0;
    }
  }

  public playIgnitionCrank(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.setValueAtTime(76, now + 0.1);
    osc.frequency.setValueAtTime(96, now + 0.2);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.42);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.46);
  }

  public playGearShift(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.09);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playSuspensionThud(intensity = 0.5): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(84, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.12);
    gain.gain.setValueAtTime(0.12 * Math.max(0.15, Math.min(1, intensity)), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  public updatePreparationAudio(params: {
    active: boolean;
    interiorRainMix: number; // 0 = outdoors, 1 = indoors
    factoryHumLevel: number;
    inVehicle: boolean;
    speedMps: number;
    transitionProgress: number;
  }): void {
    if (!this.initialized || !this.ctx || !this.engineOsc || !this.engineGain) return;
    const now = this.ctx.currentTime;

    if (!params.active) {
      this.rainGain?.gain.setTargetAtTime(0, now, 0.15);
      this.factoryGain?.gain.setTargetAtTime(0, now, 0.15);
      this.engineGain.gain.setTargetAtTime(0, now, 0.15);
      this.radioGain?.gain.setTargetAtTime(0, now, 0.12);
      return;
    }

    const indoor = Math.max(0, Math.min(1, params.interiorRainMix));
    const cutoff = 2100 - indoor * 1550; // Crisp outside rain vs muffled roof/window rain indoors
    this.rainFilter?.frequency.setTargetAtTime(cutoff, now, 0.12);
    this.rainGain?.gain.setTargetAtTime(0.085 - indoor * 0.045, now, 0.15);
    this.factoryGain?.gain.setTargetAtTime(params.factoryHumLevel * 0.09, now, 0.2);

    if (params.inVehicle) {
      const ratio = Math.min(1, Math.abs(params.speedMps) / 14);
      this.engineOsc.frequency.setTargetAtTime(42 + ratio * 46, now, 0.08);
      this.engineGain.gain.setTargetAtTime(0.075 + ratio * 0.08, now, 0.1);
    } else {
      this.engineGain.gain.setTargetAtTime(0, now, 0.15);
    }

    // Subtle analog radio static swell during FICTIONAL_TRANSITION
    if (params.transitionProgress > 0.05) {
      this.radioGain?.gain.setTargetAtTime(Math.sin(params.transitionProgress * Math.PI) * 0.14, now, 0.1);
    } else {
      this.radioGain?.gain.setTargetAtTime(0, now, 0.1);
    }
    this.heaterGain?.gain.setTargetAtTime(0, now, 0.1);
  }

  public playDoorCreak(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(195, now);
    osc.frequency.exponentialRampToValueAtTime(125, now + 0.26);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playItemPickup(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [420, 560].forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.06);
      gain.gain.setValueAtTime(0.11, now + idx * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.06 + 0.12);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + idx * 0.06);
      osc.stop(now + idx * 0.06 + 0.14);
    });
  }

  public playTransitionSweep(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 2.2);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.2, now + 0.5);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 2.4);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 2.5);
  }

  public playSwitchClick(heavy = false): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = heavy ? 'square' : 'triangle';
    const baseFreq = heavy ? 140 : 540;
    osc.frequency.setValueAtTime(baseFreq * (0.94 + Math.random() * 0.12), now);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 52 : 180, now + 0.065);
    gain.gain.setValueAtTime(heavy ? 0.28 : 0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  public playWindowKnock(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.16, 0.34].forEach((offset, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(165 - idx * 14, now + offset);
      osc.frequency.exponentialRampToValueAtTime(48, now + offset + 0.09);
      gain.gain.setValueAtTime(0.38, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.11);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.12);
    });
  }

  public playHeartbeat(volume = 0.28): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.19].forEach((offset, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(idx === 0 ? 64 : 52, now + offset);
      osc.frequency.exponentialRampToValueAtTime(28, now + offset + 0.14);
      gain.gain.setValueAtTime(volume * (idx === 0 ? 1 : 0.72), now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.16);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.17);
    });
  }

  public playCollision(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 0.35);
    gain.gain.setValueAtTime(0.55, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.4);
  }

  public playTelegraphCue(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.24);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playMileSting(mile: number): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const base = mile >= 9 ? 98 : 132;
    [base, base * 1.06].forEach((freq) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.18);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.4);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 1.45);
    });
  }

  public playVictoryChord(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [220, 277.18, 329.63, 440].forEach((freq) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.12, now + 0.45);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 2.6);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 2.7);
    });
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.initialized = false;
  }
}
