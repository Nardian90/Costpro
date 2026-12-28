/**
 * PUERTA DE DATOS POR DOMINIO — Comisiones · http.ts
 * (ADNEGOCIO-ARCH-GW-F8, lote 1)
 * ============================================================================
 * Traductor de errores de la puerta a respuestas HTTP. Cada ComisionesError
 * lleva el cuerpo EXACTO histórico de la ruta (paridad de contrato); la ruta
 * conserva además su fallback histórico para errores no tipados.
 */
import { NextResponse } from 'next/server';
import { ComisionesError } from './contracts';

export function comisionesErrorResponse(e: unknown): NextResponse {
  if (e instanceof ComisionesError) {
    return NextResponse.json(e.body, { status: e.status });
  }
  return NextResponse.json({ error: e instanceof Error ? e.message : 'Internal error' }, { status: 500 });
}
