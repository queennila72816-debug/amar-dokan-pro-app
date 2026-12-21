import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';

function csvEscapeCell(value: unknown): string {
  const str = String(value ?? '');
  const trimmed = str.replace(/\r\n/g, '\n');
  if (/[",\n]/.test(trimmed)) {
    return `"${trimmed.replace(/"/g, '""')}"`;
  }
  return trimmed;
}

export function exportRowsToCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): void {
  const lines = [
    headers.map(csvEscapeCell).join(','),
    ...rows.map(row => row.map(csvEscapeCell).join(',')),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportRowsToExcel(
  filename: string,
  sheetName: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): void {
  const data = [headers, ...rows.map(row => row.map(v => v ?? ''))];
  const worksheet = XLSX.utils.aoa_to_sheet(data);
  const colWidths = headers.map((h, i) => {
    const maxLen = Math.max(
      h.length,
      ...rows.map(r => String(r[i] ?? '').length)
    );
    return { wch: Math.min(Math.max(maxLen + 3, 12), 46) };
  });
  worksheet['!cols'] = colWidths;

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  XLSX.writeFile(workbook, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export function exportReportToPdf(params: {
  filename: string;
  title: string;
  subtitle?: string;
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 32;
  const usableWidth = pageWidth - margin * 2;
  const colCount = Math.max(1, params.headers.length);
  const colWidth = usableWidth / colCount;

  const drawHeader = () => {
    doc.setFillColor(16, 27, 63);
    doc.rect(0, 0, pageWidth, 56, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(14);
    doc.text(params.title, margin, 26);
    doc.setFontSize(9);
    doc.setTextColor(203, 213, 225);
    doc.text(
      params.subtitle || `Generated ${new Date().toLocaleDateString('en-GB')}`,
      margin,
      42
    );
  };

  drawHeader();
  let y = 78;

  // Table header
  doc.setFillColor(239, 246, 255);
  doc.rect(margin, y - 13, usableWidth, 20, 'F');
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(8.5);
  params.headers.forEach((h, idx) => {
    doc.text(String(h).slice(0, 26), margin + idx * colWidth + 4, y);
  });
  y += 18;

  doc.setFontSize(8);
  params.rows.forEach((row, rowIdx) => {
    if (y > pageHeight - 40) {
      doc.addPage();
      drawHeader();
      y = 78;
      doc.setFillColor(239, 246, 255);
      doc.rect(margin, y - 13, usableWidth, 20, 'F');
      doc.setTextColor(15, 23, 42);
      doc.setFontSize(8.5);
      params.headers.forEach((h, idx) => {
        doc.text(String(h).slice(0, 26), margin + idx * colWidth + 4, y);
      });
      y += 18;
      doc.setFontSize(8);
    }
    if (rowIdx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y - 11, usableWidth, 16, 'F');
    }
    doc.setTextColor(30, 41, 59);
    row.forEach((cell, idx) => {
      const text = String(cell ?? '').slice(0, 28);
      doc.text(text, margin + idx * colWidth + 4, y);
    });
    y += 16;
  });

  doc.save(params.filename.endsWith('.pdf') ? params.filename : `${params.filename}.pdf`);
}
