// 스케줄러 로그 한 줄을 파일(/data/logs/scheduler.log)과 표준 출력(Railway 로그)에 함께 남긴다.
// 비밀(비밀번호·토큰·키)은 어느 쪽에도 쓰지 않는다: 환경 변수 중 이름에 PASSWORD/SECRET/TOKEN/API_KEY/URL(DATABASE_URL 등) 등이 들어간 값과
// "Bearer <토큰>" 모양은 [REDACTED] 로 바꾼다. node 만으로 돌아가게 가져오는 모듈은 node: 내장뿐이다(테스트용).
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

const SENSITIVE_NAME = /(PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PRIVATE|VAPID|CREDENTIAL|URL)/i;
const MIN_SECRET_LENGTH = 6;

export function redactSecrets(line: string, env: Record<string, string | undefined> = process.env): string {
  let out = line;
  for (const [name, value] of Object.entries(env)) {
    if (value && value.length >= MIN_SECRET_LENGTH && SENSITIVE_NAME.test(name)) out = out.split(value).join("[REDACTED]");
  }
  return out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[REDACTED]");
}

/** 서울 시각 "YYYY-MM-DD HH:MM:SS". */
export function seoulStamp(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(now);
}

export type SchedulerLogOptions = {
  /** 표준 출력 쪽(기본 console.log) */
  out?: (text: string) => void;
  now?: Date;
  env?: Record<string, string | undefined>;
};

/** 파일에는 "<시각> <줄>", 표준 출력에는 "[scheduler] <시각> <줄>"(줄바꿈은 " / " 로 한 줄). 돌려주는 값은 파일에 쓴 줄. */
export async function appendSchedulerLog(dir: string, line: string, options: SchedulerLogOptions = {}): Promise<string> {
  const safe = redactSecrets(line, options.env);
  const text = `${seoulStamp(options.now)} ${safe}`;
  await mkdir(dir, { recursive: true });
  await appendFile(path.join(dir, "scheduler.log"), `${text}\n`, "utf8");
  (options.out ?? ((t: string) => console.log(t)))(`[scheduler] ${text.replace(/\s*\n\s*/g, " / ")}`);
  return text;
}
