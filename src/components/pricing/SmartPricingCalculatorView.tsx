import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import {
  BusinessType,
  ExpenseAllocationMethod,
  QualityTier,
  ProductCostingSheet,
  DirectPurchaseCostBreakdown,
  MonthlyOperatingBudget,
} from '../../types';
import { useTranslation } from '../../i18n';
import { pricingService, defaultMonthlyBudget } from '../../services/pricingService';
import { printFinancialReport } from '../../utils/printEngine';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import {
  Calculator,
  Save,
  Printer,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  TrendingUp,
  Percent,
  Coins,
  ArrowRight,
  Info,
  ShieldCheck,
  Scale,
  Building,
  Truck,
  Package,
  Layers,
  HelpCircle,
} from 'lucide-react';

export const SmartPricingCalculatorView: React.FC = () => {
  const { products, addProduct, updateProduct, categories, settings, isAdmin, expenses } = useApp();
  const feedback = useActionFeedback();
  const { bi, formatMoney, formatNum } = useTranslation();
  const tierLabel = (tier: QualityTier) => {
    switch (tier) {
      case 'economy':
        return bi('Economy', 'ইকোনমি');
      case 'standard':
        return bi('Standard', 'স্ট্যান্ডার্ড');
      case 'premium':
        return bi('Premium', 'প্রিমিয়াম');
      case 'luxury':
        return bi('Luxury', 'লাক্সারি');
      default:
        return tier;
    }
  };

  // Selected existing product or new calculation
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [productName, setProductName] = useState('');
  const [productSku, setProductSku] = useState('');
  const [productCategory, setProductCategory] = useState('Shirt');
  const [qualityTier, setQualityTier] = useState<QualityTier>('standard');

  // Purchase Batch inputs
  const [batchQuantity, setBatchQuantity] = useState<number>(50);
  const [unitPurchasePrice, setUnitPurchasePrice] = useState<number>(450);
  
  // Direct purchase costs breakdown
  const [transportCost, setTransportCost] = useState<number>(1000);
  const [loadingCost, setLoadingCost] = useState<number>(300);
  const [packagingCost, setPackagingCost] = useState<number>(500);
  const [otherCost, setOtherCost] = useState<number>(200);

  // Operating Expenses Budget
  const [monthlyBudget, setMonthlyBudget] = useState<MonthlyOperatingBudget>(() => {
    // If real business expenses exist, populate rent and salaries from actual expenses
    const rentExp = expenses.filter(e => e.category.toLowerCase().includes('rent')).reduce((s, e) => s + e.amount, 0);
    const salaryExp = expenses.filter(e => e.category.toLowerCase().includes('salary')).reduce((s, e) => s + e.amount, 0);
    return {
      ...defaultMonthlyBudget,
      shopRent: rentExp > 0 ? rentExp : defaultMonthlyBudget.shopRent,
      staffSalaries: salaryExp > 0 ? salaryExp : defaultMonthlyBudget.staffSalaries,
      allocationMethod: settings.expenseAllocationMethod || 'units_sold',
      expectedMonthlyUnitsSold: settings.defaultExpectedMonthlyUnits || 1000,
    };
  });

  const [showBudgetEditor, setShowBudgetEditor] = useState(false);
  const [allocationMethod, setAllocationMethod] = useState<ExpenseAllocationMethod>(
    settings.expenseAllocationMethod || 'units_sold'
  );
  const [manualOpExPerUnit, setManualOpExPerUnit] = useState<number>(40);

  // Profit Strategy
  const [profitMethod, setProfitMethod] = useState<'margin_percentage' | 'markup_percentage' | 'fixed_amount'>('margin_percentage');
  const [profitValue, setProfitValue] = useState<number>(settings.defaultTargetMarginPercent || 25); // 25% margin default

  // Tax & Selling Fees
  const [vatRate, setVatRate] = useState<number>(settings.vatTaxRate || 0);
  const [paymentFeeRate, setPaymentFeeRate] = useState<number>(0); // e.g. 1.5% for bKash or card

  // Market & Competitor Comparison
  const [localMarketPrice, setLocalMarketPrice] = useState<number | ''>(750);
  const [competitorPrice, setCompetitorPrice] = useState<number | ''>(800);
  const [plannedSellingPrice, setPlannedSellingPrice] = useState<number | ''>('');

  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [isSavingProduct, setIsSavingProduct] = useState(false);

  const availableCategories = useMemo(() => {
    const base = [
      'Shirt',
      'Pant',
      'T-Shirt',
      'Three-Piece',
      'Burqa',
      'Panjabi',
      'Saree',
      'Footwear',
      'Clothing',
      'General',
    ];
    const set = new Set<string>(base);
    categories.forEach(c => c.name && set.add(c.name));
    if (productCategory) set.add(productCategory);
    return Array.from(set);
  }, [categories, productCategory]);

  // Populate when an existing product is selected
  const handleSelectProduct = (productId: string) => {
    setSelectedProductId(productId);
    if (!productId) {
      setProductName('');
      setProductSku('');
      return;
    }
    const p = products.find(prod => prod.id === productId);
    if (p) {
      setProductName(p.name);
      setProductSku(p.code);
      setProductCategory(p.category || 'Shirt');
      setUnitPurchasePrice(p.purchasePrice || 0);
      if (p.directCosts) {
        setTransportCost(p.directCosts.transport || 0);
        setLoadingCost(p.directCosts.loading || 0);
        setPackagingCost(p.directCosts.packaging || 0);
        setOtherCost(p.directCosts.other || 0);
      }
      if (p.marketPrice) setLocalMarketPrice(p.marketPrice);
      if (p.competitorPrice) setCompetitorPrice(p.competitorPrice);
      if (p.qualityTier) setQualityTier(p.qualityTier);
      if (p.salePrice) setPlannedSellingPrice(p.salePrice);
    }
  };

  // Direct costs object
  const directCosts: DirectPurchaseCostBreakdown = useMemo(() => ({
    transport: Number(transportCost) || 0,
    loading: Number(loadingCost) || 0,
    packaging: Number(packagingCost) || 0,
    other: Number(otherCost) || 0,
  }), [transportCost, loadingCost, packagingCost, otherCost]);

  // Compute full pricing breakdown
  const costingSheet: ProductCostingSheet = useMemo(() => {
    return pricingService.computeFullPricing({
      batchQuantity: Number(batchQuantity) || 1,
      unitPurchasePrice: Number(unitPurchasePrice) || 0,
      directCosts,
      monthlyBudget,
      allocationMethod,
      manualOpExPerUnit: Number(manualOpExPerUnit) || 0,
      profitMethod,
      profitValue: Number(profitValue) || 0,
      vatRate: Number(vatRate) || 0,
      paymentFeeRate: Number(paymentFeeRate) || 0,
      localMarketPrice: localMarketPrice === '' ? undefined : Number(localMarketPrice),
      competitorPrice: competitorPrice === '' ? undefined : Number(competitorPrice),
      qualityTier,
      targetSellingPrice: plannedSellingPrice === '' ? undefined : Number(plannedSellingPrice),
    });
  }, [
    batchQuantity,
    unitPurchasePrice,
    directCosts,
    monthlyBudget,
    allocationMethod,
    manualOpExPerUnit,
    profitMethod,
    profitValue,
    vatRate,
    paymentFeeRate,
    localMarketPrice,
    competitorPrice,
    qualityTier,
    plannedSellingPrice,
  ]);

  // Effective selling price used for evaluation
  const effectivePrice = plannedSellingPrice !== '' ? Number(plannedSellingPrice) : costingSheet.recommendedSellingPrice;

  // Market comparison evaluation
  const comparison = useMemo(() => {
    return pricingService.evaluateComparison(
      costingSheet.recommendedSellingPrice,
      localMarketPrice === '' ? undefined : Number(localMarketPrice),
      competitorPrice === '' ? undefined : Number(competitorPrice),
      costingSheet.totalUnitCost,
      effectivePrice
    );
  }, [costingSheet, localMarketPrice, competitorPrice, effectivePrice]);

  // Save / Apply calculated pricing to catalog
  const handleSaveToCatalog = async () => {
    if (isSavingProduct) return;
    setSaveSuccessMsg(null);
    if (!productName.trim()) {
      feedback.showWarning(bi('Product name required', 'পণ্যের নাম আবশ্যক'), bi('Please specify a product name before saving to catalog.', 'ক্যাটালগে সংরক্ষণের আগে পণ্যের নাম লিখুন।'));
      return;
    }

    const existingProd = selectedProductId ? products.find(p => p.id === selectedProductId) : undefined;
    const basePricingPayload = {
      name: productName.trim(),
      code: productSku.trim() || existingProd?.code || `PRD-${Date.now().toString().slice(-4)}`,
      category: productCategory,
      purchasePrice: costingSheet.landedCostPerUnit, // Landed cost as real stock purchase price
      salePrice: effectivePrice,
      minSalePrice: costingSheet.minSafeSellingPrice, // Minimum break-even floor for seller protection
      maxDiscountPercent: costingSheet.maxDiscountPercent,
      directCosts,
      landedCostPerUnit: costingSheet.landedCostPerUnit,
      allocatedOpExPerUnit: costingSheet.allocatedOpExPerUnit,
      totalUnitCost: costingSheet.totalUnitCost,
      recommendedSellingPrice: costingSheet.recommendedSellingPrice,
      qualityTier,
      marketPrice: localMarketPrice === '' ? undefined : Number(localMarketPrice),
      competitorPrice: competitorPrice === '' ? undefined : Number(competitorPrice),
    };

    setIsSavingProduct(true);
    try {
      const result = await feedback.runAction({
        actionKey: `pricing:save:${selectedProductId || 'new'}`,
        loadingTitle: selectedProductId && existingProd ? bi('Updating product pricing...', 'পণ্যের মূল্য আপডেট হচ্ছে...') : bi('Saving new product...', 'নতুন পণ্য সংরক্ষণ হচ্ছে...'),
        successTitle: selectedProductId && existingProd ? bi('Product Pricing Updated', 'পণ্যের মূল্য আপডেট সম্পন্ন') : bi('Product Added to Catalog', 'পণ্য ক্যাটালগে যুক্ত হয়েছে'),
        successMessage: selectedProductId && existingProd
          ? bi(`Updated pricing for "${productName.trim()}" while preserving stock.`, `"${productName.trim()}"-এর মূল্য স্টক অপরিবর্তিত রেখে আপডেট হয়েছে।`)
          : bi(`Added "${productName.trim()}" with calculated fair pricing.`, `ন্যায্য মূল্য হিসাবসহ "${productName.trim()}" যুক্ত হয়েছে।`),
        errorTitle: bi('Failed to save product', 'পণ্য সংরক্ষণ ব্যর্থ'),
        onRetry: handleSaveToCatalog,
        action: async () => {
          if (selectedProductId && existingProd) {
            await updateProduct(selectedProductId, basePricingPayload);
            return bi(
              `Product "${productName}" pricing updated (existing stock preserved)!`,
              `"${productName}" পণ্যের মূল্য আপডেট হয়েছে (বিদ্যমান স্টক অপরিবর্তিত)!`
            );
          }
          await addProduct({
            ...basePricingPayload,
            barcode: `${Date.now().toString().slice(-8)}`,
            currentStock: Math.max(0, Number(batchQuantity) || 0),
            minStockAlert: 5,
            unit: 'pcs',
            businessType: (settings.businessType || 'clothing') as BusinessType,
            isActive: true,
          });
          return bi(
            `New product "${productName}" added to catalog with calculated fair pricing!`,
            `ন্যায্য মূল্য হিসাবসহ "${productName}" ক্যাটালগে যুক্ত হয়েছে!`
          );
        },
      });
      if (result.ok && result.data) {
        setSaveSuccessMsg(result.data);
        setTimeout(() => setSaveSuccessMsg(null), 3000);
      }
    } finally {
      setIsSavingProduct(false);
    }
  };

  // Printable report sheet
  const handlePrintCostingSheet = () => {
    const res = printFinancialReport(
      `${bi('Product Costing Sheet', 'পণ্যের ব্যয় বিবরণী')}: ${productName || bi('New Item', 'নতুন পণ্য')}`,
      `${bi('Batch', 'ব্যাচ')} ${formatNum(batchQuantity)} ${bi('pcs', 'পিস')} · ${tierLabel(qualityTier)} ${bi('grade', 'গ্রেড')}`,
      [
        { label: bi('1. Supplier Purchase Price / Piece', '১. সরবরাহকারীর ক্রয়মূল্য / পিস'), value: formatMoney(costingSheet.unitPurchasePrice) },
        { label: bi('2. Direct Landed Costs / Piece (Transport, Loading, Packaging)', '২. প্রত্যক্ষ আনুষঙ্গিক খরচ / পিস (পরিবহন, লোডিং, প্যাকেজিং)'), value: formatMoney(costingSheet.landedCostPerUnit - costingSheet.unitPurchasePrice) },
        { label: bi('Landed Cost Per Unit', 'প্রতি ইউনিট ল্যান্ডেড খরচ'), value: formatMoney(costingSheet.landedCostPerUnit), highlight: true },
        { label: bi('3. Allocated Monthly Shop Overhead / Piece', '৩. বণ্টিত মাসিক দোকান ওভারহেড / পিস'), value: formatMoney(costingSheet.allocatedOpExPerUnit) },
        { label: bi('Total Unit Cost (Break-Even Floor)', 'মোট একক খরচ (ব্রেক-ইভেন)'), value: formatMoney(costingSheet.totalUnitCost), highlight: true },
        { label: bi('4. Desired Net Profit / Piece', '৪. প্রত্যাশিত নিট মুনাফা / পিস'), value: formatMoney(costingSheet.desiredProfitPerUnit) },
        { label: `${bi('5. VAT / Tax', '৫. ভ্যাট / কর')} (${formatNum(costingSheet.vatRate)}%)`, value: formatMoney(costingSheet.vatAmount) },
        { label: bi('Recommended Fair Selling Price', 'প্রস্তাবিত ন্যায্য বিক্রয়মূল্য'), value: formatMoney(costingSheet.recommendedSellingPrice), highlight: true },
        { label: bi('Minimum Safe Selling Price', 'সর্বনিম্ন নিরাপদ বিক্রয়মূল্য'), value: formatMoney(costingSheet.minSafeSellingPrice) },
        { label: bi('Maximum Safe Discount %', 'সর্বোচ্চ নিরাপদ ছাড় %'), value: `${formatNum(costingSheet.maxDiscountPercent)}%` },
      ],
      settings
    );
    if (res.opened) {
      feedback.showInfo(bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'), bi('Follow your browser print prompt to print or save the costing sheet.', 'কস্টিং শীট প্রিন্ট বা সেভ করতে ব্রাউজার প্রিন্ট নির্দেশনা অনুসরণ করুন।'));
    } else if (!res.cancelled && res.error) {
      feedback.showError(bi('Print failed', 'প্রিন্ট ব্যর্থ'), res.error, { onRetry: handlePrintCostingSheet });
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 md:p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-3 min-w-0">
          <Module2DIcon moduleId="pricing-calculator" size={40} />
          <div className="min-w-0">
            <h1 className="text-lg md:text-xl font-extrabold text-slate-900 tracking-tight flex flex-wrap items-center gap-2">
              <span>{bi('Smart Product Costing & Fair Price Calculator', 'স্মার্ট পণ্য ব্যয় ও ন্যায্য মূল্য ক্যালকুলেটর')}</span>
              <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                {bi('Landed Cost + OpEx Allocation', 'ল্যান্ডেড ব্যয় + পরিচালন ব্যয় বণ্টন')}
              </span>
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {bi(
                'Calculate exact break-even costs, allocate shop overhead, define fair margins, and protect against loss-making sales.',
                'সঠিক ব্রেক-ইভেন খরচ, দোকানের ওভারহেড বণ্টন, ন্যায্য মার্জিন নির্ধারণ ও লোকসানে বিক্রয় প্রতিরোধ করুন।'
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            title={bi('Print product costing sheet', 'পণ্যের কস্টিং শীট প্রিন্ট করুন')}
            aria-label={bi('Print Sheet', 'শীট প্রিন্ট')}
            onClick={handlePrintCostingSheet}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl border border-slate-200 active:scale-95 transition-all cursor-pointer"
          >
            <Printer className="w-4 h-4 text-slate-600" />
            <span>{bi('Print Sheet', 'শীট প্রিন্ট')}</span>
          </button>
          {isAdmin && (
            <button
              type="button"
              title={bi('Apply and save calculated pricing to product catalog', 'হিসাবকৃত মূল্য পণ্য ক্যাটালগে সংরক্ষণ করুন')}
              disabled={isSavingProduct}
              onClick={handleSaveToCatalog}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-xl shadow-sm shadow-emerald-700/20 active:scale-95 transition-all cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{isSavingProduct ? bi('Saving...', 'সংরক্ষণ হচ্ছে...') : bi('Apply & Save to Catalog', 'প্রয়োগ ও ক্যাটালগে সংরক্ষণ')}</span>
            </button>
          )}
        </div>
      </div>

      {saveSuccessMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-semibold rounded-xl flex items-center gap-2 no-print">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{saveSuccessMsg}</span>
        </div>
      )}

      {/* Main Grid: Inputs Column (7 cols) + Live Costing & Price Breakdown (5 cols) */}
      <div className="grid grid-cols-1 min-[1200px]:grid-cols-12 gap-6">
        {/* LEFT COLUMN: Inputs & Breakdown Steps */}
        <div className="min-[1200px]:col-span-7 min-w-0 space-y-5">
          {/* Section 1: Product Selection / Identification */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Package className="w-4 h-4 text-emerald-600" />
                <span>{bi('1. Product Details & Category', '১. পণ্যের বিবরণ ও ক্যাটাগরি')}</span>
              </h2>
              {products.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 max-w-full">
                  <span className="text-[11px] text-slate-500">{bi('Load Existing:', 'বিদ্যমান লোড:')}</span>
                  <select
                    value={selectedProductId}
                    onChange={e => handleSelectProduct(e.target.value)}
                    className="max-w-full sm:max-w-[260px] text-xs py-1 px-2.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 font-medium focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  >
                    <option value="">{bi('-- New Product Costing --', '-- নতুন পণ্যের হিসাব --')}</option>
                    {products.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.code})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">{bi('Product Name *', 'পণ্যের নাম *')}</label>
                <input
                  type="text"
                  required
                  value={productName}
                  onChange={e => setProductName(e.target.value)}
                  placeholder={bi("e.g. Men's Cotton Formal Shirt / Slim Fit Pant", 'যেমন: মেনস কটন ফরমাল শার্ট / স্লিম ফিট প্যান্ট')}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('Product Category *', 'পণ্যের ক্যাটাগরি *')}</label>
                <select
                  value={productCategory}
                  onChange={e => setProductCategory(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                >
                  {availableCategories.map(cat => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('SKU / Code', 'SKU / কোড')}</label>
                <input
                  type="text"
                  value={productSku}
                  onChange={e => setProductSku(e.target.value)}
                  placeholder="e.g. SHIRT-101"
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('Fabric & Quality Tier', 'কাপড় ও মানের ধাপ')}</label>
                <select
                  value={qualityTier}
                  onChange={e => setQualityTier(e.target.value as QualityTier)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-slate-800 capitalize focus:outline-none focus:ring-1 focus:ring-emerald-500"
                >
                  <option value="economy">{bi('Economy (Budget)', 'ইকোনমি (সাশ্রয়ী)')}</option>
                  <option value="standard">{bi('Standard (Retail Quality)', 'স্ট্যান্ডার্ড (খুচরা মান)')}</option>
                  <option value="premium">{bi('Premium (Export Grade)', 'প্রিমিয়াম (এক্সপোর্ট মান)')}</option>
                  <option value="luxury">{bi('Luxury / Exclusive Boutique', 'লাক্সারি / এক্সক্লুসিভ বুটিক')}</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('Batch Purchase Quantity (Pcs) *', 'ব্যাচ ক্রয় পরিমাণ (পিস) *')}</label>
                <input
                  type="number"
                  min="1"
                  required
                  value={batchQuantity}
                  onChange={e => setBatchQuantity(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono-num font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Direct Purchase Costs & Landed Cost */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Truck className="w-4 h-4 text-emerald-600" />
                  <span>{bi('2. Purchase Batch & Direct Landed Costs', '২. ক্রয় ব্যাচ ও প্রত্যক্ষ আনুষঙ্গিক খরচ')}</span>
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {bi('Direct costs incurred specifically to bring this batch to the store.', 'এই ব্যাচটি দোকানে আনতে সরাসরি হওয়া খরচসমূহ।')}
                </p>
              </div>
              <span className="text-xs font-mono font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                {bi('Landed', 'ল্যান্ডেড')}: {formatMoney(costingSheet.landedCostPerUnit)}/{bi('pc', 'পিস')}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  {bi('Supplier Purchase Price Per Piece (৳) *', 'প্রতি পিস সরবরাহকারীর ক্রয়মূল্য (৳) *')}
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-slate-400 font-bold">৳</span>
                  <input
                    type="number"
                    min="0"
                    required
                    value={unitPurchasePrice}
                    onChange={e => setUnitPurchasePrice(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono-num font-bold text-sm text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
                <span className="text-[10px] text-slate-500 mt-0.5 block">
                  {bi('Base invoice', 'মূল চালান')}: {formatMoney(batchQuantity * unitPurchasePrice)} {bi('total', 'মোট')}
                </span>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('Batch Transport (৳)', 'পরিবহন খরচ (৳)')}</label>
                <input
                  type="number"
                  min="0"
                  value={transportCost}
                  onChange={e => setTransportCost(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0"
                  className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl font-mono-num text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  {formatMoney(Number(transportCost) / batchQuantity)}/{bi('pc', 'পিস')}
                </span>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('Loading/Unloading (৳)', 'লোডিং/আনলোডিং (৳)')}</label>
                <input
                  type="number"
                  min="0"
                  value={loadingCost}
                  onChange={e => setLoadingCost(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0"
                  className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl font-mono-num text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  {formatMoney(Number(loadingCost) / batchQuantity)}/{bi('pc', 'পিস')}
                </span>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('Poly / Tags / Packaging (৳)', 'পলি / ট্যাগ / প্যাকেজিং (৳)')}</label>
                <input
                  type="number"
                  min="0"
                  value={packagingCost}
                  onChange={e => setPackagingCost(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0"
                  className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl font-mono-num text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  {formatMoney(Number(packagingCost) / batchQuantity)}/{bi('pc', 'পিস')}
                </span>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('Other Direct Costs (৳)', 'অন্যান্য প্রত্যক্ষ খরচ (৳)')}</label>
                <input
                  type="number"
                  min="0"
                  value={otherCost}
                  onChange={e => setOtherCost(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0"
                  className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl font-mono-num text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  {formatMoney(Number(otherCost) / batchQuantity)}/{bi('pc', 'পিস')}
                </span>
              </div>

              <div className="col-span-2 sm:col-span-4 p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                <div className="space-y-0.5">
                  <span className="font-semibold text-slate-800">{bi('Landed Cost Calculation:', 'ল্যান্ডেড ব্যয় হিসাব:')}</span>
                  <p className="text-[11px] text-slate-500">
                    {bi('Base', 'মূল')}: {formatMoney(batchQuantity * unitPurchasePrice)} + {bi('Direct Costs', 'প্রত্যক্ষ খরচ')}: {formatMoney(costingSheet.totalDirectCosts)} = {formatMoney(costingSheet.landedCost)} {bi('Total', 'মোট')}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">{bi('Landed Cost / Piece', 'ল্যান্ডেড ব্যয় / পিস')}</span>
                  <span className="text-base font-extrabold text-emerald-800 font-mono-num">
                    {formatMoney(costingSheet.landedCostPerUnit)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Monthly Operating Expenses Allocation */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Building className="w-4 h-4 text-emerald-600" />
                  <span>{bi('3. Monthly Operating Overhead Allocation', '৩. মাসিক পরিচালন ওভারহেড বণ্টন')}</span>
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {bi(
                    'Covers rent, electricity, staff salary & utilities without double-counting direct purchase costs.',
                    'দোকান ভাড়া, বিদ্যুৎ, কর্মচারী বেতন ও ইউটিলিটি খরচ দ্বিগুণ গণনা ছাড়াই বণ্টন করে।'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBudgetEditor(prev => !prev)}
                className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline cursor-pointer"
              >
                {showBudgetEditor ? bi('Hide Budget Details', 'বাজেট লুকান') : bi('Edit Monthly Budget', 'মাসিক বাজেট সম্পাদনা')}
              </button>
            </div>

            {/* Allocation Method Selector */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div
                onClick={() => setAllocationMethod('units_sold')}
                className={`p-3 rounded-xl border cursor-pointer transition-all ${
                  allocationMethod === 'units_sold'
                    ? 'bg-emerald-50/70 border-emerald-500 ring-2 ring-emerald-500/20'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between font-bold text-slate-900 mb-1">
                  <span>{bi('Units Sold Model', 'বিক্রিত ইউনিট মডেল')}</span>
                  {allocationMethod === 'units_sold' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                </div>
                <p className="text-[11px] text-slate-500">
                  {bi('Total OpEx ÷ Expected monthly units sold.', 'মোট পরিচালন খরচ ÷ মাসিক প্রত্যাশিত বিক্রয়।')}
                </p>
              </div>

              <div
                onClick={() => setAllocationMethod('revenue_percent')}
                className={`p-3 rounded-xl border cursor-pointer transition-all ${
                  allocationMethod === 'revenue_percent'
                    ? 'bg-emerald-50/70 border-emerald-500 ring-2 ring-emerald-500/20'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between font-bold text-slate-900 mb-1">
                  <span>{bi('Revenue % Model', 'আয়ের % মডেল')}</span>
                  {allocationMethod === 'revenue_percent' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                </div>
                <p className="text-[11px] text-slate-500">
                  {bi('Overhead as percentage of monthly turnover.', 'মাসিক আয়ের শতাংশ হিসাবে ওভারহেড।')}
                </p>
              </div>

              <div
                onClick={() => setAllocationMethod('manual')}
                className={`p-3 rounded-xl border cursor-pointer transition-all ${
                  allocationMethod === 'manual'
                    ? 'bg-emerald-50/70 border-emerald-500 ring-2 ring-emerald-500/20'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between font-bold text-slate-900 mb-1">
                  <span>{bi('Manual Fixed (৳/pc)', 'নির্দিষ্ট হার (৳/পিস)')}</span>
                  {allocationMethod === 'manual' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                </div>
                <p className="text-[11px] text-slate-500">
                  {bi('Enter an explicit overhead allocation per item.', 'প্রতি পণ্যের জন্য নির্দিষ্ট ওভারহেড লিখুন।')}
                </p>
              </div>
            </div>

            {/* Manual OpEx input if manual is selected */}
            {allocationMethod === 'manual' && (
              <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-xl text-xs space-y-2">
                <label className="block font-bold text-amber-900">
                  {bi('Manual Operating Expense Allocated Per Unit (৳)', 'প্রতি ইউনিট বণ্টিত পরিচালন খরচ (৳)')}
                </label>
                <input
                  type="number"
                  min="0"
                  value={manualOpExPerUnit}
                  onChange={e => setManualOpExPerUnit(Math.max(0, Number(e.target.value) || 0))}
                  className="w-36 p-2 bg-white border border-amber-300 rounded-lg font-mono-num font-bold text-slate-900"
                />
                <p className="text-[11px] text-amber-800">
                  {bi('This fixed amount covers general shop rent, electric bills, and staff overhead per piece.', 'এই নির্দিষ্ট পরিমাণ দোকানের ভাড়া, বিদ্যুৎ বিল ও কর্মচারী খরচ প্রতি পিসে যুক্ত করে।')}
                </p>
              </div>
            )}

            {/* Expandable Monthly Budget Editor */}
            {showBudgetEditor && (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3 text-xs">
                <div className="flex items-center justify-between border-b pb-2">
                  <span className="font-bold text-slate-800">{bi('Shop Monthly Budget Inputs', 'দোকানের মাসিক বাজেট তথ্য')}</span>
                  <span className="text-[11px] font-mono font-bold text-emerald-700">
                    {bi('Total', 'মোট')}:{' '}
                    {formatMoney(
                      monthlyBudget.shopRent +
                        monthlyBudget.electricity +
                        monthlyBudget.staffSalaries +
                        monthlyBudget.internetAndMobile +
                        monthlyBudget.transportGeneral +
                        monthlyBudget.packagingGeneral +
                        monthlyBudget.maintenance +
                        monthlyBudget.otherExpenses
                    )}
                    /{bi('month', 'মাস')}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">{bi('Shop Rent (৳)', 'দোকান ভাড়া (৳)')}</label>
                    <input
                      type="number"
                      value={monthlyBudget.shopRent}
                      onChange={e => setMonthlyBudget(b => ({ ...b, shopRent: Number(e.target.value) || 0 }))}
                      className="w-full p-1.5 border border-slate-200 rounded-lg bg-white font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">{bi('Electricity (৳)', 'বিদ্যুৎ বিল (৳)')}</label>
                    <input
                      type="number"
                      value={monthlyBudget.electricity}
                      onChange={e => setMonthlyBudget(b => ({ ...b, electricity: Number(e.target.value) || 0 }))}
                      className="w-full p-1.5 border border-slate-200 rounded-lg bg-white font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">{bi('Staff Salaries (৳)', 'কর্মচারী বেতন (৳)')}</label>
                    <input
                      type="number"
                      value={monthlyBudget.staffSalaries}
                      onChange={e => setMonthlyBudget(b => ({ ...b, staffSalaries: Number(e.target.value) || 0 }))}
                      className="w-full p-1.5 border border-slate-200 rounded-lg bg-white font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">{bi('Internet & Phone (৳)', 'ইন্টারনেট ও ফোন (৳)')}</label>
                    <input
                      type="number"
                      value={monthlyBudget.internetAndMobile}
                      onChange={e => setMonthlyBudget(b => ({ ...b, internetAndMobile: Number(e.target.value) || 0 }))}
                      className="w-full p-1.5 border border-slate-200 rounded-lg bg-white font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">{bi('Maintenance (৳)', 'রক্ষণাবেক্ষণ (৳)')}</label>
                    <input
                      type="number"
                      value={monthlyBudget.maintenance}
                      onChange={e => setMonthlyBudget(b => ({ ...b, maintenance: Number(e.target.value) || 0 }))}
                      className="w-full p-1.5 border border-slate-200 rounded-lg bg-white font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">{bi('Other OpEx (৳)', 'অন্যান্য পরিচালন খরচ (৳)')}</label>
                    <input
                      type="number"
                      value={monthlyBudget.otherExpenses}
                      onChange={e => setMonthlyBudget(b => ({ ...b, otherExpenses: Number(e.target.value) || 0 }))}
                      className="w-full p-1.5 border border-slate-200 rounded-lg bg-white font-mono-num"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="text-[10px] text-slate-500 block mb-0.5">{bi('Expected Monthly Units Sold', 'প্রত্যাশিত মাসিক বিক্রিত ইউনিট')}</label>
                    <input
                      type="number"
                      value={monthlyBudget.expectedMonthlyUnitsSold}
                      onChange={e => setMonthlyBudget(b => ({ ...b, expectedMonthlyUnitsSold: Math.max(1, Number(e.target.value) || 1) }))}
                      className="w-full p-1.5 border border-slate-200 rounded-lg bg-white font-mono-num font-bold"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="p-3 bg-emerald-50/60 border border-emerald-200 rounded-xl flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="text-slate-700">
                  {bi('Allocated Shop Overhead', 'বণ্টিত দোকান ওভারহেড')}: <strong>{formatMoney(costingSheet.allocatedOpExPerUnit)}/{bi('piece', 'পিস')}</strong>
                </span>
              </div>
              <span className="text-[11px] text-emerald-800 font-medium">
                {bi('Zero Double-Counting', 'দ্বিগুণ হিসাব মুক্ত')}
              </span>
            </div>
          </div>

          {/* Section 4: Profit Strategy & Target Margin */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="pb-2 border-b border-slate-100">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Coins className="w-4 h-4 text-emerald-600" />
                <span>{bi('4. Desired Profit Strategy & Selling Fees', '৪. প্রত্যাশিত মুনাফা কৌশল ও বিক্রয় ফি')}</span>
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {bi('Set fair profit without confusing Markup % with true Profit Margin %.', 'মার্কআপ % এবং প্রকৃত মুনাফা মার্জিন %-এর বিভ্রান্তি ছাড়াই ন্যায্য লাভ নির্ধারণ করুন।')}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('Profit Mode', 'মুনাফার ধরন')}</label>
                <select
                  value={profitMethod}
                  onChange={e => setProfitMethod(e.target.value as any)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                >
                  <option value="margin_percentage">{bi('Profit Margin % on Price', 'বিক্রয়মূল্যে মুনাফা মার্জিন %')}</option>
                  <option value="markup_percentage">{bi('Markup % on Total Cost', 'মোট খরচের উপর মার্কআপ %')}</option>
                  <option value="fixed_amount">{bi('Fixed Profit (৳ / piece)', 'নির্দিষ্ট মুনাফা (৳ / পিস)')}</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {profitMethod === 'fixed_amount' ? bi('Profit Amount (৳)', 'মুনাফার পরিমাণ (৳)') : bi('Profit Rate (%)', 'মুনাফার হার (%)')}
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-slate-400 font-bold">
                    {profitMethod === 'fixed_amount' ? '৳' : '%'}
                  </span>
                  <input
                    type="number"
                    min="0"
                    max={profitMethod === 'margin_percentage' ? 95 : 1000}
                    value={profitValue}
                    onChange={e => setProfitValue(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono-num font-bold text-sm text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('VAT / Tax Rate (%)', 'ভ্যাট / করের হার (%)')}</label>
                <input
                  type="number"
                  min="0"
                  max="50"
                  value={vatRate}
                  onChange={e => setVatRate(Number(e.target.value) || 0)}
                  placeholder="0"
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono-num text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
            </div>

            {/* Formula explanation note */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-slate-800">
                <Info className="w-3.5 h-3.5 text-blue-600" />
                <span>{bi('Pricing Formula In Use:', 'ব্যবহৃত মূল্য সূত্র:')}</span>
              </div>
              {profitMethod === 'margin_percentage' ? (
                <p className="text-[11px] font-mono text-emerald-800 bg-white p-1.5 rounded border border-slate-200">
                  {bi('Selling Price', 'বিক্রয়মূল্য')} = {bi('Total Unit Cost', 'মোট একক খরচ')} ({formatMoney(costingSheet.totalUnitCost)}) ÷ (1 - {formatNum(profitValue)}%) = {formatMoney(costingSheet.preTaxSellingPrice)}
                </p>
              ) : profitMethod === 'markup_percentage' ? (
                <p className="text-[11px] font-mono text-emerald-800 bg-white p-1.5 rounded border border-slate-200">
                  {bi('Selling Price', 'বিক্রয়মূল্য')} = {bi('Total Unit Cost', 'মোট একক খরচ')} ({formatMoney(costingSheet.totalUnitCost)}) × (1 + {formatNum(profitValue)}%) = {formatMoney(costingSheet.preTaxSellingPrice)}
                </p>
              ) : (
                <p className="text-[11px] font-mono text-emerald-800 bg-white p-1.5 rounded border border-slate-200">
                  {bi('Selling Price', 'বিক্রয়মূল্য')} = {bi('Total Unit Cost', 'মোট একক খরচ')} ({formatMoney(costingSheet.totalUnitCost)}) + {bi('Desired Profit', 'প্রত্যাশিত মুনাফা')} ({formatMoney(profitValue)}) = {formatMoney(costingSheet.preTaxSellingPrice)}
                </p>
              )}
            </div>
          </div>

          {/* Section 5: Market Comparison & Planned Selling Price */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="pb-2 border-b border-slate-100">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Scale className="w-4 h-4 text-emerald-600" />
                <span>{bi('5. Local Market & Competitor Comparison', '৫. স্থানীয় বাজার ও প্রতিযোগী তুলনা')}</span>
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {bi('Benchmark against local market and test your own planned selling price.', 'স্থানীয় বাজারের সাথে তুলনা করুন এবং আপনার পরিকল্পিত বিক্রয়মূল্য যাচাই করুন।')}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('Local Market Price (৳)', 'স্থানীয় বাজার মূল্য (৳)')}</label>
                <input
                  type="number"
                  min="0"
                  value={localMarketPrice}
                  onChange={e => setLocalMarketPrice(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder={bi('e.g. 750', 'যেমন: ৭৫০')}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono-num text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('Competitor Price (৳)', 'প্রতিযোগী মূল্য (৳)')}</label>
                <input
                  type="number"
                  min="0"
                  value={competitorPrice}
                  onChange={e => setCompetitorPrice(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder={bi('e.g. 800', 'যেমন: ৮০০')}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono-num text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {bi('Your Planned Price (৳)', 'আপনার পরিকল্পিত মূল্য (৳)')} <span className="text-slate-400 font-normal">({bi('Optional Override', 'ঐচ্ছিক')})</span>
                </label>
                <input
                  type="number"
                  min="0"
                  value={plannedSellingPrice}
                  onChange={e => setPlannedSellingPrice(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder={`${bi('Recommended', 'প্রস্তাবিত')}: ${formatMoney(costingSheet.recommendedSellingPrice)}`}
                  className={`w-full p-2.5 border rounded-xl font-mono-num font-bold text-sm focus:outline-none ${
                    comparison.isLossMaking
                      ? 'bg-rose-50 border-rose-300 text-rose-800'
                      : 'bg-emerald-50/50 border-emerald-300 text-emerald-900'
                  }`}
                />
              </div>
            </div>

            {/* Comparison Feedback Alert */}
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                comparison.isLossMaking
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : comparison.status === 'competitive'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              {comparison.isLossMaking ? (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <span className="font-bold block">
                  {comparison.isLossMaking ? bi('LOSS-MAKING SALE WARNING', 'লোকসানে বিক্রয়ের সতর্কতা') : bi('Market Competitiveness Analysis', 'বাজার প্রতিযোগিতা বিশ্লেষণ')}
                </span>
                <p className="text-[11px] leading-relaxed">{comparison.summary}</p>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Real-Time Cost & Selling Price Summary Card */}
        <div className="min-[1200px]:col-span-5 min-w-0 space-y-5">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-md p-5 sm:p-6 min-[1200px]:sticky min-[1200px]:top-20 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block">
                  {bi('Fair Price Breakdown', 'ন্যায্য মূল্য বিশ্লেষণ')}
                </span>
                <h3 className="text-base font-extrabold text-slate-900 truncate">
                  {productName || bi('Costing Sheet', 'কস্টিং শীট')}
                </h3>
              </div>
              <span className="px-2.5 py-1 rounded-full text-xs font-bold capitalize bg-slate-100 text-slate-800 border border-slate-200">
                {tierLabel(qualityTier)} {bi('Grade', 'গ্রেড')}
              </span>
            </div>

            {/* Recommended Selling Price Hero Card */}
            <div className="p-5 rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white shadow-lg shadow-emerald-700/20 text-center space-y-1">
              <span className="text-[11px] uppercase tracking-wider text-emerald-100 font-semibold block">
                {bi('Recommended Fair Selling Price', 'প্রস্তাবিত ন্যায্য বিক্রয়মূল্য')}
              </span>
              <div className="text-3xl sm:text-4xl font-extrabold font-mono-num tracking-tight">
                {formatMoney(costingSheet.recommendedSellingPrice)}
              </div>
              <span className="text-xs text-emerald-100/90 block">
                {bi(
                  `Includes all landed costs, shop rent/salary overhead + ${profitValue}% desired profit`,
                  `সকল ল্যান্ডেড ব্যয়, দোকানের ভাড়া/বেতন ওভারহেড + ${formatNum(profitValue)}% প্রত্যাশিত মুনাফা অন্তর্ভুক্ত`
                )}
              </span>
            </div>

            {/* Cost Breakdown Waterfall */}
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-100 text-slate-600">
                <span>{bi('1. Supplier Base Purchase Cost:', '১. সরবরাহকারীর মূল ক্রয়মূল্য:')}</span>
                <span className="font-mono-num font-semibold text-slate-800">
                  {formatMoney(costingSheet.unitPurchasePrice)}
                </span>
              </div>

              <div className="flex justify-between py-1.5 border-b border-slate-100 text-slate-600">
                <span>{bi('2. Direct Costs (Transport/Loading/Tags):', '২. প্রত্যক্ষ খরচ (পরিবহন/লোডিং/ট্যাগ):')}</span>
                <span className="font-mono-num font-semibold text-slate-800">
                  +{formatMoney(costingSheet.landedCostPerUnit - costingSheet.unitPurchasePrice)}
                </span>
              </div>

              <div className="flex justify-between py-2 bg-slate-50 px-2.5 rounded-lg text-slate-800 font-semibold">
                <span>{bi('Landed Cost Per Unit:', 'প্রতি ইউনিট ল্যান্ডেড ব্যয়:')}</span>
                <span className="font-mono-num text-emerald-800">
                  {formatMoney(costingSheet.landedCostPerUnit)}
                </span>
              </div>

              <div className="flex justify-between py-1.5 border-b border-slate-100 text-slate-600">
                <span>{bi('3. Allocated Monthly Shop Overhead:', '৩. বণ্টিত মাসিক দোকান ওভারহেড:')}</span>
                <span className="font-mono-num font-semibold text-slate-800">
                  +{formatMoney(costingSheet.allocatedOpExPerUnit)}
                </span>
              </div>

              {/* Total Unit Cost (Break-even) */}
              <div className="flex justify-between py-2.5 bg-amber-50/80 border border-amber-200 px-3 rounded-xl text-amber-900 font-bold">
                <div>
                  <span className="block">{bi('Total Unit Cost (Break-even):', 'মোট একক খরচ (ব্রেক-ইভেন):')}</span>
                  <span className="text-[10px] text-amber-700 font-normal">
                    {bi('Minimum safe floor. Selling below this causes a loss.', 'সর্বনিম্ন নিরাপদ সীমা। এর নিচে বিক্রি করলে লোকসান হবে।')}
                  </span>
                </div>
                <span className="text-sm font-mono-num text-amber-950">
                  {formatMoney(costingSheet.totalUnitCost)}
                </span>
              </div>

              <div className="flex justify-between py-1.5 border-b border-slate-100 text-emerald-700 font-medium">
                <span>{bi('4. Desired Net Profit / Piece:', '৪. প্রত্যাশিত নিট মুনাফা / পিস:')}</span>
                <span className="font-mono-num font-bold">
                  +{formatMoney(costingSheet.desiredProfitPerUnit)}
                </span>
              </div>

              {costingSheet.vatAmount > 0 && (
                <div className="flex justify-between py-1.5 border-b border-slate-100 text-slate-600">
                  <span>{bi('5. VAT / Tax', '৫. ভ্যাট / কর')} ({formatNum(costingSheet.vatRate)}%):</span>
                  <span className="font-mono-num">
                    +{formatMoney(costingSheet.vatAmount)}
                  </span>
                </div>
              )}
            </div>

            {/* Discount Protection Gauge */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2 text-xs">
              <div className="flex items-center justify-between font-bold text-slate-900">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span>{bi('Discount Protection Threshold', 'ছাড় সুরক্ষা সীমা')}</span>
                </span>
                <span className="font-mono-num text-rose-700 font-bold">
                  {bi('Max', 'সর্বোচ্চ')}: {formatNum(costingSheet.maxDiscountPercent)}%
                </span>
              </div>
              <div className="flex justify-between text-[11px] text-slate-500">
                <span>{bi('Minimum Safe Selling Price:', 'সর্বনিম্ন নিরাপদ বিক্রয়মূল্য:')}</span>
                <strong className="text-slate-800 font-mono-num">{formatMoney(costingSheet.minSafeSellingPrice)}</strong>
              </div>
              <p className="text-[10px] text-slate-500 leading-tight">
                {bi(
                  `Staff and sellers cannot offer discounts that reduce the price below ৳${costingSheet.minSafeSellingPrice} without Admin approval.`,
                  `অ্যাডমিনের অনুমোদন ছাড়া কর্মীরা ${formatMoney(costingSheet.minSafeSellingPrice)}-এর নিচে দাম কমিয়ে ছাড় দিতে পারবেন না।`
                )}
              </p>
            </div>

            {/* Actions Buttons */}
            <div className="space-y-2 pt-2">
              {isAdmin && (
                <button
                  type="button"
                  disabled={isSavingProduct}
                  onClick={handleSaveToCatalog}
                  className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 active:scale-[0.98] text-white rounded-xl text-xs sm:text-sm font-bold shadow-md shadow-emerald-700/20 transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <Save className="w-4 h-4" />
                  <span>{isSavingProduct ? bi('Saving...', 'সংরক্ষণ হচ্ছে...') : bi('Apply & Save to Product Catalog', 'প্রয়োগ ও পণ্য ক্যাটালগে সংরক্ষণ')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handlePrintCostingSheet}
                className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold border border-slate-200 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4 text-slate-600" />
                <span>{bi('Print Costing Calculation Report', 'ব্যয় হিসাব রিপোর্ট প্রিন্ট করুন')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
