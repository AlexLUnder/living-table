import type { AudioAmbience, AudioLibrary, AudioMusic, AudioSfx } from '../types';

const MUSIC_CHORDS: Record<AudioMusic, number[]> = {
  calm: [146.83, 220, 293.66, 369.99],
  tavern: [196, 246.94, 293.66, 392],
  mystery: [130.81, 155.56, 233.08, 293.66],
  tension: [110, 116.54, 164.81, 220],
  combat: [98, 146.83, 196, 233.08],
  boss: [82.41, 123.47, 164.81, 196],
  sad: [130.81, 155.56, 196, 246.94],
  stealth: [123.47, 146.83, 185, 246.94],
  victory: [196, 246.94, 293.66, 392, 493.88],
  village: [174.61, 220, 261.63, 349.23],
  dungeon: [87.31, 103.83, 130.81, 174.61],
};

interface AmbienceLayerState {
  current: AudioAmbience | null;
  nodes: AudioNode[];
  timer: number | null;
  audioEl: HTMLAudioElement | null;
  gainNode: GainNode | null;
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private globalBusGain: GainNode | null = null;
  private spatialBusGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;

  private musicNodes: AudioNode[] = [];
  private musicAudioEl: HTMLAudioElement | null = null;
  private currentMusic: AudioMusic | null = null;

  private primaryLayer: AmbienceLayerState = {
    current: null,
    nodes: [],
    timer: null,
    audioEl: null,
    gainNode: null,
  };
  private secondaryLayer: AmbienceLayerState = {
    current: null,
    nodes: [],
    timer: null,
    audioEl: null,
    gainNode: null,
  };

  private library: AudioLibrary = { music: {}, ambience: {}, sfx: {} };
  private volume = 0.55;
  private musicVolume = 0.7;
  private ambienceVolume = 0.7;
  private sfxVolume = 0.85;
  private muted = false;
  private globalRoutingMuted = false;

  setLibrary(lib: AudioLibrary) {
    this.library = lib;
  }

  getChannelVolumes() {
    return {
      master: this.volume,
      music: this.musicVolume,
      ambience: this.ambienceVolume,
      sfx: this.sfxVolume,
    };
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.globalBusGain = this.ctx.createGain();
      this.globalBusGain.gain.value = this.muted || this.globalRoutingMuted ? 0 : this.volume;
      this.globalBusGain.connect(this.ctx.destination);

      this.spatialBusGain = this.ctx.createGain();
      this.spatialBusGain.gain.value = this.muted ? 0 : Math.min(1, this.volume * this.sfxVolume);
      this.spatialBusGain.connect(this.ctx.destination);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.24 * this.musicVolume;
      this.musicGain.connect(this.globalBusGain);

      this.primaryLayer.gainNode = this.ctx.createGain();
      this.primaryLayer.gainNode.gain.value = 0.26 * this.ambienceVolume;
      this.primaryLayer.gainNode.connect(this.globalBusGain);

      this.secondaryLayer.gainNode = this.ctx.createGain();
      this.secondaryLayer.gainNode.gain.value = 0.2 * this.ambienceVolume;
      this.secondaryLayer.gainNode.connect(this.globalBusGain);

      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = this.buildImpulseResponse(2.2, 2.8);
      this.reverbSend = this.ctx.createGain();
      this.reverbSend.gain.value = 0.65;
      this.reverbNode.connect(this.reverbSend);
      this.reverbSend.connect(this.globalBusGain);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private applyGains() {
    const globalActive = !this.muted && !this.globalRoutingMuted;
    const globalLevel = globalActive ? this.volume : 0;
    const spatialLevel = this.muted ? 0 : Math.min(1, Math.max(0.25, this.volume) * this.sfxVolume);

    if (this.ctx) {
      const t = this.ctx.currentTime;
      if (this.globalBusGain) {
        this.globalBusGain.gain.setTargetAtTime(globalLevel, t, 0.06);
      }
      if (this.spatialBusGain) {
        this.spatialBusGain.gain.setTargetAtTime(spatialLevel, t, 0.04);
      }
      if (this.musicGain) {
        this.musicGain.gain.setTargetAtTime(0.24 * this.musicVolume, t, 0.06);
      }
      if (this.primaryLayer.gainNode) {
        this.primaryLayer.gainNode.gain.setTargetAtTime(0.26 * this.ambienceVolume, t, 0.06);
      }
      if (this.secondaryLayer.gainNode) {
        this.secondaryLayer.gainNode.gain.setTargetAtTime(0.2 * this.ambienceVolume, t, 0.06);
      }
    }

    if (this.musicAudioEl) {
      this.musicAudioEl.volume = globalActive ? this.volume * this.musicVolume * 0.65 : 0;
    }
    if (this.primaryLayer.audioEl) {
      this.primaryLayer.audioEl.volume = globalActive ? this.volume * this.ambienceVolume * 0.55 : 0;
    }
    if (this.secondaryLayer.audioEl) {
      this.secondaryLayer.audioEl.volume = globalActive ? this.volume * this.ambienceVolume * 0.4 : 0;
    }
  }

  setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    this.applyGains();
  }

  setChannelVolumes(patch: { master?: number; music?: number; ambience?: number; sfx?: number }) {
    if (patch.master !== undefined) this.volume = Math.max(0, Math.min(1, patch.master));
    if (patch.music !== undefined) this.musicVolume = Math.max(0, Math.min(1, patch.music));
    if (patch.ambience !== undefined) this.ambienceVolume = Math.max(0, Math.min(1, patch.ambience));
    if (patch.sfx !== undefined) this.sfxVolume = Math.max(0, Math.min(1, patch.sfx));
    this.applyGains();
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.applyGains();
  }

  setGlobalRoutingMuted(flag: boolean) {
    this.globalRoutingMuted = flag;
    this.applyGains();
  }

  private buildImpulseResponse(durationSec: number, decay: number): AudioBuffer {
    const ctx = this.ctx!;
    const length = Math.floor(ctx.sampleRate * durationSec);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decay);
        const white = (Math.random() * 2 - 1) * env;
        lp = lp * 0.6 + white * 0.4;
        data[i] = lp;
      }
    }
    return impulse;
  }

  private createNoiseBuffer(seconds: number, color: 'white' | 'pink' | 'brown'): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const out = buf.getChannelData(ch);
      if (color === 'white') {
        for (let i = 0; i < len; i++) out[i] = Math.random() * 2 - 1;
      } else if (color === 'pink') {
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + w * 0.0555179;
          b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.96900 * b2 + w * 0.1538520;
          b3 = 0.86650 * b3 + w * 0.3104856;
          b4 = 0.55000 * b4 + w * 0.5329522;
          b5 = -0.7616 * b5 - w * 0.0168980;
          out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
          b6 = w * 0.115926;
        }
      } else {
        let last = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          last = (last + 0.02 * w) / 1.02;
          out[i] = last * 3.2;
        }
      }
    }
    return buf;
  }

  private stopNodes(nodes: AudioNode[]) {
    for (const n of nodes) {
      try {
        if ('stop' in n && typeof (n as OscillatorNode).stop === 'function') {
          (n as OscillatorNode).stop();
        }
        n.disconnect();
      } catch {
        // ignore
      }
    }
    nodes.length = 0;
  }

  private createDestinationWithPan(targetBus: GainNode, pan = 0, gainScale = 1): AudioNode {
    const ctx = this.ctx!;
    let outNode: AudioNode = targetBus;
    if (Math.abs(pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      panner.connect(targetBus);
      outNode = panner;
    }
    if (Math.abs(gainScale - 1) > 0.01) {
      const g = ctx.createGain();
      g.gain.value = Math.max(0, Math.min(1.5, gainScale));
      g.connect(outNode);
      outNode = g;
    }
    return outNode;
  }

  private async playRealAudio(
    url: string,
    loop: boolean,
    vol: number,
    pan = 0,
    ignoreGlobalMute = false
  ): Promise<HTMLAudioElement | null> {
    try {
      const el = new Audio(url);
      el.loop = loop;
      const effectivelyMuted = ignoreGlobalMute ? this.muted : this.muted || this.globalRoutingMuted;
      el.volume = effectivelyMuted ? 0 : Math.max(0, Math.min(1, vol));
      if (this.ctx && Math.abs(pan) > 0.02 && typeof this.ctx.createStereoPanner === 'function') {
        try {
          const src = this.ctx.createMediaElementSource(el);
          const panner = this.ctx.createStereoPanner();
          panner.pan.value = Math.max(-1, Math.min(1, pan));
          src.connect(panner);
          panner.connect(this.ctx.destination);
        } catch {
          // fallback plain HTMLAudioElement
        }
      }
      await el.play();
      return el;
    } catch {
      return null;
    }
  }

  async setMusic(music: AudioMusic) {
    if (this.currentMusic === music) return;
    this.currentMusic = music;
    this.unlock();

    if (this.musicAudioEl) {
      this.musicAudioEl.pause();
      this.musicAudioEl = null;
    }
    this.stopNodes(this.musicNodes);

    const realUrl = this.library.music[music];
    if (realUrl) {
      const el = await this.playRealAudio(realUrl, true, this.volume * this.musicVolume * 0.65);
      if (el) {
        this.musicAudioEl = el;
        return;
      }
    }

    if (!this.ctx || !this.musicGain) return;
    const now = this.ctx.currentTime;
    const freqs = MUSIC_CHORDS[music] ?? MUSIC_CHORDS.calm;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value =
      music === 'combat' || music === 'boss' || music === 'victory'
        ? 560
        : music === 'stealth' || music === 'dungeon'
          ? 290
          : 400;
    filter.Q.value = 0.85;
    filter.connect(this.musicGain);
    if (this.reverbNode) filter.connect(this.reverbNode);
    this.musicNodes.push(filter);

    freqs.forEach((f, idx) => {
      const osc = this.ctx!.createOscillator();
      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, now);
      osc.detune.setValueAtTime((idx % 2 === 0 ? 1 : -1) * 4, now);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(idx === 0 ? 0.22 : 0.11, now + 1.6);
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      this.musicNodes.push(osc, g);
    });
  }

  async setAmbience(ambience: AudioAmbience) {
    await this.applyAmbienceToLayer(this.primaryLayer, ambience, 0.55);
  }

  async setSecondaryAmbience(ambience: AudioAmbience) {
    await this.applyAmbienceToLayer(this.secondaryLayer, ambience, 0.4);
  }

  private async applyAmbienceToLayer(
    layer: AmbienceLayerState,
    ambience: AudioAmbience,
    realVolFactor: number
  ) {
    if (layer.current === ambience) return;
    layer.current = ambience;
    this.unlock();

    if (layer.timer !== null) {
      window.clearInterval(layer.timer);
      layer.timer = null;
    }
    if (layer.audioEl) {
      layer.audioEl.pause();
      layer.audioEl = null;
    }
    this.stopNodes(layer.nodes);

    if (ambience === 'none') return;

    const realUrl = this.library.ambience[ambience];
    if (realUrl) {
      const el = await this.playRealAudio(
        realUrl,
        true,
        this.volume * this.ambienceVolume * realVolFactor
      );
      if (el) {
        layer.audioEl = el;
        return;
      }
    }

    if (!this.ctx || !layer.gainNode) return;
    this.startSynthesizedAmbience(ambience, layer.gainNode, layer.nodes, (timerId) => {
      layer.timer = timerId;
    });
  }

  private startSynthesizedAmbience(
    ambience: AudioAmbience,
    targetGain: AudioNode,
    trackedNodes: AudioNode[],
    setTimer: (id: number) => void
  ) {
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.createNoiseBuffer(
      4,
      ambience === 'fireplace' || ambience === 'sea_waves' || ambience === 'storm' ? 'brown' : 'pink'
    );
    noiseSrc.loop = true;

    const filter = ctx.createBiquadFilter();
    const fadeGain = ctx.createGain();
    fadeGain.gain.setValueAtTime(0.001, now);
    fadeGain.gain.linearRampToValueAtTime(1, now + 1.2);

    if (ambience === 'rain') {
      filter.type = 'bandpass';
      filter.frequency.value = 1250;
      filter.Q.value = 0.55;
    } else if (ambience === 'storm') {
      filter.type = 'bandpass';
      filter.frequency.value = 950;
      filter.Q.value = 0.6;
      setTimer(
        window.setInterval(() => {
          if (Math.random() < 0.28) this.triggerDistantThunder(targetGain);
        }, 3200)
      );
    } else if (ambience === 'fireplace') {
      filter.type = 'lowpass';
      filter.frequency.value = 260;
      setTimer(window.setInterval(() => this.triggerFireCrackle(targetGain), 420));
    } else if (ambience === 'dungeon_drips' || ambience === 'cave_echo') {
      filter.type = 'lowpass';
      filter.frequency.value = ambience === 'cave_echo' ? 140 : 180;
      setTimer(
        window.setInterval(() => {
          if (Math.random() < 0.55) this.triggerWaterDrip(targetGain);
        }, ambience === 'cave_echo' ? 1900 : 1400)
      );
    } else if (ambience === 'wind' || ambience === 'sea_waves') {
      filter.type = 'bandpass';
      filter.frequency.value = ambience === 'sea_waves' ? 280 : 380;
      filter.Q.value = ambience === 'sea_waves' ? 1.4 : 2.4;
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = ambience === 'sea_waves' ? 0.11 : 0.14;
      lfoGain.gain.value = ambience === 'sea_waves' ? 220 : 190;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start();
      trackedNodes.push(lfo, lfoGain);
    } else if (ambience === 'forest_night') {
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      setTimer(
        window.setInterval(() => {
          if (Math.random() < 0.6) this.triggerCricketChirp(targetGain);
        }, 1700)
      );
    } else {
      // crowd, tavern_murmur, market
      filter.type = 'bandpass';
      filter.frequency.value = ambience === 'market' ? 680 : 520;
      filter.Q.value = 0.85;
      setTimer(
        window.setInterval(() => {
          if (Math.random() < 0.5) this.triggerCrowdMurmur(targetGain);
        }, 900)
      );
    }

    noiseSrc.connect(filter);
    filter.connect(fadeGain);
    fadeGain.connect(targetGain);
    noiseSrc.start();
    trackedNodes.push(noiseSrc, filter, fadeGain);
  }

  async playAmbienceBurst(
    ambience: AudioAmbience,
    durationMs = 8000,
    opts?: { volumeScale?: number; pan?: number }
  ) {
    if (ambience === 'none') return;
    this.unlock();

    const realUrl = this.library.ambience[ambience];
    if (realUrl) {
      const vol = this.volume * this.ambienceVolume * (opts?.volumeScale ?? 0.85);
      const el = await this.playRealAudio(realUrl, true, vol, opts?.pan ?? 0, true);
      if (el) {
        window.setTimeout(() => {
          el.pause();
        }, Math.max(1500, durationMs));
        return;
      }
    }

    if (!this.ctx || !this.spatialBusGain) return;
    const out = this.createDestinationWithPan(
      this.spatialBusGain,
      opts?.pan ?? 0,
      (opts?.volumeScale ?? 1) * 0.55
    );
    const tempNodes: AudioNode[] = [];
    let timerId: number | null = null;
    this.startSynthesizedAmbience(ambience, out, tempNodes, (id) => {
      timerId = id;
    });
    window.setTimeout(() => {
      if (timerId !== null) window.clearInterval(timerId);
      this.stopNodes(tempNodes);
    }, Math.max(1500, durationMs));
  }

  private triggerDistantThunder(target: AudioNode) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const rumble = this.ctx.createBufferSource();
    rumble.buffer = this.createNoiseBuffer(2.1, 'brown');
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(220, now);
    lp.frequency.exponentialRampToValueAtTime(55, now + 2.0);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32, now + 0.35);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.05);
    rumble.connect(lp);
    lp.connect(g);
    g.connect(target);
    rumble.start(now);
  }

  private triggerCrowdMurmur(target: AudioNode) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const base = 150 + Math.random() * 140;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.linearRampToValueAtTime(base * (0.92 + Math.random() * 0.16), now + 0.35);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 580 + Math.random() * 240;
    bp.Q.value = 2.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.08, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc.connect(bp);
    bp.connect(g);
    g.connect(target);
    osc.start(now);
    osc.stop(now + 0.45);
  }

  private triggerFireCrackle(target?: AudioNode) {
    const dest = target ?? this.primaryLayer.gainNode;
    if (!this.ctx || !dest) return;
    const now = this.ctx.currentTime + Math.random() * 0.18;
    const buf = this.createNoiseBuffer(0.035, 'white');
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 1800 + Math.random() * 2400;
    hp.Q.value = 2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.16 + Math.random() * 0.15, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
    src.connect(hp);
    hp.connect(g);
    g.connect(dest);
    src.start(now);
  }

  private triggerWaterDrip(target?: AudioNode) {
    const dest = target ?? this.primaryLayer.gainNode;
    if (!this.ctx || !dest) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const base = 780 + Math.random() * 420;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.65, now + 0.045);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(g);
    g.connect(dest);
    if (!target && this.reverbNode) g.connect(this.reverbNode);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  private triggerCricketChirp(target?: AudioNode) {
    const dest = target ?? this.primaryLayer.gainNode;
    if (!this.ctx || !dest) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.055;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(4150, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.035, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.045);
    }
  }

  async playSfx(
    sfx: AudioSfx,
    opts?: { volumeScale?: number; pan?: number; spatial?: boolean; customUrl?: string }
  ) {
    this.unlock();
    const isSpatial = Boolean(opts?.spatial);
    if (!isSpatial && (this.muted || this.globalRoutingMuted)) {
      return;
    }
    const volScale = opts?.volumeScale ?? 1;
    const pan = opts?.pan ?? 0;

    const realUrl = opts?.customUrl ?? this.library.sfx[sfx];
    if (realUrl) {
      const vol = this.volume * this.sfxVolume * 0.88 * volScale;
      const el = await this.playRealAudio(realUrl, false, vol, pan, isSpatial);
      if (el) return;
    }

    if (!this.ctx || !this.globalBusGain || !this.spatialBusGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const bus = isSpatial ? this.spatialBusGain : this.globalBusGain;
    const dest = this.createDestinationWithPan(bus, pan, volScale * this.sfxVolume);

    switch (sfx) {
      case 'thunder': {
        const crack = ctx.createBufferSource();
        crack.buffer = this.createNoiseBuffer(0.35, 'white');
        const crackBp = ctx.createBiquadFilter();
        crackBp.type = 'bandpass';
        crackBp.frequency.value = 1100;
        crackBp.Q.value = 0.7;
        const crackGain = ctx.createGain();
        crackGain.gain.setValueAtTime(0.001, now);
        crackGain.gain.linearRampToValueAtTime(0.42, now + 0.015);
        crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
        crack.connect(crackBp);
        crackBp.connect(crackGain);
        crackGain.connect(dest);
        if (!isSpatial && this.reverbNode) crackGain.connect(this.reverbNode);
        crack.start(now);

        const rumble = ctx.createBufferSource();
        rumble.buffer = this.createNoiseBuffer(2.8, 'brown');
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(480, now + 0.05);
        lp.frequency.exponentialRampToValueAtTime(65, now + 2.5);
        const rg = ctx.createGain();
        rg.gain.setValueAtTime(0.001, now);
        rg.gain.linearRampToValueAtTime(0.65, now + 0.14);
        rg.gain.exponentialRampToValueAtTime(0.001, now + 2.7);
        rumble.connect(lp);
        lp.connect(rg);
        rg.connect(dest);
        if (!isSpatial && this.reverbNode) rg.connect(this.reverbNode);
        rumble.start(now);
        break;
      }

      case 'sword_clash': {
        const hit = ctx.createBufferSource();
        hit.buffer = this.createNoiseBuffer(0.09, 'white');
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 2400;
        const hg = ctx.createGain();
        hg.gain.setValueAtTime(0.35, now);
        hg.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
        hit.connect(hp);
        hp.connect(hg);
        hg.connect(dest);
        hit.start(now);

        [2780, 3920, 5410, 6890].forEach((freq, i) => {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now);
          osc.frequency.exponentialRampToValueAtTime(freq * 0.96, now + 0.45);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.11 / (i + 1), now);
          g.gain.exponentialRampToValueAtTime(0.0008, now + 0.48 - i * 0.06);
          osc.connect(g);
          g.connect(dest);
          if (!isSpatial && this.reverbNode) g.connect(this.reverbNode);
          osc.start(now);
          osc.stop(now + 0.5);
        });
        break;
      }

      case 'door_creak': {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(145, now);
        osc.frequency.linearRampToValueAtTime(265, now + 0.25);
        osc.frequency.linearRampToValueAtTime(170, now + 0.55);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(620, now);
        bp.frequency.linearRampToValueAtTime(980, now + 0.3);
        bp.Q.value = 9;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.18, now + 0.08);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
        osc.connect(bp);
        bp.connect(g);
        g.connect(dest);
        if (!isSpatial && this.reverbNode) g.connect(this.reverbNode);
        osc.start(now);
        osc.stop(now + 0.65);
        break;
      }

      case 'blind_drop': {
        const sub = ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(86, now);
        sub.frequency.exponentialRampToValueAtTime(29, now + 0.9);
        const sg = ctx.createGain();
        sg.gain.setValueAtTime(0.001, now);
        sg.gain.linearRampToValueAtTime(0.55, now + 0.025);
        sg.gain.exponentialRampToValueAtTime(0.001, now + 1.0);
        sub.connect(sg);
        sg.connect(dest);
        sub.start(now);
        sub.stop(now + 1.05);

        const boom = ctx.createBufferSource();
        boom.buffer = this.createNoiseBuffer(0.9, 'brown');
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(340, now);
        lp.frequency.exponentialRampToValueAtTime(70, now + 0.85);
        const bg = ctx.createGain();
        bg.gain.setValueAtTime(0.45, now);
        bg.gain.exponentialRampToValueAtTime(0.001, now + 0.88);
        boom.connect(lp);
        lp.connect(bg);
        bg.connect(dest);
        if (!isSpatial && this.reverbNode) bg.connect(this.reverbNode);
        boom.start(now);
        break;
      }

      case 'heartbeat': {
        [0, 0.22].forEach((offset, idx) => {
          const t = now + offset;
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(idx === 0 ? 68 : 58, t);
          osc.frequency.exponentialRampToValueAtTime(34, t + 0.16);
          const g = ctx.createGain();
          g.gain.setValueAtTime(idx === 0 ? 0.44 : 0.3, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
          osc.connect(g);
          g.connect(dest);
          osc.start(t);
          osc.stop(t + 0.2);
        });
        break;
      }

      case 'magic_cast': {
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((freq, i) => {
          const t = now + i * 0.065;
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, t);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.001, t);
          g.gain.linearRampToValueAtTime(0.11, t + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0008, t + 0.75);
          osc.connect(g);
          if (!isSpatial && this.reverbNode) g.connect(this.reverbNode);
          g.connect(dest);
          osc.start(t);
          osc.stop(t + 0.8);
        });
        break;
      }

      case 'dice_crit': {
        [440, 554.37, 659.25, 880].forEach((freq, i) => {
          const t = now + i * 0.055;
          const osc = ctx.createOscillator();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, t);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.14, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
          osc.connect(g);
          g.connect(dest);
          if (!isSpatial && this.reverbNode) g.connect(this.reverbNode);
          osc.start(t);
          osc.stop(t + 0.48);
        });
        break;
      }

      case 'footsteps': {
        [0, 0.38, 0.76, 1.14].forEach((offset) => {
          const t = now + offset;
          const stepNoise = ctx.createBufferSource();
          stepNoise.buffer = this.createNoiseBuffer(0.09, 'brown');
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 320 + Math.random() * 90;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.001, t);
          g.gain.linearRampToValueAtTime(0.32, t + 0.012);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
          stepNoise.connect(lp);
          lp.connect(g);
          g.connect(dest);
          stepNoise.start(t);
        });
        break;
      }

      case 'whisper_eerie': {
        const buf = ctx.createBufferSource();
        buf.buffer = this.createNoiseBuffer(1.4, 'pink');
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1400, now);
        bp.frequency.linearRampToValueAtTime(2100, now + 0.65);
        bp.frequency.linearRampToValueAtTime(1100, now + 1.3);
        bp.Q.value = 7;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.32, now + 0.25);
        g.gain.exponentialRampToValueAtTime(0.001, now + 1.35);
        buf.connect(bp);
        bp.connect(g);
        g.connect(dest);
        buf.start(now);
        break;
      }

      case 'arrow_shot': {
        const whoosh = ctx.createBufferSource();
        whoosh.buffer = this.createNoiseBuffer(0.24, 'white');
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2600, now);
        bp.frequency.exponentialRampToValueAtTime(720, now + 0.22);
        bp.Q.value = 2.4;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.34, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.23);
        whoosh.connect(bp);
        bp.connect(g);
        g.connect(dest);
        whoosh.start(now);
        break;
      }

      case 'fireball': {
        const boom = ctx.createBufferSource();
        boom.buffer = this.createNoiseBuffer(1.3, 'brown');
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1600, now);
        lp.frequency.exponentialRampToValueAtTime(140, now + 1.2);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.6, now + 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, now + 1.25);
        boom.connect(lp);
        lp.connect(g);
        g.connect(dest);
        boom.start(now);
        break;
      }

      case 'monster_roar': {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(135, now);
        osc.frequency.exponentialRampToValueAtTime(52, now + 1.15);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 420;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.34, now + 0.14);
        g.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
        osc.connect(lp);
        lp.connect(g);
        g.connect(dest);
        osc.start(now);
        osc.stop(now + 1.25);
        break;
      }

      case 'coins': {
        [3120, 4180, 5240, 3890].forEach((freq, i) => {
          const t = now + i * 0.045;
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, t);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.14, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
          osc.connect(g);
          g.connect(dest);
          osc.start(t);
          osc.stop(t + 0.26);
        });
        break;
      }

      case 'bell_toll': {
        [220, 440, 660, 890].forEach((freq, i) => {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.24 / (i + 1), now);
          g.gain.exponentialRampToValueAtTime(0.0005, now + 2.3);
          osc.connect(g);
          g.connect(dest);
          osc.start(now);
          osc.stop(now + 2.35);
        });
        break;
      }

      case 'evil_laugh': {
        [310, 290, 265, 240].forEach((freq, i) => {
          const t = now + i * 0.16;
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(freq, t);
          osc.frequency.linearRampToValueAtTime(freq * 0.85, t + 0.12);
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 850;
          bp.Q.value = 3;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.001, t);
          g.gain.linearRampToValueAtTime(0.16, t + 0.02);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
          osc.connect(bp);
          bp.connect(g);
          g.connect(dest);
          osc.start(t);
          osc.stop(t + 0.14);
        });
        break;
      }

      case 'horn_war': {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(110, now);
        osc.frequency.linearRampToValueAtTime(146.83, now + 0.25);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 540;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.28, now + 0.16);
        g.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
        osc.connect(lp);
        lp.connect(g);
        g.connect(dest);
        osc.start(now);
        osc.stop(now + 1.55);
        break;
      }

      case 'glass_break': {
        const noise = ctx.createBufferSource();
        noise.buffer = this.createNoiseBuffer(0.32, 'white');
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 3400;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.38, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
        noise.connect(hp);
        hp.connect(g);
        g.connect(dest);
        noise.start(now);
        break;
      }

      default: {
        // dice_fumble: colpo sordo su legno
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(140, now);
        osc.frequency.exponentialRampToValueAtTime(55, now + 0.22);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.28, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        osc.connect(g);
        g.connect(dest);
        osc.start(now);
        osc.stop(now + 0.26);
      }
    }
  }
}

export const soundEngine = new SoundEngine();
