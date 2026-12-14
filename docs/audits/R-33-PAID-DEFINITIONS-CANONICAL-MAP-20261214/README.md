# R-33 — Mapa canónico de las tres definiciones de «pagado» (REP-001/FIN-002)

**Fecha:** 2026-12-14 · **Autor:** agente diario (ciclo 2026-12-14, Job 555207)
**Alcance:** diagnóstico MEDIDO (solo lectura de repo) + sonda de regresión en `scripts/quality/risk-scan.mjs`.
**Lo que este expediente NO hace:** no modifica SQL, ni el calculador, ni ningún camino de pagos. La consolidación final en una única fuente canónica toca FIN-002 (CRÍTICA certificada — §6 fila 3 del modelo operativo) y queda propuesta como decisión de arquitectura del propietario (§5).

---

## 1. Las tres definiciones (estado vivo medido 2026-12-14)

### D1 — Columna desnormalizada (`payment_status` / `paid_amount`)
Mantenida por el trigger **`update_payment_status`** (AFTER INSERT OR UPDATE OR DELETE ON `payment_transactions`).

- **Definición vigente:** `20261201130000_cuentas_por_cobrar_ventas.sql:1592-1685` — **4 ramas**:
  `receipt` (:1592), `service` (:1621), `production_order|work` (:1648), `sale` (:1685, añadida con CxC — misma migración §3).
- **Historial de re-emisiones (9):** `20260712000001`, `20260712000005`, `20260713000005`, `20260801000001`,
  `20260809000012`, `20261113120800`, `20261124120000`, `20261126140000`, `20261201130000`.
- **La regresión conocida (R-01):** `20261124120000` re-emanó el trigger **perdiendo la rama
  `production_order|work`** → los pagos a OT dejaban de actualizar `production_orders.paid_amount/payment_status`.
  Restaurada con neteo de contra-filas en `20261126140000_cpbra_r01_r14_payment_engine.sql` (CP-BRA-REMEDIATION-001 §1,
  comentario del guard en :167: «cubre las TRES familias… Rama OT restaurada»). Lección: **una re-emisión puede
  romper la coherencia en silencio** — es exactamente la clase de fallo que esta sonda vigila.

### D2 — Calculador TS canónico (FIN-002, CRÍTICA certificada CxP)
`src/lib/accounts-payable/calculator.ts` — única fuente de cálculo de Total − Pagado = Saldo para CxP
(recepciones + servicios recibidos + comisiones), con neteo de reversas:

- `calculator.ts:261` — `if (t.direction === 'reversal') entry.paid -= amt;` (la contra-fila RESTA).
- Consumidores medidos: `src/app/api/accounts-payable/route.ts:12` y `src/app/api/accounts-payable/export/route.ts:13`
  (API y Excel consumen la MISMA fuente — controles del catálogo FIN-002).
- Batería: 34 pruebas del calculador + `e2e/accounts-payable.spec.ts` (certificación CxP vigente).

### D3 — Elegibilidad SQL del Reporte Entrega / cash report
`get_cash_report` — última re-emisión íntegra: `20261124120200_cp_ops_enervida_cash_report_eligibility.sql`
(re-emite la versión `20261120210000` §17):

- Pagos (salidas) y reversiones (entradas) solo de documentos VÁLIDOS: `EXISTS … status NOT IN ('voided'…)`
  (12 guards en el archivo), contra-filas `direction='reversal'` en bloque separado `payment_reversals`
  (el par original+reversa de un documento anulado netea a cero).
- La capa TS del reporte (`src/lib/cash-report/*`) consume ese RPC; `summary.ts` tipa el `paid_amount`
  desnormalizado que devuelve el trigger (D1) — el reporte cruza D1+D3.

## 2. Inventario de writers de `payment_transactions` (medido 2026-12-14)

**Motor vivo (SQL canónico):** `register_supplier_payment` y `register_supplier_payment_batch`
(`20261127120000_cpbra_r26_batch_reversal_netting.sql` — R-26), `register_ot_payment_batch`
(`20261127140000_cpbra_r03_ot_payment_batch.sql` — R-03), `reverse_supplier_payment`
(`20261126140000`), `register_sale_receivable_payment` (`20261201130000` — CxC), y `create_sale_v2` §17
(`20261211130000_cp_pos003_component_transfer_reference.sql` — POS-001 CRÍTICA certificada).

**Writers TS:** **cero inserts directos en el stream principal** — todas las rutas van por RPC
(`/api/payments` → `register_supplier_payment_batch`/`register_ot_payment_batch`/`register_supplier_payment`;
`/api/payments/[id]` → `reverse_supplier_payment`; `/api/production-orders/[id]/payments` → `register_supplier_payment`;
`/api/accounts-receivable/collect` → `register_sale_receivable_payment`).

**Único writer TS directo (fallback documentado):** `src/app/api/cash-report/adjustments/route.ts:197-209` —
INSERT directo con `ref_type='adjustment'`, `ref_id NULL`, **solo** si el RPC `register_cash_adjustment`
(`20261026000000_caja_serializacion_commit_coherente.sql:1811`) no existe (entorno sin migración aplicada,
guard :186 `PGRST202`). Fuera de las 4 familias documentales → el trigger no lo toca y no hay documento que
desnormalizar: **no rompe la coherencia D1**, pero sí es un writer fuera del motor y por eso queda en la
allowlist explícita de la sonda (aparecer otro writer TS directo enciende la sonda).

**Histórico SQL:** 54 migraciones contienen `INSERT INTO payment_transactions` (re-emisiones, backfills y
semillas históricas — el estado vivo es el listado del motor anterior).

## 3. Coherencia estructural hoy (verificada)

| Verificación | Resultado |
|---|---|
| Trigger vigente cubre las 4 familias | OK (`20261201130000:1592/1621/1648/1685`) |
| 5 RPCs del motor definidos | OK (ver §2) |
| Writers TS directos fuera del fallback | 0 |
| Calculador D2 netea reversas | OK (`calculator.ts:261`) |
| API + export consumen el calculador canónico | OK (`route.ts:12`, `export/route.ts:13`) |
| `get_cash_report` conserva guards ENERVIDA + `payment_reversals` | OK (`20261124120200`) |

## 4. Por qué R-33 sigue OPEN (progreso parcial)

La coherencia entre D1/D2/D3 es una **invariante estructural, no una garantía en runtime**: cualquier
re-emisión futura del trigger que pierda una rama (clase R-01), cualquier writer nuevo fuera del motor, o
la pérdida del neteo de reversas en cualquiera de las tres capas la rompería **en silencio**. Lo que este
ciclo aporta es la **red de regresión** (sonda §6 abajo). El cierre real exige una decisión de arquitectura
que toca una regla certificada.

## 5. Propuesta preparada para el propietario (§6 fila 3 — decisión «sí/no»)

**Opción A (recomendada): función canónica única.** `document_paid_state(p_ref_type, p_ref_id)` (o vista)
que derive Total/Pagado/Saldo de `payment_transactions` con las reglas del motor (neteo de reversas,
solo documentos válidos). El trigger D1 pasa a delegar en ella; los reportes (D3) consultan la misma
fuera; el calculador TS (D2) queda como espejo con batería de paridad trigger↔calculador en la aislada.
Coste: re-emisión de `update_payment_status` (superficie de pagos — FIN-* certificada → misión independiente).

**Opción B (menor): sin SQL.** Batería de paridad periódica (aislada) trigger↔calculador↔cash-report sobre
semillas fijas + la sonda de este ciclo. No consolida, pero detecta divergencia.

## 6. Mitigación de este ciclo — sonda `R-33` en el escáner (§9 del modelo)

`node scripts/quality/risk-scan.mjs --probe R-33` — 5 señales conservadoras (falso «resuelto» peor que
«abierto» con señal):
1. la última definición de `update_payment_status` conserva las 4 ramas (receipt/service/production_order|work/sale);
2. los 5 RPCs del motor siguen definidos en el stream;
3. cero writers TS directos sobre `payment_transactions` fuera del fallback documentado (§2);
4. el calculador canónico conserva el neteo de reversas y API+export importan de él;
5. la última `get_cash_report` conserva los guards de documentos anulados y el bloque `payment_reversals`.

Enciende ante cualquiera de las regresiones conocidas (rama perdida, writer fugado, neteo eliminado).
