/* ============================================================
   Otara SkyPro — Data Layer v3
   Schema versioning · typed shapes · shared builders
   ============================================================ */

const SCHEMA_VERSION = 3;

/* ------------------------------------------------------------------
   EVENT MODEL
   @typedef {Object} Event
   @property {number}   id
   @property {string}   slug
   @property {string}   title
   @property {string}   category      - Corporate|Wedding|Festival|Tech|Social
   @property {string}   date          - ISO YYYY-MM-DD
   @property {string}   time          - Human-friendly range
   @property {string}   venue
   @property {string}   address
   @property {number}   price         - KES, per seat
   @property {string}   currency      - ISO 4217
   @property {number}   capacity
   @property {number}   seatsLeft
   @property {boolean}  isFeatured
   @property {string}   image         - Local /images/* path
   @property {string}   description
   @property {string[]} services
   @property {Meal[]}   meals
   @property {string[]} tags
   ------------------------------------------------------------------ */

/* @typedef {Object} Meal
   @property {string} name
   @property {number} price
   @property {string} desc */

const events = [
  {
    id: 1, slug: 'black-tie-gala-2027', title: 'Black Tie Gala Night',
    category: 'Corporate', date: '2027-01-16', time: '7:00 PM – 11:00 PM',
    venue: 'Radisson Blu Nairobi, Upper Hill', address: 'Upper Hill, Nairobi',
    price: 5500, currency: 'KES', capacity: 120, seatsLeft: 42, isFeatured: true,
    image: 'images/btg.png',
    description: 'An exquisite black-tie evening celebrating excellence in business and innovation. Featuring a five-course gourmet dinner, live jazz ensemble, keynote speakers, and an awards ceremony honoring Kenya\'s top business leaders.',
    services: ['Catering','Live Jazz','AV & Sound','Photography','Valet Parking','Décor & Florals'],
    meals: [
      { name: 'Beef Wellington', price: 1800, desc: 'Prime tenderloin, mushroom duxelles, puff pastry' },
      { name: 'Pan-Seared Salmon', price: 1600, desc: 'Lemon butter, asparagus, wild rice' },
      { name: 'Vegetarian Risotto', price: 1200, desc: 'Truffle-infused arborio, roasted vegetables' },
      { name: 'Cocktail Package', price: 800, desc: 'Unlimited premium cocktails for 3 hours' },
      { name: 'Dessert Trio', price: 600, desc: 'Crème brûlée, tiramisu, dark chocolate mousse' }
    ],
    tags: ['black-tie','awards','gala','networking']
  },
  {
    id: 2, slug: 'east-africa-tech-summit-2027', title: 'East Africa Tech Summit 2027',
    category: 'Tech', date: '2027-02-11', time: '8:00 AM – 6:00 PM',
    venue: 'KICC — Kenyatta International Convention Centre', address: 'City Square, Nairobi',
    price: 3500, currency: 'KES', capacity: 450, seatsLeft: 210, isFeatured: true,
    image: 'images/tech.jpg',
    description: 'East Africa\'s premier technology gathering featuring 60+ speakers, product showcases, startup pitch competitions, and deep-dive workshops on AI, fintech, agritech and climate tech.',
    services: ['AV & Sound','Livestream','Catering','Photography','Workshop Rooms','Networking Lounges'],
    meals: [
      { name: 'Full Day Catering', price: 1500, desc: 'Breakfast, lunch, coffee breaks' },
      { name: 'Lunch Only', price: 800, desc: 'Buffet lunch with vegetarian options' },
      { name: 'VIP Speakers Dinner', price: 2500, desc: 'Exclusive sit-down with keynotes' },
      { name: 'Coffee & Snacks Pass', price: 400, desc: 'Unlimited specialty coffee and snacks' }
    ],
    tags: ['tech','conference','networking','ai']
  },
  {
    id: 3, slug: 'luxury-wedding-expo-2027', title: 'Luxury Wedding Showcase & Expo',
    category: 'Wedding', date: '2027-03-06', time: '10:00 AM – 5:00 PM',
    venue: 'Windsor Golf & Country Club, Nairobi', address: 'Windsor, Nairobi',
    price: 1500, currency: 'KES', capacity: 200, seatsLeft: 88, isFeatured: true,
    image: 'images/wed.jpg',
    description: 'Africa\'s most prestigious wedding expo, showcasing the finest vendors in bridal fashion, décor, catering, venues, photography and honeymoon travel.',
    services: ['Catering','Décor & Florals','Photography','Live Music','Bridal Masterclasses','Vendor Booths'],
    meals: [
      { name: 'Champagne Brunch', price: 1200, desc: 'Sparkling wine with a curated brunch spread' },
      { name: 'Wedding Cake Tasting', price: 600, desc: 'Sample signature cakes from top bakers' },
      { name: 'Cocktail Reception Pass', price: 900, desc: 'Evening cocktails and canapés' },
      { name: 'Full Day Dining Pass', price: 2200, desc: 'All meals and tastings included' }
    ],
    tags: ['wedding','expo','bride','luxury']
  },
  {
    id: 4, slug: 'nairobi-cultural-fest-2027', title: 'Nairobi Cultural Festival',
    category: 'Festival', date: '2027-04-24', time: '11:00 AM – 10:00 PM',
    venue: 'Uhuru Gardens, Nairobi', address: 'Lang\'ata Road, Nairobi',
    price: 800, currency: 'KES', capacity: 2000, seatsLeft: 1240, isFeatured: false,
    image: 'images/nrb.png',
    description: 'A vibrant three-day celebration of East African art, music, dance, cuisine and fashion. Featuring 40+ artists, artisan markets and food courts from 15+ cultures.',
    services: ['Live Performances','Food Courts','Artisan Market','Photography','Children\'s Zone','Security'],
    meals: [
      { name: 'Street Food Pass', price: 500, desc: 'Access to all food court vendors' },
      { name: 'Nyama Choma Special', price: 700, desc: 'Premium grilled meats with accompaniments' },
      { name: 'Vegetarian Feast Plate', price: 400, desc: 'Plant-based dishes from across East Africa' },
      { name: 'Kids Meal', price: 300, desc: 'Child-friendly meal and juice' },
      { name: 'VIP Dining Experience', price: 1800, desc: 'Reserved table, 3-course meal and drinks' }
    ],
    tags: ['culture','festival','family','music']
  },
  {
    id: 5, slug: 'executive-retreat-2027', title: 'Executive Leadership Retreat',
    category: 'Corporate', date: '2027-05-15', time: 'Full Day',
    venue: 'Hemingways Naivasha, Rift Valley', address: 'Naivasha, Kenya',
    price: 12000, currency: 'KES', capacity: 40, seatsLeft: 12, isFeatured: false,
    image: 'images/elr.jpg',
    description: 'An immersive three-day leadership retreat for C-suite executives set against the serene shores of Lake Naivasha. Limited to 40 participants.',
    services: ['Accommodation','Full Board Catering','Facilitation','Water Sports','Photography','Transport'],
    meals: [
      { name: 'Full Board (3 days)', price: 8000, desc: 'All meals, high tea and evening cocktails' },
      { name: 'Day Package', price: 3000, desc: 'Breakfast, lunch, dinner per day' },
      { name: 'Welcome Cocktail Dinner', price: 2000, desc: 'Opening ceremony gala dinner' }
    ],
    tags: ['retreat','executive','leadership','wellness']
  },
  {
    id: 6, slug: 'nairobi-food-wine-2027', title: 'Nairobi Food & Wine Festival',
    category: 'Social', date: '2027-06-12', time: '1:00 PM – 10:00 PM',
    venue: 'Karen Country Club, Nairobi', address: 'Karen, Nairobi',
    price: 2500, currency: 'KES', capacity: 350, seatsLeft: 180, isFeatured: false,
    image: 'images/wine.jpg',
    description: 'Two days of culinary excellence featuring Michelin-trained chefs, master sommeliers, craft breweries and artisan food producers in the lush Karen setting.',
    services: ['Fine Dining','Wine Tastings','Cooking Classes','Live Music','Photography','Valet Parking'],
    meals: [
      { name: 'Tasting Menu (7 courses)', price: 3500, desc: 'Chef\'s signature progressive tasting experience' },
      { name: 'Wine Pairing Flight', price: 2000, desc: '6 premium wines matched with food' },
      { name: 'Craft Beer Experience', price: 1200, desc: 'Local and international craft beers' },
      { name: 'Cheese & Charcuterie Board', price: 800, desc: 'Artisan selection for 2 persons' }
    ],
    tags: ['food','wine','social','dining']
  }
];

const seedEvents = events.slice();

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

function isEventUpcoming(event) {
  return Boolean(event && typeof event.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(event.date) && event.date >= nairobiToday());
}

async function loadEvents() {
  try {
    const response = await fetch('/api/events', { cache: 'no-store', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Event request failed (${response.status}).`);
    const result = await response.json();
    if (!result || !Array.isArray(result.events) || !Array.isArray(result.deletedIds)) {
      throw new Error('The event service returned an invalid response.');
    }
    const merged = new Map(seedEvents.map(event => [event.id, event]));
    result.events.forEach(event => merged.set(event.id, event));
    result.deletedIds.forEach(id => merged.delete(id));
    events.splice(0, events.length, ...Array.from(merged.values()));
    return true;
  } catch (error) {
    console.warn('Using built-in event listings because the event service is unavailable:', error);
    return false;
  }
}

/* ------------------------------------------------------------------
   HELPERS
   ------------------------------------------------------------------ */
const KES_FMT = new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES', maximumFractionDigits: 0 });

function formatKES(n) { return KES_FMT.format(n || 0); }

function formatDateParts(iso) {
  const d = new Date(iso + 'T00:00:00');
  return {
    day: String(d.getDate()).padStart(2, '0'),
    month: d.toLocaleString('en-GB', { month: 'short' }).toUpperCase(),
    full: d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
  };
}

function icon(name, cls = '') {
  return `<svg class="icon ${cls}" aria-hidden="true"><use href="#icon-${name}"></use></svg>`;
}

function escapeDataHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

/* ------------------------------------------------------------------
   CARD BUILDER — shared across pages
   ------------------------------------------------------------------ */
function buildEventCard(ev, index = 0) {
  const url = 'booking.html?event=' + ev.id;
  const d = formatDateParts(ev.date);
  const price = ev.price === 0 ? 'Free entry' : formatKES(ev.price);
  const delay = (index % 3) + 1;
  const title = escapeDataHTML(ev.title);
  const category = escapeDataHTML(ev.category);
  const venue = escapeDataHTML(ev.venue);
  const image = escapeDataHTML(ev.image);
  const description = escapeDataHTML(ev.description);
  return `
  <article class="event-card reveal" data-event-id="${ev.id}" data-delay="${delay}">
    <a class="event-media" href="${url}" aria-label="Book ${title}">
      <img src="${image}" alt="${title} — ${category} at ${venue}" loading="lazy" decoding="async" width="900" height="675"/>
      <span class="event-badge">${category}</span>
      <span class="event-date" aria-hidden="true"><strong>${d.day}</strong><span>${d.month}</span></span>
    </a>
    <div class="event-body">
      <h3 class="event-title"><a href="${url}">${title}</a></h3>
      <p class="event-meta">${icon('map-pin')}<span>${venue}</span></p>
      <p class="event-meta">${icon('calendar')}<span>${d.full}</span></p>
      <p class="event-desc">${description.substring(0, 95)}…</p>
      <div class="event-foot">
        <span class="event-price">${price}</span>
        <a class="btn-link" href="${url}">Reserve ${icon('arrow-right','icon-sm')}</a>
      </div>
    </div>
  </article>`;
}