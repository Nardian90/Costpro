# H-05 / SEC-005 — Verificación del trigger de columns privilegiadas de `profiles`

**Misión:** ADNEGOCIO-ARCH-SEC-F1+F2-001 · Preflight obligatorio.
**Fecha:** 2026-12-10. **Rama:** `fix/arch-sec-f1-f2-20261210`.
**Pregunta:** ¿puede un usuario `authenticated` no administrador elevar su propio `profiles.plan` (auto-elevación de suscripción)?

---

## 1. Resumen del dictamen

> ## CASO A — TRIGGER ACTIVO, CUERPO CORRECTO Y RECHAZO EFECTIVO.
>
> **No existe evidencia de auto-elevación explotable vía `profiles.plan`.** El trigger SEC-005
> (`trg_profiles_privileged_cols_guard` → `profiles_block_privileged_update()`) está vigente en
> producción (habilitado, cuerpo con hash idéntico al documentado) y en la BD aislada (mismo hash),
> y la prueba EFECTIVA del UPDATE como usuario no administrador en CostproE2E produce la
> excepción `42501 COSTPRO_GUARD` ANTES de aplicar cualquier cambio. La clasificación P1 de H-05
> basada en el cambio de suscripción se RETIRA; las 39 escrituras directas UI→tabla se registran
> como deuda funcional/arquitectónica (prioridad P2, roadmap F6). **SEC-005 no se modifica.**

La evidencia anterior de H-05 (evidence/h05-rls-grants-probe.json + h05-simulacion-rls.json, misión
ARCH-GLOBAL-001) evaluó el predicado RLS mediante SELECT (predijo «1 fila modificable» para la fila
propia) pero **no ejecutó un UPDATE ni activó triggers** — esa es exactamente la carencia que este
preflight cierra: el RLS permite la autoupdate de la fila propia, pero el trigger BEFORE la rechaza.

## 2. Evidencia en PRODUCCIÓN (read-only, Management API)

Archivo: `evidence/h05-sec005-probe.json` (script reproducible `evidence/h05-sec005-probe.mjs`).
Proyecto `wthkddeleylijmonclxg`. Cero escrituras.

| # | Verificación | Resultado |
|---|---|---|
| 1 | Función `profiles_block_privileged_update` | **PRESENTE** (1 fila; sin sobrecargas); `SECURITY DEFINER`, owner `postgres`, `search_path=public, pg_temp` |
| 2 | Trigger `trg_profiles_privileged_cols_guard` | **PRESENTE** sobre `public.profiles`, `BEFORE UPDATE`, `FOR EACH ROW` |
| 3 | Asociación tabla↔función | `CREATE TRIGGER trg_profiles_privileged_cols_guard BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION profiles_block_privileged_update()` |
| 4 | `tgenabled` | **`O` (origin — HABILITADO)**; no `D` (disabled), no réplica-only |
| 5 | Todos los triggers BEFORE UPDATE sobre `profiles` | 8 triggers no internos, todos `O`: prevent_hard_delete_profile, trg_cp_infra_020_block_truncate, trg_prevent_self_privilege_escalation, **trg_profiles_privileged_cols_guard**, trg_sync_profile_role, trigger_audit_profile_changes, trigger_enforce_encargado_user_limit, trigger_validate_active_store |
| 6 | Cuerpo actual (`pg_get_functiondef`) | Capturado íntegro en el JSON de evidencia |
| 7 | Hash actual vs documentado SEC-005 (`421bd3645353d93f518331bbd7b2033a`) | **COINCIDE** (md5 del cuerpo vivo = hash documentado en `20261020000000_sec005_…`) |
| 8 | Condición exacta que protege `NEW.plan` | `NEW.plan IS DISTINCT FROM OLD.plan` dentro de la disyunción de 10 columnas privilegiadas (id, plan, role, roles, role_id, is_active, max_stores_limit, max_users_limit, tenant_id, created_by) → `RAISE EXCEPTION 'COSTPRO_GUARD: …' USING ERRCODE = '42501'` |
| 8b | Bypasses del trigger (por diseño) | `auth.uid() IS NULL` → `RETURN NEW` (canal server/service_role); `public.is_admin()` → `RETURN NEW` (administradores) |
| 9 | ACL función | proacl `{postgres=X/postgres, authenticated=X/postgres, service_role=X/postgres}` — anon/PUBLIC sin EXECUTE. Grants tabla `profiles`: anon+authenticated SELECT/INSERT/UPDATE/DELETE (residuales, contenidos por RLS+triggers); service_role completo |
| 10 | Semántica `profiles.plan` vs `tenants.plan` | `profiles.plan` `plan_t NOT NULL DEFAULT 'free'` (columna legada de suscripción por usuario); `tenants.plan` `plan_t NOT NULL DEFAULT 'free'` (autoridad comercial por tenant). Ambas existen; la vía comercial canónica es tenants + Stripe |

## 3. Evidencia EFECTIVA en CostproE2E (`lguovmvrozxgssupkwpf`)

Archivo: `evidence/h05-sec005-e2e-efectivo.json` (script reproducible `evidence/h05-sec005-e2e-efectivo.mjs`).
Usuarios reales existentes de la BD aislada; TODO dentro de `BEGIN … ROLLBACK`; **net-zero verificado**.

Precondición verificada: trigger y función presentes en E2E con el MISMO hash `421bd3645353d93f518331bbd7b2033a`
(los 8 triggers de `profiles` en E2E son idénticos en nombre y estado a los de producción).

| Prueba | Escenario (UPDATE SOLO `plan`) | Resultado |
|---|---|---|
| T1 | Usuario `encargado` autenticado (`SET LOCAL ROLE authenticated` + `request.jwt.claims.sub`) intenta `SET plan='pro'` en su propio perfil | **RECHAZADO** — `42501: COSTPRO_GUARD: el plan y las columnas de privilegio de un perfil solo puede modificarlas un administrador (FASE 24.6-1)` (contexto: `profiles_block_privileged_update() line 20 at RAISE`) |
| T2 | Usuario `admin` legítimo cambia su propio plan | **UPDATE 1** dentro de la transacción (plan visible `pro`); ROLLBACK posterior → sin persistencia. Bypass `is_admin()` funciona según diseño |
| T3 | Contexto server (postgres, `auth.uid()` NULL — canal webhook/billing) actualiza plan | **UPDATE 1** dentro de la transacción (passthrough `RETURN NEW`); ROLLBACK → sin persistencia. El canal de servidor legítimo NO se rompe |
| T4 | Net-zero | Estado final IDÉNTICO al inicial (ambos perfiles `plan='free'`, 0 filas residuales) |

## 4. Flujo de suscripción (revisión de código)

1. **`SettingsView.tsx` `handleChangePlan` (l.582-599):** escritura directa `profiles.update({plan})`
   con el cliente de sesión del navegador. El componente `PlanAndLimitsSection` renderiza los botones
   de plan SOLO si `isAdminLevel(user?.role)` (l.545/667). Para un no-admin el botón no existe; y si se
   forjara la petición, el trigger la rechaza (T1). Para un admin el cambio está permitido por diseño
   (T2). **La escritura directa es deuda arquitectónica (debe ir por gateway), no una vulnerabilidad.**
2. **`/api/billing/checkout` (POST):** canal comercial canónico — `withAuth` + Zod (`plan ∈ {pro, enterprise}`) +
   service_role del servidor + exige `tenant.owner_id === session.user.id || isAdminLevel(role)` → crea
   sesión de checkout de Stripe sobre el TENANT (no sobre profiles). No permite spoofing: el tenant se
   resuelve server-side desde el perfil del solicitante.
3. **`managed_update_tenant_plan(tenant, plan, status, caller)` (SD):** autoridad efectiva del plan
   comercial — invocada desde el webhook de Stripe (`src/app/api/billing/webhook/route.ts`); versión
   endurecida anti-spoofing de `20260820000001` (caller_uid no falseable). El trigger SEC-005 no afecta
   esta vía (actualiza `tenants.plan`, no `profiles.plan`).
4. **Límites:** `profiles.max_stores_limit` / `max_users_limit` son columnas privilegiadas protegidas
   por el mismo trigger; el plan por tenant es la autoridad comercial.

## 5. Corrección documental (ARCH-GLOBAL-001)

- **DIAGNOSTICO.md (H-05):** se retira la afirmación «incluye cambio de plan de suscripción» como
  riesgo de auto-elevación; se registra que SEC-005 bloquea efectivamente la elevación no administrada
  (evidencia de este documento) y que la escritura directa queda como deuda funcional/arquitectónica
  del catálogo de 39 (roadmap F6a), reclasificada P1→P2.
- **METRICS.json:** `detalle_P1` se actualiza (H-05 pasa a P2 con nota del dictamen; P1 queda
  H-01/H-02/H-04) y `riesgos_integridad_financiera`/`deuda_seguridad_confirmada` se ajustan.
- **SEC-005 NO se retira ni modifica** (la migración `20261020000000` permanece intacta).
- El resto de las 39 escrituras directas NO se reclasifica individualmente en esta misión (no fueron
  objeto de prueba efectiva aquí, salvo `profiles.plan`); permanecen en el catálogo H-05 como deuda.

## 6. Limitaciones explícitas

- La prueba efectiva se ejecutó en la **BD aislada** (CostproE2E), no en producción (regla de la misión:
  cero UPDATE de prueba en producción). La vigencia productiva del trigger se verificó por evidencia
  estructural (presencia, habilitación, hash del cuerpo idéntico al certificado) — la combinación de
  ambas es concluyente para el dictamen Caso A.
- No se probaron en runtime las demás 38 escrituras del catálogo H-05 (fuera del alcance de este
  preflight; su contención por RLS fue evaluada en la auditoría previa).
