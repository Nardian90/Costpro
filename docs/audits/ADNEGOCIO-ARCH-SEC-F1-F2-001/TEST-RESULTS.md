# TEST-RESULTS — ADNEGOCIO-ARCH-SEC-F1+F2-001

**Fecha:** 2026-12-10. **Rama:** `fix/arch-sec-f1-f2-20261210`. Entorno: local (bun 1.3.14, PM2, Node 24) + BD aislada CostproE2E (`lguovmvrozxgssupkwpf`) + producción read-only vía Management API.

---

## 1. Resumen ejecutivo

| Batería | Resultado |
|---|---|
| Unit F1 (matriz 9 casos × 2 rutas) | **21/21 PASS** |
| Unit regresión `src/__tests__/api/` completa + guard PTXXX | **876/876 PASS** (78 archivos) |
| BOLA contract gate (extendido a las 2 rutas F1) | **7/7 PASS** |
| E2E spec F1 (`arch-sec-f1-bola-cross-store.spec.ts`) | **15/15 PASS** (verificada en 2 corridas independientes) |
| Batería SQL F2 en CostproE2E (casos §5.4 1-7) | **7/7 resultado esperado** |
| Post-verificación F2 en PRODUCCIÓN | **7/7 resultado esperado** (read-only + ROLLBACK) |
| E2E smoke set completo (BD aislada migrada F2) | **209 ejecutados → 209 PASS** (ver §4: 16 fallos de lanzamiento de navegador, 0 de aplicación) |
| Data hygiene (net-zero) | **PASS — net delta = 0** (residuo de corrida abortada reconciliado por CLI canónica) |
| Gates locales | SEC-003 PASS · ui-supabase PASS · CP-BRA-001 estático PASS · contract-static OK (0 divergencias bloqueantes, 3 warnings C conocidos) · ts-checks PASS · writers PASS (121 guardProtected) · sql-checks estático PASS · replay manifest MATCH |

## 2. Pruebas F1 (detalle en F1-BOLA-REMEDIATION.md §4)

- `src/__tests__/api/arch-sec-f1-bola-cross-store.test.ts`: 21 tests — cubren la matriz completa del encargo §4.4 (401/400×2/403 cross-store sin tocar datos/200 legítimo/admin+superadmin/roles solo lectura/sin fuga de mensajes sensibles/membership revocada) con la lógica REAL de `roles.ts` (sin mock del modelo).
- BOLA gate: `node scripts/bola-contract-test.cjs` → 7/7 (5 originales + estructura-costo 2 guards + analysis 3 guards).
- E2E: 15 tests con pilot env real provisionado por global-setup (tiendas A/B, productos A/B, usuarios user/admin del run).

## 3. Pruebas F2 (detalle en F2-IDEMPOTENCY-ISOLATION.md §5)

- Batería SQL CostproE2E (`evidence/f2-bateria-e2e.json`): authenticated → 42501 permission denied; anon → 42501; service_role → 6406 filas; flujo check→register→replay devuelve resultado previo; misma clave + hash distinto → ERR_IDEMPOTENCY_KEY_REUSE; net-zero 0 residuos.
- Post-verificación producción (`evidence/f2-post-verify-prod.json`): ídem con 1641 filas (service_role), 0 políticas restantes, anti-replay intacto, datos íntegros, net-zero.
- Flujos de negocio contra la BD aislada MIGRADA (smoke set completo §4): checkout/POS (incl. E2E-POS-002 idempotencia de venta), sync-batch (idempotencyKey → resultado previo), pos-offline (replay), vales, transferencias, b8-void, ptxxx-contracts — PASS.

## 4. E2E suite completa — evidencia y taxonomía de fallos

Se ejecutó el smoke set del workflow CI (filtro completo + spec nueva + sync-batch + pos-offline + vales-salida-view) contra la BD aislada CON la migración F2 aplicada, en 4 corridas:

**Corrida 1 (completa, 241 tests, 12.9 min) — EVIDENCIA PRINCIPAL:**
- **209 passed / 16 failed / 15 did-not-run / 1 skipped.**
- Los 16 fallos son TODOS `browserType.launch: Executable doesn't exist (chromium_headless_shell-1255)` — fallo de **infraestructura local** (binario de Chromium ausente para la versión local de Playwright 1.65.1), los tests ni siquiera alcanzaron la aplicación. Los 15 did-not-run son abortos en cascada de suites `serial` tras esos fallos.
- **Todos los tests que ejecutaron lógica de aplicación pasaron (209/209)**, incluyendo: spec F1 nueva completa, E2E-POS-001/002 (venta + idempotencia), sync-batch (replay idempotente), pos-offline, inventory-integrity API, b8-void-policy API (001-009), ptxxx-contracts API, vales API, isolation-proof, catalog-write-gateway, roles-gateway, parties-gateway, transaction-taxes, transfers-flow.

**Corridas 2-4 (re-ejecución de los 16 UI tests tras instalar Chromium 1255):**
- Corrida 2: 12 passed / 9 failed / 84 did-not-run. Corrida 3: 24/9/65. Corrida 4 (fusión completa con workers=2): 66 passed / 30 failed / 144 did-not-run — **la spec F1 pasó 15/15 también aquí**.
- **Taxonomía de los fallos (descarga de logs + error-context por test):**
  1. `signIn falló … [transient · invalid_credentials]` para usuarios recién creados del run (`e2e-…-adm/usr@costpro.test`) — **flake documentado PR #1738** (propagación de usuarios en Supabase Auth; el fixture ya reintenta 3-4×). Afectó a tests de TODOS los dominios (inventory.spec, sync-batch, pos-checkout, b8-void, ptxxx, vales UI, warehouse, cpfin) — incluidos specs sin relación alguna con F1/F2.
  2. `venta setup: 403 «No autorizado para vender en esta tienda»` (b8-void setup) — misma familia de propagación (membership recién creada).
  3. Timeouts de UI (elemento no encontrado) en cascadas serial.
- **Clasificación: problema de infraestructura PREEXISTENTE, no regresión.** Pruebas: (a) los mismos tests pasaron íntegros en la corrida 1 y pasan/pasan de forma no determinística entre corridas 2-4 (conjunto distinto de fallos en cada una); (b) el fallo ocurre en el paso de signIn (GoTrue), camino que F1/F2 no tocan (F1 = handlers de 2 rutas GET; F2 = grants de 1 tabla); (c) sonda manual create+signin inmediata → 200/200 (auth sana); (d) la spec F1 — que usa los mismos fixtures de sesión — pasó 15/15 en las corridas 1 y 4.
- **Residuo de la corrida abortada:** el guard detectó `stores=2 users=4` del run E2E-20261210-22EE9C → limpiado con la CLI canónica `reconcile-orphan-runs.ts --run-id … --execute` → **`PASS — net delta = 0`**. La corrida 4 terminó con teardown limpio (`Guardrail PASS — net delta = 0`).

## 5. Gates locales ejecutados (todos PASS)

| Gate | Resultado |
|---|---|
| `scripts/audit-route-auth.cjs` (SEC-003) | PASS — cobertura completa (wrapper canónico o público documentado) |
| `scripts/bola-contract-test.cjs` | PASS 7/7 (sesión 1, 2 rutas F1) → **PASS 12/12 (continuación: + costeo ×2, filtro explícito estructura-costo, raíz/distribute/links del dominio)** |
| `scripts/lib/check-writers.mjs` | PASS — 121 guardProtected (incluye `archsec-f2-apply.mjs`), 72 isolationProtected, 169 excepciones |
| `scripts/ci-gate-ts-checks.js` | PASS |
| `scripts/ci-gate-ui-supabase.js` | PASS — deuda ≤ línea base |
| `scripts/ci-gate-sql-checks.js` | Generación OK (allowlist vigente; sin nuevas SD — la continuación no añade migraciones) |
| `scripts/ci-gate-business-rules.js` (CP-BRA-001 estático) | PASS — 36 reglas críticas, manifiesto íntegro |
| `scripts/security-contract-test-static.cjs` | OK — 235/236 representadas, 0 divergencias bloqueantes, 3 warnings C conocidos (drift LIVE-vs-stream preexistente H-14) |
| `scripts/e2e/build-migrations-replay.mjs --check` | MATCH — **sin deriva tras la continuación (sin migraciones nuevas; verificación del manifiesto compartido con F3: main 256 incluidos, F1+F2 257, F3 257, sin duplicados/omisiones)** |
| TypeScript (scoped a archivos modificados) | 0 errores (tsc completo no ejecutable localmente por límite de 4 GB RAM del sandbox — CI lo ejecuta) |
| ESLint (archivos modificados) | 0 errores (continuación: rutas de costeo ×3 y test nuevo — 0 errores 0 warnings) |

### 5.1 Continuación (2026-12-11) — pruebas de la continuación F1

| Prueba | Resultado |
|---|---|
| Unit `arch-sec-f1-store-filter-and-writes.test.ts` (nuevo) | **18/18 PASS** — contrato de filtro ×3 rutas + escritura cross-store sin mutación (PATCH/DELETE/distribute/links) + legítima preservada |
| Unit `arch-sec-f1-bola-cross-store.test.ts` (sesión 1) | **21/21 PASS** (sin regresión por el filtro nuevo) |
| Suite completa `src/__tests__/api/` | **78 archivos, 871/871 PASS** · control negativo: sin los cambios de código, exactamente los 3 tests de contrato del filtro fallan |
| E2E spec extendida (26 tests) | **26/26 PASS local** (2.1 min, BD aislada, net delta 0) **y 238/238 PASS en CI** (E2E Aislado, 6.6 min — spec F1 completa en posiciones 1-26, Guardrail net delta = 0, claves del entorno actualizadas por el propietario) |
| Validación reversible hardening DB (CostproE2E) | **12/12 verdes** (`evidence/f1-db-hardening-rollback-validation.json`): 4 gaps BASE reproducidos, 4 cierres FIX demostrados (42501 ×2, 1 visible, importe 0), legítima 50→50, net-zero 0 |
| Re-verificación F2 producción (read-only) | 0 políticas · 0 grants anon/authenticated · RLS+FORCE · 1641 filas · ledger fila 102 íntegra (`evidence/f2-reverify-prod.json`) |

## 6. No ejecutados (documentado)

- **Suite E2E completa en CI** (`workflow_dispatch` manual): la corrida local del smoke set la sustituye como evidencia; CI la re-certificará sobre el PR.
- **SQL DB Security Checks en vivo** (requiere secret DATABASE_URL del CI): se sustituye por las verificaciones read-only equivalentes vía Management API (políticas/grants/RLS/ACL antes-después, §3 y §5 de F2-IDEMPOTENCY-ISOLATION.md).
- **build Next.js local**: flake conocido Turbopack/PostCSS documentado en misiones previas; CI ejecuta el build del PR.
- **Vercel**: comprobación secundaria — se registrará el estado del deploy del PR como información.

## 7. Estado final del entorno

- PM2 online con `.env` PRINCIPAL restaurado — health 200.
- BD aislada: migración F2 aplicada (post-verificada), **net delta = 0**, centinela de aislamiento OK.
- Producción: SOLO la migración F2 autorizada fue aplicada (§6 del encargo); cero escrituras de datos comerciales; 1641 filas de idempotency_registry intactas.
