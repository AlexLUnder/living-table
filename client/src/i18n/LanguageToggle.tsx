import React from 'react';
import { LANGS, useI18n } from './index';

/** Compact IT / EN switch for the UI language (chip style). */
export const LanguageToggle: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { lang, setLang, t } = useI18n();
  return (
    <div
      role="group"
      aria-label={t('common.uiLanguage')}
      title={t('common.uiLanguage')}
      className={`inline-flex items-center rounded-lg border border-slate-800 bg-slate-950/70 p-0.5 ${className}`}
    >
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          title={l === 'it' ? t('common.langIt') : t('common.langEn')}
          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase cursor-pointer transition pointer-coarse:min-h-10 pointer-coarse:min-w-11 pointer-coarse:text-xs ${
            lang === l ? 'bg-amber-500/20 text-amber-200' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          {l}
        </button>
      ))}
    </div>
  );
};
