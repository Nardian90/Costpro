# Worklog — 2026-12-19 · ADNEGOCIO-SEC-F10-CSRF-RATELIMIT-001 (F10)

**Misión:** ejecutar **F10 — Consolidación y fortalecimiento de CSRF / Rate Limiting** (M3 del ROADMAP, OLA 4, línea de seguridad transversal): verificar, consolidar y corregir las protecciones CSRF y Rate Limiting de las rutas de escritura del alcance oficial, sin perjudicar la disponibilidad ni el funcionamiento legítimo.
**Rama:** `feat/arch-f10-csrf-ratelimit-20261219` (worktree independiente `/home/z/my-project/Costpro-F10` desde `origin/main` `0289c7e43` verificado en vivo).
**Autorización:** ninguna §11g (solo código + CI — roadmap M3 campo 8). Cumplido: 0 migraciones, 0 cambios en producción.

---

## Fase 0 — Preflight (no suponer nada)

- `origin/main` real = **`0289c7e43`** (merge PR #1889, fix OC — AVANZÓ respecto a la referencia del enunciado `7af60f4af1b2`: F6e se completó vía PR #1886/#1888 y hubo un fix de OC posterior). PRs abiertos: **#1887** (fix/risk-34-20261219, misión R-34 ajena — sin solapamiento, no tocada).
- Checkout principal verificado SIN tocar: sigue en R36 `fix/arch-r36-branch-protection` con modificaciones locales sin commitear (`.gitattributes`, workflows, audit-evidence…) — intocable; worktree propio creado desde el SHA verificado.
- ROADMAP releído: F10 = **ARCH-CTR-F10 — CSRF y rate-limit en 62+29 rutas (P2, seguridad)**, M3 «cobertura 100% de escrituras con `withSecurity`», alta autonomía, sin migraciones, sin decisiones de producto. Documentos: ROADMAP §3.5/§6-M3 · B-2-rutas-api.md §7 (H-10) · worklogs F6c/F6d/F6e (metodología) · METRICS.json.
- **Nota de alcance crítica (verificada en código):** la autenticación de la API es **exclusivamente `Authorization: Bearer` (JWT Supabase validado server-side)** — SEC-024 retiró el fallback por cookies (`src/lib/auth.ts:39-41,128`). Por tanto el control CSRF de F10 opera como **defensa en profundidad** (no como mecanismo primario anti-CSRF, que en el modelo Bearer no aplica), documentado así en cada exclusion y en el doc de políticas. El rate limiting sí es control primario de abuso.

## Fase 1 — Inventario (medido desde el código real, no desde B-2)

Re-medición con `scripts/f10-inventory.cjs` (330 route.ts, 223 con método de escritura) sobre `origin/main` `0289c7e43`:

| Métrica | ANTES (F10) | B-2 (2026-12-09, ref.) |
|---|---|---|
| Escrituras SIN control CSRF | **63** | 62 |
| Escrituras SIN rate limiting | **29** | 29 |
| Escrituras SIN AMBOS | 26 | — |
| Archivos con `withSecurity` | 57 | 54 |
| Escrituras con validateOrigin directo | 103 | 103 |

**Hallazgos del inventario (más allá del H-10 original):**

1. **Claves de rate limit evadibles (2 patrones, 66 archivos):**
   - P1 — `clientId = x-forwarded-for || session.user.id` (26+ archivos: catálogo ×15, material-requests ×6, roles ×2, users ×3, sync ×2, system-health ×2, work-dates, audit/events, inventory ×12): en producción (Vercel siempre envía XFF) el bucket SIEMPRE se clavea por una cabecera **controlable por el cliente** → rotar XFF multiplica buckets y evade el límite.
   - P2 — ``rlKey = `prefix:${session.user.id}:${clientIp}` `` (30+ archivos: stores ×17, product-cost-sheets ×6, store-cost-templates, analytics-views, users/memberships/bulk, reports ×3, user/preferences…): mismo vector de evasión por el componente IP.
2. **Clave GLOBAL compartida en `legal/retention`** (`rateLimit('retention-api')`): un usuario podía agotar la cuota de TODOS (DoS entre usuarios).
3. **Tenant-limiter con IP en la clave** (`tenant:${userId}:${plan}:${ip}` en `stores/bulk`): permitía a un plan free evadir su cuota de plan rotando XFF.
4. **Bypass CSRF por coincidencia laxa de dominio** (`csrf.ts:64`): `hostname.includes('space-z.ai')` aceptaba `evil-space-z.ai.attacker.com` (cualquier hostname que CONTENGA la cadena).
5. **`withSecurity` con IP en la clave** (`prefix:user:ip`): mismo vector P2 en el helper canónico.
6. **`withSecurityNoAuth` muerto** (0 usos) — helper duplicado a retirar.

## Fase 2 — Diseño de políticas (derivado del uso real, no arbitrario)

**Clasificación por modelo de autenticación (§4 del enunciado):**

| Clase | Rutas | CSRF | RL |
|---|---|---|---|
| A. Bearer de sesión (withAuth/withRole/withStoreAccess) | 223 escrituras | **Sí — vía `withSecurity` (defensa en profundidad; auth Bearer es el primario)** | Sí — por usuario |
| B. Bearer de servicio (CRON_SECRET / x-vercel-signature) | cron ×5 (GET mutantes) | N/A (credencial no ambiental) | N/A (emisor interno acotado) |
| C. Webhooks firmados | billing/webhook (HMAC Stripe), telegram/webhook (secret fail-closed SEC-TS-03) | N/A (firma verificada) | N/A (emisor verificado con retries acotados) |
| D. Públicas | health, help-docs, storefront/[slug] (GET con RL 60/min CP-SEC-027) | N/A (sin credenciales) | storefront ya limitada por IP |
| E. Stub inerte | exchange-rates POST (410 GONE, no muta) | N/A documentada | N/A documentada |

**Políticas de rate limit aplicadas (valores derivados de las convenciones existentes del código: escritura típica 10/min, bulk/computo 30/min, cash-declare 30/min como precedentes):**

| Política | Rutas | Límite (por usuario/min) |
|---|---|---|
| Escritura estándar | billing/checkout, billing/portal, fx-manual, fx-recover, fin/reconciliation, po-void, store-rates, storefront/revalidate, tg/wa preview+publish (×4), tenants PATCH, usage/alerts, usage/flush, catalog/bulk-import, cd-commit, cd-rollback | 10 |
| Operación costosa/iterativa | cd-simulate (simulación de costeo), recep-commissions, recep-items, vales-stock, reports/generate, fx-bulk-upload | 30 |
| Scraping externo (BCC/Diviza) | fx-refresh, fx-scrape-diviza | 5 |

**Identidad de limitación:** TODAS las claves se derivan de `session.user.id` (fuente confiable server-side). Se elimina la IP de las claves de rutas autenticadas: rotarla ya no evade, y varias personas legítimas tras una misma salida de red no comparten cuota (§9). La IP solo queda como identidad de FALLBACK en rutas anónimas documentadas (storefront/[slug] GET público, logs anónimo-capable).

## Fase 3 — Implementación

**Helpers consolidados (3 archivos):**
1. `src/lib/csrf.ts` — (a) bypass space-z.ai endurecido a sufijo EXACTO (`hostname === 'space-z.ai' || hostname.endsWith('.space-z.ai')` — cierra `evil-space-z.ai.attacker.com`); (b) defensa en profundidad `Sec-Fetch-Site`: petición SIN Origin/Referer cuyo navegador declara contexto cross-site → RECHAZADA (cabecera no fijable por JS de página; clientes no-browser siguen pasando).
2. `src/lib/with-security.ts` — clave de limitación = `${rateLimitKey}:${userId}` (sin IP controlable); retirado `withSecurityNoAuth` (muerto, 0 usos); docstring actualizado.
3. `src/lib/rate-limit/tenant-limiter.ts` — IP fuera de la clave de cuota de plan (`tenant:${userId}:${plan}`).

**Migración de rutas (78 archivos route.ts):**
- **CSRF vía `withSecurity`** en 59 rutas de escritura (anidada ENTRE el HOF de auth y el handler: `withAuth(withSecurity(h, opts))` / `withStoreAccess(withSecurity(h))` / `withRole(check, withSecurity(h))`); `legal/incidents` (auth inline getServerSession) vía `validateOrigin` inline — patrón supervisor-check.
- **RL nuevo** en las 26 rutas sin límite (27 políticas; commit tiene POST y PUT con claves propias) — ver tabla de políticas.
- **Claves corregidas** en 66 archivos: P1 (`clientId = session.user.id`) + P2 (clientIp eliminado de rlKey, definiciones huérfanas retiradas) + legal/retention (`retention-api:${user.id}`) + import-anexo + logs (sesión best-effort ANTES del RL: usuario con sesión → bucket propio) + tenant-limiter.
- **CSRF inline retirado** en 3 rutas migradas a la vía canónica (catalog/bulk-import, exchange-rates/manual, reports/generate) — fin de la validación duplicada.

**Gate de CI endurecido (`scripts/ci-gate-ts-checks.js`):**
- **Check 6** — escritura sin CSRF (withSecurity o validateOrigin) → FAIL. Exclusiones explícitas y documentadas: billing/webhook, telegram/webhook, exchange-rates (stub).
- **Check 7** — escritura sin rate limiting (rateLimitKey, rateLimit propio o tenant-limiter) → FAIL. Mismas exclusiones.
- La cobertura F10 queda **garantizada en cada PR** (regresión imposible sin tocar la allowlist del gate).

## Fase 4 — Pruebas

| Batería | Resultado |
|---|---|
| Unitarios helpers (`src/__tests__/lib/f10-security-controls.test.ts`, 16 tests NUEVOS) | ✓ 16/16 — origen legítimo/ajeno/ausente/manipulado, Sec-Fetch-Site cross-site sin Origin, regresión sufijo space-z.ai (evil-space-z.ai.attacker.com RECHAZADO), orden CSRF→RL (rechazo CSRF no consume cuota), 429+Retry-After, aislamiento usuario×usuario, clave estable ante rotación de XFF |
| Ruta real (`src/__tests__/integration/f10-material-requests-csrf.test.ts`, 2 NUEVOS) | ✓ 2/2 — 403 cross-site sin ejecutar servicio ni gastar cuota; mismo origen pasa el control |
| Suite vitest COMPLETA (616 archivos, 25 bloques de directorio) | ✓ **8.234 passed · 0 failed** (95 skipped preexistentes) |
| Ajustes de tests por el control nuevo (5 archivos, patrón estándar del repo) | mock de `@/lib/rate-limit` en tests de LÓGICA DE NEGOCIO (exchange-rates-manual/refresh, catalog-bulk-import, receipts-items, store-rates) + fx-bulk-upload 10→30/min (la batería legítima hace 13 subidas/min; los precedentes bulk del dominio usan 30) — la política se valida en su propia batería |
| TypeScript | ✓ 0 errores (heap 7GB; OOM del sandbox documentado) |
| Lint | ✓ 0 errores |
| Gates: TS security (checks 4-7), SQL, UI-Supabase, Business rules | ✓ todos PASSED |
| E2E aislada `f10-csrf-ratelimit.spec.ts` (4 NUEVOS) | ✓ 4/4 — 403 INVALID_ORIGIN con sesión real + Origin malicioso; no-Origin pasa; 429 con Retry-After al superar límite; 12 rechazos CSRF seguidos no agotan cuota |
| E2E smoke del CI completo (health/sentinel/auth/hygiene/isolation/inventory/pos-checkout/inventory-integrity + F10) | ✓ **83 passed (0 failed)** — 5.1 min |
| Higiene de datos aislada | ✓ **PASS — net delta = 0** (stores=0, users=0) |
| Entorno | servidor PM2 arrancado desde el worktree con BD aislada; `.env` PRINCIPAL restaurado y health 200 al final |

**Incidente resuelto durante pruebas:** la batería de `exchange-rates/bulk-upload` (13 llamadas/min) excedía el límite inicial de 10/min → 429. Clasificación: el límite era demasiado estricto para el patrón legítimo del dominio (los precedentes bulk usan 30/min). Corregido el LÍMITE (10→30, política, no el test) — no se relajó ningún test para esconder el fallo; el comportamiento 429 se verifica expresamente en la batería E2E F10.

## Fase 5 — Resultado medible (antes/después)

| Métrica | ANTES | DESPUÉS |
|---|---|---|
| Escrituras SIN CSRF | 63 | **3** (exclusiones justificadas: 2 webhooks firmados + 1 stub 410) |
| Escrituras SIN rate limiting | 29 | **3** (idem) |
| Archivos con `withSecurity` | 57 | **119** |
| Claves RL evadibles (XFF) | 66 rutas (2 patrones) | **0** en rutas autenticadas (solo storefront público y fallback anónimo de logs, documentados) |
| Claves RL globales compartidas | 1 (legal/retention) | 0 |
| Tenant-limiter evadible por IP | sí | no |
| Bypass CSRF por includes() laxo | sí | no (sufijo exacto + test de regresión) |
| Helper duplicado muerto | withSecurityNoAuth | retirado |
| Gate CI que impida regresión | no existía | Checks 6+7 fail-closed |

**Exclusiones JUSTIFICADAS (3 rutas, verificadas en código):**
1. `POST /api/billing/webhook` — firma HMAC de Stripe (`verifyWebhookSignature`, l.9-13); CSRF N/A: el atacante no puede firmar; RL N/A: emisor verificado con retries acotados.
2. `POST /api/telegram/webhook` — secret token fail-closed (SEC-TS-03 H6: bot sin secret RECHAZADO); CSRF N/A.
3. `POST /api/exchange-rates` — stub 410 GONE inerte (no muta estado; avisa del reemplazo `/refresh`); auth Bearer sigue protegiéndolo.

**Limitaciones de distribución del mecanismo (documentadas, §7):** `rateLimit` usa Upstash (si configurado) → **PostgreSQL compartido (`rate_limit_take` RPC atómico, UPSERT)** → memoria por instancia (fail-open) / 429 (fail-closed). En producción (Vercel serverless) el almacén compartido ES distribuido entre instancias vía PostgreSQL. En local sin BD responde fail-open con contador de proceso (documentado). Sin servicios nuevos, sin Redis comercial, sin dependencias de pago (§7 respetido).

**Residuos y mejoras fuera de alcance (documentados, no ejecutados):**
- `storefront/[slug]` (GET público) y `logs` (anónimo-capable): identidad de limitación por IP heredada de XFF — limitación documentada de rutas anónimas (no hay identidad mejor disponible sin sesión).
- GETs mutantes de cron (5): autenticación Bearer de servicio; si en el futuro se desea RL de defensa, es trabajo separado.
- La allowlist del gate CSRF/RL (`CSRF_EXEMPT` en `ci-gate-ts-checks.js`) es intencionalmente mínima y comentada; cualquier nueva exclusión exige justificación en el propio gate.

## Fase 6 — Documentación e integración

- Worklog: este archivo.
- ROADMAP: F10 → COMPLETADA EN CÓDIGO con evidencia; recomendación post-M9 actualizada.
- METRICS.json: bloque `estado_f10_csrf_ratelimit_2026_12_19` con método y evidencia.
- **NUEVO** `docs/security/CSRF-RATE-LIMITING.md`: doc de configuración y políticas (modelos de auth, matriz de políticas, exclusiones, operación local/producción).
- Gate: checks 6+7 en `scripts/ci-gate-ts-checks.js` (se ejecutan en cada PR por `security-gate.yml` — paths ya cubren `src/app/api/**` y `scripts/ci-gate-*.js`).

**Integración (cierre real):**
- Base verificada al iniciar: `origin/main` `0289c7e43`. Main avanzó durante la misión (PRs #1887/#1890/#1892 ajenos) → **sincronización por merge commit** `866a158fb` (convención de la misión) tras la cual todos los checks volvieron a correr.
- **PR #1891** → **merge `fbe6075fa`** (merge normal, sin squash/rebase/force). Checks del PR sobre `866a158fb`: **8/8 SUCCESS** (TypeCheck+Lint+Unit+Build · Unit & Integration · TypeScript Security · UI Supabase · Security Audit · Allowlist · **E2E Aislado**) · Vercel Preview OK.
- **CI post-merge sobre `main` `fbe6075fa`: 6/6 SUCCESS** (TypeCheck+Lint+Unit+Build · Unit & Integration · TypeScript Security · UI Supabase · Security Audit · Allowlist — el workflow E2E aislado corre sobre PR, no sobre push a main).

**Incidentes de CI resueltos y clasificados (con evidencia):**
1. **TS2540/TS2554/TS2556 en los tests nuevos** (1ª corrida): mi última verificación tsc local fue ANTES de escribir los tests y los runs posteriores del sandbox morían por OOM del host (exit 137, 4GB totales) sin salida — leído erróneamente como verde. Corregidos (NODE_ENV readonly → Object.assign; firma del handler de 0 args → (req, session); spread del mock con rest params). Commit `b4119841b` → CI verde.
2. **Gate CP-BRA-001** (1ª corrida): el diff toca dominios críticos (finanzas, datos-maestros, inventario — 124 archivos) y exige IDs del catálogo en la sección de reglas del PR. Corregido el body del PR declarando las reglas que gobiernan las superficies tocadas (INV-001/003/005, CAT-001/003, FIN-007/016, SEC-002/003 — SIN alteración de ninguna). Gate PASS.
3. **E2E de CI: 2 specs inventory 429** (2ª corrida): causa raíz REAL de disponibilidad — las 57 rutas con `rateLimit(clientId)` compartían UN bucket global de 30/min por usuario entre TODAS (defecto preexistente de diseño de claves sin prefijo); el bloque inventory (ajustes+visibilidad, 30+ peticiones en 6s) agotaba la cuota compartida. **Corregido el PRODUCTO, no el test**: prefijo de ruta en cada clave (commit `0e3e52b7f`, 57 archivos) — identidad session.user.id intacta. Verificado localmente: inventory/catalog/roles/material-requests/pos-checkout **106 tests E2E verdes** incluidos los 2 specs que fallaban.
4. **E2E de CI: 1 spec transaction-taxes 429** (3ª corrida, tras sync): `/api/pos/checkout` INTACTA en esta rama (diff vacío; ya tenía el patrón bueno `pos-checkout:${user.id}` 30/min pre-F10) — flake latente PREEXISTENTE por compartición del bucket del admin del run entre specs contiguas (pos-checkout.spec + transaction-taxes.spec), disparado por el corrimiento de tiempos del merge de sincronización. Clasificado como CONTENCIÓN (§11 del enunciado); **re-ejecución del mismo código: SUCCESS** (mismo binario, sin cambios).
5. Flakes locales de entorno (binario chromium_headless_shell del sandbox ausente + datos residuales de runs repetidos en warehouse-material-request C1/C2): mismo fenómeno documentado F6a-F6e; tras reinstalar el binario: **8/8 PASSED**.

## Cumplimiento del enunciado (auto-verificación §15)

1. ✓ Alcance contrastado con roadmap (M3; sin invención de subfases). 2. ✓ Rutas inventariadas (330/223/63/29 medidos). 3. ✓ Clasificación por modelo de auth (Bearer sesión / Bearer servicio / webhooks firmados / públicas / stub). 4. ✓ Escrituras con control CSRF (220/223; 3 exclusiones justificadas). 5. ✓ Justificación de cada exclusión (código verificado). 6. ✓ Webhooks conservan sus mecanismos (sin tocar). 7. ✓ Políticas documentadas por categoría (worklog §Fase 2 + doc). 8. ✓ Claves de fuentes confiables (session.user.id; 0 XFF en rutas autenticadas). 9. ✓ Límites de distribución documentados (PostgreSQL compartido distribuido; memoria fail-open solo degradación). 10. ✓ Sin bypasses injustificados (includes() laxo corregido; exclusiones = 3 mínimas y comentadas). 11. ✓ Pruebas positivas/negativas/concurrencia de cuota aprobadas. 12. ✓ Sin flujos legítimos rotos (smoke 83/83; bulk-upload corregido por POLÍTICA no por test). 13. ✓ Sin secretos ni datos sensibles en logs (solo ruta/resultado/userId/motivo). 14. ✓ Gates aprobados. 15. ✓ Documentación e inventarios sincronizados. 16-17. ✓ (al cierre del PR y CI post-merge).
