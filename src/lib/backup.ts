// 데이터 백업: /data 의 포트폴리오 JSON 과 브리핑을 zip 으로 묶는다.
// - GET /api/admin/backup 이 즉석에서 만들어 내려주고,
// - 하루 한 번 /data/backups/snapshot-YYYY-MM-DD.zip 으로 7개를 순환 보관한다.
// 복구는 자동으로 하지 않는다(README 의 '복구 절차' 참고).
import JSZip from "jszip";
import { createHash, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { dataRoot, seoulToday } from "./paths";

export const KEEP_SNAPSHOTS = 7;
/** 볼륨 500MB 중 백업 폴더가 쓸 수 있는 상한(MB). 넘으면 오래된 스냅샷부터 지운다(최신 1개는 항상 남김). */
export const BACKUP_BUDGET_MB = Number(process.env.BACKUP_MAX_MB || 150);

export function backupsDir() {
  return path.join(dataRoot(), "backups");
}

type Entry = { abs: string; rel: string; size: number };

async function walk(root: string, prefix: string, out: Entry[]) {
  let names: string[] = [];
  try {
    names = await readdir(root);
  } catch {
    return;
  }
  for (const name of names.sort()) {
    if (name.endsWith(".tmp") || name.startsWith(".")) continue;
    const abs = path.join(root, name);
    const info = await stat(abs).catch(() => null);
    if (!info) continue;
    if (info.isDirectory()) await walk(abs, `${prefix}${name}/`, out);
    else if (info.isFile()) out.push({ abs, rel: `${prefix}${name}`, size: info.size });
  }
}

export async function collectEntries() {
  const entries: Entry[] = [];
  await walk(path.join(dataRoot(), "portfolio"), "portfolio/", entries);
  await walk(path.join(dataRoot(), "briefs"), "briefs/", entries);
  // 신호 기록(적중률 채점의 원자료). push/ 의 구독 정보는 비밀이라 넣지 않고, macro/ 는 다시 만들 수 있어 넣지 않는다.
  await walk(path.join(dataRoot(), "signals"), "signals/", entries);
  // 코스피·코스닥 투자자별 순매수 일별 기록(과거 값을 다시 받을 수 없어 보관한다). insights.json 은 다시 만들 수 있어 넣지 않는다.
  const flowsLog = path.join(dataRoot(), "insights", "flows-history.json");
  const flowsInfo = await stat(flowsLog).catch(() => null);
  if (flowsInfo?.isFile()) entries.push({ abs: flowsLog, rel: "insights/flows-history.json", size: flowsInfo.size });
  return entries;
}

async function portfolioCounts(entries: Entry[]) {
  const file = entries.find((e) => e.rel === "portfolio/portfolio.json");
  if (!file) return { holdings: 0, watchlist: 0, trades: 0 };
  try {
    const parsed = JSON.parse(await readFile(file.abs, "utf8")) as { holdings?: unknown[]; watchlist?: unknown[]; trades?: unknown[] };
    return { holdings: parsed.holdings?.length ?? 0, watchlist: parsed.watchlist?.length ?? 0, trades: parsed.trades?.length ?? 0 };
  } catch {
    return { holdings: -1, watchlist: -1, trades: -1 };
  }
}

/** zip 을 dest 파일로 만든다(임시 파일에 쓴 뒤 이름을 바꿔 중간 상태가 남지 않게 한다). 개수 요약을 돌려준다. */
export async function writeBackupZip(dest: string) {
  const entries = await collectEntries();
  const zip = new JSZip();
  const counts = await portfolioCounts(entries);
  const briefDates = new Set(entries.filter((e) => e.rel.startsWith("briefs/")).map((e) => e.rel.split("/")[1]));
  const manifest = {
    app: "magam-brief",
    kind: "backup",
    createdAt: new Date().toISOString(),
    createdAtKst: seoulToday(),
    counts: { files: entries.length, briefs: briefDates.size, ...counts },
    files: entries.map((e) => ({ path: e.rel, size: e.size })),
    restore: "README.md '복구 절차' 참고. 이 파일은 자동 복구되지 않습니다.",
  };
  zip.file("MANIFEST.json", JSON.stringify(manifest, null, 2));
  for (const e of entries) {
    zip.file(e.rel, createReadStream(e.abs), { binary: true, compression: /\.(png|zip|jpe?g)$/i.test(e.rel) ? "STORE" : "DEFLATE" });
  }
  await mkdir(path.dirname(dest), { recursive: true });
  const temp = `${dest}.${process.pid}.tmp`;
  try {
    await pipeline(zip.generateNodeStream({ streamFiles: true, compression: "DEFLATE", compressionOptions: { level: 6 } }), createWriteStream(temp));
    await rename(temp, dest);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  const info = await stat(dest);
  return { size: info.size, ...manifest.counts };
}

export type SnapshotInfo = { name: string; size: number };

export async function listSnapshots(): Promise<SnapshotInfo[]> {
  let names: string[] = [];
  try {
    names = await readdir(backupsDir());
  } catch {
    return [];
  }
  const rows: SnapshotInfo[] = [];
  for (const name of names.filter((n) => /^snapshot-\d{4}-\d{2}-\d{2}\.zip$/.test(n)).sort()) {
    const info = await stat(path.join(backupsDir(), name)).catch(() => null);
    if (info) rows.push({ name, size: info.size });
  }
  return rows; // 오래된 것부터
}

/** 7개 순환 + 용량 상한. 가장 새 스냅샷은 지우지 않는다. */
export async function pruneSnapshots() {
  let rows = await listSnapshots();
  const removed: string[] = [];
  const total = () => rows.reduce((sum, r) => sum + r.size, 0);
  while (rows.length > 1 && (rows.length > KEEP_SNAPSHOTS || total() > BACKUP_BUDGET_MB * 1024 * 1024)) {
    const oldest = rows[0];
    await rm(path.join(backupsDir(), oldest.name), { force: true });
    removed.push(oldest.name);
    rows = rows.slice(1);
  }
  return removed;
}

/** 오늘자 스냅샷을 만든다(이미 있으면 덮어씀: 같은 날 마지막 상태). 실패해도 예외를 던지지 않고 메시지를 돌려준다. */
export async function takeSnapshot(): Promise<{ ok: boolean; message: string }> {
  try {
    const name = `snapshot-${seoulToday()}.zip`;
    const result = await writeBackupZip(path.join(backupsDir(), name));
    const removed = await pruneSnapshots();
    return {
      ok: true,
      message: `${name} 저장 ${Math.round(result.size / 1024)}KB (파일 ${result.files}, 브리핑 ${result.briefs}, 보유 ${result.holdings}/관심 ${result.watchlist}/매매 ${result.trades})${removed.length ? ` · 오래된 ${removed.length}개 삭제` : ""}`,
    };
  } catch (error) {
    return { ok: false, message: `스냅샷 실패: ${String(error).slice(0, 200)}` };
  }
}

export function todaySnapshotExists() {
  return existsSync(path.join(backupsDir(), `snapshot-${seoulToday()}.zip`));
}

/** x-backup-token 헤더 검사(시간 일정 비교). 토큰이 설정되지 않았으면 항상 거부. */
export function backupTokenOk(header: string | null) {
  const expected = process.env.BACKUP_TOKEN || "";
  if (!expected || expected.length < 24 || !header) return false;
  const left = createHash("sha256").update(header).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}
