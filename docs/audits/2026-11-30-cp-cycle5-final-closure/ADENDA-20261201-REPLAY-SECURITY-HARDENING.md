# ADENDA 2026-12-01 — CP-REPLAY-SECURITY-HARDENING-001
## Resolución del hallazgo del §3 (cpsec fx backup 20261128173000) y saneamiento de seguridad de dependencias

Esta adenda NO altera el contenido del INFORME.md original (registro histórico intacto). Documenta la resolución del hallazgo registrado en el §3 del cierre y su evidencia.

## 1. Hallazgo resuelto

El INFORME.md §3 registró: «cpsec fx backup (20261128173000): hallazgo del cierre — su cabecera define no-op limpio en la aislada (tabla ausente), pero el `COMMENT ON TABLE` final fuera del guard lanza 42P01; registrado por su efecto previsto documentado (tabla ausente → no-op). Recomendación futura: mover el COMMENT dentro del guard en una migración nueva.»

**Resolución ejecutada (misión CP-REPLAY-SECURITY-HARDENING-001):** sin migración nueva (el propietario la prohibió expresamente) y sin tocar el archivo histórico (inmutable: aplicado en producción §11g 2026-11-28T17:53Z con sha256 `9e4ec430…` registrado; «Prohibido modificar migraciones existentes» en PROCESO_CAMBIOS_PRODUCCION.md), la corrección se implementó como **transformación documentada del tramo** en el mecanismo oficial de replay (`TRANSFORMACIONES_TRAMO` de `scripts/e2e/build-migrations-replay.mjs`, patrón CP-SEC-005): en la capa generada el COMMENT vive dentro del guard; el original queda byte a byte intacto.

## 2. Evidencia de la resolución

* **Defecto reproducido** (42P01, residuo cero) y **ambos escenarios verificados**: `audit-evidence/CP-REPLAY-SECURITY-HARDENING-001/escenarios.json`.
* **Replay real**: `--apply-replay` 241/241 (2 aplicadas en esta corrida + 239 reanudadas); la posición 235 (20261128173000) quedó ejecutada REALMENTE — la fila del libro pasó del registro manual de R3 (sha original `9e4ec430…`, sin ejecución) a **evidencia de ejecución** (sha capa `989c788bf566ae3d…`, error null, 2026-12-01T13:36:49Z). Evidencia: `audit-evidence/CP-REPLAY-SECURITY-HARDENING-001/remote/apply-replay.json`.
* **Estado final**: `--verify` PREPARADA (241/241, 0 fallidas de tramo, RLS 186/186, centinela true) + `verify-remote-e2e.mjs` «Base aislada PREPARADA». La posición 241 (20261130120000_cp_master_s11g_ledger_registration) quedó también aplicada en orden canónico — era una pendiente legítima de este cierre (R3 corrió antes de que entrara al tramo); su manifiesto conmutado quedó regenerado (MATCH).
* Manifiesto regenerado y commiteado: `audit-evidence/INFRA-011/e2e-migrations-manifest.json` (`build-migrations-replay.mjs --check` → MATCH).

## 3. Seguridad de dependencias (mismo PR)

El análisis de seguridad de CI salía verde encubriendo fallos (`bun audit … || echo` + `continue-on-error`): **63 vulnerabilidades (2 critical, 20 high, 29 moderate, 12 low)**, de las cuales ~60 entradas eran las 18 advisories de `undici` duplicadas sobre 2 versiones instaladas (7.29.0 y 8.9.0). Resolución: actualización mínima en rango (undici → **única versión 8.14.0**, zod 4.6.7, @sentry/nextjs 10.78.0, cross-spawn 7.1.2, dompurify 3.5.0, engine.io 6.6.13, vitest 4.1.12, vite 8.4.0, glob 13.0.7/15.0.0, brace-expansion 1.1.22/5.1.2, source-map-js 1.3.0, jsdom ^30.0.1) + nuevo gate `scripts/ci/audit-gate.mjs` que **bloquea critical/high sin continue-on-error**. Final: **2 moderadas dev-only documentadas** (minimatch@10.2.6, glob@13.0.7 — irreducibles en rango hoy). Detalle completo: `docs/audits/2026-12-01-cp-replay-security-hardening/INFORME.md`.

## 4. Pendiente propietario (detectado en solo-lectura, no corregido por alcance)

La aplicación §11g del 2026-11-28 (CP-SEC) no tiene fila en `production_migration_ledger` de producción (86 filas verificadas hoy). Registrarla requiere frase del propietario — ver INFORME de la misión §6.
