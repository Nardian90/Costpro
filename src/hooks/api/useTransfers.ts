import { useMutation, useQueryClient, useQuery, useInfiniteQuery } from '@tanstack/react-query';
import { transferService, TransfersPage } from '@/services/transfer-service';
import { useSyncContext } from '@/components/providers/SyncProvider';
import { getCleanStoreId } from './base';
import { useAuthStore } from '@/store';
import { TransferStatus, Transfer } from '@/types';

const PAGE_SIZE = 20;

export function useIncomingTransfers(storeId?: string | null, status?: TransferStatus | null) {
  const cleanStoreId = getCleanStoreId(storeId);

  return useInfiniteQuery({
    queryKey: ['transfers', 'incoming', cleanStoreId, status ?? 'ALL'],
    queryFn: ({ pageParam = 1 }) =>
      transferService.getIncomingTransfers(cleanStoreId!, {
        page: pageParam,
        pageSize: PAGE_SIZE,
        status: status || undefined,
      }),
    getNextPageParam: (lastPage: TransfersPage, allPages: TransfersPage[], lastPageParam: number) => {
      const totalLoaded = allPages.reduce((sum, p) => sum + p.transfers.length, 0);
      return totalLoaded < lastPage.total ? lastPageParam + 1 : undefined;
    },
    initialPageParam: 1,
    enabled: !!cleanStoreId,
  });
}

export function useOutgoingTransfers(storeId?: string | null, status?: TransferStatus | null) {
  const cleanStoreId = getCleanStoreId(storeId);

  return useInfiniteQuery({
    queryKey: ['transfers', 'outgoing', cleanStoreId, status ?? 'ALL'],
    queryFn: ({ pageParam = 1 }) =>
      transferService.getOutgoingTransfers(cleanStoreId!, {
        page: pageParam,
        pageSize: PAGE_SIZE,
        status: status || undefined,
      }),
    getNextPageParam: (lastPage: TransfersPage, allPages: TransfersPage[], lastPageParam: number) => {
      const totalLoaded = allPages.reduce((sum, p) => sum + p.transfers.length, 0);
      return totalLoaded < lastPage.total ? lastPageParam + 1 : undefined;
    },
    initialPageParam: 1,
    enabled: !!cleanStoreId,
  });
}

export function useTransferDetails(transferId?: string | null) {
  return useQuery({
    queryKey: ['transfers', 'details', transferId],
    queryFn: () => transferService.getTransferDetails(transferId!),
    enabled: !!transferId,
  });
}

export function useTransferableStores(userId: string, currentStoreId?: string | null) {
  const cleanStoreId = getCleanStoreId(currentStoreId);

  return useQuery({
    queryKey: ['stores', 'transferable', userId, cleanStoreId],
    queryFn: () => transferService.getTransferableStores(userId, cleanStoreId!),
    enabled: !!userId && !!cleanStoreId,
  });
}

export function useCreateTransfer() {
  const queryClient = useQueryClient();
  const { addToQueue } = useSyncContext();

  return useMutation({
    mutationFn: async (params: {
      origin_store_id: string;
      destination_store_id: string;
      items: { product_id: string; quantity: number; unit_cost: number }[];
      notes?: string;
      operationDate?: string;
    }) => {
      if (!navigator.onLine) {
        return await addToQueue('transfer', 'CREATE', params);
      }
      return transferService.createTransfer(params);
    },
    onSuccess: async () => {
      // PILOT-008: el evento de auditoría lo escribe la RPC create_transfer
      // (acción CREATE_TRANSFER con auth.uid()) — el insert desde el
      // navegador estaba DUPLICADO (dos entradas por operación en Auditoría).
      queryClient.invalidateQueries({ queryKey: ['transfers'] });
      // FIX-LOG-008: Toast duplicado eliminado — se maneja únicamente en CreateTransferModal.handleCreate
    },
  });
}

export function useConfirmTransfer() {
  const queryClient = useQueryClient();
  return useMutation({
    // PILOT-009: sin userId — el actor SIEMPRE es la sesión server-side
    // (/api/transfers/{id}/confirm → p_user_id = session.user.id). El
    // parámetro legacy se ignora si algún consumidor aún lo envía.
    mutationFn: ({ transferId, userId: _legacyUserId, operationDate }: { transferId: string; userId?: string; operationDate?: string }) =>
      transferService.confirmTransfer(transferId, _legacyUserId, operationDate),
    onSuccess: async () => {
      // PILOT-008: el evento lo escribe la RPC confirm_transfer (acción
      // transfer_confirmed con auth.uid()) — el insert del navegador estaba
      // DUPLICADO (misma acción, dos filas por confirmación).
      queryClient.invalidateQueries({ queryKey: ['transfers'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['stock-movements'] });
      // FIX-LOG-009: Toast duplicado eliminado — se maneja únicamente en TransferDetailsModal.handleConfirm
    },
  });
}

export function useCancelTransfer() {
  const queryClient = useQueryClient();
  return useMutation({
    // PILOT-009: sin userId — el actor SIEMPRE es la sesión server-side
    // (/api/transfers/{id}/cancel → p_user_id = session.user.id).
    mutationFn: ({ transferId, userId: _legacyUserId, reason }: { transferId: string; userId?: string; reason?: string }) =>
      transferService.cancelTransfer(transferId, _legacyUserId, reason),
    onSuccess: async () => {
      // PILOT-008: el evento lo escribe la RPC cancel_transfer (acción
      // transfer_cancelled con motivo y auth.uid()) — duplicado eliminado.
      queryClient.invalidateQueries({ queryKey: ['transfers'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}
