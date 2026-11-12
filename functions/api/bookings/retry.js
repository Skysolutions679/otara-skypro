import {
  PaymentProviderError,
  preparePhoneForPayment,
  startStkPush
} from '../../_lib/mpesa.js';
import {
  authorizeBookingToken,
  markAttemptUnknown,
  recordAttemptFailure,
  recordAttemptResult
} from '../../_lib/booking-payments.js';

const MAX_REQUEST_LENGTH = 20000;

function jsonError(message, status, extra = {}) {
  return Response.json({ error: message, ...extra }, {
    status,
    headers: { 'Cache-Control': 'no-store' }
  });
}

function isUuid(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function readRetryRequest(request) {
  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > MAX_REQUEST_LENGTH) throw new Error('Request is too large.');
  const body = await request.text();
  if (body.length > MAX_REQUEST_LENGTH) throw new Error('Request is too large.');
  return JSON.parse(body);
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return jsonError('Booking storage is not configured.', 503);
  const idempotencyKey = request.headers.get('Idempotency-Key') || '';
  const accessToken = request.headers.get('X-Booking-Token') || '';
  if (!isUuid(idempotencyKey) || !isUuid(accessToken)) {
    return jsonError('A valid checkout token is required.', 400);
  }
  let body;
  try {
    body = await readRetryRequest(request);
  } catch (error) {
    if (error.message === 'Request is too large.') return jsonError(error.message, 413);
    return jsonError('Request body must be valid JSON.', 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || !isUuid(body.reference)) {
    return jsonError('A valid booking reference is required.', 400);
  }
  if (body.paymentConsent !== true) return jsonError('Consent is required to send a mobile-money payment prompt.', 400);

  try {
    const intent = await env.DB.prepare(
      'SELECT i.*, b.total_kes FROM payment_intents i JOIN bookings b ON b.reference = i.booking_reference ' +
      'WHERE i.booking_reference = ?'
    ).bind(body.reference).first();
    if (!intent || !(await authorizeBookingToken(env, intent, accessToken))) {
      return jsonError('Booking not found.', 404);
    }
    const existingAttempt = await env.DB.prepare(
      'SELECT id, status FROM payment_attempts WHERE idempotency_key = ?'
    ).bind(idempotencyKey).first();
    if (existingAttempt) {
      const sameIntent = await env.DB.prepare(
        'SELECT 1 AS found FROM payment_attempts WHERE idempotency_key = ? AND payment_intent_id = ?'
      ).bind(idempotencyKey, intent.id).first();
      if (!sameIntent) return jsonError('Idempotency key is already in use.', 409);
      return Response.json({
        reference: intent.booking_reference,
        status: existingAttempt.status,
        phone: intent.phone_masked,
        message: 'This payment attempt already exists. Check its status before trying again.'
      }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (!['failed', 'timed_out'].includes(intent.status)) {
      return jsonError('This payment is not confirmed as failed. Wait for its final status before retrying.', 409, {
        status: intent.status
      });
    }
    if (Number(intent.attempt_count) >= 3) {
      return jsonError('Payment retry limit reached. Contact support for help.', 429);
    }
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const throttleBefore = new Date(nowDate.getTime() - 60000).toISOString();
    if (intent.last_attempt_at && intent.last_attempt_at > throttleBefore) {
      return jsonError('Please wait before requesting another payment prompt.', 429);
    }
    const preparedPhone = await preparePhoneForPayment(env, body.phone);
    const consentAt = now;
    const attemptId = crypto.randomUUID();
    const nextAttemptNumber = Number(intent.attempt_count) + 1;
    const statements = [
      env.DB.prepare(
        "UPDATE payment_intents SET status = 'initiating', current_idempotency_key = ?, phone_ciphertext = ?, phone_masked = ?, consent_at = ?, consent_version = 'mobile-money-consent-v1', attempt_count = attempt_count + 1, last_attempt_at = ?, provider_request_id = NULL, failure_reason = NULL, updated_at = ? " +
        "WHERE id = ? AND status IN ('failed', 'timed_out') AND attempt_count < 3 AND (last_attempt_at IS NULL OR last_attempt_at <= ?)"
      ).bind(
        idempotencyKey, preparedPhone.phoneCiphertext, preparedPhone.phoneMasked,
        consentAt, now, now, intent.id, throttleBefore
      ),
      env.DB.prepare(
        "UPDATE bookings SET guest_phone = ?, status = 'payment_pending', updated_at = ? WHERE reference = ? AND status = 'payment_failed' AND EXISTS (SELECT 1 FROM payment_intents WHERE id = ? AND current_idempotency_key = ? AND status = 'initiating')"
      ).bind(preparedPhone.phoneMasked, now, intent.booking_reference, intent.id, idempotencyKey),
      env.DB.prepare(
        "INSERT INTO payment_attempts (id, payment_intent_id, idempotency_key, attempt_number, phone_masked, phone_ciphertext, status, created_at, updated_at) " +
        "SELECT ?, id, ?, ?, ?, ?, 'initiating', ?, ? FROM payment_intents WHERE id = ? AND status = 'initiating' AND current_idempotency_key = ?"
      ).bind(attemptId, idempotencyKey, nextAttemptNumber, preparedPhone.phoneMasked, preparedPhone.phoneCiphertext, now, now, intent.id, idempotencyKey),
      env.DB.prepare(
        "INSERT OR IGNORE INTO payment_audit (payment_intent_id, event_key, event_type, detail_code, created_at) SELECT id, ?, 'payment_retry_requested', '', ? FROM payment_intents WHERE id = ? AND current_idempotency_key = ?"
      ).bind(`retry:${idempotencyKey}`, now, intent.id, idempotencyKey)
    ];
    try {
      const results = await env.DB.batch(statements);
      if (Number(results?.[0]?.meta?.changes) !== 1) {
        return jsonError('Another payment attempt is already in progress. Check payment status before retrying.', 409, {
          status: 'initiating'
        });
      }
    } catch (error) {
      const duplicate = await env.DB.prepare(
        'SELECT id, status FROM payment_attempts WHERE idempotency_key = ?'
      ).bind(idempotencyKey).first();
      if (duplicate) {
        return Response.json({
          reference: intent.booking_reference,
          status: duplicate.status,
          phone: preparedPhone.phoneMasked,
          message: 'This payment attempt already exists. Check its status before trying again.'
        }, { headers: { 'Cache-Control': 'no-store' } });
      }
      console.error('Unable to reserve M-Pesa retry.');
      return jsonError('Unable to retry payment. Check its status before trying again.', 409);
    }
    const updatedIntent = {
      ...intent,
      status: 'initiating',
      attempt_count: nextAttemptNumber,
      phone_ciphertext: preparedPhone.phoneCiphertext,
      phone_masked: preparedPhone.phoneMasked
    };
    return startRetry(env, updatedIntent, attemptId);
  } catch (error) {
    if (error instanceof PaymentProviderError) return jsonError('Mobile-money checkout is temporarily unavailable.', 503);
    if (error.message.startsWith('Enter ') || error.message.startsWith('This checkout')) {
      return jsonError(error.message, 400);
    }
    if (error.message.includes('Payment configuration') || error.message.includes('encryption key')) {
      console.error('Guest payment configuration is invalid.');
      return jsonError('Mobile-money checkout is temporarily unavailable.', 503);
    }
    console.error('Unable to process payment retry.');
    return jsonError('Unable to retry payment. Please try again later.', 500);
  }
}

async function startRetry(env, intent, attemptId) {
  let checkout;
  try {
    checkout = await startStkPush(env, {
      reference: intent.booking_reference,
      phoneCiphertext: intent.phone_ciphertext,
      totalKes: Number(intent.total_kes)
    });
  } catch (error) {
    if (error instanceof PaymentProviderError && error.kind === 'rejected') {
      await recordAttemptFailure(env, intent, attemptId, error.code);
      return jsonError('The payment request was not accepted. Check your number and try again later.', 422, {
        reference: intent.booking_reference,
        amount: Number(intent.total_kes),
        currency: 'KES',
        phone: intent.phone_masked,
        status: 'failed',
        reason: error.code,
        retryAllowed: Number(intent.attempt_count) < 3
      });
    }
    const reason = error instanceof PaymentProviderError ? error.kind : 'unavailable';
    await markAttemptUnknown(env, intent, attemptId, reason);
    console.error('Daraja retry outcome is uncertain.', { kind: reason });
    return jsonError('We could not confirm whether the payment prompt was sent. Do not submit again; check payment status or contact support.', 503, {
      reference: intent.booking_reference,
      amount: Number(intent.total_kes),
      currency: 'KES',
      phone: intent.phone_masked,
      status: 'unknown'
    });
  }
  try {
    await recordAttemptResult(env, intent, attemptId, checkout, 'pending');
  } catch (error) {
    console.error('Daraja retry prompt was accepted but its request ID could not be saved.');
    await markAttemptUnknown(env, intent, attemptId, 'persistence_failure');
    return jsonError('A payment prompt may have been sent. Check your phone and do not retry until the status is confirmed.', 503, {
      reference: intent.booking_reference,
      status: 'unknown'
    });
  }
  return Response.json({
    reference: intent.booking_reference,
    amount: Number(intent.total_kes),
    currency: 'KES',
    status: 'pending',
    phone: intent.phone_masked,
    message: 'Payment prompt sent. Check your phone and enter your PIN.'
  }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
