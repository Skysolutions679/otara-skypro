/* ============================================================
   Otara SkyPro — Notifications & Communication v3
   ============================================================ */
const NOTIF_KEY   = 'otara_notifications_v3';
const BOOKING_KEY = 'otara_bookings_v3';
const SUB_KEY     = 'otara_subscribers_v3';
const SESSION_KEY = 'otara_banner_dismissed_v3';
const WELCOME_KEY = 'otara_welcomed_v3';

const safeGet = (k, fallback) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } };
const safeSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

/* ---------------- Notification model ---------------- */
function getNotifications() { return safeGet(NOTIF_KEY, []); }
function saveNotifications(list) { safeSet(NOTIF_KEY, list.slice(0, 60)); }

function addNotification(title, body, opts = {}) {
  const list = getNotifications();
  list.unshift({
    id: Date.now() + Math.random().toString(36).slice(2, 6),
    title, body,
    icon: opts.icon || 'bell',
    link: opts.link || null,
    time: new Date().toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' }),
    read: false
  });
  saveNotifications(list);
  renderNotifDot();
  renderNotifPanel();
}

function getUnreadCount() { return getNotifications().filter(n => !n.read).length; }

/* ---------------- Render ---------------- */
function renderNotifDot() {
  const dot = document.getElementById('notifDot');
  if (dot) dot.classList.toggle('is-on', getUnreadCount() > 0);
}

function renderNotifPanel() {
  const list = document.getElementById('notifList');
  if (!list) return;
  const notifs = getNotifications();
  if (!notifs.length) {
    list.innerHTML = `<p class="notif-empty">You&rsquo;re all caught up. Nothing new here.</p>`;
    return;
  }
  list.innerHTML = notifs.map(n => `
    <div class="notif-item ${n.read ? '' : 'is-unread'}" data-id="${n.id}">
      <span class="notif-item-icon">${icon(n.icon)}</span>
      <div class="notif-item-body">
        <p class="notif-item-title">${escapeHTML(n.title || 'Notification')}</p>
        <p class="notif-item-text">${escapeHTML(n.body)}</p>
        <span class="notif-item-time">${n.time}</span>
      </div>
      <button type="button" class="notif-item-dismiss" data-dismiss="${n.id}" aria-label="Dismiss">
        ${icon('close','icon-sm')}
      </button>
    </div>`).join('');
}

function markAllRead() {
  saveNotifications(getNotifications().map(n => ({ ...n, read: true })));
  renderNotifDot();
}

function clearNotifs() {
  saveNotifications([]);
  renderNotifDot();
  renderNotifPanel();
  const tab = document.getElementById('notifTabContent');
  if (tab) tab.innerHTML = `<div class="empty-state"><div class="empty-icon">${icon('bell')}</div><h3>No Notifications</h3><p>Notifications from bookings and reminders appear here.</p></div>`;
}

function toggleNotifPanel(force) {
  const panel = document.getElementById('notifPanel');
  const btn = document.getElementById('notifBtn');
  if (!panel) return;
  const isOpen = typeof force === 'boolean' ? force : panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !isOpen);
  btn && btn.setAttribute('aria-expanded', String(isOpen));
  if (isOpen) { markAllRead(); renderNotifPanel(); }
}

function closeNotif() {
  const banner = document.getElementById('notifBanner');
  if (banner) {
    banner.classList.remove('is-visible');
    setTimeout(() => banner.classList.add('hidden'), 500);
  }
  try { sessionStorage.setItem(SESSION_KEY, '1'); } catch {}
}

function showNotifBanner(msg, iconName = 'bell') {
  const banner = document.getElementById('notifBanner');
  const text = document.getElementById('notifText');
  if (!banner || !text) return;
  text.innerHTML = `<span style="display:inline-flex;align-items:center;gap:.5rem">${icon(iconName)} ${escapeHTML(msg)}</span>`;
  banner.classList.remove('hidden');
  requestAnimationFrame(() => setTimeout(() => banner.classList.add('is-visible'), 30));
  clearTimeout(showNotifBanner._t);
  showNotifBanner._t = setTimeout(closeNotif, 6500);
}

/* ---------------- Reminder setter (from events modal) ---------------- */
function setReminder(eventId) {
  const ev = events.find(e => e.id === eventId);
  if (!ev) return;
  addNotification('Reminder set', `"${ev.title}" on ${formatDateParts(ev.date).full} at ${ev.venue}.`, { icon: 'calendar', link: 'booking.html?event=' + ev.id });
  showNotifBanner('Reminder saved for ' + ev.title, 'check-circle');
  const modal = document.getElementById('eventModal');
  if (modal) modal.classList.add('hidden');
  document.body.style.overflow = '';
}

/* ---------------- Communication: messages & newsletter ---------------- */
function subscribeNewsletter(email) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return false;
  const list = safeGet(SUB_KEY, []);
  if (list.includes(email)) return true;
  list.push(email);
  safeSet(SUB_KEY, list);
  addNotification('Subscribed', `You're on the list — welcome to Otara SkyPro (${email}).`, { icon: 'check-circle' });
  showNotifBanner('You\'re subscribed — welcome!', 'check-circle');
  return true;
}

/* ---------------- Boot ---------------- */
function initNotifications() {
  renderNotifDot();
  renderNotifPanel();

  /* Fire scheduled reminders from confirmed bookings */
  const bookings = safeGet(BOOKING_KEY, []);
  const now = Date.now();
  bookings.forEach(b => {
    if (!b.reminderPref || b.reminderPref === 'none' || b.status === 'Cancelled') return;
    const evDate = new Date(b.date).getTime();
    if (isNaN(evDate)) return;
    const diffDays = Math.ceil((evDate - now) / 86400000);
    const map = { '1day': 1, '3days': 3, '1week': 7, 'onday': 0 };
    if (map[b.reminderPref] !== diffDays) return;
    const key = `notif_fired_${b.ref}_${b.reminderPref}`;
    if (localStorage.getItem(key)) return;
    addNotification(
      'Event reminder',
      `"${b.event}" is ${diffDays === 0 ? 'TODAY' : `in ${diffDays} day${diffDays === 1 ? '' : 's'}`} — ${b.venue}. Ref: ${b.ref}`,
      { icon: 'calendar', link: 'dashboard.html' }
    );
    showNotifBanner(`"${b.event}" is ${diffDays === 0 ? 'today' : `in ${diffDays} day${diffDays === 1 ? '' : 's'}`}!`, 'calendar');
    localStorage.setItem(key, '1');
  });

  /* Welcome once */
  if (!localStorage.getItem(WELCOME_KEY)) {
    addNotification('Welcome to Otara SkyPro', 'Discover and book Kenya\'s finest curated events.', { icon: 'sparkle' });
    localStorage.setItem(WELCOME_KEY, '1');
  }

  /* Close-on-outside + Escape */
  document.addEventListener('click', e => {
    const panel = document.getElementById('notifPanel');
    const btn = document.getElementById('notifBtn');
    if (!panel || panel.classList.contains('hidden')) return;
    if (panel.contains(e.target) || (btn && btn.contains(e.target))) return;
    toggleNotifPanel(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      const panel = document.getElementById('notifPanel');
      if (panel && !panel.classList.contains('hidden')) toggleNotifPanel(false);
      const cm = document.getElementById('contactModal');
      if (cm && !cm.classList.contains('hidden')) closeContactModal();
    }
  });

  /* Dismiss notification */
  const list = document.getElementById('notifList');
  if (list) list.addEventListener('click', e => {
    const btn = e.target.closest('[data-dismiss]');
    if (!btn) return;
    const id = btn.getAttribute('data-dismiss');
    saveNotifications(getNotifications().filter(n => String(n.id) !== String(id)));
    renderNotifPanel();
    renderNotifDot();
  });
}

/* ---------------- Helpers ---------------- */
function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------------- Contact modal ---------------- */
function openContactModal() {
  const m = document.getElementById('contactModal');
  if (m) { m.classList.remove('hidden'); document.body.style.overflow = 'hidden'; }
}
function closeContactModal() {
  const m = document.getElementById('contactModal');
  if (m) { m.classList.add('hidden'); document.body.style.overflow = ''; }
}
async function submitContactForm(e) {
  e.preventDefault();
  const name = document.getElementById('contactName').value.trim();
  const email = document.getElementById('contactEmail').value.trim();
  const subject = document.getElementById('contactSubject').value.trim();
  const body = document.getElementById('contactBody').value.trim();
  if (!name || !email || !body) { alert('Please fill in name, email and message.'); return false; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { alert('Please enter a valid email.'); return false; }
  try {
    const response = await fetch('/api/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, message: `${subject ? `Subject: ${subject}\n\n` : ''}${body}` })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Message failed (${response.status}).`);
    closeContactModal();
    document.getElementById('contactForm').reset();
    showNotifBanner('Message sent — we\'ll reply soon.', 'send');
  } catch (error) {
    console.error('Unable to send contact form:', error);
    alert(`${error.message} Please try again or email skypro@atomicmail.io.`);
  }
  return false;
}

/* ---------------- Newsletter ---------------- */
function submitNewsletter(e) {
  e.preventDefault();
  const input = e.target.querySelector('input[type="email"]');
  if (!input) return false;
  const ok = subscribeNewsletter(input.value.trim());
  if (ok) input.value = '';
  return false;
}
