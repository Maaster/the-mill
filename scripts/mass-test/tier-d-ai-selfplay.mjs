// Tier D: Full-Stack Socket.IO + Redacted `table-view` + Heuristic AI Self-Play Campaign.
// Synthesizes 100-card color-identity-legal singleton Commander decks drawn from across the
// 32,681 `full` catalog cards and plays multi-turn 2-player & 4-player Commander games over
// real Socket.IO against an isolated per-worker `createTableServer` (`server.mjs`).
//
// Exercises the entire production stack end-to-end:
//   - `server.mjs` & `server/app/sockets/*.mjs` ack handlers (`claim-seat`, `import-deck`, `start-game`, casts, activations, combat, choices)
//   - `server/table-view.mjs` per-seat hidden-information redaction (`handCards`, library order, face-down permanents)
//   - `server/rules-casting/client-cast.mjs` & mana auto-tapper / cost reducer integration
//   - `server/ai/bot-core.mjs`, `candidate-actions.mjs`, & `socket-bot-driver.mjs` mandatory choice & priority invariants

import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createTableServer } from '../../server.mjs'
import { toImportedDeckCard } from '../../server/ai/deck-loader.mjs'
import { runHeadlessGame } from '../../server/ai/headless-runner.mjs'
import { createRng } from '../../server/ai/rng.mjs'
import { hasPlayableLandBack } from '../../server/faces/face-facts.mjs'

const COLOR_TO_BASIC = {
  W: 'Plains',
  U: 'Island',
  B: 'Swamp',
  R: 'Mountain',
  G: 'Forest',
}

const NON_MAINDECK_TYPE_RE = /\b(Contraption|Attraction|Stickers|Plane|Phenomenon|Scheme|Vanguard|Conspiracy|Dungeon)\b/i
const SUBGAME_ORACLE_RE = /\bsubgame\b/i

let workerServerPromise = null
let workerServerCleanup = null

export async function ensureWorkerTableServer() {
  if (!workerServerPromise) {
    workerServerPromise = (async () => {
      const tempDir = join(tmpdir(), `the-mill-tier-d-${process.pid}-${randomUUID().slice(0, 8)}`)
      mkdirSync(tempDir, { recursive: true })
      const server = await createTableServer({
        port: 0,
        host: '127.0.0.1',
        testMode: true,
        persistState: false,
        loadSavedTableState: false,
        loadSavedDecksFromDisk: false,
        savedDecksPath: join(tempDir, 'saved-decks.json'),
        tableStatePath: join(tempDir, 'table-state.json'),
        cardDatabasePath: resolve('data/cards.sqlite'),
      })
      const port = await server.listen(0, '127.0.0.1')
      const serverUrl = `http://127.0.0.1:${port}`
      workerServerCleanup = async () => {
        try {
          await server.close()
        } catch {
          // Ignore shutdown races
        }
        try {
          rmSync(tempDir, { recursive: true, force: true })
        } catch {
          // Ignore temp dir cleanup races on Windows
        }
      }
      return { server, serverUrl }
    })()
  }
  return workerServerPromise
}

export async function closeWorkerTableServer() {
  if (workerServerCleanup) {
    const fn = workerServerCleanup
    workerServerCleanup = null
    workerServerPromise = null
    await fn()
  }
}

function getCardColorIdentity(card) {
  if (Array.isArray(card.color_identity)) return card.color_identity
  if (typeof card.color_identity === 'string') {
    try {
      const parsed = JSON.parse(card.color_identity)
      if (Array.isArray(parsed)) return parsed
    } catch {
      // ignore
    }
  }
  const colors = new Set()
  const text = `${card.mana_cost ?? ''} ${card.oracle_text ?? ''}`
  for (const c of ['W', 'U', 'B', 'R', 'G']) {
    if (text.includes(`{${c}}`) || text.includes(`/${c}}`) || text.includes(`{${c}/`)) {
      colors.add(c)
    }
  }
  return [...colors]
}

function isColorIdentitySubset(cardColors, commanderColorSet) {
  for (const c of cardColors) {
    if (!commanderColorSet.has(c)) return false
  }
  return true
}

function buildTierDPools(catalog, setFilterNames = null) {
  if (catalog._tierDPools && !setFilterNames) return catalog._tierDPools

  const commanders = []
  const nonlandPool = []
  const landPool = []
  const extraDeckNames = []

  for (const item of catalog.fullCards) {
    const card = item.card ?? item
    const tl = card.type_line ?? ''
    if (!tl) continue
    if (/\b(Attraction|Contraption)\b/i.test(tl)) {
      extraDeckNames.push(card.name)
      continue
    }
    if (NON_MAINDECK_TYPE_RE.test(tl)) continue
    if (SUBGAME_ORACLE_RE.test(card.oracle_text ?? '')) continue
    if (/\bBasic\b/i.test(tl)) continue

    const ci = getCardColorIdentity(card)
    const frontTl = tl.split('//')[0] ?? tl
    const entry = {
      card,
      ci,
      tl,
      isLand: /\bLand\b/i.test(frontTl) || hasPlayableLandBack(card),
      isCreature: /\bCreature\b/i.test(frontTl),
    }

    if (
      /\bLegendary\b/i.test(tl)
      && /\bCreature\b/i.test(tl)
      && !tl.includes('//')
      && (!setFilterNames || setFilterNames.has(card.name) || commanders.length < 40)
    ) {
      commanders.push(entry)
    }

    if (entry.isLand) {
      if (!setFilterNames || setFilterNames.has(card.name)) {
        landPool.push(entry)
      }
    } else if (!setFilterNames || setFilterNames.has(card.name)) {
      nonlandPool.push(entry)
    }
  }

  // Fallback if `--set` has too few nonlands for 62-card singleton pools
  if (setFilterNames && nonlandPool.length < 250) {
    const seen = new Set(nonlandPool.map((e) => e.card.name))
    for (const item of catalog.fullCards) {
      const card = item.card ?? item
      if (nonlandPool.length >= 600) break
      if (seen.has(card.name)) continue
      const tl = card.type_line ?? ''
      if (!tl || /\bLand\b/i.test(tl) || NON_MAINDECK_TYPE_RE.test(tl)) continue
      if (SUBGAME_ORACLE_RE.test(card.oracle_text ?? '')) continue
      nonlandPool.push({
        card,
        ci: getCardColorIdentity(card),
        tl,
        isLand: false,
        isCreature: /\bCreature\b/i.test(tl),
      })
    }
  }

  const pools = { commanders, nonlandPool, landPool, extraDeckNames }
  if (!setFilterNames) catalog._tierDPools = pools
  return pools
}

export function synthesizeCommanderDeck(catalog, seed, { setFilterNames = null, priorVisitedSet = null, extraDecks = false } = {}) {
  const rng = createRng(seed)
  const { commanders, nonlandPool, landPool, extraDeckNames } = buildTierDPools(catalog, setFilterNames)
  const unvisitedCommanders = priorVisitedSet
    ? commanders.filter((e) => !priorVisitedSet.has(e.card.name))
    : []
  // Prefer multi-color commanders (broadest color identity for deck synthesis) or unvisited legendary commanders
  const multiColorCmds = commanders.filter((e) => e.ci.length >= 2)
  const cmdPool = unvisitedCommanders.length > 0 && rng.next() < 0.5
    ? unvisitedCommanders
    : (multiColorCmds.length > 0 ? multiColorCmds : commanders)
  const cmdEntry = cmdPool[rng.int(0, cmdPool.length - 1)]
  const cmdColors = new Set(cmdEntry.ci)
  const usedNames = new Set([cmdEntry.card.name])
  const mainCards = []

  const addByName = (name) => {
    if (usedNames.has(name)) return false
    const c = catalog.cardMap.get(name)
    if (!c) return false
    if (!isColorIdentitySubset(getCardColorIdentity(c), cmdColors)) return false
    usedNames.add(name)
    mainCards.push(c)
    return true
  }

  // Core Commander mana artifacts so AI seats reliably curve out and cast multi-color spells
  for (const staple of ['Sol Ring', 'Arcane Signet', 'Mind Stone', "Commander's Sphere", 'Fellwar Stone']) {
    addByName(staple)
  }

  const legalCandidates = nonlandPool.filter(
    (e) => !usedNames.has(e.card.name) && isColorIdentitySubset(e.ci, cmdColors),
  )

  const unvisited = priorVisitedSet
    ? legalCandidates.filter((e) => !priorVisitedSet.has(e.card.name))
    : []
  const poolOrder = unvisited.length > 0
    ? [...rng.shuffle(unvisited), ...rng.shuffle(legalCandidates.filter((e) => priorVisitedSet.has(e.card.name)))]
    : rng.shuffle(legalCandidates)

  // Target ~32 creatures + ~25 noncreature spells (total 62 nonlands + 37 lands = 99 mainDeck + 1 commander = 100)
  let creaturesAdded = 0
  for (const entry of poolOrder) {
    if (creaturesAdded >= 32 || mainCards.length >= 62) break
    if (!entry.isCreature || usedNames.has(entry.card.name)) continue
    usedNames.add(entry.card.name)
    mainCards.push(entry.card)
    creaturesAdded += 1
  }

  for (const entry of poolOrder) {
    if (mainCards.length >= 62) break
    if (usedNames.has(entry.card.name)) continue
    usedNames.add(entry.card.name)
    mainCards.push(entry.card)
  }

  // Add lands up to 99 main-deck cards: include up to 16 color-identity-legal unvisited/catalog nonbasic lands + basics!
  if (cmdColors.size >= 2) addByName('Command Tower')
  addByName('Evolving Wilds')
  addByName('Terramorphic Expanse')

  const legalLands = landPool.filter(
    (e) => !usedNames.has(e.card.name) && isColorIdentitySubset(e.ci, cmdColors),
  )
  const unvisitedLands = priorVisitedSet
    ? legalLands.filter((e) => !priorVisitedSet.has(e.card.name))
    : []
  const landOrder = unvisitedLands.length > 0
    ? [...rng.shuffle(unvisitedLands), ...rng.shuffle(legalLands.filter((e) => priorVisitedSet.has(e.card.name)))]
    : rng.shuffle(legalLands)
  let nonbasicLandsAdded = 0
  for (const lEntry of landOrder) {
    if (nonbasicLandsAdded >= 16 || mainCards.length >= 82) break
    if (usedNames.has(lEntry.card.name)) continue
    usedNames.add(lEntry.card.name)
    mainCards.push(lEntry.card)
    nonbasicLandsAdded += 1
  }

  const basicNames = [...cmdColors]
    .map((c) => COLOR_TO_BASIC[c])
    .filter((name) => catalog.cardMap.has(name))
  const fallbackBasic = basicNames[0] ?? 'Wastes'

  let landIdx = 0
  while (mainCards.length < 99) {
    const bName = basicNames.length > 0 ? basicNames[landIdx % basicNames.length] : fallbackBasic
    const bCard = catalog.cardMap.get(bName) ?? catalog.cardMap.get('Island')
    mainCards.push(bCard)
    landIdx += 1
  }

  // Synthesize a 15-card Wish / Lesson sideboard prioritizing any remaining unvisited cards across all colors!
  const sideboardCards = []
  const sbPool = priorVisitedSet
    ? [...rng.shuffle(nonlandPool.filter((e) => !usedNames.has(e.card.name) && !priorVisitedSet.has(e.card.name))),
       ...rng.shuffle(landPool.filter((e) => !usedNames.has(e.card.name) && !priorVisitedSet.has(e.card.name)))]
    : []
  const fallbackSb = sbPool.length >= 15 ? sbPool : [...sbPool, ...rng.shuffle(nonlandPool.filter((e) => !usedNames.has(e.card.name))).slice(0, 20)]
  for (const sbEntry of fallbackSb) {
    if (sideboardCards.length >= 15) break
    if (usedNames.has(sbEntry.card.name)) continue
    usedNames.add(sbEntry.card.name)
    sideboardCards.push(sbEntry.card)
  }

  const cardNames = [
    cmdEntry.card.name,
    ...new Set(mainCards.map((c) => c.name)),
    ...new Set(sideboardCards.map((c) => c.name)),
    ...(extraDecks ? extraDeckNames : []),
  ]

  return {
    deck: {
      deckName: `Synthesized ${cmdEntry.card.name} (#${seed})`,
      commanderCards: [toImportedDeckCard(cmdEntry.card)],
      mainDeck: mainCards.map((c) => toImportedDeckCard(c)),
      sideboard: sideboardCards.map((c) => ({ ...toImportedDeckCard(c), quantity: 1 })),
      ...(extraDecks ? { attraction: true, contraption: true } : {}),
    },
    cardNames,
  }
}

export function buildTierDTasks(
  catalog,
  {
    aiGames = 80,
    aiMaxTurns = 14,
    aiMaxActions = 450,
    seedOffset = 6251,
    priorTierDVisited = [],
    setFilterNames = null,
  } = {},
) {
  const priorVisitedSet = new Set(priorTierDVisited)
  const tasks = []

  for (let idx = 0; idx < aiGames; idx += 1) {
    const seed = seedOffset + idx
    // Rotate evenly across D1 (2P duel), D2 (4P multiplayer), D3 (Planechase + Wishboards), and D4 (Attractions & Contraptions extra decks)!
    const modeSlot = idx % 4
    const players = modeSlot === 0 || modeSlot === 3 ? 2 : 4
    const planechase = modeSlot === 2
    const extraDecks = modeSlot === 3
    const suite = extraDecks
      ? 'D4-SocketIO-Attractions-Contraptions-ExtraDecks'
      : planechase
        ? 'D3-SocketIO-Planechase-And-Wishboards'
        : players === 2
          ? 'D1-SocketIO-AI-SelfPlay-2P'
          : 'D2-SocketIO-AI-SelfPlay-4P'
    const modeTag = extraDecks ? ' + Attractions/Contraptions' : planechase ? ' + Planechase' : ''
    const title = `Full-Stack Socket.IO AI Commander (${players}P${modeTag}, seed=${seed}, maxTurns=${aiMaxTurns}, maxActions=${aiMaxActions})`

    const buildGameDecks = () => {
      const seatBundles = []
      for (let p = 0; p < players; p += 1) {
        seatBundles.push(
          synthesizeCommanderDeck(catalog, seed * 31 + p * 7 + 1, {
            setFilterNames,
            priorVisitedSet,
            extraDecks,
          }),
        )
      }
      return seatBundles
    }

    tasks.push({
      id: `D:ai-${players}p-seed-${seed}`,
      tier: 'D',
      suite,
      title,
      reproSeed: seed,
      run: async () => {
        const seatBundles = buildGameDecks()
        const decks = seatBundles.map((b) => b.deck)
        const allParticipatingNames = [...new Set(seatBundles.flatMap((b) => b.cardNames))]
        const { server, serverUrl } = await ensureWorkerTableServer()

        const res = await runHeadlessGame({
          serverUrl,
          serverRef: server,
          decks,
          seed,
          policy: 'v1',
          maxTurns: aiMaxTurns,
          maxActionsPerTurn: 90,
          maxTotalActions: aiMaxActions,
          stepTimeoutMs: 8000,
          planechase,
          artifactsDir: null,
          verbose: false,
        })

        if (!res.ok) {
          throw new Error(
            `[${res.errorKind ?? 'ai-selfplay-error'}] ${res.error ?? res.errorSignature} (turn=${res.turnNumber}, actions=${res.totalActions}, decks=${decks.map((d) => d.deckName).join(' vs ')})`,
          )
        }

        return allParticipatingNames
      },
    })
  }

  return tasks
}
