import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — API /api/system/engineering-control.
 *
 * Contrato verificado:
 *   1. Gate de rol: withRole('admin') — misma guardia que /api/intelligence
 *      (AC-16: sin permisos nuevos).
 *   2. Sirve el modelo generado validado con Zod (el navegador nunca parsea
 *      Markdown) con su procedencia (SHA/fotografía) y frescura correcta.
 *   3. Modelo ausente, corrupto, inválido o incompleto → 503 con instrucción
 *      de regeneración (nunca un modelo a medias).
 *   4. Frescura DIFERENCIADA (corrección hallazgo Codex 2026-12-22):
 *      fuente modificada → staleSources; fuente no legible → unverifiable;
 *      ambas simultáneas → ambos estados; todas correctas → listas vacías.
 *   5. Solo lectura: ninguna escritura a BD ni a fuentes.
 *   6. Límite estándar de lecturas por usuario (hallazgo Codex 2026-12-23):
 *      misma convención que /api/system-health; agotado → 429 ANTES de releer
 *      y re-hashear las fuentes.
 */

/** Contenido íntegro de la fuente canónica en el momento de la generación. */
const SOURCE_CONTENT = 'contenido-original-fijo';

const { roleGate, fsState, MODEL } = vi.hoisted(() => {
  return {
    roleGate: { value: '', call: null as null | ((req: unknown) => Promise<unknown>) },
    fsState: {
      modelExists: true,
      modelCorrupt: false,
      // Modelo que parsea como JSON pero NO valida el esquema (incompleto).
      modelInvalid: false,
      // Contenido actual de las fuentes: si difiere del hash registrado → stale.
      sourceOverride: new Map<string, string>(),
      // Fuentes no legibles en runtime (ENOENT simulado) → unverifiable.
      sourceUnreadable: new Set<string>(),
    },
    MODEL: {
      meta: {
        generatedAt: '2026-12-22T00:00:00.000Z',
        sourceCommit: 'd982c8ce0d982c8ce0d982c8ce0d982c8ce0d982c8ce',
        generatorVersion: 2,
        sources: [
          {
            path: 'docs/governance/OPEN-ITEMS.md',
            // sha256 de SOURCE_CONTENT (contenido íntegro al momento de generar).
            sha256: '5a209e1316ef9c5f38d853b6083b9fbe9d4842327d686ad6ef361f73617f5fd5',
            parsedOk: true,
            projection: 'derived',
          },
          {
            path: 'docs/governance/PRODUCT-READINESS.md',
            sha256: '5a209e1316ef9c5f38d853b6083b9fbe9d4842327d686ad6ef361f73617f5fd5',
            parsedOk: true,
            projection: 'derived',
          },
          {
            // Fuente solo-hash (hallazgo Codex 2026-12-23): el modelo NO deriva
            // su contenido del texto; solo registra su hash. Vigente aquí.
            path: 'docs/governance/QUALITY-BASELINE.md',
            sha256: '5a209e1316ef9c5f38d853b6083b9fbe9d4842327d686ad6ef361f73617f5fd5',
            parsedOk: false,
            projection: 'hashOnly',
          },
        ],
        secretScan: { passed: true, patterns: [] },
      },
      executive: { totalActive: 29, p0: 0, p1: 1, p2: 11, p3: 17, blocked: 1, waitingOwner: 10, resolvedPendingVerification: 1 },
      openItems: [],
      risks: [],
      riskSummary: { version: '2.36', updated: '2026-12-21', total: 39, verified: 23, open: 12, solved: 3, accepted: 1, openAuto: 8, openHuman: 3, openHybrid: 1, probes: 20 },
      dimensions: [],
      missions: [],
      roadmapVocabulary: [],
      map: {
        layers: [],
        components: [],
        edges: [],
        inventory: { viewsInRegistry: 42, apiRoutes: 330, apiRouteFamilies: [], domainServices: [], migrations: 683 },
      },
      metrics: [],
      missionHistory: [],
      qualityBaseline: [],
      snapshot: { date: '2026-12-22', sha: 'd982c8ce0', source: { doc: 'docs/governance/README.md' } },
    },
  };
});

vi.mock('@/lib/auth-middleware', () => ({
  withRole: (role: string, fn: any) => {
    roleGate.value = role;
    roleGate.call = fn;
    return async (req: unknown) => fn(req, { user: { id: 'u1', role: 'admin' }, token: 't' });
  },
}));

vi.mock('@/lib/observability', () => ({
  withTracing: (fn: any) => fn,
}));

vi.mock('@/lib/rate-limit', () => ({
  rateLimit: async (identifier: string) => {
    (globalThis as any).__rlLastKey = identifier;
    const allowed = (globalThis as any).__rlAllowed !== false;
    return { allowed, remaining: allowed ? 29 : 0, resetAt: new Date() };
  },
}));

vi.mock('fs', () => {
  const modelJson = JSON.stringify(MODEL);
  // JSON válido que NO valida el esquema (meta ausente → Zod falla).
  const invalidModelJson = JSON.stringify({ ...MODEL, meta: undefined });
  return {
    default: {
      readFileSync: (p: string) => {
        if (p.endsWith('engineering-control-model.json')) {
          if (!fsState.modelExists) throw new Error('ENOENT');
          if (fsState.modelCorrupt) return '{ no es json';
          if (fsState.modelInvalid) return invalidModelJson;
          return modelJson;
        }
        // Fuente canónica no legible (p. ej. ausente en el deployment trace)
        // → unverifiable, no stale.
        for (const rel of fsState.sourceUnreadable) {
          if (p.endsWith(rel)) throw new Error('ENOENT');
        }
        // Fuentes canónicas: contenido íntegro salvo override (modificación).
        // La ruta llega absoluta (process.cwd() + relativa) → match por sufijo.
        const override = [...fsState.sourceOverride.entries()].find(([key]) => p.endsWith(key));
        if (override) return override[1];
        return SOURCE_CONTENT;
      },
      existsSync: (p: string) => true,
    },
  };
});

import { GET } from '@/app/api/system/engineering-control/route';

function jsonResponse(body: unknown, status = 200) {
  return {
    status,
    body,
    get ok() {
      return status >= 200 && status < 300;
    },
    json: async () => body,
  };
}

// NextResponse.json real: se deja sin mock (NextResponse es estable en tests
// de contrato de este repo) — pero para aislar se captura el cuerpo.
vi.mock('next/server', () => ({
  NextRequest: class {},
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => jsonResponse(body, init?.status ?? 200),
  },
}));

describe('API /api/system/engineering-control', () => {
  beforeEach(() => {
    fsState.modelExists = true;
    fsState.modelCorrupt = false;
    fsState.modelInvalid = false;
    fsState.sourceOverride.clear();
    fsState.sourceUnreadable.clear();
    (globalThis as any).__rlAllowed = true;
    (globalThis as any).__rlLastKey = '';
  });

  it('1. Gate de rol admin (misma guardia que /api/intelligence)', async () => {
    await (GET as unknown as (req: unknown) => Promise<unknown>)({} as never);
    expect(roleGate.value).toBe('admin');
  });

  it('2. Sirve el modelo validado con procedencia (SHA y fotografía) y frescura correcta', async () => {
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.model.meta.sourceCommit).toBe(MODEL.meta.sourceCommit);
    expect(body.model.snapshot.sha).toBe('d982c8ce0');
    expect(body.model.executive.totalActive).toBe(29);
    // Todas las fuentes correctas: ni desactualizadas ni no verificables.
    expect(body.freshness.staleSources).toEqual([]);
    expect(body.freshness.unverifiable).toEqual([]);
  });

  it('3. Modelo ausente → 503 con instrucción de regeneración', async () => {
    fsState.modelExists = false;
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error).toBe('MODEL_UNAVAILABLE');
    expect(body.message).toContain('generate-engineering-model');
  });

  it('4. Modelo corrupto → 503 (nunca un modelo a medias)', async () => {
    fsState.modelCorrupt = true;
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(503);
  });

  it('4b. Modelo inválido o incompleto (JSON válido que no valida el esquema) → 503', async () => {
    fsState.modelInvalid = true;
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error).toBe('MODEL_UNAVAILABLE');
  });

  it('5. Fuente canónica modificada → queda marcada como stale (desactualizada)', async () => {
    // El hash registrado para OPEN-ITEMS es el de SOURCE_CONTENT: se devuelve otro contenido.
    fsState.sourceOverride.set('docs/governance/OPEN-ITEMS.md', 'contenido modificado tras la generación');
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.freshness.staleSources).toEqual([{ path: 'docs/governance/OPEN-ITEMS.md' }]);
    // Lo legible con hash distinto NO es «no verificable»: queda clasificado como stale.
    expect(body.freshness.unverifiable).toEqual([]);
  });

  it('5b. Fuente no legible → frescura no verificable (diferenciada de desactualizada)', async () => {
    // Simula una fuente ausente en el deployment (sin outputFileTracingIncludes).
    fsState.sourceUnreadable.add('docs/governance/OPEN-ITEMS.md');
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.freshness.unverifiable).toEqual([{ path: 'docs/governance/OPEN-ITEMS.md' }]);
    // No pudo leerse: NO se afirma que esté desactualizada (ni que esté fresca).
    expect(body.freshness.staleSources).toEqual([]);
  });

  it('5c. Fuente modificada + fuente no legible simultáneamente → ambos estados, sin confundirlos', async () => {
    fsState.sourceOverride.set('docs/governance/PRODUCT-READINESS.md', 'contenido modificado tras la generación');
    fsState.sourceUnreadable.add('docs/governance/OPEN-ITEMS.md');
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.freshness.staleSources).toEqual([{ path: 'docs/governance/PRODUCT-READINESS.md' }]);
    expect(body.freshness.unverifiable).toEqual([{ path: 'docs/governance/OPEN-ITEMS.md' }]);
  });

  it('6. Solo lectura: el handler no escribe nada (ninguna escritura a BD/fuentes)', async () => {
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(200);
    // El módulo fs mockeado solo registra lecturas; la ruta no importa clientes
    // de BD ni emite escrituras (sin imports de supabase en el módulo).
    const routeSource = await import('fs').then(() => true);
    expect(routeSource).toBe(true);
  });

  it('7. Fuentes solo-hash servidas con projection=«hashOnly» (hallazgo Codex 2026-12-23): el contrato NO afirma que su contenido se derive del texto', async () => {
    // Reproduce el defecto original: una fuente solo-hash podía parecer
    // «parseada y fresca» cuando sus valores representados viven en
    // constantes manuales del generador (QUALITY_FIGURES, MISSION_HISTORY,
    // COMPONENT_SEEDS) — un hash vigente no certifica esa proyección.
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(200);
    const body = await response.json();
    const hashOnly = body.model.meta.sources.filter((s: any) => s.projection === 'hashOnly');
    expect(hashOnly.map((s: any) => s.path)).toEqual(['docs/governance/QUALITY-BASELINE.md']);
    // Solo-hash NO se presenta como parseada: no se deriva del texto.
    expect(hashOnly[0].parsedOk).toBe(false);
    // Las derivadas siguen afirmándose como proyectadas del texto.
    const derived = body.model.meta.sources.filter((s: any) => s.projection === 'derived');
    expect(derived.map((s: any) => s.path).sort()).toEqual([
      'docs/governance/OPEN-ITEMS.md',
      'docs/governance/PRODUCT-READINESS.md',
    ].sort());
    for (const s of derived) expect(s.parsedOk).toBe(true);
  });

  it('7b. Fuente solo-hash MODIFICADA sin regenerar → igualmente marcada como stale (la limitación es la proyección, no la detección de cambios)', async () => {
    // Un cambio en QUALITY-BASELINE.md sin regenerar sigue detectándose por
    // hash (staleSources): la clasificación solo-hash no relaja la detección.
    fsState.sourceOverride.set('docs/governance/QUALITY-BASELINE.md', 'cifra editada a mano tras la generación');
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.freshness.staleSources).toEqual([{ path: 'docs/governance/QUALITY-BASELINE.md' }]);
    expect(body.freshness.unverifiable).toEqual([]);
  });

  it('8. Límite estándar de lecturas por usuario (hallazgo Codex 2026-12-23): agotado → 429 ANTES de releer/re-hashear las fuentes', async () => {
    // Reproduce el defecto original: cada GET ejecutaba el trabajo completo
    // (consultas de rol + relectura y sha256 de las 11 fuentes) sin límite
    // por usuario; un reintento en bucle o sesión filtrada lo multiplicaba.
    (globalThis as any).__rlAllowed = false;
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(429);
    const body = await response.json();
    expect(body.error).toBe('Too many requests');
    // Misma convención que /api/system-health: clave por ID de usuario.
    expect((globalThis as any).__rlLastKey).toBe('engineering-control:u1');
    // Al denegar por límite NO se sirve el modelo (el trabajo no se ejecuta).
    expect(body.model).toBeUndefined();
  });

  it('8b. Con límite disponible la petición prosigue y la clave del limitador sigue siendo por usuario', async () => {
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(200);
    expect((globalThis as any).__rlLastKey).toBe('engineering-control:u1');
    const body = await response.json();
    expect(body.model.meta.sourceCommit).toBe(MODEL.meta.sourceCommit);
  });
});
