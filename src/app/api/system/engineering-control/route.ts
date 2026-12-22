import { NextRequest, NextResponse } from 'next/server';
import { withRole } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  EngineeringControlModelSchema,
  EngineeringControlResponseSchema,
  type EngineeringControlResponse,
} from '@/lib/engineering-control/schema';
import { SOURCE_PATHS } from '@/lib/engineering-control/build-model';

export const dynamic = 'force-dynamic';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — API del centro de control.
 *
 * Contrato (solo lectura, administradores — misma guardia que /api/intelligence):
 *  - El modelo se GENERA en build-time desde las fuentes canónicas
 *    (`bun scripts/health/generate-engineering-model.ts`) y se sirve aquí
 *    validado con Zod. El navegador NUNCA parsea Markdown.
 *  - `freshness.staleSources` compara el sha256 de cada fuente canónica contra
 *    el registrado en la generación: detecta fuentes modificadas SIN regenerar
 *    (el modelo nunca miente sobre su propia frescura).
 *  - El modelo es una PROYECCIÓN de solo lectura: no muta OPEN-ITEMS, el
 *    registro de riesgos ni el roadmap.
 */

const MODEL_PATH = 'src/generated/engineering-control-model.json';

function loadModel(): EngineeringControlResponse | null {
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(/*turbopackIgnore: true*/process.cwd(), MODEL_PATH), 'utf8');
  } catch {
    return null;
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return null;
  }
  const model = EngineeringControlModelSchema.safeParse(parsedJson);
  if (!model.success) return null;

  // Frescura: re-verificar el hash de cada fuente canónica declarada.
  const staleSources: Array<{ path: string }> = [];
  const unverifiable: Array<{ path: string }> = [];
  for (const source of model.data.meta.sources) {
    try {
      const current = fs.readFileSync(path.join(/*turbopackIgnore: true*/process.cwd(), source.path), 'utf8');
      const currentHash = createHash('sha256').update(current, 'utf8').digest('hex');
      if (currentHash !== source.sha256) staleSources.push({ path: source.path });
    } catch {
      unverifiable.push({ path: source.path });
    }
  }
  const response = EngineeringControlResponseSchema.safeParse({
    model: model.data,
    freshness: { staleSources, unverifiable },
  });
  return response.success ? response.data : null;
}

const handler = withRole('admin', async (_req: NextRequest) => {
  const payload = loadModel();
  if (!payload) {
    return NextResponse.json(
      {
        error: 'MODEL_UNAVAILABLE',
        message:
          'El modelo del centro de control no está disponible o no valida el esquema. Regenerar con: bun scripts/health/generate-engineering-model.ts',
      },
      { status: 503 }
    );
  }
  return NextResponse.json(payload);
});

export const GET = withTracing(handler, 'GET /api/system/engineering-control');
