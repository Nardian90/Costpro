# ADNEGOCIO — STRIPE WEBHOOK INBOX & TENANT AUDIT ARCHITECTURE DESIGN 001

**Misión:** `ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001`
**Repositorio:** `Nardian90/Costpro`
**Fecha:** 2026-12-24
**Base de referencia verificada:** `main = f8140bac496472ae2907eaf6b24b7e20a9473827`
**PRs relacionados (no modificados):** #1901 (política fail-closed R-20) · #1905 (tratamiento de errores de writers de auditoría)
**Naturaleza:** informe de arquitectura. **0 código de aplicación, 0 migraciones, 0 DDL/DML en bases de Costpro, 0 cambios de comportamiento.**

**Convención de etiquetas de evidencia** (exigida en §13 de la misión):

| Etiqueta | Significado |
|---|---|
| **[MEDIDO]** | Hecho observado directamente: código leído (ruta:línea), respuesta de API oficial de GitHub, introspección read-only de la BD aislada CostproE2E (solo `SELECT` vía Management API), o ejecución de la simulación §10 |
| **[INFERIDO]** | Consecuencia lógica de hechos medidos, sin reproducción en vivo (se declara el razonamiento) |
| **[PROPUESTA]** | Decisión de diseño recomendada, pendiente de aprobación/implementación |
| **[PENDIENTE]** | No verificable o no decidible en esta misión; se indica qué autorización lo habilitaría |

---

## 0. Resumen ejecutivo

1. **[MEDIDO]** El flujo actual de webhooks de Stripe (`src/app/api/billing/webhook/route.ts`, 101 líneas en `main`) deduplica mediante una **consulta no atómica** a `audit_logs.metadata->>stripe_event_id`, no verifica el `error` de sus efectos (en `main`), y persiste su única marca de idempotencia en `audit_logs` con `table_name='tenants'` **sin `store_id`**.
2. **[MEDIDO]** La migración R-20 de #1901 (`20261222120000_cp_sec001_audit_global_tables_whitelist.sql`) endurece el CHECK `audit_logs_store_id_check` a la forma `store_id IS NOT NULL OR (table_name IS NOT NULL AND table_name ∈ {7 globales})`. `tenants` **no** está en la lista ⇒ **[INFERIDO]** tras la aplicación de #1901, el INSERT de auditoría del webhook falla de forma **determinista** (23514) ⇒ la deduplicación por `audit_logs` queda **estructuralmente muerta** para este flujo. #1905 no repara esto: hace el fallo visible (`audit_logged:false`) pero no restaura persistencia.
3. **[MEDIDO]** Hallazgos adicionales de la lectura del código: (a) el SDK de `stripe` **no está** en `package.json` ni `bun.lock` ⇒ `verifyWebhookSignature` captura `MODULE_NOT_FOUND` y devuelve `null` ⇒ el endpoint responde **400 a toda entrega** (billing deshabilitado en runtime); (b) `audit_logs.record_id` es `uuid` [MEDIDO en E2E] y el webhook inserta `record_id: metadata.tenant_id || 'unknown'` ⇒ para eventos sin `tenant_id` en metadata (todos los `customer.subscription.*` e `invoice.paid` actuales) el INSERT falla con 22P02 [INFERIDO]; (c) el mapeo de estados de `customer.subscription.updated` convierte `trialing`/`unpaid`/`incomplete` en `cancelled` (route.ts:185 en #1905); (d) `invoice.paid` puede **resucitar** un estado `active` tras un `subscription.deleted`.
4. **[PROPUESTA]** Se diseña un **inbox persistente** `billing_webhook_events` (independiente de `audit_logs`) con: unicidad de `stripe_event_id` garantizada por la BD, máquina de estados `RECEIVED → PROCESSING → PROCESSED` (+`RETRYABLE_FAILED`, `DEAD_LETTER`, `PENDING_RECONCILIATION` §6.4 — eventos ambiguos sin resolución canónica, reclamables; `SKIPPED_STALE`/`APPLIED_CANONICAL`/`SKIPPED_CANONICAL_NOOP` no son estados: son **outcomes** de `PROCESSED` — alineación P2-B Codex 2026-12-24 + ronda 7), **reclamación atómica** por `UPDATE` condicional con lease temporal, guard de versión anti-regresión por tenant, persistencia de los **inputs de efecto normalizados** en la propia fila (P2-A: la recuperación no depende de una segunda entrega de Stripe) y una **única transacción** (RPC transaccional) que coordina reclamación → efectos (`tenants`+`profiles`) → auditoría de negocio (`user_audit_log`) → marcaje `PROCESSED` con `outcome`.
5. **[MEDIDO]** La garantía del mecanismo de bloqueo elegido fue **demostrada por simulación** con procesos reales paralelos (SQLite efímero local; **sin** tocar CostproBD ni CostproE2E): **31/31 escenarios PASS** (ronda 10 ADNEGOCIO-4BR-002: +S20k/S20l/S21/S22), incluyendo dos entregas simultáneas del mismo `stripe_event_id`, dos workers reclamando el mismo evento, caída en cada punto del flujo (tras persistir, durante la transacción, tras commit antes de responder) y vencimiento de lease, la preservación del plan específico del tenant durante la recuperación (S19a–S19e: renovación de un tenant `enterprise` no lo degrada a `pro` — no existe plan por defecto; la eliminación establece `free`; sin estado local → `SKIPPED_NO_TENANT` fail-closed), **y el tratamiento de eventos del mismo segundo como AMBIGUOS con reconciliación canónica** (S20a–S20i: `event.created` tiene precisión de segundos — un empate jamás descarta un evento legítimo; sin resolución canónica el evento queda `PENDING_RECONCILIATION`, sin efectos y sin pérdida). La validación PostgreSQL real queda [PENDIENTE] de autorización de implementación (CostproE2E, transacciones reversibles).
6. **[PROPUESTA]** Respuesta verificable a la pregunta rectora (§13): si Stripe entrega el mismo evento simultáneamente y el proceso se interrumpe en cualquier punto, la combinación (unicidad PK de recepción + claim atómico + transacción única de efectos+marcaje + lease expirable) produce **cero efectos duplicados, cero eventos perdidos y cero auditorías descartadas en silencio** — cada interrupción deja el sistema en un estado recuperable cuya continuación está definida por la máquina de estados.
7. **[PROPUESTA]** #1905 debe conservarse como **mitigación temporal** (fallo visible, sin éxito falso) y ser **sustituido** por la arquitectura inbox/worker recomendada; no debe considerarse solución definitiva. **[MEDIDO]** su suite de 13 pruebas es secuencial y con mocks: no demuestra concurrencia.
8. **[PROPUESTA]** Para el alcance de auditoría se propone una clasificación de **cuatro ámbitos** (GLOBAL / TENANT_SCOPED / STORE_SCOPED / UNKNOWN) con la columna `tenant_id` en `audit_logs` como DDL **propuesto en documento** (no ejecutado). **No se clasifica `tenants` ni `system_metrics` como GLOBAL**; su clasificación queda como decisión pendiente del propietario (§8.6). Las 7 globales históricas y las 42 STORE_SCOPED documentadas se preservan.

---

## 1. Autorización y límites (cumplimiento)

**Autorizado y realizado:** investigación, análisis arquitectónico, diseño de alternativas, simulación no destructiva (§10) y documentación técnica.

**Respetado expresamente en esta misión** [MEDIDO — verificación por ausencia en el diff del PR de diseño]:

| Prohibición | Cumplimiento |
|---|---|
| Crear/modificar migraciones SQL | El DDL del inbox (§12-D) existe **solo como documento**; el diff del PR no añade archivos en `supabase/migrations/` |
| Ejecutar DDL/DML en bases de datos | CostproBD y CostproE2E: solo introspección read-only (`SELECT`/`information_schema`/`pg_catalog` vía Management API sobre el ref aislado `lguovmvrozxgssupkwpf`, con guard que rechaza cualquier otro ref y cualquier statement no-SELECT). La simulación de concurrencia usa un archivo SQLite **efímero local** fuera de Costpro |
| Crear tablas/columnas/índices/RPC/triggers/RLS | Ninguno creado (el diseño los propone como documento) |
| Implementar la arquitectura en el webhook | `src/app/api/billing/webhook/route.ts` y `src/lib/**` intactos en el diff |
| Modificar #1901 o #1905 | Ningún push a `fix/risk-20-20261222` ni `fix/audit-writers-error-handling-20261223` (verificado: sus HEAD siguen en `dd93031…` y `42c3e84…`) |
| Fusionar PRs / aplicar en producción / tocar R36 | No fusionado; checkout principal local (`/home/z/my-project/Costpro`, rama `fix/arch-r36-branch-protection` con sus modificaciones) **sin tocar** — todo el trabajo en clon aislado `/home/z/my-project/work/Costpro-design` |
| Clasificar `tenants`/`system_metrics` como GLOBAL | El diseño los presenta como **opciones con análisis** y decisión pendiente del propietario (§8.6) |
| Excepciones a R-20 | Ninguna; el modelo propuesto ENDURECE la taxonomía (§8) |

---

## 2. Preflight y contexto (evidencia verificada)

### 2.1 Estado de Git y GitHub [MEDIDO — API oficial, 2026-12-24]

| Ítem | Valor medido |
|---|---|
| `main` (remoto) | `f8140bac496472ae2907eaf6b24b7e20a9473827` — coincide con la base de referencia de la misión |
| PR #1901 | `open`, no fusionado; head `fix/risk-20-20261222 @ dd93031741a7ab3741398e025e7821ea614bb002`; base `main @ f8140bac…`; 13 archivos (+1700/−26); commit status `Vercel: success`; hilos de revisión **7/7 RESOLVED** (GraphQL `reviewThreads.isResolved`) |
| PR #1905 | `open`, no fusionado; head `fix/audit-writers-error-handling-20261223 @ 42c3e84c873930b969ba31badc3be119afa72fd8`; base `main @ f8140bac…`; 4 archivos (+830/−39); commit status `Vercel: success`; hilos **2/2 RESOLVED** |
| Contenido de #1901 | Confirmado: única solución SQL de R-20 (`20261222120000_cp_sec001_audit_global_tables_whitelist.sql`) + registro de clasificación (`docs/quality/business-rules/audit-table-classification.json`, `AUDIT-TABLE-CLASSIFICATION.md`) + validador `scripts/r20/validate-r20.mjs` + test de migración + worklog. Sin cambios de comportamiento de aplicación |
| Contenido de #1905 | Confirmado: arreglo de capa de aplicación (webhook + `health-alerts.ts`) + 2 archivos de tests. Sin DDL, sin RLS, sin clasificación de tablas |

### 2.2 Diferencias respecto a informes anteriores [MEDIDO]

1. Ninguna en los SHA: `main`, #1901 y #1905 están exactamente donde la misión los declara.
2. Nuevos hallazgos no reportados antes: **ausencia del SDK `stripe`** en el lockfile (§3.2-a), el defecto de cast de `record_id` (§3.2-b) y el posible rechazo 23514 del propio `user_audit_log` al efecto del RPC (§2.4, hallazgo INFERIDO-ALTO).
3. La integración de los dos PR produce un efecto no documentado en ninguno de los dos por separado: **la deduplicación del webhook muere** cuando #1901 se aplica con #1905 fusionado (§3.4, §11).

### 2.3 Código leído completo [MEDIDO]

- `src/app/api/billing/webhook/route.ts` — en `main` (101 líneas) y en #1905 (299 líneas, con guard de estado).
- `src/lib/billing/stripe.ts` (127 líneas) — `verifyWebhookSignature`, `createCheckoutSession` (metadata `{tenant_id, plan}` en la **session**), SDK opcional con `apiVersion '2024-06-20'`.
- RPC `managed_update_tenant_plan`: `20260806000006` (original) y `20260820000001` (fix H-7 anti-spoofing, versión **vigente**), más endurecimiento de ACL (`20260902000002` W9-F06, `20260916000002` REM-INV-6r).
- Suite de #1905: `billing-webhook-audit-reconciliation.test.ts` (13 casos, secuenciales, con mocks) y `health-alerts-audit-outcome.test.ts`.
- Migración R-20 completa (249 líneas) y su registro de clasificación (7 globales + 42 store-scoped).

### 2.4 Estructura real de la BD [MEDIDO — introspección read-only de CostproE2E vía Management API HTTPS; sin DDL/DML]

**`audit_logs`** (12 columnas): `id uuid PK`, `created_at`, `user_id uuid`, `table_name text NULL`, `record_id` **`uuid` NULL**, `action text`, `old_data jsonb`, `new_data jsonb`, `metadata jsonb`, `updated_at`, `store_id uuid NULL FK→stores`, `trace_id text`. FKs: `store_id→stores(id)`, `user_id→auth.users(id)` y `user_id→profiles(id)`. **PK simple: NO existe unicidad sobre `metadata->>stripe_event_id`** (unicidad real solo en dos índices parciales de `SERVICE_CREATED`/`SERVICE_DRAFT_CREATED` con `creation_key`). RLS activado (5 policies; en `20260116` la policy de escritura directa para authenticated es `WITH CHECK (false)`). `service_role` tiene `rolbypassrls=true` [MEDIDO en pg_roles]. CHECK vigente en E2E [MEDIDO]: forma **laxa** sin guarda NULL (`store_id IS NOT NULL OR table_name = ANY(ARRAY['profiles','stores','system','master_products','master_parties','fin_rule_versions','legal_incidents'])`), `convalidated=true` — la migración de #1901 lo endurecerá con la guarda `table_name IS NOT NULL`.

**`tenants`**: `id uuid PK`, `name`, `plan plan_t NOT NULL DEFAULT 'free'`, `subscription_status text NOT NULL DEFAULT 'trial'` con CHECK `IN ('trial','active','past_due','cancelled','free')`, `stripe_customer_id text NULL` con **índice UNIQUE parcial** (`tenants_stripe_customer_id_idx WHERE stripe_customer_id IS NOT NULL`), `trial_ends_at`, `owner_id FK→profiles`, `is_active`, `branding jsonb`. Trigger anti-TRUNCATE presente; sin triggers de auditoría propios.

**`stores`**: 34 columnas; `tenant_id uuid **NULLABLE** FK→tenants` (53/127 tiendas en E2E con `tenant_id NULL`), `slug UNIQUE`, unicidad `(tenant_id, store_code)` con COALESCE. Multi-tienda por tenant es real: 37 tenants con tienda sobre 127 tiendas [MEDIDO en E2E].

**`profiles`**: `id uuid PK` (= `auth.users.id`), `store_id NULL`, `tenant_id **NULLABLE**` (74/87 en E2E), `plan plan_t NOT NULL DEFAULT 'free'`, `deleted_at`, triggers de auditoría (`trigger_audit_profile_changes` — escritor histórico de filas `table_name='profiles'` con `store_id NULL`), guard de columnas privilegiadas, límite de usuarios encargado.

**`user_audit_log`**: `id uuid PK`, `created_at`, `performed_by uuid NULL`, `target_user_id`, `action text NOT NULL`, `old_values`, `new_values`, `metadata jsonb`. **PK simple, sin unicidad por evento** ⇒ el RPC puede insertar duplicados ante re-proceso. CHECK medido: `performed_by IS NOT NULL OR action LIKE 'SYSTEM_%'`. RLS (1 policy de lectura admin/manager). El RPC vigente, cuando el webhook llama con `p_caller_id: null` bajo el JWT de `service_role`, resuelve `v_caller_uid = COALESCE(p_caller_id, auth.uid())`; el JWT de service_role **no lleva claim `sub`** ⇒ `auth.uid() = NULL` ⇒ INSERT de `TENANT_PLAN_UPDATED` con `performed_by = NULL` y action que **no** empieza por `SYSTEM_` ⇒ **violación del CHECK `user_audit_log_performed_by_check` ⇒ 23514 ⇒ el RPC entero rueda atrás ⇒ el efecto de negocio (plan/estado/profiles) NO se aplica**. **[INFERIDO-ALTO]** — cadena completa de hechos medidos (RPC `20260820000001:521-522,554-560` + CHECK medido en E2E), sin reproducción en vivo; reproducible con transacción reversible en CostproE2E cuando el propietario lo autorice. Si se confirma, el camino de webhook→RPC está **roto hoy por dos capas** (CHECK de `user_audit_log` y, tras #1901, CHECK de `audit_logs`), lo que refuerza la urgencia del rediseño transaccional (§5.4 corrige además este defecto con `performed_by` explícito o action `SYSTEM_PLAN_SYNC`).

**RPC `managed_update_tenant_plan` (vigente, fix H-7)** [MEDIDO en E2E]: `SECURITY DEFINER`, owner `postgres`, `search_path=public, pg_temp`, ACL **solo `postgres` y `service_role`** (W9-F06/REM-INV-6r retiraron `authenticated`). Cuerpo: autorización (caller NULL solo bajo service_role), `SELECT … FOR UPDATE` sobre la fila de `tenants`, `UPDATE tenants`, `UPDATE profiles.plan` (solo no borrados), `INSERT user_audit_log`, todo en **una transacción**.

### 2.5 Precedentes de infraestructura aprovechables [MEDIDO]

- **pg_cron 1.6.4 instalado** en CostproE2E con **1 job activo**: `release_expired_reservations` horario (`cron.job` jobid 8). El patrón "cron de BD que recupera estados expirados" **ya opera** en la plataforma (R-24).
- **Vercel Cron**: `vercel.json` programa `/api/cron/purge-snapshots` diario, y el repo tiene el helper canónico `verifyCronAuthorization` (SEC-TS-05, fail-closed: JWT `x-vercel-signature` o `Bearer CRON_SECRET`; sin credenciales → 401) usado por 5 rutas `/api/cron/*` (`purge-snapshots`, `exchange-rates`, `usage-sync`, `telegram-auto-publish`, `whatsapp-auto-publish`).
- **PM2 local** (`ecosystem.config.js`) — ejecución local del servidor custom (Socket.io); producción corre en Vercel.
- Tablas precursoras: `business_events` (append-only: `event_type`, `entity_id`, `payload`, `created_at`; 23.570 filas en E2E; **sin** unicidad de identidad de evento, sin estados, sin lease) y `audit_events` (hash-chain con `tenant_id`, 0 filas — precedente de esquema con `tenant_id`). `idempotency_keys` (idempotencia de API genérica: `user_id`,`request_path`,`payload_hash`,`status`,`response_data`,`expires_at`; 0 filas; RLS sin policies = default-deny para roles no-bypass). Ninguna de las tres cubre el requisito del webhook (identidad Stripe, estados, lease, recuperación).

### 2.6 R36 y aislamiento [MEDIDO]

Checkout principal `/home/z/my-project/Costpro` (rama `fix/arch-r36-branch-protection`, 2 commits ahead, con modificaciones locales sin commitear) verificado con `git status` de solo lectura y **sin tocar**. Clon de trabajo aislado: `/home/z/my-project/work/Costpro-design` (desde `origin/main f8140bac…`). El PAT se usó exclusivamente por cabecera efímera de git (`http.extraHeader`) y no quedó en ningún `.git/config`.

---

## 3. PROBLEMA A RESOLVER — Diagnóstico del flujo actual

### 3.1 Diagrama del flujo real (recepción síncrona acoplada a efectos)

```mermaid
sequenceDiagram
    autonumber
    participant S as Stripe
    participant W as POST /api/billing/webhook (Vercel/Lambda)
    participant A as audit_logs (SELECT dedup)
    participant DB as Postgres (Supabase, service_role)
    S->>W: entrega de evento (reintentos hasta 3 días)
    W->>W: verifyWebhookSignature (SDK requer('stripe'))
    W->>A: SELECT id WHERE metadata->>stripe_event_id = event.id
    alt fila encontrada
        W-->>S: 200 {received:true, duplicate:true}
    else sin fila (o SELECT falló)
        Note over W: checkout: guard de estado (tenant+profiles)<br/>RPC managed_update_tenant_plan (FOR UPDATE tenants)
        Note over W: subscription/invoice: lookup por stripe_customer_id<br/>+ guard de estado → RPC
        W->>DB: INSERT audit_logs (table_name='tenants', SIN store_id)
        W-->>S: 200 (audit_logged:true|false) o 500 si fallo de efecto
    end
```

Versión ASCII (para impresión):

```
Stripe ──entrega──► [verify firma: require('stripe')] ──► [SELECT dedup audit_logs] ─┬─ fila → 200 duplicate
                                                                                     └─ vacío → [guard estado] → [RPC plan+profiles+user_audit_log]
                                                                                                  → [UPDATE stripe_customer_id (solo checkout)]
                                                                                                  → [INSERT audit_logs 'tenants' sin store_id] → 200/500
```

### 3.2 Puntos de fallo medidos (main `f8140bac`, sin #1905)

| # | Defecto | Evidencia [MEDIDO salvo indicación] | Consecuencia |
|---|---|---|---|
| F1 | Dependencia ausente: `stripe` no está en `package.json` ni `bun.lock` | `rg stripe package.json` → 0 coincidencias; `bun.lock` → 0; el SDK se importa con `require('stripe')` dentro de try (stripe.ts:120) | `MODULE_NOT_FOUND` capturado → `verifyWebhookSignature` → `null` → **400 para toda entrega** [INFERIDO-ALTO: runtime no reproducido en vivo]. La facturación por webhook está hoy **desactivada de facto** |
| F2 | Dedup no atómico: `SELECT … metadata->>stripe_event_id` sin UNIQUE de respaldo | route.ts:20-29 (main); E2E: PK simple, sin índice único sobre el metadata | Dos entregas simultáneas ven "sin fila" ambas → ambas procesan |
| F3 | Efectos sin verificación de error (main): RPC, UPDATE de `stripe_customer_id`, INSERT de auditoría | route.ts:41-47, 86-91 (main): el resultado de `await supabaseAdmin.rpc(...)` / `.update(...)` / `.insert(...)` se descarta; Supabase JS **no lanza** en error HTTP, devuelve `{error}` | Éxito falso: 200 con efectos no aplicados ni auditoría escrita |
| F4 | Única persistencia de idempotencia = la fila de auditoría del propio evento | route.ts:86-91 (metadata `{stripe_event_id}`) | Si el INSERT de auditoría falla, **no existe marca durable** y el evento se reprocesa en cada reintento |
| F5 | Bajo R-20 (#1901) el INSERT con `table_name='tenants'` sin `store_id` es rechazado 23514 determinista | Predicado canónico de la migración (línea 118); `tenants` fuera de la lista de 7 | F4 se vuelve **permanente**: la deduplicación por `audit_logs` muere para este flujo (ver §11) |
| F6 | `record_id: metadata.tenant_id || 'unknown'` sobre columna **uuid** | E2E: `audit_logs.record_id` tipo `uuid`; route.ts:89 (main) / :269 (#1905) | Eventos sin `tenant_id` en `metadata` (todos los `customer.subscription.*` e `invoice.paid`: Stripe no propaga la metadata de la session a la subscription) → 22P02 [INFERIDO-ALTO] |
| F7 | `customer.subscription.updated` colapsa estados: solo `active`/`past_due` mapean; `trialing`,`unpaid`,`incomplete`,`paused`… → `cancelled` | route.ts:185 (#1905) / :55 (main) | Distorsión de negocio: una suscripción en trial o incompleta se registra como cancelada (regla comercial — **no se modifica en esta misión**, se documenta) |
| F8 | `invoice.paid` fija `active` con el plan actual del tenant | route.ts:227-249 (#1905) | Regresión temporal: una factura antigua que llega tarde **resucita** `active` tras un `subscription.deleted` (ver S11 de la simulación) |
| F9 | `tenants.stripe_customer_id` se actualiza **fuera** de la transacción del RPC (solo checkout) | route.ts:164-170 (#1905) | Ventana de aplicación parcial: plan aplicado, customer_id no (converge en reintento gracias al guard, pero el estado intermedio es observable) |
| F10 | El RPC inserta `TENANT_PLAN_UPDATED` en `user_audit_log` **en cada llamada** | RPC H-7 (20260820000001:554-560); `user_audit_log` PK simple sin unicidad [MEDIDO] | Re-procesos duplican el historial de auditoría de negocio (mitigado secuencialmente por el guard de #1905; **no** bajo concurrencia — §5.2) |
| F11 | `performed_by=NULL` + action no-`SYSTEM_` en `user_audit_log` cuando el webhook llama al RPC | RPC:521-522 (`CASE WHEN auth.role()='service_role'`), :554-560; CHECK medido en E2E | **[INFERIDO-ALTO]** 23514 del CHECK propio ⇒ el RPC rueda atrás ⇒ **el efecto de negocio falla** hoy, independientemente de R-20 (§2.4) |
| F12 | Fallo de dedup/guard no bloquea el procesamiento | #1905 route.ts:70-75 (`WEBHOOK_DEDUP_CHECK_FAILED` → warn y continúa) | Correcto como dirección segura, pero sin marca durable el re-procesamiento se repite indefinidamente ante fallos persistentes |
| F13 | `audit_logged:false` no dispara almacenamiento ni alerta garantizada | #1905 route.ts:273-289: solo `logger.error` (JSON a consola) | [MEDIDO en la misión anterior] El log de consola no acredita persistencia ni mecanismo operativo: en Vercel (serverless) los logs rotan; nada consulta `audit_logged:false` |

### 3.3 Garantías actuales vs ausentes

| Garantía | Estado actual |
|---|---|
| Verificación de firma antes de aceptar | **Presente** (aunque F1 la bloquea por dependencia ausente) — la recepción no persiste nada antes de verificar [MEDIDO] |
| Idempotencia **secuencial** del efecto | **Parcial**: guard de estado de #1905 evita re-ejecutar el RPC si el estado objetivo ya está materializado y `profiles.plan` sincronizado [MEDIDO: 13 tests, mocks] |
| Idempotencia **concurrente** | **Ausente**: el guard lee estado antes del RPC; dos entregas simultáneas leen ambas el estado viejo y ambas ejecutan el RPC (el `FOR UPDATE` del RPC serializa pero no deduplica: la 2ª ejecuta UPDATE no-op + INSERT duplicado en `user_audit_log`) [INFERIDO a partir de código medido; reproducido conceptualmente en S4/S3 de la simulación] |
| Recepción duradera independiente del procesamiento | **Ausente**: nada se persiste hasta que los efectos terminan; la única huella es la fila de auditoría final |
| No-pérdida ante fallo antes de los efectos | **Ausente**: si la Lambda muere tras la verificación y antes del RPC, el evento solo se recupera porque Stripe reintenta (ventana limitada ~3 días; sin registro interno del intento) |
| Orden de eventos / anti-regresión | **Ausente** (F7, F8) |
| Alerta persistente de fallos | **Ausente** (F13) |
| Recuperación programada de pendientes | **Ausente** para billing (existe el patrón pg_cron para reservas, R-24) |

### 3.4 El acoplamiento estructural raíz

**[MEDIDO+INFERIDO]** El diseño actual usa la **tabla de auditoría como cola de idempotencia**: la marca `metadata->>stripe_event_id` vive en la misma fila que debe registrar el evento procesado, con `table_name='tenants'` sin tienda — una fila que R-20 (correctamente) no autoriza a tener `store_id NULL`. Cuando la política fail-closed rechaza esa fila, el mecanismo de deduplicación muere con ella. La lección arquitectónica: **la recepción de eventos (colaboración con un sistema externo) y la auditoría (registro de efectos completados) son responsabilidades distintas** y deben tener persistencias distintas. El inbox propuesto (§4) separa ambas: la recepción es durable por sí misma y la auditoría de negocio se escribe dentro de la transacción de efectos.

---

## 4. DISEÑO DEL INBOX PERSISTENTE

### 4.1 Entidad `billing_webhook_events` (especificación; DDL completo en §12-D)

| Campo | Tipo propuesto | Propósito |
|---|---|---|
| `stripe_event_id` | `text NOT NULL` + **UNIQUE** (o PK directa) | Clave de idempotencia **garantizada por la BD** (no por consulta) |
| `event_type` | `text NOT NULL` | Enrutamiento y métricas por tipo |
| `api_version` | `text NULL` | Detección de cambios de contrato de Stripe |
| `tenant_id` | `uuid NULL REFERENCES public.tenants(id) ON DELETE SET NULL` | Tenant identificado en recepción (session/subscription/invoice metadata o lookup); NULL si desconocido — se resuelve en procesamiento. **P2-5 (ronda 10): `ON DELETE SET NULL` + `tenant_ref` — la FK NO bloquea el ciclo de vida del tenant** (§9.7) |
| `tenant_ref` | `text NOT NULL` | **P2-5: identificador histórico del tenant grabado en recepción** — la auditoría/dedup sobrevive a la eliminación de la organización (`tenant_id` pasa a NULL; `tenant_ref` conserva la procedencia) |
| `stripe_customer_id` | `text NULL` | Asociación directa entrega→cliente |
| `status` | `text NOT NULL DEFAULT 'RECEIVED'` con CHECK de la máquina de estados | Ver §4.2 |
| `received_at` / `processing_started_at` / `processed_at` | `timestamptz` | Trazabilidad temporal y métrica de antigüedad |
| `attempts` | `int NOT NULL DEFAULT 0` | Límite de reintentos → `DEAD_LETTER` |
| `last_error_code` / `last_error_message` / `error_class` | `text NULL` | Clasificación: `TRANSIENT` (Postgres/red) vs `PERMANENT` (payload inválido, tenant inexistente, regresión) |
| `claimed_by` | `text NULL` | Identidad del worker/instancia (`hostname:pid:runid`) |
| `claim_token` | `text NULL` | **P2-6 (ronda 10): token de fencing del claim** (`worker:attempt:nonce`) — la transacción de efectos lo re-valida bajo el lock antes de aplicar; un worker que perdió el claim NO aplica efectos ni escribe auditoría |
| `lease_expires_at` | `timestamptz NULL` | Bloqueo temporal anti-doble-procesador — **solo para el estado `PROCESSING`** (claim vigente) |
| `next_attempt_at` | `timestamptz NULL` | **P2-7 (ronda 10): deadline EXPLÍCITO de reintento para `PENDING_RECONCILIATION` y `RETRYABLE_FAILED`** — el recovery NO reclama hasta que venza; **NULL NO es permiso de reintento inmediato** (sin deadline no hay reclamo: evita bucles ante caída del proveedor) |
| `payload_hash` | `text NOT NULL` (sha256 del body crudo verificado) | Integridad y deduplicación forense sin guardar PII |
| `payload` | `jsonb NULL` | Contenido original **opcional y con política de retención** (§9.2); diseño por defecto: no persistir el payload completo |
| `normalized_effects` | `jsonb NOT NULL DEFAULT '{}'` | **Inputs de efecto normalizados** derivados del payload VERIFICADO en recepción (P2-A Codex 2026-12-24): para `checkout.session.completed` → `{tenant_id, plan, stripe_customer_id, freshness}`; para `customer.subscription.updated/deleted` → `{stripe_customer_id, subscription_status, freshness}`; para `invoice.paid` → `{stripe_customer_id, freshness}`. **P2-A ronda 6 (2026-12-25, «Preserve the event-specific plan during recovery»): la semántica de plan es EXPLÍCITA por evento** — `checkout.session.completed` y `customer.subscription.deleted` llevan `plan` (SET: el plan comprado / `free` respectivamente); `invoice.paid` (renovación) y `customer.subscription.updated` llevan `plan_resolution: 'PRESERVE_CURRENT'` — la recuperación resuelve el plan VIGENTE leyendo el estado local DENTRO de la transacción de efectos (sin 2ª entrega de Stripe y sin constantes del worker). **NO existe plan por defecto**: una recepción sin inputs → error (la fila exige inputs explícitos); un evento de preservación sin estado local → `SKIPPED_NO_TENANT` (fail-closed, jamás se inventa `pro`). **La fila es autocontenida para su recuperación**: el worker de recovery re-ejecuta los efectos desde estos inputs SIN una segunda entrega de Stripe y sin el payload crudo. Solo IDs/estados ya persistidos en la fila — sin PII adicional (§9.2) |
| `outcome` | `text NULL` | Resultado semántico: `APPLIED` / `SKIPPED_DUPLICATE` / `SKIPPED_STALE` / `SKIPPED_NO_TENANT` |
| `trace_id` | `text NULL` | Correlación con logs estructurados (patrón `audit_logs.trace_id` existente) |
| `created_at` / `updated_at` | `timestamptz` | Auditoría de la fila |

### 4.2 Máquina de estados

```mermaid
stateDiagram-v2
    [*] --> RECEIVED: INSERT ... ON CONFLICT (stripe_event_id) DO NOTHING<br/>(tras verificación de firma)
    RECEIVED --> PROCESSING: CLAIM atómico (UPDATE condicional + lease)
    PROCESSING --> PROCESSED: transacción única: efectos + auditoría + marcaje<br/>outcome = APPLIED | SKIPPED_DUPLICATE | SKIPPED_STALE | SKIPPED_NO_TENANT | APPLIED_CANONICAL | SKIPPED_CANONICAL_NOOP
    PROCESSING --> PENDING_RECONCILIATION: señal de frescura EMPATADA (event.created en segundos §6.4)<br/>sin resolución canónica (fallo/timeout/contradictoria/CONFLICTO de concurrencia §6.4); SIN efectos<br/>lease liberado + deadline PERSISTIDO en next_attempt_at (P2-7: NULL no es permiso de reintento)
    PENDING_RECONCILIATION --> PROCESSING: recovery/worker re-claima SOLO tras vencer next_attempt_at (backoff)
    PROCESSING --> RETRYABLE_FAILED: error TRANSIENT; lease liberado + next_attempt_at = now()+backoff(attempts)
    PROCESSING --> DEAD_LETTER: error PERMANENTE o attempts >= MAX_ATTEMPTS (P2-3: el tope se APLICA en el claim<br/>— el candidato agotado transita a DEAD_LETTER con error persistido y sale del conjunto reclamable)
    RETRYABLE_FAILED --> PROCESSING: recovery re-claima (lease vencido / backoff vencido)
    DEAD_LETTER --> PROCESSING: redrive MANUAL autorizado (§9.6)
    PROCESSED --> [*]
```

**Regla fundamental [PROPUESTA, eco de la misión]:** **el 200/2xx a Stripe se envía solo tras un `INSERT` confirmado en el inbox** (recepción duradera). Un 200 NO puede confirmar jamás un evento que no quedó almacenado de forma durable: si el `INSERT` falla, la respuesta es 5xx y Stripe reintenta la entrega completa (la recepción no quedó confirmada). A partir del INSERT, todo fallo posterior de procesamiento se recupera internamente (worker/recovery/pg_cron) **sin depender del reenvío de Stripe** (§7.3); si Stripe además reintenta, el reenvío es inofensivo (`ON CONFLICT DO NOTHING` → `already_received`).

### 4.3 Análisis de caída en cada transición [MEDIDO — simulación §10]

| El proceso cae… | Estado que queda | Recuperación | Escenario de simulación |
|---|---|---|---|
| tras verificar firma, antes de INSERT | nada persistido | Stripe reintenta (no hay recepción durable; ventana normal de Stripe) | — |
| tras INSERT del inbox, antes de CLAIM | `RECEIVED` | worker/recovery lo reclama | **S5 PASS** |
| tras CLAIM, antes de la transacción de efectos | `PROCESSING` con lease | al vencer el lease, recovery re-claima | **S18 PASS** |
| DENTRO de la transacción de efectos | `PROCESSING` + **rollback completo** (efectos no aplicados) | al vencer el lease, recovery procesa 1 vez | **S6 PASS** |
| tras COMMIT de efectos+marcaje, antes de responder 200 | `PROCESSED` | el reenvío de Stripe → `already_received` → 200 inmediato sin re-proceso | **S7 PASS** |
| durante un fallo transitorio de PostgreSQL | `RETRYABLE_FAILED` (lease NULL o backoff) | recovery re-claima y procesa | **S8 PASS** |
| durante una ambigüedad sin resolución canónica (§6.4: empate de `event.created`, consulta canónica fallida/timeout/contradictoria/conflicto de concurrencia) | `PENDING_RECONCILIATION` (lease NULL, outcome NULL, **deadline PERSISTIDO en `next_attempt_at`** — P2-7) | recovery/worker re-claima SOLO tras vencer `next_attempt_at` y reintenta la reconciliación canónica; SIN efectos aplicados, SIN pérdida del evento | **S20e/S20f/S20f2/S20g/S20k PASS** |
| tras N intentos fallidos | `DEAD_LETTER` | redrive manual autorizado con auditoría (§9.6) | matriz §10.2 |

---

## 5. IDEMPOTENCIA Y CONCURRENCIA (capítulo de máxima prioridad)

### 5.1 Los 9 escenarios exigidos y su respuesta de diseño

| # | Escenario | Mecanismo que lo resuelve | Evidencia |
|---|---|---|---|
| 1 | Dos entregas simultáneas del mismo `stripe_event_id` | `INSERT … ON CONFLICT (stripe_event_id) DO NOTHING`: la PK/UNIQUE de la BD decide el ganador **atómicamente**; el perdedor lee `status` y responde 200 `duplicate` sin efectos | **S3 PASS** (2 procesos reales) |
| 2 | Dos workers reclaman el mismo evento | CLAIM atómico: transacción con `SELECT candidato → UPDATE condicional` (PostgreSQL: `UPDATE … SET status='PROCESSING', lease… WHERE id=$1 AND (status='RECEIVED' OR lease vencido)`; variante recomendada en PG: `FOR UPDATE SKIP LOCKED` sobre una cola de candidatos). `rowcount=1` ⇒ ganador único; `rowcount=0` ⇒ perdedor | **S4 PASS** |
| 3 | Fallo tras aplicar el cambio de plan y antes de terminar el registro | Los efectos y el marcaje `PROCESSED` están en la **misma transacción**: un fallo entre ambos rueda atrás **todo** ⇒ el evento vuelve a `PROCESSING`(lease)/re-claim y se re-aplica íntegro | **S6 PASS** |
| 4 | Fallo tras actualizar `tenants` y antes de sincronizar `profiles` | Mismo argumento: `tenants`, `profiles` y auditoría en UNA transacción (el RPC vigente ya es atómico; el defecto era el aislamiento del webhook, no del RPC) | diseño §5.4 |
| 5 | Proceso interrumpido tras escribir `user_audit_log` | La escritura de `user_audit_log` se ejecuta dentro de la transacción de efectos: si el commit no ocurrió, no existe fila (rollback); si ocurrió, `PROCESSED` ya está marcado en la misma transacción ⇒ no hay estado "auditado pero no marcado" | **S6/S7 PASS** |
| 6 | Reintento tras resultado parcialmente aplicado | No existe resultado parcial: la única frontera de atomicidad es el COMMIT único. Tras COMMIT, el reenvío obtiene `already_received` (S7); antes de COMMIT, el evento re-procesa desde cero (S6) | **S6/S7 PASS** |
| 7 | Dos eventos distintos del mismo tenant fuera de orden | (a) serialización por tenant: toda transacción de efectos toma `SELECT … FOR UPDATE` sobre la fila de `tenants` (ya presente en el RPC) ⇒ orden de aplicación = orden de confirmación; (b) **guard de versión** anti-regresión: la transacción compara la señal de frescura del evento con el estado vigente y **omite** la aplicación si el evento es antiguo (`outcome=SKIPPED_STALE`), marcando el evento como `PROCESSED` | **S11 PASS** |
| 8 | Webhook con firma inválida | 400 antes de cualquier persistencia (comportamiento actual correcto, se conserva); contador/log estructurado sin payload | matriz §10.2 (E15) |
| 9 | Evento persistido cuyo procesamiento queda bloqueado/abandonado | Lease temporal (`lease_expires_at`): un `PROCESSING` con lease vencido es re-claimable por el recovery; `attempts >= MAX` ⇒ `DEAD_LETTER` con alerta persistente | **S18 PASS** |

### 5.2 Por qué el guard de estado actual NO es idempotencia concurrente [MEDIDO+INFERIDO]

El guard de #1905 (`planAlreadyApplied` / `profilesPlanInSync`) lee el estado **antes** de ejecutar el RPC, en consultas separadas sin aislamiento de instantánea frente al RPC. Dos entregas simultáneas:

1. ambas `SELECT tenants` → ven el estado **viejo** (todavía nadie aplicó);
2. ambas llaman al RPC → el `FOR UPDATE` sobre `tenants` las **serializa**: la 1ª aplica y commitea; la 2ª obtiene el lock, lee el estado **nuevo** como snapshot del RPC, ejecuta un UPDATE no-op y **inserta otra fila `TENANT_PLAN_UPDATED` en `user_audit_log`** (el RPC no tiene guard interno);

⇒ resultado: negocio correcto (SET idempotente) pero **historial de auditoría duplicado** y ventana de verificación doble. La simulación S4/S3 reproduce el patrón de carrera del claim/guard (dos procesos reales, exactamente un ganador solo cuando el claim es atómico por BD).

La solución de diseño no es "más guards en el webhook", sino **mover la decisión de unicidad a la base de datos** (PK del inbox + transacción única), donde la concurrencia es resoluble formalmente.

### 5.3 ¿Una sola transacción o inbox/outbox? [PROPUESTA]

**Análisis:** todos los efectos del webhook son **escrituras locales en PostgreSQL** (`tenants`, `profiles`, `user_audit_log`) — no hay llamadas externas dentro del efecto (Stripe no se invoca para aplicar el plan). Por tanto, **no se necesita outbox** (el patrón outbox existe para publicar efectos a sistemas externos de forma fiable). Tampoco se necesita "distributed transaction": la única frontera es una transacción PostgreSQL única que incluya: claim (fuera, punto anterior) + efectos + auditoría + marcaje.

**Decisión recomendada:** recepción (INSERT inbox, autónoma) → procesamiento en **una transacción PostgreSQL** con el evento ya reclamado. El claim va en transacción propia (breve) para no sostener locks largos de cola; los efectos+marcaje en la segunda transacción. La ventana "claimado pero no procesado" queda cubierta por el lease (S18). **Límite declarado:** entre el COMMIT del claim y el COMMIT de efectos existe un estado `PROCESSING` visible — intencional, recuperable y medible (métrica de antigüedad §9.5).

### 5.4 RPC transaccional propuesto: `process_billing_webhook_event` (especificación; SQL completo en §12-D)

```
ENTRADA: p_event_id text (stripe_event_id)          — clave de idempotencia
PASO 1  reclamar:   UPDATE billing_webhook_events
                      SET status='PROCESSING', claimed_by=$worker, claim_token=$fencing_token,
                          lease_expires_at=now()+lease,
                          attempts = attempts + 1, processing_started_at = now()
                    WHERE stripe_event_id = p_event_id
                      AND (status='RECEIVED'
                           OR (status='PROCESSING'  AND lease_expires_at IS NOT NULL AND lease_expires_at <= now())
                           OR (status='RETRYABLE_FAILED'
                               AND next_attempt_at IS NOT NULL AND next_attempt_at <= now())
                           OR (status='PENDING_RECONCILIATION'
                               AND next_attempt_at IS NOT NULL AND next_attempt_at <= now()))
                    RETURNING …   -- rowcount 0 ⇒ no es de este worker (alguien lo tiene / ya PROCESSED)
                    -- PENDING_RECONCILIATION ES reclamable (ronda 7, §6.4): un evento ambiguo sin
                    -- resolución canónica NUNCA queda varado — recovery/worker lo reintenta con backoff
                    -- (reintento de la RECONCILIACIÓN, no del efecto).
                    -- P2-7 (ronda 10 «Include reconciliation-pending rows in recovery claims»): el
                    -- deadline es la columna next_attempt_at — NO lease_expires_at. NULL NO es permiso
                    -- de reintento inmediato: sin deadline no hay reclamo (bucle imposible ante caída
                    -- del proveedor). RETRYABLE_FAILED sigue el MISMO contrato de deadline.
                    -- P2-6 (ronda 10): el claim emite un claim_token (worker:attempt:nonce) que
                    -- FENCINGA la transacción de efectos (PASO 2bis).
                    -- P2-3 (ronda 10 «Enforce the advertised retry cap»): el candidato con
                    -- attempts >= MAX_ATTEMPTS NO se reclama: transita a DEAD_LETTER (error y motivo
                    -- PERSISTIDOS, error_class='PERMANENT', lease/next_attempt/claim limpiados) y
                    -- sale del conjunto reclamable — el recovery sigue con el siguiente candidato
                    -- del lote. Sin esta transición, un fallo transitorio persistente genera
                    -- reintentos INFINITOS que las pruebas no detectaban.
PASO 2bis FENCING:  la transacción de efectos (pasos 3-6) RE-VALIDA bajo el lock, ANTES de
                    aplicar nada (P2-6 «Fence the claim across the external lookup»):
                      · claimed_by = $worker (owner vigente)
                      · claim_token = $fencing_token (token del claim que motiva los efectos)
                      · lease_expires_at > now() (lease VIGENTE)
                      · status = 'PROCESSING' (estado esperado)
                    La consulta canónica (3c-i) ocurre FUERA de la transacción y PUEDE superar el
                    lease: si el recovery reclamó el evento mientras el worker original esperaba al
                    proveedor, la respuesta tardía del original NO aplica efectos NI escribe
                    auditoría NI modifica la fila (el dueño vigente manda). Sin fencing, DOS workers
                    alcanzan los efectos y escriben auditoría de negocio duplicada.
PASO 2  sincronizar tenant: SELECT tenant … FOR UPDATE (serializa por tenant; refuerza S12)
PASO 3  guard de frescura de TRES VÍAS (§6.3/§6.4 — ronda 7 «Handle equal-second events as ambiguous»):
        3a. señal entrante > vigente  → continuar (APPLY)
        3b. señal entrante < vigente  → SKIPPED_STALE → UPDATE evento status='PROCESSED',
            outcome='SKIPPED_STALE' → COMMIT → return
        3c. señal entrante == vigente → **AMBIGUOUS** (event.created tiene precisión de SEGUNDOS:
            el orden es INDETERMINABLE) → reconciliación CANÓNICA en DOS fases (ronda 9 «Move
            canonical reconciliation out of the locked transaction» — la latencia del proveedor
            NUNCA sostiene el lock del tenant; P2-2 ronda 10 «Add canonical reconciliation inputs
            to the RPC contract»: el handoff es un STRUCT VERSIONADO CON PROCEDENCIA):
              3c-i. FUERA de la transacción (worker, TypeScript): pre-lectura del estado local
                    (sin lock) → si hay posible empate, consultar el estado canónico del proveedor
                    (`stripe.subscriptions.retrieve` o fuente aprobada por el propietario) con su
                    propia latencia/reintentos, y pasar el HANDOFF VERSIONADO al RPC como
                    parámetro p_canonical (jsonb). NO se define (ni se necesita) ningún puente
                    HTTP desde el SQL al proveedor. El handoff EXIGE procedencia completa:
                      · p_canonical.tenant — identificador de tenant (debe coincidir con el del evento)
                      · p_canonical.plan / .subscription_status — estado canónico
                      · p_canonical.version — token de revisión canónico
                      · p_canonical.fetched_at — instante de observación de la consulta
                      · p_canonical.event_id — evento que MOTIVÓ la consulta (vinculación)
                      · p_canonical.observed_local — revisión local previa {plan, status, version}
                        leída sin lock ANTES de consultar (premisa del resultado)
                    Un resultado canónico SIN procedencia verificable NO se acepta (→ PENDING):
                    no existe handoff sin tenant/evento/instante/premisa declarados.
              3c-ii. BAJO el lock (dentro del RPC): VALIDACIÓN CONJUNTA del handoff (P2-4 ronda
                    10 «Reject equal-version canonical snapshots after a concurrent update»):
                      (1) procedencia verificable (3c-i; sin ella → PENDING);
                      (2) REVISIÓN LOCAL PREVIA (p_canonical.observed_local) vs ESTADO ACTUAL bajo
                          el lock: si el estado local CAMBIÓ desde la pre-lectura (concurrencia —
                          otro worker commiteó entre la consulta y el lock) → CONFLICTO → PENDING:
                          el snapshot de igual versión fue consultado contra una premisa OBSOLETA y
                          NO puede sobrescribir el estado ya actualizado; se solicita NUEVA
                          reconciliación (deadline propio). NO se acepta el resultado antiguo;
                      (3) REVISIÓN CANÓNICA (p_canonical.version) vs versión actual: una respuesta
                          obsoleta (versión inferior a la local) no resuelve → PENDING;
                      (4) IGUALDAD DEL CONTENIDO con la versión vigente: si la versión canónica es
                          IGUAL a la local y el contenido COINCIDE → SKIPPED_CANONICAL_NOOP; si la
                          versión es IGUAL pero el contenido DIFIERE (con premisa vigente — el
                          estado local NO cambió desde la pre-lectura) → corrección de divergencia
                          local→proveedor: se APLICA el estado canónico (el proveedor es la
                          autoridad; S20c converge en ambos órdenes de entrega); si difiere con
                          premisa OBSOLETA ya fue rechazado en (2) — JAMÁS se sobrescribe un estado
                          confirmado con un snapshot de igual versión y premisa antigua;
                      (5) versión canónica SUPERIOR → aplicar el ESTADO CANÓNICO (no el payload
                          del evento) → outcome='APPLIED_CANONICAL' (+ efecto CANONICAL_SYNC +
                          auditoría) → PROCESSED → COMMIT → return.
              · sin respuesta válida (fallo/timeout/contradictoria/obsoleta/sin procedencia/
                conflicto de concurrencia) → UPDATE evento
                  status='PENDING_RECONCILIATION', outcome=NULL, error_class='TRANSIENT',
                  lease_expires_at = NULL, claimed_by = NULL, claim_token = NULL,
                  next_attempt_at = now() + backoff_reconciliación(attempts)
                  (ronda 9 «Gate pending-reconciliation claims on a retry deadline» + P2-7
                  ronda 10: el deadline de reintento ES la columna next_attempt_at — el PASO 1
                  no lo reclama hasta que venza; NULL no es permiso de reintento inmediato;
                  sin esto, una caída del proveedor genera un bucle de reintentos inmediatos y
                  llamadas innecesarias) con last_error estructurado PERSISTIDO (P2-8: la
                  evidencia verifica la columna, no una variable del worker) → COMMIT → return
                  — SIN efectos: el estado del tenant NO se sobrescribe y el evento NO se descarta
PASO 4  aplicar efectos (solo tras 3a o la resolución canónica de 3c): UPDATE tenants(plan,
                    subscription_status) + UPDATE profiles.plan
                    (reutilizar o absorber managed_update_tenant_plan; resolver el defecto F11:
                     performed_by explícito NULL→NULL no válido ⇒ usar action 'SYSTEM_PLAN_SYNC'
                     o un actor de sistema definido por el propietario)
PASO 5  auditoría de negocio: INSERT user_audit_log (dentro de la transacción)
PASO 6  cerrar: UPDATE billing_webhook_events SET status='PROCESSED', processed_at=now(),
                  outcome=…, last_error=NULL WHERE stripe_event_id=p_event_id
COMMIT único de los pasos 2-6
EN ERROR: clasificar TRANSIENT (→ RETRYABLE_FAILED con lease liberado + next_attempt_at =
          now()+backoff(attempts)) vs PERMANENT (→ DEAD_LETTER) en transacción propia separada
          (el rollback del paso 1-6 ya liberó los locks); P2-3: si attempts >= MAX_ATTEMPTS
          al reclamar, la transición es DEAD_LETTER con error/motivo PERSISTIDOS y salida del
          conjunto reclamable (tope APLICADO — sin reintentos infinitos); el fallo de la
          CONSULTA canónica (3c) NO es un error del efecto: se marca PENDING_RECONCILIATION
          con error_class='TRANSIENT' y deadline de reintento propio (next_attempt_at)
```

**Contrato de idempotencia:** para un `stripe_event_id` dado, los pasos 2–6 se ejecutan **exactamente una vez con COMMIT** o **cero veces** (rollback). Con N llamadas simultáneas al RPC con el mismo `p_event_id`: exactamente 1 ejecuta pasos 2–6; las demás reciben `rowcount=0` y terminan con `outcome` vigente (o `ALREADY_CLAIMED`). **No se afirma "exactly-once" en el sentido distributivo global**: el sistema garantiza **at-least-once en la recepción** (Stripe reintenta + recovery interno), **at-most-once en los efectos por evento** (transacción + unicidad), y **deduplicación duradera** (PK del inbox conservada con retención ≥ 90 días, §9.2).

---

## 6. ORDEN DE EVENTOS Y CONSISTENCIA DE FACTURACIÓN

### 6.1 Inventario real de eventos soportados [MEDIDO — route.ts switch en #1905]

| Evento | Datos que consume | Tenant que modifica | Efectos persistentes | Estado esperado antes→después |
|---|---|---|---|---|
| `checkout.session.completed` | `session.metadata.{tenant_id, plan}`, `session.customer` | por `tenant_id` de metadata | RPC: `tenants.plan`, `tenants.subscription_status='active'`, `profiles.plan`; `tenants.stripe_customer_id` | trial/previo → `active` con plan comprado |
| `customer.subscription.updated` | `subscription.customer`, `subscription.status` | por `stripe_customer_id` | RPC con `p_plan=tenant.plan` (sin cambio de plan), nuevo estado | mismo plan; estado mapeado (active/past_due/**resto→cancelled**) |
| `customer.subscription.deleted` | `subscription.customer` | por `stripe_customer_id` | RPC: plan→`free`, estado→`cancelled` | activo → `free`/`cancelled` |
| `invoice.paid` | `invoice.customer` | por `stripe_customer_id` | RPC con `p_plan=tenant.plan`, estado→`active` | → `active` (renovación) |
| resto | — | — | solo log `WEBHOOK_EVENT_UNHANDLED` | sin efecto |

**Nota de contrato:** `createCheckoutSession` escribe `metadata: {tenant_id, plan}` **solo en la session** [MEDIDO, stripe.ts:64]; no se evidencia metadata equivalente en subscriptions ni invoices ⇒ el webhook identifica tenant por `stripe_customer_id` para 3 de los 4 tipos. **[PROPUESTA]** incluir `tenant_id` en `subscription.metadata` al momento de la creación de la suscripción (fase futura, decisión de negocio) eliminaría el lookup por customer y la ambigüedad; mientras tanto, el inbox conserva ambos campos (`tenant_id` cuando se conoce, `stripe_customer_id` siempre).

**Matriz evento → inputs normalizados → efectos → resultado esperado (P2-A ronda 6, 2026-12-25 — «Preserve the event-specific plan during recovery»):** la semántica del plan queda definida EXPRESAMENTE por tipo de evento; no existe plan por defecto y la recuperación JAMÁS inventa uno:

| Evento | Inputs normalizados persistidos | Efecto sobre `plan` | Resultado esperado |
|---|---|---|---|
| `checkout.session.completed` | `{plan: <metadata.plan>, subscription_status: 'active', version}` | **SET** — establece el plan comprado | plan = comprado; estado `active` (S5, S19 setup) |
| `invoice.paid` (renovación) | `{plan_resolution: 'PRESERVE_CURRENT', subscription_status: 'active', version}` | **PRESERVA** el plan vigente (lee el estado local DENTRO de la transacción de efectos) | plan SIN CAMBIO (enterprise sigue enterprise — jamás `pro`); estado `active` (**S19a/S19b**) |
| `customer.subscription.updated` | `{plan_resolution: 'PRESERVE_CURRENT', subscription_status: <mapeado>, version}` | **PRESERVA** el plan vigente (solo cambia el estado) | plan SIN CAMBIO; estado mapeado (active/past_due/cancelled) (**S19c**) |
| `customer.subscription.deleted` | `{plan: 'free', subscription_status: 'cancelled', version}` | **ELIMINA** — establece `free` (§6.1) | plan `free`; estado `cancelled` (**S19d**) |
| evento de preservación sin estado local del tenant | idem (sin `tenant_state` que preservar) | **NINGUNO** — no se fabrica un plan | `PROCESSED` + outcome `SKIPPED_NO_TENANT` (fail-closed) (**S19e**) |
| resto de tipos | solo log `WEBHOOK_EVENT_UNHANDLED` | ninguno | sin efecto |

La recuperación tras caída reproduce exactamente el efecto pretendido porque: (a) los inputs son EXPLÍCITOS y obligatorios en la recepción (sin inputs → error, sin fila); (b) para eventos de preservación, el plan se resuelve leyendo el estado local DENTRO de la transacción de efectos — no depende de una segunda entrega de Stripe ni de constantes del worker; (c) no existe ningún `pro` por defecto en el código (demostrado por S19a: una renovación de un tenant `enterprise` que se degradara a `pro` haría FALLAR la suite).

### 6.2 Conflictos y riesgos de orden por tipo

| Par de eventos | Riesgo medido/inferido | Mitigación propuesta |
|---|---|---|
| `checkout.session.completed` (antiguo, reenviado tarde) después de `subscription.deleted` | **Resurrección**: fija `active` con el plan de la session | guard de frescura §6.3: la señal de la session (completada antes del fin de suscripción) pierde contra la versión vigente |
| `invoice.paid` (factura de periodo antiguo) después de `subscription.deleted` | **Resurrección**: fija `active` (F8) | idem; además usar `invoice.period_end`/`subscription` del invoice como señal |
| `subscription.updated` con payload antiguo tras uno nuevo (reordenación de Stripe o reentrega) | Regresión de estado (p. ej. `cancelled` antiguo sobre `active` vigente) | guard de frescura; comparación por `subscription.updated`/`current_period_end` |
| `subscription.updated` (status `trialing`) tras checkout completado | Colapsa a `cancelled` por el mapeo actual (F7) | **decisión de negocio pendiente** (no se altera en esta misión); el diseño recomienda mapa completo de estados con tabla explícita |
| dos eventos distintos simultáneos del mismo tenant | Ambos ejecutan RPC en paralelo → serializa `FOR UPDATE` pero ambos auditan | transacción única §5.4: la fila de `tenants` FOR UPDATE + guard de versión ⇒ exactamente un apuntador de efecto por orden de confirmación |

### 6.3 Señales de frescura disponibles y guard anti-regresión [PROPUESTA]

Señales disponibles sin llamadas extra a Stripe: `event.created` (unix), `subscription.updated`, `subscription.current_period_end`, `invoice.created`/`period_end`, `checkout.session.created`. Señal consultable: `stripe.subscriptions.retrieve(id)` (estado canónico actual).

**Guard propuesto — TRES vías (revisado por P2 Codex 2026-12-25 «Handle equal-second events as ambiguous»; sin cambiar reglas de plan/periodos):** cada transacción de efectos mantiene en `tenants` una **señal de frescura vigente** (`billing_state_version` — propuesta: `updated_at` de suscripción más alto aplicado, almacenado en `billing_webhook_events.tenant_id`-adjacente: columna nueva en `tenants` o, para evitar tocar `tenants`, derivada del máximo `subscription.updated` ya aplicado en el inbox del tenant). La transacción decide así:

| Señal entrante vs vigente | Decisión | Outcome |
|---|---|---|
| `>` estrictamente mayor | **APPLY** (orden demostrable) | `APPLIED` |
| `<` estrictamente menor | **STALE** (regresión demostrable) | `SKIPPED_STALE` (evento `PROCESSED`, auditable) |
| `==` **empate** | **AMBIGUOUS** — el orden es INDETERMINABLE: `event.created` tiene precisión de SEGUNDOS ([Event object](https://docs.stripe.com/api/events/object)) y dos eventos válidos del mismo tenant pueden compartir el mismo valor. Un empate **NO** prueba que el entrante sea más viejo: tratarlo como stale descartaría un cambio legítimo. Se exige **reconciliación canónica** (§6.4) | `APPLIED_CANONICAL` / `SKIPPED_CANONICAL_NOOP`, o estado `PENDING_RECONCILIATION` si no hay resolución |

- Opción A (sin consultar Stripe): comparación local por `max(event.created / subscription.updated / period_end)` aplicado por tenant. Coste cero; riesgo: relojes de entrega no ordenan causalmente — mitigable porque Stripe monotónicamente incrementa `event.created` por evento y los payloads traen la marca del objeto.
- Opción B (consulta a Stripe en conflicto cercano): `subscriptions.retrieve` como árbitro. Coste: 1 llamada API solo por caso AMBIGUO (bajo); disponibilidad: los fallos de la API se clasifican `TRANSIENT`; consistencia: la lectura de Stripe es el estado canónico, elimina ambigüedad de payloads antiguos.
- **Recomendación (revisada por el P2 de ronda 7):** A por defecto para señales **estrictamente ordenadas** + B **obligatoria como árbitro ante EMPATE** (`AMBIGUOUS`) — nunca descartar un evento por un empate de `event.created`. La asunción de que `event.created` incrementa monótonicamente por evento NO autoriza a tratar el segundo evento de un empate como obsoleto: el timestamp de SEGUNDOS no permite establecer el orden (§6.4). **No se alteran reglas comerciales de planes ni periodos** (AGENTS.md INNEGOCIABLE / misión §6).


### 6.4 Eventos del mismo segundo — ambigüedad y reconciliación canónica [PROPUESTA — resolución P2 Codex 2026-12-25 «Handle equal-second events as ambiguous»]

**Hecho normativo:** `event.created` es un **Unix timestamp medido en segundos** ([Event object](https://docs.stripe.com/api/events/object)). Dos eventos válidos de estado-distinto del mismo tenant pueden compartir el mismo valor (p. ej. una renovación y una actualización generadas en el mismo segundo). El timestamp NO permite establecer el orden entre ellos.

**Política:**

1. Señales iguales = **AMBIGUOUS**. No se asume orden cronológico que el timestamp no puede demostrar.
2. La resolución de la ambigüedad exige consultar el **estado canónico del proveedor** (`stripe.subscriptions.retrieve`) o una fuente de reconciliación definida y aprobada por el propietario.
3. **No se descarta un evento legítimo**: el empate jamás produce `SKIPPED_STALE`.
4. **No se sobrescribe el estado del tenant con señales ambiguas sin arbitrar**: se aplica el estado CANÓNICO (autoridad), no el payload del evento ambiguo.
5. **No se confirma como procesado un evento que aún necesita reconciliación**: sin resolución canónica el evento queda en estado `PENDING_RECONCILIATION` (NO `PROCESSED`, NO descartado, `outcome` NULL, `error_class='TRANSIENT'`, lease liberado) y vuelve a ser reclamable por recovery/worker.
6. **Idempotencia y recuperación intactas**: la re-entrega del evento ambiguo es inofensiva (`ON CONFLICT DO NOTHING`); el reclamo posterior reintentará la reconciliación **tras el deadline persistido en `next_attempt_at`** (P2-7 ronda 10: NULL no es permiso de reintento — sin vencimiento, no hay reclamo; evita bucles ante caída del proveedor).
7. **La consulta canónica ocurre FUERA de la transacción que bloquea el tenant** (ronda 9): el worker consulta al proveedor sin sostener locks y pasa el handoff versionado CON PROCEDENCIA (P2-2: tenant, estado, versión, instante de observación, evento motivador, revisión local previa), que el RPC valida bajo el lock — la latencia del proveedor nunca extiende la ventana de bloqueo.
8. **Fencing del claim a través de la consulta externa** (P2-6 ronda 10): la consulta puede superar el lease y el recovery puede reclamar el evento mientras el worker original espera al proveedor. La transacción de efectos re-valida bajo el lock (owner + claim_token + lease vigente + estado 'PROCESSING') ANTES de aplicar: la respuesta tardía del worker que perdió el claim NO aplica efectos NI escribe auditoría (S22).
9. **Snapshots canónicos de igual versión tras actualización concurrente** (P2-4 ronda 10): dos consultas simultáneas pueden devolver estados DISTINTOS con la MISMA versión (réplicas/flapping del proveedor). El handoff viaja con la revisión local previa (premisa); bajo el lock se validan CONJUNTAMENTE premisa, revisión canónica, estado actual e igualdad de contenido. Si el estado local cambió desde la pre-lectura, el snapshot premiado en un estado obsoleto se RECHAZA: conflicto → PENDING con nueva reconciliación solicitada — jamás se sobrescribe un estado ya confirmado con un resultado antiguo de igual versión (S20k).

**Fallo de la consulta canónica:** el evento queda `PENDING_RECONCILIATION` con `last_error` estructurado y `error_class='TRANSIENT'`; NO se aplica ningún efecto; el tenant conserva su estado vigente; el reintento es automático (recovery/worker) con backoff.

**Timeout de la consulta canónica:** idéntico tratamiento — `TRANSIENT`, reintento, sin efectos, sin pérdida.

**Resultado contradictorio** (el canónico reporta una versión INFERIOR a la local): la respuesta no resuelve la ambigüedad (señal en conflicto con el estado local) → `PENDING_RECONCILIATION` + alerta de observabilidad (§9) para intervención/reconciliación manual definida por el propietario. Nunca se aplica un estado canónico que retroceda el reloj local sin arbitraje explícito.

**Resultado canónico válido:** se aplica el **estado canónico** (`APPLIED_CANONICAL`, con efecto `CANONICAL_SYNC` y auditoría de negocio); si el estado local ya coincide con el canónico, `SKIPPED_CANONICAL_NOOP` (evento `PROCESSED`, auditable). En ambos casos la `plan_version` registrada es la canónica — el reloj local converge a la verdad del proveedor.

**Simulación (S20a–S20i, §10):** dos eventos con igual `event.created`; renovación+actualización en el mismo segundo (plan enterprise preservado); dos órdenes de entrega con resultados distintos convergen al canónico; reconciliación exitosa/fallida/timeout/contradictoria; recuperación tras una caída real con proceso hijo; entrega duplicada; timestamps claramente ordenados (regresión: el guard anti-regresión NO se relaja).

---

## 7. PROCESAMIENTO Y RECUPERACIÓN

### 7.1 Inventario de mecanismos disponibles [MEDIDO]

| Mecanismo | Estado real | Utilidad para el inbox |
|---|---|---|
| pg_cron (BD) | instalado 1.6.4; job horario `release_expired_reservations` activo (R-24) | **ideal para recovery**: `claim_and_process_pending()` horario; patrón ya operado en la plataforma |
| Vercel Cron (app) | `vercel.json` con `/api/cron/purge-snapshots`; helper `verifyCronAuthorization` fail-closed (SEC-TS-05) | alternativa de recovery por HTTP interno (`/api/cron/billing-webhook-recovery`) con el patrón canónico existente |
| Workers dedicados | no existen en el repo | opción futura (PM2 local / contenedor), no requerida por el diseño recomendado |
| Colas externas (Redis/QaaS) | ninguna | **descartadas**: no se introduce infraestructura nueva (misión §7) |
| Rutas internas | 5 rutas `/api/cron/*` con auth canónica | plantilla directa para el endpoint de recovery |

### 7.2 Comparación de alternativas

| Criterio | **A. Síncrono con transacciones** (protege el request actual) | **B. Inbox + worker asíncrono dedicado** | **C. Inbox + procesamiento inmediato + recovery periódico** |
|---|---|---|---|
| Durabilidad de la recepción | solo si se añade el INSERT inbox primero | total | total |
| Concurrencia entre entregas | correcta si el claim es BD (INSERT ON CONFLICT + RPC transaccional) | correcta (claim BD) | correcta (claim BD) |
| Latencia percibida por Stripe | mínima (una sola request) | alta (espera al worker) | baja-moderada (procesa en el mismo request tras el commit de recepción; el recovery cubre lo interrumpido) |
| Complejidad operativa | baja | alta (worker vivo, despliegue separado, monitoreo) | **media** (reutiliza pg_cron o Vercel Cron existentes) |
| Coste operativo | bajo | alto (proceso permanente) | bajo (2 jobs programados: recovery horario + purga diaria) |
| Tolerancia a interrupciones | la interrupción del request pierde el procesamiento (depende de reenvío de Stripe) | total | total (lease + recovery) |
| Recuperación manual | n/a | re-drive del worker | redrive manual vía RPC autorizado (§9.6) |
| Compatibilidad con infra actual | total | exige runtime permanente no presente en Vercel serverless | **total** (Vercel + pg_cron ya operativos) |

**Alternativa recomendada: C** — recepción HTTP con INSERT duradero y procesamiento inmediato **limitado por tiempo** (p. ej. `statement_timeout`/budget de la request); todo lo que no alcance a procesar queda `RECEIVED`/`RETRYABLE_FAILED` y el recovery periódico (pg_cron horario primario + Vercel Cron como secundario) lo reclama por lease. No se introducen Redis ni servicios nuevos; las capacidades existentes (pg_cron activo, Vercel Cron operativa, patrón cron-auth) **sí son suficientes** [MEDIDO §2.5].

### 7.3 Recuperación durable sin segunda entrega de Stripe [PROPUESTA — resolución P2-A Codex 2026-12-24]

**El problema señalado:** §7 exige que la recuperación termine sin depender de un reenvío de Stripe, pero si el payload completo no se persiste (política por defecto §9.2) y la fila solo guarda tipo/IDs/hash, un worker de recovery no puede reconstruir los efectos pretendidos (plan del checkout, estado de la suscripción…) a partir de la fila.

**Resolución de diseño (dos capas, sin guardar el payload crudo):**

1. **Inputs de efecto normalizados en la propia fila (`normalized_effects jsonb NOT NULL`)** — derivados del payload VERIFICADO en el momento de la recepción, ANTES del commit del INSERT. La fila queda autocontenida: cualquier worker (el request original, el recovery de pg_cron, el redrive manual) puede ejecutar los efectos desde `normalized_effects` sin el payload crudo y sin una segunda entrega. La relación entre las tres capas es explícita y unidireccional:

   | Capa | Contenido | Cuándo se produce | Vida útil |
   |---|---|---|---|
   | payload original (body crudo) | evento completo de Stripe | verificación de firma | NO se persiste por defecto (solo `payload_hash`); modo forense opcional con purga §9.2 |
   | `normalized_effects` (fila inbox) | inputs mínimos por tipo de evento (§4.1) | derivación en recepción, commit con el INSERT | vida de la fila (misma retención que el inbox) |
   | efectos de negocio | `tenants`/`profiles`/`user_audit_log` | transacción única del worker | estado de negocio permanente |

2. **Ruta de recuperación secundaria desde Stripe (solo reconciliación, no camino primario):** si una fila llegara sin inputs utilizables (p. ej. fila de migración/edge legada), el recovery PUEDE recuperar el evento desde la API de Stripe `GET /v1/events/{stripe_event_id}` (retención documentada de Stripe: 30 días) con la clave de plataforma, bajo límite de tasa y registro de auditoría. Es best-effort y **nunca es el mecanismo que garantiza la recuperación** — la capa 1 lo es; esta capa existe para diagnóstico y reconciliación manual.

**Recuperación tras caída del proceso:** el lease vencido de una fila `PROCESSING`, o una fila `RECEIVED`/`RETRYABLE_FAILED`, se reclaman por el recovery (pg_cron horario + Vercel Cron secundario, §7.1) y re-ejecutan la transacción única de efectos **desde `normalized_effects`** — sin Stripe, sin payload crudo, sin acción humana.

**Datos sensibles:** `normalized_effects` contiene exclusivamente IDs y estados ya persistidos en columnas propias de la fila (`tenant_id`, `stripe_customer_id`, plan, `subscription_status`, señal de frescura) — cero PII adicional; el payload crudo solo se persiste en modo forense con purga 14-30 días (§9.2) y el `payload_hash` cubre integridad/deduplicación forense sin exponer contenido.

**Si el evento NO puede recuperarse:** clasificación `PERMANENT` → `DEAD_LETTER` con `last_error` explícito y alerta persistente (§9.4); el redrive manual autorizado (§9.6) queda documentado. **Nunca pérdida silenciosa**: la fila existe (recepción durable) y su estado terminal es auditable.

**Coherencia con la respuesta HTTP:** la recepción durable PRECEDE a cualquier 200 (§4.2): un 200 jamás confirma un evento no almacenado; si el INSERT de recepción falla → 5xx → Stripe reintenta la entrega completa. La recuperación «sin segunda entrega» opera sobre eventos YA confirmados en el inbox.

---

## 8. REVISIÓN DEL ALCANCE MULTI-TENANT DE `audit_logs`

**Regla R-20 preservada [MEDIDO]:** una tabla desconocida NO obtiene `store_id NULL` por defecto; UNKNOWN falla visible (23514). El modelo propuesto mantiene esa regla y la hace más expresiva.

### 8.1 Estado real medido

- `audit_logs` **no tiene `tenant_id`** [MEDIDO: 12 columnas listadas en §2.4]. La atribución a organización solo es posible hoy transitivamente por `stores.tenant_id` (y para `store_id NULL` no hay atribución ninguna).
- Escritores históricos con `store_id NULL`: `profiles` (trigger), `stores` (ciclo de vida), `system`, `master_products`, `master_parties`, `fin_rule_versions`, `legal_incidents` — las 7 globales de R-20 [MEDIDO: whitelist laxa en E2E + migración #1901].
- Relación `stores.tenant_id` es **NULLABLE**: 53/127 tiendas en E2E sin tenant [MEDIDO]; `profiles.tenant_id` NULLABLE: 74/87 en E2E [MEDIDO]. **[PENDIENTE]** el censo equivalente en producción (CostproBD) requiere autorización de lectura (el guard `ALLOW_PROD=read-only` de AGENTS.md existe; esta misión no ejecutó lecturas sobre producción).
- Existe precedente de esquema con `tenant_id`: `audit_events` (hash-chain, 0 filas) [MEDIDO §2.5].

### 8.2 Clasificación de tres ámbitos + UNKNOWN [PROPUESTA]

| Ámbito | Invariante propuesto (CHECK/familia de constraints) | Efecto sobre R-20 |
|---|---|---|
| **GLOBAL** | `store_id IS NULL AND tenant_id IS NULL AND table_name ∈ GLOBAL_AUDIT_TABLES` | las 7 históricas conservadas sin cambios |
| **TENANT_SCOPED** | `tenant_id IS NOT NULL AND store_id IS NULL AND table_name ∈ TENANT_AUDIT_TABLES` | nuevo conjunto explícito (como las globales: whitelist con guarda) |
| **STORE_SCOPED** | `store_id IS NOT NULL AND tenant_id IS NULL AND table_name ∈ STORE_SCOPED_TABLES` (las 42) | `tenant_id` **derivado** por la BD (`tenant_id := stores.tenant_id`) o mantenido NULL; ver invariante de coherencia |
| **UNKNOWN** | `table_name NOT NULL` fuera de las listas ⇒ rechazo 23514 visible | idéntico a R-20: sin permiso implícito |

### 8.3 Matriz de clasificación e invariantes de coherencia [PROPUESTA]

1. **Invariante de coherencia tenant-store:** si la fila lleva `store_id`, el tenant implícito es `stores.tenant_id`; si además lleva `tenant_id`, debe cumplirse `tenant_id = (SELECT tenant_id FROM stores WHERE id = store_id)`. Implementación propuesta (documento): FK compuesta `(store_id, tenant_id) REFERENCES stores(id, tenant_id)` requiere UNIQUE sobre `stores(id, tenant_id)` + `stores.tenant_id` no NULL — inviable con datos históricos NULL; alternativa recomendada: **trigger/RPC validador** (el acceso de escritura a `audit_logs` ya es service_role/SECDEF) o CHECK funcional con función STABLE. Decisión pendiente del propietario.
2. **Invariante de clasificación única:** cada `table_name` aparece en **exactamente una** lista del registro `audit-table-classification.json` (el validador de #1901 ya exige registro↔SQL sincronizados; se extiende a tres listas).
3. **Invariante anti-hueco:** ningún camino de escritura puede dejar `tenant_id NULL` en TENANT_SCOPED (CHECK) ni `store_id NULL` en STORE_SCOPED (R-20 vigente).
4. **Invariante de derivación:** STORE_SCOPED con `tenant_id` derivado no admite divergencia (la BD la calcula; la app no la envía).

### 8.4 ¿Dónde encaja el webhook? [PROPUESTA]

El evento `STRIPE_WEBHOOK` sobre `tenants` es un **evento de organización** con tenant identificable y **sin tienda**: su ámbito natural es **TENANT_SCOPED** (`tenant_id` = el tenant afectado). Esto **no** es clasificarlo GLOBAL: exige `tenant_id NOT NULL` (más estricto que GLOBAL) y mantiene el aislamiento. Mientras el propietario no apruebe la taxonomía de tres ámbitos y la migración correspondiente, la auditoría del webhook vive en el **inbox** (que sí registra `tenant_id`, `stripe_event_id` y `outcome`) — el inbox es la solución de auditoría de recepción **sin tocar `audit_logs`**.

### 8.5 Backfill y datos sin atribución fiable [MEDIDO en E2E + PENDIENTE producción]

- Fenómeno medido en E2E: tiendas y perfiles con `tenant_id NULL` existen (53 y 74 respectivamente) ⇒ filas históricas de auditoría de esos almacenes no serían atribuibles a tenant por ninguna relación. **[PENDIENTE]** el conteo real en producción (solo lectura; requiere autorización). La estrategia de backfill propuesta: (1) censo read-only de producción; (2) derivación `tenant_id` para STORE_SCOPED vía `stores.tenant_id`; (3) filas con tienda sin tenant quedan con `tenant_id NULL` y se documentan como no atribuibles (no se inventa); (4) filas GLOBAL históricas quedan `tenant_id NULL` por definición.
- Cuantificación esperada de filas sin atribución fiable: **[PENDIENTE]** (censo producción). En E2E: 32 filas `stores` con store NULL… (nota: E2E no es muestra de producción; se reporta solo la existencia del fenómeno).

### 8.6 Clasificación de `tenants` y `system_metrics` — decisión del propietario [PENDIENTE]

Ambas tablas quedan **fuera de cualquier whitelist aprobada** en este diseño. Opciones presentadas para decisión del propietario (ninguna implementada aquí):

| Tabla | Opción A | Opción B | Opción C |
|---|---|---|---|
| `tenants` | TENANT_SCOPED (requiere taxonomía de 3 ámbitos + `tenant_id` en `audit_logs` + migración propia con evidencia y pruebas ±) | GLOBAL (con justificación escrita en el registro de clasificación — decisión que **esta misión no toma**) | sin clasificar: la auditoría de facturación vive en el inbox (recomendado mientras tanto) |
| `system_metrics` | TENANT_SCOPED con `user_id` del operador que dispara el chequeo | GLOBAL con justificación escrita | sin clasificar: los hallazgos de salud viven en la capa de observabilidad (tabla propia propuesta o alertas persistentes §9.5), sin escribir en `audit_logs` hasta decidir |

**Recomendación técnica** (no decisión): `tenants → TENANT_SCOPED` encaja conceptualmente con el modelo de la misión; `system_metrics →` evaluación aparte porque es señal de plataforma (posible GLOBAL con justificación) **o** mejor ubicado fuera de `audit_logs`. Ambas requieren aprobación explícita + migración propia + pruebas positivas y negativas, siguiendo el proceso §4 de `AUDIT-TABLE-CLASSIFICATION.md` (que exige registro ↔ SQL sincronizados).

---

## 9. PRIVACIDAD, SEGURIDAD Y OBSERVABILIDAD

### 9.1 Firma primero [MEDIDO + PROPUESTA]

La verificación de firma precede a toda persistencia (comportamiento actual correcto). **[PROPUESTA]** eliminar el acople del SDK opcional (F1): dependencia explícita `stripe` en `package.json` (decisión del propietario) o verificación HMAC propia (`crypto.timingSafeEqual`) sin SDK — ambas opciones documentadas; mientras el SDK no esté instalado, el endpoint es inoperativo (400 universal).

### 9.2 Payloads y minimización [PROPUESTA]

- **Por defecto NO se persiste el payload completo**: solo `payload_hash` (sha256) + campos mínimos ya extraídos (`event_type`, ids). El payload crudo verificado nunca contiene secretos ni tokens Stripe (Stripe no los envía); sí puede contener email del cliente en algunos eventos ⇒ minimización: no almacenar por defecto.
- **Modo forense opcional** (flag por tipo de evento o global): persistir `payload` truncado (p. ej. 16 KB) para `DEAD_LETTER` con fin de diagnóstico, con **retención corta (14–30 días)** y purga automática (`cron` de purga ya existente como patrón: `/api/cron/purge-snapshots`). `processed_at` + política: filas `PROCESSED` ≥ 90 días se purgan (la unicidad del inbox se conserva vía `payload_hash`… **[PROPUESTA]** mantener la fila completa de `stripe_event_id` en la tabla para deduplicación duradera y purgar solo `payload`; el coste de almacenamiento de la fila ligera es trivial).
- Retención propuesta: `RECEIVED/PROCESSING/RETRYABLE/DEAD` sin límite mientras no estén resueltos + alerta de antigüedad; `PROCESSED` 90 días; `payload` (si existe) 14–30 días.
- **Ciclo de vida del tenant (P2-5, ronda 10)**: la retención NO puede bloquear la eliminación de una organización apta — la FK degradada con `ON DELETE SET NULL` + `tenant_ref` histórico preserva la auditoría y el ciclo de vida (ver la política completa y las alternativas evaluadas en §12-D, «Ciclo de vida del tenant y filas retenidas del inbox»).

### 9.3 Acceso y RLS [PROPUESTA]

- RLS habilitado sobre `billing_webhook_events` con **0 policies para `anon`/`authenticated`** (default-deny — mismo patrón que `idempotency_keys` [MEDIDO]) + grants de escritura solo a `service_role` (que opera con BYPASSRLS [MEDIDO]) y lectura operativa vía vistas admin si se decide.
- `service_role` exclusivo para claim/proceso (patrón ya vigente: ACL del RPC `managed_update_tenant_plan` solo `postgres`+`service_role` [MEDIDO]).
- Reejecución maliciosa: el redrive manual exige autorización admin + escribe auditoría (§9.6); el endpoint de recovery usa `verifyCronAuthorization` (fail-closed); nadie autenticado puede insertar eventos falsos (RLS default-deny + único escritor = backend).

### 9.4 Secretos [MEDIDO + PROPUESTA]

`STRIPE_WEBHOOK_SECRET`/`STRIPE_SECRET_KEY` permanecen solo en env; el diseño **no** los almacena ni los imprime en logs (el logger actual ya los omite; la regla de escaneo de secretos del repo cubre el diff).

### 9.5 Observabilidad [PROPUESTA]

- **Logs estructurados** con `trace_id`/`stripe_event_id` correlacionados (patrón `trg_set_audit_log_trace_id` ya existe en `audit_logs` [MEDIDO]).
- **Métricas** derivables del inbox por SQL (sin stack nuevo): count por `status`, antigüedad del `RECEIVED`/`PROCESSING` más viejo, tasa de `DEAD_LETTER`, intentos promedio. Exposición propuesta: vista `v_billing_inbox_health` + inclusion en `/api/health`.
- **Alertas persistentes**: `DEAD_LETTER` y antigüedad > umbral ⇒ fila en tabla de alertas operativa o evento `system` según decisión del propietario (no se reusa `system_metrics` para esto sin decisión). El logger de consola **no** se presenta como garantía de persistencia (F13): la persistencia de la alerta vive en la BD.
- Cron de recovery emite métricas de cada pasada (reclamados, procesados, fallidos).

### 9.6 Redrive manual con autorización y auditoría [PROPUESTA]

RPC `redrive_billing_webhook_event(p_event_id, p_authorized_by uuid)` — `SECURITY DEFINER`, ACL solo admin/service_role; verifica rol admin del autor; resetea `DEAD_LETTER → RETRYABLE_FAILED` con `attempts` conservado + escribe fila de auditoría `BILLING_WEBHOOK_REDRIVE` con `authorized_by`, motivo y evento. Sin este RPC, un `DEAD_LETTER` no se reprocesa jamás (fail-closed).

---

## 10. MATRIZ DE PRUEBAS Y DEMOSTRACIÓN

### 10.1 Estado de las pruebas existentes [MEDIDO]

- `main`: **sin pruebas** del webhook de billing (solo `sec-ts-03-telegram-webhook` en `src/__tests__/api/`).
- #1905: 13 casos (`billing-webhook-audit-reconciliation.test.ts`) + suite de `health-alerts`. **Todos secuenciales y con mocks de Supabase/Stripe** — demuestran visibilidad de errores y guard de estado secuencial, **no** concurrencia real.

### 10.2 Matriz completa (18 escenarios de la misión) — estado y evidencia

| # | Escenario | Estado inicial | Operación | Resultado esperado | Evidencia en esta misión |
|---|---|---|---|---|---|
| E1 | Primer evento válido | inbox vacío | entrega verificada | `RECEIVED→PROCESSING→PROCESSED`; 1 efecto; 1 auditoría | **SIM S1 PASS** |
| E2 | Mismo evento repetido secuencialmente | `PROCESSED` | redelivery | 200 `duplicate`; sin efectos nuevos | **SIM S2 PASS** |
| E3 | Mismo evento por 2 requests simultáneos | inbox vacío | 2 INSERT + 2 claims paralelos | 1 `created` + 1 `already_received`; 1 efecto | **SIM S3 PASS** (2 procesos reales) |
| E4 | Dos workers reclaman el mismo evento | `RECEIVED` | 2 claims concurrentes | 1 ganador (`rowcount=1`); `attempts=1` | **SIM S4 PASS** |
| E5 | Caída tras persistir el inbox | `RECEIVED` | worker muere antes de claim | `RECEIVED` durable; recovery procesa 1 vez | **SIM S5 PASS** |
| E6 | Caída durante la transacción | `PROCESSING` | muerte intra-transacción | ROLLBACK total (0 efectos); recovery procesa 1 vez tras lease | **SIM S6 PASS** |
| E7 | Caída tras la transacción y antes de responder | `PROCESSED` | commit OK, sin 200 | redelivery → `already_received` → 200; sin re-proceso | **SIM S7 PASS** |
| E8 | Fallo temporal de PostgreSQL | `PROCESSING` | error TRANSIENT clasificado | `RETRYABLE_FAILED` → recovery re-claima → `PROCESSED`; `attempts=2` | **SIM S8 PASS** |
| E9 | Fallo de auditoría | en transacción | error del INSERT de auditoría | transacción única ⇒ rollback completo ⇒ sin efecto ni marca; reintento íntegro (la auditoría ya no es apéndice silencioso sino parte del efecto) | diseño §5.4 (paso 5 dentro de la transacción); reproducible en implementación |
| E10 | Reprocesamiento de un evento bloqueado (`DEAD_LETTER`) | `DEAD_LETTER` | redrive manual autorizado | `RETRYABLE_FAILED` → procesado; auditoría `BILLING_WEBHOOK_REDRIVE` con autor | diseño §9.6; prueba pendiente de implementación |
| E11 | Evento antiguo llega después de uno nuevo | `PROCESSED` con versión N | entrega de versión N−1 | `SKIPPED_STALE`; estado NO regresa | **SIM S11 PASS** |
| E12 | Dos eventos distintos del mismo tenant simultáneos | ambos `RECEIVED` | 2 transacciones paralelas | serialización por `FOR UPDATE` de `tenants`; orden de confirmación único; sin estados intermedios corruptos | diseño §5.1-7 (RPC ya usa FOR UPDATE [MEDIDO]); prueba PostgreSQL pendiente de implementación |
| **S20a** | Dos eventos del mismo tenant con IGUAL `event.created` | 2º entrega `RECEIVED` | empate → `AMBIGUOUS` → reconciliación canónica | `APPLIED_CANONICAL`; JAMÁS `SKIPPED_STALE` ante empate; cambio preservado | **SIM S20a PASS** |
| **S20b** | Renovación + actualización en el mismo segundo | 2 eventos v9/v9 | plan vigente preservado por canónico | enterprise v10 sin degradar | **SIM S20b PASS** |
| **S20c** | Dos eventos con resultados diferentes y orden indeterminado | órdenes AB y BA | ambos convergen al estado canónico | mismo estado final (pro/active/7) en ambos órdenes | **SIM S20c PASS** |
| **S20d** | Reconciliación canónica exitosa | empate + canónico OK | `APPLIED_CANONICAL` + efecto `CANONICAL_SYNC` + auditoría | `PROCESSED` con convergencia de versión | **SIM S20d PASS** |
| **S20e** | Reconciliación canónica FALLIDA | empate + canónico 5xx | `PENDING_RECONCILIATION` TRANSIENT | SIN efectos; tenant SIN sobrescribir; NO PROCESSED; reintentable | **SIM S20e PASS** |
| **S20f** | TIMEOUT durante reconciliación | empate + canónico lento | `PENDING_RECONCILIATION` TRANSIENT | idéntico a fallo: sin pérdida ni sobrescritura | **SIM S20f PASS** |
| **S20f2** | Respuesta canónica CONTRADICTORIA (versión < local) | empate + canónico regresivo | señal no resuelve → `PENDING_RECONCILIATION` | jamás se aplica un canónico que retroceda el reloj local | **SIM S20f2 PASS** |
| **S20g** | Recuperación tras CAÍDA real con ambigüedad | hijo muere con `PENDING_RECONCILIATION` | proceso nuevo con canónico OK reclama | `APPLIED_CANONICAL` enterprise v7; evento no perdido | **SIM S20g PASS** |
| **S20h** | Entrega duplicada del evento ambiguo | 2ª entrega del mismo `stripe_event_id` | `ON CONFLICT DO NOTHING` | `already_received`; 1 fila; 1 efecto; idempotencia intacta | **SIM S20h PASS** |
| **S20i** | Timestamps claramente ordenados (regresión) | v8 aplicado, llega v5 | guard anti-regresión intacto | `SKIPPED_STALE` para v5; enterprise v8 permanece | **SIM S20i PASS** |
| **S20j** | Deadline de reintento de reconciliación (ronda 9) | PENDING con deadline `next_attempt_at` futuro (lease NULL) | NO reclamable antes del plazo; tras vencer: `APPLIED_CANONICAL` | sin bucle de reintentos ante caída del proveedor (P2-7: NULL no es permiso) | **SIM S20j PASS** |
| **S20k** | Snapshots canónicos de IGUAL versión tras actualización concurrente (P2-4) | 2 workers, 2 eventos ambiguos, snapshots provider distintos misma versión | W1 commitea; el snapshot premiado en premisa OBSOLETA de W2 se RECHAZA | CONFLICTO → `PENDING_RECONCILIATION` con nueva reconciliación; estado confirmado NO sobrescrito | **SIM S20k PASS** |
| **S20l** | Forkserver arrancado ANTES del cambio de contexto (P2-1) | hijo vía forkserver sin el override de entorno | config EXPLÍCITA como argumento al worker | `PENDING` reclamable de inmediato → `APPLIED_CANONICAL` aunque el env NO llegó | **SIM S20l PASS** |
| **S21** | Tope de reintentos (P2-3) | fallos transitorios repetidos hasta `MAX_ATTEMPTS` | claim del candidato agotado | `DEAD_LETTER` terminal con error/motivo PERSISTIDOS; fuera del conjunto reclamable; sin reintentos infinitos | **SIM S21 PASS** |
| **S22** | Fencing del claim durante la consulta externa (P2-6) | lease VENCE durante la consulta canónica; recovery reclama y aplica | respuesta TARDÍA del worker original | `LOST_CLAIM`: sin efectos, sin auditoría, sin tocar la fila; el canónico del recovery permanece | **SIM S22 PASS** |
| E13 | `profiles.plan` desactualizado | caché stale | guard antes del RPC | el guard de #1905 NO omite el RPC (reconcilia) | [MEDIDO] test #1905 «invoice.paid con caché desactualizado»; en el diseño el efecto incluye `profiles` en la transacción ⇒ invariantemente sincronizado |
| E14 | Tenant inexistente | `stripe_customer_id` sin tenant | procesamiento | `SKIPPED_NO_TENANT` (PERMANENT, visible) o `DEAD_LETTER` con alerta; **sin** 500 eterno | diseño §5.4 paso 3; prueba pendiente de implementación |
| E15 | Firma Stripe inválida | — | POST sin firma válida | 400; **cero persistencia** | [MEDIDO] route.ts:49-53 (+ test #1905 «firma inválida 400») |
| E16 | Intento de procesar un evento `PROCESSED` | `PROCESSED` | claim de nuevo | `rowcount=0`; sin efectos | **SIM S16 PASS** |
| E17 | Payload incompatible/incompleto | `RECEIVED` | sin campos requeridos | clasificación `PERMANENT` → `DEAD_LETTER` visible con `last_error`; nunca 200-éxito-silencioso | diseño §5.4; prueba pendiente de implementación |
| E18 | Worker con lease vencido | `PROCESSING` lease expirado | otro worker reclama | re-claim único; `attempts+1` | **SIM S18 PASS** |
| E19a | Renovación (`invoice.paid`) de tenant `enterprise` con caída tras persistir | `RECEIVED` (inputs `PRESERVE_CURRENT`) | worker muere antes de claim | recovery aplica `active` PRESERVANDO `enterprise` (jamás `pro`) | **SIM S19a PASS** |
| E19b | Renovación de tenant `pro` con caída DURANTE efectos | `PROCESSING` intra-transacción | muerte intra-transacción | ROLLBACK; recovery aplica `active/pro` 1 vez (sin duplicados) | **SIM S19b PASS** |
| E19c | `customer.subscription.updated` (past_due) de tenant `enterprise` con caída | `RECEIVED` (inputs `PRESERVE_CURRENT`) | worker muere antes de claim | recovery: plan `enterprise` conservado + estado `past_due` | **SIM S19c PASS** |
| E19d | `customer.subscription.deleted` de tenant `enterprise` con caída | `RECEIVED` (inputs `plan=free`) | worker muere antes de claim | recovery: plan `free` + estado `cancelled` (eliminación NO preserva) | **SIM S19d PASS** |
| E19e | `invoice.paid` sin estado local del tenant | `RECEIVED` (inputs `PRESERVE_CURRENT`) | tenant inexistente | `PROCESSED` + `SKIPPED_NO_TENANT`; cero efectos (plan NO inventado) | **SIM S19e PASS** |

### 10.3 Método de simulación y sus límites [MEDIDO + declarado]

- **Artefactos:** `docs/architecture/ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001/sim-inbox/sim_inbox_concurrency.py` (proyección SQLite del contrato §5.4; procesos del SO reales con `multiprocessing`, WAL, `busy_timeout`, BEGIN IMMEDIATE como análogo de bloqueo de escritura) y `evidence.json` (resultados íntegros, regenerado junto al script). **Reproducible desde cualquier checkout limpio (P2-C Codex 2026-12-24): cero rutas absolutas — la BD va a un directorio temporal por corrida (`tempfile.mkdtemp`) y la evidencia se escribe repo-relativa; sobreescribibles con `SIM_INBOX_DB`/`SIM_INBOX_EVIDENCE`:**

  ```bash
  python3 docs/architecture/ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001/sim-inbox/sim_inbox_concurrency.py   # exit 0 ⇔ 31/31 OK
  python3 docs/architecture/ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001/sim-inbox/crash_sqlite_test.py              # aserciones duras: exit != 0 ante fila inesperada
  python3 docs/architecture/ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001/sim-inbox/crash_sqlite_test.py --self-test  # demuestra que los modos negativos fallan (exit != 0)
  ```
- **Ejecutado:** **31 escenarios, 31/31 PASS** (2026-12-26, misión ADNEGOCIO-4BR-002 §3: ronda 10 de P2 sobre #1908 — los 8 hallazgos resueltos): **P2-1** (S20g/S20l) la configuración de reintento y la fuente canónica viajan COMO ARGUMENTOS explícitos al worker — bajo forkserver (start method por defecto de Python 3.14 POSIX) el servidor arranca con el contexto original y los cambios de entorno del padre POSTERIORES a su arranque NO llegan a los hijos (S20l lo demuestra: `env_del_hijo=null` y el deadline correcto AUN ASÍ); **P2-2** el handoff canónico es un struct versionado CON PROCEDENCIA (tenant/estado/versión/fetched_at/evento motivador/revisión local previa) y sin procedencia NO se acepta; **P2-3** (S21) el tope `MAX_ATTEMPTS` se APLICA en el claim: el candidato agotado transita a `DEAD_LETTER` con error/motivo PERSISTIDOS y sale del conjunto reclamable (sin reintentos infinitos); **P2-4** (S20k) los snapshots canónicos de IGUAL versión tras actualización concurrente se RECHAZAN (conflicto → PENDING, nueva reconciliación): el código anterior solo rechazaba versiones estrictamente más antiguas y sobrescribía el estado recién confirmado; **P2-6** (S22) la transacción de efectos re-valida el claim bajo el lock (owner+token+lease+estado): la respuesta tardía del worker que perdió el claim NO aplica efectos ni escribe auditoría (`LOST_CLAIM`); **P2-7** el estado `PENDING_RECONCILIATION` está incluido en el contrato de recuperación (§12-C) con deadline explícito `next_attempt_at` — NULL NO es permiso de reintento inmediato; **P2-8** el snapshot de evidencia incluye `last_error`/`error_class`/`next_attempt_at` y la evidencia S20e/S20f/S20f2 verifica el valor PERSISTIDO (regresión: si la columna desaparece del snapshot, KeyError → FAIL). S19a–S19e y S20a–S20j preservados (semántica de plan explícita por evento, `PRESERVE_CURRENT`, `SKIPPED_NO_TENANT` fail-closed, convergencia S20c en ambos órdenes intacta bajo validación conjunta). **Verificación negativa:** reintroducido el defecto (empate→stale), los escenarios fallan y el exit code es 1 — la simulación FALLA de verdad ante un resultado incorrecto. Regenerado en **fork** (por defecto), **spawn**, **forkserver** (`SIM_INBOX_START_METHOD=forkserver` — reproduce el default de Python 3.14 POSIX), **desde directorio externo** y con **`python3 -O`** — todos 31/31, evidencia repo-relativa junto al script).
- **Crash-safety con aserciones DURAS** (`crash_sqlite_test.py`, P2-B ronda 6 «Fail the crash-safety script on unexpected rows»): antes solo imprimía los estados de las filas — ahora la fila no confirmada NO sobrevivir al crash, la confirmada perderse, o cualquier desviación del resultado exacto `[(‘y’, 2)]` ⇒ `AssertionError` + **exit != 0** (un resultado incorrecto jamás queda como PASS). **Pruebas negativas:** `SIM_INBOX_CRASH_NEGATIVE=rollback|durable` invierten una expectativa documentada y el script DEBE fallar; la corrida `--self-test` ejecuta ambos modos en subproceses y exige que fallen — verificado: ambos fallan con `AssertionError` específico (no un error accidental).
- **Límites declarados (honestidad de evidencia):**
  1. SQLite serializa escritores a nivel de BD completa; PostgreSQL usa MVCC + bloqueos de fila. El mecanismo validado (UPDATE condicional con re-evaluación de predicado + PK única) es semánticamente equivalente bajo `READ COMMITTED` (PostgreSQL re-evalúa el predicado del UPDATE sobre la versión más reciente de la fila bloqueada), pero la **ejecución PostgreSQL real no se ejecutó en esta misión**.
  2. `FOR UPDATE SKIP LOCKED` (opción de cola recomendada en PG para alto volumen) no es simulable en SQLite: se documentó por diseño y su prueba pertenece a la fase de implementación (CostproE2E, transacciones reversibles).
  3. Las pruebas que **aún no pueden realizarse sin autorización de implementación**: E9–E14, E17 en PostgreSQL real; cualquier prueba de integración del webhook real; validación del CHECK de `user_audit_log` (hallazgo F11/§2.4) con transacción reversible en E2E.
  4. La reconciliación canónica simulada (S20) usa una fuente canónica INYECTADA (`SIM_INBOX_CANONICAL`): valida la LÓGICA de decisión (ambigüedad → arbitraje → estados), NO la semántica transaccional de una llamada real a la API de Stripe ni la resiliencia real de red. La consulta canónica real (timeout, reintento, circuit breaker) pertenece a la misión de implementación.
  5. **Este documento es una arquitectura PROPUESTA: NO está implementada en runtime.** La simulación SQLite valida exclusivamente la lógica simulada y NO demuestra la semántica transaccional de PostgreSQL (§ límite 1). La implementación real requerirá una misión independiente con migración revisada y una bateria de pruebas PostgreSQL sobre CostproE2E (§12, decisiones del propietario pendientes).

  **Declaración expresa (P2-C, honestidad de evidencia): la simulación SQLite demuestra la LÓGICA del mecanismo (claim/lease/idempotencia/estados+outcome), pero NO certifica por sí misma el comportamiento transaccional de PostgreSQL** — la equivalencia semántica bajo READ COMMITTED es argumentada (punto 1) y su validación real pertenece a la fase de implementación autorizada en CostproE2E (§12-D, fase 2).

---

## 11. EVALUACIÓN DEL PR #1905 (evaluación específica; PR no modificado)

### 11.1 Qué corrige realmente [MEDIDO]

1. Todo resultado de Supabase (dedup, RPC, UPDATE, INSERT de auditoría) ahora verifica `error` — **elimina el éxito falso** de `main` (F3).
2. Fallo de efecto → 500 con reintento de Stripe (efectos SET idempotentes); fallo de auditoría → 200 con `audit_logged:false` + `warning` explícito — **fallo visible sin indicar re-proceso** para auditoría.
3. Guard de estado secuencial (tenant + `profiles.plan`) que evita re-ejecutar el RPC y **evita duplicar filas `TENANT_PLAN_UPDATED`** en reintentos parciales — corrige la mitad secuencial de F10.
4. Diferencia `PGRST116` (sin tenant) de errores reales de lookup — evita 500 eternos por eventos de prueba.
5. 13 pruebas nuevas (con mocks) y suite de `health-alerts`.

### 11.2 Qué riesgos permanecen [MEDIDO + INFERIDO]

1. **La única persistencia de idempotencia sigue siendo la fila de auditoría** (`audit_logs.metadata->>stripe_event_id`). Con #1901 aplicado, esa fila **nunca puede escribirse** para este flujo (23514, F5) ⇒ el circuito de dedup queda **estructuralmente muerto**: cada redelivery re-entra al procesamiento completo, defendido solo por el guard de estado (secuencial). **Combinación #1901+#1905 = sin deduplicación duradera.**
2. **Concurrencia no resuelta**: dos entregas simultáneas leen ambas el estado viejo y ambas llaman al RPC (§5.2) ⇒ `TENANT_PLAN_UPDATED` duplicado bajo carrera; sin Inbox, no hay claim atómico.
3. `audit_logged:false` **no es una cola duradera**: no genera almacenamiento persistente, ni alerta operativa garantizada, ni mecanismo de redrive (F13). Si el logger no tiene recolector persistente (Vercel serverless rota logs), la evidencia del fallo se pierde.
4. Cuando falla **la única persistencia de `stripe_event_id`** (el INSERT de auditoría), el sistema no recuerda el evento: la respuesta correcta (`received:true, audit_logged:false`) **invita a Stripe a no reintentar** ⇒ cualquier pérdida intermedia queda sin recuperación interna.
5. Guard no transaccional (TOCTOU §5.2); `invoice.paid` puede resucitar estados (F8); mapeo de estados distorsiona (F7); `record_id='unknown'` → 22P02 probable en subscription/invoice (F6).
6. No añade manejo de `attempt_count`/orden (Stripe entrega repetidos/desordenados); sin `DEAD_LETTER`, un fallo determinista (p. ej. ERR_TENANT_NOT_FOUND) genera reintentos durante ~3 días sin señal interna.

### 11.3 ¿Mitigación temporal o definitiva? — Recomendación técnica explícita

**[PROPUESTA]** #1905 es una **mitigación temporal legítima y segura de conservar** (fallo visible, sin éxito falso, sin relajar R-20) y **no debe considerarse solución definitiva**. Recomendación: **(1) conservar** #1905 hasta que la arquitectura de inbox (§12-C) esté en producción y validada; **(2) modificar posteriormente**: cuando el inbox exista, la capa de dedup del webhook se reoriente al inbox (la auditoría `STRIPE_WEBHOOK` sobre `audit_logs` desaparece del flujo o se convierte en auditoría del inbox según la decisión §8.6); **(3) sustituir definitivamente** el circuito de idempotencia por el RPC transaccional §5.4. No presentar `audit_logged:false` como sustituto de una cola duradera — es un marcador de telemetría, no una cola.

---

## 12. DECISIONES DE ARQUITECTURA Y ENTREGABLES

### 12-C. Arquitectura recomendada

```mermaid
flowchart LR
    subgraph Stripe
        EV[Entrega de eventos<br/>reintentos ~3 días]
    end
    subgraph App[Vercel / Next.js API]
        WH[POST /api/billing/webhook<br/>1. verifyCronAuth n/a · firma Stripe<br/>2. INSERT inbox ON CONFLICT DO NOTHING<br/>3. intento de proceso inmediato time-boxed]
        CRON[/api/cron/billing-webhook-recovery<br/>verifyCronAuthorization fail-closed/]
    end
    subgraph DB[(PostgreSQL Supabase · service_role)]
        INBOX[(billing_webhook_events<br/>UNIQUE stripe_event_id · estados · lease)]
        RPC[[process_billing_webhook_event<br/>claim + FOR UPDATE tenants<br/>+ efectos + user_audit_log + PROCESSED]]
        TEN[(tenants / profiles)]
        UAL[(user_audit_log)]
        CRONDB[pg_cron recovery horario<br/>patrón release_expired_reservations]
    end
    EV --> WH
    WH --> INBOX
    INBOX --> RPC --> TEN
    RPC --> UAL
    RPC --> INBOX
    CRON --> INBOX
    CRONDB --> INBOX
```

**Contratos entre componentes:**

| Contrato | Definición |
|---|---|
| Stripe → webhook | verificación de firma **antes** de persistir; respuesta 2xx solo tras recepción durable (INSERT confirmado) |
| webhook → inbox | `INSERT … ON CONFLICT (stripe_event_id) DO NOTHING RETURNING` — devuelve `created|already_received`; si `already_received` y `status=PROCESSED` → 200 inmediato |
| webhook/worker → RPC | `process_billing_webhook_event(p_event_id, p_claimed_by, p_claim_token, p_canonical jsonb NULL)`; devuelve `PROCESSED(APPLIED\|SKIPPED_*)\|APPLIED_CANONICAL\|LOST_CLAIM\|ALREADY_CLAIMED\|NOT_CLAIMABLE`. **P2-2 (ronda 10)**: `p_claim_token` fencia la transacción de efectos (P2-6) y `p_canonical` es el HANDOFF VERSIONADO CON PROCEDENCIA de la reconciliación (§5.4 3c-i): `{tenant, plan, subscription_status, version, fetched_at, event_id, observed_local{plan,status,version}}` — sin procedencia completa el RPC lo rechaza (→ PENDING); con premisa local obsoleta (concurrencia) declara CONFLICTO (→ PENDING, P2-4). Un resultado canónico sin procedencia verificable NO es aceptable.
| RPC → datos | transacción única: **fencing del claim** (re-validación owner+token+lease+estado bajo el lock, P2-6) → `FOR UPDATE tenants` → guard frescura → validación conjunta del handoff canónico (P2-2/P2-4) → efectos `tenants`+`profiles` → `user_audit_log` → marcaje inbox |
| recovery → inbox | reclama por lease vencido o deadline de reintento (`RECEIVED` sin dueño; `PROCESSING` con `lease_expires_at` vencido; `RETRYABLE_FAILED` y **`PENDING_RECONCILIATION` con `next_attempt_at` VENCIDO** — P2-7 ronda 10: incluidos EXPLÍCITAMENTE en el contrato de recuperación; NULL nunca es permiso de reintento inmediato) con límite de lote; el candidato con `attempts >= MAX_ATTEMPTS` transita a `DEAD_LETTER` y sale del conjunto reclamable (P2-3) |
| inbox → observabilidad | vista de salud (`status`, antigüedad, `error_class`) + alertas persistentes de `DEAD_LETTER`/antigüedad |
| redrive (humano) | RPC autorizado admin: `DEAD_LETTER → RETRYABLE_FAILED` + auditoría del redrive |

**Máquina de estados, claves de idempotencia y límites de atomicidad:** definidos en §4.2 y §5. Resumen: una frontera de atomicidad (transacción de efectos+marcaje), un claim atómico por BD, un lease temporal, y una unicidad de recepción por `stripe_event_id`.

### 12-D. Migración futura — propuesta **solo como documento** (NO ejecutar sin autorización)

**DDL propuesto (extracto normativo; versión completa como anexo del PR):**

```sql
-- FASE 1: tabla inbox (documento, NO aplicado)
CREATE TABLE IF NOT EXISTS public.billing_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stripe_event_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  api_version text,
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE SET NULL,  -- P2-5: NO bloquea el ciclo de vida del tenant (§9.7)
  tenant_ref text NOT NULL,                     -- P2-5: identificador histórico (auditoría sin FK bloqueante)
  stripe_customer_id text,
  status text NOT NULL DEFAULT 'RECEIVED'
    CHECK (status IN ('RECEIVED','PROCESSING','PROCESSED','RETRYABLE_FAILED','DEAD_LETTER','PENDING_RECONCILIATION')),
  outcome text CHECK (outcome IN ('APPLIED','APPLIED_CANONICAL','SKIPPED_DUPLICATE','SKIPPED_STALE','SKIPPED_NO_TENANT','SKIPPED_CANONICAL_NOOP') OR outcome IS NULL),
  received_at timestamptz NOT NULL DEFAULT now(),
  processing_started_at timestamptz,
  processed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error_code text, last_error_message text, error_class text CHECK (error_class IN ('TRANSIENT','PERMANENT') OR error_class IS NULL),
  claimed_by text, claim_token text,            -- P2-6: fencing del claim (worker:attempt:nonce)
  lease_expires_at timestamptz,                  -- lease del estado PROCESSING (claim vigente)
  next_attempt_at timestamptz,                   -- P2-7: deadline de reintento (PENDING_RECONCILIATION / RETRYABLE_FAILED); NULL = NO reclamable
  payload_hash text NOT NULL,
  payload jsonb,                       -- solo en modo forense; purga 14-30 días
  normalized_effects jsonb NOT NULL DEFAULT '{}',  -- inputs de efecto (§7.3, P2-A): recovery sin 2ª entrega
  freshness_signal timestamptz,        -- max(subscription.updated|event.created) para guard anti-regresión
  trace_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_bwe_status_lease ON public.billing_webhook_events (status, lease_expires_at);
CREATE INDEX idx_bwe_status_next_attempt ON public.billing_webhook_events (status, next_attempt_at);  -- P2-7: claim de recovery por deadline
CREATE INDEX idx_bwe_tenant ON public.billing_webhook_events (tenant_id) WHERE tenant_id IS NOT NULL;
CREATE INDEX idx_bwe_received_at ON public.billing_webhook_events (received_at DESC);
ALTER TABLE public.billing_webhook_events ENABLE ROW LEVEL SECURITY;
-- default-deny: 0 policies para anon/authenticated; escritura solo service_role (BYPASSRLS medido)
```

**Ciclo de vida del tenant y filas retenidas del inbox (P2-5, ronda 10 «Preserve organization
deletion when adding inbox rows» — SOLO documento, sin DDL ejecutado):**

El `DELETE /api/organizations/[id]` real (`src/app/api/organizations/[id]/route.ts`, líneas
246-283) elimina la organización cuando NO tiene tiendas ni usuarios activos (verificación
explícita 409 con conteos; "Nada de cascadas"). Con la FK en su forma por defecto (`NO
ACTION`), cualquier fila del inbox retenida ≥ 90 días (§9.2) haría FALLAR esa eliminación con
23503 — la actividad de facturación haría indeleble a una organización apta. Se evalúan las
alternativas y se decide:

| Alternativa | Efecto sobre auditoría | Efecto sobre el ciclo de vida | Decisión |
|---|---|---|---|
| `NO ACTION` (por defecto) | intacta | **BLOQUEA la eliminación del tenant durante toda la retención** | descartada (defecto P2-5) |
| `ON DELETE CASCADE` | **DESTRUYE la evidencia** del inbox (dedup forense ≥ 90 días §9.2) | eliminación normal | descartada (viola la retención) |
| Tombstone en `tenants` (borrado lógico) | intacta | cambia la semántica de organización (el `DELETE` real ya existe y el propietario no ha pedido borrado lógico) | descartada (decisión de propietario, no técnica) |
| Archivado previo a tabla fría | intacta (duplicada en frío) | eliminación normal tras copiar | posponible (operación extra; innecesaria mientras el volumen sea trivial §12-D) |
| **`tenant_ref` histórico + `tenant_id uuid ON DELETE SET NULL`** | **INTACTA: `tenant_ref` conserva la procedencia; la fila sigue siendo deduplicable y auditable** | **eliminación normal del tenant: la FK degrada a NULL sin bloquear** | **adoptada** |

Política resultante (propuesta, para la fase 1 de §12-D):

1. La recepción graba SIEMPRE `tenant_ref` (identificador histórico, texto, PII-free) además
   de `tenant_id` (optimización de lookup mientras el tenant existe).
2. `ON DELETE SET NULL`: la eliminación de la organización (según el comportamiento REAL de
   la ruta, que ya exige cero tiendas y cero usuarios activos) degrada `tenant_id` a NULL y
   NO se ve bloqueada por la retención del inbox.
3. La deduplicación (PK `stripe_event_id`) y la auditoría de facturía NO dependen de la FK:
   `tenant_ref` conserva la trazabilidad hasta la purga (§9.2: PROCESSED ≥ 90 días).
4. Anonimización adicional: no aplica (el `tenant_ref` es un uuid, no PII); si el
   propietario define una política de privacidad más estricta, la purga de §9.2 es el punto
   de aplicación — decisión D8 ya registrada.
5. Alineación explícita con la ruta: la ruta NO se modifica en esta propuesta; el DDL
   propuesto evita que la tabla nueva introduzca una restricción que la ruta actual no
   puede satisfacer. **No se ejecuta DDL en esta misión** (regla §12-D: solo documento).

**Estrategia de despliegue por fases (propuesta):**

| Fase | Contenido | Precondiciones | Rollback |
|---|---|---|---|
| 0 | Fusionar #1901 y #1905 (decisión del propietario; orden recomendado: #1901 primero para que la auditoría del webhook falle **visible** desde el día 1) | checks verdes | reversión de PRs por Git |
| 1 | Crear inbox + RLS + recepción: el webhook persiste la recepción **antes** de cualquier efecto; respuesta 2xx tras INSERT duradero | migración revisada; `stripe` SDK instalado (F1) o HMAC propio | `DROP TABLE` (sin dependientes: el webhook mantiene camino viejo por flag) |
| 2 | RPC transaccional `process_billing_webhook_event` + reorientación de dedup al inbox (doble escritura de marca: inbox como fuente, `audit_logs` deprecado para este fin) | fase 1 en producción; pruebas E1-E8/E11/E16/E18 en E2E | flag de feature: volver al guard de #1905 |
| 3 | Recovery: pg_cron horario (patrón R-24) + ruta `/api/cron/billing-webhook-recovery` (SEC-TS-05) + purga de payloads + vista de salud + alertas | fases 1-2 | desactivar job (`cron.unschedule`) / ruta sin cron en vercel.json |
| 4 | Auditoría de organización: migración de taxonomía (§8) + `tenant_id` en `audit_logs` + backfill + clasificación de `tenants`/`system_metrics` **solo con decisión del propietario** | decisión explícita; censo producción read-only | DOWN documentado: restaurar CHECK anterior (patrón #1901: swap con pre-chequeo) |
| 5 | Limpieza: retirar guard/dedup de `audit_logs` del webhook, retirar flag, retirar marca duplicada | fase 3 estable (≥ 2 semanas) | conservar commit revertible |

**Backfill necesario:** no aplica a `billing_webhook_events` (tabla nueva; los eventos históricos de Stripe no se re-simulan — la ventana de reentrega de Stripe es ~3 días). Para la fase 4: censo y derivación `tenant_id` (§8.5) con conteo de filas no atribuibles informado al propietario antes de decidir.

**Compatibilidad hacia atrás:** fases con flags; el RPC vigente `managed_update_tenant_plan` **no se re-emite** en las fases 1-3 (el nuevo RPC lo invoca o absorbe su cuerpo en fase 2 — decisión de implementación); REM-INV-6 superficie certificada intacta hasta fase 2 (con re-certificación según CP-BRA-001).

**Verificaciones previas por fase:** manifiesto replay `--check`, `validate-r20.mjs` (fase 4: clasificación), batería E2E aislada (los 18 escenarios §10.2 en PostgreSQL real), check-writers, escaneo de secretos del diff, declaración CP-BRA-001 (regla afectada: `BILL-*` de facturación si existe en catálogo; ninguna regla de plan/periodo se altera).

**Impacto RLS/grants/índices/rendimiento/almacenamiento:** tabla nueva default-deny (0 riesgo de exposición); índices propuestos cubren las 3 consultas calientes (claim por estado+lease, lookup por tenant, métrica por received_at); volumen estimado trivial (órdenes de magnitud: eventos de facturación por día ≪ eventos POS ya operados en `audit_logs`); `payload` limitado por truncamiento y purga; `audit_logs` **sin cambios de rendimiento** (el webhook deja de escribir en él).

### 12-F. Decisiones del propietario vs técnicas

| # | Decisión | Naturaleza |
|---|---|---|
| D1 | Adoptar alternativa C (inbox + proceso inmediato + recovery) | técnica-recomendada (requiere ok por tocar camino de facturación) |
| D2 | Instalar dependencia `stripe` (F1) o verificar firma con HMAC propio sin SDK | **propietario** (nueva dependencia = decisión del propietario según AGENTS.md §6) |
| D3 | Fusionar #1901 y #1905 (y en qué orden) | **propietario** |
| D4 | Taxonomía de 4 ámbitos + columna `tenant_id` en `audit_logs` | **propietario** (migración + política) |
| D5 | Clasificar `tenants` (TENANT_SCOPED vs GLOBAL vs sin clasificar) | **propietario** — **esta misión NO lo decide ni implementa** |
| D6 | Clasificar `system_metrics` (o sacar la señal de salud de `audit_logs`) | **propietario** |
| D7 | Mapeo completo de estados de suscripción (trialing/unpaid/incomplete → ?) | **propietario** (regla comercial — no se altera en esta misión) |
| D8 | Retención/purga de payloads forenses (14-30 días) y filas PROCESSED (90 días) | propietario-política (propuesta técnica en §9.2) |
| D9 | Actor de auditoría del RPC (`SYSTEM_PLAN_SYNC` vs actor definido) para resolver F11 | propietario (afecta semántica de `user_audit_log`) |
| D10 | Redrive manual: rol autorizado y flujo de aprobación | propietario-operativo |
| D11 | Verificar F11 (23514 de `user_audit_log` en el camino webhook→RPC) con transacción reversible en CostproE2E | propietario (autoriza la ejecución; técnico en contenido) |

---

## 13. GOBERNANZA Y CIERRE

### 13.1 La pregunta rectora, respondida con evidencia

**¿Qué sucede si Stripe entrega simultáneamente el mismo evento varias veces y el proceso se interrumpe en cualquier punto del flujo?**

Con la arquitectura propuesta (y demostrado por la simulación §10.3):

| Punto de interrupción | Estado tras la interrupción | Continuación garantizada | Evidencia |
|---|---|---|---|
| antes de la recepción durable | nada persistido | Stripe reintenta (comportamiento estándar) | — |
| tras recepción durable | fila `RECEIVED` en inbox | recovery reclama y procesa **1 vez** | S5 |
| tras claim, antes de efectos | `PROCESSING` + lease | al vencer el lease, re-claim único | S18 |
| dentro de la transacción de efectos | ROLLBACK total (0 efectos, 0 auditoría) | re-claim tras lease ⇒ aplicación íntegra 1 vez | S6 |
| tras COMMIT, antes de responder | `PROCESSED` durable | redelivery → `ON CONFLICT DO NOTHING` → 200 sin re-proceso | S7 |
| N entregas simultáneas | 1 `created`, N−1 `already_received` | exactamente una vía de procesamiento por `stripe_event_id` | S3/S4 |

En **todas** las interrupciones: **ningún evento perdido** (o está duradero en el inbox o Stripe reintenta sobre una recepción duradera), **ningún efecto duplicado** (la única frontera de efectos es un COMMIT único precedido de claim atómico), **ninguna auditoría descartada en silencio** (la auditoría de negocio es parte de la transacción; el fallo de recepción/proceso deja `last_error`+`error_class`+métricas persistentes). **No** se promete exactly-once distributivo: se entrega at-least-once en recepción + at-most-once en efectos por evento + deduplicación duradera por PK.

### 13.2 Lo realizado en esta misión

- Preflight completo con API oficial de GitHub e introspección read-only de CostproE2E (Management API; guard anti-ref + anti-DDL/DML en el script).
- Lectura integral del webhook (main y #1905), RPC y sus 4 migraciones, esquemas reales (5 tablas), R-20 y registro de clasificación, gobernanza (AGENTS.md, docs/quality/business-rules, worklog), infraestructura de ejecución (pg_cron, Vercel Cron, PM2).
- Simulación de concurrencia del mecanismo propuesto: **31/31 PASS** con procesos reales (SQLite efímero local; crash-safety verificada con aserciones duras y pruebas negativas; fork/spawn/forkserver/`python3 -O`/directorio externo — ronda 10 ADNEGOCIO-4BR-002: 8 P2 Codex de #1908 resueltos localmente con escenarios adversariales S20k/S20l/S21/S22 y el contrato de handoff canónico con procedencia + fencing + `next_attempt_at` + tope de intentos).
- Este informe (documento de arquitectura) + worklog + PR de documentación (sin cambios de comportamiento).

### 13.3 Hechos medidos / inferidos / propuestas / pendientes (recapitulación)

- **Hechos medidos:** §2.1 (PRs), §2.4-2.5 (esquema, infra), §3.2 (F1-F13 con ruta:línea), §10.3 (31/31 PASS; ronda 10: 8 P2 Codex de #1908 resueltos localmente con pruebas adversariales — pendientes de re-revisión Codex, cuota agotada).
- **Hechos inferidos (con cadena de razonamiento):** muerte de la dedup tras #1901 (§11.2-1), 22P02 de `record_id` (F6), 23514 de `user_audit_log` en el RPC (F11/§2.4), 400 universal por SDK ausente (F1), carrera del guard bajo concurrencia (§5.2).
- **Decisiones propuestas:** §12-C (alternativa C), §12-D (fases 0-5), §9 (seguridad/observabilidad), §8.2-8.4 (taxonomía).
- **Decisiones pendientes del propietario:** D1-D11 (§12-F), especialmente D5/D6 (clasificación de `tenants`/`system_metrics` — **no decididas aquí**).
- **Pruebas realizadas:** simulación 16/16 (fork + spawn forzado + directorio externo) + crash-safety con aserciones duras y negativas; **pruebas que aún no pueden realizarse sin autorización de implementación:** validación PostgreSQL real en E2E (E9-E14, E17), verificación en vivo de F11, censo de producción read-only para backfill (§8.5).

### 13.4 Registro en `worklog/`

Se registra la misión en `worklog/24122026-stripe-webhook-inbox-tenant-audit-design-001.md` con fuentes y evidencias verificables (SHAs, rutas:línea, resultados de API, evidencia JSON de la simulación).

---

## Anexo A — Índice de evidencia

| Evidencia | Fuente |
|---|---|
| Estado PRs #1901/#1905 (SHAs, hilos, checks) | API REST + GraphQL GitHub, 2026-12-24 |
| Webhook main (101 líneas) / #1905 (299 líneas) | `src/app/api/billing/webhook/route.ts` (git show `f8140bac` / `42c3e84c`) |
| `verifyWebhookSignature` y SDK opcional | `src/lib/billing/stripe.ts:109-126` |
| RPC vigente | `supabase/migrations/20260820000001_security_fix_spoofable_caller_uid.sql:508-576` |
| Migración R-20 | PR #1901 head `dd93031…` — `supabase/migrations/20261222120000_cp_sec001_audit_global_tables_whitelist.sql` |
| Registro de clasificación (7 GLOBAL + 42 STORE_SCOPED) | PR #1901 — `docs/quality/business-rules/audit-table-classification.json` |
| Esquema real (audit_logs, tenants, stores, profiles, user_audit_log) | Introspección read-only CostproE2E (ref `lguovmvrozxgssupkwpf`) vía Management API, 2026-12-24 |
| pg_cron + job horario; business/audit_events; idempotency_keys | idem |
| Simulación 16/16 | `docs/architecture/ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001/sim-inbox/evidence.json` + script reproducible |
| Verificación de ausencia de SDK stripe | `package.json` y `bun.lock` de `main @ f8140bac` (0 coincidencias) |

## Anexo B — Índice de defectos (F1-F13) citados

F1 SDK ausente · F2 dedup no atómico · F3 errores sin verificación (main) · F4 idempotencia acoplada a auditoría · F5 23514 bajo R-20 · F6 `record_id` uuid vs 'unknown' · F7 colapso de estados de suscripción · F8 resurrección por `invoice.paid` · F9 customer_id fuera de transacción · F10 duplicación de `user_audit_log` por llamada al RPC · F11 CHECK `user_audit_log` con `performed_by NULL` (INFERIDO-ALTO) · F12 dedup fallido no bloquea (dirección segura) · F13 `audit_logged:false` sin persistencia de alerta.
