# WORKLOG 07122026 — B-8 · Política C de anulación y reversión de ventas (ADNEGOCIO-SEC-B8-VOID-POLICY-C)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-B8-VOID-POLICY-C/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (primer worklog del tema B-8;
> fecha de ejecución: 07/12/2026).

## Estado de la misión: EN EJECUCIÓN PRODUCTIVA (07/12/2026) — autorización EXPRESA del propietario concedida (encargo «EJECUCIÓN DEFINITIVA Y LIBERACIÓN EN PRODUCCIÓN»: migraciones, ACL, merge del PR #1804 y certificación); orden gobernado: migración 300 s → deploy → cierre ACL

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-SEC-B8-VOID-POLICY-C — política diferenciada de anulación/reversión de ventas (riesgo CRITICAL: autorización, ventas, inventario, multitienda) |
| SHA inicial de `main` | `6cae398beec5630bedd30f612a203fbe071b426c` (merge PR #1803, cierre PILOT-008; verificado contra GitHub API; 0 PRs abiertos; 3/3 checks SUCCESS; Vercel Production READY) |
| Rama | `feat/b8-void-policy-c-20261207` |
| Decisión de producto | **MODELO C aprobado por el propietario**: gestión (admin/manager/encargado) + excepción del cajero restringida a sus PROPIAS ventas durante un máximo de **5 minutos (300 s)** validado server-side |
| Migraciones | `20261207120000_b8_policy_c_pos_undo_300s.sql` (ventana 300 s + guard fecha futura) · `20261207120100_b8_close_direct_void_transaction.sql` (ACL: REVOKE a PUBLIC/anon/authenticated) — versionadas, certificadas en E2E aislado; **aplicación a producción AUTORIZADA EXPRESAMENTE por el propietario (07/12/2026)** vía script gobernado `scripts/b8-apply-prod.mjs` (CP-INFRA-019) |

## Resumen técnico esencial (lo que la siguiente sesión necesita saber)

1. **Punto de partida real (contrasta con las evidencias de septiembre):** el
   MODELO C YA EXISTÍA en `main` (commit `dd3f32765`, 2026-09-05):
   `can_pos_undo_transaction` (venta propia + ventana **30 s** server-side +
   rol POS) y `can_admin_reverse_transaction` (Nivel 2), con boundary en
   `/api/reverse` y espejos UI (`canUndoSaleInStore`/`canAdminReverseSaleInStore`
   en `src/lib/roles.ts`). Los PILOT-007/008 dejaron B-8 «pendiente» por la
   ventana y la vía directa. Esta misión cierra exactamente esos dos restos.
2. **Ventana 300 s:** `can_pos_undo_transaction` redefinido
   (`INTERVAL '300 seconds'`, límite INCLUSIVO edad ≤ 300 s) + NUEVO guard
   `created_at > now() → false` (fecha futura = dato inconsistente).
   `void_transaction` re-emitido idéntico salvo el mensaje de política.
   Nivel 2 (`reverse_transaction_v2`) INTACTO.
3. **Vía server-side única para POS Undo:** `POST /api/pos/undo` (ruta
   delgada + `src/server/pos-undo/` server-only con guard runtime). Actor
   SIEMPRE de la sesión; contrato Zod `.strict()` (transactionId/reason —
   cualquier identidad/tienda/fecha del body → 400); boundary
   `can_pos_undo_transaction` ANTES de ejecutar; ejecución service_role con
   `p_user_id = session.user.id`; errores estables
   (`ERR_NOT_SELLER`/`ERR_UNDO_WINDOW_EXPIRED`/`ERR_POS_ROLE_REQUIRED`/
   `ERR_UNDO_WINDOW_INVALID`/409/404/422). `useInvertDocument` (rama sale)
   despacha a la ruta — CERO RPC directa del navegador.
4. **ACL cerrada (versionada):** `REVOKE EXECUTE void_transaction` de
   PUBLIC/anon/authenticated; service_role explícito. E2E prueba la llamada
   directa denegada (cajero y admin).
5. **UI:** `POS_UNDO_WINDOW_SECONDS = 300` / `POS_UNDO_WINDOW_MS` en
   `src/lib/roles.ts` (fuente única de presentación); toast «Tienes 5
   minutos para deshacerla» + errores claros en `usePOSCheckout.ts`.
6. **Pruebas:** iteration-14 actualizado (PT-B8.7/8/9 nuevas) + nuevo
   `pos-undo-route.test.ts` (handler real, 14 casos) + nuevo E2E
   `e2e/flows/b8-void-policy.spec.ts` (21 escenarios: matriz de roles real,
   299/301 s contra el reloj de la DB, futuro, doble ejecución, integridad de
   stock, auditoría con actor real, cross-store, membership revocada, RPC
   directa denegada, UI del toast) + filtro CI ampliado
   (`.github/workflows/e2e-isolated.yml` → `|b8-void-policy`).
7. **Producción:** CERO escrituras. Las 2 migraciones NO están aplicadas en
   CostproBD (prohibido sin autorización). **El PR queda PREPARADO sin
   fusionar** hasta que el propietario autorice la aplicación de la
   migración de ventana (si se fusionara antes, la UI diría «5 minutos»
   pero la DB productiva seguiría en 30 s — combinación prohibida por §8).
8. **Docs:** STATE-MACHINES §4, catálogo POS-007, manifiesto, roles-y-permisos
   + 3 docs de ayuda, expediente completo, este worklog.

## Dictamen final

**B-8 POLICY C IMPLEMENTADA Y CERTIFICADA EN E2E AISLADO — PR PREPARADO SIN
FUSIONAR (pendiente autorización de migración de producción).**

| Campo | Valor |
|---|---|
| PR | **#1804** · rama `feat/b8-void-policy-c-20261207` · HEAD de implementación `efe6966fb` + fix de test `5f2a503a1` (todos los checks SUCCESS en `5f2a503a1`: CI completo · Security Audit · E2E Aislado ×2 SUCCESS · Vercel Preview READY `costpro-25ko4q6m7`) |
| Gates locales | tsc 0 · eslint 0 (1717 warnings = A/B idéntico a main) · vitest **~7 405/0** por bloques · UI Supabase Gate PASS (**prune 401→400**) · TS-SEC · SEC-003 · BOLA 5/5 · contract estático (baseline sot `void_transaction/4`) · writers · CP-BRA-001 · SQL estático — todos ✅ |
| E2E aislado | **Filtro CI completo 176/176 PASSED** (incl. **b8-void-policy 21/21** nuevo: matriz de roles, 299/301 s por reloj DB, futuro, doble ejecución, integridad de stock, auditoría con actor real, cross-store, membership revocada, RPC directa denegada por ACL, UI del toast de 5 min) · net-zero PASS en todas las corridas |
| Base aislada | replay 249/249 (2 migraciones B-8 aplicadas) · ACL verificada: `void_transaction` anon → 42501 |
| Migraciones | `20261207120000` (300 s + futuro) · `20261207120100` (ACL) — **aplicación a producción AUTORIZADA EXPRESAMENTE (07/12/2026)**; ejecución con `scripts/b8-apply-prod.mjs` (registro en `audit-evidence/ADNEGOCIO-SEC-B8-VOID-POLICY-C/prod-apply/`) |
| Producción | Ejecución autorizada en curso (orden gobernado: migración 300 s ANTES del merge → la UI «5 minutos» nunca se expone contra una DB de 30 s). Estado previo verificado: ventana 30 s, ACL histórica (`authenticated` EXECUTE), funciones adyacentes hasheadas ANTES para integridad |
| Métricas de arquitectura | allowlist UI 401→**400** (deuda retirada: la RPC directa de `useDocumentActions`); 1 escritura directa UI menos; sin nuevos puntos de acceso |

**Para la siguiente sesión:** el propietario CONCEDIÓ la autorización expresa
(07/12/2026): aplicar las migraciones con el script gobernado
`scripts/b8-apply-prod.mjs` (orden: 300 s → merge+deploy → cierre ACL),
re-certificar surface, fusionar el PR #1804, verificar CI post-merge del SHA
exacto + Vercel Production, y cerrar este worklog con la certificación
completa. La certificación productiva final queda registrada en este worklog
y en el expediente por PR documental de cierre (patrón PILOT-007/008).
