CREATE TABLE IF NOT EXISTS payment_event_catalog (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  event_date TEXT NOT NULL,
  event_time TEXT NOT NULL,
  venue TEXT NOT NULL,
  price_kes INTEGER NOT NULL,
  seats_left INTEGER NOT NULL,
  meals_json TEXT NOT NULL
);

INSERT INTO payment_event_catalog
  (id, slug, title, event_date, event_time, venue, price_kes, seats_left, meals_json)
VALUES
  (1, 'black-tie-gala-2026', 'Black Tie Gala Night', '2026-06-14', '7:00 PM – 11:00 PM', 'Radisson Blu Nairobi, Upper Hill', 5500, 42,
   '[{"name":"Beef Wellington","price":1800},{"name":"Pan-Seared Salmon","price":1600},{"name":"Vegetarian Risotto","price":1200},{"name":"Cocktail Package","price":800},{"name":"Dessert Trio","price":600}]'),
  (2, 'east-africa-tech-summit', 'East Africa Tech Summit 2026', '2026-07-02', '8:00 AM – 6:00 PM', 'KICC — Kenyatta International Convention Centre', 3500, 210,
   '[{"name":"Full Day Catering","price":1500},{"name":"Lunch Only","price":800},{"name":"VIP Speakers Dinner","price":2500},{"name":"Coffee & Snacks Pass","price":400}]'),
  (3, 'luxury-wedding-expo-2026', 'Luxury Wedding Showcase & Expo', '2026-07-19', '10:00 AM – 5:00 PM', 'Windsor Golf & Country Club, Nairobi', 1500, 88,
   '[{"name":"Champagne Brunch","price":1200},{"name":"Wedding Cake Tasting","price":600},{"name":"Cocktail Reception Pass","price":900},{"name":"Full Day Dining Pass","price":2200}]'),
  (4, 'nairobi-cultural-fest-2026', 'Nairobi Cultural Festival', '2026-08-03', '11:00 AM – 10:00 PM', 'Uhuru Gardens, Nairobi', 800, 1240,
   '[{"name":"Street Food Pass","price":500},{"name":"Nyama Choma Special","price":700},{"name":"Vegetarian Feast Plate","price":400},{"name":"Kids Meal","price":300},{"name":"VIP Dining Experience","price":1800}]'),
  (5, 'executive-retreat-2026', 'Executive Leadership Retreat', '2026-08-22', 'Full Day', 'Hemingways Naivasha, Rift Valley', 12000, 12,
   '[{"name":"Full Board (3 days)","price":8000},{"name":"Day Package","price":3000},{"name":"Welcome Cocktail Dinner","price":2000}]'),
  (6, 'nairobi-food-wine-2026', 'Nairobi Food & Wine Festival', '2026-09-12', '1:00 PM – 10:00 PM', 'Karen Country Club, Nairobi', 2500, 180,
   '[{"name":"Tasting Menu (7 courses)","price":3500},{"name":"Wine Pairing Flight","price":2000},{"name":"Craft Beer Experience","price":1200},{"name":"Cheese & Charcuterie Board","price":800}]');

CREATE TABLE IF NOT EXISTS bookings (
  reference TEXT PRIMARY KEY,
  guest_name TEXT NOT NULL,
  guest_email TEXT NOT NULL,
  guest_phone TEXT NOT NULL,
  event_id INTEGER NOT NULL,
  event_slug TEXT NOT NULL,
  event_title TEXT NOT NULL,
  event_date TEXT NOT NULL,
  event_time TEXT NOT NULL,
  venue TEXT NOT NULL,
  seats INTEGER NOT NULL,
  tables_count INTEGER NOT NULL,
  meals_json TEXT NOT NULL,
  seating_preference TEXT NOT NULL DEFAULT 'No preference',
  notes TEXT NOT NULL DEFAULT '',
  total_kes INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('payment_pending', 'paid', 'payment_failed')),
  merchant_request_id TEXT,
  checkout_request_id TEXT UNIQUE,
  mpesa_receipt TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS bookings_created_at_idx ON bookings(created_at);
