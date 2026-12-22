# QUALITY-BASELINE — Métricas verificables del repositorio

> **Fotografía oficial:** 2026-12-22 (13:00–13:35 UTC) · SHA `d982c8ce0` (`origin/main`,
> merge PR #1899) · worktree limpio de la misión (sin cambios aplicados al medir).
> Método: cada cifra cita **comando reproducible + fecha + SHA + alcance + exclusiones**.
> Las cifras históricas se citan con su fecha y NO se promedian con las actuales.
> Clasificación: **MEASURED-LOCAL** (medido aquí), **VERIFIED-GITHUB** (GitHub/Vercel),
> **REPORTED-UNVERIFIED** (histórico sin re-medición), **NOT-ASSESSED**.

---

## 1. Tamaño y estructura del repositorio

| Métrica | Valor | Método | Clase |
|---|---|---|---|
| Archivos TS en `src/` | 1.353 | `rg --files -g 'src/**/*.ts' -g '!node_modules'` | MEASURED-LOCAL |
| Archivos TSX en `src/` | 872 | `rg --files -g 'src/**/*.tsx'` | MEASURED-LOCAL |
| Total TS/TSX en `src/` | **2.225** | suma de los dos censos | MEASURED-LOCAL |
| Rutas API (`route.ts`) | **330** | `rg --files -g 'src/app/api/**/route.ts'` | MEASURED-LOCAL |
| Migraciones SQL | **683** | `ls supabase/migrations/*.sql \| wc -l` · última: `20261219120000_cp_sys001_enable_rls_four_tables.sql` | MEASURED-LOCAL |
| Scripts CI/ops (`scripts/`) | 615 | `rg --files -g 'scripts/**/*.{mjs,js,cjs,ts,py,sh}'` | MEASURED-LOCAL |
| Documentos Markdown | **1.494** + 7 JSON/YAML de gobernanza (**1.501 censados**) | Censo pre-misión sobre el árbol completo: `git ls-tree -r d982c8ce0 --name-only \| grep '\.md$'` (≈ `doc_inventory.py`, CSV del expediente). Nota de alcance: `rg --files -g '**/*.md'` devuelve **1.479** porque excluye por defecto 2 archivos de `.github/` (directorio oculto) y 13 en `audit-evidence/20260828/download/` (patrón `download/` de `.gitignore` aplicado por rg aunque los archivos están versionados) — reconciliación completa en EVIDENCIA-METRICAS §9 | MEASURED-LOCAL |
| Worklogs | 62 | `ls worklog/*.md` | MEASURED-LOCAL |
| Commits totales | 6.234 | `git rev-list --count HEAD` | MEASURED-LOCAL |
| Dependencias directas / dev | 130 / 26 | `package.json` | MEASURED-LOCAL |
| Archivos `src/` con TODO/FIXME | 172 | `rg -l 'TODO\|FIXME' src --glob '*.ts' --glob '*.tsx'` (247 en todo el repo según higiene de risk-scan) | MEASURED-LOCAL |

## 2. Pruebas

| Métrica | Valor | Método | Clase |
|---|---|---|---|
| Archivos de test unitarios | **623** | `rg --files -g 'src/**/*.test.{ts,tsx}'` | MEASURED-LOCAL |
| Casos declarados (unit) | **8.126** | `rg -o '\b(it\|test)\(' src --glob '*.test.*' \| wc -l` — **censo estático de casos declarados, NO ejecutados** | MEASURED-LOCAL |
| Specs E2E | 110 | `rg --files -g 'e2e/**/*.spec.ts'` | MEASURED-LOCAL |
| Casos declarados (E2E) | 1.013 | `rg -o '\btest\(' e2e --glob '*.spec.ts' \| wc -l` (censo estático) | MEASURED-LOCAL |
| **Ejecución completa de la suite** | **No re-ejecutada en esta fotografía** | R-38 bloquea CI; el sandbox (2 núcleos/3,9 GB) no ejecuta la suite completa con garantías y la misión es documental (regla: no ejecutar la suite si no es necesaria) | NOT-ASSESSED |
| Última ejecución verde de CI+TC+E2E | 2026-12-20 22:56–22:57Z | runs GitHub 50691660693 (CI), 50691660713 (Test Coverage), 50691660688 (E2E Aislado) sobre `fb6c9202` (branch `docs/risk-reconcile-20261220`); CI del fix R-37: run 50691559001 SUCCESS sobre `c2c78c176` | VERIFIED-GITHUB |
| Tests de main actual (`d982c8ce0`) | Batería del fix P2: **13/13 PASS** (1,86 s) | `bunx vitest run src/__tests__/api/cash-report-adjustments-disabled.test.ts` | MEASURED-LOCAL |
| Referencia histórica (no vigente) | «8.234 tests OK» (F10, 2026-12-19) | worklog F10/PR #1891 | REPORTED-UNVERIFIED |

## 3. Calidad de código

| Métrica | Valor | Método | Clase |
|---|---|---|---|
| ESLint | **0 errores / 1.717 warnings** (12 auto-arreglables) | `bun run lint` (eslint .) — 2026-12-22 sobre `d982c8ce0`; misma cifra que la medición histórica (deuda estable) | MEASURED-LOCAL |
| TypeScript (tsc --noEmit) | **No ejecutable en sandbox**: exit 134 (OOM) con heap 2048/2600 MB en 2 núcleos/3,9 GB — limitación documentada históricamente en ROADMAP §4.1 | `NODE_OPTIONS=--max-old-space-size=2048 bunx tsc --noEmit` → exit 134 | MEASURED-LOCAL (de la limitación) |
| Compensación de tipos | Vercel producción READY sobre `d982c8ce` — `next build` con type-check activo (config: `ignoreBuildErrors` solo si `PERF_AUDIT_BUILD=1`) | API Vercel (dpl_2Y53mw) | VERIFIED-GITHUB |
| Última verificación tsc con heap 4096 | SUCCESS (615 test files analizados) — run 50691559001 del 2026-12-20 22:56Z (branch R-37, ci.yml idéntico a main) | API GitHub | VERIFIED-GITHUB |

## 4. Gates estáticos de seguridad y arquitectura (herramientas propias del repo, 2026-12-22)

| Gate | Resultado | Comando |
|---|---|---|
| TS security checks (incl. CSRF/rate-limit checks 6+7) | **PASS** | `node scripts/ci-gate-ts-checks.js` |
| Writers Supabase declarados | **PASS** — 382/615 archivos: 124 guard producción + 91 guard E2E + 169 excepciones | `node scripts/lib/check-writers.mjs` |
| Rutas con auth (SEC-003) | **PASS** — cobertura completa (4 públicas documentadas) | `node scripts/audit-route-auth.cjs` |
| BOLA guards | **PASS** — 12/12 endpoints | `node scripts/bola-contract-test.cjs` |
| Contrato estático BD↔migraciones | **PASS** — 238/238 representadas; 0 divergencias bloqueantes; 3 warnings MEDIUM/LOW | `node scripts/security-contract-test-static.cjs` |
| Audit de dependencias | **PASS** — 0 critical/0 high; 3 MODERATE (glob GHSA-qxr8-q827-836c; minimatch GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4) | `node scripts/ci/audit-gate.mjs` |
| **UI-Supabase (accesos directos UI→tabla)** | **PASS — línea base 277 puntos en 101 archivos** (207 población protegida + 70 UI-alcanzables R1; 163 call + 14 call-unclassified + 9 import-dynamic + 91 import-static) | `node scripts/ci-gate-ui-supabase.js` (con `typescript` de devDeps; requiere `bun install`) |
| Risk scan (ciclo diario) | Esquema+consistencia OK; 39 riesgos; 20 sondas. **`--strict` exit 1**: cola de 5 riesgos sondeados aún abiertos (R-30/R-32/R-33/R-35/R-36-local) — ver OPEN-ITEMS OI-003/OI-027/OI-028 | `node scripts/quality/risk-scan.mjs [--strict]` |

**Evolución de la línea base UI-Supabase** (accesos directos UI→tabla permitidos): 438 (pre-pilotos)
→ 293 (pilotos 007-010, 2026-12-12) → 283 (F6a) → 277 (hoy). Fuente: ROADMAP §5 + medición local.

## 5. service_role y superficie de acceso a datos

| Métrica | Valor | Método | Clase |
|---|---|---|---|
| Archivos bajo `src/app/api` que mencionan service_role | 50 (incluye comentarios — cifra orientativa) | `rg -l 'service_role\|SUPABASE_SERVICE_ROLE' src/app/api --glob '*.ts'` | MEASURED-LOCAL |
| Servicios de dominio (`src/server/*`) con service_role | 12 | `rg -l … src/server` | MEASURED-LOCAL |
| Archivos API con `createClient` inline | 23 | `rg -c 'createClient' src/app/api` | MEASURED-LOCAL |
| Población certificada F8 (rutas service-role artesanales) | **67** (B-2 §6/H-06, 2026-12-09) — la familia cash-report salió de la población en F7 | METRICS.json / ROADMAP F8 | REPORTED-UNVERIFIED (cifra histórica con fecha) |

## 6. Riesgos y deuda (resumen; fuente canónica: RISK-REGISTER v2.36, 2026-12-21)

| Estado del registro | Nº | Detalle |
|---|---|---|
| VERIFIED | 23 | verificados con evidencia |
| OPEN | 12 | 8 AUTO + 3 HUMAN (R-13, R-28, R-38) + 1 HYBRID (R-35) |
| SOLVED (pendientes de verificación) | 3 | R-23/R-24/R-34 — **migraciones stream-ahead pendientes §11g** |
| ACCEPTED | 1 | R-31 (churn de funciones) |
| **Total** | **39** | 20 sondas automatizadas. **Sin riesgos P1 abiertos**: el único P1 del registro (R-36, branch protection) está VERIFIED; los OPEN de mayor prioridad son P2 (R-13, R-21, R-33, R-35) |

## 7. Infraestructura de verificación

| Sistema | Estado (2026-12-22) |
|---|---|
| GitHub Actions | **Roto al arranque** (R-38, desde 2026-12-20 ~23:59Z): 0 pasos, `runner_id=0`, ~8 s. Últimos verdes: 2026-12-20 22:57Z. Los merges del 2026-12-22 entraron sin checks (check-runs vacíos en `8c98f572b`). |
| Vercel | **Producción READY** sobre `d982c8ce` (dpl_2Y53mw); previews previos también READY en `8c98f572`/`49799566` (la identidad Git del propietario quedó restaurada — commit `497995665`). |
| Sandbox local | 2 núcleos / 3,9 GB RAM / 7,1 GB disco libre: vitest por batería OK, ESLint OK, tsc OOM (limitación documentada). |

## 8. Limitaciones de esta medición

1. **Sin acceso a BD** en esta misión: ninguna cifra de producción fue re-medida (fidelidad,
   ledger-sync-check, allowlists SQL en vivo → estado del 2026-12-16/18 citado como VERIFIED
   histórico o REPORTED según fecha).
2. **CI no ejecutable** (R-38): la suite completa no corre ni en remoto ni con garantías locales.
3. **Censo de casos de test = declaraciones**, no ejecuciones (método explícito arriba).
4. Los conteos `rg` incluyen comentarios salvo indicación (método citado por fila).
5. Vercel READY certifica `next build` (con type-check), no la suite de tests.
6. **Alcance de enumeración:** los conteos con `rg --files` omiten por defecto directorios ocultos y
   rutas que casan con `.gitignore` (aunque estén versionadas); el censo documental completo usa
   el árbol Git. Ambas cifras se citan con su método (ver §1 y EVIDENCIA-METRICAS §9) y NO se
   mezclan.

---

*Baseline creada por `ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001`.
Para re-medir: expediente de la misión (`EVIDENCIA-METRICAS.md`) contiene los comandos y salidas.*
