# 브리프 다시 만들기 절차 (v19.2: 네이버 일봉 스냅샷 기준)

이 문서는 **절차만** 적습니다. v19.2 를 배포한 뒤 12/11·12/14·12/15 브리프를 새 기준으로 다시 만들 때 쓰며, 실행은 Jaden 이 자기 말로 승인한 뒤에만 합니다(승인은 병합·배포 때 따로 확인). 이 PR 은 어떤 것도 실행하지 않았습니다.

## 0. 기준과 대상

- 기준: **네이버 일봉(통합 시세)의 그날 봉**. 한 번 만들 때 종목·지수마다 일봉을 **한 번만** 읽고(`naver_prices.daily_rows`), 홈 타일·헤드라인·기술적 분석 카드 마지막 봉·인사이트가 같은 값을 씁니다. 같은 값이 `data.json` 의 `closeSnapshot`(기록)·`insights.krClose`(인사이트가 쓴 값)로 남습니다.
- 대상 날짜: **2026-12-11, 2026-12-14, 2026-12-15** (12/12·12/13 은 주말이라 브리프가 없고 `future.json` 만 있음 → 건드리지 않음).
- 건드리는 파일: 각 날짜 폴더의 `post.md`, `data.json`, `01_…04_*.png` 만 다시 쓰입니다. 그대로 남는 것: `meta.json`(관리자가 고친 제목·본문), `close-check.json`, `fx-check.json`, `insights-refill.json`, `future.json`, **다른 날짜 폴더, 보유·관심·매매 기록, 푸시 구독, `/data/insights`, 미국 섹터 파일**. 환경 변수는 바꾸지 않습니다(`BOOT_REGENERATE_DATE` 쓰지 않음).

## 1. 언제

배포가 끝나 서버가 v19.2 로 떠 있고, **거래일 20:35 KST 이후**(NXT 가 20:00 에 끝나 오늘 봉이 확정된 뒤)에 합니다. 16:30~20:00 사이에 하면 12/15 값이 시각마다 움직이는 잠정값입니다(저녁 재확인이 20:35 에 다시 맞춰 주긴 하지만, 한 번에 끝내려면 확정 뒤가 낫습니다). 확정 뒤에는 같은 시각에 다시 돌려도 결과가 같아서, 실패하면 그냥 다시 하면 됩니다.

## 2. 백업 먼저 (읽기만 하는 내려받기)

```bash
# 2-1. 백업 받기 → /workspace/magam-backups/YYYY-MM-DD.zip (날짜 이름 30개만 보관·회전)
/workspace/railway-deploy/pull-backup.sh

# 2-2. 회전에 지워지지 않게 이름을 바꿔 보관(날짜는 실행한 날)
D=$(TZ=Asia/Seoul date +%F)
cp -n /workspace/magam-backups/$D.zip /workspace/magam-backups/pre-v19.2-regen-$D.zip
unzip -tq /workspace/magam-backups/pre-v19.2-regen-$D.zip
sha256sum /workspace/magam-backups/pre-v19.2-regen-$D.zip   # 값을 기록해 둔다
# 세 날짜 폴더가 모두 들어 있어야 한다
unzip -l /workspace/magam-backups/pre-v19.2-regen-$D.zip | grep -E "briefs/2026-12-(11|14|15)/data.json"
```

제안 경로: `/workspace/magam-backups/pre-v19.2-regen-2026-12-DD.zip` (DD 는 실행한 날. 앞서 `pre-v19.1-2026-12-15.zip` 을 같은 방식으로 보관). 세 파일 중 하나라도 없으면 **여기서 멈춥니다**.

## 3. 사전 점검 (읽기만)

```bash
BASE="https://$(sed 's#https://##' /workspace/railway-deploy/domain.txt | tr -d '[:space:]')"
curl -sS -o /dev/null -w "%{http_code}\n" "$BASE/"          # 200
curl -sS "$BASE/brief/2026-12-15" | grep -o "삼성전자[^<]\{0,40\}" | head -3   # 현재 표시값을 적어 둔다(비교용)
```

배포된 커밋이 v19.2 인지(Railway 대시보드의 배포 커밋)를 확인합니다. 아직 v19.1 이면 **하지 않습니다**(옛 코드로 다시 만들면 소용없음).

## 4. 다시 만들기 (날짜별, 오래된 날부터, 하나 끝나면 다음)

`/api/cron` 의 `job=kr&date=D&force=1` 이 그 날짜 한 건만 다시 만듭니다(`job=kr` 이라 미국 섹터 작업은 돌지 않음). 인증은 Railway 변수 `CRON_SECRET` 이며 **화면·로그에 출력하지 않습니다**(승인된 실행자가 환경 변수로만 넘김).

```bash
# CRON_SECRET 은 환경 변수로 이미 있다고 가정. echo/set -x 금지.
for D in 2026-12-11 2026-12-14 2026-12-15; do
  echo "== $D"
  curl -sS --max-time 150 -X POST -H "Authorization: Bearer $CRON_SECRET" \
    "$BASE/api/cron?job=kr&date=$D&force=1" | python3 -c 'import json,sys; r=json.load(sys.stdin); print({k:r.get(k) for k in ("ok","code","date","title","message")})'
  # ok 가 true 가 아니면 중단하고 6 번을 본다. 서버 쪽 제한 120초.
done
```

같은 일을 하는 스크립트: `scripts/regenerate-briefs.sh` (기본은 **드라이런**: 명령만 보여 주고 아무것도 호출하지 않음. `--execute` + `CRON_SECRET` + 온전한 백업 zip 경로가 모두 있을 때만 호출하고, 하나라도 실패하면 즉시 중단).

한 번의 생성 안에서는 종목마다 일봉을 한 번만 읽어 네 화면이 같은 값을 가집니다. 이 날짜들의 `close-check.json` 은 이미 있어 스케줄러가 다시 건드리지 않습니다.

## 5. 확인 (읽기만)

```bash
# 5-1. 새 백업을 받아 풀기(읽기 전용 내려받기)
/workspace/railway-deploy/pull-backup.sh
D=$(TZ=Asia/Seoul date +%F); S=/workspace/magam-backups/scratch-verify; rm -rf $S; mkdir -p $S
unzip -q /workspace/magam-backups/$D.zip -d $S

# 5-2. 날짜별: 네이버와 일치 + 화면 간 일치(screens_differ). mismatches·stale 이 모두 [] 이어야 한다.
for DATE in 2026-12-11 2026-12-14 2026-12-15; do
  (cd /workspace/churu-public/pipeline && python3 verify_close.py --out $S/briefs --date $DATE \
    | python3 -c 'import json,sys; r=json.loads(sys.stdin.read().splitlines()[-1]); print(r["ok"], r["mismatches"], r["stale"])')
done

# 5-3. 삼성전자·SK하이닉스 네 화면 일치표(타일=기술적 분석=인사이트=closeSnapshot)
python3 - <<'PY'
import json
S = "/workspace/magam-backups/scratch-verify/briefs"
for d in ("2026-12-11", "2026-12-14", "2026-12-15"):
    b = json.load(open(f"{S}/{d}/data.json")); q = {x["id"]: x["close"] for x in b["quotes"]}
    t = {x["id"]: x.get("close") for x in b["technical"]["tickers"]}
    for c in ("005930", "000660"):
        vals = (q[c], t[c], b["insights"]["krClose"][c]["close"], b["closeSnapshot"][c]["close"])
        print(d, c, vals, "OK" if len(set(vals)) == 1 else "DIFFERENT")
PY

# 5-4. 건드리지 않은 것: 세 날짜 밖의 파일이 백업 때와 같아야 한다
python3 - <<'PY'
import hashlib, os, zipfile
D = os.popen("TZ=Asia/Seoul date +%F").read().strip()
old = zipfile.ZipFile(f"/workspace/magam-backups/pre-v19.2-regen-{D}.zip")
base = "/workspace/magam-backups/scratch-verify/"
skip = [f"briefs/{d}/" for d in ("2026-12-11", "2026-12-14", "2026-12-15")]
changed = [n for n in old.namelist() if not n.endswith("/") and not any(n.startswith(s) for s in skip)
           and (not os.path.exists(base + n) or hashlib.sha256(open(base + n, "rb").read()).digest() != hashlib.sha256(old.read(n)).digest())]
print("바뀐 파일(세 날짜 밖):", changed or "없음")
PY
```

`future.json` 처럼 서버가 주기적으로 갱신하는 파일은 5-4 에 나올 수 있습니다. 날짜·종류를 보고 판단하며, 다른 날짜의 브리프 본문(`data.json`·`post.md`)이나 `portfolio/` 가 나오면 문제입니다.

## 6. 되돌리기

1. **재실행이 먼저**: 값은 네이버 확정 일봉이라 4 번을 다시 돌리면 같은 결과입니다. 실패·중간 멈춤이면 같은 날짜부터 다시 합니다.
2. **파일 복원(정확히 이전 상태로)**: 백업 zip 의 `briefs/<날짜>/post.md`, `data.json`, `01_…04_*.png` 만 Railway 볼륨의 `/data/briefs/<날짜>/` 로 되돌립니다. 컨테이너 셸이 필요해 **별도 승인 사항**입니다(`railway ssh` 로 들어가 임시 위치에 zip 을 올린 뒤 `unzip -o <zip> 'briefs/2026-12-11/*' 'briefs/2026-12-14/*' 'briefs/2026-12-15/*' -d /tmp/restore` → 해당 파일만 복사). `meta.json`·`future.json` 등은 원래 안 바뀌므로 복원 대상이 아닙니다.
3. **코드 되돌리기**: v19.1(`407cf44`)로 되돌려 배포한 뒤 4 번을 다시 돌리면 옛 기준으로 새로 만들어집니다(원본 파일 그대로는 아님).
4. 복원 뒤 5-1~5-4 를 다시 해서 확인합니다.
