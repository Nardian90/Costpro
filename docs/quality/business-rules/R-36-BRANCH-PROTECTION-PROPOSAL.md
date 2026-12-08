# PROPUESTA R-36 — Branch protection real para `main` (HYBRID, P1)

**Fecha:** 2026-12-08 · **Estado:** esperando decisión sí/no del propietario
**Riesgo:** [R-36](./RISK-REGISTER.md) (OPS-002) — la API de GitHub responde
`GET /repos/Nardian90/Costpro/branches/main/protection` = **404** (re-verificado
2026-12-08 con `REMOTE_CHECK=1`): `main` se protege por disciplina del SOP, no
por enforcement. Cualquier credencial con push podría tocar `main` directo.

Esta página convierte la decisión en un **sí/no**: el propietario elige OPCIÓN A
o B y la aplica en ~2 minutos (Settings) o autoriza al agente diario a
aplicarla por API en el siguiente ciclo (requiere PAT con scope
`administration:write`).

---

## Dato duro que condiciona el diseño

Repo con **un único mantenedor** (Nardian90). GitHub **no permite auto-aprobar
el propio PR**, por eso una regla «required approving review = 1» bloquearía el
flujo diario del agente y del propietario. El enforcement real para un repo
solo es el **CI + sin push directo**.

## OPCIÓN A (RECOMENDADA) — CI obligatorio, sin exigencia de revisión

Bloquea push directo y fuerza CI verde; no bloquea el ciclo diario.

```json
{
  "required_status_checks": {
    "strict": true,
    "contexts": [
      "TypeCheck + Lint + Unit Tests + Build",
      "Security Audit",
      "TypeScript Security Checks",
      "UI Supabase Direct Access Gate",
      "Unit & Integration Tests",
      "SQL Static Checks",
      "SQL DB Security Checks"
    ]
  },
  "enforce_admins": true,
  "required_pull_request_reviews": null,
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "required_linear_history": true,
  "lock_branch": false
}
```

Notas de diseño:
- `contexts` = los 7 checks que ya corren en cada PR (nombres reales de
  `.github/workflows/{ci,security-gate,sql-security-gate,test-coverage}.yml`).
  El E2E Aislado se excluye porque su workflow es `workflow_dispatch` manual.
- `strict: true` exige la rama actualizada con `main` antes de fusionar.
- `enforce_admins: true` — las reglas aplican también al propietario y a PATs
  admin (es el punto del riesgo: sin esto la protección es cosmética).
- `required_linear_history: true` — rebase/merge sin merge-commits sueltos; si
  el equipo prefiere merge commits, poner `false` (único ajuste cosmético).

## OPCIÓN B — A + revisión requerida (solo si entra un segundo mantenedor)

Igual que la Opción A pero con:

```json
"required_pull_request_reviews": {
  "required_approving_review_count": 1,
  "dismiss_stale_reviews": true,
  "require_code_owner_reviews": false
}
```

Hoy bloquearía la operación diaria (no hay segundo revisor) — documentar como
evolución futura, no como estado inicial.

## Vía de aplicación (dos alternativas)

**Vía 1 — UI (recomendada):** Settings → Branches → Add branch protection rule
→ Branch name pattern `main` → activar: Require status checks (los 7
anteriores, con strict), Require linear history, Do not allow force pushes, Do
not allow deletions, Include administrators. Guardar.

**Vía 2 — API (si el propietario autoriza al agente):** el propietario crea un
PAT con scope `administration:write` (puede ser de vida corta), lo deja en el
SOP local (sección 3 bis) y el agente ejecuta en el siguiente ciclo:

```bash
curl -X PUT \
  -H "Authorization: Bearer <PAT_ADMIN>" \
  -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Nardian90/Costpro/branches/main/protection \
  -d @- <<'JSON'
<pegar aquí el JSON de la Opción A elegida>
JSON
```

Verificación posterior del agente: `REMOTE_CHECK=1 GITHUB_PAT=<pat> node
scripts/quality/risk-scan.mjs --probe R-36` → HTTP 200 → R-36 pasa a SOLVED →
VERIFIED con la sonda verde, y se actualiza `docs/branch-protection.md` para
que el doc deje de describir una protección inexistente (R-30).

## Decisiones que implica este sí/no

1. ¿Opción A o B? (A recomendada para repo solo)
2. ¿`enforce_admins: true`? (recomendado sí — sin esto no hay enforcement real)
3. ¿Aplica el propietario por UI, o autoriza vía 2 al agente?

Sin decisión: el riesgo permanece OPEN P1 y el escáner seguirá reportando el
404 cada día.
