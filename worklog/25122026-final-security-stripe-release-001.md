# 25122026 — FINAL SECURITY, STRIPE RELIABILITY & RELEASE CLOSURE 001

**Misión:** ADNEGOCIO-FINAL-SECURITY-STRIPE-RELEASE-001
**Clon aislado:** `/home/z/my-project/work/adne-final/repo` (clon fresco de `Nardian90/Costpro`; credenciales vía `GIT_ASKPASS` efímero — el PAT nunca entra en `.git/config`)
**Reglas respetadas:** checkout principal R36 intocado · main sin commits directos · producción (`wthkddeleylijmonclxg`) sin una sola consulta de escritura (verificado además por el guard CP-INFRA-019 en los escritores de `scripts/r20/`) · CostproE2E solo con `assertIsolatedDb()` + `assertNotProduction()` · sin relajación de R-20/RLS/whitelist · `tenants`/`system_metrics` siguen UNKNOWN (decisión del propietario pendiente).

## 1. Preflight real (API GitHub, 2026-12-24/25)

| Elemento | Estado medido |
|---|---|
| `main` | `4d2fb7b566…` (merge de #1901 por el propietario, 16:50:07Z) |
| PR #1901 | FUSIONADO (merge `4d2fb7b566`); P2 post-fusión sobre `validate-r20.mjs` → corregido en **PR #1911** |
| PR #1904 | ABIERTO, head `aa0231a78` → **585773979** tras integrar main + resolver 2 P2 de ronda 5 |
| PR #1905 | ABIERTO, head `2f5c59e6e` → **df72f6f39** tras completar la matriz de firma |
| PR #1908 | ABIERTO, head `13ecbbf19` → **9def191df** tras resolver P2-A+P2-B de ronda 5 |
| R-38 | workflows de main y de TODAS las ramas con `runner_id=0`, 0 pasos ejecutados, 6-8 s, `failure` — clasificado INFRAESTRUCTURA (ver §8) |

## 2. PR #1911 — P2 post-fusión de #1901 (validador R-20)

**Hallazgo** (Codex 2026-12-24 16:42Z, `9818a148`): «Require PRE-0 success before adopting the loose baseline» — si el ALTER de PRE-0 devolvía HTTP no exitoso, el fallo solo se registraba con `check()` y la corrida continuaba; con una re-lectura transitoria nula el baseline se fijaba a `LOOSE_DEF` sin recuperación confirmada y la limpieza del `finally` reemplazaba la forma original reconocida.

**Corrección** (HEAD `5edd75477b` → con el P1 de la revisión resuelto: **`a86504834`**):
- `if (!restored)` → check FAIL + ABORT inmediato preservando el baseline verificado; la adopción de `LOOSE_DEF` queda estructuralmente inalcanzable sin ALTER 2xx.
- Lectura nula tras ALTER CONFIRMADO → baseline por confirmación DDL; forma inesperada → abort con análisis manual.
- `finally`: `readDef()=null` → `CLEANUP-1 UNVERIFIED` (jamás «ya en su estado inicial»).
- Failpoints `pre0-alter-non2xx`/`pre0-reread-null` + utilidad `deviate-constraint-for-pre0-tests.mjs` (anti-drift).
- **P1 de la revisión Codex (18:39Z): guard `assert-not-production` ausente** → doble guard en AMBOS escritores (`assertNotProduction({mode:'write',projectRef})` + `assertIsolatedDb`), test estático 33/33.

**Evidencia (CostproE2E real):** T1 curación 44/0 · T2 HTTP 503 → exit 1 + forma ENDURECIDA preservada (lectura externa) · T3 re-lectura nula → exit 1 + LAXA coherente · T4 limpia 43/0 · 3 failpoints de regresión exit 1 + CLEANUP OK · T-GUARD-1 ref de producción → ambos scripts abortan ANTES de cualquier HTTP · T-GUARD-2/T7 con guard: 43/0 y 44/0, BD restaurada LAXA · higiene 0 filas · risk-scan `--probe R-20` `risk_still_open=false` · Vitest 33/33 · ESLint 0 · tsc limpio.

## 3. PR #1904 — R-27: dos P2 de ronda 5 sobre la sonda

**P2-A «Ignore quoted text when detecting an auth rejection»:** `console.warn('return { status: 401 }')` contaba como rechazo. **Corrección estructural (no más regex):** léxico mínimo de dos vistas de la misma longitud — `inert` (comentarios y contenido de cadenas neutralizados; TODO análisis estructural) y `readable` (cadenas intactas; solo VALORES anclados a posiciones estructurales). La derivación default-false se busca en readable exigiendo posición ejecutable en inert.

**P2-B «Treat explicit-false conditions as disabled realtime branches»:** `isDisabledBranch` reconoce `!var`, `var === false` y `var !== true` como rama deshabilitada; attach dentro → ROJA.

**Evidencia (HEAD `585773979`, tras merge normal de main — conflictos resueltos preservando AMBOS lados: sondas R-27 + R-20, registro v2.39 con R-20 → SOLVED post-fusión):** antes/después contra fixtures — la sonda pre-fix daba VERDE en ambos defectos; la corregida los detecta. **Fixtures 24/24** (9 nuevos: L/M/M2/L2/N/N2/N3/N4/N5). Repo real VERDE. risk-scan completo: 24 checks (5 rojos = riesgos OPEN históricos sin cambio). ESLint 0 · tsc limpio. Hilos P2-A/P2-B resueltos con respuesta detallada.

## 4. PR #1905 — Stripe SDK, firma y errores

**Dependencia verificada** (HEAD `2f5c59e6e` → **`df72f6f39`**): `stripe@^23.4.0` en `dependencies` (no devDeps, no transitivo) + `stripe@23.4.0` en bun.lock; `bun install --frozen-lockfile` limpio instala el paquete exacto; sin rutas dependiendo de un `require('stripe')` no resuelto.

**Matriz de firma/config completa (SDK real, secrets sintéticos):** 1 firma válida · 2 inválida · 3 payload alterado · **3b timestamp caducado (nuevo: t fuera de tolerancia 300 s → null — replay con firma genuina rechazado)** · 5/6 configuración ausente (fail-closed explícito) · **6b cabecera malformada (nuevo: el SDK no puede construir → null sin excepción propagada)** · 7 evento duplicado · 8 fallo de efectos → 500 sin éxito falso · 9 fallo de auditoría visible y estructurado · **8 (nuevo) dependencia no transitiva**. Suite 23/23 (11 firma + 12 ruta). Comportamientos preservados (guard de idempotencia por estado, PGRST116, profiles.plan). ESLint 0 · tsc limpio. 0 secretos reales en el delta.

## 5. PR #1908 — inbox: dos P2 de ronda 5 (diseño-only)

**P2-A «Preserve the event-specific plan during recovery»** (HEAD `13ecbbf19` → **`9def191df`**): semántica de plan EXPLÍCITA por evento — `normalized_inputs()`: checkout/deleted → `plan` (SET: comprado/free); `invoice.paid`/`subscription.updated` → `plan_resolution: 'PRESERVE_CURRENT'`; `receive()` EXIGE inputs (default `pro` ELIMINADO); resolución DENTRO de la transacción leyendo el estado local; sin estado local → `SKIPPED_NO_TENANT`. **S19a-e** con caída y recuperación: renovación ENTERPRISE no se degrada (defecto exacto), renovación PRO, actualización conserva plan, eliminación → free, sin tenant → sin plan inventado. S11 reforzado (anti-regresión + preservación + no-resurrección F8). Matriz evento→inputs→efectos→resultado añadida al informe (§6.1) + §4.1/§10 actualizados.

**P2-B «Fail the crash-safety script on unexpected rows»:** `crash_sqlite_test.py` con aserciones DURAS (fila no confirmada NO sobrevive; confirmada durable; resultado EXACTO `[('y',2)]`) + exit != 0 ante cualquier incumplimiento + **pruebas negativas** (`SIM_INBOX_CRASH_NEGATIVE=rollback|durable` + `--self-test` que exige que ambos modos fallen por el AssertionError correcto).

**Validación:** simulación **16/16** en TRES modos — fork, spawn forzado y desde directorio EXTERNO al repositorio; evidencia regenerada repo-relativa; limitación declarada intacta (SQLite ≠ PostgreSQL). Hilos resueltos con respuesta detallada. **Sigue siendo exclusivamente documental: sin tablas, migraciones ni cambios de producción.**

## 6. Integraciones de main (merge normal, sin rebase)

- `fix/risk-27-20261223`: main `4d2fb7b566` integrado (merge `583382940`); conflictos en RISK-REGISTER.md/risk-register.json/risk-scan.mjs/engineering-control-model.json resueltos combinando ambos lados; R-20 → SOLVED (fusión por el propietario) con movimiento post-merge documentado.
- `#1905`/`#1908`: ya estaban sobre main vigente (`mergeable=true` al preflight).

## 7. Revisiones Codex solicitadas (sobre el SHA exacto)

| PR | HEAD definitivo | Solicitud |
|---|---|---|
| #1911 | `a86504834` | 18:34Z (5edd754) + re-solicitud tras resolver el P1 del guard (18:39Z→19:0xZ) |
| #1904 | `585773979` | hilos P2-A/P2-B resueltos + @codex review |
| #1905 | `df72f6f39` | @codex review (la revisión limpia previa era sobre `42c3e84c8` — no certifica el código nuevo) |
| #1908 | `9def191df` | hilos P2-A/P2-B resueltos + @codex review |

## 8. R-38 — clasificación de los fallos de CI (infraestructura, no código)

**Muestra (solo lectura, sin re-ejecuciones masivas):** runs de main (`51628426294` SQL Security Gate, `51628426287` Security CI Gate, `51628426168` Test Coverage, `51628426213` CI — head `4d2fb7b566`) + programado `51642576050` + 12 runs de las 4 ramas de PR (incluida la rama docs-only de #1908 y la del validador #1911). **Todos** con la misma firma: `runner_id=0`, **CERO pasos ejecutados**, 6-8 s, `failure`; endpoint de logs → redirección sin contenido (logs nunca generados).

**Clasificación: INFRAESTRUCTURA de Actions (condición de cuenta/plataforma), no código:**
1. Cero pasos + runner_id=0 ⇒ el job NUNCA llegó a un runner: fallo de aprovisionamiento/arranque, antes de cualquier checkout.
2. La rama docs-only de #1908 (solo .md/.py) «falla» TypeCheck idénticamente — imposible que un diff documental rompa CI antes de ejecutar checkout.
3. Workflows programados sin cambios de código fallan igual.
4. Firma idéntica continua desde 2026-12-20 23:59Z (registro R-38: 15+ runs en 5 días) mientras el mismo YAML corrió VERDE en PRs a las 22:56Z del 12-20.
5. main solo contiene código ya validado y fusionado.

**Disciplina respetada:** sin re-ejecuciones masivas ni workflows repetidos sin motivo; nada marcado como verde; el canal de verificación operativo fue la validación local + CostproE2E aislada (toda la evidencia de esta misión). **Decisión del propietario pendiente** (Settings→Actions: billing/spending limit/minutos; status.github.com) — bloquea la señal de CI en GitHub, no la corrección local.

## 9. Qué es diseño y qué es producto (límites explícitos)

- **Implementado (producto):** webhook con firma real verificada + tratamiento de errores sin éxitos falsos (#1905); validador R-20 endurecido (#1911); sonda R-27 con análisis léxico real (#1904).
- **SOLO diseño/simulación (#1908):** inbox duradero `billing_webhook_events`, claim/lease/idempotencia transaccional concurrente, idempotencia persistente. NO hay tabla, NO hay procesador, NO hay migración. La idempotencia real requiere misión de implementación independiente (diseño aprobado + migración revisada + pruebas PostgreSQL en CostproE2E).
- `audit_logs.metadata->>stripe_event_id` NO es un inbox duradero (limitación conocida de #1905, documentada).
- `tenants` y `system_metrics` siguen UNKNOWN — sin clasificación GLOBAL por conveniencia; decisión del propietario.

## 10. Estado de fusión y siguiente paso

Criterios de puerta verificados localmente (pruebas + ESLint + tsc + seguridad + diff sin secretos). Las 4 ramas están `mergeable=true` con revisiones Codex solicitadas sobre los HEADs exactos; la fusión secuencial (#1904 → #1905 → #1908 → #1911 o según llegada de revisiones limpias) queda condicionada a revisión limpia de Codex sobre cada SHA — ver §Entrega final de la misión. La BD aislada CostproE2E quedó restaurada a su forma LAXA canónica con cero residuos.
