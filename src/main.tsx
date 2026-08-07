import { createRoot } from 'react-dom/client';
import React from 'react';
import App from './App.tsx';
import './index.css';
import './i18n';
import { initClientObservability } from './lib/observability';
import { isWebPushConfigured, registerWebPushServiceWorker } from './lib/pushNotifications';

initClientObservability();

if (isWebPushConfigured()) {
  registerWebPushServiceWorker().catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
