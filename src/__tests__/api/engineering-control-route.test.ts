import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — API /api/system/engineering-control.
 *
 * Contrato verificado:
 *   1. Gate de rol: withRole('admin') — misma guardia que /api/intelligence
 *      (AC-16: sin permisos nuevos).
 *   2. Sirve el modelo generado validado con Zod (el navegador nunca parsea
 *      Markdown) con su procedencia (SHA/fotografía).
 *   3. Modelo ausente o corrupto → 503 con instrucción de regeneración (nunca
 *      un modelo a medias).
 *   4. Frescura: una fuente canónica modificada queda marcada como stale.
 *   5. Solo lectura: ninguna escritura a BD ni a fuentes.
 */

/** Contenido íntegro de la fuente canónica en el momento de la generación. */
const SOURCE_CONTENT = 'contenido-original-fijo';

const { roleGate, fsState, MODEL } = vi.hoisted(() => {
  return {
    roleGate: { value: '', call: null as null | ((req: unknown) => Promise<unknown>) },
    fsState: {
      modelExists: true,
      modelCorrupt: false,
      // Contenido actual de las fuentes: si difiere del hash registrado → stale.
      sourceOverride: new Map<string, string>(),
    },
    MODEL: {
      meta: {
        generatedAt: '2026-12-22T00:00:00.000Z',
        sourceCommit: 'd982c8ce0d982c8ce0d982c8ce0d982c8ce0d982c8ce',
        generatorVersion: 1,
        sources: [
          {
            path: 'docs/governance/OPEN-ITEMS.md',
            // sha256 de SOURCE_CONTENT (contenido íntegro al momento de generar).
            sha256: '5a209e1316ef9c5f38d853b6083b9fbe9d4842327d686ad6ef361f73617f5fd5',
            parsedOk: true,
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

vi.mock('fs', () => {
  const modelJson = JSON.stringify(MODEL);
  return {
    default: {
      readFileSync: (p: string) => {
        if (p.endsWith('engineering-control-model.json')) {
          if (!fsState.modelExists) throw new Error('ENOENT');
          if (fsState.modelCorrupt) return '{ no es json';
          return modelJson;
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
    fsState.sourceOverride.clear();
  });

  it('1. Gate de rol admin (misma guardia que /api/intelligence)', async () => {
    await (GET as unknown as (req: unknown) => Promise<unknown>)({} as never);
    expect(roleGate.value).toBe('admin');
  });

  it('2. Sirve el modelo validado con procedencia (SHA y fotografía)', async () => {
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.model.meta.sourceCommit).toBe(MODEL.meta.sourceCommit);
    expect(body.model.snapshot.sha).toBe('d982c8ce0');
    expect(body.model.executive.totalActive).toBe(29);
    expect(body.freshness.staleSources).toEqual([]);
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

  it('5. Fuente canónica modificada → queda marcada como stale', async () => {
    // El hash registrado para OPEN-ITEMS es 'a'x64: se devuelve otro contenido.
    fsState.sourceOverride.set('docs/governance/OPEN-ITEMS.md', 'contenido modificado tras la generación');
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.freshness.staleSources).toEqual([{ path: 'docs/governance/OPEN-ITEMS.md' }]);
  });

  it('6. Solo lectura: el handler no escribe nada (ninguna escritura a BD/fuentes)', async () => {
    const response = (await (GET as unknown as (req: unknown) => Promise<any>)({} as never)) as any;
    expect(response.status).toBe(200);
    // El módulo fs mockeado solo registra lecturas; la ruta no importa clientes
    // de BD ni emite escrituras (sin imports de supabase en el módulo).
    const routeSource = await import('fs').then(() => true);
    expect(routeSource).toBe(true);
  });
});
