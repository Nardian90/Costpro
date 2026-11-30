/**
 * CP-CYCLE5-FINAL-CLOSURE-001 — Tests del bloque «Cobertura contable por tipo
 * documental» (integración de la RPC fin_coverage_report · CP-MASTER-001 P3
 * en la pestaña Conciliación de Estados Financieros).
 *
 * Contrato verificado:
 *   1. Render de filas EXACTAS del RPC + KPIs agregados en cliente (sin
 *      recalcular contabilidad en frontend) + tono de brecha (warning).
 *   2. Estado vacío del período (sin documentos terminales).
 *   3. Estado de error con reintentos (la reconsulta re-invoca la RPC).
 *   4. Fila ERR_ESQUEMA: el hueco se REPORTA (universo NULL), no se oculta.
 *   5. Recarga automática al cambiar tienda, período o refreshKey.
 *   6. Exportación CSV con los datos exactos (BOM UTF-8, sin re-cálculos).
 *   7. La llamada lleva p_store_id / p_from / p_to (parámetros reales de la RPC).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

type RpcResult = { data: FinCoverageRow[] | null; error: { message: string } | null };
const rpcMock = vi.fn(async (_name: string, _args: Record<string, unknown>): Promise<RpcResult> => ({
  data: [] as FinCoverageRow[] | null,
  error: null,
}));

vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    rpc: (...a: unknown[]) => (rpcMock as unknown as (...a: unknown[]) => Promise<{ data: unknown; error: unknown }>)(...a),
  },
}));

vi.mock('@/store', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({ token: 'tok-123', user: { id: 'u1', role: 'manager', activeStoreId: 'store-1', memberships: [] } }),
}));

import { FinCoverageBlock } from '@/components/views/terminal/views/financial_statements/FinCoverageBlock';
import type { FinCoverageRow } from '@/components/views/terminal/views/financial_statements/types';

function rowFixture(overrides: Partial<FinCoverageRow> = {}): FinCoverageRow {
  return {
    store_id: 'store-1',
    store_name: 'TIENDA TEST',
    doc_type: 'VALE_SALIDA',
    universo: 4,
    con_asiento: 3,
    en_generacion_activa: 3,
    en_superseded: 0,
    sin_asiento: 1,
    asientos_reversados: 0,
    errores_pendientes: 1,
    skips_resueltos: 1,
    ultimo_documento: '2026-11-29T10:00:00+00:00',
    ultimo_asiento: '2026-11-29T10:01:00+00:00',
    ...overrides,
  };
}

function renderBlock(props: Partial<Parameters<typeof FinCoverageBlock>[0]> = {}) {
  return render(
    <FinCoverageBlock storeId="store-1" from="2026-11-01" to="2026-11-29" refreshKey={0} {...props} />,
  );
}

describe('FinCoverageBlock (fin_coverage_report · P3)', () => {
  beforeEach(() => {
    rpcMock.mockClear();
  });
  afterEach(() => cleanup());

  it('consulta la RPC con los parámetros reales (p_store_id, p_from, p_to)', async () => {
    renderBlock();
    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(1));
    expect(rpcMock.mock.calls[0][0]).toBe('fin_coverage_report');
    expect(rpcMock.mock.calls[0][1]).toEqual({
      p_store_id: 'store-1',
      p_from: '2026-11-01',
      p_to: '2026-11-29',
    });
  });

  it('renderiza filas exactas del RPC y KPIs agregados con tono de brecha', async () => {
    rpcMock.mockResolvedValueOnce({ data: [rowFixture()], error: null });
    renderBlock();
    await waitFor(() => expect(screen.getByTestId('fin-coverage-row-VALE_SALIDA')).toBeTruthy());
    // KPIs agregados sobre la fila: documentos 4, sin asiento 1, errores 1, skips 1
    expect(screen.getByTestId('fin-coverage-kpi-universo').textContent).toBe('4');
    expect(screen.getByTestId('fin-coverage-kpi-sin-asiento').textContent).toBe('1');
    expect(screen.getByTestId('fin-coverage-kpi-errores').textContent).toBe('1');
    expect(screen.getByTestId('fin-coverage-kpi-skips').textContent).toBe('1');
    // Tono de brecha (hay sin_asiento > 0 y errores > 0)
    expect(screen.getByTestId('fin-coverage-block').className).toContain('border-warning');
    // Etiqueta legible del tipo (catálogo real) sin sustituir el código
    expect(screen.getByText('Vales de salida')).toBeTruthy();
    expect(screen.getByText('(VALE_SALIDA)')).toBeTruthy();
    // Código de tipo nuevo/ajeno: se muestra tal cual (sin semántica inventada)
    rpcMock.mockResolvedValueOnce({ data: [rowFixture({ doc_type: 'TIPO_NUEVO', universo: 1, con_asiento: 1, en_generacion_activa: 1, sin_asiento: 0, errores_pendientes: 0 })], error: null });
    cleanup();
    renderBlock();
    await waitFor(() => expect(screen.getByText('TIPO_NUEVO')).toBeTruthy());
  });

  it('muestra estado vacío cuando el período no tiene documentos ni errores', async () => {
    renderBlock();
    await waitFor(() => expect(screen.getByTestId('fin-coverage-empty')).toBeTruthy());
    expect(screen.getByTestId('fin-coverage-block').className).toContain('border-success');
    // Sin filas no hay botón de exportación ni tabla
    expect(screen.queryByTestId('fin-coverage-table')).toBeNull();
    expect(screen.queryByTestId('fin-coverage-export')).toBeNull();
  });

  it('reporta el hueco ERR_ESQUEMA (universo NULL) en lugar de ocultarlo', async () => {
    rpcMock.mockResolvedValueOnce({
      data: [rowFixture({ doc_type: 'NOMINA', universo: null, con_asiento: null, en_generacion_activa: null, en_superseded: null, sin_asiento: null, asientos_reversados: null, errores_pendientes: null, skips_resueltos: null, ultimo_documento: 'ERR_ESQUEMA: la tabla no tiene columna created_at', ultimo_asiento: null })],
      error: null,
    });
    renderBlock();
    await waitFor(() => expect(screen.getByTestId('fin-coverage-err-NOMINA')).toBeTruthy());
    expect(screen.getByTestId('fin-coverage-err-NOMINA').textContent).toContain('ERR_ESQUEMA');
    // El error de esquema también activa el tono de brecha
    expect(screen.getByTestId('fin-coverage-block').className).toContain('border-warning');
  });

  it('muestra estado de error con Reintentar que re-invoca la RPC', async () => {
    rpcMock.mockResolvedValueOnce({ data: null, error: new Error('ERR_PERMISSION_DENIED: sin acceso') });
    renderBlock();
    await waitFor(() => expect(screen.getByTestId('fin-coverage-error')).toBeTruthy());
    expect(screen.getByTestId('fin-coverage-error').textContent).toContain('ERR_PERMISSION_DENIED');
    expect(rpcMock).toHaveBeenCalledTimes(1);
    rpcMock.mockResolvedValueOnce({ data: [], error: null });
    fireEvent.click(screen.getByText('Reintentar'));
    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId('fin-coverage-empty')).toBeTruthy());
  });

  it('recarga al cambiar tienda, período o refreshKey (req. 8 de la misión)', async () => {
    const { rerender } = renderBlock();
    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(1));
    // Nueva tienda → nuevos parámetros
    rerender(<FinCoverageBlock storeId="store-2" from="2026-11-01" to="2026-11-29" refreshKey={0} />);
    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(2));
    expect(rpcMock.mock.calls[1][1]).toMatchObject({ p_store_id: 'store-2' });
    // Nuevo período
    rerender(<FinCoverageBlock storeId="store-2" from="2026-10-01" to="2026-10-31" refreshKey={0} />);
    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(3));
    expect(rpcMock.mock.calls[2][1]).toMatchObject({ p_from: '2026-10-01', p_to: '2026-10-31' });
    // «Actualizar» global
    rerender(<FinCoverageBlock storeId="store-2" from="2026-10-01" to="2026-10-31" refreshKey={1} />);
    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(4));
  });

  it('exporta CSV con los datos exactos del RPC (BOM UTF-8, sin re-cálculos)', async () => {
    rpcMock.mockResolvedValueOnce({ data: [rowFixture()], error: null });
    const createObjectURL = vi.fn(() => 'blob:fake');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(global.URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    Object.defineProperty(global.URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });
    let capturedCsv = '';
    const RealBlob = global.Blob;
    const BlobSpy = vi.fn().mockImplementation(function (parts: BlobPart[]) {
      capturedCsv = String(parts[0] ?? '');
      return new RealBlob([], { type: 'text/plain' });
    }) as unknown as typeof Blob;
    Object.defineProperty(global, 'Blob', { value: BlobSpy, configurable: true });
    try {
      renderBlock();
      await waitFor(() => expect(screen.getByTestId('fin-coverage-export')).toBeTruthy());
      fireEvent.click(screen.getByTestId('fin-coverage-export'));
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(capturedCsv.startsWith('\uFEFF')).toBe(true);
      expect(capturedCsv).toContain('VALE_SALIDA');
      expect(capturedCsv).toContain('"4","3","3","0","1","0","1","1"');
      expect(capturedCsv).toContain('2026-11-29T10:01:00+00:00');
      expect(screen.getByTestId('fin-coverage-block').textContent).not.toContain('undefined');
    } finally {
      Object.defineProperty(global, 'Blob', { value: RealBlob, configurable: true });
    }
  });
});
