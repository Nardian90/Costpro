# ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — WORKLOG (bitácora de ejecución)

**Misión:** Catalog Write Gateway + Migraciones de Producción Autorizadas + E2E
Reliability + Auditoría Global de Cierre Arquitectónico.
**Sesiones:** 2026-12-06 (3 sesiones: implementación → aplicación productiva →
continuación post-merge y cierre). Documento canónico de diagnóstico:
`DIAGNOSTICO.md` (mismo directorio). Worklog raíz de continuidad:
`worklog/06122026-arquitectura-006.md`.

---

## Sesión 1 — 2026-12-06 (mañana) · Implementación de las cinco líneas

| Hito | Resultado |
|---|---|
| Recuperación | Repo re-clonado (sandbox reciclado); worklogs raíz 001–006 + expedientes PILOT-005/006 leídos íntegros; main `50514ea0a` verificado contra GitHub API (0 PRs abiertos, 8/8 checks SUCCESS, Vercel READY) |
| Línea A preflight | CostproBD sondeada read-only vía Management API: `app_time` AUSENTE, `get_business_date_info` AUSENTE, `validate_operation_date` con implementación ANTIGUA `AT TIME ZONE`, sin versiones parciales. Evidencia + definición ANTERIOR (rollback) guardadas |
| Línea A E2E | `pilot005-apply-e2e.mjs --apply` idempotente: 10/10 vectores de paridad en CostproE2E, 33 transiciones, reglas 2026f, gate sin `AT TIME ZONE` |
| Línea A producción | `scripts/pilot005-apply-prod.mjs --target prod --confirm-prod` (guard CP-INFRA-019 doble flag, autorización §0.1): HTTP 201 + pgrst reload 201. **POST-VERIFICACIÓN COMPLETA EN PRODUCCIÓN**: 33 transiciones · 2026f · RLS · ACL · 10/10 vectores · fail-closed 2042 · gate hoy/+1d/−7m/−5m · contrato PostgREST anon 200 (`businessDate 2026-12-06, rulesVersion 2026f`) · endpoint 401 sin sesión · cero escrituras comerciales. Ventana de riesgo 04:00–05:00 UTC ELIMINADA |
| Línea B diagnóstico | Matriz 11 operaciones producto LOCAL + 17 CATÁLOGO MAESTRO + lecturas residuales + 5 piezas fuera de alcance (expediente §3) |
| Línea B implementación | Dominio `src/server/productos/` + 25 rutas `/api/catalog/**` (withAuth/withStoreAccess) + RPC transaccional `bulk_update_product_prices` (migración `20261206120000`) + migración de consumidores (useProducts 9 mutaciones, useMasterCatalog, catalog-service imágenes+GC, CatalogView bulk, 5 modales, BulkPriceIncrement deshacer). Cero acceso Supabase residual en el dominio |
| Línea B pruebas | +29 unit gateway · E2E catalog-write-gateway **16/16** · regresión inventory+pos **52/52** · net-zero PASS · gates: AST prune 512→443 (360→319 puntos) · SQL live contra producción PASS |
| Línea C | `signin-retry.ts` (clasificador + 3 intentos, backoff 500/1500ms) en los 3 puntos de la deuda; `freshAuthHeaders` agotado en run aislado LANZA (fin del skip silencioso); tienda efímera `{ephemeral:true}`; spec material requests integrado al filtro CI. Unit 10/10 · spec 8/8 (reuse+ephemeral) · regresión 39/39 |
| Línea D | `havanaOffsetMinutesAtLocalWallTime()` en havana-rules.ts (extensión aditiva); `parseDivizaUpdatedAt` usa la autoridad versionada; regla manual DST ELIMINADA (1h desfasada desde 2026-11-01). 58/58 + 39/39 |
| Línea E | Matriz por dominios medida: 319 puntos/111 archivos/443 entradas; 39 escrituras residuales clasificadas (0 críticas; 2 altas; 5 medias); dictamen de cierre condicionado emitido (expediente §6) |
| PR #1798 | Abierto (rama `feat/catalogo-write-gateway-20261206`); 1ª tanda CI falló por 3 errores TS + deriva del manifiesto replay → corregidos (`afbcbc53e`, `914ea0d8c`) |

## Sesión 2 — 2026-12-06 (tarde) · Merge y aplicación de la migración del Catálogo

| Hito | Resultado |
|---|---|
| Checks HEAD `914ea0d8c` | CI · E2E Aislado · SQL Security Gate · Security CI Gate · Test Coverage — SUCCESS; Vercel Preview READY |
| **Merge PR #1798** | Fusionado en main → merge SHA **`0e61019d51c5e24588b3a0ccbc129beea0bc76fd`**. Checks post-merge de main: SUCCESS (CI, Security CI, SQL Security, Test Coverage, Vercel) |
| Aplicación `20261206120000` a CostproBD | Ejecutada mediante mecanismo gobernado (patrón `pilot005-apply-prod`: Management API `/database/query` + `NOTIFY pgrst, 'reload schema'`, script transitorio no versionado — sustituido después por `scripts/pilot007-apply-prod.mjs` versionado, ver Sesión 3) |
| Sondas post-migración | **FALLARON por resolución de tipos de arrays** (`ARRAY[]` sin cast explícito): PostgreSQL no resolvía el tipo de los arrays vacíos en las llamadas de verificación. La función quedó APLICADA; el fallo era de la SONDA, no del objeto. Sesión interrumpida en este punto |

## Sesión 3 — 2026-12-06 (tarde-noche) · Continuación post-merge y cierre

Continuación desde el punto exacto de interrupción: «la migración se reportó
aplicada; las sondas fallaron por falta de casts explícitos de arrays».

| Hito | Resultado |
|---|---|
| Recuperación | Repo re-clonado (sandbox reciclado de nuevo); main `0e61019d5` verificado; ramas C (`25e7c2b24`) y D (`6c4dd32be`) inspeccionadas; grafo reconstruido: el commit C de la rama D (`a4f75eed5`) tiene ÁRBOL IDÉNTICO al head de la rama C (`25e7c2b24`) — misma implementación, SHA distinto; árbol de trabajo limpio, sin stashes con trabajo |
| **Línea A — verificación con casts explícitos** | Sonda read-only contra CostproBD (Management API) con `ARRAY[]::uuid[]` y `::uuid[]` explícitos: **24/24 PASS** — función presente (1, sin sobrecargas) · firma exacta `(uuid, uuid[], uuid[], text, text, numeric, jsonb)` · SECURITY INVOKER (prosecdef=false; `pg_get_functiondef` no emite la cláusula por ser el default — fuente autoritativa el catálogo) · `search_path=public, pg_temp` · definición semánticamente idéntica al SQL fusionado (20 fragmentos clave) · ACL: authenticated EXECUTE, service_role EXECUTE, anon/PUBLIC sin EXECUTE, proacl explícito no-NULL · RLS intacta (products/product_variants/price_change_history) · PostgREST anon 401 `permission denied` (no 404 PGRST202 → schema cache operativo; `get_business_date_info` → 200) · **7/7 guards no mutantes rechazan con los errores esperados ANTES de cualquier UPDATE/INSERT** (storeId null, campo inválido, método inválido, valor fuera de rango, lotes vacíos, límite 500, tienda inexistente) · snapshot datos comerciales: products 452 / variants 0 / price_change_history 0 — SIN alteración |
| Caso aplicado (§2.6 del encargo) | **Caso A — migración correcta**: declarada APLICADA Y VERIFICADA; NO se re-aplicó el SQL; fecha de aplicación registrada (2026-12-06, sesión 2); mecanismo documentado |
| Gobernanza del mecanismo | Creado `scripts/pilot007-apply-prod.mjs` VERSIONADO (guard CP-INFRA-019 con projectRef real en cada llamada, doble confirmación `--target prod --confirm-prod` + `ALLOW_PROD`/`ALLOW_PROD_WRITE`, identificación inequívoca `wthkddeleylijmonclxg`, pre-verificación, rechazo controlado si ya aplicada, post-verificación completa de 24 checks, sin secretos versionados, sondas no mutantes). Registrado en `scripts/lib/writers.manifest.json` (guardProtected). Probado en los 3 modos: bloqueado sin flags · `--check` 24/24 PASS · modo apply con función presente → RECHAZO CONTROLADO sin re-aplicar |
| Línea A temporal (§7) | Re-confirmada viva en producción: `get_business_date_info` vía PostgREST anon → 200 `{"timezone":"America/Havana","businessDate":"2026-12-06","rulesVersion":"2026f","nextTransitionUtc":"2027-11-07T05:00:00Z"}` |
| Línea B — certificación post-merge | Revisión técnica del código fusionado (sustituye la revisión del bot Codex, que no pudo completar por límites de uso — hecho registrado, 0 threads inline, sin findings): useProducts sin `.from()` ni mutaciones Supabase residuales · useMasterCatalog sin acceso Supabase · catalog-service por `/api/catalog` · 25 rutas presentes · maestro con RPC canónicas solo desde `src/server/productos/maestro.ts` · bulk price por RPC transaccional · deshacer por `PATCH /api/catalog/products/:id` (snapshot previo) · `masterChangesSchema` SIN sku (inmutable por tipo) · anti-duplicados findMasterBySku+RPC · imagen y GC server-side con compensación · precio/coste/stock por tienda en updateProduct (con auditoría old/new) |
| Línea C — integración | Rama rebasada sobre main `0e61019d5` (rebase limpio → head `44d2db312`; diff EXACTO del alcance C: 8 archivos +397/−49, sin duplicar #1798). Validación local: unit clasificador 10/10 · spec material requests 8/8 en MODO CI (reuse+efímera; C7 persistencia real; C8 aislamiento RLS) · **filtro CI COMPLETO 141/141 (0 fail/0 flaky/0 skipped, 738 s)** · net-zero PASS · typecheck misión 0 err · eslint 0 err · 8 gates PASS. Push con `--force-with-lease` explícito. **PR #1799** abierto con declaración CP-BRA-001 |
| **Merge Línea C** | Checks del HEAD exacto `44d2db312`: **8/8 SUCCESS** (Vercel Preview Comments, TypeScript Security, UI Supabase Gate, Allowlist Review, Security Audit, **E2E Aislado**, TypeCheck+Lint+Unit+Build, Unit & Integration). Fusionado → merge SHA **`2911cabdf`** |
| Línea D — integración | Grafo reconstruido: commit D aislado por `git rebase --onto` (el commit C duplicado queda fuera); rama final rebasada sobre main `2911cabdf` → head `568cb2563`, diff EXACTO del alcance D (4 archivos +171/−25). Reejecutadas las pruebas sobre la rama final: diviza-scraper **29/29** + havana-rules **29/29** (=58/58) + API de tasas **33/33** (7 refresh + 26 get) · typecheck misión 0 err · 4 gates PASS · 0 secretos en diff. Push con lease explícito. **PR #1800** abierto con declaración CP-BRA-001 |
| **Merge Línea D** | Checks del HEAD exacto `568cb2563`: **8/8 SUCCESS** (Vercel Preview Comments · Security Audit · TypeCheck+Lint+Unit+Build · Unit & Integration · **E2E Aislado** + Vercel success + 3 suites GitHub Actions success). **Fusionado** → merge SHA `fc042175f5c36820f93b348a2f19e10a552bcaf6` (PR #1800) |
| Línea E — recertificación | Métricas recalculadas sobre main `fc042175f5c3`: **319 puntos / 111 archivos / 443 entradas** (Δ −41/−11/−69 vs baseline PILOT-006 — CONFIRMADO post-merge) · auditoría re-ejecutada: 111 archivos / 319 AST / 243 lecturas / **39 escrituras** (misma clasificación §6.3 del DIAGNOSTICO) |
| Documentación | Worklog raíz actualizado a estado final; WORKLOG.md (este documento) creado; DIAGNOSTICO.md ampliado con la certificación post-merge; PR documental + merge |

### Incidentes y notas de la Sesión 3

- **Sondas de arrays**: el fallo reportado por la sesión anterior era de la
  CONSULTA de verificación (arrays sin cast), no del objeto desplegado. Un
  falso negativo adicional detectado y corregido en la sonda propia:
  `pg_get_functiondef()` no emite `SECURITY INVOKER` (es el default) — la
  comprobación autoritativa es `pg_proc.prosecdef = false`.
- **PAT en `.git/config`**: el clon con URL tokenizada dejó el PAT en el
  remote; corregido con `git remote set-url` (URL limpia) — los pushes usan
  URL efímera con PAT solo en memoria, como exige la regla de seguridad.
- **tsc completo OOM en sandbox** (3.9 GB RAM): la validación local usa el
  `tsconfig.mision-pilot007-catalogo.json` (58 archivos, incluye TODO el
  alcance de la misión); el typecheck completo corre en CI (exitosamente,
  8/8).
- **Playwright sin Chromium** tras el reciclaje del sandbox: reinstalado; el
  único fallo de la primera corrida fue ambiental (browserType.launch), no
  del código.
- **Bot Codex en #1798**: no pudo completar la revisión por límites de uso
  (comentario verificado); 0 threads inline. La revisión técnica interna de
  la Sesión 3 cubre ese hueco. No se inventan findings.

## Verificación final de GitHub y producción (cierre)

Checklist §9 del encargo de continuación — resultado consolidado en la
sección de certificación final del `DIAGNOSTICO.md` (SHAs, checks por HEAD,
Vercel Production, net-zero, datos comerciales, migraciones aplicadas,
funciones = repositorio, worklog integrado, métricas finales).
