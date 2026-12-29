# Worklog — 2026-12-29 · ADNEGOCIO-COST-SHEETS-ENGINE-INTEGRITY-001

**Misión:** auditoría integral, corrección, refactor, pruebas y estabilización del módulo **Fichas de Costo** (motor de cálculo, lenguaje de fórmulas, modelo de datos, metodología contable, persistencia, editor, generación masiva y exportaciones). No un diagnóstico: correcciones implementadas con pruebas que las demuestran.
**Rama:** `fix/cost-sheets-engine-integrity-001` (clon propio `/home/z/my-project/Costpro`; sin tocar el checkout R36 ni otros worktrees).
**Base:** `origin/main` **`4c3915f4fca4356610b0c2433ff3d140677dc191`** = commit de fusión de la PR #1918.
**Autorización:** ninguna §11g — **0 migraciones aplicadas, 0 DDL/DML, 0 escrituras en producción**. Ningún valor histórico se modificó en la base de datos.
**Convención de IDs:** en este worklog `F-xx` = hallazgos de **esta misión** (así aparecen en los comentarios de código y pruebas). Los IDs permanentes a nivel de repositorio son **R-39, R-40 y R-41** del registro CP-BRA-001 (v2.49).

---

## Fase 0 — Preflight

- Repositorio localizado; rama creada desde `origin/main` real (`4c3915f4f`). Rama **R36 `fix/arch-r36-branch-protection` intocable** (no se cambió de rama ni se restauró nada en ese checkout).
- Leídos: `AGENTS.md`, `src/lib/cost-engine/README.md` (describía un motor ya superado), catálogo y registro CP-BRA-001, worklog del 2026-12-29 (formato), migraciones `20260615000001/2/4`, `20260619000006`, `20260902000002`, `20260916000002`, rutas `/api/product-cost-sheets/**`, `/api/cost-sheets/**`, `/api/store-cost-templates`, generador FC, exportadores PDF y tablas del editor.
- **Sincronización con `main`:** durante la misión `origin/main` avanzó a **`0bf5d2fb6dc73180c82b332425b984f18d825d6e`** (PR #1919, F8 lote 3: fichas de costo tras la puerta de dominio `src/server/product-cost-sheets`). Se fusionó en la rama (`a9d556c76`); el único conflicto (`product-cost-sheets/route.ts`) se resolvió conservando la versión de `main`, porque la puerta ya protege `POST`/`GET` (cliente de sesión + RLS, `canReadStore`/`canWriteStore`, producto ↔ tienda). `main` no tocó dependencias ni el registro de riesgos.
- Fuente normativa: texto oficial de la **Resolución 148/2023 del MFP** (Gaceta Oficial No. 64 Ordinaria de 2023-07-06; en vigor desde 2023-07-21): Art. 9 (coeficiente de gastos indirectos), Anexo I (estructura en 16 filas) y Anexo II (utilidad máxima por actividad).

## Fase 1 — Diagnóstico (hallazgo → evidencia → estado)

### Motor de cálculo

| ID | Hallazgo (ANTES) | Evidencia | Estado |
|---|---|---|---|
| M-01 | Un error de fórmula (división entre cero, símbolo inexistente, fórmula inválida) se devolvía como **total 0** sin rastro | fila con `total: 0` y sin `error` | **Corregido** — error estructurado por fila (`error.code`, mensaje, referencia, acción); estado `INVALID` |
| M-02 | El **resumen sumaba dos veces**: filas `TOTAL` más sus filas hoja | `summary.totalCost` ≠ fila 12.1 en la ficha estándar | **Corregido** — resumen = filas hoja por papel (`COST`/`MARGIN`/`TAX`); `TOTAL`/`INFO` excluidas |
| M-03 | Las referencias se resolvían **solo por clasificación posicional**; `ref('2.1')` caía en otra fila (vacaciones → 72,72 en la ficha de ejemplo) | prueba de regresión `cost-engine-integrity.test.ts` | **Corregido** — ID exacto primero, clasificación después |
| M-04 | Los ciclos se resolvían con **amortiguación silenciosa** (`damping`): un bucle que no estabilizaba devolvía números «aproximados» como válidos | `meta.damping` en el esquema antiguo | **Corregido** — grafo explícito + Tarjan; solo los ciclos reales iteran; convergencia exacta (delta 0) o `NON_CONVERGED` |
| M-05 | `0 / 0` en un prorrateo devolvía `0` sin aviso | — | **Corregido** — advertencia explícita; `x / 0` bloquea |
| M-06 | Un importe o valor histórico **no numérico** (`'abc'`) se trataba como 0 | — | **Corregido** — `NON_NUMERIC_INPUT`; vacío = 0, cualquier otro texto = error |
| M-07 | `mathjs` evaluaba la fórmula con **toda su superficie** (asignaciones, accesos, `import`, `evaluate`, creación de funciones…) | sondeos de la misión (`scripts/probe-mathjs.ts`) | **Corregido** — `mathjs` solo analiza; lista **permitida** explícita de nodos/operadores/funciones; intérprete propio con `Decimal` |
| M-08 | Tasas **cableadas** en el código (14 %, 5 %, 9,09 %, 30 %, 10 %, 13.2/0.9×0.1, CIF 1.0/1.5) sin procedencia; regla «utilidad ≤ 30 % del costo» sin fuente normativa | `validations.ts` (versión anterior) | **Corregido** — registro metodológico versionado `FC-RES148-2023` v1.0.0 con procedencia y vigencia; la regla del 30 % **retirada** (no coincide con el Anexo II) |
| M-09 | Política decimal **implícita** (sin escalas ni redondeo declarados) | — | **Corregido** — precisión 34, dinero 2, tasas 6, cantidades 4, HALF_UP declarado, redondeo por fila a `meta.decimals` |

### Adaptador, paridad y generación masiva

| ID | Hallazgo (ANTES) | Estado |
|---|---|---|
| A-01 | La generación masiva usaba un **segundo mapeo** (`prepareFichaForProduct`) con reglas distintas del editor (clasificación, tipos, prioridad de fórmulas, sin `vhFormula`) | **Corregido** — adaptador canónico único (`injectProductIntoSheet` + `buildEngineFichaDetailed`); prueba de paridad editor ↔ servidor ↔ masiva por huella de resultado |
| A-02 | El PDF masivo enviaba `rows[]` en vez de `calculatedValues`: **todos los totales salían 0.00** | **Corregido** — `buildMassiveExportBody` |
| A-03 | El papel de una fila (`COST`/`MARGIN`/`TAX`/`TOTAL`) se infería solo por posición | **Corregido** — `rowRoleFor(methodology)`; un `type` explícito prevalece |

### Exportación e interfaz

| ID | Hallazgo (ANTES) | Estado |
|---|---|---|
| X-01 | El PDF imprimía **«CERTIFICADO DE CONFORMIDAD» incondicionalmente**, incluso con filas erróneas o tasas sin validar | **Corregido** — solo si `normativelyVerified`; en caso contrario «PENDIENTE DE VALIDACIÓN NORMATIVA» con motivos |
| X-02 | `includeAnnexes: []` excluía **todos** los anexos | **Corregido** — vacío = todos |
| X-03 | Se podían exportar en PDF/Excel fichas con errores de cálculo | **Corregido** — bloqueado si `INVALID`/`NON_CONVERGED` |
| U-01 | La interfaz **no distinguía** ficha válida, incompleta, con advertencias o con errores bloqueantes | **Corregido** — `CostCalculationStatusBar` siempre visible; filas con error como «— error» |
| U-02 | Tras una excepción de cálculo se mostraban **resultados obsoletos** | **Corregido** — el hook vuelve al estado inicial |
| U-03 | Una referencia a fila inexistente se informaba como mero dato informativo | **Corregido** — advertencia (`MISSING_REF`); crítica en modo estricto |
| U-04 | El combo de clasificación de anexos usaba un **mapa cableado** que no coincidía con las filas reales | **Corregido** — opciones derivadas de las filas que consumen el anexo |
| F-20 | IDs de sección **duplicados** al añadir secciones en el store | **Corregido** — IDs únicos |
| U-06 | Banner técnico de diagnóstico visible para el usuario final | **Corregido** — solo fuera de producción |
| — | Alertas nativas (`alert`/`confirm`/`prompt`) en el módulo | **No hay** (verificado por búsqueda); se usan `toast`/diálogos |

### Aislamiento multitienda y persistencia

| ID | Hallazgo | Evidencia | Estado |
|---|---|---|---|
| **F-01 (crítico)** | Cinco rutas con cliente de servicio (`auto-generate`, `POST`/`GET /api/product-cost-sheets`, `quick-pdf`, `generate-from-template`, `recalculate`) **confiaban en el `store_id` del cliente**: un miembro de la tienda A podía generar, leer o recalcular la ficha de un producto de la tienda B | prueba estática `fc-isolation-invariants.test.ts` | **Corregido** — cuatro rutas con `FC_PRODUCT_STORE_MISMATCH` y lecturas acotadas por `store_id`; `POST`/`GET` quedaron cubiertos por la puerta de dominio de `main` (PR #1919) |
| F-02 | `DELETE /api/store-cost-templates` usaba el cliente de servicio **sin comprobar membresía admin** en la tienda | ídem | **Corregido** — `hasStoreMembership(..., ['admin'])` antes de `getAdminClient()` |
| F-14 | La atribución de auditoría del recálculo (`changedBy`) **provenía del cuerpo del cliente** (suplantable) | ídem | **Corregido** — `session.user.id` |
| F-03 | `POST /api/product-cost-sheets` persiste el `cost_price` **que envía el cliente** sin recomputarlo con el motor | `src/server/product-cost-sheets/service.ts:239,247,256` | **Pendiente — R-39** (cambio de contrato; propuesta lista) |
| F-04 | El RPC `save_product_cost_sheet` (SECURITY DEFINER, EXECUTE aún para `authenticated`) valida la membresía sobre la tienda pero **no que el producto pertenezca a ella**, y re-enlaza `products.cost_sheet_id` | `20260916000002:2369-2371`; cuerpo en `20260615000002` | **Pendiente — R-39** (requiere migración aditiva + decisión) |
| F-05 | Escrituras **no atómicas**: `products` → `product_cost_sheets` → `products.cost_sheet_id` en 2–3 sentencias sin transacción | `auto-generate/route.ts:214-260`; `src/server/product-cost-sheets/service.ts:247,256,266,305,316` | **Pendiente — R-40** |
| — | Infraestructura FC sin consumidores en `src/`: `fc_automation_config`, `fc_generation_log`, `fc_pdf_cache`, `purge_expired_fc_pdf_cache`, `get_fc_generation_stats` (`20260615000004`) | búsqueda en `src/` y `scripts/` | **Observación** para el propietario (no es defecto) |
| — | Plantillas del sistema con referencias **sin fila destino**: `vh('4.1.1')`, `vh('6.1.1')`, `vh('9.1')`; la fila 4.2 repite el tratamiento de la 4.1 | `MISSING_REF` al calcular | **Pendiente — R-41** (no se modificaron: cambio de valores sujeto a decisión) |

RLS verificada en migraciones: `product_cost_sheets`, `store_cost_templates`, `fc_*` con políticas acotadas por tienda (`is_global_admin() OR has_store_role(store_id, …)`). `get_or_create_product_cost_sheet` y `upsert_store_cost_template` quedaron solo para `service_role` en `20260902000002`.

## Fase 2 — Implementación

- **`src/lib/cost-engine/engine.ts`** (nuevo, motor v2): contexto (filas por ID y clasificación, anexos con interpretación estricta), resolución de referencias ID → clasificación, grafo de dependencias `total`/`vh`, Tarjan, resolución en una pasada de las filas acíclicas, iteración exacta de ciclos (`maxIter` 50, tope 1000, sin amortiguación), resumen por filas hoja, estado, certificación y huella `resultHash`.
- **`formula/evaluator.ts`** (nuevo): `compileFormula` (analizador + lista permitida + límites: 2000 caracteres, 500 nodos, profundidad 32, exponente ≤ 1000) y `evaluateFormula` (intérprete `Decimal`). `FormulaError` con códigos estables.
- **`money.ts`** (nuevo): política decimal y rangos de importe (|x| < 10¹⁵).
- **`methodology/registry.ts`** (nuevo): `FC-RES148-2023` v1.0.0 — CIF 1,5/1,0 y utilidad máxima del Anexo II **verificadas**; 14 %, 5 %, 9,0909 % y 10 % **pendientes de validación normativa** (la Resolución remite a la legislación tributaria y al MTSS; no se inventaron citas).
- **`safe-parser.ts`, `parser-factory.ts`** (reescritos): capa de compatibilidad sobre el evaluador restringido.
- **`shared-mapping.ts`, `build-ficha.ts`, `validations.ts`, `schemas.ts`, `types.ts`, `index.ts`**: adaptador canónico, tipos de fila por metodología, validaciones leídas del registro, importes `number | string`.
- **Hook y vistas**: `useCostSheetCalculator` (estado, problemas, certificación, avisos de anexos), `CostCalculationStatusBar` (nuevo), `CostSheetView`, `CostSheetFlatTable`, `CostSheetInteractiveTable`, `CostSheetCardView`, `CostSheetAnnexEditor`, `SmartSidebar`, `cost-sheet-store`.
- **Generación masiva y servicio FC**: `MassiveGenerator.utils.ts`, `fc-generator-service.ts`, `recalculate-on-price-change.ts`.
- **Exportación**: `pdf-shared.ts`, `pdf-format-bilingual.ts`, `pdf-format-standard.ts`, `pdf-format-res148.ts`, `pdf-generator.ts`, `generate-fc-pdf.ts`, `useCostSheetActions.ts`.
- **Rutas**: `product-cost-sheets/{route,auto-generate,quick-pdf,generate-from-template,recalculate}`, `store-cost-templates`, `cost-sheets/save`.

## Fase 3 — Cambios de comportamiento matemático (lo que el propietario verá distinto)

| # | Cambio | Fichas afectadas |
|---|---|---|
| 1 | **Resumen**: `totalCost`, `grandTotal` y `totalMargin` dejan de duplicar las filas `TOTAL`. En la ficha estándar `totalCost` = fila 12.1 y `grandTotal` = fila 14.1 | Todas las que tengan filas `TOTAL` con hijas |
| 2 | Una fila con error **ya no vale 0**: se marca «— error» y la ficha queda `INVALID` (no exportable) | Las que hoy ocultan un error |
| 3 | Referencias por **ID exacto** antes que por posición | Fichas con referencias ambiguas (p. ej. vacaciones) |
| 4 | Redondeo **por fila** a `meta.decimals` (por defecto 2), con referencias al valor ya redondeado | Diferencias de ±0,01 frente a cálculos sin redondeo intermedio |
| 5 | Utilidad: se evalúa contra el **Anexo II de la Res. 148/2023** (25/30/15/30 % según actividad), no contra «≤ 30 % del costo» | Fichas antes marcadas erróneamente |
| 6 | Mientras haya tasas pendientes, el PDF **no emite** certificación de conformidad | Todas (hasta validar las 4 tasas) |

## Fase 4 — Pruebas

| Batería | Resultado |
|---|---|
| Motor — integridad (`cost-engine-integrity.test.ts`) | **30/30** (errores que no se convierten en 0, precisión decimal, referencias, ciclos y convergencia, resumen por papeles, paridad editor↔servidor↔masiva, lista permitida de fórmulas con intentos hostiles, reproducibilidad y metodología) |
| Motor — fórmulas históricas (`cost-engine-formulas.test.ts`) | **25/25** (sin cambios en el contrato de fórmulas existentes) |
| Aislamiento (`api/fc-isolation-invariants.test.ts`) | **14/14** (12 invariantes estáticas: rutas con cliente de servicio y puerta de dominio `src/server/product-cost-sheets` + 2 de contrato de la ruta de cálculo) |
| Puerta de dominio de `main` (PR #1919): `f8-product-cost-sheets-parity` (fixture dorado), `fc-disconnect-hardening`, `fc-invalidate` | **Pasan** en el árbol fusionado (conjunto con motor y aislamiento: 6 archivos, 151/151) |
| Dominio completo (componentes, exportación, asistido, store, integración FC: 53 archivos) | **52 archivos pasan · 733 pruebas pasan · 3 fallan** — las 3 en `lib/res11-exporters.test.ts` (fechas `25/10/2026` vs `24/10/2026`, dependencia de zona horaria), **preexistentes** y ajenas a fichas de costo: el worklog de F8 del mismo día las lista entre los 39 fallos locales preexistentes |
| Suite Vitest completa | **649 archivos (813 s): 8.758 pasan · 40 fallan · 95 omitidas.** 39 de los 40 fallos están en los 8 archivos que el worklog de F8 del mismo día atribuye al entorno local (`performance-kpi` ×20, `dashboard-performance-kpi` ×11, `res11-exporters` ×3, `devolutions-fecha`, `thermal-receipt`, `f7-finanzas-parity`, `ValeSalidaCreateModal-fecha`, `POSOperationDateSection`: fechas y ventanas dependientes de zona horaria, ajenos a fichas de costo). El fallo 40 (`engineering-control/model-sync`) **lo causó esta misión**: el mapa de ingeniería commiteado registra el `sha256` del registro de riesgos, que pasó a v2.49 → corregido regenerando el modelo (`bun run model:generate`; `model:check` OK). **0 fallos funcionales introducidos.** |
| TypeScript — superficie de la misión (`tsconfig.mision-cost-engine-integrity.json`, heap 6,4 GB) | **0 errores nuevos**; el único error es preexistente en `main` (`<style jsx>` sin tipar en `CostSheetFlatTable.tsx:1401`) |
| ESLint — 40 archivos modificados | **0 errores** (10 avisos de estilo preexistentes) |
| Escáner del registro CP-BRA-001 (`scripts/quality/risk-scan.mjs`) | **PASS** — esquema válido, MD ↔ JSON consistentes (42 riesgos, 9 abiertos) |
| Regresión histórica sobre fichas reales | **No realizada**: no existen fixtures dorados en el repositorio (`fixtures/` solo tiene una ficha de demostración) y no se usaron datos de producción como banco de pruebas. Pendiente propuesto: ejecutar el motor v2 sobre instantáneas anonimizadas en un entorno de staging y clasificar los cambios con `resultHash` |

## Fase 5 — Servidor y E2E

- Servidor al cierre: `.env` PRINCIPAL activo (`wthkddeleylijmonclxg`) · PM2 `costpro` online · `GET /api/health` 200.
- **E2E contra la BD aislada CostproE2E** (ref `lguovmvrozxgssupkwpf`; `check-e2e-config` OK, `verify-remote-e2e` → «Base aislada PREPARADA»; `--retries=0`):
  - Smoke set CP-INFRA-011 (health, sentinel, auth, hygiene-probe, isolation-proof, inventory, pos-checkout, inventory-integrity): **91 passed / 0 failed (6,7 min)**.
  - Specs de fichas de costo (`cost-engine`, `cost-sheet-flow`, `fc-template-picker`, `fc-vistazo-pdf`): **20 passed / 0 failed**.
  - Guardrail `data-hygiene-guard`: **PASS — net delta = 0** (stores=0, users=0).
- **Incidencias del E2E (resueltas, declaradas):** (1) `pm2 restart costpro` no hace que el proceso cargue un `.env` cambiado — el servidor seguía compilando con el proyecto principal y el `global-setup` recibía 401; se resolvió ejecutando el servidor E2E de forma manual con el entorno aislado y verificando el proyecto embebido antes de lanzar Playwright. (2) Dos corridas fallidas dejaron 8+8 usuarios de run y un usuario de diagnóstico en la BD aislada; se borraron por UUID con el RPC guardado (`hardDeleteRunUser`). Quedan 9 perfiles residuales **preexistentes** de otras misiones (2026-11-08 a 2026-12-10), no tocados. (3) Una corrida del smoke set murió por falta de memoria del sandbox (un proceso del entorno ocupaba 7,2 GB de 8 GB): 25 passed y 66 `ECONNREFUSED`; se repitió con memoria disponible → 91/91.
- Build: compilación de producción completada («Compiled successfully», 77 s); el paso TypeScript del build fue terminado por el sistema por falta de memoria del sandbox (SIGKILL, exit 137) — no superado localmente; el CI del PR ejecuta «bun run build» completo.

## Fase 6 — Decisiones y límites de alcance

- **Valores históricos intactos.** No se cambió ninguna tasa «porque sí»: las que la norma verifica están `verified`; las que no se pudieron comprobar quedaron `pending_validation` y desactivan la certificación automática.
- **Corrección matemática por encima de la compatibilidad con un resultado erróneo** (principio 1 de la misión): los cambios 1, 2 y 5 de la Fase 3 son deliberados.
- **F-03, F-04 y F-05 no se corrigieron en esta misión**: F-04 exige una migración con revocación de un grant certificado y F-03/F-05 cambian el contrato de escritura; requieren decisión del propietario (R-39, R-40).
- **Plantillas del sistema no modificadas** (referencias sin destino): corregirlas supone decidir el tratamiento contable de las filas 4.1/4.2, 6.1 y 9 (R-41).
- **El catálogo CP-BRA-001 no tiene una regla de Fichas de Costo**: se propone **FC-001 «costo unitario reproducible y trazable a una metodología versionada»**.
- **Sin E2E propio del módulo**: no se añadió un spec de Playwright para fichas de costo; la cobertura nueva es unitaria y de integración.
- **Incidencias de entorno (declaradas):** (a) el disco llegó al 99 % tras `bun install` y se liberó espacio borrando la caché reproducible de Bun (`bun pm cache rm`); (b) al comprobar si otro checkout era escribible se creó y se borró de inmediato un archivo vacío `_probe` dentro de su directorio `.git` — no quedó ningún cambio, pero se declara por transparencia.

## Fase 7 — Pendientes y riesgos

1. **R-39 (ALTO, HYBRID)** — revocar `EXECUTE` de `save_product_cost_sheet` a `authenticated` y derivar `cost_price` en servidor.
2. **R-40 (MEDIO, HYBRID)** — escritura transaccional única para fichas de costo.
3. **R-41 (MEDIO, HUMAN)** — validación documental de las 4 tasas y corrección de las plantillas del sistema.
4. **Regresión histórica** en staging (Fase 4) antes de aprobar el cambio 1 de la Fase 3 en producción.
5. **E2E del módulo** (alta de ficha → cálculo → exportación) contra la BD aislada CostproE2E.
6. **Observación:** infraestructura FC sin consumidores (`20260615000004`); decidir si se retira o se usa.
7. **Preexistente:** error de tipos `<style jsx>` en `CostSheetFlatTable.tsx:1401` (presente en `main`).

## Fase 8 — Commits y PR

- `41f2749dc` — `fix(cost-engine): motor v2 con integridad matemática, lenguaje de fórmulas restringido y metodología versionada (MISIÓN 001)`
- `25b9adeb0` — `fix(cost-sheets): aislamiento multitienda, estado del cálculo en UI y exportaciones (MISIÓN 001)` (su guarda sobre `POST`/`GET /api/product-cost-sheets` quedó sustituida por la puerta de dominio al fusionar `main`)
- `a9d556c76` — fusión de `origin/main` (`0bf5d2fb6`, PR #1919)
- Commit de documentación: README del motor, registro de riesgos v2.49 y este worklog.
- **PR:** __PR__ (abierta, **sin fusionar**; revisión del propietario pendiente).
- Escaneo de secretos sobre el diff completo de la rama antes de abrir la PR: **0 coincidencias**.
