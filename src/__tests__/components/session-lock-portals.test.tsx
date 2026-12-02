/**
 * MISIÓN ADN-LANDING-LOCK-002 (§7/§8) — bloqueo INTEGRAL de portales.
 *
 * Causa raíz (PR #1773): `inert` cubría el div raíz del shell, pero TODO lo
 * portalizado a document.body escapaba (FAB/SpeedDial z-110, CommandPalette
 * z-100, POSPortalModal z-10000, Radix abierto). Solución: host único de
 * portales DENTRO del shell inertizado + desmontaje de los portales de la
 * app (Portal.tsx → null) durante el bloqueo + z dominante del overlay.
 *
 * Cobertura:
 *  - Portal.tsx: con el bloqueo activo NO monta (el FAB y sus opciones
 *    desaparecen del DOM, no solo se ocultan); sin bloqueo monta en el host.
 *  - SpeedDial (FAB de Vender): con el bloqueo activo no existe ni el trigger
 *    ni las opciones; abierto al momento de bloquear → desmontado.
 *  - Contrato estático: los 11 wrappers ui/* de Radix y los portales propios
 *    (CommandPalette, POSPortalModal) montan en el host del shell
 *    (portalContainer()) → heredan `inert` y quedan bajo el overlay.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Portal } from '@/components/ui/Portal';
import { SpeedDial, type SpeedDialAction } from '@/components/ui/SpeedDial';
import { useScreensaverStore } from '@/store/screensaver-store';
import { LOCK_PORTAL_HOST_ID } from '@/lib/portal-container';

const actions: SpeedDialAction[] = [
  { id: 'view-cart', label: 'Caja', icon: (() => null) as never, onClick: () => {} },
  { id: 'scan', label: 'Escanear SKU', icon: (() => null) as never, onClick: () => {} },
  { id: 'clear-cart', label: 'Anular Carrito', icon: (() => null) as never, onClick: () => {} },
];

beforeEach(() => {
  useScreensaverStore.setState({ active: false });
});

describe('ADN-LANDING-LOCK-002 — portales bajo el bloqueo', () => {
  it('Portal: con la sesión bloqueada NO renderiza nada (desmontaje, no ocultamiento)', () => {
    useScreensaverStore.setState({ active: true });
    const { container, baseElement } = render(
      <Portal>
        <div data-testid="portal-child">contenido</div>
      </Portal>
    );
    expect(container.querySelector('[data-testid="portal-child"]')).toBeNull();
    expect(baseElement.querySelector('[data-testid="portal-child"]')).toBeNull();
  });

  it('Portal: sin bloqueo monta en el host del shell cuando existe', () => {
    const host = document.createElement('div');
    host.id = LOCK_PORTAL_HOST_ID;
    document.body.appendChild(host);
    try {
      render(
        <Portal>
          <div data-testid="portal-child">contenido</div>
        </Portal>
      );
      expect(host.querySelector('[data-testid="portal-child"]')).not.toBeNull();
    } finally {
      host.remove();
    }
  });

  it('FAB de Vender (SpeedDial): con el bloqueo activo NO existe (ni trigger ni opciones)', () => {
    useScreensaverStore.setState({ active: true });
    const { baseElement } = render(<SpeedDial actions={actions} />);
    expect(baseElement.querySelector('[aria-label="Abrir menú de acciones"]')).toBeNull();
    expect(screen.queryByText('Anular Carrito')).toBeNull();
    expect(baseElement.querySelector('[data-testid="portal-child"], .z-\\[110\\]')).toBeNull();
  });

  it('FAB de Vender: abierto al momento de bloquear → se DESMONTA al activarse el bloqueo', () => {
    const { baseElement } = render(<SpeedDial actions={actions} />);
    const trigger = baseElement.querySelector('[aria-label="Abrir menú de acciones"]');
    expect(trigger).not.toBeNull();
    fireEvent.click(trigger!);
    // opciones visibles antes del bloqueo
    expect(screen.queryByText('Caja')).not.toBeNull();
    // bloquear → todo el portal (trigger + opciones) desaparece del DOM
    act(() => { useScreensaverStore.getState().activate(); });
    expect(baseElement.querySelector('[aria-label="Cerrar menú de acciones"]')).toBeNull();
    expect(screen.queryByText('Caja')).toBeNull();
    expect(screen.queryByText('Anular Carrito')).toBeNull();
  });

  it('contrato estático: los portales de la app montan en el host del shell (portalContainer)', () => {
    const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
    const radixUi = [
      'dialog', 'alert-dialog', 'sheet', 'drawer', 'dropdown-menu', 'select',
      'popover', 'tooltip', 'hover-card', 'menubar', 'context-menu',
    ].map((n) => `src/components/ui/${n}.tsx`);
    for (const f of radixUi) {
      expect(read(f).includes('portalContainer()'), `${f} debe montar en el host`).toBe(true);
    }
    expect(read('src/components/ui/CommandPalette.tsx')).toContain('portalContainer() ?? document.body');
    expect(read('src/components/views/terminal/views/pos/POSPortalModal.tsx')).toContain('portalContainer() ?? document.body');
    // TerminalShell monta el host como ÚLTIMO hijo del div raíz inertizado
    const shell = read('src/components/views/TerminalShell.tsx');
    expect(shell).toContain('<LockPortalHost />');
    expect(shell.indexOf('<LockPortalHost />')).toBeGreaterThan(shell.indexOf('inert={lockActive || undefined}'));
    // el overlay domina TODOS los z-index de la app (incluido sonner 999999999)
    expect(read('src/components/views/terminal/ScreensaverOverlay.tsx')).toContain('z-[2147483000]');
  });
});
