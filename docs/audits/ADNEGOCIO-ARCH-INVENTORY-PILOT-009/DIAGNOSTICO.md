# ADNEGOCIO-ARCH-INVENTORY-PILOT-009 — DIAGNÓSTICO

**Misión:** puertas de datos server-side para tres dominios (Transferencias, Maestro de
Partes, POS post-venta residual) — eliminación de las 13 escrituras directas del
navegador restantes del alcance, bajo el principio «cada dominio, una sola puerta de
datos» (CP-ARCH-DATA-GATE).

**Fecha:** 08/12/2026 · **Base:** `main` = `2bfb3ad8f2cfc22df9d4320e6429cba6b2591986`

> Nota de ejecución: este es el segundo intento de la misión. El primero se perdió
> íntegro por reciclado del sandbox sin push remoto (evidencia:
> `download/p009-perdida/`). Este diagnóstico se reconstruyó DESDE CERO contra el
> árbol real de `main`; ningún dato del intento perdido se asumió.

---

## 1. Punto de partida verificado

| Verificación | Resultado |
|---|---|
| `main` GitHub API | `2bfb3ad8f2cf…` (merge PR #1805, docs B-8) — 0 PRs abiertos |
| Vercel Production | READY para `a72dcf757` (código B-8, PR #1804) |
| Producción CostproBD | Sin cambios PILOT-009; ledger termina en fila 94 (B-8) |
| Replay E2E | Posición 249 (`20261207120100`); sin `20261208*` |
| UI Supabase Gate | **310 puntos AST / 109 archivos** |
| Allowlist (`countPoints`) | **400** entradas |
| Escrituras en alcance | **13** (3+9+1) — inventario §3 |

## 2. B-8 (zona congelada — INTOCABLE)

`void_transaction`, `reverse_transaction_v2`, `/api/reverse`, `POST /api/pos/undo`,
`src/server/pos-undo/`, ventana 300 s, ACL B-8, migraciones
`20261207120000`/`20261207120100`. Verificado que `useDocumentActions` quedó
solo-lectura tras B-8 y `useDuplicateDocumentV2` ya opera por API: **la única
escritura POS post-venta residual es `update_transaction_taxes`**.

## 3. Inventario de las 13 escrituras (auditado contra el árbol)

### 3.1 Línea A — Transferencias (3): `src/services/transfer-service.ts`

| RPC | Estado de la puerta hoy | Brecha |
|---|---|---|
| `create_transfer` | `POST /api/transfers` EXISTE (withAuth, CSRF, rate limit, canManageStore en AMBAS tiendas, Zod, service_role + p_user_id = session) | **No pasa `p_operation_date`** (la UI sí lo envía → validación temporal perdida en la vía API) |
| `confirm_transfer` | `POST /api/transfers/[transferId]/confirm` EXISTE (checkNotFutureOperationDate + canManageStore destino + status PENDIENTE) | Ninguna estructural; el navegador la esquiva (llama RPC directo) |
| `cancel_transfer` | **RUTA INEXISTENTE** | Crear `POST /api/transfers/[transferId]/cancel` |

RPCs auditadas: SECURITY DEFINER, `v_caller_uid = CASE service_role → COALESCE(p_user_id, auth.uid()) ELSE auth.uid()`, autorización `has_store_access_as` (origen+destino en create; destino en confirm; origen en cancel), gates `validate_operation_date` (create con `p_operation_date`/confirm con `p_operation_date`) — **autoridad temporal versionada que la puerta debe respetar, no redefinir**. Cola offline: ya server-side vía `/api/sync/batch` (se preserva).

### 3.2 Línea B — Maestro de Partes (9): `useClassifier.ts` (8) + `useSuppliers.ts` (1)

| RPC | Autorización interna (auditada) | Vía de la puerta |
|---|---|---|
| `create_master_party` | has_store_access_as + (is_admin_check O has_store_role_as[admin,manager,encargado]) | JWT sesión |
| `update_master_party` | governor O (tienda origen misma tenant + conectada + rol) | JWT sesión |
| `activate_master_party` | has_store_access_as + rol canManage | JWT sesión |
| `consolidate_local_party` | auditada en `20261124120400` (actor sesión) | JWT sesión |
| `connect_party_catalog` | is_catalog_governor | JWT sesión |
| `disconnect_party_catalog` | is_catalog_governor (auditada) | JWT sesión |
| `incorporate_store_parties_to_master` | is_catalog_governor | JWT sesión |
| `delete_master_party` | governor O (tenant match + conectada + rol) + guard ERR_PARTY_HAS_HISTORY | **service_role** (ACL sin EXECUTE authenticated desde `20261124120400`) + verificación server-side espejo + p_user_id = session.user.id |
| `create_supplier_local` (useSuppliers) | is_admin_check O has_store_access_as + guard duplicados R-15 | JWT sesión |

Lecturas (`search_master_parties`, `party_store_links`, `party_change_log`) fuera de alcance (RLS, no escrituras).

### 3.3 Línea C — POS post-venta (1): `TransactionDetailsModal.tsx`

`update_transaction_taxes` (H0-R §9.4): firma `(uuid, jsonb ids, text motivo)`;
`v_actor := auth.uid()` **sin fallback service_role**; autorización is_admin O
has_store_role_as[admin,manager,encargado] EN LA TIENDA de la transacción (leída
de la fila bajo FOR UPDATE); estados pending/completed; recálculo server-side
desde `tax_configurations`; invariante PT002; auditoría completa
(UPDATE_TRANSACTION_TAXES + NO_OP auditado). **Puerta: JWT de la sesión** (patrón
PILOT-008). Ruta nueva: `PATCH /api/transactions/[id]/taxes`.

## 4. Hallazgo — GRANT no versionado (migración correctiva `20261208000000`)

Re-investigado desde cero:

1. `update_transaction_taxes` es SECURITY DEFINER **owner
   `costpro_transaction_adjuster`** y su cuerpo hace `SELECT … FROM
   public.tax_configurations`.
2. `20261004130003` concede `has_store_role_as` EXECUTE al rol y le transfiere el
   OWNERSHIP de la función; `20261004130001` define RLS de la tabla. **Ninguna
   migración concede `SELECT ON tax_configurations` al rol**.
3. Sonda read-only de producción (08/12): el rol **tiene SELECT** → GRANT manual
   vivo no versionado (deriva de gobernanza; §11g exige estado versionado).
4. BD E2E: también presente (heredado del baseline snapshot 20260828, que capturó
   el estado manual de producción).
5. Riesgo: una reconstrucción desde migraciones puras rompe la función
   (permission denied for table tax_configurations) — el privilegio del que
   depende la corrección tributaria auditada NO es reproducible.

**Corrección mínima versionada (`20261208000000`):**
`GRANT SELECT ON public.tax_configurations TO costpro_transaction_adjuster;`
(idempotente; normaliza el estado; sin otros cambios «por comodidad»).

**Demostración E2E exigida antes de corregir:** en la BD aislada, revocar el
GRANT → invocar `update_transaction_taxes` con sesión de prueba → observar el
fallo (permission denied) → aplicar `20261208000000` → repetir la invocación →
éxito. Queda documentado con evidencia en el expediente.

## 5. Métricas y alcance residual

| Métrica | Antes (main `2bfb3ad8`) | Objetivo |
|---|---|---|
| Puntos AST (gate) | 310 | −13 escrituras (prune de las huellas migradas) |
| Archivos | 109 | ≤ 109 (allowlist solo puede encoger) |
| Allowlist countPoints | 400 | prune oficial de las 13 entradas migradas |
| Escrituras directas UI en alcance | 13 → **0** | Transferencias 3→0 · Partes 9→0 · POS 1→0 |

Fuera de alcance (→ PILOT-010): recepciones FIX-04
(`resolve/classify_reception_import_rows`), plantillas FC (~5), useUserPreferences,
report-service. Excepciones legítimas intactas (supabase.auth, offlineStorage,
storefront CP-SEC-027, telemetría usage-service).

## 6. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| delete_master_party con service_role | Verificación server-side PREVIA espejo de la RPC (usuario, membresía, tienda, pertenencia), actor exclusivamente `session.user.id`, contrato `.strict()` sin identidad del body; E2E BOLA cross-store |
| Pérdida de semántica temporal en transferencias | `operation_date` fluye a la RPC (que ejecuta `validate_operation_date` versionado) + `checkNotFutureOperationDate` en la ruta (igual que confirm existente) — SIN regla nueva |
| Ruptura de la cola offline | `addToQueue('transfer', …)` se preserva byte-idéntico; solo cambia la vía online |
| Regresión contable en impuestos | La RPC no se toca; la ruta es delgada (contrato + sesión + traducción de errores); E2E de autorización/impuestos/integridad |
| Toque accidental de B-8 | Diff-review por línea; lista de archivos congelados del encargo |

## 7. Dictamen (se completará al cierre)

Pendiente de ejecución.

---

## 10. Resultado final (sesión 2 — cierre de ejecución)

| Métrica | Antes | Después |
|---|---|---|
| Puntos AST UI Supabase (árbol) | 310 en 109 archivos | **297 en 109 archivos** (−13 exacto) |
| Allowlist countPoints | 400 | **387** (prune certificado) |
| Escrituras directas navegador — Transferencias | 3 | **0** (puertas /api/transfers*) |
| Escrituras directas navegador — Maestro de Partes | 9 | **0** (puertas /api/parties**) |
| Escrituras directas navegador — POS post-venta | 1 | **0** (puerta /api/transactions/[id]/taxes) |
| Producción (ledger) | fila 94 | **filas 95/96** (GRANT + errcodes, §11g) |
| Replay E2E | posición 249 | **252/252** |
| contract-surface | (con PTxxx en prod) | re-certificado: 236 funciones, 0 divergencias |

- **E2E total: 206/206** (4 lotes, servidor fresco, net-zero PASS por lote +
  guard final PASS). Suites de misión: parties-gateway 12/12 ·
  transaction-taxes 7/7 · transfers-flow 11/11; regresión POS/inventario/
  checkout/catálogo/materiales/roles/B-8 sin fallos.
- **B-8 verificado intacto** (b8-void-policy en Lote 4: PASS; zona congelada
  no tocada — diff sin cambios en void_transaction, reverse_transaction_v2,
  /api/reverse, /api/pos/undo, src/server/pos-undo/, 300 s, ACL B-8).
- **Deuda residual que pasa a PILOT-010** (excluida por encargo): Recepciones
  FIX-04 · Plantillas de Fichas de Costo · useUserPreferences · report-service
  · deuda menor. **Nueva deuda documentada:** 147 ERRCODE PTxxx transversales
  (familia create_sale_v2/adjust_*/CTA) — saneamiento para misión dedicada
  (el defecto solo se manifiesta en rutas de error de esas funciones; el
  camino feliz responde limpio).
- Build local no ejecutable en sandbox (OOM 4 GB, dos intentos SIGKILL) —
  certificación delegada al CI del PR (tsc 0 y eslint 0 ya certificados
  localmente con el árbol final).
