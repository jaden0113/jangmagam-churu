export function fmtNum(value: number, digits = 0) {
  if (!Number.isFinite(value)) return "-";
  return value.toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export type Currency = "KRW" | "USD";

export function fmtMoney(value: number, currency: Currency) {
  if (!Number.isFinite(value)) return "-";
  if (currency === "USD") return `$${fmtNum(value, 2)}`;
  return `${fmtNum(Math.round(value))}원`;
}

export function fmtKrw(value: number) {
  return fmtMoney(value, "KRW");
}

/** Price with the precision that suits each currency (KRW whole won, USD cents). */
export function fmtPrice(value: number, currency: Currency) {
  return fmtMoney(value, currency);
}

export function fmtSigned(value: number, digits = 0) {
  if (!Number.isFinite(value)) return "-";
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${fmtNum(Math.abs(value), digits)}`;
}

export function fmtSignedKrw(value: number) {
  if (!Number.isFinite(value)) return "-";
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${fmtNum(Math.abs(Math.round(value)))}원`;
}

export function fmtSignedMoney(value: number, currency: Currency) {
  if (currency === "KRW") return fmtSignedKrw(value);
  if (!Number.isFinite(value)) return "-";
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}$${fmtNum(Math.abs(value), 2)}`;
}

export function fmtPct(value: number, digits = 2) {
  if (!Number.isFinite(value)) return "-";
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${fmtNum(Math.abs(value), digits)}%`;
}

/** Korean convention: red = up, blue = down. */
export function tone(value: number) {
  if (value > 0) return "text-up";
  if (value < 0) return "text-down";
  return "text-muted-foreground";
}
