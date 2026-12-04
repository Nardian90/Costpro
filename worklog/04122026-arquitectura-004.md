# WORKLOG 04122026 — Arquitectura · Inventario Incremento 5 (ADNEGOCIO-ARCH-INVENTORY-PILOT-005)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-005/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (cuarto del día — sufijo `-004`).

## Estado de la misión: CERRADA — AMBOS PR FUSIONADOS ✔ (certificación post-merge en la bitácora)

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-005 — Business-Day Authority + POS Products Read Gateway |
| SHA inicial de `main` | `ee004a17d0c0530fe047692581b8a440d8233aa2` (incluye #1789 Cajero Express y #1790 landing polish — el snapshot del encargo `39d18b573` quedó superado; verificado contra GitHub API) |
| Rama PR A | `feat/autoridad-temporal-negocio-20261205` |
| Rama PR B | `feat/pos-products-gateway-20261205` (tras fusionar A) |
| PRs | (pendiente: abrir PR A y PR B) |
| PR ajeno NO tocar | #1791 (docs landing, abierto) · #1789 ya fusionado (no revertir su código) |

## Dos objetivos, dos PRs separados

- **OBJETIVO A (prioritario)** — Autoridad temporal del día de negocio: eliminar la
  divergencia tzdata navegador/Node/Bun/PostgreSQL con una fuente única versionada.
- **OBJETIVO B** — POS Products Read Gateway: `useProducts` / `get_products_for_pos`.

## HALLAZGO DEMOSTRADO (Fase A1, 2026-12-05) — tzdata real por runtime

La regla oficial es **IANA tzdata 2026f** (publicada 2026-10-27): Cuba NO retrocede el
01/11/2026; mantiene UTC−4 continuo desde 2026-03-08T05:00Z hasta 2027-11-07T05:00Z
(retrocede ese día). Fuentes: iana.org/time-zones/releases · timeanddate.com
(«Cuba keeps DST until Nov 2027»).

Matriz medida con sondas reales (vectores de la misión + transiciones):

| Runtime | Versión | Regla America/Havana nov-2026→ | Habana @ 2026-12-04T04:36:52Z | Veredicto |
|---|---|---|---|---|
| Chromium 159 (headless-shell del CI/local) | tzdata 2026f | **sin retroceso 01/11/2026** (04:59:59Z→−4; 05:00:00Z→−4) | **2026-12-04 00:36:52 (UTC−4)** | **CORRECTA** (coincide con la tabla de límites de la misión al segundo) |
| Node | v24.23.0 | retrocede 01/11/2026 (05:00:00Z→−5) | 2026-12-03 23:36:52 (UTC−5) | ATRASADA |
| Bun | 1.3.14 | ídem Node | ídem | ATRASADA |
| PostgreSQL CostproE2E | 17.11 | ídem | ídem | ATRASADA |
| PostgreSQL CostproBD (producción) | **17.6** | ídem | ídem | ATRASADA (idéntica a E2E — misma divergencia en producción) |

Evidencia exacta: `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-005/DIAGNOSTICO.md` §2
(sondas `scripts/phase-a1-probe-js.ts`, `-probe-db.mjs`, `-probe-chromium.ts` — el
instante del fallo CI de PILOT-004 reproduce la divergencia: Chromium dice 04/12,
Postgres dice 03/12).

**Corolario**: la ventana diaria de divergencia 04:00–05:00 UTC existe CADA DÍA desde
el 01/11/2026 hasta el 07/11/2027 (y afecta a usuarios reales de producción, no solo
al CI: el ICU de Node/Vercel y el tzdata de PG son viejos también).

**Importante**: la interpretación previa «Chromium tenía una regla nueva incorrecta»
queda REFUTADA — Chromium 159 lleva la normativa vigente correcta (2026f); los
atrasados son Node, Bun y ambos PostgreSQL.

## DECISIÓN ARQUITECTÓNICA (Fase A2) — Autoridad versionada, no `AT TIME ZONE`

1. **Supabase NO permite actualizar el tzdata del Postgres gestionado** por el
   proyecto (sin mecanismo soportado para el usuario; incluso actualizar 17.6→17.11
   no sirve: 17.11 medido ATRASADO). Una RPC basada en
   `AT TIME ZONE 'America/Havana'` seguiría equivocada.
2. **Tabla de reglas versionada (fuente única de la regla temporal)**:
   - SQL: `app_time.havana_transitions(starts_at_utc, offset_minutes, rule_version)`
     + funciones `app_time.current_havana_offset()`, `app_time.current_business_date()`
     (fail-closed `ERR_TIME_RULES_UNCOVERED` fuera del horizonte cubierto 2024→2041) +
     RPC pública `get_business_date_info()` → `{businessDate, timezone, serverInstant,
     rulesVersion, nextTransitionUtc}`.
   - TS: `src/lib/time/havana-rules.ts` con LA MISMA tabla (generada de Chromium 159
     = 2026f, 32 transiciones verificadas 2024→2040, todas a 05:00Z) + paridad
     probada contra los vectores de la misión.
   - `validate_operation_date` se reescribe para calcular «hoy» y el día del documento
     con la tabla de reglas (misma firma, mismos ERR_*, piso 6 meses intacto, gate
     estricto máx=HOY intacto). El resto de RPCs que la invocan no cambia.
3. **Contrato servido**: `GET /api/business-date` (servidor; prefiere la RPC de la BD
   `source=db`; si la RPC no existe aún en producción, calcula con el módulo TS
   `source=server-rules` — misma data versionada; degradación EXPLÍCITA y
   documentada, jamás la fecha del navegador) + hook `useBusinessDate()` (React
   Query, staleTime dinámico hasta la próxima transición − margen, refetch al
   reconectar/enfocar). El frontend no vuelve a calcular la fecha con su tzdata.
4. **Núcleo cliente/servidor**: `todayBusinessDay()`/`businessDayOf()`/
   `tzOffsetMinutes()` (period-attribution) dejan de usar `Intl` para
   `America/Havana` y usan el módulo de reglas → los 34 consumidores se corrigen de
   una vez, sin tocar cada formulario. `Intl` queda solo para formateo de pantalla y
   zonas NO-business.
5. **E2E-INV-008**: el fix `page.clock.install(now − 65 min)` se REVISA — con la
   autoridad canónica navegador y BD ya no discrepan; se sustituye por pruebas de
   límite (ventana 04:00–05:00 UTC con reloj controlado + coherencia pantalla↔BD).

## Notas de entorno

- bun 1.3.14 exacto; sandbox fresco (repo re-clonado; `bun install` OK).
- `.env` + `.env.e2e-run` restaurados localmente (jamás versionados; `.env*` en
  .gitignore verificado). Claves E2E del prompt VIGENTES (centinela OK).
- `bun run build` local: OOM preexistente del sandbox — CI autoritativo.

## Bitácora de sesiones

### 2026-12-05 (sesión 1 — misión en curso)
- Recuperación: worklogs raíz 001/002/003 + cajero-express leídos; expedientes
  PILOT-003/004; POLITICA_TEMPORAL; PULL_REQUEST_TEST_POLICY; waiz PILOT-004.
- GitHub verificado: main `ee004a17d` (#1789/#1790 fusionados, #1791 abierto ajeno).
- Fase A1 COMPLETA: matriz tzdata de 5 runtimes medida (tabla arriba); regla oficial
  confirmada con las fuentes de la misión; tabla de transiciones 2026f extraída de
  Chromium y verificada (32 transiciones 2024→2040 @ 05:00Z).
- Fase A2 decidida (arquitectura arriba); expediente PILOT-005 creado.
- Implementación PR A (commit `84010978f` en `feat/autoridad-temporal-negocio-20261205`):
  - `src/lib/time/havana-rules.ts` (autoridad versionada, fail-closed).
  - Núcleo rewired: period-attribution / operative-date / report-model /
    sales-dashboard/periods (34+ consumidores corregidos de una vez; audited:
    anti-ban WhatsApp [horas 9–21 fuera de la ventana afectada — sin cambio],
    ipv-ventas/format [partes, sin TZ], gaceta [display], diviza-scraper
    [aproximación técnica preexistente — deuda documentada]).
  - Migración `20261205000000` (app_time + gate sobre reglas + RPC contrato).
  - Endpoint `/api/business-date` + hook `useBusinessDate` + picker integrado.
  - E2E-INV-008: reloj −65 min SUSTITUIDO por prueba directa en la ventana de
    divergencia (04:30Z del día canónico) + aserción pantalla↔contrato.
- Validación local: TypeScript 0 errores · ESLint 0 · suites vitest completas por
  directorios VERDES (lib/work-dates/hooks 1983 · components 1372 · server+integ
  1514 · api/mig/valid 1591 · contracts/services/store/unit/ci/ui 414 · misc 653)
  · AST gate PASSED (sin nuevos accesos) · CP-BRA-001 PASS · Writers Gate OK
  (script pilot005 declarado isolationProtected con guard real).
- Migración APLICADA a CostproE2E (Management API + NOTIFY pgrst) — POST-VERIFY:
  33 filas, version 2026f, gate sin AT TIME ZONE, **10/10 vectores de paridad PASS**,
  RPC `get_business_date_info` visible por PostgREST (200 anon). PRODUCCIÓN SIN TOCAR.
- Contrato verificado EN VIVO contra la BD aislada: `/api/business-date` →
  `{"businessDate":"2026-12-04","source":"db","rulesVersion":"2026f",...}`.
- E2E local (filtro CI, BD aislada): **90/91** (1 fallo = ECONNREFUSED del
  servidor dev local — pm2 ↺1 — sin relación con el código) + net-zero PASS;
  re-run `inventory-integrity` **28/28** + net-zero. INV-008 PASADO con la
  prueba frontera nueva.
- CI PR A 1ª tanda: 8 SUCCESS + 1 FAIL (gate SEC-003: /api/business-date sin
  wrapper) → CORREGIDO con `withAuth` + apiHeaders en el E2E; Security Audit
  re-ejecutado → SUCCESS. Gate CP-BRA-001 del PR → cuerpo actualizado con la
  sección del template (NINGUNA regla modificada — se preservan) + rerun
  FAIL→SUCCESS. **PR A #1792 FUSIONADO** con 10/10 checks SUCCESS en el HEAD
  exacto `7b3b892f2` (E2E Aislado incluido) → **merge SHA `ed4147eeb`** en main.

### Parte B — POS Products Read Gateway (rama `feat/pos-products-gateway-20261205`, rebasada sobre `ed4147eeb`)
- Fase D (matriz en DIAGNOSTICO §6): RPC canónica `get_products_for_pos`
  (SECURITY DEFINER, guard has_store_access, imagen master-first, stock por
  tienda, búsqueda nombre/SKU/código/maestro, limit≤5000) invocada desde el
  navegador en: `useProducts` (10 consumidores), `prefetchProducts`
  (TerminalShell), `useSuspenseProducts` (0 consumidores) y DIRECTO en
  `POSExpressMode.tsx` (búsqueda de respaldo de Cajero Express). Mutaciones
  del hook = dominio Catálogo (CRUD), FUERA del alcance de lecturas POS.
- Fase E: dominio propio `src/server/productos/` (contracts/http/service) +
  ruta `GET /api/pos/products` (withAuth + withStoreAccess + Zod, búsqueda
  ≤100 y página ≤500). La puerta llama a la RPC con el JWT del usuario (RLS
  intacta); SIN clientes privilegiados; doble validación (puerta + cliente).
- Consumidores migrados: useProducts/useSuspenseProducts/prefetchProducts →
  apiFetch (queryKeys/invalidaciones/staleTime/snapshot offline PRESERVADOS);
  POSExpressMode.runServerSearch → apiFetch (cero acceso Supabase directo en
  las lecturas POS). Checkout/cobro intacto (create_sale_v2 sin cambios).
- Fase F: 13 unit del gateway + E2E local rama B **52/52** (pos-checkout
  completo + inventory-integrity, incluida E2E-POS-020 venta real Express) +
  net-zero PASS. Producción SIN tocar. PR B **#1793**.

---

## CERTIFICACIÓN FINAL (2026-12-05, cierre de la misión)

| Campo | Valor |
|---|---|
| SHA inicial de `main` | `ee004a17d` (inicio de la sesión; el snapshot del encargo `39d18b573` quedó superado por #1789/#1790/#1791 ya fusionados) |
| PR A | **#1792 FUSIONADO** (método merge) — merge SHA **`ed4147eeb`** · HEAD certificado `7b3b892f2` con **10/10 checks SUCCESS** (CI · Test Coverage · Security CI Gate · Security Audit · E2E Aislado · SQL Static · SQL DB Security · UI Supabase Gate · TS Security · Allowlist) + Vercel Preview |
| PR B | **#1793 FUSIONADO** (método merge) — merge SHA **`9dc9b2510`** · HEAD certificado `99825c193` con **8/8 checks SUCCESS** (CI · E2E Aislado · Security Audit · SQL/DB Security · UI Supabase Gate · TS Security · Allowlist [prune 526→521] · Vercel Preview) |
| Checks post-merge en `main` @ `ed4147eeb` | **8/8 SUCCESS** |
| Checks post-merge en `main` @ `9dc9b2510` | ver bitácora (CI · Unit & Integration al cierre) |
| Vercel Production | READY para `ed4147eeb` (dpl_3akrbYvwg3hqb4MMBtGzBYgR4iii) · despliegue de `9dc9b2510` verificado al cierre |
| Migración `20261205000000` | APLICADA y verificada SOLO en CostproE2E (10/10 vectores de paridad + RPC por PostgREST 200). **PRODUCCIÓN: PENDIENTE de autorización explícita del propietario** (DDL aditivo idempotente; mientras tanto el contrato degrada EXPLÍCITAMENTE a source='server-rules' con la misma data versionada — sin romper producción y jamás usando la fecha del navegador) |
| Datos productivos | **CERO ESCRITURAS** en CostproBD en toda la sesión (solo consultas read-only de diagnóstico) |
| Worklogs | raíz `04122026-arquitectura-004.md` (este archivo, fusionado vía #1792/#1793) · expediente `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-005/` (DIAGNOSTICO + WORKLOG) |

### Deuda restante y siguiente incremento

1. **Aplicar `20261205000000` a CostproBD** (acción del propietario, mismo
   procedimiento autorizado de PILOT-003; DDL aditivo idempotente: schema
   app_time + tabla de reglas + RPC + reescritura del gate). Tras aplicarla,
   `/api/business-date` pasará de `source='server-rules'` a `source='db'` en
   producción (mismo valor, autoridad literal de la BD).
2. Regeneración anual de la tabla de reglas desde la release IANA vigente
   (módulo TS + seed SQL + `rule_version`; el drift lo detecta y loguea el
   endpoint). Horizonte actual: 2041.
3. Mutaciones del dominio Catálogo (CRUD en useProducts.ts) → siguiente puerta
   de escritura (Catálogo), fuera del alcance de lecturas POS de PILOT-005.
4. Heredadas: `diviza-scraper` usa una aproximación manual de offset (ventana
   técnica de scraping, no documental) — candidato a la autoridad versionada;
   workflows de Vercel con triggers degradados (pendiente del propietario).
5. **PILOT-006 (candidato)**: Solicitudes de Materiales (`MaterialRequestsView`
   + `MaterialRequestFormModal`) con atención a las RPC dinámicas de
   aprobación/rechazo, autorización por tienda y trazabilidad de estados.
