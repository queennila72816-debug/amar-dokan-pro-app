import QRCode from 'qrcode';
import {
  BluetoothLabelCalibration,
  BluetoothPaperWidthMm,
  Branch,
  InstallmentAgreement,
  LabelConfig,
  Sale,
  ShopSettings,
} from '../types';
import { resolveBusinessProfile } from '../config/appIdentity';
import { buildProductQrPayload, generateBarcodeSvgElements } from './barcodeGenerator';
import {
  concatUint8Arrays,
  ESC,
  encodeMonochromeBitmapToEscPos,
  getThermalHeadDots,
  GS,
  LF,
  resolveThermalLabelDimensionsMm,
  ThermalLabelPrintItem,
} from './thermalCommandBuilder';

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for thermal rasterization.'));
    img.src = src;
  });
}

function canvasToMonochromePixels(
  canvas: HTMLCanvasElement,
  threshold = 165
): Uint8Array {
  const ctx = canvas.getContext('2d');
  if (!ctx) return new Uint8Array(0);
  const { width, height } = canvas;
  const imgData = ctx.getImageData(0, 0, width, height);
  const rgba = imgData.data;
  const pixels = new Uint8Array(width * height);

  for (let i = 0; i < width * height; i += 1) {
    const idx = i * 4;
    const alpha = rgba[idx + 3];
    if (alpha < 64) {
      pixels[i] = 0; // transparent -> white paper
      continue;
    }
    const luminance = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
    pixels[i] = luminance < threshold ? 1 : 0;
  }
  return pixels;
}

/**
 * Converts a business logo image (data URL or CORS-safe URL) into monochrome ESC/POS GS v 0 bytes.
 */
export async function rasterizeLogoToEscPos(
  logoSrc: string,
  paperWidthMm: BluetoothPaperWidthMm
): Promise<Uint8Array | null> {
  if (!logoSrc || typeof document === 'undefined') return null;
  try {
    const img = await loadImageElement(logoSrc);
    const maxWidth = paperWidthMm === 58 ? 200 : 280;
    const maxHeight = 96;
    const scale = Math.min(maxWidth / (img.width || maxWidth), maxHeight / (img.height || maxHeight), 1);
    const w = Math.max(32, Math.round((img.width || 120) * scale));
    const h = Math.max(24, Math.round((img.height || 60) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const pixels = canvasToMonochromePixels(canvas, 175);
    return encodeMonochromeBitmapToEscPos(pixels, w, h, 96);
  } catch {
    return null;
  }
}

function drawCanvasBarcode(
  ctx: CanvasRenderingContext2D,
  code: string,
  format: 'CODE128' | 'EAN13',
  x: number,
  y: number,
  width: number,
  height: number
): void {
  const res = generateBarcodeSvgElements(code, width, height, '#000000', format);
  ctx.fillStyle = '#000000';
  for (const r of res.rects) {
    ctx.fillRect(Math.round(x + r.x), Math.round(y + r.y), Math.max(1, Math.round(r.width)), Math.round(r.height));
  }
}

function drawCanvasQrCode(
  ctx: CanvasRenderingContext2D,
  payload: string,
  x: number,
  y: number,
  targetSize: number
): void {
  const qr = QRCode.create(payload || '000000', { errorCorrectionLevel: 'M' });
  const count = qr.modules.size;
  const cell = Math.max(2, Math.floor(targetSize / count));
  const actualSize = cell * count;
  const startX = Math.round(x + (targetSize - actualSize) / 2);
  const startY = Math.round(y + (targetSize - actualSize) / 2);

  ctx.fillStyle = '#000000';
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.modules.get(row, col)) {
        ctx.fillRect(startX + col * cell, startY + row * cell, cell, cell);
      }
    }
  }
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function formatMoneyBdt(amount: number, currency: string): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = safe.toLocaleString('en-US', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  if (!currency || currency.includes('BDT') || currency.includes('৳')) {
    return `৳${formatted}`;
  }
  const sym = currency.replace(/\s*\(.*?\)/g, '').trim() || '৳';
  return `${sym} ${formatted}`;
}

/**
 * Renders an entire thermal invoice onto a high-DPI monochrome canvas (supporting Bengali, ৳, store logo,
 * variants, discounts, taxes, payments, and Code128 barcode) and converts it into ESC/POS raster bytes.
 */
export async function rasterizeInvoiceToEscPos(
  sale: Sale,
  settings: ShopSettings,
  branch: Branch | undefined,
  options: {
    paperWidthMm: BluetoothPaperWidthMm;
    autoCut: boolean;
    copies: number;
    includeLogo?: boolean;
    logoSrc?: string;
    includeInvoiceBarcode?: boolean;
    installmentAgreement?: InstallmentAgreement | null;
  }
): Promise<Uint8Array> {
  const width = getThermalHeadDots(options.paperWidthMm);
  const pad = options.paperWidthMm === 58 ? 8 : 12;
  const innerWidth = width - pad * 2;
  const is58 = options.paperWidthMm === 58;
  const bodyFontSize = is58 ? 19 : 22;
  const smallFontSize = is58 ? 16 : 19;
  const titleFontSize = is58 ? 26 : 30;
  const lineGap = is58 ? 24 : 28;
  const smallGap = is58 ? 21 : 24;
  const fontFamily = '"Noto Sans Bengali", "Hind Siliguri", system-ui, -apple-system, sans-serif';

  const biz = resolveBusinessProfile(settings, branch);
  const currency = settings.currency || 'BDT (৳)';

  let logoImg: HTMLImageElement | null = null;
  if (options.includeLogo && options.logoSrc) {
    try {
      logoImg = await loadImageElement(options.logoSrc);
    } catch {
      logoImg = null;
    }
  }

  // First pass on scratch canvas to compute exact required height
  const scratch = document.createElement('canvas');
  scratch.width = width;
  scratch.height = 3200;
  const ctx = scratch.getContext('2d');
  if (!ctx) return new Uint8Array(0);

  const renderContent = (c: CanvasRenderingContext2D, measureOnly: boolean): number => {
    if (!measureOnly) {
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, c.canvas.width, c.canvas.height);
      c.fillStyle = '#000000';
      c.textBaseline = 'top';
    }

    let y = 10;

    if (logoImg) {
      const maxW = is58 ? 170 : 240;
      const maxH = 84;
      const scale = Math.min(maxW / (logoImg.width || maxW), maxH / (logoImg.height || maxH), 1);
      const drawW = Math.round((logoImg.width || 100) * scale);
      const drawH = Math.round((logoImg.height || 50) * scale);
      if (!measureOnly) {
        c.drawImage(logoImg, Math.round((width - drawW) / 2), y, drawW, drawH);
      }
      y += drawH + 8;
    }

    const drawCentered = (text: string, size: number, bold: boolean, gap: number) => {
      c.font = `${bold ? '700' : '500'} ${size}px ${fontFamily}`;
      const lines = wrapCanvasText(c, text, innerWidth);
      for (const l of lines) {
        if (!measureOnly) {
          c.textAlign = 'center';
          c.fillText(l, width / 2, y);
        }
        y += gap;
      }
    };

    const drawRow = (left: string, right: string, size: number, bold: boolean, gap: number) => {
      c.font = `${bold ? '700' : '500'} ${size}px ${fontFamily}`;
      if (!measureOnly) {
        c.textAlign = 'left';
        c.fillText(left, pad, y);
        c.textAlign = 'right';
        c.fillText(right, width - pad, y);
      }
      y += gap;
    };

    const drawDivider = (thick = false) => {
      if (!measureOnly) {
        c.fillStyle = '#000000';
        if (thick) {
          c.fillRect(pad, y + 4, innerWidth, 3);
        } else {
          for (let dx = pad; dx < width - pad; dx += 10) {
            c.fillRect(dx, y + 4, 6, 2);
          }
        }
      }
      y += 12;
    };

    drawCentered(biz.shopName || 'PROTIVA Store', titleFontSize, true, titleFontSize + 6);
    if (biz.tagline) drawCentered(biz.tagline, smallFontSize, false, smallGap);
    if (biz.branchName) drawCentered(`Branch: ${biz.branchName}`, smallFontSize, true, smallGap);
    if (biz.address) drawCentered(biz.address, smallFontSize, false, smallGap);
    if (biz.mobile) drawCentered(`Tel: ${biz.mobile}`, smallFontSize, false, smallGap);
    if (biz.vatRegistrationNo) drawCentered(`VAT/TIN: ${biz.vatRegistrationNo}`, smallFontSize, false, smallGap);

    y += 4;
    drawDivider(true);

    drawRow(`Inv: ${sale.invoiceNumber}`, (sale.paymentMethod || 'cash').toUpperCase(), bodyFontSize, true, lineGap);
    const dt = new Date(sale.date);
    const dateStr = Number.isNaN(dt.getTime()) ? sale.date : dt.toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
    drawRow('Date:', dateStr, smallFontSize, false, smallGap);
    drawRow('Status:', (sale.status || 'paid').toUpperCase(), smallFontSize, true, smallGap);

    if (sale.customerName) {
      c.font = `500 ${smallFontSize}px ${fontFamily}`;
      for (const l of wrapCanvasText(c, `Customer: ${sale.customerName}`, innerWidth)) {
        if (!measureOnly) {
          c.textAlign = 'left';
          c.fillText(l, pad, y);
        }
        y += smallGap;
      }
    }
    if (sale.customerMobile) {
      drawRow('Phone:', sale.customerMobile, smallFontSize, false, smallGap);
    }

    drawDivider(false);
    drawRow('Item / Qty', 'Total', smallFontSize, true, smallGap);
    drawDivider(false);

    const comboSet = new Set((sale.comboPackages || []).map(p => p.instanceId));
    const regularItems = (sale.items || []).filter(it => !it.comboInstanceId || !comboSet.has(it.comboInstanceId));

    for (const pkg of sale.comboPackages || []) {
      c.font = `700 ${bodyFontSize}px ${fontFamily}`;
      for (const l of wrapCanvasText(c, `[Combo] ${pkg.offerName}`, innerWidth)) {
        if (!measureOnly) {
          c.textAlign = 'left';
          c.fillText(l, pad, y);
        }
        y += lineGap;
      }
      drawRow(
        `  ${pkg.quantity} × ${formatMoneyBdt(pkg.offerUnitPrice, currency)}`,
        formatMoneyBdt(pkg.lineTotal, currency),
        smallFontSize,
        false,
        smallGap
      );
      for (const child of pkg.components || []) {
        const desc = `  • ${child.productName}${child.variantDetails ? ` (${child.variantDetails})` : ''} ×${child.totalQty}`;
        c.font = `400 ${smallFontSize - 1}px ${fontFamily}`;
        for (const cl of wrapCanvasText(c, desc, innerWidth)) {
          if (!measureOnly) {
            c.textAlign = 'left';
            c.fillText(cl, pad, y);
          }
          y += smallGap - 2;
        }
      }
    }

    for (const item of regularItems) {
      const heading = `${item.productName}${item.variantDetails ? ` (${item.variantDetails})` : ''}`;
      c.font = `700 ${bodyFontSize}px ${fontFamily}`;
      for (const l of wrapCanvasText(c, heading, innerWidth)) {
        if (!measureOnly) {
          c.textAlign = 'left';
          c.fillText(l, pad, y);
        }
        y += lineGap;
      }
      drawRow(
        `  ${item.quantity} × ${formatMoneyBdt(item.unitPrice, currency)}`,
        formatMoneyBdt(item.total, currency),
        smallFontSize,
        false,
        smallGap
      );
      if ((item.discount || 0) > 0) {
        drawRow('  Item Disc:', `-${formatMoneyBdt(item.discount || 0, currency)}`, smallFontSize - 1, false, smallGap - 2);
      }
    }

    drawDivider(false);
    drawRow('Subtotal:', formatMoneyBdt(sale.subtotal, currency), bodyFontSize, false, lineGap);
    if ((sale.discount || 0) > 0) {
      drawRow('Discount:', `-${formatMoneyBdt(sale.discount, currency)}`, bodyFontSize, false, lineGap);
    }
    if ((sale.vatTaxAmount || 0) > 0) {
      drawRow('VAT / Tax:', formatMoneyBdt(sale.vatTaxAmount, currency), bodyFontSize, false, lineGap);
    }

    drawDivider(true);
    drawRow('GRAND TOTAL', formatMoneyBdt(sale.total, currency), bodyFontSize + 3, true, lineGap + 4);
    drawRow('Paid Amount:', formatMoneyBdt(sale.paid, currency), bodyFontSize, false, lineGap);
    if ((sale.due || 0) > 0) {
      drawRow('Due Amount:', formatMoneyBdt(sale.due, currency), bodyFontSize, true, lineGap);
    }

    if (options.installmentAgreement) {
      const agr = options.installmentAgreement;
      drawDivider(false);
      drawRow('Installment Plan', `${agr.durationMonths} Months`, smallFontSize, true, smallGap);
      drawRow('Down Payment:', formatMoneyBdt(agr.downPayment, currency), smallFontSize, false, smallGap);
      drawRow('Monthly:', formatMoneyBdt(agr.monthlyInstallment, currency), smallFontSize, false, smallGap);
    }

    if (sale.notes) {
      drawDivider(false);
      c.font = `400 ${smallFontSize}px ${fontFamily}`;
      for (const l of wrapCanvasText(c, `Note: ${sale.notes}`, innerWidth)) {
        if (!measureOnly) {
          c.textAlign = 'left';
          c.fillText(l, pad, y);
        }
        y += smallGap;
      }
    }

    if (options.includeInvoiceBarcode !== false && sale.invoiceNumber) {
      y += 6;
      const bcWidth = Math.min(innerWidth, is58 ? 300 : 380);
      const bcHeight = 46;
      if (!measureOnly) {
        drawCanvasBarcode(c, sale.invoiceNumber, 'CODE128', (width - bcWidth) / 2, y, bcWidth, bcHeight);
      }
      y += bcHeight + 6;
      drawCentered(sale.invoiceNumber, smallFontSize - 2, true, smallGap);
    }

    drawDivider(false);
    drawCentered('Thank you for shopping with us!', smallFontSize, true, smallGap);
    drawCentered(biz.shopName || 'PROTIVA', smallFontSize - 1, false, smallGap + 8);
    return y;
  };

  const finalHeight = Math.min(3200, Math.max(120, renderContent(ctx, true)));
  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = width;
  finalCanvas.height = finalHeight;
  const finalCtx = finalCanvas.getContext('2d');
  if (!finalCtx) return new Uint8Array(0);
  renderContent(finalCtx, false);

  const pixels = canvasToMonochromePixels(finalCanvas, 170);
  const rasterBytes = encodeMonochromeBitmapToEscPos(pixels, width, finalHeight, 128);
  const copies = Math.max(1, Math.min(10, Math.round(options.copies || 1)));
  const cutOrFeed = options.autoCut
    ? new Uint8Array([GS, 0x56, 0x42, 0x00])
    : new Uint8Array([ESC, 0x64, 0x03]);

  const singleCopy = concatUint8Arrays([
    new Uint8Array([ESC, 0x40]),
    rasterBytes,
    new Uint8Array([LF]),
    cutOrFeed,
  ]);

  const all: Uint8Array[] = [];
  for (let i = 0; i < copies; i += 1) {
    all.push(singleCopy);
  }
  return concatUint8Arrays(all);
}

/**
 * Renders product barcode/QR labels onto a monochrome thermal sticker canvas (matching 30x20, 40x30,
 * 50x25, 50x30, custom mm dimensions capped safely within head dots) and converts to ESC/POS GS v 0.
 */
export async function rasterizeLabelsToEscPos(
  items: ThermalLabelPrintItem[],
  config: LabelConfig,
  settings: ShopSettings,
  options: {
    paperWidthMm: BluetoothPaperWidthMm;
    autoCut: boolean;
    calibration: BluetoothLabelCalibration;
  }
): Promise<Uint8Array> {
  if (typeof document === 'undefined') return new Uint8Array(0);
  const { widthMm, heightMm } = resolveThermalLabelDimensionsMm(
    config.template,
    config.customWidthMm,
    config.customHeightMm
  );
  const headDots = getThermalHeadDots(options.paperWidthMm);
  const labelWidthPx = Math.min(headDots, Math.max(200, Math.round(widthMm * 8)));
  const labelHeightPx = Math.max(140, Math.round(heightMm * 8));
  const offsetX = Math.round((Number(options.calibration?.offsetXMm) || 0) * 8);
  const offsetY = Math.round((Number(options.calibration?.offsetYMm) || 0) * 8);
  const currency = settings.currency || 'BDT (৳)';
  const fontFamily = '"Noto Sans Bengali", system-ui, -apple-system, sans-serif';

  const parts: Uint8Array[] = [new Uint8Array([ESC, 0x40])];

  for (const item of items) {
    const canvas = document.createElement('canvas');
    canvas.width = labelWidthPx;
    canvas.height = labelHeightPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, labelWidthPx, labelHeightPx);
    ctx.fillStyle = '#000000';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'center';

    const cx = labelWidthPx / 2 + offsetX;
    let y = Math.max(4, 8 + offsetY);
    const padX = 10;
    const usableW = labelWidthPx - padX * 2;
    const isSmallTag = heightMm <= 22;

    if (config.showShopName) {
      ctx.font = `700 ${isSmallTag ? 13 : 15}px ${fontFamily}`;
      ctx.fillText((settings.shopName || 'PROTIVA').toUpperCase().slice(0, 28), cx, y, usableW);
      y += isSmallTag ? 16 : 19;
    }

    if (config.showProductName) {
      ctx.font = `700 ${isSmallTag ? 15 : 18}px ${fontFamily}`;
      ctx.fillText(item.productName.slice(0, 30), cx, y, usableW);
      y += isSmallTag ? 18 : 22;
    }

    if (config.showVariantDetails && item.variantDetails) {
      ctx.font = `700 ${isSmallTag ? 12 : 14}px monospace`;
      ctx.fillText(item.variantDetails.slice(0, 26), cx, y, usableW);
      y += isSmallTag ? 15 : 18;
    }

    const codeValue = item.barcode || item.sku || '000000';
    const bottomReserved = (config.showPrice || config.showSku ? 24 : 8) + (config.showBarcodeNumber !== false ? 16 : 4);
    const availH = Math.max(36, labelHeightPx - y - bottomReserved);

    if (config.barcodeFormat === 'QR') {
      const qrPayload =
        config.qrContentMode === 'barcode'
          ? codeValue
          : buildProductQrPayload(item.productId || item.sku, item.variantId, codeValue);
      const qrSize = Math.min(usableW - 12, availH + 8, 120);
      drawCanvasQrCode(ctx, qrPayload, cx - qrSize / 2, y, qrSize);
      y += qrSize + 4;
    } else {
      const bcH = Math.min(72, availH);
      const bcW = Math.min(usableW, labelWidthPx - 16);
      drawCanvasBarcode(
        ctx,
        codeValue,
        config.barcodeFormat === 'EAN13' ? 'EAN13' : 'CODE128',
        cx - bcW / 2,
        y,
        bcW,
        bcH
      );
      y += bcH + 3;
      if (config.showBarcodeNumber !== false) {
        ctx.font = `700 ${isSmallTag ? 12 : 14}px monospace`;
        ctx.fillText(codeValue, cx, y, usableW);
        y += 16;
      }
    }

    const footerY = Math.min(labelHeightPx - 22, Math.max(y, labelHeightPx - 24));
    ctx.font = `800 ${isSmallTag ? 15 : 17}px ${fontFamily}`;
    if (config.showPrice && config.showSku) {
      ctx.textAlign = 'left';
      ctx.fillText(formatMoneyBdt(item.price, currency), padX + offsetX, footerY, usableW * 0.48);
      ctx.textAlign = 'right';
      ctx.font = `600 ${isSmallTag ? 11 : 13}px monospace`;
      ctx.fillText(item.sku.slice(0, 14), labelWidthPx - padX + offsetX, footerY + 2, usableW * 0.48);
    } else if (config.showPrice) {
      ctx.textAlign = 'center';
      ctx.fillText(formatMoneyBdt(item.price, currency), cx, footerY, usableW);
    } else if (config.showSku) {
      ctx.textAlign = 'center';
      ctx.font = `600 ${isSmallTag ? 12 : 14}px monospace`;
      ctx.fillText(`SKU: ${item.sku}`, cx, footerY, usableW);
    }

    const pixels = canvasToMonochromePixels(canvas, 175);
    const singleTagBytes = encodeMonochromeBitmapToEscPos(pixels, labelWidthPx, labelHeightPx, 128);
    const copies = Math.max(1, Math.min(100, Math.round(item.copies || config.copiesPerItem || 1)));
    for (let c = 0; c < copies; c += 1) {
      parts.push(singleTagBytes, new Uint8Array([ESC, 0x64, 0x02]));
    }
  }

  if (options.autoCut) {
    parts.push(new Uint8Array([GS, 0x56, 0x42, 0x00]));
  } else {
    parts.push(new Uint8Array([ESC, 0x64, 0x02]));
  }

  return concatUint8Arrays(parts);
}
