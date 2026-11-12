import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const callbackToken = '0123456789abcdef0123456789abcdef';
const accessToken = '11111111-1111-4111-8111-111111111111';
const idempotencyKey = '22222222-2222-4222-8222-222222222222';

function createHarness({ pushResponses = [], queryResponses = {}, oauthFailure = false, accessKeys = null } = {}) {
  const database = new DatabaseSync(':memory:');
  for (const migration of [
    '0001_events.sql',
    '0002_host_accounts.sql',
    '0003_guest_payments.sql',
    '0004_payment_intents.sql',
    '0005_refresh_seed_event_dates.sql'
  ]) {
    database.exec(fs.readFileSync(path.join(root, 'migrations', migration), 'utf8'));
  }

  const db = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            first() {
              return database.prepare(sql).get(...values) || null;
            },
            all() {
              return { results: database.prepare(sql).all(...values) };
            },
            run() {
              const result = database.prepare(sql).run(...values);
              return { meta: { changes: Number(result.changes) } };
            }
          };
        }
      };
    },
    batch(statements) {
      database.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.run());
        database.exec('COMMIT');
        return results;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    }
  };

  let pushIndex = 0;
  let queryCount = 0;
  const pushPayloads = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (accessKeys && target === `https://${accessKeys.teamDomain}/cdn-cgi/access/certs`) {
      return Response.json({ keys: [accessKeys.publicJwk] });
    }
    if (target === 'https://sandbox.safaricom.co.ke/oauth') {
      if (oauthFailure) return Response.json({ errorMessage: 'raw provider diagnostic must not leak' }, { status: 503 });
      return Response.json({ access_token: 'test-access-token', expires_in: '3600' });
    }
    if (target === 'https://sandbox.safaricom.co.ke/stkpush') {
      pushPayloads.push(JSON.parse(options.body));
      const response = pushResponses[pushIndex] || {
        ResponseCode: '0',
        MerchantRequestID: `merchant-${pushIndex + 1}`,
        CheckoutRequestID: `checkout-${pushIndex + 1}`
      };
      pushIndex += 1;
      return Response.json(response);
    }
    if (target === 'https://sandbox.safaricom.co.ke/stkquery') {
      queryCount += 1;
      const request = JSON.parse(options.body);
      const response = queryResponses[request.CheckoutRequestID] || { ResponseCode: '0' };
      return Response.json(response);
    }
    throw new Error(`Unexpected provider URL: ${target}`);
  };

  const env = {
    DB: db,
    MPESA_ENV: 'sandbox',
    MPESA_OAUTH_URL: 'https://sandbox.safaricom.co.ke/oauth',
    MPESA_STK_PUSH_URL: 'https://sandbox.safaricom.co.ke/stkpush',
    MPESA_STK_QUERY_URL: 'https://sandbox.safaricom.co.ke/stkquery',
    MPESA_SHORTCODE: '174379',
    MPESA_TRANSACTION_TYPE: 'CustomerPayBillOnline',
    MPESA_CALLBACK_TOKEN: callbackToken,
    MPESA_CALLBACK_URL: `https://example.test/api/payments/mpesa/callback?token=${callbackToken}`,
    MPESA_CONSUMER_KEY: oauthFailure ? 'outage-test-key' : 'test-key',
    MPESA_CONSUMER_SECRET: 'test-secret',
    MPESA_PASSKEY: 'test-passkey',
    BOOKING_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64')
  };
  if (accessKeys) {
    env.ACCESS_TEAM_DOMAIN = accessKeys.teamDomain;
    env.ACCESS_AUD = accessKeys.audience;
    env.ADMIN_EMAILS = 'admin@example.test';
  }

  return {
    env,
    database,
    pushPayloads,
    getPushCount: () => pushIndex,
    getQueryCount: () => queryCount,
    restoreFetch: () => { globalThis.fetch = originalFetch; }
  };
}

function bookingRequest(phone = '+254712345678', consent = true, key = idempotencyKey, notes = '') {
  return new Request('https://example.test/api/bookings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
      'X-Booking-Token': accessToken
    },
    body: JSON.stringify({
      name: 'Test Guest',
      email: 'guest@example.test',
      phone,
      paymentConsent: consent,
      eventId: 1,
      seats: 1,
      tables: 0,
      meals: [{ name: 'Beef Wellington', qty: 1, price: 1 }],
      seatingPreference: 'No preference',
      notes
    })
  });
}

async function createBooking(harness, phone, notes = '') {
  const { onRequestPost } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'bookings.js')));
  const response = await onRequestPost({ request: bookingRequest(phone, true, idempotencyKey, notes), env: harness.env });
  return { response, body: await response.json() };
}

function createAdminAccessToken(accessKeys) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: accessKeys.publicJwk.kid })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({
    iss: `https://${accessKeys.teamDomain}`,
    aud: accessKeys.audience,
    exp: now + 300,
    iat: now,
    email: 'admin@example.test'
  })).toString('base64url');
  const input = `${header}.${payload}`;
  const signer = createSign('RSA-SHA256');
  signer.update(input);
  signer.end();
  return `${input}.${signer.sign(accessKeys.privateKey).toString('base64url')}`;
}

test('guest checkout uses server pricing and confirms paid only after callback status verification', async () => {
  const harness = createHarness({ queryResponses: {
    'checkout-1': { ResponseCode: '0', ResultCode: '0', MpesaReceiptNumber: 'QUERY123' }
  } });
  try {
    const { response, body } = await createBooking(harness);
    assert.equal(response.status, 201);
    assert.equal(body.amount, 7300);
    assert.equal(body.status, 'pending');
    assert.equal(harness.pushPayloads[0].Amount, 7300);
    assert.equal(harness.pushPayloads[0].PartyA, '254712345678');

    const stored = harness.database.prepare(
      'SELECT guest_name, guest_email, guest_phone, guest_name_ciphertext, guest_email_ciphertext, notes, notes_ciphertext, status, total_kes FROM bookings WHERE reference = ?'
    ).get(body.reference);
    assert.equal(stored.guest_name, 'Encrypted');
    assert.equal(stored.guest_email, 'encrypted@example.invalid');
    assert.equal(stored.guest_phone, '+2547***678');
    assert.notEqual(stored.guest_name_ciphertext, 'Test Guest');
    assert.notEqual(stored.guest_email_ciphertext, 'guest@example.test');
    assert.equal(stored.notes, '');
    assert.ok(stored.notes_ciphertext);
    assert.equal(stored.status, 'payment_pending');
    assert.equal(stored.total_kes, 7300);
    const intent = harness.database.prepare(
      'SELECT phone_ciphertext, consent_at, consent_version FROM payment_intents WHERE booking_reference = ?'
    ).get(body.reference);
    assert.notEqual(intent.phone_ciphertext, '+254712345678');
    assert.ok(intent.consent_at);
    assert.equal(intent.consent_version, 'mobile-money-consent-v1');

    const { onRequestPost: callback } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'payments', 'mpesa', 'callback.js')));
    const callbackPayload = {
      Body: {
        stkCallback: {
          CheckoutRequestID: 'checkout-1',
          ResultCode: 0,
          CallbackMetadata: {
            Item: [
              { Name: 'Amount', Value: 7300 },
              { Name: 'PhoneNumber', Value: 254712345678 },
              { Name: 'MpesaReceiptNumber', Value: 'RECEIPT123' }
            ]
          }
        }
      }
    };
    const callbackRequest = () => new Request(harness.env.MPESA_CALLBACK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(callbackPayload)
    });
    assert.equal((await callback({ request: callbackRequest(), env: harness.env })).status, 200);
    assert.equal((await callback({ request: callbackRequest(), env: harness.env })).status, 200);
    assert.equal(harness.getQueryCount(), 1);
    const paid = harness.database.prepare(
      'SELECT status, mpesa_receipt FROM bookings WHERE reference = ?'
    ).get(body.reference);
    assert.equal(paid.status, 'paid');
    assert.equal(paid.mpesa_receipt, 'RECEIPT123');
    assert.equal(harness.database.prepare('SELECT COUNT(*) AS count FROM payment_audit WHERE event_type = ?')
      .get('provider_callback_received').count, 1);
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('guest recovery code fetches the encrypted booking details without exposing them to invalid tokens', async () => {
  const harness = createHarness();
  try {
    const { body } = await createBooking(harness, undefined, 'Please call on arrival.');
    harness.database.prepare('INSERT INTO events (id, event_date, event_json, deleted) VALUES (?, ?, ?, 0)')
      .run(1, '2099-06-14', JSON.stringify({ image: '/images/host-upload.webp' }));
    const { onRequestGet } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'bookings', 'details.js')));
    const recover = token => onRequestGet({
      request: new Request(`https://example.test/api/bookings/details?reference=${body.reference}`, {
        headers: { 'X-Booking-Token': token }
      }),
      env: harness.env
    });
    assert.equal((await recover('33333333-3333-4333-8333-333333333333')).status, 404);
    const response = await recover(accessToken);
    const details = await response.json();
    assert.equal(response.status, 200);
    assert.equal(details.guest.name, 'Test Guest');
    assert.equal(details.guest.email, 'guest@example.test');
    assert.equal(details.guest.phone, '+2547***678');
    assert.equal(details.guest.notes, 'Please call on arrival.');
    assert.equal(details.event.title, 'Black Tie Gala Night');
    assert.equal(details.event.image, '/images/host-upload.webp');
    assert.equal(details.order.total, 7300);
    assert.equal(details.payment.status, 'pending');
    assert.equal(details.payment.attempts.length, 1);
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('host booking retrieval is paginated, decrypts guest details, and requires Cloudflare Access', async () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const accessKeys = {
    teamDomain: 'example.cloudflareaccess.com',
    audience: 'test-admin-audience',
    privateKey: pair.privateKey,
    publicJwk: { ...pair.publicKey.export({ format: 'jwk' }), kid: 'test-admin-signing-key' }
  };
  accessKeys.publicJwk.alg = 'RS256';
  accessKeys.publicJwk.use = 'sig';
  const harness = createHarness({ accessKeys });
  try {
    const { body } = await createBooking(harness);
    const { onRequestGet } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'admin', 'bookings.js')));
    const url = 'https://example.test/api/admin/bookings?limit=1';
    const unauthorized = await onRequestGet({ request: new Request(url), env: harness.env });
    assert.equal(unauthorized.status, 401);
    const response = await onRequestGet({
      request: new Request(url, {
        headers: { 'Cf-Access-Jwt-Assertion': createAdminAccessToken(accessKeys) }
      }),
      env: harness.env
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.bookings.length, 1);
    assert.equal(result.bookings[0].reference, body.reference);
    assert.equal(result.bookings[0].guest.name, 'Test Guest');
    assert.equal(result.bookings[0].guest.email, 'guest@example.test');
    assert.equal(result.bookings[0].guest.phone, '+254712345678');
    assert.equal(result.bookings[0].payment.status, 'pending');
    assert.equal(result.bookings[0].payment.attempts.length, 1);
    assert.equal(result.hasMore, false);
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('status polling confirms payment when the callback is delayed', async () => {
  const harness = createHarness({ queryResponses: {
    'checkout-1': { ResponseCode: '0', ResultCode: '0', MpesaReceiptNumber: 'POLL123' }
  } });
  try {
    const { body } = await createBooking(harness);
    const { onRequestGet } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'bookings', 'status.js')));
    const response = await onRequestGet({
      request: new Request(`https://example.test/api/bookings/status?reference=${body.reference}`, {
        headers: { 'X-Booking-Token': accessToken }
      }),
      env: harness.env
    });
    const status = await response.json();
    assert.equal(status.status, 'paid');
    assert.equal(harness.database.prepare('SELECT status FROM bookings WHERE reference = ?')
      .get(body.reference).status, 'paid');
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('duplicate initial request is idempotent and does not send another prompt', async () => {
  const harness = createHarness();
  try {
    const first = await createBooking(harness);
    const secondResponse = await (await import(pathToFileURL(path.join(root, 'functions', 'api', 'bookings.js'))))
      .onRequestPost({ request: bookingRequest(), env: harness.env });
    const second = await secondResponse.json();
    assert.equal(first.body.reference, second.reference);
    assert.equal(secondResponse.status, 200);
    assert.equal(harness.getPushCount(), 1);
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('gateway outage exposes no provider details and prevents uncertain duplicate prompts', async () => {
  const harness = createHarness({ oauthFailure: true });
  try {
    const first = await createBooking(harness);
    assert.equal(first.response.status, 503);
    assert.equal(first.body.status, 'unknown');
    assert.equal(first.body.error.includes('raw provider diagnostic'), false);
    const duplicate = await (await import(pathToFileURL(path.join(root, 'functions', 'api', 'bookings.js'))))
      .onRequestPost({ request: bookingRequest(), env: harness.env });
    const duplicateBody = await duplicate.json();
    assert.equal(duplicateBody.status, 'unknown');
    assert.equal(harness.getPushCount(), 0);
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('invalid number, non-Kenyan country code, and missing consent do not create bookings', async () => {
  const harness = createHarness();
  try {
    const { onRequestPost } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'bookings.js')));
    for (const [phone, consent] of [['+14155552671', true], ['123', true], ['+254712345678', false]]) {
      const response = await onRequestPost({ request: bookingRequest(phone, consent, crypto.randomUUID()), env: harness.env });
      assert.equal(response.status, 400);
    }
    assert.equal(harness.database.prepare('SELECT COUNT(*) AS count FROM bookings').get().count, 0);
    assert.equal(harness.getPushCount(), 0);
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('past events cannot be booked through the API', async () => {
  const harness = createHarness();
  try {
    harness.database.prepare("UPDATE payment_event_catalog SET event_date = '2000-06-14' WHERE id = 1").run();
    const { response } = await createBooking(harness);
    assert.equal(response.status, 404);
    assert.equal(harness.database.prepare('SELECT COUNT(*) AS count FROM bookings').get().count, 0);
    assert.equal(harness.getPushCount(), 0);
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('oversized retry requests are rejected before database access', async () => {
  const harness = createHarness();
  try {
    const { onRequestPost: retry } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'bookings', 'retry.js')));
    const response = await retry({
      request: new Request('https://example.test/api/bookings/retry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': '33333333-3333-4333-8333-333333333333',
          'X-Booking-Token': accessToken
        },
        body: 'x'.repeat(20001)
      }),
      env: harness.env
    });

    assert.equal(response.status, 413);
    assert.equal(harness.database.prepare('SELECT COUNT(*) AS count FROM payment_intents').get().count, 0);
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('provider timeout is terminal before a throttled change-number retry', async () => {
  const harness = createHarness({
    queryResponses: {
      'checkout-1': { ResponseCode: '0', ResultCode: '1037', ResultDesc: 'The request timed out.' }
    }
  });
  try {
    const { body } = await createBooking(harness);
    const { onRequestGet } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'bookings', 'status.js')));
    const statusRequest = () => new Request(`https://example.test/api/bookings/status?reference=${body.reference}`, {
      headers: { 'X-Booking-Token': accessToken }
    });
    const status = await (await onRequestGet({ request: statusRequest(), env: harness.env })).json();
    assert.equal(status.status, 'timed_out');
    assert.equal(status.retryAllowed, true);

    const { onRequestPost: retry } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'bookings', 'retry.js')));
    const retryKey = '33333333-3333-4333-8333-333333333333';
    const retryRequest = () => new Request('https://example.test/api/bookings/retry', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': retryKey,
        'X-Booking-Token': accessToken
      },
      body: JSON.stringify({ reference: body.reference, phone: '+254711222333', paymentConsent: true })
    });
    const tooSoon = await retry({ request: retryRequest(), env: harness.env });
    assert.equal(tooSoon.status, 429);
    harness.database.prepare('UPDATE payment_intents SET last_attempt_at = ? WHERE booking_reference = ?')
      .run('2000-01-01T00:00:00.000Z', body.reference);
    const retriedResponse = await retry({ request: retryRequest(), env: harness.env });
    const retried = await retriedResponse.json();
    assert.equal(retriedResponse.status, 201);
    assert.equal(retried.status, 'pending');
    assert.equal(retried.phone, '+2547***333');
    assert.equal(harness.pushPayloads[1].PartyA, '254711222333');
    const duplicateRetry = await retry({ request: retryRequest(), env: harness.env });
    assert.equal(duplicateRetry.status, 200);
    assert.equal(harness.getPushCount(), 2);
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('concurrent retries reserve only one payment prompt', async () => {
  const harness = createHarness();
  try {
    const { body } = await createBooking(harness);
    harness.database.prepare(
      "UPDATE payment_intents SET status = 'failed', attempt_count = 1, last_attempt_at = '2000-01-01T00:00:00.000Z' WHERE booking_reference = ?"
    ).run(body.reference);
    harness.database.prepare(
      "UPDATE bookings SET status = 'payment_failed' WHERE reference = ?"
    ).run(body.reference);

    const { onRequestPost: retry } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'bookings', 'retry.js')));
    const retryRequest = key => new Request('https://example.test/api/bookings/retry', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
        'X-Booking-Token': accessToken
      },
      body: JSON.stringify({ reference: body.reference, phone: '+254711222333', paymentConsent: true })
    });
    const responses = await Promise.all([
      retry({ request: retryRequest('33333333-3333-4333-8333-333333333333'), env: harness.env }),
      retry({ request: retryRequest('44444444-4444-4444-8444-444444444444'), env: harness.env })
    ]);

    assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
    assert.equal(harness.getPushCount(), 2);
    assert.equal(harness.database.prepare('SELECT COUNT(*) AS count FROM payment_attempts').get().count, 2);
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('cancelled payment is not marked paid and bad/replayed callbacks are harmless', async () => {
  const harness = createHarness({
    queryResponses: {
      'checkout-1': { ResponseCode: '0', ResultCode: '1032', ResultDesc: 'Request cancelled by user.' }
    }
  });
  try {
    const { body } = await createBooking(harness);
    const { onRequestGet } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'bookings', 'status.js')));
    const status = await (await onRequestGet({
      request: new Request(`https://example.test/api/bookings/status?reference=${body.reference}`, {
        headers: { 'X-Booking-Token': accessToken }
      }),
      env: harness.env
    })).json();
    assert.equal(status.status, 'failed');
    assert.equal(status.failureReason, 'user_cancelled');
    assert.equal(harness.database.prepare('SELECT status FROM bookings WHERE reference = ?').get(body.reference).status, 'payment_failed');

    const { onRequestPost: callback } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'payments', 'mpesa', 'callback.js')));
    const badToken = await callback({
      request: new Request('https://example.test/api/payments/mpesa/callback?token=wrong', {
        method: 'POST',
        body: JSON.stringify({ Body: { stkCallback: { CheckoutRequestID: 'checkout-1', ResultCode: 0 } } })
      }),
      env: harness.env
    });
    assert.equal(badToken.status, 401);
    assert.equal(harness.database.prepare('SELECT status FROM bookings WHERE reference = ?').get(body.reference).status, 'payment_failed');
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('callback amount mismatch is held for review instead of marking booking paid', async () => {
  const harness = createHarness({
    queryResponses: {
      'checkout-1': { ResponseCode: '0', ResultCode: '0' }
    }
  });
  try {
    const { body } = await createBooking(harness);
    const { onRequestPost: callback } = await import(pathToFileURL(path.join(root, 'functions', 'api', 'payments', 'mpesa', 'callback.js')));
    const response = await callback({
      request: new Request(harness.env.MPESA_CALLBACK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ Body: { stkCallback: {
          CheckoutRequestID: 'checkout-1',
          ResultCode: 0,
          CallbackMetadata: { Item: [{ Name: 'Amount', Value: 1 }, { Name: 'PhoneNumber', Value: 254712345678 }] }
        } } })
      }),
      env: harness.env
    });
    assert.equal(response.status, 200);
    assert.equal(harness.database.prepare('SELECT status FROM payment_intents WHERE booking_reference = ?').get(body.reference).status, 'review');
    assert.equal(harness.database.prepare('SELECT status FROM bookings WHERE reference = ?').get(body.reference).status, 'payment_pending');
  } finally {
    harness.restoreFetch();
    harness.database.close();
  }
});

test('booking page checkout script is syntactically valid', () => {
  const html = fs.readFileSync(path.join(root, 'booking.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length > 0);
  for (const script of scripts) new vm.Script(script[1]);
});

test('event listing date helper uses Nairobi calendar dates', () => {
  const source = fs.readFileSync(path.join(root, 'data.js'), 'utf8');
  const script = new vm.Script(`${source}\nglobalThis.eventDateChecks = [isEventUpcoming({ date: '2000-01-01' }), isEventUpcoming({ date: '2099-01-01' }), ...events.map(isEventUpcoming)];`);
  const context = { Intl, Date };
  script.runInNewContext(context);
  assert.equal(context.eventDateChecks[0], false);
  assert.equal(context.eventDateChecks[1], true);
  assert.ok(context.eventDateChecks.slice(2).every(Boolean), 'all sample events should be upcoming');

  const database = new DatabaseSync(':memory:');
  try {
    database.exec(fs.readFileSync(path.join(root, 'migrations', '0003_guest_payments.sql'), 'utf8'));
    database.exec(fs.readFileSync(path.join(root, 'migrations', '0005_refresh_seed_event_dates.sql'), 'utf8'));
    const migratedDates = database.prepare('SELECT event_date FROM payment_event_catalog ORDER BY id')
      .all().map(event => event.event_date);
    assert.deepEqual(migratedDates, ['2027-01-16', '2027-02-11', '2027-03-06', '2027-04-24', '2027-05-15', '2027-06-12']);
  } finally {
    database.close();
  }
});
