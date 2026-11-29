/**
 * ADN-DASHBOARD-INTEGRATION-001 — tests del componente «NÚCLEO ADN · IDENTIDAD».
 *
 * Cobertura (jsdom NO implementa WebGL → se ejercita la rama de fallback,
 * que es exactamente la alternativa prevista para dispositivos sin WebGL):
 *   - Identidad visual: etiqueta «NÚCLEO ADN · IDENTIDAD» + pista interactiva.
 *   - Accesibilidad: role="img" + aria-label descriptivo + data-testid canónico.
 *   - Fallback honesto sin WebGL: emblema estático, SIN canvas colgado.
 *   - Ciclo de vida: montaje/desmontaje repetidos sin errores (Strict Mode).
 * La escena 3D real (three.js) se valida en QA de browser con WebGL
 * (misión §7: verificación en la aplicación real, no en jsdom).
 */

import { describe, it, expect } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';
import AdnCoreIdentity from '@/components/views/terminal/views/dashboard/AdnCoreIdentity';

describe('AdnCoreIdentity (NÚCLEO ADN · IDENTIDAD)', () => {
  it('renderiza la etiqueta y la pista de identidad del demo', () => {
    render(<AdnCoreIdentity />);
    expect(screen.getByText('NÚCLEO ADN · IDENTIDAD')).toBeInTheDocument();
    expect(screen.getByText('ADNEGOCIO · INTERACTIVO')).toBeInTheDocument();
    cleanup();
  });

  it('accesibilidad: role img + aria-label + data-testid canónico', () => {
    render(<AdnCoreIdentity />);
    const el = screen.getByTestId('adn-core-identity');
    expect(el.getAttribute('role')).toBe('img');
    expect(el.getAttribute('aria-label')).toContain('Núcleo ADN');
    expect(el.className).toContain('overflow-hidden'); // nunca desborda la columna
    cleanup();
  });

  it('sin WebGL: fallback estático honesto (emblema ADN, sin canvas 3D)', () => {
    // jsdom no implementa WebGL → getContext devuelve null → rama de fallback.
    render(<AdnCoreIdentity />);
    const container = screen.getByTestId('adn-core-identity');
    expect(container.querySelector('canvas')).toBeNull();
    // El emblema estático conserva la identidad (ADN) sin inventar escena.
    expect(screen.getByText('ADN', { selector: 'span' })).toBeInTheDocument();
    cleanup();
  });

  it('ciclo de vida: montaje y desmontaje repetidos sin errores (Strict Mode)', () => {
    // Strict Mode monta → desmonta → monta. El cleanup no debe lanzar aunque
    // la escena nunca se haya inicializado (sin WebGL en jsdom).
    expect(() => {
      const first = render(<AdnCoreIdentity />);
      first.unmount();
      const second = render(<AdnCoreIdentity />);
      second.unmount();
      const third = render(<AdnCoreIdentity />);
      expect(screen.getByTestId('adn-core-identity')).toBeInTheDocument();
      third.unmount();
    }).not.toThrow();
    cleanup();
  });
});
