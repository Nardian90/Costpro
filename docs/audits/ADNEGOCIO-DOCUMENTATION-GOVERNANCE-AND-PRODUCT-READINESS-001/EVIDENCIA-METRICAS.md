# EVIDENCIA-METRICAS — Mediciones locales reproducibles

**Fecha:** 2026-12-22 (13:00–13:35 UTC) · **Árbol:** worktree de la misión en
SHA `d982c8ce053c41345f309f34c57c522a2405072c` (= `origin/main`), sin cambios aplicados al
medir (salvo indicación). **Entorno:** Linux sandbox, 2 núcleos, 3,9 GB RAM, Bun 1.3.14,
Node 24.23.0, `bun install --frozen-lockfile` (1.261 paquetes, 7,92 s).

---

## 1. Preflight (API GitHub, solo lectura)

```
GET /repos/Nardian90/Costpro/pulls/1897  → merged=true, merged_at=2026-12-22T12:46:05Z, merge_commit_sha=1a66c87e1…
GET /repos/Nardian90/Costpro/pulls/1899  → merged=true, merged_at=2026-12-22T12:46:29Z, merge_commit_sha=d982c8ce0…
GET /repos/Nardian90/Costpro/pulls/1895  → merged=false (superseded)
GET /repos/Nardian90/Costpro/pulls?state=open → 0
git merge-base --is-ancestor 1a66c87e… origin/main → OK (SÍ)
git merge-base --is-ancestor d982c8ce… origin/main → OK (SÍ; HEAD de main)
GET /actions/runs?per_page=12 → 12 runs failure (máx 2026-12-22T12:46Z sobre los merges)
GET /actions/runs/51061073470/jobs → job "TypeCheck…" runner_id=0, steps=0, started 12:46:32Z
GET /actions/runs/50691558962 → "E2E Aislado", conclusion=failure (¡la cita de v2.36 es este ID!)
GET /actions/runs/50691559001 → "CI", conclusion=success, head=c2c78c176, 2026-12-20T22:56:53Z (rama fix/risk-37-20261220)
GET /actions/runs?status=success → últimos verdes: 2026-12-20T22:57:57Z (fb6c9202)
GET /commits/8c98f572b/check-runs → VACÍO (el head final de #1897 nunca corrió checks)
```

## 2. Vercel (API, solo lectura)

```
GET /v9/projects → costpro (prj_IUfWj1yqInP5ZCNLWNroUsJFog0h)
GET /v6/deployments?projectId=…&limit=6
  dpl_2Y53mw state=READY target=production sha=d982c8ce created=2026-12-22 (~12:46Z)
  dpl_BqQdPk state=READY target=production sha=1a66c87e created=2026-12-22
  dpl_ep2MEY state=READY sha=8c98f572 (preview del fix P2)
  dpl_5KidBp/dpl_FT3puT state=BLOCKED sha=9d2b589d/2a651aa2 (la fase de identidad rota, ya superada)
```

## 3. Gates estáticos del repo (Node puro, sin Actions)

```
node scripts/ci-gate-ts-checks.js          → ✅ All TypeScript security checks PASSED (Check 7: todas las escrituras con rate limiting)
node scripts/lib/check-writers.mjs        → CHECK-WRITERS OK — 382/615 archivos (124 guard prod + 91 guard E2E + 169 excepciones)
node scripts/audit-route-auth.cjs         → SEC-003 AUDIT: PASS — cobertura completa (4 públicas documentadas)
node scripts/bola-contract-test.cjs       → 12 pasaron, 0 fallaron
node scripts/security-contract-test-static.cjs → Representadas en migraciones: 238/238 · Divergencias bloqueantes: 0 · 3 warnings MEDIUM/LOW
node scripts/ci/audit-gate.mjs            → OK — critical=0, high=0, moderate=3 (glob GHSA-qxr8-q827-836c; minimatch GHSA-g3hv-75wg-m249 y GHSA-c859-jr93-m5j4)
node scripts/ci-gate-ui-supabase.js       → PASSED — línea base 277 puntos en 101 archivos (207 protegidos + 70 UI-alcanzables; 163 call, 14 call-unclassified, 9 import-dynamic, 91 import-static); allowlist gobernanza omitida (contexto local)
node scripts/quality/risk-scan.mjs        → esquema OK, consistencia MD↔JSON OK, 39 riesgos, 20 sondas
node scripts/quality/risk-scan.mjs --strict → exit 1; risk_still_open: R-30, R-32, R-33 (nota: writers TS directos… src/server/finanzas/service.ts), R-35 (secret_hits: audit-evidence/20260911-rem-po-1-recovery/raws/03-remote-refs.txt), R-36-local
REMOTE_CHECK=1 … risk-scan.mjs --probe R-36 → note: GET branches/main/protection HTTP=403 (PAT sin permisos admin; 200=protegido, 404=no)
```

## 4. Lint / TypeCheck / Tests

```
bun run lint        → ✖ 1717 problems (0 errors, 1717 warnings); 12 fixables   [ESLINT_EXIT=0]
NODE_OPTIONS=--max-old-space-size=2048 bunx tsc --noEmit → exit 134 (Aborted — OOM del sandbox; CI usa heap 4096 en runner mayor; Vercel compila main con type-check activo)
NODE_OPTIONS=--max-old-space-size=2600/3072 bunx tsc --noEmit → proceso muerto sin salida (OOM kill)
bunx vitest run src/__tests__/api/cash-report-adjustments-disabled.test.ts
  → Test Files 1 passed (1) · Tests 13 passed (13) · Duration 1.86s  [VITEST_EXIT=0]
```

## 5. Censos estáticos (script de la misión `quality_baseline_metrics.py`)

```
src TS 1.353 · TSX 872 · total 2.225 · rutas API 330 · migraciones 683 (última: 20261219120000_cp_sys001_enable_rls_four_tables.sql)
test files src 623 · specs E2E 110 · casos unit declarados 8.126 · casos E2E declarados 1.013
service_role: 50 archivos bajo src/app/api · 12 en src/server · createClient inline 23
commits 6.234 · deps 130+26 dev · MD 1.479 · worklogs 62 · TODO/FIXME en src: 172 archivos
```

## 6. Inventario documental (script de la misión `doc_inventory.py`)

```
1.501 documentos (1.494 .md + 7 json/yaml gobernanza) · 13.661.097 bytes
Por categoría preliminar: HISTÓRICO 1.297 · ACTIVO 120 · CANÓNICO 33 · REFERENCIAL 10 · SIN_CLASIFICAR 41
Top tamaño: docs/audits/E2E-DATA-CLEANUP-INVENTORY.md (434 KB) · COSTPRO_MULTICASHIER_DESIGN_002.md (300 KB) · RISK-REGISTER.md (157 KB)
```

## 7. Validación de enlaces internos (script de la misión `validate_doc_links.py`)

Ejecutado sobre: README.md, docs/README.md, docs/governance/*.md (7),
ROADMAP.md y el expediente de la misión. Reglas: se comprueban los enlaces Markdown relativos
(ruta entre paréntesis) contra el árbol del worktree; las anclas de sección no se validan
(limitación declarada). Resultado final tras corrección de rutas: **0 enlaces rotos**
(primera pasada: 8 rotos por rutas relativas equivocadas en docs/README.md y docs/governance/README.md,
corregidos en el mismo commit).

## 8. Escaneo de secretos sobre el diff

```
git diff origin/main...HEAD + archivos nuevos, contra los patrones de credenciales del
repo (PAT de GitHub, claves secretas/publicables de Supabase, token de acceso, JWT,
URL con token embebido y contraseña de BD — prefijos definidos en el prompt de sesión):
→ 0 coincidencias (verificado también con el patrón de riesgo R-35 de risk-scan: solo
  el hit histórico preexistente audit-evidence/20260911-…/03-remote-refs.txt, que es
  el secreto YA versionado que motivó OI-007 — no añadido por esta misión)
```
