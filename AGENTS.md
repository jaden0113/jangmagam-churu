# Agent notes — 장마감 츄르 (jangmagam-churu)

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

- Change only the files the task names. Do not refactor, rename, or reformat unrelated code.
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

