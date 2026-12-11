# ADNEGOCIO-ARCH-E2E-F4-001 — Matriz de fidelidad de las nueve funciones (H-04)

**Fecha:** 2026-12-12 · **Ejecutor:** Z.ai · **Rama:** `fix/arch-e2e-f4-payroll-fidelity` (base `86f1d8b06`)
**Fuentes:** diagnóstico ARCH-GLOBAL-001 (H-04) + verificación en vivo de producción (SOLO LECTURA) y CostproE2E (2026-12-12).

Las nueve funciones se recuperaron del diagnóstico original (H-04, `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DIAGNOSTICO.md` §3): familia payroll ×7 (`create/update/confirm/account/mark_payroll_paid/void_payroll`, `set_worker_salary_rate`) + `activate_master_product` + `is_party_store_connected`. Ninguna fue inventada ni supuesta.

## Matriz — estado ORIGINAL (al inicio de la misión) → corrección → resultado

| # | Función (firma de identidad) | Última migración stream | Defecto de fidelidad original en E2E (clase) | Corrección aplicada | Resultado |
|---|---|---|---|---|---|
| 1 | `create_payroll(p_store_id uuid, p_tipo_nomina text, p_period_start date, p_period_end date, …, p_user_id uuid)` (13 params) | 20261114180000 | **Definición distinta** — guard laxo `has_store_access_as` (versión 20261112180000) en lugar de `can_manage_payroll_as`; único diff de cuerpo = la línea del gate | Re-aplicación canónica de 20261114180000 vía apilador (reset de fila de replay + `--apply-replay`) | **IDÉNTICA a producción** (md5 de `pg_get_functiondef` coincide) |
| 2 | `update_payroll(…)` | 20261114180000 | Ídem #1 | Ídem #1 | **IDÉNTICA** |
| 3 | `confirm_payroll(p_payroll_id uuid, p_user_id uuid)` | 20261114180000 | Ídem #1 | Ídem #1 | **IDÉNTICA** |
| 4 | `account_payroll(p_payroll_id uuid, p_user_id uuid)` | 20261114180000 | Ídem #1 | Ídem #1 | **IDÉNTICA** |
| 5 | `mark_payroll_paid(p_payroll_id uuid, p_user_id uuid)` | 20261114180000 | Ídem #1 | Ídem #1 | **IDÉNTICA** |
| 6 | `void_payroll(p_payroll_id uuid, p_reason text, p_user_id uuid)` | 20261114180000 | Ídem #1 | Ídem #1 | **IDÉNTICA** |
| 7 | `set_worker_salary_rate(p_worker_id uuid, p_rate_type text, p_rate_amount numeric, p_currency text, p_valid_from date, p_user_id uuid)` | 20261114180000 | Ídem #1 | Ídem #1 | **IDÉNTICA** |
| 8 | `activate_master_product(p_master_id uuid, p_store_id uuid, p_user_id uuid, p_operational_class product_operational_class)` | 20261116140000 | **Definición distinta** — sin manejo de conflicto SKU huérfano (`ERR_LOCAL_CONFLICT`, `v_existing_is_active`) de 20261116140000 | Re-aplicación canónica de 20261116140000 (+ cierre transitivo: 4 definidores posteriores de `register_reception`) | **IDÉNTICA** |
| 9 | `is_party_store_connected(p_tenant_id uuid, p_store_id uuid)` | 20261105130000 (stream) — **producción ADELANTE del stream** | **Definición distinta + diferencia de permisos** — sin guard de identidad (`CI-GATE secdef_no_auth`: `auth.uid() IS NOT NULL OR auth.role() = 'service_role'`) y con `EXECUTE` a anon en E2E | Re-aplicación de 20261105130000 + **alineación quirúrgica E2E := definición viva de producción** (el stream NO contiene el guard: hardening out-of-band jamás vertido al stream) + `REVOKE EXECUTE FROM PUBLIC, anon` | **IDÉNTICA** (cuerpo con guard + ACL anónima denegada, como producción) |

## Contrato por función (verificado en vivo tras la corrección)

Propiedades comunes de las 9: `SECURITY DEFINER`, `search_path` fijado (`public` [+ `pg_temp`]), propietario `postgres`, `EXECUTE` solo para roles autorizados (anon denegado en las 9), firmas idénticas producción↔E2E.

| Función | Regla de negocio esencial | Datos necesarios | Resultado esperado |
|---|---|---|---|
| create_payroll | Confección en borrador; totales server-side; monomoneda; validación coherencia horaria/diaria; anti-duplicado por trabajador; idempotencia por clave | tienda + trabajador con tarifa vigente + items (horas/días/conceptos) | draft + numeración NOM + `idempotency_registry` |
| update_payroll | Edición de borrador con revalidación | nómina draft | draft actualizado |
| confirm_payroll | `draft→confirmed` con revalidación de totales y lock | nómina draft | confirmed + reviewed_by/at |
| account_payroll | `confirmed→accounted` con contabilización | nómina confirmed | accounted + asientos |
| mark_payroll_paid | `confirmed→paid` | nómina confirmed | paid + paid_by/at |
| void_payroll | `draft|confirmed→voided`; motivo obligatorio ≤500 | nómina draft/confirmed | voided + auditoría |
| set_worker_salary_rate | Tarifa vigente sin solapes (`ERR_RATE_OVERLAP`) | trabajador + tarifa | tarifa + historial |
| activate_master_product | Activación local de fila maestra vinculada; **conflicto SKU huérfano → `ERR_LOCAL_CONFLICT`** (nuevo en 16140000); gobernador para reactivación global | tienda conectada + producto maestro | producto activo vinculado |
| is_party_store_connected | ¿Tienda conectada al clasificador maestro? **Guard de identidad fail-closed** (producción): sin JWT ni service_role → false aunque esté conectada | tenant + tienda con `party_store_links.status='connected'` | booleano |

## Superficie afectada MÁS ALLÁ de las 9 (mismo defecto sistémico, corregida en esta misión)

1. **Políticas RLS de nómina (4 tablas):** en E2E coexistían las políticas laxas `*_store_isolation` (PERMISSIVE ALL, cualquier miembro) con las restrictivas `*_admin_privacy` — en PostgreSQL las PERMISSIVE se combinan con OR ⇒ RLS efectivamente laxa. Corregido: solo quedan las 8 políticas `admin_privacy(+_write)`, RLS FORCED en las 4 tablas.
2. **ACL de 12 funciones SECURITY DEFINER** (incluida #9): E2E otorgaba `EXECUTE` a anon (8 funciones) o a authenticated (4 funciones service-role-only) donde producción lo deniega. Alineadas a producción: `can_read_master_parties`, `close_cash_shift`, `cp_recep001_backfill_confirm_notes`, `create_devolution_v2`, `current_user_tenant_id`, `fn_party_link_tenant_coherence`, `get_cash_balances_by_currency`, `get_cash_currency_summary`, `get_cash_ledger`, `has_store_role`, `open_cash_shift`, `is_party_store_connected`.
3. **f2/f5 del lote §11g (fila 85):** E2E tenía cuerpos pre-f2/f5 (10 funciones `fin_*`) mientras producción ya los tiene aplicados — re-aplicadas en E2E (ver MIGRATION-RECONCILIATION.md).
4. **`register_reception`:** la re-aplicación de 20261116140000 la regresó a la versión del 16-11 (los definidores posteriores estaban marcados 'aplicada' y el apilador los omitía) — detectado por re-escaneo de drift y corregido con el **cierre transitivo de definidores** (4 migraciones posteriores re-aplicadas). Lección incorporada al gate de fidelidad.
5. **Comentarios obsoletos en 5 rutas API de nómina** (`src/app/api/payrolls/*`): documentaban el contrato laxo `has_store_access_as` — actualizados al contrato real (`can_manage_payroll_as`, nivel administrativo).

## Evidencia

- `evidence/f4-fase12-inventario.json` — inventario inicial (funciones, políticas, grants, RLS, replay state, ledger, §11g en vivo).
- `evidence/f4-fase234-estado.json` — verificación fila 85 + drift completo antes/después.
- `evidence/f4-alineacion-result.json` — alineación quirúrgica (is_party_store_connected + 12 ACL).
- `evidence/f4-e2e-fidelity.json` — gate de fidelidad FULL final (7/7 PASS; 674 cuerpos idénticos + 12 divergencias declaradas).
- `audit-evidence/INFRA-011/remote/e2e-fidelity.json` — salida canónica del gate.
