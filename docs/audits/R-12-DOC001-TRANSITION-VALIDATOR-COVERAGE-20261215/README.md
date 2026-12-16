# R-12 · DOC-001 — Cobertura del validador global de transiciones documentales

**Fecha:** 2026-12-15 · **Agente:** ciclo diario de riesgos (cron 555207) · **Riesgo:** R-12 (AUTO, ALTO, P3, last_action 2026-11-30 — FIFO del día)
**Regla:** DOC-001 · Máquina de estados documental impuesta en BD, fail-closed (catálogo: CRÍTICA, cumplimiento PARCIAL — esta brecha es exactamente R-12)
**Rama:** `fix/risk-12-20261215` · **Migración:** `20261215150000_cp_doc001_transition_validator_coverage.sql`

## 1. Hallazgo

El trigger global `fn_validate_document_transition` (restaurado por `20260913000001`)
imponía la máquina de estados solo sobre `production_orders`, `transactions`,
`devolutions`, `receipts`, `transfers` e `inventory_adjustments`. El registro señalaba
4 superficies fuera del validador (evidencia original `20260913000001:68-77`):

| Superficie | Estado vigente hoy | Acción del día |
|---|---|---|
| `received_services` | fuera del validador | **CUBIERTA** (mapa + trigger) |
| `issue_slips` | fuera del validador | **CUBIERTA** (mapa + trigger) |
| `cash_flow_documents` | fuera del validador («cash_flow» del hallazgo: el módulo nació `20261021000001` con esa tabla real) | **CUBIERTA** (mapa + trigger) |
| `purchase_orders` | fuera del validador | **PROPUESTA** para el propietario (§5 — superficie PUR-001 certificada, §6 fila 3) |

## 2. Diagnóstico medido (censo de writers por migraciones, solo lectura)

**received_services** (CHECK vigente `20260809000013`: `active|voided|draft|cancelled`):
- `set_received_service_status` — guard vivo en la última re-emisión
  (`20261126120000_cp_apai_payment_lifecycle_guards.sql:492-497`): `draft→[active,cancelled]`,
  `active→[voided]`, resto `ARRAY[]` (terminales). Re-emisiones anteriores (`20260809000007`,
  `20261010000002`, `20261121120000`, `20261124120100`) quedan supersedeadas.
- `void_received_service_with_reversal` (`20261124120100:41-49`): `SELECT … WHERE id=… AND status='active'`
  → `SET status='voided'` — coincide con el mapa.
- Los writers de `payment_status` (motor de pagos, 9 coincidencias del censo) NO disparan
  el trigger (`UPDATE OF status`).
- `delete_received_service_draft` (ADN-010 `20261122100000:78`): DELETE con guard
  `status<>'draft'` fail-closed — no es transición de estado.

**issue_slips** (CHECK extendido `20261031120100:42-44`: `pending|completed|voided|reversed`):
- `confirm_vale_salida` (`20261031120100:263`): `pending→completed` (relee costo server-side).
- `void_vale_salida_pending` (`20261031120100:328`): guard `ERR_NOT_PENDING` (solo `pending`) → `voided`.
- `reverse_issue_slip` (`20260817000001:583`, guard V-03 «solo completed»): `completed→reversed`.
- `update_vale_salida_pending` (`20261201120000:97-101`): UPDATE **sin** `status` en el SET —
  el trigger ni siquiera dispara (doble garantía).
- Flujo directo DOC-003 (`create_vale_salida`): INSERT con default `completed` — INSERT no dispara
  (patrón canónico `BEFORE UPDATE OF status`).

**cash_flow_documents** (CHECK `20261021000001:151`: `confirmado|anulado`):
- `annul_cash_flow_document` (5 re-emisiones, guard vigente `20261021000001:765-766`):
  `ERR_ALREADY_ANNULLED` si `status<>'confirmado'` → única transición `confirmado→anulado`.

**purchase_orders** (para la propuesta §5 — mapa derivado de los guards vivos):
- `set_purchase_order_status` (`20260911000100:42-48`): `draft→[sent,cancelled]`,
  `sent→[cancelled]`, `partial→[cancelled]`, `received/cancelled` terminales.
- `receive_against_po` (`20261128120000:53-54,166-170`): admite `draft|sent|partial`;
  nuevo estado calculado `received` (todo recibido) / `partial` (algo recibido) / `sent` (nada).
- Censo completo de writers de status: 5 (todas en migraciones; 0 writers TS directos).

## 3. Fix implementado

- **Función:** re-emisión con el cuerpo de `20260913000001` (última viva) preservado
  **byte-exacto** (la batería valida parity por subcadena contra el archivo original) y
  **solo 3 entradas nuevas** al mapa:
  - `received_services`: `draft→[active,cancelled]`, `active→[voided]`, `voided→[]`, `cancelled→[]`
  - `issue_slips`: `pending→[completed,voided]`, `completed→[reversed]`, `voided→[]`, `reversed→[]`
  - `cash_flow_documents`: `confirmado→[anulado]`, `anulado→[]`
- **Triggers** (patrón canónico de `20260726000006`: `BEFORE UPDATE OF status`, INSERT no dispara):
  `trg_validate_rservice_transition`, `trg_validate_isslip_transition`, `trg_validate_cashflow_transition`.
- **Semántica fail-closed intacta:** tabla/estado desconocido → RECHAZO (patrón
  `IS NULL` + `COALESCE(...,false)`); same-value pasa por early return (sin ruido).
- **Sin cambios:** firma (RETURNS trigger, 0 args), SECURITY INVOKER, los 6 triggers
  originales, políticas, RLS, datos. `purchase_orders` NO tocado.
- **Idempotente:** `CREATE OR REPLACE` + `DROP TRIGGER IF EXISTS … CREATE TRIGGER`.
- Manifiesto replay regenerado (266 migraciones, `--check` MATCH).

## 4. Validación (evidencia)

- **Test estático** `src/__tests__/migrations/r12-transition-validator-coverage.test.ts`: **9/9**
  (parity byte-exacto del bloque original, 3 claves nuevas ×1, semántica de guards vivos,
  fail-closed, INVOKER, 3 triggers canónicos, purchase_orders ausente, mapas originales
  intactos, sin secretos).
- **Batería REAL en BD AISLADA CostproE2E** `scripts/r12/e2e-validate-r12.mjs` —
  **32/32 OK**: PRE (tienda fixture, perfiles para FK, triggers previos 0/3); APPLY sin
  error; POST-1 3 triggers con función+argumento correctos (9 en total; pg_get_triggerdef
  emite la función sin prefijo public. — aceptado); POST-2 parity byte-exacto del bloque
  original (1758 chars) + 3 claves nuevas; POST-3 fail-closed (IS NULL + COALESCE ×2 + RAISE)
  e INVOKER; T01-T15 transiciones positivas/negativas por tabla (draft→active,
  draft→cancelled, active→voided, pending→completed, pending→voided, completed→reversed,
  confirmado→anulado, same-value OK; rechazos con ERR_INVALID_TRANSITION: active→cancelled,
  draft→voided, completed→voided, pending→reversed, reversed→pending, anulado→confirmado;
  T06 voided→active rechazado por el guard PREEXISTENTE de inmutabilidad
  `20261126120200` ERR_SERVICE_VOIDED — defensa en profundidad que ya protegía esa
  transición); T16 INSERT aceptado (sin trigger en INSERT); T19 re-aplicación idempotente;
  T20 cero residuos (BEGIN…ROLLBACK por caso).
- **Escáner:** sonda **R-12** añadida (16 sondas; conservadora: sigue en señal mientras
  `purchase_orders` no tenga trigger; detecta migración ausente, trigger retirado, mapa
  alterado, fail-closed perdido o mapa original mutilado). `consistency-md-json` verde.
- **Higiene de secretos del diff:** 0 coincidencias (github_pat_, sb_secret_, sbp_,
  sb_publishable_, eyJhbGciOi).

## 5. Propuesta para el propietario — `purchase_orders` (§6 fila 3)

**Por qué NO se ejecutó hoy:** `purchase_orders` es la superficie del ciclo
compra→recepción→inventario→obligación→pago de **PUR-001 (CRÍTICA CERTIFICADA)**; su writer
principal `receive_against_po` crea receipts y obligaciones CxP. Añadir un guard fail-closed
cambia el comportamiento runtime de writers certificados: si el mapa omitiera una transición
legítima (incluida la vía calculada `partial`/`received`/`sent` de `receive_against_po`),
se rompería el ciclo de compras en producción. La política §6 fila 3 exige misión de
remediación independiente + autorización del propietario.

**Propuesta exacta (aprobar = un «sí»):** añadir a la migración siguiente del ciclo
(una sola entrada + un trigger, mismo patrón que este fix):

```sql
-- Entrada adicional al mapa (los demás mapas quedan intactos):
'purchase_orders', jsonb_build_object(
  'draft',     '["sent","partial","received","cancelled"]'::jsonb,
  'sent',      '["partial","received","cancelled"]'::jsonb,
  'partial',   '["received","cancelled"]'::jsonb,
  'received',  '[]'::jsonb,
  'cancelled', '[]'::jsonb
)

-- Trigger:
DROP TRIGGER IF EXISTS trg_validate_po_transition ON public.purchase_orders;
CREATE TRIGGER trg_validate_po_transition
  BEFORE UPDATE OF status ON public.purchase_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_validate_document_transition('purchase_orders');
```

El mapa es un **sobreseto estricto** de los guards vivos (§2): cubre todas las
transiciones de `set_purchase_order_status` y de la vía calculada de `receive_against_po`
(draft→sent|partial|received; sent→partial|received|cancelled; partial→received|cancelled;
same-value pasa por early return). La batería de la misión correspondiente debería añadir
los casos positivos/negativos equivalentes (T-series PO) y verificar con el censo completo
de writers.

**Efecto si se aprueba:** DOC-001 queda con cumplimiento CUMPLE (10 superficies cubiertas);
si se rechaza, el residual queda ACCEPTED con la razón documentada en el registro.

## 6. Residual y seguimiento

- R-12 sigue **OPEN** (progreso parcial): 3/4 superficies cubiertas en migración;
  la aplicación en PRODUCCIÓN de `20261215150000` queda pendiente de canal gobernado §11g
  (como R-07/R-08/R-09/R-16/R-19/R-21-LOT1, ya aplicadas por sus misiones).
- Sonda R-12 vigila regresión de la cobertura (§9 del modelo operativo).
- DOC-001 (catálogo) mantiene «brecha» hasta la decisión sobre `purchase_orders`.

---

## 7. Aplicación productiva §11g — M1 (ADNEGOCIO-R12-M1-CONTROLLED-PRODUCTION-ROLLOUT-001, 2026-12-16)

**Estado: `20261215150000` APLICADA Y VERIFICADA EN PRODUCCIÓN** (fidelidad FULL 7/7 restaurada).

- **Preflight real:** `origin/main` = `da617074d` (PR #1856; los anclajes históricos `a7b13d04c` PR #1851 y
  `2b98ca5c0` PR #1854 son ancestros). PR #1851/#1854/#1848/#1856 MERGED verificados por API;
  único PR abierto #1857 (landing, 88 archivos, 0 migraciones — sin impacto). SHA-256 del archivo
  en main == worktree == declarado: `6a50a90a8588c4e9c32dfb0b095da3d1b4257a8e2b3621bcc5e8da3c7fd31859`.
- **Estado productivo pre-aplicación (READ-ONLY):** función viva con el cuerpo base
  `20260913000001` byte-exacto (md5 normalizado `84c8873e…`), 6 triggers del validador, 0 triggers
  en las 3 superficies nuevas, ACL postgres/authenticated/service_role, INVOKER. Ledger sin la
  versión (109 filas; rectificaciones 22/25 aplicadas; autorización de fila 104 sin usar — su
  incidencia sigue BLOQUEADA por el CHECK `^[0-9a-f]{64}$` y es gobernancia separada).
- **Dictamen `purchase_orders` (fase 1 de la misión):** **no afecta a M1** — la migración no la
  toca (cabecera explícita, test estático «purchase_orders ausente», batería diseñada sin ella);
  la decisión pendiente §5 es de una migración FUTURA independiente (política §6 fila 3). M1 se
  despliega sin esa decisión; la propuesta §5 queda intacta esperando el «sí» del propietario.
- **Respaldo y recuperación (FASE 4):** volcado lógico fresco 13.144.488 bytes
  (sha256 `51d418deb4f4eb54f6ea54e918402799b1d044809ad03c6a2b638b83e914bc41`, 2026-12-16 12:52-12:57 UTC)
  + restauración REAL en instancia aislada local PG 17.12: **17/17 conteos idénticos**, hash de
  integridad del ledger idéntico (`d729f99f…`), par FAC-0009 idéntico por md5 de fila completa,
  rectificaciones 22/25 idénticas. Copia cifrada al propietario
  (`download/costpro-prod-backup-20261216-pre-r12m1.zip`, sha256 `003654cf…`). Avisos de
  restauración (2.073 líneas) clasificados como exclusivos del entorno (roles authenticated×357,
  service_role×15, costpro_transaction_adjuster×8, costpro_snapshot_restorer×1, extensión
  supabase_vault) — sin impacto en datos. **DOWN drill probado** en la restauración: M1 → DOWN
  (3 DROP TRIGGER + re-emisión base) → 6 triggers y cuerpo byte-idéntico al pre-M1, conteos y
  hash del ledger sin cambios; re-M1 idempotente.
- **PRE productivo fail-closed: 13/13 PASS** (identidad del destino, SHA exacto, ausencia de
  aplicación previa, cuerpo == base, dependencias 3 tablas/6 triggers/CHECKs, INVOKER + ACL,
  ledger 109/2/3, respaldo verificado, salud 200, 0 escrituras concurrentes, batería 32/32
  sobre el mismo archivo, drill DOWN).
- **Aplicación §11g:** canal gobernado Management API (aplicador versionado
  `scripts/apply-migration.mjs --target prod --confirm-prod`, archivo COMPLETO en UNA llamada
  transaccional): **HTTP 201, 2026-12-16 13:02:13-13:02:17 UTC** + reload pgrst 201.
  Registro en el ledger: **fila 115** (`applied`, sha256 programático `6a50a90a…`,
  mecanismo `owner_authorized_management_api (§11g)`, evidencia `audit-evidence/r12-m1-rollout-20261216/`).
- **POST productivo (verificación independiente): 19/19 PASS** — cuerpo vivo == migración
  (byte-exacto), mapa de 9 entradas, firma/INVOKER/ACL intactas (anon SIN EXECUTE), 9 triggers
  (3 nuevos con nombre/tabla/argumento correctos + 6 originales + otros 5 preexistentes de las
  3 tablas intactos), **rechazo EN VIVO verificado** (probe transaccional con ROLLBACK:
  `ERR_INVALID_TRANSITION: received_services no puede pasar de active a cancelled`),
  same-value aceptado, cero escrituras parciales (estados y conteos idénticos al pre-M1:
  rs 75/1/9 · is 258/5/1 · cf 2 · integridad contable intacta: fin_entries 4.606 y
  fin_movements 15.457 sin cambios; transacciones/pagos/receipts/tiendas/clientes/productos
  sin cambios), FAC-0009 intacto, salud 200.
- **Reconciliación E2E (aislada, post-aplicación):** batería R-12 **32/32** re-ejecutada ·
  **fidelidad FULL 7/7** (687 idénticas + 5 declaradas `e2e_*`; la divergencia
  `fn_validate_document_transition` DESAPARECIÓ — producción == stream) ·
  `ledger-sync-check` MATCH 94→**95** (fila 115 con hash correcto; SIN_APLICAR 55→54;
  10 bloqueantes SIN CAMBIO: filas 73/100/104 + 7 FICHERO_DESCONOCIDO, deuda histórica
  preexistente) · `check-writers` OK (377) · `risk-scan --strict` 18/18 ok (sonda R-12
  conservadora en señal mientras `purchase_orders` no tenga trigger) · gate SQL estático +
  en vivo TODO PASS.
- **Estado del riesgo:** R-12 **sigue OPEN con progreso parcial ampliado** — 3/4 superficies
  ahora APLICADAS Y VERIFICADAS EN PRODUCCIÓN; el residual `purchase_orders` (superficie
  PUR-001 certificada, §6 fila 3) sigue pendiente de decisión del propietario + misión
  independiente (precedente R-21 LOTE 1). Mantener separado de: decisión `purchase_orders`,
  R-21 LOTE 2, incidencia hash fila 104, 7 FICHERO_DESCONOCIDO.
- Evidencia completa: `audit-evidence/r12-m1-rollout-20261216/` (18 archivos: PRE/POST,
  batería antes/después, fidelidad antes/después, backup/restore, DOWN drill, aplicación §11g,
  ledger-sync antes/después, check-writers, risk-scan, gate SQL estático/en vivo).
