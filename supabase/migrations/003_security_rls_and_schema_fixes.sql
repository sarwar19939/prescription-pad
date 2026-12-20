-- ============================================================================
-- MedRecord — 003_security_rls_and_schema_fixes.sql
-- Hardens multi-tenant RLS, fixes unique constraints, and locks plan escalation.
-- ============================================================================

-- 1. Enforce tenants.id = tenants.tenant_id so PK and FK identity can never diverge
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'tenants_id_matches_tenant_id'
  ) then
    alter table tenants add constraint tenants_id_matches_tenant_id check (id = tenant_id);
  end if;
end $$;

-- 2. Replace user_metadata.tenant_id RLS bypass with strict auth.uid() = tenant_id
--    (user_metadata is writable by the end user; auth.uid() is server-signed and immutable)
drop policy if exists tenant_read on tenants;
drop policy if exists tenant_insert on tenants;
drop policy if exists tenant_update on tenants;
drop policy if exists tenant_delete on tenants;
drop policy if exists tenants_select_own on tenants;
drop policy if exists tenants_insert_own on tenants;
drop policy if exists tenants_update_own on tenants;
drop policy if exists tenants_delete_own on tenants;
drop policy if exists tenants_tenant_isolation on tenants;

create policy tenants_select_own on tenants for select using (tenant_id = auth.uid());
create policy tenants_insert_own on tenants for insert with check (tenant_id = auth.uid() and id = auth.uid());
create policy tenants_update_own on tenants for update using (tenant_id = auth.uid()) with check (tenant_id = auth.uid() and id = auth.uid());
create policy tenants_delete_own on tenants for delete using (tenant_id = auth.uid());

-- Drop & recreate strict policies on all tenant-owned tables (including 001's tenant_read/insert/update/delete!)
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'patients',
    'encounters',
    'prescription_items',
    'investigation_reports',
    'medicine_catalog',
    'prescription_templates'
  ]
  loop
    execute format('drop policy if exists tenant_read on %I', tbl);
    execute format('drop policy if exists tenant_insert on %I', tbl);
    execute format('drop policy if exists tenant_update on %I', tbl);
    execute format('drop policy if exists tenant_delete on %I', tbl);
    execute format('drop policy if exists %I_select_own on %I', tbl, tbl);
    execute format('drop policy if exists %I_insert_own on %I', tbl, tbl);
    execute format('drop policy if exists %I_update_own on %I', tbl, tbl);
    execute format('drop policy if exists %I_delete_own on %I', tbl, tbl);
    execute format('drop policy if exists %I_tenant_isolation on %I', tbl, tbl);

    execute format('create policy %I_select_own on %I for select using (tenant_id = auth.uid())', tbl, tbl);
    execute format('create policy %I_insert_own on %I for insert with check (tenant_id = auth.uid())', tbl, tbl);
    execute format('create policy %I_update_own on %I for update using (tenant_id = auth.uid()) with check (tenant_id = auth.uid())', tbl, tbl);
    execute format('create policy %I_delete_own on %I for delete using (tenant_id = auth.uid())', tbl, tbl);
  end loop;
end $$;

-- 3. Prevent doctors from self-upgrading subscription_plan from client
create or replace function prevent_client_plan_escalation()
returns trigger
language plpgsql
security definer
as $$
begin
  if current_setting('role', true) = 'authenticated' and new.subscription_plan is distinct from old.subscription_plan then
    new.subscription_plan := old.subscription_plan;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_prevent_client_plan_escalation on tenants;
create trigger trg_prevent_client_plan_escalation
before update on tenants
for each row
execute function prevent_client_plan_escalation();

-- 4. Fix medicine_catalog unique constraint to include dosage_form (allows Cap+Tab / Drop+Inhaler)
alter table medicine_catalog drop constraint if exists medicine_unique_per_tenant;
alter table medicine_catalog drop constraint if exists medicine_catalog_tenant_id_brand_name_strength_key;
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'medicine_catalog_unique_per_tenant_form'
  ) then
    alter table medicine_catalog
      add constraint medicine_catalog_unique_per_tenant_form
      unique (tenant_id, brand_name, strength, dosage_form);
  end if;
end $$;

-- 5. Make prescription_items.meal_timing nullable/safe for non-oral routes (topical/SC/IV/drops)
alter table prescription_items alter column meal_timing drop not null;
alter table prescription_items alter column meal_timing set default '';
