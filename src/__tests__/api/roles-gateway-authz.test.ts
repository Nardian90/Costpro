/**
 * PILOT-008 — Puerta /api/roles: autorización, contratos y guard de uso.
 * ============================================================================
 * El middleware withAuth NO se mockea: se ejecuta el real para demostrar el
 * contract de seguridad (mismo patrón que users-reset-password-authz.test.ts):
 *   - Sin sesión                      → 401
 *   - Sesión sin nivel admin GLOBAL   → 403 (clerk / encargado / manager de
 *     tienda: la policy efectiva es is_admin() = profiles.role IN
 *     ('admin','superadmin') — RLS «Roles manage» espejada en la puerta)
 *   - admin / superadmin global       → llega al handler y opera por la puerta
 *
 * Solo se mockean las fronteras externas: getServerSession (JWT → sesión),
 * el cliente admin de Supabase (enrichment de withAuth) y el cliente de la
 * sesión del usuario (getSupabaseForSession — tabla roles / profiles).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GET as rolesGet, POST as rolesPost } from '@/app/api/roles/route';
import { PATCH as rolePatch, DELETE as roleDelete } from '@/app/api/roles/[id]/route';

// ─── Frontera 1: sesión controlada por caso ──────────────────────────────────
const sessionValue = { value: null as any };
vi.mock('@/lib/auth', () => ({
  getServerSession: async () => sessionValue.value,
}));

vi.mock('@/lib/rls-middleware', () => ({
  activateTenantRLS: vi.fn(async () => {}),
}));

// ─── Frontera 2: cliente admin (enrichment de withAuth) ─────────────────────
const profileRole = { value: null as string | null };
vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: () => ({
    from: (table: string) => {
      if (table === 'profiles') {
        const afterEq: any = {};
        const singleImpl = async () =>
          profileRole.value
            ? { data: { role: profileRole.value, roles: [profileRole.value] }, error: null }
            : { data: null, error: { message: 'no rows' } };
        afterEq.is = () => ({ single: singleImpl });
        afterEq.single = singleImpl;
        return { select: () => ({ eq: () => afterEq }) };
      }
      if (table === 'user_store_memberships') {
        const chain: any = {};
        chain.select = () => chain;
        chain.eq = () => chain;
        chain.then = (res?: any, rej?: any) =>
          Promise.resolve({ data: [], error: null }).then(res, rej);
        return chain;
      }
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({ data: null, error: null }),
          }),
        }),
      };
    },
  }),
}));

// ─── Frontera 3: cliente de la sesión del usuario (tabla roles / profiles) ───
const rolesTable = {
  // Estado controlado por cada test.
  selectAllResult: { data: [] as any[], error: null as any },
  insertResult: { data: null as any, error: null as any },
  updateResult: { data: null as any, error: null as any },
  deleteResult: { data: null, error: null as any },
  existingRole: { data: null as any, error: null as any },
};
const profilesTable = {
  countResult: { count: 0 as number | null, error: null as any },
};
const insertedRows: any[] = [];
const updatedRows: any[] = [];
const deletedIds: string[] = [];

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => ({
    from: (table: string) => {
      if (table === 'roles') {
        const chain: any = {};
        chain.select = vi.fn(() => {
          const after = { order: vi.fn(async () => rolesTable.selectAllResult) };
          const maybeSingle = vi.fn(async () => rolesTable.existingRole);
          const single = vi.fn(async () =>
            rolesTable.updateResult.data
              ? { data: rolesTable.updateResult.data, error: null }
              : { data: null, error: rolesTable.updateResult.error }
          );
          return { ...after, maybeSingle, single, eq: null };
        });
        chain.insert = vi.fn((row: any) => {
          insertedRows.push(row);
          return { select: () => ({ single: async () => rolesTable.insertResult }) };
        });
        chain.update = vi.fn((row: any) => {
          updatedRows.push(row);
          return {
            eq: vi.fn(() => ({
              select: () => ({ single: async () =>
                rolesTable.updateResult.data
                  ? { data: rolesTable.updateResult.data, error: null }
                  : { data: null, error: rolesTable.updateResult.error }
              }),
            })),
          };
        });
        chain.delete = vi.fn(() => ({
          eq: vi.fn((_: string, id: string) => {
            deletedIds.push(id);
            return rolesTable.deleteResult;
          }),
        }));
        // select('id, name').eq(id).maybeSingle() — verificación de existencia del DELETE
        chain.__selectNamed = true;
        return {
          select: (cols: string) => {
            if (cols === '*') {
              const after = { order: vi.fn(async () => rolesTable.selectAllResult) };
              return after;
            }
            // select('id, name') o select('id') → .eq().maybeSingle()
            return {
              eq: vi.fn(() => ({ maybeSingle: async () => rolesTable.existingRole })),
            };
          },
          insert: chain.insert,
          update: chain.update,
          delete: chain.delete,
        };
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              // count head:true → { count, error }
              then: (res?: any, rej?: any) =>
                Promise.resolve({
                  count: profilesTable.countResult.count,
                  error: profilesTable.countResult.error,
                }).then(res, rej),
            }),
          }),
        };
      }
      throw new Error(`tabla inesperada en sesión mock: ${table}`);
    },
  }),
}));

// ─── Helpers ─────────────────────────────────────────────────────────────────
const USER_ID = '8f1d2a34-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ROLE_ID = '11111111-2222-4333-8333-333333333333';

function mkSession(role: string) {
  return {
    user: { id: USER_ID, email: 't@t.com', role, memberships: [] },
    token: 'test-token',
  };
}

function mkRequest(method: string, body?: unknown, url = 'http://localhost/api/roles'): Request {
  return new Request(url, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
  }) as unknown as Request;
}

function mkIdRequest(method: string, id: string, body?: unknown): Request {
  return mkRequest(method, body, `http://localhost/api/roles/${id}`);
}

function mkIdCtx(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

const VALID_BODY = {
  name: 'Auditor Externo',
  permissions: { views: ['Dashboard', 'Reports'], all: false },
  is_default: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  insertedRows.length = 0;
  updatedRows.length = 0;
  deletedIds.length = 0;
  sessionValue.value = null;
  profileRole.value = null;
  rolesTable.selectAllResult = { data: [], error: null };
  rolesTable.insertResult = { data: { id: ROLE_ID, ...VALID_BODY }, error: null };
  rolesTable.updateResult = { data: null, error: null };
  rolesTable.deleteResult = { data: null, error: null };
  rolesTable.existingRole = { data: { id: ROLE_ID, name: 'X' }, error: null };
  profilesTable.countResult = { count: 0, error: null };
});

describe('GET /api/roles — lectura por la puerta', () => {
  it('sin sesión → 401', async () => {
    sessionValue.value = null;
    const res = await rolesGet(mkRequest('GET') as any);
    expect(res.status).toBe(401);
  });

  it('con sesión clerk (lectura histórica: cualquier autenticado) → 200 con data', async () => {
    sessionValue.value = mkSession('clerk');
    profileRole.value = 'clerk';
    rolesTable.selectAllResult = {
      data: [{ id: ROLE_ID, name: 'Admin', permissions: { views: [], all: true }, is_default: false }],
      error: null,
    };
    const res = await rolesGet(mkRequest('GET') as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toHaveLength(1);
    expect(body.data[0].name).toBe('Admin');
  });
});

describe('POST /api/roles — creación con autorización admin global', () => {
  it('sin sesión → 401', async () => {
    sessionValue.value = null;
    const res = await rolesPost(mkRequest('POST', VALID_BODY) as any);
    expect(res.status).toBe(401);
  });

  it('clerk (sin nivel admin) → 403 y SIN insert', async () => {
    sessionValue.value = mkSession('clerk');
    profileRole.value = 'clerk';
    const res = await rolesPost(mkRequest('POST', VALID_BODY) as any);
    expect(res.status).toBe(403);
    expect(insertedRows).toHaveLength(0);
  });

  it('encargado global → 403 (la política es admin/superadmin, no jerarquía)', async () => {
    sessionValue.value = mkSession('encargado');
    profileRole.value = 'encargado';
    const res = await rolesPost(mkRequest('POST', VALID_BODY) as any);
    expect(res.status).toBe(403);
    expect(insertedRows).toHaveLength(0);
  });

  it('membership admin de tienda NO basta (usuario encargado con membership admin) → 403', async () => {
    sessionValue.value = {
      user: {
        id: USER_ID, email: 't@t.com', role: 'encargado',
        memberships: [{ store_id: 'store-x', role: 'admin', status: 'active' }],
      },
      token: 'test-token',
    };
    const res = await rolesPost(mkRequest('POST', VALID_BODY) as any);
    expect(res.status).toBe(403);
    expect(insertedRows).toHaveLength(0);
  });

  it('admin → 201 con insert validado', async () => {
    sessionValue.value = mkSession('admin');
    const res = await rolesPost(mkRequest('POST', VALID_BODY) as any);
    expect(res.status).toBe(201);
    expect(insertedRows).toHaveLength(1);
    expect(insertedRows[0]).toEqual({
      name: 'Auditor Externo',
      permissions: { views: ['Dashboard', 'Reports'], all: false },
      is_default: false,
    });
  });

  it('superadmin → 201 (mismo nivel administrativo)', async () => {
    sessionValue.value = mkSession('superadmin');
    const res = await rolesPost(mkRequest('POST', VALID_BODY) as any);
    expect(res.status).toBe(201);
  });

  it('nombre duplicado (23505) → 409 ERR_ROLE_NAME_EXISTS', async () => {
    sessionValue.value = mkSession('admin');
    rolesTable.insertResult = {
      data: null,
      error: { code: '23505', message: 'duplicate key' },
    };
    const res = await rolesPost(mkRequest('POST', VALID_BODY) as any);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe('ERR_ROLE_NAME_EXISTS');
  });

  it('RLS divergence (42501) → 403 fail-closed', async () => {
    sessionValue.value = mkSession('admin');
    rolesTable.insertResult = {
      data: null,
      error: { code: '42501', message: 'new row violates row-level security' },
    };
    const res = await rolesPost(mkRequest('POST', VALID_BODY) as any);
    expect(res.status).toBe(403);
  });

  it('vista fuera del catálogo → 400 (contrato estricto)', async () => {
    sessionValue.value = mkSession('admin');
    const res = await rolesPost(
      mkRequest('POST', { ...VALID_BODY, permissions: { views: ['NuclearLaunch'], all: false } }) as any,
    );
    expect(res.status).toBe(400);
    expect(insertedRows).toHaveLength(0);
  });

  it('campos internos desconocidos → 400 (.strict)', async () => {
    sessionValue.value = mkSession('admin');
    const res = await rolesPost(
      mkRequest('POST', { ...VALID_BODY, id: '00000000-0000-4000-8000-000000000000' }) as any,
    );
    expect(res.status).toBe(400);
    expect(insertedRows).toHaveLength(0);
  });

  it('nombre de 1 carácter → 400', async () => {
    sessionValue.value = mkSession('admin');
    const res = await rolesPost(
      mkRequest('POST', { ...VALID_BODY, name: 'A' }) as any,
    );
    expect(res.status).toBe(400);
  });
});

describe('PATCH /api/roles/[id] — actualización', () => {
  it('id inexistente (PGRST116) → 404 estable', async () => {
    sessionValue.value = mkSession('admin');
    rolesTable.updateResult = { data: null, error: { code: 'PGRST116', message: 'JSON object requested' } };
    const res = await rolePatch(mkIdRequest('PATCH', ROLE_ID, { name: 'Nuevo Nombre' }) as any, mkIdCtx(ROLE_ID));
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.code).toBe('ERR_ROLE_NOT_FOUND');
  });

  it('cuerpo vacío (sin campos editables) → 400', async () => {
    sessionValue.value = mkSession('admin');
    const res = await rolePatch(mkIdRequest('PATCH', ROLE_ID, {}) as any, mkIdCtx(ROLE_ID));
    expect(res.status).toBe(400);
  });

  it('id inválido (no uuid) → 400', async () => {
    sessionValue.value = mkSession('admin');
    const res = await rolePatch(mkIdRequest('PATCH', 'no-un-uuid', { name: 'X' }) as any, mkIdCtx(ROLE_ID));
    expect(res.status).toBe(400);
  });

  it('update válido → 200 con la fila', async () => {
    sessionValue.value = mkSession('admin');
    rolesTable.updateResult = { data: { id: ROLE_ID, name: 'Nuevo Nombre' }, error: null };
    const res = await rolePatch(mkIdRequest('PATCH', ROLE_ID, { name: 'Nuevo Nombre' }) as any, mkIdCtx(ROLE_ID));
    expect(res.status).toBe(200);
    expect(updatedRows).toEqual([{ name: 'Nuevo Nombre' }]);
  });
});

describe('DELETE /api/roles/[id] — guard de uso server-side', () => {
  it('rol inexistente → 404 (contrato explícito)', async () => {
    sessionValue.value = mkSession('admin');
    rolesTable.existingRole = { data: null, error: null };
    const res = await roleDelete(mkIdRequest('DELETE', ROLE_ID) as any, mkIdCtx(ROLE_ID));
    expect(res.status).toBe(404);
    expect(deletedIds).toHaveLength(0);
  });

  it('error de comprobación de uso → 500 ERR_USAGE_CHECK_FAILED (fail-closed, JAMÁS procede)', async () => {
    sessionValue.value = mkSession('admin');
    profilesTable.countResult = { count: null, error: { message: 'connection lost' } };
    const res = await roleDelete(mkIdRequest('DELETE', ROLE_ID) as any, mkIdCtx(ROLE_ID));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe('ERR_USAGE_CHECK_FAILED');
    expect(deletedIds).toHaveLength(0);
  });

  it('count=null (consulta fallida silenciosa) NO se interpreta como «sin usuarios»', async () => {
    sessionValue.value = mkSession('admin');
    profilesTable.countResult = { count: null, error: { message: 'timeout' } };
    const res = await roleDelete(mkIdRequest('DELETE', ROLE_ID) as any, mkIdCtx(ROLE_ID));
    expect(res.status).toBe(500);
    expect(deletedIds).toHaveLength(0);
  });

  it('rol EN USO (count>0) → 409 ERR_ROLE_IN_USE con el mensaje histórico', async () => {
    sessionValue.value = mkSession('admin');
    profilesTable.countResult = { count: 3, error: null };
    const res = await roleDelete(mkIdRequest('DELETE', ROLE_ID) as any, mkIdCtx(ROLE_ID));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe('ERR_ROLE_IN_USE');
    expect(body.error).toContain('siendo utilizado');
    expect(deletedIds).toHaveLength(0);
  });

  it('concurrencia: FK 23503 durante el DELETE → 409 ERR_ROLE_IN_USE', async () => {
    sessionValue.value = mkSession('admin');
    rolesTable.deleteResult = { data: null, error: { code: '23503', message: 'violates foreign key' } };
    const res = await roleDelete(mkIdRequest('DELETE', ROLE_ID) as any, mkIdCtx(ROLE_ID));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe('ERR_ROLE_IN_USE');
  });

  it('sin usuarios → 200 con contrato explícito { success, deletedId }', async () => {
    sessionValue.value = mkSession('admin');
    const res = await roleDelete(mkIdRequest('DELETE', ROLE_ID) as any, mkIdCtx(ROLE_ID));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, deletedId: ROLE_ID });
    expect(deletedIds).toEqual([ROLE_ID]);
  });

  it('sin nivel admin → 403 (guard de uso ni se consulta)', async () => {
    sessionValue.value = mkSession('clerk');
    profilesTable.countResult = { count: 0, error: null };
    const res = await roleDelete(mkIdRequest('DELETE', ROLE_ID) as any, mkIdCtx(ROLE_ID));
    expect(res.status).toBe(403);
    expect(deletedIds).toHaveLength(0);
  });
});
