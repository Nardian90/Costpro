/**
 * ADNEGOCIO-R20-CLOSURE-001 (2026-12-23) — Reconciliación del writer de
 * auditoría de salud (`table_name='system_metrics'`, SIN store_id).
 *
 * La política R-20 (CHECK `audit_logs_store_id_check`) rechaza ese INSERT con
 * 23514 mientras `system_metrics` no tenga clasificación GLOBAL aprobada por
 * el propietario. El defecto corregido: el error caía en `console.error`
 * crudo y la función devolvía `void`, así que ningún caller podía conocer la
 * pérdida de trazabilidad. Estos tests fijan el contrato NUEVO:
 *
 *  - score >= 85: no se escribe nada.
 *  - Éxito: outcome {ok: true}; fila con table_name 'system_metrics' y SIN
 *    store_id inventado (la métrica es de plataforma).
 *  - Fallo del INSERT (23514 real simulado): outcome {ok: false} con el error
 *    preservado + logger.error ESTRUCTURADO (HEALTH/AUDIT_LOG_WRITE_FAILED
 *    con código y contexto) — fallo visible, restricción intacta.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { processHealthAlerts } from '@/lib/observability/health-alerts';
import { logger } from '@/lib/logger';
import type { SHIResult } from '@/lib/observability/health-engine';

const USER_ID = '22222222-2222-4222-8222-222222222222';

const auditRows: Record<string, unknown>[] = [];
const insertResult = { error: null as any };

// ─── Frontera: clientes de Supabase (admin + fallback de sesión) ─────────────
vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: () => ({
    from: (table: string) => {
      if (table === 'audit_logs') {
        return {
          insert: (row: Record<string, unknown>) => {
            auditRows.push(row);
            return Promise.resolve({ ...insertResult });
          },
        };
      }
      throw new Error(`tabla inesperada en mock admin: ${table}`);
    },
  }),
}));

vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: (table: string) => {
      if (table === 'audit_logs') {
        return {
          insert: (row: Record<string, unknown>) => {
            auditRows.push(row);
            return Promise.resolve({ ...insertResult });
          },
        };
      }
      throw new Error(`tabla inesperada en mock supabase: ${table}`);
    },
  },
}));

function mkShi(score: number): SHIResult {
  return {
    score,
    status: score < 60 ? 'CRITICAL' : score < 85 ? 'DEGRADED' : 'HEALTHY',
    metrics: {
      infrastructureSHI: score,
      operationsSHI: score,
      securityGRC: score,
      marketReadinessMRI: score / 10,
      uptime: 99.9,
      latency_p95: 100,
      cpu_usage: 20,
      memory_usage: 40,
      throughput: 10,
      db_integrity: true,
      sync_status: true,
      active_threats: 0,
      failed_logins_1h: 0,
    },
    alerts: [{ id: 'a1', level: 'error', message: 'test alert', timestamp: new Date().toISOString() }],
    trends: [{ timestamp: new Date().toISOString(), score, latency: 100 }],
    timestamp: new Date().toISOString(),
  } as SHIResult;
}

beforeEach(() => {
  vi.restoreAllMocks();
  auditRows.length = 0;
  insertResult.error = null;
  vi.spyOn(logger, 'error').mockImplementation(() => {});
  vi.spyOn(logger, 'warn').mockImplementation(() => {});
  vi.spyOn(logger, 'info').mockImplementation(() => {});
});

describe('processHealthAlerts — outcome explícito y fallo visible', () => {
  it('score >= 85 (HEALTHY): no escribe auditoría', async () => {
    const outcome = await processHealthAlerts(mkShi(90), USER_ID);

    expect(outcome).toEqual({ ok: true });
    expect(auditRows).toHaveLength(0);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('score crítico (< 60): action system_health_critical, fila SIN store_id', async () => {
    const outcome = await processHealthAlerts(mkShi(50), USER_ID);

    expect(outcome).toEqual({ ok: true });
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      user_id: USER_ID,
      action: 'system_health_critical',
      table_name: 'system_metrics',
    });
    // La métrica es de plataforma: NO se inventa contexto de tienda.
    expect(auditRows[0]).not.toHaveProperty('store_id');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('fallo del INSERT (23514 real de audit_logs_store_id_check): outcome fallido + logger.error estructurado', async () => {
    insertResult.error = {
      code: '23514',
      message: 'new row for relation "audit_logs" violates check constraint "audit_logs_store_id_check"',
    };

    const outcome = await processHealthAlerts(mkShi(70), USER_ID);

    // El caller AHORA puede conocer la pérdida (antes: void).
    expect(outcome).toEqual({
      ok: false,
      reason: 'insert_failed',
      error: insertResult.error,
    });

    // Fallo observable: logger.error estructurado con contexto y código.
    expect(logger.error).toHaveBeenCalledWith(
      'HEALTH',
      'AUDIT_LOG_WRITE_FAILED',
      expect.objectContaining({
        action: 'system_health_degraded',
        table_name: 'system_metrics',
        score: 70,
        error: expect.objectContaining({ code: '23514' }),
      })
    );

    // La fila intentada sigue SIN store_id — la restricción no se relaja.
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({ action: 'system_health_degraded' });
    expect(auditRows[0]).not.toHaveProperty('store_id');
  });
});
