# R-17 · PRO-004/DOC-004 — Baja lógica simétrica de terceros (guard de hard delete + reset)

**Fecha:** 2026-12-16 · **Agente:** ciclo diario de riesgos (cron 555207) · **Riesgo:** R-17 (AUTO, ALTO, P3, last_action 2026-11-30 — FIFO del día; R-21/R-33 bloqueadas por decisiones del propietario §6 fila 3, R-12 con last_action fresco)
**Reglas:** PRO-004 (CONTRADICTORIA, cumplimiento PARCIAL) / DOC-004 · **Rama:** `fix/risk-17-20261216` · **Migración:** `20261216120000_cp_pro004_party_soft_delete_guard.sql`

## 1. Hallazgo

`suppliers`/`customers` se borraban **FÍSICAMENTE** en el reset destructivo de tienda
(evidencia original `20260817000002:155`, vivo en `20261021120000:531,598`) mientras el
modelo de producto es **baja lógica** (`is_active=false`): el catálogo PRO-004 lo marca
CONTRADICTORIA/PARCIAL — `profiles`/`master_*` ya tienen soft delete +
`prevent_hard_delete_profile` (Iteración 12/Q6, `20260805000002`), y el daño citado es la
**pérdida de trazabilidad** de los documentos que referencian al tercero como snapshot TEXT.

## 2. Diagnóstico medido (solo lectura)

**Caminos de hard delete de terceros (censo completo):**
- `reset_store_data` (viva: `20261021120000:435-669`): `DELETE FROM customers` (:531) y
  `DELETE FROM suppliers` (:598). Única re-emisión viva (verificada: última entre 683
  migraciones que contienen la firma).
- `e2e_hard_delete_store` (`20261005120000:173-174`): helper de infraestructura de testing,
  **desactiva los triggers USER** de las tablas afectadas (customers/suppliers en su lista)
  antes de borrar y los re-habilita al final — mecanismo que hace innecesario tocarlo.
- Cascadas FK: `customers.store_id`/`suppliers.store_id` → `stores` ON DELETE CASCADE
  (borrar una tienda dispara triggers de fila en terceros).
- **0** `.delete()` sobre customers/suppliers en `src/` y `e2e/` (PostgREST/SDK); la API de
  customers no tiene handler DELETE; suppliers opera por baja lógica (20261101120000:57).

**Compatibilidad de la baja lógica con los dedups vivos (re-creación tras reset):**
- R-15 (`20261126160000`): reuso/sospechosos solo entre proveedores **ACTIVOS**
  (`COALESCE(s.is_active, true)`) → filas inactivas no bloquean.
- R-16 (`20261212130000`): unicidad ci solo clientes LOCALES y **ACTIVOS** (índice parcial) →
  inactivas fuera.
- Snapshot de producción 20260828: `suppliers`/`customers` sin UNIQUE duro por
  (store_id, name); ambas con `is_active boolean DEFAULT true`.

## 3. Fix mínimo (2 capas, mismo patrón canónico que profiles/Q6)

1. **Guard fail-closed** `prevent_hard_delete_party()` + triggers `BEFORE DELETE` en
   `customers`/`suppliers` → `ERR_PARTY_HARD_DELETE_BLOCKED`. **Exención E2E**
   (CP-INFRA-011): si el centinela `e2e_is_isolated_db()` existe y responde `true`
   (BD aislada CostproE2E, desechable), el DELETE se permite — la maquinaria de teardown
   queda intacta. Sin centinela o con error al leerlo ⇒ bloqueo (fail-closed; producción).
   Doble protección en la aislada: el centinela Y el disable de triggers USER del helper.
2. **Re-emisión de `reset_store_data`** con el cuerpo vivo preservado **byte-exacto** salvo
   las 2 sentencias convertidas a `UPDATE ... SET is_active = false WHERE store_id =
   target_store_id AND COALESCE(is_active, true)` (paridad por subcadena en construcción:
   10.485 chars de segmentos preservados; guards fail-closed ERR_UNAUTHORIZED /
   ERR_MANAGEMENT_ACCESS_REQUIRED / ERR_STORE_VALIDATION_UNAVAILABLE y ACL byte-exactos;
   firma, SECURITY DEFINER, search_path, GRANTs intactos). Sin la re-emisión, el guard
   rompería la ruta productiva `/api/stores/reset`.

**No tocado:** reglas certificadas FIN/POS-001/INV-003/005/PUR-001 (ninguna función
certificada re-emitida — los writers certificados no borran terceros), `e2e_hard_delete_store`
(sin cambios), RLS de suppliers (20261101120000), datos.

## 4. Evidencia

| Verificación | Resultado |
|---|---|
| Test estático (`src/__tests__/migrations/r17-party-soft-delete-guard.test.ts`) | **14/14** |
| Batería aislada (`scripts/r17/e2e-validate-r17.mjs`, BD CostproE2E, guard canónico) | **27/27** |
| Manifiesto replay `--check` (269 migraciones) | **MATCH** (sin deriva) |
| `check-writers` (batería declarada isolationProtected, 86) | **OK** |
| Escáner (`node scripts/quality/risk-scan.mjs`) | schema+consistencia OK, **17 sondas**, sonda R-17 verde |
| Escaneo de secretos del diff (github_pat_, sb_secret_, sbp_, sb_publishable_, eyJhbGciOi) | **0 coincidencias** |
| Gate de contrato (Capa C, REM-INV-6) tras integración #1859 | **0 bloqueantes** — drift intencional `reset_store_data/3` documentado en `ci-gate-allowlist.json` (source_of_truth_baseline, vence 2026-12-31; retiro + re-certificación del surface tras §11g, patrón create_sale_v2/void_transaction) |

**Batería 27/27 — casos clave:** exención E2E probada EN VIVO (T01/T02: DELETE permitido con
centinela true), fail-closed probado EN VIVO (T03/T04: `DROP FUNCTION e2e_is_isolated_db()`
transaccional ⇒ `ERR_PARTY_HARD_DELETE_BLOCKED`, centinela restaurado tras ROLLBACK — T05),
reset REAL en tienda efímera (T06: clientes/proveedores permanecen con `is_active=false`,
`store_reset_completed` auditado, re-creación con nombre idéntico sin bloqueo),
`e2e_hard_delete_store` íntegro CON los triggers (T07: deleted=true, 0 residuos), higiene
net-delta-0 (T08).

**Hallazgo colateral de infraestructura (PREEXISTENTE, sin relación con el diff):** la
función `e2e_hard_delete_store` falla con `23503 audit_logs_store_id_fkey` SOLO cuando la
llamada referencia `public.stores` en el MISMO statement (el trigger preexistente
`audit_store_changes`/2026-03-03 inserta `DELETE_STORE` con `store_id` del row ya borrado).
Llamada en statement separado: éxito verificado (T07). Los flujos productivos no usan esa
forma (borrado de tiendas es soft-delete según el encabezado del propio helper).

## 5. Pendiente para el propietario

- Aplicación §11g en producción por el canal gobernado (como R-07/R-08/R-09/R-12/R-16/R-19
  antes de VERIFIED). La migración queda en el paquete SIN_APLICAR del ledger.
- Sin decisiones HUMAN nuevas del día: R-12 (purchase_orders §6 fila 3), R-21 LOTE 2,
  R-33 opción A/B, R-13, R-28 y R-35 siguen a la espera del propietario.

## 6. Aplicación productiva §11g — CIERRE (ADNEGOCIO-R17-PRODUCTION-ROLLOUT-CLOSURE-001, 2026-12-16)

**Estado: `20261216120000` APLICADA Y VERIFICADA EN PRODUCCIÓN (ledger fila 117) — R-17 COMPLETAMENTE CERRADA: R-17 → VERIFIED; fidelidad FULL 7/7 con 0 divergencias.**

- **Preflight real:** `origin/main` = `2d8eecd66` (merge R-12 PO, sin avance posterior); PR #1863
  (registro v2.23, R-17→SOLVED) MERGED (`d8c8c02f6`, 2 archivos solo registro); PR #1862 (fix)
  fusionado `a847d26f7`. Worktree propio `r17-main` desde main real; checkouts ajenos
  (`fix/arch-r36-branch-protection`, `verify-main`) NO tocados.
- **Estado pre-aplicación (MEDIDO, READ-ONLY):** ledger 111 filas y **0 de `20261216120000`**;
  guard `prevent_hard_delete_party` AUSENTE (0 funciones / 0 triggers); `reset_store_data(3-arg)`
  vivo con `DELETE FROM customers`/`DELETE FROM suppliers` (md5 `9265a899…`); centinela
  `e2e_is_isolated_db` ausente (fail-closed); 3 clientes/11 proveedores activos, RLS en ambas
  tablas; R-12 intacto (10 triggers del validador + fila 116).
- **Aplicación §11g (canal gobernado, autorización del propietario por prompt de la misión):**
  aplicador versionado `scripts/apply-migration.mjs --target prod --confirm-prod` con
  `ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND` (archivo COMPLETO en UNA llamada
  transaccional): **HTTP 201, 2026-12-16 19:17:55-19:17:59 UTC** + reload pgrst 201.
  Registro en el ledger: **fila 117** (`applied`, sha256 programático
  `d848e4be22217d361574d55b5aab5f3e31bf6af18179da2dc3ab27c94367add7`, mecanismo
  `owner_authorized_management_api (§11g)`, evidencia `audit-evidence/r17-rollout-20261216/`,
  applied_by `owner_authorized:r17-rollout-20261216`).
- **Respaldo y recuperación:** volcado lógico fresco 13.149.029 bytes (sha256 `c324ab02…`,
  19:08:40-19:13:27 UTC) + TOC íntegro (3.940 entradas; 239 TABLE DATA; 7 tablas críticas
  verificadas) + restauración REAL en PG 17.12 aislado: **18/18 conteos idénticos** + hash de
  integridad del ledger idéntico + par FAC-0009 idéntico + rectificaciones 22/25 idénticas +
  md5 del reset idéntico al productivo + **DOWN drill probado** (aplicar → probe de bloqueo
  `ERR_PARTY_HARD_DELETE_BLOCKED` en la restauración → revertir → retorno byte-exacto al
  estado base) + copia cifrada al propietario
  (`download/costpro-prod-backup-20261216-pre-r17.zip`, sha256 `0c9bcdcf…`).
- **PRE productivo fail-closed: 17/17 PASS** (identidad del destino; SHA-256 idéntico en
  worktree == árbol de `origin/main`; ledger sin la versión; guard ausente; cuerpo productivo
  == base pre-R-17; dependencias 1|1|0|2|0; firma/proacl certificada; ledger 111/2/3/116;
  respaldo verificado; salud 200; 0 escrituras concurrentes; batería 27/27 sobre el MISMO
  archivo; DOWN drill; fidelidad ANTES documentada).
- **POST productivo (verificación independiente): 15/15 PASS** — fila 117 con SHA correcto ·
  cuerpo del guard y del reset == migración **byte-exacto** · 2 triggers canónicos
  (`prevent_hard_delete_customer@customers`, `prevent_hard_delete_supplier@suppliers`, BEFORE
  DELETE FOR EACH ROW) · reset SIN hard delete de terceros (0|0) CON baja lógica ×2 · guards
  fail-closed (ERR_UNAUTHORIZED/ERR_MANAGEMENT_ACCESS_REQUIRED/ERR_STORE_VALIDATION_UNAVAILABLE)
  y ACL certificada intactas · centinela ausente · **RECHAZO EN VIVO** (probes transaccionales
  con ROLLBACK: `ERR_PARTY_HARD_DELETE_BLOCKED` para DELETE de customers y suppliers) · cero
  residuos (3/3 clientes · 11/11 proveedores · ledger 112 · R-12 intacto con 10 triggers) ·
  salud 200.
- **Reconciliación post-aplicación:** **fidelidad FULL 7/7 RESTAURADA** (688 idénticas + 5
  declaradas `e2e_*`; las divergencias `reset_store_data` + `prevent_hard_delete_party`
  DESAPARECIERON — producción == stream en todo el catálogo; última divergencia viva del
  roadmap eliminada) · `ledger-sync-check` MATCH **96→97** (fila 117 hash correcto),
  SIN_APLICAR 55→54, 10 bloqueantes SIN CAMBIO (filas 73/100/104 + 7 FICHERO_DESCONOCIDO,
  deuda histórica preexistente) · `check-writers` OK (380) · `risk-scan --strict` sonda R-17
  VERDE (VERIFIED) con las mismas 6 señales preexistentes de main
  (R-23/R-30/R-32/R-34/R-35/R-36) · gate SQL estático + en vivo TODO PASS · **surface
  re-exportado desde LIVE** (238 funciones, sha256 `b848e52a…`; Capa C 238/238 representadas,
  0 divergencias) y **excepción `reset_store_data/3` BODY_DRIFT_FROM_MIGRATION RETIRADA** de
  `ci-gate-allowlist.json` (patrón cierre create_sale_v2/register_reception/void_transaction).
- **Estado del riesgo: R-17 → VERIFIED** (la sonda del escáner vigila la regresión del guard,
  los triggers y el reset). Mantener separado de: R-21 LOTE 2, incidencia hash fila 104
  (autorización RECTAUTH-20261215-104-1 sin usar), 7 FICHERO_DESCONOCIDO, decisiones HUMAN
  (R-33 opción A/B, R-13, R-28, R-35), F6/F7/F8.
- Evidencia completa: `audit-evidence/r17-rollout-20261216/` (preflight READ-ONLY, batería
  27/27, fidelidad antes/después, backup/restore + DOWN drill + probe, PRE/POST, aplicación
  §11g, ledger-sync antes/después, check-writers, risk-scan, gates SQL, drift report).
