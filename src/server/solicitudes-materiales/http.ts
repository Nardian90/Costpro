/**
 * PUERTA DE DATOS POR DOMINIO — Solicitudes de Materiales · http.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-006)
 * ============================================================================
 * Adaptador HTTP delgado: traduce los errores del dominio a respuestas con
 * códigos estables (mismo patrón que src/server/inventario/http.ts y
 * src/server/productos/http.ts).
 */
import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { MaterialRequestsError } from './contracts';

export function materialRequestsErrorResponse(e: unknown): NextResponse {
  if (e instanceof MaterialRequestsError) {
    return NextResponse.json(
      { error: e.message, code: e.code, ...(e.detail ?? {}) },
      { status: e.status },
    );
  }
  if (e instanceof ZodError) {
    return NextResponse.json(
      {
        error: 'Parámetros inválidos',
        code: 'ERR_VALIDATION',
        details: e.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`),
      },
      { status: 400 },
    );
  }
  console.error('[solicitudes-materiales-gateway] error no esperado:', e);
  return NextResponse.json(
    { error: 'Error interno del servidor', code: 'ERR_INTERNAL' },
    { status: 500 },
  );
}
