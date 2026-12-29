/**
 * Puerta de dominio — Fichas de costo de producto (F8 lote 3).
 * Traducción de errores del dominio → respuesta HTTP (cuerpos históricos).
 */
import { NextResponse } from 'next/server';
import { createApiError } from '@/lib/api-errors';
import { ProductCostSheetsError } from './contracts';

export function productCostSheetsErrorResponse(e: unknown): NextResponse {
  if (e instanceof ProductCostSheetsError) return NextResponse.json(e.body, { status: e.status });
  // Fallback histórico EXACTO de las rutas de la familia:
  //   { ...createApiError('UNKNOWN_ERROR'), error: <message> } con 500.
  const message = e instanceof Error ? e.message : createApiError('UNKNOWN_ERROR').error;
  return NextResponse.json({ ...createApiError('UNKNOWN_ERROR'), error: message }, { status: 500 });
}
