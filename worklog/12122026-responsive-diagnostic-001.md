# Worklog — 12/12/2026 — ADNEGOCIO-RESPONSIVE-DIAGNOSTIC-001

**Misión:** Diagnóstico inicial de responsividad y experiencia de usuario de ADNegocio. Inspeccionar el estado real de la interfaz, detectar problemas de adaptación a distintos dispositivos, priorizarlos y recomendar UN único piloto de mejora. **Misión de diagnóstico: no se implementó ninguna mejora responsive ni se modificó código funcional.**
**Rama:** `audit/responsive-diagnostic-001-20261212` (desde `origin/main` `98f745aa634fcedd8c5aafc53b96688996d1ad34`).
**Evidencias:** `audit-evidence/responsive-diagnostic-001-20261212/` (10 capturas + 1 JSONL de métricas).
**Regla aplicada:** diagnosticar y proponer, no ejecutar una reforma anticipada. Cero escrituras en producción, cero cambios funcionales.

## 1. Estado real del repositorio y SHA utilizado

- `origin/main` verificado por fetch + GitHub API: **`98f745aa634fcedd8c5aafc53b96688996d1ad34`** (merge PR #1829, docs/risk-19-closure). El SHA `98f745aa6` citado como "referencia histórica" en el encargo es hoy exactamente la punta de `origin/main`; se tomó como base real.
- Últimos merges que afectan al frontend: PILOT-010 (puertas server-side), F1 archsec (BOLA cross-store en costeo/received-services — backend), ninguno con cambios de layout en las últimas 2 semanas.
- PRs abiertos en el repositorio al inicio del diagnóstico: **0**. PR #1822 (cierre R-08) ya fusionado.
- El checkout principal local (`/home/z/my-project/Costpro`, rama `audit/architecture-global-001-20261209` con working tree sucio heredado) **no fue tocado**.

## 2. Resultado del preflight

- `git worktree list`: un solo worktree (el checkout principal). Se creó worktree propio `/home/z/my-project/worktree-responsive-diag` + rama `audit/responsive-diagnostic-001-20261212` desde `origin/main` actualizado. La rama sugerida no existía localmente ni en remoto (`git ls-remote --heads origin "audit/responsive*"` → vacío).
- Misión paralela `ADNEGOCIO-ARCH-ROADMAP-F5-REBASELINE-001`: sin worktree, rama ni PR abiertos visibles en este entorno; no se intervino en ningún checkout ajeno. Se leyó `ROADMAP`/worklogs de arquitectura solo como contexto (F5 ya entrega `MobileTabBar` F5-T02, swipe F5-T03, drawer móvil F1, fix de labels UI-018).
- Continuidad leída: `worklog/09122026-arch-global-001.md` (hallazgos H-05 escrituras directas, UI Supabase 293 puntos), worklogs de arquitectura 005–009, `e2e/fixtures/session.fixture.ts` y `run-env.ts` (convención de sesiones E2E), `docs/e2e/EJECUCION_LOCAL_AISLADA.md`.
- Límites técnicos respetados: sin tocar migraciones SQL, RPC, RLS, gateways, servicios de datos, autenticación, permisos, reglas de negocio, `RISK-REGISTER.md`, `risk-register.json`, `ROADMAP.md`, `METRICS.json`, scripts de infraestructura ni manifiestos de escritores.

## 3. Estado de las misiones y ramas paralelas relevantes

- `main` = `98f745aa6` (10/10 checks SUCCESS en el SHA de merge, según commit del PR #1829; no se re-validaron checks ajenos).
- Sin PRs abiertos de terceros en el momento del diagnóstico; ninguna rama de otros agentes fue checkoutada ni modificada.
- Este diagnóstico corre en su propia rama/PR; el PR se deja **abierto, sin fusionar**, esperando revisión del propietario.

## 4. Inventario de las pantallas inspeccionadas

Arquitectura real descubierta: el sistema es un **shell SPA de vistas por estado** (`TerminalShell` + `/?view=X&tab=Y`, sincronización URL por `useViewUrlSync`), no rutas por página. Componentes de estructura: `Header`, `Sidebar` (columna fija desktop `w-64 lg:w-72`; drawer temporal móvil), `MobileTabBar` (`sm:hidden fixed bottom-0`), `MobileSafeContainer` (contenedor con `overflow-x-auto` que **enmascara desbordes como scroll interno**), `useIsMobile` con breakpoint 768px. Tailwind 4 con breakpoints por defecto (uso medido en `src/components/views`: `sm:` 1706, `md:` 259, `lg:` 271, `xl:` 66, `2xl:` 2) + hardening por módulo (`fc-mobile-hardening.css` ≤375px, `mobile-ipv-hardening.css` ≤420px) y solución compartida `table-to-cards` (≤768px, `src/styles/components.css`).

| Módulo | Vista (`/?view=`) | Componente principal | Compartidos relevantes |
|---|---|---|---|
| Inicio | `dashboard` | `AICommandCenterView` | TerminalShell, MobileTabBar |
| Dashboard tienda | `store-dashboard` | `StoreDashboardView` (3255 líneas) | PageHeader, KPI cards |
| Punto de venta | `pos` | `POSView` + `POSCart`/`POSTableView` | ProductCard(atomic), StickyCartSummary |
| Catálogo | `catalog` | `CatalogView` + `CatalogProductGrid` | EditProductModal, CreateMasterProductModal |
| Inventario | `inventory` | `InventoryView` + `InventoryTableView`/`InventoryMobileTable` | table-to-cards, KardexModal |
| Caja | `cash` | `CashView` | turnos/apertura |
| Estados financieros | `financial-statements` | `FinancialStatementsView` + tablas | table-to-cards |
| Cuentas por cobrar | `accounts_receivable` | vista de dominio | tabla + filtros |
| Recepciones | `reception_list` | vista de dominio | ReceptionItemsTable |
| Órdenes de compra | `purchase-orders` | vista de dominio | tabla |
| Landing pública | `/` | `LandingPage` + `HeroSection`/`FAQSection` | consentimiento cookies |

## 5. Tabla priorizada de problemas

Método: barrido automatizado con Playwright (7 anchuras × 10 vistas + landing + paisaje 740×360; 81 mediciones con métricas de desborde y objetivos táctiles, ver `metricas-barrido.jsonl`) + inspección de código + capturas con datos sembrados en BD aislada. **Todos los problemas listados como "verificados" tienen captura y/o métrica real; los "detectados en código" se señalan como potenciales.**

| # | Pantalla | Problema | Resolución | Gravedad | Esfuerzo | Estado |
|---|---|---|---|---|---|---|
| 1 | POS (tiles producto) | Grid `md:grid-cols-3` ignora el sidebar (296px): tiles de ~150px; nombre y precio truncados ("AM… $7,4…"), precio esencial ilegible. Igual en grid virtualizado (`useGridColumnCount`: 3 cols para 768–1279px) | 768–1023 (tablet/portátil estrecho) | **CRÍTICO** | Bajo | Verificado visual + código (`POSView.tsx:943`, `VirtualizedProductGrid.tsx`) |
| 2 | Inventario (tabla) | Tabla desktop `min-w-[920px]` dentro de ~690px útiles tras sidebar: columnas EMPRESA/GANANCIA/acciones y botones "Exportar" cortados; scroll interno obligatorio. Patrón repetido en otras tablas (13 contenedores scroll-X @1024) | 1024 (y 769–1279 en general) | **IMPORTANTE** | Medio | Verificado visual + métrica (`InventoryTableView.tsx:269`) |
| 3 | POS (carrito móvil) | Barra "TU CARRITO $X" parcialmente tapada por la tab bar fija inferior; CTA "VER CAJA" cortado | 360–430 | **IMPORTANTE** | Bajo | Verificado visual |
| 4 | Landing pública | Desborde horizontal de página a 360px (30px medidos): pestañas FAQ sin `flex-wrap` ni scroll (botón cortado en el borde, `FAQSection.tsx:121`) + halo decorativo `w-[110vw]` (`HeroSection.tsx:154`) | 360 (≤390) | **IMPORTANTE** | Bajo | Verificado visual + métrica + código |
| 5 | Catálogo (modal crear producto) | Campos en 2 columnas apretados a 360px: placeholders truncados ("SKU-001 o cl", "Auto desde S"), opción SERVICIO cortada en el borde | 360 | **IMPORTANTE** | Bajo | Verificado visual |
| 6 | POS móvil (vertical) | Redundancia vertical: breadcrumb + botón "← VENTAS" + banner "ABRIR TURNO" + alerta "NO TIENES TURNO ABIERTO" ≈ 230px antes del buscador | 360–430 | MENOR | Bajo | Verificado visual |
| 7 | Caja (toolbar) | Botón "Abrir" cortado en el borde derecho (contenedor con scroll interno no evidente) | 360 | MENOR | Bajo | Verificado visual |
| 8 | MobileTabBar | Etiqueta "INVENT…" truncada a 360px (5 tabs + MÁS) | 360 | MENOR | Bajo | Verificado visual |
| 9 | Header (títulos) | Título de vista truncado muy pronto ("Dashbo…") en favor de 4 iconos fijos | 360 | MENOR | Bajo | Verificado visual |
| 10 | Catálogo / Inventario desktop | Objetivos táctiles <30px: 33/134 botones @360 (acciones de tarjeta) y 23/72 @1920 (tabla) | 360 y 1920 | MENOR | Medio | Medido (no revisado uno a uno) |
| 11 | POS/Cash/Dashboard (general) | Hasta 30 contenedores con scroll-X interno @768 (POS): desbordes enmascarados por `MobileSafeContainer` en vez de resueltos; a revisar módulo a módulo | 768–1366 | MENOR (riesgo latente) | Medio | Medido |

Nota anti-inflado: no se encontró ninguna vista **inutilizable** en móvil (ningún oX>0 dentro del shell; la landing es el único desborde de página). La gravedad 1 es CRÍTICO porque oculta precio en el módulo de ventas, no porque bloquee la operación.

## 6. Evidencias visuales disponibles

`audit-evidence/responsive-diagnostic-001-20261212/`:

| Archivo | Contenido |
|---|---|
| `01-landing-360-desborde-faq.png` | Landing 360px fullpage — desborde 30px (pestañas FAQ + halo) |
| `02-pos-360-productos.png` | POS 360px con 12 productos: breadcrumb/back + doble aviso de turno |
| `03-pos-768-tiles-truncados.png` | **Evidencia del hallazgo #1**: tiles "AM… $7,4…" |
| `04-pos-360-carrito-tapado.png` | Hallazgo #3: barra de carrito bajo la tab bar |
| `05-catalog-360-modal-crear.png` | Hallazgo #5: modal de creación apretado |
| `06-inventory-360-tarjetas.png` | Patrón móvil correcto de inventario (referencia a reutilizar) |
| `07-inventory-1024-tabla-cortada.png` | Hallazgo #2: columnas y botones cortados a 1024px |
| `08-store-dashboard-360-titulo.png` | Hallazgo #9: título "Dashbo…" truncado |
| `09-cash-360-toolbar-cortada.png` | Hallazgo #7: botón "Abrir" cortado |
| `10-pos-740x360-landscape.png` | POS en paisaje móvil (registro, revisión de detalle pendiente) |
| `metricas-barrido.jsonl` | 81 mediciones: overflowX, contenedores scroll-X, objetivos táctiles, elementos sobresalientes por vista×anchura |

Sesión autenticada contra la **BD aislada CostproE2E** (proyecto `lguovmvrozxgssupkwpf`, centinela verificado, run `RSPD-L8DJJW` con usuario admin + tienda con 12 productos sembrados vía API real; login real por UI). Producción (`wthkddeleylijmonclxg`) **nunca conectada ni escrita**.

## 7. Selección justificada del primer piloto

**Piloto elegido: hallazgo #1 — legibilidad de los tiles del POS en tablet (768–1023px).**

Contra los 8 criterios del encargo:

1. **Problema real y verificable**: captura `03-pos-768-tiles-truncados.png` + clase culpable identificada en 2 archivos.
2. **Utilidad práctica**: el POS es el módulo de mayor frecuencia de uso diario; precio y nombre ilegibles obligan a abrir el detalle o equivocarse de producto.
3. **Mejora visual perceptible**: de tiles de ~150px a ~230px a 768px — diferencia evidente en captura antes/después.
4. **Impacto operativo**: afecta la operación de venta en tablet/portátil estrecho (configuración real en mostrador).
5. **Bajo acoplamiento**: solo clases de grid CSS y un hook de conteo de columnas; sin lógica, sin datos, sin servicios.
6. **Número reducido de archivos**: 2 (`POSView.tsx`, `VirtualizedProductGrid.tsx`).
7. **Riesgo bajo de regresión**: cambio de breakpoints visuales; el modo tabla/lista, carrito y checkout no se tocan; suite E2E `pos-checkout` debe seguir verde.
8. **Comprobación objetiva**: capturas + métricas del mismo barrido antes/después en 360/768/1024/1366/1920.

Descartes razonados: #2 (inventario 1024) toca el patrón compartido `table-to-cards` que afecta a varias vistas — mayor riesgo para un primer piloto; #4 (landing) es la cara pública pero de menor frecuencia operativa; #3 y #5 son complementos naturales del piloto POS y pueden evaluarse como segunda intervención tras validar la primera.

## 8. Propuesta técnica del primer PR (piloto — NO implementada)

- **Problema**: a 768–1023px el grid de productos del POS reparte el ancho en 3 columnas sin descontar el sidebar fijo (≈296px), dejando tiles de ~150px con nombre y precio truncados.
- **Estado actual**: `POSView.tsx:943` → `grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-6`; `VirtualizedProductGrid.tsx::useGridColumnCount()` → `<640:1, <768:2, <1280:3, ≥1280:4`. Ambas rutas (normal y >60 productos virtualizada) comparten `ProductCard variant="pos"` (tile horizontal: imagen 56–64px + texto), que necesita ≥220px para no truncar.
- **Solución mínima recomendada**: alinear ambas rutas a 2 columnas en la banda 768–1279px (donde el sidebar está presente) y mantener 1/2/4 fuera de ella. Cambio propuesto: `sm:grid-cols-2 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4` en el grid no virtualizado, y `<640:1, <1024:2, <1536:3, ≥1536:4` en `useGridColumnCount` (criterio: ancho útil = ancho − sidebar, tile ≥220px). **Sin** `!important`, **sin** duplicar interfaz, **sin** ocultar información.
- **Archivos a modificar**: `src/components/views/terminal/views/pos/POSView.tsx` (1 línea de clases), `src/components/views/terminal/views/pos/VirtualizedProductGrid.tsx` (hook `useGridColumnCount`).
- **Archivos que deben permanecer intactos**: `ProductCard` (`src/components/ui/atomic/index.tsx`), `POSTableView`, `POSCart*`, gateways/API, `create_sale_v2`, todo lo listado en §2 límites.
- **Criterios de aceptación**: a 768px ningún tile <200px; nombre de producto legible sin truncado para nombres ≤24 caracteres y precio completo visible; a 360/390/430 y ≥1280px el layout queda igual que hoy; el modo tabla y el carrito no cambian.
- **Pruebas responsive**: repetir el barrido de métricas (mismo script/métricas del diagnóstico) en 7 anchuras sobre `/?view=pos` + capturas 768/1024/1366 antes-después.
- **Pruebas de regresión**: `bun run test:e2e` (proyecto core, incl. `pos-checkout`, `inventory-integrity`, `catalog-write-gateway`), TypeCheck+Lint+Unit+Build, higiene net-zero si se toca BD aislada.
- **Riesgos**: (a) 3→2 columnas reduce densidad de productos visibles a 768 — mitigado por legibilidad; (b) el virtualizador usa `rowHeight=240` fijo — el tile no cambia de altura, solo de anchura; (c) cualquier dependiente de `data-columns` solo cambia el valor.
- **Plan de reversión**: revert de 1 commit (cambio exclusivamente de clases/hook, sin migraciones ni estado).
- **Esfuerzo cualitativo**: bajo (≤1 hora de cambio + verificación).

## 9. Limitaciones de verificación

- **BD aislada E2E con datos de prueba**: sin ventas históricas → dashboards/estados financieros muestran $0.00 y avisos "sin base de comparación"; el contenido contable profundo (submayor, conciliación) no pudo evaluarse con datos realistas. El esquema es idéntico a producción (70 migraciones + centinela), el layout sí es representativo.
- **Modales de pago del POS no alcanzados**: el flujo móvil requiere expandir la barra de carrito ("VER CAJA"); el clic automatizado no llegó al modal Cobrar (pendiente en la verificación del piloto). El modal de crear producto sí quedó verificado.
- **Paisaje móvil (740×360)**: métricas registradas (oX=0, POS e inventario), revisión visual de detalle pendiente (`10-pos-740x360-landscape.png`).
- **Teclado virtual, áreas seguras y accesibilidad táctil física**: no evaluables en Chromium headless; requieren dispositivo real.
- **Anchuras 1366/1920**: verificadas por métricas y contraste de breakpoints; revisión visual fina pendiente (solo se inspeccionaron visualmente 360/768/1024 con datos).
- **Frecuencia de uso real**: la prioridad se estimó por impacto en el flujo operativo, no por analítica de uso (no disponible en este entorno).

## 10. Lista de pantallas pendientes

Con datos realistas y/o verificación visual completa pendiente:

1. Costeo dinámico / Estructura de costo / Fichas de costo (`costeo-dinamico`, `estructura-costo`, `cost-sheets`) — tablas complejas, candidatas a repetir el hallazgo #2.
2. IPV (`ipv`, `ipv_ventas`) — ya tiene `mobile-ipv-hardening.css`; verificar que no se haya quedado corto.
3. Recibos térmicos y vista post-venta (`POSThermalReceipt`, `POSCartSuccessView`) — requieren completar un checkout en BD aislada.
4. Configuración (usuarios, roles, tiendas, `settings`, `storefront-config`) — formularios administrativos.
5. Finanzas profundas con datos contables (`financial-statements` tabs submayor/conciliación, `accounts_payable`, `cash_report`) — requieren ciclo contable sembrado.
6. Storefront público (`/tienda/[slug]`) — cara pública por tienda, barrido propio.
7. Módulo IA/chat (`chat`) — panel conversacional con alturas especiales.
8. Paisaje móvil completo + teclado virtual en dispositivo físico.

---

**Separación de misiones confirmada**: cero commits a `main`; rama propia desde `origin/main`; ningún archivo de otra misión tocado; sin cambios funcionales de la aplicación; sin escrituras en producción; PR abierto sin fusionar, esperando revisión.
