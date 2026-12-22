# Security Audit & Hardening Record

This document records the pre-v1.0 full-stack security audit of **The Mill** (`v0.44.0`) across HTTP/REST routes, outbound proxies and deck importers, Socket.IO real-time handlers, rules-engine and sandbox authorization, hidden-information anti-cheat boundaries, AI Judge LLM integration, frontend DOM/XSS sinks, npm supply chain, and Docker/Unraid deployment.

## Deployment Threat Model

**The Mill** is designed for **self-hosted trusted-playgroup use** (e.g., on Unraid behind Nginx Proxy Manager over HTTPS with `SITE_PASSWORD` enabled, or on a private LAN/VPN):

- **Front-door access control (`SITE_PASSWORD`):** When `SITE_PASSWORD` is set, every HTTP endpoint, SPA route, and Socket.IO handshake requires a valid 30-day HMAC-SHA256 signed `HttpOnly; SameSite=Lax` (`+ Secure` over HTTPS) session cookie (`the_mill_auth`), issued by `/api/auth/login` with timing-safe verification and a 5-attempt/60s per-IP brute-force lockout (`server/app/site-auth.mjs`). Changing `SITE_PASSWORD` immediately invalidates all previously issued cookies.
- **Open multi-tenant public hosting:** Exposing the server **without** `SITE_PASSWORD` (or an external Zero-Trust access proxy) to anonymous internet traffic is **not recommended** unless the items marked *Deferred (Trusted Playgroup Design)* below are also implemented.

---

## Verified Baseline Controls

- **Supply chain (`npm audit --omit=dev`):** `0` production vulnerabilities; runtime dependencies are limited to `socket.io` and `socket.io-client`.
- **DOM & XSS hygiene (`src/**`):** Zero `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, or third-party HTML/Markdown libraries. Peer names, table names, deck names, game logs, and AI Judge Markdown (`src/ui/judge-drawer.ts`) render via `.textContent` / `createTextNode` (neutralizing `javascript:` links and tracking-image beacons), and dynamic CSS selectors escape IDs via `CSS.escape`.
- **SQLite safety (`server/card-catalog.mjs`):** 100% prepared statements with `?` parameter binding; `cards.sqlite` opens with `{ readOnly: true }` during normal gameplay.
- **SSRF & path-traversal protection:** External deck importers (`server/decks/external-deck-importers.mjs`) enforce `https:`, exact hostnames (`archidekt.com`, `moxfield.com`), empty credentials/ports, reconstructed URLs, and 10s timeouts. `/api/card-images/*` (`server/decks/card-images.mjs`) and `tableId` (`server/app/table-manager.mjs`) validate against strict regexes, and static serving (`server/app/http-routes.mjs`) blocks `..` and NUL-byte traversal.
- **Live hidden-information redaction:** `server/table-view.mjs`, `server/view/visibility-rules.mjs`, and `server/judge/visibility.mjs` deterministically redact hidden hands, library order, sideboards, face-down permanents/stack spells, secret choices, and `seat.resumeToken` per viewer seat.

---

## Audit Findings & Status Ledger

### Critical Findings (If Hosted Without `SITE_PASSWORD`)

| ID | Surface | Finding | Status | Notes / Future Open-Public Remediation |
| --- | --- | --- | --- | --- |
| **C-1** | HTTP Table & Deck AuthZ | `DELETE /api/tables/:id`, `POST /api/tables/:id/(complete\|pause\|resume\|rename)`, and `DELETE /api/saved-decks/:id` do not require per-user accounts or seat tokens (`server/app/http-routes.mjs`). | **Mitigated by `SITE_PASSWORD` (Deferred for open public)** | Behind `SITE_PASSWORD`, unauthenticated visitors get `401`. For an open anonymous server, require verified seat/host `resumeToken`s on mutating `/api/tables/*` and `/api/saved-decks/*` routes. |
| **C-2** | Anti-Cheat (`/api/boardstate/export`) | `toObfuscatedHiddenCard` (`server/table/boardstate-redaction.mjs`) strips `name`/`oracle_text` on hidden hand/library/face-down cards, but keeps `catalogId` (public Scryfall UUID) in array order so exported `.json` snapshots can be rehydrated in bug reproductions. | **Deferred by Design (Playgroup Debug Workflow)** | Kept automatic for logged-in friends so any player can export a bug snapshot without an admin present. For competitive/public servers, gate raw `catalogId` behind an admin flag or replace hidden `catalogId`s with encrypted/HMAC tokens and shuffle `mainDeck` order. |
| **C-3** | AI Judge LLM Quota | `ask-judge` (`server/judge/judge-service.mjs`) rate-limits per table (`10 req / 60s` per `seat:<id>` or `socket:<id>`). On an open public server with a paid API key, reconnecting sockets or creating tables could bypass per-table buckets. | **Mitigated by `SITE_PASSWORD` (Deferred for open public)** | For open public hosting with a billed LLM key, require a claimed seat for `ask-judge` and enforce a single global IP-keyed rate limiter + daily token budget across all tables. |
| **C-4** | Bulk Catalog / Image Sync | Seated users can trigger `import-card-catalog` and `sync-card-images` (`server/app/sockets/session-and-deck-handlers.mjs`). | **Mitigated by `SITE_PASSWORD` (Deferred for open public)** | Kept available to logged-in friends without an extra admin token. For open public hosting, gate both behind an `ADMIN_TOKEN` or `ALLOW_CLIENT_CATALOG_SYNC=0`. |

### High Findings

| ID | Surface | Finding | Status | Implementation / Notes |
| --- | --- | --- | --- | --- |
| **H-1** | Table Reset & Active Guard | Any single seated player could immediately wipe a multiplayer game via `reset-board`, and brief browser refreshes dropped `checkActiveTableSocketPermission`. | **Fixed (`v0.44.0`)** | Added 60s unanimous **Reset Table Vote** (`initiateOrApproveResetVote` / `respondToResetVote` in `server/app/table-context.mjs` + confirmation modal in `src/ui/table-drawers-and-log.ts`) whenever 2+ human seats are connected (solo/AI play still resets immediately), plus a 30s `lastDisconnectedAt` grace window on active-table permissions (`server.mjs`). |
| **H-2** | Shared Saved Decks | Imported human decks are saved to the shared `savedDecks` library (`GET /api/saved-decks`), allowing players to browse and borrow decks. | **Kept by Design** | Intentional feature for friend groups. For blind-decklist public matchmaking, scope saved decks per user account or browser `localStorage`. |
| **H-3** | SQLite Search DoS | `GET /api/cards/search?query=an` executed `LIKE '%an%'` with no SQL `LIMIT`, hydrating tens of thousands of rows. | **Fixed (`v0.44.0`)** | Added `LIMIT 150` to `stmts.nameFragment` in `server/card-catalog.mjs`. |
| **H-4** | Memory & Disk Bounds | Unbounded table count, sandbox `battlefieldCards` / `oracle_text` copy amplification, and unbounded `saved-decks.json` / `players.json` growth. | **Fixed (`v0.44.0`)** | Capped tables at `MAX_TABLES = 100` with idle RAM eviction of empty unstarted active tables (`server/app/table-manager.mjs`), capped sandbox battlefields at `500` cards and validated spawned/copied `oracle_text <= 10000` (`card-validation.mjs`, `sandbox-permanent-mutations.mjs`), capped `savedDecks` and `playerProfiles` at `500` entries each, and lowered production Socket.IO `maxHttpBufferSize` to `512 KB`. |
| **H-5** | Rate, Timeout & Proxy Limits | Missing HTTP server timeouts, per-IP API flood limits, per-socket event flood limits, and outbound Scryfall/Archidekt concurrency caps. | **Fixed (`v0.44.0`)** | Set `headersTimeout` (20s), `requestTimeout` (60s), and `keepAliveTimeout` (5s) in `server.mjs`; added sliding-window per-IP API rate limiting (`400 / 10s`), per-socket event flood limiting (`150 / 5s`), and outbound concurrency limiters on Scryfall and Archidekt proxy fetches. |
| **H-6** | CORS & Container Symlinks | `resolveAllowedOrigin` checked `Host` before `ALLOWED_ORIGINS` without checking HTTPS scheme downgrade, and `docker-entrypoint.sh` ran `chown -R` as root without `-h`. | **Fixed (`v0.44.0`)** | `resolveAllowedOrigin` (`server/app/http-routes.mjs`) now checks `ALLOWED_ORIGINS` first when configured and blocks `http://` origins on HTTPS requests (`X-Forwarded-Proto: https` / TLS); `docker-entrypoint.sh` uses `chown -h` / `chown -Rh`; `compose.yaml` forwards `SITE_PASSWORD` and `ALLOWED_ORIGINS`. |

### Medium & Low Findings

| ID | Surface | Finding | Status | Implementation / Notes |
| --- | --- | --- | --- | --- |
| **M-1** | HTTP Security Headers | Missing `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy`. | **Fixed (`v0.44.0`)** | Applied `BASE_SECURITY_HEADERS` (`script-src 'self'`, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, `nosniff`) across JSON, auth, image, export, and static responses (`server/app/site-auth.mjs`, `http-routes.mjs`, `index.html`). |
| **M-2** | Client Image URLs & Storage | Client `img.src` relied solely on server URL validation, and `localStorage` `resumeToken`s were retained after deleting tables. | **Fixed (`v0.44.0`)** | Added `sanitizeCardImageUrl` (`src/domain/card-lookup.ts`) across all 17 frontend image renderers and cleared `the-mill-seat-resume-token:<tableId>` on Homescreen delete and `table-deleted` events. |
| **M-3** | `undo-last-action` Peek | Playing off `libraryTop` (e.g. *Courser of Kruphix*) or resolving draw/reveal mana abilities (*Chromatic Sphere*, *Selvala*) leaves an undo snapshot committed. | **Deferred by Design** | Convenient for casual playgroup misclicks. For competitive enforcement, clear `undoStack` whenever an action exposes a new `libraryTop` card or resolves draw/mill/reveal/RNG during announcement or mana activation. |
| **M-4** | Sandbox Cross-Seat Actions | When `rulesEnabled === false` (manual tabletop sandbox), `create-token` and graveyard/exile moves allow cross-seat tabletop interaction. | **Deferred by Design** | Intentional tabletop sandbox flexibility (`rulesEnabled === true` strictly enforces per-seat ownership). |
| **M-5** | Outbound Fetch Bounds & Env | Upstream fetch bodies lacked byte caps, image sync lacked per-request timeout, and `OPENAI_API_KEY` in `.env.example` wasn't read by `llm-client.mjs`. | **Fixed (`v0.44.0`)** | Added `readBoundedResponseBuffer` / `readBoundedResponseJson` caps, `AbortSignal.timeout(15000)` on card image downloads, `redirect: 'error'` on Scryfall JSON proxies, and `env.OPENAI_API_KEY` support + sanitized error details in `server/judge/llm-client.mjs`. |
| **L-1** | Input & Metadata Polish | Numeric coercions on Homescreen/rotation, Windows reserved table IDs (`CON`/`NUL`), uncapped `setCodes` in `listCardImages`, and `imagesDir` host path in `/api/card-images/status`. | **Fixed (`v0.44.0`)** | Coerced numeric fields in `homescreen.ts` and `battlefield-renderer.ts`, blocked Windows reserved names in `isValidTableId`, capped `setCodes` to `500` in `card-catalog.mjs`, destroyed oversized request streams early, and omitted `imagesDir` from `GET /api/card-images/status`. |
