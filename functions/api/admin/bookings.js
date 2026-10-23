import { requireAdmin } from '../../_lib/admin-auth.js';
import { decryptBookingPii } from '../../_lib/mpesa.js';

function jsonError(message, status) {
  return Response.json({ error: message }, {
    status,
    headers: { 'Cache-Control': 'private, no-store' }
  });
}

export async function onRequestGet({ request, env }) {
  const authError = await requireAdmin(request, env);
  if (authError) return authError;
  if (!env.DB) return jsonError('Booking storage is not configured.', 503);

  const url = new URL(request.url);
  const before = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : null;
  const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : 50;
  if ((before !== null && (!Number.isSafeInteger(before) || before < 1)) ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    return jsonError('Invalid booking pagination.', 400);
  }

  try {
    const query = before === null
      ? env.DB.prepare(
        'SELECT b.rowid AS cursor, b.reference, b.guest_name, b.guest_email, b.guest_phone, ' +
        'b.guest_name_ciphertext, b.guest_email_ciphertext, b.notes, b.notes_ciphertext, b.event_id, ' +
        'b.event_slug, b.event_title, b.event_date, b.event_time, b.venue, b.seats, b.tables_count, ' +
        'b.meals_json, b.seating_preference, b.total_kes, b.status AS booking_status, b.mpesa_receipt, ' +
        'b.created_at, i.id AS intent_id, i.phone_ciphertext, i.phone_masked, i.status AS payment_status, ' +
        'i.provider_transaction_id, i.failure_reason FROM bookings b ' +
        'LEFT JOIN payment_intents i ON i.booking_reference = b.reference ' +
        'ORDER BY b.rowid DESC LIMIT ?'
      )
      : env.DB.prepare(
        'SELECT b.rowid AS cursor, b.reference, b.guest_name, b.guest_email, b.guest_phone, ' +
        'b.guest_name_ciphertext, b.guest_email_ciphertext, b.notes, b.notes_ciphertext, b.event_id, ' +
        'b.event_slug, b.event_title, b.event_date, b.event_time, b.venue, b.seats, b.tables_count, ' +
        'b.meals_json, b.seating_preference, b.total_kes, b.status AS booking_status, b.mpesa_receipt, ' +
        'b.created_at, i.id AS intent_id, i.phone_ciphertext, i.phone_masked, i.status AS payment_status, ' +
        'i.provider_transaction_id, i.failure_reason FROM bookings b ' +
        'LEFT JOIN payment_intents i ON i.booking_reference = b.reference ' +
        'WHERE b.rowid < ? ORDER BY b.rowid DESC LIMIT ?'
      );
    const { results } = await (before === null
      ? query.bind(limit + 1)
      : query.bind(before, limit + 1)).all();
    const hasMore = results.length > limit;
    const page = results.slice(0, limit);
    const intentIds = page.map(row => row.intent_id).filter(Boolean);
    let attemptsByIntent = new Map();
    if (intentIds.length) {
      const placeholders = intentIds.map(() => '?').join(', ');
      const { results: attempts } = await env.DB.prepare(
        'SELECT payment_intent_id, attempt_number, phone_masked, status, provider_transaction_id, ' +
        'failure_reason, created_at, updated_at FROM payment_attempts ' +
        `WHERE payment_intent_id IN (${placeholders}) ORDER BY payment_intent_id, attempt_number`
      ).bind(...intentIds).all();
      attemptsByIntent = new Map(intentIds.map(id => [id, []]));
      attempts.forEach(attempt => attemptsByIntent.get(attempt.payment_intent_id).push(attempt));
    }

    const bookings = await Promise.all(page.map(async row => {
      const pii = await decryptBookingPii(env, row);
      return {
        reference: row.reference,
        guest: {
          name: pii.name || null,
          email: pii.email || null,
          phone: pii.phone || row.phone_masked || row.guest_phone,
          phoneMasked: row.phone_masked || row.guest_phone,
          notes: pii.notes || ''
        },
        event: {
          id: Number(row.event_id),
          slug: row.event_slug,
          title: row.event_title,
          date: row.event_date,
          time: row.event_time,
          venue: row.venue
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
          status: row.payment_status || row.booking_status,
          receipt: row.mpesa_receipt,
          transactionId: row.provider_transaction_id,
          failureReason: row.failure_reason,
          attempts: attemptsByIntent.get(row.intent_id) || []
        },
        createdAt: row.created_at,
        cursor: Number(row.cursor)
      };
    }));
    return Response.json({
      bookings,
      nextCursor: hasMore ? Number(page[page.length - 1].cursor) : null,
      hasMore
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (error.message.includes('encryption key') || error.message.includes('Encrypted guest details')) {
      console.error('Admin booking details encryption configuration is invalid.');
      return jsonError('Booking details are temporarily unavailable.', 503);
    }
    console.error('Unable to load admin booking records.');
    return jsonError('Unable to load booking records.', 500);
  }
}
