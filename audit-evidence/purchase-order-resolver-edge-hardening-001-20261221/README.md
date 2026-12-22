# Expediente — ADNEGOCIO: PURCHASE ORDER SUGGESTION RESOLVER EDGE CASE HARDENING 001

**Fecha:** 2026-12-21 · **PR:** (ver worklog `worklog/21122026-po-resolver-edge-hardening-001.md`)
**Base main:** `783c0aaf090d82e257f145f28e0a4620f9476932` (HEAD real verificado)
**Rama:** `fix/po-resolver-edge-20261221` (worktree independiente; checkout del propietario intacto)

## Misión

Corregir el defecto P2 pendiente en PR #1892
(`https://github.com/Nardian90/Costpro/pull/1892#discussion_r4989188586`): un SKU
válido de más de `POS_SEARCH_MAX` (100) —permitido por el esquema de producto— era
rechazado por la puerta; el `try` cubría ambas búsquedas dirigidas, se saltaba la
búsqueda por nombre, `incomplete` bloqueaba la paginación de respaldo y un producto
válido de la tienda activa perdía su vínculo. Además, al agotar `MAX_FALLBACK_PAGES`
con referencias pendientes el bucle terminaba sin `incomplete=true` (búsqueda
truncada presentada como inexistencia).

## Contenido

| Archivo | Qué es |
|---|---|
| `state-file.json` | Declaración de recursos planificados, escrita ANTES del provisioning (§7 de la misión) |
| `diagnostico/defecto-p2-reproduccion.md` | Comentario P2 original, cadena exacta del defecto en el HEAD real, repro determinista pre-fix (8 FAIL), corrección aplicada |
| `diagnostico/prefail-fail-list.txt` | Lista literal de los 8 FAIL pre-fix (código `783c0aaf0`) |
| `diagnostico/prefail-resolver-edge.txt` | Salida vitest literal de la corrida pre-fix |
| `diagnostico/prefail-vitest-report.json` | Reporte JSON vitest de la corrida pre-fix |
| `e2e/evidencia-resolucion-fuera-de-pagina.json` | E2E A1 test 1 (#1892): puerta real + resolutor real |
| `e2e/evidencia-vinculo-sugerencia-fuera-de-pagina.json` | E2E A1 test 2 (#1892): flujo UI real → OC persistida |
| `e2e/evidencia-sku-largo-fuera-de-pagina.json` | E2E A1 test 3 (NUEVO): SKU de 133 caracteres fuera de la primera página → vínculo exacto conservado + OC borrador persistida + cero recepción/inventario |
| `e2e-run-report-edge-hardening.json` | (referencia del run A1; el archivo completo del reporter fue sobreescrito por el lanzamiento S1 — las 3 evidencias por attachment fueron extraídas y validadas antes) |
| `cleanup-report.json` | Corridas (A1/A2/S1), limpieza por ids exactos, net-zero, cero escrituras en producción |

## Resultados clave (detalle completo en el worklog)

- Repro pre-fix: **8 FAIL / 11 PASS** (suite determinista nueva, puerta fiel con
  rechazo >100). Post-fix: **19/19 PASS**.
- Suite previa del resolutor (#1892): **12/12 PASS** (test 10 actualizado a la
  semántica corregida por la misión — codificaba el defecto del límite).
- Componentes: **14/14 PASS** (incl. caso 13 nuevo: SKU de 140 chars por UI real con
  puerta fiel). 22 archivos de tests afectados: **243/243 PASS**.
- `tsc --noEmit` exit 0 · ESLint 0 errores (6 warnings V2.12.25 idénticos al baseline).
- E2E A1 (BD aislada, proyecto `creation`): **3/3 PASS** — el nuevo test demuestra el
  SKU de 133 caracteres fuera de la primera página resuelto por la puerta real con
  identidad exacta, OC creada por UI (borrador, 30 × 10 = 300, `product_id` exacto,
  `quantity_received=0`, cero impacto de inventario).
- E2E A2 (regresión del módulo OC, proyecto `core`): **4/4 PASS**.
- Net-zero: **PASS — net delta = 0** (guard oficial; 5 tiendas protegidas intactas).
  Cero escrituras en producción.
