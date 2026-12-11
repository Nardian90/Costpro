# ADNEGOCIO-ARCH-SEC-D1-D4-001 — Migración y aplicación

## 1. Artefactos

| Artefacto | Ruta | sha256 |
|---|---|---|
| Migración | `supabase/migrations/20261211120000_arch_sec_d1_d4_received_services_hardening.sql` | se registra en el ledger al aplicar |
| Rollback | `supabase/rollbacks/20261211120000_rollback_arch_sec_d1_d4_received_services_hardening.sql` | — |
| Aplicador productivo (CP-INFRA-019) | `scripts/archsec-d1d4-apply-prod.mjs` | writers manifest: `guardProtected` |
| Batería E2E | `scripts/e2e/archsec-d1d4-battery-e2e.mjs` | writers manifest: `isolationProtected` |
| Prueba de contrato | `src/__tests__/security/archsec-d1d4-received-services-hardening.test.ts` | 12/12 PASS |

Timestamp único verificado (`20261211120000`): única migración con ese prefijo.

## 2. Estructura de la migración

`BEGIN` → `DO $archsec_d14$`:
1. **Guardas de existencia** de las 3 tablas y del RPC (si nada existe → NOTICE + salida
   limpia para replay).
2. **Captura PRE** (contrato del RPC + conteos de filas).
3. **D1/D2:** `DROP POLICY IF EXISTS` + `CREATE POLICY` con `WITH CHECK` bilateral.
4. **D4:** `DROP POLICY IF EXISTS spol_read` + `CREATE POLICY` con `USING` acotado por
   tienda del servicio.
5. **D3:** `CREATE OR REPLACE FUNCTION` con la condición de tienda aplicada al propio
   join de `scd` (EXISTS sobre `received_services` con `rsx.store_id = p_store_id`).
6. **Verificación fail-closed interna:** D1/D2/D4 correctas, contrato del RPC intacto
   (firma/retorno/SD/search_path/ACL + condición D3), 7 políticas no relacionadas
   presentes, filas PRE=POST → cualquier desviación `RAISE EXCEPTION` (rollback total).
→ `COMMIT`.

## 3. Validación en CostproE2E (BD aislada `lguovmvrozxgssupkwpf`) — FASE 5

- Aislamiento verificado (guard `assert-isolated-db.cjs` fail-closed; ref E2E ≠ producción).
- **PRE fail-closed:** políticas unilaterales + `spol_read USING true` + RPC sin acote
  (si la BD ya está endurecida → aborta con instrucción de restaurar PRE con el rollback).
- **Batería 20/20 PASS** (evidence/battery-e2e.json):
  - NEGATIVOS: D1 vínculo cross-store → 42501 · D2 distribución cross-store → 42501 ·
    D3 análisis víctima con distribución contaminada → importe externo excluido (0) ·
    D4 lectura cross-store → invisible (1 de 2 vínculos del experimento visible).
  - POSITIVOS: vínculo y distribución misma-tienda permitidos · RPC legítimo 50→50 ·
    `service_role` (RPC + INSERT legítimo) operativo.
  - CONTRATO: firma/retorno/SD/search_path/ACL del RPC intactos · 7 políticas no
    relacionadas intactas.
  - NET-ZERO: 0 residuos del experimento (todo en `BEGIN…ROLLBACK`); guardrail
    `data-hygiene-guard.cjs` → **PASS — net delta = 0**.
  - IDEMPOTENCIA: re-ejecución sin error ni cambio de estado.
  - ROLLBACK: restaura el PRE verificado (unilateral + `USING true` + RPC sin acote) y
    re-aplicación sin error (BD deja de estar endurecida y vuelve a estarlo).
- La BD aislada queda **endurecida** al final (estado consistente con `main` integrado).

## 4. Manifiestos

- **Replay** (`audit-evidence/INFRA-011/e2e-migrations-manifest.json`): regenerado con
  el generador canónico `build-migrations-replay.mjs` → **259 migraciones incluidas**
  (258 consolidadas + `20261211120000`), 0 duplicados, `--check` → **MATCH**.
- **Writers** (`scripts/lib/writers.manifest.json`): unión de entradas nuevas
  (`archsec-d1d4-apply-prod.mjs` → guardProtected [122]; `e2e/archsec-d1d4-battery-e2e.mjs`
  → isolationProtected [74]) + todas las preexistentes; `check-writers` → **OK**.

## 5. Aplicación productiva (CP-INFRA-019 / §11g) — FASE 7

Canal gobernado `scripts/archsec-d1d4-apply-prod.mjs`:
1. Guard `assert-not-production` (doble flag `ALLOW_PROD=read-only` +
   `ALLOW_PROD_WRITE=I_UNDERSTAND` + `--confirm-prod`).
2. **PRE** (read-only): políticas D1/D2/D4 + RPC D3 + contrato completo + conteos + ledger.
3. **Preflight fail-closed:** el PRE debe coincidir EXACTAMENTE con lo esperado
   (unilateral + `USING true` + RPC sin acote + contrato íntegro + ledger sin fila) —
   si no, detiene y documenta (no fuerza).
4. Detección de «ya aplicada» (idempotente — sale sin escribir).
5. Aplicación UNA SOLA VEZ (transaccional, verificación interna fail-closed) +
   `NOTIFY pgrst 'reload schema'`.
6. **POST — 14 marcas re-ejecutables:** D1/D2 bilaterales, D4 acotada, D3 RPC acotado,
   firma/retorno/SD/search_path/ACL intactos, 7 políticas preservadas, 3 conteos de
   filas conservados, ledger sin duplicar.
7. Registro en `production_migration_ledger` (solo-adición, idempotente) con sha256 del
   artefacto aplicado.

**Post-verificación productiva adicional (§10):** con roles reales (read-only +
`BEGIN…ROLLBACK`): D1/D2 → 42501 cross-store; D3 → importe externo excluido; D4 →
lectura cross-store invisible; misma-tienda operativa; `service_role` operativo; RPC
firma+ACL intactas; F2/F3 siguen aplicadas; net-zero.

### 5.1 Resultado real de la aplicación (2026-12-11, certificado)

- **PRE** capturado en vivo (idéntico al de Fase 0) → **PREFLIGHT OK** → SQL aplicado
  transaccionalmente (verificación interna fail-closed superada) → `NOTIFY pgrst
  'reload schema'` → **POST 13/13 marcas funcionales OK**.
- **Ledger §11g:** fila 103 `20261211120000` `applied` `2026-12-11T14:28:26Z`
  mechanism `management_api`, sha256 `c9e34b75dee11689570b5cac3a3f289ed9c69de2f63574e884f0d42d1f98114b`
  (= archivo repo = manifest replay posición 259).
- **Certificación final de 11 superficies** (worklog §Sesión 2, Fase 8): D1/D2
  bilaterales y D4 acotada en el catálogo vivo; RPC con acote y contrato íntegro
  (sonda positiva real: producto con 7 receipt_items → HTTP 200, 7 filas,
  unit_cost 9000, total_cost 135000, service_amount 0 — sin contaminación); REST
  anon: spol `[]`, audit_events 401 `42501`, idempotency_registry 401 `42501`;
  REST service_role: spol 1 fila, RPC 200; filas srl=0/scd=0/spol=1/rs=82/idem=1642
  intactas (cero DML); `main` `4d58e55e97` 8/8 checks + Vercel Production READY.

### 5.2 Incidente de registro y recuperación (documentado — aplicador v1 → v2)

- **Incidente:** el aplicador v1 evaluaba la marca `ledger_sin_duplicar` en el POST
  **antes** del INSERT del ledger: marca imposible de cumplir en ese punto → el
  script abortó (exit 1) tras el endurecimiento efectivo (13/13 marcas funcionales
  OK) y sin registrar la fila §11g. El endurecimiento en producción quedó correcto y
  completo; solo faltaba el registro de auditoría.
- **Recuperación (sin escrituras manuales fuera del canal gobernado):** aplicador
  corregido a **v2** — (a) el POST de marcas ya no incluye la marca de ledger antes
  del INSERT; (b) la rama «YA APLICADO» recupera el registro si la fila está ausente
  (INSERT idempotente solo-adición + verificación final); (c) verificación final tras
  el INSERT. Re-ejecución con doble flag + `--confirm-prod`: registró la fila 103 y
  verificó exactamente 1 fila para `20261211120000`. La corrección v2 se integra a
  `main` por el PR documental del cierre del ciclo.

## 6. Rollback productivo (solo decisión expresa del propietario)

Restaura exactamente el PRE documentado. **ADVERTENCIA: reabre los hallazgos D1-D4.**
Registrar fila `status='rolled_back'` conforme a PROCESO_CAMBIOS_PRODUCCION.md. Nunca
ejecutar como parte de pruebas (probado solo en CostproE2E).
