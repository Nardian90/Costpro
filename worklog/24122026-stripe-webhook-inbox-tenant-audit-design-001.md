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

## Adenda de cierre — 2026-12-24 (misión ADNEGOCIO-OPEN-PR-BLOCKERS-RESOLUTION-001)

Resolución de los 3 P2 de Codex + integración de `main` `35d433c46` (merge normal `10e4ceee3`, sin conflictos). Este PR sigue siendo EXCLUSIVAMENTE documental: sin DDL/DML, sin `src/`, sin implementación del inbox.

### P2-A — Recuperación durable de eventos

- Nueva columna de diseño `normalized_effects jsonb NOT NULL DEFAULT '{}'` (§4.1 + DDL §12-D): inputs de efecto derivados del payload VERIFICADO en recepción, commit junto al INSERT — la fila queda autocontenida y el recovery re-ejecuta efectos SIN segunda entrega de Stripe y sin payload crudo.
- Nueva sección §7.3: relación explícita payload→normalized→efectos (tabla de 3 capas con vida útil), recuperación tras caída (lease vencido/RECEIVED/RETRYABLE_FAILED desde `normalized_effects`), datos sensibles (solo IDs/estados ya persistidos; cero PII adicional; payload crudo solo forense con purga), ruta secundaria de reconciliación `GET /v1/events/{id}` (30 días, best-effort, nunca el mecanismo garantizado), evento no recuperable → `DEAD_LETTER` visible + alerta (nunca pérdida silenciosa), y coherencia HTTP: 200 jamás confirma un evento no almacenado (INSERT falla → 5xx → Stripe reintenta).
- El simulador persiste `normalized_effects` en cada recepción (fidelidad con el DDL).

### P2-B — Unificación SKIPPED_STALE

- Decisión aplicada en TODAS las capas: `status='PROCESSED'` + `outcome='SKIPPED_STALE'`.
- §0 resumen y §4.2 diagrama corregidos (SKIPPED_STALE deja de aparecer como estado; la transición PROCESSED lista los 4 outcomes).
- Simulador: CHECK de status SIN SKIPPED_STALE + columna `outcome` con su CHECK (como el DDL §12-D); `apply_effects_and_mark` marca `status='PROCESSED'` + `outcome` (APPLIED | SKIPPED_STALE); snapshot expone outcome; **S11 asienta y verifica `status='PROCESSED'` + `outcome='SKIPPED_STALE'`** (antes solo escribía un estado inexistente en el DDL).
- `evidence.json` regenerado por el simulador corregido: 11/11 OK (dos corridas, incluida una desde un directorio externo).

### P2-C — Reproducibilidad

- Cero rutas absolutas: BD SQLite en `tempfile.mkdtemp` por corrida; evidencia junto al script (repo-relativa); overrides documentados `SIM_INBOX_DB`/`SIM_INBOX_EVIDENCE`; `crash_sqlite_test.py` también a directorio temporal.
- §10.3 actualizado con el comando verificable de una línea (`python3 docs/architecture/…/sim-inbox/sim_inbox_concurrency.py` ⇒ exit 0 ⇔ 11/11) y la declaración expresa de que SQLite demuestra la LÓGICA pero NO certifica el comportamiento transaccional de PostgreSQL (pendiente de implementación autorizada en CostproE2E).
- Verificado: ejecución desde un cwd externo (no-raíz) exitosa, BD en temporal, evidencia repo-relativa.

### Validación de cierre

| Prueba | Resultado |
|---|---|
| Simulador 11 escenarios (HEAD de cierre) | **11/11 PASS** (evidence.json regenerado) |
| Repetición crash-safety | **11/11 PASS** (segunda corrida idéntica) |
| `crash_sqlite_test.py` | rollback sin COMMIT (0 filas) + durabilidad con COMMIT ✓ |
| Ejecución desde checkout/cwd externo | exit 0, sin rutas absolutas |
| S11 estado+outcome | `status='PROCESSED'`, `outcome='SKIPPED_STALE'`, `plan_version=5`, 1 efecto |
| DDL §12-D ↔ simulador | status/outcome/normalized_effects alineados |

**Ronda 3 de Codex (2026-12-24) — P2 «Make the simulator's worker targets spawn-safe» resuelto:**

- Todos los targets de `Process` pasan a NIVEL DE MÓDULO (picklables): `_deliver_s3`, `_s4_worker`, `_spawn_work`; en `crash_sqlite_test.py`, `child_crash`/`child_commit` a nivel de módulo + driver con guarda `if __name__ == "__main__"` (sin ella, bajo spawn el hijo re-ejecutaría el driver) y sin efectos laterales de módulo (el borrado de la BD va dentro de la guarda).
- La ruta de la BD se propaga por VARIABLE DE ENTORNO (`SIM_INBOX_DB`/`SIM_INBOX_CRASH_DB`): bajo spawn cada hijo re-importa el módulo y TODOS leen la MISMA BD (un mkdtemp por módulo daría una BD distinta por hijo).
- Verificado en los DOS contextos: fork (default) y **spawn forzado** (`set_start_method('spawn')`, el default POSIX de Python 3.14): simulador **11/11** y crash test rollback/durabilidad OK en ambos, **0 errores de pickle**.

**Ronda 4 de Codex — P2 «Drive recovery from persisted normalized effects» resuelto:**

- `claim_sqlite` devuelve ahora los `normalized_effects` PERSISTIDOS de la fila; `process_one` conduce los efectos por esos inputs (plan/subscription_status/version), NO por constantes del worker — la simulación demuestra lo que §7.3 garantiza: la recuperación tras caída re-ejecuta exactamente el efecto pretendido sin segunda entrega.
- **S5 reforzado**: la recepción persiste un plan DISTINTIVO (`enterprise`); tras la caída del worker y la recuperación, se verifica que el tenant queda en `enterprise` (si el worker usara constantes, quedaría en `pro` y el test fallaría).
- Re-validación: simulador **11/11** en fork y en **spawn forzado** (0 errores de pickle); evidence.json regenerado por el código actual.

---

## 2026-12-26 — Ronda 10 (ADNEGOCIO-4BR-002): los 8 P2 de #1908 resueltos localmente

**Contexto:** cuota de Codex agotada en el ciclo (§7 de la misión ADNEGOCIO-4BR-002): los
hallazgos se cierran con pruebas locales adversariales; cada hilo recibe respuesta
documentada con SHA, y el trabajo queda PENDIENTE de re-revisión Codex (no se certifica por
recibo). HEAD de partida `d41e92c362b88a7de7116cd255af3d1ab720e3b5`.

### P2-1 «Pass the retry override to forkserver workers»

- `process_one`/`apply_from_event`/`apply_effects_and_mark` aceptan `retry_seconds` y
  `canonical_spec` COMO ARGUMENTOS; `_s20_worker` los recibe por `Process(args=…)`. Las
  variables de entorno (`SIM_INBOX_PENDING_RETRY`/`SIM_INBOX_CANONICAL`) quedan como SOLO
  defaults de CLI: bajo forkserver (default de Python 3.14 POSIX) el servidor arranca con el
  contexto ORIGINAL y los cambios de entorno del padre POSTERIORES a su arranque NO llegan
  a los hijos (el hallazgo lo reproducía: S20g salía 1 porque el hijo conservaba el deadline
  de 5 s).
- **S20l nuevo (adversarial):** arranca un forkserver explícito (`mp.get_context`),
  demuestra con un hijo-sonda que el override de entorno NO llega (`env_del_hijo=null`) y
  AUN ASÍ el worker aplica el deadline correcto porque viaja como ARGUMENTO: PENDING
  reclamable de inmediato → `APPLIED_CANONICAL` enterprise v7. Además
  `SIM_INBOX_START_METHOD=fork|spawn|forkserver` permite correr TODA la batería bajo el
  start method indicado (forkserver = default 3.14).

### P2-2 «Add canonical reconciliation inputs to the RPC contract»

- `canonical_lookup` devuelve un HANDOFF VERSIONADO CON PROCEDENCIA: `{tenant, plan,
  subscription_status, version, fetched_at, event_id, observed_local{plan,status,version}}`.
  §5.4 3c-i/3c-ii y §12-C actualizados: el RPC declara `p_claim_token` + `p_canonical jsonb`
  con el struct completo; SIN procedencia verificable el resultado NO se acepta (→ PENDING).
  No existe resultado canónico sin procedencia.

### P2-3 «Enforce the advertised retry cap»

- `claim_sqlite` APLICA el tope: el candidato con `attempts >= MAX_ATTEMPTS` transita a
  `DEAD_LETTER` (error/motivo PERSISTIDOS, `error_class='PERMANENT'`, lease/next_attempt/
  claim limpiados) y sale del conjunto reclamable; el recovery continúa con el siguiente
  candidato. **S21 nuevo:** 5 fallos transitorios → DEAD_LETTER terminal verificado
  (claims posteriores `NO_EVENT`; cero efectos/auditoría).

### P2-4 «Reject equal-version canonical snapshots after a concurrent update»

- Validación CONJUNTA bajo el lock en el bloque AMBIGUOUS: (1) procedencia; (2) REVISIÓN
  LOCAL PREVIA (`observed_local`) vs estado actual — si el local cambió desde la pre-lectura
  (concurrencia) → CONFLICTO → PENDING (nueva reconciliación; no se acepta el resultado
  antiguo); (3) versión canónica vs actual; (4) igualdad de contenido (igual versión + igual
  contenido → NOOP; igual versión + distinto contenido CON premisa vigente → corrección de
  divergencia local→proveedor, S20c converge en ambos órdenes). **S20k nuevo (adversarial):**
  W1 commitea enterprise/7; el snapshot de W2 (free/7, igual versión, premisa OBSOLETA) se
  RECHAZA — el código anterior lo aceptaba y sobrescribía el estado recién confirmado.

### P2-5 «Preserve organization deletion when adding inbox rows»

- §12-D: nueva política «Ciclo de vida del tenant y filas retenidas del inbox» con las 5
  alternativas evaluadas (NO ACTION descartada por bloquear el DELETE real de
  `organizations/[id]/route.ts:246-283`; CASCADE descartada por destruir evidencia;
  tombstone/archivado pospuestos) y la **adoptada**: `tenant_ref text NOT NULL` histórico +
  `tenant_id uuid REFERENCES … ON DELETE SET NULL` — auditoría intacta, eliminación normal.
  §4.1/§9.2 alineados. SOLO documento: **sin DDL ejecutado**.

### P2-6 «Fence the claim across the external lookup»

- `claim_sqlite` emite `claim_token` (`worker:attempt:nonce`); `apply_effects_and_mark`
  re-valida bajo el lock ANTES de cualquier efecto: owner + token + lease VIGENTE + estado
  `'PROCESSING'`; si no → `LOST_CLAIM` (sin efectos, sin auditoría, sin tocar la fila).
  §5.4 PASO 2bis + §6.4.8. **S22 nuevo (adversarial):** el lease VENCE durante la consulta
  canónica; recovery reclama y aplica; la respuesta TARDÍA del worker original se RECHAZA
  (LOST_CLAIM) — antes ambos podían alcanzar los efectos.

### P2-7 «Include reconciliation-pending rows in recovery claims»

- `PENDING_RECONCILIATION` incluido EXPLÍCITAMENTE en el contrato de recuperación (§12-C):
  reclamable SOLO con `next_attempt_at IS NOT NULL AND next_attempt_at <= now()` — NULL
  NUNCA es permiso de reintento inmediato. Columna `next_attempt_at` persistida (deadline
  para PENDING y RETRYABLE_FAILED; `lease_expires_at` queda SOLO para el lease de
  PROCESSING). §5.4 PASO 1, §4.1, §4.2, §4.3, DDL §12-D e índice
  `idx_bwe_status_next_attempt` actualizados; simulador y pruebas unificados con el
  documento.

### P2-8 «Include reconciliation errors in the simulator snapshot»

- `snapshot()` incluye `last_error`, `error_class`, `next_attempt_at`, `claim_token`,
  `lease_expires_at`, `received_at`; `_s20_pending_case` verifica el valor PERSISTIDO
  (`last_error` no vacío + `error_class='TRANSIENT'` + deadline vigente) — regresión: si el
  snapshot deja de incluir la columna, KeyError → FAIL.

### Validación (batería completa)

| Modo | Resultado |
|---|---|
| fork (default) | **31/31 PASS** (evidence.json regenerado) |
| spawn (`SIM_INBOX_START_METHOD=spawn`) | **31/31 PASS** |
| forkserver (`SIM_INBOX_START_METHOD=forkserver` — default de Python 3.14) | **31/31 PASS** |
| desde directorio externo | **31/31 PASS** |
| `python3 -O` | **31/31 PASS** |
| `crash_sqlite_test.py` | rollback sin COMMIT + durabilidad ✓ |
| `crash_sqlite_test.py --self-test` | ambos modos negativos fallan por el marcador correcto ✓ |

Pendiente: re-revisión Codex de los 8 hilos cuando se restablezca la cuota (HEAD exacto del
cierre, sin reutilizar recibos anteriores).
