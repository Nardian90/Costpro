# Evidencia PR #1751 — revert completo de #1749 (commit 688291e70)

- `antes-principal.png` / `antes-resumen.png`: main con #1749 activo (captura local, 29/11/2026).
- `despues-principal.png` / `despues-resumen.png`: la MISMA app con la rama del PR (revert completo).
- `comparativa-principal.png` / `comparativa-resumen.png`: lado a lado con etiquetas.

Causa del «preview se veía igual»: el revert manual previo (b230aafd7) solo restauraba
3 de los 5 archivos que tocó #1749 — faltaba DashboardView.tsx (+52/-11 en #1749), que es
el LAYOUT del Panel (3 KPI + mercado cambiario junto a Acciones). Este PR ahora restaura
los 5 archivos a su estado EXACTO en el padre del merge (8c94799458). Verificación: ningún
otro commit entre 8c94799458..main tocó esos archivos (solo el propio #1749 → da54e1c50).

Tests: indicators-summary (nuevo estado original) + dashboard-performance-kpi +
informal-usd-rate-card = 38/38 PASS en esta rama.
