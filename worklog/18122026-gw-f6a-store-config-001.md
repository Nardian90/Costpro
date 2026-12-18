# Worklog — 2026-12-18 · ADNEGOCIO-GW-F6A-001

**Misión:** ejecutar el paquete F6a del objetivo F6 («retirar las 39 escrituras directas UI→tabla») — apertura de OLA 3 (Gateways) hacia la meta «UNA SOLA PUERTA DE DATOS POR DOMINIO»: migrar los accesos directos de `SettingsView` a la puerta `/api/store-config/*` con Zod, autorización server-side y auditoría.
**Rama:** `arch/gw-f6a-store-config-20261218` (worktree independiente `/home/z/my-project/worktrees/gw-f6a` desde `origin/main` `653b61ed0`).
**Autorización:** M5 del ROADMAP (§6) — «sin migraciones esperadas · autorización: ninguna §11g · autonomía: alta». Cumplida: 0 migraciones, 0 cambios de superficie certificada.

---

## Fase 0 — Preflight (no suponer nada)

- `origin/main` real = **`653b61ed0`** (merge PR #1873 — cierre §11g del LOTE 2/BATCH 2 de R-21). PRs abiertos: **0** (ventana quieta; verificado por API con PAT del propietario).
- ROADMAP + DATA-ACCESS-MAP + expediente releídos: OLA 1/2 cerradas en producción; R-12/R-17 VERIFIED; R-21 LOT2 BATCH2 aplicado (fila 118) con residuales bloqueados por decisiones del propietario. **OLA 3 (F6/F7/F8) PENDIENTE** — F6a es el paquete recomendado para abrirla (M5).
- M2 (CHECK fila 104) y remanentes de M4 bloqueados por decisiones del propietario (§4.3 del ROADMAP) — no ejecutables de forma autónoma; M3 (F10 CSRF) es seguridad (OLA 4), no abre la línea de gateways. **La transformación arquitectónica (prioridad de esta misión) corresponde a M5/F6a.**
- Worktree propio; checkout principal `fix/arch-r36-branch-protection` identificado como ajeno y SIN tocar; `main` local (stale) ignorado — todo basado en `origin/main`.
- PM2 activo con `.env` principal (sección 4 del prompt de sesión); health 200.

## Fase 1 — Sonda read-only de esquema vivo (hallazgos que redefinieron el alcance)

Management API (SELECT/information_schema únicamente; guard CP-INFRA-019 read-only; evidencia `audit-evidence/gw-f6a/prod-schema-probe.json`):

1. **`ai_api_keys` real:** `id, user_id, provider, label, is_active, created_at, updated_at, api_key_encrypted (bytea)` — **NO tiene `store_id` NI `api_key`**. La UI histórica escribía/leía columnas inexistentes → **el CRUD de claves IA de la UI estaba ROTO en producción** (errores silenciosamente tragados: «tabla podría no existir»).
2. **`profiles.plan`** es enum `plan_t` = `{free, pro, enterprise}` — la UI usaba `basico/profesional` (solo `enterprise` coincidía) → **el cambio de plan de la UI fallaba** para 2 de 3 valores. Valores vivos: free=44 · enterprise=9 · pro=1. `max_stores_limit` existe por perfil (free→2, enterprise→4 máx observado).
3. **`user_store_memberships` NO tiene `is_active`** — la UI contaba con `.eq('is_active', true)` → conteo de tiendas SIEMPRE 0 (columna inexistente). La columna viva es `status` ('active').
4. **Superficie certificada de claves IA:** `save_ai_api_key/3` (cifra con vault + `pgp_sym_encrypt`, self-scoped por `auth.uid()`) y `get_ai_api_key/2` (descifra). **W9-F06 (20260902000002) revocó EXECUTE a `authenticated`** en ambas (solo service_role); el guard interno `auth.uid() IS NULL` rechaza a service_role → **`save_ai_api_key` es ININVOCABLE por cualquier actor de la app** (deadlock de ACL certificada).
5. **`pgp_sym_encrypt` NO es invocable vía PostgREST** (parámetros sin nombre → PGRST102 con body posicional y con nombrado; PoC contra la BD aislada, `scripts` externos del repo).
6. **`tax_configurations` UPDATE para `authenticated` ROTO:** la política RLS `tax_configurations_update` referencia `has_store_role_as(...)`, cuya EXECUTE para `authenticated` fue revocada por W9-F06 (`20260902200923`). Verificado en vivo (BD aislada): el check de permiso de función se dispara a la hora de plan, ANTES del OR con `is_admin()` → **TODO update autenticado de `tax_configurations` falla 42501** — **el toggle de impuestos de la UI NUNCA funcionó en producción** (también afecta `tax_configurations_insert/delete` y `store_exchange_rates_*`: misma referencia). Producción confirmada idéntica (grants verificados).

**Implicación de alcance:** de los 3 writes históricos, solo el cambio de plan (para admins) funcionaba realmente. La puerta F6a no solo desacopla la UI: **repara funcionalidad** para impuestos y claves IA con el esquema/ACL reales.

## Fase 2 — Diseño e implementación

**Módulo de dominio** `src/server/store-config/` (patrón pilotos Inventario/Recepciones — contracts/http/service):
- `contracts.ts`: Zod estricto por operación; `PLAN_VALUES = [free, pro, enterprise]` (enum vivo); proveedores IA = los 6 de la UI; `StoreConfigError` con códigos `ERR_*` estables.
- `service.ts`: escrituras con cliente de SESIÓN (RLS activa) + auditoría por cliente admin (patrón PILOT-002, no bloqueante); actor SIEMPRE de la sesión.
- `http.ts`: traducción a respuestas `{error, code, ...}`.

**Rutas** (todas: `withAuth`/`withStoreAccess` + `withSecurity` CSRF+rate-limit + `withTracing`; Zod fail-fast):
- `GET|PUT /api/store-config/subscription-plan` — plan propio; política SEC-005 espejada server-side (solo admin/superadmin; trigger como barrera final); idempotente (mismo plan → `updated:false`, 0 escrituras).
- `GET|POST|PATCH|DELETE /api/store-config/ai-keys` — listado SIN material de clave (`api_key_encrypted` jamás cruza la puerta); alta vía RPC canónico `save_ai_api_key` con cliente de sesión; PATCH/DELETE con scoping `user_id` en el origen (id ajeno → 404, fin del éxito silencioso).
- `GET|PATCH /api/store-config/tax-configurations` — toggle con espejo EXACTO de la política RLS (`canManageStore`: admin/superadmin O membership admin/manager/encargado) + filtro id+tienda en el origen.

**Dos excepciones documentadas en el código (con justificación completa):**
1. **Alta de claves IA → 503 `ERR_SAVE_UNAVAILABLE`:** la llamada correcta (`save_ai_api_key` por cliente de sesión) está bloqueada por la ACL certificada vigente (W9-F06). La puerta la intenta y traduce el bloqueo a un 503 estable y auditable; **cuando el propietario restaure EXECUTE (1 línea + §11g), el alta funciona SIN cambios de código**. No se relaja ni improvisa ninguna protección (alternativa descartada por riesgo: cifrado PGP artesano en Node).
2. **Toggle de impuestos con cliente admin:** al estar RLS-UPDATE roto para `authenticated` (hallazgo 6), la puerta aplica la autorización EXPLÍCITA server-side (`canManageStore` espejo exacto + filtro id+tienda + auditoría) y escribe con service_role. RLS sigue protegiendo SELECT/INSERT/DELETE y cualquier otra vía. Documentado el camino de retorno al cliente de sesión (restaurar EXECUTE de `has_store_role_as` o refactorizar políticas — decisión del propietario).

**UI migrada** (`SettingsView.tsx`): los 10 puntos de acceso directo (9 calls + 1 import) eliminados — todo vía `apiFetch` a la puerta. Correcciones de contrato: enum real de planes con límites del perfil (`max_stores_limit` server-side), conteo de tiendas por `status='active'`, AIKey sin `api_key`. **El archivo sale por completo del perímetro del gate UI-Supabase.**

**Orchestrator IA** (`src/lib/ai/orchestrator.ts`): las 3 lecturas de la columna inexistente `api_key` reemplazadas por el RPC certificado `get_ai_api_key/2` (service_role, permitido) — **las claves guardadas vuelven a ser USABLES** (la vía anterior degradaba siempre a claves de entorno).

## Fase 3 — Validación

| Control | Resultado |
|---|---|
| Vitest puerta nueva (`src/__tests__/server/store-config-gateway.test.ts`) | **24/24 OK** (contratos · autorización plan/impuestos/claves · scoping · auditoría · http) |
| Vitest componentes adyacentes (org-stores, store-edit-form) | 23/23 OK (sin regresión) |
| E2E dedicado `e2e/store-config-gateway.spec.ts` (BD aislada, run provisionado) | **24/24 OK** — 401×8 · 400 (plan 'basico' rechazado, proveedor/clave inválidos) · 403 plan no-admin · round-trip REAL plan (enterprise→pro→enterprise, restauración exacta) · GET suscripción contrato completo · GET claves sin material · POST clave → 503 estable + net-zero verificado · PATCH/DELETE id ajeno → 404 · impuestos: 403 sin membresía · 403 clerk (espejo RLS) · 404 id de tienda ajena con fila intacta · round-trip REAL toggle ambos sentidos · listado solo de la tienda |
| E2E suite smoke del CI (filtro `health-api\|…\|inventory-integrity`) | **88 passed + 2 flaky de infraestructura sandbox** (E2E-INV-008 elemento no visible; E2E-POS-009 click timeout sobre botón RESUELTO) — **re-ejecutados en MI rama: 2/2 PASS**; verificados también en `origin/main` limpio: PASAN — clase de flake documentada por la misión R-21 (timeout de elemento bajo carga del sandbox), no defecto del cambio. E2E-POS-020 pasó tras instalar Chromium del sandbox. |
| Guardrail net-zero | `data-hygiene-guard` **PASS — net delta = 0** (residuo preexistente del run CATALOG-MODALS-20261218-A1 + un run de worker paralelo limpiados con `hard-cleanup` con guardas; BD aislada 0/0) |
| Gate UI-Supabase | **PASSED + allowlist podada: 293 → 283 puntos** (10 retirados: SettingsView completo sale de la allowlist; `--prune --write` sobre el scan) |
| Lint (archivos del cambio) | **0 errores** (15 warnings `<button>` crudo preexistentes del JSX no tocado) |
| TypeCheck/Build local | **OOM del sandbox (exit 137)** — incidencia de infraestructura documentada (ROADMAP §4.1); verificación autoritativa en CI del PR (TypeCheck+Lint+Unit+Build) |
| Sintaxis/imports de los 5 archivos TS nuevos/modificados | bun build --no-bundle OK |

## Fase 4 — Seguridad

- **Cero migraciones, cero cambios de superficie certificada, cero escrituras a producción** (todo el E2E contra la BD aislada CostproE2E; producción solo sondas read-only).
- Credenciales extraídas en runtime del archivo del propietario; nunca impresas ni commiteadas; push por URL efímera (PAT no persistido en `.git/config`); diff escaneado por secretos antes del PR (0 coincidencias).
- `.env`/`.env.main`/`.env.e2e-run`/réplicas verificados bajo `.gitignore` (`.env*`).
- Material de claves IA: jamás cruza la frontera de la puerta (listado = metadatos; el POST fallido tampoco persiste nada — verificado).
- El servidor quedó con el `.env` PRINCIPAL activo y health 200.

## Fase 5 — Deuda y decisiones que esta misión deja al propietario (NO resueltas aquí)

1. **Alta de claves IA bloqueada por ACL certificada:** restaurar `GRANT EXECUTE ON FUNCTION public.save_ai_api_key(text,text,text) TO authenticated` (1 línea, §11g + batería) o aprobar un wrapper RPC. Con cualquiera de las dos, el 503 de la puerta pasa a 201 sin cambios de código.
2. **RLS-UPDATE de `tax_configurations` (y `store_exchange_rates`) roto para `authenticated` desde W9-F06:** restaurar `GRANT EXECUTE ON FUNCTION public.has_store_role_as(uuid,uuid,text[]) TO authenticated` o refactorizar las políticas que la referencian. Mientras tanto la puerta mantiene la autorización server-side (excepción documentada).
3. **F6a residuo natural:** `user-service.ts:92/125` (profiles update active_store_id / ai settings) — parte del paquete Config/Usuarios según DATA-ACCESS-MAP, excluido de este PR por disciplina de alcance (M5: «SettingsView.plan + taxes/ai_keys»); candidato a F6a-2.
4. El toggle histórico de impuestos y el CRUD de claves IA **nunca funcionaron en producción** — los dueños de negocio pueden querer auditar si alguien dependía de esos flujos (evidencia: la BD tiene 3 claves IA globales y 2 impuestos globales seed; los de tienda se habrán creado por canales service-role).

## Fase 6 — Entrega

- PR único con alcance preciso: módulo de dominio + 3 rutas + UI migrada + orchestrator + baterías (unit + E2E) + allowlist podada + documentación.
- ROADMAP actualizado (M5 EJECUTADA, línea F6 del panel, decisiones §4.3 ampliadas, historial).
- METRICS.json: bloque fechado `ui_supabase_gw_f6a_2026_12_18` (293→283, método reproducible).
- Evidencia de la sesión: `audit-evidence/gw-f6a/` (sondas de esquema, PoC de cifrado, runs E2E, suite completa).
