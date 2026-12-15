#!/usr/bin/env bash
# 브리프 다시 만들기(docs/regenerate-briefs.md 4 번). 기본은 드라이런: 아무것도 호출하지 않고 명령만 보여 준다.
#   실행: CRON_SECRET=... scripts/regenerate-briefs.sh --execute --backup /workspace/magam-backups/pre-v19.2-regen-YYYY-MM-DD.zip --base https://도메인 [날짜...]
# 안전장치: --execute 가 없으면 호출 없음 / 백업 zip 이 온전하고 대상 날짜 폴더가 모두 들어 있어야 시작 / 하나라도 실패하면 즉시 중단.
# CRON_SECRET 은 화면·로그에 출력하지 않는다(헤더로만 전달).
set -euo pipefail

EXECUTE=0; BACKUP=""; BASE="${BASE_URL:-}"; DATES=()
while [ $# -gt 0 ]; do
  case "$1" in
    --execute) EXECUTE=1 ;;
    --backup) BACKUP="${2:-}"; shift ;;
    --base) BASE="${2:-}"; shift ;;
    20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]) DATES+=("$1") ;;
    *) echo "알 수 없는 인자: $1" >&2; exit 2 ;;
  esac
  shift
done
[ ${#DATES[@]} -gt 0 ] || DATES=(2026-12-11 2026-12-14 2026-12-15)
[ -n "$BASE" ] || BASE="https://example.invalid"

echo "대상 날짜: ${DATES[*]}"
echo "기준 주소: $BASE"
if [ "$EXECUTE" != "1" ]; then
  echo "[드라이런] 아래 명령을 순서대로 실행합니다(지금은 실행하지 않음):"
  for D in "${DATES[@]}"; do
    echo "  curl -sS --max-time 150 -X POST -H 'Authorization: Bearer \$CRON_SECRET' '$BASE/api/cron?job=kr&date=$D&force=1'"
  done
  exit 0
fi

[ -n "${CRON_SECRET:-}" ] || { echo "CRON_SECRET 환경 변수가 없습니다." >&2; exit 2; }
[ "$BASE" != "https://example.invalid" ] || { echo "--base 또는 BASE_URL 이 필요합니다." >&2; exit 2; }
[ -s "$BACKUP" ] || { echo "백업 파일이 없습니다: $BACKUP" >&2; exit 2; }
unzip -tq "$BACKUP" >/dev/null || { echo "백업 zip 이 깨졌습니다." >&2; exit 2; }
for D in "${DATES[@]}"; do
  unzip -l "$BACKUP" "briefs/$D/data.json" | grep -q "briefs/$D/data.json" || { echo "백업에 $D 브리프가 없습니다. 중단." >&2; exit 2; }
done

for D in "${DATES[@]}"; do
  echo "== $D"
  RESP="$(curl -sS --max-time 150 -X POST -H "Authorization: Bearer $CRON_SECRET" "$BASE/api/cron?job=kr&date=$D&force=1")" || { echo "호출 실패: $D. 중단." >&2; exit 1; }
  printf '%s' "$RESP" | python3 -c 'import json,sys; r=json.load(sys.stdin); print({k: r.get(k) for k in ("ok","code","date","title","message")}); sys.exit(0 if r.get("ok") else 1)' || { echo "$D 생성 실패. 중단(되돌리기: docs/regenerate-briefs.md 6)." >&2; exit 1; }
done
echo "완료. 이어서 docs/regenerate-briefs.md 5 번(확인)을 하세요."
