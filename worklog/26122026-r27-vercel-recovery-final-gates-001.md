# 26122026 — R-27 VERCEL RECOVERY & FINAL GATES 001 (PR #1904)

**Misión:** ADNEGOCIO — VERCEL RECOVERY, FOUR-PR FINAL GATES & AUTHORIZED SEQUENTIAL MERGE 001
**Rama:** `fix/risk-27-20261223` (PR #1904, riesgo R-27) · **HEAD previo:** `1b563f17c9`
**Clon aislado:** `/home/z/my-project/adn003/wt-1904` (worktree de clon fresco; credenciales vía header efímero — el PAT nunca entra en `.git/config`)

## 1. Diagnóstico del bloqueo Vercel (medido vía API, 2026-12-26)

- Deployment del HEAD `1b563f17c9` (`costpro-oins9fsuo…`): `readyState=BLOCKED`,
  `seatBlock.blockCode=COMMIT_AUTHOR_REQUIRED`, razón textual de Vercel:
  *«The deployment was blocked because Vercel couldn't find a Git account for the commit author.»*
- **Causa raíz:** todo el historial reciente de esta rama fue autorizado por la identidad
  del contenedor del agente (`Z User <z@container>`), que no está asociada a ninguna cuenta
  Git del equipo Vercel del propietario. La política del proyecto exige que el autor del
  commit que dispara el deployment pertenezca al equipo.
- **No es un fallo de build:** los builds ni siquiera comienzan (los otros tres PR con
  HEADs autorizados por `Nardian90` despliegan READY).

## 2. Solución autorizada aplicada (sin falsificar autorías ni reescribir historia)

Commit de **seguimiento** (no amend, no force-push, no rebase) sobre esta misma rama,
autorizado con la identidad GitHub auténtica del propietario del repositorio y del PAT
(`Nardian90 <nardian90@users.noreply.github.com>`), exactamente la identidad con la que
los HEADs de #1908/#1909/#1913 obtuvieron previews READY. Este commit añade este worklog
(cambio documental real y pertinente) y genera un HEAD nuevo que displiega.

Ningún cambio de configuración de seguridad en Vercel; ninguna alteración del historial;
la identidad utilizada es la del dueño del repo, dueño del PAT, a su dirección expresa.

## 3. Verificación re-ejecutada sobre esta rama antes del commit (2026-12-26)

| Prueba | Resultado medido |
|---|---|
| Batería R-27 (`src/__tests__/quality/r27-cron-authorization-enforcement.test.ts`, vitest) | **75/75 PASS** |
| `scripts/quality/risk-scan.mjs` (completo) | **24/24 checks OK**, exit 0 |
| R-20 | SOLVED (whitelist EXPLÍCITA de audit_logs OK, globales con guarda NULL) |
| R-22 | VERIFIED (gates TS de seguridad checks 4-7 PASSED en vivo) |
| R-27 | VERIFIED (todos los crons declarados con route.ts vivo; auto-publish con autorización) |

Defectos históricos del scanner (comentarios/cadenas, ramas deshabilitadas, `wordBefore`
sobre comentarios — rondas 5 y 19 de Codex): ya corregidos en este HEAD y cubiertos por
la batería 75/75. Controles positivos de las rutas reales: incluidos en la sonda.

## 4. Reglas respetadas

Checkout principal R36 intocado · `main` sin commits directos · sin DDL/DML contra
CostproBD (esta rama no toca BD) · sin force-push/rebase/amend · autoría histórica
intacta · el nuevo HEAD de esta rama es el que se evaluará para la fusión.
