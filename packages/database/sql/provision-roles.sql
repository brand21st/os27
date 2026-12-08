-- Engage OS database roles. Run once per environment as a superuser
-- (`pnpm db:provision`). Idempotent. Passwords are set separately by the provisioning
-- script (ENGAGE_API_DB_PASSWORD, ENGAGE_WORKER_DB_PASSWORD) and never stored in git.
--
--   engage_app  NOLOGIN group role. Every grant and RLS policy targets this role.
--   engage_api  LOGIN role used by the NestJS API. Inherits engage_app.
--               Not a superuser and cannot bypass RLS.
--   engage_worker  LOGIN role used by apps/worker. Not in engage_app: no table access at all,
--               only EXECUTE on the worker functions granted by the migrations.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'engage_app') then
    create role engage_app nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'engage_api') then
    create role engage_api login nosuperuser nocreatedb nocreaterole inherit nobypassrls
      connection limit 40;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'engage_worker') then
    create role engage_worker login nosuperuser nocreatedb nocreaterole noinherit nobypassrls
      connection limit 10;
  end if;
end
$$;

alter role engage_app nologin nosuperuser nobypassrls;
alter role engage_api login nosuperuser nocreatedb nocreaterole inherit nobypassrls;

grant engage_app to engage_api;
grant usage on schema public to engage_app;
alter role engage_worker login nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
grant usage on schema public to engage_worker;

-- Guard rails for the API connection.
alter role engage_api set statement_timeout = '15s';
alter role engage_api set idle_in_transaction_session_timeout = '30s';
alter role engage_api set lock_timeout = '5s';

-- Guard rails for the worker connection.
alter role engage_worker set statement_timeout = '60s';
alter role engage_worker set idle_in_transaction_session_timeout = '30s';
alter role engage_worker set lock_timeout = '10s';
