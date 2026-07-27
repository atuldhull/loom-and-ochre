import { adminRecoveryActions } from '../../../../../actions/admin-recovery';
import { ceremonyMethodNotFound, runAdminActionRoute } from '../../../../../server/action-route';
import { RECOVERY_GENERATE_PATH } from '../../../../../server/ceremony-paths';

/**
 * `POST /api/admin/recovery/generate` → `admin.generateRecoveryCodes`.
 *
 * **THE ONLY MOMENT THE PLAINTEXT CODES EXIST.** They are in this response body and nowhere
 * else: not in the database (ten scrypt hashes are), not in a log, not in the `AuditLog` row
 * (which records the COUNT), not in an email. `cache-control: private, no-store` comes from the
 * standard header set, so no proxy and no browser keeps a copy.
 *
 * A reload of `/setup` calls nothing and shows nothing — AC-02.2. Pressing the button a SECOND
 * time revokes all ten previous rows and writes ten new ones in one transaction (AC-02.3).
 */
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return runAdminActionRoute(request, RECOVERY_GENERATE_PATH, async (actionRequest) => {
    const result = await adminRecoveryActions.generateRecoveryCodes(actionRequest);
    return { body: { codes: result.codes } };
  });
}

export const GET = ceremonyMethodNotFound;
export const HEAD = ceremonyMethodNotFound;
export const PUT = ceremonyMethodNotFound;
export const PATCH = ceremonyMethodNotFound;
export const DELETE = ceremonyMethodNotFound;
