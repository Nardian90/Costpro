# INCIDENCIA DE AUDITORÍA — Ledger fila 104 (A1 Vales): SHA-256 mal transcrito

**Misión:** ADNEGOCIO-R21-LOT1-PRODUCTION-ROLLOUT-001 §3 · **Fecha de investigación:** 2026-12-14 (UTC)
**Estado:** ABIERTA — documentada, no corregida (por diseño; ver §Diagnóstico)

## 1. Hechos medidos (READ-ONLY contra producción, Management API §11g)

### Valor ALMACENADO en la fila 104 (lectura directa de producción)

```
id: 104
version: 20261201120000
file: supabase/migrations/20261201120000_vales_salida_editar_revision.sql
sha256: efe2a3c671864207b41bfedea5de669965aa8498cf2734597b1db314f18d5c56b   ← ALMACENADO (incorrecto)
applied_at: 2026-12-14 17:29:06.482079+00
mechanism: owner_authorized_management_api (§11g)
applied_by: owner_authorized:f5-s11g-rollout
status: applied
```

### Valor CORRECTO (sha256 del archivo, recomputado hoy desde el blob de `origin/main`)

```
$ git show origin/main:supabase/migrations/20261201120000_vales_salida_editar_revision.sql | sha256sum
efe2a3c671864207cb84721888e8d5b8bea51b5742dcf6039a4fd56ae3add686   ← REAL (correcto)
(8.945 bytes; blob git faedfd7026c21f45279bda03fe9733c476fbdd51 en ee3283d80606)
```

Coincide con el valor documentado por ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001
(§11.1 nota 1 del expediente F5 y §6 del runbook): prefijo correcto
`efe2a3c671864207` (16 hex) y cola divergente por error de digitación del agente
en el INSERT manual inicial. El resto de valores de la fila (versión, archivo,
mecanismo, autor, estado, fecha) es correcto.

## 2. Verificación de integridad del contenido aplicado

- La migración A1 aplicada en producción es verificable INDEPENDIENTEMENTE del hash
  del ledger: la RPC `update_vale_salida_pending(uuid, jsonb, uuid, text, uuid)`
  existe con 1 overload, ACL anon=f / authenticated=t (sondas POST del aplicador
  fila 104, `audit-evidence/s11g-rollout/s11g-rollout-a1-*.json`).
- El archivo en `origin/main` es byte a byte el aplicado (la aplicación §11g usa
  el archivo completo del repo en UNA llamada transaccional; sha recomputado hoy
  coincide con el documentado en §11.1-¹ del expediente F5).

## 3. Qué valida realmente cada mecanismo (hallazgos)

| Mecanismo | Qué valida | ¿Detecta el hash erróneo de la fila 104? |
|---|---|---|
| `ledger-sync-check.mjs` | version/file/status contra el repo + sondas de efectos (existencia de objetos) | **NO** — no lee ni compara `sha256` en ningún camino de código |
| SQL Security Gate (CI, en vivo) | barreras de auth, grants EXECUTE, RLS | NO — ámbito de seguridad de definiciones, no del ledger |
| Trigger `trg_production_migration_ledger_append_only` | bloquea UPDATE/DELETE (ERRCODE 55006) | NO — protege inmutabilidad, no exactitud del dato insertado |
| Índice `production_migration_ledger_version_applied_uidx` (UNIQUE parcial por versión WHERE status='applied') | unicidad de versión aplicada | NO |
| `s11g-apply-step.mjs` (filas 106-113) | sha256 computado programáticamente del archivo | N/A — mecanismo correcto, no existía para la fila 104 (INSERT manual) |

**Conclusión:** «0 migraciones sin registrar» de `ledger-sync-check` NO certifica
la exactitud de los hash almacenados. La fila 104 es el único caso conocido con
sha transcrito manualmente (las 8 filas restantes del rollout F5 y la fila 113 de
R-21 usaron sha computado por el aplicador).

## 4. Diagnóstico del mecanismo de rectificación append-only

1. **UPDATE de la fila 104: IMPOSIBLE por diseño.** Trigger statement-level
   BEFORE DELETE OR UPDATE → excepción 55006 para cualquier rol (el patrón
   oficial exige deshabilitar el trigger — PROHIBIDO por esta misión).
2. **DELETE + re-INSERT: PROHIBIDO** (mismo trigger; y destruiría la historia).
3. **Fila NUEVA de anotación** (patrón de las filas 84-90
   `reconstructed_historical` / el propio mensaje del trigger «una reversión se
   registra como fila NUEVA con status='rolled_back'»): **técnicamente viable**
   — el índice UNIQUE es parcial (solo status='applied'), por lo que una fila
   con la misma versión y status distinto no lo viola. **PERO no existe un
   mecanismo OFICIAL documentado para rectificar el hash de una fila applied**:
   el patrón documentado en `20261106130000_production_migration_ledger.sql`,
   `PROCESO_CAMBIOS_PRODUCCION.md` y el trigger cubre reversiones y
   reconstrucciones históricas, no correcciones de hash. Crear una convención
   nueva por iniciativa propia = corrección improvisada (prohibido §3) y
   constituiría una escritura productiva correctiva sin evaluación/autorización
   específica del propietario.

**Decisión (conforme al prompt de la misión):** se conserva la fila original
intacta y esta evidencia documental es el registro de la discrepancia. Cualquier
rectificación por fila de anotación queda a decisión del propietario (puede
encargarla como operación §11g evaluable). NO se ha corregido el ledger; el
valor correcto queda establecido SOLO por documentación.

## 5. Impacto sobre la identificación de migraciones aplicadas

- La discrepancia afecta a UNA fila y SOLO al campo sha256; version/file/status/
  mechanism/applied_by son correctos y los efectos de A1 son verificables en vivo.
- Las demás filas §11g (106-113) llevan sha computado programáticamente.
- Por tanto la discrepancia NO impide confiar en la identificación de las
  migraciones aplicadas → NO bloquea la aplicación de R-21 LOTE 1 (procedente,
  ejecutada y verificada en esta misma misión).

## 6. Declaración oficial exigida por la misión

```
A1: VERIFIED FUNCIONALMENTE; INCIDENCIA DE INTEGRIDAD DEL HASH EN LEDGER PENDIENTE DE RESOLUCIÓN.
```

La fila 104 NO está corregida; el valor correcto (`efe2a3c671864207cb84721888e8d5b8bea51b5742dcf6039a4fd56ae3add686`)
está establecido por este documento y por §11.1-¹ del expediente F5.

---

## 7. Nota posterior (2026-12-15 — ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001)

El mecanismo formal cuya ausencia se diagnosticó en §4 de este documento YA EXISTE:
migración `20261215120000_ledger_hash_rectification_registry.sql` (tablas
`production_migration_ledger_rectification_authorizations` y
`production_migration_ledger_rectifications`, solo-adición por triggers 55006,
RLS deny-all, cadena lineal `supersedes`, autorización expresa obligatoria por
fila+versión+hash exactos) + detección en `ledger-sync-check` (estado
`MATCH_RECONCILED` cuando exista una rectificación válida; hoy la fila 104 se
reporta como `HASH_MISMATCH` — fail-closed). Dictamen forense completo,
batería 15/15 en aislado y procedimiento §11g futuro en
`docs/audits/ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001/README.md`.

**Esta incidencia sigue ABIERTA:** la fila 104 continúa SIN rectificar y este
documento sigue siendo el registro de la discrepancia hasta que el propietario
autorice la rectificación por el procedimiento §11g del expediente citado.
