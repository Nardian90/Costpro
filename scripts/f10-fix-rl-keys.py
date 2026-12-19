#!/usr/bin/env python3
"""
F10 Fase A — Corrección de claves de rate limiting evadibles (ADNEGOCIO-SEC-F10-CSRF-RATELIMIT-001).

Patrón 1: const clientId = <req|request>.headers.get('x-forwarded-for') || session.user.id;
          → const clientId = session.user.id;   (identidad confiable; XFF es rotatable por el cliente)

Patrón 2: const clientIp = <req|request>.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || <req|request>.headers.get('x-real-ip') || 'unknown';
          const rlKey = `prefix:${session.user.id}:${clientIp}`;
          → se elimina clientIp de la clave (y su línea si no se usa en otro sitio)

Caso especial: legal/retention usa clave GLOBAL compartida 'retention-api' → `retention-api:${session.user.id}`
"""
import re, os, sys

ROOT = '/home/z/my-project/Costpro-F10'
changed, skipped, errors = [], [], []

# ── Patrón 1 ──────────────────────────────────────────────────────────────
P1 = re.compile(
    r"const clientId = (?:request|req)\.headers\.get\((?:'x-forwarded-for'|\"x-forwarded-for\")\) \|\| session\.user\.id;"
)
P1_REPL = "const clientId = session.user.id;"

# ── Patrón 2 ──────────────────────────────────────────────────────────────
P2_IP = re.compile(
    r"[ \t]*const clientIp = (?:req|request)\.headers\.get\('x-forwarded-for'\)\?\.split\(',',0?\)?\[0\]\?\.trim\(\) \|\| (?:req|request)\.headers\.get\('x-real-ip'\) \|\| 'unknown';\n",
    re.X,
)
P2_KEY = re.compile(r"(const rlKey = `[^`]*?)\$\{session\.user\.id\}:\$\{clientIp\}`;")
P2_KEY_REPL = r"\1${session.user.id}`;"

for dirpath, _, files in os.walk(os.path.join(ROOT, 'src/app/api')):
    for fn in files:
        if fn != 'route.ts':
            continue
        fp = os.path.join(dirpath, fn)
        src = open(fp).read()
        orig = src
        note = []

        # Patrón 1
        n1 = len(P1.findall(src))
        if n1:
            src = P1.sub(P1_REPL, src)
            note.append(f"P1 x{n1}")

        # Patrón 2 — clave con clientIp
        if P2_KEY.search(src):
            # ¿clientIp se usa en algo más aparte de la(s) clave(s)?
            ip_def = re.search(r"const clientIp = [^\n]+;\n", src)
            if ip_def:
                # contar usos fuera de la definición
                uses = len(re.findall(r"\bclientIp\b", src[ip_def.end():]))
                defs = len(re.findall(r"\bclientIp\b", src[:ip_def.start()] + src[ip_def.end():]))
                src = P2_KEY.sub(P2_KEY_REPL, src)
                note.append("P2key")
                if defs == 0 and uses == 0:
                    # eliminar todas las líneas de definición clientIp (ya sin usos)
                    src = re.sub(r"[ \t]*const clientIp = [^\n]*\n", "", src)
                    note.append("P2def")
                else:
                    note.append(f"P2keepdef(uses={uses + defs})")

        # Caso especial: legal/retention clave global
        if fp.endswith('legal/retention/route.ts'):
            src2 = src.replace("await rateLimit('retention-api', {", "await rateLimit(`retention-api:${session.user.id}`, {")
            if src2 != src:
                src = src2
                note.append("GLOBAL-key→user")

        if src != orig:
            open(fp, 'w').write(src)
            rel = os.path.relpath(fp, ROOT)
            changed.append(f"{rel}: {', '.join(note)}")

print(f"=== Archivos modificados: {len(changed)} ===")
for c in changed:
    print(f"  {c}")
if errors:
    print("ERRORES:", errors)
    sys.exit(1)
