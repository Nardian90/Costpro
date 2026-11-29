#!/usr/bin/env python3
"""
compact-results.py — ADNEGOCIO-MOBILE-PERF-001 · cierre (tarea 5)
==================================================================
Reduce el peso de los JSON de evidencia del PR: elimina los arrays
`resources` (timing por request — el 83% del volumen) y `failedUrls`,
conservando TODO lo demás (aggregate, métricas raw, clsSources, event
timing, transfer y meta) y añadiendo `resourcesCount` + `compacted: true`
para trazabilidad.

⚠️ La copia COMPLETA (sin compactar) queda como respaldo en el expediente
   local download/adn-mobile-perf/results/ — nunca se elimina evidencia
   sin respaldo alternativo.

Uso: python3 scripts/perf/compact-results.py [--backup /ruta/copia-completa]
"""
import json, glob, os, shutil, sys

def main():
    backup = None
    if '--backup' in sys.argv:
        backup = sys.argv[sys.argv.index('--backup') + 1]
    if backup:
        os.makedirs(backup, exist_ok=True)
        for f in glob.glob('scripts/perf/results/**/*.json', recursive=True):
            rel = os.path.relpath(f, 'scripts/perf/results')
            dst = os.path.join(backup, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(f, dst)
        print(f'backup completo → {backup}')
    n, saved = 0, 0
    for f in glob.glob('scripts/perf/results/*.json'):
        before = os.path.getsize(f)
        d = json.load(open(f))
        changed = False
        for r in d.get('raw', []):
            if isinstance(r, dict) and 'resources' in r:
                r['resourcesCount'] = len(r['resources'])
                del r['resources']
                changed = True
            if isinstance(r, dict) and 'failedUrls' in r:
                del r['failedUrls']
                changed = True
        if changed:
            d['meta'] = {**d.get('meta', {}), 'compacted': 'resources/failedUrls eliminados; copia completa en download/adn-mobile-perf/results/'}
            json.dump(d, open(f, 'w'), separators=(',', ':'), indent=None)
            after = os.path.getsize(f)
            saved += before - after
            n += 1
    print(f'{n} JSON compactados, {saved/1024:.0f} KB ahorrados')

main()
