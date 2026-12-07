# WORKLOG 06122026 — Arquitectura · Inventario Incremento 8 (ADNEGOCIO-ARCH-INVENTORY-PILOT-008)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-008/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (séptimo de la serie arquitectura —
> sufijo `-007`, continuación de `06122026-arquitectura-006.md` de PILOT-007;
> fecha de ejecución: 07/12/2026).

## Estado de la misión: CERRADA Y CERTIFICADA — PR #1802 fusionado (merge `1bbcf3549a`); Vercel Production READY; dictamen: PILOT-008 CERRADO Y CERTIFICADO (deuda ALTA 1+2 de PILOT-007 ELIMINADA; quedan 19 escrituras clasificadas → PILOT-009/010)

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-008 — Gateway server-side de Roles + Consolidación de Auditoría (riesgo CRITICAL transversal) |
| SHA inicial de `main` | `5c3eecbfbd2b6a723d421d83c12ec4cbaca503c9` (merge PR #1801, cierre PILOT-007; verificado contra GitHub API; 0 PRs abiertos; 3/3 checks SUCCESS; Vercel READY) |
| **SHA final de `main`** | **`1bbcf3549a7702cbd77cb796fd0b37caf16da5a5`** (merge PR #1802) |
| PR | **#1802 FUSIONADO** (merge commit) · HEAD certificado `0f2550323` con **8/8 check-runs SUCCESS** (incl. E2E Aislado con el filtro ampliado +roles-gateway) + Test Coverage SUCCESS + Vercel Preview READY (`costpro-nydx3n8j9`) |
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

## CERTIFICACIÓN FINAL (post-merge, 2026-12-07)

| Campo | Valor |
|---|---|
| Merge en `main` | **`1bbcf3549a7702cbd77cb796fd0b37caf16da5a5`** (PR #1802, método merge) |
| Checks del HEAD exacto del PR (`0f2550323`) | **8/8 SUCCESS** — TypeCheck+Lint+Unit+Build · Unit & Integration · Security Audit · TypeScript Security · UI Supabase Gate · Allowlist Review · **E2E Aislado SUCCESS** (filtro ampliado con roles-gateway: 155/155) + **Test Coverage SUCCESS** |
| Incidencia 1 (resuelta) | 1ª corrida CI del E2E (run 47725288364): RG-010 recibió 429 — el clerk del run comparte bucket de rate-limit (Postgres, 30/60s) con los specs previos del filtro. Corregido con el usuario warehouse (bucket limpio, mismo contrato); el HEAD final pasó 155/155 |
| Incidencia 2 (resuelta) | Fallo post-merge del job Unit & Integration (1 test de vales-salida-crear-flujo — flake con cobertura, ajeno al cambio, pasó en el HEAD del PR) → re-ejecución SUCCESS |
| Incidencia 3 (resuelta) | Deploy de producción inicial del merge SHA: crash transitorio del builder (subprocess Turbopack/PostCSS — mismo patrón que PILOT-007 en 5c3eecbfbd) → relanzado vía API: **READY `costpro-grj6uyjrx`** |
| Checks post-merge de `main` @ `1bbcf3549` | **7/7 SUCCESS** + workflows CI/Test Coverage/Security CI Gate SUCCESS |
| Vercel Production | **READY para `1bbcf3549`** (`costpro-grj6uyjrx-nardian90s-projects.vercel.app`) |
| PRs abiertos al cierre | **0** |
| Worklog raíz + expediente | En `main` por el PR #1802 (este archivo + docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-008/) |
| Datos productivos | **CERO ESCRITURAS** en CostproBD durante TODA la misión (solo sondas read-only con ALLOW_PROD=read-only) |
| Migraciones | **NINGUNA** (cero DDL; CostproE2E net-zero PASS) |

## Dictamen final

**PILOT-008 CERRADO Y CERTIFICADO** — las dos deudas ALTA de PILOT-007 quedan
ELIMINADAS: (1) la administración de roles tiene autoridad server-side real
(/api/roles con la política efectiva is_admin() preservada, RLS como segunda
barrera y auditoría por trigger con actor real); (2) la auditoría ya no
depende del navegador (0 inserts desde UI; servicio canónico server-only;
ruta estrecha para los eventos de interacción; 5 duplicados de RPC
eliminados; presentación del visor preservada). Métricas: 311/109/401 y
**19 escrituras residuales** (0 críticas, 0 altas). Lo que permanece
(POS post-venta ~4, Maestro de Partes 6, transferencias 2 → PILOT-009;
FC plantillas ~5, FIX-04 1, useUserPreferences 1 → PILOT-010) NO se
implementó aquí. **B-8 sigue PENDIENTE DE DECISIÓN DE PRODUCTO**, intacto.
