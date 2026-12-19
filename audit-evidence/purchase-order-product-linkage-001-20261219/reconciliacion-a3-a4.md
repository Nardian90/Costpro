# Reconciliación de evidencias A3/A4 — PURCHASE ORDER PRODUCT LINKAGE FIX 001

**Fecha de la reconciliación:** 2026-12-20 · **Misión:** ADNEGOCIO — PURCHASE ORDER
SUGGESTION CATALOG COVERAGE & EVIDENCE RECONCILIATION 001 (§5).
**Autor de la reconciliación:** agente de la misión de cobertura de catálogo, tras auditar
los archivos versionados, la historia git, el PR #1889 (GitHub API) y las capturas (OCR).

## 1. Origen de la discrepancia detectada

El informe de cierre pegado al propietario y el cuerpo del PR #1889 citan:

- OC `b7379ef0-7eb8-4e0f-a024-b6201d37aa20` (`E2E-PO-LNK-UIFOOW`, @320, total 33.00)
- OC `d18c0e06-30a5-45c5-8c58-61340947a2ff` (`E2E-PO-LNK-UIGS70D`, @1280)
- Productos `b43133b2…` (qty 2 @10.5 kg) y `230979c9…` (qty 3 @4 saco)

En cambio, los JSON versionados del expediente registran otros identificadores:

- `e2e/evidencia-vinculo-320.json` → run **A4**, OC `f96da81a-d513-4cf5-a522-cde6b8b3a57f`
  (`E2E-PO-LNK-UIPX8A`, @320, total 33), productos `9ad16312-f501-473e-8e93-46f984786176`
  (Producto Piloto A, SKU `E2E-PA-polnk20261219a4-001`, qty 2 @10.5 kg) y
  `b1053190-2210-48d9-b719-a84449cd0794` (Producto Piloto C UIPX8A, SKU `E2E-PC-UIPX8A-001`,
  qty 3 @4 saco).
- `e2e/evidencia-vinculo-1280.json` → run **A4**, OC `5c912020-4c3a-4be3-8dfb-f61391cd3099`
  (`E2E-PO-LNK-UIQV3WD`, @1280), productos `9ad16312…` y `2a473518-81a2-4fd1-bd3b-39fd3520344f`
  (Producto Piloto C UIQV3WD, SKU `E2E-PC-UIQV3WD-001`).
- `e2e/resumen-ejecucion.json` → run **A3** (iniciado 2026-12-19T14:33:57.840Z, duración
  268 061 ms, 6/6 PASS) y lista como attachments extraídos — entre otros — los dos
  `evidencia-vinculo-*.json`.

## 2. Investigación realizada (fuentes reales, sin suposiciones)

| Fuente consultada | Qué aporta |
|---|---|
| `git log` del PR #1889 | El expediente se versionó en UN solo commit (`5fea55118`, 2026-12-19 14:44:28Z) con un único estado de cada archivo |
| `resumen-ejecucion.json` | Estampa run **A3**, inicio 14:33:57Z + duración ≈ 4.47 min → A3 terminó ≈ 14:38:26Z |
| Cuerpo del PR #1889 (GitHub API) | Cita las OC `b7379ef0…`/`d18c0e06…` y productos `b43133b2…`/`230979c9…` como evidencia de «creación real por UI» |
| Comentarios/reviews del PR #1889 | Ningún otro registro de esos identificadores (verificados 3 comentarios + 1 review) |
| `cleanup-report.json` | A3 = «con attachments de evidencia»; A4 = «con captura de elemento del listbox», 6/6 PASS, FK 409 del teardown + remediación + net-zero re-verificado dos veces |
| OCR de las capturas versionadas | `320-lineas-seleccionadas.png` muestra «Producto Piloto C UIPX8A / E2E-PC-UIPX8A-001» y `320-selector-listbox-abierto-opciones.png` muestra «SKU: E2E-PA-polnk20261219a4…» → **contenido del run A4** |
| md5 de las capturas | `320-selector-listbox-abierto.png` ≡ `320-otra-tienda-sin-resultados.png` (byte-idénticas, md5 `ef9e330722091b3378c150967b46c254`) — ver §5 |
| BD aislada | Sin trazas verificables: todos los recursos de los runs fueron eliminados (net-zero PASS de la misión original), por lo que los identificadores NO son re-verificables contra la base |

## 3. Reconstrucción del evento (trazable por tiempos)

1. **14:33:57Z** — arranca el run **A3** (con attachments de evidencia). 6/6 PASS.
   Sus attachments — incluidos los `evidencia-vinculo-*.json` de A3 — se extrajeron al
   expediente de trabajo. Las OC creadas por A3 fueron `b7379ef0…` (UIFOOW, @320) y
   `d18c0e06…` (UIGS70D, @1280), con los productos `b43133b2…` (Piloto A del run A3) y
   `230979c9…` (Piloto C del run A3).
2. **≈14:38:30–14:43Z** — arranca el run **A4** (captura de opciones del listbox). 6/6 PASS.
   El spec re-generó TODOS los attachments — incluidos los `evidencia-vinculo-*.json` —
   con los datos nuevos de A4 (OC `f96da81a…` UIPX8A @320 y `5c912020…` UIQV3WD @1280,
   productos del run A4 con SKU «…a4-001»).
3. **14:44:28Z** — commit `5fea55118` versiona el expediente con el estado QUE QUEDÓ EN
   DISCO tras la extracción de A4: los `evidencia-vinculo-*.json` y las capturas contienen
   datos de **A4**, mientras que `resumen-ejecucion.json` (generado una sola vez, para A3)
   conservó la estampa de **A3**. Resultado: expediente mixto.
4. **14:45:33Z** — se abre el PR #1889. El cuerpo del PR se redactó con los identificadores
   que el agente tenía registrados de la corrida **A3** (OC `b7379ef0…`/`d18c0e06…`,
   productos `b43133b2…`/`230979c9…`) — datos que YA NO estaban en los JSON versionados
   porque la extracción de A4 los había sobrescrito. El informe de cierre pegado al
   propietario replica esos mismos identificadores.

**Conclusión:** los identificadores del informe anterior NO son incorrectos ni inventados —
corresponden al run **A3**; los identificadores de los JSON versionados corresponden al run
**A4** (la última corrida antes de commitear). Ambos pares son reales y pertenecen a
corridas distintas del mismo spec (misma estructura: 2 líneas, 2×10.5 kg + 3×4 saco,
total 33.00, borrador, quantity_received=0). Ningún identificador se reemplaza en esta
reconciliación: se documentan ambos con su origen.

## 4. Mapa definitivo de trazabilidad (qué pertenece a qué corrida)

| Archivo versionado | Corrida de origen | Contenido verificable |
|---|---|---|
| `state-file.json` | A1 (declarado antes del primer provisioning; mantiene el run A1 por diseño — el state-file se crea una vez) | Recursos planificados, sin ids de OC |
| `resumen-ejecucion.json` | **A3** | 6/6 PASS del spec, inicio 14:33:57Z, lista de attachments extraídos en A3 |
| `e2e/evidencia-vinculo-320.json` | **A4** | OC `f96da81a…` (UIPX8A), productos `9ad16312…`+`b1053190…`, ítems persistidos exactos, inventario intacto |
| `e2e/evidencia-vinculo-1280.json` | **A4** | OC `5c912020…` (UIQV3WD), productos `9ad16312…`+`2a473518…`, ítems persistidos exactos |
| `capturas/320-lineas-seleccionadas.png` | **A4** | OCR: «Producto Piloto C UIPX8A», SKU `E2E-PC-UIPX8A-001` |
| `capturas/320-selector-listbox-abierto-opciones.png` | **A4** | OCR: «SKU: E2E-PA-polnk20261219a4…» (opciones nombre+SKU+UM) |
| `capturas/320-creacion-exitosa-lista-oc.png` | **A4** | Toast «Orden de compra creada como borrador» + listado real de OC |
| `capturas/320-selector-listbox-abierto.png` | **A4** | Banner + búsqueda por SKU del Piloto A de A4 (ver §5: duplicada byte a byte con la siguiente) |
| `capturas/320-otra-tienda-sin-resultados.png` | **A4** | ⚠️ Ver §5: es byte-idéntica a `320-selector-listbox-abierto.png` — NO muestra el estado «Sin resultados» que su nombre/README describen |
| `capturas/320-banner-linea-sin-producto.png` | **A4** | OCR: banner «FALTAN PRODUCTOS POR SELECCIONAR» + input «Producto Piloto B» (nombre del producto ajeno escrito a mano) |
| `cleanup-report.json` | A1–A4 (agregado) | Runs A1-A4, incidente FK 409 de A4 + remediación canónica + net-zero PASS final |
| Cuerpo del PR #1889 (GitHub) | **A3** (identificadores) | OC `b7379ef0…`/`d18c0e06…`, productos `b43133b2…`/`230979c9…` — única fuente versionada de los ids de A3 |
| Comentario de cierre del propietario (PR #1889) | — | SHA de merge `0289c7e4…`, CI post-merge 3/3, net-zero final |

### Identificadores NO verificables (marcados expresamente)

- **OC de A3** (`b7379ef0-7eb8-4e0f-a024-b6201d37aa20` / `d18c0e06-30a5-45c5-8c58-61340947a2ff`):
  verificables ÚNICAMENTE contra el cuerpo del PR #1889 (fuente versionada en GitHub).
  Los JSON de A3 fueron sobrescritos antes del commit y la BD aislada fue vaciada por el
  net-zero → no re-verificables contra otras fuentes.
- **Productos de A3** (`b43133b2…`, `230979c9…`): idem; sus SKUs concretos (presumiblemente
  del patrón `E2E-PA/PC-polnk20261219a3-001` por la convención de la maquinaria de runs)
  NO constan en ninguna fuente versionada → **no verificables**.
- La correspondencia OC↔viewport de A3 (`b7379ef0…` @320, `d18c0e06…` @1280) proviene del
  propio texto del PR (la numeración de po_number: `UIGS70D` termina en «D», sufijo que el
  spec añade SOLO al test de 1280 — consistente, pero fuente única).

## 5. Incidente documentado: captura duplicada byte a byte

`capturas/320-selector-listbox-abierto.png` y `capturas/320-otra-tienda-sin-resultados.png`
son **byte-idénticas** (md5 `ef9e330722091b3378c150967b46c254`, 30 882 bytes). El OCR del
contenido compartido muestra el modal de la OC con el banner «FALTAN PRODUCTOS POR
SELECCIONAR» y la búsqueda por el SKU del Producto Piloto A del run A4
(«…polnk20261219a4-001») — es decir, el momento del selector del test 1.

El README original describe `320-otra-tienda-sin-resultados.png` como «búsqueda por SKU de
un producto de OTRA tienda → “Sin resultados”». **Tal como quedó versionada, esa captura NO
muestra ese estado**: es una copia de la captura del selector. El TEST de aislamiento en sí
sí se ejecutó y pasó en los runs A3 y A4 (6/6 PASS en `resumen-ejecucion.json` y
`cleanup-report.json`, aserción `Sin resultados para «…»` visible en el spec), pero la
captura versionada para ese paso es defectuosa (artefacto de la extracción de attachments
de la corrida A4: el mismo PNG quedó escrito bajo dos nombres).

No se fabrica aquí una captura nueva (la corrida que la generó ya no existe) ni se oculta el
hecho: queda documentado como defecto de evidencia del expediente original. La prueba de
aislamiento vuelve a estar cubierta en vivo por la misión actual
(`e2e/purchase-order-suggest-resolution.spec.ts`, caso «producto de otra tienda» con la
puerta real).

## 6. Clasificación honesta de la evidencia de la misión original (§5 de la misión actual)

| Clase | Evidencia | Estado |
|---|---|---|
| Tests unitarios y de componentes (vitest, local del agente) | 31/31 (12 vínculo + 19 responsive) + 37 vecinas | PASS local, documentado en el worklog original |
| **E2E de creación ejecutado por el agente** (BD aislada, proyecto `creation`) | Runs A1 (abort Chromium, sin escrituras), A2 6/6, A3 6/6, A4 6/6 + incidente FK 409 remediado y net-zero re-verificado | Es la prueba decisiva de creación por UI; SUJETA a esta reconciliación (A3 vs A4) |
| E2E ejecutado por GitHub Actions («E2E Aislado (CostproE2E)» del PR) | Run 796: FALLIDO por 2 specs AJENOS (`flows/transaction-taxes`, «Too many requests»/429 por concurrencia con las corridas locales); re-run 798: PASS | El workflow usa `--project=core`, que EXCLUYE `purchase-order-create.spec.ts` (`CREATION_SPECS`) → **el workflow automático NO ejecutó el spec de creación**; su PASS no sustituye la prueba de creación por UI |
| CI general (quality/coverage/security) | Checks del PR #1889 y post-merge en `main` (SHA `0289c7e4…`) | Verdes (3/3 contextos requeridos, comentario del propietario) |
| Verificación post-merge | `data-hygiene-guard` tras el merge → PASS net delta = 0 | Registro en el comentario de cierre del propietario |

## 7. Correcciones aplicadas en esta reconciliación (documental — cero código)

- `README.md` del expediente (misma carpeta): tabla de contenido con la **atribución
  exacta de corrida por archivo** y la nota del incidente de la captura duplicada.
- `worklog/19122026-po-product-linkage-001.md` §4: precisión de que los
  `evidencia-vinculo-*.json` versionados provienen del run **A4** y que las OC citadas en
  el PR/informe de cierre (`b7379ef0…`/`d18c0e06…`) pertenecen al run **A3**.
- Este documento `reconciliacion-a3-a4.md` queda versionado como registro permanente.

**No se modificó** ninguna evidencia histórica binaria o JSON: los archivos originales se
conservan tal cual fueron commiteados en `5fea55118`; la reconciliación es documental.
