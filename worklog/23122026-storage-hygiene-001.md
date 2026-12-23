# Worklog — 2026-12-23 · ADNEGOCIO-GITHUB-STORAGE-BRANCH-HYGIENE-001

**Misión:** sanear el almacenamiento de GitHub (artefactos de Actions) y las ramas remotas
obsoletas de `Nardian90/Costpro`, activar la eliminación automática de ramas al fusionar y
prevenir la re-acumulación mediante retención específica para `coverage-report`.
**Rama documental:** `docs/worklog-storage-hygiene-20261223` (clone aislado temporal; nunca se
tocó el checkout principal del propietario, la rama R36 ni worktrees ajenos; fetch/push con URL
efímera — el PAT nunca quedó en `.git/config`).
**Autorización:** misión con autonomía dentro de criterios inequívocos. 0 cambios de código de
aplicación, 0 migraciones, 0 escrituras en producción, 0 ejecuciones/reruns de workflows, 0
cambios de secretos, tags, releases, issues o historial Git. Fallos `runner_id=0` = incidencia
R-38 preexistente; esta misión no provocó ninguna ejecución nueva.

---

## A. Estado inicial (inventario paginado completo por API, re-validado en vivo)

- `origin/main` = **`f8140bac496472ae2907eaf6b24b7e20a9473827`** (API + fetch autenticado).
- Ramas remotas: **1.593**. PR abiertos al inicio: **2** (#1901 `fix/risk-20-20261222`, #1904
  `fix/risk-27-20261223`). PR cerrados listados: **1.902** → 1.791 fusionados · 111 sin fusionar.
- Artefactos de Actions: **623** (todos `coverage-report`, ninguno expirado), total API
  **3.863,32 MiB** (≈ 4.051 MB decimales — coincide con el dato de partida de la misión).
  Vinculados a `main`: 205 artefactos = **1.269,31 MiB** (coincide con el ~1.269 MB de partida).
- Último artefacto del repo: 2026-12-20 23:15Z — coherente con los fallos sistemáticos de
  arranque de Actions (`runner_id=0`) desde 2026-12-20 23:59Z (R-38): no hay runs activos ni
  artefactos posteriores.
- Limitaciones de visibilidad con el PAT actual (fine-grained, sin scopes de billing): billing
  de Actions **HTTP 403**; Packages **HTTP 422**; rulesets y branch protection **HTTP 403** (no
  legibles). El listado de ramas reportó `protected=false` para todas — la protección se
  garantizó por la lista explícita de la misión (main, R36, PR abiertos, referencias de
  workflows: `main`, `master`, `develop`).

## B. Ramas — clasificación A-E y saneamiento

Clasificación de las 1.593 ramas con validación git local aislada (`merge-base --is-ancestor`
contra el `main` real) + evidencia de PR por API (mapa rama→PR con `merged_at`):

| Cat. | N | Criterio | Acción |
|---|---|---|---|
| A | 4 | `main`; R36 (`fix/arch-r36-branch-protection`); cabeceras de PR abierto #1901/#1904 | intactas |
| B | 1.397 | 1.383 con PR fusionado (`merged_at` por API) y 14 sin PR con SHA totalmente integrado en `main`; en ambos casos sin PR abierto ni otra referencia activa; jamás R36 ni protegidas | **eliminadas** |
| C | 85 | PR cerrado sin fusionar — se conserva por política (no se asume que carecen de valor) | conservadas |
| D | 106 | commits exclusivos no integrados (sin PR, o commits posteriores a un PR ya fusionado) | conservadas |
| E | 1 | nombre con patrón de credencial (formato de clave API de Google: 39 caracteres, prefijo `AIzaSy`, **valor nunca reproducido ni validado contra servicios externos**) | conservada + investigación |

- **Eliminadas: 1.397 en 8 lotes (0 errores).** Cada lote re-validó en fresco: PRs abiertos,
  existencia de la ref y SHA actual remoto (si el SHA cambió respecto a la clasificación, la
  rama se omite), y guardas duras (main/R36/protegidas/cabecera de PR abierto/nombre con
  patrón de credencial → omitir y registrar). SHA de recuperación de cada rama eliminada:
  `docs/audits/ADNEGOCIO-GITHUB-STORAGE-BRANCH-HYGIENE-001/ramas-eliminadas.csv`.
- Ref E conservada: sha `221dca18c3a2266ff1877ba78dde23f0ca6bf528`, último commit 2026-03-09,
  NO ancestro de `main`. No se eliminó ni se usó su valor (procedimiento: rotación de
  credencial por el propietario y decisión posterior sobre la ref).
- **1 rama nueva apareció durante la sesión** (cabecera del PR #1905,
  `fix/audit-writers-error-handling-20261223`, sha `42c3e84c8…`): preservada automáticamente
  por la revalidación fresca de PR abiertos antes de cada lote.
- Inventario completo de conservadas (categoría, antigüedad, ahead/behind, motivo):
  `docs/audits/ADNEGOCIO-GITHUB-STORAGE-BRANCH-HYGIENE-001/ramas-conservadas.csv` (197 filas).
- Regresión verificada tras el borrado: 0 protegidas ausentes; PR #1901/#1904 con las mismas
  cabeceras; `main` intacta.

## C. Artefactos de GitHub Actions (objetivo prioritario)

Política de conservación aplicada: últimos 3 informes útiles de `main`; último útil de cada PR
abierto; último útil de rama con actividad ≤7d no integrada; artefactos de runs en ejecución
(0 en el inventario); dedupe por (rama, SHA) conservando el más reciente; eliminar el resto
(ramas fusionadas, cerradas o abandonadas sin evidencia activa). Para ramas ya eliminadas
remotamente con artefactos residuales, la causa se demostró por evidencia de PR fusionado o por
ancestralidad del SHA. Refs sospechosas (E): todos sus artefactos conservados.

| Métrica | Valor |
|---|---|
| Inicial | 623 artefactos · 3.863,32 MiB |
| Eliminados | **618 artefactos · 3.829,11 MiB liberados** (lotes de 200/200/200/18; 0 errores; verificación paginada posterior: 618/618 IDs inexistentes) |
| Conservados | **5 artefactos · 34,21 MiB** |
| **Final** | **5 artefactos · 34,21 MiB — meta < 250 MiB cumplida** |

Causas de eliminación: 365 informe de rama fusionada/integrada existente · 37 informe de rama
eliminada cuyo PR está fusionado · 203 informe anterior de `main`/rama protegida (fuera de los
últimos 3 útiles) · 12 rama sin integrar abandonada (>7d) · 1 rama cerrada sin fusionar antigua.

Evidencias preservadas (IDs): `17329217116`, `17328455562`, `17324131676` (últimos 3 útiles de
`main`); `17393510342` (rama `fix/risk-37-20261220`, PR #1895 cerrado sin fusionar con actividad
≤7d — posible valor/investigación); `16550544717` (R36, conservación defensiva). Los PR abiertos
#1901/#1904/#1905 no tenían artefactos en el inventario. Detalle completo:
`docs/audits/ADNEGOCIO-GITHUB-STORAGE-BRANCH-HYGIENE-001/artefactos-eliminados.csv` (618) y
`artefactos-conservados.csv` (5).

## D. Prevención de nueva acumulación

- `delete_branch_on_merge`: **activado a `true`** (PATCH) y **verificado por GET**. Nota de
  operación: la lectura inmediata posterior al PATCH devolvió el valor en caché (`false`);
  la re-verificación confirmó `true` de forma consistente.
- Punto único que sube `coverage-report` (verificado sobre los 7 workflows del repo):
  `.github/workflows/test-coverage.yml`, job `unit-tests`. Retención configurada de 30 →
  **7 días** en el PR **#1906** (abierto; merge a decisión del propietario):
  <https://github.com/Nardian90/Costpro/pull/1906>
- Validación estática del PR #1906: parseo YAML OK; comprobación programática del paso
  `(unit-tests, coverage-report, retention-days=7)`; diff de 1 línea; escaneo de secretos del
  diff con 0 coincidencias. No se deshabilitan cobertura/pruebas/informes; la retención general
  del repo no se toca; sin reruns — se verificará en la próxima ejecución natural.
- `e2e-isolated.yml` no se modificó (sube otro artefacto, opt-in del propietario, retención 1 día).

## E. Estado final

- Ramas remotas restantes: **197** (196 clasificadas A/C/D/E + la rama nueva del PR #1905).
- Artefactos restantes: **5 · 34,21 MiB** (meta < 250 MiB cumplida con margen para Packages).
- Consumo de cuota de cuenta: **sin visibilidad** (billing 403 con el PAT actual) — limitación
  registrada; el consumo de artefactos del repo queda medido directamente por la API.
- Integridad verificada: `main` intacta (`f8140bac…` antes = después); R36 intacta; PR
  #1901/#1904/#1905 apuntando a las mismas ramas; 0 protegidas eliminadas; 0 tags/releases/
  historial tocados; 0 logs de Actions eliminados (solo artefactos regenerables); 0 secretos en
  informes, CSVs o commits (escaneo automatizado en cada diff).

## Riesgos pendientes de decisión del propietario

1. **Ref con nombre con formato de clave API de Google** (valor no reproducido en este
   documento): si corresponde a una credencial real filtrada en un nombre de rama, rotarla en
   Google Cloud Console y decidir después si se elimina la ref (hoy conservada, sha
   `221dca18…`). No se comprobó la validez del valor contra servicios externos.
2. 85 ramas C (cerradas sin fusionar) y 106 D (commits exclusivos sin integrar) conservadas con
   inventario y divergencia en `ramas-conservadas.csv`: decidir integración, archivo o borrado
   caso por caso.
3. Auditoría de cuota completa de la cuenta (Actions+Packages): requiere un token con scope de
   billing; hoy solo es medible el consumo de artefactos de este repo.
4. R-38 (fallos de arranque `runner_id=0` desde 2026-12-20) sigue abierta: esta misión no la
   agrava ni la resuelve; no se provocaron ejecuciones nuevas.
