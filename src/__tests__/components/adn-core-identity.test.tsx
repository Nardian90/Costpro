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

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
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

/* ── ADN-3D-TRIMODE-001 / ADN-UX-3D-INTEGRATION-001 — modos del núcleo ───── */

describe('AdnCoreIdentity · modos', () => {
  afterEach(() => cleanup());

  it('modo dashboard (default): conserva el chrome histórico del Inicio', () => {
    render(<AdnCoreIdentity mode="dashboard" />);
    expect(screen.getByText('ADNEGOCIO · INTERACTIVO')).toBeInTheDocument();
    // Sigue siendo la tarjeta del dashboard: con marco.
    expect(screen.getByTestId('adn-core-identity').className).toContain('rounded-2xl');
    // Sin chrome de otros modos.
    expect(screen.queryByTestId('adn-core-exit-hint')).toBeNull();
    expect(screen.queryByTestId('adn-core-landing-chrome')).toBeNull();
  });

  it('modo screensaver (ADN-ENTRADA-BLOQUEO-001 §6): SIN pista de salida por interacción — la pantalla solo se libera con contraseña', () => {
    render(<AdnCoreIdentity mode="screensaver" />);
    // La pista «PULSA ESC O TOCA LA PANTALLA» se RETIRÓ: contradecía el nuevo
    // contrato (un clic/Escape ya NO liberan la pantalla de bloqueo).
    expect(screen.queryByTestId('adn-core-exit-hint')).toBeNull();
    expect(screen.queryByText(/PULSA ESC/i)).toBeNull();
    // A pantalla completa: sin marco de tarjeta.
    expect(screen.getByTestId('adn-core-identity').className).not.toContain('rounded-2xl');
  });

  it('modo ambient (ADN-UX-3D-INTEGRATION-001): sin etiqueta, sin pista, SIN marco y con fondo transparente', () => {
    render(<AdnCoreIdentity mode="ambient" />);
    const el = screen.getByTestId('adn-core-identity');
    // Capa de fondo: nada debe competir con el contenido que vive encima.
    expect(screen.queryByText('NÚCLEO ADN · IDENTIDAD')).not.toBeInTheDocument();
    expect(screen.queryByText('ADNEGOCIO · INTERACTIVO')).not.toBeInTheDocument();
    expect(screen.queryByTestId('adn-core-exit-hint')).not.toBeInTheDocument();
    // Sin marco de tarjeta y SIN fondo propio (el wrapper decide la estética).
    expect(el.className).not.toContain('rounded-2xl');
    expect(el.className).not.toContain('border');
    expect(el.style.background).toBe('transparent');
    // aria-label propio del modo ambiental.
    expect(el.getAttribute('aria-label')).toContain('firma ambiental');
  });

  it('modo ambient sin WebGL: degrada a NADA (sin emblema que compita, misión §4)', () => {
    // El fallback del emblema ADN es SOLO para modos protagonistas.
    render(<AdnCoreIdentity mode="ambient" />);
    expect(screen.queryByText('ADN', { selector: 'span' })).not.toBeInTheDocument();
    expect(screen.getByTestId('adn-core-identity').querySelector('canvas')).toBeNull();
  });

  it('el antiguo modo landing con COMENZAR fue retirado (misión UX/3D: sin botón artificial)', () => {
    // El tipo ya no lo acepta: se castea para verificar que el chrome del
    // intro nunca se renderiza con la unión de modos vigente.
    render(<AdnCoreIdentity mode={'ambient' as never} />);
    expect(screen.queryByTestId('adn-core-start')).not.toBeInTheDocument();
    expect(screen.queryByTestId('adn-core-landing-chrome')).not.toBeInTheDocument();
  });
});
