# Single-server deployment

Everything runs on one Docker host (2 vCPU, 8 GB RAM, 40 GB disk): Caddy (HTTPS), the
API and worker, the AI service, PostgreSQL, Redis, Qdrant and a password-protected
demo inbox. Only ports 80 and 443 are public; SSH should be limited to your address.

Layout on the server (`/opt/agentvault`): the files of this folder, plus

| Path | Content |
|---|---|
| `backend/` | this repository |
| `frontend/` | the frontend build, made with `VITE_API_BASE_URL=/api/v1` |
| `certs/data`, `certs/ai` | `ca.crt`, `server.crt`, `server.key` from `npm run generate:mtls -- --server-host postgres --server-host redis --server-host ai`; owned by uid 999 and 10001 |
| `env/` | settings, never committed: `backend.env` (the limited login `daiap_app`), `migrate.env` (the same file with the administrator login, for migrations only), `postgres.env`, `redis.conf`, `qdrant.env`, `ai.env`, `inbox.env` (`RELAY_HOST`, `RELAY_USER`, `RELAY_PASS` of the mail provider; without them all mail stays in the inbox), `caddy.env` (`SITE_HOST`, `OLD_HOST`, `INBOX_USER`, `INBOX_HASH`), `backup.key` |

```sh
docker build -t agentvault-ai backend/ai-service
docker compose build backend
docker compose up -d postgres redis qdrant ai inbox
docker compose run --rm -v ./env/migrate.env:/app/.env:ro backend node node_modules/typeorm/cli.js -d dist/database/data-source.js migration:run
docker compose up -d
```

`backup/backup.sh` (run it every six hours from cron) encrypts a database dump and a Qdrant
snapshot, keeps 7 days on the server and 14 days in the private bucket. Restoring also
needs the original `env/backend.env`: its `ENCRYPTION_KEY` and `PASSWORD_PEPPER`.

The API's login comes from `backend/scripts/create-app-login.sql`, run once after the first
migration. In a new cluster, create the application role before `pg_restore`:
`CREATE ROLE daiap_rls NOLOGIN NOBYPASSRLS;`, then run that script again.
