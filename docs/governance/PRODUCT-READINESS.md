# PRODUCT-READINESS — Evaluación de preparación del producto

> **Dictamen ejecutivo: READY WITH CONDITIONS** (preparado con condiciones, para el contexto
> evaluado: **uso operativo continuo del producto existente en producción por su propietario**).
>
> **Marco de referencia (NO certificación):** ISO/IEC 25010:2023 (calidad de producto —
> características e id. de referencia), ISO/IEC/IEEE 42010:2022 (descripción de arquitectura),
> ISO/IEC/IEEE 29119-3:2021 (documentación de pruebas). No se reproduce material protegido;
> se citan títulos e identificadores. **No se afirma conformidad ni certificación alguna.**
>
> **Fotografía:** 2026-12-22 · SHA `d982c8ce0` · evidencias clasificadas
> (VERIFIED-REPO / MEASURED-LOCAL / VERIFIED-GITHUB / REPORTED-UNVERIFIED / INFERRED / NOT-ASSESSED).
> Regla de honestidad: una dimensión sin evidencia NO se marca como verificada.

---

## 1. Alcance y contexto de la evaluación

- **Producto:** ADNegocio (CostPro) — POS multi-tienda + costeo (Res. 148/2023) en producción
  (Vercel + Supabase `wthkddeleylijmonclxg`).
- **Contexto evaluado:** continuidad operativa del producto existente y capacidad de evolucionarlo
  con control (no un lanzamiento público a terceros).
- **Fecha:** 2026-12-22 · **SHA:** `d982c8ce0` · **Próxima revisión:** al cerrar OI-001 (R-38) y
  la ventana §11g pendiente.

## 2. Matriz de evaluación por dimensión

| # | Dimensión | Criterio evaluado | Estado | Brecha principal | Ítem OPEN |
|---|---|---|---|---|---|
| A | **Producto y funcionalidad** | 14 dominios funcionales inventariados (METRICS 2026-12-09); flujos financieros verificados en producción (F5 §11g, 8 operaciones, backfill CxC 1.072/1.072); multi-tienda y roles verificados; máquinas de estado certificadas (CP-BRA-001) | **PARTIALLY_VERIFIED** | Alta de claves IA rota (§4.3.9); plan/impuestos vía RLS roto (§4.3.10); definición de «pagado» ×3 (R-33) | OI-004, OI-005, OI-017 |
| A.2 | Funcionalidades vs. verificación | Paridad financiera F7 con 12 fixtures dorados (pre/post refactor byte a byte); contratos de reglas de negocio (DOC-001 10/10, PUR-001) | **VERIFIED** (lo listado) | Verificación de PRODUCTO completo (recorridos de usuario end-to-end por dominio) no re-ejecutada tras merges del 2026-12-22 | — |
| B | **Arquitectura y mantenibilidad** | Puertas de dominio (F6a–F6e, F7): 10 dominios tras puerta; línea base UI-Supabase 438→277; contratos tipados (Zod) en puertas nuevas; DATA-ACCESS-MAP/DOMAIN-MATRIX canónicos | **PARTIALLY_VERIFIED** | F8 (service-role artesanal), F9 (contratos/errores), F6a-2 residual; deuda medida F12 (59 huérfanos ≈10.052 líneas), F13 (5.180 duplicadas), F14 (deps sin uso) | OI-008–OI-015 |
| C | **Seguridad** | OLA 1 cerrada y verificada en producción; F10 CSRF/RL 220/223 escrituras + 66 claves evadibles corregidas + checks fail-closed 6/7; RLS certificado por fingerprint (238/238 en contrato estático); BOLA 12/12; audit-gate 0 critical/high; service_role solo server-side; aislamiento E2E probado (CostproE2E, fail-closed) | **PARTIALLY_VERIFIED** | R-35 credenciales sin rotar (clave Google API expuesta como nombre de rama remota **que sigue existiendo** — validez actual no verificable sin el propietario); 3 migraciones §11g pendientes (R-34 RLS de 4 tablas en stream); H-08 rutas whatsapp anon; R-21 L2 | OI-002, OI-007, OI-021, OI-024 |
| D | **Calidad y pruebas** | 623 archivos de test, 8.126 casos declarados, 110 specs E2E; última ejecución verde CI+TC+E2E 2026-12-20 22:57Z; batería P2 13/13 PASS sobre main actual; gates estáticos 8/8 PASS local | **PARTIALLY_VERIFIED** | **CI sin capacidad de ejecución (R-38)**: los merges del 2026-12-22 no tienen verificación remota; ESLint 1.717 warnings; flakiness histórica documentada y gestionada (flakes horarios corregidos en F6c/F6e) | OI-001, OI-022 |
| E | **Fiabilidad y rendimiento** | Backups con restauración REAL probada (13/13, 17/17, 18/18 + DOWN drill); OOM de tsc resuelto en CI (heap 4096); Sentry+OpenTelemetry instrumentados; server PM2 con healthcheck | **PARTIALLY_VERIFIED** | Pruebas de rendimiento (k6) no re-ejecutadas en esta fotografía; RPO/RTO no definidos formalmente; 101 fetch sin abort (F15) | OI-015 |
| F | **Experiencia de usuario** | 5 pilotos responsive CERRADOS con métricas reproducibles (POS tablet, Costeo Dinámico, Estructura de Costo, Fichas nav/tabs); navegación reorganizada; ayuda in-app Diátaxis (73 docs) | **PARTIALLY_VERIFIED** | 10 frentes medidos pendientes; **sin verificación en dispositivos físicos** (barridos emulados); accesibilidad solo auditada parcialmente (lint a11y existe como script) | OI-023 |
| G | **Operaciones y continuidad** | Canal §11g gobernado (PRE/POST fail-closed, ledger, respaldo con restauración); runbooks de migración (APLICACION_MIGRACION_*); checklist de límites Supabase; operación local documentada | **PARTIALLY_VERIFIED** | **R-38 bloquea los programados** (exchange-rates, daily-audit) y todo CI; monitoreo/alertas 24×7 no evidenciados; gestión formal de incidentes en curso (data/incidents.json existe; procedimiento completo no verificado) | OI-001, OI-002 |
| H | **Gobernanza y evolución** | Roadmap maestro único con estados con evidencia; registro de riesgos con ciclo diario (39 riesgos, 20 sondas); registro de decisiones ratificadas; trazabilidad PR↔ledger↔expediente; estándar CP-BRA-001 | **VERIFIED** (proceso documentado y en uso) | 10 ítems pendientes del propietario (6 decisiones + 4 autorizaciones/acciones operativas); ciclo `--strict` en rojo por cola de sondas (R-30/R-32/R-33/R-35/R-36-local — OI-003); worklog ausente de la misión 2026-12-22 | OI-003, OI-025, OI-026 |
| I | **Portabilidad y compatibilidad** | Vercel (producción) + Docker/PM2 (self-host) documentados; .env.example completo; Bun lockfile; navegadores objetivos no declarados formalmente | **PARTIALLY_VERIFIED** | Matriz de navegadores/dispositivos NO documentada; solo evidencia empírica de uso en producción | — |

**Resumen de estados:** VERIFIED ×2 · PARTIALLY_VERIFIED ×8 · NOT_VERIFIED ×0 · NOT_ASSESSED ×0
(subcriterios no evaluados marcados dentro de cada fila) · FAILED ×0.

## 3. Justificaciones clave (por qué no es READY pleno)

1. **Sin CI verificable (R-38/OI-001)**: todo cambio futuro —incluidos los ya fusionados el
   2026-12-22— carece de verificación remota. Compensación parcial: Vercel producción READY
   sobre el mismo SHA, gates estáticos locales 8/8 PASS y batería del fix P2 13/13. **Condición 1
   para mantener el estado:** resolver la cuota/cuenta de Actions antes del siguiente ciclo de
   cambios funcionales.
2. **3 migraciones stream-ahead (OI-002):** hasta la ventana §11g, producción diverge del stream
   (el cron de reservas vencidas INV-004 no opera). **Condición 2:** aplicar R-23/R-24/R-34 y
   re-certificar fidelidad 7/7.
3. **Funciones visibles en espera de decisión del propietario (OI-004/OI-005):** alta de claves
   IA y cambio de plan/impuestos dependen de decisiones de ACL (1 línea + §11g). **Condición 3.**
4. **R-35 (OI-007):** rotación de credenciales pendiente con una clave expuesta como nombre de
   rama. **Condición 4 (seguridad del ciclo de vida de credenciales).**
5. Lo NO verificado se declara: RPO/RTO formales, navegadores soportados, verificación en
   dispositivos físicos, suite completa post-merge — todos marcados, ninguno oculto.

## 4. Qué NO está evaluado (transparencia)

- Ejecución de la suite completa de tests sobre `d982c8ce0` (bloqueado por R-38 y alcance).
- Estado en vivo de la BD de producción (no consultada en esta misión; cifras §11g son
  VERIFIED con fecha 2026-12-14/16/18).
- Carga/estres (k6) reciente; accesibilidad formal (WCAG audit completo).
- Seguridad de la cuenta/organización GitHub (billing, members) — fuera del alcance técnico.

## 5. Condiciones del dictamen (resumen)

| # | Condición | Ítem | Verificable cuando |
|---|---|---|---|
| 1 | CI de Actions operativo y verde sobre main | OI-001 | Runs SUCCESS en main |
| 2 | 3 paquetes §11g aplicados; fidelidad 7/7 | OI-002 | ledger-sync-check 0 divergencias |
| 3 | Decisiones ACL (claves IA, impuestos/plan) ejecutadas | OI-004/OI-005 | alta de clave IA E2E + update de impuestos OK |
| 4 | Rotación de credenciales de larga vida (incluye clave Google expuesta) | OI-007 | sonda R-35 sin hits reales |
| 5 | Ciclo diario `--strict` en verde | OI-003/OI-027/OI-028 (+ sonda R-35 mientras la exposición histórica siga versionada — ver condición 4) | `risk-scan --strict` exit 0 |

Con estas cinco condiciones cerradas, la evaluación pasaría a **READY** para el contexto
operativo definido (sin pretender «READY para lanzamiento público a terceros», que exigiría un
contexto de aceptación nuevo y explícito).

---

*Evaluación: misión `ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001` (2026-12-22).
Método: evidencias clasificadas por dimensión; sin puntuaciones globales inventadas; los estados
por criterio derivan de las evidencias citadas en [QUALITY-BASELINE.md](./QUALITY-BASELINE.md),
[PRODUCT-STATUS.md](./PRODUCT-STATUS.md) y [OPEN-ITEMS.md](./OPEN-ITEMS.md).*
