'use client';

/**
 * CP-FIN-SUBMAYOR-001 (FASE 4) — trazabilidad hasta el documento original.
 *
 * Un solo mapa documental → vista operativa REUTILIZABLE por el submayor, el
 * detalle de asiento y el drilldown de Estados Financieros (un único mecanismo,
 * sin lógica duplicada). Usa el IDENTIFICADOR REAL del documento (document_id)
 * y los mecanismos de navegación existentes de cada vista:
 *
 *  · VENTA            → Historial de Ventas (saleDetailNavContext, existente).
 *  · RECEPCION        → Recepciones (finOriginDocNavContext → abre el detalle
 *                       real con handleViewDetailsById: reutiliza la fila
 *                       cargada o lee la cabecera por ID bajo RLS; informa si
 *                       el documento ya no existe).
 *  · SERVICIO_RECIBIDO→ Servicios Recibidos (finOriginDocNavContext → abre el
 *                       modal de detalle real del servicio).
 *  · Demás tipos       → la vista operativa correspondiente cuando existe un
 *                       listado navegable, con aviso explícito de que la
 *                       apertura directa del detalle no está disponible aún
 *                       para ese tipo (honestidad documental de la misión:
 *                       nunca un enlace inventado con fecha/tipo).
 *
 * Desde la vista destino, volver (sidebar/Back del navegador) regresa al
 * submayor CON los filtros conservados (useSubmayorStore).
 */
import { toast } from 'sonner';
import { useUIStore } from '@/store';
import type { ViewType } from '@/store';

/** Tipos con apertura de detalle REAL soportada (contexto consumido 1 vez). */
const DETAIL_NAV: Record<string, { view: ViewType; useFinOriginContext: boolean }> = {
  VENTA: { view: 'sales', useFinOriginContext: false }, // saleDetailNavContext (existente)
  RECEPCION: { view: 'reception_list', useFinOriginContext: true },
  SERVICIO_RECIBIDO: { view: 'received-services', useFinOriginContext: true },
};

/** Tipos con LISTADO navegable (aterriza en la vista; el detalle se abre allí). */
const LIST_NAV: Record<string, { view: ViewType; label: string }> = {
  DEVOLUCION_VENTA: { view: 'devolutions', label: 'Devoluciones' },
  VALE_SALIDA: { view: 'vales_salida', label: 'Vales de salida' },
  AJUSTE_INVENTARIO: { view: 'inventory_adjustments', label: 'Ajustes de inventario' },
  FLUJO_CAJA: { view: 'ingresos_egresos', label: 'Ingresos y egresos de caja' },
  TRANSFERENCIA: { view: 'transferencias', label: 'Transferencias' },
  ORDEN_COMPRA: { view: 'purchase-orders', label: 'Órdenes de compra' },
  COMISION: { view: 'workers', label: 'Trabajadores y comisiones' },
};

export interface OriginDocumentTarget {
  documentType: string;
  documentId: string | null;
}

/** Abre el documento operativo de origen de una contabilización. */
export function openOriginDocument(target: OriginDocumentTarget): void {
  const { setCurrentView, setSaleDetailNavContext, setFinOriginDocNavContext } = useUIStore.getState();
  const { documentType, documentId } = target;

  if (!documentId) {
    toast.info(
      'Este asiento no tiene documento de origen (apertura o ajuste manual): es un asiento propio del motor contable.',
    );
    return;
  }

  const detail = DETAIL_NAV[documentType];
  if (detail) {
    if (detail.useFinOriginContext) {
      setFinOriginDocNavContext({ documentType, documentId, setAt: Date.now() });
    } else {
      setSaleDetailNavContext({ transactionId: documentId, setAt: Date.now() });
    }
    setCurrentView(detail.view);
    return;
  }

  const list = LIST_NAV[documentType];
  if (list) {
    setCurrentView(list.view);
    toast.info(
      `Documento ${documentType}: se abrió «${list.label}», la vista del módulo que originó la contabilización. La apertura directa del documento desde el submayor no está disponible todavía para este tipo documental.`,
    );
    return;
  }

  toast.info('Documento de origen no disponible para navegación directa en este tipo documental.');
}
