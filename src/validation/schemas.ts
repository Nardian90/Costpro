import { z } from "zod";
import { STORE_TEMPLATES } from "@/config/app";

// ============================================
// Enums and Basics
// ============================================

export const userRoleSchema = z.enum([
  "admin",
  "superadmin",
  "encargado",
  "usuario",
  "manager",
  "clerk",
  "warehouse",
  "costo",
  "tenant_admin",
]);

/**
 * Permissive UUID regex that matches the standard 8-4-4-4-12 format
 * without being strict about the version or variant bits.
 */
export const uuidRegex =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resilient UUID schema that handles common "JS-isms" like 'null', 'undefined', or empty strings
 * by converting them to actual null before validation.
 */
export const resilientUuid = z
  .preprocess((val) => {
    if (val === "null" || val === "undefined" || val === "" || val === null)
      return null;
    return val;
  }, z.string().regex(uuidRegex).nullable().optional())
  .optional()
  .nullable();

/**
 * Same as resilientUuid but with a .catch(null) to ensure that even invalid UUID strings
 * don't crash the entire validation process, returning null instead.
 */
export const optionalResilientUuid = resilientUuid.catch(null);

export const paymentMethodSchema = z.enum([
  "cash",
  "transfer",
  // CP-FIN-004: canónico de «Transf. Exterior»; 'zelle' se acepta como
  // heredado de clientes en caché (el backend lo normaliza y jamás lo persiste).
  "external_transfer",
  "zelle",
  "other",
  "mixed",
]);

export const discountTypeSchema = z.enum(["fixed", "percentage"]);

export const transactionStatusSchema = z.enum([
  "pending",
  "completed",
  "failed",
  "compensated",
  "cancelled",
  "refunded",
  "voided",
  "reversed", // V2.2
]);

// ============================================
// Entities
// ============================================

export const storeSchema = z.object({
  id: z.string(),
  name: z.string(),
  address: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  logo_url: z.string().nullable().optional(),
  reeup: z.string().nullable().optional(),
  nit: z.string().nullable().optional(),
  bank_account: z.string().nullable().optional(),
  // CP-STORES-BANK-BRANCH (Objetivo A): sin esta entrada el safeParse la
  // eliminaba del objeto y el modal «Info» mostraba el campo vacío.
  bank_branch: z.string().nullable().optional(),
  signature_url: z.string().nullable().optional(),
  stamp_url: z.string().nullable().optional(),
  latitude: z.number().nullable().optional(),
  longitude: z.number().nullable().optional(),
  is_active: z.boolean().optional(),
  // FIX-VISIBILITY: Campos de visibilidad y promoción para la tienda pública
  price_visible: z.boolean().optional().default(true),
  stock_visible: z.boolean().optional().default(true),
  on_promotion: z.boolean().optional().default(false),
  price_currency: z.string().optional().default('CUP'),
  slug: z.string().nullable().optional(),
  plantilla: z.enum(STORE_TEMPLATES).nullable().optional(),
  created_at: z.string().optional(),
  // FIX-FC-PERSIST: Include cost_template from store_cost_templates join
  // FIX-FC-PERSIST-V2: Include id, store_id — needed by normalizeCostTemplate
  // Supabase returns this as an array from the relation, so we normalize it
  store_cost_templates: z.union([
    z.array(z.object({
      id: z.string().optional(),
      store_id: z.string().optional(),
      template_id: z.string().optional(),
      modalidad: z.string().optional(),
      pdf_format: z.string().optional(),
      is_active: z.boolean().optional(),
    })),
    z.object({
      id: z.string().optional(),
      store_id: z.string().optional(),
      template_id: z.string().optional(),
      modalidad: z.string().optional(),
      pdf_format: z.string().optional(),
      is_active: z.boolean().optional(),
    }),
  ]).nullable().optional(),
  // ── Storefront config (2026-07-04) ──
  banner_url: z.string().nullable().optional(),
  store_tagline: z.string().max(200).nullable().optional(),
  whatsapp_group_url: z.string().url().nullable().optional().or(z.literal('')),
  telegram_url: z.string().url().nullable().optional().or(z.literal('')),
  services: z.array(z.object({
    icon: z.string().max(50),
    title: z.string().max(100),
    description: z.string().max(300).optional(),
  })).max(6).nullable().optional(),
  promo_images: z.array(z.object({
    url: z.string().url(),
    caption: z.string().max(200).optional(),
    link: z.string().url().optional().nullable(),
  })).max(5).nullable().optional(),
  opening_hours: z.string().max(200).nullable().optional(),
  banner_cta_text: z.string().max(50).nullable().optional(),
  banner_cta_link: z.string().url().nullable().optional().or(z.literal('')),
});

export const userStoreMembershipSchema = z.object({
  id: optionalResilientUuid,
  user_id: optionalResilientUuid,
  store_id: optionalResilientUuid,
  role: userRoleSchema.default("clerk"),
  status: z.enum(["active", "revoked"]).default("active"),
  created_at: z.string().optional().nullable(),
  updated_at: z.string().optional().nullable(),
  store: z.preprocess(
    (val) => (Array.isArray(val) ? val[0] : val),
    storeSchema.nullable().optional().catch(null),
  ),
});

export const profileSchema = z.object({
  id: z.string(),
  full_name: z
    .preprocess(
      (val) => (val === "" || val === null ? undefined : val),
      z.string(),
    )
    .catch("Usuario sin nombre"),
  email: z
    .preprocess(
      (val) => (val === "" || val === null ? undefined : val),
      z.string().email(),
    )
    .catch("no-email@costpro.com"),
  role: userRoleSchema.catch("clerk"),
  roles: z.array(userRoleSchema).catch([]),
  role_id: resilientUuid,
  is_active: z.boolean().catch(true),
  store_id: resilientUuid,
  active_store_id: resilientUuid,
  logo_url: z.string().nullable().optional(),
  plan: z.preprocess(
    (val) => (typeof val === 'object' && val !== null ? (val as any).name || "free" : val),
    z.string()
  ).catch("free"),
  reeup: z.string().nullable().optional(),
  bank_account: z.string().nullable().optional(),
  ai_provider: z.string().optional(),
  ai_api_key: z.string().nullable().optional(),
  // MISIÓN ORGANIZACIONES (2026-10-26): empresa del usuario (una sola por
  // usuario ordinario) + nombre resuelto para la columna Empresa/Organización.
  tenant_id: resilientUuid,
  tenant_name: z.string().nullable().optional().catch(null),
  deleted_at: z.string().nullable().optional(),
  max_stores_limit: z.number().optional(),
  max_users_limit: z.number().optional(),
  created_by: resilientUuid,
  created_at: z.string().catch(() => new Date().toISOString()),
  updated_at: z.string().optional().nullable(),
  memberships: z
    .preprocess(
      (val) => (Array.isArray(val) ? val : []),
      z.array(userStoreMembershipSchema).catch([]),
    )
    .optional(),
});

// CP-OPERATIONAL-CLASS-001 (2026-11-08): clasificación operativa del catálogo
// (enum PG product_operational_class, migración 20261108150000).
// CP-PRODUCT-COMMISSION-001 (2026-11-10, migración 20261110090000): OBLIGATORIA
// — NOT NULL con DEFAULT 'venta' en la base; las filas exclusivamente maestras
// (sin fila local) siguen llegando como NULL desde la RPC multitienda, por eso
// el schema de LECTURA acepta null y el de CREACIÓN preselecciona 'venta'.
export const productOperationalClassSchema = z.enum(['venta', 'insumo', 'activo_fijo', 'util_herramienta']);

export const productSchema = z.object({
  id: resilientUuid.pipe(z.string().regex(uuidRegex)).catch(""),
  name: z.string().min(1, "El nombre es obligatorio"),
  description: z.string().nullable().optional(),
  sku: z.string().min(1, "El SKU es obligatorio"),
  barcode: z.string().nullable().optional(),
  barcode_type: z.string().nullable().optional(),
  price: z.coerce.number().min(0).optional().default(0),
  precio_empresa: z.coerce.number().nullable().optional().default(null),
  // HARDENING-PRECIO-EMPRESA: moneda independiente para precio_empresa (venta mayorista).
  // Puede diferir de price_currency. NULL cuando precio_empresa es NULL.
  precio_empresa_currency: z.string().nullable().optional(),
  cost_price: z.coerce.number().min(0).optional().default(0),
  price_currency: z.string().optional().default('CUP'),
  image_url: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  unit_of_measure: z.string().nullable().optional(),
  supplier: z.string().nullable().optional(),
  created_at: z.string().nullable().optional(),
  updated_at: z.string().nullable().optional(),
  stock_current: z.coerce.number().optional().default(0),
  cost_average: z.coerce.number().nullable().optional().default(0),
  // HARDENING-CATALOG-EDIT: min_stock has BD CHECK (>= 1) and NOT NULL.
  // Defaulting to 0 caused HTTP 400 when the user edited only `description`
  // (the schema filled min_stock=0 via .default(0), then PostgREST rejected
  // the UPDATE because 0 violates the CHECK constraint min_stock >= 1).
  // Default is now 1 (matches the BD DEFAULT and satisfies the CHECK).
  min_stock: z.coerce.number().optional().default(1),
  store_id: optionalResilientUuid,
  public_image_url: z.string().nullable().optional(),
  is_active: z
    .preprocess((val) => {
      if (val === undefined || val === null) return undefined;
      if (typeof val === "string") return val === "true";
      return val;
    }, z.boolean().optional())
    .default(true),
  // Virtual field: not a DB column, derived from stock_movements existence.
  // Always defaults to false when not returned by RPC. Used to gate delete/toggle actions.
  has_movements: z.boolean().optional().default(false),
  visible_en_tienda: z
    .preprocess((val) => {
      if (val === undefined || val === null) return undefined;
      if (typeof val === "string") return val === "true";
      return val;
    }, z.boolean().optional())
    .default(false),
  // FC Automatizada — Fase 1
  cost_sheet_id: optionalResilientUuid.nullable().optional(),
  fc_auto_enabled: z
    .preprocess((val) => {
      if (val === undefined || val === null) return undefined;
      if (typeof val === "string") return val === "true";
      return val;
    }, z.boolean().optional())
    .default(true),
  // FIX-VISIBILITY: Campos de visibilidad y promoción — deben estar en productSchema
  // para que Zod safeParse los preserve al validar la respuesta del RPC
  price_visible: z
    .preprocess((val) => {
      if (val === undefined || val === null) return undefined;
      if (typeof val === "string") return val === "true";
      return val;
    }, z.boolean().optional())
    .default(true),
  stock_visible: z
    .preprocess((val) => {
      if (val === undefined || val === null) return undefined;
      if (typeof val === "string") return val === "true";
      return val;
    }, z.boolean().optional())
    .default(true),
  on_promotion: z
    .preprocess((val) => {
      if (val === undefined || val === null) return undefined;
      if (typeof val === "string") return val === "true";
      return val;
    }, z.boolean().optional())
    .default(false),
  // MISIÓN TIPO-DE-ARTÍCULO (2026-10-19): naturaleza del artículo. Es la
  // bandera que el backend (create_sale_v2 y las RPCs de lectura) ya usan.
  // Sin declararla aquí, zod safeParse la STRIPPEA silenciosamente y el campo
  // jamás llega al frontend ni persiste desde los formularios.
  is_service: z
    .preprocess((val) => {
      if (val === undefined || val === null) return undefined;
      if (typeof val === "string") return val === "true";
      return val;
    }, z.boolean().optional())
    .default(false),
  // CP-OPERATIONAL-CLASS-001: clasificación operativa (enum de BD). Sin
  // default: los históricos viajan como NULL = «Sin clasificar».
  operational_class: productOperationalClassSchema.nullable().optional(),
});

export const productVariantSchema = z.object({
  id: resilientUuid.pipe(z.string().regex(uuidRegex)).catch(""),
  product_id: optionalResilientUuid,
  name: z.string(),
  sku: z.string().nullable().optional(),
  price: z.coerce.number().min(0).optional().default(0),
  precio_empresa: z.coerce.number().nullable().optional().default(null),
  conversion_factor: z.coerce.number().min(0).optional().default(1),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});

export const createProductInputSchema = productSchema.omit({
  id: true,
  created_at: true,
  updated_at: true,
  public_image_url: true,
  has_movements: true,
}).refine(
  // Q6+HARDENING: prevenir precio < costo SOLO cuando ambas magnitudes están
  // en la misma moneda (CUP). En USD/EUR/MLC la comparación numérica directa
  // es inválida porque cost_price siempre está en CUP.
  (data) => {
    if (data.cost_price === undefined || data.cost_price === null) return true;
    if (data.price === undefined || data.price === null) return true;
    const currency = (data.price_currency || 'CUP').toUpperCase();
    if (currency !== 'CUP') return true;
    return Number(data.price) >= Number(data.cost_price);
  },
  { message: "El precio de venta no puede ser menor que el costo (margen negativo)", path: ["price"] }
);

export const updateProductInputSchema = productSchema
  .omit({
    id: true,
    created_at: true,
    updated_at: true,
    public_image_url: true,
    has_movements: true,
  })
  .partial()
  // IMPORTANT: re-declare price/cost/currency WITHOUT defaults so that missing
  // fields are reported as `undefined` (not 0/'CUP') to the refine validator.
  // Otherwise a partial update like { cost_price: 500 } would be parsed as
  // { cost_price: 500, price: 0, price_currency: 'CUP' } and the refine would
  // reject it as "0 < 500 (negative margin)" — a false positive that blocks
  // editing a product's cost without touching price.
  .extend({
    price: z.coerce.number().min(0).optional(),
    precio_empresa: z.coerce.number().nullable().optional(),
    // HARDENING-PRECIO-EMPRESA: moneda independiente para precio_empresa.
    // Solo se envía cuando precio_empresa también se envía. Si precio_empresa es NULL,
    // precio_empresa_currency también debe ser NULL (regla de coherencia).
    precio_empresa_currency: z.string()
      .refine(
        (s) => s === null || s === undefined || ['CUP', 'USD', 'EUR', 'MLC'].includes((s || '').toUpperCase()),
        { message: "Moneda de precio empresa inválida (debe ser CUP, USD, EUR o MLC)" }
      )
      .nullable()
      .optional(),
    cost_price: z.coerce.number().min(0).optional(),
    price_currency: z.string()
      .refine(
        (s) => ['CUP', 'USD', 'EUR', 'MLC'].includes((s || '').toUpperCase()),
        { message: "Moneda inválida (debe ser CUP, USD, EUR o MLC)" }
      )
      .optional(),
    description: z.string().nullable().optional(),
    barcode: z.string().nullable().optional(),
    barcode_type: z.string().nullable().optional(),
    // HARDENING-CATALOG-EDIT: re-declare these WITHOUT defaults so that
    // missing fields are NOT auto-filled. The .default(1) on the underlying
    // productSchema WOULD have sent min_stock=1 on every PATCH (overwriting
    // the existing value). For partial updates, we want these to remain
    // `undefined` so Supabase doesn't touch them.
    min_stock: z.coerce.number().min(1).optional(),
    stock_current: z.coerce.number().min(0).optional(),
    cost_average: z.coerce.number().nullable().optional(),
    is_active: z.boolean().optional(),
    visible_en_tienda: z.boolean().optional(),
    on_promotion: z.boolean().optional(),
    fc_auto_enabled: z.boolean().optional(),
    price_visible: z.boolean().optional(),
    stock_visible: z.boolean().optional(),
    // MISIÓN TIPO-DE-ARTÍCULO: sin default — en updates parciales permanece
    // `undefined` para no sobrescribir el valor persistido (mismo patrón
    // HARDENING-CATALOG-EDIT que is_active/visible_en_tienda).
    is_service: z.boolean().optional(),
  })
  .refine(
    // Q6+HARDENING: misma regla que en create. Solo comparar price vs cost_price
    // cuando price_currency == 'CUP'. Si la moneda del precio es USD/EUR/MLC
    // no se puede comparar contra cost_price (CUP) sin una tasa determinística,
    // y no inventamos tasas aquí.
    (data) => {
      if (data.price === undefined || data.price === null) return true;
      if (data.cost_price === undefined || data.cost_price === null) return true;
      const currency = (data.price_currency || 'CUP').toUpperCase();
      if (currency !== 'CUP') return true;
      return Number(data.price) >= Number(data.cost_price);
    },
    { message: "El precio de venta no puede ser menor que el costo (margen negativo)", path: ["price"] }
  );

export const createProductVariantInputSchema = productVariantSchema.omit({
  id: true,
  created_at: true,
  updated_at: true,
});

export const cartItemSchema = z.object({
  product_id: z.string().regex(uuidRegex),
  variant_id: z.string().regex(uuidRegex).nullable(),
  product: productSchema,
  variant: productVariantSchema.nullable(),
  quantity: z.number().positive(),
  price: z.number().min(0),
  discount_type: z.string().nullable().optional(),
  discount_value: z.number().optional(),
  cash_paid: z.number().optional(),
  transfer_paid: z.number().optional(),
  cost: z.number().min(0),
  subtotal: z.number(),
});

export const transactionSchema = z.object({
  id: z.string().regex(uuidRegex).or(z.string()),
  store_id: optionalResilientUuid,
  seller_id: optionalResilientUuid,
  seller_name: z.string().nullable().optional().catch("Desconocido"),
  total_amount: z.coerce.number().catch(0).default(0),
  status: transactionStatusSchema.catch("pending").default("pending"),
  created_at: z.preprocess(
    (val) => val || new Date().toISOString(),
    z.string(),
  ),
  updated_at: z.string().optional().nullable(),
  completed_at: z.string().nullable().optional(),
  cancelled_at: z.string().nullable().optional(),
  void_reason: z.string().nullable().optional(),
  payment_method: paymentMethodSchema.catch("cash").optional().default("cash"),
  discount_type: discountTypeSchema.catch("fixed").optional().default("fixed"),
  discount_value: z.coerce.number().catch(0).default(0),
  subtotal: z.coerce.number().catch(0).default(0),
  tax_amount: z.coerce.number().catch(0).default(0),
  applied_taxes: z.array(z.any()).catch([]).optional(),
  idempotency_key: z.string().nullable().optional(),
  // PR-4.4G: payment amount fields for USD/exterior display
  cash_amount: z.coerce.number().catch(0).default(0).optional(),
  transfer_amount: z.coerce.number().catch(0).default(0).optional(),
  external_transfer_amount: z.coerce.number().catch(0).default(0).optional(),
  zelle_amount: z.coerce.number().catch(0).default(0).optional(),
  sale_currency: z.string().catch("CUP").default("CUP").optional(),
  sale_exchange_rate: z.coerce.number().catch(1).default(1).optional(),
  customer_name: z.string().nullable().optional(),
  // MISIÓN CLASIFICADOR MAESTRO (FASE 4): snapshot COMPRADOR (SC-2-12)
  customer_address: z.string().nullable().optional(),
  customer_code: z.string().nullable().optional(),
  invoice_number: z.string().nullable().optional(),
});

export const stockMovementSchema = z.object({
  id: resilientUuid.pipe(z.string().regex(uuidRegex)).catch(""),
  store_id: optionalResilientUuid,
  product_id: optionalResilientUuid,
  variant_id: optionalResilientUuid,
  quantity_change: z.coerce.number(),
  movement_type: z.string().default("adjustment"),
  reference_id: z.string().nullable().optional(),
  reference_doc: z.string().nullable().optional(),
  movement_date: z.string().nullable().optional(),
  created_by: optionalResilientUuid,
  created_at: z.string().optional(),
  unit_cost: z.coerce.number().nullable().optional().catch(0).default(0),
  unit_price: z.coerce.number().nullable().optional().catch(0).default(0),
  balance_after: z.coerce.number().nullable().optional().catch(0).default(0),
});

export const receiptSchema = z.object({
  id: resilientUuid.pipe(z.string().regex(uuidRegex)).catch(""),
  created_at: z.preprocess(
    (val) => val || new Date().toISOString(),
    z.string(),
  ),
  updated_at: z.string().optional().nullable(),
  user_id: optionalResilientUuid,
  status: z
    .enum(["active", "voided", "pending", "partial", "confirmed", "reversed"]) // V2.2: +confirmed, +reversed
    .catch("active")
    .default("active"),
  total_cost: z.coerce.number().catch(0).default(0),
  reference_doc: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  store_id: optionalResilientUuid,
  supplier: z.string().nullable().optional(),
  // CP-DOC-SC-DATA-MAPPING-006: número documental de la ENTRADA y snapshot
  // del NIT/CI del proveedor (fuente del «Código del proveedor» en los SC).
  document_number: z.string().nullable().optional(),
  supplier_code: z.string().nullable().optional(),
  supplier_tax_id: z.string().nullable().optional(),
  reception_date: z.string().nullable().optional(),
  // FIX-PAYMENT-TRACKING (2026-07-12): campos de pago a proveedor
  payment_status: z.enum(["unpaid", "partial", "paid"]).catch("unpaid").default("unpaid").optional(),
  payment_method: z.string().nullable().optional(),
  paid_amount: z.coerce.number().catch(0).default(0).optional(),
  due_date: z.string().nullable().optional(),
  paid_at: z.string().nullable().optional(),
  payment_terms_days: z.coerce.number().catch(30).default(30).optional(),
});

// FIX-TYPE (2026-07-12): tipo helper para Receipt con campos de pago opcionales
export type ReceiptWithPayments = z.infer<typeof receiptSchema>;

export const receiptItemSchema = z.object({
  id: z.string().regex(uuidRegex),
  receipt_id: z.string().regex(uuidRegex),
  product_id: z.string().regex(uuidRegex),
  quantity: z.coerce.number().catch(0),
  unit_cost: z.coerce.number().catch(0),
  moneda_recepcion: z.string().optional().default('CUP'),
  tasa_cambio_recepcion: z.coerce.number().optional().default(1.0),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
  products: z.preprocess(
    (val) => (Array.isArray(val) ? val[0] : val),
    z
      .object({
        name: z.string(),
        sku: z.string().nullable().optional(),
        image_url: z.string().nullable().optional(),
        public_image_url: z.string().nullable().optional(),
      })
      .nullable()
      .optional()
      .catch(null),
  ),
});

export const auditLogSchema = z.object({
  id: resilientUuid.pipe(z.string().regex(uuidRegex)).catch(""),
  user_id: optionalResilientUuid,
  action: z.string(),
  table_name: z.string(),
  record_id: z.string().nullable().optional(),
  old_data: z.any().nullable().optional(),
  new_data: z.any().nullable().optional(),
  metadata: z.any().nullable().optional(),
  store_id: optionalResilientUuid,
  store_name: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string().nullable().optional(),
});

export type AuditLog = z.infer<typeof auditLogSchema> & {
  profile?: {
    full_name?: string | null;
    role?: string | null;
  } | null;
};

// ============================================
// RPC Params and Responses
// ============================================

export const getProductsForPosResponseSchema = productSchema.extend({
  product_variants: z.array(productVariantSchema).nullable(),
  // CP-LOG-RECEPTIONS-SERVICES-POS-UNIFICATION-001: procedencia de la fila
  // para tiendas conectadas al Catálogo Maestro ('master' = sin fila local,
  // operativos en cero — vistazo del catálogo organizacional, NO vendible
  // hasta activarlo en Catálogo o recibirlo en Recepciones).
  source: z.enum(['local', 'master']).optional().default('local'),
  master_product_id: z.string().regex(uuidRegex).nullable().optional(),
});

export const transactionItemSchema = z.object({
  id: z.string(),
  transaction_id: z.string(),
  product_id: z.string(),
  variant_id: z.string().nullable(),
  quantity: z.coerce.number(),
  price_at_sale: z.coerce.number(),
  cost_at_sale: z.coerce.number(),
  created_at: z.string(),
  products: z
    .object({
      name: z.string(),
      sku: z.string().nullable(),
    })
    .nullable()
    .optional(),
  // PR-4.4H: Currency fields for traceability
  price_currency: z.string().nullable().optional(),
  price_at_sale_cup: z.coerce.number().nullable().optional(),
  cash_paid: z.coerce.number().nullable().optional(),
  transfer_paid: z.coerce.number().nullable().optional(),
  external_transfer_paid: z.coerce.number().nullable().optional(),
  zelle_paid: z.coerce.number().nullable().optional(),
  currency: z.string().nullable().optional(),
  exchange_rate: z.coerce.number().nullable().optional(),
  cash_currency: z.string().nullable().optional(),
  transfer_currency: z.string().nullable().optional(),
  external_transfer_currency: z.string().nullable().optional(),
  zelle_currency: z.string().nullable().optional(),
});

export const paginatedProductSchema = productSchema.extend({
  // FIX: el RPC en producción devuelve `total` (no `total_count`).
  // Aceptamos ambos para compatibilidad con versiones nuevas y antiguas.
  total_count: z.number().optional(),
  total: z.coerce.number().optional(),
  is_complete: z.boolean().optional().default(true),
  // MISIÓN CATALOG-MASTER-002: la RPC marca la fuente de la fila cuando la
  // tienda está conectada al catálogo maestro ('master' = sin fila local).
  source: z.enum(['local', 'master']).optional().default('local'),
  master_product_id: z.string().regex(uuidRegex).nullable().optional(),
});

/** Fila del catálogo que proviene del maestro (sin fila local en esta tienda). */
export const isMasterCatalogRow = (p: { source?: string | null }): boolean =>
  p?.source === 'master';

export const dashboardKpiResponseSchema = z.object({
  total_sales: z.coerce.number().default(0),
  total_cost: z.coerce.number().nullable().optional(),
  total_profit: z.coerce.number().nullable().optional(),
  transaction_count: z.coerce.number().default(0),
  avg_ticket: z.coerce.number().default(0),
  total_cash: z.coerce.number().default(0),
  total_card: z.coerce.number().default(0),
});

export const createSaleParamsSchema = z.object({
  p_store_id: z.string().regex(uuidRegex), // Use string for required RPC params
  p_seller_id: z.string().regex(uuidRegex), // Use string for required RPC params
  // POS-3b audit P0.1: Persistencia de cliente en la venta.
  // Opcional para no romper llamadas existentes sin cliente.
  p_customer_id: z.string().regex(uuidRegex).nullable().optional(),
  p_customer_name: z.string().optional(),
  p_payment_method: z.string(),
  p_total_amount: z.number(),
  p_subtotal: z.number(),
  p_discount_type: z.string(),
  p_discount_value: z.number(),
  p_items: z.array(
    z.object({
      product_id: z.string().regex(uuidRegex),
      variant_id: z.string().regex(uuidRegex).nullable(),
      quantity: z.number().positive(),
      price: z.number().min(0),
      discount_type: z.string().nullable().optional(),
      discount_value: z.number().optional(),
      cash_paid: z.number().optional(),
      transfer_paid: z.number().optional(),
      external_transfer_paid: z.number().optional(),
      zelle_paid: z.number().optional(),
      cost: z.number().min(0),
      // FIX-MULTI-MONEDA: moneda y tasa por item
      currency: z.string().optional().default('CUP'),
      exchange_rate: z.number().optional().default(1.0),
      // FIX-PAYMENT-METHOD-CURRENCY (2026-07-06): moneda por método de pago del item
      cash_currency: z.string().optional(),
      transfer_currency: z.string().optional(),
      external_transfer_currency: z.string().optional(),
      zelle_currency: z.string().optional(),
      // FIX-B5 (2026-07-10): persistir descuentos por método de pago
      cash_discount_type: z.string().nullable().optional(),
      cash_discount_value: z.number().optional(),
      cash_discount_currency: z.string().optional(),
      transfer_discount_type: z.string().nullable().optional(),
      transfer_discount_value: z.number().optional(),
      transfer_discount_currency: z.string().optional(),
      external_transfer_discount_type: z.string().nullable().optional(),
      external_transfer_discount_value: z.number().optional(),
      external_transfer_discount_currency: z.string().optional(),
      zelle_discount_type: z.string().nullable().optional(),
      zelle_discount_value: z.number().optional(),
      zelle_discount_currency: z.string().optional(),
    }),
  ),
  p_applied_taxes: z.array(z.any()).optional(),
  p_tax_amount: z.number().optional(),
  p_cash_amount: z.number().optional(),
  p_transfer_amount: z.number().optional(),
  // CP-FIN-004: el pool exterior viaja como p_zelle_amount (nombre de
  // parámetro estable del RPC; el RPC persiste en la columna canónica
  // external_transfer_amount).
  p_zelle_amount: z.number().optional(),
  p_transaction_id: z.string().regex(uuidRegex).optional(),
  p_idempotency_key: z.string().optional(),
  // FIX CP-POS-007 (auditoría 2026-10-16): nota manual del cajero. create_sale_v2
  // ya acepta p_notes (migración 20261017000000). Sin esta declaración, zod
  // .parse() la elimina del payload encolado offline y la nota se pierde
  // silenciosamente en el replay por /api/sync/batch.
  p_notes: z.string().max(1000).nullable().optional(),
  // Política de secuencia global (forward-only locking):
  // fecha de operación elegida por el usuario. Si se omite, el backend usa NOW().
  // El backend valida que no sea anterior al MAX global (lanza ERR_BACKDATED_DOCUMENT).
  p_operation_date: z.string().datetime().optional(),
  // FIX-MULTI-MONEDA: moneda de venta y tasa de cambio
  p_sale_currency: z.string().optional().default('CUP'),
  p_sale_exchange_rate: z.number().optional().default(1.0),
  // MISIÓN PAGOS MIXTOS MULTIMONEDA (2026-10-24): desglose real por moneda de
  // lo cobrado — [{method, currency, amount}] con importes ORIGINALES. El
  // replay offline (/api/sync/batch → create_sale_v2 §13.7) lo pasa al RPC,
  // que valida estructura, resuelve la tasa USD y deriva los pools.
  p_payment_components: z
    .array(
      z.object({
        // CP-FIN-004: canónico + heredado (el RPC normaliza 'zelle').
        method: z.enum(['cash', 'transfer', 'external_transfer', 'zelle']),
        currency: z.enum(['CUP', 'USD']),
        amount: z.number().positive().finite(),
      }),
    )
    .max(20)
    .nullable()
    .optional(),
});

export const registerReceptionParamsSchema = z.object({
  p_store_id: z.string().regex(uuidRegex),
  p_supplier: z.string().min(1),
  // REC-1 QW-R9: validar que p_reception_date sea ISO datetime válido.
  p_reception_date: z.string().regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/,
    'p_reception_date debe ser ISO 8601 datetime válido (ej. 2026-06-17T15:30:00.000Z)'
  ),
  p_invoice_number: z.string().min(1),
  p_items: z.array(
    z.object({
      product_id: z.string().regex(uuidRegex).nullable(),
      sku: z.string().nullable().optional(),
      quantity: z.number().positive(),
      unit_cost: z.number().min(0),
      // REC-2 MM-R11: ampliar schema con UM, sale_price y variant_id
      unit_of_measure: z.string().optional(),
      sale_price: z.number().min(0).optional(),
      variant_id: z.string().regex(uuidRegex).nullable().optional(),
      // PILOT-010 (FIX-04 transaccional): precio de venta confirmado por el
      // usuario para productos EXISTENTES. La RPC register_reception lo
      // aplica DENTRO de su transacción (UPDATE products.price con guard de
      // tienda + auditoría) — el navegador ya no escribe products.price.
      // Opcional: callers que no lo envían (cola offline histórica, OC)
      // conservan el comportamiento previo (false).
      update_price: z.boolean().optional(),
      // FIX-COSTEO-DINAMICO: moneda y tasa de cambio por item
      moneda_recepcion: z.string().optional().default('CUP'),
      tasa_cambio_recepcion: z.number().min(0).optional().default(1.0),
      // MISIÓN RECEPCIONES (2026-10-27): alta transaccional — un item SIN
      // product_id puede declarar su producto nuevo; register_reception lo
      // crea DENTRO de la misma transacción (sin huérfanos). Mutuamente
      // excluyente con product_id (ERR_AMBIGUOUS_ITEM server-side).
      new_product: z
        .object({
          sku: z.string().min(1),
          name: z.string().min(1),
          cost_price: z.number().min(0).optional(),
          price: z.number().min(0).optional(),
          unit_of_measure: z.string().optional(),
          is_complete: z.boolean().optional(),
        })
        .nullable()
        .optional(),
    }),
  ),
  // PR-2 C10: parámetros 6 y 7 de la firma C (register_reception 7-param TIMESTAMPTZ).
  // Ambos son nullable con default null para mantener backward-compat con callers
  // que aún no envíen los 7 args explícitos (serán actualizados en C6 frontend).
  // La RPC los acepta como DEFAULT NULL cuando el caller los omite.
  p_user_id: z.string().regex(uuidRegex).nullable().default(null),
  p_po_id: z.string().regex(uuidRegex).nullable().default(null),
  // MISIÓN CLASIFICADOR MAESTRO (FASE 4): snapshot de identificación del
  // PROVEEDOR al momento de la recepción (receipts.supplier_code/address/
  // phone/tax_id). Opcionales: recepciones legacy siguen siendo válidas.
  p_supplier_code: z.string().max(30).nullable().optional(),
  p_supplier_address: z.string().max(200).nullable().optional(),
  p_supplier_phone: z.string().max(30).nullable().optional(),
  p_supplier_tax_id: z.string().max(30).nullable().optional(),
});

export const adjustStockInputSchema = z.object({
  productId: z.string().regex(uuidRegex),
  storeId: z.string().regex(uuidRegex),
  userId: z.string().regex(uuidRegex),
  quantityDelta: z.number(),
  unitCostAdjustment: z.number().nullable(),
  reason: z.string().min(1),
  // Política forward-only locking: fecha opcional
  operationDate: z.string().datetime().optional(),
});

export const inventoryAdjustmentResponseSchema = z.object({
  // FIX DEFECT-002 (FASE E2E-80): el RPC desplegado perform_inventory_adjustment
  // devuelve {success, new_stock, new_cost_average} (desde v2.5.5, migraciones
  // 20260726000011+), pero este schema aún esperaba la forma antigua
  // {status, nuevo_stock, ...} → validateRPCResponse fallaba SIEMPRE y el
  // modal de ajuste de inventario de la UI no podía completar ningún ajuste.
  // Evidencia: e2e/flows/inventory-integrity.spec.ts (E2E-INV-008) + reporte.
  success: z.boolean(),
  new_stock: z.number(),
  new_cost_average: z.number(),
});

export const performInventoryAdjustmentParamsSchema = z.object({
  p_product_id: resilientUuid,
  p_store_id: resilientUuid,
  p_user_id: resilientUuid,
  p_quantity_delta: z.number(),
  p_unit_cost_adjustment: z.number().nullable(),
  p_reason: z.string().min(1),
  // Política forward-only locking: fecha opcional
  p_operation_date: z.string().datetime().optional(),
});

export const getPaginatedProductsParamsSchema = z.object({
  p_limit: z.number().int().default(20),
  p_offset: z.number().int().default(0),
  p_store_id: resilientUuid,
  p_search_term: z.string().nullable().optional(),
  p_category: z.string().nullable().optional(),
});

export const getProductsForPosParamsSchema = z.object({
  p_store_id: resilientUuid,
  p_search_term: z.string().nullable().optional(),
  p_category: z.string().nullable().optional(),
});

export const bulkUpdateProductItemSchema = z.object({
  store_id: z.string().regex(uuidRegex),
  sku: z.string().min(1),
  name: z.string().min(1),
  cost_price: z.number().min(0),
  discount_type: z.string().nullable().optional(),
  discount_value: z.number().optional(),
  cash_paid: z.number().optional(),
  transfer_paid: z.number().optional(),
  price: z.number().min(0),
  image_url: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  unit_of_measure: z.string().nullable().optional(),
  barcode: z.string().nullable().optional(),
  barcode_type: z.string().nullable().optional(),
  min_stock: z.number().min(0).nullable().optional(),
});

export const bulkUpdateProductsInputSchema = z.object({
  products: z.array(bulkUpdateProductItemSchema),
  storeId: z.string().regex(uuidRegex),
});

export const bulkUpdateProductsParamsSchema = z.object({
  _products: z.array(bulkUpdateProductItemSchema),
});

export const managedCreateUserParamsSchema = z.object({
  p_email: z.string().email(),
  p_full_name: z.string().min(1),
  p_role: userRoleSchema,
  p_plan: z.enum(['free', 'pro', 'enterprise']).optional(),
  p_store_id: z.string().regex(uuidRegex).nullable().optional(),
  p_memberships: z
    .array(
      z.object({
        store_id: z.string().regex(uuidRegex),
        role: userRoleSchema,
      }),
    )
    .optional(),
  p_max_stores: z.number().int().min(0).optional(),
  p_max_users: z.number().int().min(0).optional(),
  p_password: z.string().min(6).optional(),
});

export const manageUserMembershipsParamsSchema = z.object({
  p_user_id: z.string().regex(uuidRegex),
  p_memberships: z.array(
    z.object({
      store_id: z.string().regex(uuidRegex),
      role: userRoleSchema,
      status: z.enum(["active", "revoked"]).optional(),
    }),
  ),
});


// ============================================
// Scenarios
// ============================================

export const scenarioIdSchema = z.enum(['v1', 'v2', 'v3']);
export const scenarioColorSchema = z.enum(['blue', 'violet', 'amber']);

export const scenarioRowValuesSchema = z.object({
  valorHistorico: z.number().optional(),
  totalFormula: z.string().optional(),
  vhFormula: z.string().optional(),
  coeficiente: z.number().optional(),
  baseDeCalculoRef: z.string().optional(),
});

export const costSheetScenarioSchema = z.object({
  id: scenarioIdSchema,
  label: z.string(),
  color: scenarioColorSchema,
  createdAt: z.number(),
  values: z.record(z.string(), scenarioRowValuesSchema),
  header: z.record(z.string(), z.any()).optional(),
});

export const scenarioConfigSchema = z.object({
  primaryScenarioId: scenarioIdSchema,
  comparisonBaseId: scenarioIdSchema,
});

// ============================================
// Cost Sheet
// ============================================

export const costSheetHeaderSchema = z
  .object({
    code: z.string(),
    name: z.string(),
    date: z.string(),
    quantity: z.union([z.number(), z.string()]),
    currency: z.string(),
    category: z.string(),
    type: z.string(),
    unit: z.string(),
    product_code: z.string().optional().default(""),
    company: z.string().optional().default(""),
    organism: z.string().optional().default(""),
    union: z.string().optional().default(""),
    destination: z.string().optional().default(""),
    production_level: z.union([z.number(), z.string()]).optional().default(0),
    capacity_utilization: z
      .union([z.number(), z.string()])
      .optional()
      .default(0),
    sale_price: z.union([z.number(), z.string()]).optional().default(0),
    client: z.string().optional().default(""),
  });

export const costSheetRowSchema: z.ZodType<any> = z.lazy(() =>
  z
    .object({
      id: z.string(),
      label: z.string(),
      valorHistorico: z.number().optional(),
      value: z.number().optional(),
      baseDeCalculoRef: z.string().nullable().optional(),
      base_ref: z.string().nullable().optional(),
      baseRef: z.string().nullable().optional(),
      vhFormula: z.string().nullable().optional(),
      calculationMethod: z
        .enum(["Prorrateo", "ValorFijo", "FORMULA", "ANEXO", "ANEXO_REF", "FIJO", "MANUAL"])
        .optional(),
      totalFormula: z.string().nullable().optional(),
      formula: z.string().optional(),
      isPercent: z.boolean().optional(),
      is_percent: z.boolean().optional(),
      children: z.array(costSheetRowSchema).optional(),
      // Allow dynamic fields (um, unit, note, fuente, coeficiente, type, classification, etc.)
    }).passthrough(),
);

export const costSheetSectionSchema = z.object({
  id: z.string(),
  label: z.string().optional(),
  rows: z.array(costSheetRowSchema),
});

export const costSheetColumnSchema = z
  .object({
    key: z.string(),
    label: z.string().optional(),
    title: z.string().optional(),
    formula: z.string().optional(),
    type: z.enum(["number", "string", "formula", "text"]).optional(),
  }).passthrough();

export const costSheetAnnexSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    coefficient: z.number().optional().default(1),
    adjustmentColumn: z.string().optional().default("PRECIO UNITARIO"),
    columns: z.array(costSheetColumnSchema),
    data: z.array(z.record(z.string(), z.any())),
    // Allow isAdjustmentActive and other dynamic fields
  }).passthrough();

export const costSheetSignatureSchema = z
  .object({
    prepared_by: z.string(),
    approved_by: z.string(),
  });

export const costSheetDataSchema = z
  .object({
    header: costSheetHeaderSchema,
    sections: z.array(costSheetSectionSchema),
    annexes: z.array(costSheetAnnexSchema),
    signature: costSheetSignatureSchema,
    scenarioConfig: scenarioConfigSchema.optional(),
    scenarios: z.array(costSheetScenarioSchema).optional(),
  });

// ============================================
// Import Schemas
// ============================================

export const catalogImportRowSchema = z
  .object({
    sku: z.string().min(1, "El SKU es obligatorio"),
    name: z.string().min(1, "El nombre es obligatorio"),
    cost: z.coerce
      .number()
      .min(0, "El costo debe ser un número válido (mínimo 0)"),
    price: z.coerce
      .number()
      .min(0, "El precio debe ser un número válido (mínimo 0)"),
    imageUrl: z.string().optional().nullable().default(""),
  })
  .refine((data) => data.price >= data.cost, {
    message: "El precio de venta no puede ser menor que el costo.",
    path: ["price"],
  });

export const receptionImportRowSchema = z.object({
  sku: z.string().min(1, "El SKU es obligatorio"),
  quantity: z.coerce
    .number()
    .positive("La cantidad debe ser un número positivo (hasta 4 decimales)")
    .refine(v => Number(v.toFixed(4)) === v, { message: 'Máximo 4 decimales permitidos' }),
  cost: z.coerce
    .number()
    .min(0, "El costo debe ser un número válido (mínimo 0)"),
});

export const transferStatusSchema = z.enum([
  "PENDIENTE",
  "CONFIRMADA",
  "CANCELADA",
  "REVERSADA", // V2.2
]);

export const transferItemSchema = z.object({
  id: optionalResilientUuid,
  transfer_id: optionalResilientUuid,
  product_id: z.string().regex(uuidRegex),
  quantity: z.number().positive(),
  unit_cost: z.number().min(0),
});

export const transferSchema = z.object({
  id: z.string().regex(uuidRegex),
  origin_store_id: z.string().regex(uuidRegex),
  destination_store_id: z.string().regex(uuidRegex),
  created_by: z.string().regex(uuidRegex),
  status: transferStatusSchema,
  notes: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const transferWithDetailsSchema = transferSchema.extend({
  origin_store: z.preprocess(
    (val) => (Array.isArray(val) ? val[0] : val),
    storeSchema.nullable().optional().catch(null),
  ),
  destination_store: z.preprocess(
    (val) => (Array.isArray(val) ? val[0] : val),
    storeSchema.nullable().optional().catch(null),
  ),
  creator: z.preprocess(
    (val) => (Array.isArray(val) ? val[0] : val),
    z
      .object({
        full_name: z.string(),
      })
      .nullable()
      .optional()
      .catch(null),
  ),
  items: z
    .array(
      transferItemSchema.extend({
        product: z.preprocess(
          (val) => (Array.isArray(val) ? val[0] : val),
          productSchema.nullable().optional().catch(null),
        ),
      }),
    )
    .optional(),
});

// ============================================
// Sync Schemas
// ============================================

export const syncOperationTypeSchema = z.enum(["CREATE", "UPDATE", "DELETE"]);

export const syncOperationSchema = z.object({
  id: optionalResilientUuid,
  idempotencyKey: z.string().regex(uuidRegex),
  operationType: syncOperationTypeSchema,
  entity: z.string(),
  payload: z.any(),
  createdAt: z.string(),
  clientClock: z.number(),
  status: z
    // CP-POS-002 (D3/D6): estados canónicos del ciclo de vida offline.
    //   pending         — encolada, espera envío
    //   in-flight       — enviada, sin respuesta definitiva (lease D6)
    //   retry_wait      — error transitorio, espera nextRetryAt (backoff)
    //   conflict        — error determinista de negocio/integridad (D4)
    //   auth_required   — 401: pausada hasta reautenticación (no consume
    //                     presupuesto de reintentos)
    //   retry_exhausted — agotó los reintentos transitorios: conservada
    //                     para reintento manual (nunca se convierte sola
    //                     en conflicto de negocio)
    //   failed          — LEGADO (attempts>=3 del motor viejo): equivalente
    //                     funcional a retry_exhausted; conservado por las
    //                     colas ya persistidas por builds anteriores
    //   synced / discarded — terminal (discarded SOLO vía descarte auditado)
    .enum(["pending", "in-flight", "failed", "synced", "discarded", "retry_wait", "conflict", "auth_required", "retry_exhausted"])
    .default("pending"),
  attempts: z.number().default(0),
  lastError: z.string().nullable().optional(),
  serverData: z.any().optional(),
  // CP-POS-002 (D6/D3): próxma ejecución de reintento (epoch ms) y
  // clasificación persistida — sobreviven recargas y alimentan la vista
  // de conflictos sin reclasificar.
  nextRetryAt: z.number().optional(),
  conflictType: z.string().optional(),
  errorCode: z.string().optional(),
});

export const syncBatchSchema = z.object({
  clientInfo: z.object({
    userId: z.string(),
    deviceId: z.string(),
  }),
  operations: z.array(syncOperationSchema),
});

export const syncResultItemSchema = z.object({
  idempotencyKey: z.string().regex(uuidRegex),
  status: z.enum(["ok", "conflict", "error"]),
  serverId: z.any().optional(),
  serverVersion: z.number().optional(),
  serverData: z.any().optional(),
  error: z.string().optional(),
  // CP-POS-002 (D3): campos adicionales emitidos por /api/sync/batch —
  // compatibles (opcionales): el frontend desplegado que no los conoce
  // los ignora; el motor nuevo los usa para decidir reintento/backoff.
  message: z.string().optional(),
  category: z.string().optional(),
  conflictType: z.string().optional(),
  errorCode: z.string().optional(),
  retryable: z.boolean().optional(),
  // 'executed' (primera ejecución) | 'idempotent' (repetición certificada
  // por la RPC vía param_hash o sync_log 'ok' previo con la misma llave).
  idempotencyOutcome: z.string().optional(),
});

export const syncBatchResponseSchema = z.object({
  results: z.array(syncResultItemSchema),
});

// ============================================
// Report Schemas
// ============================================

export const reportTypeSchema = z.enum([
  "sales",
  "profit",
  "inventory",
  "kardex",
  "purchases",
  "audit",
]);

export const reportDefinitionSchema = z.object({
  id: z.string().regex(uuidRegex).optional(),
  name: z.string().min(1, "El nombre del reporte es obligatorio"),
  type: reportTypeSchema,
  filters: z.any().default({}),
  date_range: z.object({
    from: z.string(),
    to: z.string(),
  }),
  columns: z.array(z.string()).default([]),
  layout: z.any().default({}),
  created_by: z.string().regex(uuidRegex).optional(),
  store_id: z.string().regex(uuidRegex).optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});

export const reportRunSchema = z.object({
  id: z.string().regex(uuidRegex).optional(),
  report_definition_id: z.string().regex(uuidRegex),
  executed_by: z.string().regex(uuidRegex),
  executed_at: z.string().optional(),
  parameters_snapshot: z.any(),
  file_url: z.string().nullable().optional(),
  status: z.enum(["pending", "completed", "failed"]).default("pending"),
  error_message: z.string().nullable().optional(),
  store_id: z.string().regex(uuidRegex).optional(),
});

// ============================================
// RPC Parameter Schemas (Hardened Contracts)
// ============================================

export const managedDeleteProductParamsSchema = z.object({
  p_product_id: z.string().regex(uuidRegex),
});

export const managedToggleProductActiveParamsSchema = z.object({
  p_product_id: z.string().regex(uuidRegex),
  p_is_active: z.boolean(),
});

export const createTransferParamsSchema = z.object({
  p_origin_store_id: z.string().regex(uuidRegex),
  p_destination_store_id: z.string().regex(uuidRegex),
  p_items: z.array(
    z.object({
      product_id: z.string().regex(uuidRegex),
      quantity: z.number().positive(),
      unit_cost: z.number().min(0),
    }),
  ),
  p_notes: z.string().nullable(),
  // Política forward-only locking: fecha de operación opcional.
  p_operation_date: z.string().datetime().optional(),
});

export const confirmTransferParamsSchema = z.object({
  p_transfer_id: z.string().regex(uuidRegex),
  p_user_id: z.string().regex(uuidRegex),
  // Política forward-only locking: fecha de operación opcional.
  p_operation_date: z.string().datetime().optional(),
});

export const getSalesSinceLastClosureParamsSchema = z.object({
  p_store_id: z.string().regex(uuidRegex),
});

export const getTransferableStoresParamsSchema = z.object({
  p_user_id: z.string().regex(uuidRegex),
  p_current_store_id: z.string().regex(uuidRegex),
});

export const getAuditLogsParamsSchema = z.object({
  p_store_id: z.string().regex(uuidRegex).nullable(),
  p_search_term: z.string().nullable(),
  p_date_from: z.string().nullable(),
  p_date_to: z.string().nullable(),
  p_limit: z.number().int().positive().optional().default(1000),
});

export const getTransactionsParamsSchema = z.object({
  p_store_id: resilientUuid,
  p_limit: z.number().int().positive().optional().default(1000),
});

export const getDashboardKpisParamsSchema = z.object({
  p_store_id: resilientUuid,
  p_date_from: z.string().nullable().optional(),
  p_date_to: z.string().nullable().optional(),
});

export const taxConfigurationSchema = z.object({
  id: z.string().regex(uuidRegex),
  name: z.string(),
  type: z.enum(["fixed", "percentage"]),
  value: z.coerce.number(),
  min_exempt: z.coerce.number().optional().nullable(),
  is_active: z.boolean().default(true),
  store_id: optionalResilientUuid,
});
