# WORKLOG — ADNEGOCIO-ARCH-INVENTORY-PILOT-003
## Inventory Adjustments Server-Side Atomic Gateway

**Sesión:** 2026-12-03/04 (UTC) · **Base inicial:** `main` @ `37cd0576f` (merge PR #1783,
verificado contra GitHub API) · **Base final:** `main` @ `d1f370099` (merge PR #1785) ·
**Agente:** sesión autónoma autorizada por el propietario.

---

## FASE A — Recuperación y diagnóstico real (completada)

### Estado inicial verificado (nada asumido del historial)

| Verificación | Resultado |
|---|---|
| `main` HEAD inicial | `37cd0576f` (Merge PR #1783) — coincide con lo reportado |
| PR #1782 (gateway visibilidad inc. 2) | closed/merged (merge `1daa42e5b`) |
| PR #1783 (cierre documental PILOT-002) | closed/merged (merge `37cd0576f`) |
| Árbol local | limpio; 5 PDFs de NOMINAS modificados por procesos ajenos → excluidos del commit (mismo patrón que PILOT-002) |
| Línea base AST medida | **392 puntos / 130 archivos** (gate PASSED) — coincide con el cierre de PILOT-002 |
| Suite de referencia | 7.374 (cierre PILOT-002) |
| Entorno | bun 1.3.14 · PM2 health 200 · `.env` PRINCIPAL |

### Flujo de ajustes diagnosticado (DIAGNOSTICO.md §2-§4)

- **W1** `CreateAdjustmentModal.handleSubmit`: **2 INSERT desde el navegador** (cabecera +
  líneas) SIN transacción — el defecto central de la misión.
- **W2/W5** `handleConfirm` (Ajustes + PhysicalInventoryDetail): RPC directa
  `confirm_inventory_adjustment` (ya transaccional: FOR UPDATE + guard INV-005 +
  auditoría `ADJUSTMENT_CONFIRMED` en la misma transacción — migración 20261126170000).
- **W3** `handleVoid`: RPC directa `void_inventory_adjustment` (transaccional, sin stock).
- **W4** `useAdjustStock`: RPC directa `perform_inventory_adjustment` (transaccional:
  FOR UPDATE + validate_operation_date + WAC vía `fn_recalc_wac`) + cola offline intacta.
- Ya server-side y NO tocados: reversión (`/api/reverse` → `reverse_inventory_adjustment_v2`),
  duplicación (`/api/inventory/adjustments/duplicate` → RPC atómica), Venta por Contejo
  (`process_inventory_adjustment`), módulo Inventario Físico (`/api/physical-inventory/**`).
- Transiciones vigentes (trigger V2.11 + CHECK 20260726000028):
  `pending → confirmed|reversed|voided`; `confirmed → reversed`; terminales.

## FASES B+C — Atomicidad y Gateway (completadas, con decisión de fase E)

### Decisión de mecanismo (la parte arquitectónica central)

1. **Confirmar / Anular / Ajuste rápido**: las RPC existentes SON las unidades
   transaccionales reales de la BD. La puerta las invoca con el JWT del usuario y NO
   las reimplementa. El actor es `auth.uid()` — para `perform_inventory_adjustment`
   la firma EXIGE `p_user_id` (sin default; la omitir rompe la resolución de
   overloads — evidencia CI) y la puerta lo toma de la SESIÓN del servidor (para
   callers authenticated la RPC siempre usa `auth.uid()` desde v2_12_9: mismo actor).
2. **Crear borrador — plan A descartado con evidencia**: el insert anidado PostgREST
   (una petición = un statement) NO es viable en este esquema — CI 47203315558:
   «Could not find the 'inventory_adjustment_items' column of 'inventory_adjustments'
   in the schema cache» (PGRST no reconoce la relación de anidación aquí).
3. **Crear borrador — plan B electo (DIAGNOSTICO §5, contemplado en la misión §7)**:
   nueva RPC `create_inventory_adjustment_draft` **SECURITY INVOKER** (migración
   `20261204150000`): cabecera + líneas en UNA transacción; RLS de ambas tablas
   evalúa al usuario llamante (membresía activa de la tienda); actor = `auth.uid()`;
   fail-closed (enum/líneas/duplicados/topes/pertenencia de productos); ACL
   authenticated+service_role; guards de superficie en la propia migración
   (`prosecdef=false` verificado). **Sin cliente privilegiado y sin elevación.**
4. **Ventana de despliegue (documentada)**: mientras la migración no esté aplicada en
   PRODUCCIÓN (pendiente de autorización del propietario — misión §7 prohíbe aplicar
   DDL en producción sin ella), la puerta degrada al patrón Recepciones (secuencia con
   limpieza compensatoria) SOLO cuando la RPC no existe (PGRST202), registrando
   `ADJUSTMENT_DRAFT_RPC_MISSING_FALLBACK`. El proyecto E2E aislado corre SIEMPRE la
   unidad transaccional. La migración queda incluida en el PR — su aplicación a
   producción es la única acción pendiente del propietario.

### Operaciones nuevas en `src/server/inventario/` (VALIDAR → AUTORIZAR → EJECUTAR → DEVOLVER)

| Operación | Ruta | Tipo | Origen migrado |
|---|---|---|---|
| `listAdjustments` | `GET /api/inventory/stock/adjustments` | L | queryFn de InventoryAdjustmentsView (embeds PGRST201 intactos) |
| `createAdjustmentDraft` | `POST /api/inventory/stock/adjustments` | E (transaccional) | los 2 INSERT del navegador |
| `confirmAdjustment` | `POST /api/inventory/stock/adjustments/confirm` | E | handleConfirm + AdjustmentsPanel.confirmAdjustment |
| `voidAdjustment` | `POST /api/inventory/stock/adjustments/void` | E | handleVoid |
| `quickAdjustStock` | `POST /api/inventory/stock/adjustments/quick` | E | useAdjustStock (cola offline intacta) |
| `searchAdjustmentProducts` | `GET /api/inventory/stock/adjustments/products/search` | L | búsqueda del modal (término saneado server-side — sin interpolación cruda en `or()`) |

- Contratos Zod: `createAdjustmentDraftSchema` (enum de reason de la BD, cantidades
  ENTERAS — columnas INT, ≤200 líneas, sin productos duplicados), `quickAdjustStockSchema`
  (espeja el payload de la cola offline), `confirmAdjustmentSchema`/`voidAdjustmentSchema`
  (uuids estrictos), `searchAdjustmentProductsSchema` (límite histórico 5).
- Autorización: `assertStoreAccess` (membresía activa) como pre-verificación + guards
  internos de las RPC (`has_store_role_as`/`has_store_access_as` acotados a la tienda del
  DOCUMENTO) como barrera final + RLS. El `storeId` del navegador nunca es prueba.
- Errores: códigos `ERR_*` estables preservando los marcadores que la UI mapea
  (`ERR_ADJUSTMENT_CONFIRMATION_NOT_ALLOWED`, `ERR_NOT_PENDING`, `ERR_BACKDATED_DOCUMENT`).
- Rate limit en las 4 escrituras; safeParse fail-fast 400 en las rutas.
- queryKeys/invalidaciones preservados: `['inventory-adjustments', storeId]` (staleTime
  30s), confirm invalida `['inventory']`, quick invalida `['products','inventory',
  'stock-movements']`, PI Detail invalida `['pi-detail']`. UI sin acceso Supabase:
  InventoryAdjustmentsView (6→0 puntos AST), PhysicalInventoryDetail (rpc+import-dynamic→0),
  useAdjustStock (rpc dinámico restante = solo Recepciones).

## FASE E — Migración SQL (aplicada SOLO al proyecto E2E aislado)

- `supabase/migrations/20261204150000_pilot003_create_inventory_adjustment_draft.sql`.
- Aplicada a CostproE2E vía **apilador oficial** (`reset-remote-e2e-db.mjs --apply-replay`,
  transporte Management API — las API keys REST locales siguen rotadas, condición
  heredada de PILOT-002): **replay 245/245** (1 aplicada + 244 reanudadas);
  evidencia `audit-evidence/INFRA-011/remote/apply-replay.json` + `inspect.json`.
  Dos reintentos documentados por verificaciones del propio SQL corregidas en el sitio
  (`pg_get_functiondef` no imprime SECURITY INVOKER → verificar `pg_proc.prosecdef`).
- **Producción: SIN aplicar** (misión §7). Pendiente del propietario (1 archivo).

## FASE F — Pruebas (completadas)

| Batería | Resultado |
|---|---|
| Tests del gateway (`inventario-gateway.test.ts`) | **80/80** (35 nuevos PILOT-003: contratos, autorización fail-closed, RPC + fallback con limpieza, errores estables, invariantes de desacoplamiento) |
| Suite local completa por directorios | **7.565 aprobados / 0 fallos** (server+api 720, hooks 299, integration 1401, components 1359, lib+validation+services 1736, migrations+contracts+unit+e2e+ci+store+ui+navigation+work-dates 1600, ipv+helpers+scripts+r05 236, docs+fixtures+help+legal+ipv-ventas 214) |
| E2E aislado (CI) | **SUCCESS — 106 tests, 0 fallos** (run 47223236724): 401×5, 400×4 (reason inventado, fraccionaria, vacío, uuid), 403×5 (clerk→piloto B), creación atómica 2 líneas, sin escrituras parciales ante línea fantasma, duplicados→400 sin escrituras, **confirmación idempotente** (200 → 409 ERR_NOT_PENDING; stock +2 una vez; 1 movimiento; 1 audit ADJUSTMENT_CONFIRMED), anulación (voided sin stock; reintento 409), listado por la puerta, aislamiento multi-tienda (403/404 sin escrituras) |
| Smoke live local | 5 rutas → 401 sin sesión (sin tocar datos de producción) |
| Gates | AST 392→**384** puntos / 130→**129** archivos PASSED · allowlist 550→**540** (prune oficial) · TS Security · SQL Static/DB Security · Security Audit · ci-security-gate · CP-BRA-001 estático |

## HALLAZGO E2E — interacción de fixtures (resuelto y documentado)

Tres corridas completas fallaron SOLO en E2E-POS-007 (105/106) — dominio POS sin
tocar por la misión. Causa raíz: `createTestStore` en modo reuse **alterna** piloto
A/B por llamada (`reuseAlternate++ % 2`); el bloque PILOT-003 consumía un slot y
desplazaba la paridad → el spec de POS operaba en el piloto B, donde vive el producto
«extranjero» del run → la venta cross-store dejaba de serlo (200 en vez de 400).
Fix: el bloque reutiliza el piloto A capturado por el describe 1 (`pilotStoreA`, 0
llamadas a createTestStore) + limpieza explícita por id de sus documentos/productos.
Evidencia comparativa: POS-007 pasa aislado en esta rama (47214073288); la suite
completa de `main@7f6cf1f5a` falló HOY de forma independiente (17 fallos, run
47217257865 — inestabilidad del entorno aislado en corridas completas, fuera del
alcance de esta misión y con firma distinta: productos del run desapareciendo a
mitad de corrida).

## FASES G+H — Certificación y fusión (completadas)

### Certificación del HEAD exacto `9dc29b906` (pre-merge)

| Check | Resultado |
|---|---|
| TypeCheck + Lint + Unit Tests + Build | ✓ success |
| Unit & Integration Tests | ✓ success |
| Security Audit | ✓ success |
| TypeScript Security Checks | ✓ success |
| UI Supabase Direct Access Gate | ✓ success |
| Allowlist Review | ✓ success |
| SQL Static Checks + SQL DB Security Checks | ✓ success (migración incluida) |
| Security CI Gate | ✓ success |
| **E2E Aislado (CostproE2E)** | ✓ **SUCCESS** (106 tests, 0 fallos) |
| Vercel Preview | ✓ READY (`9dc29b906`) |

### Merge y certificación de main

- **PR #1785 fusionado** (merge commit): merge SHA **`d1f370099737eda317b507d3cb13032fdc8d27a9`**.
- **Checks post-merge en main `d1f370099`: 8/8 success**.
- **Vercel Production:** READY (`d1f370099`).
- Repositorio local sincronizado y limpio; gate AST en main: **384 puntos / 129 archivos,
  PASSED**; PM2 health 200 con el `.env` PRINCIPAL.
- **Producción NO tocada por la misión**: la única migración (additiva, una función nueva)
  NO fue aplicada a producción; sin cambios RLS; sin operaciones sobre datos productivos.

## Métricas AST comparadas

| Métrica | Base (main @ 37cd0576f) | Tras PILOT-003 | Δ |
|---|---:|---:|---:|
| Puntos AST globales | 392 | 384 | **−8** |
| Archivos con deuda | 130 | 129 | **−1** |
| Allowlist (ocurrencias) | 550 | 540 | **−10** |
| InventoryAdjustmentsView.tsx | 6 | 0 | −6 |
| PhysicalInventoryDetail (rpc + import-dynamic) | 2 | 0 | −2 |

(`useInventory.ts` conserva el rpc dinámico de `register_reception` — Recepciones,
fuera de alcance; `useDuplicateDocumentV2` conserva sus lecturas genéricas de 6 tipos.)

## Deuda técnica declarada (para siguientes incrementos)

1. **Aplicar `20261204150000` a PRODUCCIÓN** — pendiente de autorización del
   propietario (misión §7). Mientras tanto la creación de borradores en producción
   degrada al patrón compensatorio (server-side, con registro estructurado del
   fallback). Es la única acción para atomicidad real en producción.
2. **Puerta Recepciones**: el borrador de recepciones sigue con secuencia + DELETE
   compensatorio — migrarlo a unidad transaccional (patrón `create_inventory_adjustment_draft`).
3. **`useDuplicateDocumentV2`**: lecturas directas para 5 tipos de documento (piloto
   de lecturas/catálogo).
4. **Entorno E2E aislado**: inestabilidad observada HOY en corridas completas de
   `main` (17 fallos, run 47217257865) y firmas de productos del run desapareciendo a
   mitad de corrida — requiere investigación propia (fuera del alcance de PILOT-003;
   las corridas aisladas por filtro y la corrida completa del head final pasaron).
5. Residuo: `session.fixture.seedProduct` ahora siembra `tenant_id` del run (deuda
   PILOT-002 cerrada); el modo legacy sin tenant conserva el comportamiento previo.

## Riesgos vigentes heredados

- Key E2E REST local rotada (401) — CI usa los secrets del environment `e2e-isolated`
  (verificado verde en este PR); el apilador local funciona vía Management API.
- Evaluador PostCSS de Turbopack en Vercel: previews no deterministas (reintento vía
  API validado en PILOT-001) — el head final compiló sin reintento.
- Inestabilidad del entorno aislado en corridas completas (ver Hallazgo E2E y deuda 4).
