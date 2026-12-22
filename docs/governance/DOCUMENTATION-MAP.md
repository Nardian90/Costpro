# DOCUMENTATION-MAP — Mapa de documentación y fuentes de verdad

> Dónde vive la verdad de cada dominio y qué papel juega cada documento.
> Censo pre-misión (main@d982c8ce): **1.494 MD + 7 JSON/YAML de gobernanza = 1.501 documentos**
> (13,6 MB) — matriz completa en
> [`INVENTARIO-CENSO.csv`](../audits/ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001/INVENTARIO-CENSO.csv)
> (generado ANTES de crear los documentos de esta misión; no incluye los 12 nuevos del PR #1900)
> y análisis en el [expediente de la misión](../audits/ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001/INFORME.md).
> Inventario de la rama del PR: **1.506 MD + 7 = 1.513** (censo 1.501 + 11 MD de la misión 001 +
> 1 worklog de la reconciliación 002; método reproducible en EVIDENCIA-METRICAS §9).
> Nota de alcance: la cifra «1.479 MD» usada en versiones previas de este mapa correspondía al
> subconjunto visible para `rg` (excluye `.github/` y `audit-evidence/**/download/`), no al censo completo.

---

## 1. Fuente de verdad por dominio

| Dominio | Fuente de verdad (CANÓNICO) | Estado del resto |
|---|---|---|
| **Estado del producto / gobierno** | `docs/governance/` (este centro: STATUS, OPEN-ITEMS, READINESS, QUALITY-BASELINE, MAP, DOC-GOVERNANCE) | — |
| **Roadmap arquitectónico** | `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md` — «documento único de misiones» | Sin roadmaps paralelos (verificado); el histórico `ROADMAP-current.md` del sandbox NO es del repo |
| **Riesgos** | `docs/quality/business-rules/RISK-REGISTER.md` + `risk-register.json` (MD+JSON mismo commit) + `RISK-OPERATING-MODEL.md` (modelo del ciclo) | Nace en v2.36; movimiento diario en ambos formatos |
| **Reglas de negocio** | `docs/quality/business-rules/`: BUSINESS-RULES-CATALOG, DOMAIN-INVARIANTS, STATE-MACHINES, CROSS-MODULE-WORKFLOWS, CERTIFICATION-POLICY, STANDARD-CP-BRA-001, TRACEABILITY-MATRIX, PILOT-RESULTS, business-rules-manifest.json | `R-36-BRANCH-PROTECTION-PROPOSAL.md` = propuesta ejecutada (histórico) |
| **Decisiones del propietario** | `docs/decisions/` (7 decisiones ratificadas + resolución Misión C) | Decisiones PENDIENTES actuales: ROADMAP §4.3 (9 ítems) — no crear registro paralelo |
| **Arquitectura (inventario/mapas)** | `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/`: DIAGNOSTICO, INVENTARIO-ARQUITECTURA, DOMAIN-MATRIX, DATA-ACCESS-MAP, DATABASE-SECURITY, TECHNICAL-DEBT, METRICS.json (2026-12-09, fechado) | Métricas nuevas: bloques fechados (disciplina §5 del ROADMAP) |
| **Seguridad aplicada** | `docs/security/CSRF-RATE-LIMITING.md` (política F10) + `certified-function-fingerprint.json` | `docs/SECURITY_CI_GATE_*.md` (diseño del gate) = ACTIVO; `docs/audits/SECURITY_ISSUES_STATUS.md` = histórico |
| **Pruebas E2E** | `docs/e2e/` (E2E_AISLADO, E2E_TEST_PLAN, E2E-COVERAGE-REPORT, EJECUCION_LOCAL_AISLADA, CHECKLIST_PROPIETARIO) | Expediente E2E: `docs/audits/CP_E2E_*` (histórico) |
| **Operación** | `docs/OPERATIONS/` (9 docs: límites Supabase, presupuesto, cambios en producción, superficie destructiva, medir logs, agentes, bypass, regla no-banco-de-pruebas) + `docs/OPERACION_ENTORNO_LOCAL.md` + `docs/BACKUP_RESTORE_FINAL.md` | `BACKUP_RESTORE_INVENTORY_TRUTH_MODEL.md`/`_RISK_REVIEW.md` = diseño (ACTIVO); `deploy/` = configs |
| **Migraciones / BD** | `supabase/migrations/*.sql` (683) + expedientes `APLICACION_MIGRACION_*_PRODUCCION.md` + `docs/MIGRATION-HISTORY-RECONCILIATION-v2.24.1.md` | Ledger de BD = fuente de verdad de lo APLICADO (§11g) |
| **Arquitectura interna (vistas/grafo)** | `knowledge/architecture/` (grafo + métricas) + `docs/architecture/VIEW_REGISTRY.md` + `docs/mapa_vistas.md` | `knowledge/help/` (73) = ayuda in-app (ACTIVO, Diátaxis) |
| **Worklogs** | `worklog/` (62 al censo pre-misión; 64 en la rama del PR: +worklog de la misión 001 y +worklog de la reconciliación 002) — registro histórico inmutable | No reescribir; hueco conocido: misión 2026-12-22 (OI-025) |
| **Auditorías** | `docs/audits/` (505 MD, ~350 expedientes) = HISTÓRICO por expediente | `audit-evidence/` (728) = evidencia cruda inmutable |
| **UX** | `docs/ux/` (planes y auditorías) | Evidencia de pilotos: `audit-evidence/responsive-*` |
| **Guías de producto** | `docs/guides/CATALOGO_MAESTRO_PRODUCTOS.md` | `docs/fc-mvp/`, `docs/sales-dashboard/` = por área |

## 2. Inventario por categoría documental (censo pre-misión 2026-12-22, main@d982c8ce)

| Categoría | Nº (aprox.) | Definición operativa |
|---|---|---|
| CANÓNICO | ~33 | Fuente de verdad vigente (governance/, business-rules/, decisions/, ROADMAP, docs/e2e/, docs/security/CSRF, OPERATIONS/) |
| ACTIVO | ~120 | Documento de trabajo vigente (workflows, guías, knowledge/, propuestas de diseño en curso) |
| HISTÓRICO | ~1.297 | Evidencia de misiones/estados anteriores (docs/audits/, audit-evidence/, worklogs, expedientes E2E) — **se conservan sin editar** |
| REFERENCIAL | ~10 | Apoyo (examples, evaluations, skills) |
| SIN CLASIFICAR (41) | 41 | Docs incrustados en `src/`/`scripts/`/raíz — mayoría comentarios de diseño junto a código; sin contradicciones detectadas |
| OBSOLETO / DUPLICADO / CONTRADICTORIO | 1 detectado y corregido | `docs/branch-protection.md` (R-30, pendiente ciclo AUTO); badge README 9.2/10 (corregido en esta misión) |

**Criterio de auditoría aplicado:** no se movió ni borró ningún documento durante el inventario.
La clasificación completa (ruta, dominio, categoría preliminar, título, bytes, último commit)
está en el censo CSV del expediente; la clasificación fina de los documentos canónicos/activos
está en la tabla §1 y en el INFORME de la misión.

## 3. Reglas de uso

1. **Un solo dueño por dato:** si un dominio tiene documento canónico, los demás documentos lo
   referencian; no lo duplican.
2. **Histórico congelado:** worklogs y expedientes no se editan retrospectivamente (los históricos
   pueden citar cifras antiguas porque son fotografías fechadas).
3. **Cifras con fecha y método:** toda cifra en documentos activos cita fecha/SHA/método o cita
   al canónico que lo hace.
4. **Obsolescencia explícita:** cuando un doc activo sea sustituido, se añade aviso de obsolescencia
   y enlace al sucesor (no se borra en la misma misión).
