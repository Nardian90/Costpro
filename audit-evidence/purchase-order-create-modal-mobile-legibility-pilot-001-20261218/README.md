# Expediente — PURCHASE-ORDER-CREATE-MODAL-MOBILE-LEGIBILITY-PILOT-001 (2026-12-18)

**Misión:** corregir los problemas demostrados de legibilidad y adaptación móvil del modal **«Nueva Orden de Compra»** (`PurchaseOrdersView.tsx`), medidos por el diagnóstico FORMS & DIALOGS PILOT 001: desbordamiento horizontal interno (56 px @320 / 16 px @360), 6/10 campos editables con fuente <16 px y botón «Agregar Item» de ~34 px.

**Regla rectora:** medir antes de modificar — defecto reproducido en DOM real (Playwright, contextos táctiles) antes de tocar código; misma herramienta en BEFORE y AFTER.

## Contenido

| Ruta | Contenido |
|---|---|
| `state-file.json` | Declaración de recursos planificados, creada **ANTES** de provisionar (convención) |
| `diagnostico/mediciones-antes.jsonl` | Barrido BEFORE: 9 viewports × (geometría, fuentes de los 10 campos, desbordamiento con bounding boxes y cadena de contenedores, alcanzabilidad por scroll real, táctiles, 1 vs 3 artículos, estado de carga, cancelación) |
| `diagnostico/mediciones-despues.jsonl` | Barrido AFTER idéntico (misma herramienta) |
| `resumen-por-viewport.json` | Comparativo BEFORE/AFTER por viewport + criterios de aceptación |
| `capturas/antes/`, `capturas/despues/` | Capturas del diálogo en los 9 viewports + capturas dedicadas de la fila Presupuesto/Sugerir a 320/360/740×360 (la fase ANTES tomada con `git stash` temporal del fix — misma herramienta, mismo worktree) |
| `sonda-api-contrato.json` | Evidencia del contrato real de `POST /api/purchase-orders` (defecto preexistente documentado) |
| `cleanup-report.json` | Runs provisionados, teardown oficial y guard de higiene final (net-zero) |

## Causa raíz (medida, `mediciones-antes.jsonl` @320)

El grupo de acción de la tarjeta «Sugerir OC Inteligente» (`flex items-center gap-2 shrink-0`, ~300 px: píldora de presupuesto con input `w-32` + botón Sugerir) no cabe en la línea de ~206 px disponible a 320 px. `shrink-0` impide encoger y el `flex-wrap` del contenedor no puede romper un grupo atómico. El desborde (56 px @320 / 16 px @360; 0 px desde 390) sube al contenedor de contenido del `BaseModal` (`overflow-x-hidden`), que **recorta sin scroll**: el botón Sugerir queda parcialmente fuera y la píldora de presupuesto cortada. Solo estos dos elementos sobresalen (verificado: `overflowers`).

## Fix (solo clases, 1 archivo)

1. Grupo de acción: `flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:shrink-0` (apila en móvil; fila compacta idéntica desde ≥640).
2. Píldora: `w-full sm:w-auto`; input de presupuesto: `w-full min-w-0 text-base lg:text-sm sm:w-32`.
3. 5 campos de artículo: `text-base lg:text-sm` (≥16 CSS px <1024; escritorio ≥1024 intacto).
4. «Agregar Item»: `min-h-[40px]` local (34→40 px) sin tocar `SecondaryButton`.

## Resultado (AFTER)

- Desborde horizontal interno: **0 px en los 9 viewports** (con 1 y con 3 artículos).
- Campos <16 px: **0/10** en 320/360/390/430/768/740×360; **6/10 preservados** en 1024/1366/1920 (diseño de escritorio sin cambios).
- «Agregar Item»: 40 px; footer y Close sin cambios; campos 10/10 alcanzables por scroll real; footer sticky visible.
- Criterios de aceptación: todos `true` (`resumen-por-viewport.json → aceptacion`).

## Hallazgo preexistente documentado (fuera de alcance)

La **creación de borrador por UI está rota en `origin/main` ANTES de este piloto**: `POST /api/purchase-orders` exige `product_id` por ítem (endurecimiento v2.24.0 `fffdfd952`) y el payload del modal (`cleanItems`) nunca lo envía (sin selector de producto) → 400 «Item inválido: product_id requerido». Reproducido por sonda directa (`sonda-api-contrato.json`): payload del modal → 400; mismo payload con `product_id` → 201 + borrador persistido. Su corrección exige tocar payload/validaciones/contrato de datos — **excluido por la misión**; registrado para su propia misión futura. El spec E2E (`e2e/purchase-order-create.spec.ts`) afirma el contrato real vigente con anotación `preexisting-defect`.

## Aislamiento

Cero escrituras en producción. Servidor de misión propio (worktree propio) con `.env` exclusivamente contra el proyecto aislado `CostproE2E`; runs provisionados con la maquinaria oficial (`provisionRunEnv`) tras crear el state-file; teardown oficial por id exacto; guard de higiene final **PASS — net delta = 0**.
