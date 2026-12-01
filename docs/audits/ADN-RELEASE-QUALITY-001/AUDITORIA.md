# ADN-RELEASE-QUALITY-001 — Auditoría integral del Landing + reparación CI del PR #1766

Fecha: 2026-12-01 · Rama: `feat/landing-enhanced-ambient-20261201` · PR: #1766
Misión: reparar el CI del PR hasta verde + auditoría de calidad (visual, funcional,
técnica y comercial) del Landing de ADNegocio con corrección de hallazgos en el
mismo PR.

---

## A. Reparación del CI (FASE 1)

### Historia de ejecuciones

| Commit | Run CI | Resultado | Causa raíz |
|---|---|---|---|
| `21c5fd6` (head original) | 46527255767 | ❌ failure | Gate **CP-BRA-001 «declaración del PR»**: el cuerpo del PR no contenía la sección obligatoria `## Reglas de negocio afectadas (CP-BRA-001)` de la plantilla (tenía la declaración inline en negrita). Build y Bundle gate quedaron **skipped** (sin evaluar). |
| `21c5fd6` (re-run tras corregir el cuerpo) | re-run del mismo run | ❌ failure | **Unit tests**: 2 tests fallidos — `product-comparison-view` y `sales-dashboard-periods`. |
| `62a48e3` (fix tests) | 46656154441 | ✅ **success** | — (todos los steps verdes, incluidos Build y Bundle gate que estaban sin evaluar) |
| `a240a3e` (fix pricing) | ver sección E | en curso al redactar | — |

### Clasificación de los fallos (con demostración)

1. **CP-BRA-001 declaración** — Categoría **D** (procedimiento de CI): el cuerpo del
   PR declaraba `NINGUNA` en formato inline en vez de usar la sección de la
   plantilla. El diff del PR (verificado con `scripts/ci-gate-business-rules.js`)
   no toca ningún dominio crítico del manifiesto → con la sección presente +
   `NINGUNA` justificada el gate pasa. Fix: cuerpo del PR reestructurado según
   `.github/pull_request_template.md` (Resumen / Testing / Reglas / Checklist),
   conservando toda la evidencia de la misión anterior.
2. **2 tests dependientes del calendario** — Categoría **B/D (preexistente en
   main, demostrado)**: se ejecutó la suite sobre **main puro** (`89e22540b`,
   worktree sin el PR) el 2026-12-01 y fallaron exactamente los mismos 2 tests:
   - `src/__tests__/lib/sales-dashboard-periods.test.ts:70` — esperaba
     `` `${now.getUTCFullYear()}-11-01` `` (mes **hardcodeado**; solo pasa en
     noviembre).
   - `src/__tests__/components/product-comparison-view.test.tsx:113` — esperaba
     `2026-10-01` cuando el componente calcula el header con el **reloj real**
     (`monthToDateWindow()` → `resolvePeriodWindow('this_month')`).
   La primera corrida CI (2026-11-30 22:32 UTC) pasó; el re-run (2026-12-01
   12:42 UTC) reventó por el cambio de mes. El diff del PR no toca ninguno de
   los dos archivos.
   **Fix sin debilitar aserciones** (patrón del repo `toFake:['Date']`): reloj
   congelado a 2026-11-15 en ambos tests → las mismas expectativas originales
   ahora son deterministas para cualquier fecha. Suite local: 21/21 ✓.

### Resultado final (commit `62a48e3`)

Los **5 checks obligatorios en verde** y PR **mergeable (`clean`)**:

```
- TypeCheck + Lint + Unit Tests + Build  → success (CP-BRA-001 ✓ · Build ✓ · Bundle gate ✓)
- Unit & Integration Tests               → success
- Security Audit                         → success
- E2E Aislado (project)                  → success
- Vercel Preview Comments                → success
```

La corrida del 2026-12-01 12:42 UTC sobre la suite completa sirvió además como
validación íntegra de los unit tests contra la fecha actual (solo fallaron los
2 tests corregidos).

---

## B. Auditoría del Landing (FASE 2-6) — matriz de hallazgos

Metodología: capturas comparables (mismos viewports/condiciones), navegación
real por los 5 capítulos del modo cine y por el flujo móvil, sondas DOM
(`elementFromPoint`, estilos computados), revisión de código y del HTML SSR.

| Área | Estado inicial | Hallazgo | Acción realizada | Estado final |
|---|---|---|---|---|
| **Hero (1ª presentación)** | Limpio: identidad + mensaje monumental + 3D protagonista + buscador ⌘K + CTAs reales. Banner de cookies cubre el buscador en la primera visita (comportamiento conforme de consentimiento) | Propuesta de valor clara («MENOS MALABARES. MÁS negocio.» + subtítulo que nombra el problema: inventario, ventas, costos, documentos → un solo sistema). Acceso por «Acceder» y CTA «Entrar a la plataforma» | Ninguna requerida — estructura correcta (misión ADN-ENHANCED-AMBIENT-001); banner verificable y cerrable | ✅ Sin cambios; verificado cierre por ratón y teclado |
| **Buscador (⌘K)** | Paleta completa: navegación por capítulos, acciones (login/demo/contacto), ayuda, hints de teclado | Ninguno — foco visible, ESC, jerarquía correcta | Ninguna | ✅ |
| **Modelo 3D landing** | Protagonista, encuadre correcto, sin solapamientos tras descartar cookies | Carga: `dynamic(ssr:false)` + chunk three.js compartido (DATA-PERF-002); modelo procedural (0 KB de assets .glb); móvil <768px sin canvas (alternativa ligera) | Ninguna | ✅ |
| **2ª presentación (N.01–N.04 + caminos)** | Capítulo 1 tras el hero; testids/hrefs/handlers intactos | Transición `sweep` del cine desplaza brevemente el chrome fijo a mitad de animación (~1 s) — efecto cohesivo del barrido, se asienta correcto | Documentado como P3 (no corregido: forma parte del lenguaje cinematográfico; header top=0 verificado en reposo y a +250 ms) | ✅ Nota documentada |
| **Capítulo 2 · Plataforma** | Editorial «Todo lo que tu negocio necesita. Nada que no necesite.» + MultiStoreVisual + narrativa | Ninguno | Ninguna | ✅ |
| **Capítulo 3 · Funcionalidades** | 9 capacidades numeradas (finanzas, ventas, inventario, compras, terceros, fichas Res. 148/2023, multitienda, reportes, auditoría) | Ninguno | Ninguna | ✅ |
| **Capítulo 4 · Precios** | **2 tarjetas con badge «RECOMENDADO»** (Gratis y Multi-Tienda) + estilo premium amber muerto por comparación `'Multitienda'` ≠ `'Multi-Tienda'` | Anti-patrón de conversión (P2) + código muerto | `popular` solo en Gratis; comparación corregida en `PricingSection.tsx` y `SceneContent.tsx` → 1 badge verde + Multi-Tienda con identidad amber real | ✅ Corregido (ver capturas antes/después) |
| **Capítulo 5 · Ayuda + cierre** | FAQ con tabs+búsqueda+acordeón, Novedades (Gaceta), CTA final compacto | Ninguno | Ninguna | ✅ |
| **Footer** | Columnas Producto/Empresa/Legal + señales de confianza + copyright | Verificación de enlaces: los 11 enlaces abren modales con contenido real (545–1063 caracteres); legales `/privacy` y `/terms` responden 200; «Cookies» reabre preferencias | Ninguna | ✅ Sin enlaces muertos |
| **Conversión** | Caminos claros en cada etapa (gratis → entrar → demo), precios con CTA «CREAR MI CUENTA GRATIS» y WhatsApp | Doble «RECOMENDADO» diluía la recomendación | Corregido (ver Precios) | ✅ Jerarquía única |
| **Móvil** | Flujo nativo correcto, sin scroll horizontal (M4.3 ✓), buscador visible, drawer ok | FAB de WhatsApp solapa el buscador del hero en 390px (P2 menor) | **No corregido en esta misión** — riesgo de tocar el layout del FAB (mismo punto de anclaje en dashboard); documentado para siguiente iteración | ⚠️ Documentado |
| **Rendimiento** | TTFB local dev 115 ms (no representativo de producción); Build + Bundle gate en CI verdes | N/A en sandbox: métricas CWV de producción no medibles desde aquí | Estrategia 3D verificada en código: chunk compartido, ssr:false, modelo procedural, umbral móvil | ✅ Verificado por gates de CI |
| **Accesibilidad** | Landmarks y roles correctos; foco visible en paleta y modal; banner cerrable por teclado (Tab+Enter ✓); `prefers-reduced-motion` respetado en cine (fallback flujo) y en el banner | Placeholder del FAQ de baja legibilidad (P3, sin corrección en esta misión) | Ninguna | ✅ |
| **SEO** | title/description/canonical/OG/Twitter correctos; `lang="es"`; robots+sitemap 200; 2 H1 (el 2º en `<noscript>`, fallback intencional) | Ninguno bloqueante | Ninguna | ✅ |
| **Dashboard (FASE 3)** | Luces globales: exactamente 2 halos, estáticos (sin animation/transition/filter), posición invariante al navegar/scroll, detrás del contenido; presentes en Estados Financieros (alcance GLOBAL, no solo Dashboard); dark+performance y light+enhanced sin luces (sin fuga a Light); móvil con luces CSS sin canvas; tarjetas `rgba(26,26,26,0.86)` solo dark+enhanced (§3: 7/7 PASS) | Ninguno — la condición `dark+enhanced` es correcta: las luces pertenecen a la identidad del modo Enhanced sobre tema oscuro (el 3D del Dashboard conserva su requisito propio) | Ninguna | ✅ Verificado |
| **Login/acceso** | Modal completo (correo, Google, recuperación, registro); login real funcional (usado en todas las sondas); cierre conserva el scroll (L1.5 ✓) | Ninguno | Ninguna | ✅ |

### Consola de JavaScript

0 errores de página en todas las navegaciones auditadas (landing desktop, móvil,
capítulos, dashboard en 4 estados, modales). Los eventos de data-layer
preexistentes (`get_products_for_pos`, RPC con `Failed to fetch` bajo estrés)
están filtrados por criterio del propio repo.

---

## C. Verificación del sistema Enhanced (FASE 3) — resumen de evidencia

- `node scripts/adn-enhanced-ambient-verificacion-ui.mjs` (misión anterior,
  re-ejecutado en esta sesión): **§1 landing 9/9 · §2 luces 11/11 · §4 móvil 5/5**.
- §3 dashboard: 7/7 PASS en ejecución aislada; en la corrida completa del
  script falló por timing de carga de datos del entorno (el script continúa
  aunque el marcador `dashboard-ready` no llegue) — sin evidencia de regresión:
  mismas aserciones pasan en aislado y los estados capturados confirman la UI.
- Capturas en `capturas/`: matriz dark+enhanced / dark+performance /
  light+enhanced / móvil + alcance global de las luces en Estados Financieros.

---

## D. Decisiones y límites de la auditoría

1. **No se eliminó funcionalidad ni contenido**; el único cambio visual es la
   jerarquía de badges en Precios (P2 con justificación de conversión).
2. P3 documentados y NO corregidos en esta misión (fuera de alcance mínimo):
   - Chrome fijo se desplaza brevemente durante el `sweep` del cine (~1 s).
   - FAB WhatsApp solapa el buscador del hero móvil (390px).
   - Placeholder del FAQ con contraste bajo.
   - `og:image` es el logo (una imagen social dedicada mejoraría el sharing).
3. Métricas CWV de producción: **no afirmadas** — el sandbox solo expone el
   servidor dev local. Recomendación: medir en el deployment Vercel con
   Lighthouse/PageSpeed (el Bundle gate y el build de CI ya protegen los
   límites de bundle).

---

## E. Estado final del PR #1766

- Commits de esta misión sobre el PR: `62a48e3` (tests) · `a240a3e` (pricing) —
  mismos PR, misma rama, sin PRs paralelos.
- CI objetivo alcanzado en `62a48e3` (5/5 checks verde, mergeable clean) y
  re-ejecución automática sobre `a240a3e` tras el push del fix de precios.
- El PR queda **listo para integración**; el merge corresponde al propietario
  cuando lo estime (ningún check fallido pendiente atribuible al PR).
