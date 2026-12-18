'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { BaseModal } from "@/components/ui/BaseModal";
import { PrimaryButton, SecondaryButton } from '@/components/ui/atomic';
import { useUIStore, useAuthStore } from '@/store';
import { useCreateProduct, useAddVariant } from '@/hooks/api/useProducts';
import { catalogService } from '@/services/catalog-service';
import { toast } from 'sonner';
import { Camera, ImagePlus, X, Upload, Loader2, Package, Plus, Trash2, Info, Wrench } from 'lucide-react';
import { compressImage, validateImageFile } from '@/lib/image-compress';
import { generateEAN13FromSKU } from '@/lib/barcode-utils';
import { findMasterBySku, useActivateMasterProduct, useCatalogStoreLink, useCreateMasterProduct } from '@/hooks/api/useMasterCatalog';
import { useDialogs } from '@/components/ui/dialogs';
import { apiFetch } from '@/lib/api-fetch';
import type { ProductOperationalClass } from '@/types';
import { OPERATIONAL_CLASS_OPTIONS, operationalClassLabel } from '@/lib/product-operational-class';

interface VariantForm {
  name: string;
  sku: string;
  price: number;
  conversion_factor: number;
}

export const CreateProductModal = () => {
  // CP-UX-FINAL-POLISH-003 §3.1: sistema unificado de diálogos (sin confirm() nativo).
  const dialogs = useDialogs();
  const { isCreateProductModalOpen, setIsCreateProductModalOpen, initialProductName, setInitialProductName } = useUIStore();
  const { user } = useAuthStore();
  const createProductMutation = useCreateProduct();
  const activateMaster = useActivateMasterProduct(user?.activeStoreId || null);
  const addVariantMutation = useAddVariant();
  // CP-CAT-MAESTRO-002 (§4.3): en tienda conectada, el alta con SKU nuevo crea
  // identidad compartida (maestro) + vínculo local en una sola RPC certificada.
  const catalogLink = useCatalogStoreLink(isCreateProductModalOpen ? user?.activeStoreId ?? null : null);
  const createMasterProduct = useCreateMasterProduct(user?.activeStoreId || null);
  const storeConnected = catalogLink.data?.status === 'connected';

  const initialFormState = {
    name: '',
    sku: '',
    category: '',
    // MISIÓN TIPO-DE-ARTÍCULO (2026-10-19): naturaleza del artículo.
    // false = producto físico (default de la BD: products.is_service BOOLEAN
    // NOT NULL DEFAULT FALSE); true = servicio intangible sin existencias.
    is_service: false,
    // CP-OPERATIONAL-CLASS-001: OBLIGATORIA en el alta desde la interfaz
    // CP-PRODUCT-COMMISSION-001 TAREA 1.1: Venta PRESELECCIONADA desde la
    // primera apertura (obligatoria); el usuario puede cambiarla antes de
    // guardar y lo elegido se persiste exacto. La BD además protege con
    // NOT NULL + DEFAULT 'venta' (migración 20261110090000).
    operational_class: 'venta' as ProductOperationalClass,
    price: 0,
    cost_price: 0,
    barcode: '',
    barcode_type: 'EAN13' as string,
    unit_of_measure: 'unidad',
    description: '',
    price_currency: 'CUP' as string,
  };

  const [form, setForm] = useState(initialFormState);
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);

  // CM-2.1: Cargar categorías existentes para autocompletado (datalist)
  const [existingCategories, setExistingCategories] = useState<string[]>([]);
  useEffect(() => {
    if (!isCreateProductModalOpen || !user?.activeStoreId) return;
    // PILOT-007: categorías por la puerta GET /api/catalog/products/categories.
    apiFetch<{ categories: string[] }>(
      `/api/catalog/products/categories?storeId=${encodeURIComponent(user.activeStoreId)}`,
    )
      .then(({ categories }) => {
        if (categories) {
          setExistingCategories(categories);
        }
      })
      .catch(() => {
        // No bloquea el alta: el datalist de categorías queda vacío (mismo
        // comportamiento de resiliencia que el flujo anterior).
      });
  }, [isCreateProductModalOpen, user?.activeStoreId]);
  const [compressedSize, setCompressedSize] = useState<number | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [showVariants, setShowVariants] = useState(false);
  const [variants, setVariants] = useState<VariantForm[]>([]);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isCreateProductModalOpen && initialProductName) {
      requestAnimationFrame(() => {
        setForm(prev => ({ ...prev, name: initialProductName }));
      });
    }
  }, [isCreateProductModalOpen, initialProductName]);

  // Cleanup image preview URL on unmount
  useEffect(() => {
    return () => {
      if (imagePreview) URL.revokeObjectURL(imagePreview);
    };
  }, [imagePreview]);

  const handleClose = () => {
    setIsCreateProductModalOpen(false);
    setInitialProductName('');
    setForm(initialFormState);
    setSelectedImage(null);
    setImagePreview(null);
    setCompressedSize(null);
    setShowVariants(false);
    setVariants([]);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (galleryInputRef.current) galleryInputRef.current.value = '';
  };

  const handleImageSelect = useCallback(async (file: File) => {
    // Use shared validation — accept up to 10MB (will be compressed)
    const validationError = validateImageFile(file, 10);
    if (validationError) {
      toast.error(validationError);
      return;
    }

    setSelectedImage(file);

    // Generate preview from original
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    const previewUrl = URL.createObjectURL(file);
    setImagePreview(previewUrl);

    // Pre-compress and cache result to avoid double compression on save
    try {
      const compressed = await compressImage(file);
      const savings = ((1 - compressed.size / file.size) * 100).toFixed(0);
      // Store the compressed file directly — reuse on save (no double compression)
      setSelectedImage(compressed);
      setCompressedSize(compressed.size);
      toast.success(`Imagen optimizada: ${(file.size / 1024).toFixed(0)} KB → ${(compressed.size / 1024).toFixed(0)} KB (${savings}% reducción)`);
    } catch (err: unknown) {
      // Keep original if compression fails validation (e.g., too small dimensions)
      setSelectedImage(file);
      toast.warning((err instanceof Error ? err.message : '') || 'No se pudo optimizar la imagen. Se guardará tal cual.');
    }
  }, [imagePreview]);

  const handleCameraCapture = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleImageSelect(file);
  }, [handleImageSelect]);

  const handleGallerySelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleImageSelect(file);
  }, [handleImageSelect]);

  const removeImage = useCallback(() => {
    setSelectedImage(null);
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImagePreview(null);
    setCompressedSize(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (galleryInputRef.current) galleryInputRef.current.value = '';
  }, [imagePreview]);

  // ---- Variant Management ----
  const addVariant = () => {
    setVariants(prev => [...prev, { name: '', sku: '', price: 0, conversion_factor: 1 }]);
  };

  const removeVariant = (index: number) => {
    setVariants(prev => prev.filter((_, i) => i !== index));
  };

  const updateVariant = (index: number, field: keyof VariantForm, value: string | number) => {
    setVariants(prev => prev.map((v, i) => i === index ? { ...v, [field]: value } : v));
  };

  const handleCreate = async () => {
    if (!form.name?.trim()) {
      toast.error('El nombre es obligatorio');
      return;
    }
    if (form.name.length > 150) {
      toast.error('El nombre no debe superar los 150 caracteres');
      return;
    }
    if (!form.sku?.trim()) {
      toast.error('El SKU es obligatorio');
      return;
    }
    if (form.sku.length > 50) {
      toast.error('El SKU no debe superar los 50 caracteres');
      return;
    }
    if (form.price < 0) {
      toast.error('El precio no puede ser negativo');
      return;
    }
    if (form.cost_price < 0) {
      toast.error('El costo no puede ser negativo');
      return;
    }
    if (!user?.activeStoreId) {
      toast.error('No hay una tienda activa seleccionada');
      return;
    }
    // CP-OPERATIONAL-CLASS-001 (misión §2): los NUEVOS registros creados desde
    // la interfaz requieren clasificación operativa antes de confirmar el
    // guardado. Las importaciones y procesos automáticos NO se bloquean: sus
    // registros quedan «Sin clasificar» (NULL), jamás con un valor inventado.
    if (!form.operational_class) {
      toast.error('La clasificación operativa es obligatoria: elige Venta, Insumo, Activo Fijo o Útil/Herramienta.');
      return;
    }

    // Validate variants
    const validVariants = variants.filter(v => v.name && v.conversion_factor > 0);
    if (variants.length > 0 && validVariants.length === 0) {
      toast.error('Las variantes agregadas necesitan nombre y factor de conversión');
      return;
    }

    try {
      // CP-CATÁLOGO MAESTRO (misión §10.1): dedup ANTES de insertar. Si la
      // tienda está conectada y el SKU ya existe en el catálogo de la
      // organización, se ofrece activar el producto existente (fila local con
      // los valores de esta pantalla como defaults comerciales) en lugar de
      // crear una identidad duplicada. Fail-open: sin conexión al catálogo el
      // alta manual continúa (la unicidad real la garantiza la BD).
      const master = await findMasterBySku(user.activeStoreId, form.sku);
      if (master) {
        if (master.activated) {
          toast.error(`El SKU ${master.sku} ya existe en esta tienda como producto vinculado al catálogo.`);
          return;
        }
        // CP-UX-FINAL-POLISH-003 §3.1: confirmación propia (antes window.confirm() nativo).
        const aceptar = await dialogs.confirm({
          title: 'El SKU ya existe en el catálogo',
          message:
            `El SKU «${master.sku}» ya existe en el catálogo de la organización como «${master.name}».\n\n` +
            '¿Activarlo en esta tienda? Se creará el producto local vinculado con el nombre del catálogo ' +
            'y los valores de esta pantalla (precio/costo) como valores propios; existencia 0 y sin movimientos.\n\n' +
            'Cancelar: no se creará nada.',
          variant: 'default',
        });
        if (!aceptar) return;
        // CP-OPERATIONAL-CLASS-002 §6: la clasificación elegida viaja EN el
        // RPC (p_operational_class): se persiste en la MISMA TRANSACCIÓN que
        // crea la fila local (y corrige el caso already_active). Un fallo del
        // RPC cancela TODO y llega al catch general — sin éxito falso.
        await activateMaster.mutateAsync({
          masterId: master.id,
          operationalClass: form.operational_class,
        });
        toast.success(`Producto del catálogo activado en esta tienda (existencia 0, sin movimientos).`);
        handleClose();
        return;
      }

      // 1. Crear producto
      // CP-CAT-MAESTRO-002 (§4.3): si la tienda está conectada al catálogo de la
      // organización, el alta crea la identidad compartida UNA VEZ (create_master_
      // product) y la fila local de esta tienda con los valores de esta pantalla.
      // Si no está conectada (o la verificación no resolvió), se usa el flujo local
      // histórico — fail-open, la unicidad real la garantiza la BD.
      let productId: string | undefined;
      if (storeConnected) {
        const res = await createMasterProduct.mutateAsync({
          sku: form.sku,
          name: form.name,
          description: form.description || null,
          barcode: form.barcode || null,
          barcode_type: form.barcode ? 'CODE128' : null,
          unit_of_measure: form.unit_of_measure || 'unidad',
          is_service: form.is_service === true,
          // CP-OPERATIONAL-CLASS-002 §6: la clasificación se persiste EN LA
          // MISMA TRANSACCIÓN del RPC (p_operational_class). Éxito del RPC ⇒
          // fila local creada CON clasificación; fallo ⇒ nada se crea y el
          // error llega al toast general (sin éxito falso ni warnings
          // contradictorios). Recuperación siempre disponible desde
          // «Información del producto».
          operational_class: form.operational_class,
          local: {
            price: form.price || 0,
            price_currency: form.price_currency || 'CUP',
            cost_price: form.cost_price || 0,
            min_stock: 1,
            category: form.category || '',
            supplier: '',
          },
        });
        productId = res.product_id;
      } else {
        const result = await createProductMutation.mutateAsync({
          ...form,
          // MISIÓN TIPO-DE-ARTÍCULO: persistir la naturaleza del artículo.
          is_service: form.is_service === true,
          barcode: form.barcode ? form.barcode : generateEAN13FromSKU(form.sku),
          barcode_type: form.barcode ? 'CODE128' : 'EAN13',
          store_id: user.activeStoreId
        });
        productId = (result as any)?.id;
      }
      if (!productId) throw new Error('No se recibió ID del producto creado');

      // 2. Create variants in parallel
      if (validVariants.length > 0) {
        const variantPromises = validVariants.map(v =>
          addVariantMutation.mutateAsync({
            product_id: productId,
            name: v.name,
            sku: v.sku || null,
            price: v.price,
            conversion_factor: v.conversion_factor,
          }).catch(err => {
            console.error(`Error creating variant "${v.name}":`, err);
            toast.warning(`Variante "${v.name}" no se pudo crear`);
            return null;
          })
        );
        await Promise.all(variantPromises);
      }

      // 3. Upload image (already compressed during selection — no double compression)
      if (selectedImage) {
        setIsUploadingImage(true);
        try {
          await catalogService.uploadProductImage(productId, selectedImage);
          const vCount = validVariants.length > 0 ? ` con ${validVariants.length} variante(s)` : '';
          toast.success(`Producto creado con imagen${vCount}`);
        } catch (imgError: unknown) {
          console.error('Error uploading image:', imgError);
          toast.warning('Producto creado, pero la imagen no se pudo subir.');
        } finally {
          setIsUploadingImage(false);
        }
      } else {
        const vCount = validVariants.length > 0 ? ` con ${validVariants.length} variante(s)` : '';
        toast.success(storeConnected
          ? `Producto creado en el catálogo de la organización y vinculado a esta tienda${vCount}`
          : `Producto creado con éxito${vCount}`);
      }
      handleClose();
    } catch (error: any) {
      // FIX-ERROR-HANDLING (2026-07-06): traducir errores crudos de Postgres/Supabase
      // a mensajes amigables en español.
      const rawMsg = error?.message || (error instanceof Error ? error.message : 'Error al crear producto');
      const lowMsg = rawMsg.toLowerCase();
      let friendlyMsg = rawMsg;
      if (lowMsg.includes('duplicate key') || lowMsg.includes('unique constraint') || lowMsg.includes('23505')) {
        friendlyMsg = 'Ya existe un producto con ese SKU en esta tienda. Usa un SKU diferente o genera uno automáticamente.';
      } else if (lowMsg.includes('ERR_MASTER_SKU_EXISTS')) {
        // CP-CAT-MAESTRO-002 (§8.1): carrera de alta — otra tienda creó el mismo
        // SKU de forma simultánea. Salida segura: actualizar y activar/vincular.
        friendlyMsg = 'Otra tienda acaba de crear ese SKU en el catálogo de la organización. Actualiza la página y actívalo desde «Catálogo de la organización».';
      } else if (lowMsg.includes('ERR_STORE_NOT_CONNECTED')) {
        friendlyMsg = 'La tienda dejó de estar conectada al catálogo. Actualiza la página e inténtalo de nuevo.';
      } else if (lowMsg.includes('ERR_BARCODE_EXISTS')) {
        friendlyMsg = 'Ya existe un producto con ese código de barras en la organización.';
      } else if (lowMsg.includes('row-level security') || lowMsg.includes('42501') || lowMsg.includes('rls')) {
        friendlyMsg = 'No tienes permisos para crear productos en esta tienda. Si crees que es un error, cierra sesión, vuelve a iniciarla e inténtalo de nuevo.';
      } else if (lowMsg.includes('no se pudo verificar la tienda activa')) {
        // StoreTenantResolutionError (FIX CP-CAT-004): sesión o permisos de tienda
        friendlyMsg = rawMsg;
      } else if (lowMsg.includes('margin') || lowMsg.includes('precio de venta no puede ser menor')) {
        friendlyMsg = 'El precio de venta no puede ser menor que el costo (margen negativo).';
      } else if (lowMsg.includes('22p02') || lowMsg.includes('invalid input syntax for type uuid')) {
        friendlyMsg = 'Datos inválidos: hay un identificador de tienda o producto mal formado. Recarga la página e inténtalo de nuevo.';
      } else if (lowMsg.includes('23503') || lowMsg.includes('violates foreign key constraint')) {
        friendlyMsg = 'La tienda indicada no existe o no es válida. Selecciona de nuevo la tienda activa e inténtalo de nuevo.';
      } else if (lowMsg.includes('network') || lowMsg.includes('fetch')) {
        friendlyMsg = 'Error de conexión. Verifica tu internet e intenta de nuevo.';
      }
      toast.error(friendlyMsg);
    }
  };

  return (
    <BaseModal
      open={isCreateProductModalOpen}
      onOpenChange={handleClose}
      title="Nuevo Producto"
      maxWidth="sm:max-w-lg"
      footer={
        <>
          <SecondaryButton onClick={handleClose} label="Cancelar" className="flex-1" />
          <PrimaryButton
            onClick={handleCreate}
            label={createProductMutation.isPending || isUploadingImage ? "Guardando..." : "Crear Producto"}
            disabled={createProductMutation.isPending || isUploadingImage}
            className="flex-1"
          />
        </>
      }
    >
        <div className="space-y-4">

          {/* Image Section */}
          <div className="space-y-1.5">
            <label className="text-xs font-black uppercase tracking-widest ml-1">Imagen del Producto</label>
            {imagePreview ? (
              <div className="relative group rounded-xl border border-border overflow-hidden bg-muted/10">
                <img
                  src={imagePreview}
                  alt="Vista previa del producto"
                  className="w-full h-40 object-cover"
                />
                <button
                  type="button"
                  onClick={removeImage}
                  className="absolute top-2 right-2 w-7 h-7 rounded-full bg-destructive text-destructive-foreground flex items-center justify-center shadow-lg opacity-80 hover:opacity-100 transition-opacity"
                  aria-label="Eliminar imagen"
                >
                  <X className="w-4 h-4" />
                </button>
                <div className="absolute bottom-2 left-2 flex gap-2">
                  <span className="px-2 py-1 bg-black/60 rounded-lg text-[10px] text-white font-semibold">
                    Original: {((selectedImage as any).size / 1024).toFixed(0)} KB
                  </span>
                  {compressedSize && (
                    <span className="px-2 py-1 bg-success/80 rounded-lg text-[10px] text-foreground font-semibold">
                      Optimizada: {(compressedSize / 1024).toFixed(0)} KB
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl border-2 border-dashed border-border hover:border-primary/50 hover:bg-primary/5 transition-all"
                  aria-label="Tomar foto con cámara"
                >
                  <Camera className="w-4 h-4 text-primary" />
                  <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Cámara</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl border-2 border-dashed border-border hover:border-primary/50 hover:bg-primary/5 transition-all"
                  aria-label="Seleccionar de galería"
                >
                  <ImagePlus className="w-4 h-4 text-primary" />
                  <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Galería</span>
                </button>
              </div>
            )}

            <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" onChange={handleCameraCapture} className="hidden" aria-hidden="true" />
            <input ref={galleryInputRef} type="file" accept="image/*" onChange={handleGallerySelect} className="hidden" aria-hidden="true" />
            <p className="text-[10px] text-muted-foreground italic ml-1">
              Máx. 10 MB. Se optimiza automáticamente a WebP (máx. 1024px, &lt; 200 KB, mín. 100×100px).
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="product-name" className="text-xs font-black uppercase tracking-widest ml-1">Nombre</label>
            <input
              id="product-name"
              type="text"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              aria-label="Nombre del producto"
              className="neu-input w-full font-bold"
              placeholder="Ej: Camiseta Algodón"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="product-sku" className="text-xs font-black uppercase tracking-widest ml-1 flex justify-between">
                <span>SKU</span>
                {/* CM-4.4: Botón para autogenerar SKU secuencial */}
                <button
                  type="button"
                  onClick={async () => {
                    if (!user?.activeStoreId) return;
                    // Generar SKU secuencial: contar productos existentes + 1
                    try {
                      // PILOT-007: contador por la puerta GET /api/catalog/products/count.
                      const { count } = await apiFetch<{ count: number }>(
                        `/api/catalog/products/count?storeId=${encodeURIComponent(user.activeStoreId)}`,
                      );
                      const nextNum = (count ?? 0) + 1;
                      // Formato: PROD-0001, PROD-0002, etc.
                      const generatedSku = `PROD-${String(nextNum).padStart(4, '0')}`;
                      setForm({ ...form, sku: generatedSku });
                      toast.success(`SKU generado: ${generatedSku}`);
                    } catch {
                      toast.error('No se pudo generar SKU');
                    }
                  }}
                  className="text-xs text-primary hover:underline italic"
                >
                  ↻ Auto-generar
                </button>
              </label>
              <input
                id="product-sku"
                type="text"
                aria-label="SKU del producto"
                value={form.sku}
                onChange={(e) => setForm({ ...form, sku: e.target.value })}
                className="neu-input w-full"
                placeholder="SKU-001 o clic en Auto-generar"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="product-barcode" className="text-xs font-black uppercase tracking-widest ml-1 flex justify-between">
                <span>Código Barras</span>
                <button
                  type="button"
                  onClick={() => {
                    // FIX-BARCODE-AUTO (2026-07-06): botón para autogenerar barcode EAN-13
                    const sku = form.sku?.trim();
                    if (!sku) {
                      toast.error('Primero ingresa o auto-genera el SKU');
                      return;
                    }
                    const generated = generateEAN13FromSKU(sku);
                    setForm({ ...form, barcode: generated, barcode_type: 'EAN13' });
                    toast.success(`Código de barras generado: ${generated}`);
                  }}
                  className="text-xs text-primary hover:underline italic font-bold"
                >
                  ↻ Auto-generar
                </button>
              </label>
              <input
                id="product-barcode"
                type="text"
                aria-label="Código de barras del producto"
                value={form.barcode}
                onChange={(e) => setForm({ ...form, barcode: e.target.value, barcode_type: e.target.value ? 'CODE128' : 'EAN13' })}
                className="neu-input w-full"
                placeholder="Auto desde SKU al guardar"
              />
              <p className="text-[10px] text-muted-foreground italic ml-1">Si lo dejas vacío, se genera automáticamente al guardar.</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="product-category" className="text-xs font-black uppercase tracking-widest ml-1">Categoría</label>
              {/* CM-2.1: Autocompletado de categorías con datalist */}
              <input
                id="product-category"
                type="text"
                list="product-categories-list"
                aria-label="Categoría del producto"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="neu-input w-full"
                placeholder="Ropa"
              />
              <datalist id="product-categories-list">
                {existingCategories.map(cat => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="product-unit" className="text-xs font-black uppercase tracking-widest ml-1">Unidad</label>
              <select
                id="product-unit"
                aria-label="Unidad de medida base"
                value={form.unit_of_measure}
                onChange={(e) => setForm({ ...form, unit_of_measure: e.target.value })}
                className="neu-input w-full"
              >
                <option value="unidad">Unidad</option>
                <option value="kg">Kilogramo</option>
                <option value="g">Gramo</option>
                <option value="l">Litro</option>
                <option value="ml">Mililitro</option>
                <option value="m">Metro</option>
                <option value="m2">Metro²</option>
                <option value="m3">Metro³</option>
                <option value="caja">Caja</option>
                <option value="paquete">Paquete</option>
                <option value="bolsa">Bolsa</option>
              </select>
            </div>
          </div>

          {/* ── MISIÓN TIPO-DE-ARTÍCULO (2026-10-19): selector de naturaleza ── */}
          <div className="space-y-1.5">
            <label className="text-xs font-black uppercase tracking-widest ml-1">Tipo de artículo</label>
            <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Tipo de artículo">
              <button
                type="button"
                role="radio"
                aria-checked={!form.is_service}
                onClick={() => setForm({ ...form, is_service: false })}
                className={`flex items-center gap-2.5 p-3 rounded-xl border-2 transition-all text-left ${
                  !form.is_service
                    ? 'border-primary bg-primary/5 shadow-sm'
                    : 'border-border bg-card hover:border-primary/40'
                }`}
              >
                <Package className={`w-5 h-5 shrink-0 ${!form.is_service ? 'text-primary' : 'text-muted-foreground'}`} />
                <div className="min-w-0">
                  <div className="text-xs font-black uppercase tracking-tight">Producto físico</div>
                  <div className="text-[10px] text-muted-foreground leading-tight">Controla existencias: valida y descuenta stock al vender</div>
                </div>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={form.is_service === true}
                onClick={() => setForm({ ...form, is_service: true })}
                className={`flex items-center gap-2.5 p-3 rounded-xl border-2 transition-all text-left ${
                  form.is_service
                    ? 'border-primary bg-primary/5 shadow-sm'
                    : 'border-border bg-card hover:border-primary/40'
                }`}
              >
                <Wrench className={`w-5 h-5 shrink-0 ${form.is_service ? 'text-primary' : 'text-muted-foreground'}`} />
                <div className="min-w-0">
                  <div className="text-xs font-black uppercase tracking-tight">Servicio</div>
                  <div className="text-[10px] text-muted-foreground leading-tight">Intangible: se vende sin existencias propias</div>
                </div>
              </button>
            </div>
            <p className="text-[10px] text-muted-foreground italic ml-1">
              La categoría comercial es independiente: una categoría «Servicios» NO convierte un producto físico en servicio.
            </p>
          </div>

          {/* ── CP-OPERATIONAL-CLASS-001: Clasificación operativa (obligatoria
              en el alta; informativa: no cambia contabilidad, impuestos ni
              reglas de venta). Independiente del tipo físico/servicio. ── */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 ml-1">
              <label className="text-xs font-black uppercase tracking-widest ml-1">Clasificación operativa <span className="text-red-500">*</span></label>
              <span
                aria-live="polite"
                data-testid="operational-class-current"
                className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                  form.operational_class
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-border bg-muted/40 text-muted-foreground'
                }`}
              >
                {form.operational_class ? operationalClassLabel(form.operational_class) : 'Sin clasificar'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Clasificación operativa">
              {OPERATIONAL_CLASS_OPTIONS.map((opt) => {
                const selected = form.operational_class === opt.value;
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-testid={`operational-class-${opt.value}`}
                    onClick={() => setForm({ ...form, operational_class: opt.value })}
                    className={`flex flex-col items-center gap-1.5 p-2.5 rounded-xl border-2 transition-all text-center ${
                      selected
                        ? 'border-primary bg-primary/5 shadow-sm'
                        : 'border-border bg-card hover:border-primary/40'
                    }`}
                  >
                    <Icon className={`w-5 h-5 shrink-0 ${selected ? 'text-primary' : 'text-muted-foreground'}`} />
                    <div className="min-w-0">
                      <div className="text-xs font-black uppercase tracking-tight">{opt.label}</div>
                      <div className="text-[10px] text-muted-foreground leading-tight">{opt.helper}</div>
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="text-[10px] text-muted-foreground italic ml-1">
              Obligatoria para nuevos productos. Clasificación informativa: no cambia contabilidad, impuestos ni reglas de venta.
            </p>
          </div>

          {/* CATALOG-MODALS-PILOT-001: Costo y Precio apilados en móvil estrecho
              (grid-cols-2 dejaba columnas de ~111px a 320px e imposibilitaba la
              fila precio+moneda); lado a lado desde sm (≥640px) como antes. */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="product-cost" className="text-xs font-black uppercase tracking-widest ml-1 flex justify-between">
                 <span>Costo</span>
                 <span className="text-xs text-primary/70 italic">Por unidad base</span>
              </label>
              <input
                id="product-cost"
                type="number"
                aria-label="Costo del producto por unidad base"
                value={form.cost_price || ''}
                onChange={(e) => setForm({ ...form, cost_price: parseFloat(e.target.value) || 0 })}
                className="neu-input w-full font-bold text-primary"
                placeholder="0.00"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="product-price" className="text-xs font-black uppercase tracking-widest ml-1">
                Precio <span className="text-xs opacity-50 lowercase font-normal">(venta unidad)</span>
              </label>
              <div className="flex gap-2">
                {/* CATALOG-MODALS-PILOT-001: min-w-0 permite que el input (min-width
                    intrínseco ~252px en flex) se adapte al ancho disponible; shrink-0
                    conserva el selector de moneda táctil (80px) sin recortes. */}
                <input
                  id="product-price"
                  type="number"
                  aria-label="Precio de venta por unidad base"
                  value={form.price || ''}
                  onChange={(e) => setForm({ ...form, price: parseFloat(e.target.value) || 0 })}
                  className="neu-input min-w-0 flex-1 font-bold"
                  placeholder="0.00"
                />
                <select
                  value={form.price_currency}
                  onChange={(e) => setForm({ ...form, price_currency: e.target.value })}
                  className="neu-input w-20 shrink-0 font-bold"
                  aria-label="Moneda del precio de venta"
                >
                  <option value="CUP">CUP</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="MLC">MLC</option>
                </select>
              </div>
            </div>
          </div>

          {/* ---- Unit Variants Section ---- */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between ml-1">
              <label className="text-xs font-black uppercase tracking-widest">Variantes de Unidad</label>
              <button
                type="button"
                onClick={() => { setShowVariants(!showVariants); if (!showVariants && variants.length === 0) addVariant(); }}
                className="flex items-center gap-1 text-[10px] font-bold text-primary uppercase tracking-widest hover:underline"
              >
                <Package className="w-3 h-3" />
                {showVariants ? 'Ocultar' : 'Agregar'}
              </button>
            </div>

            {showVariants && (
              <div className="space-y-3 p-3 rounded-xl border border-border bg-muted/10">
                <div className="flex items-start gap-2 px-2">
                  <Info className="w-3.5 h-3.5 text-primary/60 mt-0.5 flex-shrink-0" />
                  <p className="text-[10px] text-muted-foreground leading-relaxed">
                    Define presentaciones alternativas. Ej: <strong>Caja x24</strong> con factor <strong>24</strong>
                    significa que 1 caja equivale a 24 unidades base. Cada variante puede tener su propio precio.
                  </p>
                </div>

                {variants.map((variant, index) => (
                  <div key={index} className="relative grid grid-cols-4 gap-2 p-2 rounded-lg border border-border/50 bg-background">
                    <input
                      type="text"
                      value={variant.name}
                      onChange={(e) => updateVariant(index, 'name', e.target.value)}
                      className="col-span-2 neu-input w-full text-xs"
                      placeholder="Ej: Caja x24"
                      aria-label="Nombre de la variante"
                    />
                    <input
                      type="number"
                      value={variant.conversion_factor || ''}
                      onChange={(e) => updateVariant(index, 'conversion_factor', parseFloat(e.target.value) || 0)}
                      className="neu-input w-full text-xs text-center"
                      placeholder="x24"
                      min="1"
                      step="1"
                      aria-label="Factor de conversión (cuántas unidades base)"
                    />
                    <input
                      type="number"
                      value={variant.price || ''}
                      onChange={(e) => updateVariant(index, 'price', parseFloat(e.target.value) || 0)}
                      className="neu-input w-full text-xs font-bold text-primary"
                      placeholder="$2,500"
                      min="0"
                      step="0.01"
                      aria-label="Precio de esta variante"
                    />
                    <button
                      type="button"
                      onClick={() => removeVariant(index)}
                      className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-destructive text-destructive-foreground flex items-center justify-center shadow-md hover:scale-110 transition-transform"
                      aria-label="Eliminar variante"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}

                <button
                  type="button"
                  onClick={addVariant}
                  className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg border border-dashed border-primary/30 text-primary/60 hover:bg-primary/5 hover:border-primary/50 transition-all text-xs font-bold uppercase tracking-wider"
                >
                  <Plus className="w-3 h-3" />
                  Agregar Variante
                </button>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
              <label htmlFor="product-description" className="text-xs font-black uppercase tracking-widest ml-1">Descripción</label>
              <textarea
                id="product-description"
                aria-label="Descripción del producto"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="neu-input w-full min-h-[80px] text-sm"
                placeholder="Detalles adicionales del producto..."
              />
          </div>
        </div>
    </BaseModal>
  );
};
