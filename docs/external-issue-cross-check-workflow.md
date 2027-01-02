# External Issue Cross-Check Workflow (Agent + Subagent Playbook)

Repeatable workflow for crowd-sourced Magic: The Gathering rules and card-interaction testing against external open-source MTG engines:

| Source Key | Upstream Repository | Ledger File | Approx. Corpus | Full-Index GraphQL Cost | Tagging Profile |
| --- | --- | --- | --- | --- | --- |
| `phase` | [`phase-rs/phase`](https://github.com/phase-rs/phase/issues) | [`docs/phase-issue-cross-check.md`](phase-issue-cross-check.md) | ~5,520 issues | ~56 pts (~1.1%) | Rich `area:*` & `mechanic:*` labels; pre-filtered via `data/cards.sqlite` card/CR matcher + meta-ticket exclusions |
| `forge` | [`Card-Forge/forge`](https://github.com/Card-Forge/forge/issues) | [`docs/forge-issue-cross-check.md`](forge-issue-cross-check.md) | ~3,680 issues | ~37 pts (~0.7%) | Sparse labels; filtered via `data/cards.sqlite` card-name + CR matcher |
| `mage` | [`magefree/mage`](https://github.com/magefree/mage/issues) | [`docs/mage-issue-cross-check.md`](mage-issue-cross-check.md) | ~8,990 issues | ~90 pts (~1.8%) | Sparse labels; `[[Card Name]]` + `data/cards.sqlite` card-name + CR matcher |

**Combined corpus (~18,190 issues across all three trackers):** scanning all three repositories from `#1` to `HEAD` costs **~183 GraphQL points out of 5,000/hour (~3.7%)**.

---

## 1. GitHub API Rate Limits & Two-Stage Bulk Querying

Check live remaining quota at any time with:

```pwsh
gh api rate_limit --jq '{core: .resources.core, graphql: .resources.graphql, search: .resources.search}'
```

- **Always use GraphQL (`gh api graphql`):** Authenticated limit is **5,000 points/hour**, and `repository.issues(first: 100)` costs **1 point per 100 issues** while excluding pull requests automatically.
- **Do not use Search (`/search/issues`):** Capped at **30 requests/minute** and a hard **1,000-result ceiling**.
- **Do not use REST (`/repos/.../issues`) for full sweeps:** Mixes PRs and issues in the same feed (~2.5× more pages).

Always split GitHub querying into **two stages** (executed once in Node by the Coordinator, costing zero LLM tokens):
1. **Stage A — Lightweight Index Scan (no `body`, 0 LLM tokens):** Stream `number, state, title, labels` (100/page), skip every `<source>#<number>` already listed in `docs/<source>-issue-cross-check.md`, drop non-rules labels/titles (including internal `phase-rs` loop-shortcut, Alchemy `A-` rebalanced cards, Rust/Cargo/WASM/`lobby-worker`/UI badge/preview, `AtomicCards`/fixture/coverage-report generators, and `GameFormat::` seam tickets), and require a match against our local 35,000-face `data/cards.sqlite` dictionary + `[[Card Name]]` + CR/mechanic terms across all three sources (`phase`, `forge`, `mage`).
2. **Stage B — Sanitized Batch Body Fetch & Local Context Pre-Injection (0 LLM tokens):** Fetch `body` *only* for the 30–120 unseen candidate issues in the current wave via aliased GraphQL `i<num>: issue(number: <num>)` (~45 bodies per 1-point query), strip external source code, Java/Rust stack traces, save-state dumps, `<details>`, and `**Cause:**` sections immediately on ingest, and append a pre-computed `### [Local Catalog & CR Context]` block (matched `data/cards.sqlite` Oracle text, `docs/card-coverage-ledger.csv` status, and cited `docs/reference/MagicCompRules.txt` rules) beneath each issue in `shard-*.md` so subagents don't spend turns querying SQLite or `cr-lookup.mjs` for already-named cards/rules.

*(Once a source's historical backlog is finished, incremental catch-up runs paginate `orderBy: { field: CREATED_AT, direction: DESC }` and stop on page 1 as soon as `number <= maxSeenIssueNumber` — **1 GraphQL point, < 1 second**.)*

---

## 2. Parallelization Architecture & Throughput

This workload is **embarrassingly parallel** because every ticket evaluation is read-only against the repository:

- **Zero git worktree / branch overhead (`workspace: "inherit"`):** Subagents never edit repository files. They only read `data/cards.sqlite`, `docs/reference/MagicCompRules.txt`, and `server/`, and run fast in-process Node `.mjs` probes (~0.5 s startup vs ~11 s Vitest worker startup) inside isolated `<scratch>/shards/work-<k>/` folders.
- **Zero file-write contention:** Each subagent writes only `<scratch>/shards/work-<k>/result.json` (or returns a schema-validated JSON payload via `run_workflow`). Only the Coordinator appends to `docs/<source>-issue-cross-check.md` at the end of a wave.
- **Cross-source isolation:** Keeping separate ledger files per source (`docs/phase-issue-cross-check.md`, `docs/forge-issue-cross-check.md`, `docs/mage-issue-cross-check.md`) even allows three completely separate sessions/terminals to sweep `phase`, `forge`, and `mage` simultaneously with zero Git conflicts.

### Choosing a Parallel Execution Tier

| Tier | Mechanism | Concurrency & Shard Size | Throughput | Best When |
| --- | --- | --- | --- | --- |
| **Tier 1 — Single Wave** | Coordinator + `invoke_subagent` (`self`) | **4–6 subagents** × **10–15 issues** | **40–90 issues** in ~2–4 min | Spot-checking recent issues or a targeted mechanic |
| **Tier 2 — Multi-Wave Pipeline** | `run_workflow` (`pipeline` of `parallel` waves) | **6–8 shards / wave** × **12–15 issues**, looped over `W` waves with per-wave ledger checkpoints | **200–600+ issues** per run | Chewing through hundreds of backlog tickets automatically |
| **Tier 3 — Two-Stage Model Routing** | `run_workflow` (`model="flash"` triage/probe → `model="flash"` 6-item Stage-2 verification, escalating to `model="inherit"` only on timeouts/omissions) | **10 `flash` workers** run initial 10-issue probes; **`flash` Stage-2 batches (`chunk_size=6`)** with inlined candidate blocks verify CR + harness API (deferring deep `server/` root-cause grepping to fix passes), escalating to `inherit` only when Stage-1 times out/omits rows or Stage-2 `flash` fails | **1,000–2,500+ issues** per `/goal` run at minimal quota burn | Full-backlog sweeps across ~18,000 combined tickets |

> **Per-wave checkpointing rule (Tier 2 & Tier 3):** In multi-wave runs, flush each completed wave's `ledgerRows` and `findings` to `docs/<source>-issue-cross-check.md` before starting the next wave. If a run stops early (budget cap or user pause), every completed wave is already persisted and automatically skipped on the next run.

---

## 3. Non-Negotiable Operating Guardrails

1. **Clean-room sanitization before subagent read:** Strip `<details>...</details>`, fenced code blocks (`` ```...``` ``), Java/Rust stack traces, Forge `.pzl` game-state dumps, and `**Cause:**` / `### Likely cause` implementation sections during Stage B ingestion before writing shard files. Never read, copy, or port external engine/test source code.
2. **Independent local CR & catalog verification (mandatory — especially on `forge` and `mage`):**
   - Player-submitted tickets on `forge` and `mage` frequently misunderstand MTG rules and report legal rules interactions as bugs. **Never** trust an external issue's claimed expected outcome without checking [`docs/reference/MagicCompRules.txt`](reference/MagicCompRules.txt) via `node scripts/cr-lookup.mjs <rule-id>` / `--search "<phrase>"` / `--glossary "<term>"`. If the external expectation contradicts the CR, mark `invalid-cr-claim` with the rule citation.
   - Check actual card Oracle text and tracked status in `data/cards.sqlite` and [`docs/card-coverage-ledger.csv`](card-coverage-ledger.csv) (catching misquoted Oracle text like `phase#13077`).
   - Respect [`docs/unimplemented-cards.md`](unimplemented-cards.md) and [`docs/silver-bordered-acorn-exclusions.md`](silver-bordered-acorn-exclusions.md): substitute a tracked Commander-legal card with the same mechanic when an excluded Playtest/Acorn card is incidental (e.g. *Enchantmentize* → *One with the Stars* in `phase#13001`), or mark `skipped-scope` if the scenario itself is out of scope (UI-only display glitch, AI heuristic, excluded mechanic, or card not yet in `cards.sqlite`).
3. **Mandatory positive + negative controls:** Every engine probe must verify a working control alongside any rejection or edge assertion so harness/parameter mistakes (wrong choice key, wrong target field, priority seat) are never misclassified as passes or engine bugs.
4. **Keep the repo working tree clean during probes:** Keep all temporary probe scripts and logs inside `<scratch>/` (never create temporary files in `tests/`, and redirect any bulk stdout to `<scratch>/` per `AGENTS.md`).
5. **Mandatory 4-layer anti-hang guardrails:**
   - Never write unguarded `while (state.stack.length || state.pendingKeywordChoice)` loops in probe scripts; always use `g.drain()` or a bounded `for (let guard = 0; guard < 40; guard++)` loop that checks `res.ok`.
   - `probe-helper.mjs` installs a **15-consecutive-failure / 2,000-step circuit breaker** on `resolvePendingKeywordChoice` / `resolveTopOfStack` (< 5 ms fail-fast) plus a **25-second OS child-process watchdog** (`process.kill(ppid)`) that terminates `node.exe` even if the main V8 thread freezes in a synchronous loop.
   - Run probe scripts via `run-probe.mjs` (`spawnSync(..., { timeout: 20000 })`).
   - Wrap every `agent(...)` call in `run_workflow` inside `with_budget(..., max_seconds=540)` and reap any orphaned `node.exe` matching that shard's `workDir` on timeout.
6. **Record every triaged `<source>#<number>`:** Log `pass`, `reproduced`, `reproduced-partial`, `invalid-cr-claim`, and `skipped-scope` rows alike so future full-corpus scans skip them permanently.

---

## 4. End-to-End Coordinator + Subagent Procedure

### Step 1 — Coordinator: Scan Index & Filter Unseen Rules/Card Candidates

Save and run `<scratch>/fetch-unseen.mjs` for `phase`, `forge`, or `mage`:

```js
// <scratch>/fetch-unseen.mjs
// Usage: node "<scratch>/fetch-unseen.mjs" <phase|forge|mage> "<scratch>/unseen.json" [maxPages=100]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { openReadOnlySqlite } from 'file:///c:/Users/Maaster/source/repos/the-mill/server/sqlite-compat.mjs'

const SOURCES = {
  phase: { owner: 'phase-rs', repo: 'phase', ledger: 'docs/phase-issue-cross-check.md', requireCardOrRulesMatch: false },
  forge: { owner: 'Card-Forge', repo: 'forge', ledger: 'docs/forge-issue-cross-check.md', requireCardOrRulesMatch: true },
  mage:  { owner: 'magefree', repo: 'mage', ledger: 'docs/mage-issue-cross-check.md', requireCardOrRulesMatch: true },
}

const sourceKey = process.argv[2]
const outJsonPath = process.argv[3]
const maxPages = Number(process.argv[4] || 100)
const cfg = SOURCES[sourceKey]
if (!cfg) throw new Error(`Unknown source "${sourceKey}" (expected phase, forge, or mage)`)

const doc = fs.existsSync(cfg.ledger) ? fs.readFileSync(cfg.ledger, 'utf8') : ''
const idRegex = new RegExp(`\\b${sourceKey}#(\\d+)\\b`, 'g')
const seen = new Set([...doc.matchAll(idRegex)].map((m) => Number(m[1])))

// Build O(words) card-name matcher from local data/cards.sqlite for unlabeled trackers (forge, mage)
const multiWordLower = new Set()
const singleWordExact = new Set()
const genericStop = new Set(['Web', 'Test', 'Error', 'Crash', 'Keep', 'Help', 'Wait', 'Data', 'Sync', 'Host', 'Load', 'Save', 'Play', 'Turn', 'Pass', 'Draw', 'Deck', 'Hand'])
if (cfg.requireCardOrRulesMatch) {
  const db = await openReadOnlySqlite('data/cards.sqlite')
  const rows = db.prepare("SELECT DISTINCT name FROM cards WHERE type_line NOT LIKE 'Card%' AND type_line NOT LIKE 'Token%'").all()
  for (const r of rows) {
    for (const face of String(r.name).split(' // ')) {
      const norm = face.replace(/[’]/g, "'").trim()
      if (!norm) continue
      if (norm.includes(' ')) multiWordLower.add(norm.toLowerCase())
      else if (norm.length >= 4 && !genericStop.has(norm)) singleWordExact.add(norm)
    }
  }
}

function matchesCardOrRules(title) {
  if (/\[\[[^\]]+\]\]/.test(title)) return true
  if (/\b(CR\s*\d{3}|replacement effect|continuous effect|static effect|state-based|triggered ability|activated ability|layer\s*[1-7]|phased out|monstrous|proliferate|populate|convoke|mana cost|additional cost|equip|counters?|token)\b/i.test(title)) return true
  const words = (title.replace(/[’]/g, "'").match(/[A-Za-z0-9'\-,.]+/g) || []).map((w) => w.replace(/^[,.]+|[,.]+$/g, ''))
  for (let i = 0; i < words.length; i += 1) {
    if (singleWordExact.has(words[i])) return true
    let span = words[i].toLowerCase()
    for (let len = 2; len <= 8 && i + len - 1 < words.length; len += 1) {
      span += ` ${words[i + len - 1].toLowerCase()}`
      if (multiWordLower.has(span)) return true
    }
  }
  return false
}

const skipLabels = new Set([
  // phase-rs
  'area:ai', 'area:frontend', 'area:deckbuilder', 'area:sync', 'area:docs', 'mechanic:ai-policy',
  'invalid', 'duplicate', 'status:duplicate', 'wontfix', 'status:wont-fix',
  // Card-Forge
  'Adventure', 'Puzzle Mode', 'GUI', 'Mobile', 'Android', 'Desktop', 'Web', 'Netplay',
  'Drafting', 'Deck Editor', 'Deck Importer', 'Images', 'Performance', 'Dependencies',
  'INVALID', "Can't reproduce", 'AI', 'QOL', 'Documentation',
  // XMage
  'launcher / installation', 'server', 'network / connection', 'download', 'linux / macos',
  'dependencies', 'not a bug', 'tracking set', 'tracking tasks', 'refactoring', 'github_actions', 'client',
])

const skipTitleRe = /^\[(Test|Docs|CI|UI|AI) Bug\]|^Feature request:|\b(AI\b|GUI\b|Adventure Mode|Quest Mode|Shandalar|Deck Editor|Deck Builder|Deck Importer|Network draft|Lobby|Launcher|Flickering|Playmat|ClassCastException|NullPointerException|Memory leak|shortcut never offered|authority-matrix census|byte-stability)\b/i

const query = `
  query($owner: String!, $repo: String!, $endCursor: String) {
    repository(owner: $owner, name: $repo) {
      issues(first: 100, after: $endCursor, orderBy: { field: CREATED_AT, direction: DESC }) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { number state title labels(first: 10) { nodes { name } } }
      }
    }
  }
`

let cursor = null
let pages = 0
const unseenRules = []
let skippedCount = 0

while (pages < maxPages) {
  const args = ['api', 'graphql', '-f', `query=${query}`, '-F', `owner=${cfg.owner}`, '-F', `repo=${cfg.repo}`]
  if (cursor) args.push('-F', `endCursor=${cursor}`)
  const res = JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }))
  const conn = res.data.repository.issues
  pages += 1

  for (const issue of conn.nodes) {
    if (seen.has(issue.number)) continue
    const labels = (issue.labels?.nodes ?? []).map((l) => l.name)
    if (labels.some((l) => skipLabels.has(l)) || skipTitleRe.test(issue.title)) {
      skippedCount += 1
      continue
    }
    if (cfg.requireCardOrRulesMatch && !matchesCardOrRules(issue.title)) {
      skippedCount += 1
      continue
    }
    unseenRules.push({ id: `${sourceKey}#${issue.number}`, number: issue.number, state: issue.state, title: issue.title, labels })
  }
  if (!conn.pageInfo.hasNextPage) break
  cursor = conn.pageInfo.endCursor
}

fs.writeFileSync(outJsonPath, JSON.stringify({ sourceKey, owner: cfg.owner, repo: cfg.repo, ledger: cfg.ledger, seenCount: seen.size, pages, skippedCount, unseenRules }, null, 2))
console.log(`[${sourceKey}] Pages: ${pages} | Already in ledger: ${seen.size} | Unseen rules/card candidates: ${unseenRules.length} | Filtered non-rules: ${skippedCount}`)
```

---

### Step 2 — Coordinator: Fetch, Clean-Room Sanitize, & Shard Bodies

Batch-fetch bodies for the current wave (`45–90` issues) and sanitize out external code, stack traces, save states, and cause notes before writing shard files:

```js
// <scratch>/build-shards.mjs
// Usage: node "<scratch>/build-shards.mjs" "<scratch>/unseen.json" "<scratch>/shards" [waveSize=60] [shardSize=15]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const outDir = process.argv[3]
const waveSize = Number(process.argv[4] || 60)
const shardSize = Number(process.argv[5] || 15)

const wave = data.unseenRules.slice(0, waveSize)
const byNumber = new Map()

for (let i = 0; i < wave.length; i += 45) {
  const slice = wave.slice(i, i + 45)
  const fields = slice.map((it) => `i${it.number}: issue(number: ${it.number}) { number state title body }`).join('\n')
  const q = `query($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { ${fields} } }`
  const res = JSON.parse(execFileSync('gh', ['api', 'graphql', '-f', `query=${q}`, '-F', `owner=${data.owner}`, '-F', `repo=${data.repo}`], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }))
  for (const val of Object.values(res.data.repository)) {
    if (val) byNumber.set(val.number, val)
  }
}

function sanitizeBody(raw = '') {
  return raw
    .replace(/<details>[\s\S]*?<\/details>/gi, '[details omitted]')
    .replace(/```[\s\S]*?```/g, '[code/log block omitted]')
    .replace(/(?:^\s*at\s+[\w.$]+\([^)]+\)\s*$\r?\n?)+/gm, '[stack trace omitted]\n')
    .replace(/\[main\]\s*ACTIVE=[\s\S]*/i, '[save state omitted]')
    .replace(/(?:\*\*|#{2,3}\s*|^)(?:Likely\s+)?Cause:?[\s\S]*/im, '[external implementation notes omitted]')
    .trim()
}

fs.mkdirSync(outDir, { recursive: true })
let shardIndex = 0
for (let i = 0; i < wave.length; i += shardSize) {
  shardIndex += 1
  const slice = wave.slice(i, i + shardSize)
  const md = slice.map((meta) => {
    const full = byNumber.get(meta.number) ?? meta
    return `## ${meta.id} [${meta.state}] ${meta.title}\nLabels: ${meta.labels.join(', ') || '(none)'}\n\n${sanitizeBody(full.body)}`
  }).join('\n\n---\n\n')
  const file = path.join(outDir, `shard-${shardIndex}.md`)
  fs.writeFileSync(file, md, 'utf8')
  console.log(`Wrote ${file} (${slice.length} issues: ${slice[0].id}..${slice.at(-1).id})`)
}
```

---

### Step 3 — Parallel Subagents (or `run_workflow`): Verify CR + Probe Engine

Dispatch **4–8 parallel `self` subagents** (`Workspace: "inherit"`) via `invoke_subagent` — or loop waves via `run_workflow` (`pipeline(waves, lambda w: parallel(w, run_shard))`) — with each worker assigned `<scratch>/shards/shard-<k>.md` and `<scratch>/shards/work-<k>/`:

> **Subagent Brief Template:**
> 1. Read [`docs/external-issue-cross-check-workflow.md`](external-issue-cross-check-workflow.md) and your assigned shard file `<scratch>/shards/shard-<k>.md`. Do **not** edit any repository files and do **not** inspect external repositories.
> 2. For every `<source>#<number>` in your shard:
>    - Verify actual card Oracle text and tracked status in `data/cards.sqlite` and `docs/card-coverage-ledger.csv`. If the ticket is purely an external UI/AI/client issue, uses excluded mechanics with no general CR seam, or requires cards absent from `cards.sqlite`, mark `skipped-scope`.
>    - Independently verify the expected rules outcome against `docs/reference/MagicCompRules.txt` (`node scripts/cr-lookup.mjs`). If the reporter's expected outcome contradicts the CR, mark `invalid-cr-claim` with the rule citation.
>    - Run an in-process Node `.mjs` probe in `<scratch>/shards/work-<k>/probe.mjs` against `server/rules-engine.mjs` with **both positive and negative controls**.
>    - For any `reproduced` or `reproduced-partial` bug, locate the responsible file/line in `server/` or `server/card-scripts/` (read-only).
> 3. Write `<scratch>/shards/work-<k>/result.json` (or return via `finish` schema in `run_workflow`) with:
>    - `ledgerRows`: `[{ id, status, cards, crVerification, notes }]` for **every** issue in your shard (`reproduced` | `reproduced-partial` | `pass` | `invalid-cr-claim` | `skipped-scope`).
>    - `findings`: detailed markdown blocks for any `reproduced` / `reproduced-partial` bugs.

---

### Step 4 — Coordinator: Merge Wave into `docs/<source>-issue-cross-check.md`

1. Collect each shard's `result.json` (initializing `docs/forge-issue-cross-check.md` or `docs/mage-issue-cross-check.md` using the same structure as [`docs/phase-issue-cross-check.md`](phase-issue-cross-check.md) if running that source for the first time).
2. Append new `reproduced` / `reproduced-partial` blocks under **Reproduced Bugs in The Mill (Open Findings)** and append all `ledgerRows` to **Evaluated Issues Ledger**.
3. Verify zero duplicate `<source>#<number>` keys in the ledger and confirm `git status --short` shows only the intended doc updates.

---

## 5. Prompt Shortcuts for Future Sessions

- **Single parallel wave (`phase`, `forge`, or `mage`):**
  > *"Run a wave of 60 unseen `magefree/mage` issues following `docs/external-issue-cross-check-workflow.md` with 4 parallel subagents (15 issues each), cross-checking every claim against our local CR and recording results in `docs/mage-issue-cross-check.md`."*
- **Large multi-wave backlog sweep (`run_workflow` / `/goal`):**
  > *"Use `run_workflow` following `docs/external-issue-cross-check-workflow.md` (Tier 2/3) to process 300 unseen `Card-Forge/forge` issues in 5 checkpointed waves of 60 (4 parallel shards of 15 per wave) into `docs/forge-issue-cross-check.md`."*
