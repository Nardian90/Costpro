import { supabase } from '@/lib/supabaseClient';
import { CashClosure } from '@/types';
import { getSalesSinceLastClosureParamsSchema } from '@/validation/schemas';

/**
 * F6d (ADNEGOCIO-GW-F6D-001) — servicio de SOLO LECTURA del dominio Caja.
 * Las escrituras (apertura, declaración, cierre, reapertura) viven TODAS en
 * la puerta /api/cash-closures/*: los dos métodos de escritura históricos
 * (INSERT y UPDATE directos sobre cash_closures) fueron retirados — el
 * INSERT legado de apertura se ejecuta server-side en la propia ruta open
 * y la declaración de fondos es la acción declare de la misma puerta.
 */
export const cashService = {
  async getSalesSinceLastClosure(storeId: string) {
    const params = getSalesSinceLastClosureParamsSchema.parse({ p_store_id: storeId });
    const { data, error } = await supabase.rpc('get_sales_since_last_closure', params);
    if (error) throw error;
    // FIX-LOG-001: Guard against empty/missing RPC result
    if (!data || data.length === 0) {
      return { total_sales: 0, total_cash: 0, total_transfer: 0, last_closure_at: '' };
    }
    return data[0] as {
      total_sales: number;
      total_cash: number;
      total_transfer: number;
      last_closure_at: string;
    };
  },

  async getClosures(storeId: string, _isAdmin: boolean = false) {
    // C2: Always scope by storeId — never return unscoped data
    if (!storeId) return [];

    const query = supabase
      .from('cash_closures')
      .select('*, profile:profiles(full_name)')
      .eq('store_id', storeId)
      .order('created_at', { ascending: false });

    const { data, error } = await query;
    if (error) throw error;
    return data as CashClosure[];
  }
};
