/**
 * fc-isolation-invariants.test.ts — MISIÓN 001 §10: aislamiento multitienda de las
 * rutas de Fichas de Costo (invariantes estáticos, mismo método que F7/F8).
 *
 * F-01 (crítico): el store_id del cliente prevalecía sobre la tienda real del
 * producto en auto-generate, POST /api/product-cost-sheets, GET por producto,
 * quick-pdf y recalculate. Cada ruta DEBE rechazar (FC_PRODUCT_STORE_MISMATCH)
 * cuando product.store_id ≠ tienda resuelta, antes de cualquier escritura, y
 * acotar las lecturas de product_cost_sheets por store_id.
 *
 * Desde la fusión de main 0bf5d2fb6 (PR #1919, F8 lote 3), POST y GET
 * /api/product-cost-sheets viven tras la puerta de dominio
 * `src/server/product-cost-sheets` (cliente de sesión + RLS): sus invariantes se
 * verifican sobre `service.ts`. Las rutas restantes conservan la guarda F-01 en
 * el propio handler.
 * F-02: DELETE /api/store-cost-templates debe comprobar membresía admin en la
 * tienda del query param antes de usar el cliente de servicio.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { FichaJSONSchema } from '@/lib/cost-engine/schemas';
import { calculateFicha, validateFicha } from '@/lib/cost-engine';

const read = (rel: string): string => readFileSync(path.join(process.cwd(), rel), 'utf8');
const ROUTES = [
  'src/app/api/product-cost-sheets/auto-generate/route.ts',
  'src/app/api/product-cost-sheets/quick-pdf/route.ts',
  'src/app/api/product-cost-sheets/generate-from-template/route.ts',
];
const GATEWAY = 'src/server/product-cost-sheets/service.ts';

describe('Aislamiento multitienda — invariantes estáticos de rutas FC', () => {
  it.each(ROUTES)('%s contiene la guarda producto↔tienda', (file) => {
    const src = read(file);
    expect(src).toMatch(/FC_PRODUCT_STORE_MISMATCH/);
    expect(src).toMatch(/product\.store_id && product\.store_id !== resolvedStoreId/);
  });

  it.each(ROUTES)('%s acota la búsqueda de ficha activa por store_id', (file) => {
    const src = read(file);
    const chunks = src.split("from('product_cost_sheets')").slice(1);
    expect(chunks.length, file).toBeGreaterThan(0);
    for (const chunk of chunks) {
      const head = chunk.slice(0, 600);
      // Solo las lecturas por producto / por ficha del producto exigen el filtro de tienda
      // (las escrituras por id de ficha ya resuelto operan sobre una fila acotada antes).
      if (/\.eq\('product_id'|\.eq\('id', product\./.test(head)) {
        expect(head, `${file}: ${head.slice(0, 80)}…`).toMatch(/\.eq\('store_id', (?:resolvedStoreId|validated\.data\.store_id|sessionId\b|store_id)\b/);
      }
    }
  });

  it('la guarda precede a cualquier escritura en auto-generate', () => {
    const file = 'src/app/api/product-cost-sheets/auto-generate/route.ts';
    const src = read(file);
    const guard = src.indexOf('FC_PRODUCT_STORE_MISMATCH');
    const firstWrite = Math.min(...['.insert(', '.update('].map((k) => src.indexOf(k)).filter((i) => i >= 0));
    expect(guard, file).toBeGreaterThan(0);
    expect(guard, file).toBeLessThan(firstWrite);
  });

  it('puerta de dominio (POST): el producto debe pertenecer a la tienda de guardado antes de escribir', () => {
    const src = read(GATEWAY);
    const body = src.slice(src.indexOf('export async function saveSheet'));
    const end = body.indexOf('\nexport async function');
    const fn = end === -1 ? body : body.slice(0, end);
    expect(fn).toMatch(/product\.store_id !== input\.store_id/);
    expect(fn).toMatch(/canWriteStore\(userOf\(ctx\), input\.store_id\)/);
    const check = fn.indexOf("if (productError || !product || product.store_id !== input.store_id)");
    const firstWrite = Math.min(...['.insert(', '.update('].map((k) => fn.indexOf(k)).filter((i) => i >= 0));
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(firstWrite);
  });

  it('puerta de dominio (GET por producto): membresía de la tienda resuelta antes de leer fichas o plantillas', () => {
    const src = read(GATEWAY);
    const body = src.slice(src.indexOf('export async function resolveProductSheet'));
    const end = body.indexOf('\nexport async function');
    const fn = end === -1 ? body : body.slice(0, end);
    const check = fn.indexOf('canReadStore(userOf(ctx), resolvedStoreId)');
    const firstRead = fn.indexOf("from('product_cost_sheets')");
    expect(check).toBeGreaterThan(0);
    expect(firstRead).toBeGreaterThan(check);
  });

  it('recalculate-on-price-change rechaza un producto de otra tienda', () => {
    const src = read('src/lib/integration/recalculate-on-price-change.ts');
    expect(src).toMatch(/product\.store_id && product\.store_id !== change\.storeId/);
  });

  it('DELETE de plantilla de tienda comprueba membresión admin antes de usar service-role', () => {
    const src = read('src/app/api/store-cost-templates/route.ts');
    const body = src.slice(src.indexOf('async function deleteHandler'));
    const check = body.indexOf("hasStoreMembership(session.user, validated.data.store_id, ['admin'])");
    const admin = body.indexOf('getAdminClient()');
    expect(check).toBeGreaterThan(0);
    expect(admin).toBeGreaterThan(check);
  });

  it('la atribución de auditoría del recálculo no proviene del cliente', () => {
    const src = read('src/app/api/product-cost-sheets/recalculate/route.ts');
    expect(src).not.toMatch(/changedBy: (c|body)\.changedBy/);
    expect(src.match(/changedBy: session\.user\.id/g)?.length).toBe(2);
  });
});

describe('Ruta de cálculo: el contrato admite importes como texto y el motor los valida', () => {
  const base = {
    meta: { id: 'x', name: 'x', currency: 'CUP', decimals: 2 },
    anexos: [],
  };

  it('acepta el cuerpo y rechaza fórmulas hostiles en pre-validación (400)', () => {
    const body = { ...base, rows: [{ id: 'r1', classification: 'r1', label: 'r', type: 'COST', formaCalculo: 'FORMULA', formula: "evaluate('2+2')" }] };
    const parsed = FichaJSONSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    expect(validateFicha(parsed.data as never).valid).toBe(false);
    const body2 = { ...base, rows: [{ id: 'r1', classification: 'r1', label: 'r', type: 'COST', formaCalculo: 'FORMULA', formula: "header.name = 'x'" }] };
    expect(validateFicha(FichaJSONSchema.parse(body2) as never).valid).toBe(false);
  });

  it('un valor histórico como texto no numérico se persiste tal cual en el contrato y el motor lo marca', () => {
    const body = { ...base, rows: [{ id: 'r1', classification: 'r1', label: 'r', type: 'COST', formaCalculo: 'FIJO', valorHistorico: 'abc' }] };
    const parsed = FichaJSONSchema.parse(body) as never;
    const r = calculateFicha(parsed);
    expect(r.status).toBe('INVALID');
    expect(r.rows[0].error?.code).toBe('NON_NUMERIC_INPUT');
  });
});
