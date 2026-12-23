# Progress — 장마감 츄르

## Current status

| Area | Status | Notes |
| --- | --- | --- |
| Home dashboard | shipped | v17 |
| Past / Now / Future | shipped | frames + `/chur` redirect |
| Daily close brief | shipped | 16:30 KST; Naver daily-bar snapshot (v19.2) |
| Technical analysis | shipped | v18 |
| US sectors `/us` | shipped | v19; empty Yahoo close fallback (v19.1) |
| FX triangle + 잠정 | shipped | Hana quotes; business-day merge |
| Insights / macro / BOK | shipped | capped US data; missing consensus → 자료 없음 |
| Holdings / watchlist / journal | shipped | runtime `DATA_DIR` only |
| Signal accuracy | shipped | `/me/signals` |
| Web Push | shipped | VAPID via env; not in repo |
| Admin | shipped | generate / edit / copy |
| PWA | shipped | `public/sw.js` `VERSION` v21 |
| Docker | shipped | standalone + seed brief |
| Pipeline tests | shipped | `npm run test:pipeline` |
| Market tests | shipped | `npm run test:market` |
| GitHub CI | adding | lint, tsc, tests, build |
| Agent spec / progress | adding | `docs/spec.md`, this file |

## Next tasks

| ID | Type | Task |
| --- | --- | --- |
| T1 | chore | Land CI on `main` (lint, `tsc`, pipeline tests, market tests, build) |
| T2 | chore | Keep `AGENTS.md` / `docs/spec.md` / `docs/progress.md` in sync when routes or commands change |
| T3 | improve | Extend `pipeline/market_holidays.json` past 2027 before that calendar ends |
| T4 | improve | 360/412 overflow audit done: snapshot 3-up cards stack below 380px; wide tables scroll inside cards |
| T5 | improve | Bump `public/sw.js` `VERSION` whenever shipped shell pages or static assets change |
| T6 | bugfix | If brief tiles, TA last bar, and insights disagree on a KR close, regenerate from the Naver daily-bar snapshot (see `docs/regenerate-briefs.md`) |
| T7 | bugfix | If a US session JSON is missing after 07:00 KST retries, backfill that NY date only; do not invent closes |
| T8 | improve | [x] 완료 — Home layout: drop the duplicate KOSPI tile for a 2×4 grid; `gap-2.5`; date/secondary labels ≥13px; tile labels 14px; `원/달러` + `잠정` pill with `gap-1.5` |
| T9 | improve | [x] 완료 — Touch targets: `밝게` toggle ≥44×44; footer links ≥44px; hash tiles (`#kospi`/`#samsung`/`#us`) open the matching `<details>` |
| T10 | improve | [x] 완료 — Summary hierarchy: split the US / `환율·금리` bullets with `·` separators; `그래서 무엇이 중요한가` open by default with an accent border |
| T11 | improve | [x] 완료 — 상단 모바일 메뉴 `44px` 터치 영역: `지난 마감` 등 링크 `min-h-11` / `min-w-11` (`inline-flex items-center`) |

## Notes

- `잠정` badge spacing could not be visually verified on finalized data; check it on the next provisional (`잠정`) exposure.
- T11: 모바일 상단 메뉴(`지난 마감` 등) 터치 영역은 44×44px 이상. 데스크톱 헤더 높이는 기존 유지.
