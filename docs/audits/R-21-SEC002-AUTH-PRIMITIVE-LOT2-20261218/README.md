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

## 7. Aplicación productiva §11g — continuación de la misión (2026-12-18)

**Estado: APLICADA Y VERIFICADA EN VIVO.** La migración `20261218120000` fue
aplicada a producción (`wthkddeleylijmonclxg`) por el canal gobernado §11g:
aplicador versionado `scripts/s11g-apply-step.mjs` (paso `r21b`), archivo
completo en UNA llamada transaccional a la Management API.

- **Integración:** PR #1872 fusionado a main (merge `e4bac7407`; CI 10/10 sobre
  el head definitivo `825500b4c` tras integrar main con merge normal — el primer
  run falló SOLO el gate de declaración CP-BRA-001 por encabezado sin marcador
  canónico; corregido con `## Reglas de negocio afectadas (CP-BRA-001)` + ID
  `SEC-002`. E2E Aislado del run intermedio: 2 fallos 250/252 NO reproducidos en
  re-run manual del mismo commit — clasificados como incidencia de
  infraestructura/flaky del E2E compartido, documentados en el worklog).
- **Respaldo previo con restauración REAL:** pg_dump -Fc vía pooler IPv4
  (13.694.400 bytes, sha256 `166f0eeb…`, 239 TABLE DATA) restaurado en PG 17.12
  local (initdb, puerto 55432): conteos IDÉNTICOS a producción (receipts 111 ·
  transactions 1.080 · payment_transactions 1.266 · fin_entries 4.610 ·
  fin_movements 15.467 · stores 15 · products 455 · ledger 112, max_id 117) +
  par FAC-0009 byte a byte. Errores de restauración solo de roles/ACL de
  plataforma (sin efecto en datos).
- **DOWN drill** sobre la instancia restaurada: aplicar → barrera viva →
  re-emisión del cuerpo previo (DOWN de la cabecera) → retorno byte-exacto al
  estado base (barrera=0, `LANGUAGE sql`, cálculo presente). Recuperación
  segura, cero datos.
- **PRE fail-closed 7/7 ×2** (doble check read-only contra producción, antes
  del merge y justo antes de aplicar: barrera ausente, ledger sin la versión,
  firma canónica, cuerpo PRE byte-exacto, dependencias+vista vivas, ACL
  esperada).
- **Aplicación:** HTTP 201 en 3.400 ms + reload pgrst 201.
- **POST 8/8** (tras corrección de la sonda de lenguaje: el comparador
  `prolang::regproc::text='plpgsql'` nunca matchea — regproc resuelve funciones,
  no lenguajes; el check correcto usa `pg_language.lanname`. Bug del VERIFICADOR,
  no de la migración: la aplicación quedó verificada con `pg_language.lanname`
  = plpgsql en vivo; el aplicador marcó POST_FALLIDO y NO registró el ledger en
  ese run — recuperación documentada: la fila se registró con el INSERT canónico
  del propio aplicador, idempotente, con sha256 computado programáticamente).
- **POST ampliado 20/20** (`r21-lot2-post-verify.json`): cuerpo vivo ==
  migración (35/35 líneas de contenido; el terminador `$function$;` no lo
  renderiza `pg_get_functiondef` por convención) · firma con DEFAULTs · ACL
  espejo · **autorización EN VIVO en producción** (BEGIN…ROLLBACK, cero
  residuos): anon→42501 ×2 · autenticado sin membresía→42501 ×2 · miembro
  activo→OK en su tienda + **42501 en tienda ajena** (lectura cruzada cerrada)
  + 42501 en NULL · admin→OK global y por tienda · service_role→OK ×2 · canal
  interno sin JWT→OK ×2 · ledger fila 118 íntegra · vista viva.
- **Ledger: fila 118** (`applied`, mechanism `owner_authorized_management_api
  (§11g)`, applied_by `owner_authorized:r21-batch2-rollout`, sha256
  `ebeb0b844070b430139cd8ca495d0f6397817ffd5c9eef452ea7455f084dd3fa`
  computado programáticamente y verificado en la fila).
- **Fidelidad FULL 7/7** (antes y después: 688 idénticas + 5 declaradas
  `e2e_*`) — la función deja de ser hallazgo del gate y desaparece de la
  ventana de drift.
- **Allowlist 117 → 116** (retiro en el PR de cierre; patrón LOT1). Gate SQL
  en vivo contra producción: TODO PASS con **115 hallazgos**, todos en
  allowlist.
- **ledger-sync-check:** MATCH 98 (fila 118 registrada; 0 migraciones aplicadas
  sin registrar) · SIN_APLICAR 55 · FICHERO_DESCONOCIDO 7 · bloqueantes 10 —
  SIN CAMBIO (deuda histórica protegida §6: filas 73/100/104 + 7 FILE_UNKNOWN).
- **check-writers OK · sonda R-21 verde (LOTE 1 + LOTE 2) · salud productiva
  200.**
- **Evidencia:** `audit-evidence/r21-lot2-rollout-20261218/` (backup + sha +
  TOC, drill de restauración y DOWN, pre-snapshot, PRE/POST del aplicador —
  incluida la corrida POST_FALLIDO con su diagnóstico—, post-verify, fidelidad
  antes/después, gates en vivo, ledger-sync, risk-scan).

## 8. Estado final del riesgo tras BATCH 2

**R-21 permanece OPEN (progreso parcial ampliado) — BATCH 2 completado,
integrado y demostrado.** Implementación integrada (PR #1872 fusionado) ≠
rollout productivo (§11g fila 118) ≠ verificación final (POST 20/20 en vivo +
fidelidad 7/7 + gates) — los tres escalones demostrados por separado. Residual
real restante (FUERA del alcance exacto de BATCH 2): 6 escritores en superficies
certificadas FIN/INV/PUR/POS (§6 fila 3 del modelo operativo — misión
independiente con autorización del propietario), ~8 predicados con actor
explícito (permanecen en allowlist con razón documentada), 3 lecturas
baseline-only (`get_daily_income_aggregated`, `get_new_academy_cards`,
`get_profit_report` — tras el snapshot canónico de R-28, decisión HUMAN
pendiente del propietario), 2 backup service-only (sin p_store_id, canal de
servicio). R-21 NO se marca VERIFIED mientras exista ese residual real de
SEC-002.
