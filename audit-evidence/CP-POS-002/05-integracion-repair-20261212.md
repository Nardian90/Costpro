# CP-POS-002 (R-08) — Reparación de integración del PR #1814 contra main (2026-12-12)

Misión: **ADNEGOCIO-R08-INTEGRATION-REPAIR-001**. Objetivo exclusivo: reparar los
conflictos de integración del PR #1814 (`fix/risk-08-20261209`) para que R-08/POS-002
pueda fusionarse sobre el `main` vigente, SIN pérdida de cambios de `main`, sin
revertir trabajo previo y sin modificar el alcance funcional de R-08.

## 1. Estado inicial (FASE 0 — diagnóstico, todo [MEDIDO])

| Elemento | Valor |
|---|---|
| PR #1814 | `state=open`, `mergeable=false`, `mergeable_state=dirty` |
| HEAD rama | `5a13c6cda2ed8d412a7a0af931020d77878248ee` (11 commits, 5 archivos) |
| `origin/main` | `d73a8efb44b1604f37f7b7eee5bc53a3a5298af0` (merge PR #1821) |
| merge-base | `4d58e55e97e1a298808c383b71df74d121be2212` (merge PR #1817, D1-D4) |
| Avances de `main` no integrados | PR #1819 (docs cierre D1-D4 v2), PR #1820 (R-36 protección de main), PR #1821 (F4 fidelidad payroll BD aislada) |

Conflictos reales (verificados con merge de prueba en worktree):

- **ÚNICO conflicto de contenido**: `scripts/lib/writers.manifest.json`, reducido
  EXCLUSIVAMENTE al campo `_updated` (líneas 3–7); los arreglos (`guardProtected`,
  `isolationProtected`, `exceptions`) auto-mezclaban en unión válida.
- `audit-evidence/INFRA-011/e2e-migrations-manifest.json`: sin conflicto de Git
  (solo la rama lo modifica desde el merge-base), regenerado con el generador
  oficial para confirmar cero deriva.
- Los 3 archivos propios de R-08 (`scripts/r08/e2e-validate-r08.mjs`,
  `scripts/r08/validate-r08-reconciliation.mjs`,
  `supabase/migrations/20261209120000_cp_pos002_payment_distribution_reconciliation.sql`)
  sin interacción con `main` (nadie más los tocó).
- Trabajo local no publicado en la rama: **NINGUNO** (el checkout del sandbox
  estaba en otra rama de otra misión, con solo artefactos de modo de archivo,
  0 cambios de contenido).

## 2. Resolución aplicada (FASE 1 y 2)

### 2.1 Integración de main

- Merge commit (no rebase, no force): `dce03a76cf14d2b4d7b20e5a693b324aa23e823b`
  «merge(main): tercera integración de main d73a8efb4 …».
- Se conservan íntegros los cambios de los PR ya fusionados: #1816 (ARCH-SEC
  F1+F2), #1813 (ARCH-SEC F3), #1817 (D1-D4), #1820 (R-36), #1821 (F4) y #1819
  (docs). Verificación: `git diff --stat origin/main HEAD` muestra SOLO los 5
  archivos del PR #1814 — cero revertidos.

### 2.2 `scripts/lib/writers.manifest.json` — unión semántica

- Resolución del conflicto `_updated` con nota combinada que documenta la unión.
- Arreglos reconstruidos como: **archivo de `main` verbatim + inserción única de
  `scripts/r08/e2e-validate-r08.mjs`** en `isolationProtected` (posición
  alfabética, la misma que usó la rama original). Diferencia neta vs `main`:
  1 línea insertada + nota `_updated`.
- Verificación programática de unión vs AMBOS padres [MEDIDO]:
  `guardProtected` 122=122=122 (main=rama=resultado), `isolationProtected`
  75(main)/75(rama)→76(resultado), `exceptions` 169=169=169 — **cero entradas
  perdidas** por lado.
- Clasificación R-08: `e2e-validate-r08.mjs` = `isolationProtected` (usa el guard
  canónico `assert-isolated-db` contra CostproE2E — verificado en su código y por
  la ejecución real de la Fase 3). `validate-r08-reconciliation.mjs` queda FUERA
  del manifiesto: simulación pura en memoria, sin endpoint Supabase ni escrituras.
- Entradas de `main` conservadas (todas): `verify-e2e-fidelity.mjs`,
  `archsec-f3-battery-e2e.mjs`, `archsec-d1d4-battery-e2e.mjs`
  (isolationProtected), `archsec-f2-apply.mjs`, `archsec-f3-apply-prod.mjs`,
  `archsec-d1d4-apply-prod.mjs` (guardProtected) y las 169 excepciones.
- `node scripts/lib/check-writers.mjs` → **CHECK-WRITERS OK** (122/76/169) [MEDIDO].

### 2.3 `audit-evidence/INFRA-011/e2e-migrations-manifest.json` — generador oficial

- `node scripts/e2e/build-migrations-replay.mjs` (modo oficial de regeneración,
  sin parámetros inventados) → capa `.e2e-migrations/` regenerada y manifiesto
  copiado a la evidencia commiteada.
- `node scripts/e2e/build-migrations-replay.mjs --check` →
  **MATCH (sin deriva)** [MEDIDO], sha256 del manifiesto
  `c1553e45439bee53870ce33971f90e0437c812e9434c0d2b5d333c5b69d9c555`.
- Inventario: **260 migraciones incluidas** (259 de `main` + 1 de R-08), 675
  consideradas, 415 excluidas (409 cubiertas por baseline + 6 no SQL). R-08 en
  posición 257; las migraciones de seguridad/F4/D1-D4 de `main` conservadas.
- La regeneración produjo un archivo IDÉNTICO al ya commiteado en la rama
  (cero cambios de contenido tras el merge).

## 3. Validación funcional y de seguridad (FASE 3, todo [MEDIDO])

Cuerpo final de `create_sale_v2` en la migración R-08 (verificación programática):

1. **Firma /37** vigente (37 argumentos, con `p_transfer_pending`). ✔
2. **Paridad con el cuerpo saneado PTXXX-001** (`20261209010200_ptxxx_f3_create_sale_v2.sql`):
   el cuerpo de R-08 menos sus 11 declaraciones propias y menos el bloque §13.8
   (líneas 875–960 del cuerpo) es **IDÉNTICO byte a byte** al cuerpo F3. ✔
3. **Cero cláusulas ERRCODE PTxxx** prohibidas (grep = 0). ✔
4. **Bloque §13.8** presente y completo (RAISE en línea 952). ✔
5. **`ERR_PAYMENT_DISTRIBUTION_MISMATCH`** presente (RAISE + cabecera). ✔
6. **Guard antes de cualquier escritura financiera**: §13.8 (875–960) precede a
   §15/§16/§17 (primer INSERT en `transactions` en 1118). El INSERT temprano en
   `idempotency_registry` (279) es comportamiento preexistente certificado
   (misma posición exacta en F3, línea 268) con semántica transaccional atómica:
   la batería demostró conteo de `idempotency_registry` sin cambios tras los
   rechazos T2/T3 (ROLLBACK global de la RPC). ✔
7. **SECURITY DEFINER + `SET search_path TO 'public','pg_temp'`** conservados. ✔
8. **ACL espejo**: anon SIN execute, service_role CON execute (batería, fase ACL). ✔

Flujos certificados fuera del alcance del guard — conservados (batería 10/10):
vuelto (T1 con settlement change), incidencias (canal pools §14 no tocado),
transferencia pendiente (incluida en ambos lados, caso D de la simulación),
canal legacy sin filas (T4 éxito sin regresión), idempotencia (T5), ruta canónica
de creación (T1).

Pruebas ejecutadas (comandos reales, resultados reales):

| Comando | Resultado |
|---|---|
| `bun test src/__tests__/migrations/ptxxx-001-saneamiento-migration.test.ts` | **23 pass / 0 fail** (59 expect) — bun 1.3.14 |
| `node scripts/r08/validate-r08-reconciliation.mjs` | **9/9 casos OK** (A–I) |
| `node scripts/r08/e2e-validate-r08.mjs` (BD aislada CostproE2E, guard `assert-isolated-db`) | **10/10 checks OK** — PRE firma /37+guard, APPLY sin error, POST guard+firma, ACL espejo, T1 canónica éxito, T2 falsificada → `P0001 ERR_PAYMENT_DISTRIBUTION_MISMATCH`, T3 divergencia cash\|USD → ERR, T4 legacy éxito, T5 idempotente, HIGIENE conteos idénticos (transactions=29, payment_transactions=35, idempotency_registry=7821) — **cero residuos** (ROLLBACK por caso) |
| `node scripts/e2e/build-migrations-replay.mjs --check` | **MATCH** (digest `c1553e45…`) |
| `node scripts/lib/check-writers.mjs` | **CHECK-WRITERS OK** (122/76/169) |
| `node scripts/quality/risk-scan.mjs` | exit 0; sonda R-08: `ok=true`, `risk_still_open=false` (guard presente en la ÚLTIMA re-emisión de `create_sale_v2`) |

Escrituras de pruebas: EXCLUSIVAMENTE contra CostproE2E
(`lguovmvrozxgssupkwpf`) vía Management API con transacciones ROLLBACK por caso.
**Cero escrituras en producción** (CostproBD `wthkddeleylijmonclxg` intocada; el
guard canónico rechaza su ref sin conectar).

## 4. CI sobre los SHA publicados (FASE 4, [MEDIDO])

Todos los gates de seguridad/estáticos VERDES en ambos SHA desde la primera
corrida. Dos workflows unit fallaron inicialmente por flakiness PREEXISTENTE de
main (ver §5) y el E2E Aislado falló una vez por rate-limit de infraestructura
(dos corridas E2E completas consecutivas sobre el mismo proyecto aislado; el
delta entre ambos SHA es SOLO documental — 2 archivos .md). Tras re-ejecución
vía API fuera de las condiciones adversas: **10/10 check-runs SUCCESS en ambos
SHA**; **Vercel Preview READY** (deployment Preview success; el deployment
per-PR «failure→inactive» es patrón sistemático de Vercel, idéntico en el PR
#1821 fusionado en verde).

| Check (check-run) | dce03a76c (merge) | b18369373 (docs) |
|---|---|---|
| TypeCheck + Lint + Unit Tests + Build | SUCCESS (run 48916594361) | SUCCESS (run 48918186841) |
| Security Audit | SUCCESS (run 48916594386) | SUCCESS (run 48918186717) |
| TypeScript Security Checks | SUCCESS | SUCCESS |
| SQL Static Checks | SUCCESS (run 48916594448) | SUCCESS (run 48918186675) |
| SQL DB Security Checks | SUCCESS | SUCCESS |
| Allowlist Review | SUCCESS | SUCCESS |
| UI Supabase Direct Access Gate | SUCCESS | SUCCESS |
| Unit & Integration Tests | SUCCESS (run 48916594379) | SUCCESS (run 48918186649) |
| E2E Aislado (project) | SUCCESS (run 48916594742, 252 specs) | SUCCESS (run 48918186634, 252 specs, net delta 0) |
| Vercel Preview | READY | READY (deployment 8488236318) |

URLs: `https://github.com/Nardian90/Costpro/actions/runs/<run_id>`.

## 5. Hallazgos separados de la reparación (NO corregidos aquí, por regla 11)

1. **Flakiness de frontera de fecha en main**: `transfers-gateway-routes.test.ts`
   calcula «hoy» en UTC (`toISOString`) mientras la ruta valida contra el día de
   negocio **America/Havana** (`checkNotFutureOperationDate`). Entre 00:00 y
   05:00 UTC el test falla (422 vs 200). Reproducido en `origin/main` puro a las
   02:14 UTC; el CI de main pasó a las 20:22 UTC (fuera de ventana). Fix
   recomendado (mision aparte): alinear el helper `isoDay` del test al día de
   negocio Habana. Confirmado: 18/18 PASS a las 05:03 UTC (fechas alineadas).
2. **Rate-limit de E2E en corridas consecutivas**: dos suites E2E completas
   seguidas sobre CostproE2E pueden agotar cuota y provocar 429 en specs de
   checkout (2 specs de transaction-taxes). Recomendación: espaciar o
   serializar corridas E2E sobre el mismo proyecto aislado.

## 6. Resultado

- GitHub PR #1814 tras la reparación: `mergeable=true`, `mergeable_state=blocked`
  (únicamente por protección de rama R-36 / requerimiento de revisión del
  propietario; ya NO por conflictos — era `dirty`).
- El PR permanece ABIERTO para revisión y autorización del propietario (§6 fila 3
  de CERTIFICATION-POLICY: superficie POS-001 certificada).
- No se fusionó el PR. No se tocó el PR #1818 (R-09). No se aplicaron migraciones
  a producción. No se usó `--force`. Cero escrituras en producción.
