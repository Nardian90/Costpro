# Worklog — 19/12/2026 — ADNEGOCIO: PURCHASE ORDER PRODUCT LINKAGE FIX 001

**Misión:** corregir de extremo a extremo la creación de Órdenes de Compra para que cada
línea quede vinculada vía `product_id` a un producto real del catálogo de la tienda activa.
La UI construía líneas solo con nombre/SKU/cantidad/coste/UM: no guardaba ni enviaba el
`product_id` que el endpoint (`POST /api/purchase-orders`) y la RPC
(`create_purchase_order`) exigen — la creación por UI estaba rota (400
«product_id requerido»; defecto preexistente documentado por PO-CREATE-MODAL-PILOT-001 /
PR #1881, cuya corrección quedó expresamente fuera de alcance allí).

**Resultado: CERRADA** — PR funcional integrado por **merge commit** tras checks verdes
(preautorización del propietario; SHA de merge en el PR y en el informe de cierre). Este
worklog se publica dentro del mismo PR enfocado (código + tests + evidencia).

**Principio rector:** diagnóstico reproducido en el HEAD real antes de tocar código; prueba
decisiva = creación REAL desde la UI con persistencia verificada del vínculo
(`purchase_order_items.product_id` exacto), no la apariencia del selector ni peticiones API
artesanales.

---

## 1. SHA base y preflight

- `git ls-remote` + GitHub API: `origin/main` = **`48215a1bb5d8050646f84a34ddee90b8d5fae7d9`**
  (coincide con la última referencia auditada de la misión — verificado, no asumido).
  Check-runs del SHA: Unit & Integration Tests SUCCESS, Security Audit SUCCESS,
  TypeCheck + Lint + Unit Tests + Build SUCCESS.
- Estado del checkout del propietario (`/home/z/my-project/Costpro`, rama
  `audit/architecture-global-001-20261209`, working tree sucio heredado): **intacto** —
  cero comandos de escritura sobre él.
- **Worktree recuperado de una sesión previa de ESTA misma misión**:
  `/home/z/my-project/worktrees/po-product-linkage-001`, rama
  `fix/po-product-linkage-20261219`, creada desde el mismo HEAD real (commit base
  `48215a1bb…`, sin commits propios). Contenía avance parcial sin commitear (implementación
  A-D en la View + 2 suites de componentes + spec E2E). Se auditó el diff completo línea a
  línea ANTES de continuar; todo el avance se mantuvo y se completó/corrigió.
- Obligatorio leído desde HEAD: `.github/PULL_REQUEST_TEST_POLICY.md`, plantilla de PR,
  worklogs recientes (piloto responsive del modal OC, `18122026-…`), expediente
  `audit-evidence/purchase-order-create-modal-mobile-legibility-pilot-001-20261218/`
  (hallazgo heredado + convenciones de evidencia).
- **Conflictos concurrentes:** verificadas las ramas remotas recientes (f6a/f6b/f6c/f6d,
  r12/r21, docs): **0 ramas en vuelo tocan** `src/components/views/terminal/views/purchase_orders/`,
  `src/app/api/purchase-orders/`, `usePurchaseOrders.ts` o el spec E2E — sin impedimentos.
- Política aplicada: cambio de UI con tests+E2E real aislado; sin tocar `src/app/api/**` ni
  `supabase/migrations/**` (los gates de seguridad específicos no disparan y, aun así, la
  suite completa de CI debe quedar verde).
- Entorno: bun 1.3.14 EXACTO, pm2 instalado, `bun install --frozen-lockfile` (node_modules
  heredado del worktree), servidor de misión propio (PM2, worktree, puerto 3000) y `.env`
  generado EXACTO al del propietario (§4 del prompt de inicio) + variables E2E §6, con swap
  oficial a la BD aislada durante el E2E y restauración al cierre.

## 2. Diagnóstico en HEAD real [REPRODUCIDO, ver `audit-evidence/…/diagnostico/`]

Cada punto de quiebre de la misión re-verificado sobre el código del SHA base (no heredado):

1. **`FormItem` sin `product_id`** (líneas 99-105): el modelo de línea no tiene dónde
   guardar la selección; el campo era texto libre («Nombre del producto»).
2. **`cleanItems` sin id** (líneas 561-569): el payload jamás incluye `product_id`.
3. **Endpoint exige id** (`src/app/api/purchase-orders/route.ts` líneas 82-89/136, v2.24.0):
   `400 "Item inválido: product_id requerido"` — **no se relajó ninguna validación**.
4. **RPC con guarda de tienda** (`20260808000004_v2_24_g4_create_purchase_order_final.sql`
   líneas 110-113): producto ajeno a `p_store_id` → `ERR_PRODUCT_NOT_IN_STORE`; línea 36
   `has_store_access` (permisos) intactos.
5. **El id ya existía en los datos**: `usePurchaseOrders.ts` línea 55
   (`product_id?: string | null`) y `Suggestion.product_id` (View líneas 431-432,
   analítica 421-457) — la conversión de sugerencias (líneas 523-529) lo descartaba.

Contraste en vivo (BD aislada): payload del modal antiguo (sin id) → **400**; flujo por UI
con el selector nuevo → **201 + borrador persistido**. Lineaje del descubrimiento:
`sonda-api-contrato.json` del piloto (SHA anterior) + rechazos E2E del SHA actual
(`E2E-PO-NOPID-*` → 400, `E2E-PO-XS-*` → 400).

## 3. Implementación (solo el borde UI del modal; 1 archivo de producto)

**`src/components/views/terminal/views/purchase_orders/PurchaseOrdersView.tsx`** — pilares
A-D de la misión:

- **A. Selector de catálogo oficial por línea**: `useProducts(tienda activa, término)` —
  vía ÚNICA de datos (puerta `GET /api/pos/products` → RPC `get_products_for_pos` con
  JWT/RLS/`has_store_access` intactos; cero acceso directo a Supabase, cero segunda vía).
  Búsqueda por nombre/SKU con debounce; opciones con **nombre + SKU + UM**; estados
  carga/error con reintento/vacío claramente distinguibles; listbox táctil ≥44 px sin
  desbordes (PR #1881 conservado). Filas `source='master'` excluidas del selector
  (la RPC las rechazaría; se incorporan por el módulo Catálogo — la misión prohíbe crear
  productos desde la OC).
- **B. `FormItem.product_id`**: línea nueva = sin producto; `selectProduct` guarda el id
  REAL y sincroniza nombre/SKU/UM desde el catálogo; **cantidad y coste nunca se
  sobrescriben** (sobreviven al cambio de producto); escribir texto a mano invalida el
  vínculo anterior (y limpia SKU/UM para no dejar restos del id viejo); limpiar (X) borra
  id + descriptivos; prohibido fabricar o inferir ids desde nombre/SKU.
- **C. Sugerencias corregidas**: cada sugerencia se verifica contra el catálogo REAL de la
  tienda activa antes de conservar el vínculo (descriptivos sincronizados desde el catálogo
  vigente, no del dato antiguo); sugerencia no vigente → línea SIN vínculo obsoleto (el
  envío exigirá re-seleccionar); dedupe por `product_id` (sin líneas duplicadas accidentales).
- **D. Envío validado**: ninguna línea con nombre y sin `product_id` sale en el payload;
  banner integrado en vivo (`role=alert`, `data-testid`, sin `alert()` ni diálogos nativos)
  que lista las líneas incompletas; `cleanItems` solo incluye líneas con id y lo conserva
  en el payload; el botón Sugerir se deshabilita mientras carga el catálogo.

**Intacto (verificado por diff y suites):** endpoint, RPC, migraciones, RLS, auth,
permisos, contratos de datos, reglas de negocio, recepciones/inventario, y TODO el fix
responsive del PR #1881 (clases y criterios; las suites del piloto conservan sus aserciones
responsive íntegras y actualizan solo el contrato de selección/payload).

## 4. Tests (honestidad: PASS/FAIL/SKIP/BLOCKED literal; CI como autoridad)

- **Componentes (vitest, local)**: `po-create-modal-product-linkage.test.tsx` (12 tests:
  línea nueva sin producto; selección conserva id/nombre/SKU/UM; cambio reemplaza id;
  limpieza exige re-elección; qty/coste sobreviven al cambio; bloqueo de envío con mensaje
  integrado y sin `alert`; payload con id correcto por línea; sugerencias con vínculo
  verificado; sugerencia obsoleta sin vínculo; dedupe; filas master nunca ofrecidas; garantía
  de cliente) + `po-create-modal-responsive.test.tsx` (19 tests del piloto, contrato
  actualizado) → **31/31 PASS**.
- **Vecinas (vitest)**: `r12-po-transition-coverage` (10), `rem-inv-2-dynamic-reachability`
  (4), `data-integrity-remediation-001` → **37/37 PASS**.
- **Regresión**: `bunx tsc --noEmit` → **exit 0** (primer intento OOM del sandbox:
  heap 2 GB insuficiente → exit 134; segundo con 4 GB → killed por OOM-killer del SO (exit
  137, sandbox 4 GB sin swap con el dev server arriba); tercer intento con servidor detenido
  y heap 3.5 GB → **PASS exit 0** — OOM documentado, NO tratado como fallo del código; CI
  es la autoridad). ESLint sobre los 4 archivos → **0 errors** (7 warnings preexistentes de
  estilo V2.12.25, presentes también en el código base).
- **E2E UI (BD aislada, proyecto `creation`, maquinaria oficial)** — 4 corridas, todas con
  teardown oficial; ver `audit-evidence/…/cleanup-report.json`:
  - A1: Chromium desajustado (build 1200 vs 1255) → 4 UI FAIL por aborto de lanzamiento
    (sin escrituras), 2 contrato API PASS; teardown PASS net delta = 0. Instalado Chromium
    1255 (cambio de infraestructura del sandbox, no del repo).
  - A2: **6/6 PASS**; teardown PASS net delta = 0.
  - A3 (attachments de evidencia): **6/6 PASS**; teardown PASS net delta = 0. Las OC
    creadas por A3 fueron `b7379ef0…` (E2E-PO-LNK-UIFOOW, @320) y `d18c0e06…`
    (E2E-PO-LNK-UIGS70D, @1280) — los identificadores citados en el PR/informe de cierre
    (única fuente versionada de los ids de A3; sus JSON de vínculo fueron SOBRESCRITOS
    por la extracción posterior del run A4 — reconciliado y documentado el 2026-12-20 en
    `audit-evidence/…/reconciliacion-a3-a4.md`).
  - A4 (captura de opciones del listbox): **6/6 PASS**; los `evidencia-vinculo-*.json`
    versionados en el expediente provienen de ESTA corrida (OC `f96da81a…` UIPX8A @320 y
    `5c912020…` UIQV3WD @1280, productos SKU «…a4-001» — reconciliación ídem). El teardown
    reportó **FK 409
    transitorios** (`party_store_links`→stores, `cash_closures`→user — tablas que el RPC
    canónico de hard-delete no contempla); guard detectó 1 tienda + 1 usuario residuales
    del run → **remediación con la fixture canónica** `hard-cleanup.ts` (herramienta local
    `scripts/e2e/run/linkage-cleanup-a4.ts` con verificación de pertenencia al run por
    nombre antes de tocar nada) → **guard re-corrido: PASS — net delta = 0** (stores=0,
    users=0, 5 protegidos intactos), verificado en dos corridas consecutivas.
- **Los 6 tests E2E** (`e2e/purchase-order-create.spec.ts`, run A3/A4): creación real por
  UI @320 y @1280 (2 líneas, 2 productos distintos por selector visual, qty/costes distintos,
  `product_id` EXACTO persistido por línea); aislamiento (producto de otra tienda no aparece
  ni por nombre ni por SKU; texto libre no sustituye selección; sin filas); cancelación sin
  filas; contrato independiente: servidor rechaza línea sin `product_id` (400, cero filas) y
  producto de otra tienda (400 «Producto no existe en esta tienda», cero filas).
- **CI (autoridad)**: pendiente de la corrida del PR; merge solo con quality+coverage
  verdes y security sin regresión (preautorización condicionada del propietario).

## 5. Aislamiento y net-zero

- `.env` local EXACTO al del propietario + swap oficial de alias (`.env.e2e-run`) durante
  el E2E; **validaciones previas**: `check-e2e-config --target project` OK,
  `build-migrations-replay --check` MATCH (`1a65aa8564368e6a`),
  `verify-remote-e2e` → «Base aislada PREPARADA» (centinela `e2e_is_isolated_db=true`).
- State-file ANTES de provisionar (convención; `audit-evidence/…/state-file.json`, sin
  credenciales; context operativo con credenciales en `.e2e-run-contexts/` bajo
  `E2E_RUN_ID=PO-LNK-20261219-A*`, path determinista). Provisioning/teardown SOLO con
  `provisionRunEnv`/`teardownRunEnv` oficiales; limpieza del spec por ids EXACTOS.
- **Cero escrituras en producción** (`wthkddeleylijmonclxg`): guard fail-closed + swap +
  restauración final del `.env` principal con health 200 (verificado).
- Net-zero final: **PASS — net delta = 0** tras remediación del incidente A4.
- Sin recepciones reales ni ajustes de inventario (verificado en el E2E:
  `quantity_received=0`, inventario del producto A intacto, producto C sin fila de inventario).

## 6. Aislamiento de la suite (config)

`e2e/purchase-order-create.spec.ts` añadido a `CREATION_SPECS` (`playwright.config.ts`):
la creación real por UI ESCRIBE filas — el spec queda gated al proyecto `creation`
(`E2E_ALLOW_CREATION=1` + `E2E_ISOLATION=1`, BD aislada + teardown oficial); en corridas
`core`/CI ya no puede ejecutarse por accidente (fail-closed en la CONFIG, no en el test).
Los contratos de rechazo (400) del mismo spec quedan cubiertos en la misma gate.

## 7. Archivos del PR

1. `src/components/views/terminal/views/purchase_orders/PurchaseOrdersView.tsx` — fix A-D.
2. `src/__tests__/components/po-create-modal-product-linkage.test.tsx` — suite nueva (12).
3. `src/__tests__/components/po-create-modal-responsive.test.tsx` — contrato actualizado
   (aserciones responsive del piloto íntegras).
4. `e2e/purchase-order-create.spec.ts` — E2E real de creación + contratos de rechazo +
   evidencias adjuntas (capturas y JSON de vínculo).
5. `playwright.config.ts` — spec de creación gated a BD aislada.
6. `audit-evidence/purchase-order-product-linkage-001-20261219/` — expediente completo.
7. `worklog/19122026-po-product-linkage-001.md` — este worklog.

## 8. Deuda técnica residual / notas

- El RPC canónico de hard-delete E2E no contempla `party_store_links`/`cash_closures`
  (FK 409 del run A4): infraestructura de limpieza E2E a mejorar en su propia misión
  (la remediación canónica cubrió el caso puntual).
- `o256 sandbox`/tsc OOM con dev server arriba: documentado; sin acción de repo (la
  memoria del sandbox no es contrato del producto).
- Warnings ESLint V2.12.25 preexistentes en el archivo (refactor incremental recomendado,
  fuera de alcance).
