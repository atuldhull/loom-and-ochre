import { appendFileSync } from 'node:fs';

import type { AlertChannel, AlertDeliveryEvent, AlertPort } from '@repo/core/alerts';

/**
 * adapters/local/alert-sink — the DEV/TEST alert channel (phase 33d §2.4).
 *
 * canon §3: an adapter, not `core/`. "Local" is not a vendor — this is `node:fs`, the same reason
 * `node-crypto.ts` lives here. **The 33c/33d prompt names it `adapters/dev/alert-sink.ts`; there is
 * no `adapters/dev` package on disk, and a file-writing sink IS Node-stdlib = "local", so it lives
 * in the existing `@repo/adapter-local` rather than spinning up a new workspace package.** Flagged.
 *
 * It appends ONE JSON line per delivery — `alertEventId`, `type`, `channel`, `createdAt`, `sentAt` —
 * to a log file and echoes it. **This is how the ≤60-second path is MEASURED, not eyeballed**
 * (`sentAt − createdAt` is right there in every line). The real channels — Resend email, Better
 * Stack phone — are 33e and slot in behind the same `AlertPort`; `core/` never learns their names.
 */

export function createDevAlertSink(
  logPath: string,
  now: () => Date = () => new Date(),
): AlertPort {
  return {
    deliver(event: AlertDeliveryEvent, channel: AlertChannel): Promise<void> {
      const line = JSON.stringify({
        alertEventId: event.alertEventId,
        type: event.type,
        channel,
        createdAt: event.createdAt.toISOString(),
        // The instant of "delivery" — the measured end of the ≤60 s window.
        sentAt: now().toISOString(),
      });
      appendFileSync(logPath, `${line}\n`, 'utf8');
      process.stdout.write(`${line}\n`);
      return Promise.resolve();
    },
  };
}
