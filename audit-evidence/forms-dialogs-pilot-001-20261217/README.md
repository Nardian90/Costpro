# Expediente — ADNEGOCIO-RESPONSIVE-UX-TRANSVERSAL: FORMS & DIALOGS PILOT 001

**Misión:** identificar y corregir un cuello de botella real de experiencia móvil en formularios/diálogos de un dominio no cubierto por los pilotos previos (Fichas de Costo abandonada en este ciclo). Ciclo completo: diagnóstico → selección fundamentada → implementación → pruebas → evidencia → PR → CI → merge commit → verificación post-merge.

**Objetivo seleccionado:** `InventoryAdjustmentModal.tsx` (módulo **Inventario** — ajuste de stock, variante móvil con Drawer vaul).

**Defecto D1 (medido, reproducible):** en móvil el contenido del drawer quedaba recortado **sin camino de scroll de usuario** — `overflow-hidden h-full` + altura del contenido no restringida ⇒ 650–875 px ocultos (motivo del ajuste, textarea, fecha de operación, vista previa del resultado) según viewport; la rueda no movía nada (`scrollTop` 0 tras rueda real). En 320 px incluso el primer campo del formulario quedaba fuera del área visible. Escritorio (overlay) intacto.

**Fix:** el wrapper del drawer pasa de `overflow-hidden h-full` a `overflow-y-auto no-scrollbar h-full` (área de scroll real, independiente de cadenas porcentuales que no resuelven contra flex-items encogidos) y el bloque de contenido recibe `flex-1 min-h-0` en la rama móvil (doble mecanismo defensivo). Rama escritorio sin cambios.

| Viewport | Antes | Después |
|---|---|---|
| 320 | CLIP 875 px · rueda no mueve · 0/6 campos | scroller activo (875 px) · rueda al máximo · **6/6** |
| 360 | CLIP 782 px · 1/6 (unid. solo visible) | scroller 782 px · rueda máx · **6/6** |
| 390 | CLIP 716 px · 1/6 | scroller 716 px · rueda máx · **6/6** |
| 430 | CLIP 650 px · 2/6 | scroller 650 px · rueda máx · **6/6** |
| 768 | trigger no alcanzable sin scroll horizontal de la tabla (hallazgo #2 preexistente del diagnóstico 001 — fuera de alcance) | idem |
| 1024 / 1366 / 1920 | overlay-desktop 6/6 (intacto) | overlay-desktop 6/6 (idéntico) |
| 740×360 | CLIP 702–724 px · 0/6 | scroller 702 px · rueda máx · **6/6** |

## Contenido

| Archivo | Qué es |
|---|---|
| `state-file.json` | Recursos planificados del run (creado ANTES de provisionar) |
| `mediciones-antes.jsonl` / `mediciones-despues.jsonl` | Barrido focalizado 9 viewports × (medición + rueda + alcance por pasos de scroll) — misma herramienta, contextos táctiles reales (`hasTouch`/`isMobile`) |
| `resumen-por-viewport.json` | Consolidado antes/después por viewport |
| `capturas/` | `inv-adjust-antes-*`, `inv-adjust-despues-*` (estado inicial), `inv-adjust-despues-abajo-*` (estado con scroll al fondo: motivo, fecha y vista previa visibles), paisaje 740×360 incluido |
| `diagnostico/` | Barrido transversal de módulos no cubiertos (7 vistas × 9 viewports + 24 diálogos medidos) y probes del D1 |

## Herramienta de barrido (NO versionada — convención del programa)

`scripts/e2e/run/sweep-inv-adjust.mjs` + probes (`probe-inv-adjust`, `probe-catalog-create`, `probe-rects`, `probe-debug-scroll`) — Playwright contra el servidor de misión, login real por UI, banner de cookies descartado (convención `session.fixture`), contextos táctiles reales. Métricas: rect del drawer, contenedor de recorte (`scMax`), respuesta a rueda real, alcance de cada campo en 5 posiciones de scroll con detección de oclusión por el footer fijo.

## Sanitización

Escaneo automático sobre JSONL/probes: patrones de PAT de GitHub, claves de servicio de Supabase, JWT completos, contraseñas de BD, correos y UUIDs → **0 coincidencias**. Capturas ≥768 px recortadas en el bloque de usuario del sidebar (convención del programa). El state-file versionado contiene solo tipos/cantidades/estados; el contexto operativo con credenciales del run vive en `.e2e-run-contexts/` (local, no versionado).

## Hallazgos documentados fuera del alcance de este piloto (medidos, para próximos ciclos)

1. **`CreateProductModal` (Catálogo — alta de producto):** la fila Precio (input `flex-1` + select de moneda `w-20`) no puede encoger (`min-width` intrínseco del input) ⇒ overflow horizontal interno de 16–205 px con recorte por `overflow-x-hidden` sin scroll: el selector de moneda queda **completamente fuera del área visible** en 320–390 px (input right=455, select left=428 en 390) y con 93 px de recorte también en 768–1920. Fix candidato: `min-w-0` en el input (mismo patrón en `EditProductModal`, filas de precio minorista/empresa con `w-24`).
2. **Modal Nueva OC (`purchase-orders`):** 6/10 inputs con `font-size < 16 px` (riesgo de auto-zoom iOS); overflow interno 56 px @320 / 16 px @360 en la fila de items.
3. **Diálogos de catálogo:** 5/14 (crear) y 12/19 (editar) botones con objetivos táctiles < 40 px.
4. **768 px:** el kebab de acciones de la tabla de inventario no es alcanzable sin scroll horizontal (`min-w-[920px]`) — hallazgo #2 del diagnóstico 001, preexistente y documentado, fuera del alcance de este piloto de un componente.
