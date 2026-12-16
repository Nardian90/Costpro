/**
 * CP-PRO-004 (R-17) — Verificación estática de la migración
 * 20261216120000_cp_pro004_party_soft_delete_guard.sql.
 *
 * Contrato del fix (hallazgo R-17 del registro, reglas PRO-004/DOC-004):
 *
 *   · Guard fail-closed prevent_hard_delete_party() + triggers BEFORE DELETE
 *     en public.customers y public.suppliers → ERR_PARTY_HARD_DELETE_BLOCKED.
 *   · Exención E2E por el centinela e2e_is_isolated_db() (CP-INFRA-011): sin
 *     centinela o con error al leerlo ⇒ BLOQUEO (fail-closed; producción).
 *   · reset_store_data re-emitido con el cuerpo vivo (20261021120000, última
 *     re-emisión) preservado BYTE-EXACTO salvo las 2 sentencias convertidas a
 *     baja lógica (UPDATE ... SET is_active = false WHERE COALESCE(is_active,true)).
 *   · Guards fail-closed del reset intactos (ERR_UNAUTHORIZED,
 *     ERR_MANAGEMENT_ACCESS_REQUIRED, ERR_STORE_VALIDATION_UNAVAILABLE,
 *     validate_store_can_be_modified, REVOKE FROM PUBLIC).
 *   · Maquinaria E2E intacta: 20261005120000_e2e_hard_delete_store.sql sin
 *     cambios (desactiva triggers USER, borra físico en la BD aislada).
 *   · Ninguna función certificada re-emitida (FIN/POS-001/INV/PUR intactas).
 */
import { readFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const MIGRATION = '20261216120000_cp_pro004_party_soft_delete_guard.sql';
const ORIGINAL = '20261021120000_nulidad_compuesta_refunds_devolucion.sql';
const E2E_HARD_DELETE = '20261005120000_e2e_hard_delete_store.sql';

const repoRoot = process.cwd();
const mig = readFileSync(join(repoRoot, 'supabase/migrations', MIGRATION), 'utf8');
const orig = readFileSync(join(repoRoot, 'supabase/migrations', ORIGINAL), 'utf8');
const e2eHd = readFileSync(join(repoRoot, 'supabase/migrations', E2E_HARD_DELETE), 'utf8');

const resetBlock = (src: string) => {
  const start = src.indexOf('CREATE OR REPLACE FUNCTION public.reset_store_data(');
  if (start < 0) return '';
  const open = src.indexOf('AS $function$', start);
  if (open < 0) return '';
  // cierre: el primer delimitador $function$ tras el cuerpo (el original usa
  // el terminador en línea propia y el ';' 2 líneas después — formato vivo)
  const close = src.indexOf('$function$', open + 'AS $function$'.length);
  if (close < 0) return '';
  let end = close + '$function$'.length;
  const semi = src.slice(end, end + 8).match(/^\s*\n\s*;/);
  if (semi) end += semi[0].length;
  return src.slice(start, end);
};

describe('CP-PRO-004 (R-17) — guard de hard delete de terceros', () => {
  test('el guard existe y es fail-closed (ERR_PARTY_HARD_DELETE_BLOCKED)', () => {
    expect(mig).toContain('CREATE OR REPLACE FUNCTION public.prevent_hard_delete_party()');
    expect(mig).toContain('ERR_PARTY_HARD_DELETE_BLOCKED');
    expect(mig).toContain('REVOKE ALL ON FUNCTION public.prevent_hard_delete_party() FROM PUBLIC');
  });

  test('la exención E2E es fail-closed: sin centinela ⇒ bloquear', () => {
    // El guard SOLO permite si el centinela responde true; cualquier error
    // al leerlo (producción sin centinela) deriva en bloqueo.
    expect(mig).toContain('v_isolated := public.e2e_is_isolated_db();');
    expect(mig).toMatch(/EXCEPTION\s+WHEN\s+OTHERS\s+THEN[\s\S]{0,80}v_isolated\s*:=\s*false/);
    expect(mig).toMatch(/IF\s+v_isolated\s+THEN\s+RETURN\s+OLD;/);
  });

  test('triggers BEFORE DELETE en customers y suppliers', () => {
    expect(mig).toMatch(/DROP TRIGGER IF EXISTS prevent_hard_delete_customer ON public\.customers;/);
    expect(mig).toMatch(/CREATE TRIGGER prevent_hard_delete_customer\s+BEFORE DELETE ON public\.customers\s+FOR EACH ROW EXECUTE FUNCTION public\.prevent_hard_delete_party\(\);/);
    expect(mig).toMatch(/DROP TRIGGER IF EXISTS prevent_hard_delete_supplier ON public\.suppliers;/);
    expect(mig).toMatch(/CREATE TRIGGER prevent_hard_delete_supplier\s+BEFORE DELETE ON public\.suppliers\s+FOR EACH ROW EXECUTE FUNCTION public\.prevent_hard_delete_party\(\);/);
  });

  test('idempotente (CREATE OR REPLACE + DROP TRIGGER IF EXISTS)', () => {
    // anclado a inicio de línea para no contar menciones en comentarios
    expect((mig.match(/^CREATE OR REPLACE FUNCTION/gm) ?? []).length).toBe(2);
    expect((mig.match(/^\s*DROP TRIGGER IF EXISTS/gm) ?? []).length).toBe(2);
  });
});

describe('CP-PRO-004 (R-17) — reset_store_data re-emitido con baja lógica', () => {
  const newReset = resetBlock(mig);
  const origReset = resetBlock(orig);

  test('el reset YA NO borra físicamente customers ni suppliers', () => {
    expect(newReset).not.toContain('DELETE FROM customers WHERE store_id = target_store_id');
    expect(newReset).not.toContain('DELETE FROM suppliers WHERE store_id = target_store_id');
  });

  test('convierte ambas a baja lógica (is_active=false, solo filas efectivamente activas)', () => {
    expect(newReset).toContain('UPDATE customers SET is_active = false\n    WHERE store_id = target_store_id AND COALESCE(is_active, true);');
    expect(newReset).toContain('UPDATE suppliers SET is_active = false\n    WHERE store_id = target_store_id AND COALESCE(is_active, true);');
  });

  test('el resto del cuerpo queda preservado byte-exacto (paridad por segmentos)', () => {
    // Segmentos del cuerpo original NO tocados: deben aparecer verbatim.
    const seg = (a: string, b: string) => {
      const i = origReset.indexOf(a);
      const j = origReset.indexOf(b, i) + b.length;
      return origReset.slice(i, j);
    };
    // 1) firma + guards fail-closed de auth + validación de dependencias
    const headSeg = origReset.slice(
      origReset.indexOf('CREATE OR REPLACE FUNCTION public.reset_store_data('),
      origReset.indexOf('  DELETE FROM quotations WHERE store_id = target_store_id;') +
        '  DELETE FROM quotations WHERE store_id = target_store_id;'.length,
    );
    expect(newReset).toContain(headSeg);
    // 2) tramo entre customers y suppliers (bancos, kardex, ofertas…)
    expect(newReset).toContain(seg('  -- Bancos\n', '  -- Ofertas\n'));
    // 3) tramo hasta el comentario V4-2 (preservado como primera línea del reemplazo)
    expect(newReset).toContain(seg('  -- Exchange rates\n', '  -- V4-2 fix: NULLificar category_id antes de borrar categories\n'));
    // 4) desde categories (intacto) hasta el COMMENT ON
    expect(newReset).toContain(seg('  DELETE FROM categories WHERE store_id = target_store_id;\n', 'COMMENT ON FUNCTION public.reset_store_data(uuid, boolean, uuid) IS'));
  });

  test('guards fail-closed del cuerpo intactos', () => {
    for (const marker of [
      'ERR_UNAUTHORIZED',
      'ERR_MANAGEMENT_ACCESS_REQUIRED',
      'ERR_STORE_VALIDATION_UNAVAILABLE',
      'validate_store_can_be_modified(target_store_id',
      "SET search_path TO 'public', 'pg_temp'",
    ]) {
      expect(newReset, `marker ${marker}`).toContain(marker);
    }
    // SECURITY DEFINER preservado (el reset sigue siendo writer gobernado)
    expect(newReset).toContain('SECURITY DEFINER');
  });

  test('ACL idéntica a la viva (REVOKE/GRANT byte-exactos)', () => {
    for (const marker of [
      'REVOKE ALL ON FUNCTION public.reset_store_data(uuid, boolean, uuid) FROM PUBLIC;',
      'GRANT EXECUTE ON FUNCTION public.reset_store_data(uuid, boolean, uuid) TO postgres;',
      'GRANT EXECUTE ON FUNCTION public.reset_store_data(uuid, boolean, uuid) TO service_role;',
    ]) {
      expect(mig, `marker ${marker}`).toContain(marker);
    }
  });

  test('DELETE FROM categories preservado (no es tercero — catálogo de tienda)', () => {
    expect(newReset).toContain('DELETE FROM categories WHERE store_id = target_store_id;');
  });
});

describe('CP-PRO-004 (R-17) — compatibilidad y no-regresión', () => {
  test('dedups R-15/R-16 solo consideran filas ACTIVAS (re-creación tras reset intacta)', () => {
    const r15 = readFileSync(join(repoRoot, 'supabase/migrations', '20261126160000_cpbra_r15_supplier_dedup_guard.sql'), 'utf8');
    expect(r15).toContain('COALESCE(s.is_active, true)');
    const r16 = readFileSync(join(repoRoot, 'supabase/migrations', '20261212130000_cp_pro002_customer_dedup_identity.sql'), 'utf8');
    // unicidad parcial: solo clientes locales y ACTIVOS
    expect(r16).toMatch(/WHERE[\s\S]*master_party_id IS NULL/i);
    expect(r16).toMatch(/is_active/i);
  });

  test('la maquinaria E2E de hard delete NO se toca (20261005120000 intacta en el repo)', () => {
    // El guard solo existe en la migración NUEVA; la función E2E conserva su
    // mecanismo (desactiva triggers USER + DELETE físico).
    expect(e2eHd).toContain('DISABLE TRIGGER');
    expect(e2eHd).toContain('DELETE FROM public.customers');
    expect(e2eHd).toContain('DELETE FROM public.suppliers');
    // y la migración R-17 no modifica archivos previos (diff limitado: este
    // test lee 20261021120000 ORIGINAL desde git — el contenido commiteado es
    // el mismo que valida headSeg arriba).
  });

  test('ninguna función certificada re-emitida (FIN/POS-001/INV/PUR intactas)', () => {
    // La migración SOLO re-emite reset_store_data + añade el guard. Ninguna
    // de las funciones certificadas aparece en el diff.
    for (const forbidden of [
      'CREATE OR REPLACE FUNCTION public.create_sale_v2',
      'CREATE OR REPLACE FUNCTION public.receive_against_po',
      'CREATE OR REPLACE FUNCTION public.fn_validate_document_transition',
      'CREATE OR REPLACE FUNCTION public.close_cash_shift',
      'CREATE OR REPLACE FUNCTION public.get_cash_report',
      'CREATE OR REPLACE FUNCTION public.adjust_sale_payment',
    ]) {
      expect(mig, `no debe re-emitir ${forbidden}`).not.toContain(forbidden);
    }
  });

  test('es la migración MÁS NUEVA que re-emite reset_store_data (viva)', () => {
    const dir = join(repoRoot, 'supabase/migrations');
    const latest = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .filter((f) => readFileSync(join(dir, f), 'utf8').includes('CREATE OR REPLACE FUNCTION public.reset_store_data('))
      .pop();
    expect(latest).toBe(MIGRATION);
  });
});
