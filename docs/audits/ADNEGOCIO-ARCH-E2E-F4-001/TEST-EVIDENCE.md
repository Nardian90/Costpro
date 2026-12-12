# ADNEGOCIO-ARCH-E2E-F4-001 — Evidencia de pruebas (FASE 7) e integración (FASE 9)

**HEAD ejecutado:** `cc658fd93` (rama `fix/arch-e2e-f4-payroll-fidelity`, base `86f1d8b06` = `origin/main`).
**Entorno:** app local (PM2) apuntando a CostproE2E (`lguovmvrozxgssupkwpf`, swap `.env.e2e-run` según `docs/e2e/EJECUCION_LOCAL_AISLADA.md`); guard de aislamiento fail-closed en global-setup. Al cierre de la sesión el servidor quedó con el `.env` PRINCIPAL activo (health 200 verificado).

## 1. Gates estáticos y unitarios (locales, HEAD `cc658fd93`)

| Gate | Resultado |
|---|---|
| `bunx tsc --noEmit` | **PASS** (0 errores) |
| `bun run lint` | **PASS** (0 errores; 1717 warnings preexistentes documentados) |
| Unit — nómina (`payrolls-columns`, `payrolls-pdf-evidence`, `payrolls-workers-integration-route`, `worker-search-select`) | **55/55 PASS** |
| Unit — migraciones (74 archivos) | **907/907 PASS** |
| SEC-TS gate (`ci-gate-ts-checks.js`) | **PASS** |
| Destructive guard (CP-INFRA-020) | **PASS** |
| Business Rules gate (CP-BRA-001) | **PASS** |
| Security contract (Capa C) | **PASS** |
| `node scripts/lib/check-writers.mjs` | **PASS** (364 escritores declarados; `verify-e2e-fidelity.mjs` nuevo → isolationProtected con guard canónico) |
| `node scripts/e2e/build-migrations-replay.mjs --check` | **MATCH** (manifiesto 259 migraciones, sin deriva) |
| `node scripts/e2e/check-e2e-config.mjs --target project` | **OK** |
| `node scripts/e2e/verify-remote-e2e.mjs` | **OK — base aislada PREPARADA** |

## 2. Gates de fidelidad H-04 (nuevos)

| Gate | Resultado | Detalle |
|---|---|---|
| `verify-e2e-fidelity.mjs --mode=full` (Management API; prod READ-ONLY) | **7/7 PASS** | F1 cuerpos prod↔E2E: **674 idénticas + 12 divergencias declaradas** (2 cuerpos §11g stream-ahead `fin_compute_metrics`/`update_payment_status`; firma `create_sale_v2` /36↔/37; 3 funciones solo-E2E §11g; 5 helpers `e2e_*`; 1 solo-prod `create_sale_v2` /36) — **cero divergencia no declarada** · F2.a 0 SD con anon/PUBLIC · F2.b 5/5 service-role-only · F3 8/8 políticas + RLS FORCED 4/4 · F4 guards 9/9. Evidencia: `audit-evidence/INFRA-011/remote/e2e-fidelity.json` |
| `verify-e2e-fidelity.mjs --mode=ci` (PostgREST, 4 secrets) | **3/3 PASS** | C1 centinela · C2 anon sin EXECUTE 9/9 · C3 service_role ejecuta contrato 3/3 |
| `verify-payroll-privacy-pg.mjs` (matriz RLS/RPC nómina) | **36/36 PASS** | Antes de la corrección (control negativo contra el estado drift): **16/36** — la regresión es detectable. Fixture limpiado (delta 0) |

## 3. Suite E2E aislada (filtro del workflow + payroll-fidelity; HEAD `cc658fd93`)

```
bunx playwright test --project=core --retries=0 \
  'health-api|isolated-db-sentinel|auth.spec.ts|data-hygiene-probe|isolation-proof|inventory.spec.ts|
   pos-checkout|inventory-integrity|fc-template-picker|cpfin-reconciliation-tab|fin011-financial-cycle|
   catalog-write-gateway|warehouse-material-request|roles-gateway|b8-void-policy|parties-gateway|
   transaction-taxes|transfers-flow|ptxxx-contracts|arch-sec-f1-bola|payroll-fidelity'
```

**Resultado final: 252/252 PASS · 0 failed · 0 flaky · 0 skipped · 17,1 min.**
Incluye el spec nuevo `payroll-fidelity.spec.ts` (14 tests: 401 sin sesión; P1 clerk → 403 `ERR_UNAUTHORIZED` en crear; P2 admin → 201; P3 admin-de-solo-tienda-A cross-store → 403; P3b legítima en su tienda → 201; P4/P4b confirm denegado/legítimo; P5/P6/P7 contabilizar/pagar/anular denegados; P8/P9 tarifa denegada/legítima; R1 clerk lee 0 por RLS; R2 admin lee ≥1).

**Guardrail de aislamiento y net delta:**

```
node e2e/scripts/data-hygiene-guard.cjs
→ PASS — net delta = 0 (stores=0 users=0; 5 tiendas protegidas por config intactas)
```

Corridas intermedias documentadas: el primer run completo terminó 241 PASS / 3 FAIL (1 timeout ambiental de `afterAll` en `b8-void-policy` bajo carga del sandbox — re-ejecutado aislado: **21/21 PASS** — y 2 defectos del spec nuevo corregidos: código de éxito 201 y flujo de nómina confirmada para P5/P6, más un residual de un run previo limpiado con el RPC canónico `e2e_hard_delete_user`). La corrida final sobre el HEAD definitivo es la reportada arriba: **252/252**.

## 4. Verificación de las 9 funciones contra CostproE2E (post-corrección)

| Función | Cuerpo == producción | Guard esperado | Prueba funcional |
|---|---|---|---|
| create_payroll | SÍ | `can_manage_payroll_as` ✓ | L2 D9/D10 (admin sí), D1-D3 (no-admin no), L3 P1/P2/P3/P3b |
| update_payroll | SÍ | ✓ | L2 (fixtures update) |
| confirm_payroll | SÍ | ✓ | L2 D5, L3 P4/P4b |
| account_payroll | SÍ | ✓ | L2 D8, L3 P5 |
| mark_payroll_paid | SÍ | ✓ | L2 D7, L3 P6 |
| void_payroll | SÍ | ✓ | L2 D6, L3 P7 |
| set_worker_salary_rate | SÍ | ✓ | L2 D4/D11, L3 P8/P9 |
| activate_master_product | SÍ | `ERR_LOCAL_CONFLICT` ✓ | L1-F1/F4 + spec catálogo maestro (20 escenarios) |
| is_party_store_connected | SÍ | guard de identidad ✓ | L1-F1/F4/C3 + L4 |

## 5. FASE 9 — Integración (GitHub)

- Diferencia completa revisada; **escaneo de secretos: CERO coincidencias** (`github_pat_`, `sb_secret_`, `sbp_`, `sb_publishable_`, `eyJhbGciOi`, contraseñas de BD); sin `.env` en el diff.
- Rama `fix/arch-e2e-f4-payroll-fidelity` (1 commit `cc658fd93`), PR dirigido a `main` — estado final: **ver abajo (sección GitHub del informe de la misión)**.
- Checks obligatorios: CI (TypeCheck/Lint/Unit/Build + gates), SQL Security Gate (sin cambios de SQL en `supabase/migrations/` — el workflow no se dispara por rutas), E2E Aislado (corre con el filtro nuevo en el PR).
- Sin `continue-on-error`, sin excepciones de CI.

## 6. Rollback

Los cambios de repositorio son aditivos (gate + spec + docs + comentarios) — revertibles con `git revert`. El estado de la BD aislada se restaura al estado drift con la re-aplicación de `20261112180000` (prohibido: era el defecto); no existe escenario de rollback legítimo del estado fiel — si se requiere, el expediente documenta el estado PRE completo (evidencia `f4-fase12-inventario.json`).
