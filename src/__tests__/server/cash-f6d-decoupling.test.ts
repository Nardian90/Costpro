/**
 * ADNEGOCIO-GW-F6D-001 — Caja · invariantes de desacoplamiento de la
 * interfaz y verificación del mapa de consumidores del dominio.
 *
 * La misión F6d retira las 2 escrituras directas UI→tabla del dominio Caja
 * (DATA-ACCESS-MAP §2, cash-service.ts:24/40):
 *   - cashService.createClosure (INSERT cash_closures — fallback de apertura
 *     desde el navegador + hook muerto useCreateCashClosure)
 *   - cashService.updateClosure (UPDATE cash_closures — declaración de
 *     fondos del cajero/clerk en turno pendiente)
 *
 * Ambas migran a la familia de puertas EXISTENTE /api/cash-closures/*:
 *   - la degradación legada de la apertura vive AHORA server-side en la
 *     propia ruta open (el navegador ya no inserta jamás);
 *   - la declaración de fondos es la acción declare de la misma puerta,
 *     con arqueo calculado server-side.
 */

import { describe, it, expect } from 'vitest';

const CASH_SERVICE = 'src/services/cash-service.ts';
const HOOK = 'src/hooks/api/useCashClosures.ts';
const CLOSURE_VIEW = 'src/components/views/terminal/views/cash_closure/CashClosureView.tsx';
const OPEN_ROUTE = 'src/app/api/cash-closures/open/route.ts';
const DECLARE_ROUTE = 'src/app/api/cash-closures/declare/route.ts';

/** Cualquier escritura directa UI→tabla sobre cash_closures. */
const CASH_WRITE = /\.from\(['"]cash_closures['"]\)[\s\S]{0,300}?\.(insert|update|upsert|delete)\(/;

async function readSource(path: string): Promise<string> {
  const fs = await import('fs');
  return fs.readFileSync(path, 'utf8');
}

describe('ADNEGOCIO-GW-F6D-001 · las 2 escrituras migradas (desacoplamiento)', () => {
  it('cash-service es de SOLO LECTURA: sin createClosure/updateClosure y sin escrituras', async () => {
    const src = await readSource(CASH_SERVICE);
    expect(src).not.toMatch(CASH_WRITE);
    expect(src).not.toContain('createClosure');
    expect(src).not.toContain('updateClosure');
    expect(src).toContain('getSalesSinceLastClosure');
    expect(src).toContain('getClosures');
  });

  it('ningún archivo del árbol UI escribe directo en cash_closures', async () => {
    const fs = await import('fs');
    const roots = [
      'src/components/views/terminal/views/cash_closure',
      'src/components/views/terminal/views/cash',
      'src/components/views/terminal/views/cash_flow',
      'src/components/views/terminal/views/pos',
      'src/components/views/terminal/views/sales_hub',
      'src/components/views/terminal/views/financial_statements',
      'src/hooks',
    ];
    for (const root of roots) {
      if (!fs.existsSync(root)) continue;
      const walk = (dir: string) => {
        for (const f of fs.readdirSync(dir)) {
          const full = `${dir}/${f}`;
          const stat = fs.statSync(full);
          if (stat.isDirectory()) { walk(full); continue; }
          if (!f.endsWith('.tsx') && !f.endsWith('.ts')) continue;
          const src = fs.readFileSync(full, 'utf8');
          expect(`${full} no debe escribir directo en cash_closures`).not.toMatch(
            /\.from\(['"]cash_closures['"]\)[\s\S]{0,300}?\.(insert|update|upsert|delete)\(/,
          );
        }
      };
      walk(root);
    }
  });

  it('useCashClosures declara por la puerta: declare envía SOLO valores declarados (sin importes derivados del cliente)', async () => {
    const src = await readSource(HOOK);
    // El camino clerk (status no 'cerrado') llama a la acción declare.
    expect(src).toContain("fetch('/api/cash-closures/declare'");
    // El payload del declare no lleva status ni campos calculados por el cliente.
    const declareBody = src.split("fetch('/api/cash-closures/declare'")[1].split('});')[0];
    expect(declareBody).not.toContain('declared_total');
    expect(declareBody).not.toContain('system_expected_total');
    expect(declareBody).not.toContain('difference');
    expect(declareBody).not.toContain('status');
    // El camino cierre sigue intacto por la puerta close.
    expect(src).toContain("fetch('/api/cash-closures/close'");
    // El servicio de cliente ya no expone escrituras.
    expect(src).not.toContain('cashService.createClosure');
    expect(src).not.toContain('cashService.updateClosure');
    // El hook muerto fue retirado.
    expect(src).not.toContain('useCreateCashClosure');
  });

  it('useOpenCashShift: sin fallback 501 client-side ni legacy_insert — la degradación vive en la puerta', async () => {
    const src = await readSource(HOOK);
    expect(src).not.toContain('legacy_insert');
    expect(src).not.toContain('501');
    expect(src).not.toContain('cashService.createClosure');
    // La vía (rpc|legacy) llega en la RESPUESTA de la puerta, no por
    // decisión del cliente.
    expect(src).toContain("body.via === 'legacy' ? 'legacy' : 'rpc'");
  });

  it('CashClosureView consume exclusivamente la puerta (sin INSERT legado ni hook muerto)', async () => {
    const src = await readSource(CLOSURE_VIEW);
    expect(src).not.toMatch(CASH_WRITE);
    expect(src).not.toContain('useCreateCashClosure');
    expect(src).not.toContain('legacy_insert');
    expect(src).toContain('useOpenCashShift');
    expect(src).toContain('useUpdateCashClosure');
  });
});

describe('ADNEGOCIO-GW-F6D-001 · la puerta concentra los controles', () => {
  it('declare: withAuth + CSRF + rate limit + Zod + scoping id/tienda/estado + arqueo server-side + auditoría', async () => {
    const src = await readSource(DECLARE_ROUTE);
    expect(src).toContain('withAuth');
    expect(src).toContain('validateOrigin');
    expect(src).toContain('rateLimit');
    expect(src).toContain('declareSchema');
    // Scoping del recurso en el origen del update.
    expect(src).toContain(".eq('id', closure_id)");
    expect(src).toContain(".eq('store_id', closure.store_id)");
    expect(src).toContain(".eq('status', 'pendiente')");
    // Arqueo server-side con la MISMA fórmula del dominio.
    expect(src).toContain("computeArqueo");
    expect(src).toContain("get_cash_shift_expected");
    // Auditoría con actor de sesión.
    expect(src).toContain('cash_declaration_updated');
    // Nunca se escriben las columnas de estado/apertura: el objeto del
    // update queda acotado antes del primer .eq() del scoping.
    const UPDATE_OBJECT = /\.update\(\{(?:(?!\.eq\()[\s\S])*?\}\)/;
    const updateObject = src.match(UPDATE_OBJECT)?.[0] ?? '';
    expect(updateObject).not.toContain('status');
    expect(updateObject).not.toContain('opening_balance');
    expect(updateObject).not.toContain('user_id');
    expect(updateObject).not.toContain('closed_at');
  });

  it('open: el fallback legado es SERVER-SIDE con actor de sesión, rol de caja y auditoría', async () => {
    const src = await readSource(OPEN_ROUTE);
    expect(src).toContain('legacyFallbackInsert');
    // user_id de la SESIÓN, no del body del cliente.
    expect(src).toContain('user_id: session.user.id');
    // Autorización de rol de caja en la ruta (antes solo RLS).
    expect(src).toContain('canOpenOnStore');
    // Auditoría del fallback.
    expect(src).toContain('cash_shift_opened_legacy_fallback');
    // Ya no existe la respuesta 501 que gatillaba el INSERT del navegador.
    expect(src).not.toContain('501');
    expect(src).not.toContain('fallback: true');
  });

  it('la familia de rutas /api/cash-closures sigue siendo UNA (open/close/reopen/declare)', async () => {
    const fs = await import('fs');
    const actions = fs.readdirSync('src/app/api/cash-closures');
    expect(actions.sort()).toEqual(['close', 'declare', 'open', 'reopen']);
  });
});
