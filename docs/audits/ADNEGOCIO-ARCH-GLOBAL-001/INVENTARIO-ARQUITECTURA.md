# INVENTARIO-ARQUITECTURA — ADNegocio (2026-12-09)

> Estado estructural del repositorio `Nardian90/Costpro` @ `main e11b5257e`. Todas las cifras reproducibles con los comandos citados.

## 1. Stack y superficie

| Capa | Tecnología | Superficie medida |
|---|---|---|
| Framework | Next.js 16 (App Router) + custom server (server.ts, Socket.io, PM2 :3000) | 27 .tsx en app/ (100% server components), 74 dominios API |
| UI | React 19 + Tailwind 4 + shadcn/ui | 859 .tsx (649 components / 454 views / 27 app) |
| Estado | React Query (dominante, 166 archivos) + Zustand (9 stores) + Dexie (29) | 445 queryKeys |
| Datos | Supabase (Postgres + Auth + REST/PostgREST + Storage + Realtime) | 677 funciones public; 187 tablas; 3 canales realtime |
| Offline | SyncProvider + sync-engine + outbox Dexie + PWA (sw.js) | Canal único /api/sync/batch |
| Testing | Vitest + Playwright (core project) + batteries | ~584 unit/int + 90 e2e specs |
| Runtime | Bun 1.3.14 (frozen lockfile), Node en CI, Vercel deploy | build con flake conocido Turbopack/PostCSS |

Conteos base: 1.337 .ts · 117 hooks · 8 contextos propios+shadcn · 326 rutas API · 671 migraciones SQL (577 con timestamp, 256 en replay manifiesto) · 175 triggers · 728 índices.

## 2. El patrón objetivo (canónico, verificado en 9 dominios)

```
UI (hook react-query) → apiFetch → RUTA API (withAuth/withRole/withStoreAccess + Zod + CSRF/RL)
                                          ↓
                              SERVICIO DE DOMINIO src/server/<dominio>/{contracts,http,service}.ts
                                          ↓
                              RPC PostgreSQL (SECURITY DEFINER + search_path + ACL) o transacción
                                          ↓
                              auditoría (audit_logs) + idempotencia (idempotency_registry)
```

Implementado en: `recepciones` (ARCH-RECEPCIONES-PILOT-001), `inventario` (ARCH-INVENTORY-PILOT-001), `productos`, `parties` (PILOT-009 B), `roles` (PILOT-008), `solicitudes-materiales`, `cost-sheet-templates` (PILOT-010 B), + operaciones `pos-undo`, `audit`.

**Sin servicio de dominio** (lógica en rutas): finanzas (12 rutas + cash-*/fiscal/payrolls), producción (8), transferencias/devoluciones (via /api/reverse RPC_MAP), reportes, CxC/CxP (parcial — payments/route.ts de 3 flujos).

## 3. Canales de acceso a datos (inventario completo)

| Canal | Volumen | Estado |
|---|---|---|
| apiFetch → /api/* (escrituras) | 79 sitios (reconteo v2) | Canónico |
| fetch crudo → /api/* (escrituras) | 137 sitios (133 literales + 4 dinámicas → /api/stores) | Canónico (formato menos uniforme) |
| Lecturas directas UI → Supabase | 131 sitios, 46 tablas, 54 archivos | Declarado en allowlist UI (293 puntos / 108 archivos) |
| RPC lectura directo UI | 29 sitios | Aceptable (RPCs SD con gate interno) |
| **Escrituras directas UI → tabla** | **39 sitios / 14 archivos** | **Desviación (H-05)** |
| RPC escritura directo UI | 2 (manage_user_memberships, increment_user_usage) | Desviación menor |
| Storage upload directo | 2 (imágenes ofertas/tienda) | Tolerado (pendiente de gateway) |
| Sync offline | /api/sync/batch → RPCs canónicos | Canónico + idempotente |
| Realtime | 3 canales (preferencias, telegram, store-deleted) | Declarado |
| Rutas server → service-role | 134 rutas | Canal válido; 67 escriben directo sin RPC (H-06) |
| Rutas server → cliente sesión (RLS) | 80 rutas | Canal válido y preferible |
| Cron | 5 jobs (CRON_SECRET) | Gobernado |
| Webhooks | 2 (Stripe firma, Telegram secret+IP) | Firmados |

## 4. Infraestructura de gobierno (gates) — estado

| Gate | Qué vigila | Estado auditoría |
|---|---|---|
| Security CI Gate (7 checks) | ts-checks, ui-supabase, allowlist review, sql static, unit, sql db, security audit | PASS local + CI 8/8 merge |
| UI Supabase Direct Access | accesos directos UI ≤ línea base (293/108) | PASS — tendencia −33% |
| Writers Gate | 358 escritores Supabase en scripts con guards | PASS |
| Security Contract (Capa A/B/C) | surface 236 SD vs LIVE vs stream | PASS — 3 warnings C (H-14) |
| BOLA Contract Test | guards BOLA en endpoints (muestra 5) | PASS — **cobertura parcial** |
| SEC-003 Route Auth | auth en 326 rutas | PASS |
| CP-BRA-001 Business Rules | 36 reglas críticas | PASS estático |
| SQL Security Gate | SD/RLS/grants | PASS |
| Risk Scan | 37 riesgos registrados (22 OPEN) | PASS |
| Bundle Gate | presupuesto de bundles en build | En CI (no ejecutado local) |
| PTxxx guard | migraciones nuevas sin ERRCODE PTxxx | PASS (permanente) |
| Replay Manifest | fidelidad manifiesto E2E (256) | **GAP: no compara cuerpos vivos E2E vs prod (H-04)** |

## 5. Dependencias arquitectónicas críticas (mapa)

1. **create_sale_v2** — única puerta de venta; 39 códigos ERR_*; firma /36 prod vs /37 stream (CxC).
2. **Motor contable fin_*** — partida doble en PostgreSQL; posting disparado por RPCs de negocio (18 migraciones); nunca llamado desde frontend.
3. **idempotency_registry** — anti-replay de sync y checkout (UNIQUE key+operation).
4. **auth-middleware.ts** — withAuth/withRole/withStoreAccess: canal de autorización de las 326 rutas.
5. **sync-engine + /api/sync/batch** — canal único offline (backoff, conflictos humanos, lease).
6. **exchange_rates + store_exchange_rates** — autoridad de conversión USD/CUP (RLS verificado: USING true + WITH CHECK canManageStore en update).
7. **Autoridad temporal** — validate_active_store + get_global_max_operation_date + work-dates.
8. **e2e_migrations_replay_state** — registro de fidelidad de la BD aislada (con el gap H-04).
9. **Ledger §11g** — production_migration_ledger (96 filas / 88 versiones) — gobierno de aplicación productiva CP-INFRA-019.

## 6. Organización del código (observaciones)

- `src/server/<dominio>/` — el patrón a replicar (9 dominios).
- `src/services/` — capa cliente histórica PRE-gateway (15 servicios) con mezcla de responsabilidades (pick3 huérfano, bot-service con admin client).
- `src/hooks/api/` — 40+ hooks react-query correctos; algunos con doble mecanismo (useQuery + fetch nativo).
- `src/lib/` — 323 archivos: mezcla de lib compartida, integraciones, sync, cost-engine, ipv (23 archivos duplicando lógica server).
- `supabase/migrations/` — 671 archivos con gobernanza de inmutabilidad (replay manifest); `supabase/security-contract/` certifica el surface.
- `e2e/` — 90 specs + fixtures con guard de BD aislada fail-closed + hard-cleanup oficial.
- `audit-evidence/`, `docs/audits/`, `worklog/` — expedientes de misión (gobernanza documental excepcionalmente completa).
