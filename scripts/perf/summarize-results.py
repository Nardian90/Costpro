#!/usr/bin/env python3
"""
summarize-results.py — PERF-ADN-MOBILE-001
Consolida los JSON de measure-mobile.js (results/<prefijo>-*.json) en una tabla
comparable antes/después con mediana/p95 por escenario.

Uso: python3 scripts/perf/summarize-results.py base [after] [--out file.md]
"""
import json
import sys
import glob
import os

METRICS = [
    ('ttfb', 'TTFB (ms)'),
    ('fcp', 'FCP (ms)'),
    ('lcp', 'LCP (ms)'),
    ('cls', 'CLS'),
    ('tbtSyntheticMs', 'TBT sintético (ms)'),
    ('longTasks', 'Tareas largas (n)'),
    ('shellReadyMs', 'Shell listo (ms)'),
    ('markerReadyMs', 'Marcador listo (ms)'),
    ('navColdMs', 'Nav fría (ms)'),
    ('navWarmMs', 'Nav caliente (ms)'),
    ('transColdMs', 'Transición fría (ms)'),
    ('transWarmMs', 'Transición caliente (ms)'),
    ('transColdCls', 'CLS transición fría'),
    ('transWarmCls', 'CLS transición caliente'),
    ('tapResponseMs', 'Respuesta tap (ms)'),
    ('domSize', 'DOM (nodos)'),
]
BYTES = [
    ('transferBytes', 'Transferido (KB raw)'),
    ('jsBytes', 'JS (KB raw)'),
    ('cssBytes', 'CSS (KB)'),
    ('fontBytes', 'Fuentes (KB)'),
    ('imgBytes', 'Imágenes (KB)'),
    ('requests', 'Requests (n)'),
    ('supabase', '→ Supabase (n)'),
]


def load(prefix):
    out = {}
    for f in sorted(glob.glob(f'scripts/perf/results/{prefix}-*.json')):
        name = os.path.basename(f)[len(prefix) + 1:-5]
        try:
            d = json.load(open(f))
        except Exception as e:
            print(f'⚠ {f}: {e}', file=sys.stderr)
            continue
        if not d.get('raw') or not isinstance(d['raw'][0], dict):
            continue
        raw = [r for r in d['raw'] if isinstance(r, dict) and ('lcp' in r or 'navColdMs' in r or 'tapResponseMs' in r)]
        if not raw:
            continue
        agg = {}
        # métricas de nav: del aggregate si existe, sino calcular de raw
        for key, _ in METRICS:
            vals = [r for r in raw if isinstance(r.get(key), (int, float))]
            if vals:
                agg[key] = median([r[key] for r in vals])
        for key, _ in BYTES:
            vals = [r.get('transfer', {}).get(key) for r in raw if isinstance(r.get('transfer', {}).get(key), (int, float))]
            if vals:
                agg['t_' + key] = median(vals)
        agg['_iter'] = len(raw)
        out[name] = agg
    return out


def median(arr):
    s = sorted(arr)
    n = len(s)
    return s[n // 2] if n % 2 else (s[n // 2 - 1] + s[n // 2]) / 2


def fmt(v, key):
    if v is None:
        return '—'
    if key == 'cls':
        return f'{v:.3f}'
    if isinstance(v, float):
        return f'{v:,.0f}'
    return f'{v:,}'


def main():
    prefixes = [a for a in sys.argv[1:] if not a.startswith('--')]
    base = load(prefixes[0])
    after = load(prefixes[1]) if len(prefixes) > 1 else None
    out_lines = []
    rows = sorted(set(base) | (set(after) if after else set()))
    for row in rows:
        b = base.get(row, {})
        a = after.get(row, {}) if after else {}
        out_lines.append(f'\n### {row} (n={b.get("_iter", a.get("_iter", "?"))})\n')
        out_lines.append('| Métrica | Antes | Después | Variación |')
        out_lines.append('|---|---:|---:|---:|')
        for key, label in METRICS:
            bv, av = b.get(key), a.get(key)
            if bv is None and av is None:
                continue
            var = ''
            if bv is not None and av is not None and bv:
                var = f'{(av - bv) / bv * 100:+.1f}%'
            out_lines.append(f'| {label} | {fmt(bv, key)} | {fmt(av, key)} | {var} |')
        for key, label in BYTES:
            bv, av = b.get('t_' + key), a.get('t_' + key)
            if bv is None and av is None:
                continue
            var = ''
            if bv is not None and av is not None and bv:
                var = f'{(av - bv) / bv * 100:+.1f}%'
            if 'KB' in label:
                bv = f'{bv/1024:,.0f}' if bv is not None else '—'
                av = f'{av/1024:,.0f}' if av is not None else '—'
            out_lines.append(f'| {label} | {bv} | {av} | {var} |')
    text = '\n'.join(out_lines)
    print(text)
    out_idx = sys.argv.index('--out') if '--out' in sys.argv else -1
    if out_idx > 0:
        with open(sys.argv[out_idx + 1], 'w') as fh:
            fh.write(text + '\n')


if __name__ == '__main__':
    main()
