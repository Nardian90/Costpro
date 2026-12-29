import { NextRequest, NextResponse } from 'next/server';
import { withAuth, withRole, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { validateOrigin } from '@/lib/csrf';
import { rateLimit } from '@/lib/rate-limit';
import { createApiError } from '@/lib/api-errors';
import {
  listByStoreSchema,
  getProductSheetQuerySchema,
  saveSheetBodySchema,
  softDeleteBodySchema,
} from '@/server/product-cost-sheets/contracts';
import { productCostSheetsErrorResponse } from '@/server/product-cost-sheets/http';
import {
  productCostSheetsCtx,
  listByStore,
  resolveProductSheet,
  saveSheet,
  softDeleteSheet,
} from '@/server/product-cost-sheets/service';

/**
 * @file GET+POST+PATCH /api/product-cost-sheets — FICHAS DE COSTO DE PRODUCTO (puerta de dominio)
 * @description ADAPTADOR HTTP DELGADO sobre la puerta `src/server/product-cost-sheets`
 * (ADNEGOCIO-ARCH-GW-F8, lote 3). La lógica de acceso a datos que vivía en
 * este handler (cliente service_role artesanal vía `createClient` +
 * `SUPABASE_SERVICE_ROLE_KEY`, escrituras directas en product_cost_sheets /
 * products — H-06) se ejecuta ahora en la puerta, con cliente de SESIÓN + RLS
 * y verificación explícita de membresía de tienda en servidor.
 *
 *   GET    /api/product-cost-sheets?store_id=…              → FCs activas de la tienda
 *   GET    /api/product-cost-sheets?product_id=…[&store_id=…] → FC del producto o plantilla a aplicar
 *   POST   /api/product-cost-sheets                          → guarda la FC calculada y enlaza el producto
 *   PATCH  /api/product-cost-sheets { cost_sheet_id }        → borrado lógico (desconexión)
 */

const invalid = (details: unknown) => NextResponse.json({ ...createApiError('INVALID_DATA'), details }, { status: 400 });

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const rlKey = `product-cost-sheets:get:${session.user.id}`;
    const { allowed, remaining } = await rateLimit(rlKey, { windowMs: 60_000, maxRequests: 30 });
    if (!allowed) return NextResponse.json(createApiError('RATE_LIMITED'), { status: 429 });

    const { searchParams } = new URL(req.url);
    const productIdParam = searchParams.get('product_id');
    const storeIdParam = searchParams.get('store_id');
    const ctx = productCostSheetsCtx(session);

    // List-by-store mode: when store_id is provided and no product_id
    if (storeIdParam && !productIdParam) {
      const validated = listByStoreSchema.safeParse({ store_id: storeIdParam });
      if (!validated.success) return invalid(validated.error.format());
      const payload = await listByStore(ctx, validated.data.store_id);
      const response = NextResponse.json(payload);
      response.headers.set('X-RateLimit-Remaining', String(remaining));
      return response;
    }

    // Original product-based lookup
    const validated = getProductSheetQuerySchema.safeParse({ product_id: productIdParam, store_id: storeIdParam });
    if (!validated.success) return invalid(validated.error.format());
    const payload = await resolveProductSheet(ctx, validated.data);
    return NextResponse.json(payload);
  } catch (error: unknown) {
    return productCostSheetsErrorResponse(error);
  }
}

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const rlKey = `product-cost-sheets:post:${session.user.id}`;
    const { allowed } = await rateLimit(rlKey, { windowMs: 60_000, maxRequests: 10 });
    if (!allowed) return NextResponse.json(createApiError('RATE_LIMITED'), { status: 429 });

    if (!validateOrigin(req)) return NextResponse.json(createApiError('INVALID_ORIGIN'), { status: 403 });

    const body = await req.json();
    // Patrón F6a: el adaptador valida con el contrato de la puerta (Zod) y
    // pasa parsed.data al servicio. Cuerpo de error 400 histórico (paridad).
    const validated = saveSheetBodySchema.safeParse(body);
    if (!validated.success) return invalid(validated.error.format());

    const payload = await saveSheet(productCostSheetsCtx(session), validated.data);
    return NextResponse.json(payload, { status: 201 });
  } catch (error: unknown) {
    return productCostSheetsErrorResponse(error);
  }
}

async function patchHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const rlKey = `product-cost-sheets:patch:${session.user.id}`;
    const { allowed } = await rateLimit(rlKey, { windowMs: 60_000, maxRequests: 3 });
    if (!allowed) return NextResponse.json(createApiError('RATE_LIMITED'), { status: 429 });

    if (!validateOrigin(req)) return NextResponse.json(createApiError('INVALID_ORIGIN'), { status: 403 });

    const body = await req.json();
    const validated = softDeleteBodySchema.safeParse(body);
    if (!validated.success) return invalid(validated.error.format());

    const payload = await softDeleteSheet(productCostSheetsCtx(session), validated.data.cost_sheet_id);
    return NextResponse.json(payload, { status: 200 });
  } catch (error: unknown) {
    return productCostSheetsErrorResponse(error);
  }
}

export const GET = withTracing(withAuth(getHandler) as Parameters<typeof withTracing>[0], 'GET /api/product-cost-sheets');
export const POST = withTracing(withRole('encargado', postHandler as Parameters<typeof withRole>[1]), 'POST /api/product-cost-sheets');
export const PATCH = withTracing(withRole('encargado', patchHandler as Parameters<typeof withRole>[1]), 'PATCH /api/product-cost-sheets');
