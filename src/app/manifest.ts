import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/me",
    name: "장마감 츄르 · 내 투자",
    short_name: "장마감 츄르",
    description: "홈 · 츄르(과거 마감 분석·현재 모니터링과 전략·미래 이벤트 영향과 확률) · 내 자산(보유·관심 종목, 매매 기록, 알림 설정, 신호 적중률)을 한곳에서 봅니다.",
    lang: "ko",
    dir: "ltr",
    start_url: "/me",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0e1114",
    theme_color: "#0e1114",
    categories: ["finance", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "츄르 · 현재 모니터링", short_name: "츄르", url: "/now", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "츄르 · 미래 이벤트 확률", short_name: "미래", url: "/future", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "내 자산 · 보유 종목", short_name: "보유", url: "/me/holdings", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "관심 종목", short_name: "관심", url: "/me/watchlist", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "매매 기록", short_name: "매매", url: "/me/journal", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
