# B-1 — Mapa de acceso a datos frontend (informe de subagente, verificado)

> Informe generado por subagente de exploración (Task B-1) sobre el árbol en `main e11b5257e`.
> Ámbito: `src/components`, `src/hooks`, `src/services`, `src/store` (`src/contexts` no existe; `src/store` = 7 archivos Zustand, 0 accesos Supabase).
> Método: patrones grep exactos + script Python para clasificación de escrituras (ventana de 700 chars tras apiFetch/fetch). Hallazgos P1 verificados de primera mano por el auditor principal (H-01, H-05).

## 1. Conteos por categoría

| # | Categoría | Patrón | Resultado |
|---|-----------|--------|-----------|
| 1a | Import del cliente Supabase | `from '@/lib/supabase...'` + dinámicos | **100 archivos** (44 components + 44 hooks + 12 services); 92 estáticos, 8 solo-dinámicos |
| 1b | `.from('tabla')` LECTURA | `\.from\(\s*['\"`][\w]+['\"`]\s*\)` | 170 sitios en 58 archivos, 46 tablas → 131 de lectura. Top: products 22, profiles 11, pick3_referrals 11, stores 10, transactions 9 |
| 1c | `.from()` + insert/update/upsert/delete | regex multilínea + verificación | **39 sitios en 14 archivos** (22 update, 11 insert, 3 upsert, 3 delete) |
| 1d | `.rpc()` directo | `\.rpc\s*\(` | 31 sitios en 20 archivos; 17 RPCs literales + 4 por variable; **2 de escritura** (manage_user_memberships, increment_user_usage); resto lectura (get_transactions, get_dashboard_kpis ×3, search_master_parties ×4…) |
| 1e | Canal realtime | `.channel(` | 3 sitios: useUserPreferences.ts:159, useTelegramRealtime.ts:72 (huérfano), useStoreDeletedMonitor.ts:62 |

## 2. ESCRITURAS DIRECTAS desde UI (39 sitios / 14 archivos) — hallazgo H-05

### 2.1 Componentes (11 sitios — todos negocio real)

| Archivo:línea | Método | Tabla | Nota |
|---|---|---|---|
| views/terminal/views/pos/SalesCatalogView.tsx:63-64 | update | products | toggle visible_en_tienda (existe ruta /api/inventory/stock/products/visibility que se bypassa) |
| views/terminal/views/settings/SettingsView.tsx:120/143/157 | insert/update/delete | ai_api_keys | credenciales API IA |
| views/terminal/views/settings/SettingsView.tsx:478 | update | tax_configurations | activar impuesto |
| views/terminal/views/settings/SettingsView.tsx:586 | update | profiles | **CRÍTICO: cambia plan (suscripción)** |
| views/terminal/views/stores/StoreCatalogView.tsx:289/326 | update | products | edición inline precio/stock + bulk |
| views/terminal/views/telegram/TelegramConversationsView.tsx:141 | update | telegram_messages | read_receipt |
| views/terminal/views/whatsapp/WhatsAppConfigView.tsx:89 | upsert | whatsapp_configs | config bot por tienda |
| views/terminal/views/whatsapp/WhatsAppConversationsView.tsx:131 | update | whatsapp_messages | read_receipt |

### 2.2 Servicios (28 sitios — 10 negocio real + 18 pick3 huérfano)

- `bot-service.ts:223` — insert audit_logs con cliente **admin** + fallback (el gateway `src/server/audit` existe y fue creado para esto)
- `cash-service.ts:24,40` — insert/update cash_closures
- `user-service.ts:92,125` — update profiles
- `rss-service.ts` — CRUD rss_feeds/rss_settings (4 sitios)
- pick3 (huérfano, 18 sitios): storage.ts (5 escrituras + **fábrica de cliente service-role** en src/services/pick3/storage.ts:30-43 con process.env.SUPABASE_SERVICE_ROLE_KEY), referral.service.ts (5), subscription.service.ts (8), FeedbackService.ts (1)

### 2.3 RPC de escritura directo

- `src/hooks/api/useUsers.ts:284` — manage_user_memberships (mutación de membresías)
- `src/services/usage-service.ts:52` — increment_user_usage

### 2.4 Auth esperada + Storage

- Auth (canal Supabase por diseño): LoginForm.tsx:168,221; RegisterForm.tsx:142; ScreensaverOverlay.tsx:220
- Storage upload directo: OfertaFormPanel.tsx:95, StoreEditForm.tsx:218

## 3. apiFetch / fetch para escrituras

| Vía | Total sitios | Escrituras | Distribución |
|---|---|---|---|
| apiFetch (src/lib/api-fetch.ts:14, inyecta Bearer + des-serializa errores Zod) | 246 | **133** | POST 100 / PUT 4 / PATCH 20 / DELETE 9 |
| fetch crudo | 229 | **142** | POST 107 / PUT 5 / PATCH 21 / DELETE 9 — 130/142 a /api/* |

Ejemplos representativos (15): useRegisterPayment:59 → POST /api/payments; useReverseDocument:65 → /api/reverse; useDocumentActions:81,100 → /api/pos/undo,/api/reverse; useReceptions:207..317 → void/draft/confirm/delete; useCashFlow:164,195 → /api/cash-flow(+reverse); useOfertas:119..164; useMasterCatalog:143..328; useInventory:192; InventoryAdjustmentsView:146..807; useCrearValeSalida:98..153; WorkersView:344..3250; NominasTab:260..621; WarehousesView:76; UsageMonitoringView:198,210; catalog-service:384.

## 4. Mecanismo sync offline (evidencia)

- UI → cola local (outbox Dexie) → **POST /api/sync/batch** → RPCs canónicas. NO escribe directo a Supabase online.
- SyncProvider.tsx (71 líneas) monta useSync + syncEngine con JWT; intervalo 30 s.
- useSync.ts: addToQueue(entity, op, payload) → offlineStorage; lotes de 25 → fetch('/api/sync/batch', Bearer).
- offline-storage.ts: claves sync_queue, offline_snapshot, cp_pos_002_sale_intents; prioridades sale/payment 1, reception 2, transfer 3, inventory 4; reserva de stock derivada de la cola; lease entre pestañas (sync-lease.ts).
- sync-engine.ts: "Route ALL operations through /api/sync/batch" (l.310) → create_sale_v2, register_reception, adjustment, transfer (ruta l.317-338).
- Idempotencia: idempotencyKey por confirmación (servidor: idempotency_registry UNIQUE(key,operation)).
- Conflictos: sin auto-merge; servidor clasifica conflict_integrity/conflict_business/unknown_4xx → status conflict → resolución humana (OfflineConflictResolver.tsx:65, discard vía POST /api/sync/discard en useUnresolvedSales.ts:130). Backoff exponencial full-jitter 1s→60s ×8 → retry_exhausted. 401 → pausa global.

## 5. Comparación con allowlist UI Supabase

| Métrica | Valor |
|---|---|
| Baseline gate (2026-12-02) | 143 archivos / 438 puntos / 613 ocurrencias |
| Allowlist files | 108 archivos |
| Conteo propio (dirs auditados) | 100 archivos con acceso |
| **Archivos con acceso NO en allowlist** | **5 (todos src/services, no importados por UI)**: bot-service.ts, pick3/storage.ts, pick3/referral.service.ts, pick3/subscription.service.ts, pick3/FeedbackService.ts — concentran 23 de las 39 escrituras directas pero viven en la capa servicios sin consumidor UI (HelpLauncher.tsx:97 documenta el retiro de las vistas pick3) |

## Síntesis

- **Dominante y conforme**: escrituras vía /api (275 sitios) y sync offline vía /api/sync/batch con idempotencia + resolución humana.
- **Desviaciones**: 39 escrituras directas (H-05); 2 RPC de escritura directas; 2 uploads Storage; 1 factory service-role en pick3/storage.ts; 1 admin-client en bot-service.ts.
- **Lecturas directas**: 131 sitios en ~54 archivos, 46 tablas, 29 RPCs lectura, 3 canales realtime — superficie declarada en allowlist, sin crecimiento neto en los dirs auditados salvo los 5 archivos de servicios no listados.
