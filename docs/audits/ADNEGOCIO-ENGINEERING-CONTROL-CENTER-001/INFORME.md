# ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Informe de la misión

**Fecha:** 2026-12-23 · **Rama:** `feat/salud-centro-control-20261223` · **Base:** `origin/main`
`1e243c206` (merge PR #1900, verificado con fetch autenticado antes de empezar).
**Objetivo:** transformar `Inicio → SISTEMA → Salud` en el **Centro de Control de Ingeniería
y Observatorio de Salud del producto**.

---

## 1. Qué se entregó

| Pieza | Descripción | Evidencia |
|---|---|---|
| Read model tipado | `scripts/quality/generate-control-center-readmodel.mjs` → `knowledge/control-center/readmodel.json` (determinista, fail-closed) + contrato Zod `src/lib/control-center/schema.ts` | SHA idéntico en dos ejecuciones; test de contrato 8/8 |
| API | `/api/intelligence` sirve `controlCenter` validado + `controlCenterStatus`; retirados `docsList`/`docsSummary`/`knowledgeGraph`/`?include=graph` | batería API 18/18 |
| UI 4 pestañas | RESUMEN (antes Panorama) · MAPA (5 capas) · HALLAZGOS (OI + riesgos) · ROADMAP (panel + simulador) | capturas 01-08 |
| Pestañas eliminadas | Conocimiento y Documentación (+ grafo y visores asociados) | test 1: exactamente 4 pestañas |
| Vocabulario estricto | Escalera PR abierto ≠ fusionado ≠ desplegado ≠ migración aplicada ≠ verificado en producción; 4 puertas de evidencia por misión | capturas 04/05 + tests 6/5 |
| Métricas honestas | `value: null` → «Baseline pendiente»; toda métrica cita clase de evidencia y fuente | captura 02 + test 7 |
| Simulador de solo lectura | Condiciones del dictamen → predicción del veredicto y cierres previstos, sin mutaciones ni red | captura 05 + tests 7/8 |
| Tokens de diseño | `--signal-*` (#00FF66 y variantes) en `src/styles/tokens.css` (SSoT) para puntos/bordes/fondos | capturas light+dark |

## 2. Arquitectura de datos (solo lectura, sin secrets)

- Los documentos canónicos (`docs/governance/*.md`, ROADMAP maestro, risk-register.json,
  view-registry.json, system_architecture.json) son la **única fuente**; el generador los
  proyecta en build/mantenimiento a una instantánea estática versionada.
- El cliente NO recibe secrets: la vista consume `/api/intelligence` (admin-only) y el read
  model solo contiene información documental pública del repositorio.
- Sin migraciones; sin escrituras a BD de producción; sin ejecución de Actions (R-38).

## 3. Evidencia de verificación

| Nivel | Batería | Resultado |
|---|---|---|
| E1 código | `tsc -p tsconfig.mision-control-center.json --noEmit` | EXIT 0 |
| E1 código | `eslint` (10 archivos tocados) | 0 errores (6 avisos clase preexistente) |
| E3 suite | `health-view-redesign.test.tsx` (contrato UI reescrito) | 9/9 |
| E3 suite | `intelligence-route-honest-health.test.ts` | 18/18 |
| E3 suite | `useHealthData-refresh-semantics.test.tsx` | 8/8 |
| E3 suite | `control-center-readmodel.test.ts` (nueva: contrato+det. real vs disco+reconciliación+puertas+simulador) | 8/8 |
| E3 suite | Colaterales navegación/hub | 263/263 |
| E2 navegador | Capturas del producto real (light/dark/móvil), login real contra BD aislada | 8/8 PNG |
| Higiene | `data-hygiene-guard` sobre la BD aislada tras las capturas | PASS — net delta = 0 |

### Capturas (evidencia/)

| Archivo | Contenido |
|---|---|
| `01-resumen-escritorio-light.png` | Resumen: comprobaciones en vivo + dictamen READY WITH CONDITIONS |
| `02-mapa-escritorio-light.png` | Mapa de 5 capas con métricas citadas (incl. «Baseline pendiente») |
| `03-hallazgos-escritorio-light.png` | Registro OPEN-ITEMS priorizado + registro de riesgos v2.36 |
| `04-roadmap-escritorio-light.png` | Vocabulario de estados + panel maestro + puertas de evidencia |
| `05-simulador-condiciones-light.png` | Simulador con la condición 1 activa (1/5, cierre previsto OI-001) |
| `06-resumen-escritorio-dark.png` | Resumen en tema oscuro |
| `07-roadmap-escritorio-dark.png` | Roadmap en tema oscuro |
| `08-resumen-movil-390-light.png` | Resumen en 390px (móvil) |

Metodología de captura: servidor local (`pm2`) con entorno **aislado** (CostproE2E),
usuario admin dedicado provisionado y eliminado con el RPC canónico (`e2e_hard_delete_user`),
login real por la UI, navegación real Inicio → SISTEMA → Salud, tema conmutado como lo hace
next-themes (clase `.dark` en `<html>`). Producción **intacta** (regla: producción no es
banco de pruebas; el endpoint solo ejecuta un head-count de solo lectura cuando el
propietario abre la vista).

## 4. Notas operativas

- El generador es fail-closed: si un documento canónico cambia de formato (p. ej. una tabla
  nueva), aborta con error en vez de adivinar. Regenerar:
  `node scripts/quality/generate-control-center-readmodel.mjs` (la batería del read model
  verifica el determinismo contra disco en cada corrida).
- `persistSession:false` del cliente Supabase hace que la sesión no sobreviva recargas
  completas: las verificaciones E2E de esta vista deben navegar dentro de la app (como hizo
  el guion de capturas) o re-autenticar.
- La misión NO altera documentos canónicos (la próxima misión documental que los cambie
  debe regenerar el read model en el mismo commit para mantener la fotografía coherente).
