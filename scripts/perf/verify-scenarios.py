#!/usr/bin/env python3
"""
verify-scenarios.py — ADNEGOCIO-MOBILE-PERF-001 · cierre (tarea 3d)
====================================================================
Confirma el estado de CADA escenario a partir de los JSON originales:
  - nº de iteraciones reales por archivo (raw)
  - campos clave presentes y numéricos
  - coherencia base/after (nº de escenarios, diferencias 13 vs 14)
  - meta (viewport/red/CPU) de cada corrida
Salida: tabla de estado + resumen de diferencias.
"""
import json, glob, os, sys

REQUIRED = {
    'landing': ['ttfb', 'fcp', 'lcp', 'cls', 'tbtSyntheticMs'],
    'auth-open': ['ttfb', 'fcp', 'lcp', 'cls', 'tbtSyntheticMs', 'shellReadyMs', 'markerReadyMs', 'markerPaintMs'],
    'nav': ['navColdMs', 'navWarmMs', 'transColdMs', 'transWarmMs', 'transColdCls', 'transWarmCls', 'cls'],
    # tap:* NO navega el documento (misma página): sin ttfb/fcp/lcp/cls por diseño.
    'tap': ['tapResponseMs'],
}

def kind(name):
    if name.startswith('390-'): name = name[4:]
    for k in ('auth-open', 'nav-', 'tap-'):
        if name.startswith(k): return 'auth-open' if k == 'auth-open' else ('nav' if k == 'nav-' else 'tap')
    return 'landing'

def check(f):
    try:
        d = json.load(open(f))
    except Exception as e:
        return ('ERROR', str(e)[:60], None, None)
    raw = [r for r in d.get('raw', []) if isinstance(r, dict)]
    n = len(raw)
    meta = d.get('meta', {})
    sc = meta.get('scenario', '?')
    k = kind(os.path.basename(f)[:-5])
    missing = [m for m in REQUIRED.get(k, []) if not all(isinstance(r.get(m), (int, float)) for r in raw)] if n else REQUIRED.get(k, [])
    ok = n == 5 and not missing
    return ('OK' if ok else 'REVISAR', f'iter={n}', f'faltan={missing}' if missing else '', sc)

def main():
    files = sorted(glob.glob('scripts/perf/results/base-*.json')) + sorted(glob.glob('scripts/perf/results/after-*.json'))
    print(f"{'archivo':<42} {'estado':<8} {'detalle':<10} {'escenario meta':<22}")
    base_names, after_names = set(), set()
    for f in files:
        st, det, extra, sc = check(f)
        name = os.path.basename(f)[:-5]
        (base_names if name.startswith('base-') else after_names).add(name[len('base-'):] if name.startswith('base-') else name[len('after-'):])
        print(f"{name:<42} {st:<8} {det:<10} {sc:<22} {extra}")
    print()
    print('escenarios base :', len(base_names), '→', sorted(base_names))
    print('escenarios after:', len(after_names), '→', sorted(after_names))
    print('solo en after   :', sorted(after_names - base_names))
    print('solo en base    :', sorted(base_names - after_names))

main()
