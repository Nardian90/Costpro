# DOMAIN-MATRIX — Matriz de dominios funcionales (2026-12-09)

> Síntesis ejecutiva; detalle con evidencia archivo:línea en `evidence/informes-subagentes/B-3-dominios.md`. Conteos de tests aproximados por archivo (solapamiento entre dominios).

## Matriz (14/14 dominios)

| # | Dominio | Estado arquitectónico | Fuente de verdad | Gateway principal | Fuera del gateway | Riesgo integridad | Riesgo seguridad | Duplicaciones | Tests e2e/unit | Prioridad |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | POS y ventas | **MADURO** | RPC create_sale_v2 (+void/reverse) | /api/pos/checkout + pos-undo | 0 escrituras UI | Medio (D1 trigger muerto) | Bajo | 4 RPCs de ajuste paralelos | 8/59 | P3 |
| 2 | Inventario | **MADURO** (puerta src/server) | RPC register_stock_movement | /api/inventory/** + src/server/inventario | 10 escrituras products desde vistas vecinas | Medio (RPCs de emergencia vivas) | Medio (H-01 estructura-costo) | flujo dual quick/draft | 5/24 | P2 |
| 3 | Recepciones | **MADURO** (primer piloto) | RPC register_reception family | /api/inventory/receptions/** (14 subrutas) | PATCH legacy received-services | Bajo | Medio (H-01 analysis) | contrato lista 2 RPCs revocadas | 5/23 | P2 |
| 4 | Finanzas | **FRAGMENTADO** | Motor PostgreSQL fin_* (correcto) | /api/fin/** — SIN servicio TS | lógica de caja en vista+ruta+lib | Medio (H-13 drift fin f2/f5) | Bajo | caja ×3 capas (3.546+775+lib) | 11/90 | **P1** |
| 5 | CxC / CxP | **EN TRANSICIÓN** | RPC register_supplier_payment* + create_sale_v2 (p_transfer_pending) | /api/payments, /api/accounts-*, src/server/parties | cálculo de saldos EN la ruta accounts-receivable | Medio (CxC §11g pendiente) | Medio | payments/route.ts 3 flujos | 2/18 | **P1** |
| 6 | Transferencias y devoluciones | **PARCIAL** | RPC create/confirm/cancel_transfer, create_devolution_v2 | /api/transfers, /api/devolutions, /api/reverse (RPC_MAP) | sin puerta src/server; V1≡V2 sin refactor (comentario) | Bajo | Bajo | reversión genérica vs 7 específicas | 2/15 | P3 |
| 7 | Producción | **PARCIAL** | RPC create/close_production_order_v2, withdraw_v3 | /api/production-orders/** — sin servicio TS | 2 RPCs withdraw deprecadas vivas | Bajo | Bajo | PDF supervisor hardcodeado | 1/6 | P3 |
| 8 | Catálogo maestro | **EN TRANSICIÓN** | master_products/products + RPCs master_* | /api/catalog/** + src/server/productos | **escrituras products directas ×2 vistas** + recalculate-on-price-change | Medio | Medio (H-05) | catalog-service.ts (571) duplica server | 9/54 | **P1** |
| 9 | Costos / cost sheets | **EN TRANSICIÓN** | RPC save_product_cost_sheet + motor TS cost-engine | /api/cost-sheets/** + src/server/cost-sheet-templates | escritura product_cost_sheets desde hook | Bajo | Bajo | 2 sistemas de plantillas; isPercent deprecated | 4/19 | P2 |
| 10 | Reportes y analítica | **FRAGMENTADO** | report_runs + Storage + RPCs KPI | /api/reports/** + report-service | DynamicAnalyticsCenter llama RPCs directo | Bajo | Bajo | **IPV Dexie duplica lógica server** | 2/61 | P2 |
| 11 | Documentos y PDFs | **FRAGMENTADO** | libs TS (lib/export ×15, lib/legal ×4) | /api/docs + rutas */pdf dispersas | generación en componentes del navegador | Bajo | Bajo | 3 capas de generación | 3/61 | P3 |
| 12 | Usuarios y permisos | **MADURO con grietas** | RPC managed_* + user_preferences gateway | /api/users/**, /api/roles + src/server/roles, /api/user/preferences | **SettingsView escribe plan/taxes/ai_keys** | Medio | **Alto (H-05 plan)** | 3 fuentes de permisos | 8/50 | **P1** |
| 13 | Sync offline | **MADURO** | sync-engine + outbox → RPCs canónicos | /api/sync/batch (único canal) | catálogo Dexie IPV paralelo | Medio (R-IF-2 certifica estado drift) | Bajo | TODOs textuales | 2/16 | P2 |
| 14 | Config y administración | **EN TRANSICIÓN** | RPCs create_store_with_membership, reset_store_data… | /api/stores/**, /api/tenants… | **mensajería escribe 12+ tablas desde UI**; Stripe sin integrar | Medio (reset destructivo con snapshots) | Medio (H-08) | espejo WhatsApp/Telegram 5.180 líneas | 18/90 | **P1** |

## Lectura de la matriz

- **Maduros (5):** POS, inventario, recepciones, sync, usuarios y permisos ("maduro con grietas": la puerta existe y está testeada, pero SettingsView escribe plan/taxes/ai_keys por fuera) — el patrón de puerta funciona y está testeado.
- **En transición (4):** catálogo, costos, CxC/CxP, config — tienen puerta pero conviven con desvíos activos (los H-05 se concentran aquí).
- **Fragmentados (3):** finanzas, reportes, PDFs — lógica repartida en capas; finanzas es el más crítico por volumen (11 e2e, 90 unit, caja triplicada).
- **Parciales (2):** transferencias/devoluciones y producción — funcionales con deuda declarada en comentarios.

Suma de categorías = 14 dominios (5+4+3+2), consistente con las 14 filas de la matriz. Nota: la fila 12 (usuarios) se clasifica "MADURO con grietas" y se cuenta en maduros; la fila 5 (CxC/CxP) está "EN TRANSICIÓN" según su fila.

**Dominios con operación fuera del gateway (los 7 focos exactos):**
1. `products` ×3 archivos de UI (dominio 8)
2. `profiles.plan` + `tax_configurations` + `ai_api_keys` (dominio 12 — SettingsView)
3. `cash_closures` (dominio 4 — cash-service)
4. mensajería telegram/whatsapp ×6 tablas (dominio 14)
5. `audit_logs` desde bot-service (dominio 14)
6. `rss_*` (dominio 14)
7. pick3 ×19 (módulo huérfano — eliminar, no migrar)

## Cobertura de pruebas por dominio (de METRICS.json)

POS 8/59 · Inventario 5/24 · Recepciones 5/23 · Finanzas 11/90 · CxC 2/18 · Transferencias 2/15 · Producción 1/6 · Catálogo 9/54 · Costos 4/19 · Reportes 2/61 · PDFs 3/30 · Usuarios 8/50 · Sync 2/16 · Config 18/90.

**Gaps de cobertura relativos:** producción (1 e2e), CxC/CxP (2), transferencias (2), reportes (2 — superficie grande), sync (2 — crítico pero bien testeado en integración 16).
