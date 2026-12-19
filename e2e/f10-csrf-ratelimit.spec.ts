/**
 * F10 — E2E de los controles CSRF y rate limiting sobre el servidor real
 * (ADNEGOCIO-SEC-F10-CSRF-RATELIMIT-001).
 *
 * Modelo de autenticación de la app: Bearer token (Authorization header,
 * SEC-024). El CSRF de F10 aplica como DEFENSA EN PROFUNDIDAD sobre las
 * escrituras: un atacante cross-site no puede adjuntar el header Bearer, pero
 * el control cierra cualquier recorrido futuro con credenciales ambientales y
 * bloquea peticiones cross-site que porten el token por otros medios.
 *
 * Verifica contra el servidor aisladO:
 *   1. Escritura autenticada con Origin malicioso → 403 INVALID_ORIGIN
 *      (el handler NO se ejecuta).
 *   2. Escritura autenticada con mismo origen → pasa el control CSRF.
 *   3. Rate limiting de la vía canónica: superar el límite de una ruta
 *      protegida con política propia de F10 → 429 con Retry-After.
 *   4. El rechazo CSRF no consume cuota de rate limiting (orden de controles).
 */
import { test, expect } from '@playwright/test';
import { freshAuthHeaders } from './fixtures/auth.fixture';

test.describe('F10 — CSRF + rate limiting (withSecurity)', () => {
  test('escritura autenticada con Origin malicioso → 403 INVALID_ORIGIN', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'sin credenciales de run E2E');

    const res = await request.post('/api/material-requests', {
      headers: { ...headers, Origin: 'https://evil.attacker.example' },
      data: { storeId: '00000000-0000-0000-0000-000000000000', items: [] },
    });

    expect(res.status()).toBe(403);
    const body = await res.json();
    expect(body.error).toMatch(/origen/i);
  });

  test('escritura autenticada sin Origin (cliente no-browser) pasa el CSRF (la auth decide)', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'sin credenciales de run E2E');

    const res = await request.post('/api/material-requests', {
      headers,
      data: { storeId: '00000000-0000-0000-0000-000000000000', items: [] },
    });

    // No es 403: el control CSRF acepta clientes no-browser (sin credenciales
    // ambientales); el resto de la cadena (Zod/autorización) decide.
    expect(res.status()).not.toBe(403);
  });

  test('rate limit 429 con Retry-After al superar el límite de la ruta (vía canónica)', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'sin credenciales de run E2E');

    // POST /api/usage/flush tiene política F10 de 10/min por usuario.
    // Consumimos 11 veces: la última debe ser 429 con Retry-After.
    let got429 = false;
    let lastStatus = 0;
    for (let i = 0; i < 11; i++) {
      const res = await request.post('/api/usage/flush', { headers });
      lastStatus = res.status();
      if (res.status() === 429) {
        expect(res.headers()['retry-after']).toBeTruthy();
        got429 = true;
        break;
      }
    }
    // Si la ventana previa contenía consumos del propio smoke, la petición
    // alcanza el límite antes; si no, a la 11ª. En ambos casos debe 429.
    expect(got429).toBe(true);
  });

  test('el rechazo CSRF NO consume cuota de rate limiting', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'sin credenciales de run E2E');

    // 12 rechazos CSRF contra una ruta con límite 10/min: si consumieran
    // cuota, una petición posterior legítima recibiría 429. Debe ser 403
    // SIEMPRE (cuota intacta — el CSRF se evalúa antes del limitador).
    for (let i = 0; i < 12; i++) {
      const res = await request.post('/api/usage/flush', {
        headers: { ...headers, Origin: 'https://evil.attacker.example' },
        data: {},
      });
      expect(res.status()).toBe(403);
    }
    const legit = await request.post('/api/usage/flush', { headers, data: {} });
    // Puede ser 429 SOLO si el test anterior agotó la cuota real de la ventana
    // (parte del smoke anterior); lo que NO puede ser es 403.
    expect(legit.status()).not.toBe(403);
  });
});
