// Shared HTTP helpers: JSON responses and the error type routes throw.

export class HttpError extends Error {
  // `extra` adds fields to the JSON error body.
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

// A redirect that can also set cookies (each entry is a full Set-Cookie value).
export const redirect = (location, { status = 302, cookies = [] } = {}) => {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status, headers });
};
