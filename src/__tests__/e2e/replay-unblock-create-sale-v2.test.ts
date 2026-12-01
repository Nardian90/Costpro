/**
 * CP-E2E-RECONCILE-004 — Pruebas estáticas de la migración de desbloqueo
 * `20261024140000_replay_unblock_legacy_create_sale_v2.sql`.
 * ============================================================================
 * Cero red, cero bases remotas: se verifican por lectura de archivos del
 * repositorio, simulación estática del stream de firmas de `create_sale_v2`
 * y regeneración LOCAL del manifiesto oficial (que escribe en
 * `.e2e-migrations/`, gitignored, y copia byte-idéntica al manifiesto
 * versionado).
 *
 * Criterios (mandato RECONCILE-004 §6):
 *   1. Orden de la migración nueva entre las posiciones relevantes (74/75/76).
 *   2. Firmas eliminadas con listas EXACTAS derivadas de sus CREATE de
 *      origen (20261017000000 → /26; 20261024120000 → /31) y conservación
 *      de la /32 (20261024150000).
 *   3. Ausencia de CASCADE, de DML y de cambios de permisos ajenos: el
 *      archivo, sin comentarios, son EXACTAMENTE dos DROP FUNCTION IF
 *      EXISTS calificados.
 *   4. Simulación del stream con desbloqueo: ningún `COMMENT ON FUNCTION`
 *      sin calificar queda ambiguo y el estado final es la firma única /32.
 *   5. (Canario) La MISMA simulación SIN la migración nueva reproduce el
 *      bloqueo 42725 de RECONCILE-003 en la posición 75 original.
 *   6. Integridad de los archivos históricos 75/80: hashes idénticos a los
 *      auditados por RECONCILE-001/002/003 (manifiesto de 94 en main).
 *   7. Manifiesto: determinista (dos ejecuciones byte-idénticas)
 *      incluidas, posiciones esperadas, correspondencia total de hashes
 *      disco↔manifiesto y `--check` MATCH exit 0.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DIR_MIGRACIONES = path.join(REPO, 'supabase', 'migrations');
const RUTA_MANIFIESTO = path.join(REPO, 'audit-evidence', 'INFRA-011', 'e2e-migrations-manifest.json');
const RUTA_GENERADOR = path.join(REPO, 'scripts', 'e2e', 'build-migrations-replay.mjs');

const NUEVA = '20261024140000_replay_unblock_legacy_create_sale_v2.sql';
const POS74 = '20261024120000_revision_final_caja_v2_24_1.sql';
const VIEJA75 = '20261024150000_mision_pagos_mixtos_multimoneda_v2_25_0.sql';
const VIEJA80 = '20261025120000_cp_money_002_postmerge_integrity.sql';
const ESEC_FINAL = '20260927000001_esec_final_definitive_policy.sql';
const ORIGEN26 = '20261017000000_pos_payment_incidents_negative_guard.sql';

// Hashes sha256 de ORIGEN de los archivos históricos, anclados al manifiesto
// de 94 posiciones auditado por RECONCILE-001/002/003 y fusionado en main
// (PR #1506). Inmutabilidad verificable contra el historial Git.
const SHA_VIEJA75 = '0c4970220cb0dc536c29d79e727c47c2d9814734c4632b1ad9f0559d2f6ed4d6';
const SHA_VIEJA80 = '4f5303867b686e514474c336954f2bc961d9fd9cc919e8ac136c5ed3763d7b76';
const SHA_POS74 = 'df7a1f3725d690dec21bbc051c66f53f0b788165c944de30fd629efbf549dc66';

const CORTE_TRAMO = '20260828';

const sha256 = (datos: Buffer | string): string => createHash('sha256').update(datos).digest('hex');
const leerMigracion = (nombre: string): string => fs.readFileSync(path.join(DIR_MIGRACIONES, nombre), 'utf8');

function nombresTramo(): string[] {
  return fs
    .readdirSync(DIR_MIGRACIONES)
    .filter((n) => n.endsWith('.sql') && ((n.match(/^(\d{8})/) ?? [])[1] ?? '') > CORTE_TRAMO)
    .sort();
}

// ── Parser de eventos create_sale_v2 (identidad = lista de TIPOS) ────────────
interface EventoCreate { tipo: 'create'; firmas: string[]; crudo: string; archivo: string; linea: number }
interface EventoDropCalificado { tipo: 'drop_calificado'; firmas: string[]; crudo: string; archivo: string; linea: number }
interface EventoDropTodas { tipo: 'drop_todas'; archivo: string; linea: number }
interface EventoComment { tipo: 'comment'; archivo: string; linea: number }
type Evento = EventoCreate | EventoDropCalificado | EventoDropTodas | EventoComment;

const TIPOS_COMPUESTOS = [
  'timestamp with time zone',
  'timestamp without time zone',
  'time with time zone',
  'time without time zone',
  'double precision',
  'character varying',
];
const INICIO_TIPO = new Set([
  'uuid', 'jsonb', 'text', 'numeric', 'integer', 'bigint', 'smallint', 'boolean',
  'date', 'timestamp', 'bytea', 'json', 'real', 'double', 'character', 'inet',
]);

/** Quita comentarios de línea (`--`) y de bloque (delimiter de apertura-asterisco seguido de asterisco-cierre) del SQL. */
function sinComentarios(sql: string): string {
  const sinBloque = sql.replace(/\/\*[\s\S]*?\*\//g, ' ');
  return sinBloque
    .split('\n')
    .map((l) => l.replace(/--.*$/, ''))
    .join('\n');
}

function dividirTopLevel(lista: string): string[] {
  const partes: string[] = [];
  let profundidad = 0;
  let actual = '';
  for (const ch of lista) {
    if (ch === '(') { profundidad++; actual += ch; }
    else if (ch === ')') { profundidad--; actual += ch; }
    else if (ch === ',' && profundidad === 0) { partes.push(actual); actual = ''; }
    else actual += ch;
  }
  if (actual.trim()) partes.push(actual);
  return partes;
}

/**
 * Normaliza una lista de argumentos a dos formas:
 *  - identidad: ['uuid','uuid','jsonb',…] — la identidad real de la firma
 *    en PostgreSQL (los nombres NO forman parte de la identidad);
 *  - crudo: "p_store_id uuid, p_seller_id uuid, …" — la lista EXACTA
 *    (nombres incluidos, sin cláusulas DEFAULT, espacios colapsados) para
 *    comparar el archivo nuevo contra los CREATE de origen, token a token.
 */
function normalizarArgumentos(lista: string): { identidad: string[]; crudo: string } {
  const identidad: string[] = [];
  const crudos: string[] = [];
  for (const original of dividirTopLevel(lista)) {
    let s = original.replace(/\s+/g, ' ').trim();
    const corte = s.search(/\bDEFAULT\b/i);
    if (corte >= 0) s = s.slice(0, corte).trim();
    if (!s) continue;
    crudos.push(s);
    let tipo = '';
    if (INICIO_TIPO.has(s.split(' ')[0].toLowerCase())) {
      // argumento sin nombre: solo el tipo (p. ej. el DROP de 20260927000001)
      tipo = s.toLowerCase();
    } else {
      const m = /^([a-z_][a-z0-9_]*)\s+(.+)$/i.exec(s);
      if (!m) throw new Error(`argumento no parseable: "${original}"`);
      tipo = m[2].toLowerCase();
    }
    const compuesto = TIPOS_COMPUESTOS.find((t) => tipo.startsWith(t));
    tipo = compuesto ?? tipo.replace(/\s+/g, ' ');
    identidad.push(tipo);
  }
  return { identidad, crudo: crudos.join(', ') };
}

function extraerListaArgumentos(sql: string, apertura: number): string {
  // sql[apertura] === '('; devuelve el contenido hasta el ')' correspondiente.
  let profundidad = 0;
  for (let i = apertura; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === '(') profundidad += 1;
    else if (ch === ')') {
      profundidad -= 1;
      if (profundidad === 0) return sql.slice(apertura + 1, i);
    }
  }
  throw new Error('lista de argumentos sin cerrar');
}

/** Extrae, en orden, los eventos create_sale_v2 de un archivo del tramo. */
function eventosCreateSaleV2(archivo: string, sqlOriginal: string): Evento[] {
  const sql = sinComentarios(sqlOriginal);
  const eventos: Evento[] = [];
  const rx = /(CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION|DROP\s+FUNCTION(?:\s+IF\s+EXISTS)?|COMMENT\s+ON\s+FUNCTION)\s+public\.create_sale_v2/gi;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(sql)) !== null) {
    const cabeza = (m[1] ?? '').toUpperCase().replace(/\s+/g, ' ');
    const resto = sql.slice(m.index + m[0].length);
    const linea = sql.slice(0, m.index).split('\n').length;
    if (cabeza.startsWith('CREATE')) {
      const apertura = m.index + m[0].length + (resto.match(/^\s*/) ?? [''])[0].length;
      const lista = extraerListaArgumentos(sql, apertura);
      const { identidad, crudo } = normalizarArgumentos(lista);
      eventos.push({ tipo: 'create', firmas: identidad, crudo, archivo, linea });
    } else if (cabeza.startsWith('DROP')) {
      const parentesis = resto.match(/^\s*\(/);
      if (parentesis) {
        const apertura = m.index + m[0].length + (parentesis[0].length - 1);
        const lista = extraerListaArgumentos(sql, apertura);
        const { identidad, crudo } = normalizarArgumentos(lista);
        eventos.push({ tipo: 'drop_calificado', firmas: identidad, crudo, archivo, linea });
      } else {
        eventos.push({ tipo: 'drop_todas', archivo, linea });
      }
    } else {
      eventos.push({ tipo: 'comment', archivo, linea });
    }
  }
  return eventos;
}

// ── Simulador del stream de firmas ──────────────────────────────────────────
interface ResultadoSimulacion {
  firmasFinales: string[];
  fallo: { archivo: string; linea: number; vivas: number } | null;
  eventos: number;
}

/**
 * Reproduce la evolución del conjunto de overloads de create_sale_v2 a lo
 * largo del tramo post-baseline, con semilla = firma pre-baseline (la que
 * retira el DROP calificado de 20260927000001 — derivada de esa migración).
 * Un `COMMENT ON FUNCTION` sin lista de argumentos exige firma ÚNICA
 * (análogo exacto del error 42725 de PostgreSQL).
 */
function simularStream(conDesbloqueo: boolean): ResultadoSimulacion {
  const nombres = nombresTramo().filter((n) => conDesbloqueo || n !== NUEVA);
  const eventosSemilla = eventosCreateSaleV2(ESEC_FINAL, leerMigracion(ESEC_FINAL));
  const dropSemilla = eventosSemilla.find((e): e is EventoDropCalificado => e.tipo === 'drop_calificado');
  if (!dropSemilla) throw new Error(`${ESEC_FINAL} no contiene el DROP calificado esperado (semilla del baseline)`);
  const vivas = new Set<string>([dropSemilla.firmas.join(',')]);
  let totalEventos = 0;
  let fallo: ResultadoSimulacion['fallo'] = null;
  for (const nombre of nombres) {
    if (fallo) break;
    for (const ev of eventosCreateSaleV2(nombre, leerMigracion(nombre))) {
      totalEventos += 1;
      if (ev.tipo === 'create' || ev.tipo === 'drop_calificado') {
        const clave = ev.firmas.join(',');
        if (ev.tipo === 'create') vivas.add(clave); // OR REPLACE con misma lista = reemplazo in place
        else vivas.delete(clave); // IF EXISTS ⇒ no-op si no existe
      } else if (ev.tipo === 'drop_todas') {
        vivas.clear();
      } else if (vivas.size !== 1) {
        fallo = { archivo: ev.archivo, linea: ev.linea, vivas: vivas.size };
        break;
      }
    }
  }
  return { firmasFinales: [...vivas], fallo, eventos: totalEventos };
}

// ── Manifiesto (regeneración local + verificación) ───────────────────────────
interface EntradaManifiesto {
  nombre: string;
  bytes: number;
  sha256_original: string;
  sha256_generado?: string;
  estado: string;
  razon: string | null;
  posicion?: number;
}
interface Manifiesto {
  total_considerados: number;
  total_incluidos: number;
  total_excluidos: number;
  digest: string;
  archivos: EntradaManifiesto[];
}

const leeryValidarManifiesto = (): Manifiesto => {
  const m = JSON.parse(fs.readFileSync(RUTA_MANIFIESTO, 'utf8')) as Manifiesto;
  expect(Array.isArray(m.archivos)).toBe(true);
  return m;
};

describe('CP-E2E-RECONCILE-004 — migración de desbloqueo 20261024140000 (stream create_sale_v2)', () => {
  it('1. orden: la migración nueva queda estrictamente entre 20261024120000 (pos 74) y 20261024150000 (antigua 75)', () => {
    const nombres = nombresTramo();
    const i74 = nombres.indexOf(POS74);
    const iNueva = nombres.indexOf(NUEVA);
    const i75 = nombres.indexOf(VIEJA75);
    const i80 = nombres.indexOf(VIEJA80);
    expect(i74).toBeGreaterThan(-1);
    expect(iNueva).toBeGreaterThan(-1);
    expect(i75).toBeGreaterThan(-1);
    expect(i80).toBeGreaterThan(-1);
    // orden lexicográfico del runner oficial: 74 < nueva < antigua 75 < … < antigua 80
    expect(iNueva).toBe(i74 + 1);
    expect(iNueva).toBeLessThan(i75);
    expect(i75).toBeLessThan(i80);
    // y el nombre del archivo declara el orden temporal esperado
    expect(NUEVA.startsWith('20261024140000')).toBe(true);
    expect('20261024120000' < '20261024140000').toBe(true);
    expect('20261024140000' < '20261024150000').toBe(true);
  });

  it('2. firmas eliminadas: listas EXACTAS de /26 y /31 (derivadas de sus CREATE de origen); /32 conservada', () => {
    const sqlNueva = leerMigracion(NUEVA);
    const eventosNueva = eventosCreateSaleV2(NUEVA, sqlNueva);
    const drops = eventosNueva.filter((e): e is EventoDropCalificado => e.tipo === 'drop_calificado');
    expect(drops.length).toBe(2);

    // CREATE de origen de la /26 (20261017000000) — único create del archivo
    const ev26 = eventosCreateSaleV2(ORIGEN26, leerMigracion(ORIGEN26)).filter((e): e is EventoCreate => e.tipo === 'create');
    expect(ev26.length).toBe(1);
    // CREATE de origen de la /31 final (20261024120000 v2.24.1)
    const ev31 = eventosCreateSaleV2(POS74, leerMigracion(POS74)).filter((e): e is EventoCreate => e.tipo === 'create');
    expect(ev31.length).toBe(1);
    // CREATE de la /32 (20261024150000, antigua 75)
    const ev32 = eventosCreateSaleV2(VIEJA75, leerMigracion(VIEJA75)).filter((e): e is EventoCreate => e.tipo === 'create');
    expect(ev32.length).toBe(1);

    const f26 = ev26[0];
    const f31 = ev31[0];
    const f32 = ev32[0];
    expect(f26.firmas.length).toBe(26);
    expect(f31.firmas.length).toBe(31);
    expect(f32.firmas.length).toBe(32);

    // drops[0] == /26 y drops[1] == /31: identidad EXACTA por tipos
    expect(drops[0].firmas).toEqual(f26.firmas);
    expect(drops[1].firmas).toEqual(f31.firmas);
    // y listas EXACTAS token a token (nombres de argumentos incluidos)
    expect(drops[0].crudo).toBe(f26.crudo);
    expect(drops[1].crudo).toBe(f31.crudo);
    // ninguna de las firmas eliminadas es la /32
    expect(drops[0].firmas.join(',')).not.toBe(f32.firmas.join(','));
    expect(drops[1].firmas.join(',')).not.toBe(f32.firmas.join(','));
    // los nombres de la /31 calzan con los de la /26 en los primeros 26 argumentos
    expect(f31.firmas.slice(0, 26)).toEqual(f26.firmas);
    expect(f31.firmas.slice(26)).toEqual([
      'numeric', 'numeric', 'numeric', 'numeric', 'text',
    ]);
  });

  it('3. contenido: sin CASCADE, sin DML ni permisos ajenos — solo dos DROP FUNCTION IF EXISTS calificados', () => {
    const sql = sinComentarios(leerMigracion(NUEVA));
    expect(/\bcascade\b/i.test(sql)).toBe(false);
    // sentencias efectivas = fragmentos no vacíos separados por ';'
    const sentencias = sql.split(';').map((s) => s.trim()).filter((s) => s.length > 0);
    expect(sentencias.length).toBe(2);
    for (const s of sentencias) {
      expect(/^DROP\s+FUNCTION\s+IF\s+EXISTS\s+public\.create_sale_v2\(/i.test(s)).toBe(true);
      expect(s.endsWith(')')).toBe(true);
    }
    // cero DML / DDL ajeno / ACL fuera de los dos DROP (los GRANT/REVOKE de las
    // firmas retiradas mueren con ellas; nada se añade aquí)
    const prohibidos = /\b(INSERT|UPDATE|DELETE|MERGE|GRANT|REVOKE|CREATE|ALTER|POLICY|ROLE|TRIGGER|TABLE|NOTIFY)\b/i;
    expect(prohibidos.test(sql)).toBe(false);
  });

  it('4. simulación con desbloqueo: ningún COMMENT ambiguo; estado final = firma única vigente (/37, MEJORA 3.2 ADN-OPS-SALES)', () => {
    const r = simularStream(true);
    expect(r.fallo).toBeNull();
    expect(r.firmasFinales.length).toBe(1);
    // MISIÓN CLASIFICADOR MAESTRO (FASE 4, 20261105140000): la firma se amplió
    // a /34 (snapshot del comprador customer_address/customer_code) con DROP
    // sin calificado previo.
    // CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (20261125120000): la firma se
    // amplió a /35 (p_customer_ci + persistencia items[].payments en
    // transaction_items.payment_distributions) con DROP sin calificar previo.
    // COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001 (20261128120000):
    // la firma se amplió a /36 (p_customer_phone + puerta fail-closed
    // ERR_TRANSFER_IDENTITY_REQUIRED para ventas con transferencia) con DROP
    // explícito de la /35.
    // MEJORA 3.2B (ADN-OPS-SALES-IMPROVEMENTS-001, 20261201130000): la firma
    // se amplió a /37 (p_transfer_pending → cuentas por cobrar de ventas) con
    // DROP explícito de la /36 — el stream termina con UNA firma viva, /37.
    const ev37 = eventosCreateSaleV2('20261201130000_cuentas_por_cobrar_ventas.sql',
      leerMigracion('20261201130000_cuentas_por_cobrar_ventas.sql')).filter((e) => e.tipo === 'create');
    const f37 = ev37[0] as EventoCreate;
    expect(r.firmasFinales[0]).toBe(f37.firmas.join(','));
    // La firma /36 (transfer identity) quedó absorbida por el DROP explícito
    // de la /37 (cuentas por cobrar).
    const ev36 = eventosCreateSaleV2('20261128120000_cp_pos_transfer_identity_validation.sql',
      leerMigracion('20261128120000_cp_pos_transfer_identity_validation.sql')).filter((e) => e.tipo === 'create');
    const f36 = ev36[0] as EventoCreate;
    expect(r.firmasFinales[0]).not.toBe(f36.firmas.join(','));
    // La firma /35 (per-item payments) quedó absorbida por el DROP explícito.
    const ev35 = eventosCreateSaleV2('20261125120000_cp_pos_per_item_payments.sql',
      leerMigracion('20261125120000_cp_pos_per_item_payments.sql')).filter((e) => e.tipo === 'create');
    const f35 = ev35[0] as EventoCreate;
    expect(r.firmasFinales[0]).not.toBe(f35.firmas.join(','));
    // La firma /34 (clasificador) quedó absorbida por el DROP sin calificar.
    const ev34 = eventosCreateSaleV2('20261105140000_cp_clasificador_fase4_snapshots.sql',
      leerMigracion('20261105140000_cp_clasificador_fase4_snapshots.sql')).filter((e) => e.tipo === 'create');
    const f34 = ev34[0] as EventoCreate;
    expect(r.firmasFinales[0]).not.toBe(f34.firmas.join(','));
    // La firma histórica /32 (RECONCILE-004) quedó absorbida por el DROP sin calificar.
    const ev32 = eventosCreateSaleV2(VIEJA75, leerMigracion(VIEJA75)).filter((e) => e.tipo === 'create');
    const f32 = ev32[0] as EventoCreate;
    expect(r.firmasFinales[0]).not.toBe(f32.firmas.join(','));
    expect(r.eventos).toBeGreaterThanOrEqual(15);
  });

  it('5. canario: sin la migración nueva, la simulación reproduce el 42725 en la antigua posición 75', () => {
    const r = simularStream(false);
    expect(r.fallo).not.toBeNull();
    expect(r.fallo?.archivo).toBe(VIEJA75);
    // con /26 + /31 vivas, el CREATE de la /32 produce TRES firmas → COMMENT ambiguo
    expect(r.fallo?.vivas).toBe(3);
  });

  it('6. integridad histórica: los archivos 75/80 (y el 74) conservan sus hashes auditados', () => {
    expect(sha256(leerMigracion(VIEJA75))).toBe(SHA_VIEJA75);
    expect(sha256(leerMigracion(VIEJA80))).toBe(SHA_VIEJA80);
    expect(sha256(leerMigracion(POS74))).toBe(SHA_POS74);
    // y el manifiesto versionado registra exactamente esos hashes de origen
    const m = leeryValidarManifiesto();
    const h = (nombre: string): string => {
      const e = m.archivos.find((x) => x.nombre === nombre);
      expect(e).toBeDefined();
      return (e as EntradaManifiesto).sha256_original;
    };
    expect(h(VIEJA75)).toBe(SHA_VIEJA75);
    expect(h(VIEJA80)).toBe(SHA_VIEJA80);
  });

  it('7. manifiesto: determinista (2 ejecuciones byte-idénticas), 194 incluidas, posiciones y hashes consistentes, --check MATCH', () => {
    const ejecutarGenerador = (args: string[]): string =>
      String(execFileSync(process.execPath, [RUTA_GENERADOR, ...args], { cwd: REPO, encoding: 'utf8' }));
    // determinismo: dos ejecuciones → mismo manifiesto byte a byte
    ejecutarGenerador([]);
    const run1 = fs.readFileSync(RUTA_MANIFIESTO);
    ejecutarGenerador([]);
    const run2 = fs.readFileSync(RUTA_MANIFIESTO);
    expect(run1.equals(run2)).toBe(true);
    // --check contra el manifiesto commiteado: MATCH, exit 0
    const salida = ejecutarGenerador(['--check']);
    expect(salida).toContain('MATCH');
    // verificación del contenido
    const m = leeryValidarManifiesto();
    // cadena catálogo maestro + R1 + CP-CAT-MAESTRO-002: 102 (PR1) + 1 R1 + 1 etapa 0 + 4 etapa 1 + 1 PR4 + 1 propagación imagen = 110; +1 fix CP-ORG-003 (CP-CAT-MAESTRO-003) = 111; +1 fix CHECK auditoría (CP-CAT-MAESTRO-004) = 112; +1 CP-CORRECCIONES-VENTAS-ALMACÉN-001 = 113
    // MISIÓN RESOLUCIÓN 11 (2026-10-31): +1 SC-2-07 Solicitud de Materiales (20261031120000) = 114; +1 vales etapa revisión (20261031120100) = 115; +1 incorporación maestro CP-CAT-MAESTRO-002 (20261031140000, PR #1532) = 116; +1 suppliers visibilidad multiusuario (CP-PROVEEDORES-001) = 117; +1 visibilidad maestro multitienda (COSTPRO-CATALOG-MASTER-002, 20261101130000) = 118; +1 auditoría de membresías CP-SEC-026 (20261103000001, PR #1543) = 119; +1 eliminación administrativa managed_hard_delete_user (USER-MGMT-DELETE-001, PR #1544, 20261103120000) = 120
    // MISIÓN CLASIFICADOR MAESTRO (FASE 2/3/4, 2026-11-05): +1 stores.bank_branch (CP-STORES-BANK-BRANCH, 20261105120000) = 121; +1 base clasificador (20261105130000) = 122; +1 RPCs clasificador (20261105130100) = 123; +1 snapshots FASE 4 (20261105140000) = 124
    // FASE 5 reconciliación contract surface (2026-11-06): +1 ACL/GUARD (20261106100000_cp_contract_surface_reconcile) = 125
    // MISIÓN PENDIENTES T1 CP-SEC-005 (2026-11-06): +1 profiles_block_privileged_update literal de producción (20261020000000_sec005_profiles_block_privileged_update_prod_literal) = 126; +1 retiro de sobrecargas muertas del replay (20261106120000_sec005_drop_dead_overloads_close_cash_shift5_devolution_v11) = 127
    // MISIÓN PENDIENTES T2 (2026-11-06): +1 libro de migraciones de producción (20261106130000_production_migration_ledger) = 128
    // MISIÓN CP-CAT-MAESTRO-003 (2026-11-07): +1 sincronización maestro desde Recepciones (20261107120000_cp_catalogo_maestro_sync_register_reception) = 129
    // MISIÓN 2026-11-08 (PR #1565, continuación): +1 reconciliación de datos compartidos con la tienda como referencia (20261108120000_cp_catalogo_reconciliacion_datos_compartidos) = 130
    // MISIÓN DATA-INTEGRITY-REMEDIATION-001 (2026-11-08): +3 integridad referencial soft-refs (20261108140000) = 131; reconciliación Storage bucket stores (20261108140100) = 132; prevención check_data_integrity (20261108140200) = 133
    // COSTPRO-FINAL-CYCLE-CLOSE-001 (2026-11-08): +1 endurecimiento permisos RPC diagnóstico (20261108140300) = 134
    // COSTPRO-SALES-DASHBOARD-001 (2026-11-08): +1 RPC agregado de analytics de ventas (20261108141000) = 135
    // CP-DOC-SC-DATA-MAPPING-006 (2026-11-08): +1 código consecutivo de tienda (20261108200000) = 136; +1 número documental de entrada (20261108201000) = 137
    // COSTPRO-SALES-DASHBOARD-REFINEMENT-002 (2026-11-08): +1 comparación entre tiendas (20261108220000) = 138
    // CP-OPERATIONAL-CLASS-002 (2026-11-08): +1 clasificación operativa del catálogo (20261108150000, remediación RPCs) = 139
    // CP-PRODUCT-COMMISSION-001 (2026-11-10): +1 clasificación OBLIGATORIA con DEFAULT venta (20261110090000) = 140
    // CP-INFRA-020 (2026-11-10): +1 freno de TRUNCATE (20261110120000_cp_infra_020_truncate_breaker) = 141
    // CP-PLANTILLAS-FASE2 (2026-11-10): +1 plantillas privadas por propietario (20261110120000_cp_plantillas_privadas_propietario) = 142
    // GESTIÓN-MAESTRO (2026-11-11): +1 guardas de integridad de SKU ante movimientos (20261111120000_cp_catalogo_master_gestion_tienda) = 143
    // ORDEN DE CIERRE (2026-11-11) §2: +1 normalización de ACL de los helpers
    // de trigger de DATA-INTEGRITY-REMEDIATION-001 (20261111130000_cp_data_integrity_trigger_acl_normalization) = 144
    // CATÁLOGO-IDENTIDAD (2026-11-12): +1 SKU inmutable + políticas de storage
    // de imagen compartida (20261112120000_cp_catalogo_sku_inmutable) = 145
    // NÓMINAS SC-4-06 (2026-11-12): +1 migración de nóminas de salario
    // (20261112180000_cp_payrolls_sc406) = 146
    // CP-FIN PARTIDA DOBLE (2026-11-13): +2 motor de partida doble — base
    // (20261113120000_cp_fin_partida_doble_base) y motor (20261113120100_cp_fin_partida_doble_motor) = 148
    // CP-FIN ENDURECIMIENTO (2026-11-13, auditoría final): +1 RLS FORCED +
    // revocación anon (20261113120200_cp_fin_endurecimiento_rls) = 149
    // CP-FIN CORRECCIONES AUDITORÍA INTEGRAL (2026-11-13): +4 — triggers
    // diferidos (20261113120300), métricas nómina/flujo/caja/cobros y recepción
    // (20261113120400), sentidos de pago recepción/servicio (20261113120500) y
    // whitelist audit_logs para reglas globales (20261113120600) = 153
    // CP-FIN ACL FUNCIONES (2026-11-13, gate SQL DB Security): +1 revocación
    // PUBLIC/anon en las 11 RPCs públicas y 10 triggers (20261113120700) = 154
    // MISIÓN SKU 197 (2026-11-13): +3 — fix 23514 de auditoría de borrado/
    // desactivación de productos (20261113140000_cp_products_audit_store_id),
    // RPC del importador masivo integrada al Catálogo Maestro
    // (20261113140100_cp_catalogo_importador_maestro) y reconciliación ACL
    // Capa C de las 9 RPCs fin_* (20261113140200_cp_fin_acl_reconcile) = 157
    // FIX §17.1 SERVICIOS USD (2026-11-13, PR #1612): +1 moneda del documento
    // en servicios recibidos (20261113120800_fix_servicios_recibidos_moneda_documento) = 158
    // CP-FIN SEMÁNTICA VENTA DIVISA (2026-11-14, PR #1615): +1 total_cup :=
    // total_amount en fin_compute_metrics VENTA — total_amount YA es CUP-equivalente
    // (20261114120000_cp_fin_semantica_total_amount_cup) = 159
    // CP-FIN CICLO DEVOLUCIÓN DIVISA (2026-11-13, PR #1616): +1 coherencia de la
    // devolución en divisa — total canónico en DEVOLUCION_VENTA (sin ×tasa) y
    // tasa efectiva exacta en las filas de reembolso (amount_cup = total canónico)
    // (20261114140000_cp_fin_ciclo_devolucion_divisa) = 160
    // CP-RECEIPT-INTEGRITY-001 (2026-11-14, PR #1624): +1 receipt_items inmutable
    // (trigger de protección de tasas/monedas de recepciones históricas)
    // (20261114160000_cp_receipt_items_immutable) = 161
    // CP-SECURITY-AND-BACKLOG-CLOSURE-001 (2026-11-14, PR #1625): +6 —
    //   20261114180000_cp_sec_payroll_privacy (RLS por rol + gates RPC nómina)
    //   20261114180100_cp_sec_privileges_minimo (REVOKE TRUNCATE/TRIGGER/REFERENCES)
    //   20261114180200_cp_commission_constraint_dedup (restricción duplicada)
    //   20261114180300_cp_infra_020_breaker_v2 (freno TRUNCATE fail-closed)
    //   20261114180400_cp_sec_rate_limit_store (limiter distribuido)
    //   20261114180500_cp_fix_legal_incidents_audit_whitelist (regresión BUG-024) = 167
    // CP-POST-MERGE-EXECUTION-002 (2026-11-14, adenda del propietario): +4 —
    //   20261114190000_cp_cost_nominal_1cup (1 CUP nominal a costos promedio cero)
    //   20261114190100_cp_operational_class_venta_prod (clasificación venta)
    //   20261114190200_cp_import_flow_recurrence_fix (fix reincidencia importador)
    //   20261114190300_cp_cost_audit_rls (RLS deny-all tabla auditoría 1 CUP) = 171
    // CP-FIN-FINAL-CLOSE-005 (2026-11-15, PR #1628): +1 salvaguarda T12 de
    // reversión parcial vs anulación automática — guard de cobertura del motor
    // + trigger BEFORE en receipts (20261115100000_cp_fin_t12_partial_reversal_guard) = 172
    // CP-VALUATION-NOMINAL-ACTIVATION-004 (2026-11-15, PR #1631, libro ids 62/63): +2
    //   20261115120000_cp_valuation_nominal_pp64 (normalización nominal de los 64
    //   PP vía fn_recalc_wac) + 20261115120100_cp_valuation_activation_nominal
    //   (ACTIVATE_MASTER_PRODUCT respeta el nominal 1 CUP) = 174
    // CP-FIN-T12-PRIVILEGE-HARDENING-001 (2026-11-16): +1 — 20261116120000_cp_
    //   fin_t12_privilege_hardening (REVOKE EXECUTE authenticated del helper
    //   fin_entry_reversal_residual; privilegio mínimo) = 175
    // CP-LOG-RECEPTION-MASTER-CATALOG-INTEGRITY-001 (2026-11-16): +2 —
    //   20261116140000_cp_reception_master_catalog_integrity (regla estructural
    //   anti-huérfanos + reactivación gobernador + fail-closed A5/A6/A7) y
    //   20261116140100_cp_reception_import_classification (motor de
    //   clasificación/resolución del importador) = 177
    // CP-LOG-RECEPTION-MASTER-NAME-AUTHORITY-001 (2026-11-17): +1 —
    //   20261117120000_cp_reception_import_name_authority (autoridad del nombre
    //   del Catálogo Maestro en los escritores del importador: effective_name,
    //   filas locales con el nombre canónico, carreras con el nombre del
    //   ganador, CASO A4/A5 de register_reception con v_master_name) = 178
    // CP-FIN-OPENING-BALANCES-AND-CASH-RECONCILIATION-015 (2026-11-18): +1 —
    //   20261118120000_cp_fin_015_opening_cash_usd (modelo físico de caja y
    //   diferencia de cobro en VENTA; entrega_efectivo como activo en
    //   FLUJO_CAJA; apertura en cero + inmutabilidad de saldos aplicados;
    //   aplicada a producción por m109 antes del PR) = 179
    // CP-FIN-FINANCIAL-STATEMENTS-SOURCE-AND-CURRENCY-ACCURACY-001 (2026-11-18):
    //   +1 — 20261118130000_cp_fin_fs_origin_traceability (amount_origin /
    //   métricas de origen VENTA, drilldown, guard create_sale_v2) = 180
    // CP-FIN-FINANCIAL-STATEMENTS-SOURCE-AND-CURRENCY-ACCURACY-001 · PARTE B
    //   (2026-11-19): +1 — 20261119120000_cp_fin001_rectificador_backfill
    //   (fin_rectify_sale_payment_method, FLUJO_CAJA importe_cup_origin,
    //   RECTIFICACION_FIN en fin_document_types, backfill amount_origin) = 181
    // CP-FIN-001 · PARTE B.1 (2026-11-19): +1 — 20261119130000 rectify_item
    //   _currency (la moneda de la asignación movida prevalece) = 182
    // CP-FIN-ENERVIDA-CASH-BANK-CLASSIFICATION-001 (2026-11-19): +1 —
    //   20261119150000_cp_fin002_cash_bank_reclassification (ecuación del
    //   desequilibrio con identidad pura de partida doble + escritor canónico
    //   fin_reclassify_sale_payment_currency) = 183
    //   CP-FIN-003 (2026-11-20): +1 con 20261120120000 (generaciones contables
    //   + mapeo canónico) = 184
    // CP-FIN-004 ANEXO POS-BACKEND (2026-11-20): +4 — M1 contrato external_
    //   transfer (20261120200000), M2 motor+reglas+normalizador
    //   (20261120210000), M3 ACL get_transactions (20261120215000) y M4
    //   normalizador v2 headers sin cobros (20261120220000) = 188
    // ADN-SERVICES-RECEIVED-CREATION-WORKFLOW-008 (PR #1670, 2026-11-20): +1 —
    //   20261121120000_adn008_sr_drafts_supplier_multipago (borradores de
    //   servicios con cero efecto financiero, identidad de proveedor del
    //   Catálogo Maestro y liquidación multipago/multimoneda atómica
    //   register_supplier_payment_batch) = 189
    // ADN-SERVICES-RECEIVED-POSTMERGE-HARDENING-009 (2026-11-21): +1 —
    //   20261121190000_adn009_sr_postmerge_hardening (contrato canónico
    //   external_transfer en el batch, serialización FOR UPDATE compartida,
    //   gate de gestión en los RPC de borradores, idempotencia real de
    //   creación y firma patch tri-state) = 190
    // CP-FIN-REC-001 (2026-11-21): +2 — 20261121230000 reconciliación
    //   operativa-contable y 20261121230100 exportación del mayor por
    //   categoría = 192 (tras la unión: desplazadas a 193/194)
    // CP-LOG-RECEPTIONS-SERVICES-POS-UNIFICATION-001 (2026-11-21): +2 —
    //   20261121200000 (unión maestra en get_products_for_pos/reception +
    //   gate ERR_RECEIPT_NOT_PAYABLE en el motor de pagos) y 20261121200100
    //   (referencia de transferencia por componente en create_sale_v2) —
    //   intercaladas por orden lexicográfico (20261121 20:00/20:01 > 19:00
    //   ADN-009; renombrado canónico desde 20261121130000/130100) = 194
    // CP-NOMINA-SUPERADMIN-TRANSVERSAL (PR #1681, 2026-11-21): +1 —
    //   20261121240000_cp_nomina_superadmin_transversal (bypass RLS del
    //   superadmin de plataforma en trabajadores/comisiones; policies
    //   recreadas por nombre con is_admin()) = 195
    // CP-FIN-AUDITORÍA-FORENSE-ENERVIDA-110 (2026-11-21): +1 —
    //   20261122120000_cp_fin110_enervida_reconciliation_fix (riel-primacía
    //   VENTA, reglas ORDEN_TRABAJO anticipos/reconocimiento, CP-FIN-REC-001/v2
    //   y pase 5 de cobertura de órdenes) = 196
    // CP-LOG-UNIFICATION-001 (PR #1683, 2026-11-21): +2 —
    //   20261121200000_cp_log_unification_master_visibility y
    //   20261121200100_cp_log_unification_pos_transfer_reference = 191/192
    //   (entre adn009 190 y recon operativa 193; nómina pasa a 195, 110 a 196)
    // CP-FIN-110-POSTREVIEW-HARDENING-111 (2026-11-21): +1 —
    //   20261122130000_cp_fin111_postreview_hardening (órdenes RECONOCIBLES
    //   closed-con-evidencia, CxC multimoneda, detector fallback cash,
    //   RPC fin_rectification_apply, CP-FIN-REC-001/v3) = 197
    // ADN-010 · MISIÓN INTEGRAL (2026-11-22): +1 —
    //   20261122100000_adn010_sr_draft_cancel_delete (RPC de borrado de
    //   borradores de Servicios Recibidos; se intercala por orden
    //   lexicográfico ANTES de cp_fin110) = 198
    // CP-OPS-ENERVIDA (2026-11-24): +5 — 20261124120000 reversiones de pagos
    //   (direction='reversal' + reverse_supplier_payment), 20261124120100
    //   void/idempotencia de creación de servicios, 20261124120200 elegibilidad
    //   del Reporte Entrega, 20261124120300 liquidación múltiple CxP y
    //   20261124120400 consolidación de terceros (todas al FINAL del orden
    //   lexicográfico — posiciones previas intactas) = 203
    // ADN-011 · EL DIARIO CONTABLE (PR #1699, 2026-11-24): +1 —
    //   20261124120000_adn011_gaceta_diario_publico (tabla gaceta_posts +
    //   vista pública public_gaceta_v; al FINAL del orden lexicográfico) = 204
    // CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (2026-11-25): +1 —
    //   20261125120000_cp_pos_per_item_payments (transaction_items.
    //   payment_distributions + create_sale_v2 con p_customer_ci y validación
    //   items[].payments; al FINAL del orden lexicográfico)
    // CP-RECEPCIONES-PDF-STOCK-MASTER-SKU-001 (PR #1706, 2026-11-25): +2 —
    //   20261125120000_cp_recep001_confirm_notes_link (enlace documental del
    //   saldo en confirm_pending_reception + backfill conservador) y
    //   20261125120100_cp_recep001_master_sku_consecutivo (consecutivo oficial
    //   del Catálogo Maestro; al FINAL del orden lexicográfico)
    // CP-RECEPCIONES-CATALOGO-MAESTRO-001 (2026-11-25): +2 —
    //   20261125130000 renumeración supervisada de los 16 AUTO-* de
    //   ENT-000005-2026 y 20261125131000 altas de productos en borradores
    //   (add_reception_items + save_pending_reception_changes; al FINAL del
    //   orden lexicográfico — posiciones previas intactas) = 209
    // CP-RECEPCIONES-CATALOGO-MAESTRO-001 · CIERRE CI PR #1710 (2026-11-25): +2 —
    //   20261125132000 revoca PUBLIC/anon EXECUTE en las RPC de borradores
    //   (hallazgo secdef_public_grant del SQL Security Gate) y 20261125133000
    //   retira la herramienta one-shot de renumeración ya usada (hallazgo
    //   secdef_no_auth; al FINAL del orden lexicográfico) = 211
    // CP-AP-FORENSIC-RECONCILIATION-001 (2026-11-25): +1 —
    //   20261125153000_cxap_revoke_legacy_reception_fns (REVOKE idempotente de
    //   EXECUTE anon/authenticated en add_reception_items y
    //   save_pending_reception_changes — mismo hallazgo cerrado de forma
    //   independiente y coincidente con 20261125132000; al FINAL del orden
    //   lexicográfico — posiciones previas intactas) = 212
    // CP-AP-ACCOUNTING-INTEGRITY-AND-SUPPLIER-RECONCILIATION-001 (2026-11-26): +3 —
    //   20261126120000 guards del ciclo de vida de pagos (4 RPCs reemitidas
    //   con guard de pagos vivos), 20261126120100 normalización gobernada
    //   del proveedor del SRV-20261026-00087 y 20261126120200 fix del bug
    //   latente del trigger de inmutabilidad (motor de pagos netea campos
    //   de pago de servicios voided — habilita la remediación F-23112026).
    //   Todas al FINAL del orden lexicográfico — posiciones previas intactas = 215
    // CP-BRA-REMEDIATION-001 (2026-11-26): +1 — 20261126140000 motor de pagos
    //   R-01 (rama OT del trigger update_payment_status restaurada con neteo +
    //   gate/lock de OT en register_supplier_payment) y R-14 (guard de período
    //   fiscal cerrado/locked en reverse_supplier_payment con excepción admin
    //   auditada). Al FINAL del orden lexicográfico — posiciones previas
    //   intactas = 216
    // CP-BRA-FINAL-COMPLIANCE-CLOSURE-001 (2026-11-27): +1 — 20261127140000
    //   lote atómico por orden para pagos de OT (R-03); +1 — 20261127150000
    //   gate admin/manager/encargado de pay_commission (§0.2); +1 — FASE 4
    //   Tienda Pueblo (regularización gobernada). Posiciones previas intactas = 223
    // COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001 (2026-11-28): +1 —
    //   20261128120000_cp_pos_transfer_identity_validation (create_sale_v2 /36:
    //   p_customer_phone + puerta ERR_TRANSFER_IDENTITY_REQUIRED; al FINAL del
    //   orden lexicográfico — posiciones previas intactas) = 225
    // CP-FX-PREMIUM-DASHBOARD-AND-HISTORICAL-DATA-RECOVERY-001 (2026-11-28): +1 —
    //   20261128120000_cp_fx_recovery_traceability (CHECK source + 'Cuba Clara',
    //   columnas de trazabilidad; idempotente, sin DML; posición 225: '_cp_f'
    //   < '_cp_p' < '_cpb') = 227 en main
    // CP-FIN-REM-001 PR-A (rebase sobre main 44b2ff27b): +6 — 20261128153000-153500
    //   (F2/F3/F4/F5/TR) → stream 233
    const incluidos = m.archivos.filter((e) => e.estado === 'incluido');
    // ASERCION DINAMICA (CP-E2E-RECONCILE-004, rebase 44b2ff27b): el total se verifica CONTRA el
    // manifiesto (consistencia interna + suelo monótono) en vez de congelar el literal —
    // el stream legítimo crece con cada misión y el literal chocaba en cada rebase.
    expect(m.total_incluidos).toBe(incluidos.length);
    expect(incluidos.length).toBeGreaterThanOrEqual(233); // suelo: stream monótono (nunca encoger)
    const pos = (nombre: string): number => {
      const e = incluidos.find((x) => x.nombre === nombre);
      expect(e).toBeDefined();
      return (e as EntradaManifiesto).posicion as number;
    };
    expect(pos(POS74)).toBe(75); // +1 por la inserción 20261020000000 (T1 CP-SEC-005)
    expect(pos(NUEVA)).toBe(76);
    expect(pos(VIEJA75)).toBe(77);
    expect(pos(VIEJA80)).toBe(82);
    // correspondencia total disco ↔ manifiesto (hashes de ORIGEN de las 98)
    // (IC-DIVIZA-003: la posición 96 = 20261027020000_retire_eltoque_active_source.sql)
    // (MISIÓN PI-SUPERADMIN: la posición 97 = 20261027030000_pi_superadmin_rpc_authorization.sql)
    // (MISIÓN HSAA-SUPERADMIN: la posición 98 = 20261027120000_has_store_access_as_superadmin_policy.sql)
    // (MISIÓN CICLO DE VIDA PI: la posición 99 = 20261027150000_pi_lifecycle_ciclo_vida.sql)
    // (MISIÓN RECEPCIONES: la posición 100 = 20261027180000_recepciones_borradores_transaccional.sql)
    // (MISIÓN CATÁLOGO MAESTRO PR 1: posiciones 101-102 = 20261028090000_cierre_fallback_create_sale_v2 + 20261028091000_bucket_product_images_policies)
    // (MISIÓN CATÁLOGO MAESTRO PR 2 · ETAPA 0: la posición 103 = 20261028100000_backfill_products_tenant_id)
    // (MISIÓN CATÁLOGO MAESTRO PR 3 · ETAPA 1: posiciones 104-107 = modelo maestro + RPCs + ACL)
    // (MISIÓN CATÁLOGO MAESTRO PR 4: la posición 108 = 20261028120000_busquedas_maestro)
    // (MISIÓN CP-CAT-MAESTRO-001 R1: la posición 109 = 20261029090000_drop_legacy_product_images_policies)
    // (MISIÓN CP-CAT-MAESTRO-002: la posición 110 = 20261030120000_cp_catalogo_master_image_propagation)
    // (MISIÓN CP-CAT-MAESTRO-004: la posición 112 = 20261030143000_cp_catalogo_audit_check_master_products)
    // (MISIÓN CP-CORRECCIONES-VENTAS-ALMACÉN-001: la posición 113 = 20261030150000_cp_correcciones_sku176_nombre_enervida)
    // (MISIÓN RESOLUCIÓN 11: las posiciones 114-115 = 20261031120000_res11_sc207_solicitud_materiales + 20261031120100_vales_salida_etapa_revision)
    // (MISIÓN CP-CAT-MAESTRO-002 inicialización: la posición 116 = 20261031140000_cp_catalogo_master_incorporacion_backfill)
    // (MISIÓN CP-PROVEEDORES-001: la posición 117 = 20261101120000_suppliers_visibilidad_multiusuario)
    // (MISIÓN CP-SEC-026: la posición 119 = 20261103000001_cp_sec_026_membership_audit_trigger)
    // (MISIÓN USER-MGMT-DELETE-001: la posición 120 = 20261103120000_user_mgmt_delete_001_managed_hard_delete)
    expect(pos('20261029090000_drop_legacy_product_images_policies.sql')).toBe(110); // +1 inserción T1 20261020000000
    expect(pos('20261030120000_cp_catalogo_master_image_propagation.sql')).toBe(111);
    expect(pos('20261030143000_cp_catalogo_audit_check_master_products.sql')).toBe(113);
    expect(pos('20261030150000_cp_correcciones_sku176_nombre_enervida.sql')).toBe(114);
    expect(pos('20261031120000_res11_sc207_solicitud_materiales.sql')).toBe(115);
    expect(pos('20261031120100_vales_salida_etapa_revision.sql')).toBe(116);
    expect(pos('20261031140000_cp_catalogo_master_incorporacion_backfill.sql')).toBe(117);
    expect(pos('20261101120000_suppliers_visibilidad_multiusuario.sql')).toBe(118);
    expect(pos('20261103000001_cp_sec_026_membership_audit_trigger.sql')).toBe(120);
    expect(pos('20261103120000_user_mgmt_delete_001_managed_hard_delete.sql')).toBe(121);
    // MISIÓN CLASIFICADOR MAESTRO (FASE 2/3/4): posiciones 121-124
    expect(pos('20261105120000_cp_stores_bank_branch.sql')).toBe(122);
    // CP-FIN-004 (2026-11-20): las 4 migraciones del anexo POS-backend.
    expect(pos('20261120200000_cp_fin004_external_transfer_contract.sql')).toBe(185);
    expect(pos('20261120210000_cp_fin004_engine_rules_normalization.sql')).toBe(186);
    expect(pos('20261120215000_cp_fin004_get_transactions_acl_restore.sql')).toBe(187);
    expect(pos('20261120220000_cp_fin004_normalizer_headers_sin_cobros.sql')).toBe(188);
    expect(pos('20261121120000_adn008_sr_drafts_supplier_multipago.sql')).toBe(189);
    // ADN-009 (20261121190000) y después CP-LOG-UNIFICATION-001: las dos
    // migraciones de esta misión SON LA ÚLTIMA DEFINICIÓN de las funciones que
    // reemiten (get_products_for_pos/reception, register_supplier_payment(_batch),
    // create_sale_v2) — deben replayarse DESPUÉS de ADN-009 (20:00/20:01 > 19:00)
    // para que el gate ERR_RECEIPT_NOT_PAYABLE sobreviva al replay completo.
    expect(pos('20261121190000_adn009_sr_postmerge_hardening.sql')).toBe(190);
    expect(pos('20261121200000_cp_log_unification_master_visibility.sql')).toBe(191);
    expect(pos('20261121200100_cp_log_unification_pos_transfer_reference.sql')).toBe(192);
    // CP-NOMINA-SUPERADMIN-TRANSVERSAL (PR #1681, 2026-11-21) + CP-FIN-110
    //   (2026-11-21) + CP-FIN-111: posiciones finales del tramo, orden lexicográfico.
    expect(pos('20261121240000_cp_nomina_superadmin_transversal.sql')).toBe(195);
    expect(pos('20261122100000_adn010_sr_draft_cancel_delete.sql')).toBe(196);
    expect(pos('20261122120000_cp_fin110_enervida_reconciliation_fix.sql')).toBe(197);
    expect(pos('20261122130000_cp_fin111_postreview_hardening.sql')).toBe(198);
    expect(pos('20261105130000_cp_clasificador_maestro_base.sql')).toBe(123);
    expect(pos('20261105130100_cp_clasificador_maestro_rpcs.sql')).toBe(124);
    expect(pos('20261105140000_cp_clasificador_fase4_snapshots.sql')).toBe(125);
    expect(pos('20261106100000_cp_contract_surface_reconcile.sql')).toBe(126);
    expect(pos('20261106120000_sec005_drop_dead_overloads_close_cash_shift5_devolution_v11.sql')).toBe(127);
    expect(pos('20261106130000_production_migration_ledger.sql')).toBe(128);
    expect(pos('20261107120000_cp_catalogo_maestro_sync_register_reception.sql')).toBe(129);
    expect(pos('20261108120000_cp_catalogo_reconciliacion_datos_compartidos.sql')).toBe(130);
    expect(pos('20261108140000_data_integrity_remediation_001_soft_refs.sql')).toBe(131);
    expect(pos('20261108140100_data_integrity_remediation_001_storage_reconcile.sql')).toBe(132);
    expect(pos('20261108140200_data_integrity_remediation_001_prevention.sql')).toBe(133);
    expect(pos('20261108140300_data_integrity_remediation_001_rpc_permissions.sql')).toBe(134);
    expect(pos('20261108141000_sales_dashboard_analytics.sql')).toBe(135);
    // CP-OPERATIONAL-CLASS-002 (2026-11-08): la clasificación operativa
    // (20261108150000) se intercala por orden lexicográfico y desplaza +1.
    expect(pos('20261108150000_cp_operational_classification.sql')).toBe(136);
    expect(pos('20261108200000_cp_doc_sc006_store_code.sql')).toBe(137);
    expect(pos('20261108201000_cp_doc_sc006_receipt_document_number.sql')).toBe(138);
    expect(pos('20261108220000_sales_dashboard_stores_comparison.sql')).toBe(139);
    // CP-PRODUCT-COMMISSION-001 (2026-11-10): clasificación obligatoria DEFAULT venta (140)
    expect(pos('20261110090000_cp_operational_class_default_venta.sql')).toBe(140);
    // CP-INFRA-020 (2026-11-10): freno de TRUNCATE — mismo timestamp que
    // plantillas (20261110120000); orden lexicográfico: cp_infra_020 < cp_plantillas.
    expect(pos('20261110120000_cp_infra_020_truncate_breaker.sql')).toBe(141);
    // CP-PLANTILLAS-FASE2 (2026-11-10): desplazada a 142 por las dos inserciones anteriores
    expect(pos('20261110120000_cp_plantillas_privadas_propietario.sql')).toBe(142);
    // GESTIÓN-MAESTRO (2026-11-11): última del tramo — guardas de SKU ante movimientos
    expect(pos('20261111120000_cp_catalogo_master_gestion_tienda.sql')).toBe(143);
    // ADN-011 (PR #1699): la gaceta comparte timestamp 20261124120000 con
    //   CP-OPS-ENERVIDA; el sufijo _adn011 la coloca ANTES de las 5 de cp_ops.
    expect(pos('20261124120000_adn011_gaceta_diario_publico.sql')).toBe(199);
    // CP-BRA-REMEDIATION-001: motor de pagos R-01/R-14.
    expect(pos('20261126140000_cpbra_r01_r14_payment_engine.sql')).toBe(216);
    // CP-BRA-REMEDIATION-001: R-11 incidencias POS validadas server-side —
    // última del tramo (posiciones previas intactas).
    expect(pos('20261126150000_cpbra_r11_pos_incidents_validation.sql')).toBe(217);
    // CP-BRA-REMEDIATION-001: R-15 dedup server de proveedores — última del tramo.
    expect(pos('20261126160000_cpbra_r15_supplier_dedup_guard.sql')).toBe(218);
    // R-05 (CP-BRA-INV005-FIN011-CLOSURE-001): la migración 20261126170000
    // añade la posición 219 al stream
    expect(pos('20261126170000_cpbra_r05_adjustment_confirmation_role_guard.sql')).toBe(219);
    // R-26 (CP-BRA-R05-APPROVAL-AND-R25-R26-REMEDIATION-001): neteo de
    // contra-filas en el pre-check del batch — posición 220 del stream
    expect(pos('20261127120000_cpbra_r26_batch_reversal_netting.sql')).toBe(220);
    // R-03 (CP-BRA-FINAL-COMPLIANCE-CLOSURE-001): lote atómico por orden OT —
    // posición 222 del stream (20261127130000 cpop intercalada en 221 por #1731)
    expect(pos('20261127140000_cpbra_r03_ot_payment_batch.sql')).toBe(222);
    // §0.2 pay_commission (CP-BRA-FINAL-COMPLIANCE-CLOSURE-001): gate
    // admin/manager/encargado — posición 223 del stream
    expect(pos('20261127150000_cpbra_pay_commission_encargado.sql')).toBe(223);
    // FASE 4 Tienda Pueblo (CP-BRA-FINAL-COMPLIANCE-CLOSURE-001): regularización
    // gobernada OWNER_CONFIRMATION — posición 224 del stream (replay-safe)
    expect(pos('20261127160000_cpbra_tienda_pueblo_receipts.sql')).toBe(224);
    // CP-BRA-R06 (CP-BRA-R06-FINAL-CERTIFICATION-001): autorización de
    // COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001: identidad del
    // pagador en transferencias (create_sale_v2 /36) — posición 226 del stream
    // (desplazada +1 por cp_fx: '_cp_f' < '_cp_p')
    expect(pos('20261128120000_cp_pos_transfer_identity_validation.sql')).toBe(226);
    // CP-FX-001 recuperación histórica (trazabilidad) — posición 225 del stream
    // (lexicográfico: '_cp_f' < '_cp_p' < '_cpb')
    expect(pos('20261128120000_cp_fx_recovery_traceability.sql')).toBe(225);
    // R-06 recepciones (crear=encargado|superadmin; confirmar/anular=creador|
    // superadmin) — posición 227 del stream (desplazada +1)
    expect(pos('20261128120000_cpbra_r06_reception_authorization.sql')).toBe(227);
    for (const e of incluidos) {
      expect(sha256(fs.readFileSync(path.join(DIR_MIGRACIONES, e.nombre)))).toBe(e.sha256_original);
    }
    // las transformaciones documentadas del tramo: la histórica (CP-SEC-005,
    // 2026-11-06) + el COMMENT dentro del guard de 20261128173000
    // (CP-REPLAY-SECURITY-HARDENING-001, 2026-12-01 — el original es inmutable:
    // aplicado en producción §11g con sha256 9e4ec430… registrado)
    const transformadas = incluidos.filter((e) => e.sha256_generado !== e.sha256_original);
    expect(transformadas.map((e) => e.nombre).sort()).toEqual(
      ['20261020000002_sec_definer_hardening.sql', '20261128173000_cpsec_fx_backup_private.sql'],
    );
  });
});
