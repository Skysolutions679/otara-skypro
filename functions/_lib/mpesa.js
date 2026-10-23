let cachedAccessToken;
let cachedTokenIdentity;
let tokenExpiresAt = 0;

export class PaymentProviderError extends Error {
  constructor(kind, code = '') {
    super('Payment provider request failed.');
    this.name = 'PaymentProviderError';
    this.kind = kind;
    this.code = code;
  }
}

function required(env, name) {
  const value = String(env[name] || '').trim();
  if (!value) throw new Error('Payment configuration is incomplete.');
  return value;
}

function getConfig(env) {
  const mode = String(env.MPESA_ENV || 'sandbox').trim().toLowerCase();
  if (!['sandbox', 'production'].includes(mode)) throw new Error('Payment configuration is invalid.');
  const urls = {
    oauth: required(env, 'MPESA_OAUTH_URL'),
    stkPush: required(env, 'MPESA_STK_PUSH_URL'),
    stkQuery: required(env, 'MPESA_STK_QUERY_URL')
  };
  for (const value of Object.values(urls)) {
    let url;
    try {
      url = new URL(value);
    } catch (error) {
      throw new Error('Payment configuration is invalid.');
    }
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.safaricom.co.ke')) {
      throw new Error('Payment configuration is invalid.');
    }
  }
  const shortCode = required(env, 'MPESA_SHORTCODE');
  const transactionType = String(env.MPESA_TRANSACTION_TYPE || 'CustomerPayBillOnline').trim();
  const callbackUrl = required(env, 'MPESA_CALLBACK_URL');
  const callbackToken = required(env, 'MPESA_CALLBACK_TOKEN');
  const consumerKey = required(env, 'MPESA_CONSUMER_KEY');
  const consumerSecret = required(env, 'MPESA_CONSUMER_SECRET');
  const passkey = required(env, 'MPESA_PASSKEY');
  let parsedCallbackUrl;
  try {
    parsedCallbackUrl = new URL(callbackUrl);
  } catch (error) {
    throw new Error('Payment configuration is invalid.');
  }
  if (!/^\d{5,10}$/.test(shortCode) || callbackToken.length < 32 ||
      parsedCallbackUrl.protocol !== 'https:' ||
      parsedCallbackUrl.searchParams.get('token') !== callbackToken ||
      !['CustomerPayBillOnline', 'CustomerBuyGoodsOnline'].includes(transactionType)) {
    throw new Error('Payment configuration is invalid.');
  }
  return { ...urls, shortCode, transactionType, callbackUrl, callbackToken, consumerKey, consumerSecret, passkey };
}

function providerErrorCode(result) {
  const text = `${result && result.errorMessage || ''} ${result && result.ResponseDescription || ''} ${result && result.ResultDesc || ''}`.toLowerCase();
  if (text.includes('insufficient')) return 'insufficient_funds';
  if (text.includes('cancel')) return 'user_cancelled';
  if (text.includes('timeout') || text.includes('timed out') || text.includes('expired')) return 'timeout';
  if (text.includes('duplicate')) return 'duplicate_request';
  if (text.includes('phone') || text.includes('subscriber') || text.includes('network')) return 'invalid_number';
  return 'payment_failed';
}

async function parseProviderResponse(response) {
  let result;
  try {
    result = await response.json();
  } catch (error) {
    throw new PaymentProviderError('unavailable');
  }
  if (!response.ok) throw new PaymentProviderError('unavailable');
  return result;
}

async function getAccessToken(config) {
  const identity = await hashSecret(`${config.oauth}\0${config.consumerKey}\0${config.consumerSecret}`);
  if (cachedAccessToken && cachedTokenIdentity === identity && tokenExpiresAt > Date.now() + 30000) {
    return cachedAccessToken;
  }
  let response;
  try {
    const credentials = btoa(`${config.consumerKey}:${config.consumerSecret}`);
    response = await fetch(config.oauth, {
      headers: { Authorization: `Basic ${credentials}` },
      signal: AbortSignal.timeout(12000)
    });
  } catch (error) {
    throw new PaymentProviderError('unavailable');
  }
  const result = await parseProviderResponse(response);
  if (typeof result.access_token !== 'string' || !result.access_token) {
    throw new PaymentProviderError('unavailable');
  }
  cachedAccessToken = result.access_token;
  cachedTokenIdentity = identity;
  tokenExpiresAt = Date.now() + Math.max(60, Number(result.expires_in) || 3600) * 1000;
  return cachedAccessToken;
}

function getTimestamp() {
  const values = Object.fromEntries(new Intl.DateTimeFormat('en', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${values.year}${values.month}${values.day}${values.hour}${values.minute}${values.second}`;
}

export function normalizeKenyanPhone(value) {
  const input = String(value || '').trim();
  if (!input) throw new Error('Enter a Kenyan mobile number.');
  if (/^\+\d/.test(input) && !input.startsWith('+254')) {
    throw new Error('This checkout currently supports Kenyan numbers (+254) only.');
  }
  const digits = input.replace(/\D/g, '');
  const phone = digits.startsWith('0') ? `254${digits.slice(1)}` :
    digits.startsWith('254') ? digits : `254${digits}`;
  if (!/^254(?:7|1)\d{8}$/.test(phone)) {
    throw new Error('Enter a valid Kenyan mobile number in +254 format.');
  }
  return `+${phone}`;
}

export async function preparePhoneForPayment(env, value) {
  getConfig(env);
  const phone = normalizeKenyanPhone(value);
  return {
    phone,
    phoneCiphertext: await encryptPhone(env, phone),
    phoneMasked: maskPhone(phone)
  };
}

export function maskPhone(phone) {
  const digits = String(phone).replace(/\D/g, '');
  return `+${digits.slice(0, 4)}***${digits.slice(-3)}`;
}

function decodeBase64(value) {
  try {
    return Uint8Array.from(atob(value), character => character.charCodeAt(0));
  } catch (error) {
    throw new Error('Payment encryption key is invalid.');
  }
}

function encodeBase64(bytes) {
  let binary = '';
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

export async function hashSecret(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return encodeBase64(new Uint8Array(digest));
}

export function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function getEncryptionKey(env) {
  const bytes = decodeBase64(required(env, 'BOOKING_ENCRYPTION_KEY'));
  if (bytes.length !== 32) throw new Error('Payment encryption key must be 32 bytes.');
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function encryptSensitiveValue(env, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await getEncryptionKey(env),
    new TextEncoder().encode(value)
  );
  const combined = new Uint8Array(iv.length + encrypted.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(encrypted), iv.length);
  return encodeBase64(combined);
}

export async function encryptBookingPii(env, { name, email, notes }) {
  const [nameCiphertext, emailCiphertext, notesCiphertext] = await Promise.all([
    encryptSensitiveValue(env, name),
    encryptSensitiveValue(env, email),
    encryptSensitiveValue(env, notes)
  ]);
  return { nameCiphertext, emailCiphertext, notesCiphertext };
}

export async function encryptPhone(env, phone) {
  return encryptSensitiveValue(env, phone);
}

async function decryptSensitiveValue(env, ciphertext) {
  const bytes = decodeBase64(ciphertext);
  if (bytes.length < 28) throw new Error('Encrypted guest details are invalid.');
  const iv = bytes.slice(0, 12);
  const encrypted = bytes.slice(12);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await getEncryptionKey(env), encrypted);
  return new TextDecoder().decode(plain);
}

async function decryptPhone(env, ciphertext) {
  return decryptSensitiveValue(env, ciphertext);
}

export async function decryptBookingPii(env, booking) {
  const nameCiphertext = booking.nameCiphertext ?? booking.guest_name_ciphertext;
  const emailCiphertext = booking.emailCiphertext ?? booking.guest_email_ciphertext;
  const notesCiphertext = booking.notesCiphertext || booking.notes_ciphertext;
  const phoneCiphertext = booking.phoneCiphertext || booking.phone_ciphertext;
  const [name, email, notes, phone] = await Promise.all([
    nameCiphertext ? decryptSensitiveValue(env, nameCiphertext) : null,
    emailCiphertext ? decryptSensitiveValue(env, emailCiphertext) : null,
    notesCiphertext ? decryptSensitiveValue(env, notesCiphertext) : null,
    phoneCiphertext ? decryptSensitiveValue(env, phoneCiphertext) : null
  ]);
  return { name, email, notes, phone };
}

export function decryptPhoneForComparison(env, ciphertext) {
  return decryptPhone(env, ciphertext);
}

async function providerPost(config, url, body) {
  const token = await getAccessToken(config);
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    });
  } catch (error) {
    throw new PaymentProviderError('unknown');
  }
  return parseProviderResponse(response);
}

function getDarajaPassword(config, timestamp) {
  return btoa(`${config.shortCode}${config.passkey}${timestamp}`);
}

export async function startStkPush(env, booking) {
  const config = getConfig(env);
  const phone = await decryptPhone(env, booking.phoneCiphertext);
  const timestamp = getTimestamp();
  let result;
  try {
    result = await providerPost(config, config.stkPush, {
      BusinessShortCode: config.shortCode,
      Password: getDarajaPassword(config, timestamp),
      Timestamp: timestamp,
      TransactionType: config.transactionType,
      Amount: booking.totalKes,
      PartyA: phone.replace(/\D/g, ''),
      PartyB: config.shortCode,
      PhoneNumber: phone.replace(/\D/g, ''),
      CallBackURL: config.callbackUrl,
      AccountReference: `OTE${booking.reference.replace(/-/g, '').slice(0, 9)}`,
      TransactionDesc: `Event booking ${booking.reference.slice(0, 20)}`
    });
  } catch (error) {
    if (error instanceof PaymentProviderError && error.kind === 'unknown') throw error;
    throw new PaymentProviderError('unavailable');
  }
  if (String(result.ResponseCode) !== '0') {
    throw new PaymentProviderError('rejected', providerErrorCode(result));
  }
  if (!result.CheckoutRequestID || !result.MerchantRequestID) {
    throw new PaymentProviderError('unknown');
  }
  return {
    requestId: String(result.CheckoutRequestID),
    merchantRequestId: String(result.MerchantRequestID)
  };
}

export async function queryStkPush(env, requestId) {
  const config = getConfig(env);
  const timestamp = getTimestamp();
  const result = await providerPost(config, config.stkQuery, {
    BusinessShortCode: config.shortCode,
    Password: getDarajaPassword(config, timestamp),
    Timestamp: timestamp,
    CheckoutRequestID: requestId
  });
  if (result.ResultCode === undefined || result.ResultCode === null) return { status: 'pending' };
  if (String(result.ResultCode) === '0') {
    return {
      status: 'paid',
      providerTransactionId: typeof result.MpesaReceiptNumber === 'string' ? result.MpesaReceiptNumber : null
    };
  }
  const reason = providerErrorCode(result);
  return { status: reason === 'timeout' ? 'timed_out' : 'failed', reason };
}

export function getCallbackDetails(callback) {
  const items = callback && callback.CallbackMetadata && Array.isArray(callback.CallbackMetadata.Item)
    ? callback.CallbackMetadata.Item
    : [];
  const getValue = name => items.find(item => item && item.Name === name)?.Value;
  return {
    amount: Number(getValue('Amount')),
    phone: getValue('PhoneNumber') === undefined ? null : String(getValue('PhoneNumber')),
    transactionId: typeof getValue('MpesaReceiptNumber') === 'string'
      ? getValue('MpesaReceiptNumber')
      : null
  };
}

export function isValidCallbackToken(env, value) {
  let expected;
  try {
    expected = required(env, 'MPESA_CALLBACK_TOKEN');
  } catch (error) {
    return false;
  }
  return constantTimeEqual(expected, value);
}
