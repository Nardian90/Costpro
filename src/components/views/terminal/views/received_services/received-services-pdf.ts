/**
 * received-services-pdf.ts — Generador del «Reporte de Servicios Recibidos»
 * en PDF (misión 2026-12-04 §1.4).
 *
 * Reglas del documento:
 *  · Respeta EXACTAMENTE los filtros del período/tipos consultados en pantalla
 *    (el API /api/received-services/list?all=1 devuelve el universo completo
 *    filtrado — la paginación NUNCA recorta el PDF).
 *  · Agrupación POR DOCUMENTO: recepciones (ENT-…) y órdenes de
 *    producción/servicio (OP-…), con el subtotal por moneda de las ASIGNACIONES
 *    oficiales (service_reception_links.allocated_amount). Un servicio con
 *    varios documentos aporta su PARTE a cada uno (el reparto es complementario
 *    — el importe del servicio no se duplica).
 *  · «Sin documento asociado»: los servicios sin vínculo se muestran con su
 *    total — nunca desaparecen.
 *  · Monedas separadas: los subtotales y el total general se presentan POR
 *    MONEDA (jamás se suman monedas distintas).
 *  · Residuo de asignación: si Σ asignaciones ≠ total del servicio, se muestra
 *    una nota explícita (integridad — nada se oculta ni se inventa).
 *  · Misma fuente de presentación para vista previa y descarga (doc devuelto).
 *  · jspdf en diferido vía createPDFDocument (el chunk solo baja al exportar).
 */

import { createPDFDocument } from '@/lib/export/lazy-pdf';
import type { jsPDF } from 'jspdf';
import {
  groupServicesByDocument,
  formatDateEs,
  type ServiceRowForGrouping,
  type CurrencyTotals,
} from '@/lib/received-services/report-model';

const C_DARK: [number, number, number] = [15, 23, 42];
const C_MUTED: [number, number, number] = [100, 116, 139];
const C_LIGHT: [number, number, number] = [241, 245, 249];
const C_ACCENT: [number, number, number] = [22, 163, 74];

export interface ReceivedServicesPdfMeta {
  storeName: string;
  from: string;
  to: string;
  /** Tipos incluidos — null/[] → «Todos los tipos de servicio». */
  typeNames: string[] | null;
  generatedAt: Date;
  statusLabel: string;
}

const nf = new Intl.NumberFormat('es-CU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v: number) => nf.format(v);

function currencyTotalsText(t: CurrencyTotals): string {
  return Object.entries(t)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cur, v]) => `${money(v.total)} ${cur}`)
    .join('  ·  ');
}

export async function buildReceivedServicesPdf(
  rows: ServiceRowForGrouping[],
  meta: ReceivedServicesPdfMeta,
): Promise<jsPDF> {
  const doc = await createPDFDocument('p', 'pt', 'a4');
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  const m = 36;
  const y0 = 0;
  let page = 1;

  const footer = () => {
    doc.setFontSize(7); doc.setFont('helvetica', 'normal');
    doc.setTextColor(...C_MUTED);
    doc.text(`ADNegocio · Reporte de Servicios Recibidos · Página ${page}`, pw / 2, ph - 18, { align: 'center' });
  };
  const newPage = () => { footer(); doc.addPage(); page += 1; y = m; drawHeader(); };

  const drawHeader = () => {
    doc.setTextColor(...C_DARK);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text('ADNegocio', m, y + 6);
    doc.setFontSize(11);
    doc.text('Reporte de Servicios Recibidos', pw - m, y + 6, { align: 'right' });
    y += 14;
    doc.setDrawColor(...C_ACCENT);
    doc.setLineWidth(1.2);
    doc.line(m, y, pw - m, y);
    y += 14;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...C_DARK);
    doc.text(`Tienda: ${meta.storeName}`, m, y);
    y += 11;
    doc.text(`Período consultado: ${formatDateEs(meta.from)} — ${formatDateEs(meta.to)}`, m, y);
    y += 11;
    const types = meta.typeNames && meta.typeNames.length > 0 ? meta.typeNames.join(', ') : 'Todos los tipos de servicio';
    doc.text(`Tipos de servicios incluidos: ${types}`, m, y);
    y += 11;
    doc.text(`Estado consultado: ${meta.statusLabel}`, m, y);
    doc.setTextColor(...C_MUTED);
    doc.text(`Generado: ${meta.generatedAt.toLocaleDateString('es-CU')} ${meta.generatedAt.toLocaleTimeString('es-CU', { hour: '2-digit', minute: '2-digit' })}`, pw - m, y, { align: 'right' });
    y += 12;
  };

  let y = y0 + m;
  drawHeader();

  const grouping = groupServicesByDocument(rows);

  // Sin datos: página limpia con el aviso (no un documento vacío roto).
  if (grouping.serviceCount === 0) {
    doc.setFontSize(10); doc.setFont('helvetica', 'normal');
    doc.setTextColor(...C_MUTED);
    doc.text('Sin servicios registrados para los filtros seleccionados.', m, y + 10);
    footer();
    return doc;
  }

  const typeLabel = (g: typeof grouping.groups[number]) =>
    g.kind === 'receipt' ? 'Recepción' : g.kind === 'production_order' ? 'Orden de Producción/Servicio' : 'Servicios sin vínculo documental';

  const colW = [52, 46, 96, 96, 0, 70]; // Nº, Fecha, Tipo, Proveedor, Ref, Importe — la última llena el resto
  const tableW = pw - 2 * m;
  colW[4] = tableW - colW.reduce((s, w) => s + w, 0);

  const drawDocTable = (services: ServiceRowForGrouping[], allocMode: boolean) => {
    const headers = ['Nº Servicio', 'Fecha', 'Tipo', 'Proveedor', 'Referencia', allocMode ? 'Importe asignado' : 'Importe'];
    const rowH = 14;
    const headerH = 16;
    const renderHeader = () => {
      doc.setFillColor(...C_DARK);
      doc.rect(m, y, tableW, headerH, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      let cx = m;
      const aligns: Array<'left' | 'left' | 'left' | 'left' | 'left' | 'right'> = ['left', 'left', 'left', 'left', 'left', 'right'];
      headers.forEach((h, i) => {
        if (aligns[i] === 'right') doc.text(h, cx + colW[i] - 4, y + 10.5, { align: 'right' });
        else doc.text(h, cx + 4, y + 10.5);
        cx += colW[i];
      });
      y += headerH;
    };
    renderHeader();
    services.forEach((svc, ri) => {
      if (y + rowH > ph - m - 12) { newPage(); renderHeader(); }
      if (ri % 2 === 0) { doc.setFillColor(...C_LIGHT); doc.rect(m, y, tableW, rowH, 'F'); }
      doc.setTextColor(...C_DARK);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      const cells = [
        svc.service_number || '—',
        formatDateEs(String(svc.service_date || '').slice(0, 10)),
        svc.service_type_name || '—',
        (svc.supplier || '—').slice(0, 42),
        (svc.reference_doc || '—').slice(0, 28),
        `${money(Number(svc.total_amount) || 0)} ${String(svc.currency || 'CUP').toUpperCase()}`,
      ];
      let cx = m;
      cells.forEach((c, i) => {
        if (i === 5) doc.text(c, cx + colW[i] - 4, y + 9.5, { align: 'right' });
        else doc.text(c, cx + 4, y + 9.5);
        cx += colW[i];
      });
      y += rowH;
    });
  };

  const drawSubtotal = (label: string, totals: CurrencyTotals) => {
    if (y + 18 > ph - m - 12) { newPage(); }
    doc.setFillColor(...C_ACCENT);
    doc.rect(m, y, tableW, 16, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(label, m + 4, y + 10.5);
    doc.text(currencyTotalsText(totals), pw - m - 4, y + 10.5, { align: 'right' });
    y += 20;
  };

  for (const g of grouping.groups) {
    // Título de sección por documento.
    if (y + 40 > ph - m - 12) { newPage(); }
    doc.setFillColor(...C_LIGHT);
    doc.rect(m, y, tableW, 18, 'F');
    doc.setTextColor(...C_DARK);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(g.label, m + 4, y + 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...C_MUTED);
    doc.text(typeLabel(g), pw - m - 4, y + 12, { align: 'right' });
    y += 22;
    drawDocTable(g.services, g.kind !== 'no-doc');
    drawSubtotal(`Subtotal ${g.label}`, g.subtotalByCurrency);
  }

  // Total general.
  if (y + 46 > ph - m - 12) { newPage(); }
  doc.setFillColor(...C_DARK);
  doc.rect(m, y, tableW, 20, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('TOTAL GENERAL', m + 4, y + 13);
  doc.text(currencyTotalsText(grouping.grandTotalByCurrency), pw - m - 4, y + 13, { align: 'right' });
  y += 26;

  doc.setTextColor(...C_DARK);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Registros incluidos: ${grouping.serviceCount}`, m, y); y += 11;
  doc.text(`Documentos con servicios: ${grouping.documentCount}`, m, y); y += 11;

  const unallocatedTotal = Object.values(grouping.unallocatedByCurrency).reduce((a, t) => a + Math.abs(t.total), 0);
  if (unallocatedTotal >= 0.005) {
    doc.setTextColor(...C_MUTED);
    doc.setFontSize(7.5);
    const note = `Nota de integridad: los subtotales por documento usan la ASIGNACIÓN oficial (reparto por recepción). ` +
      `Diferencia no asignada respecto al importe de los servicios vinculados: ${currencyTotalsText(grouping.unallocatedByCurrency)}.`;
    const lines = doc.splitTextToSize(note, tableW);
    doc.text(lines, m, y);
    y += lines.length * 9 + 4;
  } else {
    doc.setTextColor(...C_MUTED);
    doc.setFontSize(7.5);
    doc.text('Subtotales por documento según la asignación oficial del importe de cada servicio (reparto por recepción).', m, y);
    y += 10;
  }

  footer();
  return doc;
}
