import type { PlayerProfileStats, PlayerProfileSummary } from '../models.ts'

export type PlayerStatsDialogDeps = {
  setToolsDrawerOpen: (open: boolean) => void
}

function formatOrdinal(place: number): string {
  const mod100 = place % 100
  if (mod100 >= 11 && mod100 <= 13) return `${place}th`
  switch (place % 10) {
    case 1: return `${place}st`
    case 2: return `${place}nd`
    case 3: return `${place}rd`
    default: return `${place}th`
  }
}

function formatWinRate(stats: PlayerProfileStats): string {
  if (stats.gamesPlayed <= 0) return '—'
  const pct = Math.round((stats.gamesWon / stats.gamesPlayed) * 100)
  return `${pct}%`
}

function formatAveragePlacement(placements: Record<string, number>): string | null {
  let totalPlaces = 0
  let totalGames = 0
  for (const [placeKey, count] of Object.entries(placements ?? {})) {
    const place = Number(placeKey)
    if (!Number.isSafeInteger(place) || place < 1 || !Number.isSafeInteger(count) || count <= 0) continue
    totalPlaces += place * count
    totalGames += count
  }
  if (totalGames <= 0) return null
  return (totalPlaces / totalGames).toFixed(2)
}

function buildMetricGroup(title: string, rows: Array<[string, number]>): HTMLElement {
  const section = document.createElement('div')
  section.className = 'player-stats-metric-group'
  const heading = document.createElement('span')
  heading.className = 'player-stats-metric-heading'
  heading.textContent = title
  section.append(heading)

  for (const [label, value] of rows) {
    const row = document.createElement('div')
    row.className = 'player-stats-metric-row'
    const labelEl = document.createElement('span')
    labelEl.textContent = label
    const valueEl = document.createElement('strong')
    valueEl.textContent = value.toLocaleString('en-US')
    row.append(labelEl, valueEl)
    section.append(row)
  }
  return section
}

function renderPlayerCard(player: PlayerProfileSummary): HTMLElement {
  const { stats } = player
  const card = document.createElement('article')
  card.className = 'player-stats-card'
  card.dataset.testid = `player-stats-card-${player.name}`

  const header = document.createElement('header')
  header.className = 'player-stats-card-header'

  const titleWrap = document.createElement('div')
  const nameEl = document.createElement('h3')
  nameEl.textContent = player.name
  const subtitle = document.createElement('p')
  const parts = [
    `${stats.gamesPlayed} ${stats.gamesPlayed === 1 ? 'game' : 'games'}`,
    `${stats.gamesWon} ${stats.gamesWon === 1 ? 'win' : 'wins'} (${formatWinRate(stats)})`,
  ]
  if (stats.draws > 0) parts.push(`${stats.draws} ${stats.draws === 1 ? 'draw' : 'draws'}`)
  const avgPlace = formatAveragePlacement(stats.placements)
  if (avgPlace !== null) parts.push(`Avg finish #${avgPlace}`)
  subtitle.textContent = parts.join(' · ')
  titleWrap.append(nameEl, subtitle)
  header.append(titleWrap)

  const placementEntries = Object.entries(stats.placements ?? {})
    .map(([key, count]) => [Number(key), count] as const)
    .filter(([place, count]) => Number.isSafeInteger(place) && place >= 1 && Number.isSafeInteger(count) && count > 0)
    .sort((a, b) => a[0] - b[0])

  if (placementEntries.length > 0) {
    const badges = document.createElement('div')
    badges.className = 'player-stats-placements'
    badges.setAttribute('aria-label', 'Multiplayer placements')
    for (const [place, count] of placementEntries) {
      const badge = document.createElement('span')
      badge.className = `player-stats-placement-badge${place === 1 ? ' is-first' : ''}`
      badge.textContent = `${formatOrdinal(place)}: ${count}`
      badges.append(badge)
    }
    header.append(badges)
  }

  const grid = document.createElement('div')
  grid.className = 'player-stats-metrics-grid'
  grid.append(
    buildMetricGroup('DAMAGE', [
      ['Dealt', stats.totalDamageDealt],
      ['Received', stats.totalDamageReceived],
    ]),
    buildMetricGroup('LIFE', [
      ['Gained', stats.totalLifeGained],
      ['Lost', stats.totalLifeLost],
    ]),
    buildMetricGroup('BOARD', [
      ['Creatures destroyed', stats.creaturesDestroyed],
      ['Boardwipes played', stats.boardwipesPlayed],
    ]),
    buildMetricGroup('MILL', [
      ['Milled self', stats.cardsMilledSelf],
      ['Milled opponents', stats.cardsMilledOpponents],
    ]),
    buildMetricGroup('COUNTERSPELLS', [
      ['Spells countered', stats.spellsCountered],
      ['Had countered', stats.spellsHadCountered],
    ]),
  )

  card.append(header, grid)
  return card
}

export function createPlayerStatsDialog(deps: PlayerStatsDialogDeps) {
  const { setToolsDrawerOpen } = deps
  const openButton = document.querySelector<HTMLButtonElement>('#open-player-stats')
  const dialog = document.querySelector<HTMLDialogElement>('#player-stats-dialog')
  const closeButton = document.querySelector<HTMLButtonElement>('#player-stats-close')
  const refreshButton = document.querySelector<HTMLButtonElement>('#player-stats-refresh')
  const statusOutput = document.querySelector<HTMLOutputElement>('#player-stats-status')
  const listContainer = document.querySelector<HTMLDivElement>('#player-stats-list')

  if (!openButton || !dialog || !closeButton || !statusOutput || !listContainer) {
    return { open: () => {}, close: () => {} }
  }

  let requestId = 0

  async function loadStats(): Promise<void> {
    const currentId = ++requestId
    statusOutput!.textContent = 'Loading player statistics...'
    listContainer!.replaceChildren()
    try {
      const res = await fetch('/api/players')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json() as { players?: PlayerProfileSummary[] }
      if (currentId !== requestId) return
      const players = (Array.isArray(data.players) ? data.players : [])
        .filter((p) => p && typeof p.name === 'string' && p.id !== null)
        .sort((a, b) =>
          (b.stats.gamesPlayed - a.stats.gamesPlayed)
          || (b.stats.gamesWon - a.stats.gamesWon)
          || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
        )

      if (players.length === 0) {
        statusOutput!.textContent = 'No player statistics recorded yet. Claim a seat with a player name and complete a game to start tracking.'
        return
      }

      const activeCount = players.filter((p) => p.stats.gamesPlayed > 0).length
      statusOutput!.textContent = `${players.length} ${players.length === 1 ? 'player' : 'players'} tracked (${activeCount} with completed ${activeCount === 1 ? 'game' : 'games'}).`
      listContainer!.replaceChildren(...players.map(renderPlayerCard))
    } catch {
      if (currentId !== requestId) return
      statusOutput!.textContent = 'Unable to load player statistics right now.'
    }
  }

  function open(): void {
    setToolsDrawerOpen(false)
    if (!dialog!.open) dialog!.showModal()
    void loadStats()
  }

  function close(): void {
    requestId += 1
    if (dialog!.open) dialog!.close()
  }

  openButton.addEventListener('click', open)
  closeButton.addEventListener('click', close)
  refreshButton?.addEventListener('click', () => { void loadStats() })

  return { open, close }
}
