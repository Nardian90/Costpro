# Worklog — 2026-12-24 · ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001

**Misión:** diseñar (sin implementar) una solución de producción para la recepción, persistencia, procesamiento e idempotencia de eventos Stripe, y para el alcance de auditoría de las entidades de organización.
**Rama:** `docs/stripe-webhook-inbox-tenant-audit-20261224` desde `origin/main` — clon aislado `/home/z/my-project/work/Costpro-design`; el checkout principal R36 (`/home/z/my-project/Costpro`, `fix/arch-r36-branch-protection`) verificado sin tocar.
**Autorización:** solo investigación, análisis, diseño, simulación no destructiva y documentación. **0 código de aplicación, 0 migraciones, 0 DDL/DML en CostproBD/CostproE2E, 0 cambios de comportamiento, sin fusionar PRs, sin tocar #1901/#1905.**

## Preflight (verificado por API oficial y fetch autenticado)

- `origin/main` real = **`f8140bac496472ae2907eaf6b24b7e20a9473827`** (coincide con la base de la misión).
- **#1901** (R-20): `open`, head `fix/risk-20-20261222 @ dd93031741a7ab3741398e025e7821ea614bb002`, 13 archivos, hilos de revisión **7/7 RESOLVED** (GraphQL), Vercel `success`. Contenido confirmado: únicamente la solución SQL de R-20 + registro de clasificación + validador + tests + worklog.
- **#1905** (writers de auditoría): `open`, head `fix/audit-writers-error-handling-20261223 @ 42c3e84c873930b969ba31badc3be119afa72fd8`, 4 archivos, hilos **2/2 RESOLVED**, Vercel `success`. Contenido confirmado: solo arreglo de capa de aplicación (webhook + health-alerts) + tests.

## Código y esquema leídos (evidencia ruta:línea en el informe)

- Webhook en `main` (101 líneas) y en #1905 (299 líneas con guard de estado); `src/lib/billing/stripe.ts`; RPC `managed_update_tenant_plan` (`20260806000006` + fix H-7 `20260820000001` + endurecimientos ACL W9-F06/REM-INV-6r).
- Introspección **read-only** de CostproE2E (ref `lguovmvrozxgssupkwpf`, Management API HTTPS; guard anti-ref y anti-DDL/DML en el script): `audit_logs` (12 columnas, PK simple, CHECK laxo de 7 globales, sin `tenant_id`, `record_id` uuid, RLS 5 policies), `tenants` (UNIQUE parcial en `stripe_customer_id`), `stores` (`tenant_id` NULLABLE — 53/127 sin tenant en E2E), `profiles` (`tenant_id` NULLABLE — 74/87), `user_audit_log` (PK simple + CHECK `performed_by NOT NULL OR action LIKE 'SYSTEM_%'`).
- Infraestructura: **pg_cron 1.6.4** con job horario `release_expired_reservations` activo; Vercel Cron (`purge-snapshots`) + helper canónico `verifyCronAuthorization` (SEC-TS-05); precursoras `business_events` (23.570 filas, append-only), `audit_events` (hash-chain con `tenant_id`, 0 filas), `idempotency_keys` (0 filas, default-deny).

## Hallazgos nuevos de esta misión (medidos, detalle en el informe §3.2)

1. **F1 — SDK `stripe` ausente** de `package.json` y `bun.lock` ⇒ `verifyWebhookSignature` devuelve `null` ⇒ 400 universal [INFERIDO-ALTO en runtime].
2. **F5/F4 —** con #1901 aplicado, el INSERT de auditoría del webhook (`table_name='tenants'` sin `store_id`) falla 23514 determinista ⇒ **la deduplicación por `audit_logs` muere**; #1905 no la restaura.
3. **F6 —** `record_id: metadata.tenant_id || 'unknown'` sobre columna `uuid` ⇒ 22P02 para `subscription.*`/`invoice.*` [INFERIDO-ALTO].
4. **F11 [INFERIDO-ALTO] —** el RPC llamado por el webhook (service_role, `p_caller_id=null`) inserta `TENANT_PLAN_UPDATED` con `performed_by=NULL` y action no-`SYSTEM_` ⇒ viola el CHECK de `user_audit_log` ⇒ rollback del efecto completo. Verificación en vivo pendiente de autorización (transacción reversible en E2E).
5. **F7/F8 —** colapso de estados (`trialing`→`cancelled`) y resurrección por `invoice.paid` fuera de orden.

## Simulación de concurrencia (mecanismo propuesto)

- Script reproducible `sim_inbox_concurrency.py` (SQLite **efímero local**; procesos del SO reales, WAL, BEGIN IMMEDIATE; **sin** tocar CostproBD ni CostproE2E) + prueba mínima de crash-safety.
- **11/11 escenarios PASS** (`evidence.json`): S1 primer evento · S2 redelivery secuencial · S3 dos entregas simultáneas del mismo `stripe_event_id` · S4 dos workers reclaman · S5 caída tras persistir inbox · S6 caída intra-transacción (rollback total) · S7 caída post-commit pre-200 · S8 fallo transitorio → reintento · S11 evento antiguo tras nuevo (`SKIPPED_STALE`) · S16 re-proceso de `PROCESSED` · S18 lease vencido.
- Límites declarados: SQLite serializa escritores (PG usa MVCC/locks de fila — misma semántica de UPDATE condicional bajo READ COMMITTED); `FOR UPDATE SKIP LOCKED` y validación PostgreSQL real quedan para la fase de implementación.

## Entregables

- `docs/architecture/ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001.md` — informe completo (diagnóstico A–F, inbox, máquina de estados, idempotencia §5, orden §6, alternativas A/B/C §7, taxonomía de 4 ámbitos §8, seguridad/observabilidad §9, matriz de pruebas §10, evaluación de #1905 §11, arquitectura recomendada + DDL de documento + fases §12, decisiones del propietario D1–D11, respuesta a la pregunta rectora §13).
- `docs/architecture/ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001/sim-inbox/` — script + evidencia JSON.
- PR de documentación (única vía de entrega; sin implementación).

## Reglas de negocio afectadas (CP-BRA-001)

Ninguna regla empresarial alterada: diff exclusivamente documental y de evidencia de simulación (sin `src/`, sin migraciones, sin contratos API, sin RLS). El informe recomienda (sin implementar) decisiones que sí tocarían reglas de facturación (D7 mapeo de estados) — quedan como decisiones del propietario.

## No realizado (explícito)

Aplicar el diseño, crear el inbox, clasificar `tenants`/`system_metrics`, verificar F11 en vivo, censo de producción, fusionar #1901/#1905 — todo pendiente de autorización del propietario (D1–D11 del informe).
