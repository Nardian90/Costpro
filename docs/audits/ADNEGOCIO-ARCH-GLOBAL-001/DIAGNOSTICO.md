# ADNEGOCIO-ARCH-GLOBAL-001 — Diagnóstico de auditoría arquitectónica global

**Misión:** Cierre PTXXX-001 (Bloque A) + auditoría integral post PILOT-010/PTXXX-001 (Bloque B).
**Fecha:** 2026-12-09. **Rama:** `audit/architecture-global-001-20261209` desde `main e11b5257e8b36d5f74210d0f140ca97229dfcbb6`.
**Modalidad:** Auditoría forense de solo lectura. Sin cambios funcionales, sin DDL, sin modificaciones de reglas de negocio.
**Regla aplicada:** primero verificar; después concluir. Todo hallazgo cita evidencia reproducible.

---

## 1. Pregunta central y respuesta

> **¿Qué tan cerca está ADNegocio de tener una arquitectura consistente, segura, mantenible y escalable, con una sola puerta de datos por dominio?**

**Respuesta fundamentada:** ADNegocio tiene una arquitectura **híbrida en transición avanzada pero incompleta**. El patrón objetivo (una puerta de datos por dominio: ruta API con auth de sesión + validación + servicio/RPC) existe y es el camino dominante — 216 escrituras HTTP del frontend van por gateways `/api/*` (100% de ellas; reconteo v2 reproducible, evidence/reconteo-escrituras-v2.mjs), el 100% de las escrituras offline pasan por `/api/sync/batch` con idempotencia, y 9 dominios ya tienen servicio canónico en `src/server/*`. La tendencia es medible y positiva: el acceso directo UI→Supabase bajó de 438 a 293 puntos (−33%) con PILOT-010. Sin embargo:

1. **7 de 14 dominios** aún no tienen servicio de dominio (finanzas, producción, transferencias, devoluciones, reportes, CxC/CxP-parcial, sync) y su lógica vive en rutas de hasta 775 líneas.
2. **Persisten 39 escrituras directas UI→tabla** en 14 archivos, reclasificadas en 6 categorías con evidencia RLS/grants por tabla. **Actualización 2026-12-10 (ARCH-SEC-F1+F2-001, dictamen Caso A):** la escritura de `profiles.plan` quedó verificada como NO explotable (trigger SEC-005 vigente: rechazo efectivo `42501 COSTPRO_GUARD` demostrado en CostproE2E — `docs/audits/ADNEGOCIO-ARCH-SEC-F1-F2-001/H05-SEC005-VERIFICATION.md`); H-05 completo pasa a P2 como deuda funcional/arquitectónica (las 39 tampoco permiten escritura cross-tenant conforme a su RLS real).
3. **67 de 326 rutas escriben directo a ~40 tablas** (≈51 con service-role): son gateways en nombre, pero no en arquitectura — la autorización vive solo en el handler.
4. La seguridad del perímetro es alta (RLS 187/187 tablas, auth en 323/326 rutas, 413/413 SD con search_path), pero quedan **2 BOLA de lectura cross-store confirmados** y **1 fuga de aislamiento empírica** (idempotency_registry).
5. La **BD aislada E2E no es fiel** a producción en 9 funciones de autorización de nómina y 13 funciones contables §11g en drift (10 de cuerpo + 3 solo-E2E) — el sistema de certificación que protege los despliegues tiene un punto ciego.

En síntesis: la arquitectura está a mitad del camino entre "cada ruta hace lo suyo" y "una puerta por dominio". La dirección es correcta, la velocidad de adopción del patrón piloto es buena (7 dominios en ~2 meses), y la deuda está concentrada y catalogable — no difusa.

## 2. Cierre de PTXXX-001 (Bloque A) — veredicto

**CERTIFICADO COMPLETO.** Detalle en `docs/audits/ADNEGOCIO-PTXXX-POSTGREST-REMEDIATION/DIAGNOSTICO.md` §7.1 (actualizado en esta misión). Resumen:

| Aspecto | Estado | Evidencia |
|---|---|---|
| PR #1811 fusionado | SÍ | merge `450eb1017` (2026-12-09T16:07:20Z), CI 8/8 |
| Migraciones aplicadas prod | SÍ | ledger filas 98/99/100 §11g (shas f1ca8513/ff03b93e/48fb3509) |
| 26 cláusulas PTxxx retiradas | SÍ | pg_proc prod: 0 ejecutables (verificación 2026-12-09, evidence/bloqueA-funciones-prod.json 16:35 UTC) |
| Contrato HTTP 502→400 | SÍ | sonda prod post-fix: 400 `P0001`/`ERR_UNAUTHORIZED` |
| ERR_*/ACL/SD/search_path intactos | SÍ | verificación post-§11g (evidence/verificacion-post11g-funciones-prod.json) |
| create_sale_v2 productiva /36 | SÍ | firma verificada (NO /37) |
| Guard CI anti-PTxxx | SÍ | test permanente ≥20261208000000 |
| Surface re-certificado | SÍ | 236 funciones, 0 divergencias, entradas allowlist retiradas (commiteado en esta misión) |
| Residuales | Documentados | D1 (PT001 código muerto), D2 (R-08 sin PR, guard activo), CxC 20261201130000 pendiente §11g |

**Nota de continuidad:** el retiro de entradas del allowlist + re-export del surface quedaron sin commitear al reciclarse el sandbox en la sesión 3 de PTXXX-001; esta misión los verificó contra producción (re-export fresco idéntico byte a byte) y los publicó.

## 3. Hallazgos de seguridad (clasificación §6 del encargo)

### P0 — ninguno confirmado
No se encontró ninguna vulnerabilidad crítica (RCE, fuga masiva, destrucción de datos). Se verificaron y descartaron falsos positivos con evidencia: la sonda anónima inicial (16/16 tablas HTTP 200) resultó **0 filas** para anon — RLS filtra correctamente; los grants de escritura a anon (60) son residuales pero bloqueados por RLS en todas las tablas probadas.

### P1 — 3 hallazgos

> **Reclasificación 2026-12-10 (ADNEGOCIO-ARCH-SEC-F1+F2-001):** H-05 pasó de P1 a P2 (deuda funcional/arquitectónica) tras verificar que el trigger SEC-005 bloquea efectivamente la elevación de `profiles.plan` (dictamen Caso A con evidencia estructural en producción y efectiva en CostproE2E: `docs/audits/ADNEGOCIO-ARCH-SEC-F1-F2-001/H05-SEC005-VERIFICATION.md`).
>
> **REMEDIADOS 2026-12-10 (ADNEGOCIO-ARCH-SEC-F1+F2-001, PR sin fusionar):** H-01 (BOLA ×2 — cierre verificado E2E con 403 reproducible cross-store) y H-02 (idempotency_registry — migración 20261210120000 aplicada a producción bajo CP-INFRA-019, ledger fila 102; authenticated/anon denegados, service_role y anti-replay intactos). Veredicto y evidencia: `docs/audits/ADNEGOCIO-ARCH-SEC-F1-F2-001/DIAGNOSTICO.md`. P1 restante: H-04.

**H-01 · BOLA cross-store de lectura en 2 rutas API (verificado por inspección de código de primera mano) — REMEDIADO 2026-12-10, ver F1-BOLA-REMEDIATION.md**
`src/app/api/inventory/estructura-costo/route.ts` (storeId de `searchParams` l.27 + `getSupabaseAdminSafe()` l.35 + 5 queries directas sin check de membresía) y `src/app/api/received-services/analysis/route.ts` (storeId del cliente l.19 con fallback insólito `|| session.user.id` + `createClient` service-role inline + RPC `get_product_cost_analysis` SECURITY DEFINER **sin auth-check interno** — migración 20260625000001:172). Cualquier usuario autenticado puede leer estructura de costos, comisiones y variación cambiaria de **cualquier tienda**. Impacto: confidencialidad financiera cross-tenant. Probabilidad: alta (GET trivial).
**Alcance probatorio (explícito):** (i) la ausencia de verificación de membresía está probada por **inspección de código de primera mano** — no existe ninguna verificación de membresía en el camino de ninguna de las dos rutas (conclusión determinista sobre código estático, no una inferencia); (ii) **no se reprodujo con una sesión real de producción** — la misión es de solo lectura y no crea usuarios ni sesiones, por lo que la explotación práctica no fue demostrada en vivo; (iii) la misión de remediación (ARCH-SEC-F1, ROADMAP OLA 1) **debe incluir una prueba E2E reproducible de denegación cross-store** (usuario de la tienda A → storeId B → 403) como criterio de aceptación. La prioridad **P1 se mantiene** por la naturaleza del hallazgo (lectura financiera cross-tenant con precondiciones triviales); no se reduce artificialmente por la ausencia de sesión de reproducción.

**H-02 · idempotency_registry legible cross-store por cualquier `authenticated` (confirmado empíricamente) — REMEDIADO 2026-12-10, ver F2-IDEMPOTENCY-ISOLATION.md**
Política `idem_reg_service_role_all` = `FOR ALL TO authenticated USING (true) WITH CHECK (true)` (migración 20260810000012 v2_26_hotfix3 — el comentario de la propia migración dice "authenticated can only read their own" pero la política no filtra). Grants: authenticated solo SELECT (la escritura está bloqueada). **Verificado: rol authenticated ve 1637/1637 filas** (SET LOCAL ROLE + count, read-only) mientras el control `transactions` devuelve 0. La tabla expone `idempotency_key, operation, record_id, param_hash, result` de TODAS las tiendas. Impacto: fuga de metadatos y resultados de operaciones financieras cross-tenant.

**H-04 · La BD aislada E2E no es fiel a producción en 9 funciones de AUTORIZACIÓN**
Familia payroll ×7 (`create/update/confirm/account/mark_payroll_paid/void_payroll`, `set_worker_salary_rate`) + `activate_master_product` + `is_party_store_connected`: E2E evalúa el guard laxo `has_store_access_as` (cualquier miembro de tienda) mientras producción exige `can_manage_payroll_as` (privacidad de nómina, migración 20261114180000 §11g). El registro `e2e_infra.e2e_migrations_replay_state` marca esas migraciones como "aplicadas" con sha idéntico al repo, **pero los cuerpos vivos no corresponden** (verificado pg_proc E2E + diff). Consecuencia: la suite E2E valida permisos de nómina contra un contrato MÁS PERMISIVO que el real → falso verde posible en autorización; y el drift es invisible para los gates actuales (security-contract compara prod↔stream, no prod↔E2E). Causa operativa exacta no determinable (los logs del apilador del 2026-11-14 ya no existen) — misión dedicada para reconstruir fidelidad.

**H-05 · 39 escrituras directas UI→tabla sin gateway — RECLASIFICADO P2 (antes P1) el 2026-12-10: trigger SEC-005 bloquea efectivamente `profiles.plan`; queda como deuda funcional/arquitectónica**
Reconteo definitivo reproducible: 39 sitios `.from()` con mutación en 14 archivos = 11 componentes + 28 servicios (evidence/reconteo-escrituras-v2.mjs; las 2 RPC de escritura y los 2 uploads Storage se cuentan aparte). Catálogo completo de posiciones en `evidence/informes-subagentes/B-1-data-access.md` §2. Clasificación por impacto real según grants + políticas RLS + simulación read-only por tabla (evidence/h05-rls-grants-probe.json, h05-simulacion-rls.json — cero escrituras a producción):

| Cat. | Descripción | Sitios | Evidencia RLS/grants (producción) | Impacto real | Nivel |
|---|---|---|---|---|---|
| a | **Suscripción** — `profiles.plan` | 1 · SettingsView:586 | grants UPDATE tabla a authenticated; política `profiles_tenant_update` rama ELSE (REST no fija GUC `app.use_tenant_rls`): `(id = auth.uid()) OR is_admin()`, sin restricción de columna; simulación read-only: usuario clerk modifica 1 fila (la propia, incl. `plan`), 0 ajenas, 0 anónimas | **Cualquier autenticado puede auto-elevar su plan de suscripción** (free→pro): bypass del control comercial | **P1** |
| b | Credenciales — `ai_api_keys` CRUD | 3 · SettingsView:120/143/157 | política `Users can manage their own AI keys` cmd \* (`auth.uid() = user_id`); simulación clerk: 0 filas propias/ajenas | Gestión restringida a claves propias (sin fuga cross-tenant); el bypass es de gateway: sin auditoría ni cifrado server-side | P2 |
| c | Financieras — `cash_closures`, `tax_configurations`, `products` | 6 · cash-service:24/40, SettingsView:478, SalesCatalogView:63, StoreCatalogView:289/326 | `cash_closures`: membresía de tienda (`has_store_access`/insert-update_rls); `tax_configurations`: `is_admin()`/`has_store_access`; `products`: tenant + store | Escritura limitada a la propia tienda (RLS como red de seguridad), pero se bypassa validación/auditoría del gateway (p. ej. `/api/inventory/stock/products/visibility` existe y se evade) | P2 |
| d | Config y mensajería | 10 · telegram ×1, whatsapp ×2, rss ×4, user-service profiles ×2, bot-service `audit_logs` ×1 | telegram/whatsapp write: membresía de tienda; rss manage: por rol; profiles: fila propia; bot-service usa cliente admin pero el archivo no tiene consumidor UI | Alcance propia tienda/fila propia; bot-service es código sin consumidor UI | P2 (bot-service P3) |
| e | Módulo huérfano pick3 | 19 · storage ×5, referral ×5, subscription ×8, Feedback ×1 | vistas retiradas (HelpLauncher.tsx:97); 4 servicios sin consumidor UI; **fábrica de cliente service-role en frontend** (storage.ts:30-43); `pick3_history` SELECT permissive a authenticated | Código muerto con patrón peligroso reactivable; lectura global de pick3_history | P3 (eliminar, no migrar) |
| f | RPC escritura + Storage | 2 RPC + 2 Storage · useUsers:284 (`manage_user_memberships`), usage-service:52 (`increment_user_usage`), OfertaFormPanel:93, StoreEditForm:216 | `manage_user_memberships`: guard interno (`get_my_role() IN ('admin','encargado')`, 20260223_harden_user_management.sql) — patrón RPC-como-gateway válido pero no uniforme; `increment_user_usage` SD con search_path seguro pero **sin caller-check** (contador inflable para cualquier user_id) | Autorización verificada dentro de la RPC en un caso; contador de uso manipulable; uploads sin ruta de auditoría | P2/P3 |

**Permanece P1 únicamente por `profiles.plan` (categoría a):** la cadena de evidencia es completa (grants → política → simulación read-only → ruta activa en SettingsView) y el impacto es la auto-elevación de suscripción por cualquier usuario autenticado. Las 38 escrituras restantes se reclasifican P2/P3 conforme a la evidencia RLS de cada tabla: ninguna permite escritura cross-tenant (verificado por políticas + simulación read-only). Comparado con la versión inicial de este expediente — que agrupaba las 39 como P1 en bloque — esta reclasificación responde al criterio del encargo (§6): el nivel lo determina la evidencia de impacto, no la agregación.

### P2 — 12 hallazgos

| ID | Hallazgo | Evidencia |
|---|---|---|
| H-03 | `audit_events`: grants CRUD a anon+authenticated + política PERMISSIVE "Deny modifications to audit_events" con `USING true` (contradictoria: PERMITE todo; para denegar se requiere RESTRICTIVE) — tabla vacía (0 filas, 0 triggers) pero superficie muerta peligrosa si se usa | pg_policy + grants (evidence/bd-prod-metricas) |
| H-06 | 67 rutas API escriben directo a ~40 tablas sin RPC/servicio; ≈51 con service-role (RLS bypassado; autorización vive solo en la ruta) | informe B-2 §6.1 |
| H-07 | Rol `costpro_transaction_adjuster` con grants UPDATE directos cross-store sobre `transactions`/`payment_transactions` + SELECT de profiles/audit_logs (políticas `cta_family_*` USING true). Latente: solo `postgres` es miembro; si se asigna a un humano, bypass del gateway ajustador | pg_auth_members + grants |
| H-08 | Familia whatsapp (5 rutas) usa el **singleton cliente anon** en contexto server tras withAuth → la identidad del usuario nunca llega a la BD | B-2 §4 |
| H-09 | Rutas fiscales (sales-book, purchases-book, tax-report) invocan RPC con `auth.uid()` interno vía cliente **service-role** (auth.uid() NULL) → fail-closed dudoso por disponibilidad | B-2 §4.3 |
| H-10 | CSRF ausente en 62 rutas de escritura; rate limit ausente en 29. validateOrigin acepta requests sin header Origin; bypass hardcoded `*.space-z.ai` | B-2 §7 |
| H-11 | Validación: solo 15 rutas `.strict()` vs 27 `.passthrough()`; 11 escrituras sin Zod; sin helper central de parse | B-2 §3 |
| H-13 | Drift §11g pendiente: 5 migraciones del stream no aplicadas a producción (CxC 20261201130000, fin f2 20261128153100, fin f5 20261128153400, vales 20261201120000, receipts 20261208120000) — 10 funciones contables de cuerpo + 3 solo-E2E en drift | drift-causa-raiz.json |
| H-14 | Drift LIVE-vs-stream declarado en Capa C: `cancel_transfer/2` (stream define /3 en 20260802000002), `create_received_service_v2/15` (stream /16), `reset_store_data/2` (stream /3) — cuerpos productivos divergentes del repo | security-contract warnings |
| H-15 | Contrato BD con residuos: 3 funciones `*_deprecated_*` vivas; familia pick3 (lotería) en la BD del ERP; `update_payment_status()` trigger de plataforma | bd-prod-metricas |
| H-24 | Rutas muertas `/api/receive-to-warehouse` y `/api/diag-splash` (0 referencias en app) + 18 rutas con createClient inline violando la factory + 6 con singleton anon en server | B-2 §6 |
| H-28 | Módulo IPV (lib/ipv, 23 archivos) mantiene catálogo/costos Dexie propios — segunda fuente de verdad de catálogo fuera del outbox sync | B-3 dominio 10/13 |

### P3 — 9 hallazgos (deuda técnica)

H-16: 54 componentes >800 líneas (WorkersView 4.147, CashReportView 3.546) · H-17: 59 archivos huérfanos ≈10.052 líneas (cost_sheet viejo concentra 15) · H-18: duplicación estructural (espejo WhatsApp/Telegram 5.180 líneas, 5 pares de componentes divergentes, 2 sistemas de plantillas, catálogo dual server/cliente) · H-19: dependencias (4 sistemas de gráficos — 2 sin uso; 2 XLSX + 2 CSV; 8 @types en runtime; ≥8 deps sin import) · H-20: i18n al 20% en terminal, landing 0%, 267 claves sin consumidor · H-21: 101 fetch cliente sin AbortController (7 con), 41 `<img>` sin next/image · H-22: módulo pick3 muerto (23 archivos) + bot-service huérfano · H-23: backups versionados (middleware.ts.bak, layout.tsx.bak, schemas.ts.old) · H-27: TODOs funcionales (inflation_impact, supervisor 'PEDRO INFANTE' hardcodeado en PDF de OT).

### P4 — 3 hallazgos (preventivos)

H-12: dev-bypass `dev-token-bypass` en auth-middleware — inerte en producción (`ENABLE_DEV_BYPASS==='true' && NODE_ENV!=='production'`, auth.ts:19) pero el patrón existe en código · H-25: existence-oracle menor en store_exchange_rates (USING true + WITH CHECK estricto permite inferir existencia de filas ajenas por error) · H-26: drift de 1 clave i18n es/en.

## 4. Riesgos de integridad financiera (síntesis)

1. **R-IF-1 (H-04):** E2E certifica autorización de nómina con guard laxo — un cambio de permisos de nómina podría pasar E2E y comportarse distinto en producción.
2. **R-IF-2 (H-13):** 10 funciones contables de cuerpo + 3 solo-E2E (fin f2/f5 + CxC) con drift stream↔prod — la BD aislada prueba reglas contables que producción aún no tiene; al aplicar §11g, el comportamiento productivo cambiará sin re-certificación E2E del estado post-aplicación (el patrón de retiro de allowlist existe, aplicarlo).
3. **R-IF-3 (D1 heredado):** invariante de sobrepago PT001 muerto en INSERT (columna generada NULL en trigger BEFORE) — la defensa real vive en create_sale_v2 y rutas; riesgo si alguien confía en el trigger.
4. **R-IF-4 (H-06):** 51 rutas escriben con service-role sin RPC — cada una es una autorización artesanal no reutilizable ni testeable uniformemente.
5. **R-IF-5 (H-02):** idempotency_registry expone resultados de operaciones cross-store.

## 5. Riesgos de aislamiento multitienda (síntesis)

R-AM-1: H-01 (BOLA ×2 confirmado) · R-AM-2: H-02 (confirmado empírico) · R-AM-3: H-08 (whatsapp sin identidad en BD) · R-AM-4: H-09 (fiscales fail-closed dudoso) · R-AM-5: H-07 (rol ajustador latente) · R-AM-6: 3 rutas RPC-authorized sin verificación documentada en ruta (patrón válido pero no uniforme). **Lo que SÍ funciona** (verificado): RLS 187/187 tablas, 452 políticas, anon filtrado a 0 filas en 16/16 tablas probadas, withStoreAccess/canManageStore en 145+ rutas, RPC con p_user_id, cliente RLS de sesión en 80 rutas.

## 6. Métricas arquitectónicas (extracto — método completo en METRICS.json)

| Indicador | Valor |
|---|---|
| Dominios inventariados | 14/14 |
| Escrituras frontend detectadas | 259 (216 HTTP a gateways + 39 directas + 2 RPC + 2 Storage) |
| Escrituras detrás de gateways | 216 (100% de las HTTP: 211 literales /api/* + 5 dinámicas verificadas) |
| Escrituras directas no justificadas | **39** (14 archivos; 1 P1 profiles.plan + 38 P2/P3 por categoría) · aparte: 2 RPC escritura + 2 Storage |
| Endpoints API | 326 (+1 redirect) |
| RPC vivas prod | 677 (SD 413; search_path 413/413; estricto sin pg_temp 225) |
| Políticas RLS | 452 en 170 tablas; 0 tablas sin RLS |
| Tests | ~90 e2e + ~584 unit/int por dominio en DOMAIN-MATRIX.md |
| Deuda seguridad | P0:0 · P1:3 · P2:13 · P3:9 · P4:3 (H-05 reclasificado P1→P2 el 2026-12-10; H-01 y H-02 remediados el 2026-12-10 por ADNEGOCIO-ARCH-SEC-F1+F2-001 — ver ese expediente) |
| Drift BD prod↔E2E | 23 (19 cuerpo: 10 §11g + 9 H-04; +3 solo-E2E; +1 firma create_sale_v2 /36↔/37) — excluye 5 helpers E2E por diseño; +3 LIVE-vs-stream declaradas |
| Migraciones §11g pendientes | 5 |
| Línea base UI Supabase | 438→293 puntos (−33%) |

## 7. Gates ejecutados (auditoría + CI)

Locales (rama de auditoría): risk-scan PASS (37 riesgos: 22 OPEN) · SEC-003 PASS · BOLA contract 5/5 · writers PASS (358) · ts-checks PASS · ui-supabase PASS (≤ línea base) · sql-checks estático PASS · CP-BRA-001 estático PASS · security-contract-static PASS (236 funciones, 0 divergencias, 3 warnings C).
GitHub: merge SHA PR #1811 8/8 · main HEAD 3/3.
No ejecutados (documentado): suite E2E completa (manual, sin cambios funcionales en esta misión), SQL DB Security en vivo (credenciales CI), build local (flake conocido Turbopack/PostCSS).

## 8. Áreas no verificadas (explícito)

1. Suite E2E completa en runtime (no se re-certificó; última corrida 148/148 en PTXXX-001 sesión 3).
2. Profiling real de rendimiento cliente (hallazgos de rendimiento son estáticos).
3. Cobertura BOLA exhaustiva de las 326 rutas (la batería muestrea 5; H-01 se encontró precisamente fuera de la muestra — misión dedicada).
4. Causa operativa exacta de H-04 (logs del apilador del 2026-11-14 inexistentes).
5. Vercel: registrado como información (build CI PASS del mismo SHA); fuera de criterio de bloqueo.

## 9. Dictamen

La arquitectura de ADNegocio está **sana en dirección, concentrada en deuda y con 4 riesgos P1 accionables**. El sistema de gates es de los más maduros que el repo ha tenido (7 gates PASS en esta auditoría), pero tiene un punto ciego estructural: **nadie compara la BD aislada contra producción** (H-04) y **la batería BOLA muestrea en vez de cubrir** (H-01 escapó a la muestra). La hoja de ruta propuesta (ROADMAP.md) prioriza: cerrar los 4 P1, restablecer la fidelidad E2E, y después continuar la consolidación de gateways dominio por dominio con el patrón `src/server/*` ya probado. **Próxima misión recomendada: ARCH-GLOBAL-001-F1 (cierre P1 de seguridad: H-01 + H-02 + H-03, 3 misiones atómicas empaquetadas en una sola PR de superficie mínima).**
