# The Mill

**The Mill** is a browser-based, rules-enforced **Magic: The Gathering** multiplayer tabletop. It pairs a real-time virtual tabletop experience with a native Comprehensive Rules and effect engine covering **32,681+ cards** across standard sets, Commander, promos, and digitally feasible Un-sets.

---

## Features

- **Real-Time Multiplayer Tabletop**
  - Live synchronized table over Socket.IO with per-seat private visibility (hands, face-down cards, libraries), drag-and-drop card manipulation, context menus, card inspector, persistent table saves, and a unanimous multiplayer **Reset Table Vote** when 2+ humans are seated so accidental clicks cannot wipe a live game.
  - Supports multi-player pods (including Commander) with turn/priority controls, combat dialogs, and board-state export.
- **Self-Hosted Playgroup Security (`SITE_PASSWORD`)**
  - Optional built-in password-only `/login` gate protecting HTML pages, `/api/*` endpoints, and Socket.IO WebSocket handshakes with a 30-day signed `HttpOnly` session cookie and per-IP brute-force lockout (transparent when unset for local LAN/dev).
- **Multi-Table Homescreen, Pause/Resume & Completed Game Review**
  - Concurrent tables managed from the `/` lobby (`/` homescreen + `/table/:id` live table routes), mid-game pause/resume with automatic AI seat reattachment, and read-only post-game review with all hands revealed.
- **Completed Game Replay Timeline**
  - Deduplicated, gzipped turn-by-turn replay timeline (`replay.json.gz`) for completed games with historical board and game-log scrubbing.
- **Undo Action**
  - Bounded per-player action undo (`undo-last-action`) that automatically clears across priority/step transitions and hidden-information events (draws, reveals, shuffles, dice/coin rolls).
- **Player Profiles & Lifetime Statistics**
  - Persistent player profiles (`players.json`) tracking games played, wins/losses/draws, win streaks, pod placements, and lifetime life/damage/cast/combat totals.
- **Native MTG Effect & Rules Engine**
  - 100% native card definitions compiled from `server/card-scripts/base/`, deterministic `server/card-scripts/oracle-compiler/`, and hand-authored `server/card-scripts/authored/` modules.
  - Full turn structure, priority, stack, targeting, layers and continuous effects, replacement effects, delayed/reflexive triggers, combat, state-based actions, and mana payment / auto-tap.
  - Extended variants & mechanics: **Commander**, opt-in **Planechase** (161 official Planes & Phenomena), **Stickers & Tickets**, **Attractions**, **Contraptions**, **Host & Augment**, **Dungeons**, **The Ring**, **Subgames**, and sideboard-backed *"outside the game"* (Wish/Learn) cards.
  - Local **Magic Comprehensive Rules** index (`MagicCompRules.txt`, fetched automatically on setup/first boot from the URL pinned in `docs/reference/cr-metadata.json`) with CLI lookup (`npm run cr:lookup`) and HTTP API (`GET /api/cr/<rule>`).
- **AI Opponents & Self-Play**
  - Built-in heuristic AI bots can fill seats in live multiplayer tables, or run automated headless and browser UI self-play games.
- **Deck Import & Management**
  - Import decks from **Moxfield** (rate-limited via `MOXFIELD_USER_AGENT`), **Archidekt**, or plain-text decklists—supporting Commander, Partner Commanders, Companion, and Sideboard/Wishboard—and save decks locally.
- **Offline-First Card Catalog & Local `.webp` Images**
  - Local SQLite English paper card catalog (`cards.sqlite`) bootstrapped automatically from Scryfall bulk data on `npm install` or first Docker container startup into `/data`—no live Scryfall dependency required during gameplay once initialized.
  - Optional local `.webp` card image sync (via the Deck Import UI or `npm run images:sync`) with automatic fallback to Scryfall when an image is not yet cached.
- **Built-In Rules Judge Bot**
  - Optional AI-powered Rules Judge (supports Gemini or any OpenAI-compatible API via `JUDGE_API_KEY`, `GEMINI_API_KEY`, or `OPENAI_API_KEY`) with an offline **Engine Diagnostics** mode powered by live engine probes and the bundled Comprehensive Rules.

---

## Tech Stack

- **Frontend:** TypeScript, Vite, Socket.IO client
- **Backend:** Node.js 24+ (ESM, built-in `node:sqlite`), Socket.IO server
- **Testing:** Vitest, Playwright (E2E)
- **Deployment:** Docker / Docker Compose (GHCR), Unraid + Nginx Proxy Manager

---

## Getting Started

### Prerequisites

- **Node.js 24+** (uses built-in `node:sqlite` and matches the Docker runtime) and **npm**

### Install & Run Locally

```bash
npm install
npm run dev
```

`npm install` runs a `postinstall` script to unpack the local card catalog automatically. `npm run dev` starts:

- The Socket.IO / API backend on `http://localhost:3001` (`node --watch server.mjs`)
- The Vite frontend dev server (proxying `/api` to the backend)

### Production Build (Local)

```bash
npm run build
npm run server
```

In production, `server.mjs` serves both the built frontend (`dist/`) and the live Socket.IO / HTTP API on `SOCKET_PORT` (default `3001`).

---

## Configuration

Configure the server using environment variables (see [`.env.example`](.env.example) for a template, or place a `.env` file alongside `compose.yaml`):

| Variable | Default | Description |
| --- | --- | --- |
| `SOCKET_PORT` | `3001` | HTTP and Socket.IO server port. |
| `SITE_PASSWORD` | *(unset — open LAN)* | Optional shared password gating all HTTP routes, SPA views, and Socket.IO connections behind a password-only sign-in screen and 30-day `HttpOnly` cookie. |
| `ALLOWED_ORIGINS` | *(same-origin; localhost in dev)* | Optional strict comma-separated origin allowlist for HTTP API and Socket.IO (e.g., `https://mill.domain1.com,https://mill.domain2.com`). When unset, same-origin requests matching `Host` (plus `https://` behind `X-Forwarded-Proto: https`) are allowed automatically; if set, include any LAN IP origin you also open directly in a browser. |
| `TRUST_PROXY` | `1` | Trust `X-Forwarded-For` / `X-Forwarded-Proto` headers from a local reverse proxy (e.g., Nginx Proxy Manager). Set to `0` only if exposing Node directly without a reverse proxy. |
| `TABLES_DIR` | `<dirname(TABLE_STATE_PATH)>/tables` | Multi-table persistence directory storing `index.json`, `<tableId>/state.json`, and `<tableId>/replay.json.gz`. |
| `TABLE_STATE_PATH` | `./data/table-state.json` | Legacy single-table migration path and default parent directory anchor for `TABLES_DIR`, `CARD_DATABASE_PATH`, `CARD_IMAGES_DIR`, `PLAYERS_PATH`, and `SAVED_DECKS_PATH`. |
| `CARD_DATABASE_PATH` | `<dirname(TABLE_STATE_PATH)>/cards.sqlite` | Path to the local SQLite card catalog (downloaded automatically from Scryfall bulk data on first startup when absent). |
| `CR_PATH` | `<dirname(TABLE_STATE_PATH)>/MagicCompRules.txt` *(or `docs/reference/MagicCompRules.txt` in local dev)* | Path to the local Comprehensive Rules text (downloaded automatically on first startup when absent). |
| `AUTO_BOOTSTRAP_DATA` | `1` | Automatically download `cards.sqlite` and `MagicCompRules.txt` in the background on first server startup when missing (`0` to disable). |
| `CARD_IMAGES_DIR` | `<dirname(TABLE_STATE_PATH)>/card-images` | Directory for locally cached `.webp` card images. |
| `PLAYERS_PATH` | `<dirname(TABLE_STATE_PATH)>/players.json` | Path to persistent player profiles and lifetime gameplay statistics. |
| `SAVED_DECKS_PATH` | `<dirname(TABLE_STATE_PATH)>/saved-decks.json` | Path to saved decks storage. |
| `MOXFIELD_USER_AGENT` | *(unset)* | Custom User-Agent string provided by Moxfield. Required to enable Moxfield deck imports (Archidekt and plain-text imports work without configuration). |
| `JUDGE_API_KEY` | *(unset)* | Primary API key for the AI Rules Judge Bot (falls back to `GEMINI_API_KEY` or `OPENAI_API_KEY`). Omit for offline Engine Diagnostics mode. |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | *(unset)* | Provider-specific fallback API key aliases used by the AI Rules Judge Bot when `JUDGE_API_KEY` is unset. |
| `JUDGE_MODEL` | `gemini-3.5-flash-lite` | Model name for the AI Rules Judge Bot. |
| `JUDGE_API_BASE_URL` | Gemini OpenAI-compat URL | Custom OpenAI-compatible chat-completions endpoint (e.g., OpenAI, Ollama, vLLM). |
| `JUDGE_TIMEOUT_MS` | `30000` | Request timeout in milliseconds for Judge LLM calls. |

---

## Common Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Start backend (`--watch`) and Vite dev server concurrently. |
| `npm run build` | Type-check (`tsc`) and build the frontend bundle (`vite build`). |
| `npm run server` | Run the production server (`node server.mjs`). |
| `npm test` | Run the Vitest test suite. |
| `npm run test:e2e` | Run Playwright end-to-end tests. |
| `npm run validate` | Run the full test suite and production build. |
| `npm run validate:fast` | Quick checkpoint: migration differential, catalog integrity, and production build. |
| `npm run cards:generate` | Regenerate compiled card definitions in `server/card-scripts/generated/data/`. |
| `npm run cards:sweeps` | Run static definition regression sweeps across all cards. |
| `npm run integrate` | Regenerate authored card index, compiled card definitions, and batch doc regions. |
| `npm run catalog:update` | Update the local SQLite card catalog from Scryfall bulk data. |
| `npm run images:sync` | Download/sync local `.webp` card images (supports `--set <code>` and `--status`). |
| `npm run cr:lookup -- <rule>` | Query the local Magic Comprehensive Rules (e.g., `npm run cr:lookup -- 603.3c`). |
| `npm run ai:selfplay` | Run headless AI self-play matches. |
| `npm run ai:selfplay:ui` | Run browser UI AI self-play matches. |

---

## Docker & Unraid Deployment

The repository publishes a multi-stage Docker image (`ghcr.io/maaster/the-mill:latest`) on pushes to `main` via `.github/workflows/publish-image.yml`.

```bash
docker compose up -d
```

For full Unraid Compose Manager, GHCR authentication, persistent `/data` volume, local `.webp` image sync, and Nginx Proxy Manager setup instructions, see [`UNRAID.md`](UNRAID.md).

---

## Project Structure

```text
├── src/                  # Frontend (TypeScript, UI, table controllers, Socket.IO client)
├── server/               # Backend (Socket.IO table handlers, native effect engine, AI, Judge)
│   ├── engine/           # Effect engine (primitives, filters, decisions, watchers, durations)
│   ├── card-scripts/     # Native card definitions (base, oracle-compiler, authored, generated)
│   ├── ai/               # Heuristic bot core, mana solver, headless & socket drivers
│   └── judge/            # Rules Judge Bot (LLM client, offline diagnostics, action probes)
├── shared/               # Shared TypeScript types and rules helpers (mana, auto-tap, dungeons)
├── scripts/              # Catalog sync, card compiler, static sweeps, CR lookup, cloud mass-testing (scripts/mass-test/)
├── tests/                # Vitest unit, rules-behavior, and catalog integrity tests
├── e2e/                  # Playwright end-to-end browser tests
├── docs/                 # Architecture specs, supported rules, coverage ledger, CR text
├── server.mjs            # Production HTTP + Socket.IO entrypoint
├── Dockerfile            # Multi-stage Node 24 Alpine container build
└── compose.yaml          # Docker Compose stack definition
```

---

## How Cards & the Rules Engine Work Together

Rather than hardcoding card-specific `if (card.name === ...)` branches in server handlers, **The Mill** separates **declarative card data** (`server/card-scripts/`) from **general rules execution** (`server/engine/` and `server/rules-*.mjs`).

```mermaid
flowchart TD
  subgraph Build["1. Build-Time Definition Pipeline"]
    direction LR
    Authored["authored/"] --> Compile["compile.mjs"]
    Compile --> Merge["generated/merge.mjs (authored > base > oracle-compiler)"]
    Base["base/"] --> Merge
    Oracle["oracle-compiler/"] --> Merge
    Merge --> Shards["generated/data/{a..z,other}.json"]
  end

  subgraph Runtime["2. Runtime Execution Loop"]
    direction TD
    Action["Client / AI Action"] --> Socket["Socket.IO Handler"]
    Socket --> Engine["rules-engine.mjs"]
    Shards -. "lazy shard lookup" .-> Engine

    Engine --> Casting["rules-casting / mana / stack"]
    Engine --> Layers["rules-characteristics (Layers)"]
    Engine --> Resolution["rules-resolution"]

    Casting --> Interp["engine/interpreter.mjs"]
    Resolution --> Interp

    Interp --> Ops["engine/ops/ (modify, draw, move, tokens...)"]
    Interp --> Decisions["engine/decisions.mjs (JSON pause & resume)"]
    Interp --> Events["trigger-events & SBAs (triggers, delayed, replacements)"]

    Decisions -. "player / AI answer" .-> Interp
    Events -. "queued triggers" .-> Casting
  end
```

### 1. Three-Layer Card Definition Pipeline (Build Time)

Every card in the catalog is compiled into a single unified, JSON-serializable definition (`server/engine/card-definition.mjs`) by merging three layers in `server/card-scripts/generated/merge.mjs` with strict precedence **`authored > base > oracle-compiler`**:

1. **Hand-Authored Scripts (`server/card-scripts/authored/`)** — Highest precedence. Individual cards live in alphabetical shards (`authored/cards/a-01.mjs`–`z-01.mjs`, `other.mjs`), and tokens with rules text live in `authored/tokens.mjs`. `server/card-scripts/compile.mjs` compiles these face/ability definitions into runtime surfaces and validates them against `server/engine/card-script-validator.mjs`.
2. **Native Base Layer (`server/card-scripts/base/`)** — Clean native baseline definitions for the catalog.
3. **Deterministic Oracle Compiler (`server/card-scripts/oracle-compiler/`)** — Clean-room parser that compiles standard Oracle text patterns into card definitions automatically.

Running `npm run cards:generate` (or `npm run integrate`) builds and writes the merged definitions into alphabetical shards under `server/card-scripts/generated/data/` (`a.json`–`z.json`, `other.json`), keyed by card name and Oracle profile hash. `npm run cards:sweeps` runs static regression checks across the generated catalog, and `tests/stored-card-definitions.test.ts` ensures committed data stays in sync with source scripts.

### 2. Anatomy of a Card Definition

A card definition describes one or more **faces** (`face` for single-faced cards; `faces` for DFCs, MDFCs, split, and Room cards) and their declarative **abilities**:

- **Spell / Permanent Spell**: `manaCost`, `permanentType`, optional/alternative costs (Kicker, Foretell, Flashback, etc.), and target declarations.
- **Static Abilities**: Continuous layer modifiers, keyword grants, cost modifiers, rule flags, and replacement effects.
- **Activated & Triggered Abilities**: Costs/cost parts, trigger patterns (`selfEnters`, `selfAttacks`, `spellCast`, `permanentLeaves`, etc.), intervening-`if` conditions, targets, and an **`effectProgram`**.

For example, *A Good Day to Die* (`"Target creature gets +2/+0 until end of turn. When that creature dies this turn, you draw a card."`) is expressed purely as data:

```json
{
  "op": "modify",
  "objects": { "card": { "slot": "targetCardId" } },
  "power": 2,
  "toughness": 0,
  "duration": "untilEndOfTurn"
}
```
followed by a control step in the same `program`:
```json
{
  "do": "delayedTrigger",
  "when": { "events": ["creature-died"], "card": { "cardId": { "slot": "targetCardId" } } },
  "expires": "endOfTurn",
  "program": [{ "op": "draw", "players": "you", "amount": 1 }]
}
```

### 3. How the Engine Executes Cards at Runtime

- **Lazy Shard Loading**: `server/card-scripts/generated/index.mjs` loads each alphabetical JSON shard on first lookup and serves unified definitions through `server/rules-engine.mjs` (the stable public surface called by Socket.IO handlers and AI bots).
- **Casting, Activating & Targeting**: `server/rules-casting.mjs`, `server/rules-targeting.mjs`, and `server/rules-mana.mjs` check legality, pay costs, bind chosen targets and event metadata into schema slots (`targetCardId`, `targetSeatId`, `eventCardId`, etc. in `server/engine/schema.mjs`), and push the spell or ability onto the stack (`server/rules-stack.mjs`).
- **Continuous Effects & Layers**: `server/rules-characteristics.mjs` and `server/engine/mana-and-layer-rules.mjs` evaluate static abilities, counters, stickers, copy effects, and temporary modifiers in Comprehensive Rules layer order to compute every object's live types, colors, power/toughness, and abilities.
- **Effect-Program Interpreter (`server/engine/interpreter.mjs`)**: When the top of the stack resolves (`server/rules-resolution.mjs`), the interpreter runs the ability's `program` step by step:
  - **Primitive operations** (`server/engine/ops/`): Atomic game-state mutations (`modify`, `draw`, `move`, `addCounters`, `createTokens`, `sacrifice`, `dealDamage`, `gainLife`, `searchLibrary`, `transform`, etc.).
  - **Control steps**: Branching, loops, optional actions, and triggers (`if`, `may`, `forEach`, `chooseObjects`, `chooseMode`, `delayedTrigger`, `reflexiveTrigger`).
  - **Dynamic references, filters & quantities**: `server/engine/refs.mjs`, `filters.mjs`, `quantities.mjs`, and `conditions.mjs` evaluate expressions like `"controller": "you"` or `"number of tapped creatures"` against live board state.
- **Pausable / Resumable Player Decisions**: Execution state lives in a **JSON-serializable continuation**. Whenever a program reaches an interactive step (`may`, `chooseObjects`, `searchLibrary`, modal choice, etc.), the interpreter pauses, emits a typed pending decision (`server/engine/decisions.mjs`) to the client UI (or AI decision responder), can be saved mid-resolution in `table-state.json`, and resumes from the exact step once the player answers.
- **Events, Triggers, Replacements & SBAs**: Operations pass through replacement effects (`zone-replacements.mjs`, `damage-replacements.mjs`, `draw-replacements.mjs`) and emit structured events (`trigger-events.mjs`, `triggers.mjs`, `delayed.mjs`) that queue matching permanent and delayed triggers onto the stack, followed by state-based actions (`server/rules-state.mjs`) before priority passes.

---

## Testing & Cloud Mass-Boardstate Verification

Because all **32,681** digitally feasible cards compile down to the same ~120 shared engine operations, **The Mill** combines fast local unit/E2E checks with a **5-tier cloud mass-testing suite** ([`scripts/mass-test/`](scripts/mass-test/) + [`The Mill Automatic Testing.ipynb`](The%20Mill%20Automatic%20Testing.ipynb), run on 8-vCPU Google Colab VMs with zero load on local machines):

- **Local Suite (`npm run validate`):** `25,700+` Vitest unit and card-behavior tests (`tests/`), `26` full-catalog static definition sweeps (`npm run cards:sweeps`), and Playwright browser E2E tests (`e2e/`).
- **5-Tier Cloud Mass Verification (`~38,600` boardstates per full sweep; every bug found is turned into a permanent local regression in [`tests/complex-boardstates.test.ts`](tests/complex-boardstates.test.ts)):**
  - **Tier A — Judge Corner-Case Arenas (`1,861` cases across `A1`–`A30`):** Multi-card collision tests for notorious Magic rules interactions—such as *Humility* + *Blood Moon* + Equipment + counters, *Rest in Peace* + *Teysa Karlov* death triggers, 4-player simultaneous death-trigger races, Mutate + flicker, Prototype + flicker, Phasing, Stickers/Attractions/Contraptions, *Shahrazad* Subgames, Pregame *Leylines*/*Chancellors*, and all 161 Planechase cards.
  - **Tier B — Every-Card Live Sweep (`32,681 / 32,681 = 100.0%` of supported cards):** Puts every single supported card onto a live board in three phases (**A:** baseline board → **B:** card enters, applies its statics/triggers/abilities without leaking onto illegal targets → **C:** card leaves and the board reverts cleanly).
  - **Tier C — "Turn-5 Chaos Commander" Fuzzer (`99.8%` catalog coverage across `16,250+` games):** Drops randomized 2-player and 4-player mid-game boards into memory and plays out chaotic turns—casting spells (including Split/Fuse/Aftermath, `{X}`, Kicker, Morph/Disguise, Prototype, Adventure, Plot, Foretell), activating abilities, fighting combat, and answering prompts—verifying after every step that no zone, counter, stat, or life total breaks.
  - **Tier D — Full-Stack WebSocket AI Self-Play (`99.8%` catalog coverage):** Builds color-identity-legal 100-card Commander decks (with Wishboards, Planechase, Attractions, and Contraptions) and plays multi-turn bot games over real Socket.IO connections—testing network handlers, mana auto-tapping, and hidden-hand redaction end-to-end.
  - **Tier E — Mid-Game Save/Load & Export/Import Round-Trips (`99.6%` catalog coverage):** Freezes games mid-turn, mid-combat, mid-stack, or mid-Subgame, round-trips them through `table-state.json` persistence and `#404` Boardstate JSON Export/Import (confirming hidden cards are scrubbed and rehydrated cleanly), verifies every derived stat and ability matches identically, and finishes playing out the turn.

> **What this guarantees (and what it doesn't):** Every feasible card in the catalog is verified to run live across casting, combat, WebSockets, AI play, and mid-game saves without crashing, stalling, or corrupting game state, and all major Comprehensive Rules interaction seams are tested together. Subtle wording nuances on an obscure individual card or ultra-rare 4-card combinations can still surface occasionally during real play—use **Table → Export Boardstate JSON** to capture any live board for a new regression test. For new MTG set releases, run [`The Mill Automatic Testing.ipynb`](The%20Mill%20Automatic%20Testing.ipynb) with `SET_FILTER = "<set_code>"` (~2–5 min on Colab).

---

## Documentation & Contributing

- [`AGENTS.md`](AGENTS.md) — Repository guidelines, versioning policy, rules-engine architecture rules, and validation workflow
- [`GLOSSARY.md`](GLOSSARY.md) — Project domain terminology
- [`docs/supported-rules.md`](docs/supported-rules.md) — Supported rules and recent mechanic batches
- [`docs/effect-engine-design.md`](docs/effect-engine-design.md) — Effect engine architecture and design
- [`docs/card-coverage-goal.md`](docs/card-coverage-goal.md) — Card coverage definitions and testing standards
- [`docs/testing-strategy.md`](docs/testing-strategy.md) — Test architecture and performance guidelines
- [`docs/mass-boardstate-testing-plan.md`](docs/mass-boardstate-testing-plan.md) — 5-tier cloud mass-boardstate & interaction testing architecture and Waves 1–10 record
- [`docs/new-set-workflow.md`](docs/new-set-workflow.md) — Workflow for adding new sets, promos, and Comprehensive Rules updates
- [`docs/unimplemented-cards.md`](docs/unimplemented-cards.md) & [`docs/silver-bordered-acorn-exclusions.md`](docs/silver-bordered-acorn-exclusions.md) — Documented exclusions
- [`docs/security-audit.md`](docs/security-audit.md) — Security audit, `SITE_PASSWORD` protection, and internet-hosting threat model
- [`UNRAID.md`](UNRAID.md) — Unraid and Nginx Proxy Manager deployment guide

---

## Legal & Fan Content Policy

> **The Mill** is unofficial Fan Content permitted under the [Fan Content Policy](https://company.wizards.com/en/legal/fancontentpolicy). Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.

Card data and card-face/card-back imagery are sourced from [Scryfall](https://scryfall.com/), and optional decklist imports connect to [Moxfield](https://moxfield.com/) and [Archidekt](https://archidekt.com/). **The Mill** is an independent, non-commercial project and is not affiliated with, endorsed by, or sponsored by Wizards of the Coast LLC, Scryfall LLC, Moxfield, or Archidekt.

Original engine/UI source code and original assets are licensed under the MIT License with an explicit Wizards of the Coast IP carve-out — see [`LICENSE`](LICENSE) for full terms.
