import type { MiddlewareHandler } from 'hono'

// Vite dev (5173) and preview (4173) ports, on both loopback hostnames, which browsers treat as distinct origins.
const DEFAULT_DEV_ORIGINS = [
  'http://localhost:4173',
  'http://localhost:5173',
  'http://127.0.0.1:4173',
  'http://127.0.0.1:5173',
]

export interface CorsOptions {
  readonly allowedOrigins?: readonly string[]
}

/**
 * Permissive CORS for Studio dev / Tier 1 (Tauri embedded server).
 * Origins default to Vite dev server ports.
 * In production deployments, pass the actual studio origin list explicitly.
 */
export function corsMiddleware(options: CorsOptions = {}): MiddlewareHandler {
  const allowed = new Set(browserOrigins(options.allowedOrigins))
  return async (context, next) => {
    const origin = context.req.header('Origin')
    if (origin && allowed.has(origin)) {
      context.header('Access-Control-Allow-Origin', origin)
      context.header('Access-Control-Allow-Credentials', 'true')
      context.header('Vary', 'Origin')
    }
    if (context.req.method === 'OPTIONS') {
      context.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
      context.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Braid-User')
      context.header('Access-Control-Max-Age', '86400')
      return context.body(null, 204)
    }
    await next()
    return undefined
  }
}

/** The browser origins a deployment trusts, the dev defaults when it names none. */
export function browserOrigins(named: readonly string[] | undefined): readonly string[] {
  return named ?? DEFAULT_DEV_ORIGINS
}
