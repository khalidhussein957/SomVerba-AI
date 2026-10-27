import { NextResponse, type NextRequest } from 'next/server';

/** Authentication is checked in server layouts and every API handler. */
export default function proxy(request:NextRequest) {
  const headers=new Headers(request.headers);
  headers.set('x-somverba-path',request.nextUrl.pathname);
  headers.set('x-somverba-search',request.nextUrl.search);
  headers.delete('x-somverba-backend');
  return NextResponse.next({request:{headers}});
}
export const config={matcher:['/((?!_next|.*\\..*).*)','/','/(api|trpc)(.*)','/dashboard/:path*','/admin/:path*','/auth/:path*']};
