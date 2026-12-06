import { readFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import { NextResponse } from "next/server";
import { isAuthed } from "@/lib/auth";
import { briefDir, IMAGE_FILES, isDate } from "@/lib/paths";

type Params = { params: Promise<{ date: string }> };

export async function GET(_request: Request, { params }: Params) {
  if (!(await isAuthed())) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }
  const { date } = await params;
  if (!isDate(date)) return NextResponse.json({ error: "날짜가 올바르지 않습니다." }, { status: 400 });
  const zip = new JSZip();
  try {
    for (const file of IMAGE_FILES) {
      const bytes = await readFile(path.join(briefDir(date), file));
      zip.file(file, bytes);
    }
  } catch {
    return NextResponse.json({ error: "차트 파일을 찾지 못했습니다." }, { status: 404 });
  }
  const packed = await zip.generateAsync({ type: "nodebuffer" });
  return new NextResponse(new Uint8Array(packed), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="brief-${date}-images.zip"`,
    },
  });
}
