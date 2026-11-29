import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { LanguageProvider, getLang } from './i18n';
import './index.css';

document.documentElement.lang = getLang();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </React.StrictMode>
);
