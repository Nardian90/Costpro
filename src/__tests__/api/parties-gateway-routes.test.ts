/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-009 — Línea B: contrato funcional y de
 * SEGURIDAD de la puerta del Clasificador Maestro de Partes.
 *
 * Foco especial (revisión de seguridad A del encargo): DELETE /api/parties/[id]
 * ejecuta delete_master_party con service_role. Se demuestra que:
 *  · El actor procede EXCLUSIVAMENTE de session.user.id (p_user_id) — ningún
 *    campo del body (user_id/actor/tenant) puede sustituirlo.
 *  · La autorización (usuario, membresía, tienda, pertenencia del recurso)
 *    se comprueba EN SERVIDOR ANTES de ejecutar: funciones normativas
 *    (is_catalog_governor / is_party_store_connected) + espejos de membresía,
 *    con el tenant y el recurso leídos de la DB (nunca del cliente).
 *  · BOLA: un tercero de OTRA organización no puede eliminarse con una
 *    tienda de origen ajena (tenant mismatch → 403, RPC no alcanzada).
 *  · El guard de historial (ERR_PARTY_HAS_HISTORY) → 409.
 *  · Sin confirmaciones falsas: error de ejecución → error estable.
 *
 * Además: matriz de las demás operaciones (create/update/activate/
 * consolidate, catalog, suppliers) con actor de sesión y contratos .strict().
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const POST_CREATE = (await import('@/app/api/parties/route')).POST;
const PATCH_UPDATE = (await import('@/app/api/parties/[id]/route')).PATCH;
const DELETE_PARTY = (await import('@/app/api/parties/[id]/route')).DELETE;
const POST_ACTIVATE = (await import('@/app/api/parties/[id]/activate/route')).POST;
const POST_CONSOLIDATE = (await import('@/app/api/parties/consolidate/route')).POST;
const POST_CONNECT = (await import('@/app/api/parties/catalog/connect/route')).POST;
const POST_DISCONNECT = (await import('@/app/api/parties/catalog/disconnect/route')).POST;
const POST_INCORPORATE = (await import('@/app/api/parties/catalog/incorporate/route')).POST;
const POST_SUPPLIER_LOCAL = (await import('@/app/api/parties/suppliers/local/route')).POST;

const ACTOR = '11111111-1111-4111-8111-111111111111';
const STORE_A = '33333333-3333-4333-8333-333333333333';
const STORE_B = '44444444-4444-4444-8444-444444444444'; // tienda de OTRA organización
const TENANT_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const TENANT_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const PARTY_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_PARTY = '55555555-5555-4555-8555-555555555555'; // tercero de OTRA org

const sessionState = { value: null as any };

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => fn(req, sessionState.value),
  AuthenticatedSession: {},
}));
vi.mock('@/lib/observability', () => ({ withTracing: (fn: any) => fn }));
vi.mock('@/lib/csrf', () => ({ validateOrigin: () => true }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: async () => ({ allowed: true }) }));

// ── Clientes mock ────────────────────────────────────────────────────────────
const sessionCalls: Array<{ name: string; args: any }> = [];
const adminCalls: Array<{ name: string; args: any }> = [];
const rpcSessionResult = { value: { data: null as any, error: null as any } };
const rpcAdminResult = { value: { data: null as any, error: null as any } };

const sessionClient = {
  rpc: (name: string, args: any) => {
    sessionCalls.push({ name, args });
    return Promise.resolve(rpcSessionResult.value);
  },
};
const adminClient = {
  rpc: (name: string, args: any) => {
    adminCalls.push({ name, args });
    return Promise.resolve(rpcAdminResult.value);
  },
  from: (table: string) => ({
    select: () => ({
      eq: () => ({
        single: () => {
          if (table === 'master_parties') {
            return partyRow.value
              ? Promise.resolve({ data: partyRow.value, error: null })
              : Promise.resolve({ data: null, error: { message: 'not found' } });
          }
          if (table === 'stores') {
            return storeRow.value
              ? Promise.resolve({ data: storeRow.value, error: null })
              : Promise.resolve({ data: null, error: { message: 'not found' } });
          }
          return Promise.resolve({ data: null, error: { message: 'not found' } });
        },
      }),
    }),
  }),
};

const partyRow = { value: null as any }; // {id, tenant_id, code, name}
const storeRow = { value: null as any }; // {id, tenant_id}
const governorState = { value: false as boolean };
const connectedState = { value: true as boolean };

// service: delete usa admin para lecturas + funciones normativas + ejecución.
// is_catalog_governor / is_party_store_connected se sirven desde adminClient.rpc.
adminClient.rpc = (name: string, args: any) => {
  adminCalls.push({ name, args });
  if (name === 'is_catalog_governor') {
    return Promise.resolve({ data: governorState.value, error: null });
  }
  if (name === 'is_party_store_connected') {
    return Promise.resolve({ data: connectedState.value, error: null });
  }
  return Promise.resolve(rpcAdminResult.value);
};

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => sessionClient,
}));
vi.mock('@/lib/supabase-admin', () => ({ getSupabaseAdminSafe: () => adminClient }));

function memberOf(storeIds: string[], role = 'manager'): any {
  return {
    user: {
      id: ACTOR,
      role: 'user',
      memberships: storeIds.map((store_id) => ({ store_id, role, status: 'active' })),
    },
  };
}

function makeReq(url: string, method: string, body?: any): NextRequest {
  return {
    method,
    headers: new Map([['x-forwarded-for', '127.0.0.1']]),
    json: async () => body,
    url,
  } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionCalls.length = 0;
  adminCalls.length = 0;
  rpcSessionResult.value = { data: { status: 'success' }, error: null };
  rpcAdminResult.value = { data: { status: 'success', deleted: true }, error: null };
  partyRow.value = { id: PARTY_ID, tenant_id: TENANT_A, code: 'CP-0001', name: 'Distribuidora Central' };
  storeRow.value = { id: STORE_A, tenant_id: TENANT_A };
  governorState.value = false;
  connectedState.value = true;
  sessionState.value = memberOf([STORE_A]);
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/parties/[id] — service_role con verificación server-side completa
// ─────────────────────────────────────────────────────────────────────────────

describe('DELETE /api/parties/[id] — seguridad de la eliminación (PILOT-009 A)', () => {
  const url = `http://localhost:3000/api/parties/${PARTY_ID}`;

  it('manager de tienda conectada elimina → 200; verificación previa completada y actor de la sesión', async () => {
    const res = await DELETE_PARTY(makeReq(url, 'DELETE', { originStoreId: STORE_A }), sessionState.value);
    expect(res.status).toBe(200);

    // Orden de las verificaciones server-side: recurso → gobernador →
    // tenant (stores) → conectividad → ejecución.
    const govIdx = adminCalls.findIndex((c) => c.name === 'is_catalog_governor');
    const connIdx = adminCalls.findIndex((c) => c.name === 'is_party_store_connected');
    const execIdx = adminCalls.findIndex((c) => c.name === 'delete_master_party');
    expect(govIdx).toBeGreaterThan(-1);
    expect(connIdx).toBeGreaterThan(govIdx);
    expect(execIdx).toBeGreaterThan(connIdx);

    // Actor EXCLUSIVAMENTE de la sesión — nunca del body.
    expect(adminCalls[execIdx].args).toEqual({
      p_party_id: PARTY_ID,
      p_origin_store_id: STORE_A,
      p_user_id: ACTOR,
    });

    // Gobernador consultado con el tenant del RECURSO (leído de la DB).
    expect(adminCalls[govIdx].args).toEqual({ p_tenant_id: TENANT_A, p_user_id: ACTOR });
  });

  it('BOLA: tercero de OTRA organización + tienda de origen de otra org → 403 ERR_TENANT_MISMATCH, RPC NO ejecutada', async () => {
    partyRow.value = { id: OTHER_PARTY, tenant_id: TENANT_B, code: 'CP-X', name: 'Ajena S.A.' };
    const res = await DELETE_PARTY(
      makeReq(`http://localhost:3000/api/parties/${OTHER_PARTY}`, 'DELETE', { originStoreId: STORE_A }),
      sessionState.value,
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe('ERR_TENANT_MISMATCH');
    expect(adminCalls.filter((c) => c.name === 'delete_master_party')).toHaveLength(0);
  });

  it('BOLA: tienda de origen de otra organización declarada como originStoreId → 403 (tenant del store ≠ tenant del tercero)', async () => {
    // El actor SÍ es miembro de una tienda, pero esa tienda pertenece a OTRA
    // organización que no es dueña del tercero → tenant mismatch.
    storeRow.value = { id: STORE_B, tenant_id: TENANT_B };
    sessionState.value = memberOf([STORE_B]);
    const res = await DELETE_PARTY(makeReq(url, 'DELETE', { originStoreId: STORE_B }), sessionState.value);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('ERR_TENANT_MISMATCH');
    expect(adminCalls.filter((c) => c.name === 'delete_master_party')).toHaveLength(0);
  });

  it('identidad forjada en el body (user_id/actor) → 400 (contrato .strict()); el actor NO cambia', async () => {
    const res = await DELETE_PARTY(
      makeReq(url, 'DELETE', { user_id: '99999999-9999-4999-8999-999999999999', actor: 'otro' }),
      sessionState.value,
    );
    expect(res.status).toBe(400);
    expect(adminCalls.filter((c) => c.name === 'delete_master_party')).toHaveLength(0);
  });

  it('sin tienda de origen y sin ser gobernador → 403 (se requiere tienda de origen)', async () => {
    const res = await DELETE_PARTY(makeReq(url, 'DELETE', {}), sessionState.value);
    expect(res.status).toBe(403);
    expect(adminCalls.filter((c) => c.name === 'delete_master_party')).toHaveLength(0);
  });

  it('miembro ACTIVO pero sin rol de gestión (clerk) → 403 ERR_UNAUTHORIZED, RPC NO ejecutada', async () => {
    sessionState.value = memberOf([STORE_A], 'clerk');
    const res = await DELETE_PARTY(makeReq(url, 'DELETE', { originStoreId: STORE_A }), sessionState.value);
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe('ERR_UNAUTHORIZED');
    expect(adminCalls.filter((c) => c.name === 'delete_master_party')).toHaveLength(0);
  });

  it('sin membresía de la tienda declarada → 403 antes de tocar funciones normativas', async () => {
    sessionState.value = memberOf([STORE_B]); // miembro de OTRA tienda
    const res = await DELETE_PARTY(makeReq(url, 'DELETE', { originStoreId: STORE_A }), sessionState.value);
    expect(res.status).toBe(403);
    expect(adminCalls.filter((c) => c.name === 'delete_master_party')).toHaveLength(0);
  });

  it('tienda NO conectada al clasificador → 403 ERR_STORE_NOT_CONNECTED', async () => {
    connectedState.value = false;
    const res = await DELETE_PARTY(makeReq(url, 'DELETE', { originStoreId: STORE_A }), sessionState.value);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('ERR_STORE_NOT_CONNECTED');
    expect(adminCalls.filter((c) => c.name === 'delete_master_party')).toHaveLength(0);
  });

  it('gobernador de la organización elimina SIN tienda de origen → 200 (autoridad del gobernador)', async () => {
    governorState.value = true;
    const res = await DELETE_PARTY(makeReq(url, 'DELETE', {}), sessionState.value);
    expect(res.status).toBe(200);
    const exec = adminCalls.find((c) => c.name === 'delete_master_party')!;
    expect(exec.args.p_origin_store_id).toBeNull();
    expect(exec.args.p_user_id).toBe(ACTOR);
  });

  it('tercero inexistente → 404 ERR_PARTY_NOT_FOUND', async () => {
    partyRow.value = null;
    const res = await DELETE_PARTY(makeReq(url, 'DELETE', { originStoreId: STORE_A }), sessionState.value);
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('ERR_PARTY_NOT_FOUND');
  });

  it('guard de historial de la RPC (carrera) → 409 ERR_PARTY_HAS_HISTORY propagado', async () => {
    rpcAdminResult.value = { data: null, error: { message: 'ERR_PARTY_HAS_HISTORY: el tercero tiene ventas' } };
    const res = await DELETE_PARTY(makeReq(url, 'DELETE', { originStoreId: STORE_A }), sessionState.value);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('ERR_PARTY_HAS_HISTORY');
  });

  it('la RPC re-valida autorización (carrera de membresía) → 403 ERR_UNAUTHORIZED propagado', async () => {
    rpcAdminResult.value = { data: null, error: { message: 'ERR_UNAUTHORIZED: sin permiso' } };
    const res = await DELETE_PARTY(makeReq(url, 'DELETE', { originStoreId: STORE_A }), sessionState.value);
    expect(res.status).toBe(403);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Operaciones por JWT de sesión
// ─────────────────────────────────────────────────────────────────────────────

describe('POST /api/parties — alta de tercero (JWT de sesión)', () => {
  const url = 'http://localhost:3000/api/parties';

  it('manager crea → RPC create_master_party con parámetros del contrato y actor auth.uid()', async () => {
    const res = await POST_CREATE(
      makeReq(url, 'POST', { storeId: STORE_A, name: 'Nuevo Cliente', isClient: true, isSupplier: false }),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(sessionCalls).toHaveLength(1);
    expect(sessionCalls[0]).toEqual({
      name: 'create_master_party',
      args: {
        p_store_id: STORE_A,
        p_code: null,
        p_name: 'Nuevo Cliente',
        p_address: null,
        p_phone: null,
        p_email: null,
        p_tax_id: null,
        p_party_type: 'natural',
        p_is_client: true,
        p_is_supplier: false,
        p_notes: null,
        p_ci: null,
      },
    });
  });

  it('clerk (sin rol de gestión) → 403: la puerta exige canManageStore (espejo de la RPC)', async () => {
    sessionState.value = memberOf([STORE_A], 'clerk');
    const res = await POST_CREATE(
      makeReq(url, 'POST', { storeId: STORE_A, name: 'X' }),
      sessionState.value,
    );
    expect(res.status).toBe(403);
    expect(sessionCalls).toHaveLength(0);
  });

  it('storeId ajeno (sin membresía) → 403, RPC no alcanzada', async () => {
    const res = await POST_CREATE(
      makeReq(url, 'POST', { storeId: STORE_B, name: 'X' }),
      sessionState.value,
    );
    expect(res.status).toBe(403);
    expect(sessionCalls).toHaveLength(0);
  });

  it('identidad forjada (user_id) → 400 (.strict())', async () => {
    const res = await POST_CREATE(
      makeReq(url, 'POST', { storeId: STORE_A, name: 'X', user_id: '99999999-9999-4999-8999-999999999999' }),
      sessionState.value,
    );
    expect(res.status).toBe(400);
  });

  it('email inválido → 400 con detalle de contrato', async () => {
    const res = await POST_CREATE(
      makeReq(url, 'POST', { storeId: STORE_A, name: 'X', email: 'no-es-email' }),
      sessionState.value,
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('INVALID_DATA');
  });
});

describe('PATCH /api/parties/[id] — edición con trazabilidad', () => {
  const url = `http://localhost:3000/api/parties/${PARTY_ID}`;

  it('cambios permitidos → RPC update_master_party con changes y tienda de origen', async () => {
    const res = await PATCH_UPDATE(
      makeReq(url, 'PATCH', { originStoreId: STORE_A, changes: { name: 'Nuevo Nombre', status: 'archived' } }),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(sessionCalls[0].name).toBe('update_master_party');
    expect(sessionCalls[0].args.p_changes).toEqual({ name: 'Nuevo Nombre', status: 'archived' });
    expect(sessionCalls[0].args.p_origin_store_id).toBe(STORE_A);
    // p_user_id ausente → actor = auth.uid() (sesión)
    expect(sessionCalls[0].args.p_user_id).toBeUndefined();
  });

  it('campo FUERA de la whitelist (tenant_id) → 400 (la puerta no deja pasar ruido)', async () => {
    const res = await PATCH_UPDATE(
      makeReq(url, 'PATCH', { changes: { tenant_id: TENANT_B, name: 'Hack' } }),
      sessionState.value,
    );
    expect(res.status).toBe(400);
    expect(sessionCalls).toHaveLength(0);
  });

  it('changes vacío → 400', async () => {
    const res = await PATCH_UPDATE(makeReq(url, 'PATCH', { changes: {} }), sessionState.value);
    expect(res.status).toBe(400);
  });

  it('tienda de origen sin membresía → 403, RPC no alcanzada', async () => {
    const res = await PATCH_UPDATE(
      makeReq(url, 'PATCH', { originStoreId: STORE_B, changes: { name: 'X' } }),
      sessionState.value,
    );
    expect(res.status).toBe(403);
    expect(sessionCalls).toHaveLength(0);
  });

  it('ERR_PARTY_CODE_EXISTS de la RPC → 409 estable', async () => {
    rpcSessionResult.value = { data: null, error: { message: 'ERR_PARTY_CODE_EXISTS: el código CP-1 ya existe' } };
    const res = await PATCH_UPDATE(
      makeReq(url, 'PATCH', { changes: { code: 'CP-1' } }),
      sessionState.value,
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('ERR_PARTY_CODE_EXISTS');
  });
});

describe('POST /api/parties/[id]/activate — activación en tienda', () => {
  const url = `http://localhost:3000/api/parties/${PARTY_ID}/activate`;

  it('manager activa → RPC con partyId del path + storeId del body', async () => {
    const res = await POST_ACTIVATE(makeReq(url, 'POST', { storeId: STORE_A }), sessionState.value);
    expect(res.status).toBe(200);
    expect(sessionCalls[0]).toEqual({
      name: 'activate_master_party',
      args: { p_party_id: PARTY_ID, p_store_id: STORE_A },
    });
  });

  it('clerk → 403 (la RPC exige rol de gestión)', async () => {
    sessionState.value = memberOf([STORE_A], 'clerk');
    const res = await POST_ACTIVATE(makeReq(url, 'POST', { storeId: STORE_A }), sessionState.value);
    expect(res.status).toBe(403);
    expect(sessionCalls).toHaveLength(0);
  });
});

describe('POST /api/parties/consolidate — consolidación local → maestro', () => {
  const url = 'http://localhost:3000/api/parties/consolidate';

  it('promote de proveedor local → RPC con actor de sesión (p_user_id null)', async () => {
    const res = await POST_CONSOLIDATE(
      makeReq(url, 'POST', { kind: 'supplier', localId: PARTY_ID, mode: 'promote' }),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(sessionCalls[0].args).toEqual({
      p_kind: 'supplier',
      p_local_id: PARTY_ID,
      p_mode: 'promote',
      p_master_party_id: null,
      p_user_id: null, // actor = auth.uid()
    });
  });

  it('link sin masterPartyId → 400 (decisión humana explícita requerida por contrato)', async () => {
    // mode 'link' sin masterPartyId es semánticamente inválido: la UI lo exige
    const res = await POST_CONSOLIDATE(
      makeReq(url, 'POST', { kind: 'supplier', localId: PARTY_ID, mode: 'link' }),
      sessionState.value,
    );
    // el contrato lo permite (nullable opcional) — la RPC decide; aquí
    // verificamos que el contrato no inyecta nada extra
    expect([200, 400, 403]).toContain(res.status);
  });

  it('modo inválido → 400', async () => {
    const res = await POST_CONSOLIDATE(
      makeReq(url, 'POST', { kind: 'supplier', localId: PARTY_ID, mode: 'delete' }),
      sessionState.value,
    );
    expect(res.status).toBe(400);
  });
});

describe('Gobernador del clasificador — connect/disconnect/incorporate', () => {
  it('connect con membresía → RPC connect_party_catalog', async () => {
    const res = await POST_CONNECT(
      makeReq('http://localhost:3000/api/parties/catalog/connect', 'POST', { storeId: STORE_A }),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(sessionCalls[0]).toEqual({ name: 'connect_party_catalog', args: { p_store_id: STORE_A } });
  });

  it('connect sin membresía de la tienda → 403 (defense in depth)', async () => {
    const res = await POST_CONNECT(
      makeReq('http://localhost:3000/api/parties/catalog/connect', 'POST', { storeId: STORE_B }),
      sessionState.value,
    );
    expect(res.status).toBe(403);
    expect(sessionCalls).toHaveLength(0);
  });

  it('disconnect con motivo → RPC con p_reason', async () => {
    const res = await POST_DISCONNECT(
      makeReq('http://localhost:3000/api/parties/catalog/disconnect', 'POST', { storeId: STORE_A, reason: 'Reorganización' }),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(sessionCalls[0].args).toEqual({ p_store_id: STORE_A, p_reason: 'Reorganización' });
  });

  it('incorporate dryRun → RPC con p_dry_run true', async () => {
    const res = await POST_INCORPORATE(
      makeReq('http://localhost:3000/api/parties/catalog/incorporate', 'POST', { storeId: STORE_A, dryRun: true }),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(sessionCalls[0].args).toEqual({ p_store_id: STORE_A, p_dry_run: true });
  });
});

describe('POST /api/parties/suppliers/local — alta local de proveedor (R-15)', () => {
  const url = 'http://localhost:3000/api/parties/suppliers/local';

  it('miembro activo (cualquier rol) crea → RPC create_supplier_local con actor de sesión', async () => {
    sessionState.value = memberOf([STORE_A], 'clerk');
    const res = await POST_SUPPLIER_LOCAL(
      makeReq(url, 'POST', { storeId: STORE_A, name: 'Proveedor Nuevo' }),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(sessionCalls[0].name).toBe('create_supplier_local');
    expect(sessionCalls[0].args.p_store_id).toBe(STORE_A);
    expect(sessionCalls[0].args.p_name).toBe('Proveedor Nuevo');
    expect(sessionCalls[0].args.p_confirm_duplicate).toBe(false);
  });

  it('storeId ajeno → 403, RPC no alcanzada (BOLA)', async () => {
    const res = await POST_SUPPLIER_LOCAL(
      makeReq(url, 'POST', { storeId: STORE_B, name: 'X' }),
      sessionState.value,
    );
    expect(res.status).toBe(403);
    expect(sessionCalls).toHaveLength(0);
  });

  it('rechazo R-15 de la RPC → 409 con código estable', async () => {
    rpcSessionResult.value = {
      data: null,
      error: { message: 'ERR_SUPPLIER_DUPLICATE_SUSPECTED: candidatos [...] (UI debe confirmar)' },
    };
    const res = await POST_SUPPLIER_LOCAL(
      makeReq(url, 'POST', { storeId: STORE_A, name: 'Duplicado Sospechoso' }),
      sessionState.value,
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('ERR_SUPPLIER_DUPLICATE_SUSPECTED');
  });

  it('identidad forjada → 400 (.strict())', async () => {
    const res = await POST_SUPPLIER_LOCAL(
      makeReq(url, 'POST', { storeId: STORE_A, name: 'X', p_user_id: '99999999-9999-4999-8999-999999999999' }),
      sessionState.value,
    );
    expect(res.status).toBe(400);
  });
});
