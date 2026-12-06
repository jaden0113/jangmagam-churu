import { createReadStream } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { isAuthed } from "@/lib/auth";
import { backupTokenOk, backupsDir, writeBackupZip } from "@/lib/backup";
import { logScheduler } from "@/lib/pipeline";
import { seoulToday } from "@/lib/paths";

export const dynamic = "force-dynamic";

// 관리자 세션 또는 x-backup-token 헤더로만 열린다. 토큰은 어디에도 기록하지 않는다.
export async function GET(request: Request) {
  const viaToken = backupTokenOk(request.headers.get("x-backup-token"));
  if (!viaToken && !(await isAuthed())) {
    return NextResponse.json({ ok: false, message: "인증되지 않았습니다." }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  const temp = path.join(backupsDir(), `.download-${process.pid}-${Date.now()}.zip`);
  try {
    const result = await writeBackupZip(temp);
    await logScheduler(`백업 내려받기(${viaToken ? "토큰" : "관리자"}) ${Math.round(result.size / 1024)}KB 파일 ${result.files} 브리핑 ${result.briefs}`).catch(() => undefined);
    const stream = createReadStream(temp);
    const cleanup = () => void rm(temp, { force: true });
    stream.on("close", cleanup);
    stream.on("error", cleanup);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        "content-type": "application/zip",
        "content-length": String(result.size),
        "content-disposition": `attachment; filename="magam-backup-${seoulToday()}.zip"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    await rm(temp, { force: true });
    await logScheduler(`백업 실패 ${String(error).slice(0, 160)}`).catch(() => undefined);
    return NextResponse.json({ ok: false, message: "백업을 만들지 못했습니다." }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
