# F2 — Aislamiento de idempotency_registry

**Misión:** ADNEGOCIO-ARCH-SEC-F1+F2-001 · Remediación del hallazgo H-02 (P1) de ADNEGOCIO-ARCH-GLOBAL-001.
**Fecha:** 2026-12-10. **Rama:** `fix/arch-sec-f1-f2-20261210`.
**Migración:** `supabase/migrations/20261210120000_archsec_f2_idempotency_registry_isolation.sql` (sha256 `89306baaaf5694ff4269fa59ad9cef24a1b148bfec65894abe8608b9b380ed50`) — **APLICADA a producción** (ledger §11g fila 102, 2026-12-10T14:22:49Z).

---

## 1. Problema auditado (H-02)

La migración `20260810000012_v2_26_hotfix3` creó la tabla `idempotency_registry` con la política:

```sql
CREATE POLICY idem_reg_service_role_all ON public.idempotency_registry
  FOR ALL TO authenticated
  USING (true) WITH CHECK (true);
```

Su propio comentario declaraba *«authenticated can only read their own»*, pero la política **no filtra nada**. Combinada con el `GRANT SELECT` a `authenticated` (20260817000001 §6), cualquier usuario autenticado podía leer **todas las filas de todas las tiendas** — verificado empíricamente en la auditoría: **1637/1637 filas visibles** para `authenticated`, exponiendo `idempotency_key, operation, record_id, param_hash, result` de operaciones financieras cross-tenant.

## 2. Investigación previa (estado vivo, read-only)

**Producción** (`evidence/f2-estado-vivo-prod.json`, script reproducible `f2-estado-vivo-prod.mjs`):

| Aspecto | Estado verificado |
|---|---|
| RLS | ENABLE + **FORCE** |
| Grants | `authenticated` **SOLO SELECT**; `anon` ninguno; `postgres`/`service_role` completos |
| Políticas | **Única**: `idem_reg_service_role_all` (la incorrecta) |
| Columnas | id, idempotency_key, operation, record_id, param_hash, result, created_at — **NO existe `store_id`** (confirmada la advertencia del encargo: no se inventa filtro por columna inexistente) |
| `check_idempotency` / `register_idempotency` / `cleanup_expired_idempotency_keys` | SD, `search_path=public,extensions`, **EXEC exclusiva de `service_role`** (ACL certificada vigente — 20260916000002/03) |
| Roles | **`postgres` y `service_role` tienen `bypassrls=true`** → el canal SD (definer `postgres`) y el cliente service_role NO dependen de la política TO authenticated |
| Datos | 1641 filas, 10 operaciones (create_sale_v2 1063, vale_salida 391, create_po 114, create_cash_flow_document 34, open_cash_shift 20, withdraw_v3 12, withdraw 2, vale_salida_pending 2, payroll 2, material_request 1) |

**Consumidores** (grep exhaustivo en src/ y e2e/): **ningún acceso directo** a la tabla ni a `check/register_idempotency` desde el código de aplicación (solo comentarios y tests de contenido de migraciones); la limpieza E2E usa el fixture service-role `sb` (sin impacto). El único canal legítimo es server-side: RPC SD de negocio (`create_sale_v2`, `create_vale_salida`, `close_cash_shift`, `create_po`, payroll, …) y rutas con service_role.

**Nota documental (fuera de alcance):** la tabla hermana `idempotency_keys` (RLS ENABLE sin FORCE) conserva grants residuales a anon/authenticated pero **0 políticas** → default-deny; queda registrada como superficie residual de grants innecesarios (misma familia que los 60 grants residuales a anon de DATABASE-SECURITY §3), sin exposición actual.

## 3. Estado objetivo y mecanismo elegido

**Objetivo (encargo §5.3):** `authenticated` y `anon` sin acceso directo; sin política permisiva; RLS habilitada; `service_role` conservando privilegios; funciones de idempotencia utilizables por sus consumidores legítimos; sin borrar datos ni alterar claves; sin cambiar el contrato de idempotencia.

**Mecanismo** (elegido tras verificar grants y ACL vivos — mínimo, fail-closed, idempotente):

```sql
DROP POLICY IF EXISTS idem_reg_service_role_all ON public.idempotency_registry;
REVOKE ALL ON public.idempotency_registry FROM anon;
REVOKE ALL ON public.idempotency_registry FROM authenticated;
-- RLS ENABLE+FORCE intacta → sin políticas aplicables a roles sin bypass = default-deny.
```

- **Sin grants nuevos.** Sin columnas nuevas. Sin tocar funciones SD, datos, claves o contrato.
- **Guard DO fail-closed** dentro de la migración: aborta si (a) queda alguna política aplicable a anon/authenticated/PUBLIC, (b) alguno de esos roles conserva privilegios efectivos, (c) RLS no está habilitada, o (d) `check_idempotency`/`register_idempotency` no están presentes y siendo SD.
- **Por qué es seguro para el negocio:** el camino de las funciones SD corre como `postgres` (bypassrls) y el cliente service_role también — ninguno depende de la política retirada ni de los grants revocados (verificado antes en vivo y después con la batería §5).

## 4. Secuencia de aplicación (encargo §6)

| Paso | Resultado |
|---|---|
| 1. Versión única posterior al último archivo vigente | `20261210120000` (siguiente tras `20261209010200`) |
| 2. Migración mínima, idempotente, fail-closed | Creada con guard DO §3 |
| 3. Probada PRIMERO en CostproE2E | Aplicada 2026-12-10T12:42:46Z — post-verificación 8/8 (`evidence/f2-apply-e2e.json`) |
| 4. Tests funcionales, de seguridad y net-zero | Batería SQL §5 (7/7) + E2E full run (§TEST-RESULTS) + unit 876/876 |
| 5. Sin pérdida de operaciones legítimas | Anti-replay verificado en E2E y en producción (ROLLBACK) |
| 6. Evidencia antes/después | `f2-estado-vivo-prod.json` (antes) + `f2-post-verify-prod.json` (después) |
| 7. Aplicación productiva gobernada | `ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND node scripts/archsec-f2-apply.mjs --target prod --confirm-prod` — CP-INFRA-019 doble flag + guard `assertNotProduction` con ref real en cada llamada + rechazo controlado si ya aplicada |
| 8. Ledger §11g | **Fila 102**: version `20261210120000`, sha256 `89306baa…`, applied 2026-12-10T14:22:49Z, mechanism `owner_authorized_management_api (§11g, CP-INFRA-019 doble flag)`, status applied |
| 9. Post-verificación en vivo | `evidence/f2-post-verify-prod.json` (abajo) |

## 5. Resultado verificado en PRODUCCIÓN (post-aplicación, read-only)

`evidence/f2-post-verify-prod.json` (script reproducible `f2-post-verify-prod.mjs`):

| # | Comprobación | Resultado |
|---|---|---|
| 1 | `SET LOCAL ROLE authenticated; SELECT count(*)` | **DENEGADO** — `42501 permission denied for table idempotency_registry` (antes: 1637/1637 filas) |
| 2 | `SET LOCAL ROLE anon; SELECT count(*)` | **DENEGADO** — 42501 |
| 3 | `SET LOCAL ROLE service_role` | **1641 filas legibles** (acceso conservado) |
| 4 | Políticas restantes sobre la tabla | **0** |
| 5 | Anti-replay: `check_idempotency` → `register_idempotency` → re-check misma clave+hash | Primer check NULL (reserva) → replay devuelve el resultado previo `{"status":"success","verify":"archsec-f2"}` (dentro de ROLLBACK — sin persistencia) |
| 5b | Misma clave + param_hash distinto | **`ERR_IDEMPOTENCY_KEY_REUSE`** (P0001, check_idempotency line 22) — garantía anti-replay intacta |
| 6 | Net-zero | 0 residuos de la sonda |
| 7 | Integridad de datos | 1641 filas antes y después (sin alteración) |

**Batería E2E equivalente** (CostproE2E migrada, `evidence/f2-bateria-e2e.json`): casos 1-7 del encargo §5.4 — denegación authenticated/anon, service_role íntegro (6406 filas), flujo completo check→register→replay, `ERR_IDEMPOTENCY_KEY_REUSE`, net-zero.

**Flujos de negocio E2E** (BD aislada migrada, corrida completa del smoke set): checkout/POS (E2E-POS-001..008 incluida idempotencia de venta POS-002), sync offline (`pos-offline`), sync batch con `idempotencyKey` que devuelve el resultado previo, vales, nómina (cleanup idempotente por record_id), transferencias, b8-void — **todos PASS** (detalle y taxonomía de flake en TEST-RESULTS.md).

## 6. Superficie del cambio

| Archivo | Cambio |
|---|---|
| `supabase/migrations/20261210120000_archsec_f2_idempotency_registry_isolation.sql` | DROP POLICY + REVOKE ×2 + guard fail-closed (aplicada a prod y al replay E2E) |
| `scripts/archsec-f2-apply.mjs` | Aplicador gobernado CP-INFRA-019 (check/e2e/prod, doble flag, pre/post-verificación, ledger §11g) |
| `scripts/lib/writers.manifest.json` | Alta del aplicador (guardProtected) |
| `audit-evidence/INFRA-011/e2e-migrations-manifest.json` | Regenerado (incluye la migración — sin deriva) |

## 7. Rollback

La migración es reversible con DDL mínimo (bajo la misma gobernanza §11g, solo si el propietario lo ordena):

```sql
GRANT SELECT ON public.idempotency_registry TO authenticated;  -- restaurar grant (opcional)
CREATE POLICY idem_reg_service_role_all ON public.idempotency_registry
  FOR ALL TO authenticated USING (true) WITH CHECK (true);    -- restaurar política (NO recomendado: reabre H-02)
```

**Nota:** el rollback reabriría la exposición cross-store documentada; no existe motivo de negocio conocido para ejecutarlo (ningún consumidor legítimo lee la tabla con rol authenticated — verificado §2).
