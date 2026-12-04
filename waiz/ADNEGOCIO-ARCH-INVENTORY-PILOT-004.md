# ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — Vales de Salida Server-Side Gateway

> Documento de continuidad en `waiz/` (copia de lectura rápida; el expediente canónico
> vive en `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-004/`). Actualizado: 2026-12-04 (sesión 3 —
> recuperación y cierre del PR #1787: causa raíz E2E-INV-008 = divergencia tzdata
> Chromium 159/Postgres 17.11 sobre America/Havana, ventana 04:00–05:00 UTC; fix =
> reloj controlado −65 min; 116/116 + net-zero; fusión autorizada del propietario).

## Qué se hizo

Migración del subdominio **Vales de Salida** a la puerta de datos del dominio Inventario
(`src/server/inventario/`), cuarto incremento de la transformación arquitectónica
(PILOT-001 lecturas → PILOT-002 visibilidad → PILOT-003 ajustes → **PILOT-004 vales**).

- **7 operaciones server-side** (VALIDAR → AUTORIZAR → EJECUTAR → DEVOLVER):
  listValeSalidas, confirmValeSalida, voidValeSalida, listValeMovements,
  listValeProductionOrders, listValeProductionOrderItems, getValeStock.
- **7 rutas API delgadas**: `/api/inventory/stock/vales` (GET),
  `/confirm`, `/void` (POST), `/movements`, `/production-orders`,
  `/production-orders/[id]/items` (GET), `/stock` (POST).
- **4 consumidores UI migrados** a `apiFetch`/React Query: ValesSalidaView,
  ValeSalidaCreateModal, ValeSalidaDetalleModal, pos/ValeSalidaPanel — cero acceso
  Supabase directo residual.
- **RPCs existentes NO reimplementadas**: `confirm_vale_salida`/`void_vale_salida`
  conservan su semántica transaccional (FOR UPDATE, guards, auditoría en la misma
  transacción); la puerta las invoca con JWT del usuario (actor `auth.uid()`).
- **Sin migraciones SQL nuevas**.

## Métricas clave

| Métrica | Antes | Después |
|---|---|---|
| Puntos AST | 384 | **371** (−13 = el subdominio) |
| Archivos AST | 129 | **125** |
| Allowlist | 540 | **526** (prune oficial) |

## Evidencias de prueba (base exclusiva CostproE2E)

- Gateway unit: **107/107** (27 nuevos).
- Components: **143 archivos / 1.359 aprobados + 5 skipped, 0 fallos** (los 5 tests
  pendientes arreglados; revelaron un defecto real del hook `useMovimientosVale` —
  corregido en el componente, no con mocks).
- E2E `inventory-integrity`: **28/28** (401×7, 400, 403, confirmación idempotente 409
  sin dobles efectos, anulación sin stock, aislamiento multi-tienda, paginación,
  embeds, movimientos exactos).
- E2E smoke set del filtro CI: **90/90** + guardrail **net-zero PASS**.
- Gates: TS 0 errores · ESLint 0 errores · AST PASSED · CP-BRA-001 PASS · SEC-TS
  PASSED · Security contract OK · BOLA OK · **Writers Gate OK** (scripts de PILOT-003
  declarados `guardProtected` con guard real).
- Build local: OOM del sandbox (preexistente, demostrado idéntico en main@8c75ca8) —
  CI/Vercel autoritativo.

## Rama y PR

- Rama: `feat/inventario-vales-salida-gateway-20261204`.
- HEAD del PR: **`6d3813172`**.
- PR hacia main: ABIERTO, **sin fusionar** (decisión del propietario).

## Migración PILOT-003 aplicada a producción (acción separada, autorizada)

`20261204150000_pilot003_create_inventory_adjustment_draft.sql` — aplicada a
producción con autorización explícita del propietario (2026-12-04): pre-verificación
read-only → Management API HTTP 201 → post-verificación SECURITY INVOKER + guards +
ACL → RPC visible por PostgREST. Cero datos productivos escritos. Evidencia completa:
`docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-004/DIAGNOSTICO.md` §7.

## Para la siguiente sesión

- Leer PRIMERO: `worklog/04122026-arquitectura-003.md` y este archivo.
- Pendiente del propietario: revisión del PR + checks CI del HEAD `6d3813172`.
- No comenzar PILOT-005 sin instrucciones explícitas.
- Deuda restante del dominio (fuera de alcance): `useProducts`/`get_products_for_pos`
  (Catálogo/POS) y consumidores de la allowlist (526 entradas).
