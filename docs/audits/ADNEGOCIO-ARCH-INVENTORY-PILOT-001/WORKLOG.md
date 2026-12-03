# WORKLOG — ADNEGOCIO-PR-INTEGRATION-AND-ARCH-INVENTORY-PILOT-001

**Sesión:** 2026-12-03 (UTC) · **Base inicial:** `main` @ `a8c6d74e4` · **Agente:** sesión autónoma autorizada por el propietario.

---

## ETAPA A — Integración de PRs pendientes

### Estado inicial real (recuperado de GitHub, no de informes)

| PR | Estado al inicio | HEAD | mergeable |
|---|---|---|---|
| #1778 (contrato seguridad `sync_product_stock`) | **closed/merged** (ya integrado antes de esta sesión) | `45866177` | — |
| #1779 (acta migración `20261202000000`) | **closed/merged** (ya integrado antes de esta sesión) | `b110b75e9` | — |
| #1780 (postcss.config.mjs export directo) | **open**, conflictos (`dirty`) | `8c155096e` (base `35e16e614`) | NO |

- Merges preexistentes verificados: #1778 → `9cf5b0532`; #1779 → `a8c6d74e4` (main).
- Checks de `main` @ `a8c6d74e4`: CI/Security/Unit verdes + Vercel production success ×2 (dpl_DzSTbTv1, dpl_BZyPp8CX, 14:42Z).

### Resolución de PR #1780 — cronología verificada

1. **Diagnóstico del conflicto:** único archivo en conflicto `postcss.config.mjs`; el código funcional era IDÉNTICO entre la rama del PR y main (el fix ya estaba en main vía commit espejo `b110b75e9`, fusionado con #1779); solo diferían los bloques de comentarios.
2. **Merge de main dentro de la rama** (commit `713aca524`, estrategia segura que preserva el HEAD certificado `8c155096e` con checks verdes): conflicto resuelto conservando la documentación canónica del PR. Árbol resultante vs main: solo comentarios de postcss.config.mjs.
3. **Fallo Vercel del head `713aca524`** (dpl_BQqaVUnH, 15:35Z): crash del evaluador PostCSS de Turbopack a ~54 s de compilación (deadline elapsed, vercel/next.js #97292) — el MISMO árbol funcional ya había compilado READY en producción (dpl_BZyPp8CX).
4. **Alineación byte a byte con main** (commit `7b98cd3c9`): árbol del PR idéntico al árbol certificado de main; documentación canónica permanece en el cuerpo del PR y el historial.
5. **Segundo fallo Vercel** (dpl_3wTMCEu1, 15:47Z): mismo crash marginal — el fallo es NO determinista al margen del deadline (evidencia comparada: builds exitosos 14:24–14:42 compilando 51–57 s; fallos a los ~54 s).
6. **Reintento vía API de Vercel** (deployment `dpl_4VvScyQR` del MISMO SHA `7b98cd3c9`): **READY** — compiló en 51 s y volteó el commit status a success.
7. **Fallo del gate CP-BRA-001 en el run de `pull_request`** (los runs del head original `8c155096e` eran `workflow_dispatch` — la anomalía de GitHub documentada en el propio ci.yml — y no evaluaban el cuerpo del PR): resuelto actualizando el cuerpo del PR con la sección «Reglas de negocio afectadas (CP-BRA-001)» + clasificación Testing de la plantilla; re-run del workflow con el mismo SHA.
8. **Head `7b98cd3c9` todo verde:** TypeCheck+Lint+Unit+Build ✓, Security Audit ✓, Unit & Integration ✓, E2E Aislado ✓, Vercel ✓. Los gates SQL/security-gate NO se disparan legítimamente (filtros por rutas; el diff solo toca postcss.config.mjs).

### Merge y certificación

- **PR #1780 fusionado:** merge SHA **`604942d7b673ebdde087b7622f379965ae650a02`** (método merge commit, el habitual del repo).
- **Nuevo HEAD de main:** `604942d7b`.
- **Checks post-merge en main:** Security Audit ✓, TypeCheck+Lint+Unit+Build ✓, Unit & Integration ✓.
- **Vercel Production:** deployment `dpl_ABKajs38RJS3kpj8aRhHTsPADs5o` del merge `604942d7b` → **READY** (16:10Z).

### Cierre de #1779 y #1778 (verificación de lo ya fusionado)

- **#1779:** conservaba íntegra el acta y evidencia de la migración productiva `20261202000000` (audit-evidence/ADNEGOCIO-INV-INTEGRITY-PRODUCTION-MIGRATION-001/); el commit espejo de PostCSS (`b110b75e9`) no introdujo divergencias (árbol idéntico al certificado); checks del head verificados en su momento; merge `a8c6d74e4`.
- **#1778:** regeneración del `contract-surface.sql` correspondiente al estado productivo certificado; excepción `sync_product_stock/0` retirada (verificado en el árbol actual); checks verdes; merge `9cf5b0532`.

---

## ETAPA B — Piloto de arquitectura Inventario (ADNEGOCIO-ARCH-INVENTORY-PILOT-001)

### Diagnóstico (fase 1 — completada)

- Documento: `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-001/DIAGNOSTICO.md`.
- Línea base AST medida (no histórica): **415 puntos / 138 archivos** globales; dominio Inventario **22 archivos / 91 ocurrencias** en 6 subdominios (A lecturas 10 archivos; B ajustes 4; C vales 4; D solicitudes 2; E transferencias 1; F residuos Recepciones/catálogo 3).
- 15 tablas y 17 RPC implicadas; dependencias compartidas mapeadas (catálogo maestro, SyncEngine/offline, docs legales sc204/208/212/213/216, saldo-posterior/kardexPeriod).
- Matriz de operaciones con origen → destino propuesto, riesgo y pruebas (§6 del diagnóstico).

### Diseño e implementación (fase 2–3, incremento 1 — completado)

- **Puerta:** `src/server/inventario/` (contracts.ts 152 líneas, http.ts 39, service.ts 470) — 7 operaciones de LECTURA, cadena VALIDAR→AUTORIZAR→EJECUTAR (JWT+RLS)→DEVOLVER, sin cliente privilegiado, sin HTTP en el servicio.
- **Rutas:** `/api/inventory/stock/{products, products/search, movements, kardex, product-ledger, movement-counts, export}`.
- **UI migrada:** useInventory (lecturas), useKardex, useStockMovements, useProductKardex, useMovementCounts, StockHistoryView, stock-export. QueryKeys/validación/invalidaciones intactas.
- **Métricas AST:** línea base 415→**400** puntos; 138→**132** archivos; allowlist 581→**563** (prune oficial). 6 archivos sin deuda.
- **Tests:** 21 nuevos (inventario-gateway.test.ts) + suite completa **2212 archivos / 7367 tests verdes, 0 fallos**; tsc limpio; ESLint limpio; gates locales ci-gate-ui-supabase (detector 78/78) y ci-gate-ts-checks PASSED.
- **PR #1781:** `feat/inventario-data-gateway-20261203` @ `448acd7e6` → main. Checks al momento de este registro: TypeScript Security ✓, UI Supabase Direct Access Gate ✓, Allowlist Review ✓, Security Audit ✓; TypeCheck+Lint+Unit+Build, E2E Aislado y Unit & Integration en curso.

### Deuda restante del dominio (orden recomendado, §7 del diagnóstico)

1. Incremento 2: toggles de visibilidad de productos en `InventoryView` (escrituras + auditoría admin desde la UI).
2. Incremento 3: ajustes de inventario (InventoryAdjustmentsView + physical_inventory) — incluye borrador atómico server-side (hoy 2 INSERT desde el navegador).
3. Incremento 4: vales de salida.
4. Incremento 5: solicitudes de materiales (elimina la RPC dinámica).
5. Incremento 6: transferencias (transfer-service).
6. Misión separada: residuos de Recepciones/catálogo (useReceptionState, SupplierSelector, ReceptionExpressMode) + mutaciones restantes de useInventory (register_reception → puerta Recepciones; perform_inventory_adjustment → incremento 3).

---

## Riesgos identificados (vigentes)

- **Evaluador PostCSS de Turbopack (vercel/next.js #97292):** la fragilidad del deadline SIGUE presente en Next 16.4.5 incluso con el export directo (margen ~54 s). Mitigación actual: reintento del deployment del mismo SHA vía API. Los previews pueden fallar de forma no determinista bajo carga de iad1; producción ha compilado consistentemente (51–57 s).
- **Gate CP-BRA-001:** exige la sección de reglas en el cuerpo del PR en eventos `pull_request` (los `workflow_dispatch` no la evalúan). Todo PR nuevo debe incluirla.
- **Workflow triggers degradados:** `branches: ain, master, develop]` (YAML corrupto heredado) en ci.yml/security-gate.yml — los eventos push a main no disparan esos workflows de forma fiable; los runs en main provienen mayormente del canal pull_request. No se tocó en esta misión (fuera de alcance); conviene reparación explícita del propietario.

## Próxima acción concreta

1. Verificar los checks restantes del PR #1781 (TypeCheck+Lint+Unit+Build, E2E Aislado, Unit & Integration) y el Preview de Vercel; si el preview falla por el margen del evaluador PostCSS, reintento vía API del mismo SHA (mecanismo validado en esta sesión).
2. Con todo verde, fusionar #1781 y verificar el deployment de producción del nuevo main.
3. Continuar con el incremento 2 (visibilidad de productos) siguiendo el diagnóstico.
