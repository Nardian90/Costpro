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

    it('failpoints del flujo PRE-0 (P2 post-fusión #1901): HTTP no exitoso del ALTER y re-lectura transitoria nula', () => {
      // pre0-alter-non2xx: simula el HTTP no exitoso SIN emitir el ALTER real
      // (la BD queda intacta para verificar la preservación del baseline).
      // pre0-reread-null: simula la lectura transitoria nula tras un ALTER
      // real confirmado (la BD queda en la forma LAXA).
      expect(VALIDATOR).toContain("FAILPOINT === 'pre0-alter-non2xx'");
      expect(VALIDATOR).toContain("FAILPOINT === 'pre0-reread-null'");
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
      expect(VALIDATOR).toMatch(/const reRead = FAILPOINT === 'pre0-reread-null' \? null : await readDef\(\);/);
      expect(VALIDATOR).toMatch(/if \(reRead === null\) \{[^}]*?defBefore = LOOSE_DEF;/);
    });

    it('ronda 6 / post-fusión (P2 Codex «Require PRE-0 success before adopting the loose baseline»): LOOSE_DEF SOLO se adopta tras PRE-0 confirmado', () => {
      // El defecto: si el ALTER de PRE-0 devolvía HTTP no exitoso, el fallo se
      // registraba con check() y la corrida CONTINUABA; una re-lectura
      // transitoria nula convertía el estado desconocido en autorización para
      // adoptar LOOSE_DEF como baseline y la limpieza reemplazaba la forma
      // original reconocida (TIGHT/OPEN) aunque la recuperación nunca fue
      // confirmada. Cierre exigido: abort preservando el baseline verificado.
      const pre0Start = VALIDATOR.indexOf('if (defBefore !== null && defBefore !== LOOSE_DEF) {');
      expect(pre0Start).toBeGreaterThan(-1);
      const pre0Block = VALIDATOR.slice(pre0Start, pre0Start + 6000);
      // 1. La confirmación del ALTER se exige ANTES de cualquier adopción:
      //    `if (!restored) { … throw … }` con defBefore intacto.
      const notRestoredIdx = pre0Block.indexOf('if (!restored) {');
      const abortThrowIdx = pre0Block.indexOf('PRE-0 falló (HTTP');
      expect(notRestoredIdx).toBeGreaterThan(-1);
      expect(abortThrowIdx).toBeGreaterThan(notRestoredIdx);
      const upToAbort = pre0Block.slice(0, abortThrowIdx);
      // 2. Entre el inicio del bloque PRE-0 y el aborto NO hay adopción de
      //    LOOSE_DEF ni reasignación de defBefore (el baseline queda intacto).
      expect(upToAbort).not.toMatch(/defBefore\s*=/);
      // 3. La adopción de LOOSE_DEF como baseline SOLO existe en la rama de
      //    re-lectura nula, QUE ESTÁ DESPUÉS del aborto por HTTP no exitoso —
      //    es decir, inalcanzable sin un ALTER confirmado.
      const firstLooseAdoptIdx = pre0Block.indexOf('defBefore = LOOSE_DEF;');
      expect(firstLooseAdoptIdx).toBeGreaterThan(abortThrowIdx);
      // 4. La re-lectura nula declara explícitamente que el ALTER fue
      //    CONFIRMADO (baseline fijado por confirmación DDL, no por observación).
      expect(pre0Block).toMatch(/re-lectura tras PRE-0 CONFIRMADO = null/);
      // 5. Una forma inesperada tras ALTER confirmado NO adopta nada: aborta
      //    preservando el baseline verificado (análisis manual).
      expect(pre0Block).toMatch(/forma INESPERADA[\s\S]*?requiere análisis manual/);
    });

    it('ronda 6 / post-fusión: la limpieza JAMÁS reporta OK con una lectura no verificada (null)', () => {
      // En el finally, un readDef() = null NO es «constraint ya en su estado
      // inicial»: el estado queda SIN VERIFICAR y se declara explícitamente
      // (un estado desconocido no es una autorización, ni verde falso).
      const finallyIdx = VALIDATOR.indexOf('finally {');
      const tail = VALIDATOR.slice(finallyIdx);
      expect(tail).toContain("} else if (nowDef === null) {");
      expect(tail).toContain('CLEANUP-1 UNVERIFIED');
      // el UNVERIFIED exige revisión manual explícita
      expect(tail).toMatch(/CLEANUP-1 UNVERIFIED[\s\S]*?REVISAR MANUALMENTE/);
    });

    it('P1 Codex 2026-12-24 18:39Z («Add the required production guard before writing»): TODO escritor de Supabase pasa por assert-not-production', () => {
      // AGENTS.md §55-60: todo script que escriba contra Supabase pasa por el
      // guard del repo (CP-INFRA-019) — un script nuevo que escribe sin guard
      // es bug de revisión (bloqueante). El validador y la utilidad adversarial
      // de PRE-0 emiten DDL vía Management API: ambos deben invocar
      // assertNotProduction({ mode: 'write', projectRef: REF }) ANTES de
      // cualquier escritura, conservando además assertIsolatedDb (doble barrera).
      const DEVIATE = readFileSync(
        resolve(process.cwd(), 'scripts/r20/deviate-constraint-for-pre0-tests.mjs'),
        'utf8'
      );
      for (const [name, src] of [['validate-r20.mjs', VALIDATOR], ['deviate-constraint-for-pre0-tests.mjs', DEVIATE]] as const) {
        // etiqueta de contexto legible si la aserción falla
        expect(src, `guard ausente en ${name}`).toContain("from '../lib/assert-not-production.mjs'");
        expect(src, `guard sin modo write/projectRef en ${name}`).toMatch(/assertNotProduction\(\{\s*mode:\s*'write',\s*projectRef:\s*REF/);
        // el guard precede a cualquier llamada de escritura (q/ALTER) — se
        // invoca antes de la primera sentencia ALTER emisora
        const guardIdx = src.indexOf('assertNotProduction({');
        const firstAlter = src.search(/ALTER TABLE public\.audit_logs/);
        expect(guardIdx, `guard no invocado en ${name}`).toBeGreaterThan(-1);
        expect(firstAlter, `ALTER antes del guard en ${name}`).toBeGreaterThan(guardIdx);
        // la barrera de aislamiento (centinela) se CONSERVA además del guard
        expect(src, `centinela ausente en ${name}`).toMatch(/assertIsolatedDb/);
      }
    });
  });
});
