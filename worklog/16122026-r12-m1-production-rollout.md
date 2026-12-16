# Worklog — 16/12/2026 — ADNEGOCIO-R12-M1-CONTROLLED-PRODUCTION-ROLLOUT-001

**Misión:** completar R-12 M1 de principio a fin — diagnóstico, preparación, aplicación §11g de `20261215150000_cp_doc001_transition_validator_coverage.sql` y cierre integral: eliminar la divergencia productiva de `fn_validate_document_transition()` y recuperar la fidelidad FULL 7/7, con autorización operativa condicionada del propietario (backup, PRE, baterías y alcance intactos).

**Resultado: CERRADA COMPLETA — M1 APLICADA Y VERIFICADA EN PRODUCCIÓN (ledger fila 115); fidelidad FULL 7/7 restaurada; R-12 sigue OPEN por el residual `purchase_orders` (decisión del propietario, §6 fila 3).**

---

## 1. FASE 0 — Preflight real

- `origin/main` real = `da617074dad54ed4312e4e62fbac618148169ab4` (merge PR #1856, 2026-12-15 19:14:31 -0400). Los anclajes de la misión (`2b98ca5c0` PR #1854; PR #1851 R-12) son ancestros verificados.
- PRs verificados por API: **#1851** (R-12, MERGED `a7b13d04c`) · **#1854** (rect. ledger + rebaseline, MERGED `2b98ca5c0`) · **#1848** (landing, MERGED `9831b5311`) · **#1856** (MERGED, main actual). Abiertos: solo **#1857** (landing «UNA SOLA PELÍCULA», 88 archivos, **0 migraciones** — sin impacto).
- `20261215150000` presente en main; SHA-256 de los bytes del repo: `6a50a90a8588c4e9c32dfb0b095da3d1b4257a8e2b3621bcc5e8da3c7fd31859` (7.618 bytes).
- Estado productivo READ-ONLY: función viva == cuerpo base `20260913000001` byte-exacto (md5 normalizado `84c8873e…`); 6 triggers del validador; 0 en las 3 superficies nuevas; ACL postgres/authenticated/service_role; INVOKER; CHECKs de estado de las 3 tablas == dominios del mapa. Ledger: 109 filas, última 114 (`20261215120000`); `20261215150000` SIN_APLICAR.
- **Trazabilidad de la rectificación del ledger (reconstruida por lectura, filas 22/25/104 intactas):** rectificaciones 22 y 25 aplicadas (autorizaciones `RECTAUTH-20261215-22-1`/`-25-1`, MATCH_RECONCILED); fila 104 BLOQUEADA por el CHECK `^[0-9a-f]{64}$` ante hash real de 65 caracteres (autorización `-104-1` sin usar) — incidencia separada, sin tocar.
- Worktree propio `/home/z/my-project/r12-m1-worktree` (rama `ops/r12-m1-production-20261216`) desde el main real. Checkout ajeno (`fix/arch-r36-branch-protection` con cambios sin commit) NO tocado.

## 2. FASE 1 — Dictamen `purchase_orders` (Caso A)

- La decisión pendiente de R-12 §5 es añadir el guard de transición a `purchase_orders` (4ª superficie, ciclo PUR-001 CRÍTICA CERTIFICADA) en una **migración futura**, con propuesta exacta lista (mapa sobreseto de los 5 writers vivos + trigger).
- **M1 no la toca**: cabecera explícita de la migración, test estático «purchase_orders ausente» (9/9), batería diseñada sin ella, PR #1851 fusionado con ese alcance exacto. La política §6 fila 3 exige misión independiente + autorización del propietario.
- **Dictamen: CASO A** — la decisión no afecta a M1 y el contrato está definido; se documenta (expediente §7) y se continúa. **No se elevó pregunta alguna.**

## 3. FASE 2 — Auditoría técnica M1

- Firma intacta (`RETURNS trigger`, 0 args, plpgsql, SECURITY INVOKER); cuerpo = base `20260913000001` + **exclusivamente** las 3 entradas nuevas del mapa (diff verificado programáticamente — ninguna otra diferencia); 3 triggers canónicos `BEFORE UPDATE OF status` (INSERT no dispara); los 6 triggers originales y los otros 5 preexistentes de las 3 tablas (fin_trg_*, trg_prevent_received_service_edit, trg_set_due_date_service) sin cambios; ACL sin cambios (anon SIN EXECUTE).
- Efectos laterales sobre documentos existentes: los mapas cubren el dominio COMPLETO de los CHECKs vigentes de las 3 tablas (rs active|voided|draft|cancelled · is pending|completed|voided|reversed · cf confirmado|anulado) — ningún documento existente queda en estado desconocido; same-value pasa por early return.
- Idempotente (`CREATE OR REPLACE` + `DROP TRIGGER IF EXISTS … CREATE TRIGGER`, T19 verde); el ledger bloquea doble registro (UNIQUE por versión).

## 4. FASE 3 — Pruebas aisladas (CostproE2E)

| Control | Resultado |
|---|---|
| Batería R-12 (`scripts/r12/e2e-validate-r12.mjs`) | **32/32 OK** (PRE 3/3, APPLY, POST-1 4/4, POST-2 4/4, POST-3 2/2, T01-T15 15/15, T16, T19, T20) |
| `verify-e2e-fidelity.mjs --mode=full` (ANTES) | **6/7** — F1 falla ÚNICAMENTE por `fn_validate_document_transition` (divergencia stream-ahead de R-12, identificada expresamente) |
| `ledger-sync-check` (ANTES) | MATCH 94 · MATCH_RECONCILED 2 · HASH_MISMATCH 3 · 0 RECONCILIATION_INVALID + 7 FICHERO_DESCONOCIDO = 10 bloqueantes (esperados, preexistentes) |
| `check-writers` | OK (377 escritores declarados y verificados) |
| `risk-scan --strict` | 18/18 ok, exit 0 (sonda R-12 conservadora en señal) |
| Gate SQL estático | OK (checks generados, allowlist 117 ítem(s)) |
| Gate SQL EN VIVO (producción READ-ONLY) | **TODO PASS** (3 checks: secdef_no_auth 116/116 allowlist, secdef_public_grant 0, tables_no_rls 0) |
| Vitest documentos/compras | 33/33 (R-12 9 · vales-etapa 15 · cp-fin-vale 9) + 26/26 integración (data-integrity 23 · receive-purchase-retirement 2 · rem-inv-2r; cash-flow/null-trap SKIP por diseño — requieren BD viva) |
| Validación entorno aislado | `check-e2e-config` OK · `verify-remote-e2e` «Base aislada PREPARADA» · manifiesto replay `--check` MATCH (sin deriva) |

## 5. FASE 4 — Backup y recuperación

- Dump lógico fresco completo: `costpro-prod-full-20261216-pre-r12m1.dump` (**13.144.488 bytes**, sha256 `51d418deb4f4eb54f6ea54e918402799b1d044809ad03c6a2b638b83e914bc41`, 2026-12-16 12:52:59–12:57 UTC, vía pooler de sesión).
- TOC verificado (3.936 entradas; 239 TABLE DATA; todas las tablas críticas presentes).
- Restauración REAL en PostgreSQL 17.12 aislado local (puerto 55433): **17/17 conteos idénticos** (ledger 109 · rect 2 · auth 3 · receipts 110 · transactions 1.079 · payment_transactions 1.264 (+1.142 sale) · fin_entries 4.606 · fin_movements 15.457 · stores 15 · customers 3 · products 453 · rs 85 · is 264 · cf 2 · po 0 · receipts_ref 110) + hash de integridad del ledger idéntico (`d729f99f…`) + par **FAC-0009 idéntico** (md5 de fila completa, 16 campos) + **rectificaciones 22/25 idénticas**.
- Avisos de restauración (2.073 líneas) clasificados: roles exclusivos del entorno (authenticated ×357, service_role ×15, costpro_transaction_adjuster ×8, costpro_snapshot_restorer ×1) + extensión supabase_vault (7) — **objetos exclusivos de Supabase no reproducibles en vanilla**, sin impacto en datos (probado por conteos y hashes).
- **DOWN drill probado** (no asumido): aplicar M1 → DOWN (3 DROP TRIGGER + re-emisión base) → verificación: 6 triggers, cuerpo byte-idéntico al pre-M1 (`84c8873e…`), conteos y hash del ledger SIN cambios → re-M1 idempotente. El DOWN es seguro y sin efectos sobre datos.
- Copia cifrada al propietario: `download/costpro-prod-backup-20261216-pre-r12m1.zip` (sha256 `003654cf…`, integridad del zip verificada con la frase acordada; credenciales fuera del zip/repo/logs).

## 6. FASE 5 — PRE productivo fail-closed

**13/13 PASS**: identidad del destino (wthkddeleylijmonclxg) · SHA worktree==main==declarado · ledger sin la versión · cuerpo productivo == base (sin aplicación silenciosa) · dependencias (3 tablas, 6 triggers, CHECKs) · INVOKER+ACL+0 triggers nuevos · ledger 109/2/3 · respaldo verificado · salud 200 · 0 escrituras concurrentes activas · batería 32/32 sobre el mismo archivo · DOWN drill probado. (Primera corrida 12/13 por un bug de comparación del propio script de PRE — corregido y re-ejecutado limpio.)

## 7. FASE 6 — Aplicación productiva §11g

- Canal gobernado: `scripts/apply-migration.mjs supabase/migrations/20261215150000_cp_doc001_transition_validator_coverage.sql --target prod --confirm-prod` con los guards (ALLOW_PROD_WRITE=I_UNDERSTAND; assertNotProduction AUTORIZADO explícito). Archivo COMPLETO en UNA llamada transaccional (7618 bytes idénticos a main).
- **HTTP 201 — 2026-12-16 13:02:13–13:02:17 UTC** + reload pgrst HTTP 201. Sin escrituras adicionales; sin divisiones manuales; sin tocar datos históricos ni backfills.
- Registro en el ledger por el mecanismo oficial (Management API §11g): **fila 115** — version `20261215150000`, file, sha256 programático `6a50a90a…`, mecanismo `owner_authorized_management_api (§11g)`, evidence `audit-evidence/r12-m1-rollout-20261216/`, applied_by `owner_authorized:r12-m1-prod-20261216`, status `applied`, 13:02:31 UTC.

## 8. FASE 7 — POST productivo (verificación independiente)

**19/19 PASS**: fila 115 con SHA correcto · firma `()` RETURNS trigger · cuerpo vivo == migración byte-exacto · mapa 9 entradas · ACL intactas (3 grants; anon 0) · 9 triggers (3 nuevos correctos + 6 originales + otros 5 intactos) · **rechazo EN VIVO** (probe transaccional con SAVEPOINT+ROLLBACK: `ERR_INVALID_TRANSITION: received_services no puede pasar de active a cancelled`) · same-value aceptado · cero escrituras parciales (rs 75/1/9 · is 258/5/1 · cf 2 idénticos; ledger 110; FAC-0009 intacto; fin 4.606/15.457; transacciones/pagos/receipts/tiendas/clientes/productos sin cambios) · salud 200. **No se declaró el éxito por el HTTP 201: se verificaron los efectos reales.**

## 9. FASE 8 — Reconciliación E2E y fidelidad

| Control | Resultado |
|---|---|
| Batería R-12 en aislada (DESPUÉS) | **32/32 OK** (evidencia individual por caso) |
| Fidelidad FULL | **7/7 PASS — 687 idénticas + 5 declaradas `e2e_*`** (la divergencia `fn_validate_document_transition` DESAPARECIÓ; confirmado por comparación real, no por suposición) |
| `ledger-sync-check` (DESPUÉS) | MATCH **95** · MATCH_RECONCILED 2 · HASH_MISMATCH 3 · 0 RECONCILIATION_INVALID; SIN_APLICAR 55→54; **10 bloqueantes SIN CAMBIO** (filas 73/100/104 + 7 FICHERO_DESCONOCIDO — deuda histórica preexistente, clasificación conservada) |
| `check-writers` | OK (377) |
| `risk-scan --strict` | 18/18 ok, exit 0 |

## 10. FASE 9 — Documentación

- Expediente R-12: **§7 nuevo** (aplicación productiva completa con evidencia).
- ROADMAP: resumen ejecutivo (R-12 M1 verificado en producción; 0 stream-ahead), panel (fila R-12 → COMPLETADA Y VERIFICADA EN PRODUCCIÓN, residual purchase_orders P2), §3.2/§3.8/§3.9 (fidelidad 7/7, v2.21), §4.2 dependencias, §5 métricas (687+5, MATCH 95), §6 M1 marcada EJECUTADA + recomendación actualizada (M2), §7 historial con actualización fechada.
- RISK-REGISTER MD+JSON: **v2.21** (mismo commit; movimiento nuevo; fila R-12 con progreso ampliado; **R-12 sigue OPEN**; consistencia MD/JSON verificada por risk-scan 18/18).
- METRICS.json: bloque fechado `estado_r12_m1_produccion_2026_12_16` (método y evidencia).
- Evidencia: `audit-evidence/r12-m1-rollout-20261216/` (18 archivos).
- Este worklog.

## 11. FASE 10 — PR y merge

- Rama `ops/r12-m1-production-20261216` desde main `da617074d`; PR documental **#1859** (40 archivos: expediente/roadmap/register/metrics/worklog/evidencia; 0 archivos de runtime). Declaración CP-BRA-001 incluida (DOC-001).
- **Main avanzó DOS veces durante la ventana** (PRs ajenos de landing #1858 y #1857): integrado cada vez con **merge commit** (`a86e3a411`, `7682fcb56` — nunca rebase; sin solapamiento de archivos en ambos casos) y gates repetidos sobre cada head final.
- **Incidencia de CI resuelta:** `Unit & Integration Tests` falló 1 test (`vales-salida-crear-flujo.test.tsx` §9 — «Unable to find… VS-000010-2026», 2.210 ms) sobre el head intermedio `a86e3a411`; verificado **FLAKY** (el mismo test pasa 10/10 localmente sobre ese head exacto en 545 ms, y main había pasado el mismo suite 40 min antes); re-run del job → SUCCESS sin cambios. Clasificación: FLAKY, no un fallo nuevo de esta misión.
- **Gates sobre el head final `7682fcb56`: 5/5 SUCCESS** — TypeCheck+Lint+Unit+Build · Security Audit · Unit & Integration · E2E Aislado (project) ×2 · Vercel Preview (deployment success + API READY). El deployment «failure» del entorno Render (servicio externo ajeno) es preexistente en los PRs (mismo patrón en #1856) y no es un check requerido.
- **Merge ejecutado con merge commit + `expected_head_sha`:** PR #1859 **MERGED** — `4e13f8ed9d8185019a6f9e36e70cd6e201c38a96` (2026-12-16 14:19:01 UTC). Sin squash, sin rebase, sin force push.
- **Post-merge verificado:** main contiene el merge · CI sobre `4e13f8ed9` **3/3 SUCCESS** (Security Audit, TypeCheck+Lint+Unit+Build, Unit & Integration) · Vercel producción READY · salud productiva 200 · diff del merge `7e9a8e23c..4e13f8ed9` = exactamente los 40 archivos de la misión (0 cambios fuera de alcance) · estado productivo final confirmado READ-ONLY (fila 115 `applied`, 9 triggers del validador).

## 12. Seguridad

- Escritura productiva ÚNICAMENTE por el canal §11g y SOLO la migración autorizada + su fila de ledger. Probes POST en transacciones con ROLLBACK (cero residuo productivo).
- Filas 22/25/104 del ledger, 7 FICHERO_DESCONOCIDO, SQL histórico y datos funcionales: SIN tocar.
- Credenciales nunca impresas/commiteadas ni en `.git/config` (push por URL efímera). Diff del PR escaneado por secretos antes de abrir (0 coincidencias).

## 13. Incidencias

1. **Sesión de PRE 12/13 por bugs del propio script de verificación** (semántica de exit codes, paréntesis sin cerrar, `prosecdef::text` → 'false', self-match de pg_stat_activity): corregidas y re-ejecutada — ninguna incidencia de la BASE de datos ni del estado productivo.
2. **Columna `created_by` inexistente en receipts** (probe FAC-0009 de la primera pasada): re-hecho con las 16 columnas reales de la fila — PASS legítimo.
3. El entorno sandbox no resuelve IPv4 para el host directo `db.*.supabase.co` (solo AAAA): conexión por el pooler de sesión `aws-1-us-east-1.pooler.supabase.com` (IPv4) — mismo comportamiento que las misiones previas.
