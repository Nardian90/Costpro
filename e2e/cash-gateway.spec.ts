/**
 * E2E: Cash Gateway (ADNEGOCIO-GW-F6D-001 — F6d, paquete Caja) — STRICT
 * ASSERTIONS sobre la puerta del dominio Caja /api/cash-closures/*:
 *   - POST /api/cash-closures/declare (acción nueva — declaración de fondos
 *     en turno pendiente, reemplaza el UPDATE directo UI→tabla H-05)
 *   - POST /api/cash-closures/open (apertura autoritativa RPC — su fallback
 *     legado ahora vive server-side; el navegador ya no inserta jamás)
 *
 * Cobertura (nivel contrato, sin UI):
 *   - 401 sin sesión en TODAS las operaciones de escritura.
 *   - 400 payloads inválidos (closure_id no-UUID / negativos / 3 decimales).
 *   - 404 turno de otra tienda (scoping de recurso — clerk solo en piloto A)
 *     y turno inexistente: fin del éxito silencioso del update directo.
 *   - 409 turno CERRADO (inmutabilidad — declarar exige turno pendiente).
 *   - Round-trip REAL de declare: siembra determinista (turno pendiente con
 *     opening 500) → clerk declara → verificación persistida (valores
 *     declarados + arqueo server-side contra get_cash_shift_expected REAL)
 *     → restauración exacta (net delta 0).
 *   - Round-trip REAL de open: apertura por la puerta (RPC open_cash_shift
 *     existe en la BD aislada) → turno pendiente persistido con apertura
 *     canónica → restauración exacta.
 *
 * Entorno: BD aislada CostproE2E (guard fail-closed) + tiendas piloto del run.
 */
import { test, expect } from '@playwright/test';
import { signIn, sb, BASE_URL, ADMIN_EMAIL, ADMIN_PASS, CLERK_EMAIL, CLERK_PASS } from './fixtures/session.fixture';
import { readRunContext } from './fixtures/run-env';
import { rpcAsService } from './fixtures/session.fixture';

const DECLARE = '/api/cash-closures/declare';
const OPEN = '/api/cash-closures/open';

let adminToken = '';
let clerkToken = '';
let storeA = '';
let storeB = '';

test.beforeAll(async () => {
  const ctx = readRunContext();
  test.skip(!ctx, 'Requiere modo aislado (E2E_ISOLATION=1 con run provisionado)');
  if (!ctx) return;
  storeA = ctx.pilotStoreA.id;
  storeB = ctx.pilotStoreB.id;

  const admin = await signIn(ADMIN_EMAIL, ADMIN_PASS);
  adminToken = admin.token;
  adminUserId = admin.userId;
  const clerk = await signIn(CLERK_EMAIL, CLERK_PASS);
  clerkToken = clerk.token;
});

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** user_id del run (NOT NULL en cash_closures) para las siembras. */
let adminUserId = '';

/**
 * RETIRO de una fila de prueba: UPDATE a 'cerrado' (transición permitida por
 * el trigger prevent_cash_closure_edit — pendiente→cerrado NO está
 * bloqueada) para sacarla del índice único parcial one_pending_*.
 *
 * HALLAZGO PREEXISTENTE (documentado en el worklog F6d, NO se repara aquí
 * — exigiría migración fuera de alcance): el trigger prevent_cash_closure_edit
 * retorna NEW, que en BEFORE DELETE es NULL → PostgreSQL OMITE la fila y
 * PostgREST reporta 200 — los DELETE sobre cash_closures son no-op
 * silenciosos (verificado con sonda directa). Por eso la limpieza del E2E
 * usa UPDATE y el teardown del run (RPC e2e_hard_delete_store con bypass
 * transaccional de triggers) retira las filas junto con las tiendas piloto.
 */
function retireClosure(closureId: string) {
  return sb.update('cash_closures', `id=eq.${closureId}`, {
    status: 'cerrado',
    closed_at: '2026-12-01T00:00:00Z',
  });
}

/** Siembra determinista de un turno (pendiente o cerrado) en la tienda dada. */
function seedClosure(storeId: string, status: 'pendiente' | 'cerrado', declared: number, extra: Record<string, unknown> = {}) {
  return sb.insert('cash_closures', [{
    user_id: adminUserId, store_id: storeId, status,
    opening_balance: declared, declared_cash: declared, declared_vouchers: 0,
    ...extra,
  }]);
}

// ── 401 sin sesión ─────────────────────────────────────────────────────────

test.describe('Cash Gateway — sin sesión → 401', () => {
  const CASES: Array<[string, string, unknown]> = [
    ['POST', DECLARE, { closure_id: '00000000-0000-0000-0000-000000000001', declared_cash: 100 }],
    ['POST', OPEN, { store_id: '00000000-0000-0000-0000-000000000002', counted_cup: 100 }],
  ];
  for (const [method, url, data] of CASES) {
    test(`${method} ${url.replace('/api', '')} sin sesión → 401`, async ({ request }) => {
      const response = await request.fetch(url, { method, data: data as never });
      expect(response.status()).toBe(401);
    });
  }
});

// ── 400 validación de entrada ──────────────────────────────────────────────

test.describe('Cash Gateway — validación fail-fast → 400', () => {
  test('declare con closure_id no-UUID → 400', async ({ request }) => {
    const res = await request.post(DECLARE, {
      headers: auth(adminToken),
      data: { closure_id: 'no-es-un-uuid', declared_cash: 100 },
    });
    expect(res.status()).toBe(400);
  });

  test('declare con importe negativo → 400', async ({ request }) => {
    const res = await request.post(DECLARE, {
      headers: auth(adminToken),
      data: { closure_id: '00000000-0000-0000-0000-000000000003', declared_cash: -1 },
    });
    expect(res.status()).toBe(400);
  });

  test('declare con 3 decimales → 400 (precisión monetaria)', async ({ request }) => {
    const res = await request.post(DECLARE, {
      headers: auth(adminToken),
      data: { closure_id: '00000000-0000-0000-0000-000000000003', declared_cash: 10.005 },
    });
    expect(res.status()).toBe(400);
  });
});

// ── 404 scoping de recurso ─────────────────────────────────────────────────

test.describe('Cash Gateway — scoping de recurso → 404', () => {
  test('declare sobre turno INEXISTENTE → 404 ERR_NOT_FOUND', async ({ request }) => {
    const res = await request.post(DECLARE, {
      headers: auth(adminToken),
      data: { closure_id: '00000000-0000-0000-0000-000000000004', declared_cash: 100 },
    });
    expect(res.status()).toBe(404);
    expect((await res.json()).code).toBe('ERR_NOT_FOUND');
  });

  test('declare del clerk (solo miembro del piloto A) sobre turno del piloto B → 404, fila intacta', async ({ request }) => {
    // Turno pendiente del piloto B sembrado con service-role.
    const [closureB] = await seedClosure(storeB, 'pendiente', 1234);
    try {
      const res = await request.post(DECLARE, {
        headers: auth(clerkToken),
        data: { closure_id: closureB.id, declared_cash: 9999 },
      });
      expect(res.status()).toBe(404);
      expect((await res.json()).code).toBe('ERR_NOT_FOUND');
      // La fila ajena queda INTACTA (fin del éxito silencioso del update
      // directo, que RLS filtraba sin avisar).
      const [row] = await sb.select('cash_closures', `id=eq.${closureB.id}&select=declared_cash`);
      expect(row.declared_cash).toBe(1234);
    } finally {
      // Retiro por UPDATE (el DELETE es no-op silencioso — ver retireClosure).
      await retireClosure(closureB.id);
    }
  });
});

// ── 409 estado inmutable ────────────────────────────────────────────────────

test.describe('Cash Gateway — turno cerrado → 409', () => {
  test('declare sobre turno CERRADO → 409 ERR_CASH_CLOSURE_LOCKED', async ({ request }) => {
    const [closed] = await seedClosure(storeA, 'cerrado', 100, { closed_at: '2026-12-01T12:00:00Z' });
    try {
      const res = await request.post(DECLARE, {
        headers: auth(adminToken),
        data: { closure_id: closed.id, declared_cash: 500 },
      });
      expect(res.status()).toBe(409);
      expect((await res.json()).code).toBe('ERR_CASH_CLOSURE_LOCKED');
      // La fila cerrada queda INTACTA (inmutabilidad).
      const [row] = await sb.select('cash_closures', `id=eq.${closed.id}&select=declared_cash,status`);
      expect(row.declared_cash).toBe(100);
      expect(row.status).toBe('cerrado');
    } finally {
      // Sin limpieza: la fila ya está CERRADA (inerte — no choca con el índice
      // único parcial); el teardown del run la retira con la tienda vía el
      // RPC e2e_hard_delete_store (bypass transaccional de triggers). El
      // DELETE directo es no-op silencioso (hallazgo preexistente documentado).
    }
  });
});

// ── Round-trip REAL de declare (arqueo server-side) ────────────────────────

test.describe('Cash Gateway — round-trip declare', () => {
  test('clerk declara sobre turno pendiente → persistido con arqueo server-side + auditoría con actor', async ({ request }) => {
    // Retiro defensivo de turnos pendientes previos en el piloto A (índice
    // único one_pending_*): specs previos del run pudieron dejar alguno.
    const pre = await sb.select('cash_closures', `store_id=eq.${storeA}&status=eq.pendiente&select=id`);
    for (const r of pre) {
      console.log(`[f6d-e2e] retiro turno pendiente previo en piloto A: ${r.id}`);
      await retireClosure(r.id);
    }
    // Turno pendiente del piloto A sembrado con apertura 500.
    const [closure] = await seedClosure(storeA, 'pendiente', 500, { opening_balance_cup: 500 });
    try {
      // Desglose REAL del sistema en el momento de declarar (misma fuente de
      // la puerta: get_cash_shift_expected).
      const expected = await rpcAsService('get_cash_shift_expected', { p_store_id: storeA });
      expect(expected.ok).toBe(true);
      const exp = expected.data as Record<string, number>;
      const expectedCash = Number(exp.expected_cash) || 0;
      const expectedVouchers = Number(exp.expected_vouchers ?? (Number(exp.transfer_sales) + Number(exp.zelle_sales) - Number(exp.voucher_refunds))) || 0;
      const expectedTotal = Math.round((expectedCash + expectedVouchers) * 100) / 100;

      const res = await request.post(DECLARE, {
        headers: auth(clerkToken),
        data: {
          closure_id: closure.id,
          declared_cash: 480,
          declared_cash_usd: 20,
          declared_vouchers: 110,
          notes: 'Conteo E2E F6d',
        },
      });
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.data).toMatchObject({ id: closure.id, status: 'pendiente' });

      // Persistido: valores declarados + arqueo server-side exacto.
      const [row] = await sb.select('cash_closures', `id=eq.${closure.id}&select=declared_cash,declared_cash_usd,declared_vouchers,declared_total,system_expected_total,difference,notes,status,opening_balance,opening_balance_cup`);
      expect(row.declared_cash).toBe(480);
      expect(row.declared_cash_usd).toBe(20);
      expect(row.declared_vouchers).toBe(110);
      expect(row.declared_total).toBe(590); // 480 + 110
      expect(row.system_expected_total).toBe(expectedTotal);
      const expectedDiff = Math.round(((480 - expectedCash) + (110 - expectedVouchers)) * 100) / 100;
      expect(row.difference).toBe(expectedDiff);
      expect(row.notes).toBe('Conteo E2E F6d');
      // El turno SIGUE pendiente y la apertura queda intacta (jamás se
      // sobreescribe el fondo).
      expect(row.status).toBe('pendiente');
      expect(row.opening_balance).toBe(500);
      expect(row.opening_balance_cup).toBe(500);

      // Auditoría server-side con actor de sesión.
      const audits = await sb.select('audit_logs', `table_name=eq.cash_closures&record_id=eq.${closure.id}&select=user_id,action,metadata&order=created_at.desc&limit=5`);
      const ev = audits.find((a: { action: string }) => a.action === 'cash_declaration_updated');
      expect(ev, 'evento cash_declaration_updated presente').toBeDefined();
      expect(ev.user_id).not.toBeNull();
    } finally {
      // Retiro por UPDATE (el DELETE es no-op silencioso — ver retireClosure).
      await retireClosure(closure.id);
    }
  });
});

// ── Round-trip REAL de open (vía autoritativa RPC) ─────────────────────────

test.describe('Cash Gateway — round-trip open', () => {
  test('apertura por la puerta → turno pendiente persistido con apertura física; sin legacy del cliente', async ({ request }) => {
    const initialPending = await sb.select('cash_closures', `store_id=eq.${storeB}&status=eq.pendiente&select=id`);
    // Retiro defensivo de pendientes previos en el piloto B (specs previos
    // del run) para que la apertura no reciba ERR_SHIFT_ALREADY_OPEN.
    for (const r of initialPending) {
      console.log(`[f6d-e2e] retiro turno pendiente previo en piloto B: ${r.id}`);
      await retireClosure(r.id);
    }
    try {
      const res = await request.post(OPEN, {
        headers: auth(adminToken),
        data: {
          store_id: storeB,
          counted_cup: 777,
          counted_usd: 0,
          opening_note: 'Apertura E2E F6d',
          // El libro físico del piloto B parte de 0: los 777 del fondo son
          // una diferencia documentada (regla del RPC — jamás silenciosa).
          difference_note: 'Fondo inicial sembrado por la prueba E2E F6d',
        },
      });
      expect(res.status()).toBe(200);
      const body = await res.json();
      // La BD aislada tiene TODAS las migraciones → vía RPC autoritativa.
      expect(body.via).toBeUndefined(); // rpc no marca vía; solo el fallback
      expect(body.status).toBe('success');
      expect(body.counted_cup).toBe(777);

      const [row] = await sb.select('cash_closures', `store_id=eq.${storeB}&status=eq.pendiente&select=id,opening_balance_cup,opening_balance_usd,declared_cash,notes`);
      expect(row).toBeDefined();
      expect(row.opening_balance_cup).toBe(777);
      // El RPC de apertura NO prellena declared_cash (queda 0 hasta que el
      // cajero declare/cierre — el desglose físico vive en opening_balance_*;
      // a diferencia del INSERT legado, que lo fijaba al fondo contado).
      expect(row.declared_cash).toBe(0);

      // Auditoría atómica del RPC de apertura.
      const audits = await sb.select('audit_logs', `table_name=eq.cash_closures&record_id=eq.${row.id}&select=action&order=created_at.desc&limit=3`);
      expect(audits.some((a: { action: string }) => a.action === 'CASH_SHIFT_OPENED')).toBe(true);
    } finally {
      // Restauración exacta: retirar (UPDATE a cerrado — el DELETE es no-op
      // silencioso, ver retireClosure) SOLO lo creado por este test.
      const now = await sb.select('cash_closures', `store_id=eq.${storeB}&status=eq.pendiente&select=id`);
      const ids = new Set(initialPending.map((r: { id: string }) => r.id));
      for (const r of now) {
        if (!ids.has(r.id)) await retireClosure(r.id);
      }
    }
  });
});
