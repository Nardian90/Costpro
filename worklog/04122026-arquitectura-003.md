# WORKLOG 04122026 — Arquitectura · Inventario Incremento 4 (ADNEGOCIO-ARCH-INVENTORY-PILOT-004)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-004/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (tercero del día — sufijo `-003`).

## Estado de la misión: RECUPERADA Y CERTIFICADA · FUSIÓN COMPLETADA (sesión 3) ✔

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — Vales de Salida Server-Side Atomic Data Gateway (+ sesión 3: recuperación y cierre del PR #1787) |
| SHA inicial de `main` | `8c75ca80bfc0405730bf365e70a11118f14009e5` (merge PR #1786) |
| Rama | `feat/inventario-vales-salida-gateway-20261204` |
| **HEAD corregido del PR** | `a2c1067ae` (fix `4b94fccd6` + docs `a2c1067ae`) · **merge en `main`: `bff1626eb`** (13:32 UTC, PR #1787 fusionado) |
| PR | **#1787 — fusionado** (autorización explícita del propietario en el encargo de la sesión 3, controles verdes en el HEAD exacto) |
| Métricas AST | 384→**371** puntos · 129→**125** archivos · allowlist 540→**526** (prune oficial) |
| Gateway | 7 operaciones nuevas en `src/server/inventario/` + 7 rutas API delgadas `/api/inventory/stock/vales/**` |
| Consumidores migrados | 4 (ValesSalidaView, ValeSalidaCreateModal, ValeSalidaDetalleModal, pos/ValeSalidaPanel) — cero acceso Supabase residual |
| Migraciones SQL de la misión | **NINGUNA** (las RPC existentes cubren la semántica) |
| Migración PILOT-003 `20261204150000` en producción | **APLICADA (sesión 1) por autorización explícita** (acción separada, previa al PR — evidencia en el expediente) |
| Fallo E2E del CI (sesión 3) | **E2E-INV-008 resuelto**: causa raíz = divergencia tzdata Chromium 159 (Habana UTC-4 desde nov-2026) ↔ Postgres 17.11 (UTC-5 estacional); ventana 04:00–05:00 UTC; fix = reloj controlado −65 min. Ver §Sesión 3 y §9 del DIAGNÓSTICO |

## Resumen técnico esencial (lo que la siguiente sesión necesita saber)

1. **Qué se migró**: el subdominio Vales de Salida completo al Gateway
   `src/server/inventario/`: listado documental con embeds exactos y paginación real,
   confirmación/anulación de vales «En Revisión» invocando las RPC existentes
   (`confirm_vale_salida`/`void_vale_salida` con su transacción y locks INTACTOS —
   `p_user_id: null`, actor `auth.uid()`), movimientos del vale, OTs activas + items
   (modal de creación y panel de Vender usan la MISMA operación), stock por lote.
2. **Invariantes preservadas**: numeración VS-NNNNNN-YYYY server-side, costos
   exclusivamente server-side (la RPC relee con lock), aislamiento multi-tienda
   (assertStoreAccess + loadValeState + RLS), idempotencia de confirmación (409
   ERR_NOT_PENDING sin dobles descuentos), anulación sin tocar stock, consumo de OT
   una sola vez, máquina de estados real (contempla `pending`), trazabilidad
   transaccional en las RPC.
3. **Defecto real corregido** (hallado por los tests pendientes): el hook
   `useMovimientosVale` usaba `storeId` como variable libre fuera de su firma —
   corregido en el componente (commit `6d3813172`); E2E re-certificado tras el fix.
4. **Los 5 tests de componentes** de la sesión anterior pasan: mocks actualizados al
   contrato del gateway (`{vales, hasMore}`, `{movements}`), aserciones async
   correctas, llamadas resueltas por URL+método (el listado también pasa por el mock
   — los índices antiguos apuntaban a la llamada equivocada).
5. **Writers Gate**: `scripts/check-pilot003-rpc.mjs` y `scripts/pilot003-apply-prod.mjs`
   quedan en `guardProtected` del manifest de escritores con el guard REAL
   (read-only/write) — check-writers OK.
6. **Build local OOM preexistente**: `bun run build` muere por SIGKILL en el sandbox
   (4GB) — demostrado IDÉNTICO en main@8c75ca8. El CI/Vercel del PR es autoritativo.
7. **E2E**: `inventory-integrity` 28/28 + smoke set completo del filtro CI 90/90 +
   guardrail net-zero PASS, todo re-certificado tras el fix del hook. Base exclusiva
   CostproE2E; CostproBD SOLO LECTURA.
8. **Pendiente del propietario**: revisión del PR (sin fusión automática) y los checks
   del CI en el HEAD `6d3813172`.

## Aplicación de la migración PILOT-003 a producción (2026-12-04, autorizada)

- Autorización explícita del propietario al inicio de la sesión 1.
- Pre-verificación read-only → aplicación vía Management API (HTTP 201 + NOTIFY pgrst
  reload 201) → post-verificación (SECURITY INVOKER, guards, ACL) → RPC visible por
  PostgREST (fail-closed ERR_UNAUTHENTICATED sin sesión).
- Cero datos productivos escritos: DDL aditivo de una función.
- El fallback PGRST202 del gateway de ajustes en producción DEJA de alcanzarse:
  la unidad transaccional RPC ya corre en producción.
- Scripts re-verificables y commiteados en el PR: `scripts/pilot003-apply-prod.mjs`
  (idempotente) y `scripts/check-pilot003-rpc.mjs` (probe read-only).

## Carpeta waiz/

`waiz/` contiene la documentación de continuidad de esta misión (copia del expediente
canónico para lectura rápida del propietario): `waiz/ADNEGOCIO-ARCH-INVENTORY-PILOT-004.md`.

---

## SESIÓN 3 (2026-12-04) — Recuperación y cierre del PR #1787 (E2E CI RECOVERY)

Encargo: retomar el PR #1787 exactamente donde quedó, diagnosticar el fallo
`E2E-INV-008` del job E2E aislado (115/116), corregir la causa raíz sin debilitar
la política temporal, revalidar y fusionar con controles verdes.

### Qué se encontró (estado real, GitHub API)

- PR #1787 abierto @ `1b99b5952`; SOLO «E2E Aislado (project)» en fallo (los
  otros 7 checks SUCCESS). Fallos previos: 04:11 UTC (2 fallos) y 04:36 UTC
  (1 fallo) — ambos dentro de la ventana 04:00–05:00 UTC.
- La clasificación previa «PREEXISTING/ambiental» del INV-008 era INCORRECTA.

### Causa raíz demostrada (evidencia completa en §9 del DIAGNÓSTICO)

**Divergencia de tzdata**: Chromium 159 calcula `America/Havana` = UTC-4 desde
nov-2026 (regla nueva); el Postgres 17.11 de Supabase usa UTC-5 estacional
(regla vieja) — verificado con consultas REALES a la BD aislada
(`'2026-12-04T04:36:52Z' AT TIME ZONE 'America/Havana'` = `2026-12-03 23:36:52`).
En la ventana **04:00–05:00 UTC diarios** el día de negocio del navegador queda
UN día por delante del día de la BD → el modal de ajuste defaultea 04/12 y la BD
imponía 03/12 → `ERR_FUTURE_DATED_DOCUMENT`. Reproducción local fiel con el
reloj del navegador clavado en el instante del fallo (default `2026-12-04`,
payload `2026-12-04T12:00:00.000Z`). El `timezoneId` ausente del contexto
Playwright NO es causa (zona explícita en Intl; serialización a mediodía
inocua). La política temporal de la BD no se debilita con el fix ni quedó
debilitada: el rechazo fue el gate funcionando con SU definición de día.

### Corrección (1 archivo: `e2e/flows/inventory-integrity.spec.ts`)

Reloj controlado sancionado (fechas de prueba): `page.clock.install(now − 65 min)`
antes de navegar en E2E-INV-008 — determinista en cualquier franja horaria y con
cualquier divergencia tzdata ≤ 1 h; sin fechas hardcodeadas; el flujo bajo prueba
se conserva íntegro (default del modal → validación → puerta → RPC → BD). Sin
debilitar aserciones. La arquitectura PILOT-004 quedó INTACTA (sin cambios de
código de producción; sin migraciones).

### Validación (CostproE2E, local — claves rotadas desde la Management API
### porque la service_role del prompt estaba revocada)

- Fix @ instante exacto del fallo CI y @ peor caso de la ventana (04:59:30Z):
  default `2026-12-03`, payload `2026-12-03T12:00:00.000Z`, ACEPTADA, stock 37,
  exactamente 1 movimiento +7.
- `inventory-integrity.spec.ts` completo: **28/28**.
- Filtro completo del CI: **116/116** + guardrail net-zero PASS.
- TypeScript 0 errores (heap 3 GB) · ESLint 0 errores · residuos del diagnóstico
  limpiados por canal canónico (guard 0/0).

### Deuda y siguiente paso

- **Deuda de producción (documentada)**: en la ventana 00:00–01:00 Habana-nueva
  el default del modal se rechaza 1 vez para usuarios reales (fail-closed; el
  usuario puede elegir el día anterior). Solución arquitectónica recomendada:
  **día de negocio servido por la BD** (RPC mínima + que los formularios usen
  el valor del servidor como default/tope) — candidato a PILOT-005 junto con la
  migración restante del dominio (`useProducts`/`get_products_for_pos`).
- La certificación post-merge (SHA final de main, checks, Vercel Production) se
  registra en este worklog tras la fusión (§Estado final de la fusión).

### Estado final de la fusión (certificación post-merge, 2026-12-04)

| Campo | Valor |
|---|---|
| PR | **#1787 FUSIONADO** a las 13:32:42 UTC (método merge) |
| Merge SHA en `main` | **`bff1626eb55db04274ab1198cd21075027acf427`** |
| HEAD corregido del PR | `a2c1067ae` (4b94fccd6 fix E2E-INV-008 + a2c1067ae docs) |
| Checks del HEAD exacto (previos a la fusión) | CI SUCCESS · Test Coverage SUCCESS · Security CI Gate SUCCESS · **E2E Aislado SUCCESS 116/116 (E2E-INV-008 aprobado, 0 flaky, 0 skipped)** · Vercel Preview READY (dpl_AF4ehiWo) · Allowlist/AST/Security/UI-gate/TS-security/Unit&Integration SUCCESS |
| Checks post-merge en `main` @ `bff1626eb` | 6/6 SUCCESS (TypeCheck+Lint+Unit+Build, Security Audit, TypeScript Security, Allowlist, UI Supabase Direct Access Gate, Unit & Integration) |
| Vercel Production | **READY** — dpl_44AMENnT para `bff1626eb` (costpro-lfkkk8qoo-nardian90s-projects.vercel.app; protección de deployment idéntica a la producción anterior) |
| Repositorio local | limpio, sincronizado a `main` @ `bff1626eb` |
| Producción (datos) | **SIN ESCRITURAS** — cero operaciones de datos productivas en toda la sesión 3 (la BD aislada CostproE2E fue el único destino de pruebas; producción solo lectura para verificaciones) |
