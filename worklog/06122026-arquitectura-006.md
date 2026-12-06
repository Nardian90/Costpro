# WORKLOG 06122026 — Arquitectura · Inventario Incremento 7 (ADNEGOCIO-ARCH-INVENTORY-PILOT-007)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-007/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (sexto de la serie arquitectura — sufijo
> `-006`, continuación de `05122026-arquitectura-005.md` de PILOT-006).

## Estado de la misión: CERRADA Y CERTIFICADA — PRs #1798/#1799/#1800 fusionados; migraciones 20261205000000 y 20261206120000 aplicadas y verificadas en CostproBD; dictamen: PILOT-007 CERRADO Y CERTIFICADO (deuda residual clasificada → PILOT-008/009/010)

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — Catalog Write Gateway + Migraciones de Producción Autorizadas + E2E Reliability + Auditoría Global de Cierre Arquitectónico |
| SHA inicial de `main` | `50514ea0a0b8385e77678781045885637cb506d3` (merge PR #1795 landing consistencia; verificado contra GitHub API; 0 PRs abiertos; 8/8 checks SUCCESS en el HEAD) |
| Vercel Production al inicio | READY para `50514ea0a` (costpro-qjyrbgc20) |
| SHA de `main` al cerrar | `fc042175f5c36820f93b348a2f19e10a552bcaf6` (post #1798 `0e61019d5` · #1799 `2911cabdf` · #1800 `fc042175f5c3`; el PR documental de cierre se integra encima sin alterar código) |
| Autorización del propietario | **EXPRESA (§0 del encargo original + reconfirmada en el encargo de continuación)**: aplicación en CostproBD de `20261205000000` + `20261206120000` y operaciones aditivas del alcance |
| Líneas | A: autoridad temporal en producción · B: Catalog Write Gateway · C: E2E Auth + cobertura Material Requests · D: diviza-scraper · E: auditoría global de cierre — TODAS certificadas |

## Recuperación (2026-12-06, sesión 1)

- Worklogs raíz leídos íntegros: arquitectura 001–006 (04122026-arquitectura{,-002,-003,-004},
  05122026-arquitectura-005), 04122026-ventas-cajero-express, 05122026-landing-ci-pr1790,
  05122026-landing-consistencia-002.
- Expedientes leídos: PILOT-005 (DIAGNOSTICO + WORKLOG), PILOT-006 (DIAGNOSTICO §1–6 + WORKLOG).
- Estado GitHub real: main `50514ea0a`; 0 PRs abiertos; 8/8 checks SUCCESS (audit, capture,
  TypeCheck+Lint+Unit+Build, Allowlist, UI Supabase Gate, Security Audit, Unit&Integration,
  TS Security) — coincide con la referencia del encargo.
- Entorno: repo re-clonado (sandbox reciclado); bun 1.3.14; `.env` + `.env.e2e-run`
  restaurados (no versionados); config E2E validada (check-e2e-config OK, replay sin deriva,
  verify-remote-e2e PREPARADA).

## Bitácora

### 2026-12-06 (sesión 1 — misión en curso)
- Recuperación completa (arriba). Expediente PILOT-007 creado.
- **LÍNEA A — preflight completado (read-only)**: CostproBD = PostgreSQL 17.6
  (wthkddeleylijmonclxg); schema `app_time` AUSENTE; RPC `get_business_date_info` AUSENTE
  (PGRST202 vía PostgREST anon); `validate_operation_date` = implementación ANTIGUA con
  `AT TIME ZONE 'America/Havana'`; 27 RPCs lo invocan; ledger termina en `20260615000003`
  (no es fuente de verdad); SIN versiones parciales; función PILOT-003 presente (mecanismo
  de aplicación previo verificado); backups: walg_enabled, sin PITR. Evidencia y definición
  ANTERIOR del gate (rollback) en `download/pilot007-linea-a/` (copia de trabajo).
- **LÍNEA A — CostproE2E re-validada**: `pilot005-apply-e2e.mjs --apply` (idempotente):
  HTTP 201, pgrst reload 201, **10/10 vectores de paridad PASS**, 33 transiciones, reglas
  2026f, gate sin `AT TIME ZONE` + con autoridad versionada, RPC `get_business_date_info`
  operativa.
- **LÍNEA A — compatibilidad de despliegue**: Vercel Production READY en `50514ea0a`
  (= main actual, incluye endpoint `/api/business-date` con lógica source=db preferente).
- **LÍNEA A — script gobernado creado**: `scripts/pilot005-apply-prod.mjs` (patrón
  pilot003-apply-prod + vectores pilot005-apply-e2e; guard CP-INFRA-019 con doble flag
  `--target prod --confirm-prod` + `ALLOW_PROD`/`ALLOW_PROD_WRITE`; aborta si hay estado
  parcial; captura definición ANTES/DESPUÉS del gate; post-verificación completa).
  `--check` ejecutado: condiciones correctas para aplicar.
- **LÍNEA A — APLICACIÓN EN PRODUCCIÓN COMPLETADA (2026-12-06T13:19Z)**:
  `scripts/pilot005-apply-prod.mjs --target prod --confirm-prod` (Management
  API, guard CP-INFRA-019 doble flag, autorización expresa §0.1). HTTP 201 +
  pgrst reload 201. **POST-VERIFICACIÓN COMPLETA**: 33 transiciones · reglas
  2026f · RLS policies · ACL anon+authenticated · gate SIN AT TIME ZONE y CON
  `app_time.current_business_date` · **10/10 vectores de paridad EN
  PRODUCCIÓN** · fail-closed horizonte (2042→ERR_TIME_RULES_UNCOVERED) ·
  pre-piso→NULL · **gate comportamiento real**: hoy pasa, +1d→ERR_FUTURE,
  −7m→ERR_BACKDATED, −5m pasa · **contrato**: `get_business_date_info()` por
  PostgREST anon (vía EXACTA del endpoint) → HTTP 200 `businessDate
  2026-12-06, rulesVersion 2026f` · endpoint productivo 401 sin sesión
  (withAuth) · **cero escrituras comerciales**. Definiciones ANTES/DESPUÉS
  del gate guardadas (rollback). **La corrección temporal queda DESPLEGADA en
  las DOS capas; la ventana de riesgo 04:00–05:00 UTC queda ELIMINADA.**
- **LÍNEA B — DIAGNÓSTICO COMPLETO** (expediente §3): matriz de 11 operaciones
  de producto LOCAL + 17 del CATÁLOGO MAESTRO + lecturas residuales + 5
  piezas clasificadas fuera de alcance. Estado vivo verificado (RLS products/
  product_variants/price_change_history/storage, 9 RPC de maestro certificadas).
- **LÍNEA B — GATEWAY IMPLEMENTADO**: dominio `src/server/productos/`
  (contracts+service+maestro+http) + **25 rutas** `/api/catalog/**`
  (withAuth por-recurso / withStoreAccess por-tienda). RPC transaccional nueva
  `bulk_update_product_prices` (migración `20261206120000`, SECURITY INVOKER,
  ACL sin anon) — corrige 2 defectos reales: historial de precios masivos
  PERDIDO (RLS rechazaba el insert sin tenant) y auditoría old==new.
  Consumidores migrados: useProducts (9 mutaciones), useMasterCatalog (todo),
  catalog-service (imágenes+GC server-side), CatalogView (bulk categoría/
  visibilidad), 5 modales de catálogo/maestro/gobernanza, BulkPriceIncrement
  (deshacer). **Cero acceso Supabase residual en el dominio.**
- **LÍNEA B — PRUEBAS**: +29 unit gateway · suites actualizadas (hooks 296 ·
  components 1388 · services+server 280) · **E2E catalog-write-gateway 16/16**
  (401×8 · 400 · 403 storeId manipulado · 404 ajeno rol no-admin · round-trip
  real create→update→bulk-price→toggle→delete→ausencia · lecturas maestro)
  · regresión inventory-integrity+pos-checkout **52/52** · net-zero PASS.
  Gates: AST **prune 512→443 entradas (360→319 puntos)** · SEC-TS · SEC-003 ·
  BOLA · Contract · SQL static · SQL live contra PRODUCCIÓN TODO PASS ·
  Writers · tsc 0 · eslint 0.
- **LÍNEA B — PR #1798 ABIERTO** (rama feat/catalogo-write-gateway-20261206):
  1ª tanda CI: TypeCheck falló por 3 errores TS en el test del gateway
  (storeId de bulk-category + null en findMasterBySku) y el workflow E2E por
  deriva del manifiesto de replay (migración nueva) → **corregidos**
  (afbcbc53e: tests + firma string|null + manifiesto regenerado 11b1aa90…).
- **LÍNEA C — COMPLETADA**: `e2e/fixtures/signin-retry.ts` (clasificador +
  reintentos acotados 3×, backoff 500/1500ms) aplicado a los 3 puntos de la
  deuda (session.fixture.signIn, freshAuthHeaders — agotado en run aislado
  LANZA en vez de skip —, global-setup). `createTestStore/deleteTestStore
  {ephemeral:true}` (sin consumir paridad A/B de pilotos, fail-closed).
  `warehouse-material-request.spec.ts` **integrado al filtro CI** — 8/8 en
  modo reuse+ephemeral + regresión 39/39 + unit clasificador 10/10.
- **LÍNEA D — COMPLETADA**: `parseDivizaUpdatedAt` del scraper usa la
  AUTORIDAD VERSIONADA (nuevo helper `havanaOffsetMinutesAtLocalWallTime` en
  havana-rules.ts, extensión aditiva). Regla manual DST eliminada (estaba
  1h desfasada desde 2026-11-01 por la excepción 2026f). Fronteras probadas
  (1-nov-2026 SIGUE UTC−4 = regresión clave; 2027-11-07 real; fail-closed).
  58/58 + 39/39 API de tasas.
- **LÍNEA E — COMPLETADA** (expediente §6): matriz por dominios medida
  (319 puntos/111 archivos/443 entradas) · **39 escrituras residuales**
  clasificadas (0 críticas; 2 altas: permisos useRoles + auditoría
  audit-service; 5 medias: POS post-venta, transferencias, maestro de
  partes, recepciones FIX-04, FC plantillas) · **dictamen: la etapa de
  Arquitectura puede declararse CERRADA en su objetivo (frontera de
  escritura crítica), con plan recomendado PILOT-008 (permisos+auditoría) y
  PILOT-009 (transferencias + POS post-venta + maestro de partes)**.

## Sesión 3 (2026-12-06, continuación post-merge) — integración C/D y cierre

Continuación desde la interrupción exacta: «la migración del Catálogo se
reportó aplicada en CostproBD; las sondas fallaron por falta de casts
explícitos de arrays». Detalle completo:
`docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-007/WORKLOG.md` (certificación
post-merge: §7 del DIAGNOSTICO).

- **RECUPERACIÓN**: repo re-clonado; main `0e61019d5` = merge #1798
  (verificado); ramas C `25e7c2b24` y D `6c4dd32be` inspeccionadas; grafo
  reconstruido — el commit C de la rama D (`a4f75eed5`) tiene árbol IDÉNTICO
  al head de C (misma implementación, SHA distinto); árbol limpio, sin
  stashes con trabajo.
- **LÍNEA A CATÁLOGO — CASO A (APLICADA Y VERIFICADA)**: sonda read-only con
  casts explícitos (`ARRAY[]::uuid[]`): **24/24 PASS** — función presente sin
  sobrecargas · firma exacta `(uuid, uuid[], uuid[], text, text, numeric,
  jsonb)` · SECURITY INVOKER (prosecdef=false) · search_path=public,pg_temp ·
  definición = migración fusionada (20/20 fragmentos) · ACL correcta
  (authenticated/service_role EXECUTE; anon/PUBLIC sin) · RLS intacta ·
  PostgREST anon 401 permission denied (schema cache operativo) · **7/7
  guards no mutantes** rechazan ANTES de cualquier UPDATE/INSERT · datos
  comerciales SIN alteración (452/0/0). NO se re-aplicó el SQL. El fallo de
  la sesión anterior era de la SONDA (arrays sin cast), no del objeto.
- **GOBERNANZA**: creado `scripts/pilot007-apply-prod.mjs` VERSIONADO (guard
  CP-INFRA-019, doble confirmación, rechazo controlado si ya aplicada,
  post-verificación 24 checks, sondas no mutantes) + registro en
  `writers.manifest.json`. Probado en los 3 modos (bloqueo / --check 24/24 /
  rechazo controlado).
- **LÍNEA B — CERTIFICADA POST-MERGE**: revisión técnica del código
  fusionado (cubre el hueco del bot Codex — sin revisión por límites de uso,
  0 threads inline): 13 invariantes verificados (useProducts/useMasterCatalog
  sin Supabase residual, 25 rutas, RPC canónicas del maestro solo server-side,
  bulk price transaccional, deshacer por gateway, SKU inmutable por tipo,
  anti-duplicados, GC server-side, precio/coste/stock por tienda).
- **LÍNEA C — PR #1799 FUSIONADO** (`2911cabdf`): rebase limpio sobre
  `0e61019d5` (head `44d2db312`, diff exacto 8 archivos +397/−49);
  validación: unit 10/10 · material requests 8/8 MODO CI (efímera; C7
  persistencia real; C8 RLS) · **filtro CI COMPLETO 141/141** (0 fail/0
  flaky/0 skipped) · net-zero · typecheck/eslint 0 · 8 gates. Checks del
  HEAD: **8/8 SUCCESS**. El spec de Solicitudes de Materiales corre AHORA en
  el filtro automático de CI (no manual).
- **LÍNEA D — PR #1800 FUSIONADO** (`fc042175f5c3`): commit D aislado por
  `rebase --onto` (sin el C duplicado) sobre main post-C (head `568cb2563`,
  diff exacto 4 archivos +171/−25); reejecutadas las pruebas sobre la rama
  final: 58/58 (diviza 29 + havana-rules 29) + API de tasas 33/33 ·
  fronteras 2026f/2027/2028/fail-closed PASS · 4 gates · 0 secretos. Checks
  del HEAD `568cb2563`: **8/8 SUCCESS**.
- **LÍNEA E — RECERTIFICADA POST-MERGE**: métricas sobre main final
  `fc042175f5c3`: **319 puntos / 111 archivos / 443 entradas allowlist**
  (baseline PILOT-006: 360 / 122 / 512 → Δ −41 / −11 / −69 CONFIRMADO
  post-merge). 39 escrituras residuales re-confirmadas con misma
  clasificación (0 críticas · 2 altas · 5 medias · 3 bajas). Excepciones
  legítimas intactas.
- **VERIFICACIÓN FINAL §9**: 0 PRs de PILOT-007 abiertos · checks por HEAD
  exacto verificados (#1798 6/6 · #1799 8/8 · #1800 8/8) · main `fc042175f5c3`
  3/3 checks SUCCESS · Vercel Production READY para `fc042175f5c3` ·
  CostproE2E net-zero · CostproBD sin alteración de datos comerciales ·
  AMBAS migraciones aplicadas y verificadas por objetos/contratos (no solo
  ledger) · funciones desplegadas = repositorio · AST/allowlist recalculados
  sobre el SHA final.
- **DICTAMEN**: **PILOT-007 CERRADO Y CERTIFICADO** — frontera de escritura
  crítica CUBIERTA (cero escrituras críticas directas desde navegador); la
  arquitectura COMPLETA conserva 39 escrituras residuales clasificadas con
  plan: PILOT-008 (Permisos+Auditoría server-side — deuda ALTA),
  PILOT-009 (Transferencias + POS post-venta + Maestro de Partes),
  PILOT-010 (Recepciones FIX-04 + plantillas FC + deuda baja). Nada de esto
  se implementó en PILOT-007.
