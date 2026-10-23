export async function onRequestGet({ env }) {
  try {
    const { results } = await env.DB.prepare(
      'SELECT id, event_json, deleted FROM events ORDER BY event_date, id'
    ).all();
    const data = {
      events: results.filter(row => !row.deleted && row.event_json).map(row => JSON.parse(row.event_json)),
      deletedIds: results.filter(row => row.deleted).map(row => row.id)
    };
    return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Unable to load events:', error);
    return Response.json({ error: 'Unable to load events.' }, { status: 500 });
  }
}
