/**
 * PUERTA DE DATOS POR DOMINIO — Store Config · http.ts
 * (ADNEGOCIO-GW-F6A-001)
 * ============================================================================
 * Adaptadores HTTP delgados: cada ruta API invoca UNA operación de la puerta
 * (service.ts) y traduce sus errores a respuestas con códigos estables.
 * Sin lógica de negocio aquí (mismo patrón que las puertas Inventario y
 * Recepciones).
 */
import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { StoreConfigError } from './contracts';

/**
 * Traduce cualquier error lanzado por la puerta a una respuesta HTTP con
 * contrato estable: { error: mensaje, code: ERR_*, ...detalle }.
 */
export function storeConfigErrorResponse(e: unknown): NextResponse {
  if (e instanceof StoreConfigError) {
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
  console.error('[store-config-gateway] error no esperado:', e);
  return NextResponse.json(
    { error: 'Error interno del servidor', code: 'ERR_INTERNAL' },
    { status: 500 },
  );
}
