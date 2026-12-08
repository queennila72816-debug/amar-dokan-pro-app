import {
  BluetoothCharacterEncoding,
  BluetoothLabelCalibration,
  BluetoothPaperWidthMm,
  BluetoothPrinterProtocol,
  Branch,
  InstallmentAgreement,
  LabelConfig,
  LabelTemplateId,
  Sale,
  ShopSettings,
} from '../types';
import { resolveBusinessProfile } from '../config/appIdentity';
import { buildProductQrPayload } from './barcodeGenerator';

const textEncoder = new TextEncoder();

export interface ThermalLabelPrintItem {
  productId?: string;
  variantId?: string;
  productName: string;
  variantDetails?: string;
  sku: string;
  barcode: string;
  price: number;
  copies: number;
}

export interface ThermalInvoicePrintOptions {
  paperWidthMm: BluetoothPaperWidthMm;
  characterEncoding: BluetoothCharacterEncoding;
  autoCut: boolean;
  copies: number;
  includeLogo?: boolean;
  includeInvoiceBarcode?: boolean;
  logoEscPosBytes?: Uint8Array | null;
  installmentAgreement?: InstallmentAgreement | null;
}

export interface ThermalLabelPrintOptions {
  protocol: BluetoothPrinterProtocol;
  paperWidthMm: BluetoothPaperWidthMm;
  printDensity: number;
  printSpeed: number;
  characterEncoding: BluetoothCharacterEncoding;
  autoCut: boolean;
  calibration: BluetoothLabelCalibration;
}

// ==================== ESC/POS LOW-LEVEL CONSTANTS ====================

export const ESC = 0x1b;
export const GS = 0x1d;
export const LF = 0x0a;

export function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  let totalLength = 0;
  for (const chunk of chunks) {
    totalLength += chunk.length;
  }
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

export function getThermalColumns(paperWidthMm: BluetoothPaperWidthMm): number {
  return paperWidthMm === 58 ? 32 : 48;
}

export function getThermalHeadDots(paperWidthMm: BluetoothPaperWidthMm): number {
  // 203 DPI (~8 dots/mm): 58mm printable width = 384 dots, 80mm printable width = 576 dots
  return paperWidthMm === 58 ? 384 : 576;
}

export function resolveThermalLabelDimensionsMm(
  template: LabelTemplateId,
  customWidthMm?: number,
  customHeightMm?: number
): { widthMm: number; heightMm: number } {
  switch (template) {
    case '30x20':
      return { widthMm: 30, heightMm: 20 };
    case '40x30':
      return { widthMm: 40, heightMm: 30 };
    case '50x25':
      return { widthMm: 50, heightMm: 25 };
    case '50x30':
      return { widthMm: 50, heightMm: 30 };
    case 'custom':
      return {
        widthMm: Math.max(20, Math.min(100, Number(customWidthMm) || 40)),
        heightMm: Math.max(15, Math.min(100, Number(customHeightMm) || 30)),
      };
    case 'a4_sheet':
    default:
      // Single thermal sticker equivalent if user chooses Bluetooth thermal printing while on A4 preset
      return {
        widthMm: Math.max(30, Math.min(80, Number(customWidthMm) || 50)),
        heightMm: Math.max(20, Math.min(60, Number(customHeightMm) || 30)),
      };
  }
}

/**
 * Sanitizes text for printer firmware character sets.
 * In CP437/CP858/ISO-8859-1 mode, replaces Bengali Taka symbol ৳ with 'Tk '
 * and strips characters outside printable Latin range so thermal printers don't output garbage.
 */
export function sanitizeThermalText(
  input: string,
  encoding: BluetoothCharacterEncoding
): string {
  const raw = String(input ?? '');
  if (!raw) return '';
  const withCurrencyNormalized =
    encoding === 'utf8' || encoding === 'raster'
      ? raw
      : raw.replace(/৳\s*/g, 'Tk ');

  if (encoding === 'utf8' || encoding === 'raster') {
    return withCurrencyNormalized;
  }

  const maxChar = encoding === 'cp437' ? 0x7e : 0xff;
  let out = '';
  for (let i = 0; i < withCurrencyNormalized.length; i += 1) {
    const code = withCurrencyNormalized.charCodeAt(i);
    if (code === 0x0a || code === 0x0d || (code >= 0x20 && code <= maxChar)) {
      out += withCurrencyNormalized[i];
    } else if (code > maxChar) {
      // Keep simple ASCII fallback placeholder only if whole string would become empty
      out += '';
    }
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

export function encodeThermalString(
  input: string,
  encoding: BluetoothCharacterEncoding
): Uint8Array {
  const sanitized = sanitizeThermalText(input, encoding);
  if (encoding === 'utf8' || encoding === 'raster') {
    return textEncoder.encode(sanitized);
  }
  const bytes = new Uint8Array(sanitized.length);
  for (let i = 0; i < sanitized.length; i += 1) {
    bytes[i] = sanitized.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function escPosCodepageCommand(encoding: BluetoothCharacterEncoding): Uint8Array {
  // ESC t n: 0 = PC437, 19 = PC858 (Euro), 16 = WPC1252, 0 for utf8 passthrough fallback
  const page = encoding === 'cp858' ? 19 : encoding === 'iso88591' ? 16 : 0;
  return new Uint8Array([ESC, 0x74, page]);
}

function escPosAlign(align: 'left' | 'center' | 'right'): Uint8Array {
  const code = align === 'center' ? 1 : align === 'right' ? 2 : 0;
  return new Uint8Array([ESC, 0x61, code]);
}

function escPosBold(enabled: boolean): Uint8Array {
  return new Uint8Array([ESC, 0x45, enabled ? 1 : 0]);
}

function escPosSize(widthMult: 1 | 2, heightMult: 1 | 2): Uint8Array {
  const wBits = widthMult === 2 ? 0x10 : 0x00;
  const hBits = heightMult === 2 ? 0x01 : 0x00;
  return new Uint8Array([GS, 0x21, wBits | hBits]);
}

function escPosFeed(lines = 1): Uint8Array {
  const clamped = Math.max(0, Math.min(255, Math.round(lines)));
  return new Uint8Array([ESC, 0x64, clamped]);
}

function escPosCut(autoCut: boolean): Uint8Array {
  if (!autoCut) {
    return escPosFeed(3);
  }
  // GS V 66 0 — Feed paper to cutting position and perform partial cut
  return new Uint8Array([GS, 0x56, 0x42, 0x00]);
}

function padTwoColumns(left: string, right: string, width: number): string {
  const cleanLeft = left.trim();
  const cleanRight = right.trim();
  if (cleanLeft.length + cleanRight.length + 1 <= width) {
    const spaces = width - cleanLeft.length - cleanRight.length;
    return `${cleanLeft}${' '.repeat(spaces)}${cleanRight}`;
  }
  const maxLeft = Math.max(4, width - cleanRight.length - 1);
  const clippedLeft = cleanLeft.slice(0, maxLeft);
  const spaces = Math.max(1, width - clippedLeft.length - cleanRight.length);
  return `${clippedLeft}${' '.repeat(spaces)}${cleanRight}`;
}

function wrapText(text: string, width: number): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= width) return [clean];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      if (word.length > width) {
        for (let i = 0; i < word.length; i += width) {
          lines.push(word.slice(i, i + width));
        }
      } else {
        current = word;
      }
      continue;
    }
    if (current.length + 1 + word.length <= width) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      if (word.length > width) {
        for (let i = 0; i < word.length; i += width) {
          const slice = word.slice(i, i + width);
          if (i + width < word.length) {
            lines.push(slice);
          } else {
            current = slice;
          }
        }
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function formatThermalMoney(
  amount: number,
  currency: string,
  encoding: BluetoothCharacterEncoding
): string {
  const safeVal = Number.isFinite(amount) ? amount : 0;
  const formatted = safeVal.toLocaleString('en-US', {
    minimumFractionDigits: safeVal % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  const usesBdt = !currency || currency.includes('BDT') || currency.includes('৳');
  if (usesBdt) {
    const prefix = encoding === 'utf8' || encoding === 'raster' ? '৳' : 'Tk ';
    return `${prefix}${formatted}`;
  }
  const sym = currency.replace(/\s*\(.*?\)/g, '').trim() || 'Tk';
  return `${sym} ${formatted}`;
}

function formatReceiptDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || '');
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ==================== ESC/POS BARCODE & RASTER BITMAP ====================

/**
 * Generates native ESC/POS Code128 (Subset B) barcode bytes: GS k 73 len {B data
 */
export function buildEscPosCode128Barcode(
  value: string,
  options?: { heightDots?: number; moduleWidth?: 2 | 3; hriPosition?: 0 | 1 | 2 | 3 }
): Uint8Array {
  const clean = String(value || '')
    .replace(/[^\x20-\x7e]/g, '')
    .slice(0, 32);
  if (!clean) return new Uint8Array(0);
  const height = Math.max(24, Math.min(160, options?.heightDots ?? 56));
  const width = options?.moduleWidth ?? 2;
  const hri = options?.hriPosition ?? 2; // 2 = below barcode
  const dataBytes = textEncoder.encode(`{B${clean}`);

  return concatUint8Arrays([
    escPosAlign('center'),
    new Uint8Array([GS, 0x48, hri]), // HRI position
    new Uint8Array([GS, 0x66, 0x00]), // Font A for HRI
    new Uint8Array([GS, 0x68, height]), // Height
    new Uint8Array([GS, 0x77, width]), // Width
    new Uint8Array([GS, 0x6b, 73, dataBytes.length]),
    dataBytes,
    new Uint8Array([LF]),
  ]);
}

/**
 * Encodes a packed 1-bit monochrome bitmap array (1 = black pixel, 0 = white pixel)
 * into ESC/POS raster bit image command: GS v 0 m xL xH yL yH d1...dk.
 * Slices tall images into bands (default maxBandHeight=128) so BLE thermal buffers never overflow.
 */
export function encodeMonochromeBitmapToEscPos(
  pixels: Uint8Array,
  widthPx: number,
  heightPx: number,
  maxBandHeight = 128
): Uint8Array {
  if (widthPx <= 0 || heightPx <= 0 || pixels.length < widthPx * heightPx) {
    return new Uint8Array(0);
  }
  const bytesPerRow = Math.ceil(widthPx / 8);
  const bandHeight = Math.max(16, Math.min(512, maxBandHeight));
  const chunks: Uint8Array[] = [escPosAlign('center')];

  for (let startY = 0; startY < heightPx; startY += bandHeight) {
    const rowsInBand = Math.min(bandHeight, heightPx - startY);
    const xL = bytesPerRow & 0xff;
    const xH = (bytesPerRow >> 8) & 0xff;
    const yL = rowsInBand & 0xff;
    const yH = (rowsInBand >> 8) & 0xff;
    const header = new Uint8Array([GS, 0x76, 0x30, 0x00, xL, xH, yL, yH]);
    const data = new Uint8Array(bytesPerRow * rowsInBand);

    for (let row = 0; row < rowsInBand; row += 1) {
      const y = startY + row;
      const rowOffset = y * widthPx;
      const dstOffset = row * bytesPerRow;
      for (let x = 0; x < widthPx; x += 1) {
        if (pixels[rowOffset + x]) {
          data[dstOffset + (x >> 3)] |= 0x80 >> (x & 7);
        }
      }
    }
    chunks.push(header, data);
  }

  chunks.push(new Uint8Array([LF]));
  return concatUint8Arrays(chunks);
}

// ==================== ESC/POS INVOICE COMMAND BUILDER ====================

export function buildEscPosInvoiceCommandBytes(
  sale: Sale,
  settings: ShopSettings,
  branch: Branch | undefined,
  options: ThermalInvoicePrintOptions
): Uint8Array {
  const cols = getThermalColumns(options.paperWidthMm);
  const encoding = options.characterEncoding || 'cp437';
  const copies = Math.max(1, Math.min(10, Math.round(options.copies || 1)));
  const divider = '-'.repeat(cols);
  const thickDivider = '='.repeat(cols);
  const biz = resolveBusinessProfile(settings, branch);
  const currency = settings.currency || 'BDT (৳)';

  const line = (text: string) =>
    concatUint8Arrays([encodeThermalString(text, encoding), new Uint8Array([LF])]);

  const emitSingleInvoice = (): Uint8Array => {
    const parts: Uint8Array[] = [
      new Uint8Array([ESC, 0x40]), // ESC @ Reset
      escPosCodepageCommand(encoding),
    ];

    if (options.includeLogo && options.logoEscPosBytes && options.logoEscPosBytes.length > 0) {
      parts.push(options.logoEscPosBytes);
    }

    // Store Header
    parts.push(
      escPosAlign('center'),
      escPosBold(true),
      escPosSize(1, 2),
      line(biz.shopName || 'PROTIVA Store'),
      escPosSize(1, 1),
      escPosBold(false)
    );

    if (biz.tagline) {
      for (const l of wrapText(biz.tagline, cols)) parts.push(line(l));
    }
    if (biz.branchName) {
      parts.push(line(`Branch: ${biz.branchName}`));
    }
    if (biz.address) {
      for (const l of wrapText(biz.address, cols)) parts.push(line(l));
    }
    if (biz.mobile) {
      parts.push(line(`Tel: ${biz.mobile}`));
    }
    if (biz.vatRegistrationNo) {
      parts.push(line(`VAT/TIN: ${biz.vatRegistrationNo}`));
    }

    parts.push(escPosAlign('left'), line(thickDivider));

    // Invoice Meta
    parts.push(
      escPosBold(true),
      line(padTwoColumns(`Inv: ${sale.invoiceNumber}`, (sale.paymentMethod || 'cash').toUpperCase(), cols)),
      escPosBold(false),
      line(padTwoColumns('Date:', formatReceiptDateTime(sale.date), cols)),
      line(padTwoColumns('Status:', (sale.status || 'paid').toUpperCase(), cols))
    );

    if (sale.customerName) {
      parts.push(line(`Customer: ${sale.customerName}`));
    }
    if (sale.customerMobile) {
      parts.push(line(`Phone: ${sale.customerMobile}`));
    }

    parts.push(line(divider));
    parts.push(escPosBold(true), line(padTwoColumns('Item / Qty', 'Total', cols)), escPosBold(false));
    parts.push(line(divider));

    // Items (Combo Packages + Regular Items matching InvoiceModal logic)
    const comboInstanceSet = new Set((sale.comboPackages || []).map(p => p.instanceId));
    const regularItems = (sale.items || []).filter(
      it => !it.comboInstanceId || !comboInstanceSet.has(it.comboInstanceId)
    );
    const comboPackages = sale.comboPackages || [];

    for (const pkg of comboPackages) {
      const pkgTitle = `[Combo] ${pkg.offerName}`;
      for (const tLine of wrapText(pkgTitle, cols)) {
        parts.push(escPosBold(true), line(tLine), escPosBold(false));
      }
      const leftDetail = `  ${pkg.quantity} x ${formatThermalMoney(pkg.offerUnitPrice, currency, encoding)}`;
      const rightTotal = formatThermalMoney(pkg.lineTotal, currency, encoding);
      parts.push(line(padTwoColumns(leftDetail, rightTotal, cols)));
      for (const child of pkg.components || []) {
        const childLine = `  - ${child.productName}${child.variantDetails ? ` (${child.variantDetails})` : ''} x${child.totalQty}`;
        for (const cl of wrapText(childLine, cols)) {
          parts.push(line(cl));
        }
      }
    }

    for (const item of regularItems) {
      const variantSuffix = item.variantDetails ? ` (${item.variantDetails})` : '';
      const itemHeading = `${item.productName}${variantSuffix}`;
      for (const tLine of wrapText(itemHeading, cols)) {
        parts.push(escPosBold(true), line(tLine), escPosBold(false));
      }
      const leftDetail = `  ${item.quantity} x ${formatThermalMoney(item.unitPrice, currency, encoding)}`;
      const rightTotal = formatThermalMoney(item.total, currency, encoding);
      parts.push(line(padTwoColumns(leftDetail, rightTotal, cols)));
      if ((item.discount || 0) > 0) {
        parts.push(
          line(
            padTwoColumns(
              '  Item Disc:',
              `-${formatThermalMoney(item.discount || 0, currency, encoding)}`,
              cols
            )
          )
        );
      }
    }

    parts.push(line(divider));

    // Totals
    parts.push(
      line(padTwoColumns('Subtotal:', formatThermalMoney(sale.subtotal, currency, encoding), cols))
    );
    if ((sale.discount || 0) > 0) {
      parts.push(
        line(
          padTwoColumns('Discount:', `-${formatThermalMoney(sale.discount, currency, encoding)}`, cols)
        )
      );
    }
    if ((sale.vatTaxAmount || 0) > 0) {
      parts.push(
        line(padTwoColumns('VAT / Tax:', formatThermalMoney(sale.vatTaxAmount, currency, encoding), cols))
      );
    }

    parts.push(
      line(thickDivider),
      escPosBold(true),
      escPosSize(1, 2),
      line(padTwoColumns('GRAND TOTAL', formatThermalMoney(sale.total, currency, encoding), cols)),
      escPosSize(1, 1),
      escPosBold(false),
      line(padTwoColumns('Paid Amount:', formatThermalMoney(sale.paid, currency, encoding), cols))
    );

    if ((sale.due || 0) > 0) {
      parts.push(
        escPosBold(true),
        line(padTwoColumns('Due Amount:', formatThermalMoney(sale.due, currency, encoding), cols)),
        escPosBold(false)
      );
    }

    if (options.installmentAgreement) {
      const agr = options.installmentAgreement;
      parts.push(
        line(divider),
        escPosBold(true),
        line('INSTALLMENT PLAN'),
        escPosBold(false),
        line(padTwoColumns('Duration:', `${agr.durationMonths} months`, cols)),
        line(padTwoColumns('Down Payment:', formatThermalMoney(agr.downPayment, currency, encoding), cols)),
        line(
          padTwoColumns(
            'Monthly Due:',
            formatThermalMoney(agr.monthlyInstallment, currency, encoding),
            cols
          )
        )
      );
    }

    if (sale.notes) {
      parts.push(line(divider));
      for (const nLine of wrapText(`Note: ${sale.notes}`, cols)) {
        parts.push(line(nLine));
      }
    }

    if (options.includeInvoiceBarcode !== false && sale.invoiceNumber) {
      parts.push(new Uint8Array([LF]), buildEscPosCode128Barcode(sale.invoiceNumber, { heightDots: 48 }));
    }

    parts.push(
      line(divider),
      escPosAlign('center'),
      line('Thank you for shopping with us!'),
      line(biz.shopName || 'PROTIVA'),
      escPosFeed(2),
      escPosCut(options.autoCut)
    );

    return concatUint8Arrays(parts);
  };

  const jobs: Uint8Array[] = [];
  for (let i = 0; i < copies; i += 1) {
    jobs.push(emitSingleInvoice());
  }
  return concatUint8Arrays(jobs);
}

// ==================== TSPL LABEL BUILDER ====================

function escapeTsplText(text: string): string {
  return String(text || '')
    .replace(/["\r\n]/g, ' ')
    .replace(/\\/g, '/')
    .trim();
}

function isValidEan13Digits(code: string): boolean {
  return /^\d{12,13}$/.test(String(code || '').trim());
}

export function buildTsplLabelCommands(
  items: ThermalLabelPrintItem[],
  config: LabelConfig,
  settings: ShopSettings,
  options: ThermalLabelPrintOptions
): Uint8Array {
  const { widthMm, heightMm } = resolveThermalLabelDimensionsMm(
    config.template,
    config.customWidthMm,
    config.customHeightMm
  );
  const density = Math.max(1, Math.min(15, Math.round(options.printDensity || 8)));
  const speed = Math.max(1, Math.min(8, Math.round(options.printSpeed || 4)));
  const gapMm = Math.max(0, Math.min(10, Number(options.calibration?.gapMm ?? 2)));
  const offsetXDots = Math.round((Number(options.calibration?.offsetXMm) || 0) * 8);
  const offsetYDots = Math.round((Number(options.calibration?.offsetYMm) || 0) * 8);

  const widthDots = Math.round(widthMm * 8);
  const heightDots = Math.round(heightMm * 8);
  const padX = Math.max(8, 12 + offsetXDots);
  const topY = Math.max(4, 8 + offsetYDots);
  const shopName = escapeTsplText(settings.shopName || 'PROTIVA');
  const currency = settings.currency || 'BDT';

  const cmdLines: string[] = [];

  for (const item of items) {
    const copies = Math.max(1, Math.min(500, Math.round(item.copies || config.copiesPerItem || 1)));
    const codeValue = escapeTsplText(item.barcode || item.sku || item.productId || '000000');

    cmdLines.push(`SIZE ${widthMm} mm,${heightMm} mm`);
    cmdLines.push(`GAP ${gapMm} mm,0 mm`);
    cmdLines.push(`DENSITY ${density}`);
    cmdLines.push(`SPEED ${speed}`);
    cmdLines.push('DIRECTION 1');
    cmdLines.push('CLS');

    let y = topY;

    if (config.showShopName) {
      cmdLines.push(`TEXT ${padX},${y},"1",0,1,1,"${shopName.slice(0, 28)}"`);
      y += 18;
    }

    if (config.showProductName) {
      const pName = escapeTsplText(
        sanitizeThermalText(item.productName, options.characterEncoding === 'utf8' ? 'utf8' : 'cp437')
      ).slice(0, widthMm <= 32 ? 20 : 28);
      cmdLines.push(`TEXT ${padX},${y},"2",0,1,1,"${pName}"`);
      y += 24;
    }

    if (config.showVariantDetails && item.variantDetails) {
      const varLabel = escapeTsplText(item.variantDetails).slice(0, 24);
      cmdLines.push(`TEXT ${padX},${y},"1",0,1,1,"${varLabel}"`);
      y += 18;
    }

    const bottomReserve = config.showPrice || config.showSku || config.customFooterText ? 34 : 10;
    const barcodeHeight = Math.max(32, Math.min(72, heightDots - y - bottomReserve));

    if (config.barcodeFormat === 'QR') {
      const qrPayload = escapeTsplText(
        config.qrContentMode === 'barcode'
          ? codeValue
          : buildProductQrPayload(item.productId || item.sku, item.variantId, codeValue)
      );
      const cellSize = widthMm <= 32 ? 3 : 4;
      cmdLines.push(`QRCODE ${padX},${y},M,${cellSize},A,0,"${qrPayload}"`);
      if (config.showSku) {
        cmdLines.push(
          `TEXT ${padX + cellSize * 28},${y + 8},"1",0,1,1,"${escapeTsplText(item.sku).slice(0, 14)}"`
        );
      }
      y += Math.max(barcodeHeight, cellSize * 25);
    } else {
      const tsplSymbology =
        config.barcodeFormat === 'EAN13' && isValidEan13Digits(codeValue) ? 'EAN13' : '128';
      const readable = config.showBarcodeNumber === false ? 0 : 1;
      const narrow = widthMm <= 32 ? 1 : 2;
      const wide = narrow === 1 ? 2 : 4;
      cmdLines.push(
        `BARCODE ${padX},${y},"${tsplSymbology}",${barcodeHeight},${readable},0,${narrow},${wide},"${codeValue}"`
      );
      y += barcodeHeight + (readable ? 20 : 6);
    }

    const footerY = Math.min(heightDots - 22, Math.max(y, heightDots - 26));
    if (config.showPrice) {
      const priceText = escapeTsplText(
        formatThermalMoney(item.price, currency, options.characterEncoding === 'utf8' ? 'utf8' : 'cp437')
      );
      cmdLines.push(`TEXT ${padX},${footerY},"2",0,1,1,"${priceText}"`);
    }
    if (config.showSku && config.barcodeFormat !== 'QR') {
      const skuText = escapeTsplText(`SKU:${item.sku}`).slice(0, 18);
      const skuX = Math.max(padX, Math.round(widthDots * 0.48));
      cmdLines.push(`TEXT ${skuX},${footerY},"1",0,1,1,"${skuText}"`);
    }

    cmdLines.push(`PRINT ${copies},1`);
  }

  return textEncoder.encode(`${cmdLines.join('\r\n')}\r\n`);
}

// ==================== CPCL LABEL BUILDER ====================

export function buildCpclLabelCommands(
  items: ThermalLabelPrintItem[],
  config: LabelConfig,
  settings: ShopSettings,
  options: ThermalLabelPrintOptions
): Uint8Array {
  const { widthMm, heightMm } = resolveThermalLabelDimensionsMm(
    config.template,
    config.customWidthMm,
    config.customHeightMm
  );
  const widthDots = Math.round(widthMm * 8);
  const heightDots = Math.round(heightMm * 8);
  const offsetXDots = Math.round((Number(options.calibration?.offsetXMm) || 0) * 8);
  const offsetYDots = Math.round((Number(options.calibration?.offsetYMm) || 0) * 8);
  const padX = Math.max(8, 12 + offsetXDots);
  const topY = Math.max(6, 10 + offsetYDots);
  const shopName = sanitizeThermalText(settings.shopName || 'PROTIVA', 'cp437').slice(0, 26);
  const currency = settings.currency || 'BDT';

  const lines: string[] = [];

  for (const item of items) {
    const copies = Math.max(1, Math.min(500, Math.round(item.copies || config.copiesPerItem || 1)));
    const codeValue = sanitizeThermalText(item.barcode || item.sku, 'cp437') || '000000';

    lines.push(`! 0 200 200 ${heightDots} ${copies}`);
    lines.push(`PAGE-WIDTH ${widthDots}`);
    lines.push(`SPEED ${Math.max(0, Math.min(5, Math.round((options.printSpeed || 4) / 2)))}`);

    let y = topY;
    if (config.showShopName) {
      lines.push(`TEXT 7 0 ${padX} ${y} ${shopName}`);
      y += 20;
    }
    if (config.showProductName) {
      const pName = sanitizeThermalText(item.productName, 'cp437').slice(0, 26);
      lines.push(`TEXT 4 0 ${padX} ${y} ${pName}`);
      y += 24;
    }
    if (config.showVariantDetails && item.variantDetails) {
      lines.push(`TEXT 7 0 ${padX} ${y} ${sanitizeThermalText(item.variantDetails, 'cp437').slice(0, 24)}`);
      y += 18;
    }

    const barcodeHeight = Math.max(32, Math.min(64, heightDots - y - 34));
    if (config.barcodeFormat === 'QR') {
      const qrPayload =
        config.qrContentMode === 'barcode'
          ? codeValue
          : buildProductQrPayload(item.productId || item.sku, item.variantId, codeValue);
      lines.push(`B QR ${padX} ${y} M 2 U 4`);
      lines.push(`MA,${qrPayload}`);
      lines.push('ENDQR');
    } else {
      const type = config.barcodeFormat === 'EAN13' && isValidEan13Digits(codeValue) ? 'EAN13' : '128';
      lines.push(`B ${type} 1 1 ${barcodeHeight} ${padX} ${y} ${codeValue}`);
      y += barcodeHeight + 6;
      if (config.showBarcodeNumber !== false) {
        lines.push(`TEXT 7 0 ${padX} ${y} ${codeValue}`);
      }
    }

    if (config.showPrice) {
      const priceText = formatThermalMoney(item.price, currency, 'cp437');
      lines.push(`TEXT 4 0 ${padX} ${Math.max(y + 18, heightDots - 28)} ${priceText}`);
    }

    lines.push('FORM');
    lines.push('PRINT');
  }

  return textEncoder.encode(`${lines.join('\r\n')}\r\n`);
}

// ==================== ESC/POS FALLBACK LABEL BUILDER ====================

export function buildEscPosLabelCommands(
  items: ThermalLabelPrintItem[],
  config: LabelConfig,
  settings: ShopSettings,
  options: ThermalLabelPrintOptions
): Uint8Array {
  const cols = getThermalColumns(options.paperWidthMm);
  const encoding = options.characterEncoding || 'cp437';
  const currency = settings.currency || 'BDT';
  const divider = '-'.repeat(cols);

  const line = (text: string) =>
    concatUint8Arrays([encodeThermalString(text, encoding), new Uint8Array([LF])]);

  const parts: Uint8Array[] = [
    new Uint8Array([ESC, 0x40]),
    escPosCodepageCommand(encoding),
  ];

  for (const item of items) {
    const copies = Math.max(1, Math.min(100, Math.round(item.copies || config.copiesPerItem || 1)));
    const codeValue = sanitizeThermalText(item.barcode || item.sku, 'cp437') || '000000';

    for (let copyIdx = 0; copyIdx < copies; copyIdx += 1) {
      parts.push(escPosAlign('center'));
      if (config.showShopName) {
        parts.push(escPosBold(true), line(settings.shopName || 'PROTIVA'), escPosBold(false));
      }
      if (config.showProductName) {
        for (const pLine of wrapText(item.productName, cols)) {
          parts.push(escPosBold(true), line(pLine), escPosBold(false));
        }
      }
      if (config.showVariantDetails && item.variantDetails) {
        parts.push(line(`[${item.variantDetails}]`));
      }

      parts.push(
        buildEscPosCode128Barcode(codeValue, {
          heightDots: 52,
          moduleWidth: options.paperWidthMm === 58 ? 2 : 3,
          hriPosition: config.showBarcodeNumber === false ? 0 : 2,
        })
      );

      if (config.showPrice) {
        parts.push(
          escPosBold(true),
          line(`Price: ${formatThermalMoney(item.price, currency, encoding)}`),
          escPosBold(false)
        );
      }
      if (config.showSku) {
        parts.push(line(`SKU: ${item.sku}`));
      }
      if (config.customFooterText) {
        parts.push(line(config.customFooterText));
      }
      parts.push(line(divider), escPosFeed(2));
    }
  }

  parts.push(escPosCut(options.autoCut));
  return concatUint8Arrays(parts);
}

/**
 * Dispatches label command generation to TSPL, CPCL, or ESC/POS depending on protocol.
 */
export function buildLabelCommandBytes(
  items: ThermalLabelPrintItem[],
  config: LabelConfig,
  settings: ShopSettings,
  options: ThermalLabelPrintOptions
): Uint8Array {
  const effectiveProtocol = options.protocol === 'auto' ? 'tspl' : options.protocol;
  if (effectiveProtocol === 'tspl') {
    return buildTsplLabelCommands(items, config, settings, options);
  }
  if (effectiveProtocol === 'cpcl') {
    return buildCpclLabelCommands(items, config, settings, options);
  }
  return buildEscPosLabelCommands(items, config, settings, options);
}

// ==================== CALIBRATION & TEST PRINT BUILDERS ====================

export function buildConnectionTestBytes(
  printerName: string,
  protocol: BluetoothPrinterProtocol,
  paperWidthMm: BluetoothPaperWidthMm,
  encoding: BluetoothCharacterEncoding
): Uint8Array {
  const resolved = protocol === 'auto' ? 'escpos' : protocol;
  if (resolved === 'tspl') {
    const cmds = [
      'SIZE 40 mm,30 mm',
      'GAP 2 mm,0 mm',
      'CLS',
      'TEXT 16,16,"2",0,1,1,"PROTIVA BLUETOOTH"',
      'TEXT 16,48,"1",0,1,1,"CONNECTION TEST OK"',
      `TEXT 16,74,"1",0,1,1,"${escapeTsplText(printerName).slice(0, 24)}"`,
      'PRINT 1,1',
      '',
    ].join('\r\n');
    return textEncoder.encode(cmds);
  }
  if (resolved === 'cpcl') {
    const cmds = [
      '! 0 200 200 220 1',
      'PAGE-WIDTH 320',
      'TEXT 4 0 16 20 PROTIVA BLUETOOTH',
      'TEXT 7 0 16 56 CONNECTION TEST OK',
      `TEXT 7 0 16 86 ${sanitizeThermalText(printerName, 'cp437').slice(0, 24)}`,
      'FORM',
      'PRINT',
      '',
    ].join('\r\n');
    return textEncoder.encode(cmds);
  }

  const cols = getThermalColumns(paperWidthMm);
  const line = (s: string) => concatUint8Arrays([encodeThermalString(s, encoding), new Uint8Array([LF])]);
  return concatUint8Arrays([
    new Uint8Array([ESC, 0x40]),
    escPosCodepageCommand(encoding),
    escPosAlign('center'),
    escPosBold(true),
    line('PROTIVA BLUETOOTH TEST'),
    escPosBold(false),
    line('-'.repeat(cols)),
    line('Printer Connection: ACTIVE'),
    line(`Device: ${printerName}`),
    line(`Roll Width: ${paperWidthMm}mm (${cols} cols)`),
    line(`Timestamp: ${formatReceiptDateTime(new Date().toISOString())}`),
    line('-'.repeat(cols)),
    escPosFeed(3),
  ]);
}

export function buildPaperWidthTestBytes(
  paperWidthMm: BluetoothPaperWidthMm,
  encoding: BluetoothCharacterEncoding
): Uint8Array {
  const cols = getThermalColumns(paperWidthMm);
  const ruler = Array.from({ length: cols }, (_, idx) => String((idx + 1) % 10)).join('');
  const edgeMarkers = `|${'-'.repeat(cols - 2)}|`;
  const line = (s: string) => concatUint8Arrays([encodeThermalString(s, encoding), new Uint8Array([LF])]);

  return concatUint8Arrays([
    new Uint8Array([ESC, 0x40]),
    escPosCodepageCommand(encoding),
    escPosAlign('left'),
    escPosBold(true),
    line(`PAPER WIDTH TEST (${paperWidthMm}mm / ${cols} cols)`),
    escPosBold(false),
    line(edgeMarkers),
    line(ruler),
    line(padTwoColumns('LEFT EDGE', 'RIGHT EDGE', cols)),
    line(edgeMarkers),
    escPosFeed(3),
  ]);
}

export function buildBarcodeReadabilityTestBytes(
  protocol: BluetoothPrinterProtocol,
  paperWidthMm: BluetoothPaperWidthMm,
  calibration: BluetoothLabelCalibration,
  encoding: BluetoothCharacterEncoding
): Uint8Array {
  const effective = protocol === 'auto' ? 'escpos' : protocol;
  if (effective === 'tspl') {
    return buildTsplLabelCommands(
      [
        {
          productName: 'Barcode Test Tag',
          variantDetails: 'Code128 + EAN13 Check',
          sku: 'TEST-8901',
          barcode: '8901234567893',
          price: 450,
          copies: 1,
        },
      ],
      {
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
      },
      {
        shopName: 'PROTIVA TEST',
        tagline: '',
        address: '',
        mobile: '',
        email: '',
        currency: 'BDT',
        vatTaxRate: 0,
        invoiceFormat: 'thermal',
        businessType: 'clothing',
        language: 'en',
        uiMode: 'easy',
      },
      {
        protocol: 'tspl',
        paperWidthMm,
        printDensity: 10,
        printSpeed: 3,
        characterEncoding: encoding,
        autoCut: false,
        calibration,
      }
    );
  }

  const cols = getThermalColumns(paperWidthMm);
  const line = (s: string) => concatUint8Arrays([encodeThermalString(s, encoding), new Uint8Array([LF])]);
  return concatUint8Arrays([
    new Uint8Array([ESC, 0x40]),
    escPosCodepageCommand(encoding),
    escPosAlign('center'),
    escPosBold(true),
    line('BARCODE READABILITY TEST'),
    escPosBold(false),
    line('-'.repeat(cols)),
    line('Code 128 Sample: PROTIVA128'),
    buildEscPosCode128Barcode('PROTIVA128', { heightDots: 64, moduleWidth: 2, hriPosition: 2 }),
    line('-'.repeat(cols)),
    escPosFeed(3),
  ]);
}

export function buildSampleTestInvoice(settings: ShopSettings, branch?: Branch): Sale {
  const biz = resolveBusinessProfile(settings, branch);
  return {
    id: 'test-bluetooth-invoice',
    invoiceNumber: 'INV-TEST-001',
    date: new Date().toISOString(),
    branchId: branch?.id || 'branch-1',
    customerId: 'walk-in',
    customerName: 'Sample Customer',
    customerMobile: '01700-000000',
    items: [
      {
        productId: 'sample-1',
        productName: 'Premium Cotton Shirt',
        sku: 'SHIRT-L-BLU',
        variantDetails: 'Blue / L',
        quantity: 2,
        unitPrice: 750,
        purchasePrice: 500,
        discount: 50,
        total: 1450,
      },
      {
        productId: 'sample-2',
        productName: 'Leather Belt Classic',
        sku: 'BELT-BLK-01',
        quantity: 1,
        unitPrice: 450,
        purchasePrice: 300,
        discount: 0,
        total: 450,
      },
    ],
    subtotal: 1900,
    discount: 50,
    vatTaxRate: 0,
    vatTaxAmount: 0,
    total: 1850,
    paid: 1850,
    due: 0,
    paymentMethod: 'cash',
    payments: [{ method: 'cash', amount: 1850 }],
    servedBy: 'Cashier',
    status: 'paid',
    notes: `Bluetooth test slip for ${biz.shopName}`,
  };
}
