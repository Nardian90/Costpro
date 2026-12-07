-- ============================================================================
-- ADNEGOCIO-SEC-B8-VOID-POLICY-C — Migración 2/2
-- Cierre del acceso directo del navegador a void_transaction (ACL)
-- ============================================================================
-- Tras la migración del flujo POS Undo a la ruta server-side
-- POST /api/pos/undo (ADNEGOCIO-SEC-B8-VOID-POLICY-C), NINGÚN consumidor
-- de aplicación invoca void_transaction con JWT de usuario: la única vía
-- legítima es la ruta server-side (withAuth + CSRF + rate-limit + boundary
-- can_pos_undo_transaction) que ejecuta con service_role inyectando
-- p_user_id = session.user.id. La propia RPC conserva TODOS sus guards
-- (identidad + tienda + estado + política Nivel 1) como última barrera.
--
-- Esta migración retira el EXECUTE directo a roles de navegador:
--   REVOKE … FROM PUBLIC, anon, authenticated
-- y conserva EXCLUSIVAMENTE los permisos mínimos de los procesos
-- server-side legítimos:
--   GRANT  … TO service_role   (ruta /api/pos/undo y procesos internos)
--   (postgres = owner, acceso implícito).
--
-- ACL ANTES (capturada del contrato certificado, contract-surface.sql
-- @contract-function void_transaction):
--   proacl = {postgres=X/postgres, authenticated=X/postgres,
--             service_role=X/postgres}
--   + grant histórico de PUBLIC heredado del schema (verificado en
--     audit-evidence/20260904-w9-b8/02-acl.txt: PUBLIC+anon alcanzan el
--     cuerpo vía herencia).
-- ACL DESPUÉS:
--   {postgres=X/postgres, service_role=X/postgres}
--
-- IDEMPOTENTE: REVOKE/GRANT no fallan si el permiso ya está en el estado
-- objetivo. Sin DDL destructivo, sin DROP, sin tocar cuerpos.
--
-- ⚠ ESTADO DE PRODUCCIÓN: esta migración queda VERSIONADA y certificada
-- en la base E2E aislada (replay completo). NO se aplica a CostproBD de
-- producción sin autorización expresa del propietario (restricción §8 de
-- la misión). Hasta su aplicación, producción conserva la ACL histórica,
-- PERO la política Nivel 1 (venta propia + 300 s + rol POS) ya se evalúa
-- DENTRO del cuerpo de la RPC en cuanto se aplique 20261207120000 — el
-- cierre de ACL es reducción de superficie (defensa en profundidad), no
-- el único control.
--
-- ROLLBACK (capturado byte a byte en docs/audits/ADNEGOCIO-B8-VOID-POLICY-C/):
--   GRANT EXECUTE ON FUNCTION public.void_transaction(uuid, text, timestamptz, uuid)
--     TO authenticated;
--   GRANT EXECUTE ON FUNCTION public.void_transaction(uuid, text, timestamptz, uuid)
--     TO PUBLIC;  -- solo si se requiere restaurar el grant residual histórico
-- ============================================================================

-- 1) Retirada del EXECUTE directo a navegadores (anon vía PUBLIC o grant
--    explícito, usuarios autenticados, y el residual PUBLIC del schema).
REVOKE EXECUTE ON FUNCTION public.void_transaction(uuid, text, timestamp with time zone, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.void_transaction(uuid, text, timestamp with time zone, uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.void_transaction(uuid, text, timestamp with time zone, uuid) FROM authenticated;

-- 2) Permiso mínimo EXPLÍCITO para el proceso server-side legítimo
--    (idempotente; documental — service_role ya lo posee).
GRANT EXECUTE ON FUNCTION public.void_transaction(uuid, text, timestamp with time zone, uuid) TO service_role;
