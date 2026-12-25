import React, { useMemo, useState } from 'react';
import { Product } from '../../../types';
import { StockAuditItemRecord } from '../../../types/stockIntelligence';
import { useTranslation } from '../../../i18n';
import { ScannedProductMatch } from '../../../utils/scannerLookup';
import { ScannerModal } from '../../scanner/ScannerModal';
import { ActionButton, EmptyState } from '../../ui';
import { Check, ClipboardCheck, Plus, ScanBarcode, Search, Trash2, X } from 'lucide-react';

interface StockAuditTabProps {
  products: Product[];
  activeBranchId: string;
  branchName: string;
  auditItems: StockAuditItemRecord[];
  onAuditItemsChange: (next: StockAuditItemRecord[]) => void;
  onApproveAdjustment: (item: StockAuditItemRecord) => Promise<void>;
  canManageStock: boolean;
}

const REASON_OPTIONS: { value: StockAuditItemRecord['reason']; en: string; bn: string }[] = [
  { value: 'inventory_correction', en: 'Inventory Correction', bn: 'স্টক সংশোধন' },
  { value: 'damaged', en: 'Damaged', bn: 'ক্ষতিগ্রস্ত' },
  { value: 'expired', en: 'Expired', bn: 'মেয়াদোত্তীর্ণ' },
  { value: 'lost', en: 'Lost / Missing', bn: 'হারিয়ে গেছে' },
  { value: 'sample', en: 'Sample / Internal Use', bn: 'নমুনা / অভ্যন্তরীণ ব্যবহার' },
];

export const StockAuditTab: React.FC<StockAuditTabProps> = ({
  products,
  activeBranchId,
  branchName,
  auditItems,
  onAuditItemsChange,
  onApproveAdjustment,
  canManageStock,
}) => {
  const { bi, formatMoney, formatNum, language } = useTranslation();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [approvingKey, setApprovingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const isConcreteBranch = Boolean(activeBranchId && activeBranchId !== 'all');

  const resolveExpectedStock = (product: Product, variantId?: string): number => {
    if (variantId && product.variants) {
      const variant = product.variants.find((v) => v.id === variantId);
      if (variant) {
        return Number(variant.stock || 0);
      }
    }
    return Number(product.currentStock || 0);
  };

  const addOrIncrementItem = (product: Product, variantId?: string) => {
    const variant = variantId ? product.variants?.find((v) => v.id === variantId) : undefined;
    const key = `${product.id}::${variantId || 'main'}`;
    const expectedQty = resolveExpectedStock(product, variantId);
    const unitCost = Number(variant?.purchasePrice ?? product.purchasePrice ?? 0);
    const variantDetails = variant
      ? [variant.color, variant.size].filter(Boolean).join(' / ') || variant.sku
      : undefined;

    const existing = auditItems.find((it) => it.key === key);
    if (existing) {
      const nextCounted = existing.countedQty + 1;
      const varianceQty = nextCounted - existing.expectedQty;
      onAuditItemsChange(
        auditItems.map((it) =>
          it.key === key
            ? {
                ...it,
                countedQty: nextCounted,
                varianceQty,
                varianceValue: Math.round(varianceQty * it.unitCost * 100) / 100,
                status: it.status === 'approved' ? 'counted' : it.status,
                scannedAt: new Date().toISOString(),
              }
            : it
        )
      );
      return;
    }

    const countedQty = 1;
    const varianceQty = countedQty - expectedQty;
    const newItem: StockAuditItemRecord = {
      key,
      productId: product.id,
      productName: product.name,
      variantId: variant?.id,
      variantDetails,
      sku: variant?.sku || product.code || '',
      barcode: variant?.barcode || product.barcode || '',
      expectedQty,
      countedQty,
      varianceQty,
      unitCost,
      varianceValue: Math.round(varianceQty * unitCost * 100) / 100,
      reason: 'inventory_correction',
      status: 'counted',
      scannedAt: new Date().toISOString(),
    };
    onAuditItemsChange([newItem, ...auditItems]);
  };

  const handlePosScan = (match: ScannedProductMatch): { ok: boolean; message: string } => {
    if (!match.found || !match.product) {
      return { ok: false, message: bi('Product not found.', 'পণ্য পাওয়া যায়নি।') };
    }
    addOrIncrementItem(match.product, match.variant?.id);
    const label = match.variant
      ? `${match.product.name} (${match.variant.color || ''} ${match.variant.size || ''})`.trim()
      : match.product.name;
    return {
      ok: true,
      message: bi(`Counted +1: ${label} (no stock changed yet)`, `গণনা +১: ${label} (স্টক এখনো অপরিবর্তিত)`),
    };
  };

  const branchScopedProducts = useMemo(() => {
    if (!isConcreteBranch) return products;
    return products.filter((p) => !p.branchId || p.branchId === activeBranchId);
  }, [products, isConcreteBranch, activeBranchId]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const out: { product: Product; variantId?: string; label: string; sku: string; stock: number }[] = [];
    for (const p of branchScopedProducts) {
      if (p.hasVariants && p.variants && p.variants.length > 0) {
        for (const v of p.variants) {
          const text = `${p.name} ${p.code} ${p.barcode} ${v.sku} ${v.barcode || ''} ${v.color || ''} ${v.size || ''}`.toLowerCase();
          if (text.includes(q)) {
            out.push({
              product: p,
              variantId: v.id,
              label: `${p.name} · ${[v.color, v.size].filter(Boolean).join(' / ') || v.sku}`,
              sku: v.sku || p.code,
              stock: resolveExpectedStock(p, v.id),
            });
          }
        }
      } else {
        const text = `${p.name} ${p.code} ${p.barcode}`.toLowerCase();
        if (text.includes(q)) {
          out.push({
            product: p,
            label: p.name,
            sku: p.code,
            stock: resolveExpectedStock(p),
          });
        }
      }
      if (out.length >= 8) break;
    }
    return out;
  }, [branchScopedProducts, searchQuery]);

  const updateRow = (key: string, patch: Partial<StockAuditItemRecord>) => {
    onAuditItemsChange(
      auditItems.map((it) => {
        if (it.key !== key) return it;
        const merged = { ...it, ...patch };
        if (patch.countedQty !== undefined) {
          merged.varianceQty = merged.countedQty - merged.expectedQty;
          merged.varianceValue = Math.round(merged.varianceQty * merged.unitCost * 100) / 100;
        }
        return merged;
      })
    );
  };

  const totals = useMemo(() => {
    const shortages = auditItems.filter((i) => i.varianceQty < 0);
    const excesses = auditItems.filter((i) => i.varianceQty > 0);
    const netValue = auditItems.reduce((s, i) => s + i.varianceValue, 0);
    return {
      shortageUnits: shortages.reduce((s, i) => s + Math.abs(i.varianceQty), 0),
      excessUnits: excesses.reduce((s, i) => s + i.varianceQty, 0),
      netValue,
    };
  }, [auditItems]);

  return (
    <div className="space-y-4">
      <section className="ptv-card p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-[#1D4ED8] dark:text-[#22D3EE]" />
              <span>{bi('Stock Audit & Physical Count', 'স্টক অডিট ও বাস্তব গণনা')}</span>
            </h2>
            <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
              {bi(
                'Scan or count products for',
                'গণনা বা স্ক্যান করুন:'
              )}{' '}
              <strong className="text-[#0F172A] dark:text-white">{branchName}</strong>.{' '}
              {bi(
                'Scanning never changes stock automatically — adjustments apply only after explicit approval.',
                'স্ক্যান করলে স্টক স্বয়ংক্রিয়ভাবে পরিবর্তিত হয় না — অনুমোদনের পরই কেবল স্টক সমন্বয় হবে।'
              )}
            </p>
          </div>
          <ActionButton
            variant="primary"
            size="sm"
            onClick={() => setScannerOpen(true)}
            disabled={!isConcreteBranch}
            icon={<ScanBarcode className="w-4 h-4" />}
          >
            {bi('Scan Barcode', 'বারকোড স্ক্যান')}
          </ActionButton>
        </div>

        {!isConcreteBranch && (
          <div className="p-3 rounded-[10px] bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-800 dark:text-amber-300">
            {bi(
              'Select a specific branch in the header filter before starting a physical stock audit or approving adjustments.',
              'স্টক অডিট শুরু করতে বা সমন্বয় অনুমোদন করতে উপরের ফিল্টার থেকে একটি নির্দিষ্ট শাখা নির্বাচন করুন।'
            )}
          </div>
        )}

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            disabled={!isConcreteBranch}
            placeholder={bi('Manually search product, variant, SKU, or barcode to add...', 'পণ্য, ভ্যারিয়েন্ট, SKU বা বারকোড খুঁজে যোগ করুন...')}
            className="w-full pl-9 pr-3 py-2 text-xs rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white focus:outline-none focus:border-[#1D4ED8] disabled:opacity-60"
          />
          {searchMatches.length > 0 && (
            <div className="absolute left-0 right-0 mt-1 z-20 bg-white dark:bg-[#101B3F] border border-[#DCE6F5] dark:border-[#243B70] rounded-[10px] shadow-lg divide-y divide-slate-100 dark:divide-[#243B70] max-h-60 overflow-y-auto">
              {searchMatches.map((m) => (
                <button
                  key={`${m.product.id}-${m.variantId || 'main'}`}
                  type="button"
                  onClick={() => {
                    addOrIncrementItem(m.product, m.variantId);
                    setSearchQuery('');
                  }}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs hover:bg-slate-50 dark:hover:bg-[#172855] cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[#0F172A] dark:text-white truncate">{m.label}</div>
                    <div className="text-[10.5px] text-[#64748B] dark:text-slate-400">
                      {m.sku} · {bi('Expected', 'প্রত্যাশিত')}: {formatNum(m.stock)}
                    </div>
                  </div>
                  <Plus className="w-4 h-4 text-[#1D4ED8] dark:text-[#22D3EE] shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs pt-1 text-[#475569] dark:text-slate-300 font-mono-num">
          <span>
            {bi('Counted SKUs', 'গণনাকৃত SKU')}: <strong className="text-[#0F172A] dark:text-white">{formatNum(auditItems.length)}</strong>
          </span>
          <span>
            {bi('Shortage', 'ঘাটতি')}: <strong className="text-rose-700 dark:text-rose-400">-{formatNum(totals.shortageUnits)}</strong>
          </span>
          <span>
            {bi('Excess', 'অতিরিক্ত')}: <strong className="text-emerald-700 dark:text-emerald-400">+{formatNum(totals.excessUnits)}</strong>
          </span>
          <span>
            {bi('Net Variance Value', 'নিট গরমিল মূল্য')}:{' '}
            <strong className={totals.netValue < 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}>
              {formatMoney(totals.netValue)}
            </strong>
          </span>
        </div>

        {feedback && (
          <p className="text-[11.5px] text-emerald-700 dark:text-emerald-400 font-medium">{feedback}</p>
        )}
      </section>

      <section className="ptv-card overflow-hidden">
        {auditItems.length === 0 ? (
          <EmptyState
            title={bi('No items counted yet', 'এখনো কোনো পণ্য গণনা করা হয়নি')}
            description={bi(
              'Use Scan Barcode or search above to record physical inventory counts and review variances.',
              'বাস্তব স্টক গণনা এবং গরমিল দেখতে বারকোড স্ক্যান করুন অথবা উপরে খুঁজুন।'
            )}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs border-collapse">
              <thead className="bg-slate-50 dark:bg-[#0D1736] border-b border-[#DCE6F5] dark:border-[#243B70] text-[#475569] dark:text-slate-300 font-semibold">
                <tr>
                  <th className="py-2.5 px-3">{bi('Product / Variant', 'পণ্য / ভ্যারিয়েন্ট')}</th>
                  <th className="py-2.5 px-3 text-right">{bi('Expected', 'প্রত্যাশিত')}</th>
                  <th className="py-2.5 px-3 text-center w-24">{bi('Counted', 'গণনা')}</th>
                  <th className="py-2.5 px-3 text-right">{bi('Variance', 'গরমিল')}</th>
                  <th className="py-2.5 px-3">{bi('Reason', 'কারণ')}</th>
                  <th className="py-2.5 px-3">{bi('Status / Action', 'অবস্থা / পদক্ষেপ')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1E315F]">
                {auditItems.map((item) => {
                  const isVariance = item.varianceQty !== 0;
                  const varianceClass =
                    item.varianceQty < 0
                      ? 'text-rose-700 dark:text-rose-400 font-bold'
                      : item.varianceQty > 0
                      ? 'text-emerald-700 dark:text-emerald-400 font-bold'
                      : 'text-[#64748B] dark:text-slate-400';

                  return (
                    <tr key={item.key} className="hover:bg-slate-50/70 dark:hover:bg-[#172855]/40">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-[#0F172A] dark:text-white">{item.productName}</div>
                        <div className="text-[11px] text-[#64748B] dark:text-slate-400">
                          {item.sku}
                          {item.variantDetails ? ` · ${item.variantDetails}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-[#334155] dark:text-slate-200">
                        {formatNum(item.expectedQty)}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <input
                          type="number"
                          min={0}
                          disabled={item.status === 'approved'}
                          value={item.countedQty}
                          onChange={(e) => {
                            const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                            updateRow(item.key, { countedQty: val, status: item.status === 'rejected' ? 'counted' : item.status });
                          }}
                          className="w-16 px-2 py-1 text-center font-mono-num font-bold rounded-md bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white disabled:opacity-60"
                        />
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num">
                        <span className={varianceClass}>
                          {item.varianceQty > 0 ? `+${formatNum(item.varianceQty)}` : formatNum(item.varianceQty)}
                        </span>
                        <span className="block text-[10.5px] text-[#64748B] dark:text-slate-400">
                          {item.varianceQty < 0
                            ? `${bi('Shortage', 'ঘাটতি')} · ${formatMoney(item.varianceValue)}`
                            : item.varianceQty > 0
                            ? `${bi('Excess', 'অতিরিক্ত')} · ${formatMoney(item.varianceValue)}`
                            : bi('Matched', 'মিল আছে')}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <select
                          disabled={item.status === 'approved'}
                          value={item.reason}
                          onChange={(e) => updateRow(item.key, { reason: e.target.value as StockAuditItemRecord['reason'] })}
                          className="px-2 py-1 rounded-md bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[11px] text-[#0F172A] dark:text-white disabled:opacity-60"
                        >
                          {REASON_OPTIONS.map((r) => (
                            <option key={r.value} value={r.value}>
                              {bi(r.en, r.bn)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.status === 'approved' ? (
                            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              {bi('Approved & Applied', 'অনুমোদিত ও প্রয়োগকৃত')}
                            </span>
                          ) : item.status === 'rejected' ? (
                            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              {bi('Rejected', 'প্রত্যাখ্যাত')}
                            </span>
                          ) : isVariance && canManageStock ? (
                            <>
                              {item.status === 'counted' && (
                                <ActionButton
                                  variant="outline"
                                  size="sm"
                                  onClick={() => updateRow(item.key, { status: 'proposed' })}
                                >
                                  {bi('Propose', 'প্রস্তাব')}
                                </ActionButton>
                              )}
                              {item.status === 'proposed' && (
                                <>
                                  <ActionButton
                                    variant="primary"
                                    size="sm"
                                    disabled={approvingKey === item.key || !isConcreteBranch}
                                    onClick={async () => {
                                      setApprovingKey(item.key);
                                      setFeedback(null);
                                      try {
                                        await onApproveAdjustment(item);
                                        updateRow(item.key, {
                                          status: 'approved',
                                          approvedAt: new Date().toISOString(),
                                        });
                                        setFeedback(
                                          bi(
                                            `Adjustment applied for ${item.productName}.`,
                                            `${item.productName}-এর স্টক সমন্বয় সম্পন্ন হয়েছে।`
                                          )
                                        );
                                      } finally {
                                        setApprovingKey(null);
                                      }
                                    }}
                                    icon={<Check className="w-3.5 h-3.5" />}
                                  >
                                    {approvingKey === item.key
                                      ? bi('Applying...', 'প্রয়োগ হচ্ছে...')
                                      : bi('Approve & Apply', 'অনুমোদন ও প্রয়োগ')}
                                  </ActionButton>
                                  <ActionButton
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => updateRow(item.key, { status: 'rejected' })}
                                    icon={<X className="w-3.5 h-3.5" />}
                                  >
                                    {bi('Reject', 'বাতিল')}
                                  </ActionButton>
                                </>
                              )}
                            </>
                          ) : (
                            <span className="text-[11px] text-[#64748B] dark:text-slate-400">
                              {isVariance ? bi('View only', 'শুধু দেখুন') : bi('No adjustment needed', 'সমন্বয়ের প্রয়োজন নেই')}
                            </span>
                          )}
                          {item.status !== 'approved' && (
                            <button
                              type="button"
                              onClick={() => onAuditItemsChange(auditItems.filter((it) => it.key !== item.key))}
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                              aria-label={bi('Remove row', 'সারি সরান')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ScannerModal
        isOpen={scannerOpen}
        mode="pos"
        products={products}
        activeBranchId={isConcreteBranch ? activeBranchId : undefined}
        currencyLanguage={language}
        onClose={() => setScannerOpen(false)}
        onResultForPos={handlePosScan}
      />
    </div>
  );
};
