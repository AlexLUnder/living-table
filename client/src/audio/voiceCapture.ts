import { getLang, translate } from '../i18n';

export interface VoiceChunkMetrics {
  deviceId: string;
  startedAt: number;
  endedAt: number;
  rmsDb: number;
  peakDb: number;
}

export interface VoiceCaptureCallbacks {
  onSpeakingChange: (speaking: boolean) => void;
  onChunkReady: (blob: Blob, metrics: VoiceChunkMetrics) => void;
  onError: (msg: string) => void;
  onLevelChange?: (db: number) => void;
}

function getStableDeviceId(): string {
  try {
    const key = 'lt_mic_device_id';
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const generated = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    window.localStorage.setItem(key, generated);
    return generated;
  } catch {
    return `dev-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function amplitudeToDb(amp: number): number {
  return Math.round(20 * Math.log10(Math.max(amp, 1e-5)) * 10) / 10;
}

export class VoiceCaptureManager {
  private deviceId = getStableDeviceId();
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private rafId: number | null = null;
  private isSpeaking = false;
  private suppressed = false;
  private lastVoiceTs = 0;
  private segmentStartTs = 0;
  private segmentRmsSum = 0;
  private segmentSamples = 0;
  private segmentPeakAmp = 0;
  private mode: 'vad' | 'ptt' = 'vad';
  private active = false;
  private callbacks: VoiceCaptureCallbacks;

  constructor(callbacks: VoiceCaptureCallbacks) {
    this.callbacks = callbacks;
  }

  getDeviceId(): string {
    return this.deviceId;
  }

  setSuppressed(suppressed: boolean) {
    this.suppressed = suppressed;
  }

  async start(mode: 'vad' | 'ptt', options?: { inPersonMode?: boolean }): Promise<boolean> {
    this.mode = mode;
    const inPerson = Boolean(options?.inPersonMode);
    try {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: !inPerson,
          },
        });
      } catch {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      this.active = true;
      this.startMeterLoop();
      return true;
    } catch (err) {
      this.callbacks.onError(
        err instanceof Error
          ? translate(getLang(), 'bottomBar.micUnavailableWithReason', { reason: err.message })
          : translate(getLang(), 'bottomBar.micUnavailable')
      );
      return false;
    }
  }

  stop() {
    this.active = false;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.stopRecorder(false);
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
    if (this.isSpeaking) {
      this.isSpeaking = false;
      this.callbacks.onSpeakingChange(false);
    }
  }

  pttPress() {
    if (!this.active || !this.stream || this.mode !== 'ptt') return;
    this.resetSegmentStats();
    this.isSpeaking = true;
    this.callbacks.onSpeakingChange(true);
    this.startRecorder();
  }

  pttRelease() {
    if (this.mode !== 'ptt' || !this.isSpeaking) return;
    this.isSpeaking = false;
    this.callbacks.onSpeakingChange(false);
    this.stopRecorder(true);
  }

  private resetSegmentStats() {
    this.segmentStartTs = Date.now();
    this.segmentRmsSum = 0;
    this.segmentSamples = 0;
    this.segmentPeakAmp = 0;
  }

  private startMeterLoop() {
    if (!this.stream) return;
    this.audioCtx = new AudioContext();
    const source = this.audioCtx.createMediaStreamSource(this.stream);
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 1024;
    source.connect(this.analyser);

    const data = new Uint8Array(this.analyser.fftSize);
    let lastLevelEmit = 0;

    const loop = () => {
      if (!this.active || !this.analyser) return;
      this.analyser.getByteTimeDomainData(data);
      let sum = 0;
      let peak = 0;
      for (let i = 0; i < data.length; i++) {
        const v = Math.abs((data[i] - 128) / 128);
        sum += v * v;
        if (v > peak) peak = v;
      }
      const rms = Math.sqrt(sum / data.length);
      const now = Date.now();

      if (this.callbacks.onLevelChange && now - lastLevelEmit > 120) {
        lastLevelEmit = now;
        this.callbacks.onLevelChange(amplitudeToDb(rms));
      }

      if (this.isSpeaking) {
        this.segmentRmsSum += rms;
        this.segmentSamples += 1;
        if (peak > this.segmentPeakAmp) this.segmentPeakAmp = peak;
      }

      if (this.mode === 'vad') {
        if (!this.suppressed && rms > 0.032) {
          this.lastVoiceTs = now;
          if (!this.isSpeaking) {
            this.resetSegmentStats();
            this.segmentRmsSum = rms;
            this.segmentSamples = 1;
            this.segmentPeakAmp = peak;
            this.isSpeaking = true;
            this.callbacks.onSpeakingChange(true);
            this.startRecorder();
          }
        } else if (this.isSpeaking && now - this.lastVoiceTs > 1100) {
          this.isSpeaking = false;
          this.callbacks.onSpeakingChange(false);
          this.stopRecorder(true);
        }
      }

      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  private startRecorder() {
    if (!this.stream || (this.recorder && this.recorder.state === 'recording')) return;
    this.chunks = [];
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : 'audio/webm';
    this.recorder = new MediaRecorder(this.stream, { mimeType });
    this.recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) this.chunks.push(ev.data);
    };
    this.recorder.start(250);
  }

  private stopRecorder(emit: boolean) {
    const rec = this.recorder;
    if (!rec || rec.state === 'inactive') return;
    const endedAt = Date.now();
    const startedAt = this.segmentStartTs || endedAt - 500;
    const avgRms = this.segmentSamples > 0 ? this.segmentRmsSum / this.segmentSamples : 0.02;
    const peakAmp = Math.max(this.segmentPeakAmp, avgRms);
    const metrics: VoiceChunkMetrics = {
      deviceId: this.deviceId,
      startedAt,
      endedAt,
      rmsDb: amplitudeToDb(avgRms),
      peakDb: amplitudeToDb(peakAmp),
    };

    rec.onstop = () => {
      if (emit && this.chunks.length > 0) {
        const blob = new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' });
        if (blob.size > 1500) {
          this.callbacks.onChunkReady(blob, metrics);
        }
      }
      this.chunks = [];
    };
    rec.stop();
  }
}
