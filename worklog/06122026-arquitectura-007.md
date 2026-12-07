# WORKLOG 06122026 — Arquitectura · Inventario Incremento 8 (ADNEGOCIO-ARCH-INVENTORY-PILOT-008)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-008/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (séptimo de la serie arquitectura —
> sufijo `-007`, continuación de `06122026-arquitectura-006.md` de PILOT-007;
> fecha de ejecución: 07/12/2026).

## Estado de la misión: IMPLEMENTACIÓN COMPLETA — PR pendiente de fusión

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-008 — Gateway server-side de Roles + Consolidación de Auditoría (riesgo CRITICAL transversal) |
| SHA inicial de `main` | `5c3eecbfbd2b6a723d421d83c12ec4cbaca503c9` (merge PR #1801, cierre PILOT-007; verificado contra GitHub API; 0 PRs abiertos; 3/3 checks SUCCESS; Vercel READY) |
| Rama | `feat/pilot008-roles-audit-gateway-20261206` |
| Commits | `ba4385942` (implementación B+C) · `336084d3c` (prune allowlist 443→401) · `d249cf653` (E2E roles-gateway + filtro CI) · + docs |
| Migraciones SQL | **NINGUNA** (cero DDL: RLS/policies/triggers existentes; prioridad «sin DDL nuevo» del encargo §8 cumplida) |
| Producción | **CERO ESCRITURAS** en CostproBD (solo sondas read-only con ALLOW_PROD=read-only) |

## Resumen técnico esencial (lo que la siguiente sesión necesita saber)

1. **Línea A (modelo de roles, verificado en vivo):** tabla `roles` con RLS
   ACTIVO — `Roles manage` (ALL, authenticated) exige `is_admin()` =
   profiles.role IN ('admin','superadmin') GLOBAL; `Roles select` pública para
   autenticados. Trigger `tr_audit_role_changes` (SECURITY DEFINER) YA audita
   CREATE_ROLE/UPDATE_ROLE_DEFINITION/DELETE_ROLE en user_audit_log con
   auth.uid(). `trg_sync_profile_role` deriva profiles.role desde roles.name
   (unidireccional — renombrar roles afecta futuras derivaciones; riesgo
   H-09-AUTH-02 documentado, NO redefinido). PROD: 5 roles seed, 16/34
   profiles con role_id. E2E: tabla vacía (specs crean roles efímeros).
2. **Línea B (gateway):** `src/server/roles/` + `GET/POST /api/roles` +
   `PATCH/DELETE /api/roles/[id]`. Autorización `isAdminLevel` (espejo EXACTO
   de is_admin()) — se descartó withRole('admin') porque hasRole acepta
   membership admin de tienda (AMPLIARÍA la población). Ejecución con JWT del
   usuario → RLS idéntica como segunda barrera (42501→403 fail-closed).
   Guard de eliminación SERVER-SIDE fail-closed (error de count → 500,
   count>0 → 409, FK 23503 → 409, éxito explícito {success, deletedId}).
   useRoles 100% por la puerta (query keys/toasts preservados).
3. **Línea C (auditoría):** `src/server/audit/service.ts` canónico
   server-only (guard runtime anti-navegador; firma (actorId, params) — el
   actor SIEMPRE de la sesión) + `POST /api/audit/events` (unión
   discriminada CERRADA de 3 eventos de interacción cliente; tienda validada
   canViewStore; producto verificado; insert verificado → sin confirmación
   falsa). quickAdjustStock emite stock_adjustment con valores REALES (adiós
   placeholders 0/0). **5 duplicados de RPC eliminados** del navegador
   (transfer_created/confirmed/cancelled, sale_voided vs VOID_SALE,
   reception_created vs REGISTER_RECEPTION — cada operación generaba DOS
   eventos en el visor). Presentación PRESERVADA en eventPresentation
   (VOID_SALE→Venta anulada+botón documento; REGISTER_RECEPTION→título+
   descripción con metadata RPC; grupos de filtro sin duplicados).
   `src/services/audit-service.ts` ELIMINADO (17 sitios de inserción de
   navegador → 0).
4. **B-8 SIN TOCAR** (anulación de ventas): pendiente de decisión de producto
   como al inicio; diff verificado sin cambios en void_transaction/
   reverse_transaction_v2//api/reverse/POS Undo/ROLE_PERMISSIONS.
5. **Métricas:** AST 319→**311** · archivos 111→**109** · allowlist 443→**401**
   (prune oficial) · **escrituras directas UI 39→19** (las 2 deudas ALTA de
   PILOT-007 resueltas; 0 críticas, 0 altas). Restantes → PILOT-009 (POS
   post-venta ~4, Maestro de Partes 6, Transferencias 2) y PILOT-010 (FC
   plantillas ~5, FIX-04 1, useUserPreferences 1).
6. **Pruebas:** 209 unit verdes (24+13+10+30 nuevas/extendidas + 13 suites
   actualizadas) · tsc misión 0 · eslint 0 · E2E roles-gateway **14/14 ×2**
   standalone · roles-permissions 5/7 (RBAC-006/007 idénticos en main —
   preexistentes) · transfers-flow 6/6 · filtro CI completo 120/128 con A/B
   contra main = mismos 8 fallos (rate-limit in-memory del sandbox; runner CI
   fresco) · net-zero PASS · gates 8/8 (UI Supabase, TS-SEC, SEC-003, BOLA,
   contract, writers, CP-BRA-001 estático, business-rules).
7. **Incidencias reales:** (a) RG-008 v1 rompía al actor — el trigger
   trg_sync_profile_role re-derivó el rol del ADMIN al asignarle un rol QA
   (portador corregido al CLERK con restauración role_id+role); (b) rate-limit
   in-memory del dev server se satura tras corridas E2E sucesivas (429 en
   cascada) — pm2 restart lo limpia; el CI corre fresco.

## Pendiente exacto al cierre de esta sesión

1. Commit de documentación (expediente + este worklog).
2. Abrir PR `feat/pilot008-roles-audit-gateway-20261206` con declaración
   CP-BRA-001 (reglas aplicables y RESPETADAS: SEC-001/SEC-002/SEC-003/
   SEC-004, TEN-001/TEN-002, SYS-001/SYS-003 — el diff NO toca dominios
   críticos, verificado con el matching real del gate).
3. Checks del HEAD exacto (CI · E2E Aislado con roles-gateway en el filtro ·
   Test Coverage · Security Audit · TS Security · UI Supabase Gate ·
   Allowlist · Vercel Preview READY) → fusión → verificación post-merge
   (SHA real, CI, Vercel Production, worklog en main, 0 PRs abiertos) →
   dictamen final.
