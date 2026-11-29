export interface VoiceCaptureCallbacks {
  onSpeakingChange: (speaking: boolean) => void;
  onChunkReady: (blob: Blob) => void;
  onError: (msg: string) => void;
}

export class VoiceCaptureManager {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private rafId: number | null = null;
  private isSpeaking = false;
  private lastVoiceTs = 0;
  private mode: 'vad' | 'ptt' = 'vad';
  private active = false;
  private callbacks: VoiceCaptureCallbacks;

  constructor(callbacks: VoiceCaptureCallbacks) {
    this.callbacks = callbacks;
  }

  async start(mode: 'vad' | 'ptt'): Promise<boolean> {
    this.mode = mode;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.active = true;
      if (mode === 'vad') {
        this.startVadLoop();
      }
      return true;
    } catch (err) {
      this.callbacks.onError(
        err instanceof Error
          ? `Microfono non disponibile (${err.message}). Puoi usare chat o "Simula parlato".`
          : 'Microfono non disponibile.'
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

  private startVadLoop() {
    if (!this.stream) return;
    this.audioCtx = new AudioContext();
    const source = this.audioCtx.createMediaStreamSource(this.stream);
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 1024;
    source.connect(this.analyser);

    const data = new Uint8Array(this.analyser.fftSize);
    const loop = () => {
      if (!this.active || !this.analyser) return;
      this.analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / data.length);
      const now = Date.now();

      if (rms > 0.032) {
        this.lastVoiceTs = now;
        if (!this.isSpeaking) {
          this.isSpeaking = true;
          this.callbacks.onSpeakingChange(true);
          this.startRecorder();
        }
      } else if (this.isSpeaking && now - this.lastVoiceTs > 1100) {
        this.isSpeaking = false;
        this.callbacks.onSpeakingChange(false);
        this.stopRecorder(true);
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
    rec.onstop = () => {
      if (emit && this.chunks.length > 0) {
        const blob = new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' });
        if (blob.size > 1500) {
          this.callbacks.onChunkReady(blob);
        }
      }
      this.chunks = [];
    };
    rec.stop();
  }
}
