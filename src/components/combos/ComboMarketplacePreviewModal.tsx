import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  Loader2,
  Minus,
  PackageCheck,
  Plus,
  ShoppingBag,
  X,
} from 'lucide-react';
import {
  Branch,
  ComboOffer,
  MarketplaceComboOrder,
  Product,
  ShopSettings,
} from '../../types';
import { resolveBusinessProfile } from '../../config/appIdentity';
import { comboOfferService } from '../../services/comboOfferService';
import { formatCurrency } from '../../utils/formatters';
import {
  buildAppPreviewComboLink,
  resolveComboMarketplaceQrUrl,
  resolvePosterProductItems,
} from '../../utils/comboPosterEngine';
import { useTranslation } from '../../i18n';

interface ComboMarketplacePreviewModalProps {
  offer: ComboOffer;
  products: Product[];
  settings: ShopSettings;
  activeBranch?: Branch | null;
  onClose: () => void;
  onSubmitOrder: (params: {
    offer: ComboOffer;
    comboQuantity: number;
    customerName: string;
    customerPhone: string;
    customerAddress: string;
    paymentMethod: MarketplaceComboOrder['paymentMethod'];
    notes?: string;
    orderSource: MarketplaceComboOrder['orderSource'];
    branchId?: string;
  }) => Promise<MarketplaceComboOrder>;
}

export const ComboMarketplacePreviewModal: React.FC<ComboMarketplacePreviewModalProps> = ({
  offer,
  products,
  settings,
  activeBranch,
  onClose,
  onSubmitOrder,
}) => {
  const { bi, formatMoney, formatNum, paymentLabel } = useTranslation();
  const biz = resolveBusinessProfile(settings, activeBranch);
  const resolvedItems = useMemo(
    () => resolvePosterProductItems(offer, products, offer.posterConfig?.posterProductImages),
    [offer, products]
  );

  const fulfillment = useMemo(
    () =>
      comboOfferService.checkOfferFulfillment(
        offer,
        products,
        1,
        offer.branchId && offer.branchId !== 'all' ? offer.branchId : activeBranch?.id
      ),
    [offer, products, activeBranch?.id]
  );

  const maxOrderQty = Math.max(0, fulfillment.maxCombos);
  const [comboQty, setComboQty] = useState(maxOrderQty > 0 ? 1 : 0);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [paymentMethod, setPaymentMethod] =
    useState<MarketplaceComboOrder['paymentMethod']>('cash_on_delivery');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [placedOrder, setPlacedOrder] = useState<MarketplaceComboOrder | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const qrResolved = useMemo(
    () => resolveComboMarketplaceQrUrl(offer, settings, offer.posterConfig?.customQrUrl),
    [offer, settings]
  );
  const shareUrl = qrResolved.url || buildAppPreviewComboLink(offer);

  useEffect(() => {
    if (!qrResolved.url) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(qrResolved.url, { width: 160, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [qrResolved.url]);

  const regularUnit = Number(offer.regularTotalPrice || 0);
  const finalUnit = Number(offer.finalComboPrice || 0);
  const savingsUnit = Math.max(0, regularUnit - finalUnit);
  const discPct = comboOfferService.calculateEquivalentDiscountPercent(regularUnit, finalUnit);

  const handleCopyShareUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setErrorMsg(bi('Copy failed — please copy URL manually.', 'কপি ব্যর্থ হয়েছে — অনুগ্রহ করে URL-টি ম্যানুয়ালি কপি করুন।'));
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (maxOrderQty <= 0) {
      setErrorMsg(bi('This combo offer is currently out of stock.', 'এই কম্বো অফারটি বর্তমানে স্টকে নেই।'));
      return;
    }
    if (comboQty < 1 || comboQty > maxOrderQty) {
      setErrorMsg(
        bi(
          `Quantity must be between 1 and ${maxOrderQty}.`,
          `পরিমাণ ১ থেকে ${formatNum(maxOrderQty)}-এর মধ্যে হতে হবে।`
        )
      );
      return;
    }
    if (!customerName.trim() || !customerPhone.trim() || !customerAddress.trim()) {
      setErrorMsg(
        bi(
          'Customer name, phone number, and delivery address are required.',
          'ক্রেতার নাম, ফোন নম্বর এবং ডেলিভারি ঠিকানা প্রয়োজন।'
        )
      );
      return;
    }

    setSubmitting(true);
    try {
      const order = await onSubmitOrder({
        offer,
        comboQuantity: comboQty,
        customerName,
        customerPhone,
        customerAddress,
        paymentMethod,
        notes,
        orderSource: 'online_storefront',
        branchId: offer.branchId && offer.branchId !== 'all' ? offer.branchId : activeBranch?.id,
      });
      setPlacedOrder(order);
    } catch (err: any) {
      setErrorMsg(err?.message || bi('Failed to place online combo order.', 'অনলাইন কম্বো অর্ডার জমা দিতে ব্যর্থ হয়েছে।'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-3 sm:p-5 overflow-y-auto"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[90dvh] my-auto flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-600 text-white flex items-center justify-center shrink-0">
              <Globe className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">
                {bi('Online Marketplace Storefront Preview', 'অনলাইন মার্কেটপ্লেস স্টোরফ্রন্ট প্রিভিউ')} — {biz.shopName}
              </h3>
              <p className="text-[11px] text-slate-500">
                {bi('Status:', 'অবস্থা:')}{' '}
                <strong className={offer.isPublishedOnline ? 'text-emerald-700' : 'text-amber-700'}>
                  {offer.isPublishedOnline
                    ? bi('Published Online', 'অনলাইনে প্রকাশিত')
                    : bi('Draft / Internal Storefront Preview', 'খসড়া / অভ্যন্তরীণ স্টোরফ্রন্ট প্রিভিউ')}
                </strong>
                {biz.branchName ? ` · ${bi('Branch:', 'শাখা:')} ${biz.branchName}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyShareUrl}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedLink ? bi('Copied!', 'কপি হয়েছে!') : bi('Copy Offer Link', 'অফার লিংক কপি')}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={bi('Close Online Preview', 'অনলাইন প্রিভিউ বন্ধ করুন')}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-12 gap-5 text-xs">
          {/* Left Showcase */}
          <div className="md:col-span-7 space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row gap-4 items-start">
              <div className="w-full sm:w-44 h-44 rounded-xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                {offer.image || offer.posterImageUrl ? (
                  <img
                    src={offer.image || offer.posterImageUrl}
                    alt={offer.name}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <ShoppingBag className="w-10 h-10 text-slate-300" />
                )}
              </div>

              <div className="flex-1 min-w-0 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-teal-700">
                  {offer.comboCategory || bi('Combo Offer', 'কম্বো অফার')}
                </div>
                <h4 className="text-lg font-extrabold text-slate-900">{offer.name}</h4>
                {offer.description && (
                  <p className="text-slate-600 leading-relaxed">{offer.description}</p>
                )}

                <div className="pt-1 flex flex-wrap items-baseline gap-2.5">
                  <span className="text-2xl font-black font-mono-num text-slate-900">
                    {formatMoney(finalUnit)}
                  </span>
                  {savingsUnit > 0 && (
                    <>
                      <span className="text-xs font-mono-num text-slate-400 line-through">
                        {formatMoney(regularUnit)}
                      </span>
                      <span className="text-xs font-bold text-emerald-700 font-mono-num">
                        {bi(`Save ${formatMoney(savingsUnit)} (${formatNum(discPct)}% OFF)`, `${formatMoney(savingsUnit)} সাশ্রয় (${formatNum(discPct)}% ছাড়)`)}
                      </span>
                    </>
                  )}
                </div>

                <div className="text-[11px] font-semibold">
                  {maxOrderQty > 0 ? (
                    <span className="text-emerald-700">
                      {bi(`In Stock · Up to ${maxOrderQty} combo pack(s) available`, `স্টকে আছে · সর্বোচ্চ ${formatNum(maxOrderQty)}টি কম্বো প্যাক উপলব্ধ`)}
                    </span>
                  ) : (
                    <span className="text-rose-600">{bi('Currently Out of Stock', 'বর্তমানে স্টকে নেই')}</span>
                  )}
                </div>
              </div>
            </div>

            {/* Included Products Breakdown */}
            <div className="space-y-2">
              <h5 className="font-bold text-slate-900">
                {bi(`Included Items (${resolvedItems.length})`, `অন্তর্ভুক্ত পণ্য (${formatNum(resolvedItems.length)})`)}
              </h5>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {resolvedItems.map(item => (
                  <div
                    key={item.itemKey}
                    className="p-2.5 rounded-xl border border-slate-200 bg-white flex items-center gap-2.5"
                  >
                    <div className="w-11 h-11 rounded-lg bg-slate-50 border border-slate-200 overflow-hidden flex items-center justify-center shrink-0">
                      {item.imageUrl ? (
                        <img
                          src={item.imageUrl}
                          alt={item.productName}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <span className="text-[9px] text-slate-400 font-bold">{bi('NO IMG', 'ছবি নেই')}</span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 truncate">
                        {formatNum(item.quantity)}× {item.productName}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {item.variantDetails || bi('Standard', 'স্ট্যান্ডার্ড')}
                      </div>
                      <div className="text-[10px] font-mono-num text-teal-700 font-bold">
                        {item.isFree ? bi('FREE ITEM', 'ফ্রি পণ্য') : formatMoney(item.lineRegularTotal)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {qrDataUrl && (
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-3">
                <img src={qrDataUrl} alt={bi('Combo QR Code', 'কম্বো QR কোড')} className="w-16 h-16 rounded-lg bg-white p-1 border" />
                <div className="min-w-0">
                  <div className="font-bold text-slate-800">{bi('Marketplace QR Link', 'মার্কেটপ্লেস QR লিংক')}</div>
                  <div className="text-[11px] text-slate-500 break-all">{shareUrl}</div>
                </div>
              </div>
            )}
          </div>

          {/* Right Order Submission Form */}
          <div className="md:col-span-5">
            {placedOrder ? (
              <div className="p-5 rounded-2xl border border-emerald-200 bg-emerald-50 space-y-3 text-center">
                <div className="w-12 h-12 rounded-full bg-emerald-600 text-white mx-auto flex items-center justify-center">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <h4 className="text-base font-extrabold text-emerald-950">
                  {bi('Online Order Submitted', 'অনলাইন অর্ডার জমা হয়েছে')}
                </h4>
                <p className="text-xs text-emerald-900">
                  {bi('Order', 'অর্ডার')} <strong className="font-mono">{placedOrder.orderNumber}</strong> —{' '}
                  <strong>{formatNum(placedOrder.comboQuantity)}× {placedOrder.comboOfferName}</strong>{' '}
                  {bi('has been recorded as Pending.', 'পেন্ডিং হিসেবে সংরক্ষণ করা হয়েছে।')}
                </p>
                <div className="p-3 rounded-xl bg-white border border-emerald-200 text-left space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-slate-500">{bi('Total Payable:', 'মোট প্রদেয়:')}</span>
                    <strong className="font-mono-num text-slate-900">
                      {formatMoney(placedOrder.totalAmount)}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">{bi('Stock Deducted Yet:', 'স্টক কাটা হয়েছে কিনা:')}</span>
                    <strong className="text-amber-700">{bi('No (Pending Admin Confirmation)', 'না (অ্যাডমিন নিশ্চিতকরণের অপেক্ষায়)')}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPlacedOrder(null)}
                  className="w-full py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer"
                >
                  {bi('Place Another Order', 'আরেকটি অর্ডার করুন')}
                </button>
              </div>
            ) : (
              <form
                onSubmit={handlePlaceOrder}
                className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3"
              >
                <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <PackageCheck className="w-4 h-4 text-teal-600" />
                  <span>{bi('Customer Checkout Form', 'ক্রেতা চেকআউট ফর্ম')}</span>
                </h4>

                {errorMsg && (
                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {bi(`Combo Quantity (Max ${maxOrderQty})`, `কম্বো পরিমাণ (সর্বোচ্চ ${formatNum(maxOrderQty)})`)}
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={comboQty <= 1}
                      onClick={() => setComboQty(q => Math.max(1, q - 1))}
                      className="w-8 h-8 rounded-lg border border-slate-300 bg-white flex items-center justify-center cursor-pointer disabled:opacity-40"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="number"
                      min={maxOrderQty > 0 ? 1 : 0}
                      max={maxOrderQty}
                      value={comboQty}
                      onChange={e =>
                        setComboQty(
                          Math.max(1, Math.min(maxOrderQty, Number(e.target.value) || 1))
                        )
                      }
                      className="w-20 text-center p-1.5 rounded-lg border border-slate-200 bg-white font-mono-num font-bold"
                    />
                    <button
                      type="button"
                      disabled={comboQty >= maxOrderQty}
                      onClick={() => setComboQty(q => Math.min(maxOrderQty, q + 1))}
                      className="w-8 h-8 rounded-lg border border-slate-300 bg-white flex items-center justify-center cursor-pointer disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {bi('Customer Name *', 'ক্রেতার নাম *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={e => setCustomerName(e.target.value)}
                    placeholder={bi('Full Name', 'পূর্ণ নাম')}
                    className="w-full p-2 rounded-lg border border-slate-200 bg-white"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {bi('Mobile Phone *', 'মোবাইল নম্বর *')}
                  </label>
                  <input
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={e => setCustomerPhone(e.target.value)}
                    placeholder="01XXXXXXXXX"
                    className="w-full p-2 rounded-lg border border-slate-200 bg-white font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {bi('Delivery Address *', 'ডেলিভারি ঠিকানা *')}
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={customerAddress}
                    onChange={e => setCustomerAddress(e.target.value)}
                    placeholder={bi('House, Road, Area, City', 'বাসা, রোড, এলাকা, শহর')}
                    className="w-full p-2 rounded-lg border border-slate-200 bg-white"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {bi('Payment Option', 'পেমেন্ট মাধ্যম')}
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={e =>
                      setPaymentMethod(
                        e.target.value as MarketplaceComboOrder['paymentMethod']
                      )
                    }
                    className="w-full p-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="cash_on_delivery">{bi('Cash on Delivery', 'ক্যাশ অন ডেলিভারি')}</option>
                    <option value="bkash">{paymentLabel('bkash')}</option>
                    <option value="nagad">{paymentLabel('nagad')}</option>
                    <option value="card">{paymentLabel('card')}</option>
                    <option value="bank">{paymentLabel('bank')}</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {bi('Order Note (Optional)', 'অর্ডার নোট (ঐচ্ছিক)')}
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    placeholder={bi('Preferred delivery window or note', 'পছন্দের ডেলিভারি সময় বা নোট')}
                    className="w-full p-2 rounded-lg border border-slate-200 bg-white"
                  />
                </div>

                <div className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between">
                  <span className="font-semibold text-slate-600">{bi('Total Payable', 'মোট প্রদেয়')}</span>
                  <span className="text-lg font-black font-mono-num text-teal-700">
                    {formatMoney(finalUnit * Math.max(0, comboQty))}
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={submitting || maxOrderQty <= 0}
                  className="w-full py-2.5 rounded-xl bg-[#101B3F] hover:bg-[#19295c] text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShoppingBag className="w-4 h-4" />}
                  <span>{submitting ? bi('Submitting...', 'জমা হচ্ছে...') : bi('Submit Combo Order', 'কম্বো অর্ডার জমা দিন')}</span>
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
