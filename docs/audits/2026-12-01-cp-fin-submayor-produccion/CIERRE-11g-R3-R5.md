# CP-FIN-SUBMAYOR — Cierre del ciclo: aplicación §11g (20261130120000), reconstrucción canónica del replay (R3) y pulido R5

**Fecha:** 2026-12-01 · **Autorización:** propietario («Aplicar la migración 20261130120000 a producción (flujo §11g) · Reconstrucción canónica del replay en la BD aislada (deuda R3) · Pulir R5») tras el veredicto CONFIRMADO de las 6 dimensiones en [REVISION.md](../2026-11-30-cp-fin-submayor-review/REVISION.md).
**Rama:** `feat/submayor-contable-20261130` (PR #1761) · **Producción:** CostproBD `wthkddeleylijmonclxg` · **Aislada:** CostproE2E `lguovmvrozxgssupkwpf`.

---

## 1. Pulido R5 — el universo del indicador «Equilibrio»

**Hallazgo R5 (REVISION.md):** con filtro de cuenta única, «Equilibrio» contaba los asientos del período completo (188) mientras «Asientos» contaba solo los asientos con líneas en la cuenta filtrada (173).

**Corrección (RPC `fin_get_subledger`):** el CTE `entry_totals` pasa de `WHERE m.entry_id IN (SELECT id FROM entries_set)` a `WHERE m.entry_id IN (SELECT entry_id FROM lines)` — el equilibrio comparte universo con el indicador «Asientos», pero **se sigue evaluando sobre TODAS las líneas de cada asiento** (es un hecho del asiento completo, no de las líneas que pasan el filtro). Sin filtro de cuenta el resultado es idéntico al previo.

- Tests estáticos: nuevo caso «R5 (revisión): equilibrio sobre los asientos VISIBLES del filtro» — vitest submayor **36/36**.
- UI/exportaciones: sin cambios (leen los indicadores de la RPC — coherencia automática).
- **Verificación EN VIVO (BD aislada reconstruida, smoke 7/7 — `scripts/e2e/fin-submayor-smoke-r5.mjs`):**
  - Sin filtro: 376 partidas / 188 asientos / Debe = Haber = 445.080 / dif 0 / 188+0 = 188 asientos.
  - Filtro `PAS_SERV_PEND`: movimientos 173 · **asientos 173 · equilibrados 173 (antes 188)** · 173+0 = 173.

## 2. Aplicación §11g a producción — `20261130120000_cp_fin_submayor.sql`

**Hallazgo PRE:** las 3 funciones YA existían en producción en la versión post-R1/R2 (aplicación fuera de expediente de una sesión previa, sin registro). El estado era anterior al pulido R5.

**Aplicación ÚNICA** (`scripts/fin-submayor-apply-prod.mjs`, guard CP-INFRA-019 doble flag, canal Management API):

| Elemento | Valor |
|---|---|
| Archivo | `supabase/migrations/20261130120000_cp_fin_submayor.sql` · sha256 `5aed3f4126ec680349b12239259316f1b6dc0ec0c43a677c5179c8d2a232ad0d` (versión FINAL con R5) |
| Modo | ACTUALIZACIÓN de versión (pre-R5 → final; CREATE OR REPLACE, lote único, sin reintentos) |
| Salva PRE | conteos: fin_entries 4.507 · fin_movements 15.215 · fin_categories 47 · fin_rule_versions 20 · fin_posting_errors 1 · superficie fin_* 60 funciones |
| POST | **16/16 marcas**: firmas 13/2/4 args · ACL service_role exclusiva ×3 · STABLE+SECURITY DEFINER+search_path ×3 · gate F2 ×3 · FIN-015 · FIN-009 · fix R1 · fix R2 · **fix R5** · comentarios · datos intactos (delta 0) · superficie invariada (+0/−0) |
| NOTIFY | `pgrst 'reload schema'` enviado |
| Prueba negativa en vivo | `fin_get_entry_detail(uuid real, NULL)` vía canal sin identidad → **ERR_UNAUTHORIZED** (gate F2 activo en producción); con uuid inexistente → ERR_NOT_FOUND (antes del gate, sin fuga: EXECUTE solo service_role) |
| Rollback | `supabase/rollbacks/20261130120000_rollback_cp_fin_submayor.sql` (no fue necesario) |

## 3. R3 — Reconstrucción canónica del libro de replay (BD aislada)

**Estado previo (fail-closed):** `--apply-replay` abortaba en `20261116120000_cp_fin_t12_privilege_hardening.sql` (precondición exige la firma antigua `fin_post_document_annulment(text,uuid)`); 65 posiciones aplicadas fuera del libro no figuraban en `e2e_infra.e2e_migrations_replay_state`; submayor aplicado quirúrgicamente sin registro.

**Remediation ejecutada** (la «re-registro de hashes» prevista por R3 — una reconstrucción desde baseline NO es viable: el stream reproduce el fallo determinista 42725 de la posición `20261024150000`, ya documentado en CP-E2E-RECONCILE-003):

1. `scripts/e2e/replay-r3-reconcile.mjs` (PLAN/--register): guard identidad+centinela, superficie aislada ⊇ producción, verificación por **marcadores de catálogo por migración** (tablas, funciones, columnas, índices, políticas, triggers, vistas, enums) + **verificaciones especiales** para archivos sin marcadores DDL:
   - T12 (20261116120000): efecto ACL final (`fin_entry_reversal_residual` solo service_role) — su precondición interna exige una firma ya sustituida, jamás puede re-aplicarse;
   - fin004 ACL (20261120215000): `get_transactions` sin EXECUTE a PUBLIC/anon;
   - submayor (20261130120000): versión FINAL (marcador «PULIDO R5» + fixes R1/R2) — la aislada tenía la pre-R5 → NO registrada → re-aplicada por el apilador;
   - apai supplier link (20261126120100): efecto presente (evita duplicar auditoría);
   - cpsec fx backup (20261128173000): **hallazgo del cierre** — su cabecera define no-op limpio en la aislada (tabla ausente), pero el `COMMENT ON TABLE` final fuera del guard lanza 42P01; registrado por su efecto previsto documentado (tabla ausente → no-op). Recomendación futura: mover el COMMENT dentro del guard en una migración nueva.
2. Registro: **52 posiciones** reconciliadas con hash exacto del manifiesto (evidencia por objeto, sin registro a ciegas).
3. `--apply-replay` oficial: aplicó el tramo pendiente en orden canónico (1 fallo intermedio fail-closed en 235 → resuelto por la verificación especial anterior; segunda corrida **240/240**).
4. **Estado final:** `--verify` 240/240 aplicadas, 0 fallidas · baseline OK · RLS 186/186 · centinela true · superficie aislada 677 ⊇ producción 674 (faltan 0) · `build-migrations-replay.mjs --check` MATCH (`c1d851ec9ebce3e0…`) · `check-e2e-config` OK · `verify-remote-e2e.mjs` → **«Base aislada PREPARADA»** · smoke del submayor 7/7.

**Efecto adicional (R4):** `20261129140000_cp_master_ensure_fin_init` y `20261129150000_cp_master_fin_coverage_report` quedaron aplicadas a la aislada por el tramo canónico — la aislada ya no diverge de producción en esas funciones.

## 4. Evidencias

| Archivo | Contenido |
|---|---|
| `audit-evidence/INFRA-011/remote/r3-reconcile.json` | PLAN + registro por posición con marcadores |
| `audit-evidence/INFRA-011/remote/apply-replay.json` | corrida oficial del apilador (fallo 235 documentado + reanudación) |
| `audit-evidence/INFRA-011/remote/verify.json` | 240/240 · RLS 186/186 · centinela |
| `audit-evidence/INFRA-011/remote/fin-submayor-smoke-r5.json` | smoke funcional 7/7 con evidencia R5 en vivo |
| `audit-evidence/INFRA-011/remote/inspect.json` | identidad CostproE2E · ACTIVE_HEALTHY |

## 5. Condiciones de cierre

- Producción: migración final vigente y verificada; CERO cambios de datos (delta 0 en las 5 tablas fin_*); CERO cambios de permisos fuera de las 3 funciones nuevas; historial intocado.
- Aislada: libro canónico 240/240; centinela intacto; datos de prueba conservados (re-aplicaciones idempotentes).
- El ciclo del PR #1761 (fusión) se documenta en el mensaje de fusión tras checks verdes.
