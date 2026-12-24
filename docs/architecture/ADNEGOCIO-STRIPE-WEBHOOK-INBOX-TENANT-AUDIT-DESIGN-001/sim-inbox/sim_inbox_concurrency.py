#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SIM-INBOX-001 · Simulación del mecanismo de claim/lease/idempotencia del
inbox de webhooks de Stripe PROPUESTO en el diseño
(ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001).

· Motor: SQLite local EFÍMERO (directorio temporal por corrida — tempfile.mkdtemp
  —, sin tocar ninguna BD de Costpro: ni producción ni CostproE2E, ni el árbol
  del checkout). No ejecuta DDL/DML en Costpro.
· Concurrencia REAL: procesos del sistema operativo independientes
  (multiprocessing), cada uno con su propia conexión; WAL + busy_timeout.
· Fidelidad: se simula EXACTAMENTE el mecanismo de bloqueo elegido en el
  diseño — claim atómico mediante UPDATE condicional sobre el estado/lease,
  unicidad de stripe_event_id por PK, guard de versión por tenant y
  marcaje PROCESSED con OUTCOME en la MISMA transacción que los efectos.
  Alineación P2-B Codex 2026-12-24: SKIPPED_STALE es un OUTCOME de
  status='PROCESSED' (como el DDL §12-D y §4.2/§5.4), NO un estado propio.
· REPRODUCIBLE desde cualquier checkout (P2-C Codex 2026-12-24): cero rutas
  absolutas — BD en directorio temporal y evidencia junto al script
  (repo-relativa). Sobreescribibles: SIM_INBOX_DB / SIM_INBOX_EVIDENCE.
· LÍMITES declarados: SQLite serializa escritores a nivel de base completa
  (PostgreSQL usa MVCC + bloqueos de fila; bajo READ COMMITTED el UPDATE
  re-evalúa el predicado sobre la versión más reciente de la fila — mismo
  resultado semántico). La simulación demuestra la LÓGICA del mecanismo;
  NO certifica por sí misma el comportamiento transaccional de PostgreSQL
  (validación PostgreSQL real PENDIENTE de implementación autorizada en
  CostproE2E con transacciones reversibles).

Escenarios: S1..S7, S8, S11, S16, S18 (mapa en la matriz §10 del informe).
"""
import json, os, sqlite3, tempfile, time, sys, uuid
import multiprocessing as mp
from multiprocessing import Process, Barrier, Queue

# Rutas REPRODUCIBLES (P2-C): BD en directorio temporal por corrida; evidencia
# junto al script (repo-relativa). Un checkout limpio lo ejecuta tal cual:
#   python3 docs/architecture/ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001/sim-inbox/sim_inbox_concurrency.py
# P2 Codex ronda 3 («spawn-safe»): la ruta de la BD se propaga por VARIABLE DE
# ENTORNO (heredada por hijos bajo fork Y spawn/forkserver — Python 3.14 usa
# spawn por defecto en POSIX): cada proceso hijo re-importa el módulo y lee
# SIM_INBOX_DB, garantizando que TODOS comparten la MISMA BD aunque el módulo
# se re-ejecute en el hijo. Los TARGETS de Process están a NIVEL DE MÓDULO
# (picklables bajo cualquier contexto de arranque).
_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))


def _default_db_path():
    d = os.path.join(tempfile.gettempdir(), f"sim-inbox-{os.getpid()}-{uuid.uuid4().hex[:8]}")
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, "inbox_sim.db")


if "SIM_INBOX_DB" in os.environ:
    DB_PATH = os.environ["SIM_INBOX_DB"]
else:
    DB_PATH = _default_db_path()
    os.environ["SIM_INBOX_DB"] = DB_PATH  # los hijos heredan la MISMA BD
EVIDENCE_PATH = os.environ.get("SIM_INBOX_EVIDENCE", os.path.join(_SCRIPT_DIR, "evidence.json"))
MAX_ATTEMPTS = 5
LEASE_SECONDS = 2  # lease corto para que la recuperación sea visible en segundos

# ── Esquema simulado (proyección SQLite del DDL propuesto en §4/§C del informe) ──
SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS billing_webhook_events (
  event_id TEXT PRIMARY KEY,                      -- stripe_event_id (unicidad de BD)
  event_type TEXT NOT NULL,
  tenant_id TEXT,
  status TEXT NOT NULL DEFAULT 'RECEIVED'
    CHECK (status IN ('RECEIVED','PROCESSING','PROCESSED','RETRYABLE_FAILED','DEAD_LETTER')),
  outcome TEXT CHECK (outcome IN ('APPLIED','SKIPPED_DUPLICATE','SKIPPED_STALE','SKIPPED_NO_TENANT') OR outcome IS NULL),
  received_at REAL NOT NULL,
  processing_started_at REAL,
  processed_at REAL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  error_class TEXT,
  claimed_by TEXT,
  lease_expires_at REAL,
  payload_hash TEXT NOT NULL,
  normalized_effects TEXT NOT NULL DEFAULT '{}'   -- inputs de efecto (P2-A): la recuperación NO depende de 2ª entrega
);
CREATE TABLE IF NOT EXISTS tenant_state (
  tenant_id TEXT PRIMARY KEY,
  plan TEXT NOT NULL,
  subscription_status TEXT NOT NULL,
  plan_version INTEGER NOT NULL DEFAULT 0,        -- reloj lógico anti-regresión
  updated_at REAL
);
CREATE TABLE IF NOT EXISTS effects_log (          -- efectos de negocio materializados
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  UNIQUE (event_id, kind)                         -- un efecto por evento y clase
);
CREATE TABLE IF NOT EXISTS biz_audit (            -- auditoría de negocio (user_audit_log simulado)
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE                   -- sin duplicados aunque el efecto se reintente
);
"""

def conn():
    c = sqlite3.connect(DB_PATH, timeout=10, isolation_level=None)  # autocommit; transacciones explícitas con BEGIN IMMEDIATE
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA busy_timeout=8000")
    return c

def now(): return time.time()

# ── Operaciones del diseño (proyección directa del contrato §C) ──

# P2-A (Codex 2026-12-24 16:43Z, «Preserve the event-specific plan during
# recovery»): la resolución del plan es EXPLÍCITA y por tipo de evento (§6.1):
#   · SET de plan:            checkout.session.completed (metadata.plan) y
#                             customer.subscription.deleted (→ free).
#   · PRESERVAR el vigente:   invoice.paid (renovación) y
#                             customer.subscription.updated (solo estado).
# No existe un plan por defecto: inventar 'pro' cuando el evento no lleva ese
# dato degrada un tenant enterprise durante la recuperación. El sentinel se
# resuelve DENTRO de la transacción de efectos leyendo el estado local —
# sin 2ª entrega de Stripe y sin constantes del worker.
PRESERVE_CURRENT = "__PRESERVE_CURRENT__"


def normalized_inputs(event_type, plan=None, subscription_status=None, version=None, tenant_hint=None):
    """Inputs de efecto normalizados POR TIPO DE EVENTO (matriz §6.1 — P2-A).

    La relación evento → inputs → efectos → resultado esperado es EXPLÍCITA:
      checkout.session.completed    → {plan: <metadata.plan>, status: active}
      customer.subscription.updated → {plan_resolution: PRESERVE_CURRENT, status: <mapeado>}
      customer.subscription.deleted → {plan: 'free', status: 'cancelled'}
      invoice.paid                  → {plan_resolution: PRESERVE_CURRENT, status: 'active'} (renovación)
    """
    if version is None:
        raise ValueError("version (señal de frescura §6.3) es OBLIGATORIA en los inputs normalizados")
    base = {"tenant_hint": tenant_hint, "version": version}
    if event_type == "checkout.session.completed":
        if not plan:
            raise ValueError("checkout.session.completed exige plan EXPLÍCITO (metadata.plan) — no se inventa")
        return {**base, "plan": plan, "subscription_status": subscription_status or "active"}
    if event_type == "customer.subscription.deleted":
        return {**base, "plan": "free", "subscription_status": "cancelled"}
    if event_type == "customer.subscription.updated":
        return {**base, "plan_resolution": "PRESERVE_CURRENT",
                "subscription_status": subscription_status or "active"}
    if event_type == "invoice.paid":
        return {**base, "plan_resolution": "PRESERVE_CURRENT", "subscription_status": "active"}
    raise ValueError(f"tipo de evento sin inputs normalizados definidos (§6.1): {event_type}")


def receive(c, event_id, event_type, tenant_id, payload_hash, normalized_effects=None):
    """Recepción duradera: INSERT ... ON CONFLICT DO NOTHING (SQLite: OR IGNORE).
    Devuelve 'created' si esta entrega es la primera recepción durable.
    P2-A: la fila persiste los INPUTS DE EFECTO NORMALIZADOS derivados del
    payload verificado — la recuperación NO depende de una segunda entrega de
    Stripe. Los inputs son OBLIGATORIOS y EXPLÍCITOS (normalized_inputs):
    jamás se inventa un plan por defecto (un fallback 'pro' degradaría un
    tenant enterprise en la recuperación de una renovación)."""
    if normalized_effects is None:
        raise ValueError("normalized_effects es OBLIGATORIO (ver normalized_inputs): los inputs de efecto se derivan del tipo de evento §6.1 — no existe plan por defecto")
    cur = c.execute(
        "INSERT OR IGNORE INTO billing_webhook_events (event_id,event_type,tenant_id,received_at,payload_hash,normalized_effects)"
        " VALUES (?,?,?,?,?,?)",
        (event_id, event_type, tenant_id, now(), payload_hash, json.dumps(normalized_effects)))
    return "created" if cur.rowcount == 1 else "already_received"

def claim(c, worker_id):
    """Reclamación atómica: gana exactamente un worker.
    UPDATE condicional sobre estado + lease (equivalente a ... FOR UPDATE SKIP LOCKED)."""
    t = now()
    with sqlite3.Transaction(c) if False else _tx(c):
        cur = c.execute(
            "UPDATE billing_webhook_events SET status='PROCESSING', claimed_by=?,"
            " processing_started_at=?, attempts=attempts+1, lease_expires_at=?"
            " WHERE rowid = ("
            "   SELECT rowid FROM billing_webhook_events"
            "    WHERE status='RECEIVED' OR (status IN ('PROCESSING','RETRYABLE_FAILED') AND lease_expires_at <= ?)"
            "    ORDER BY received_at LIMIT 1 FOR UPDATE)"
            " RETURNING event_id, event_type, tenant_id, attempts", (worker_id, t, t + LEASE_SECONDS, t))
        row = cur.fetchone()
        return dict(row) if row else None

class _tx:
    """BEGIN IMMEDIATE (bloqueo de escritura) con commit/rollback explícito."""
    def __init__(self, c): self.c = c
    def __enter__(self):
        self.c.execute("BEGIN IMMEDIATE")
        return self.c
    def __exit__(self, et, ev, tb):
        if et is None: self.c.execute("COMMIT")
        else: self.c.execute("ROLLBACK")
        return False

# SQLite no soporta UPDATE...RETURNING con subconsulta FOR UPDATE: reemplazo fiel del
# patrón claim: transacción inmediata → SELECT candidato → UPDATE condicional (rowcount).

def claim_sqlite(c, worker_id):
    t = now()
    with _tx(c):
        row = c.execute(
            "SELECT event_id, event_type, tenant_id, attempts, normalized_effects FROM billing_webhook_events"
            " WHERE status='RECEIVED'"
            "    OR (status='PROCESSING' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?)"
            "    OR (status='RETRYABLE_FAILED' AND (lease_expires_at IS NULL OR lease_expires_at <= ?))"
            " ORDER BY received_at LIMIT 1", (t, t)).fetchone()
        if row is None:
            return None
        event_id = row[0]
        cur = c.execute(
            "UPDATE billing_webhook_events SET status='PROCESSING', claimed_by=?,"
            " processing_started_at=?, attempts=attempts+1, lease_expires_at=?"
            " WHERE event_id=? AND ("
            "     status='RECEIVED'"
            "  OR (status='PROCESSING' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?)"
            "  OR (status='RETRYABLE_FAILED' AND (lease_expires_at IS NULL OR lease_expires_at <= ?)))",
            (worker_id, t, t + LEASE_SECONDS, event_id, t, t))
        if cur.rowcount != 1:  # otro proceso lo reclamó en la misma ventana
            return None
        try:
            normalized = json.loads(row[4]) if row[4] else {}
        except (ValueError, TypeError):
            normalized = {}
        return {"event_id": row[0], "event_type": row[1], "tenant_id": row[2],
                "attempts": row[3] + 1, "normalized_effects": normalized}

def version_guard(c, tenant_id, incoming_version):
    """Guard de versión anti-regresión: solo aplica si incoming > actual."""
    row = c.execute("SELECT plan_version FROM tenant_state WHERE tenant_id=?", (tenant_id,)).fetchone()
    current = row[0] if row else -1
    return incoming_version > current

def apply_effects_and_mark(c, event_id, tenant_id, plan, status, version, mid_crash=False):
    """Transacción ÚNICA: efectos (tenants+profiles sync simulados) + auditoría de negocio
    + marcaje PROCESSED con outcome. Un fallo aquí ⇒ ROLLBACK total ⇒ el evento
    vuelve a ser reclamable.
    P2-B: SKIPPED_STALE es un OUTCOME (status sigue siendo PROCESSED), como en
    el DDL §12-D y la máquina de estados §4.2.
    P2-A (ronda 6): la resolución del plan ocurre DENTRO de la transacción —
    plan explícito (SET de §6.1) o PRESERVE_CURRENT leyendo el plan VIGENTE
    del estado local. Sin estado local que preservar ⇒ SKIPPED_NO_TENANT
    (fail-closed: NO se inventa 'pro')."""
    with _tx(c):
        if not version_guard(c, tenant_id, version):
            c.execute("UPDATE billing_webhook_events SET status='PROCESSED', outcome='SKIPPED_STALE', processed_at=?,"
                      " lease_expires_at=NULL, claimed_by=NULL WHERE event_id=?", (now(), event_id))
            return "SKIPPED_STALE"
        if plan == PRESERVE_CURRENT:
            row = c.execute("SELECT plan FROM tenant_state WHERE tenant_id=?", (tenant_id,)).fetchone()
            if row is None:
                # No hay plan vigente que preservar: el evento NO lleva plan y
                # el tenant no existe — se marca PROCESSED sin efecto (no se
                # fabrica un plan; ver §6.1: invoice.paid/updated sin tenant).
                c.execute("UPDATE billing_webhook_events SET status='PROCESSED', outcome='SKIPPED_NO_TENANT', processed_at=?,"
                          " lease_expires_at=NULL, claimed_by=NULL WHERE event_id=?", (now(), event_id))
                return "SKIPPED_NO_TENANT"
            plan = row[0]  # el plan VIGENTE del tenant (enterprise sigue enterprise)
        elif not isinstance(plan, str) or not plan or plan == PRESERVE_CURRENT:
            raise ValueError("plan inválido: se exige plan explícito (§6.1) o PRESERVE_CURRENT — sin fallback genérico")
        c.execute("INSERT INTO tenant_state (tenant_id, plan, subscription_status, plan_version, updated_at)"
                  " VALUES (?,?,?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET plan=excluded.plan,"
                  " subscription_status=excluded.subscription_status, plan_version=excluded.plan_version,"
                  " updated_at=excluded.updated_at", (tenant_id, plan, status, version, now()))
        c.execute("INSERT OR IGNORE INTO effects_log (event_id, kind) VALUES (?, 'PLAN_SYNC')", (event_id,))
        c.execute("INSERT OR IGNORE INTO biz_audit (event_id) VALUES (?)", (event_id,))
        if mid_crash:
            os._exit(1)   # caída ANTES del COMMIT → SQLite rueda atrás la transacción
        cur = c.execute("UPDATE billing_webhook_events SET status='PROCESSED', outcome='APPLIED', processed_at=?,"
                        " lease_expires_at=NULL, claimed_by=NULL WHERE event_id=?", (now(), event_id))
        assert cur.rowcount == 1
        return "APPLIED"


def apply_from_event(c, ev, mid_crash=False):
    """Aplica los efectos CONDUCIDOS POR LOS INPUTS PERSISTIDOS en la fila del
    inbox (P2-A ronda 4+6): plan explícito (SET) o PRESERVE_CURRENT — sin
    constantes del worker y sin fallback 'pro'. Llamado tanto por el worker
    original como por el recovery: mismo efecto, misma fuente de verdad."""
    ne = ev.get("normalized_effects") or {}
    if ne.get("plan"):
        plan = ne["plan"]                                   # SET explícito (checkout / deleted→free)
    elif ne.get("plan_resolution") == "PRESERVE_CURRENT":
        plan = PRESERVE_CURRENT                             # preserva el VIGENTE (renovación / updated)
    else:
        raise ValueError(f"inputs de efecto sin plan ni plan_resolution (evento {ev['event_id']}) — recepción malformada")
    status = ne.get("subscription_status")
    if not status:
        raise ValueError(f"inputs de efecto sin subscription_status (evento {ev['event_id']})")
    version = int(ne.get("version", 0))
    return apply_effects_and_mark(c, ev["event_id"], ev["tenant_id"], plan, status, version=version, mid_crash=mid_crash)

def process_one(c, worker_id, crash_after=None):
    """Ciclo completo de un worker: claim → (opcional crash) → efectos+marcaje.
    P2 Codex ronda 4 («drive recovery from persisted normalized effects»)+
    ronda 6 («preserve the event-specific plan»): los efectos se conducen
    EXCLUSIVAMENTE por los INPUTS PERSISTIDOS en la fila — plan explícito o
    PRESERVE_CURRENT resuelto con el estado local DENTRO de la transacción —
    sin constantes del worker y SIN FALLBACK 'pro': una renovación de un
    tenant enterprise jamás se degrada, y una eliminación establece free."""
    ev = claim_sqlite(c, worker_id)
    if ev is None:
        return {"worker": worker_id, "outcome": "NO_EVENT"}
    if crash_after == "claim":   # caída tras reclamar, antes de efectos
        os._exit(1)
    outcome = apply_from_event(c, ev, mid_crash=(crash_after == "mid_effect"))
    if crash_after == "commit":  # caída tras COMMIT, antes de responder a Stripe
        os._exit(1)
    return {"worker": worker_id, "outcome": outcome, "event_id": ev["event_id"]}

# ── Infraestructura de escenarios ──

def reset_db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    if os.path.exists(DB_PATH): os.remove(DB_PATH)
    c = conn(); c.executescript(SCHEMA); c.close()

def spawn_workers(n, barrier, results_q, crash_after=None):
    ps = [Process(target=_spawn_work, args=(i, barrier, results_q, crash_after)) for i in range(n)]
    for p in ps: p.start()
    for p in ps: p.join(timeout=30)
    return ps


def _spawn_work(i, barrier, results_q, crash_after):
    """Target de Process a NIVEL DE MÓDULO (P2 Codex ronda 3: los cierres
    locales no son picklables bajo spawn/forkserver — Python 3.14 POSIX)."""
    c = conn()
    try:
        barrier.wait(timeout=15)
        if crash_after and i == 0:
            # solo el worker 0 se estrella en el punto indicado
            if crash_after == "persist":
                return
            res = process_one(c, f"worker-{i}", crash_after=crash_after)
            results_q.put(res)
            return
        res = process_one(c, f"worker-{i}")
        results_q.put(res)
    finally:
        c.close()

def snapshot(c):
    return {
        "events": [dict(r) for r in c.execute(
            "SELECT event_id,status,outcome,attempts,claimed_by FROM billing_webhook_events").fetchall()],
        "tenant_state": [dict(r) for r in c.execute("SELECT * FROM tenant_state").fetchall()],
        "effects": [dict(r) for r in c.execute("SELECT event_id,kind FROM effects_log").fetchall()],
        "biz_audit_rows": c.execute("SELECT count(*) FROM biz_audit").fetchone()[0],
    }

RESULTS = {}

def record(name, expected, observed, ok):
    RESULTS[name] = {"esperado": expected, "observado": observed, "OK": bool(ok)}

# ── S1: primer evento válido ──
def s1():
    reset_db(); c = conn()
    receive(c, "evt_s1", "checkout.session.completed", "t-1", "h1",
            normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-1"))
    res = process_one(c, "w0")
    snap = snapshot(c)
    record("S1 primer evento válido",
           "1 fila PROCESSED; 1 efecto PLAN_SYNC; 1 fila de auditoría",
           {"res": res, "snapshot": snap},
           snap["events"][0]["status"] == "PROCESSED" and len(snap["effects"]) == 1 and snap["biz_audit_rows"] == 1)
    c.close()

# ── S2: mismo evento repetido secuencialmente ──
def s2():
    reset_db(); c = conn()
    receive(c, "evt_s2", "checkout.session.completed", "t-2", "h2",
            normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-2"))
    process_one(c, "w0")
    r2 = receive(c, "evt_s2", "checkout.session.completed", "t-2", "h2",
                 normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-2"))  # redelivery
    snap = snapshot(c)
    record("S2 redelivery secuencial",
           "2ª recepción → already_received (0 filas nuevas); estado SIN cambios extra; auditoría=1",
           {"2ª recepción": r2, "snapshot": snap},
           r2 == "already_received" and len(snap["effects"]) == 1 and snap["biz_audit_rows"] == 1)
    c.close()

# ── S3: dos entregas simultáneas del mismo evento (webhook duplicado en paralelo) ──
def _deliver_s3(tag, barrier, q):
    """Target de Process a NIVEL DE MÓDULO (spawn-safe)."""
    cc = conn()
    barrier.wait(timeout=15)
    r = receive(cc, "evt_s3", "checkout.session.completed", "t-3", "h3",
                normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-3"))
    q.put((tag, r)); cc.close()


def s3():
    reset_db(); c = conn()
    q = Queue(); barrier = Barrier(2)
    ps = [Process(target=_deliver_s3, args=(i, barrier, q)) for i in range(2)]
    [p.start() for p in ps]; [p.join(timeout=20) for p in ps]
    results = [q.get() for _ in range(2)]
    process_one(c, "w0")          # el que recibió 'created' procesa
    snap = snapshot(c)
    created = sum(1 for _, r in results if r == "created")
    record("S3 dos entregas simultáneas del mismo stripe_event_id",
           "exactamente 1 recepción 'created' (PK); 1 efecto; 1 auditoría",
           {"recepciones": results, "created_count": created, "snapshot": snap},
           created == 1 and len(snap["effects"]) == 1 and snap["biz_audit_rows"] == 1)
    c.close()

# ── S4: dos workers reclamando el mismo evento ──
def _s4_worker(i, q, barrier):
    """Target de Process a NIVEL DE MÓDULO (spawn-safe). Aplica los efectos
    desde los INPUTS PERSISTIDOS de la fila reclamada (P2-A ronda 4+6)."""
    cc = conn(); barrier.wait(timeout=15)
    ev = claim_sqlite(cc, f"worker-{i}")
    q.put(("claim", i, bool(ev)))
    if ev:
        apply_from_event(cc, ev)
    cc.close()


def s4():
    reset_db(); c = conn()
    receive(c, "evt_s4", "checkout.session.completed", "t-4", "h4",
            normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-4"))
    q = Queue(); barrier = Barrier(2)
    ps = [Process(target=_s4_worker, args=(i, q, barrier)) for i in range(2)]
    [p.start() for p in ps]; [p.join(timeout=20) for p in ps]
    claims = [q.get() for _ in range(2)]
    snap = snapshot(c)
    winners = sum(1 for _, _, won in claims if won)
    record("S4 dos workers reclaman el mismo evento",
           "exactamente 1 ganador; 1 efecto; attempts=1",
           {"claims": claims, "snapshot": snap},
           winners == 1 and len(snap["effects"]) == 1 and snap["events"][0]["attempts"] == 1)
    c.close()

# ── S5: caída tras persistir el inbox (antes del claim) ──
def s5():
    reset_db(); c = conn()
    # P2 Codex ronda 4 («drive recovery from persisted normalized effects»): la
    # recepción persiste inputs DISTINTIVOS (plan enterprise) — la recuperación
    # debe aplicar EXACTAMENTE eso (no constantes del worker): si tras el crash
    # el tenant queda en 'enterprise', la recuperación se condujo por la fila.
    receive(c, "evt_s5", "checkout.session.completed", "t-5", "h5",
            normalized_effects=normalized_inputs("checkout.session.completed", plan="enterprise", version=2, tenant_hint="t-5"))
    spawn_workers(1, Barrier(1), Queue(), crash_after="persist")  # el proceso muere tras la recepción
    snap1 = snapshot(c)
    res = process_one(conn(), "recovery")                          # recuperación posterior
    snap2 = snapshot(c)
    record("S5 caída tras persistir el inbox",
           "evento queda RECEIVED (durable); la recuperación aplica los inputs PERSISTIDOS (plan enterprise) 1 vez",
           {"antes_recovery": snap1, "después": snap2, "outcome": res["outcome"]},
           snap1["events"][0]["status"] == "RECEIVED" and snap2["events"][0]["status"] == "PROCESSED"
           and len(snap2["effects"]) == 1
           and snap2["tenant_state"][0]["plan"] == "enterprise")
    c.close()

# ── S6: caída DURANTE la transacción de efectos (rollback total) ──
def s6():
    reset_db(); c = conn()
    receive(c, "evt_s6", "checkout.session.completed", "t-6", "h6",
            normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-6"))
    spawn_workers(1, Barrier(1), Queue(), crash_after="mid_effect")
    snap1 = snapshot(c)
    time.sleep(LEASE_SECONDS + 0.3)   # el lease del proceso muerto debe vencer antes de reclamar
    res = process_one(conn(), "recovery")
    snap2 = snapshot(c)
    record("S6 caída durante la transacción (efecto sin confirmar)",
           "ROLLBACK: sin efectos ni marcaje; recovery procesa 1 vez (efectos=1)",
           {"tras_crash": snap1, "tras_recovery": snap2, "outcome": res["outcome"]},
           len(snap1["effects"]) == 0 and snap1["biz_audit_rows"] == 0
           and len(snap2["effects"]) == 1 and snap2["biz_audit_rows"] == 1
           and snap2["events"][0]["status"] == "PROCESSED")
    c.close()

# ── S7: caída tras COMMIT y antes de responder a Stripe ──
def s7():
    reset_db(); c = conn()
    receive(c, "evt_s7", "checkout.session.completed", "t-7", "h7",
            normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-7"))
    spawn_workers(1, Barrier(1), Queue(), crash_after="commit")
    snap1 = snapshot(c)
    r = receive(conn(), "evt_s7", "checkout.session.completed", "t-7", "h7",
                normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-7"))  # Stripe reintenta
    ev = claim_sqlite(conn(), "w-retry")                           # NO debe poder reclamarse
    snap2 = snapshot(c)
    record("S7 caída tras commit, antes de responder 200",
           "evento ya PROCESSED; redelivery → already_received; claim → None (sin re-proceso)",
           {"tras_crash": snap1, "redelivery": r, "claim": ev, "final": snap2},
           r == "already_received" and ev is None and snap2["events"][0]["status"] == "PROCESSED"
           and len(snap2["effects"]) == 1)
    c.close()

# ── S8: fallo temporal → RETRYABLE_FAILED → reintento → PROCESSED ──
def s8():
    reset_db(); c = conn()
    receive(c, "evt_s8", "checkout.session.completed", "t-8", "h8",
            normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-8"))
    ev = claim_sqlite(c, "w0")
    with _tx(c):  # fallo temporal clasificado: se libera el lease con RETRYABLE_FAILED
        c.execute("UPDATE billing_webhook_events SET status='RETRYABLE_FAILED', last_error='pg unavailable',"
                  " error_class='TRANSIENT', lease_expires_at=NULL WHERE event_id=?", (ev["event_id"],))
    ev2 = claim_sqlite(c, "w1")   # recovery reclama los RETRYABLE_FAILED con lease NULL
    out = apply_from_event(c, ev2)
    snap = snapshot(c)
    record("S8 fallo temporal de PostgreSQL → reintento",
           "attempts=2; estado PROCESSED; 1 efecto",
           {"snapshot": snap, "outcome": out}, snap["events"][0]["attempts"] == 2 and snap["events"][0]["status"] == "PROCESSED")
    c.close()

# ── S11: evento antiguo llega después de uno nuevo (anti-regresión + preservación) ──
def s11():
    reset_db(); c = conn()
    # Estado moderno por fases (§6.1): checkout enterprise (v4) → updated past_due (v5, PRESERVA plan)
    receive(c, "evt_s11_checkout", "checkout.session.completed", "t-11", "h11a",
            normalized_inputs("checkout.session.completed", plan="enterprise", version=4, tenant_hint="t-11"))
    process_one(conn(), "w0")
    receive(c, "evt_s11_new", "customer.subscription.updated", "t-11", "h11b",
            normalized_inputs("customer.subscription.updated", subscription_status="past_due", version=5, tenant_hint="t-11"))
    process_one(conn(), "w1")
    # Evento ANTIGUO reordenado después: invoice.paid (v3) → guard de frescura
    receive(c, "evt_s11_old", "invoice.paid", "t-11", "h11c",
            normalized_inputs("invoice.paid", version=3, tenant_hint="t-11"))
    out = process_one(conn(), "w2")
    row = conn().execute("SELECT plan, plan_version, subscription_status FROM tenant_state WHERE tenant_id='t-11'").fetchone()
    row = dict(zip(("plan", "plan_version", "subscription_status"), tuple(row))) if row else None
    snap = snapshot(conn())
    stale_row = [e for e in snap["events"] if e["event_id"] == "evt_s11_old"][0]
    record("S11 evento antiguo tras uno nuevo (anti-regresión + plan preservado)",
           "el viejo NO regresa el estado (PROCESSED+SKIPPED_STALE, versión sigue 5); updated PRESERVÓ el plan enterprise; factura antigua no resucita 'active' (F8)",
           {"outcome_viejo": out, "estado": row, "evento_viejo": stale_row, "snapshot": snap},
           out["outcome"] == "SKIPPED_STALE" and stale_row["status"] == "PROCESSED" and stale_row["outcome"] == "SKIPPED_STALE"
           and row["plan"] == "enterprise" and row["plan_version"] == 5 and row["subscription_status"] == "past_due"
           and len(snap["effects"]) == 2)
    c.close()

# ── S16: intentar procesar un evento ya PROCESSED ──
def s16():
    reset_db(); c = conn()
    receive(c, "evt_s16", "checkout.session.completed", "t-16", "h16",
            normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-16"))
    process_one(c, "w0")
    ev = claim_sqlite(conn(), "w1")   # un PROCESSING no vencido NO es reclamable
    snap = snapshot(c)
    record("S16 re-procesamiento de un evento PROCESSED",
           "claim → None (estado terminal); sin efectos adicionales",
           {"claim": ev, "snapshot": snap},
           ev is None and len(snap["effects"]) == 1 and snap["biz_audit_rows"] == 1)
    c.close()

# ── S18: worker caído con lease vencido → recuperación ──
def s18():
    reset_db(); c = conn()
    receive(c, "evt_s18", "checkout.session.completed", "t-18", "h18",
            normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-18"))
    ev = claim_sqlite(c, "w-dead")
    time.sleep(LEASE_SECONDS + 0.3)               # el worker muere; lease expira
    ev2 = claim_sqlite(conn(), "recovery")
    out = apply_from_event(conn(), ev2)
    snap = snapshot(c)
    record("S18 lease vencido de un proceso interrumpido",
           "reclamado por recovery tras expirar lease; 1 efecto; attempts=2",
           {"claim2": ev2 is not None, "outcome": out, "snapshot": snap},
           ev2 is not None and snap["events"][0]["attempts"] == 2 and len(snap["effects"]) == 1)
    c.close()

# ── S19 (P2-A ronda 6: «Preserve the event-specific plan during recovery») ──
# Matriz evento → inputs → efectos → resultado (§6.1), con caída y recuperación
# para cada tipo, y fixtures diferenciados enterprise / pro / free. La
# recuperación procede SIEMPRE de los datos persistidos (inputs + estado local
# DENTRO de la transacción), jamás de constantes del simulador: NO existe un
# fallback 'pro' en el código (receive lo exige explícito; apply_from_event
# solo acepta plan o PRESERVE_CURRENT).

def _setup_tenant(tenant, plan, version):
    """Materializa un tenant con un plan dado mediante un evento checkout previo."""
    receive(conn(), f"evt_setup_{tenant}", "checkout.session.completed", tenant, f"h-{tenant}",
            normalized_inputs("checkout.session.completed", plan=plan, version=version, tenant_hint=tenant))
    process_one(conn(), "setup")


def s19a():
    """S19a — renovación (invoice.paid) de un tenant ENTERPRISE con caída tras
    persistir el inbox: la recuperación NO lo degrada (P2-A exacto: el fallback
    'pro' del código anterior degradaba enterprise aquí)."""
    reset_db(); _setup_tenant("t-19a", "enterprise", version=4)
    receive(conn(), "evt_s19a_renewal", "invoice.paid", "t-19a", "h19a",
            normalized_inputs("invoice.paid", version=5, tenant_hint="t-19a"))   # SIN plan (renovación)
    spawn_workers(1, Barrier(1), Queue(), crash_after="persist")                  # caída tras la recepción
    snap1 = snapshot(conn())
    res = process_one(conn(), "recovery")
    snap2 = snapshot(conn())
    t = snap2["tenant_state"][0]
    renewal = [e for e in snap2["events"] if e["event_id"] == "evt_s19a_renewal"][0]
    record("S19a renovación ENTERPRISE no se degrada (P2-A)",
           "invoice.paid sin plan → PRESERVA enterprise (jamás 'pro'); estado active; versión 5; 2 efectos (checkout+renovación)",
           {"antes": snap1["tenant_state"], "después": t, "outcome": res["outcome"]},
           t["plan"] == "enterprise" and t["subscription_status"] == "active" and t["plan_version"] == 5
           and renewal["status"] == "PROCESSED" and renewal["outcome"] == "APPLIED"
           and len(snap2["effects"]) == 2)


def s19b():
    """S19b — renovación de un tenant PRO (fixture diferenciado): idéntico
    mecanismo, plan preservado pro (control que el PRESERVA no es un hardcode
    de enterprise: preserva lo que esté VIGENTE en el estado local)."""
    reset_db(); _setup_tenant("t-19b", "pro", version=4)
    receive(conn(), "evt_s19b_renewal", "invoice.paid", "t-19b", "h19b",
            normalized_inputs("invoice.paid", version=5, tenant_hint="t-19b"))
    spawn_workers(1, Barrier(1), Queue(), crash_after="mid_effect")               # caída DURANTE efectos → rollback
    time.sleep(LEASE_SECONDS + 0.3)
    res = process_one(conn(), "recovery")
    snap = snapshot(conn())
    t = snap["tenant_state"][0]
    record("S19b renovación PRO preserva pro (fixture diferenciado)",
           "crash durante efectos → ROLLBACK; recovery aplica active/pro 1 vez; sin efectos duplicados",
           {"después": t, "outcome": res["outcome"]},
           t["plan"] == "pro" and t["subscription_status"] == "active" and t["plan_version"] == 5
           and len(snap["effects"]) == 2 and snap["biz_audit_rows"] == 2)


def s19c():
    """S19c — ACTUALIZACIÓN de suscripción de un tenant ENTERPRISE (cambio de
    estado, no de plan) con caída y recuperación: el plan vigente se conserva."""
    reset_db(); _setup_tenant("t-19c", "enterprise", version=4)
    receive(conn(), "evt_s19c_update", "customer.subscription.updated", "t-19c", "h19c",
            normalized_inputs("customer.subscription.updated", subscription_status="past_due", version=5, tenant_hint="t-19c"))
    spawn_workers(1, Barrier(1), Queue(), crash_after="persist")
    res = process_one(conn(), "recovery")
    snap = snapshot(conn())
    t = snap["tenant_state"][0]
    record("S19c actualización de suscripción ENTERPRISE conserva el plan",
           "customer.subscription.updated sin plan → PRESERVA enterprise; estado → past_due; versión 5",
           {"después": t, "outcome": res["outcome"]},
           t["plan"] == "enterprise" and t["subscription_status"] == "past_due" and t["plan_version"] == 5
           and res["outcome"] == "APPLIED")


def s19d():
    """S19d — ELIMINACIÓN de suscripción de un tenant ENTERPRISE con caída:
    la recuperación establece free/cancelled (§6.1: deleted → plan free)."""
    reset_db(); _setup_tenant("t-19d", "enterprise", version=4)
    receive(conn(), "evt_s19d_delete", "customer.subscription.deleted", "t-19d", "h19d",
            normalized_inputs("customer.subscription.deleted", version=5, tenant_hint="t-19d"))
    spawn_workers(1, Barrier(1), Queue(), crash_after="persist")
    res = process_one(conn(), "recovery")
    snap = snapshot(conn())
    t = snap["tenant_state"][0]
    record("S19d eliminación de suscripción → free/cancelled",
           "customer.subscription.deleted → plan free, estado cancelled (§6.1); el plan anterior NO se preserva",
           {"después": t, "outcome": res["outcome"]},
           t["plan"] == "free" and t["subscription_status"] == "cancelled" and t["plan_version"] == 5
           and res["outcome"] == "APPLIED")


def s19e():
    """S19e — invoice.paid para un tenant SIN estado local: SKIPPED_NO_TENANT
    (fail-closed — NO se inventa un plan para un tenant desconocido)."""
    reset_db(); c = conn()
    receive(c, "evt_s19e_renewal", "invoice.paid", "t-19e", "h19e",
            normalized_inputs("invoice.paid", version=2, tenant_hint="t-19e"))
    res = process_one(c, "w0")
    snap = snapshot(c)
    ev = snap["events"][0]
    record("S19e renovación sin estado local → SKIPPED_NO_TENANT (sin plan inventado)",
           "evento PROCESSED con outcome SKIPPED_NO_TENANT; cero efectos; cero filas en tenant_state",
           {"después": snap, "outcome": res["outcome"]},
           ev["status"] == "PROCESSED" and ev["outcome"] == "SKIPPED_NO_TENANT"
           and len(snap["effects"]) == 0 and len(snap["tenant_state"]) == 0)
    c.close()

if __name__ == "__main__":
    for fn in (s1, s2, s3, s4, s5, s6, s7, s8, s11, s16, s18, s19a, s19b, s19c, s19d, s19e):
        try:
            fn()
        except Exception as e:
            RESULTS[fn.__name__] = {"ERROR": str(e)[:200], "OK": False}
    ok_all = all(v.get("OK") for v in RESULTS.values())
    print(json.dumps({"todos_OK": ok_all, "escenarios": RESULTS}, indent=1, ensure_ascii=False, default=str))
    # Evidencia REPRODUCIBLE (P2-C): junto al script, repo-relativa (o SIM_INBOX_EVIDENCE).
    with open(EVIDENCE_PATH, "w") as f:
        json.dump({"todos_OK": ok_all, "escenarios": RESULTS}, f, indent=1, ensure_ascii=False, default=str)
    sys.exit(0 if ok_all else 1)
