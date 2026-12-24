#!/usr/bin/env python3
"""Prueba empírica: ¿rueda atrás SQLite una transacción no confirmada cuando el proceso muere?

Spawn-safe (P2 Codex ronda 3): targets a nivel de módulo, BD propagada por
variable de entorno (heredada por hijos bajo fork Y spawn/forkserver) y
driver protegido con if __name__ == '__main__' (bajo spawn el hijo re-importa
el módulo: sin la guarda, el driver se re-ejecutaría en cada hijo).
"""
import os, sqlite3, tempfile, time
from multiprocessing import Process

_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))


def _default_db_path():
    d = os.path.join(tempfile.gettempdir(), f"sim-inbox-crash-{os.getpid()}")
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, "crash_test.db")


# La ruta se propaga por entorno: TODOS los procesos comparten la MISMA BD.
# NOTA: ningún efecto lateral de módulo (como borrar la BD) — bajo spawn el
# hijo re-importa este archivo y ejecutaría ese borrado sobre la BD compartida.
if "SIM_INBOX_CRASH_DB" in os.environ:
    DB = os.environ["SIM_INBOX_CRASH_DB"]
else:
    DB = _default_db_path()
    os.environ["SIM_INBOX_CRASH_DB"] = DB


def parent_conn():
    return sqlite3.connect(DB, timeout=10, isolation_level=None)


def child_crash():
    """Target de Process a NIVEL DE MÓDULO (picklable bajo spawn/forkserver)."""
    cc = sqlite3.connect(DB, timeout=10, isolation_level=None)
    cc.execute("BEGIN IMMEDIATE")
    cc.execute("INSERT INTO t VALUES ('x', 1)")
    # sin COMMIT — el proceso muere aquí
    os._exit(1)


def child_commit():
    """Target de Process a NIVEL DE MÓDULO (picklable bajo spawn/forkserver)."""
    cc = sqlite3.connect(DB, timeout=10, isolation_level=None)
    cc.execute("BEGIN IMMEDIATE")
    cc.execute("INSERT INTO t VALUES ('y', 2)")
    cc.execute("COMMIT")
    os._exit(1)


if __name__ == "__main__":
    if os.path.exists(DB):
        os.remove(DB)
    c = parent_conn()
    c.execute("CREATE TABLE t (id TEXT PRIMARY KEY, v INTEGER)")

    p = Process(target=child_crash, daemon=True)
    p.start(); p.join(10)
    time.sleep(0.2)
    c2 = parent_conn()
    rows = c2.execute("SELECT * FROM t").fetchall()
    print("filas tras crash del hijo (esperado 0 si rollback por muerte):", rows)

    # variante B: el hijo hace COMMIT antes de morir
    p = Process(target=child_commit, daemon=True)
    p.start(); p.join(10)
    time.sleep(0.2)
    rows = c2.execute("SELECT * FROM t").fetchall()
    print("filas tras crash-post-commit (esperado y=2):", rows)
