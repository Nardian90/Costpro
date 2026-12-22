# Worklog — 2026-12-23 · ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001

**Misión:** transformar la vista `Inicio → SISTEMA → Salud` en el **Centro de Control de
Ingeniería y Observatorio de Salud del producto**: arquitectura de cuatro pestañas
(RESUMEN · MAPA · HALLAZGOS · ROADMAP), read model tipado generado en build desde los
documentos canónicos, vocabulario estricto de estados con cuatro puertas de evidencia y
simulación de escenarios de solo lectura.
**Rama:** `feat/salud-centro-control-20261223` desde `origin/main` `1e243c206` (merge PR #1900,
verificado en vivo por fetch autenticado con URL efímera antes de crear la rama).
**Autorización:** ninguna §11g — 0 migraciones, 0 escrituras a producción, 0 ejecuciones de
Actions (R-38: cuota agotada; tampoco se disparó ningún workflow manual). Cambios de UI/API
read-only + artefacto documental versionado.
**Seguridad:** sin secrets ni service_role en cliente; el read model es proyección de docs
públicos del repo; `/api/intelligence` sigue siendo admin-only con cliente admin SOLO
server-side.

---

## Fase 0 — Preflight (no suponer nada)

- `origin/main` real = **`1e243c206`** (merge PR #1900 de la misión documental 001/002):
  verificado con fetch autenticado (URL efímera, PAT nunca en `.git/config`) ANTES de crear
  la rama. Base esperada por el encargo: **coincide exactamente**.
- Checkout principal local estaba en `fix/arch-r36-branch-protection` (R-36) con ~8.021
  archivos con cambio de MODO de archivo (ruido de permisos 100644→100755, 0 inserciones/0
  borrados). Tratamiento: `git config core.fileMode false` + NO tocar esa rama (sus commits ya
  están en main); rama de la misión creada limpia desde `origin/main` (árbol de trabajo limpio).
- PM2/reactivación del entorno: `.env` de la sección 4 del prompt restaurado (setup-env.py,
  sin imprimir secretos), `bun install --frozen-lockfile` OK, `pm2 start ecosystem.config.js`
  → health 200. Réplica `.env.txt` regenerada (gitignored, verificado con `git check-ignore`).

## Fase 1 — Read model tipado (determinista, contrato Zod)

- **`scripts/quality/generate-control-center-readmodel.mjs`** — generador determinista
  (fail-closed) que proyecta los canónicos a `knowledge/control-center/readmodel.json`
  (instantánea estática versionada, 58 KB):
  PRODUCT-STATUS (escala + demostrado), OPEN-ITEMS (vista ejecutiva + tabla priorizada con
  reconciliación de totales), PRODUCT-READINESS (dictamen + 10 dimensiones + 5 condiciones),
  QUALITY-BASELINE (gates + métricas), ROADMAP §0/§2 (vocabulario + panel maestro de 33
  misiones), risk-register.json (39 riesgos), view-registry.json (56 vistas),
  system_architecture.json (725 componentes).
  Determinismo verificado: dos ejecuciones → SHA-256 idéntico
  (`171de9807cbed177799a14041288cd04cc69114a813615a18b88ae1ab498a779`); sin reloj ni red.
- **`src/lib/control-center/schema.ts`** — contrato Zod completo (schemaVersion 1): estados
  del roadmap (vocabulario exclusivo de ROADMAP §0), 4 puertas de evidencia
  (`mergedInMain`/`deployedReady`/`migration`/`verifiedInProd`), métricas con `value: null`
  = «Baseline pendiente», 5 capas del mapa, condiciones del dictamen.
- **`src/lib/control-center/scenario.ts`** — funciones puras de presentación y simulación:
  escalera de evidencia explícita (PR abierto ≠ fusionado ≠ desplegado ≠ migrado ≠ verificado),
  `evidenceComplete` (las 4 puertas cubiertas o no hay evidencia completa), `predictScenario`
  (predicción del dictamen con las 5 condiciones hipotéticas, con descargo de honestidad).

## Fase 2 — API `/api/intelligence` (contrato evolucionado)

- Se AÑADE `controlCenter` (read model leído de `knowledge/control-center/readmodel.json` +
  validación Zod server-side) y `controlCenterStatus` (`ok|missing|invalid`). Fail-closed:
  artefacto ausente o inválido → `null` y las pestañas documentales declaran «No disponible»
  (sin datos parciales ni supuestos).
- Se RETIRA el contrato de las pestañas eliminadas: `docsList`, `docsSummary`,
  `knowledgeGraph` y `?include=graph` (el handler ya no usa `NextRequest`).
- `contentSummary` se acota a lo que sirve la vista (componentes/capas/appViews, sin campos
  del grafo). OpenAPI (`src/lib/api-docs/openapi-spec.ts`) actualizado en consecuencia.

## Fase 3 — UI del centro de control (4 pestañas)

- **HealthLayout**: cabecera «Centro de Control de Ingeniería» con estado comprobado N/M +
  fotografía documental + alertas honestas (hereda FASE A-D 2026-10-24); pestañas
  **Resumen · Mapa · Hallazgos · Roadmap**.
- **ResumenTab** (antes Panorama): comprobaciones en vivo + tarjetas de dictamen/pendientes
  del read model + «No disponible en esta vista» (RAM/CPU/historial) conservado.
- **MapTab** (nuevo): mapa del producto en **5 capas** (Superficie pública → Producto →
  API y contratos → Datos y seguridad → Gobernanza e ingeniería), cada métrica con su clase
  de evidencia y fuente; «Baseline pendiente» cuando no hay medición (ej. suite completa).
- **FindingsTab** (nuevo): resumen ejecutivo de OPEN-ITEMS (P0-P3, espera del propietario
  6 decisiones + 4 acciones), lectura honesta, tabla priorizada con filtro de solo lectura,
  estado del registro de riesgos (v2.36: 23 VERIFIED · 12 OPEN · 3 SOLVED · 1 ACCEPTED) y cola
  de riesgos abiertos.
- **RoadmapTab** (nuevo): vocabulario EXCLUSIVO con conteos, escalera de evidencia explícita
  («≠»), panel de 33 misiones con puertas de evidencia expandibles por misión, y
  **simulador de condiciones de SOLO LECTURA** (toggle de las 5 condiciones del dictamen →
  predicción del veredicto + ítems que cerraría, con descargo «predecir no es verificar»;
  sin llamadas de red ni persistencia — estado en memoria).
- **Eliminados** (pestañas Conocimiento/Documentación + grafo): `KnowledgeTab.tsx`,
  `DocumentationTab.tsx`, `GraphViewer.tsx`, `GraphViewerLazy.tsx`, `MarkdownViewer.tsx`,
  `OverviewTab.tsx` (sustituido por ResumenTab) y `StatusBadge.tsx` (quedó huérfano;
  los otros usos de ese nombre son componentes locales de otras vistas).
- **useHealthData**: sin grafo ni `docsList`; `controlCenter`/`controlCenterStatus` en el
  contrato. Semántica de refresco (FASE D) intacta.
- Tokens de señal añadidos al SSoT `src/styles/tokens.css` (`--signal-ok: #00FF66` etc.,
  con variantes bg/border); el TEXTO sigue usando colores semánticos del tema (contraste
  light+dark). Navegación (`navigation-definition.ts`) y `viewRegistry.ts` actualizados con
  la identidad del centro de control.

## Fase 4 — Verificación (evidencias etiquetadas)

- **E1 (código):** `bunx tsc -p tsconfig.mision-control-center.json --noEmit` → **EXIT 0**
  (config de misión con alcance acotado, patrón de `docs/audits/configs-tsc-misiones/`;
  el tsc completo hace OOM en este sandbox — limitación documentada en QUALITY-BASELINE §3).
- **E1 (lint):** `eslint` sobre los 10 archivos tocados → **0 errores** (6 warnings de la
  clase preexistente «button crudo» — la misma que ya tenía el archivo original).
- **E3 (suite):** Vitest **44/44 PASS** en las 4 baterías de la zona:
  `health-view-redesign` (9, contrato de UI reescrito para la misión),
  `intelligence-route-honest-health` (18, con fixtures del read model ok/missing/invalid),
  `useHealthData-refresh-semantics` (8, grafo retirado),
  `control-center-readmodel` (NUEVA, 8: contrato Zod + determinismo real contra disco +
  reconciliación de cifras con OPEN-ITEMS + reglas de puertas + métricas honestas +
  simulador). Colaterales: navegación/hub **263/263 PASS**.
- **E2 (navegador):** capturas del producto real en `docs/audits/ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001/evidencia/`
  (8 PNG: 4 pestañas light + simulador + 2 dark + móvil 390px) — login REAL por la UI con
  usuario admin dedicado en la **BD aislada CostproE2E** (producción intacta), navegación
  real Inicio → SISTEMA → Salud, tema claro/oscuro verificado por distribución de píxeles
  (82%/87%) y esperas de contenido específicas por pestaña.
- **Higiene de la BD aislada:** usuario dedicado provisionado (auth + membresía + tienda
  activa, patrón r06-ui-visual-matrix sobre la tienda «CAPTURAS E2E Store») y eliminado con
  el mecanismo canónico `RPC e2e_hard_delete_user` → `data-hygiene-guard`: **PASS — net delta = 0**.
  (Nota operativa: el cliente Supabase usa `persistSession:false` — la sesión vive en memoria
  y las verificaciones con recarga total no aplican; la navegación fue por la app real.)
- **Sin Actions:** ningún workflow disparado (ni manual ni por push — el push va al final y
  los checks del PR correrán solos; R-38 sigue abierto para OI-001).

## Fase 5 — Entrega

- Commit único en `feat/salud-centro-control-20261223` (estilo conventional, español).
- Escaneo de secretos sobre el diff completo antes del push (github_pat_, sb_secret_, sbp_,
  sb_publishable_, eyJhbGciOi, contraseñas): 0 coincidencias.
- PR con: qué cambia, evidencias (44/44 + tsc + lint + 8 capturas + delta 0), notas de
  seguridad, sección «Reglas de negocio afectadas (CP-BRA-001)» (ninguna — 0 fórmulas/0
  writers/0 migraciones), decisiones técnicas y documentación del vocabulario/puertas.
- Servidor local dejado con el `.env` PRINCIPAL activo (health 200 verificado).

## Decisiones técnicas documentadas (resumen; detalle en el PR)

1. **Read model como instantánea versionada** (patrón `knowledge/` existente) en vez de
   parsear Markdown en runtime: determinismo auditable, validación Zod server-side, y el
   cliente no paga el parseo. El generador es fail-closed (aborta ante formatos nuevos).
2. **Puertas de evidencia derivadas del estado canónico** (reglas documentadas en el
   generador): solo `COMPLETADA_VERIFICADA_PROD` cubre las 4 puertas; un «no declarado»
   nunca cuenta como cubierto; las misiones con «0 migraciones» marcan `no_aplica`.
3. **Predicción ≠ evidencia**: el simulador prevé cierres (OI-001…) y el veredicto
   transitorio, con descargo permanente; no muta nada y no consulta red.
4. **Fail-closed documental**: sin artefacto → «No disponible», nunca datos parciales.
5. **Tokens de señal** (#00FF66) para puntos/bordes/fondos tenues; texto con colores
   semánticos del tema (contraste light+dark garantizado).
