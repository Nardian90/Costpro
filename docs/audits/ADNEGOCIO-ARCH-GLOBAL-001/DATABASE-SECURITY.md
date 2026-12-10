# DATABASE-SECURITY — Auditoría PostgreSQL/Supabase (2026-12-09)

> Producción `wthkddeleylijmonclxg` + aislada `lguovmvrozxgssupkwpf`, consultas read-only vía Supabase Management API. Evidencia JSON en `evidence/`. Sin DDL, sin cambios de permisos.

## 1. Superficie medida

| Métrica | Producción | Método |
|---|---|---|
| Funciones en `public` | 677 | pg_proc |
| SECURITY DEFINER | 413 (61%) | prosecdef |
| SD con search_path configurado | **413/413** — 225 sin pg_temp (estricto) + 188 con `pg_temp` incluido; **0 sin configurar** | proconfig desglosado (evidence/sd-searchpath-desglose.json) |
| SD sin auth-check interno (aceptadas por allowlist) | 117 | ci-gate-sql-checks (helpers can_*/has_*, canales privilegiados por diseño) |
| Tablas user | 187 — **RLS 187/187 (0 sin RLS)** | pg_class.relrowsecurity |
| Políticas RLS | 452 en 170 tablas | pg_policies |
| Triggers / Índices | 175 / 728 | pg_trigger / pg_indexes |
| Grants escritura a `anon` | 60 (INSERT/UPDATE/DELETE/TRUNCATE en 40+ tablas) | role_table_grants |
| Funciones deprecated vivas | 3 (withdraw_production_item_deprecated_6arg/9arg, receive_production_output_deprecated_4arg) | pg_proc |
| ERRCODE PTxxx ejecutables | **0** (post PTXXX-001) | pg_get_functiondef |

## 2. Políticas permisivas (USING/CHECK true) — análisis completo

45 políticas con expresión `true`. **Verificación clave (evita el falso positivo):** las políticas en PostgreSQL aplican por ROL (pg_policy.polroles) y se combinan OR (permissive) / AND (restrictive). El mapa real:

| Rol objetivo | # | Evaluación |
|---|---|---|
| `service_role` | 17 (`*_service_role_all`) | Redundantes (service_role bypassa RLS) — inofensivas pero ruido de contrato |
| `authenticated` | 16 | Legítimas por diseño: catálogos globales (fin_*, roles, service_types, learning_cards, rss, backup_table_registry, exchange_rates read, pick3_history) + **2 excepciones → hallazgos** |
| `costpro_transaction_adjuster` | 8 (`cta_family_*`) | **H-07 (latente)**: SELECT de transactions/payment_transactions/profiles/audit_logs/tax_configurations + UPDATE de transactions/payment_transactions SIN filtro de tienda. Solo `postgres` es miembro hoy; el rol además tiene grants de tabla directos. Si se asignara a un humano: bypass del gateway ajustador cross-store |
| `costpro_snapshot_restorer` | 1 | Canal de recuperación (solo postgres miembro) |
| `PUBLIC` | 3 (todas en `audit_events`) | **H-03**: "Deny modifications to audit_events" es PERMISSIVE con `USING true` → PERMITE todo lo que dice denegar (para denegar se requiere política RESTRICTIVE o revocar grants). Grants CRUD a anon+authenticated presentes. Tabla vacía (0 filas, 0 triggers) — superficie muerta mal cerrada |

### Los 2 hallazgos de `authenticated`

1. **H-02 (P1, confirmado empíricamente): `idempotency_registry`** — política `FOR ALL TO authenticated USING true CHECK true` (migración 20260810000012, cuyo comentario declara una intención —"authenticated can only read their own"— que la política no implementa). Grants: SELECT solamente (escritura bloqueada). **Verificado con SET LOCAL ROLE: authenticated ve 1637/1637 filas** (control transactions: 0). Expone idempotency_key, operation, record_id, param_hash, **result** cross-store.
2. **H-25 (P4): `store_exchange_rates.store_rates_update`** — `USING true` + `WITH CHECK (is_admin() OR has_store_role_as(...))`. Diseño INTENCIONAL (migración 20261004130002: "filas targeteables, pero toda modificación exige canManageStore"). Riesgo residual: existence-oracle (inferir existencia de filas ajenas por error). Correcto en producción (WITH CHECK verificado).

## 3. Grants a `anon` (60) — verificación empírica

Sonda con anon key real (GET limit=1 + Prefer count=exact): **16/16 tablas probadas → HTTP 200 con 0 filas** (payment_transactions tiene 1.239 reales; transactions 1.066). RLS filtra todo para anon. **Conclusión: los grants residuales no exponen datos HOY**; son superficie innecesaria (defensa en profundidad pendiente) en: cash_closures, cash_movements, cash_register_sessions, cash_sessions, commission_* ×3, catalog_*, categories, bank_statements*, backup_table_registry, bulk_*, ai_api_keys, abc_classifications, audit_events, audit_logs(INSERT), business_events, telegram/whatsapp_*, exchange_rates…

## 4. Drift producción ↔ aislada ↔ stream

### 4.1 Producción ↔ E2E (comparación pg_get_functiondef hash)

- **19 funciones con cuerpo distinto** + 3 solo-E2E + 1 solo-prod (create_sale_v2/36, esperada y declarada).
- **Causa A (10+3, patrón conocido §11g):** migraciones del stream aplicadas al replay E2E pero no a producción: `20261128153100` fin f2 (6 funciones fin_get_*), `20261128153400` fin f5 (2), `20261201130000` CxC (2 + register_sale_receivable_payment), `20261208120000` receipts (normalize_invoice_key), `20261201120000` vales (update_vale_salida_pending). NOTA: 20261128153100/153400 figuran en la fila 85 del ledger como lote "20261128153000..153600", pero el cuerpo vivo de producción NO corresponde — la fila registra la intención del lote, los cuerpos dicen que no quedaron aplicadas efectivamente (verificación por función: drift-causa-raiz.json). Requiere reconciliación por misión dedicada.
- **Causa B (9, hallazgo H-04/P1):** E2E tiene la versión ANTERIOR de guards de autorización: familia payroll ×7 + set_worker_salary_rate (20261114180000: producción `can_manage_payroll_as` vs E2E `has_store_access_as`), activate_master_product (20261116140000), is_party_store_connected (20261105130000). El registro de replay las marca "aplicadas" con sha == repo, pero los cuerpos vivos no corresponden. Diff de muestra (create_payroll): solo la línea del guard difiere. **Impacto: E2E certifica permisos de nómina con un contrato más laxo que producción.**

### 4.2 Producción ↔ stream (gate Capa C — declarado)

`cancel_transfer/2` vs /3 (20260802000002) · `create_received_service_v2/15` vs /16 (20261127130000) · `reset_store_data/2` vs /3 (20261021120000). Además firma create_sale_v2 /36 vs /37 (CxC §11g — declarada). Warnings no bloqueantes; H-14.

### 4.3 Migraciones §11g pendientes (H-13)

5 del stream no aplicadas a producción (ver METRICS.json). El patrón de gobierno existe (ledger + allowlist + retiro post-aplicación); la acumulación de 5 simultáneas con 10 funciones contables de cuerpo + 3 solo-E2E en drift es el riesgo.

## 5. Integridad transaccional (verificación de diseño)

- **Locks:** pg_advisory_xact_lock en ajustadores (adjust_total_amount, regularize_sale_payment — verificado en cuerpos vivos).
- **Idempotencia:** idempotency_registry con UNIQUE(idempotency_key, operation) + check_idempotency SD; idempotencyKey generado una vez por confirmación en sync (replay certificado).
- **Auditoría:** audit_logs insert desde RPCs (app_actor_uid como actor); triggers de auditoría (175); problema puntual: bot-service escribe audit_logs desde cliente (H-05).
- **Append-only:** fin_movements con enforce_ledger_append_only (SD, allowlist).
- **Invariantes contables:** triggers validate_payment_transactions_invariants + protect_transactions_total_amount (post-PTXXX-001 sanados, con D1 documentado: rama PT001 muerta por columna generada).

## 6. Resumen de hallazgos de BD (ver DIAGNOSTICO.md para clasificación completa)

| ID | Severidad | Hallazgo | Confirmación |
|---|---|---|---|
| H-02 | P1 | idempotency_registry legible cross-store por authenticated | Empírica (1637/1637 filas) |
| H-04 | P1 | E2E infiel en 9 funciones de autorización (payroll family) | pg_proc + diff + registro replay |
| H-03 | P2 | audit_events: grants CRUD anon + política PERMISSIVE "Deny" USING true | pg_policy + grants + sonda |
| H-07 | P2 | Rol ajustador con UPDATE cross-store latente | pg_auth_members + grants |
| H-13 | P2 | 5 migraciones §11g pendientes (10 funciones contables de cuerpo + 3 solo-E2E en drift) | ledger + drift-causa |
| H-14 | P2 | 3 funciones con drift LIVE-vs-stream (Capa C) | gate warnings |
| H-15 | P2 | deprecated vivas ×3 + pick3 en BD del ERP | pg_proc |
| H-25 | P4 | existence-oracle store_exchange_rates | análisis semántico |
| — | OK | anon filtrado a 0 filas (16/16 tablas) | sonda empírica |
| — | OK | store_rates_update protegido por WITH CHECK | verificación producción |
| — | OK | RLS 100% tablas; SD search_path 100% | métricas |
