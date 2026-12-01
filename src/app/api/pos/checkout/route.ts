import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { rateLimit } from '@/lib/rate-limit';
import { validateOrigin } from '@/lib/csrf';
import { withTracing } from '@/lib/observability';
import { getSupabaseAdminSafe as getSupabaseAdmin } from '@/lib/supabase-admin';
import { logger } from '@/lib/logger';
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';
import { uuidRegex } from '@/validation/schemas';
import { verifySupervisorToken } from '@/lib/supervisor-token';
// MISIÓN FECHA OPERATIVA (2026-10-17): revalidación server-side de la fecha
// económica elegida en Vender. Día de negocio en America/Havana (convención del
// proyecto); el tope estricto del flujo Vender es HOY (el gate BD canónico
// validate_operation_date permite hoy+1 para TODOS los flujos y no se altera).
import { checkNotFutureOperationDate } from '@/lib/pos/operation-date';
// MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001 (FASE 2):
// obligatoriedad SERVER-SIDE de la identidad del pagador en ventas con
// transferencia (función pura compartida y testeable).
import {
  saleIncludesTransferChannel,
  missingTransferIdentityFields,
} from '@/lib/pos/transfer-identity';

/**
 * Iteración 11.2 — POST /api/pos/checkout
 *
 * Server-side checkout endpoint that wraps create_sale_v2 RPC.
 * FINALIZE-V2: this is the ONLY supported online sale path (the
 * USE_V2_CHECKOUT feature flag and the V1 `create_sale` direct-RPC fallback
 * were removed — the V1 function was dropped from the database).
 *
 * Security:
 * - withAuth (validates session)
 * - CSRF (validateOrigin)
 * - Rate limit: 30 req/min per user
 * - Zod validation of full payload
 * - Supervisor auth server-side (if discount >= 15%)
 *   REM-INV-4A-R (RC-1): a client-supplied supervisor_user_id is NOT proof of
 *   authorization. It is only forwarded to create_sale_v2 when accompanied by
 *   a valid signed supervisor_token (issued by /api/auth/supervisor-check,
 *   bound to supervisor+operator+store, short TTL). Closes F-04-A2 (P1).
 * - All financial calculations done server-side in RPC
 */

const itemSchema = z.object({
  product_id: z.string().regex(uuidRegex),
  variant_id: uuidLoose.nullable().optional(),
  // MISIÓN CARRITO-DECIMALES (2026-10-23): la cantidad admite hasta 4 posiciones
  // decimales (1 / 1.5 / 1.25 / 1.125 / 1.2345 / 0.0001). El refine re-valida
  // server-side la precisión con tolerancia de polvo binario (1e-9): un float
  // como 0.30000000000000004 pasa; 0.3333333333333333 (>4dp) se rechaza con
  // mensaje explícito. create_sale_v2 ya persiste NUMERIC sin truncar.
  quantity: z.number().positive().finite().refine(
    (q) => Math.abs(Math.round(q * 10000) / 10000 - q) < 1e-9,
    { message: 'La cantidad admite hasta 4 posiciones decimales' },
  ),
  // E-SEC (R-SEC-1): finite() rechaza Infinity/-Infinity (p.ej. JSON `1e999`
  // parsea a Infinity); z.number() ya rechaza NaN. El precio inválido que entre
  // por RPC directo se rechaza igualmente en create_sale_v2 (ERR_INVALID_PRICE).
  price: z.number().min(0).finite(),
  cost: z.number().min(0),
  cash_paid: z.number().optional(),
  transfer_paid: z.number().optional(),
  // CP-FIN-004: atribución por ítem del exterior — campo canónico
  // external_transfer_paid con fallback heredado zelle_paid (clientes en
  // caché); el RPC normaliza y persiste SOLO el canónico.
  external_transfer_paid: z.number().optional(),
  zelle_paid: z.number().optional(),
  currency: z.string().optional(),
  exchange_rate: z.number().optional(),
  cash_currency: z.string().optional(),
  transfer_currency: z.string().optional(),
  external_transfer_currency: z.string().optional(),
  zelle_currency: z.string().optional(),
  cash_discount_type: z.string().nullable().optional(),
  cash_discount_value: z.number().optional(),
  cash_discount_currency: z.string().optional(),
  transfer_discount_type: z.string().nullable().optional(),
  transfer_discount_value: z.number().optional(),
  transfer_discount_currency: z.string().optional(),
  external_transfer_discount_type: z.string().nullable().optional(),
  external_transfer_discount_value: z.number().optional(),
  external_transfer_discount_currency: z.string().optional(),
  zelle_discount_type: z.string().nullable().optional(),
  zelle_discount_value: z.number().optional(),
  zelle_discount_currency: z.string().optional(),
  // CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 4): distribución de pago REAL
  // de la línea — filas de pago del carrito (método, moneda, importe,
  // referencia de transferencia por pago, ajuste y tasa informativa). El RPC
  // las valida (estructura + referencia obligatoria en transferencias con
  // monto > 0) y las persiste en transaction_items.payment_distributions
  // (columna nueva aditiva; los históricos quedan NULL). Máximo 8 filas por
  // línea (mismo espíritu que los 20 componentes por venta).
  payments: z.array(
    z.object({
      // 'zelle' heredado aceptado (clientes en caché); el RPC normaliza al
      // canónico 'external_transfer' y jamás lo persiste.
      method: z.enum(['cash', 'transfer', 'external_transfer', 'zelle']),
      currency: z.string().min(1).max(8),
      amount: z.number().min(0).finite(),
      // Referencia de ESTA transferencia (§5.1 CP-LOG-UNIFICATION): una
      // referencia por operación bancaria, nunca global.
      reference: z.string().max(400).nullable().optional(),
      discount_type: z.string().nullable().optional(),
      discount_value: z.number().finite().optional(),
      discount_currency: z.string().max(8).optional(),
      // Tasa informativa de la fila (cliente, no autoritativa: los pools y
      // el total los sigue decidiendo el servidor con su jerarquía).
      exchange_rate: z.number().positive().finite().optional(),
    }),
  ).max(8).optional(),
});

const checkoutSchema = z.object({
  store_id: z.string().regex(uuidRegex),
  seller_id: z.string().regex(uuidRegex),
  // CP-FIN-004 (anexo POS-backend): contrato canónico de 3 opciones del POS.
  // 'external_transfer' = Transf. Exterior. El heredado 'zelle' se ACEPTA
  // como entrada de clientes en caché y se normaliza (aquí y en el RPC) —
  // jamás se persiste.
  payment_method: z.enum(['cash', 'transfer', 'external_transfer', 'zelle', 'mixed']),
  discount_type: z.enum(['fixed', 'percentage']).default('fixed'),
  discount_value: z.number().min(0).default(0),
  // H0-R §10: applied_taxes es una PROPUESTA de ids de tax_configurations —
  // cada entrada debe llevar id uuid (la autoridad fiscal vive en el RPC, que
  // valida y reemplaza desde el catálogo; jamás se persiste el JSONB tal cual)
  applied_taxes: z.array(z.object({ id: uuidLoose }).passthrough()).default([]),
  tax_amount: z.number().min(0).default(0),
  total_amount: z.number().min(0),
  subtotal: z.number().min(0).default(0),
  cash_amount: z.number().min(0).default(0),
  transfer_amount: z.number().min(0).default(0),
  // CP-FIN-004: pool exterior canónico (external_transfer_amount) con
  // fallback heredado zelle_amount — viaja al RPC como p_zelle_amount
  // (nombre de parámetro estable del contrato PostgREST).
  external_transfer_amount: z.number().min(0).default(0).optional(),
  zelle_amount: z.number().min(0).default(0),
  sale_currency: z.string().default('CUP'),
  sale_exchange_rate: z.number().default(1),
  customer_id: z.string().regex(uuidRegex).nullable().optional(),
  // FIX-FASE-D: el cliente envía customer_name: null en ventas walk-in ("Cliente
  // eventual"), pero el schema solo aceptaba string|undefined → 400 en TODAS las
  // ventas walk-in V2. El RPC create_sale_v2 ya acepta null (p_customer_name).
  customer_name: z.string().nullable().optional(),
  // CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 3): CI del cliente — se recoge
  // en la pestaña «Datos de transferencia» de Cajero Express cuando la venta
  // tiene pagos por transferencia. Se persiste en transactions.customer_ci
  // (columna ya existente). La OBLIGATORIEDAD se valida en el cliente y el RPC
  // no la exige (compatibilidad con ventas sin transferencia).
  customer_ci: z.string().max(20).nullable().optional(),
  // MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001 (FASE 2):
  // teléfono del pagador — obligatorio (server-side, más abajo) cuando la
  // venta incluye transferencia por el canal canónico. Se persiste en
  // transactions.customer_phone (columna existente desde 20260731000001).
  customer_phone: z.string().max(20).nullable().optional(),
  // MISIÓN CLASIFICADOR MAESTRO (FASE 4): snapshot COMPRADOR (SC-2-12)
  customer_address: z.string().max(200).nullable().optional(),
  customer_code: z.string().max(30).nullable().optional(),
  supervisor_user_id: z.string().regex(uuidRegex).nullable().optional(),
  supervisor_token: z.string().min(10).max(1024).nullable().optional(),
  // E-SEC-FINAL (D2): motivo del descuento autorizado. Texto controlado ≤500.
  // La OBLIGATORIEDAD se valida server-side en create_sale_v2 (única regla
  // canónica): solo se exige cuando el gate de desvío ≥15% dispara.
  discount_reason: z.string().max(500).nullable().optional(),
  // MISIÓN-FLEX (2026-10-17): incidencias de pago documentadas por el cliente
  // (flexibilización temporal). El RPC solo relaja los gates de pago cuando
  // llegan; sin ellas el rechazo canónico se mantiene.
  payment_incidents: z.array(
    z.object({
      type: z.enum(['insufficient_payment', 'overpayment', 'mixed_breakdown_mismatch', 'rate_difference']),
      item_index: z.number().int().min(0).optional(),
      item_name: z.string().max(200).optional(),
      expected_cup: z.number().finite(),
      received_cup: z.number().finite(),
      difference_cup: z.number().finite(),
      currency: z.string().max(8).optional(),
      detail: z.string().max(500).optional(),
    }),
  ).max(100).optional(),
  // Nota manual del cajero (opcional; el RPC la preserva y antepone la nota
  // automática de incidencia sin sobrescribirla).
  sale_notes: z.string().max(1000).nullable().optional(),
  // MISIÓN CAJA v2.24.0 (D6): liquidación del cobro — vuelto multimoneda
  // persistido ENLAZADO a la venta. Todos opcionales/nullables: ausentes ⇒
  // flujo legacy idéntico (venta exacta sin dato de recibido). El RPC valida
  // la identidad canónica ±0.01 y la tasa USD server-side (fail-closed).
  cash_received_cup: z.number().min(0).nullable().optional(),
  cash_received_usd: z.number().min(0).nullable().optional(),
  change_given_cup: z.number().min(0).nullable().optional(),
  change_given_usd: z.number().min(0).nullable().optional(),
  change_currency: z.enum(['CUP', 'USD']).nullable().optional(),
  // MISIÓN PAGOS MIXTOS MULTIMONEDA (2026-10-24): desglose REAL por moneda de
  // lo efectivamente cobrado — [{method, currency, amount}] con importes
  // ORIGINALES (sin convertir). El RPC (create_sale_v2 §13.7) valida la
  // estructura, resuelve la tasa USD de la operación con su jerarquía
  // autoritativa, DERIVA los pools canónicos (los pools del cuerpo pierden
  // autoridad financiera) y persiste UNA FILA de payment_transactions POR
  // COMPONENTE (moneda real + tasa persistida — trazabilidad del Reporte
  // Entrega). Opcional: sin componentes el flujo es el previo.
  payment_components: z
    .array(
      z.object({
        // CP-FIN-004: 'external_transfer' canónico; 'zelle' heredado aceptado
        // (el RPC lo normaliza y persiste SOLO el canónico).
        method: z.enum(['cash', 'transfer', 'external_transfer', 'zelle']),
        currency: z.enum(['CUP', 'USD']),
        amount: z.number().positive().finite(),
        // CP-LOG-RECEPTIONS-SERVICES-POS-UNIFICATION-001 (§5.1): número de
        // transferencia de ESTE pago — se persiste por componente en
        // payment_transactions.reference (create_sale_v2 §13.7). Un pago por
        // referencia: dos transferencias con referencias distintas viajan
        // como dos componentes (nunca una referencia global).
        reference: z.string().max(400).nullable().optional(),
      }),
    )
    .max(20)
    .optional(),
  // MEJORA 3.2B (ADN-OPS-SALES-IMPROVEMENTS-001): modalidad de la
  // transferencia. false/ausente = RECIBIDA (flujo histórico); true = la
  // porción de transferencia queda PENDIENTE → cuenta por cobrar ligada a la
  // venta (RPC p_transfer_pending; payment_status partial/unpaid; sin
  // exigir número de operación inexistente — el cliente es obligatorio).
  transfer_pending: z.boolean().optional(),
  idempotency_key: z.string().min(1),
  operation_date: z.string().datetime().optional(),
  items: z.array(itemSchema).min(1),
});

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { allowed } = await rateLimit(`pos-checkout:${session.user.id}`, {
    windowMs: 60_000,
    maxRequests: 30,
  });
  if (!allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  const body = await req.json();
  const parsed = checkoutSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid data', details: parsed.error.format() }, { status: 400 });
  }

  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Server config error' }, { status: 500 });
  }

  const d = parsed.data;

  // ── MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001 (FASE 2) ──
  // IDENTIDAD DEL PAGADOR en ventas con transferencia: Nombre + Carné de
  // identidad + Teléfono (el 4.º dato, el N.º de transferencia por fila, es
  // autoridad EXCLUSIVA del RPC — regla §5.1 canónica, sin duplicar aquí).
  // La UI ya lo exige en ambos modos (Cajero Express y Modo Carrito); esta
  // revalidación server-side garantiza que la obligatoriedad NUNCA dependa
  // solo del frontend. Fail-closed: 422 con mensaje accionable ANTES de
  // llamar al RPC (sin efectos). El flujo legado del Catálogo (pools sin
  // filas ni componentes) no se toca.
  const transferChannel = saleIncludesTransferChannel(d);
  if (transferChannel.hasTransfer) {
    const missingIdentity = missingTransferIdentityFields(d);
    if (missingIdentity.length > 0) {
      logger.warn('POS', 'TRANSFER_IDENTITY_REJECTED', {
        storeId: d.store_id,
        missing: missingIdentity,
        perItemPayments: transferChannel.declaresPerItemPayments,
      });
      return NextResponse.json(
        {
          error: `Venta con transferencia incompleta: faltan datos del pagador (${missingIdentity.join(', ')}). ` +
            'Toda venta cuyo método incluya transferencia exige N.º de transferencia, nombre, carné de identidad y teléfono del pagador.',
          details: {
            missing_identity: missingIdentity,
          },
        },
        { status: 422 },
      );
    }
  }

  // ── MISIÓN FECHA OPERATIVA: revalidación server-side de la fecha ──
  // No se confía ni en el atributo max del selector ni en la validación del
  // navegador (misión §4.3/§4.4). La fecha futura se rechaza AQUÍ antes del
  // RPC; el RPC además aplica validate_operation_date (lookback 6 meses /
  // hoy+1 Habana) dentro de la transacción con advisory lock de la tienda.
  if (d.operation_date) {
    const dateCheck = checkNotFutureOperationDate(d.operation_date);
    if (!dateCheck.ok) {
      logger.warn('POS', 'OPERATION_DATE_REJECTED', { storeId: d.store_id, reason: dateCheck.error });
      return NextResponse.json({ error: dateCheck.error }, { status: 422 });
    }
  }

  // REM-INV-4A-R (RC-1): bind supervisor authorization to this sale.
  // Under no circumstances may a client-supplied supervisor UUID reach the
  // RPC without a server-issued, signature-verified, unexpired token bound
  // to the same supervisor, this operator session and this store.
  //
  // E-SEC-FINAL (D3): el token es de UN SOLO USO y porta el scope firmado
  // (línea(s) autorizada(s) en la emisión). El route extrae jti + scp del
  // payload verificado y se los pasa al RPC, que consume el jti atómicamente
  // (supervisor_token_usages) y verifica que cada línea con desvío ≥15% esté
  // cubierta por el scope. La UI puede borrar el token cuando quiera: el
  // servidor es la fuente de verdad del replay.
  let supervisor_user_id: string | null = null;
  let supervisor_token_jti: string | null = null;
  let supervisor_scope: Array<{ pid: string; vid: string | null; px: number }> | null = null;
  if (d.supervisor_user_id) {
    if (!d.supervisor_token) {
      logger.warn('POS', 'SUPERVISOR_TOKEN_MISSING', { storeId: d.store_id });
      return NextResponse.json({ error: 'Supervisor no autorizado en esta tienda.' }, { status: 403 });
    }
    const verification = verifySupervisorToken(d.supervisor_token, {
      supervisorUserId: d.supervisor_user_id,
      operatorUserId: session.user.id,
      storeId: d.store_id,
    });
    if (!verification.valid || !verification.payload) {
      logger.warn('POS', 'SUPERVISOR_TOKEN_INVALID', {
        storeId: d.store_id,
        reason: verification.reason,
      });
      return NextResponse.json({ error: 'Supervisor no autorizado en esta tienda.' }, { status: 403 });
    }
    supervisor_user_id = d.supervisor_user_id;
    supervisor_token_jti = verification.payload.jti;
    supervisor_scope = verification.payload.scp;
  }

  // Map items to JSONB for RPC (rename price→price_at_sale, cost→cost_at_sale)
  // CP-FIN-004: la atribución exterior viaja en el campo canónico
  // external_transfer_* (con fallback del heredado zelle_* para clientes en
  // caché); el RPC lee el canónico y usa el heredado como fallback de entrada.
  const itemsJsonb = d.items.map(i => ({
    product_id: i.product_id,
    variant_id: i.variant_id ?? null,
    quantity: i.quantity,
    price_at_sale: i.price,
    cost_at_sale: i.cost,
    cash_paid: i.cash_paid,
    transfer_paid: i.transfer_paid,
    external_transfer_paid: i.external_transfer_paid ?? i.zelle_paid,
    zelle_paid: i.zelle_paid,
    currency: i.currency,
    exchange_rate: i.exchange_rate,
    cash_currency: i.cash_currency,
    transfer_currency: i.transfer_currency,
    external_transfer_currency: i.external_transfer_currency ?? i.zelle_currency,
    zelle_currency: i.zelle_currency,
    cash_discount_type: i.cash_discount_type,
    cash_discount_value: i.cash_discount_value,
    cash_discount_currency: i.cash_discount_currency,
    transfer_discount_type: i.transfer_discount_type,
    transfer_discount_value: i.transfer_discount_value,
    transfer_discount_currency: i.transfer_discount_currency,
    external_transfer_discount_type: i.external_transfer_discount_type ?? i.zelle_discount_type,
    external_transfer_discount_value: i.external_transfer_discount_value ?? i.zelle_discount_value,
    external_transfer_discount_currency: i.external_transfer_discount_currency ?? i.zelle_discount_currency,
    zelle_discount_type: i.zelle_discount_type,
    zelle_discount_value: i.zelle_discount_value,
    zelle_discount_currency: i.zelle_discount_currency,
    // CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 4): distribución de pago
    // real de la línea (viaja DENTRO de p_items — no cambia la firma del RPC).
    ...(i.payments ? { payments: i.payments } : {}),
  }));

  const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc('create_sale_v2', {
    p_store_id: d.store_id,
    // H0-R §4/§10 (defensa en profundidad): el vendedor se DERIVA de la sesión
    // verificada — el seller_id del body es dato de cliente no confiable y NO se
    // reenvía. El RPC igualmente exige p_seller_id == actor (ERR_SELLER_MISMATCH).
    p_seller_id: session.user.id,
    p_items: itemsJsonb,
    p_payment_method: d.payment_method,
    p_discount_type: d.discount_type,
    p_discount_value: d.discount_value,
    p_applied_taxes: d.applied_taxes,
    p_tax_amount: d.tax_amount,
    p_total_amount: d.total_amount,
    p_subtotal: d.subtotal,
    p_cash_amount: d.cash_amount,
    p_transfer_amount: d.transfer_amount,
    // CP-FIN-004: pool exterior — canónico external_transfer_amount con
    // fallback heredado zelle_amount; el parámetro del RPC conserva su nombre
    // por estabilidad del contrato PostgREST (el RPC persiste en la columna
    // canónica external_transfer_amount).
    p_zelle_amount: d.external_transfer_amount ?? d.zelle_amount,
    p_sale_currency: d.sale_currency,
    p_sale_exchange_rate: d.sale_exchange_rate,
    p_customer_id: d.customer_id ?? null,
    p_customer_name: d.customer_name ?? null,
    // CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 3): CI del cliente. Clave
    // CONDICIONAL (patrón CP-MONEY-002): sin CI la llamada resuelve también
    // contra la firma previa del RPC (BD sin migrar); con CI exige la BD
    // migrada (fail-closed correcto — el dato solo existe con transferencia).
    ...(d.customer_ci ? { p_customer_ci: d.customer_ci } : {}),
    // MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001 (FASE 2):
    // teléfono del pagador. Clave CONDICIONAL (patrón CP-MONEY-002): sin
    // teléfono la llamada resuelve también contra la firma previa del RPC
    // (BD sin migrar); con teléfono exige la BD migrada (fail-closed correcto
    // — la puerta de obligatoriedad solo aplica a ventas con transferencia,
    // que ya pasaron la revalidación server-side de arriba).
    ...(d.customer_phone ? { p_customer_phone: d.customer_phone } : {}),
    // MISIÓN CLASIFICADOR MAESTRO (FASE 4): snapshot del comprador
    p_customer_address: d.customer_address ?? null,
    p_customer_code: d.customer_code ?? null,
    p_supervisor_user_id: supervisor_user_id,
    p_idempotency_key: d.idempotency_key,
    p_operation_date: d.operation_date ?? null,
    p_user_id: session.user.id,
    // E-SEC-FINAL (D2/D3): motivo + single-use + scope firmado
    p_supervisor_token_jti: supervisor_token_jti,
    p_supervisor_scope: supervisor_scope,
    p_discount_reason: d.discount_reason ?? null,
    // FIX AMBIGÜEDAD DE OVERLOAD (2026-10-18 — hallazgo de la misión Fechas de
    // Trabajo): la migración 20261017000000 (MISIÓN-FLEX, PR #1415) creó un
    // SEGUNDO create_sale_v2 de 26 params (+p_notes/+p_payment_incidents) sin
    // eliminar el legado de 24 → PostgREST no puede desambiguar cuando la
    // llamada lleva exactamente los 24 args nombrados (PGRST203 «Could not
    // choose the best candidate function», verificado contra la BD viva) y
    // TODA venta sin nota/incidencias fallaba con 400. Se envían SIEMPRE ambas
    // claves (null cuando ausentes — mismo comportamiento en el RPC de 26
    // params) → resolución única. La migración companion del PR
    // (20261018000001) elimina además el overload legado de la BD.
    p_payment_incidents: d.payment_incidents?.length ? d.payment_incidents : null,
    p_notes: d.sale_notes ?? null,
    // MISIÓN CAJA v2.24.0 (D6): liquidación del cobro (vuelto multimoneda).
    // NULL cuando no se registró recibido/vuelto — comportamiento previo
    // idéntico (columnas NULL en la venta, libro legacy).
    p_cash_received_cup: d.cash_received_cup ?? null,
    p_cash_received_usd: d.cash_received_usd ?? null,
    p_change_given_cup: d.change_given_cup ?? null,
    p_change_given_usd: d.change_given_usd ?? null,
    p_change_currency: d.change_currency ?? null,
    // CP-MONEY-002 (D1, posmerge #1467): la clave p_payment_components viaja
    // SOLO cuando existe desglose real por moneda. Enviarla SIEMPRE (aunque
    // fuera null — patrón de la 2026-10-18) rompía la resolución de PostgREST
    // contra la BD SIN migrar: PGRST202 «Could not find the function
    // public.create_sale_v2(p_payment_components)», verificado contra la BD
    // viva el 2026-10-24, y TODA venta fallaba — incluidas las CUP/zelle puras
    // y TODO replay offline de /api/sync/batch. Con la clave condicional: las
    // ventas sin componentes resuelven contra la firma legada de 31 params Y
    // contra la nueva de 32 (p_payment_components jsonb DEFAULT NULL); los
    // cobros mixtos exigen la BD migrada (fail-closed correcto: sin ledger
    // multimoneda es mejor rechazar que corromper el desglose — error 503
    // accionable, abajo). No hay ambigüedad de overloads: la companion
    // 20261025120000 (CP-MONEY-002) deja UNA sola firma de 32 params, y la
    // llamada que OMITE la clave resuelve por DEFAULT NULL.
    ...(d.payment_components?.length ? { p_payment_components: d.payment_components } : {}),
    // MEJORA 3.2B (ADN-OPS-SALES-IMPROVEMENTS-001): transferencia PENDIENTE →
    // la venta genera cuenta por cobrar (create_sale_v2 con p_transfer_pending;
    // la porción transfer NO se registra como cobro y la venta queda
    // payment_status partial/unpaid). Clave CONDICIONAL (patrón CP-MONEY-002):
    // solo viaja cuando el flujo la activa; sin ella, resolución y
    // comportamiento IDÉNTICOS al histórico (transferencia RECIBIDA).
    ...(d.transfer_pending ? { p_transfer_pending: true } : {}),
  });

  if (rpcError) {
    const msg = rpcError.message || '';
    logger.error('POS', 'CREATE_SALE_V2_FAILED', { error: msg, storeId: d.store_id });

    // MISIÓN (2026-10-17) REGLA INNEGOCIABLE: venta con total negativo
    // rechazada en servidor. La venta NO se persiste; el intento queda
    // documentado en Auditoría (sale_negative_rejected, fuente server).
    if (msg.includes('ERR_NEGATIVE_SALE')) {
      const totalMatch = msg.match(/total=(-?[\d.]+)/);
      const negativeTotal = totalMatch ? parseFloat(totalMatch[1]) : null;
      try {
        const { error: auditError } = await supabaseAdmin.from('audit_logs').insert({
          user_id: session.user.id,
          action: 'sale_negative_rejected',
          table_name: 'transactions',
          record_id: null,
          store_id: d.store_id,
          metadata: {
            total: negativeTotal,
            item_count: d.items.length,
            source: 'server',
            detail: 'Rechazada por create_sale_v2 (ERR_NEGATIVE_SALE). No se aprobó ni descontó inventario.',
            timestamp: new Date().toISOString(),
          },
        });
        if (auditError) logger.error('POS', 'NEGATIVE_SALE_AUDIT_FAILED', { error: auditError.message });
      } catch (auditEx) {
        logger.error('POS', 'NEGATIVE_SALE_AUDIT_EX', { error: String(auditEx) });
      }
      return NextResponse.json(
        { error: 'Venta con total negativo rechazada: no se aprueba. El intento quedó registrado en Auditoría.' },
        { status: 422 },
      );
    }
    // MISIÓN-FLEX: sin tasa real de USD/EUR no se validan diferencias (fail-closed)
    if (msg.includes('ERR_RATE_REQUIRED_FOR_INCIDENT')) {
      return NextResponse.json(
        { error: 'No se puede registrar la incidencia de pago: falta la tasa de cambio de la tienda (USD/EUR). Configure la tasa e intente de nuevo.' },
        { status: 409 },
      );
    }

    // FIX Bug #6 (v2.21.6): Product not found → 400 (not 409)
    if (msg.includes('ERR_PRODUCT_NOT_FOUND')) {
      return NextResponse.json({ error: 'Producto no encontrado en esta tienda.' }, { status: 400 });
    }
    if (msg.includes('ERR_INSUFFICIENT_STOCK')) {
      return NextResponse.json({ error: msg }, { status: 409 });
    }
    if (msg.includes('ERR_INVALID_PRICE')) {
      return NextResponse.json({ error: 'Precio inválido para la venta.' }, { status: 400 });
    }
    if (msg.includes('ERR_STORE_INACTIVE')) {
      return NextResponse.json({ error: 'La tienda no está activa.' }, { status: 403 });
    }
    if (msg.includes('ERR_TOTAL_MISMATCH')) {
      return NextResponse.json({ error: 'Descuadre detectado. Recarga la página e intenta de nuevo.' }, { status: 422 });
    }
    if (msg.includes('ERR_SUPERVISOR_REQUIRED')) {
      return NextResponse.json({ error: 'Se requiere autorización de supervisor para este descuento.' }, { status: 403 });
    }
    if (msg.includes('ERR_SUPERVISOR_UNAUTHORIZED')) {
      return NextResponse.json({ error: 'Supervisor no autorizado en esta tienda.' }, { status: 403 });
    }
    // E-SEC-FINAL (D2/D3): política definitiva de autorización
    if (msg.includes('ERR_DISCOUNT_REASON_REQUIRED')) {
      return NextResponse.json({ error: 'Motivo del descuento requerido para este descuento autorizado.' }, { status: 403 });
    }
    if (msg.includes('ERR_DISCOUNT_REASON_INVALID')) {
      return NextResponse.json({ error: 'Motivo del descuento inválido (máximo 500 caracteres).' }, { status: 400 });
    }
    if (msg.includes('ERR_SUPERVISOR_TOKEN_REUSED')) {
      return NextResponse.json({ error: 'La autorización de supervisor ya fue utilizada. Solicite una nueva autorización.' }, { status: 403 });
    }
    if (msg.includes('ERR_SUPERVISOR_TOKEN_REQUIRED')) {
      return NextResponse.json({ error: 'Token de supervisor requerido para este descuento autorizado.' }, { status: 403 });
    }
    if (msg.includes('ERR_SUPERVISOR_SCOPE_VIOLATION')) {
      return NextResponse.json({ error: 'La autorización del supervisor no cubre este descuento. Solicite una nueva autorización.' }, { status: 403 });
    }
    if (msg.includes('ERR_PAYMENT_MISMATCH')) {
      return NextResponse.json({ error: 'Los pagos no cuadran con el total.' }, { status: 422 });
    }
    // MISIÓN PAGOS MIXTOS (2026-10-24): componente de pago inválido.
    if (msg.includes('ERR_PAYMENT_COMPONENTS_INVALID')) {
      return NextResponse.json({ error: 'Desglose de pago por moneda inválido: cada componente debe tener método (efectivo/transferencia/transf. exterior), moneda (CUP/USD) e importe positivo. La transferencia exterior solo admite USD.' }, { status: 422 });
    }
    // CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 4): distribución de pago por
    // línea inválida (items[].payments) — fail-closed del RPC.
    if (msg.includes('ERR_ITEM_PAYMENTS_INVALID')) {
      return NextResponse.json({ error: 'Distribución de pago por producto inválida: cada línea admite hasta 8 filas con método (efectivo/transferencia/transf. exterior), importe no negativo y número de transferencia obligatorio en las filas de transferencia con monto mayor que cero.' }, { status: 422 });
    }
    // CP-MONEY-002 (D1): la BD no acepta la firma esperada — migración pendiente
    // (20261024150000 + companion 20261025120000) o desalineada con el código
    // desplegado. Sin esta rama el operador veía un 500 opaco con el mensaje
    // crudo de PostgREST. 503 = infraestructura, reintentar tras migrar.
    if (msg.includes('PGRST202') || msg.includes('PGRST203') || msg.includes('Could not find the function') || msg.includes('Could not choose the best candidate')) {
      return NextResponse.json(
        {
          error:
            'La base de datos no acepta la operación: firma del RPC create_sale_v2 desactualizada (migraciones v2.25.0 pendientes de aplicar). Coordina con el administrador para aplicar las migraciones y reintenta. Los cobros en una sola moneda no se ven afectados.',
          code: 'ERR_RPC_SCHEMA_MISMATCH',
        },
        { status: 503 },
      );
    }
    // MISIÓN CAJA v2.24.0 (D6): liquidación del cobro — errores del vuelto.
    if (msg.includes('ERR_CASH_SETTLEMENT_MISMATCH')) {
      return NextResponse.json({ error: 'La liquidación del cobro (recibido − vuelto) no cuadra con el efectivo de la venta según la tasa aplicable. Revisa los importes o la moneda del vuelto.' }, { status: 422 });
    }
    // REVISIÓN FINAL v2.24.1 (F4): bloqueo del vuelto NO registrable —
    // sobrepago sin liquidación (el cambio físico quedaría sin registrar y el
    // libro sobreestimaría el efectivo disponible).
    if (msg.includes('ERR_OVERPAYMENT_UNREGISTERED_CHANGE')) {
      return NextResponse.json({ error: 'El importe recibido excede el total de la venta y sin liquidación de vuelto el cambio entregado no quedaría registrado. Ajusta el desglose a importes exactos o registra el cobro con su vuelto (cobro simple en efectivo).' }, { status: 422 });
    }
    if (msg.includes('ERR_CASH_SETTLEMENT_NOT_APPLICABLE')) {
      return NextResponse.json({ error: 'La venta no tiene componente en efectivo: no aplica liquidación de vuelto.' }, { status: 422 });
    }
    if (msg.includes('ERR_CASH_SETTLEMENT_INVALID')) {
      return NextResponse.json({ error: 'Liquidación del cobro inválida: importes negativos o moneda de vuelto no admitida (CUP/USD).' }, { status: 422 });
    }
    if (msg.includes('ERR_UNAUTHORIZED')) {
      return NextResponse.json({ error: 'No autorizado para vender en esta tienda.' }, { status: 403 });
    }
    // H0-R §4: binding del vendedor al actor autenticado
    if (msg.includes('ERR_SELLER_REQUIRED') || msg.includes('ERR_SELLER_MISMATCH')) {
      return NextResponse.json({ error: 'El vendedor de la venta debe coincidir con la sesión autenticada.' }, { status: 403 });
    }
    // H0-R §5.4: impuesto no autorizado por el catálogo server-side
    if (msg.includes('ERR_APPLIED_TAX_INVALID')) {
      return NextResponse.json({ error: 'Impuesto inválido: no está autorizado para esta tienda.' }, { status: 400 });
    }
    // H0-R §6.1 (D-EXR-01): tasa vencida / no disponible → FAIL CLOSED
    if (msg.includes('ERR_RATE_STALE')) {
      return NextResponse.json({ error: 'La tasa de cambio está vencida (más de 45 días). Actualice la tasa de la tienda.' }, { status: 409 });
    }
    if (msg.includes('ERR_EXCHANGE_RATE_UNAVAILABLE')) {
      return NextResponse.json({ error: 'No hay tasa de cambio disponible para esta moneda. Configure la tasa de la tienda.' }, { status: 409 });
    }
    // H0-R §8: descuento negativo estructuralmente inválido
    if (msg.includes('ERR_INVALID_DISCOUNT')) {
      return NextResponse.json({ error: 'Descuento inválido: no puede ser negativo.' }, { status: 422 });
    }
    // H0-R §7: conflicto de idempotencia (misma clave, identidad distinta)
    if (msg.includes('ERR_IDEMPOTENCY_KEY_REUSE')) {
      return NextResponse.json({ error: 'Conflicto de idempotencia: la clave ya está ligada a otra venta.' }, { status: 409 });
    }
    if (msg.includes('ERR_BACKDATED_DOCUMENT')) {
      // Mensaje actualizado al gate real vigente (validate_operation_date:
      // lookback 6 meses por tienda + secuencia forward-only del cliente).
      return NextResponse.json(
        { error: 'Fecha de operación fuera de rango: no puede ser anterior al límite histórico (6 meses) ni a la secuencia operativa de la tienda. Ajusta la fecha de venta e intenta de nuevo.' },
        { status: 422 },
      );
    }
    if (msg.includes('ERR_FUTURE_DATED_DOCUMENT')) {
      return NextResponse.json(
        { error: 'La fecha de operación no puede ser futura. Ajusta la fecha de venta e intenta de nuevo.' },
        { status: 422 },
      );
    }
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  logger.info('POS', 'CREATE_SALE_V2_SUCCESS', {
    transactionId: (rpcData as any)?.transaction_id,
    storeId: d.store_id,
  });

  return NextResponse.json({
    success: true,
    ...(rpcData as object || {}),
  });
}

export const POST = withTracing(
  withAuth(postHandler as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'POST /api/pos/checkout'
);
