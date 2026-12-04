# MISIÓN LANDING EXPERIENCE FINAL POLISH 004 — Diagnóstico inicial

**Fecha:** 2026-12-04 · **Rama:** `feat/landing-experience-final-polish-004-20261204` · **Base:** `main` 8c75ca80

## 1. Contexto heredado

El landing ya disponía de un sistema de cinco capítulos con escenario
cinematográfico persistente (GSAP ScrollTrigger — misión ADN-006, PR #1658) y
una segunda presentación con los cuatro malabares + el selector «¿Qué quieres
hacer?» (ADN-ENHANCED-AMBIENT-001). El propietario reportó que la segunda
presentación «parece un segundo hero» y adjuntó una referencia visual de
acabado para el hero 3D.

## 2. Hallazgos de la auditoría (medidos, no supuestos)

### H1 — CRÍTICO: el modo cine nunca llegaba a ejecutarse en escritorio
- **Evidencia:** `console.warn` en runtime:
  `[landing] modo cine desactivado: la escena 1 desborda el escenario (Δy=53px) —
  cayendo al flujo nativo`, reproducido a 1366×768 y a 1366×640 CSS (antes del
  arreglo).
- **Causa:** la escena 1 del registro (PathsSection completa: apertura
  tipográfica + mesa de edición + tres filas de caminos + CTA de exploración)
  no cabía en 100svh en ninguna altura de escritorio habitual → la sonda de
  ajuste (`onContentOverflow`, CP-FIX-LANDING-RESPONSIVE) caía SIEMPRE a modo
  flujo en escritorio.
- **Consecuencia directa:** el propietario veía el modo flujo incluso en
  1440×900/1366×768: la segunda presentación se renderizaba como bloque
  completo de página (apertura monumental + tarjetas grandes) — exactamente el
  «segundo hero» reportado. El scrollytelling del PR #1658 quedaba muerto.
- **Resolución:** la reorganización de esta misión deja la escena 1 como
  ProblemSection compacta (sin selector de caminos) y la escena de caminos se
  convierte en la escena 12 (capítulo acceso). **El cine persiste: 17 escenas
  activas sin avisos de desborde (verificado en navegador).**

### H2 — El bloque «¿Qué quieres hacer?» con tres filas grandes dominaba la
segunda presentación (problema conceptual reportado por el propietario). Los
caminos se reubican en la escena 05 (`05 / EMPIEZA A EXPLORAR`), tras explicar
qué hace ADNegocio (escenas 02–04), con jerarquía visual inferior.

### H3 — Redundancia de denominaciones de acceso
Coexistían «Iniciar» (hero), «Acceder» (header) y «Entrar a ADNegocio»
(selector). La misión exige una única denominación: **Iniciar** en hero,
header y cierre.

### H4 — Elementos flotantes sin función real en el landing público
- El FAB «+» («Acciones rápidas») duplicaba CTAs comerciales (Plan Free / Ver
  Demo / Contactar) que ya viven en sus escenas → **retirado**.
- El widget de chat era **código muerto**: ningún control lo abría y sus
  respuestas eran placeholders → **retirado** junto con su plumbing
  (`showChat/chatInput/handleChatSend`).
- WhatsApp (contacto real wa.me/5353183215) se conserva **secundario**:
  tamaño reducido (w-10), tono más sobrio, tooltip con su función.

### H5 — Estado del hero antes de la misión
El NÚCLEO ADN flotaba sobre un fondo plano sin anclaje espacial (sin suelo,
sin horizonte, sin viñeta); la referencia de acabado pide plataforma
metálica con aros esmeralda y profundidad atmosférica. El contrato de la
misión: conservar el modelo 3D REAL (no sustituirlo por una imagen estática).

## 3. Contratos E2E verificados antes de tocar código

- `div.fixed.right-3 button` = exactamente **5** con aria-labels
  `['Inicio','Plataforma','Funcionalidades','Precios','Ayuda']`
  (e2e/landing-pager.spec.ts). **Se conservan** los 5 capítulos (ids y
  etiquetas intactos); las 7 presentaciones editoriales 00–06 se reparten
  dentro de los capítulos.
- `second-presentation-opening` + `#segunda-presentacion` (solo flujo),
  `hero-iniciar/hero-conocer`, `path-ficha-costo/path-costpro/path-demo` con
  los mismos handlers reales (enterFichaDeCosto / entrarACostpro / modal demo).
- Contrato fuente (landing-pager-contract.test.tsx): 5 `<ActStage`,
  `buildCinemaScenes`, `heroExitMv={heroExitMv}`, firma del hero sin
  re-animación, etc. Actualizado junto al refactor (ProblemSection /
  PathsAccessSection sustituyen a PathsSection).
- Índices de escena de los tests de paginador: cap 2→s1, cap 3→s10, cap 4→s11,
  cap 5→s13 (registro de 16 escenas) → actualizado a **cap 2→s2, cap 3→s6,
  cap 4→s12, cap 5→s15** (registro de 17 escenas).

## 4. Baseline de calidad antes del refactor

- Vitest completo: 7482 passed / 106 skipped / 0 failed (tras el refactor).
- ESLint: 0 errors / 1725 warnings (baseline del repo, sin errores).
- Escritorio 1366×768 en este entorno: el cine caía a flujo (H1) — capturas
  «antes» en `audit-evidence/landing-final-polish-004/antes/`.
