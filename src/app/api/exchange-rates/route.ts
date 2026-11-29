import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { getOperativeDate, addDaysToDateString, byOperativeDateFirstThenFreshness } from '@/lib/operative-date';
import {
  INFORMAL_ACTIVE_SOURCES,
  ALL_INFORMAL_SOURCES,
  isActiveInformalSource,
  isHistoricalInformalSource,
} from '@/lib/exchange-sources';

/**
 * IC-AUDIT: API para gestión de tasas de cambio con segmentos BCC.
 *
 * GET /api/exchange-rates — devuelve tasas con filtros opcionales:
 *   ?currency=USD&source=BCC&segment=3&days=90
 *
 * Fuentes soportadas (IC-DIVIZA-003, 2026-10-26 — listas DISTINTAS para
 * activas y históricas, ver src/lib/exchange-sources.ts):
 *   - source=BCC           → tasa oficial por segmento (1/2/3).
 *   - source=Diviza        → tasa informal ACTIVA (cubadivisas.com).
 *   - source=informal      → pseudo-fuente: la informal ACTIVA (Diviza) +
 *                            resolución server-side de la vigente.
 *   - source=elToque       → ARCHIVO HISTÓRICO explícito (serie congelada
 *                            2025-12-25 → 2026-07-28): filas íntegras con
 *                            su procedencia, SIN virtuales ni vigencia.
 *   - (sin source)         → BCC + Diviza (activas). elToque NO se incluye.
 *
 * IC-UX-HISTORY-004 (2026-10-26) — consulta de la serie informal UNIFICADA
 * para la pestaña «Histórico» (misión §4, la consulta histórica y la
 * selección de la vigente son responsabilidades DISTINTAS):
 *   - source=informal-all  → pseudo-fuente: TODAS las informales (activas +
 *                            históricas: Diviza + elToque) con su
 *                            procedencia intacta. Sin virtuales de fuentes
 *                            históricas, sin informal_latest.
 *   - source=all           → BCC + TODAS las informales (activas +
 *                            históricas). Es la consulta del Histórico:
 *                            serie completa con procedencia.
 *   - days=all             → SIN límite de días: todo el rango realmente
 *                            disponible en la base de datos (misión §4
 *                            «Rango y presentación»: no truncar a 7/30/90
 *                            sin pedirlo el usuario). La respuesta expone
 *                            oldest_rate_date / newest_rate_date para que
 *                            el cliente pueda informar el rango servido.
 *
 * ElToque está EXCLUÍDA EXPRESAMENTE (misión IC-DIVIZA-003 §1) de: la
 * selección de la vigente (informal_latest), el carry-forward (ninguna fila
 * virtual de una fuente histórica), el conteo de arrastres y la respuesta por
 * defecto. Su histórico se conserva íntegro y solo se sirve bajo demanda
 * explícita, sin re-fechar ni re-atribuir (§3).
 *
 * El carry-forward virtual se aplica SOLO a fuentes activas: si la fecha
 * operativa no tiene tasa de BCC o Diviza, se arrastra su último valor real
 * con capture_method='carry_forward' y original_rate_date para que la UI
 * muestre la antigüedad.
 *
 * IC-DIVIZA-002 (2026-10-26):
 *   - La fecha de vigencia es la FECHA OPERATIVA (civil de Cuba,
 *     America/Havana) — no la fecha UTC (misión §3). Se expone como
 *     `operative_date` para que cliente y servidor compartan UNA regla.
 *   - Las filas virtuales carry-forward CONSERVAN el captured_at ORIGINAL
 *     (antes se fabricaba «ahora» y la fila virtual de una fuente muerta
 *     desplazaba a la captura real de Diviza en los ordenamientos por
 *     frescura de la vista — caso de aceptación 6 de la misión).
 *   - informal_latest resuelve la vigente EXCLUYENDO filas virtuales: la
 *     regla inequívoca es «el registro REAL más reciente por (rate_date
 *     DESC, captured_at DESC)», idéntica a la que aplica la vista.
 */

const CURRENCIES = ['USD', 'EUR', 'MLC']; // MLC no está en BCC API, solo informal
// Listas de fuentes: ver src/lib/exchange-sources.ts (IC-DIVIZA-003).
// ACTIVAS: ['Diviza'] — únicas con derecho a vigencia/carry-forward.
// HISTÓRICAS: ['elToque'] — archivo; jamás alimentan la tasa vigente.

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const { createClient } = await import('@supabase/supabase-js');
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return NextResponse.json({ error: 'CONFIG_ERROR' }, { status: 500 });
    const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

    // Parse query params
    const { searchParams } = new URL(req.url);
    const currency = searchParams.get('currency');
    const sourceParam = searchParams.get('source');
    const segment = searchParams.get('segment') || '3'; // Default: segmento 3 (MIPYMES)
    // IC-UX-HISTORY-004: days=all → SIN corte de fecha (todo el histórico
    // disponible; misión §4: nunca truncar el rango silenciosamente).
    const daysParam = searchParams.get('days');
    const daysIsAll = daysParam === 'all';
    const days = parseInt(daysParam || '90');

    // Resolución de fuentes a consultar (IC-DIVIZA-003 §1).
    // 'informal' = pseudo-fuente: SOLO la informal ACTIVA (Diviza); la
    // vigente se resuelve server-side (informal_latest) con la MISMA regla
    // de la vista. 'elToque' solo entra si se pide EXPLÍCITAMENTE (archivo).
    // IC-UX-HISTORY-004: 'informal-all' = todas las informales (activas +
    // históricas — serie unificada); 'all' = BCC + todas las informales
    // (consulta del Histórico). NINGUNA de las dos resuelve informal_latest:
    // la selección de la vigente es responsabilidad de source=informal.
    const sources: string[] = sourceParam
      ? sourceParam === 'informal'
        ? [...INFORMAL_ACTIVE_SOURCES]
        : sourceParam === 'informal-all'
          ? [...ALL_INFORMAL_SOURCES]
          : sourceParam === 'all'
            ? ['BCC', ...ALL_INFORMAL_SOURCES]
            : [sourceParam]
      : ['BCC', ...INFORMAL_ACTIVE_SOURCES];

    let query = admin.from('exchange_rates').select('*').eq('segment', segment);

    if (currency) query = query.eq('currency', currency);
    // BCC consulta por segmento; las informales siempre son segmento '3'.
    if (sources.length === 1) {
      query = query.eq('source', sources[0]);
    } else {
      query = query.in('source', sources);
    }

    // Filtro por fecha (últimos N días) — anclado a la FECHA OPERATIVA
    // (civil de Cuba): la ventana de vigencia es cubana, no UTC.
    // days=all NO aplica corte: se sirve TODO el histórico disponible.
    const operativeDate = getOperativeDate();
    if (!daysIsAll) {
      const cutoff = addDaysToDateString(operativeDate, -days);
      query = query.gte('rate_date', cutoff);
    }

    query = query.order('rate_date', { ascending: true });

    // CP-FX-UX-REDESIGN-002 (2026-11-29) — CORRECCIÓN DE CAUSA RAÍZ:
    // PostgREST limita CADA respuesta a 1000 filas (db-max-rows del proyecto
    // Supabase; verificado en producción: content-range 0-999/1075 incluso
    // pidiendo limit=2000). El listado ASC sin límite explícito devolvía las
    // 1000 filas MÁS ANTIGUAS y truncaba silenciosamente las más recientes:
    // con 1075 filas reales, la gráfica del Histórico terminaba en la fila
    // #1000 (2026-11-13 · Diviza · 910 CUP) en lugar del último dato real
    // (2026-11-28 · Diviza · 980 CUP). Fix: recuperación PAGINADA por páginas
    // de 1000 filas (offset) hasta agotar el conjunto, con tope de seguridad.
    // Las peticiones pequeñas (days=90 ≈ 450 filas) completan en UNA página:
    // cero costo adicional; days=all (archivo completo) necesita 2+ páginas.
    const PAGE_SIZE = 1000;
    const MAX_PAGES = 10; // 10 000 filas — tope de seguridad del conjunto servido
    let data: any[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const { data: pageData, error: pageError } = await query.range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
      if (pageError) {
        return NextResponse.json({ error: pageError.message }, { status: 500 });
      }
      if (!pageData || pageData.length === 0) break;
      data = data.concat(pageData);
      if (pageData.length < PAGE_SIZE) break; // última página parcial → conjunto completo
    }

    // FIX-CARRY-FORWARD (solo fuentes ACTIVAS): si la fecha operativa no
    // tiene tasa para alguna combinación source/currency/segment de una
    // fuente ACTIVA (BCC/Diviza), buscar el último valor disponible y crear
    // un registro virtual carry-forward para que la UI no muestre brincos.
    // La fila virtual CONSERVA el captured_at original: su frescura es la del
    // dato real del que deriva (jamás «ahora») — así no desplaza a capturas
    // reales más frescas en los ordenamientos por captured_at.
    //
    // IC-DIVIZA-003 §1/§2: una fuente HISTÓRICA (elToque) JAMÁS genera
    // arrastres — ni virtuales ni conteo: una fuente muerta no «se arrastrará
    // hasta que el servicio se restablezca» porque no hay servicio que
    // restablecer. Sus filas se devuelven solo si se pidieron explícitamente.
    const currencies = currency ? [currency] : CURRENCIES;
    const segments = [segment];

    const carryForwardRecords: any[] = [];

    for (const src of sources) {
      // Archivo histórico: excluido EXPRESAMENTE del mecanismo de
      // carry-forward y del conteo de arrastres (misión §2).
      if (isHistoricalInformalSource(src)) continue;
      for (const cur of currencies) {
        for (const seg of segments) {
          // Verificar si ya existe un registro para la fecha operativa
          const hasOperative = data?.some(
            (r: any) => r.rate_date === operativeDate && r.source === src && r.currency === cur && r.segment === seg
          );

          if (!hasOperative) {
            // Buscar el último valor real disponible ANTES de (o en) la
            // fecha operativa. Las filas con rate_date FUTURO (legado del bug
            // UTC anterior a IC-DIVIZA-002) no se arrastran hacia atrás: se
            // devuelven como filas reales tal cual, sin duplicar el punto.
            // CP-FX-001: la base del arrastre es SOLO una OBSERVACIÓN REAL
            // (capture_method='real') — una fila ESTIMADA (reconstrucción
            // estadística) jamás se arrastra como si fuera observación del
            // mercado (misión §4.3: «arrastre del último valor OBSERVADO»).
            const lastReal = data
              ?.filter(
                (r: any) =>
                  r.source === src &&
                  r.currency === cur &&
                  r.segment === seg &&
                  r.rate_date <= operativeDate &&
                  r.capture_method === 'real'
              )
              .sort((a: any, b: any) => {
                if (a.rate_date !== b.rate_date) return b.rate_date.localeCompare(a.rate_date);
                return (b.captured_at || '').localeCompare(a.captured_at || '');
              })[0];

            if (lastReal) {
              // Crear registro carry-forward virtual — captured_at ORIGINAL
              // conservado (frescura del dato real, no del momento de consulta).
              carryForwardRecords.push({
                ...lastReal,
                rate_date: operativeDate,
                capture_method: 'carry_forward',
                original_rate_date: lastReal.rate_date,
                id: `cf-${lastReal.id}`,
              });
            }
          }
        }
      }
    }

    // Combinar datos reales + carry-forward
    let allRates = [...(data || []), ...carryForwardRecords].sort(
      (a: any, b: any) => a.rate_date.localeCompare(b.rate_date)
    );

    // IC-DIVIZA-003 §1 (exclusión EXPRESA, defensa en profundidad): salvo
    // consulta explícita del archivo (source=elToque), las filas históricas
    // de elToque se EXCLUYEN de la respuesta — no participan en la tasa
    // vigente, la brecha, los indicadores ni los simuladores que el cliente
    // calcula a partir de esta respuesta. El filtro del query (.in) ya las
    // excluye en la BD; esto garantiza que NINGÚN consumidor las reciba.
    const wantsHistoricalArchive = sources.some(s => isHistoricalInformalSource(s));
    if (!wantsHistoricalArchive) {
      allRates = allRates.filter((r: any) => !isHistoricalInformalSource(r.source));
    }

    // Pseudo-fuente 'informal': además de devolver las filas del proveedor
    // informal ACTIVO, se resuelve explícitamente la vigente para que el
    // consumidor no tenga que duplicar la regla.
    //
    // REGLA (IC-DIVIZA-002 §5 + IC-DIVIZA-003 §1): la vigente = el registro
    // REAL más reciente de una fuente ACTIVA (Diviza), PRIORIZANDO la fecha
    // operativa y luego la frescura de la captura (rate_date DESC,
    // captured_at DESC). Las filas virtuales quedan EXCLUIDAS y las de
    // fuentes históricas (elToque) JAMÁS compiten — una fuente muerta no
    // puede desplazar a la captura real del proveedor activo. Las filas
    // FUTURAS legado del bug UTC tampoco ganan a la fila de la fecha
    // operativa. Misma regla exacta en la vista.
    let informalLatest: Record<string, any> | undefined;
    if (sourceParam === 'informal' && currency) {
      const informalRows = allRates
        .filter(
          (r: any) =>
            isActiveInformalSource(r.source) &&
            r.currency === currency &&
            // CP-FX-001: la vigente es SIEMPRE una OBSERVACIÓN REAL del
            // proveedor activo. Las reconstrucciones estadísticas
            // (capture_method='estimated', importadas para continuidad
            // histórica) y las virtuales ('carry_forward') quedan excluidas:
            // una estimación jamás se presenta como tasa actual del mercado.
            r.capture_method === 'real',
        )
        .sort(byOperativeDateFirstThenFreshness(operativeDate));
      const latest = informalRows[0];
      if (latest) {
        informalLatest = {
          rate: latest.rate,
          rate_date: latest.rate_date,
          source: latest.source,
          capture_method: latest.capture_method,
          captured_at: latest.captured_at,
          source_updated_at: latest.source_updated_at ?? null,
        };
      }
    }

    // IC-UX-HISTORY-004 §4 «Rango y presentación»: metadatos del rango
    // realmente servido (sobre filas REALES, sin virtuales) y de las fuentes
    // informales presentes en la respuesta — el cliente los usa para informar
    // la cobertura del histórico sin fingir continuidad. Con days=all el
    // rango es TODO el disponible en la base de datos.
    const realRows = (allRates as any[]).filter((r: any) => r.capture_method !== 'carry_forward');
    const sortedReal = [...realRows].sort((a: any, b: any) => a.rate_date.localeCompare(b.rate_date));
    const informalSourcesInResponse = [
      ...new Set(realRows.map((r: any) => r.source).filter((s: string) => s !== 'BCC')),
    ].sort();

    return NextResponse.json({
      rates: allRates,
      count: allRates.length,
      sources_queried: sources,
      // Fecha operativa (civil de Cuba) que gobierna vigencia y carry-forward.
      // El cliente la usa como única fuente de verdad para etiquetas de
      // antigüedad (misión §3: sin divergencias cliente/servidor).
      operative_date: operativeDate,
      informal_latest: informalLatest,
      // Arrastres SOLO de fuentes activas (IC-DIVIZA-003 §2): representan
      // exclusivamente las fuentes que corresponde informar como vigentes
      // (BCC/Diviza). Una fuente histórica jamás aparece aquí.
      carry_forward_count: carryForwardRecords.length,
      carry_forward_dates: carryForwardRecords.map((r: any) => ({
        source: r.source,
        currency: r.currency,
        original_date: r.original_rate_date,
      })),
      // IC-UX-HISTORY-004: rango servido (filas reales) y procedencia
      // informal presente en la respuesta.
      oldest_rate_date: sortedReal.length > 0 ? sortedReal[0].rate_date : null,
      newest_rate_date: sortedReal.length > 0 ? sortedReal[sortedReal.length - 1].rate_date : null,
      informal_sources_included: informalSourcesInResponse,
    });
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unknown' }, { status: 500 });
  }
}

/**
 * FIX M7: POST eliminado — era duplicado del cron route.
 *
 * Para captura manual (admin), usar:
 *   POST /api/exchange-rates/refresh?days=7        → BCC + informal (Diviza)
 *   POST /api/exchange-rates/scrape-diviza         → informal puntual (Diviza)
 *
 * El GET sigue disponible para consulta de tasas con filtros.
 */
export const GET = withAuth(getHandler);

export const POST = async () =>
  NextResponse.json(
    {
      error: 'Endpoint deprecado — usa POST /api/exchange-rates/refresh?days=7',
      deprecated: true,
      replacement: '/api/exchange-rates/refresh',
    },
    { status: 410 },
  );
