import type { Language, TtsPlayEvent } from '../types';

const SPEECH_TUNING: Record<string, { rate: number; pitch: number }> = {
  narrator: { rate: 0.94, pitch: 0.94 },
  npc_male_deep: { rate: 0.88, pitch: 0.78 },
  npc_female: { rate: 1.0, pitch: 1.16 },
  npc_raspy: { rate: 0.95, pitch: 0.85 },
  npc_neutral: { rate: 0.98, pitch: 1.0 },
};

class TtsPlayer {
  private currentAudio: HTMLAudioElement | null = null;

  stop() {
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  /** `language` is the CAMPAIGN language, used only by the browser speech fallback. */
  async play(event: TtsPlayEvent, volume = 0.7, muted = false, language: Language = 'it') {
    if (muted || !event.text.trim()) return;
    this.stop();

    if (event.mode === 'audio' && event.audioUrl) {
      try {
        const el = new Audio(event.audioUrl);
        el.volume = Math.max(0.15, Math.min(1, volume * 1.15));
        this.currentAudio = el;
        await el.play();
        return;
      } catch {
        // Fallback sul sintetizzatore vocale del browser
      }
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        const utter = new SpeechSynthesisUtterance(event.text);
        utter.lang = language === 'en' ? 'en-US' : 'it-IT';
        utter.volume = Math.max(0.15, Math.min(1, volume * 1.1));
        const tuning = SPEECH_TUNING[event.voiceId] ?? SPEECH_TUNING.npc_neutral;
        utter.rate = tuning.rate;
        utter.pitch = tuning.pitch;

        const voices = window.speechSynthesis.getVoices();
        const langVoice = voices.find((v) => v.lang.toLowerCase().startsWith(language === 'en' ? 'en' : 'it'));
        if (langVoice) utter.voice = langVoice;

        window.speechSynthesis.speak(utter);
      } catch {
        // Ignore browser speech errors
      }
    }
  }
}

export const ttsPlayer = new TtsPlayer();
