/**
 * API Store Config — Claves API de IA (ai_api_keys).
 * (ADNEGOCIO-GW-F6A-001 — F6a, apertura de OLA 3)
 *
 * GET    /api/store-config/ai-keys
 *        Metadatos de las claves de la sesión (id, provider, label, is_active,
 *        created_at, updated_at). NUNCA material de clave: api_key_encrypted
 *        no cruza la frontera de la puerta.
 *
 * POST   /api/store-config/ai-keys   Body: { provider, label?, api_key }
 *        Alta vía RPC canónico `save_ai_api_key/3` (cifrado server-side con
 *        vault + pgcrypto, self-scoped por auth.uid()). ACL certificada
 *        vigente (W9-F06): EXECUTE revocado a authenticated → la puerta
 *        devuelve 503 ERR_SAVE_UNAVAILABLE (bloqueo documentado, pendiente
 *        de decisión del propietario; sin cambios de código al resolverse).
 *        Migración del insert directo de SettingsView:119.
 *
 * PATCH  /api/store-config/ai-keys   Body: { id, label?, is_active? }
 *        Actualización de metadatos de UNA clave propia (scoping user_id en
 *        el origen: id ajeno → 404). Migra SettingsView:142.
 *
 * DELETE /api/store-config/ai-keys   Body: { id }
 *        Borrado de UNA clave propia (mismo scoping). Migra SettingsView:156.
 */

import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import {
  storeConfigCtx,
  listAiKeys,
  createAiKey,
  updateAiKey,
  deleteAiKey,
} from '@/server/store-config/service';
import { createAiKeySchema, deleteAiKeySchema, updateAiKeySchema } from '@/server/store-config/contracts';
import { storeConfigErrorResponse } from '@/server/store-config/http';

function invalidBody(details: string[]): NextResponse {
  return NextResponse.json(
    { error: 'Parámetros inválidos', code: 'ERR_VALIDATION', details },
    { status: 400 },
  );
}

async function getHandler(_req: NextRequest, session: AuthenticatedSession) {
  try {
    const result = await listAiKeys(storeConfigCtx(session));
    return NextResponse.json(result);
  } catch (e) {
    return storeConfigErrorResponse(e);
  }
}

async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = createAiKeySchema.safeParse(body);
    if (!parsed.success) {
      return invalidBody(parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`));
    }
    const result = await createAiKey(storeConfigCtx(session), parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return storeConfigErrorResponse(e);
  }
}

async function patchHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = updateAiKeySchema.safeParse(body);
    if (!parsed.success) {
      return invalidBody(parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`));
    }
    const result = await updateAiKey(storeConfigCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return storeConfigErrorResponse(e);
  }
}

async function deleteHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = deleteAiKeySchema.safeParse(body);
    if (!parsed.success) {
      return invalidBody(parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`));
    }
    const result = await deleteAiKey(storeConfigCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return storeConfigErrorResponse(e);
  }
}

export const GET = withTracing(withAuth(getHandler) as any, 'GET /api/store-config/ai-keys');
export const POST = withTracing(
  withAuth(withSecurity(postHandler, { rateLimitKey: 'store-config:ai-keys:post', maxRequests: 10 })) as any,
  'POST /api/store-config/ai-keys',
);
export const PATCH = withTracing(
  withAuth(withSecurity(patchHandler, { rateLimitKey: 'store-config:ai-keys:patch', maxRequests: 20 })) as any,
  'PATCH /api/store-config/ai-keys',
);
export const DELETE = withTracing(
  withAuth(withSecurity(deleteHandler, { rateLimitKey: 'store-config:ai-keys:delete', maxRequests: 20 })) as any,
  'DELETE /api/store-config/ai-keys',
);
