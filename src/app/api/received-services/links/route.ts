import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { canViewStore } from '@/lib/roles';
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';

/**
 * Rutas de vínculos servicio ⟷ recepción del dominio Servicios Recibidos.
 *
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — contrato oficial que consume la
 * pestaña «Costos Asociados» de Recepciones: la UI del dominio consumidor
 * ya NO lee service_reception_links / service_cost_distributions con un
 * cliente Supabase directo; consume ESTE contrato del dominio propietario
 * de los datos.
 *
 *  GET  /api/received-services/links?receipt_id=...
 *         → vínculos de la recepción con el servicio embebido.
 *  GET  /api/received-services/links?receipt_id=...&service_id=...
 *         → distribución detallada del costo del servicio sobre los ítems
 *           de esa recepción (service_cost_distributions).
 *  POST /api/received-services/links { service_id, receipt_id, ... }
 *         → vincula un servicio EXISTENTE a la recepción.
 *
 * Autorización: withAuth + membresía activa en la tienda de la RECEPCIÓN
 * (canViewStore) — el receipt_id/service_id del navegador no son prueba de
 * autorización; la tienda se resuelve en servidor desde la fila real.
 */

const linkSchema = z.object({
  service_id: uuidLoose,
  receipt_id: uuidLoose,
  allocation_percentage: z.number().min(0).max(100).optional(),
  allocated_amount: z.number().nonnegative().optional(),
});

/** Resuelve la tienda de una recepción bajo RLS (sesión del usuario). */
async function resolveReceiptStore(
  db: ReturnType<typeof getSupabaseForSession>,
  receiptId: string,
): Promise<string | null> {
  const { data } = await db
    .from('receipts')
    .select('id, store_id')
    .eq('id', receiptId)
    .maybeSingle();
  return (data as { store_id?: string | null } | null)?.store_id ?? null;
}

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  const { searchParams } = new URL(req.url);
  const receiptId = searchParams.get('receipt_id');
  const serviceId = searchParams.get('service_id');
  if (!receiptId) {
    return NextResponse.json({ error: 'receipt_id es requerido' }, { status: 400 });
  }

  const db = getSupabaseForSession(session);
  const storeId = await resolveReceiptStore(db, receiptId);
  if (!storeId) {
    return NextResponse.json({ error: 'Recepción no encontrada' }, { status: 404 });
  }
  if (!canViewStore(session.user, storeId)) {
    return NextResponse.json({ error: 'Forbidden — sin acceso a la tienda de la recepción' }, { status: 403 });
  }

  // Modo distribución: receipt_id + service_id → detalle del reparto
  if (serviceId) {
    const { data, error } = await db
      .from('service_cost_distributions')
      .select(`
        distribution_amount,
        distribution_percentage,
        receipt_items!inner(quantity, unit_cost, product_id, products!inner(name))
      `)
      .eq('service_id', serviceId)
      .eq('receipt_id', receiptId);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ distribution: data || [] });
  }

  // Modo listado: vínculos de la recepción con el servicio embebido
  const { data, error } = await db
    .from('service_reception_links')
    .select(`*, received_services!inner(*)`)
    .eq('receipt_id', receiptId);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ links: data || [] });
}

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo de solicitud inválido' }, { status: 400 });
  }
  const parsed = linkSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Datos inválidos', details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) },
      { status: 400 },
    );
  }
  const { service_id, receipt_id, allocation_percentage, allocated_amount } = parsed.data;

  const db = getSupabaseForSession(session);

  // Resolver AMBAS partes en servidor: tienda de la recepción + tienda del
  // servicio (deben coincidir — sin vínculos cross-tienda).
  const receiptStore = await resolveReceiptStore(db, receipt_id);
  if (!receiptStore) {
    return NextResponse.json({ error: 'Recepción no encontrada' }, { status: 404 });
  }
  if (!canViewStore(session.user, receiptStore)) {
    return NextResponse.json({ error: 'Forbidden — sin acceso a la tienda de la recepción' }, { status: 403 });
  }

  const { data: serviceRow, error: svcErr } = await db
    .from('received_services')
    .select('id, store_id, total_amount, status, service_number')
    .eq('id', service_id)
    .maybeSingle();
  if (svcErr || !serviceRow) {
    return NextResponse.json({ error: 'Servicio no encontrado' }, { status: 404 });
  }
  if ((serviceRow as { store_id?: string | null }).store_id !== receiptStore) {
    return NextResponse.json(
      { error: 'El servicio pertenece a otra tienda — el vínculo cruzado está prohibido' },
      { status: 403 },
    );
  }
  if ((serviceRow as { status?: string }).status !== 'active') {
    return NextResponse.json({ error: 'Solo se pueden vincular servicios activos' }, { status: 409 });
  }

  const totalAmount = Number((serviceRow as { total_amount?: number }).total_amount ?? 0);
  const { error: insertErr } = await db.from('service_reception_links').insert({
    service_id,
    receipt_id,
    allocation_percentage: allocation_percentage ?? 100,
    allocated_amount: allocated_amount ?? totalAmount,
  });
  if (insertErr) {
    return NextResponse.json({ error: insertErr.message }, { status: 500 });
  }
  return NextResponse.json({ success: true }, { status: 201 });
}

export const GET = withTracing(withAuth(getHandler) as any, 'GET /api/received-services/links');
export const POST = withTracing(
  withAuth(withSecurity(postHandler, {
    rateLimitKey: 'received-services:links',
    maxRequests: 20,
  })) as any,
  'POST /api/received-services/links',
);
