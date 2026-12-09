# WORKLOG 08122026 — Arquitectura · Inventario Incremento 10 (ADNEGOCIO-ARCH-INVENTORY-PILOT-010)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-010/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (noveno de la serie arquitectura —
> sufijo `-009`, continuación de `08122026-arquitectura-008.md` de PILOT-009;
> fecha de encargo: 08/12/2026; último incremento planificado del programa).

## Estado de la misión: EN CURSO

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-010 — Puertas de datos server-side para Recepciones FIX-04 + Plantillas de Fichas de Costo + Preferencias de usuario + report-service («cada dominio, una sola puerta de datos» — cierre del backlog planificado) |
| SHA inicial de `main` | `c9434905ba4c4adb9c0bb9cb5bf29aeec0c52c94` (merge PR #1809, cierre PILOT-009; verificado contra GitHub API; 0 PRs abiertos) |
| Rama | `feat/pilot010-receptions-fc-templates-preferences-20261208` |
| Regla de checkpoints | **REMOTOS OBLIGATORIOS POR LÍNEA** (heredada de PILOT-009): push tras cada línea verificada; nunca acumular las cuatro líneas sin respaldo; sin force-push |
| Autorización de producción | **EXPRESA (encargo PILOT-010 §producción)**: migraciones estrictamente necesarias del alcance en CostproE2E y CostproBD, registro §11g, sin confirmaciones adicionales |
| Métricas base (re-certificadas) | UI Supabase Gate **297 puntos / 109 archivos**; allowlist `countPoints` = **387** (= cierre PILOT-009, sin deriva) |
| Escrituras en alcance | **23 llamadas de escritura** del navegador (A: 5 · B: 12 · C: 2 · D: 4) — inventario abajo |

## Contexto de partida (verificado en esta sesión)

1. **main = `c9434905b`** confirmado. PILOT-009 cerrado y certificado (PR #1808
   `b9052281`, migraciones `20261208000000`/`20261208000100` ledger filas 95/96,
   E2E 206/206, Vercel READY). B-8 cerrado. 0 PRs abiertos.
2. **Deuda que pasa a esta misión** (PILOT-008 §7.1 + PILOT-009 dictamen):
   Recepciones FIX-04 · Plantillas FC · useUserPreferences · report-service ·
   deuda menor. La cifra «~5 plantillas FC» era aproximada — auditoría real abajo.
3. Worklogs raíz 006/007/b8/008 leídos íntegros; expedientes PILOT-007 §6
   (matriz 39), PILOT-008 §7.1 (19), PILOT-009 (13 retiradas) consultados.

## Inventario real de las escrituras (auditado contra el árbol, no asumido)

**LÍNEA A — Recepciones FIX-04 (5):**
- `useReceptionState.ts:1872` — `products.update({price})` posterior al registro
  (el efecto FIX-04 propiamente dicho; SIN atomicidad con la recepción).
- `useReceptionState.ts` ×3 + `ReceptionExpressMode.tsx` ×1 —
  `resolve_reception_import_rows` (RPC VOLATILE que ESCRIBE: alta/activación de
  filas locales + maestros). `classify_reception_import_rows` es STABLE de solo
  lectura → NO se migra (regla de la misión).
- `useInventory.ts` (useRegisterReception, vía online) — `register_reception`
  RPC directa del navegador (allowlist `rpc:<dinámico>`). La puerta
  `POST /api/inventory/receptions` YA EXISTE con el mismo contrato (la usa el
  SyncEngine offline); la vía online debe pasar por ella para que el FIX-04
  corra transaccional server-side.

**LÍNEA B — Plantillas FC (12):**
- `cost-sheet-template-service.ts` ×10 — CRUD completo de
  `cost_sheet_templates` (create/update/delete privadas; publish/unpublish/
  create/update/changeStore/delete públicas; duplicate). RLS
  `20261110120000` = autoridad (INSERT no-admin solo privada propia; UPDATE/
  DELETE admin o propietario). Sin ruta existente para esta tabla.
- `CostAnalyticsView.tsx` ×2 — insert + delete de `saved_analytics_views`.
  La ruta `/api/analytics-views` YA EXISTE (GET/POST/DELETE) sin consumidores
  — el componente pasa a usarla.

**LÍNEA C — Preferencias (2):** `useUserPreferences.ts` — upsert de migración
transparente (l.98) + upsert de `update()` (l.205). user_id siempre del auth.
RLS `20260703000005` (solo filas propias). Lectura + Realtime quedan.

**LÍNEA D — report-service (4):** saveDefinition (upsert con created_by del
navegador) · deleteDefinition (DELETE — **SIN política RLS → falla 42501
siempre: defecto real en alcance**) · logRun (INSERT con executed_by del
navegador) · saveScheduleConfig (UPDATE layout). `/api/reports/generate` ya es
server-side; el logRun duplica la fila del run con store_id (la visible en
historial) — comportamiento vigente preservado.

**FUERA de alcance (deuda preexistente documentada, no tocar):**
SalesCatalogView/StoreCatalogView (updates de products), SettingsView,
rss-service, cash-service, user-service (useUsers), WhatsApp/Telegram,
usage-service (telemetría — excepción legítima). B-8 y zona congelada
PILOT-009 intactos. PTxxx (147 ERRCODE) NO se toca.

## Hallazgos clave de la investigación

1. **Atomicidad FIX-04**: `register_reception` (def vigente `20261128120000`,
   R-07 no la toca) NO actualiza `products.price` de existentes. La
   transaccionalidad exigida por el encargo requiere extender la RPC: flag
   `update_price` por item + UPDATE con guard de tienda dentro de la MISMA
   transacción + auditoría (recuperar la metadata `price_updated_products`
   que PILOT-008 documentó como pendiente + fila por producto).
2. **El flujo de borradores** ya es 100% server-side y NO aplica precios (la
   def vigente de `confirm_pending_reception` retiró el FIX-G8 de precios); su
   campo `update_price` es inerte — comportamiento preservado.
3. **`/api/sync/batch`** pasa `p_items` verbatim → el flag update_price fluye
   por la cola offline sin cambios adicionales.
4. **Defecto DELETE report_definitions**: sin política FOR DELETE → deny por
   defecto → `deleteDefinition` del navegador siempre 42501. Migración espejo
   del UPDATE (propietario) lo corrige en la puerta.
5. **`/api/analytics-views` POST** exige canManageStore con store_id (más
   estricto que la RLS INSERT) → ajustar a canViewStore al migrar
   CostAnalyticsView para preservar el contrato funcional.

## Plan de ejecución (checkpoints remotos por línea)

1. [EN CURSO] Expediente + este worklog → **commit+push checkpoint 0**.
2. LÍNEA A: migración `register_reception` FIX-04 transaccional + schema
   update_price + puerta resolve (`POST /api/inventory/receptions/import-resolve`)
   + useRegisterReception online por la puerta + FIX-04 navegador eliminado +
   ReceptionExpressMode migrado → tests → **checkpoint A**.
3. LÍNEA B: puerta `/api/cost-sheet-templates**` + servicio a fetch +
   CostAnalyticsView a `/api/analytics-views` → tests → **checkpoint B**.
4. LÍNEA C: ruta de preferencias + hook migrado → tests → **checkpoint C**.
5. LÍNEA D: rutas reports definitions/runs + migración política DELETE +
   servicio migrado → tests → **checkpoint D**.
6. Gates (UI Supabase prune, TS-SEC, SEC-003, BOLA, CP-BRA-001, writers, SQL,
   tsc, eslint) + E2E aislado por lotes + net-zero.
7. PR a main → checks SHA exacto → merge → producción (CP-INFRA-019, §11g) →
   Vercel READY → docs de cierre a main.

## Bitácora

### 2026-12-09 (sesión 1 — recuperación + investigación completa)

- Sandbox reciclado: repo re-clonado en `c9434905b` (= referencia). Entorno
  restaurado (bun 1.3.14, .env sección 4 + E2E, PM2 health 200).
  GITHUB_PAT del prompt REDACTADO → operaciones remotas por GitHub MCP.
- Rama `feat/pilot010-receptions-fc-templates-preferences-20261208` creada
  desde main (remota + local). Gate base 297/109 re-certificado.
- Investigación de las 4 líneas completada contra el árbol real (inventario
  y hallazgos arriba; detalle en expediente §3). Ninguna cifra asumida.
- Checkpoint 0 (este archivo + expediente) → push remoto.
