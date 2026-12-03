# WORKLOG 04122026 — Arquitectura · Inventario Incremento 2 (ADNEGOCIO-ARCH-INVENTORY-PILOT-002)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-002/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md`.

## Estado de la misión (actualizar en cada cierre de sesión)

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — InventoryView Visibility Gateway Migration |
| SHA inicial de `main` | `e6637c1f95256c6ebcff828415b4bc71b0511036` (merge PR #1781, verificado 2026-12-04) |
| PRs previos fusionados | #1780 (postcss, merge `604942d7b`), #1781 (gateway inventario inc. 1, merge `e6637c1f9`) |
| Rama de trabajo | `feat/inventario-visibility-gateway-20261204` |
| Fase actual | Fase A→B (diagnóstico redactado, implementación en curso) |
| Certificación previa | 7.367 tests aprobados · AST 400 puntos / 132 archivos |

## Contexto técnico esencial (lo que la siguiente sesión necesita saber)

1. **Puerta de datos de referencia:** `src/server/inventario/` (contracts.ts + http.ts +
   service.ts, patrón VALIDAR→AUTORIZAR→EJECUTAR→DEVOLVER, cliente JWT del usuario,
   `assertStoreAccess` con `canViewStore`, errores `ERR_*` estables). Rutas:
   `/api/inventory/stock/**` (7 operaciones de lectura del incremento 1).
2. **Alcance del incremento 2 (esta misión):** eliminar de la interfaz de InventoryView
   (a) los 6 updates directos de visibilidad sobre `products`
   (`visible_en_tienda`, `price_visible`, `stock_visible`, `on_promotion` — single ×4 +
   bulk ×2, en `src/components/views/terminal/views/inventory/InventoryView.tsx`
   líneas ~579-875), (b) la inserción de `audit_logs` con cliente ADMIN desde el
   navegador (`getSupabaseAdminSafe` import dinámico), y (c) las 2 lecturas directas de
   `useProductFCStatus.ts` (`product_cost_sheets` + `store_cost_templates`).
3. **Semántica de autorización vigente (NO cambiar):** RLS `products_tenant_update`
   (tenant + is_admin() O membresía activa de la tienda del producto). Cualquier
   miembro activo de la tienda puede togglear visibilidad hoy — la puerta replica esa
   población vía `canViewStore` y RLS queda como barrera final. NO introducir
   `canManageStore` (restringiría reglas de negocio).
4. **Auditoría:** solo el toggle single de `visible_en_tienda` audita hoy
   (`product_visibility_on/off`, metadata {product_name, visible}). La auditoría migra
   al servidor (patrón `auditSafe`/auditService de recepciones — cliente admin
   LEGÍTIMO solo server-side). Bulk de `visible_en_tienda` pasa a auditar por producto
   (mejora de trazabilidad documentada; los otros 3 flags siguen sin auditar — paridad).
5. **Fuera de alcance explícito:** ajustes de inventario (`useAdjustStock` →
   incremento 003), editor de productos (EditProductModal/useUpdateProduct/
   catalogService — dominio Catálogo), recepciones (useRegisterReception).
6. **Métricas AST esperadas:** InventoryView 5 puntos → 0; useProductFCStatus 3
   puntos → 0. Allowlist: prune oficial de las entradas retiradas.
7. **Riesgos conocidos heredados:** evaluador PostCSS de Turbopack en Vercel
   (reintento vía API si falla); gate CP-BRA-001 exige sección de reglas de negocio en
   el cuerpo del PR; workflows degradados (`branches: ain...]` — no tocar).
8. **Entorno:** bun 1.3.14 exacto; PM2 `costpro` en :3000 (health `/api/health`);
   .env principal restaurado al cierre; E2E SOLO contra CostproE2E
   (ref lguovmvrozxgssupkwpf) con swap `.env.e2e-run` y guard net-zero.
   Credenciales: usar el prompt de inicio del propietario (nunca commitearlas).

## Bitácora de sesiones

### 2026-12-04 (sesión 1 — esta sesión)
- Verificado `main` @ `e6637c1f9`; PRs #1780/#1781 fusionados; docs de PILOT-001 leídos.
- Diagnóstico PILOT-002 completado (matriz por operación en
  `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-002/DIAGNOSTICO.md`).
- [En curso] Implementación del incremento 2. Ver WORKLOG canónico para el detalle.
