# WORKLOG 07122026 — B-8 · Política C de anulación y reversión de ventas (ADNEGOCIO-SEC-B8-VOID-POLICY-C)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-B8-VOID-POLICY-C/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (primer worklog del tema B-8;
> fecha de ejecución: 07/12/2026).

## Estado de la misión: CERRADA Y CERTIFICADA EN PRODUCCIÓN (07/12/2026) — migraciones aplicadas en CostproBD, PR #1804 fusionado (merge `a72dcf757`), Vercel Production READY, ACL cerrada y verificada

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-SEC-B8-VOID-POLICY-C — política diferenciada de anulación/reversión de ventas (riesgo CRITICAL: autorización, ventas, inventario, multitienda) |
| SHA inicial de `main` | `6cae398beec5630bedd30f612a203fbe071b426c` (merge PR #1803, cierre PILOT-008; verificado contra GitHub API; 0 PRs abiertos; 3/3 checks SUCCESS; Vercel Production READY) |
| Rama | `feat/b8-void-policy-c-20261207` |
| Decisión de producto | **MODELO C aprobado por el propietario**: gestión (admin/manager/encargado) + excepción del cajero restringida a sus PROPIAS ventas durante un máximo de **5 minutos (300 s)** validado server-side |
| Migraciones | `20261207120000_b8_policy_c_pos_undo_300s.sql` (ventana 300 s + guard fecha futura) · `20261207120100_b8_close_direct_void_transaction.sql` (ACL: REVOKE a PUBLIC/anon/authenticated) — versionadas, certificadas en E2E aislado; **aplicación a producción AUTORIZADA EXPRESAMENTE por el propietario (07/12/2026)** vía script gobernado `scripts/b8-apply-prod.mjs` (CP-INFRA-019) |

## Resumen técnico esencial (lo que la siguiente sesión necesita saber)

1. **Punto de partida real (contrasta con las evidencias de septiembre):** el
   MODELO C YA EXISTÍA en `main` (commit `dd3f32765`, 2026-09-05):
   `can_pos_undo_transaction` (venta propia + ventana **30 s** server-side +
   rol POS) y `can_admin_reverse_transaction` (Nivel 2), con boundary en
   `/api/reverse` y espejos UI (`canUndoSaleInStore`/`canAdminReverseSaleInStore`
   en `src/lib/roles.ts`). Los PILOT-007/008 dejaron B-8 «pendiente» por la
   ventana y la vía directa. Esta misión cierra exactamente esos dos restos.
2. **Ventana 300 s:** `can_pos_undo_transaction` redefinido
   (`INTERVAL '300 seconds'`, límite INCLUSIVO edad ≤ 300 s) + NUEVO guard
   `created_at > now() → false` (fecha futura = dato inconsistente).
   `void_transaction` re-emitido idéntico salvo el mensaje de política.
   Nivel 2 (`reverse_transaction_v2`) INTACTO.
3. **Vía server-side única para POS Undo:** `POST /api/pos/undo` (ruta
   delgada + `src/server/pos-undo/` server-only con guard runtime). Actor
   SIEMPRE de la sesión; contrato Zod `.strict()` (transactionId/reason —
   cualquier identidad/tienda/fecha del body → 400); boundary
   `can_pos_undo_transaction` ANTES de ejecutar; ejecución service_role con
   `p_user_id = session.user.id`; errores estables
   (`ERR_NOT_SELLER`/`ERR_UNDO_WINDOW_EXPIRED`/`ERR_POS_ROLE_REQUIRED`/
   `ERR_UNDO_WINDOW_INVALID`/409/404/422). `useInvertDocument` (rama sale)
   despacha a la ruta — CERO RPC directa del navegador.
4. **ACL cerrada (versionada):** `REVOKE EXECUTE void_transaction` de
   PUBLIC/anon/authenticated; service_role explícito. E2E prueba la llamada
   directa denegada (cajero y admin).
5. **UI:** `POS_UNDO_WINDOW_SECONDS = 300` / `POS_UNDO_WINDOW_MS` en
   `src/lib/roles.ts` (fuente única de presentación); toast «Tienes 5
   minutos para deshacerla» + errores claros en `usePOSCheckout.ts`.
6. **Pruebas:** iteration-14 actualizado (PT-B8.7/8/9 nuevas) + nuevo
   `pos-undo-route.test.ts` (handler real, 12 tests) + nuevo E2E
   `e2e/flows/b8-void-policy.spec.ts` (21 escenarios: matriz de roles real,
   299/301 s contra el reloj de la DB, futuro, doble ejecución, integridad de
   stock, auditoría con actor real, cross-store, membership revocada, RPC
   directa denegada, UI del toast) + filtro CI ampliado
   (`.github/workflows/e2e-isolated.yml` → `|b8-void-policy`).
7. **Producción — EJECUTADA Y CERTIFICADA (07/12/2026, autorización expresa
   del propietario):** orden gobernado cumplido «migración 300 s → deploy →
   cierre ACL»: M1 `20261207120000` aplicada 11:12 UTC (19/19 PASS) → PR
   fusionado + Vercel Production READY → M2 `20261207120100` aplicada 11:50
   UTC (14/14 PASS). Detalle en «Certificación productiva» abajo.
8. **Docs:** STATE-MACHINES §4, catálogo POS-007, manifiesto, roles-y-permisos
   + 3 docs de ayuda, expediente completo, este worklog.

## Dictamen final

**B-8 POLICY C CERRADA Y CERTIFICADA EN PRODUCCIÓN — implementada, migrada,
desplegada y verificada (2026-12-07).**

| Campo | Valor |
|---|---|
| PR | **#1804 FUSIONADO** · rama `feat/b8-void-policy-c-20261207` · HEAD certificado `5ff41ceb7` con **10/10 check-runs SUCCESS** (incl. E2E Aislado SUCCESS 176/176 + net-zero) · **merge commit `a72dcf757af620e1dd12866c14d03f089145fa6e`** |
| Checks post-merge de `main` @ `a72dcf757` | **8/8 SUCCESS** (TypeCheck+Lint+Unit+Build · Unit & Integration · Security Audit · SQL Static · SQL DB · TS Security · UI Supabase Gate · Allowlist Review) |
| Vercel Production | **READY para `a72dcf757`** (`costpro-92xw6ncjg`, dominio `costpro4.vercel.app` — health 200) |
| Ruta server-side | `POST /api/pos/undo` desplegado y operativo: 401 fail-closed sin sesión (comprobación segura 07/12/2026); `/api/reverse` (Nivel 2) intacto (401 sin sesión) |
| Migración 1 | `20261207120000` (ventana 300 s + guard futuro + mensaje) **APLICADA en CostproBD 2026-12-07 11:12 UTC** (Management API gobernada, sha256 `602f3122…`) — post-verificación **19/19 PASS**: ventana 300 s viva, guard `created_at > now() → false`, firma /4 SECURITY DEFINER search_path endurecido, FOR UPDATE primera lectura, sonda conductual no mutante (venta admin antigua → denegada), 6 funciones adyacentes idénticas (sha256), conteo 677→677, RLS activa 4 tablas |
| Migración 2 | `20261207120100` (cierre ACL) **APLICADA en CostproBD 2026-12-07 11:50 UTC** (sha256 `ebb1239c…`) — post-verificación **14/14 PASS**: grants = `postgres`+`service_role` únicamente, `PUBLIC`/`anon`/`authenticated` SIN EXECUTE efectivo, proacl = `{postgres=X,service_role=X}`, cuerpo `void_transaction` intacto (sha idéntico), RPC directa anon vía PostgREST → **42501 permission denied**, schema cache operativo |
| ACL antes → después | grants `[postgres, authenticated, service_role]` → **`[postgres, service_role]`**; proacl `{postgres,authenticated,service_role}` → `{postgres,service_role}`; `has_function_privilege(authenticated)` `true` → **`false`** |
| Ledger §11g | Filas 93 (`20261207120000`) y 94 (`20261207120100`) registradas en `production_migration_ledger` (mechanism `owner_authorized_management_api (§11g)`, sha256 verificados) |
| Gates locales | tsc 0 · eslint 0 (1717 warnings = A/B idéntico a main) · vitest **~7 405/0** por bloques · UI Supabase Gate PASS (**prune 401→400**) · TS-SEC · SEC-003 · BOLA 5/5 · contract estático (baseline sot `void_transaction/4`) · writers · CP-BRA-001 · SQL estático — todos ✅ |
| E2E aislado (CI, head fusionado `5ff41ceb7`) | **Filtro CI completo 176/176 PASSED, 0 flaky, 0 skipped** (incl. **b8-void-policy 21/21**: matriz de roles, 299/301 s por reloj DB, futuro, doble ejecución, integridad de stock, auditoría con actor real, cross-store, membership revocada, RPC directa denegada por ACL, UI del toast de 5 min) · **net-zero PASS — net delta = 0** |
| Unit del head fusionado | iteration-14 **47/47** · pos-undo-route **12/12** (Test Coverage CI; 1 fallo del job por flake PREEXISTENTE `vales-salida-crear-flujo` test 9 — byte-idéntico a main, ajeno a B-8, mismo caso documentado en PILOT-008 — re-run SUCCESS) |
| Base aislada | replay 249/249 (2 migraciones B-8 incluidas; manifiesto `--check` MATCH `d5f1b1ff…`) · centinela `e2e_is_isolated_db()=true` |
| Comprobaciones productivas seguras | health 200 · `/api/pos/undo` 401 sin sesión · `/api/reverse` 401 sin sesión · RPC directa anon → 42501 · RPC conocida 200 (schema cache sano) — 5/5 PASS (`audit-evidence/ADNEGOCIO-SEC-B8-VOID-POLICY-C/prod-apply/`) |
| Métricas de arquitectura | allowlist UI 401→**400** (deuda retirada: la RPC directa de `useDocumentActions`); 1 escritura directa UI menos; sin nuevos puntos de acceso |
| Incidencias de la liberación | (1) job Test Coverage del head `5ff41ceb7`: flake preexistente `vales-salida-crear-flujo` (test 9, 2171 ms, archivo NO tocado por B-8, mismo flake documentado en PILOT-008) → re-run SUCCESS, 10/10 final. (2) El verificador del script de aplicación comparaba `proacl` (string PostgreSQL) contra array JS → FALLA falsa en la 1ª post-verificación de M2; codificación corregida y M2 re-certificada **14/14 PASS** (el estado real ya era el objetivo desde la aplicación). Ambas documentadas con evidencia en `prod-apply/` |
| Datos comerciales | **CERO escrituras comerciales en producción** durante TODA la misión (solo DDL de funciones + GRANT/REVOKE + 2 filas de libro §11g; sondas no mutantes) |

## Certificación productiva (orden gobernado ejecutado)

1. **ETAPA A — migración 300 s (11:12 UTC):** pre-estado verificado (ventana
   30 s, sin guard futuro, ACL histórica, 677 funciones) → aplicación
   Management API gobernada (`scripts/b8-apply-prod.mjs`, doble flag
   CP-INFRA-019, autorización expresa del propietario §1/§9 del 07/12/2026)
   → `NOTIFY pgrst reload` → **19/19 PASS**.
2. **ETAPA B — merge + deploy:** head `5ff41ceb7` 10/10 checks SUCCESS →
   merge PR #1804 → **`a72dcf757`** → checks post-merge **8/8 SUCCESS** →
   Vercel Production **READY** (`costpro-92xw6ncjg`) → ruta `/api/pos/undo`
   verificada fail-closed (401 sin sesión).
3. **ETAPA C — cierre ACL (11:50 UTC):** aplicación de `20261207120100` →
   **14/14 PASS** (privilegios EFECTIVOS verificados con
   `has_function_privilege`, no solo el texto de la migración) → registro
   §11g (filas 93/94) → comprobaciones seguras 5/5.

**Criterios de cierre del encargo: TODOS cumplidos.** Ventana 300 s efectiva
en producción · aislamiento multitienda probado (E2E cross-store) · POS Undo
preservado (176/176 con UI del toast) · integridad de inventario y auditoría
preservada (stock exacto + actor real en E2E; cuerpo contable intacto por
delta semántico verificado) · expediente y worklog integrados en `main` ·
sin PRs ni cambios pendientes de esta misión.

**Continuidad (cierre):** misión B-8 TERMINADA. No quedan PRs, ramas ni
migraciones pendientes de esta misión. El backlog de arquitectura continúa
con PILOT-009 (POS post-venta, Maestro de Partes, transferencias) y
PILOT-010 (FC plantillas, FIX-04, useUserPreferences) — sin relación con
B-8. Para revertir: §9 del DIAGNOSTICO (rollback documentado con las
definiciones ANTES capturadas en `prod-apply/`).
