# WORKLOG 06122026 — Arquitectura · Inventario Incremento 7 (ADNEGOCIO-ARCH-INVENTORY-PILOT-007)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-007/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (sexto de la serie arquitectura — sufijo
> `-006`, continuación de `05122026-arquitectura-005.md` de PILOT-006).

## Estado de la misión: EN CURSO — Líneas A/C/D/E completadas; PRs de B/C/D en CI; pendientes: merge, migración de catálogo a producción y cierre documental

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — Catalog Write Gateway + Migraciones de Producción Autorizadas + E2E Reliability + Auditoría Global de Cierre Arquitectónico |
| SHA inicial de `main` | `50514ea0a0b8385e77678781045885637cb506d3` (merge PR #1795 landing consistencia; verificado contra GitHub API; 0 PRs abiertos; 8/8 checks SUCCESS en el HEAD) |
| Vercel Production al inicio | READY para `50514ea0a` (costpro-qjyrbgc20) |
| Autorización del propietario | **EXPRESA (§0 del encargo)**: aplicación en CostproBD de `20261205000000` + migraciones aditivas necesarias de PILOT-007 tras validación en CostproE2E |
| Líneas | A: autoridad temporal en producción · B: Catalog Write Gateway · C: E2E Auth + cobertura Material Requests · D: diviza-scraper · E: auditoría global de cierre |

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
