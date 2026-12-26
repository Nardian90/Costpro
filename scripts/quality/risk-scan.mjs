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

// REPO raíz de fuentes: el repo real por defecto; RISK_SCAN_REPO permite
// apuntar la sonda a un árbol de fixtures para pruebas adversariales (los
// tests de la sonda R-27 lo usan para verificar que el mecanismo detecta
// helpers ignorados — mismo código de producción, fixture controlado).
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
    const vit = read(path.join(REPO, "vitest.config.ts")) ?? "";
    const doc = read(path.join(REPO, "docs/branch-protection.md")) ?? "";
    const m = vit.match(/global:\s*\{\s*lines:\s*(\d+),\s*functions:\s*(\d+),\s*branches:\s*(\d+),\s*statements:\s*(\d+)/);
    const docSays80 = doc.includes("80%");
    const ok = !m || !docSays80;
    return { open: !ok, note: `umbrales reales=${m ? m.slice(1).join("/") : "no encontrados"}; doc menciona 80%=${docSays80}` };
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
    if (!process.env.REMOTE_CHECK) {
      return { open: true, note: "verificacion local: docs/branch-protection.md existe=" + exists(path.join(REPO, "docs/branch-protection.md")) + ". Para verificar contra GitHub: REMOTE_CHECK=1 GITHUB_PAT=<pat> node scripts/quality/risk-scan.mjs --probe R-36" };
    }
    try {
      const out = execSync("curl -s -o /dev/null -w '%{http_code}' -H \"Authorization: Bearer $GITHUB_PAT\" https://api.github.com/repos/Nardian90/Costpro/branches/main/protection", { encoding: "utf8" });
      const code = parseInt(out, 10);
      return { open: code === 404, note: `GET branches/main/protection HTTP=${code} (404 = SIN proteccion, riesgo abierto; 200 = protegido)` };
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
    const splitTopLevelSql = (list) => {
      const parts = [];
      let depth = 0, cur = "", inStr = false;
      for (const ch of list) {
        if (inStr) { cur += ch; if (ch === "'") inStr = false; continue; }
        if (ch === "'") { inStr = true; cur += ch; continue; }
        if (ch === "(") { depth++; cur += ch; continue; }
        if (ch === ")") { depth--; cur += ch; continue; }
        if (ch === "," && depth === 0) { parts.push(cur); cur = ""; continue; }
        cur += ch;
      }
      if (cur.trim()) parts.push(cur);
      return parts;
    };
    const normType = (el) => {
      let x = el.replace(/\s+/g, " ").trim().toLowerCase();
      const m = x.match(/^p_[a-z0-9_]+\s+(.+)$/);
      if (m) x = m[1].trim();
      // separar DEFAULT (en creates el tipo va primero; el default no es tipo)
      const d = x.match(/^(.+?)\s+default\s+.+$/i);
      if (d) x = d[1].trim();
      return x;
    };
    const migDir = path.join(REPO, "supabase/migrations");
    let migFiles = [];
    try {
      migFiles = readdirSync(migDir).filter((f) => /^\d{14}_.*\.sql$/.test(f)).sort();
    } catch { /* ignore */ }
    // ── Reconstrucción de las firmas ACTIVAS (secuencia histórica) ──
    const active = new Map(); // key: tipos normalizados (join ",") → { file, argList }
    let latest = null;
    let latestSql = null;
    let unqualifiedDropAmbiguous = false;
    for (const f of migFiles) {
      const raw = read(path.join(migDir, f));
      if (!raw) continue;
      const t = stripSqlComments(raw);
      if (!/create_sale_v2/.test(t)) continue;
      // drops calificados: DROP FUNCTION [IF EXISTS] [public.]create_sale_v2 (args) [CASCADE|RESTRICT]
      let qualifiedDrops = 0;
      for (const m of t.matchAll(/DROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?(?:public\.)?create_sale_v2\s*\(([^;]*?)\)\s*(?:CASCADE|RESTRICT)?\s*;/gi)) {
        const types = splitTopLevelSql(m[1]).filter((p) => p.trim()).map((p) => normType(p));
        active.delete(types.join(","));
        qualifiedDrops++;
      }
      // drop SIN calificar (sin paréntesis): solo válido con una firma activa
      if (/\bDROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?(?:public\.)?create_sale_v2\s*(?:(?:CASCADE|RESTRICT)\s*)?(?:;|--|$)/im.test(t.replace(/create_sale_v2\s*\(/i, "create_sale_v2_NOCALL("))) {
        if (active.size > 1) {
          problems.push(f + ": DROP FUNCTION sin calificar con " + active.size + " firmas activas de create_sale_v2 — el stream aborta con 42725 (lección 20261024140000)");
          unqualifiedDropAmbiguous = true;
        } else {
          active.clear();
        }
      }
      // creates (cualquier posición; en orden de aparición dentro del archivo)
      if (/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?create_sale_v2\s*\(/i.test(t)) {
        for (const m of t.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?create_sale_v2\s*\(([\s\S]*?)\)\s*RETURNS/gi)) {
          const argList = m[1];
          const types = splitTopLevelSql(argList).filter((p) => p.trim()).map((p) => normType(p));
          active.set(types.join(","), { file: f, argList });
        }
      }
    }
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
