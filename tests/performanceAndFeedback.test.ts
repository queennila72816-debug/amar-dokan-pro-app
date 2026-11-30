import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { Product } from '../src/types';
import {
  BARCODE_ROW_HEIGHT_PX,
  buildStudioPrintItems,
  computeVirtualWindow,
  filterStudioPrintItems,
} from '../src/utils/barcodeStudioUtils';
import {
  clearBarcodeCache,
  generateBarcodeSvgMarkup,
  generateQrSvgMarkup,
} from '../src/utils/barcodeGenerator';
import { FeedbackStore } from '../src/utils/feedbackStore';
import {
  ALL_PROTIVA_2D_MODULE_IDS,
  Module2DIcon,
  PROTIVA_2D_ICON_META,
  ProtivaIconModuleId,
  normalizeProtivaIconId,
} from '../src/components/icons/Protiva2DIcons';

function makeProduct(index: number): Product {
  const category = index % 3 === 0 ? 'Shirts' : index % 3 === 1 ? 'Denim' : 'Accessories';
  return {
    id: `prod_${index}`,
    code: `SKU-${1000 + index}`,
    barcode: `8940000${String(index).padStart(5, '0')}`,
    name: `Sample Retail Item ${index}`,
    category,
    purchasePrice: 450,
    salePrice: 790,
    currentStock: 12,
    minStockAlert: 2,
    unit: 'pcs',
    isActive: true,
    hasVariants: index % 2 === 0,
    variants:
      index % 2 === 0
        ? [
            {
              id: `var_${index}_a`,
              sku: `SKU-${1000 + index}-M`,
              barcode: `8941000${String(index).padStart(5, '0')}`,
              size: 'M',
              color: 'Navy',
              stock: 6,
              status: 'active',
            },
            {
              id: `var_${index}_b`,
              sku: `SKU-${1000 + index}-L`,
              barcode: `8942000${String(index).padStart(5, '0')}`,
              size: 'L',
              color: 'Black',
              stock: 6,
              status: 'active',
            },
          ]
        : [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

async function runTests() {
  // 1. Barcode Label Studio flattening, O(N) search, and virtual window math
  {
    const sampleProducts: Product[] = [];
    for (let i = 0; i < 2500; i++) {
      sampleProducts.push(makeProduct(i));
    }

    const t0 = performance.now();
    const flattened = buildStudioPrintItems(sampleProducts);
    const filtered = filterStudioPrintItems(flattened, 'SKU-2200', 'Shirts');
    const elapsedMs = performance.now() - t0;

    assert.equal(flattened.length, 3750, '2500 products (half with 2 variants) should flatten to 3750 items');
    assert.ok(filtered.length >= 1, 'Filter should find matching Shirts SKU');
    assert.ok(elapsedMs < 250, `2500-item build+filter must stay fast (<250ms), took ${elapsedMs.toFixed(1)}ms`);

    const emptyBounds = computeVirtualWindow(0, 0);
    assert.deepEqual(emptyBounds, {
      startIndex: 0,
      endIndex: 0,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      visibleCount: 0,
    });

    const midBounds = computeVirtualWindow(flattened.length, 50 * BARCODE_ROW_HEIGHT_PX, 560, BARCODE_ROW_HEIGHT_PX, 6);
    assert.equal(midBounds.startIndex, 44);
    assert.ok(midBounds.endIndex <= flattened.length);
    assert.equal(midBounds.topSpacerPx, 44 * BARCODE_ROW_HEIGHT_PX);
    assert.equal(midBounds.bottomSpacerPx, (flattened.length - midBounds.endIndex) * BARCODE_ROW_HEIGHT_PX);
    assert.equal(midBounds.visibleCount, midBounds.endIndex - midBounds.startIndex);
  }

  // 2. Barcode & QR SVG caching + reset
  {
    clearBarcodeCache();
    const svg1 = generateBarcodeSvgMarkup('PTV-884210', { width: 220, height: 44, showText: true });
    const svg2 = generateBarcodeSvgMarkup('PTV-884210', { width: 220, height: 44, showText: true });
    assert.equal(svg1, svg2);
    assert.ok(svg1.includes('<svg') && svg1.includes('<path'));

    const qr1 = generateQrSvgMarkup('PROTIVA:P:prod_1', { size: 120, showText: true });
    assert.ok(qr1.includes('<svg') && qr1.includes('PROTIVA:P:prod_1'));
    clearBarcodeCache();
    const svg3 = generateBarcodeSvgMarkup('PTV-884210', { width: 220, height: 44, showText: true });
    assert.equal(svg1, svg3);
  }

  // 3. Global Action Feedback Store lifecycle, retry, offline/permission guards & duplicate lock
  {
    const store = new FeedbackStore();

    // Test `fn` alias
    const resFn = await store.runAction({
      actionKey: 'test_save_fn',
      loadingTitle: 'Saving...',
      successTitle: 'Saved!',
      fn: async () => ({ id: 42 }),
    });
    assert.equal(resFn.ok, true);
    assert.deepEqual(resFn.data, { id: 42 });
    const itemsAfterFn = store.getItems();
    assert.equal(itemsAfterFn.length, 1);
    assert.equal(itemsAfterFn[0].tone, 'success');
    assert.equal(itemsAfterFn[0].durationMs, 3500);

    // Test `action` alias
    const resAction = await store.runAction({
      actionKey: 'test_save_action',
      loadingTitle: 'Updating...',
      successTitle: (d) => `Updated #${d}`,
      action: async () => 99,
    });
    assert.equal(resAction.ok, true);
    assert.equal(store.getItems().at(-1)?.title, 'Updated #99');

    // Test failure attaches retry handler and NEVER produces fake success
    let retried = false;
    const resFail = await store.runAction({
      actionKey: 'test_fail',
      loadingTitle: 'Syncing...',
      errorTitle: 'Sync Error',
      onRetry: () => {
        retried = true;
      },
      fn: async () => {
        throw new Error('Network timeout');
      },
    });
    assert.equal(resFail.ok, false);
    assert.equal(resFail.error, 'Network timeout');
    const errItem = store.getItems().find((i) => i.id === 'action_test_fail');
    assert.ok(errItem, 'Error feedback entry should exist');
    assert.equal(errItem?.tone, 'error');
    assert.equal(errItem?.durationMs, 0, 'Retryable error stays sticky until dismissed or retried');
    assert.equal(typeof errItem?.onRetry, 'function');
    await errItem?.onRetry?.();
    assert.equal(retried, true);

    // Test permission block
    let ranForbidden = false;
    const resPerm = await store.runAction({
      actionKey: 'test_perm',
      loadingTitle: 'Deleting...',
      permissionAllowed: false,
      permissionMessage: 'Restricted action.',
      action: async () => {
        ranForbidden = true;
      },
    });
    assert.equal(resPerm.ok, false);
    assert.equal(ranForbidden, false);
    assert.equal(store.getItems().at(-1)?.tone, 'warning');

    // Test offline block
    let ranOffline = false;
    const resOffline = await store.runAction({
      actionKey: 'test_offline',
      loadingTitle: 'Uploading...',
      requiresOnline: true,
      isOnline: false,
      action: async () => {
        ranOffline = true;
      },
    });
    assert.equal(resOffline.ok, false);
    assert.equal(ranOffline, false);
    assert.equal(store.getItems().at(-1)?.title, 'Offline');

    // Test duplicate in-flight lock
    let resolveInFlight!: () => void;
    const p1 = store.runAction({
      actionKey: 'test_dup',
      loadingTitle: 'Working...',
      action: () =>
        new Promise<string>((resolve) => {
          resolveInFlight = () => resolve('done');
        }),
    });
    const p2 = await store.runAction({
      actionKey: 'test_dup',
      loadingTitle: 'Working...',
      action: async () => 'second',
    });
    assert.equal(p2.ok, false);
    assert.equal(p2.skippedDuplicate, true);
    resolveInFlight();
    const done1 = await p1;
    assert.equal(done1.ok, true);

    store.clearAll();
  }

  // 4. Colorful 2D Icon System coverage across all 21 required modules + SSR collision check
  {
    const required21Modules: ProtivaIconModuleId[] = [
      'dashboard',
      'products',
      'pos',
      'barcodes',
      'customers',
      'purchases',
      'inventory',
      'reports',
      'employees',
      'settings',
      'combos',
      'pricing-calculator',
      'accounts',
      'suppliers',
      'store-info',
      'invoice',
      'due-management',
      'returns',
      'notifications',
      'activity-center',
      'voice-assistant',
    ];

    for (const modId of required21Modules) {
      assert.ok(PROTIVA_2D_ICON_META[modId], `Missing icon metadata for ${modId}`);
    }

    assert.equal(normalizeProtivaIconId('stock'), 'inventory');
    assert.equal(normalizeProtivaIconId('expenses'), 'accounts');
    assert.equal(normalizeProtivaIconId('dues'), 'due-management');
    assert.equal(normalizeProtivaIconId('voice'), 'voice-assistant');

    for (const modId of ALL_PROTIVA_2D_MODULE_IDS) {
      const htmlSidebar = renderToString(
        React.createElement(Module2DIcon, { moduleId: modId, size: 'sidebar', variant: 'badge' })
      );
      const htmlCard = renderToString(
        React.createElement(Module2DIcon, { moduleId: modId, size: 'card', variant: 'glass' })
      );
      assert.ok(htmlSidebar.includes('<svg') && htmlSidebar.includes('</svg>'), `Sidebar SVG failed for ${modId}`);
      assert.ok(htmlCard.includes('<svg') && htmlCard.includes('</svg>'), `Card SVG failed for ${modId}`);
    }

    // Verify useId produces distinct linearGradient IDs when two icons render together
    const dualHtml = renderToString(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(Module2DIcon, { moduleId: 'dashboard', size: 'sidebar' }),
        React.createElement(Module2DIcon, { moduleId: 'dashboard', size: 'card' })
      )
    );
    const idMatches = Array.from(dualHtml.matchAll(/linearGradient id="([^"]+)"/g)).map((m) => m[1]);
    assert.ok(idMatches.length >= 2, 'Expected linearGradient definitions in rendered SVGs');
    assert.equal(new Set(idMatches).size, idMatches.length, 'SVG gradient IDs must be unique across instances');
  }

  console.log('All performance, feedback store, and 2D icon tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
