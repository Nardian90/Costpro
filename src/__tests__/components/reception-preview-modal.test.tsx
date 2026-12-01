/**
 * ADNEGOCIO-RECEPCIONES-PREVIEW-PDF-001 — modal de Vista previa de recepción.
 *
 * Contrato:
 *  - Reutiliza el núcleo COMPARTIDO PdfPreviewPanel (extraído del Reporte
 *    Entrega): mismo iframe del blob, mismos estados de carga/error y misma
 *    acción «Descargar PDF» — no existe una segunda implementación de la
 *    experiencia de vista previa.
 *  - El documento mostrado es el SC-2-04 de la recepción (mismo motor que la
 *    descarga): la cabecera identifica la recepción (número documental /
 *    factura / ID corto), su fecha y proveedor, y declara la configuración
 *    vigente de valores económicos.
 *  - Cerrar devuelve al listado sin tocar nada (onClose; el estado de filtros
 *    vive en el hook de la vista y no se altera).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { renderWithDialogs } from '../helpers/render-with-dialogs';

vi.mock('sonner', () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() },
}));

import { ReceptionPreviewModal } from '@/components/views/terminal/views/receptions/ReceptionPreviewModal';

const RECEIPT = {
  id: 'fd9d6c88-5db8-49ea-b185-8bc96cc93e63',
  store_id: '5e6fe821-5465-48b1-b3f1-3aa3182edc38',
  supplier: 'Vitallcons',
  reception_date: '2026-07-01',
  reference_doc: 'FAC-VITALLCONS-001',
  document_number: 'ENT-000042-2026',
  total_cost: 136500,
  status: 'active',
  created_at: '2026-08-11T22:49:18.423872+00:00',
} as any;

function setup(overrides: Partial<Parameters<typeof ReceptionPreviewModal>[0]> = {}) {
  const onClose = vi.fn();
  const onRegenerate = vi.fn();
  const onExport = vi.fn();
  const utils = renderWithDialogs(
    <ReceptionPreviewModal
      receipt={RECEIPT}
      isOpen
      onClose={onClose}
      previewUrl="blob:http://localhost/pdf-preview"
      previewLoading={false}
      previewError={null}
      onRegenerate={onRegenerate}
      onExport={onExport}
      isExporting={false}
      incluirValores
      {...overrides}
    />,
  );
  return { onClose, onRegenerate, onExport, ...utils };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ReceptionPreviewModal — misma experiencia documental que Reporte Entrega', () => {
  it('muestra el iframe del blob compartido e identifica la recepción', () => {
    setup();
    const iframe = screen.getByTitle('Vista previa del documento de recepción (ENT-000042-2026)');
    expect(iframe).toBeDefined();
    expect(iframe.getAttribute('src')).toBe('blob:http://localhost/pdf-preview');
    expect(screen.getByText(/Vitallcons/)).toBeDefined();
    expect(screen.getByText(/Valores económicos:/)).toBeDefined();
    expect(screen.getByText('ENT-000042-2026')).toBeDefined();
  });

  it('la descarga es una acción explícita independiente (mismo builder del documento)', () => {
    const { onExport } = setup();
    const btn = screen.getByRole('button', { name: /Descargar PDF/i });
    fireEvent.click(btn);
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('estado de carga y estado de error con reintento (patrón del Reporte Entrega)', () => {
    const { onRegenerate, rerender } = setup({ previewUrl: null, previewLoading: true });
    expect(screen.getByText(/Generando vista previa del documento/i)).toBeDefined();
    rerender(
      <ReceptionPreviewModal
        receipt={RECEIPT}
        isOpen
        onClose={() => {}}
        previewUrl={null}
        previewLoading={false}
        previewError="No se pudo generar la vista previa: red caída"
        onRegenerate={onRegenerate}
        onExport={() => {}}
        isExporting={false}
        incluirValores
      />,
    );
    expect(screen.getByRole('alert')).toBeDefined();
    const retry = screen.getByRole('button', { name: /Reintentar/i });
    fireEvent.click(retry);
    expect(onRegenerate).toHaveBeenCalledTimes(1);
  });

  it('cerrar el modal devuelve al listado (onClose; sin tocar filtros ni posición)', () => {
    const { onClose } = setup();
    // El botón «Close» del Dialog dispara onOpenChange(false) → onClose del hook
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('sin recepción no renderiza nada (guard)', () => {
    const { container } = renderWithDialogs(
      <ReceptionPreviewModal
        receipt={null}
        isOpen
        onClose={() => {}}
        previewUrl={null}
        previewLoading={false}
        previewError={null}
        onRegenerate={() => {}}
        onExport={() => {}}
        isExporting={false}
        incluirValores
      />,
    );
    expect(container.innerHTML).toBe('');
  });
});
