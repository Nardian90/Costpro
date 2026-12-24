/**
 * r20-audit-global-whitelist-migration.test.ts — ADNEGOCIO-R20-SEC001-EXPLICIT-AUDIT-SCOPE-001
 *
 * Contrato ESTÁTICO de la política de clasificación explícita de audit_logs
 * (decisión del propietario, 2026-12-23):
 *  · Forma semántica instalada: store_id IS NOT NULL OR (table_name IS NOT
 *    NULL AND table_name = ANY (GLOBAL_AUDIT_TABLES)) — autorización
 *    EXPLÍCITA con guarda NULL: el par (store_id NULL, table_name NULL) se
 *    RECHAZA (hallazgo P2 de Codex 2026-12-23: sin guarda, el CHECK evalúa
 *    UNKNOWN y aceptaba NULL/NULL esquivando la whitelist). NO la
 *    clasificación abierta del candidato retirado (<> ALL store_scoped), que
 *    concedía NULL por defecto a tablas desconocidas.
 *  · Las 7 tablas globales históricas (profiles, stores, system,
 *    master_products, master_parties, fin_rule_versions, legal_incidents)
 *    deben seguir autorizadas — ninguna perdida.
 *  · El registro de clasificación (audit-table-classification.json) y el SQL
 *    deben contener EXACTAMENTE la misma lista GLOBAL: una tabla nueva no
 *    puede entrar como GLOBAL sin tocar ambas fuentes a la vez (divergencia
 *    = fallo de CI).
 *  · Guards fail-closed: constraint ausente / forma irreconocible / whitelist
 *    incompleta / forma laxa con entradas adicionales → EXCEPTION; PRE-CHEQUEO
 *    de filas violantes antes de cualquier swap; idempotencia (NO-OP) y
 *    autocuración de la forma abierta presentes.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MIGRATION_PATH = 'supabase/migrations/20261222120000_cp_sec001_audit_global_tables_whitelist.sql';
const RETIRED_PATH = 'supabase/migrations/20261222120000_cp_sec001_audit_whitelist_null_safe.sql';
const REGISTRY_PATH = 'docs/quality/business-rules/audit-table-classification.json';

const MIGRATION = readFileSync(resolve(process.cwd(), MIGRATION_PATH), 'utf8');
const REGISTRY = JSON.parse(readFileSync(resolve(process.cwd(), REGISTRY_PATH), 'utf8'));

const GLOBAL_HISTORICAS = [
  'profiles', 'stores', 'system', 'master_products',
  'master_parties', 'fin_rule_versions', 'legal_incidents',
] as const;

function readMaybe(p: string): string | null {
  try { return readFileSync(resolve(process.cwd(), p), 'utf8'); } catch { return null; }
}

function sqlGlobalList(): string[] {
  const vcan = (MIGRATION.match(/v_canonical\s*:=\s*'(.*)';/) || [])[1] ?? '';
  return [...new Set([...vcan.matchAll(/''([a-z_][a-z0-9_]*)''::text/g)].map((m) => m[1]))].sort();
}

describe('R-20 · política de whitelist EXPLÍCITA de tablas globales (SEC-001)', () => {
  describe('forma instalada: autorización explícita, nunca clasificación abierta', () => {
    it('v_canonical usa = ANY (whitelist explícita) con guarda NULL y sin la forma abierta <> ALL', () => {
      const vcan = (MIGRATION.match(/v_canonical\s*:=\s*'(.*)';/) || [])[1] ?? '';
      expect(vcan).toContain("table_name = ANY (ARRAY[''profiles''");
      expect(vcan).toContain('(table_name IS NOT NULL)');
      expect(vcan).not.toContain('<> ALL');
    });

    it('P2-1 Codex: el par (store_id NULL, table_name NULL) queda RECHAZADO por la guarda', () => {
      const vcan = (MIGRATION.match(/v_canonical\s*:=\s*'(.*)';/) || [])[1] ?? '';
      // la guarda evalúa FALSE (no UNKNOWN) cuando falta el nombre de tabla
      expect(vcan).toMatch(/OR \(\(table_name IS NOT NULL\) AND \(table_name = ANY/);
    });

    it('el candidato null-safe retirado NO está en el stream', () => {
      expect(readMaybe(RETIRED_PATH)).toBeNull();
    });

    it('la migración REVIERTE la forma abierta si la encuentra (autocuración)', () => {
      expect(MIGRATION).toContain("LIKE '%<> ALL (ARRAY[%'");
    });
  });

  describe('las 7 globales históricas siguen autorizadas', () => {
    it('cada global histórica está en la whitelist del SQL', () => {
      for (const t of GLOBAL_HISTORICAS) {
        expect(sqlGlobalList()).toContain(t);
      }
    });

    it('la whitelist del SQL contiene EXACTAMENTE las 7 globales (sin extras)', () => {
      expect(sqlGlobalList()).toEqual([...GLOBAL_HISTORICAS].sort());
    });
  });

  describe('registro de clasificación ↔ SQL (una sola fuente de verdad)', () => {
    it('la lista GLOBAL del registro es idéntica a la del SQL (divergencia = fallo)', () => {
      expect([...REGISTRY.global_audit_tables].sort()).toEqual(sqlGlobalList());
    });

    it('GLOBAL ∩ STORE_SCOPED = ∅ y las listas no están vacías', () => {
      expect(REGISTRY.store_scoped_tables.length).toBeGreaterThan(0);
      for (const t of REGISTRY.global_audit_tables) {
        expect(REGISTRY.store_scoped_tables).not.toContain(t);
      }
    });

    it('la matriz documenta cada clasificación con writer y evidencia', () => {
      expect(REGISTRY.matrix.length).toBe(
        REGISTRY.global_audit_tables.length + REGISTRY.store_scoped_tables.length + REGISTRY.unknown_tables.length,
      );
      for (const m of REGISTRY.matrix) {
        expect(['GLOBAL', 'STORE_SCOPED', 'UNKNOWN']).toContain(m.classification);
        expect(m.writer).toBeTruthy();
        expect(m.evidencia).toBeTruthy();
        expect(m.store_id_requerido).toBe(m.classification !== 'GLOBAL');
      }
    });

    it('las tablas desconocidas (system_metrics, tenants, user_store_access) NO están autorizadas', () => {
      for (const t of REGISTRY.unknown_tables) {
        expect(sqlGlobalList()).not.toContain(t);
        expect(REGISTRY.global_audit_tables).not.toContain(t);
      }
    });
  });

  describe('guards fail-closed e idempotencia (código, no comentarios)', () => {
    it('aborta si el constraint no existe', () => {
      expect(MIGRATION).toContain('audit_logs_store_id_check no existe');
    });

    it('aborta ante una forma irreconocible', () => {
      expect(MIGRATION).toContain('forma inesperada del constraint');
    });

    it('P2-2 Codex: PRE-CHEQUEO de filas violantes ANTES de cualquier swap (sin estado parcial)', () => {
      expect(MIGRATION).toContain('CP-SEC-001-R20-PRECHECK');
      // el pre-chequeo se ejecuta ANTES del DROP dentro del mismo DO block
      const preIdx = MIGRATION.indexOf('CP-SEC-001-R20-PRECHECK');
      const dropIdx = MIGRATION.indexOf("EXECUTE 'ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check'");
      expect(preIdx).toBeGreaterThan(-1);
      expect(dropIdx).toBeGreaterThan(preIdx);
    });

    it('aborta ante forma laxa con entradas adicionales (endurecimiento explícito)', () => {
      expect(MIGRATION).toContain('endurecimiento');
    });

    it('P2-5 Codex: la AUTOCURACIÓN exige coincidencia EXACTA con el predicado abierto del candidato retirado (v_open)', () => {
      expect(MIGRATION).toContain("v_def = v_open OR v_def = v_loose");
      expect(MIGRATION).toContain('clasificación ABIERTA con variante no reconocida');
      // una def con <> ALL + otra disyuntiva ABORTA (el swap no descarta
      // condiciones desconocidas silenciosamente)
      const openIdx = MIGRATION.indexOf("v_def LIKE '%<> ALL (ARRAY[%' THEN\n    RAISE EXCEPTION");
      expect(openIdx).toBeGreaterThan(-1);
    });

    it('P1 Codex (3ª ronda): catálogo y matriz de trazabilidad CP-BRA-001 actualizados con SEC-007', () => {
      const catalog = readFileSync(resolve(process.cwd(), 'docs/quality/business-rules/BUSINESS-RULES-CATALOG.md'), 'utf8');
      expect(catalog).toContain('### SEC-007 · Alcance de auditoría multi-tenant fail-closed');
      expect(catalog).toContain('audit-table-classification.json');
      const matrix = readFileSync(resolve(process.cwd(), 'docs/quality/business-rules/TRACEABILITY-MATRIX.md'), 'utf8');
      expect(matrix).toContain('TR-SEC-007 (SEC-007) · Alcance de auditoría multi-tenant fail-closed');
      expect(matrix).toContain('EN REVISIÓN (PR #1901 ABIERTO');
    });

    it('P2-4 Codex: el NO-OP exige coincidencia EXACTA del predicado completo (v_def = v_canonical), no subcadenas', () => {
      expect(MIGRATION).toContain('v_def = v_canonical');
      expect(MIGRATION).toContain('NO coincide EXACTAMENTE');
      // la verificación post también compara el predicado completo
      expect(MIGRATION.match(/v_def <> v_canonical/g)?.length).toBeGreaterThanOrEqual(1);
    });

    it('P2-3 Codex: un constraint NOT VALID estructuralmente correcto NO es un NO-OP — se VALIDATEa', () => {
      expect(MIGRATION).toContain('convalidated');
      expect(MIGRATION).toContain('VALIDATE CONSTRAINT audit_logs_store_id_check');
      expect(MIGRATION).toContain('constraint sin validar (NOT VALID) tras la migración');
      // el pre-chequeo también cubre la ruta de validación (B2)
      const preIdx = MIGRATION.indexOf('CP-SEC-001-R20-PRECHECK');
      const valIdx = MIGRATION.indexOf('VALIDATE CONSTRAINT audit_logs_store_id_check');
      expect(valIdx).toBeGreaterThan(preIdx);
    });

    it('aborta ante una whitelist incompleta (regresión de globales históricas)', () => {
      expect(MIGRATION).toContain('INCOMPLETA');
    });

    it('verificación post-migración fail-closed', () => {
      expect(MIGRATION).toContain('CP-SEC-001-R20-VERIFY');
      expect(MIGRATION).toContain('clasificación ABIERTA presente');
    });

    it('NO-OP idempotente sobre la forma endurecida (tolera superconjuntos futuros con guarda)', () => {
      expect(MIGRATION).toContain('NO-OP');
    });

    it('la verificación rechaza centinelas store-scoped dentro de la whitelist (por coincidencia EXACTA)', () => {
      // Desde P2-4 la verificación compara el predicado COMPLETO con
      // v_canonical: cualquier entrada store-scoped dentro del ARRAY
      // (p. ej. 'products'::text) hace que v_def <> v_canonical → aborta.
      const vcan = (MIGRATION.match(/v_canonical\s*:=\s*'(.*)';/) || [])[1] ?? '';
      for (const sent of ['products', 'transactions', 'stock_movements', 'store_cost_templates', 'sales', 'receipts']) {
        expect(vcan.includes(`''${sent}''::text`)).toBe(false);
      }
      expect(MIGRATION).toContain('v_def <> v_canonical');
    });
  });

  describe('integridad del stream', () => {
    it('no modifica writers, RLS ni grants: la migración solo gestiona el CHECK', () => {
      expect(MIGRATION).not.toMatch(/CREATE OR REPLACE FUNCTION/i);
      expect(MIGRATION).not.toMatch(/CREATE POLICY/i);
      expect(MIGRATION).not.toMatch(/^GRANT /im);
      expect(MIGRATION).not.toMatch(/^REVOKE /im);
      expect(MIGRATION).not.toMatch(/CREATE TRIGGER/i);
      expect(MIGRATION).not.toMatch(/INSERT INTO public\.audit_logs/i);
      expect(MIGRATION).not.toMatch(/UPDATE public\.audit_logs/i);
      expect(MIGRATION).not.toMatch(/DELETE FROM public\.audit_logs/i);
    });
  });

  describe('batería aislada: limpieza incondicional (P2 Codex 2026-12-24)', () => {
    // Hallazgo: «Restore the isolated schema if a probe request throws» — un
    // fetch rechazado a mitad de la batería (Management API intermitente) no
    // puede dejar CostproE2E con el constraint desviado ni filas de sonda.
    // Guard estructural de CI: el bloque mutante de validate-r20.mjs debe
    // conservar el try/finally con limpieza incondicional y el mecanismo de
    // failpoint que la verifica adversarialmente (evidencia REAL contra la BD
    // aislada: 3 failpoints → exit 1 + CLEANUP OK + restauración byte-idéntica,
    // registrada en el PR).
    const VALIDATOR = readFileSync(
      resolve(process.cwd(), 'scripts/r20/validate-r20.mjs'),
      'utf8'
    );

    it('el bloque mutante va dentro de try con finally de limpieza incondicional', () => {
      expect(VALIDATOR).toContain('} catch (err) {');
      expect(VALIDATOR).toMatch(/finally\s*\{/);
      expect(VALIDATOR).toContain('LIMPIEZA INCONDICIONAL');
    });

    it('la limpieza elimina sondas ANTES de restaurar el constraint (orden crítico)', () => {
      const delIdx = VALIDATOR.indexOf("DELETE FROM public.audit_logs WHERE action='R20_PROBE'");
      const restoreIdx = VALIDATOR.indexOf('DROP CONSTRAINT audit_logs_store_id_check');
      // El primer DELETE del finally debe preceder al primer DROP del finally:
      // con una fila violante presente, el ADD validante de la forma objetivo
      // fallaría y la limpieza dejaría el estado desviado.
      const finallyIdx = VALIDATOR.indexOf('finally {');
      const delAfterFinally = VALIDATOR.indexOf("DELETE FROM public.audit_logs WHERE action='R20_PROBE'", finallyIdx);
      const dropAfterFinally = VALIDATOR.indexOf('DROP CONSTRAINT audit_logs_store_id_check', finallyIdx);
      expect(delAfterFinally).toBeGreaterThan(finallyIdx);
      expect(dropAfterFinally).toBeGreaterThan(delAfterFinally);
      expect(delIdx).toBeGreaterThan(-1);
      expect(restoreIdx).toBeGreaterThan(-1);
    });

    it('el mecanismo de failpoint permite verificar adversarialmente la limpieza', () => {
      expect(VALIDATOR).toContain('R20_VALIDATOR_FAILPOINT');
      expect(VALIDATOR).toContain("maybeFail('after-apply')");
      expect(VALIDATOR).toContain("maybeFail('after-heal2-badrow')");
      expect(VALIDATOR).toContain("maybeFail('after-validate2-nv')");
    });

    it('una corrida interrumpida sale con código de error (no éxito falso)', () => {
      expect(VALIDATOR).toMatch(/if \(fatal !== null\)\s*\{[\s\S]*process\.exit\(1\)/);
    });

    it('ronda 2 (P2 Codex «Require a recognized baseline before mutating»): baseline reconocido ANTES de cualquier mutación', () => {
      // Si readDef() inicial falla (null) o la forma viva no es la laxa ni un
      // estado de corrida parcial conocido (endurecida/abierta), la corrida
      // aborta SIN mutar: el finally nunca restauraría desde null y PRE-0 no
      // reemplazaría una forma futura/desconocida por la laxa.
      expect(VALIDATOR).toMatch(/if \(defBefore === null\)\s*\{[\s\S]*?process\.exit\(1\)/);
      expect(VALIDATOR).toContain('KNOWN_DEVIATED');
      expect(VALIDATOR).toMatch(/forma viva NO RECONOCIDA[\s\S]*?fail-closed/);
    });

    it('ronda 5 (P2 Codex «Preserve the verified baseline after recovery»): la re-lectura tras PRE-0 nunca sobreescribe el baseline con null', () => {
      // Tras un ALTER de recuperación CONFIRMADO, si la re-lectura falla de
      // forma transitoria, el baseline se fija a la forma laxa conocida y la
      // corrida aborta — jamás defBefore = null en el finally.
      expect(VALIDATOR).toMatch(/const reRead = await readDef\(\);\s*\n\s*if \(reRead === null\) \{\s*\n\s*defBefore = LOOSE_DEF;/);
    });
  });
});
