// FIX-VERCEL-POSTCSS-001 (2026-12-03): export default DIRECTO (objeto literal en línea).
// Aplicado a esta rama para recuperar el Preview de este PR (cambio espejo del
// PR de infraestructura desde main). Causa raíz y evidencia completa en ese PR.
// El patrón `const config = ...; export default config` es frágil en el evaluador
// del subproceso PostCSS de Turbopack en Vercel (vercel/next.js issue #97292):
// el subproceso deja de responder dentro del deadline y el build muere con
// "Node.js subprocess crashed while evaluating loaders [postcss]".
// Validado en Vercel iad1 con este árbol exacto: sin fix 9/9 ERROR; con fix READY
// (dpl_9oGGYE6bbuqi7c6V234YnryJMuVG). Semántica idéntica (plugins sin opciones).
export default {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};
