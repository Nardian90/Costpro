/**
 * /api/business-date — CONTRATO CENTRAL DEL DÍA DE NEGOCIO (PILOT-005).
 *
 * Fuente canónica servida al frontend: el navegador JAMÁS vuelve a calcular la
 * fecha con su propio tzdata.
 *
 * Autoridad técnica (decisión A2 en docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-005):
 *  1. PREFERENTE — RPC de la BD `get_business_date_info()` (tabla de reglas
 *     versionada `app_time.havana_transitions`): la MISMA autoridad que aplica
 *     el gate canónico `validate_operation_date`. Respuesta con source='db'.
 *  2. COMPATIBILIDAD TRANSICIONAL — si la RPC aún no está aplicada en el
 *     proyecto (p. ej. producción antes de la autorización del propietario:
 *     PGRST202/42501), se calcula con el módulo TS de reglas versionadas
 *     (`src/lib/time/havana-rules.ts`, LA MISMA data IANA 2026f). Respuesta con
 *     source='server-rules'. Degradación EXPLÍCITA en la respuesta (nunca la
 *     fecha del navegador ni una división silenciosa).
 *
 * Fail-closed: si ninguna fuente puede determinar el día (p. ej. horizonte de
 * reglas agotado sin actualización), responde 503 con ERR_TIME_RULES_UNCOVERED
 * — no se sirve una fecha no validada. La ruta exige sesión activa (wrapper
 * canónico withAuth — gate SEC-003 «sin wrapper = no merge»): el contrato se
 * consume desde formularios operativos autenticados; apiFetch ya envía el JWT.
 *
 * Caché: no-store. La caché REAL vive en el cliente (useBusinessDate) con
 * staleTime dinámico que expira ANTES de la próxima transición de zona
 * (`nextTransitionUtc`) — el día de ayer jamás sobrevive a la medianoche
 * Habana; al reconectar o reabrir sesión se refresca.
 */

import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { createServerClient } from '@/lib/supabaseClient';
import {
  havanaRulesInfo,
  TimeRulesUncoveredError,
  HAVANA_RULES_VERSION,
} from '@/lib/time/havana-rules';

export const dynamic = 'force-dynamic';

const RPC_TIMEOUT_MS = 4000;

export type BusinessDatePayload = {
  businessDate: string;
  timezone: string;
  serverInstant: string;
  rulesVersion: string;
  nextTransitionUtc: string | null;
  source: 'db' | 'server-rules';
};

async function fromDbRpc(): Promise<BusinessDatePayload | null> {
  try {
    const supabase = createServerClient();
    const rpcCall = supabase.rpc('get_business_date_info');
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('RPC timeout')), RPC_TIMEOUT_MS),
    );
    const { data, error } = (await Promise.race([rpcCall, timeout])) as {
      data: {
        businessDate: string;
        timezone: string;
        serverInstant: string;
        rulesVersion: string;
        nextTransitionUtc: string | null;
      } | null;
      error: { message: string; code?: string } | null;
    };
    if (error || !data?.businessDate) {
      console.warn(
        JSON.stringify({
          event: 'BUSINESS_DATE_RPC_FALLBACK',
          code: error?.code ?? 'UNKNOWN',
          detail: error?.message ?? 'respuesta vacía',
        }),
      );
      return null;
    }
    return {
      businessDate: data.businessDate,
      timezone: data.timezone,
      serverInstant: data.serverInstant,
      rulesVersion: data.rulesVersion,
      nextTransitionUtc: data.nextTransitionUtc ?? null,
      source: 'db',
    };
  } catch (e) {
    console.warn(
      JSON.stringify({
        event: 'BUSINESS_DATE_RPC_FALLBACK',
        detail: (e as Error).message,
      }),
    );
    return null;
  }
}

async function businessDateHandler(): Promise<NextResponse> {
  // 1) Autoridad preferente: la BD (misma que aplica el gate).
  const fromDb = await fromDbRpc();
  if (fromDb) {
    // Señal operativa: drift de versiones entre BD y bundle desplegado.
    if (fromDb.rulesVersion !== HAVANA_RULES_VERSION) {
      console.warn(
        JSON.stringify({
          event: 'BUSINESS_DATE_RULES_VERSION_DRIFT',
          db: fromDb.rulesVersion,
          bundle: HAVANA_RULES_VERSION,
        }),
      );
    }
    return NextResponse.json(fromDb, { headers: { 'Cache-Control': 'no-store' } });
  }

  // 2) Compatibilidad transicional EXPLÍCITA: módulo TS (misma data versionada).
  try {
    const info = havanaRulesInfo();
    return NextResponse.json(
      { ...info, source: 'server-rules' } satisfies BusinessDatePayload,
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (e) {
    // 3) Fail-closed: sin fecha canónica no se opera.
    const uncovered = e instanceof TimeRulesUncoveredError;
    return NextResponse.json(
      {
        error: uncovered ? 'ERR_TIME_RULES_UNCOVERED' : 'ERR_BUSINESS_DATE_UNAVAILABLE',
        message:
          (e as Error).message ||
          'No se pudo determinar el día de negocio canónico. No se registrarán operaciones hasta restaurar la fuente temporal.',
      },
      { status: uncovered ? 503 : 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export const GET = withTracing(
  withAuth(businessDateHandler) as any,
  'GET /api/business-date',
);
