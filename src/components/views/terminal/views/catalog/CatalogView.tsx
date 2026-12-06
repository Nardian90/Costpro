'use client';

import React, { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { useUpdateProduct, useDeleteProduct, useToggleProductActive, useCreateProduct, useUpdateVariant, useDeleteVariant, useAddVariant } from '@/hooks/api/useProducts';
import { useInventory } from '@/hooks/api/useInventory';
import { useCatalogProductsInfinite, useCatalogProductsPage } from '@/hooks/api/useCatalogProducts';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { useAuthStore, useUIStore } from '@/store';
import { apiFetch } from '@/lib/api-fetch';
import { ChevronDown, AlertCircle, RefreshCw, Building2 } from 'lucide-react';
// GESTIÓN-MAESTRO (2026-11-11): activación en esta tienda + identidad compartida.
import { useActivateMasterProduct, useCatalogStoreLink, useIsCatalogGovernor, useProposeMasterChange, useUpdateMasterProduct } from '@/hooks/api/useMasterCatalog';
import { SecondaryButton } from '@/components/ui/atomic';
import { Button } from '@/components/ui/button';
import { TablePagination } from '@/components/views/terminal/views/catalog/TablePagination';
import { toast } from 'sonner';
import { BulkPriceIncrementModal } from '@/components/modals/BulkPriceIncrementModal';
import { catalogService } from '@/services/catalog-service';
import { compressImage, validateImageFile } from '@/lib/image-compress';
import { getSupabaseUrl } from '@/lib/utils';
import type { ProductVariant, Product, UserStoreMembership } from '@/types';
import { exportCatalogToExcel } from '@/services/catalog-service';
import CatalogImportDialog from '@/components/views/terminal/views/catalog/CatalogImportDialog';
import CatalogHeader from '@/components/views/terminal/views/catalog/CatalogHeader';
import CatalogSearchAndFilters from '@/components/views/terminal/views/catalog/CatalogSearchAndFilters';
import type { FCFilterStatus } from '@/components/views/terminal/views/catalog/CatalogSearchAndFilters';
import CatalogProductGrid from '@/components/views/terminal/views/catalog/CatalogProductGrid';
import EditProductModal from '@/components/views/terminal/views/catalog/EditProductModal';
import type { EditFormState, EditVariant } from '@/components/views/terminal/views/catalog/EditProductModal';
import { ProductImageViewerModal } from '@/components/views/terminal/views/catalog/ProductImageViewerModal';
import DeleteProductDialog from '@/components/views/terminal/views/catalog/DeleteProductDialog';
// GESTIÓN-MAESTRO (2026-11-11): edición de identidad compartida (imagen + descripción).
import { MasterIdentityEditModal, resolveMasterId } from '@/components/views/terminal/views/catalog/MasterIdentityEditModal';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from '@/components/ui/alert-dialog';
import BulkSelectionBar from '@/components/views/terminal/views/catalog/BulkSelectionBar';
import { useProductFCStatus } from '@/hooks/ui/useProductFCStatus';
import { FCPreviewModal } from '@/components/ui/FCPreviewModal';
import type { ProductFCStatus } from '@/contracts/product-cost-sheet';

function getErrorMsg(err: unknown): string {
  // HARDENING-LOGGING: extract useful message from any error shape.
  // PostgREST errors have { message, code, details, hint, status }.
  if (!err) return 'Error desconocido';
  const raw = err instanceof Error ? err.message : '';
  // CATÁLOGO-IDENTIDAD (2026-11-12): el SKU es inmutable tras la creación —
  // traducción amigable del error controlado del servidor.
  if (raw.includes('ERR_SKU_IMMUTABLE')) {
    return 'El SKU es compartido e inmutable: no puede modificarse después de la creación del producto.';
  }
  if (raw.includes('ERR_SKU_LOCKED_BY_MOVEMENTS')) {
    return 'El SKU no puede modificarse: el producto tiene movimientos históricos asociados (trazabilidad contable).';
  }
  // CP-PROD-DEL-001 (2026-11-13): traducción de errores de BD al eliminar o
  // desactivar productos — la interfaz explica la causa real, no el SQL crudo.
  if (raw.includes('audit_logs_store_id_check')) {
    return 'No se pudo registrar la auditoría de la operación. Inténtalo de nuevo; si persiste, contacta al administrador del sistema.';
  }
  if (raw.includes('No se puede eliminar un producto con movimientos')) {
    return 'No se puede eliminar un producto con movimientos históricos (ventas, recepciones o kardex). Desactívalo en su lugar.';
  }
  if (raw.includes('devoluciones registradas')) {
    return 'No se puede eliminar: el producto tiene devoluciones registradas y su historial debe conservarse.';
  }
  if (raw.includes('solicitudes de material')) {
    return 'No se puede eliminar: el producto aparece en solicitudes de material y su historial debe conservarse.';
  }
  if (raw.includes('ventas registradas')) {
    return 'No se puede eliminar: el producto tiene ventas registradas. Desactívalo en su lugar.';
  }
  if (raw.includes('movimientos de inventario registrados')) {
    return 'No se puede eliminar: el producto tiene movimientos de inventario registrados. Desactívalo en su lugar.';
  }
  if (raw.includes('compras registradas')) {
    return 'No se puede eliminar: el producto aparece en compras registradas. Desactívalo en su lugar.';
  }
  if (raw.includes('transferencias entre tiendas')) {
    return 'No se puede eliminar: el producto aparece en transferencias entre tiendas. Desactívalo en su lugar.';
  }
  if (raw.includes('vales de salida')) {
    return 'No se puede eliminar: el producto aparece en vales de salida. Desactívalo en su lugar.';
  }
  if (raw.includes('conteos físicos')) {
    return 'No se puede eliminar: el producto aparece en conteos físicos de inventario.';
  }
  if (raw.includes('órdenes de producción')) {
    return 'No se puede eliminar: el producto participa en órdenes de producción. Desactívalo en su lugar.';
  }
  // FK genérica (23503): documento histórico que referencia al producto.
  if (raw.includes('violates foreign key constraint')) {
    return 'No se puede eliminar: existen documentos históricos que referencian este producto y su trazabilidad debe conservarse. Desactívalo en su lugar.';
  }
  if (!err) return 'Error desconocido';
  if (err instanceof Error) return err.message;
  const obj = err as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof obj.message === 'string') parts.push(obj.message);
  if (typeof obj.code === 'string' || typeof obj.code === 'number') parts.push(`(código: ${obj.code})`);
  if (typeof obj.hint === 'string' && obj.hint) parts.push(`pista: ${obj.hint}`);
  return parts.length > 0 ? parts.join(' — ') : 'Error desconocido';
}

export default function CatalogView() {
  const { user } = useAuthStore();
  const { setIsCreateProductModalOpen, setIsMasterCatalogModalOpen } = useUIStore();

  // FIX (2026-10-08, INVENTORY-CATALOG-REGRESSION-1379): el término de búsqueda
  // es estado de consulta EFÍMERO, no una preferencia. Antes se persistía en
  // localStorage (CM-1.8) y se restauraba al montar, lo que dejaba el catálogo
  // filtrado silenciosamente tras una recarga/cambio de entorno (síntoma:
  // "Catálogo muestra 2 productos cuando existen 157"). Se elimina la lectura
  // y se purga la clave legacy; la búsqueda sigue funcionando con normalidad
  // dentro de la sesión.
  const [searchTerm, setSearchTerm] = useState('');
  useEffect(() => {
    if (typeof window !== 'undefined') localStorage.removeItem('catalog_searchTerm');
  }, []);
  // CM-3.8: Multi-categoría con Set (antes era string single-select).
  // CP-CAT-003 (2026-10-21, Misión Continua): la selección de categorías es
  // estado de consulta EFÍMERO — misma clase que el searchTerm de F20
  // (regresión INVENTORY-CATALOG-REGRESSION-1379): persistirla dejaba el
  // catálogo filtrado silenciosamente tras una recarga (el usuario volvía y
  // veía un subconjunto sin saber por qué). Se inicia vacía y se purgan las
  // claves legacy al montar. layoutMode SÍ sigue persistido: es una
  // preferencia de formato real, no un filtro de consulta.
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('catalog_selectedCategories');
      localStorage.removeItem('catalog_selectedCategory');
    }
  }, []);

  // Helper: toggle categoría en el Set
  const toggleCategory = useCallback((cat: string) => {
    setSelectedCategories(prev => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }, []);

  // Para el RPC: si hay 0 o 1 categorías, pasar esa categoría al RPC (server-side).
  // Si hay 2+, pasar '' y filtrar client-side (el RPC no soporta multi-categoría).
  const rpcCategory = selectedCategories.size === 1 ? Array.from(selectedCategories)[0] : '';
  // CM-1.5: Default 'table' en desktop, 'grid' en mobile. Persistir preferencia.
  const [layoutMode, setLayoutMode] = useState<'grid' | 'table'>(() => {
    if (typeof window === 'undefined') return 'table';
    const saved = localStorage.getItem('catalog_layoutMode');
    if (saved === 'grid' || saved === 'table') return saved;
    // Default: table en desktop, grid en mobile
    return window.innerWidth >= 768 ? 'table' : 'grid';
  });
  // UX-01: Filter for incomplete products
  const [showIncompleteOnly, setShowIncompleteOnly] = useState(false);
  // FC Status Filter
  const [fcFilter, setFcFilter] = useState<FCFilterStatus>('all');
  // CM-2.4: Sort state
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  // CM-2.5: Filtros combinables adicionales
  const [stockFilter, setStockFilter] = useState<'all' | 'out' | 'low' | 'ok'>('all');
  const [activeFilter, setActiveFilter] = useState<'all' | 'active' | 'inactive'>('all');
  // CM-2.7: Page size selector
  const [pageSize, setPageSize] = useState(() => {
    if (typeof window === 'undefined') return 24;
    return parseInt(localStorage.getItem('catalog_pageSize') || '24', 10);
  });
  // v2 pagination: page number for table mode (1-indexed)
  // Infinite scroll (cards) doesn't use this — it uses useInfiniteQuery pageParam
  const [tablePage, setTablePage] = useState(1);

  // Edit modal state
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  // Image viewer modal state (clic directo en la imagen del catálogo)
  const [viewerProduct, setViewerProduct] = useState<Product | null>(null);
  const [editForm, setEditForm] = useState<EditFormState>({
    name: '',
    sku: '',
    category: '',
    // MISIÓN TIPO-DE-ARTÍCULO: default = producto físico.
    is_service: false,
    // CP-OPERATIONAL-CLASS-001: sin clasificación hasta que el usuario elija.
    operational_class: null,
    price: 0,
    precio_empresa: 0,
    precio_empresa_currency: 'CUP',
    cost_price: 0,
    unit_of_measure: 'unidad',
    description: '',
    price_currency: 'CUP',
    barcode: '',
    barcode_type: 'EAN13',
    visible_en_tienda: false,
    price_visible: true,
    stock_visible: true,
    on_promotion: false,
  });

  // Image state for edit modal
  const [editImage, setEditImage] = useState<File | null>(null);
  const [editImagePreview, setEditImagePreview] = useState<string | null>(null);
  const [isUploadingEditImage, setIsUploadingEditImage] = useState(false);

  // Variant state for edit modal
  const [editVariants, setEditVariants] = useState<EditVariant[]>([]);
  const [showEditVariants, setShowEditVariants] = useState(false);

  // Bulk price modal state
  const [isBulkPriceOpen, setIsBulkPriceOpen] = useState(false);
  const [catalogFiltersOpen, setCatalogFiltersOpen] = useState(false);

  // Cleanup image preview URL on unmount
  useEffect(() => {
    return () => {
      if (editImagePreview) URL.revokeObjectURL(editImagePreview);
    };
  }, [editImagePreview]);

  // Delete confirmation state
  const [productToDelete, setProductToDelete] = useState<Product | null>(null);

  // Import dialog state
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);

  // ── GESTIÓN-MAESTRO (2026-11-11): estado de la nueva gestión ─────────────
  // Fila cuya identidad compartida se está editando (imagen + descripción).
  const [identityProduct, setIdentityProduct] = useState<Product | null>(null);
  // Id de la fila solo-maestro con activación en curso (feedback por fila).
  const [activatingMasterId, setActivatingMasterId] = useState<string | null>(null);

  // Enlace tienda↔catálogo (fuente del tenant para el check de gobernador; solo
  // tiendas conectadas tienen filas maestras en el listado).
  const catalogLink = useCatalogStoreLink(user?.activeStoreId ?? null);
  const catalogTenantId = catalogLink.data?.status === 'connected' ? catalogLink.data.tenant_id : null;
  const isGovernorQuery = useIsCatalogGovernor(catalogTenantId, user?.id ?? null);
  const isCatalogGovernor = isGovernorQuery.data === true;

  // Activación de un maestro en ESTA tienda (RPC activate_master_product:
  // idempotente, permisos servidor, fila local con defaults de alta manual).
  const activateMasterProduct = useActivateMasterProduct(user?.activeStoreId ?? null);
  // CORRECCIÓN FUNCIONAL (2026-11-12) §3.A: el NOMBRE de un producto
  // vinculado es identidad COMPARTIDA — su edición desde la ficha habitual de
  // Inventario se enruta al registro maestro (gobernador aplica / no gobernador
  // propone), y se propaga automáticamente a todas las tiendas vinculadas.
  const updateMasterIdentity = useUpdateMasterProduct(user?.activeStoreId ?? null);
  const proposeMasterIdentity = useProposeMasterChange(user?.activeStoreId ?? null);

  // FIX (2026-10-08, INVENTORY-CATALOG-REGRESSION-1379): ya NO se persiste
  // catalog_searchTerm — ver comentario en el estado inicial de searchTerm.
  // CM-1.8: Removed old selectedCategory persistence — replaced by selectedCategories Set
  useEffect(() => {
    localStorage.setItem('catalog_layoutMode', layoutMode);
  }, [layoutMode]);
  // CM-2.7: Persistir pageSize
  useEffect(() => {
    localStorage.setItem('catalog_pageSize', String(pageSize));
  }, [pageSize]);

  // CM-1.1: Debounce de searchTerm para búsqueda server-side (evita spam al RPC)
  const [debouncedSearch, setDebouncedSearch] = useState(searchTerm);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchTerm), 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // v2: Reset table page to 1 when any filter/search/sort/pageSize changes
  // Prevents "page 4 + new search = empty results" bug
  useEffect(() => {
    setTablePage(1);
  }, [debouncedSearch, rpcCategory, sortKey, sortDir, stockFilter, activeFilter, pageSize, user?.activeStoreId]);

  // CM-1.1: Cablear búsqueda server-side al RPC (antes pasaba '' hardcoded)
  // CM-1.6: La búsqueda ahora también filtra por barcode en el RPC
  const {
    data: inventoryPages,
    isLoading,
    error,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    refetch: refetchInventory,
  } = useInventory(user?.activeStoreId, debouncedSearch, rpcCategory, pageSize);

  // v2: Dual hooks for server-side sort + filter + pagination
  // - Infinite (cards): uses get_paginated_products_v2 with all filters
  // - Page (table): uses same RPC with offset = (page-1) * pageSize
  // Both share the same filter/sort params → consistent results
  const catalogInfinite = useCatalogProductsInfinite({
    storeId: user?.activeStoreId,
    searchTerm: debouncedSearch,
    category: rpcCategory,
    sortKey: sortKey,
    sortDir: sortDir,
    stockFilter: stockFilter,
    activeFilter: activeFilter,
    pageSize: layoutMode === 'grid' ? 30 : pageSize, // larger batch for infinite scroll
    mode: 'infinite',
    enabled: layoutMode === 'grid',
  });

  const catalogPage = useCatalogProductsPage({
    storeId: user?.activeStoreId,
    searchTerm: debouncedSearch,
    category: rpcCategory,
    sortKey: sortKey,
    sortDir: sortDir,
    stockFilter: stockFilter,
    activeFilter: activeFilter,
    pageSize: pageSize,
    mode: 'page',
    page: tablePage,
    enabled: layoutMode === 'table',
  });

  // Fetch all product_variants for loaded products (RPC doesn't include them)
  // v2: choose which source of products we're rendering based on layoutMode
  const v2Products = useMemo(() => {
    if (layoutMode === 'grid') {
      // Infinite scroll: flatten all loaded pages
      const allPages = (catalogInfinite.data?.pages || []).flatMap(p => p.products);
      return allPages;
    }
    // Table mode: single page
    return catalogPage.data?.products || [];
  }, [layoutMode, catalogInfinite.data, catalogPage.data]);

  const v2TotalCount = useMemo(() => {
    if (layoutMode === 'grid') {
      return catalogInfinite.data?.pages?.[0]?.total ?? 0;
    }
    return catalogPage.data?.total ?? 0;
  }, [layoutMode, catalogInfinite.data, catalogPage.data]);

  const v2IsLoading = layoutMode === 'grid' ? catalogInfinite.isLoading : catalogPage.isLoading;
  const v2IsFetchingMore = layoutMode === 'grid' ? catalogInfinite.isFetchingNextPage : false;
  const v2Error = layoutMode === 'grid' ? catalogInfinite.error : catalogPage.error;
  const v2HasNextPage = layoutMode === 'grid' ? catalogInfinite.hasNextPage : false;

  const productIds = useMemo(() => {
    return v2Products.map(p => p.id);
  }, [v2Products]);

  const { data: allVariants } = useQuery({
    queryKey: ['product-variants-batch', productIds],
    queryFn: async () => {
      if (productIds.length === 0) return [];
      // PILOT-007: lectura por la puerta GET /api/catalog/variants (la puerta
      // preserva el FIX-BUG: ante error devuelve vacío sin romper).
      try {
        const { variants } = await apiFetch<{ variants: ProductVariant[] }>(
          `/api/catalog/variants?productIds=${encodeURIComponent(productIds.join(','))}`,
        );
        return variants ?? [];
      } catch (err) {
        console.warn('[CatalogView] product_variants query failed:', err instanceof Error ? err.message : err);
        return [];
      }
    },
    enabled: productIds.length > 0,
    staleTime: 30 * 1000,
  });

  // Index variants by product_id for fast lookup
  const variantsByProduct = useMemo(() => {
    const map = new Map<string, ProductVariant[]>();
    (allVariants || []).forEach(v => {
      const pid = v.product_id || '';
      if (!map.has(pid)) map.set(pid, []);
      map.get(pid)!.push(v);
    });
    return map;
  }, [allVariants]);

  const products = useMemo(() => {
    // v2: use v2Products (from get_paginated_products_v2 with server-side sort/filter)
    return v2Products.map(p => ({
      ...p,
      product_variants: variantsByProduct.get(p.id) || [],
    }));
  }, [v2Products, variantsByProduct]);
  const totalCount = v2TotalCount;
  const updateProductMutation = useUpdateProduct();
  const deleteProductMutation = useDeleteProduct();
  const toggleActiveMutation = useToggleProductActive();
  const createProductMutation = useCreateProduct();
  const updateVariantMutation = useUpdateVariant();
  const deleteVariantMutation = useDeleteVariant();
  const addVariantMutation = useAddVariant();
  const queryClient = useQueryClient();
  const invalidateAndRefetch = () => {
    queryClient.invalidateQueries({ queryKey: ['products'] });
    queryClient.invalidateQueries({ queryKey: ['inventory'] });
    queryClient.invalidateQueries({ queryKey: ['catalog-products-v2'] }); // v2 pagination
    refetchInventory();
  };

  // CM-3.3: Cargar TODAS las categorías desde Supabase (no solo de productos cargados por paginación)
  // Antes: const cats = new Set(products.map(p => p.category)) → solo 24 productos cargados
  // Ahora: query dedicada que trae todas las categorías únicas del store
  const { data: allCategories = [] } = useQuery({
    queryKey: ['catalog-categories', user?.activeStoreId],
    queryFn: async () => {
      if (!user?.activeStoreId) return [];
      // PILOT-007: lectura por la puerta GET /api/catalog/products/categories.
      try {
        const { categories } = await apiFetch<{ categories: string[] }>(
          `/api/catalog/products/categories?storeId=${encodeURIComponent(user.activeStoreId)}`,
        );
        return categories ?? [];
      } catch {
        return [];
      }
    },
    enabled: !!user?.activeStoreId,
    staleTime: 60_000,
  });
  const categories = allCategories;

  const loadMoreRef = useRef<HTMLDivElement>(null);

  // v2: Infinite scroll solo en modo GRID (tarjetas)
  // En modo TABLE, se usa TablePagination (paginación tradicional)
  const infiniteFetchNextPage = catalogInfinite.fetchNextPage;
  const infiniteHasNextPage = catalogInfinite.hasNextPage;
  const infiniteIsFetchingNextPage = catalogInfinite.isFetchingNextPage;

  useEffect(() => {
    if (layoutMode !== 'grid') return; // Solo infinite scroll en grid
    const el = loadMoreRef.current;
    if (!el || !infiniteHasNextPage || infiniteIsFetchingNextPage) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && infiniteHasNextPage && !infiniteIsFetchingNextPage) {
          infiniteFetchNextPage();
        }
      },
      { rootMargin: '200px', threshold: 0 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [layoutMode, infiniteHasNextPage, infiniteIsFetchingNextPage, infiniteFetchNextPage]);

  // UX-01: Count incomplete products
  const incompleteCount = useMemo(() => {
    return products.filter(p => p.is_complete === false).length;
  }, [products]);

  // ── FC Integration ──────────────────────────────────────────────
  const {
    fcInfoMap,
    coverage: fcCoverage,
    getFCStatus,
    isLoading: isLoadingFC,
  } = useProductFCStatus(products);

  // FC status map for passing to grid
  const fcStatusMap = useMemo(() => {
    const map = new Map<string, import('@/types').ProductFCStatus>();
    for (const product of products) {
      map.set(product.id, getFCStatus(product.id));
    }
    return map;
  }, [products, getFCStatus]);

  // FC resolution map for passing to grid
  const fcResolutionMap = useMemo(() => {
    const map = new Map<string, import('@/lib/integration/fc-automation').FCResolutionResult>();
    for (const product of products) {
      const info = fcInfoMap.get(product.id);
      if (info) map.set(product.id, info.resolution);
    }
    return map;
  }, [products, fcInfoMap]);

  // FC counts for filter chips
  const fcVigenteCount = useMemo(() => fcCoverage.vigente, [fcCoverage]);
  const fcPendienteCount = useMemo(() => fcCoverage.pendiente, [fcCoverage]);
  const fcSinFCCount = useMemo(() => fcCoverage.sin_fc, [fcCoverage]);

  // ── FC Preview Modal State ─────────────────────────────────────────
  const [fcPreviewOpen, setFcPreviewOpen] = useState(false);
  const [fcPreviewProduct, setFcPreviewProduct] = useState<Product | null>(null);
  const [fcPreviewStatus, setFcPreviewStatus] = useState<ProductFCStatus>('sin_fc');

  // ── View FC Handler ──────────────────────────────────────────────
  // FIX-FC-PREVIEW: Open FCPreviewModal instead of window.open() for all cases.
  // This gives the user a proper in-app preview with iframe + export button.
  const handleViewFC = useCallback(async (product: Product, resolution: import('@/lib/integration/fc-automation').FCResolutionResult) => {
    if (resolution.status === 'existing') {
      // FC ya existe — abrir modal con vista previa
      setFcPreviewProduct(product);
      setFcPreviewStatus(resolution.fc_status);
      setFcPreviewOpen(true);
    } else if (resolution.status === 'needs_calculation') {
      // FC necesita cálculo — abrir modal en modo "generar" (pendiente)
      setFcPreviewProduct(product);
      setFcPreviewStatus('pendiente');
      setFcPreviewOpen(true);
    } else {
      // Sin plantilla — abrir modal en modo "sin plantilla"
      setFcPreviewProduct(product);
      setFcPreviewStatus('sin_fc');
      setFcPreviewOpen(true);
    }
  }, []);

  // After FCPreviewModal closes, refresh data
  const handleFcPreviewClose = useCallback(() => {
    setFcPreviewOpen(false);
    // Invalidate to refresh FC status badges
    queryClient.invalidateQueries({ queryKey: ['product-cost-sheets-batch'] });
    queryClient.invalidateQueries({ queryKey: ['inventory'] });
  }, [queryClient]);

  // ── Filtering ──────────────────────────────────────────────────
  // v2: stockFilter, activeFilter, sort, search, category are now server-side (RPC).
  // Client-side filters that REMAIN: fcFilter, showIncompleteOnly, multi-category (2+).
  const filteredProducts = useMemo(() => {
    let result = products.filter(p => {
      const matchesIncomplete = !showIncompleteOnly || p.is_complete === false;
      const matchesFC = fcFilter === 'all' || getFCStatus(p.id) === fcFilter;
      // CM-3.8: Multi-categoría (solo filtrar client-side si hay 2+ seleccionadas)
      const matchesCategory =
        selectedCategories.size === 0 ||
        selectedCategories.size === 1 ||
        selectedCategories.has(p.category || '');
      return matchesIncomplete && matchesFC && matchesCategory;
    });
    // v2: NO client-side sort — server handles it via p_sort_key/p_sort_dir
    return result;
  }, [products, showIncompleteOnly, fcFilter, getFCStatus, selectedCategories]);

  // CM-2.4: Handler de sort — toggle asc/desc
  const handleSort = useCallback((key: string) => {
    setSortKey(prev => {
      if (prev === key) {
        setSortDir(d => d === 'asc' ? 'desc' : 'asc');
        return key;
      }
      setSortDir('asc');
      return key;
    });
  }, []);

  // --- Excel Export ---
  const handleExportExcel = useCallback(async () => {
    // If catalog is empty, still export template with examples
    const storeName = user?.activeStoreId
      ? user.memberships?.find((m: UserStoreMembership) => m.store_id === user.activeStoreId)?.store?.name || 'Productos'
      : 'Productos';
    await exportCatalogToExcel(filteredProducts.length > 0 ? filteredProducts : [], storeName);
  }, [filteredProducts, user]);

  // --- Excel Import ---
  const handleOpenImport = () => {
    setIsImportDialogOpen(true);
  };

  const handleCloseImport = () => {
    setIsImportDialogOpen(false);
  };

  // --- Create Product ---
  const handleOpenCreate = () => {
    setIsCreateProductModalOpen(true);
  };

  // CATALOG-MASTER-002: las filas 'master' NO tienen fila local en esta
  // tienda — las operaciones LOCALES (clonar, editar, activar/desactivar,
  // borrar, selección masiva) no les aplican. La identidad global se gestiona
  // con el modal de identidad compartida (nueva acción en la propia fila) y la
  // incorporación al inventario con «Activar en esta tienda» (acción en la
  // propia fila; RPC activate_master_product).
  const bloquearOperacionLocal = (product: Product | null | undefined): boolean => {
    if (product?.source !== 'master') return false;
    toast.info(
      'Producto del catálogo maestro (sin fila local en esta tienda): actívalo con «Activar en esta tienda» o edita su identidad compartida desde la misma fila.',
    );
    return true;
  };

  // ── GESTIÓN-MAESTRO (2026-11-11): activar en ESTA tienda desde la fila ──
  // RPC activate_master_product — crea la fila local vinculada (defaults de
  // alta manual: precio 0/CUP, min_stock 1, existencia 0, sin movimientos,
  // sin copiar datos de otras tiendas). Idempotente. El estado de la fila se
  // refresca vía la invalidación del propio hook (products + catalog-v2).
  const handleActivateMaster = async (product: Product) => {
    const masterId = resolveMasterId(product);
    if (!masterId || !user?.activeStoreId) {
      toast.error('No se pudo resolver el producto maestro o la tienda activa');
      return;
    }
    setActivatingMasterId(product.id);
    try {
      const res = await activateMasterProduct.mutateAsync(masterId);
      if (res.already_active) {
        toast.info(`El producto ${product.sku} ya está activado en esta tienda`);
      } else {
        toast.success(`Producto ${product.sku} activado en esta tienda (existencia 0, sin movimientos)`);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Error al activar';
      if (msg.includes('ERR_MASTER_ARCHIVED')) toast.error('El producto maestro está archivado');
      else if (msg.includes('ERR_STORE_NOT_CONNECTED')) toast.error('Esta tienda no está conectada al catálogo de la organización');
      else if (msg.includes('ERR_STORE_MISMATCH')) toast.error('El producto maestro pertenece a otra organización');
      else if (msg.includes('ERR_UNAUTHORIZED')) toast.error('Sin permiso de alta de productos en esta tienda');
      else toast.error(getErrorMsg(e));
    } finally {
      setActivatingMasterId(null);
    }
  };

  // ── GESTIÓN-MAESTRO (2026-11-11): editar identidad compartida ───────────
  // Abre el modal de identidad (imagen + descripción del registro maestro).
  // El propio modal distingue gobernador (aplicación inmediata) de no
  // gobernador (propuesta pendiente) y muestra el alcance global antes de guardar.
  const handleEditIdentity = (product: Product) => {
    if (!resolveMasterId(product)) {
      toast.info('Este producto no está vinculado al catálogo maestro de la organización.');
      return;
    }
    setIdentityProduct(product);
  };

  // --- Clone Product ---
  const handleCloneProduct = (product: Product) => {
    if (bloquearOperacionLocal(product)) return;
    const cloned = {
      store_id: user?.activeStoreId,
      name: `${product.name} (copia)`,
      sku: `${product.sku}-C${Date.now().toString(36)}`,
      cost_price: product.cost_price || 0,
      price: product.price || 0,
      unit_of_measure: product.unit_of_measure || 'unidad',
      category: product.category || null,
      description: product.description || null,
      is_active: true,
      min_stock: product.min_stock || null,
      supplier: product.supplier || null,
      barcode: null,
      barcode_type: null,
      image_url: null,
    };
    createProductMutation.mutate(cloned, {
      onSuccess: () => toast.success(`Producto clonado: ${cloned.name}`),
      onError: (err: unknown) => toast.error(getErrorMsg(err)),
    });
  };

  // --- Toggle Active ---
  const handleToggleActive = (product: Product) => {
    if (bloquearOperacionLocal(product)) return;
    const newState = !product.is_active;
    toggleActiveMutation.mutate(
      { productId: product.id, isActive: newState },
      {
        onSuccess: () => toast.success(newState ? 'Producto reactivado' : 'Producto desactivado'),
        onError: (err: unknown) => toast.error(getErrorMsg(err)),
      }
    );
  };

  // --- Bulk Selection ---
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const isAllSelected = filteredProducts.length > 0 && filteredProducts.every(p => selectedIds.has(p.id));
  const toggleSelect = (id: string) => {
    // CATALOG-MASTER-002: una fila solo-maestro no participa en operaciones
    // locales masivas (precio/stock/visibilidad/borrado son locales).
    if (filteredProducts.some(p => p.id === id && p.source === 'master')) {
      toast.info('Los productos solo-maestro no se seleccionan para operaciones locales: incorpora primero una fila local.');
      return;
    }
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const toggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredProducts.filter(p => p.source !== 'master').map(p => p.id)));
    }
  };
  const handleBulkDeactivate = () => {
    if (selectedIds.size === 0) return;
    const count = selectedIds.size;
    Promise.all(
      Array.from(selectedIds).map(id =>
        toggleActiveMutation.mutateAsync({ productId: id, isActive: false })
      )
    ).then(() => {
      toast.success(`${count} producto(s) desactivados`);
      setSelectedIds(new Set());
    }).catch(() => toast.error('Error al desactivar productos'));
  };

  // --- Bulk Generate FC ---
  const handleBulkGenerateFC = useCallback(async () => {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    const pendienteIds = ids.filter(id => getFCStatus(id) === 'pendiente');
    if (pendienteIds.length === 0) {
      toast.info('Los productos seleccionados no requieren generación de FC (ya tienen FC vigente o sin plantilla).');
      return;
    }
    let generatedCount = 0;
    let errorCount = 0;
    const toastId = toast.info(`Generando ${pendienteIds.length} FC(s)...`, { description: '0/' + pendienteIds.length });
    // CM-2.9: Paralelizar en lotes de 5 con progress bar
    const BATCH_SIZE = 5;
    for (let i = 0; i < pendienteIds.length; i += BATCH_SIZE) {
      const batch = pendienteIds.slice(i, i + BATCH_SIZE);
      const results = await Promise.allSettled(
        batch.map(productId =>
          fetch('/api/product-cost-sheets/auto-generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ product_id: productId, store_id: user?.activeStoreId }),
          }).then(res => { if (!res.ok) throw new Error('Failed'); return productId; })
        )
      );
      generatedCount += results.filter(r => r.status === 'fulfilled').length;
      errorCount += results.filter(r => r.status === 'rejected').length;
      // Actualizar progreso
      toast.info(`Generando FC(s)...`, {
        id: toastId,
        description: `${Math.min(i + BATCH_SIZE, pendienteIds.length)}/${pendienteIds.length} procesados`,
      });
    }
    toast.dismiss(toastId);
    if (generatedCount > 0) {
      toast.success(`${generatedCount} FC generada(s) correctamente`);
      queryClient.invalidateQueries({ queryKey: ['product-cost-sheets-batch'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      refetchInventory();
    }
    if (errorCount > 0) {
      toast.warning(`${errorCount} FC no se pudieron generar`);
    }
    setSelectedIds(new Set());
  }, [selectedIds, getFCStatus, user?.activeStoreId, queryClient, refetchInventory]);

  // CM-2.8: Bulk activate (reactivar productos inactivos)
  const handleBulkActivate = useCallback(async () => {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    const productsToActivate = filteredProducts.filter(p => ids.includes(p.id) && !p.is_active);
    if (productsToActivate.length === 0) {
      toast.info('Los productos seleccionados ya están activos');
      return;
    }
    // Audit-Fix #2d: toggleActiveMutation espera { productId, isActive }, no Product.
    // Antes pasábamos `p` (Product completo) — type mismatch.
    await Promise.all(
      productsToActivate.map(p => toggleActiveMutation.mutateAsync({ productId: p.id, isActive: true }))
    );
    toast.success(`${productsToActivate.length} producto(s) reactivado(s)`);
    setSelectedIds(new Set());
  }, [selectedIds, filteredProducts, toggleActiveMutation]);

  // CM-2.8: Bulk delete — F3-B6: confirmación con AlertDialog canónico (antes confirm nativo).
  // La validación de elegibilidad ocurre al PEDIR la confirmación; la ejecución, al confirmar.
  const [bulkDeleteInfo, setBulkDeleteInfo] = useState<{ count: number; ids: string[] } | null>(null);

  const requestBulkDelete = useCallback(() => {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    const productsToDelete = filteredProducts.filter(p => ids.includes(p.id) && !p.has_movements);
    if (productsToDelete.length === 0) {
      toast.warning('Los productos seleccionados tienen movimientos y no se pueden eliminar');
      return;
    }
    setBulkDeleteInfo({ count: productsToDelete.length, ids: productsToDelete.map(p => p.id) });
  }, [selectedIds, filteredProducts]);

  const handleBulkDelete = useCallback(async () => {
    if (!bulkDeleteInfo) return;
    setBulkDeleteInfo(null);
    await Promise.all(
      bulkDeleteInfo.ids.map(id => deleteProductMutation.mutateAsync(id))
    );
    toast.success(`${bulkDeleteInfo.ids.length} producto(s) eliminado(s)`);
    setSelectedIds(new Set());
  }, [bulkDeleteInfo, deleteProductMutation]);

  // CM-4.6: Bulk asignar categoría
  const handleBulkAssignCategory = useCallback(async (category: string) => {
    if (selectedIds.size === 0 || !category) return;
    const ids = Array.from(selectedIds);
    try {
      // PILOT-007: escritura masiva por la puerta POST /api/catalog/products/bulk-category.
      await apiFetch('/api/catalog/products/bulk-category', {
        method: 'POST',
        body: JSON.stringify({ storeId: user?.activeStoreId, productIds: ids, category }),
      });
      toast.success(`${ids.length} producto(s) asignados a "${category}"`);
      invalidateAndRefetch();
    } catch (err) {
      toast.error('Error al asignar categoría: ' + getErrorMsg(err));
    }
    setSelectedIds(new Set());
  }, [selectedIds, invalidateAndRefetch]);

  // CM-4.7: Bulk toggle visibilidad tienda
  const handleBulkToggleVisibility = useCallback(async (visible: boolean) => {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    try {
      // PILOT-007: reutiliza la puerta de visibilidad de PILOT-002
      // (POST /api/inventory/stock/products/visibility/bulk — misma operación
      // que ya usa InventoryView; antes este toggle escribía directo).
      await apiFetch('/api/inventory/stock/products/visibility/bulk', {
        method: 'POST',
        body: JSON.stringify({
          storeId: user?.activeStoreId,
          productIds: ids,
          flags: { visible_en_tienda: visible },
        }),
      });
      toast.success(`${ids.length} producto(s) ${visible ? 'visibles' : 'ocultos'} en tienda pública`);
      invalidateAndRefetch();
    } catch (err) {
      toast.error('Error al cambiar visibilidad: ' + getErrorMsg(err));
    }
    setSelectedIds(new Set());
  }, [selectedIds, invalidateAndRefetch]);

  // CM-4.3: Sistema de filtros guardados (localStorage)
  interface SavedFilter {
    name: string;
    searchTerm: string;
    selectedCategories: string[];
    stockFilter: 'all' | 'out' | 'low' | 'ok';
    activeFilter: 'all' | 'active' | 'inactive';
    showIncompleteOnly: boolean;
    fcFilter: FCFilterStatus;
  }
  const [savedFilters, setSavedFilters] = useState<SavedFilter[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      return JSON.parse(localStorage.getItem('catalog_savedFilters') || '[]');
    } catch { return []; }
  });

  const saveCurrentFilter = useCallback((name: string) => {
    const filter: SavedFilter = {
      name,
      searchTerm,
      selectedCategories: Array.from(selectedCategories),
      stockFilter,
      activeFilter,
      showIncompleteOnly,
      fcFilter,
    };
    const next = [...savedFilters.filter(f => f.name !== name), filter];
    setSavedFilters(next);
    localStorage.setItem('catalog_savedFilters', JSON.stringify(next));
    toast.success(`Filtro "${name}" guardado`);
  }, [searchTerm, selectedCategories, stockFilter, activeFilter, showIncompleteOnly, fcFilter, savedFilters]);

  const applySavedFilter = useCallback((filter: SavedFilter) => {
    setSearchTerm(filter.searchTerm);
    setSelectedCategories(new Set(filter.selectedCategories));
    setStockFilter(filter.stockFilter);
    setActiveFilter(filter.activeFilter);
    setShowIncompleteOnly(filter.showIncompleteOnly);
    setFcFilter(filter.fcFilter);
    toast.info(`Filtro "${filter.name}" aplicado`);
  }, []);

  const deleteSavedFilter = useCallback((name: string) => {
    const next = savedFilters.filter(f => f.name !== name);
    setSavedFilters(next);
    localStorage.setItem('catalog_savedFilters', JSON.stringify(next));
  }, [savedFilters]);

  // F3-B3: distinguir catálogo realmente vacío de catálogo sin resultados por filtros.
  const hasActiveCatalogFilters = !!(
    searchTerm ||
    selectedCategories.size > 0 ||
    stockFilter !== 'all' ||
    activeFilter !== 'all' ||
    showIncompleteOnly ||
    fcFilter !== 'all'
  );
  const handleClearCatalogFilters = useCallback(() => {
    setSearchTerm('');
    setSelectedCategories(new Set());
    setStockFilter('all');
    setActiveFilter('all');
    setShowIncompleteOnly(false);
    setFcFilter('all');
  }, []);

  // --- Image Handlers for Edit Modal ---
  const handleEditImageSelect = useCallback(async (file: File) => {
    const validationError = validateImageFile(file, 10);
    if (validationError) { toast.error(validationError); return; }
    setEditImage(file);
    if (editImagePreview) URL.revokeObjectURL(editImagePreview);
    setEditImagePreview(URL.createObjectURL(file));
  }, [editImagePreview]);

  const removeEditImage = useCallback(() => {
    setEditImage(null);
    if (editImagePreview) URL.revokeObjectURL(editImagePreview);
    setEditImagePreview(null);
  }, [editImagePreview]);

  // --- Edit Product ---
  const handleOpenEdit = (product: Product) => {
    if (bloquearOperacionLocal(product)) return;
    setEditingProduct(product);
    setEditForm({
      name: product.name || '',
      sku: product.sku || '',
      category: product.category || '',
      // MISIÓN TIPO-DE-ARTÍCULO: hidratar la naturaleza real del artículo
      // (llega vía get_paginated_products_v2 tras 20261020000001).
      is_service: (product as any).is_service === true,
      // CP-OPERATIONAL-CLASS-001: hidratar la clasificación operativa real
      // (llega vía get_paginated_products_v2 tras 20261108150000). NULL =
      // «Sin clasificar» — el selector muestra el estado real, no un default.
      operational_class: (product as any).operational_class ?? null,
      price: product.price || 0,
      precio_empresa: product.precio_empresa || 0,
      precio_empresa_currency: (product as any).precio_empresa_currency || product.price_currency || 'CUP',
      cost_price: product.cost_price || 0,
      unit_of_measure: product.unit_of_measure || 'unidad',
      description: product.description || '',
      price_currency: (product as any).price_currency || 'CUP',
      barcode: (product as any).barcode || '',
      barcode_type: (product as any).barcode_type || 'EAN13',
      // Vitrine config — initialize from product with sensible defaults
      visible_en_tienda: (product as any).visible_en_tienda ?? false,
      price_visible: (product as any).price_visible ?? true,
      stock_visible: (product as any).stock_visible ?? true,
      on_promotion: (product as any).on_promotion ?? false,
    });
    setEditImage(null);
    setEditImagePreview(product.public_image_url || product.image_url || null);
    setEditVariants(product.product_variants || []);
    setShowEditVariants(false);
  };

  const handleCloseEdit = () => {
    setEditingProduct(null);
    setEditImage(null);
    if (editImagePreview) URL.revokeObjectURL(editImagePreview);
    setEditImagePreview(null);
    setEditVariants([]);
    setShowEditVariants(false);
  };

  const handleSaveEdit = async () => {
    if (!editForm.name?.trim()) {
      toast.error('El nombre es obligatorio');
      return;
    }
    if (editForm.name.length > 150) {
      toast.error('El nombre no debe superar los 150 caracteres');
      return;
    }
    if (!editForm.sku?.trim()) {
      toast.error('El SKU es obligatorio');
      return;
    }
    if (editForm.sku.length > 50) {
      toast.error('El SKU no debe superar los 50 caracteres');
      return;
    }
    // CATÁLOGO-IDENTIDAD (2026-11-12) §2/§8.7: el SKU es INMUTABLE después de
    // la creación — en cualquier interfaz y vía cualquier operación autorizada
    // del backend (guard fail-closed en el servidor). Guard defensivo de UI
    // (el input es read-only; evita el viaje inútil si el valor mutara).
    if (editForm.sku.trim() !== ((editingProduct?.sku) || '').trim()) {
      toast.error('El SKU es inmutable: no puede modificarse después de la creación del producto.');
      return;
    }
    if (editForm.price < 0) {
      toast.error('El precio minorista no puede ser negativo');
      return;
    }
    if (editForm.cost_price < 0) {
      toast.error('El costo no puede ser negativo');
      return;
    }
    if (editForm.precio_empresa < 0) {
      toast.error('El precio empresa no puede ser negativo');
      return;
    }
    if (!editingProduct?.id) {
      toast.error('No hay producto seleccionado para editar');
      return;
    }
    // CATÁLOGO-IDENTIDAD (2026-11-12) §3.A: el NOMBRE de un producto
    // VINCULADO al catálogo maestro es identidad compartida — se guarda en
    // el registro maestro ANTES de la actualización local (gobernador aplica
    // con propagación inmediata a todas las tiendas vinculadas; no gobernador
    // deja propuesta pendiente). El trigger de identidad re-coacciona la fila
    // local al valor canónico del maestro en cualquier orden de escritura.
    // Si la escritura de identidad falla, NO se continúa con la ficha local
    // (sin estado inconsistente) y el modal permanece abierto con el error.
    const masterIdOfEditing = editingProduct.master_product_id ?? null;
    const isLinkedProduct = !!masterIdOfEditing || editingProduct.source === 'master';
    if (isLinkedProduct) {
      const nextName = editForm.name.trim();
      const currentName = (editingProduct.name || '').trim();
      if (nextName !== currentName) {
        const identityChanges: { name: string } = { name: nextName };
        try {
          if (isCatalogGovernor) {
            await updateMasterIdentity.mutateAsync({
              masterId: masterIdOfEditing ?? editingProduct.id,
              changes: identityChanges,
            });
            toast.success('Nombre compartido actualizado en el catálogo maestro (se refleja en todas las tiendas vinculadas)');
          } else {
            if (!user?.activeStoreId) {
              toast.error('Sin tienda activa para proponer el cambio de nombre compartido');
              return;
            }
            await proposeMasterIdentity.mutateAsync({
              masterId: masterIdOfEditing ?? editingProduct.id,
              changes: identityChanges,
            });
            toast.info('Cambio de nombre compartido propuesto: quedará pendiente de aprobación del gobernador del catálogo');
          }
        } catch (identityErr) {
          const idMsg = identityErr instanceof Error ? identityErr.message : 'Error al actualizar la identidad compartida';
          const friendly = idMsg.includes('ERR_MASTER_NOT_FOUND')
            ? 'El producto maestro ya no existe en la organización.'
            : idMsg.includes('ERR_UNAUTHORIZED')
              ? 'Sin permiso para editar la identidad compartida (gobernador del catálogo).'
              : idMsg.includes('ERR_SKU_IMMUTABLE')
                ? 'El SKU es compartido e inmutable: no puede modificarse después de la creación del producto.'
                : getErrorMsg(identityErr);
          toast.error(friendly);
          return;
        }
      }
    }

    try {
      // build payload — include barcode/barcode_type explicitly so they persist
      // (HARDENING-CATALOG-EDIT: before these fields were not editable from the modal).
      // CATÁLOGO-IDENTIDAD (2026-11-12): el SKU NUNCA viaja en la actualización
      // local (inmutable tras la creación — el servidor lo bloquea fail-closed)
      // y el NOMBRE tampoco cuando el producto está VINCULADO al catálogo (la
      // identidad compartida del nombre ya se guardó arriba en el maestro; el
      // trigger de identidad coerciona la fila local al valor canónico).
      const editPayload = {
        id: editingProduct.id,
        ...(isLinkedProduct ? {} : { name: editForm.name }),
        category: editForm.category || null,
        // MISIÓN TIPO-DE-ARTÍCULO: persistir la naturaleza del artículo.
        is_service: editForm.is_service === true,
        // CP-OPERATIONAL-CLASS-001: persistir la clasificación operativa
        // (NULL = Sin clasificar — el usuario puede des-clasificar dejándola
        // sin selección; el histórico nunca cambia por sí solo).
        operational_class: editForm.operational_class ?? null,
        price: editForm.price,
        precio_empresa: editForm.precio_empresa || null,
        precio_empresa_currency: editForm.precio_empresa > 0 ? (editForm.precio_empresa_currency || editForm.price_currency || 'CUP') : null,
        cost_price: editForm.cost_price,
        unit_of_measure: editForm.unit_of_measure,
        description: editForm.description || null,
        price_currency: editForm.price_currency || 'CUP',
        // Vitrine config — always include so useUpdateProduct persists them
        visible_en_tienda: editForm.visible_en_tienda,
        price_visible: editForm.price_visible,
        stock_visible: editForm.stock_visible,
        on_promotion: editForm.on_promotion,
        // Only include barcode if user explicitly entered one.
        ...(editForm.barcode && editForm.barcode.trim() ? {
          barcode: editForm.barcode.trim(),
          barcode_type: editForm.barcode_type || 'EAN13',
        } : {}),
      };
      await updateProductMutation.mutateAsync(editPayload);

      // Upload image if selected
      if (editImage) {
        setIsUploadingEditImage(true);
        try {
          const compressed = await compressImage(editImage);
          const newFileName = await catalogService.uploadProductImage(editingProduct.id, compressed);
          toast.success('Imagen actualizada');

          // HARDENING-CATALOG-IMAGE: catalogService.uploadProductImage bypasses
          // our useUpdateProduct mutation, so the optimistic update didn't fire
          // for image_url. The internal UPDATE in uploadProductImage persisted
          // the new filename to the BD, but the React Query cache still has
          // the OLD image_url. We need to manually update the cache so the new
          // image appears immediately in cards/table views without a manual refresh.
          //
          // Each upload generates a unique filename (productId-uuid.ext), so
          // there's NO CDN/browser cache issue — the URL is genuinely new.
          const newPublicUrl = getSupabaseUrl('product-images', newFileName);
          const imagePatch = { image_url: newFileName, public_image_url: newPublicUrl };
          const patchProduct = (p: any) =>
            p && typeof p === 'object' && p.id === editingProduct.id
              ? { ...p, ...imagePatch }
              : p;

          // Update ['products', ...] queries (flat array)
          for (const [queryKey, data] of queryClient.getQueriesData({ queryKey: ['products'] })) {
            if (Array.isArray(data)) {
              queryClient.setQueryData(queryKey, data.map(patchProduct));
            }
          }
          // Update ['inventory', ...] queries (flat array)
          for (const [queryKey, data] of queryClient.getQueriesData({ queryKey: ['inventory'] })) {
            if (Array.isArray(data)) {
              queryClient.setQueryData(queryKey, data.map(patchProduct));
            }
          }
          // Update ['catalog-products-v2', ...] queries (nested: infinite has pages[], page has products[])
          for (const [queryKey, data] of queryClient.getQueriesData({ queryKey: ['catalog-products-v2'] })) {
            if (!data || typeof data !== 'object') continue;
            // Infinite mode: { pages: [{ products: [...] }, ...], pageParams: [...] }
            if (Array.isArray((data as any).pages)) {
              const newData = {
                ...(data as any),
                pages: (data as any).pages.map((page: any) =>
                  page && Array.isArray(page.products)
                    ? { ...page, products: page.products.map(patchProduct) }
                    : page
                ),
              };
              queryClient.setQueryData(queryKey, newData);
              continue;
            }
            // Page mode: { products: [...], total: N }
            if (Array.isArray((data as any).products)) {
              queryClient.setQueryData(queryKey, {
                ...(data as any),
                products: (data as any).products.map(patchProduct),
              });
              continue;
            }
          }
          // Also invalidate so any other open tabs/components refetch consistently
          queryClient.invalidateQueries({ queryKey: ['catalog-products-v2'] });
          queryClient.invalidateQueries({ queryKey: ['inventory'] });
          queryClient.invalidateQueries({ queryKey: ['products'] });
        } catch {
          toast.warning('No se pudo subir la imagen');
        } finally {
          setIsUploadingEditImage(false);
        }
      }

      toast.success('Producto actualizado con éxito');
      handleCloseEdit();
    } catch (err: unknown) {
      toast.error(getErrorMsg(err));
    }
  };

  // --- Variant CRUD ---
  const addEditVariant = () => {
    setEditVariants(prev => [...prev, { id: `new-${Date.now()}`, name: '', sku: '', price: 0, precio_empresa: 0, conversion_factor: 1, _isNew: true }]);
  };

  const removeEditVariant = (index: number) => {
    const v = editVariants[index];
    if (v._isNew) {
      setEditVariants(prev => prev.filter((_, i) => i !== index));
    } else {
      deleteVariantMutation.mutateAsync(v.id).catch(() => toast.error('Error al eliminar variante'));
      setEditVariants(prev => prev.filter((_, i) => i !== index));
    }
  };

  const saveEditVariant = async (index: number) => {
    const v = editVariants[index];
    if (!v.name || v.conversion_factor <= 0) {
      toast.error('Nombre y factor de conversión son obligatorios');
      return;
    }
    if (!editingProduct?.id) {
      toast.error('No hay producto seleccionado');
      return;
    }
    try {
      if (v._isNew) {
        await addVariantMutation.mutateAsync({
          product_id: editingProduct.id,
          name: v.name,
          sku: v.sku || null,
          price: v.price,
          precio_empresa: v.precio_empresa || null,
          conversion_factor: v.conversion_factor,
        });
        toast.success('Variante creada');
      } else {
        await updateVariantMutation.mutateAsync({
          id: v.id,
          name: v.name,
          sku: v.sku || null,
          price: v.price,
          precio_empresa: v.precio_empresa || null,
          conversion_factor: v.conversion_factor,
        });
        toast.success('Variante actualizada');
      }
    } catch {
      toast.error('Error al guardar variante');
    }
  };

  const updateEditVariant = (index: number, field: string, value: string | number) => {
    setEditVariants(prev => prev.map((v, i) => i === index ? { ...v, [field]: value } : v));
  };

  // --- Delete Product ---
  const handleOpenDelete = (product: Product) => {
    if (bloquearOperacionLocal(product)) return;
    setProductToDelete(product);
  };

  const handleCloseDelete = () => {
    setProductToDelete(null);
  };

  const handleConfirmDelete = async () => {
    if (!productToDelete?.id) return;
    try {
      await deleteProductMutation.mutateAsync(productToDelete.id);
      toast.success('Producto eliminado con éxito');
      handleCloseDelete();
    } catch (err: unknown) {
      toast.error(getErrorMsg(err));
    }
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* SearchBar + filtros modal (el botón Filtros se renderiza en CatalogHeader) */}
      <CatalogSearchAndFilters
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        categories={categories}
        selectedCategory=""
        selectedCategories={selectedCategories}
        onCategoryToggle={toggleCategory}
        onCategoryChange={(cat) => {
          setSelectedCategories(cat ? new Set([cat]) : new Set());
        }}
        showIncompleteOnly={showIncompleteOnly}
        incompleteCount={incompleteCount}
        filteredCount={filteredProducts.length}
        onClearIncomplete={() => setShowIncompleteOnly(false)}
        fcFilter={fcFilter}
        onFCFilterChange={setFcFilter}
        fcVigenteCount={fcVigenteCount}
        fcPendienteCount={fcPendienteCount}
        fcSinFCCount={fcSinFCCount}
        fcCoverage={fcCoverage.total > 0 ? fcCoverage : undefined}
        stockFilter={stockFilter}
        onStockFilterChange={setStockFilter}
        activeFilter={activeFilter}
        onActiveFilterChange={setActiveFilter}
        onToggleIncomplete={() => setShowIncompleteOnly(prev => !prev)}
        filtersOpen={catalogFiltersOpen}
        onFiltersOpenChange={setCatalogFiltersOpen}
      />

      {/* CP-CATÁLOGO MAESTRO (PR 4): acceso al catálogo de la organización */}
      <div className="flex justify-end">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setIsMasterCatalogModalOpen(true)}
          aria-label="Abrir catálogo de la organización"
        >
          <Building2 className="h-4 w-4 mr-1.5" />
          Catálogo de la organización
        </Button>
      </div>

      {/* Header Row — Filtros button + ViewSwitcher en la misma línea */}
      <CatalogHeader
        totalCount={totalCount}
        incompleteCount={incompleteCount}
        showIncompleteOnly={showIncompleteOnly}
        onToggleIncomplete={() => setShowIncompleteOnly(prev => !prev)}
        onExport={handleExportExcel}
        onImport={handleOpenImport}
        onBulkPrice={() => setIsBulkPriceOpen(true)}
        layoutMode={layoutMode}
        onLayoutChange={setLayoutMode}
        onCreateProduct={handleOpenCreate}
        pageSize={pageSize}
        onPageSizeChange={setPageSize}
        savedFilters={savedFilters}
        onSaveFilter={saveCurrentFilter}
        onApplyFilter={(name) => {
          const filter = savedFilters.find(f => f.name === name);
          if (filter) applySavedFilter(filter);
        }}
        onDeleteFilter={deleteSavedFilter}
        onOpenFilters={() => setCatalogFiltersOpen(true)}
        activeFilterCount={
          (stockFilter !== 'all' ? 1 : 0) +
          (selectedCategories?.size || 0) +
          (activeFilter !== 'all' ? 1 : 0) +
          (showIncompleteOnly ? 1 : 0) +
          (fcFilter !== 'all' ? 1 : 0)
        }
      />

      {/* Product Grid / Table */}
      <CatalogProductGrid
        layoutMode={layoutMode}
        products={filteredProducts}
        isLoading={v2IsLoading}
        error={v2Error as Error | null}
        onRetry={layoutMode === 'grid' ? (catalogInfinite.refetch as () => void) : (catalogPage.refetch as () => void)}
        hasActiveFilters={hasActiveCatalogFilters}
        onClearFilters={handleClearCatalogFilters}
        selectedIds={selectedIds}
        isAllSelected={isAllSelected}
        onToggleSelect={toggleSelect}
        onToggleSelectAll={toggleSelectAll}
        onClone={handleCloneProduct}
        onEdit={handleOpenEdit}
        onToggleActive={handleToggleActive}
        onDelete={handleOpenDelete}
        onImageClick={(p) => {
          // GESTIÓN-MAESTRO (2026-11-11): filas solo-maestro → edición de
          // identidad compartida (el visor local requiriría una fila local y
          // dejaría archivos huérfanos; el id listado ES el del maestro).
          if (p.source === 'master') { handleEditIdentity(p); return; }
          setViewerProduct(p);
        }}
        onActivate={handleActivateMaster}
        activatingMasterId={activatingMasterId}
        onEditIdentity={handleEditIdentity}
        fcStatusMap={fcStatusMap}
        fcResolutionMap={fcResolutionMap}
        onViewFC={handleViewFC}
        storeId={user?.activeStoreId}
        // CM-2.4: Sort props
        sortKey={sortKey}
        sortDir={sortDir}
        onSort={handleSort}
      />

      {/* Bulk Selection Bar */}
      <BulkSelectionBar
        selectedCount={selectedIds.size}
        onBulkPrice={() => setIsBulkPriceOpen(true)}
        onBulkDeactivate={handleBulkDeactivate}
        onCancel={() => setSelectedIds(new Set())}
        onBulkGenerateFC={handleBulkGenerateFC}
        onBulkDelete={requestBulkDelete}
        onBulkActivate={handleBulkActivate}
        // CM-4.6 + CM-4.7: Bulk asignar categoría + visibilidad
        onBulkAssignCategory={handleBulkAssignCategory}
        onBulkToggleVisibility={handleBulkToggleVisibility}
        categories={categories}
      />

      {/* v2: Pagination — different per mode */}
      {layoutMode === 'grid' ? (
        // Infinite scroll (cards): Load More button + IntersectionObserver sentinel
        <>
          {infiniteHasNextPage && (
            <div ref={loadMoreRef} className="flex justify-center pt-4">
              <SecondaryButton
                label={infiniteIsFetchingNextPage ? 'Cargando más productos...' : `Cargar más (${v2TotalCount - products.length} restantes)`}
                icon={ChevronDown}
                onClick={() => infiniteFetchNextPage()}
                disabled={infiniteIsFetchingNextPage}
              />
            </div>
          )}
          {!infiniteHasNextPage && products.length > 0 && (
            <div className="flex justify-center pt-4 text-xs text-muted-foreground">
              Has llegado al final del catálogo ({products.length} productos)
            </div>
          )}
        </>
      ) : (
        // Traditional pagination (table): Anterior/Siguiente + Página X de Y
        <TablePagination
          page={tablePage}
          pageSize={pageSize}
          totalCount={v2TotalCount}
          isLoading={catalogPage.isLoading || catalogPage.isFetching}
          onPageChange={setTablePage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setTablePage(1); // reset to page 1 on size change
          }}
        />
      )}

      {/* Edit Product Modal */}
      <EditProductModal
        product={editingProduct}
        onClose={handleCloseEdit}
        onSave={handleSaveEdit}
        isSaving={updateProductMutation.isPending}
        isUploadingImage={isUploadingEditImage}
        editForm={editForm}
        onFormChange={setEditForm}
        editImagePreview={editImagePreview}
        editImage={editImage}
        onImageSelect={handleEditImageSelect}
        onRemoveImage={removeEditImage}
        editVariants={editVariants}
        onVariantsChange={setEditVariants}
        showVariants={showEditVariants}
        onToggleVariants={() => setShowEditVariants(prev => !prev)}
        onSaveVariant={saveEditVariant}
        onRemoveVariant={removeEditVariant}
        onAddVariant={addEditVariant}
        onUpdateVariant={updateEditVariant}
        fcStatus={editingProduct ? getFCStatus(editingProduct.id) : undefined}
        storeId={user?.activeStoreId}
        isGovernorForIdentity={isCatalogGovernor}
        onViewFC={editingProduct ? () => {
          const info = fcInfoMap.get(editingProduct.id);
          if (info) handleViewFC(editingProduct, info.resolution);
        } : undefined}
      />

      {/* Product Image Viewer Modal — clic directo en la imagen del catálogo */}
      <ProductImageViewerModal
        product={viewerProduct}
        open={!!viewerProduct}
        onClose={() => setViewerProduct(null)}
        onImageChanged={invalidateAndRefetch}
      />

      {/* GESTIÓN-MAESTRO (2026-11-11): edición de identidad compartida
          (imagen + descripción del registro maestro) — desde la propia
          pestaña «Catálogo» y desde el modal «Catálogo de la organización». */}
      <MasterIdentityEditModal
        product={identityProduct}
        open={!!identityProduct}
        onClose={() => setIdentityProduct(null)}
        storeId={user?.activeStoreId ?? null}
        isGovernor={isCatalogGovernor}
      />

      {/* Delete Confirmation Dialog */}
      <DeleteProductDialog
        product={productToDelete}
        onClose={handleCloseDelete}
        onConfirm={handleConfirmDelete}
        isPending={deleteProductMutation.isPending}
      />

      {/* F3-B6: confirmación de borrado masivo con AlertDialog canónico (antes confirm nativo) */}
      <AlertDialog open={!!bulkDeleteInfo} onOpenChange={(open) => { if (!open) setBulkDeleteInfo(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar {bulkDeleteInfo?.count} producto(s)?</AlertDialogTitle>
            <AlertDialogDescription>
              Esta acción es <strong>irreversible</strong>. Los productos seleccionados se eliminarán permanentemente del catálogo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteProductMutation.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleBulkDelete}
              disabled={deleteProductMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteProductMutation.isPending ? 'Eliminando...' : 'Eliminar todo'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Excel Import Dialog */}
      <CatalogImportDialog open={isImportDialogOpen} onOpenChange={(open) => { if (!open) handleCloseImport(); }} onImportSuccess={invalidateAndRefetch} />

      {/* Bulk Price Increment Modal */}
      <BulkPriceIncrementModal
        open={isBulkPriceOpen}
        onOpenChange={setIsBulkPriceOpen}
        products={products}
        categories={categories}
        selectedIds={Array.from(selectedIds)}
        // CM-3.4: Pasar totalCount y storeId para que el modal sepa cuántos productos hay realmente
        totalProductCount={totalCount}
        storeId={user?.activeStoreId}
      />

      {/* FC Preview Modal */}
      {fcPreviewProduct && (
        <FCPreviewModal
          open={fcPreviewOpen}
          onClose={handleFcPreviewClose}
          productId={fcPreviewProduct.id}
          productName={fcPreviewProduct.name}
          storeId={fcPreviewProduct.store_id ?? user?.activeStoreId ?? ''}
          fcStatus={fcPreviewStatus}
          costSheetId={(() => {
            const info = fcInfoMap.get(fcPreviewProduct.id);
            if (info?.resolution.status === 'existing') return info.resolution.costSheet.id;
            return null;
          })()}
          currentTemplateId={(() => {
            const info = fcInfoMap.get(fcPreviewProduct.id);
            if (info?.resolution.status === 'existing') return info.resolution.costSheet.template_id;
            return null;
          })()}
        />
      )}
    </div>
  );
}
