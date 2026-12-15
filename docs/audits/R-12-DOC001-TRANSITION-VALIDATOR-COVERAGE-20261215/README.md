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
