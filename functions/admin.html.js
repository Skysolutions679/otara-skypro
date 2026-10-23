import { requireAdmin } from './_lib/admin-auth.js';

export async function onRequest({ request, env, next }) {
  const authError = await requireAdmin(request, env);
  if (authError) return authError;
  return next();
}
