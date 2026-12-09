# ADNEGOCIO-ARCH-INVENTORY-PILOT-010 — DIAGNÓSTICO

**Misión:** puertas de datos server-side para los cuatro dominios residuales del backlog
planificado (Recepciones FIX-04, Plantillas de Fichas de Costo, preferencias de usuario,
report-service) — eliminación de las últimas escrituras directas del navegador del alcance,
bajo el principio «cada dominio, una sola puerta de datos» (CP-ARCH-DATA-GATE). Último
incremento planificado del programa de arquitectura.

**Fecha de encargo:** 08/12/2026 · **Base:** `main` = `c9434905ba4c4adb9c0bb9cb5bf29aeec0c52c94`

---

## 1. Punto de partida verificado

| Verificación | Resultado |
|---|---|
| `main` GitHub API | `c9434905ba4c4…` (merge PR #1809, cierre PILOT-009) — 0 PRs abiertos |
| Vercel Production | READY para `c9434905b` (verificación de la sesión PILOT-009) |
| Producción CostproBD | Ledger termina en fila 96 (PILOT-009); sin `20261209*` |
| UI Supabase Gate | **297 puntos AST / 109 archivos** (re-certificado en este árbol) |
| Allowlist (`countPoints`) | **387** entradas (= cierre PILOT-009, sin deriva) |
| Escrituras en alcance | **23 llamadas** (A: 5 · B: 12 · C: 2 · D: 4) — inventario §3 |

## 2. Zonas congeladas (INTOCABLES)

- **B-8**: void_transaction, reverse_transaction_v2, /api/reverse, /api/pos/undo,
  src/server/pos-undo/, ventana 300 s, ACL, migraciones 20261207*.
- **PILOT-009**: /api/transfers**, /api/parties**, /api/transactions/[id]/taxes,
  migraciones 20261208000000/20261208000100.
- **PTxxx**: 147 ERRCODE custom transversales documentados en PILOT-009 — misión
  dedicada, NO se tocan.
- **Deuda preexistente fuera de las 4 líneas** (allowlist «línea base
  CP-ARCH-DATA-GATE-CI-001»): SalesCatalogView/StoreCatalogView (updates de
  products), SettingsView, rss-service, cash-service, user-service (useUsers),
  WhatsApp/Telegram, usage-service (telemetría, excepción legítima). Se
  documentan en §7 como deuda observada; no se modifican.

## 3. Inventario de las 23 escrituras (auditado contra el árbol)

### 3.1 Línea A — Recepciones FIX-04 (5)

| # | Sitio | Operación | Estado de la puerta |
|---|---|---|---|
| A1 | `useReceptionState.ts:1872` | `products.update({price})` tras registrar — efecto FIX-04 sin atomicidad | Falta: debe correr DENTRO de la transacción de `register_reception` |
| A2-A4 | `useReceptionState.ts` (752, 1397, 1731) | `resolve_reception_import_rows` (RPC VOLATILE que escribe altas/activaciones) | Falta: exponer por la puerta (createReceiptDraft ya la ejecuta server-side) |
| A5 | `ReceptionExpressMode.tsx` (171) | `resolve_reception_import_rows` (activación de maestro) | Ídem |
| — | `useInventory.ts` useRegisterReception (vía online) | `register_reception` RPC directa (allowlist `rpc:<dinámico>`) | `POST /api/inventory/receptions` YA EXISTE con el mismo contrato (usado por la cola offline) — la vía online pasa por ella |
| — | `classify_reception_import_rows` (1225) | **STABLE, solo lectura** | NO se migra (regla de la misión; queda como lectura legítima) |

RPC auditada: `register_reception` (definición vigente = `20261128120000`; R-07
`20261208120000` no la modifica) — SECURITY DEFINER, `v_caller_uid = CASE service_role
→ COALESCE(p_user_id, auth.uid()) ELSE auth.uid()`, gate `can_create_reception`
(encargado activo o superadmin), `validate_operation_date`, dedup de factura
(ERR_INVOICE_DUPLICATE), alta transaccional de nuevos, WAC + movimientos +
auditoría REGISTER_RECEPTION. **No actualiza `products.price` de existentes.**

### 3.2 Línea B — Plantillas FC (12)

| # | Sitio | Operación |
|---|---|---|
| B1 | cost-sheet-template-service.ts (createPrivateTemplate) | INSERT private |
| B2 | updatePrivateTemplate | UPDATE (owner) |
| B3 | deletePrivateTemplate | DELETE (owner) |
| B4 | publishTemplate | UPDATE type→public + store (admin) |
| B5 | unpublishTemplate | UPDATE type→private, store null (admin) |
| B6 | createPublicTemplate | INSERT public (admin) |
| B7 | updatePublicTemplate | UPDATE (admin) |
| B8 | changePublicTemplateStore | UPDATE store_id (admin) |
| B9 | deletePublicTemplate | DELETE (admin) |
| B10 | duplicateTemplate | INSERT copia (RLS decide visibilidad) |
| B11 | CostAnalyticsView.tsx (handleSaveView) | INSERT saved_analytics_views |
| B12 | CostAnalyticsView.tsx (handleDeleteView) | DELETE saved_analytics_views |

RLS `20261110120000_cp_plantillas_privadas_propietario.sql` (autoridad, intacta):
INSERT no-admin solo `type='private' AND created_by=auth.uid() AND store_id IS
NULL`; UPDATE/DELETE: admin global (`is_admin()`) o propietario de privadas.
Lecturas del servicio (listPrivate/listPublic/get) quedan.

### 3.3 Línea C — Preferencias (2)

`useUserPreferences.ts` — upsert de migración transparente (l.98) y upsert de
`update()` (l.205) sobre `user_preferences` (RLS `20260703000005`: solo filas
propias; PK user_id+preference_key). `user_id` SIEMPRE del auth store. La
lectura y el canal Realtime quedan (legítimos). API pública del hook intacta
(8 consumidores sin cambios).

### 3.4 Línea D — report-service (4)

| # | Operación | RLS `20260220` |
|---|---|---|
| D1 | saveDefinition — upsert report_definitions (created_by del navegador) | INSERT exige created_by=auth.uid(); UPDATE owner |
| D2 | deleteDefinition — DELETE | **SIN política FOR DELETE → deny por defecto → falla 42501 siempre (defecto real)** |
| D3 | logRun — INSERT report_runs (executed_by del navegador) | INSERT exige executed_by=auth.uid() |
| D4 | saveScheduleConfig — UPDATE layout | UPDATE owner |

`/api/reports/generate` ya corre server-side (inserta su propio run con
`executed_by = session.user.id`, store_id NULL); el `logRun` del navegador
inserta la segunda fila (con store_id — la visible en el historial). Comportamiento
vigente preservado (la duplicación observada se documenta; NO se cambia la UX
de historial). Lecturas del servicio quedan.

## 4. Diseño de las puertas (resumen)

- **A — Recepciones** (extensión de la puerta existente):
  1. Migración `20261209000000_pilot010_register_reception_fix04_price.sql`:
     `register_reception` redefinida = definición vigente + flag `update_price`
     por item; dentro de la MISMA transacción, para items con product_id +
     update_price + sale_price > 0: `UPDATE products SET price … WHERE id AND
     store_id` (guard de tienda; sin tocar price_currency — espejo EXACTO del
     write del navegador), auditoría por producto (action
     `RECEPTION_FIX04_PRICE_UPDATED`, old/new price, receipt_id) + metadata
     `price_updated_products` en REGISTER_RECEPTION (recupera lo documentado
     por PILOT-008). Idempotente (CREATE OR REPLACE); ACL intacta.
  2. `registerReceptionParamsSchema`: item += `update_price` (boolean opcional).
     La puerta `POST /api/inventory/receptions` pasa `p_items` verbatim (sin
     cambios); `/api/sync/batch` igual (cola offline fluye sola).
  3. `useRegisterReception` online → fetch a la puerta (actor = sesión;
     respuesta `{id}` 201; errores estables preservados).
  4. Puerta nueva `POST /api/inventory/receptions/import-resolve` →
     `resolveImportRows` en el servicio (canViewStore espejo de
     has_store_access_as; ejecución con JWT de la sesión; la RPC re-valida).
     Migran A2-A5. Eliminación del write FIX-04 del navegador (A1) y del
     bucle de precios; el mensaje «N precio(s) actualizado(s)» se computa de
     los flags (atomicidad: si la RPC retorna, TODO se aplicó).
- **B — Plantillas FC**: puerta nueva `/api/cost-sheet-templates` (POST create
  private/pública-admin) + `/[id]` (PATCH/DELETE) + `/[id]/publish`,
  `/[id]/unpublish`, `/[id]/store`, `/[id]/duplicate` (acciones explícitas
  espejo del servicio). Contratos Zod `.strict()`; autorización espejo de la
  RLS (isAdminLevel para públicas/publish; owner para privadas vía lectura
  previa con JWT de la sesión + RLS como segunda barrera). El servicio
  mantiene su API pública (mismas firmas) con fetch + authHeaders.
  CostAnalyticsView → `/api/analytics-views` existente (POST store check
  canManageStore→canViewStore para preservar el contrato; RLS intacta).
- **C — Preferencias**: `PUT /api/user/preferences` (withAuth + CSRF + rate
  limit + `.strict({key, value})`; upsert con JWT de la sesión y
  user_id = session.user.id — identidad NUNCA del body). Hook migrado; API
  pública intacta; fallback localStorage intacto.
- **D — Reportes**: puerta del dominio `/api/reports/**` ampliada:
  `PUT /api/reports/definitions` (upsert; created_by = session server-side),
  `DELETE /api/reports/definitions/[id]`, `PATCH
  /api/reports/definitions/[id]/schedule`, `POST /api/reports/runs` (logRun;
  executed_by = session server-side). Migración
  `20261209000100_pilot010_report_definitions_delete_policy.sql`: política
  DELETE propietario (espejo del UPDATE) — corrige el defecto D2. Lecturas
  quedan. El servicio mantiene su API pública con fetch.

## 5. Métricas y objetivo

| Métrica | Antes (main `c9434905b`) | Objetivo |
|---|---|---|
| Puntos AST (gate) | 297 | −(puntos write migrados) |
| Allowlist countPoints | 387 | prune oficial de las huellas migradas |
| Escrituras directas navegador — alcance | 23 | **0** (A: 5→0 · B: 12→0 · C: 2→0 · D: 4→0) |
| Lecturas legítimas preservadas | classify_reception_import_rows, lecturas de productos/plantillas/preferencias/reportes, Realtime | intactas y documentadas |

## 6. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Pérdida de atomicidad FIX-04 (recepción sin precios) | El UPDATE de precio corre DENTRO de la transacción de la RPC: o todo, o nada |
| Regresión en la RPC canónica | Redefinición = definición vigente byte a byte + el bloque FIX-04; tests de contrato de migración; demostración E2E |
| Ruptura de la cola offline | `p_items` verbatim en `/api/sync/batch` y en la puerta; la cola no cambia |
| Divergencia de autorización en plantillas | Espejo EXACTO de las políticas RLS (is_admin/adminLevel, owner) + ejecución con JWT de la sesión (RLS = segunda barrera) |
| Contrato roto de hooks/servicios | APIs públicas intactas (mismas firmas); consumidores sin cambios; tests de paridad |
| DELETE de reportes sin política | Migración espejo del UPDATE (propietario); validada en E2E antes de producción |
| Toque de zonas congeladas | Diff-review por línea; lista §2 |

## 7. Dictamen (se completará al cierre)

Pendiente de ejecución.

---

## 10. Resultado final (se completará al cierre)

Pendiente de ejecución.

---

## §7 — RESULTADO FINAL (sesión de cierre, 2026-12-09)

- **Las 23 escrituras del alcance quedaron retiradas** (A: 5 · B: 12 · C: 2 · D: 4 — inventario §3 verificado contra el árbol, cada entrada allowlist podada corresponde a una escritura realmente migrada).
- Métricas finales: AST **293/108** (base 297/109) · allowlist **362** (base 387).
- **Hallazgo D2 (corrige §5)**: `report_definitions` tiene la política FOR ALL «Reports unified» (owner OR miembro de tienda) que CUBRE DELETE — probe empírica E2E (INSERT 201 → DELETE 204). La migración de política DELETE `20261209000100` fue INNECESARIA y NO se creó (cero DDL especulativo). El defecto «42501 siempre» del diagnóstico original no se sostiene contra la BD viva.
- Migración `20261209000000` (FIX-04 transaccional) aplicada y verificada en CostproE2E (38/38) y en **producción** (ledger fila 97 §11g, CP-INFRA-019).
- Pruebas ejecutadas: baterías E2E 38/38 + 22/22 + 11/11 + 16/16 (net-zero) · tests de ruta 12+20+13+20 · vitest completo 7870+ pass (2+1 fallos preexistentes confirmados A/B contra main con el mismo entorno; CP-SEC-019 corregido).
- Producción: contract-surface re-certificado (`5cfbbe7c…`) — BODY_DRIFT resuelto en la rama del PR (patrón PILOT-009).

## §10 — Dictamen técnico final

**PILOT-010 CERRADO Y CERTIFICADO (2026-12-09).** Las 23 escrituras del alcance quedan retiradas y desplegadas en producción: PR #1810 fusionado (merge SHA `ef7a689ee53ed02ce6f304bff6fc130fc773fede`, head certificado `7b19e1c0` con el gate CP-BRA-001 corregido — declaración con 7 IDs válidos — y **Build + Bundle gate W2/W3 ejecutados** en CI), checks post-merge de `main` **8/8 SUCCESS**, **Vercel Production READY** para el SHA de merge (deployment 8407852957, dominio costpro4.vercel.app), humo productivo no mutante conforme (`/api/health` 200 + 7 rutas nuevas 401 fail-closed + control negativo 404, cero escrituras de datos comerciales) y migración FIX-04 verificada en CostproBD por re-verificación read-only **7/7 PASS** (ledger §11g fila 97: auditoría RECEPTION_FIX04_PRICE_UPDATED + metadata price_updated_products + flag update_price + guard de tienda + ACL intacta). Deuda fuera de alcance intacta y documentada (SalesCatalog/StoreCatalog, SettingsView, rss/cash/user-service, WhatsApp/Telegram, usage-service, PTxxx). Recomendación no bloqueante: endurecer el `waitFor` de `vales-salida-crear-flujo.test.tsx` en el job de cobertura (flake recurrente: PILOT-008 y este PR).
