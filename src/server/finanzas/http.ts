/**
 * PUERTA DE DATOS POR DOMINIO — Finanzas · http.ts
 * (ADNEGOCIO-ARCH-GW-F7-FINANCE-SERVICE-001)
 * ============================================================================
 * Adaptación de errores de la puerta a respuestas HTTP con contrato estable.
 * Sin lógica de negocio aquí (mismo patrón que las puertas Store Config,
 * Inventario y Recepciones).
 *
 * Compatibilidad F7: los cuerpos de error REPRODUCEN los contratos históricos
 * de cada ruta (verificados por las pruebas de paridad antes/después):
 *  - FinanzasError            → su `payload` exacto o { error: message }.
 *  - ZodError (ajustes POST)  → 400 { error: 'Cuerpo inválido', details: [...] }.
 *  - Cualquier otro error     → el adaptador de la ruta decide el fallback
 *    (cada ruta conserva su fallback histórico exacto).
 */
import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { FinanzasError } from './contracts';

/** Respuesta para errores TIPEADOS de la puerta (FinanzasError / ZodError).
 *  Los errores genéricos NO pasan por aquí: cada ruta mantiene su catch
 *  histórico para reproducir su fallback exacto. */
export function finanzasErrorResponse(e: unknown): NextResponse {
  if (e instanceof FinanzasError) {
    // Sin payload explícito: { error } + code SOLO cuando la respuesta
    // histórica lo incluía (p. ej. 422 ERR_INSUFFICIENT_CURRENCY). Un code
    // undefined se descarta en la serialización — paridad exacta.
    return NextResponse.json(
      e.payload ?? { error: e.message, ...(e.code ? { code: e.code } : {}) },
      { status: e.status },
    );
  }
  if (e instanceof ZodError) {
    return NextResponse.json(
      {
        error: 'Cuerpo inválido',
        details: e.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      },
      { status: 400 },
    );
  }
  // No debería ocurrir (las rutas solo delegan aquí los errores tipados);
  // fail-closed honesto en cualquier caso.
  const msg = (e as { message?: string } | null)?.message ?? 'Error interno';
  return NextResponse.json({ error: msg }, { status: 500 });
}
