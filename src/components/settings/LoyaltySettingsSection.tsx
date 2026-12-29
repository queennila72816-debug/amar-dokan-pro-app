import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { loyaltyService } from '../../services/loyaltyService';
import { createDefaultLoyaltySettings } from '../../utils/loyaltyEngine';
import { LoyaltySettings, LoyaltyStorageMode } from '../../types/loyalty';
import { LoyaltySettingsPanel } from '../loyalty/LoyaltySettingsPanel';

export const LoyaltySettingsSection: React.FC = () => {
  const { activeBusinessId, currentUserRole, products } = useApp();
  const isOwnerOrAdmin = currentUserRole === 'owner' || currentUserRole === 'admin';
  const [settings, setSettings] = useState<LoyaltySettings>(() => createDefaultLoyaltySettings(activeBusinessId));
  const [storageMode, setStorageMode] = useState<LoyaltyStorageMode>('supabase');
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeBusinessId) return;
    let mounted = true;
    setLoadError(null);
    void loyaltyService
      .loadBundle(activeBusinessId)
      .then((bundle) => {
        if (!mounted) return;
        setSettings(bundle.settings);
        setStorageMode(bundle.storageMode);
      })
      .catch((err: any) => {
        if (!mounted) return;
        setLoadError(err?.message || 'Unable to load loyalty settings from cloud.');
      });
    return () => {
      mounted = false;
    };
  }, [activeBusinessId]);

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort(),
    [products]
  );

  const storageNotice = loadError
    ? loadError
    : storageMode === 'cloud_migration_required'
      ? 'Cloud database setup required: apply migrations 20261225_customer_loyalty_program.sql, 20261226_corrective_customer_loyalty_program.sql, and 20261229_customer_loyalty_production_hardening.sql in order. Saving to cloud is paused until applied so no data is saved only on this device.'
      : storageMode === 'local_offline'
        ? 'Cloud database is not configured. Settings are stored locally on this device.'
        : null;

  return (
    <LoyaltySettingsPanel
      settings={settings}
      categories={categories}
      canEdit={isOwnerOrAdmin && storageMode !== 'cloud_migration_required'}
      storageNotice={storageNotice}
      onSave={async (next) => {
        const res = await loyaltyService.saveSettings(activeBusinessId, next, isOwnerOrAdmin);
        setSettings(res.data);
        setStorageMode(res.storageMode);
        setLoadError(null);
      }}
    />
  );
};
