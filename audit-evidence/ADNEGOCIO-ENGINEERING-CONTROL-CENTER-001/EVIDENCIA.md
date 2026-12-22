# EVIDENCIA — ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001

Sesión de verificación visual y de contratos del centro de control de ingeniería.

## Entorno de la sesión

- **Base**: `main@1e243c2068` (merge PR #1900, verificado en vivo).
- **BD**: **CostproE2E aislada** (`lguovmvrozxgssupkwpf`), verificada con
  `verify-remote-e2e.mjs` → «Base aislada PREPARADA» (centinela true, REST 200).
  NINGUNA escritura a producción: el swap de entorno se hizo con `.env.e2e-run`
  y se restauró el `.env` principal al final (health 200 sobre PM2).
- **Usuario**: `shot-admin@costpro-e2e.local` (admin, tienda Enervida solo
  referenciada) creado vía auth admin API; al cerrar la sesión se desactivó el
  profile y se rotaron sus credenciales (login con las de la sesión → rechazado).
- **Navegador**: Playwright/Chromium headless (ejecutable cacheado 1200).

## Capturas (screenshots/)

### Antes (main@1e243c2068) — vista previa de Salud

- `before-salud-panorama.png` — pestañas Panorama/Conocimiento/Documentación;
  comprobaciones 3/3 contra la BD aislada (BD 250 ms).
- `before-salud-conocimiento.png`, `before-salud-documentacion.png`.
- `before-salud-tablet-768.png`, `before-salud-mobile-360.png` — overflow
  horizontal medido: **0 px** en ambos.

### Después (esta rama) — centro de control

- `after-salud-resumen.png` — Resumen: salud en vivo (API/BD/Sesión con
  latencias) SEPARADA de la salud de ingeniería (29 problemas, 12 riesgos,
  dimensiones PARTIALLY_VERIFIED/VERIFIED, dictamen READY WITH CONDITIONS,
  cobertura de evidencia con método, SHA de la fotografía).
- `after-salud-mapa.png` — Mapa del Producto: 5 capas (Experiencia/API/
  Servicios/Datos/Plataforma) con inventario medido (42 vistas · 331 rutas
  API · 11 servicios de dominio · 683 migraciones).
- `after-salud-mapa-panel.png` — panel lateral del componente «Central
  financiera y caja»: vistas, rutas, servicios, dependencias de datos,
  problemas vinculados (OI-006/OI-016/OI-018 con prioridad), tests y evidencia.
- `after-salud-hallazgos.png` — lista con filtros (categorías + prioridades +
  estados) y checkboxes de escenario.
- `after-salud-escenario.png` — panel de escenario hipotético: 3 seleccionados,
  26 restantes (hipotético), componentes/dimensiones afectadas, impacto
  cualitativo por ítem con porqué, aviso de reversibilidad y reset.
- `after-salud-hallazgos-detalle.png` — drawer de ficha completa.
- `after-salud-roadmap.png`, `after-salud-roadmap-historico.png` — tablero por
  estado canónico (fusión ≠ producción) + histórico antes/después.
- `after-salud-tablet-768.png`, `after-salud-mobile-360.png` — overflow
  horizontal medido: **0 px** en ambos.

## Verificación programática (Playwright, misma sesión)

| Chequeo | Resultado |
|---|---|
| 4 pestañas (Resumen·Mapa·Hallazgos·Roadmap) | OK |
| Conocimiento/Documentación ausentes de Salud | OK |
| Bloque «comprobación en vivo» presente | OK |
| Bloque «salud del producto · ingeniería» presente | OK |
| 29 problemas activos visibles | OK |
| Estados por dimensión (PARTIALLY_VERIFIED/VERIFIED) | OK |
| Dictamen READY WITH CONDITIONS citado | OK |
| Sin «score» global | OK |
| SHA de fotografía visible (d982c8ce0 / 1e243c2068) | OK |
| Mapa: 5 capas completas | OK |
| Inventario medido «331 rutas API» | OK |

## Verificación visual (modelo de visión sobre las capturas)

- Resumen: 4 pestañas + tarjetas API/BD/Sesión con latencias + dimensiones con
  estados; sin solapamientos que rompan la lectura.
- Mapa + panel: filtros, leyenda de 5 estados, panel con OIs/prioridades/tests;
  panel cubre el contenido por diseño (drawer).
- Escenario: 3 seleccionados, 26 restantes hipotéticos, impacto Alto/Medio con
  razón, aviso «no modifica OPEN-ITEMS…» y botón de reinicio; **cero
  porcentajes inventados** (solo valores medidos con «objetivo no documentado»).

## Límites de la sesión

- Screenshots a resolución de viewport (no fullPage) salvo indicación; la
  verificación de overflow se midió con `scrollWidth - clientWidth` del
  documento en 768 y 360 px (0 px en ambos, antes y después).
- La sesión de verificación NO ejecuta la suite completa de E2E (R-38: CI sin
  capacidad; alcance de la misión limitado a tests dirigidos + gates locales).
