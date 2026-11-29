import { BelowFloorApprovalInput, BelowFloorViolation, Product, SaleItem } from '../types';

export function buildCartLineKey(item: Pick<SaleItem, 'productId' | 'variantId' | 'comboInstanceId'>): string {
  return `${item.productId}::${item.variantId || 'default'}::${item.comboInstanceId || 'std'}`;
}

/**
 * Evaluates every standalone cart line item independently against `Product.minSalePrice`.
 * Combo component rows (`comboOfferId` or `isFreeItem`) are governed by Combo Offer pricing
 * and excluded here to avoid false positives on pro-rated bundle splits.
 */
export function detectBelowFloorItems(
  items: SaleItem[],
  products: Product[]
): BelowFloorViolation[] {
  const productMap = new Map<string, Product>();
  products.forEach(p => productMap.set(p.id, p));

  const violations: BelowFloorViolation[] = [];

  items.forEach(item => {
    if (item.comboOfferId || item.isFreeItem) return;
    const prod = productMap.get(item.productId);
    if (!prod) return;

    const minSafePrice = Number(prod.minSalePrice || 0);
    if (minSafePrice <= 0) return;

    const qty = Math.max(1, Number(item.quantity || 1));
    const lineTotal = Number(item.total || 0);
    const actualUnitPrice = lineTotal / qty;

    // 0.01 BDT tolerance handles floating point rounding cleanly
    if (actualUnitPrice < minSafePrice - 0.01) {
      const shortfallPerUnit = Math.max(0, minSafePrice - actualUnitPrice);
      violations.push({
        lineKey: buildCartLineKey(item),
        productId: item.productId,
        variantId: item.variantId,
        productName: item.productName || prod.name,
        variantDetails: item.variantDetails,
        quantity: qty,
        configuredSalePrice: Number(prod.salePrice || item.unitPrice || 0),
        minSafePrice,
        actualUnitPrice: Math.round(actualUnitPrice * 100) / 100,
        discountAmount: Number(item.discount || 0),
        shortfallPerUnit: Math.round(shortfallPerUnit * 100) / 100,
        shortfallTotal: Math.round(shortfallPerUnit * qty * 100) / 100,
      });
    }
  });

  return violations;
}

export function resetViolatedItemsToSafePrice(
  items: SaleItem[],
  products: Product[]
): SaleItem[] {
  const productMap = new Map<string, Product>();
  products.forEach(p => productMap.set(p.id, p));

  return items.map(item => {
    if (item.comboOfferId || item.isFreeItem) return item;
    const prod = productMap.get(item.productId);
    if (!prod) return item;

    const minSafePrice = Number(prod.minSalePrice || 0);
    if (minSafePrice <= 0) return item;

    const qty = Math.max(1, Number(item.quantity || 1));
    const actualUnitPrice = Number(item.total || 0) / qty;
    if (actualUnitPrice >= minSafePrice - 0.01) return item;

    const currentUnitPrice = Number(item.unitPrice || 0);
    if (currentUnitPrice >= minSafePrice) {
      // Price itself is >= floor; discount pushed net price below floor -> clamp discount
      const maxAllowedDiscount = Math.max(0, Math.round((currentUnitPrice - minSafePrice) * qty * 100) / 100);
      const nextDiscount = Math.min(Number(item.discount || 0), maxAllowedDiscount);
      const nextTotal = Math.round((currentUnitPrice * qty - nextDiscount) * 100) / 100;
      return {
        ...item,
        discount: nextDiscount,
        total: Math.max(minSafePrice * qty, nextTotal),
      };
    }

    // Unit price itself was lowered below floor -> restore unitPrice to minSafePrice and clear discount
    return {
      ...item,
      unitPrice: minSafePrice,
      discount: 0,
      total: Math.round(minSafePrice * qty * 100) / 100,
    };
  });
}

export function buildApprovalPayloads(
  violations: BelowFloorViolation[],
  reasonForApproval: string
): BelowFloorApprovalInput[] {
  const cleanReason = reasonForApproval.trim();
  return violations.map(v => ({
    productId: v.productId,
    variantId: v.variantId,
    productName: v.productName,
    originalMinSafePrice: v.minSafePrice,
    actualSellingPrice: v.actualUnitPrice,
    quantity: v.quantity,
    discountAmount: v.discountAmount,
    reasonForApproval: cleanReason,
  }));
}
