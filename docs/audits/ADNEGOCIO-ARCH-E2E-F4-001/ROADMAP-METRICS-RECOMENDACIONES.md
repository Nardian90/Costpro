# ADNEGOCIO-ARCH-E2E-F4-001 — Recomendaciones para ROADMAP.md y METRICS.json

**Nota de alcance:** esta misión NO edita los documentos globales (pueden estar siendo actualizados por el agente responsable de R-36/registro). Las integraciones siguientes quedan como recomendación para la fase coordinada.

## 1. Corrección de la lectura de la fila 85 y del conteo «5 migraciones pendientes»

**En METRICS.json → `indicadores.migraciones_pendientes_aplicacion_productiva`:**

- Valor canónico correcto: **3** (no 5).
  - `20261201120000` vales salida editar — PENDIENTE real.
  - `20261201130000` cuentas por cobrar — PENDIENTE real (cambia firma `create_sale_v2` /36→/37; aplicar la última).
  - `20261208120000` receipts identidad normalizada — PENDIENTE real.
- `20261128153100` (fin f2) y `20261128153400` (fin f5): **aplicadas efectivamente en producción** — cubiertas por la fila 85 del ledger (registro `reconstructed_historical`, 7/7 SHA == repo, efectos verificados en vivo 2026-12-12: gates de gestión 6/6, `fin_rule_scope_guard`, triggers de inmutabilidad, `sum(m.amount_cup)`, `fin_active_generation`, frenos TRUNCATE).
- Sugerencia de detalle: sustituir la NOTA que duda de la fila 85 por la referencia a `docs/audits/ADNEGOCIO-ARCH-E2E-F4-001/MIGRATION-RECONCILIATION.md` (la verificación en vivo refuta la lectura «no quedaron aplicadas»: era la BD aislada la que carecía de f2/f5, ya corregido).

**En ROADMAP.md → ARCH-FIN-F5:** mantener la misión, pero su alcance real de aplicación productiva son las **3** migraciones pendientes; f2/f5 solo requieren (ya ejecutada por F4) la re-aplicación en la BD aislada, no operación productiva.

## 2. H-04 — cierre

**En ROADMAP.md → OLA 2 / ARCH-E2E-F4:** marcar EJECUTADA con los entregables de esta misión:
- Expediente `docs/audits/ADNEGOCIO-ARCH-E2E-F4-001/` (DIAGNOSTICO, FIDELITY-MATRIX, MIGRATION-RECONCILIATION, TEST-DESIGN, TEST-EVIDENCE).
- Gate de fidelidad `scripts/e2e/verify-e2e-fidelity.mjs` (ci: 4 secrets, en el workflow `e2e-isolated`; full: Management API, gate de agente/propietario).
- Spec `e2e/payroll-fidelity.spec.ts` en el smoke set del workflow.
- Estado final: cero drift no declarado producción↔E2E; verificador de nómina 36/36; fidelidad FULL 7/7; CI 3/3.
- Ver dictamen final y deuda residual en TEST-EVIDENCE.md §dictamen.

**En METRICS.json:** actualizar el indicador de fidelidad E2E de no-verificado a verificado (fecha 2026-12-12, expediente F4).

## 3. Deuda nueva detectada por esta misión (registrar)

| ID sugerido | Descripción | Evidencia | Prioridad sugerida |
|---|---|---|---|
| D-F4-1 | Stream DESACTUALIZADO respecto a producción para `is_party_store_connected` (guard de identidad fail-closed aplicado out-of-band, jamás vertido al stream) — una reconstrucción futura de E2E desde stream produciría el cuerpo sin guard; hoy lo impide la alineación + gate, pero el stream debe reconciliarse | FIDELITY-MATRIX.md #9; gate F1 lo declararía como drift si se comparara contra stream | P3 (protección activa existe) |
| D-F4-2 | No-idempotencia latente de `20261114180000` (no DROPea las políticas `*_admin_privacy_write`): una re-aplicación sobre un estado con las `_write` presentes falla 42710. Documentada; el procedimiento de esta misión la sortea (pre-limpieza) | MIGRATION-RECONCILIATION.md §3; apply-replay fallido del 2026-12-11T17:33 (evidencia INFRA-011) | P3 (archivo histórico inmutable; nueva migración solo si se necesita re-aplicar en limpio) |
| D-F4-3 | El registro R3 por marcadores (`replay-r3-reconcile.mjs`) valida PRESENCIA de objetos, no cuerpos — clase de defecto que permitió el drift H-04. El gate de fidelidad F1 ahora lo detecta, pero el propio R3 debería exigir la corrida del gate tras cualquier `--register` | DIAGNOSTICO.md §3 | P2 |
| D-F4-4 | El apilador omite por estado 'aplicada' sin comparar cuerpos — un reset parcial puede regresar funciones compartidas con definidores posteriores (lección `register_reception`). El procedimiento de cierre transitivo está documentado en el expediente; incorporarlo como aviso en el propio apilador es mejora opcional | FIDELITY-MATRIX.md §superficie afectada #4 | P3 |

## 4. Recomendación operativa para el propietario

- Añadir `SUPABASE_ACCESS_TOKEN` como secret del entorno GitHub `e2e-isolated` (solo lectura de plataforma) permitiría cablear el modo FULL del gate de fidelidad directamente en CI (hoy corre como gate de agente/propietario). Decisión del propietario; el modo CI (3/3) ya cubre la clase de deriva ACL/centinela con los 4 secrets existentes.
