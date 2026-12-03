/**
 * services-vs-sales-pdf.ts — Generador del «Análisis de Servicios vs. Ventas»
 * en PDF (misión 2026-12-04 §2.5).
 *
 * Contenido OBLIGATORIO del documento:
 *  · Filtros aplicados (tienda, período, tipos de servicios incluidos).
 *  · Período analizado + fecha de generación.
 *  · Total de servicios, total de ventas y porcentaje GLOBAL del período
 *    (calculado sobre los totales — nunca promedio diario).
 *  · Tabla diaria COMPLETA (todas las filas del período, sin recortes de
 *    paginación): Fecha | Servicios | Ventas | % — ventas 0 → «—».
 *  · Gráfica de evolución dibujada nativamente (sin dependencias extra).
 *  · Aviso de integridad cuando hubo ventas legacy sin conversión válida.
 *
 * Misma fuente de datos que la pantalla (estado del API /vs-sales) — el PDF
 * coincide SIEMPRE con lo visible (misión §3.3/§4.17).
 */

import { createPDFDocument } from '@/lib/export/lazy-pdf';
import type { jsPDF } from 'jspdf';
import { formatDateEs, type DayAnalysisRow, type PeriodAnalysisTotals } from '@/lib/received-services/report-model';

const C_DARK: [number, number, number] = [15, 23, 42];
const C_MUTED: [number, number, number] = [100, 116, 139];
const C_LIGHT: [number, number, number] = [241, 245, 249];
const C_ACCENT: [number, number, number] = [22, 163, 74]; // servicios
const C_PRIMARY: [number, number, number] = [37, 99, 235]; // ventas

export interface ServicesVsSalesPdfInput {
  storeName: string;
  from: string;
  to: string;
  /** Tipos incluidos — null → «Todos los tipos de servicio». */
  typeNames: string[] | null;
  generatedAt: Date;
  days: DayAnalysisRow[];
  totals: PeriodAnalysisTotals;
  warningsMessage: string | null;
}

const nf = new Intl.NumberFormat('es-CU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v: number) => nf.format(v);
const pct = (v: number | null) => (v === null ? '—' : `${nf.format(v)} %`);

export async function buildServicesVsSalesPdf(input: ServicesVsSalesPdfInput): Promise<jsPDF> {
  const doc = await createPDFDocument('p', 'pt', 'a4');
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  const m = 36;
  const tableW = pw - 2 * m;
  let page = 1;
  let y = m;

  const footer = () => {
    doc.setFontSize(7); doc.setFont('helvetica', 'normal');
    doc.setTextColor(...C_MUTED);
    doc.text(`ADNegocio · Análisis de Servicios vs. Ventas · Página ${page}`, pw / 2, ph - 18, { align: 'center' });
  };
  const newPage = () => { footer(); doc.addPage(); page += 1; y = m; };

  // ── Encabezado ──
  doc.setTextColor(...C_DARK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('ADNegocio', m, y + 6);
  doc.setFontSize(11);
  doc.text('Análisis de Servicios vs. Ventas', pw - m, y + 6, { align: 'right' });
  y += 14;
  doc.setDrawColor(...C_ACCENT);
  doc.setLineWidth(1.2);
  doc.line(m, y, pw - m, y);
  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Tienda: ${input.storeName}`, m, y); y += 11;
  doc.text(`Período analizado: ${formatDateEs(input.from)} — ${formatDateEs(input.to)}`, m, y); y += 11;
  const types = input.typeNames && input.typeNames.length > 0 ? input.typeNames.join(', ') : 'Todos los tipos de servicio';
  doc.text(`Tipos de servicios incluidos: ${types}`, m, y); y += 11;
  doc.setTextColor(...C_MUTED);
  doc.text(`Generado: ${input.generatedAt.toLocaleDateString('es-CU')} ${input.generatedAt.toLocaleTimeString('es-CU', { hour: '2-digit', minute: '2-digit' })}`, pw - m, y - 11, { align: 'right' });
  y += 6;

  // ── Totales del período ──
  doc.setFillColor(...C_LIGHT);
  doc.rect(m, y, tableW, 34, 'F');
  doc.setTextColor(...C_DARK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Total de servicios', m + 8, y + 13);
  doc.text('Total de ventas', m + tableW / 3 + 8, y + 13);
  doc.text('% Servicios / Ventas (global)', m + 2 * tableW / 3 + 8, y + 13);
  doc.setFontSize(10.5);
  doc.text(`${money(input.totals.servicesCup)} CUP`, m + 8, y + 27);
  doc.text(`${money(input.totals.salesCup)} CUP`, m + tableW / 3 + 8, y + 27);
  doc.setTextColor(...C_ACCENT);
  doc.text(pct(input.totals.percent), m + 2 * tableW / 3 + 8, y + 27);
  y += 42;
  doc.setTextColor(...C_MUTED);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text('El porcentaje global se calcula sobre los TOTALES del período (Σ servicios / Σ ventas) — no como promedio de porcentajes diarios.', m, y);
  y += 14;

  // ── Aviso de integridad (ventas sin conversión) ──
  if (input.warningsMessage) {
    doc.setFillColor(255, 247, 214);
    doc.setDrawColor(217, 119, 6);
    doc.rect(m, y, tableW, 24, 'FD');
    doc.setTextColor(146, 64, 14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    const lines = doc.splitTextToSize(`Aviso: ${input.warningsMessage}`, tableW - 12);
    doc.text(lines.slice(0, 3), m + 6, y + 10);
    y += 30;
    doc.setTextColor(...C_DARK);
  }

  if (input.days.length === 0) {
    doc.setFontSize(10); doc.setFont('helvetica', 'normal');
    doc.setTextColor(...C_MUTED);
    doc.text('Sin servicios recibidos en el período y filtros seleccionados.', m, y + 10);
    footer();
    return doc;
  }

  // ── Gráfica de evolución (nativa) ──
  const chartH = 120;
  if (y + chartH + 30 > ph - m - 12) { newPage(); }
  doc.setTextColor(...C_DARK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Evolución diaria', m, y + 8);
  y += 14;
  const cx0 = m + 26, cy0 = y + 6, cw = tableW - 40, ch = chartH - 24;
  const maxVal = Math.max(1, ...input.days.map(d => Math.max(d.servicesCup, d.salesCup)));
  // Ejes
  doc.setDrawColor(...C_MUTED);
  doc.setLineWidth(0.5);
  doc.line(cx0, cy0, cx0, cy0 + ch);
  doc.line(cx0, cy0 + ch, cx0 + cw, cy0 + ch);
  doc.setFontSize(6.5);
  doc.setTextColor(...C_MUTED);
  doc.setFont('helvetica', 'normal');
  doc.text(money(maxVal), cx0 - 3, cy0 + 6, { align: 'right' });
  doc.text('0', cx0 - 3, cy0 + ch, { align: 'right' });
  // Líneas por día
  const pt = (i: number, v: number): [number, number] => {
    const n = input.days.length;
    const x = cx0 + (n === 1 ? cw / 2 : (i * cw) / (n - 1));
    return [x, cy0 + ch - (v / maxVal) * ch];
  };
  const drawSeries = (key: 'servicesCup' | 'salesCup', color: [number, number, number]) => {
    doc.setDrawColor(...color);
    doc.setLineWidth(1.1);
    let prev: [number, number] | null = null;
    input.days.forEach((d, i) => {
      const p = pt(i, Number(d[key]) || 0);
      if (prev) doc.line(prev[0], prev[1], p[0], p[1]);
      prev = p;
    });
  };
  drawSeries('salesCup', C_PRIMARY);
  drawSeries('servicesCup', C_ACCENT);
  // Etiquetas del eje X (máximo 8 muestras)
  const step = Math.max(1, Math.ceil(input.days.length / 8));
  input.days.forEach((d, i) => {
    if (i % step === 0 || i === input.days.length - 1) {
      const p = pt(i, 0);
      doc.setFontSize(5.5);
      doc.setTextColor(...C_MUTED);
      doc.text(formatDateEs(d.date).slice(0, 5), p[0], p[1] + 8, { align: 'center' });
    }
  });
  // Leyenda
  doc.setFontSize(7);
  doc.setTextColor(...C_PRIMARY);
  doc.setFont('helvetica', 'bold');
  doc.text('■ Ventas', cx0 + cw - 120, cy0 - 2);
  doc.setTextColor(...C_ACCENT);
  doc.text('■ Servicios', cx0 + cw - 62, cy0 - 2);
  y = cy0 + ch + 18;

  // ── Tabla diaria COMPLETA ──
  const colW = [80, 0, 0, 76];
  colW[1] = (tableW - colW[0] - colW[2] - colW[3]) * 0.5;
  colW[2] = (tableW - colW[0] - colW[2] - colW[3]) * 0.5;
  const rowH = 14;
  const headerH = 16;
  const headers = ['Fecha', 'Total de servicios', 'Total de ventas', '% Serv. / Ventas'];
  const renderHeader = () => {
    doc.setFillColor(...C_DARK);
    doc.rect(m, y, tableW, headerH, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    const aligns: Array<'left' | 'right' | 'right' | 'right'> = ['left', 'right', 'right', 'right'];
    let cx = m;
    headers.forEach((h, i) => {
      if (aligns[i] === 'right') doc.text(h, cx + colW[i] - 4, y + 10.5, { align: 'right' });
      else doc.text(h, cx + 4, y + 10.5);
      cx += colW[i];
    });
    y += headerH;
  };
  newPage();
  renderHeader();
  input.days.forEach((d, ri) => {
    if (y + rowH > ph - m - 12) { newPage(); renderHeader(); }
    if (ri % 2 === 0) { doc.setFillColor(...C_LIGHT); doc.rect(m, y, tableW, rowH, 'F'); }
    doc.setTextColor(...C_DARK);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    const dayPct = d.salesCup > 0 ? Math.round((d.servicesCup / d.salesCup) * 10000) / 100 : null;
    const cells = [
      formatDateEs(d.date),
      `${money(d.servicesCup)}`,
      `${money(d.salesCup)}`,
      pct(dayPct),
    ];
    let cx = m;
    cells.forEach((c, i) => {
      if (i > 0) doc.text(c, cx + colW[i] - 4, y + 9.5, { align: 'right' });
      else doc.text(c, cx + 4, y + 9.5);
      cx += colW[i];
    });
    y += rowH;
  });
  // Fila de totales
  if (y + 18 > ph - m - 12) { newPage(); }
  doc.setFillColor(...C_ACCENT);
  doc.rect(m, y, tableW, 18, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('TOTAL PERÍODO', m + 4, y + 11.5);
  doc.text(`${money(input.totals.servicesCup)}`, m + colW[0] + colW[1] - 4, y + 11.5, { align: 'right' });
  doc.text(`${money(input.totals.salesCup)}`, m + colW[0] + colW[1] + colW[2] - 4, y + 11.5, { align: 'right' });
  doc.text(pct(input.totals.percent), pw - m - 4, y + 11.5, { align: 'right' });
  y += 26;

  doc.setTextColor(...C_MUTED);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text(`Moneda de comparación: equivalente CUP canónico (servicios con la tasa de su documento; ventas con la conversión histórica de cada cobro).`, m, y);
  y += 9;
  doc.text(`Registros: ${input.days.length} día(s) con servicios recibidos en el período.`, m, y);

  footer();
  return doc;
}
