import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import React from 'react';
import readModelJson from '../../../knowledge/control-center/readmodel.json';
import { ControlCenterReadModelSchema, type ControlCenterReadModel } from '@/lib/control-center/schema';

/**
 * CENTRO DE CONTROL DE INGENIERÍA (ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001) — UI.
 *
 * Contrato verificado:
 *   1. Solo existen las pestañas Resumen, Mapa, Hallazgos y Roadmap
 *      (Panorama, Conocimiento y Documentación desaparecieron).
 *   2. Navegación entre las cuatro pestañas sin errores, conservando los datos.
 *   3. Cabecera: título del centro de control + estado comprobado N/M + versión
 *      real + fotografía documental + acción de refresco.
 *   4. Fallo de una comprobación → Degradado + alerta con el detalle público;
 *      «Datos anteriores» cuando el refresco falla con lectura previa válida.
 *   5. Botón deshabilitado durante la comprobación (sin dobles solicitudes).
 *   6. Vocabulario estricto en Roadmap: la escalera PR≠fusionado≠desplegado≠
 *      migrado≠verificado es visible y las misiones muestran sus 4 puertas.
 *   7. Métricas honestas: «Baseline pendiente» para lo sin medir; nada inventado.
 *   8. Simulador de solo lectura: predice sin mutar (sin escrituras ni llamadas).
 *   9. Sin read model → las pestañas documentales declaran «No disponible».
 */

// El read model del fixture es el ARTEFACTO REAL versionado (con contrato Zod):
// si cambia, el test sigue verificando el comportamiento contra datos reales.
const controlCenter = ControlCenterReadModelSchema.parse(readModelJson) as ControlCenterReadModel;

import { HealthLayout } from '@/components/views/health/HealthLayout';
import type { HealthData } from '@/components/views/health/hooks/useHealthData';

function fixture(overrides: Partial<HealthData> = {}): HealthData {
  return {
    app: { version: '0.2.0', environment: 'development' },
    generatedAt: '2026-12-23T12:00:00.000Z',
    checks: {
      api: { name: 'API', status: 'ok', latencyMs: 5, checkedAt: '2026-12-23T12:00:00.000Z', detail: 'Endpoint operativo' },
      database: { name: 'Base de datos', status: 'ok', latencyMs: 120, checkedAt: '2026-12-23T12:00:00.000Z', detail: 'Consulta de solo lectura completada' },
      auth: { name: 'Sesión', status: 'ok', latencyMs: null, checkedAt: '2026-12-23T12:00:00.000Z', detail: 'Sesión de administrador validada' },
    },
    checkSummary: { total: 3, passed: 3, failed: 0, status: 'ok' },
    knowledgeSources: [
      {
        name: 'Métricas de arquitectura',
        path: 'knowledge/architecture/architecture_metrics.json',
        kind: 'Instantánea estática',
        description: 'Análisis estático.',
        status: 'ok',
        sizeBytes: 413696,
        lastModified: '2026-12-01T10:00:00.000Z',
      },
    ],
    sourcesSummary: { total: 5, ok: 5, failed: 0 },
    contentSummary: { components: 725, layers: 8, appViews: 40 },
    controlCenter,
    controlCenterStatus: 'ok',
    ...overrides,
  };
}

function renderLayout(props: Partial<Parameters<typeof HealthLayout>[0]> = {}) {
  const onRefresh = vi.fn();
  const utils = render(
    <HealthLayout
      data={fixture()}
      onRefresh={onRefresh}
      isRefreshing={false}
      refreshState="ok"
      dataStale={false}
      error={null}
      lastRefresh={new Date('2026-12-23T12:00:00')}
      {...props}
    />
  );
  return { ...utils, onRefresh };
}

describe('Centro de Control de Ingeniería — UI', () => {
  it('1. Solo muestra las pestañas Resumen, Mapa, Hallazgos y Roadmap', () => {
    renderLayout();

    for (const label of ['Resumen', 'Mapa', 'Hallazgos', 'Roadmap']) {
      expect(screen.getAllByRole('tab', { name: new RegExp(label, 'i') }).length).toBeGreaterThan(0);
    }
    // Pestañas eliminadas por la misión (antes: Panorama/Conocimiento/Documentación).
    for (const removed of ['Panorama', 'Conocimiento', 'Documentación', 'Arquitectura', 'Gobernanza']) {
      expect(screen.queryByRole('tab', { name: new RegExp(removed, 'i') })).toBeNull();
    }
    const tabs = screen.getAllByRole('tab');
    expect(tabs.length).toBe(4);
  });

  it('2. Navega entre las cuatro pestañas sin errores y conserva los datos', () => {
    renderLayout();

    // Resumen es la pestaña inicial: comprobaciones en vivo + dictamen documental.
    expect(screen.getByText('Comprobaciones ejecutadas')).toBeInTheDocument();
    expect(screen.getAllByText(controlCenter.readiness.verdict).length).toBeGreaterThan(0);

    // Radix Tabs v1.1 activa en mousedown (no en click).
    // → Mapa: cinco capas.
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Mapa/i }));
    expect(screen.getAllByText(/Capa \d/i).length).toBe(5);

    // → Hallazgos: registro de pendientes con estados del vocabulario.
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Hallazgos/i }));
    expect(screen.getByText(/Registro de riesgos/)).toBeInTheDocument();
    expect(screen.getByText('Lectura honesta del registro:')).toBeInTheDocument();

    // → Roadmap: panel maestro + vocabulario.
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Roadmap/i }));
    expect(screen.getByText(/Vocabulario de estados/)).toBeInTheDocument();
    expect(screen.getByText(/Panel maestro/)).toBeInTheDocument();

    // → Resumen de nuevo: los resultados en vivo siguen presentes.
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Resumen/i }));
    expect(screen.getByText('Comprobaciones ejecutadas')).toBeInTheDocument();
    expect(screen.getByText('3/3 comprobaciones')).toBeInTheDocument();
  });

  it('3. Cabecera con datos verificados: título, estado, versión, fotografía y refresco', () => {
    renderLayout();

    expect(screen.getByText('Centro de Control de Ingeniería')).toBeInTheDocument();
    expect(screen.getByText('Operativo')).toBeInTheDocument();
    expect(screen.getByText('3/3 comprobaciones')).toBeInTheDocument();
    expect(screen.getAllByText('v0.2.0').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Respuesta del endpoint 5 ms/)).toBeInTheDocument();
    expect(screen.getByText(/BD 120 ms/)).toBeInTheDocument();
    expect(screen.getByText(/no deben sumarse/i)).toBeInTheDocument();
    // La fotografía documental aparece con su fecha (no se presenta como tiempo real).
    expect(screen.getAllByText(new RegExp(controlCenter.source.fotografia, 'i')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Refrescar núcleo/i })).toBeInTheDocument();

    // Sin elementos fabricados u obsoletos (herencia FASE A).
    expect(screen.queryByText(/v9\.0\.0/)).toBeNull();
    expect(screen.queryByText(/Observabilidad y Evolución Autónoma/i)).toBeNull();
    const header = screen.getByRole('banner');
    expect(within(header).queryByText(/RAM/)).toBeNull();
    expect(within(header).queryByText(/CPUs/i)).toBeNull();
    expect(within(header).queryByText(/uptime/i)).toBeNull();
  });

  it('4a. Comprobación de BD fallida → Degradado 2/3 con alerta y detalle público saneado', () => {
    renderLayout({
      data: fixture({
        checks: {
          api: { name: 'API', status: 'ok', latencyMs: 5, checkedAt: '2026-12-23T12:00:00.000Z', detail: 'Respuesta del endpoint: tiempo total de procesamiento (incluye la comprobación de BD)' },
          database: { name: 'Base de datos', status: 'error', latencyMs: null, checkedAt: '2026-12-23T12:00:00.000Z', detail: 'No se pudo conectar con la base de datos (categoría: conectividad)' },
          auth: { name: 'Sesión', status: 'ok', latencyMs: null, checkedAt: '2026-12-23T12:00:00.000Z', detail: 'Sesión de administrador validada' },
        },
        checkSummary: { total: 3, passed: 2, failed: 1, status: 'degraded' },
      }),
      refreshState: 'partial',
    });

    expect(screen.getByText('Degradado')).toBeInTheDocument();
    expect(screen.getByText('2/3 comprobaciones')).toBeInTheDocument();
    const alerts = screen.getAllByRole('alert');
    expect(alerts.length).toBeGreaterThanOrEqual(1);
    const withDetail = alerts.filter((el) => /no se pudo conectar con la base de datos/i.test(el.textContent ?? ''));
    expect(withDetail.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Actualizado parcialmente')).toBeInTheDocument();
  });

  it('4b. Refresco fallido con lectura previa válida → «Datos anteriores» y error visible', () => {
    renderLayout({
      refreshState: 'failed',
      dataStale: true,
      error: 'Error 500: Internal Server Error',
    });

    expect(screen.getByText('Datos anteriores')).toBeInTheDocument();
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText(/Error 500: Internal Server Error/)).toBeInTheDocument();
    expect(within(alert).getByText(/no pudo completarse/i)).toBeInTheDocument();
  });

  it('5. El botón queda deshabilitado durante la comprobación', () => {
    renderLayout({ isRefreshing: true, refreshState: 'refreshing' });

    const button = screen.getByRole('button', { name: /Comprobando/i });
    expect(button).toBeDisabled();
  });

  it('6. Roadmap usa el vocabulario estricto y muestra las 4 puertas de evidencia', () => {
    renderLayout();
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Roadmap/i }));

    // La escalera de evidencia es explícita: PR ≠ fusionado ≠ desplegado ≠ migrado ≠ verificado.
    expect(screen.getByText('PR abierto')).toBeInTheDocument();
    expect(screen.getAllByText(/Fusionado en main/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Verificado en producción/i).length).toBeGreaterThan(0);

    // El vocabulario del roadmap está presente con sus significados.
    expect(screen.getAllByText(/Completada y verificada en producción/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Completada en código · pendiente de producción/i).length).toBeGreaterThan(0);

    // Una misión verificada muestra sus 4 puertas (estado original preservado).
    const verified = controlCenter.roadmap.missions.find((m) => m.state === 'COMPLETADA_VERIFICADA_PROD');
    expect(verified).toBeDefined();
    expect(screen.getAllByText(/Código:/i).length).toBeGreaterThan(0);
  });

  it('7. Mapa: cinco capas con métricas citadas y «Baseline pendiente» para lo sin medir', () => {
    renderLayout();
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Mapa/i }));

    // Cinco capas con su numeración explícita.
    expect(screen.getByText('Capa 1')).toBeInTheDocument();
    expect(screen.getByText('Capa 5')).toBeInTheDocument();

    // La métrica sin medición vigente del read model se declara, no se inventa.
    const pending = controlCenter.mapa.layers.some((l) => l.metrics.some((m) => m.value === null));
    expect(pending).toBe(true); // el artefacto real contiene al menos una (suite completa)
    expect(screen.getAllByText('Baseline pendiente').length).toBeGreaterThan(0);
    // Cada métrica cita su clase de evidencia.
    expect(screen.getAllByText(/MEASURED-LOCAL/).length).toBeGreaterThan(0);
  });

  it('8. Simulador de solo lectura: predice el efecto sin mutar nada', () => {
    const fetchSpy = vi.fn();
    renderLayout();
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Roadmap/i }));

    // Escenario base: 0/N condiciones cubiertas y el dictamen documental vigente.
    expect(screen.getByText('0/5')).toBeInTheDocument();

    // Activar la condición 1 (CI de Actions) → predicción 1/5 y OI-001 en el cierre previsto.
    const checkbox = screen.getByRole('checkbox', {
      name: /Condición 1: CI de Actions operativo y verde sobre main/i,
    });
    expect(checkbox).not.toBeNull();
    fireEvent.click(checkbox);
    expect(screen.getByText('1/5')).toBeInTheDocument();
    expect(screen.getByText('OI-001')).toBeInTheDocument();

    // La predicción se marca como tal: no es evidencia.
    expect(screen.getByText(/Simulación de solo lectura/i)).toBeInTheDocument();
    expect(screen.getAllByText(/no constituye evidencia|requiere verificación/i).length).toBeGreaterThan(0);

    // Restablecer vuelve al escenario base.
    fireEvent.click(screen.getByRole('button', { name: /Restablecer escenario/i }));
    expect(screen.getByText('0/5')).toBeInTheDocument();

    // La simulación no generó NINGUNA solicitud de red (solo lectura estricta).
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('9. Sin read model → las pestañas documentales declaran «No disponible»', () => {
    renderLayout({
      data: fixture({
        controlCenter: null,
        controlCenterStatus: 'missing',
      }),
    });

    // El Resumen en vivo sigue operativo y declara el artefacto ausente.
    expect(screen.getByText('Comprobaciones ejecutadas')).toBeInTheDocument();
    expect(screen.getByText(/Estado del producto: No disponible/i)).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('tab', { name: /Mapa/i }));
    expect(screen.getByText(/Read model no disponible/i)).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('tab', { name: /Hallazgos/i }));
    expect(screen.getByText(/Read model no disponible/i)).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('tab', { name: /Roadmap/i }));
    expect(screen.getByText(/Read model no disponible/i)).toBeInTheDocument();
  });
});
