/**
 * push-dispatch — fan-out of a "your partner did something" push (migration 0026).
 *
 * Called by Postgres (`pg_net`) from AFTER INSERT triggers on daily_snaps,
 * wishlist (mutual match) and calendar_items. There is no user session to
 * attach, so `verify_jwt = false` in supabase/config.toml and the caller is
 * authenticated by the `X-Internal-Secret` header instead (Vault secret
 * `PUSH_WEBHOOK_SECRET`, injected into this function's env).
 *
 * INVARIANTS
 *  1. Recipients are NEVER taken from the request body — only the couple id and
 *     the acting user are. `get_partner_push_tokens()` resolves the other
 *     partner's live tokens in Postgres, so a caller cannot push to anyone who
 *     is not their current partner.
 *  2. Lockscreen payloads are generic by design. Venue names, snap captions and
 *     calendar notes never leave the device-less surface: anyone glancing at a
 *     locked phone learns *that* something happened, not what.
 *  3. A token Expo reports as `DeviceNotRegistered` is deactivated at the
 *     source, so a reinstall/upgrade does not leave a permanently dead row.
 *
 * Response: `{ ok: true, recipients, sent }` — or `{ ok: false, error }` with a
 * 4xx/5xx status.
 */
import { createClient } from 'npm:@supabase/supabase-js@2';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

const DEFAULT_EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_BATCH_SIZE = 100;
const REQUEST_TIMEOUT_MS = 10_000;

type PushEvent = 'daily_snap' | 'match' | 'calendar_plan';

interface PushPayload {
  title: string;
  body: string;
  route: string;
}

/**
 * Privacy-first copy. Must stay in sync with NOTIFICATION_ROUTES in
 * lib/notifications.ts — the client refuses to navigate anywhere else.
 */
const PAYLOADS: Record<PushEvent, PushPayload> = {
  daily_snap: {
    title: 'New Daily Snap',
    body: 'Your partner sent you a snap',
    route: '/(tabs)',
  },
  match: {
    title: "It's a Match!",
    body: 'You both liked a new date spot',
    route: '/(tabs)/wishlist',
  },
  calendar_plan: {
    title: 'New Date Plan',
    body: 'Your partner added a plan to your calendar',
    route: '/(tabs)/calendar',
  },
};

interface DispatchBody {
  event?: unknown;
  couple_id?: unknown;
  actor_user_id?: unknown;
}

interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  data: { route: string };
  sound: 'default';
  priority: 'high';
}

interface ExpoTicket {
  status?: string;
  details?: { error?: string };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/**
 * Constant-time string comparison. Length is compared first (it is not secret —
 * the header is only ever checked against one known value) and the content is
 * then folded into a single XOR accumulator, so the comparison time does not
 * leak how many leading characters matched.
 */
function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  if (left.length !== right.length) return false;

  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left[i] ^ right[i];
  }
  return diff === 0;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPushEvent(value: unknown): value is PushEvent {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PAYLOADS, value);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function chunk<T>(items: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method !== 'POST') {
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  }

  // ── Auth: X-Internal-Secret (constant time) ─────────────────────────────
  const expectedSecret = Deno.env.get('PUSH_WEBHOOK_SECRET') ?? '';
  const providedSecret =
    request.headers.get('X-Internal-Secret') ?? request.headers.get('x-internal-secret') ?? '';

  if (expectedSecret.length === 0) {
    // Misconfiguration, not a client error: never accept a request when the
    // function has no secret to compare against.
    return json({ ok: false, error: 'missing_push_webhook_secret' }, 500);
  }
  if (providedSecret.length === 0 || !timingSafeEqual(providedSecret, expectedSecret)) {
    return json({ ok: false, error: 'unauthorized' }, 401);
  }

  // ── Body ────────────────────────────────────────────────────────────────
  let body: DispatchBody;
  try {
    body = (await request.json()) as DispatchBody;
  } catch {
    return json({ ok: false, error: 'invalid_json' }, 400);
  }

  if (!isPushEvent(body.event)) {
    return json({ ok: false, error: 'invalid_event' }, 400);
  }
  if (!isUuid(body.couple_id) || !isUuid(body.actor_user_id)) {
    return json({ ok: false, error: 'invalid_ids' }, 400);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (supabaseUrl.length === 0 || serviceRoleKey.length === 0) {
    return json({ ok: false, error: 'missing_supabase_env' }, 500);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // ── Recipients: Postgres is the source of truth ─────────────────────────
  const tokensResult = await admin.rpc('get_partner_push_tokens', {
    p_couple_id: body.couple_id,
    p_actor_user_id: body.actor_user_id,
  });
  if (tokensResult.error) {
    return json(
      { ok: false, error: `get_partner_push_tokens: ${tokensResult.error.message}` },
      500,
    );
  }

  const tokens = [
    ...new Set(
      ((tokensResult.data ?? []) as { expo_push_token?: string }[])
        .map((row) => row?.expo_push_token)
        .filter((token): token is string => typeof token === 'string' && token.length > 0),
    ),
  ];

  if (tokens.length === 0) {
    return json({ ok: true, recipients: 0, sent: 0 });
  }

  const payload = PAYLOADS[body.event];
  const expoUrl = Deno.env.get('EXPO_PUSH_API_URL') || DEFAULT_EXPO_PUSH_URL;

  // ── Send ────────────────────────────────────────────────────────────────
  let sent = 0;
  const deadTokens: string[] = [];
  const errors: string[] = [];

  for (const batch of chunk(tokens, EXPO_BATCH_SIZE)) {
    const messages: ExpoMessage[] = batch.map((token) => ({
      to: token,
      title: payload.title,
      body: payload.body,
      data: { route: payload.route },
      sound: 'default',
      priority: 'high',
    }));

    let tickets: ExpoTicket[] = [];
    try {
      const response = await fetch(expoUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Accept-Encoding': 'gzip, deflate',
        },
        body: JSON.stringify(messages),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!response.ok) {
        errors.push(`expo_push_${response.status}`);
        continue;
      }

      const parsed = (await response.json()) as { data?: unknown } | null;
      if (Array.isArray(parsed?.data)) tickets = parsed.data as ExpoTicket[];
    } catch (error) {
      errors.push(`expo_push_failed: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }

    tickets.forEach((ticket, index) => {
      const token = batch[index];
      if (!token) return;
      if (ticket.status === 'ok') {
        sent += 1;
        return;
      }
      if (ticket.details?.error === 'DeviceNotRegistered') {
        deadTokens.push(token);
      } else if (ticket.details?.error) {
        errors.push(`expo_${ticket.details.error}`);
      }
    });
  }

  // ── Prune tokens Expo says are gone (uninstall / reinstall) ─────────────
  if (deadTokens.length > 0) {
    const pruned = await admin
      .from('push_tokens')
      .update({ is_active: false })
      .in('expo_push_token', deadTokens);
    if (pruned.error) {
      errors.push(`deactivate_failed: ${pruned.error.message}`);
    }
  }

  if (errors.length > 0) {
    // Still a 200: the message was accepted, some recipients just failed. pg_net
    // discards the body, so this log is the only trail.
    console.warn('[push-dispatch] partial failure', { event: body.event, errors });
  }

  return json({ ok: true, recipients: tokens.length, sent });
});
