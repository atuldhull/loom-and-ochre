import { z } from 'zod';

import { adminRecoveryActions } from '../../../../../actions/admin-recovery';
import {
  ceremonyMethodNotFound,
  parseJsonBody,
  runAdminActionRoute,
} from '../../../../../server/action-route';
import { RECOVERY_ACKNOWLEDGE_PATH } from '../../../../../server/ceremony-paths';
import { genericAdminNotFound } from '../../../../../server/not-found-response';

/**
 * `POST /api/admin/recovery/acknowledge` → `admin.acknowledgeRecoveryCodes`.
 *
 * **ONE FIELD, AND IT IS THE CODE** (AC-02.2, AC-S5). `POST {"acknowledged": true}` does not
 * acknowledge anything: the schema below has no such field, so the body fails to parse and the
 * answer is the generic 404. The server verifies the TENTH code against that row's hash,
 * constant-time — it never takes the client's word for it.
 */
export const dynamic = 'force-dynamic';

/** A generous ceiling: `XXXX-XXXX-XXXX` normalises from anything a human might paste. */
const CODE_MAX = 64;

const AcknowledgeSchema = z.object({ code: z.string().min(1).max(CODE_MAX) });

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const input = await parseJsonBody(request, AcknowledgeSchema);
  if (input === null) return genericAdminNotFound(startedAt);

  return runAdminActionRoute(request, RECOVERY_ACKNOWLEDGE_PATH, async (actionRequest) => {
    await adminRecoveryActions.acknowledgeRecoveryCodes({ code: input.code }, actionRequest);
    return { body: {} };
  });
}

export const GET = ceremonyMethodNotFound;
export const HEAD = ceremonyMethodNotFound;
export const PUT = ceremonyMethodNotFound;
export const PATCH = ceremonyMethodNotFound;
export const DELETE = ceremonyMethodNotFound;
