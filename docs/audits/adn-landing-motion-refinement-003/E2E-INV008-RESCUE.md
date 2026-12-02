# RESCATE E2E — FLAKE INV-008 (carrera del banner GDPR) · 2026-12-02

Resolución del fallo E2E que mantenía en rojo el check «E2E Aislado
(CostproE2E)» de este PR (runs CI 512/513/516) y de otros PRs ajenos.

## 1. Síntoma

`E2E-INV-008 (P1) — vista inventario muestra stock y el modal de ajuste lo
actualiza`: tras pulsar Confirmar en el modal de ajuste, el modal no se
cerraba — `expect(locator('[aria-label="Confirmar ajuste de inventario"]'))
.toHaveCount(0, { timeout: 30_000 })` con `64 × locator resolved to 1
element`. Duración total del test en los 3 fallos: 33.1 / 33.9 / 36.2 s
(≈3-6 s de flujo + 30 s exactos del timeout). 84/85 tests verdes en cada
run; el guard de higiene (users=22-24) es advisory documentado.

## 2. Hipótesis descartadas (con evidencia)

| Hipótesis | Descarte |
| --- | --- |
| Regresión del PR #1776 | El mismo test falló en runs de PRs ajenos (512/516 = cp-arch-data-gate-ci-001) y el PR solo toca landing |
| 429 rate-limit de `/api/inventory/adjust` | La UI moderna llama la RPC `perform_inventory_adjustment` DIRECTO a Supabase (browser → REST), no la ruta legacy |
| Conflicto de versión (409) | La vía UI no envía `version` |
| TZ/backdating (ERR_FUTURE/BACKDATED) | Cliente y servidor computan el mismo día de negocio Habana; validado en RPC `validate_operation_date` |
| 401-blip server-side (SEC-TS-10) | La RPC del browser no pasa por `getServerSession` del servidor |
| Interferencia entre runs E2E | Concurrencia global serializada (group `e2e-isolated`, cancel-in-progress false) |
| Contaminación de datos / adjacency (fin011, fc-template, cpfin) | Reproducción local por bisección: 3/3 verdes con los prefijos de CI |
| Falta de reproducibilidad local | Probe instrumentado en CI (rama desechable + `workflow_dispatch`) también verde — el fallo es intermitente (~30-50 % en su ventana) |

## 3. Causa raíz

**Carrera del banner de consentimiento de cookies contra el click del
footer del modal.**

- `CookieConsent` (fixed, bottom-0, z-50, tarjeta `pointer-events-auto`)
  monta de forma ASÍNCRONA: `visible=false` hasta que el `useEffect`
  dispara `CONSENT_INIT_EVENT` → `shouldShowConsentBanner()` — el instante
  depende de cuándo hidrata el shell (CPU-contendido en el runner de CI:
  servidor + Chromium en 2 vCPU).
- El modal de ajuste es también `fixed inset-0 z-50`; su footer queda en la
  zona inferior del viewport (1280×720), solapada por la tarjeta del banner.
- El spec INV-008 inyectaba la sesión con un bloque `addInitScript` heredado
  que NO pre-siembra `costpro_cookie_consent` (predates al helper canónico
  SEC-TS-10 `injectSession`, que sí lo hace) y despachaba el banner con un
  chequeo ÚNICO `isVisible()` + `click().catch(()=>{})` + 300 ms — ventana
  en la que el banner puede montar DESPUÉS del chequeo.
- El click final usaba `force: true`, que SALTA la verificación de
  interceptación de Playwright: si el banner ya está encima, el click real
  cae en la tarjeta del banner, el `onClick` de Confirmar nunca corre, no
  hay RPC, ni toast, ni spinner → modal abierto → timeout de 30 s.
- Los propios specs documentaban la interceptación («intercepta el click
  del footer del modal» en INV-008; «subtree intercepts pointer events
  ×132 — hallazgo local 2026-10-22» en POS-009), pero nunca migraron al
  helper canónico. `cpfin-reconciliation-tab` sí fue migrado (auditoría PR
  #1768, 2026-12-01) y no registra este flake.

Evidencia clave de la medición (probe CI verde): RPC
`perform_inventory_adjustment` → 200 `{"success": true, "new_stock": 37}`
en <1 s, toast «Inventario ajustado correctamente», modal cerrado en t+1 s —
el camino sano es limpio y el fallo ocurre ANTES de la RPC (click muerto).

## 4. Reparación (commit 25b046415)

Migración de los pasos de ARRANQUE (no de la lógica bajo prueba) al helper
canónico, en ambos specs del smoke set con el patrón heredado:

- `e2e/flows/inventory-integrity.spec.ts` (INV-008): bloque
  `addInitScript` heredado → `injectSession(page, admin)` (pre-siembra el
  consentimiento → el banner NUNCA renderiza; además usa el
  `refresh_token` REAL de signIn, no `'mock-refresh'`). Chequeo único del
  banner → `dismissCookieConsent(page)` (espera `hidden`; no-op con la
  siembra; defensa en profundidad).
- `e2e/flows/pos-checkout.spec.ts` (POS-009): mismas dos sustituciones
  (mismo defecto latente, mismo hallazgo local del 2026-10-22).

La intención de ambos tests queda intacta: mismas aserciones de negocio
(stock 37 en BD, movimiento +7, flujo completo de venta), sin skips/only,
sin retries añadidos, sin debilitar controles.

## 5. Validación

- Local contra BD aislada (CostproE2E): archivos completos
  `inventory-integrity` + `pos-checkout` → **31/31 PASSED** (7.3 m).
- CI (head 25b046415): **E2E Aislado (CostproE2E) run 520 — SUCCESS**
  (85/85, cero fallos).
- Nota de estabilidad: la reparación elimina la ventana estructural de la
  carrera (el banner ya no puede montarse); el patrón está certificado en
  producción de CI por cpfin desde el 2026-12-01.

## 6. Deuda relacionada (fuera del smoke set, documentada)

Los specs no incluidos en el filtro E2E de CI que conservan la inyección
heredada (`catalog-storefront`, `services-item-type`, `pos-peritem-cert`,
`roles-permissions` — este último ya usa el refresh token real) podrían
heredar el mismo flake si se incorporan al smoke set; recomendación:
migrarlos a `injectSession` cuando se les dé de alta en CI.

## 7. Gate CP-BRA-001 (declaración del PR)

El push del fix amplió el diff computado (dos-puntos sobre checkout de
merge-commit), que arrastra los archivos de dominio crítico ya fusionados
por el PR #1775 (`ci-gate-allowlist.json`,
`scripts/lib/writers.manifest.json`). La sección del PR fue actualizada
declarando **SYS-002** (mismo criterio con que #1775 certificó esos
mismos archivos). Los cambios propios de este PR no alteran reglas de
negocio.
