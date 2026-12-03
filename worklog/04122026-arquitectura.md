# WORKLOG 04122026 — Arquitectura · Inventario Incremento 2 (ADNEGOCIO-ARCH-INVENTORY-PILOT-002)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-002/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md`.

## Estado de la misión: CERRADA Y FUSIONADA ✔

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — InventoryView Visibility Gateway Migration |
| SHA inicial de `main` | `e6637c1f95256c6ebcff828415b4bc71b0511036` (merge PR #1781) |
| **SHA final de `main`** | **`1daa42e5b9f54f960d6c3f0fda4a91f25c07b172`** |
| PR creado | **#1782** (`feat/inventario-visibility-gateway-20261204`) |
| Merge SHA del PR | `1daa42e5b9f54f960d6c3f0fda4a91f25c07b172` (método merge commit) |
| HEAD certificado pre-merge | `c532435ae` — 8/8 checks verdes + E2E aislado 96/96 + Vercel Preview READY |
| Checks post-merge en main | 6/6 success |
| Vercel Production | READY (`dpl_919mKGFfsFRi`, sha `1daa42e5b`) |
| Métricas AST | 400→**392** puntos · 132→**130** archivos · allowlist 563→**550** |
| Migraciones SQL / producción | NINGUNA aplicada ni incluida |

## Resumen técnico esencial (lo que la siguiente sesión necesita saber)

1. **Qué se migró**: los 6 updates de visibilidad de InventoryView (single ×4 flags +
   bulk ×2) → `PATCH/POST /api/inventory/stock/products/visibility[/bulk]`; el insert de
   `audit_logs` con cliente admin desde el navegador (era código muerto: la service key
   no existe en el bundle → ahora audita el servidor con el actor de la sesión); y las 2
   lecturas de `useProductFCStatus` → `GET .../products/fc-data` + `GET .../cost-template`.
2. **Semántica preservada**: autorización con `canViewStore` (misma población que RLS
   `products_tenant_update`, sin estrechar), flags = operativos de la fila LOCAL por
   tienda (maestro intacto), queryKeys e invalidaciones intactos, UX intacta.
   Mejoras fail-closed documentadas: filtro id+store_id en el origen, 404 ERR_NOT_FOUND
   en vez de éxito silencioso, tope 500 bulk, rate limit en escrituras.
3. **Reglas CP-BRA-001 declaradas en el PR**: CAT-001, TEN-001 (preservadas), DOC-005
   (reforzada). El gate EXIGE IDs válidos del catálogo — texto sin IDs no pasa.
4. **Hallazgo E2E importante**: los fixtures sembraban productos con `tenant_id NULL`
   (service-role sin tenant) — RLS bloquea todo update de user-JWT sobre filas sin
   tenant. `run-env.ts/ensureRunProduct` YA está corregido (siembra con tenant del run);
   `session.fixture.ts/seedProduct` QUEDA PENDIENTE (ningún test actual lo necesita;
   el incremento 003 debe extender el fix si prueba updates de products con JWT).
5. **Próximo incremento**: `ADNEGOCIO-ARCH-INVENTORY-PILOT-003` — ajustes de inventario
   server-side atómicos (`useAdjustStock` → `perform_inventory_adjustment` RPC directa;
   `InventoryAdjustmentsView` hace 2 INSERT sin transacción). Leer
   `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-001/DIAGNOSTICO.md` §6 (matriz ajustes) y
   el WORKLOG de PILOT-002 (hallazgos tenant/fixtures).
6. **Riesgos heredados**: evaluador PostCSS de Turbopack en Vercel (previews no
   deterministas; reintento vía API); workflows con `branches: ain...]` degradados
   (pendiente del propietario); **key E2E local rotada** (`E2E_SUPABASE_SERVICE_ROLE_KEY`
   rechazada por el proyecto aislado — el E2E local queda bloqueado hasta que el
   propietario rote la credencial del prompt de sesión; CI usa sus propios secrets y no
   está afectado).
7. **Entorno**: bun 1.3.14 exacto; PM2 `costpro` en :3000 con el .env PRINCIPAL
   (health OK); E2E SOLO contra CostproE2E (lguovmvrozxgssupkwpf); nunca commitear
   credenciales (el diff del PR se escaneó: 0 coincidencias).

## Bitácora de sesiones

### 2026-12-04 (sesión 1 — misión completa)
- Fase A: estado real verificado (main @ e6637c1f9; PRs #1780/#1781 merged; AST 400/132).
  Diagnóstico PILOT-002 con matriz por operación (8 puntos AST en 2 archivos).
- Fases B+C: 4 operaciones nuevas en `src/server/inventario/` + 4 rutas API; UI migrada
  (InventoryView + useProductFCStatus sin acceso Supabase).
- Fase D: +22 unit, +11 E2E; suite local 7374/0 por directorios; gates AST/TS verdes;
  E2E local bloqueado por key rotada (CI lo validó: 96/96).
- Fase E: diff revisado (14 archivos de la misión, 0 secretos, 0 accesos nuevos).
- Fase F: PR #1782 → 2 fixes intermedios (TS2578; fixture tenant E2E) → HEAD c532435ae
  8/8 verde → merge `1daa42e5b` → post-merge 6/6 + Vercel Production READY.
- Documentación: DIAGNOSTICO.md + WORKLOG.md canónicos actualizados; este worklog raíz.
