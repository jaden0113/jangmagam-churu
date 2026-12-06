"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BellRing, Plus } from "lucide-react";
import { toast } from "sonner";
import { fmtPct, fmtPrice, tone, type Currency } from "@/lib/format";
import { call, DangerButton, Field, fail, inputClass, PrimaryButton } from "./form-bits";
import { Sheet } from "./sheet";

export type WatchRow = {
  id: string;
  symbol: string;
  name: string;
  currency: Currency;
  targetBuy: number | null;
  targetSell: number | null;
  note: string;
  price: number | null;
  changePct: number | null;
  stale: boolean;
  hit: "buy" | "sell" | null;
  toBuyPct: number | null;
  toSellPct: number | null;
};

export function AddWatchButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const empty = { symbol: "", name: "", targetBuy: "", targetSell: "", note: "" };
  const [form, setForm] = useState(empty);
  const set = (key: keyof typeof empty) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      await call("POST", "/api/me/watchlist", form);
      toast.success("관심 종목에 담았어요.");
      setOpen(false);
      setForm(empty);
      router.refresh();
    } catch (error) {
      fail(error);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-10 items-center gap-1 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground"
      >
        <Plus className="size-4" /> 추가
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="관심 종목 추가">
        <form onSubmit={submit} className="space-y-4">
          <Field label="종목" hint="종목코드나 이름. 예) 000660, SK하이닉스, NVDA">
            <input className={inputClass} value={form.symbol} onChange={(e) => set("symbol")(e.target.value)} autoCapitalize="characters" autoCorrect="off" required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="목표 매수가" hint="이 가격 이하가 되면 알려줘요">
              <input className={inputClass} inputMode="decimal" value={form.targetBuy} onChange={(e) => set("targetBuy")(e.target.value)} />
            </Field>
            <Field label="목표 매도가" hint="이 가격 이상이 되면 알려줘요">
              <input className={inputClass} inputMode="decimal" value={form.targetSell} onChange={(e) => set("targetSell")(e.target.value)} />
            </Field>
          </div>
          <Field label="메모 (선택)">
            <input className={inputClass} value={form.note} onChange={(e) => set("note")(e.target.value)} placeholder="왜 관심 있는지" />
          </Field>
          <PrimaryButton type="submit" pending={pending}>
            {pending ? "시세 확인 중…" : "담기"}
          </PrimaryButton>
        </form>
      </Sheet>
    </>
  );
}

export function WatchList({ rows }: { rows: WatchRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<WatchRow | null>(null);
  const [form, setForm] = useState({ targetBuy: "", targetSell: "", note: "" });
  const [pending, setPending] = useState(false);

  function open(row: WatchRow) {
    setEditing(row);
    setForm({
      targetBuy: row.targetBuy === null ? "" : String(row.targetBuy),
      targetSell: row.targetSell === null ? "" : String(row.targetSell),
      note: row.note,
    });
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!editing) return;
    setPending(true);
    try {
      await call("PATCH", `/api/me/watchlist/${editing.id}`, form);
      toast.success("저장했어요.");
      setEditing(null);
      router.refresh();
    } catch (error) {
      fail(error);
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    if (!editing || !window.confirm(`${editing.name}을(를) 관심 목록에서 뺄까요?`)) return;
    setPending(true);
    try {
      await call("DELETE", `/api/me/watchlist/${editing.id}`);
      setEditing(null);
      router.refresh();
    } catch (error) {
      fail(error);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              onClick={() => open(row)}
              className={`w-full rounded-2xl border px-4 py-4 text-left active:bg-muted/60 ${
                row.hit ? "border-gold bg-gold/10 shadow-[0_0_0_1px_var(--gold)]" : "border-border bg-card"
              }`}
            >
              {row.hit ? (
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-gold">
                  <BellRing className="size-3.5" />
                  {row.hit === "buy" ? "목표 매수가에 닿았어요" : "목표 매도가에 닿았어요"}
                </p>
              ) : null}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold">{row.name}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{row.symbol}</p>
                </div>
                <div className="text-right">
                  <p className="text-base font-semibold tabular-nums">
                    {row.price === null ? "시세 없음" : fmtPrice(row.price, row.currency)}
                  </p>
                  {row.changePct !== null ? (
                    <p className={`text-xs tabular-nums ${tone(row.changePct)}`}>오늘 {fmtPct(row.changePct)}</p>
                  ) : null}
                </div>
              </div>
              {row.targetBuy !== null || row.targetSell !== null ? (
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl bg-muted/60 px-3 py-2">
                    <p className="text-muted-foreground">목표 매수가</p>
                    <p className="mt-0.5 tabular-nums">
                      {row.targetBuy === null ? "-" : fmtPrice(row.targetBuy, row.currency)}
                    </p>
                    {row.toBuyPct !== null && row.hit !== "buy" ? (
                      <p className="tabular-nums text-muted-foreground">지금보다 {fmtPct(row.toBuyPct, 1)}</p>
                    ) : null}
                  </div>
                  <div className="rounded-xl bg-muted/60 px-3 py-2">
                    <p className="text-muted-foreground">목표 매도가</p>
                    <p className="mt-0.5 tabular-nums">
                      {row.targetSell === null ? "-" : fmtPrice(row.targetSell, row.currency)}
                    </p>
                    {row.toSellPct !== null && row.hit !== "sell" ? (
                      <p className="tabular-nums text-muted-foreground">지금보다 {fmtPct(row.toSellPct, 1)}</p>
                    ) : null}
                  </div>
                </div>
              ) : null}
              {row.note ? <p className="mt-3 text-xs leading-5 text-muted-foreground">{row.note}</p> : null}
            </button>
          </li>
        ))}
      </ul>

      <Sheet open={editing !== null} onClose={() => setEditing(null)} title={editing ? `${editing.name} 수정` : ""}>
        {editing ? (
          <form onSubmit={save} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="목표 매수가">
                <input className={inputClass} inputMode="decimal" value={form.targetBuy} onChange={(e) => setForm((f) => ({ ...f, targetBuy: e.target.value }))} />
              </Field>
              <Field label="목표 매도가">
                <input className={inputClass} inputMode="decimal" value={form.targetSell} onChange={(e) => setForm((f) => ({ ...f, targetSell: e.target.value }))} />
              </Field>
            </div>
            <Field label="메모">
              <input className={inputClass} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
            </Field>
            <PrimaryButton type="submit" pending={pending}>
              저장
            </PrimaryButton>
            <DangerButton type="button" onClick={remove} disabled={pending}>
              관심 목록에서 빼기
            </DangerButton>
          </form>
        ) : null}
      </Sheet>
    </>
  );
}
