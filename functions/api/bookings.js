import {
  encryptBookingPii,
  hashSecret,
  PaymentProviderError,
  preparePhoneForPayment,
  startStkPush
} from '../_lib/mpesa.js';
import {
  markAttemptUnknown,
  recordAttemptFailure,
  recordAttemptResult
} from '../_lib/booking-payments.js';

const MAX_REQUEST_LENGTH = 20000;
const CONSENT_VERSION = 'mobile-money-consent-v1';
const SEATING_PREFERENCES = new Set([
  'No preference',
  'Front row / Stage view',
  'Rear / Elevated',
  'Aisle seating',
  'VIP Section'
]);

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

async function readBooking(request) {
  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > MAX_REQUEST_LENGTH) throw new Error('Request is too large.');
  const body = await request.text();
  if (body.length > MAX_REQUEST_LENGTH) throw new Error('Request is too large.');
  return JSON.parse(body);
}

function normalizeText(value, field, maxLength, required = true) {
  const text = typeof value === 'string' ? value.trim() : '';
  if ((required && !text) || text.length > maxLength) throw new Error(`Invalid ${field}.`);
  return text;
}

function normalizeQuantity(value, field, min, max) {
  const quantity = Number(value);
  if (!Number.isSafeInteger(quantity) || quantity < min || quantity > max) {
    throw new Error(`Invalid ${field}.`);
  }
  return quantity;
}

function nairobiToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function isEventBookable(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= nairobiToday();
}

async function loadPaymentEvent(db, eventId) {
  const row = await db.prepare(
    'SELECT event_json, deleted FROM events WHERE id = ?'
  ).bind(eventId).first();
  if (row) {
    if (row.deleted || !row.event_json) return null;
    const event = JSON.parse(row.event_json);
    if (!isEventBookable(event.date)) return null;
    return {
      id: eventId,
      slug: event.slug,
      title: event.title,
      date: event.date,
      time: event.time,
      venue: event.venue,
      price: Number(event.price),
      seatsLeft: Number(event.seatsLeft),
      meals: event.meals
    };
  }
  const seeded = await db.prepare(
    'SELECT id, slug, title, event_date, event_time, venue, price_kes, seats_left, meals_json ' +
    'FROM payment_event_catalog WHERE id = ?'
  ).bind(eventId).first();
  if (!seeded || !isEventBookable(seeded.event_date)) return null;
  return {
    id: Number(seeded.id),
    slug: seeded.slug,
    title: seeded.title,
    date: seeded.event_date,
    time: seeded.event_time,
    venue: seeded.venue,
    price: Number(seeded.price_kes),
    seatsLeft: Number(seeded.seats_left),
    meals: JSON.parse(seeded.meals_json)
  };
}

function priceBooking(event, body) {
  const seats = normalizeQuantity(body.seats, 'seat count', 1, 1000);
  const tables = normalizeQuantity(body.tables, 'table count', 0, 1000);
  const partySize = seats + tables * 8;
  if (!Number.isSafeInteger(partySize) || partySize > event.seatsLeft) {
    throw new Error('The selected party size exceeds the remaining seats for this event.');
  }
  const eventPrice = Number(event.price);
  if (!Number.isSafeInteger(eventPrice) || eventPrice < 0) throw new Error('Event pricing is unavailable.');
  const meals = Array.isArray(event.meals) ? event.meals : [];
  const requestedMeals = body.meals === undefined ? [] : body.meals;
  if (!Array.isArray(requestedMeals) || requestedMeals.length > meals.length) {
    throw new Error('Invalid meal selection.');
  }
  const selectedMeals = [];
  const selectedNames = new Set();
  for (const selected of requestedMeals) {
    if (!selected || typeof selected.name !== 'string' || selectedNames.has(selected.name)) {
      throw new Error('Invalid meal selection.');
    }
    const available = meals.find(meal => meal && meal.name === selected.name);
    if (!available || !Number.isSafeInteger(Number(available.price)) || Number(available.price) < 0) {
      throw new Error('Invalid meal selection.');
    }
    const quantity = normalizeQuantity(selected.qty, 'meal quantity', 1, 1000);
    selectedNames.add(selected.name);
    selectedMeals.push({ name: selected.name, qty: quantity, price: Number(available.price) });
  }
  const totalKes = eventPrice * partySize +
    selectedMeals.reduce((sum, meal) => sum + meal.qty * meal.price, 0);
  if (!Number.isSafeInteger(totalKes) || totalKes < 1 || totalKes > 10000000) {
    throw new Error('The calculated payment total is invalid.');
  }
  return { seats, tables, meals: selectedMeals, totalKes };
}

async function findIdempotentIntent(env, idempotencyKey, accessTokenHash) {
  const intent = await env.DB.prepare(
    'SELECT i.*, b.total_kes, b.status AS booking_status FROM payment_intents i ' +
    'JOIN bookings b ON b.reference = i.booking_reference WHERE i.idempotency_key = ?'
  ).bind(idempotencyKey).first();
  if (!intent) return null;
  if (intent.access_token_hash !== accessTokenHash) {
    return { response: jsonError('Idempotency key is already in use.', 409) };
  }
  return { intent };
}

async function startPaymentAttempt(env, intent, attemptId) {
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
    console.error('Daraja payment request outcome is uncertain.', { kind: reason });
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
    console.error('Daraja prompt was accepted but its request ID could not be saved.');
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

export async function onRequestPost({ request, env }) {
  if (!env.DB) return jsonError('Booking storage is not configured.', 503);
  const idempotencyKey = request.headers.get('Idempotency-Key') || '';
  const accessToken = request.headers.get('X-Booking-Token') || '';
  if (!isUuid(idempotencyKey) || !isUuid(accessToken)) {
    return jsonError('A valid checkout token is required.', 400);
  }

  let body;
  try {
    body = await readBooking(request);
  } catch (error) {
    if (error instanceof SyntaxError) return jsonError('Request body must be valid JSON.', 400);
    return jsonError(error.message, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonError('Booking details are required.', 400);
  }

  try {
    const name = normalizeText(body.name, 'name', 120);
    const email = normalizeText(body.email, 'email', 254).toLowerCase();
    if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonError('Enter a valid name and email address.', 400);
    }
    if (body.paymentConsent !== true) return jsonError('Consent is required to send a mobile-money payment prompt.', 400);
    const preparedPhone = await preparePhoneForPayment(env, body.phone);
    const accessTokenHash = await hashSecret(accessToken);
    const existing = await findIdempotentIntent(env, idempotencyKey, accessTokenHash);
    if (existing) {
      if (existing.response) return existing.response;
      const intent = existing.intent;
      return Response.json({
        reference: intent.booking_reference,
        amount: Number(intent.total_kes),
        currency: 'KES',
        status: intent.status,
        phone: intent.phone_masked,
        message: intent.status === 'pending'
          ? 'A payment prompt is already active. Check your phone; do not submit again.'
          : 'This checkout request already exists. Check its status before taking further action.'
      }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
    }

    const eventId = normalizeQuantity(body.eventId, 'event', 1, Number.MAX_SAFE_INTEGER);
    const event = await loadPaymentEvent(env.DB, eventId);
    if (!event) return jsonError('This event is not available for checkout.', 404);
    const order = priceBooking(event, body);
    const seatingPreference = normalizeText(body.seatingPreference, 'seating preference', 40, false) || 'No preference';
    if (!SEATING_PREFERENCES.has(seatingPreference)) return jsonError('Invalid seating preference.', 400);
    const notes = normalizeText(body.notes, 'notes', 1000, false);
    const encryptedPii = await encryptBookingPii(env, { name, email, notes });
    const now = new Date().toISOString();
    const reference = crypto.randomUUID();
    const intentId = crypto.randomUUID();
    const attemptId = crypto.randomUUID();
    const phoneMasked = preparedPhone.phoneMasked;
    const intent = {
      id: intentId,
      booking_reference: reference,
      total_kes: order.totalKes,
      phone_ciphertext: preparedPhone.phoneCiphertext,
      phone_masked: phoneMasked
    };
    const statements = [
      env.DB.prepare(
        'INSERT INTO bookings ' +
        '(reference, guest_name, guest_email, guest_phone, guest_name_ciphertext, guest_email_ciphertext, event_id, event_slug, event_title, event_date, event_time, venue, seats, tables_count, meals_json, seating_preference, notes, notes_ciphertext, total_kes, status, idempotency_key, created_at, updated_at) ' +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'payment_pending', ?, ?, ?)"
      ).bind(
        reference, 'Encrypted', 'encrypted@example.invalid', phoneMasked,
        encryptedPii.nameCiphertext, encryptedPii.emailCiphertext, event.id, event.slug,
        event.title, event.date, event.time, event.venue, order.seats, order.tables,
        JSON.stringify(order.meals), seatingPreference, '', encryptedPii.notesCiphertext,
        order.totalKes, idempotencyKey, now, now
      ),
      env.DB.prepare(
        'INSERT INTO payment_intents ' +
        '(id, booking_reference, idempotency_key, access_token_hash, phone_ciphertext, phone_masked, consent_at, consent_version, status, attempt_count, expires_at, created_at, updated_at) ' +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'initiating', 1, ?, ?, ?)"
      ).bind(
        intentId, reference, idempotencyKey, accessTokenHash, preparedPhone.phoneCiphertext,
        phoneMasked, now, CONSENT_VERSION, new Date(Date.now() + 15 * 60 * 1000).toISOString(), now, now
      ),
      env.DB.prepare(
        "INSERT INTO payment_attempts (id, payment_intent_id, idempotency_key, attempt_number, phone_masked, phone_ciphertext, status, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, 'initiating', ?, ?)"
      ).bind(attemptId, intentId, idempotencyKey, phoneMasked, preparedPhone.phoneCiphertext, now, now),
      env.DB.prepare(
        "INSERT INTO payment_audit (payment_intent_id, event_key, event_type, detail_code, created_at) VALUES (?, ?, 'booking_created', ?, ?)"
      ).bind(intentId, `booking:${reference}:created`, CONSENT_VERSION, now)
    ];
    try {
      await env.DB.batch(statements);
    } catch (error) {
      const duplicate = await findIdempotentIntent(env, idempotencyKey, accessTokenHash);
      if (duplicate && duplicate.response) return duplicate.response;
      if (duplicate) {
        return Response.json({
          reference: duplicate.intent.booking_reference,
          amount: Number(duplicate.intent.total_kes),
          currency: 'KES',
          status: duplicate.intent.status,
          phone: duplicate.intent.phone_masked,
          message: 'This checkout request already exists. Check its status before taking further action.'
        }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
      }
      console.error('Unable to create guest booking and payment intent.');
      return jsonError('Unable to create your booking. Please try again.', 500);
    }

    return startPaymentAttempt(env, intent, attemptId);
  } catch (error) {
    if (error.message.startsWith('Invalid ') || error.message.startsWith('Enter ') ||
        error.message.startsWith('The selected ') || error.message.startsWith('The calculated ') ||
        error.message.startsWith('This checkout') || error.message.startsWith('Consent ')) {
      return jsonError(error.message, 400);
    }
    if (error.message.includes('Payment configuration') || error.message.includes('encryption key')) {
      console.error('Guest payment configuration is invalid.');
      return jsonError('Mobile-money checkout is temporarily unavailable.', 503);
    }
    console.error('Unable to create guest booking.');
    return jsonError('Unable to create your booking. Please try again.', 500);
  }
}
