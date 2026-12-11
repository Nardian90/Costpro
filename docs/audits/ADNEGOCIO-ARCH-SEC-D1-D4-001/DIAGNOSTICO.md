# ADNEGOCIO-ARCH-SEC-D1-D4-001 — Diagnóstico

**Misión:** cierre de los cuatro hallazgos derivados D1-D4 del dominio Servicios Recibidos
(rutas alternativas PostgREST + RPC), detectados durante la continuación de
ADNEGOCIO-ARCH-SEC-F1+F2-001 (§2.4/§2.5 «rutas alternativas») y documentados como
«preparados, NO aplicados» en su expediente. Esta misión los formaliza como migración
canónica, los valida en CostproE2E, los integra en `main` y los aplica a producción bajo
CP-INFRA-019/§11g, dentro del ciclo ADNEGOCIO-SECURITY-CYCLE-CLOSURE-001.

**Rama:** `fix/arch-sec-d1-d4-20261211` (desde `main` `b778170d6c83d8b22db7d47a1f0f05443bee93fd`,
tras integrar F1+F2 PR #1816 y F3 PR #1813).
**Prioridad:** P1 — aislamiento multitienda (defensa en profundidad del dominio).

## 1. Hallazgos (estado PRE verificado en vivo, CostproBD, 2026-12-11, read-only)

Superficie: `service_reception_links`, `service_cost_distributions`,
`service_production_order_links`, RPC `get_product_cost_analysis`.

| ID | Objeto | Vulnerabilidad PRE (verificada) |
|---|---|---|
| D1 | `srl_insert_authenticated` (INSERT TO authenticated) | `WITH CHECK` unilateral: solo valida `has_store_access(rs.store_id)` del SERVICIO; NO valida la tienda de la RECEPCIÓN vinculada → INSERT cross-store vía PostgREST directo (vínculo servicio tienda A ↔ recepción tienda B). |
| D2 | `scd_insert_authenticated` (INSERT TO authenticated) | `WITH CHECK` unilateral: solo el servicio; NO la tienda de la recepción propietaria del `receipt_item` → distribución de un servicio de la tienda A sobre un ítem de la tienda B (contaminación de costos). |
| D3 | RPC `get_product_cost_analysis` (SECURITY DEFINER, owner postgres, EXEC solo service_role) | Filtra `receipts.store_id` pero el `LEFT JOIN` a `service_cost_distributions` NO acota la tienda del servicio del propio `scd` (el importe proviene de `scd`) → una distribución contaminada (D2) inyecta importes de otra tienda en el análisis de la tienda víctima. |
| D4 | `spol_read` (SELECT TO authenticated) | `USING (true)` — legible cross-store por cualquier autenticado (dato relacional de tenant; familia H-02). |

**Consistencia de datos en producción (PRE):** 0 filas cross-store verificadas en las 3
combinaciones (evidence de F1+F2 `f1-estado-vivo-dominio-prod.json`); conteos PRE de esta
misión: `service_reception_links` 0 filas, `service_cost_distributions` 0 filas,
`service_production_order_links` 1 fila. El riesgo es de defensa en profundidad (rutas
alternativas), no de contaminación existente.

**Contrato PRE del RPC (capturado para no-regresión):**
`p_product_id uuid, p_store_id uuid` → `TABLE(receipt_id uuid, receipt_date timestamptz,
quantity integer, unit_cost double precision, service_type text, service_amount numeric,
total_cost numeric, unit_cost_final numeric)` · SECURITY DEFINER ·
`search_path=pg_catalog, public, pg_temp` · owner `postgres` · ACL `{postgres=X, service_role=X}`.

## 2. Origen documentado

- Preparado original (migración no aplicada + validación reversible BEGIN…ROLLBACK):
  `docs/audits/ADNEGOCIO-ARCH-SEC-F1-F2-001/evidence/f1-db-hardening-prepared.sql` y
  `f1-db-hardening-rollback-validation.json` (gaps reproducidos → 4 cierres demostrados:
  42501 ×2, spol 2→1, análisis víctima 70→0, RPC legítimo 50→50).
- Esta misión re-contrastó el artefacto contra el estado real de producción (§1) y lo
  formalizó como migración canónica del repositorio.

## 3. Alcance y fuera de alcance

**Dentro:** D1, D2, D3, D4 (las 3 políticas + el RPC), batería E2E, contrato vitest,
aplicador gobernado, expediente, worklog, reconciliación de manifiestos (replay 259,
writers), aplicación productiva §11g y post-verificación.

**Fuera:** H-04 (deuda P1 independiente), H-05/SEC-005 (deuda funcional P2 documentada),
resto de políticas del dominio (srl/scd SELECT/UPDATE/DELETE, spol_write — preservadas y
verificadas), reglas de negocio (CP-BRA-001: los cálculos del RPC no cambian), riesgos
R-35/R-36 y demás registro de riesgos, F2/F3 (ya aplicadas — prohibido reaplicar).

## 4. Matriz real al cierre de la misión

| Elemento | Estado GitHub | Estado producción | Acción |
|---|---|---|---|
| D1-D4 (migración `20261211120000`) | PR propio, validado, integrado | PRE verificado → aplicar UNA VEZ §11g | Remediar |
| F1+F2 | PR #1816 MERGED `cfe4e3db5` | F2 aplicada (ledger fila 102) | Sin reaplicar |
| F3 | PR #1813 MERGED `b778170d6` | F3 aplicada (ledger fila 101) | Sin reaplicar |
