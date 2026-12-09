# PILOT-010 — Recepciones FIX-04 + Plantillas FC + Preferencias + Reportes (último incremento planificado de gateways)

## Resumen

Último incremento del programa ADNegocio bajo el principio **«cada dominio, una sola puerta de datos»**. Se retiran las **23 escrituras directas del navegador** del alcance (A: 5 · B: 12 · C: 2 · D: 4) y se centralizan en puertas server-side con contratos Zod `.strict()`, identidad SIEMPRE de la sesión, RLS como segunda barrera y auditoría server-side.

| Línea | Dominio | Puerta oficial | Escrituras retiradas |
|---|---|---|---:|
| A | Recepciones FIX-04 | `POST /api/inventory/receptions` (RPC transaccional) + `POST /api/inventory/receptions/import-resolve` | 5 |
| B | Plantillas FC + vistas | `/api/cost-sheet-templates/**` (7 rutas) + `/api/analytics-views` | 12 |
| C | Preferencias usuario | `PUT /api/user/preferences` | 2 |
| D | Reportes | `/api/reports/definitions` (POST/DELETE) + `/definitions/schedule` (PATCH) + `/api/reports/runs` (POST) | 4 |

## Migración (1)

- **`20261209000000_pilot010_register_reception_fix04_price.sql`** — FIX-04 transaccional: items con `update_price` actualizan `products.price` (guard de tienda + auditoría `RECEPTION_FIX04_PRICE_UPDATED` por producto + metadata `price_updated_products`) **DENTRO de la transacción de `register_reception`**. Firma, gates y ACL de 20261128120000 intactos. Aplicada y verificada en CostproE2E (aplicada a producción en esta rama conforme al patrón CP-INFRA-019/§11g + re-certificación de contract-surface).
- La migración de política DELETE `20261209000100` resultó **INNECESARIA** (hallazgo D2): `report_definitions` ya tiene la política FOR ALL «Reports unified» (owner OR miembro de tienda) que cubre DELETE — probe empírica E2E: propietario INSERT 201 → DELETE 204. Cero DDL especulativo.

## Reglas CP-BRA-001 reales y afectadas

Ninguna regla del manifiesto cambia: la misión reutiliza políticas existentes (misma autoridad). Las reglas de seguimiento tocadas: `register_reception` (extensión FIX-04 estrictamente aditiva y transaccional), `resolve_reception_import_rows` (invocada ahora server-side, definición byte-exacta intacta).

## Riesgos y pruebas obligatorias

- **Atomicidad FIX-04** (riesgo principal): certificado con batería E2E A1-A5 **38/38 PASS net-zero** — rollback total demostrado con fallo inducido DENTRO de la transacción (precios, auditorías, recepciones y líneas == baseline tras el fallo).
- **Aislamiento multitienda/usuario**: A4 (product_id ajeno → `ERR_PRODUCT_NOT_IN_STORE`, precio B intacto) + B/C/D batteries (22/22, 11/11, 16/16 PASS net-zero).
- **Offline**: `/api/sync/batch` pasa `p_items` verbatim — flag `update_price` fluye; probado (A5.4-A5.8).
- **Vía online del hook**: `useRegisterReception` pasó de RPC directa a la puerta (misma ruta del SyncEngine).
- **Identidad**: `p_user_id`/`created_by`/`executed_by`/`user_id` forjados → ignorados (servidor fija la sesión) o 400 `.strict()` — probado en las 4 baterías.

## Verificación (locales, sandbox)

- tsc completo 0 · eslint 0 (warnings = main) · vitest **7870+ pass** (7 fallos: 5 corregidos por la misión — tests de contrato actualizados a las puertas + uuidLoose CP-SEC-019; 2+1 preexistentes A/B-confirmados contra main con el mismo entorno).
- Gates: TS-checks ✅ · CP-INFRA-020 ✅ · CP-BRA-001 ✅ · audit-gate ✅ · BOLA ✅ · SEC-003 ✅ · check-writers ✅ (baterías declaradas isolationProtected) · UI Supabase Gate ✅ (prune 387→362) · replay manifest ✅ (FIX-04 posición 253, MATCH).
- Baterías E2E aisladas: FIX-04 38/38 · Línea B 22/22 · Línea C 11/11 · Línea D 16/16 — todas net-zero.
- `security-contract-test-static`: el BODY_DRIFT de `register_reception` se resuelve en esta rama (aplicación productiva gobernada + contract-surface re-certificado — mismo patrón que PILOT-009 `dcf8e2a65`).
- Build: se certifica en el CI de este PR (el sandbox sufre OOM del cgroup en build; comando idéntico).

## Métricas

| Métrica | Base | Final |
|---|---:|---:|
| Puntos AST UI Supabase | 297 | **293** |
| Archivos del gate | 109 | **108** |
| Allowlist countPoints | 387 | **362** |
| Escrituras directas del alcance | 23 | **0** |

Zonas congeladas intactas: B-8, PILOT-009 (`/api/transfers/**`, `/api/parties/**`, `/api/transactions/[id]/taxes`, migraciones `20261208*`), PTxxx (147 ERRCODE sin tocar).

## Evidencia

- Expediente: `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-010/` (DIAGNOSTICO + WORKLOG).
- Worklog raíz: `worklog/08122026-arquitectura-009.md` (checkpoints A/B/C/D + sesión de recuperación).
- Evidencias E2E: `scripts/e2e/pilot010-{fix04,lineb,linec,lined}-battery-evidence.json`.
