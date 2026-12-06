import { readFile } from "node:fs/promises";
import path from "node:path";
import { briefDir, IMAGE_FILES, isDate } from "@/lib/paths";

type Params = { params: Promise<{ date: string; file: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { date, file } = await params;
  if (!isDate(date) || !IMAGE_FILES.includes(file as (typeof IMAGE_FILES)[number])) {
    return new Response("찾을 수 없습니다.", { status: 404 });
  }
  try {
    const bytes = await readFile(path.join(briefDir(date), file));
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=300",
      },
    });
  } catch {
    return new Response("찾을 수 없습니다.", { status: 404 });
  }
}
