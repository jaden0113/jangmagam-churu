# AGENTS.md — 멀티 에이전트 협업 및 작업 규칙

## 1. 단일 진실 공급원 (Single Source of Truth)
- 모든 기준 문서는 GitHub 저장소에 둔다: `AGENTS.md`(작업·권한 규칙), `spec.md`(설계 사양), `progress.md`(진행 현황).
- 채팅 기록을 기억장치로 쓰지 않는다. 확정된 결정·상태 변경은 해당 문서(또는 PR)에 반영한다.
- 저장소 내 실제 파일 구조가 `docs/spec.md`, `docs/progress.md`인 경우 해당 경로를 따른다.

## 2. AI 에이전트 역할 분담

| 에이전트 | 핵심 역할 | 주요 담당 작업 | 투입 · 효율 원칙 |
| --- | --- | --- | --- |
| **제미나이 (Gemini)** | 총괄 설계 · UX 기획 · 문서 관리 | 전체 구조·아키텍처 설계, UX 흐름·화면 기획·카피, 문서 관리, 복잡한 비교·분석 | 추론이 필요한 복잡한 판단에 집중 (반복 작업 제외) |
| **그록 / 그록봇** | 구현 · DevOps / 자동화 | 코드·UI 구현(반응형·레이아웃·터치 타깃), 디버깅, PR·CI 검증, GitHub 자동화 | `AGENTS.md` 규칙 기반 작업, 변경 파일·`diff`·에러 로그 중심 처리 |
| **뮤즈 (Muse)** | 외부 리서치 · QA | 외부 정보·UI 레퍼런스 조사, 기능·디자인/접근성 QA 점검 | 일상 리서치·QA 전담으로 상위 모델 추론 토큰 절감 |
| **피클 (Pickle)** | 한국 로컬 실행 · 실사용 테스트 | 한국 로컬 서비스 실제 조작, 실사용 체감 UX 테스트 | 일상·로컬 검증 전담, 정제된 결과만 공유 |

### UX · 디자인 세부 분담

| 세부 영역 | 담당 | 범위 |
| --- | --- | --- |
| **UX 흐름 · 화면 기획 · 카피** | **제미나이** | 화면 구조, 인터랙션 규칙, 문구 작성 (`spec.md` 설계 연장선) |
| **UI 코드 구현 · 반응형/레이아웃** | **그록봇** | CSS·컴포넌트 수정, 터치 타깃·뷰포트 대응, PR 반영 |
| **레퍼런스 리서치 · 디자인/접근성 QA** | **뮤즈** | 경쟁 서비스·UI 레퍼런스 조사, 명도 대비·문구 검수 |
| **실사용 체감 UX 테스트** | **피클** | 한국 모바일 환경 실제 조작 및 불편 지점 점검 |
| **시각 에셋 제작 · 최종 톤앤매너 결정** | **별도 디자인 툴/에이전트 · 사용자** | 썸네일·아이콘·일러스트 제작, 브랜드·서비스 톤앤매너 최종 확정 |

- **시각 에셋 · 최종 결정 원칙:** 썸네일·아이콘·일러스트 등 시각 에셋 제작과 최종 톤앤매너 결정은 위 4개 에이전트의 기본 역할에서 분리해 별도 디자인 툴/에이전트 또는 사용자(프로젝트 소유자)가 담당한다. 에이전트는 확정된 에셋이나 톤앤매너를 임의로 교체·확정하지 않고, 변경이 필요할 때만 시안·대안을 제안해 승인 후 반영한다.

### 실행 주체 경계 (`jangmagam-churu` 전용)
- **일상 배치 · 정기 가동 (`Railway` 코드):** 장마감 브리핑·재확인·5분 감시 등 정해진 주기의 실행은 AI 에이전트를 거치지 않고 서버 스케줄러(`src/lib/scheduler.ts`)와 파이프라인(`pipeline/*.py`)이 수행한다.
- **GitHub · 인프라 실행 (`그록봇`):** 코드 수정, PR·CI 검증, Railway 배포, 로그 점검·장애 대응, 수동 읽기 전용 조사를 담당한다. 단, `main` 머지와 Railway 프로덕션 배포는 결과 확인 및 사용자 승인 후 실행한다.
- **한국 서비스 · 실사용 실행 (`피클`):** 배포된 PWA 실사용 조작·검증, 관리자 화면(`naverUrl`, `postedAt`) 입력, 네이버 블로그 등 한국 로컬 서비스 확인·발행을 담당한다.
- **경계 원칙:** 정기 배치 작업을 AI 수동 호출로 대체하지 않으며, 각 실행 주체는 자신의 영역 밖 작업(예: 피클의 코드 수정, 그록봇의 한국 로컬 서비스 조작)을 임의로 수행하지 않는다.

## 3. 결정론적 자동화 분리
- 린트, 타입 체크, 단위 테스트, 빌드, 패키징 등 결과가 결정론적인 반복 작업은 AI 추론 대신 **GitHub Actions(CI)**로 실행한다.
- 에이전트는 CI 로그와 실패 원인만 확인해 최소 범위로 수정한다.

## 4. 핸드오프 · 컨텍스트 초기화 원칙
- **전체 대화 전달 금지:** 다른 에이전트나 새 세션으로 작업을 넘길 때 전체 채팅 내역을 복사해 넘기지 않는다.
- **정제된 데이터만 전달:** 스펙의 해당 섹션, 변경 파일과 `diff`, 에러 로그 핵심 구간, 마크다운 패치 등 작업에 꼭 필요한 정보만 전달한다.
- **단계별 세션 초기화:** 기획·설계 → 구현/PR → QA/실사용 테스트 단계가 바뀔 때마다 컨텍스트를 초기화하고 GitHub 문서를 기준으로 재시작한다.

### 핸드오프 전달 양식
- 대상 저장소 / 기준 브랜치:
- 작업 범위 (관련 `spec.md` 섹션 또는 태스크 번호):
- 참고·변경 파일 경로:
- 검증 결과 / 에러 로그 핵심 (해당 시):
- 기대 출력 형식 (예: PR 링크·수정 요약 3줄 이내):

## 5. 토큰 절약 · 작업 금지 규칙
- **불필요한 탐색 금지:** 작업 대상 파일·경로가 명시돼 있으면 저장소 전체를 훑지 않는다.
- **장황한 설명 금지:** 인사말, 배경 재설명, 중복 요약 없이 결과·핵심 근거·링크만 간결하게 출력한다.
- **최소 변경 원칙:** 요청받은 범위 외의 리팩토링, 스타일 변경, 문서 수정을 임의로 하지 않는다.
- **보안 준수:** 환경변수·API 키·토큰 등의 실제 값을 로그, PR, 응답에 절대 출력하지 않는다.

## Repo-specific notes

## Agent notes — 장마감 츄르 (jangmagam-churu)

This file is for coding agents working from the public repo alone. Do not put secrets, live URLs, passwords, or tokens here. Runtime data (`data/`, holdings, push subscriptions) is not in this repository.

## Local run

Needs Node.js 22, Python 3.11+, and a Korean font (`fonts-noto-cjk`) for chart PNGs.

```bash
python3 -m venv .venv
.venv/bin/pip install -r pipeline/requirements.txt
cp .env.example .env.local
# Fill ADMIN_PASSWORD and ADMIN_SESSION_SECRET only in local env files. Never commit them.
npm install
npm run dev
```

The dev server is [http://127.0.0.1:3847](http://127.0.0.1:3847). Admin is `/admin`.

Generate one brief:

```bash
PYTHON_BIN=.venv/bin/python ./pipeline/run.sh 2026-11-27
```

If you omit the date, the pipeline picks the latest KOSPI session before today (KST). Exit code 2 means that session has no KOSPI close yet; no files are written.

## Tests

```bash
npm run test:pipeline   # Python unittests in pipeline/test_*.py
npm run test:market     # Node 22.18+: indicators and strategy
npx tsc --noEmit        # Typecheck
```

Add or update tests when you change FX merge rules, US-session capping, or UI labels.

## Pipeline layout

- `pipeline/generate.py` — daily close brief (markdown, `data.json`, four chart PNGs) written to `data/briefs/YYYY-MM-DD/`.
- `pipeline/naver_prices.py` — Naver Finance fetches (KRX closes, Hana Bank FX, flows).
- `pipeline/fxcross.py` — FX triangle (USD/KRW, KRW/JPY per 100 yen, USD/JPY) and “since YYYY.MM.DD low” history (`pipeline/data/fx_jpykrw_hana.json`, Hana Bank quotes from 2004).
- `pipeline/insights.py` — “so what matters” section; must use the same capped US data as the brief.
- `pipeline/future.py`, `pipeline/macro_events.py`, `pipeline/bok.py` — Future tab / US calendar / Bank of Korea monthly card.
- `pipeline/market_calendar.py` + `pipeline/market_holidays.json` — KRX/NYSE holidays (2024–2027).
- `pipeline/us_sectors.py` — US “주도섹터” tab (`/us`): trading-value top 20, gainers (≥ $50M traded) top 20, 19 sector ETFs, written to `data/us-sectors/<NY session>.json`. Universe `pipeline/us_universe.json` (rebuild with `pipeline/make_us_universe.py`), sector/Korean-name map `pipeline/us_sector_map.json` (no mapping → “기타” + English name; never invent Korean names). The scheduler runs it Tue–Sat 07:00 KST for the previous NY session and skips NYSE holidays. `pipeline/verify_us_sectors.py --file …` prints the Yahoo comparison table for PRs.
- `pipeline/run.sh` — entrypoint used by the scheduler and `/admin`.
- `src/lib/market/*`, `src/lib/fx-*.ts`, `src/app/api/now`, `src/app/api/fx` — live Now tab and FX API (Hana Bank quotes, business-day merge).
- `docker/entrypoint.sh` + `docker/seed-briefs/` — first boot copies the sample 2026-11-27 brief into an empty `/data` volume. Persistent holdings and push data live only on that volume.

Do not add live holdings, push subscriptions, `.env`, or `/data` to the repo.

## Core data rules (do not break)

1. **FX source.** USD/KRW and KRW/JPY come from the Hana Bank 고시 on Naver (`FX_USDKRW`, `FX_JPYKRW`). USD/JPY comes from Naver `exchangeWorld/USDJPY`. Previous close = current − change. Do not mix another bank’s quote into the same row.
2. **Business-day merge.** Attach/merge live FX by business day (`attach_fx_live` / `mergeFxLive`). A brief’s FX is **provisional** (`fx.final=false`) until the next business-day Hana row exists. The UI must show a **잠정** badge on that brief (see `src/lib/fx-brief.ts`) and drop the badge once the value is finalized. Rechecks run in the scheduler; do not invent a close.
3. **One FX number on screen.** On `/now`, the FX tile, the macro table, and the triangle panel must show the same Hana value and the same decimal places.
4. **US data for a brief on date D.** Use only US sessions that had already closed by 16:30 KST on D, i.e. US **D-1** daily bars (`cap_us_sessions`). Never put live US intraday prints into a brief or into its insight section. Regenerating later the same day must keep this cap.
5. **Lows, not “all-time”.** For 원/엔 (and similar) lows, say **“YYYY.MM.DD 이후 최저”**. Never say **“역대”** (all-time). Hana history in this repo starts in 2004; earlier data is unknown.
6. **Bank of Korea.** ECOS public sample key `sample` is the default (10 rows per request) unless `ECOS_API_KEY` is set in the environment. If there is no consensus figure, show **자료 없음** — do not fabricate one.

Korean UI copy and typography stay in Korean. Market numbers use the same formatting helpers already in the app (`src/lib/format.ts` and FX formatters).

## Mobile layout

The product is a phone PWA. **No horizontal overflow at 360px and 412px width.** Check `/now`, `/past`, `/future`, brief pages, and the BOK card. Bottom nav must not permanently hide essential content; if a deep-link such as `#bok` can leave a card under the tab bar, fix scroll margin or padding. Prefer wrapping, stacking, or typography tweaks over shrinking text below a readable size.

Service worker cache version lives in `public/sw.js` (`VERSION`). Bump it when shipped assets or shell pages change.

## Out of scope unless the user confirms directly

- Live trading connections, broker API keys, or Phase 2 auto-trading.
- Sending test web-push to production subscribers or subscribing a headless browser on the live site.
- Force-pushing git history, committing secrets, or writing to a production `/data` volume from a cloud agent.


<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Token-saving workflow

Keep replies short. Prefer the tables in `docs/spec.md` and `docs/progress.md` over re-reading the whole tree.

### Stack and layout

| Layer | What |
| --- | --- |
| Web | Next.js 16 App Router, React 19, TypeScript, Tailwind 4, ESLint 9 |
| Pipeline | Python 3.11+ in `pipeline/` (charts need a Korean font) |
| Runtime | Node 22, Docker standalone, persistent `DATA_DIR` (default `./data`, not in git) |
| Dev | `npm run dev` → `http://127.0.0.1:3847` |

| Path | Role |
| --- | --- |
| `src/app/(public)/` | Home `/`, archive, `/brief/[date]` |
| `src/app/(frames)/` | `/past`, `/now`, `/future` |
| `src/app/(us)/` | `/us` US sector tab |
| `src/app/(me)/` | Holdings, watchlist, journal, signals, settings |
| `src/app/admin/` | Admin login and brief tools |
| `src/app/api/` | now, fx, insights, macro, cron, me/*, push, admin |
| `src/lib/` | Market, FX, briefs, scheduler, portfolio, push |
| `src/components/` | UI for frames, me, admin, US |
| `pipeline/` | Daily brief, FX, insights, BOK, US sectors, unittests |
| `scripts/test-market.ts` | Node indicator/strategy tests |
| `public/sw.js` | PWA cache `VERSION` |
| `docs/` | Spec, progress, regenerate procedure |
| `docker/` | Image entrypoint and seed brief |

### Minimal-change rules

- Reuse existing helpers (`src/lib/format.ts`, FX formatters, pipeline modules). Do not add a second implementation of the same rule.
- Keep Korean UI copy. Keep the core data rules above.
- Do not commit `.env`, `.env.*` (except `.env.example`), `data/`, holdings, push subscriptions, or secrets.
- If `docs/spec.md` or `docs/progress.md` is enough to locate the code, do not scan unrelated folders.

### Output limits

- Final reply: **3-line summary + code/diff only**. No extra recap, no file-by-file narration.
- Intermediate notes: one or two sentences. Do not paste whole files.
- Cite only the lines you changed.

### Verification commands

Run from the repo root. Use the same commands in CI (`.github/workflows/ci.yml`).

Install JS and pipeline packages first (`npm ci`, `.venv/bin/pip install -r pipeline/requirements.txt`). `npm run test:pipeline` uses `python3` on `PATH`, so activate `.venv` or put `.venv/bin` first.

```bash
npm run lint
npx tsc --noEmit
npm run test:pipeline
npm run test:market
npm run build
```

Optional quieter local variants (same checks):

```bash
npx eslint --quiet
npx tsc --noEmit --pretty false
.venv/bin/python -m unittest discover -s pipeline -p 'test_*.py' -q
```

