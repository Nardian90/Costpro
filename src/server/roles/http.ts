/**
 * PUERTA DE DATOS POR DOMINIO — Administración de Roles · http.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-008)
 * ============================================================================
 * Adaptador HTTP delgado: traduce los errores del dominio a respuestas con
 * códigos estables (mismo patrón que src/server/productos/http.ts y
 * src/server/solicitudes-materiales/http.ts).
 */
import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { RolesError } from './contracts';

export function rolesErrorResponse(e: unknown): NextResponse {
  if (e instanceof RolesError) {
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
  console.error('[roles-gateway] error no esperado:', e);
  return NextResponse.json(
    { error: 'Error interno del servidor', code: 'ERR_INTERNAL' },
    { status: 500 },
  );
}
