import './utils/polyfills';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initPWAInstallCapture, registerPWAServiceWorker } from './utils/pwaInstallStore';

if (typeof window !== 'undefined') {
  initPWAInstallCapture();

  const dispatchQuotaExceeded = () => {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  };

  (window as Window & { gm_authFailure?: () => void }).gm_authFailure = () => {
    dispatchQuotaExceeded();
  };

  const origConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    const joined = args.map(a => (typeof a === 'string' ? a : String((a as Error)?.message || ''))).join(' ');
    if (
      joined.includes('OverQuotaMapError') ||
      joined.includes('QuotaExceededError') ||
      joined.includes('BillingNotEnabledMapError')
    ) {
      dispatchQuotaExceeded();
    }
    origConsoleError(...args);
  };

  registerPWAServiceWorker();
}

createRoot(document.getElementById('root')!).render(<App />);
