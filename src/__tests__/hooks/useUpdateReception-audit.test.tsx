/**
 * Test de regresión — CP-SEC-004 (Misión Continua 2026-10-21).
 *
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001: la auditoría de edición de cabecera
 * de recepciones (proveedor / nro. factura / notas) pasó del hook del cliente
 * a la PUERTA del dominio (updateReceiptDraft → auditService.logReceptionUpdated).
 *
 * Motivo de la migración: el hook ya no ejecutaba la auditoría desde que el
 * modal cambió al PATCH de la API — la edición de cabecera por la vía oficial
 * quedó SIN rastro (hueco que esta misión cierra, §FASE 5). La invariante se
 * conserva y ahora es inescquivable: la audita el servidor para TODOS los
 * callers (hook, sync, llamadas directas al contrato).
 *
 * Invariante: editar cabecera inserta audit_logs (action 'reception_updated')
 * con actor + campos cambiados + valores nuevos; sin usuario válido no se
 * inventa actor; el fallo del INSERT de auditoría NO rompe la operación.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  fromMock: vi.fn(),
  rpcMock: vi.fn(),
  // PILOT-008: firma del servicio canónico — (actorId, params).
  auditLogUpdated: vi.fn(async (_actorId: string, _params: Record<string, unknown>) => {}),
  session: {
    user: {
      id: '55555555-5555-4555-8555-555555555555',
      role: 'encargado',
      memberships: [
        { store_id: '44444444-4444-4444-8444-444444444444', role: 'encargado', status: 'active' },
      ],
    },
    token: 'test-token',
  },
}));

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => ({ from: h.fromMock, rpc: h.rpcMock }),
}));

vi.mock('@/server/audit/service', () => ({
  logReceptionUpdated: h.auditLogUpdated,
}));

import {
  recepcionesCtx,
  updateReceiptDraft,
} from '@/server/recepciones/service';
import { RecepcionesError } from '@/server/recepciones/contracts';

const RECEIPT = {
  id: '33333333-3333-4333-8333-333333333333',
  store_id: '44444444-4444-4444-8444-444444444444',
  user_id: '55555555-5555-4555-8555-555555555555',
  status: 'pending',
  supplier: 'Proveedor Viejo SA',
  reference_doc: 'FAC-001',
  notes: 'Nota original',
};

let receiptRow: Record<string, unknown> = { ...RECEIPT };
let headerUpdates: Record<string, unknown>[] = [];

function installSupabaseMocks() {
  h.fromMock.mockImplementation((table: string) => {
    if (table === 'receipts') {
      return {
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({ data: { ...receiptRow }, error: null }),
          }),
        }),
        update: (payload: Record<string, unknown>) => {
          headerUpdates.push(payload);
          return {
            eq: () => Promise.resolve({ error: null }),
          };
        },
      };
    }
    throw new Error(`tabla inesperada en el mock: ${table}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  receiptRow = { ...RECEIPT };
  headerUpdates = [];
  installSupabaseMocks();
});

describe('updateReceiptDraft (puerta de Recepciones) — auditoría de edición de cabecera (CP-SEC-004)', () => {
  it('1 · editar proveedor y notas audita con actor, campos y valores nuevos', async () => {
    await updateReceiptDraft(recepcionesCtx(h.session as any), RECEIPT.id, {
      supplier: 'Proveedor Nuevo SA',
      notes: 'Nota corregida por el encargado',
    });

    expect(headerUpdates).toHaveLength(1);
    expect(h.auditLogUpdated).toHaveBeenCalledTimes(1);
    // PILOT-008: firma nueva del servicio canónico — (actorId, params).
    const [actorId, call] = h.auditLogUpdated.mock.calls[0] as [string, {
      receiptId: string; storeId: string;
      fields: string[]; changes: Record<string, unknown>;
    }];
    expect(actorId).toBe('55555555-5555-4555-8555-555555555555');
    expect(call.receiptId).toBe(RECEIPT.id);
    expect(call.storeId).toBe(RECEIPT.store_id);
    expect(call.fields).toEqual(['supplier', 'notes']);
    expect(call.changes.supplier).toBe('Proveedor Nuevo SA');
    expect(call.changes.notes).toBe('Nota corregida por el encargado');
  });

  it('2 · editar solo referenceDoc registra exactamente ese campo', async () => {
    await updateReceiptDraft(recepcionesCtx(h.session as any), RECEIPT.id, {
      referenceDoc: 'FAC-999',
    });

    expect(h.auditLogUpdated).toHaveBeenCalledTimes(1);
    // PILOT-008: firma nueva — (actorId, params).
    const [, call2] = h.auditLogUpdated.mock.calls[0] as [string, { fields: string[]; changes: Record<string, unknown> }];
    expect(call2.fields).toEqual(['reference_doc']);
    expect(call2.changes.reference_doc).toBe('FAC-999');
  });

  it('3 · sin campos de cabecera (solo itemUpdates) NO audita cabecera', async () => {
    h.rpcMock.mockImplementation(async (fn: string) => {
      if (fn === 'update_reception_items') {
        return { data: { updated_count: 1, failed_count: 0, new_total: 100 }, error: null };
      }
      throw new Error(`RPC no mockeada: ${fn}`);
    });

    await updateReceiptDraft(recepcionesCtx(h.session as any), RECEIPT.id, {
      itemUpdates: [{ id: 'item-1', quantity: 2, unit_cost: 5, deleted: false }],
    } as any);

    expect(headerUpdates).toHaveLength(0);
    expect(h.auditLogUpdated).not.toHaveBeenCalled();
  });

  it('4 · recepción CONFIRMADA con campos económicos → 409 ERR_NOT_EDITABLE y sin auditoría', async () => {
    receiptRow = { ...RECEIPT, status: 'active' };

    await expect(
      updateReceiptDraft(recepcionesCtx(h.session as any), RECEIPT.id, {
        supplier: 'Intento Prohibido',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_EDITABLE' });

    expect(headerUpdates).toHaveLength(0);
    expect(h.auditLogUpdated).not.toHaveBeenCalled();
  });

  it('5 · notes SÍ es editable en una recepción confirmada (anotación no económica)', async () => {
    receiptRow = { ...RECEIPT, status: 'active' };

    await updateReceiptDraft(recepcionesCtx(h.session as any), RECEIPT.id, {
      notes: 'Anotación posterior permitida',
    });

    expect(headerUpdates).toHaveLength(1);
    expect(h.auditLogUpdated).toHaveBeenCalledTimes(1);
    const call5 = h.auditLogUpdated.mock.calls[0][1] as { fields: string[] };
    expect(call5.fields).toEqual(['notes']);
  });

  it('6 · fallo del INSERT de auditoría NO rompe la operación (resiliencia)', async () => {
    h.auditLogUpdated.mockRejectedValueOnce(new Error('audit table down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(
      updateReceiptDraft(recepcionesCtx(h.session as any), RECEIPT.id, { notes: 'z' }),
    ).resolves.toBeDefined();

    expect(headerUpdates).toHaveLength(1);
    errSpy.mockRestore();
  });

  it('7 · sesión que NO es el creador → 403 antes de mutar (gate CP-BRA-R06)', async () => {
    const otraSesion = {
      ...h.session,
      user: {
        ...h.session.user,
        id: '99999999-9999-4999-8999-999999999999',
        memberships: [
          { store_id: RECEIPT.store_id, role: 'encargado', status: 'active' },
        ],
      },
    };

    await expect(
      updateReceiptDraft(recepcionesCtx(otraSesion as any), RECEIPT.id, { notes: 'x' }),
    ).rejects.toBeInstanceOf(RecepcionesError);

    expect(headerUpdates).toHaveLength(0);
    expect(h.auditLogUpdated).not.toHaveBeenCalled();
  });
});
