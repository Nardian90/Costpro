# Worklog — 2026-12-19 · ADNEGOCIO-GW-F6C-001

**Misión:** ejecutar el paquete **F6c (Mensajería)** del objetivo F6 («retirar las 39 escrituras directas UI→tabla») dentro de OLA 3 (Gateways), hacia la meta «UNA SOLA PUERTA DE DATOS POR DOMINIO»: migrar los consumidores de mensajería a las puertas existentes del dominio, retirar los accesos paralelos y clasificar las 12 vistas espejo del inventario.
**Rama:** `arch/gw-f6c-mensajeria-20261219` (worktree independiente `/home/z/my-project/costpro-f6c` desde `origin/main` `88cc38c16`).
**Autorización:** continuación de OLA 3 según ROADMAP («Recomendación actualizada 2026-12-19, tras ejecutar M6/F6b: continuar OLA 3 con F6c — no exige decisiones del propietario ni §11g»). Cumplida: 0 migraciones, 0 §11g, 0 cambios de superficie certificada.

---

## Fase 0 — Preflight (no suponer nada)

- `origin/main` real = **`88cc38c16`** (merge PR #1881 — responsive modal Nueva Orden de Compra, ADNEGOCIO-PO-CREATE-MODAL-PILOT-001, ajeno a F6; **NO** `c59ef38fa` como presumía el enunciado: ese era el merge del cierre documental de F6b y main avanzó después con el PR responsive). PRs abiertos: **0** (verificado por API con PAT del propietario). F6b verificado integrado: PR #1879 merge `bb209a272a` + cierre PR #1880 merge `c59ef38fa` (ancestros de main).
- Worktree propio desde `origin/main`; checkout principal identificado como ajeno (R36 `fix/arch-r36-branch-protection` con cambios sin commitear + 2 commits locales no publicados) y SIN tocar; `main` local (stale) ignorado.
- ROADMAP releído: F6a y F6b COMPLETADAS EN CÓDIGO; recomendación vigente = continuar con F6c (paquete Mensajería). F6c confirmado como siguiente misión válida: el único merge posterior a F6b fue el responsive del piloto PO (sin impacto en gateways).
- Documentos utilizados: ROADMAP.md · DATA-ACCESS-MAP.md (§2 escrituras, §5 duplicación) · TECHNICAL-DEBT.md (§3 espejo 5.180 líneas) · INVENTARIO-ARQUITECTURA.md · worklogs F6a/F6b · B-4-frontend-deuda.md (las 5+1 vistas ×2).
- PM2 reactivado desde ESTE worktree; `.env` principal (sección 4 del prompt) escrito; health 200.

## Fase 1 — Inventario F6c (paquete Mensajería)

**Escrituras directas UI→tabla del paquete: 3 sitios en 3 archivos** (coincide con DATA-ACCESS-MAP §2):

| # | Consumidor | Operación | Tabla |
|---|---|---|---|
| 1 | `WhatsAppConversationsView.tsx:130-135` | update `read_receipt=true` (incoming no leídos del contacto) | `whatsapp_messages` |
| 2 | `TelegramConversationsView.tsx:140-145` | update `read_receipt=true` (espejo exacto) | `telegram_messages` |
| 3 | `WhatsAppConfigView.tsx:88-90` | upsert `{...config, store_id}` onConflict store_id (¡fila COMPLETA leída antes!) | `whatsapp_configs` |

**Lecturas directas de los mismos flujos** (la puerta ya las ofrecía o debía ofrecerlas): lista de conversaciones + último mensaje + count unread + mensajes del chat (WA ×4) · mensajes del chat (TG ×1) · config (WA ×1).

### Clasificación de las 12 vistas espejo (inventario B-4 §3: «mismas 5+1 vistas ×2 = 5.180 líneas»)

| # | Vista | Acceso a datos antes de F6c | Tratamiento |
|---|---|---|---|
| 1 | `WhatsAppConfigView` (349) | upsert directo + 1 lectura directa + 3 fetch a puertas SIN Authorization | **MIGRADA a la puerta** (GET/PUT `/api/whatsapp/config`) + Bearer |
| 2 | `WhatsAppConversationsView` (432) | 1 escritura + 4 lecturas directas + send sin Authorization | **MIGRADA a la puerta** (GET/GET/PATCH `/api/whatsapp/conversations`) + Bearer |
| 3 | `TelegramConversationsView` (407) | 1 escritura + 1 lectura directa (conversaciones ya por puerta) | **MIGRADA a la puerta** (GET contact_id + PATCH `/api/telegram/conversations`) |
| 4 | `WhatsAppDashboardView` (310) | 2 fetch a puertas SIN Authorization (métricas + test-bot) | Ya centralizada — **reparado header 401** |
| 5 | `WhatsAppGroupView` (237) | 1 fetch a puerta SIN Authorization (+ import muerto de supabase) | Ya centralizada — **reparado header 401** + import retirado |
| 6 | `WhatsAppInvitationsView` (287) | 4 fetch a puertas SIN Authorization (+ import muerto) | Ya centralizada — **reparado header 401** + import retirado |
| 7 | `TelegramConfigView` (1061) | 9 fetch con Authorization | Ya centralizada — sin cambios |
| 8 | `TelegramDashboardView` (264) | 2 fetch con Authorization | Ya centralizada — sin cambios |
| 9 | `TelegramGroupView` (171) | 1 fetch con Authorization | Ya centralizada — sin cambios |
| 10 | `TelegramInvitationsView` (274) | 4 fetch con Authorization | Ya centralizada — sin cambios |
| 11 | `WhatsAppHubView` (132) | ninguno (solo navegación) | Sin cambios |
| 12 | `TelegramHubView` (122, vive en carpeta whatsapp/) | ninguno | Sin cambios |

La **duplicación estructural** (canal WhatsApp vs Telegram como espejos) es deuda **F13**, fuera de F6c — no se consolidó ni eliminó ninguna vista.

### Hallazgos del inventario (verificados con evidencia)

1. **La ruta `GET /api/whatsapp/conversations` estaba ROTA en producción** (H-08 del mapa): usaba el cliente anónimo del servidor (`supabase` de supabaseClient) → `auth.uid()` NULL → RLS devuelve 0 filas. Sin consumidores UI (solo tests con mocks, que por eso nunca lo detectaron): la vista WhatsApp leía directo desde el navegador. La ruta espejo de Telegram usa `getSupabaseAdminSafe()` y funcionaba.
2. **Las 5 vistas WhatsApp espejo llamaban a sus puertas SIN `Authorization: Bearer`** → 401 silencioso en TODAS sus operaciones por puerta (los `catch {}` lo ocultaban como estado vacío). Únicamente `WhatsAppAutoPublishSection` (sección auxiliar) enviaba el header. `getServerSession` SOLO acepta el header Bearer (fallback de cookie eliminado por SEC-024). Las 5 vistas Telegram espejo sí lo envían — el espejo se reparó en Telegram pero no en WhatsApp.
3. **`session_data` (creds de sesión Baileys del bot) viajaba al cliente**: la lectura directa de la vista hacía `select('*')` sobre `whatsapp_configs` (RLS de SELECT permite a cualquier miembro activo) y la puerta GET también.
4. **El upsert directo de la vista reescribía la fila COMPLETA** (incl. `session_data`, `connection_status`, `phone_number`, `last_connected_at`, `id`, `created_at` leídos al cargar): un «Guardar configuración» podía pisar la sesión del bot con datos obsoletos si el bot se conectó en el interín.
5. Limitaciones del PostgREST del proyecto (verificadas contra la BD aislada con script de diagnóstico): no reporta count en updates (Content-Range ausente) y no soporta la sintaxis de exclusión de columnas (`*,-col` falla el parseo).

## Fase 2 — Diseño (reutilización de puertas, sin canales nuevos)

**Decisión arquitectónica:** las 3 escrituras corresponden a puertas del dominio que YA EXISTÍAN — no se crea ningún canal nuevo (regla «una sola puerta de datos por dominio»):

- **`GET/PATCH /api/whatsapp/conversations`** (puerta existente): el GET lista ya existía (se REPARA su cliente anon→admin, hallazgo 1 — sin consumidores UI previos, contrato de respuesta intacto); el GET `?contact_id` ya existía (se ajusta a columnas de UI, sin `raw` JSONB del webhook); se añade **PATCH** (acción nueva en la puerta existente) para el marcado de leídos — el único hueco real del contrato.
- **`GET/PATCH /api/telegram/conversations`** (puerta existente, «espejo de whatsapp/conversations» según su propio docstring): se añade GET `?contact_id` (espejo del contrato WhatsApp ya existente, con `media_type`/`caption` de la Fase T9) y **PATCH** con contrato idéntico al de WhatsApp (mismo dominio, canales espejo).
- **`GET/PUT /api/whatsapp/config`** (puerta existente y correcta, ya consumida por `WhatsAppAutoPublishSection`): la vista pasa a consumirla; el GET se endurece con select explícito de columnas públicas (sin `session_data`); el PUT gana fail-fast explícito (PUT sin campos → 400 en vez de 500 de PostgREST), respuesta reducida a `id` (antes devolvía la fila completa incl. session_data) y **auditoría server-side** `whatsapp_config_updated` con actor de sesión (patrón `auditSafe` de la puerta F6a — solo nombres de campo, sin valores del negocio).

**Contratos de las acciones nuevas (PATCH ×2, idéntico en ambos canales):** `{ store_id: uuid, contact_id: uuid }` → `{ data: { updated: N } }`. Autorización server-side: `withAuth` + `validateOrigin` (CSRF) + rate limit 30/min por usuario + `canManageStore` (403, mismo nivel que el resto de la puerta y que RLS write) + scoping de recurso (contacto pertenece a la tienda → 404 `ERR_NOT_FOUND` si ajeno/inexistente, contrato F6b — fin del éxito silencioso del update directo, que RLS filtraba sin avisar). Update con `store_id`+`contact_id`+`direction='incoming'`+`read_receipt=false` en el origen. No se audita read_receipt (baja criticidad, alta frecuencia — 1 por apertura de chat; documentado); la auditoría del dominio vive en las operaciones de configuración.

**Migración de consumidores (3 vistas migradas + 3 reparadas):**
1. `WhatsAppConversationsView`: lista → GET puerta; mensajes del chat → GET `?contact_id` puerta; marcado → PATCH puerta; `send` → mismo fetch con Bearer (repara el 401 del hallazgo 2). Import de supabase retirado — el archivo sale del perímetro del gate.
2. `TelegramConversationsView`: mensajes del chat → GET `?contact_id` puerta + PATCH puerta (la lista ya usaba la puerta). Import retirado — sale del gate.
3. `WhatsAppConfigView`: lectura → GET puerta; guardado → PUT con **SOLO los campos del formulario** (allowlist `CONFIG_FORM_FIELDS` de 10 campos — jamás spread de la fila completa); status/connect/disconnect → con Bearer (repara 401). Import retirado — sale del gate.
4. `WhatsAppDashboardView` / `WhatsAppGroupView` / `WhatsAppInvitationsView`: ya centralizadas; se repara el header Authorization (2+1+4 fetch) y se retiran 2 imports muertos de supabase.

**Retirada de lo obsoleto:** 6 imports de `supabaseClient` eliminados (3 vistas migradas + 2 con import muerto + 0 cambios en Telegram ya limpias). Allowlist podada con `--prune --write`: **348 → 334 puntos autorizados** (−14: WhatsAppConfigView 3, WhatsAppConversationsView 6, TelegramConversationsView 3, WhatsAppGroupView 1, WhatsAppInvitationsView 1). Las 12 vistas de mensajería quedan sin NINGÚN acceso Supabase.

## Fase 3 — Validación

| Control | Resultado |
|---|---|
| Baseline pre-cambio | gate UI-Supabase PASSED (277 pts/101 archs en el árbol tras el cambio, medido antes del prune) |
| Vitest batería nueva `messaging-f6c-gateway.test.ts` (integración de puertas) | **13/13 OK** — PATCH WA/TG: 400 (uuid/body) · 403 (clerk/sin membresía) · 404 (contacto ajeno, code ERR_NOT_FOUND) · 200 con scoping exacto del update (store_id+contact_id+direction+read_receipt) y recuento; GET contact_id: 404 ajeno + columnas sin `raw`; GET config: select sin session_data; PUT config: auditoría con actor + 400 PUT vacío + 403 |
| Vitest batería nueva `messaging-f6c-decoupling.test.ts` (invariantes UI) | **10/10 OK** — 12/12 vistas sin supabaseClient NI escrituras; llamadas exactas a las puertas; payload del PUT solo campos del formulario (nunca session_data/connection_status/phone_number); Authorization en todas las llamadas WA (2+1+4); las puertas concentran canManageStore+scoping+validateOrigin+rateLimit |
| Vitest suites existentes de mensajería | **153/153 OK** — whatsapp-module 38 · telegram-module 29 · telegram-multimedia 19 · whatsapp-module-mock 61 · whatsapp-realtime 6 (los cambios de rutas no rompieron nada) |
| E2E BD aislada `messaging-gateway.spec.ts` (nuevo, incluido en el filtro del CI) | **17/17 OK** — 401 ×6 · 400 ×3 · 403 ×3 (clerk) · 404 contacto de tienda B con store_id=A y el mensaje ajeno intacto · round-trips REALES de read_receipt en ambos canales (siembra determinista: 1 leído + 1 pendiente + 1 saliente → PATCH actualiza exactamente 1 → verificación persistida por service-role → restauración exacta) · config: GET nunca expone session_data (verificado con secreto sembrado), PUT solo campos del contrato y el secreto persistido queda INTACTO, restauración del estado original · aislamiento de listado por tienda |
| E2E smoke ampliado (filtro del CI + baterías de regresión adyacentes) | **191 passed** + 4 fallos de ENTORNO clasificados con evidencia (el navegador headless de Chromium faltaba en el sandbox al inicio de la corrida — los 4 eran tests UI: E2E-INV-008, E2E-POS-009, E2E-POS-020, warehouse C1; re-ejecutados individualmente con el navegador instalado: **4/4 PASSED**, mismo código — mismo fenómeno documentado en F6b/F6a de limitaciones del sandbox) |
| Guardrail residuos | `data-hygiene-guard` **PASS — net delta = 0** en TODAS las corridas (teardown del run + verificación standalone final) |
| Gate UI-Supabase | **PASSED** tras la migración + allowlist podada **348 → 334** (el gate detectó las 5 vistas como retirables) |
| Lint (archivos del cambio) | **0 errores** (4 warnings `<button>` crudo preexistentes del JSX no tocado — idéntico al baseline F6b) |
| TypeCheck local | **OOM del sandbox** (tsc exit 137 con heap 6 GB — fenómeno documentado ROADMAP §4.1, igual que F6a/F6b) — verificación autoritativa en CI del PR |
| Diagnóstico PostgREST | Script de una vía contra la BD aislada (read-only + filas sembradas por sí mismo, limpiadas en finally) para verificar las limitaciones 5 del inventario — evidencia del diseño del recuento por filas devueltas y del select explícito |

## Fase 4 — Seguridad

- **Cero migraciones, cero §11g, cero escrituras a producción** (E2E solo contra BD aislada CostproE2E, guard fail-closed; producción intacta).
- Las escrituras migradas GANAN controles: antes dependían solo de RLS de sesión desde el navegador (y el upsert pisaba la fila completa); ahora exigen membresía de gestión (canManageStore) + Zod + scoping id+tienda en el origen + rate limit + CSRF de origen + 404 explícito para recurso ajeno; el cambio de configuración del bot queda AUDITADO server-side con actor de sesión (antes sin rastro).
- **El secreto de sesión del bot (`session_data`) deja de viajar al cliente**: ni en el GET de la config (select explícito de columnas públicas), ni en la respuesta del PUT (solo `id`), ni en la vista (ya no lee directo). La columna nunca se acepta en el contrato de entrada.
- El PATCH reemplaza un update que podía ejecutar cualquier miembro autenticado con sesión Supabase válida según RLS (admin/manager) sin rate limit ni verificación del recurso: ahora la puerta valida identidad (Bearer), pertenencia del contacto a la tienda y frecuencia.
- Credenciales extraídas en runtime del archivo del propietario; nunca impresas ni commiteadas; push por URL efímera; diff escaneado por secretos antes del PR. `.env*` bajo `.gitignore` (verificado, incluidas las variantes E2E).
- Servidor quedado con `.env` PRINCIPAL activo y health 200 (restaurado tras el E2E con verificación).

## Fase 5 — Deuda y residuos que F6c deja (NO resueltos aquí)

1. **F6d Caja** — `cash-service.ts:24/40` (`cash_closures` insert/update) → siguiente paquete del roadmap.
2. **F6e pick3** — 19 escrituras, módulo huérfano (H-22): exige decisión de producto previa.
3. **F6a-2** — `user-service.ts:92/125` (profiles update), excluido del alcance F6a por disciplina.
4. **F13** — duplicación estructural del espejo WhatsApp/Telegram (12 vistas, 5.180 líneas): las 12 quedan CLASIFICADAS en este worklog; la consolidación es F13, no F6c.
5. Rutas `whatsapp` restantes con cliente anon (H-08): `metrics`, `group`, `invitations` (+import) — SOLO lectura por canales del dominio; su reparación completa exige revisar cada contrato (sus consumers ahora funcionan al enviar Bearer); documentadas para F6d/F13 según correspondencia de dominio del roadmap.
6. Lecturas declaradas del resto de la allowlist (334 puntos, deuda decreciente, excepción legítima del gate).
7. Decisiones del propietario abiertas (sin reabrir): §4.3.9 (EXECUTE save_ai_api_key) · §4.3.10 (EXECUTE has_store_role_as) · M2 (CHECK fila 104) · R-13/R-28/R-35.

## Fase 6 — Entrega

- PR **#1882** (rama `arch/gw-f6c-mensajeria-20261219`, base `origin/main` `88cc38c16`): código 11 archivos + workflow E2E (filtro con `messaging-gateway`) + allowlist podada + 2 baterías nuevas (23 tests) + spec E2E (17 tests).
- ROADMAP actualizado (línea F6 del panel, §3.4, M7 ejecutada, recomendación → F6d, historial) y METRICS.json (`estado_gw_f6c_2026_12_19`).

## Fase 7 — Integración y verificación (cierre)

- **Merge: `a81a66ba1`** (merge normal, sin squash; main `88cc38c16` → `a81a66ba1`; `main` no avanzó durante la ventana de checks — 0 PRs concurrentes). Rama de código: `arch/gw-f6c-mensajeria-20261219` (head `31fca8a97` = fix de test del flake horario; commit de características `fae4d72cf`).
- Checks del PR (head `31fca8a97`): **8/8 SUCCESS** — TypeCheck+Lint+Unit+Build · Unit & Integration · UI Supabase Direct Access Gate · TypeScript Security · Security Audit · Allowlist Review · E2E Aislado (project, incluye la batería nueva `messaging-gateway` en el filtro del workflow) · Vercel Preview.
- **Incidentes CI resueltos (clasificados con evidencia):**
  1. Fallo 1º de ambos jobs de tests (runs del head `fae4d72cf`): `transfers-gateway-routes.test.ts > 'operation_date válida (hoy)'` → 422 esperando 200. **Causa raíz (determinística por hora, no regresión del cambio)**: el helper `isoDay` del test usaba el día **UTC** (`toISOString`) mientras la ruta valida contra `todayBusinessDay()` (día de negocio **Habana**, autoridad versionada IANA 2026f). Entre las 00:00 y las 05:00 UTC Habana sigue en el día civil anterior → «hoy» UTC es futuro para el negocio → 422 `ERR_FUTURE_OPERATION_DATE` en el caso válido. El PR corrió a las 00:43–00:50 UTC (dentro de la ventana); los CIs de F6a/F6b corrieron a las 12–19 UTC (fuera). Clase de flake documentada en `worklog/04122026-arquitectura-003.md` (divergencia de autoridades temporales). **Fix mínimo de fidelidad del test** (commit `31fca8a97`): `isoDay` ahora habla la MISMA autoridad del sistema (`todayBusinessDay`); el PRODUCTO no se tocó. 18/18 OK local y en CI.
  2. Fallo 2º del job TypeCheck+Lint+Unit+Build: gate CP-BRA-001 — la sección de reglas del PR llevaba encabezado con nivel `###` en vez del título exacto `## Reglas de negocio afectadas (CP-BRA-001)` de la plantilla, y el texto descriptivo contenía «POS-009» (id de test E2E) que el gate parseó como id de regla de catálogo inexistente. Corregido el body del PR (título exacto + descripción sin ids espurios); jobs re-ejecutados → SUCCESS. El manifiesto y la integridad del catálogo pasaron desde el primer intento.
- **CI post-merge sobre `a81a66ba1`: 6/6 SUCCESS** (TypeCheck+Lint+Unit+Build · Unit & Integration · UI Supabase Gate · TypeScript Security · Security Audit · Allowlist Review) — confirma que el OOM de tsc era limitación del sandbox, no del código.
- F6c queda **COMPLETADA EN CÓDIGO** con integración y verificación sobre `main` actualizado (`a81a66ba1`).
