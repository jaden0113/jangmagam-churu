#!/bin/bash
set -euo pipefail
export HOSTNAME=0.0.0.0
export PORT="${PORT:-3847}"
DATA_DIR="${DATA_DIR:-/data}"
export DATA_DIR
mkdir -p "${DATA_DIR}/briefs" "${DATA_DIR}/logs" "${DATA_DIR}/portfolio"
# Seed the volume once; never overwrite what is already there.
if [ -z "$(ls -A "${DATA_DIR}/briefs" 2>/dev/null || true)" ]; then
  cp -a /app/seed/. "${DATA_DIR}/briefs/"
fi

# 선택: BOOT_REGENERATE_DATE=YYYY-MM-DD 이면 시작할 때 그 날짜 브리프를 한 번 다시 만든다(관리자 "이 날짜로 생성"과 같은 일).
# 직접 고친 제목·본문(meta.json)은 파이프라인이 건드리지 않는다. 실패해도 서버는 그대로 켠다. 끝나면 변수를 지울 것.
if [[ "${BOOT_REGENERATE_DATE:-}" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then
  echo "[boot] now: $(date '+%F %T %Z') TZ=${TZ:-}"
  echo "[boot] CJK fonts: $(fc-list 2>/dev/null | grep -ci 'noto.*cjk' || true)"
  echo "[boot] regenerate ${BOOT_REGENERATE_DATE}"
  if timeout 150 "${PYTHON_BIN:-/opt/venv/bin/python}" /app/pipeline/generate.py --date "${BOOT_REGENERATE_DATE}" --out "${DATA_DIR}/briefs" 2>&1 | tail -n 5; then
    echo "[boot] regenerate finished"
  else
    echo "[boot] regenerate failed (server starts anyway)"
  fi
fi

cd /app/standalone
exec node server.js
