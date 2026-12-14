# 장마감 츄르 (Magam Churu)

Korean market-close briefing PWA: a daily close recap plus Past / Now / Future tabs, macro insights, a US indicator board, investor flows, a triangular FX panel, signal-accuracy tracking, and Web Push — built with Grok Bot agents.

한국 주식 장마감 브리핑을 휴대폰에서 바로 볼 수 있는 웹 앱(PWA)입니다. 홈·츄르·내 자산 하단 탭과, 츄르 안의 **과거 / 현재 / 미래** 화면으로 구성되어 있습니다.

라이브: [https://web-production-dc6f681d.up.railway.app](https://web-production-dc6f681d.up.railway.app)

이 프로젝트는 **Grok Bot**(코딩냥이, QA냥이 등 에이전트)과 함께 만들고 있습니다.

> 이 앱의 숫자와 해석은 공개 자료를 바탕으로 한 정리이며 **투자 자문·매매 권유가 아닙니다.** 투자 결정은 본인 책임입니다.

## 주요 기능

- **장마감 브리핑** — 평일 16:30(한국 시간)에 그날의 코스피·코스닥, 삼성전자·SK하이닉스, 미국 지수·금리·유가·환율을 정리한 글을 만듭니다. 끝에는 ‘그래서 무엇이 중요한가’ 인사이트 섹션이 붙습니다.
- **츄르 3탭**
  - **과거** (`/past`) — 지난 마감 브리핑. 날짜를 골라 다시 볼 수 있습니다.
  - **현재** (`/now`) — 지수·환율·선물, 장 상태, 이동평균·RSI 등 지표, 규칙 기반 전략 카드, 오늘의 인사이트, 삼각 환율, 수급·반도체 되돌림, S&P 200일선 주간 보기. 약 90초마다 갱신됩니다.
  - **미래** (`/future`) — 다가오는 FOMC·CPI·PPI·고용 등의 과거 반응 통계, 미국 지표 보드, 한국은행 월간 거시 카드.
- **삼각 환율** — 원/100엔, 원/달러, 달러/엔을 한 표로 보여 주고, 원/엔 급변 알림을 켤 수 있습니다.
- **수급·반도체 되돌림** — 외국인·기관·개인 순매수와, 삼성전자·SK하이닉스의 장중 고점 대비 종가 되돌림.
- **신호 적중률** — 전략 신호를 기록해 1·5·20거래일 뒤 종가로 채점하고, 같은 기간의 ‘그냥 오른 비율’과 비교합니다 (`/me/signals`).
- **푸시 알림** — 목표가·손절·급등락, 미국 지표 30분 전, 10년물 5%, 원/엔 급변 등을 기기에서 받을 수 있습니다(VAPID 키와 브라우저 허용 필요).
- **내 자산** — 보유 종목, 관심 종목, 매매 기록, 신호 적중률, 알림 설정. 이 정보는 서버의 로컬 데이터 디렉터리에만 있고, 저장소에는 포함되지 않습니다.
- **관리 화면** (`/admin`) — 브리핑을 고치거나 다시 만들고, 네이버 블로그에 올릴 제목·차트·본문을 복사할 수 있습니다. 네이버에 자동으로 로그인하거나 대신 발행하지는 않습니다.
- **PWA** — 홈 화면에 추가해 앱처럼 쓸 수 있습니다.

기존 주소(`/now`, `/future`, `/past`, `/me/*`, `/brief/*`)와 알림 링크는 그대로 동작합니다.

## 스택

- 웹: **Next.js 16** (App Router, React 19), TypeScript, Tailwind
- 시세·브리핑 파이프라인: **Python 3.11+** (`pipeline/`)
- 배포: **Docker**, **Railway** (볼륨 `/data`, 상시 프로세스). 서버리스에는 올리지 않습니다.

## 로컬에서 실행하기

Node.js 22, Python 3.11 이상, 한글 폰트(`fonts-noto-cjk`)가 필요합니다. 차트 PNG는 이 폰트로 그립니다.

```bash
python3 -m venv .venv
.venv/bin/pip install -r pipeline/requirements.txt
cp .env.example .env.local
# ADMIN_PASSWORD 와 ADMIN_SESSION_SECRET 을 채웁니다.
npm install
npm run dev
```

사이트는 [http://127.0.0.1:3847](http://127.0.0.1:3847) 입니다. 관리 화면은 [/admin](http://127.0.0.1:3847/admin) 입니다.

개발 서버는 `127.0.0.1`에서 HMR을 열 수 있게 `allowedDevOrigins`에 그 주소를 넣어 두었습니다. 이 설정이 없으면 개발 모드에서 버튼이 동작하지 않을 수 있습니다.

하루 치 브리핑을 직접 만들 때:

```bash
PYTHON_BIN=.venv/bin/python ./pipeline/run.sh 2026-11-27
```

날짜를 생략하면 한국 시간 기준, 오늘 이전의 최근 코스피 거래일을 고릅니다. 그 날 코스피 종가가 없으면 종료 코드 2이고, 파일은 쓰지 않습니다.

테스트:

```bash
npm run test:pipeline   # Python
npm run test:market     # 지표·전략 (Node 22.18+)
```

Docker로 띄울 때:

```bash
cp .env.example .env
# 비밀번호, 세션 시크릿, NEXT_PUBLIC_SITE_URL 등을 채웁니다.
docker compose up -d --build
```

데이터는 `brief-data` 볼륨의 `/data`에 있습니다. 볼륨이 비어 있으면 이미지 안의 2026-11-27 샘플 브리핑을 복사합니다. `NEXT_PUBLIC_SITE_URL`은 빌드 시점에 들어가므로, 공개 주소를 바꾸면 다시 빌드하세요. 관리 화면은 비밀번호만으로 열리므로 공개 인터넷에 둘 때는 HTTPS가 필요합니다.

환경 변수 목록과 설명은 [`.env.example`](./.env.example)을 보세요. 필수 값은 `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `NEXT_PUBLIC_SITE_URL`입니다. 푸시·외부 크론·백업 API를 쓰려면 `VAPID_*`, `CRON_SECRET`, `BACKUP_TOKEN`을 추가로 넣습니다.

## 데이터가 쓰이는 방식

서버가 켜져 있으면 월–금 **16:30 Asia/Seoul**에 그날 브리프를 만듭니다. 이미 있으면 건너뜁니다. 코스피 종가가 아직 없으면 8분 뒤 한 번 더 봅니다. 한국 종가·수급은 저녁에 한 번 더 대조하고, 원/달러는 다음 영업일 고시가 시작되기 전까지 브리핑에 ‘잠정’으로 표시되고, 다음 영업일 고시 행이 생기면 확정값으로 맞춥니다. /now의 환율 타일·매크로 표·삼각 환율은 같은 하나은행 고시 값을 같은 자릿수로 보여 줍니다.

브리핑의 미국 값(S&P, 나스닥, SOX, 금리·유가 등)은 **그 브리핑 날짜의 전날까지 끝난 미국 세션의 확정 종가**만 씁니다. 16:30에 만드는 글에는 아직 열리지 않은 그날 미국장이 들어가지 않으며, 다시 만드는 시각이 달라져도 같은 기준을 유지합니다.

**미국장 탭(/us, 주도섹터)** 은 미국 정규장이 끝난 뒤(겨울 06:00, 서머타임 05:00 KST) 화–토 **07:00 KST**에 전날(뉴욕) 세션 자료를 하루 한 번 만듭니다(07:30·08:30 재시도, 파일이 있으면 건너뜀). 그 세션이 미국 휴장일이면 만들지 않습니다. 대상은 `pipeline/us_universe.json`(S&P 500 ∪ 나스닥 100 ∪ 주요·레버리지 ETF)이고, yfinance 일봉으로 거래대금(종가×거래량) 상위 20, 거래대금 $50M 이상 등락률 상위 20, 섹터 ETF 19개 등락률을 직접 계산해 `data/us-sectors/<세션>.json`에 저장합니다. 섹터·한글 이름은 `pipeline/us_sector_map.json`을 쓰고, 매핑이 없으면 ‘기타’와 영문 이름으로 둡니다. 원화 거래대금은 가장 최근 브리핑의 원/달러(하나은행 고시) 한 값으로 바꿉니다. 장중 갱신은 하지 않습니다.

인스턴스는 하나여야 합니다. 외부 크론만 쓰려면 `ENABLE_SCHEDULER=false`로 두고 16:30 KST에 호출합니다.

```bash
curl -H "Authorization: Bearer $CRON_SECRET" \
  "https://example.com/api/cron?date=2026-11-27"
```

`force=1`을 붙이면 이미 있는 날도 시세를 다시 받습니다. 관리자가 저장한 제목·본문은 그때도 남습니다.

런타임 데이터(`data/` — 브리핑, 보유·관심 종목, 푸시 구독, 신호 기록)는 이 저장소에 넣지 않습니다. 백업은 관리자 세션 또는 `x-backup-token` 헤더로 `GET /api/admin/backup`에서 받을 수 있습니다.

## 데이터 출처

| 자료 | 출처 |
| --- | --- |
| 한국 지수·종목 종가, 수급, 원/달러·원/엔 고시, 유가·달러지수, 달러/엔 | [네이버 금융](https://finance.naver.com) (한국 종가는 KRX 일봉, 환율은 하나은행 고시 등) |
| 미국 지수·일부 금리·선물 | Yahoo Finance (확정 일봉 위주) |
| 미국 국채 2년·10년 수익률 | 미 재무부 일일 par 수익률, 없으면 네이버·FRED |
| 고용·CPI·PPI·JOLTS·정책금리 실제치 | [FRED](https://fred.stlouisfed.org) 공개 CSV |
| 미국 지표 발표 일정 | BLS, 연준 FOMC 일정 |
| 이번 주 시장 예상(컨센서스) | ForexFactory 주간 공개 자료 (해당 주만) |
| ISM 실제치 | ISM이 PR Newswire에 내는 공식 보도자료 제목 |
| 한국은행 물가·GDP·기준금리·반도체 수출 | [한국은행 ECOS](https://ecos.bok.or.kr) Open API (키가 없으면 공개 예시 키 `sample`) |
| 휴장일 | `pipeline/market_holidays.json` (KRX·NYSE, 2024–2027) |

Yahoo는 네이버를 받지 못할 때의 대체로만 쓰는 항목이 있습니다. 시장 예상이 없는 항목은 만들어 내지 않고 ‘자료 없음’으로 둡니다.

원/엔 ‘이후 최저’ 비교에는 `pipeline/data/fx_jpykrw_hana.json`(하나은행 일별 고시 이력, 2004년 4월~)을 씁니다. 자료 시작 이전은 알 수 없으므로 ‘역대 최저’라는 표현은 쓰지 않습니다.

## 면책

장마감 츄르는 공개된 시세와 통계를 재구성해 보여 줄 뿐, **특정 종목의 매수·매도나 투자 상품을 권유하지 않습니다.** 과거 반응 통계와 전략 신호는 추정치이며, 미래 수익을 보장하지 않습니다. 숫자는 출처나 집계 시점에 따라 거래소 공식 값과 다를 수 있습니다. 투자로 인한 손익은 이용자 본인에게 있습니다.

## 라이선스와 기여

개인 프로젝트의 공개 소스입니다. 이슈와 개선 제안은 환영합니다.
