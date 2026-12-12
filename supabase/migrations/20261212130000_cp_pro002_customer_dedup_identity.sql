-- ══════════════════════════════════════════════════════════════════
-- R-16 (PRO-002) — IDENTIDAD DE CLIENTE LOCAL POR TIENDA (CI canónico)
-- CICLO-DIARIO-RISK-LOOP · 2026-12-12 · riesgo R-16 del registro
-- docs/quality/business-rules/RISK-REGISTER.md
-- ══════════════════════════════════════════════════════════════════
-- Hallazgo (evidencia del registro): `customers` nació sin UNIQUE
--   (20260726000002:26-28 — índices idx_customers_store y
--   idx_customers_store_name NO únicos) y el alta no hace dedup
--   (src/app/api/customers/route.ts POST inserta directo). Cualquier
--   clic duplicado crea un cliente gemelo: historial de compras,
--   crédito y reportes por cliente se parten en dos identidades.
--
-- Escritores de `customers` hoy (estándar §7, cubiertos por diseño):
--   · POST /api/customers (ruta legacy local) → pre-check amigable en
--     servidor (ERR_CUSTOMER_DUPLICATE 409) en este PR + última línea:
--     el índice único (carreras y variantes incluidas).
--   · Clasificador Maestro (20261105130100): las filas vinculadas al
--     catálogo llevan master_party_id y se insertan SIN ci (insert en
--     la rama connect) → FUERA del índice parcial; su dedup propio es
--     v_already_c por (master_party_id, store) + consolidación R-15.
--     El alta 100% local de tienda no conectada (misma migración) cae
--     bajo el índice — correcto: es el mismo vector de duplicación.
--   · create_sale_v2 (POS-001, superficie CRÍTICA certificada) NO
--     inserta clientes → intacta; esta migración NO re-emite ninguna
--     función existente.
--
-- Diseño conservador (espejo de R-07/PUR-002):
--   · Clave dura = CI normalizado (upper(btrim)) POR TIENDA, solo para
--     filas LOCALES (master_party_id IS NULL) y activas. El duplicado
--     por documento de identidad se bloquea en la CAPA DE DATOS: cubre
--     todos los writers presentes y futuros, carreras incluidas.
--   · Homónimos reales SIN ci siguen siendo legítimos (no hay UNIQUE
--     por nombre: dos «José Pérez» distintos son personas distintas);
--     el nombre normalizado (trim → colapso de espacios → mayúsculas)
--     queda indexado NO-único para el pre-check semántico de la ruta
--     (nombre + teléfono/ci coincidentes → 409 amigable).
--   · NO pliega acentos (unaccent no garantizado; cambio de semántica,
--     no de higiene) ni puntuación — misma política que R-07.
--   · Filas inactivas (is_active = false) no bloquean re-crear la misma
--     ci (soft-delete no es identidad viva; ver R-17 para su higiene).
--
-- SEGURIDAD: idempotente (IF NOT EXISTS / CREATE OR REPLACE).
--   Fail-closed: si existieran duplicados de ci bajo la clave, la
--   migración ABORTA con ERR_CUSTOMER_DUPLICATE y lista ejemplos
--   accionables — NO silencia conflictos ni borra filas.
-- DATOS: esta migración NO inserta, actualiza ni borra filas.
-- DOWN (comentado; sin autodestrucción en el apply):
--   DROP INDEX IF EXISTS public.idx_customers_store_ci_local;
--   DROP INDEX IF EXISTS public.idx_customers_store_name_norm_active;
--   DROP FUNCTION IF EXISTS public.normalize_customer_ci(text);
--   DROP FUNCTION IF EXISTS public.normalize_customer_name(text);
-- ══════════════════════════════════════════════════════════════════

-- ── 1) Funciones de clave canónica (IMMUTABLE para índices) ──────────
CREATE OR REPLACE FUNCTION public.normalize_customer_ci(txt text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $func$
  SELECT upper(btrim(COALESCE(txt, '')));
$func$;

CREATE OR REPLACE FUNCTION public.normalize_customer_name(txt text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $func$
  SELECT upper(regexp_replace(btrim(COALESCE(txt, '')), '\s+', ' ', 'g'));
$func$;

COMMENT ON FUNCTION public.normalize_customer_ci(text) IS
  'R-16 (PRO-002): clave canónica de documento de identidad de cliente (trim → mayúsculas). IMMUTABLE: usada por idx_customers_store_ci_local.';
COMMENT ON FUNCTION public.normalize_customer_name(text) IS
  'R-16 (PRO-002): clave de búsqueda de nombre de cliente (trim → colapso de espacios internos → mayúsculas). NO única: los homónimos sin ci son legítimos; soporta el pre-check semántico de /api/customers.';

-- ── 2) Guard fail-closed: abortar si ya hay duplicados de ci local ───
DO $guard$
DECLARE
  v_conflicts int;
  v_samples text;
BEGIN
  SELECT count(*) INTO v_conflicts
  FROM (
    SELECT store_id, public.normalize_customer_ci(ci) AS k
    FROM public.customers
    WHERE ci IS NOT NULL AND btrim(ci) <> ''
      AND master_party_id IS NULL
      AND is_active = true
    GROUP BY store_id, public.normalize_customer_ci(ci)
    HAVING count(*) > 1
  ) c;

  IF v_conflicts > 0 THEN
    SELECT string_agg(
      format('store=%s ci=%s filas=%s ids=%s',
             store_id, k, cnt,
             (SELECT string_agg(id::text, ', ' ORDER BY created_at)
              FROM public.customers c2
              WHERE c2.store_id = c.store_id
                AND c2.ci IS NOT NULL AND btrim(c2.ci) <> ''
                AND c2.master_party_id IS NULL
                AND c2.is_active = true
                AND public.normalize_customer_ci(c2.ci) = c.k
              LIMIT 6)),
      ' | '
    ) INTO v_samples
    FROM (
      SELECT store_id, public.normalize_customer_ci(ci) AS k, count(*) AS cnt
      FROM public.customers
      WHERE ci IS NOT NULL AND btrim(ci) <> ''
        AND master_party_id IS NULL
        AND is_active = true
      GROUP BY store_id, public.normalize_customer_ci(ci)
      HAVING count(*) > 1
      ORDER BY cnt DESC
      LIMIT 5
    ) c;

    RAISE EXCEPTION 'ERR_CUSTOMER_DUPLICATE: % grupo(s) de clientes locales activos colisionan por ci normalizada; resolver (unificar/anular) ANTES de re-aplicar. Ejemplos: %',
      v_conflicts, COALESCE(v_samples, '(sin detalle)');
  END IF;
END
$guard$;

-- ── 3) Identidad dura en la capa de datos (todos los writers) ────────
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_store_ci_local
  ON public.customers (store_id, public.normalize_customer_ci(ci))
  WHERE ci IS NOT NULL AND btrim(ci) <> ''
    AND master_party_id IS NULL
    AND is_active = true;

COMMENT ON INDEX public.idx_customers_store_ci_local IS
  'R-16 (PRO-002): unicidad de documento de identidad (ci normalizada) por tienda, solo clientes LOCALES (master_party_id IS NULL) y activos. Las filas vinculadas al clasificador (con master_party_id, sin ci) y las inactivas quedan fuera; su dedup es propio (v_already_c + consolidación R-15). Complementa el pre-check amigable ERR_CUSTOMER_DUPLICATE de POST /api/customers (409), que sigue siendo la primera línea.';

-- ── 4) Índice NO único de nombre normalizado (pre-check de ruta) ─────
CREATE INDEX IF NOT EXISTS idx_customers_store_name_norm_active
  ON public.customers (store_id, public.normalize_customer_name(name))
  WHERE is_active = true;

COMMENT ON INDEX public.idx_customers_store_name_norm_active IS
  'R-16 (PRO-002): acelerador del pre-check de dedup por nombre normalizado en /api/customers. NO impone unicidad: homónimos sin ci son legítimos.';
