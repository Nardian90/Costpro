/**
 * API Store Config — Impuestos por tienda (tax_configurations).
 * (ADNEGOCIO-GW-F6A-001 — F6a, apertura de OLA 3)
 *
 * GET   /api/store-config/tax-configurations?store_id=...
 *       Impuestos de la tienda (semántica histórica de la UI: solo filas de
 *       la tienda). withStoreAccess verifica la membresía; la puerta
 *       revalida con canViewStore.
 *
 * PATCH /api/store-config/tax-configurations   Body: { id, store_id, is_active }
 *       Toggle del impuesto — espejo exacto del único write histórico de la
 *       UI (SettingsView:477). La puerta replica server-side la política
 *       RLS viva `tax_configurations_update` (is_admin() O membership
 *       admin/manager/encargado — canManageStore) y filtra por id+tienda en
 *       el origen: id ajeno a la tienda → 404. RLS como barrera final.
 */

import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import {
  storeConfigCtx,
  listTaxConfigurations,
  toggleTaxConfiguration,
} from '@/server/store-config/service';
import { toggleTaxConfigurationSchema } from '@/server/store-config/contracts';
import { storeConfigErrorResponse } from '@/server/store-config/http';

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    // withStoreAccess ya extrajo y verificó el storeId (query o body).
    const storeId = new URL(req.url).searchParams.get('store_id') ?? '';
    const result = await listTaxConfigurations(storeConfigCtx(session), storeId);
    return NextResponse.json(result);
  } catch (e) {
    return storeConfigErrorResponse(e);
  }
}

async function patchHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = toggleTaxConfigurationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Parámetros inválidos',
          code: 'ERR_VALIDATION',
          details: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`),
        },
        { status: 400 },
      );
    }
    const result = await toggleTaxConfiguration(storeConfigCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return storeConfigErrorResponse(e);
  }
}

export const GET = withTracing(withStoreAccess(getHandler) as any, 'GET /api/store-config/tax-configurations');
export const PATCH = withTracing(
  withStoreAccess(
    withSecurity(patchHandler, { rateLimitKey: 'store-config:tax-configurations:patch', maxRequests: 30 }),
  ) as any,
  'PATCH /api/store-config/tax-configurations',
);
