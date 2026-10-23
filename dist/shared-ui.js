document.addEventListener('DOMContentLoaded', () => {
  const footer = document.querySelector('footer.footer');
  if (footer) {
    footer.innerHTML = `
      <div class="footer-inner">
        <div class="footer-brand">
          <a class="footer-logo" href="index.html"><img class="brand-mark" src="images/logo.svg" alt=""/> Otara SkyPro</a>
          <p>Conveniently manage your events with us — from intimate dinners to grand galas.</p>
        </div>
        <nav class="footer-links" aria-label="Footer navigation">
          <h4>Navigate</h4><a href="index.html">Home</a><a href="events.html">Events</a><a href="booking.html">Book a Space</a><a href="dashboard.html">My Dashboard</a><a href="admin.html">Host Portal</a>
        </nav>
        <nav class="footer-links" aria-label="Contact">
          <h4>Contact</h4><a href="tel:+254705995775">+254 705 995 775</a><a href="mailto:skypro@atomicmail.io">skypro@atomicmail.io</a>
          <button class="footer-contact-link" type="button" data-chat-open>Contact the team</button>
        </nav>
        <div class="footer-newsletter">
          <h4>Newsletter</h4><p>Get first access to new events and exclusive offers.</p>
          <form class="newsletter-form" onsubmit="return submitNewsletter(event)">
            <input type="email" placeholder="you@email.com" required aria-label="Email address" autocomplete="email"/>
            <button type="submit" aria-label="Subscribe">${typeof icon === 'function' ? icon('send') : '→'}</button>
          </form>
        </div>
      </div>
      <div class="footer-bottom"><p>© <span id="year">${Math.max(2026, new Date().getFullYear())}</span> Otara SkyPro · Crafted with care in Nairobi.</p></div>`;
  }

  const chat = document.createElement('aside');
  chat.className = 'site-chat';
  chat.innerHTML = `
    <section class="chat-panel hidden" id="siteChatPanel" aria-label="Message Otara SkyPro">
      <div class="chat-header"><div><strong>Talk to our team</strong><small>We usually reply within one working day.</small></div>
        <button type="button" class="chat-close" data-chat-close aria-label="Close chat">×</button>
      </div>
      <form class="chat-form" id="siteChatForm">
        <label for="chatName">Name</label><input id="chatName" name="name" autocomplete="name" required maxlength="100"/>
        <label for="chatEmail">Email</label><input id="chatEmail" name="email" type="email" autocomplete="email" required maxlength="160"/>
        <label for="chatMessage">Message</label><textarea id="chatMessage" name="message" required maxlength="2000" rows="4"></textarea>
        <button type="submit" class="btn-primary full-w">Send message</button>
      </form>
      <p class="chat-status" id="chatStatus" aria-live="polite"></p>
    </section>
    <button type="button" class="chat-launcher" data-chat-open aria-expanded="false" aria-controls="siteChatPanel" aria-label="Open team chat">
      <span aria-hidden="true">✉</span><span>Chat with us</span>
    </button>`;
  document.body.append(chat);

  const panel = chat.querySelector('#siteChatPanel');
  const launchers = document.querySelectorAll('[data-chat-open]');
  const toggleChat = open => {
    panel.classList.toggle('hidden', !open);
    chat.querySelector('.chat-launcher').setAttribute('aria-expanded', String(open));
    if (open) chat.querySelector('#chatName').focus();
  };
  launchers.forEach(button => button.addEventListener('click', () => toggleChat(true)));
  chat.querySelector('[data-chat-close]').addEventListener('click', () => toggleChat(false));
  chat.querySelector('#siteChatForm').addEventListener('submit', async event => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const name = String(form.get('name') || '').trim();
    const email = String(form.get('email') || '').trim();
    const message = String(form.get('message') || '').trim();
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !message) return;
    const status = chat.querySelector('#chatStatus');
    try {
      const response = await fetch('/api/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, message })
      });
      let result;
      try {
        result = await response.json();
      } catch {
        throw new Error(`Message failed (${response.status}).`);
      }
      if (!response.ok) throw new Error(result.error || `Message failed (${response.status}).`);
      formElement.reset();
      status.textContent = 'Message received. Our team will be in touch.';
    } catch (error) {
      status.textContent = `${error.message} Please email skypro@atomicmail.io instead.`;
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.classList.contains('hidden')) toggleChat(false);
  });
});
