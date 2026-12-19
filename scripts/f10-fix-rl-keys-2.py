#!/usr/bin/env python3
"""F10 — limpieza de variantes restantes de clientIp en claves RL."""
import re, os

for dirpath, _, files in os.walk('src/app/api'):
    for fn in files:
        if fn != 'route.ts':
            continue
        fp = os.path.join(dirpath, fn)
        src = open(fp).read()
        orig = src
        # 1) def multilínea → una línea (normalización previa a análisis)
        src = re.sub(
            r"const clientIp =\s*\n\s*req\.headers\.get\('x-forwarded-for'\)",
            "const clientIp = req.headers.get('x-forwarded-for')",
            src)
        # 2) quitar clientIp de claves RL:  ${session.user.id}:${clientIp}` → ${session.user.id}`
        src = src.replace('${session.user.id}:${clientIp}`', '${session.user.id}`')
        open(fp, 'w').write(src)
        if src != orig:
            print('fixed:', fp)

print('--- orphan check ---')
for dirpath, _, files in os.walk('src/app/api'):
    for fn in files:
        if fn != 'route.ts':
            continue
        fp = os.path.join(dirpath, fn)
        src = open(fp).read()
        if re.search(r'const clientIp = ', src):
            uses = len(re.findall(r'\bclientIp\b', src)) - len(re.findall(r'const clientIp = ', src))
            if uses == 0:
                print('ORPHAN:', fp)
print('--- done ---')
