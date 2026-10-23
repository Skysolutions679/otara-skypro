export async function onRequestPost({ request, env }) {
  try {
    const origin = request.headers.get('Origin');
    if (origin && origin !== new URL(request.url).origin) {
      return Response.json({ error: 'Cross-origin request denied.' }, { status: 403 });
    }
    const contentLength = Number(request.headers.get('Content-Length') || 0);
    if (contentLength > 12000) return Response.json({ error: 'Message is too long.' }, { status: 413 });
    const bodyText = await request.text();
    if (bodyText.length > 12000) return Response.json({ error: 'Message is too long.' }, { status: 413 });
    const body = JSON.parse(bodyText);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (name.length < 2 || name.length > 100 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160 ||
        message.length < 2 || message.length > 2000) {
      return Response.json({ error: 'Enter a name, valid email address and message.' }, { status: 400 });
    }
    await env.DB.prepare(
      'INSERT INTO messages (name, email, message, created_at) VALUES (?, ?, ?, ?)'
    ).bind(name, email, message, new Date().toISOString()).run();
    return Response.json({ success: true }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof SyntaxError) return Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
    console.error('Unable to save contact message:', error);
    return Response.json({ error: 'Unable to send your message right now.' }, { status: 500 });
  }
}
