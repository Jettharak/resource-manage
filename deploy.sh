#!/usr/bin/env bash
# รันบน server: clone (ครั้งแรก) หรือ pull แล้ว build + รันด้วย docker compose
# ใช้: REPO_URL=git@gitlab.example.com:group/resource-manager.git ./deploy.sh
#      (ตัวเลือก) BRANCH=main APP_DIR=/opt/resource-manager
set -euo pipefail

REPO_URL="${REPO_URL:?ต้องระบุ REPO_URL}"
BRANCH="${BRANCH:-main}"
APP_DIR="${APP_DIR:-/opt/resource-manager}"

if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch origin "$BRANCH"
  git -C "$APP_DIR" checkout "$BRANCH"
  git -C "$APP_DIR" reset --hard "origin/$BRANCH"
else
  git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi

cd "$APP_DIR"
docker compose up -d --build
docker image prune -f >/dev/null
docker compose ps
