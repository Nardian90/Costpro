# DATA-ACCESS-MAP — Mapa de acceso a datos de ADNegocio (2026-12-09)

> Síntesis ejecutiva. Evidencia completa con archivo:línea en `evidence/informes-subagentes/B-1-data-access.md` y `B-2-rutas-api.md`. Método reproducible en cada sección.

## 1. Vista general (los 4 planos)

```
┌──────────────────────────────────────────────────────────────────────┐
│ PLANO 1 — NAVEGADOR                                                  │
│  components (649) + hooks (117) + services (15) + store Zustand (9)  │
│                                                                      │
│  ESCRITURAS: 216 vía /api/* (apiFetch 79 + fetch 137) ← CANÓNICO     │
│              (100% HTTP: 211 literales + 5 dinámicas verificadas)    │
│              39 directas a tablas (14 archivos)          ← H-05      │
│              2 RPC escritura + 2 Storage upload          ← menor     │
│  LECTURAS:   131 sitios .from() (46 tablas) + 29 RPC + 3 realtime    │
│              (superficie declarada: allowlist 293 puntos/108 archs)  │
│  OFFLINE:    outbox Dexie → /api/sync/batch → RPCs canónicos         │
│              (idempotencia, conflictos con resolución humana)        │
├──────────────────────────────────────────────────────────────────────┤
│ PLANO 2 — RUTAS API (326, 74 dominios)                               │
│  Auth: withAuth 163 · withStoreAccess 57 · withSecurity 54 ·         │
│        withRole 33 · cron 5 · webhooks firmados 2 · públicos 3       │
│  store_id: verificado en ruta (145+) · delegado al RPC (~13) ·       │
│            RLS de sesión (80) · derivado del perfil (27)             │
│  ** 2 rutas SIN verificación efectiva (H-01) **                      │
│  Escrituras directas en handler: 67 rutas (~51 service-role) (H-06)  │
│     ▸ re-medido 2026-12-28 (main 8b84c2e0): 68 rutas, 52 service_role │
│       (evidence/inventario-h06-f8.md) — F8 lotes 1-2: Comisiones      │
│       (reglas + pagos) → 64 rutas con escritura directa en handler  │
├──────────────────────────────────────────────────────────────────────┤
│ PLANO 3 — SERVICIOS DE DOMINIO src/server/* (9)                      │
│  recepciones · inventario · productos · parties · roles ·            │
│  solicitudes-materiales · cost-sheet-templates · pos-undo · audit    │
│  (patrón contracts/http/service — replicar en 7 dominios restantes)  │
├──────────────────────────────────────────────────────────────────────┤
│ PLANO 4 — POSTGRESQL (producción)                                    │
│  677 funciones (413 SD, search_path 413/413) · 187 tablas (RLS 100%) │
│  452 políticas · 175 triggers · ledger §11g (96 filas) ·             │
│  idempotency_registry · motor contable fin_*                         │
└──────────────────────────────────────────────────────────────────────┘
```

## 2. Las 39 escrituras directas UI→tabla (H-05) — por gravedad

> Reclasificación en 6 categorías con evidencia RLS/grants por tabla en DIAGNOSTICO §3 (H-05): solo `profiles.plan` sostiene P1; credenciales/financieras/config/mensajería P2; pick3 P3. Las 2 RPC de escritura y los 2 uploads Storage se cuentan aparte del total de 39.

### Críticas (acción de negocio sin puerta)
| Escritura | Archivo | Puerta que debería existir |
|---|---|---|
| `profiles.plan` (suscripción) | SettingsView.tsx:586 | ruta admin de planes |
| `ai_api_keys` CRUD | SettingsView.tsx:120/143/157 | ruta con cifrado server-side |
| `tax_configurations` update | SettingsView.tsx:478 | ruta con auditoría |
| ~~`cash_closures` insert/update~~ **RESUELTO F6d (M8, 2026-12-19)** | ~~cash-service.ts:24/40~~ | Puerta existente `/api/cash-closures/*`: fallback de apertura server-side + acción `declare` (arqueo server-side, 404 ajeno, auditoría con actor) |
| `products` update (visible_en_tienda) | SalesCatalogView.tsx:63 | **existe**: /api/inventory/stock/products/visibility |
| `products` update (precio/stock/bulk) | StoreCatalogView.tsx:289/326 | /api/catalog/products (bulk) |
| `profiles` update (active_store_id/perfil) | user-service.ts:92/125 | /api/user/preferences o /api/users |
| `telegram/whatsapp_messages` read_receipt | ×2 vistas | ruta de mensajería |

### Medias (config/operación)
`whatsapp_configs` upsert (WhatsAppConfigView:89) · `rss_feeds/rss_settings` CRUD (rss-service ×4) · `audit_logs` insert con admin client (bot-service.ts:223 — el gateway `src/server/audit` existe).

### ~~Baja (módulo huérfano, 0 consumidores UI)~~ RESUELTO F6e (M9, 2026-12-19)
~~pick3 ×19 (storage.ts ×5 + referral ×5 + subscription ×8 + Feedback ×1)~~ — **retirada INTEGRAL y DEFINITIVA del módulo pick3 por decisión del propietario** (ADNEGOCIO-LEGACY-PICK3-REMOVAL-001): el módulo completo (21 archivos de servicios + tipos + CSS móvil + 3 scripts de datos + assets + doc de referencia + cableado residual) fue ELIMINADO del código; la fábrica de cliente service-role en frontend desaparece con él. Las 19 escrituras se contabilizan como **retirada de funcionalidad heredada**, NO como migración a gateway. Reconteo v2 (script ahora repo-relativo): escrituras directas 26→7 (pick3 19→0; permanecen 7 ajenas: user-service ×2 = F6a-2, rss ×4, audit_logs ×1). Los objetos de BD (tablas pick3_*, funciones, triggers) PERMANECEN como datos históricos protegidos — su limpieza de esquema es una decisión técnica separada; la aplicación queda sin dependencia de ellos.

## 3. Excepciones legítimas (no deuda)

1. **Auth Supabase desde UI** (LoginForm, RegisterForm, ScreensaverOverlay): canal diseñado por la plataforma.
2. **Lecturas directas declaradas** (131 sitios/46 tablas): patrón aceptado por el gate con línea base decreciente (438→293→283→348*→334→332; *rebaselines documentados en F6b/F6c/F6d); no se propone eliminarlas para "mejorar el número".
3. **RPC de lectura directo** (29 sitios): RPCs SD con gate interno (get_dashboard_kpis, search_master_parties…).
4. **6 de 8 imports dinámicos** solo usan auth.getSession() para obtener el token de /api/*.
5. **Sync offline**: escribe por /api/sync/batch exclusivamente (comentario explícito l.310).

## 4. Rutas API — patrón de store_id y anomalías

Distribución del punto 1 del diagrama. Anomalías verificadas:
- **H-01**: estructura-costo + received-services/analysis (service-role + storeId del cliente sin check — BOLA).
- **H-08**: whatsapp ×5 con cliente anon sin identidad.
- **H-09**: fiscales ×3 dependen de auth.uid() en RPC invocado con service-role.
- 5 rutas con verificación ad-hoc local (ofertas, product-cost-sheets, store-cost-templates) — funcionales pero fuera del patrón uniforme.

## 5. Duplicación de lógica de acceso (dónde hay dos puertas)

| Dominio | Puerta server | Capa cliente paralela |
|---|---|---|
| Catálogo | src/server/productos (689 líneas) | src/services/catalog-service.ts (571) |
| Plantillas de costos | src/server/cost-sheet-templates (251) | services/cost-sheet-template-service.ts (337) |
| Mensajería | rutas telegram/whatsapp (15+16) | vistas que escriben directo + espejo de 12 vistas duplicadas |
| Nómina/finanzas | RPCs PostgreSQL + puertas del dominio: /api/cash-closures/* (F6d: TODAS las escrituras de turno) + **puerta src/server/finanzas (F7: TODA la familia /api/cash-report/* — 6 rutas como adaptadores delgados, canManageStore uniforme, cliente de sesión con RLS; fin del service_role artesanal de payment-totals)** · cash-service de SOLO LECTURA (F6d) · fórmula del esperado única en lib/cash-report/summary.ts (fórmula paralela muerta computeExpectedCash retirada por F7) |
| Costos | lib/cost-engine (server) | lib/ipv (Dexie local, 23 archivos) |
| Comisiones | **src/server/comisiones (F8 lotes 1 y 2: `/api/commissions/rules`(+`[id]`) y `/api/commissions/payments`(+`[id]`) como adaptadores delgados; cliente de sesión + RLS + membresía explícita; pago vía RPC `pay_commission` — FIN-014)** | — (sin canal paralelo en reglas ni pagos; la puerta conserva 10 escrituras directas centralizadas). Fuera de la puerta: `calculate`, `summary`, `worker-products` (lecturas) |
| Fichas de costo | **src/server/product-cost-sheets (F8 lote 3: `/api/product-cost-sheets` GET·POST·PATCH y `/api/product-cost-sheets/invalidate` como adaptadores delgados; cliente de sesión + RLS + membresía explícita espejo de `product_cost_sheets`; el producto debe pertenecer a la tienda declarada; excepciones admin acotadas tras acreditación por sesión: enlace FK `products.cost_sheet_id` y retirada de FC huérfana de otra tienda — OI-034)** | — (sin canal paralelo). Fuera de la puerta: `auto-generate`, `generate-from-template` (service_role vía `fc-generator-service`, escriben `products`), `recalculate` (lectura privilegiada), `quick-pdf` (puerta de auditoría) |

## 6. Cómo reproducir este mapa

1. Escrituras directas: `rg -U "\.from\([^)]*\)[\s\S]{0,400}?\.(insert|update|upsert|delete)\(" src/components src/hooks src/services` + verificación manual (script del informe B-1) — reconteo definitivo: `node docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/evidence/reconteo-escrituras-v2.mjs`.
2. apiFetch/fetch escrituras: reconteo v2 (ventana por llamada acotada por el inicio de la siguiente llamada — corrige el sangrado de la ventana fija de 700 chars del método B-1 §3, que sobrecontaba; salida: evidence/reconteo-escrituras-v2.json).
3. Auth de rutas: `node scripts/audit-route-auth.cjs` (SEC-003).
4. UI Supabase: `node scripts/ci-gate-ui-supabase.js` (línea base + allowlist).
5. BD: `scripts/arch-global-001-bd-metricas.mjs` (read-only, Management API).
