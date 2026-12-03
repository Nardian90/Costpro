'use client';

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { Plus, Search, Ban, Undo2, Copy, X, Loader2, Eye, FileDown, RefreshCcw, ChevronDown, ChevronUp, CheckCircle2, ClipboardCheck, LayoutList, List } from 'lucide-react';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — la vista ya NO construye consultas
// Supabase: toda operación (lecturas y escrituras de ajustes) consume la
// puerta de datos del dominio (/api/inventory/stock/adjustments/**).
import { apiFetch } from '@/lib/api-fetch';
import { useAuthStore } from '@/store';
import { toast } from 'sonner';
import { exportSc216ForAdjustment } from '@/lib/legal/sc216';
import { DocumentStatusBadge, canReverse } from '@/components/ui/DocumentStatusBadge';
import { canReverseDocumentInStore } from '@/lib/roles';
import { ReverseDocumentModal } from '@/components/ui/ReverseDocumentModal';
import { DuplicateDocumentModal } from '@/components/ui/DuplicateDocumentModal';
import { DestructiveConfirmModal } from '@/components/ui/DestructiveConfirmModal';
import { BaseModal } from '@/components/ui/BaseModal';
import { PrimaryButton, SecondaryButton } from '@/components/ui/atomic';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebounce } from '@/hooks/ui/useDebounce';

// ──────────────────────────────────────────────────────────────────────────
// Tipos (T1: sin `any`)
// ──────────────────────────────────────────────────────────────────────────
interface AdjustmentDoc {
  id: string;
  store_id: string;
  status: 'pending' | 'confirmed' | 'reversed' | 'voided';
  reason: string;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  confirmed_at: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
  // Trazabilidad de inventario físico (misión 2026-10-23): el ajuste recuerda
  // su inventario de origen — etiqueta persistida, no texto manual.
  source_physical_inventory_id?: string | null;
  source_physical_inventory?: { pi_number: string; cutoff_date: string; blind_mode: boolean } | null;
  items?: AdjustmentItem[];
  creator?: { full_name: string } | null;
}

interface AdjustmentItem {
  id: string;
  adjustment_id: string;
  product_id: string;
  expected_quantity: number;
  counted_quantity: number;
  products?: { name: string; sku: string | null } | null;
}

interface ProductSearchResult {
  id: string;
  name: string;
  sku: string | null;
  stock_current: number;
  cost_average: number;
}

const touch = 'min-h-[44px]';

// ──────────────────────────────────────────────────────────────────────────
// Modo de visualización (misión 2026-11-07): alternancia tarjetas/tabla con
// el MISMO patrón del módulo hermano Vales de Salida (toggle + localStorage).
// ──────────────────────────────────────────────────────────────────────────
type AdjustmentsViewMode = 'cards' | 'table';
const VIEW_MODE_KEY = 'ajustes_documentales_view_mode';

// ──────────────────────────────────────────────────────────────────────────
// Helper: mapear texto libre a enum de reason (T4)
// ──────────────────────────────────────────────────────────────────────────
function mapReasonToEnum(text: string): 'STOCKTAKE_SHRINKAGE' | 'STOCKTAKE_SURPLUS' | 'DAMAGED_GOODS' | 'OTHER' {
  const lower = text.toLowerCase();
  if (lower.includes('dañ') || lower.includes('roto') || lower.includes('deterioro')) return 'DAMAGED_GOODS';
  if (lower.includes('merma') || lower.includes('falta') || lower.includes('perdid')) return 'STOCKTAKE_SHRINKAGE';
  if (lower.includes('sobra') || lower.includes('exceso') || lower.includes('superavit')) return 'STOCKTAKE_SURPLUS';
  return 'OTHER';
}

export default function InventoryAdjustmentsView() {
  const { user } = useAuthStore();
  const storeId = user?.activeStoreId;
  // W9.5 B-10: gate de rol (espejo de can_reverse_document) — admin/manager/encargado
  const canReverseAdj = canReverseDocumentInStore(user, storeId ?? '', 'adjustment');
  // R-05/INV-005 (CP-BRA-INV005-FIN011-CLOSURE-001): la CONFIRMACIÓN exige el
  // MISMO rol de gestión que la reversión (admin/superadmin o membresía activa
  // admin|manager|encargado en la tienda). Espejo del guard server-side en
  // confirm_inventory_adjustment (has_store_role_as, migración 20261126170000).
  // La UI es conveniencia: la última barrera SIEMPRE es el RPC.
  const canConfirmAdj = canReverseDocumentInStore(user, storeId ?? '', 'adjustment');
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'confirmed' | 'reversed' | 'voided'>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [reverseTarget, setReverseTarget] = useState<{ id: string; label: string } | null>(null);
  const [duplicateTarget, setDuplicateTarget] = useState<{ id: string; label: string; itemCount?: number } | null>(null);
  const [voidTarget, setVoidTarget] = useState<AdjustmentDoc | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<AdjustmentDoc | null>(null);
  const [expandedDoc, setExpandedDoc] = useState<string | null>(null);
  // Toggle tabla/tarjetas (patrón de Vales de Salida; preferencia persistida).
  const [viewMode, setViewMode] = useState<AdjustmentsViewMode>(() => {
    if (typeof window === 'undefined') return 'cards';
    const saved = window.localStorage.getItem(VIEW_MODE_KEY);
    return saved === 'table' ? 'table' : 'cards';
  });
  useEffect(() => {
    try { window.localStorage.setItem(VIEW_MODE_KEY, viewMode); } catch { /* SSR/privado */ }
  }, [viewMode]);

  // T3: TanStack Query en vez de useState manual
  const { data: docs = [], isLoading, refetch } = useQuery({
    queryKey: ['inventory-adjustments', storeId],
    queryFn: async () => {
      if (!storeId) return [] as AdjustmentDoc[];
      // PUERTA DE INVENTARIO (PILOT-003): misma selección (el embed ambiguo de
      // profiles con hint !fk_created_by del FIX PGRST201 2026-10-23 y el
      // etiquetado de inventario físico lo resuelve el servidor), mismo orden
      // y límite — solo cambia la tubería (apiFetch → ruta API → puerta →
      // JWT del usuario + RLS).
      const res = await apiFetch<{ adjustments: AdjustmentDoc[] }>(
        `/api/inventory/stock/adjustments?storeId=${encodeURIComponent(storeId)}`,
      );
      return res.adjustments || [];
    },
    enabled: !!storeId,
    staleTime: 30_000,
  });

  const filtered = useMemo(() => {
    return docs.filter(d => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (!search) return true;
      const term = search.toLowerCase();
      return d.reason?.toLowerCase().includes(term) || d.notes?.toLowerCase().includes(term);
    });
  }, [docs, search, statusFilter]);

  // Fase 1 C3 → PILOT-003: la puerta llama a la misma RPC server-side
  // (void_inventory_adjustment) con el actor de la sesión; el guard de
  // tienda del documento queda en el RPC como barrera final.
  const handleVoid = useCallback(async (doc: AdjustmentDoc) => {
    try {
      await apiFetch('/api/inventory/stock/adjustments/void', {
        method: 'POST',
        body: JSON.stringify({ adjustmentId: doc.id, storeId }),
      });
      toast.success('Ajuste anulado');
      queryClient.invalidateQueries({ queryKey: ['inventory-adjustments'] });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error('Error: ' + msg);
    }
  }, [storeId, queryClient]);

  // Fase 1 C1+C2 → PILOT-003: la puerta llama a la misma RPC transaccional
  // (confirm_inventory_adjustment: lock FOR UPDATE + guard INV-005 + stock +
  // kardex + auditoría en una transacción). R-05: la RPC rechaza con
  // ERR_ADJUSTMENT_CONFIRMATION_NOT_ALLOWED a quien no tenga rol de gestión —
  // la puerta preserva el código/mensaje y el mapeo de la UI queda intacto.
  const handleConfirm = useCallback(async (doc: AdjustmentDoc) => {
    try {
      const res = await apiFetch<{ itemsApplied: number }>('/api/inventory/stock/adjustments/confirm', {
        method: 'POST',
        body: JSON.stringify({ adjustmentId: doc.id, storeId }),
      });
      toast.success(`Ajuste confirmado: ${res.itemsApplied || 0} producto(s) aplicado(s) al inventario`);
      queryClient.invalidateQueries({ queryKey: ['inventory-adjustments'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('ERR_ADJUSTMENT_CONFIRMATION_NOT_ALLOWED')) {
        toast.error('No autorizado: la confirmación de ajustes requiere rol de gestión (admin, manager o encargado en esta tienda)');
      } else if (msg.includes('ERR_NOT_PENDING')) {
        toast.error('El ajuste ya no está pendiente — refresca la lista');
      } else {
        toast.error('Error: ' + msg);
      }
    }
  }, [storeId, queryClient]);

  // MISIÓN RESOLUCIÓN 11 — exportación SC-2-16 «Ajuste de Inventario».
  // Solo lectura: no muta el ajuste ni el inventario. RLS: tienda activa.
  const [isExportingSc216Id, setIsExportingSc216Id] = useState<string | null>(null);

  const handleExportSc216 = useCallback(async (doc: AdjustmentDoc) => {
    setIsExportingSc216Id(doc.id);
    try {
      await exportSc216ForAdjustment(
        {
          id: doc.id,
          status: doc.status,
          reason: doc.reason,
          notes: doc.notes,
          created_at: doc.created_at,
          reversed_at: doc.reversed_at,
          reversal_reason: doc.reversal_reason,
          source_physical_inventory: doc.source_physical_inventory
            ? { pi_number: doc.source_physical_inventory.pi_number, cutoff_date: doc.source_physical_inventory.cutoff_date }
            : null,
          items: (doc.items || []).map(it => ({
            expected_quantity: it.expected_quantity,
            counted_quantity: it.counted_quantity,
            products: it.products,
          })),
          creator: doc.creator,
        },
        storeId,
      );
      toast.success(`Modelo SC-2-16 generado (${doc.id.slice(0, 8)})`);
    } catch {
      toast.error('No se pudo generar el PDF SC-2-16. Intente nuevamente.');
    } finally {
      setIsExportingSc216Id(null);
    }
  }, [storeId]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between">
        <div>
          <h2 className="text-xl font-black uppercase tracking-tight">Ajustes Documentales</h2>
          <p className="text-xs text-muted-foreground">Documentos de ajuste de inventario (+/- stock y costo)</p>
        </div>
        <button onClick={() => setShowCreate(true)} className={cn('flex items-center gap-2 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-black uppercase hover:opacity-90', touch)}>
          <Plus className="w-4 h-4" /> Nuevo Ajuste
        </button>
      </div>

      {/* Search + Filtro por estado (S1) */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex-1 min-w-[200px] relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por motivo o nota..."
            className={cn('w-full pl-10 pr-4 rounded-xl border border-border bg-background text-sm', touch)} />
        </div>
        <select
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value as typeof statusFilter)}
          className={cn('px-3 rounded-xl border border-border bg-background text-xs font-bold uppercase', touch)}
          aria-label="Filtrar por estado"
        >
          <option value="all">Todos</option>
          <option value="pending">En Proceso</option>
          <option value="confirmed">Confirmados</option>
          <option value="reversed">Revertidos</option>
          <option value="voided">Anulados</option>
        </select>
        <button onClick={() => refetch()} className={cn('p-2 rounded-xl border border-border hover:bg-muted', touch)} aria-label="Recargar">
          {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCcw className="w-4 h-4" />}
        </button>

        {/* MISIÓN 2026-11-07 — toggle tabla/tarjetas (mismo patrón que Vales de
            Salida: preferencia persistida y filtros/búsqueda intactos). */}
        <div className="flex items-center rounded-xl border border-border overflow-hidden" role="group" aria-label="Modo de visualización">
          <button
            type="button"
            onClick={() => setViewMode('cards')}
            aria-pressed={viewMode === 'cards'}
            title="Ver como tarjetas"
            aria-label="Modo tarjetas"
            className={cn('px-3 py-2 inline-flex items-center gap-1.5 text-xs font-black uppercase transition-colors', viewMode === 'cards' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}
          >
            <LayoutList className="w-4 h-4" aria-hidden="true" />
            <span className="hidden md:inline">Tarjetas</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            aria-pressed={viewMode === 'table'}
            title="Ver como tabla"
            aria-label="Modo tabla"
            className={cn('px-3 py-2 inline-flex items-center gap-1.5 text-xs font-black uppercase transition-colors border-l border-border', viewMode === 'table' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}
          >
            <List className="w-4 h-4" aria-hidden="true" />
            <span className="hidden md:inline">Tabla</span>
          </button>
        </div>
      </div>

      {/* List — tarjetas (patrón original) o tabla (misión 2026-11-07);
          los filtros y la búsqueda se conservan en ambos modos. */}
      {isLoading ? (
        <div className="flex items-center justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-20">
          <RefreshCcw className="w-12 h-12 text-muted-foreground/30 mx-auto mb-3" />
          <p className="text-sm font-bold text-muted-foreground">No hay ajustes documentales</p>
          <p className="text-xs text-muted-foreground mt-1">Crea un nuevo ajuste con el botón de arriba</p>
        </div>
      ) : viewMode === 'table' ? (
        <TablaAjustes
          docs={filtered}
          canReverseAdj={canReverseAdj}
          canConfirmAdj={canConfirmAdj}
          isExportingSc216Id={isExportingSc216Id}
          expandedDoc={expandedDoc}
          onToggleExpand={(id) => setExpandedDoc(expandedDoc === id ? null : id)}
          onExportSc216={handleExportSc216}
          onVoid={(d) => setVoidTarget(d)}
          onConfirm={(d) => setConfirmTarget(d)}
          onReverse={(d) => setReverseTarget({
            id: d.id,
            label: `Ajuste ${d.id.slice(0, 8)} • ${d.notes || d.reason}`,
          })}
          onDuplicate={(d) => setDuplicateTarget({
            id: d.id,
            label: `Ajuste ${d.id.slice(0, 8)} • ${d.notes || d.reason}`,
            itemCount: d.items?.length,
          })}
        />
      ) : (
        <div className="grid gap-2">
          {filtered.map(d => {
            const diff = d.items?.reduce((s, i) => s + (i.counted_quantity - i.expected_quantity), 0) ?? 0;
            const valueDiff = d.items?.reduce((s, i) => {
              // S5: mostrar diferencia de valor por item en el expandible
              return s + (i.counted_quantity - i.expected_quantity);
            }, 0) ?? 0;
            return (
            <div key={d.id} className="p-4 rounded-xl border border-border bg-card hover:border-primary/30 transition-all">
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <span className="font-mono text-xs font-black text-primary">{d.id.slice(0, 8)}</span>
                    <DocumentStatusBadge type="adjustment" status={d.status} size="xs" />
                    {d.source_physical_inventory_id && d.source_physical_inventory && (
                      <button
                        onClick={() => {
                          window.history.pushState({}, '', '/?view=physical_inventory');
                          window.dispatchEvent(new PopStateEvent('popstate'));
                        }}
                        className="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-primary hover:bg-primary/20"
                        title={`Ajuste generado desde el inventario físico ${d.source_physical_inventory.pi_number} (corte ${formatDate(d.source_physical_inventory.cutoff_date)})${d.source_physical_inventory.blind_mode ? ' · conteo ciego' : ''} — clic para abrir Inventario Físico`}
                      >
                        <ClipboardCheck className="w-3 h-3" />
                        Inventario Físico {d.source_physical_inventory.pi_number}
                      </button>
                    )}
                    {diff !== 0 && (
                      <span className={cn('text-[10px] font-black', diff > 0 ? 'text-success' : 'text-destructive')}>
                        {diff > 0 ? '+' : ''}{diff} uds
                      </span>
                    )}
                  </div>
                  <p
                    className="text-sm font-bold truncate max-w-full break-words"
                    title={d.notes || d.reason}
                  >
                    {d.notes || d.reason}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(d.created_at)} • {d.creator?.full_name || '—'}
                    {d.source_physical_inventory && (
                      <span className="text-muted-foreground/70">
                        {' '}• motivo: {d.reason === 'STOCKTAKE_SHRINKAGE' ? 'faltante de inventario físico' : d.reason === 'STOCKTAKE_SURPLUS' ? 'sobrante de inventario físico' : d.reason}
                      </span>
                    )}
                  </p>
                  {d.items && d.items.length > 0 && (
                    <button
                      onClick={() => setExpandedDoc(expandedDoc === d.id ? null : d.id)}
                      className="text-xs text-primary font-bold mt-1 flex items-center gap-1"
                    >
                      {d.items.length} producto(s)
                      {expandedDoc === d.id ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => handleExportSc216(d)}
                    disabled={isExportingSc216Id === d.id}
                    className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-border hover:bg-primary hover:text-foreground transition-all active:scale-95 disabled:opacity-50"
                    title="Exportar como modelo oficial SC-2-16 Ajuste de Inventario (PDF)"
                    aria-label={`Exportar el ajuste ${d.id.slice(0, 8)} como modelo oficial SC-2-16 en PDF`}
                  >
                    {isExportingSc216Id === d.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
                  </button>
                  {d.items && d.items.length > 0 && (
                    <button
                      onClick={() => setExpandedDoc(expandedDoc === d.id ? null : d.id)}
                      className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-border hover:bg-primary hover:text-foreground transition-all active:scale-95"
                      title="Ver items"
                      aria-label="Ver items del ajuste"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                  )}
                  {d.status === 'pending' && (
                    <>
                      <button
                        onClick={() => setVoidTarget(d)}
                        className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-destructive/40 bg-destructive/5 text-destructive hover:bg-destructive hover:text-white transition-all active:scale-95"
                        title="Anular ajuste (sin efecto en stock)"
                        aria-label="Anular ajuste"
                      >
                        <Ban className="w-4 h-4" />
                      </button>
                      {canConfirmAdj ? (
                        <button
                          onClick={() => setConfirmTarget(d)}
                          className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-success/40 bg-success/5 text-success hover:bg-success hover:text-white transition-all active:scale-95"
                          title="Confirmar ajuste (aplica al inventario)"
                          aria-label="Confirmar ajuste"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                        </button>
                      ) : (
                        <button
                          disabled
                          className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-border/40 text-muted-foreground/50 cursor-not-allowed"
                          title="No autorizado: la confirmación requiere rol de gestión (admin, manager o encargado en esta tienda)"
                          aria-label="Confirmar ajuste no disponible: requiere rol de gestión"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  )}
                  {canReverse('adjustment', d.status) && canReverseAdj && (
                    <button
                      onClick={() => setReverseTarget({
                        id: d.id,
                        label: `Ajuste ${d.id.slice(0, 8)} • ${d.notes || d.reason}`,
                      })}
                      className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-purple-500/40 bg-purple-500/5 text-purple-500 dark:text-purple-400 hover:bg-purple-500 hover:text-white dark:hover:text-black transition-all active:scale-95"
                      title="Revertir ajuste (invierte stock + kardex)"
                      aria-label="Revertir ajuste"
                    >
                      <Undo2 className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    onClick={() => setDuplicateTarget({
                      id: d.id,
                      label: `Ajuste ${d.id.slice(0, 8)} • ${d.notes || d.reason}`,
                      itemCount: d.items?.length,
                    })}
                    className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-blue-500/40 bg-blue-500/5 text-blue-500 hover:bg-blue-500 hover:text-white transition-all active:scale-95"
                    title="Duplicar ajuste"
                    aria-label="Duplicar ajuste"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>
              </div>
              {expandedDoc === d.id && d.items && (
                <div className="mt-3 pt-3 border-t border-border/50 space-y-1">
                  {d.items.map(item => {
                    const itemDiff = item.counted_quantity - item.expected_quantity;
                    return (
                    <div key={item.id} className="flex items-center justify-between text-xs gap-2">
                      <span className="font-bold flex-1 truncate">{item.products?.name || '—'}</span>
                      <span className="font-mono text-muted-foreground whitespace-nowrap">
                        {item.expected_quantity} → {item.counted_quantity}
                        <span className={cn('ml-2 font-black', itemDiff > 0 ? 'text-success' : itemDiff < 0 ? 'text-destructive' : 'text-muted-foreground')}>
                          ({itemDiff > 0 ? '+' : ''}{itemDiff})
                        </span>
                      </span>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
            );
          })}
        </div>
      )}

      {/* Fase 2 C4: Modales customizados en vez de confirm() nativo */}
      <DestructiveConfirmModal
        isOpen={!!voidTarget}
        onClose={() => setVoidTarget(null)}
        title="Anular Ajuste"
        description="¿Confirmas que deseas anular este ajuste?"
        confirmName={voidTarget?.notes || voidTarget?.reason || ''}
        confirmNameLabel="Motivo del ajuste"
        warningText="El ajuste será marcado como anulado. Sin efecto en stock (los pendientes no movieron stock)."
        confirmLabel="Anular"
        onConfirm={async () => { if (voidTarget) await handleVoid(voidTarget); setVoidTarget(null); }}
        isSubmitting={false}
      />

      <BaseModal
        open={!!confirmTarget}
        onOpenChange={(open) => { if (!open) setConfirmTarget(null); }}
        title={<div className="flex items-center gap-2 text-success"><CheckCircle2 className="w-6 h-6" /><span>Confirmar Ajuste</span></div>}
        footer={
          <>
            <SecondaryButton label="Cancelar" onClick={() => setConfirmTarget(null)} className="flex-1" />
            <PrimaryButton label="Confirmar y Aplicar" onClick={async () => { if (confirmTarget) await handleConfirm(confirmTarget); setConfirmTarget(null); }} className="flex-1 !bg-success hover:!bg-success/90" />
          </>
        }
      >
        <div className="py-4 space-y-3">
          <p className="font-bold text-center text-sm">¿Confirmar el ajuste "{confirmTarget?.notes || confirmTarget?.reason}"?</p>
          <p className="text-xs text-muted-foreground text-center leading-relaxed">
            Esto aplicará los cambios al inventario inmediatamente. Los productos se actualizarán al stock contado y se registrarán movimientos en el kardex.
          </p>
          {confirmTarget?.items && (
            <div className="rounded-xl bg-muted/50 border border-border p-3 space-y-1">
              <p className="text-xs font-black uppercase text-muted-foreground mb-1">Resumen de cambios</p>
              {confirmTarget.items.map(item => {
                const itemDiff = item.counted_quantity - item.expected_quantity;
                return (
                <div key={item.id} className="flex items-center justify-between text-xs">
                  <span className="font-bold truncate flex-1">{item.products?.name || '—'}</span>
                  <span className={cn('font-mono font-black', itemDiff > 0 ? 'text-success' : itemDiff < 0 ? 'text-destructive' : 'text-muted-foreground')}>
                    {item.expected_quantity} → {item.counted_quantity} ({itemDiff > 0 ? '+' : ''}{itemDiff})
                  </span>
                </div>
                );
              })}
            </div>
          )}
        </div>
      </BaseModal>

      {showCreate && storeId && (
        <CreateAdjustmentModal
          storeId={storeId}
          onClose={() => setShowCreate(false)}
          onCreated={() => { queryClient.invalidateQueries({ queryKey: ['inventory-adjustments'] }); setShowCreate(false); }}
        />
      )}

      <ReverseDocumentModal
        isOpen={!!reverseTarget}
        onClose={() => setReverseTarget(null)}
        type="adjustment"
        docId={reverseTarget?.id || ''}
        docLabel={reverseTarget?.label}
      />

      <DuplicateDocumentModal
        isOpen={!!duplicateTarget}
        onClose={() => setDuplicateTarget(null)}
        type="adjustment"
        docId={duplicateTarget?.id || ''}
        docInfo={{ docLabel: duplicateTarget?.label, itemCount: duplicateTarget?.itemCount }}
      />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════
// Tabla de ajustes (misión 2026-11-07 — modo «tabla» del toggle)
// Mismos datos y acciones que las tarjetas; descripción truncada con
// tooltip y columnas de ancho acotado (sin scroll horizontal en escritorio).
// ═══════════════════════════════════════════════════════════════════════

interface TablaAjustesProps {
  docs: AdjustmentDoc[];
  canReverseAdj: boolean;
  canConfirmAdj: boolean;
  isExportingSc216Id: string | null;
  expandedDoc: string | null;
  onToggleExpand: (id: string) => void;
  onExportSc216: (doc: AdjustmentDoc) => void;
  onVoid: (doc: AdjustmentDoc) => void;
  onConfirm: (doc: AdjustmentDoc) => void;
  onReverse: (doc: AdjustmentDoc) => void;
  onDuplicate: (doc: AdjustmentDoc) => void;
}

function TablaAjustes({
  docs, canReverseAdj, canConfirmAdj, isExportingSc216Id, expandedDoc,
  onToggleExpand, onExportSc216, onVoid, onConfirm, onReverse, onDuplicate,
}: TablaAjustesProps) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-muted/30 text-muted-foreground font-black uppercase text-xs tracking-widest border-b border-border">
            <th className="p-3 text-left">ID</th>
            <th className="p-3 text-left">Fecha</th>
            <th className="p-3 text-left">Estado</th>
            <th className="p-3 text-left">Descripción / motivo</th>
            <th className="p-3 text-right">Productos</th>
            <th className="p-3 text-right">Diferencia</th>
            <th className="p-3 text-center">Acciones</th>
          </tr>
        </thead>
        <tbody>
          {docs.map(d => {
            const diff = d.items?.reduce((s, i) => s + (i.counted_quantity - i.expected_quantity), 0) ?? 0;
            return (
              <tr key={d.id} className="border-b border-border/50 hover:bg-muted/20 transition-colors align-top">
                <td className="p-3 font-mono text-xs font-black text-primary whitespace-nowrap">{d.id.slice(0, 8)}</td>
                <td className="p-3 text-xs whitespace-nowrap">
                  <div className="font-bold">{formatDate(d.created_at)}</div>
                  <div className="text-muted-foreground">{d.creator?.full_name || '—'}</div>
                </td>
                <td className="p-3">
                  <DocumentStatusBadge type="adjustment" status={d.status} size="xs" />
                </td>
                <td className="p-3 max-w-[280px]">
                  {/* Truncado con tooltip: una descripción extensa nunca ensancha la tabla. */}
                  <span className="block text-xs font-bold truncate" title={d.notes || d.reason}>
                    {d.notes || d.reason}
                  </span>
                  {d.source_physical_inventory && (
                    <span className="text-[10px] font-black uppercase text-muted-foreground">
                      Inventario Físico {d.source_physical_inventory.pi_number}
                    </span>
                  )}
                </td>
                <td className="p-3 text-right text-xs font-bold whitespace-nowrap">{d.items?.length || 0}</td>
                <td className={cn('p-3 text-right text-xs font-black whitespace-nowrap', diff > 0 ? 'text-success' : diff < 0 ? 'text-destructive' : 'text-muted-foreground')}>
                  {diff > 0 ? '+' : ''}{diff} uds
                </td>
                <td className="p-3">
                  <div className="flex items-center justify-center gap-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() => onExportSc216(d)}
                      disabled={isExportingSc216Id === d.id}
                      className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-border hover:bg-primary hover:text-foreground transition-all active:scale-95 disabled:opacity-50"
                      title="Exportar como modelo oficial SC-2-16 Ajuste de Inventario (PDF)"
                      aria-label={`Exportar el ajuste ${d.id.slice(0, 8)} como modelo oficial SC-2-16 en PDF`}
                    >
                      {isExportingSc216Id === d.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
                    </button>
                    {d.items && d.items.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onToggleExpand(d.id)}
                        className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-border hover:bg-primary hover:text-foreground transition-all active:scale-95"
                        title="Ver items"
                        aria-label={`Ver items del ajuste ${d.id.slice(0, 8)}`}
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    )}
                    {d.status === 'pending' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onVoid(d)}
                          className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-destructive/40 bg-destructive/5 text-destructive hover:bg-destructive hover:text-white transition-all active:scale-95"
                          title="Anular ajuste (sin efecto en stock)"
                          aria-label="Anular ajuste"
                        >
                          <Ban className="w-4 h-4" />
                        </button>
                        {canConfirmAdj ? (
                          <button
                            type="button"
                            onClick={() => onConfirm(d)}
                            className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-success/40 bg-success/5 text-success hover:bg-success hover:text-white transition-all active:scale-95"
                            title="Confirmar ajuste (aplica al inventario)"
                            aria-label="Confirmar ajuste"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled
                            className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-border/40 text-muted-foreground/50 cursor-not-allowed"
                            title="No autorizado: la confirmación requiere rol de gestión (admin, manager o encargado en esta tienda)"
                            aria-label="Confirmar ajuste no disponible: requiere rol de gestión"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                          </button>
                        )}
                      </>
                    )}
                    {canReverse('adjustment', d.status) && canReverseAdj && (
                      <button
                        type="button"
                        onClick={() => onReverse(d)}
                        className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-purple-500/40 bg-purple-500/5 text-purple-500 dark:text-purple-400 hover:bg-purple-500 hover:text-white dark:hover:text-black transition-all active:scale-95"
                        title="Revertir ajuste (invierte stock + kardex)"
                        aria-label="Revertir ajuste"
                      >
                        <Undo2 className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDuplicate(d)}
                      className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-blue-500/40 bg-blue-500/5 text-blue-500 hover:bg-blue-500 hover:text-white transition-all active:scale-95"
                      title="Duplicar ajuste"
                      aria-label="Duplicar ajuste"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                  </div>
                  {/* Detalle expandible (equivalente al de tarjetas). */}
                  {expandedDoc === d.id && d.items && (
                    <div className="mt-2 space-y-1 text-left">
                      {d.items.map(item => {
                        const itemDiff = item.counted_quantity - item.expected_quantity;
                        return (
                          <div key={item.id} className="flex items-center justify-between text-xs gap-2">
                            <span className="font-bold flex-1 truncate">{item.products?.name || '—'}</span>
                            <span className="font-mono text-muted-foreground whitespace-nowrap">
                              {item.expected_quantity} → {item.counted_quantity}
                              <span className={cn('ml-2 font-black', itemDiff > 0 ? 'text-success' : itemDiff < 0 ? 'text-destructive' : 'text-muted-foreground')}>
                                ({itemDiff > 0 ? '+' : ''}{itemDiff})
                              </span>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════
// Modal de Creación (Fase 3+4+5: tipado, debounce, validación)
// ═══════════════════════════════════════════════════════════════════════

function CreateAdjustmentModal({ storeId, onClose, onCreated }: {
  storeId: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<Array<{
    product_id: string;
    name: string;
    expected: number;
    counted: number;
    unitCost: number;
  }>>([]);
  const [productSearch, setProductSearch] = useState('');
  const [searchResults, setSearchResults] = useState<ProductSearchResult[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const debouncedSearch = useDebounce(productSearch, 300);

  // S4: debounce en búsqueda de productos — PILOT-003: la búsqueda pasa por
  // la puerta (mismas columnas y límite 5; el término se sanea server-side).
  useEffect(() => {
    if (debouncedSearch.length < 2) { setSearchResults([]); return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch<{ products: ProductSearchResult[] }>(
          `/api/inventory/stock/adjustments/products/search?storeId=${encodeURIComponent(storeId)}` +
          `&searchTerm=${encodeURIComponent(debouncedSearch)}`,
        );
        if (!cancelled) setSearchResults(res.products || []);
      } catch { if (!cancelled) setSearchResults([]); }
    })();
    return () => { cancelled = true; };
  }, [debouncedSearch, storeId]);

  function addProduct(p: ProductSearchResult) {
    // S3: validar que no se duplique
    if (items.some(i => i.product_id === p.id)) {
      toast.error('Este producto ya está en el ajuste');
      return;
    }
    setItems(prev => [...prev, {
      product_id: p.id,
      name: p.name,
      expected: p.stock_current,
      counted: p.stock_current,
      unitCost: p.cost_average || 0,
    }]);
    setProductSearch('');
    setSearchResults([]);
  }

  function removeItem(idx: number) {
    setItems(prev => prev.filter((_, i) => i !== idx));
  }

  function updateCounted(idx: number, value: number) {
    // S3: validar counted >= 0
    const safeValue = Math.max(0, value);
    setItems(prev => prev.map((item, i) => i === idx ? { ...item, counted: safeValue } : item));
  }

  const totalDiff = items.reduce((s, i) => s + (i.counted - i.expected), 0);
  const totalValueDiff = items.reduce((s, i) => s + (i.counted - i.expected) * i.unitCost, 0);

  async function handleSubmit() {
    if (!reason.trim()) { toast.error('El motivo es obligatorio'); return; }
    if (items.length === 0) { toast.error('Añade al menos 1 producto'); return; }
    setSubmitting(true);
    try {
      // T4: mapear motivo a enum
      const reasonEnum = mapReasonToEnum(reason);
      const fullNotes = `${reason}${notes ? ' — ' + notes : ''}`;

      // PILOT-003: UNA sola llamada al gateway — la puerta crea cabecera y
      // líneas como UNA unidad transaccional (antes: 2 INSERT independientes
      // del navegador; un fallo del segundo dejaba la cabecera huérfana).
      // El creador real lo fija el servidor con la sesión.
      await apiFetch('/api/inventory/stock/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          storeId,
          reason: reasonEnum,
          notes: fullNotes,
          items: items.map(i => ({
            product_id: i.product_id,
            expected_quantity: i.expected,
            counted_quantity: i.counted,
          })),
        }),
      });

      toast.success('Ajuste creado en estado "en proceso"');
      onCreated();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error('Error: ' + msg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-lg bg-card border border-border rounded-2xl shadow-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-black uppercase">Nuevo Ajuste Documental</h2>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-muted" aria-label="Cerrar"><X className="w-4 h-4" /></button>
        </div>

        <div>
          <label className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Motivo <span className="text-destructive">*</span></label>
          <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Ej: Conteo físico, corrección de inventario..."
            className={cn('w-full mt-1 px-3 rounded-xl border border-border bg-background text-sm', touch)} autoFocus />
        </div>

        <div>
          <label className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Notas (opcional)</label>
          <textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="Detalles adicionales..." rows={2}
            className={cn('w-full mt-1 px-3 rounded-xl border border-border bg-background text-sm resize-none', touch)} />
        </div>

        <div>
          <label className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Buscar producto</label>
          <div className="relative mt-1">
            <input value={productSearch} onChange={e => setProductSearch(e.target.value)} placeholder="Nombre o SKU..."
              className={cn('w-full px-3 rounded-xl border border-border bg-background text-sm', touch)} />
            {searchResults.length > 0 && (
              <div className="absolute z-10 w-full mt-1 rounded-xl border border-border bg-card shadow-lg max-h-48 overflow-y-auto">
                {searchResults.map(p => (
                  <button key={p.id} onClick={() => addProduct(p)} className="w-full text-left p-2 hover:bg-muted text-sm border-b border-border/30 last:border-0">
                    <span className="font-bold">{p.name}</span>
                    <span className="text-xs text-muted-foreground ml-2">{p.sku} • Stock: {p.stock_current}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {items.length > 0 && (
          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Productos del ajuste</label>
            {items.map((item, idx) => {
              const diff = item.counted - item.expected;
              return (
                <div key={idx} className="p-3 rounded-lg border border-border bg-muted/20 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold flex-1 truncate">{item.name}</span>
                    <button onClick={() => removeItem(idx)} className="text-destructive hover:bg-destructive/10 p-1 rounded"><X className="w-3 h-3" /></button>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-xs">
                    <div>
                      <label className="text-muted-foreground">Esperado</label>
                      <p className="font-mono font-bold">{item.expected}</p>
                    </div>
                    <div>
                      <label className="text-muted-foreground">Contado</label>
                      <input
                        type="number"
                        min="0"
                        value={item.counted}
                        onChange={e => updateCounted(idx, parseFloat(e.target.value) || 0)}
                        className="w-full px-2 py-1 rounded border border-border bg-background font-mono font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-muted-foreground">Diferencia</label>
                      <p className={cn('font-mono font-black', diff > 0 ? 'text-success' : diff < 0 ? 'text-destructive' : 'text-muted-foreground')}>
                        {diff > 0 ? '+' : ''}{diff}
                      </p>
                    </div>
                    {/* S5: mostrar valor de diferencia por item */}
                    <div>
                      <label className="text-muted-foreground">Valor diff</label>
                      <p className={cn('font-mono font-bold text-[10px]', diff * item.unitCost > 0 ? 'text-success' : diff * item.unitCost < 0 ? 'text-destructive' : 'text-muted-foreground')}>
                        {formatCurrency(diff * item.unitCost)}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
            <div className="flex items-center justify-between p-2 rounded-lg bg-primary/5 border border-primary/20 text-xs font-bold">
              <span>Total: <span className={cn(totalDiff > 0 ? 'text-success' : totalDiff < 0 ? 'text-destructive' : '')}>{totalDiff > 0 ? '+' : ''}{totalDiff} uds</span></span>
              <span>Valor: <span className={cn(totalValueDiff > 0 ? 'text-success' : totalValueDiff < 0 ? 'text-destructive' : '')}>{formatCurrency(totalValueDiff)}</span></span>
            </div>
          </div>
        )}

        <div className="flex gap-2 pt-2">
          <button onClick={onClose} className={cn('flex-1 px-4 rounded-xl border border-border font-black text-xs uppercase hover:bg-muted', touch)}>Cancelar</button>
          <button
            onClick={handleSubmit}
            disabled={submitting || !reason.trim() || items.length === 0}
            className={cn('flex-1 px-4 rounded-xl bg-primary text-primary-foreground font-black text-xs uppercase hover:opacity-90 disabled:opacity-40', touch)}
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : 'Crear Ajuste'}
          </button>
        </div>
      </div>
    </div>
  );
}
