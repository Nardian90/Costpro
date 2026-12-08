/**
 * E2E — PILOT-009 LÍNEA B: PUERTA DEL CLASIFICADOR MAESTRO DE PARTES
 * ============================================================================
 * Escenarios contra la puerta server-side /api/parties/** (9 operaciones que
 * antes salían del navegador). Requiere run AISLADO (E2E_ISOLATION=1 con
 * run-env provisionado): el admin del run es el OWNER del tenant → gobernador
 * del clasificador; los pilotos A/B son tiendas reales del tenant del run.
 *
 *   E2E-PAR-001 (P0) conectar tienda al clasificador (gobernador) → connected
 *   E2E-PAR-002 (P0) crear tercero maestro → identidad + filas locales
 *   E2E-PAR-003 (P0) clerk (sin rol de gestión) no puede crear → 403
 *   E2E-PAR-004 (P0) storeId de OTRA organización (sin membresía) → 403 BOLA
 *   E2E-PAR-005 (P0) editar con trazabilidad → party_change_log con actor real
 *   E2E-PAR-006 (P0) campo fuera de la whitelist → 400
 *   E2E-PAR-007 (P0) identidad forjada en el body → 400 (.strict())
 *   E2E-PAR-008 (P0) DELETE tercero de OTRA organización → 403 ERR_TENANT_MISMATCH + fila intacta
 *   E2E-PAR-009 (P0) DELETE tercero con historial (venta) → 409 ERR_PARTY_HAS_HISTORY
 *   E2E-PAR-010 (P0) DELETE tercero limpio como gobernador → 200 + desvinculación local
 *   E2E-PAR-011 (P1) alta local de proveedor → fila suppliers; duplicado → 409 con candidatos
 *   E2E-PAR-012 (P1) activar tercero compartido en la tienda B → filas locales vinculadas
 *
 * net-zero: los datos creados se limpian en afterAll (FK-safe, best-effort).
 * ============================================================================
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { readRunContext } from '../fixtures/run-env';
import {
  ADMIN_EMAIL, ADMIN_PASS, CLERK_EMAIL, CLERK_PASS,
  signIn, apiHeaders, sb, rpcAsService, num,
} from '../fixtures/session.fixture';

const RUN_TAG = `pilot009-${Date.now().toString(36)}`;

let adminToken: string;
let adminId: string;
let clerkToken: string;
let tenantId: string;
let storeA: { id: string; name: string };
let storeB: { id: string; name: string };
let otherTenantId = '';
let otherStoreId = '';

// Partidos del run (limpieza en afterAll)
let partyMainId = '';
let partyHistId = '';
let partyCrossOrgId = '';
let supplierLocalId = '';

function headers(token: string) { return apiHeaders(token); }

test.beforeAll(async () => {
  const ctx = readRunContext();
  test.skip(!ctx, 'Requiere modo aislado (E2E_ISOLATION=1 con run-env provisionado)');
  if (!ctx) return;
  tenantId = ctx.tenantId;
  storeA = ctx.pilotStoreA;
  storeB = ctx.pilotStoreB;

  const admin = await signIn(ADMIN_EMAIL, ADMIN_PASS);
  adminToken = admin.token;
  adminId = admin.userId;
  const clerk = await signIn(CLERK_EMAIL, CLERK_PASS);
  clerkToken = clerk.token;
});

test.afterAll(async () => {
  // Limpieza FK-safe, best-effort (net-zero de datos del run).
  const pasos: Array<[string, () => Promise<unknown>]> = [
    ['party_change_log cross', () => partyCrossOrgId ? sb.delete('party_change_log', `master_party_id=eq.${partyCrossOrgId}`) : null],
    ['party cross-org', () => partyCrossOrgId ? sb.delete('master_parties', `id=eq.${partyCrossOrgId}`) : null],
    ['customers hist', () => partyHistId ? sb.delete('customers', `master_party_id=eq.${partyHistId}`) : null],
    ['suppliers hist', () => partyHistId ? sb.delete('suppliers', `master_party_id=eq.${partyHistId}`) : null],
    ['party hist', () => partyHistId ? sb.delete('party_change_log', `master_party_id=eq.${partyHistId}`).then(() => sb.delete('master_parties', `id=eq.${partyHistId}`)) : null],
    ['customers main', () => partyMainId ? sb.delete('customers', `master_party_id=eq.${partyMainId}`) : null],
    ['suppliers main', () => partyMainId ? sb.delete('suppliers', `master_party_id=eq.${partyMainId}`) : null],
    ['party main', () => partyMainId ? sb.delete('party_change_log', `master_party_id=eq.${partyMainId}`).then(() => sb.delete('master_parties', `id=eq.${partyMainId}`)) : null],
    ['supplier local', () => supplierLocalId ? sb.delete('suppliers', `id=eq.${supplierLocalId}`) : null],
    ['link B', () => sb.delete('party_store_links', `store_id=eq.${storeB?.id}`)],
    ['link A', () => sb.delete('party_store_links', `store_id=eq.${storeA?.id}`)],
    ['store ajena', async () => {
      if (!otherStoreId) return;
      // Hard-delete oficial del fixture (los DELETE directos chocan con FK de
      // audit_logs/fin_entries — la RPC e2e_hard_delete_store limpia todo).
      await rpcAsService('e2e_hard_delete_store', { p_store_id: otherStoreId });
    }],
    ['tenant ajeno', () => otherTenantId ? sb.delete('tenants', `id=eq.${otherTenantId}`) : null],
  ];
  for (const [nombre, fn] of pasos) {
    try { await fn?.(); } catch { /* best-effort */ }
  }
});

test.describe('PILOT-009 — Puerta del Clasificador Maestro de Partes', () => {
  test('E2E-PAR-001 (P0) gobernador conecta la tienda al clasificador', async ({ request }: { request: APIRequestContext }) => {
    const res = await request.post('/api/parties/catalog/connect', {
      headers: headers(adminToken),
      data: { storeId: storeA.id },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('success');

    const link = await sb.select('party_store_links', `store_id=eq.${storeA.id}&select=status`);
    expect(link[0]?.status).toBe('connected');
  });

  test('E2E-PAR-002 (P0) crear tercero maestro → identidad + filas locales de la tienda', async ({ request }: { request: APIRequestContext }) => {
    const res = await request.post('/api/parties', {
      headers: headers(adminToken),
      data: {
        storeId: storeA.id,
        name: `Distribuidora E2E ${RUN_TAG}`,
        isClient: true,
        isSupplier: true,
        phone: '+53 555 0100',
      },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('success');
    partyMainId = json.master_party_id;
    expect(partyMainId).toBeTruthy();

    // Identidad maestra en el tenant del run
    const party = await sb.select('master_parties', `id=eq.${partyMainId}&select=code,name,tenant_id,is_client,is_supplier`);
    expect(party[0].tenant_id).toBe(tenantId);
    expect(party[0].is_client).toBe(true);
    expect(party[0].is_supplier).toBe(true);
    expect(String(party[0].code)).toMatch(/^CP-\d+$/);

    // Filas locales vinculadas en la tienda A (cliente Y proveedor)
    const cust = await sb.select('customers', `master_party_id=eq.${partyMainId}&select=id,store_id`);
    expect(cust.length).toBe(1);
    expect(cust[0].store_id).toBe(storeA.id);
    const sup = await sb.select('suppliers', `master_party_id=eq.${partyMainId}&select=id,store_id`);
    expect(sup.length).toBe(1);
    expect(sup[0].store_id).toBe(storeA.id);
  });

  test('E2E-PAR-003 (P0) clerk sin rol de gestión no puede crear terceros → 403', async ({ request }: { request: APIRequestContext }) => {
    const res = await request.post('/api/parties', {
      headers: headers(clerkToken),
      data: { storeId: storeA.id, name: `No Debe Crearse ${RUN_TAG}` },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(403);
    const json = await res.json();
    expect(json.error).toBe('ERR_UNAUTHORIZED');
  });

  test('E2E-PAR-004 (P0) storeId de otra organización (sin membresía) → 403 BOLA', async ({ request }: { request: APIRequestContext }) => {
    // Organización ajena sintética (service-role) — el clerk NO es miembro y
    // NO tiene rol global (el admin global SÍ puede operar en cualquier tienda
    // por diseño de plataforma — is_admin_check — así que el vector BOLA se
    // prueba con el clerk).
    const [t2] = (await sb.insert('tenants', [{ name: `E2E OTHER-TENANT PAR ${RUN_TAG}`, plan: 'free', is_active: true }])) as any[];
    otherTenantId = String(t2.id);
    const [s2] = (await sb.insert('stores', [{ name: `E2E OTHER-STORE PAR ${RUN_TAG}`, tenant_id: otherTenantId, is_active: true }])) as any[];
    otherStoreId = String(s2.id);

    const res = await request.post('/api/parties', {
      headers: headers(clerkToken),
      data: { storeId: otherStoreId, name: `Intento Cross-Org ${RUN_TAG}` },
    });
    expect(res.status(), 'clerk sin membresía en tienda ajena → 403').toBe(403);
  });

  test('E2E-PAR-005 (P0) editar con trazabilidad → party_change_log con actor real', async ({ request }: { request: APIRequestContext }) => {
    const res = await request.patch(`/api/parties/${partyMainId}`, {
      headers: headers(adminToken),
      data: { originStoreId: storeA.id, changes: { phone: '+53 555 0200' } },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('success');
    expect(json.applied).toContain('phone');

    const log = await sb.select(
      'party_change_log',
      `master_party_id=eq.${partyMainId}&field=eq.phone&select=old_value,new_value,actor_id,origin_store_id`,
    );
    expect(log.length).toBeGreaterThan(0);
    expect(log[0].actor_id, 'el actor del cambio es el usuario de la sesión').toBe(adminId);
    expect(log[0].new_value).toBe('+53 555 0200');
  });

  test('E2E-PAR-006 (P0) campo fuera de la whitelist → 400', async ({ request }: { request: APIRequestContext }) => {
    const res = await request.patch(`/api/parties/${partyMainId}`, {
      headers: headers(adminToken),
      data: { changes: { tenant_id: otherTenantId, name: 'Hack' } },
    });
    expect(res.status(), 'la puerta no deja pasar campos ajenos a fn_party_apply_changes').toBe(400);
  });

  test('E2E-PAR-007 (P0) identidad forjada en el body → 400 (.strict())', async ({ request }: { request: APIRequestContext }) => {
    const res = await request.post('/api/parties', {
      headers: headers(adminToken),
      data: {
        storeId: storeA.id,
        name: `Forja ${RUN_TAG}`,
        user_id: '99999999-9999-4999-8999-999999999999',
        actor: 'otro',
      },
    });
    expect(res.status()).toBe(400);
  });

  test('E2E-PAR-008 (P0) DELETE tercero de OTRA organización → 403 ERR_TENANT_MISMATCH y la fila queda intacta', async ({ request }: { request: APIRequestContext }) => {
    // Tercero maestro en la organización AJENA (seed service-role).
    const [pOther] = (await sb.insert('master_parties', [{
      tenant_id: otherTenantId,
      code: `CP-X-${RUN_TAG}`,
      name: `Ajena E2E ${RUN_TAG}`,
      is_client: true,
      is_supplier: false,
      status: 'active',
    }])) as any[];
    partyCrossOrgId = String(pOther.id);

    // El admin del run intenta eliminarlo declarando SU tienda (tenant distinto).
    const res = await request.delete(`/api/parties/${partyCrossOrgId}`, {
      headers: headers(adminToken),
      data: { originStoreId: storeA.id },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(403);
    const json = await res.json();
    expect(json.error).toBe('ERR_TENANT_MISMATCH');

    // La fila sigue existiendo (BOLA cerrado).
    const fila = await sb.select('master_parties', `id=eq.${partyCrossOrgId}&select=id`);
    expect(fila.length).toBe(1);
  });

  test('E2E-PAR-009 (P0) DELETE tercero con historial de ventas → 409 ERR_PARTY_HAS_HISTORY', async ({ request }: { request: APIRequestContext }) => {
    // Tercero propio del tenant del run + una venta que lo referencia.
    const [pHist] = (await sb.insert('master_parties', [{
      tenant_id: tenantId,
      code: `CP-H-${RUN_TAG}`,
      name: `Con Historial E2E ${RUN_TAG}`,
      is_client: true,
      is_supplier: false,
      status: 'active',
    }])) as any[];
    partyHistId = String(pHist.id);

    // Venta sintética que referencia al tercero como cliente (trigger del guard).
    const [tx] = (await sb.insert('transactions', [{
      store_id: storeA.id,
      seller_id: adminId,
      customer_id: partyHistId,
      status: 'completed',
      payment_method: 'cash',
      subtotal: 10,
      tax_amount: 0,
      discount_value: 0,
      total_amount: 10,
      sale_currency: 'CUP',
    }])) as any[];

    const res = await request.delete(`/api/parties/${partyHistId}`, {
      headers: headers(adminToken),
      data: { originStoreId: storeA.id },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(409);
    const json = await res.json();
    expect(json.error).toBe('ERR_PARTY_HAS_HISTORY');

    // Limpieza de la venta sintética para el net-zero.
    await sb.delete('transactions', `id=eq.${tx.id}`);
  });

  test('E2E-PAR-010 (P0) DELETE tercero limpio como gobernador → 200 + desvinculación de filas locales', async ({ request }: { request: APIRequestContext }) => {
    // partyMainId tiene filas locales vinculadas pero SIN operaciones →
    // eliminable; las filas locales se conservan desvinculadas.
    const res = await request.delete(`/api/parties/${partyMainId}`, {
      headers: headers(adminToken),
      data: {}, // gobernador: sin tienda de origen
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('success');
    expect(json.deleted).toBe(true);

    // Identidad maestra eliminada; filas locales conservadas y desvinculadas.
    const fila = await sb.select('master_parties', `id=eq.${partyMainId}&select=id`);
    expect(fila.length).toBe(0);
    const cust = await sb.select('customers', `master_party_id=eq.${partyMainId}&select=id`);
    expect(cust.length, 'las filas locales quedan desvinculadas (master_party_id NULL)').toBe(0);
    // Auditoría de la eliminación con el actor real
    const audit = await sb.select(
      'audit_logs',
      `action=eq.DELETE_MASTER_PARTY&record_id=eq.${partyMainId}&select=user_id`,
    );
    expect(audit.length).toBeGreaterThan(0);
    expect(audit[0].user_id).toBe(adminId);

    partyMainId = ''; // ya limpio
  });

  test('E2E-PAR-011 (P1) alta local de proveedor por la puerta → fila suppliers; duplicado sospechoso → 409 con candidatos', async ({ request }: { request: APIRequestContext }) => {
    const res = await request.post('/api/parties/suppliers/local', {
      headers: headers(adminToken),
      data: { storeId: storeA.id, name: `Proveedor Local E2E ${RUN_TAG}`, phone: '+53 555 0300' },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(200);
    const json = await res.json();
    supplierLocalId = json.supplier?.id;
    expect(supplierLocalId).toBeTruthy();
    expect(json.supplier.store_id).toBe(storeA.id);

    // Segunda alta: NOMBRE distinto pero MISMO TELÉFONO → sospechoso R-15 con
    // candidatos en el mensaje (el nombre exacto normalizado se REUTILIZA, no
    // es sospechoso — semántica del guard 20261126160000).
    const dup = await request.post('/api/parties/suppliers/local', {
      headers: headers(adminToken),
      data: { storeId: storeA.id, name: `Otro Nombre Mismo Telefono ${RUN_TAG}`, phone: '+53 555 0300' },
    });
    expect(dup.status(), `body: ${await dup.text()}`).toBe(409);
    const dupJson = await dup.json();
    expect(dupJson.error).toBe('ERR_SUPPLIER_DUPLICATE_SUSPECTED');
    expect(String(dupJson.message)).toContain('candidatos');

    // Confirmación explícita con motivo → crea y audita.
    const confirm = await request.post('/api/parties/suppliers/local', {
      headers: headers(adminToken),
      data: {
        storeId: storeA.id,
        name: `Otro Nombre Mismo Telefono ${RUN_TAG}`,
        phone: '+53 555 0300',
        confirmDuplicate: true,
        duplicateReason: 'Confirmado explícitamente en E2E PILOT-009',
      },
    });
    expect(confirm.status(), `body: ${await confirm.text()}`).toBe(200);
    const confirmJson = await confirm.json();
    const dupSupplierId = confirmJson.supplier?.id as string;
    expect(dupSupplierId).toBeTruthy();
    await sb.delete('suppliers', `id=eq.${dupSupplierId}`);
  });

  test('E2E-PAR-012 (P1) activar tercero compartido en la tienda B → filas locales vinculadas', async ({ request }: { request: APIRequestContext }) => {
    // Reconectar A (limpiada en PAR-010 context) y conectar B, luego activar.
    await request.post('/api/parties/catalog/connect', { headers: headers(adminToken), data: { storeId: storeA.id } });
    const connectB = await request.post('/api/parties/catalog/connect', { headers: headers(adminToken), data: { storeId: storeB.id } });
    expect(connectB.status()).toBe(200);

    // Crear un tercero nuevo en A y activarlo en B.
    const create = await request.post('/api/parties', {
      headers: headers(adminToken),
      data: { storeId: storeA.id, name: `Compartido E2E ${RUN_TAG}`, isClient: true, isSupplier: false },
    });
    expect(create.status(), `body: ${await create.text()}`).toBe(200);
    const partyId = (await create.json()).master_party_id as string;

    const activate = await request.post(`/api/parties/${partyId}/activate`, {
      headers: headers(adminToken),
      data: { storeId: storeB.id },
    });
    expect(activate.status(), `body: ${await activate.text()}`).toBe(200);
    const actJson = await activate.json();
    expect(actJson.status).toBe('success');

    // La tienda B tiene su fila local de cliente vinculada al maestro.
    const custB = await sb.select('customers', `master_party_id=eq.${partyId}&select=id,store_id`);
    const enB = custB.find((c: any) => c.store_id === storeB.id);
    expect(enB, 'la activación crea la fila local en la tienda B').toBeTruthy();

    // Limpieza del tercero de este escenario.
    await sb.delete('customers', `master_party_id=eq.${partyId}`);
    await sb.delete('party_change_log', `master_party_id=eq.${partyId}`);
    await sb.delete('master_parties', `id=eq.${partyId}`);
  });
});
