const ADMIN_EVENTS_ENDPOINT = '/api/admin/events';
const adminError = document.getElementById('adminError');
const eventForm = document.getElementById('eventForm');
const eventList = document.getElementById('adminEventList');
const messageList = document.getElementById('adminMessages');
const imageInput = document.getElementById('eventImageFile');
const loadMoreMessagesBtn = document.getElementById('loadMoreMessagesBtn');
const bookingList = document.getElementById('adminBookings');
const loadMoreBookingsBtn = document.getElementById('loadMoreBookingsBtn');
let visibleEvents = events.slice();
let deletedEventIds = [];
let selectedImage = '';
let messageCursor = null;
let messageRequest = 0;
let messageById = new Map();
let bookingCursor = null;
let bookingRequest = 0;
let bookingByReference = new Map();

function showAdminError(message) {
  adminError.textContent = message;
  adminError.classList.remove('hidden');
}

function clearAdminError() {
  adminError.textContent = '';
  adminError.classList.add('hidden');
}

async function adminRequest(url, options = {}) {
  const response = await fetch(url, { ...options, credentials: 'same-origin', headers: {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...options.headers
  } });
  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    try {
      const result = await response.json();
      if (result.error) message = result.error;
    } catch {}
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

function mergeEvents(remote) {
  const merged = new Map(events.map(event => [event.id, event]));
  for (const event of remote.events || []) merged.set(event.id, event);
  deletedEventIds = remote.deletedIds || [];
  for (const id of deletedEventIds) merged.delete(id);
  visibleEvents = Array.from(merged.values()).sort((a, b) => a.date.localeCompare(b.date));
}

async function loadAdminEvents() {
  clearAdminError();
  eventList.textContent = 'Loading events…';
  try {
    mergeEvents(await adminRequest(ADMIN_EVENTS_ENDPOINT));
    renderAdminEvents();
  } catch (error) {
    eventList.innerHTML = '';
    showAdminError(`${error.message} Check Cloudflare Access, D1 setup, and the admin email allowlist.`);
  }
}

async function loadMessages({ append = false } = {}) {
  const requestId = ++messageRequest;
  if (!append) {
    messageCursor = null;
    messageById = new Map();
  }
  messageList.textContent = 'Loading messages…';
  try {
    const query = new URLSearchParams({ limit: '50' });
    if (append && messageCursor) query.set('before', String(messageCursor));
    const result = await adminRequest(`/api/admin/messages?${query}`);
    if (requestId !== messageRequest) return;
    if (!result || !Array.isArray(result.messages)) throw new Error('Invalid message response.');
    result.messages.forEach(message => messageById.set(message.id, message));
    messageCursor = result.nextCursor;
    const messages = Array.from(messageById.values()).sort((a, b) => b.id - a.id);
    messageList.innerHTML = messages.length ? messages.map(message => `
      <article class="admin-message">
        <strong>${escapeAdminText(message.name)}</strong>
        · <a href="mailto:${encodeURIComponent(message.email)}">${escapeAdminText(message.email)}</a>
        <small> · ${escapeAdminText(new Date(message.createdAt).toLocaleString())}</small>
        <p>${escapeAdminText(message.message)}</p>
      </article>`).join('') : '<p class="admin-empty">No guest messages yet.</p>';
    loadMoreMessagesBtn.classList.toggle('hidden', !result.hasMore);
  } catch (error) {
    if (requestId !== messageRequest) return;
    if (!append) messageList.textContent = 'Messages could not be loaded. Use Refresh inbox to retry.';
    showAdminError(`${error.message} Guest messages could not be loaded.`);
    if (append && messageCursor) loadMoreMessagesBtn.classList.remove('hidden');
  }
}

async function loadBookings({ append = false } = {}) {
  const requestId = ++bookingRequest;
  if (!append) {
    bookingCursor = null;
    bookingByReference = new Map();
  }
  if (!append) bookingList.textContent = 'Loading bookings…';
  try {
    const query = new URLSearchParams({ limit: '50' });
    if (append && bookingCursor) query.set('before', String(bookingCursor));
    const result = await adminRequest(`/api/admin/bookings?${query}`);
    if (requestId !== bookingRequest) return;
    if (!result || !Array.isArray(result.bookings)) throw new Error('Invalid booking response.');
    result.bookings.forEach(booking => bookingByReference.set(booking.reference, booking));
    bookingCursor = result.nextCursor;
    const bookings = Array.from(bookingByReference.values())
      .sort((left, right) => right.cursor - left.cursor);
    bookingList.innerHTML = bookings.length ? bookings.map(booking => {
      const guest = booking.guest || {};
      const event = booking.event || {};
      const order = booking.order || {};
      const payment = booking.payment || {};
      const attempts = Array.isArray(payment.attempts) ? payment.attempts : [];
      const attemptMarkup = attempts.length ? attempts.map(attempt =>
        `<li>${escapeAdminText(attempt.status)} · ${escapeAdminText(attempt.phone_masked)} · ${escapeAdminText(attempt.failure_reason || attempt.provider_transaction_id || '')}</li>`
      ).join('') : '<li>No payment attempts recorded.</li>';
      return `
        <details class="admin-booking">
          <summary><span><strong>${escapeAdminText(event.title || 'Booking')}</strong> · ${escapeAdminText(guest.name || 'Guest details unavailable')}</span>
            <span>${escapeAdminText(payment.status)} · ${formatKES(order.total || 0)}</span></summary>
          <div class="admin-booking-details">
            <p><strong>Reference:</strong> ${escapeAdminText(booking.reference)}</p>
            <p><strong>Event:</strong> ${escapeAdminText(event.date)} · ${escapeAdminText(event.time)} · ${escapeAdminText(event.venue)}</p>
            <p><strong>Guest:</strong> ${escapeAdminText(guest.name || 'Unavailable')} ·
              ${guest.email ? `<a href="mailto:${encodeURIComponent(guest.email)}">${escapeAdminText(guest.email)}</a>` : 'Email unavailable'} ·
              ${guest.phone ? `<a href="tel:${encodeURIComponent(guest.phone)}">${escapeAdminText(guest.phone)}</a>` : 'Phone unavailable'}</p>
            <p><strong>Order:</strong> ${Number(order.seats) || 0} seat(s) · ${Number(order.tables) || 0} table(s) · ${escapeAdminText(order.seatingPreference || '')}</p>
            <p><strong>Meals:</strong> ${escapeAdminText((order.meals || []).map(meal => `${meal.name} ×${meal.qty}`).join(', ') || 'None')}</p>
            <p><strong>Guest notes:</strong> ${escapeAdminText(guest.notes || 'None')}</p>
            <p><strong>Receipt:</strong> ${escapeAdminText(payment.receipt || 'Not available')} ·
              <strong>Transaction:</strong> ${escapeAdminText(payment.transactionId || 'Not available')}</p>
            <p><strong>Created:</strong> ${escapeAdminText(new Date(booking.createdAt).toLocaleString())}</p>
            <strong>Payment attempts</strong><ul class="admin-booking-attempts">${attemptMarkup}</ul>
          </div>
        </details>`;
    }).join('') : '<p class="admin-empty">No guest bookings yet.</p>';
    loadMoreBookingsBtn.classList.toggle('hidden', !result.hasMore);
  } catch (error) {
    if (requestId !== bookingRequest) return;
    if (!append) bookingList.textContent = 'Bookings could not be loaded. Use Refresh bookings to retry.';
    showAdminError(`${error.message} Guest bookings could not be loaded.`);
    if (append && bookingCursor) loadMoreBookingsBtn.classList.remove('hidden');
  }
}

function escapeAdminText(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function renderAdminEvents() {
  if (!visibleEvents.length) {
    eventList.innerHTML = '<p class="admin-empty">No event listings yet. Create your first event.</p>';
    return;
  }
  eventList.innerHTML = visibleEvents.map(event => `
    <article class="admin-event">
      <h3>${escapeAdminText(event.title)}</h3>
      <p>${escapeAdminText(event.category)} · ${escapeAdminText(event.date)} · ${formatKES(event.price)}</p>
      <p>${escapeAdminText(event.venue)}</p>
      <div class="admin-event-actions">
        <button type="button" class="btn-outline sm" data-edit="${event.id}">Edit</button>
        <button type="button" class="btn-outline sm danger-text" data-delete="${event.id}">Delete</button>
      </div>
    </article>`).join('');
}

function resetEventForm() {
  eventForm.reset();
  document.getElementById('eventId').value = '';
  document.getElementById('formTitle').textContent = 'Create an event';
  document.getElementById('saveEventBtn').textContent = 'Save event';
  selectedImage = '';
  document.getElementById('imagePreview').src = '';
  document.getElementById('imagePreview').classList.add('hidden');
}

function openEventForm(event) {
  resetEventForm();
  if (event) {
    document.getElementById('eventId').value = String(event.id);
    document.getElementById('eventTitle').value = event.title;
    document.getElementById('eventCategory').value = event.category;
    document.getElementById('eventDate').value = event.date;
    document.getElementById('eventTime').value = event.time;
    document.getElementById('eventVenue').value = event.venue;
    document.getElementById('eventAddress').value = event.address;
    document.getElementById('eventPrice').value = String(event.price);
    document.getElementById('eventCapacity').value = String(event.capacity);
    document.getElementById('eventSeatsLeft').value = String(event.seatsLeft);
    document.getElementById('eventDescription').value = event.description;
    document.getElementById('eventServices').value = (event.services || []).join(', ');
    document.getElementById('eventTags').value = (event.tags || []).join(', ');
    document.getElementById('eventMeals').value = (event.meals || []).map(meal =>
      `${meal.name} | ${meal.price} | ${meal.desc || ''}`).join('\n');
    document.getElementById('eventFeatured').checked = Boolean(event.isFeatured);
    selectedImage = event.image;
    const preview = document.getElementById('imagePreview');
    preview.src = event.image;
    preview.classList.remove('hidden');
    document.getElementById('formTitle').textContent = 'Edit event';
    document.getElementById('saveEventBtn').textContent = 'Update event';
  }
  eventForm.classList.remove('hidden');
  eventForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function splitList(value) {
  return value.split(',').map(item => item.trim()).filter(Boolean);
}

function readMeals() {
  return document.getElementById('eventMeals').value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const [name, price, ...description] = line.split('|').map(part => part.trim());
    if (!name || price === undefined || !Number.isFinite(Number(price))) {
      throw new Error('Meals must use the format: name | price | description.');
    }
    return { name, price: Number(price), desc: description.join(' | ') };
  });
}

async function compressImage(file) {
  if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choose a JPG, PNG or WebP image.');
  if (file.size > 12 * 1024 * 1024) throw new Error('Choose an image smaller than 12 MB.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Image compression is unavailable in this browser.');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.78));
  if (!blob) throw new Error('Unable to compress this image.');
  if (blob.size > 480 * 1024) throw new Error('Compressed image must be under 480 KB. Choose a smaller image.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Unable to read the compressed image.'));
    reader.readAsDataURL(blob);
  });
}

imageInput.addEventListener('change', async () => {
  clearAdminError();
  try {
    selectedImage = await compressImage(imageInput.files[0]);
    const preview = document.getElementById('imagePreview');
    preview.src = selectedImage;
    preview.classList.remove('hidden');
  } catch (error) {
    imageInput.value = '';
    showAdminError(error.message);
  }
});

eventForm.addEventListener('submit', async event => {
  event.preventDefault();
  clearAdminError();
  const id = document.getElementById('eventId').value;
  const title = document.getElementById('eventTitle').value.trim();
  if (!selectedImage) {
    showAdminError('Upload an event image or edit an existing event with its current image.');
    return;
  }
  const existing = visibleEvents.find(item => item.id === Number(id));
  const slug = title.toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const payload = {
    title,
    slug: existing && existing.title === title ? existing.slug : slug,
    category: document.getElementById('eventCategory').value,
    date: document.getElementById('eventDate').value,
    time: document.getElementById('eventTime').value.trim(),
    venue: document.getElementById('eventVenue').value.trim(),
    address: document.getElementById('eventAddress').value.trim(),
    price: Number(document.getElementById('eventPrice').value),
    capacity: Number(document.getElementById('eventCapacity').value),
    seatsLeft: Number(document.getElementById('eventSeatsLeft').value),
    description: document.getElementById('eventDescription').value.trim(),
    services: splitList(document.getElementById('eventServices').value),
    tags: splitList(document.getElementById('eventTags').value),
    meals: [],
    isFeatured: document.getElementById('eventFeatured').checked,
    image: selectedImage
  };
  try {
    payload.meals = readMeals();
    await adminRequest(id ? `${ADMIN_EVENTS_ENDPOINT}/${id}` : ADMIN_EVENTS_ENDPOINT, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    });
    eventForm.classList.add('hidden');
    resetEventForm();
    await loadAdminEvents();
  } catch (error) {
    showAdminError(error.message);
  }
});

eventList.addEventListener('click', async event => {
  const editButton = event.target.closest('[data-edit]');
  const deleteButton = event.target.closest('[data-delete]');
  if (editButton) {
    const selected = visibleEvents.find(item => item.id === Number(editButton.dataset.edit));
    if (selected) openEventForm(selected);
  }
  if (deleteButton) {
    const selected = visibleEvents.find(item => item.id === Number(deleteButton.dataset.delete));
    if (!selected || !window.confirm(`Delete "${selected.title}"? This removes it from the public event listings.`)) return;
    clearAdminError();
    try {
      await adminRequest(`${ADMIN_EVENTS_ENDPOINT}/${selected.id}`, { method: 'DELETE' });
      await loadAdminEvents();
    } catch (error) {
      showAdminError(error.message);
    }
  }
});

document.getElementById('createEventBtn').addEventListener('click', () => openEventForm());
document.getElementById('refreshEventsBtn').addEventListener('click', loadAdminEvents);
document.getElementById('refreshMessagesBtn').addEventListener('click', () => loadMessages());
loadMoreMessagesBtn.addEventListener('click', () => loadMessages({ append: true }));
document.getElementById('refreshBookingsBtn').addEventListener('click', () => loadBookings());
loadMoreBookingsBtn.addEventListener('click', () => loadBookings({ append: true }));
document.getElementById('cancelEditBtn').addEventListener('click', () => eventForm.classList.add('hidden'));
document.getElementById('cancelFormBtn').addEventListener('click', () => eventForm.classList.add('hidden'));
loadAdminEvents();
loadMessages();
loadBookings();
