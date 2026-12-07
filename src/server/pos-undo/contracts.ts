/**
 * PUERTA DE DATOS POR OPERACIÓN — POS Undo de venta · contracts.ts
 * (ADNEGOCIO-SEC-B8-VOID-POLICY-C, B-8 MODELO C Nivel 1)
 * ============================================================================
 * Contrato ESTRICTO de la única entrada legítima al flujo POS Undo.
 *
 * El navegador NO puede enviar — y este contrato NO acepta — ningún campo
 * de identidad, membresía, tenant ni fecha de creación: el actor SIEMPRE
 * es la sesión autenticada (withAuth), la tienda/propietario/edad se
 * resuelven del registro en la base de datos y la ventana se evalúa con
 * el reloj del servidor (now() de PostgreSQL dentro de
 * can_pos_undo_transaction). Un user_id/seller_id/store_id/created_at
 * forjado en el body es simplemente descartado (.strict()).
 */
import { z } from 'zod';
import { uuidRegex } from '@/validation/schemas';

export const posUndoSaleSchema = z
  .object({
    /** UUID de la venta a deshacer (resuelta y re-validada server-side). */
    transactionId: z.string().regex(uuidRegex, 'ID de venta inválido'),
    /** Motivo de la anulación (mismo contrato mínimo de /api/reverse). */
    reason: z.string().min(3).max(500),
  })
  .strict();

export type PosUndoSaleInput = z.infer<typeof posUndoSaleSchema>;
