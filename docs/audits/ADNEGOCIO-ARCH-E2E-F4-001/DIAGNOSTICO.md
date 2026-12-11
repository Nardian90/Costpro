# ADNEGOCIO-ARCH-E2E-F4-001 — Diagnóstico (H-04: fidelidad E2E de las nueve funciones de payroll)

**Misión:** recuperar la correspondencia fiable entre producción, funciones PostgreSQL de payroll, entorno E2E, contratos y pruebas. **Prioridad:** P1. **Base:** `86f1d8b06a576211856ee482a7e4f09cb13d3680` (= `origin/main` al inicio; sin commits nuevos de otros agentes en `main`; agentes R-08/R-09 activos en ramas propias, sin colisión de alcance).

## 1. Resumen del hallazgo original (H-04)

La BD aislada CostproE2E evaluaba el guard laxo `has_store_access_as` (cualquier miembro activo de tienda) en las 9 funciones de autorización mientras producción exige `can_manage_payroll_as` (nivel administrativo) en las 7 de nómina — y equivalentes endurecimientos en `activate_master_product` e `is_party_store_connected`. El registro de replay (`e2e_infra.e2e_migrations_replay_state`) marcaba las migraciones como «aplicadas» con SHA idéntico al repo, **pero los cuerpos vivos no correspondían**. Consecuencia: la suite E2E validaba permisos de nómina contra un contrato MÁS PERMISIVO que el real (falso verde), y ningún gate comparaba cuerpos vivos producción↔E2E.

## 2. Verificación de inicio (2026-12-12, antes de corregir)

- **19 funciones con cuerpo distinto** producción↔E2E (9 H-04 + 10 §11g), 1 solo-producción (`create_sale_v2` /36), 9 solo-E2E (5 helpers por diseño + 3 stream-ahead §11g + `create_sale_v2` /37).
- **4 políticas laxas coexistiendo:** `payrolls_store_isolation`, `payroll_items_store_isolation`, `payroll_item_concepts_store_isolation`, `worker_salary_rates_store_isolation` (PERMISSIVE ALL, cualquier miembro) CONVIVÍAN con las restrictivas `*_admin_privacy` ⇒ OR permissive ⇒ **RLS de nómina efectivamente laxa en E2E**.
- **12 funciones SECURITY DEFINER con deriva de ACL** (8 con `EXECUTE` a anon, 4 con `EXECUTE` a authenticated donde producción deniega).
- **Control negativo:** `verify-payroll-privacy-pg.mjs` existente arrojó **16/36 PASS** — la regresión ES detectable por las herramientas existentes, pero el verificador no estaba cableado a CI y ningún spec de nómina corría en el filtro del workflow.
- **Evidencia de falso verde funcional:** con el guard laxo, los tests D5/D8 del battery devolvían errores de NEGOCIO (`ERR_INCONSISTENT_TOTALS`, `ERR_NOT_CONFIRMED`) en lugar de `ERR_UNAUTHORIZED` — el no-admin pasaba la autorización y moría después, en la lógica de negocio.

## 3. Causa raíz (en lo reconstruible)

1. **Aplicación inicial correcta:** el replay state registra `20261112180000` (14:15:04) y `20261114180000` (14:16:06) aplicadas el 2026-11-14; el bloque DO de verificación fail-closed de 1418 (exige 0 políticas viejas y 0 gates viejos) hace inviable una aplicación parcial silenciosa ⇒ los cuerpos quedaron correctos.
2. **Reversión out-of-band:** la coexistencia de políticas viejas+nuevas en las 4 tablas (imposible por aplicación parcial: cada DROP precede a su CREATE) solo puede producirse por la **re-aplicación completa de 20261112180000** sobre E2E con posterioridad — operación fuera de banda cuya autoría exacta ya no es trazable (logs inexistentes).
3. **Legitimación por registro por marcadores:** el 2026-11-30, R3 (`replay-r3-reconcile.mjs`) registró como «aplicadas» 65 migraciones verificando **presencia de objetos** (nombres), no cuerpos — el estado divergente quedó sellado como válido. f2/f5 quedaron registradas sin haberse aplicado a E2E (la misma clase de defecto).
4. **Ceguera estructural de los gates:** security-contract compara producción↔stream (patrones), nadie comparaba producción↔E2E por cuerpo; el battery de payroll existente no corría en CI; el filtro del workflow no incluía specs de nómina.

## 4. Correcciones aplicadas (FASE 5 — solo E2E; producción intacta)

| # | Corrección | Mecanismo |
|---|---|---|
| 1 | Re-aplicación de `20261105130000`, `20261114180000`, `20261116140000`, `20261128153100` (f2), `20261128153400` (f5) | reset de las filas de replay (estado `reaplicar-f4`) + **apilador canónico** `--apply-replay` (ordena por posición de manifiesto, SHA verificado, parada en primer error) |
| 2 | Pre-limpieza de 4 políticas `*_admin_privacy_write` huérfanas | DROP quirúrgico en E2E (la migración 1418 no las DROPea: no-idempotencia latente documentada; el archivo histórico NO se modifica) |
| 3 | Cierre transitivo: re-aplicación de 4 definidores posteriores de `register_reception` | detectada la regresión por re-escaneo de drift; el gate de fidelidad la previene a futuro |
| 4 | `is_party_store_connected`: E2E := definición viva de producción + `REVOKE EXECUTE FROM PUBLIC, anon` | alineación quirúrgica (el stream NO contiene el guard: producción está ADELANTE del stream) |
| 5 | ACL de las otras 11 funciones SD con deriva | REVOKE/GRANT replicando el ACL vivo de producción |
| 6 | Harness: limpieza de claves de idempotencia del fixture (`EE-MTX-*`) en `verify-payroll-privacy-pg.mjs` | corrige `ERR_IDEMPOTENCY_KEY_REUSED` entre corridas consecutivas |
| 7 | Comentarios de contrato obsoletos en 5 rutas `/api/payrolls*` | documentación alineada al contrato real (`can_manage_payroll_as`) |

## 5. Estado final verificado (cero drift no declarado)

- **Producción ↔ E2E (cuerpos, comparación exacta por md5 de `pg_get_functiondef`):** 674 idénticas + 12 divergencias DECLARADAS (2 cuerpos §11g stream-ahead: `fin_compute_metrics`, `update_payment_status`; firma `create_sale_v2` /36↔/37; 3 funciones solo-E2E §11g; 5 helpers `e2e_*`; 1 solo-prod `create_sale_v2` /36). **Cero divergencia no declarada.**
- **Verificador de nómina:** 36/36 PASS (antes 16/36) con cleanup net-zero.
- **Gate de fidelidad nuevo** (`scripts/e2e/verify-e2e-fidelity.mjs`): FULL 7/7 PASS (agente/propietario) y CI 3/3 PASS (cableado al workflow `e2e-isolated`).

## 6. Qué NO se hizo (límites respetados)

- Producción: **cero escrituras** (toda consulta envuelta en `BEGIN TRANSACTION READ ONLY … ROLLBACK`).
- Fila 85: intacta (no requiere corrección — ver MIGRATION-RECONCILIATION.md).
- Las 5 migraciones §11g: ninguna aplicada a producción.
- F2/F3/D1-D4 del ciclo de seguridad: no modificadas ni re-aplicadas.
- RISK-REGISTER, risk-register.json, docs de R-36: no tocados (agente responsable).
- Sin mocks, sin relajación de validaciones, sin `continue-on-error`, sin allowlists artificiales, RLS intacta.
