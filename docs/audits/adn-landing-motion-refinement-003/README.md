# Evidencia — ADN-LANDING-MOTION-REFINEMENT-003

Expediente de evidencia en movimiento (misión §11.7/§11.8: «No presentar capturas
estáticas como única prueba de una animación»).

Entorno de grabación: `next dev` local (http://localhost:3100) sobre ESTA rama,
Chrome headless 158 (agent-browser), 30 fps. El build de producción del PR corre
en CI y en el preview de Vercel (protegido por SSO del equipo — sin acceso desde
el sandbox de trabajo; ver PR §11 «Riesgos»).

| Artefacto | Qué demuestra (misión §10) |
|---|---|
| `entrada-mobile.webm` | §10.A: PRIMERA visita (storage limpio) 393×852 — splash (línea ADN → logo → fundido), después el hero con la firma ADNegocio EN REPOSO: aparece UNA sola vez; el scroll suave hacia la segunda presentación no la reinicia. |
| `recorrido-mobile.webm` | §10.B: recorrido completo de los 5 capítulos en flujo — backdrops por escena, divisores con la línea ADN dibujándose, reveals escalonados, retroceso/avance por las secciones (393×852). |
| `entrada-desktop.webm` | §10.A en 1440×900 (modo cine activo): splash único → fundido → hero compuesto (firma en reposo, NÚCLEO ADN no renderiza en headless — fallback correcto). |
| `recorrido-desktop.webm` | §10.B en cine: sustitución real de escenas (s2 caminos → s3 apertura plataforma → s6 POS → s10 typo funcionalidades → s14 cierre → s0), snap direccional asentando cada parada. |
| `antes-desktop-entrada-wordmark-a-mitad.png` | §11.7 ANTES (main de #1774): el wordmark CAZADO a mitad de la segunda animación (subiendo, recortado por la máscara) + promo banner visible en la 1ª presentación (leak del chrome). |
| `despues-mobile-entrada-presencia-continua.png` | §11.7 DESPUÉS: firma completa y asentada en la primera presentación, sin banner de chrome. |
| `despues-mobile-transicion-caminos-plataforma.png` | DESPUÉS: frontera caminos → plataforma (header por scroll). |
| `despues-mobile-plataforma.png` | DESPUÉS: apertura de la escena PLATAFORMA. |

## Notas de verificación asociadas (misión §10)

- **A (entrada)**: recarga con storage limpio y recurrente — la firma no se
  re-animó en ningún caso (es estática por construcción). Redimensionado no la
  reinicia (sin efectos que reiniciar). El retorno a la escena 0 del cine no la
  re-presenta (escena persistente + firma estática).
- **C (3D)**: el NÚCLEO ADN no renderiza en headless (limitación conocida del
  sandbox — three.js en headless-shell); el fallback del hero funciona. La
  lógica del canvas no se tocó en este PR.
- **D (accesibilidad)**: backdrops/parallax se desactivan con
  `prefers-reduced-motion` (primitivos devuelven estático); el contenido nunca
  se oculta; los divisores quedan estáticos a intensidad de reposo.
