# WORKLOG — ADNEGOCIO-ARCH-INVENTORY-PILOT-006
## Solicitudes de Materiales — Gateway de operaciones, autorización y trazabilidad

**Sesión:** 2026-12-05 · **Base inicial:** `main` @ `39b6930ea0f49dbe9811bb7351d3c2261236bf20`
(merge PR #1794) · Worklog raíz obligatorio: `worklog/05122026-arquitectura-005.md`.

---

## FASE A — Recuperación, gate de cierre y diagnóstico

| Verificación | Resultado |
|---|---|
| `main` HEAD inicial | `39b6930ea` — coincide con el informe previo; PRs #1792/#1793/#1794 fusionados; PR ajeno abierto #1795 (NO tocar) |
| Vercel Production | READY para `39b6930ea` (dpl_74gZVdMq) |
| **Gate §1: `20261205000000` en CostproBD** | **PENDIENTE** — no registrada en ledger (termina en `20260615000003`); schema `app_time` AUSENTE; RPC `get_business_date_info` AUSENTE (42883); `validate_operation_date` de producción sigue usando `AT TIME ZONE 'America/Havana'` (tzdata atrasado). `/api/business-date` en producción degrada EXPLÍCITAMENTE a `source='server-rules'` (data 2026f correcta). **La corrección temporal NO está desplegada en producción** — riesgo ventana 04:00–05:00 UTC documentado; aplicación PENDIENTE DE AUTORIZACIÓN del propietario (DIAGNOSTICO §2) |
| Contexto obligatorio | worklogs raíz completos + expedientes PILOT-003/004/005 + POLITICA_TEMPORAL + PULL_REQUEST_TEST_POLICY — LEÍDOS |
| Entorno | bun 1.3.14 · repo re-clonado · `.env`/`.env.e2e-run` regenerados (no versionados) · PM2 activo con E2E swap en fase de pruebas |
| AST baseline | 369 puntos / 124 archivos (gate PASSED) · deuda del dominio: 9 puntos en 2 archivos |

### Diagnóstico del dominio (ver DIAGNOSTICO.md §3–6)

- Consumidores: `MaterialRequestsView` (listado con embeds + transiciones submit/confirm/reopen/void
  con nombre de unión FIJA — no RPC arbitraria) + `MaterialRequestFormModal` (crear/editar RPC +
  catálogos warehouses/production_orders + búsqueda products). Sin otros consumidores ni rutas previas.
- Modelo: `material_requests` + `material_request_items` (RLS multitienda, snapshots servidor,
  numeración SM-NNNNNN-YYYY por tienda/año con FOR UPDATE + advisory lock).
- Máquina de estados: draft → in_review → confirmed (terminal; datos 7 y 8) | voided (terminal,
  desde draft|in_review); reopen in_review→draft (contador+motivo). **Confirm NO toca inventario**
  (documento logístico). Auto-aprobación permitida (semántica actual). FOR UPDATE en todas las
  transiciones; idempotencia: create por clave, transiciones por guard de estado.
- 6 RPC SECURITY DEFINER verificadas en vivo (CostproE2E): guard `has_store_access_as`,
  auditoría por transición, ACL authenticated+service_role.

## FASE B — Diseño (DIAGNOSTICO §7)

- Dominio propio `src/server/solicitudes-materiales/` (contracts/http/service) + 8 rutas delgadas
  `/api/material-requests/**` (listado, form-data, products/search, create, update, submit,
  confirm, reopen, void) con withStoreAccess + Zod + rate limit en escrituras.
- Mapa EXPLÍCITO de operaciones (nada dinámico; el punto AST `<dinámico>` del cliente desaparece).
- Confirm refuerza server-side el rol documentado del dato 7 (canConfirmMaterialRequestInStore:
  admin/manager/encargado) — cierra la brecha del llamada-directa-RPC. La RPC SQL intacta.
- Formulario: `hoyLocal()` (raw `new Date()`) → `todayBusinessDay()` (núcleo PILOT-005) — CONSUMO
  de la autoridad existente, alineación con módulos hermanos, sin cambios de reglas.
- **Sin migración SQL** (las RPC existentes cubren toda la semántica; cero DDL).

## FASE C — Implementación (COMPLETADA)

| Artefacto | Detalle |
|---|---|
| `src/server/solicitudes-materiales/contracts.ts` | Contratos Zod (página ≤ 200, items 1–200 con cantidad > 0, fecha YYYY-MM-DD, motivo ≤ 500, idempotencyKey ≤ 120), `MaterialRequestsError` con códigos estables, constantes espejo de la UI |
| `src/server/solicitudes-materiales/service.ts` | `materialRequestsCtx` (JWT del usuario) · `assertStoreAccess` (canViewStore) · `loadRequestState` (RLS: 404 ajeno / 403 storeId incoherente) · `rpcMaterialRequestError` (17 marcadores ERR_* → status estables 400/401/403/404/409/422/500, mensaje íntegro) · 9 operaciones: list/form-data/products-search/create/update/submit/confirm/reopen/void — RPC canónicas con `p_user_id: null` (actor auth.uid()) |
| `src/server/solicitudes-materiales/http.ts` | Traducción MaterialRequestsError/ZodError/inesperado → códigos ERR_* |
| Rutas API (8) | `GET/POST /api/material-requests` · `GET …/form-data` · `GET …/products/search` · `PUT …/[requestId]` · `POST …/[requestId]/submit|confirm|reopen|void` — patrón dinámico del repo (RouteContext + wrapper cierre sobre requestId), rate limit en escrituras, UUID validado |
| Consumidores migrados | `MaterialRequestsView` (listado apiFetch con mismos embeds/paginación/hasMore; transiciones por ruta propia; queryKey `['material-requests', storeId]`/staleTime 30 s/invalidaciones INTACTOS; sin supabase import) · `MaterialRequestFormModal` (form-data 1 request, búsqueda saneada, create/update por la puerta, `todayBusinessDay()`; sin supabase import) · `MaterialRequestDetailsModal` intacto (no hacía I/O) |
| AST | **9 puntos retirados** (6 del FormModal + 3 de la View) · allowlist prune oficial 521→512 · deuda total 369→360 puntos / 124→122 archivos |

## FASE D — Pruebas (COMPLETADAS; CI autoritativo para lo que el sandbox no puede)

| Gate | Resultado local |
|---|---|
| TypeScript (`tsc --noEmit`, heap 3 GB) | **0 errores** |
| ESLint (archivos del cambio) | **0 errores** (5 warnings preexistentes de `<button>` crudo, no tocados) |
| Unit gateway (`solicitudes-materiales-gateway.test.ts`) | **38/38** — matriz §8.1: contratos, 403 tienda manipulada (RPC jamás invocada), 404 ajeno/RLS, 403 storeId incoherente, 409 estado incompatible (pre-check y post-lock), doble confirmación/submit/void → 409 sin doble efecto, rol confirm (clerk 403 / manager OK), argumentos exactos de las 6 RPC con `p_user_id: null`, ERR_CONTRACT en respuestas malformadas, mapeos ERR_* (futuro 422, not-found 404, razón 400), http.ts estable |
| Suites locales afectadas | server+api-routes **164/164** · components **1372/1372** · hooks+lib **1937/1937** · migrations+navigation (dominio) **39/39** |
| AST / UI Supabase Gate | PASSED (deuda ≤ baseline) + prune 521→512 |
| SEC-TS / SEC-003 / BOLA / Security Contract / Writers / SQL checks | **TODOS PASS** (rutas nuevas con wrapper canónico detectado por audit-route-auth) |
| E2E material-request (aislado, modo create) | **8/8 dos veces** — C1–C6 foco/UX, **C7 persistencia real por la puerta** (RPC→PostgreSQL), **C8 aislamiento RLS** (otra tienda no ve ni modifica). Nota: el spec REQUIERE `E2E_STORE_FIXTURE_MODE=create` (documentado en su cabecera); en modo reuse falla C8 POR DISEÑO (el clerk es miembro del piloto reusado — hallazgo documentado, no defecto) |
| E2E subsets | pos-checkout solo: **24/24** · fin011+pos-checkout: **40/40** (misma BD aislada) |
| E2E filtro CI completo (local) | 4 fallos en la rama · **A/B en main local: 6 fallos** — misma firma (invalid_credentials transitorio + "Auth session missing!" documentados en PR #1738 y auth.fixture.ts). **PREEXISTENTE del entorno aislado bajo carga de suite, NO causado por el cambio** (la rama pasó MÁS tests que main: 43 vs 31). CI (E2E Aislado) es autoritativo — mismo filtro pasó 8/8 en los PRs de PILOT-005 hoy |
| Higiene | Guardrail **PASS net delta = 0** (residuos de las corridas de diagnóstico limpiados por canal canónico `e2e/scripts/cleanup-pilot006-residues.ts` + hardDeleteRunUser; BD aislada stores=0 users=0) |
| Producción | **CERO ESCRITURAS** en CostproBD (solo lecturas de diagnóstico del gate §1) |

### Hallazgos E2E del entorno (deuda externa al alcance, documentada)

1. `warehouse-material-request.spec.ts` NO está en el filtro CI — se ejecuta a demanda
   (workflow_dispatch spec_filter). Su modo correcto es `E2E_STORE_FIXTURE_MODE=create`.
2. Flake de Supabase Auth bajo carga sostenida de la suite completa local:
   invalid_credentials transitorio (PR #1738 lo documentó y mitigó con reintentos SOLO en
   provisioning; session.fixture.signIn y freshAuthHeaders no reintentan) + "Auth session
   missing!" server-side (mitigado en auth.fixture con caché de 5 min). Candidato a endurecer
   (reintentos acotados en signIn de specs) — PENDIENTE, fuera del alcance de PILOT-006.

## CERTIFICACIÓN (post-merge, 2026-12-05)

| Campo | Valor |
|---|---|
| PR | **#1796 FUSIONADO** (método merge commit) → `main` @ **`644c0be7a705c6dd567501e8128d7d3f160cf67d`** |
| HEAD certificado del PR | `bdca4d4fb` — **8/8 checks SUCCESS**: TypeCheck+Lint+Unit+Build · Unit & Integration · Security Audit · TypeScript Security · UI Supabase Gate · Allowlist · **E2E Aislado (project) SUCCESS** · Vercel Preview |
| Iteraciones CI | 2 fixes en la misma rama: (1) `as const` del test (items readonly vs contrato mutable) — tsc 0 re-verificado; (2) cuerpo del PR citaba «POS-020» (nombre de test E2E) como ID → gate CP-BRA-001 fail-closed → cuerpo corregido con IDs existentes + rerun |
| Vercel Preview / Production | Preview READY `bdca4d4fb` (costpro-mzuh23dcl) · **Production READY `644c0be7a`** (costpro-p8pn52f68) |
| Checks post-merge main | **6/6 SUCCESS** |
| AST tras el merge | 360 puntos / 122 archivos (allowlist 512) — reducción real −9/−2 vs baseline |
| Producción de datos | **CERO ESCRITURAS** en toda la misión |
| Gate §1 | `20261205000000` **SIGUE PENDIENTE** en CostproBD — decisión del propietario (evidencia §2 del DIAGNOSTICO) |
