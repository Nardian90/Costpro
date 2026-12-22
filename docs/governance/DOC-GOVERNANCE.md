# DOC-GOVERNANCE — Procedimiento de gobierno documental permanente

> Reglas mínimas para que la documentación no vuelva a desordenarse. Aplican a **toda misión**
> (del agente o del propietario) que toque el repositorio. Creado por
> `ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001` (2026-12-22).

---

## 1. Qué debe actualizar cada misión

| Si la misión… | Entonces actualiza |
|---|---|
| Se ejecuta (cualquier tipo) | `worklog/<AAAAMMDD>-<slug>.md` (nuevo, cronológico, sin editar los históricos) |
| Cambia el estado de una iniciativa del programa | `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md` (solo su línea/sección + historial de actualizaciones) |
| Crea/modifica/resuelve un problema o deuda | `docs/governance/OPEN-ITEMS.md` (ficha con evidencia; cierre solo con criterio de aceptación cumplido) |
| Toca un riesgo (crear/cerrar/cambiar) | `docs/quality/business-rules/RISK-REGISTER.md` + `risk-register.json` (mismo commit, modelo RISK-OPERATING-MODEL) |
| Produce una medición comparable | `docs/governance/QUALITY-BASELINE.md` (bloque fechado con método) o `METRICS.json` (bloque fechado — disciplina §5 del ROADMAP) |
| Adopts/cambia una decisión arquitectónica | `docs/decisions/` (si es del propietario) o ADR equivalente referenciado desde ROADMAP |
| Crea/sustituye un documento canónico | Este mapa (`DOCUMENTATION-MAP.md`) + el centro de control (`docs/governance/README.md`) |

## 2. Reglas de cierre documental

Una tarea NO está documentalmente cerrada hasta que:

1. El cambio está **identificado** (commit/PR con SHA).
2. Existe **evidencia verificable** (salida de comando, run de CI, expediente, sonda).
3. Las **referencias pertinentes** están actualizadas (tabla §1).
4. El **estado** del elemento está correctamente clasificado (vocabulario abajo).
5. Su documentación es **localizable** desde el centro de control en ≤2 niveles de navegación.

**Distinciones obligatorias** (no mezclar):
- PR fusionado ≠ desplegado ≠ verificado en producción.
- `SOLVED` ≠ `VERIFIED` (ver estados del ciclo de riesgos).
- Tests existentes ≠ tests ejecutados ≠ tests en verde.
- Cobertura calculada ≠ cobertura declarada.
- Funcionalidad desarrollada ≠ funcionalidad validada por el usuario.

## 3. Control de vigencia de documentos canónicos

Cada documento de `docs/governance/` lleva en su cabecera: **fotografía** (fecha + SHA de
referencia). Al actualizarlo, se refresca la fotografía. Los documentos canónicos de otros
dominios (ROADMAP, RISK-REGISTER) ya llevan su propio control de versión/fecha — no duplicarlo.

- **Propietario funcional:** el propietario del producto (Nardian90); ejecución de mantenimiento
  documental por las misiones del agente.
- **Caducidad:** OPEN-ITEMS y PRODUCT-STATUS se consideran desactualizados si la fotografía
  difiere del HEAD de `main` en merges funcionales (documentales no obligan).
- **Documentos relacionados:** ver cada cabecera; el mapa global está en DOCUMENTATION-MAP.

## 4. Vocabularios cerrados (no inventar sinónimos)

**Estados de ítems (OPEN-ITEMS):** OPEN · IN_PROGRESS · BLOCKED · WAITING_OWNER · ACCEPTED_RISK ·
DEFERRED · RESOLVED_PENDING_VERIFICATION · CLOSED_VERIFIED · SUPERSEDED · DUPLICATE.

**Prioridades:** P0 crítica (amenaza inmediata) · P1 alta (función esencial/fiabilidad/riesgo de
negocio) · P2 media (deuda o limitación importante del ciclo) · P3 baja (mejora/limpieza).
La severidad (CRITICAL/HIGH/MEDIUM/LOW) describe impacto; la prioridad, orden de ataque; si
difieren, se justifica (ejemplo: OI-001).

**Estados de iniciativas (ROADMAP):** los 7 estados definidos en ROADMAP §0 (de «COMPLETADA Y
VERIFICADA EN PRODUCCIÓN» a «DEUDA HISTÓRICA ACEPTADA»).

**Clasificación de evidencias:** VERIFIED-REPO · MEASURED-LOCAL · VERIFIED-GITHUB ·
REPORTED-UNVERIFIED · INFERRED · NOT-ASSESSED · STALE.

**Clasificación documental:** CANÓNICO · ACTIVO · HISTÓRICO · REFERENCIAL · OBSOLETO ·
DUPLICADO · INCOMPLETO · CONTRADICTORIO · SIN CLASIFICAR.

## 5. Prohibiciones

1. No crear una segunda fuente de verdad para algo que ya tenga una (riesgos, roadmap, reglas).
2. No reescribir worklogs o expedientes históricos (solo adendas fechadas si es imprescindible).
3. No presentar REPORTED-UNVERIFIED como VERIFIED; ni mezclar cifras de fechas distintas.
4. No atribuir calificaciones/certificaciones/madurez sin método reproducible.
5. No mover/borrar documentos en misiones de inventario; solo `git mv` con revisión de enlaces
   en misiones de normalización explícita.
6. No dejar ítems de OPEN-ITEMS sin evidencia, impacto, prioridad y próxima acción.

## 6. Rutina de mantenimiento sugerida

| Frecuencia | Acción |
|---|---|
| Cada misión | Reglas §1 y §2 (worklog, OPEN-ITEMS, ROADMAP si aplica) |
| Ciclo diario (riesgos) | `node scripts/quality/risk-scan.mjs --strict` — si exit ≠ 0, atender la cola o documentar por qué se mantiene |
| Semanal (propietario) | Revisar: vista ejecutiva de OPEN-ITEMS + decisiones WAITING_OWNER + dictamen de READINESS |
| Tras ventana §11g | Actualizar PRODUCT-STATUS §2/§3 y QUALITY-BASELINE §6 (estados del registro) |
| Por misión de código | Bloque de métricas nuevas en QUALITY-BASELINE (fecha + SHA + método) |
