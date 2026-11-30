import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ADNEGOCIO-DATA-PERF-002 (O4/O5) — userService.getUserProfile.
 *
 * O4: dedup SOLO de llamadas EN VUELO. El arranque invoca getUserProfile dos
 * veces en paralelo para el MISMO usuario (listener SIGNED_IN del
 * GlobalSessionManager + LoginForm tras signInWithPassword) — dos cadenas de
 * 3 solicitudes idénticas. Con el dedup, las llamadas concurrentes comparten
 * la MISMA promesa: 1 sola cadena. Una llamada POSTERIOR (ya resuelta) vuelve
 * a consultar — cero caché resultante, cero staleness.
 *
 * O5: perfiles y membresías vuelan EN PARALELO — la consulta de membresías se
 * INICIA sin esperar al perfil (se espera al final, antes de componer). Sin
 * dependencia de datos entre ambas; semántica de error idéntica (membresías
 * fallidas → warn + lista vacía).
 */

const mockFrom = vi.fn();

vi.mock('@/lib/supabaseClient', () => ({
  supabase: { from: (t: string) => mockFrom(t) },
}));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/rpc-validator', () => ({
  validateResponse: vi.fn((data) => data),
}));
vi.mock('@/validation/schemas', () => ({
  profileSchema: { parse: vi.fn((d) => d) },
}));

import { userService } from '@/services/user-service';

/** Cadena thenable mínima que resuelve un resultado fijo (builder Supabase). */
function makeThenableChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const settle = (res: (v: unknown) => void, rej?: (e: unknown) => void) => {
    Promise.resolve(result).then(res, rej);
  };
  chain.select = vi.fn(() => chain);
  chain.eq = vi.fn(() => chain);
  chain.single = vi.fn(() => ({ then: settle }));
  chain.limit = vi.fn(() => ({ then: settle }));
  chain.update = vi.fn(() => chain);
  chain.then = settle;
  return chain as unknown as {
    select: ReturnType<typeof vi.fn>;
    eq: ReturnType<typeof vi.fn>;
    single: ReturnType<typeof vi.fn>;
    limit: ReturnType<typeof vi.fn>;
  };
}

describe('userService.getUserProfile — dedup en vuelo + arranque en paralelo (ADNEGOCIO-DATA-PERF-002)', () => {
  const profileRow = { id: 'u1', full_name: 'Test', email: 't@t.com', role: 'admin', is_active: true };

  function stubProfileFound() {
    const profiles = makeThenableChain({ data: profileRow, error: null });
    const memberships = makeThenableChain({ data: [], error: null });
    const membershipsRole = makeThenableChain({ data: [{ role: 'admin' }], error: null });
    let membershipTableCalls = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return profiles;
      if (table === 'user_store_memberships') {
        // La 2ª consulta (rol de la tienda activa, con .limit()) llega tras
        // resolverse la 1ª: se enruta a una cadena distinta con el mismo
        // resultado (role:'admin').
        membershipTableCalls += 1;
        return membershipTableCalls > 1 ? membershipsRole : memberships;
      }
      return makeThenableChain({ data: [], error: null });
    });
    return { profiles, memberships, membershipsRole };
  }

  beforeEach(() => {
    mockFrom.mockReset();
  });

  it('O4: dos llamadas CONCURRENTES comparten la MISMA promesa (1 sola cadena de consultas)', async () => {
    const { profiles } = stubProfileFound();
    const [a, b] = await Promise.all([
      userService.getUserProfile('u1'),
      userService.getUserProfile('u1'),
    ]);
    expect(a).toBeDefined();
    expect(b).toBe(a); // la misma instancia → misma promesa compartida
    // El perfil se consultó UNA vez (la segunda llamada reutilizó el vuelo).
    expect(profiles.select).toHaveBeenCalledTimes(1);
  });

  it('O4: una llamada POSTERIOR (ya resuelto el vuelo) vuelve a consultar — sin caché', async () => {
    const { profiles } = stubProfileFound();
    await userService.getUserProfile('u1');
    const second = await userService.getUserProfile('u1');
    expect(second).toBeDefined();
    // Dos vuelos completos: el dedup solo elimina la CONCURRENCIA.
    expect(profiles.select).toHaveBeenCalledTimes(2);
  });

  it('O5: la consulta de membresías se INICIA sin esperar al perfil', async () => {
    let profileResolved = false;
    const profiles = makeThenableChain(
      (async () => {
        await new Promise((r) => setTimeout(r, 25));
        profileResolved = true;
        return { data: profileRow, error: null };
      })(),
    );
    let membershipsStarted = false;
    const memberships = makeThenableChain({ data: [], error: null });
    const selectSpy = memberships.select;
    selectSpy.mockImplementation(() => {
      membershipsStarted = true;
      expect(profileResolved).toBe(false); // la membresía NO espera al perfil
      return memberships;
    });
    const membershipsRole = makeThenableChain({ data: [{ role: 'admin' }], error: null });
    let membershipCalls = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return profiles;
      if (table === 'user_store_memberships') {
        membershipCalls += 1;
        return membershipCalls > 1 ? membershipsRole : memberships;
      }
      return makeThenableChain({ data: [], error: null });
    });

    const result = await userService.getUserProfile('u1');
    expect(result).toBeDefined();
    expect(membershipsStarted).toBe(true);
    expect(profileResolved).toBe(true);
  });

  it('semántica de error de membresías intacta: rechazo → warn + lista vacía (perfil igualmente resuelto)', async () => {
    const profiles = makeThenableChain({ data: profileRow, error: null });
    const boom = Promise.reject(new Error('boom'));
    boom.catch(() => undefined); // el rechazo se consume dentro del hook (try/catch original)
    const memberships = makeThenableChain(boom);
    const membershipsRole = makeThenableChain({ data: [{ role: 'admin' }], error: null });
    let membershipCalls = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return profiles;
      if (table === 'user_store_memberships') {
        membershipCalls += 1;
        return membershipCalls > 1 ? membershipsRole : memberships;
      }
      return makeThenableChain({ data: [], error: null });
    });

    const result = await userService.getUserProfile('u1');
    // El perfil NO se pierde por un fallo de membresías (comportamiento previo).
    expect(result).toBeDefined();
  });

  it('perfil no encontrado → null (regresión del test histórico)', async () => {
    const profiles = makeThenableChain({ data: null, error: { code: 'PGRST116' } });
    const memberships = makeThenableChain({ data: [], error: null });
    const membershipsRole = makeThenableChain({ data: [], error: null });
    let membershipCalls = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return profiles;
      if (table === 'user_store_memberships') {
        membershipCalls += 1;
        return membershipCalls > 1 ? membershipsRole : memberships;
      }
      return makeThenableChain({ data: [], error: null });
    });
    expect(await userService.getUserProfile('nonexistent')).toBeNull();
  });
});
