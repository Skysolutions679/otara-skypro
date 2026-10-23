const certCache = new Map();

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function decodeJsonPart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

async function getSigningKey(teamDomain, kid) {
  const cacheKey = `${teamDomain}:${kid}`;
  const cached = certCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.key;

  const response = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!response.ok) throw new Error(`Cloudflare Access certificates returned ${response.status}`);
  const certs = await response.json();
  const jwk = certs.keys?.find(key => key.kid === kid);
  if (!jwk) throw new Error('Cloudflare Access signing key was not found');

  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  certCache.set(cacheKey, { key, expiresAt: Date.now() + 300000 });
  return key;
}

export async function requireAdmin(request, env) {
  const teamDomain = String(env.ACCESS_TEAM_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const audience = String(env.ACCESS_AUD || '').trim();
  const allowedEmails = String(env.ADMIN_EMAILS || '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean);
  const token = request.headers.get('Cf-Access-Jwt-Assertion');

  if (!teamDomain || !audience || !allowedEmails.length) {
    return new Response('Admin access is not configured.', { status: 503 });
  }
  if (!token) return new Response('Cloudflare Access authentication required.', { status: 401 });

  try {
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('Malformed access token');
    const header = decodeJsonPart(parts[0]);
    const claims = decodeJsonPart(parts[1]);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
      return new Response('Invalid Cloudflare Access token.', { status: 401 });
    }
    const key = await getSigningKey(teamDomain, header.kid);
    const validSignature = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    const tokenAudience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const now = Math.floor(Date.now() / 1000);
    const validClaims =
      claims.iss === `https://${teamDomain}` &&
      tokenAudience.includes(audience) &&
      typeof claims.exp === 'number' &&
      claims.exp > now &&
      typeof claims.iat === 'number' &&
      claims.iat <= now + 60;

    if (!validSignature || !validClaims) return new Response('Invalid Cloudflare Access token.', { status: 401 });
    if (!allowedEmails.includes(String(claims.email || '').toLowerCase())) {
      return new Response('This account is not authorized to manage events.', { status: 403 });
    }
    return null;
  } catch (error) {
    console.error('Admin authentication failed:', error);
    return new Response('Unable to verify admin access.', { status: 401 });
  }
}
