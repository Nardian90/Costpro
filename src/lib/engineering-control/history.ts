/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Histórico de misiones y métricas.
 *
 * REGLA VINCULANTE: cada valor proviene de una medición DOCUMENTADA en las
 * fuentes canónicas (ROADMAP §2 evidencias, QUALITY-BASELINE, RISK-REGISTER).
 * No se promedian series de distinto alcance ni SHA; lo que no tiene medición
 * comparable se marca «Baseline pendiente». No se inventan valores históricos.
 */

import type { MissionHistoryEntry, MetricSeries, QualityFigure } from './schema';

const ROADMAP_DOC = 'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md';
const QB_DOC = 'docs/governance/QUALITY-BASELINE.md';
const PS_DOC = 'docs/governance/PRODUCT-STATUS.md';

/**
 * Series métricas documentadas. `historical: true` = valores citados de
 * mediciones fechadas (no re-medidos en esta generación).
 */
export const METRIC_SERIES: MetricSeries[] = [
  {
    id: 'ui-supabase-baseline',
    name: 'Línea base UI-Supabase (accesos directos UI→tabla permitidos)',
    unit: 'puntos',
    historical: true,
    points: [
      { value: 438, at: '2026-12-09', label: 'Pre-pilotos (certificación B-2)', source: { doc: QB_DOC, section: '§4 evolución' } },
      { value: 293, at: '2026-12-12', label: 'Pilotos 007-010 (PILOT bulk precios)', source: { doc: QB_DOC, section: '§4 evolución' } },
      { value: 283, at: '2026-12-18', label: 'F6a — puerta store-config (PR #1876)', source: { doc: QB_DOC, section: '§4 evolución' } },
      { value: 277, at: '2026-12-22', label: 'Fusión F7 — medición sobre d982c8ce0', source: { doc: QB_DOC, section: '§4: gate PASS 2026-12-22' } },
    ],
    lastMeasuredAt: '2026-12-22',
  },
  {
    id: 'ui-supabase-allowlist',
    name: 'Allowlist UI-Supabase (superficie declarada)',
    unit: 'puntos',
    historical: true,
    points: [
      { value: 352, at: '2026-12-18', label: 'Pre-F6b (M6: PR #1879)', source: { doc: ROADMAP_DOC, section: '§2 F6 — M6' } },
      { value: 348, at: '2026-12-18', label: 'F6b catálogo (merge bb209a272a)', source: { doc: ROADMAP_DOC, section: '§2 F6 — M6' } },
      { value: 334, at: '2026-12-19', label: 'F6c mensajería (merge a81a66ba1)', source: { doc: ROADMAP_DOC, section: '§2 F6 — M7' } },
      { value: 332, at: '2026-12-19', label: 'F6d caja (merge 5b58c10995)', source: { doc: ROADMAP_DOC, section: '§2 F6 — M8' } },
      { value: 327, at: '2026-12-19', label: 'F6e retiro integral de pick3 (reconteo 26→7)', source: { doc: ROADMAP_DOC, section: '§2 F6 — M9' } },
    ],
    lastMeasuredAt: '2026-12-19',
  },
  {
    id: 'eslint-warnings',
    name: 'ESLint warnings (0 errores)',
    unit: 'warnings',
    historical: true,
    points: [
      { value: 1717, at: '2026-12-19', label: 'Medición histórica F10 (REPORTED-UNVERIFIED)', source: { doc: QB_DOC, section: '§3' } },
      { value: 1717, at: '2026-12-22', label: 'Sobre d982c8ce0 (deuda estable)', source: { doc: QB_DOC, section: '§3: MEASURED-LOCAL' } },
    ],
    lastMeasuredAt: '2026-12-22',
  },
  {
    id: 'risk-verified-count',
    name: 'Riesgos VERIFIED en el registro',
    unit: 'riesgos',
    historical: true,
    points: [
      { value: 19, at: '2026-12-16', label: 'Registro v2.19 (37 riesgos)', source: { doc: ROADMAP_DOC, section: 'Rebaseline 2026-12-16' } },
      { value: 23, at: '2026-12-21', label: 'Registro v2.36 (39 riesgos: 23 V · 12 O · 3 S · 1 A)', source: { doc: QB_DOC, section: '§6' } },
    ],
    lastMeasuredAt: '2026-12-21',
  },
  {
    id: 'tests-battery-p2',
    name: 'Batería P2 (contrato 503 ajuste extraordinario)',
    unit: 'tests PASS',
    historical: true,
    points: [
      { value: 13, at: '2026-12-22', label: '13/13 PASS (1,86 s) sobre d982c8ce0', source: { doc: QB_DOC, section: '§2' } },
    ],
    lastMeasuredAt: '2026-12-22',
  },
];

/**
 * Histórico antes/después por misión, SOLO con evidencia comparable
 * documentada. Las misiones sin medición previa comparable muestran
 * «Baseline pendiente» en su métrica.
 */
export const MISSION_HISTORY: MissionHistoryEntry[] = [
  {
    missionId: 'ADNEGOCIO-GW-F6A-001 (M5)',
    title: 'Gateway Config/Usuarios — apertura OLA 3',
    pr: 'PR #1876',
    mergeSha: 'merge PR #1876 (2026-12-18)',
    date: '2026-12-18',
    affectedComponents: ['exp-config', 'svc-store-config', 'api-gateways'],
    problemsAddressed: ['Escrituras directas SettingsView (plan/impuestos/claves IA)'],
    metrics: [
      {
        metricId: 'ui-supabase-baseline',
        metricName: 'Línea base UI-Supabase',
        before: 293,
        after: 283,
        comparable: true,
        unit: 'puntos',
        source: { doc: QB_DOC, section: '§4 evolución' },
      },
      {
        metricId: 'ui-supabase-allowlist',
        metricName: 'Allowlist UI-Supabase',
        before: 'Baseline pendiente',
        after: 348,
        comparable: false,
        unit: 'puntos',
        source: { doc: ROADMAP_DOC, section: '§2 F6 — M6 (352→348 posterior)' },
      },
    ],
    testsExecuted: 'Gate UI-Supabase PASS (293→283); baterías del expediente M5',
    riskChanges: [],
    productionVerification: 'COMPLETADA EN CÓDIGO; 2 decisiones ACL quedaron pendientes del propietario (§4.3.9/§4.3.10)',
    limitations: 'Hallazgo F6a: 2 de 3 writes históricos estaban ROTOS en producción (enum plan divergente + RLS sin EXECUTE) — se documentan como OI-004/OI-005',
    source: { doc: ROADMAP_DOC, section: '§2 F6 / M5' },
  },
  {
    missionId: 'ADNEGOCIO-GW-F6B-001 (M6)',
    title: 'Paquete Catálogo de F6',
    pr: 'PR #1879',
    mergeSha: 'merge bb209a272a (CI post-merge 6/6)',
    date: '2026-12-18',
    affectedComponents: ['exp-catalogo', 'svc-productos'],
    problemsAddressed: ['Últimas 3 escrituras directas de Catálogo'],
    metrics: [
      {
        metricId: 'ui-supabase-allowlist',
        metricName: 'Allowlist UI-Supabase',
        before: 352,
        after: 348,
        comparable: true,
        unit: 'puntos',
        source: { doc: ROADMAP_DOC, section: '§2 F6 — M6' },
      },
    ],
    testsExecuted: 'CI post-merge 6/6 (2026-12-18)',
    riskChanges: [],
    productionVerification: 'COMPLETADA EN CÓDIGO (CI verde del merge)',
    limitations: 'SalesCatalogView sale completa del perímetro del gate; auditoría server-side extendida a POS/Catálogo-vitrina',
    source: { doc: ROADMAP_DOC, section: '§2 F6 — M6' },
  },
  {
    missionId: 'ADNEGOCIO-GW-F6C-001 (M7)',
    title: 'Paquete Mensajería de F6',
    pr: 'PR #1882',
    mergeSha: 'merge a81a66ba1 (CI post-merge 6/6)',
    date: '2026-12-19',
    affectedComponents: ['svc-mensajeria', 'api-whatsapp-anon'],
    problemsAddressed: ['3 escrituras de mensajería (read_receipt WA/TG + upsert config)'],
    metrics: [
      {
        metricId: 'ui-supabase-allowlist',
        metricName: 'Allowlist UI-Supabase',
        before: 348,
        after: 334,
        comparable: true,
        unit: 'puntos',
        source: { doc: ROADMAP_DOC, section: '§2 F6 — M7' },
      },
    ],
    testsExecuted: 'CI post-merge 6/6; reparación certificada del flake horario del test de transferencias',
    riskChanges: ['H-08 documentado (rutas whatsapp anon → OI-024)'],
    productionVerification: 'COMPLETADA EN CÓDIGO (CI verde del merge)',
    limitations: 'Reparaciones certificadas: ruta GET whatsapp/conversations ROTA por cliente anon; 5 vistas sin Authorization (401 silencioso)',
    source: { doc: ROADMAP_DOC, section: '§2 F6 — M7' },
  },
  {
    missionId: 'ADNEGOCIO-GW-F6D-001 (M8)',
    title: 'Paquete Caja de F6',
    pr: 'PR #1884',
    mergeSha: 'merge 5b58c10995 (CI post-merge 6/6)',
    date: '2026-12-19',
    affectedComponents: ['svc-caja', 'exp-finanzas'],
    problemsAddressed: ['INSERT legado de apertura + UPDATE de declaración del cajero'],
    metrics: [
      {
        metricId: 'ui-supabase-allowlist',
        metricName: 'Allowlist UI-Supabase',
        before: 334,
        after: 332,
        comparable: true,
        unit: 'puntos',
        source: { doc: ROADMAP_DOC, section: '§2 F6 — M8' },
      },
    ],
    testsExecuted: 'CI post-merge 6/6; arqueo server-side (computeArqueo reutilizada)',
    riskChanges: [],
    productionVerification: 'COMPLETADA EN CÓDIGO (CI verde del merge)',
    limitations: 'Hallazgo preexistente documentado: trigger prevent_cash_closure_edit (no-op DELETE → OI-006, exige migración §11g)',
    source: { doc: ROADMAP_DOC, section: '§2 F6 — M8' },
  },
  {
    missionId: 'ADNEGOCIO-LEGACY-PICK3-REMOVAL-001 (M9)',
    title: 'F6e — Retirada integral de pick3',
    pr: 'M9 (2026-12-19)',
    mergeSha: 'reconteo 26→7 (documentado en ROADMAP §2 F6)',
    date: '2026-12-19',
    affectedComponents: ['data-migrations'],
    problemsAddressed: ['Módulo huérfano pick3 (0 consumidores UI)'],
    metrics: [
      {
        metricId: 'ui-supabase-allowlist',
        metricName: 'Allowlist UI-Supabase',
        before: 332,
        after: 327,
        comparable: true,
        unit: 'puntos',
        source: { doc: ROADMAP_DOC, section: '§2 F6 — M9' },
      },
    ],
    testsExecuted: 'Re-verificación por borrado (reconteo 26→7)',
    riskChanges: [],
    productionVerification: 'COMPLETADA (decisión del propietario 2026-12-19)',
    limitations: 'Residuo pick3_* en esquema pendiente de limpieza (OI-029)',
    source: { doc: ROADMAP_DOC, section: '§2 F6 — M9' },
  },
  {
    missionId: 'ADNEGOCIO-SEC-F10-CSRF-RATELIMIT-001 (M3)',
    title: 'CSRF y rate-limit en las 62+29 rutas restantes',
    pr: 'PR #1891 (cierre #1893)',
    mergeSha: 'merge fbe6075fa (checks del PR 8/8 incluido E2E Aislado)',
    date: '2026-12-19',
    affectedComponents: ['api-csrf-rl'],
    problemsAddressed: ['63 rutas sin CSRF / 29 sin rate limiting (medición real)'],
    metrics: [
      {
        metricId: 'csrf-coverage',
        metricName: 'Escrituras sin CSRF',
        before: 63,
        after: 3,
        comparable: true,
        unit: 'escrituras',
        source: { doc: ROADMAP_DOC, section: '§2 ARCH-CTR-F10' },
      },
      {
        metricId: 'rl-coverage',
        metricName: 'Rutas sin rate limiting',
        before: 29,
        after: 3,
        comparable: true,
        unit: 'rutas',
        source: { doc: ROADMAP_DOC, section: '§2 ARCH-CTR-F10' },
      },
    ],
    testsExecuted: 'vitest 8.234 OK + 18 tests nuevos; E2E aislada F10 4/4; smoke 83/83; net delta 0',
    riskChanges: ['R-22 (SEC-003) → VERIFIED (reconciliación con F10)'],
    productionVerification: 'COMPLETADA EN CÓDIGO (checks 8/8 PR + CI post-merge 6/6 #1893)',
    limitations: '3 exclusiones justificadas (2 webhooks firmados + 1 stub 410) con allowlist en el gate',
    source: { doc: ROADMAP_DOC, section: '§2 ARCH-CTR-F10' },
  },
  {
    missionId: 'ADNEGOCIO-GW-F7-FINANCE-SERVICE-001',
    title: 'F7 — Servicio de dominio finanzas',
    pr: 'PR #1897 (incluye fix P2 Codex, commit 8c98f572b)',
    mergeSha: 'merge 1a66c87e1 (2026-12-22 12:46 UTC)',
    date: '2026-12-22',
    affectedComponents: ['svc-finanzas', 'exp-finanzas', 'data-fin-engine'],
    problemsAddressed: ['Lógica de caja repartida en vista+ruta+lib (dominio finanzas FRAGMENTADO)'],
    metrics: [
      {
        metricId: 'ui-supabase-baseline',
        metricName: 'Línea base UI-Supabase',
        before: 283,
        after: 277,
        comparable: true,
        unit: 'puntos',
        source: { doc: PS_DOC, section: '§2: 438 → 277 (gate PASS 2026-12-22)' },
      },
      {
        metricId: 'finance-parity',
        metricName: 'Paridad financiera (fixtures dorados)',
        before: 'Baseline pendiente',
        after: 12,
        comparable: false,
        unit: 'fixtures byte a byte',
        source: { doc: PS_DOC, section: '§2 Gateways de dominio' },
      },
    ],
    testsExecuted: 'Paridad pre/post refactor byte a byte (12 fixtures); batería P2 13/13 PASS (2026-12-22)',
    riskChanges: ['Drift de sonda R-33 post-F7 → OI-003 (falso positivo estructural)'],
    productionVerification: 'FUSIONADA EN MAIN — CI del merge NO ejecutable (R-38); compensación: Vercel producción READY + gates estáticos locales 8/8',
    limitations: 'Los merges del 2026-12-22 entraron sin verificación de CI (R-38); la familia cash-report salió de la población F8',
    source: { doc: ROADMAP_DOC, section: '§2 ARCH-GW-F7' },
  },
];

/**
 * Cifras de calidad (QUALITY-BASELINE) que alimentan «cobertura de evidencia»
 * en Resumen. Cada una con su método y clasificación documental.
 */
export const QUALITY_FIGURES: QualityFigure[] = [
  {
    id: 'ts-files',
    name: 'Archivos TS/TSX en src/',
    value: '2.225',
    method: "rg --files -g 'src/**/*.{ts,tsx}'",
    evidenceClass: 'MEASURED-LOCAL',
    source: { doc: QB_DOC, section: '§1' },
  },
  {
    id: 'api-routes-doc',
    name: 'Rutas API (route.ts)',
    value: '330',
    method: "rg --files -g 'src/app/api/**/route.ts'",
    evidenceClass: 'MEASURED-LOCAL',
    source: { doc: QB_DOC, section: '§1' },
  },
  {
    id: 'unit-test-files',
    name: 'Archivos de test unitarios',
    value: '623',
    method: "rg --files -g 'src/**/*.test.{ts,tsx}'",
    evidenceClass: 'MEASURED-LOCAL',
    source: { doc: QB_DOC, section: '§2' },
  },
  {
    id: 'unit-cases-declared',
    name: 'Casos declarados (unit)',
    value: '8.126',
    method: 'censo estático de declaraciones, NO ejecuciones',
    evidenceClass: 'MEASURED-LOCAL',
    source: { doc: QB_DOC, section: '§2' },
  },
  {
    id: 'e2e-specs',
    name: 'Specs E2E',
    value: '110',
    method: "rg --files -g 'e2e/**/*.spec.ts'",
    evidenceClass: 'MEASURED-LOCAL',
    source: { doc: QB_DOC, section: '§2' },
  },
  {
    id: 'eslint',
    name: 'ESLint',
    value: '0 errores / 1.717 warnings',
    method: 'bun run lint (2026-12-22 sobre d982c8ce0)',
    evidenceClass: 'MEASURED-LOCAL',
    source: { doc: QB_DOC, section: '§3' },
  },
  {
    id: 'gates-estaticos',
    name: 'Gates estáticos locales (seguridad/arquitectura)',
    value: '8/8 PASS',
    method: 'node scripts/ci-gate-ts-checks.js · check-writers · audit-route-auth · bola-contract-test · security-contract-test-static · audit-gate · ci-gate-ui-supabase · risk-scan',
    evidenceClass: 'MEASURED-LOCAL',
    source: { doc: QB_DOC, section: '§4' },
  },
  {
    id: 'risk-scan-strict',
    name: 'risk-scan --strict (ciclo diario)',
    value: 'exit 1 — cola de 5 riesgos sondeados abiertos',
    method: 'node scripts/quality/risk-scan.mjs --strict',
    evidenceClass: 'MEASURED-LOCAL',
    source: { doc: QB_DOC, section: '§4' },
  },
  {
    id: 'ci-estado',
    name: 'GitHub Actions (CI)',
    value: 'ROTO al arranque desde 2026-12-20 ~23:59Z (R-38)',
    method: 'API GitHub: runs con runner_id=0 y 0 steps',
    evidenceClass: 'VERIFIED-GITHUB',
    source: { doc: QB_DOC, section: '§7' },
  },
  {
    id: 'vercel-prod',
    name: 'Vercel producción',
    value: 'READY sobre d982c8ce (dpl_2Y53mw)',
    method: 'API Vercel',
    evidenceClass: 'VERIFIED-GITHUB',
    source: { doc: QB_DOC, section: '§7' },
  },
];
