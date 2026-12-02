/**
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — Contrato estático de la migración
 * 20261202000000 (fix de integridad sync_product_stock).
 *
 * Defecto corregido (demostrado por la batería de aislamiento multi-tienda
 * contra la BD E2E aislada): cuando una transacción inserta DOS O MÁS
 * movimientos del MISMO producto (recepciones multilínea), la re-consulta
 * `ORDER BY movement_date DESC, created_at DESC LIMIT 1` resolvía el empate
 * de marcas temporales de forma arbitraria → products.stock_current quedaba
 * desfasado de inventory.quantity (inventory=12, stock_current=10).
 *
 * Corrección: el trigger usa NEW.balance_after (saldo calculado por
 * fn_sync_inventory_on_movement para ESTE movimiento) — semántica exacta,
 * sin empates ni carreras.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

describe('migración 20261202000000 — sync_product_stock (integridad de stock en confirmación)', () => {
  const mig = read('supabase/migrations/20261202000000_recep_gw_sync_product_stock_tiebreak.sql');

  it('existe y documenta el defecto del empate arbitrario', () => {
    expect(mig).toMatch(/ORDER BY sm\.movement_date DESC, sm\.created_at DESC/i);
    expect(mig).toMatch(/desfasado/i);
  });

  it('el trigger usa NEW.balance_after (saldo de ESTE movimiento, sin re-consulta)', () => {
    expect(mig).toMatch(/SET stock_current = COALESCE\(NEW\.balance_after, stock_current\)/);
    // La re-consulta con empate arbitrario desaparece del cuerpo activo
    const body = mig.slice(mig.indexOf('AS $function$'));
    expect(body).not.toMatch(/ORDER BY sm\.movement_date DESC/);
  });

  it('COALESCE conserva el stock vigente si balance_after es NULL (antes fijaba 0)', () => {
    expect(mig).toMatch(/COALESCE\(NEW\.balance_after, stock_current\)/);
  });

  it('mantiene el bypass de restauración y SECURITY DEFINER', () => {
    expect(mig).toMatch(/app\.restore_mode/);
    expect(mig).toMatch(/SECURITY DEFINER/);
  });

  it('rollback disponible: restaura la definición anterior completa', () => {
    const rb = read('supabase/rollbacks/20261202000000_rollback_recep_gw_sync_product_stock_tiebreak.sql');
    expect(rb).toMatch(/ORDER BY sm\.movement_date DESC, sm\.created_at DESC/);
    expect(rb).toMatch(/LIMIT 1/);
  });

  it('la batería de aislamiento de la puerta está versionada con su evidencia', () => {
    const bat = read('scripts/e2e/recepciones-gateway-isolation.mjs');
    expect(bat).toMatch(/lguovmvrozxgssupkwpf/); // guard de aislamiento fail-closed
    expect(bat).toMatch(/confirmación crea exactamente 1 movimiento POR LÍNEA/);
  });
});
