# MISIÓN ADNEGOCIO — REFINAMIENTO FUNCIONAL Y UX DE FICHAS DE COSTO

**Ruta:** Inicio → OPERACIÓN → Costo → Fichas de Costo → Experto
**Rama:** `feat/fichas-costo-experto-ux-20261201` · **Fecha:** 2026-12-01
**Alcance:** corregir cálculos, rediseñar el Editor de Cálculo, consolidar las tres vistas de Experto (Datos Generales / Estructura de costo / Anexos), identificación de ficha activa, retirada del tab Masiva (funcionalidad conservada en Generar).

---

## 1. Diagnóstico de la implementación original

Arquitectura relevada (sin reconstruirla):

- **Orquestación:** `CostSheetView.tsx` — secciones por `activeCostSection` (`main`=Estructura, `header`=Datos Generales, anexos romanos/`all-annexes`); tabs de Experto = `CostSheetMainTabs`.
- **Hoja tipo Excel:** `CostSheetFlatTable.tsx` (modo tabla por defecto) — columnas No. / CONCEPTO / UM / VALOR HISTÓRICO / TOTAL; `CostSheetCardView` (modo tarjetas) y `CostSheetInteractiveTable` (modo asistido).
- **Motor de cálculo:** `src/lib/cost-engine/` — `buildEngineFicha` + `calculateFicha` (Decimal, iterativo con damping, detección de ciclos), traductor `smartTranslate`, clasificador `classifyFormula`, persistencia vía `useCellEditor` → store zustand.
- **Editor de Cálculo:** modal en `FormulaEditor.tsx` (v5.8, modo Asistido/Experto) — sin contexto de celda, sin vista previa, sin inserción de referencias.
- **Masiva:** tab propia `massive-gen` + `CostSheetMassiveGenerator`; `GenEasyView` YA contenía una pestaña interna «Generación Masiva» con el mismo componente.

Debilidades confirmadas: cálculos aritméticos incorrectos (`=10+20` → 20), `=TotalAnexoX` → 0, modal incómodo y sin contexto, tabla sin selección/teclado/copiar-pegar/redimensionado, ficha activa invisible, `parseFloat` silencioso sobre «10+20» sin `=`.

## 2. Causas de los errores encontrados

| # | Error | Causa raíz |
|---|-------|-----------|
| FP-FORMULA-001 | `=10+20` → **20** | `smartTranslate` (formula-utils.ts:139): el `tokenRegex` contenía una letra `d` literal en vez de `\d` en sus clases de contexto. El `\d+` hacía backtracking y extraía `1` del literal `10` → al existir la fila id `1` se convertía en `ref('1')` y quedaba pegado al resto: `ref('1')0+20` → mathjs lo evalúa como multiplicación implícita `ref('1')*0+20` = **20**. Variante: con espacios (`=10 + 20`) los números completos se convertían en `ref()` de OTRAS filas (semánticamente erróneo). |
| FP-FORMULA-004 | `=TotalAnexoI` → **0** | `isSimpleAnnexRef` aceptaba la forma con prefijo `Total` y `shared-mapping` la ruteaba a `IMPORTAR_ANEXO`: el motor intentaba importar por el prefijo de la clasificación DE LA PROPIA FILA dentro del anexo (fila 8.1.2 → sin filas de anexo que casen) → 0 silencioso en vez del TOTAL del anexo. |
| Pérdida silenciosa | «10+20» sin `=` → **10** | `classifyFormula` caía a NUMERIC y `parseFloat("10+20")` = 10. |
| Validación incoherente | fórmula válida en validación, rota en cálculo | `validateFicha` parseaba con `translateFormulaFromSpanish` mientras el cálculo usa `smartTranslate`. |
| Auditoría engañosa | nota «Evaluated: =10+20» con resultado 20 | la nota solo registraba la fórmula cruda, ocultando la traducción intermedia. |
| FP-UX-002/003 (regresiones propias durante la misión, detectadas y corregidas en verificación de navegador) | editor que no cerraba tras guardar/cancelar | (a) reescritura de FlatTable perdió el import de `memo` (ReferenceError en runtime); (b) clicks de los botones del editor burbujean al `onClick` del `<td>` (los portales burbujean por el árbol de React) y reabrían el editor; (c) el keydown de Enter del input burbujeaba al contenedor `role=grid` y `setEditRequest` reabría el editor recién cerrado. |

## 3. Componentes modificados

| Componente | Cambio |
|---|---|
| `src/lib/cost-engine/formula-utils.ts` | Corrección del tokenRegex; regla nueva: literales numéricos SIEMPRE literales; solo ids multi-punto («1.1.1») se envuelven en `ref()`. |
| `src/lib/cost-engine/formula-classifier.ts` | Aritmética implícita sin `=` → EQUATION; `isSimpleAnnexRef` solo forma simple `AnexoX` (FP-FORMULA-004). |
| `src/lib/cost-engine/index.ts` | `validateFicha` valida con `smartTranslate`; nota de auditoría incluye traducción y resultado; sin `console.log` de depuración. |
| `src/lib/cost-engine/cell-updates.ts` (**nuevo**) | Fuente única de los cambios de fila al editar una celda — la comparten el guardado real y la vista previa. |
| `src/lib/cost-engine/formula-preview.ts` (**nuevo**) | Vista previa con el MOTOR REAL (produce + buildEngineFicha + calculateFicha), sin tocar el store. |
| `CalculationEditorModal.tsx` (**nuevo**) | Editor de Cálculo rediseñado (§6, prioridad máxima). |
| `FormulaEditor.tsx` | Input compacto conservado; modal delegado al nuevo editor; stopPropagation (FP-UX-002); guarda por modal abierto. |
| `CostSheetFlatTable.tsx` | §3B completo: redimensionado persistente, selección/rango, teclado (flechas/Tab/Enter/F2/Esc/Home/End), copiar/pegar TSV multi-celda, colgroup + colgroup widths, clic selecciona / doble clic edita, guardas FP-UX-002/003. |
| `CostSheetFichaIdBar.tsx` (**nuevo**) | Identificación permanente de la ficha activa (nombre, código, estado de persistencia). |
| `CostSheetView.tsx` | Barra de ficha activa + `massive-gen` resuelto como GenEasyView(masiva). |
| `CostSheetModuleNav.tsx` / `MobileTabBar.tsx` / `useCostSheetViewState.ts` | Tab Masiva retirado (desktop y móvil) con deep-links intactos. |
| `GenEasyView.tsx` | Prop `initialTab` para llegar directo a la pestaña masiva. |
| `CostSheetHeaderEditor.tsx` | §3A: Enter guarda y avanza al siguiente campo. |
| `useCellEditor.ts` | Refactor a `computeCellUpdates` (un solo pipeline) + sugerencias de anexos. |
| `CostSheetInteractiveTable.tsx`, `CostSheetCardView.tsx` | Contexto de celda al Editor de Cálculo (mismas reglas en todas las vistas). |
| Pruebas | `cost-engine-formulas.test.ts` (**nuevo**, 24 casos) + tests actualizados al nuevo spec + 2 bombas de tiempo corregidas. |

## 4. Mejoras realizadas (resumen)

1. **Cálculo exacto** (motor existente corregido, no reemplazado; sin `eval`/`Function`).
2. **Editor de Cálculo**: contexto de celda (ficha/concepto/columna/valor actual), área amplia, inserción de referencias por clic (filas con búsqueda y `vh`), anexos (`TotalAnexoX`/`AnexoX`/`SUM_ANEXO`), vista previa inmediata con el motor real, errores comprensibles, edición segura (Cancelar restaura), guardado solo en la celda objetivo. El Constructor asistido se conserva como modo secundario.
3. **Estructura de costo tipo Excel** (comportamiento, la estética se conserva): anchos por arrastre persistidos, selección y rango, navegación por teclado, copiar/pegar TSV multi-celda, diferenciación editable/calculado.
4. **Datos Generales**: Enter avanza al siguiente campo.
5. **Ficha activa permanente** en Experto (como el libro activo en Excel).
6. **Tab Masiva retirado**; generación masiva íntegra dentro de Generar; deep-links de comandos/paleta siguen funcionando.

## 5. Resultados de las pruebas

**Motor (vitest, pipeline real `buildEngineFicha`+`calculateFicha` con ficha derivada de la plantilla de reinicio) — 24/24 PASS:**
`=10+20→30` · `=10*20→200` · `=(10+20)*2→60` · decimales intactos (`=1.1+2→3.1`) · `ref()/vh()` entre celdas · dependencias reactivas (cambio de VH y de anexo actualizan dependientes) · anexos: `TotalAnexoI→80`, `SUM_ANEXO`, `GET_ANEXO_DATO`, ruta `IMPORTAR_ANEXO` por prefijo · valor histórico íntegro (FIJO y `vhFormula` sin pisar el histórico) · `classifyFormula` · vista previa = motor real + edición segura + dirty.

**Suite completa relevante:** `lib`+`contracts`+`unit` = **1721/1721 PASS**; `components`+`hooks`+`store`+`ui` = 1762 PASS / 6 skipped (dos bombas de tiempo de fecha corregidas: sales-dashboard-periods, product-comparison-view; MobileTabBar actualizado al nuevo spec).

**Verificación funcional en navegador (BD aislada E2E CostproE2E, usuario admin dedicado):** vista previa «30.00» con `=10+20` en vivo; guardar `=5+5→10.00`, `=8+9→17.00`, `=9+11→20.00` con cierre correcto del editor y recálculo de dependientes (fila padre 1 → 30.00); Cancelar restaura el original sin tocar el store; Enter/F2/✓/✗/modal Guardar/Cancelar cierran; flechas y Tab navegan (1.3:4 → 1.4:4); arrastre de columna TOTAL 130px → 210px (persistido); deep-link `tab=massive-gen` → Generar con pestaña masiva activa; Enter en Datos Generales avanza campo; anexos renderizan con trazabilidad.

**Estática:** `tsc --noEmit` PASS · `eslint src --quiet` 0 errores (avisos preexistentes de `<button>` crudo) · `bun run build` NO ejecutable en este sandbox por memoria (OOM del contenedor de 4 GB con Turbopack y con webpack; el mismo comando con `NODE_OPTIONS=4096` es el que corre el CI de GitHub en runners de mayor memoria) — validación de compilación cubierta por tsc + dev server (compilación en caliente de las rutas afectadas) + pruebas.

## 6. Estado del CI

### 6.1 Auditoría independiente del PR (2026-12-01, pre-merge)

**Hallazgo 1 — Vercel en rojo (fallo real del PR):** el check «Vercel» del PR reportó *Deployment has failed* para `e71c8ac66`. Causa raíz: 3 errores de TypeScript en archivos propios del PR (`CalculationEditorModal.tsx:428` TS2345 `previewResult` posiblemente `undefined` hacia `formatAccounting(number)`; `formula-preview.ts:91` y `fp-formula-001-verify.ts:63` TS18048 `deepValidationErrors` opcional). `next build` en Vercel ejecuta el typecheck (el repo solo lo desactiva con `PERF_AUDIT_BUILD=1`) → despliegue abortado. Corregido en `6e4a69d65` siguiendo el patrón `(x || [])` que ya usaba `useCostSheetCalculator`; Vercel re-desplegó en verde sobre ese SHA.

**Hallazgo 2 — workflows de GitHub Actions NUNCA corrieron para esta rama** (0 runs en `feat/fichas-costo-experto-ux-20261201` mientras ramas simultáneas sí generaban runs): recurrencia de la anomalía documentada en `ci.yml` (CP-FIN-FINAL-CLOSE-005). Se aplicó el remedio sancionado: re-disparo manual vía `workflow_dispatch` de los 5 workflows (CI · Test Coverage · Security CI Gate · SQL Security Gate · E2E Aislado) sobre el SHA final, sin desactivar ningún gate.

**Hallazgo 3 — test de navegación desactualizado:** `gate1-navigation.test.ts:655` esperaba el contrato viejo `moduleTabForCostSection('massive-gen') → 'massive-gen'`; el PR cambió el contrato a `'gen-easy'` (tab Masiva retirado, deep-link resuelto dentro de Generar) pero el test no fue actualizado. Corregido al contrato nuevo documentado.

**Hallazgo 4 — verificación de la misión (§4-§6):** revisión de código independiente de los 25 archivos: corrección del motor verificada con la plantilla real (regresión 24/24), sin `eval`/`new Function` en el diff, el helper `annexTotal` del Editor usa EXACTAMENTE la cadena de normalización del motor (`total→amount→depreciation_cost→price_total→importe`), `computeCellUpdates` es la única fuente de cambios de celda (guardado y vista previa), la funcionalidad Masiva está íntegra dentro de Generar (deep-link `tab=massive-gen` → GenEasyView con pestaña masiva activa) y las tres vistas pasan contexto de celda al Editor.

**Mejoras aplicadas por la auditoría (b15640acf):** cobertura nueva para §2 (`cost-sheet-ficha-id-bar.test.tsx`: nombre/código/estado de nube/fallback) y refuerzo del pipeline compartido para la columna VH en `cost-engine-formulas.test.ts`.

### 6.2 Checks del PR

Los checks corren sobre la rama (los events automáticos presentaron la anomalía documentada; se re-dispararon vía `workflow_dispatch` — mismo conjunto de jobs y gates, sin debilitar controles). El build de CI usa `NODE_OPTIONS="--max-old-space-size=4096"` (workflow `ci.yml`), que sí cabe en los runners de GitHub. E2E Aislado corre sobre la BD aislada CostproE2E con el smoke set CP-INFRA-011.

## 7. Compatibilidad con fichas anteriores

- Las fórmulas guardadas siguen la sintaxis de siempre: `ref('x')`, `vh('x')`, `AnexoX`, `TotalAnexoX`, `SUMA/PCT/ROUND2/REDONDEO`, `=SUMA(hijos)`. Todas las plantillas del repositorio (reinicio/furniture/…) se evalúan sin cambios semánticos (suite de regresión lo verifica con la plantilla real).
- **Cambio de semántica deliberado y documentado:** un número «puro» (entero o decimal, p. ej. `10`, `1.1`) ya NO se interpreta como referencia de fila — es un literal. Antes la conversión automática existía pero era errónea (el bug `=10+20`→20). Para referenciar filas: `ref('14.1')` explícito (como todas las plantillas) o el selector visual del Editor de Cálculo. Los ids multi-punto (`1.1.1`) siguen auto-referenciándose.
- El localStorage del store y las fichas guardadas en Supabase no cambian de formato; los anchos de columna viven en una clave propia (`costpro-fc-col-widths-v1`).

## 8. Limitaciones pendientes

1. **Build local**: no ejecutable en el sandbox por RAM (ver §5); queda cubierto por CI.
2. **Residuo E2E estructural**: la creación de tiendas del run E2E genera asientos de apertura (`fin_entries`) y el libro contable inmutable bloquea el hard-delete de esas tiendas y del usuario admin creador (FK) — el propio mecanismo de teardown recurre al archivado sancionado. Requiere diseño (p. ej. basura específica de E2E o plantilla sin apertura) fuera del alcance de esta misión. El proyecto aislado ya arrastraba usuarios residuales de sesiones anteriores (32 vs límite 12); de este run solo queda 1 admin FK-bloqueado + 2 tiendas archivadas.
3. La referencia estilo Excel «B2*C2» (letra+fila) no está soportada por el modelo actual de referencias (documentado; la sintaxis canónica es `ref()`/`vh()` con el selector visual).
4. El grid almacena los anchos por columna de forma global (no por ficha).
