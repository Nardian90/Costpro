# ADNEGOCIO-ARCH-INVENTORY-PILOT-008 — WORKLOG (bitácora de ejecución)

**Misión:** Gateway server-side de Roles + Consolidación de Auditoría
**Rama:** `feat/pilot008-roles-audit-gateway-20261206` · **Base:** main `5c3eecbfbd`
**Fecha:** 2026-12-07 (una sesión)

---

## Bitácora

### 1. Recuperación (§1 del encargo)
- GitHub: main `5c3eecbfbd` = merge PR #1801 (PILOT-007 cerrado y certificado);
  0 PRs abiertos; checks 3/3 SUCCESS; Vercel Production READY (`costpro-fpaloe8l2`).
- Worklogs raíz leídos íntegros (arquitectura-005/006). Expediente PILOT-007
  (§§6.3/7.6/7.8/7.9), ITERATION_9_AUTH_MODEL_AUDIT, verdict B-8,
  PULL_REQUEST_TEST_POLICY, business-rules-manifest, migración audit lockdown
  (20260803000001) leídos completos.
- Entorno: PM2 costpro health 200 con .env principal; bun 1.3.14; Chromium
  Playwright presente.

### 2. Línea A — modelo real de roles (sondas READ-ONLY)
- Código: useRoles.ts (4 ops directas), RolesManagementView, RoleForm
  (AVAILABLE_VIEWS), triggers (20260302_0002/0005, 20260726000019 v2.8),
  navigation-definition (vista roles → admin), sidebar.structure
  (effectiveNavRole superadmin→admin), auth-middleware, roles.ts (is_admin
  espejo, hasRole — detectado que acepta membership admin de tienda).
- Estado VIVO (Management API, E2E aislado + PROD read-only con ALLOW_PROD):
  RLS de roles ACTIVO con `Roles manage` = is_admin() (ALL) y `Roles select`
  true; trigger tr_audit_role_changes VIVO (SECURITY DEFINER → user_audit_log);
  trg_sync_profile_role VIVO; PROD: 5 roles seed, 16/34 profiles con role_id;
  E2E: tabla vacía. ACL anon+authenticated CRUD (RLS es la barrera).
- CONCLUSIÓN: la población autorizada efectiva = admin/superadmin GLOBAL
  (is_admin()); withRole('admin') habría AMPLIADO (membership admin) → la
  puerta usa isAdminLevel (espejo exacto).

### 3. Línea C (auditoría técnica) — matriz completa
- audit-service.ts: 17 métodos / 17 sitios / 18 acciones. Consumidores
  identificados por búsqueda global: 12 sitios de llamada cliente vivos en 8
  archivos; 5 métodos server-side; 4 métodos muertos.
- Duplicados confirmados contra definiciones VIVAS de RPC (pg_get_functiondef
  en E2E): confirm/cancel_transfer escriben las MISMAS acciones que el
  cliente; create_transfer/void_transaction/register_reception auditan la
  misma operación con acciones propias → 2 eventos por operación en el visor.
- perform_inventory_adjustment NO audita → stock_adjustment era el único
  registro (con placeholders 0/0 — defecto de calidad documentado).
- getSupabaseAdminSafe en navegador → null (env no-NEXT_PUBLIC) → cliente de
  sesión → pérdida silenciosa ante fallo de red (la deuda diagnosticada).
  Sin fuga de service_role al bundle.

### 4. Implementación
- **Commit ba4385942** — Línea B (src/server/roles + /api/roles + [id] + useRoles)
  y Línea C (src/server/audit + /api/audit/events + integración quickAdjustStock
  + migración de consumidores server + eliminación de 5 duplicados cliente +
  migración de 3 eventos a la ruta + eventPresentation preservado + audit-service
  ELIMINADO + 37 tests nuevos + 13 suites actualizadas).
- **Commit 336084d3c** — prune oficial de allowlist 443→401 (useRoles 6 +
  audit-service 36).
- **Commit d249cf653** — spec E2E roles-gateway (14 escenarios) + integración al
  filtro del workflow + SCENARIO-INVENTORY (+15 escenarios).

### 5. Pruebas y evidencias
- Unit: roles-gateway 24/24 · audit-events 13/13 · audit-user-service 10/10 ·
  eventPresentation 30/30 · 13 suites actualizadas 132/132 → **209 verdes**.
- TypeCheck (tsconfig misión 54 archivos): 0 errores. ESLint 21 archivos: 0 errores.
- Gates: UI Supabase PASSED (311/109) · allowlist 401 · TS-SEC PASSED ·
  SEC-003 PASS · BOLA PASSED · contract OK · writers OK · CP-BRA-001 PASS
  (diff sin dominios críticos — matching verificado).
- E2E aislado (CostproE2E): roles-gateway **14/14 ×2** standalone;
  roles-permissions 5/7 (RBAC-006/007 **idénticos en main** — preexistentes);
  transfers-flow 6/6; filtro CI completo 120/128 con **A/B contra main:
  los mismos 8 fallos** (rate-limit in-memory acumulado del proceso dev del
  sandbox — evidencia logs `POST /api/stores 429`; tras pm2 restart el spec
  nuevo 14/14; en CI el runner es fresco). Net-zero PASS (stores=0 users=0).
- Incidencia resuelta: RG-008 v1 asignaba el rol efímero al ADMIN → el trigger
  trg_sync_profile_role re-derivó su rol global a 'usuario' → DELETE 403 en
  vez de 409. Corregido: portador = CLERK con restauración completa
  (role_id + role). Hallazgo real del modelo documentado (riesgo de renombrado).
- Incidencia de entorno: rate-limit in-memory del dev server saturado tras
  corridas sucesivas (429 en cascada) → pm2 restart restaura. Documentado;
  la certificación del filtro completo la emite el CI del PR.

### 6. Producción
- CERO escrituras en CostproBD. Solo sondas read-only (catálogo + SELECT de
  roles) con ALLOW_PROD=read-only. Ninguna migración (cero DDL — el diseño
  usa RLS/policies/triggers existentes). CostproE2E net-zero.

### 7. Estado al cierre de la sesión de implementación
- Rama `feat/pilot008-roles-audit-gateway-20261206` con 3 commits +
  documentación (este expediente + worklog raíz) pendiente de commit.
- Siguiente: PR con declaración CP-BRA-001 (reglas aplicables y RESPETADAS),
  checks del HEAD exacto, E2E Aislado del CI, Vercel Preview, fusión y
  certificación post-merge.
