import { requireAdmin } from '../../../_lib/admin-auth.js';

const MAX_IMAGE_LENGTH = 700000;
const MAX_BODY_LENGTH = 900000;
const CATEGORIES = new Set(['Corporate', 'Wedding', 'Festival', 'Tech', 'Social']);

function jsonError(message, status) {
  return Response.json({ error: message }, { status });
}

function normalizeEvent(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Event details are required.');
  const text = (field, max, required = true) => {
    const result = typeof value[field] === 'string' ? value[field].trim() : '';
    if ((required && !result) || result.length > max) throw new Error(`Invalid ${field}.`);
    return result;
  };
  const number = (field, min, max) => {
    const result = Number(value[field]);
    if (!Number.isSafeInteger(result) || result < min || result > max) throw new Error(`Invalid ${field}.`);
    return result;
  };
  const date = text('date', 10);
  const parsedDate = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date) {
    throw new Error('Invalid event date.');
  }
  const category = text('category', 30);
  if (!CATEGORIES.has(category)) throw new Error('Invalid event category.');
  const image = text('image', MAX_IMAGE_LENGTH);
  if (!/^\/images\/[A-Za-z0-9_-]+\.(?:svg|png|jpe?g|webp)$/i.test(image) &&
      !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) {
    throw new Error('Upload a WebP image or select an existing image.');
  }

  const items = (field, limit, maxLength) => {
    if (!Array.isArray(value[field]) || value[field].length > limit) throw new Error(`Invalid ${field}.`);
    return value[field].map(item => {
      if (typeof item !== 'string' || !item.trim() || item.length > maxLength) throw new Error(`Invalid ${field} item.`);
      return item.trim();
    });
  };

  const meals = value.meals;
  if (!Array.isArray(meals) || meals.length > 30) throw new Error('Invalid meals.');
  const normalizedMeals = meals.map(meal => {
    if (!meal || typeof meal.name !== 'string' || !meal.name.trim() || meal.name.length > 80 ||
        typeof meal.desc !== 'string' || meal.desc.length > 200 ||
        !Number.isSafeInteger(Number(meal.price)) || Number(meal.price) < 0 || Number(meal.price) > 10000000) {
      throw new Error('Invalid meal details.');
    }
    return { name: meal.name.trim(), price: Number(meal.price), desc: meal.desc.trim() };
  });

  const title = text('title', 120);
  const slug = text('slug', 140);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error('Invalid event slug.');
  const capacity = number('capacity', 1, 1000000);
  const seatsLeft = number('seatsLeft', 0, 1000000);
  if (seatsLeft > capacity) throw new Error('Invalid seatsLeft.');
  return {
    slug,
    title,
    category,
    date,
    time: text('time', 60),
    venue: text('venue', 160),
    address: text('address', 200),
    price: number('price', 0, 10000000),
    currency: 'KES',
    capacity,
    seatsLeft,
    isFeatured: Boolean(value.isFeatured),
    image,
    description: text('description', 2000),
    services: items('services', 30, 80),
    meals: normalizedMeals,
    tags: items('tags', 30, 60)
  };
}

async function readBody(request) {
  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > MAX_BODY_LENGTH) throw new Error('Request is too large.');
  const body = await request.text();
  if (body.length > MAX_BODY_LENGTH) throw new Error('Request is too large.');
  return JSON.parse(body);
}

export async function onRequestGet({ request, env, params }) {
  const authError = await requireAdmin(request, env);
  if (authError) return authError;
  if (!params.eventId) {
    const { results } = await env.DB.prepare(
      'SELECT id, event_json, deleted FROM events ORDER BY event_date, id'
    ).all();
    return Response.json({
      events: results.filter(row => !row.deleted && row.event_json).map(row => JSON.parse(row.event_json)),
      deletedIds: results.filter(row => row.deleted).map(row => row.id)
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  const id = Number(params.eventId);
  if (!Number.isSafeInteger(id) || id < 1) return jsonError('Invalid event id.', 400);
  const row = await env.DB.prepare('SELECT event_json, deleted FROM events WHERE id = ?').bind(id).first();
  if (!row || row.deleted || !row.event_json) return jsonError('Event not found.', 404);
  return Response.json(JSON.parse(row.event_json));
}

export async function onRequestPost({ request, env, params }) {
  const authError = await requireAdmin(request, env);
  if (authError) return authError;
  if (params.eventId) return jsonError('Invalid event route.', 404);

  try {
    const event = normalizeEvent(await readBody(request));
    const result = await env.DB.prepare(
      'INSERT INTO events (id, event_date, event_json, deleted) ' +
      'SELECT MAX(7, COALESCE(MAX(id), 6) + 1), ?, ?, 0 FROM events'
    ).bind(event.date, JSON.stringify(event)).run();
    event.id = result.meta.last_row_id;
    return Response.json(event, { status: 201 });
  } catch (error) {
    if (error instanceof SyntaxError) return jsonError('Request body must be valid JSON.', 400);
    if (error.message.startsWith('Invalid ') || error.message === 'Request is too large.') {
      return jsonError(error.message, 400);
    }
    console.error('Unable to create event:', error);
    return jsonError('Unable to create event.', 500);
  }
}

export async function onRequestPut({ request, env, params }) {
  const authError = await requireAdmin(request, env);
  if (authError) return authError;
  const id = Number(params.eventId);
  if (!Number.isSafeInteger(id) || id < 1) return jsonError('Invalid event id.', 400);

  try {
    const event = normalizeEvent(await readBody(request));
    event.id = id;
    await env.DB.prepare(
      'INSERT INTO events (id, event_date, event_json, deleted) VALUES (?, ?, ?, 0) ' +
      'ON CONFLICT(id) DO UPDATE SET event_date = excluded.event_date, event_json = excluded.event_json, deleted = 0'
    ).bind(id, event.date, JSON.stringify(event)).run();
    return Response.json(event);
  } catch (error) {
    if (error instanceof SyntaxError) return jsonError('Request body must be valid JSON.', 400);
    if (error.message.startsWith('Invalid ') || error.message === 'Request is too large.') {
      return jsonError(error.message, 400);
    }
    console.error('Unable to update event:', error);
    return jsonError('Unable to update event.', 500);
  }
}

export async function onRequestDelete({ request, env, params }) {
  const authError = await requireAdmin(request, env);
  if (authError) return authError;
  const id = Number(params.eventId);
  if (!Number.isSafeInteger(id) || id < 1) return jsonError('Invalid event id.', 400);
  await env.DB.prepare(
    "INSERT INTO events (id, event_date, event_json, deleted) VALUES (?, '', NULL, 1) " +
    'ON CONFLICT(id) DO UPDATE SET event_json = NULL, deleted = 1'
  ).bind(id).run();
  return new Response(null, { status: 204 });
}
