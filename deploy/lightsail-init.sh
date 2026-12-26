#!/bin/bash
# Lightsail first-boot script: swap (the $5 box has 512 MB), Docker + compose, kernel limits for many sockets.
set -ux
exec > /var/log/krik-init.log 2>&1

if [ ! -f /swapfile ]; then
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

cat > /etc/sysctl.d/99-krik.conf <<'EOF'
vm.swappiness=10
fs.file-max=200000
net.core.somaxconn=4096
net.ipv4.ip_local_port_range=10240 65000
EOF
sysctl --system

# First boot often races unattended-upgrades for the apt lock: wait for it, and retry the install.
export DEBIAN_FRONTEND=noninteractive
for attempt in 1 2 3 4 5 6; do
  while fuser /var/lib/dpkg/lock-frontend /var/lib/apt/lists/lock >/dev/null 2>&1; do sleep 5; done
  if curl -fsSL https://get.docker.com | sh; then break; fi
  sleep 15
done

command -v docker >/dev/null || exit 1
usermod -aG docker ubuntu
systemctl enable --now docker
touch /var/lib/krik-ready
