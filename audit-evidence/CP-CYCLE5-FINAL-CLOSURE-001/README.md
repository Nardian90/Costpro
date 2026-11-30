# Evidencia CP-CYCLE5-FINAL-CLOSURE-001 (2026-11-30)

Reproducible con credenciales del propietario y conexión pooler IPv4 de sesión
(`aws-1-us-east-1.pooler.supabase.com:5432`, usuario `postgres.<ref>`, CA raíz
de Supabase). Todas las consultas en `BEGIN TRANSACTION READ ONLY`.

- `f1_function_audit.json` / `f1_functiondef_production.sql` — Frente 1: función exacta en producción + SHA-256 (17719b849faf5f3a48ac457861195936902cc1c7d879e4da973b5f9efd1886fb), search_path, ACL, RLS, escaneo estático.
- `f1b_gate_and_tests.json` — Frente 1b: definiciones is_admin/can_manage_store_as, grants con nombre, políticas RLS, 4 pruebas de comportamiento fail-closed (SET ROLE + SAVEPOINT).
- `f2_prod_validation.json` — Frente 2: RPC vs SQL independiente (PASS: 29/29 histórico, 24/24 2026-11, gestor por tienda OK, tienda ajena denegada, invariantes contables OK).
- `f3_gate_timestamps.json` — Frenes 3/5: marcas temporales REALES de BD de G-INIT/G-QA/G2-M13/G2-PP + balance global (debe=haber=683.239.069,57; dif 0,00).
- `f4_accounts.json` — Frente 4: diagnóstico de las 7 cuentas @costpro.test sin membresía.
