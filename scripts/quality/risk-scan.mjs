#!/usr/bin/env node
/**
 * risk-scan.mjs — Escáner objetivo del registro de riesgos (CP-BRA-001)
 * Ciclo diario: docs/quality/business-rules/RISK-OPERATING-MODEL.md
 *
 * SOLO LECTURA. Sin dependencias externas (node stdlib). Re-ejecutable.
 * Salida: informe JSON por stdout + /tmp/risk-scan-last.json.
 *
 * Uso:
 *   node scripts/quality/risk-scan.mjs              # informe completo
 *   node scripts/quality/risk-scan.mjs --probe R-30 # una sola sonda
 *   node scripts/quality/risk-scan.mjs --strict     # exit 1 si hay inconsistencias o riesgos AUTO abiertos con sonda fallida
 *   REMOTE_CHECK=1 GITHUB_PAT=... node scripts/quality/risk-scan.mjs --probe R-36  # sonda remota de branch protection
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";
import { compareCoverageDoc } from "./lib/r30-coverage-doc-sync.mjs";
// P2 Codex ronda 4 (#1909): UN solo motor de replay de firmas de create_sale_v2
// para la sonda R-29 y el test de contrato — sin parsers duplicados divergentes.
import { replayCreateSaleV2Signatures } from "./lib/r29-replay.mjs";

// REPO raíz de fuentes: el repo real por defecto; RISK_SCAN_REPO permite
// apuntar el escáner a un árbol de fixtures para pruebas adversariales (los
// tests de las sondas R-27 y R-30 lo usan para verificar que el mecanismo
// detecta los defectos — mismo código de producción, fixture controlado).
const REPO = process.env.RISK_SCAN_REPO
  ? path.resolve(process.env.RISK_SCAN_REPO)
  : path.resolve(import.meta.dirname, "..", "..");
const REG_JSON = path.join(REPO, "docs/quality/business-rules/risk-register.json");
const REG_MD = path.join(REPO, "docs/quality/business-rules/RISK-REGISTER.md");

const args = process.argv.slice(2);
const flag = (s) => args.includes(s);
const probeArg = (() => {
  const i = args.indexOf("--probe");
  return i >= 0 ? args[i + 1] : null;
})();

const read = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const exists = (p) => existsSync(p);
const sh = (cmd) => { try { return execSync(cmd, { encoding: "utf8", cwd: REPO, stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };

// ---------------------------------------------------------------- carga y esquema
function loadRegister() {
  const raw = read(REG_JSON);
  if (!raw) return { error: `no se pudo leer ${REG_JSON}` };
  let reg;
  try { reg = JSON.parse(raw); } catch (e) { return { error: `JSON invalido: ${e.message}` }; }
  const problems = [];
  const { status, klass } = reg.vocabulary;
  const seen = new Set();
  for (const r of reg.risks) {
    if (seen.has(r.id)) problems.push(`ID duplicado en JSON: ${r.id}`);
    seen.add(r.id);
    if (!status.includes(r.status)) problems.push(`${r.id}: status invalido '${r.status}'`);
    if (!klass.includes(r.klass)) problems.push(`${r.id}: klass invalida '${r.klass}'`);
    if (r.status === "OPEN" && !r.evidence?.length) problems.push(`${r.id}: OPEN sin evidencia`);
  }
  return { reg, problems };
}

function checkConsistency(reg) {
  const md = read(REG_MD) ?? "";
  const mdIds = new Set([...md.matchAll(/\bR-\d{1,2}b?\b/g)].map((m) => m[0]));
  const jsonIds = new Set(reg.risks.map((r) => r.id));
  const problems = [];
  for (const id of jsonIds) if (!mdIds.has(id)) problems.push(`${id} existe en JSON pero no en el MD`);
  for (const id of mdIds) if (!jsonIds.has(id)) problems.push(`${id} aparece en el MD pero no en el JSON`);
  return problems;
}

// ---------------------------------------------------------------- sondas (solo lectura)
const probes = {
  "R-07": () => {
    // IN_REVIEW 2026-12-13 (ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-
    // CORRECTION-001): identidad de factura = TIENDA + PROVEEDOR + NÚMERO
    // NORMALIZADO (decisión del propietario). La correctiva
    // 20261213120000 sustituye a las unicidades sin proveedor (B1 exacta
    // y R-07 20261208120000, supersede productiva documentada) y hace el
    // precheck de register_reception consciente del proveedor.
    // Regresión = la migración correctiva desaparece de main, la identidad
    // pierde al proveedor, o las claves dejan de ser IMMUTABLE.
    const dir = path.join(REPO, "supabase/migrations");
    let corrective = false, supplierIdentity = false, immutable = false, precheck = false;
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".sql")) continue;
        const c = read(path.join(dir, f));
        if (!c) continue;
        if (/20261213120000_receipts_supplier_invoice_identity_correction\.sql/.test(f)) {
          corrective = true;
          // La unicidad FINAL incluye al proveedor en la MISMA migración
          // correctiva (la histórica 20261208120000 se conserva por
          // integridad del replay pero está superseded en producción).
          if (/idx_receipts_store_supplier_invoice_normalized/.test(c)
              && /public\.normalize_supplier_key\(supplier\)/.test(c)
              && /public\.normalize_invoice_key\(reference_doc\)/.test(c)) supplierIdentity = true;
          // Precheck amigable consciente del proveedor (ERR_INVOICE_DUPLICATE).
          if (/normalize_supplier_key\(p_supplier\)/.test(c)) precheck = true;
        }
        if (/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(public\.)?normalize_invoice_key[\s\S]{0,200}IMMUTABLE/i.test(c)) immutable = true;
      }
    } catch { /* ignore */ }
    return { open: !(corrective && supplierIdentity && immutable && precheck), note: `identidad de factura tienda+proveedor+factura (decisión 2026-12-13): migración correctiva=${corrective}; unicidad con proveedor=${supplierIdentity}; función IMMUTABLE=${immutable}; precheck proveedor=${precheck} (todas true = riesgo cerrado)` };
  },
  "R-08": () => {
    // IN_REVIEW 2026-12-09 (reconciliación POS-002 en create_sale_v2 §13.8).
    // Regresión = una re-emisión POSTERIOR de create_sale_v2 pierde el guard
    // ERR_PAYMENT_DISTRIBUTION_MISMATCH, o la migración del fix desaparece.
    // Conservadora: mira la ÚLTIMA re-emisión por nombre de archivo (una
    // re-emisión futura sin el guard debe fallar aunque el fix antiguo
    // siga en el historial).
    const dir = path.join(REPO, "supabase/migrations");
    let latest = null, guard = false;
    try {
      const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
      for (const f of files) {
        const c = read(path.join(dir, f));
        if (!c) continue;
        if (/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(public\.)?create_sale_v2\b/i.test(c)) {
          latest = f;
          guard = /ERR_PAYMENT_DISTRIBUTION_MISMATCH/.test(c);
        }
      }
    } catch { /* ignore */ }
    const migration = exists(path.join(dir, "20261209120000_cp_pos002_payment_distribution_reconciliation.sql"));
    const ok = guard && migration;
    return { open: !ok, note: `reconciliación POS-002 (filas↔componentes): última re-emisión de create_sale_v2=${latest ?? "ninguna"}; guard ERR_PAYMENT_DISTRIBUTION_MISMATCH en ella=${guard}; migración del fix presente=${migration} (todas true = riesgo cerrado)` };
  },
  "R-09": () => {
    // IN_REVIEW 2026-12-11 (referencia de transferencia en componentes §13.8b).
    // Regresión = una re-emisión POSTERIOR de create_sale_v2 pierde el guard
    // ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED. Conservadora: mira la ÚLTIMA
    // re-emisión por nombre de archivo (una re-emisión futura sin el guard
    // debe fallar aunque el fix antiguo siga en el historial).
    const dir = path.join(REPO, "supabase/migrations");
    let latest = null, guard = false;
    try {
      const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
      for (const f of files) {
        const c = read(path.join(dir, f));
        if (!c) continue;
        if (/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(public\.)?create_sale_v2\b/i.test(c)) {
          latest = f;
          guard = /ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED/.test(c);
        }
      }
    } catch { /* ignore */ }
    const ok = guard;
    return { open: !ok, note: `referencia de transferencia en componentes (POS-003): última re-emisión de create_sale_v2=${latest ?? "ninguna"}; guard ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED en ella=${guard} (true = riesgo cerrado)` };
  },
  "R-30": () => {
    // OPS-001 — sincronía doc↔config de umbrales de cobertura (P2 Codex
    // #1912, comentario 5055506807). La versión anterior comprobaba presencia
    // GLOBAL de los 10 números (doc.includes(n+"%")): si un ámbito cambiaba a
    // un porcentaje ya documentado en OTRA fila (services 30→40 con 40% ya
    // presente en cost-engine) daba FALSO VERDE. Ahora cada ámbito se asocia a
    // SU fila documental y se compara el umbral EXACTO de esa fila, columna a
    // columna; filas ausentes/duplicadas/ambiguas y citas viejas del registro
    // también encienden la sonda. Lógica compartida (sonda y test importan el
    // MISMO parser): scripts/quality/lib/r30-coverage-doc-sync.mjs.
    const vit = read(path.join(REPO, "vitest.config.ts")) ?? "";
    const doc = read(path.join(REPO, "docs/branch-protection.md")) ?? "";
    const reg = (() => {
      try { return JSON.parse(read(path.join(REPO, "docs/quality/business-rules/risk-register.json")) ?? "null"); }
      catch { return null; }
    })();
    const r = compareCoverageDoc({ config: vit, doc, register: reg });
    return {
      open: !r.ok,
      note: `${r.detail}; ${r.ok ? "todas las filas coinciden con vitest.config.ts" : r.problems.join("; ")}`,
    };
  },
  "R-32": () => {
    const f = read(path.join(REPO, "src/lib/auth-middleware.ts")) ?? "";
    const warns = (f.match(/console\.warn\('\[withAuth\] SUPABASE_SERVICE_ROLE_KEY not configured/g) ?? []).length;
    return { open: warns > 0, note: `warnings fail-silent en withAuth: ${warns} (se esperan 0 si se remedia)` };
  },
  "R-23": () => {
    const dir = path.join(REPO, "supabase/migrations");
    let guard = 0, files = 0;
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".sql")) continue;
        const c = read(path.join(dir, f));
        files++;
        // señal precisa: CHECK de dominio sobre conversion_factor o validacion explicita <= 0 / invalid
        if (/CHECK\s*\([^)]{0,60}conversion_factor[^)]{0,40}>\s*0/i.test(c)) guard++;
        else if (/conversion_factor[^;\n]{0,40}<=\s*0/i.test(c) || /ERR_.*CONVERSION|CONVERSION_FACTOR.*(INVALID|VALID)/i.test(c)) guard++;
      }
    } catch { /* sin migraciones */ }
    return { open: guard === 0, note: `migraciones revisadas=${files}; guard preciso de conversion_factor=${guard} (0 = riesgo abierto)` };
  },
  "R-24": () => {
    // OPEN 2026-11-30 → ciclo diario 2026-12-18: INV-004 «Reservas con
    // expiración 24h» estaba MUERTA — release_expired_reservations() existe
    // desde 20260803000006 (cast 20260804000001; superficie REM-INV-6
    // 20260916000001) pero NADIE la ejecuta (pg_cron jamás agendado en el
    // stream; daily-audit.yml sin referencias) ⇒ reservas ACTIVE eternas de
    // transferencias PENDIENTE (stock bloqueado / confirmación atascada).
    // El fix (20261218130000) agenda el job pg_cron EXACTO documentado por
    // 20260803000006. Regresiones que encienden: la migración del scheduler
    // desaparece de main, el job deja de ser el EXACTO documentado, el guard
    // fail-safe de pg_cron se pierde, o una re-emisión FUTURA de la función
    // pierde la semántica de liberación (RELEASED/ACTIVE/expires_at<now()).
    const dir = path.join(REPO, "supabase/migrations");
    let fnSemantics = false, fnLatest = null, sched = false, schedGuard = false;
    try {
      const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
      for (const f of files) {
        const c = read(path.join(dir, f));
        if (!c) continue;
        // ÚLTIMA re-emisión de la función: debe conservar la semántica exacta
        if (/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(public\.)?release_expired_reservations\b/i.test(c)) {
          fnLatest = f;
          fnSemantics = /status\s*=\s*'RELEASED'/.test(c)
            && /status\s*=\s*'ACTIVE'/.test(c)
            && /expires_at\s*<\s*now\(\)/.test(c);
        }
        // scheduler: job EXACTO documentado en 20260803000006 + guard fail-safe
        if (/20261218130000_cp_inv004_reservation_expiry_scheduler\.sql/.test(f)) {
          sched = /cron\.schedule\(\s*'release_expired_reservations'\s*,\s*'0\s*\*\s*\*\s*\*\s*\*'\s*,\s*'SELECT public\.release_expired_reservations\(\)'\s*\)/.test(c);
          schedGuard = /pg_extension[\s\S]{0,120}extname\s*=\s*'pg_cron'/.test(c);
        }
      }
    } catch { /* sin migraciones */ }
    const ok = fnSemantics && sched && schedGuard;
    return { open: !ok, note: `INV-004 expiración 24h: semántica de liberación en la última re-emisión de la función=${fnSemantics} (${fnLatest ?? "ninguna"}); job pg_cron EXACTO agendado=${sched}; guard fail-safe pg_cron=${schedGuard} (todas true = riesgo cerrado)` };
  },
  "R-19": () => {
    const dir = path.join(REPO, "supabase/migrations");
    let restricted = false;
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".sql")) continue;
        const c = read(path.join(dir, f));
        const blocks = c.split(/(?=CREATE (?:OR REPLACE )?(?:POLICY|FUNCTION))/i);
        for (const b of blocks) {
          if (!/products_tenant_update/i.test(b)) continue;
          if (/(has_store_role_as|NOT\s+.*clerk|clerk[^;]{0,40}no|role\s*IN\s*\(\s*'?(admin|manager|encargado))/i.test(b)) restricted = true;
        }
        // R-19 cerrado por TRIGGER de guard (mision ADNEGOCIO-R19-PRICE-ROLE-ENFORCEMENT-001):
        // las policies RLS no comparan OLD vs NEW, por lo que el control de rol para
        // precios vive en catalog_guard_clerk_price_lock (BEFORE UPDATE en products y
        // product_variants) — se detecta por sus cuatro marcadores en la migracion.
        if (/catalog_guard_clerk_price_lock/i.test(c)
            && /ERR_CLERK_PRICE_CHANGE_FORBIDDEN/.test(c)
            && /trg_products_clerk_price_lock/i.test(c)
            && /trg_product_variants_clerk_price_lock/i.test(c)) restricted = true;
      }
    } catch { /* ignore */ }
    return { open: !restricted, note: `control de rol para precios presente=${restricted} (policy con filtro de rol o trigger catalog_guard_clerk_price_lock en products+product_variants; false = riesgo abierto; memberships simples NO cuentan)` };
  },
  "R-16": () => {
    const dir = path.join(REPO, "supabase/migrations");
    let dedup = false;
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".sql")) continue;
        const c = read(path.join(dir, f));
        if (/ALTER\s+TABLE\s+(public\.)?"?customers"?[\s\S]{0,240}UNIQUE/i.test(c) ||
            /UNIQUE[\s\S]{0,240}ON\s+(public\.)?"?customers"?/i.test(c) ||
            /create_customer_local|ERR_CUSTOMER_DUPLICATE/i.test(c)) dedup = true;
      }
    } catch { /* ignore */ }
    return { open: !dedup, note: `dedup/UNIQUE preciso sobre customers=${dedup} (false = riesgo abierto)` };
  },
  "R-34": () => {
    // SYS-001 — RLS versionado en roles / tax_configurations /
    // bulk_confirmation_tokens / idempotency_keys. La sonda v1 solo reconocía
    // dos formas regex laxas que NO casan con la forma canónica
    // `ALTER TABLE <tabla> ENABLE ROW LEVEL SECURITY` (el estado vivo medido
    // el 2026-12-19 es rls=true en las 4 con 0 migraciones — fuera de banda,
    // clase R-28/SYS-006). Ciclo 2026-12-19 (R-34): la sonda exige la forma
    // canónica EXACTA por tabla Y además las 3 policies fuera de banda
    // versionadas con su nombre exacto («Roles manage», «Roles select»,
    // bulk_tokens_owner_read; tax_configurations va completa por h0r+cta_family
    // e idempotency_keys es default-deny sin policies). Conservadora: un falso
    // «resuelto» es peor que un «abierto» sin señal.
    const dir = path.join(REPO, "supabase/migrations");
    const tables = ["roles", "tax_configurations", "bulk_confirmation_tokens", "idempotency_keys"];
    const requiredPolicies = ["Roles manage", "Roles select", "bulk_tokens_owner_read"];
    const enabled = [];
    const policiesFound = [];
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".sql")) continue;
        const c = read(path.join(dir, f)) ?? "";
        for (const t of tables) {
          if (enabled.includes(t)) continue;
          if (new RegExp(`ALTER\\s+TABLE\\s+(IF\\s+EXISTS\\s+)?(public\\.)?"?${t}"?\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, "i").test(c)) enabled.push(t);
        }
        for (const p of requiredPolicies) {
          if (policiesFound.includes(p)) continue;
          if (c.includes(`CREATE POLICY "${p}" ON public.roles`) || c.includes(`CREATE POLICY ${p} ON public.bulk_confirmation_tokens`)) policiesFound.push(p);
        }
      }
    } catch { /* ignore */ }
    const missing = tables.filter((t) => !enabled.includes(t));
    const missingPolicies = requiredPolicies.filter((p) => !policiesFound.includes(p));
    const open = missing.length > 0 || missingPolicies.length > 0;
    return {
      open,
      note: `RLS versionado (ALTER TABLE...ENABLE): ${enabled.join(",") || "ninguna"}; sin RLS versionado: ${missing.join(",") || "ninguna"}; policies fuera de banda versionadas: ${policiesFound.join(",") || "ninguna"}; faltan: ${missingPolicies.join(",") || "ninguna"}`,
    };
  },
  "R-12": () => {
    // DOC-001 — cobertura del validador global de transiciones. Sondas de las
    // migraciones 20261215150000 (M1, batería aislada 32/32) y
    // 20261216160000 (4ª superficie purchase_orders, batería aislada
    // ADNEGOCIO-R12-PURCHASE-ORDERS-RESIDUAL-CLOSURE-001). CERRADA la
    // cobertura 10/10 cuando ambas migraciones están íntegras; conservadora:
    // un falso «resuelto» es peor que un «abierto» sin señal.
    // Regresiones que encienden: migración de cobertura ausente, trigger
    // retirado de cualquiera de las 4 tablas cubiertas, mapa nuevo alterado,
    // semántica fail-closed perdida, mapa original (receipts) mutilado.
    const problems = [];
    // ── M1: received_services / issue_slips / cash_flow_documents ──
    const migM1File = path.join(REPO, "supabase/migrations/20261215150000_cp_doc001_transition_validator_coverage.sql");
    let migM1 = null;
    try { migM1 = read(migM1File); } catch { /* ignore */ }
    if (!migM1) problems.push("migración de cobertura 20261215150000 ausente");
    else {
      const covered = [
        ["received_services", "'received_services', jsonb_build_object("],
        ["issue_slips", "'issue_slips', jsonb_build_object("],
        ["cash_flow_documents", "'cash_flow_documents', jsonb_build_object("],
      ];
      for (const [tbl, marker] of covered) {
        if (!migM1.includes(marker)) problems.push(`mapa de ${tbl} ausente en la migración de cobertura M1`);
        const triggerRe = new RegExp(`CREATE\\s+TRIGGER\\s+trg_validate_\\w+_transition\\s+BEFORE\\s+UPDATE\\s+OF\\s+status\\s+ON\\s+public\\.${tbl}\\s+FOR\\s+EACH\\s+ROW\\s+EXECUTE\\s+FUNCTION\\s+public\\.fn_validate_document_transition\\('${tbl}'\\)`, "i");
        if (!triggerRe.test(migM1)) problems.push(`trigger de ${tbl} ausente o alterado (M1)`);
      }
      if (!/IF\s+\(v_valid_transitions->v_table_name\)\s+IS\s+NULL/i.test(migM1) ||
          (migM1.match(/NOT COALESCE\(/g) || []).length !== 2 ||
          !/ERR_INVALID_TRANSITION/.test(migM1)) problems.push("semántica fail-closed perdida en la re-emisión M1");
      if (!migM1.includes(`'pending',   '["confirmed","active","voided"]'::jsonb`)) problems.push("mapa original de receipts mutilado (regresión)");
      if (!migM1.includes(`'pending',   '["confirmed","reversed","voided"]'::jsonb`)) problems.push("mapa original de inventory_adjustments mutilado (regresión)");
    }
    // ── 4ª superficie: purchase_orders (20261216160000, PUR-001) ──
    const migPOFile = path.join(REPO, "supabase/migrations/20261216160000_cp_doc001_po_transition_coverage.sql");
    let migPO = null;
    try { migPO = read(migPOFile); } catch { /* ignore */ }
    if (!migPO) problems.push("migración de cobertura PO 20261216160000 ausente");
    else {
      if (!migPO.includes("'purchase_orders', jsonb_build_object(")) problems.push("mapa de purchase_orders ausente en la migración 20261216160000");
      const poTriggerRe = new RegExp(`CREATE\\s+TRIGGER\\s+trg_validate_po_transition\\s+BEFORE\\s+UPDATE\\s+OF\\s+status\\s+ON\\s+public\\.purchase_orders\\s+FOR\\s+EACH\\s+ROW\\s+EXECUTE\\s+FUNCTION\\s+public\\.fn_validate_document_transition\\('purchase_orders'\\)`, "i");
      if (!poTriggerRe.test(migPO)) problems.push("trigger de purchase_orders ausente o alterado (20261216160000)");
      // mapa PO = unión exacta de los guards vivos (sobreseto estricto R-12 §2)
      if (!migPO.includes(`'draft',     '["sent","partial","received","cancelled"]'::jsonb`)) problems.push("mapa PO: draft alterado");
      if (!migPO.includes(`'sent',      '["partial","received","cancelled"]'::jsonb`)) problems.push("mapa PO: sent alterado");
      if (!migPO.includes(`'partial',   '["received","cancelled"]'::jsonb`)) problems.push("mapa PO: partial alterado");
      if (!migPO.includes(`'received',  '[]'::jsonb`)) problems.push("mapa PO: received no terminal");
      if (!migPO.includes(`'cancelled', '[]'::jsonb`)) problems.push("mapa PO: cancelled no terminal");
      if (/SECURITY\s+DEFINER/i.test(migPO)) problems.push("validador re-emitido como DEFINER (regresión de INVOKER)");
    }
    return { open: problems.length > 0, note: problems.length
      ? `PROBLEMAS: ${problems.join("; ")}`
      : "cobertura DOC-001 10/10 completa: triggers del validador en las 4 superficies del hallazgo (received_services, issue_slips, cash_flow_documents, purchase_orders) — R-12 residual cerrado (misión ADNEGOCIO-R12-PURCHASE-ORDERS-RESIDUAL-CLOSURE-001)" };
  },
  "R-17": () => {
    // PRO-004/DOC-004 — baja lógica simétrica de terceros. CERRADO 2026-12-16
    // (migración 20261216120000; batería aislada 27/27). Conservadora: un
    // falso «resuelto» es peor que un «abierto» sin señal — enciende si el
    // guard desaparece, si el reset vuelve a borrar terceros físicamente, si
    // los guards fail-closed del reset se mutilan o si la maquinaria E2E
    // (e2e_hard_delete_store) pierde su mecanismo de desactivar triggers.
    const migFile = path.join(REPO, "supabase/migrations/20261216120000_cp_pro004_party_soft_delete_guard.sql");
    const problems = [];
    let mig = null;
    try { mig = read(migFile); } catch { /* ignore */ }
    if (!mig) problems.push("migración 20261216120000 ausente");
    else {
      if (!mig.includes("CREATE OR REPLACE FUNCTION public.prevent_hard_delete_party()")) problems.push("función guard ausente");
      if (!mig.includes("ERR_PARTY_HARD_DELETE_BLOCKED")) problems.push("mensaje fail-closed ausente");
      // exención E2E fail-closed: sin centinela ⇒ bloquear
      if (!/EXCEPTION\s+WHEN\s+OTHERS\s+THEN[\s\S]{0,80}v_isolated\s*:=\s*false/.test(mig)) problems.push("exención E2E no fail-closed");
      for (const [tbl, trg] of [["customers", "prevent_hard_delete_customer"], ["suppliers", "prevent_hard_delete_supplier"]]) {
        const re = new RegExp(`CREATE\\s+TRIGGER\\s+${trg}\\s+BEFORE\\s+DELETE\\s+ON\\s+public\\.${tbl}\\s+FOR\\s+EACH\\s+ROW\\s+EXECUTE\\s+FUNCTION\\s+public\\.prevent_hard_delete_party\\(\\)`, "i");
        if (!re.test(mig)) problems.push(`trigger de ${tbl} ausente o alterado`);
      }
      if (mig.includes("DELETE FROM customers WHERE store_id = target_store_id") ||
          mig.includes("DELETE FROM suppliers WHERE store_id = target_store_id")) problems.push("reset re-emitido aún borra terceros físicamente");
      if (!/UPDATE customers SET is_active = false[\s\S]*COALESCE\(is_active, true\)/.test(mig) ||
          !/UPDATE suppliers SET is_active = false[\s\S]*COALESCE\(is_active, true\)/.test(mig)) problems.push("baja lógica del reset ausente");
      for (const guard of ["ERR_UNAUTHORIZED", "ERR_MANAGEMENT_ACCESS_REQUIRED", "ERR_STORE_VALIDATION_UNAVAILABLE", "REVOKE ALL ON FUNCTION public.reset_store_data(uuid, boolean, uuid) FROM PUBLIC;"]) {
        if (!mig.includes(guard)) problems.push(`guard/ACL del reset mutilado: ${guard}`);
      }
      // la migración debe ser la ÚLTIMA que re-emite reset_store_data (viva)
      const dir = path.join(REPO, "supabase/migrations");
      const latest = exists(dir) ? readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()
        .filter((f) => (read(path.join(dir, f)) ?? "").includes("CREATE OR REPLACE FUNCTION public.reset_store_data(")).pop() : null;
      if (latest !== "20261216120000_cp_pro004_party_soft_delete_guard.sql") problems.push(`la re-emisión viva de reset_store_data NO es la de R-17 (última: ${latest})`);
    }
    // maquinaria E2E intacta (regresión = pierde su mecanismo)
    const e2eHd = read(path.join(REPO, "supabase/migrations/20261005120000_e2e_hard_delete_store.sql")) ?? "";
    if (!e2eHd || !e2eHd.includes("DISABLE TRIGGER") || !e2eHd.includes("DELETE FROM public.customers")) problems.push("maquinaria E2E e2e_hard_delete_store alterada");
    return { open: problems.length > 0, note: problems.length
      ? `PROBLEMAS: ${problems.join("; ")}`
      : `baja lógica simétrica OK: guard BEFORE DELETE en customers/suppliers (exención E2E por centinela, fail-closed en producción), reset con is_active=false y guards/ACL intactos, e2e_hard_delete_store intacto` };
  },
  "R-10": () => {
    // VERIFIED 2026-12-08 (PR #1742 incluía FASE 2 backend, no solo UI).
    // Regresión = la puerta server-side desaparece de las migraciones o la
    // lib de mapeo del error se elimina.
    const lib = read(path.join(REPO, "src/lib/pos/transfer-identity.ts")) ?? "";
    const libOk = /ERR_TRANSFER_IDENTITY_REQUIRED/.test(lib);
    let gate = false;
    try {
      for (const f of readdirSync(path.join(REPO, "supabase/migrations"))) {
        if (!f.endsWith(".sql")) continue;
        const c = read(path.join(path.join(REPO, "supabase/migrations"), f));
        if (c && /ERR_TRANSFER_IDENTITY_REQUIRED/.test(c)) { gate = true; break; }
      }
    } catch { /* ignore */ }
    return { open: !(libOk && gate), note: `puerta server-side de identidad del pagador: migracion con ERR_TRANSFER_IDENTITY_REQUIRED=${gate}; lib de mapeo=${libOk}` };
  },
  "R-18": () => {
    // VERIFIED 2026-12-08 (PILOT-007, PR #1798). Regresión = una mutación
    // directa de product_variants vuelve al cliente (hook) o la RPC
    // transaccional del historial de precios desaparece.
    const hook = read(path.join(REPO, "src/hooks/api/useProducts.ts")) ?? "";
    const svc = read(path.join(REPO, "src/server/productos/service.ts")) ?? "";
    const clientMutations = /\.from\(['"]product_variants['"]\)[^;]*\.(insert|update|upsert|delete)/i.test(hook);
    let rpc = false;
    try {
      for (const f of readdirSync(path.join(REPO, "supabase/migrations"))) {
        if (!f.endsWith(".sql")) continue;
        const c = read(path.join(path.join(REPO, "supabase/migrations"), f));
        if (c && /bulk_update_product_prices/.test(c)) { rpc = true; break; }
      }
    } catch { /* ignore */ }
    return { open: clientMutations || !rpc, note: `mutaciones cliente directas de variantes=${clientMutations} (se espera false); RPC bulk_update_product_prices=${rpc}; mutaciones server-side en service.ts=${/from\(['"]product_variants['"]\)/.test(svc)}` };
  },
  "R-21": () => {
    // OPEN con progreso parcial por lotes (LOTE 1 2026-12-13 · LOTE 2/BATCH 2
    // 2026-12-18). SEC-002: barrido incremental de primitivas de auth en
    // funciones SECURITY DEFINER. Regresión = el allowlist vuelve a crecer
    // (>=120 entradas), el gate pierde el marcador ERR_UNAUTHORIZED_STORE
    // (falsos positivos de vuelta), o una migración de lote desaparece de
    // main / pierde la barrera o una rama de la semántica decidida.
    let allowSize = -1;
    try {
      const a = JSON.parse(read(path.join(REPO, "ci-gate-allowlist.json")) ?? "{}");
      allowSize = (a.security_definer_without_auth_check || []).length;
    } catch { /* ignore */ }
    const gate = read(path.join(REPO, "scripts/ci-gate-sql-checks.js")) ?? "";
    const marker = /'%ERR_UNAUTHORIZED_STORE%'/.test(gate);
    const dir = path.join(REPO, "supabase/migrations");
    let mig = null, barrier = false, fns = 0;
    let mig2 = null, barrier2 = false, semantics2 = false;
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".sql")) continue;
        const c = read(path.join(dir, f));
        if (c && /20261213140000_cp_sec002_auth_primitive_lot1/.test(f)) {
          mig = f;
          fns = (c.match(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(public\.)?(get_cash_shift_expected|get_worker_commission_summary)\s*\(/gi) || []).length;
          barrier = (c.match(/ERR_UNAUTHORIZED_STORE/g) || []).length >= 4; // barrera ×3 + guard DO
        }
        if (c && /20261218120000_cp_sec002_auth_primitive_lot2/.test(f)) {
          mig2 = f;
          barrier2 = (c.match(/ERR_UNAUTHORIZED_STORE/g) || []).length >= 3; // barrera ×2 (NULL/store) + guard DO
          semantics2 = /is_admin/.test(c) && /has_store_access/.test(c)
            && /v_global_operation_dates/.test(c) // cálculo original preservado
            && /LANGUAGE\s+plpgsql/i.test(c);     // conversión para alojar la barrera
        }
      }
    } catch { /* ignore */ }
    const ok = allowSize > 0 && allowSize <= 119 && marker && fns === 2 && barrier
      && !!mig2 && barrier2 && semantics2;
    return { open: !ok, note: `SEC-002 barrido por lotes (LOTE 1 + LOTE 2): allowlist=${allowSize} (esperado <=119); marcador ERR_UNAUTHORIZED_STORE en el gate=${marker}; LOTE 1=${mig ?? "ausente"} (${fns}/2 funciones, barrera=${barrier}); LOTE 2=${mig2 ?? "ausente"} (barrera=${barrier2}, semántica NULL/store+plpgsql=${semantics2})` };
  },
  "R-33": () => {
    // REP-001/FIN-002 — tres definiciones de «pagado» (columna desnormalizada
    // del trigger, calculador TS CxP, elegibilidad SQL del cash report). Sonda
    // estructural de la INVARIANTE de coherencia (expediente
    // docs/audits/R-33-PAID-DEFINITIONS-CANONICAL-MAP-20261214/): enciende si
    // una re-emisión pierde una rama del trigger (regresión clase R-01), si
    // desaparece un RPC del motor, si aparece un writer TS directo fuera del
    // fallback documentado o si se pierde el neteo de reversas. Conservadora:
    // el cierre real (fuente canónica única) es decisión del propietario.
    const problems = [];
    const migs = (sh("ls supabase/migrations/*.sql") ?? "").split("\n").filter(Boolean);
    let lastTrigger = null, lastCash = null;
    const rpcSeen = {
      register_supplier_payment: false, register_supplier_payment_batch: false,
      register_ot_payment_batch: false, reverse_supplier_payment: false,
      register_sale_receivable_payment: false,
    };
    for (const f of migs) {
      const c = read(path.join(REPO, f)) ?? "";
      if (!c) continue;
      if (/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(public\.)?update_payment_status\s*\(/i.test(c)) lastTrigger = { f, c };
      if (/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(public\.)?get_cash_report\s*\(/i.test(c)) lastCash = { f, c };
      for (const k of Object.keys(rpcSeen)) {
        if (new RegExp(`CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+(public\\.)?${k}\\s*\\(`, "i").test(c)) rpcSeen[k] = true;
      }
    }
    if (!lastTrigger) problems.push("sin definición de update_payment_status en el stream");
    else {
      const branches = [
        ["receipt", /v_ref_type\s*=\s*'receipt'/],
        ["service", /v_ref_type\s*=\s*'service'/],
        ["production_order|work", /v_ref_type\s+IN\s*\('production_order',\s*'work'\)/],
        ["sale", /v_ref_type\s*=\s*'sale'/],
      ];
      for (const [name, re] of branches) {
        if (!re.test(lastTrigger.c)) problems.push(`update_payment_status (${lastTrigger.f.split("/").pop()}) perdió la rama ${name} (regresión clase R-01)`);
      }
    }
    for (const [k, seen] of Object.entries(rpcSeen)) {
      if (!seen) problems.push(`RPC del motor ausente: ${k}`);
    }
    const fallback = "src/app/api/cash-report/adjustments/route.ts"; // ref_type='adjustment', solo si falta el RPC 20261026000000 (expediente §2)
    const tsWriters = [];
    for (const out of [sh("grep -rIl \"from('payment_transactions')\" src --include='*.ts' --include='*.tsx' 2>/dev/null") ?? ""]) {
      for (const f of out.split("\n").filter(Boolean)) {
        const c = read(path.join(REPO, f)) ?? "";
        if (/\.insert\(|\.upsert\(/.test(c) && f !== fallback) tsWriters.push(f);
      }
    }
    if (tsWriters.length) problems.push(`writers TS directos sobre payment_transactions fuera del fallback documentado: ${tsWriters.join(", ")}`);
    const calc = read(path.join(REPO, "src/lib/accounts-payable/calculator.ts")) ?? "";
    if (!calc) problems.push("calculador CxP ausente (FIN-002 certificada)");
    else if (!/direction\s*===\s*'reversal'/.test(calc) || !/paid\s*-=/.test(calc)) problems.push("calculador CxP perdió el neteo de reversas (FIN-002 certificada)");
    for (const consumer of ["src/app/api/accounts-payable/route.ts", "src/app/api/accounts-payable/export/route.ts"]) {
      const c = read(path.join(REPO, consumer)) ?? "";
      if (!c || !/accounts-payable\/calculator/.test(c)) problems.push(`${consumer} no consume el calculador canónico`);
    }
    if (!lastCash) problems.push("sin definición de get_cash_report en el stream");
    else {
      const guards = (lastCash.c.match(/status NOT IN \('voided'/g) || []).length;
      if (guards < 2) problems.push(`get_cash_report (${lastCash.f.split("/").pop()}) perdió guards de documentos anulados (tiene ${guards})`);
      if (!/payment_reversals/.test(lastCash.c)) problems.push(`get_cash_report (${lastCash.f.split("/").pop()}) perdió el bloque payment_reversals (neteo ENERVIDA)`);
    }
    return { open: problems.length > 0, note: problems.length ? problems.join("; ") : `coherencia «pagado» OK: trigger=${lastTrigger ? lastTrigger.f.split("/").pop() : "?"} con 4 ramas; 5 RPCs del motor vivos; 0 writers TS fuera del fallback documentado; calculador CxP netea reversas; get_cash_report=${lastCash ? lastCash.f.split("/").pop() : "?"} con guards ENERVIDA` };
  },
  "R-22": () => {
    // SEC-002/SYS-002 — rutas API: zod / auth middleware / CSRF / rate-limit /
    // dev bypass. Cerrado 2026-12-20 por reconciliación con evidencia externa
    // fusionada: zod+auth = gates CI Check 4/5 fail-closed (SEC-003, PR #1734);
    // CSRF+rate-limit = F10 (PR #1891, merge fbe6075fa, cierre #1893): 63→3
    // escrituras sin CSRF y 29→3 sin rate-limit con 3 exclusiones justificadas
    // (2 webhooks firmados + stub 410) allowlisteadas en el propio gate;
    // dev bypass = guard doble en src/lib/auth.ts (opt-in explícito + bloqueo
    // de producción) + batería auth-fail-closed. Sonda conservadora: ejecuta el
    // gate de seguridad TS COMPLETO en vivo (checks 4-7) y exige PASSED; además
    // verifica que el guard dev bypass y la batería siguen presentes. Un falso
    // «resuelto» es peor que un «abierto» sin señal.
    const problems = [];
    const gate = path.join(REPO, "scripts/ci-gate-ts-checks.js");
    if (!exists(gate)) problems.push("gate de seguridad TS ausente");
    else {
      const out = sh("node " + JSON.stringify(gate) + " 2>&1");
      if (!out || !out.includes("All TypeScript security checks PASSED")) {
        problems.push("gate de seguridad TS no PASSED (regresión de zod/auth/CSRF/rate-limit)");
      } else {
        for (const m of ["Check 4", "Check 5", "Check 6", "Check 7"]) {
          if (!out.includes(m)) problems.push("gate sin " + m);
        }
      }
    }
    let auth = null;
    try { auth = read(path.join(REPO, "src/lib/auth.ts")); } catch { /* ignore */ }
    if (!auth || !/ENABLE_DEV_BYPASS\s*===\s*['"]true['"]/.test(auth)) {
      problems.push("guard dev bypass sin opt-in explícito en src/lib/auth.ts");
    } else if (!/NODE_ENV\s*!==\s*['"]production['"]/.test(auth)) {
      problems.push("guard dev bypass sin bloqueo de producción");
    }
    if (!exists(path.join(REPO, "src/__tests__/integration/auth-fail-closed.test.ts"))) {
      problems.push("batería auth-fail-closed ausente");
    }
    return {
      open: problems.length > 0,
      note: problems.length ? problems.join("; ") : "gates TS de seguridad (checks 4-7: zod/auth/CSRF/rate-limit) PASSED en vivo; guard dev bypass (opt-in + no producción) presente; batería auth-fail-closed presente",
    };
  },
  "R-35": () => {
    const patterns = [/github_pat_[A-Za-z0-9_]{20,}/, /sb_secret_[A-Za-z0-9_\-]{10,}/, /sbp_[A-Za-z0-9_]{20,}/, /AIzaSy[A-Za-z0-9_\-]{20,}/];
    const hits = [];
    let tracked = [];
    try { tracked = sh("git ls-files").split("\n").filter(Boolean); } catch { /* ignore */ }
    for (const f of tracked) {
      if (!/\.(ts|tsx|js|cjs|mjs|md|json|sql|sh|ya?ml|txt)$/.test(f)) continue;
      const c = read(path.join(REPO, f));
      if (!c) continue;
      for (const p of patterns) if (p.test(c)) hits.push(f);
    }
    const envIgnored = sh("git check-ignore -q .env && echo si") === "si";
    return { open: true, note: `secretos en archivos versionados=${hits.length ? hits.join(",") : "0 (correcto)"}; .env ignorado=${envIgnored}. El riesgo se considera OPEN mientras exista rotacion pendiente (ver nota del JSON)`, secret_hits: hits };
  },
  "R-36": () => {
    // OPS-002 — protección real de main (reabierto por regresión 2026-12-25).
    // Hueco corregido: el probe anterior solo contaba ABIERTO con HTTP 404 de
    // /branches/main/protection; un 403 de plan (repo privado en el plan
    // gratuito) se trataba como CERRADO — exactamente el caso en que la
    // protección aplicada el 12-12 desapareció al volver el repo a privado.
    // §9 conservadora: se exige protected===true vía GET /branches/main
    // (endpoint legible con PAT estándar); 403/404/error = abierto.
    if (!process.env.REMOTE_CHECK) {
      return { open: true, note: "verificacion local conservadora (sin REMOTE_CHECK no se puede confirmar la proteccion). Contra GitHub: REMOTE_CHECK=1 GITHUB_PAT=<pat> node scripts/quality/risk-scan.mjs --probe R-36" };
    }
    try {
      const out = execSync("curl -s -H \"Authorization: Bearer $GITHUB_PAT\" https://api.github.com/repos/Nardian90/Costpro/branches/main", { encoding: "utf8" });
      const prot = (JSON.parse(out) || {}).protected;
      const ok = prot === true;
      return { open: !ok, note: `GET branches/main -> protected=${prot} (se exige true; false / 403 de plan / error = abierto — leccion 2026-12-25: el repo volvio a privado y la proteccion aplicada el 12-12 se perdio)` };
    } catch (e) {
      return { open: true, note: "verificacion remota fallo: " + e.message.slice(0, 120) };
    }
  },
  "R-37": () => {
    // OPS-003 — heap explícito del TypeCheck de CI (cierre 2026-12-21).
    // Cerrado por reconciliación con el fix ya vivo en main vía otra ruta
    // (fc313a962 + 21eb6ed01 #1896 + a23f20c44 #1898 — «ADNEGOCIO-PR-CI-
    // RECOVERY-001», contenido idéntico al head del PR #1895, cerrado como
    // superseded). Sonda conservadora (§9): exige heap >=4096 EN el paso
    // TypeCheck de ci.yml (no en cualquier parte del workflow, y no basta con
    // que lo lleve el paso build). Si desaparece, el OOM del runner (exit 134
    // «Reached heap limit», 5× el 2026-12-20 en PR #1894) vuelve y el riesgo
    // se considera abierto.
    const problems = [];
    const ci = read(path.join(REPO, ".github/workflows/ci.yml"));
    if (!ci) {
      problems.push(".github/workflows/ci.yml ausente");
    } else {
      const lines = ci.split("\n");
      const start = lines.findIndex((l) => /-\s*name:\s*TypeCheck\b/.test(l));
      if (start < 0) {
        problems.push("paso TypeCheck no encontrado en ci.yml");
      } else {
        let end = start + 1;
        while (end < lines.length && !/^\s*-\s*name:/.test(lines[end])) end++;
        const block = lines.slice(start, end).join("\n");
        const runLine = block.split("\n").find((l) => /\brun:/.test(l)) ?? "";
        const m = runLine.match(/--max-old-space-size=(\d+)/);
        if (!/NODE_OPTIONS/.test(runLine)) {
          problems.push("paso TypeCheck sin NODE_OPTIONS (run: '" + runLine.trim().slice(0, 120) + "')");
        } else if (!m || parseInt(m[1], 10) < 4096) {
          problems.push("paso TypeCheck con heap <4096 (--max-old-space-size=" + (m ? m[1] : "ausente") + ")");
        }
      }
    }
    return {
      open: problems.length > 0,
      note: problems.length ? problems.join("; ") : "ci.yml: el paso TypeCheck lleva NODE_OPTIONS con heap >=4096 (pin R-37; valor idéntico al del paso build)",
    };
  },

  "R-27": () => {
    // SYS-003 — split-brain realtime/cron del auto-publish (cierre 2026-12-23).
    // Cerrado por reconciliación (precedente R-05/R-06/R-37): el defecto original
    // «cron de auto-publish sin scheduler activo (funcionalidad muerta en
    // silencio); 2 stacks realtime» quedó resuelto por CP-INFRA-002 (2026-10-23,
    // commit 9982b5f4f, anterior a la creación del registro v1): los crons de
    // auto-publish salieron de vercel.json, los endpoints quedaron fail-closed
    // con respuesta EXPLÍCITA 'disabled' (auth SEC-TS-02·H4 + bandera), los
    // pollers pm2 quedaron comentados y existe runbook de reactivación con el
    // re-cableado del scheduler documentado (docs/CP-INFRA-002-REACTIVACION.md
    // §4-§5). El «2 stacks realtime» quedó coherente: WhatsApp = Socket.IO gated
    // por MESSAGING_REALTIME_ENABLED (server.ts), Telegram = Supabase Realtime.
    // Sonda conservadora (§9): falla si (a) vercel.json declara un cron cuyo
    // route.ts no existe (cron muerto de vuelta), (b) un endpoint de auto-publish
    // pierde su auth fail-closed, su guarda de bandera o la respuesta 'disabled'
    // (silencio de vuelta), (c) readFlag deja de ser default-false (reactivación
    // encubierta), (d) server.ts adjunta el Socket.IO de WhatsApp sin guarda.
    const problems = [];
    const vercel = read(path.join(REPO, "vercel.json"));
    if (!vercel) {
      problems.push("vercel.json ausente");
    } else {
      let crons = [];
      try {
        crons = JSON.parse(vercel).crons ?? [];
      } catch {
        problems.push("vercel.json no parsea como JSON");
      }
      for (const c of crons) {
        const routeFile = path.join(REPO, "src/app", String(c.path).replace(/^\/+/, ""), "route.ts");
        if (!exists(routeFile)) problems.push("cron de vercel.json sin ruta viva: " + c.path);
      }
    }
    const endpoints = [
      ["src/app/api/cron/telegram-auto-publish/route.ts", "TELEGRAM_AUTOPUBLISH_ENABLED"],
      ["src/app/api/cron/whatsapp-auto-publish/route.ts", "WHATSAPP_AUTOPUBLISH_ENABLED"],
    ];
    // REV. P2 Codex 2026-12-23 («Verify that cron authorization is actually
    // enforced») + ronda 2 (2026-12-24: «bind the rejection check to the
    // unauthorized branch», «verify that the auto-publish flag gates
    // protected work») + ronda 5 (2026-12-24: «Ignore quoted text when
    // detecting an auth rejection»): la PRESENCIA de referencias no demuestra
    // nada — ni del helper, ni de la bandera — y el TEXTO CITADO (cadenas y
    // comentarios) NO es código ejecutable. La sonda exige CONTROL DE FLUJO
    // EFECTIVO sobre código EJECUTABLE:
    //   (1) llamada real al helper en el handler (await ... ()),
    //   (2) guarda condicional sobre el resultado (!auth.authorized | === false),
    //   (3) rechazo TERMINANTE 401/403 DENTRO del bloque de la guarda (return
    //       balanceado por llaves del bloque — un 401 en otra rama no cuenta;
    //       loguear-y-seguir no cuenta; un «return» DENTRO de una cadena o
    //       comentario no cuenta),
    //   (4) la guarda ANTES de la primera operación protegida (createClient /
    //       .from(...) / publishProductTo*),
    //   (5) la bandera de auto-publish GATEA el trabajo protegido: rama
    //       if (!FLAG) que RETORNA 'disabled' antes de la primera operación
    //       protegida (una referencia para logging no cuenta; un «return
    //       'disabled'» citado dentro de una cadena de log no cuenta).
    //
    // P2-A (ronda 5): en lugar de sumar expresiones regulares frágiles, el
    // análisis usa un LÉXICO MÍNIMO que produce DOS vistas de la MISMA
    // longitud del fuente (los índices son intercambiables entre ambas):
    //   · inert:    comentarios y CONTENIDO de cadenas/plantillas
    //               neutralizados (espacios) — solo queda código ejecutable.
    //               Para TODO análisis estructural (guardas, returns, llaves,
    //               anclas, posiciones). Una cadena «console.warn('return {
    //               status: 401 }')» queda reducida a espacios: jamás puede
    //               satisfacer un chequeo estructural.
    //   · readable: solo comentarios neutralizados — las cadenas quedan
    //               intactas. Únicamente para verificar VALORES (status: 401
    //               numérico o 'disabled' como valor de respuesta) anclados a
    //               posiciones ESTRUCTURALES halladas en inert.
    const lexViews = (code) => {
      const n = code.length;
      const inert = code.split("");
      const readable = code.split("");
      let i = 0;
      let state = "code"; // code | line | block | squote | dquote | template | regex
      let prevSig = ""; // último caracter significativo del estado code (para disambiguar / regex vs división)
      let regexClass = false; // dentro de una clase de caracteres de un literal regex (ronda 17)
      let tplPrevSig = "";
      // Ronda 18 (P2 «Recognize regex literals after case»): tras una PALABRA
      // CLAVE que inicia expresión (case/return/typeof/…), un '/' abre un
      // literal regex, no una división — aunque el carácter previo sea de
      // palabra. Se extrae la palabra que termina justo antes del '/'.
      const EXPR_START_KEYWORDS = new Set(["case", "return", "typeof", "delete", "void", "in", "of", "instanceof", "do", "else", "new", "await", "yield", "throw"]);
      // Ronda 19 (P2 «Skip block comments when detecting regex-start
      // keywords»): al localizar la palabra previa se saltan también los
      // COMENTARIOS («case /* nota */ /…/»): la palabra clave sigue siendo
      // case aunque el regex venga tras un comentario.
      const wordBefore = (codeStr, idx) => {
        let j = idx - 1;
        while (j >= 0) {
          while (j >= 0 && /\s/.test(codeStr[j])) j--;
          if (j < 0) break;
          if (j >= 1 && codeStr[j] === "/" && codeStr[j - 1] === "*") {
            // fin de un comentario de bloque: retroceder hasta su apertura
            // (la apertura «/*» ocupa j-1..j tras el while: saltarla completa)
            j -= 2;
            while (j >= 1 && !(codeStr[j - 1] === "/" && codeStr[j] === "*")) j--;
            j -= 2;
            continue;
          }
          if (j >= 1 && codeStr[j] === "/" && codeStr[j - 1] === "/") {
            // comentario de línea: retroceder hasta el salto previo
            while (j >= 0 && codeStr[j] !== "\n") j--;
            continue;
          }
          break;
        }
        const end = j + 1;
        while (j >= 0 && /[A-Za-z0-9_$]/.test(codeStr[j])) j--;
        return { word: codeStr.slice(j + 1, end), start: j + 1 };
      }; // último caracter significativo del código DENTRO de una interpolación (ronda 16)
      const tplStack = []; // profundidades de interpolación ${…} para plantillas anidadas (ronda 12)
      while (i < n) {
        const ch = code[i];
        const nx = i + 1 < n ? code[i + 1] : "";
        if (state === "code") {
          if (ch === "/" && nx === "/") { state = "line"; inert[i] = inert[i + 1] = " "; readable[i] = readable[i + 1] = " "; i += 2; continue; }
          if (ch === "/" && nx === "*") { state = "block"; inert[i] = inert[i + 1] = " "; readable[i] = readable[i + 1] = " "; i += 2; continue; }
          // Ronda 9 (P2 «Mask regex literals»): un '/' en posición de
          // EXPRESIÓN inicia un literal regex (p. ej. /return\s+\{ status:
          // 401\}/): su contenido NO es código ejecutable — se neutraliza en
          // ambas vistas (como una cadena). Posición de expresión = el último
          // caracter significativo NO puede terminar una expresión (si no,
          // es división: a / b).
          if (ch === "/" && (!/[[\w$)\]"]/.test(prevSig) || EXPR_START_KEYWORDS.has(wordBefore(code, i).word))) { state = "regex"; regexClass = false; inert[i] = " "; readable[i] = " "; i += 1; continue; }
          if (ch === "'") { state = "squote"; inert[i] = " "; i += 1; continue; }
          if (ch === '"') { state = "dquote"; inert[i] = " "; i += 1; continue; }
          if (ch === "`") { state = "template"; inert[i] = " "; i += 1; continue; }
          if (!/\s/.test(ch)) prevSig = ch;
          i += 1; continue;
        }
        if (state === "regex") {
          // literal regex: hasta el '/' de cierre sin escapar (los flags tras
          // el cierre son inofensivos); neutralizado en ambas vistas.
          // Ronda 17 (P2 «Track regex character classes before treating
          // slash as a terminator»): un '/' DENTRO de una clase de
          // caracteres [/.../] NO cierra el regex — sin esto, el patrón
          // restante se escanea como código y puede falsear evidencia.
          if (ch === "\\") { inert[i] = inert[i + 1] = " "; readable[i] = readable[i + 1] = " "; i += 2; continue; }
          if (ch === "[" && !regexClass) { regexClass = true; inert[i] = " "; readable[i] = " "; i += 1; continue; }
          if (ch === "]" && regexClass) { regexClass = false; inert[i] = " "; readable[i] = " "; i += 1; continue; }
          if (ch === "/" && !regexClass) { inert[i] = " "; readable[i] = " "; state = "code"; prevSig = "/"; i += 1; continue; }
          if (ch === "\n") { state = "code"; prevSig = ""; regexClass = false; i += 1; continue; } // regex no cruza líneas: era división rota
          inert[i] = " "; readable[i] = " "; i += 1; continue;
        }
        if (state === "line") {
          if (ch === "\n" || ch === "\r") { state = "code"; i += 1; continue; }
          inert[i] = " "; readable[i] = " "; i += 1; continue;
        }
        if (state === "block") {
          if (ch === "*" && nx === "/") { inert[i] = inert[i + 1] = " "; readable[i] = readable[i + 1] = " "; state = "code"; i += 2; continue; }
          if (ch === "\n") { inert[i] = ch; readable[i] = ch; i += 1; continue; } // saltos conservados
          inert[i] = " "; readable[i] = " "; i += 1; continue;
        }
        // cadenas: readable las conserva intactas; inert neutraliza contenido
        // y delimitadores (las llaves/paréntesis citados NO cuentan para el
        // balance estructural).
        // Ronda 12 (P2 «Inspect executable template interpolation bodies»):
        // las INTERPOLACIONES ${…} de plantillas SÍ son código ejecutable —
        // su contenido se CONSERVA en inert (una operación protegida dentro
        // de `${…}` corre en runtime). Solo el TEXTO literal de la plantilla
        // queda neutralizado. Plantillas anidadas soportadas con pila.
        if (state === "squote" || state === "dquote") {
          if (ch === "\\") { inert[i] = inert[i + 1] = " "; i += 2; continue; }
          if ((state === "squote" && ch === "'") || (state === "dquote" && ch === '"')) { inert[i] = " "; state = "code"; i += 1; continue; }
          inert[i] = " "; i += 1; continue;
        }
        if (state === "template") {
          if (ch === "\\") { inert[i] = inert[i + 1] = " "; i += 2; continue; }
          // el cierre de una plantilla ANIDADA (abierta dentro de una
          // interpolación) vuelve a la interpolación, no a code
          if (ch === "`") { inert[i] = " "; state = tplStack.length > 0 ? "templateExpr" : "code"; i += 1; continue; }
          if (ch === "$" && nx === "{") {
            inert[i] = " "; inert[i + 1] = " ";
            tplStack.push(1); tplPrevSig = ""; state = "templateExpr"; i += 2; continue;
          }
          inert[i] = " "; i += 1; continue;
        }
        if (state === "templateExpr") {
          // Ronda 15 (P2 «Lex nested strings and comments inside template
          // interpolations»): dentro de una interpolación también hay
          // cadenas y comentarios — sus llaves NO cierran la interpolación
          // y su contenido NO es código. Se lexean con sub-estados propios.
          if (ch === "'") { inert[i] = " "; state = "tplExprSquote"; i += 1; continue; }
          if (ch === '"') { inert[i] = " "; state = "tplExprDquote"; i += 1; continue; }
          if (ch === "/" && nx === "/") { inert[i] = inert[i + 1] = " "; state = "tplExprLine"; i += 2; continue; }
          if (ch === "/" && nx === "*") { inert[i] = inert[i + 1] = " "; state = "tplExprBlock"; i += 2; continue; }
          // Ronda 16 (P2 «Lex regex literals before counting interpolation
          // braces»): un literal regex DENTRO de la interpolación (posición
          // de expresión: el último caracter significativo previo no termina
          // una expresión) — sus llaves NO cuentan. P. ej.
          // \${/}/.test('x') ? 'ok' : await createClient(…)…}: el '}' del
          // regex no cierra la interpolación.
          if (ch === "/" && (!/[[\w$)\]"]/.test(tplPrevSig) || EXPR_START_KEYWORDS.has(wordBefore(code, i).word))) {
            inert[i] = " "; i += 1;
            let inClass = false; // ronda 17: '/' dentro de [/.../] no cierra
            while (i < n) {
              if (code[i] === "\\") { inert[i] = inert[i + 1] = " "; i += 2; continue; }
              if (code[i] === "[" && !inClass) { inClass = true; inert[i] = " "; i += 1; continue; }
              if (code[i] === "]" && inClass) { inClass = false; inert[i] = " "; i += 1; continue; }
              if (code[i] === "/" && !inClass) { inert[i] = " "; i += 1; break; }
              if (code[i] === "\n") break; // regex no cruza líneas
              inert[i] = " "; i += 1;
            }
            tplPrevSig = "/";
            continue;
          }
          if (ch === "{") { tplStack[tplStack.length - 1]++; tplPrevSig = ch; i += 1; continue; }
          if (ch === "}") {
            tplStack[tplStack.length - 1]--;
            if (tplStack[tplStack.length - 1] === 0) { tplStack.pop(); inert[i] = " "; state = "template"; i += 1; continue; }
            tplPrevSig = ch; i += 1; continue;
          }
          if (ch === "`") { state = "template"; i += 1; continue; } // plantilla anidada
          // contenido de la interpolación: código EJECUTABLE — se conserva en inert
          if (!/\s/.test(ch)) tplPrevSig = ch;
          i += 1; continue;
        }
        if (state === "tplExprSquote" || state === "tplExprDquote") {
          if (ch === "\\") { inert[i] = inert[i + 1] = " "; i += 2; continue; }
          if ((state === "tplExprSquote" && ch === "'") || (state === "tplExprDquote" && ch === '"')) { inert[i] = " "; state = "templateExpr"; tplPrevSig = "'"; i += 1; continue; }
          if (ch === "\n") { state = "templateExpr"; i += 1; continue; } // cadena rota
          inert[i] = " "; i += 1; continue;
        }
        if (state === "tplExprLine") {
          if (ch === "\n") { state = "templateExpr"; i += 1; continue; }
          inert[i] = " "; i += 1; continue;
        }
        if (state === "tplExprBlock") {
          if (ch === "*" && nx === "/") { inert[i] = inert[i + 1] = " "; state = "templateExpr"; i += 2; continue; }
          inert[i] = " "; i += 1; continue;
        }
      }
      return { inert: inert.join(""), readable: readable.join("") };
    };
    // ¿La condición `if (…)` del índice dado es una rama DESHABILITADA?
    // P2-B (ronda 5: «Treat explicit-false conditions as disabled realtime
    // branches») + P2 ronda 6 («Treat OR-based flag conditions as
    // unclassified»): SOLO se clasifica lo PROBABLE — las ramas cuya ejecución
    // está condicionada por el flag de forma demostrable:
    //   · DESHABILITADA (se ejecuta solo con bandera false): `!var`,
    //     `var === false`, `var !== true`, y conjunciones `&&` donde TODOS los
    //     conjuntos prueban deshabilitada.
    //   · HABILITADA (se ejecuta solo con bandera true): `var`, `var === true`,
    //     `var !== false`, y conjunciones `&&` donde TODOS prueban habilitada.
    //   · CUALQUIER disyunción `||` (p. ej. `!var || forceRealtime` adjunta con
    //     la bandera false si force es true) y toda condición mixta/compuesta
    //     no demostrable → NULL (no clasificable — la sonda exige análisis
    //     manual: fail-closed, nunca verde por omisión).
    // Operar sobre inert (sin cadenas) evita que un texto citado falsifique la
    // clasificación.
    const splitTopLevel = (cond, sep) => {
      // separa por `sep` (&& u ||) SOLO al nivel 0 de paréntesis
      const out = [];
      let d = 0, start = 0, i = 0;
      while (i < cond.length) {
        const ch = cond[i];
        if (ch === "(") d++;
        else if (ch === ")") d--;
        else if (d === 0 && cond.startsWith(sep, i)) {
          out.push(cond.slice(start, i));
          i += sep.length;
          start = i;
          continue;
        }
        i++;
      }
      out.push(cond.slice(start));
      return out;
    };
    const isDisabledBranch = (inertCode, ifIdx, varName) => {
      const open = inertCode.indexOf("(", ifIdx);
      let depth = 0;
      const limit = Math.min(inertCode.length, open + 2000);
      let close = -1;
      for (let i = open; i < limit; i++) {
        if (inertCode[i] === "(") depth++;
        else if (inertCode[i] === ")") { depth--; if (depth === 0) { close = i; break; } }
      }
      if (close < 0) return null; // condición sin cerrar: no clasificable
      const cond = inertCode.slice(open + 1, close);
      const v = varName.replace(/[^A-Za-z0-9_$]/g, "");
      const classify = (atom) => {
        const a = atom.trim();
        if (a === "!" + v) return true;                       // !var
        if (a === v + " === false") return true;              // var === false
        if (a === v + " !== true") return true;                // var !== true
        if (a === v) return false;                            // var (habilitada)
        if (a === v + " === true") return false;               // var === true
        if (a === v + " !== false") return false;             // var !== false
        return undefined;                                      // no decide sobre var
      };
      // Toda disyunción || sobre var (u otra cosa) es NO DEMOSTRABLE: la rama
      // puede ejecutarse con la bandera en el estado contrario.
      if (splitTopLevel(cond, "||").length > 1) return null;
      const conjuncts = splitTopLevel(cond, "&&");
      if (conjuncts.length === 1) return classify(conjuncts[0]) ?? null;
      // conjunción &&: TODOS los conjuntos deben clasificar IGUAL para poder
      // afirmar algo sobre la bandera; si alguno no decide → no clasificable.
      let acc;
      for (const cj of conjuncts) {
        const c = classify(cj);
        if (c === undefined) return null;
        if (acc === undefined) acc = c;
        else if (acc !== c) return null; // mezcla habilitada/deshabilitada
      }
      return acc ?? null;
    };
    const braceBlockEnd = (code, fromIdx, maxRange = 4000) => {
      // Índice de la llave que CIERRA el bloque abierto por la primera '{' tras
      // fromIdx (balance de llaves). -1 si no se encuentra balance en maxRange.
      let i = code.indexOf("{", fromIdx);
      let depth = 0;
      const limit = Math.min(code.length, i + maxRange);
      for (; i >= 0 && i < limit; i++) {
        if (code[i] === "{") depth++;
        else if (code[i] === "}") { depth--; if (depth === 0) return i; }
      }
      return -1;
    };
    // P2 ronda 7 «Bind 401/403 to the returned HTTP response status»: separa
    // los argumentos de nivel superior de una llamada — sensible a (), {} y []
    // para no partir un objeto literal por sus comas internas.
    const splitTopArgs = (args) => {
      const out = [];
      let d = 0, start = 0, i = 0;
      while (i < args.length) {
        const ch = args[i];
        if (ch === "(" || ch === "{" || ch === "[") d++;
        else if (ch === ")" || ch === "}" || ch === "]") d--;
        else if (d === 0 && ch === ",") {
          out.push(args.slice(start, i));
          start = i + 1;
        }
        i++;
      }
      out.push(args.slice(start));
      return out;
    };
    // P2 ronda 7: el rechazo 401/403 debe vivir en las OPCIONES de estado del
    // constructor de la respuesta (ÚLTIMO argumento de nivel superior de
    // NextResponse/Response.json(...) o new NextResponse/Response(...)).
    // `NextResponse.json({ error: 'x', status: 401 }, { status: 200 })` es una
    // respuesta HTTP 200: el 401 del CUERPO no es un rechazo. Se exige un
    // segundo argumento de opciones cuyo `status:` sea 401/403 EJECUTABLE
    // (inert neutraliza cadenas/comentarios: un «status: 401» citado no existe).
    const rejectStatusInResponseOptions = (inertTail) => {
      // Ronda 12 (P2 «Bind status verification to the returned response»): el
      // estado se valida sobre la SENTENCIA return COMPLETA (hasta su ';' a
      // profundidad 0 de paréntesis). Si la sentencia contiene VARIOS
      // constructores de respuesta (ternario `cond ? R(401) : R(200)`, o
      // alternativas encadenadas), TODAS las alternativas seleccionables
      // deben rechazar: un solo estado no-401/403 hace el rechazo NO
      // terminante (el no autorizado recibiría esa alternativa) → fail-closed.
      let d0 = 0, stmtEnd = inertTail.length;
      for (let i = 0; i < Math.min(inertTail.length, 2000); i++) {
        const ch = inertTail[i];
        if (ch === "(") d0++;
        else if (ch === ")") d0--;
        else if (ch === ";" && d0 <= 0) { stmtEnd = i; break; }
      }
      const stmt = inertTail.slice(0, stmtEnd);
      const callRe = /(?:NextResponse|Response)\s*\.\s*json\s*\(|\bnew\s+(?:NextResponse|Response)\b/g;
      let m;
      let sawReject = false;
      while ((m = callRe.exec(stmt)) !== null) {
        const openIdx = stmt.indexOf("(", m.index);
        if (openIdx < 0) continue;
        let d = 0, close = -1;
        for (let i = openIdx; i < Math.min(stmt.length, openIdx + 2000); i++) {
          const ch = stmt[i];
          if (ch === "(") d++;
          else if (ch === ")") { d--; if (d === 0) { close = i; break; } }
        }
        if (close < 0) continue;
        const parts = splitTopArgs(stmt.slice(openIdx + 1, close)).filter((p) => p.trim().length > 0);
        // la llamada debe tener CUERPO + OPCIONES: el estado HTTP vive en las
        // opciones (último argumento). Una llamada de un solo argumento
        // (`NextResponse.json({ status: 403 })`) es una respuesta 200 con
        // cuerpo decorativo — NO un rechazo. Ronda 13 (P2 «Treat responses
        // without options as non-401 alternatives»): un constructor SIN
        // opciones en una sentencia con alternativas seleccionables es una
        // respuesta 200 implícita — cuenta como alternativa NO rechazante.
        if (parts.length < 2) return false;
        const options = parts[parts.length - 1];
        const statuses = [...options.matchAll(/\bstatus\s*:\s*(\d+)\b/g)].map((x) => x[1]);
        // TODA alternativa con opciones debe rechazar: sin 40x, esa rama
        // seleccionable devuelve un estado que no es de rechazo
        if (!statuses.some((st) => /^40[13]$/.test(st))) return false;
        sawReject = true;
      }
      return sawReject;
    };
    // P2 ronda 7 «Ignore authorization checks in uncalled nested helpers»: el
    // FLUJO REAL del handler excluye las funciones anidadas DECLARADAS dentro
    // de él (con nombre — las callbacks anónimas inline sí se ejecutan al
    // invocar su receptor). Un helper anidado solo certifica la autorización
    // si el handler lo INVOCa antes de la primera operación protegida y su
    // resultado no se ignora.
    const nestedFunctionRanges = (code, scanFrom) => {
      const out = [];
      // Ronda 9 (P2 «Exclude uncalled method helpers»): además de function
      // declarada y flecha asignada, los MÉTODOS de objeto/clase
      // (`{ async check(req) { … } }`, `class G { check() { … } }`) son
      // funciones anidadas: sin invocación demostrada no certifican. Se
      // detecta `NAME(...)  {` con NAME ajeno a las palabras clave de control
      // y sin `.`/`new` precedentes (invocación de método, no declaración).
      // Ronda 11 (P2 «Mask uncalled anonymous function expressions»): la
      // EXPRESIÓN de función anónima asignada a una variable —
      // `const ignored = async function (r) { … }` — también es una función
      // anidada: sin invocación demostrada no certifica (el nombre de la
      // VARIABLE es el nombre del helper a efectos de invocación).
      const CONTROL = new Set(["if", "for", "while", "switch", "catch", "with", "function", "return", "typeof", "await", "async", "do", "else", "try", "new"]);
      const re = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(|\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?function\s*\(|\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>|(?:^|[^.\w$])\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(([^(){};]*)\)\s*\{/g;
      re.lastIndex = scanFrom;
      let m;
      while ((m = re.exec(code)) !== null) {
        const name = m[1] || m[2] || m[3] || m[4];
        // método aparente que es en realidad una palabra clave de control
        // (if/for/while/switch/catch/…): NO es una declaración de función
        if (m[4] && CONTROL.has(m[4])) continue;
        let end = -1;
        if (m[1]) {
          end = braceBlockEnd(code, m.index);
        } else if (m[2]) {
          // función ANÓNIMA asignada: el cuerpo abre en la '{' tras la lista
          // de parámetros — balance desde esa llave
          const fnIdx = m.index + m[0].length;
          let braceIdx = code.indexOf("{", fnIdx);
          // saltar la lista de parámetros (puede haber '(' anidados antes)
          if (braceIdx >= 0) end = braceBlockEnd(code, braceIdx);
        } else if (m[3]) {
          const arrowIdx = code.indexOf("=>", m.index);
          if (arrowIdx >= 0) {
            let j = arrowIdx + 2;
            while (j < code.length && /\s/.test(code[j])) j++;
            if (code[j] === "{") end = braceBlockEnd(code, j);
            else {
              const semi = code.indexOf(";", j);
              end = semi >= 0 ? semi : Math.min(code.length, j + 200);
            }
          }
        } else if (m[4]) {
          // método: el cuerpo abre en la '{' que cierra el match
          const braceIdx = m.index + m[0].length - 1;
          end = braceBlockEnd(code, braceIdx);
        }
        if (end > m.index) out.push({ name, start: m.index, end });
      }
      // descartar declaraciones anidadas dentro de otra declaración externa
      return out.filter((r) => !out.some((o) => o !== r && o.start < r.start && o.end > r.end));
    };
    const maskRanges = (src, ranges) => {
      const arr = src.split("");
      for (const r of ranges) for (let i = r.start; i <= r.end && i < arr.length; i++) arr[i] = " ";
      return arr.join("");
    };
    // Return TERMINANTE de la rama: busca `return` como PALABRA CLAVE al nivel
    // del bloque (depth 1) dentro de la rama [branchOpen, branchEnd] sobre
    // inert — el texto citado/comentado queda neutralizado — y valida el
    // PAYLOAD con el par inert+readable:
    //   · rechazo 401/403: `status: 401/403` como CÓDIGO EJECUTABLE en inert
    //     (literal numérico — P2 Codex 18:53Z «Match the response's actual
    //     HTTP status»: `{ error: 'status: 401' }, { status: 200 }` cita el
    //     401 en una cadena y NO es un rechazo; el estado real es 200).
    //   · 'disabled': la CLAVE `status:` como código en inert, con el VALOR
    //     'disabled' como cadena en readable en la MISMA posición (los índices
    //     son intercambiables por compartir longitud).
    const branchHasReturn = (inertCode, readableCode, branchOpen, branchEnd, kind) => {
      // Ronda 10 (P2 Codex «Track unbraced conditionals when validating gate
      // returns»): un return que vive en el cuerpo SIN LLAVES de un
      // if/else/for/while anidado NO es un rechazo incondicional de la rama —
      // p. ej. `if (!auth.authorized) { if (diag) return 401; }` deja pasar al
      // resto de peticiones no autorizadas. Se rastrean las REGIONES
      // condicionales (cuerpos sin llaves en el nivel 1 de la rama): un return
      // DENTRO de una región condicional no cuenta; un return FUERA de toda
      // región (y a profundidad 1) sí. Los cuerpos CON llaves siguen excluidos
      // por el control de profundidad (depth ≥ 2).
      let depth = 1;
      const walkEnd = branchEnd > 0 ? branchEnd : Math.min(inertCode.length, branchOpen + 700);
      const conditionalSpans = [];
      const skipStatementEnd = (from) => {
        let pd = 0;
        for (let s = from; s < walkEnd; s++) {
          const c = inertCode[s];
          if (c === "(") pd++;
          else if (c === ")") pd--;
          else if (c === ";" && pd === 0) return s;
        }
        return walkEnd - 1;
      };
      const condParenEnd = (kwEnd) => {
        const open = inertCode.indexOf("(", kwEnd);
        if (open < 0) return -1;
        let p = 0;
        for (let j = open; j < walkEnd; j++) {
          if (inertCode[j] === "(") p++;
          else if (inertCode[j] === ")") { p--; if (p === 0) return j; }
        }
        return -1;
      };
      // Ronda 13 (P2 «Reject guarded branches with any non-401 return»):
      // TODO return ALCANZABLE de la rama — a CUALQUIER profundidad y sea o
      // no condicional — debe rechazar: un solo return con estado no-40x (o
      // un constructor sin opciones = 200 implícito) hace la rama NO
      // terminante (ese camino devuelve una respuesta que no es de rechazo).
      // La aceptación sigue exigiendo ≥1 return INCONDICIONAL (nivel 1,
      // fuera de toda región condicional) que rechace.
      let i = branchOpen + 1;
      while (i < walkEnd && depth > 0) {
        const ch = inertCode[i];
        if (ch === "{") { depth++; i++; continue; }
        if (ch === "}") { depth--; i++; continue; }
        if (inertCode.startsWith("return", i) && !/[A-Za-z0-9_$]/.test(inertCode[i + 6] ?? "")) {
          const rejecting = rejectStatusInResponseOptions(inertCode.slice(i));
          if (kind === "reject" && !rejecting) return false;
          if (depth === 1) {
            const conditional = conditionalSpans.some(([a, b]) => i >= a && i <= b);
            if (!conditional) {
              if (kind === "reject" && rejecting) return true;
              if (kind === "disabled") {
                const inertTail = inertCode.slice(i, i + 400);
                const readableTail = readableCode.slice(i, i + 400);
                const re = /\bstatus\s*:/g;
                let m2;
                while ((m2 = re.exec(inertTail)) !== null) {
                  if (/^status\s*:\s*['"]disabled['"]/.test(readableTail.slice(m2.index, m2.index + 40))) return true;
                }
              }
            }
          }
          i = skipStatementEnd(i) + 1;
          continue;
        }
        if (depth !== 1) { i++; continue; }
        const kwIf = inertCode.startsWith("if", i) && !/[A-Za-z0-9_$]/.test(inertCode[i + 2] ?? "");
        const kwFor = inertCode.startsWith("for", i) && !/[A-Za-z0-9_$]/.test(inertCode[i + 3] ?? "");
        const kwWhile = inertCode.startsWith("while", i) && !/[A-Za-z0-9_$]/.test(inertCode[i + 5] ?? "");
        if (kwIf || kwFor || kwWhile) {
          const kwLen = kwIf ? 2 : kwFor ? 3 : 5;
          const parenEnd = condParenEnd(i + kwLen);
          if (parenEnd < 0) { i += kwLen; continue; }
          let k = parenEnd + 1;
          while (k < walkEnd && /\s/.test(inertCode[k])) k++;
          if (inertCode[k] === "{") { i = k; continue; } // con llaves: la profundidad lo excluye
          // cuerpo SIN llaves: región condicional hasta el fin de la sentencia
          const stEnd = skipStatementEnd(k);
          conditionalSpans.push([k, stEnd]);
          i = stEnd + 1;
          continue;
        }
        if (inertCode.startsWith("else", i) && !/[A-Za-z0-9_$]/.test(inertCode[i + 4] ?? "")) {
          let k = i + 4;
          while (k < walkEnd && /\s/.test(inertCode[k])) k++;
          if (inertCode[k] === "{") { i = k; continue; }
          if (inertCode.startsWith("if", k) && !/[A-Za-z0-9_$]/.test(inertCode[k + 2] ?? "")) { i = k; continue; } // else if → lo procesa la rama del if
          const stEnd = skipStatementEnd(k);
          conditionalSpans.push([k, stEnd]);
          i = stEnd + 1;
          continue;
        }
        i++;
      }
      return false;
    };
    for (const [file, flagName] of endpoints) {
      const c = read(path.join(REPO, file));
      if (!c) {
        problems.push("endpoint de auto-publish ausente: " + file);
        continue;
      }
      const { inert, readable } = lexViews(c);
      // P2 Codex 18:53Z «Scope the auth scan to the exported cron handler»: un
      // helper válido PERO SIN LLAMAR no puede certificar la ruta — TODO el
      // análisis de control de flujo se delimita al CUERPO del handler
      // EXPORTADO (export [async] function GET|POST / export const GET|POST).
      const handlerMatch = inert.match(/export\s+(?:async\s+)?function\s+(?:GET|POST)\b/)
        || inert.match(/export\s+const\s+(?:GET|POST)\s*=/);
      let handlerStart = -1;
      let handlerEnd = -1;
      if (handlerMatch) {
        handlerStart = handlerMatch.index;
        // el cuerpo de un handler real puede exceder 4000 chars (rutas con
        // lógica de publicación completa): rango ampliado para delimitarlo.
        handlerEnd = braceBlockEnd(inert, handlerStart, 60000);
        if (handlerEnd < 0) handlerStart = -1;
      }
      if (handlerStart < 0 || handlerEnd < 0) {
        problems.push(file + " sin handler exportado GET/POST delimitable — no se puede certificar la autorización de la ruta (análisis manual; P2 Codex ronda 6)");
        continue;
      }
      const code = inert; // análisis estructural sobre código ejecutable
      const body = code.slice(handlerStart, handlerEnd);
      // P2 ronda 7 «Ignore authorization checks in uncalled nested helpers»:
      // el FLUJO del handler excluye las funciones anidadas declaradas dentro
      // de él — un helper anidado sin invocar NO certifica la autorización.
      // (Las callbacks anónimas inline no se enmascaran: se ejecutan al
      // invocar su método receptor.)
      const handlerOpenRel = body.indexOf("{");
      const nested = handlerOpenRel >= 0 ? nestedFunctionRanges(body, handlerOpenRel + 1) : [];
      const flow = maskRanges(body, nested);
      // Anclas de operaciones protegidas en el FLUJO del handler (ronda 6
      // «Scope the auth scan to the exported handler» + ronda 7: un helper
      // anidado sin llamar con createClient no es una operación de la ruta).
      const anchors = ["createClient\\(", "\\.from\\(", "publishProductTo\\w*\\s*\\("]
        .map((re) => flow.search(new RegExp(re))).filter((i) => i >= 0);
      const firstProtected = anchors.length ? Math.min(...anchors) : -1;
      if (!/verifyCronAuthorization/.test(inert)) {
        problems.push(file + " sin auth fail-closed (verifyCronAuthorization)");
      } else {
        const callIdx = flow.search(/await\s+verifyCronAuthorization\s*\(/);
        if (callIdx < 0) {
          // La llamada NO está en el flujo del handler: vive SOLO dentro de
          // funciones anidadas. Ronda 7: un helper anidado solo certifica si
          // el handler lo INVOCa antes de la primera operación protegida, si
          // el helper contiene guarda+rechazo reales y si su resultado no se
          // ignora.
          const helpersWithAuth = nested.filter((r) =>
            /await\s+verifyCronAuthorization\s*\(/.test(body.slice(r.start, r.end)));
          let certified = false;
          let sawCandidate = false;
          for (const h of helpersWithAuth) {
            sawCandidate = true;
            const hBody = body.slice(h.start, h.end);
            const hCall = hBody.search(/await\s+verifyCronAuthorization\s*\(/);
            const hGuardRel = hBody.search(/if\s*\(\s*!auth(?:\?\.)?\.authorized\b|if\s*\(\s*auth(?:\?\.)?\.authorized\s*===\s*false\b/);
            let helperValid = hGuardRel >= 0 && hGuardRel > hCall;
            let helperThrows = false;
            if (helperValid) {
              // índice ABSOLUTO (handlerStart + rango del helper + guarda relativa)
              const hGuardIdx = handlerStart + h.start + hGuardRel;
              const branchEnd = braceBlockEnd(inert, hGuardIdx);
              const guardOpen = inert.indexOf("{", hGuardIdx);
              if (guardOpen >= 0 && branchEnd > guardOpen) {
                helperValid = branchHasReturn(inert, readable, guardOpen, branchEnd, "reject");
                // variante throw: la excepción del helper propaga sin retorno
                const seg = inert.slice(guardOpen, branchEnd > 0 ? branchEnd : guardOpen + 300);
                helperThrows = /\bthrow\b/.test(seg);
              } else if (guardOpen < 0) {
                const inline = inert.slice(hGuardIdx, hGuardIdx + 400);
                const rIdx = inline.search(/\breturn\b/);
                helperValid = rIdx >= 0 && rejectStatusInResponseOptions(inert.slice(hGuardIdx + rIdx, hGuardIdx + rIdx + 400));
                helperThrows = /\bthrow\b/.test(inline);
              } else helperValid = false;
            }
            if (!helperValid) {
              problems.push(file + " helper anidado " + h.name + " con autorización INVÁLIDA (llamada sin guarda o sin rechazo 401/403 real en las opciones de respuesta; P2 Codex ronda 7)");
              continue;
            }
            const invRel = flow.search(new RegExp("\\b" + h.name + "\\s*\\("));
            if (invRel < 0) {
              problems.push(file + " la autorización vive SOLO en el helper anidado " + h.name + " que el handler NUNCA invoca — no certifica la ruta (P2 Codex ronda 7 «uncalled nested helpers»)");
              continue;
            }
            if (firstProtected >= 0 && invRel > firstProtected) {
              problems.push(file + " helper de autorización " + h.name + " invocado DESPUÉS de la primera operación protegida — la identidad no autorizada ya operó (P2 Codex ronda 7)");
              continue;
            }
            if (!helperThrows) {
              // el rechazo del helper es un RETURN: el handler debe USAR el
              // resultado (return / if / asignación empleada) — un «await
              // helper()» desnudo o una captura nunca leída lo ignora.
              let stmtStart = invRel;
              while (stmtStart > 0 && !/[;{}]/.test(flow[stmtStart - 1])) stmtStart--;
              const stmtText = flow.slice(stmtStart, invRel).replace(/\bawait\b/g, "").trim();
              let resultUsed = /^(?:return|if)\b/.test(stmtText);
              if (!resultUsed) {
                // asignación (directa `… = await helper(` o de MÉTODO
                // `… = await OBJ.helper(` — ronda 9): la variable capturada
                // debe emplearse después; sin variable demostrable, el
                // resultado está ignorado (fail-closed).
                const varName = (stmtText.match(/([A-Za-z_$][\w$]*)\s*=\s*$/) || [])[1]
                  ?? (stmtText.match(/([A-Za-z_$][\w$]*)\s*=\s*[A-Za-z_$][\w$.]*$/) || [])[1];
                if (varName) {
                  const after = flow.slice(invRel, Math.min(flow.length, invRel + 600));
                  resultUsed = new RegExp("\\b(?:return\\s+" + varName + "\\b|if\\s*\\(\\s*!?" + varName + "\\b)").test(after);
                }
              }
              if (!resultUsed) {
                problems.push(file + " resultado del helper de autorización " + h.name + " IGNORADO por el handler — el rechazo (retorno del helper) solo surte efecto si el handler lo propaga (P2 Codex ronda 7)");
                continue;
              }
            }
            certified = true;
          }
          if (!certified && !sawCandidate) {
            problems.push(file + " el handler exportado NO llama verifyCronAuthorization (una referencia o un helper sin llamar NO certifican la ruta; P2 Codex ronda 6)");
          }
        } else {
          // Ronda 13 (P2 «Prove the guard uses the helper result and full
          // predicate»): la guarda se VINCULA a la VARIABLE que recibe el
          // resultado del helper — una guarda sobre una variable ajena
          // (`const session = await verifyCronAuthorization(...); if
          // (!otro.authorized)`) NO certifica. Y el PREDICADO completo debe
          // rechazar a TODO no autorizado: una conjunción de nivel superior
          // (`!var.authorized && otra-cosa`) deja pasar a los que no cumplen la
          // segunda condición.
          const guardVarM = flow.slice(Math.max(0, callIdx - 200), callIdx).match(/([A-Za-z_$][\w$]*)\s*=\s*$/);
          const guardVar = guardVarM ? guardVarM[1] : null;
          const guardRe = guardVar
            ? new RegExp("if\\s*\\(\\s*!" + guardVar + "(?:\\?\\.)?\\.authorized\\b|if\\s*\\(\\s*" + guardVar + "(?:\\?\\.)?\\.authorized\\s*===\\s*false\\b")
            : /if\s*\(\s*!auth(?:\?\.)?\.authorized\b|if\s*\(\s*auth(?:\?\.)?\.authorized\s*===\s*false\b/;
          const guardRel = flow.search(guardRe);
          const guardIdx = guardRel >= 0 ? handlerStart + guardRel : -1;
          if (guardIdx < 0 || guardIdx < handlerStart + callIdx) {
            problems.push(file + " RESULTADO de verifyCronAuthorization IGNORADO: falta guarda sobre la variable del helper (" + (guardVar ? "!" + guardVar + ".authorized" : "sin variable asignada") + ") tras la llamada EN EL HANDLER (P2 Codex 2026-12-23 + ronda 13)");
          } else {
            // predicado COMPLETO: conjunción de nivel superior ⇒ la guarda NO
            // cubre a todos los no autorizados (fail-closed; P2 ronda 13)
            const predOpen = inert.indexOf("(", guardIdx);
            if (predOpen >= 0) {
              let pd = 0, predClose = -1;
              for (let j = predOpen; j < inert.length; j++) {
                if (inert[j] === "(") pd++;
                else if (inert[j] === ")") { pd--; if (pd === 0) { predClose = j; break; } }
              }
              if (predClose > predOpen) {
                const predicate = inert.slice(predOpen + 1, predClose);
                if (splitTopLevel(predicate, "&&").length > 1) {
                  problems.push(file + " la guarda de autorización es una CONJUNCIÓN (if (!" + guardVar + ".authorized && …)): no cubre a todos los no autorizados — el rechazo solo ocurre si TAMBIÉN se cumple la segunda condición (P2 Codex ronda 13)");
                }
              }
            }
            // (3) El rechazo vive DENTRO de la rama no autorizada, TERMINA en
            // TODOS los caminos y es un return con estado 401/403 EN LAS
            // OPCIONES de la respuesta (ronda 7: el estado HTTP real, no un
            // `status: 401` en el cuerpo JSON ni texto citado).
            const branchEnd = braceBlockEnd(inert, guardIdx);
            const guardOpen = inert.indexOf("{", guardIdx);
            let topLevelRejection = false;
            if (guardOpen >= 0 && branchEnd > guardOpen) {
              topLevelRejection = branchHasReturn(inert, readable, guardOpen, branchEnd, "reject");
            } else if (guardOpen < 0) {
              // guarda sin llaves (return inline): el return EJECUTABLE existe
              // si aparece como palabra clave en inert a partir de la guarda,
              // y el estado 401/403 vive en las OPCIONES de la respuesta.
              const inline = inert.slice(guardIdx, guardIdx + 400);
              const rIdx = inline.search(/\breturn\b/);
              topLevelRejection = rIdx >= 0 && rejectStatusInResponseOptions(inert.slice(guardIdx + rIdx, guardIdx + rIdx + 400));
            }
            if (!topLevelRejection) {
              problems.push(file + " la rama no autorizada NO rechaza terminantemente en todos los caminos: se exige un return cuyo CONSTRUCTOR de respuesta lleve estado 401/403 en sus OPCIONES (un «status: 401» del cuerpo JSON con estado real 200 NO es un rechazo; texto citado en cadenas o comentarios tampoco; P2 Codex rondas 4-7)");
            }
            if (firstProtected >= 0 && guardIdx - handlerStart > firstProtected) {
              problems.push(file + " autorización resuelta DESPUÉS de una operación protegida (la identidad no autorizada llega al proceso de publicación)");
            }
          }
        }
        // (5) La bandera GATEA el trabajo protegido — P2 ronda 7 «Reject flag
        // guards that allow a false-value bypass»: la condición COMPLETA debe
        // demostrar que la rama se ejecuta SOLO con la bandera false. Formas
        // como `if (!FLAG && !forcePublish) return disabled` NO gatean: con
        // FLAG=false y force=true la ejecución cae al trabajo protegido.
        // Toda condición sobre la bandera ANTERIOR a la primera guarda
        // demostrable que no pueda clasificarse = ventana de bypass → ROJA.
        const flagRe = /if\s*\(/g;
        let flagGuard = null; // primera if-clause clasificada como rama deshabilitada
        {
          let m;
          while ((m = flagRe.exec(flow)) !== null) {
            // condición completa del if (paréntesis balanceados)
            const open = flow.indexOf("(", m.index);
            let d = 0, close = -1;
            for (let i = open; i < Math.min(flow.length, open + 2000); i++) {
              if (flow[i] === "(") d++;
              else if (flow[i] === ")") { d--; if (d === 0) { close = i; break; } }
            }
            if (close < 0) continue;
            const cond = flow.slice(open + 1, close);
            if (!new RegExp("\\b" + flagName + "\\b").test(cond)) continue;
            const cls = isDisabledBranch(flow, m.index, flagName);
            if (cls === true) { flagGuard = m.index; break; }
            if (cls === null) {
              problems.push(file + " condición de bandera NO CLASIFICABLE («" + cond.trim().slice(0, 60) + "») — bypass posible con " + flagName + "=false (una disyunción o mezcla sobre la bandera no demuestra que la rama deshabilitada siempre retorna antes del trabajo protegido; P2 Codex ronda 7)");
            }
            // cls === false (rama habilitada `if (FLAG)…`): con bandera false
            // no se ejecuta → no es ventana de bypass.
          }
        }
        if (flagGuard === null) {
          problems.push(file + " bandera " + flagName + " SIN rama deshabilitada DEMOSTRABLE en el flujo del handler (referencia sin gatear el flujo; P2 Codex ronda 2)");
        } else {
          const flagGuardIdx = handlerStart + flagGuard;
          const flagBranchEnd = braceBlockEnd(inert, flagGuardIdx);
          const flagOpen = inert.indexOf("{", flagGuardIdx);
          let flagReturnsDisabled = false;
          if (flagOpen >= 0 && flagBranchEnd > flagOpen) {
            flagReturnsDisabled = branchHasReturn(inert, readable, flagOpen, flagBranchEnd, "disabled");
          } else if (flagOpen < 0) {
            const inline = inert.slice(flagGuardIdx, flagGuardIdx + 400);
            const rIdx = inline.search(/\breturn\b/);
            if (rIdx >= 0) {
              const tail = inert.slice(flagGuardIdx + rIdx, flagGuardIdx + rIdx + 400);
              const rtail = readable.slice(flagGuardIdx + rIdx, flagGuardIdx + rIdx + 400);
              const re = /\bstatus\s*:/g;
              let m;
              while ((m = re.exec(tail)) !== null) {
                if (/^status\s*:\s*['"]disabled['"]/.test(rtail.slice(m.index, m.index + 40))) flagReturnsDisabled = true;
              }
            }
          }
          if (!flagReturnsDisabled) {
            problems.push(file + " rama if (!" + flagName + ") SIN retorno 'disabled' EJECUTABLE (la bandera debe impedir el trabajo protegido con un return real — una cadena citada en un log no gatea nada; P2 Codex rondas 2+5)");
          }
          if (firstProtected >= 0 && flagGuard > firstProtected) {
            problems.push(file + " guarda de bandera DESPUÉS de la primera operación protegida (una bandera false debe impedir publicar)");
          }
        }
      }
      if (!new RegExp(flagName).test(readable)) problems.push(file + " sin guarda de bandera " + flagName);
      if (!/status:\s*['"]disabled['"]/.test(readable)) problems.push(file + " sin respuesta explícita 'disabled'");
    }
    const flags = read(path.join(REPO, "src/lib/messaging-flags.ts"));
    if (!flags) {
      problems.push("src/lib/messaging-flags.ts ausente");
    } else {
      // P2 Codex ronda 7 «Tie the default-false check to readFlag's return»:
      // la comparación con 'true' debe vivir en la EXPRESIÓN EFECTIVAMENTE
      // RETORNADA por readFlag. Una asignación local ejecutable pero SIN USAR
      // (`const original = process.env[name] === 'true'`) satisface un escaneo
      // de presencia aunque el return real sea truthy
      // (`Boolean(process.env[name])` activaría con CUALQUIER valor no vacío,
      // incluido 'false'). Fail-closed: TODOS los returns de readFlag deben
      // ser demostrable default-false (la comparación, un alias const de la
      // comparación o el literal false); cualquier otra cosa → ROJA.
      const fv = lexViews(flags);
      const fnMatch = fv.inert.match(/\bfunction\s+readFlag\s*\(/)
        || fv.inert.match(/\b(?:const|let)\s+readFlag\s*=\s*(?:async\s*)?\(/);
      let readFlagSafe = false;
      if (!fnMatch) {
        problems.push("messaging-flags.ts: función readFlag no encontrada — no se puede certificar default-false (análisis manual; P2 Codex ronda 7)");
      } else {
        const fnStart = fnMatch.index;
        // variante flecha sin llaves: const readFlag = (name) => <expr>;
        const arrowOnly = fv.inert.slice(fnStart, fnStart + 300).match(/=>\s*([^;]{1,200});/);
        const fnOpen = fv.inert.indexOf("{", fnStart);
        const fnEnd = fnOpen >= 0 ? braceBlockEnd(fv.inert, fnStart, 60000) : -1;
        const safeExprRe = /process\.env\[name\]\s*===\s*'true'/;
        const isSafeExpr = (exprReadable, exprInert) =>
          safeExprRe.test(exprReadable) && /\S/.test(exprInert.slice(
            Math.max(0, exprReadable.search(safeExprRe)), Math.max(0, exprReadable.search(safeExprRe)) + 7));
        if (arrowOnly && fnOpen < 0) {
          readFlagSafe = isSafeExpr(fv.readable.slice(fnStart, fnStart + 300), fv.inert.slice(fnStart, fnStart + 300));
        } else if (fnOpen >= 0 && fnEnd > fnOpen) {
          const fnBodyInert = fv.inert.slice(fnOpen + 1, fnEnd);
          const fnBodyReadable = fv.readable.slice(fnOpen + 1, fnEnd);
          // TODOS los returns del cuerpo (a cualquier profundidad de bloques —
          // try/catch/if — son caminos de retorno reales) EXCEPTO los de
          // funciones anidadas DENTRO de readFlag (no son retornos de readFlag).
          const nestedInReadFlag = nestedFunctionRanges(fnBodyInert, 0);
          const inNested = (i) => nestedInReadFlag.some((r) => i >= r.start && i <= r.end);
          const returns = [];
          for (let i = 0; i < fnBodyInert.length - 6; i++) {
            if (inNested(i)) continue;
            if (fnBodyInert.startsWith("return", i) && !/[A-Za-z0-9_$]/.test(fnBodyInert[i + 6] ?? "")) {
              let end = i + 6;
              let d2 = 0;
              while (end < fnBodyInert.length && d2 >= 0 && fnBodyInert[end] !== ";") {
                if (fnBodyInert[end] === "(" || fnBodyInert[end] === "{" || fnBodyInert[end] === "[") d2++;
                else if (fnBodyInert[end] === ")" || fnBodyInert[end] === "}" || fnBodyInert[end] === "]") d2--;
                end++;
                if (d2 < 0) break;
              }
              returns.push({ rel: i, exprInert: fnBodyInert.slice(i + 6, end), exprReadable: fnBodyReadable.slice(i + 6, end) });
            }
          }
          if (returns.length === 0) {
            readFlagSafe = false;
          } else {
            readFlagSafe = returns.every((r) => {
              if (/^\s*false\s*$/.test(r.exprReadable)) return true; // literal false
              if (isSafeExpr(r.exprReadable, r.exprInert)) return true; // la comparación retornada
              // alias const: return <ID> con const ID = <comparación>
              const idm = r.exprReadable.match(/^\s*([A-Za-z_$][\w$]*)\s*$/);
              if (idm) {
                const defRe = new RegExp("const\\s+" + idm[1] + "\\s*=\\s*process\\.env\\[name\\]\\s*===\\s*'true'");
                const dm = fnBodyReadable.match(defRe);
                if (dm) {
                  const abs = fv.readable.indexOf(dm[0], fnOpen + 1);
                  if (abs >= 0 && /\S/.test(fv.inert.slice(abs, abs + 7))) return true;
                }
              }
              return false; // truthy/helper/otra semántica: NO demostrable → ROJA
            });
          }
        }
        if (!readFlagSafe) {
          problems.push("messaging-flags.ts: readFlag NO retorna default-false demostrable — la comparación con 'true' debe vivir en la expresión RETORNADA (una asignación sin usar, un comentario/cadena o un retorno truthy/helper NO cuentan; P2 Codex rondas 6-7)");
        }
      }
    }
    // REV. P2 Codex ronda 2 («verify that the realtime flag controls Socket.IO
    // attachment») + ronda 5 P2-B («Treat explicit-false conditions as disabled
    // realtime branches»): la mención del nombre no basta — se exige el CONTROL
    // DE FLUJO en server.ts: (a) derivación default-false del flag
    // (process.env.MESSAGING_REALTIME_ENABLED === 'true'), (b) una decisión
    // condicional sobre esa variable, y (c) la llamada a attachRealtimeServer
    // DENTRO de la rama HABILITADA. La rama deshabilitada se reconoce en TODAS
    // sus formas equivalentes — `if (!var)`, `if (var === false)` e
    // `if (var !== true)` — y el análisis estructural se hace sobre la vista
    // inert del léxico (una bandera mencionada SOLO en una cadena o comentario
    // no controla nada).
    const serverTs = read(path.join(REPO, "server.ts"));
    if (!serverTs) {
      problems.push("server.ts ausente");
    } else {
      const { inert: srv, readable: srvReadable } = lexViews(serverTs);
      // Ronda 12 (P2 «Check every Socket.IO attachment call»): se enumeran
      // TODAS las llamadas a attachRealtimeServer — con `.search()` solo se
      // comprobaba la PRIMERA: una segunda llamada incondicional adjuntaría
      // Socket.IO con la bandera false sin ser detectada.
      const attachIdxs = [...srv.matchAll(/attachRealtimeServer\s*\(/g)].map((m) => m.index);
      // Si NO hay llamada a attachRealtimeServer, no hay camino realtime que
      // gatear: cualquier estado del flag es seguro (no se adjunta nada).
      if (attachIdxs.length > 0) {
        // La derivación compara con el VALOR 'true' (cadena): se busca en la
        // vista readable (cadenas intactas) PERO exigiendo que la misma
        // posición sea código ejecutable en inert — una derivación citada
        // dentro de una cadena o comentario no controla nada. Los índices son
        // intercambiables entre vistas por compartir longitud.
        const deriveRe = /(?:const|let)\s+(\w+)\s*=\s*process\.env\.MESSAGING_REALTIME_ENABLED\s*===\s*'true'/g;
        const derive = [...srvReadable.matchAll(deriveRe)].find((m) => /^(?:const|let)\s/.test(srv.slice(m.index, m.index + 6))) ?? null;
        if (!derive) {
          problems.push("server.ts sin derivación default-false de MESSAGING_REALTIME_ENABLED (const x = process.env… === 'true') pese a llamar attachRealtimeServer — adjunta sin bandera");
        } else {
          const varName = derive[1];
          const decIdx = srv.search(new RegExp("if\\s*\\(\\s*!?" + varName + "\\b|if\\s*\\(\\s*" + varName + "\\s*===\\s*false\\b|if\\s*\\(\\s*" + varName + "\\s*!==\\s*true\\b"));
          if (decIdx < 0) {
            problems.push("server.ts: la variable " + varName + " (MESSAGING_REALTIME_ENABLED) no controla NINGÚN flujo — attachRealtimeServer podría adjuntarse aunque la bandera esté false");
          } else {
            // REV. P2 rondas 3-5: el attach debe estar en la rama HABILITADA de
            // la decisión. La rama deshabilitada se reconoce en sus tres formas
            // equivalentes (`!var`, `var === false`, `var !== true` — P2-B):
            // habilitada = el else de una deshabilitada, o el bloque directo
            // de una habilitada (`var`, `var === true`, `var !== false`).
            // attach dentro de la rama DESHABILITADA = política INVERTIDA → ROJA.
            const negated = isDisabledBranch(srv, decIdx, varName);
            if (negated === null) {
              problems.push("server.ts: condición sobre " + varName + " no clasificable como rama habilitada/deshabilitada (forma no reconocida — requiere análisis manual)");
            } else {
              const ifEnd = braceBlockEnd(srv, decIdx);
              let enabledStart = -1;
              let enabledEnd = -1;
              if (!negated) {
                enabledStart = decIdx;
                enabledEnd = ifEnd;
              } else {
                const rest = srv.slice(ifEnd + 1);
                const mElse = rest.match(/^[\s\n\r]*else\b/);
                if (mElse) {
                  enabledStart = ifEnd + 1 + mElse[0].length;
                  // extender la región a toda la cadena else/else-if (llaves balanceadas).
                  // Salvaguarda: la llave que abre la rama debe estar CERCA del else
                  // (≤50 chars); si no (p. ej. `else attach…;` sin bloque), la rama
                  // termina en el primer `;` para no sobre-extender la región.
                  const braceAfter = srv.indexOf("{", enabledStart);
                  if (braceAfter >= 0 && braceAfter - enabledStart <= 50) {
                    let cursor = enabledStart;
                    let regionEnd = enabledStart;
                    let guard = 0;
                    while (cursor > 0 && guard++ < 10) {
                      const endBlock = braceBlockEnd(srv, cursor);
                      if (endBlock < 0) break;
                      regionEnd = endBlock;
                      const r3 = srv.slice(endBlock + 1);
                      const m3 = r3.match(/^[\s\n\r]*else\b/);
                      if (!m3) break;
                      cursor = endBlock + 1 + m3[0].length;
                    }
                    enabledEnd = regionEnd;
                  } else {
                    enabledEnd = srv.indexOf(";", enabledStart);
                  }
                }
              }
              if (enabledEnd < 0) {
                problems.push("server.ts: la decisión sobre " + varName + " no define rama habilitada (else) que contenga attachRealtimeServer — con la bandera false no debe adjuntarse y no existe camino habilitado");
              } else if (attachIdxs.some((idx) => idx < enabledStart || idx > enabledEnd)) {
                problems.push("server.ts: attachRealtimeServer FUERA de la rama HABILITADA por " + varName + " (se comprueba CADA llamada — P2 Codex ronda 12) — se adjunta con MESSAGING_REALTIME_ENABLED=false (rama deshabilitada: if (!var) / if (var === false) / if (var !== true)) o sin decisión (toda llamada debe vivir en la rama que solo la bandera true habilita)");
              }
            }
          }
        }
      }
    }
    return {
      open: problems.length > 0,
      note: problems.length ? problems.join("; ") : "vercel.json: todos los crons declarados tienen route.ts vivo; endpoints de auto-publish con autorización EFECTIVA (llamada + guarda sobre el resultado + rechazo 401/403 ANTES de la primera operación protegida) + guarda de bandera + respuesta 'disabled'; flags default-false (desconexión explícita CP-INFRA-002, commit 9982b5f4f; reactivación documentada en docs/CP-INFRA-002-REACTIVACION.md §4-§5)",
    };
  },

  "R-29": () => {
    // SYS-004 — contrato de firma PostgREST ↔ código create_sale_v2 (2026-12-24).
    // Las claves condicionales (patrón CP-MONEY-002: p_customer_ci, p_customer_phone,
    // p_payment_components, p_transfer_pending) hacen que la resolución de overloads
    // de PostgREST dependa del estado operativo-deployment de la BD: omitir una
    // clave resuelve solo si el parámetro lleva DEFAULT; enviar una clave exige
    // que exista en la firma; dos definiciones simultáneas provocan PGRST203.
    // Nada enforcementaba ese contrato (defecto R-29) hasta el guardrail del ciclo
    // 2026-12-24 (test r29-create-sale-v2-signature-contract). Sonda conservadora
    // (§9): falla si (a) la ÚLTIMA migración que define create_sale_v2 deja de
    // tener UNA sola definición (overloads ⇒ PGRST203), (b) alguna clave p_* que
    // envían las rutas checkout o sync/batch deja de existir en esa firma
    // (PGRST202), (c) algún parámetro más allá de las 3 obligatorias históricas
    // (p_store_id/p_seller_id/p_items) pierde su DEFAULT — toda llamada que lo
    // omita deja de resolver y la fragilidad original de R-29 regresa.
    //
    // P2 Codex ronda 2 (ADNEGOCIO-3BR-001, 2026-12-25) «Check the accumulated
    // function signatures»: inspeccionar SOLO la última migración da un FALSO
    // VERDE — PostgreSQL identifica una función por NOMBRE + LISTA DE TIPOS:
    // un `CREATE OR REPLACE` con lista de argumentos DISTINTA no reemplaza,
    // AÑADE un overload, y el overload legado sigue vivo aunque la última
    // migración contenga una única definición (lección 42725 del 2026-10-24,
    // documentada en 20261024140000_replay_unblock_legacy_create_sale_v2.sql:
    // el replay abortó con `function name "public.create_sale_v2" is not unique`
    // por firmas /26 y /31 legadas). La sonda ahora RECONSTRUYE las firmas
    // ACTIVAS aplicando la secuencia histórica de migraciones en orden:
    //   · CREATE [OR REPLACE] FUNCTION (args) → reemplaza la firma con los
    //     MISMOS tipos; AÑADE overload si los tipos difieren;
    //   · DROP FUNCTION [IF EXISTS] (args) [CASCADE|RESTRICT] → retira la
    //     firma EXACTA (los nombres p_* del drop se ignoran — PostgreSQL
    //     matchea por tipos; el sufijo CASCADE/RESTRICT es opcional y válido:
    //     un drop con él DEBE retirar la firma igualmente — P2 Codex ronda 3
    //     «Parse CASCADE when replaying function drops»);
    //   · DROP FUNCTION [IF EXISTS] sin paréntesis → solo es válido con UNA
    //     firma activa; con varias, el propio stream aborta (42725).
    // Falla si (d) tras aplicar la secuencia quedan ≠ 1 firmas activas
    // (overloads residuales ⇒ PGRST203 / stream que aborta) o (e) un drop sin
    // calificar se ejecuta con overloads activos (42725 determinista).
    const problems = [];
    const stripComments = (s) =>
      s.split("\n").map((l) => l.replace(/(^|\s)\/\/.*$/, "$1")).join("\n");
    const stripSqlComments = (s) =>
      s.split("\n").map((l) => l.replace(/(^|\s)--.*$/, "$1")).join("\n");
    const migDir = path.join(REPO, "supabase/migrations");
    let migFiles = [];
    try {
      migFiles = readdirSync(migDir).filter((f) => /^\d{14}_.*\.sql$/.test(f)).sort();
    } catch { /* ignore */ }
    // ── Reconstrucción de las firmas ACTIVAS (secuencia histórica) ──
    // P2 Codex ronda 4 «Replay function DDL in statement order» (#1909): el
    // análisis por FASES (todos los drops y luego todos los creates) re-agregaba
    // una firma que PostgreSQL eliminó cuando el MISMO archivo trae
    // `CREATE OR REPLACE …; DROP FUNCTION …;`. El motor COMPARTIDO aplica los
    // eventos EN ORDEN REAL DE SENTENCIA, acepta listas separadas por comas
    // (`DROP FUNCTION a(…), b(…);`) y sufijos CASCADE/RESTRICT — el test de
    // contrato usa el MISMO módulo (sin gramáticas divergentes).
    const replay = replayCreateSaleV2Signatures(
      migFiles.map((f) => ({ file: f, sql: read(path.join(migDir, f)) ?? "" })));
    const active = replay.active;
    problems.push(...replay.problems);
    let latest = null;
    let latestSql = null;
    // la «última» definición sigue siendo la referencia para el mensaje y para
    // el archivo que el test cita (coincide con la firma activa cuando es única)
    for (const f of migFiles) {
      const t = read(path.join(migDir, f));
      if (t && stripSqlComments(t).match(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.create_sale_v2\s*\(/i)) {
        latest = f;
        latestSql = stripSqlComments(t);
      }
    }
    if (!latest) {
      problems.push("ninguna migración define CREATE OR REPLACE FUNCTION public.create_sale_v2");
    } else {
      const defCount = (latestSql.match(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.create_sale_v2\s*\(/gi) ?? []).length;
      if (defCount !== 1) {
        problems.push(latest + ": " + defCount + " definiciones de create_sale_v2 en la última migración (debe ser 1 — overloads ⇒ PGRST203)");
      }
      // ── Firmas ACUMULADAS: la última definición única NO basta — se exige
      // que tras aplicar la secuencia histórica quede EXACTAMENTE UNA firma
      // activa (P2 Codex «Check the accumulated function signatures»).
      if (active.size !== 1) {
        const resumen = [...active.entries()].map(([types, v]) => v.file + " (" + types.split(",").length + " args)").join(" + ");
        problems.push("firmas ACTIVAS de create_sale_v2 tras la secuencia de migraciones: " + active.size + " [" + resumen + "] — un CREATE OR REPLACE con lista de argumentos distinta AÑADE un overload sin retirar la anterior (PGRST203 / 42725; lección 20261024140000). Inspeccionar solo la última migración da un falso verde: retirar la firma legada con DROP calificado o no crear firmas divergentes");
      }
      // la firma activa (única) es la referencia del contrato; si la
      // reconstrucción no pudo determinar el estado, se analizan todas las
      // activas (fail-closed: cualquier incompatibilidad se reporta).
      const activeDefs = active.size >= 1 ? [...active.values()] : [{ file: latest, argList: null }];
      for (const def of activeDefs) {
        const sigArgList = def.argList
          ?? (latestSql.match(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.create_sale_v2\s*\(([\s\S]*?)\)\s*RETURNS/i) ?? [])[1];
        if (!sigArgList) {
          problems.push(def.file + ": no se pudo aislar la lista de parámetros de create_sale_v2");
          continue;
        }
        // partir params por comas a profundidad 0 (ignorando paréntesis y literales)
        const params = [];
        let depth = 0, cur = "", inStr = false;
        for (const ch of sigArgList) {
          if (inStr) { cur += ch; if (ch === "'") inStr = false; continue; }
          if (ch === "'") { inStr = true; cur += ch; continue; }
          if (ch === "(") { depth++; cur += ch; continue; }
          if (ch === ")") { depth--; cur += ch; continue; }
          if (ch === "," && depth === 0) { params.push(cur); cur = ""; continue; }
          cur += ch;
        }
        if (cur.trim()) params.push(cur);
        const parsed = params
          .map((p) => ({ name: (p.match(/^\s*(p_[a-z0-9_]+)\s/i) ?? [])[1], hasDefault: /DEFAULT/i.test(p) }))
          .filter((p) => p.name);
        const paramNames = new Set(parsed.map((p) => p.name));
        const REQUIRED_OK = new Set(["p_store_id", "p_seller_id", "p_items"]);
        for (const p of parsed) {
          if (!p.hasDefault && !REQUIRED_OK.has(p.name)) {
            problems.push(def.file + ": parámetro " + p.name + " sin DEFAULT (las llamadas que lo omiten dejan de resolver — fragilidad R-29)");
          }
        }
        // claves p_* enviadas por las 2 rutas al RPC
        const extractKeys = (rel, anchor) => {
          const src = read(path.join(REPO, rel));
          if (!src) return { file: rel, keys: null, why: "archivo ausente" };
          const code = stripComments(src);
          const i = code.indexOf(anchor);
          if (i < 0) return { file: rel, keys: null, why: "ancla '" + anchor.slice(0, 40) + "…' no encontrada" };
          let depth = 0, end = -1;
          for (let j = i + anchor.length - 1; j < code.length; j++) {
            if (code[j] === "{") depth++;
            else if (code[j] === "}") { depth--; if (depth === 0) { end = j; break; } }
          }
          if (end < 0) return { file: rel, keys: null, why: "bloque sin cerrar" };
          const block = code.slice(i, end);
          const keys = new Set([...block.matchAll(/\b(p_[a-z0-9_]+)\s*:/g)].map((m) => m[1]));
          return { file: rel, keys };
        };
        const callers = [
          extractKeys("src/app/api/pos/checkout/route.ts", ".rpc('create_sale_v2', {"),
          extractKeys("src/app/api/sync/batch/route.ts", "const v2Payload = {"),
        ];
        for (const c of callers) {
          if (!c.keys) { problems.push(c.file + ": " + c.why); continue; }
          for (const k of c.keys) {
            if (!paramNames.has(k)) {
              problems.push(c.file + ": envía " + k + " que NO existe en la firma vigente (" + def.file + ") — PGRST202");
            }
          }
          for (const req of REQUIRED_OK) {
            if (!c.keys.has(req)) {
              problems.push(c.file + ": no envía " + req + " (obligatorio sin DEFAULT en " + def.file + ") — PGRST202");
            }
          }
        }
      }
    }
    return {
      open: problems.length > 0,
      note: problems.length
        ? problems.join("; ")
        : "contrato firma↔código create_sale_v2 íntegro: UNA firma ACTIVA tras la secuencia histórica de migraciones (" + (latest ?? "?") + "; sin overloads residuales), todas las claves enviadas por checkout/sync-batch ∈ firma y todo parámetro más allá de p_store_id/p_seller_id/p_items con DEFAULT (test r29 + sonda §9; firmas acumuladas verificadas)",
    };
  },
  "R-20": () => {
    // SEC-001 — whitelist EXPLÍCITA de tablas globales de audit_logs (fail-closed).
    // Corregida 2026-12-23 (ADNEGOCIO-R20-SEC001-EXPLICIT-AUDIT-SCOPE-001): el
    // candidato null-safe (<> ALL store_scoped) fue RETIRADO por decisión del
    // propietario — concedía store_id NULL por defecto a tablas desconocidas.
    // Rev. P2 Codex 13:38Z: la forma instalada incorpora la guarda
    // table_name IS NOT NULL ((store_id NULL, table_name NULL) se RECHAZA) y el
    // PRE-CHEQUEO de filas violantes antes de cualquier swap.
    // Conservadora (§9: un falso «resuelto» es peor que un «abierto» sin señal):
    // enciende si (1) reaparece la clasificación abierta, (2) falta alguna global
    // histórica en la whitelist del SQL, (3) el registro de clasificación diverge
    // del SQL, (4) se pierden guards fail-closed / pre-chequeo / idempotencia /
    // autocuración, (5) desaparece la guarda NULL (hueco NULL/NULL), (6) una
    // tabla store-scoped de referencia entra en la whitelist, (7) la migración
    // deja de ser la última definición viva del constraint, o (8) reaparece el
    // archivo del candidato retirado.
    const migFile = path.join(REPO, "supabase/migrations/20261222120000_cp_sec001_audit_global_tables_whitelist.sql");
    const oldFile = path.join(REPO, "supabase/migrations/20261222120000_cp_sec001_audit_whitelist_null_safe.sql");
    const regFile = path.join(REPO, "docs/quality/business-rules/audit-table-classification.json");
    const problems = [];
    if (exists(oldFile)) problems.push("candidato null-safe RETIRADO aún presente (clasificación abierta)");
    let mig = null;
    try { mig = read(migFile); } catch { /* ignore */ }
    if (!mig) problems.push("migración 20261222120000 (whitelist explícita GLOBAL) ausente");
    else {
      // la lista instalada se define SOLO en la línea v_canonical (los LIKE de
      // los guards mencionan centinelas que no forman parte de la whitelist).
      const vcan = (mig.match(/v_canonical\s*:=\s*'(.*)';/) || [])[1] ?? "";
      if (!vcan) problems.push("v_canonical ausente: lista GLOBAL no identificable");
      if (vcan.includes("<> ALL")) problems.push("v_canonical instala la clasificación ABIERTA (prohibida por decisión del propietario)");
      for (const sent of ["profiles", "stores", "system", "master_products", "master_parties", "fin_rule_versions", "legal_incidents"]) {
        if (!vcan.includes("''" + sent + "''::text")) problems.push("global histórica ausente en la whitelist (" + sent + ")");
      }
      for (const sent of ["products", "transactions", "stock_movements", "store_cost_templates"]) {
        if (vcan.includes("''" + sent + "''::text")) problems.push("tabla store-scoped de referencia DENTRO de la whitelist (" + sent + ")");
      }
      if (!vcan.includes("(table_name IS NOT NULL)")) problems.push("guarda table_name IS NOT NULL ausente en v_canonical (hueco NULL/NULL del P2-1 de Codex)");
      if (!mig.includes("audit_logs_store_id_check no existe")) problems.push("guard fail-closed de existencia ausente");
      if (!mig.includes("forma inesperada del constraint")) problems.push("guard fail-closed de forma ausente");
      if (!mig.includes("INCOMPLETA")) problems.push("guard de regresión (whitelist incompleta) ausente");
      if (!mig.includes("endurecimiento")) problems.push("guard de forma laxa con entradas adicionales ausente");
      if (!mig.includes("CP-SEC-001-R20-PRECHECK")) problems.push("pre-chequeo de filas violantes (P2-2 de Codex) ausente");
      if (!mig.includes("convalidated") || !mig.includes("VALIDATE CONSTRAINT audit_logs_store_id_check")) problems.push("validación de constraint NOT VALID (P2-3 de Codex) ausente: un NO-OP sobre datos sin verificar reportaría éxito espurio");
      if (!mig.includes("v_def = v_canonical") || !mig.includes("NO coincide EXACTAMENTE")) problems.push("coincidencia EXACTA del predicado (P2-4 de Codex) ausente: el NO-OP por subcadenas bendeciría variantes permisivas (p. ej. disyuntiva extra OR table_name IS NULL)");
      if (!mig.includes("v_def = v_open OR v_def = v_loose") || !mig.includes("clasificación ABIERTA con variante no reconocida")) problems.push("autocuración por coincidencia EXACTA del predicado abierto (P2-5 de Codex) ausente: el swap por subcadena descartaría condiciones adicionales silenciosamente");
      try {
        const cat = read(path.join(REPO, "docs/quality/business-rules/BUSINESS-RULES-CATALOG.md"));
        if (!cat.includes("### SEC-007")) problems.push("catálogo CP-BRA-001 sin la regla SEC-007 (alcance de auditoría fail-closed)");
        const tm = read(path.join(REPO, "docs/quality/business-rules/TRACEABILITY-MATRIX.md"));
        if (!tm.includes("TR-SEC-007")) problems.push("matriz de trazabilidad CP-BRA-001 sin la fila TR-SEC-007");
      } catch {
        problems.push("catálogo/matríz CP-BRA-001 ilegibles");
      }
      if (!mig.includes("CP-SEC-001-R20-VERIFY")) problems.push("verificación post fail-closed ausente");
      if (!mig.includes("NO-OP")) problems.push("guard de idempotencia (NO-OP) ausente");
      if (!mig.includes("LIKE '%<> ALL (ARRAY[%'")) problems.push("autocuración de la forma abierta ausente");
      try {
        const reg = JSON.parse(read(regFile));
        const sqlList = [...new Set([...vcan.matchAll(/''([a-z_][a-z0-9_]*)''::text/g)].map((m) => m[1]))].sort();
        const regList = [...reg.global_audit_tables].sort();
        if (JSON.stringify(sqlList) !== JSON.stringify(regList)) {
          problems.push("divergencia registro↔SQL: registro=[" + regList.join(",") + "] sql=[" + sqlList.join(",") + "]");
        }
        if (!reg.store_scoped_tables || reg.store_scoped_tables.length === 0) {
          problems.push("registro sin tablas store-scoped (enforcement documentado perdido)");
        }
      } catch {
        problems.push("registro de clasificación audit-table-classification.json ausente o ilegible");
      }
    }
    // la migración debe ser la ÚLTIMA que define audit_logs_store_id_check (viva)
    const dir = path.join(REPO, "supabase/migrations");
    const latest = exists(dir) ? readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()
      .filter((f) => (read(path.join(dir, f)) ?? "").includes("ADD CONSTRAINT audit_logs_store_id_check")).pop() : null;
    if (latest !== "20261222120000_cp_sec001_audit_global_tables_whitelist.sql") problems.push("la def viva de audit_logs_store_id_check NO es la whitelist explícita de R-20 (última: " + latest + ")");
    return { open: problems.length > 0, note: problems.length
      ? "PROBLEMAS: " + problems.join("; ")
      : "whitelist EXPLÍCITA de audit_logs OK: 7 globales autorizadas con guarda NULL (par NULL/NULL rechazado), tablas store-scoped (42 documentadas) exigen store_id, desconocidas rechazadas 23514 (fail-closed); pre-chequeo de filas violantes antes de cualquier swap; registro↔SQL sin divergencia; guards, idempotencia y autocuración intactos" };
  },
  "R-14b": () => {
    // FIN-004 — asimetría de idempotencia contable (OPEN MEDIO P3, §6 fila 3:
    // FIN-004 ∈ reglas certificadas → el fix exige misión certificada).
    // Hallazgo registrado (20261124120000 §3): fin_post_payment_annulment
    // publica el asiento compensatorio ('anulacion', reversal_of=e.id) pero
    // NO marca status='reversed' en el asiento original ('pago'), a diferen-
    // cia de las variantes hermanas del mismo motor que SÍ hacen
    // UPDATE fin_entries SET status='reversed' WHERE id=e.id
    // (fin_post_document_annulment 20261113120100:531; partial-reversal
    // 20261115100000:123; origin-traceability 20261118130000:607; generations
    // 20261120120000:421). El dominio de fin_entries.status YA incluye
    // 'reversed' (20261113120000): el mecanismo existe, la omisión es solo de
    // la variante de pagos. Sonda conservadora (§9): verde mientras el stream
    // coincide EXACTAMENTE con el estado registrado (asimetría presente en la
    // variante de pagos, hermanas con su flip, dominio y guard intactos);
    // rojo ante deriva en CUALQUIER dirección — incluida la aparición del
    // flip en la variante de pagos, que sería un cambio sobre regla
    // certificada fuera del registro y exige reconciliar antes de confiar.
    // Un falso «resuelto» es peor que un «abierto» sin señal.
    const problems = [];
    const FLIP = /UPDATE\s+(public\.)?fin_entries\s+SET\s+status\s*=\s*'reversed'/i;
    const migs = (sh("ls supabase/migrations/*.sql") ?? "").split("\n").filter(Boolean);
    const fnBody = (file, name) => {
      const c = read(path.join(REPO, file)) ?? "";
      const re = new RegExp("CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+(public\\.)?" + name + "\\s*\\(", "i");
      const m = c.match(re);
      if (!m) return null;
      const end = c.indexOf("$function$;", m.index);
      return c.slice(m.index, end > 0 ? end + 11 : undefined);
    };
    let lastPayment = null, lastDoc = null, statusDomain = false, uqGuard = false;
    for (const f of migs) {
      const c = read(path.join(REPO, f)) ?? "";
      if (!c) continue;
      const b = fnBody(f, "fin_post_payment_annulment");
      if (b) lastPayment = { f: f.split("/").pop(), body: b };
      const d = fnBody(f, "fin_post_document_annulment");
      if (d) lastDoc = { f: f.split("/").pop(), body: d };
      if (/CHECK\s*\(status\s+IN\s*\('posted',\s*'reversed'\)\)/i.test(c)) statusDomain = true;
      if (/uq_payment_reversal_origin/.test(c)) uqGuard = true;
    }
    if (!lastPayment) problems.push("fin_post_payment_annulment ausente del stream (motor de reversas degradado)");
    else if (FLIP.test(lastPayment.body)) problems.push(`fin_post_payment_annulment (${lastPayment.f}) AHORA marca status='reversed': cambio sobre regla certificada fuera del registro — reconciliar R-14b antes de confiar`);
    if (!lastDoc) problems.push("fin_post_document_annulment ausente del stream (variante hermana degradada)");
    else if (!FLIP.test(lastDoc.body)) problems.push(`fin_post_document_annulment (${lastDoc.f}) perdió el flip status='reversed' del asiento original (regresión de la variante hermana)`);
    if (!statusDomain) problems.push("dominio de fin_entries.status perdió 'reversed' (mecanismo del fix ausente)");
    if (!uqGuard) problems.push("uq_payment_reversal_origin ausente (idempotencia estructural de reversas perdida)");
    return {
      open: problems.length > 0,
      note: problems.length
        ? "PROBLEMAS: " + problems.join("; ")
        : `asimetría R-14b vigente tal como está registrada: fin_post_payment_annulment=${lastPayment.f} SIN flip status='reversed' del asiento original; hermana fin_post_document_annulment=${lastDoc.f} CON flip (última re-emisión del stream); dominio fin_entries.status='posted'/'reversed' intacto (20261113120000); uq_payment_reversal_origin intacto. Cierre real = misión certificada §6 fila 3 (FIN-004) — la sonda NO decide el cierre`,
    };
  },
  "R-13": () => {
    // DOC-003 — HUMAN: vale de salida directo en 1 paso sin aprobación
    // (decisión del propietario pendiente desde 2026-12-08: cerrar el flujo
    // directo o exigir aprobación). PR #1752 corrigió el asiento y PILOT-004
    // (#1787, 2026-12-04) endureció la confianza de la ruta (withAuth+
    // withSecurity), pero NINGUNO cambió el control de flujo. Sonda
    // conservadora (§9): verde mientras la ruta vive con su POST directo y
    // los endurecimientos vigentes; rojo ante deriva en cualquier dirección —
    // ruta ausente o POST retirado (cierre del flujo no registrado) o
    // aparición de aprobación (decisión aplicada fuera del registro).
    const problems = [];
    const c = read(path.join(REPO, "src/app/api/vale-salida/route.ts")) ?? "";
    if (!c) problems.push("src/app/api/vale-salida/route.ts ausente (cierre del flujo directo por decisión del propietario no registrado — reconciliar R-13)");
    else {
      if (!/export const POST/.test(c)) problems.push("route.ts sin POST (flujo directo retirado — reconciliar decisión HUMAN R-13)");
      if (!/withAuth/.test(c)) problems.push("route.ts perdió withAuth (endurecimiento PILOT-004 #1787 regresado)");
      if (!/withSecurity/.test(c)) problems.push("route.ts perdió withSecurity (CSRF/rate-limit regresado)");
      if (/\baprobaci[oó]n\b|\bapproval\b/i.test(c)) problems.push("route.ts menciona flujo de aprobación — posible decisión del propietario aplicada fuera del registro — reconciliar R-13");
    }
    return {
      open: problems.length > 0,
      note: problems.length
        ? "PROBLEMAS: " + problems.join("; ")
        : "vale-salida vigente tal como está registrado: POST directo en 1 paso con withAuth+withSecurity (PILOT-004 #1787) y SIN flujo de aprobación; la decisión (cerrar o exigir aprobación) sigue pendiente del propietario",
    };
  },
  "R-28": () => {
    // SYS-006 — HUMAN: esquema base fuera de migraciones (products/stores/
    // profiles/transactions/suppliers…) + drift prod documentado en
    // audit-evidence/T0-DERIVA. Clase de riesgo ya materializada dos veces
    // (R-34: RLS en vivo sin versión; R-23: guard en vivo sin versión).
    // Decisión del propietario pendiente (snapshot canónico versionado).
    // Sonda conservadora (§9): verde mientras el estado documentado persiste
    // (NINGUNA migración del stream crea las 5 tablas base y el expediente
    // T0-DERIVA sigue en el repo); un CREATE TABLE de una tabla base dentro
    // de una migración = intento de snapshot fuera del registro → reconciliar.
    const problems = [];
    const BASE = ["products", "stores", "profiles", "transactions", "suppliers"];
    const claimants = [];
    const migs = (sh("ls supabase/migrations/*.sql") ?? "").split("\n").filter(Boolean);
    for (const f of migs) {
      const c = read(path.join(REPO, f)) ?? "";
      if (!c) continue;
      for (const t of BASE) {
        const re = new RegExp("CREATE\\s+TABLE\\s+(IF\\s+NOT\\s+EXISTS\\s+)?(public\\.)?\\b" + t + "\\b\\s*\\(", "i");
        if (re.test(c)) claimants.push(`${f.split("/").pop()} crea ${t}`);
      }
    }
    if (claimants.length) problems.push("migraciones que crean tablas base fuera del registro (posible snapshot SYS-006 sin decisión del propietario): " + claimants.join("; "));
    if (!exists(path.join(REPO, "audit-evidence/T0-DERIVA"))) problems.push("expediente audit-evidence/T0-DERIVA ausente (evidencia del drift documentada perdida)");
    return {
      open: problems.length > 0,
      note: problems.length
        ? "PROBLEMAS: " + problems.join("; ")
        : `drift SYS-006 vigente tal como está registrado: 0 migraciones crean las tablas base (${BASE.join("/")}); expediente audit-evidence/T0-DERIVA presente; el snapshot canónico sigue pendiente de decisión del propietario`,
    };
  },
};

// ---------------------------------------------------------------- higiene general
function hygiene() {
  let tracked = [];
  try { tracked = sh("git ls-files").split("\n").filter(Boolean); } catch { /* ignore */ }
  const envTracked = tracked.filter((f) => /^\.env/.test(path.basename(f)) || /\.env$/.test(f));
  let todo = 0;
  try {
    todo = parseInt(sh("grep -rIl --exclude-dir=node_modules --exclude-dir=.next -E 'TODO|FIXME' src scripts 2>/dev/null | wc -l") ?? "0", 10);
  } catch { /* ignore */ }
  return { tracked_env_files: envTracked, files_with_todo_or_fixme: todo };
}

// ---------------------------------------------------------------- main
const report = { ts: new Date().toISOString(), repo: REPO, checks: [], summary: {} };

const loaded = loadRegister();
if (loaded.error) {
  report.fatal = loaded.error;
  writeFileSync("/tmp/risk-scan-last.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(1);
}
const { reg, problems: schemaProblems } = loaded;

report.checks.push({ id: "schema", ok: schemaProblems.length === 0, note: schemaProblems.join("; ") || "esquema JSON valido" });
report.checks.push({ id: "consistency-md-json", ok: true, ...(await (async () => {
  const p = checkConsistency(reg);
  return { ok: p.length === 0, note: p.join("; ") || "MD y JSON consistentes" };
})()) });

const idsToProbe = probeArg ? [probeArg] : Object.keys(probes);
for (const id of idsToProbe) {
  const fn = probes[id];
  if (!fn) { report.checks.push({ id, ok: false, note: "sonda desconocida" }); continue; }
  try {
    const r = fn();
    const risk = reg.risks.find((x) => x.id === id);
    report.checks.push({ id, ok: true, risk_status: risk?.status ?? "?", risk_klass: risk?.klass ?? "?", risk_still_open: !!r.open, note: r.note, ...(r.secret_hits ? { secret_hits: r.secret_hits } : {}) });
  } catch (e) {
    report.checks.push({ id, ok: false, note: "sonda fallo: " + e.message.slice(0, 160) });
  }
}
report.hygiene = hygiene();
report.summary = {
  total: reg.risks.length,
  by_status: reg.risks.reduce((a, r) => ((a[r.status] = (a[r.status] ?? 0) + 1), a), {}),
  by_klass_open: reg.risks.filter((r) => r.status === "OPEN").reduce((a, r) => ((a[r.klass] = (a[r.klass] ?? 0) + 1), a), {}),
  probes_with_automated_signal: Object.keys(probes).length,
};

try { writeFileSync("/tmp/risk-scan-last.json", JSON.stringify(report, null, 2)); } catch { /* /tmp puede no existir */ }
console.log(JSON.stringify(report, null, 2));

if (flag("--strict")) {
  const bad = report.checks.filter((c) => !c.ok || c.risk_still_open);
  process.exit(bad.length ? 1 : 0);
}
