# ADNEGOCIO-ARCH-SEC-D1-D4-001 — Evidencia de pruebas

## 1. Batería E2E efectiva (CostproE2E, roles reales) — 20/20 PASS

`set -a; source .env; set +a; node scripts/e2e/archsec-d1d4-battery-e2e.mjs`
Evidencia: `evidence/battery-e2e.json` (captura de la corrida sobre el HEAD de la rama).

| Grupo | Prueba | Resultado |
|---|---|---|
| PRE | Estado previo vulnerable verificado (unilateral ×2, USING true, RPC sin acote, 10 políticas del dominio) | PASS (fail-closed) |
| Aplicación | Migración real aplicada sin error + NOTIFY pgrst | PASS |
| D1 | Vínculo servicio B1 → recepción QA como authenticated → **42501** | PASS |
| D2 | Distribución servicio B1 → ítem QA como authenticated → **42501** | PASS |
| D4 | Lectura cross-store → vínculo de tienda ajeta invisible (1 de 2 visible) | PASS |
| D3 | Análisis de la víctima con distribución contaminada → importe externo excluido (0) | PASS |
| Legít | Vínculo misma-tienda permitido (1 insertado) | PASS |
| Legít | Distribución misma-tienda permitida (1 insertada) | PASS |
| Legít | RPC legítimo misma-tienda conserva importe (50) | PASS |
| Legít | `service_role`: RPC + INSERT legítimo operativo | PASS |
| Contrato | Firma del RPC intacta (`p_product_id uuid, p_store_id uuid`) | PASS |
| Contrato | Retorno del RPC intacto (8 columnas) | PASS |
| Contrato | SECURITY DEFINER intacto | PASS |
| Contrato | search_path intacto (`pg_catalog, public, pg_temp`) | PASS |
| Contrato | ACL intacta (`postgres=X, service_role=X`) | PASS |
| Contrato | 7 políticas no relacionadas del dominio intactas | PASS |
| NetZero | 0 residuos del experimento (6 contadores = 0) | PASS |
| IDEM | Re-ejecución de la migración sin error | PASS |
| RBK | Rollback aplicado sin error | PASS |
| RBK | Rollback restaura el PRE verificado + re-aplicación sin error + estado endurecido restaurado | PASS |

**Requisitos del encargo §8 (resultados):** D1 42501 ✓ · D2 42501 ✓ · D3 importe
contaminado excluido ✓ · D4 aislamiento de lectura demostrado ✓ · flujo legítimo
preservado ✓ · net delta 0 ✓.

## 2. Guardrail de higiene (net-zero)

`node e2e/scripts/data-hygiene-guard.cjs` → **PASS — net delta = 0** (stores=0,
users=0; límites 12/12; protegidas: 5 tiendas por config).

## 3. Prueba de contrato (vitest) — 12/12 PASS

`bunx vitest run src/__tests__/security/archsec-d1d4-received-services-hardening.test.ts`
Contrato del artefacto: existencia/prefijo único, guardas de replay, WITH CHECK
bilaterales D1/D2, USING acotado D4 (y sin `USING (true)` en la migración),
condición D3 sobre el propio join de scd + cálculos sin cambios, preservación de
firma/SD/search_path/ACL con verificación interna, 3 y solo 3 políticas reemplazadas,
RLS intacta, cero DML, rollback con advertencia y PRE exacto, writers cableado,
superficie limitada al dominio.

## 4. Manifiestos

- `build-migrations-replay.mjs --check` → **MATCH — 259 migraciones incluidas**.
- `check-writers` → **OK** (122 guardProtected + 74 isolationProtected + 169 exceptions).

## 5. Gates locales adicionales

- Sintaxis ESM verificada (`bun build --no-bundle`).
- Escaneo de secretos en el diff (github_pat_, sb_secret_, sbp_, sb_publishable_,
  eyJhbGciOi, contraseñas): **0 coincidencias** (verificado antes del PR).
- El resto de gates (TypeScript, ESLint, suite completa, E2E Aislado, Security CI Gate,
  Test Coverage, Vercel Preview) corren en CI sobre el PR; sus resultados definitivos
  se documentan en el cuerpo del PR y en el worklog (el sandbox local de 4 GB no completa
  tsc/build/vitest del árbol completo — limitación documentada en F3).
