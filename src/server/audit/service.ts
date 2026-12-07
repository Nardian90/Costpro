/**
 * SERVICIO DE AUDITORÍA SERVER-SIDE · service.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-008)
 * ============================================================================
 * Consolidación de los eventos que antes insertaba el navegador mediante
 * src/services/audit-service.ts (best-effort: se perdían en silencio ante
 * fallos de red o de contexto de acceso).
 *
 * Este módulo es EXCLUSIVAMENTE SERVER-SIDE:
 *  - Guarda runtime contra bundling accidental en el navegador (throw si
 *    window existe): ningún método ejecutado en cliente puede construir el
 *    cliente administrativo.
 *  - Usa el cliente administrativo (service_role) SOLO desde el servidor
 *    (patrón FIX-AUDIT-RLS vigente: la auditoría de las puertas no puede
 *    perderse por policies de lectura del actor).
 *  - El ACTOR SIEMPRE lo pasa el call site con la sesión autenticada
 *    (session.user.id) — NUNCA el body de un request. La firma
 *    (actorId, params) hace imposible aceptar un userId falsificado: los
 *    parámetros no contienen actor.
 *
 * Métodos por evento (contratos explícitos — NO es un registro genérico):
 *  - Puertas de dominio: logReceptionCreated/logReceptionUpdated (puerta
 *    Recepciones), logFCTemplateUpdated/logFCGenerated/logFCPdfExported
 *    (rutas FC), logStockAdjustment (puerta Inventario — ajuste rápido).
 *  - Eventos de interacción cliente (reportados, recurso verificado por la
 *    ruta /api/audit/events): logSaleBelowCost, logNegativeSaleAttempt,
 *    logRatesConfirmed.
 *
 * Política de fallo por evento (§4.5 del encargo — documentada por método):
 * los eventos de las puertas son OBSERVACIONALES respecto de la operación
 * ya confirmada → no bloqueantes (política histórica preservada), pero el
 * fallo se registra con contexto suficiente (console.error) — nunca
 * desaparece en silencio. La ruta /api/audit/events devuelve 500 explícito
 * si el insert falla: el cliente no muestra una auditoría no confirmada.
 *
 * Las ACCIONES, table_name, record_id, store_id y metadata conservan el
 * contrato histórico de cada evento (la presentación de Auditoría —
 * src/lib/audit/eventPresentation.ts — sigue mostrando lo mismo).
 */
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';

// ─────────────────────────────────────────────────────────────────────────────
// Guard server-only (runtime): este módulo jamás debe ejecutarse en navegador.
// (En Vitest/jsdom `window` existe — el entorno de test está eximido.)
// ─────────────────────────────────────────────────────────────────────────────

if (typeof window !== 'undefined' && process.env.VITEST !== 'true') {
  throw new Error(
    '[server/audit] Este servicio de auditoría es exclusivamente server-side. ' +
    'Importarlo desde código de navegador está prohibido (PILOT-008 §4.2).',
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

interface AuditInsert {
  user_id: string | null;
  action: string;
  table_name: string;
  record_id: string | null;
  store_id: string | null;
  metadata: Record<string, unknown>;
}

/**
 * Insert no bloqueante con observabilidad. Política de fallo: el evento se
 * registra DESPUÉS de confirmar la operación (observacional) — un fallo de
 * auditoría no revierte la operación (comportamiento histórico), pero queda
 * logueado server-side con acción y actor para diagnóstico.
 */
async function insertAuditEvent(
  event: AuditInsert,
  callSite: string,
): Promise<void> {
  const client = getSupabaseAdminSafe();
  if (!client) {
    console.error(`[server/audit:${callSite}] SUPABASE_SERVICE_ROLE_KEY no configurada — evento NO registrado`, {
      action: event.action,
      actor: event.user_id,
      store_id: event.store_id,
    });
    return;
  }
  const { error } = await client.from('audit_logs').insert({
    user_id: event.user_id,
    action: event.action,
    table_name: event.table_name,
    record_id: event.record_id,
    store_id: event.store_id,
    metadata: event.metadata,
  });
  if (error) {
    console.error(`[server/audit:${callSite}] Error registrando ${event.action}:`, {
      message: error.message,
      code: error.code,
      actor: event.user_id,
      store_id: event.store_id,
      record_id: event.record_id,
    });
  }
}

/**
 * Insert VERIFICANTE para la ruta de eventos: devuelve éxito/fallo para que
 * el cliente sepa si la auditoría quedó registrada (nunca confirma en falso).
 */
export async function insertAuditEventChecked(event: AuditInsert): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseAdminSafe();
  if (!client) {
    return { ok: false, error: 'Servicio de auditoría no configurado' };
  }
  const { error } = await client.from('audit_logs').insert({
    user_id: event.user_id,
    action: event.action,
    table_name: event.table_name,
    record_id: event.record_id,
    store_id: event.store_id,
    metadata: event.metadata,
  });
  if (error) {
    console.error(`[server/audit:events-route] Error registrando ${event.action}:`, {
      message: error.message,
      code: error.code,
      actor: event.user_id,
      store_id: event.store_id,
    });
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Puerta Recepciones — creación de recepción (contrato histórico exacto).
// Call site: src/server/recepciones/service.ts (auditoría server-side de la
// creación por la puerta; los flujos de UI que llamaban la RPC directo ya no
// duplican el evento — la RPC register_reception escribe REGISTER_RECEPTION).
// Política de fallo: no bloqueante (la recepción ya está confirmada).
// ─────────────────────────────────────────────────────────────────────────────

export async function logReceptionCreated(
  actorId: string,
  params: {
    receiptId: string;
    storeId: string;
    supplier: string;
    invoiceNumber: string;
    itemCount: number;
    /** PR-2 C2: totalCost puede ser null si algún item tenía tasa inválida. */
    totalCost: number | null;
    autoCreatedSkus: string[];
    priceUpdatedSkus: string[];
  },
): Promise<void> {
  await insertAuditEvent(
    {
      user_id: actorId,
      action: 'reception_created',
      table_name: 'receipts',
      record_id: params.receiptId,
      store_id: params.storeId,
      metadata: {
        receipt_id: params.receiptId,
        supplier: params.supplier,
        invoice_number: params.invoiceNumber,
        items_count: params.itemCount,
        total_cost: params.totalCost,
        auto_created_products: params.autoCreatedSkus,
        price_updated_products: params.priceUpdatedSkus,
        created_at: new Date().toISOString(),
      },
    },
    'logReceptionCreated',
  );
}

/** Puerta Recepciones — edición de cabecera (CP-SEC-004). No bloqueante. */
export async function logReceptionUpdated(
  actorId: string,
  params: {
    receiptId: string;
    storeId: string;
    /** Campos DB efectivamente editados: supplier, reference_doc, notes. */
    fields: string[];
    /** Nuevos valores por campo (los antiguos no viajan al cliente). */
    changes: Record<string, unknown>;
  },
): Promise<void> {
  await insertAuditEvent(
    {
      user_id: actorId,
      action: 'reception_updated',
      table_name: 'receipts',
      record_id: params.receiptId,
      store_id: params.storeId,
      metadata: {
        receipt_id: params.receiptId,
        fields_updated: params.fields,
        changes: params.changes,
        updated_at: new Date().toISOString(),
      },
    },
    'logReceptionUpdated',
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Fichas de Costo (Res. 148/2023) — rutas server-side existentes.
// Política de fallo: no bloqueante (la operación FC ya está confirmada).
// ─────────────────────────────────────────────────────────────────────────────

export async function logFCTemplateUpdated(
  actorId: string,
  params: {
    storeId: string;
    templateId: string;
    modalidad: string;
    isActive: boolean;
  },
): Promise<void> {
  await insertAuditEvent(
    {
      user_id: actorId,
      action: 'fc_template_updated',
      table_name: 'store_cost_templates',
      record_id: params.storeId,
      store_id: params.storeId,
      metadata: {
        template_id: params.templateId,
        modalidad: params.modalidad,
        is_active: params.isActive,
        timestamp: new Date().toISOString(),
      },
    },
    'logFCTemplateUpdated',
  );
}

export async function logFCGenerated(
  actorId: string,
  params: {
    productId: string;
    storeId: string;
    templateId: string;
    costPrice: number;
    salePrice: number;
    isAutoGenerated: boolean;
  },
): Promise<void> {
  await insertAuditEvent(
    {
      user_id: actorId,
      action: params.isAutoGenerated ? 'fc_auto_generated' : 'fc_generated',
      table_name: 'product_cost_sheets',
      record_id: params.productId,
      store_id: params.storeId,
      metadata: {
        product_id: params.productId,
        template_id: params.templateId,
        cost_price: params.costPrice,
        sale_price: params.salePrice,
        margin: params.salePrice - params.costPrice,
        auto_generated: params.isAutoGenerated,
        timestamp: new Date().toISOString(),
      },
    },
    'logFCGenerated',
  );
}

export async function logFCPdfExported(
  actorId: string,
  params: {
    productId: string;
    storeId: string;
    pdfFormat: string;
  },
): Promise<void> {
  await insertAuditEvent(
    {
      user_id: actorId,
      action: 'fc_pdf_exported',
      table_name: 'product_cost_sheets',
      record_id: params.productId,
      store_id: params.storeId,
      metadata: {
        product_id: params.productId,
        pdf_format: params.pdfFormat,
        timestamp: new Date().toISOString(),
      },
    },
    'logFCPdfExported',
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Puerta Inventario — ajuste rápido (PILOT-008: el evento pasa del hook
// useInventory, que registraba oldStock=0/newStock=0 placeholders, al
// servicio server-side con los valores REALES de la RPC).
// Política de fallo: no bloqueante (el ajuste ya está confirmado).
// ─────────────────────────────────────────────────────────────────────────────

export async function logStockAdjustment(
  actorId: string,
  params: {
    productId: string;
    storeId: string;
    oldStock: number;
    newStock: number;
    reason: string;
  },
): Promise<void> {
  await insertAuditEvent(
    {
      user_id: actorId,
      action: 'stock_adjustment',
      table_name: 'products',
      record_id: params.productId,
      store_id: params.storeId,
      metadata: {
        old_stock: params.oldStock,
        new_stock: params.newStock,
        difference: params.newStock - params.oldStock,
        reason: params.reason,
        timestamp: new Date().toISOString(),
      },
    },
    'logStockAdjustment',
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Eventos de interacción cliente (vía /api/audit/events — la ruta valida
// sesión, tienda y recurso ANTES de llamar a estos métodos; el actor es
// SIEMPRE la sesión, nunca un campo del body). Estos métodos devuelven el
// resultado VERIFICADO del insert ({ok, error?}) para que la ruta responda
// con honestidad: el cliente jamás recibe confirmación de una auditoría no
// registrada.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Advertencia: producto agregado al carrito con precio < coste.
 * Evento REPORTADO por el cliente (el detalle precio/coste del caso variante
 * no es verificable sin ambigüedad) con RECURSO verificado por la ruta
 * (producto existe y pertenece a la tienda del actor). Metadata histórica
 * + source:'client' para distinguirlo de un evento verificado en servidor.
 */
export async function logSaleBelowCost(
  actorId: string,
  params: {
    productId: string;
    storeId: string;
    price: number;
    cost: number;
  },
): Promise<{ ok: boolean; error?: string }> {
  return insertAuditEventChecked(
    {
      user_id: actorId,
      action: 'sale_below_cost',
      table_name: 'transactions',
      record_id: params.productId,
      store_id: params.storeId,
      metadata: {
        product_id: params.productId,
        price: params.price,
        cost: params.cost,
        margin: params.price - params.cost,
        timestamp: new Date().toISOString(),
        source: 'client',
        warning: 'Product sold with negative margin',
      },
    },
  );
}

/**
 * Intento de venta con total negativo RECHAZADO en el cliente (la venta no
 * se aprueba ni persiste). El servidor (/api/pos/checkout) registra sus
 * propios rechazos con source 'server' — este es el complemento cliente.
 */
export async function logNegativeSaleAttempt(
  actorId: string,
  params: {
    storeId: string;
    total: number;
    itemCount: number;
    detail?: string;
  },
): Promise<{ ok: boolean; error?: string }> {
  return insertAuditEventChecked(
    {
      user_id: actorId,
      action: 'sale_negative_rejected',
      table_name: 'transactions',
      record_id: null,
      store_id: params.storeId,
      metadata: {
        total: params.total,
        item_count: params.itemCount,
        source: 'client',
        detail: params.detail,
        timestamp: new Date().toISOString(),
        warning: 'Venta ordinaria con total negativo: rechazada, no aprobada ni persistida (regla innegociable).',
      },
    },
  );
}

/**
 * Constancia de la confirmación diaria de tasas al abrir el carrito POS.
 * La confirmación NO modifica tasas — deja rastro de quién las revisó.
 */
export async function logRatesConfirmed(
  actorId: string,
  params: {
    storeId: string;
    businessDay: string;
    rates: Record<string, number>;
    reason?: string | null;
  },
): Promise<{ ok: boolean; error?: string }> {
  return insertAuditEventChecked(
    {
      user_id: actorId,
      action: 'rates_confirmed',
      table_name: 'store_exchange_rates',
      record_id: params.storeId,
      store_id: params.storeId,
      metadata: {
        business_day: params.businessDay,
        rates: params.rates,
        reason: params.reason ?? null,
        timestamp: new Date().toISOString(),
      },
    },
  );
}
