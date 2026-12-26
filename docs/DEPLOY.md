# Deploying Krikbuzz Live

The production stack is one small box running Docker Compose. Caddy handles HTTPS and load-balances two API/WebSocket instances; Postgres and Redis run alongside them. The stack is sized for 512 MB of RAM (plus 1 GB of swap).

## AWS Lightsail (recommended, $12/month)

The deploy uses Lightsail's $12 Linux plan: 2 GB RAM, 2 vCPUs, a public IPv4 and a flat monthly price. The stack fits in 512 MB, so the $5 plan also works (set `BUNDLE` to its bundle id from `aws lightsail get-bundles`), but its sustained CPU allowance is low. The $12 plan keeps the server at full speed through judging. Billing is hourly and capped at the monthly price.

### 0. What you need on your machine

- Docker Desktop, running (the image is built locally and shipped over SSH, so the box never has to compile anything).
- Git Bash on Windows, or any bash on macOS or Linux.
- The AWS CLI configured for `krikbuzz-deploy` (`aws sts get-caller-identity` works).
- The root `.env` with the Groq and Gemini keys.

### 1. Permission for the deploy user

The IAM user that `aws configure` uses needs Lightsail access:

1. Open the AWS console, then **IAM**, then **Users**, then `krikbuzz-deploy`.
2. Choose **Add permissions**, then **Create inline policy**, then the **JSON** tab, and paste:
   ```json
   { "Version": "2012-10-17", "Statement": [{ "Effect": "Allow", "Action": "lightsail:*", "Resource": "*" }] }
   ```
3. Name it `krikbuzz-lightsail` and save.

### 2. One command

```bash
deploy/lightsail.sh
```

It does the following:

1. Creates an SSH key pair, saved in `deploy/.keys/` (gitignored).
2. Creates the instance in `us-east-1` (N. Virginia; this account's organisation policy blocks Lightsail in other regions), choosing the cheapest bundle with a public IPv4 and at least 2 GB of RAM. A first-boot script adds swap, kernel limits and Docker.
3. Allocates a static IP and opens ports 22, 80 and 443.
4. Writes `deploy/.env` with fresh random secrets: Postgres password, JWT secret and the admin password. The LLM keys come from the root `.env`.
5. Builds the image locally (`linux/amd64`), ships it over SSH and starts the stack.
6. Waits for `https://<ip-with-dashes>.sslip.io/api/health`. Caddy obtains a Let's Encrypt certificate for the sslip.io hostname automatically.

Later deploys run `deploy/lightsail.sh deploy`. You can also run `deploy/lightsail.sh logs` to follow the logs, or `deploy/lightsail.sh ssh` for a shell on the box.

### 3. Check it, then tidy up

```bash
URL=https://<ip-with-dashes>.sslip.io
node scripts/contract.mjs $URL                         # 13 API contract checks (set ADMIN_EMAIL / ADMIN_PASSWORD from deploy/.env to include admin)
node scripts/loadtest.mjs $URL 50 30                   # the judges' 50-client test
node scripts/a11y.mjs $URL && node scripts/offline-check.mjs $URL
deploy/lightsail.sh cleanup                            # removes the test accounts, their predictions and chat lines
```

The contract script signs up throwaway `ct-…@example.com` users who predict and chat, so run `cleanup` afterwards to keep the public leaderboard and chat clean.

### If Lightsail is refused even with the policy

When the error mentions a *service control policy*, the AWS Organization blocks Lightsail for this account, just as it blocks EC2. An IAM policy cannot override that. Either ask the organization admin to allow `lightsail:*`, or run `deploy/lightsail.sh` with credentials from a standalone AWS account (`AWS_PROFILE=other deploy/lightsail.sh`). Failing both, use one of the hosts below.

**The admin credentials for judges** are `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `deploy/.env`.

## Any other Docker host

```bash
cd deploy
cp .env.example .env    # DOMAIN (a hostname pointing at the box), secrets, admin, LLM keys
docker compose -f docker-compose.prod.yml up -d --build
```

## Any Ubuntu server (Hetzner, DigitalOcean, Vultr and others)

The same script sets up a server you already have. Create an Ubuntu 24.04 server with a public IPv4 and at least 1 GB of RAM, add your SSH public key when creating it, and run this from Git Bash:

```bash
HOST=203.0.113.10 SSH_USER=root SSH_KEY=~/.ssh/id_ed25519 deploy/lightsail.sh vps
```

`vps` runs the first-boot setup (swap, kernel limits, Docker) over SSH, then deploys exactly as on Lightsail. Keep `HOST`, `SSH_USER` and `SSH_KEY` set for `logs`, `ssh` and `cleanup`. Ports 22, 80 and 443 must be open if the provider has a firewall.

## Single-container platforms (Railway, Render, Fly, Koyeb)

The image runs standalone. It needs only `DATABASE_URL`, and `REDIS_URL` if you run more than one replica. It listens on `PORT`, serves the web client and runs migrations at boot. Avoid plans that sleep when idle, because the demo match must keep bowling.

## Shutting it down

`deploy/lightsail.sh destroy` deletes the instance and releases its static IP. After that nothing keeps billing.

## Costs and limits

| Item | Cost |
|---|---|
| Lightsail 2 GB instance (IPv4 included) | $12 / month at most, billed hourly |
| Static IP (while attached) | free; `deploy/lightsail.sh destroy` releases it with the instance |
| sslip.io hostname and Let's Encrypt certificate | free |
| LLM (Groq and Gemini free tiers) | free; see "The AI budget" in the README |
