/**
 * CP-FIN-SUBMAYOR-001 — SubledgerView: contrato de la vista del submayor.
 *
 * Escenarios (FASE 2/6/10 de la misión):
 *  1. Consulta automática al montar con el default del mes en curso (NUNCA
 *     un histórico ilimitado) y paginación del lado del servidor.
 *  2. Indicadores dinámicos (FASE 6): partidas, asientos, Debe, Haber,
 *     diferencia y equilibrio a partir de los datos del motor.
 *  3. Tabla contable: columnas Debe y Haber INDEPENDIENTES por sentido,
 *     contrapartidas reales del asiento y agrupación por asiento (un mismo
 *     asiento con varias líneas NO se colapsa).
 *  4. Filtros combinables: tipo documental (criterio principal) + fechas se
 *     envían al servidor SOLO con «Consultar» (no por tecla).
 *  5. La selección se CONSERVA en el store de sesión (regreso desde el
 *     documento original sin perder filtros).
 *  6. «Ver contabilización» abre el detalle del asiento (entry_id real).
 *  7. «Ver más» pagina con offset (server-side).
 *  8. fetchAllSubledgerRows: integridad de la exportación (todas las
 *     páginas, sin duplicados, exportadas = total; aborta si difiere).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

// ── MOCK: stores. useUIStore lleva getState() para origin-navigation. ──
const setCurrentView = vi.fn();
const setSaleDetailNavContext = vi.fn();
const setFinOriginDocNavContext = vi.fn();
const authState = {
  token: 'tok-123',
  user: {
    id: 'u-1',
    role: 'admin',
    activeStoreId: '5e6fe821-5465-48b1-b3f1-3aa3182edc38',
    memberships: [{ store_id: '5e6fe821-5465-48b1-b3f1-3aa3182edc38', store: { name: 'Tienda Habana' } }],
  },
};
const uiState = { setCurrentView, setSaleDetailNavContext, setFinOriginDocNavContext };
vi.mock('@/store', () => ({
  useAuthStore: (sel?: (s: typeof authState) => unknown) => (sel ? sel(authState) : authState),
  useUIStore: Object.assign(
    (sel?: (s: typeof uiState) => unknown) => (sel ? sel(uiState) : uiState),
    { getState: () => uiState },
  ),
}));

// ── MOCK: fetch global (submayor-api usa global.fetch con Bearer) ──
const fetchMock = vi.fn();
global.fetch = fetchMock as unknown as typeof fetch;

import SubledgerView from '@/components/views/terminal/views/financial_statements/submayor/SubledgerView';
import { useSubmayorStore } from '@/store/submayor-store';
import { fetchAllSubledgerRows } from '@/components/views/terminal/views/financial_statements/submayor/subledger-exporters';
import type { SubledgerData } from '@/components/views/terminal/views/financial_statements/submayor/types';

const STORE = '5e6fe821-5465-48b1-b3f1-3aa3182edc38';

function fila(over: Partial<SubledgerData['filas'][number]> & { id: string }): SubledgerData['filas'][number] {
  return {
    entry_id: 'entry-venta-1',
    economic_date: '2026-11-20',
    posted_at: '2026-11-20T18:00:00Z',
    document_type: 'VENTA',
    document_id: 'e2614f36-4c86-4317-b80f-6f2fb5d34648',
    document_number: 'V-0001',
    event: 'reconocimiento',
    status: 'posted',
    description: 'Venta de productos',
    category_code: 'ING_VENTAS',
    category_name: 'Ingresos por ventas de productos',
    category_clase: 'ingreso',
    category_grupo: 'ingreso_operacional',
    sense: 'credito',
    amount: 100,
    amount_cup: 100,
    currency: 'CUP',
    currency_origin: null,
    amount_origin: null,
    exchange_rate: 1,
    debe: null,
    haber: 100,
    contrapartidas: 'ACT_EFECTIVO_CUP',
    saldo_acumulado: 100,
    ...over,
  };
}

/** Venta (4 partidas: cobro, ingreso, costo, inventario) + Recepción (2). */
function subledgerFixture(total = 6, filas?: SubledgerData['filas']): SubledgerData {
  const rows =
    filas ??
    [
      fila({ id: 'm1', sense: 'debito', category_code: 'ACT_EFECTIVO_CUP', category_name: 'Efectivo en caja (CUP)', category_clase: 'activo', debe: 100, haber: null, contrapartidas: 'ACT_INVENTARIO, GAS_COSTO_VENTAS, ING_VENTAS', saldo_acumulado: 100 }),
      fila({ id: 'm2', sense: 'credito', haber: 100, saldo_acumulado: 100, contrapartidas: 'ACT_EFECTIVO_CUP, ACT_INVENTARIO, GAS_COSTO_VENTAS' }),
      fila({ id: 'm3', sense: 'debito', category_code: 'GAS_COSTO_VENTAS', category_name: 'Costo de los productos vendidos', category_clase: 'gasto', category_grupo: 'costo_venta', amount: 40, amount_cup: 40, debe: 40, haber: null, contrapartidas: 'ACT_EFECTIVO_CUP, ACT_INVENTARIO, ING_VENTAS', saldo_acumulado: 40 }),
      fila({ id: 'm4', sense: 'credito', category_code: 'ACT_INVENTARIO', category_name: 'Inventario de mercancías', category_clase: 'activo', amount: 40, amount_cup: 40, haber: 40, saldo_acumulado: -40, contrapartidas: 'ACT_EFECTIVO_CUP, GAS_COSTO_VENTAS, ING_VENTAS' }),
      fila({ id: 'm5', entry_id: 'entry-recepcion-1', document_type: 'RECEPCION', document_id: 'a1111111-1111-1111-1111-111111111111', document_number: 'REC-0001', description: 'Recepción de mercancía', sense: 'debito', category_code: 'ACT_INVENTARIO', category_name: 'Inventario de mercancías', category_clase: 'activo', amount: 50, amount_cup: 50, debe: 50, haber: null, saldo_acumulado: 10, contrapartidas: 'PAS_CXP_PROV' }),
      fila({ id: 'm6', entry_id: 'entry-recepcion-1', document_type: 'RECEPCION', document_id: 'a1111111-1111-1111-1111-111111111111', document_number: 'REC-0001', description: 'Recepción de mercancía', sense: 'credito', category_code: 'PAS_CXP_PROV', category_name: 'Cuentas por pagar a proveedores', category_clase: 'pasivo', amount: 50, amount_cup: 50, haber: 50, saldo_acumulado: 50, contrapartidas: 'ACT_INVENTARIO' }),
    ];
  return {
    desde: '2026-11-01',
    hasta: '2026-11-30',
    generacion: { id: 'g-1', code: 'GEN-001' },
    total,
    total_asientos: 2,
    indicadores: {
      movimientos: total,
      asientos: 2,
      debe: 190,
      haber: 190,
      diferencia: 0,
      asientos_equilibrados: 2,
      asientos_desequilibrados: 0,
      con_incidencias: 0,
    },
    por_tipo: [
      { tipo: 'VENTA', nombre: 'Ventas', asientos: 1, lineas: 4, debe: 140, haber: 140 },
      { tipo: 'RECEPCION', nombre: 'Entradas de almacén', asientos: 1, lineas: 2, debe: 50, haber: 50 },
    ],
    monedas: [{ moneda: 'CUP', movimientos: total, importe: 190, importe_cup: 190 }],
    saldo_inicial: null,
    saldo_final: null,
    clase_categoria: null,
    tipos_disponibles: [
      { code: 'VENTA', name: 'Ventas' },
      { code: 'RECEPCION', name: 'Entradas de almacén' },
    ],
    categorias_disponibles: [
      { code: 'ING_VENTAS', name: 'Ingresos por ventas de productos', clase: 'ingreso', grupo: 'ingreso_operacional' },
    ],
    filas: rows,
  };
}

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

function lastUrl(): string {
  const call = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
  return String(call?.[0]);
}

beforeEach(() => {
  fetchMock.mockReset();
  useSubmayorStore.getState().clearFilters();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SubledgerView — consulta del submayor', () => {
  it('1 · consulta automática al montar con el período del mes en curso (limit 50, offset 0)', async () => {
    fetchMock.mockImplementation((_url: string) => Promise.resolve(jsonResponse(subledgerFixture())));
    render(<SubledgerView />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    const url = lastUrl();
    expect(url).toContain('/api/fin/statements/subledger?');
    expect(url).toContain(`store_id=${STORE}`);
    expect(url).toContain('limit=50');
    expect(url).toContain('offset=0');
    // Default: mes en curso (from = AAAA-MM-01) — NUNCA un histórico ilimitado
    const from = new URLSearchParams(url.split('?')[1]).get('from') ?? '';
    expect(from).toMatch(/^\d{4}-\d{2}-01$/);
  });

  it('2 · indicadores dinámicos (FASE 6): partidas, asientos, Debe, Haber y diferencia', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(subledgerFixture())));
    render(<SubledgerView />);

    await waitFor(() => {
      expect(screen.getByTestId('ind-movimientos').textContent).toBe('6');
    });
    expect(screen.getByTestId('ind-asientos').textContent).toBe('2');
    expect(screen.getByTestId('ind-debe').textContent).toContain('190');
    expect(screen.getByTestId('ind-haber').textContent).toContain('190');
    expect(screen.getByTestId('ind-diferencia').textContent).toContain('0');
  });

  it('3 · tabla contable: Debe y Haber separados, contrapartidas y partidas del mismo asiento sin colapsar', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(subledgerFixture())));
    render(<SubledgerView />);

    await waitFor(() => {
      expect(screen.getByTestId('submayor-tabla')).toBeTruthy();
    });
    // Las 6 partidas están presentes (una fila por línea de asiento)
    for (const id of ['m1', 'm2', 'm3', 'm4', 'm5', 'm6']) {
      expect(screen.getByTestId(`submayor-fila-${id}`)).toBeTruthy();
    }
    // Encabezados contables con Debe y Haber INDEPENDIENTES
    expect(screen.getByText('DEBE (CUP)')).toBeTruthy();
    expect(screen.getByText('HABER (CUP)')).toBeTruthy();
    // El débito 100 (m1) y el crédito 100 (m2) están en la tabla
    expect(screen.getByTestId('submayor-fila-m1').textContent).toContain('100');
    expect(screen.getByTestId('submayor-fila-m2').textContent).toContain('100');
    // Contrapartidas reales del asiento de venta (las OTRAS cuentas)
    expect(screen.getByTestId('submayor-fila-m2').textContent).toContain('ACT_EFECTIVO_CUP');
    // Agrupación: la referencia del asiento aparece una vez por grupo
    // (entry-venta-1 → «Asiento entry-ve…», truncado a 8 caracteres)
    expect(screen.getAllByText(/Asiento entry-ve…/).length).toBe(1);
    expect(screen.getAllByText(/Asiento entry-re…/).length).toBe(1);
  });

  it('4 · filtros combinables: tipo + fechas se envían SOLO con «Consultar»', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(subledgerFixture())));
    render(<SubledgerView />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    // Seleccionar el tipo VENTA (criterio principal) y consultar
    fireEvent.click(screen.getByTestId('chip-tipo-VENTA'));
    expect(fetchMock).toHaveBeenCalledTimes(1); // sin consulta por interacción
    fireEvent.click(screen.getByTestId('btn-consultar-submayor'));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const url = new URLSearchParams(lastUrl().split('?')[1]);
    expect(url.get('types')).toBe('VENTA');

    // Restablecer vuelve al default sin tipos
    fireEvent.click(screen.getByTestId('btn-restablecer-submayor'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const url3 = new URLSearchParams(lastUrl().split('?')[1]);
    expect(url3.get('types')).toBeNull();
  });

  it('5 · la selección se conserva en el store de sesión (regreso sin perder filtros)', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(subledgerFixture())));
    render(<SubledgerView />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId('chip-tipo-RECEPCION'));
    fireEvent.click(screen.getByTestId('btn-consultar-submayor'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    const saved = useSubmayorStore.getState().filters;
    expect(saved).not.toBeNull();
    expect(saved!.tipos).toEqual(['RECEPCION']);
    expect(saved!.storeId).toBe(STORE);

    // Al volver a montar (regreso desde el documento), los filtros persisten
    cleanup();
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(subledgerFixture())));
    render(<SubledgerView />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const url = new URLSearchParams(lastUrl().split('?')[1]);
    expect(url.get('types')).toBe('RECEPCION');
    expect(screen.getByTestId('chip-tipo-RECEPCION').getAttribute('aria-pressed')).toBe('true');
  });

  it('6 · «Ver contabilización» de una fila abre el detalle del asiento (entry_id real)', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (String(url).includes('/entry-detail')) {
        return Promise.resolve(jsonResponse({
          asiento: {
            id: 'entry-venta-1', store_id: STORE, store_name: 'Tienda Habana',
            document_type: 'VENTA', document_type_name: 'Ventas',
            document_id: 'e2614f36-4c86-4317-b80f-6f2fb5d34648', document_number: 'V-0001',
            event: 'reconocimiento', economic_date: '2026-11-20', posted_at: '2026-11-20T18:00:00Z',
            status: 'posted', description: 'Venta de productos', reversal_of: null, payment_ref: null,
            created_by: null, generacion: { id: 'g-1', code: 'GEN-001' },
            regla: { id: 'rv-1', version: 1, status: 'active', effective_from: '2026-11-13', notes: 'Regla por defecto', ambito_tienda: false },
            movements_snapshot: [],
          },
          partidas: [
            { id: 'm1', category_code: 'ACT_EFECTIVO_CUP', category_name: 'Efectivo en caja (CUP)', clase: 'activo', grupo: 'activo_corriente', sense: 'debito', amount: 100, amount_cup: 100, currency: 'CUP', currency_origin: null, amount_origin: null, exchange_rate: 1, description: 'Venta de productos', traza: null },
            { id: 'm2', category_code: 'ING_VENTAS', category_name: 'Ingresos por ventas', clase: 'ingreso', grupo: 'ingreso_operacional', sense: 'credito', amount: 100, amount_cup: 100, currency: 'CUP', currency_origin: null, amount_origin: null, exchange_rate: 1, description: 'Venta de productos', traza: null },
          ],
          comprobacion: { total_debe: 100, total_haber: 100, diferencia: 0, equilibrado: true },
          relacionados: [],
        }));
      }
      return Promise.resolve(jsonResponse(subledgerFixture()));
    });
    render(<SubledgerView />);
    await waitFor(() => expect(screen.getByTestId('submayor-tabla')).toBeTruthy());

    fireEvent.click(screen.getByTestId('ver-contabilizacion-m1'));
    await waitFor(() => expect(screen.getByTestId('dialog-detalle-asiento')).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('estado-equilibrio-asiento').textContent).toBe('EQUILIBRADO'));
    // El detalle consulta por el entry_id REAL de la fila
    const entryCall = fetchMock.mock.calls.map((c) => String(c[0])).find((u) => u.includes('/entry-detail'));
    expect(entryCall).toContain('entry_id=entry-venta-1');
  });

  it('7 · «Ver más» pagina en el servidor con offset acumulado', async () => {
    fetchMock.mockImplementation((_url: string) => {
      const u = new URLSearchParams(String(_url).split('?')[1]);
      const offset = Number(u.get('offset') ?? 0);
      const page = subledgerFixture(8, offset === 0 ? undefined : [fila({ id: 'm7' }), fila({ id: 'm8' })]);
      return Promise.resolve(jsonResponse(page));
    });
    render(<SubledgerView />);
    await waitFor(() => expect(screen.getByTestId('btn-ver-mas-submayor')).toBeTruthy());

    fireEvent.click(screen.getByTestId('btn-ver-mas-submayor'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const url = new URLSearchParams(lastUrl().split('?')[1]);
    expect(url.get('offset')).toBe('6');
    expect(screen.getByTestId('submayor-contador').textContent).toContain('8 de 8');
  });

  it('8 · estado vacío y de error bien diseñados (FASE 8)', async () => {
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(jsonResponse(subledgerFixture(0, []))),
    );
    const { rerender } = render(<SubledgerView />);
    await waitFor(() => expect(screen.getByTestId('submayor-vacio')).toBeTruthy());
    expect(screen.getByTestId('submayor-vacio').textContent).toContain('Sin movimientos');

    // Error del servidor → estado de error con reintento
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve({ ok: false, status: 403, json: async () => ({ error: 'ERR_UNAUTHORIZED' }) } as unknown as Response),
    );
    rerender(<SubledgerView key="err" />);
    await waitFor(() => expect(screen.getByTestId('submayor-error')).toBeTruthy());
    expect(screen.getByTestId('submayor-error').textContent).toContain('ERR_UNAUTHORIZED');
  });
});

describe('fetchAllSubledgerRows — integridad de la exportación (FASE 7)', () => {
  it('recupera TODAS las páginas sin duplicados y verifica exportadas = total', async () => {
    const page1 = subledgerFixture(3, [fila({ id: 'a1' }), fila({ id: 'a2' })]);
    const page2 = subledgerFixture(3, [fila({ id: 'a3' })]);
    fetchMock.mockImplementation((_url: string) => {
      const offset = Number(new URLSearchParams(String(_url).split('?')[1]).get('offset') ?? 0);
      return Promise.resolve(jsonResponse(offset === 0 ? page1 : page2));
    });

    const filters = {
      storeId: STORE, from: '2026-11-01', to: '2026-11-30', tipos: [], evento: '',
      estado: '' as const, categoria: '', moneda: '', docRef: '', busqueda: '',
    };
    const result = await fetchAllSubledgerRows(filters, 'tok-123');
    expect(result.filas.map((f) => f.id)).toEqual(['a1', 'a2', 'a3']);
    expect(result.data.indicadores.movimientos).toBe(3);
  });

  it('aborta sin archivo parcial si el servidor devuelve menos que el total', async () => {
    // El servidor dice total=5 pero solo entrega 2 filas y luego nada.
    fetchMock.mockImplementation((_url: string) => {
      const offset = Number(new URLSearchParams(String(_url).split('?')[1]).get('offset') ?? 0);
      return Promise.resolve(
        jsonResponse(offset === 0 ? subledgerFixture(5, [fila({ id: 'a1' }), fila({ id: 'a2' })]) : subledgerFixture(5, [])),
      );
    });
    const filters = {
      storeId: STORE, from: '2026-11-01', to: '2026-11-30', tipos: [], evento: '',
      estado: '' as const, categoria: '', moneda: '', docRef: '', busqueda: '',
    };
    await expect(fetchAllSubledgerRows(filters, 'tok-123')).rejects.toThrow(/Integridad de exportación/);
  });
});
