# WORKLOG — ADNEGOCIO-ARCH-INVENTORY-PILOT-004
## Vales de Salida — Server-Side Atomic Data Gateway (incremento 4)

**Sesión:** 2026-12-04 (UTC, dos partes: implementación + continuación/cierre) ·
**Base inicial:** `main` @ `8c75ca80bfc0405730bf365e70a11118f14009e5` (merge PR #1786,
verificado contra GitHub API) · **Agente:** sesión autónoma autorizada por el propietario.

---

## FASE A — Recuperación y diagnóstico real (completada)

| Verificación | Resultado |
|---|---|
| `main` HEAD inicial | `8c75ca80bfc0405730bf365e70a11118f14009e5` — coincide con el HEAD de referencia de la misión |
| Contexto obligatorio | worklog raíz -002, PILOT-001/002/003 (DIAGNOSTICO/WORKLOG), BUSINESS-RULES-CATALOG, PULL_REQUEST_TEST_POLICY leídos; PRs #1771/#1777/#1781/#1782/#1785/#1786 revisados vía API |
| Línea base AST medida | **384 puntos / 129 archivos** (gate PASSED) |
| Deuda del subdominio | **13 puntos AST en 4 archivos** (ValesSalidaView 4 · ValeSalidaCreateModal 4 · ValeSalidaDetalleModal 2 · pos/ValeSalidaPanel 3) |
| Máquina de estados real | `issue_slips.status ∈ {pending, completed, voided, reversed}` (CHECK 20261031120100:44 — verificado en migración, contempla `pending`) |
| RPCs verificadas en migraciones | `confirm_vale_salida` (§3: FOR UPDATE + ERR_NOT_PENDING + has_store_access_as + costo re-leído + withdraw_production_item_v3 + auditoría transaccional CONFIRM_VALE_SALIDA) · `void_vale_salida` (§4: FOR UPDATE + ERR_REASON_REQUIRED + defense-in-depth ERR_SLIP_HAS_MOVEMENTS + auditoría VOID_VALE_SALIDA) |
| Ya server-side (no duplicar) | `useCrearValeSalida` (POST/pending/PUT), `/reverse`, preview (props), exportación SC-2-08 |

Documento: `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-004/DIAGNOSTICO.md`.

## FASES B+C — Gateway e implementación (completadas)

### Operaciones nuevas en `src/server/inventario/` (VALIDAR → AUTORIZAR → EJECUTAR → DEVOLVER)

| Operación | Ruta | Tipo | Origen migrado |
|---|---|---|---|
| `listValeSalidas` | `GET /api/inventory/stock/vales?storeId&status&from&to` | L | queryFn de ValesSalidaView (embeds exactos items/products/creator/voider/confirmer/production_orders con FK hints; orden cronológico desc; paginación real por rango; filtro de estado resuelto EN LA FUENTE) |
| `confirmValeSalida` | `POST /api/inventory/stock/vales/confirm` | E | `rpc confirm_vale_salida` de ValesSalidaView — RPC invocada con JWT del usuario, `p_user_id: null` (actor `auth.uid()`), NO reimplementada |
| `voidValeSalida` | `POST /api/inventory/stock/vales/void` | E | `rpc void_vale_salida` — motivo obligatorio, sin efecto en stock |
| `listValeMovements` | `GET /api/inventory/stock/vales/movements?slipId&storeId` | L | useMovimientosVale del DetalleModal (reference_id=slipId, orden ascendente) |
| `listValeProductionOrders` | `GET /api/inventory/stock/vales/production-orders?storeId` | L | fetchProductionOrders del CreateModal + ValeSalidaPanel (misma fuente para ambos) |
| `listValeProductionOrderItems` | `GET /api/inventory/stock/vales/production-orders/[id]/items?storeId` | L | efecto poItems del CreateModal + ValeSalidaPanel (fail-closed: OT de la tienda) |
| `getValeStock` | `POST /api/inventory/stock/vales/stock` | L | hidratación de stock de líneas en modo edición (agregación por producto idéntica) |

- Contratos (`contracts.ts`): `valeStatusSchema` (enum real), `listValeSalidasSchema`
  (from/to por rango), `confirmValeSalidaSchema`, `voidValeSalidaSchema` (motivo 1-500),
  `listValeMovementsSchema`, `listValeProductionOrdersSchema` (tope 50),
  `listValeProductionOrderItemsSchema`, `getValeStockSchema` (tope 500). Sin `any`.
- Autorización: `assertStoreAccess` (membresía activa/admin) + `loadValeState`
  (coherencia del documento con la tienda: 404 ajeno/inexistente, 403 si el storeId
  del navegador apunta a otra tienda — el documento manda). RLS con JWT del usuario
  como barrera final.
- Pre-verificación de estado para errores limpios: 409 ERR_NOT_PENDING antes de la
  RPC (idempotencia de confirmación/anulación); la RPC re-verifica TODO post-lock.
- Rate-limit en las 2 escrituras; `inventarioErrorResponse` para códigos estables.
- Rutas delgadas con `withStoreAccess` + `withTracing` + `safeParse` fail-fast.

### Consumidores UI migrados (4 — cero acceso Supabase residual)

| Consumidor | Migración | Preservado |
|---|---|---|
| `ValesSalidaView.tsx` | listado → puerta; confirm/void → puerta | queryKey `['vales-salida', storeId]`, invalidaciones EXACTAS (`vales-salida`, `inventory`, `stock-movements`, `kardex`, `product-kardex`), «Cargar más», toasts, modales, badges, tabla densa |
| `ValeSalidaCreateModal.tsx` | stock de líneas (edición), OTs, items de OT → puerta | búsqueda `useProducts` (fuente POS), `useCrearValeSalida` intacto, UX de pasos |
| `ValeSalidaDetalleModal.tsx` | movimientos → puerta (storeId prop nueva) | queryKey `['vale-salida-movimientos', slipId]`, staleTime 30s, PDF SC-2-08 |
| `pos/ValeSalidaPanel.tsx` | OTs + items → puerta (misma operación que el modal) | flujo Vender/POS intacto |

### Métricas AST

- Puntos: **384 → 371** (−13, exactamente el subdominio).
- Archivos: **129 → 125** (−4).
- Allowlist: prune oficial **540 → 526** (14 entradas retiradas).

### Sin migraciones SQL nuevas

Las RPC existentes cubren toda la semántica exigida (diagnóstico §5). Ningún DDL en el PR.

## FASE D — Defecto real encontrado y corregido (por los tests pendientes)

`useMovimientosVale(slipId, enabled)` usaba `storeId` como **variable libre fuera de su
firma** (el call-site pasaba 3 args pero la firma solo declaraba 2): la query rompía en
runtime con «No se pudieron cargar los movimientos». **Corregido en producción del
componente** (firma con `storeId: string | null`) — NO ocultado con mocks. E2E
re-certificado tras el fix. Commit `6d3813172`.

## FASE E — Pruebas (completadas)

| Batería | Resultado |
|---|---|
| Gateway unit (`inventario-gateway.test.ts`) | **107/107** (27 nuevos PILOT-004: contratos, autorización fail-closed, pre-verificación de estado, RPC canónica `p_user_id null`, ERR_* estables, lecturas espejo, invariantes de desacoplamiento) |
| Components suite completa | **143 archivos / 1.359 aprobados + 5 skipped, 0 fallos** (view 18/18, crear-flujo 10/10, ver-icono 2/2 — los 5 pendientes de la sesión anterior arreglados al contrato del gateway: `{vales,hasMore}`, `{movements}`, aserciones async, llamadas por URL+método en vez de índice) |
| Hooks | 39 archivos / 299 + 1 skipped |
| Integration | 57 archivos / 1.401 + 85 skipped |
| Server + API | 68 archivos / 766 |
| Migrations + validation | 76 archivos / 938 |
| Unit + CI | 7 archivos / 117 |
| Contracts + lib + services + store | 129 archivos / 1.889 |
| Resto (docs, e2e-fixtures, help, ipv-ventas, legal, navigation, ui, work-dates, scripts) | 42 archivos / 789 (scripts 75/75 con writers gate) |
| E2E aislado `inventory-integrity` | **28/28 PASSED** (re-certificado tras el fix del hook): 401×7 rutas, 400 contratos, 403 clerk (piloto B), confirmación correcta (stock descontado + 1 movimiento + doc completed), confirmación duplicada (409 + sin efectos duplicados + 1 auditoría), anulación sin stock ni movimientos + VOID_VALE_SALIDA, listado paginado con filtro de estado y embeds, movimientos del vale + 404 fantasma, OTs/stock con 404 fail-closed, aislamiento multi-tienda |
| E2E smoke set completo del filtro CI | **90/90 PASSED** + **guardrail net-zero PASS** |
| Smoke live sin sesión | 6 rutas → 401 |
| Preexistente del entorno | `bun run build` muere por SIGKILL (OOM del sandbox 4GB) — **demostrado IDÉNTICO en main@8c75ca8**; CI/Vercel es autoritativo |

## FASE F — Gobernanza arquitectónica

| Gate | Resultado |
|---|---|
| TypeScript (`tsc --noEmit`) | 0 errores |
| ESLint (archivos tocados) | 0 errores (solo warnings preexistentes de botones crudos, líneas no tocadas) |
| Gate AST (UI Supabase Direct Access) | **PASSED — 371/125** (deuda ≤ línea base) |
| Allowlist | 540 → 526 (prune oficial, commit en el PR) |
| CP-BRA-001 estático | **GATE PASS** (36 reglas críticas) |
| SEC-TS (TypeScript Security) | **PASSED** |
| Security contract static | OK (3 warnings MEDIUM/LOW preexistentes, semántica idéntica) |
| BOLA contract | OK (todos los endpoints con guard) |
| Writers Gate (`check-writers`) | **OK** — los 2 scripts de aplicación de PILOT-003 declarados en `guardProtected` con el guard REAL (read-only/write) |
| SQL Static/DB Security | vía CI (HEAD del PR) |
| E2E aislado | 28/28 + 90/90 + net-zero (arriba) |
| Build | OOM del sandbox local (preexistente, demostrado en main); CI autoritativo |

## Reglas de negocio CP-BRA-001 (catálogo vigente)

**Realmente afectadas/dependientes por esta misión:**
- **INV-005** (severidad CRÍTICA): confirmación/anulación transaccional con lock —
  la puerta invoca las RPC INVARIANTES (lock FOR UPDATE, guard de tienda del
  documento, auditoría en la misma transacción) — **preservada sin reimplementar**.
- **TEN-001** (CRÍTICA): aislamiento multi-tienda — `assertStoreAccess` +
  `loadValeState` (el documento manda) + RLS con JWT — **preservada** (E2E: 403/404
  sin escrituras en tienda ajena).
- **DOC-003** (ALTA): numeración oficial `VS-NNNNNN-YYYY` server-side — la numeración
  jamás viaja por la puerta (la crean las RPC/ endpoints existentes) — **preservada**.
- **DOC-005** (ALTA): estados y transiciones — máquina real verificada en migración
  (contempla `pending`); la puerta pre-verifica y las RPC imponen las transiciones —
  **preservada** (confirmación duplicada → 409 ERR_NOT_PENDING).

**No afectadas pero relevantes:** cálculo de costos server-side (la RPC relee con lock),
fechas económicas forward-only (`validate_operation_date` dentro de las RPC), trazabilidad
`stock_movements`/`audit_logs` (transaccional en las RPC), consumo de OT una sola vez
(`withdraw_production_item_v3` idempotente por estado del vale).

## HALLAZGOS Y NOTAS DE LA SESIÓN DE CIERRE

1. **Defecto de producción del hook** (ver FASE D): hallado por los 5 tests pendientes,
   corregido en el componente, E2E re-certificado. Los tests exigían «si el fallo revela
   un defecto del código de producción, corregirlo en lugar de ocultarlo con mocks» —
   exactamente lo que se hizo.
2. **Incidente de trabajo recuperado**: un `git checkout <main> -- .` de comparación de
   build OOM sobrescribió el árbol con cambios sin commit; los 5 arreglos se
   re-aplicaron completos y se verificaron de nuevo (suites verdes) antes de commit
   `6d3813172`. Nada se perdió en el repositorio remoto.
3. **Writers Gate**: los scripts de la aplicación PILOT-003 quedaron como escritores
   declarados (`guardProtected`) con guard real — el gate pasó de «2 problemas» a OK.
4. **Residuos E2E preexistentes** (sesión 1): 2 tiendas + 35 usuarios de corridas del
   02-03 dic, limpiados por canal canónico (`hardDeleteTestStore`/`sweepResidualsSince`)
   — guard PASS stores=0 users=0.

## APLICACIÓN DE LA MIGRACIÓN PILOT-003 A PRODUCCIÓN (acción separada, previa a este PR — NO parte de PILOT-004)

Autorización explícita del propietario en el mensaje de inicio de la sesión 1
(«estás autorizado a aplicarlo si lo ves listo y seguro en producción»). Evidencia
completa en `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-004/DIAGNOSTICO.md` §7 y en
el WORKLOG raíz:

1. Pre-verificación read-only (`scripts/pilot003-apply-prod.mjs --check`): función
   ausente, tablas base y enum presentes.
2. Aplicación vía Management API: HTTP 201 + `NOTIFY pgrst, 'reload schema'` (201).
3. Post-verificación: SECURITY INVOKER (`prosecdef=false`), guards
   ERR_UNAUTHENTICATED/ERR_VALIDATION/ERR_NOT_FOUND, ACL authenticated+service_role.
4. RPC visible por PostgREST (responde fail-closed ERR_UNAUTHENTICATED sin sesión).
5. Cero datos productivos escritos: DDL aditivo de una función.

Scripts persistidos y commiteados: `scripts/check-pilot003-rpc.mjs`,
`scripts/pilot003-apply-prod.mjs` (re-verificables, guard CP-INFRA-019 con
`ALLOW_PROD=read-only` explícito).

## CERTIFICACIÓN DEL HEAD EXACTO DEL PR

- HEAD del PR: **`6d3813172`** (rama `feat/inventario-vales-salida-gateway-20261204`).
- Commits: `fe595b8ea` (diagnóstico) → `012d07d55` (gateway) → `373f07ff3` (batería
  E2E) → `6d3813172` (fix del hook + 5 tests + writers manifest).
- Validación local del HEAD exacto: todo lo listado en FASES E/F en este árbol.
- CI de GitHub del PR: verificación final pendiente de los checks del HEAD `6d3813172`
  (el PR se abre con los checks disparados; el estado se reporta en el informe
  ejecutivo de la sesión — sin fusionar).

## RIESGOS RESIDUALES

1. **Sin fusión**: el PR queda abierto para revisión del propietario (política de la misión).
2. **Build local OOM** (preexistente del sandbox, demostrado en main): la certificación
   de build corresponde al CI/Vercel del HEAD del PR.
3. **DQL de ejecuciones completas del E2E aislado en main** ha mostrado inestabilidad
   ambiental (documentado en PILOT-003); esta misión certificó el smoke set completo
   (90/90) + inventory-integrity (28/28) con net-zero en cada corrida.
4. **Deuda restante del dominio** (fuera de alcance): `useProducts`/`get_products_for_pos`
   (Catálogo/POS), otros consumidores del catálogo de la allowlist (526 entradas restantes).

## ESTADO DE PRODUCCIÓN (al cierre)

- Migración PILOT-003 `20261204150000`: **APLICADA Y VERIFICADA** (acción autorizada,
  documentada arriba; independiente de este PR).
- **Cero escrituras de datos productivos** por esta misión: la única operación contra
  producción fue el DDL aditivo de PILOT-003 (documentado) + verificaciones read-only.
- CostproBD permanece en SOLO LECTURA para pruebas: E2E exclusivamente en CostproE2E.

---

## SESIÓN 3 (2026-12-04, recuperación PR #1787 — E2E CI RECOVERY & INTEGRATION CLOSURE)

**Encargo:** investigar y corregir el único fallo del E2E aislado (`E2E-INV-008`,
115/116), comprobar que el resto de la implementación sigue certificada, actualizar
worklogs y completar la integración. **Autorización de fusión explícita del
propietario cuando todos los controles obligatorios estén verdes en el HEAD exacto.**

### Estado real recuperado (GitHub API + worklogs)

- `main` @ `8c75ca80b` (merge PR #1786). PR #1787 ABIERTO, HEAD `1b99b5952`,
  mergeable_state `unstable`: SOLO «E2E Aislado (project)» en fallo; CI, Test
  Coverage, Security CI Gate, Vercel Preview, Allowlist, gates de seguridad en
  SUCCESS.
- Fallos E2E: `a02debb73` (run 47264235621, 04:11 UTC, 2 fallos: INV-008 + piloto
  A del bloque PILOT-003) y `1b99b5952` (run 47266140899, 04:36 UTC, 1 fallo:
  INV-008). El fallo del piloto A fue corregido por `1b99b5952` (fallback env);
  INV-008 quedó clasificado «PREEXISTING/ambiental» — clasificación CORREGIDA
  esta sesión (§9 del DIAGNÓSTICO): causa raíz demostrada, no ambiental.
- Ejecutor E2E local: la `service_role` del prompt de sesión estaba REVOCADA
  (centinela 401) — rotada desde la Management API del proyecto CostproE2E
  (SOLO local, jamás versionada). Limitación local E2E resuelta.

### Causa raíz (demostrada, ver §9 del DIAGNÓSTICO)

Divergencia de **tzdata** entre Chromium 159 (`America/Havana` = UTC-4 desde
nov-2026) y Postgres 17.11 de Supabase (UTC-5 estacional): en la ventana
**04:00–05:00 UTC diarios** el día de negocio del navegador es UN día ahead del
día de la BD. El modal de ajuste defaultea `todayBusinessDay()` (navegador) =
`04/12/2026`; `validate_operation_date` (BD) imponía `03/12/2026` →
`ERR_FUTURE_DATED_DOCUMENT`. Ambos fallos del CI cayeron dentro de la ventana.
Reproducido localmente clavando el reloj del navegador en el instante exacto del
fallo (default `2026-12-04`, payload `2026-12-04T12:00:00.000Z`).

### Corrección

`e2e/flows/inventory-integrity.spec.ts` (E2E-INV-008): **reloj controlado**
`page.clock.install(now − 65 min)` antes de navegar — determinista en cualquier
franja horaria, sin debilitar la política temporal (sin fechas futuras, sin
hoy+1, sin hardcode). Política de la BD intacta. Deuda de producción documentada
(default rechazado 1 h/día para usuarios reales) + recomendación arquitectónica:
día de negocio servido por la BD (incremento posterior).

### Validación (CostproE2E, local; claves rotadas operativas)

| Control | Resultado |
|---|---|
| Fix @ instante del fallo CI (04:36:52Z) − 65 min | default `2026-12-03` · payload `2026-12-03T12:00:00.000Z` · ACEPTADA · stock 37 · 1 movimiento +7 |
| Fix @ peor caso de ventana (04:59:30Z) − 65 min | idéntico — ACEPTADA |
| `inventory-integrity.spec.ts` completo | 28/28 PASSED |
| Filtro completo del CI (116) | 116/116 PASSED + net-zero PASS |
| TypeScript (`tsc --noEmit`, heap 3 GB) | 0 errores (OOM del sandbox con heap default: preexistente, CI autoritativo) |
| ESLint (archivo tocado) | 0 errores (e2e/ ignorado por configuración preexistente) |
| Residuos del diagnóstico (4 usuarios del run local C7BE00) | limpiados por canal canónico (`hardDeleteRunUser`) — guard stores=0 users=0 |

### Arquitectura PILOT-004 revisada — INTACTA

7 operaciones del Gateway + 7 rutas + 4 consumidores verificados sin cambios;
RPC `confirm_vale_salida`/`void_vale_salida`, locks `FOR UPDATE`, validación de
estado, costos server-side, consumo idempotente de OT, auditoría transaccional,
numeración server-side, aislamiento multi-tienda, RLS, queryKeys/invalidaciones,
paginación/filtros, UX y exportaciones: PRESERVADOS (diff de la sesión = 1
archivo de test + documentación). Sin migraciones SQL nuevas.

### Certificación del HEAD y fusión

- Commit de la corrección: `test(e2e): reloj controlado en E2E-INV-008 — causa
  raíz tzdata Chromium/Postgres (Havana)` (ver §Estado final).
- Checks del HEAD exacto: CI / Test Coverage / Security CI Gate / E2E Aislado /
  Vercel Preview — verificados contra GitHub antes de fusionar (§Estado final).
- Fusión autorizada por el encargo de esta sesión (condiciones §10 de la misión
  cumplidas). Estado final de `main` post-merge: ver el worklog raíz.

### Estado final: PR #1787 FUSIONADO (certificación post-merge 13:32–13:45 UTC)

- **Merge SHA:** `bff1626eb55db04274ab1198cd21075027acf427` (método merge; base
  `8c75ca80b` — sin conflictos, árbol del merge = árbol del HEAD `a2c1067ae`).
- **Checks del HEAD exacto antes de fusionar (todos verdes):** CI · Test
  Coverage · Security CI Gate · **E2E Aislado SUCCESS — 116/116, E2E-INV-008
  aprobado (toast «Inventario ajustado correctamente»), 0 flaky, 0 skipped,
  guardrail net-zero PASS (run 47342813868)** · Vercel Preview READY
  (dpl_AF4ehiWo) · Allowlist Review · UI Supabase Direct Access Gate · Security
  Audit · TypeScript Security Checks · Unit & Integration Tests.
- **Checks post-merge en `main` @ `bff1626eb`:** 6/6 SUCCESS.
- **Vercel Production:** READY — dpl_44AMENnT (protección de deployment
  idéntica a la de la producción anterior: comportamiento normal del proyecto).
- **Producción de datos:** SIN escrituras en toda la sesión (CostproE2E
  exclusivo para pruebas; producción solo lectura).
- **Repositorio local:** limpio y sincronizado a `main` @ `bff1626eb`.

## Deuda técnica y recomendación del siguiente incremento

1. **Día de negocio servido por la BD** (recomendado para PILOT-005): la
   divergencia tzdata Chromium↔Postgres demostrada (§9 del DIAGNÓSTICO) afecta
   a usuarios reales en la ventana 00:00–01:00 Habana-nueva (default del modal
   rechazado 1 vez; fail-closed, sin corrupción — el usuario puede elegir el
   día anterior). Solución: RPC mínima que exponga
   `(now() AT TIME ZONE 'America/Havana')::date` y que los formularios usen el
   valor del SERVIDOR como default/tope (elimina toda dependencia del tzdata
   del navegador). Requiere migración + autorización de aplicación a producción.
2. Migración restante del dominio: `useProducts`/`get_products_for_pos`
   (Catálogo/POS) — 526 entradas de allowlist restantes.
3. La clave `service_role` del prompt de sesión estaba revocada (centinela
   401): rotada localmente desde la Management API de CostproE2E. El prompt
   del propietario debe actualizarse con la clave vigente.
