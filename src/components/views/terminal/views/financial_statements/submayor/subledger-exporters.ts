/**
 * CP-FIN-SUBMAYOR-001 (FASE 7) — Exportación del Submayor Contable.
 *
 * PDF: reporte contable profesional «SUBMAYOR CONTABLE POR MOVIMIENTOS» con
 * identidad ADNegocio, establecimiento, tipo(s) de movimiento, período,
 * fecha/hora de generación, moneda contable, tabla completa de TODAS las
 * partidas con columnas Debe/Haber separadas y contrapartidas, totales y
 * saldo, y resumen de comprobación de partida doble. Paginación con
 * encabezados repetidos (autoTable showHead: 'everyPage') y pie por página.
 *
 * Excel: hojas «Submayor» + «Resumen» con números reales por celda (patrón
 * @e965/xlsx del repo) — especialmente útil para revisiones y conciliaciones.
 *
 * Ambos exportan TODAS las filas que cumplen los filtros activos (páginas
 * completas del servidor, NUNCA solo las visibles) con integridad
 * verificada: sin duplicados, exportadas = total del servidor, y aborta sin
 * archivo parcial si falla una página (mismo contrato que el mayor por
 * categoría — movement-exporters.ts).
 */
import { createPDFDocument } from '@/lib/export/lazy-pdf';
import { fetchSubledger } from './submayor-api';
import {
  subledgerEventLabel,
  type SubledgerData,
  type SubledgerFilters,
} from './types';

const PAGE = 200; // límite máximo del endpoint subledger

export interface AllSubledgerResult {
  data: SubledgerData;
  filas: SubledgerData['filas'];
}

/**
 * Recupera TODAS las páginas del submayor con los filtros EXACTOS de la
 * consulta activa. Integridad obligatoria (mismo contrato que el mayor):
 * cada página trae filas mientras falten, sin duplicados por id de línea, y
 * la cantidad final debe ser EXACTAMENTE el total del servidor.
 */
export async function fetchAllSubledgerRows(
  filters: SubledgerFilters,
  token: string | null,
): Promise<AllSubledgerResult> {
  const all: SubledgerData['filas'] = [];
  const seen = new Set<string>();
  let envelope: SubledgerData | null = null;

  for (let guard = 0; guard < 500; guard++) {
    const page: SubledgerData = await fetchSubledger(filters, PAGE, all.length, token);
    envelope = page;
    const total = page.total ?? 0;
    const rows = page.filas ?? [];
    for (const r of rows) {
      if (seen.has(r.id)) {
        throw new Error(`Integridad de exportación: partida duplicada ${r.id} (exportación abortada)`);
      }
      seen.add(r.id);
    }
    all.push(...rows);
    if (all.length >= total || rows.length === 0) break;
  }

  const total = envelope?.total ?? 0;
  if (all.length !== total) {
    throw new Error(
      `Integridad de exportación: ${all.length} de ${total} partidas (exportación abortada — reintenta)`,
    );
  }

  // El sobre de la primera página trae indicadores/saldos/desgloses completos.
  return { data: envelope as SubledgerData, filas: all };
}

// ── Contexto de exportación (presentación) ──────────────────────────────────

export interface SubledgerExportContext {
  storeName: string;
  /** Etiqueta de tipos seleccionados ('Todos los tipos' o la lista). */
  tiposLabel: string;
  filters: SubledgerFilters;
  /** Nombre de la categoría cuando el submayor es de una sola cuenta. */
  categoriaNombre?: string;
}

function periodLabel(filters: SubledgerFilters): string {
  return `${filters.from} — ${filters.to}`;
}

const n2 = (v: number | null | undefined): number | '' =>
  v == null || !Number.isFinite(v) ? '' : Number(v.toFixed(2));

// ── Excel ───────────────────────────────────────────────────────────────────

const MONEY_ZFMT = '#,##0.00';

export async function exportSubledgerExcel(
  result: AllSubledgerResult,
  ctx: SubledgerExportContext,
): Promise<void> {
  const XLSX = (await import('@e965/xlsx')).default ?? (await import('@e965/xlsx'));
  const { data, filas } = result;
  const ind = data.indicadores;

  // Hoja 1 — Submayor: una fila por PARTIDA (todas las columnas contables).
  const head = [
    'Fecha económica', 'ID asiento', 'Evento', 'Estado', 'Tipo documental',
    'Nº documento', 'ID documento origen', 'Concepto', 'Cuenta', 'Nombre cuenta',
    'Clase', 'Contrapartidas', 'DEBE (CUP)', 'HABER (CUP)', 'Saldo acumulado',
    'Moneda original', 'Importe original', 'Tasa documentada', 'Contabilizado el',
  ];
  const body = filas.map((r) => [
    r.economic_date,
    r.entry_id,
    subledgerEventLabel(r.event),
    r.status === 'reversed' ? 'Reversado' : r.event === 'anulacion' ? 'Anulación (compensatorio)' : 'Contabilizado',
    r.document_type,
    r.document_number ?? '',
    r.document_id ?? '',
    (r.description ?? '').trim(),
    r.category_code,
    r.category_name,
    r.category_clase,
    r.contrapartidas ?? '',
    n2(r.debe),
    n2(r.haber),
    n2(r.saldo_acumulado),
    r.currency_origin ?? '',
    r.amount_origin == null ? '' : Number(r.amount_origin.toFixed(2)),
    r.exchange_rate == null ? '' : Number(Number(r.exchange_rate).toFixed(6)),
    (r.posted_at ?? '').slice(0, 19).replace('T', ' '),
  ]);
  const aoa: (string | number)[][] = [
    ['SUBMAYOR CONTABLE POR MOVIMIENTOS'],
    ['ADNegocio — Motor de partida doble · Información automática'],
    ['Establecimiento:', ctx.storeName],
    ['Tipo(s) de movimiento:', ctx.tiposLabel],
    ['Período:', periodLabel(ctx.filters)],
    ['Generación contable:', data.generacion?.code ?? '—'],
    ['Moneda contable:', 'CUP'],
    ['Generado:', new Date().toLocaleString('es-CU')],
    [],
    head,
    ...body,
    [],
    ['TOTALES DEL PERÍODO CONSULTADO'],
    ['Partidas (líneas de asiento)', ind.movimientos],
    ['Asientos', ind.asientos],
    ['Total Debe (CUP)', Number(ind.debe.toFixed(2))],
    ['Total Haber (CUP)', Number(ind.haber.toFixed(2))],
    ['Diferencia Debe − Haber (CUP)', Number(ind.diferencia.toFixed(2))],
    ['Asientos equilibrados', ind.asientos_equilibrados],
    ['Asientos desequilibrados', ind.asientos_desequilibrados],
    ['Documentos con incidencias pendientes', ind.con_incidencias],
    ...(data.saldo_inicial != null
      ? ([
          ['Saldo inicial de la cuenta (CUP)', Number(data.saldo_inicial.toFixed(2))],
          ['Saldo final de la cuenta (CUP)', Number((data.saldo_final ?? 0).toFixed(2))],
        ] as (string | number)[][])
      : []),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const range = XLSX.utils.decode_range(ws['!ref'] ?? 'A1');
  for (let r = 9; r <= range.e.r; r++) {
    for (const c of [12, 13, 14, 16]) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell && cell.t === 'n') cell.z = MONEY_ZFMT;
    }
  }
  ws['!cols'] = [
    { wch: 12 }, { wch: 20 }, { wch: 15 }, { wch: 20 }, { wch: 16 },
    { wch: 16 }, { wch: 20 }, { wch: 42 }, { wch: 18 }, { wch: 34 },
    { wch: 10 }, { wch: 34 }, { wch: 14 }, { wch: 14 }, { wch: 16 },
    { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 19 },
  ];
  ws['!freeze'] = { xSplit: 0, ySplit: 10 };

  // Hoja 2 — Resumen: desglose por tipo documental y por moneda (FIN-009:
  // cada grupo de moneda es homogéneo; nunca se suman monedas distintas).
  const resAoa: (string | number)[][] = [
    ['RESUMEN DEL SUBMAYOR CONTABLE'],
    ['Establecimiento', ctx.storeName],
    ['Tipo(s) de movimiento', ctx.tiposLabel],
    ['Período', periodLabel(ctx.filters)],
    ['Generación contable', data.generacion?.code ?? '—'],
    ['Cuenta (si aplica)', ctx.categoriaNombre ?? 'Todas'],
    [],
    ['POR TIPO DOCUMENTAL'],
    ['Tipo', 'Nombre', 'Asientos', 'Partidas', 'Debe (CUP)', 'Haber (CUP)'],
    ...data.por_tipo.map((t) => [
      t.tipo, t.nombre ?? '', t.asientos, t.lineas, n2(t.debe), n2(t.haber),
    ]),
    [],
    ['POR MONEDA ORIGINAL (sin mezclas: importe nominal de cada moneda)'],
    ['Moneda', 'Movimientos', 'Importe nominal', 'Referencia contable (CUP)'],
    ...data.monedas.map((mm) => [
      mm.moneda, mm.movimientos, n2(mm.importe), n2(mm.importe_cup),
    ]),
    [],
    ['COMPROBACIÓN DE PARTIDA DOBLE'],
    ['Partidas', ind.movimientos],
    ['Asientos', ind.asientos],
    ['Total Debe (CUP)', Number(ind.debe.toFixed(2))],
    ['Total Haber (CUP)', Number(ind.haber.toFixed(2))],
    ['Diferencia (CUP)', Number(ind.diferencia.toFixed(2))],
    ['Asientos equilibrados', ind.asientos_equilibrados],
    ['Asientos desequilibrados', ind.asientos_desequilibrados],
    [],
    ['Exportadas = total del servidor', `${filas.length} = ${ind.movimientos}`],
    ['Fecha de generación', new Date().toLocaleString('es-CU')],
  ];
  const wsRes = XLSX.utils.aoa_to_sheet(resAoa);
  const rrange = XLSX.utils.decode_range(wsRes['!ref'] ?? 'A1');
  for (let r = 0; r <= rrange.e.r; r++) {
    for (const c of [1, 2, 3, 4, 5]) {
      const cell = wsRes[XLSX.utils.encode_cell({ r, c })];
      if (cell && cell.t === 'n') cell.z = MONEY_ZFMT;
    }
  }
  wsRes['!cols'] = [{ wch: 36 }, { wch: 36 }, { wch: 14 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Submayor');
  XLSX.utils.book_append_sheet(wb, wsRes, 'Resumen');
  const safeStore = ctx.storeName.replace(/[^a-zA-Z0-9._-]+/g, '_');
  XLSX.writeFile(wb, `submayor_contable_${ctx.filters.from}_${ctx.filters.to}_${safeStore}.xlsx`);
}

// ── PDF ─────────────────────────────────────────────────────────────────────

export async function exportSubledgerPdf(
  result: AllSubledgerResult,
  ctx: SubledgerExportContext,
): Promise<void> {
  const doc = await createPDFDocument('l', 'pt', 'a4'); // horizontal: columnas contables
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 28;
  const { data, filas } = result;
  const ind = data.indicadores;
  const fmt = (n: number) => n.toFixed(2);

  // Encabezado del reporte (FASE 7): identidad, establecimiento, título,
  // tipo(s), período, generación, fecha/hora y moneda.
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('SUBMAYOR CONTABLE POR MOVIMIENTOS', marginX, 34);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`ADNegocio · Motor de partida doble — Información automática`, marginX, 48);
  doc.text(`Establecimiento: ${ctx.storeName}`, marginX, 60);
  doc.text(`Tipo(s) de movimiento: ${ctx.tiposLabel}`, marginX, 72);
  doc.text(`Período consultado: ${periodLabel(ctx.filters)}`, marginX, 84);
  if (ctx.categoriaNombre) {
    doc.text(`Cuenta: ${ctx.categoriaNombre}`, marginX, 96);
  }
  doc.text(`Generación contable: ${data.generacion?.code ?? '—'}`, marginX, ctx.categoriaNombre ? 108 : 96);
  doc.text(`Moneda contable: CUP`, marginX, ctx.categoriaNombre ? 120 : 108);
  doc.text(
    `Generado: ${new Date().toLocaleString('es-CU', { dateStyle: 'short', timeStyle: 'short' })}`,
    pageWidth - marginX,
    ctx.categoriaNombre ? 120 : 108,
    { align: 'right' },
  );
  const headerBottom = ctx.categoriaNombre ? 128 : 116;
  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.8);
  doc.line(marginX, headerBottom, pageWidth - marginX, headerBottom);

  const body = filas.map((r) => [
    r.economic_date,
    `${r.document_type} · ${subledgerEventLabel(r.event)}`,
    r.document_number || (r.document_id ? r.document_id.slice(0, 8) : '—'),
    r.category_code,
    r.contrapartidas ?? '—',
    r.debe != null ? Number(r.debe.toFixed(2)) : '',
    r.haber != null ? Number(r.haber.toFixed(2)) : '',
    Number(r.saldo_acumulado.toFixed(2)),
    (r.description ?? '').trim().slice(0, 48) || '—',
  ]);

  const autoTable = (await import('jspdf-autotable')).default;
  autoTable(doc, {
    startY: headerBottom + 8,
    head: [[
      'Fecha', 'Tipo · Evento', 'Documento', 'Cuenta', 'Contrapartida',
      'DEBE', 'HABER', 'Saldo acum.', 'Concepto',
    ]],
    body: body.length ? body : [['', '', '', '', '', '', '', '', 'Sin movimientos con los filtros aplicados']],
    theme: 'grid',
    styles: {
      font: 'helvetica', fontSize: 7, cellPadding: 2.2,
      textColor: [20, 20, 20] as [number, number, number],
      lineColor: [175, 175, 175] as [number, number, number], lineWidth: 0.15,
    },
    headStyles: {
      fillColor: [235, 235, 235] as [number, number, number],
      textColor: [0, 0, 0] as [number, number, number],
      fontStyle: 'bold' as const,
    },
    // Encabezados repetidos en cada página; autoTable nunca corta una fila.
    showHead: 'everyPage',
    columnStyles: {
      5: { halign: 'right' as const },
      6: { halign: 'right' as const },
      7: { halign: 'right' as const },
    },
    didParseCell: (cellData) => {
      if (cellData.section === 'body' && cellData.column.index === 7) {
        const raw = cellData.cell.raw;
        if (typeof raw === 'number' && raw < 0) {
          cellData.cell.styles.textColor = [190, 30, 30] as [number, number, number];
        }
      }
    },
    margin: { left: marginX, right: marginX, top: 56, bottom: 54 },
  });

  // Totales y comprobación de partida doble (FASE 7 y FASE 6).
  let cursor = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? (headerBottom + 20);
  cursor += 18;
  const lineas: [string, string][] = [
    ['Partidas (líneas de asiento)', String(ind.movimientos)],
    ['Asientos', String(ind.asientos)],
    ['Total Debe (CUP)', fmt(ind.debe)],
    ['Total Haber (CUP)', fmt(ind.haber)],
    ['Diferencia Debe − Haber (CUP)', fmt(ind.diferencia)],
    ['Asientos equilibrados', String(ind.asientos_equilibrados)],
    ['Asientos desequilibrados', String(ind.asientos_desequilibrados)],
    ['Documentos con incidencias pendientes', String(ind.con_incidencias)],
    ...(data.saldo_inicial != null
      ? ([
          ['Saldo inicial de la cuenta (CUP)', fmt(data.saldo_inicial)],
          ['Saldo final de la cuenta (CUP)', fmt(data.saldo_final ?? 0)],
        ] as [string, string][])
      : []),
  ];
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('RESUMEN DE COMPROBACIÓN DE PARTIDA DOBLE', marginX, cursor);
  cursor += 12;
  for (const [label, value] of lineas) {
    if (cursor > pageHeight - 60) {
      doc.addPage();
      cursor = 56;
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(label, marginX, cursor);
    doc.text(value, marginX + 230, cursor, { align: 'right' });
    cursor += 11;
  }
  // Desglose por moneda original (FIN-009: sin mezclas).
  if (data.monedas.length > 0) {
    if (cursor > pageHeight - 100) {
      doc.addPage();
      cursor = 56;
    }
    cursor += 6;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('DESGLOSE POR MONEDA ORIGINAL (importes nominales; las monedas no se suman entre sí)', marginX, cursor);
    cursor += 12;
    for (const mm of data.monedas) {
      if (cursor > pageHeight - 60) {
        doc.addPage();
        cursor = 56;
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.text(
        `${mm.moneda}: ${mm.movimientos} movimientos · nominal ${mm.importe.toFixed(2)} ${mm.moneda} · referencia contable ${mm.importe_cup.toFixed(2)} CUP`,
        marginX,
        cursor,
      );
      cursor += 11;
    }
  }

  // Pie por página: identidad + numeración.
  const totalPaginas = doc.getNumberOfPages();
  for (let p = 1; p <= totalPaginas; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(110, 110, 110);
    doc.text(
      `Generado por ADNegocio · ${ctx.storeName} · Submayor contable (${ctx.tiposLabel}) · ${periodLabel(ctx.filters)}`,
      marginX,
      pageHeight - 18,
    );
    doc.text(`Página ${p} de ${totalPaginas}`, pageWidth - marginX, pageHeight - 18, { align: 'right' });
    doc.setTextColor(0, 0, 0);
  }

  doc.save(`submayor_contable_${ctx.filters.from}_${ctx.filters.to}.pdf`);
}
