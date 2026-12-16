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
