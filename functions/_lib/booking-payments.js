import { constantTimeEqual, decryptPhoneForComparison, hashSecret, queryStkPush } from './mpesa.js';

export async function authorizeBookingToken(env, intent, token) {
  if (!intent || typeof token !== 'string' || token.length < 32) return false;
  return constantTimeEqual(await hashSecret(token), intent.access_token_hash);
}

async function addAudit(env, intentId, eventKey, eventType, detailCode = '') {
  await env.DB.prepare(
    'INSERT OR IGNORE INTO payment_audit (payment_intent_id, event_key, event_type, detail_code, created_at) ' +
    'VALUES (?, ?, ?, ?, ?)'
  ).bind(intentId, eventKey, eventType, detailCode, new Date().toISOString()).run();
}

export async function refreshPaymentIntent(
  env,
  intent,
  callbackDetails = null,
  requestId = intent.provider_request_id,
  phoneCiphertext = intent.phone_ciphertext
) {
  if (intent.status === 'review' && requestId === intent.provider_request_id) return intent.status;
  if (intent.status === 'paid' && requestId === intent.provider_request_id && !callbackDetails) return intent.status;
  if (!requestId) return intent.status;

  const result = await queryStkPush(env, requestId);
  if (result.status === 'pending') return 'pending';

  if (result.status === 'paid' && callbackDetails) {
    const expectedPhone = await decryptPhoneForComparison(env, phoneCiphertext);
    const callbackPhone = callbackDetails.phone === null ? null : String(callbackDetails.phone).replace(/\D/g, '');
    if (callbackDetails.amount !== Number(intent.total_kes) ||
        (callbackPhone !== null && callbackPhone !== expectedPhone.replace(/\D/g, ''))) {
      await setPaymentStatus(env, intent, 'review', 'callback_mismatch', null, requestId);
      intent.failure_reason = 'callback_mismatch';
      return 'review';
    }
  }

  const status = result.status;
  if (intent.status === 'paid' && status === 'paid') {
    const now = new Date().toISOString();
    const transactionId = callbackDetails && callbackDetails.transactionId || result.providerTransactionId;
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE payment_attempts SET status = 'review', failure_reason = 'possible_duplicate_charge', provider_transaction_id = COALESCE(?, provider_transaction_id), updated_at = ? WHERE provider_request_id = ? AND status != 'paid'"
      ).bind(transactionId, now, requestId),
      env.DB.prepare(
        "INSERT OR IGNORE INTO payment_audit (payment_intent_id, event_key, event_type, detail_code, created_at) VALUES (?, ?, 'possible_duplicate_charge', 'manual_review', ?)"
      ).bind(intent.id, `duplicate:${requestId}:paid`, now)
    ]);
    return 'paid';
  }
  if (requestId !== intent.provider_request_id && status !== 'paid') {
    await env.DB.prepare(
      'UPDATE payment_attempts SET status = ?, failure_reason = ?, updated_at = ? WHERE provider_request_id = ?'
    ).bind(status, result.reason || status, new Date().toISOString(), requestId).run();
    await addAudit(env, intent.id, `payment:${requestId}:${status}`, `payment_${status}`, result.reason || status);
    return intent.status;
  }
  await setPaymentStatus(
    env,
    intent,
    status,
    status === 'paid' ? '' : result.reason || status,
    callbackDetails && status === 'paid' ? callbackDetails.transactionId : result.providerTransactionId,
    requestId
  );
  intent.failure_reason = status === 'paid' ? '' : result.reason || status;
  return status;
}

export async function setPaymentStatus(env, intent, status, reason = '', transactionId = null, requestId = intent.provider_request_id) {
  const now = new Date().toISOString();
  const statements = [];
  if (status === 'paid') {
    statements.push(env.DB.prepare(
      "UPDATE payment_intents SET status = 'paid', failure_reason = '', provider_transaction_id = COALESCE(?, provider_transaction_id), updated_at = ? WHERE id = ? AND status NOT IN ('paid', 'review')"
    ).bind(transactionId, now, intent.id));
  } else {
    statements.push(env.DB.prepare(
      'UPDATE payment_intents SET status = ?, failure_reason = ?, provider_transaction_id = COALESCE(?, provider_transaction_id), updated_at = ? ' +
      "WHERE id = ? AND provider_request_id = ? AND status IN ('initiating', 'pending')"
    ).bind(status, reason, transactionId, now, intent.id, requestId));
  }
  statements.push(env.DB.prepare(
    'UPDATE payment_attempts SET status = ?, failure_reason = ?, provider_transaction_id = COALESCE(?, provider_transaction_id), updated_at = ? ' +
    'WHERE provider_request_id = ?'
  ).bind(status, reason, transactionId, now, requestId));
  if (status === 'paid') {
    statements.push(env.DB.prepare(
      "UPDATE payment_attempts SET status = 'review', failure_reason = 'another_attempt_paid', updated_at = ? WHERE payment_intent_id = ? AND provider_request_id != ? AND status IN ('initiating', 'pending')"
    ).bind(now, intent.id, requestId));
    statements.push(env.DB.prepare(
      "UPDATE bookings SET status = 'paid', mpesa_receipt = COALESCE(?, mpesa_receipt), updated_at = ? WHERE reference = ? AND status IN ('payment_pending', 'payment_failed')"
    ).bind(transactionId, now, intent.booking_reference));
  } else if (status === 'failed' || status === 'timed_out') {
    statements.push(env.DB.prepare(
      "UPDATE bookings SET status = 'payment_failed', updated_at = ? WHERE reference = ? AND status = 'payment_pending'"
    ).bind(now, intent.booking_reference));
  }
  statements.push(env.DB.prepare(
    'INSERT OR IGNORE INTO payment_audit (payment_intent_id, event_key, event_type, detail_code, created_at) VALUES (?, ?, ?, ?, ?)'
  ).bind(
    intent.id,
    `payment:${requestId}:${status}`,
    status === 'review' ? 'payment_review' : `payment_${status}`,
    reason,
    now
  ));
  await env.DB.batch(statements);
}

export async function markAttemptUnknown(env, intent, attemptId, reason) {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE payment_intents SET status = 'unknown', failure_reason = ?, updated_at = ? WHERE id = ? AND status = 'initiating'"
    ).bind(reason, now, intent.id),
    env.DB.prepare(
      "UPDATE payment_attempts SET status = 'unknown', failure_reason = ?, updated_at = ? WHERE id = ?"
    ).bind(reason, now, attemptId),
    env.DB.prepare(
      'INSERT OR IGNORE INTO payment_audit (payment_intent_id, event_key, event_type, detail_code, created_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(intent.id, `attempt:${attemptId}:unknown`, 'payment_attempt_unknown', reason, now)
  ]);
}

export async function recordAttemptResult(env, intent, attemptId, checkout, status) {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE payment_intents SET status = ?, provider_request_id = ?, last_attempt_at = ?, failure_reason = NULL, updated_at = ? WHERE id = ?'
    ).bind(status, checkout.requestId, now, now, intent.id),
    env.DB.prepare(
      'UPDATE payment_attempts SET status = ?, provider_request_id = ?, updated_at = ? WHERE id = ?'
    ).bind(status, checkout.requestId, now, attemptId),
    env.DB.prepare(
      'INSERT OR IGNORE INTO payment_audit (payment_intent_id, event_key, event_type, detail_code, created_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(intent.id, `attempt:${attemptId}:started`, 'payment_prompt_sent', '', now)
  ]);
}

export async function recordAttemptFailure(env, intent, attemptId, reason) {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE payment_intents SET status = 'failed', last_attempt_at = ?, failure_reason = ?, updated_at = ? WHERE id = ? AND status = 'initiating'"
    ).bind(now, reason, now, intent.id),
    env.DB.prepare(
      "UPDATE payment_attempts SET status = 'failed', failure_reason = ?, updated_at = ? WHERE id = ?"
    ).bind(reason, now, attemptId),
    env.DB.prepare(
      "UPDATE bookings SET status = 'payment_failed', updated_at = ? WHERE reference = ? AND status = 'payment_pending'"
    ).bind(now, intent.booking_reference),
    env.DB.prepare(
      'INSERT OR IGNORE INTO payment_audit (payment_intent_id, event_key, event_type, detail_code, created_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(intent.id, `attempt:${attemptId}:failed`, 'payment_attempt_failed', reason, now)
  ]);
}

export async function reserveStatusCheck(env, intent) {
  const now = new Date();
  const before = new Date(now.getTime() - 15000).toISOString();
  const result = await env.DB.prepare(
    'UPDATE payment_intents SET last_status_check_at = ? WHERE id = ? AND status = ? AND provider_request_id = ? ' +
    'AND (last_status_check_at IS NULL OR last_status_check_at < ?)'
  ).bind(now.toISOString(), intent.id, intent.status, intent.provider_request_id, before).run();
  return Number(result.meta && result.meta.changes) > 0;
}
