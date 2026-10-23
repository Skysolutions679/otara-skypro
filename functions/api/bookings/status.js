import {
  authorizeBookingToken,
  refreshPaymentIntent,
  reserveStatusCheck
} from '../../_lib/booking-payments.js';

function jsonError(message, status) {
  return Response.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function onRequestGet({ request, env }) {
  if (!env.DB) return jsonError('Booking storage is not configured.', 503);
  const reference = new URL(request.url).searchParams.get('reference') || '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reference)) {
    return jsonError('Invalid booking reference.', 400);
  }
  const token = request.headers.get('X-Booking-Token') || '';
  try {
    const intent = await env.DB.prepare(
      'SELECT i.*, b.total_kes, b.status AS booking_status FROM payment_intents i ' +
      'JOIN bookings b ON b.reference = i.booking_reference WHERE i.booking_reference = ?'
    ).bind(reference).first();
    if (!intent || !(await authorizeBookingToken(env, intent, token))) {
      return jsonError('Booking not found.', 404);
    }
    if (intent.status === 'pending' && intent.provider_request_id &&
        await reserveStatusCheck(env, intent)) {
      try {
        intent.status = await refreshPaymentIntent(env, intent);
      } catch (error) {
        console.error('Unable to refresh Daraja payment status.');
      }
    }
    return Response.json({
      reference: intent.booking_reference,
      status: intent.status,
      phone: intent.phone_masked,
      failureReason: intent.failure_reason,
      retryAllowed: ['failed', 'timed_out'].includes(intent.status) && Number(intent.attempt_count) < 3,
      message: intent.status === 'paid'
        ? 'Payment confirmed.'
        : intent.status === 'failed'
          ? 'Payment was not completed.'
          : intent.status === 'timed_out'
            ? 'The payment request timed out.'
            : intent.status === 'review'
              ? 'Payment requires manual verification.'
              : intent.status === 'unknown'
                ? 'The prompt outcome could not be confirmed. Do not retry yet.'
                : 'Payment is pending.'
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Unable to read guest payment status.');
    return jsonError('Unable to check payment status.', 500);
  }
}
