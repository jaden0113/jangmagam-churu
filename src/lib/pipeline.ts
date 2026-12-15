import type { FxCheck } from "./fx-check";
import { spawn } from "node:child_process";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";
import { briefsRoot, dataRoot, pythonBin, repoRoot } from "./paths";

export type PipelineResult = {
  code: number;
  ok: boolean;
  reason?: string;
  message: string;
  date?: string;
  title?: string;
  stderr: string;
};

export async function runPipeline(date?: string): Promise<PipelineResult> {
  const bin = pythonBin();
  if (!existsSync(bin)) {
    return {
      code: 1,
      ok: false,
      reason: "error",
      message: `파이썬을 찾지 못했습니다 (${bin}). PYTHON_BIN 또는 .venv를 확인해 주세요.`,
      stderr: "",
    };
  }
  const script = path.join(repoRoot(), "pipeline/generate.py");
  const args = [script, "--out", briefsRoot()];
  if (date) args.push("--date", date);

  return await new Promise((resolve) => {
    const child = spawn(bin, args, { cwd: repoRoot() });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, 120_000);
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({
        code: 1,
        ok: false,
        reason: "error",
        message: error.message,
        stderr,
      });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const line = stdout
        .trim()
        .split("\n")
        .filter((row) => row.startsWith("{"))
        .pop();
      let payload: { ok?: boolean; reason?: string; message?: string; date?: string; title?: string } = {};
      try {
        payload = line ? JSON.parse(line) : {};
      } catch {
        payload = {};
      }
      const exit = code ?? 1;
      resolve({
        code: exit,
        ok: exit === 0 && payload.ok !== false,
        reason: payload.reason,
        message: payload.message || (exit === 0 ? `${payload.date} 브리프를 만들었습니다.` : "생성에 실패했습니다."),
        date: payload.date,
        title: payload.title,
        stderr: stderr.trim(),
      });
    });
  });
}

export type FutureResult = { ok: boolean; message: string; stderr: string };

/** '미래' 분석(future.json)을 만든다. 실패해도 서버에는 영향이 없다. 최대 4분. */
export async function runFuture(date: string): Promise<FutureResult> {
  const bin = pythonBin();
  if (!existsSync(bin)) return { ok: false, message: `파이썬을 찾지 못했습니다 (${bin}).`, stderr: "" };
  const script = path.join(repoRoot(), "pipeline/future.py");
  if (!existsSync(script)) return { ok: false, message: "future.py가 없습니다.", stderr: "" };
  return await new Promise((resolve) => {
    const child = spawn(bin, [script, "--out", briefsRoot(), "--date", date], { cwd: repoRoot() });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 240_000);
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, message: error.message, stderr });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const line = stdout.trim().split("\n").filter((row) => row.startsWith("{")).pop();
      let payload: { ok?: boolean; message?: string; upcoming?: number } = {};
      try {
        payload = line ? JSON.parse(line) : {};
      } catch {
        payload = {};
      }
      const ok = code === 0 && payload.ok !== false;
      resolve({
        ok,
        message: ok ? `future.json 생성 (예정 이벤트 ${payload.upcoming ?? "?"}건)` : payload.message || "미래 분석 생성에 실패했습니다.",
        stderr: stderr.trim().split("\n").slice(-6).join("\n"),
      });
    });
  });
}

/** 미국 주요 지표 발표 자료(macro.json)를 만든다. 최대 3분. */
export async function runMacro(): Promise<FutureResult> {
  const bin = pythonBin();
  const script = path.join(repoRoot(), "pipeline/macro_events.py");
  if (!existsSync(bin) || !existsSync(script)) return { ok: false, message: "파이썬 또는 macro_events.py가 없습니다.", stderr: "" };
  return await new Promise((resolve) => {
    const child = spawn(bin, [script, "--out", path.join(dataRoot(), "macro")], { cwd: repoRoot() });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 180_000);
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, message: error.message, stderr });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const line = stdout.trim().split("\n").filter((row) => row.startsWith("{")).pop();
      let payload: { ok?: boolean; message?: string; diagnostics?: string[] } = {};
      try {
        payload = line ? JSON.parse(line) : {};
      } catch {
        payload = {};
      }
      const ok = code === 0 && payload.ok !== false;
      // 원문 오류(FRED 등)는 화면에 내보내지 않고 서버 로그에만 남긴다
      if (payload.diagnostics?.length) void logScheduler(`지표 자료 받지 못한 것(화면에는 안내만 표시): ${payload.diagnostics.join(" | ").slice(0, 400)}`).catch(() => undefined);
      resolve({ ok, message: ok ? `macro.json 생성 (${payload.message ?? ""})` : payload.message || "지표 자료 생성에 실패했습니다.", stderr: stderr.trim().split("\n").slice(-6).join("\n") });
    });
  });
}

export type CloseMismatch = { id: string; briefClose: number; briefPrevClose: number; naverClose: number; naverPrevClose: number };
export type VerifyCloseResult = { ok: boolean; message: string; mismatches: CloseMismatch[]; stale: string[]; fx?: FxCheck };

/** 마감 브리프의 한국 종목 종가·전일 종가를 네이버(KRX) 일봉과 대조한다(pipeline/verify_close.py). 최대 1분. */
export async function runVerifyClose(date: string): Promise<VerifyCloseResult> {
  const bin = pythonBin();
  const script = path.join(repoRoot(), "pipeline/verify_close.py");
  if (!existsSync(bin) || !existsSync(script)) return { ok: false, message: "파이썬 또는 verify_close.py가 없습니다.", mismatches: [], stale: [] };
  return await new Promise((resolve) => {
    const child = spawn(bin, [script, "--out", briefsRoot(), "--date", date], { cwd: repoRoot() });
    let stdout = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, message: error.message, mismatches: [], stale: [] });
    });
    child.on("close", () => {
      clearTimeout(timer);
      const line = stdout.trim().split("\n").filter((row) => row.startsWith("{")).pop();
      try {
        const payload = JSON.parse(line ?? "{}") as { ok?: boolean; message?: string; errors?: string[]; mismatches?: CloseMismatch[]; stale?: string[]; fx?: FxCheck };
        resolve({ ok: payload.ok === true, message: payload.message ?? (payload.errors ?? []).join(", "), mismatches: payload.mismatches ?? [], stale: payload.stale ?? [], fx: payload.fx });
      } catch {
        resolve({ ok: false, message: "대조 결과를 읽지 못했습니다.", mismatches: [], stale: [] });
      }
    });
  });
}

export async function logScheduler(line: string) {
  const dir = path.join(dataRoot(), "logs");
  await mkdir(dir, { recursive: true });
  const stamp = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date());
  await appendFile(path.join(dir, "scheduler.log"), `${stamp} ${line}\n`, "utf8");
}

/** 인사이트 스냅샷(/data/insights/insights.json)을 만든다. 실패해도 서버에는 영향이 없다. 최대 3분. */
export async function runInsights(): Promise<FutureResult> {
  const bin = pythonBin();
  const script = path.join(repoRoot(), "pipeline/insights.py");
  if (!existsSync(bin) || !existsSync(script)) return { ok: false, message: "파이썬 또는 insights.py가 없습니다.", stderr: "" };
  return await new Promise((resolve) => {
    const child = spawn(bin, [script, "--out", dataRoot()], { cwd: repoRoot() });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 180_000);
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, message: error.message, stderr });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const line = stdout.trim().split("\n").filter((row) => row.startsWith("{")).pop();
      let payload: { ok?: boolean; errors?: string[] } = {};
      try {
        payload = line ? JSON.parse(line) : {};
      } catch {
        payload = {};
      }
      const ok = (code ?? 1) === 0 && payload.ok !== false;
      resolve({ ok, message: ok ? `인사이트 갱신${payload.errors?.length ? ` (못 받은 자료 ${payload.errors.length}건: ${payload.errors.join(", ").slice(0, 160)})` : ""}` : "인사이트 갱신 실패", stderr: stderr.trim() });
    });
  });
}

export type UsSectorsResult = { ok: boolean; code: number; reason?: string; session?: string; message: string; stderr: string };

/**
 * 미국장 주도섹터 자료(DATA_DIR/us-sectors/<세션>.json)를 만든다(pipeline/us_sectors.py). 최대 4분.
 * session 을 주면 그 미국 세션(뉴욕 날짜), 없으면 가장 최근에 끝난 정규장. 휴장일이면 code 2 로 아무것도 쓰지 않는다.
 */
export async function runUsSectors(session?: string): Promise<UsSectorsResult> {
  const bin = pythonBin();
  const script = path.join(repoRoot(), "pipeline/us_sectors.py");
  if (!existsSync(bin) || !existsSync(script)) return { ok: false, code: 1, message: "파이썬 또는 us_sectors.py가 없습니다.", stderr: "" };
  const args = [script, "--out", path.join(dataRoot(), "us-sectors"), "--briefs", briefsRoot()];
  if (session) args.push("--date", session);
  return await new Promise((resolve) => {
    const child = spawn(bin, args, { cwd: repoRoot() });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 240_000);
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, code: 1, message: error.message, stderr });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const line = stdout.trim().split("\n").filter((row) => row.startsWith("{")).pop();
      let payload: { ok?: boolean; reason?: string; message?: string; session?: string; received?: number; total?: number } = {};
      try {
        payload = line ? JSON.parse(line) : {};
      } catch {
        payload = {};
      }
      const exit = code ?? 1;
      const ok = exit === 0 && payload.ok === true;
      resolve({
        ok,
        code: exit,
        reason: payload.reason,
        session: payload.session,
        message: ok ? `미국장 ${payload.session} 저장 (${payload.received}/${payload.total}종목)` : payload.message || "미국장 자료 생성에 실패했습니다.",
        stderr: stderr.trim().split("\n").slice(-6).join("\n"),
      });
    });
  });
}
