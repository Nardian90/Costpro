# CP-FX-UX-REDESIGN-AND-SIMULATOR-CONSOLIDATION-002 — Expediente de auditoría y rediseño

**Fecha:** 2026-11-29 · **Rama:** `feat/cp-fx-ux-redesign-20261129` · **Alcance:** Inicio → ANÁLISIS → Inteligencia Cambiaria

---

## A. HISTÓRICO — filtros y gráfica

### A.1 Causa raíz de los filtros no persistentes
El tab `Histórico` se **desmonta** al cambiar de pestaña (render condicional `activeTab === 'history' &&` en el padre). Todo el estado del filtro vivía en `useState` volátil (`preset=9999` = «Todo», `useCustomRange`, `startDate/endDate` como `Date`): al salir del tab, navegar o recargar, la selección se perdía y volvía a «Todo el histórico».

### A.2 Nuevo mecanismo de persistencia
`useUserPreferences('exchange-intelligence:history-filters')` — el hook canónico de la app (tabla `user_preferences` con RLS, cross-device, fallback `localStorage` con prefijo `costpro:`, migración automática y realtime). **Sin almacenamiento duplicado.** Las fechas viajan como cadenas civiles `yyyy-MM-dd`; el valor persistido se sanea (`sanitizeHistoryFilter`): formato viejo, corrupto o el legado `presetDays=9999` degradan al **mes actual**, jamás resucitan «Todo».
Módulo puro: `src/lib/exchange-intelligence/history-filters.ts` (+18 pruebas unitarias).

### A.3 Rango predeterminado
`defaultHistoryFilter(today)`: **primer día del mes actual → fecha operativa de Cuba** (`getOperativeDate`, `America/Havana`), calculado dinámicamente. Caso de la misión verificado: 2026-11-28 → `[2026-11-01, 2026-11-28]`. «Restablecer» devuelve SIEMPRE al mes actual dinámico. **«Todo el período» eliminado** (sin botón, sin preset, sin 9999).

### A.4 Causa raíz de la discrepancia 910 vs 980 (CRÍTICA)
**Confirmada empíricamente contra la BD real**: `exchange_rates` (segmento 3) tiene 1075 filas; PostgREST limita cada respuesta a **1000 filas** (`db-max-rows` — verificado: `content-range: 0-999/1075` incluso pidiendo `limit=2000`). El `GET /api/exchange-rates?days=all&source=all` (consulta del Histórico vía archive-loader) **no fijaba límite** → recibía las 1000 filas más antiguas (orden ASC). La fila #1000 es exactamente `2026-11-13 · Diviza · USD · 910` → la gráfica terminaba en 910 y perdía las 75 filas 14/11→28/11 (subida 915→980). La tarjeta usa `days=90` (~350 filas, sin truncado) → mostraba 980.
**Fix:** recuperación paginada `.range()` por páginas de 1000 (tope 10 000) hasta agotar el conjunto; `days=90` completa en una página (coste cero), `days=all` necesita 2+. Verificación contra BD real: 1075/1075 filas, último Diviza USD = 2026-11-28 → 980. Prueba de regresión incluida (serie de referencia 950…980 íntegra).

### A.5 Fix adicional (off-by-one TZ)
El rango personalizado comparaba `parseISO(d.date)` (medianoche UTC) contra `startDate` del Calendar (medianoche local): en Cuba UTC-5 el día «Desde» quedaba excluido ~5 horas. Ahora: comparación lexicográfica de cadenas `yyyy-MM-dd` (inmune a zonas horarias).

## B. SIMULADOR — consolidación

### B.1 Arquitectura final
Tab único **«Simulador»** (`lazy/SimulatorTab.tsx`, code-splitting):
- **Franja de contexto de mercado**: tasas vigentes (informal/BCC) + variaciones 24h/7d/30d por días de CALENDARIO (antes: índices hacia atrás en «Variaciones»).
- **Sección A · Simulador de inversión** (antes en «Variaciones»): monto USD, fecha de la serie unificada, escenario informal/BCC; valor inicial/actual, ganancia nominal, variación %, período; lectura económica (nominal ≠ poder adquisitivo).
- **Sección B · Costo y margen de producto** (antes tab «Mi Producto» — tab ELIMINADO): veredicto (utilidad real, margen real, precio recomendado, ajuste necesario, pérdida mensual), historia en tabla de 3 momentos, comparativa informal vs BCC.
- **Sección C · Simulador de escenarios** (antes inline «Simulador de Escenarios»): tasa inicial (manual/serie), costo, ventana 30/60/90, proyección a 7 días, calidad del ajuste.

Tabs eliminados: **«Variaciones»** y **«Mi Producto»** (navegador, render e imports; ficheros borrados tras migrar el 100% de la funcionalidad).

### B.2 Auditoría del margen (recargo vs margen bruto)
La fórmula histórica era `precio = costo × (1 + %)` (**recargo sobre costo**) pero la UI lo llamaba «Margen deseado (%)» — con 30% el margen bruto contable equivalente es 23,1%, no 30%.
Fix: selector explícito **«Recargo sobre costo»** (default = fórmula histórica, sin cambio silencioso) / **«Margen bruto sobre venta»** (`precio = costo/(1−%)`, imposible con % ≥ 100). Salidas nuevas: `realMarginOnSalesPct` (margen sobre ventas) diferenciado de `realMarginPct` (recargo sobre costo, conservado sin cambio de significado). Caso de la misión probado: 236/980 = 24.08% recargo ≠ 19.41% margen sobre ventas.

### B.3 Investigación 843 vs 989 (proyecciones contradictorias)
**Causa raíz:** 4 copias del mismo OLS con series/ventanas/mínimos divergentes — `product-analysis.ts` (x=índice, serie unificada completa ~7 meses → ~843), `SimulatorTab` inline (x=índice, 90 días → ~989), `forecastTrend` del Dashboard (filas sin dedup) y `HistoryTab` local. El x por **índice de observación** comprime los huecos (el salto elToque→Diviza de ~3 meses cuenta como 1 paso).
**Fix:** motor único `src/lib/exchange-intelligence/forecast.ts`: x = **días reales de calendario**, ventana EXPLÍCITA y comunicada, pendiente CUP/día, R² y puerta de honestidad (≥5 obs. y R² ≥ 0.4; si no: «sin proyección confiable» + razón). Igual serie + igual ventana + igual modelo → **igual resultado por construcción** (verificado visualmente: producto y escenarios muestran ambos 996 CUP con ventana 30d). Consumidores: Sección B, Sección C, Dashboard (N4). R² alto NO se presenta como garantía (notas «escenario estadístico, no garantía»). Las 4 copias quedaron en 1.

## C. DASHBOARD — estructura anterior vs nueva

| Antes (7 bloques, con duplicación) | Nueva jerarquía por niveles |
|---|---|
| 2 tarjetas de tasa (BCC / Informal) | **N1** — 2 tarjetas compactas (conservadas: son la parte acertada) |
| Tarjeta Brecha con grid de 5 métricas + caja de estado | **N2** — brecha compacta: +11% · +101 CUP · clasif. FMI + una línea de evolución (vs promedio 90d, Δ7d); estadística completa en tooltip |
| 3 KPI cards (volatilidad, semanal, proyección) | **N3** — «Indicadores de mercado» en UNA tarjeta (volatilidad 7d, semanal, mensual, presión) + desplegable de detalles estadísticos |
| — (la proyección vivía solo en KPI) | **N4** — Proyección 10 días con motor compartido, etiquetada «Estimación», R² y nota honesta |
| Análisis Ejecutivo con grid de 4 métricas repetidas | **N5** — análisis ejecutivo DINÁMICO (texto generado de los valores vigentes, sin repetir cifras ya mostradas) |

**Duplicación eliminada** (antes ×2 cada uno): diffPct, z-score, promedio 90d, proyección 10d y la explicación de brecha casi copiada textual entre tarjetas.

**Indicadores corregidos:** UNA serie informal canónica (deduplicada por fecha, solo observaciones, ascendente); volatilidad 7d sobre ventana calendario con **un decimal** (antes `toFixed(0)` mostraba «0%» con 0.4% y contaba el día de hoy dos veces por la virtual cf); cambio semanal/mensual por calendario (antes `slice(-30)` filas). Umbrales de Alertas alineados a la escala FMI del Dashboard (antes 300/400% absolutos contradictorios).

## D. DISEÑO — evaluación visual

16 capturas comparativas (antes/después × desktop oscuro/claro × móvil oscuro) generadas contra la **BD aislada** sembrada con el caso de referencia (serie real Diviza 25/10→28/11 + BCC + archivo elToque; usuario de capturas soft-deleted al final, net-zero verificado).
- **Oscuro:** sin superficies ámbar grandes (antes: tarjeta Brecha y Análisis Ejecutivo con fondo ámbar completo); acentos solo en estados (success/warning/destructive) con fondos /10.
- **Claro:** misma estructura, tokens idénticos — sin regresión de modo claro.
- **Móvil (390px):** tarjetas de tasa en columna, tabs con scroll horizontal, franjas compactas; sin desbordes.
- «Todo» visible en las capturas ANTES; eliminado en las DESPUÉS. Rango por defecto «2026-11-01 → 2026-11-28» visible en el Histórico.

## E. CALIDAD — verificaciones

- **TypeScript:** `tsc --noEmit` → 0 errores.
- **Pruebas del dominio:** 12 ficheros → **207/207 OK** (nuevos: paginación 4, forecast 12, history-filters 18, margen/recargo 12; actualizados: navegación consolidada, badges anclados, product-analysis null-safety). Suite completa del repo en el CI del PR.
- **Build de producción:** compile en frío OK (62 s). El `next build` completo (fase page-data) excede el cgroup de 4 GB sin swap del sandbox del agente — se delega al runner de CI (7 GB), que ya usa `--max-old-space-size=4096`.
- **E2E/visual:** sesión real contra BD aislada (login por el formulario de la app), 16 capturas de los 4 tabs en ambos temas y móvil. Datos sembrados limpiados (tasas → 0 filas; usuario soft-deleted vía `managed_soft_delete_user`, login revocado).
- **Reglas respetadas:** no se modificaron observaciones históricas; multitienda/permisos/RLS intactos (solo lectura en producción; escrituras únicamente en la BD aislada).

## Archivos modificados (misión)

- `src/app/api/exchange-rates/route.ts` — paginación (causa raíz 910→980)
- `src/lib/exchange-intelligence/forecast.ts` — NUEVO motor único de proyección
- `src/lib/exchange-intelligence/history-filters.ts` — NUEVO filtros puros del Histórico
- `src/lib/exchange-intelligence/product-analysis.ts` — modo de precio (recargo/margen bruto)
- `src/components/views/terminal/views/exchange_intelligence/ExchangeIntelligenceView.tsx` — tabs consolidados + Dashboard N1-N5 + Alertas coherentes
- `src/components/views/terminal/views/exchange_intelligence/lazy/SimulatorTab.tsx` — NUEVO Simulador unificado (A/B/C)
- `src/components/views/terminal/views/exchange_intelligence/lazy/HistoryTab.tsx` — filtros persistentes + sin «Todo» + tokens
- `src/components/views/terminal/views/dashboard/InformalUsdRateCard.tsx` — ámbar crudo → tokens
- ELIMINADOS: `lazy/MiProductoTab.tsx`, `lazy/VariationsTab.tsx` (migrados al Simulador)
- Tests: `exchange-rates-get.test.ts` (+4), `forecast.test.ts` (+12), `history-filters.test.ts` (+18), `product-analysis.test.ts` (+12), `exchange-intelligence-view.test.tsx` (navegación consolidada)
