/**
 * CP-MASTER-001 (V2) · P1 — contrato de la migración
 * 20261129120000_cp_fin_fix_vale_posting.sql (estático, sin BD).
 *
 * Causa raíz demostrada en producción (solo lectura, 29-nov-2026):
 * create_vale_salida INSERTA el vale completed con total_cost=0 (el costo
 * real llega en el UPDATE final); el trigger AFTER INSERT dispara el motor
 * con costo_cup=0 → la regla VALE_SALIDA v1 (condición costo_cup > 0) no
 * produce efectos → RETURN NULL SILENCIOSO. El UPDATE final solo toca
 * total_cost y el trigger era AFTER UPDATE OF status → reintento imposible.
 * Toda la cobertura histórica de vales vino de los LOTES de generación
 * (GEN-1/2/3: 19/20/21-nov); sin lotes desde el 21-nov, los vales del 23-24
 * nov (VS-000241..244 de ENERVIDA) quedaron sin asiento y sin error
 * registrado (fin_posting_errors vacío = fallo silencioso).
 *
 * Esta migración corrige la capa de datos: trigger reintenta por costo,
 * motor registra el motivo de cada no-contabilización (SKIP_*) y resuelve
 * los skips al contabilizar. Comportamiento verificado en CostproE2E por
 * scripts/e2e/cp-fin-vale-posting-battery.mjs (PRE=bug reproducido →
 * POST=fix verificado → RESTORE=rollback correcto; UNA transacción
 * BEGIN…ROLLBACK, cero residuos).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(process.cwd(), 'supabase', 'migrations');
const MIG = readFileSync(join(DIR, '20261129120000_cp_fin_fix_vale_posting.sql'), 'utf8');
const ROLL = readFileSync(join(process.cwd(), 'supabase', 'rollbacks', '20261129120000_rollback_cp_fin_fix_vale_posting.sql'), 'utf8');
// Manifiesto replay (posiciones/total del tramo post-baseline)
const MANIFEST = JSON.parse(
  readFileSync(join(process.cwd(), 'audit-evidence', 'INFRA-011', 'e2e-migrations-manifest.json'), 'utf8')
) as { total_incluidos: number; archivos: Array<{ nombre: string; posicion: number; estado: string }> };

const stripComments = (s: string): string => s.replace(/--[^\n]*/g, '');

describe('CP-MASTER-001 P1 — 20261129120000_cp_fin_fix_vale_posting.sql', () => {
  it('1. migración transaccional e idempotente (BEGIN/COMMIT, CREATE OR REPLACE, DROP TRIGGER IF EXISTS)', () => {
    expect(MIG).toMatch(/^BEGIN;/m);
    expect(MIG).toMatch(/\nCOMMIT;/);
    expect(MIG).toContain('DROP TRIGGER IF EXISTS fin_trg_issue_slips');
    // Re-ejecutable sin daño (el estado final no depende del estado previo)
    expect(MIG).toContain('CREATE OR REPLACE FUNCTION public.fin_post_document');
    expect(MIG).toContain('CREATE OR REPLACE FUNCTION public.fin_trg_issue_slips');
  });

  it('2. trigger: reintento cuando llega el costo real (UPDATE OF status, total_cost)', () => {
    expect(MIG).toContain('AFTER INSERT OR UPDATE OF status, total_cost ON public.issue_slips');
    const code = stripComments(MIG);
    // La condición de reintento: vale ya completed + cambio de costo
    expect(code).toContain('OLD.total_cost IS DISTINCT FROM NEW.total_cost');
    // El camino original (INSERT / transición a completed) se conserva
    expect(code).toContain("TG_OP = 'INSERT'");
    expect(code).toContain("OLD.status <> 'completed'");
    // Y la anulación sigue intacta
    expect(code).toContain("NEW.status IN ('voided', 'reversed')");
    expect(code).toContain("PERFORM public.fin_post_annulment_safe('VALE_SALIDA', NEW.id)");
  });

  it('3. motor: fin del fallo silencioso — registra el motivo de cada no-contabilización', () => {
    const code = stripComments(MIG);
    expect(code).toContain("PERFORM public.fin_record_skip(p_doctype, p_document_id, p_event, v_store,");
    expect(code).toContain("'SKIP_SIN_REGLA'");
    expect(code).toContain("'SKIP_SIN_EFECTOS'");
    // El asiento creado resuelve los skips pendientes (traza skip → resuelto)
    expect(code).toMatch(/UPDATE public\.fin_posting_errors\s+SET resolved_at = now\(\)/);
    // La idempotencia legítima (asiento ya existe) NO registra skip
    const idemBlock = code.match(
      /Idempotencia[\s\S]*?THEN\s+RETURN NULL;\s+END IF;/
    )?.[0] ?? '';
    expect(idemBlock).not.toContain('fin_record_skip');
  });

  it('4. fin_record_skip: SECURITY DEFINER con search_path fijo, idempotente por attempts, sin EXECUTE público', () => {
    expect(MIG).toContain(
      'CREATE OR REPLACE FUNCTION public.fin_record_skip('
    );
    expect(MIG).toContain("SET search_path TO 'public', 'pg_temp'");
    expect(stripComments(MIG)).toContain('attempts = attempts + 1');
    // Patrón 20261113120700: sin EXECUTE para PUBLIC/anon
    expect(MIG).toContain(
      'REVOKE ALL ON FUNCTION public.fin_record_skip(text, uuid, text, uuid, text, text) FROM PUBLIC, anon'
    );
  });

  it('5. el contrato de salida del motor no cambia (firma y asiento idénticos al certificado)', () => {
    // Firma exacta preservada (los 6 parámetros del motor canonical 20261120120000)
    expect(MIG).toContain(
      "CREATE OR REPLACE FUNCTION public.fin_post_document(p_doctype text, p_document_id uuid, p_event text, p_payment_ref uuid DEFAULT NULL::uuid, p_actor uuid DEFAULT NULL::uuid, p_generation_id uuid DEFAULT NULL::uuid)"
    );
    // No altera otros dominios: ni RPC de lectura, ni reglas (tabla/política), ni triggers ajenos
    expect(MIG).not.toContain('fin_get_');
    expect(MIG).not.toMatch(/CREATE POLICY|ALTER TABLE public\.fin_rule_versions|CREATE TRIGGER fin_trg_(transactions|devolutions|receipts)/i);
  });

  it('6. sin secretos ni credenciales en la migración ni el rollback', () => {
    for (const [name, src] of [['migración', MIG], ['rollback', ROLL]] as const) {
      for (const pat of ['github_pat_', 'sb_secret_', 'sbp_', 'sb_publishable_', 'eyJhbGciOi', 'postgresql://postgres:']) {
        expect(src.includes(pat), `${name} contiene "${pat}"`).toBe(false);
      }
    }
  });

  it('7. rollback: restaura el estado previo completo (trigger OF status, motor sin skips, sin fin_record_skip)', () => {
    expect(ROLL).toMatch(/^BEGIN;/m);
    expect(ROLL).toMatch(/\nCOMMIT;/);
    expect(ROLL).toContain('AFTER INSERT OR UPDATE OF status ON public.issue_slips');
    expect(ROLL).not.toContain('total_cost ON public.issue_slips');
    // Motor restaurado sin registro de skips…
    expect(ROLL).toContain('IF v_rule.id IS NULL THEN RETURN NULL; END IF;');
    expect(ROLL).not.toContain('fin_record_skip(p_doctype');
    // …y la función interna eliminada
    expect(ROLL).toContain('DROP FUNCTION IF EXISTS public.fin_record_skip(text, uuid, text, uuid, text, text)');
    // El rollback NO ejecuta cambios de datos de primer nivel (los INSERT del
    // cuerpo restaurado del motor viven DENTRO de la función, no se ejecutan aquí)
    const topLevel = ROLL.replace(/\$(\w*)\$[\s\S]*?\$\1\$;/g, '$BODY$;');
    expect(topLevel).not.toMatch(/INSERT INTO public\.fin_/i);
    expect(topLevel).not.toMatch(/DELETE FROM public\.fin_/i);
    expect(ROLL).not.toMatch(/DELETE FROM public\.fin_(entries|movements|posting_errors)/i);
  });

  it('8. batería E2E de contrato presente (CostproE2E, PRE/POST/RESTORE transaccional)', () => {
    const bat = join(process.cwd(), 'scripts', 'e2e', 'cp-fin-vale-posting-battery.mjs');
    expect(existsSync(bat)).toBe(true);
    const batSrc = readFileSync(bat, 'utf8');
    expect(batSrc).toContain("const REF = 'lguovmvrozxgssupkwpf'");
    expect(batSrc).toContain('e2e_is_isolated_db()');
    expect(batSrc).toContain('ROLLBACK;');
  });

  it('9. manifiesto replay: migración registrada con posición estable (conteo dinámico; la convergencia ACL 20261129130000 va detrás)', () => {
    const incluidos = MANIFEST.archivos.filter((e) => e.estado === 'incluido');
    expect(MANIFEST.total_incluidos).toBe(incluidos.length);
    const mine = incluidos.find((e) => e.nombre === '20261129120000_cp_fin_fix_vale_posting.sql');
    expect(mine).toBeDefined();
    // Tras el cierre de superficie del Ciclo 2 (convergencia ACL) la última
    // del tramo es 20261129130000_cp_master_acl_convergence.sql → la del fix
    // queda inmediatamente antes (posición = total − 1).
    expect(mine?.posicion).toBe(incluidos.length - 1);
    const acl = incluidos.find((e) => e.nombre === '20261129130000_cp_master_acl_convergence.sql');
    expect(acl?.posicion).toBe(incluidos.length);
    // Append-only: las posiciones previas quedan intactas (la 235 sigue siendo la fx backup)
    const fx = incluidos.find((e) => e.nombre === '20261128173000_cpsec_fx_backup_private.sql');
    expect(fx?.posicion).toBe(235);
  });
});
