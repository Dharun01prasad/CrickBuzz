#!/usr/bin/env bash
# One-command deploy of the production stack to an AWS Lightsail instance.
#
#   deploy/lightsail.sh            # first run: create instance + static IP + firewall, then deploy
#   deploy/lightsail.sh deploy     # later runs: rebuild image, ship it, restart the stack
#   deploy/lightsail.sh ssh        # shell on the box
#   deploy/lightsail.sh logs       # tail the API logs
#
# Needs: aws CLI with lightsail:* permission, docker, ssh/scp. Secrets live in deploy/.env (gitignored),
# generated on first run; LLM keys are copied from the project root .env.
set -euo pipefail

REGION="${REGION:-us-east-1}"   # the account's organisation policy allows Lightsail only here
NAME="${NAME:-krikbuzz-live}"
IP_NAME="${NAME}-ip"
KEY_NAME="${NAME}-key"
BUNDLE="${BUNDLE:-}"          # default: cheapest bundle with a public IPv4 and >= 2 GB ($12/month)
BLUEPRINT="${BLUEPRINT:-ubuntu_24_04}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEPLOY="$ROOT/deploy"
KEYDIR="$DEPLOY/.keys"
KEY="$KEYDIR/$KEY_NAME.pem"
ENVF="$DEPLOY/.env"
# aws.exe on Windows prints CRLF; strip it (pipefail keeps aws's exit status).
awsq() { aws --region "$REGION" --output text "$@" | tr -d '\r'; }
AWS=awsq
# aws.exe on Windows needs a Windows path inside file:// URLs.
winpath() { cygpath -m "$1" 2>/dev/null || echo "$1"; }

log() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }

# Any Ubuntu server works too: HOST=1.2.3.4 [SSH_USER=root] [SSH_KEY=~/.ssh/id_ed25519] deploy/lightsail.sh vps
HOST="${HOST:-}"
SSH_USER="${SSH_USER:-ubuntu}"
[ -n "${SSH_KEY:-}" ] && KEY="$SSH_KEY"

ip() { if [ -n "$HOST" ]; then echo "$HOST"; else $AWS lightsail get-static-ip --static-ip-name "$IP_NAME" --query 'staticIp.ipAddress' 2>/dev/null || true; fi; }
ssh_() { ssh -i "$KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 -o ServerAliveInterval=15 "$SSH_USER@$(ip)" "$@"; }
scp_() { scp -i "$KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 "$@"; }

rootenv() { # read KEY (case-insensitive, any of several names) from the root .env, tolerating `K = "v"`
  local v
  for n in "$@"; do
    v=$(grep -i -E "^\s*$n\s*=" "$ROOT/.env" 2>/dev/null | head -1 | sed -E 's/^[^=]*=\s*//; s/^"(.*)"\s*$/\1/; s/\r$//' || true)
    [ -n "$v" ] && { echo "$v"; return; }
  done
}

provision() {
  mkdir -p "$KEYDIR"
  if [ ! -f "$KEY" ]; then
    log "creating key pair $KEY_NAME"
    $AWS lightsail create-key-pair --key-pair-name "$KEY_NAME" --query 'privateKeyBase64' > "$KEY.tmp"
    mv "$KEY.tmp" "$KEY" && chmod 600 "$KEY"
  fi

  if ! $AWS lightsail get-instance --instance-name "$NAME" >/dev/null 2>&1; then
    if [ -z "$BUNDLE" ]; then
      BUNDLE=$($AWS lightsail get-bundles --query \
        "sort_by(bundles[?isActive && ramSizeInGb>=\`2\` && contains(supportedPlatforms,'LINUX_UNIX') && !contains(bundleId,'ipv6')], &price)[0].bundleId")
    fi
    log "creating instance $NAME ($BUNDLE, $BLUEPRINT) in $REGION"
    $AWS lightsail create-instances --instance-names "$NAME" \
      --availability-zone "${REGION}a" --blueprint-id "$BLUEPRINT" --bundle-id "$BUNDLE" \
      --key-pair-name "$KEY_NAME" --user-data "file://$(winpath "$DEPLOY/lightsail-init.sh")" \
      --tags key=project,value=krikbuzz >/dev/null
  fi

  log "waiting for instance to run"
  until [ "$($AWS lightsail get-instance --instance-name "$NAME" --query 'instance.state.name')" = "running" ]; do sleep 5; done

  if [ -z "$(ip)" ]; then
    log "allocating static IP"
    $AWS lightsail allocate-static-ip --static-ip-name "$IP_NAME" >/dev/null
  fi
  $AWS lightsail attach-static-ip --static-ip-name "$IP_NAME" --instance-name "$NAME" >/dev/null 2>&1 || true

  log "opening ports 22, 80, 443"
  $AWS lightsail put-instance-public-ports --instance-name "$NAME" --port-infos \
    fromPort=22,toPort=22,protocol=tcp fromPort=80,toPort=80,protocol=tcp fromPort=443,toPort=443,protocol=tcp >/dev/null

  log "waiting for SSH and docker on $(ip)"
  for _ in $(seq 1 90); do
    ssh_ 'test -f /var/lib/krik-ready' 2>/dev/null && break
    sleep 5
  done
  if ! ssh_ 'test -f /var/lib/krik-ready'; then
    echo "first-boot setup did not finish; its log:" >&2
    ssh_ 'sudo tail -40 /var/log/krik-init.log' >&2 || true
    exit 1
  fi
  ssh_ 'sudo docker compose version'
}

vps() { # the same first-boot setup, run over SSH on a server you already have
  [ -n "$HOST" ] || { echo "set HOST to the server's public IPv4" >&2; exit 2; }
  log "setting up $SSH_USER@$HOST (swap, kernel limits, Docker)"
  ssh_ 'sudo bash -s' < "$DEPLOY/lightsail-init.sh" || true
  if ! ssh_ 'test -f /var/lib/krik-ready'; then
    echo "setup did not finish; its log:" >&2
    ssh_ 'sudo tail -40 /var/log/krik-init.log' >&2 || true
    exit 1
  fi
  ssh_ 'sudo docker compose version'
}

write_env() {
  local domain="$(ip | tr . -).sslip.io"
  if [ ! -f "$ENVF" ]; then
    log "writing $ENVF (new secrets)"
    cat > "$ENVF" <<EOF
DOMAIN=$domain
POSTGRES_PASSWORD=$(openssl rand -hex 16)
JWT_SECRET=$(openssl rand -hex 32)
ADMIN_EMAIL=admin@krikbuzz.live
ADMIN_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)
BALL_INTERVAL_MS=2500
FORMAT_OVERS=10
GROQ_API_KEY=$(rootenv GROQ_API_KEY GROQ_API)
GEMINI_API_KEY=$(rootenv GEMINI_API_KEY GEMINI_API)
EOF
    chmod 600 "$ENVF"
  else
    sed -i "s/^DOMAIN=.*/DOMAIN=$domain/" "$ENVF"
  fi
}

deploy() {
  write_env
  log "building image (linux/amd64)"
  docker build --platform linux/amd64 -t krikbuzz:latest "$ROOT"
  log "shipping image"
  docker save krikbuzz:latest | gzip -1 > "$DEPLOY/.keys/krikbuzz.tar.gz"
  ssh_ 'mkdir -p ~/krik'
  scp_ "$DEPLOY/.keys/krikbuzz.tar.gz" "$DEPLOY/docker-compose.prod.yml" "$DEPLOY/Caddyfile" "$SSH_USER@$(ip):krik/"
  scp_ "$ENVF" "$SSH_USER@$(ip):krik/.env"
  log "starting stack"
  ssh_ 'cd ~/krik && gunzip -c krikbuzz.tar.gz | sudo docker load && rm krikbuzz.tar.gz &&
        sudo docker compose -p krik -f docker-compose.prod.yml up -d --no-build --remove-orphans &&
        sudo docker image prune -f >/dev/null && sudo docker compose -p krik -f docker-compose.prod.yml ps'
  local url="https://$(grep ^DOMAIN= "$ENVF" | cut -d= -f2)"
  log "waiting for $url/api/health"
  for _ in $(seq 1 60); do
    curl -fsS -m 5 "$url/api/health" 2>/dev/null && { echo; log "live: $url"; return; }
    sleep 3
  done
  echo "health check did not pass yet; try: $0 logs" >&2
  exit 1
}

case "${1:-all}" in
  all) provision; deploy ;;
  provision) provision ;;
  vps) vps; deploy ;;
  deploy) deploy ;;
  ssh) shift; ssh_ "$@" ;;
  cleanup) ssh_ "cd ~/krik && sudo docker compose -p krik -f docker-compose.prod.yml exec -T postgres psql -U krik -d krik -c \"DELETE FROM users WHERE email ~ '^ct2?-.*@example\\.com\$' OR email ~ '^shot[0-9]+@test\\.dev\$' OR email ~ '^lt-.*@example\\.com\$';\"" ;;
  logs) ssh_ 'cd ~/krik && sudo docker compose -p krik -f docker-compose.prod.yml logs --tail=100 -f api1 api2 caddy' ;;
  ip) ip ;;
  destroy)
    # Stops all charges: deletes the instance, then releases the static IP
    # (a static IP left unattached is billed by the hour).
    log "deleting instance $NAME and static IP $IP_NAME in $REGION"
    $AWS lightsail delete-instance --instance-name "$NAME" --force-delete-add-ons >/dev/null || true
    $AWS lightsail release-static-ip --static-ip-name "$IP_NAME" >/dev/null || true
    $AWS lightsail delete-key-pair --key-pair-name "$KEY_NAME" >/dev/null 2>&1 || true
    log "done; nothing left that bills" ;;
  *) echo "usage: $0 [all|provision|vps|deploy|ssh|logs|ip|cleanup|destroy]" >&2; exit 2 ;;
esac
