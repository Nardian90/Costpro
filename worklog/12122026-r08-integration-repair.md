# Worklog — 12/12/2026 — ADNEGOCIO-R08-INTEGRATION-REPAIR-001: reparación de integración del PR #1814 contra main (R-08 / POS-002)

**Misión:** reparar exclusivamente los conflictos de integración del PR #1814
(`fix/risk-08-20261209`, implementación R-08/POS-002) contra el `main` actualizado,
sin perder cambios de `main`, sin eliminar trabajo previo y sin modificar el
alcance funcional de R-08. El PR queda ABIERTO para revisión del propietario.
**Reglas respetadas:** nada directo sobre `main`; merge commit (sin rebase/force);
PR #1818 (R-09) intocado; migración R-09 intocada; cero escrituras en producción;
pruebas con escritura SOLO contra CostproE2E con guard canónico; sin sustituir
archivos completos por versiones viejas; sin tocar reglas de negocio ajenas a R-08.

## Fase 0 — Diagnóstico [MEDIDO]

| Elemento | Estado inicial |
|---|---|
| PR #1814 | open, `mergeable=false`, `mergeable_state=dirty`, 11 commits, 5 archivos |
| HEAD rama | `5a13c6cda2ed8d412a7a0af931020d77878248ee` |
| `origin/main` | `d73a8efb44b1604f37f7b7eee5bc53a3a5298af0` (merge PR #1821 F4) |
| merge-base | `4d58e55e97e1a298808c383b71df74d121be2212` (merge PR #1817 D1-D4) |
| `main` no integrado | PR #1819 (docs D1-D4 v2), PR #1820 (R-36 protección main), PR #1821 (F4 payroll) |

Merge de prueba en worktree → **único conflicto de contenido**:
`scripts/lib/writers.manifest.json`, EXCLUSIVAMENTE el campo `_updated` (los tres
arreglos auto-mezclaban en unión válida). `e2e-migrations-manifest.json` sin
conflicto Git (solo la rama lo toca). Los 3 archivos propios de R-08 sin
interacción. Trabajo local no publicado en la rama: NINGUNO (0 cambios de
contenido; el checkout del sandbox estaba en otra rama de otra misión).

## Fase 1 — Integración de main

- Merge commit `dce03a76cf14d2b4d7b20e5a693b324aa23e823b` (tercera integración de
  la rama; historial preservado, sin rebase ni force).
- Conservación íntegra verificada de #1816 (F1+F2), #1813 (F3), #1817 (D1-D4),
  #1820 (R-36), #1821 (F4), #1819 (docs): `git diff --stat origin/main HEAD`
  muestra SOLO los 5 archivos del PR #1814; cero revertidos.

## Fase 2 — Archivos compartidos

### `scripts/lib/writers.manifest.json` (unión semántica)

- Conflicto `_updated` resuelto con nota combinada documentando la unión.
- Arreglos reconstruidos: **`main` verbatim + inserción única de
  `scripts/r08/e2e-validate-r08.mjs`** en `isolationProtected` (posición
  alfabética idéntica a la de la rama original). Diferencia neta vs `main`:
  1 línea + nota.
- Unión verificada programáticamente contra AMBOS padres [MEDIDO]:
  guardProtected 122=122=122; isolationProtected 75/75→76; exceptions 169=169=169;
  **cero entradas perdidas**.
- Clasificación R-08 correcta: `e2e-validate-r08.mjs` = isolationProtected (usa
  guard canónico `assert-isolated-db`, demostrado en ejecución real);
  `validate-r08-reconciliation.mjs` FUERA del manifiesto (simulación pura en
  memoria, sin endpoint Supabase — correcto según la regla del gate).
- Entradas de `main` conservadas (entre otras): `verify-e2e-fidelity.mjs`,
  `archsec-f3-battery-e2e.mjs`, `archsec-d1d4-battery-e2e.mjs` (isolationProtected);
  `archsec-f2-apply.mjs`, `archsec-f3-apply-prod.mjs`, `archsec-d1d4-apply-prod.mjs`
  (guardProtected); 169 excepciones intactas.
- `node scripts/lib/check-writers.mjs` → **CHECK-WRITERS OK** (122/76/169) [MEDIDO].

### `audit-evidence/INFRA-011/e2e-migrations-manifest.json` (generador oficial)

- `node scripts/e2e/build-migrations-replay.mjs` (modo oficial, sin parámetros
  inventados) → regenerado y copiado a la evidencia; después
  `--check` → **MATCH (sin deriva)** [MEDIDO], sha256 manifiesto
  `c1553e45439bee53870ce33971f90e0437c812e9434c0d2b5d333c5b69d9c555`.
- Inventario final: **260 migraciones incluidas** (259 de `main` + R-08 única
  nueva), 675 consideradas, 415 excluidas (409 baseline + 6 no SQL). R-08 en
  posición 257; migraciones de seguridad/F4/D1-D4 de `main` conservadas.
  La regeneración resultó IDÉNTICA al archivo ya commiteado (cero deriva).

### Archivos R-08 conservados intactos

- `scripts/r08/e2e-validate-r08.mjs` (196 líneas), `scripts/r08/validate-r08-reconciliation.mjs`
  (189), `supabase/migrations/20261209120000_cp_pos002_payment_distribution_reconciliation.sql`
  (1646). Comportamiento SQL sin cambios para satisfacer GitHub (regla respetada).

## Fase 3 — Validación funcional y de seguridad [MEDIDO]

Cuerpo final de `create_sale_v2` (verificación programática):

1. Firma /37 vigente ✔ (37 argumentos con `p_transfer_pending`).
2. Paridad con cuerpo saneado PTXXX-001 (`20261209010200_ptxxx_f3`): cuerpo R-08
   − 11 declaraciones propias − bloque §13.8 == cuerpo F3 **byte a byte** ✔.
3. Cero cláusulas ERRCODE PTxxx ✔ (grep = 0).
4. Bloque §13.8 completo (cuerpo 875–960; RAISE en 952) ✔.
5. `ERR_PAYMENT_DISTRIBUTION_MISMATCH` presente ✔.
6. Guard antes de escrituras financieras (§15 `transactions` en 1118; el INSERT
   temprano en `idempotency_registry` es preexistente certificado, misma posición
   en F3, semántica transaccional atómica — la batería demostró conteo de
   `idempotency_registry` sin cambios tras rechazos T2/T3) ✔.
7. `SECURITY DEFINER` + `SET search_path TO 'public','pg_temp'` ✔.
8. ACL espejo: anon SIN execute / service_role CON execute ✔ (batería, fase ACL).
9. Flujos certificados fuera del alcance intactos: vuelto, incidencias (canal
   pools §14 sin tocar), transferencia pendiente, canal legacy sin filas (T4),
   idempotencia (T5), ruta canónica (T1) ✔.

| Prueba | Resultado |
|---|---|
| `bun test src/__tests__/migrations/ptxxx-001-saneamiento-migration.test.ts` | **23 pass / 0 fail** (59 expect, bun 1.3.14) |
| `node scripts/r08/validate-r08-reconciliation.mjs` | **9/9 casos OK** (A–I) |
| `node scripts/r08/e2e-validate-r08.mjs` (CostproE2E, guard `assert-isolated-db`) | **10/10 OK** — T2/T3 rechazan con `P0001 ERR_PAYMENT_DISTRIBUTION_MISMATCH`; T4 legacy sin regresión; T5 idempotente; HIGIENE conteos idénticos → **cero residuos** (ROLLBACK por caso) |
| `node scripts/e2e/build-migrations-replay.mjs --check` | **MATCH** |
| `node scripts/lib/check-writers.mjs` | **OK** (122/76/169) |
| `node scripts/quality/risk-scan.mjs` | exit 0 — sonda R-08 `ok=true`, `risk_still_open=false` |

Escrituras de prueba SOLO en CostproE2E (`lguovmvrozxgssupkwpf`). Producción
(CostproBD) sin una sola escritura (guard canónico fail-closed).

## Fase 4 — CI sobre los SHA publicados y hallazgos de flakiness preexistente

Push del merge `5a13c6cda..dce03a76c` y del commit documental
`dce03a76c..b18369373`. Checks iniciales: todos los gates de seguridad/estáticos
VERDES en ambos SHA (Security Audit, TypeScript Security Checks, SQL Static,
SQL DB Security, Allowlist Review, UI Supabase Direct Access Gate, Vercel
Preview Comments, **Vercel Preview deployment READY** — environment Preview
`success`; el deployment per-PR «failure→inactive» es patrón sistemático de
Vercel, idéntico en el PR #1821 ya fusionado en verde). Fallaron 2 checks en
dce03a76c y 3 en b18369373 — ambos por flakiness PREEXISTENTE de main, no por
regresión R-08 (evidencia abajo). Re-ejecutados vía API
(`rerun-failed-jobs`) fuera de las condiciones adversas → **10/10 SUCCESS en
AMBOS SHA**.

### Hallazgo 1 — flakiness de frontera de fecha (preexistente en main)

- Síntoma: 1 único test unitario falla — `src/__tests__/api/transfers-gateway-routes.test.ts`
  > «operation_date válida (hoy) → se propaga a la RPC» (esperado 200, recibido
  422 `ERR_FUTURE_OPERATION_DATE`); 7967 tests pasan.
- Causa raíz: el test calcula «hoy» con `new Date().toISOString()` (**fecha
  UTC**), pero la ruta valida con `checkNotFutureOperationDate` →
  `todayBusinessDay()` (**día de negocio America/Havana**, UTC−5;
  `src/lib/pos/operation-date.ts`). Entre **00:00 y 05:00 UTC** la fecha UTC es
  posterior al día Habana → el «hoy» del test es futuro para la ruta → 422.
- Evidencia de preexistencia en main: reproducido localmente **en `origin/main`
  puro (d73a8efb4) a las 02:14 UTC** con el mismo fallo exacto; el CI de main
  pasó porque corrió a las 20:22 UTC (fuera de la ventana). Ninguno de los
  archivos implicados (ruta, lib, test) es tocado por R-08.
- Confirmación de la ventana: re-ejecución local del test a las **05:03 UTC
  (fechas alineadas) → 18/18 PASS**.
- **Decisión:** NO se corrige aquí (regla 11: regla de negocio certificada
  ajena a R-08 — MISIÓN FECHA OPERATIVA 2026-10-17). El fix correcto (alinear
  el helper `isoDay` del test al día de negocio Habana) queda documentado para
  una misión aparte del propietario.
- Re-ejecución post-ventana (05:04 UTC): workflows CI y Test Coverage de
  ambos SHA → **SUCCESS**.

### Hallazgo 2 — flakiness de rate-limit en E2E Aislado (infraestructura)

- Síntoma: en b18369373 (commit SOLO documental: 2 archivos .md) el workflow
  E2E Aislado falla con **2 specs** de `e2e/flows/transaction-taxes.spec.ts`
  (E2E-TAX-006/007, superficie PILOT-009): `POST /api/pos/checkout` →
  **429 «Too many requests»** (esperado 200). 250 specs pasan; guardrail
  **net delta = 0** (cero residuos).
- Causa: rate-limit del proyecto aislado por dos corridas E2E completas
  consecutivas (la de dce03a76c terminó 02:11 UTC; la de b18369373 arrancó
  02:18 UTC). El mismo código (idéntico en ambos SHA — el delta es solo .md)
  pasó E2E limpio en dce03a76c.
- **Decisión:** documentado (regla de la misión: infraestructura no se declara
  PASS por anticipado); re-ejecutado tras 2+ horas de enfriamiento → SUCCESS.
- Recomendación para el propietario: espaciar corridas E2E consecutivas sobre
  el mismo proyecto aislado (o serializarlas) si el ritmo de misiones lo exige.

### Tabla final de checks (todos SUCCESS [MEDIDO], 05:04–05:13 UTC)

| Check (check-run) | dce03a76c (merge) | b18369373 (final) |
|---|---|---|
| TypeCheck + Lint + Unit Tests + Build | SUCCESS (run 48916594361, #2661) | SUCCESS (run 48918186841, #2662) |
| Security Audit | SUCCESS (run 48916594386, #849) | SUCCESS (run 48918186717, #850) |
| TypeScript Security Checks | SUCCESS | SUCCESS |
| SQL Static Checks | SUCCESS (run 48916594448, #577) | SUCCESS (run 48918186675, #578) |
| SQL DB Security Checks | SUCCESS | SUCCESS |
| Allowlist Review | SUCCESS | SUCCESS |
| UI Supabase Direct Access Gate | SUCCESS | SUCCESS |
| Unit & Integration Tests | SUCCESS (run 48916594379, #2476) | SUCCESS (run 48918186649, #2477) |
| E2E Aislado (project) | SUCCESS (run 48916594742, #645) | SUCCESS (run 48918186634, #646) |
| Vercel Preview | READY (deployment success) | READY (deployment 8488236318 success) |

URLs: `https://github.com/Nardian90/Costpro/actions/runs/<run_id>` con los IDs
de la tabla. Los runs 48916594361/48916594379/48918186841/48918186649
(unit) y 48918186634 (E2E) son re-ejecuciones `rerun-failed-jobs` (las
conclusiones finales de los check-runs son las de la re-ejecución).

## Fase 5 — Documentación y estado final del PR

- Evidencia nueva: `audit-evidence/CP-POS-002/05-integracion-repair-20261212.md`
  (actualizada con la tabla final de CI).
- Este worklog en la raíz de `worklog/` (esta revisión añade los resultados
  finales de CI y los 2 hallazgos de flakiness).
- PR #1814 tras la reparación: `mergeable=true`, `mergeable_state=blocked`
  (únicamente por protección de rama R-36: requerimiento de revisión/aprobación
  del propietario; ya NO `dirty`, cero conflictos). El PR permanece ABIERTO —
  la fusión es decisión del propietario (§6 fila 3: superficie POS-001
  certificada). Diff del PR vs main: exclusivamente los 5 archivos R-08
  (2 manifiestos compartidos resueltos + 3 archivos propios), cero cambios
  ajenos, cero secretos.
- PR #1818 (R-09): verificado abierto y sin modificaciones de esta misión
  (última actualización 2026-12-11T14:29:39Z, previa al inicio). Su
  integración es misión aparte.
- Cero escrituras en producción; cero migraciones aplicadas a producción;
  sin `git push --force`; sin cierre ni fusión del PR; migración R-09 y
  flujos de payroll F4 sin tocar.

## SHAs de trazabilidad

- `main` antes: `d73a8efb44b1604f37f7b7eee5bc53a3a5298af0` (== `main` después:
  no avanzó durante la misión; verificado al cierre).
- HEAD #1814 antes: `5a13c6cda2ed8d412a7a0af931020d77878248ee`.
- HEAD #1814 después del merge: `dce03a76cf14d2b4d7b20e5a693b324aa23e823b`.
- HEAD final de la rama: el commit documental de cierre de esta misión
  (worklog + evidencia con resultados finales de CI; ver `git log -1`).

## Cierre — fusión autorizada del PR #1814 (2026-12-12)

El propietario autorizó expresamente la fusión (misión
ADNEGOCIO-R08-OWNER-AUTHORIZED-MERGE-001) y esta fue ejecutada vía GitHub con
**merge commit `689d54f5cf2c0ef98ac826a2b222af9cb8cecbe9`** (2026-12-12T13:02:01Z;
padres `d73a8efb44b1` + `24e30b6a604f`; método merge, sin squash/rebase; HEAD final
del PR `24e30b6a604fe66460c990571dee2e5a864dc1b1`). Verificación post-merge,
transición R-08 → SOLVED (VERIFIED pendiente §11g) y detalle completo en
[worklog/12122026-r08-owner-authorized-merge.md](./12122026-r08-owner-authorized-merge.md).
