import { NextRequest } from 'next/server';

const ENGINE_URL = (process.env.ENGINE_URL || 'http://127.0.0.1:4001').replace(/\/+$/, '');

export const dynamic = 'force-dynamic';

async function forward(req: NextRequest, pathParts: string[]) {
  const target = `${ENGINE_URL}/api/${pathParts.join('/')}${req.nextUrl.search}`;
  const isStream = pathParts[0] === 'stream';

  const headers: Record<string, string> = {};
  const contentType = req.headers.get('content-type');
  if (contentType) headers['content-type'] = contentType;

  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text();

  const upstream = await fetch(target, {
    method: req.method,
    headers,
    body,
    cache: 'no-store',
  });

  if (isStream && upstream.body) {
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  }

  const data = await upstream.text();
  return new Response(data, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  return forward(req, path);
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  return forward(req, path);
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  return forward(req, path);
}
