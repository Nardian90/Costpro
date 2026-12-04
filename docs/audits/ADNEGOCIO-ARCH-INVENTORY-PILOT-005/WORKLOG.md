# WORKLOG — ADNEGOCIO-ARCH-INVENTORY-PILOT-005
## Business-Day Authority + POS Products Read Gateway

**Sesión:** 2026-12-05 · **Base inicial:** `main` @ `ee004a17d0c0530fe047692581b8a440d8233aa2`
· Worklog raíz obligatorio: `worklog/04122026-arquitectura-004.md`.

---

## FASE A — Recuperación y diagnóstico real

| Verificación | Resultado |
|---|---|
| `main` HEAD inicial | `ee004a17d0c0530fe047692581b8a440d8233aa2` — SUPERIOR al snapshot del encargo (`39d18b573`): #1789 (Cajero Express) y #1790 ya fusionados; #1791 (docs landing) abierto y ajeno |
| Contexto obligatorio | worklogs raíz `04122026-arquitectura{,-002,-003}.md` + `04122026-ventas-cajero-express.md`; DIAGNOSTICO/WORKLOG PILOT-003/004; POLITICA_TEMPORAL_2026-10-18; PULL_REQUEST_TEST_POLICY; waiz/PILOT-004 — LEÍDOS íntegros |
| Entorno | bun 1.3.14 · repo re-clonado · `.env`/`.env.e2e-run` locales · claves E2E vigentes (centinela OK) · build local OOM preexistente (CI autoritativo) |
| Línea base AST | (medir al implementar — referencia PILOT-004: 371/125, allowlist 526) |

### A1 — Matriz tzdata (COMPLETA — ver DIAGNOSTICO §2)

- Regla oficial: IANA 2026f (2026-10-27) — Cuba sin retroceso 01/11/2026, UTC−4 hasta 2027-11-07.
- **Correcto**: Chromium 159. **Atrasados**: Node 24.23, bun 1.3.14, PG 17.11 (E2E), PG 17.6 (PROD).
- Ventana de divergencia diaria: 04:00–05:00 UTC (00:00–01:00 Habana) hasta nov-2027.
- Sondeos re-verificables: `scripts/phase-a1-probe-{js,chromium,db}.*` (fuera del repo, copias en el PR si aplica).

### A2 — Arquitectura decidida (ver DIAGNOSTICO §3-4)

- Tabla de reglas versionada (`2026f`, 32 transiciones 2024→2040 @ 05:00Z) en SQL + TS con paridad.
- `validate_operation_date` sobre la tabla de reglas (firma/ERs/piso/tope intactos).
- Contrato `/api/business-date` + hook `useBusinessDate` (staleTime hasta la próxima transición).
- Núcleo `todayBusinessDay`/`businessDayOf`/`tzOffsetMinutes` sin ICU para Havana.
- Fix E2E-INV-008 (reloj −65 min) revisado: sustituible por pruebas de límite con autoridad única.

## FASE B/C/D... — (en curso; se actualiza por fase con SHAs y resultados reales)
