# Worklog — 2026-12-28 · ADNEGOCIO-ARCH-GW-F8-SERVICEROLE-NORMALIZATION-001 (F8, lote 1)

**Misión:** ARCH-GW-F8 — normalización de los accesos `service_role` y centralización de las rutas API mediante puertas de dominio (ROADMAP OLA 3, P3). Primera obligación: **reconciliar el inventario histórico H-06 (67 rutas / ≈51 service_role) con el código actual de `main`** antes de modificar nada; después, un primer lote pequeño, autónomo y seguro.
**Rama:** `arch/gw-f8-h06-batch1-20261228` (clon nuevo y aislado `/home/z/my-project/Costpro`; sin tocar otros checkouts/worktrees).
**Base:** `origin/main` **`8b84c2e0d78945f98d6c16dd63edf469533801fd`** (merge PR #1915, verificado por API al inicio y sin cambios durante la misión).
**Autorización:** ninguna §11g — **0 migraciones, 0 escrituras en producción, 0 cambios de RLS/grants/infraestructura**. Solo código + pruebas.

---

## Fase 0 — Preflight (verificado, no supuesto)

- `origin/main` = `8b84c2e0` (coincide con el estado histórico del encargo). CI y Test Coverage de main en ese SHA: **success** (runs 52153828014 / 52153828001); R-38 (arranque de Actions) no impidió los runs del 2026-12-27/28.
- **PR abiertas:** solo **#1916** (`bookkeeping/register-20261227`, documental, `mergeable=false/dirty`, base `b1f6fd4e1` anterior). **No se usó, editó ni fusionó.**
- **R36** `fix/arch-r36-branch-protection` intacta en `4ca02fd94` (solo lectura vía API).
- Leídos: `AGENTS.md`, `POLITICA_AGENTES_SUPABASE.md`, `REGLA_PRODUCCION_NO_ES_BANCO_DE_PRUEBAS.md`, ROADMAP/DATA-ACCESS-MAP/DIAGNOSTICO/TECHNICAL-DEBT/DOMAIN-MATRIX, informe B-2 (§6 H-06), worklogs F6a–F6d y F7, `docs/governance/OPEN-ITEMS.md` (OI-003), plantilla de PR y gate CP-BRA-001.
- **Estado de F7 confirmado en código:** `/api/cash-report/payment-totals` es adaptador delgado sobre `src/server/finanzas` con cliente de sesión; `/api/cash-report/adjustments` es `PUERTA_DE_DOMINIO`. **No se re-migró nada de F7.**
- **OI-003:** sigue OPEN (sonda R-33 con fallback apuntando a la ruta; el writer legítimo vive en `src/server/finanzas/service.ts`). Es un falso positivo estructural de detección, independiente del riesgo de fondo R-33/OI-017. **No se amplió F8 con su corrección.**

## Fase 1 — Reconciliación del inventario H-06 (medido sobre el código actual)

**Método reproducible:** `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/evidence/inventario-h06-f8.mjs` → `inventario-h06-f8.{json,md}`. Unidad = 1 archivo `route.ts` (una ruta cuenta UNA vez aunque use varias funciones privilegiadas). Recorre `src/app/api` con `fs` (la regla `.gitignore download/` oculta `reports/download/[runId]` a ripgrep — nota B-2), elimina comentarios y clasifica por: escrituras directas en el handler (`.insert|.update|.upsert|.delete` con receptores no-DB excluidos), origen privilegiado (fábrica `supabase-admin` / `createClient` inline / `SERVICE_ROLE_KEY` directo / **helper** que encapsula el cliente admin, profundidad ≤ 3 excluyendo infraestructura auth/rate-limit/rls), cliente de sesión, singleton anon, puerta de dominio (`@/server/*`), RPC.

**Validación del método (manzana con manzana):** el MISMO script sobre la base histórica `e11b5257e` (árbol extraído con `git archive`) reproduce **exactamente 67 rutas con escritura directa, 50 con service_role** — coincide con B-2 («67 rutas… ~51 con service-role»).

| Métrica | Histórico B-2 (2026-12-09, `e11b5257e`) | **Actual `main@8b84c2e0`** | Tras el lote 1 (esta rama) |
|---|---|---|---|
| Archivos de ruta /api | 326 | 331 | 331 |
| Rutas con escritura directa sin RPC/servicio | 67 | **68** (61 datos de dominio + 7 solo `audit_logs`) | **66** (59 + 7) |
| …de ellas con `service_role` | ≈51 (50 medidos) | **52** (45 + 7 auditoría) | 52 |
| …de ellas con cliente de sesión (RLS) | — | 16 | 14 |
| Rutas con `service_role` por cualquier vía (lectura+escritura+RPC) | — | **221** (151 artesanal en la ruta: 132 fábrica + 5 `createClient` inline estático + 14 solo env-key; 70 encapsulado en helper) | 221 |
| `createClient` inline (H-24) | 18 | **5** con import estático + **13** con import DINÁMICO (`await import('@supabase/supabase-js')`: product-cost-sheets, received-services ×2, service-types, ofertas ×3, exchange-rates ×3, usage ×3, cron/usage-sync — no detectables por import estático) | ídem |
| Singleton anon en servidor | 6 | **6** equivalentes (whatsapp ×4: invitations, invitations/import, group, metrics · cost-sheets/save fallback · legal/incidents) + **3** con `createServerClient()` sin token (bot/chat, business-date, storefront/[slug]) | ídem |
| Rutas que ya usan puerta de dominio (`src/server/*`) | — | 95 | **97** |
| RPC con autorización (cliente de sesión) | — | 11 | 11 |

**Reconciliación ruta por ruta (histórico → actual):**
- **Salieron (3):** `billing/checkout` y `billing/webhook` (Stripe desactivado — #1913) y `cash-report/adjustments` (**F7** → puerta Finanzas).
- **Entraron (4):** `cash-closures/declare` y `cash-closures/open` (**F6d**: el INSERT legado del fallback de apertura y la declaración pasaron del navegador al servidor) y `whatsapp/conversations` / `telegram/conversations` (**F6c**: `read_receipt` pasó del navegador a la ruta). Las cuatro usan `service_role` + `canManageStore`.
- **Conclusión:** la población NO bajó desde 2026-12-09; F6 la incrementó **por diseño** (centralizó escrituras que antes hacía la UI) y F7 no la movió (payment-totals era lectura). Las cifras históricas no deben citarse como estado actual.

**Clasificación de los dominios del roadmap F8 (antes del lote):**

| Dominio | Rutas | Escritura directa | Cliente | Autorización actual | Puerta |
|---|---|---|---|---|---|
| Stores | 15 | 6 (+2 solo auditoría) | `service_role` artesanal (fábrica) en 15/15 | `canManageStore` + `withRole` | ninguna |
| Commissions | 7 | 4 | **sesión + RLS** (0 service_role) | reglas: rol global admin/manager **sin membresía explícita** · pagos: `canManageStore` (H-8) | ninguna |
| Product-cost-sheets | 6 | 4 | `service_role` vía `createClient` **dinámico** + env key | `withRole` + verificación ad-hoc de membresía | 1 (quick-pdf vía audit) |
| Finanzas / configuración financiera | 12 | 2 (`fin/config`, `fin/opening-balances`) | `service_role` fábrica | `fin/config`: solo `withAuth` (tienda derivada del perfil, draft) · `opening-balances`: `canManageStore` | ninguna (`src/server/finanzas` cubre solo cash-report) |

**Falsos positivos descartados en la verificación manual:** `/inventory/costeo-dinamico` (`cache.delete()` de un `Map`) y `/system/engineering-control` (`createHash().update()`).

## Fase 2 — Selección del lote 1 y justificación

**Seleccionado: Comisiones — familia de REGLAS** (`GET/POST /api/commissions/rules`, `PATCH/DELETE /api/commissions/rules/[id]`; 456 líneas con lógica embebida → puerta nueva `src/server/comisiones`).

Por qué este lote y no otro:
1. Es un dominio del roadmap F8, store-scoped, con **cliente de sesión + RLS** (sin `service_role`): el riesgo de introducir un bypass de privilegio es estructuralmente nulo.
2. **Reduce riesgo de aislamiento real:** `rules` era la única familia de escritura de tienda del dominio que NO verificaba membresía en servidor (dependía solo de RLS: un manager global sin membresía recibía un 500 crudo del RLS en vez de un 403). La puerta lo hace explícito y testeable.
3. Es pequeño, autónomo y sin decisiones de producto pendientes (las reglas se versionan por trigger SQL; no se toca fórmula ni cálculo de comisión).
4. Descartados por ahora: `payments` (toque financiero: `commission_payments`, RPC `pay_commission`, guard físico de caja — FIN-014) → **lote 2**; `stores`/`tenants`/`organizations` (objetos de nivel tenant; exigen clasificación de tablas gobernada); `product-cost-sheets` (rol global + verificación ad-hoc; requiere evidencia de gobernanza de la tabla); `fin/config` (configuración financiera crítica).

## Fase 3 — Implementación (patrón canónico contracts/http/service)

- **`src/server/comisiones/contracts.ts`** — `ComisionesError(status, body)` (el cuerpo EXACTO histórico), esquemas Zod históricos trasladados VERBATIM (`createRuleBodySchema`, `updateRuleBodySchema` con `.passthrough()`), `RULE_TYPES` (vocabulario del CHECK de la BD), `extractRuleIdFromPath`.
- **`src/server/comisiones/http.ts`** — traductor de errores a respuestas HTTP (paridad de cuerpo).
- **`src/server/comisiones/service.ts`** — contexto `comisionesCtx` (cliente de SESIÓN), autorización espejo de RLS (`assertCanAccessStore` = `canViewStore`; `assertCanWriteRules` = rol global admin/superadmin/manager; `assertCanDeleteRules` = admin/superadmin) y 4 operaciones: `listRules` (hidratación product_specific + historial), `createRule` (con rollback compensatorio intacto), `updateRule`, `deleteRule` (pertenencia resuelta con el cliente de sesión → ajena = 404).
- **Rutas → adaptadores delgados** (65 y 63 líneas; antes 267 y 189). Validación con el contrato de la puerta en el adaptador (patrón F6a; el check 4 del gate TS exige `safeParse` en la ruta). `withAuth` + `withSecurity` con las MISMAS claves de rate limit (`commissions-rules:post|patch|delete`).

**Endurecimientos dentro de la familia (misma respuesta para usuarios legítimos):**
1. Membresía explícita en servidor en las 4 operaciones (`canViewStore`): no-miembro → **403** `{ error: 'No tienes acceso a esta tienda' }` (antes: GET 200 con lista vacía por RLS; escrituras 500 con el mensaje crudo de RLS).
2. `worker_id` del query string se valida como UUID antes de interpolarse en el filtro `.or()` (antes: cualquier cadena llegaba a PostgREST) → 400 `{ error: 'worker_id inválido' }`.
3. JSON malformado → 400 (antes: excepción no controlada → 500).

**Cero cambios funcionales:** tipos, rangos, orden de validación (cuerpo → rol → requeridos → tienda → tipo/rangos), columnas insertadas, `created_by` del JWT, hidratación, historial y rollback compensatorio son los históricos. Sin endpoints nuevos, sin canales paralelos, sin `service_role` en la puerta.

## Fase 4 — Pruebas

| Batería | Resultado |
|---|---|
| **`src/__tests__/server/f8-comisiones-gateway.test.ts`** (25 tests): positivo (miembro de su tienda: lista hidratada, alta, edición, baja) · sin membresía → 403 sin ejecutar consultas · rol insuficiente (clerk escribe, manager borra) → 403 · tienda A → recurso de tienda B → 404/403 · `store_id` ausente o manipulado, `worker_id` inyectado → 400 · cliente admin AUSENTE: la puerta jamás lo invoca · errores de BD → 500 fail-closed con cuerpo histórico · rollback compensatorio · adaptadores HTTP reales (paridad 201/200/400/403/404) · controles F10 (claves de rate limit) y ausencia de acceso Supabase directo en los adaptadores | **25/25 PASSED** |
| Regresión de baterías existentes que tocan reglas de comisión (hooks useCommissionRules, WorkersView, filtros, backup, iteration-rls, data-integrity) | **118 passed · 10 skipped (0 failed)** |
| TypeScript — superficie F8 (`tsc --noEmit -p tsconfig.mision-f8.json`, heap 4300 MB) | **0 errores** (el tsc completo del sandbox muere por OOM — limitación documentada ROADMAP §4.1; CI del PR autoritativo) |
| ESLint (puerta + rutas + test) | **0 errores** |
| Gates: TS checks 1-7 (incl. Zod/CSRF/rate-limit) · UI-Supabase · CP-BRA-001 (estático) · modelo de control de ingeniería | **PASSED / PASSED / PASS / `model:check` OK** |
| Suite Vitest completa (644 archivos, 747 s) | **8.626 passed · 41 failed · 95 skipped**. Atribución por reproducción en worktree LIMPIO de `main@8b84c2e0`: **39 fallos / 8 archivos son PREEXISTENTES** (POSOperationDateSection, ValeSalidaCreateModal-fecha, dashboard-performance-kpi ×11, performance-kpi ×20, res11-exporters ×3, thermal-receipt, devolutions-fecha, f7-finanzas-parity — fechas comparativas y paridad F7; registrado como OI-031). Los 2 restantes eran contratos estáticos propios del cambio y quedaron corregidos: CP-UI-001 ítem 4 (el invariante «la API agrupa versiones» se verifica ahora sobre la puerta) y el modelo de control de ingeniería regenerado (`bun run model:generate`; `model:check` OK) |
| **E2E en BD aislada CostproE2E** (`centinela=true`, `verify-remote-e2e` = «Base aislada PREPARADA»): `commissions-payments.spec.ts` (POST rules → 201, GET rules, 400 por tipo/required/rango, calculate, payments) + smoke del CI (health-api, sentinel, auth, hygiene-probe, isolation-proof, inventory, pos-checkout, inventory-integrity) | **107 passed · 1 skipped · 0 failed** (`--retries=0`) |
| Guardrail de higiene `data-hygiene-guard.cjs` | **PASS — net delta = 0** (stores=0, users=0) |
| Servidor al cierre | `.env` PRINCIPAL restaurado · PM2 online · `GET /api/health` 200 |

## Fase 5 — Antes / después (medido con `inventario-h06-f8.mjs`)

| Métrica | ANTES (`8b84c2e0`) | DESPUÉS (lote 1) |
|---|---|---|
| Rutas con escritura directa sin RPC/servicio | 68 | **66** |
| Rutas de Comisiones tras una puerta de dominio | 0/7 | **2/7** (`rules`, `rules/[id]`) |
| Líneas de lógica de acceso a datos en las rutas de reglas | 456 | 128 (adaptadores) + puerta `src/server/comisiones` |
| Verificación explícita de membresía de tienda en reglas | 0/4 operaciones | **4/4** |
| `service_role` en la puerta Comisiones | — | **0** (sesión + RLS) |
| Endpoints nuevos | — | **0** |
| Migraciones / §11g / producción | — | **0 / 0 / 0** |

## Fase 6 — Pendiente de F8 (NO cerrada por este lote)

F8 sigue **PARCIAL**. Población restante en `main` + este lote: **66 rutas con escritura directa (52 con `service_role`)**, 221 rutas con `service_role` por cualquier vía, 5 `createClient` inline estáticos + 13 dinámicos, 6 singleton anon (+3 `createServerClient` sin token).

**Próximo lote exacto (propuesto): Comisiones — familia de PAGOS** (`/api/commissions/payments` GET+POST, `/api/commissions/payments/[id]` GET+PATCH; 588 líneas; escritura directa en `commission_payments` con cliente de sesión + `canManageStore` + RPC `pay_commission`). Requiere: declarar **FIN-014** en CP-BRA-001, paridad byte a byte de los cuerpos (fixtures dorados como en F7) y la batería E2E `commissions-payments.spec.ts` + `cash-report-commissions-period.spec.ts` (este último con un fallo PREEXISTENTE documentado en F7: 422 `ERR_INSUFFICIENT_CURRENCY` sin saldo de caja sembrado). Después: `stores` (objetos tenant; requiere clasificación gobernada de `stores`/`tenants`), `product-cost-sheets` (creación dinámica de cliente admin) y `fin/config`.

**Registro de gobernanza:** nuevos **OI-031** (39 tests preexistentes rojos en main) y **OI-032** (13 rutas con cliente admin por import dinámico) en `docs/governance/OPEN-ITEMS.md`.

**Decisiones/riesgos que el propietario debe conocer:**
1. La población de rutas con escritura privilegiada creció por F6 (centralización UI→servidor). Es coherente con el roadmap, pero F8 debe absorber esas 8 rutas (cash-closures ×3, conversaciones ×2, etc.).
2. 13 rutas crean el cliente admin con `await import('@supabase/supabase-js')` + `SUPABASE_SERVICE_ROLE_KEY` (otras 5 con import estático), burlando la fábrica `supabase-admin.ts` y los conteos estáticos de H-24: el «18 inline» histórico se lee hoy como 5 si solo se miran imports estáticos, pero la población real de creación inline de cliente admin es 18 (5 + 13).
3. `fin/config` POST crea versiones de regla (`draft`) con `service_role` y solo `withAuth`: la tienda sale del perfil (no del cliente) y la activación sí pasa por RPC con gate de rol. Riesgo bajo-moderado; candidato a lote propio.
