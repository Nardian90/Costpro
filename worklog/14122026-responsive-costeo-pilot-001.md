# 14122026 — ADNEGOCIO-RESPONSIVE-COSTEO-PILOT-001 — Segundo piloto responsive: panel Costeo Dinámico

**Misión:** seleccionar, implementar, probar y fusionar una mejora responsive concreta en una pantalla del área de Costeo (Costeo dinámico / Estructura de costo / Fichas de costo). Ciclo completo: implementación → pruebas → PR independiente → merge commit cuando los controles estén verdes.

**Rama:** `fix/responsive-costeo-pilot-001-20261214` (desde `origin/main` `28ce592d5f0b804a5bf878dac8ea0afdcb5e7c3a`, que ya incluye el merge del PR #1837 de arquitectura — sin cambios de interfaz).
**Base técnica:** Next.js 16 App Router · TypeScript · Tailwind CSS 4 · shadcn/ui · Supabase · Socket.io. Solo presentación e interacción visual.

---

## 1. Preflight [MEDIDO]

- `origin/main` verificado por fetch + GitHub API: **`28ce592d5`** (merge PR #1837, R-33 — docs/riesgos + sonda de escáner; `git diff ad171fa..28ce592d5 -- src/ e2e/` **vacío**: cero cambios de interfaz paralelos que afecten a Costeo).
- PRs abiertos al inicio: **0**. Durante la misión apareció el PR #1839 (F5-S11G, protecciones de recepciones): migraciones + manifiestos + tests — **no toca UI ni costeo** (verificado por lista de archivos).
- Worktrees: checkout principal del propietario (`audit/architecture-global-001-20261209`, working tree sucio ajeno) **intacto**; trabajo exclusivamente en worktree propio `wt-costeo-pilot`.
- Worklogs de continuidad leídos: `12122026-responsive-diagnostic-001.md` (diagnóstico #1831 — las 3 áreas de Costeo quedaron listadas como pendientes #1) y `14122026-responsive-pos-closure-003.md` (cierre POS #1834/#1838).
- Protección de `main` verificada por API: checks requeridos `TypeCheck + Lint + Unit Tests + Build`, `Security Audit`, `Unit & Integration Tests`; `enforce_admins`; sin force-push.

## 2. Las tres áreas candidatas — relación real [INSPECTADO]

Las tres **son vistas independientes** del submenu «Costo» renderizadas por `TerminalShell` (no tabs de un módulo común):

| Área | Vista | Componente | Tamaño | Tabla principal |
|---|---|---|---|---|
| Costeo dinámico | `/?view=costeo-dinamico` | `CosteoDinamicoView.tsx` | 639 líneas, 1 archivo | 13 columnas (checkbox, Producto, Exist., Costo Base, +Servicios, +Comisiones, +Impacto Camb., Costo Real, Precio Act., Margen %, P. Sugerido, FPR, Riesgo) + KPIs + selector de tasa + filtros de riesgo + flujo commit de precios |
| Estructura de costo | `/?view=estructura-costo` | `EstructuraCostoView.tsx` | 265 líneas, 1 archivo | 11 columnas + tfoot TOTALES, filtros de fecha/búsqueda |
| Fichas de costo | `/?view=cost-sheets` | `CostSheetView` + 60+ componentes | ~22k líneas, módulo completo | Editor experto multi-tab (Plantillas/Datos Generales/Estructura/Anexos), nav con scroll horizontal |

## 3. Problemas medidos (barrido Playwright, BD aislada CostproE2E)

Evidencias: `audit-evidence/responsive-costeo-pilot-001-20261214/{before,after}/` (23 mediciones × fase + capturas). Datos: tienda + 12 productos (semilla Diagnóstico del RSPD) + 2 recepciones USD@420 + tasa BCC seg3 435; login real por UI; **cero conexión con producción**.

### A. Costeo dinámico (el piloto)
- **Tabla: contenido 1089px; oculto tras scroll lateral**: 797px @360, 661px @768, 437px @1024, 95px @1366. Las columnas de decisión (Costo Real, Precio Act., Margen %, P. Sugerido, FPR, Riesgo) quedaban AL FINAL — el usuario de tablet debía desplazar ~660px para ver el margen o el precio sugerido.
- **KPIs cortados**: `lg:grid-cols-6` a 1024px deja 62px por tarjeta → `$103.7M`/`$107.4M`/`$106.9M` truncados; a 768px (`md:grid-cols-3`, 98px) `$106.9M` también se corta.
- Nombres de producto truncados por `truncate max-w-[200px]` cuando el ancho aprieta.

### B. Estructura de costo (descartada esta misión)
- Tabla 1218px: oculto 926px @360, 790px @768, 566px @1024, 224px @1366; nombres truncados 3/12. Mismo patrón que A (candidata natural al siguiente ciclo).

### C. Fichas de costo (descartada esta misión)
- Editor experto: 48 elementos con recorte @360 (nav «ARENA…», barra de fórmula, tabla de ficha 234px ocultos @360, 318px @768). Módulo desktop-first por diseño con nav de scroll horizontal; cualquier mejora cruza decenas de componentes → alto acoplamiento, fuera del criterio «pocos archivos/bajo riesgo» de esta misión.

## 4. Piloto seleccionado: **Costeo Dinámico** (justificación)

1. Problema reproducible con métricas y capturas (tabla de decisión inalcanzable en tablet; KPIs ilegibles).
2. Importancia operativa diaria: es el panel de decisión de precios (rol costo/admin).
3. Mejora visual perceptible de inmediato.
4. Bajo acoplamiento: 1 archivo, cero lógica, cero servicios/APIs/RPC/migraciones.
5. Verificación objetiva: mismas métricas antes/después + E2E oficiales.

## 5. Solución (1 archivo, 18 líneas de clases, cero lógica)

`src/components/views/terminal/views/costeo_dinamico/CosteoDinamicoView.tsx`:

1. **Jerarquía responsive de columnas** (divulgación progresiva, nada desaparece del producto): siempre visibles `checkbox · Producto · Costo Real · Precio Act. · Margen % · P. Sugerido · Riesgo`; `Exist.` y `FPR` reaparecen ≥1024px (`hidden lg:table-cell`); el desglose (Costo Base, +Servicios, +Comisiones, +Impacto Camb.) reaparece ≥1536px (`hidden 2xl:table-cell`), donde la tabla completa cabe entera.
2. **KPI grid**: `grid-cols-2 lg:grid-cols-3 xl:grid-cols-6` (antes `md:grid-cols-3 lg:grid-cols-6`) — elimina el corte de valores en 768/1024.
3. **Importes `whitespace-nowrap`** — ningún importe ni porcentaje se parte a mitad de número.
4. **Padding horizontal compacto <1024px** vía variante arbitraria a nivel de tabla (`[&_td]:px-1.5 [&_th]:px-1.5 lg:[&_td]:px-2 lg:[&_th]:px-2`) — sin `!important`, sin CSS nuevo.
5. **Nombre**: cap responsivo `max-w-[160px] xl:max-w-[200px]` + `title` nativo con el nombre completo (hover/pulsación larga lo recupera).

Conservado intacto: identidad negro+verde neón, ProductCard, `POSTableView`, `POSCart`, motor de costeo, commit de precios (checkbox → modal → confirmar), selector de tasa, filtros de riesgo, exportación CSV (que mantiene TODAS las columnas).

## 6. Resultado medido (antes → después, px ocultos tras scroll)

| Ancho | Antes | Después | Mejora | Nota |
|---|---:|---:|---:|---|
| 360 | 797px | **257px** | −68% | scroll solo para P. Sugerido/Riesgo |
| 390 | 759px | **219px** | −71% | |
| 430 | 719px | **179px** | −75% | |
| 768 | 661px | **121px** | −82% | decision core (Producto/Costo Real/Precio/Margen) visible de inmediato |
| 1024 | 437px | **24px** | −94% | +Exist./FPR reaparecen |
| 1366 | 95px | **0px** | −100% | antes incluso desktop tenía 95px ocultos |
| 1920 | 0px | **0px** | = | tabla completa (13 cols) desde ≥1536 |

KPIs: 6/6 valores y subtítulos completos a 768/1024/1366/1920 (antes 3 cortados @1024, 1 @768).
Limitación residual documentada: nombres >160px se elipsizan <1280px (8/12 del dataset) — identificación completa recuperable vía `title` nativo; el CSV mantiene los nombres íntegros.

## 7. Pruebas [EJECUTADAS]

- **Unit relacionadas (local)**: `costeo-dinamico.test.ts`, `useUserPreferences.test.ts`, `c-cost-module.test.tsx`, `gate1-navigation.test.ts`, `gate1-url-sync.test.ts`, `mobile-tabbar-parity.test.ts` — **212/212 PASS**.
- **Lint (local)**: 0 errores / 1717 warnings = **baseline exacta de main** (sin incremento).
- **E2E focalizadas oficiales (local, BD aislada, servidor de la misión :3001)**: `accessibility.spec.ts` + `mobile-viewport-audit.spec.ts` — **17/17 PASS**; teardown del run `E2E-20261214-D5CDCD` «Guardrail PASS — net delta = 0».
- **Prueba interactiva (768px)**: selección 2 productos → botón «Actualizar 2 precios» → modal commit centrado (448px, dentro del viewport) → Cancelar sin escritura; orden por Margen % OK.
- **TypeCheck + Build local**: OOM reproducible del sandbox (limitación documentada desde el piloto POS) → cubiertos por los checks CI `TypeCheck + Lint + Unit Tests + Build` sobre el head final.
- **Suite Vitest completa**: la ejecución local excede los 9 min del sandbox; es check CI obligatorio (`Unit & Integration Tests`).
- **Clasificación de riesgo (PULL_REQUEST_TEST_POLICY.md)**: `src/components/**` → **MEDIUM**; sin spec E2E del módulo costeo en el repo (documentado) → la verificación del módulo son el barrido medido + prueba interactiva + specs oficiales de accesibilidad/viewport; E2E Aislado (workflow manual) se dispara sobre el head final.

## 8. Higiene BD aislada

- Aprovisionamiento fail-closed (state-file antes de crear recursos, patrón rspd2): run `CSTP-NF9C3S`. Un teardown concurrente de la CI (PR #1839, E2E Aislado en vuelo) barrió el primer aprovisionamiento (usuarios `e2e-*` en su ventana de limpieza) → re-aprovisionado tras verificar que no quedaban ejecuciones en curso, sin competir por la BD.
- Al cerrar el ciclo visual, cleanup con mecanismos oficiales (`hardDeleteTestStore`, `hardDeleteRunUser`, `deleteRunTenantIfEmpty`) → **residuos 0/0 (net zero)**; la BD aislada queda limpia para la CI.
- Cero escrituras en producción (`wthkddeleylijmonclxg` nunca conectado). PM2 del propietario detenido temporalmente solo para el build (OOM) y restaurado al cierre.

## 9. Riesgos y reversión

- **Riesgos**: (a) densidad: el desglose financiero requiere scroll ≥1024px o pantalla ≥1536px — mitigado por Costo Real siempre visible + CSV completo; (b) nombres >160px elipsizados en tablet/móvil — recuperables por tooltip nativo y CSV; (c) cero cambios de cálculo/precio/permisos — el flujo commit es byte-a-byte el mismo.
- **Reversión**: revert de 1 commit (solo clases Tailwind en 1 archivo); sin migraciones, sin estado, sin datos.

## 10. Continuidad del programa Responsive & UX

- **Piloto POS (768–1023px): fusionado** (#1834). **Piloto Costeo Dinámico: esta misión.**
- **Siguiente pantalla pendiente: Estructura de Costo** (`estructura-costo`) — mismo patrón de tabla ya medido (790px ocultos @768; nombres truncados 3/12); la solución diseñada aquí se traslada casi 1:1 (11 columnas + tfoot TOTALES).
- Después: fichas de costo (editor experto — requiere misión dedicada por acoplamiento), IPV, recibos térmicos/post-venta, configuración, finanzas profundas, storefront público, chat IA, paisaje móvil en dispositivo físico.
