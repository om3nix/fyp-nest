-- The login the API connects with. It is not a superuser, owns no table and
-- cannot create, alter, drop or truncate anything; it works only as daiap_rls.
-- Migrations keep using the administrator login.
--
--   psql -v ON_ERROR_STOP=1 -v app_password="$APP_DB_PASSWORD" -f scripts/create-app-login.sql
--
-- Then set DB_USERNAME=daiap_app, its DB_PASSWORD, and DB_RLS_ROLE=daiap_rls.
SET log_statement = 'none';
SELECT 'CREATE ROLE daiap_app' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'daiap_app') \gexec
ALTER ROLE daiap_app LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  CONNECTION LIMIT 40 PASSWORD :'app_password';
ALTER ROLE daiap_app SET idle_in_transaction_session_timeout = '5min';
GRANT daiap_rls TO daiap_app;
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO daiap_app', current_database()) \gexec
