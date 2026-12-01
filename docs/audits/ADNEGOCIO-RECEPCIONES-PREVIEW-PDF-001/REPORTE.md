# ADNEGOCIO-RECEPCIONES-PREVIEW-PDF-001 — Previsualización y exportación PDF por recepción + bloqueo de tasa de cambio

**Fecha:** 2026-12-02 · **Rama:** `feat/recepciones-preview-pdf-20261202` · **Base:** main (post PR #1769)
**PR:** #1770 · **Commit:** 2f1c3e3ef · **Checks finales: TODOS VERDE** — Security Audit ✅ · TypeCheck+Lint+Unit Tests+Build ✅ (incl. gates SEC-TS, CP-INFRA-020, CP-BRA-001) · Unit & Integration Tests ✅ · E2E Aislado (project) ✅ · Vercel Preview ✅

## 1. Alcance entregado

1. **Acciones por documento sin abrirlo** — en Inicio → OPERACIÓN → Logística → Recepciones, cada fila ofrece
   `Ver producto | Previsualizar | Exportar PDF` (iconos 11×11 con tooltip, consistentes con el listado).
2. **Vista previa reutilizando la experiencia del Reporte Entrega** — el núcleo de presentación del panel
   «Vista previa» de Reporte Entrega se EXTRAJO al componente compartido
   `src/components/ui/PdfPreviewPanel.tsx`; `CashReportView` lo consume (refactor, cero cambio de
   comportamiento) y el nuevo `ReceptionPreviewModal` lo reutiliza. Misma barra con «Descargar PDF»,
   mismos estados de carga/error/reintento, mismo iframe del blob.
3. **Motor documental único** — preview y descarga usan el MISMO builder SC-2-04 (`src/lib/legal/sc204.ts`):
   `fetchSc204SourceData → buildSc204ModelData → renderSc204Pdf`; la descarga directa desde la fila
   (`exportSc204ForReceipt`) y la del modal salen del mismo motor. Identificable por número de recepción
   (`SC-2-04_Informe_Recepcion_<id>.pdf`).
4. **Moneda y tasa aplicada en el documento** — cada total en divisa lleva la nota «Tasa de cambio aplicada»
   con la tasa CONGELADA de las líneas (o lista «según línea» si difieren). Sin columnas nuevas en el modelo
   oficial; en modo «sin valores económicos» la nota no se imprime.
5. **Bloqueo de tasa de cambio en confirmadas** — espejo visual del guard fail-closed existente:
   - Tab «Tasa de Cambio» con icono de candado + banner «Recepción confirmada — tasa de cambio bloqueada».
   - Contenido de consulta: tabla de tasas congeladas por línea (FX) o nota «todo CUP».
   - Sin formulario de asignación global ni inputs por línea (Productos): moneda/tasa en lectura pura.
   - Borradores (pending): flujo editable intacto.
   - **La barrera real ya existía en backend** (ruta PATCH items → 409 `ERR_NOT_EDITABLE` + RPC
     `update_receipt_item_tasa` re-valida; backfill solo `pending`); verificado en vivo: 409 sobre
     confirmada y 403 fail-closed para usuario sin autorización. La protección NO depende de la UI.

## 2. No-regresión garantizada

- Preview/export son SOLO LECTURA (RLS): verificado con snapshots antes/después de la sesión UI real —
  receipts, receipt_items, stock_movements y receipt_tasa_audit sin mutación alguna.
- CashReportView: refactor presentacional, 96 tests de cash report en verde.
- Suite completa local por lotes: ~7.220 tests PASS (components 1.342; lib/unit/navigation 1.900;
  api/integration/migrations 2.879; resto 943+156; misión 15 nuevos).

## 3. Validación obligatoria (BD aislada CostproE2E, usuario encargado real)

| # | Punto | Resultado |
|---|-------|-----------|
| 1 | Preview de borrador | PASS (modal + iframe compartido) |
| 2 | Preview de confirmada | PASS (ENT-000001-2026 real) |
| 3 | Preview vs PDF exportado | PASS (contenido de página idéntico, pdftotext) |
| 4 | Datos correctos en ambos | PASS (proveedor, producto, totales por moneda, tasa 680) |
| 5 | Modificar tasa en confirmada por backend | PASS — 409 ERR_NOT_EDITABLE (tasa intacta 680) y 403 ERR_UNAUTHORIZED (sin autorización); tasa intacta |
| 6 | Borrador sigue editable | PASS — PATCH 200 + restauración del valor |
| 7 | Preview/export no generan movimientos contables ni cambios | PASS — sin delta en receipts/items/stock_movements/auditoría |
| 8 | Regresión del módulo Recepciones | PASS — 139 archivos/1.342 tests de components + recepciones dedicadas en verde |

Evidencia visual: `download/evidencia-recepciones/` (listado con 3 acciones, preview borrador/confirmada,
tab tasa editable vs bloqueada con candado, PDFs descargados + texto extraído).
Evidencia máquina: `download/recepciones-preview-pdf-evidencia.json` (RUN1: 409 sobre confirmada real;
RUN3: 403/200 + snapshots P7).

## 4. Notas de gobernanza (BD aislada)

- Insertar recepciones confirmadas dispara contabilización automática (fin_entries, libro add-only) y
  CREAR tienda genera asiento inicial → la validación NO creó tiendas ni confirmó recepciones sembradas;
  usó la confirmada preexistente «Tienda QA Correcciones» (ENT-000001-2026) tras alinear su `tenant_id`
  con el de su propia tienda (reparación de consistencia de la fixture; valores económicos intactos y
  restaurados al estado original NULL al finalizar).
- Limpieza: borrador/producto/membresía eliminados; usuarios de prueba baneados y con soft-delete.
  Residuo neto de la misión: 2 tiendas «E2E RECEP-PDF*» no borrables por sus asientos iniciales (libro
  add-only, ≤ límite 12 del guard) + usuarios baneados. El residuo acumulado del proyecto (93 usuarios
  E2E) PRE-EXISTE a esta misión (corridas CI previas; el guard AFTER ya estaba en fallo por acumulación).

## 5. Reglas de negocio afectadas

PUR-001, DOC-004, FIN-009, SEC-001 — ninguna se modifica: la misión añade REPRESENTACIÓN (PDF/preview)
y el espejo visual de la inmutabilidad ya impuesta en BD.
