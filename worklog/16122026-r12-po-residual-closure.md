# Worklog — 16/12/2026 — ADNEGOCIO-R12-PURCHASE-ORDERS-RESIDUAL-CLOSURE-001

**Misión:** completar R-12 tras el rollout de M1 investigando y resolviendo la superficie pendiente `purchase_orders` (determinando si existe una política de negocio ya documentada que permita implementarla sin decisiones arbitrarias) + cerrar documentalmente la trazabilidad de las escrituras productivas de la misión de rectificación del ledger. **No repetir ni modificar M1.**

**Resultado: CERRADA COMPLETA — `purchase_orders` APLICADA Y VERIFICADA EN PRODUCCIÓN (migración `20261216160000`, ledger fila 116); R-12 → VERIFIED; DOC-001 CUMPLE (10/10 superficies documentales); trazabilidad de la rectificación del ledger reconstruida con evidencia.**

---

## 1. PREFLIGHT real

- `origin/main` real = `a847d26f79e2fdaca9bc2ae03aa35a681fc29ff2` (merge PR #1862, R-17). El ancla de la misión `ef32be4c3` (PR #1861) es ancestro verificado.
- PRs verificados por API: **#1859** (R-12 M1, MERGED `4e13f8ed9`, 14:19Z) · **#1861** (cierre worklog M1, MERGED `ef32be4c3`, 14:47Z) · **#1862** (R-17, MERGED `a847d26f7`, 15:33Z). Abiertos: #1863 (docs/riesgos v2.23) y #1860 (landing) — ninguno toca `purchase_orders`.
- Worktree propio `/home/z/my-project/r12-residual` (rama `ops/r12-purchase-orders-residual-20261216`) desde el main real. Checkout ajeno (`fix/arch-r36-branch-protection` con cambios sin commit) NO tocado. PDFs de NOMINAS regenerados como efecto lateral de la suite vitest en el worktree: restaurados a HEAD (0 cambios fuera de alcance en el PR).
- Lecturas: expediente R-12 completo (§1-§7 + §5 propuesta), ROADMAP, METRICS, RISK-REGISTER (v2.22), catálogo de reglas (PUR-001, DOC-001), STATE-MACHINES (§1/§11/§16), RISK-OPERATING-MODEL (§6 política de fusión, fila 3), PROCESO_CAMBIOS_PRODUCCION (regla 4 pasos + compuertas), worklogs M1 y rectificación, runbook §11g implícito en apply-migration + expedientes previos.
- **Estado productivo READ-ONLY confirmado:** M1 aplicada (fila 115, `applied`, sha `6a50a90a…`); 9 triggers del validador; `fn_validate_document_transition` md5 `23602933…` (== M1); `purchase_orders`: **0 filas**, `status purchase_status_enum` (draft/sent/partial/received/cancelled), 4 triggers ajenos (block_truncate, po_updated, mark_items, updated_at), RLS habilitada. **Clasificaciones conservadas (lectura):** filas 22/25 rectificadas (`MATCH_RECONCILED`), 73/100/104 aplicadas (73/100 variantes legítimas; 104 hash de 65 chars), autorización `RECTAUTH-20261215-104-1` SIN USAR.

## 2. TRAZABILIDAD de la rectificación del ledger (reconstruida por lectura; 0 modificaciones)

| Operación | Instrucción del propietario | owner_statement almacenado | Ejecutor | Evidencia de ejecución | Correspondencia |
|---|---|---|---|---|---|
| Mecanismo `20261215120000` (fila 114) | Misión ADNEGOCIO-LEDGER-HASH-RECTIFICATION-PRODUCTION-ROADMAP-REBASELINE-001 (prompt §11g: aplicar el mecanismo ya fusionado PR #1845) | — (DDL; canal estándar §11g) | `owner_authorized:ledger-rect-prod-20261215` | Fila 114 `applied` 14:00:22 UTC; catálogo verificado 15/15; expediente §9 | Exacta: archivo == main, sha programático `161cb0bd…` |
| Rectificación fila 22 | Frase literal del prompt (RECTAUTH-20261215-22-1) | Completo, acota fila 22 + versión 20261113120300 + hash original `3d0b1e49…5ef519` + corrected canónico `…5ef719` | ídem | Rectificación insertada 14:06:43 UTC; `ledger-sync-check` MATCH_RECONCILED | Exacta: corrected == sha256 del archivo canónico (commit único `8ea1254f7`); un solo uso |
| Rectificación fila 25 | Frase literal del prompt (RECTAUTH-20261215-25-1) | Completo, acota fila 25 + versión 20261113120600 + hashes | ídem | Rectificación insertada 14:06:51 UTC; MATCH_RECONCILED | Exacta: corrected == canónico; un solo uso |
| Rectificación fila 104 | Frase literal del prompt (RECTAUTH-20261215-104-1) | Completo, acota fila 104 + versión 20261201120000 + hash original de 65 chars + corrected canónico | — (NO ejecutada) | INSERT intentado 2026-12-15 16:51 UTC: **RECHAZADO por el CHECK `^[0-9a-f]{64}$`** (hash almacenado real = 65 caracteres); rollback limpio verificado | Autorización creada y SIN usar; fila 104 intacta; camino futuro documentado (M2: ampliar CHECK + nueva autorización §11g) |

**Distinción crítica exigida por la misión:** el `owner_statement` almacenado NO se toma como consentimiento por sí mismo — se coteja contra la instrucción original (prompt de la misión, citada por el worklog de 2 sesiones y el expediente §9: «frase literal del propietario»), los timestamps correlacionados (autorizaciones 14:00:40/49/56 UTC — posteriores a la fila 114 — y rectificaciones 14:06:43/51 UTC) y la verificación de efectos (MATCH_RECONCILED + hash canónico == archivo de main con commit único). **Limitación documentada:** el registro bruto de la sesión 1 de chat no está versionado en el repo (se perdió con su worktree); su contenido se recupera de forma consistente y cruzada del expediente §9, del worklog de la sesión 2 y de las propias tablas de autorización/rectificación — la limitación queda anotada, no se inventan registros.

## 3. DIAGNÓSTICO completo de `purchase_orders`

- **Censo verificado de writers de status:** 2 RPC vivos (`set_purchase_order_status` re-emisión REM PO1 `20260911000100:638-643`; `receive_against_po` re-emisión R-06 `20261128120000:569-576,680-692`) + 3 cuerpos históricos supersededos (`20260627000002`, g3 `20260808000003`, g7 `20260808000007`) + 1 INSERT (`create_purchase_order` g4, status='draft' fijo). **0 writers TS directos** (toda escritura por `/api/purchase-orders` → RPC). Escritores no-status: `20260808000001` (backfill supplier_name, ejecutado), `20261103120000` (created_by=NULL), `reset_store_data`/e2e_hard_delete (DELETE de mantenimiento).
- **Bypass VIVO identificado:** la política RLS `po_upd` (FOR UPDATE, membresía de tienda o admin plataforma) permite **UPDATE directo de status vía PostgREST sin máquina de estados** — la clase R-18/R-19 del catálogo §17 estaba materializada en esta tabla (sin daño histórico: 0 filas).
- **Respuestas a las 5 preguntas de la misión:** (1) ¿Qué está sin definir? NADA de la máquina de estados (todo documentado y guardado); lo único pendiente era el GO/NO-GO del propietario (§6 fila 3). (2) Consecuencias: aplicar el mapa §5 no cambia ningún camino RPC (todas sus transiciones están dentro); solo los UPDATE directos fuera del mapa pasan a rechazarse; rechazar deja el bypass abierto; un mapa más estricto rompería `receive_against_po` sobre OC draft o `set_purchase_order_status` draft→sent (no viable). (3) Regla equivalente documentada: SÍ — PUR-001 (CONFIRMADA · CRÍTICA · CUMPLE), STATE-MACHINES §11, contrato de la ruta API. (4) ¿Política inequívoca deducible del contrato? SÍ — la unión exacta de los guards vivos = mapa §5, sin grados de libertad. (5) ¿Qué cambia realmente? Solo que los UPDATE directos que evadan los RPC pasan a validarse por la misma máquina de estados.

## 4. DECISIÓN

**La política ya está documentada y es inequívoca** (caso §4 primero de la misión). Evidencia exacta citada: catálogo PUR-001 (línea «PO draft|sent|partial|received|cancelled; partial/received SOLO vía receive_against_po_final»); STATE-MACHINES.md §11; `/api/purchase-orders/[id]/route.ts:90-92` («draft→{sent,cancelled}, sent→{cancelled}, partial→{cancelled}; received/cancelled son terminales. partial/received solo vía receive_against_po»); expediente R-12 §2 (censo) + §5 (propuesta exacta). La misión del propietario ES la misión independiente que exige la política §6 fila 3, con autorización condicionada del rollout §11g («La misión incluye el ciclo de rollout controlado cuando la política ya está establecida por evidencia. No pedir confirmaciones rutinarias.»). **No se elevó pregunta alguna.**

## 5. IMPLEMENTACIÓN

- Migración `20261216160000_cp_doc001_po_transition_coverage.sql` (7.124 bytes, sha256 `7ae3fee9…`), generada programáticamente desde el cuerpo M1: **parity byte-exacto verificada** (única diferencia = entrada PO + coma). Mapa: `draft→[sent,partial,received,cancelled] · sent→[partial,received,cancelled] · partial→[received,cancelled] · received/cancelled terminales` + trigger `trg_validate_po_transition BEFORE UPDATE OF status`. Fail-closed e INVOKER intactos; idempotente; sin GRANT/REVOKE/datos.
- Nota de diseño documentada: el validador impone la MÁQUINA DE ESTADOS, no el writer — `draft→received` pasa el validador (vía calculada legítima de `receive_against_po`) y el guard PROPIO del RPC sigue bloqueando el cambio manual (RPC-A6 en la batería).
- Test estático `src/__tests__/migrations/r12-po-transition-coverage.test.ts` (10/10). Batería `scripts/r12/e2e-validate-r12-po.mjs` (49/49). Batería M1 actualizada (POST-1-total acepta 9 o 10 triggers — evolución documentada). Sonda R-12 del escáner extendida a la 4ª superficie. `writers.manifest.json`: batería PO en isolationProtected (87).

## 6. PRUEBAS

| Control | Resultado |
|---|---|
| Batería PO aislada (`e2e-validate-r12-po.mjs`) | **49/49 OK** (RPC-A 7/7 · RPC-B 8/8 incl. permisos R-06 · bypass 8/8 · FX receipt+po_id · CONC-S secuencial · CONC-P PARALELA real (2 conexiones, FOR UPDATE, 0 errores, 0 parciales) · ATOM · T16 · T19 · T20 higiene 0) |
| Batería M1 (regresión) | **32/32 OK** |
| Test estático PO + M1 | **10/10 + 9/9** |
| Vitest completo | **8.062 passed / 0 failed** (596 archivos) |
| TypeCheck (`tsc --noEmit`) | **0 errores** (heap 3 GB del sandbox) |
| Lint | **0 errores** (1.717 warnings preexistentes) |
| `verify-e2e-fidelity --mode=full` (antes → después) | 6/7 (divergencia mía + 2 de R-17) → **divergencia `fn_validate_document_transition` DESAPARECIDA**; restantes = stream-ahead de R-17 (ajeno) |
| `ledger-sync-check` (antes → después) | MATCH 95 → **96** (fila 116 hash correcto); SIN_APLICAR 56→55; 10 bloqueantes SIN CAMBIO |
| `check-writers` | OK (378) |
| `risk-scan` | schema+consistencia OK; **sonda R-12 VERDE (10/10)**; 6 señales preexistentes sin cambio (R-23/R-30/R-32/R-34/R-35/R-36) |
| Gate SQL estático + en vivo (prod READ-ONLY) | **TODO PASS** (3 checks) |
| `build-migrations-replay --check` | MATCH (regenerado) |
| `check-e2e-config` + `verify-remote-e2e` | OK · «Base aislada PREPARADA» |

## 7. ROLLOUT §11g

- **Respaldo:** dump fresco 13.148.099 bytes (sha256 `014ca9a5…`, 16:36:40-16:41:28 UTC) + TOC íntegro (3.939 entradas; 239 TABLE DATA; todas las críticas) + **restauración REAL en PG 17.12 aislado: 18/18 conteos idénticos** + hash ledger idéntico (`f8bf3fd8…`) + FAC-0009 idéntico + rect 22/25 idénticas + **DOWN drill probado** (aplicar→revertir→9 triggers sin PO, ledger sin cambios) + copia cifrada al propietario (`download/costpro-prod-backup-20261216-pre-r12po.zip`, sha256 `4664fb4b…`, integridad verificada). Avisos de restauración (2.073 líneas) clasificados como exclusivos del entorno (mismo patrón que M1).
- **PRE fail-closed: 15/15 PASS** (identidad destino; SHA árbol del commit; ledger sin la versión; 0 triggers PO; cuerpo productivo == M1 byte-exacto; dependencias 1 tabla/5 estados/4 triggers ajenos; INVOKER+ACL+9 triggers; ledger 110/2/3/115; respaldo verificado; salud 200; 0 escrituras concurrentes; baterías 49/49+32/32; DOWN drill).
- **Aplicación:** canal gobernado Management API (aplicador versionado `apply-migration.mjs --target prod --confirm-prod` con `ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND`; archivo COMPLETO en UNA llamada transaccional): **HTTP 201, 2026-12-16 16:47:2x UTC** + reload pgrst 201. **Ledger fila 116** (`applied`, sha programático `7ae3fee9…`, mecanismo `owner_authorized_management_api (§11g)`, applied_by `owner_authorized:r12-po-residual-20261216`).
- **POST independiente: 12/12 PASS** — fila 116 SHA correcto · firma/INVOKER/ACL intactas · cuerpo vivo == migración **byte-exacto** · mapa 10 entradas · 10 triggers del validador (4 ajenos de la tabla intactos) · **rechazo EN VIVO** (probe transaccional con ROLLBACK: `ERR_INVALID_TRANSITION: purchase_orders no puede pasar de sent a draft`) · draft→sent y same-value aceptados · cero residuos (0 PO; ledger 111) · salud 200.
- **Reconciliación:** fidelidad de la superficie restaurada (producción == stream) · MATCH 95→96 · SIN_APLICAR 56→55 · clasificaciones de 22/25/73/100/104 conservadas · drift report (paso 4 del proceso) capturado.

## 8. DOCUMENTACIÓN

Expediente R-12 **§8** nuevo + tabla §1 actualizada (purchase_orders CUBIERTA) · catálogo DOC-001 → **CUMPLE** (10/10) y PUR-001 con la imposición en BD documentada · STATE-MACHINES §1/§11/§16 actualizados (purchase_orders Impuesta en BD: SÍ) · RISK-REGISTER MD+JSON **v2.24** (R-12 → VERIFIED; movimiento nuevo; consistencia verificada por el escáner; integra el ciclo v2.23 de R-17→SOLVED del PR #1863 fusionado en paralelo; commit base `04a116fd6`) · ROADMAP (resumen, panel, §3.8 v2.23, §3.9 fidelidad, §4.2, §4.3 decisión 1 resuelta, M1b nueva, historial) · METRICS.json bloque `estado_r12_cierre_po_2026_12_16` · evidencia completa `audit-evidence/r12-po-rollout-20261216/` · este worklog.

## 9. SEGURIDAD

- Escritura productiva ÚNICAMENTE por el canal §11g: la migración autorizada + su fila de ledger. Probe POST en transacción con ROLLBACK (cero residuo: purchase_orders sigue en 0).
- Filas 22/25/73/100/104, autorización 104, 7 FICHERO_DESCONOCIDO, SQL histórico y datos funcionales: SIN tocar (verificado por conteos/hashes post-aplicación).
- R-17 y su stream-ahead (`reset_store_data`, `prevent_hard_delete_party`): SIN tocar (aplicación §11g pendiente de su propio ciclo).
- Credenciales nunca impresas/commiteadas ni en `.git/config`. Diff del PR escaneado por secretos antes de abrir (0 coincidencias).

## 10. INCIDENCIAS

1. **Falsos fallos de instrumentación corregidos en el propio ciclo** (antes de cualquier aplicación): sha256 del vacío en check 2 del PRE; wrapper de `pg_get_functiondef` en la paridad 3c; conteo de triggers ajenos (5 = 4 + el nuevo) en check 5; grep de separador psql en 7c; greps del DOWN drill → consulta directa a la restauración. Ninguna incidencia del estado productivo.
2. **Colisión de numeración ENT en la batería aislada** (23505): un receipt huérfano commiteado `ENT-000001-2026` de corridas E2E previas sin su fila de secuencia. Reparación conservadora del fixture en PRE (UPSERT del contador a GREATEST(actual, máximo)) — solo BD aislada, documentada en la batería.
3. **PDFs de NOMINAS regenerados por la suite vitest** (efecto lateral del test suite en el worktree): detectados por `git status`, restaurados a HEAD — 0 cambios ajenos en el PR.
4. **Batería M1 check POST-1-total**: evolución legítima 9→10 triggers documentada en el propio check (la misión que añade la 4ª superficie está citada).
