// 프로세스끼리도 통하는 파일 잠금. 서버 안 스케줄러와 외부 /api/cron 이 서로 다른 프로세스(또는 겹친 배포)에서 돌아도
// 미국장 작업을 한 번에 하나만 돌게 한다. 잠금 파일은 O_EXCL(wx) 로 만들고, 안에 pid·시작 시각·임의 id 를 적는다.
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, stat, unlink } from "node:fs/promises";
import path from "node:path";

export type LockOptions = {
  /** 이보다 오래된 잠금은 주인이 살아 있어도 남은 잠금으로 본다(작업 제한 시간 4분보다 넉넉하게). */
  staleMs?: number;
  now?: () => number;
  pid?: number;
  isAlive?: (pid: number) => boolean;
};

export type LockHandle = { release: () => Promise<void> };

const DEFAULT_STALE_MS = 10 * 60_000;

export function pidAlive(pid: number) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: 다른 사용자의 프로세스라 살아 있는 것으로 본다.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

type LockBody = { pid?: number; at?: number; id?: string };

async function readLock(file: string): Promise<{ body: LockBody; mtimeMs: number } | null> {
  try {
    const [text, info] = await Promise.all([readFile(file, "utf8"), stat(file)]);
    let body: LockBody = {};
    try {
      body = JSON.parse(text) as LockBody;
    } catch {
      body = {};
    }
    return { body, mtimeMs: info.mtimeMs };
  } catch {
    return null;
  }
}

async function isStale(file: string, staleMs: number, now: number, isAlive: (pid: number) => boolean) {
  const lock = await readLock(file);
  if (!lock) return false; // 그사이 풀렸다
  const at = typeof lock.body.at === "number" ? lock.body.at : lock.mtimeMs;
  if (now - at > staleMs) return true;
  // 내용을 아직 못 적은 잠금(만든 직후)은 파일 시각으로만 판단한다.
  if (typeof lock.body.pid !== "number") return now - lock.mtimeMs > staleMs;
  return !isAlive(lock.body.pid);
}

/**
 * 잠금을 잡으면 release 를 돌려주고, 다른 쪽이 잡고 있으면 null.
 * 남은 잠금(주인 프로세스가 죽었거나 staleMs 보다 오래됨)은 지우고 다시 잡는다.
 */
export async function acquireFileLock(file: string, options: LockOptions = {}): Promise<LockHandle | null> {
  const staleMs = options.staleMs ?? DEFAULT_STALE_MS;
  const now = options.now ?? Date.now;
  const pid = options.pid ?? process.pid;
  const isAlive = options.isAlive ?? pidAlive;
  await mkdir(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    const id = randomUUID();
    try {
      const handle = await open(file, "wx");
      try {
        await handle.writeFile(JSON.stringify({ pid, at: now(), id }), "utf8");
      } finally {
        await handle.close();
      }
      return {
        release: async () => {
          // 내가 잡은 잠금일 때만 지운다(오래된 잠금으로 보고 다른 쪽이 새로 잡았을 수 있다).
          const lock = await readLock(file);
          if (lock && lock.body.id === id) await unlink(file).catch(() => undefined);
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (!(await isStale(file, staleMs, now(), isAlive))) return null;
    await unlink(file).catch(() => undefined);
  }
  return null;
}
