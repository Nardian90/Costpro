# R-21 (SEC-002) — LOTE 2 (BATCH 2): primitiva de auth en `get_global_max_operation_date` + decisión de semántica del camino global NULL

**Fecha:** 2026-12-18 · **Misión:** ADNEGOCIO-R21-BATCH2-REMEDIATION-CLOSURE-001 · **Riesgo:** R-21 (SEC-002, ALTO, P2, AUTO)
**Base:** main `0843fe489` (v2.27) · **Migración:** `supabase/migrations/20261218120000_cp_sec002_auth_primitive_lot2.sql`
**Expediente predecesor:** `docs/audits/R-21-SEC002-AUTH-PRIMITIVE-LOT1-20261213/` (§5 define este lote)

## 1. Definición exacta de BATCH 2 (recuperada del expediente LOT1 §5 y del registro de riesgos v2.17)

- **Objetivo:** endurecer la tercera y última lectura endurecible del barrido SEC-002:
  `get_global_max_operation_date(p_store_id uuid DEFAULT NULL)` (SECURITY DEFINER,
  LANGUAGE sql, sin primitiva de auth), resolviendo la decisión de semántica del
  camino global NULL que motivó su diferimiento en el LOTE 1.
- **Superficie:** la función RPC única; sus llamadores directos (hook
  `useGlobalOperationDate.ts` y ruta `/api/work-dates`, ambos con tienda explícita
  en el flujo normal) y sus llamadores internos SQL (`validate_operation_date`,
  `validate_transfer_operation_date`).
- **Operaciones autorizadas:** migración por el stream + batería dedicada en la
  BD aislada + actualización de allowlist/sonda/manifiesto + aplicación §11g en
  producción cuando el alcance y la autorización lo cubran (esta misión, §3 del
  encargo).
- **Criterio objetivo de cierre:** cuerpo vivo de producción == migración;
  barrera verificada en vivo por actor (anon/no-miembro → 42501; miembro → OK en
  su tienda y 42501 en tienda ajena y en NULL; admin → OK global; service_role →
  OK); ACL espejo; allowlist 117 → 116 tras aplicar; fidelidad FULL 7/7; ledger
  con fila propia.

## 2. Matriz de trazabilidad

| Hallazgo | Superficie | Causa raíz | Remediación | Evidencia LOT1 preservada | Prueba | Criterio de cierre |
|---|---|---|---|---|---|---|
| R-21 SEC-002: lectura endurecible nº3 de las 36 del residual real | `public.get_global_max_operation_date(uuid)` | SECURITY DEFINER bypassa RLS; defensa solo por ACL — un `authenticated` podía leer el MAX operativo de una tienda ajena (p_store_id arbitrario) o el global (NULL) | Barrera canónica REM-R2-READ adaptada con semántica decidida (§3) + espejo ACL + guard DO fail-closed | Expediente LOT1 (§2 clasificación, §5 diferimiento); ledger fila 113; `audit-evidence/r21-lot1-rollout-20261215/` | Batería dedicada `scripts/r21/e2e-validate-r21-lot2.mjs` (23 casos); PRE/POST §11g paso `r21b`; fidelidad FULL; gate SQL en vivo | Ver sección 1 (criterios) — verificación en producción por §11g |

**Fuera de alcance expreso (sin cambios):** 3 lecturas baseline-only (`get_daily_income_aggregated`, `get_new_academy_cards`, `get_profit_report` — tras el snapshot canónico de R-28, decisión HUMAN pendiente del propietario); 6 escritores en superficies certificadas FIN/INV/PUR/POS (§6 fila 3, misión independiente con autorización del propietario); ~8 predicados con actor explícito (permanecen en allowlist con razón documentada); 2 backup service-only. No se modifican `validate_operation_date` ni `validate_transfer_operation_date` (helpers internos cuyos llamadores humanos ya llevan guards propios `has_store_access_as` — mismo tratamiento que LOT1).

## 3. Decisión de semántica del camino global NULL (2026-12-18)

**NO es una decisión de negocio nueva**: aplica dos doctrinas ya ratificadas por
el propietario en decisiones previas.

1. **REM-R2-READ-PREP FASE 4 A (2026-09-16, migraciones `rem_r2_*`):** el camino
   `NULL = ALL-STORES` no es una capacidad humana legítima para lecturas
   SECURITY DEFINER — los 13 lectores REM-R2 y `get_worker_commission_summary`
   (LOTE 1) lo rechazan con `ERR_UNAUTHORIZED_STORE: NULL` 42501.
2. **HSAA-20261027 / `has_store_access` (2026-10-27):** el nivel administrativo
   de plataforma (`admin|superadmin`, check central `is_admin()`) es el actor
   con alcance global legítimo — `has_store_access` ya le concede cualquier
   tienda.

**Adaptación** (la función conserva su camino NULL documentado como fallback
«docs sin tienda», usado por el badge global del dashboard multi-tienda de
administración):

- `service_role` → exento (canal de servicio confiable — patrón REM-R2-READ).
- `p_store_id NOT NULL` → `public.has_store_access(p_store_id)` estricta.
- `p_store_id NULL` → `public.is_admin()` (actor global); los miembros de tienda
  pasan SIEMPRE por la vía per-store (su `activeStoreId`); un no-admin sin
  tienda activa deja de leer el MAX global (fail-closed; degradación cosmética
  del badge — la UI muestra «—» sin romper: `useQuery` entra en estado de error
  y `maxDateFormatted` cae a «—»).

**Seguridad de las vías internas (verificada en código, 2026-12-18):**

- `validate_transfer_operation_date(origin, dest)` — invocada por
  `create_transfer` (migración `20261020000001`, líneas 375-379) y
  `confirm_transfer` (`20261018000000`, línea 225), que ya exigen
  `has_store_access_as(actor, origin)` y `has_store_access_as(actor, dest)`:
  ningún llamador humano legítimo llega aquí sin acceso a ambas tiendas.
  Las rutas de app (`/api/transfers`, `/api/transfers/[id]/confirm`) usan canal
  `service_role` (`getSupabaseAdminSafe`); `/api/sync/batch` usa JWT de usuario
  pero queda cubierto por el guard dual del propio `create_transfer`.
- `validate_operation_date(p_new_date, p_store_id)` — los ~12 escritores que la
  invocan pasan la tienda de la operación con guard propio previo
  (`has_store_access_as`, que devuelve false ante store NULL → `ERR_UNAUTHORIZED`
  antes de llegar aquí): el fallback NULL interno solo es alcanzable por canales
  service_role/admin.
- Directos: `/api/work-dates` exige `store_id` (400 si falta); el hook pasa
  `activeStoreId` (undefined → query deshabilitada; null → camino admin-ONLY,
  degradación cosmética).

## 4. Cambios del LOTE 2

1. **Migración** `20261218120000_cp_sec002_auth_primitive_lot2.sql`:
   - `get_global_max_operation_date(uuid)`: cuerpo vivo byte-exacto + barrera.
     Único cambio técnico para alojar la barrera: `LANGUAGE sql` → `plpgsql`
     (precedente REM-R2-READ: `get_low_stock_count`); el SELECT de cálculo se
     preserva byte-idéntico dentro de `RETURN (...)`. Sin cambios de firma
     (1 overload con `DEFAULT NULL`), sin cambios de volatilidad (VOLATILE
     viva), sin cambios de owner ni search_path.
   - Espejo ACL idempotente (`REVOKE PUBLIC/anon` + `GRANT authenticated,
     service_role` — re-declara el estado vivo verificado read-only).
   - Guard interno fail-closed (DO block): exige 1 overload, el marcador
     `ERR_UNAUTHORIZED_STORE`, ambas ramas de la semántica
     (`has_store_access` + `is_admin`) y el cálculo original.
   - DOWN documentado en la cabecera (re-emisión del cuerpo previo; cero datos).
2. **Allowlist** (`ci-gate-allowlist.json`): la entrada de
   `get_global_max_operation_date` pasa a razón de duración controlada
   («barrera migrada, pendiente §11g», patrón LOT1). Tras la aplicación §11g se
   retira (117 → 116) en el PR de cierre.
3. **Batería dedicada** `scripts/r21/e2e-validate-r21-lot2.mjs` (23 casos, cada
   uno en BEGIN…ROLLBACK — cero residuos; actores dinámicos: miembro con tienda
   propia, no-miembro, admin global, tienda ajena; declarada en
   `writers.manifest.json` `isolationProtected`).
4. **Sonda R-21** (`scripts/quality/risk-scan.mjs`): extendida al LOTE 2 —
   además del pin ≤119, el marcador del gate y la migración LOT1 con barrera,
   exige la migración LOT2 con barrera y ambas ramas de semántica + cálculo
   preservado + plpgsql.
5. **Aplicador §11g** `scripts/s11g-apply-step.mjs`: paso `r21b` con PRE
   fail-closed y POST por sondas (misma mecánica del paso `r21`).

## 5. Validación (BD aislada CostproE2E — producción PROHIBIDA para E2E)

- **Batería dedicada 23/23 OK** (2026-12-18): anon→42501 (store y NULL);
  no-miembro→42501 (store y NULL); **miembro→OK en SU tienda, 42501 en tienda
  ajena (lectura cruzada cerrada) y 42501 en NULL**; admin global→OK (store y
  NULL — el NULL devolvió el MAX global real); service_role→OK; canal interno
  sin JWT→OK (semántica REM-R2-READ); re-aplicación idempotente con guard DO;
  firma única; ACL espejo; cálculo preservado; higiene estable.
- **Batería LOT1 19/19 OK** re-ejecutada (regresión de los 2 endurecimientos
  previos, sobre la misma aislada con LOT2 aplicado).
- **SQL Security Gate en vivo contra PRODUCCIÓN (pre-§11g): TODO PASS** —
  116 hallazgos, 116 en allowlist (la función sigue allowlistada hasta aplicar).
- **SQL Security Gate en vivo contra la AISLADA (post-LOT2):**
  `get_global_max_operation_date` DEJA de ser hallazgo (barrera viva); el resto
  de hallazgos = allowlist + helpers `e2e_*` exclusivos del aislado (esperado:
  el gate de CI corre contra producción).
- **Manifiesto replay regenerado y verificado:** 272 migraciones en el tramo,
  `--check` MATCH (`6694bd5a…`); manifiesto oficial actualizado.
- **`check-writers`: OK** (batería LOT2 declarada en `isolationProtected`;
  scripts de recon no commiteados, patrón LOT1).
- **Fidelidad FULL ANTES (baseline, sin cambios): 7/7 PASS — 688 idénticas +
  5 declaradas** (helpers `e2e_*` del aislado). Durante la ventana de drift
  (aislada endurecida vs producción pendiente §11g) NO se certifica fidelidad:
  la divergencia de ESTA función es intencional y temporal (patrón LOT1); la
  certificación final se ejecuta tras la aplicación §11g.

## 6. Estado del riesgo tras el LOTE 2

**R-21 permanece OPEN (progreso parcial ampliado) hasta completar la
aplicación §11g en producción y su verificación en vivo** (§7 de este
expediente se actualiza con el resultado del rollout). Residual tras este lote:
6 escritores en superficies certificadas (§6 fila 3, autorización del
propietario), ~8 predicados con actor explícito (razón documentada), 3 lecturas
baseline-only (tras R-28), 2 backup service-only. R-21 NO se marca VERIFIED
mientras quede algún criterio de la lista §1 sin demostrar en producción.
