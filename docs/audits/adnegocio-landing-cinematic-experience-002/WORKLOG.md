# ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-002 — Informe de reparación

**Misión:** ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-002 (PR REPAIR, CI RECOVERY & VISUAL VERIFICATION)
**Fecha:** 2026-12-15 · **Rama:** `feat/landing-cinematic-20261215` · **PR:** #1848 (abierto, sin merge)
**HEAD inicial:** `af5eff89a` (implementación visual aprobada de la misión 001 — INTACTA)
**HEAD de reparación:** `f643063c`

---

## 1. Errores introducidos por la misión (corregidos)

| Error | Ubicación | Causa raíz | Corrección |
|---|---|---|---|
| `TS2304: Cannot find name 'vi'` (único error de `tsc --noEmit`) | `src/__tests__/components/landing-cinematic-splash.test.tsx(72,26)` | La línea 72 usa `vi.fn()` pero el import de la línea 1 no incluía `vi` | Import corregido siguiendo el patrón canónico del proyecto (`import { describe, it, expect, vi, … } from 'vitest'` — mismo patrón de las 8+ suites revisadas). Cambio de 1 línea; sin declaraciones globales. |

Este único error era el causante FATAL de los tres fallos del PR original (verificado en logs):

1. **Check `TypeCheck + Lint + Unit Tests + Build`** → fallaba en el paso `bunx tsc --noEmit` (job 152299418228: «1 error», no llegó a lint/build).
2. **Build del E2E aislado** → `bun run build` abortaba con `Failed to type check.` (log del run 49473507039) — Next.js type-checkea todo el proyecto, incluido `src/__tests__`.
3. **Preview de Vercel** → mismo fallo fatal (events del deployment `dpl_GC7zPDjiei56EaWpcEWTJC8V4uvz`: `error TS2304 … Failed to type check.`, `Command "bun run build" exited with 1`).

## 2. Errores preexistentes en main (NO regresiones — documentados como bloqueos independientes)

1. **`Warning: Module not found: Can't resolve 'stripe'`** (`src/lib/billing/stripe.ts:26` y `:120`).
   - `stripe` **nunca** fue dependencia: no está en `package.json` de main ni de la rama, ni en `bun.lock`, ni aparece en el historial (`git log -S'"stripe"' -- package.json` = 0 commits).
   - Es un SDK **opcional por diseño**: stub de tipos en `src/types/stripe.d.ts` + `import('stripe')`/`require('stripe')` solo si `STRIPE_SECRET_KEY` está definida («Dynamic import — stripe SDK is optional. If not installed, billing disabled»).
   - **Prueba de no-fatalidad**: el run E2E VERDE del PR #1850 de hoy (49491417866, 08:08 UTC) contiene exactamente los mismos warnings en stripe.ts:26/120 y el build terminó con éxito («Finalizing page optimization», conclusion success).
   - **Regla de alcance respetada**: 0 cambios en billing/Stripe/WhatsApp. Si el propietario quiere eliminar los warnings, la corrección (instalar `stripe` como devDependency o configurar el fallback del bundler) debe hacerse en misión independiente.
2. **Fallos E2E documentados en la misión 001** (pager 3.1 y 4; landing-page test 2): no re-ejecutados aquí porque el smoke de esta misión replica la batería de 001; siguen abiertos como deuda preexistente (§8 del informe 001).
3. **OOM del build completo en contenedores locales** (2 vCPU / ~4 GB): reproducido en worktree limpio de `main` (`/tmp/costpro-main`, exit 137) y en la rama — **comportamiento idéntico en ambos**, coincide con lo documentado en `docs/audits/COSTPRO-PERFORMANCE-AUDIT.md` §4.2 («build completo local OOM… se usó build selectivo… el build completo pasa en CI/Vercel»). Build selectivo del shell usado localmente (exit 0); el build completo se valida en CI (ver §5).

## 3. Problemas de infraestructura

1. **Deployment Protection (SSO) del preview**: el proyecto Vercel tiene `ssoProtection: all_except_custom_domains` y sin bypass de automatización — el preview no es accesible sin sesión del propietario (precedente documentado en la auditoría de rendimiento §4.2). El deployment del commit reparado está **completado con éxito** (HTTP 302 → login SSO = acceso controlado, no fallo de build). La verificación visual se ejecutó sobre el MISMO commit corriendo build de producción local (§6) y el E2E de CI valida el commit íntegro.
2. **Cancelación externa del run E2E** (`49572320686`, intento 1): cancelado a los 86 s mientras estaba en cola (ningún job inició) durante congestión de CI (PRs `fix/risk-12` y `docs/responsive-fichas-costo-tab` compartían la cola del grupo `e2e-isolated`). Re-lanzado (`rerun` HTTP 201, attempt 2). Sin relación con el código del PR.
3. **BD aislada E2E con residuos huérfanos**: entidades de un run anterior cuyo context file se perdió al reciclar el sandbox (pilotos con sufijo de run `E2E-20261215-4E4409` + usuarios de run). Limpieza exclusivamente con las funciones sanitizadas de `e2e/fixtures/hard-cleanup.ts` (guardas de protegidos) → **net zero verificado**. Además se observó interferencia temporal con un run de CI concurrente (provisión/teardown de SU run: tiendas 0→2→0); la higiene final quedó en PASS.
4. **Dev server on-demand recarga lenta bajo carga**: `page.reload()` a 1440px excedía el timeout de 60 s tras 4 contextos previos (artefacto PREEXISTENTE: la evidencia commiteada de 001 contiene el mismo fallo en su JSON). Sonda dedicada (`scripts/probe-reload-1440.mjs`) midió 10.7 s de DCL en aislado y confirmó la funcionalidad (splash OMITIDO tras recarga ✓). El validador -002 amplía ese timeout a 120 s (misma aserción, margen para contenedores pequeños).

## 4. Correcciones realizadas (archivos)

| Archivo | Cambio |
|---|---|
| `src/__tests__/components/landing-cinematic-splash.test.tsx` | +`vi` en el import de vitest (fix TS2304). Único cambio de código. |
| `scripts/landing-cinematic-validate-002.mjs` | Nuevo: revalidación Fase 7 (misma batería que el validador 001; salida al expediente -002; timeout de recarga 120 s). |
| `scripts/probe-reload-1440.mjs` | Nuevo: sonda de diagnóstico del timeout de recarga. |
| `e2e/scripts/cleanup-cinematic-preexisting-residues.ts` | Nuevo: barrido de residuos E2E huérfanos vía funciones sanitizadas de `hard-cleanup.ts`. |
| `e2e/scripts/list-cinematic-residues.ts` | Nuevo: listado de solo lectura de residuos. |
| `docs/audits/adnegocio-landing-cinematic-experience-002/` | Este informe + evidencias visuales actualizadas. |

La implementación visual de la misión 001 (AdnSplash, AdnHeroStage, 6 capas WebP, CSS cinematográfico) **no fue alterada** — el diff de reparación no toca ningún componente de producto.

## 5. Checks de CI del commit de reparación (`f643063c`)

| Check | Antes (`af5eff89a`) | Después (`f643063c`) |
|---|---|---|
| TypeCheck + Lint + Unit Tests + Build | ❌ failure (TS2304) | ✅ **success** |
| Unit & Integration Tests | ✅ | ✅ |
| TypeScript Security Checks | ✅ | ✅ |
| Security CI Gate / Security Audit | ✅ | ✅ |
| Allowlist Review | ✅ | ✅ |
| UI Supabase Direct Access Gate | ✅ | ✅ |
| Test Coverage | ✅ | ✅ |
| E2E Aislado (project) | ❌ failure (build) | ✅ **success** (252/252) — attempt 1 cancelado externamente en cola (§3.2); attempt 2 con 1 fallo transitorio de rate-limit HTTP 429 en `E2E-TAX-006` (`POST /api/pos/checkout`, ajeno al PR — 251/252); attempt 3 **verde completo** |
| Vercel (preview) | ❌ failure | ✅ **success** — `https://costpro-nlroewblg-nardian90s-projects.vercel.app` |

## 6. Verificación local completa (mismo commit, build de producción selectivo + PM2)

| Comprobación | Resultado |
|---|---|
| `tsc --noEmit` | **0 errores** |
| ESLint (repo completo) | **0 errores**, 0 warnings nuevos (los 3 de LandingPage.tsx existen en main, líneas 744/977/1003) |
| Test unitario del splash | **4/4 ✓** |
| Contratos del landing (4 suites) | **64/64 ✓** (idéntico al baseline) |
| E2E `landing-first-view` (13 tests, 11 en core) | **11/11 ✓** (tras calentar el dev server on-demand; los fallos del primer batch fueron compilación en frío) |
| E2E `landing-pager` 3.2–3.5 | **4/4 ✓** |
| Build de producción completo | OOM local (limitación preexistente del contenedor, §2.3); **selectivo del shell: exit 0**; build completo validado por CI ✅ |
| Validación 5 viewports (360/390/768/1024/1440) | **APROBADO** — splash 1ª visita, omitido en recarga de sesión, stage presente, CTAs visibles, **sin overflow horizontal**, scroll al final |
| Reduced-motion | ✓ sin splash, composición estática completa |
| Splash saltable + no bloquea navegación | ✓ tecla Escape cierra y emite `adn-splash-done`; nav interactiva desde el primer frame (visible en capturas) |
| Errores de consola | **0** (filtro grave; warnings de librerías preexistentes excluidos como en 001) |
| Higiene BD aislada | **net zero PASS** (tras limpiar huérfanos preexistentes con `hard-cleanup`) |

## 7. Verificación visual (evidencias `evidencias/fase7-reparacion/`)

- Splash numérico en vuelo: 1440 (`100`, fin de conteo) y 390 (`038`, mid-conteo) — gradiente neón, hairline, label mono, **nav visible e interactiva**.
- Hero 1440: escena multicapa completa (arcos de fondo, polvo de luz, núcleo 3D con N de cristal, obsidiana de primer plano con rim-light), kicker y CTAs legibles.
- Hero 390: composición 2D del fallback móvil — N de cristal legible con drop-shadow neón, pedestal, buen target táctil, sin overflow.
- 27 capturas (splash/hero/mid/end/recarga × 5 viewports + reduced-motion) + `validacion-fase7-reparacion.json`.
- El preview SSO requiere sesión del propietario para revisión humana directa (§3.1); el deployment está operativo y el commit verificado por E2E de CI.

## 8. Estado de la entrega

- PR #1848 **abierto**, con la implementación visual aprobada íntegra + el fix de 1 línea + tooling de verificación.
- Sin merge, sin despliegue productivo, sin cambios en auth/permisos/BD/contratos/reglas de negocio (CP-BRA-001: sin reglas afectadas).
- Bloqueos externos pendientes de decisión del propietario: warnings de `stripe` (§2.1), SSO del preview (§3.1).

---

## 9. CIERRE POST-MERGE (ADNEGOCIO-LANDING-CINEMATIC-POLISH-003 · 2026-12-16)

El PR #1848 fue **fusionado** (merge commit `9831b53`, 2026-12-15). Tras el merge, la misión
ADNEGOCIO-LANDING-CINEMATIC-POLISH-003 ha **retirado del repositorio** las dos herramientas
auxiliares temporales que esta misión había incorporado (tabla §4):

- `e2e/scripts/cleanup-cinematic-preexisting-residues.ts`
- `e2e/scripts/list-cinematic-residues.ts`

**Motivo del retiro:** eran utilidades de un solo uso para la higiene de la BD aislada durante
la reparación. El script de limpieza ejecuta eliminaciones físicas con `SUPABASE_SERVICE_ROLE_KEY`
y **no verifica por sí mismo** que el proyecto configurado sea el entorno E2E aislado (la salvaguarda
quedaba en manos del operador). Con la limpieza completada y verificada (§3.3, net zero), no deben
permanecer en el repositorio: el riesgo de ejecución contra producción pesa más que su valor residual.
La vía canónica para futuras limpiezas sigue siendo `e2e/fixtures/hard-cleanup.ts` (con guardas de
protegidos) invocada bajo la receta documentada de BD aislada.

**Registros conservados intactos:** la tabla §4 y este documento se mantienen como evidencia
histórica de lo que se hizo en su momento (incluidas las referencias a ambos scripts); únicamente
se añade esta sección de cierre. No se ejecutó ningún script durante el retiro y no se tocó
`hard-cleanup.ts` ni `protected-resources.ts`.
