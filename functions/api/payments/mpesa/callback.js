import { getCallbackDetails, isValidCallbackToken } from '../../../_lib/mpesa.js';
import { refreshPaymentIntent } from '../../../_lib/booking-payments.js';

const MAX_CALLBACK_LENGTH = 20000;

function callbackResponse(resultCode, resultDesc, status = 200) {
  return Response.json({ ResultCode: resultCode, ResultDesc: resultDesc }, {
    status,
    headers: { 'Cache-Control': 'no-store' }
  });
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return callbackResponse(1, 'Payment storage unavailable.', 503);
  const callbackToken = new URL(request.url).searchParams.get('token') || '';
  if (!isValidCallbackToken(env, callbackToken)) return callbackResponse(1, 'Unauthorized callback.', 401);
  const allowedIps = String(env.MPESA_CALLBACK_ALLOWED_IPS || '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
  const sourceIp = request.headers.get('CF-Connecting-IP') || '';
  if (allowedIps.length && !allowedIps.includes(sourceIp)) {
    return callbackResponse(1, 'Unauthorized callback source.', 403);
  }

  let payload;
  try {
    const body = await request.text();
    if (body.length > MAX_CALLBACK_LENGTH) throw new Error('oversized');
    payload = JSON.parse(body);
  } catch (error) {
    return callbackResponse(1, 'Invalid callback.', 400);
  }
  const callback = payload && payload.Body && payload.Body.stkCallback;
  const requestId = callback && typeof callback.CheckoutRequestID === 'string'
    ? callback.CheckoutRequestID
    : '';
  if (!requestId || requestId.length > 128) return callbackResponse(1, 'Invalid callback.', 400);

  try {
    const payment = await env.DB.prepare(
      'SELECT i.*, b.total_kes, a.status AS attempt_status, a.phone_ciphertext AS attempt_phone_ciphertext FROM payment_attempts a ' +
      'JOIN payment_intents i ON i.id = a.payment_intent_id ' +
      'JOIN bookings b ON b.reference = i.booking_reference WHERE a.provider_request_id = ?'
    ).bind(requestId).first();
    if (!payment) return callbackResponse(0, 'Accepted.');
    const intent = payment;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO payment_audit (payment_intent_id, event_key, event_type, detail_code, created_at) VALUES (?, ?, 'provider_callback_received', ?, ?)"
    ).bind(
      intent.id,
      `callback:${requestId}:${String(callback.ResultCode)}`,
      String(callback.ResultCode || 'unknown').slice(0, 40),
      new Date().toISOString()
    ).run();
    if (intent.attempt_status === 'paid' || (intent.attempt_status === 'review' && intent.status === 'review')) {
      return callbackResponse(0, 'Accepted.');
    }
    const details = getCallbackDetails(callback);
    const status = await refreshPaymentIntent(env, intent, details, requestId, intent.attempt_phone_ciphertext);
    if (status === 'review') {
      console.error('Daraja callback values did not match the stored payment intent.', {
        reference: intent.booking_reference
      });
    }
    return callbackResponse(0, 'Accepted.');
  } catch (error) {
    console.error('Unable to verify Daraja callback.');
    return callbackResponse(1, 'Callback verification unavailable.', 503);
  }
}
