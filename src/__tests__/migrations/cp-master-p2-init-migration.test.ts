/**
 * cp-master-p2-init-migration.test.ts — Contrato de la migración
 * 20261129140000_cp_master_ensure_fin_init.sql (CP-MASTER-001 V2 P2).
 *
 * Verifica SOBRE EL ARCHIVO (contrato estático):
 *   1. ensure_fin_initialization(store, actor): IDEMPOTENTE por guardas
 *      (EXISTS de generación activa → 'ya_inicializada') — jamás duplica.
 *   2. Crea generación GEN-0 activa + apertura PAT_CAPITAL 0.00 CUP
 *      'applied' + entrada declarativa APERTURA_FIN event 'apertura'.
 *   3. SIN asientos ficticios con importes: movements_snapshot NULL (modelo
 *      declarativo canónico de ENERVIDA — §6.2 de la misión).
 *   4. Trigger AFTER INSERT ON stores (inicialización automática TODO-o-NADA).
 *   5. ACL CONVERGENTE (idioma H1): REVOKE authenticated + GRANT service_role
 *      en ambas funciones + REVOKE PUBLIC/anon (lección 20261129130000).
 *   6. SECURITY DEFINER + search_path fijo.
 *   7. Rollback versionado presente (DROP trigger + funciones, sin tocar datos).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

const SQL = readFileSync(
  join(__dirname, '../../../supabase/migrations/20261129140000_cp_master_ensure_fin_init.sql'),
  'utf8',
);
const RB = join(__dirname, '../../../supabase/rollbacks/20261129140000_rollback_cp_master_ensure_fin_init.sql');

describe('migración 20261129140000_cp_master_ensure_fin_init.sql', () => {
  it('idempotencia real: guarda EXISTS de generación activa → ya_inicializada', () => {
    expect(SQL).toMatch(/v_ya_gen_activa\s+boolean/);
    expect(SQL).toMatch(/WHERE store_id = p_store_id AND status = 'active'/);
    expect(SQL).toMatch(/IF v_ya_gen_activa THEN\s+RETURN 'ya_inicializada';/);
  });

  it('crea GEN-0 activa + apertura cero applied + entrada declarativa APERTURA_FIN', () => {
    expect(SQL).toMatch(/'GEN-0', 'active'/);
    expect(SQL).toMatch(/'PAT_CAPITAL', 0, 'CUP', 1, 0/);
    expect(SQL).toMatch(/'applied'/);
    expect(SQL).toMatch(/'APERTURA_FIN'/);
    expect(SQL).toMatch(/'apertura'/);
  });

  it('sin asientos ficticios: movements_snapshot NULL (declarativo, sin importes inventados)', () => {
    expect(SQL).toMatch(/movements_snapshot, description,\s+created_by, generation_id, status, posted_at/);
    expect(SQL).toMatch(/v_as_of, NULL, NULL,/);
    expect(SQL).not.toMatch(/movements_snapshot.*'[{"]/);
  });

  it('trigger de inicialización automática TODO-o-NADA sobre INSERT de stores', () => {
    expect(SQL).toMatch(/CREATE TRIGGER fin_trg_stores_init\s+AFTER INSERT ON public\.stores/);
    expect(SQL).toMatch(/PERFORM public\.ensure_fin_initialization\(NEW\.id, NEW\.created_by\)/);
    expect(SQL).toMatch(/RETURN NEW;/);
  });

  it('ACL convergente (idioma H1) en ambas funciones', () => {
    expect(SQL).toMatch(/REVOKE ALL ON FUNCTION public\.ensure_fin_initialization\(uuid, uuid\) FROM authenticated/);
    expect(SQL).toMatch(/GRANT EXECUTE ON FUNCTION public\.ensure_fin_initialization\(uuid, uuid\) TO service_role/);
    expect(SQL).toMatch(/REVOKE ALL ON FUNCTION public\.fin_trg_stores_init\(\) FROM authenticated/);
    expect(SQL).toMatch(/GRANT EXECUTE ON FUNCTION public\.fin_trg_stores_init\(\) TO service_role/);
    expect(SQL).toMatch(/REVOKE ALL ON FUNCTION public\.ensure_fin_initialization\(uuid, uuid\) FROM PUBLIC, anon/);
    expect(SQL).toMatch(/REVOKE ALL ON FUNCTION public\.fin_trg_stores_init\(\) FROM PUBLIC, anon/);
  });

  it('SECURITY DEFINER con search_path fijo', () => {
    expect(SQL).toMatch(/SECURITY DEFINER\s+SET search_path TO 'public', 'pg_temp'/);
  });

  it('rollback versionado presente, sin tocar datos', () => {
    expect(existsSync(RB)).toBe(true);
    const R = readFileSync(RB, 'utf8');
    expect(R).toMatch(/DROP TRIGGER IF EXISTS fin_trg_stores_init ON public\.stores/);
    expect(R).toMatch(/DROP FUNCTION IF EXISTS public\.ensure_fin_initialization\(uuid, uuid\)/);
    expect(R).not.toMatch(/DELETE FROM|TRUNCATE/i);
  });
});
