# Worklog — 2026-12-22 · ADNEGOCIO-DOCUMENTATION-GOVERNANCE-RECONCILIATION-002

**Misión:** corrección documental y reconciliación de evidencias sobre el centro de control
creado por `ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001`, para dejarlo listo
para revisión e integración.
**PR objetivo:** #1900 (mismo PR documental; sin PR paralelo). **HEAD inicial esperado:**
`584b4bcf24e81ca6b243442dca681b695255d35c` — verificado SIN cambios al iniciar.
**Rama/worktree:** `docs/documentation-governance-product-readiness-001` en
`/home/z/my-project/costpro-gov-docs` (el checkout principal R36 y otros worktrees NO se
tocaron). **Autorización:** ninguna §11g — 0 código funcional, 0 migraciones, 0 escrituras en
producción, 0 ejecuciones/reruns/dispatches de GitHub Actions (R-38 persiste: los 3 workflows
del PR fallan al arranque con `runner_id=0`, 0 pasos — infraestructura, no funcional).

---

## Fase 0 — Preflight (estado real de GitHub, 2026-12-22)

- PR #1900: **ABIERTO**, mergeable, head `584b4bcf2` (sin cambios), base main `d982c8ce0`
  (main NO se movió desde la apertura). 1 commit, 14 archivos, +3.023/−3.
- Vercel: preview del PR **READY**; producción **READY** sobre `d982c8ce0`.
- Review de Codex en el PR: **2 hallazgos P2 sin resolver** (totales de OPEN-ITEMS sobran
  por uno; R-36 marcado VERIFIED no puede ser «el riesgo P1 más alto abierto») — ambos
  corregidos por esta misión.
- Comments nuevos: vercel[bot] (deployment) y chatgpt-codex-connector[bot] (review con
  hallazgos). Ningún otro cambio.

## Fase 1 — Reconciliación del censo documental

**Discrepancia reportada por el propietario:** CSV = 1.501 filas (1.494 `.md` + 6 `.json` +
1 `.yaml`); DOCUMENTATION-MAP e INFORME declaraban «1.479 Markdown + 7 JSON/YAML».

**Causa raíz (reproducible):** dos métodos con alcances distintos se mezclaron en los textos.
El CSV (`doc_inventory.py`, os.walk sobre el worktree limpio en `d982c8ce`) censó el árbol
completo: **1.494 MD**. La cifra «1.479» salió de `quality_baseline_metrics.py` con
`rg --files -g '**/*.md'`, que omite por defecto 2 MD de `.github/` (directorio oculto) y 13
MD bajo `audit-evidence/20260828/download/` (patrón `download/` de `.gitignore` aplicado por
rg pese a estar versionados). Diferencia exacta: 15 = 2 + 13. La aritmética declarada
(1.479+7=1.501) era imposible y quedó corregida.

**Cifras definitivas (método en `EVIDENCIA-METRICAS.md` §9):**

| Inventario | MD | JSON/YAML | Total |
|---|---|---|---|
| Pre-misión (`main@d982c8ce`, = CSV) | 1.494 | 7 | **1.501** |
| Creados por la misión 001 | +11 (+1 CSV) | 0 | +11 |
| Creados por la reconciliación 002 (este worklog) | +1 | 0 | +1 |
| **Rama del PR (final)** | **1.506** | **7** | **1.513** |

El CSV **no** incluye los documentos nuevos de la misión (verificado por rutas): siempre fue
el censo PRE-misión y así se declara ahora en todos los documentos. Los 7 JSON/YAML nunca
discrepan. Actualizados: DOCUMENTATION-MAP (cabecera + worklogs 62→64 en rama),
QUALITY-BASELINE §1 (MD 1.494 con nota de alcance + limitación §8.6), INFORME §2, EVIDENCIA
§5 y §9, worklog 001 (cifras + addenda).

## Fase 2 — Reconciliación OI-003 (sonda R-33 tras F7)

- Leída la sonda completa (`risk-scan.mjs:452-517`): enumera TS/TSX con
  `from('payment_transactions')` + `.insert(/.upsert(` y tolera UN solo fallback
  (`src/app/api/cash-report/adjustments/route.ts`, declarado en l.495).
- Tras F7: `route.ts` ya no escribe (solo comentario l.27); el INSERT legítimo del ajuste
  extraordinario vive en `src/server/finanzas/service.ts:1038-1039` (`ref_type='adjustment'`
  con idempotency_key). La sonda lo reporta como writer fuera del fallback → **falso positivo
  estructural**, no regresión.
- `--strict` exit 1 por la cola completa **R-30/R-32/R-33/R-35/R-36-local** (no solo R-33):
  corregir la sonda NO garantiza exit 0. Ficha OI-003 reescrita con criterios diferenciados
  (reconocer writer legítimo post-F7 · riesgos reales visibles · interpretar `--strict`
  según el modelo de riesgo), sin allowlists artificiales, sin suprimir riesgos, sin cambiar
  la semántica fail-closed. La corrección del script queda como tarea técnica independiente
  (esta misión es documental). El riesgo de FONDO (3 definiciones de «pagado», OI-017) sigue
  abierto y separado del defecto de detección.

## Fase 3 — Reconciliación R-35 / OI-007 (clave Google API)

Verificación segura (solo conteos/booleanos; **el valor de la clave NO se reproduce en
ningún artefacto** — ni logs, ni informes, ni este worklog):

- **Confirmado:** exposición histórica versionada — patrón AIzaSy presente en
  `audit-evidence/20260911-rem-po-1-recovery/raws/03-remote-refs.txt` (1 hit, 39 caracteres,
  commit `0b7e726fc`).
- **Verificado hoy (nuevo):** la rama remota cuyo nombre contiene la clave **SIGUE
  EXISTIENDO** (API `git/refs/heads`, 2026-12-22: 1 de 1.589 ramas casa con el patrón).
- **NO verificable desde la misión:** validez/actividad actual de la clave (comprobarla
  exigiría usarla), revocación efectiva y restricciones de uso (solo Google Cloud Console
  del propietario). El trabajo previo NO demuestra que la clave siga activa; tampoco que
  esté revocada.
- Ficha OI-007 reescrita con la separación verificable/no verificable, acción concreta
  pendiente del propietario (revocar → decidir rama/evidencia → calendario de rotación) y
  criterios de aceptación. **Estado sin adelantar:** riesgo R-35 OPEN (HYBRID), ítem
  WAITING_OWNER, severidad ALTA/P2. No se oculta ni rebaja para mejorar ningún dictamen.
  No se eliminó el archivo histórico, no se reescribió historial, no se borraron ramas, no
  se revocaron credenciales, no se tocó Google Cloud.

## Fase 4 — Reconciliación OI-002 (migraciones §11g: R-23/R-24/R-34)

Leídas las 3 migraciones y clasificadas por tipo de divergencia (tabla en
`EVIDENCIA-METRICAS.md` §11):

- **R-23** — guard ya vivo fuera de banda (snapshot 2026-08-28); migración = versionado
  idempotente; aplicación esperada **no-op funcional**.
- **R-24** — regla INV-004 muerta en producción (nunca hubo `cron.schedule`); aplicación =
  **activación funcional real** (pg_cron horario libera reservas ACTIVE >24 h; docs
  PENDIENTE → fail-closed de confirm_transfer, por diseño).
- **R-34** — RLS ya ON en las 4 tablas (medido en aislada espejo del baseline); aplicación
  esperada **no-op** (versiona estado + 3 policies fuera de banda).
- Común a las tres: presentes en stream, NO aplicadas por §11g (ledger SIN_APLICAR; última
  fila aplicada: 118, 2026-12-18). **Verificación en BD en vivo: PENDIENTE** (acceso no
  autorizado). No se ejecutó ninguna migración; se mantiene el requisito de canal gobernado
  §11g + autorización expresa del propietario. No se afirma que las tres provoquen el mismo
  tipo de divergencia (solo R-24 cambia comportamiento visible).

## Fase 5 — Revisión de la vista ejecutiva

- **OPEN-ITEMS:** totales reconciliados fila a fila: **29 activos** (1 P1 + 11 P2 + 17 P3 —
  el «30/P3=18» anterior contaba OI-030, que está RESOLVED_PENDING_VERIFICATION; hallazgo
  también detectado por el review de Codex). WAITING_OWNER reclasificado: **6 decisiones**
  (OI-004/OI-005/OI-017/OI-019/OI-020/OI-029) + **4 acciones/autorizaciones operativas**
  (OI-001/OI-002/OI-007/OI-018) — no «10 decisiones». Añadido bloque de clasificación
  (decisiones / autorizaciones operativas / ingeniería ejecutable / riesgos aceptados /
  bloqueos externos). Severidades y prioridades sin cambios (justificadas en cada ficha).
  RISK-REGISTER sigue siendo la única fuente de verdad de riesgos.
- **QUALITY-BASELINE:** MD 1.494 con método; corregida la contradicción «riesgo P1 más alto
  abierto: R-36 (VERIFIED)» → sin P1 abiertos; OPEN máximos = P2 (R-13/R-21/R-33/R-35).
- **PRODUCT-STATUS:** punto 4 reclasificado (6 decisiones + 4 operativas; F16 es BLOCKED, no
  WAITING_OWNER); punto 7 precisado (cola de 5 sondas; R-33 falso positivo ≠ riesgo de fondo).
- **PRODUCT-READINESS:** dimensión H y condición 5 actualizadas; condición 4 mantiene la
  exposición de R-35 sin rebajarla. **Dictamen READY WITH CONDITIONS se mantiene** — sus
  cinco condiciones siguen siendo ciertas.
- **DOCUMENTATION-MAP / INFORME / EVIDENCIA-METRICAS / worklog 001 / ROADMAP:** cifras del
  censo corregidas; ROADMAP con adenda de esta misión (29 ítems).

## Fase 6 — Validación local (sin Actions, sin suite funcional)

1. Validador de enlaces internos (`validate_doc_links.py`) sobre todos los documentos
   tocados: **0 rotos**.
2. Comparación de cifras entre documentos (censo, totales OPEN-ITEMS, worklogs): consistente.
3. CSV del censo re-parseado: 1.502 líneas = 1.501 filas + cabecera; 1.494+6+1. Válido.
4. JSON/YAML: no se modificó ninguno (risk-register.json y openapi.yaml intactos).
5. Escaneo de secretos sobre el diff completo (incluye R-35 con patrón de clave Google):
   **0 coincidencias** en lo añadido por esta misión.
6. Revisión del diff completo: exclusivamente documental.
7. No se ejecutó la suite funcional (cambios solo documentales) ni ningún workflow de
   Actions (R-38).

## Fase 7 — Resultado

- 8 archivos modificados + 1 worklog nuevo; PR #1900 actualizado con un segundo commit
  documental. **Sin merge** (regla de la misión).
- Inconsistencias corregidas: mezcla de alcances del censo (1.479 vs 1.494), totales de
  OPEN-ITEMS (30→29), contradicción R-36 en QUALITY-BASELINE, clasificación de los
  WAITING_OWNER, tipos de divergencia de R-23/R-24/R-34, mecánica y criterios de OI-003,
  estado verificable de R-35 con existencia actual de la rama remota.
- El dictamen y las prioridades NO se alteraron artificialmente: READY WITH CONDITIONS
  se sostiene con sus 5 condiciones explícitas.
