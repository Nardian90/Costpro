/**
 * MISIÓN CP-FIN-SUBMAYOR-001 — Contrato estático de la migración del
 * Submayor Contable por Movimientos (20261130120000 + rollback).
 *
 * Verifica los elementos críticos del contrato (FASES 2-9 de la misión):
 *
 *   1. TRES funciones nuevas de SOLO LECTURA (STABLE + SECURITY DEFINER):
 *      fin_get_subledger (submayor paginado), fin_get_entry_detail (detalle
 *      de asiento con comprobación de partida doble) y
 *      fin_get_entries_for_document (asientos por documento operativo).
 *   2. NO crea un segundo motor: sin tablas nuevas, sin INSERT/UPDATE/DELETE
 *      sobre fin_* — solo SELECT de consulta (el histórico queda INTACTO).
 *   3. Consistencia con los Estados Financieros (FIN-015): las tres leen la
 *      GENERACIÓN ACTIVA (fin_active_generation), igual que balance/
 *      rendimiento/dashboard.
 *   4. Gate de gestión F2: is_admin_check O can_manage_store_as + v_caller
 *      NULL → ERR_UNAUTHORIZED (fail-closed), identidad service_role →
 *      p_user_id / authenticated → auth.uid().
 *   5. Partida doble visible: columnas Debe/Haber separadas por sentido,
 *      comprobación con tolerancia 0,01 y estado equilibrado explícito.
 *   6. Contrapartidas reales del mismo asiento (string_agg de las OTRAS
 *      categorías sobre TODAS las líneas del asiento).
 *   7. Saldo acumulado naturaleza-aware (activo/gasto débito−crédito; resto
 *      crédito−débito) por ventana sobre el conjunto completo + saldo
 *      inicial anterior al rango.
 *   8. FIN-009: desglose por moneda ORIGINAL en grupos homogéneos — las
 *      monedas NUNCA se suman entre sí; Debe/Haber en CUP contable.
 *   9. Paginación del lado del servidor (LIMIT/OFFSET) y catálogos solo en
 *      la primera página.
 *  10. ACL endurecida: REVOKE PUBLIC/anon/authenticated + GRANT solo a
 *      service_role (patrón fin_get_category_detail); DO-guard fail-closed
 *      de dependencias y rollback idempotente.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MIG = 'supabase/migrations/20261130120000_cp_fin_submayor.sql';
const ROLLBACK = 'supabase/rollbacks/20261130120000_rollback_cp_fin_submayor.sql';

function mig(): string {
  return readFileSync(resolve(process.cwd(), MIG), 'utf8');
}
function rollback(): string {
  return readFileSync(resolve(process.cwd(), ROLLBACK), 'utf8');
}

describe('migración 20261130120000 — submayor contable: contrato estático', () => {
  it('declara las 3 funciones de consulta STABLE + SECURITY DEFINER', () => {
    const s = mig();
    for (const fn of ['fin_get_subledger', 'fin_get_entry_detail', 'fin_get_entries_for_document']) {
      expect(s).toMatch(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`));
    }
    // STABLE (solo lectura) y SECURITY DEFINER en las tres
    expect((s.match(/LANGUAGE plpgsql STABLE SECURITY DEFINER/g) ?? []).length).toBe(3);
  });

  it('NO crea un segundo motor: sin tablas ni escrituras sobre fin_*', () => {
    const s = mig();
    expect(s).not.toContain('CREATE TABLE');
    expect(s).not.toContain('CREATE TEMP TABLE');
    // Solo lectura: ninguna escritura de datos
    expect(s).not.toMatch(/\b(INSERT|UPDATE|DELETE)\s+INTO\s+public\.fin_/i);
    expect(s).not.toMatch(/\bDELETE\s+FROM\s+public\.fin_/i);
    expect(s).not.toMatch(/\bUPDATE\s+public\.fin_/i);
    // El catálogo sigue siendo fin_categories (categorías económicas):
    // ninguna creación de catálogo de cuentas tradicional
    expect(s).not.toContain('CREATE TABLE public.accounts');
    expect(s).not.toContain('plan_de_cuentas');
  });

  it('consistencia FIN-015: lee SOLO la generación activa', () => {
    const s = mig();
    expect((s.match(/fin_active_generation/g) ?? []).length).toBeGreaterThanOrEqual(3);
    // Las tres funciones filtran por la generación resuelta
    expect((s.match(/generation_id IS NOT DISTINCT FROM v_gen/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it('gate de gestión F2: fail-closed con can_manage_store_as', () => {
    const s = mig();
    // Identidad: service_role → p_user_id; authenticated → auth.uid()
    expect((s.match(/v_caller uuid := CASE WHEN auth\.role\(\) = 'service_role' THEN p_user_id ELSE auth\.uid\(\) END/g) ?? []).length).toBe(3);
    // Gate incondicional en las tres (v_caller NULL → ERR_UNAUTHORIZED)
    expect((s.match(/IF v_caller IS NULL OR NOT \(public\.is_admin_check\(v_caller\)/g) ?? []).length).toBe(3);
    expect((s.match(/public\.can_manage_store_as\(v_caller/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect((s.match(/RAISE EXCEPTION 'ERR_UNAUTHORIZED'/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it('partida doble visible: Debe/Haber separados y comprobación explícita', () => {
    const s = mig();
    // Columnas independientes por sentido
    expect(s).toContain("CASE WHEN cs.sense = 'debito' THEN cs.amount_cup ELSE NULL END AS debe");
    expect(s).toContain("CASE WHEN cs.sense = 'credito' THEN cs.amount_cup ELSE NULL END AS haber");
    // Comprobación del asiento con la tolerancia del motor (0,01)
    expect(s).toContain("'total_debe', v_debe, 'total_haber', v_haber");
    expect(s).toContain("'equilibrado', abs(v_debe - v_haber) <= 0.01");
    // Un asiento inexistente se reporta, no se inventa
    expect(s).toContain('ERR_NOT_FOUND: asiento inexistente');
  });

  it('contrapartidas reales del mismo asiento (todas sus líneas)', () => {
    const s = mig();
    expect(s).toContain('string_agg(b.category_code, ');
    expect(s).toMatch(/b\.category_code <> a\.category_code/);
    // El agregado corre sobre TODAS las líneas de los asientos del filtro
    expect(s).toContain('WHERE m.entry_id IN (SELECT id FROM entries_set)');
  });

  it('R5 (revisión): equilibrio sobre los asientos VISIBLES del filtro', () => {
    const s = mig();
    // El universo de entry_totals son los asientos con al menos una línea
    // en el conjunto filtrado (comparte universo con el indicador
    // «Asientos»); con filtro de cuenta ya no mezcla los asientos del
    // período completo con los visibles en el panel.
    expect(s).toContain('WHERE m.entry_id IN (SELECT entry_id FROM lines)');
    // El equilibrio de cada asiento se evalúa sobre TODAS sus líneas
    // (hecho del asiento completo, no de las líneas que pasan el filtro).
    expect(s).toContain("'asientos_equilibrados', (SELECT count(*) FROM entry_totals WHERE abs(debe - haber) <= 0.01)");
    expect(s).toContain("'asientos_desequilibrados', (SELECT count(*) FROM entry_totals WHERE abs(debe - haber) > 0.01)");
  });

  it('saldo acumulado naturaleza-aware sobre el conjunto completo', () => {
    const s = mig();
    // Naturaleza: activo/gasto débito−crédito; resto crédito−débito
    expect(s.match(/CASE WHEN c\.clase IN \('activo', 'gasto'\)/g)?.length).toBeGreaterThanOrEqual(2);
    // Ventana particionada por cuenta (no por página)
    expect(s).toContain('PARTITION BY l.category_code');
    expect(s).toContain('ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW');
    // Saldo inicial anterior al rango (convención del mayor)
    expect(s).toContain('m.economic_date < p_from');
  });

  it('FIN-009: desglose por moneda original sin mezclar monedas', () => {
    const s = mig();
    expect(s).toContain('coalesce(l.currency_origin, l.currency) AS moneda');
    // Grupos homogéneos por moneda (GROUP BY 1): nunca suma entre monedas
    expect(s).toMatch(/FROM lines l GROUP BY 1/);
  });

  it('paginación del lado del servidor + catálogos solo en la primera página', () => {
    const s = mig();
    expect(s).toContain('LIMIT least(greatest(coalesce(p_limit, 50), 1), 500)');
    expect(s).toContain('OFFSET greatest(coalesce(p_offset, 0), 0)');
    expect(s).toContain("IF greatest(coalesce(p_offset, 0), 0) = 0 THEN");
    // ORDEN EXPLÍCITO antes del LIMIT/OFFSET: sin él la página sería no
    // determinista (mismo orden canónico del saldo progresivo).
    expect(s.indexOf('ORDER BY cs.economic_date, cs.posted_at, cs.entry_id, cs.id')).toBeGreaterThan(-1);
    expect(s.indexOf('ORDER BY cs.economic_date')).toBeLessThan(s.indexOf('LIMIT least(greatest'));
  });

  it('filtros de encabezado y de línea combinables + validación fail-closed', () => {
    const s = mig();
    // Encabezado: tipos (lista por coma), evento, estado, fechas
    expect(s).toContain('string_to_array(p_document_types, \',\')');
    expect(s).toContain('p_event IS NULL OR e.event = p_event');
    expect(s).toContain('p_status IS NULL OR e.status = p_status');
    // Línea: categoría y moneda original
    expect(s).toContain('p_category IS NULL OR m.category_code = p_category');
    expect(s).toContain("p_currency IS NULL OR coalesce(m.currency_origin, m.currency) = p_currency");
    // Validación explícita de parámetros (sin filtros silenciosamente raros)
    expect(s).toContain('ERR_PARAM: rango de fechas inválido');
  });

  it('detalle de asiento: regla que lo originó + relacionados + solo lectura', () => {
    const s = mig();
    // La regla (versión, vigencia, notas) y el snapshot del motor
    expect(s).toContain("'regla', (SELECT jsonb_build_object(");
    expect(s).toContain("'effective_from', rv.effective_from, 'notes', rv.notes");
    expect(s).toContain("'movements_snapshot', v_e.movements_snapshot");
    // Relacionados: mismo documento + cadena de reversión
    expect(s).toContain("'mismo_documento'::text AS relacion");
    expect(s).toContain("'reversa_de'::text");
    expect(s).toContain("'reversado_por'::text");
    // Consulta sin edición: sin UPDATE/DELETE del asiento
    expect(s).not.toMatch(/UPDATE\s+public\.fin_entries/i);
  });

  it('regresión CP-FIN-SUBMAYOR-REVIEW-001: la comprobación de partida doble trae FROM (sin alias huérfanos)', () => {
    const s = mig();
    // 42P01 hallado en vivo: la consulta de comprobación referenciaba m.sense /
    // m.amount_cup SIN FROM → fin_get_entry_detail fallaba SIEMPRE (los gates
    // estáticos y de componente con API mockeada no ejecutan este SQL).
    expect(s).toMatch(
      /INTO v_debe, v_haber\s+FROM public\.fin_movements m\s+WHERE m\.entry_id = p_entry_id;/,
    );
    // Guardia estructural: el cuerpo de fin_get_entry_detail usa el alias m
    // y contiene una cláusula de origen (FROM/JOIN fin_movements m) por cada
    // sentencia que lo usa (partidas + comprobación + 3 ramas de relacionados).
    const cuerpo = s.slice(
      s.indexOf('FUNCTION public.fin_get_entry_detail'),
      s.indexOf('FUNCTION public.fin_get_entries_for_document'),
    );
    expect((cuerpo.match(/\bm\.\w+/g) ?? []).length).toBeGreaterThan(0);
    expect(
      (cuerpo.match(/(?:FROM|JOIN)\s+public\.fin_movements m\b/g) ?? []).length,
    ).toBeGreaterThanOrEqual(5);
    // La ventana del saldo acumulado usa el MISMO orden canónico que la
    // presentación (fecha, posted_at, entry_id, id) para que el saldo
    // encadene fila a fila incluso con posted_at idéntico (backfills).
    expect(s).toMatch(
      /ORDER BY l\.economic_date, l\.posted_at, l\.entry_id, l\.id\s+ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW/,
    );
  });

  it('ACL endurecida: service_role exclusivo (patrón fin_get_category_detail)', () => {
    const s = mig();
    expect((s.match(/REVOKE EXECUTE ON FUNCTION public\.fin_get_\w+\([^)]*\) FROM PUBLIC, anon, authenticated/g) ?? []).length).toBe(3);
    expect((s.match(/GRANT EXECUTE ON FUNCTION public\.fin_get_\w+\([^)]*\) TO service_role/g) ?? []).length).toBe(3);
  });

  it('DO-guard fail-closed de dependencias del motor', () => {
    const s = mig();
    expect(s).toContain('CP-FIN-SUBMAYOR PRECOND');
    // Depende del motor de partida doble endurecido (F2) y de la
    // trazabilidad de origen (amount_origin/currency_origin) y generaciones
    expect(s).toContain("'fin_get_category_detail', 'fin_active_generation', 'can_manage_store_as'");
    expect(s).toContain('fin_movements.currency_origin ausente');
    expect(s).toContain('fin_entries.generation_id ausente');
  });

  it('rollback idempotente que elimina SOLO las 3 funciones (sin datos)', () => {
    const r = rollback();
    for (const fn of ['fin_get_subledger', 'fin_get_entry_detail', 'fin_get_entries_for_document']) {
      expect(r).toMatch(new RegExp(`DROP FUNCTION IF EXISTS public\\.${fn}\\(`));
    }
    expect(r).not.toContain('DROP TABLE');
    expect(r).not.toContain('DELETE FROM');
  });
});
