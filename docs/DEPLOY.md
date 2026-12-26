# Deploying Krikbuzz Live

The production stack is one small box running Docker Compose. Caddy handles HTTPS and load-balances two API/WebSocket instances; Postgres and Redis run alongside them. The stack is sized for 512 MB of RAM (plus 1 GB of swap).

## AWS Lightsail (recommended, ~$5/month)

Lightsail's $5 Linux plan gives 512 MB RAM, 2 vCPUs, 20 GB SSD, 1 TB transfer and a public IPv4 at a flat price.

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
2. Creates the instance in `ap-south-1` (Mumbai), choosing the cheapest bundle with a public IPv4. A first-boot script adds swap, kernel limits and Docker.
3. Allocates a static IP and opens ports 22, 80 and 443.
4. Writes `deploy/.env` with fresh random secrets: Postgres password, JWT secret and the admin password. The LLM keys come from the root `.env`.
5. Builds the image locally (`linux/amd64`), ships it over SSH and starts the stack.
6. Waits for `https://<ip-with-dashes>.sslip.io/api/health`. Caddy obtains a Let's Encrypt certificate for the sslip.io hostname automatically.

Later deploys run `deploy/lightsail.sh deploy`. You can also run `deploy/lightsail.sh logs` to follow the logs, or `deploy/lightsail.sh ssh` for a shell on the box.

**The admin credentials for judges** are `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `deploy/.env`.

## Any other Docker host

```bash
cd deploy
cp .env.example .env    # DOMAIN (a hostname pointing at the box), secrets, admin, LLM keys
docker compose -f docker-compose.prod.yml up -d --build
```

## Single-container platforms (Railway, Render, Fly, Koyeb)

The image runs standalone. It needs only `DATABASE_URL`, and `REDIS_URL` if you run more than one replica. It listens on `PORT`, serves the web client and runs migrations at boot. Avoid plans that sleep when idle, because the demo match must keep bowling.

## Costs and limits

| Item | Cost |
|---|---|
| Lightsail 512 MB instance (IPv4 included) | $5 / month |
| Static IP (while attached) | free |
| sslip.io hostname and Let's Encrypt certificate | free |
| LLM (Groq and Gemini free tiers) | free; see "The AI budget" in the README |
