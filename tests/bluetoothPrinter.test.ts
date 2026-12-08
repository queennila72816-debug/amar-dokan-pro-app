import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildBarcodeReadabilityTestBytes,
  buildConnectionTestBytes,
  buildCpclLabelCommands,
  buildEscPosInvoiceCommandBytes,
  buildLabelCommandBytes,
  buildPaperWidthTestBytes,
  buildSampleTestInvoice,
  buildTsplLabelCommands,
  encodeMonochromeBitmapToEscPos,
  resolveThermalLabelDimensionsMm,
} from '../src/utils/thermalCommandBuilder';
import {
  bluetoothPrinterService,
  loadScopedPrinterPreferences,
  rememberPrinterInScope,
  sanitizePrinterDescriptor,
  saveScopedPrinterPreferences,
} from '../src/services/bluetoothPrinterService';
import { Branch, LabelConfig, Sale, ShopSettings } from '../src/types';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const map = new Map<string, string>();
  return {
    getItem: key => (map.has(key) ? map.get(key)! : null),
    setItem: (key, val) => {
      map.set(key, String(val));
    },
    removeItem: key => {
      map.delete(key);
    },
  };
}

const sampleSettings: ShopSettings = {
  shopName: 'PROTIVA Fashion Hub',
  tagline: 'Grow your Business with Protiva',
  address: 'House 12, Banani, Dhaka',
  mobile: '01711-000111',
  email: 'store@protiva.test',
  vatRegistrationNo: 'BIN-998877',
  currency: 'BDT (৳)',
  vatTaxRate: 5,
  invoiceFormat: 'thermal',
  businessType: 'clothing',
  language: 'en',
  uiMode: 'easy',
};

const sampleBranch: Branch = {
  id: 'branch-dhaka-1',
  name: 'Banani Flagship',
  location: 'Road 11, Banani',
  mobile: '01799-888777',
  isMain: false,
};

function decodeAscii(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

async function runTests() {
  // 1. ESC/POS 58mm & 80mm Invoice generation
  const sale: Sale = {
    ...buildSampleTestInvoice(sampleSettings, sampleBranch),
    invoiceNumber: 'INV-2026-404',
    customerName: 'Karim Traders',
    customerMobile: '01812-345678',
    subtotal: 2000,
    discount: 100,
    vatTaxRate: 5,
    vatTaxAmount: 95,
    total: 1995,
    paid: 1500,
    due: 495,
    status: 'partial',
    paymentMethod: 'bkash',
    payments: [{ method: 'bkash', amount: 1500 }],
    comboPackages: [
      {
        instanceId: 'combo-inst-1',
        offerId: 'combo-1',
        offerName: 'Eid Kurta Set',
        quantity: 1,
        regularUnitPrice: 1400,
        offerUnitPrice: 1200,
        lineTotal: 1200,
        discountTotal: 200,
        components: [
          {
            productId: 'p1',
            productName: 'Panjabi',
            variantDetails: 'White / L',
            sku: 'PNJ-W-L',
            qtyPerCombo: 1,
            totalQty: 1,
            regularUnitPrice: 900,
            allocatedUnitPrice: 800,
            allocatedTotal: 800,
          },
          {
            productId: 'p2',
            productName: 'Pajama',
            variantDetails: 'White / L',
            sku: 'PJM-W-L',
            qtyPerCombo: 1,
            totalQty: 1,
            regularUnitPrice: 500,
            allocatedUnitPrice: 400,
            allocatedTotal: 400,
          },
        ],
      },
    ],
  };

  const bytes58 = buildEscPosInvoiceCommandBytes(sale, sampleSettings, sampleBranch, {
    paperWidthMm: 58,
    characterEncoding: 'cp437',
    autoCut: true,
    copies: 1,
    includeInvoiceBarcode: true,
  });
  const text58 = decodeAscii(bytes58);
  assert.equal(bytes58[0], 0x1b);
  assert.equal(bytes58[1], 0x40); // ESC @ init
  assert.ok(text58.includes('PROTIVA Fashion Hub'), 'Store name included');
  assert.ok(text58.includes('Branch: Banani Flagship'), 'Branch name included');
  assert.ok(text58.includes('INV-2026-404'), 'Invoice number included');
  assert.ok(text58.includes('Karim Traders'), 'Customer name included');
  assert.ok(text58.includes('[Combo] Eid Kurta Set'), 'Combo package included');
  assert.ok(text58.includes('Premium Cotton Shirt (Blue / L)'), 'Variant details included');
  assert.ok(text58.includes('Tk 1,995'), 'CP437 currency normalized safely without garbled Taka glyph');
  assert.ok(text58.includes('Due Amount:'), 'Due amount shown');
  assert.ok(text58.includes('{BINV-2026-404'), 'Code128 barcode command included');
  // Auto-cut GS V 66 0 bytes present
  assert.equal(bytes58[bytes58.length - 4], 0x1d);
  assert.equal(bytes58[bytes58.length - 3], 0x56);
  assert.equal(bytes58[bytes58.length - 2], 0x42);

  const bytes80NoCut = buildEscPosInvoiceCommandBytes(sale, sampleSettings, sampleBranch, {
    paperWidthMm: 80,
    characterEncoding: 'utf8',
    autoCut: false,
    copies: 2,
  });
  const text80 = decodeAscii(bytes80NoCut);
  assert.ok(text80.includes('৳1,995'), 'UTF-8 preserves Taka symbol');
  assert.ok(text80.includes('='.repeat(48)), '80mm divider uses 48 columns');
  assert.equal(text80.split('INV-2026-404').length >= 3, true, '2 copies emitted');

  // 2. Monochrome GS v 0 raster encoder
  const pixels = new Uint8Array(16 * 4);
  pixels[0] = 1;
  pixels[15] = 1;
  const raster = encodeMonochromeBitmapToEscPos(pixels, 16, 4);
  // Find GS v 0 (0x1D 0x76 0x30)
  const gsvIdx = raster.findIndex((_, i) => raster[i] === 0x1d && raster[i + 1] === 0x76 && raster[i + 2] === 0x30);
  assert.ok(gsvIdx >= 0, 'GS v 0 header generated');
  assert.equal(raster[gsvIdx + 4], 2, '16px width = 2 bytes per row');
  assert.equal(raster[gsvIdx + 6], 4, '4 rows height');
  assert.equal(raster[gsvIdx + 8], 0x80, 'MSB pixel packed cleanly');
  assert.equal(raster[gsvIdx + 9], 0x01, 'LSB pixel packed cleanly');

  // 3. TSPL, CPCL, and ESC/POS Barcode Labels
  const labelDims = resolveThermalLabelDimensionsMm('custom', 60, 40);
  assert.deepEqual(labelDims, { widthMm: 60, heightMm: 40 });
  assert.deepEqual(resolveThermalLabelDimensionsMm('50x25'), { widthMm: 50, heightMm: 25 });

  const labelConfig: LabelConfig = {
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
  const labelItems = [
    {
      productId: 'prod-1',
      variantId: 'var-1',
      productName: 'Slim Fit Jeans',
      variantDetails: 'Indigo / 32',
      sku: 'JEAN-32',
      barcode: '8901234567893',
      price: 1250,
      copies: 3,
    },
  ];
  const tsplBytes = buildTsplLabelCommands(labelItems, labelConfig, sampleSettings, {
    protocol: 'tspl',
    paperWidthMm: 58,
    printDensity: 12,
    printSpeed: 5,
    characterEncoding: 'cp437',
    autoCut: false,
    calibration: { offsetXMm: 1.5, offsetYMm: -0.5, gapMm: 2.5 },
  });
  const tsplStr = decodeAscii(tsplBytes);
  assert.ok(tsplStr.includes('SIZE 40 mm,30 mm'));
  assert.ok(tsplStr.includes('GAP 2.5 mm,0 mm'));
  assert.ok(tsplStr.includes('DENSITY 12'));
  assert.ok(tsplStr.includes('BARCODE 24,')); // 12 + round(1.5*8) = 24 dots X calibration applied
  assert.ok(tsplStr.includes('"Slim Fit Jeans"'));
  assert.ok(tsplStr.includes('"Indigo / 32"'));
  assert.ok(tsplStr.includes('PRINT 3,1'));

  const qrTsplStr = decodeAscii(
    buildTsplLabelCommands(
      labelItems,
      { ...labelConfig, barcodeFormat: 'QR', showPrice: false },
      sampleSettings,
      {
        protocol: 'tspl',
        paperWidthMm: 58,
        printDensity: 8,
        printSpeed: 4,
        characterEncoding: 'cp437',
        autoCut: false,
        calibration: { offsetXMm: 0, offsetYMm: 0, gapMm: 2 },
      }
    )
  );
  assert.ok(qrTsplStr.includes('QRCODE '), 'QR label command emitted');
  assert.ok(!qrTsplStr.includes('1,250'), 'Price hidden when showPrice is false');

  const cpclStr = decodeAscii(
    buildCpclLabelCommands(labelItems, labelConfig, sampleSettings, {
      protocol: 'cpcl',
      paperWidthMm: 58,
      printDensity: 8,
      printSpeed: 4,
      characterEncoding: 'cp437',
      autoCut: false,
      calibration: { offsetXMm: 0, offsetYMm: 0, gapMm: 2 },
    })
  );
  assert.ok(cpclStr.startsWith('! 0 200 200 240 3'), 'CPCL header with 30mm dots (240) and 3 copies');
  assert.ok(cpclStr.includes('PRINT'), 'CPCL PRINT command emitted');

  const escLabelStr = decodeAscii(
    buildLabelCommandBytes(labelItems, labelConfig, sampleSettings, {
      protocol: 'escpos',
      paperWidthMm: 58,
      printDensity: 8,
      printSpeed: 4,
      characterEncoding: 'cp437',
      autoCut: false,
      calibration: { offsetXMm: 0, offsetYMm: 0, gapMm: 2 },
    })
  );
  assert.ok(escLabelStr.includes('Slim Fit Jeans'), 'ESC/POS fallback label includes product');

  // 4. Calibration Test Payloads
  assert.ok(
    decodeAscii(buildConnectionTestBytes('MTP-II', 'escpos', 58, 'cp437')).includes('MTP-II')
  );
  assert.ok(
    decodeAscii(buildPaperWidthTestBytes(80, 'cp437')).includes('80mm / 48 cols')
  );
  assert.ok(
    decodeAscii(
      buildBarcodeReadabilityTestBytes('escpos', 58, { offsetXMm: 0, offsetYMm: 0, gapMm: 2 }, 'cp437')
    ).includes('PROTIVA128')
  );

  // 5. Multi-User, Multi-Business, Multi-Branch Preference Isolation & Hygiene
  const memStorage = createMemoryStorage();
  const scopeA1 = { userId: 'user-1', businessId: 'biz-alpha', branchId: 'branch-1' };
  const scopeA2 = { userId: 'user-1', businessId: 'biz-alpha', branchId: 'branch-2' };
  const scopeB1 = { userId: 'user-1', businessId: 'biz-beta', branchId: 'branch-1' };
  const scopeUser2 = { userId: 'user-2', businessId: 'biz-alpha', branchId: 'branch-1' };

  rememberPrinterInScope(
    scopeA1,
    {
      id: 'bt-printer-1',
      name: 'Alpha Branch1 Printer',
      transport: 'web_bluetooth_ble',
      protocol: 'escpos',
      paperWidthMm: 80,
    },
    memStorage
  );
  saveScopedPrinterPreferences(
    scopeA1,
    { defaultInvoicePrinterId: 'bt-printer-1', paperWidthMm: 80 },
    memStorage
  );

  assert.equal(loadScopedPrinterPreferences(scopeA1, memStorage).defaultInvoicePrinterId, 'bt-printer-1');
  assert.equal(loadScopedPrinterPreferences(scopeA2, memStorage).savedPrinters.length, 0, 'Branch isolation enforced');
  assert.equal(loadScopedPrinterPreferences(scopeB1, memStorage).savedPrinters.length, 0, 'Business tenant isolation enforced');
  assert.equal(loadScopedPrinterPreferences(scopeUser2, memStorage).savedPrinters.length, 0, 'User isolation enforced');

  // Sensitive credential stripping check
  const dirtyDescriptor = sanitizePrinterDescriptor({
    id: 'dev-99',
    name: 'XP-58',
    transport: 'web_bluetooth_ble',
    protocol: 'escpos',
    paperWidthMm: 58,
    pin: '1234',
    authSecret: 'secret-token',
  } as unknown as Record<string, unknown>);
  assert.ok(dirtyDescriptor);
  assert.equal('pin' in dirtyDescriptor, false, 'PIN stripped from printer descriptor');
  assert.equal('authSecret' in dirtyDescriptor, false, 'Secrets stripped from printer descriptor');

  // 6. Honest hardware state — never fake connected
  const snap = bluetoothPrinterService.getSnapshot();
  assert.equal(snap.status, 'disconnected');
  assert.equal(snap.connectedPrinter, null);
  await assert.rejects(
    () =>
      bluetoothPrinterService.executePrintJob({
        kind: 'invoice',
        referenceId: 'inv-fail',
        bytes: new Uint8Array([0x1b, 0x40]),
      }),
    /No Bluetooth thermal printer is connected/
  );

  // 7. Existing print & scanner preservation check
  const invoiceModalSrc = fs.readFileSync(
    path.resolve('src/components/pos/InvoiceModal.tsx'),
    'utf8'
  );
  assert.ok(invoiceModalSrc.includes('Print Invoice') && invoiceModalSrc.includes('Bluetooth Print'));
  const studioSrc = fs.readFileSync(
    path.resolve('src/components/barcodes/BarcodeLabelStudio.tsx'),
    'utf8'
  );
  assert.ok(studioSrc.includes('Print Labels Now') && studioSrc.includes('Bluetooth Print'));
  const settingsSrc = fs.readFileSync(
    path.resolve('src/components/settings/SettingsView.tsx'),
    'utf8'
  );
  assert.ok(settingsSrc.includes("id: 'printers'") && settingsSrc.includes('BluetoothPrinterSettingsSection'));

  console.log('✅ All Mobile Bluetooth Thermal Printer tests passed!');
}

runTests().catch(err => {
  console.error('❌ Bluetooth printer test suite failed:', err);
  process.exit(1);
});
