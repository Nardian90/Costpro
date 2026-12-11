import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
import { canViewStore } from '@/lib/roles';
import { uuidRegex } from '@/validation/schemas';
import { logger } from '@/lib/logger';

/**
 * GET /api/received-services/analysis?product_id=...&store_id=...
 * Devuelve el análisis de costos por producto (costo base + servicios asociados).
 *
 * ARCH-SEC-F1 (H-01): el store_id del cliente NO es autorización. La ruta
 * exige sesión (withAuth), product_id y store_id con formato UUID válido,
 * membresía ACTIVA del usuario en la tienda (canViewStore — patrón certificado
 * FIX F3-P0-02 del mismo dominio) y que el producto solicitado pertenezca
 * REALMENTE a la tienda autorizada (la respuesta para un producto ajeno o
 * inexistente es idéntica — sin oracle de existencia). El fallback anterior
 * `|| session.user.id` (un id de USUARIO usado como store_id) fue eliminado.
 * La RPC get_product_cost_analysis es exclusiva de service_role (verificada
 * en producción); la autorización completa vive en ESTA ruta.
 */

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const { searchParams } = new URL(req.url);
    const productId = searchParams.get('product_id');
    const storeId = searchParams.get('store_id');

    // ARCH-SEC-F1: presencia y formato de AMBOS parámetros.
    if (!productId || !uuidRegex.test(productId)) {
      return NextResponse.json({ error: 'product_id required' }, { status: 400 });
    }
    if (!storeId || !uuidRegex.test(storeId)) {
      return NextResponse.json({ error: 'store_id es requerido' }, { status: 400 });
    }

    // ARCH-SEC-F1: autorización de membresía activa (BOLA cross-store, H-01).
    if (!canViewStore(session.user, storeId)) {
      return NextResponse.json({ error: 'No tienes acceso a esta tienda' }, { status: 403 });
    }

    // ARCH-SEC-F1: factory canónica del cliente administrativo (sin
    // createClient inline). La RPC sigue siendo exclusiva de service_role.
    const admin = getSupabaseAdminSafe();
    if (!admin) return NextResponse.json({ error: 'CONFIG_ERROR' }, { status: 500 });

    // ARCH-SEC-F1: el producto debe pertenecer a la tienda autorizada. La
    // respuesta es idéntica si el producto no existe o es de otra tienda
    // (sin revelar existencia de productos ajenos ni exponer sus datos).
    const { data: product, error: prodErr } = await admin
      .from('products')
      .select('id')
      .eq('id', productId)
      .eq('store_id', storeId)
      .maybeSingle();

    if (prodErr) {
      logger.error('INVENTORY', 'ANALYSIS_PRODUCT_LOOKUP_ERROR', {
        productId, storeId, code: prodErr.code, message: prodErr.message,
      });
      return NextResponse.json({ error: 'Error interno al consultar el producto' }, { status: 500 });
    }
    if (!product) {
      return NextResponse.json({ data: [] });
    }

    const { data, error } = await admin.rpc('get_product_cost_analysis', {
      p_product_id: productId,
      p_store_id: storeId,
    });

    if (error) {
      // ARCH-SEC-F1: sin fuga de mensajes del cliente administrativo.
      logger.error('DATABASE', 'ANALYSIS_RPC_ERROR', {
        productId, storeId, code: error.code, message: error.message,
      });
      return NextResponse.json({ error: 'Error interno al calcular el análisis' }, { status: 500 });
    }

    // Agrupar por receipt_item para mostrar desglose
    const analysis: Record<string, any> = {};
    for (const row of data || []) {
      const key = row.receipt_item_id || `${row.receipt_id}-${row.quantity}`;
      if (!analysis[key]) {
        analysis[key] = {
          receipt_id: row.receipt_id,
          receipt_date: row.receipt_date,
          quantity: row.quantity,
          unit_cost: row.unit_cost,
          base_cost: row.unit_cost * row.quantity,
          services: [],
          total_services: 0,
          total_cost: row.unit_cost * row.quantity,
          unit_cost_final: row.unit_cost,
        };
      }
      if (row.service_type && row.service_amount > 0) {
        analysis[key].services.push({
          type: row.service_type,
          amount: row.service_amount,
        });
        analysis[key].total_services += row.service_amount;
        analysis[key].total_cost = analysis[key].base_cost + analysis[key].total_services;
        analysis[key].unit_cost_final = analysis[key].quantity > 0 ? analysis[key].total_cost / analysis[key].quantity : 0;
      }
    }

    return NextResponse.json({ data: Object.values(analysis) });
  } catch (e: any) {
    // ARCH-SEC-F1: sin fuga de mensajes de error internos.
    logger.error('SYSTEM', 'ANALYSIS_HANDLER_ERROR', { message: e?.message });
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}

export const GET = withAuth(getHandler);
