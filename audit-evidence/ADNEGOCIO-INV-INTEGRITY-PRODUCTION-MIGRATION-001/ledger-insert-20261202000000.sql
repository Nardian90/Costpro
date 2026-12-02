INSERT INTO public.production_migration_ledger
   (version, file, sha256, mechanism, evidence, applied_by, status, notes)
SELECT
   '20261202000000',
   'supabase/migrations/20261202000000_recep_gw_sync_product_stock_tiebreak.sql',
   '94902f69f2e37000a7a17b9f737e52741b59e91ddbe89a87058fd5bf11b8eeea',
   'owner_authorized_management_api (§11g)',
   'audit-evidence/ADNEGOCIO-INV-INTEGRITY-PRODUCTION-MIGRATION-001/',
   'owner',
   'applied',
   'Fix de integridad sync_product_stock (NEW.balance_after). Aplicada UNA vez por canal gobernado §11g con doble flag CP-INFRA-019; prevalidación ADNEGOCIO-INV-INTEGRITY-PRODUCTION-PREFLIGHT-001.'
WHERE NOT EXISTS (
   SELECT 1 FROM public.production_migration_ledger WHERE version = '20261202000000'
);
