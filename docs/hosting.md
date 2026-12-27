# Hosting

You need a container host and a Postgres database (15 or later). Every host uses the same settings:

| Setting | Value |
|---|---|
| `APP_MODE` | `cloud` (already set in the container) |
| `DATABASE_URL` | Your Postgres address |
| `MASTER_KEY` | `openssl rand -base64 32`. Encrypts saved keys. Keep a copy somewhere safe: without it they cannot be read |
| `SETUP_TOKEN` | `openssl rand -hex 16`. Typed once to create the first account |
| `PUBLIC_URL` | The `https://` address people use |

Store `MASTER_KEY` and `SETUP_TOKEN` in your host's secret manager. After deploying, open the address straight away and create the first account. Two-factor sign-in is required.

> The server and the Vercel function have been tested against Postgres. The commands for each cloud below follow the providers' documentation and have not been run end to end yet. If one fails, please open an issue.

## Which database

| Host | Simple choice |
|---|---|
| Vercel | Neon, from the Vercel Marketplace |
| Google Cloud | Cloud SQL for PostgreSQL, or Neon |
| AWS | RDS for PostgreSQL, or Neon |
| Azure | Azure Database for PostgreSQL. Allow the `pg_trgm` extension first |
| DigitalOcean | Managed PostgreSQL (included in the app spec) |

The app needs the `pg_trgm` extension and turns it on itself. If your database uses a certificate your server cannot check, set `DATABASE_SSL=no-verify`; the connection is still encrypted, but the server's identity is not checked.

## One server with Docker

```bash
export POSTGRES_PASSWORD=$(openssl rand -hex 24) MASTER_KEY=$(openssl rand -base64 32) SETUP_TOKEN=$(openssl rand -hex 16) PUBLIC_URL=https://creators.example.com
```

Save those values, then:

```bash
docker compose up -d --build
```

The app listens on `127.0.0.1:8080`. Put a web server with HTTPS in front of it, such as Caddy: `caddy reverse-proxy --from creators.example.com --to localhost:8080`.

## Google Cloud Run

```bash
gcloud run deploy techfluencers --source . --port 8080 --allow-unauthenticated --min-instances 1 --max-instances 1 --no-cpu-throttling --set-env-vars "DATABASE_URL=...,MASTER_KEY=...,SETUP_TOKEN=...,PUBLIC_URL=https://..."
```

One instance stays on because searches run in the background. `--allow-unauthenticated` lets the browser reach the app's own sign-in page.

## AWS

Build the image and push it to ECR, then run it on ECS Fargate or a Lightsail container service with port 8080, the settings above and `/api/health` as the health check. Run one copy.

## Azure Container Apps

```bash
az containerapp up --name techfluencers --source . --ingress external --target-port 8080 --env-vars DATABASE_URL=... MASTER_KEY=... SETUP_TOKEN=... PUBLIC_URL=https://...
```

```bash
az containerapp update --name techfluencers --resource-group YOUR_GROUP --min-replicas 1 --max-replicas 1
```

## DigitalOcean App Platform

Edit [.do/app.yaml](../.do/app.yaml): replace `OWNER` and both `CHANGE_ME` values, but do not commit the secrets. Then:

```bash
doctl apps create --spec .do/app.yaml
```

## Vercel

Import the repository, add a Postgres database, and set `DATABASE_URL`, `MASTER_KEY`, `SETUP_TOKEN` and `PUBLIC_URL`. The build settings are in `vercel.json`.

Vercel stops between requests, so a search moves forward while its results page is open. Use a container host if you want long searches to finish on their own.

## Backups

Back up the database and `MASTER_KEY` separately. On your own computer, quit the app and copy `~/.techfluencers`.
