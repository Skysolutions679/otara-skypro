import { decryptBookingPii } from '../../_lib/mpesa.js';
import {
  authorizeBookingToken,
  refreshPaymentIntent,
  reserveStatusCheck
} from '../../_lib/booking-payments.js';

function jsonError(message, status) {
  return Response.json({ error: message }, {
    status,
    headers: { 'Cache-Control': 'no-store' }
  });
}

export async function onRequestGet({ request, env }) {
  if (!env.DB) return jsonError('Booking storage is not configured.', 503);
  const url = new URL(request.url);
  const reference = url.searchParams.get('reference') || '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reference)) {
    return jsonError('Invalid booking reference.', 400);
  }
  const token = request.headers.get('X-Booking-Token') || '';
  try {
    const row = await env.DB.prepare(
      'SELECT b.reference, b.guest_name, b.guest_email, b.guest_phone, b.guest_name_ciphertext, ' +
      'b.guest_email_ciphertext, b.notes, b.notes_ciphertext, b.event_id, b.event_slug, b.event_title, ' +
      'b.event_date, b.event_time, b.venue, b.seats, b.tables_count, b.meals_json, b.seating_preference, ' +
      'e.event_json, ' +
      'b.total_kes, b.status AS booking_status, b.mpesa_receipt, b.created_at, ' +
      'i.id, i.access_token_hash, i.status AS payment_status, i.phone_ciphertext, i.phone_masked, ' +
      'i.provider_request_id, i.provider_transaction_id, i.failure_reason, i.last_status_check_at ' +
      'FROM bookings b LEFT JOIN events e ON e.id = b.event_id ' +
      'LEFT JOIN payment_intents i ON i.booking_reference = b.reference ' +
      'WHERE b.reference = ?'
    ).bind(reference).first();
    if (!row || !row.id || !(await authorizeBookingToken(env, row, token))) {
      return jsonError('Booking not found.', 404);
    }

    const intent = {
      ...row,
      id: row.id,
      status: row.payment_status,
      booking_reference: row.reference
    };
    if (intent.status === 'pending' && await reserveStatusCheck(env, intent)) {
      try {
        row.payment_status = await refreshPaymentIntent(env, intent);
      } catch (error) {
        console.error('Unable to refresh recovered guest payment status.');
      }
    }
    const currentStatus = await env.DB.prepare(
      'SELECT i.status AS payment_status, i.provider_transaction_id, i.failure_reason, b.mpesa_receipt ' +
      'FROM payment_intents i JOIN bookings b ON b.reference = i.booking_reference WHERE i.id = ?'
    ).bind(row.id).first();
    if (currentStatus) Object.assign(row, currentStatus);

    const pii = await decryptBookingPii(env, row);
    const currentEvent = row.event_json ? JSON.parse(row.event_json) : null;
    const { results: attempts } = await env.DB.prepare(
      'SELECT attempt_number, phone_masked, status, provider_transaction_id, failure_reason, created_at, updated_at ' +
      'FROM payment_attempts WHERE payment_intent_id = ? ORDER BY attempt_number'
    ).bind(row.id).all();

    return Response.json({
      reference: row.reference,
      guest: {
        name: pii.name || null,
        email: pii.email || null,
        phone: row.phone_masked || row.guest_phone,
        notes: pii.notes || ''
      },
      event: {
        id: Number(row.event_id),
        slug: row.event_slug,
        title: row.event_title,
        date: row.event_date,
        time: row.event_time,
        venue: row.venue,
        image: currentEvent && typeof currentEvent.image === 'string' ? currentEvent.image : null
      },
      order: {
        seats: Number(row.seats),
        tables: Number(row.tables_count),
        meals: JSON.parse(row.meals_json),
        seatingPreference: row.seating_preference,
        total: Number(row.total_kes),
        currency: 'KES'
      },
      payment: {
        status: row.payment_status,
        receipt: row.mpesa_receipt,
        transactionId: row.provider_transaction_id,
        failureReason: row.failure_reason,
        attempts
      },
      createdAt: row.created_at
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error.message.includes('encryption key') || error.message.includes('Encrypted guest details')) {
      console.error('Guest booking recovery encryption configuration is invalid.');
      return jsonError('Booking details are temporarily unavailable.', 503);
    }
    console.error('Unable to recover guest booking details.');
    return jsonError('Unable to load booking details.', 500);
  }
}
