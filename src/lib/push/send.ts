import { sendNotification, setVapidDetails } from "web-push";
import { listSubs, removeSubs } from "./store";
import type { Notice } from "./rules";

let configured = false;

export function pushConfigured() {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

export function vapidPublicKey() {
  return process.env.VAPID_PUBLIC_KEY || "";
}

function configure() {
  if (configured) return true;
  if (!pushConfigured()) return false;
  setVapidDetails(process.env.VAPID_SUBJECT || "https://example.com", process.env.VAPID_PUBLIC_KEY as string, process.env.VAPID_PRIVATE_KEY as string);
  configured = true;
  return true;
}

export type SendResult = { sent: number; removed: number; failed: number };

/** 모든 구독 기기로 보낸다. 만료(404/410)된 구독은 지운다. 구독 주소·키는 로그에 남기지 않는다. */
export async function sendNotice(notice: Pick<Notice, "title" | "body" | "url" | "tag">): Promise<SendResult> {
  if (!configure()) return { sent: 0, removed: 0, failed: 0 };
  const subs = await listSubs();
  const gone: string[] = [];
  let sent = 0;
  let failed = 0;
  const payload = JSON.stringify({ title: notice.title, body: notice.body, url: notice.url, tag: notice.tag });
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, payload, { TTL: 60 * 60, urgency: "high" });
        sent += 1;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.push(sub.endpoint);
        else failed += 1;
      }
    }),
  );
  if (gone.length) await removeSubs(gone);
  return { sent, removed: gone.length, failed };
}
