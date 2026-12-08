import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  BluetoothEnvironmentCapabilities,
  BluetoothPrinterScope,
  BluetoothServiceSnapshot,
  bluetoothPrinterService,
  detectBluetoothEnvironment,
  loadScopedPrinterPreferences,
  saveScopedPrinterPreferences,
} from '../services/bluetoothPrinterService';
import {
  BluetoothCharacterEncoding,
  BluetoothPaperWidthMm,
  BluetoothPrintJobRecord,
  BluetoothPrinterDevice,
  BluetoothPrinterProtocol,
  Branch,
  BranchBluetoothPrinterPreferences,
  InstallmentAgreement,
  LabelConfig,
  Sale,
} from '../types';
import {
  ThermalLabelPrintItem,
  buildBarcodeReadabilityTestBytes,
  buildConnectionTestBytes,
  buildEscPosInvoiceCommandBytes,
  buildLabelCommandBytes,
  buildPaperWidthTestBytes,
  buildSampleTestInvoice,
} from '../utils/thermalCommandBuilder';
import {
  rasterizeInvoiceToEscPos,
  rasterizeLabelsToEscPos,
  rasterizeLogoToEscPos,
} from '../utils/thermalCanvasRaster';
import { getShopLogo } from '../utils/printEngine';

export function useBluetoothPrinter() {
  const { user, activeBusinessId, activeBranchId, branches, settings } = useApp();

  const scope: BluetoothPrinterScope = useMemo(
    () => ({
      userId: user?.id || 'local-user',
      businessId: activeBusinessId || 'default-biz',
      branchId: activeBranchId || branches[0]?.id || 'default-branch',
    }),
    [user?.id, activeBusinessId, activeBranchId, branches]
  );

  const activeBranch: Branch | undefined = useMemo(
    () => branches.find(b => b.id === activeBranchId) || branches[0],
    [branches, activeBranchId]
  );

  const [snapshot, setSnapshot] = useState<BluetoothServiceSnapshot>(() =>
    bluetoothPrinterService.getSnapshot()
  );
  const [preferences, setPreferences] = useState<BranchBluetoothPrinterPreferences>(() =>
    loadScopedPrinterPreferences(scope)
  );
  const [environment, setEnvironment] = useState<BluetoothEnvironmentCapabilities | null>(null);
  const [isRefreshingEnv, setIsRefreshingEnv] = useState(false);

  // Sync subscription to hardware singleton
  useEffect(() => {
    return bluetoothPrinterService.subscribe(setSnapshot);
  }, []);

  // Reload isolated preferences immediately when user, business, or branch switches
  useEffect(() => {
    setPreferences(loadScopedPrinterPreferences(scope));
  }, [scope]);

  const refreshEnvironment = useCallback(async () => {
    setIsRefreshingEnv(true);
    try {
      const caps = await detectBluetoothEnvironment();
      setEnvironment(caps);
      return caps;
    } finally {
      setIsRefreshingEnv(false);
    }
  }, []);

  useEffect(() => {
    void refreshEnvironment();
  }, [refreshEnvironment]);

  const updatePreferences = useCallback(
    (partial: Partial<BranchBluetoothPrinterPreferences>) => {
      const updated = saveScopedPrinterPreferences(scope, partial);
      setPreferences(updated);
      return updated;
    },
    [scope]
  );

  const scanAndConnect = useCallback(async (): Promise<BluetoothPrinterDevice> => {
    const dev = await bluetoothPrinterService.scanAndConnectPrinter(scope);
    setPreferences(loadScopedPrinterPreferences(scope));
    return dev;
  }, [scope]);

  const connectPrinter = useCallback(
    async (printer: BluetoothPrinterDevice): Promise<BluetoothPrinterDevice> => {
      const dev = await bluetoothPrinterService.connectByDescriptor(printer, scope);
      setPreferences(loadScopedPrinterPreferences(scope));
      return dev;
    },
    [scope]
  );

  const reconnectSaved = useCallback(
    async (preferredPrinterId?: string | null): Promise<BluetoothPrinterDevice> => {
      const dev = await bluetoothPrinterService.reconnectSavedPrinter(scope, preferredPrinterId);
      setPreferences(loadScopedPrinterPreferences(scope));
      return dev;
    },
    [scope]
  );

  const disconnectPrinter = useCallback(async () => {
    await bluetoothPrinterService.disconnect();
  }, []);

  const removeSavedPrinter = useCallback(
    (printerId: string) => {
      const filtered = preferences.savedPrinters.filter(p => p.id !== printerId);
      updatePreferences({
        savedPrinters: filtered,
        defaultInvoicePrinterId:
          preferences.defaultInvoicePrinterId === printerId ? null : preferences.defaultInvoicePrinterId,
        defaultLabelPrinterId:
          preferences.defaultLabelPrinterId === printerId ? null : preferences.defaultLabelPrinterId,
      });
    },
    [preferences, updatePreferences]
  );

  const printSaleInvoiceBluetooth = useCallback(
    async (
      sale: Sale,
      overrides?: {
        paperWidthMm?: BluetoothPaperWidthMm;
        characterEncoding?: BluetoothCharacterEncoding;
        copies?: number;
        includeLogo?: boolean;
        includeInvoiceBarcode?: boolean;
        installmentAgreement?: InstallmentAgreement | null;
        confirmDuplicateRetry?: boolean;
      }
    ): Promise<BluetoothPrintJobRecord> => {
      const paperWidthMm = overrides?.paperWidthMm ?? preferences.paperWidthMm;
      const encoding = overrides?.characterEncoding ?? preferences.characterEncoding;
      const copies = Math.max(1, Math.min(10, overrides?.copies ?? preferences.printCopies));
      const includeLogo = overrides?.includeLogo ?? preferences.includeBusinessLogoOnInvoice;
      const logoSrc = includeLogo ? getShopLogo(settings, activeBusinessId) : undefined;

      let bytes: Uint8Array;
      if (encoding === 'raster') {
        bytes = await rasterizeInvoiceToEscPos(sale, settings, activeBranch, {
          paperWidthMm,
          autoCut: preferences.autoCut,
          copies,
          includeLogo,
          logoSrc,
          includeInvoiceBarcode: overrides?.includeInvoiceBarcode ?? true,
          installmentAgreement: overrides?.installmentAgreement ?? null,
        });
      } else {
        const logoEscPosBytes =
          includeLogo && logoSrc ? await rasterizeLogoToEscPos(logoSrc, paperWidthMm) : null;
        bytes = buildEscPosInvoiceCommandBytes(sale, settings, activeBranch, {
          paperWidthMm,
          characterEncoding: encoding,
          autoCut: preferences.autoCut,
          copies,
          includeLogo,
          includeInvoiceBarcode: overrides?.includeInvoiceBarcode ?? true,
          logoEscPosBytes,
          installmentAgreement: overrides?.installmentAgreement ?? null,
        });
      }

      return bluetoothPrinterService.executePrintJob({
        kind: 'invoice',
        referenceId: `invoice:${sale.id}:${sale.invoiceNumber}`,
        bytes,
        confirmDuplicateRetry: overrides?.confirmDuplicateRetry,
      });
    },
    [preferences, settings, activeBranch, activeBusinessId]
  );

  const printBarcodeLabelsBluetooth = useCallback(
    async (
      items: ThermalLabelPrintItem[],
      labelConfig: LabelConfig,
      overrides?: {
        protocol?: BluetoothPrinterProtocol;
        paperWidthMm?: BluetoothPaperWidthMm;
        useRasterForEscPos?: boolean;
      }
    ): Promise<BluetoothPrintJobRecord> => {
      const protocol =
        overrides?.protocol && overrides.protocol !== 'auto'
          ? overrides.protocol
          : preferences.labelProtocol === 'auto'
          ? snapshot.connectedPrinter?.protocol === 'cpcl'
            ? 'cpcl'
            : snapshot.connectedPrinter?.protocol === 'escpos'
            ? 'escpos'
            : 'tspl'
          : preferences.labelProtocol;

      const paperWidthMm = overrides?.paperWidthMm ?? preferences.paperWidthMm;
      let bytes: Uint8Array;

      if (
        protocol === 'escpos' &&
        (overrides?.useRasterForEscPos ?? preferences.characterEncoding === 'raster')
      ) {
        bytes = await rasterizeLabelsToEscPos(items, labelConfig, settings, {
          paperWidthMm,
          autoCut: preferences.autoCut,
          calibration: preferences.calibration,
        });
      } else {
        bytes = buildLabelCommandBytes(items, labelConfig, settings, {
          protocol,
          paperWidthMm,
          printDensity: preferences.printDensity,
          printSpeed: preferences.printSpeed,
          characterEncoding: preferences.characterEncoding,
          autoCut: preferences.autoCut,
          calibration: preferences.calibration,
        });
      }

      const ref = items.map(i => i.sku || i.barcode).slice(0, 3).join(',');
      return bluetoothPrinterService.executePrintJob({
        kind: 'label',
        referenceId: `label:${ref || 'batch'}`,
        bytes,
      });
    },
    [preferences, snapshot.connectedPrinter, settings]
  );

  // ==================== CALIBRATION & TEST PRINTS ====================

  const runConnectionTest = useCallback(async () => {
    const devName = snapshot.connectedPrinter?.name || 'Bluetooth Printer';
    const proto =
      preferences.protocol === 'auto'
        ? snapshot.connectedPrinter?.protocol || 'escpos'
        : preferences.protocol;
    const bytes = buildConnectionTestBytes(
      devName,
      proto,
      preferences.paperWidthMm,
      preferences.characterEncoding
    );
    return bluetoothPrinterService.executePrintJob({
      kind: 'calibration',
      referenceId: 'cal:connection',
      bytes,
    });
  }, [snapshot.connectedPrinter, preferences]);

  const runPaperWidthTest = useCallback(async () => {
    const bytes = buildPaperWidthTestBytes(preferences.paperWidthMm, preferences.characterEncoding);
    return bluetoothPrinterService.executePrintJob({
      kind: 'calibration',
      referenceId: `cal:width:${preferences.paperWidthMm}`,
      bytes,
    });
  }, [preferences.paperWidthMm, preferences.characterEncoding]);

  const runBarcodeReadabilityTest = useCallback(async () => {
    const proto = preferences.labelProtocol === 'auto' ? 'tspl' : preferences.labelProtocol;
    const bytes = buildBarcodeReadabilityTestBytes(
      proto,
      preferences.paperWidthMm,
      preferences.calibration,
      preferences.characterEncoding
    );
    return bluetoothPrinterService.executePrintJob({
      kind: 'calibration',
      referenceId: 'cal:barcode-readability',
      bytes,
    });
  }, [preferences]);

  const runTestInvoice = useCallback(async () => {
    const sample = buildSampleTestInvoice(settings, activeBranch);
    return printSaleInvoiceBluetooth(sample, { confirmDuplicateRetry: true });
  }, [settings, activeBranch, printSaleInvoiceBluetooth]);

  const runTestLabel = useCallback(async () => {
    const sampleItem: ThermalLabelPrintItem = {
      productId: 'sample-test',
      productName: 'PROTIVA Sample Tag',
      variantDetails: 'Navy / M',
      sku: 'PTV-001',
      barcode: '8901234567893',
      price: 550,
      copies: 1,
    };
    const cfg: LabelConfig = {
      template: '40x30',
      showShopName: true,
      showShopLogo: false,
      showProductName: true,
      showVariantDetails: true,
      showPrice: true,
      showSku: true,
      showBarcodeNumber: true,
      barcodeFormat: 'CODE128',
      copiesPerItem: 1,
    };
    return printBarcodeLabelsBluetooth([sampleItem], cfg);
  }, [printBarcodeLabelsBluetooth]);

  return {
    scope,
    snapshot,
    preferences,
    environment,
    isRefreshingEnv,
    refreshEnvironment,
    updatePreferences,
    scanAndConnect,
    connectPrinter,
    reconnectSaved,
    disconnectPrinter,
    removeSavedPrinter,
    printSaleInvoiceBluetooth,
    printBarcodeLabelsBluetooth,
    runConnectionTest,
    runPaperWidthTest,
    runBarcodeReadabilityTest,
    runTestInvoice,
    runTestLabel,
  };
}
