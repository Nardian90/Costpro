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
· CONFIGURACIÓN EXPLÍCITA A LOS WORKERS (P2-1 Codex ronda 10, «Pass the retry
  override to forkserver workers»): en Python 3.14 POSIX el start method por
  defecto es forkserver — el servidor arranca con el contexto ORIGINAL y los
  hijos NO ven los cambios de entorno del padre posteriores a su arranque.
  La configuración de reintento (retry_seconds) y la fuente canónica
  (canonical_spec) se pasan COMO ARGUMENTOS explícitos de worker/Process; las
  variables de entorno (SIM_INBOX_PENDING_RETRY / SIM_INBOX_CANONICAL) son
  SOLO defaults de línea de comandos, jamás el único canal (S20g/S20l).
· LÍMITES declarados: SQLite serializa escritores a nivel de base completa
  (PostgreSQL usa MVCC + bloqueos de fila; bajo READ COMMITTED el UPDATE
  re-evalúa el predicado sobre la versión más reciente de la fila — mismo
  resultado semántico). La simulación demuestra la LÓGICA del mecanismo;
  NO certifica por sí misma el comportamiento transaccional de PostgreSQL
  (validación PostgreSQL real PENDIENTE de implementación autorizada en
  CostproE2E con transacciones reversibles).

Escenarios: S1..S8, S11, S16, S18, S19a-e, S20a-l, S21, S22 (mapa en la
matriz §10 del informe). P2 ronda 10 (#1908): P2-1 config explícita a
forkserver (S20g/S20l); P2-2 procedencia canónica verificable (handoff
versionado); P2-3 MAX_ATTEMPTS → DEAD_LETTER (S21); P2-4 conflicto de
snapshots canónicos de igual versión tras actualización concurrente (S20k);
P2-6 fencing del claim durante la consulta externa (S22); P2-7 PENDING en el
contrato de recuperación con deadline explícito next_attempt_at (claim);
P2-8 last_error/error_class/next_attempt_at en el snapshot de evidencia.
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
    CHECK (status IN ('RECEIVED','PROCESSING','PROCESSED','RETRYABLE_FAILED','DEAD_LETTER','PENDING_RECONCILIATION')),
  outcome TEXT CHECK (outcome IN ('APPLIED','APPLIED_CANONICAL','SKIPPED_DUPLICATE','SKIPPED_STALE','SKIPPED_NO_TENANT','SKIPPED_CANONICAL_NOOP') OR outcome IS NULL),
  received_at REAL NOT NULL,
  processing_started_at REAL,
  processed_at REAL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  error_class TEXT,
  claimed_by TEXT,
  claim_token TEXT,                                -- P2-6: token de fencing del claim (worker+attempt+uuid)
  lease_expires_at REAL,                           -- lease del estado PROCESSING (claim)
  next_attempt_at REAL,                            -- P2-7: deadline EXPLÍCITO de reintento (PENDING_RECONCILIATION / RETRYABLE_FAILED); NULL = NO reclamable
  tenant_ref TEXT NOT NULL DEFAULT '__UNKNOWN__',  -- P2-5: identificador histórico del tenant (auditoría sin FK bloqueante)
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


# P2 Codex ronda 7 (ADNEGOCIO-3BR-001, 2026-12-25) «Handle equal-second
# events as ambiguous»: `event.created` de Stripe tiene precisión de SEGUNDOS
# (docs.stripe.com/api/events/object) — DOS eventos válidos del mismo tenant
# pueden EMPATAR la señal de frescura. Un empate NO prueba que el evento
# entrante sea más viejo: tratarlo como stale descarta un cambio legítimo.
# El empate es AMBIGUO y exige reconciliación con el estado CANÓNICO del
# proveedor (§6.4 del diseño). La fuente canónica se inyecta por VARIABLE DE
# ENTORNO (spawn-safe, igual que SIM_INBOX_DB):
#   SIM_INBOX_CANONICAL = JSON {"mode": "ok"|"fail"|"timeout"|"contradictory"|"unresolvable",
#                               "state": {"<tenant_id>": {"plan":…, "subscription_status":…, "version":…}}}
#   · ok: devuelve el estado canónico del tenant (o None si el tenant no existe
#     en el proveedor — unresolvable).
#   · fail: simula fallo de la consulta al proveedor (excepción).
#   · timeout: simula timeout de la consulta (excepción).
#   · contradictory: devuelve un estado con versión INFERIOR a la local — la
#     respuesta canónica contradice el estado local; no se resuelve.
# Ante ambigüedad SIN resolución (cualquiera de los anteriores): el evento se
# marca PENDING_RECONCILIATION (NO PROCESSED, NO descartado, SIN sobrescribir
# el estado del tenant) y vuelve a ser reclamable — jamás SKIPPED_STALE.
CANONICAL_ENV = os.environ.get("SIM_INBOX_CANONICAL")


def pending_retry_seconds():
    """Plazo de reintento de reconciliación (backoff, ronda 9 «Gate
    pending-reconciliation claims on a retry deadline»): un evento en
    PENDING_RECONCILIATION NO es reclamable hasta que venza — sin esto, una
    caída del proveedor genera un bucle de reintentos inmediatos. La columna
    next_attempt_at persiste el deadline (P2-7); este valor es SOLO el DEFAULT
    (línea de comandos): los workers reciben el plazo COMO ARGUMENTO explícito
    (retry_seconds) porque bajo forkserver (default de Python 3.14 POSIX) los
    cambios de entorno del padre POSTERIORES al arranque del servidor NO
    llegan a los hijos (P2-1 ronda 10, S20g/S20l)."""
    return float(os.environ.get("SIM_INBOX_PENDING_RETRY", "5"))


def canonical_lookup(tenant_id, current_version=None, spec=None, event_id=None, observed_local=None):
    """Consulta el estado canónico del proveedor (fuente de reconciliación
    §6.4). Lanza en modo fail/timeout; devuelve None si no hay fuente
    configurada, si el tenant es desconocido o si la respuesta contradice el
    estado local (no resuelve la ambigüedad).

    P2-2 (ronda 10, «Add canonical reconciliation inputs to the RPC
    contract»): el resultado es un HANDOFF VERSIONADO CON PROCEDENCIA
    VERIFICABLE — sin tenant/instante de observación/evento motivador/
    revisión local previa, la transacción de efectos LO RECHAZA (no existe
    resultado canónico sin procedencia). La fuente llega COMO ARGUMENTO
    (spec) o por entorno (SIM_INBOX_CANONICAL — default de CLI, no canal
    exclusivo: P2-1). El struct devuelto es el contrato del handoff:
      · tenant — identificador de tenant (debe coincidir con el del evento)
      · plan / subscription_status — estado canónico
      · version — token de revisión canónico
      · fetched_at — instante de observación de la consulta
      · event_id — evento que MOTIVÓ la consulta (vinculación inequívoca)
      · observed_local — revisión local previa {plan, subscription_status,
        version} leída SIN lock antes de consultar (premisa del resultado)"""
    src = spec if spec is not None else (json.loads(CANONICAL_ENV) if CANONICAL_ENV else None)
    if src is None:
        return None
    mode = src.get("mode", "ok")
    if mode == "fail":
        raise RuntimeError("simulación: la consulta canónica al proveedor FALLÓ (5xx)")
    if mode == "timeout":
        raise TimeoutError("simulación: la consulta canónica al proveedor EXPIRÓ")
    state = (src.get("state") or {}).get(tenant_id)
    if state is None:
        return None  # tenant sin estado canónico consultable — ambigüedad sin resolver
    if mode == "contradictory":
        # el proveedor responde con una versión ANTERIOR a la local: señal
        # contradictoria — NO se resuelve la ambigüedad con esta respuesta
        if current_version is not None and int(state.get("version", 0)) <= current_version:
            return None
    return {
        "tenant": tenant_id,
        "plan": state["plan"],
        "subscription_status": state["subscription_status"],
        "version": int(state["version"]),
        "fetched_at": now(),
        "event_id": event_id,
        "observed_local": dict(observed_local) if observed_local else None,
    }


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
        "INSERT OR IGNORE INTO billing_webhook_events (event_id,event_type,tenant_id,tenant_ref,received_at,payload_hash,normalized_effects)"
        " VALUES (?,?,?,?,?,?,?)",
        (event_id, event_type, tenant_id, tenant_id or "__UNKNOWN__", now(), payload_hash, json.dumps(normalized_effects)))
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

def claim_sqlite(c, worker_id, max_attempts=None):
    """Reclamación atómica: gana exactamente un worker.

    P2-7 (ronda 10, «Include reconciliation-pending rows in recovery claims»):
    PENDING_RECONCILIATION ES reclamable por recovery, PERO solo cuando su
    deadline explícito next_attempt_at VENCIÓ — un lease/next_attempt_at NULL
    NO es permiso para reintentar inmediatamente (sin deadline, no hay
    reintento: evita bucles ante caída del proveedor). El deadline vive en la
    COLUMNA (persistido), no en memoria del worker.

    P2-3 (ronda 10, «Enforce the advertised retry cap»): un candidato cuyo
    número de intentos AGOTÓ el máximo (attempts >= MAX_ATTEMPTS) NO se
    reclama: transición a DEAD_LETTER con error y motivo PERSISTIDOS
    (error_class='PERMANENT'), lease/next_attempt limpiados y el evento fuera
    del conjunto reclamable — sin reintentos infinitos. El recovery continúa
    con el siguiente candidato del lote."""
    max_att = MAX_ATTEMPTS if max_attempts is None else max_attempts
    t = now()
    with _tx(c):
        while True:
            row = c.execute(
                "SELECT event_id, event_type, tenant_id, attempts, normalized_effects FROM billing_webhook_events"
                " WHERE status='RECEIVED'"
                "    OR (status='PROCESSING' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?)"
                "    OR (status IN ('RETRYABLE_FAILED','PENDING_RECONCILIATION') AND next_attempt_at IS NOT NULL AND next_attempt_at <= ?)"
                " ORDER BY received_at LIMIT 1", (t, t)).fetchone()
            if row is None:
                return None
            event_id = row[0]
            # ── P2-3: tope de intentos → DEAD_LETTER (estado terminal visible) ──
            if row[3] >= max_att:
                c.execute(
                    "UPDATE billing_webhook_events SET status='DEAD_LETTER',"
                    " last_error=?, error_class='PERMANENT', lease_expires_at=NULL,"
                    " next_attempt_at=NULL, claimed_by=NULL, claim_token=NULL"
                    " WHERE event_id=? AND status != 'PROCESSED'",
                    (f"límite de reintentos alcanzado (MAX_ATTEMPTS={max_att}, attempts={row[3]}):"
                     " fallo transitorio persistente — revisión/redrive manual autorizado (§9.6)", event_id))
                continue  # el lote de recovery sigue con el siguiente candidato
            token = f"{worker_id}:{row[3] + 1}:{uuid.uuid4().hex[:8]}"
            cur = c.execute(
                "UPDATE billing_webhook_events SET status='PROCESSING', claimed_by=?, claim_token=?,"
                " processing_started_at=?, attempts=attempts+1, lease_expires_at=?"
                " WHERE event_id=? AND ("
                "     status='RECEIVED'"
                "  OR (status='PROCESSING' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?)"
                "  OR (status='RETRYABLE_FAILED' AND next_attempt_at IS NOT NULL AND next_attempt_at <= ?)"
                "  OR (status='PENDING_RECONCILIATION' AND next_attempt_at IS NOT NULL AND next_attempt_at <= ?))",
                (worker_id, token, t, t + LEASE_SECONDS, event_id, t, t, t))
            if cur.rowcount != 1:  # otro proceso lo reclamó en la misma ventana
                continue
            try:
                normalized = json.loads(row[4]) if row[4] else {}
            except (ValueError, TypeError):
                normalized = {}
            return {"event_id": row[0], "event_type": row[1], "tenant_id": row[2],
                    "attempts": row[3] + 1, "normalized_effects": normalized,
                    "claim": {"worker": worker_id, "token": token}}

def version_guard(c, tenant_id, incoming_version):
    """Guard de frescura de TRES vías (P2 Codex ronda 7 «equal-second events
    are ambiguous»): 'incoming > current' no es suficiente — `event.created`
    tiene precisión de SEGUNDOS y dos eventos válidos del mismo tenant pueden
    EMPATAR. Un empate NO prueba que el entrante sea viejo.
      · APPLY:     incoming > current (orden demostrable).
      · STALE:    incoming < current (regresión demostrable → SKIPPED_STALE).
      · AMBIGUOUS: incoming == current (orden INDETERMINABLE → reconciliación
                   canónica §6.4; jamás descartar el evento)."""
    row = c.execute("SELECT plan_version FROM tenant_state WHERE tenant_id=?", (tenant_id,)).fetchone()
    current = row[0] if row else -1
    if incoming_version > current:
        return "APPLY"
    if incoming_version < current:
        return "STALE"
    return "AMBIGUOUS"

def _pending_transition(c, event_id, reason, retry_seconds):
    """Escribe PENDING_RECONCILIATION con deadline EXPLÍCITO persistido
    (P2-7): lease liberado (NULL) + next_attempt_at = now + backoff. El
    deadline vive en la fila — el recovery NO reclama hasta que venza; un
    deadline ausente NO es permiso de reintento inmediato."""
    backoff = pending_retry_seconds() if retry_seconds is None else retry_seconds
    c.execute("UPDATE billing_webhook_events SET status='PENDING_RECONCILIATION',"
              " outcome=NULL, lease_expires_at=NULL, next_attempt_at=?, claimed_by=NULL,"
              " claim_token=NULL, last_error=?, error_class='TRANSIENT' WHERE event_id=?",
              (now() + backoff, reason, event_id))
    return "PENDING_RECONCILIATION"


def apply_effects_and_mark(c, event_id, tenant_id, plan, status, version, mid_crash=False,
                           canonical_result=None, claim=None, retry_seconds=None):
    """Transacción ÚNICA: efectos (tenants+profiles sync simulados) + auditoría de negocio
    + marcaje PROCESSED con outcome. Un fallo aquí ⇒ ROLLBACK total ⇒ el evento
    vuelve a ser reclamable.
    P2-B: SKIPPED_STALE es un OUTCOME (status sigue siendo PROCESSED), como en
    el DDL §12-D y la máquina de estados §4.2.
    P2-A (ronda 6): la resolución del plan ocurre DENTRO de la transacción —
    plan explícito (SET de §6.1) o PRESERVE_CURRENT leyendo el plan VIGENTE
    del estado local. Sin estado local que preservar ⇒ SKIPPED_NO_TENANT
    (fail-closed: NO se inventa 'pro').
    P2-6 (ronda 10, «Fence the claim across the external lookup»): la
    transacción de efectos RE-VALIDA el claim BAJO el lock ANTES de aplicar
    nada — owner (claimed_by), token (claim_token), lease VIGENTE y estado
    esperado 'PROCESSING'. Una respuesta tardía de un worker que PERDIÓ el
    claim NO aplica efectos ni escribe auditoría: FENCING (fail-closed).
    P2-2/P2-4 (ronda 10): el resultado canónico solo se acepta con PROCEDENCIA
    VERIFICABLE y VALIDACIÓN CONJUNTA bajo el lock (ver el bloque AMBIGUOUS)."""
    with _tx(c):
        # ── P2-6: FENCING del claim — primera operación bajo el lock ──
        if claim is None:
            raise ValueError("fencing: apply exige un claim verificado (worker+token) — "
                             "no existen efectos sin claim (fail-closed, §5.4 PASO 2bis)")
        row_ev = c.execute(
            "SELECT status, claimed_by, claim_token, lease_expires_at FROM billing_webhook_events"
            " WHERE event_id=?", (event_id,)).fetchone()
        if (row_ev is None or row_ev[0] != "PROCESSING" or row_ev[1] != claim["worker"]
                or row_ev[2] != claim["token"]
                or row_ev[3] is None or row_ev[3] <= now()):
            # el claim se PERDIÓ (lease vencido y reclamado por recovery, o
            # lease caducado sin reclamar): NO se aplican efectos, NO se
            # escribe auditoría, NO se modifica la fila (el dueño vigente manda)
            return "LOST_CLAIM"
        guard = version_guard(c, tenant_id, version)
        if guard == "STALE":
            c.execute("UPDATE billing_webhook_events SET status='PROCESSED', outcome='SKIPPED_STALE', processed_at=?,"
                      " lease_expires_at=NULL, claimed_by=NULL, claim_token=NULL WHERE event_id=?", (now(), event_id))
            return "SKIPPED_STALE"
        if guard == "AMBIGUOUS":
            # ── §6.4: empate de señal = AMBIGUO — reconciliación CANÓNICA ──
            # Un empate de event.created NO autoriza a descartar el evento:
            # la verdad la marca el estado canónico del proveedor. Sin
            # resolución (fallo/timeout/contradicción/sin fuente): el evento
            # queda PENDING_RECONCILIATION — NO PROCESSED, NO descartado y
            # SIN sobrescribir el estado del tenant — y vuelve a ser
            # reclamable tras el deadline (idempotencia y recuperación intactas).
            row_local = c.execute("SELECT plan, subscription_status, plan_version FROM tenant_state"
                                  " WHERE tenant_id=?", (tenant_id,)).fetchone()
            current_version = row_local[2] if row_local else -1
            canon = canonical_result
            # ── P2-2: PROCEDENCIA VERIFICABLE del handoff canónico ──
            # Sin tenant / instante de observación (fetched_at) / evento
            # motivador (event_id) / revisión local previa (observed_local),
            # el resultado NO es aceptable: no existe resultado canónico sin
            # procedencia verificable.
            if canon is not None and (
                    not isinstance(canon, dict)
                    or canon.get("tenant") != tenant_id
                    or canon.get("event_id") != event_id
                    or not canon.get("fetched_at")
                    or not isinstance(canon.get("observed_local"), dict)):
                return _pending_transition(
                    c, event_id, "resultado canónico SIN procedencia verificable "
                    "(tenant/evento motivador/instante de observación/revisión local previa ausentes)",
                    retry_seconds)
            # ── P2-4: VALIDACIÓN CONJUNTA bajo el lock ──
            # (1) revisión local previa (pre-lectura sin lock) vs (3) estado
            # actual bajo el lock: si el estado local CAMBIÓ desde la
            # pre-lectura (concurrencia — otro worker commiteó), el snapshot
            # canónico fue consultado contra una premisa OBSOLETA y NO puede
            # sobrescribir el estado recién confirmado: CONFLICTO → nueva
            # reconciliación (deadline propio). No se acepta el resultado antiguo.
            if canon is not None:
                obs = canon["observed_local"]
                if (obs.get("plan"), obs.get("subscription_status"), obs.get("version")) \
                        != (row_local[0], row_local[1], current_version):
                    return _pending_transition(
                        c, event_id,
                        "conflicto de concurrencia: el estado local cambió desde la pre-lectura "
                        f"(pre-lectura {obs.get('plan')}/{obs.get('subscription_status')}/v{obs.get('version')} → "
                        f"bajo lock {row_local[0]}/{row_local[1]}/v{current_version}) — el snapshot canónico "
                        "de igual versión no puede sobrescribir el estado ya actualizado; se solicita NUEVA reconciliación",
                        retry_seconds)
            # (2) revisión canónica vs (3) versión actual: una respuesta
            # obsoleta (versión inferior a la local) no resuelve la ambigüedad
            if canon is not None and int(canon.get("version", 0)) < current_version:
                canon = None  # respuesta canónica obsoleta para el estado actual
            if canon is None:
                # sin resultado pre-cargado válido: la consulta canónica YA
                # ocurrió fuera (o falló) — no se sostiene el lock esperando
                # red: PENDING con deadline de reintento (backoff).
                return _pending_transition(
                    c, event_id, "reconciliación canónica sin resolución vigente (fallo/timeout/obsoleta/contradictoria)",
                    retry_seconds)
            canon_plan = canon["plan"]
            canon_status = canon["subscription_status"]
            canon_version = int(canon["version"])
            if (row_local and row_local[0] == canon_plan and row_local[1] == canon_status
                    and current_version >= canon_version):
                # el estado local YA coincide con el canónico: el evento no
                # aporta cambio — PROCESSED con outcome auditable
                c.execute("UPDATE billing_webhook_events SET status='PROCESSED', outcome='SKIPPED_CANONICAL_NOOP',"
                          " processed_at=?, lease_expires_at=NULL, claimed_by=NULL, claim_token=NULL WHERE event_id=?",
                          (now(), event_id))
                return "SKIPPED_CANONICAL_NOOP"
            # el canónico es la autoridad: se aplica el ESTADO CANÓNICO (no el
            # payload del evento ambiguo) y se registra la versión canónica.
            # Con premisa vigente (P2-4: la revisión local previa NO cambió),
            # un canónico de igual versión con contenido distinto es corrección
            # de divergencia local→proveedor (S20c convergencia BA); con
            # premisa obsoleta YA fue rechazado arriba (conflicto).
            c.execute("INSERT INTO tenant_state (tenant_id, plan, subscription_status, plan_version, updated_at)"
                      " VALUES (?,?,?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET plan=excluded.plan,"
                      " subscription_status=excluded.subscription_status, plan_version=excluded.plan_version,"
                      " updated_at=excluded.updated_at",
                      (tenant_id, canon_plan, canon_status, canon_version, now()))
            c.execute("INSERT OR IGNORE INTO effects_log (event_id, kind) VALUES (?, 'CANONICAL_SYNC')", (event_id,))
            c.execute("INSERT OR IGNORE INTO biz_audit (event_id) VALUES (?)", (event_id,))
            cur = c.execute("UPDATE billing_webhook_events SET status='PROCESSED', outcome='APPLIED_CANONICAL',"
                            " processed_at=?, lease_expires_at=NULL, claimed_by=NULL, claim_token=NULL WHERE event_id=?",
                            (now(), event_id))
            assert cur.rowcount == 1
            return "APPLIED_CANONICAL"
        if plan == PRESERVE_CURRENT:
            row = c.execute("SELECT plan FROM tenant_state WHERE tenant_id=?", (tenant_id,)).fetchone()
            if row is None:
                # No hay plan vigente que preservar: el evento NO lleva plan y
                # el tenant no existe — se marca PROCESSED sin efecto (no se
                # fabrica un plan; ver §6.1: invoice.paid/updated sin tenant).
                c.execute("UPDATE billing_webhook_events SET status='PROCESSED', outcome='SKIPPED_NO_TENANT', processed_at=?,"
                          " lease_expires_at=NULL, claimed_by=NULL, claim_token=NULL WHERE event_id=?", (now(), event_id))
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
                        " lease_expires_at=NULL, claimed_by=NULL, claim_token=NULL WHERE event_id=?", (now(), event_id))
        assert cur.rowcount == 1
        return "APPLIED"


def apply_from_event(c, ev, mid_crash=False, retry_seconds=None, canonical_spec=None,
                    canonical_result=None, pre_read=None):
    """Aplica los efectos CONDUCIDOS POR LOS INPUTS PERSISTIDOS en la fila del
    inbox (P2-A ronda 4+6): plan explícito (SET) o PRESERVE_CURRENT — sin
    constantes del worker y sin fallback 'pro'. Llamado tanto por el worker
    original como por el recovery: mismo efecto, misma fuente de verdad.

    Ronda 9 (P2 Codex «Move canonical reconciliation out of the locked
    transaction»): la CONSULTA canónica ocurre FUERA de la transacción de
    efectos — el worker lee el estado local (sin lock), detecta el posible
    EMPATE de señal de frescura, consulta al proveedor con su propia latencia
    SIN sostener el lock del tenant, y pasa el resultado VERSIONADO a la
    transacción, que lo VALIDA bajo el lock.

    P2-2/P2-4 (ronda 10): la pre-lectura captura la REVISIÓN LOCAL PREVIA
    completa {plan, subscription_status, version} (premisa de la consulta) y
    el resultado canónico viaja CON PROCEDENCIA (tenant, fetched_at, event_id,
    observed_local). La validación conjunta bajo el lock rechaza snapshots
    premisados en un estado local que ya cambió (concurrencia).

    P2-6: el claim del worker (worker+token) se pasa a la transacción de
    efectos para el FENCING bajo el lock.

    P2-1 (ronda 10): retry_seconds/canonical_spec llegan COMO ARGUMENTOS
    (forkserver-safe); el entorno es solo default de CLI. canonical_result +
    pre_read permiten inyectar un handoff PRE-CARGADO (carrera reproducida en
    S20k: la consulta ocurrió contra una premisa que quedó obsoleta)."""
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
    if canonical_result is not None:
        # handoff PRE-CARGADO (carrera reproducida): usar la premisa dada
        canon = canonical_result
    else:
        # ── pre-lectura SIN lock: ¿posible empate? → consulta canónica FUERA de la tx ──
        row = c.execute("SELECT plan, subscription_status, plan_version FROM tenant_state"
                        " WHERE tenant_id=?", (ev["tenant_id"],)).fetchone()
        pre_read = {"plan": row[0], "subscription_status": row[1], "version": row[2]} if row \
            else {"plan": None, "subscription_status": None, "version": -1}
        canon = None
        if version == pre_read["version"]:  # empate detectable ya en la pre-lectura
            try:
                canon = canonical_lookup(ev["tenant_id"], current_version=pre_read["version"],
                                        spec=canonical_spec, event_id=ev["event_id"],
                                        observed_local=pre_read)
            except (RuntimeError, TimeoutError):
                canon = None  # la tx lo marcará PENDING con deadline
    return apply_effects_and_mark(c, ev["event_id"], ev["tenant_id"], plan, status,
                                  version=version, mid_crash=mid_crash,
                                  canonical_result=canon, claim=ev.get("claim"),
                                  retry_seconds=retry_seconds)

def process_one(c, worker_id, crash_after=None, retry_seconds=None, canonical_spec=None):
    """Ciclo completo de un worker: claim → (opcional crash) → efectos+marcaje.
    P2 Codex ronda 4 («drive recovery from persisted normalized effects»)+
    ronda 6 («preserve the event-specific plan»): los efectos se conducen
    EXCLUSIVAMENTE por los INPUTS PERSISTIDOS en la fila — plan explícito o
    PRESERVE_CURRENT resuelto con el estado local DENTRO de la transacción —
    sin constantes del worker y SIN FALLBACK 'pro': una renovación de un
    tenant enterprise jamás se degrada, y una eliminación establece free.
    P2-1 (ronda 10): la configuración de reintento y la fuente canónica se
    reciben COMO ARGUMENTOS — bajo forkserver (default de Python 3.14 POSIX)
    los cambios de entorno del padre POSTERIORES al arranque del servidor NO
    llegan a los hijos: el entorno NO es canal fiable de configuración."""
    ev = claim_sqlite(c, worker_id)
    if ev is None:
        return {"worker": worker_id, "outcome": "NO_EVENT"}
    if crash_after == "claim":   # caída tras reclamar, antes de efectos
        os._exit(1)
    outcome = apply_from_event(c, ev, mid_crash=(crash_after == "mid_effect"),
                               retry_seconds=retry_seconds, canonical_spec=canonical_spec)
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
    # P2-8 (ronda 10, «Include reconciliation errors in the simulator
    # snapshot»): last_error/error_class/next_attempt_at forman parte del
    # snapshot — la evidencia S20e/S20f verifica el valor PERSISTIDO (no uno
    # fabricado) y una columna eliminada rompe la prueba (KeyError → FAIL).
    return {
        "events": [dict(r) for r in c.execute(
            "SELECT event_id,status,outcome,attempts,claimed_by,claim_token,"
            "lease_expires_at,next_attempt_at,last_error,error_class,received_at"
            " FROM billing_webhook_events").fetchall()],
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
    with _tx(c):  # fallo temporal clasificado: RETRYABLE_FAILED con deadline de reintento PERSISTIDO
        c.execute("UPDATE billing_webhook_events SET status='RETRYABLE_FAILED', last_error='pg unavailable',"
                  " error_class='TRANSIENT', lease_expires_at=NULL, next_attempt_at=?,"
                  " claimed_by=NULL, claim_token=NULL WHERE event_id=?",
                  (now(), ev["event_id"]))
    ev2 = claim_sqlite(c, "w1")   # recovery reclama RETRYABLE_FAILED con next_attempt_at VENCIDO (NULL no es permiso inmediato)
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


# ── S20a–S20i (ADNEGOCIO-3BR-001, P2 Codex ronda 7 «Handle equal-second
# events as ambiguous»): event.created tiene precisión de SEGUNDOS — dos
# eventos válidos del mismo tenant pueden EMPATAR la señal. Un empate es
# AMBIGUO: jamás SKIPPED_STALE sin reconciliación canónica (§6.4). ──

def set_canonical(mode, state=None):
    """Configura la fuente canónica (spawn-safe: variable de entorno)."""
    global CANONICAL_ENV
    os.environ["SIM_INBOX_CANONICAL"] = json.dumps({"mode": mode, "state": state or {}})
    CANONICAL_ENV = os.environ["SIM_INBOX_CANONICAL"]

def clear_canonical():
    global CANONICAL_ENV
    os.environ.pop("SIM_INBOX_CANONICAL", None)
    CANONICAL_ENV = None

def _s20_worker(barrier, q, retry_seconds=None, canonical_spec=None):
    """Hijo REAL (spawn/forkserver-safe, P2-1 ronda 10): la configuración de
    reintento y la fuente canónica llegan COMO ARGUMENTOS del Process — bajo
    forkserver (default de Python 3.14 POSIX) los cambios de entorno del
    padre POSTERIORES al arranque del servidor NO son visibles para los
    hijos: confiar solo en variables de entorno haría que S20g falle (el
    hijo conservaría el deadline por defecto de 5 s)."""
    c = conn()
    try:
        barrier.wait(timeout=15)
        q.put(process_one(c, "w-s20", retry_seconds=retry_seconds, canonical_spec=canonical_spec))
    finally:
        c.close()

def s20a():
    """Dos eventos del MISMO tenant con IGUAL event.created (empate de señal):
    el segundo NO se descarta — reconciliación canónica → APPLIED_CANONICAL.
    Jamás SKIPPED_STALE ante un empate (un cambio válido no se pierde)."""
    clear_canonical(); reset_db(); c = conn()
    receive(c, "evt_s20a_1", "checkout.session.completed", "t-20a", "h1",
            normalized_inputs("checkout.session.completed", plan="pro", version=5, tenant_hint="t-20a"))
    process_one(c, "w0")  # v5 > -1 → APPLY (pro)
    receive(c, "evt_s20a_2", "customer.subscription.updated", "t-20a", "h2",
            normalized_inputs("customer.subscription.updated", version=5, tenant_hint="t-20a"))
    set_canonical("ok", {"t-20a": {"plan": "enterprise", "subscription_status": "active", "version": 6}})
    res = process_one(c, "w1")  # empate v5 == v5 → AMBIGUOUS → canónico
    snap = snapshot(c)
    ev2 = [e for e in snap["events"] if e["event_id"] == "evt_s20a_2"][0]
    ts = snap["tenant_state"][0]
    record("S20a empate de event.created → reconciliación canónica (NO descarte)",
           "2º evento: AMBIGUOUS→canónico enterprise v6 (APPLIED_CANONICAL); NUNCA SKIPPED_STALE; cambio preservado",
           {"outcome": res["outcome"], "evento2": ev2, "tenant": ts},
           ev2["outcome"] == "APPLIED_CANONICAL" and ev2["status"] == "PROCESSED"
           and ts["plan"] == "enterprise" and ts["plan_version"] == 6)
    c.close()

def s20b():
    """Renovación y actualización EN EL MISMO SEGUNDO: el plan vigente (enterprise)
    NO se degrada — el canónico manda y preserva el plan real."""
    clear_canonical(); reset_db(); c = conn()
    receive(c, "evt_s20b_1", "checkout.session.completed", "t-20b", "h1",
            normalized_inputs("checkout.session.completed", plan="enterprise", version=9, tenant_hint="t-20b"))
    process_one(c, "w0")  # enterprise v9
    receive(c, "evt_s20b_2", "invoice.paid", "t-20b", "h2",   # renovación mismo segundo
            normalized_inputs("invoice.paid", version=9, tenant_hint="t-20b"))
    set_canonical("ok", {"t-20b": {"plan": "enterprise", "subscription_status": "active", "version": 10}})
    res = process_one(c, "w1")
    snap = snapshot(c)
    ts = snap["tenant_state"][0]
    record("S20b renovación+actualización en el mismo segundo",
           "renovación ambigua → canónico enterprise v10; plan enterprise PRESERVADO (sin degradar)",
           {"outcome": res["outcome"], "tenant": ts},
           ts["plan"] == "enterprise" and ts["plan_version"] == 10
           and res["outcome"] == "APPLIED_CANONICAL")
    c.close()

def s20c():
    """Dos eventos con RESULTADOS DIFERENTES y orden de entrega INDETERMINADO:
    ambos órdenes de entrega convergen al ESTADO CANÓNICO — ningún cambio
    válido se pierde cualquiera sea el orden."""
    clear_canonical(); canonical = {"t-20c": {"plan": "pro", "subscription_status": "active", "version": 7}}
    finales = {}
    for orden, (ev1, ev2) in {
        "AB": (("evt_c1", "checkout.session.completed",
                normalized_inputs("checkout.session.completed", plan="pro", version=7, tenant_hint="t-20c")),
               ("evt_c2", "customer.subscription.deleted",
                normalized_inputs("customer.subscription.deleted", version=7, tenant_hint="t-20c"))),
        "BA": (("evt_c2", "customer.subscription.deleted",
                normalized_inputs("customer.subscription.deleted", version=7, tenant_hint="t-20c")),
               ("evt_c1", "checkout.session.completed",
                normalized_inputs("checkout.session.completed", plan="pro", version=7, tenant_hint="t-20c"))),
    }.items():
        clear_canonical(); reset_db(); c = conn()
        receive(c, ev1[0], ev1[1], "t-20c", "h-" + ev1[0], ev1[2])
        process_one(c, "w0")
        receive(c, ev2[0], ev2[1], "t-20c", "h-" + ev2[0], ev2[2])
        set_canonical("ok", canonical)
        process_one(c, "w1")  # empate → canónico
        ts = snapshot(c)["tenant_state"][0]
        finales[orden] = (ts["plan"], ts["subscription_status"], ts["plan_version"])
        c.close()
    record("S20c orden indeterminado converge al canónico",
           "AB y BA terminan en el MISMO estado canónico (pro/active/7); ningún evento descartado en silencio",
           {"finales": finales},
           finales["AB"] == finales["BA"] == ("pro", "active", 7))

def s20d():
    """Reconciliación canónica EXITOSA: PROCESSED/APPLIED_CANONICAL con efecto
    CANONICAL_SYNC y auditoría de negocio."""
    clear_canonical(); reset_db(); c = conn()
    receive(c, "evt_s20d", "checkout.session.completed", "t-20d", "h1",
            normalized_inputs("checkout.session.completed", plan="pro", version=3, tenant_hint="t-20d"))
    process_one(c, "w0")  # v3
    receive(c, "evt_s20d_b", "customer.subscription.updated", "t-20d", "h2",
            normalized_inputs("customer.subscription.updated", version=3, tenant_hint="t-20d"))
    set_canonical("ok", {"t-20d": {"plan": "enterprise", "subscription_status": "active", "version": 4}})
    res = process_one(c, "w1")
    snap = snapshot(c)
    kinds = [e["kind"] for e in snap["effects"]]
    record("S20d reconciliación canónica exitosa",
           "APPLIED_CANONICAL; efecto CANONICAL_SYNC; auditoría de negocio escrita; PROCESSED",
           {"outcome": res["outcome"], "efectos": kinds, "auditoría": snap["biz_audit_rows"]},
           res["outcome"] == "APPLIED_CANONICAL" and "CANONICAL_SYNC" in kinds and snap["biz_audit_rows"] == 2)
    c.close()

def _s20_pending_case(mode_label, mode, canonical_state):
    clear_canonical(); reset_db(); c = conn()
    receive(c, "evt_p", "checkout.session.completed", "t-p", "h1",
            normalized_inputs("checkout.session.completed", plan="pro", version=4, tenant_hint="t-p"))
    process_one(c, "w0")  # pro v4
    receive(c, "evt_p2", "customer.subscription.updated", "t-p", "h2",
            normalized_inputs("customer.subscription.updated", version=4, tenant_hint="t-p"))
    set_canonical(mode, canonical_state or {})
    res = process_one(c, "w1")  # empate → canónico no resuelve
    snap = snapshot(c)
    ev2 = [e for e in snap["events"] if e["event_id"] == "evt_p2"][0]
    ts = snap["tenant_state"][0]
    # P2-8: la evidencia verifica el valor PERSISTIDO en la fila (columna
    # last_error del snapshot), NO un valor fabricado ni recuperado de otra
    # variable — si el snapshot deja de incluir la columna, KeyError → FAIL
    # (regresión). P2-7: el deadline de reintento queda PERSISTIDO en
    # next_attempt_at con lease liberado (NULL ≠ permiso de reintento).
    ok = (res["outcome"] == "PENDING_RECONCILIATION"
          and ev2["status"] == "PENDING_RECONCILIATION" and ev2["outcome"] is None
          and ev2["attempts"] >= 1
          and isinstance(ev2["last_error"], str) and ev2["last_error"].strip() != ""
          and ev2["error_class"] == "TRANSIENT"
          and ev2["lease_expires_at"] is None
          and ev2["next_attempt_at"] is not None and ev2["next_attempt_at"] > ev2["received_at"]
          and ts["plan"] == "pro" and ts["plan_version"] == 4)  # NO sobrescrito
    record(f"S20 {mode_label}",
           "evento PENDING_RECONCILIATION (NO PROCESSED, NO descartado); estado del tenant SIN sobrescribir; "
           "last_error PERSISTIDO y TRANSIENT; deadline next_attempt_at vigente; reintentable tras el plazo",
           {"outcome": res["outcome"], "evento2": ev2, "tenant": ts, "last_error": ev2["last_error"]},
           ok)
    c.close()
    return ok

def s20e():
    """Reconciliación canónica FALLIDA (error del proveedor): PENDING_RECONCILIATION."""
    _s20_pending_case("e fallo de la consulta canónica", "fail", None)

def s20f():
    """TIMEOUT durante la reconciliación canónica: PENDING_RECONCILIATION."""
    _s20_pending_case("f timeout de la consulta canónica", "timeout", None)

def s20f2():
    """Respuesta canónica CONTRADICTORIA (versión del proveedor < local):
    la señal no resuelve la ambigüedad → PENDING_RECONCILIATION."""
    _s20_pending_case("f2 respuesta canónica contradictoria", "contradictory",
                      {"t-p": {"plan": "free", "subscription_status": "cancelled", "version": 1}})

def s20g():
    """Recuperación DESPUÉS DE UNA CAÍDA real (proceso distinto): el evento quedó
    PENDING_RECONCILIATION por fallo canónico; un proceso NUEVO con canónico OK
    lo reclama y aplica. Idempotencia y recuperación intactas."""
    clear_canonical(); reset_db(); c = conn()
    receive(c, "evt_g", "checkout.session.completed", "t-g", "h1",
            normalized_inputs("checkout.session.completed", plan="pro", version=6, tenant_hint="t-g"))
    process_one(c, "w0")
    receive(c, "evt_g2", "customer.subscription.updated", "t-g", "h2",
            normalized_inputs("customer.subscription.updated", version=6, tenant_hint="t-g"))
    # P2-1 (ronda 10): el plazo de reintento y la fuente canónica se pasan
    # COMO ARGUMENTOS al hijo — bajo forkserver (default de Python 3.14 POSIX)
    # el cambio de entorno del padre NO llega al hijo tras arrancarse el
    # servidor (S20l reproduce el escenario con forkserver explícito).
    spec_fail = {"mode": "fail"}
    # proceso HIJO REAL: procesa (queda PENDING) y MUERE — la caída no pierde el evento
    q = Queue(); barrier = Barrier(1)
    p_ = Process(target=_s20_worker, args=(barrier, q, 0, spec_fail)); p_.start(); p_.join(timeout=20)
    res_hijo = q.get()
    assert res_hijo["outcome"] == "PENDING_RECONCILIATION", res_hijo
    # proceso NUEVO con fuente canónica OK: reclama el PENDING y resuelve
    set_canonical("ok", {"t-g": {"plan": "enterprise", "subscription_status": "active", "version": 7}})
    res2 = process_one(c, "w-recovery")
    snap = snapshot(c)
    ev2 = [e for e in snap["events"] if e["event_id"] == "evt_g2"][0]
    ts = snap["tenant_state"][0]
    record("S20g recuperación tras caída con ambigüedad",
           "hijo muere dejando PENDING_RECONCILIATION; el recovery con canónico OK aplica enterprise v7 (APPLIED_CANONICAL)",
           {"hijo": res_hijo["outcome"], "recovery": res2["outcome"], "evento2": ev2, "tenant": ts},
           ev2["status"] == "PROCESSED" and ev2["outcome"] == "APPLIED_CANONICAL"
           and ts["plan"] == "enterprise" and ts["plan_version"] == 7)
    c.close()

def s20j():
    """Ronda 9 «Gate pending-reconciliation claims on a retry deadline»: un
    evento PENDING con deadline de reintento VIGENTE NO es reclamable (sin
    bucle de reintentos inmediatos ante caída del proveedor); tras el
    vencimiento del plazo, el recovery lo reclama y resuelve."""
    clear_canonical(); reset_db(); c = conn()
    receive(c, "evt_j", "checkout.session.completed", "t-j", "h1",
            normalized_inputs("checkout.session.completed", plan="pro", version=4, tenant_hint="t-j"))
    process_one(c, "w0")  # pro v4
    receive(c, "evt_j2", "customer.subscription.updated", "t-j", "h2",
            normalized_inputs("customer.subscription.updated", version=4, tenant_hint="t-j"))
    # P2-7: deadline EXPLÍCITO persistido en next_attempt_at (30 s: NO
    # reclamable aún). El plazo se pasa COMO ARGUMENTO (P2-1) y vive en la
    # FILA, no en memoria ni en el entorno del worker.
    set_canonical("fail", {})
    res1 = process_one(c, "w1", retry_seconds=30)   # ambiguo + fallo canónico → PENDING con deadline
    assert res1["outcome"] == "PENDING_RECONCILIATION", res1
    row = c.execute("SELECT status, next_attempt_at, lease_expires_at FROM billing_webhook_events WHERE event_id='evt_j2'").fetchone()
    deadline_vigente = row[1] is not None and row[1] > now() and row[2] is None  # lease liberado
    set_canonical("ok", {"t-j": {"plan": "enterprise", "subscription_status": "active", "version": 5}})
    res2 = process_one(c, "w2")                     # ANTES del plazo → NO reclamable
    # vencemos el plazo simulando el paso del tiempo (el recovery real espera)
    c.execute("UPDATE billing_webhook_events SET next_attempt_at=? WHERE event_id='evt_j2'", (now() - 0.001,))
    res3 = process_one(c, "w3")                     # tras el plazo → reclamado y resuelto
    snap = snapshot(c)
    ev2 = [e for e in snap["events"] if e["event_id"] == "evt_j2"][0]
    ts = snap["tenant_state"][0]
    record("S20j deadline de reintento de reconciliación respetado",
           "PENDING con deadline next_attempt_at futuro (NO reclamable antes del plazo; lease NULL); tras vencer: APPLIED_CANONICAL",
           {"primera": res1["outcome"], "antes_del_plazo": res2["outcome"], "tras_plazo": res3["outcome"],
            "deadline_vigente": bool(deadline_vigente), "evento2": ev2, "tenant": ts},
           bool(deadline_vigente) and res2["outcome"] == "NO_EVENT"
           and ev2["status"] == "PROCESSED" and ev2["outcome"] == "APPLIED_CANONICAL"
           and ts["plan"] == "enterprise" and ts["plan_version"] == 5)
    c.close()

def s20h():
    """Entrega DUPLICADA del evento ambiguo: idempotencia de recepción intacta
    (ON CONFLICT DO NOTHING → already_received; una sola fila; un solo efecto)."""
    clear_canonical(); reset_db(); c = conn()
    receive(c, "evt_h", "checkout.session.completed", "t-h", "h1",
            normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-h"))
    process_one(c, "w0")
    r2 = receive(c, "evt_h", "checkout.session.completed", "t-h", "h1",
                 normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-h"))
    snap = snapshot(c)
    record("S20h entrega duplicada del evento (idempotencia)",
           "2ª recepción → already_received; 1 fila; 1 efecto; 1 auditoría",
           {"2ª recepción": r2, "eventos": len(snap["events"])},
           r2 == "already_received" and len(snap["effects"]) == 1 and snap["biz_audit_rows"] == 1)
    c.close()

def s20i():
    """Timestamps CLARAMENTE ORDENADOS: el comportamiento NO cambia — el nuevo
    aplica y el viejo es SKIPPED_STALE (regresión: la ambigüedad no relaja el
    guard anti-regresión)."""
    clear_canonical(); reset_db(); c = conn()
    receive(c, "evt_i_new", "checkout.session.completed", "t-i", "h1",
            normalized_inputs("checkout.session.completed", plan="enterprise", version=8, tenant_hint="t-i"))
    process_one(c, "w0")  # enterprise v8
    receive(c, "evt_i_old", "checkout.session.completed", "t-i", "h2",
            normalized_inputs("checkout.session.completed", plan="pro", version=5, tenant_hint="t-i"))
    res = process_one(c, "w1")  # 5 < 8 → stale (orden demostrable)
    snap = snapshot(c)
    ts = snap["tenant_state"][0]
    record("S20i timestamps claramente ordenados (sin ambigüedad)",
           "viejo (v5<8) → SKIPPED_STALE; nuevo enterprise v8 permanece",
           {"outcome": res["outcome"], "tenant": ts},
           res["outcome"] == "SKIPPED_STALE" and ts["plan"] == "enterprise" and ts["plan_version"] == 8)
    c.close()

# ── S20k (P2-4 ronda 10, «Reject equal-version canonical snapshots after a
# concurrent update»): DOS workers con snapshots canónicos de la MISMA
# versión pero contenido DISTINTO (réplicas/flapping del proveedor). El
# primero commitea; el resultado del segundo fue consultado contra una
# premisa local que YA cambió — NO puede sobrescribir el estado recién
# confirmado: CONFLICTO → PENDING con nueva reconciliación solicitada.
# El código anterior solo rechazaba versiones ESTRICTAMENTE más antiguas y
# aceptaba el snapshot de igual versión, sobrescribiendo lo confirmado. ──
def s20k():
    clear_canonical(); reset_db(); c = conn()
    # local: pro/active/7 (checkout v7)
    receive(c, "evt_k0", "checkout.session.completed", "t-k", "h0",
            normalized_inputs("checkout.session.completed", plan="pro", version=7, tenant_hint="t-k"))
    process_one(c, "w0")  # pro/active/7
    # dos eventos ambiguos del MISMO segundo (v7 == v7 frente al local v7)
    receive(c, "evt_k1", "customer.subscription.updated", "t-k", "h1",
            normalized_inputs("customer.subscription.updated", version=7, tenant_hint="t-k"))
    receive(c, "evt_k2", "customer.subscription.updated", "t-k", "h2",
            normalized_inputs("customer.subscription.updated", version=7, tenant_hint="t-k"))
    # W2 (TARDÍO): claim del PRIMER evento ambiguo (evt_k1 por received_at) +
    # pre-lectura (pro/active/7) + consulta canónica FUERA de la tx → snapshot
    # {free, cancelled, 7} (misma versión, contenido DISTINTO)
    c2 = conn()
    ev_w2 = claim_sqlite(c2, "w2")
    assert ev_w2 and ev_w2["event_id"] == "evt_k1", ev_w2
    pre_row = c2.execute("SELECT plan, subscription_status, plan_version FROM tenant_state"
                         " WHERE tenant_id='t-k'").fetchone()
    pre_w2 = {"plan": pre_row[0], "subscription_status": pre_row[1], "version": pre_row[2]}
    canon_w2 = canonical_lookup("t-k", current_version=pre_w2["version"],
                                spec={"mode": "ok", "state": {"t-k": {
                                    "plan": "free", "subscription_status": "cancelled", "version": 7}}},
                                event_id="evt_k1", observed_local=pre_w2)
    # W1 corre COMPLETO entretanto (claim del SEGUNDO evento ambiguo): su
    # pre-lectura aún ve pro/active/7 y su snapshot {enterprise, active, 7}
    # se aplica → commitea enterprise/7
    res1 = process_one(c, "w1", canonical_spec={"mode": "ok", "state": {"t-k": {
        "plan": "enterprise", "subscription_status": "active", "version": 7}}})
    assert res1["outcome"] == "APPLIED_CANONICAL", res1
    # W2, TARDE, aplica con su snapshot PRE-CARGADO (premisa obsoleta):
    # el estado local ya cambió desde su pre-lectura → CONFLICTO, no sobrescribe
    res2 = apply_from_event(c2, ev_w2, canonical_result=canon_w2, pre_read=pre_w2)
    snap = snapshot(c)
    ev_k1 = [e for e in snap["events"] if e["event_id"] == "evt_k1"][0]
    ev_k2 = [e for e in snap["events"] if e["event_id"] == "evt_k2"][0]
    ts = snap["tenant_state"][0]
    record("S20k snapshot canónico de igual versión tras actualización concurrente",
           "W1 commitea enterprise/7; el snapshot de W2 (free/7, igual versión, premisa OBSOLETA) se RECHAZA: "
           "conflicto → PENDING con nueva reconciliación; el estado confirmado NO se sobrescribe",
           {"w1": res1["outcome"], "w2_tardío": res2, "evento_de_w2": ev_k1, "evento_de_w1": ev_k2,
            "tenant": ts, "last_error_w2": ev_k1["last_error"]},
           res2 == "PENDING_RECONCILIATION"
           and ev_k1["status"] == "PENDING_RECONCILIATION"
           and isinstance(ev_k1["last_error"], str) and "conflicto" in ev_k1["last_error"]
           and ts["plan"] == "enterprise" and ts["plan_version"] == 7   # NO sobrescrito por free
           and ev_k2["status"] == "PROCESSED" and ev_k2["outcome"] == "APPLIED_CANONICAL")
    c.close(); c2.close()
# (nota: apply_from_event devuelve el outcome STRING; process_one lo envuelve)

# ── S21 (P2-3 ronda 10, «Enforce the advertised retry cap»): fallos
# transitorios REPETIDOS hasta superar MAX_ATTEMPTS → transición terminal
# DEAD_LETTER con error y motivo PERSISTIDOS, fuera del conjunto reclamable
# (sin reintentos infinitos: los claims posteriores NO lo devuelven). ──
def s21():
    clear_canonical(); reset_db(); c = conn()
    receive(c, "evt_s21", "checkout.session.completed", "t-21", "h21",
            normalized_inputs("checkout.session.completed", plan="pro", version=2, tenant_hint="t-21"))
    # MAX_ATTEMPTS intentos que terminan en fallo transitorio clasificado
    for i in range(MAX_ATTEMPTS):
        ev = claim_sqlite(c, f"w{i}")
        assert ev is not None, f"intento {i}: el evento debía ser reclamable"
        with _tx(c):  # fallo TRANSIENTE persistente (p. ej. PostgreSQL caído)
            c.execute("UPDATE billing_webhook_events SET status='RETRYABLE_FAILED',"
                      " last_error='pg unavailable (transitorio)', error_class='TRANSIENT',"
                      " lease_expires_at=NULL, next_attempt_at=?, claimed_by=NULL, claim_token=NULL"
                      " WHERE event_id=?",
                      (now(), ev["event_id"]))
    snap_mid = snapshot(c)
    ev_mid = snap_mid["events"][0]
    # el siguiente claim ya NO reintenta: tope alcanzado → DEAD_LETTER terminal
    res_fin = process_one(c, "w-final")
    res_fin2 = process_one(c, "w-final-2")   # ni el siguiente: fuera del conjunto reclamable
    snap = snapshot(c)
    ev = snap["events"][0]
    record("S21 tope de reintentos (MAX_ATTEMPTS) → DEAD_LETTER terminal",
           f"tras {MAX_ATTEMPTS} fallos transitorios el evento NO se reintenta más: DEAD_LETTER con error y motivo "
           "PERSISTIDOS (error_class=PERMANENT), sin lease ni deadline; claims posteriores devuelven NO_EVENT",
           {"intento_final": res_fin, "intento_posterior": res_fin2, "antes_del_tope": ev_mid,
            "evento_terminal": ev, "last_error": ev["last_error"]},
           ev_mid["status"] == "RETRYABLE_FAILED" and ev_mid["attempts"] == MAX_ATTEMPTS
           and res_fin["outcome"] == "NO_EVENT" and res_fin2["outcome"] == "NO_EVENT"
           and ev["status"] == "DEAD_LETTER" and ev["outcome"] is None
           and isinstance(ev["last_error"], str) and "MAX_ATTEMPTS" in ev["last_error"]
           and ev["error_class"] == "PERMANENT"
           and ev["lease_expires_at"] is None and ev["next_attempt_at"] is None
           and ev["claimed_by"] is None and ev["claim_token"] is None
           and len(snap["effects"]) == 0 and snap["biz_audit_rows"] == 0)  # cero efectos: jamás se aplicó
    c.close()

# ── S22 (P2-6 ronda 10, «Fence the claim across the external lookup»): la
# consulta canónica externa puede superar el LEASE — recovery reclama el
# evento mientras el worker original sigue esperando al proveedor. La
# transacción de efectos del worker original RE-VALIDA el claim bajo el
# lock (owner + token + lease vigente + estado esperado 'PROCESSING'): su
# respuesta tardía NO aplica efectos NI escribe auditoría (LOST_CLAIM) y NO
# modifica la fila. El código anterior aplicaba con el claim ya perdido
# (doble procesador potencial: el recovery aplica y el tardío sobrescribe
# marcaje/estado). ──
def s22():
    clear_canonical(); reset_db(); c = conn()
    # local: pro/active/3 (checkout v3)
    receive(c, "evt_s22_setup", "checkout.session.completed", "t-22", "h0",
            normalized_inputs("checkout.session.completed", plan="pro", version=3, tenant_hint="t-22"))
    process_one(c, "w0")
    # evento AMBIGUO (v3 == v3): dispara la consulta canónica EXTERNA
    receive(c, "evt_s22", "customer.subscription.updated", "t-22", "h22",
            normalized_inputs("customer.subscription.updated", subscription_status="past_due", version=3, tenant_hint="t-22"))
    # worker A: claim + pre-lectura + consulta canónica FUERA de la tx —
    # la consulta tarda MÁS que el lease (proveedor lento: réplica remota)
    cA = conn()
    evA = claim_sqlite(cA, "w-a")
    assert evA and evA["event_id"] == "evt_s22", evA
    rowA = cA.execute("SELECT plan, subscription_status, plan_version FROM tenant_state"
                      " WHERE tenant_id='t-22'").fetchone()
    preA = {"plan": rowA[0], "subscription_status": rowA[1], "version": rowA[2]}
    time.sleep(LEASE_SECONDS + 0.4)          # el lease de A VENCE durante la consulta externa
    # recovery reclama el PROCESSING con lease vencido y aplica el canónico
    evB = claim_sqlite(c, "w-recovery")
    assert evB and evB["event_id"] == "evt_s22", evB
    resB = apply_from_event(c, evB, canonical_spec={"mode": "ok", "state": {"t-22": {
        "plan": "enterprise", "subscription_status": "active", "version": 4}}})
    assert resB == "APPLIED_CANONICAL", resB
    snap_b = snapshot(c)
    n_efectos_b = len(snap_b["effects"]); n_audit_b = snap_b["biz_audit_rows"]
    # el worker A, TARDE, recibe su respuesta y aplica con el claim PERDIDO:
    # el fencing bajo el lock lo rechaza SIN efectos, SIN auditoría, SIN tocar la fila
    canonA = canonical_lookup("t-22", current_version=preA["version"],
                              spec={"mode": "ok", "state": {"t-22": {
                                  "plan": "free", "subscription_status": "cancelled", "version": 9}}},
                              event_id="evt_s22", observed_local=preA)
    resA = apply_from_event(cA, evA, canonical_result=canonA, pre_read=preA)
    assert resA == "LOST_CLAIM", resA
    snap = snapshot(c)
    ev = [e for e in snap["events"] if e["event_id"] == "evt_s22"][0]
    ts = snap["tenant_state"][0]
    record("S22 fencing del claim durante la consulta externa",
           "el lease VENCE durante la consulta canónica; recovery reclama y aplica; la respuesta TARDÍA del worker "
           "original se RECHAZA bajo el lock (LOST_CLAIM): sin efectos, sin auditoría y sin modificar la fila del evento",
           {"worker_tardío": resA, "recovery": resB, "evento": ev, "tenant": ts,
            "efectos_totales": len(snap["effects"]), "auditoría_total": snap["biz_audit_rows"]},
           resA == "LOST_CLAIM"
           and ev["status"] == "PROCESSED" and ev["outcome"] == "APPLIED_CANONICAL"
           and ev["claimed_by"] is None and ev["claim_token"] is None  # liberado por el COMMIT del recovery; el tardío NO escribió nada
           and ts["plan"] == "enterprise" and ts["plan_version"] == 4   # el canónico del recovery NO regresó a free
           and len(snap["effects"]) == n_efectos_b       # el tardío no añadió efectos
           and snap["biz_audit_rows"] == n_audit_b)      # ni auditoría
    c.close(); cA.close()

# ── S20l (P2-1 ronda 10, «Pass the retry override to forkserver workers»):
# en Python 3.14 POSIX el start method por defecto es forkserver — el
# servidor se arranca con el contexto ORIGINAL y los hijos NO ven los
# cambios de entorno del padre posteriores a su arranque. Reproducción:
# arrancar el forkserver ANTES de cambiar el contexto; el hijo demuestra
# que el env NO le llegó y AUN ASÍ aplica el deadline CORRECTO porque la
# configuración viaja COMO ARGUMENTO explícito del Process. ──
def _s20l_env_probe(barrier, q):
    """Hijo dummy que arranca el forkserver con el contexto ORIGINAL y
    reporta el entorno que heredará cualquier hijo posterior."""
    barrier.wait(timeout=15)
    q.put({"pending_retry_env": os.environ.get("SIM_INBOX_PENDING_RETRY")})

def _s20l_config_worker(barrier, q, retry_seconds, canonical_spec):
    """Hijo con configuración EXPLÍCITA (P2-1): recibe el plazo de reintento
    y la fuente canónica COMO ARGUMENTOS; reporta además el env que él ve
    (demostración de que el cambio del padre NO llegó)."""
    c = conn()
    try:
        env_seen = os.environ.get("SIM_INBOX_PENDING_RETRY")
        barrier.wait(timeout=15)
        res = process_one(c, "w-fs", retry_seconds=retry_seconds, canonical_spec=canonical_spec)
        q.put({"pending_retry_env": env_seen, "res": res})
    finally:
        c.close()

def s20l():
    clear_canonical(); reset_db(); c = conn()
    # 1) el forkserver arranca AHORA, con el contexto ORIGINAL (sin overrides)
    os.environ.pop("SIM_INBOX_PENDING_RETRY", None)   # estado limpio y determinista
    ctx = mp.get_context("forkserver")
    b0 = ctx.Barrier(1); q0 = ctx.Queue()
    p0 = ctx.Process(target=_s20l_env_probe, args=(b0, q0)); p0.start(); p0.join(timeout=25)
    env_arranque = q0.get()
    # 2) el padre cambia el contexto DESPUÉS de arrancado el forkserver:
    #    el hijo siguiente, horneado del MISMO servidor, NO verá este cambio
    os.environ["SIM_INBOX_PENDING_RETRY"] = "0"
    # 3) eventos: checkout pro/6 y un evento ambiguo del mismo segundo
    receive(c, "evt_l", "checkout.session.completed", "t-l", "h1",
            normalized_inputs("checkout.session.completed", plan="pro", version=6, tenant_hint="t-l"))
    process_one(c, "w0")
    receive(c, "evt_l2", "customer.subscription.updated", "t-l", "h2",
            normalized_inputs("customer.subscription.updated", version=6, tenant_hint="t-l"))
    # 4) hijo vía forkserver con config EXPLÍCITA (deadline 0 + canónico fail)
    #    → PENDING con deadline inmediato pese a que su env NO tiene el override
    b1 = ctx.Barrier(1); q1 = ctx.Queue()
    p1 = ctx.Process(target=_s20l_config_worker, args=(b1, q1, 0, {"mode": "fail"}))
    p1.start(); p1.join(timeout=25)
    out = q1.get()
    assert out["res"]["outcome"] == "PENDING_RECONCILIATION", out
    # 5) el recovery reclama YA (deadline explícito 0 vencido) y resuelve
    res2 = process_one(c, "w-recovery", canonical_spec={"mode": "ok", "state": {"t-l": {
        "plan": "enterprise", "subscription_status": "active", "version": 7}}})
    snap = snapshot(c)
    ev2 = [e for e in snap["events"] if e["event_id"] == "evt_l2"][0]
    ts = snap["tenant_state"][0]
    record("S20l forkserver iniciado ANTES del cambio de contexto: config explícita al worker",
           "el hijo NO recibe el cambio de entorno del padre (forkserver conserva el contexto original) y AUN ASÍ "
           "aplica el deadline correcto porque la configuración viaja COMO ARGUMENTO: PENDING reclamable de "
           "inmediato → APPLIED_CANONICAL enterprise v7",
           {"env_del_hijo": out["pending_retry_env"], "env_al_arrancar": env_arranque["pending_retry_env"],
            "hijo": out["res"]["outcome"], "recovery": res2["outcome"], "evento2": ev2, "tenant": ts},
           out["pending_retry_env"] is None and env_arranque["pending_retry_env"] is None
           and ev2["status"] == "PROCESSED" and ev2["outcome"] == "APPLIED_CANONICAL"
           and ts["plan"] == "enterprise" and ts["plan_version"] == 7)
    os.environ.pop("SIM_INBOX_PENDING_RETRY", None)
    c.close()


if __name__ == "__main__":
    # SIM_INBOX_START_METHOD=fork|spawn|forkserver permite ejecutar TODA la
    # batería bajo el start method indicado (reproduce el default de Python
    # 3.14 POSIX = forkserver, donde los cambios de entorno posteriores al
    # arranque del servidor NO llegan a los hijos — P2-1: por eso TODA la
    # configuración de los workers viaja como ARGUMENTO explícito).
    _sm = os.environ.get("SIM_INBOX_START_METHOD", "")
    if _sm:
        mp.set_start_method(_sm, force=True)
    for fn in (s1, s2, s3, s4, s5, s6, s7, s8, s11, s16, s18, s19a, s19b, s19c, s19d, s19e,
               s20a, s20b, s20c, s20d, s20e, s20f, s20f2, s20g, s20h, s20i, s20j,
               s20k, s20l, s21, s22):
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
