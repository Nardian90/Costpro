# WORKLOG — ADNEGOCIO-ARCH-INVENTORY-PILOT-005
## Business-Day Authority + POS Products Read Gateway

**Sesión:** 2026-12-05 · **Base inicial:** `main` @ `ee004a17d0c0530fe047692581b8a440d8233aa2`
· Worklog raíz obligatorio: `worklog/04122026-arquitectura-004.md`.

---

## FASE A — Recuperación y diagnóstico real

| Verificación | Resultado |
|---|---|
| `main` HEAD inicial | `ee004a17d0c0530fe047692581b8a440d8233aa2` — SUPERIOR al snapshot del encargo (`39d18b573`): #1789 (Cajero Express) y #1790 ya fusionados; #1791 (docs landing) abierto y ajeno |
| Contexto obligatorio | worklogs raíz `04122026-arquitectura{,-002,-003}.md` + `04122026-ventas-cajero-express.md`; DIAGNOSTICO/WORKLOG PILOT-003/004; POLITICA_TEMPORAL_2026-10-18; PULL_REQUEST_TEST_POLICY; waiz/PILOT-004 — LEÍDOS íntegros |
| Entorno | bun 1.3.14 · repo re-clonado · `.env`/`.env.e2e-run` locales · claves E2E vigentes (centinela OK) · build local OOM preexistente (CI autoritativo) |
| Línea base AST | (medir al implementar — referencia PILOT-004: 371/125, allowlist 526) |

### A1 — Matriz tzdata (COMPLETA — ver DIAGNOSTICO §2)

- Regla oficial: IANA 2026f (2026-10-27) — Cuba sin retroceso 01/11/2026, UTC−4 hasta 2027-11-07.
- **Correcto**: Chromium 159. **Atrasados**: Node 24.23, bun 1.3.14, PG 17.11 (E2E), PG 17.6 (PROD).
- Ventana de divergencia diaria: 04:00–05:00 UTC (00:00–01:00 Habana) hasta nov-2027.
- Sondeos re-verificables: `scripts/phase-a1-probe-{js,chromium,db}.*` (fuera del repo, copias en el PR si aplica).

### A2 — Arquitectura decidida (ver DIAGNOSTICO §3-4)

- Tabla de reglas versionada (`2026f`, 32 transiciones 2024→2040 @ 05:00Z) en SQL + TS con paridad.
- `validate_operation_date` sobre la tabla de reglas (firma/ERs/piso/tope intactos).
- Contrato `/api/business-date` + hook `useBusinessDate` (staleTime hasta la próxima transición).
- Núcleo `todayBusinessDay`/`businessDayOf`/`tzOffsetMinutes` sin ICU para Havana.
- Fix E2E-INV-008 (reloj −65 min) revisado: sustituible por pruebas de límite con autoridad única.

## FASES B+C — Implementación PR A (COMPLETADA — PR #1792 fusionado)

| Artefacto | Detalle |
|---|---|
| Autoridad TS | `src/lib/time/havana-rules.ts` (IANA 2026f; 32 transiciones verificadas; horizonte 2024→2041; fail-closed `ERR_TIME_RULES_UNCOVERED`; fallback Intl SOLO pre-divergencia) |
| Núcleo rewired | `period-attribution.ts` (todayBusinessDay/businessDayOf/tzOffsetMinutes/window/instantFor), `operative-date.ts`, `report-model.ts`, `sales-dashboard/periods.ts` — cero ICU del runtime para Havana; auditados y clasificados sin cambio: anti-ban (horas 9–21 fuera de la ventana afectada), ipv-ventas/format (partes), gaceta (display), diviza-scraper (deuda documentada) |
| Migración SQL | `20261205000000_autoridad_temporal_dia_negocio.sql`: schema `app_time` (havana_transitions 33 filas + rules_meta versionado, RLS público-lectura) + funciones fail-closed + RPC `get_business_date_info()` (ACL anon+authenticated) + `validate_operation_date` sobre la autoridad (firma/ERs/piso/tope INTACTOS) |
| Aplicación | CostproE2E vía Management API (`scripts/pilot005-apply-e2e.mjs`, guard `assertIsolatedDb`, idempotente, pgrst reload) — POST-VERIFY 33 filas/version 2026f/gate sin AT TIME ZONE/**10/10 vectores de paridad PASS**/RPC 200 por PostgREST |
| Contrato | `GET /api/business-date` (withAuth — gate SEC-003; source `db` preferente, `server-rules` transicional explícito, 503 fail-closed) + `useBusinessDate` (staleTime dinámico hasta nextTransition − 90 s, refetch focus/reconnect/5 min) + `OperationDatePicker` (max autoritativo del contrato + señal accionable) |
| E2E-INV-008 | reloj −65 min SUSTITUIDO: reloj del navegador clavado en `04:30Z del día canónico D` (antigua ventana de divergencia, firma del fallo CI) + aserción pantalla↔contrato↔BD (`#operation-date-input` = D) + contrato con apiHeaders |
| Tests | +24 unit autoridad; tests con premisa tzdata-vieja corregidos (ipv-day-label, operative-date, received-services-vs-sales, sales-dashboard-periods, sales-rhythm); tsc 0 (exit propio); E2E local 90/91 (flaky ECONNREFUSED del server dev) + 28/28 re-run + net-zero |

## FASES D+E+F — Parte B POS Products Read Gateway (COMPLETADA — PR #1793 fusionado)

- Matriz Fase D completa en DIAGNOSTICO §6 (consumidores, fuera de alcance,
  reglas innegociables verificadas).
- Gateway: `src/server/productos/` (contracts/http/service) + `GET /api/pos/products`
  (withAuth + withStoreAccess + Zod búsqueda ≤100/página ≤500). RPC canónica
  `get_products_for_pos` invocada con JWT del usuario — SIN reimplementación
  (unit: sin `.from` directo), SIN service_role, 403 con storeId manipulado.
- Consumidores migrados: useProducts/useSuspenseProducts/prefetchProducts +
  POSExpressMode.runServerSearch (Cajero Express) — queryKeys, invalidaciones,
  staleTime y snapshot offline intactos; Caso H de paridad actualizado a la puerta.
- Tests: +13 unit gateway; E2E local 52/52 (pos-checkout + inventory-integrity,
  E2E-POS-020 venta real Express) + net-zero; suites locales 0 fallos.
- Prune oficial de allowlist: **526 → 521** (5 puntos retirados).

## CERTIFICACIÓN (PRs, CI, Vercel, producción)

- PR A **#1792 FUSIONADO** → `main` @ `ed4147eeb` — HEAD `7b3b892f2` 10/10 checks
  SUCCESS (incl. E2E Aislado + Security Audit tras fix SEC-003 withAuth) ·
  post-merge main 8/8 SUCCESS · Vercel Production READY (dpl_3akrbYvw…).
- PR B **#1793 FUSIONADO** → `main` @ `9dc9b2510` — HEAD `99825c193` 8/8 checks
  SUCCESS (incl. E2E Aislado) · post-merge main verificado al cierre · Vercel
  Production despliegue de `9dc9b2510` verificado al cierre.
- Producción de datos: SIN ESCRITURAS (CostproBD solo lectura). Migración solo
  en CostproE2E; aplicación a producción PENDIENTE de autorización del propietario
  (compatibilidad source='server-rules' documentada mientras tanto).
- Deuda: ver worklog raíz §Deuda restante (aplicar migración a CostproBD,
  regeneración anual de reglas, puerta de escritura Catálogo, PILOT-006).
