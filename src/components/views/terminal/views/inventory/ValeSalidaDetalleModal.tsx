'use client';

/**
 * ValeSalidaDetalleModal — Detalle documental «VALE DE SALIDA».
 *
 * El usuario pulsa «Ver» sobre un vale y aquí ve EL DOCUMENTO REAL
 * (requisito 7/8 del brief de profesionalización), no un expandible técnico:
 *
 *   Encabezado:  VALE DE SALIDA · slip_number · estado · fecha
 *   Datos:       responsable, concepto (notes), OT relacionada, almacén
 *   Cuerpo:      tabla de productos — Producto | Código | Cantidad (con unidad) |
 *                Costo unitario | Costo total
 *   Pie:         trazabilidad documental (creador, devolución/anulación + motivo)
 *   Movimientos: los movimientos de inventario generados por este vale
 *                (stock_movements.reference_id = issue_slips.id — relación REAL
 *                auditada en migraciones; el documento no se reconstruye, se lee).
 *
 * NO duplica lógica: los datos del vale llegan ya cargados por la query RLS
 * de ValesSalidaView; los movimientos se consultan con el mismo cliente RLS.
 * Reutiliza DocumentStatusBadge (estados reales completed/voided/reversed) y
 * el diccionario movementPresentation para etiquetar tipos de movimiento.
 */

import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  FileText,
  FileDown,
  Factory,
  Undo2,
  ArrowLeftRight,
  Package,
  Loader2,
  AlertTriangle,
  PencilLine,
} from 'lucide-react';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { apiFetch } from '@/lib/api-fetch';
import { useAuthStore } from '@/store';
import { exportSc208ForVale, type Sc208ExportOptions } from '@/lib/legal/sc208';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { BaseModal } from '@/components/ui/BaseModal';
import { DocumentStatusBadge } from '@/components/ui/DocumentStatusBadge';
import {
  obtenerEtiquetaMovimiento,
  obtenerClaseBadgeMovimiento,
  obtenerIconoMovimiento,
} from '@/lib/inventory/movementPresentation';
import { formatearCantidad } from '@/lib/inventory/kardexPeriod';

// Re-export del tipo para que la vista padre y este modal comparten UNA forma.
export type ValeSalidaItem = {
  id: string;
  slip_id: string;
  product_id: string;
  variant_id: string | null;
  production_order_item_id: string | null;
  quantity: number;
  unit_cost: number;
  total_cost: number;
  products?: { name: string; sku: string | null; unit_of_measure?: string | null } | null;
};

export type ValeSalidaDoc = {
  id: string;
  store_id: string;
  slip_number: string;
  /** MISIÓN RES. 11 (2026-10-31): 'pending' = guardado En Revisión (sin
   * descontar stock hasta confirm_vale_salida). */
  status: 'pending' | 'completed' | 'voided' | 'reversed';
  production_order_id: string | null;
  notes: string;
  total_cost: number;
  created_by: string;
  created_at: string;
  confirmed_at?: string | null;
  confirmed_by?: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  items?: ValeSalidaItem[];
  creator?: { full_name: string } | null;
  voider?: { full_name: string } | null;
  confirmer?: { full_name: string } | null;
  production_orders?: { order_number: string; order_type: string } | null;
};

// ─────────────────────────────────────────────────────────────────────────────
// Movimientos del vale (stock_movements.reference_id = issue_slips.id)
// ─────────────────────────────────────────────────────────────────────────────

interface MovimientoVale {
  id: string;
  created_at: string;
  movement_type: string;
  quantity_change: number;
  reference_doc: string | null;
  product?: { name?: string | null; sku?: string | null; unit_of_measure?: string | null } | null;
}

function useMovimientosVale(slipId: string | null, enabled: boolean, storeId: string | null) {
  return useQuery({
    queryKey: ['vale-salida-movimientos', slipId],
    // ADNEGOCIO-ARCH-INVENTORY-PILOT-004: los movimientos del vale se sirven
    // server-side por la puerta del dominio — misma selección, mismo filtro
    // reference_id y mismo orden cronológico ascendente.
    queryFn: async () => {
      if (!slipId || !storeId) return [] as MovimientoVale[];
      const res = await apiFetch<{ movements: MovimientoVale[] }>(
        `/api/inventory/stock/vales/movements?slipId=${slipId}&storeId=${storeId}`,
      );
      return res.movements;
    },
    enabled: enabled && !!slipId,
    staleTime: 30_000,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Componente
// ─────────────────────────────────────────────────────────────────────────────

interface ValeSalidaDetalleModalProps {
  open: boolean;
  onClose: () => void;
  vale: ValeSalidaDoc | null;
  /** Tienda activa: la puerta de inventario exige storeId para las lecturas. */
  storeId?: string | null;
  /** Nombre del almacén (tienda activa) para el encabezado documental. */
  storeName?: string | null;
  /** El vale completado puede devolverse (espejo de la matriz de acciones). */
  canReverse: boolean;
  onReverse: (vale: ValeSalidaDoc) => void;
  /** MEJORA 1.1: continuar la edición del vale «En Revisión» (mismo documento). */
  onEdit?: (vale: ValeSalidaDoc) => void;
}

export function ValeSalidaDetalleModal({
  open,
  onClose,
  vale,
  storeId,
  storeName,
  canReverse,
  onReverse,
  onEdit,
}: ValeSalidaDetalleModalProps) {
  // Default `[]`: en TanStack Query v5 `data` es `TData | undefined`; los ternarios
  // de render (loadingMovs / errorMovs) no reducen el tipo y `next build` falla con TS18048.
  const { data: movimientos = [], isLoading: loadingMovs, error: errorMovs } = useMovimientosVale(
    vale?.id ?? null,
    open,
    storeId ?? null
  );

  // MISIÓN RESOLUCIÓN 11 — exportación SC-2-08 «Vale de Entrega o Devolución».
  // Solo lectura: no muta el vale ni ningún registro. RLS: tienda activa.
  const { user } = useAuthStore();
  const [isExportingSc208, setIsExportingSc208] = useState(false);

  // MISIÓN CP-WH-EXIT-VOUCHER-PDF-VALUATION-001 (2026-11-20): control de
  // valorización de la exportación. Default MARCADO = comportamiento vigente
  // (PDF valorizado) — sin sorpresas para el usuario existente. La elección
  // aplica EXCLUSIVAMENTE a la exportación solicitada: no modifica el
  // documento almacenado, sus datos, el movimiento de inventario ni su
  // contabilización (la generación del PDF es 100% lectura).
  const [incluirValoresPdf, setIncluirValoresPdf] = useState(true);

  const handleExportSc208 = async () => {
    // MEJORA 1.2: los vales «En Revisión» también se exportan (el documento
    // existe y su estado real «Pendiente» se imprime; el saldo en existencia
    // se muestra como proyección documentada al pie). Guard de tipo inicial
    // conservado: sin vale no se exporta.
    if (!vale) return;
    setIsExportingSc208(true);
    try {
      const opciones: Sc208ExportOptions = { incluirValores: incluirValoresPdf };
      await exportSc208ForVale(vale, user?.activeStoreId, opciones);
      toast.success(
        incluirValoresPdf
          ? `Modelo SC-2-08 valorizado generado (${vale.slip_number})`
          : `Modelo SC-2-08 sin valorar (físico) generado (${vale.slip_number})`,
      );
    } catch {
      toast.error('No se pudo generar el PDF SC-2-08. Intente nuevamente.');
    } finally {
      setIsExportingSc208(false);
    }
  };

  const items = useMemo(() => vale?.items ?? [], [vale]);
  const totalLineas = items.length;
  // Cantidad total SOLO como conteo de líneas/unidades del documento — no se
  // suman costos aquí (total_cost ya viene del servidor).
  const resumenLineas = `${totalLineas} ${totalLineas === 1 ? 'línea' : 'líneas'}`;

  return (
    <BaseModal
      open={open}
      onOpenChange={o => { if (!o) onClose(); }}
      aria-label={`Detalle del Vale de Salida ${vale?.slip_number ?? ''}`}
      maxWidth="sm:max-w-3xl"
      title={
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-xl font-black uppercase tracking-tight">Vale de Salida</span>
          {vale && (
            <>
              <span className="font-mono text-sm font-black text-primary">{vale.slip_number}</span>
              <DocumentStatusBadge type="issue_slip" status={vale.status} size="xs" />
            </>
          )}
        </div>
      }
      description={
        vale
          ? `Documento de salida de inventario · ${formatDate(vale.created_at)}`
          : 'Documento de salida de inventario'
      }
      footer={
        <div className="flex items-center justify-between gap-2 w-full">
          <p className="text-[10px] text-muted-foreground font-bold hidden sm:block">
            {vale?.status === 'pending'
              ? 'Vale en revisión: el stock se descontará al confirmarlo.'
              : 'El stock ya fue descontado al emitir el documento.'}
          </p>
          <div className="flex items-center gap-2 ml-auto flex-wrap justify-end">
            {/* MEJORA 1.1 (ADN-OPS-SALES-IMPROVEMENTS-001): continuar la edición
                del vale En Revisión — recupera observaciones, productos y
                cantidades del documento ORIGINAL (mismo identificador). */}
            {vale && vale.status === 'pending' && onEdit && (
              <Button
                type="button"
                variant="outline"
                onClick={() => onEdit(vale)}
                className="h-9 px-4 rounded-lg gap-1.5 font-bold border-primary/60! bg-primary/10! text-primary hover:bg-primary! hover:text-white!"
                aria-label={`Continuar edición del vale en revisión ${vale.slip_number}`}
              >
                <PencilLine className="w-4 h-4" aria-hidden="true" />
                Continuar edición
              </Button>
            )}
            {/* MEJORA 1.2: la exportación SC-2-08 está disponible para TODOS los
                estados (incluidos los vales En Revisión, que se imprimen con su
                estado real y el saldo como proyección documentada). */}
            {vale && (
              <>
                {/* MISIÓN CP-WH-EXIT-VOUCHER-PDF-VALUATION-001: control de
                    valorización del PDF. Marcado = valorizado (comportamiento
                    vigente); desmarcado = solo físico, sin importes. */}
                <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-1.5">
                  <Checkbox
                    id="vale-salida-pdf-incluir-valores"
                    checked={incluirValoresPdf}
                    onCheckedChange={(v: boolean | 'indeterminate') => setIncluirValoresPdf(v === true)}
                    disabled={isExportingSc208}
                    aria-label="Incluir valores en el PDF (Vale de Salida valorizado)"
                  />
                  <Label
                    htmlFor="vale-salida-pdf-incluir-valores"
                    className="text-[11px] font-bold leading-tight cursor-pointer select-none"
                  >
                    Incluir valores en el PDF
                    <span className="hidden md:inline font-normal text-muted-foreground">
                      {' '}(Vale de Salida valorizado)
                    </span>
                  </Label>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleExportSc208}
                  disabled={isExportingSc208}
                  className="h-9 px-4 rounded-lg gap-1.5 font-bold"
                  aria-label="Exportar el vale como modelo oficial SC-2-08 Vale de Entrega o Devolución en PDF"
                >
                  {isExportingSc208 ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <FileDown className="w-4 h-4" aria-hidden="true" />
                  )}
                  {isExportingSc208 ? 'Generando…' : 'Exportar SC-2-08 (PDF)'}
                </Button>
              </>
            )}
            {vale && vale.status === 'completed' && canReverse && (
              <Button
                type="button"
                variant="outline"
                onClick={() => onReverse(vale)}
                className="h-9 px-4 rounded-lg gap-1.5 font-bold border-purple-500/70! bg-purple-500/20! text-purple-700 dark:text-purple-300 hover:bg-purple-500! hover:text-white! dark:hover:bg-purple-500! dark:hover:text-white!"
              >
                <Undo2 className="w-4 h-4" aria-hidden="true" />
                Devolver
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose} className="h-9 rounded-lg">
              Cerrar
            </Button>
          </div>
        </div>
      }
    >
      {!vale ? (
        <p className="text-sm text-muted-foreground text-center py-10">
          No hay documento seleccionado.
        </p>
      ) : (
        <div className="space-y-5">
          {/* ── Aviso de vale en revisión (misión Res. 11, 2026-10-31) ── */}
          {vale.status === 'pending' && (
            <div className="rounded-xl border border-warning/40 bg-warning/5 p-3" role="status">
              <p className="text-xs font-black text-warning uppercase tracking-widest flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                Vale en revisión — sin efecto en inventario todavía
              </p>
              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                El documento fue guardado para revisión. El stock y las OT <span className="font-bold">no</span> se
                han descontado: ocurrirá al confirmarlo desde el listado del módulo (el costo se recalculará
                servidor con el costo promedio vigente en ese momento). Los costos mostrados abajo son
                estimados del momento del guardado.
              </p>
            </div>
          )}

          {/* ── Datos del documento ── */}
          <section aria-label="Datos del documento">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
              <Dato etiqueta="Responsable" valor={vale.creator?.full_name || '—'} />
              <Dato etiqueta="Almacén" valor={storeName || '—'} />
              <Dato
                etiqueta="Concepto"
                valor={vale.notes || '—'}
                full
              />
              {vale.production_orders && (
                <Dato
                  etiqueta="Orden relacionada"
                  valor={`OT ${vale.production_orders.order_number} · ${vale.production_orders.order_type}`}
                  icon={<Factory className="w-3.5 h-3.5 inline mr-1 -mt-0.5" aria-hidden="true" />}
                />
              )}
              <Dato etiqueta="Emitido" valor={formatDate(vale.created_at)} />
              {vale.total_cost > 0 && (
                <Dato etiqueta="Costo total" valor={formatCurrency(vale.total_cost)} mono />
              )}
            </div>
          </section>

          {/* ── Productos ── */}
          <section aria-label="Productos del vale">
            <EncabezadoSeccion icon={<Package className="w-3.5 h-3.5" aria-hidden="true" />}>
              Productos ({resumenLineas})
            </EncabezadoSeccion>
            {items.length === 0 ? (
              <p className="text-xs text-muted-foreground italic py-3">
                Este vale no tiene líneas de producto registradas.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50 border-b border-border">
                    <tr>
                      <th className="p-2.5 text-left font-black uppercase text-[10px] tracking-widest text-muted-foreground">Producto</th>
                      <th className="p-2.5 text-left font-black uppercase text-[10px] tracking-widest text-muted-foreground">Código</th>
                      <th className="p-2.5 text-right font-black uppercase text-[10px] tracking-widest text-muted-foreground">Cantidad</th>
                      <th className="p-2.5 text-right font-black uppercase text-[10px] tracking-widest text-muted-foreground hidden sm:table-cell">Costo unit.</th>
                      <th className="p-2.5 text-right font-black uppercase text-[10px] tracking-widest text-muted-foreground hidden sm:table-cell">Costo total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map(it => {
                      // Unidad REAL del producto (embed products.unit_of_measure).
                      // La cantidad se muestra tal como fue registrada en el vale;
                      // la unidad identifica el tipo, nunca se inventa una.
                      const unidad = it.products?.unit_of_measure?.trim() || '';
                      const sufijo = unidad ? ` ${unidad}` : '';
                      return (
                        <tr key={it.id} className="border-b border-border/50 last:border-0 hover:bg-muted/20">
                          <td className="p-2.5 font-bold max-w-[240px] truncate" title={it.products?.name || undefined}>
                            {it.products?.name || 'Producto eliminado'}
                          </td>
                          <td className="p-2.5 font-mono text-muted-foreground">
                            {it.products?.sku || '—'}
                          </td>
                          <td className="p-2.5 text-right font-black tabular-nums whitespace-nowrap">
                            {formatearCantidad(it.quantity)}{sufijo}
                          </td>
                          <td className="p-2.5 text-right tabular-nums text-muted-foreground hidden sm:table-cell">
                            {it.unit_cost != null ? formatCurrency(it.unit_cost) : '—'}
                          </td>
                          <td className="p-2.5 text-right tabular-nums font-bold hidden sm:table-cell">
                            {it.total_cost != null ? formatCurrency(it.total_cost) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  {vale.total_cost > 0 && (
                    <tfoot>
                      <tr className="border-t border-border bg-muted/30">
                        <td colSpan={4} className="p-2.5 text-right font-black uppercase text-[10px] tracking-widest text-muted-foreground">
                          Costo total del documento
                        </td>
                        <td className="p-2.5 text-right font-black tabular-nums">
                          {formatCurrency(vale.total_cost)}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </section>

          {/* ── Movimientos de inventario generados ── */}
          <section aria-label="Movimientos de inventario del vale">
            <EncabezadoSeccion icon={<ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />}>
              Movimientos de inventario
            </EncabezadoSeccion>
            {loadingMovs ? (
              <p className="text-xs text-muted-foreground flex items-center gap-1.5 py-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Cargando movimientos…
              </p>
            ) : errorMovs ? (
              <p className="text-xs text-warning flex items-center gap-1.5 py-2">
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                No se pudieron cargar los movimientos.
              </p>
            ) : movimientos.length === 0 ? (
              <p className="text-xs text-muted-foreground italic py-2">
                {vale.status === 'pending'
                  ? 'Sin movimientos: el vale está en revisión y todavía no ha descontado stock.'
                  : 'Sin movimientos vinculados a este documento.'}
              </p>
            ) : (
              <ul className="rounded-lg border border-border divide-y divide-border/50 overflow-hidden">
                {movimientos.map(m => {
                  const Icon = obtenerIconoMovimiento(m.movement_type);
                  const qc = m.quantity_change ?? 0;
                  const unidad = m.product?.unit_of_measure?.trim() || '';
                  const sufijo = unidad ? ` ${unidad}` : '';
                  return (
                    <li key={m.id} className="flex items-center gap-2.5 px-2.5 py-2 text-xs bg-card">
                      <span className={cn(
                        'inline-flex items-center gap-1 font-black uppercase px-2 py-0.5 rounded-full border whitespace-nowrap',
                        obtenerClaseBadgeMovimiento(m.movement_type)
                      )}>
                        <Icon className="w-3 h-3" aria-hidden="true" />
                        {obtenerEtiquetaMovimiento(m.movement_type)}
                      </span>
                      <span className="font-bold truncate flex-1" title={m.product?.name || undefined}>
                        {m.product?.name || 'Producto'}
                      </span>
                      <span className="text-muted-foreground whitespace-nowrap">{formatDate(m.created_at)}</span>
                      <span className={cn(
                        'font-black tabular-nums whitespace-nowrap',
                        qc > 0 ? 'text-success' : qc < 0 ? 'text-destructive' : 'text-muted-foreground'
                      )}>
                        {qc > 0 ? `+${formatearCantidad(qc)}` : qc < 0 ? `−${formatearCantidad(Math.abs(qc))}` : '0'}
                        {sufijo}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* ── Trazabilidad documental (solo campos reales) ── */}
          <section aria-label="Trazabilidad documental">
            <EncabezadoSeccion icon={<FileText className="w-3.5 h-3.5" aria-hidden="true" />}>
              Trazabilidad
            </EncabezadoSeccion>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
              <Dato etiqueta="Creado por" valor={vale.creator?.full_name || '—'} />
              <Dato etiqueta="Fecha de creación" valor={formatDate(vale.created_at)} />
              {vale.status === 'reversed' && (
                <>
                  <Dato etiqueta="Devuelto por" valor={vale.voider?.full_name || '—'} />
                  <Dato etiqueta="Fecha de devolución" valor={vale.voided_at ? formatDate(vale.voided_at) : '—'} />
                  {vale.void_reason && <Dato etiqueta="Motivo" valor={vale.void_reason} full />}
                </>
              )}
              {vale.status === 'voided' && (
                <>
                  <Dato etiqueta="Anulado por" valor={vale.voider?.full_name || '—'} />
                  <Dato etiqueta="Fecha de anulación" valor={vale.voided_at ? formatDate(vale.voided_at) : '—'} />
                  {vale.void_reason && <Dato etiqueta="Motivo" valor={vale.void_reason} full />}
                </>
              )}
              {vale.status === 'completed' && vale.confirmed_at && (
                <>
                  <Dato etiqueta="Confirmado por" valor={vale.confirmer?.full_name || '—'} />
                  <Dato etiqueta="Fecha de confirmación" valor={formatDate(vale.confirmed_at)} />
                </>
              )}
              {vale.status === 'pending' && (
                <p className="text-[10px] text-muted-foreground italic sm:col-span-2 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                  Pendiente de confirmación: Confírmalo desde el listado para aplicar la salida de inventario.
                </p>
              )}
              {vale.status === 'completed' && (
                <p className="text-[10px] text-muted-foreground italic sm:col-span-2 flex items-center gap-1">
                  <ArrowLeftRight className="w-3 h-3" aria-hidden="true" />
                  La devolución de este vale generará la entrada compensatoria de inventario.
                </p>
              )}
            </div>
          </section>
        </div>
      )}
    </BaseModal>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Átomos locales de presentación
// ─────────────────────────────────────────────────────────────────────────────

function Dato({
  etiqueta,
  valor,
  full,
  mono,
  icon,
}: {
  etiqueta: string;
  valor: React.ReactNode;
  full?: boolean;
  mono?: boolean;
  icon?: React.ReactNode;
}) {
  return (
    <div className={cn('flex flex-col', full && 'sm:col-span-2')}>
      <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
        {icon}
        {etiqueta}
      </span>
      <span className={cn('font-bold break-words', mono && 'font-mono')}>{valor}</span>
    </div>
  );
}

function EncabezadoSeccion({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-1.5 mb-2">
      {icon}
      {children}
    </p>
  );
}
