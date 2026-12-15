import { NextRequest, NextResponse } from 'next/server';

const PUBLIC_ADMIN_ROUTES = ['/admin/login', '/admin/reset-password'];

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (!pathname.startsWith('/admin') || PUBLIC_ADMIN_ROUTES.some((route) => pathname.startsWith(route))) {
    return NextResponse.next();
  }

  if (!request.cookies.has('asca_admin_session')) {
    const login = new URL('/admin/login', request.url);
    if (pathname === '/admin/members') login.searchParams.set('returnTo', 'members');
    return NextResponse.redirect(login);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/admin/:path*'],
};
