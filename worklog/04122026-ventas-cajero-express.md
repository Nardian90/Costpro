# WORKLOG 04122026 — Ventas · Cajero Express + distribución natural del carrito (CAJERO-EXPRESS-COBRAR)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. Convención de nombres: `DDMMAAAA-<tema>.md` (tercero del día — sin
> sufijo por ser tema distinto de los PILOT de inventario).

## Estado de la misión: CERRADA (implementación + CI verde) — merge reservado al propietario

| Campo | Valor |
|---|---|
| Misión | Reparar el botón Cobrar de Cajero Express + distribución natural del carrito |
| SHA base de `main` | `8c75ca80b` (merge PR #1786) |
| Rama | `fix/cajero-express-cobrar-carrito-20261204` |
| PR creado | **#1789** (https://github.com/Nardian90/Costpro/pull/1789) — NO se fusiona (decisión del propietario) |
| Commit funcional | `53b49553b` — **CI 8/8 success + mergeable_state: clean** (E2E Aislado con E2E-POS-020 incluido) |
| Tests | +9 unit (2 archivos nuevos) +1 E2E permanente (E2E-POS-020) · componentes 1368 ✓ · lib 1614 ✓ · hooks 299 ✓ · tsc 0 · eslint 0 errores |
| E2E local (BD aislada) | E2E-POS-020 PASSED (venta real UI Express: stock −1 + transacción completed, importe exacto) · guard higiene net-zero PASS |
| Migraciones SQL | NINGUNA (misión de consulta/presentación: cero DDL, cero cambios de reglas) |
| Reglas de negocio | NINGUNA modificada — POS-001/002/003/004/005/006/007/008 PRESERVADAS (declaradas en el PR) |

## Causa raíz (lo que la siguiente sesión necesita saber)

**FALLO REPORTADO**: «el botón Cobrar de Cajero Express no ejecuta ninguna acción al hacer
clic». El carrito convencional sí funcionaba. Dos capas, ambas reparadas:

1. **STACKING (causa del clic «muerto»)** — commit `6c7e057b5` (ADN-LANDING-LOCK-002,
   2026-12-02) portó POSPortalModal y los 11 wrappers Radix al host `#adn-portal-host`,
   ÚLTIMO hijo del div raíz de TerminalShell, que tiene `relative isolate` (contexto de
   apilamiento propio). Express, en cambio, porta SU overlay a `document.body`
   (z-[45] a nivel RAÍZ) para escapar del transform del motion.div del shell. Resultado:
   el overlay de Express pinta POR ENCIMA de todo el shell (incluidos los modales
   z-[10000] del host): «Confirmar Venta», «Configurar pago», edición de línea y selector
   de variantes abrían INVISIBLES bajo el overlay. Evidencia objetiva (diagnóstico E2E
   local sobre la BD aislada, spec desechable): tras pulsar Cobrar el diálogo SÍ montaba
   (rect 448,78 384×564) pero `document.elementFromPoint` del centro devolvía la grid del
   catálogo Express (`topIsInsideDialog:false`). El usuario veía «no pasa nada».
   **FIX**: `POSExpressMode.tsx` porta sus 2 overlays (principal + vista de éxito) al
   MISMO host (`portalContainer() ?? document.body`). Overlay (z-45) y modales
   (Radix z-50, POSPortalModal z-10000) comparten contexto → modales por encima; sidebar
   (z-40) sigue bajo Express; Radix de body-level sigue por encima del shell. BONUS de
   bloqueo: dentro del host Express hereda `inert` durante el bloqueo de sesión (antes
   escapaba de él a nivel body).
2. **CHECKOUT APLAZADO SILENCIOSO** — `usePOSCheckout.startCheckout` puede PAUSAR el cobro
   (producto sin precio → `setShowPriceWarning(true)`; pago multimoneda con descuadre de
   tasa >2% → `setShowRateWarning(true)`). POSView renderiza SUS modales; Express
   destructureaba solo 4 campos del hook y NO renderizaba NINGUNO: la pausa era invisible
   (la confirmación ya se había cerrado → «el botón no hace nada» otra vez).
   **FIX**: Express destructurea y renderiza `POSModals` (el MISMO componente del carrito)
   y `POSRateWarningModal` (nuevo componente compartido, markup extraído de POSView —
   un solo origen, ambos modos de venta).

## PARTE 2 — Distribución natural del carrito (POSCart.tsx)

**FALLO REPORTADO**: «Cobrar queda fuera de la vista / demasiado abajo; con un producto
queda un espacio vacío considerable». Diseño previo: dos zonas `flex-1 overflow-y-auto`
independientes + footer `shrink-0` fijo al fondo del panel h-screen → con 1-2 productos
el footer quedaba pegado al fondo con un vacío artificial entre contenido y CTA.

**FIX (contrato nuevo)**:
- UN SOLO contenedor con scroll (`flex-1 overflow-y-auto min-h-0`) para TODO el cuerpo:
  `[toggle] [cliente] [tabs sticky top-0 z-10] [items] [panel pago] [CTA]`.
- El CTA Cobrar es el ÚLTIMO elemento del flujo, tras el contenido real: con 1 producto
  queda junto al resumen (sin vacío artificial); con muchos se alcanza con el scroll
  normal. PROHIBIDO reintroducir `justify-between`/`flex-1`/`fixed`/`sticky` en el CTA.
- `pb-[calc(0.75rem+env(safe-area-inset-bottom))]` en el CTA (no cortado en móvil).
- Reset de scroll del cuerpo al cambiar de tab (`scrollTo({top:0})` con guard de método
  para jsdom — mismo patrón que el guard de `scrollIntoView` de Express).
- Comportamiento funcional del CTA intacto (tab items → cambia a Pago; tab Pago →
  dispara `#pos-checkout-cta`). Vales de salida sin cambios (su submit vive en el panel).

## Archivos modificados

| Archivo | Cambio |
|---|---|
| `src/components/views/terminal/views/pos/POSExpressMode.tsx` | Fix portal al host canónico (2 createPortal) + render de POSModals/POSRateWarningModal del checkout aplazado |
| `src/components/views/terminal/views/pos/POSRateWarningModal.tsx` | NUEVO — modal «Descuadre de tasa» compartido (extraído de POSView, solo presentación) |
| `src/components/views/terminal/views/pos/POSView.tsx` | Reemplaza el markup inline del modal de tasa por el componente compartido; retira `AlertTriangle` y `showRateWarning` del destructure (los consume el componente) |
| `src/components/views/terminal/views/pos/POSCart.tsx` | Cuerpo de scroll único, CTA natural tras el contenido, tabs sticky, reset de scroll por tab, safe-area |
| `src/__tests__/components/pos-express-cobrar-modal-host.test.tsx` | NUEVO — capa 1 (overlay+modal en el MISMO host, Confirmar→startCheckout) y capa 2 (modales del checkout aplazado operables) |
| `src/__tests__/components/pos-cart-natural-layout.test.tsx` | NUEVO — Escenarios A/B/C: orden items→pago→CTA, un solo contenedor de scroll, sin sticky/fixed en el CTA, safe-area, reset de scroll |
| `e2e/flows/pos-checkout.spec.ts` | E2E-POS-020 permanente (venta REAL vía UI Express: Cobrar→modal accesible con probe elementFromPoint→Venta Completada→persistencia) + beforeAll de respaldo del describe UI (para corridas con `-g`) |

## Notas de arnés de tests (para el siguiente agente)

- El mock de `framer-motion` DEBE devolver un componente ESTABLE (definido una vez dentro
  de la factory del mock). `get: () => (props) => <div/>` crea un TIPO nuevo por acceso y
  React desmonta/remonta TODO el subárbol en cada re-render → los tests que comparan
  identidad de nodos fallan de forma confusa (sucedió y se corrigió).
- `jsdom` no implementa `Element.scrollTo` ni `scrollIntoView`: los guards de método son
  obligatorios en efectos (patrón del repo).
- El diálogo de confirmación diaria de tasas es ASYNC y puede reaparecer al (re)abrir el
  carrito; en E2E se descarta manualmente antes de cada fase (patrón POS-009). Un
  `addLocatorHandler` sobre él entra en bucle en este escenario — no usarlo aquí.

## Bitácora de sesiones

### 2026-12-04 (sesión 1 — misión completa)
- Fase 1 (contexto): repo re-clonado (main @ 8c75ca80b; #1784/#1785/#1786 fusionados).
  PR #1787 (PILOT-004 vales de salida) ABIERTO de otra sesión — no se tocó.
- Fase 2 (diagnóstico): cadena Express completa trazada (Cobrar→showConfirm→
  POSPortalModal→handleConfirmSale→startCheckout→/api/pos/checkout). Comparación con el
  carrito: POSView renderiza los modales del checkout aplazado, Express no. Bug de
  stacking reproducido con spec de diagnóstico desechable + screenshot (probe
  elementFromPoint falso). Causa raíz documentada arriba.
- Fase 3 (fix): portal al host canónico + modales del checkout aplazado + extracción de
  POSRateWarningModal (origen común) + distribución natural del carrito.
- Fase 4 (verificación): re-run del diagnóstico → probe TRUE (top element = input del
  propio diálogo). E2E-POS-020 PASADO en local contra BD aislada (venta real: stock −1,
  transactions.status=completed, total exacto; higiene net-zero). Evidencias visuales
  (9 capturas, light dark del sistema) en `download/evidencia-cajero-express/` (fuera del
  repo): carrito 1 producto desktop/móvil, muchos productos con scroll, tab Pago, Express
  desktop/móvil y modal de confirmación visible.
- Fase 5 (calidad): tsc 0 · eslint 0 errores · vitest componentes 1368 ✓ · lib 1614 ✓ ·
  hooks 299 ✓ · diff sin secretos (0 coincidencias). Specs de diagnóstico eliminados
  antes del commit (nunca se fusionan).
- Fase 6 (entrega): worklog raíz + este archivo; rama `fix/cajero-express-cobrar-carrito-20261204`;
  **PR #1789** con declaración CP-BRA-001 (reglas PRESERVADAS, sin cambios de reglas).
- Fase 7 (certificación CI sobre `53b49553b`): **8/8 checks success** — Vercel Preview
  Comments · Allowlist Review · **E2E Aislado (project)** (incluye E2E-POS-020) · UI
  Supabase Direct Access Gate · Security Audit · TypeScript Security Checks · Unit &
  Integration Tests · TypeCheck+Lint+Unit+Build. `mergeable_state: clean`. Escaneo de
  secretos en el diff: 0 coincidencias (github_pat_/sb_secret_/sbp_/sb_publishable_/eyJ).
- Pendiente para el propietario: revisar el PR #1789 y fusionar cuando lo decida
  (despliegue Vercel automático post-merge).
