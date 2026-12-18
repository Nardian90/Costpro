/**
 * ADNEGOCIO-GW-F6B-001 — Catálogo · invariantes de desacoplamiento de la
 * interfaz y validación de payloads contra el contrato de la puerta.
 *
 * La misión F6b retira las 3 escrituras directas UI→tabla `products` que
 * quedaban en el paquete Catálogo (DATA-ACCESS-MAP §2):
 *   - SalesCatalogView.tsx (visible_en_tienda, toggle individual del POS)
 *   - StoreCatalogView.tsx (4 flags, toggle individual + acción masiva)
 *
 * Todas migran a las puertas de visibilidad del dominio ya existentes
 * (PILOT-002): PATCH /api/inventory/stock/products/visibility y
 * POST /api/inventory/stock/products/visibility/bulk — la MISMA puerta que
 * ya consumen InventoryView y CatalogView para estos flags. No se crea
 * ningún canal nuevo (regla «una sola puerta de datos por operación»).
 */

import { describe, it, expect } from 'vitest';
import {
  setProductVisibilitySchema,
  setProductsVisibilityBulkSchema,
} from '@/server/inventario/contracts';

const SALES_CATALOG = 'src/components/views/terminal/views/pos/SalesCatalogView.tsx';
const STORE_CATALOG = 'src/components/views/terminal/views/stores/StoreCatalogView.tsx';
const DOOR_SINGLE = '/api/inventory/stock/products/visibility';
const DOOR_BULK = '/api/inventory/stock/products/visibility/bulk';

/** Cadena de escritura directa Supabase sobre `products` (ventana acotada). */
const SUPABASE_WRITE_CHAIN = /\.from\(['"]products['"]\)[\s\S]{0,300}?\.(insert|update|upsert|delete)\(/;

async function readSource(path: string): Promise<string> {
  const fs = await import('fs');
  return fs.readFileSync(path, 'utf8');
}

describe('ADNEGOCIO-GW-F6B-001 · invariantes de desacoplamiento de la interfaz', () => {
  it('SalesCatalogView YA NO importa supabaseClient NI escribe directo (sale del perímetro del gate)', async () => {
    const src = await readSource(SALES_CATALOG);
    expect(src).not.toMatch(/from ['"]@\/lib\/supabaseClient['"]/);
    expect(src).not.toMatch(/supabase-admin/);
    expect(src).not.toMatch(/\.from\(['"]/);
    // La tubería nueva: apiFetch hacia la puerta de visibilidad del dominio.
    expect(src).toContain(`apiFetch('${DOOR_SINGLE}'`);
    expect(src).not.toContain(DOOR_BULK);
  });

  it('SalesCatalogView envía el contrato exacto de la puerta (productId + storeId + flags)', async () => {
    const src = await readSource(SALES_CATALOG);
    expect(src).toContain('method: \'PATCH\'');
    expect(src).toContain('flags: { visible_en_tienda: visible }');
    // El storeId SIEMPRE del servidor de estado de sesión, nunca del DOM/props.
    expect(src).toContain('storeId: user.activeStoreId');
  });

  it('StoreCatalogView YA NO contiene escrituras directas a `products` (solo las 2 lecturas declaradas)', async () => {
    const src = await readSource(STORE_CATALOG);
    expect(src).not.toMatch(SUPABASE_WRITE_CHAIN);
    expect(src).not.toMatch(/supabase-admin/);
    // Las 2 lecturas legítimas permanecen (deuda declarada del gate, no escrituras).
    expect(src).toMatch(/\.from\('products'\)/);
    expect(src).toMatch(/\.from\('stores'\)\.select\('slug'\)/);
    // La tubería nueva: apiFetch hacia las mismas puertas del dominio.
    expect(src).toContain(`apiFetch('${DOOR_SINGLE}'`);
    expect(src).toContain(`apiFetch<{ updatedCount: number }>('${DOOR_BULK}'`);
  });

  it('StoreCatalogView respeta el tope de 500 ids por lote de la puerta (trocea la selección)', async () => {
    const src = await readSource(STORE_CATALOG);
    expect(src).toContain('i += 500');
    expect(src).toContain('chunks.push(ids.slice(i, i + 500))');
  });

  it('StoreCatalogView recarga la verdad del servidor cuando el lote queda incompleto (sin estados falsos)', async () => {
    const src = await readSource(STORE_CATALOG);
    expect(src).toContain('setReloadTick(t => t + 1)');
    expect(src).toContain('Acción masiva incompleta');
  });
});

describe('ADNEGOCIO-GW-F6B-001 · payloads de las vistas contra el contrato Zod de la puerta', () => {
  const STORE_ID = '11111111-1111-4111-8111-111111111111';
  const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';

  it('el PATCH individual de SalesCatalogView es válido para cada flag del contrato', () => {
    const parsed = setProductVisibilitySchema.safeParse({
      productId: PRODUCT_ID,
      storeId: STORE_ID,
      flags: { visible_en_tienda: true },
    });
    expect(parsed.success).toBe(true);
  });

  it('los 4 flags de StoreCatalogView son aceptados por el contrato individual (uno a uno)', () => {
    const flags = ['visible_en_tienda', 'price_visible', 'stock_visible', 'on_promotion'] as const;
    for (const field of flags) {
      const parsed = setProductVisibilitySchema.safeParse({
        productId: PRODUCT_ID,
        storeId: STORE_ID,
        flags: { [field]: true },
      });
      expect(parsed.success, `flag ${field}`).toBe(true);
    }
  });

  it('el POST masivo de StoreCatalogView es válido (storeId + productIds + un flag)', () => {
    const parsed = setProductsVisibilityBulkSchema.safeParse({
      storeId: STORE_ID,
      productIds: [PRODUCT_ID, '33333333-3333-4333-8333-333333333333'],
      flags: { on_promotion: false },
    });
    expect(parsed.success).toBe(true);
  });

  it('el contrato sigue siendo fail-closed: flags vacíos y uuids inválidos se rechazan', () => {
    const empty = setProductVisibilitySchema.safeParse({
      productId: PRODUCT_ID,
      storeId: STORE_ID,
      flags: {},
    });
    expect(empty.success).toBe(false);

    const badUuid = setProductVisibilitySchema.safeParse({
      productId: 'not-a-uuid',
      storeId: STORE_ID,
      flags: { visible_en_tienda: true },
    });
    expect(badUuid.success).toBe(false);
  });

  it('un lote de más de 500 ids se rechaza en la puerta (la UI debe trocear — y lo hace)', () => {
    const tooMany = Array.from({ length: 501 }, () => PRODUCT_ID);
    const parsed = setProductsVisibilityBulkSchema.safeParse({
      storeId: STORE_ID,
      productIds: tooMany,
      flags: { visible_en_tienda: true },
    });
    expect(parsed.success).toBe(false);
  });
});

describe('ADNEGOCIO-GW-F6B-001 · paridad de la operación masiva con el resto de vistas', () => {
  it('los flags masivos de StoreCatalogView son exactamente los del contrato de la puerta', async () => {
    const src = await readSource(STORE_CATALOG);
    // BULK_OPS declara los 4 flags del contrato — ni más ni menos.
    expect(src).toContain("field: 'visible_en_tienda'");
    expect(src).toContain("field: 'price_visible'");
    expect(src).toContain("field: 'stock_visible'");
    expect(src).toContain("field: 'on_promotion'");
    expect(src).not.toContain("field: 'price'");
    expect(src).not.toContain("field: 'stock_current'");
  });

  it('la auditoría de visibilidad sigue viviendo SOLO en el servidor (PILOT-002, sin cambios)', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync('src/server/inventario/service.ts', 'utf8');
    expect(src).toContain('auditVisibilitySafe');
  });
});
