import type { AudioAmbience, AudioLibrary, AudioMusic, AudioSfx } from '../types';

const MUSIC_CHORDS: Record<AudioMusic, number[]> = {
  calm: [146.83, 220, 293.66, 369.99],
  tavern: [196, 246.94, 293.66, 392],
  mystery: [130.81, 155.56, 233.08, 293.66],
  tension: [110, 116.54, 164.81, 220],
  combat: [98, 146.83, 196, 233.08],
  boss: [82.41, 123.47, 164.81, 196],
  sad: [130.81, 155.56, 196, 246.94],
};

class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;

  private musicNodes: AudioNode[] = [];
  private ambienceNodes: AudioNode[] = [];
  private ambienceTimer: number | null = null;

  private musicAudioEl: HTMLAudioElement | null = null;
  private ambienceAudioEl: HTMLAudioElement | null = null;
  private currentMusic: AudioMusic | null = null;
  private currentAmbience: AudioAmbience | null = null;

  private library: AudioLibrary = { music: {}, ambience: {}, sfx: {} };
  private volume = 0.5;
  private muted = false;

  setLibrary(lib: AudioLibrary) {
    this.library = lib;
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(this.ctx.destination);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.2;
      this.musicGain.connect(this.masterGain);

      this.ambienceGain = this.ctx.createGain();
      this.ambienceGain.gain.value = 0.24;
      this.ambienceGain.connect(this.masterGain);

      // Riverbero a convoluzione procedurale (~2.2s coda calda)
      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = this.buildImpulseResponse(2.2, 2.8);
      this.reverbSend = this.ctx.createGain();
      this.reverbSend.gain.value = 0.65;
      this.reverbNode.connect(this.reverbSend);
      this.reverbSend.connect(this.masterGain);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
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

  setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.08);
    }
    if (this.musicAudioEl) this.musicAudioEl.volume = this.muted ? 0 : this.volume * 0.6;
    if (this.ambienceAudioEl) this.ambienceAudioEl.volume = this.muted ? 0 : this.volume * 0.5;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.setVolume(this.volume);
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

  private async playRealAudio(url: string, loop: boolean, vol: number): Promise<HTMLAudioElement | null> {
    try {
      const el = new Audio(url);
      el.loop = loop;
      el.volume = this.muted ? 0 : vol;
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
      const el = await this.playRealAudio(realUrl, true, this.volume * 0.6);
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
    filter.frequency.value = music === 'combat' || music === 'boss' ? 520 : 380;
    filter.Q.value = 0.8;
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
      g.gain.linearRampToValueAtTime(idx === 0 ? 0.22 : 0.11, now + 1.8);
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      this.musicNodes.push(osc, g);
    });
  }

  async setAmbience(ambience: AudioAmbience) {
    if (this.currentAmbience === ambience) return;
    this.currentAmbience = ambience;
    this.unlock();

    if (this.ambienceTimer !== null) {
      window.clearInterval(this.ambienceTimer);
      this.ambienceTimer = null;
    }
    if (this.ambienceAudioEl) {
      this.ambienceAudioEl.pause();
      this.ambienceAudioEl = null;
    }
    this.stopNodes(this.ambienceNodes);

    if (ambience === 'none') return;

    const realUrl = this.library.ambience[ambience];
    if (realUrl) {
      const el = await this.playRealAudio(realUrl, true, this.volume * 0.5);
      if (el) {
        this.ambienceAudioEl = el;
        return;
      }
    }

    if (!this.ctx || !this.ambienceGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.createNoiseBuffer(4, ambience === 'fireplace' ? 'brown' : 'pink');
    noiseSrc.loop = true;

    const filter = ctx.createBiquadFilter();
    const fadeGain = ctx.createGain();
    fadeGain.gain.setValueAtTime(0.001, now);
    fadeGain.gain.linearRampToValueAtTime(1, now + 1.4);

    if (ambience === 'rain') {
      filter.type = 'bandpass';
      filter.frequency.value = 1250;
      filter.Q.value = 0.55;
    } else if (ambience === 'fireplace') {
      filter.type = 'lowpass';
      filter.frequency.value = 260;
      this.ambienceTimer = window.setInterval(() => this.triggerFireCrackle(), 420);
    } else if (ambience === 'dungeon_drips') {
      filter.type = 'lowpass';
      filter.frequency.value = 180;
      this.ambienceTimer = window.setInterval(() => {
        if (Math.random() < 0.55) this.triggerWaterDrip();
      }, 1400);
    } else if (ambience === 'wind') {
      filter.type = 'bandpass';
      filter.frequency.value = 380;
      filter.Q.value = 2.4;
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 0.14;
      lfoGain.gain.value = 190;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start();
      this.ambienceNodes.push(lfo, lfoGain);
    } else if (ambience === 'forest_night') {
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      this.ambienceTimer = window.setInterval(() => {
        if (Math.random() < 0.6) this.triggerCricketChirp();
      }, 1700);
    } else {
      // crowd
      filter.type = 'bandpass';
      filter.frequency.value = 520;
      filter.Q.value = 0.9;
    }

    noiseSrc.connect(filter);
    filter.connect(fadeGain);
    fadeGain.connect(this.ambienceGain);
    noiseSrc.start();
    this.ambienceNodes.push(noiseSrc, filter, fadeGain);
  }

  private triggerFireCrackle() {
    if (!this.ctx || !this.ambienceGain) return;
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
    g.connect(this.ambienceGain);
    src.start(now);
  }

  private triggerWaterDrip() {
    if (!this.ctx || !this.ambienceGain) return;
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
    g.connect(this.ambienceGain);
    if (this.reverbNode) g.connect(this.reverbNode);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  private triggerCricketChirp() {
    if (!this.ctx || !this.ambienceGain) return;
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
      g.connect(this.ambienceGain);
      osc.start(t);
      osc.stop(t + 0.045);
    }
  }

  async playSfx(sfx: AudioSfx) {
    this.unlock();
    const realUrl = this.library.sfx[sfx];
    if (realUrl) {
      const el = await this.playRealAudio(realUrl, false, this.volume * 0.85);
      if (el) return;
    }

    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    switch (sfx) {
      case 'thunder': {
        // Scarica iniziale (crack) + rombo di tuono filtrato in riverbero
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
        crackGain.connect(this.masterGain);
        if (this.reverbNode) crackGain.connect(this.reverbNode);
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
        rg.connect(this.masterGain);
        if (this.reverbNode) rg.connect(this.reverbNode);
        rumble.start(now);
        break;
      }

      case 'sword_clash': {
        // Impatto metallico inarmonico + shimmer breve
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
        hg.connect(this.masterGain);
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
          g.connect(this.masterGain!);
          if (this.reverbNode) g.connect(this.reverbNode);
          osc.start(now);
          osc.stop(now + 0.5);
        });
        break;
      }

      case 'door_creak': {
        // Scricchiolio legno filtrato risonante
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
        g.connect(this.masterGain);
        if (this.reverbNode) g.connect(this.reverbNode);
        osc.start(now);
        osc.stop(now + 0.65);
        break;
      }

      case 'blind_drop': {
        // Sub-bass cinematografico + impatto profondo in riverbero
        const sub = ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(86, now);
        sub.frequency.exponentialRampToValueAtTime(29, now + 0.9);
        const sg = ctx.createGain();
        sg.gain.setValueAtTime(0.001, now);
        sg.gain.linearRampToValueAtTime(0.55, now + 0.025);
        sg.gain.exponentialRampToValueAtTime(0.001, now + 1.0);
        sub.connect(sg);
        sg.connect(this.masterGain);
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
        bg.connect(this.masterGain);
        if (this.reverbNode) bg.connect(this.reverbNode);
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
          g.gain.setValueAtTime(idx === 0 ? 0.42 : 0.28, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
          osc.connect(g);
          g.connect(this.masterGain!);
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
          if (this.reverbNode) g.connect(this.reverbNode);
          g.connect(this.masterGain!);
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
          g.connect(this.masterGain!);
          if (this.reverbNode) g.connect(this.reverbNode);
          osc.start(t);
          osc.stop(t + 0.48);
        });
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
        g.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + 0.26);
      }
    }
  }
}

export const soundEngine = new SoundEngine();
