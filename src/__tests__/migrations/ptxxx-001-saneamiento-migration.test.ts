/**
 * PTXXX-001 (ADNEGOCIO-PTXXX-POSTGREST-REMEDIATION) — Verificación estática
 * de las migraciones de saneamiento 20261209010000 / 20261209010100 /
 * 20261209010200.
 *
 * Contexto: PostgREST colapsa con HTTP 502 («upstream connect error …
 * protocol error») ante RAISE … USING ERRCODE = 'PTxxx' (SQLSTATE custom no
 * registrado) — demostrado con sonda controlada contra la BD aislada
 * (expediente §1). Las tres migraciones redefinen las 5 funciones vivas con
 * PTxxx (26 cláusulas activas, inventario FASE A) retirando EXCLUSIVAMENTE
 * las cláusulas ERRCODE custom; mensajes, semántica, auditoría y ACL quedan
 * intactos (patrón certificado por 20261208000100 / PILOT-009).
 *
 * Este test asegura por migración:
 *   F1 — adjust_total_amount y regularize_sale_payment sin PTxxx, con sus
 *        mensajes ERR_* exactos, SECURITY DEFINER + search_path y espejo ACL.
 *   F2 — los 2 triggers de invariantes sin PTxxx, mensajes ERR_* exactos,
 *        SIN SECURITY DEFINER (igual que el vivo) y sin statements ACL
 *        (CREATE OR REPLACE preserva la ACL — sin espejo previo en el stream).
 *   F3 — create_sale_v2 (firma /37 del stream) sin PTxxx, mensajes exactos,
 *        SECURITY DEFINER y espejo ACL /37.
 *   IMMUTABILIDAD — las migraciones históricas fuente siguen intactas (el
 *        manifiesto de replay las hashea; esta misión no las toca).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const F1 = 'supabase/migrations/20261209010000_ptxxx_f1_cta_adjusters.sql';
const F2 = 'supabase/migrations/20261209010100_ptxxx_f2_triggers_invariantes.sql';
const F3 = 'supabase/migrations/20261209010200_ptxxx_f3_create_sale_v2.sql';

function sql(p: string): string {
  return readFileSync(resolve(process.cwd(), p), 'utf-8');
}

/** Cuenta las cláusulas ERRCODE PTxxx de un SQL. */
function ptClauses(s: string): RegExpMatchArray {
  return (s.match(/ERRCODE\s*=\s*'PT\d{3}'/g) ?? []) as RegExpMatchArray;
}

/** Extrae el bloque CREATE ... $function$ de una función. */
function fnBlock(s: string, fn: string): string {
  const m = new RegExp(
    `CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+public\\.${fn}\\s*\\([\\s\\S]*?\\$function\\$\\s*;`,
  ).exec(s);
  if (!m) throw new Error(`bloque de ${fn} no encontrado`);
  return m[0];
}

describe('PTXXX-001 F1 — 20261209010000 (ajustadores CTA)', () => {
  it('adjust_total_amount queda SIN cláusulas ERRCODE PTxxx', () => {
    expect(ptClauses(fnBlock(sql(F1), 'adjust_total_amount'))).toHaveLength(0);
  });

  it('regularize_sale_payment queda SIN cláusulas ERRCODE PTxxx', () => {
    expect(ptClauses(fnBlock(sql(F1), 'regularize_sale_payment'))).toHaveLength(0);
  });

  it('conserva los mensajes ERR_* de adjust_total_amount (6 cláusulas saneadas)', () => {
    const b = fnBlock(sql(F1), 'adjust_total_amount');
    for (const msg of [
      'ERR_UNAUTHENTICATED', // PT014
      'ERR_UNAUTHORIZED', // PT015
      'ERR_REASON_REQUIRED', // PT013
      'ERR_INVALID_TOTAL', // PT012
      'ERR_TRANSACTION_NOT_FOUND', // PT016
      'ERR_TOTAL_BELOW_PAYMENTS', // PT002
    ]) {
      expect(b).toContain(`'${msg}'`);
    }
  });

  it('conserva los mensajes ERR_* de regularize_sale_payment (8 cláusulas saneadas)', () => {
    const b = fnBlock(sql(F1), 'regularize_sale_payment');
    for (const msg of [
      'ERR_UNAUTHORIZED', // PT015 ×3 ramas
      'ERR_REASON_REQUIRED', // PT013
      'ERR_IDEMPOTENCY_KEY_REQUIRED', // PT014 (aquí: idempotencia, no auth)
      'ERR_TRANSACTION_NOT_FOUND', // PT016
      'ERR_INVALID_AMOUNTS', // PT012
    ]) {
      expect(b).toContain(`'${msg}'`);
    }
    // PT011 — el mensaje lleva parámetros de formato (%): se comprueba el
    // prefijo exacto del código de negocio.
    expect(b).toContain("'ERR_PAYMENT_INVARIANT_VIOLATED: SUM(amount_cup)=% != total=%'");
  });

  it('preserva SECURITY DEFINER + search_path en ambas RPC', () => {
    for (const fn of ['adjust_total_amount', 'regularize_sale_payment']) {
      const b = fnBlock(sql(F1), fn);
      expect(b).toMatch(/SECURITY\s+DEFINER/i);
      expect(b).toMatch(/SET\s+search_path\s+TO\s+'public',\s*'pg_temp'/i);
    }
  });

  it('preserva el lock de transacción y la auditoría de adjust_total_amount', () => {
    const b = fnBlock(sql(F1), 'adjust_total_amount');
    expect(b).toContain('pg_advisory_xact_lock');
    expect(b).toContain('INSERT INTO public.audit_logs');
  });

  it('espejo ACL idempotente exacto (REVOKE PUBLIC/anon + GRANT adjuster/authenticated/service_role)', () => {
    const s = sql(F1);
    expect(s).toContain('REVOKE EXECUTE ON FUNCTION public.adjust_total_amount(uuid, numeric, text) FROM PUBLIC, anon;');
    expect(s).toContain('GRANT EXECUTE ON FUNCTION public.adjust_total_amount(uuid, numeric, text) TO costpro_transaction_adjuster;');
    expect(s).toContain('GRANT EXECUTE ON FUNCTION public.adjust_total_amount(uuid, numeric, text) TO authenticated;');
    expect(s).toContain('REVOKE EXECUTE ON FUNCTION public.regularize_sale_payment(uuid, text, uuid, text, numeric, numeric, numeric, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;');
    expect(s).toContain('GRANT EXECUTE ON FUNCTION public.regularize_sale_payment(uuid, text, uuid, text, numeric, numeric, numeric, numeric, numeric, numeric) TO costpro_transaction_adjuster;');
    expect(s).toContain('GRANT EXECUTE ON FUNCTION public.regularize_sale_payment(uuid, text, uuid, text, numeric, numeric, numeric, numeric, numeric, numeric) TO service_role;');
  });
});

describe('PTXXX-001 F2 — 20261209010100 (triggers de invariantes)', () => {
  it('validate_payment_transactions_invariants queda SIN ERRCODE PTxxx', () => {
    expect(ptClauses(fnBlock(sql(F2), 'validate_payment_transactions_invariants'))).toHaveLength(0);
  });

  it('protect_transactions_total_amount queda SIN ERRCODE PTxxx', () => {
    expect(ptClauses(fnBlock(sql(F2), 'protect_transactions_total_amount'))).toHaveLength(0);
  });

  it('conserva los 7 mensajes ERR_* del trigger de pagos (PT001/PT003-PT007)', () => {
    const b = fnBlock(sql(F2), 'validate_payment_transactions_invariants');
    for (const msg of [
      'ERR_PAYMENT_EXCEEDS_TOTAL', // PT001
      'ERR_PAYMENT_CUP_RATE_MUST_BE_1', // PT003
      'ERR_PAYMENT_FOREIGN_RATE_MUST_EXCEED_1', // PT004
      'ERR_ZELLE_NOT_FOR_CUP', // PT005
      'ERR_MULTIPLE_EXCHANGE_RATES', // PT006
      'ERR_PAYMENT_DELETE_FORBIDDEN', // PT007
    ]) {
      expect(b).toContain(`'${msg}'`);
    }
  });

  it('conserva el mensaje de inmutabilidad del total (PT008)', () => {
    const b = fnBlock(sql(F2), 'protect_transactions_total_amount');
    expect(b).toContain('ERR_TOTAL_AMOUNT_IMMUTABLE');
    expect(b).toContain('Use adjust_total_amount() RPC');
  });

  it('ambas siguen SIN SECURITY DEFINER (igual que el cuerpo vivo)', () => {
    for (const fn of ['validate_payment_transactions_invariants', 'protect_transactions_total_amount']) {
      expect(fnBlock(sql(F2), fn)).not.toMatch(/SECURITY\s+DEFINER/i);
    }
  });

  it('sin statements ACL en F2 (CREATE OR REPLACE preserva ACL; sin espejo previo en el stream)', () => {
    expect(sql(F2)).not.toMatch(/GRANT\s+EXECUTE|REVOKE\s+EXECUTE/);
  });
});

describe('PTXXX-001 F3 — 20261209010200 (create_sale_v2 /37)', () => {
  it('create_sale_v2 queda SIN cláusulas ERRCODE PTxxx', () => {
    expect(ptClauses(fnBlock(sql(F3), 'create_sale_v2'))).toHaveLength(0);
  });

  it('conserva los mensajes de las 5 cláusulas saneadas (PT004×2/PT009×2/PT011)', () => {
    const b = fnBlock(sql(F3), 'create_sale_v2');
    expect(b).toContain('ERR_ZELLE_REQUIRES_RATE');
    expect(b).toContain('ERR_INVALID_CURRENCY');
    expect(b).toContain('ERR_PAYMENT_INVARIANT_VIOLATED');
  });

  it('redefine la firma /37 del stream (con p_transfer_pending — vigente del repo)', () => {
    const b = fnBlock(sql(F3), 'create_sale_v2');
    expect(b).toContain('p_transfer_pending boolean DEFAULT false');
    expect(b).toContain('p_payment_components jsonb DEFAULT NULL');
  });

  it('preserva SECURITY DEFINER + search_path', () => {
    const b = fnBlock(sql(F3), 'create_sale_v2');
    expect(b).toMatch(/SECURITY\s+DEFINER/i);
    expect(b).toMatch(/SET\s+search_path\s+TO\s+'public',\s*'pg_temp'/i);
  });

  it('espejo ACL /37 idempotente (REVOKE PUBLIC/anon + GRANT authenticated/service_role)', () => {
    const s = sql(F3);
    expect(s).toMatch(/REVOKE EXECUTE ON FUNCTION public\.create_sale_v2\(uuid, uuid, jsonb,[^;]*boolean\) FROM PUBLIC, anon;/);
    expect(s).toMatch(/GRANT EXECUTE ON FUNCTION public\.create_sale_v2\(uuid, uuid, jsonb,[^;]*boolean\) TO authenticated;/);
    expect(s).toMatch(/GRANT EXECUTE ON FUNCTION public\.create_sale_v2\(uuid, uuid, jsonb,[^;]*boolean\) TO service_role;/);
  });

  it('documenta la deriva productiva (/36 vs /37) y su compuerta §11g', () => {
    expect(sql(F3)).toContain('PENDIENTE de compuerta');
    expect(sql(F3)).toContain('20261201130000');
  });
});

describe('PTXXX-001 — inmutabilidad de migraciones históricas (manifiesto de replay)', () => {
  it('20261005130000 conserva sus PTxxx históricos (fuente de adjust_total_amount)', () => {
    const s = sql('supabase/migrations/20261005130000_cta_family_auth_usage.sql');
    expect(ptClauses(s).length).toBeGreaterThan(0);
  });

  it('20261120210000 conserva sus PTxxx históricos (fuente de regularize + trigger)', () => {
    const s = sql('supabase/migrations/20261120210000_cp_fin004_engine_rules_normalization.sql');
    expect(ptClauses(s).length).toBeGreaterThan(0);
  });

  it('20261201130000 conserva sus PTxxx históricos (fuente de create_sale_v2/37)', () => {
    const s = sql('supabase/migrations/20261201130000_cuentas_por_cobrar_ventas.sql');
    expect(ptClauses(s).length).toBe(5);
  });
});

describe('PTXXX-001 — guard permanente: cero ERRCODE PTxxx en migraciones nuevas', () => {
  const FINDING_DATE = '20261208000000'; // hallazgo 502 de PILOT-009 (2026-12-08)

  it('ninguna migración creada tras el hallazgo introduce ERRCODE PTxxx', () => {
    const dir = resolve(process.cwd(), 'supabase/migrations');
    const archivos = readdirSync(dir)
      .filter((f) => f.endsWith('.sql') && /^\d{14}/.test(f) && f.slice(0, 14) >= FINDING_DATE)
      .sort();
    const culpables = archivos
      .map((f) => ({
        f,
        n: (readFileSync(resolve(dir, f), 'utf-8').match(/ERRCODE\s*=\s*'PT\d{3}'/g) ?? []).length,
      }))
      .filter((x) => x.n > 0);
    // Las migraciones de saneamiento de esta misión y toda migración futura
    // deben viajar sin ERRCODE custom (patrón 20261208000100). Si esto falla,
    // una migración nueva está re-introduciendo el colapso 502 de PostgREST
    // (p. ej. una re-emisión verbatim de una función vigente con PTxxx).
    expect(
      culpables.map((x) => `${x.f}: ${x.n} cláusulas`),
      'migraciones nuevas con ERRCODE PTxxx — re-introducirían el 502 de PostgREST',
    ).toEqual([]);
    // Y al menos las migraciones de esta misión existen (sanity del guard).
    expect(archivos.some((f) => f.startsWith('20261209010000'))).toBe(true);
    expect(archivos.some((f) => f.startsWith('20261209010100'))).toBe(true);
    expect(archivos.some((f) => f.startsWith('20261209010200'))).toBe(true);
  });
});
