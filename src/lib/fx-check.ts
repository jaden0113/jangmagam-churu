/** verify_close.py 가 돌려주는 원/달러 대조 결과. pending 은 하나은행 고시회차가 이어지는 중(다음 영업일 행이 아직 없음)이라 고치지 않는다. */
export type FxState = "none" | "unavailable" | "pending" | "ok" | "mismatch";
export type FxCheck = { state: FxState; briefClose?: number; briefPrevClose?: number; naverClose?: number; naverPrevClose?: number };

/** 저녁·아침 재확인에서 원/달러로 할 일: wait(나중에 다시) | done(대조 끝, 표식 기록) | regenerate(다르므로 백업 후 한 번 다시 만든다) */
export function fxAction(fx: FxCheck | undefined): "wait" | "done" | "regenerate" {
  if (!fx) return "wait";
  if (fx.state === "pending") return "wait";
  if (fx.state === "mismatch") return "regenerate";
  return "done";
}

export function fxDetail(fx: FxCheck) {
  return `KRW=X ${fx.briefClose}→${fx.naverClose}(전일 ${fx.briefPrevClose}→${fx.naverPrevClose})`;
}
