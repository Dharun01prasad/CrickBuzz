#!/bin/bash
# Lightsail first-boot script: swap (the $5 box has 512 MB), Docker + compose, kernel limits for many sockets.
set -eux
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
curl -fsSL https://get.docker.com | sh
usermod -aG docker ubuntu
systemctl enable --now docker
touch /var/lib/krik-ready
