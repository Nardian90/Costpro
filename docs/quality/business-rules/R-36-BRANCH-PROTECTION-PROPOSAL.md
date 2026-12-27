# R-36 — Branch protection real para `main` — APLICADA 2026-12-12 · REGRESIÓN 2026-12-25 · RESTAURADA Y VERIFICADA 2026-12-27

**Estado:** ✅ **RESTAURADA Y VERIFICADA** el **2026-12-27** (misión `ADNEGOCIO-CI-R38-CLOSEOUT-001`) — aplicada originalmente el **2026-12-12** (`ADNEGOCIO-R36-MAIN-PROTECTION-001`), perdida por regresión el **2026-12-25** (repo privado en plan gratuito), restaurada con la MISMA política al volver el repo público (decisión del propietario)
**Riesgo:** [R-36](./RISK-REGISTER.md) (OPS-002) — P1 · **Mecanismo:** branch protection clásica de GitHub
**Escáner:** `REMOTE_CHECK=1 GITHUB_PAT=<pat> node scripts/quality/risk-scan.mjs --probe R-36` → **verde** (`GET branches/main/protection` HTTP 200)

---


## 0. Registro de restauración — 2026-12-27 (ADNEGOCIO-CI-R38-CLOSEOUT-001)

| Paso | Resultado verificado |
|---|---|
| Visibilidad del repo | `GET /repos/Nardian90/Costpro` → `private: false` (público; decisión del propietario, no del agente) |
| ANTES (regresión vigente) | `GET /branches/main` → `protected: false` · `GET /branches/main/protection` → 404 «Branch not protected» (estado del 12-25/12-26 en repo privado) |
| Aplicación | `PUT /repos/Nardian90/Costpro/branches/main/protection` con el payload de la sección 3 (política previa EXACTA) → **HTTP 200** |
| Lectura posterior 1 | `GET /branches/main` → **`protected: true`** (SHA `b1f6fd4e18`) |
| Lectura posterior 2 | `GET /branches/main/protection` → 200: strict=true; contexts exactos (nombres de check-run) `TypeCheck + Lint + Unit Tests + Build` · `Security Audit` · `Unit & Integration Tests` (app_id 15368); `enforce_admins.enabled=true`; `required_approving_review_count=0` (dismiss_stale=false); `restrictions=null`; `allow_force_pushes.enabled=false`; `allow_deletions.enabled=false`; `required_linear_history.enabled=false`; `lock_branch/block_creations=false` |
| Sonda endurecida | `REMOTE_CHECK=1 GITHUB_PAT=<pat> node scripts/quality/risk-scan.mjs --probe R-36` → `protected=true` (risk_still_open=false) |
| Registro | R-36 → **VERIFIED** en v2.47 (señal fechada 2026-12-27 posterior a la regresión del 12-26 — satisface la invariante `r36-register-coherence`) |

Sin cambios de política respecto a la aplicación del 12-12: mismos 3 checks
obligatorios (nombres verificados en vivo tras la recuperación de CI), 0
aprobaciones (mantenedor único), strict, enforce_admins, force-push/borrado
bloqueados, linear history OFF. Los checks obligatorios se verificaron con los
re-runs de recuperación sobre `main` (`b1f6fd4e18`, 2026-12-27 13:01–13:09Z:
CI 18/18 pasos SUCCESS en TypeCheck+Lint+Unit+Build, Test Coverage SUCCESS,
Security CI Gate 3/3 jobs SUCCESS; el check `Security Audit` en rojo SOLO por el
falso SIN CLASE de `/api/billing/webhook` corregido en el PR #1915 de esta
misión).

---
## 1. Estado anterior (auditoría Fase 0, 2026-12-12)

| Elemento | Verificado por API |
|---|---|
| `GET /repos/Nardian90/Costpro/branches/main` | `protected: false` · SHA `86f1d8b06a576211856ee482a7e4f09cb13d3680` |
| `GET /repos/.../branches/main/protection` | **404** «Branch not protected» |
| `GET /repos/.../rulesets` | `[]` (ninguno) |
| Restricciones de push / requisitos de PR / status checks / bypass / reglas de admin | **Ninguno** (estado desnudo: la disciplina del SOP no tenía barrera técnica) |
| Estrategia de merge | `allow_merge_commit: true` (junto a squash y rebase, ajustes a nivel repo) |
| PRs del ciclo de seguridad #1816/#1813/#1817/#1819 | `merged: true` (integrados por merge commit) |
| Deriva vs referencia del cierre | **Ninguna** — `main` = SHA de referencia `86f1d8b0…` |

## 2. Mecanismo elegido

**Branch protection clásica** (`PUT /repos/{owner}/{repo}/branches/main/protection`):

- El repositorio es **público** → todas las funciones usadas son **gratuitas**; no se requieren ni se ejecutaron upgrades.
- Es el único mecanismo que enciende el campo `protected: true` de `GET /branches/{branch}` (criterio de éxito del encargo y de la auditoría independiente).
- Los **repository rulesets** quedan documentados como alternativa válida (dictamen A2 de 2026-10-21, modo `evaluate`), pero no eran necesarios aquí y no se crearon.

## 3. Configuración aplicada (verificada por `GET protection` HTTP 200)

```json
{
  "required_status_checks": {
    "strict": true,
    "checks": [
      { "context": "TypeCheck + Lint + Unit Tests + Build", "app_id": 15368 },
      { "context": "Security Audit", "app_id": 15368 },
      { "context": "Unit & Integration Tests", "app_id": 15368 }
    ]
  },
  "enforce_admins": true,
  "required_pull_request_reviews": {
    "required_approving_review_count": 0,
    "dismiss_stale_reviews": false,
    "require_code_owner_reviews": false,
    "require_last_push_approval": false
  },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "required_linear_history": false,
  "lock_branch": false,
  "block_creations": false,
  "allow_fork_syncing": true,
  "required_conversation_resolution": false
}
```

Efecto: **no se puede** fusionar en `main` nada sin PR; los PR necesitan los 3 checks en verde sobre el HEAD actualizado (`strict`); un push directo introduce commits sin checks → rechazado; force-push y borrado bloqueados; los administradores (incluido el propietario) están sujetos a todas las reglas; los merge commits siguen admitidos (`required_linear_history: false`).

## 4. Status checks requeridos y justificación

| # | Contexto requerido (formato verificado: nombre exacto del check-run) | Workflow / job real | Filtro `paths` | ¿Corre en TODO PR? |
|---|---|---|---|---|
| 1 | `TypeCheck + Lint + Unit Tests + Build` | `ci.yml` / `quality` | ninguno | ✅ (verificado en #1816, #1813, #1817, #1819) |
| 2 | `Security Audit` | `ci.yml` / `security` | ninguno | ✅ idem |
| 3 | `Unit & Integration Tests` | `test-coverage.yml` / `unit-tests` | ninguno | ✅ idem |

**Lección verificada en vivo (2026-12-12, PR #1820):** el formato de contexto que casa es el **nombre exacto del check-run (nombre de job, sin prefijo de workflow)**. Se probó primero `Workflow / Job` (p. ej. `CI / Security Audit`): el PR documental quedó `mergeable_state: blocked` durante >10 minutos con los 3 checks verdes (contexto nunca reportado → «Expected»). Al reconfigurar con los nombres bare, el estado pasó a `clean` inmediatamente. La propuesta original (2026-12-08) y el dictamen A2 ya usaban este formato correcto.

**Checks NO requeridos (decisión explícita):**

| Check | Motivo de la exclusión |
|---|---|
| `Security CI Gate` → TypeScript Security Checks · UI Supabase Direct Access Gate · Allowlist Review | Workflow con `paths:` — **no se dispara** en PRs documentales/evidencia: el check-run no existe (ni siquiera «skipped») y un check requerido que nunca reporta queda en «Expected» indefinidamente. Evidencia empírica en este repo: PR #1437 (docs-only, 2026-10-21, dictamen A2) y PR #1819 (docs-only, 2026-12-11: solo 5 check-runs). Sigue corriendo como gate de workflow en cada PR que toca sus rutas, y su canal `push` a `main` revalida el árbol fusionado. |
| `SQL Security Gate` → SQL Static Checks · SQL DB Security Checks | Mismo mecanismo y misma evidencia (#1819 no los tiene; #1816/#1813/#1817 sí). Gate activo para todo PR que toque `supabase/migrations/**` o la maquinaria del gate. |
| `E2E Aislado (CostproE2E)` / `E2E Aislado (project)` | Corre en todo PR hacia `main` (desde 2026-11-06, orden del propietario), pero se mantiene **no requerido** por estabilidad y coste: batería completa (~20-45 min), cola global serializada, riesgo de falso bloqueo por flake; propuesta R-36 y dictamen A2 ya lo excluían. Sigue siendo visible y exigible en la práctica: falla en rojo en cada PR. |
| `Vercel Preview Comments` | Bot de preview, no un control de política. |

La selección usa **solo contextos reales** (extraídos de los check-runs API de los 4 PR del ciclo; sin nombres inventados) y respeta el hallazgo del dictamen [A2_DICTAMEN_RULESET_MAIN.md](../../audits/evidence/20261021-mision-decision/A2_DICTAMEN_RULESET_MAIN.md): «un check requerido que nunca reporta queda en estado Expected indefinidamente».

## 5. Desviaciones respecto a la propuesta original (2026-12-08) — validadas contra la misión

| Decisión | Propuesta original | Aplicado 2026-12-12 | Razón |
|---|---|---|---|
| Exigir PR | `required_pull_request_reviews: null` (no exigía PR) | **PR requerido con 0 aprobaciones** | El encargo exige impedir cambios sin PR; con 0 aprobaciones el flujo del mantenedor único no se bloquea (la API lo acepta: HTTP 200). |
| Linear history | `required_linear_history: true` | **`false`** | ADNegocio usa **merge commits** (los 4 PR del ciclo se fusionaron así); el encargo lo prohíbe expresamente. |
| Contextos | Nombres de job sin prefijo | **Nombres exactos de los check-runs** (sin prefijo) — confirmado por prueba viva | Se probó también el formato `Workflow / Job`: NO casa y bloquea el PR con checks verdes (PR #1820, sección 4). La propuesta original era correcta en el formato; solo se ajusta el conjunto de checks. |
| Checks requeridos | 7 (incluía los filtrados por `paths`) | **3 incondicionales** | Dictamen A2 v3 + encargo: no exigir checks omitidos legítimamente en PR documentales. |

Sin cambios: `strict: true`, `enforce_admins: true`, sin force-push, sin borrado, sin `lock_branch`.

## 6. Excepciones y limitaciones (diferencia explícita)

**Protección configurada** (sección 3): exigencia de PR, checks, admins, force-push, borrado.

**Protección verificada** (evidencia sección 7): configuración leída de vuelta por API HTTP 200; sonda R-36 verde; PR documental del 2026-12-12 (**#1820**, rama `fix/arch-r36-branch-protection`) — un PR normal ejecutó sus workflows (CI, Test Coverage, E2E Aislado, Vercel), cumplió la política de checks requeridos y se fusiona por **merge commit** bajo la nueva política. La corrección del formato de contextos también quedó demostrada en ese PR (`blocked` → `clean`).

**Capacidad no disponible / no usada:** revisión externa de PRs (no existe un segundo revisor) — la API exige ≥1 aprobación solo si se configura; se configuró **0** en lugar de la Opción B (1 aprobación), que habría bloqueado el flujo diario. CODEOWNERS obligatorio: no habilitado (no existe configuración mantenible).

**Excepciones existentes:** **bypass vacío** — no hay actores con bypass ni restricciones de push que excluyan a nadie. El único escape es **administrativo y auditable**: editar o desactivar la protección desde Settings/API (acción registrada en el audit log de GitHub). Sin excepciones técnicas (`required_approving_review_count: 0` hace innecesario cualquier bypass).

## 7. Evidencia de API (comandos reproducibles; `GITHUB_PAT` con permiso admin)

```bash
# ANTES (2026-12-12): sin protección
curl -s -H "Authorization: Bearer $GITHUB_PAT" https://api.github.com/repos/Nardian90/Costpro/branches/main | jq '{name, protected}'            # → protected: false
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $GITHUB_PAT" https://api.github.com/repos/Nardian90/Costpro/branches/main/protection  # → 404
curl -s -H "Authorization: Bearer $GITHUB_PAT" https://api.github.com/repos/Nardian90/Costpro/rulesets | jq length                            # → 0

# APLICAR (payload de la sección 3)
curl -s -X PUT -H "Authorization: Bearer $GITHUB_PAT" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Nardian90/Costpro/branches/main/protection -d @payload.json   # → HTTP 200

# DESPUÉS: verificación
curl -s -H "Authorization: Bearer $GITHUB_PAT" https://api.github.com/repos/Nardian90/Costpro/branches/main | jq .protected                     # → true
curl -s -H "Authorization: Bearer $GITHUB_PAT" https://api.github.com/repos/Nardian90/Costpro/branches/main/protection | jq '.required_status_checks.contexts, .enforce_admins, .required_pull_request_reviews.required_approving_review_count, .allow_force_pushes.enabled, .allow_deletions.enabled, .required_linear_history.enabled'

# Sonda oficial del repo (la que corre el ciclo diario)
REMOTE_CHECK=1 GITHUB_PAT=$GITHUB_PAT node scripts/quality/risk-scan.mjs --probe R-36
# → { "id": "R-36", "ok": true, "note": "GET branches/main/protection HTTP=200 ... (200 = protegido)" }
```

## 8. Riesgos residuales

1. **Revisión externa pendiente** (deuda declarada): con 0 aprobaciones, ningún PR requiere un segundo par de ojos. Evolución futura: al entrar un segundo mantenedor, subir a 1 aprobación (Opción B).
2. **Gates por rutas y E2E no requeridos**: un PR podría fusionarse con un gate de rutas en rojo (los 3 requeridos no lo cubren). Mitigación: los gates corren pre-fusión cuando tocan sus rutas y su canal `push` a `main` revalida el árbol fusionado (defensa en profundidad); el rojo es visible antes de fusionar.
3. **Flake ocasional** del check `Unit & Integration Tests` (test Pick3 de cómputo pesado; precedente #1437): política de re-run de 1 clic. Con `strict` se añade además el paso «Update branch» cuando `main` avanza.
4. **PRs de forks**: no recibirían secretos del environment `e2e-isolated` (E2E falla rápido, fail-closed) — repo personal, riesgo bajo.
5. **Escape administrativo**: el propietario puede editar/desactivar la protección (único escape; auditable). R-35 (rotación de credenciales de larga vida) sigue abierto y cubre el riesgo de PAT comprometidos.

## 9. Relación con OPS-002 y registros

- Riesgo **R-36 / OPS-002** → **VERIFIED** en [RISK-REGISTER.md](./RISK-REGISTER.md) (v2.3) y [risk-register.json](./risk-register.json) desde 2026-12-12; la sonda diaria vigila la regresión (regresión = HTTP 404).
- Documento hermano R-30 (`docs/branch-protection.md`, descripción de una protección inexistente) queda **fuera de alcance** de esta misión: se actualiza en su propio ciclo (nota: tras esta misión sí existe protección real, pero ese doc sigue describiendo reglas que nunca se aplicaron).
- La propuesta original de 2026-12-08 se conserva como historial al final de este documento.

## 10. Historial — propuesta original (2026-12-08, «esperando decisión sí/no»)

> El contenido íntegro de la propuesta original (Opción A recomendada con 7 contextos, Opción B con revisión requerida, vías de aplicación UI/API y verificación del agente) fue sustituido por este expediente al aplicar la configuración. Decisiones originales que se mantienen: CI obligatorio + `enforce_admins` + sin force-push/borrado. Decisiones corregidas: tabla de la sección 5. El dato duro que condicionó el diseño sigue vigente: **repo con un único mantenedor** — GitHub no permite auto-aprobar el propio PR, por eso el enforcement real es CI + PR requerido con 0 aprobaciones + sin push directo.
