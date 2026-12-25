import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { loyaltyService } from '../../services/loyaltyService';
import { createDefaultLoyaltySettings } from '../../utils/loyaltyEngine';
import { LoyaltySettings } from '../../types/loyalty';
import { LoyaltySettingsPanel } from '../loyalty/LoyaltySettingsPanel';

export const LoyaltySettingsSection: React.FC = () => {
  const { activeBusinessId, currentUserRole, products } = useApp();
  const isOwnerOrAdmin = currentUserRole === 'owner' || currentUserRole === 'admin';
  const [settings, setSettings] = useState<LoyaltySettings>(() => createDefaultLoyaltySettings(activeBusinessId));
  const [storageMode, setStorageMode] = useState<'supabase' | 'local_pending_migration'>('supabase');

  useEffect(() => {
    if (!activeBusinessId) return;
    let mounted = true;
    void loyaltyService
      .loadBundle(activeBusinessId)
      .then((bundle) => {
        if (!mounted) return;
        setSettings(bundle.settings);
        setStorageMode(bundle.storageMode);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [activeBusinessId]);

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort(),
    [products]
  );

  const storageNotice =
    storageMode === 'local_pending_migration'
      ? 'Pending Supabase migration (supabase/migrations/20261225_customer_loyalty_program.sql). Settings are currently stored locally on this device.'
      : null;

  return (
    <LoyaltySettingsPanel
      settings={settings}
      categories={categories}
      canEdit={isOwnerOrAdmin}
      storageNotice={storageNotice}
      onSave={async (next) => {
        const res = await loyaltyService.saveSettings(activeBusinessId, next, isOwnerOrAdmin);
        setSettings(res.data);
        setStorageMode(res.storageMode);
      }}
    />
  );
};
