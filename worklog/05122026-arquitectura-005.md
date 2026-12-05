# WORKLOG 05122026 — Arquitectura · Inventario Incremento 6 (ADNEGOCIO-ARCH-INVENTORY-PILOT-006)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-006/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (quinto de la serie arquitectura — sufijo
> `-005`, continuación de `04122026-arquitectura-004.md` de PILOT-005; fecha de creación
> de esta misión: 05/12/2026).

## Estado de la misión: CERRADA Y FUSIONADA ✔ (certificación post-merge abajo)

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-006 — Solicitudes de Materiales: gateway de operaciones, autorización y trazabilidad |
| SHA inicial de `main` | `39b6930ea0f49dbe9811bb7351d3c2261236bf20` (merge PR #1794 — cierre documental PILOT-005; verificado contra GitHub API; Vercel Production READY dpl_74gZVdMq) |
| **SHA final de `main`** | **`644c0be7a705c6dd567501e8128d7d3f160cf67d`** (merge PR #1796) |
| Rama | `feat/solicitudes-materiales-gateway-20261205` |
| PR | **#1796 FUSIONADO** (método merge commit) · HEAD certificado `bdca4d4fb` con **8/8 checks SUCCESS** (incl. E2E Aislado) + Vercel Preview READY |
| PR ajeno NO tocado | #1795 (landing consistencia — misión ajena) |
| AST baseline main | 369 puntos / 124 archivos → **360/122 tras la misión** (allowlist prune oficial 521→512; 9 puntos del dominio retirados) |
| Migraciones SQL | **NINGUNA** (las 6 RPC existentes cubren toda la semántica; cero DDL, cero cambios de reglas) |

## GATE §1 — Cierre real de PILOT-005 (comprobado en SOLO LECTURA, 2026-12-05)

**Migración `20261205000000` (autoridad temporal) en CostproBD (producción): PENDIENTE.**

- No registrada en el ledger (`supabase_migrations.schema_migrations` termina en
  `20260615000003`; las migraciones posteriores se aplican vía Management API sin
  registrar ledger — la función de PILOT-003 sí existe en producción).
- Schema `app_time` AUSENTE; RPC `get_business_date_info` AUSENTE (42883).
- **El gate de escritura de producción `validate_operation_date` sigue usando
  `AT TIME ZONE 'America/Havana'` (tzdata del engine 17.6, atrasado).**
- `/api/business-date` en producción degrada EXPLÍCITAMENTE a `source='server-rules'`
  (módulo TS con la MISMA data versionada IANA 2026f — comportamiento previsto por
  la decisión A2 de PILOT-005, jamás la fecha del navegador).
- **Conclusión de las dos capas: la corrección temporal NO está desplegada en
  producción.** Riesgo activo documentado: ventana diaria 04:00–05:00 UTC
  (00:00–01:00 Habana), 1 rechazo fail-closed `ERR_FUTURE_DATED_DOCUMENT` para
  usuarios reales con el default del formulario, hasta que el propietario autorice
  la aplicación.
- **Acción de esta misión: NINGUNA sobre producción** (restricción expresa del
  encargo; no se ejecuta una segunda implementación temporal). Aplicación queda
  como PENDIENTE DE AUTORIZACIÓN con la evidencia preparada
  (docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-006/DIAGNOSTICO.md §2).

## Resumen técnico esencial (lo que la siguiente sesión necesita saber)

1. **Dominio diagnosticado completo** (expediente §3–6): consumidores =
   MaterialRequestsView (listado con embeds + transiciones submit/confirm/reopen/
   void con nombre de unión FIJA — no RPC arbitraria) + MaterialRequestFormModal
   (crear/editar RPC + catálogos warehouses/production_orders + búsqueda products).
   Sin más consumidores ni rutas previas. Modelo SC-2-07 (Res. 11/2007 MFP):
   `material_requests` + `material_request_items`, numeración SM-NNNNNN-YYYY por
   tienda/año, snapshots servidor, RLS multitienda, auditoría por transición.
2. **Máquina de estados**: draft → in_review → confirmed (terminal; registra
   datos 7 y 8) | voided (terminal, desde draft|in_review); reopen in_review→draft
   (contador+motivo). **Confirm NO toca inventario** (documento logístico; el
   retiro físico es dominio Vales de Salida). Auto-aprobación permitida (semántica
   actual preservada). FOR UPDATE en todas las transiciones → concurrencia
   controlada; idempotencia: create por clave explícita, transiciones por guard
   de estado (la máquina ES el mecanismo — no se añaden claves).
3. **Diseño**: dominio propio `src/server/solicitudes-materiales/` +
   rutas `/api/material-requests/**` (listado, form-data, products/search,
   create, update, submit/confirm/reopen/void). withAuth/withStoreAccess + Zod +
   assertStoreAccess + loadRequestState (404 ajeno / 403 incoherente) + RPC con
   JWT (p_user_id null — actor auth.uid()). Confirm refuerza server-side el rol
   documentado admin/manager/encargado (brecha: cualquier miembro podía llamar
   la RPC directo). **Sin migración SQL.**
4. **Consumo temporal (NO alteración)**: el default de fecha del formulario pasa
   de `hoyLocal()` (raw `new Date()`) a `todayBusinessDay()` (núcleo PILOT-005,
  reglas versionadas) — idéntico resultado para navegadores Habana, alineado con
   los módulos hermanos (ValeSalidaCreateModal, InventoryAdjustmentModal).
5. **Entorno**: bun 1.3.14; repo re-clonado; `.env`/`.env.e2e-run` locales
   regenerados; E2E SOLO contra CostproE2E; producción SOLO LECTURA.

## Bitácora de sesiones

### 2026-12-05 (sesión 1 — misión completa)
- Recuperación: 6 worklogs raíz + expedientes PILOT-003/004/005 + política temporal
  + test policy leídos íntegros. GitHub: main `39b6930ea`, PR #1795 ajeno abierto.
- Gate §1 ejecutado (sondeo read-only Management API a CostproBD): migración
  temporal PENDIENTE en las dos capas — evidencia en el expediente §2. Producción
  sin escrituras.
- Fase A completa: matriz de consumidores, modelo de datos, máquina de estados,
  6 RPC inspeccionadas (SQL completo + estado vivo en CostproE2E read-only).
- Fases B/C: gateway `src/server/solicitudes-materiales/` + 8 rutas
  `/api/material-requests/**` + migración de los 2 consumidores (cero acceso
  Supabase residual en el dominio) + `todayBusinessDay()` en el formulario.
- Fase D: 38 unit del gateway + suites locales por directorios (164+1372+1937+39)
  + gates AST (prune 521→512)/SEC-TS/SEC-003/BOLA/Contract/Writers/SQL VERDES +
  **E2E material-request 8/8 (dos corridas, modo create)** + pos-checkout 24/24 +
  fin011+pos 40/40 + A/B del filtro CI completo (rama 4 fallos vs MAIN 6 fallos
  — flake auth del entorno aislado PREEXISTENTE, documentado) + higiene net-zero
  (residuos limpiados por canal canónico).
- Documentación: expediente PILOT-006 (DIAGNOSTICO + WORKLOG) + este worklog raíz.
- PR **#1796** abierto (gateway + migración de consumidores + expediente + este worklog;
  marcador CP-BRA-001 con IDs existentes). 2 iteraciones de CI: (1) tsc del test con
  `as const` (items readonly) → fix local re-verificado; (2) gate CP-BRA-001 encontró
  «POS-020» (nombre de un test E2E citado como ID en el cuerpo) → cuerpo corregido y
  job re-ejecutado. **HEAD `bdca4d4fb`: 8/8 checks SUCCESS** (CI · Test Coverage ·
  Security Audit · TypeScript Security · UI Supabase Gate · Allowlist · Unit &
  Integration · **E2E Aislado SUCCESS**) + **Vercel Preview READY**
  (costpro-mzuh23dcl) → **merge `644c0be7a` en main**.

## CERTIFICACIÓN FINAL (post-merge, 2026-12-05)

| Campo | Valor |
|---|---|
| Merge en `main` | **`644c0be7a705c6dd567501e8128d7d3f160cf67d`** (PR #1796, método merge) |
| Checks del HEAD exacto del PR (`bdca4d4fb`) | **8/8 SUCCESS** — TypeCheck+Lint+Unit+Build · Unit & Integration Tests · Security Audit · TypeScript Security Checks · UI Supabase Direct Access Gate · Allowlist Review · **E2E Aislado (project) SUCCESS** · Vercel Preview Comments |
| Vercel Preview del PR | READY (`costpro-mzuh23dcl-nardian90s-projects.vercel.app`, sha `bdca4d4fb`) |
| Checks post-merge en `main` @ `644c0be7a` | **6/6 SUCCESS** (CI · Unit & Integration · Security Audit · TS Security · Allowlist · UI Supabase Gate) |
| Vercel Production | **READY para `644c0be7a`** (`costpro-p8pn52f68-nardian90s-projects.vercel.app`) |
| Datos productivos | **CERO ESCRITURAS** en CostproBD durante TODA la misión (solo lecturas read-only del gate §1) |
| Migración `20261205000000` en producción | **SIGUE PENDIENTE de autorización del propietario** (ver GATE §1 — riesgo ventana 04:00–05:00 UTC activo) |
| Repositorio local | sincronizado a `main` @ `644c0be7a`; PM2 restaurado con el `.env` PRINCIPAL |

### Categorías de cierre (por resultado)

- **Diagnosticado**: consumidores (2 UI + navegación + badge), modelo de datos,
  máquina de estados SC-2-07, 6 RPC (SQL + estado vivo), gate §1 de producción.
- **Implementado**: gateway `src/server/solicitudes-materiales/` + 8 rutas
  `/api/material-requests/**` + migración de consumidores + refuerzo del rol
  confirm + `todayBusinessDay()` en el formulario.
- **Probado**: 38 unit del gateway + 3505 tests locales por directorios + 7 gates
  de seguridad + E2E material-request 8/8 ×2 + pos-checkout 24/24 + fin011+pos
  40/40 + higiene net-zero.
- **Fusionado**: PR #1796 → main `644c0be7a` (este worklog raíz incluido).
- **Desplegado**: Vercel Production READY `644c0be7a` (código). Las RPC del dominio
  NO requieren despliegue (ya existían — la puerta las invoca con JWT).
- **Verificado en producción**: NO APLICA a datos (cero escrituras). El código
  desplegado sirve la puerta; el gate §1 (autoridad temporal) verificado en modo
  lectura: **pendiente en las dos capas**.
- **Pendiente de autorización**: aplicar `20261205000000` a CostproBD (propietario).

## Deuda restante y pendientes reales

1. **Aplicar `20261205000000` a CostproBD** (ACCIÓN DEL PROPIETARIO — ya documentada
   en PILOT-005; el gate §1 de esta misión confirmó con evidencia que sigue
   pendiente en las DOS capas: RPC de contrato AUSENTE y gate SQL con tzdata
   atrasado. Riesgo activo: ventana 04:00–05:00 UTC diaria).
2. **Endurecer signIn de specs contra el flake de Supabase Auth** (invalid_credentials
   transitorio, documentado en PR #1738 para provisioning): extender los reintentos
   acotados a `session.fixture.signIn` / `freshAuthHeaders` — fuera del alcance de
   PILOT-006 (evidencia del A/B local: rama 4 fallos vs main 6 fallos, misma firma).
3. `warehouse-material-request.spec.ts` fuera del filtro CI (disponible por
   workflow_dispatch; modo correcto documentado: E2E_STORE_FIXTURE_MODE=create).
4. Mutaciones del dominio Catálogo (CRUD en useProducts.ts) — siguiente puerta de
   escritura, deuda heredada de PILOT-005.
5. `diviza-scraper` con aproximación manual de offset — candidato a la autoridad
   versionada (heredada de PILOT-005).
