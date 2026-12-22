// Who a submitted run belongs to. This is the only place that decides it, so that the anonymous initials
// the owner chose could later become a sign-in. To swap: keep the signature, read the session
// from `req`, and return { key, name } (key: stable per player, for best-per-day; name: what the board shows).
// It may be async.
export function identify(req, body) {
  const raw = body?.name;
  if (typeof raw !== 'string' || !/^[A-Za-z]{3}$/.test(raw)) throw new Error('Initials must be exactly 3 letters, A to Z.');
  const name = raw.toUpperCase();
  return { key: name, name };
}
