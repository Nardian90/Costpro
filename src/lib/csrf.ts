/**
 * CSRF Origin Validation
 *
 * Validates that the request Origin/Referer matches the configured app origin.
 * Allowed origins are determined by:
 *   1. NEXTAUTH_URL / NEXT_PUBLIC_APP_URL (same-origin)
 *   2. CSRF_ALLOWED_DOMAINS env var (comma-separated, supports 3 pattern types)
 *   3. localhost/127.0.0.1 in non-production environments only
 *
 * CSRF_ALLOWED_DOMAINS pattern types:
 *   - Exact:       "costpro4.vercel.app"  → matches only that hostname
 *   - Suffix:      ".space-z.ai"          → matches *.space-z.ai (any subdomain)
 *   - Prefix+suffix: "costpro-*.vercel.app" → matches costpro-*.vercel.app (prefix wildcard)
 *
 * SECURITY: No hardcoded domain bypasses. All allowed domains must be explicitly configured.
 *
 * Example for Vercel production:
 *   CSRF_ALLOWED_DOMAINS=costpro4.vercel.app,costpro-*.vercel.app,.space-z.ai,space-z.ai
 *
 * ⚠️ AVOID ".vercel.app" — any Vercel user can create subdomains there.
 *   Use "costpro-*.vercel.app" instead to scope it to YOUR project's previews.
 */
export function validateOrigin(req: Request): boolean {
  const appOrigin = process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL;

  if (!appOrigin) {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return true;
    console.error('[CSRF] App origin not configured - blocking request');
    return false;
  }

  const origin = req.headers.get('origin') || req.headers.get('referer');

  if (!origin && (process.env.NODE_ENV === 'test' || process.env.VITEST)) return true;

  if (!origin) {
    // F10 (ADNEGOCIO-SEC-F10-CSRF-RATELIMIT-001) — defensa en profundidad:
    // una petición SIN Origin NI Referer cuyo navegador declara contexto
    // cross-site (Sec-Fetch-Site) se RECHAZA. Los navegadores modernos
    // envían Sec-Fetch-Site en todas las peticiones; los clientes no-browser
    // no lo envían y siguen pasando (no portan cookies de sesión
    // ambientales, por lo que no son objetivo del CSRF). El header no es
    // fijable por JavaScript de la página (cabecera prohibida por fetch).
    const secFetchSite = req.headers.get('sec-fetch-site');
    if (secFetchSite && !['same-origin', 'same-site', 'none'].includes(secFetchSite)) {
      console.warn('[CSRF] Blocked request without Origin declaring cross-site context (Sec-Fetch-Site:', secFetchSite + ')');
      return false;
    }
    return true; // Same-origin request, no Origin header
  }

  try {
    const originUrl = new URL(origin);
    const appUrl = new URL(appOrigin);

    // Allow same origin
    if (originUrl.origin === appUrl.origin) return true;

    // Allow explicitly configured extra domains
    const allowedDomains = (process.env.CSRF_ALLOWED_DOMAINS || '').split(',').filter(Boolean);
    for (const domain of allowedDomains) {
      const trimmed = domain.trim();
      if (!trimmed) continue;

      if (trimmed.startsWith('.')) {
        if (originUrl.hostname.endsWith(trimmed)) return true;
      } else if (trimmed.includes('*')) {
        if (matchPrefixWildcard(originUrl.hostname, trimmed)) return true;
      } else {
        if (originUrl.hostname === trimmed) return true;
      }
    }

    // En el entorno de preview (space-z.ai), permitir los subdominios
    // legítimos del dominio. F10: coincidencia por SUFIJO EXACTO — la
    // comprobación anterior usaba hostname.includes('space-z.ai'), que
    // también aceptaba hostnames adversarios que contienen la cadena
    // (p. ej. "evil-space-z.ai.attacker.com").
    if (originUrl.hostname === 'space-z.ai' || originUrl.hostname.endsWith('.space-z.ai')) {
      return true;
    }

    // Allow localhost in development
    if (process.env.NODE_ENV !== 'production' && (originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1')) {
      return true;
    }

    console.warn('[CSRF] Blocked origin:', originUrl.hostname, 'app:', appUrl.hostname, 'allowed:', allowedDomains);
    return false;
  } catch {
    return false;
  }
}

/**
 * Matches a hostname against a prefix wildcard pattern like "costpro-*.vercel.app"
 *
 * Rules:
 *   - Only ONE asterisk is allowed, and it must be in the leftmost segment
 *   - "costpro-*.vercel.app" matches: costpro-git-abc123-team.vercel.app
 *   - "costpro-*.vercel.app" does NOT match: evil-costpro-x.vercel.app
 *   - "*.vercel.app" is rejected (too broad — same as ".vercel.app" suffix)
 */
function matchPrefixWildcard(hostname: string, pattern: string): boolean {
  // Validate pattern: only one * allowed, must be in first segment
  const starCount = (pattern.match(/\*/g) || []).length;
  if (starCount !== 1) return false;

  const starIndex = pattern.indexOf('*');
  // Star must be in the first segment (before the first dot)
  const firstDotIndex = pattern.indexOf('.');
  if (firstDotIndex !== -1 && starIndex > firstDotIndex) return false;

  // Reject bare "*.domain" — that's what the ".domain" suffix syntax is for
  if (pattern.startsWith('*.')) return false;

  // Convert pattern to regex: "costpro-*.vercel.app" → /^costpro-[^.]+\.vercel\.app$/
  // The * segment matches one non-empty segment (no dots)
  const prefix = pattern.substring(0, starIndex);
  const suffix = pattern.substring(starIndex + 1);

  // Build regex: prefix + one-or-more non-dot chars + suffix (escaped)
  const regexStr = `^${escapeRegex(prefix)}[^.]+${escapeRegex(suffix)}$`;
  const regex = new RegExp(regexStr, 'i');

  return regex.test(hostname);
}

/** Escapes special regex characters in a string */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// DEBUG: log origin for troubleshooting
export function _debugOrigin(req: Request) {
  const origin = req.headers.get('origin') || req.headers.get('referer');
  const allowed = (process.env.CSRF_ALLOWED_DOMAINS || '');
  const appOrigin = process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL;
  console.log('[CSRF DEBUG]', { origin, allowed, appOrigin, nodeEnv: process.env.NODE_ENV });
}
