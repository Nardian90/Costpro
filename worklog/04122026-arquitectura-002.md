# WORKLOG 04122026 — Arquitectura · Inventario Incremento 3 (ADNEGOCIO-ARCH-INVENTORY-PILOT-003)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-003/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (este es el segundo del día — sufijo `-002`).

## Estado de la misión: CERRADA Y FUSIONADA ✔

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — Inventory Adjustments Server-Side Atomic Gateway |
| SHA inicial de `main` | `37cd0576f` (merge PR #1783) |
| **SHA final de `main`** | **`d1f370099737eda317b507d3cb13032fdc8d27a9`** |
| PR creado | **#1785** (`feat/inventario-ajustes-atomic-gateway-20261204`) |
| Merge SHA del PR | `d1f370099` (método merge commit) |
| HEAD certificado pre-merge | `9dc29b906` — 10/10 checks verdes + E2E aislado SUCCESS (106 tests, 0 fallos) + Vercel Preview READY |
| Checks post-merge en main | 8/8 success |
| Vercel Production | READY (`d1f370099`) |
| Métricas AST | 392→**384** puntos · 130→**129** archivos · allowlist 550→**540** |
| Suite local | **7.565 tests aprobados / 0 fallos** (por directorios; la suite completa en un proceso excede la memoria del sandbox — CI es autoritativo) |
| Migraciones SQL | **UNA incluida y aplicada SOLO al proyecto E2E aislado** (`20261204150000` — RPC SECURITY INVOKER). **PRODUCCIÓN: PENDIENTE de aplicar por el propietario** (misión §7 prohíbe DDL en prod sin autorización explícita) |

## Resumen técnico esencial (lo que la siguiente sesión necesita saber)

1. **Qué se migró**: las escrituras del flujo de ajustes → Gateway
   `src/server/inventario/` + rutas `/api/inventory/stock/adjustments[/confirm|void|quick|
   /products/search]`. Crear borrador: RPC transaccional `create_inventory_adjustment_draft`
   (SECURITY INVOKER — fin del doble INSERT del navegador). Confirmar/anular/quick:
   las RPC existentes (`confirm_inventory_adjustment` INV-005, `void_inventory_adjustment`,
   `perform_inventory_adjustment`) invocadas con JWT de usuario (barrera final intacta).
   Lecturas de la vista (listado + búsqueda) también por la puerta. UI sin acceso Supabase:
   InventoryAdjustmentsView, PhysicalInventoryDetail (confirm), useAdjustStock.
2. **Actor real**: siempre `auth.uid()` server-side. Para `perform_inventory_adjustment` la
   firma EXIGE `p_user_id` — la puerta lo toma de la SESIÓN (omitirlo rompe la resolución
   de overloads: evidencia CI 47203315558; la RPC usa auth.uid() para callers
   authenticated desde v2_12_9 — mismo actor efectivo).
3. **Plan A descartado con evidencia**: el insert anidado PostgREST NO es viable en este
   esquema (PGRST no reconoce la relación de anidación — «Could not find the
   'inventory_adjustment_items' column» en la corrida 47203315558). Plan B: la RPC.
4. **Ventana de despliegue**: mientras `20261204150000` no esté en PRODUCCIÓN, la puerta
   degrada al patrón Recepciones (secuencia + DELETE compensatorio) SOLO si la RPC no
   existe (PGRST202), con registro `ADJUSTMENT_DRAFT_RPC_MISSING_FALLBACK`. El E2E aislado
   corre SIEMPRE la unidad transaccional. **ACCIÓN PENDIENTE DEL PROPIETARIO: aplicar el
   SQL a producción** (un archivo additivo, sin datos).
5. **Hallazgo de fixtures E2E**: `createTestStore` reuse ALTERNA piloto A/B por llamada —
   un bloque que consuma un slot desplaza la paridad de TODOS los specs posteriores
   (POS-007 dejó de ejercitar cross-store: 200 en vez de 400). El bloque PILOT-003 usa el
   piloto A capturado por el describe 1 (0 slots) + limpieza por id. Si añades specs con
   createTestStore al archivo, verifica la paridad.
6. **Deuda PILOT-002 cerrada**: `seedProduct` (session.fixture) ahora siembra
   `tenant_id: getRunTenantId()` (modo legacy sin tenant → como antes).
7. **Entorno E2E aislado inestable HOY en corridas completas**: `main@7f6cf1f5a` falló
   17/96 (run 47217257865) con productos del run desapareciendo a mitad de corrida —
   INDEPENDIENTE de esta misión (mi rama: 105/106 en el peor caso y SUCCESS en el head
   final). REQUIERE INVESTIGACIÓN PROPIA antes de certificar corridas completas.
8. **Key E2E REST local sigue rotada** (401) — el apilador local funciona vía Management
   API (`SUPABASE_ACCESS_TOKEN` del prompt) — usado para aplicar la migración al
   proyecto aislado (replay 245/245, evidencia en `audit-evidence/INFRA-011/remote/`).
9. **Riesgos heredados**: PostCSS/Turbopack previews no deterministas; workflows con
   triggers degradados (pendiente del propietario); gate CP-BRA-001 exige IDs válidos
   (este PR declaró INV-005, TEN-001, DOC-005, CAT-001).
10. **Próximo incremento**: `ADNEGOCIO-ARCH-INVENTORY-PILOT-004` — **Vales de salida**
    (ValesSalidaView: listado + RPCs confirm/void; ValeSalidaCreateModal lecturas).
    No adelantar solicitudes de materiales ni transferencias.

## Bitácora de sesiones

### 2026-12-04 (sesión 1 — misión completa)
- Fase A: estado real verificado (main @ 37cd0576f; PRs #1782/#1783 merged; AST 392/130).
  Flujo completo de ajustes diagnosticado (UI→RPC→BD; transiciones V2.11; CHECK de status).
- Fases B+C: 6 operaciones nuevas en `src/server/inventario/` + 5 rutas API; UI migrada
  (AdjustmentsView / PI-Detail / useAdjustStock sin Supabase directo). Plan A (insert
  anidado) descartado con evidencia CI; plan B (RPC SECURITY INVOKER) implementado.
- Fase E: migración `20261204150000` aplicada SOLO al proyecto E2E aislado vía apilador
  (replay 245/245). Producción sin tocar (pendiente de autorización).
- Fase D: +35 unit del gateway (80/80), +10 E2E en el filtro CI; suite local 7.565/0.
  Tres iteraciones E2E: (1) 8 fallos → diagnóstico; (2) 2 fallos (mecanismos RPC
  corregidos + bugs de test); (3) 1 fallo → hallazgo de paridad reuse A/B → fix.
- Fases G+H: HEAD `9dc29b906` 10/10 checks + E2E aislado SUCCESS + Preview READY →
  merge `d1f370099` → post-merge 8/8 + Vercel Production READY → AST 384/129 PASSED.
- Documentación: DIAGNOSTICO.md + WORKLOG.md canónicos; este worklog raíz.
