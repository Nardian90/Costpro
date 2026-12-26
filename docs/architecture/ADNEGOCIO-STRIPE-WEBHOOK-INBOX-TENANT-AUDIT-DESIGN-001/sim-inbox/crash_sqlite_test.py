#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Prueba empírica: ¿rueda atrás SQLite una transacción no confirmada cuando el
proceso muere, y sobrevive la confirmada?

P2 Codex 2026-12-24 16:43Z (PR #1908, «Fail the crash-safety script on
unexpected rows») + ronda 19:09Z («Keep crash-safety checks active under
optimized Python», «Require negative runs to hit the intended assertion»):
este script valida la premisa de rollback/durabilidad que sostiene S6/S7 de la
simulación — antes SOLO IMPRIMÍA los estados de las filas sin verificación ni
salida no nula: un resultado INCORRECTO quedaba registrado como PASS. Ahora:

  · La fila NO confirmada NO debe sobrevivir al crash (rollback por muerte).
  · La fila confirmada DEBE permanecer durable.
  · Los resultados deben coincidir EXACTAMENTE con la expectativa documentada.
  · Las verificaciones son condicionales EXPLÍCITOS que lanzan AssertionError
    (_require) — NO `assert`, que Python ELIMINA con -O/PYTHONOPTIMIZE: las
    verificaciones permanecen activas también en corridas optimizadas.
  · Cualquier incumplimiento ⇒ AssertionError/exit != 0. Un resultado
    incorrecto JAMÁS queda registrado como PASS.

Pruebas NEGATIVAS (demuestran que el script falla de verdad cuando se
introduce un estado incorrecto): `SIM_INBOX_CRASH_NEGATIVE=<modo>` invierte UNA
expectativa documentada; el script DEBE salir con código != 0 en ese modo:
  · negative=rollback  — pretende que la fila NO confirmada SOBREVIVIÓ.
  · negative=durable   — pretende que la fila confirmada se PERDIÓ.
La corrida `--self-test` ejecuta AMBOS modos en subprocesos y exige que
fallen POR EL MARCADOR DE LA VERIFICACIÓN CORRECTA (exit != 0 solo no basta:
un fallo de arranque/import/SQLite también daría exit != 0 y dejaría un PASS
espurio — se exige el marcador «CRASH-SAFETY VIOLADA»/«DURABILIDAD VIOLADA»).

Spawn-safe (P2 Codex ronda 3): targets a nivel de módulo, BD propagada por
variable de entorno (heredada por hijos bajo fork Y spawn/forkserver) y
driver protegido con if __name__ == '__main__' (bajo spawn el hijo re-importa
el módulo: sin la guarda, el driver se re-ejecutaría en cada hijo).
"""
import os, sqlite3, subprocess, sys, tempfile, time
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

# Expectativas documentadas (la premisa que S6/S7 de la simulación asume):
EXPECT_UNCOMMITTED_SURVIVES = False   # la fila sin COMMIT NO sobrevive (rollback por muerte)
EXPECT_COMMITTED_DURABLE = True       # la fila con COMMIT PERMANECE durable
NEGATIVE = os.environ.get("SIM_INBOX_CRASH_NEGATIVE", "")  # '' | rollback | durable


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


def run_crash_phases():
    """Ejecuta las dos fases (crash sin COMMIT / crash tras COMMIT) y devuelve
    (filas_tras_crash, filas_tras_commit)."""
    if os.path.exists(DB):
        os.remove(DB)
    c = parent_conn()
    c.execute("CREATE TABLE t (id TEXT PRIMARY KEY, v INTEGER)")
    c.close()

    p = Process(target=child_crash, daemon=True)
    p.start(); p.join(10)
    time.sleep(0.2)
    c2 = parent_conn()
    rows_after_crash = c2.execute("SELECT * FROM t").fetchall()

    # variante B: el hijo hace COMMIT antes de morir
    p = Process(target=child_commit, daemon=True)
    p.start(); p.join(10)
    time.sleep(0.2)
    rows_after_commit = c2.execute("SELECT * FROM t").fetchall()
    c2.close()
    return rows_after_crash, rows_after_commit


if __name__ == "__main__":
    # ── Modo self-test: los modos negativos DEBEN fallar por la VERIFICACIÓN
    # CORRECTA (P2 Codex 2026-12-24 19:09Z «Require negative runs to hit the
    # intended assertion"): exit != 0 solo NO basta — un fallo de
    # arranque/import/SQLite también daría exit != 0 y dejaría un PASS
    # espurio. Se exige que el stderr del hijo contenga el MARCADOR de la
    # expectativa invertida que debía dispararse.
    if "--self-test" in sys.argv:
        EXPECTED_MARKER = {
            "rollback": "CRASH-SAFETY VIOLADA",   # verificación 1 (fila no confirmada)
            "durable": "DURABILIDAD VIOLADA",       # verificación 2 (fila confirmada)
        }
        failures = []
        for mode in ("rollback", "durable"):
            env = {**os.environ, "SIM_INBOX_CRASH_NEGATIVE": mode,
                   "SIM_INBOX_CRASH_DB": os.path.join(tempfile.gettempdir(), f"sim-inbox-crash-neg-{mode}-{os.getpid()}.db")}
            r = subprocess.run([sys.executable, os.path.abspath(__file__)], env=env,
                               capture_output=True, text=True, timeout=60)
            marker = EXPECTED_MARKER[mode]
            if r.returncode == 0:
                failures.append(f"NEGATIVE={mode}: el script PASÓ con la expectativa invertida — las verificaciones NO tienen dientes")
            elif marker not in ((r.stderr or "") + (r.stdout or "")):
                failures.append(f"NEGATIVE={mode}: exit {r.returncode} SIN el marcador esperado «{marker}» — el fallo NO provino de la verificación de la expectativa invertida (posible fallo de arranque/import/SQLite): {(((r.stderr or r.stdout) or '')[:160])}")
            else:
                print(f"  [self-test] NEGATIVE={mode} → exit {r.returncode} con el marcador «{marker}» (la verificación de la expectativa invertida fue la que falló)")
        if failures:
            print("SELF-TEST FAIL:")
            for f in failures:
                print("  -", f)
            sys.exit(1)
        print("SELF-TEST PASS: ambos modos negativos fallan por la verificación correcta — un estado incorrecto jamás queda como PASS")
        sys.exit(0)

    # ── Corrida normal (o negativa): verificaciones DURAS que SOBREVIVEN a
    # python -O / PYTHONOPTIMIZE (P2 Codex 2026-12-24 19:09Z «Keep crash-
    # safety checks active under optimized Python»): NO se usa `assert` —
    # Python LO ELIMINA en modo optimizado y un resultado incorrecto caería
    # al PASS final. Cada verificación es un condicional explícito que LANZA
    # AssertionError (incondicional, no optimizable).
    def _require(cond, msg):
        if not cond:
            raise AssertionError(msg)

    rows_after_crash, rows_after_commit = run_crash_phases()
    print("filas tras crash del hijo (esperado [] — rollback por muerte):", rows_after_crash)
    print("filas tras crash-post-commit (esperado [('y', 2)] — durable):", rows_after_commit)

    # Expectativa documentada — invertida UNA sola vez en modo negativo:
    expect_uncommitted_survives = EXPECT_UNCOMMITTED_SURVIVES ^ (NEGATIVE == "rollback")
    expect_committed_durable = EXPECT_COMMITTED_DURABLE ^ (NEGATIVE == "durable")

    # VERIFICACIÓN 1 — la fila NO confirmada NO debe sobrevivir al crash:
    uncommitted_survived = len(rows_after_crash) > 0
    _require(uncommitted_survived == expect_uncommitted_survives,
        f"CRASH-SAFETY VIOLADA: filas tras crash sin COMMIT = {rows_after_crash} "
        f"(esperado {'AL MENOS UNA (modo negativo)' if expect_uncommitted_survives else 'NINGUNA — la transacción no confirmada NO debe sobrevivir al crash'}); "
        f"modo_negativo={NEGATIVE or 'ninguno'}")

    # VERIFICACIÓN 2 — la fila confirmada debe permanecer durable:
    committed_durable = rows_after_commit == [("y", 2)]
    _require(committed_durable == expect_committed_durable,
        f"DURABILIDAD VIOLADA: filas tras COMMIT+crash = {rows_after_commit} "
        f"(esperado [('y', 2)]{' (modo negativo exige pérdida)' if not expect_committed_durable else ''}); "
        f"modo_negativo={NEGATIVE or 'ninguno'}")

    # VERIFICACIÓN 3 — coincidencia EXACTA con la expectativa documentada (ni
    # más filas ni otras filas: la 'x' no confirmada jamás aparece, y 'y' es
    # exactamente la confirmada):
    _require(rows_after_commit == [("y", 2)],
        f"RESULTADO EXACTO VIOLADO: se esperaba exactamente [('y', 2)] y se observó {rows_after_commit} "
        f"(la fila no confirmada {'apareció' if any(r[0] == 'x' for r in rows_after_commit) else 'no está pero el conjunto difiere'})")

    if NEGATIVE:
        # Los modos negativos invierten UNA expectativa: si llegamos aquí, el
        # estado incorrecto NO fue detectado — es la condición de fallo.
        raise AssertionError(f"MODO NEGATIVO {NEGATIVE!r} NO detectado: las verificaciones aprobaron un estado incorrecto — requisito incumplido")

    print("CRASH-SAFETY PASS: la fila no confirmada NO sobrevivió; la confirmada permanece durable; resultado exacto")
    sys.exit(0)
