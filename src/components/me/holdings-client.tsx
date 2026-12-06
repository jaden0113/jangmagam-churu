"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { fmtNum, fmtPct, fmtPrice, fmtSignedMoney, fmtSignedKrw, tone, type Currency } from "@/lib/format";
import { call, DangerButton, Field, fail, inputClass, PrimaryButton } from "./form-bits";
import { Sheet } from "./sheet";

export type HoldingRow = {
  id: string;
  symbol: string;
  name: string;
  qty: number;
  avgPrice: number;
  currency: Currency;
  price: number;
  priceMissing: boolean;
  dayChangePct: number;
  value: number;
  pnl: number;
  pnlPct: number;
  valueKrw: number;
  pnlKrw: number;
  weight: number;
};

function CurrencyPick({ value, onChange }: { value: Currency | ""; onChange: (value: Currency | "") => void }) {
  const options: { id: Currency | ""; label: string }[] = [
    { id: "", label: "자동" },
    { id: "KRW", label: "원화" },
    { id: "USD", label: "달러" },
  ];
  return (
    <div className="grid grid-cols-3 gap-2">
      {options.map((option) => (
        <button
          key={option.id || "auto"}
          type="button"
          onClick={() => onChange(option.id)}
          className={`h-11 rounded-xl border text-sm ${
            value === option.id ? "border-gold bg-gold/10 text-gold" : "border-border text-muted-foreground"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function AddHoldingButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [form, setForm] = useState({ symbol: "", name: "", qty: "", avgPrice: "", currency: "" as Currency | "" });
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      await call("POST", "/api/me/holdings", { ...form, currency: form.currency || undefined });
      toast.success("보유 종목을 추가했어요.");
      setOpen(false);
      setForm({ symbol: "", name: "", qty: "", avgPrice: "", currency: "" });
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
      <Sheet open={open} onClose={() => setOpen(false)} title="보유 종목 추가">
        <form onSubmit={submit} className="space-y-4">
          <Field label="종목" hint="종목코드나 이름을 넣어요. 예) 005930, 삼성전자, AAPL, 엔비디아. 코스닥은 6자리 코드면 자동으로 찾아요.">
            <input className={inputClass} value={form.symbol} onChange={(e) => set("symbol")(e.target.value)} placeholder="005930" autoCapitalize="characters" autoCorrect="off" required />
          </Field>
          <Field label="이름 (선택)" hint="비워 두면 시세에서 가져와요.">
            <input className={inputClass} value={form.name} onChange={(e) => set("name")(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="수량">
              <input className={inputClass} inputMode="decimal" value={form.qty} onChange={(e) => set("qty")(e.target.value)} placeholder="10" required />
            </Field>
            <Field label="평균 매수가">
              <input className={inputClass} inputMode="decimal" value={form.avgPrice} onChange={(e) => set("avgPrice")(e.target.value)} placeholder="70000" required />
            </Field>
          </div>
          <Field label="통화" hint="자동이면 시세 기준으로 원화/달러를 정해요.">
            <CurrencyPick value={form.currency} onChange={(value) => setForm((f) => ({ ...f, currency: value }))} />
          </Field>
          <PrimaryButton type="submit" pending={pending}>
            {pending ? "시세 확인 중…" : "추가하기"}
          </PrimaryButton>
        </form>
      </Sheet>
    </>
  );
}

export function HoldingList({ rows }: { rows: HoldingRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<HoldingRow | null>(null);
  const [form, setForm] = useState({ name: "", qty: "", avgPrice: "", currency: "KRW" as Currency });
  const [pending, setPending] = useState(false);

  function open(row: HoldingRow) {
    setEditing(row);
    setForm({ name: row.name, qty: String(row.qty), avgPrice: String(row.avgPrice), currency: row.currency });
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!editing) return;
    setPending(true);
    try {
      await call("PATCH", `/api/me/holdings/${editing.id}`, form);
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
    if (!editing) return;
    if (!window.confirm(`${editing.name}을(를) 보유 목록에서 삭제할까요?\n매매 기록은 그대로 남아요.`)) return;
    setPending(true);
    try {
      await call("DELETE", `/api/me/holdings/${editing.id}`);
      toast.success("삭제했어요.");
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
              className="w-full rounded-2xl border border-border bg-card px-4 py-4 text-left active:bg-muted/60"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold">{row.name}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {row.symbol} · {fmtNum(row.qty, row.qty % 1 ? 4 : 0)}주 · 평단 {fmtPrice(row.avgPrice, row.currency)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-base font-semibold tabular-nums">{fmtPrice(row.price, row.currency)}</p>
                  <p className={`text-xs tabular-nums ${tone(row.dayChangePct)}`}>
                    {row.priceMissing ? "시세 없음" : `오늘 ${fmtPct(row.dayChangePct)}`}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex items-end justify-between border-t border-border/70 pt-3">
                <div>
                  <p className="text-xs text-muted-foreground">평가금액</p>
                  <p className="text-sm tabular-nums">
                    {fmtPrice(row.value, row.currency)}
                    {row.currency === "USD" ? <span className="text-muted-foreground"> · {fmtNum(Math.round(row.valueKrw))}원</span> : null}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">손익 · 비중 {fmtNum(row.weight, 1)}%</p>
                  <p className={`text-sm font-semibold tabular-nums ${tone(row.pnl)}`}>
                    {fmtSignedMoney(row.pnl, row.currency)} ({fmtPct(row.pnlPct)})
                  </p>
                </div>
              </div>
            </button>
          </li>
        ))}
      </ul>

      <Sheet open={editing !== null} onClose={() => setEditing(null)} title={editing ? `${editing.name} 수정` : ""}>
        {editing ? (
          <form onSubmit={save} className="space-y-4">
            <p className="text-xs text-muted-foreground">
              {editing.symbol} · 현재 평가손익 {fmtSignedKrw(editing.pnlKrw)}
            </p>
            <Field label="이름">
              <input className={inputClass} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="수량">
                <input className={inputClass} inputMode="decimal" value={form.qty} onChange={(e) => setForm((f) => ({ ...f, qty: e.target.value }))} required />
              </Field>
              <Field label="평균 매수가">
                <input className={inputClass} inputMode="decimal" value={form.avgPrice} onChange={(e) => setForm((f) => ({ ...f, avgPrice: e.target.value }))} required />
              </Field>
            </div>
            <Field label="통화">
              <CurrencyPick value={form.currency} onChange={(value) => value && setForm((f) => ({ ...f, currency: value }))} />
            </Field>
            <PrimaryButton type="submit" pending={pending}>
              저장
            </PrimaryButton>
            <Link
              href={`/me/journal?symbol=${encodeURIComponent(editing.symbol)}`}
              className="flex h-12 items-center justify-center rounded-xl border border-border text-base"
            >
              이 종목 매매 기록 남기기
            </Link>
            <DangerButton type="button" onClick={remove} disabled={pending}>
              보유 목록에서 삭제
            </DangerButton>
            <p className="text-xs leading-5 text-muted-foreground">
              수량·평단을 직접 고치면 매매 기록은 바뀌지 않아요. 새로 산 건 &lsquo;매매 기록&rsquo;으로 남기면 평단이 자동 계산돼요.
            </p>
          </form>
        ) : null}
      </Sheet>
    </>
  );
}
