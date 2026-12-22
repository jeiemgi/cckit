// GET /api/health: whether the desk is worth calling. No token, so it reports states and counts only, never
// a title, an id, an email or a setting's value.

import { MAX_ATTEMPTS } from './notice.js';

// The answer when the deploy sets no DESK_VERSION. Must equal compatibility_date in wrangler.jsonc.
export const COMPATIBILITY_DATE = '2026-11-01';
// Each check gives up after this long, so the route answers in under a second when a binding hangs.
const CHECK_TIMEOUT_MS = 700;
const STUCK_MS = 15 * 60 * 1000;

// The check's result, or `failed` when it throws or takes too long.
async function within(check, failed) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(failed), CHECK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([check(), late]);
  } catch {
    return failed;
  } finally {
    clearTimeout(timer);
  }
}

export async function healthReport(env, deps) {
  const now = deps.now();
  const [db, images, notices] = await Promise.all([
    within(async () => {
      await env.DB.prepare('SELECT 1').first();
      return 'ok';
    }, 'error'),
    // A missing key is fine: the head only shows that the bucket answers.
    within(async () => {
      if (!env.IMAGES) return 'missing';
      await env.IMAGES.head('health');
      return 'ok';
    }, 'error'),
    // `failed`: gave up after the last attempt. `stuck`: due more than 15 minutes ago and still not sent.
    within(
      () =>
        env.DB.prepare(
          `SELECT COUNT(CASE WHEN attempts >= ?1 THEN 1 END) AS failed,
                  COUNT(CASE WHEN attempts < ?1 AND next_attempt_at < ?2 THEN 1 END) AS stuck
             FROM notices WHERE delivered_at IS NULL`,
        )
          .bind(MAX_ATTEMPTS, new Date(now.getTime() - STUCK_MS).toISOString())
          .first(),
      null,
    ),
  ]);
  return {
    ok: db === 'ok',
    db,
    images,
    notices: notices && { failed: notices.failed, stuck: notices.stuck },
    version: env.DESK_VERSION || COMPATIBILITY_DATE,
    checked_at: now.toISOString(),
  };
}
