import { NextResponse, type NextRequest } from 'next/server';
import { isAllowed, SESSION_COOKIE } from '@/lib/server/auth';

/** Reachable without signing in: the health check and the login itself. */
const PUBLIC_PATHS = new Set(['/api/health', '/api/login', '/login']);

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next();

  if (isAllowed(request.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      { error: 'You are signed out. Reload the page to sign in; your work is saved.' },
      { status: 401 },
    );
  }

  // Shown in place rather than redirected to, and never cached under the page's own address.
  const response = NextResponse.rewrite(new URL('/login', request.url));
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export const config = {
  // The login page needs its styles and scripts; they hold no data.
  matcher: ['/((?!_next/static/).*)'],
};
