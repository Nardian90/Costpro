# B-3 — Matriz de dominios funcionales (informe de subagente)

> Subagente Task B-3 sobre `main e11b5257e`. RPCs vivas desde contract-surface.sql (236 SD write) + pg_proc (677). Conteos unitarios por archivo (aproximados, con solapamiento). 90 specs e2e (70 e2e/ + 20 e2e/flows/), ~584 archivos de test.

## Tabla resumen

| # | Dominio | Gateway canónico | Fuente de verdad | #e2e | #unit/int | Deuda principal |
|---|---------|------------------|------------------|------|-----------|-----------------|
| 1 | POS y ventas | /api/pos/checkout + src/server/pos-undo | RPC create_sale_v2 / void_transaction / reverse_transaction_v2 | ~8 | ~59 | 3 RPCs de ajuste post-venta paralelos; ruta de 645 líneas |
| 2 | Inventario y movimientos | /api/inventory/** + src/server/inventario (1.512 líneas) | RPC register_stock_movement, perform_inventory_adjustment | ~5 | ~24 | RPCs históricas de consolidación vivas; flujo dual quick/draft |
| 3 | Recepciones y compras | /api/inventory/receptions/** + src/server/recepciones (1.433 líneas) | RPC register_reception, receive_against_po, create_received_service_v2 | ~5 | ~23 | PATCH legacy en received-services; contrato lista 2 RPCs ya revocadas |
| 4 | Finanzas y contabilidad | /api/fin/**, /api/cash-*** — SIN servicio TS único | Motor partida doble PostgreSQL (fin_post_document, triggers) | ~11 | ~90 | Lógica de caja triplicada (vista 3.546 + ruta 775 + lib) |
| 5 | Cuentas por cobrar/pagar | /api/accounts-*, /api/payments, /api/parties + src/server/parties | RPC register_supplier_payment(_multi/_batch), register_sale_receivable_payment | ~2 | ~18 | payments/route.ts mezcla 3 flujos; cálculo CxC en la ruta |
| 6 | Transferencias y devoluciones | /api/transfers, /api/devolutions, /api/reverse (RPC_MAP) | RPC create/confirm/cancel_transfer, create_devolution_v2, reverse_*_v2 | ~2 | ~15 | "sin refactor propio (V1≡V2)" según comentario; sin puerta src/server |
| 7 | Producción y órdenes de trabajo | /api/production-orders/** — SIN servicio TS | RPC create/close_production_order_v2, withdraw_production_item_v3 | 1 | ~6 | 2 RPCs withdraw deprecadas vivas; supervisor hardcodeado en PDF |
| 8 | Catálogo maestro y productos | /api/catalog/** + src/server/productos | RPC create/update/activate_master_product, bulk_update_products | ~9 | ~54 | Escrituras products directas desde 2 vistas; catalog-service.ts cliente duplica capa server |
| 9 | Costos y cost sheets | /api/cost-sheets, /api/product-cost-sheets, /api/cost-sheet-templates + src/server/cost-sheet-templates | RPC save_product_cost_sheet, upsert_store_cost_template; motor TS lib/cost-engine | ~4 | ~19 | 2 sistemas de plantillas paralelos; inflation_impact TODO |
| 10 | Reportes y analítica | /api/reports/** + services/report-service.ts | Tablas report_runs + Storage reports; RPCs KPI batch | ~2 | ~61 | Módulo IPV (Dexie) duplica costEngine/StockService del servidor |
| 11 | Documentos y PDFs | /api/docs (OpenAPI), rutas */pdf dispersas | Libs TS lib/export (15 archivos), lib/legal (sc201/204/212/216) | ~3 | ~61 | Generación PDF en 3 capas |
| 12 | Usuarios, preferencias y permisos | /api/users/**, /api/roles + src/server/roles, /api/user/preferences | RPC managed_*_user(_v2), manage_user_memberships; tabla user_preferences | ~8 | ~50 | SettingsView escribe profiles.plan/tax_configurations directo; 3 fuentes de permisos |
| 13 | Sincronización offline | /api/sync/batch, /api/sync/discard | lib/sync/sync-engine + outbox Dexie → RPCs canónicas | ~2 | ~16 | Catálogo local Dexie (IPV) duplicado; TODOs textuales en sync-engine |
| 14 | Configuración y administración | /api/stores/**, /api/tenants, /api/organizations, /api/exchange-rates… | RPC create_store_with_membership, soft_delete_store, reset_store_data | ~18 | ~90 | Escrituras directas WhatsApp/Telegram configs desde UI; Stripe sin claves |

## Detalles clave por dominio (extracto)

**1. POS:** /api/pos/checkout (645 líneas) es "the ONLY supported online sale path" (l.29); usePOSCheckout → fetch('/api/pos/checkout'):496; offline reutiliza create_sale_v2 vía /api/sync/batch:317. Coexisten adjust_sale_payment + regularize_sale_payment + adjust_total_amount + update_transaction_taxes (puerta PILOT-009). Módulo pick3 (lotería, 23 archivos) vive en el mismo repo.

**2. Inventario:** src/server/inventario = "PUERTA DE DATOS POR DOMINIO" (piloto ARCH-INVENTORY-PILOT-001). RPCs de emergencia vivas: sync_product_stock, sync_inventory_from_products, reconcile_stock. Flujo doble de ajustes /adjust (rápido) vs /adjustments (borrador-confirmación).

**3. Recepciones:** primer dominio piloto con puerta (ARCH-RECEPCIONES-PILOT-001); 14 subrutas; PATCH legacy con comentarios de compatibilidad (received-services l.30,276,455,588); 20261126153000 revocó RPCs legacy pero el contrato aún lista delete_pending_reception, link_receipts_to_service.

**4. Finanzas:** motor 100% BD (fin_post_document nunca llamado desde frontend; posting disparado por create_sale_v2, register_reception…). SIN src/server/fin. CashReportView.tsx 3.546 líneas; /api/cash-report 775; "Carve USD legacy" en cash-flow/ledger:147,225-227.

**5. CxC/CxP:** payments/route.ts mezcla pago proveedor + comisiones + lote OT (l.150,266,336); accounts-receivable/route.ts calcula saldos con lecturas directas (l.104-144) — lógica de dominio en la ruta.

**6. Transferencias:** comentarios explícitos en /api/reverse:60,62 "transfer/devolution sin refactor propio (V1≡V2)"; sin puerta src/server.

**7. Producción:** withdraw_production_item_deprecated_{6,9}arg vivas; production-orders/[id]/pdf:118 `supervisor_name: 'PEDRO INFANTE' // TODO: hacer dinámico`.

**8. Catálogo:** StoreCatalogView:289-292,326-329 y SalesCatalogView:63-65 actualizan products directo; lib/integration/recalculate-on-price-change.ts:241 actualiza products.cost_sheet_id desde hook cliente; catalog-service.ts (571 líneas) coexiste con src/server/productos.

**9. Costos:** 2 sistemas de plantillas (cost-sheet-templates vs store-cost-templates); costeo-dinamico/engine.ts:71 `inflation_impact: 0, // TODO`; @deprecated isPercent en contracts/cost-sheet.ts:60.

**10. Reportes:** IPV (lib/ipv/, 23 archivos, Dexie con StockService/costEngine/catálogo local propio) duplica lógica de servidor; DynamicAnalyticsCenter llama RPCs directamente.

**11. PDFs:** 3 capas (lib/export, lib/legal, generación en componentes del navegador).

**12. Usuarios:** SettingsView escribe directo ai_api_keys/tax_configurations/profiles.plan; useUserPreferences ya migrado a gateway (l.105).

**13. Sync:** /api/sync/batch (464 líneas) reutiliza RPCs canónicos; TODOs textuales en sync-engine:159,225,239.

**14. Config:** WhatsApp/Telegram escriben configs desde el navegador (12+ tablas); bot-service.ts:223 inserta audit_logs desde cliente (el gateway server/audit existe); Stripe sin integrar (subscription.service.ts:592,618 TODO); stores/reset + backup/restore son destructivas con snapshots.

## Observaciones transversales

- Patrón "PUERTA DE DATOS POR DOMINIO" (src/server con contracts/http/service) en 7 dominios: recepciones, inventario, productos, parties, roles, solicitudes-materiales, cost-sheet-templates (+pos-undo, audit por operación). **Sin servicio: finanzas, producción, transferencias, devoluciones, reportes.**
- Deuda viva en contrato BD: 236 RPCs SD write; *_deprecated_* ×2-3; familia pick3 sin relación con el ERP.
- Solo 5 TODO/FIXME textuales en src/ (3 pick3, 1 costeo, 1 production-orders) — la deuda real está en comentarios narrativos de misión.
- 671 migraciones con ciclos de remediación encadenados; finanzas y recepciones concentran las correcciones retrospectivas.
