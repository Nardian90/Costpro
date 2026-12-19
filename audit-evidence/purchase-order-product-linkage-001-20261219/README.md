# Expediente — PURCHASE ORDER PRODUCT LINKAGE FIX 001 (2026-12-19)

**Misión:** corregir de extremo a extremo la creación de Órdenes de Compra para que cada
línea quede vinculada vía `product_id` a un producto REAL del catálogo de la tienda activa.
El modal construía líneas solo con nombre/SKU/cantidad/coste/UM: el id nunca se guardaba ni
se enviaba, y el servidor (`POST /api/purchase-orders` v2.24.0 + RPC `create_purchase_order`)
lo exige — resultado: la creación por UI estaba ROTA (400 «product_id requerido», defecto
preexistente documentado por el piloto PO-CREATE-MODAL-PILOT-001 / PR #1881).

**Regla rectora:** diagnóstico reproducido en el HEAD real (`48215a1bb…`) antes de tocar
código; la prueba decisiva es la creación REAL desde la UI con persistencia verificada del
vínculo — no la apariencia del selector ni tests de unidad aislados.

## Contenido

| Ruta | Contenido |
|---|---|
| `state-file.json` | Declaración de recursos planificados, creada **ANTES** de provisionar (convención) |
| `diagnostico/diagnostico-codigo-head-48215a1bb.md` | Los 4 puntos de quiebre reproducidos sobre el código REAL del SHA base (FormItem sin id, cleanItems sin id, endpoint que lo exige, RPC con guarda de tienda) + evidencia viva de rechazo 400 |
| `capturas/320-selector-listbox-abierto.png` | Modal con el buscador del selector con término de búsqueda y banner integrado en vivo |
| `capturas/320-selector-listbox-abierto-opciones.png` | OPCIONES del listbox: nombre + SKU + UM (catálogo oficial de la tienda del run) |
| `capturas/320-lineas-seleccionadas.png` | Líneas con productos seleccionados (nombre oficial sincronizado, SKU, cantidad, coste, Total $33.00) |
| `capturas/320-creacion-exitosa-lista-oc.png` | Toast «Orden de compra creada como borrador…» tras el POST real por UI |
| `capturas/320-otra-tienda-sin-resultados.png` | Aislamiento: búsqueda por SKU de un producto de OTRA tienda → «Sin resultados» (no se ofrece, no se filtra en cliente: la puerta solo devuelve la tienda activa) |
| `capturas/320-banner-linea-sin-producto.png` | Mensaje integrado (sin alert): nombre libre escrito NO sustituye la selección; el envío queda bloqueado |
| `e2e/evidencia-vinculo-320.json` | Mapeo EXACTO OC↔líneas↔product_id @320×640 (id de OC, id de cada producto elegido por el selector, qty/coste/UM, recibido 0, inventario intacto) |
| `e2e/evidencia-vinculo-1280.json` | Ídem en escritorio (1280×800) |
| `e2e/resumen-ejecucion.json` | 6/6 tests PASS del spec (run PO-LNK-20261219-A3) + lista de attachments |
| `cleanup-report.json` | Runs A1-A4, teardowns oficiales, incidente FK del run A4 con su remediación canónica y net-zero final PASS |

## Causa raíz (medida en HEAD real — ver `diagnostico/`)

1. `FormItem` sin campo `product_id` (no hay dónde guardar la selección).
2. `handleSubmit`/`cleanItems` construye el payload sin id.
3. `POST /api/purchase-orders` exige `product_id` por ítem (400) — contrato vigente, NO relajado.
4. La RPC `create_purchase_order` valida `product.store_id = p_store_id` (`ERR_PRODUCT_NOT_IN_STORE`).
5. Los datos YA traían el id (`Suggestion.product_id`, tipo del hook con `product_id`) y la
   conversión a `FormItem` lo descartaba.

## Fix (solo UI — 1 archivo de producto + tests + config de aislamiento E2E)

**`src/components/views/terminal/views/purchase_orders/PurchaseOrdersView.tsx`:**
1. **Selector de catálogo oficial** por línea: `useProducts(tienda activa, término)` → puerta
   `GET /api/pos/products` (RPC `get_products_for_pos` con JWT/RLS intactos). Búsqueda por
   nombre/SKU; opciones con nombre + SKU + UM; estados de carga/error/reintento/vacío; filas
   del Catálogo Maestro (`source='master'`) excluidas (serían rechazadas por la RPC — se
   incorporan por el módulo Catálogo; la misión prohíbe crear productos desde la OC).
2. **`FormItem.product_id`**: nueva línea = sin producto; seleccionar guarda el id REAL y
   sincroniza nombre/SKU/UM desde el catálogo; cambiar de producto reemplaza el id (nunca id
   viejo con nombre nuevo); escribir texto a mano o limpiar (X) invalida el vínculo y borra
   descriptivos; cantidad y coste NUNCA se sobrescriben al cambiar de producto.
3. **Sugerencias verificadas**: cada sugerencia se contrasta contra el catálogo real de la
   tienda antes de conservar su vínculo (descriptivos sincronizados desde el catálogo
   vigente); sugerencia no vigente → línea sin vínculo obsoleto (exige re-selección); dedupe
   por `product_id`.
4. **Envío bloqueado sin vínculo**: ninguna línea con nombre y sin `product_id` sale en el
   payload; mensaje integrado en vivo (`role=alert`, sin `alert()` ni diálogos nativos);
   `cleanItems` solo incluye líneas con id y conserva el id en el payload.

**Intacto (verificado por diff):** endpoint, RPC, RLS, autenticación, permisos, contratos de
datos, reglas de negocio, recepciones/inventario, PR #1881 responsive (clases y criterios del
piloto conservados; las suites del piloto se actualizan al nuevo contrato manteniendo sus
aserciones responsive íntegras).

**Aislamiento E2E (config):** `e2e/purchase-order-create.spec.ts` pasa a `CREATION_SPECS` en
`playwright.config.ts` — la creación real por UI ESCRIBE filas y queda gated a la BD aislada
(`E2E_ALLOW_CREATION=1` + `E2E_ISOLATION=1`, proyecto `creation`); en corridas `core`/CI ya
no puede ejecutarse por accidente (fail-closed en la CONFIG).

## Resultado (E2E real sobre BD aislada — run PO-LNK-20261219-A3/A4)

- **6/6 PASS** (`e2e/resumen-ejecucion.json`): creación real por UI @320 y @1280 con
  product_id exacto por línea; aislamiento (producto de otra tienda no aparece + línea sin
  producto bloquea el envío); cancelación sin filas; contratos independientes: el servidor
  RECHAZA línea sin `product_id` (400) y producto de otra tienda (400).
- OC creadas por UI (borrador, total $33.00, `quantity_received=0`, inventario intacto):
  ítems persistidos con el product_id EXACTO del producto elegido en el selector
  (`e2e/evidencia-vinculo-320.json`, `e2e/evidencia-vinculo-1280.json`).
- **Net-zero PASS** (`cleanup-report.json`): limpieza por ids exactos + teardown oficial del
  run; guard de higiene final **net delta = 0** (stores=0, users=0, 5 protegidos intactos).

## Aislamiento

Cero escrituras en producción. Servidor de misión propio (worktree propio, PM2) con `.env`
exclusivamente contra el proyecto aislado `CostproE2E`; validaciones previas OK
(`check-e2e-config`, `build-migrations-replay --check` MATCH, `verify-remote-e2e` → «Base
aislada PREPARADA», centinela `true`); runs provisionados con la maquinaria oficial
(`provisionRunEnv`, state-file ANTES de provisionar, convención de la misión); teardown
oficial por id exacto; guard de higiene final PASS.
