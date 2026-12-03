// FIX-VERCEL-POSTCSS-001 (2026-12-03): export default DIRECTO (objeto literal en línea).
//
// Causa raíz del fallo de Vercel (dpl_43CMyCTAdxaXQrNYyyiBDTvSsuoS y 8 más):
// Turbopack evalúa postcss.config.mjs en un subproceso Node separado
// ("evaluating loaders [postcss]"). El patrón `const config = ...; export
// default config` (export vía variable intermedia) es frágil en ese
// evaluador — vercel/next.js issue #97292 (fix PR #97381 aún sin fusionar,
// no incluido en Next 16.4.5). Sobre ciertos árboles el subproceso no
// responde dentro del deadline y el build muere con:
//   Error: Node.js subprocess crashed while evaluating loaders [postcss]:
//   failed to receive message ... timeout ... deadline has elapsed
//
// El objeto literal inline (forma que genera create-next-app para Tailwind v4)
// resuelve la evaluación de forma determinista. Validado empíricamente en
// Vercel iad1 sobre el árbol exacto del PR #1779:
//   SIN fix  → ERROR  (9/9 deployments: dpl_43CMyCT..., probe bisec-POST/B/B1/B1b,
//                      field-test, retry-1, rename-only, e2b-zzname)
//   CON fix  → READY  (dpl_9oGGYE6bbuqi7c6V234YnryJMuVG, mismo árbol exacto)
// El contenido añadido por #1779 (evidencia JSON de auditoría) es ajeno a la
// build; solo desplazó el margen del deadline del evaluador frágil.
//
// Nota de integración (2026-12-03): main recibió este mismo cambio como commit
// espejo (b110b75e9, vía PR #1779) para recuperar el Preview de esa rama; este
// PR de infraestructura conserva la documentación canónica completa. Semántica
// idéntica en ambas ramas: mismo plugin, sin opciones.
//
// Forma equivalente a la anterior: plugins sin opciones. Array ["@tailwindcss/postcss"]
// y mapa { "@tailwindcss/postcss": {} } son intercambiables para este plugin.
export default {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};
