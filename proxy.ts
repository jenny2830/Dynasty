import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

function isAnonymousApi(pathname: string) {
  return (
    pathname === '/api/health' ||
    pathname === '/api/auth/capture-signup' ||
    pathname.startsWith('/api/webhooks')
  )
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Health, signup capture, and webhooks must answer without a session.
  // Health in particular must not depend on Supabase being reachable.
  if (pathname === '/api/health' || pathname === '/robots.txt') {
    return NextResponse.next()
  }

  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // Refresh session — do not add any code between createServerClient and getUser()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const isStaticAsset = /\.[a-zA-Z0-9]+$/.test(pathname)

  const isAuthPage = pathname === '/login' || pathname === '/signup'
  // Reachable whether or not a session exists (email links, recovery)
  const isAuthFlowPage =
    pathname === '/auth/confirm' ||
    pathname === '/auth/reset-password' ||
    pathname === '/forgot-password'
  const isPublicPath =
    isAuthPage ||
    isAuthFlowPage ||
    pathname.startsWith('/_next') ||
    isAnonymousApi(pathname) ||
    pathname.startsWith('/images/') ||
    isStaticAsset ||
    pathname === '/favicon.ico'

  // Logged-out API calls get JSON, not an HTML redirect to /login.
  if (!user && !isPublicPath) {
    if (pathname.startsWith('/api/')) {
      const denied = NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      supabaseResponse.cookies.getAll().forEach((cookie) => {
        denied.cookies.set(cookie.name, cookie.value)
      })
      return denied
    }

    const loginUrl = request.nextUrl.clone()
    loginUrl.pathname = '/login'
    loginUrl.searchParams.set('next', pathname)
    return NextResponse.redirect(loginUrl)
  }

  // Redirect authenticated users away from auth pages
  if (user && isAuthPage) {
    const dashboardUrl = request.nextUrl.clone()
    dashboardUrl.pathname = '/'
    return NextResponse.redirect(dashboardUrl)
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|api/webhooks).*)',
  ],
}
