import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export const AUTH_COOKIE_NAME = 'the_mill_auth'
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60 // 30 days
const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000

export const BASE_SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https://cards.scryfall.io https://backs.scryfall.io data: blob:",
    "connect-src 'self' wss: ws:",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
})

export function getClientIp(request, { trustProxy = true } = {}) {
  if (trustProxy) {
    const forwarded = request?.headers?.['x-forwarded-for']
    if (typeof forwarded === 'string' && forwarded.trim()) {
      const first = forwarded.split(',')[0]?.trim()
      if (first) return first.slice(0, 128)
    }
  }
  const remote = request?.socket?.remoteAddress
  return typeof remote === 'string' && remote ? remote.slice(0, 128) : 'unknown'
}

export function isHttpsRequest(request) {
  if (request?.socket?.encrypted === true) return true
  const proto = request?.headers?.['x-forwarded-proto']
  if (typeof proto === 'string') {
    const first = proto.split(',')[0]?.trim().toLowerCase()
    if (first === 'https') return true
  }
  return false
}

export function createSlidingRateLimiter({ windowMs = 10_000, maxRequests = 300, maxBuckets = 4096 } = {}) {
  const buckets = new Map()

  function prune(now) {
    if (buckets.size <= maxBuckets) return
    for (const [key, timestamps] of buckets) {
      while (timestamps.length > 0 && now - timestamps[0] >= windowMs) timestamps.shift()
      if (timestamps.length === 0) buckets.delete(key)
      if (buckets.size <= maxBuckets / 2) break
    }
  }

  return {
    allow(key, now = Date.now()) {
      const safeKey = String(key || 'unknown')
      let timestamps = buckets.get(safeKey)
      if (!timestamps) {
        timestamps = []
        buckets.set(safeKey, timestamps)
      }
      while (timestamps.length > 0 && now - timestamps[0] >= windowMs) {
        timestamps.shift()
      }
      if (timestamps.length >= maxRequests) {
        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - timestamps[0])) / 1000))
        return { allowed: false, retryAfterSec }
      }
      timestamps.push(now)
      prune(now)
      return { allowed: true, retryAfterSec: 0 }
    },
    record(key, now = Date.now()) {
      const safeKey = String(key || 'unknown')
      let timestamps = buckets.get(safeKey)
      if (!timestamps) {
        timestamps = []
        buckets.set(safeKey, timestamps)
      }
      while (timestamps.length > 0 && now - timestamps[0] >= windowMs) {
        timestamps.shift()
      }
      timestamps.push(now)
      prune(now)
    },
    isBlocked(key, now = Date.now()) {
      const timestamps = buckets.get(String(key || 'unknown'))
      if (!timestamps) return { blocked: false, retryAfterSec: 0 }
      while (timestamps.length > 0 && now - timestamps[0] >= windowMs) {
        timestamps.shift()
      }
      if (timestamps.length === 0) {
        buckets.delete(String(key || 'unknown'))
        return { blocked: false, retryAfterSec: 0 }
      }
      if (timestamps.length >= maxRequests) {
        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - timestamps[0])) / 1000))
        return { blocked: true, retryAfterSec }
      }
      return { blocked: false, retryAfterSec: 0 }
    },
    clear(key) {
      if (key === undefined) buckets.clear()
      else buckets.delete(String(key))
    },
  }
}

export function createConcurrencyLimiter(maxConcurrent = 6, maxQueueSize = 50) {
  let active = 0
  const queue = []

  function release() {
    active = Math.max(0, active - 1)
    const next = queue.shift()
    if (next) {
      active += 1
      next()
    }
  }

  return async function runLimited(task) {
    if (active >= maxConcurrent) {
      if (queue.length >= maxQueueSize) {
        throw new Error('Too many concurrent upstream requests. Please try again in a moment.')
      }
      await new Promise((resolvePromise) => queue.push(resolvePromise))
    } else {
      active += 1
    }
    try {
      return await task()
    } finally {
      release()
    }
  }
}

export async function readBoundedResponseBuffer(response, maxBytes = 5_000_000) {
  const contentLength = Number(response?.headers?.get?.('content-length'))
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`Upstream response exceeds maximum allowed size (${maxBytes} bytes).`)
  }
  if (!response?.body || typeof response.body[Symbol.asyncIterator] !== 'function') {
    const ab = await response.arrayBuffer()
    if (ab.byteLength > maxBytes) {
      throw new Error(`Upstream response exceeds maximum allowed size (${maxBytes} bytes).`)
    }
    return Buffer.from(ab)
  }
  const chunks = []
  let total = 0
  for await (const chunk of response.body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) {
      throw new Error(`Upstream response exceeds maximum allowed size (${maxBytes} bytes).`)
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks, total)
}

export async function readBoundedResponseJson(response, maxBytes = 5_000_000) {
  if (
    !response?.body
    && typeof response?.arrayBuffer !== 'function'
    && typeof response?.json === 'function'
  ) {
    return response.json()
  }
  const buf = await readBoundedResponseBuffer(response, maxBytes)
  return JSON.parse(buf.toString('utf8'))
}

function parseCookies(cookieHeader) {
  const out = Object.create(null)
  if (typeof cookieHeader !== 'string' || !cookieHeader) return out
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=')
    if (eqIdx <= 0) continue
    const rawName = part.slice(0, eqIdx).trim()
    const rawVal = part.slice(eqIdx + 1).trim()
    if (!rawName) continue
    try {
      out[rawName] = decodeURIComponent(rawVal)
    } catch {
      out[rawName] = rawVal
    }
  }
  return out
}

function timingSafeStringMatch(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string') return false
  const a = createHash('sha256').update(candidate, 'utf8').digest()
  const b = createHash('sha256').update(expected, 'utf8').digest()
  return timingSafeEqual(a, b)
}

function escapeHtmlAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function sanitizeNextPath(rawNext) {
  if (typeof rawNext !== 'string' || !rawNext.startsWith('/') || rawNext.startsWith('//')) {
    return '/'
  }
  if (rawNext.startsWith('/api/')) return '/'
  return rawNext.slice(0, 512)
}

const LOGIN_CLIENT_SCRIPT = `(() => {
  const form = document.getElementById('mill-login-form');
  const input = document.getElementById('mill-password');
  const toggle = document.getElementById('mill-toggle-pw');
  const errEl = document.getElementById('mill-login-error');
  const submitBtn = document.getElementById('mill-login-submit');
  if (toggle && input) {
    toggle.addEventListener('click', () => {
      const hidden = input.type === 'password';
      input.type = hidden ? 'text' : 'password';
      toggle.textContent = hidden ? 'Hide' : 'Show';
      input.focus();
    });
  }
  if (!form || !input) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (errEl) errEl.textContent = '';
    if (submitBtn) submitBtn.disabled = true;
    try {
      const nextInput = document.getElementById('mill-next-path');
      const nextPath = nextInput && nextInput.value ? nextInput.value : '/';
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ password: input.value, next: nextPath }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        window.location.replace(data.redirectTo || nextPath || '/');
        return;
      }
      if (errEl) errEl.textContent = data.error || 'Incorrect password.';
      input.select();
    } catch {
      if (errEl) errEl.textContent = 'Unable to reach server. Please try again.';
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
})();
`

function renderLoginHtml({ nextPath = '/', errorMessage = '' } = {}) {
  const safeNext = escapeHtmlAttr(sanitizeNextPath(nextPath))
  const safeError = escapeHtmlAttr(errorMessage)
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="referrer" content="no-referrer" />
  <meta name="theme-color" content="#0b101d" />
  <meta name="description" content="The Mill — A Magic: The Gathering tabletop." />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="https://mill.wtf/" />
  <meta property="og:site_name" content="The Mill" />
  <meta property="og:title" content="The Mill" />
  <meta property="og:description" content="Browser-based, rules-enforced Magic: The Gathering multiplayer tabletop." />
  <meta property="og:image" content="https://mill.wtf/og-image.png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="The Mill" />
  <meta name="twitter:description" content="Browser-based, rules-enforced Magic: The Gathering multiplayer tabletop." />
  <meta name="twitter:image" content="https://mill.wtf/og-image.png" />
  <link rel="icon" type="image/png" href="/the-mill-logo.png" />
  <title>The Mill — Sign In</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, sans-serif;
      background: radial-gradient(circle at 50% 18%, #1c2433 0%, #0d1117 65%);
      color: #e6edf3;
    }
    .login-card {
      width: 100%;
      max-width: 380px;
      padding: 32px 28px;
      border-radius: 16px;
      background: rgba(22, 27, 34, 0.94);
      border: 1px solid rgba(240, 198, 116, 0.24);
      box-shadow: 0 22px 48px rgba(0, 0, 0, 0.55);
      text-align: center;
    }
    .login-logo {
      width: 64px;
      height: 64px;
      object-fit: contain;
      margin-bottom: 12px;
    }
    h1 {
      margin: 0 0 6px;
      font-size: 1.4rem;
      letter-spacing: 0.02em;
    }
    p.subtitle {
      margin: 0 0 22px;
      font-size: 0.9rem;
      color: #9aa6b2;
    }
    .pw-row {
      display: flex;
      gap: 8px;
      margin-bottom: 12px;
    }
    input[type="password"], input[type="text"] {
      flex: 1;
      min-width: 0;
      padding: 11px 13px;
      border-radius: 10px;
      border: 1px solid #30363d;
      background: #0d1117;
      color: #e6edf3;
      font-size: 0.96rem;
      outline: none;
    }
    input:focus {
      border-color: #d4a74a;
      box-shadow: 0 0 0 2px rgba(212, 167, 74, 0.22);
    }
    .toggle-btn {
      padding: 0 12px;
      border-radius: 10px;
      border: 1px solid #30363d;
      background: #161b22;
      color: #c9d1d9;
      cursor: pointer;
      font-size: 0.84rem;
    }
    .submit-btn {
      width: 100%;
      padding: 11px 16px;
      border-radius: 10px;
      border: 1px solid rgba(240, 198, 116, 0.45);
      background: linear-gradient(180deg, #d4a74a 0%, #b5862c 100%);
      color: #10141a;
      font-weight: 600;
      font-size: 0.96rem;
      cursor: pointer;
    }
    .submit-btn:disabled { opacity: 0.6; cursor: wait; }
    .error-msg {
      min-height: 20px;
      margin: 12px 0 0;
      font-size: 0.86rem;
      color: #ff7b72;
    }
    .legal-notice {
      max-width: 440px;
      margin: 18px auto 0;
      font-size: 0.72rem;
      line-height: 1.45;
      color: #7d8896;
      text-align: center;
    }
  </style>
</head>
<body>
  <div>
    <main class="login-card">
      <img class="login-logo" src="/the-mill-logo.png" alt="The Mill" />
      <h1>The Mill</h1>
      <p class="subtitle">Enter the table password to continue</p>
      <form id="mill-login-form" method="POST" action="/api/auth/login">
        <input id="mill-next-path" type="hidden" name="next" value="${safeNext}" />
        <div class="pw-row">
          <input id="mill-password" name="password" type="password" placeholder="Password" autocomplete="current-password" autofocus required />
          <button id="mill-toggle-pw" class="toggle-btn" type="button">Show</button>
        </div>
        <button id="mill-login-submit" class="submit-btn" type="submit">Enter Table</button>
        <p id="mill-login-error" class="error-msg" role="alert">${safeError}</p>
      </form>
    </main>
    <p class="legal-notice" data-testid="login-fan-content-notice">The Mill is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. &copy;Wizards of the Coast LLC.</p>
  </div>
  <script src="/api/auth/login.js" defer></script>
</body>
</html>`
}

async function readLoginFormOrJson(request, maxBytes = 16_384) {
  const chunks = []
  let len = 0
  for await (const chunk of request) {
    len += chunk.length
    if (len > maxBytes) throw new Error('Login payload too large.')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  const contentType = String(request.headers?.['content-type'] ?? '').toLowerCase()
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(raw)
    return {
      isForm: true,
      password: params.get('password') ?? '',
      next: params.get('next') ?? '/',
    }
  }
  const parsed = raw ? JSON.parse(raw) : {}
  return {
    isForm: false,
    password: typeof parsed?.password === 'string' ? parsed.password : '',
    next: typeof parsed?.next === 'string' ? parsed.next : '/',
  }
}

export function createSiteAuth({ sitePassword = '', trustProxy = true } = {}) {
  const enabled = typeof sitePassword === 'string' && sitePassword.length > 0
  const signingKey = enabled
    ? createHmac('sha256', sitePassword).update('the-mill-site-auth-v1').digest()
    : null
  const failedLoginLimiter = createSlidingRateLimiter({ windowMs: 60_000, maxRequests: 5 })

  function signSessionToken(now = Date.now()) {
    const expiresAt = now + SESSION_TTL_MS
    const sig = createHmac('sha256', signingKey).update(String(expiresAt)).digest('base64url')
    return `${expiresAt}.${sig}`
  }

  function verifySessionToken(token, now = Date.now()) {
    if (!enabled) return true
    if (typeof token !== 'string' || !token.includes('.')) return false
    const dotIdx = token.indexOf('.')
    const expStr = token.slice(0, dotIdx)
    const sigStr = token.slice(dotIdx + 1)
    const expiresAt = Number(expStr)
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || !sigStr) return false
    const expectedSig = createHmac('sha256', signingKey).update(expStr).digest('base64url')
    return timingSafeStringMatch(sigStr, expectedSig)
  }

  function isAuthenticated(request) {
    if (!enabled) return true
    const cookies = parseCookies(request?.headers?.cookie)
    if (verifySessionToken(cookies[AUTH_COOKIE_NAME])) return true
    const authHeader = request?.headers?.authorization
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const bearer = authHeader.slice(7)
      if (timingSafeStringMatch(bearer, sitePassword)) return true
    }
    return false
  }

  function buildAuthCookie(request, { clear = false } = {}) {
    const value = clear ? '' : signSessionToken()
    const maxAge = clear ? 0 : SESSION_TTL_SECONDS
    const parts = [
      `${AUTH_COOKIE_NAME}=${encodeURIComponent(value)}`,
      'Path=/',
      `Max-Age=${maxAge}`,
      'HttpOnly',
      'SameSite=Lax',
    ]
    if (isHttpsRequest(request)) parts.push('Secure')
    return parts.join('; ')
  }

  function serveLoginPage(request, response, nextPath = '/', extraHeaders = {}, status = 200, errorMessage = '') {
    const html = renderLoginHtml({ nextPath, errorMessage })
    response.writeHead(status, {
      ...BASE_SECURITY_HEADERS,
      ...extraHeaders,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    response.end(html)
  }

  async function handleAuthRoute(request, response, requestPath, corsHeaders = {}) {
    if (requestPath === '/api/auth/status' && request.method === 'GET') {
      response.writeHead(200, {
        ...BASE_SECURITY_HEADERS,
        ...corsHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      response.end(JSON.stringify({
        ok: true,
        passwordProtected: enabled,
        authenticated: isAuthenticated(request),
      }))
      return true
    }

    if (requestPath === '/api/auth/login.js' && request.method === 'GET') {
      response.writeHead(200, {
        ...BASE_SECURITY_HEADERS,
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'no-cache',
      })
      response.end(LOGIN_CLIENT_SCRIPT)
      return true
    }

    if (requestPath === '/api/auth/logout' && request.method === 'POST') {
      response.writeHead(200, {
        ...BASE_SECURITY_HEADERS,
        ...corsHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Set-Cookie': buildAuthCookie(request, { clear: true }),
      })
      response.end(JSON.stringify({ ok: true }))
      return true
    }

    if (requestPath === '/api/auth/login' && request.method === 'POST') {
      if (!enabled) {
        response.writeHead(200, {
          ...BASE_SECURITY_HEADERS,
          ...corsHeaders,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        response.end(JSON.stringify({ ok: true, redirectTo: '/' }))
        return true
      }

      const ip = getClientIp(request, { trustProxy })
      const blockCheck = failedLoginLimiter.isBlocked(ip)
      let payload
      try {
        payload = await readLoginFormOrJson(request)
      } catch {
        response.writeHead(400, {
          ...BASE_SECURITY_HEADERS,
          ...corsHeaders,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        response.end(JSON.stringify({ ok: false, error: 'Invalid login payload.' }))
        return true
      }

      const redirectTo = sanitizeNextPath(payload.next)
      if (blockCheck.blocked) {
        const msg = `Too many failed attempts. Try again in ${blockCheck.retryAfterSec}s.`
        if (payload.isForm) {
          serveLoginPage(request, response, redirectTo, { 'Retry-After': String(blockCheck.retryAfterSec) }, 429, msg)
        } else {
          response.writeHead(429, {
            ...BASE_SECURITY_HEADERS,
            ...corsHeaders,
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Retry-After': String(blockCheck.retryAfterSec),
          })
          response.end(JSON.stringify({ ok: false, error: msg }))
        }
        return true
      }

      if (!timingSafeStringMatch(payload.password, sitePassword)) {
        failedLoginLimiter.record(ip)
        const msg = 'Incorrect password.'
        if (payload.isForm) {
          serveLoginPage(request, response, redirectTo, {}, 401, msg)
        } else {
          response.writeHead(401, {
            ...BASE_SECURITY_HEADERS,
            ...corsHeaders,
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          response.end(JSON.stringify({ ok: false, error: msg }))
        }
        return true
      }

      failedLoginLimiter.clear(ip)
      const cookie = buildAuthCookie(request)
      if (payload.isForm) {
        response.writeHead(303, {
          ...BASE_SECURITY_HEADERS,
          'Set-Cookie': cookie,
          Location: redirectTo,
          'Cache-Control': 'no-store',
        })
        response.end()
      } else {
        response.writeHead(200, {
          ...BASE_SECURITY_HEADERS,
          ...corsHeaders,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Set-Cookie': cookie,
        })
        response.end(JSON.stringify({ ok: true, redirectTo }))
      }
      return true
    }

    return false
  }

  return {
    enabled,
    isAuthenticated,
    serveLoginPage,
    handleAuthRoute,
  }
}
