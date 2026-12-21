import './utils/polyfills';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined') {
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

  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => undefined);
    });
  }
}

createRoot(document.getElementById('root')!).render(<App />);
