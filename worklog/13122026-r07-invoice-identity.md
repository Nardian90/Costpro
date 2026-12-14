# Worklog — 13/12/2026 — ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001

**Misión:** corregir la identidad de facturas por proveedor según decisión expresa del
propietario: **la identidad única de una factura es tienda + proveedor + número de factura
normalizado**. La regla aplica a TODOS los caminos de creación de recepciones; las dos
recepciones históricas FAC-0009 NO se tocan. Precondición para F5.
**Rama:** `fix/r07-supplier-invoice-identity-20261213` (worktree independiente desde
`main` `c869a2814ec546405e44062d79ea34fad294c0a1` — verificado vigente contra GitHub).
**Reglas:** diagnóstico antes de código; migración correctiva idempotente sin editar
historia ni tocar datos; pruebas reales SOLO en la BD aislada CostproE2E; producción
READ-ONLY; §11g para la aplicación productiva (NO ejecutada en esta misión).

## FASE 0 — Preflight

- `main` real GitHub = `c869a281` (Merge PR #1830, rebaseline F5). Único PR abierto ajeno:
  #1833 (diagnóstico responsive, otra misión — no se toca). Worklogs R-07/F4/F5 leídos.
- El checkout principal vive en `fix/arch-r36-branch-protection` (otra misión) — intocado;
  trabajo en worktree propio `r07-work`.
- Leídos: `20260807000014` (B1), `20261208120000` (R-07), `20261209000000` (PILOT-010),
  `service.ts`, `error-classification.ts`, `/api/sync/batch`, catálogo de reglas,
  registro de riesgos MD+JSON, PRODUCTION-PREFLIGHT de F5.

## FASE 1 — Diagnóstico de identidad del proveedor (producción READ-ONLY)

- `receipts` NO tiene `supplier_id` ni FK al maestro; el vínculo con `suppliers` es por
  NOMBRE (selector UI). Columnas: `supplier`, `supplier_code/address/phone/tax_id`
  (snapshots FASE 4 del clasificador, 2026-11-05, nulables).
- Cobertura real (109 receipts con factura): nombre **109/109 = 100%**; `supplier_code`
  15/109 = 14% (con placeholders «—»); `supplier_tax_id` 10/109 = 9% → los snapshot
  fiscales/código NO son fiables como clave (85% sin cobertura histórica) y NO se usan
  como identidad primaria. Prohibido fusionar proveedores por similitud aproximada.
- `suppliers` maestro: UNIQUE solo por `(master_party_id, store_id)`; 0 nombres
  duplicados por tienda bajo normalización; 82/99 receipts de la tienda del conflicto
  ni siquiera están en el maestro (nombres snapshot de carga inicial) — el nombre del
  receipts ES la identidad real disponible.
- **Decisión técnica:** identidad del proveedor = `normalize_supplier_key(supplier)`
  (trim → colapso de espacios internos → mayúsculas; misma familia conservadora de
  R-07/R-16: sin plegar acentos ni eliminar puntuación — «Juan Carlos» ≠ «JuanCarlos»
  siguen siendo claves distintas). Filas con proveedor vacío quedan fuera del índice
  (identidad indeterminada; 0 en producción; B2 exige supplier en el camino RPC).
- Par histórico FAC-0009 (tienda `5e6fe821…`): `FAC-0009` de **Tienda Pueblo** +
  `Fac-0009` de **Juan Carlos** — misma clave normalizada de factura, proveedores
  distintos. Bajo la regla nueva ambas son legítimas.
- Verificado en vivo: **0 conflictos** bajo la clave final (tienda + proveedor
  normalizado + factura normalizada); 0 filas fuera del predicado del índice.

## FASE 2 — Diseño y supersede §11g

- Restricciones que bloqueaban la regla: B1 `idx_receipts_store_reference_doc` (exacta
  por tienda, VIVA en producción) + R-07 `idx_receipts_store_invoice_normalized`
  (normalizada por tienda, viva en E2E/stream, pendiente §11g) — ambas ignoran al
  proveedor; el guard de `20261208120000` agrupa sin proveedor y abortaría sobre
  FAC-0009. `receipts_store_document_number_unique` (consecutivo interno) es otra
  columna y se conserva.
- **Mecanismo §11g de supersede (documentado, sin editar historia):** la histórica
  `20261208120000` se conserva VERBATIM en el stream (integridad del replay E2E, fila
  252); su aplicación productiva NO se ejecuta literalmente — la CORRECTIVA
  `20261213120000` provee toda la funcionalidad de forma autónoma. La fila §11g del
  ledger registrará la correctiva con nota de supersede (plan F5 §7.4-6). Verificado:
  `ledger-sync-check.mjs` NO tiene sonda de efectos para `20261208120000` → sin falsos
  `PENDIENTE_DE_REGISTRAR`.

## FASE 3 — Implementación

- **`supabase/migrations/20261213120000_receipts_supplier_invoice_identity_correction.sql`**
  (posición 264 del manifiesto regenerado): (1) `normalize_invoice_key` re-definida
  (CREADA en producción, CREATE OR REPLACE idempotente en E2E) + (2) nueva
  `normalize_supplier_key` — ambas IMMUTABLE PARALLEL SAFE; (3) guard fail-closed
  `ERR_SUPPLIER_INVOICE_NORMALIZED_CONFLICTS` (grupos por tienda+proveedor+factura
  normalizados, lista ejemplos, no silencia); (4) RETIRA B1 y el índice R-07;
  (5) crea `idx_receipts_store_supplier_invoice_normalized` UNIQUE
  `(store_id, normalize_supplier_key(supplier), normalize_invoice_key(reference_doc))`
  WHERE factura y proveedor no vacíos (identidad determinable); (6) re-emisión de
  `register_reception` BYTE A BYTE del cuerpo vigente `20261209000000` (PILOT-010)
  con diff ÚNICO en el bloque `ERR_INVOICE_DUPLICATE` (compara proveedor y factura
  NORMALIZADOS; mensaje accionable que cita al proveedor; código funcional y HTTP 409
  conservados) + ACL espejo + COMMENT; (7) verificación interna fail-closed
  (`ERR_SUPPLIER_INVOICE_IDENTITY_VERIFY`). Cero DML de datos; autorización CP-BRA-R06,
  WAC, movimientos, FIX-04 e inventario intactos (verificado por diff byte a byte).
- `src/server/recepciones/service.ts`: regex de mapeo 23505→`ERR_INVOICE_DUPLICATE` 409
  extendida al nuevo nombre de índice (genérica `duplicate key|unique constraint`
  conservada). `receive_against_po` y `/api/sync/batch` delegan en `register_reception`
  — cubiertos sin cambios. UI no aplica (no hay dedup cliente).
- Clasificación sync intacta: `ERR_INVOICE_DUPLICATE` ∈ BUSINESS_CODES (error de
  negocio NO reintentable) — verificado por tests existentes.
- Sonda R-07 del escáner actualizada a la identidad con proveedor (correctiva presente
  + índice final + IMMUTABLE + precheck).

## FASE 4 — Batería REAL en CostproE2E: **31/31 PASS**

`scripts/e2e/r07-supplier-invoice-battery-e2e.mjs` (guard `assert-isolated-db`,
Management API, evidencia `docs/audits/ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001/evidence/battery-e2e.json`):

- PRE fail-closed (B1+R-07 vivos, sin correctiva) → aplicación de la migración REAL →
  POST 7/7 (índices viejos fuera, final presente, funciones IMMUTABLE, precheck
  consciente, firma /11 única).
- **Histórico:** par FAC-0009 (Tienda Pueblo `FAC-0009` + Juan Carlos `Fac-0009`,
  misma tienda) registrado AMBOS (el bug ya no bloquea); snapshot antes/después de TODA
  la batería: **byte a byte intacto**.
- **Matriz (BEGIN…ROLLBACK):** M1 exacta repetida → `ERR_INVOICE_DUPLICATE` · M2
  mayúsculas → rechazada · M3 espacios → rechazada · M4 proveedor distinto mismo
  número → PERMITIDA · M5 misma factura proveedor distinta… corrige: mismo proveedor
  factura distinta → PERMITIDA · M6 otra tienda mismo proveedor+número → PERMITIDA ·
  M7 grafía del mismo proveedor (`TIENDA   PUEBLO`) → rechazada (misma clave
  normalizada) · M8a PostgREST directo (authenticated, RLS) duplicado → 23505 · M8b
  proveedor distinto → PERMITIDA · M9 mensaje accionable que cita proveedor y factura.
- **Atomicidad:** registro con ítem 2 inválido → `ERR_PRODUCT_NOT_IN_STORE` con cero
  filas parciales (cabecera/ítems/movimientos/auditoría = 0).
- **Concurrencia:** dos `register_reception` paralelos misma tienda+proveedor+factura →
  exactamente UNA persiste; la perdedora falla por unicidad (23505 del índice).
- **Idempotencia:** re-aplicación sin error. **Rollback:** DOWN documentado restaura
  el PRE exacto (B1+R-07+RPC 20261209000000) y re-aplicación final endurece. **NET-ZERO:**
  filas del experimento eliminadas, delta 0 (+ `data-hygiene-guard` PASS net delta = 0).
- Clasificación offline/sync cubierta por unitarios: `sync-error-classification` +
  `sync-batch-classification` (`ERR_INVOICE_DUPLICATE` negocio no reintentable).

## FASE 5 — Gates y trazabilidad

- Vitest: contrato de migración **11/11** + suites adyacentes **966/966**
  (migrations+sync) + **871/871** (recepciones/API). TypeScript 0 errores; ESLint 0
  errores en archivos del PR.
- `risk-scan.mjs --strict`: verde (13 sondas; R-07 verde con la nueva identidad).
  `check-writers`: OK (batería declarada isolationProtected). `build-migrations-replay
  --check`: **MATCH 264** (evidencia commit actualizada).
- `verify-e2e-fidelity.mjs`: CI **3/3** + FULL **7/7** (divergencias declaradas:
  correctiva R-07 `normalize_supplier_key` + cuerpo `register_reception`; y las
  preexistentes de R-16/R-19 del hallazgo §4 de F5, ahora con razón documentada).
- Registro de riesgos: R-07 → **IN_REVIEW** (MD + JSON mismo commit, v2.12); PUR-002
  reescrita con la regla aprobada; METRICS.json con bloque de la correctiva;
  PRODUCTION-PREFLIGHT.md de F5 actualizado (§1/§3/§5/§7.0/§7.1-A2/§7.4/§7.5).
- Escaneo de secretos del diff: 0 coincidencias reales (patrones estándar del escáner:
  token GitHub, claves Supabase publishable/secret/access, prefijos JWT, credenciales
  de BD y token Vercel).

## Pendiente / siguiente

- PR propio con la plantilla + sección de reglas de negocio (PUR-002, PUR-001 intacta);
  fusión por merge commit con `expected_head_sha` bajo la puerta autorizada del
  encargo (pruebas aisladas verdes, R-36 SUCCESS, CI SUCCESS, Vercel READY, diff
  acotado, §11g sin violación).
- Tras fusión: R-07 pasa a SOLVED en PR documental de cierre; VERIFIED solo tras la
  aplicación §11g de la correctiva (paso A2 del plan F5). **No se ejecuta ningún DDL,
  DML ni migración en producción en esta misión.**
