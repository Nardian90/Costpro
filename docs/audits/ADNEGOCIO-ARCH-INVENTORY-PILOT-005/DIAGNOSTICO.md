# ADNEGOCIO-ARCH-INVENTORY-PILOT-005 — DIAGNÓSTICO

**Business-Day Authority + POS Products Read Gateway**

**Fecha:** 2026-12-05 · **Base:** `main` @ `ee004a17d0c0530fe047692581b8a440d8233aa2`
(merge PR #1790, verificado contra GitHub API; incluye #1789 Cajero Express ya
fusionado — no se toca) · **Ramas:** PR A `feat/autoridad-temporal-negocio-20261205`
· PR B `feat/pos-products-gateway-20261205`

---

## 1. Contexto heredado (verificado, no asumido)

PILOT-004 cerró demostrando la divergencia tzdata Chromium↔Postgres (DIAGNOSTICO §9)
y dejando dos deudas: (1) día de negocio servido por autoridad única; (2)
`useProducts`/`get_products_for_pos` (Catálogo/POS). El encargo de PILOT-005 ordena
resolver ambas y refuta expresamente la interpretación «Chromium con regla nueva
incorrecta», incorporando el hallazgo externo IANA 2026f.

## 2. FASE A1 — Matriz tzdata real por runtime (evidencia medida 2026-12-05)

**Regla oficial vigente** (fuentes consultadas): IANA tzdata **2026f**
(publicada **2026-10-27**): «Cuba will not fall back 2026-11-01; stays on -04 through
2027-11-07». El retroceso previsto ocurre **2027-11-07T05:00Z**. timeanddate.com y el
hook MC1531085 confirman la misma regla.

### 2.1 Sondas ejecutadas (scripts re-verificables, sin credenciales)

- `scripts/phase-a1-probe-js.ts` → ejecutado con Node v24.23.0 y bun 1.3.14.
- `scripts/phase-a1-probe-chromium.ts` → Chromium headless-shell 159.0.8154.6
  (el mismo motor que el job E2E aislado del CI).
- `scripts/phase-a1-probe-db.mjs` → Management API `/database/query` (read-only)
  contra CostproE2E `lguovmvrozxgssupkwpf` (PostgreSQL 17.11) y CostproBD
  `wthkddeleylijmonclxg` (PostgreSQL **17.6**, SOLO LECTURA).

### 2.2 Vectores medidos (fila = instante UTC; se muestra el día Habana y el offset)

| Instante UTC | Esperado 2026f | Chromium 159 | Node 24.23 | Bun 1.3.14 | PG 17.11 (E2E) | PG 17.6 (prod) |
|---|---|---|---|---|---|---|
| 2026-11-01T04:59:59Z | 01/11 00:59:59 −4 | 01/11 −4 ✔ | 01/11 −4 ✔ | ✔ | 01/11 −4 ✔ | ✔ |
| **2026-11-01T05:00:00Z** | **01/11 01:00:00 −4** | **01/11 −4 ✔** | **01/11 00:00 −5 ✘** | ✘ | ✘ | ✘ |
| 2026-12-04T03:59:59Z | 03/12 23:59:59 −4 | 03/12 −4 ✔ | 03/12 22:59 −5 ✘ | ✘ | ✘ | ✘ |
| **2026-12-04T04:00:00Z** | **04/12 00:00:00 −4** | **04/12 −4 ✔** | **03/12 23:00 −5 ✘** | ✘ | ✘ (23:00) | ✘ |
| 2026-12-04T04:36:52Z (fallo CI PILOT-004) | 04/12 −4 | 04/12 ✔ | 03/12 −5 ✘ | ✘ | ✘ | ✘ |
| 2026-12-04T05:00:00Z | 04/12 01:00 −4 | 04/12 −4 ✔ | 04/12 00:00 −5 ✘ | ✘ | ✘ (00:00) | ✘ |
| 2026-12-15T12:00:00Z | 15/12 −4 | −4 ✔ | −5 ✘ | ✘ | ✘ | ✘ |
| 2027-11-07T05:00:00Z | 07/11 01:00→00:00 −5 | −5 ✔ | −5 ✔ | ✔ | ✔ | ✔ |
| 2028-01-15T12:00:00Z | 15/01 −5 | −5 ✔ | −5 ✔ | ✔ | ✔ | ✔ |

### 2.3 Veredicto de la matriz

- **CORRECTA (2026f)**: solo Chromium 159.
- **ATRASADAS** (retroceden el 01/11/2026, día que en el mundo real no ocurrió):
  Node 24.23, bun 1.3.14, PostgreSQL 17.11 (CostproE2E) y PostgreSQL 17.6
  (CostproBD **producción** — la divergencia afecta a usuarios reales, no solo CI).
- La ventana de día distinto es **04:00–05:00 UTC diarios** (00:00–01:00 Habana)
  durante TODO el período 2026-11-01 → 2027-11-07.
- La interpretación anterior «Chromium tenía una regla nueva incorrecta» queda
  **REFUTADA**: Chromium lleva la normativa vigente; los atrasados son Node/Bun/PG.
- **Actualización de tzdata en Supabase**: sin mecanismo soportado para el
  propietario del proyecto (el motor y sus archivos de zona son gestionados por la
  plataforma). Actualizar 17.6→17.11 no corrige (17.11 medido atrasado).

## 3. FASE A2 — Tabla de transiciones extraída (fuente de la autoridad versionada)

`scripts/phase-a2-verify-transitions.ts` verifica contra Chromium (tzdata correcta)
los 34 instantes candidatos 2024→2040: **todas las transiciones ocurren a 05:00Z** y
la secuencia es (UTC−5 = estándar; UTC−4 = DST):

```
2024-03-10 → -240 | 2024-11-03 → -300 | 2025-03-09 → -240 | 2025-11-02 → -300
2026-03-08 → -240 | *** SIN cambio 2026-11-01 *** | *** SIN cambio 2027-03-14 ***
2027-11-07 → -300 | 2028-03-12 → -240 | 2028-11-05 → -300 | ... (regla estándar:
2.º domingo de marzo → -240; 1.er domingo de noviembre → -300) ... hasta 2040-11-04
```

Es decir, 2026f = UTC−4 **continuo** desde 2026-03-08T05:00Z hasta 2027-11-07T05:00Z
(sin retroceso 2026 ni adelanto 2027), y reglas estándar de Cuba reanudadas después.
32 transiciones totales verificadas — esta tabla alimenta TANTO la migración SQL
como el módulo TS (paridad probada en CI).

## 4. Diseño de la autoridad única (fase A2 — decisión)

- **Datos de regla versionados** (`rule_version='2026f'`, horizonte 2024→2041):
  - SQL: `app_time.havana_transitions` + `app_time.current_havana_offset(instant)` +
    `app_time.current_business_date()` (fail-closed
    `ERR_TIME_RULES_UNCOVERED` fuera del horizonte) + RPC
    `get_business_date_info()` → `{businessDate, timezone, serverInstant,
    rulesVersion, nextTransitionUtc}` (EXECUTE: anon+authenticated — no expone datos).
  - TS: `src/lib/time/havana-rules.ts` (misma tabla; funciones puras).
- **Gate canónico**: `validate_operation_date` recalcula «hoy» y «día del documento»
  con la tabla de reglas (misma firma `p_new_date, p_store_id`, mismos
  `ERR_BACKDATED_DOCUMENT`/`ERR_FUTURE_DATED_DOCUMENT`, piso 6 meses y tope HOY
  INTACTOS). RPCs existentes no se tocan (la llaman igual).
- **Contrato servido al frontend**: `GET /api/business-date` (source `db` preferente;
  `server-rules` como compatibilidad transicional si la RPC no está aplicada en
  producción — degradación explícita en la respuesta, nunca la fecha del navegador).
  Hook `useBusinessDate()` con staleTime dinámico (expira ANTES de la próxima
  transición → jamás sirve el día de ayer tras la medianoche Habana), refetch en
  reconexión y en foco.
- **Núcleo compartido**: `todayBusinessDay()`/`businessDayOf()`/`tzOffsetMinutes()`
  dejan de depender del ICU del runtime para `America/Havana` → todos los
  consumidores existentes (34 archivos) quedan alineados a la regla versionada sin
  cambiar sus llamadas. Fail-closed: si el módulo no puede resolver el día → error
  explícito (no se recurre a la fecha del navegador ni a UTC).
- **Revisión del fix E2E-INV-008**: el reloj −65 min era una compensación de la
  divergencia; con la autoridad única navegador y BD coinciden en toda franja → se
  sustituye por pruebas de límite con reloj controlado (ventana 04:00–05:00Z) y
  prueba de coherencia pantalla↔contrato↔BD. No se elimina a ciegas: se re-certifica
  el flujo completo en la ventana.

## 5. Clasificación de flujos (política temporal §1) — propuesta a validar en Fase B

| Flujo | Fecha operativa | Acción |
|---|---|---|
| Vender / Cajero Express / Vales (carrito) | día de negocio | default/tope vía autoridad canónica (reglas en el núcleo + contrato servido); convención hoy→NOW() / ≠hoy→mediodía intacta |
| Recepciones / Ajustes / Vales dedicado / Servicios Recibidos / Transferencias / Devoluciones | día de negocio | ídem (mismo núcleo; revisar defaults y max por formulario) |
| Pagos históricos (OT/CxP) | financiera con tope HOY | núcleo compartido; sin cambio de semántica |
| Reversos/anulaciones/caja | técnicos NOW() | NO tocar |
| OCs / cotizaciones / lotes | planificación | NO tocar |
| Sync offline | delega en RPC | gate BD (autoridad) aplica igual |

## 6. Parte B — POS Products Read Gateway (matriz de la Fase D, medida)

Fuente de verdad medida: `src/hooks/api/useProducts.ts` (627 líneas) + consumidores
(verificados por import) + RPC vigente (migración `20261101130000`, SECURITY DEFINER
con guard `has_store_access`, imagen master-first, stock por tienda, búsqueda
nombre/SKU/código de barras/maestro, `limit≤5000`).

### 6.1 Matriz de lectura POS (alcance del gateway)

| Consumidor | Origen ANTES | Operación | Datos usados | Destino gateway | Riesgo | Pruebas |
|---|---|---|---|---|---|---|
| `useProducts` → POSView (Vender), useSalesCatalog (catálogo de venta), ValeSalidaCreateModal, ProductComparisonView, usePerformanceKpi/DashboardView/RecommendedActions/OCCView (dashboard), ReportConfigPanel, ProductInventoryPicker | `supabase.rpc('get_products_for_pos')` desde el navegador | listado+búsqueda+categoría | fila completa de la RPC (id,name,sku,price,price_currency,stock_current,cost_average,min_stock,is_active,has_movements,product_variants,image master-first,visible_en_tienda,precio_empresa,on_promotion,is_service,source,master_product_id) | `GET /api/pos/products` (puerta invoca la RPC con JWT) | queryKey/caché/offline snapshots | 52/52 E2E POS+inventario; 1913 unit hooks+lib |
| `prefetchProducts` (TerminalShell) | ídem | precarga del catálogo al abrir sesión | ídem | ídem | duplicación de red | E2E POS flujo UI |
| `useSuspenseProducts` (0 consumidores hoy) | ídem | ídem (suspense) | ídem | ídem | — | unit |
| `POSExpressMode.runServerSearch` (Cajero Express — búsqueda de respaldo) | `supabase.rpc('get_products_for_pos')` DIRECTO en el componente | búsqueda por término (SKU/nombre/código) | ídem + filtrado de visibilidad POS | ídem | orden de resultados, toasts | E2E-POS-020 (venta real Express por UI) |

### 6.2 Fuera de alcance (clasificado, no migrado)

| Pieza | Razón |
|---|---|
| `useCreateProduct`/`useUpdateProduct`/`useBulkUpdateProducts`/`useBulkPriceUpdate`/variantes/`useDeleteProduct`/`useToggleProductActive` (en useProducts.ts) | Mutaciones del dominio Catálogo (CRUD) — NO son lecturas POS; los writes ya pasan por RPCs propias (`managed_*`) o RLS con tenant verificado. Siguiente incremento |
| `StorefrontConfigView` (select directo a products para storefront público) | Dominio storefront/público — semántica distinta (visibilidad de tienda), fuera del POS |
| `usePOSServerSearch` | Utilidad de filtrado LOCAL sobre la lista ya cargada (sin I/O propio) — se conserva |
| `recalculate-on-price-change` / `product-comparison/compare.ts` | Servicios de integración/coste (lecturas propias de dominio FC) — futura puerta FC |
| `useStoreHealth` | Solo referencia documental al campo de useProducts |

### 6.3 Reglas innegociables verificadas

- Catálogo Maestro: identidad/imagen master-first resuelta POR LA RPC (la puerta
  no toca maestros); dos tiendas del mismo maestro → identidad compartida con
  stock/precio propios por fila (unit test dedicado).
- Sin reimplementación en TypeScript de la semántica de la RPC (unit: `fromMock`
  jamás llamado — la puerta solo hace `rpc('get_products_for_pos')`).
- Sin `service_role` (solo cliente del JWT del usuario); storeId obligatorio y
  autorizado (unit 403 con storeId manipulado); tope búsqueda 100 / página 500.
- Offline: snapshot `products_<storeId>` + fallback sin conexión preservados en
  el hook; queryKeys/invalidaciones/staleTime intactos (regresión: catalog-stale-search,
  pos-cart-counter, ValeSalidaCreateModal-fecha, POSOperationDateSection verdes).
- Checkout/cobro: `create_sale_v2` y `/api/pos/checkout` sin cambios (E2E-POS-020
  venta real persistida: stock −1 + transacción completed).

## 7. Restricciones respetadas

- Cero escrituras en CostproBD (producción solo consultas read-only de diagnóstico).
- Migración SQL nueva SOLO aplicada a CostproE2E por el mecanismo autorizado;
  producción pendiente de autorización explícita del propietario.
- Sin debilitar el gate temporal (tope HOY y piso 6 meses intactos); sin offsets
  fijos permanentes; sin fechas del navegador como autoridad.
