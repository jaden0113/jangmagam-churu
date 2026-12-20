# Spec — 장마감 츄르

## Stack

| Item | Value |
| --- | --- |
| App | Next.js 16 App Router, React 19, TypeScript, Tailwind 4 |
| Lint / types | ESLint 9 (`eslint.config.mjs`), `tsc --noEmit` |
| Pipeline | Python 3.11+, `pipeline/requirements.txt` |
| Tests | `pipeline/test_*.py`, `scripts/test-market.ts` (Node 22.18+) |
| Runtime data | `DATA_DIR` (default `./data`); not in this repository |
| Deploy shape | Docker standalone, port 3847, volume for runtime data |

## Folders

| Path | Contents |
| --- | --- |
| `src/app/(public)/` | `/`, `/archive`, `/brief/[date]` |
| `src/app/(frames)/` | `/past`, `/now`, `/future` |
| `src/app/(us)/` | `/us` |
| `src/app/(me)/me/` | holdings, watchlist, journal, signals, settings, brief |
| `src/app/admin/` | `/admin`, login, brief editor |
| `src/app/api/` | now, fx, insights, macro, cron, me, push, admin |
| `src/app/chur/` | redirect into frames (`?tab=`) |
| `src/lib/` | briefs, FX, market, scheduler, portfolio, push, US sectors |
| `src/components/` | frames, me, admin, us, shared UI |
| `pipeline/` | generate, Naver/FX, insights, future, BOK, US sectors, tests |
| `pipeline/data/` | Hana KRW/JPY history from 2004 |
| `public/` | PWA assets, `sw.js` |
| `scripts/` | market tests, icons, brief regenerate helper |
| `docker/` | entrypoint, seed brief `2026-11-27` |
| `docs/` | spec, progress, regenerate procedure |
| `magam-shots/` | QA screenshots |

## Routes

| Route | Feature |
| --- | --- |
| `/` | Home dashboard, latest brief summary |
| `/past` | Past close briefs |
| `/now` | Live indices, FX, futures, indicators, strategy, insights |
| `/future` | US calendar reactions, macro board, BOK monthly card |
| `/us` | US trading-value top 20, gainers, 19 sector ETFs |
| `/brief/[date]` | One daily brief + charts |
| `/me/*` | Local holdings, watchlist, trades, signal accuracy, push prefs |
| `/admin` | Generate / edit brief, copy for posting |
| `/api/cron` | `job=kr\|us\|both`, optional `date` / `session` |
| `/api/now`, `/api/fx` | Live Now tab and Hana FX |

## Features

| Feature | Behavior |
| --- | --- |
| Daily brief | Weekday 16:30 KST; KOSPI/KOSDAQ, Samsung/SK hynix, US, FX, rates, oil |
| Insights | Same capped US sessions as the brief |
| FX triangle | USD/KRW, KRW/JPY per 100 yen, USD/JPY; one Hana number on `/now` |
| Provisional FX | `fx.final=false` until next business-day Hana row; UI badge **잠정** |
| US cap | Brief date D uses US D-1 daily bars only (`cap_us_sessions`) |
| Flows / semis | Foreign/institution/retail net buy; Samsung/SK hynix pullback |
| Technical | Daily-bar MA/RSI and related cards |
| Signals | Score 1/5/20 sessions vs baseline (`/me/signals`) |
| Push | Targets, stops, US events, 10y 5%, KRW/JPY jump (keys in env only) |
| US sectors | Tue–Sat 07:00 KST previous NY session; skip NYSE holidays |
| PWA | Installable; bump `public/sw.js` `VERSION` when shell/assets change |
| Mobile | No horizontal overflow at 360px and 412px |

## Data rules

- FX: Hana 고시 on Naver for USD/KRW and KRW/JPY; USD/JPY from Naver `exchangeWorld/USDJPY`
- Previous close = current − change; one bank per row
- Merge live FX by business day (`attach_fx_live` / `mergeFxLive`)
- Lows: **YYYY.MM.DD 이후 최저**; never **역대**
- BOK: public sample key unless `ECOS_API_KEY` is set; missing consensus → **자료 없음**
- KR closes: Naver daily bar; one fetch per symbol per generate run
- US sector Korean names: `pipeline/us_sector_map.json` only; else **기타** + English
- Holidays: `pipeline/market_holidays.json` (KRX/NYSE, 2024–2027)
- Numbers: `src/lib/format.ts` and existing FX formatters

## Out of scope

- Live broker APIs or auto-trading
- Production web-push tests
- Committing runtime data, env files, or secrets
