import { requireAdmin } from '../../_lib/admin-auth.js';

export async function onRequestGet({ request, env }) {
  const authError = await requireAdmin(request, env);
  if (authError) return authError;
  try {
    const url = new URL(request.url);
    const cursor = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : null;
    const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : 50;
    if ((cursor !== null && (!Number.isSafeInteger(cursor) || cursor < 1)) ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      return Response.json({ error: 'Invalid message pagination.' }, { status: 400 });
    }
    const query = cursor === null
      ? env.DB.prepare('SELECT id, name, email, message, created_at AS createdAt, is_read AS isRead FROM messages ORDER BY id DESC LIMIT ?')
      : env.DB.prepare('SELECT id, name, email, message, created_at AS createdAt, is_read AS isRead FROM messages WHERE id < ? ORDER BY id DESC LIMIT ?');
    const { results } = await (cursor === null ? query.bind(limit + 1) : query.bind(cursor, limit + 1)).all();
    const hasMore = results.length > limit;
    const messages = results.slice(0, limit);
    return Response.json({
      messages,
      nextCursor: hasMore ? messages[messages.length - 1].id : null,
      hasMore
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Unable to load contact messages:', error);
    return Response.json({ error: 'Unable to load messages.' }, { status: 500 });
  }
}
