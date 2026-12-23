import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Corrección hallazgo Codex
 * (2026-12-22): trazado de documentos canónicos para producción.
 *
 * CONTRATO: el endpoint /api/system/engineering-control relee en runtime CADA
 * fuente declarada en SOURCE_PATHS (fs.readFileSync + sha256 para frescura) y
 * el artefacto src/generated/engineering-control-model.json. Como los paths
 * son computados (process.cwd()), el tracer de Next.js NO puede resolverlos:
 * DEBEN estar listados uno a uno en `outputFileTracingIncludes` de
 * next.config.ts o en producción toda fuente quedará «unverifiable».
 *
 * Este test es el guardián de sincronización: si SOURCE_PATHS cambia sin
 * actualizar el trazado (o viceversa), falla aquí en lugar de fallar en el
 * despliegue.
 */

import { SOURCE_PATHS } from '@/lib/engineering-control/build-model';

const ROUTE_KEY = '/api/system/engineering-control';

function readNextConfig(): string {
  return fs.readFileSync(path.join(process.cwd(), 'next.config.ts'), 'utf8');
}

/** MODEL_PATH del route.ts se extrae por texto (evita importar la ruta y su cadena de middlewares). */
function extractModelPath(): string {
  const routeText = fs.readFileSync(
    path.join(process.cwd(), 'src/app/api/system/engineering-control/route.ts'),
    'utf8'
  );
  const match = routeText.match(/const MODEL_PATH = '([^']+)'/);
  expect(match).not.toBeNull();
  return match![1];
}

/** Extrae el array de includes de una ruta concreta del outputFileTracingIncludes. */
function extractIncludes(configText: string, routeKey: string): string[] {
  const entryStart = configText.indexOf(`'${routeKey}':`);
  expect(entryStart).toBeGreaterThan(-1);
  const arrayStart = configText.indexOf('[', entryStart);
  const arrayEnd = configText.indexOf(']', arrayStart);
  expect(arrayEnd).toBeGreaterThan(arrayStart);
  const arrayText = configText.slice(arrayStart, arrayEnd + 1);
  const matches = arrayText.match(/'([^']+)'/g) ?? [];
  return matches.map((m) => m.replace(/'/g, ''));
}

describe('Trazado de fuentes canónicas para /api/system/engineering-control', () => {
  const configText = readNextConfig();
  const includes = extractIncludes(configText, ROUTE_KEY);
  const modelPath = extractModelPath();

  it('1. Toda fuente de SOURCE_PATHS está en el trazado de la ruta (frescura verificable en producción)', () => {
    for (const relPath of Object.values(SOURCE_PATHS)) {
      expect(includes).toContain(`./${relPath}`);
    }
  });

  it('2. El modelo generado (leído en runtime por la ruta) está trazado', () => {
    expect(includes).toContain(`./${modelPath}`);
  });

  it('3. La lista es EXACTA: ni entradas de más ni directorios completos innecesarios', () => {
    const expected = new Set<string>([
      `./${modelPath}`,
      ...Object.values(SOURCE_PATHS).map((p) => `./${p}`),
    ]);
    expect(new Set(includes)).toEqual(expected);
    // Trazado PRECISO: sin globs de directorio completo para esta ruta.
    expect(includes.some((entry) => entry.includes('**'))).toBe(false);
  });

  it('4. El trazado preexistente de otras rutas sigue intacto (regresión)', () => {
    // Entradas preexistentes del config antes de esta misión (CP-INFRA-002b).
    for (const route of ['/api/help-docs', '/api/system-health', '/api/system-health/knowledge', '/api/intelligence', '/api/bot/chat', '/api/legal/retention']) {
      expect(configText).toContain(`'${route}':`);
    }
    // El config sigue siendo parseable como módulo (sin ruptura sintáctica).
    expect(configText).toMatch(/export\s+default/);
  });
});
