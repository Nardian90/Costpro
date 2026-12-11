# TEST-EVIDENCE.md — ADNEGOCIO-ARCH-SEC-F3-001
## Evidencia de pruebas efectivas (no análisis estático de SQL)

---

## 1. Metodología

Todas las pruebas de seguridad se ejecutan **con roles reales** contra las bases de datos reales:
SQL por Management API con `BEGIN; SET LOCAL ROLE <rol>; …; ROLLBACK;` (semántica de privilegio
real de PostgreSQL) y sondas HTTP REST con las claves anon/service_role. La prueba estática de
contrato complementa (no sustituye) la prueba efectiva. Ambientes: CostproE2E
(`lguovmvrozxgssupkwpf`, aislada, centinela CP-INFRA-01) para batería completa, CostproBD para
verificación PRE/POST productiva (canal §11g read-only).

## 2. Batería H-03 sobre CostproE2E — 19/19 PASS (2026-12-10)

Script: `scripts/e2e/archsec-f3-battery-e2e.mjs` · Evidencia: `evidence/battery-e2e.json` +
`evidence/battery-e2e.log`. La migración REAL se aplicó sobre la BD aislada cuyo PRE replicaba
el estado vulnerable (PRE validado fail-closed antes de aplicar: 3 políticas, 4+4 grants).

| Grupo | Comprobación | Resultado |
|---|---|---|
| **T1** anon denegado | SQL `SET LOCAL ROLE anon; SELECT` → **42501 permission denied for table audit_events** | PASS |
| | REST `GET /rest/v1/audit_events` con clave anon → **HTTP 401 `{"code":"42501"}`** (antes: 200 `[]`) | PASS |
| **T2** authenticated denegado | SQL `SET LOCAL ROLE authenticated; SELECT` → **42501 permission denied** | PASS |
| | Ídem con filtro en la consulta → **42501** | PASS |
| **T3** políticas eliminadas | `pg_policy` sobre la tabla → **0** | PASS |
| | Los 3 nombres históricos ausentes | PASS |
| **T4** RLS habilitada | `relrowsecurity=true` | PASS |
| | `relforcerowsecurity` sin cambios (canales bypass intactos) | PASS |
| **T5** filas conservadas | conteo PRE→POST idéntico (0→0) | PASS |
| | grants anon/authenticated/PUBLIC = 0 | PASS |
| **T6** privilegiados intactos | postgres (propietario) conserva grants (7) | PASS |
| | service_role conserva sus 7 privilegios | PASS |
| | REST service_role → **HTTP 200** (canal operativo) | PASS |
| | `EXECUTE` de `log_audit_event` para service_role intacto | PASS |
| | `EXECUTE` de `verify_audit_chain` para service_role intacto | PASS |
| | secuencia `audit_events_seq_id_seq` conservada | PASS |
| **T7** consumidores de app | **0** referencias `.from('audit_events')`/rpc audit en 2.198 archivos `.ts/.tsx` de `src/` | PASS |
| **T8** condición tabla ausente | rename → migración (no-op sin error) → rename de vuelta → estado endurecido intacto | PASS |
| **IDEM** idempotencia | re-ejecución con tabla presente: sin error, estado sin cambio | PASS |

Comprobación adicional de fail-closed: re-ejecutar la batería sobre una BD ya endurecida
ABORTA en PRE («no coincide con el estado previsto… Documentar y NO forzar») — verificado.

## 3. Gates de regresión (base de partida `main` = 7c6f3b767)

| Gate | Resultado |
|---|---|
| Contrato de la misión (vitest, 17 tests) | **17/17 PASS** |
| TS security checks (`ci-gate-ts-checks.js`) | PASS |
| Destructive guard (CP-INFRA-020) | PASS (sin destructivos sin guard) |
| Business rules (`ci-gate-business-rules.js`) | PASS (36 reglas críticas) |
| SQL static (`ci-gate-sql-checks.js`) | PASS (allowlists intactas: `tables_without_rls` vacía) |
| Security contract static (`security-contract-test-static.cjs`) | PASS (3 warnings MEDIUM/LOW preexistentes, semántica idéntica a main) |
| Route auth audit (`audit-route-auth.cjs`) | PASS (cobertura completa) |
| BOLA contract (`bola-contract-test.cjs`) | PASS (5/5) |
| Writers gate (`check-writers.mjs`) | PASS (120 guardProtected + 73 isolationProtected; nuevos scripts declarados y verificados) |
| Audit gate (`ci/audit-gate.mjs`) | PASS (sin critical/high; sin supresiones) |
| Vitest por grupos (security + integration/rls + ci + e2e) | **182/182 PASS** |
| Vitest por grupos (scripts + contracts) | **128/128 PASS** |
| Replay manifest (`build-migrations-replay.mjs --check`) | **MATCH (sin deriva)** — 257 migraciones en el tramo |
| ESLint (archivos del PR bajo lint) | PASS (0 errores) |
| Suite smoke E2E sobre BD aislada endurecida (mismo filtro que `e2e-isolated.yml`) | **91/91 PASS** (health-api, isolated-db-sentinel, auth, data-hygiene-probe, isolation-proof, inventory, pos-checkout, inventory-integrity) |
| Guardrail de residuos (`data-hygiene-guard.cjs`) | **PASS — net delta = 0** |
| Verificación de BD aislada (`verify-remote-e2e.mjs`) | OK — centinela=true, REST 200 |

Nota de transparencia: los gates pesados de compilación completa (`bunx tsc --noEmit` sobre
todo el árbol, `bun run lint` completo, `bun run build`, suite vitest íntegra) exceden la
memoria disponible del sandbox local (4 GB; `tsc` aborta a mitad del árbol). Corren
automáticamente en CI sobre el SHA exacto del PR (workflow `ci.yml`). El cambio NO toca código
de aplicación de `src/` (solo añade un test nuevo), por lo que la superficie de regresión
funcional respecto a `main` es la del propio test.

**Resultado CI definitivo sobre el SHA del PR (30ae5c64b, PR #1813):** job
«TypeCheck + Lint + Unit Tests + Build» — **TODOS los pasos SUCCESS** (TypeCheck, Lint, Unit
tests, SEC-TS gate, Destructive guard, Business Rules ×2, Build, Bundle gate) · Security
Audit ✓ · SQL Security Gate (estático + live) ✓ · Security CI Gate ✓ · Test Coverage ✓ ·
UI Supabase Direct Access Gate ✓ · Allowlist Review ✓ · **E2E Aislado (CostproE2E) ✓**
(212 specs). Dos corridas previas del E2E aislado fallaron por flakes de infraestructura
ajenos al cambio (signIn `invalid_credentials` transitorio — patrón documentado PR #1738 — y
HTTP 429 «Too many requests» del rate-limit de /api/pos/checkout bajo carga de CI; el mismo
código pasó 91/91 local y en el run del commit anterior); la corrida final SUCCESS.

## 4. Verificación productiva efectiva (canal §11g, EJECUTADA 2026-12-10T13:59Z)

PRE/POST con roles reales y HTTP en CostproBD: ver `MIGRATION-AND-APPLICATION.md` §3.1–§3.4.
Resultados medidos: anon SQL → 42501 · anon REST → HTTP 401 `{"code":"42501"}` (PRE: 200 `[]`) ·
authenticated SQL → 42501 · service_role SQL → OK (count=0) · service_role REST → 200 ·
POST 9/9 marcas OK · idempotencia `--check` → «YA APLICADO» + 9/9 OK · deriva: políticas
452→449 (única variación), constraints/triggers/índices/funciones idénticos ·
ledger: fila 20261210130000 registrada (sha256 verificado).

## 5. Comparación contra la base de partida

- Base: `main` 7c6f3b767 (CI 10/10 SUCCESS según worklog de cierre del PR #1812).
- Esta misión no modifica ningún archivo de `src/` de la app ni de workflows de CI (excepto
  el manifiesto de replay, obligatorio al añadir una migración, y el writers manifest,
  obligatorio al añadir un escritor §11g): la expectativa es paridad total de checks con main.
- Cero expansión de allowlists: `ci-gate-allowlist.json` sin cambios (verificado por contrato
  F3.G.5); cero `continue-on-error` añadido (diff del PR inspeccionado).

## 6. Re-verificación de continuidad READ-ONLY (2026-12-10 ~20:00Z, sesión de auditoría)

Re-verificación independiente de producción SIN reaplicar la migración (canal `--check`, guard
lectura; ninguna escritura ejecutada):

- `archsec-f3-apply-prod.mjs --check` → «YA APLICADO» + **9/9 marcas OK** (RLS on; grants
  anon/authenticated/PUBLIC = 0; 0 políticas; service_role 7/7; filas 0; hash de contenido
  `ba2b45bdc11e…` idéntico al PRE; comment documental presente).
- Sondas efectivas SQL con roles reales: `anon` → **42501** · `authenticated` → **42501** ·
  `service_role` → OK; REST: `anon` → HTTP 401 `{"code":"42501"}` · `service_role` → HTTP 200.
- Paridad archivo↔ledger: sha256 del archivo del repo = sha256 de la fila `20261210130000` del
  `production_migration_ledger` (`0f20bf82fe22be2ce500d63bcd07c3a3655433a83cc65714ff39025cab55da7e`);
  `applied_at` coincide con §3.5. Fila F2 `20261210120000` registrada por el agente F1+F2 (14:22Z).
- Sin consumidores nuevos desde la auditoría: `pg_stat_user_tables` (n_tup_ins/upd/del = 0),
  pg_stat_statements sin actividad anon/authenticated; secuencia/índices/vista dependiente/funciones
  con ACL exclusiva postgres+service_role intactos.
- Contrato vitest re-ejecutado en el HEAD de la rama: **17/17 PASS** · `check-writers` OK
  (120+73) · `build-migrations-replay --check` **MATCH** (257 en el tramo) · `check-e2e-config`
  OK · `verify-remote-e2e` OK (centinela=true).
- Corrección de la sesión: sonda `pg_stat_all_tables` del script forense con columnas
  `n_tup_insert/…` inexistentes → corregidas a `n_tup_ins/n_tup_upd/n_tup_del/n_tup_hot_upd`;
  re-ejecutada read-only con salida limpia (`0/0/0/0`). Los datos citados en §2/§4 provienen de
  la sonda correcta (`pg_stat_user_tables`), por lo que la evidencia original permanece válida.
