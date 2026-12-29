# Worklog — 2026-12-29 · ADNEGOCIO-ARCH-F8-AUTONOMOUS-COMPLETION-001 (F8, lote 3: fichas de costo)

Misión: completar F8 de forma autónoma (puertas de dominio por familia, autorización explícita, aislamiento de tiendas en servidor), fusionando cada PR cuando se cumplen todas las condiciones. Este worklog cubre la fusión de la PR #1918 (lote 2) y el **lote 3: familia `/api/product-cost-sheets` — CRUD + `invalidate`**.

Entorno: clon aislado `/home/z/my-project/Costpro`, rama `arch/gw-f8-fichas-costo-20261229` desde `main@4c3915f4f`. Producción (`wthkddeleylijmonclxg`) intacta; todas las comprobaciones de base de datos se hicieron contra la BD aislada CostproE2E (`lguovmvrozxgssupkwpf`) y en solo lectura. R36 intocable. Sin DDL, DML ni migraciones.

## Fase 0 — Preflight y fusión de la PR #1918 (lote 2)

- PR abierta, no borrador, head `d303cccfc9a9152053e1d34bf83ffe194a83578c`, base al día (`a46bbad5c`), `mergeable: clean`, 8/8 checks completados en verde (incluidos los 3 obligatorios), protección de `main` intacta (estricta, 0 aprobaciones pendientes).
- Codex revisión de código: completada sobre el head, sin hallazgos.
- Codex **revisión de seguridad**: solicitada dos veces (`@codex security review`, comentarios 8169771270 y 8169994215); la herramienta no inició la revisión (sin reacción ni estado `security_review`; tampoco consta en #1917). Limitación externa registrada como **OI-035**. Se hizo revisión de seguridad manual del diff (5 operaciones de pagos: autorización antes de acceso a datos, tienda derivada de membresía o perfil de servidor, recurso acotado por tienda, sin cliente admin) sin hallazgos; queda documentada en el comentario 8170033150 de la PR.
- Fusión: `PUT /pulls/1918/merge` con `merge_method: merge` y `expected_head_sha` anclado → `merged: true`, **merge commit `4c3915f4fca4356610b0c2433ff3d140677dc191`** (padres `a46bbad5c` + `d303cccfc`), 2026-12-29T01:08:49Z. `origin/main` contiene el commit; la rama sigue protegida.
- CI post-merge sobre `4c3915f4f`: TypeScript Security Checks ✓ · Allowlist Review ✓ · Security Audit ✓ · UI Supabase Direct Access Gate ✓ · Unit & Integration Tests ✓ · TypeCheck + Lint + Unit Tests + Build: ✓..

## Fase 1 — Inventario de la familia (método y hechos)

Inventario reproducible (`evidence/inventario-h06-f8.mjs`) sobre `main@4c3915f4f`: 331 rutas · escritura directa en handler 64 (57 de datos + 7 solo auditoría; 52 con service_role) · 221 con service_role por cualquier vía · 151 artesanal en la ruta · 99 puertas de dominio.

Familia `product-cost-sheets` (6 rutas, 1.317 líneas):

| Ruta | Clase antes | Decisión |
|---|---|---|
| `/api/product-cost-sheets` (GET·POST·PATCH) | ESCRITURA_DIRECTA+service_role — `createClient` dinámico + `SUPABASE_SERVICE_ROLE_KEY` dentro del handler | **Migrada (este lote)** |
| `/invalidate` (POST) | ESCRITURA_DIRECTA+service_role — fábrica `getAdminClient` | **Migrada (este lote)** |
| `/auto-generate`, `/generate-from-template` | ESCRITURA_DIRECTA+service_role vía `fc-generator-service.ts` (escriben `product_cost_sheets` y `products`) | Lote posterior (generación; dependen del motor) |
| `/recalculate` (POST) | LECTURA_PRIVILEGIADA vía helper | Lote posterior |
| `/quick-pdf` (GET) | PUERTA_DE_DOMINIO (auditoría) | Sin cambio |

Catálogo real de CostproE2E (consulta read-only a `pg_policies`/`pg_proc`, no a migraciones antiguas):

- `product_cost_sheets` (RLS activa): SELECT = `is_global_admin() OR is_store_member(store_id)` (+ política equivalente por membresía); INSERT = `store_id = profiles.active_store_id` OR `profiles.role='admin'` OR (`is_global_admin() OR has_store_role(store_id, admin/manager/encargado/costo)`); UPDATE = `is_global_admin() OR has_store_role(...)`; DELETE = solo admin global. Trigger `set_product_cost_sheets_updated_at` (BEFORE UPDATE).
- `store_cost_templates` SELECT = admin global o membresía activa.
- `products`: SELECT = membresía activa de la tienda (o política de tenant); **UPDATE (única política) = `tenant_id = current_user_tenant_id() AND (is_admin() OR store_id ∈ current_user_store_ids())`**; `tenant_id` sin default ni trigger; 12 de 41 productos con `tenant_id NULL` en E2E.
- `has_store_role`, `is_store_member`, `is_global_admin`, `has_store_access`: EXECUTE para `authenticated`, SECURITY DEFINER → el cliente de sesión sirve.
- RPC `save_product_cost_sheet(p_product_id, p_store_id, p_template_id, p_modalidad, p_calculated_data, p_cost_price)`: SECURITY DEFINER, EXECUTE `authenticated`; autoriza igual que la ruta, pero en la rama UPDATE reescribe `cost_price_updated_at = now()` (campo consumido por `fc-automation.ts` y `useProductFCStatus.ts`) y enlaza el producto sin comprobar su tienda. **Descartado** por cambiar comportamiento.

## Fase 2 — Implementación (`src/server/product-cost-sheets/`, nueva puerta)

- `contracts.ts`: `ProductCostSheetsError` (cuerpos históricos del vocabulario `api-errors`), `canReadStore` / `canWriteStore` (espejo de RLS), esquemas históricos trasladados (`listByStoreSchema`, `saveSheetBodySchema`, `softDeleteBodySchema`, `invalidateBodySchema`; reutiliza `getProductCostSheetSchema` y `uuidLoose`).
- `http.ts`: traductor de errores (fallback histórico `{...UNKNOWN_ERROR, error: message}` con 500).
- `service.ts`: `listByStore`, `resolveProductSheet`, `saveSheet`, `softDeleteSheet`, `invalidateStore`. Cliente de SESIÓN + RLS para todo; autorización explícita antes de cualquier acceso; `store_id` del cliente siempre verificado.
- Adaptadores delgados en `src/app/api/product-cost-sheets/route.ts` e `invalidate/route.ts`: conservan `withTracing`, `withAuth`/`withRole('encargado')`, `rateLimit` (30/10/3/20 por minuto), `validateOrigin`, la cabecera `X-RateLimit-Remaining` del listado y los cuerpos 400 históricos (`details: error.format()`).

Decisiones:

1. **Brecha cerrada:** `POST` validaba la membresía sobre `store_id` del cuerpo pero nunca comprobaba la tienda del **producto**; con service_role un usuario con rol en la tienda A podía guardar una FC en A para un producto de la tienda B y sobrescribir `products.cost_sheet_id` de B. Ahora el producto se resuelve con el cliente de sesión y debe pertenecer a `store_id` → `404 PRODUCT_NOT_FOUND` si no.
2. **Divergencia documentada:** un producto o FC de otra tienda responde 404 en lugar de 403 (RLS lo oculta; antes se leía con service_role y luego se denegaba). En modo producto, `GET` ya no devuelve la FC de un producto ajeno cuando se pasa el propio `store_id` (antes sí: fuga de lectura).
3. **Excepciones privilegiadas justificadas (dos, ambas acotadas):** el enlace FK `products.cost_sheet_id` (enlazar al guardar, desenlazar al desconectar) se ejecuta con el cliente admin **solo** después de que la sesión acreditó FC y producto, porque `products_tenant_update` impide actualizar con sesión los productos con `tenant_id NULL` (el enlace fallaría en silencio). Solo se escribe la columna `cost_sheet_id`. La segunda (hallazgo Codex P2, ver Fase 4) retira lógicamente una FC activa del producto registrada bajo otra tienda para que el producto pueda guardar su FC en su tienda real. Registrado como **OI-034** (retirada futura: backfill de `tenant_id` o RPC de enlace — requiere migración autorizada).
4. `invalidate` deja de usar la fábrica admin: la política UPDATE de RLS admite exactamente los mismos roles que la comprobación explícita; el número de filas afectadas es idéntico.

## Fase 3 — Paridad de contrato HTTP (50/50 byte a byte)

`src/__tests__/server/f8-product-cost-sheets-parity.test.ts`: rutas antiguas extraídas de `main@4c3915f4f` (`git show`, solo local, no versionadas) y rutas nuevas ejecutadas con el mismo harness (BD en memoria con visibilidad RLS espejo del catálogo — resolved against `user_store_memberships`/`profiles` de la BD, no contra los claims de sesión —, reloj fijo, fallos inyectados por tabla/operación). Fixture dorado `fixtures/f8-product-cost-sheets-golden.json` capturado desde las rutas antiguas: listado (8 escenarios), resolución de producto (10), guardado (14), desconexión (9), invalidación (6). Status, cuerpo y cabecera de rate limit idénticos, incluidos los 400 de validación, el 500 histórico ante JSON mal formado y los 500 con el mensaje de BD.

## Fase 4 — Pruebas adversariales (18/18)

Producto de otra tienda con `store_id` propio → 404 y nada escrito · producto sin tienda → 404 · usuario con rol en ambas tiendas no guarda una FC de A para un producto de B · GET de producto ajeno → 404 (antes devolvía la FC) · PATCH de FC ajena → 404 y sigue activa · el enlace FK se aplica también a productos con `tenant_id NULL` · el desenlace limpia `cost_sheet_id` en cualquier tenant · membresía revocada en BD (sesión desactualizada): POST → 404 sin persistir, PATCH → 404, invalidate → 0 filas (RLS como barrera) · roles de solo lectura no escriben nada · tras un lote mixto de operaciones el cliente admin solo escribió `products.cost_sheet_id` · aserción estática: ni adaptadores ni contratos contienen `SUPABASE_SERVICE_ROLE_KEY`, `createClient(` ni `supabase-admin`, y la puerta usa la fábrica admin en un único helper con dos llamadas a `products`.

**Hallazgo de Codex (P2, #1919) resuelto:** si un producto tiene una FC activa registrada bajo OTRA tienda (dato huérfano que el viejo POST cross-tienda podía crear), RLS la oculta a la sesión, la puerta no la ve e intenta insertar → violación del índice único parcial → 500 y el producto quedaba sin poder guardarse. Ahora, antes de insertar, la puerta comprueba con el cliente admin si existe una FC activa oculta del producto y, en tal caso, la retira lógicamente (`deleted_at`) y crea la FC en la tienda real del producto. Es la segunda (y última) escritura privilegiada de la puerta, con la misma acotación: solo tras acreditar por sesión rol de escritura en la tienda y que el producto pertenece a ella; cuatro pruebas la fijan («reparación (Codex #1919)», «si la lectura de sesión falla NO se retira nada con admin», «una FC activa en la MISMA tienda nunca se retira con admin», «sin FC huérfana no hay escritura admin sobre product_cost_sheets») y la aserción estática verifica que la fábrica admin solo aparece en ese helper (4 usos: lectura y retirada de la huérfana, enlace y desenlace FK). **Segundo hallazgo de Codex (P2) resuelto:** la reparación solo procede si la consulta de sesión terminó sin error y la FC oculta pertenece a OTRA tienda (un fallo transitorio de lectura no debe interpretarse como «FC oculta» ni retirar una FC visible válida). El harness emula además el índice único parcial `idx_product_cost_sheets_unique_active`. **Tercer hallazgo de Codex (P2) resuelto:** en la desconexión, un UPDATE que RLS no aplica (0 filas sin error, p. ej. membresía degradada entre la lectura y la escritura) respondía éxito y desenlazaba con admin; ahora se comprueba que el UPDATE devolvió fila y, si no, 403 fail-closed sin desenlace.

Prueba existente actualizada: `src/__tests__/api/fc-invalidate.test.ts` («usa service role (getAdminClient) para bypass RLS» → «escribe con el cliente de SESIÓN (RLS) y ya no con service role»). Sin cambios en `fc-disconnect-hardening`, `fc-automation`, `useStoreEdit`, `inventario-gateway` (148/148 en verde).

## Fase 5 — Validación

**Controles locales:** tsc de la superficie F8 (tsconfig.mision-f8.json) 0 errores · eslint 0 en los ficheros cambiados · ci-gate-ts-checks (1-7) PASS · UI Supabase Direct Access Gate PASS (detector 78/78) · model:check OK (35 OI) · Vitest completo: 8.844 tests, 8.710 en verde, 39 fallos EXACTAMENTE en los 8 ficheros preexistentes de OI-031 (ninguno nuevo) · paridad 50/50 + adversariales 13/13 · fc-invalidate 5/5 (prueba actualizada a sesión) · fc-disconnect-hardening/fc-automation/useStoreEdit/inventario-gateway 148/148 · E2E aislada (CostproE2E): specs Playwright de la familia 20 en verde (9 + 11) y 9 omitidos por el spec; bateria API scripts/e2e/f8-fichas-costo-battery-e2e.mts 18/18 con RLS real (provisionRunEnv/teardownRunEnv) y data-hygiene-guard PASS net delta = 0; Playwright de la familia: primera corrida 9 en verde / 9 omitidos por el spec / 2 fallos medioambientales (binario chromium_headless_shell-1255 ausente, instalado despues); tras instalar el binario, la repeticion de esos 2 specs con el servidor de desarrollo ya caliente quedo en **11/11 verde** (3,6 min; teardown net delta 0). Nota de entorno: varios intentos intermedios cayeron por OOM del sandbox al compilar en frio la vista de inventario (memoria libre ~2,2 GB; el proceso anfitrion consume ~5 GB) — no atribuible al lote; se resolvio calentando `/` antes de la corrida.

**E2E aislada — detalle:** la corrida Playwright de `cost-sheet-flow`, `fc-vistazo-pdf`, `fc-template-picker` y `cost-engine` dejó el guard `data-hygiene-guard` en PASS (net delta 0). Una corrida abortada por el reinicio del servidor dejó 4 usuarios del run `E2E-20261229-2E6E7C`; se reconciliaron con `e2e/scripts/reconcile-orphan-runs.ts --run-id … --execute` (4/4 usuarios, tenant vacío) y el guard volvió a PASS.

## Fase 6 — Inventario antes / después (mismo método)

| Métrica | Antes | Después |
|---|---|---|
| Escritura directa en el handler (datos + solo auditoría) | 64 | 62 |
| · con service_role | 52 | 50 |
| service_role artesanal en la ruta | 151 | 149 |
| `SERVICE_ROLE_KEY` referenciado directo en la ruta | 22 | 21 |
| Fábrica admin en la ruta | 132 | 131 |
| Puertas de dominio | 99 | 101 |
| Rutas con service_role por cualquier vía | 221 | 221 |

Nota de método: el inventario atribuye privilegio por **módulo importado**, por lo que `/invalidate` queda marcado como puerta con privilegio encapsulado aunque su operación no use el cliente admin (comparte `service.ts` con el enlace FK). La población `service_role` no baja porque la puerta conserva la excepción documentada (OI-034).

## Fase 7 — Observaciones y pendientes

- OI-034 (P2): la política `products_tenant_update` + `tenant_id NULL` bloquea escrituras con sesión en `products`; afectará a toda migración futura que actualice productos. Requiere decisión del propietario (backfill o RPC).
- OI-035 (P3): Codex security review no se inicia en el repositorio.
- Siguiente lote propuesto: `stores` (6 escrituras directas + 2 de auditoría, 15 rutas con artefactos artesanales), revisando antes la RLS de `stores` y el efecto de `current_user_tenant_id()`. Después, el resto de la familia (generación de FC) y `fin/config`.
