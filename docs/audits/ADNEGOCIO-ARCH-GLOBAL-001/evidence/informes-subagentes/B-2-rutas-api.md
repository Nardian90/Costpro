# B-2 — Rutas API y gateways (informe de subagente, verificado)

> Subagente Task B-2 sobre `main e11b5257e`. 327 archivos route.ts (326 en /api + 1 redirect /fc). Nota de método: `src/app/api/reports/download/[runId]/route.ts` queda oculto a ripgrep por la regla .gitignore `download/` (negación incompleta) — conteos rg dan 325; total real 326.
> Hallazgos clave verificados de primera mano por el auditor principal: H-01 (estructura-costo, received-services/analysis), wrappers auth, dev-bypass.

## 1. Inventario

- **326 rutas /api**; 415 handlers: GET 168, POST 187, PUT 8, PATCH 29, DELETE 23.
- Estilos: `export const X = wrapper(...)` (~384) vs `export async function X` (~31). withTracing envuelve 232 archivos.
- 74 dominios de primer nivel. Mayores: inventory 46, catalog 25, whatsapp 16, telegram 15, stores 15, users 14, fin 12, material-requests/parties/production-orders 8 c/u, commissions/exchange-rates/physical-inventory 7, cash-report/cost-sheet-templates/cost-sheets/payrolls/product-cost-sheets/received-services 6, cron/reports 5, payments/transfers/usage/vale-salida 4, billing/cash-closures/cash-flow/fiscal/ofertas/pos/tenants/workers 3; 28 dominios con 1.

## 2. Autenticación

Patrón canónico = HOC wrappers sobre getServerSession (src/lib/auth.ts:37, JWT Supabase de cookies):

| Wrapper | Semántica |
|---|---|
| withAuth (auth-middleware.ts:99) | 401 sin sesión; enriquece session.user con profiles.role + memberships; RLS tenant best-effort; auto usage-tracking |
| withRole (:224) | 401/403 por rol global o membresía |
| withStoreAccess (:321) | 401/403/400; extrae storeId de query/body y verifica membresía activa; bypass admin/superadmin (límite tenant si USE_TENANT_RLS) |
| withSecurity (with-security.ts:60) | CSRF validateOrigin + rate limit (se anida en withAuth) |

Clasificación (326): withAuth solo 163 · withStoreAccess 57 · withAuth+withSecurity 54 · withRole 26 · withAuth+withRole 7 · getServerSession manual 5 · cron auth (CRON_SECRET) 5 · withAuth+withStoreAccess 2 · webhooks firmados 2 (billing/webhook firma Stripe; telegram/webhook secret+IP allowlist fail-closed) · **sin auth 3 = health (público por diseño), help-docs (markdown público), storefront/[slug] (vistas RLS + rate limit 60/min — CP-SEC-027)**.

**Dev-bypass** (`dev-token-bypass`, auth-middleware.ts:62-90): sesión admin con membresías de todas las tiendas activas. VERIFICADO: `src/lib/auth.ts:19` exige `ENABLE_DEV_BYPASS === 'true' && NODE_ENV !== 'production'` — inerte en producción (H-12 → deuda preventiva P4).

## 3. Validación Zod

- 225/326 (69%) usan .parse/.safeParse; 122 con schema local, 117 importan de @/validation, 8 de @/contracts.
- **.strict() solo 15 rutas** vs **.passthrough() 27** (H-11).
- Sin helper central de parse (0 resultados). Patrón inline safeParse → 400 flatten.
- 101 rutas sin Zod: 90 GET puros; **11 escrituras sin Zod** (billing/portal, billing/webhook raw, exchange-rates ×3, payrolls/[id]/{account,confirm,pay} sin body, stores/[id]/restore con withIdempotency, usage/flush, whatsapp/invitations/import CSV manual — importa z y no lo usa).

## 4. store_id (237 rutas)

| Patrón | # | Nota |
|---|---|---|
| Cliente → verificado por withStoreAccess | 59 | |
| Cliente → verificado manual canViewStore/canManageStore (lib/roles.ts:137,265) | 86 | p.ej. transfers, stores/[id]/archive |
| Cliente → autorizado dentro del RPC (p_user_id del JWT + has_store_access_as) | ~13+ | fin/statements, fin/posting, cash-closures/open, payrolls |
| Derivado del servidor (profiles.active_store_id) | 27 | payments:104-112, vale-salida (TRUST BOUNDARY documentado), fin/config |
| Cliente RLS-scoped (getSupabaseForSession con JWT usuario) | 51+29 | workers, commissions, accounts-payable, sales/summary, fin/documents |
| Verificación local ad-hoc | ~5 | ofertas/[ofertaId], product-cost-sheets, store-cost-templates |

**Anomalías confirmadas (H-01 — P1, verificadas por el auditor):**
1. `inventory/estructura-costo/route.ts` — storeId de searchParams (l.27) + getSupabaseAdminSafe (l.35) + 5 queries directas (products, receipt_items, service_cost_distributions, commission_reception_links, exchange_rates, l.39-90) **sin check de membresía ni canViewStore** → BOLA lectura cross-store (costos, comisiones, variación cambiaria).
2. `received-services/analysis/route.ts` — l.19: `storeId = searchParams.get('store_id') || session.user.id` (fallback insólito), createClient service-role inline (l.15), RPC get_product_cost_analysis **SECURITY DEFINER sin auth-check interno** (migración 20260625000001:172-207: SELECT directo sin has_store_access) → BOLA lectura cross-store.
3. `fiscal/{sales-book,purchases-book,tax-report}` — invocan RPC con chequeo interno `has_store_access(auth.uid())` PERO con cliente **service-role** (auth.uid() NULL) → fail-closed dudoso (disponibilidad).
4. Familia whatsapp (invitations, invitations/import, group, conversations, metrics) — importa el **singleton anon** de supabaseClient.ts:17 pese a withAuth → la identidad nunca llega a la BD (H-08).

## 5. Manejo de errores ERR_* → HTTP

- Sin mapping global. 3 estilos: catálogo `src/lib/api-errors.ts` (~60 claves i18n, 70 rutas) · if-chains `msg.includes('ERR_…')` inline (59 rutas, p.ej. purchase-orders:123-150 con 15 códigos) · excepciones tipadas por dominio (src/server/recepciones/http.ts:18-42, inventario, productos — patrón correcto de los gateways nuevos).
- extractErrorCode solo existe en sync (lib/sync/error-classification.ts:280).
- Status: 403 en 184 rutas, 409 en 42, 422 en 26.

## 6. Deuda / inconsistencias

- **163 rutas con .from() directo** (vs 109 con .rpc delegando a BD).
- **67 rutas con escritura directa** (insert/update/delete/upsert en el handler, sin RPC ni servicio) — ~51 con service-role (RLS bypassado, autorización vive solo en la ruta). Tablas: audit_logs ×9, stores ×5, tenants ×6, products ×4, product_cost_sheets ×7, commission_rules/productos, exchange_rates ×2, report_runs/definitions, telegram/whatsapp_invitations, fin_rule_versions, fin_opening_balances, price_commit_log, commission_payments, cost_sheets, ofertas, production_orders*, received_services, store_cost_templates, store_exchange_rates, sync_log, warehouses, workers, customers, product_lots, saved_analytics_views, payment_transactions… (H-06).
- **18 rutas con createClient inline** violando la factory supabase-admin.ts ("All API routes MUST use this"): service-types, cron ×3, ofertas ×3, product-cost-sheets, usage ×3, bot/chat, received-services ×3, exchange-rates ×2, catalog/bulk-import.
- **6 rutas usan el singleton anon en server**: cost-sheets/save (fallback), whatsapp ×5 familia, legal/incidents.
- Duplicados funcionales: /api/reverse (RPC_MAP genérico) convive con reversiones específicas ×7; /api/receive-to-warehouse solapa con /api/inventory/receptions/*.
- **Rutas muertas: /api/receive-to-warehouse y /api/diag-splash (0 referencias en app)**.

## 7. Rate limiting / CSRF

- src/proxy.ts: solo security headers + CSP nonce (exención /fc/*); sin auth/rate/CSRF.
- CSRF validateOrigin (lib/csrf.ts:23): **157/326 archivos** (103 directo + 54 withSecurity) → **62 rutas de escritura SIN CSRF** (catalog/* 14, material-requests 6, inventory/stock 10, exchange-rates 6, inventory/receptions 3, roles 2, telegram/whatsapp publish/preview 4, + 17 sueltas) (H-10). Helper: request sin header Origin se ACEPTA (l.36-38); bypass hardcoded a subdominios space-z.ai (l.62-67).
- Rate limit (lib/rate-limit.ts: Upstash→PostgreSQL rate_limit_buckets→memoria; fail-open por defecto): 206/326 archivos → **29 rutas de escritura sin rate limit** (H-10).
- Extras: idempotencia (lib/idempotency.ts), auto usage-tracking, tenant-limiter en sync.
