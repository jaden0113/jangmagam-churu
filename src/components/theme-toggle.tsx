"use client";

import { useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";

function useMounted() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const ready = useMounted();
  const dark = ready && resolvedTheme === "dark";
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-11 min-h-[44px] min-w-[44px] px-3"
      onClick={() => setTheme(dark ? "light" : "dark")}
      aria-label={dark ? "밝은 화면으로 전환" : "어두운 화면으로 전환"}
    >
      {ready ? (dark ? "밝게" : "어둡게") : "화면"}
    </Button>
  );
}
