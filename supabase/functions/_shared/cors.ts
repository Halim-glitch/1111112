const DEFAULT_ALLOWED_ORIGINS = [
  'https://humerasoft.co.in',
  'https://www.humerasoft.co.in',
  'https://humera-rksne08w0-halim-39d5.vercel.app',
  'https://humera-pro.vercel.app',
  'http://localhost:5173',
  'http://localhost:3000',
];

const VERCEL_TEAM_PREVIEW_ORIGIN = /^https:\/\/humera-[a-z0-9-]+-halim-39d5\.vercel\.app$/i;

export function getAllowedOrigins(): string[] {
  const raw = Deno.env.get('ALLOWED_ORIGINS') ?? '';
  const extra = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set([...DEFAULT_ALLOWED_ORIGINS, ...extra]));
}

export function isOriginAllowed(origin: string): boolean {
  return getAllowedOrigins().includes(origin) || VERCEL_TEAM_PREVIEW_ORIGIN.test(origin);
}

export function buildCorsHeaders(req: Request): { allowed: boolean; headers: Record<string, string> } {
  const origin = req.headers.get('origin');
  const baseHeaders: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-bootstrap-secret, x-request-id',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  };

  if (!origin) {
    return { allowed: true, headers: baseHeaders };
  }

  const allowed = isOriginAllowed(origin);
  if (!allowed) {
    return { allowed: false, headers: baseHeaders };
  }

  return {
    allowed: true,
    headers: {
      ...baseHeaders,
      'Access-Control-Allow-Origin': origin,
    },
  };
}

export function handlePreflight(req: Request): Response | null {
  const { allowed, headers } = buildCorsHeaders(req);
  if (req.method === 'OPTIONS') {
    if (!allowed) {
      return new Response(JSON.stringify({ ok: false, error: 'CORS origin not allowed' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json', ...headers },
      });
    }
    return new Response(null, { status: 204, headers });
  }
  if (!allowed) {
    return new Response(JSON.stringify({ ok: false, error: 'CORS origin not allowed' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json', ...headers },
    });
  }
  return null;
}

export function jsonResponse(
  req: Request,
  body: unknown,
  status = 200,
): Response {
  const { headers } = buildCorsHeaders(req);
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
}
