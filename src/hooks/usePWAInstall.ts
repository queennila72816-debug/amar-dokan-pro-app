import { useCallback, useEffect, useState } from 'react';
import {
  PWAInstallSnapshot,
  getPWAInstallSnapshot,
  initPWAInstallCapture,
  promptNativeInstall,
  subscribePWAInstall,
} from '../utils/pwaInstallStore';

export function usePWAInstall() {
  const [snapshot, setSnapshot] = useState<PWAInstallSnapshot>(() => getPWAInstallSnapshot());

  useEffect(() => {
    initPWAInstallCapture();
    setSnapshot(getPWAInstallSnapshot());
    return subscribePWAInstall(() => {
      setSnapshot(getPWAInstallSnapshot());
    });
  }, []);

  const promptInstall = useCallback(async () => {
    const outcome = await promptNativeInstall();
    setSnapshot(getPWAInstallSnapshot());
    return outcome === 'accepted';
  }, []);

  return {
    canInstall: snapshot.canInstall,
    isIOSDevice: snapshot.isIOSDevice,
    isInstalled: snapshot.isInstalled,
    browserPlatform: snapshot.browserPlatform,
    promptInstall,
  };
}
