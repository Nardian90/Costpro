import { create } from 'zustand';

/**
 * CP-FIN-SUBMAYOR-001 — estado de la vista Submayor Contable.
 *
 * Conserva los FILTROS de la consulta durante la navegación SPA (FASE 2.A:
 * «conservar la selección durante la navegación y el regreso desde el
 * detalle»): el usuario puede abrir un documento original (Historial de
 * Ventas, Recepciones, Servicios Recibidos) y volver al submayor sin perder
 * el período, tipos, estado y demás criterios. La vista se rehidrata de aquí
 * al montarse.
 *
 * Sin `persist`: es estado de NAVEGACIÓN de la sesión (mismo contrato que
 * los nav-context de consumo único); un refresh aterriza en los defaults
 * del mes en curso. El deep-link canónico de la vista es /?view=fin-submayor.
 */
import type { SubledgerFilters } from '@/components/views/terminal/views/financial_statements/submayor/types';

interface SubmayorState {
  /** Última selección del usuario; null = nunca consultó (usar defaults). */
  filters: SubledgerFilters | null;
  /** Fija la selección completa (Consulta aplicada / navegación hacia dentro). */
  setFilters: (filters: SubledgerFilters) => void;
  /** Limpia la selección (Restablecer / cierre explícito). */
  clearFilters: () => void;
}

export const useSubmayorStore = create<SubmayorState>((set) => ({
  filters: null,
  setFilters: (filters) => set({ filters }),
  clearFilters: () => set({ filters: null }),
}));
