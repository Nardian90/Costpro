'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { logger } from '@/lib/logger';
import { useAuthStore } from '@/store';
import { isAdminLevel } from '@/lib/roles';
// ADNEGOCIO-DATA-PERF-002: aplazamiento del fan-out hasta el arranque establecido.
import { useBootSettled } from '@/lib/boot-ready';

/**
 * F6-T02: Hook para sistema de notificaciones scoped por tienda.
 *
 * Tipos de eventos:
 * - stock_low: producto bajo mínimo
 * - fc_pending: FCs marcadas como pendientes de regeneración
 * - store_inactive: tienda sin actividad 30+ días
 * - receipt_pending: recepción pendiente de confirmar
 *
 * Cada notificación se guarda en la tabla `notifications` (si existe) o
 * se genera dinámicamente desde queries en tiempo real (fallback).
 *
 * Preferencias: cada usuario puede configurar qué eventos recibir.
 * Se guardan en `user_preferences` table (o localStorage como fallback).
 */

export type StoreNotification = {
  id: string;
  store_id: string;
  store_name: string;
  type: 'stock_low' | 'fc_pending' | 'store_inactive' | 'receipt_pending';
  title: string;
  description: string;
  severity: 'info' | 'warning' | 'error';
  created_at: string;
  read: boolean;
};

const NOTIFICATION_TYPES: StoreNotification['type'][] = [
  'stock_low', 'fc_pending', 'store_inactive', 'receipt_pending',
];

export function useStoreNotifications() {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  // ADNEGOCIO-DATA-PERF-002: el fan-out (1 tiendas + 2 consultas × tienda,
  // hasta 41 solicitudes con 20 tiendas) arranca cuando el dashboard presenta
  // sus datos (señal boot-ready), no en el montaje del shell, y el propio
  // queryFn lo ESCALONA en lotes (ver abajo) para no estrangular el ancho de
  // banda con una ráfaga. El usuario que abre la campana antes (NotificationCenter
  // llama markBootIdleNow) fuerza la señal. Misma queryFn, misma clave
  // ['store-notifications', user?.id], mismas reglas de invalidación — solo
  // cambian el MOMENTO y el RITMO, no el resultado.
  const bootSettled = useBootSettled();

  const { data: notifications = [], isLoading } = useQuery<StoreNotification[]>({
    queryKey: ['store-notifications', user?.id],
    enabled: !!user?.id && bootSettled,
    staleTime: 30_000,
    queryFn: async () => {
      if (!supabase || !user) return [];

      const isAdmin = isAdminLevel(user.role);
      const isEncargado = user.role === 'encargado' || user.role === 'manager';

      // 1. Traer tiendas accesibles
      const { data: stores } = await supabase
        .from('stores')
        .select('id, name, is_active')
        .eq('is_active', true);

      if (!stores || stores.length === 0) return [];

      // A3-FIX: leer notificaciones ya marcadas como leídas de localStorage
      let readIds: string[] = [];
      try {
        readIds = JSON.parse(localStorage.getItem('costpro:read-notifications') || '[]');
      } catch { /* ignore */ }

      const notifications: StoreNotification[] = [];

      // 2. Por cada tienda, generar notificaciones dinámicas.
      // ADNEGOCIO-DATA-PERF-002 (escalonado): el Promise.all original lanzaba
      // hasta 40 solicitudes SIMULTÁNEAS — la ráfaga repartía el ancho de
      // banda HTTP/2 y estiraba la descarga del chunk de la vista navegada
      // (nav frío POS/Inventario +19-31% medido en Slow 4G). Mismo conjunto de
      // consultas y mismo resultado, procesado en lotes de 3 tiendas con una
      // cesión de 40 ms entre lotes: máximo ~3 solicitudes en vuelo.
      const storesToProcess = stores.slice(0, 20);
      const NOTIF_BATCH = 3;
      const processStore = async (store: { id: string; name: string; is_active: boolean }) => {
        // Stock bajo
        // FIX-400: PostgREST NO soporta comparar dos columnas con operadores de orden
        // (lte, gte, etc.) — solo eq/neq.
        //
        // Estrategia con fallback:
        //  1. Intentar la RPC get_low_stock_count (server-side, óptima).
        //     Requiere que la migration 20260630120000 esté aplicada en Supabase.
        //  2. Si la RPC no existe (todavía), hacer fetch + filter en cliente.
        try {
          let lowStockCount = 0;
          const { data: rpcResult, error: rpcError } = await supabase
            .rpc('get_low_stock_count', { p_store_id: store.id });

          if (!rpcError && typeof rpcResult === 'number') {
            // RPC disponible → usar resultado server-side
            lowStockCount = rpcResult;
          } else {
            // Fallback: fetch + filter en cliente (sin RPC)
            const { data: lowStockProducts } = await supabase
              .from('products')
              .select('stock_current, min_stock')
              .eq('store_id', store.id)
              .eq('is_active', true)
              .gt('stock_current', 0)
              .gt('min_stock', 0)
              .limit(200);

            lowStockCount = (lowStockProducts ?? []).filter(
              p => (p.stock_current ?? 0) <= (p.min_stock ?? 0)
            ).length;
          }

          if (lowStockCount > 0) {
            const notifId = `stock_low_${store.id}`;
            notifications.push({
              id: notifId,
              store_id: store.id,
              store_name: store.name,
              type: 'stock_low',
              title: `${lowStockCount} producto(s) con stock bajo`,
              description: `En ${store.name}, hay productos que necesitan reposición.`,
              severity: 'warning',
              created_at: new Date().toISOString(),
              read: readIds.includes(notifId), // A3-FIX: usar readIds del localStorage
            });
          }
        } catch { /* ignore */ }

        // FCs pendientes
        try {
          const { count: fcsPending } = await supabase
            .from('product_cost_sheets')
            .select('*', { count: 'exact', head: true })
            .eq('store_id', store.id)
            .eq('sync_status', 'pending')
            .is('deleted_at', null);

          if ((fcsPending ?? 0) > 0) {
            const notifId = `fc_pending_${store.id}`;
            notifications.push({
              id: notifId,
              store_id: store.id,
              store_name: store.name,
              type: 'fc_pending',
              title: `${fcsPending} FC(s) pendiente(s) de regeneración`,
              description: `En ${store.name}, las fichas de costo necesitan regenerarse.`,
              severity: 'info',
              created_at: new Date().toISOString(),
              read: readIds.includes(notifId), // A3-FIX: usar readIds del localStorage
            });
          }
        } catch { /* ignore */ }
      };

      for (let i = 0; i < storesToProcess.length; i += NOTIF_BATCH) {
        await Promise.all(storesToProcess.slice(i, i + NOTIF_BATCH).map(processStore));
        if (i + NOTIF_BATCH < storesToProcess.length) {
          // Cesión breve entre lotes: red/hilo libres para el tráfico en curso.
          await new Promise((r) => setTimeout(r, 40));
        }
      }

      // Ordenar por severidad (error > warning > info)
      const severityOrder = { error: 0, warning: 1, info: 2 };
      notifications.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

      return notifications;
    },
  });

  // Marcar como leída (client-side, localStorage)
  const markAsReadMutation = useMutation({
    mutationFn: async (notificationId: string) => {
      // Fallback: guardar en localStorage las notificaciones leídas
      try {
        const read = JSON.parse(localStorage.getItem('costpro:read-notifications') || '[]');
        if (!read.includes(notificationId)) {
          read.push(notificationId);
          localStorage.setItem('costpro:read-notifications', JSON.stringify(read));
        }
      } catch { /* ignore */ }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['store-notifications'] });
    },
  });

  const unreadCount = notifications.filter(n => !n.read).length;

  return {
    notifications,
    unreadCount,
    isLoading,
    markAsRead: markAsReadMutation.mutate,
  };
}
