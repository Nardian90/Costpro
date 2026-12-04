# WORKLOG 04122026 — Arquitectura · Inventario Incremento 4 (ADNEGOCIO-ARCH-INVENTORY-PILOT-004)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-004/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (tercero del día — sufijo `-003`).

## Estado de la misión: IMPLEMENTADA · PR ABIERTO SIN FUSIONAR ✔

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — Vales de Salida Server-Side Atomic Data Gateway |
| SHA inicial de `main` | `8c75ca80bfc0405730bf365e70a11118f14009e5` (merge PR #1786) |
| Rama | `feat/inventario-vales-salida-gateway-20261204` |
| **HEAD del PR** | **`6d3813172`** (fe595b8ea → 012d07d55 → 373f07ff3 → 6d3813172) |
| PR | creado hacia main — **SIN fusionar** (criterio de la misión) |
| Métricas AST | 384→**371** puntos · 129→**125** archivos · allowlist 540→**526** (prune oficial) |
| Gateway | 7 operaciones nuevas en `src/server/inventario/` + 7 rutas API delgadas `/api/inventory/stock/vales/**` |
| Consumidores migrados | 4 (ValesSalidaView, ValeSalidaCreateModal, ValeSalidaDetalleModal, pos/ValeSalidaPanel) — cero acceso Supabase residual |
| Migraciones SQL de la misión | **NINGUNA** (las RPC existentes cubren la semántica) |
| Migración PILOT-003 `20261204150000` en producción | **APLICADA esta sesión por autorización explícita** (acción separada, previa al PR — evidencia en el expediente y abajo) |

## Resumen técnico esencial (lo que la siguiente sesión necesita saber)

1. **Qué se migró**: el subdominio Vales de Salida completo al Gateway
   `src/server/inventario/`: listado documental con embeds exactos y paginación real,
   confirmación/anulación de vales «En Revisión» invocando las RPC existentes
   (`confirm_vale_salida`/`void_vale_salida` con su transacción y locks INTACTOS —
   `p_user_id: null`, actor `auth.uid()`), movimientos del vale, OTs activas + items
   (modal de creación y panel de Vender usan la MISMA operación), stock por lote.
2. **Invariantes preservadas**: numeración VS-NNNNNN-YYYY server-side, costos
   exclusivamente server-side (la RPC relee con lock), aislamiento multi-tienda
   (assertStoreAccess + loadValeState + RLS), idempotencia de confirmación (409
   ERR_NOT_PENDING sin dobles descuentos), anulación sin tocar stock, consumo de OT
   una sola vez, máquina de estados real (contempla `pending`), trazabilidad
   transaccional en las RPC.
3. **Defecto real corregido** (hallado por los tests pendientes): el hook
   `useMovimientosVale` usaba `storeId` como variable libre fuera de su firma —
   corregido en el componente (commit `6d3813172`); E2E re-certificado tras el fix.
4. **Los 5 tests de componentes** de la sesión anterior pasan: mocks actualizados al
   contrato del gateway (`{vales, hasMore}`, `{movements}`), aserciones async
   correctas, llamadas resueltas por URL+método (el listado también pasa por el mock
   — los índices antiguos apuntaban a la llamada equivocada).
5. **Writers Gate**: `scripts/check-pilot003-rpc.mjs` y `scripts/pilot003-apply-prod.mjs`
   quedan en `guardProtected` del manifest de escritores con el guard REAL
   (read-only/write) — check-writers OK.
6. **Build local OOM preexistente**: `bun run build` muere por SIGKILL en el sandbox
   (4GB) — demostrado IDÉNTICO en main@8c75ca8. El CI/Vercel del PR es autoritativo.
7. **E2E**: `inventory-integrity` 28/28 + smoke set completo del filtro CI 90/90 +
   guardrail net-zero PASS, todo re-certificado tras el fix del hook. Base exclusiva
   CostproE2E; CostproBD SOLO LECTURA.
8. **Pendiente del propietario**: revisión del PR (sin fusión automática) y los checks
   del CI en el HEAD `6d3813172`.

## Aplicación de la migración PILOT-003 a producción (2026-12-04, autorizada)

- Autorización explícita del propietario al inicio de la sesión 1.
- Pre-verificación read-only → aplicación vía Management API (HTTP 201 + NOTIFY pgrst
  reload 201) → post-verificación (SECURITY INVOKER, guards, ACL) → RPC visible por
  PostgREST (fail-closed ERR_UNAUTHENTICATED sin sesión).
- Cero datos productivos escritos: DDL aditivo de una función.
- El fallback PGRST202 del gateway de ajustes en producción DEJA de alcanzarse:
  la unidad transaccional RPC ya corre en producción.
- Scripts re-verificables y commiteados en el PR: `scripts/pilot003-apply-prod.mjs`
  (idempotente) y `scripts/check-pilot003-rpc.mjs` (probe read-only).

## Carpeta waiz/

`waiz/` contiene la documentación de continuidad de esta misión (copia del expediente
canónico para lectura rápida del propietario): `waiz/ADNEGOCIO-ARCH-INVENTORY-PILOT-004.md`.
