/**
 * CP-INV-004 (R-24) — Verificación estática de la migración
 * 20261218130000_cp_inv004_reservation_expiry_scheduler.sql.
 *
 * Ciclo diario 2026-12-18 (agente diario, cron 555207).
 *
 * Contrato del fix:
 *
 *   · Hallazgo R-24: la regla INV-004 «Reservas con expiración 24h» está
 *     MUERTA en producción: la función release_expired_reservations()
 *     (20260803000006, cast 20260804000001, superficie REM-INV-6
 *     20260916000001) nunca se agenda — pg_cron no aparece en el stream y
 *     ningún cron externo la invoca ⇒ reservas ACTIVE eternas de
 *     transferencias PENDIENTE (stock bloqueado; confirmación atascada con
 *     cancelación manual como remedio del catálogo).
 *   · Fix mínimo: agenda el job pg_cron EXACTO documentado en 20260803000006
 *     (jobname 'release_expired_reservations', '0 * * * *',
 *     'SELECT public.release_expired_reservations()').
 *   · Guard fail-safe: sin pg_cron instalado el DO block es NO-OP con NOTICE
 *     (aplicación §11g no rompe).
 *   · Idempotente: cron.unschedule por jobid de agendas previas del mismo
 *     jobname + cron.schedule ⇒ re-ejecución = exactamente 1 job.
 *   · SIN re-emisión de funciones: release_expired_reservations y todas las
 *     superficies certificadas (FIN-*, POS-001, INV-003/005, PUR-001) quedan
 *     intactas — el diff no puede contener CREATE OR REPLACE FUNCTION ni
 *     CREATE TRIGGER.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const MIGRATION = '20261218130000_cp_inv004_reservation_expiry_scheduler.sql';
const V2_13_6 = '20260803000006_v2_13_6_inventory_reservations_expiry.sql';

const repoRoot = process.cwd();
const mig = readFileSync(join(repoRoot, 'supabase/migrations', MIGRATION), 'utf8');
const origen = readFileSync(join(repoRoot, 'supabase/migrations', V2_13_6), 'utf8');

describe('CP-INV-004 (R-24) — scheduler de expiración de reservas', () => {
  test('la migración existe y declara su riesgo/evidencia en la cabecera', () => {
    expect(mig).toContain('CP-INV-004 (R-24)');
    expect(mig).toContain('2026-12-18');
    expect(mig).toContain('release_expired_reservations');
  });

  test('agenda el job EXACTO documentado por 20260803000006 (jobname + horario + comando)', () => {
    // el diseño original lo documenta en su comentario (cron.schedule de ejemplo)
    expect(origen).toContain("cron.schedule('release_expired_reservations', '0 * * * *'");
    // la migración lo ejecuta de verdad (no en comentario)
    const codeOnly = mig
      .split('\n')
      .filter((l) => !/^\s*--/.test(l))
      .join('\n');
    expect(codeOnly).toContain("cron.schedule(\n      'release_expired_reservations',\n      '0 * * * *',\n      'SELECT public.release_expired_reservations()'\n    )");
    expect(codeOnly).toMatch(/'SELECT public\.release_expired_reservations\(\)'/);
  });

  test('guard fail-safe: solo agenda si pg_cron está instalado', () => {
    expect(mig).toMatch(/pg_extension/);
    expect(mig).toMatch(/extname\s*=\s*'pg_cron'/);
    expect(mig).toMatch(/pg_cron NO instalado/);
    expect(mig).toMatch(/schedule omitido/);
  });

  test('idempotente: desagenda agendas previas del mismo jobname antes de re-agendar', () => {
    expect(mig).toMatch(/FROM cron\.job\s+WHERE jobname\s*=\s*'release_expired_reservations'/);
    expect(mig).toMatch(/cron\.unschedule\(r\.jobid\)/);
    // sin DELETE sobre cron.job (API oficial, no DML directo)
    const codeOnly = mig
      .split('\n')
      .filter((l) => !/^\s*--/.test(l))
      .join('\n');
    expect(codeOnly).not.toMatch(/DELETE\s+FROM\s+cron\.job/);
  });

  test('SIN re-emisión de funciones ni triggers: superficies certificadas intactas (§6 fila 3)', () => {
    // assertions sobre CÓDIGO (sin líneas de comentario: la cabecera documenta
    // la política con frases que no son SQL)
    const codeOnly = mig
      .split('\n')
      .filter((l) => !/^\s*--/.test(l))
      .join('\n');
    expect(codeOnly).not.toMatch(/CREATE\s+(OR\s+REPLACE\s+)?FUNCTION/i);
    expect(codeOnly).not.toMatch(/DROP\s+FUNCTION/i);
    expect(codeOnly).not.toMatch(/CREATE\s+(OR\s+REPLACE\s+)?TRIGGER/i);
    expect(codeOnly).not.toMatch(/CREATE\s+(OR\s+REPLACE\s+)?POLICY/i);
    expect(codeOnly).not.toMatch(/DELETE\s+FROM\s+(?!cron)/i);
    expect(codeOnly).not.toMatch(/DROP\s+(TABLE|COLUMN)/i);
  });

  test('la sonda R-24 del escáner ve el fix (marcadores precisos presentes)', () => {
    // patrones exactos que la sonda R-24 de risk-scan.mjs busca en esta migración
    expect(mig).toMatch(
      /cron\.schedule\(\s*'release_expired_reservations'\s*,\s*'0\s*\*\s*\*\s*\*\s*\*'\s*,\s*'SELECT public\.release_expired_reservations\(\)'\s*\)/
    );
    expect(mig).toMatch(/pg_extension[\s\S]{0,120}extname\s*=\s*'pg_cron'/);
  });

  test('sin secretos en el diff de la migración', () => {
    expect(mig).not.toMatch(/github_pat_|sb_secret_|sbp_|sb_publishable_|eyJhbGciOi/);
  });
});
