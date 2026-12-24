#!/usr/bin/env python3
"""Prueba empírica: ¿rueda atrás SQLite una transacción no confirmada cuando el proceso muere?"""
import os, sqlite3, tempfile, time
from multiprocessing import Process

# BD efímera en directorio temporal (reproducible desde cualquier checkout — P2-C):
# sin rutas absolutas del árbol de trabajo y sin colisiones entre corridas.
_TMPDIR = tempfile.mkdtemp(prefix="sim-inbox-crash-")
DB = os.path.join(_TMPDIR, "crash_test.db")
if os.path.exists(DB): os.remove(DB)

def parent_conn():
    return sqlite3.connect(DB, timeout=10, isolation_level=None)

c = parent_conn()
c.execute("CREATE TABLE t (id TEXT PRIMARY KEY, v INTEGER)")

def child_crash():
    cc = sqlite3.connect(DB, timeout=10, isolation_level=None)
    cc.execute("BEGIN IMMEDIATE")
    cc.execute("INSERT INTO t VALUES ('x', 1)")
    # sin COMMIT — el proceso muere aquí
    os._exit(1)

p = Process(target=child_crash, daemon=True)
p.start(); p.join(10)
time.sleep(0.2)
c2 = parent_conn()
rows = c2.execute("SELECT * FROM t").fetchall()
print("filas tras crash del hijo (esperado 0 si rollback por muerte):", rows)

# variante B: el hijo hace COMMIT antes de morir
def child_commit():
    cc = sqlite3.connect(DB, timeout=10, isolation_level=None)
    cc.execute("BEGIN IMMEDIATE")
    cc.execute("INSERT INTO t VALUES ('y', 2)")
    cc.execute("COMMIT")
    os._exit(1)

p = Process(target=child_commit, daemon=True)
p.start(); p.join(10)
time.sleep(0.2)
rows = c2.execute("SELECT * FROM t").fetchall()
print("filas tras crash-post-commit (esperado y=2):", rows)
