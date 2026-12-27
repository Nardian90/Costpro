# Branch Protection y CI — Estado REAL (2026-12-27)

> Este documento sustituye a la versión anterior, que estaba OBSOLETA (R-30):
> declaraba umbrales de cobertura ≥80% que no corresponden a `vitest.config.ts`
> y describía una configuración de branch protection que no existe. Todo el
> contenido de abajo fue verificado el 2026-12-25 (ciclo diario, registro v2.40) y las secciones 1-2 re-verificadas el 2026-12-27 (ADNEGOCIO-CI-R38-CLOSEOUT-001, registro v2.47).
> La sincronización doc ↔ config la vigila la sonda `R-30` de
> `scripts/quality/risk-scan.mjs` (comparación exacta de números).

## 1. Protección de `main` — estado real (verificado por API 2026-12-27)

| Hecho | Evidencia |
|---|---|
| Repositorio PÚBLICO | `GET /repos/Nardian90/Costpro` → `private: false`, `visibility: public` (decisión del propietario; la visibilidad no la gestiona ningún agente) |
| `main` CON protección activa | `GET /repos/Nardian90/Costpro/branches/main` → `protected: true` |
| Protección clásica restaurada | `GET .../branches/main/protection` → HTTP 200: PR requerido con **0 aprobaciones**, checks obligatorios **strict** con los contextos EXACTOS de los check-runs reales: `TypeCheck + Lint + Unit Tests + Build` · `Security Audit` (ambos jobs del workflow CI) y `Unit & Integration Tests` (job del workflow Test Coverage), `enforce_admins: true`, force-push bloqueado, borrado bloqueado, sin bypass de actores, `required_linear_history: false` (estrategia de merge commits conservada) |
| Aplicación | `PUT /branches/main/protection` HTTP 200 el 2026-12-27 (ADNEGOCIO-CI-R38-CLOSEOUT-001, política previa exacta de ADNEGOCIO-R36-MAIN-PROTECTION-001) + **lectura posterior** que confirma la política efectiva |
| Sonda del escáner | `REMOTE_CHECK=1 GITHUB_PAT=... node scripts/quality/risk-scan.mjs --probe R-36` → `protected=true` (riesgo cerrado) |

Histórico: la protección clásica fue APLICADA y verificada el 2026-12-12 (repo
público, expediente
[`R-36-BRANCH-PROTECTION-PROPOSAL.md`](./quality/business-rules/R-36-BRANCH-PROTECTION-PROPOSAL.md)).
Al volver el repo a privado (plan gratuito) GitHub retiró la protección —
**regresión detectada el 2026-12-25 y re-verificada el 12-26** (`protected:
false`; el endpoint respondía 403 «Upgrade to GitHub Pro or make this
repository public»). El 2026-12-27 el propietario hizo el repo **público de
nuevo** (alternativa 1 de las documentadas) y la protección fue restaurada con
la misma política, verificada por lectura posterior de la API. **R-36 VERIFIED**
en el registro v2.47; la sonda endurecida sigue vigilando la regresión diaria
(false / 403 / 404 / error = ABIERTO).

## 2. Requisitos de proceso vigentes (compensación mientras no hay enforcement)

- Ningún commit directo a `main`: rama `fix/...` + PR con evidencia (SOP §8,
  estándar CP-BRA-001).
- El gate de reglas de negocio de CI es fail-closed: rechaza el PR sin la sección
  `## Reglas de negocio afectadas (CP-BRA-001)` (aprendido en PR #1756).
- Escaneo de secretos del diff obligatorio antes de cada PR (patrones estrictos
  del SOP §8).
- Migraciones de BD idempotentes y E2E solo contra la BD aislada `CostproE2E`.

## 3. Workflows de CI reales (`.github/workflows/`, verificado 2026-12-25)

| Workflow | Fichero | Disparo | Qué hace |
|---|---|---|---|
| CI | `ci.yml` | push / pull_request | TypeCheck (`tsc --noEmit` con heap 4096, fix R-37) + ESLint + Unit Tests + gates de reglas de negocio |
| Test Coverage | `test-coverage.yml` | push / pull_request | Vitest con cobertura (umbrales de §4) |
| E2E Aislado (CostproE2E) | `e2e-isolated.yml` | push / pull_request | E2E contra la BD aislada `CostproE2E` (producción prohibida para E2E) |
| Security CI Gate | `security-gate.yml` | push / pull_request | Auditoría de seguridad del repo |
| SQL Security Gate | `sql-security-gate.yml` | push / pull_request | Chequeos estáticos SQL |
| Exchange rates capture (BCC + Diviza) | `exchange-rates-capture.yml` | schedule | Captura diaria de tasas de cambio |
| Daily AI System Audit | `daily-audit.yml` | schedule | Auditoría diaria del sistema con IA |

## 4. Umbrales de cobertura — sincronizados con `vitest.config.ts`

Valores leídos de `vitest.config.ts` (bloque `coverage.thresholds`):

| Ámbito | Lines | Functions | Branches | Statements |
|---|---|---|---|---|
| Global | ≥50% | ≥40% | ≥40% | ≥45% |
| `src/services/**` | ≥30% | ≥30% | — | — |
| `src/lib/cost-engine/**` | ≥40% | ≥40% | — | — |
| `src/app/api/**` | ≥50% | ≥45% | — | — |

Cualquier cambio de umbrales en `vitest.config.ts` DEBE actualizar esta tabla en
el mismo PR — la sonda `R-30` compara los números exactos de ambos lados.

## 5. Secretos que consumen los workflows (grep `secrets.*` verificado 2026-12-25)

`DATABASE_URL`, `E2E_ALLOWED_REMOTE_REF`, `E2E_SUPABASE_ANON_KEY`,
`E2E_SUPABASE_SERVICE_ROLE_KEY`, `E2E_SUPABASE_URL`, `GOOGLE_API_KEY`,
`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_ACCESS_TOKEN`,
`SUPABASE_SERVICE_ROLE_KEY`, `ZAI_API_KEY`, `ZAI_BASE_URL`.

Gestionarlos SOLO en GitHub Settings → Secrets; jamás en el repo ni en PRs.

## 6. Comandos útiles (local, `package.json`)

```bash
bun run test            # vitest run
bun run test:coverage   # cobertura con los umbrales de §4
bun run test:watch      # vitest en modo watch
bun run lint            # eslint .
bun run analyze         # bundle: ANALYZE=true next build
```
