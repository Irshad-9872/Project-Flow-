#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_password APP_DB_PASSWORD
CREATE ROLE projectflow LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
SELECT format('ALTER ROLE projectflow PASSWORD %L', :'app_password') \gexec
ALTER DATABASE projectflow OWNER TO projectflow;
ALTER SCHEMA public OWNER TO projectflow;
GRANT ALL ON SCHEMA public TO projectflow;
SQL
