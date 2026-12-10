# DIAGNOSTICO.md — ADNEGOCIO-ARCH-SEC-F3-001

**Misión:** Endurecimiento de la superficie `public.audit_events` — cierre del hallazgo H-03.
**Base de partida:** `main` = `7c6f3b767c82d79385a4037f635e736dbd320dba` (PR #1812), re-verificada al iniciar (2026-12-10).
**Rama:** `fix/arch-sec-f3-audit-events-20261210` · **Separación:** el frente F1+F2 (`fix/arch-sec-f1-f2-20261210`, BOLA en `estructura-costo`/`received-services`, H-05/SEC-005) NO se tocó: dominios de migración/expediente/worklog/pruebas independientes, prefijo de migración único (`20261210130000`). **Corrección (continuidad 2026-12-10):** la afirmación original «cero archivos compartidos» era incorrecta — la intersección exacta de ambos diffs es de DOS archivos de infraestructura compartidos (`audit-evidence/INFRA-011/e2e-migrations-manifest.json` y `scripts/lib/writers.manifest.json`), con estrategia de reconciliación documentada en el worklog (§Estrategia de reconciliación) y en MIGRATION-AND-APPLICATION.md §1.
**Severidad de partida (respetada):** P2 — conforme a `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DIAGNOSTICO.md`.

---

## 1. Hallazgo documentado (H-03)

> Tabla `public.audit_events`: grants CRUD a `anon`+`authenticated` + política PERMISSIVE
> "Deny modifications to audit_events" con `USING true` (contradictoria: PERMITE lo que dice
> denegar; para denegar se requiere RESTRICTIVE) — tabla vacía (0 filas, 0 triggers), superficie
> muerta peligrosa si se usa. Tres políticas dirigidas a `PUBLIC` según DATABASE-SECURITY.md.

Referencias leídas: `DIAGNOSTICO.md` (H-03, fila 77), `DATABASE-SECURITY.md` (§2, tabla de políticas `PUBLIC`; §3 grants anon), `ROADMAP.md` (§ARCH-SEC-F3), expediente completo `CP-SEC-EXCHANGE-RATES-BACKUP-HARDENING-001` (patrón de referencia), `worklog/09122026-arch-global-001.md`.

## 2. Fase A — Investigación forense READ-ONLY en CostproBD (2026-12-10)

Metodología: catálogo PostgreSQL vía Management API (canal CP-INFRA-019, `ALLOW_PROD=read-only`,
guard `assert-not-production.mjs` modo lectura), `pg_stat_statements`, `pg_stat_user_tables`,
`information_schema`, `pg_policy`, `pg_trigger`, `pg_depend`, y sonda REST HTTP read-only.
Cero escrituras. Script reproducible: `evidence/archsec-f3-forensic-prod.mjs`; evidencia cruda:
`evidence/forensic-prod-PRE.json`.

### 2.1 Estado real medido

| Dimensión | Estado medido (PRE) |
|---|---|
| Existencia/propietario | `public.audit_events`, propietario `postgres` |
| Columnas | 12 (id, tx_id, actor_id, role, tenant_id, store_id, action, payload_hash, previous_event_hash, utc_timestamp, event_hash, **seq_id** — columna añadida fuera de banda; usada por `log_audit_event` vivo) |
| Filas | **0** (n_live_tup=0) |
| RLS | `relrowsecurity=true` · `relforcerowsecurity=false` |
| Políticas | **3** (ver §2.2) |
| Grants | `anon`: SELECT/INSERT/UPDATE/DELETE (4) · `authenticated`: idem (4) · `postgres`: ALL(7)+grantable · `service_role`: 7 privilegios · `PUBLIC`: sin filas directas en `role_table_grants` |
| Triggers | **0** |
| Secuencias | `audit_events_seq_id_seq` (propiedad de columna `seq_id`) + índices `idx_audit_events_tenant_id`, `idx_audit_events_seq_id` |
| Comment de tabla | ausente |

### 2.2 Las tres políticas (verificación pg_policy)

| Política | Comando | Roles | Permissive | USING | WITH CHECK | Semántica real |
|---|---|---|---|---|---|---|
| `Deny modifications to audit_events` | ALL (`*`) | PUBLIC | **true** | **`true`** | `false` | **PERMITE SELECT/DELETE de TODAS las filas** (USING true matchea todo; WITH CHECK false solo bloquea INSERT/UPDATE). El nombre es contradictorio con la semántica. Origen: `20260324_total_remediation.sql` l.140. |
| `Deny direct writes to audit_events` | INSERT (`a`) | PUBLIC | true | — | `false` | Bloquea INSERT (eficaz a su alcance), pero ni protege SELECT/DELETE ni se ajusta a su nombre. Origen: `supabase/remediation_v3.sql` l.367 (aplicada fuera de banda). |
| `audit_events_tenant_select` | SELECT (`r`) | authenticated | true | CASE `app.use_tenant_rls` → `tenant_id = current_user_tenant_id()` ELSE `false` | — | SELECT tenant-scoped bajo flag; tras revocar grants queda sin propósito. Origen: `20260807000005_v2_21_0_rls_tenant_policies.sql` l.312. |

**Confirmación de la contradicción central:** una política PERMISSIVE `FOR ALL USING (true)` no deniega nada: habilita el acceso a todas las filas para cualquier rol que tenga grant. Combinada con los grants CRUD a `anon`/`authenticated`, la superficie efectiva PRE era: **SELECT y DELETE accesibles a anon y authenticated; INSERT/UPDATE bloqueados solo por WITH CHECK**.

### 2.3 Sonda HTTP read-only (PRE)

- `anon` REST `GET /rest/v1/audit_events?select=id&limit=1` → **HTTP 200, body `[]`, content-range `*/*`** — la superficie está ABIERTA a nivel de privilegio+RLS; hoy expone 0 filas únicamente porque la tabla nunca se ha escrito.
- `service_role` REST GET → HTTP 200 `[]` (canal privilegiado operativo).

### 2.4 Uso histórico (pg_stat_statements + pg_stat_user_tables)

- `pg_stat_user_tables`: `n_tup_ins=0, n_tup_upd=0, n_tup_del=0` — **nunca se ha insertado una fila** en la ventana de estadísticas (la tabla nació en 2026-03 y está vacía).
- `pg_stat_statements` (ejecutores observados): `postgres` — `COPY public.audit_events (...) TO stdout` (respaldo semanal pg_dump, 5 llamadas), `SELECT count(*) WHERE actor_id` (7), `SELECT last_value FROM audit_events_seq_id_seq` (5), sondeos de auditoría previa (1) — **cero actividad de `anon`/`authenticated`/app**: las 2 únicas llamadas anónimas/svc registradas son las sondas de esta misión.
- Distingue ausencia observada vs ausencia absoluta: pg_stat_statements cubre una ventana (reset/reinicio la vacía); el complemento demostrativo es el censo de consumidores (§2.5) + 0 filas + 0 escrituras en el tiempo de vida de la tabla: no hay consumidor que preservar.

### 2.5 Consumidores/escritores (BD + código)

| Referencia | Naturaleza | Impacto del endurecimiento |
|---|---|---|
| `src/` — `0` referencias directas a la tabla (`grep` de 2.198 archivos `.ts/.tsx`) | No hay acceso de aplicación | Ninguno |
| `log_audit_event(text,jsonb,uuid)` (SECURITY DEFINER, owner postgres) | ACL EXECUTE solo `postgres`+`service_role`; sin llamadores en `src/` (`rpc` audit: 0); uso en BD: 0 en pgss | Ninguno (RLS no aplica al SD-owner; `service_role` bypassrls) |
| `verify_audit_chain()` (SECURITY DEFINER) | Idem; sin llamadores en código ni BD | Ninguno |
| Vista `v_rls_tenant_backfill_audit` | Diagnóstico del backfill 2026-08 (cuenta NULLs de tenant_id); la tabla no se elimina | Ninguno (sigue operativa) |
| `src/__tests__/integration/iteration-rls.test.ts` (PT-RLS.5.2) | Assert estático de que la migración 20260807000003 define `idx_audit_events_tenant_id` | Ninguno (el índice no se toca; test re-ejecutado PASS) |
| `scripts/m075-receipt-1cup-e2e.mjs` | Contador net-zero E2E (SELECT vía canal admin de la BD aislada) | Ninguno (canal privilegiado intacto) |
| Respaldo semanal (pg_dump COPY como postgres) | Lectura de propietario | Conservado (postgres bypassrls + grants intactos) |

### 2.6 Atributos de roles (diseño de la remediación)

`service_role`: `rolbypassrls=true` · `postgres`: `rolbypassrls=true` · `anon`/`authenticated`: `rolbypassrls=false`.
→ Con RLS habilitada y **cero** políticas, los roles privilegiados conservan acceso total; anon/authenticated pierden todo acceso de tabla una vez revocados los grants.

### 2.7 Conclusión de la Fase A

**H-03 CONFIRMADO empíricamente y reproducido** (3 políticas, 4+4 grants CRUD, USING true, superficie HTTP 200 a anon). La tabla está inactiva (0 filas, 0 triggers, 0 escritores, 0 consumidores de aplicación). **No se descubrió ningún consumidor legítimo no documentado** → procede la implementación sin excepciones.

## 3. Hallazgos no reproducidos / matices

- **"Tres políticas dirigidas a PUBLIC"** (DATABASE-SECURITY.md §2): la medición viva muestra **2** políticas con roles `PUBLIC` (`Deny modifications`, `Deny direct writes`) y 1 dirigida a `authenticated` (`audit_events_tenant_select`). La tabla de BD refería al recuento global de políticas de tabla `PUBLIC` en el schema con la columna `tenant_select` computada por defecto — no cambia la sustancia del hallazgo; queda documentado el detalle exacto.
- **"0 triggers"**: confirmado (tabla sin triggers; las funciones SD no tienen triggers asociados).

## 4. Cambios implementados (resumen; detalle en SECURITY-DESIGN.md y MIGRATION-AND-APPLICATION.md)

- Migración única aditiva `supabase/migrations/20261210130000_arch_sec_f3_audit_events_harden.sql`: REVOKE ALL a `anon`/`authenticated`/`PUBLIC`; DROP de las 3 políticas; RLS formalizada; COMMENT documental; verificación fail-closed interna; guard de tabla ausente.
- Rollback documentado con advertencia de reintroducción de exposición.
- Prueba de contrato (17 tests) + batería E2E efectiva (19 checks sobre CostproE2E) + suite smoke 91/91 PASS post-endurecimiento.
- Aplicación productiva §11g + ledger + evidencia (MIGRATION-AND-APPLICATION.md).

## 5. Estado E2E / productivo / ledger / riesgos residuales

| Aspecto | Estado |
|---|---|
| E2E (CostproE2E) | Endurecida y verificada: batería 19/19 PASS; smoke 91/91 PASS; net-zero PASS; replay manifest regenerado (257 migraciones, MATCH) |
| Producción (CostproBD) | Aplicada vía §11g el 2026-12-10 con PRE/POST verificables (MIGRATION-AND-APPLICATION.md) |
| Ledger | Fila `20261210130000` registrada (management_api, owner_authorized:arch-sec-f3) |
| Riesgos residuales | (a) La tabla queda como superficie muerta deliberadamente privada — si el propietario decide activarla, exigirá grants explícitos + policies conscientes; (b) `force_rls` permanece `false` por diseño (canal legítimo de respaldo/sesgo como `postgres`/`service_role`, ambos bypassrls — igual posture que el patrón certificado CP-SEC-EXCHANGE-RATES); (c) `pg_stat_statements` ventana limitada — compensado con censo de consumidores estático + dinámico; (d) H-02 (idempotency_registry) y H-01 quedan fuera de esta misión (frentes separados). |
