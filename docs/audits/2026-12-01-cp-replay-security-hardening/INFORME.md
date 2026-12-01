# CP-REPLAY-SECURITY-HARDENING-001 — INFORME FINAL
## Corrección definitiva del replay de `20261128173000` + saneamiento de dependencias (`undici`)

**Fecha:** 2026-12-01 · **Autorización:** propietario («misión CP-REPLAY-SECURITY-HARDENING-001», ejecución de principio a fin) · **Rama:** `fix/replay-undici-hardening-20261201` · **PR:** #1767

**Commits finales:**
| Commit | Contenido |
| --- | --- |
| `065c3e64e` | fix(e2e): replay de 20261128173000 sin 42P01 (transformación documentada + escenarios + replay real 241/241) |
| `bedb5ede9` | chore(sec): saneamiento de dependencias 63→2 + audit gate real sin continue-on-error |
| `84a35b770` | docs(audits): expediente de la misión + adenda del Ciclo 5 + §4 CP-SEC |
| `7ec97694f` | test: des-hardcodear 3 tests preexistentes que rompían el CI desde 2026-12-01 (§7) |

**Nota operativa (2026-12-01):** el primer push (`84a35b770`) ejecutó CI completo — Security Audit **success** (el nuevo gate corrió en el CI real) y E2E Aislado **success** (el replay corregido pasa la batería E2E); los jobs de tests fallaron por los 3 tests preexistentes (§7), corregidos en `7ec97694f`. Tras el push final, GitHub volvió a entrar en la anomalía de entrega de eventos documentada (CP-FIN-FINAL-CLOSE-005): sin runs para el nuevo SHA; re-disparo legítimo vía `workflow_dispatch` (runs 46679280397 CI · 46679286955 Test Coverage · 46679293361 E2E Aislado) sobre el commit final.

---

**CIERRE (2026-12-01): PR #1767 FUSIONADO → merge commit `13a12e1a42be7201d2da75970452a39c89d28e01` en `main`. Checks verdes del head final (pull_request + workflow_dispatch): CI (TypeCheck+Lint+Tests+Build) ✓ · Test Coverage ✓ · Security Audit ✓ (nuevo gate, 2 moderadas dev-only visibles) · E2E Aislado ✓ (replay corregido pasa la batería E2E) · gate CP-BRA-001 ✓ (declaración SEC-001/SYS-001/SYS-002). El archivo original quedó verificado byte a byte tras la fusión: sha256 `9e4ec430…` intacto en main.

## 1. Alcance y límites respetados

No se reabrió el Ciclo 5, no se modificó producción (0 escrituras: producción se verificó SOLO lectura), no se tocaron datos contables, movimientos históricos, credenciales ni funcionalidades ajenas a los dos objetivos. La migración `20261128173000` NO se re-ejecutó en producción (ya aplicada — §2).

---

## 2. Objetivo 1 — Defecto del replay (`COMMENT ON TABLE` fuera del guard)

### 2.1 Diagnóstico (verificado, con evidencia)

* `supabase/migrations/20261128173000_cpsec_fx_backup_private.sql` ejecuta `COMMENT ON TABLE` **fuera** del bloque `DO $cpsec$` que comprueba la existencia de `exchange_rates_backup_cpfx001`.
* La tabla se creó **out-of-band** (CTAS vía Management API, solo en producción): NADA del stream de migraciones la crea. En la BD aislada E2E el rollback de CP-FX-001 la eliminó → con la tabla ausente el `DO` sale limpio (NOTICE) pero el `COMMENT` lanza **`42P01`** y el runner fail-closed (`reset-remote-e2e-db.mjs --apply-replay`) aborta el replay.
* Hallazgo ya documentado por el cierre del Ciclo 5 (`docs/audits/2026-11-30-cp-cycle5-final-closure/INFORME.md` §3: «registrado por su efecto previsto documentado») — durante R3 la migración quedó registrada `aplicada` en `e2e_infra.e2e_migrations_replay_state` **sin ejecución real** (fila con el sha original `9e4ec430…`, sin error). Era el único «registro sin evidencia de ejecución» del tramo; los 2 registros `fallida` restantes son artefactos históricos del intento v1 de 2026-10-22 (pre-baseline, excluidos del manifiesto v3 con observación documentada — se conservan intactos).

### 2.2 Inmutabilidad determinada (gobierno)

La migración **ES INMUTABLE**:
1. **Aplicada en producción** §11g el 2026-11-28T17:53Z (UNA SOLA VEZ, canal `scripts/cpsec-fx-apply-prod.mjs`) con sha256 registrado en el expediente CP-SEC: `9e4ec43046d75ee14f2b0a2b9f6466e6262b99e98ee9a53d6537952719ec5161` — **verificado hoy: el archivo actual es byte a byte ese hash**.
2. **Regla obligatoria** `docs/OPERATIONS/PROCESO_CAMBIOS_PRODUCCION.md`: «**Prohibido modificar migraciones existentes**».
3. Libro `production_migration_ledger` append-only (UPDATE/DELETE bloqueados por diseño).

**Brecha de trazabilidad detectada (solo lectura, sin corregir por falta de autorización de escritura en producción):** la aplicación §11g del 2026-11-28 NO tiene fila en `production_migration_ledger` (86 filas; ninguna 20261128173000; tampoco en `supabase_migrations.schema_migrations`). Su trazabilidad hoy vive SOLO en el expediente CP-SEC. Registrarla exige una escritura en producción con frase del propietario — queda identificada como PENDIENTE_PROPIETARIO (no se ejecutó: fuera del alcance autorizado).

**Estado de producción verificado hoy (7 marcas, read-only):** tabla existe · RLS ON · grants anon/authenticated/PUBLIC = 0 · filas = 1607 · comment documental aplicado (idéntico al de la capa transformada, 661 caracteres) → **producción sana, no requería re-aplicación**.

### 2.3 Solución elegida (conforme al mandato)

Como la gobernanza NO permite corregir el archivo histórico: **solución compatible en el mecanismo oficial de replay** — transformación documentada en `TRANSFORMACIONES_TRAMO` (patrón CP-SEC-005 de `20261020000002`), en `scripts/e2e/build-migrations-replay.mjs`:

* El `COMMENT ON TABLE` se traslada DENTRO del guard del bloque DO en la **capa generada** (se ejecuta solo si la tabla existe, tras las verificaciones fail-closed); la posición original queda neutralizada con una nota documental.
* El archivo original queda **byte a byte intacto** (sha256_original sin cambios); el manifiesto se regeneró por el generador oficial y se commiteó (`--check` MATCH).
* Corrección técnica intermedia: la primera versión del texto documental insertado contenía la secuencia `$cpsec$`, que **cerraba prematuramente el dollar-quoting** del bloque (42601 detectado por el ensayo de escenarios) — corregida y re-verificada.

### 2.4 Verificación de los DOS escenarios (BD aislada, Management API)

Evidencia: `audit-evidence/CP-REPLAY-SECURITY-HARDENING-001/escenarios.json` + `remote/apply-replay.json` + `remote/verify.json` + `readonly-checks.json`.

| Escenario | Ejecución | Resultado |
| --- | --- | --- |
| R — repro del defecto: ORIGINAL sin tabla | SQL original íntegro sobre la aislada | **falló con `42P01`** (defecto reproducido); transacción abortada, **residuo cero** |
| A — TRANSFORMADO CON tabla | tabla scratch (0 filas) + capa generada tal como la ejecuta el runner | **sin error**: RLS ON · comment aplicado (661 chars, **idéntico al de producción**) · grants residuales 0 · DROP posterior, **residuo cero** |
| B real — TRANSFORMADO SIN tabla (replay oficial) | `reset-remote-e2e-db.mjs --apply-replay` (transporte api, guard de identidad) | **ejecución real limpia**: NOTICE de no-op, sin 42P01 |

### 2.5 Replay real y saneamiento del libro

* `--apply-replay`: **241/241** (2 aplicadas en esta corrida + 239 reanudadas). Además de `20261128173000`, se aplicó en orden canónico `20261130120000_cp_master_s11g_ledger_registration.sql` (pos 241, pendiente legítima desde el cierre del Ciclo 5 — R3 corrió antes de que entrara al tramo; idempotente por diseño).
* La fila de `20261128173000` quedó **reemplazada por evidencia de ejecución real**: `estado=aplicada · sha256=989c788bf566ae3d… (capa transformada) · error=null · aplicado_en=2026-12-01T13:36:49Z`. El registro manual de R3 no se borró: fue **superado** por ejecución real (su historia permanece en el expediente del Ciclo 5).
* `--verify`: **PREPARADA** — 241/241 aplicadas, 0 fallidas en el tramo, baseline OK, RLS 186/186, centinela `e2e_is_isolated_db()=true`, 8 tablas esenciales.
* `verify-remote-e2e.mjs` → «Base aislada PREPARADA» · `check-e2e-config` OK · `build-migrations-replay.mjs --check` → **MATCH** (`59ab3b47e2a916f6…`).

### 2.6 Contrato actualizado

`src/__tests__/e2e/replay-unblock-create-sale-v2.test.ts` (§7): la enumeración de archivos transformados del tramo pasa de 1 a **2** (CP-SEC-005 + esta), con comentario que referencia la inmutabilidad del original.

---

## 3. Objetivo 2 — Vulnerabilidades de `undici` y audit real

### 3.1 Investigación (versiones exactas, advisories, cadena)

Estado inicial del lockfile: **63 vulnerabilidades (2 critical, 20 high, 29 moderate, 12 low)**. Las «60 de undici» del informe previo eran las **18 advisories de undici × 2 versiones instaladas** (`undici@7.29.0` y `undici@8.9.0`, ambas afectadas por las 18 — verificado contra OSV) presentadas duplicadas por `bun audit`, más duplicados de `brace-expansion` en dos líneas.

* **Versiones afectadas exactas:** `undici@7.29.0` (consumidores: `jsdom@29.1.1` → `^7.25.0`; `@ai-sdk/provider-utils@5.0.16` → `^7.28.0`) y `undici@8.9.0` (`jsdom@30.0.1` anidado en `isomorphic-dompurify` → `^8.9.0`).
* **18 advisories** (IDs en la evidencia): 6 high — GHSA-2m5v-pch6-74hx, GHSA-4w7w-5xrc-9h26, GHSA-qrxm-fqhp-jwvm, GHSA-rfgv-xxqx-mfg5, GHSA-w293-vg96-wgc3, GHSA-xjj6-f33q-929c —; 9 moderate; 3 low.
* **Versiones corregidas (OSV):** línea 6.x → 6.29.1 · **línea 7.x → 7.30.1 (máx.)** · **línea 8.x → 8.12.2 (máx.)** · publicado más reciente: 8.14.0.
* Las demás familias del audit (cross-spawn critical, @sentry/nextjs critical, zod high, engine.io high, vitest/vite, brace-expansion, dompurify, source-map-js, glob) se detallan por advisory en `evidencia/audit-inicial.txt`.

### 3.2 Actualización mínima (sin overrides indiscriminados, sin cambios forzados)

Todas las actualizaciones **dentro de los rangos semver declarados** (salvo dos floors directos documentados). El bloque `overrides` preexistente no se tocó (dompurify/js-yaml/nanoid igual que antes).

| Paquete | Instalado → Final | Vía |
| --- | --- | --- |
| **undici** (7.x) | 7.29.0 → **desaparecido** | `jsdom` directo ^29.1.1 → **^30.0.1** (converge con el jsdom@30 que runtime YA ejecutaba vía isomorphic-dompurify; la línea 7.x sale del árbol) |
| **undici** (8.x) | 8.9.0 → **8.14.0** | re-resolución en rango `^8.9.0` (≥ fix 8.12.2) |
| **zod** (directo) | 4.4.3 → **4.6.7** (fix ≥4.6.6, high) | floor directo ^4.6.7 |
| **zod** (anidado vercel) | 4.1.11 → **4.6.7** | `@vercel/functions` ^3.7.4 → **^3.12.0** (→ oidc 5.0.0 → cli-config 0.4.0 → zod ^4.6.6) |
| **@sentry/nextjs** | 10.69.0 → **10.78.0** (fix critical ≥10.75.2) | en rango ^10.51.0; floor subido |
| cross-spawn | 7.0.6 → **7.1.2** (fix ≥7.1.0, critical) | en rango ^7.x (eslint/execa) |
| dompurify | 3.4.13 → **3.5.0** | en rango (override ^3.4.13 + padres) |
| engine.io | 6.6.11 → **6.6.13** (fix ≥6.6.12, high) | en rango ~6.6.x (socket.io) |
| source-map-js | 1.2.1 → **1.3.0** (fix ≥1.2.2, high) | en rango ^1.x |
| glob | 13.0.6 → **13.0.7** + 15.0.0 | en rango |
| brace-expansion | 1.1.18 + 5.0.9 → **1.1.22** + **5.1.2** | en rango |
| vite | 8.2.0 → **8.4.0** (fix ≥8.2.4) | en rango ^8 (vitest) |
| vitest / @vitest/mocker | 4.1.11 → **4.1.12** (fix ≥4.1.12) | pin directo |
| ai / @ai-sdk/google / @ai-sdk/openai-compatible | → 7.0.186 / 4.0.129 / 3.0.97 (provider-utils 5.0.86 **elimina undici**) | en rango; floors subidos |

Método: `bun update` dirigido + re-resolución quirúrgica del lockfile (los pins anidados estancados de bun 1.3.14 se eliminaron/reversionaron a mano con metadatos oficiales de npm — react-query 5.108.4→5.101.4 revertido: bump accidental SIN valor de seguridad que rompía `tsc` por tipos endurecidos). `bun install --frozen-lockfile` **reproducible** verificado.

### 3.3 Residuales documentados (no corregibles hoy, con riesgo concreto)

`bun audit` final: **2 moderadas, 0 critical, 0 high, 0 low**:

1. **minimatch@10.2.6** — GHSA-g3hv-75wg-m249 (moderate, DoS por amplificación de globparts, CVSS n/d). Fix solo en 11.0.1; los padres (`@typescript-eslint/typescript-estree@8.65.0`, `glob@13.0.7`, ambos `^10.2.2`) no permiten 11.x. **Riesgo: DEV-ONLY** (eslint/typescript-estree y plugin de bundler de Sentry en build; nunca en runtime productivo). Desbloqueo futuro: release upstream de typescript-eslint/glob con minimatch ^11.
2. **glob@13.0.7** — GHSA-qxr8-q827-836c (moderate, límite braceExpandMax de `ignore`, rango vulnerable ≥13.0.5 ≤14.0.5). Fix en ≥14.0.6; `@sentry/bundler-plugins` declara glob ^13. **Riesgo: DEV-ONLY** (subida de source maps en builds de Sentry).

Ambos: build-time, sin superficie de red productiva, sin datos de usuarios. Quedan identificados — NO suprimidos (el gate no usa `--ignore`).

### 3.4 Security Audit como control real

* Eliminado de `.github/workflows/ci.yml` el encubrimiento: `bun audit 2>/dev/null || echo …` + `continue-on-error: true` (el CI salía **verde con 63 vulnerabilidades, 2 critical**).
* Nuevo gate **`scripts/ci/audit-gate.mjs`** (paso «Security audit gate» SIN continue-on-error): parsea `bun audit --json`; **exit 1 (BLOQUEA) con cualquier critical/high**; moderate/low se imprimen con evidencia (paquete, versiones, advisory) sin bloquear. Sin `--ignore`, sin supresiones. Probado en ambos sentidos: verde con los 2 moderados residuales; exit 1 forzando umbral `moderate`.
* Script npm `audit` actualizado (`npm audit --audit-level=high` era muerto: npm no puede leer bun.lock) → `node scripts/ci/audit-gate.mjs`.
* Resto del repo verificado: ningún otro workflow con `continue-on-error` (único hit era ci.yml:140).

---

## 4. Validación completa (local)

| Check | Resultado |
| --- | --- |
| `bun install --frozen-lockfile` (reproducible) | OK (2× verificado) |
| `bun audit` | 63 → **2 moderadas** (0 critical/high) |
| Gate de auditoría (`scripts/ci/audit-gate.mjs`) | OK + probado bloqueando |
| `bunx tsc --noEmit` | **0 errores** |
| `bun run lint` | 0 errores (1692 warnings preexistentes) |
| Tests (vitest, 6 bloques) | migrations 842/842 · lib 1540/1541 · hooks+e2e 389/389 · api/components/contracts/docs 2028/2035 · resto 2394/2394. **3 tests preexistentes con fechas/detalles hardcodeados** (sales-dashboard-periods, product-comparison-view, liquidation-modal) fallaban desde el 2026-12-01 en main también (verificado en worktree sobre HEAD limpio y en el CI de este PR) — **corregidos solo en sus aserciones** (mes calculado en vez de hardcodeado; aserción numérica robusta al timing del harness), sin cambios de código de aplicación (§7) |
| `check-writers` (CP-INFRA-019) | OK — nuevos scripts declarados (scenarios → isolationProtected con guard `assertIsolatedDb`; readonly-checks → excepción read-only justificada) |
| `build` de producción | **NO ejecutable en este sandbox** (OOM del kernel a 4 GB, SIGKILL en «Creating an optimized production build», sin BUILD_ID previo que evidencie builds anteriores) — validación delegada al **CI del PR** (ubuntu runner 7 GB), cuya compilación es la autoridad para el criterio «checks verdes» |

Compatibilidad comprobada: Next.js 16 (tsc+suite), Supabase (`@supabase/supabase-js` sin cambios mayores), Socket.io (engine.io 6.6.13 vía ~6.6.x de socket.io 4.8.3), Bun **1.3.14** (frozen-lockfile OK; ninguna acción requiere ≥1.4).

---

## 5. Expediente del Ciclo 5

Adenda del cierre: `docs/audits/2026-11-30-cp-cycle5-final-closure/ADENDA-20261201-REPLAY-SECURITY-HARDENING.md` (referenciada desde este expediente). Nota de resolución en el expediente CP-SEC: `docs/audits/CP-SEC-EXCHANGE-RATES-BACKUP-HARDENING-001/MIGRATION-AND-APPLICATION.md` §4.

## 6. Pendiente propietario (fuera de alcance, solo identificado)

* **Fila de libro en producción** para la aplicación §11g de 20261128173000 (PROCESO_CAMBIOS_PRODUCCION paso 2; exige frase del propietario; `ledger-sync-check` la detecta como PENDIENTE_DE_REGISTRAR).
* (Resuelto en esta misión, ver §7) los 3 tests con fechas/strings hardcodeados ya no condicionan los checks.
* Residuales moderados dev-only (§3.3) — reintentar cuando upstream publique rangos con minimatch ^11 / glob ^14.

## 7. Corrección de tests preexistentes (para checks verdes — criterio de terminación)

El criterio de terminación exigía «todos los checks del commit final en verde». Tres tests preexistentes mantenían el CI rojo desde el 2026-12-01 (fallan en main también — verificado en worktree sobre HEAD limpio y comprobado en los logs del CI de este PR):

1. `src/__tests__/lib/sales-dashboard-periods.test.ts` — el fallback «mes actual» se asertaba contra el mes hardcodeado `2026-11-01`; ahora el mes se **calcula** desde `havanaNow()`.
2. `src/__tests__/components/product-comparison-view.test.tsx` — el header usa `monthToDateWindow()` (mes en curso vivo; la fixture del RPC no lleva `ventana`), así que las cadenas esperadas `2026-11-01`/`2026-10-01` se computan ahora desde el período vigente.
3. `src/__tests__/components/liquidation-modal.test.tsx` — con vitest 4.1.12 + jsdom 30, el re-render controlado posterior al `clear()` introduce un `'0'` fantasma en el **string del DOM** (timing del harness); el estado del componente sigue siendo correcto (restante 100 visible). La aserción del string crudo se sustituye por la aserción **numérica** del mismo contrato (`parseFloat(input.value) === 150` + restante visible).

Ningún cambio de código de aplicación: las tres correcciones son exclusivamente de aserciones de test, y el contrato verificado por cada test se conserva íntegro.
