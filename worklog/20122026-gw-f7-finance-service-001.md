# Worklog — 2026-12-20 · ADNEGOCIO-ARCH-GW-F7-FINANCE-SERVICE-001 (F7)

**Misión:** ejecutar **F7 — Consolidación del Servicio Finanzas** (ROADMAP ARCH-GW-F7, OLA 3 Gateways, P3; DOMAIN-MATRIX #4 «FRAGMENTADO»; dependencia F5 ✓): consolidar el acceso a datos del dominio Finanzas detrás de la puerta canónica `src/server/finanzas` (patrón `contracts/http/service`), retirando la lógica embebida en rutas y el código paralelo, SIN alterar el significado financiero de ninguna operación.
**Rama:** `arch/gw-f7-finance-service-20261221` (clon independiente `/home/z/my-project/Costpro-f7` desde `origin/main` `783c0aaf0` verificado en vivo por API).
**Autorización:** ninguna §11g — 0 migraciones, 0 escrituras en producción, 0 cambios de infraestructura. Solo código + CI.

---

## Fase 0 — Preflight (no suponer nada)

- `origin/main` real = **`783c0aaf0`** (merge PR #1893, cierre documental de F10 — **CONFIRMA** la referencia del enunciado). PRs abiertos al iniciar: #1895 (fix R-37 heap CI, ajeno) y #1894 (registro de riesgos, ajeno). CI de main: success.
- Checkout principal verificado SIN tocar: sigue en R36 `fix/arch-r36-branch-protection` (HEAD `4ca02fd94`, 8.021 archivos locales sin commitear) — solo lectura. El trabajo se hizo en un CLON nuevo (aislamiento equivalente/stronger que worktree; sin tocar el `.git` de ningún checkout ajeno).
- ROADMAP releído en `783c0aaf0`: F6a–F6e COMPLETADAS EN CÓDIGO; F10 COMPLETADA EN CÓDIGO; «Siguientes pasos autónomos: F7 (servicio finanzas — P3) o F8…». **F7 confirmado como siguiente trabajo autónomo válido.**
- Alcance oficial (tabla del roadmap, línea 62): **«MVP: /api/cash-report a servicio + desmontar CashReportView»** + DOMAIN-MATRIX #4 + DATA-ACCESS-MAP §5 («CashReportView 3.546 + /api/cash-report 775, duplicación de F7»). Controles F10 (worklog F10): `withSecurity` canónico, claves por `session.user.id`, gate checks 6+7 fail-closed.
- Nota de modelo de autenticación (heredada de F10, verificada): la API usa EXCLUSIVAMENTE `Authorization: Bearer` — el CSRF es defensa en profundidad; el rate limiting es control primario.

## Fase 1 — Inventario integral del dominio Finanzas (medido desde el código real)

**Rutas de la familia /api/cash-report/* (6 archivos, ANTES: 1.779 líneas con lógica embebida):**

| # | Ruta | Líneas | Auth | canManageStore ANTES | Cliente de acceso ANTES | Consumidores reales |
|---|---|---|---|---|---|---|
| 1 | GET /api/cash-report | 775 | withAuth | SÍ (H-7, PT-11.4.9) | sesión + admin (apertura del libro — patrón libro de caja) | CashReportView:354 |
| 2 | GET+POST adjustments | 249 | withAuth (+withSecurity F10 en POST) | GET: NO · POST: SÍ | sesión | Vista:2320 |
| 3 | GET details | 188 | withAuth | NO | sesión | Vista:806 + cash-report-pdf fetchDetailRows |
| 4 | GET items-summary | 175 | withAuth | NO | sesión | cash-report-pdf ×2 |
| 5 | GET payment-totals | 169 | withAuth+withTracing | NO | **ADMIN (service_role) artesanal** | cash-report-pdf |
| 6 | GET commissions-summary | 123 | withAuth | NO | sesión | cash-report-pdf ×2 |

**Consumidores (todos vía apiFetch — CERO accesos directos a Supabase en la vista y sus módulos, verificado por grep):** CashReportView.tsx (3.546), cash-report-pdf.ts (2.158; `fetchDiarioSummaries`/`fetchDetailRows` reutilizados por Excel 1.170 y Word 1.446), tests (9 baterías) y E2E (spec de comisiones).

**Lib compartida (reglas puras — fuente única, SIN cambios en F7):** `src/lib/cash-report/*` (8 módulos, 3.779 líneas): summary.ts (fórmula única consumida por ruta+pantalla+PDF+Excel+Word), collection-currency.ts (reconstrucción única de cobros), report-selection.ts, custom-result.ts, payments-selection.ts, service-concept-breakdown.ts, period-attribution.ts, fetch-sale-payments.ts.

**Hallazgos del inventario:**

1. **Finanzas era el único dominio grande sin puerta** (`src/server/<dominio>` existe en inventario, recepciones, productos, parties, roles, solicitudes-materiales, cost-sheet-templates, pos-undo, audit, store-config — B-3: «Sin servicio: finanzas, producción, transferencias, devoluciones, reportes»).
2. **Deriva de autorización en la familia:** solo 2/6 rutas verificaban `canManageStore` (la principal desde H-7 y el POST de ajustes); las 4 sub-rutas restantes confiaban solo en RLS — 403s incoherentes dentro de la misma familia.
3. **service_role artesanal en payment-totals** («Use admin client (consistent with other cash-report endpoints)» — FALSO: las demás usan sesión): lecturas sin RLS como barrera final.
4. **Fórmula paralela MUERTA:** `computeExpectedCash` en cash-report-core.ts (fórmula ANTIGUA del esperado — sin saldo inicial, sin ajustes, sin caja, sin reembolsos; divergente del canónico `computeDailySummary`) — importada por la vista y **JAMÁS llamada** (0 consumidores; con test que la legitimaba).
5. Resolución de tienda duplicada ×6 (bloque copy-paste `profiles.active_store_id`).
6. Respuestas de error heterogéneas entre rutas (se PRESERVAN como están — compatibilidad).

**Fuera de alcance F7 (documentado, no tocado):** `/api/fin/**` y `/api/cash-flow/*` (otras puertas del dominio — F7 no las absorbe: el MVP es la familia cash-report), `/api/commissions/*` (dominio propio), rutas service-role restantes (F8), H-08 (rutas whatsapp), defecto del trigger `prevent_cash_closure_edit` (F6d, migración futura).

## Fase 2 — Diseño (reutilización del patrón canónico, sin canales nuevos)

**Decisión arquitectónica:** crear la puerta `src/server/finanzas/` con el MISMO patrón de las puertas existentes (contracts/http/service, como store-config de F6a) — NO un servicio paralelo ni endpoints nuevos:

- **contracts.ts** — `FinanzasError` (status + payload exacto para reproducir cuerpos históricos), `cashAdjustmentSchema` (Zod, el MISMO esquema histórico movido a la puerta), interfaces de los agregados del Reporte Entrega.
- **http.ts** — traductor de errores tipados a respuestas HTTP; cada ruta conserva su fallback histórico exacto (compatibilidad byte a byte).
- **service.ts** — 7 operaciones (getCashReport, listAdjustments, registerAdjustment, getPaymentDetails, getItemsSummary, getPaymentTotals, getCommissionsSummary) + `resolveStoreContext` ÚNICO (perfil → active_store_id → canManageStore) + parsers de query. Cliente de SESIÓN para todo salvo la apertura del libro (RPC agregado `get_cash_currency_summary` tras canManageStore — patrón del libro de caja, sin exposición de filas).

**Reglas financieras: CERO cambios.** La reconstrucción de cobros (collection-currency), la fórmula del esperado (summary), la ventana de negocio (period-attribution), la elegibilidad del detalle (payments-selection), el desglose por concepto y el orden de controles del POST (flag→Zod→rol→tienda→RPC/fallback) se trasladan VERBATIM. La degradación limpia de cada enriquecimiento (warn + campo ausente, NUNCA 500 del reporte) se conserva textual.

**Vista («desmontar CashReportView»):** la vista YA consumía puertas vía apiFetch y las reglas puras de lib — el único código paralelo real era `computeExpectedCash` (muerto): retirado el helper + su import + su test legitimador. La vista queda como capa de presentación que consume puerta + lib compartida (la doctrina «UI → servicio/módulo → puerta → datos» ya era real salvo esa fórmula).

**Endurecimientos de seguridad dentro de la familia (misma respuesta para usuarios legítimos):**
1. `canManageStore` UNIFORME en las 6 operaciones (403 con el mensaje histórico de la ruta principal — contrato que la familia ya usaba desde H-7).
2. payment-totals → cliente de SESIÓN (RLS barrera final; la ruta principal ya leía esas mismas tablas con sesión — mismo conjunto de filas para miembros).
3. Codes de error: SOLO los que el histórico incluía (422 `ERR_INSUFFICIENT_CURRENCY`); el resto `{ error }` sin código — paridad exacta.

## Fase 3 — Implementación

- `src/server/finanzas/{contracts,http,service}.ts` — 1.598 líneas (la lógica de las 6 rutas concentrada en la puerta).
- 6 rutas → adaptadores delgados (36-56 líneas c/u; ANTES 1.779 → DESPUÉS ~260): `148 insertions(+), 1.540 deletions(-)` en rutas (más la puerta nueva).
- Vista: retiro del import muerto; cash-report-core: retiro de `computeExpectedCash` y del import de `CashReport` (solo lo usaba el helper).
- Controles F10 intactos: `withSecurity` + `rateLimitKey: 'cash-report-adjustments:post'` permanecen EN el archivo de ruta (gate checks 6/7 los exigen y PASSED).
- tsconfig.mision-f7.json — verificación TS acotada de la superficie (práctica existente del repo).

## Fase 4 — Pruebas

| Batería | Resultado |
|---|---|
| **Paridad financiera F7** (`src/__tests__/server/f7-finanzas-parity.test.ts`) — 12 fixtures dorados capturados del código PRE-refactor (main GET, details ×3, items-summary, payment-totals, commissions-summary, adjustments GET + POST flag-off/RPC-ok/422/fallback) y reproducidos por las rutas POST-refactor | **12/12 BYTE A BYTE idénticos** (status + cuerpo JSON exacto) |
| Saneo del fixture dorado (identidad contable verificada: apertura 1000 + billetes CUP 16500 + adj in 200 + caja in 300 − comisión 500 − servicio 300 − recibo 200 − adj out 100 − caja out 50 − reembolso 120 = **16.730**) | PASSED |
| **Seguridad F7** (`f7-finanzas-security.test.ts`) — 400 uniforme sin tienda · 403 UNIFORME en las 7 operaciones con membership ajena · payment-totals sin tocar el cliente admin · CSRF F10 (origen ajeno → 403 INVALID_ORIGIN antes de la puerta) | **4/4 PASSED** |
| Suite vitest COMPLETA por bloques (626 archivos: components 155, lib 110, migrations 83, api 78, integration 65, hooks 39, resto 96) | **8.328 passed · 0 failed · 106 skipped** (los 95 skipped preexistentes + 11 de integración condicional) |
| Regresión específica de la familia (d4, saldo-inicial, sales-rows, adjustments-disabled, cash-report-view, cash-report-core, navigation, iteration-11-4) | **424/424 PASSED** |
| TypeScript — superficie F7 (`tsc --noEmit -p tsconfig.mision-f7.json`) | **0 errores** (el tsc completo del sandbox muere por OOM — limitación documentada ROADMAP §4.1) |
| Lint (archivos F7) | **0 errores** (42 warnings preexistentes de estilo en la vista, no introducidos aquí) |
| Gates locales: TS checks 1-7 (incl. F10 6+7) · UI-Supabase · Business Rules · SQL | **TODOS PASSED** (UI-Supabase: 277 puntos, sin nuevos accesos — la vista ya estaba limpia) |
| E2E aislada — smoke del CI (health/sentinel/auth/probe/isolation/inventory/pos-checkout/inventory-integrity) contra `lguovmvrozxgssupkwpf` | **91 passed · 1 failed · 7 did-not-run** — RESULTADO IDÉNTICO al medido sobre `main@783c0aaf0` en el mismo entorno |
| E2E aislada — spec F10 `f10-csrf-ratelimit.spec.ts` (continuidad de controles F10 sobre la familia) | **4/4 PASSED** |
| Higiene de la BD aislada | **net delta = 0** (residuo final {stores:0, users:0}) |

**Incidente de E2E resuelto y clasificado:**
1. **Primera corrida del smoke sobre F7: 11 fallos** (inventory ×8, pos-checkout ×2, rate-limit) — corrida de ARRANQUE FRÍO (primer E2E del sandbox: servidor nuevo + BD fría). Evidencia: la re-corrida sobre el MISMO servidor F7 con BD caliente dio **91 passed / 1 failed — idéntico a main**. Los 11 fallos fueron variabilidad de entorno, no del cambio.
2. **1 fallo REAL en main Y en F7 (PREEXISTENTE, atribuido por experimento directo):** `cash-report-commissions-period.spec.ts` A1 — el pago en EFECTIVO de una comisión (777 CUP) desde una tienda E2E recién creada con saldo físico CUP = 0 recibe 422 `ERR_INSUFFICIENT_CURRENCY` (validación de saldo físico del RPC `pay_commission`, migraciones `20261024180000`/`20261026000000`, presentes en main y F7 por igual). El spec paga sin sembrar saldo de caja y NO está en el filtro de smoke del CI (no se ejecutaba regularmente). Reproducción contra `main@783c0aaf0`: mismo 422 (1 failed / 91 passed en main == F7). **Pertenece a la familia de comisiones/E2E — documentado para el propietario; NO corregido en F7 (fuera de alcance).**
3. **Residuo de datos aislados** de un run interrumpido por timeout de shell (2 stores PILOT con sufijo de run + 4 usuarios del spec F10): limpiado EXCLUSIVAMENTE con las funciones autorizadas `hard-cleanup.ts` (`e2e_hard_delete_store/user` con guardas) → residual final {stores:0, users:0}. El entorno quedó con el `.env` PRINCIPAL activo y health 200.

**Incidente de CI (en curso al cierre de este worklog):** el check «TypeCheck + Lint + Unit Tests + Build» del PR #1897 falla por **OOM del runner en `bunx tsc --noEmit`** (exit 134, «JavaScript heap out of memory») en 4 intentos consecutivos — el defecto intermitente registrado como **R-37 (OPS-003)**, cuyo fix (`NODE_OPTIONS` heap explícito 4096MB) está en el PR #1895 de otra misión. **Evidencia de no-atribución:** el PR #1896 (otro agente, código de OC) falla con el MISMO OOM en el MISMO step (log verificado); la superficie F7 completa compila con 0 errores localmente; el CI de main pasó en 783c0aaf0 pero el OOM es intermitente del runner (R-37). Los demás checks del PR: **E2E Aislado SUCCESS · Security CI Gate SUCCESS · Test Coverage (en curso)**. El merge queda pendiente de que R-37/#1895 libere el gate de TypeCheck; el resto de la misión se completó de forma independiente.

## Fase 5 — Resultado medible (antes/después)

| Métrica | ANTES | DESPUÉS |
|---|---|---|
| Lógica de acceso a datos embebida en rutas de la familia | 1.779 líneas en 6 rutas | ~260 líneas de adaptadores (la lógica vive en la puerta) |
| Puerta de dominio Finanzas (`src/server/<dominio>`) | NO existía | `src/server/finanzas` (contracts+http+service, patrón canónico) |
| Rutas con `canManageStore` explícito | 2/6 | **6/6 (uniforme)** |
| Rutas de la familia con service_role artesanal | 1 (payment-totals) | **0** (cliente de sesión + RLS) |
| Fórmulas paralelas del esperado en la capa vista | 1 (computeExpectedCash, muerta) | **0** (única fuente: computeDailySummary) |
| Resolución de tienda duplicada | ×6 copy-paste | 1 (`resolveStoreContext`) |
| Contratos de respuesta HTTP | idénticos al histórico | **idénticos (12/12 fixtures byte a byte)** |
| Endpoints nuevos/duplicados | — | **0** (misma URL, mismo contrato) |
| Controles F10 (CSRF/RL en escrituras de la familia) | 1 POST con withSecurity | 1 POST con withSecurity (checks 6+7 PASSED) |
| Migraciones / §11g / producción | — | **0 / 0 / 0** |

## Fase 6 — Documentación e integración

- Worklog: este archivo.
- ROADMAP: F7 → COMPLETADA EN CÓDIGO con evidencia (PR documental).
- DATA-ACCESS-MAP §5: fila de Nómina/finanzas actualizada (duplicación de F7 resuelta).
- METRICS.json: bloque `estado_gw_f7_2026_12_20` con método y evidencia.
- PR de implementación: **#1897** (`9607daf67`) — checks: Security Gate ✓ · E2E Aislado ✓ · TypeCheck bloqueado por R-37 (OOM del runner, no atribuible; fix en #1895).
- PR documental: **#1898** (`docs/arch-f7-finance-service-20261221-clean` desde `783c0aaf0`; debe integrarse DESPUÉS de #1897).

**Integración:** al cierre, `main` sigue en `783c0aaf0` (sin avances durante la misión); el merge de F7 queda pendiente del gate TypeCheck bloqueado por la incidencia compartida R-37 — todo lo demás de la misión está completado y verificado.

## Cumplimiento del enunciado (auto-verificación §18)

1 ✓ Alcance contrastado con roadmap (MVP oficial, sin subfases inventadas). 2 ✓ Dominio inventariado (6 rutas + vista + módulos + lib + consumidores, con evidencia por grep). 3 ✓ Consumidores vía servicios y puertas canónicas (puerta Finanzas, patrón contracts/http/service). 4 ✓ Accesos paralelos retirados (lógica embebida → puerta; fórmula muerta eliminada). 5 ✓ 0 endpoints duplicados. 6 ✓ Autorización y scoping server-side (uniforme, testeado 400/403). 7 ✓ RLS preservada (cliente de sesión; payment-totals GANA RLS como barrera) + auditoría intacta (única escritura vía RPC con p_user_id de sesión). 8 ✓ Reglas y resultados financieros conservados (12 fixtures byte a byte + identidad contable verificada). 9 ✓ Informes/exportaciones compatibles (consumidores intactos; fixtures cubren los 4 endpoints que consumen). 10 ✓ Controles F10 aplicándose (withSecurity + checks 6/7 + spec E2E F10 4/4). 11 ✓ Pruebas funcionales/financieras/seguridad aprobadas (8.328 + 424 + 12 + 4). 12 ✓ Gates aprobados (los ejecutables en el sandbox; TypeCheck completo en CI — bloqueado por incidencia compartida R-37, no atribuible). 13 ✓ Métricas e inventarios sincronizados. 14 ⏳ PR abierto (#1897) — merge pendiente del gate TypeCheck compartido (R-37). 15 ⏳ CI post-merge — tras el merge. 16 ✓ Worklog/roadmap/inventarios (PR documental).
