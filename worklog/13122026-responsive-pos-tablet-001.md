# Worklog — 13/12/2026 — ADNEGOCIO-RESPONSIVE-POS-TABLET-001

**Misión:** Primer piloto responsive del POS (legibilidad de tiles en tablet 768–1023px), seleccionado como piloto único por el diagnóstico `ADNEGOCIO-RESPONSIVE-DIAGNOSTIC-001` (PR #1831 fusionado). **PR abierto sin fusionar, a la espera de revisión y autorización expresa del propietario.**

## 1. Entorno

- Rama `fix/responsive-pos-tablet-001-20261213` desde `origin/main` `1a3c9c8503253d5486a7e1f6b52768cf5419c3f0` (post-merge del diagnóstico); worktree propio; el checkout principal ajeno no fue tocado.
- Sesión visual autenticada por **login real por UI** contra la **BD aislada CostproE2E** (run `RSPD2-LV8NW0`: admin + tienda con la **misma semilla de 12 productos del diagnóstico** vía API real, categoría «Diagnóstico» + lote «Volumen» de 65 para ejercitar el grid virtualizado >60). Producción nunca conectada.
- Servidor local en modo dev (PM2 + `server.ts`) con `.env.e2e-run` (técnica de alias del CI); restaurado al `.env` principal al cierre con health 200.

## 2. Problema (confirmado por medición ANTES)

- A 768px el grid convencional (`md:grid-cols-3` ignorando el sidebar de 256px) dejaba tiles de **138px**: 12/12 nombres truncados y **12/12 precios físicamente cortados** (p. ej. «AM… / $7,4…»). El grid virtualizado (`useGridColumnCount`, >60 productos) además **no renderizaba columnas** (ninguna regla CSS consumía `data-columns`): filas a 1 columna a todo lo ancho. Ambos grids inconsistentes entre sí (3 vs 1).

## 3. Solución aplicada (2 archivos autorizados, sin dependencias, sin `!important`)

1. `POSView.tsx` (1 línea de clases): `grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4` → `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4`.
2. `VirtualizedProductGrid.tsx`:
   - `useGridColumnCount()` alineado a los mismos tramos: `<640 → 1`, `640–1023 → 2`, `1024–1279 → 3`, `≥1280 → 4`.
   - Plantilla explícita `gridTemplateColumns: repeat(${columns}, minmax(0,1fr))` en la fila virtualizada (fix mínimo para que el virtualizado respete el mismo nº de columnas que el convencional).

`ProductCard`, `POSTableView`, `POSCart`, cobro, gateways, servicios, APIs y reglas de negocio: **sin tocar**.

## 4. Medición real (navegador, Playwright; matriz completa en la evidencia)

| Ancho | Antes cols/tile | Después cols/tile | Precio antes/después | Nombres trunc. después |
|---|---|---|---|---|
| 768 conv | 3 / **138px** | **2 / 219px** | cortado 12/12 → **0/12** | 12/12 (nombres >~17 car.; limitación de `ProductCard` protegido) |
| 1023 conv | 3 / 223px | 2 / **347px** | 0 → 0 | **0/12** |
| 1024 conv | 3 / 213px | 3 / 213px (banda lg, igual) | 0 → 0 | 12/12 (sin cambio — banda fuera del problema) |
| 768 virtual | 1 col real (462px) | **2 cols reales / 219px** | 0 → 0 | consistente con convencional |
| 1280 conv | 4 / 218px | 4 / 218px (igual) | 0 → 0 | 12/12 (sin cambio) |
| 360/390/430 | 1 col | 1 col (igual) | 0 → 0 | 0/12 |
| 640 / 767 | 2 / 283–347px | 2 / 283–347px (igual) | 0 → 0 | idem antes |
| 1366 / 1920 | 4 / 239–378px | 4 / 239–378px (igual) | 0 → 0 | 10/12 → sin cambio; 0/12 @1920 |
| 740×360 paisaje | 2 / 333px | 2 / 333px (igual) | 0 → 0 | — |

Límites verificados: 639/640/767/1023/1024/1279/1280/1536 — ambos grids con las **mismas cantidades de columnas** en cada anchura; `overflowX=0` en todas las mediciones; capturas antes/después (6 anchuras + paisaje + virtualizado @768) en `audit-evidence/responsive-pos-tablet-001-20261213/`.

## 5. Regresión funcional

- **Unit pertinentes (local)**: 50 archivos / **540 tests PASS** (POS, cart, transfers — incluye el test horario `transfers-gateway-routes`, verde fuera de la ventana 00:00–04:59 UTC).
- **Lint (local)**: 0 errores (1717 warnings = baseline de main).
- **E2E `pos-checkout` (local, BD aislada, fixtures oficiales)**: **24/24 PASS** + teardown net-zero (`Guardrail PASS — net delta = 0`).
- **TypeCheck y Build de producción**: el sandbox local (4 GB RAM) no puede ejecutarlos (OOM reproducible, misma limitación documentada por la misión de arquitectura); quedan cubiertos por el CI del PR (job `TypeCheck + Lint + Unit Tests + Build` — el mismo SHA base ya pasó build en CI durante la recuperación del PR #1831).
- Higiene: provisionado propio limpiado con herramientas oficiales (`hard-cleanup.ts` + RPC `e2e_hard_delete_*`) y residuo huérfano de la sesión del diagnóstico (2 tiendas `RSPD-L8C87M` no matcheadas por el guard) barrido; estado final **stores=0 users=0 PASS**.

## 6. Riesgos y reversión

- Densidad 3→2 columnas entre 768–1023px (mitigado: legibilidad de nombre/precio es el objetivo del piloto).
- El fix del virtualizado corrige un defecto preexistente (filas a 1 columna); comportamiento nuevo esperado: N columnas iguales al convencional.
- Nombres de producto largos (>~17 caracteres) siguen elipsizados a 768–1280px — rasgo de diseño de `ProductCard` (protegido); el nombre completo queda en `title` y a 1023px con 2 columnas ya se lee íntegro.
- **Reversión**: revert del commit único (solo clases CSS + hook + plantilla de grid; sin migraciones, sin estado, sin servicios).

## 7. Separación de misiones

- Sin commits a `main`; sin squash/rebase/force-push; sin intervenciones en checkouts ajenos; el PR #1832 (misión paralela R-07) no fue tocado ni sus runs E2E interferidos (se esperó a que la BD aislada quedara libre antes de medir y de ejecutar el E2E local).
- Cero escrituras en producción (`wthkddeleylijmonclxg`); cero cambios en RPC/RLS/migraciones; cero dependencias nuevas.
