"use client";

import { useActionState } from "react";
import { regenerateAction, type ActionState } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initial: ActionState = { ok: false, message: "" };

export function GenerateForm({ today }: { today: string }) {
  const [state, action, pending] = useActionState(regenerateAction, initial);
  return (
    <form action={action} className="rounded-2xl border border-border bg-card p-4">
      <h2 className="font-medium">날짜를 지정해 다시 만들기</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        그 날짜의 코스피 종가가 있어야 합니다. 시세와 차트, 생성본 글을 덮어쓰고, 이미 고친 제목과 본문은 남깁니다. 30초 안팎 걸립니다.
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="space-y-1">
          <Label htmlFor="gen-date">날짜</Label>
          <Input id="gen-date" name="date" type="date" defaultValue={today} required className="h-11 text-base" />
        </div>
        <Button type="submit" disabled={pending} className="h-11">
          {pending ? "시세를 받는 중…" : "이 날짜로 생성"}
        </Button>
      </div>
      {state.message ? (
        <p className={`mt-3 whitespace-pre-wrap text-sm leading-6 ${state.ok ? "text-foreground" : "text-destructive"}`}>{state.message}</p>
      ) : null}
    </form>
  );
}
