# Drill de restauración + DOWN — r21b (2026-12-18)

## Respaldo
- pg_dump -Fc de producción (pooler IPv4 de sesión): `costpro-prod-backup-20261218-pre-r21b.dump`
- 13.694.400 bytes · sha256 `166f0eeb9d23bf843edd1c7f8c1dfd435caa79885402125fcdd32b3c73c7f8e7`
- TOC íntegro: 239 TABLE DATA (esquemas public/auth/storage/supabase_migrations/…)

## Restauración REAL (PG 17.12 local, initdb puerto 55432)
- Errores de restauración: SOLO roles de plataforma/ACL (357 authenticated, 15 service_role, 8 costpro_transaction_adjuster, 1 costpro_snapshot_restorer, 1 vault.secrets, 1 supabase_vault) — sin efecto en datos.
- Conteos IDÉNTICOS a producción (snapshot PRE del mismo día):
  receipts 111 · transactions 1.080 · payment_transactions 1.266 · fin_entries 4.610 · fin_movements 15.467 · stores 15 · products 455 · ledger 112 filas (max_id 117)
- Par FAC-0009 byte a byte: `Tienda Pueblo:FAC-0009:active,Juan Carlos:Fac-0009:active`
- Últimas filas del ledger: 117 (`20261216120000` R-17), 116 (`20261216160000` R-12 PO), 115 (`20261215150000` M1)

## DOWN drill (sobre la instancia restaurada)
1. APLICAR el bloque de función del LOTE 2 → barrera presente (`ERR_UNAUTHORIZED_STORE` en def), LANGUAGE plpgsql.
2. DOWN (re-emisión del cuerpo previo LANGUAGE sql, documentado en la cabecera de la migración) → CREATE FUNCTION OK.
3. VERIFICACIÓN byte-exacta: barrera=0 · cálculo `v_global_operation_dates` presente · `LANGUAGE sql` · cuerpo idéntico al estado base (pg_get_functiondef).
- Recuperación: segura, cero datos. Reversión quirúrgica = re-emisión del cuerpo previo (DOWN en cabecera del archivo).
