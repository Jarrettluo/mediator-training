#!/bin/bash
# 阿里云 ECS 部署脚本 (MVP 阶段)
# 前提: 已有 ECS 实例 + 域名 + SSL 证书
set -e

APP_DIR=/opt/mediator-training
SERVICE_NAME=mediator-training

echo "=== 1. 同步代码 ==="
rsync -avz --exclude='.venv' --exclude='__pycache__' --exclude='.git' \
  --exclude='.env' --exclude='data/*.db' \
  ./ root@your-server:$APP_DIR/

echo "=== 2. SSH 到服务器安装依赖 ==="
ssh root@your-server << EOF
  cd $APP_DIR/backend
  python3 -m venv .venv
  source .venv/bin/activate
  pip install -r requirements.txt
  # 复制 .env(手动维护)
  if [ ! -f .env ]; then
    echo "ERROR: .env not found on server, please create manually"
    exit 1
  fi
  # 重启服务
  systemctl restart $SERVICE_NAME
EOF

echo "=== 3. 验证 ==="
sleep 3
curl https://your-domain.com/api/health
