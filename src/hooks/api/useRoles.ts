/**
 * useRoles — hook de administración de roles.
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-008)
 * ============================================================================
 * MIGRADO A LA PUERTA SERVER-SIDE `/api/roles`: las tres mutaciones que
 * antes escribían la tabla `roles` directamente desde el navegador
 * (INSERT/UPDATE/DELETE con el cliente Supabase) y la lectura directa
 * corren ahora por el gateway (withAuth + autorización admin/superadmin
 * server-side + contrato Zod + RLS «Roles manage» como segunda barrera +
 * auditoría por trigger DB tr_audit_role_changes con auth.uid()).
 *
 * Se preservan: nombres y firmas públicas de los hooks, query keys
 * (['roles'] / ['users']), invalidaciones, toasts, comportamiento de
 * React Query y la forma de las respuestas que consume
 * RolesManagementView. El guard de eliminación (rol en uso) vive AHORA en
 * el servidor (409 ERR_ROLE_IN_USE) y su mensaje histórico se muestra
 * igual vía toast de error.
 */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-fetch';
import { logger } from '@/lib/logger';
import { Role } from '@/types';
import { toast } from 'sonner';

export function useRoles() {
  return useQuery({
    queryKey: ['roles'],
    queryFn: async () => {
      const data = await apiFetch<{ data: Role[] }>('/api/roles');
      return data.data as Role[];
    },
  });
}

export function useCreateRole() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (newRole: Partial<Role>) => {
      return await apiFetch<Role>('/api/roles', {
        method: 'POST',
        body: JSON.stringify(newRole),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
      toast.success('Rol creado correctamente');
    },
    onError: (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(`Error al crear rol: ${message}`);
    }
  });
}

export function useUpdateRole() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Role> & { id: string }) => {
      return await apiFetch<Role>(`/api/roles/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      toast.success('Rol actualizado correctamente');
    },
    onError: (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(`Error al actualizar rol: ${message}`);
    }
  });
}

export function useDeleteRole() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      // El guard de uso (perfiles con role_id asignado) es SERVER-SIDE:
      // 409 ERR_ROLE_IN_USE si el rol está en uso, 404 si no existe y
      // fallo controlado si la comprobación de uso falla. La respuesta de
      // éxito es un contrato explícito { success: true, deletedId }.
      try {
        return await apiFetch<{ success: true; deletedId: string }>(`/api/roles/${id}`, {
          method: 'DELETE',
        });
      } catch (error) {
        logger.error('DATABASE', 'DELETE_ROLE_GATEWAY_FAILED', { error, roleId: id });
        throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
      toast.success('Rol eliminado correctamente');
    },
    onError: (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(message);
    }
  });
}
