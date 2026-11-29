import React, { useState } from 'react';
import { Dices, Mic, MicOff, Send, Volume2, VolumeX } from 'lucide-react';

import type { Role } from '../types';

interface BottomBarProps {
  role: Role;
  micActive: boolean;
  micMode: 'vad' | 'ptt';
  isSpeaking: boolean;
  sttStatus: string | null;
  volume: number;
  muted: boolean;
  onToggleMic: () => void;
  onChangeMicMode: (m: 'vad' | 'ptt') => void;
  onPttDown: () => void;
  onPttUp: () => void;
  onSendChat: (text: string, source?: 'chat' | 'voice') => void;
  onVolumeChange: (v: number) => void;
  onToggleMute: () => void;
}

export const BottomBar: React.FC<BottomBarProps> = ({
  role,
  micActive,
  micMode,
  isSpeaking,
  sttStatus,
  volume,
  muted,
  onToggleMic,
  onChangeMicMode,
  onPttDown,
  onPttUp,
  onSendChat,
  onVolumeChange,
  onToggleMute,
}) => {
  const [input, setInput] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    onSendChat(input.trim(), 'chat');
    setInput('');
  };

  return (
    <footer className="border-t border-slate-800 bg-slate-900/95 px-4 py-2.5 flex flex-wrap items-center gap-3">
      {/* Voice Controls */}
      <div className="flex items-center gap-1.5">
        <button
          onClick={onToggleMic}
          className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer ${
            micActive
              ? isSpeaking
                ? 'border-amber-400 bg-amber-500/20 text-amber-200 speaking-ring'
                : 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
              : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600'
          }`}
          title="Attiva/Disattiva microfono per trascrizione STT"
        >
          {micActive ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
          {micActive ? (isSpeaking ? 'Parli...' : 'Mic ON') : 'Mic OFF'}
        </button>

        <select
          value={micMode}
          onChange={(e) => onChangeMicMode(e.target.value as 'vad' | 'ptt')}
          className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-2 text-[11px] text-slate-300 focus:outline-none"
        >
          <option value="vad">VAD Auto</option>
          <option value="ptt">Push-to-Talk</option>
        </select>

        {micActive && micMode === 'ptt' && (
          <button
            onMouseDown={onPttDown}
            onMouseUp={onPttUp}
            onMouseLeave={onPttUp}
            className="rounded-lg bg-amber-500/25 border border-amber-400/50 px-2.5 py-2 text-[11px] font-bold text-amber-200 active:bg-amber-500 active:text-slate-950 cursor-pointer"
          >
            Tieni premuto
          </button>
        )}

        {sttStatus && <span className="text-[11px] text-slate-400 max-w-[160px] truncate">{sttStatus}</span>}
      </div>

      {/* Chat & Dice */}
      <form onSubmit={handleSubmit} className="flex-1 min-w-[240px] flex items-center gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            role === 'dm'
              ? 'Azione, /r 1d20+5, /w Nome segreto, o /gm 1d20 (DM)...'
              : 'Azione, /r 1d20+5 o /w Nome sussurro...'
          }
          className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => onSendChat('/r 1d20', 'chat')}
          className="inline-flex items-center gap-1 rounded-xl border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-2 text-xs font-semibold text-amber-300 cursor-pointer"
          title="Tiro rapido 1d20"
        >
          <Dices className="h-4 w-4" /> d20
        </button>
        <button
          type="button"
          onClick={() => onSendChat('/r 1d20 adv', 'chat')}
          className="hidden sm:inline-flex rounded-xl border border-slate-700 bg-slate-950 hover:border-slate-600 px-2.5 py-2 text-xs text-slate-300 cursor-pointer"
        >
          Adv
        </button>
        <button
          type="submit"
          className="inline-flex items-center gap-1 rounded-xl bg-sky-600 hover:bg-sky-500 px-3 py-2 text-xs font-semibold text-white cursor-pointer"
        >
          <Send className="h-3.5 w-3.5" /> Invia
        </button>
      </form>

      {/* Local Mixer Volume */}
      <div className="flex items-center gap-2">
        <button
          onClick={onToggleMute}
          className="rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-300 hover:text-amber-300 cursor-pointer"
          title={muted ? 'Riattiva audio' : 'Muta audio locale'}
        >
          {muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4" />}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          onChange={(e) => onVolumeChange(Number(e.target.value))}
          className="w-20 accent-amber-400 cursor-pointer"
        />
      </div>
    </footer>
  );
};
