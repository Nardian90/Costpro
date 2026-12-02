/**
 * PUERTA DE DATOS POR DOMINIO — Recepciones · http.ts
 * (ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001)
 * ============================================================================
 * Adaptadores HTTP delgados: cada ruta API invoca UNA operación de la puerta
 * (service.ts) y traduce sus errores a respuestas con códigos estables.
 * Sin lógica de negocio aquí (misión §3.1: «adaptadores de 5–15 líneas»).
 */
import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { RecepcionesError } from './contracts';

/**
 * Traduce cualquier error lanzado por la puerta a una respuesta HTTP con
 * contrato estable: { error: mensaje, code: ERR_*, ...detalle }.
 * La UI (apiFetch) presenta `error` y opcionalmente `details` — nunca texto
 * crudo del motor SQL salvo cuando el propio contrato de negocio lo exige
 * (p. ej. el guard de pagos vivos, que la UI parsea).
 */
export function recepcionesErrorResponse(e: unknown): NextResponse {
  if (e instanceof RecepcionesError) {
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
  console.error('[recepciones-gateway] error no esperado:', e);
  return NextResponse.json(
    { error: 'Error interno del servidor', code: 'ERR_INTERNAL' },
    { status: 500 },
  );
}
