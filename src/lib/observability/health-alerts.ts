import { supabase } from '@/lib/supabaseClient'
import { getSupabaseAdminSafe as getAdminClientSync } from '@/lib/supabase-admin';
import { SHIResult } from './health-engine';
import { logger } from '@/lib/logger';

/**
 * Resultado explícito de la escritura de auditoría de salud.
 *
 * ADNEGOCIO-R20-CLOSURE-001 (2026-12-23): el writer inserta en `audit_logs` con
 * `table_name = 'system_metrics'` SIN `store_id` (la métrica es de plataforma:
 * no existe contexto de tienda atribuible y no se inventa ninguno). Bajo la
 * política R-20 el CHECK `audit_logs_store_id_check` RECHAZA esa fila con
 * 23514 de forma determinista mientras `system_metrics` no tenga clasificación
 * GLOBAL aprobada por el propietario — el fallo es la política funcionando
 * (fail-closed), no un error a silenciar.
 *
 * El defecto corregido aquí es el TRATAMIENTO del fallo: antes el error caía en
 * `console.error` crudo (invisible para los mecanismos operativos) y la función
 * devolvía `void`, así que ningún caller podía conocer la pérdida. Ahora:
 *   1. el error se registra con el logger estructurado (nivel error), y
 *   2. el outcome es explícito (`ok: false` + error) para el caller.
 *
 * NO se clasifica `system_metrics` como GLOBAL (decisión exclusiva del
 * propietario), NO se inventa `store_id` y NO se modifica la whitelist.
 */
export type HealthAuditOutcome =
  | { ok: true }
  | { ok: false; reason: 'insert_failed'; error: unknown };

export async function processHealthAlerts(
  shi: SHIResult,
  userId: string
): Promise<HealthAuditOutcome> {
  if (shi.score >= 85) {
    return { ok: true };
  }

  const action = shi.score < 60 ? 'system_health_critical' : 'system_health_degraded';

  // Log critical health event to AuditLogs.
  // Sin store_id: es un evento de plataforma — atribuir una tienda sería
  // inventar datos de trazabilidad. El CHECK de R-20 decide si lo admite.
  const { error } = await (getAdminClientSync() ?? supabase).from('audit_logs').insert({
    user_id: userId,
    action,
    table_name: 'system_metrics',
    record_id: '00000000-0000-0000-0000-000000000000', // System identifier
    metadata: {
      score: shi.score,
      status: shi.status,
      alerts: shi.alerts,
      timestamp: new Date().toISOString()
    }
  });

  if (error) {
    // Fallo visible y observable — 23514 (check_violation de
    // audit_logs_store_id_check) es el estado ESPERADO mientras
    // `system_metrics` carezca de clasificación GLOBAL aprobada.
    logger.error('HEALTH', 'AUDIT_LOG_WRITE_FAILED', {
      action,
      table_name: 'system_metrics',
      score: shi.score,
      error: {
        code: (error as { code?: string }).code ?? null,
        message: (error as { message?: string }).message ?? String(error),
      },
    });
    return { ok: false, reason: 'insert_failed', error };
  }

  return { ok: true };
}
