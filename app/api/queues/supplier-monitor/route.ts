import { handleCallback } from "@vercel/queue";
import { startQueuedSupplierScan, type MonitorContinuation } from "@/lib/suppliers/sites";

export const maxDuration = 300;

const consume = handleCallback<MonitorContinuation>(async message => {
  if (process.env.VERCEL_ENV !== "production" || typeof message?.domain !== "string" ||
    (message.startedAt !== null && typeof message.startedAt !== "string")) return;
  await startQueuedSupplierScan(message.domain, message.startedAt);
});

export function POST(request: Request) {
  return consume(request);
}
