# SECURITY-DESIGN.md — ADNEGOCIO-ARCH-SEC-F3-001
## Diseño de la remediación mínima del hallazgo H-03 (public.audit_events)

---

## 1. Objetivo de seguridad

Cerrar la exposición directa de `public.audit_events` a `anon`, `authenticated` y `PUBLIC`
cumpliendo el mandato §4 de la misión: mantener tabla y datos, mantener RLS habilitada,
revocar privilegios innecesarios, eliminar las políticas contradictorias, no crear políticas
permisivas de reemplazo, preservar el acceso del propietario y de los procesos privilegiados
legítimos demostrados, no alterar otros objetos ni roles.

## 2. Semántica final: superficie exclusivamente privada

| Elemento | PRE (medido) | POST (diseñado) |
|---|---|---|
| Grants `anon` | SELECT/INSERT/UPDATE/DELETE | **NINGUNO** |
| Grants `authenticated` | SELECT/INSERT/UPDATE/DELETE | **NINGUNO** |
| Grants `PUBLIC` | — (heredables) | **NINGUNO** (REVOKE defensivo) |
| Grants `postgres` (propietario) | ALL (7) + grantable | INTACTO |
| Grants `service_role` | 7 privilegios | INTACTO |
| RLS | ON | ON (formalizada en migración; nunca DISABLE) |
| FORCE RLS | false | false (sin cambios) |
| Políticas | 3 PERMISSIVE contradictorias/motas | **0** (deny-all para roles sin bypassrls) |
| Filas | 0 | 0 (cero DML en la migración) |
| Funciones/vista/secuencia/índices | — | INTACTOS |

Patrón de referencia: opción A del expediente CP-SEC-EXCHANGE-RATES-BACKUP-HARDENING-001
(migración `20261128173000`, certificada en producción), adaptada a los datos vivos medidos aquí.

## 3. Decisiones de diseño (y alternativas descartadas)

1. **REVOKE en lugar de solo ajustar RLS.** La denegación a nivel de privilegio es la barrera
   primaria: no depende de políticas ni de que RLS siga activada. Defensa en profundidad con la
   segunda barrera (RLS sin políticas = deny-all). *Descartado:* dejar grants y confiar solo en
   RLS — reintroduce la fragilidad exacta que produjo H-03 (RLS con políticas permisivas
   contradicción y superficie HTTP 200).

2. **Cero políticas (deny-all), no conversión a RESTRICTIVE.** Una política RESTRICTIVE solo
   restringe sobre políticas permisivas existentes; sin grants de tabla, cualquier política es
   superficie sin propósito. Cero políticas es el estado mínimo verificable y coincide con el
   patrón certificado del repositorio. *Descartado:* crear política RESTRICTIVE "Deny" — añade
   superficie muerta con nombre engañoso, el anti-patrón del hallazgo original.

3. **DROP de las tres políticas (incluida `audit_events_tenant_select`).** Tras la revocación,
   ninguna política puede conceder nada a anon/authenticated (RLS se evalúa después de los
   privilegios). Mantener `tenant_select` sería código muerto con riesgo de re-activación
   accidental si alguien re-granteara SELECT en el futuro. El estado final "0 políticas" es
   auditable por una sola consulta. *Descartado:* conservarla "por si acaso" — superficie
   muerta contradictoria con el objetivo de superficie mínima.

4. **FORCE RLS queda `false`** (igual que PRE). `postgres` (propietario, bypassrls=true) y
   `service_role` (bypassrls=true) conservan su canal; el respaldo semanal (pg_dump COPY como
   postgres) sigue operando. Activar `force` rompería la paridad con el patrón certificado sin
   ganar nada (los roles no-bypass ya no tienen grants).

5. **Conservación total de datos y estructura:** cero DML, cero DDL sobre columnas/índices/
   secuencia/funciones/vista. La verificación de integridad es por conteo + hash canónico
   PRE→POST (script §11g).

6. **Guard de tabla ausente** para el replay E2E (baselines futuros sin la tabla): NOTICE y
   salida limpia — ninguna operación fuera de la rama de existencia. El COMMENT documental se
   emite vía `EXECUTE` DENTRO del bloque DO (corrige de raíz el defecto de replay 42P01 que
   tuvo la migración de referencia, resuelto allí en la capa de transformación).

7. **Fail-closed dentro de la transacción:** RLS ON, cero grants residuales anon/auth/PUBLIC,
   cero políticas, filas intactas — `RAISE EXCEPTION` en caso contrario. La migración falla
   ruidosamente antes de COMMIT si el estado no queda exactamente como se diseñó.

## 4. Amenazas cubiertas (modelo)

| Amenaza | PRE | POST |
|---|---|---|
| Lectura anónima de eventos (si la tabla se poblara) | Posible (grant SELECT + USING true) | Denegada (sin privilegio de tabla) |
| Borrado anónimo/authenticated de la cadena de auditoría | Posible (grant DELETE + USING true — USING es la única verificación para DELETE) | Denegada |
| Inserción anónima de eventos falsos | Bloqueada por WITH CHECK false | Denegada (sin privilegio) |
| Fuga de hash de cadena / actor_id / tenant_id cross-store | Posible si hubiera filas | Denegada |
| Reconstrucción de superficie por deshabilitar RLS accidentalmente | Exposición completa | Capa 2: sin grants, sigue denegada |

## 5. Alcance explícito NO tocado

`idempotency_registry`, `profiles`, SEC-005 y sus triggers (frente F1+F2), migraciones
históricas, funciones SECURITY DEFINER (`log_audit_event`, `verify_audit_chain`), vista
`v_rls_tenant_backfill_audit`, secuencia e índices de la tabla, `service_role` (sin cambios
indiscriminados: sus 7 privilegios y bypassrls se verifican intactos en POST), reglas de
default privileges del schema, otros dominios y políticas.
