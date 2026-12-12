# ADNEGOCIO-ARCH-E2E-F4-001 — Diseño de pruebas (matriz de regresión de las nueve funciones)

**Principio rector del encargo:** «No se trata de conseguir que las pruebas pasen modificando arbitrariamente los resultados esperados» — cada prueba afirma el comportamiento de NEGOCIO real de producción. Las pruebas se ejecutan contra CostproE2E (`lguovmvrozxgssupkwpf`) con identidades y permisos reales del entorno aislado. Incluyen **pruebas negativas** que vuelven a detectar la regresión H-04 (un guard laxo las rompe).

## 1. Capas de la batería

| Capa | Herramienta | Dónde corre | Qué cubre |
|---|---|---|---|
| L1 · Contrato DB en vivo | `scripts/e2e/verify-e2e-fidelity.mjs` (nuevo) | CI (`--mode=ci`, 4 secrets) + agente/propietario (`--mode=full`, Management API) | F1 cuerpos producción↔E2E exactos (excepciones declaradas); F2 ACL (SD sin anon/PUBLIC + service-role-only); F3 políticas de nómina (solo `admin_privacy`, RLS FORCED); F4 guards de las 9; C1 centinela; C2 anon sin EXECUTE en las 9; C3 service_role ejecuta contrato |
| L2 · Matriz RLS/RPC de nómina | `scripts/e2e/verify-payroll-privacy-pg.mjs` (existente, con fix de harness) | agente/propietario (Management API) | 36 checks: políticas instaladas (A1/A2), 7 RPC con gate administrativo (A3), matriz de lectura por perfil (C1-C22: superadmin/admin plataforma/admin tienda/encargado/clerk/usuario/anon, propia tienda vs ajena), matriz RPC (D1-D11: no-admins denegados, admins legítimos permitidos) |
| L3 · Contrato de aplicación | `e2e/payroll-fidelity.spec.ts` (nuevo, en el filtro del workflow) | CI (workflow `e2e-isolated`, suite core) | Las 7 funciones de nómina vía las rutas REALES de la app (`/api/payrolls*`, `/api/workers/[id]/salary-rate`) con identidades del run aislado: 401 sin sesión; clerk (miembro NO admin de SU tienda) → 403 `ERR_UNAUTHORIZED` en crear/confirmar/contabilizar/pagar/anular/tarifa; admin → operaciones legítimas 200; cross-store → 403; RLS de lectura: clerk ve 0 nóminas, admin ≥1; net-zero |
| L4 · Cobertura preexistente re-validada | `e2e/reception-master-catalog-integrity.spec.ts` (20 escenarios, ejecución manual/completa) | agente (no está en el smoke set) | `activate_master_product` + `register_reception` + triggers del catálogo maestro, con `rpcAsUser` por identidad real |

## 2. Matriz de 12 dimensiones por función (mapeo)

| Dimensión (encargo §9) | create | update | confirm | account | mark_paid | void | set_rate | activate_master | is_party_connected |
|---|---|---|---|---|---|---|---|---|---|
| 1. Firma y contrato | L1-F1/L4 | L1-F1 | L1-F1 | L1-F1 | L1-F1 | L1-F1 | L1-F1 | L1-F1/L4 | L1-F1 |
| 2. Parámetros válidos | L2-D9/D10, L3-P2 | L2 (vía update en fixtures) | L2-D5(¬), L3 | L2-D8(¬) | L2-D7(¬) | L3 | L2-D11, L3-P9 | L4 | L1-C3, L4 |
| 3. Parámetros inválidos | L2 (ERR_NEGATIVE_NET, ERR_INVALID_TIME, ERR_DUPLICATE_WORKER, ERR_CURRENCY_MISMATCH en el cuerpo del fixture) | L2 | L2 (ERR_NOT_CONFIRMED, ERR_INCONSISTENT_TOTALS) | L2 | L2 | L2 (ERR_REASON_REQUIRED) | L2 (ERR_RATE_OVERLAP) | L2/L4 (ERR_MASTER_NOT_FOUND, ERR_STORE_NOT_FOUND, ERR_MASTER_INVALID_STATUS) | L1-C3 (UUID cero) |
| 4. Permisos | L2-D1-D3, L3-P1 | L2 | L2-D5, L3-P4 | L2-D8, L3-P5 | L2-D7, L3-P6 | L2-D6, L3-P7 | L2-D4, L3-P8 | L4 (gobernador-only en reactivación global) | L1-C2/C3, L2 (anon) |
| 5. Contexto de tienda | L3-P3 (cross-store) | L2 | L2 (store ajena) | L2 | L2 | L2 | L2 | L4 (multi-tienda) | L4 (tenant ajeno) |
| 6. Datos completos | L2-D9/D10, L3-P2 | L2 | L2 | L2 | L2 | L2 | L2-D11 | L4 | L4 |
| 7. Datos ausentes | L2 (ERR_PAYROLL_NOT_FOUND, ERR_WORKER_NOT_FOUND) | L2 | L2 | L2 | L2 | L2 | L2 | L2/L4 | L1-C3 |
| 8. Límites relevantes | L2 (período, neto negativo, longitud motivo) | L2 | L2 | L2 | L2 | L2 (motivo ≤500) | L2 (solapes) | L4 | — |
| 9. Resultado funcional | L3-P2 (draft creado) | L2 | L2/L3 | L2 | L2 | L2 | L3-P9 | L4 | L1-C3 (booleano) |
| 10. Comportamiento de errores | L3 (rpc_error ERR_*) | L2 | L2 | L2 | L2 | L2 | L2 | L2/L4 | L1-C3 |
| 11. Integridad de datos | L2 (totales server-side), net-zero tras corrida | L2 | L2 (lock FOR UPDATE) | L2 | L2 | L2 | L2 | L4 | — |
| 12. Operaciones legítimas | L3-P2/P9, L2-D9/D10/D11 | L2 | L2 | L2 | L2 | L2 | L3-P9 | L4 | L4 |

## 3. Pruebas negativas — demostración de que la regresión vuelve a ser detectada

1. **L3-P1/P4-P8:** con el guard laxo (`has_store_access_as`) el clerk obtendría 200/201 (falso verde) ⇒ el test falla. **Ejecutado como control negativo pre-fix:** el battery L2 arrojó 16/36 (A1, A3, C9-C20, D1-D8 en rojo) contra el estado drift — la regresión ES detectable.
2. **L1-F1:** cualquier divergencia de cuerpo producción↔E2E fuera de las 12 excepciones declaradas rompe el gate (detectó la regresión de `register_reception` durante la propia misión).
3. **L1-F3.a:** la reaparición de una política `*_store_isolation` laxa (el mecanismo exacto del falso verde de H-04) rompe el gate.
4. **L1-C2:** un grant `EXECUTE` a anon en cualquiera de las 9 (la deriva de `is_party_store_connected`) rompe el gate en CI.
5. **L2-A3:** cualquier RPC de nómina sin `can_manage_payroll_as` rompe el battery.

## 4. Higiene

- Todos los fixtures usan prefijos exclusivos (`ee…` en L2, `E2e Fid Nom…` en L3) y limpieza por id (cascade por FK), con verificación net-zero (`e2e/scripts/data-hygiene-guard.cjs` → net delta 0) al final de la corrida E2E.
- El fix de harness de L2 (limpieza de `idempotency_registry` para claves `EE-MTX-*`) garantiza corridas consecutivas reproducibles.

## 5. Cobertura de las 2 funciones no-payroll (8 y 9)

- `activate_master_product`: contrato y firma en L1-F1/F4; comportamiento completo (activación legítima, conflicto SKU huérfano `ERR_LOCAL_CONFLICT` — el marcador distintivo de la versión 16140000 —, gobernador-only, multi-tienda, integridad) en L4 (20 escenarios del spec de integridad del catálogo maestro).
- `is_party_store_connected`: firma/cuerpo/ACL en L1-F1/F4/C2/C3; guard de identidad fail-closed verificado en L1-F4 (marcado `auth.uid() IS NOT NULL OR auth.role() = 'service_role'`) y sondeado en L1-C3 (service_role ejecuta); comportamiento de negocio (tenant ajeno, tienda conectada/no) en L4.
