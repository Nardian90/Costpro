# ADNEGOCIO-ARCH-INVENTORY-PILOT-009 — WORKLOG DEL EXPEDIENTE

Bitácora detallada de la ejecución. Estado, evidencia y decisiones por línea.

---

## Checkpoint 0 — 2026-12-08 (sesión 1)

- Base verificada: `main` = `2bfb3ad8f2cf…`; B-8 intacto (producción fila 94,
  Vercel READY `a72dcf757`, replay E2E pos. 249).
- Entorno: bun 1.3.14 exacto · `.env` restaurado · PM2 online (health 200).
- Métricas base certificadas: gate 310/109 · allowlist 400.
- Inventario de 13 escrituras re-auditado desde el árbol (§3 del DIAGNÓSTICO):
  - A: 3 en `transfer-service.ts` (rutas create/confirm ya existen — falta
    cancel y operation_date en create).
  - B: 9 (8 en `useClassifier.ts` + `create_supplier_local` en `useSuppliers.ts`);
    `delete_master_party` con ACL solo service_role → puerta con verificación
    server-side espejo + actor de sesión.
  - C: 1 (`update_transaction_taxes` en `TransactionDetailsModal.tsx`) → puerta
    con JWT de sesión (la RPC exige auth.uid() ≠ NULL).
- Hallazgo GRANT re-confirmado: `costpro_transaction_adjuster` depende de
  SELECT sobre `tax_configurations` no versionado (producción manual; E2E vía
  baseline). Migración correctiva `20261208000000` = GRANT SELECT mínimo.
- Push del checkpoint 0 (rama `feat/pilot009-transfers-master-party-pos-20261208`).

## Checkpoint A — Línea A: Transferencias (sesión 1)

- `POST /api/transfers` extendido: `operation_date` opcional con defensa
  `checkNotFutureOperationDate` (tope HOY) + propagación `p_operation_date` al
  gate BD `validate_operation_date` versionado; contrato `.strict()`; espejo
  de autorización EXACTO de la RPC (`canViewStore` ≡ `has_store_access_as`,
  habilita warehouse); 422 para fechas futuras/retroactivas.
- `POST /api/transfers/[transferId]/cancel` CREADO: withAuth + CSRF + rate
  limit + espejo canViewStore(ORIGEN) + pre-check PENDIENTE (409) + ejecución
  service_role con `p_user_id = session.user.id`.
- `transfer-service.ts` migrado a fetch de las 3 puertas; lecturas RLS y cola
  offline (`/api/sync/batch`) INTACTAS. `useTransfers` sin userId del navegador.
- Tests: transfers-gateway-routes **18/18**. tsc 0 · eslint 0.

## Checkpoint B — Línea B: Maestro de Partes (sesión 1)

- Módulo server-only `src/server/parties/` (contracts Zod `.strict()` con
  whitelist EXACTA de fn_party_apply_changes + service).
- 9 rutas `/api/parties/**` (8 operaciones useClassifier + create_supplier_local).
- **delete_master_party (seguridad A):** ACL sin EXECUTE para authenticated →
  service_role con verificación previa COMPLETA en servidor (recurso desde BD,
  tenant jamás del cliente → is_catalog_governor → tenant match →
  is_party_store_connected → canManageStore) + actor `session.user.id`
  exclusivo + `.strict()` (forja → 400). La RPC re-valida y audita. BOLA
  probado: parte de otra org → 403 ERR_TENANT_MISMATCH sin ejecutar.
- Resto de operaciones con JWT de sesión (patrón PILOT-008), errores con
  código estable preservando mensajes ERR_* y candidatos R-15.
- Hooks migrados sin cambios de API pública. Tests: **35/35 + 15/15 + 6** =
  56/56. tsc 0 · eslint 0.

## Checkpoint C — Línea C: POS post-venta (sesión 1)

- `PATCH /api/transactions/[id]/taxes`: JWT de sesión (RPC v_actor :=
  auth.uid() sin fallback); `.strict()` mínimo (appliedTaxIds + reason);
  espejo canManageStore sobre la tienda DE LA FILA (BOLA → 403 sin tocar RPC);
  voided → 422; traducción de códigos estables. Semántica contable INTACTA
  (recálculo desde tax_configurations, invariante de pagos, NO-OP auditado).
  **B-8 INTOCABLE.**
- `TransactionDetailsModal` migrado. Tests: **12/12 + regresión 27** = 39/39.

## Checkpoint D — Migración 20261208000000 + demostración E2E (sesión 1)

- GRANT SELECT versionado (el cambio mínimo). Demostración E2E completa en BD
  aislada: FASE 0 pre-verificación → FASE 1 REVOKE → FASE 2 **fallo
  reproducido** (42501 permission denied, evidencia JSON) → FASE 3 aplicación
  por apilador oficial (250/250) → FASE 4 corrección verificada. Evidencias en
  evidence/migracion-fase*.json.

## Checkpoint E — Hallazgo PTxxx + migración 20261208000100 + suites E2E (sesión 1)

- **Hallazgo crítico:** PostgREST colapsa (502) con `RAISE … ERRCODE 'PTxxx'`
  no registrado; sonda PT002 → 502 reproducible vs P0001 → 400 limpio. Afecta
  rutas de error de update_transaction_taxes (PT014/PT013/PT002) desde H0-R.
  Inventario: 147 ERRCODE PTxxx en otras funciones → deuda documentada para
  misión dedicada (FUERA de alcance).
- Migración `20261208000100`: redefinición con la definición VIGENTE retirando
  EXCLUSIVAMENTE las 3 cláusulas ERRCODE (mensajes/semántica intactos).
  Aplicada en E2E: 251/251, manifiesto MATCH.
- Suites E2E nuevas: transfers-flow **11/11**, parties-gateway **12/12**,
  transaction-taxes **7/7** — todas verde + net-zero. Filtro CI ampliado.
- Gates: prune UI Supabase **400→387 (−13 exacto)** · tsc 0 · eslint 0 ·
  TS-SEC · SEC-003 · BOLA 5/5 · CP-BRA-001 · SQL · writers.

## Checkpoint F — Sesión 2: integración main + PRODUCCIÓN + E2E completo

- Rama remota recuperada (sesión 1 interrumpida tras checkpoint E — regla de
  checkpoints remotos funcionó). Merge main `a1b0246` (PR #1806/1807 R-07
  recepciones, dominios disjuntos); manifiesto replay regenerado (252, sha
  `f74747863b…` MATCH); top-up E2E **252/252**.
- Gates post-merge locales: UI Supabase PASSED (297 = 310−13) · tsc 0 ·
  eslint 0 · SEC-TS · CP-INFRA-020 · CP-BRA-001 · BOLA 5/5 · SEC-003 · writers.
- **Aplicación productiva gobernada (CP-INFRA-019, §11g, autorización §4):**
  script `pilot009-apply-migration-prod.mjs` con pre-verificación (GRANT manual
  PRESENTE y coincidente; equivalencia base confirmada: cuerpo vivo ≡ nueva +
  3 ERRCODE exactos) → `20261208000000` y `20261208000100` aplicadas →
  **ledger filas 95/96** → post-verificación de privilegios EFECTIVOS (cuerpo
  sin PTxxx, mensajes intactos, actor, ACL espejo, SELECT adjuster) TODO PASS.
  Evidencia: prod-apply/estado-post-aplicacion.json + check-post-aplicacion.txt.
- contract-surface re-certificado (236 funciones, `0b8a1525…`);
  security-contract-static **OK 0 divergencias**.
- **E2E filtro CI completo (BD aislada, 4 lotes, servidor fresco por lote):**
  L1 20/20 · L2 78/78 (tras instalar Chromium del sandbox; 4 fallos previos
  eran browserType.launch, no funcionales) · L3 43/43 · L4 65/65 →
  **206/206 PASS** + data-hygiene-guard **PASS net delta = 0**.
- Build local no ejecutable en sandbox (OOM 4GB) → certificación en CI del PR.
- `.env` principal restaurado; PM2 health 200.

## Cierre — 2026-12-08 (sesión 2)

- **PR #1808** fusionado en `main` → merge SHA **`b905228177707ac8f949f464699ce642fb0688ba`**
  (head final `f28c514c9` con todos los checks SUCCESS contra el SHA exacto;
  2 correcciones intermedias: tipos NextRequest en tests, escritor declarado
  en writers.manifest, contrato R-15 actualizado a la puerta).
- **Post-merge:** 8/8 checks SUCCESS · **Vercel Production READY** para
  `b9052281` · health productivo 200 · **12 rutas nuevas 401 fail-closed**
  verificación sin mutación de datos.
- **Producción:** migraciones filas **95/96** aplicadas por canal gobernado
  CP-INFRA-019 (§11g) con pre/post-verificación; privilegios efectivos OK.
- **Métricas finales:** 310→297 puntos AST (−13 exacto) · allowlist 400→387 ·
  0/13 escrituras directas restantes en alcance · E2E 206/206 + net-zero.
- **Deuda que pasa a PILOT-010** (sin tocar en esta misión): Recepciones
  FIX-04 · Plantillas de Fichas de Costo · useUserPreferences · report-service
  · deuda menor + **147 ERRCODE PTxxx transversales** (misión dedicada).

**DICTAMEN: PILOT-009 COMPLETADO — fusionado, certificado y liberado en producción.**
