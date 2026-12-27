# 27122026 — CI RECOVERY ACCEPTANCE, R-38 CLOSEOUT & R-36 MAIN BRANCH PROTECTION RESTORE 001 (PR #1915)

**Misión:** ADNEGOCIO — CI RECOVERY ACCEPTANCE, R-38 CLOSEOUT & R-36 MAIN BRANCH PROTECTION RESTORE 001
**Rama:** `fix/risk-38-36-20261227` (PR #1915) · **Base:** `main` `b1f6fd4e18bfa3a06c9309eb073a2220dc1a78ba`
**Clon aislado:** `/home/z/my-project/work/ci-r36-001` (clone fresco de origin; identidad del propietario configurada; PAT solo vía URL efímera — nunca en `.git/config`)

## 1. Preflight real (GitHub + Vercel API, 2026-12-27 ~12:55Z)

| Elemento | Estado verificado |
|---|---|
| `origin/main` | `b1f6fd4e18` (sin cambios desde la fusión de #1912 el 12-26 15:06Z) |
| Visibilidad del repo | **público** (`private: false`, `visibility: public`) — decisión del propietario; la misión NO cambia visibilidad |
| Protección de `main` | `protected: false` · `GET protection` → 404 «Branch not protected» |
| Runs recientes | push (12-26 15:06Z) CI/TC/SecGate y programados de HOY (Exchange rates 04:28Z, Daily AI Audit 05:05Z): TODOS `failure` con firma startup_failure (runner_id=0, **0 pasos**, 5-18 s) |
| Último run exitoso del repo | 2026-12-20 22:57Z (PR runs) — 7 días de CI caída |
| Vercel producción | `b1f6fd4e18` **READY** (autor `Nardian90`) |
| PRs abiertas | 0 · worklogs/gobernanza leídos (AGENTS.md, RISK-REGISTER v2.46, branch-protection.md, propuesta R-36) |

Conclusión del preflight: la recuperación reportada por el propietario NO estaba aún demostrada por runs — los últimos (05:05Z del 12-27) aún fallaban sin ejecutar pasos. La ventana de la recuperación quedó acotada **entre 05:05Z y 13:01Z del 12-27** tras los re-runs de verificación.

## 2. R-38 — Certificación de la recuperación con ejecuciones reales

Re-runs (intentos 2) de los tres workflows críticos sobre el HEAD vigente de main `b1f6fd4e18` (13:01:36Z→13:09:25Z). Criterio obligatorio cumplido: no basta el checkmark — se verificó job por job que los PASOS se ejecutaran con runner real, timestamps y duración.

| Workflow | Run attempt 2 | Jobs (pasos ejecutados) | Resultado |
|---|---|---|---|
| Security CI Gate | `51965650163` | Allowlist Review `161138276301` (5/5) · TypeScript Security Checks `161138276419` (7/7) · UI Supabase Direct Access Gate `161138276114` (11/11) | **SUCCESS 3/3** |
| Test Coverage | `51965650268` | Unit & Integration Tests `161138273368` (11/11, 13:01:45→13:09:24) | **SUCCESS** |
| CI | `51965650132` | TypeCheck + Lint + Unit Tests + Build `161138269396` (18/18) · Security Audit `161138269705` (15/15 pasos EJECUTADOS) | TypeCheck SUCCESS · Security Audit **fallo real** |

**Clasificación del único rojo (Casos A/B de R-38):** el job Security Audit EJECUTÓ sus 15 pasos; el paso *Route auth coverage (SEC-003)* falló por una causa REAL de código: `/api/billing/webhook` quedó **SIN CLASE** cuando la retirada del SDK Stripe (commit `60abc24b9`, decisión del propietario 2026-12-25: Stripe future-only) eliminó los patrones de firma (`verifyWebhookSignature|stripe-signature|…`) que la clasificaban como WEBHOOK. CI llevaba sin ejecutar pasos desde el 12-20 23:59Z, por lo que la regresión de clasificación nunca se observó. **No es infraestructura: es un falso negativo de clasificación sobre un stub legítimo.**

**Workflows programados:**
- **Daily AI System Audit** — dispatch manual SEGURO (script `scripts/audit-agent.py`: análisis read-only del repo; escribe archivos locales en el runner; el workflow NO hace push; hoy su slot 05:05Z falló sin pasos, no hubo duplicación): run `52114140113` (13:15:52Z), job `161143721979`, **8 pasos EJECUTADOS, SUCCESS**.
- **Exchange rates capture (BCC + Diviza)** — **NO se despacha manualmente** (escribe tasas en la BD de producción; el encargo prohíbe escrituras productivas y duplicar operaciones programadas). **Ejecución natural del slot 12:00 UTC verificada** (retraso de cola 5h48m, dentro del patrón normal del repo de 4,5-6,5h): run `52147530206` (17:48:08Z→17:48:58Z, event=schedule, head `b1f6fd4e18`), job capture `161250573820` (runner real) con 8 pasos y el paso *Capture exchange rates (BCC + Diviza)* **SUCCESS** — conclusión **SUCCESS**.

## 3. Corrección del falso SIN CLASE (SEC-003) — clase DISABLED

`scripts/audit-route-auth.cjs`: clase nueva **DISABLED** con **doble condición fail-closed**:
- Firma estructural EN EL ARCHIVO: `status: 503` literal + marcador `FAIL-CLOSED PERMANENTE` (decisión documentada del propietario) + SIN lectura de cuerpo (`req/request .json/.text/.arrayBuffer/.formData`) + SIN operaciones de BD/red (`.from(` · `fetch(` · `.execute(` · `.rpc(`).
- Entrada documentada en `ROUTE_AUTH_DISABLED_ALLOWLIST` (reason con referencia a la decisión y su diseño, added_by, expires).
- Ambas direcciones rotas BLOQUEAN: stub sin entrada → SIN CLASE; entrada con archivo que ya no es stub (ruta reactivada) → hallazgo bloqueante que exige limpiar la entrada obsoleta.

Batería adversarial `src/__tests__/ci/route-auth-disabled-class.test.ts` (fixtures en tmp con copia del auditor real; el árbol real solo se toca en el smoke): T0 smoke real PASS · T1 stub legítimo PASS · T2 stub sin entrada FAIL · T3 entrada+handler plano FAIL · T4 lectura de cuerpo FAIL · T5 BD/red FAIL · **T9 RPC de Supabase FAIL (P2 Codex, ver §4)** · T6 marcador ausente FAIL · T7 entrada obsoleta con wrapper FAIL · T8 regresión WRAPPER intacta PASS → **10/10**.

## 4. Codex P2 — respondido con evidencia y resuelto

- **Hallazgo (comentario `5066485381`, P2):** la lista negra no detectaba `.rpc(` — un stub 503 podría ejecutar `await admin.rpc('process_event')` antes del rechazo y pasar como DISABLED.
- **Corrección:** commit `21acd4377` — `.rpc\s*\(` añadido a la firma estructural + test de regresión T9 con el caso exacto del hallazgo. Batería 10/10; auditor PASS en el árbol real (el stub real no contiene RPC).
- **Hilo:** respondido con la evidencia (reply `5066527221`) y resuelto vía GraphQL (`resolveReviewThread` → `isResolved: true`).

## 5. R-36 — Protección de `main` restaurada y verificada

1. Verificación previa: repo público; `protected: false`; `GET protection` → 404.
2. Aplicación: `PUT /repos/Nardian90/Costpro/branches/main/protection` con la **política previa exacta** de ADNEGOCIO-R36-MAIN-PROTECTION-001 (payload en `scripts/r36-protection-payload.json`, ya versionado) → HTTP 200.
3. **Lectura posterior (no basta el 200):** `GET /branches/main` → `protected: true`; `GET /branches/main/protection` → 200 con exactamente: PR requerido con 0 aprobaciones (dismiss_stale false) · required_status_checks **strict** con los contextos EXACTOS de los check-runs reales (app_id 15368, GitHub Actions): `TypeCheck + Lint + Unit Tests + Build` · `Security Audit` · `Unit & Integration Tests` — NOTA: la primera aplicación usó el formato display del payload histórico («CI / X») y dejó el PR #1915 en BLOCKED (mismo defecto documentado y corregido por la misión del 12-12, PR #1820: blocked → clean); se re-aplicó con los contextos reales y la lectura posterior quedó verificada (PR #1915 → CLEAN) · `enforce_admins: true` · `allow_force_pushes: false` · `allow_deletions: false` · `required_linear_history: false` · `restrictions: null` (sin bypass de actores ni restricciones de push) · `lock_branch/block_creations/required_conversation_resolution: false`.
4. Sonda endurecida: `REMOTE_CHECK=1 GITHUB_PAT=… node scripts/quality/risk-scan.mjs --probe R-36` → **`protected=true`** (risk_still_open=false).
5. Los nombres de los checks se verificaron contra los check-runs reales del head de main tras la recuperación (los re-runs de §2 y los checks del PR #1915).
6. Los workflows programados no se ven afectados por la protección (daily-audit no hace push; exchange-rates solo escribe en Supabase con `permissions: contents: read`).

## 6. Registro v2.46 → v2.47 y documentación

- **R-38 → VERIFIED**: evidencia de los runs exactos de §2 + frontera de la recuperación (12-20 22:57Z último verde → 23:59Z primer rojo → 12-27 05:05Z último fallo de arranque → 13:01Z primer run con pasos reales) + conservación de toda la evidencia histórica del incidente (filas de evidencia 12-21→12-26 intactas).
- **R-36 → VERIFIED**: señales fechadas de restauración (2026-12-27) posteriores a la regresión (12-26) — satisface la invariante `r36-register-coherence`.
- Contadores: Verificados 25→27 · Abiertos 8→6 (ALTO 7→5) · HYBRID 2→1 · HUMAN 3→2 · IN_REVIEW 1 (R-30 intacto) · SOLVED 4 (R-20 intacto) · ACCEPTED 1.
- La entrada de evidencia de restauración de R-36 se redactó en su PROPIA entrada fechada sin citar la señal `protected: false` (la invariante `r36-register-coherence` clasifica conservadoramente como regresión cualquier entrada que mezcle ambas observaciones — el estado previo ya vive en las entradas del 12-25/12-26); el test T1 del mismo módulo evolucionó al estado real documentado (registro VERIFIED + restauración fechada posterior a la regresión = coherente; los casos adversariales T3/T5 siguen rechazando la contradicción del v2.44).
- `docs/branch-protection.md` §1 re-escrito con el estado real del 12-27; `R-36-BRANCH-PROTECTION-PROPOSAL.md` con el registro de restauración (§0).
- Modelo derivado regenerado con el generador oficial (`bun run model:generate`) y validado (`bun run model:check`).

## 7. Puertas de fusión verificadas antes del merge (§4 del encargo)

CI, Test Coverage y Security CI Gate verdes sobre el head final del PR (incl. dispatch del Security CI Gate porque el diff no toca los paths de su filtro pull_request — verificado con los check-runs del head) · E2E Aislado SUCCESS · risk-scan completo verde con consistencia MD↔JSON · model:check verde · diff sin secretos (patrones PAT/service-role/JWT/Vercel: 0 coincidencias) · P2 Codex respondido y resuelto · Vercel preview/producción verificados · merge por API con `expected_head_sha` (el head exacto evaluado) bajo la protección restaurada (la PR cumple strict checks: rama actualizada con main).

## 8. Estado final

- `main` fusionado con el registro v2.47 coherente (MD + JSON + modelo generado).
- R-36 VERIFIED con protección activa y comprobada por API; R-38 VERIFIED con runs de ejecución real.
- No se declara Product Ready (máximo: Release Candidate con evidencia).
- Pendientes que siguen siendo del propietario: R-13, R-21 residual §6, R-28, R-33, R-35 (clase/decisión), flip de R-30 a VERIFIED en el próximo ciclo diario (patrón R-29).
