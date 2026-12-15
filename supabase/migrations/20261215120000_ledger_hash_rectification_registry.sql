-- ============================================================================
-- Migration: 20261215120000_ledger_hash_rectification_registry.sql
-- Misión:    ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001
-- Fecha:     2026-12-15
-- ============================================================================
-- REGISTRO APPEND-ONLY DE RECTIFICACIONES DE HASH DEL LEDGER DE MIGRACIONES.
--
-- PROBLEMA (incidencia documentada 2026-12-14,
-- audit-evidence/r21-lot1-rollout-20261215/LEDGER-FILA-104-INCIDENCIA.md):
-- la fila 104 de production_migration_ledger (A1 vales 20261201120000)
-- almacena un sha256 mal transcrito en el INSERT manual inicial. El ledger es
-- SOLO-ADICIÓN (trigger ERRCODE 55006 + UNIQUE parcial por versión): la fila
-- original NO puede ni debe modificarse, pero hoy NO existe ningún mecanismo
-- oficial que permita declarar el hash correcto de una fila 'applied' sin
-- alterarla (el patrón 'rolled_back' cubre reversiones y el patrón
-- 'reconstructed_historical' cubre ejecuciones históricas reconstruidas —
-- ninguno de los dos es una rectificación de hash; reutilizarlos para otro
-- propósito está prohibido por diseño).
--
-- MECANISMO (dos tablas aditivas, relación 1:1 con la fila original):
--   · production_migration_ledger_rectification_authorizations
--     — fase AUTORIZADA: la autorización EXPRESA del propietario (§11g),
--       acotada a UNA fila del ledger (id + versión + hash original exacto).
--   · production_migration_ledger_rectifications
--     — fase APLICADA: la rectificación propiamente dicha. NO modifica la
--       fila original: referencia su id, copia el hash erróneo como evidencia
--       (stored_sha256) y declara el corregido (corrected_sha256).
--   · Fase VERIFICADA: la valida ledger-sync-check (estado MATCH_RECONCILED)
--     comprobando TODO el contrato: autorización viva + encadenamiento lineal
--     + stored == valor real de la fila + corrected == sha256 del archivo
--     canónico del repo.
--
-- INVARIANTES IMPUESTOS POR LA BASE DE DATOS (no por convención de la app):
--   I1 SOLO-ADICIÓN: triggers statement-level BEFORE UPDATE OR DELETE con
--      ERRCODE 55006 en AMBAS tablas — la evidencia no se edita ni se borra.
--   I2 Sin autorización no hay rectificación: el trigger de validación exige
--      una autorización existente cuyo alcance coincida EXACTAMENTE con
--      (fila, versión, hash original declarado).
--   I3 Sin duplicados ni ambigüedad: índice único parcial
--      (ledger_row_id) WHERE supersedes IS NULL → UNA cadena por fila;
--      índice único parcial (supersedes) WHERE supersedes IS NOT NULL →
--      cadena LINEAL (sin bifurcaciones); UNIQUE (authorization_ref) →
--      cada autorización se usa UNA sola vez (sin repetición/replay).
--   I4 La rectificación debe corresponder al archivo declarado: el trigger
--      exige que (version, file) de la rectificación sean EXACTAMENTE los de
--      la fila original referenciada, y que stored_sha256 sea EXACTAMENTE el
--      valor almacenado hoy en esa fila (no una versión idealizada).
--   I5 Sustitución append-only: una rectificación errónea NO se edita — se
--      emite una NUEVA fila con supersedes = <id de la anterior>; ambas
--      permanecen en el historial (trazabilidad completa).
--   I6 El hash corregido debe coincidir con los bytes del archivo canónico:
--      la BD no puede leer el repo, por lo que esta comprobación la impone
--      ledger-sync-check (RECONCILIATION_INVALID si no coincide) — la
--      responsabilidad última de qué fila se rectifica y con qué hash es
--      del propietario vía la autorización I2 (gobernanza §11g).
--
-- ALCANCE Y LÍMITES (documentado en el expediente de la misión):
--   · Este mecanismo rectifica ERRORES DE REGISTRO (transcripción). NO sirve
--     para reconciliar divergencias legítimas donde los BYTES APLICADOS
--     difieren del archivo actual (p. ej. filas 73/100: variantes
--     productivas documentadas) — rectificar esos casos falsificaría la
--     historia aplicada y queda fuera del contrato.
--   · NO se inserta aquí ninguna rectificación concreta (la fila 104 queda
--     expresamente SIN rectificar: su aplicación productiva exige un
--     procedimiento §11g y autorización independiente).
--
-- APLICACIÓN EN PRODUCCIÓN: SOLO con autorización expresa del propietario
-- por el canal gobernado §11g. Esta migración crea el MECANISMO; no rectifica
-- nada (0 filas de datos insertadas).
--
-- Pruebas: scripts/e2e/ledger-rectification-battery.mjs (BD E2E aislada,
-- BEGIN…ROLLBACK + fase de concurrencia) + vitest estático de contrato
-- (src/__tests__/migrations/ledger-hash-rectification-registry.test.ts) +
-- estados del comprobador (src/__tests__/ops/ledger-sync-check-states.test.ts).
--
-- Rollback: objeto de registro de auditoría append-only — NO procede su
-- reversión por migración (igual que production_migration_ledger); si el
-- propietario desaprueba el mecanismo, se documenta y gobierna, no se
-- borra evidencia.
-- ============================================================================

BEGIN;

-- ── 0) PRECOND: el ledger debe existir (esta migración depende de él) ───────
DO $precond$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public'
                   AND tablename = 'production_migration_ledger') THEN
    RAISE EXCEPTION 'LEDGER-RECT-PRECOND: production_migration_ledger no existe — el registro de rectificaciones depende de él'
      USING ERRCODE = 'P0001';
  END IF;
END $precond$;

-- ── 1) Tabla de AUTORIZACIONES (fase AUTORIZADA del ciclo) ──────────────────
CREATE TABLE IF NOT EXISTS public.production_migration_ledger_rectification_authorizations (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  authorization_ref    text        NOT NULL,
  owner_statement      text        NOT NULL,
  authorized_via       text        NOT NULL,
  target_ledger_row_id bigint      NOT NULL,
  target_version       text        NOT NULL,
  target_stored_sha256 text        NOT NULL,
  authorized_at        timestamptz NOT NULL DEFAULT now(),
  created_by           text        NOT NULL,
  notes                text
);

COMMENT ON TABLE public.production_migration_ledger_rectification_authorizations IS
  'Autorizaciones EXPRESAS del propietario (§11g) para rectificar el hash de UNA fila concreta de production_migration_ledger. SOLO-ADICIÓN (trigger 55006). RLS sin políticas: solo service_role/postgres. Cada autorización es de un solo uso (UNIQUE en la tabla de rectificaciones) y queda acotada por fila+versión+hash original exactos.';

COMMENT ON COLUMN public.production_migration_ledger_rectification_authorizations.authorization_ref IS 'Referencia inequívoca de la autorización (p. ej. RECTAUTH-<fecha>-<fila>-<n>); la tabla de rectificaciones la referencia y es UNIQUE allí (un solo uso).';
COMMENT ON COLUMN public.production_migration_ledger_rectification_authorizations.owner_statement IS 'Transcripción literal de la frase/orden del propietario que autoriza (evidencia de gobernanza §11g).';
COMMENT ON COLUMN public.production_migration_ledger_rectification_authorizations.target_ledger_row_id IS 'Fila EXACTA del ledger autorizada a rectificar (sin comodines: fail-closed).';
COMMENT ON COLUMN public.production_migration_ledger_rectification_authorizations.target_stored_sha256 IS 'Hash original (erróneo) EXACTO que el propietario autoriza a rectificar — fija la discrepancia concreta y evita reutilizar la autorización sobre otro valor.';

-- Guard de shape: si la tabla ya existía, las columnas obligatorias deben existir
DO $guard_auth$
DECLARE
  v_faltan text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public'
               AND tablename = 'production_migration_ledger_rectification_authorizations') THEN
    SELECT string_agg(c, ', ') INTO v_faltan
      FROM unnest(ARRAY['id','authorization_ref','owner_statement','authorized_via','target_ledger_row_id',
                        'target_version','target_stored_sha256','authorized_at','created_by','notes']) AS c
      WHERE NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'production_migration_ledger_rectification_authorizations'
          AND column_name = c);
    IF v_faltan IS NOT NULL THEN
      RAISE EXCEPTION 'LEDGER-RECT-GUARD: la tabla de autorizaciones existente carece de columnas obligatorias (%): revisar drift antes de re-aplicar', v_faltan;
    END IF;
  END IF;
END $guard_auth$;

CREATE UNIQUE INDEX IF NOT EXISTS rectification_authorizations_ref_uidx
  ON public.production_migration_ledger_rectification_authorizations (authorization_ref);

-- La autorización también se valida al INSERTAR: debe apuntar a una fila real
-- del ledger cuya versión y hash almacenado coincidan con lo declarado
-- (fail-closed temprano: no se puede autorizar la rectificación de un estado
-- que no existe).
CREATE OR REPLACE FUNCTION public.production_migration_rectification_auth_validate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ledger record;
  v_usada int;
BEGIN
  SELECT version, file, sha256 INTO v_ledger
    FROM public.production_migration_ledger WHERE id = NEW.target_ledger_row_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_AUTH_LEDGER_ROW_UNKNOWN: la autorización % apunta a la fila % del ledger que NO existe', NEW.authorization_ref, NEW.target_ledger_row_id
      USING ERRCODE = 'P0001';
  END IF;
  IF v_ledger.version <> NEW.target_version THEN
    RAISE EXCEPTION 'ERR_AUTH_VERSION_MISMATCH: la autorización % declara versión % pero la fila % del ledger tiene versión %', NEW.authorization_ref, NEW.target_version, NEW.target_ledger_row_id, v_ledger.version
      USING ERRCODE = 'P0001';
  END IF;
  IF v_ledger.sha256 <> NEW.target_stored_sha256 THEN
    RAISE EXCEPTION 'ERR_AUTH_STORED_HASH_MISMATCH: la autorización % declara un hash original que NO es el almacenado hoy en la fila % del ledger', NEW.authorization_ref, NEW.target_ledger_row_id
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trg_rectification_auth_validate
  ON public.production_migration_ledger_rectification_authorizations;
CREATE TRIGGER trg_rectification_auth_validate
  BEFORE INSERT ON public.production_migration_ledger_rectification_authorizations
  FOR EACH ROW
  EXECUTE FUNCTION public.production_migration_rectification_auth_validate();

-- ── 2) Tabla de RECTIFICACIONES (fase APLICADA del ciclo) ───────────────────
CREATE TABLE IF NOT EXISTS public.production_migration_ledger_rectifications (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  authorization_ref text        NOT NULL,
  ledger_row_id    bigint      NOT NULL REFERENCES public.production_migration_ledger(id),
  version          text        NOT NULL,
  file             text        NOT NULL,
  stored_sha256    text        NOT NULL,
  corrected_sha256 text        NOT NULL,
  hash_algorithm   text        NOT NULL DEFAULT 'sha256' CHECK (hash_algorithm = 'sha256'),
  reason           text        NOT NULL,
  evidence         text        NOT NULL,
  rectified_by     text        NOT NULL,
  supersedes       bigint      REFERENCES public.production_migration_ledger_rectifications(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rectifications_sha256_format CHECK (stored_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT rectifications_corrected_format CHECK (corrected_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT rectifications_corrected_differs CHECK (corrected_sha256 <> stored_sha256)
);

COMMENT ON TABLE public.production_migration_ledger_rectifications IS
  'Rectificaciones append-only del hash de filas de production_migration_ledger. La fila original NUNCA se modifica: se referencia por id con copia del hash erróneo (stored_sha256) como evidencia. UPDATE/DELETE bloqueados por trigger (55006). RLS sin políticas: solo service_role/postgres. Una cadena lineal por fila (supersedes); cada autorización se usa una vez.';

COMMENT ON COLUMN public.production_migration_ledger_rectifications.ledger_row_id IS 'Fila ORIGINAL del ledger que se rectifica (FK — la fila queda intacta).';
COMMENT ON COLUMN public.production_migration_ledger_rectifications.stored_sha256 IS 'Copia EXACTA del hash original mal registrado (evidencia del valor rectificado; el trigger exige que sea el almacenado hoy en la fila original).';
COMMENT ON COLUMN public.production_migration_ledger_rectifications.corrected_sha256 IS 'Hash corregido. La BD no puede leer el repo: ledger-sync-check exige que coincida con el sha256 de los bytes del archivo canónico (RECONCILIATION_INVALID si no).';
COMMENT ON COLUMN public.production_migration_ledger_rectifications.supersedes IS 'Id de la rectificación ANTERIOR que esta sustituye (NULL = primera de la cadena). Las sustituciones son filas NUEVAS: jamás se edita o borra la evidencia previa.';

-- Guard de shape: columnas obligatorias si la tabla ya existía
DO $guard_rect$
DECLARE
  v_faltan text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public'
               AND tablename = 'production_migration_ledger_rectifications') THEN
    SELECT string_agg(c, ', ') INTO v_faltan
      FROM unnest(ARRAY['id','authorization_ref','ledger_row_id','version','file','stored_sha256',
                        'corrected_sha256','hash_algorithm','reason','evidence','rectified_by',
                        'supersedes','created_at']) AS c
      WHERE NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'production_migration_ledger_rectifications'
          AND column_name = c);
    IF v_faltan IS NOT NULL THEN
      RAISE EXCEPTION 'LEDGER-RECT-GUARD: la tabla de rectificaciones existente carece de columnas obligatorias (%): revisar drift antes de re-aplicar', v_faltan;
    END IF;
  END IF;
END $guard_rect$;

ALTER TABLE public.production_migration_ledger_rectification_authorizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_migration_ledger_rectifications ENABLE ROW LEVEL SECURITY;

-- I3: una sola cadena por fila del ledger (una raíz) y cadena lineal (un
-- sucesor por rectificación); cada autorización se usa UNA vez.
CREATE UNIQUE INDEX IF NOT EXISTS rectifications_root_uidx
  ON public.production_migration_ledger_rectifications (ledger_row_id)
  WHERE supersedes IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS rectifications_chain_uidx
  ON public.production_migration_ledger_rectifications (supersedes)
  WHERE supersedes IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS rectifications_authorization_uidx
  ON public.production_migration_ledger_rectifications (authorization_ref);
CREATE INDEX IF NOT EXISTS rectifications_ledger_row_idx
  ON public.production_migration_ledger_rectifications (ledger_row_id);

-- ── 3) Trigger SOLO-ADICIÓN de ambas tablas (I1) ────────────────────────────
CREATE OR REPLACE FUNCTION public.production_migration_rectifications_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION '% es SOLO-ADICIÓN: % bloqueado. Una rectificación errónea se sustituye con una fila NUEVA (supersedes) que referencia la anterior; la evidencia jamás se edita ni se borra.',
    TG_TABLE_NAME, TG_OP
    USING ERRCODE = '55006';
END $function$;

DROP TRIGGER IF EXISTS trg_rectifications_append_only
  ON public.production_migration_ledger_rectifications;
CREATE TRIGGER trg_rectifications_append_only
  BEFORE UPDATE OR DELETE ON public.production_migration_ledger_rectifications
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.production_migration_rectifications_append_only();

DROP TRIGGER IF EXISTS trg_rectification_authorizations_append_only
  ON public.production_migration_ledger_rectification_authorizations;
CREATE TRIGGER trg_rectification_authorizations_append_only
  BEFORE UPDATE OR DELETE ON public.production_migration_ledger_rectification_authorizations
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.production_migration_rectifications_append_only();

-- ── 4) Trigger de VALIDACIÓN de la rectificación (I2, I4, I5) ───────────────
CREATE OR REPLACE FUNCTION public.production_migration_rectifications_validate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ledger record;
  v_auth   record;
  v_sup    bigint;
  v_raiz   int;
BEGIN
  -- (I4) La fila original existe y la rectificación declara SU versión y SU archivo
  SELECT version, file, sha256 INTO v_ledger
    FROM public.production_migration_ledger WHERE id = NEW.ledger_row_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_RECT_LEDGER_ROW_UNKNOWN: la rectificación referencia la fila % del ledger que NO existe', NEW.ledger_row_id
      USING ERRCODE = 'P0001';
  END IF;
  IF v_ledger.version <> NEW.version THEN
    RAISE EXCEPTION 'ERR_RECT_VERSION_MISMATCH: la rectificación declara versión % pero la fila % del ledger tiene versión %', NEW.version, NEW.ledger_row_id, v_ledger.version
      USING ERRCODE = 'P0001';
  END IF;
  IF v_ledger.file <> NEW.file THEN
    RAISE EXCEPTION 'ERR_RECT_FILE_MISMATCH: la rectificación declara archivo % pero la fila % del ledger declara %', NEW.file, NEW.ledger_row_id, v_ledger.file
      USING ERRCODE = 'P0001';
  END IF;

  -- (I4) El hash declarado como original es EXACTAMENTE el almacenado hoy
  IF v_ledger.sha256 <> NEW.stored_sha256 THEN
    RAISE EXCEPTION 'ERR_RECT_STORED_HASH_MISMATCH: stored_sha256 declarado NO es el almacenado hoy en la fila % del ledger (la rectificación parte del valor real, nunca de uno idealizado)', NEW.ledger_row_id
      USING ERRCODE = 'P0001';
  END IF;

  -- (I2) Autorización expresa del propietario, con alcance EXACTO
  SELECT target_ledger_row_id, target_version, target_stored_sha256 INTO v_auth
    FROM public.production_migration_ledger_rectification_authorizations
    WHERE authorization_ref = NEW.authorization_ref;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_RECT_UNAUTHORIZED: no existe la autorización % — toda rectificación requiere autorización expresa del propietario (§11g)', NEW.authorization_ref
      USING ERRCODE = 'P0001';
  END IF;
  IF v_auth.target_ledger_row_id <> NEW.ledger_row_id
     OR v_auth.target_version <> NEW.version
     OR v_auth.target_stored_sha256 <> NEW.stored_sha256 THEN
    RAISE EXCEPTION 'ERR_RECT_AUTH_SCOPE: la autorización % no cubre exactamente esta rectificación (fila/versión/hash original difieren del alcance autorizado)', NEW.authorization_ref
      USING ERRCODE = 'P0001';
  END IF;

  -- (I5) Sustitución: misma fila del ledger y sin raíz previa si es primera
  IF NEW.supersedes IS NOT NULL THEN
    SELECT ledger_row_id INTO v_sup
      FROM public.production_migration_ledger_rectifications WHERE id = NEW.supersedes;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_RECT_SUPERSEDES_UNKNOWN: la rectificación que se sustituye (id %) NO existe', NEW.supersedes
        USING ERRCODE = 'P0001';
    END IF;
    IF v_sup <> NEW.ledger_row_id THEN
      RAISE EXCEPTION 'ERR_RECT_SUPERSEDES_CROSS_ROW: no se puede sustituir una rectificación de OTRA fila del ledger (id % ↔ fila %)', NEW.supersedes, NEW.ledger_row_id
        USING ERRCODE = 'P0001';
    END IF;
  ELSE
    SELECT count(*) INTO v_raiz
      FROM public.production_migration_ledger_rectifications
      WHERE ledger_row_id = NEW.ledger_row_id AND supersedes IS NULL;
    IF v_raiz > 0 THEN
      RAISE EXCEPTION 'ERR_RECT_DUPLICATE_ROOT: ya existe una rectificación para la fila % — una rectificación errónea se sustituye (supersedes), nunca se duplica', NEW.ledger_row_id
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trg_rectifications_validate
  ON public.production_migration_ledger_rectifications;
CREATE TRIGGER trg_rectifications_validate
  BEFORE INSERT ON public.production_migration_ledger_rectifications
  FOR EACH ROW
  EXECUTE FUNCTION public.production_migration_rectifications_validate();

-- ── 5) Fail-closed: verificación posterior ──────────────────────────────────
DO $verify$
DECLARE
  v_trigs int;
  v_tablas int;
BEGIN
  SELECT count(*) INTO v_trigs FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_proc p ON p.oid = t.tgfoid
   WHERE c.relname IN ('production_migration_ledger_rectifications',
                       'production_migration_ledger_rectification_authorizations')
     AND p.proname IN ('production_migration_rectifications_append_only',
                       'production_migration_rectifications_validate',
                       'production_migration_rectification_auth_validate')
     AND NOT t.tgisinternal;
  IF v_trigs <> 4 THEN
    RAISE EXCEPTION 'LEDGER-RECT-VERIFY: esperados 4 triggers (2 append-only + 1 validate de rectificación + 1 validate de autorización), encontrados %', v_trigs
      USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO v_tablas FROM pg_class
   WHERE relname IN ('production_migration_ledger_rectifications',
                     'production_migration_ledger_rectification_authorizations')
     AND relrowsecurity;
  IF v_tablas <> 2 THEN
    RAISE EXCEPTION 'LEDGER-RECT-VERIFY: esperadas 2 tablas con RLS habilitado, encontradas %', v_tablas
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public'
                   AND indexname='rectifications_root_uidx')
     OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public'
                   AND indexname='rectifications_chain_uidx')
     OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public'
                   AND indexname='rectifications_authorization_uidx') THEN
    RAISE EXCEPTION 'LEDGER-RECT-VERIFY: faltan índices únicos de cadena/raíz/autorización'
      USING ERRCODE = 'P0001';
  END IF;
END $verify$;

COMMIT;
