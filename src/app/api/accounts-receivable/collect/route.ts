import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';

/**
 * POST /api/accounts-receivable/collect
 *
 * MEJORA 3.2 (ADN-OPS-SALES-IMPROVEMENTS-001) — cobro posterior de la cuenta
 * por cobrar de una VENTA con transferencia pendiente, desde el módulo
 * Cuentas por Cobrar (Hub FINANZAS).
 *
 * Invoca la RPC register_sale_receivable_payment (SECURITY DEFINER) que:
 *   · valida venta con saldo, lock FOR UPDATE, importe ≤ pendiente,
 *     has_store_access_as (TRUST BOUNDARY: p_user_id del JWT, nunca del body);
 *   · inserta el pago real (payment_transactions ref_type='sale') → el trigger
 *     update_payment_status recalcula paid_amount/payment_status de la venta;
 *   · contabiliza el asiento del cobro (evento 'pago' del motor de partida
 *     doble: Dr cuenta financiera canónica medio×moneda / Cr ACT_CxC).
 *
 * Body (solo campos del cliente):
 *   transaction_id, amount, payment_method, currency, exchange_rate,
 *   reference, notes, idempotency_key, payment_date.
 */

const collectSchema = z.object({
  transaction_id: uuidLoose,
  amount: z.number().positive({ message: 'amount debe ser > 0' }),
  payment_method: z.enum(['cash', 'transfer', 'zelle', 'external_transfer']),
  currency: z.string().min(1).max(8).default('CUP'),
  exchange_rate: z.number().positive().default(1.0),
  reference: z.string().max(400).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  idempotency_key: z.string().min(8).max(200).nullable().optional(),
  payment_date: z.string().datetime().optional(),
});

function mapCollectErrorToStatus(msg: string): number {
  if (msg.includes('ERR_UNAUTHENTICATED')) return 401;
  if (msg.includes('ERR_UNAUTHORIZED')) return 403;
  if (msg.includes('ERR_SALE_NOT_FOUND')) return 404;
  if (msg.includes('ERR_INVALID_AMOUNT') || msg.includes('ERR_INVALID_METHOD')) return 400;
  if (msg.includes('ERR_SALE_ALREADY_PAID') || msg.includes('ERR_OVERPAYMENT')) return 409;
  if (msg.includes('ERR_IDEMPOTENCY')) return 409;
  return 500;
}

async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }

  const parsed = collectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validación fallida', details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const d = parsed.data;

  const admin = getSupabaseAdminSafe();
  if (!admin) {
    return NextResponse.json({ error: 'Servicio no disponible' }, { status: 503 });
  }

  const { data: result, error: rpcErr } = await admin.rpc('register_sale_receivable_payment', {
    p_transaction_id: d.transaction_id,
    p_amount: d.amount,
    p_payment_method: d.payment_method,
    p_currency: d.currency,
    p_exchange_rate: d.exchange_rate,
    p_reference: d.reference ?? null,
    p_notes: d.notes ?? null,
    p_idempotency_key: d.idempotency_key ?? null,
    p_user_id: session.user.id, // ← TRUST BOUNDARY: from JWT, not body
    p_payment_date: d.payment_date ?? null,
  });

  if (rpcErr) {
    const msg = rpcErr.message || '';
    return NextResponse.json({ error: msg, rpc_error: msg }, { status: mapCollectErrorToStatus(msg) });
  }

  return NextResponse.json(result, { status: 201 });
}

export const POST = withAuth(withSecurity(postHandler, {
  rateLimitKey: 'accounts-receivable:collect',
  maxRequests: 10, // 10/min por usuario
}));
