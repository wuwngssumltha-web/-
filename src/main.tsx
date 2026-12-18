import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Tier 1 Google Maps Platform quota & auth failure tap
const notifyQuotaExceeded = () => {
  queueMicrotask(() => {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  });
};

(window as unknown as { gm_authFailure?: () => void }).gm_authFailure = notifyQuotaExceeded;

const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  origConsoleError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    notifyQuotaExceeded();
  }
};

// Capture early PWA install prompt before React mounts
declare global {
  interface Window {
    __psgmDeferredPrompt?: Event | null;
  }
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__psgmDeferredPrompt = e;
});

registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(<App />);
