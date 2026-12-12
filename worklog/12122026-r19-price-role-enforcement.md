# Worklog — 12/12/2026 — ADNEGOCIO-R19-PRICE-ROLE-ENFORCEMENT-001: clerk no puede modificar precios (R-19/CAT-005)

**Misión:** implementar la protección de precios por rol con la DECISIÓN EXPRESA del propietario: el rol `clerk` NO puede modificar precios (`price`, `precio_empresa`, `cost_price` y sus monedas en `products`; `price`/`precio_empresa` en `product_variants`), por cualquier camino (individual, masiva/RPC, PostgREST directo, variantes). Los demás roles, `service_role` y los procesos internos autorizados conservan sus permisos actuales; el clerk conserva la edición del resto de campos del producto. Sin sobreingeniería; cambio mínimo en el límite de confianza efectivo.

**Reglas respetadas:** worktree propio `wt-r19` desde `main` `97eacdb19` (rama `fix/r19-price-role-20261212`); nada directo sobre `main`; MD↔JSON mismo commit; cero escrituras productivas (pruebas exclusivamente en BD AISLADA CostproE2E); sin tocar policies RLS existentes, `create_sale_v2` (firma /37 + guards R-08/R-09 intactos), RPCs certificadas ni permisos de otros roles.

## Diagnóstico [MEDIDO sobre main]

- La policy `products_tenant_update` (20260827000005:128) permite UPDATE a cualquier miembro activo (clerk incluido); SEC-003 (20261022000001) la dejó como única vía de UPDATE en `products`. La API (`/api/catalog/**`), la RPC `bulk_update_product_prices` (SECURITY INVOKER) y el upsert de importación heredan ese permiso. Las policies RLS **no pueden comparar OLD vs NEW** (USING ve la fila vieja, WITH CHECK la nueva) → una policy no puede expresar «precio sin cambio»; el control de rol para precios pertenece a un **trigger**.
- Fuente de verdad de roles: `user_store_memberships` (rol de tienda) + helpers canónicos existentes `is_admin()` y `has_store_role_as(user, store, roles)` (bypass admin/superadmin). No se introduce ninguna matriz de permisos nueva.

## Implementación (cambio mínimo: UNA migración, cero TS de producción)

`supabase/migrations/20261212200000_cp_r19_clerk_price_lock.sql` (idempotente, DROP+CREATE+ACL):

- Función `catalog_guard_clerk_price_lock()` (SECURITY DEFINER, `search_path` acotado) + triggers **BEFORE UPDATE** en `products` y `product_variants`.
- Solo actúa si: hay actor autenticado (`auth.uid()` no nulo — service_role/procesos internos pasan) Y un campo de precio CAMBIA (`IS DISTINCT FROM`: price, precio_empresa, cost_price, price_currency, precio_empresa_currency en products; price/precio_empresa en variantes — un precio es magnitud+moneda) Y el actor NO es admin Y `has_store_role_as(actor, tienda, ARRAY['clerk'])`.
- Rechazo: `ERR_CLERK_PRICE_CHANGE_FORBIDDEN` con ERRCODE `42501`, ANTES de escribir (fail-closed; la RPC masiva es transaccional → sin escrituras parciales). Ediciones sin cambio real de precio y del resto de campos: paso franco para el clerk.
- Cobertura de caminos por construcción (trigger): API `/api/catalog/products/[id]` y `/api/catalog/variants/[id]` (JWT del usuario), PostgREST PATCH directo, RPC `bulk_update_product_prices`, upsert masivo de importación, variantes. PILOT-007 intacto (la auditoría de precios sigue registrando los cambios de los roles autorizados).

## Pruebas reales (BD AISLADA CostproE2E — producción PROHIBIDA)

- `scripts/r19/e2e-validate-r19.mjs` — **29/29 checks OK [MEDIDO]** (guard canónico `assert-isolated-db`; casos con BEGIN…ROLLBACK, cero residuos): T1 clerk→price individual RECHAZADO (42501); T2 clerk→RPC masiva RECHAZADO + T2b precio intacto (sin escrituras parciales); T3 clerk→PostgREST PATCH directo con JWT real RECHAZADO (HTTP 403, code 42501) + T3b precio intacto + T3c limpieza canónica del usuario de prueba (RPC `e2e_hard_delete_user`); T4/T5/T5b clerk→precio_empresa / cost_price / moneda RECHAZADO; T6 clerk→precio de variante RECHAZADO; T7/T7b clerk→descripción/categoría y precio idéntico PERMITIDO; T8/T8b admin (con y sin membresía clerk — bypass) PERMITIDO; T9 manager PERMITIDO; T10 encargado PERMITIDO; T11/T11b warehouse/usuario PERMITIDO (sin regresiones); T12 tienda ajena RECHAZADO por RLS (0 filas); T13/T13b proceso interno sin actor PERMITIDO + RPC como manager con `price_change_history=1` registrada (PILOT-007); T14 re-aplicación idempotente; higiene final: conteos de vuelta a la línea base (products=42, product_variants=0, memberships=19, profiles=85).
- E2E API real (Playwright, servidor local con `.env.e2e-run` aislado, migración ya aplicada a la aislada): `e2e/catalog-clerk-price-lock.spec.ts` **PASS** (clerk 403 con `ERR_CLERK_PRICE_CHANGE_FORBIDDEN` en price/precio_empresa/cost_price/bulk-price/variante; clerk 200 en descripción/categoría y precio idéntico; admin 200 en price/bulk/variante con persistencia 150→165; round-trip net-zero con ausencia verificada). Regresión `e2e/catalog-write-gateway.spec.ts` **PASS** íntegra. Smoke set completo (health-api, isolated-db-sentinel, auth, data-hygiene-probe, isolation-proof, inventory, pos-checkout, inventory-integrity): **108/108 PASS** [MEDIDO] (105 en la corrida conjunta + 3 specs UI re-ejecutados tras instalar el binario de Chromium 1255 del entorno — los fallos iniciales eran del binario ausente, no del código).
- Higiene: `node e2e/scripts/data-hygiene-guard.cjs` → **PASS — net delta = 0**. Entorno restaurado: `.env` principal reactivado y servidor con health 200 (ref de producción; E2E jamás tocó producción).

## Entrega

- Registro: R-19 `OPEN` → `IN_REVIEW` (v2.10, MD+JSON mismo commit); catálogo CP-BRA-001: CAT-005 → PRESENTE/CUMPLE; sonda R-19 del escáner actualizada al mecanismo trigger (detecta `catalog_guard_clerk_price_lock` en products+product_variants).
- `scripts/lib/writers.manifest.json`: `scripts/r19/e2e-validate-r19.mjs` declarado `isolationProtected` (CHECK-WRITERS). Manifiesto replay regenerado (migración nueva incluida).
- Hallazgo adicional documentado (fuera de alcance, sin ampliación): `products.cost_average` (costo promedio operativo) sigue siendo escribible por cualquier miembro como hoy — campo derivado NO incluido en la decisión del propietario (price/precio_empresa/cost_price); se registra para decisión futura.

## SHAs de trazabilidad

- Base: `main` `97eacdb19c865c92a1701b8a452a2028e1e72ade` (merge del PR #1827 — cierre R-09).
- Migración: `20261212200000_cp_r19_clerk_price_lock.sql` (timestamp = momento de ejecución UTC 2026-12-12).
- Veredicto: PR del fix abierto con toda la evidencia; fusión pendiente de la puerta integral del propietario (misión §6). Cero escrituras productivas.

## Fusión autorizada y cierre (12/12/2026 — ADNEGOCIO-R09-CLOSURE-R19-IMPLEMENTATION-001 §6)

- Puerta integral superada sobre el head `4a2b2434df9a3add441f59fd8823a455c53e013e`: **10/10 check-runs SUCCESS** (TypeCheck+Lint+Unit+Build, Security Audit, Unit & Integration — 3 obligatorios R-36 — más TS Security, SQL Static, SQL DB Security, UI Supabase gate, Allowlist, E2E Aislado (project), Vercel Preview Comments) + status `Vercel: success` (Deployment has completed); `mergeable=true`/`clean`, `behind_by=0`, `main` sin avance.
- **Merge ejecutado vía API** (`merge_method=merge` + `expected_head_sha=4a2b2434d`) → **merge commit `1d1aed35d344ab750706a90e4f22e7c592535739`** (padres `97eacdb19` + `4a2b2434d`). #1828 `merged=true` y cerrado; `main` apunta al merge.
- Post-merge verificado [MEDIDO en main]: migración `20261212200000` presente; trigger + guard presentes; `create_sale_v2` con firma /37 y ambos guards intactos; escáner exit 0 (sonda R-19 verde).
- **R-19 → SOLVED** (registro v2.11, PR documental de cierre MD+JSON). **NO VERIFIED** hasta la aplicación gobernada §11g. Cero escrituras productivas en toda la operación.
