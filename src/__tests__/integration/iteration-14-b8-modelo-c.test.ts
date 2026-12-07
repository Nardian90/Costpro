/**
 * W9.5 — B-8 · MODELO C — Iteración 14
 * (+ ADNEGOCIO-SEC-B8-VOID-POLICY-C, 2026-12-07: ventana 300 s + vía
 * server-side /api/pos/undo + cierre de ACL de void_transaction)
 *
 * Política de autorización diferenciada para anulaciones/reversiones de ventas:
 *
 *   NIVEL 1 — POS Undo ("Deshacer", ventana 300 s = 5 min, venta propia,
 *     flujo POS vía /api/pos/undo server-side):
 *     DB:  void_transaction + can_pos_undo_transaction (migración
 *          20261207120000: 30 s → 300 s + guard de fecha futura)
 *     API: POST /api/pos/undo (withAuth + CSRF + rate-limit + boundary
 *          can_pos_undo_transaction + service_role con actor de la sesión)
 *     UI:  usePOSCheckout (toast gated con canUndoSaleInStore,
 *          duración POS_UNDO_WINDOW_MS = 300 000 ms)
 *     RBAC: canUndoSales = admin/manager/encargado/clerk
 *
 *   NIVEL 2 — Reversión administrativa ("Revertir", sin ventana, venta ajena OK):
 *     DB:  reverse_transaction_v2 + can_admin_reverse_transaction
 *     API: /api/reverse boundary (type='transaction')
 *     UI:  SalesHistoryView botón gated con canAdminReverseSaleInStore
 *     RBAC: canReverseSales = admin/manager/encargado
 *
 * Fuente normativa: audit-evidence/20260905-w9-b8-impl/01-policy-matrix.md
 * (original 30 s) + docs/audits/ADNEGOCIO-B8-VOID-POLICY-C/ (decisión del
 * propietario: MODELO C con ventana de cajero de 300 s).
 * Este test congela la política: si alguien la rompe en cualquiera de las
 * capas, la suite falla.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from 'vitest';
import { canUndoSaleInStore, canAdminReverseSaleInStore } from '@/lib/roles';
import { posUndoSaleSchema } from '@/server/pos-undo/contracts';
import { ROLE_PERMISSIONS } from '@/types';

const MIGRATION = '20260905000001_w9_b8_modelo_c_undo_reverse_authorization.sql';
const MIGRATION_300S = '20261207120000_b8_policy_c_pos_undo_300s.sql';
const MIGRATION_ACL = '20261207120100_b8_close_direct_void_transaction.sql';
const MIGRATIONS_DIR = join(process.cwd(), 'supabase', 'migrations');

const readSrc = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');

// ═══════════════════════════════════════════════════════════════════
// Helpers de usuario para tests unitarios de los espejos UI
// ═══════════════════════════════════════════════════════════════════
type MockUser = {
  role: ReturnType<typeof String> extends never ? never : any;
  memberships?: Array<{ store_id: string; role: any; status: string }>;
};

const uid = (n: string) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STORE_A = uid('a00000000001');
const STORE_B = uid('b00000000001');

const member = (role: string, storeId = STORE_A, status = 'active'): MockUser => ({
  role: 'usuario', // rol global sin privilegio: lo que manda es la membership
  memberships: [{ store_id: storeId, role, status }],
});

describe('PT-B8.1 — MODELO C Nivel 1: canUndoSaleInStore (espejo UI de can_pos_undo_transaction)', () => {
  it('admin global: true en cualquier tienda (alcance transversal *)', () => {
    const user: MockUser = { role: 'admin', memberships: [] };
    expect(canUndoSaleInStore(user as any, STORE_A)).toBe(true);
    expect(canUndoSaleInStore(user as any, STORE_B)).toBe(true);
  });

  it('membership activa con rol operativo POS: admin/manager/encargado/clerk → true', () => {
    for (const role of ['admin', 'manager', 'encargado', 'clerk']) {
      expect(canUndoSaleInStore(member(role) as any, STORE_A)).toBe(true);
    }
  });

  it('membership activa con rol NO operativo: warehouse/usuario/costo → false', () => {
    for (const role of ['warehouse', 'usuario', 'costo']) {
      expect(canUndoSaleInStore(member(role) as any, STORE_A)).toBe(false);
    }
  });

  it('rol POS en OTRA tienda no autoriza (misma-tienda estricta)', () => {
    expect(canUndoSaleInStore(member('clerk', STORE_B) as any, STORE_A)).toBe(false);
  });

  it('membership revocada no autoriza', () => {
    expect(canUndoSaleInStore(member('clerk', STORE_A, 'revoked') as any, STORE_A)).toBe(false);
  });

  it('sin usuario/tienda → false (fail-closed)', () => {
    expect(canUndoSaleInStore(null, STORE_A)).toBe(false);
    expect(canUndoSaleInStore(member('clerk') as any, '')).toBe(false);
  });
});

describe('PT-B8.2 — MODELO C Nivel 2: canAdminReverseSaleInStore (espejo UI de can_admin_reverse_transaction)', () => {
  it('admin global: true en cualquier tienda (alcance transversal *)', () => {
    const user: MockUser = { role: 'admin', memberships: [] };
    expect(canAdminReverseSaleInStore(user as any, STORE_A)).toBe(true);
    expect(canAdminReverseSaleInStore(user as any, STORE_B)).toBe(true);
  });

  it('membership admin/manager/encargado → true (venta ajena permitida, sin ventana)', () => {
    for (const role of ['admin', 'manager', 'encargado']) {
      expect(canAdminReverseSaleInStore(member(role) as any, STORE_A)).toBe(true);
    }
  });

  it('clerk NUNCA puede reversión administrativa (aunque sea miembro activo)', () => {
    expect(canAdminReverseSaleInStore(member('clerk') as any, STORE_A)).toBe(false);
  });

  it('warehouse/usuario/costo → false', () => {
    for (const role of ['warehouse', 'usuario', 'costo']) {
      expect(canAdminReverseSaleInStore(member(role) as any, STORE_A)).toBe(false);
    }
  });

  it('manager de otra tienda → false (cross-store DENIED)', () => {
    expect(canAdminReverseSaleInStore(member('manager', STORE_B) as any, STORE_A)).toBe(false);
  });

  it('membership revocada no autoriza; null fail-closed', () => {
    expect(canAdminReverseSaleInStore(member('manager', STORE_A, 'revoked') as any, STORE_A)).toBe(false);
    expect(canAdminReverseSaleInStore(null, STORE_A)).toBe(false);
  });
});

describe('PT-B8.3 — Matriz RBAC estática (types): canUndoSales / canReverseSales', () => {
  const expected = {
    admin: { undo: true, reverse: true },
    manager: { undo: true, reverse: true },
    encargado: { undo: true, reverse: true },
    clerk: { undo: true, reverse: false },
    warehouse: { undo: false, reverse: false },
    usuario: { undo: false, reverse: false },
    costo: { undo: false, reverse: false },
  } as const;

  it('valores exactos por rol (7 roles)', () => {
    for (const [role, vals] of Object.entries(expected)) {
      const perms = ROLE_PERMISSIONS[role as keyof typeof ROLE_PERMISSIONS];
      expect(perms.canUndoSales, `canUndoSales[${role}]`).toBe(vals.undo);
      expect(perms.canReverseSales, `canReverseSales[${role}]`).toBe(vals.reverse);
    }
  });

  it('el flag ambiguo legacy canVoidTransactions ya no existe', () => {
    expect('canVoidTransactions' in ROLE_PERMISSIONS.admin).toBe(false);
  });
});

describe('PT-B8.4 — Migración DB: helpers normativos + guards en los RPC', () => {
  const sql = readFileSync(join(MIGRATIONS_DIR, MIGRATION), 'utf-8');

  it('define can_pos_undo_transaction (SECURITY DEFINER, search_path endurecido)', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.can_pos_undo_transaction(p_transaction_id uuid, p_actor uuid)');
    expect(sql).toContain("SET search_path TO 'pg_catalog', 'public'");
  });

  it('define can_admin_reverse_transaction (SECURITY DEFINER)', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.can_admin_reverse_transaction(p_actor uuid, p_store_id uuid)');
  });

  it('Nivel 1: ownership + ventana (histórica 30 s en 20260905000001 — sustituida por 300 s en 20261207120000) + estado completed + rol POS por membership', () => {
    expect(sql).toContain("v_tx.seller_id <> p_actor");
    expect(sql).toContain("v_tx.status <> 'completed'");
    expect(sql).toContain("IN ('admin','manager','encargado','clerk')");
  });

  it('Nivel 2: rol admin/manager/encargado por tienda de la venta (patrón canManageStore)', () => {
    expect(sql).toContain("IN ('admin','manager','encargado')");
    expect(sql).toContain("m.status = 'active'");
  });

  it('void_transaction invoca la política única y conserva FOR UPDATE como 1ª lectura', () => {
    const voidBody = sql.slice(sql.indexOf('public.void_transaction(p_transaction_id'));
    expect(voidBody).toContain('public.can_pos_undo_transaction(p_transaction_id, v_caller_uid)');
    const forUpdatePos = voidBody.indexOf('FOR UPDATE');
    const helperPos = voidBody.indexOf('can_pos_undo_transaction(p_transaction_id');
    expect(forUpdatePos).toBeGreaterThan(-1);
    expect(helperPos).toBeGreaterThan(forUpdatePos);
  });

  it('reverse_transaction_v2 invoca la política única y conserva FOR UPDATE + idempotencia', () => {
    const v2Body = sql.slice(sql.indexOf('public.reverse_transaction_v2(p_transaction_id'));
    expect(v2Body).toContain('public.can_admin_reverse_transaction(v_caller_uid, v_tx.store_id)');
    expect(v2Body.indexOf('FOR UPDATE')).toBeGreaterThan(-1);
    expect(v2Body).toContain("'idempotent'");
    expect(v2Body).toContain('ERR_INVALID_STATUS');
  });

  it('audit distinguible: metadata.operation = POS_UNDO / ADMIN_REVERSE (aditivo)', () => {
    expect(sql).toContain("'operation', 'POS_UNDO'");
    expect(sql).toContain("'operation', 'ADMIN_REVERSE'");
    expect(sql).toContain("'old_status', v_tx.status, 'new_status', 'voided'");
  });

  it('ACL endurecido de los helpers: sin PUBLIC/anon/authenticated; service_role sí', () => {
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.can_pos_undo_transaction\(uuid, uuid\) FROM PUBLIC;/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.can_pos_undo_transaction\(uuid, uuid\) FROM authenticated;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.can_admin_reverse_transaction\(uuid, uuid\) TO service_role;/);
  });

  it('sin DROP destructivos', () => {
    expect(sql).not.toMatch(/DROP\s+(TABLE|FUNCTION|VIEW|TRIGGER)[^;]*CASCADE/i);
    expect(sql).not.toContain('DROP TABLE');
  });
});

describe('PT-B8.5 — API /api/reverse: authorization boundary para ventas', () => {
  const route = readSrc('src/app/api/reverse/route.ts');

  it('evalúa can_admin_reverse_transaction para type=transaction ANTES del RPC', () => {
    expect(route).toContain("parsed.data.type === 'transaction'");
    expect(route).toContain("'can_admin_reverse_transaction'");
    const boundaryPos = route.indexOf('can_admin_reverse_transaction');
    const rpcPos = route.indexOf('supabase.rpc(mapping.rpc, rpcParams)');
    expect(boundaryPos).toBeGreaterThan(-1);
    expect(rpcPos).toBeGreaterThan(boundaryPos);
  });

  it('deniega con 403 ERR_INSUFFICIENT_ROLE', () => {
    expect(route).toContain('ERR_INSUFFICIENT_ROLE');
  });

  it('los demás tipos: boundary extendida por B-10 (can_reverse_document por tipo)', () => {
    // W9.5 B-10 ejecutó el backlog que este test registraba: la boundary ahora
    // cubre receipt/transfer/adjustment/devolution/production_order vía
    // can_reverse_document(actor, store, type).
    expect(route).toContain("'can_reverse_document'");
    expect(route).toContain('REVERSE_ENTITY');
  });
});

describe('PT-B8.6 — UI: un solo flujo por operación, sin gates muertos', () => {
  it('useSalesHistoryView: flujo void legacy eliminado (sin import/uso del hook de inversión)', () => {
    const hook = readSrc('src/components/views/terminal/views/sales/useSalesHistoryView.ts');
    expect(hook).not.toMatch(/from '@\/hooks\/api\/useDocumentActions'/);
    expect(hook).not.toContain('invertDocumentMutation');
    expect(hook).not.toContain('handleRequestVoid');
    expect(hook).not.toContain('handleConfirmVoid');
    expect(hook).not.toContain('canVoidTransactions');
  });

  it('SalesHistoryView: botón Revertir gated por rol administrativo', () => {
    const view = readSrc('src/components/views/terminal/views/sales/SalesHistoryView.tsx');
    expect(view).toContain('canAdminReverseSaleInStore');
    expect(view).toContain('canReverseTx && canAdminReverseTx');
  });

  it('usePOSCheckout: toast Deshacer gated por rol POS (5 min, venta propia)', () => {
    const pos = readSrc('src/components/views/terminal/views/pos/usePOSCheckout.ts');
    expect(pos).toContain('canUndoSaleInStore(user, storeIdForUndo)');
    // B-8 POLICY C: la presentación usa la MISMA ventana normativa (300 s)
    // vía POS_UNDO_WINDOW_MS — nunca un número mágico divergente.
    expect(pos).toContain('duration: POS_UNDO_WINDOW_MS');
    expect(pos).not.toContain('duration: 30000');
    expect(pos).toContain('5 minutos');
  });

  it('roles.ts exporta la ventana normativa única (300 s) y su espejo en ms', () => {
    const roles = readSrc('src/lib/roles.ts');
    expect(roles).toContain('export const POS_UNDO_WINDOW_SECONDS = 300;');
    expect(roles).toContain('POS_UNDO_WINDOW_MS = POS_UNDO_WINDOW_SECONDS * 1000');
  });

  it('documentación vigente describe MODELO C y la histórica está supersesada', () => {
    const vigente = readSrc('knowledge/help/04-configuracion/roles-y-permisos.md');
    expect(vigente).toContain('canUndoSales');
    expect(vigente).toContain('canReverseSales');
    expect(vigente).toContain('MODELO C');
    const historica = readSrc('knowledge/help/03-referencia/02-roles-permisos.md');
    expect(historica).toContain('SUPERSEDADO');
  });
});

// ═══════════════════════════════════════════════════════════════════
// PT-B8.7 — ADNEGOCIO-SEC-B8-VOID-POLICY-C: ventana 300 s server-side
// ═══════════════════════════════════════════════════════════════════
describe('PT-B8.7 — B-8 POLICY C: ventana del cajero 300 s (migración 20261207120000)', () => {
  const sql = readFileSync(join(MIGRATIONS_DIR, MIGRATION_300S), 'utf-8');
  // El cuerpo de la FUNCIÓN (sin comentarios de cabecera/rollback, que
  // documentan el cambio histórico 30 s → 300 s).
  const helperBody = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.can_pos_undo_transaction'));

  it('can_pos_undo_transaction: ventana 300 s con reloj de servidor (now())', () => {
    expect(helperBody).toContain("INTERVAL '300 seconds'");
    expect(helperBody).not.toContain("INTERVAL '30 seconds'");
  });

  it('límite inclusivo documentado: created_at >= now() - 300 s', () => {
    expect(sql).toContain("v_tx.created_at < now() - INTERVAL '300 seconds'");
  });

  it('guard de fecha futura: created_at > now() → denegado (dato inconsistente)', () => {
    expect(sql).toContain('v_tx.created_at > now()');
  });

  it('conserva ownership estricto + estado completed + is_admin_check + roles membership', () => {
    expect(sql).toContain("v_tx.seller_id <> p_actor");
    expect(sql).toContain("v_tx.status <> 'completed'");
    expect(sql).toContain('public.is_admin_check(p_actor)');
    expect(sql).toContain("IN ('admin','manager','encargado','clerk')");
  });

  it('void_transaction: mensaje de política actualizado a 5 minutos y cuerpo funcional intacto', () => {
    const voidBody = sql.slice(sql.indexOf('public.void_transaction(p_transaction_id'));
    expect(voidBody).toContain('ventana de 5 minutos');
    expect(voidBody).not.toContain('ventana de 30s');
    // Invariantes GATE 14: lock primero, guards de estado, stock con
    // conversion_factor, exclusión de servicios, auditoría POS_UNDO.
    expect(voidBody.indexOf('FOR UPDATE')).toBeGreaterThan(-1);
    expect(voidBody).toContain('ERR_ALREADY_VOIDED');
    expect(voidBody).toContain('ERR_INVALID_TRANSITION');
    expect(voidBody).toContain('conversion_factor');
    expect(voidBody).toContain("'operation', 'POS_UNDO'");
    expect(voidBody).toContain('register_stock_movement');
  });

  it('NO redefine la reversión administrativa (Nivel 2 intacto)', () => {
    expect(sql).not.toContain('CREATE OR REPLACE FUNCTION public.reverse_transaction_v2');
    expect(sql).not.toContain('CREATE OR REPLACE FUNCTION public.can_admin_reverse_transaction');
  });

  it('sin DROP destructivos', () => {
    expect(sql).not.toMatch(/DROP\s+(TABLE|FUNCTION|VIEW|TRIGGER)[^;]*CASCADE/i);
    expect(sql).not.toContain('DROP TABLE');
  });
});

// ═══════════════════════════════════════════════════════════════════
// PT-B8.8 — Cierre del acceso directo del navegador a void_transaction
// ═══════════════════════════════════════════════════════════════════
describe('PT-B8.8 — ACL: REVOKE EXECUTE void_transaction a PUBLIC/anon/authenticated (migración 20261207120100)', () => {
  const sql = readFileSync(join(MIGRATIONS_DIR, MIGRATION_ACL), 'utf-8');

  it('revoca EXECUTE a PUBLIC, anon y authenticated', () => {
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.void_transaction\(uuid, text, timestamp with time zone, uuid\) FROM PUBLIC;/);
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.void_transaction\(uuid, text, timestamp with time zone, uuid\) FROM anon;/);
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.void_transaction\(uuid, text, timestamp with time zone, uuid\) FROM authenticated;/);
  });

  it('conserva el permiso mínimo del proceso server-side (service_role)', () => {
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.void_transaction\(uuid, text, timestamp with time zone, uuid\) TO service_role;/);
  });

  it('sin GRANT a roles de navegador ni DDL destructivo', () => {
    // Solo sentencias ejecutables (los comentarios documentan el ROLLBACK
    // con los GRANT históricos — no son estados vigentes).
    const executable = sql
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('--'))
      .join('\n');
    expect(executable).not.toMatch(/GRANT EXECUTE[^;]*TO\s+(authenticated|anon|PUBLIC)/);
    expect(executable).not.toMatch(/DROP\s+(TABLE|FUNCTION|VIEW|TRIGGER)/i);
  });
});

// ═══════════════════════════════════════════════════════════════════
// PT-B8.9 — Ruta server-side /api/pos/undo: única vía del POS Undo
// ═══════════════════════════════════════════════════════════════════
describe('PT-B8.9 — /api/pos/undo: puerta server-side del POS Undo', () => {
  const route = readSrc('src/app/api/pos/undo/route.ts');
  const service = readSrc('src/server/pos-undo/service.ts');
  const hook = readSrc('src/hooks/api/useDocumentActions.ts');

  it('la ruta aplica withAuth + CSRF + rate-limit y es delgada', () => {
    expect(route).toContain('withAuth');
    expect(route).toContain('validateOrigin');
    expect(route).toContain('rateLimit');
    expect(route).toContain('posUndoSale');
  });

  it('el contrato Zod es estricto: sin user_id/seller_id/store_id/created_at del cliente', () => {
    const valid = posUndoSaleSchema.safeParse({
      transactionId: '0b6bb8cc-2d47-4d72-9bdb-1d4ad9d50c47',
      reason: 'Anulación de prueba',
    });
    expect(valid.success).toBe(true);
    // Un body con identidad/tienda/fecha forjadas se RECHAZA (400) — el
    // actor y el ámbito nunca pueden venir del cliente.
    const forged = posUndoSaleSchema.safeParse({
      transactionId: '0b6bb8cc-2d47-4d72-9bdb-1d4ad9d50c47',
      reason: 'Anulación de prueba',
      user_id: '00000000-0000-0000-0000-000000000001',
      seller_id: '00000000-0000-0000-0000-000000000002',
      store_id: '00000000-0000-0000-0000-000000000003',
      created_at: '2020-01-01T00:00:00Z',
      role: 'admin',
    });
    expect(forged.success).toBe(false);
  });

  it('la decisión la toma can_pos_undo_transaction ANTES de ejecutar void_transaction', () => {
    const boundaryPos = service.indexOf("'can_pos_undo_transaction'");
    const execPos = service.indexOf("'void_transaction'");
    expect(boundaryPos).toBeGreaterThan(-1);
    expect(execPos).toBeGreaterThan(boundaryPos);
  });

  it('el actor SIEMPRE es la sesión: p_user_id = session.user.id en la ejecución', () => {
    expect(service).toContain('p_user_id: actorId');
    expect(service).toContain("ctx.session.user.id");
  });

  it('useInvertDocument ya NO invoca la RPC directa: despacha a /api/pos/undo', () => {
    expect(hook).toContain("apiFetch('/api/pos/undo'");
    expect(hook).not.toContain("rpc('void_transaction'");
    expect(hook).not.toMatch(/supabase\.rpc\(\s*'void_transaction/);
  });

  it('guard server-only del servicio (anti-import desde navegador)', () => {
    expect(service).toContain("typeof window !== 'undefined'");
    expect(service).toContain('server-side');
  });
});
