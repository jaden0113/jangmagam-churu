"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { fmtNum, fmtPct, fmtPrice, fmtSignedMoney, tone, type Currency } from "@/lib/format";
import { call, Field, fail, inputClass, PrimaryButton, todayKst } from "./form-bits";
import { Sheet } from "./sheet";

export type TradeRow = {
  id: string;
  date: string;
  symbol: string;
  name: string;
  side: "buy" | "sell";
  qty: number;
  price: number;
  currency: Currency;
  memo: string;
  appliedToHoldings: boolean;
  realizedPnl: number | null;
};

export function AddTradeButton({
  prefillSymbol,
  held,
  label = "기록",
  className = "flex h-10 items-center gap-1 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground",
}: {
  prefillSymbol?: string;
  held: { symbol: string; name: string }[];
  label?: string;
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(Boolean(prefillSymbol));
  const [pending, setPending] = useState(false);
  const [form, setForm] = useState({
    date: todayKst(),
    symbol: prefillSymbol ?? "",
    side: "buy" as "buy" | "sell",
    qty: "",
    price: "",
    memo: "",
    apply: true,
  });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      await call("POST", "/api/me/trades", { ...form, apply: form.apply });
      toast.success("매매 기록을 남겼어요.");
      setOpen(false);
      setForm({ date: todayKst(), symbol: "", side: "buy", qty: "", price: "", memo: "", apply: true });
      router.replace("/me/journal");
      router.refresh();
    } catch (error) {
      fail(error);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        <Plus className="size-4" /> {label}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="매매 기록 남기기">
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {(["buy", "sell"] as const).map((side) => (
              <button
                key={side}
                type="button"
                onClick={() => setForm((f) => ({ ...f, side }))}
                className={`h-12 rounded-xl border text-base font-semibold ${
                  form.side === side
                    ? side === "buy"
                      ? "border-up bg-up/15 text-up"
                      : "border-down bg-down/15 text-down"
                    : "border-border text-muted-foreground"
                }`}
              >
                {side === "buy" ? "매수" : "매도"}
              </button>
            ))}
          </div>
          <Field label="날짜">
            <input className={inputClass} type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} required />
          </Field>
          <Field label="종목" hint="종목코드나 이름. 보유 종목은 아래에서 골라도 돼요.">
            <input className={inputClass} value={form.symbol} onChange={(e) => setForm((f) => ({ ...f, symbol: e.target.value }))} autoCapitalize="characters" autoCorrect="off" required />
          </Field>
          {held.length ? (
            <div className="-mt-2 flex flex-wrap gap-2">
              {held.map((h) => (
                <button
                  key={h.symbol}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, symbol: h.symbol }))}
                  className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground"
                >
                  {h.name}
                </button>
              ))}
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Field label="수량">
              <input className={inputClass} inputMode="decimal" value={form.qty} onChange={(e) => setForm((f) => ({ ...f, qty: e.target.value }))} required />
            </Field>
            <Field label="체결가">
              <input className={inputClass} inputMode="decimal" value={form.price} onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))} required />
            </Field>
          </div>
          <Field label="이유 / 메모" hint="왜 샀는지, 팔았는지 적어 두면 나중에 복기하기 좋아요.">
            <textarea
              className={`${inputClass} h-28 py-3`}
              value={form.memo}
              onChange={(e) => setForm((f) => ({ ...f, memo: e.target.value }))}
              maxLength={1000}
            />
          </Field>
          <label className="flex items-start gap-3 rounded-xl bg-muted/60 px-3 py-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-5 accent-[var(--gold)]"
              checked={form.apply}
              onChange={(e) => setForm((f) => ({ ...f, apply: e.target.checked }))}
            />
            <span>
              보유 종목에 반영하기
              <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                매수하면 수량과 평균 매수가가 다시 계산되고, 매도하면 수량이 줄어요. 이미 보유 종목에 넣은 과거 거래는 끄고 기록만 남기세요.
              </span>
            </span>
          </label>
          <PrimaryButton type="submit" pending={pending}>
            {pending ? "저장 중…" : "기록 저장"}
          </PrimaryButton>
        </form>
      </Sheet>
    </>
  );
}

export function TradeList({ rows }: { rows: TradeRow[] }) {
  const router = useRouter();

  async function remove(row: TradeRow) {
    if (!window.confirm("이 기록을 지울까요?\n보유 수량과 평단은 바뀌지 않아요.")) return;
    try {
      await call("DELETE", `/api/me/trades/${row.id}`);
      router.refresh();
    } catch (error) {
      fail(error);
    }
  }

  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.id} className="rounded-2xl border border-border bg-card px-4 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm">
                <span
                  className={`rounded-md px-1.5 py-0.5 text-xs font-semibold ${
                    row.side === "buy" ? "bg-up/15 text-up" : "bg-down/15 text-down"
                  }`}
                >
                  {row.side === "buy" ? "매수" : "매도"}
                </span>
                <span className="truncate font-semibold">{row.name}</span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {row.date.replaceAll("-", ".")} · {row.symbol}
              </p>
            </div>
            <button
              type="button"
              onClick={() => remove(row)}
              aria-label="기록 삭제"
              className="flex size-9 items-center justify-center rounded-full text-muted-foreground active:bg-muted"
            >
              <Trash2 className="size-4" />
            </button>
          </div>
          <p className="mt-3 text-sm tabular-nums">
            {fmtNum(row.qty, row.qty % 1 ? 4 : 0)}주 × {fmtPrice(row.price, row.currency)} ={" "}
            <b>{fmtPrice(row.qty * row.price, row.currency)}</b>
          </p>
          {row.realizedPnl !== null ? (
            <p className={`mt-1 text-xs tabular-nums ${tone(row.realizedPnl)}`}>
              실현손익 {fmtSignedMoney(row.realizedPnl, row.currency)}
              {row.price && row.realizedPnl !== 0
                ? ` (${fmtPct((row.realizedPnl / (row.qty * row.price - row.realizedPnl)) * 100)})`
                : ""}
            </p>
          ) : null}
          {row.memo ? <p className="mt-3 whitespace-pre-wrap rounded-xl bg-muted/60 px-3 py-2.5 text-sm leading-6">{row.memo}</p> : null}
          {!row.appliedToHoldings ? <p className="mt-2 text-[11px] text-muted-foreground">기록만 남김 (보유 종목에는 반영 안 함)</p> : null}
        </li>
      ))}
    </ul>
  );
}
