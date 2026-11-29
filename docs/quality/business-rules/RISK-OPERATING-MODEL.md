# MODELO OPERATIVO — CICLO DIARIO DEL REGISTRO DE RIESGOS (CP-BRA-001)

**Versión:** 1.0 · **Fecha:** 2026-11-30 · **Autoridad:** propietario (Nardian90)
**Complementos:** [RISK-REGISTER.md](./RISK-REGISTER.md) (vista humana) · [risk-register.json](./risk-register.json) (índice machine-readable) · [scripts/quality/risk-scan.mjs](../../../scripts/quality/risk-scan.mjs) (escáner)

## 1. Objetivo

Que el registro de riesgos se gestione **a diario y con evidencia**, sin depender de
que una persona recuerde editarlo: un agente operativo (el *agente diario*) revisa el
estado REAL del repo, corrige los riesgos automatizables, actualiza el registro con
pruebas, y deja preparadas las decisiones que sí requieren el propietario.

Principio rector (heredado del estándar CP-BRA-001): **ningún cambio de estado sin
evidencia verificable** (salida de comando, PR fusionado, expediente en `docs/audits/`
o informe del escáner). Un registro optimista es más peligroso que uno atrasado.

## 2. Actores

| Actor | Responsabilidad |
|---|---|
| **Agente diario** (sesión programada, una vez al día) | Ejecutar el ciclo completo (§4): reconciliar, escanear, corregir 1 riesgo AUTO, actualizar registro, PR. No decide políticas. |
| **Propietario** | Decidir riesgos HUMAN/HYBRID (§3), autorizar rotación de credenciales, habilitar ajustes de repo con permisos admin. Revisión semanal del registro. |
| **Escáner** (`risk-scan.mjs`) | Señal objetiva y re-ejecutable: consistencia MD↔JSON, sondas de código, higiene de secretos. |

## 3. Clasificación de cada riesgo (columna `klass`)

- **AUTO** — el agente diario puede corregirlo de punta a punta: rama propia, fix,
  validación local, PR, CI verde. Ej.: R-07 (normalización dedup), R-30 (doc obsoleto).
- **HUMAN** — requiere decisión del propietario (política, producto, credenciales,
  ajustes de repo con impacto). El agente solo prepara material de decisión y lo marca
  en el registro. Ej.: R-13 (cerrar flujo directo o exigir aprobación), R-28 (snapshot canónico).
- **HYBRID** — decisión del propietario + implementación automatizable después. El
  agente prepara la propuesta exacta (config, SQL, política) para que aprobar sea un
  «sí/no». Ej.: R-36 (branch protection), R-19 (filtro de rol de precios), R-35 (rotación de credenciales).

Regla de continuidad: **un riesgo HUMAN no bloquea el ciclo** — el agente pasa al
siguiente riesgo AUTO por prioridad y deja la propuesta del HUMAN documentada.

## 4. Estados y transiciones

```
OPEN ──(agente elige y empieza)──▶ IN_PROGRESS ──(PR abierto)──▶ IN_REVIEW
IN_REVIEW ──(CI verde + merge según §6)──▶ SOLVED ──(evidencia verificada en producción o pruebas exhaustivas)──▶ VERIFIED
OPEN/IN_PROGRESS ──(decisión de política del propietario: no defecto)──▶ ACCEPTED
```

- `SOLVED` exige PR fusionado + validación local.
- `VERIFIED` exige además verificación posterior (aplicación §11g en producción
  documentada en `docs/audits/`, o batería E2E en la BD aislada, o sonda verde del escáner).
- Toda transición actualiza **ambas** vistas (MD y JSON) en el mismo commit, con fecha
  y evidencia en `evidence[]`.

## 5. Ciclo diario — algoritmo del agente

Ejecutar SIEMPRE en este orden (idempotente: puede reanudarse desde cualquier paso):

1. **Resiliencia primero.** Leer `worklog.md` del sandbox (protocolo 11a del SOP) y
   verificar el estado REAL antes de rehacer nada (protocolo 11f): `git fetch` + log de
   `origin/main`, PRs abiertos del repo, migraciones nuevas. Si el entorno está vacío,
   reconstruir según el SOP de sesión (clonar, `bun install --frozen-lockfile`, .env).
2. **Escáner.** `node scripts/quality/risk-scan.mjs` → informe objetivo. Si
   `consistency-md-json` falla, es la prioridad 0 del día (el registro está roto).
3. **Reconciliar.** Revisar los riesgos en `IN_REVIEW` y `SOLVED`: ¿CI verde? ¿merge?
   ¿sonda verde? Actualizar a `SOLVED`/`VERIFIED` con evidencia, o revertir a
   `IN_PROGRESS` con nota. Registrar PRs externos que resolvieron riesgos (como ocurrió
   con R-05/R-06: quedaron resueltos fuera del registro y el registro estaba atrasado).
4. **Elegir UN riesgo principal** entre los `OPEN` de clase AUTO, ordenando por
   severidad (CRÍTICO > ALTO > MEDIO > BAJO) y luego por prioridad (P1 > P2 …).
   Empates: FIFO por `last_action` más antiguo. Solo se toma uno por día + bookkeeping;
   la profundidad vence a la cantidad.
5. **Corregir.** Rama `fix/risk-<ID>-<AAAAMMDD>` desde `main`; fix mínimo; actualiza el
   fix si la regla afectada tiene writers declarados (estándar §7); validación local
   mínima: `node --check`/`tsc` según el cambio + pruebas objetivo. Los cambios de BD
   van como migración nueva idempotente (`IF NOT EXISTS`, guards, re-emisión completa de
   las ramas de la regla).
6. **PR.** Commit+push por fases (SOP §8: mínimo 1 push tras diagnóstico, 1 tras fix,
   1 tras informe). Escanear el diff buscando secretos (`github_pat_`, `sb_secret_`,
   `sbp_`, `sb_publishable_`, `eyJhbGciOi`) — CERO coincidencias antes de abrir el PR.
   **El cuerpo del PR DEBE usar la plantilla vigente** (`.github/pull_request_template.md`)
   e incluir la sección `## Reglas de negocio afectadas (CP-BRA-001)`: si el diff toca
   dominios críticos, IDs del catálogo; si no, `NINGUNA — <justificación>`. El gate de CI
   es fail-closed y rechaza el PR sin esa sección (aprendido en PR #1756). Cuerpo del PR:
   qué cambia, evidencia, notas de seguridad, riesgo(s) del registro afectados.
7. **Fusión según §6.** Si procede, fusionar; luego actualizar el registro (MD+JSON) a
   `SOLVED` (o `IN_REVIEW` si el merge quedó pendiente) — en el mismo PR del fix o en PR
   de bookkeeping el mismo día.
8. **Cerrar el día.** worklog por etapas; dejar PM2 con el `.env` PRINCIPAL si se
   levantó el servidor; informe final en la conversación con: qué se hizo, evidencia,
   qué queda para mañana, decisiones HUMAN pendientes.

Los días **lunes** el paso 8 añade el **resumen semanal**: riesgos HUMAN/HYBRID con
decisión pendiente (con propuesta lista), riesgos abiertos por severidad, y cualquier
sonda del escáner con señal anómala.

## 6. Política de fusión (merge) del agente diario

| Alcance del PR | Puede fusionar el agente |
|---|---|
| Solo `docs/` y `scripts/quality/` (bookkeeping, registro, escáner) | SÍ, con CI verde (o sin CI relevante) y sin secretos en el diff. |
| Código/migraciones de riesgo AUTO (P2-P4) | SÍ si: validación local verde + CI del PR verde + diff sin secretos + el fix no toca reglas CRÍTICAS certificadas. |
| Cualquier cambio sobre reglas CRÍTICAS certificadas (FIN-*, POS-001, INV-003/005, PUR-001) | NO. Misión de remediación independiente y autorización del propietario (política v1 vigente). |
| Riesgos HUMAN/HYBRID | NO hasta que el propietario decida. |

Duda razonable = dejar el PR abierto y anotarlo en el worklog. Nunca se fuerza merge
con checks rojos ni se omite el escaneo de secretos.

## 7. Seguridad (no negociable, heredada del SOP)

1. Nunca commits directos a `main`; todo pasa por rama + PR.
2. Nunca commitear `.env*`, ni el prompt de sesión, ni credenciales; escaneo de diff
   obligatorio antes de cada PR.
3. E2E exclusivamente contra la BD aislada `CostproE2E`; producción prohibida para E2E.
4. Aplicación en producción (cuando la misión lo autorice): protocolo gobernado §11g
   con evidencia PRE/POST en `docs/audits/`.
5. Al terminar la sesión: `.env` PRINCIPAL restaurado y health 200 si PM2 está activo.
6. Las credenciales viven SOLO en el SOP local del sandbox; jamás en el repo, en PRs,
   en el cron ni en los informes.

## 8. Definición de hecho del ciclo diario

- [ ] Escáner ejecutado y consistencia MD↔JSON verde
- [ ] Estados reconciliados con evidencia (nada «creído», todo citado)
- [ ] 1 riesgo AUTO avanzado (fix en PR, o SOLVED si fusionó) o propuesta HUMAN preparada
- [ ] Diff(s) sin secretos; PR(s) abierto(s) con evidencia
- [ ] worklog actualizado por etapas; `.env` principal restaurado si hubo servidor
- [ ] Informe final en la conversación (hecho, evidencia, pendientes para mañana)

## 9. Evolución del escáner

Cada vez que un riesgo se cierra, su sonda (`--probe <ID>`) debe quedar escrita en
`risk-scan.mjs` para vigilar la regresión (los pins de regresión del registro aplican
también al escáner). Los riesgos sin sonda se listan en el informe; el agente añade
sondas nuevas preferentemente en los ALTO/HYBRID. Las sondas deben ser
conservadoras: **un falso «resuelto» es peor que un «abierto» sin señal**.
