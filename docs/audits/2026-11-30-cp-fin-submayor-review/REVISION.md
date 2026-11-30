# CP-FIN-SUBMAYOR-REVIEW-001 — Revisión final independiente del PR #1761

**Fecha:** 2026-12-01 · **Revisor:** auditoría independiente (arquitectura financiera + seguridad + UX)
**Objeto:** PR #1761 (CP-FIN-SUBMAYOR-001), SHA inicial `ee80bcd45`, SHA final de la rama: ver commits de revisión de esta rama (fix R1/R2/breadcrumb + expediente)
**Alcance:** diff completo (29 archivos, +4323/−8), gates SQL, BD aislada en vivo, batería funcional 35/35.

## 1. Veredicto

| Dimensión | Estado antes | Estado después del fix |
| --- | --- | --- |
| SEGURIDAD (RPC, ACL, aislamiento por tienda) | CONFIRMADO | CONFIRMADO |
| INTEGRIDAD CONTABLE | **BLOQUEADO** (hallazgo R1) | CONFIRMADO |
| EXPERIENCIA DE USUARIO | PENDIENTE (dependía de R1) | CONFIRMADO (ver evidencia UI) |
| MIGRACIÓN (BD aislada) | PENDIENTE | CONFIRMADO (aplicada y verificada) |
| EXPORTACIONES (PDF/Excel) | CONFIRMADO (código) | CONFIRMADO (ver evidencia UI) |
| CI/E2E | CONFIRMADO* | CONFIRMADO |

\* El "E2E Aislado" del CI es la suite smoke (health, sentinela, auth, inventario, POS,
ciclo FIN-011): **ningún spec ejecuta la vista ni los RPC nuevos** — no constituía prueba
funcional del submayor. La prueba funcional real es la batería de esta revisión (35/35)
más la evidencia UI.

## 2. Hallazgos de la auditoría en vivo (BD aislada, solo lectura + tienda QA desechable)

### R1 — CRÍTICO (corregido): `fin_get_entry_detail` fallaba SIEMPRE
- La consulta de comprobación de partida doble referenciaba los alias `m.sense` /
  `m.amount_cup` **sin cláusula FROM** → `42P01: missing FROM-clause entry for table "m"`
  en cada invocación. La acción «Ver contabilización» (FASE 3/5) era inoperante.
- **Por qué pasó todos los gates:** tests de migración estáticos (texto), tests de
  componente con API mockeada y smoke E2E sin spec del submayor no ejecutan este SQL.
- **Fix:** `FROM public.fin_movements m WHERE m.entry_id = p_entry_id` + test de
  regresión estático que atrapa la clase (bloque exacto + guardia de alias/cláusulas).

### R2 — MENOR (corregido): saldo acumulado no encadenaba en empates
- La ventana del saldo ordenaba por `(fecha, posted_at, id)` mientras la presentación
  ordena por `(fecha, posted_at, entry_id, id)`. Con `posted_at` idéntico (backfills),
  8/173 filas de la cuenta `PAS_SERV_PEND` de Enervida cruzaban de orden y el saldo
  mostrado no encadenaba fila a fila (los valores eran aritméticamente fieles al orden
  de ventana, pero la secuencia visible no).
- **Fix:** la ventana usa el MISMO orden canónico de presentación. Verificado en vivo:
  saldo progresivo 100 → 150 → 4350 → 4450 → 4457 → 4450 (tienda QA) y 173/173 filas
  idénticas al ground truth SQL en Enervida.

### R3 — INFORMATIVO (preexistente, NO introducido por este PR): deriva LIVE-vs-replay
- `reset-remote-e2e-db.mjs --apply-replay` falla fail-closed en
  `20261116120000_cp_fin_t12_privilege_hardening.sql` (precondición exige
  `fin_post_document_annulment(text,uuid)`; la aislada tiene la firma
  `(text,uuid,uuid)` de 20261120120000, aplicada fuera del libro del replay).
- 65 migraciones >20261115 no figuran en `e2e_infra.e2e_migrations_replay_state`
  (aplicadas por misiones fuera del apilador). 4 archivos con hash distinto al registrado.
- La migración del submayor (20261130120000) se aplicó quirúrgicamente por SQL API;
  el DO-guard interno verificó las dependencias del motor. **Deuda documentada:** la
  cadena de replay requiere una reconstrucción canónica (`--bootstrap` + `--apply-replay`)
  o el re-registro de hashes; queda fuera del alcance de esta revisión.

### R4 — INFORMATIVO (entorno): `ensure_fin_initialization` + trigger no aplicados en la aislada
- Migración 20261129140000 aplicada a producción pero no al proyecto aislado; la
  apertura automática de tiendas nuevas no existe allí (la batería creó GEN-0 manual
  equivalente). Sin impacto en este PR.

### R5 — OBSERVACIÓN MENOR (sin bloqueo, se registra): alcance del contador de equilibrio
- Con filtro de cuenta única, el indicador «Equilibrio» cuenta los asientos del período
  del encabezado (188) mientras «Asientos» cuenta solo los asientos con líneas en la
  cuenta filtrada (173). Es defendible (el equilibrio es un hecho de cada asiento del
  período) y coherente entre UI y exportaciones, pero puede llamar la atención al leer
  el panel. Se deja documentado para una futura misión de pulido; no afecta cifras ni
  comprobaciones.

## 3. Seguridad — verificación en vivo (BD aislada)

- ACL de las 3 RPC: `EXECUTE` revocado a `anon/authenticated/PUBLIC`, concedido SOLO a
  `service_role`, owner `postgres`, STABLE, `search_path` fijado (verificado en catálogos).
- Token `authenticated` invocando el RPC directo → **HTTP 403** (denegado).
- Clerk con membresía operativa → `ERR_UNAUTHORIZED` (el gate F2 exige gestión).
- Encargado de Enervida consultando otra tienda → `ERR_UNAUTHORIZED`: **no existe vía
  para consultar movimientos de otra tienda alterando parámetros de la petición**.
- SQL gate: la excepción de `ensure_fin_initialization` es una declaración metadata de un
  hallazgo PREEXISTENTE (función de 20261129140000, ya en main y en producción); su ACL
  es exclusiva `service_role` (verificado); el Check 2 (grants anon/PUBLIC) no tiene
  allowlist y el canario del evaluador es fail-closed: la excepción no reduce cobertura.
  Precedente `fin_record_skip` técnicamente equivalente (helper interno por diseño).

## 4. Integridad contable — batería 35/35 (BD aislada)

Totales Debe/Haber y asientos contra SQL directo (445080 / 445080 / 188) · Debe y Haber
columnas independientes por fila · contrapartidas = categorías del mismo asiento ·
saldo acumulado naturaleza-aware idéntico al ground truth progresivo · saldos
inicial/final con naturaleza de la cuenta · FIN-009 grupos de moneda homogéneos
(CUP 180 mov / USD 196 mov, sin mezclas) · paginación determinista (offset estable,
sin duplicados, filas=total estilo exportador) · detalle con TODAS las partidas y
comprobación Debe/Haber · anulación/reversión con `reversado_por` / `reversa_de` ·
asiento desequilibrado detectado y NUNCA presentado como correcto (dif=10 →
`equilibrado=false`) · documento sin contabilización = `[]` (nada inventado) ·
net-zero verificado tras la batería y centinela de aislamiento intacto.

## 5. Evidencia UI (BD aislada, datos reales)

Carpeta `evidencia/` de este expediente (capturas Playwright con login real contra el
proyecto aislado; PDF y Excel descargados desde la propia vista):

| Archivo | Punto demostrado |
| --- | --- |
| `01-acceso-estados-financieros.png` | Acceso desde Estados Financieros («Consultar submayor») |
| `02-submayor-vista-completa.png` | Vista completa: filtros, indicadores (376 partidas / 188 asientos / Debe=Haber=445.080 / diferencia 0 / 188 equilibrados), desglose CUP/USD |
| `03-filtros-combinados.png` | Filtros combinados (tipo + evento + moneda) |
| `04-debe-haber-columnas.png` | Tabla por partidas agrupada por asiento con DEBE y HABER independientes y saldo acumulado (negativo en rojo) |
| `05-agrupacion-asientos.png` | Agrupación de partidas por asiento (cabecera + «↳ Reconocimiento») |
| `06-saldo-acumulado.png` / `06-saldo-acumulado-tabla.png` | Submayor de una cuenta: naturaleza pasivo, saldo inicial $0,00 / final $108.020,00 CUP |
| `07-detalle-contabilizacion.png` | Detalle del asiento (todas las partidas, comprobación EQUILIBRADO, regla v2 del motor, generación GEN-0) |
| `08-documento-original.png` (+ toast) | Documento original REAL abierto (SMK-001, Activo, $100 CUP, PAGOS 2) |
| `09-exportacion-pdf.png` / `submayor_contable_revision.pdf` | PDF: 11 páginas A4 horizontal, encabezados repetidos, totales y comprobación |
| `10-exportacion-excel.png` / `submayor_contable_revision.xlsx` | Excel: hojas «Submayor» (188 partidas al Debe del filtro) + «Resumen» |
| `11-regreso-filtros-conservados.png` | Regreso al submayor con la selección conservada |

Comportamiento adicional verificado: asiento de documento fuente ELIMINADO (FIX17-P1,
huérfano de backfill) → la navegación abre la vista del módulo e informa; el asiento y
su historia se conservan (diseño de inmutabilidad del mayor).

## 6. Pruebas locales tras los fixes

- vitest submayor (migración + vista + diálogo): **35/35**
- navegación (incluye nuevo test de breadcrumb del submayor) + regresión financiera:
  **293 tests PASS** en la barrida final (75 archivos / 882 tests en la barrida amplia)
- `eslint` de los archivos tocados: sin hallazgos · `tsc --noEmit` completo: delegado al CI
  de este SHA (el entorno de revisión tiene 3 GB RAM; el CI es la autoridad).
- Commits de esta revisión en la rama del PR: fix SQL (R1), fix de ventana del saldo (R2),
  fix de breadcrumb/head de la vista contextual (evidencia 02), test de regresión del
  breadcrumb y este expediente con evidencias.
