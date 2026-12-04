'use client';

/**
 * ValeSalidaCreateModal — Flujo DEDICADO «Crear Vale de Salida».
 *
 * Requisito 1/3/13 del brief: desde el módulo Almacén → Vales de Salida la
 * intención es inequívoca («crear un documento de salida de almacén»), por lo
 * que el modal es PROPIO del módulo — NO reutiliza el carrito ni el checkout
 * de Vender (que sigue existiendo como mecanismo operativo independiente).
 *
 * La lógica de negocio NO se duplica (requisito 4): la emisión llama al MISMO
 * endpoint POST /api/vale-salida (Zod + RPC create_vale_salida server-side:
 * costo promedio, stock, sobreconsumo de OT, idempotencia, numeración
 * VS-NNNNNN-YYYY, movimientos issue_slip_out, audit_logs).
 *
 * Tres estados documentales explícitos (requisito 3):
 *   1. EDITANDO   — búsqueda de productos, líneas, concepto, OT opcional.
 *   2. CONFIRMANDO — resumen del documento + impacto de inventario +
 *                    advertencias; el acto definitivo es elegir:
 *                    · «Guardar en Revisión» (PRIMARY — estándar documental
 *                      de Ajustes Documentales, misión Res. 11 2026-10-31:
 *                      persiste el vale 'pending' SIN descontar stock; se
 *                      confirma después desde el listado) o
 *                    · «Emitir y confirmar ahora» (flujo histórico intacto:
 *                      create_vale_salida descuenta stock inmediatamente).
 *   3. REGISTRADO  — documento emitido con número real VS-NNNNNN-YYYY y el
 *                    estado resultante (En Revisión o Completado).
 *
 * El número NO se inventa en cliente: «se asignará al emitir».
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Package,
  Search,
  X,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  FileText,
  Factory,
  CheckCircle2,
  Loader2,
  Plus,
  ChevronDown,
  ClipboardList,
  Ban,
} from 'lucide-react';
import { cn, formatCurrency } from '@/lib/utils';
import { apiFetch } from '@/lib/api-fetch';
import { Button } from '@/components/ui/button';
import { BaseModal } from '@/components/ui/BaseModal';
import { Input } from '@/components/ui/input';
import { useAuthStore } from '@/store';
import { useProducts } from '@/hooks/api/useProducts';
import { useDebounce } from '@/hooks/ui/useDebounce';
import { formatearCantidad } from '@/lib/inventory/kardexPeriod';
import { useCrearValeSalida, type CrearValeResult } from './useCrearValeSalida';
// MEJORA 1.1 (ADN-OPS-SALES-IMPROVEMENTS-001): modo edición de vales
// «En Revisión» — reutiliza el MISMO modal del flujo de creación (una sola
// implementación del editor documental).
import type { ValeSalidaDoc } from './ValeSalidaDetalleModal';
import { DocumentStatusBadge } from '@/components/ui/DocumentStatusBadge';
import { formatDate } from '@/lib/utils';
// MISIÓN POLÍTICA TEMPORAL (2026-10-18): fecha operativa seleccionable en el
// flujo dedicado — MISMA infraestructura que Vender (paridad PR #1419):
// selector con min per-store + max=hoy (Habana), convención hoy→NOW()/≠hoy→mediodía
// y revalidación server-side ya existente en /api/vale-salida (422) + RPC gate.
import { OperationDatePicker, useOperationDateValidation } from '@/components/ui/OperationDatePicker';
import { resolvePosOperationDate } from '@/lib/pos/operation-date';
import { todayBusinessDay } from '@/lib/cash-report/period-attribution';
// MISIÓN FECHAS DE TRABAJO (2026-10-18): default = preferencia de trabajo
// del usuario para vales (válida contra los límites vivos) o HOY.
import { useApplyWorkDateDefault } from '@/hooks/ui/useWorkDateDefault';
import { toast } from 'sonner';

// ─────────────────────────────────────────────────────────────────────────────
// Tipos locales (espejo de los datos reales disponibles)
// ─────────────────────────────────────────────────────────────────────────────

type ProductoPos = {
  id: string;
  name: string;
  sku?: string | null;
  unit_of_measure?: string | null;
  stock_current?: number;
  cost_average?: number | null;
  product_variants?: Array<{ id: string; name: string; sku?: string | null; conversion_factor?: number }> | null;
};

interface LineaVale {
  /** Clave estable product_id|variant_id (una línea por producto+variante). */
  key: string;
  product_id: string;
  variant_id: string | null;
  name: string;
  sku?: string | null;
  unidad: string;
  stock: number;
  costo: number;
  quantity: number;
  /** Línea de OT asociada (requisito RPC: opcional, solo si hay OT). */
  production_order_item_id: string | null;
}

interface ProductionOrder {
  id: string;
  order_number: string;
  order_type: string;
  status: string;
  customer_name?: string | null;
}

interface ProductionOrderItem {
  id: string;
  order_id: string;
  product_id: string;
  variant_id: string | null;
  budgeted_qty: number;
  actual_qty: number;
}

type Paso = 'editando' | 'confirmando' | 'registrado';

const claveLinea = (productId: string, variantId: string | null) =>
  `${productId}|${variantId ?? 'null'}`;

// ─────────────────────────────────────────────────────────────────────────────
// Componente
// ─────────────────────────────────────────────────────────────────────────────

export interface ValeSalidaCreateModalProps {
  open: boolean;
  onClose: () => void;
  /** UUID de la tienda activa. */
  storeId: string | null;
  /** Nombre del almacén activo para el encabezado documental. */
  storeName?: string | null;
  /** Callback tras emitir: el padre invalida queries y puede abrir el detalle. */
  onEmitido: (resultado: CrearValeResult) => void;
  /**
   * MEJORA 1.1: vale «En Revisión» a editar. Cuando está presente, el modal
   * abre en MODO EDICIÓN: recupera líneas/observaciones del documento ORIGINAL
   * y guarda cambios vía PUT /api/vale-salida/[id] (conserva identificador,
   * numeración, fechas, creador y estado 'pending').
   */
  valeEditar?: ValeSalidaDoc | null;
  /** MEJORA 1.1: callback tras actualizar un vale en revisión. */
  onActualizado?: (resultado: CrearValeResult) => void;
}

export function ValeSalidaCreateModal({
  open,
  onClose,
  storeId,
  storeName,
  onEmitido,
  valeEditar = null,
  onActualizado,
}: ValeSalidaCreateModalProps) {
  const { user } = useAuthStore();
  const esEdicion = !!valeEditar && valeEditar.status === 'pending';

  // ── Paso documental ──
  const [paso, setPaso] = useState<Paso>('editando');
  const [resultado, setResultado] = useState<CrearValeResult | null>(null);

  // ── Cabecera documental ──
  const [notas, setNotas] = useState('');
  const [productionOrderId, setProductionOrderId] = useState<string | null>(null);
  // MISIÓN POLÍTICA TEMPORAL: fecha operativa del vale. Default HOY (Habana).
  const [valeDate, setValeDate] = useState<string>(todayBusinessDay());
  const [valeDateTouched, setValeDateTouched] = useState(false);
  useApplyWorkDateDefault('vale_salida', !valeDateTouched && valeDate === todayBusinessDay(), setValeDate, storeId);
  // Tope superior del selector: HOY como día de negocio (America/Havana).
  const maxFechaOperativa = todayBusinessDay();
  const valeDateValidation = useOperationDateValidation(valeDate, storeId, maxFechaOperativa);

  // ── Líneas ──
  const [lineas, setLineas] = useState<LineaVale[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearch = useDebounce(searchTerm, 300);

  // ── OT (opcional) ──
  const [productionOrders, setProductionOrders] = useState<ProductionOrder[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [poItems, setPoItems] = useState<ProductionOrderItem[]>([]);

  const { isSubmitting, submitError, emitirVale, guardarEnRevision, actualizarEnRevision } = useCrearValeSalida();

  // Reset total al (re)abrir: flujo nuevo, sin arrastrar estado anterior.
  // MODO EDICIÓN (MEJORA 1.1): recupera líneas y observaciones del vale
  // original — continuar el trabajo exactamente desde donde se dejó.
  useEffect(() => {
    if (open) {
      setPaso('editando');
      setResultado(null);
      setNotas('');
      setProductionOrderId(null);
      setValeDate(todayBusinessDay());
      setLineas([]);
      setSearchTerm('');
      if (valeEditar && valeEditar.status === 'pending') {
        setNotas(valeEditar.notes || '');
        setProductionOrderId(valeEditar.production_order_id ?? null);
        setLineas(
          (valeEditar.items ?? []).map(it => ({
            key: claveLinea(it.product_id, it.variant_id ?? null),
            product_id: it.product_id,
            variant_id: it.variant_id ?? null,
            name: it.products?.name || 'Producto',
            sku: it.products?.sku ?? null,
            unidad: it.products?.unit_of_measure?.trim() || '',
            stock: 0, // se hidrata abajo desde inventory (tienda activa)
            costo: Number(it.unit_cost ?? 0),
            quantity: Number(it.quantity ?? 0),
            production_order_item_id: it.production_order_item_id ?? null,
          }))
        );
        // Hidratar el stock VIGENTE de cada producto del vale (misma fuente que
        // get_products_for_pos: inventory por tienda, cliente RLS del usuario).
        const ids = (valeEditar.items ?? []).map(it => it.product_id);
        if (ids.length > 0 && storeId) {
          let cancelled = false;
          (async () => {
            try {
              // ADNEGOCIO-ARCH-INVENTORY-PILOT-004: el stock vigente se sirve
              // server-side por la puerta del dominio (misma fuente inventory
              // por tienda, misma agregación por producto).
              const res = await apiFetch<{ stock: Array<{ product_id: string; quantity: number }> }>(
                '/api/inventory/stock/vales/stock',
                {
                  method: 'POST',
                  body: JSON.stringify({ storeId, productIds: ids }),
                },
              );
              if (cancelled) return;
              const stockPorProducto = new Map<string, number>();
              for (const row of (res.stock ?? [])) {
                stockPorProducto.set(row.product_id, (stockPorProducto.get(row.product_id) ?? 0) + Number(row.quantity ?? 0));
              }
              setLineas(prev => prev.map(l => ({ ...l, stock: stockPorProducto.get(l.product_id) ?? 0 })));
            } catch {
              // Sin stock → las validaciones client-side quedan deshabilitadas
              // para estas líneas; el servidor sigue siendo la última barrera.
            }
          })();
          return () => { cancelled = true; };
        }
      }
    }
  }, [open, valeEditar, storeId]);

  // Búsqueda de productos vía EL MISMO RPC que el POS (get_products_for_pos):
  // una sola fuente de verdad del catálogo. Solo busca con ≥2 caracteres
  // (evita catálogos completos en cada apertura).
  const habilitarBusqueda = open && !!storeId && debouncedSearch.trim().length >= 2;
  // `undefined` (no null) → useProducts queda DESHABILITADO sin búsqueda activa.
  const productosQuery = useProducts(habilitarBusqueda ? storeId : undefined, debouncedSearch.trim());
  const productosEncontrados = useMemo(() => {
    if (!habilitarBusqueda) return [] as ProductoPos[];
    const enVale = new Set(lineas.map(l => l.key));
    return ((productosQuery.data ?? []) as unknown as ProductoPos[])
      .filter(p => !enVale.has(claveLinea(p.id, null)))
      .slice(0, 12);
  }, [habilitarBusqueda, productosQuery.data, lineas]);

  // OTs activas de la tienda (misma consulta que el panel de Vender — paridad).
  const fetchProductionOrders = useCallback(async () => {
    if (!storeId) return;
    setLoadingOrders(true);
    try {
      // ADNEGOCIO-ARCH-INVENTORY-PILOT-004: OTs activas server-side por la
      // puerta del dominio — misma selección/filtro/orden/límite.
      const res = await apiFetch<{ orders: ProductionOrder[] }>(
        `/api/inventory/stock/vales/production-orders?storeId=${storeId}`,
      );
      setProductionOrders(res.orders ?? []);
    } catch {
      setProductionOrders([]);
    } finally {
      setLoadingOrders(false);
    }
  }, [storeId]);

  useEffect(() => {
    if (open) fetchProductionOrders();
  }, [open, fetchProductionOrders]);

  // Líneas de la OT seleccionada (para asociar productos ↔ líneas de OT).
  useEffect(() => {
    if (!productionOrderId) {
      setPoItems([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        // ADNEGOCIO-ARCH-INVENTORY-PILOT-004: items de la OT server-side por
        // la puerta del dominio (fail-closed: la OT debe ser de la tienda).
        const res = await apiFetch<{ items: ProductionOrderItem[] }>(
          `/api/inventory/stock/vales/production-orders/${productionOrderId}/items?storeId=${storeId}`,
        );
        if (!cancelled) setPoItems(res.items ?? []);
      } catch {
        if (!cancelled) setPoItems([]);
      }
    })();
    return () => { cancelled = true; };
  }, [productionOrderId]);

  // Con OT seleccionada: limpiar asociaciones que ya no corresponden
  // (misma regla del panel de Vender — sin asociaciones stale).
  useEffect(() => {
    if (!productionOrderId) {
      setLineas(prev => prev.map(l => (l.production_order_item_id ? { ...l, production_order_item_id: null } : l)));
      return;
    }
    setLineas(prev =>
      prev.map(l =>
        l.production_order_item_id && !poItems.some(pi => pi.id === l.production_order_item_id)
          ? { ...l, production_order_item_id: null }
          : l
      )
    );
  }, [productionOrderId, poItems]);

  // ── Acciones de líneas ──
  const agregarProducto = useCallback((p: ProductoPos) => {
    setLineas(prev => {
      if (prev.some(l => l.key === claveLinea(p.id, null))) return prev;
      return [
        ...prev,
        {
          key: claveLinea(p.id, null),
          product_id: p.id,
          variant_id: null,
          name: p.name,
          sku: p.sku ?? null,
          unidad: p.unit_of_measure?.trim() || '',
          stock: Number(p.stock_current ?? 0),
          costo: Number(p.cost_average ?? 0),
          quantity: 1,
          production_order_item_id: null,
        },
      ];
    });
    setSearchTerm('');
  }, []);

  const cambiarCantidad = useCallback((key: string, cantidad: number) => {
    setLineas(prev =>
      prev.map(l => (l.key === key ? { ...l, quantity: Math.max(0, Number.isFinite(cantidad) ? cantidad : 0) } : l))
    );
  }, []);

  const eliminarLinea = useCallback((key: string) => {
    setLineas(prev => prev.filter(l => l.key !== key));
  }, []);

  const asociarLineaOT = useCallback((key: string, poItemId: string | null) => {
    setLineas(prev => prev.map(l => (l.key === key ? { ...l, production_order_item_id: poItemId } : l)));
  }, []);

  // ── Validación (pre-confirmación; el servidor sigue siendo la última barrera) ──
  const advertencias = useMemo(() => {
    const lista: string[] = [];
    for (const l of lineas) {
      if (l.quantity <= 0) lista.push(`«${l.name}»: la cantidad debe ser mayor que cero.`);
      else if (l.quantity > l.stock)
        lista.push(`«${l.name}»: la cantidad (${formatearCantidad(l.quantity)}) supera el stock disponible (${formatearCantidad(l.stock)}${l.unidad ? ` ${l.unidad}` : ''}).`);
      if (l.production_order_item_id) {
        const pi = poItems.find(x => x.id === l.production_order_item_id);
        if (pi && l.quantity > Math.max(0, Number(pi.budgeted_qty) - Number(pi.actual_qty)))
          lista.push(`«${l.name}»: supera el presupuesto restante de la línea de OT.`);
      }
    }
    return lista;
  }, [lineas, poItems]);

  const validoParaConfirmar =
    lineas.length > 0 &&
    notas.trim().length > 0 &&
    lineas.every(l => l.quantity > 0) &&
    // MISIÓN POLÍTICA TEMPORAL: la fecha operativa debe ser válida (min per-store
    // inclusivo por día + max HOY Habana) para poder pasar a confirmación.
    valeDateValidation.valid;

  const costoEstimado = useMemo(
    () => lineas.reduce((s, l) => s + l.costo * l.quantity, 0),
    [lineas]
  );

  const otsLineaPorClave = useCallback(
    (l: LineaVale): ProductionOrderItem[] =>
      poItems.filter(
        pi => pi.product_id === l.product_id && (pi.variant_id ?? null) === (l.variant_id ?? null)
      ),
    [poItems]
  );

  // ── Emisión directa (paso CONFIRMANDO → REGISTRADO) ──
  // MISIÓN POLÍTICA TEMPORAL: convención canónica — HOY → no se envía
  // operation_date (el servidor estampa NOW(), timestamps reales del día);
  // fecha distinta → mediodía local (misma regla de Vender/Catálogo).
  // Flujo histórico intacto: descuenta stock en la misma transacción.
  const emitir = useCallback(async () => {
    if (!valeDateValidation.valid) {
      toast.error(valeDateValidation.error || 'La fecha del vale no es válida.', { duration: 8000 });
      return;
    }
    const result = await emitirVale({
      items: lineas.map(l => ({
        product_id: l.product_id,
        variant_id: l.variant_id,
        quantity: l.quantity,
        production_order_item_id: l.production_order_item_id,
      })),
      production_order_id: productionOrderId,
      notes: notas.trim(),
      operation_date: resolvePosOperationDate(valeDate),
    });
    if (result) {
      setResultado(result);
      setPaso('registrado');
      onEmitido(result);
    }
  }, [emitirVale, lineas, productionOrderId, notas, onEmitido, valeDate, valeDateValidation]);

  // ── Guardar en Revisión (paso CONFIRMANDO → REGISTRADO) ──
  // MISIÓN RESOLUCIÓN 11 (2026-10-31): persiste el vale en estado 'pending'
  // (En Revisión) SIN descontar stock — etapa intermedia del estándar
  // documental de Ajustes Documentales. La confirmación posterior (acción
  // explícita con sus validaciones) se realiza desde el listado del módulo.
  const guardarRevision = useCallback(async () => {
    if (!valeDateValidation.valid) {
      toast.error(valeDateValidation.error || 'La fecha del vale no es válida.', { duration: 8000 });
      return;
    }
    const result = await guardarEnRevision({
      items: lineas.map(l => ({
        product_id: l.product_id,
        variant_id: l.variant_id,
        quantity: l.quantity,
        production_order_item_id: l.production_order_item_id,
      })),
      production_order_id: productionOrderId,
      notes: notas.trim(),
      operation_date: resolvePosOperationDate(valeDate),
    });
    if (result) {
      setResultado(result);
      setPaso('registrado');
      onEmitido(result);
    }
  }, [guardarEnRevision, lineas, productionOrderId, notas, onEmitido, valeDate, valeDateValidation]);

  // ── MEJORA 1.1: guardar los cambios del vale en revisión (mismo documento,
  //      mismo identificador; el estado sigue «En Revisión») ──
  const guardarCambios = useCallback(async () => {
    if (!valeEditar) return;
    const result = await actualizarEnRevision(valeEditar.id, {
      items: lineas.map(l => ({
        product_id: l.product_id,
        variant_id: l.variant_id,
        quantity: l.quantity,
        production_order_item_id: l.production_order_item_id,
      })),
      production_order_id: productionOrderId,
      notes: notas.trim(),
    });
    if (result) {
      setResultado(result);
      setPaso('registrado');
      onActualizado?.(result);
    }
  }, [actualizarEnRevision, lineas, productionOrderId, notas, valeEditar, onActualizado]);

  // ── Anulación del borrador (paso REVISIÓN → descartar) ──
  // Descarta el documento EN CLIENTE antes de persistir nada: cero efectos
  // en inventario, numeración o auditoría. Si el vale ya se guardó «En
  // Revisión», la anulación correspondiente se hace desde el listado del
  // módulo (void_vale_salida con motivo y trazabilidad completa).
  const anularBorrador = useCallback(() => {
    if (isSubmitting) return;
    onClose();
    toast.info('Vale anulado antes de confirmar', {
      description: 'El borrador fue descartado: no se registró documento ni se movió stock.',
    });
  }, [isSubmitting, onClose]);

  // ── Render ──
  return (
    <BaseModal
      open={open}
      onOpenChange={o => { if (!o && !isSubmitting) onClose(); }}
      aria-label="Crear Vale de Salida"
      maxWidth="sm:max-w-3xl"
      title={
        esEdicion ? (
          <span className="text-xl font-black uppercase tracking-tight flex items-center gap-2 flex-wrap">
            <ClipboardList className="w-5 h-5 text-primary" aria-hidden="true" />
            Editar Vale de Salida
            {valeEditar && (
              <>
                <span className="font-mono text-sm text-primary">{valeEditar.slip_number}</span>
                <DocumentStatusBadge type="issue_slip" status="pending" size="xs" />
              </>
            )}
          </span>
        ) : (
          <span className="text-xl font-black uppercase tracking-tight flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-primary" aria-hidden="true" />
            Crear Vale de Salida
          </span>
        )
      }
      description={esEdicion ? 'Continúa la edición del vale guardado En Revisión — mismo documento y numeración' : 'Documento de salida de almacén sin venta comercial · Módulo Vales de Salida'}
      footer={
        paso === 'editando' ? (
          <div className="flex items-center justify-between gap-2 w-full">
            <p className="text-[10px] text-muted-foreground font-bold hidden sm:block">
              El número de documento se asigna automáticamente al emitir.
            </p>
            <Button
              type="button"
              onClick={() => setPaso('confirmando')}
              disabled={!validoParaConfirmar}
              className="h-10 rounded-lg font-black uppercase text-xs tracking-wide"
            >
              Revisar y continuar
              <ArrowRight className="w-4 h-4 ml-1.5" aria-hidden="true" />
            </Button>
          </div>
        ) : paso === 'confirmando' ? (
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPaso('editando')}
                disabled={isSubmitting}
                className="h-10 rounded-lg"
              >
                <ArrowLeft className="w-4 h-4 mr-1.5" aria-hidden="true" />
                Volver a editar
              </Button>
              {/* Anular el documento EN REVISIÓN CLIENTE (descarta el borrador
                  sin efectos). Un vale ya guardado «En Revisión» se anula desde
                  el listado con trazabilidad completa. En MODO EDICIÓN no se
                  ofrece: el documento ya está guardado; cerrar sin guardar lo
                  deja tal cual (sin cambios). */}
              {!esEdicion && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={anularBorrador}
                  disabled={isSubmitting}
                  className="h-10 rounded-lg text-destructive border-destructive/50 hover:bg-destructive hover:text-white dark:hover:text-white"
                  title="Descartar el borrador (sin efectos en inventario)"
                  aria-label="Descartar borrador del vale"
                >
                  <Ban className="w-4 h-4 mr-1.5" aria-hidden="true" />
                  Descartar
                </Button>
              )}
            </div>
            {/* MEJORA 1.1 (modo edición): un ÚNICO acto definitivo — guardar los
                cambios manteniendo el estado «En Revisión» (regla 7 del brief:
                el guardado conserva el estado; sin numeración nueva). El flujo
                de creación conserva sus DOS actos históricos intactos. */}
            {esEdicion ? (
              <Button
                type="button"
                onClick={guardarCambios}
                disabled={isSubmitting || lineas.length === 0}
                className="h-10 rounded-lg font-black uppercase text-xs tracking-wide border-warning/70! bg-warning/15! text-warning hover:bg-warning! hover:text-white!"
                title="Guardar los cambios del vale (conserva el estado En Revisión y su identificador)"
                aria-label="Guardar cambios del vale en revisión"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" aria-hidden="true" />
                    Guardando cambios…
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 mr-1.5" aria-hidden="true" />
                    Guardar cambios (En Revisión)
                  </>
                )}
              </Button>
            ) : (
            <div className="flex flex-col sm:flex-row items-stretch gap-2">
              <Button
                type="button"
                onClick={guardarRevision}
                disabled={isSubmitting || lineas.length === 0}
                className="h-10 rounded-lg font-black uppercase text-xs tracking-wide border-warning/70! bg-warning/15! text-warning hover:bg-warning! hover:text-white! flex-1"
                title="Guardar el vale en estado En Revisión (sin descontar stock): confírmalo después desde el listado"
                aria-label="Guardar en Revisión"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" aria-hidden="true" />
                    Guardando…
                  </>
                ) : (
                  <>
                    <ClipboardList className="w-4 h-4 mr-1.5" aria-hidden="true" />
                    Guardar en Revisión
                  </>
                )}
              </Button>
              <Button
                type="button"
                onClick={emitir}
                disabled={isSubmitting || lineas.length === 0}
                className="h-10 rounded-lg font-black uppercase text-xs tracking-wide flex-1"
                title="Emitir y confirmar ahora: descuenta el stock inmediatamente (flujo histórico)"
                aria-label="Emitir y confirmar ahora"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" aria-hidden="true" />
                    Emitiendo…
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 mr-1.5" aria-hidden="true" />
                    Emitir y confirmar ahora
                  </>
                )}
              </Button>
            </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-end gap-2 w-full">
            <Button
              type="button"
              onClick={onClose}
              className="h-10 rounded-lg font-black uppercase text-xs tracking-wide"
            >
              Listo
            </Button>
          </div>
        )
      }
    >
      {/* ─────────── PASO 1 · EDITANDO ─────────── */}
      {paso === 'editando' && (
        <div className="space-y-5">
          {/* Cabecera documental */}
          <section aria-label="Cabecera del documento" className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
            {/* MODO EDICIÓN (MEJORA 1.1): el documento existe — muestra número,
                fecha y estado REALES; el editor conserva el identificador. */}
            {esEdicion && valeEditar ? (
              <>
                <DatoCabecera etiqueta="Documento" valor={`Vale de Salida ${valeEditar.slip_number} · mismo identificador`} />
                <DatoCabecera etiqueta="Fecha del vale" valor={formatDate(valeEditar.created_at)} />
              </>
            ) : (
              <DatoCabecera etiqueta="Documento" valor="Vale de Salida · se asignará al emitir" />
            )}
            {/* MISIÓN POLÍTICA TEMPORAL: fecha operativa seleccionable (antes
                «Se registrará con la fecha actual» — sin opción). Min per-store
                (forward-only inclusivo por día) y max HOY Habana. En MODO
                EDICIÓN la fecha del documento ORIGINAL se conserva (read-only). */}
            <div className="sm:col-span-1">
              {esEdicion ? (
                <DatoCabecera etiqueta="Estado" valor="En Revisión — el stock NO se ha descontado" />
              ) : (
              <OperationDatePicker
                value={valeDate}
                onChange={(d) => { setValeDateTouched(true); setValeDate(d); }}
                label="Fecha del vale"
                storeId={storeId}
                max={maxFechaOperativa}
                inputId="vale-create-fecha"
              />
              )}
            </div>
            <DatoCabecera etiqueta="Almacén" valor={storeName || '—'} />
            <DatoCabecera etiqueta="Responsable" valor={user?.fullName || '—'} />
          </section>

          {/* OT opcional */}
          <section aria-label="Orden de producción opcional" className="space-y-1.5">
            <label htmlFor="vale-create-ot" className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
              <Factory className="w-3 h-3" aria-hidden="true" />
              Orden de Producción (opcional)
            </label>
            <div className="relative">
              <select
                id="vale-create-ot"
                value={productionOrderId ?? ''}
                onChange={e => setProductionOrderId(e.target.value || null)}
                disabled={loadingOrders || isSubmitting}
                className="w-full h-10 appearance-none rounded-lg border border-border bg-background px-3 pr-9 text-xs font-bold disabled:opacity-50"
              >
                <option value="">— Sin OT (solo descuenta stock) —</option>
                {productionOrders.map(po => (
                  <option key={po.id} value={po.id}>
                    {po.order_number} · {po.order_type} · {po.status}
                    {po.customer_name ? ` · ${po.customer_name}` : ''}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-muted-foreground" aria-hidden="true" />
            </div>
            {productionOrderId && (
              <p className="text-[10px] text-muted-foreground">
                Se descontará <code className="font-bold">actual_qty</code> en las líneas de OT asociadas.
              </p>
            )}
          </section>

          {/* Búsqueda de productos */}
          <section aria-label="Búsqueda de productos" className="space-y-2">
            <label htmlFor="vale-create-search" className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
              <Search className="w-3 h-3" aria-hidden="true" />
              Buscar productos
            </label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
              <Input
                id="vale-create-search"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                placeholder="Nombre o código del producto… (mín. 2 caracteres)"
                className="pl-9 h-10 rounded-lg text-sm"
                autoComplete="off"
              />
            </div>
            {habilitarBusqueda && productosQuery.isLoading && (
              <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> Buscando…
              </p>
            )}
            {habilitarBusqueda && !productosQuery.isLoading && productosEncontrados.length > 0 && (
              <ul className="rounded-lg border border-border divide-y divide-border/50 overflow-hidden max-h-56 overflow-y-auto" role="listbox" aria-label="Resultados de búsqueda">
                {productosEncontrados.map(p => {
                  const stock = Number(p.stock_current ?? 0);
                  const unidad = p.unit_of_measure?.trim() || '';
                  const sinStock = stock <= 0;
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() => agregarProducto(p)}
                        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-muted/40 focus-visible:bg-muted/40 transition-colors"
                        role="option"
                        aria-selected={false}
                      >
                        <Plus className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                        <span className="text-xs font-bold flex-1 truncate">{p.name}</span>
                        <span className="font-mono text-[10px] text-muted-foreground">{p.sku || '—'}</span>
                        <span className={cn('text-[10px] font-black tabular-nums whitespace-nowrap', sinStock ? 'text-destructive' : 'text-success')}>
                          {formatearCantidad(stock)}{unidad ? ` ${unidad}` : ''}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {habilitarBusqueda && !productosQuery.isLoading && productosEncontrados.length === 0 && (
              <p className="text-xs text-muted-foreground italic">Sin resultados para «{debouncedSearch.trim()}».</p>
            )}
          </section>

          {/* Líneas del documento */}
          <section aria-label="Productos del vale" className="space-y-2">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
              <Package className="w-3 h-3" aria-hidden="true" />
              Productos ({lineas.length} {lineas.length === 1 ? 'línea' : 'líneas'})
            </p>
            {lineas.length === 0 ? (
              <div className="text-center py-8 rounded-lg border-2 border-dashed border-border">
                <Package className="w-8 h-8 mx-auto mb-2 text-muted-foreground/30" aria-hidden="true" />
                <p className="text-xs font-bold text-muted-foreground">Busca y agrega productos al vale</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  Cada línea registrará una salida de inventario al emitir el documento.
                </p>
              </div>
            ) : (
              <ul className="space-y-2" aria-label="Líneas del vale">
                {lineas.map(l => {
                  const excedeStock = l.quantity > l.stock;
                  const matchOT = productionOrderId ? otsLineaPorClave(l) : [];
                  return (
                    <li key={l.key} className={cn(
                      'rounded-lg border p-2.5 space-y-2',
                      excedeStock ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-card'
                    )}>
                      <div className="flex items-start gap-2">
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-bold truncate" title={l.name}>{l.name}</p>
                          <p className="text-[10px] text-muted-foreground font-mono">
                            {l.sku || '—'} · disponible: {formatearCantidad(l.stock)}{l.unidad ? ` ${l.unidad}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <label className="sr-only" htmlFor={`qty-${l.key}`}>
                            Cantidad de {l.name}
                          </label>
                          <Input
                            id={`qty-${l.key}`}
                            type="number"
                            min={0}
                            step="any"
                            inputMode="decimal"
                            value={l.quantity}
                            onChange={e => cambiarCantidad(l.key, parseFloat(e.target.value))}
                            className={cn(
                              'w-20 h-9 rounded-lg text-sm font-black tabular-nums text-right',
                              excedeStock && 'border-destructive focus-visible:ring-destructive/30'
                            )}
                            aria-invalid={excedeStock}
                          />
                          <span className="text-[10px] font-bold text-muted-foreground w-8">{l.unidad || '—'}</span>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => eliminarLinea(l.key)}
                            className="w-9 h-9 p-0 rounded-lg"
                            aria-label={`Eliminar ${l.name} del vale`}
                          >
                            <X className="w-4 h-4" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                      {productionOrderId && (
                        <div>
                          {matchOT.length === 0 ? (
                            <p className="text-[10px] text-muted-foreground italic">
                              {excedeStock && 'Cantidad mayor que el stock disponible. '}
                              Sin línea de OT que coincida con este producto.
                            </p>
                          ) : (
                            <div className="flex items-center gap-2">
                              <label className="text-[10px] font-bold text-muted-foreground whitespace-nowrap" htmlFor={`ot-${l.key}`}>
                                Línea de OT
                              </label>
                              <select
                                id={`ot-${l.key}`}
                                value={l.production_order_item_id ?? ''}
                                onChange={e => asociarLineaOT(l.key, e.target.value || null)}
                                className="flex-1 h-8 rounded-md border border-border bg-background px-2 text-[11px] font-medium"
                              >
                                <option value="">— No asociar —</option>
                                {matchOT.map(pi => (
                                  <option key={pi.id} value={pi.id}>
                                    Presup: {formatearCantidad(pi.budgeted_qty)} · Actual: {formatearCantidad(pi.actual_qty)} (queda {formatearCantidad(Math.max(0, Number(pi.budgeted_qty) - Number(pi.actual_qty)))})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Concepto / notas (requerido por el RPC) */}
          <section aria-label="Concepto del vale" className="space-y-1.5">
            <label htmlFor="vale-create-notas" className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
              <FileText className="w-3 h-3" aria-hidden="true" />
              Concepto / notas <span className="text-destructive">*</span>
            </label>
            <textarea
              id="vale-create-notas"
              value={notas}
              onChange={e => setNotas(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="Motivo de la salida: consumo interno, merma, traslado, desperdicio, etc."
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium resize-none focus:outline-none focus:ring-2 focus:ring-ring/30"
              aria-required="true"
            />
            <p className="text-[10px] text-muted-foreground text-right">{notas.length}/2000</p>
          </section>
        </div>
      )}

      {/* ─────────── PASO 2 · CONFIRMANDO ─────────── */}
      {paso === 'confirmando' && (
        <div className="space-y-5" aria-live="polite">
          <section aria-label="Resumen del documento" className="rounded-xl border border-border bg-muted/20 p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
              {esEdicion && valeEditar ? (
                <DatoCabecera etiqueta="Documento" valor={`Vale de Salida ${valeEditar.slip_number} · conserva su identificador`} />
              ) : (
                <DatoCabecera etiqueta="Documento" valor="Vale de Salida · se asignará al emitir" />
              )}
              <DatoCabecera etiqueta="Almacén" valor={storeName || '—'} />
              <DatoCabecera etiqueta="Responsable" valor={user?.fullName || '—'} />
              {/* MISIÓN POLÍTICA TEMPORAL: la fecha elegida visible en el resumen
                  previo a la emisión (hoy = estampado automático NOW()). */}
              <DatoCabecera etiqueta="Fecha del vale" valor={valeDate === maxFechaOperativa ? 'Hoy · se estampará al emitir' : valeDate.split('-').reverse().join('/')} />
              <DatoCabecera etiqueta="Orden relacionada" valor={productionOrderId ? (productionOrders.find(po => po.id === productionOrderId)?.order_number ?? '—') : '—'} />
              <DatoCabecera etiqueta="Concepto" valor={notas.trim() || '—'} full />
            </div>
          </section>

          <section aria-label="Productos a descontar">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-1.5 mb-2">
              <Package className="w-3 h-3" aria-hidden="true" />
              Impacto en inventario — {lineas.length} {lineas.length === 1 ? 'salida' : 'salidas'}
            </p>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 border-b border-border">
                  <tr>
                    <th className="p-2.5 text-left font-black uppercase text-[10px] tracking-widest text-muted-foreground">Producto</th>
                    <th className="p-2.5 text-right font-black uppercase text-[10px] tracking-widest text-muted-foreground">Salida</th>
                    <th className="p-2.5 text-right font-black uppercase text-[10px] tracking-widest text-muted-foreground">Stock actual</th>
                    <th className="p-2.5 text-right font-black uppercase text-[10px] tracking-widest text-muted-foreground hidden sm:table-cell">Costo est.</th>
                  </tr>
                </thead>
                <tbody>
                  {lineas.map(l => (
                    <tr key={l.key} className={cn('border-b border-border/50 last:border-0', l.quantity > l.stock && 'bg-destructive/5')}>
                      <td className="p-2.5 font-bold max-w-[240px] truncate" title={l.name}>{l.name}</td>
                      <td className="p-2.5 text-right font-black tabular-nums whitespace-nowrap text-destructive">
                        −{formatearCantidad(l.quantity)}{l.unidad ? ` ${l.unidad}` : ''}
                      </td>
                      <td className="p-2.5 text-right tabular-nums text-muted-foreground whitespace-nowrap">
                        {formatearCantidad(l.stock)}{l.unidad ? ` ${l.unidad}` : ''}
                      </td>
                      <td className="p-2.5 text-right tabular-nums text-muted-foreground hidden sm:table-cell">
                        {formatCurrency(l.costo * l.quantity)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-border bg-muted/30">
                    <td colSpan={3} className="p-2.5 text-right font-black uppercase text-[10px] tracking-widest text-muted-foreground">
                      Costo estimado del documento
                    </td>
                    <td className="p-2.5 text-right font-black tabular-nums">{formatCurrency(costoEstimado)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="text-[10px] text-muted-foreground italic mt-1.5">
              El costo final lo calcula el servidor con el costo promedio actual de cada producto.
            </p>
          </section>

          {/* Advertencias — bloqueantes o informativas antes del acto definitivo */}
          {(advertencias.length > 0 || submitError) && (
            <section aria-label="Advertencias" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 space-y-1.5">
              <p className="text-[10px] font-black uppercase tracking-widest text-destructive flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                {advertencias.length > 0 ? 'Revisa antes de emitir' : 'Error al emitir'}
              </p>
              <ul className="space-y-1">
                {advertencias.map((a, i) => (
                  <li key={i} className="text-xs text-destructive font-medium">• {a}</li>
                ))}
              </ul>
              {submitError && <p className="text-xs text-destructive font-black">{submitError}</p>}
            </section>
          )}
        </div>
      )}

      {/* ─────────── PASO 3 · REGISTRADO ─────────── */}
      {paso === 'registrado' && resultado && (
        <div className="py-6 text-center space-y-4" aria-live="polite">
          {/* MODO EDICIÓN (MEJORA 1.1): el mismo vale, actualizado. */}
          {esEdicion ? (
            <>
              <CheckCircle2 className="w-14 h-14 text-success mx-auto" aria-hidden="true" />
              <div>
                <p className="text-sm font-black uppercase tracking-widest">Vale actualizado</p>
                <p className="font-mono text-lg font-black text-primary mt-1">
                  {resultado.slip_number || valeEditar?.slip_number || '—'}
                </p>
                <p className="text-xs text-muted-foreground mt-2 max-w-md mx-auto">
                  El documento conservó su identificador y sigue en estado
                  {' '}<span className="font-black text-warning">En Revisión</span>: el stock todavía NO se ha
                  {' '}descontado. Confírmalo desde el listado cuando estés seguro.
                </p>
                {resultado.total_cost != null && resultado.total_cost > 0 && (
                  <p className="text-xs font-bold mt-2">Costo estimado actualizado: {formatCurrency(Number(resultado.total_cost))}</p>
                )}
              </div>
            </>
          ) : resultado.vale_status === 'pending' ? (
            <>
              <ClipboardList className="w-14 h-14 text-warning mx-auto" aria-hidden="true" />
              <div>
                <p className="text-sm font-black uppercase tracking-widest">Vale guardado en revisión</p>
                <p className="font-mono text-lg font-black text-primary mt-1">
                  {resultado.slip_number || '—'}
                </p>
                <p className="text-xs text-muted-foreground mt-2 max-w-md mx-auto">
                  El documento quedó en estado <span className="font-black text-foreground">En Revisión</span>:
                  {' '}el stock todavía NO se ha descontado. Revísalo en el listado del módulo y
                  {' '}confírmalo cuando estés seguro (o anúlalo si procede).
                </p>
                {resultado.total_cost != null && resultado.total_cost > 0 && (
                  <p className="text-xs font-bold mt-2">Costo estimado: {formatCurrency(Number(resultado.total_cost))}</p>
                )}
              </div>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-14 h-14 text-success mx-auto" aria-hidden="true" />
              <div>
                <p className="text-sm font-black uppercase tracking-widest">Vale registrado</p>
                <p className="font-mono text-lg font-black text-primary mt-1">
                  {resultado.slip_number || '—'}
                </p>
                <p className="text-xs text-muted-foreground mt-2 max-w-md mx-auto">
                  El stock fue descontado y el documento quedó registrado con estado
                  {' '}<span className="font-black text-foreground">Completado</span>.
                  Ya es visible en el listado de Vales de Salida y en el inventario.
                </p>
                {resultado.total_cost != null && resultado.total_cost > 0 && (
                  <p className="text-xs font-bold mt-2">Costo del documento: {formatCurrency(Number(resultado.total_cost))}</p>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </BaseModal>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Átomo local
// ─────────────────────────────────────────────────────────────────────────────

function DatoCabecera({ etiqueta, valor, full }: { etiqueta: string; valor: React.ReactNode; full?: boolean }) {
  return (
    <div className={cn('flex flex-col', full && 'sm:col-span-2')}>
      <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">{etiqueta}</span>
      <span className="text-sm font-bold break-words">{valor}</span>
    </div>
  );
}
