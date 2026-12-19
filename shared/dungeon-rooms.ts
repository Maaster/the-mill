// Pure Dungeon definitions, room graph parsing, and venture planning shared
// between client UI (src/features/dungeon-rooms.ts) and server rules.

export type DungeonRoom = {
  name: string
  text: string
  leadsTo: string[]
  depth: number
}

export type DungeonTokenSpec = {
  id: string
  name: string
  type_line: string
  scryfall_uri: string
  colors: string[]
  keywords: string[]
  oracle_text?: string
  power?: string
  toughness?: string
}

const UNDERCITY_ORACLE_TEXT = `You can't enter this dungeon unless you "venture into Undercity."
Secret Entrance — Search your library for a basic land card, reveal it, put it into your hand, then shuffle. (Leads to: Forge, Lost Well)
Forge — Put two +1/+1 counters on target creature. (Leads to: Trap!, Arena)
Lost Well — Scry 2. (Leads to: Arena, Stash)
Trap! — Target player loses 5 life. (Leads to: Archives)
Arena — Goad target creature. (Leads to: Archives, Catacombs)
Stash — Create a Treasure token. (Leads to: Catacombs)
Archives — Draw a card. (Leads to: Throne of the Dead Three)
Catacombs — Create a 4/1 black Skeleton creature token with menace. (Leads to: Throne of the Dead Three)
Throne of the Dead Three — Reveal the top ten cards of your library. Put a creature card from among them onto the battlefield with three +1/+1 counters on it. It gains hexproof until your next turn. Then shuffle.
The Initiative
Whenever one or more creatures a player controls deal combat damage to you, that player takes the initiative.
Whenever you take the initiative and at the beginning of your upkeep, venture into Undercity.`

const LOST_MINE_OF_PHANDELVER_ORACLE_TEXT = `Cave Entrance — Scry 1. (Leads to: Goblin Lair, Mine Tunnels)
Goblin Lair — Create a 1/1 red Goblin creature token. (Leads to: Storeroom, Dark Pool)
Mine Tunnels — Create a Treasure token. (Leads to: Dark Pool, Fungi Cavern)
Storeroom — Put a +1/+1 counter on target creature. (Leads to: Temple of Dumathoin)
Dark Pool — Each opponent loses 1 life and you gain 1 life. (Leads to: Temple of Dumathoin)
Fungi Cavern — Target creature gets -4/-0 until your next turn. (Leads to: Temple of Dumathoin)
Temple of Dumathoin — Draw a card.`

const DUNGEON_OF_THE_MAD_MAGE_ORACLE_TEXT = `Yawning Portal — You gain 1 life. (Leads to: Dungeon Level)
Dungeon Level — Scry 1. (Leads to: Goblin Bazaar, Twisted Caverns)
Goblin Bazaar — Create a Treasure token. (Leads to: Lost Level)
Twisted Caverns — Target creature can't attack until your next turn. (Leads to: Lost Level)
Lost Level — Scry 2. (Leads to: Runestone Caverns, Muiral's Graveyard)
Runestone Caverns — Exile the top two cards of your library. You may play them. (Leads to: Deep Mines)
Muiral's Graveyard — Create two 1/1 black Skeleton creature tokens. (Leads to: Deep Mines)
Deep Mines — Scry 3. (Leads to: Mad Wizard's Lair)
Mad Wizard's Lair — Draw three cards and reveal them. You may cast one of them without paying its mana cost.`

const TOMB_OF_ANNIHILATION_ORACLE_TEXT = `Trapped Entry — Each player loses 1 life. (Leads to: Veils of Fear, Oubliette)
Veils of Fear — Each player loses 2 life unless they discard a card. (Leads to: Sandfall Cell)
Sandfall Cell — Each player loses 2 life unless they sacrifice a creature, artifact, or land of their choice. (Leads to: Cradle of the Death God)
Oubliette — Discard a card and sacrifice a creature, an artifact, and a land. (Leads to: Cradle of the Death God)
Cradle of the Death God — Create The Atropal, a legendary 4/4 black God Horror creature token with deathtouch.`

const TREASURE_SYSTEM_TOKEN: DungeonTokenSpec = {
  id: 'system-treasure-token',
  name: 'Treasure',
  type_line: 'Token Artifact — Treasure',
  scryfall_uri: 'local:Treasure token',
  colors: [],
  keywords: [],
  oracle_text: '{T}, Sacrifice this token: Add one mana of any color.',
}

const STANDARD_DUNGEON_SPECS: Record<string, { slug: string; oracle_text: string; tokens: DungeonTokenSpec[] }> = {
  'Lost Mine of Phandelver': {
    slug: 'lost-mine-of-phandelver',
    oracle_text: LOST_MINE_OF_PHANDELVER_ORACLE_TEXT,
    tokens: [
      TREASURE_SYSTEM_TOKEN,
      {
        id: 'system-goblin-token',
        name: 'Goblin',
        type_line: 'Token Creature — Goblin',
        scryfall_uri: 'local:Goblin token',
        power: '1',
        toughness: '1',
        colors: ['R'],
        keywords: [],
      },
    ],
  },
  'Dungeon of the Mad Mage': {
    slug: 'dungeon-of-the-mad-mage',
    oracle_text: DUNGEON_OF_THE_MAD_MAGE_ORACLE_TEXT,
    tokens: [
      TREASURE_SYSTEM_TOKEN,
      {
        id: 'system-skeleton-1-1-token',
        name: 'Skeleton',
        type_line: 'Token Creature — Skeleton',
        scryfall_uri: 'local:Skeleton token',
        power: '1',
        toughness: '1',
        colors: ['B'],
        keywords: [],
      },
    ],
  },
  'Tomb of Annihilation': {
    slug: 'tomb-of-annihilation',
    oracle_text: TOMB_OF_ANNIHILATION_ORACLE_TEXT,
    tokens: [
      {
        id: 'system-the-atropal-token',
        name: 'The Atropal',
        type_line: 'Token Legendary Creature — God Horror',
        scryfall_uri: 'local:The Atropal token',
        power: '4',
        toughness: '4',
        colors: ['B'],
        keywords: ['Deathtouch'],
      },
    ],
  },
}

export const STANDARD_DUNGEONS: string[] = Object.keys(STANDARD_DUNGEON_SPECS)

export function createStandardDungeonCard(seatId: number, dungeonName = 'Lost Mine of Phandelver') {
  if (!Number.isSafeInteger(seatId)) throw new TypeError('A valid seat is required for a Dungeon.')
  const name = STANDARD_DUNGEON_SPECS[dungeonName] ? dungeonName : 'Lost Mine of Phandelver'
  const spec = STANDARD_DUNGEON_SPECS[name]
  return {
    id: `system-dungeon-${spec.slug}-${seatId}`,
    ownerSeatId: seatId,
    name,
    type_line: 'Dungeon' as const,
    scryfall_uri: `local:${name}`,
    imageUrl: '' as const,
    colors: [] as string[],
    keywords: [] as string[],
    oracle_text: spec.oracle_text,
    tokens: spec.tokens.map((token) => ({ ...token })),
    isSystemDungeon: true as const,
    dungeonCompleted: false as const,
  }
}

export function isDungeonCard(typeLine: unknown): boolean {
  return typeof typeLine === 'string'
    && typeLine.split('—')[0].trim().toLocaleLowerCase('en') === 'dungeon'
}

export function createUndercityDungeonCard(seatId: number) {
  if (!Number.isSafeInteger(seatId)) throw new TypeError('A valid seat is required for Undercity.')
  return {
    id: `system-undercity-${seatId}`,
    ownerSeatId: seatId,
    name: 'Undercity' as const,
    type_line: 'Dungeon — Undercity' as const,
    scryfall_uri: 'local:Undercity' as const,
    imageUrl: '' as const,
    colors: [] as string[],
    keywords: [] as string[],
    oracle_text: UNDERCITY_ORACLE_TEXT,
    tokens: [
      {
        id: 'system-treasure-token',
        name: 'Treasure',
        type_line: 'Token Artifact — Treasure',
        scryfall_uri: 'local:Treasure token',
        colors: [],
        keywords: [],
        oracle_text: '{T}, Sacrifice this token: Add one mana of any color.',
      },
      {
        id: 'system-skeleton-token',
        name: 'Skeleton',
        type_line: 'Token Creature — Skeleton',
        scryfall_uri: 'local:Skeleton token',
        power: '4',
        toughness: '1',
        colors: ['B'],
        keywords: ['Menace'],
      },
    ],
    isSystemDungeon: true as const,
    dungeonCompleted: false as const,
  }
}

export function getDungeonRooms(oracleText?: string): DungeonRoom[] {
  const rooms: DungeonRoom[] = (oracleText ?? '').split(/\r?\n/).flatMap((line) => {
    const separator = line.indexOf(' — ')
    if (separator < 1) return []
    const name = line.slice(0, separator).trim()
    let text = line.slice(separator + 3).trim()
    const route = text.match(/\s+\(Leads to: ([^)]+)\)$/)
    const leadsTo = route?.[1].split(',').map((destination) => destination.trim()) ?? []
    if (route) text = text.slice(0, route.index).trim()
    return name && text ? [{ name, text, leadsTo, depth: Number.POSITIVE_INFINITY }] : []
  })
  if (rooms.length === 0) return rooms

  const explicitRoutes = rooms.some((room) => room.leadsTo.length > 0)
  const roomIndexes = new Map(rooms.map((room, index) => [
    room.name.toLocaleLowerCase('en'),
    index,
  ]))
  const pending = [0]
  rooms[0].depth = 0
  for (let cursor = 0; cursor < pending.length; cursor += 1) {
    const currentIndex = pending[cursor]
    const current = rooms[currentIndex]
    const nextRooms = current.leadsTo.length
      ? current.leadsTo.flatMap((name) => {
        const index = roomIndexes.get(name.toLocaleLowerCase('en'))
        return index === undefined ? [] : [index]
      })
      : !explicitRoutes && currentIndex + 1 < rooms.length ? [currentIndex + 1] : []
    for (const nextIndex of nextRooms) {
      if (rooms[nextIndex].depth <= current.depth + 1) continue
      rooms[nextIndex].depth = current.depth + 1
      pending.push(nextIndex)
    }
  }
  return rooms.map((room, index) => Number.isFinite(room.depth)
    ? room
    : { ...room, depth: index })
}

// The rooms a venture can move to next from a room.
export function getDungeonNextRoomIndexes(rooms: readonly DungeonRoom[], roomIndex: number): number[] {
  const room = rooms[roomIndex]
  if (!room) return []
  const roomIndexes = new Map(rooms.map((item, index) => [
    item.name.toLocaleLowerCase('en'),
    index,
  ]))
  if (room.leadsTo.length > 0) {
    return room.leadsTo.flatMap((name) => {
      const index = roomIndexes.get(name.toLocaleLowerCase('en'))
      return index === undefined ? [] : [index]
    })
  }
  return !rooms.some((item) => item.leadsTo.length > 0)
    && roomIndex + 1 < rooms.length
    ? [roomIndex + 1]
    : []
}

export type DungeonCardLike = {
  id: string
  name: string
  type_line?: string
  oracle_text?: string
  dungeonCompleted?: boolean
  dungeonRoom?: number | null
}

export type DungeonVentureCandidate = {
  id: string
  name: string
  seatId: number
}

export type DungeonVenturePlan<TCard extends DungeonCardLike = DungeonCardLike> =
  | { error: string }
  | { choiceMode: 'dungeon'; candidateCards: DungeonVentureCandidate[] }
  | { choiceMode: 'room'; dungeonCardId: string; candidateCards: DungeonVentureCandidate[] }
  | { completeDungeon: TCard }
  | { dungeon: TCard; roomIndex: number; completed: boolean }

// What a venture does for this player: a choice of Dungeon or room, or the
// Dungeon and room it moves to (or the Dungeon it completes), or an error.
export function planDungeonVenture<TCard extends DungeonCardLike = DungeonCardLike>(
  seat: { id: number; battlefieldCards?: readonly TCard[] } | null | undefined,
  instruction: { dungeonCardId?: string; roomIndex?: number },
): DungeonVenturePlan<TCard> {
  const seatId = seat?.id ?? 0
  const dungeons = (seat?.battlefieldCards ?? [])
    .filter((card) => isDungeonCard(card.type_line))
  const activeDungeons = dungeons.filter((card) =>
    card.dungeonCompleted !== true && typeof card.dungeonRoom === 'number' && Number.isSafeInteger(card.dungeonRoom))
  let dungeon: TCard | null | undefined = typeof instruction.dungeonCardId === 'string'
    ? dungeons.find((card) => card.id === instruction.dungeonCardId)
    : null
  if (instruction.dungeonCardId && !dungeon) {
    return { error: 'The selected Dungeon is no longer on your battlefield.' }
  }
  if (!dungeon && activeDungeons.length > 1) {
    return {
      choiceMode: 'dungeon',
      candidateCards: activeDungeons.map((card) => ({
        id: card.id,
        name: card.name,
        seatId,
      })),
    }
  }
  if (!dungeon && activeDungeons.length === 1) dungeon = activeDungeons[0]
  if (!dungeon) {
    if (dungeons.length === 0) {
      return { error: 'Add a Dungeon to your battlefield before venturing into it.' }
    }
    if (dungeons.length > 1) {
      return {
        choiceMode: 'dungeon',
        candidateCards: dungeons.map((card) => ({
          id: card.id,
          name: card.name,
          seatId,
        })),
      }
    }
    dungeon = dungeons[0]
  }

  const rooms = getDungeonRooms(dungeon.oracle_text)
  if (rooms.length === 0) return { error: 'That Dungeon has no readable rooms.' }
  const currentRoomIndex = dungeon.dungeonRoom
  const startsDungeon = dungeon.dungeonCompleted === true
    || typeof currentRoomIndex !== 'number'
    || !Number.isSafeInteger(currentRoomIndex)
  if (startsDungeon) {
    const roomIndex = instruction.roomIndex ?? 0
    if (roomIndex !== 0) return { error: 'A new Dungeon must begin in its first room.' }
    return {
      dungeon,
      roomIndex,
      completed: getDungeonNextRoomIndexes(rooms, roomIndex).length === 0,
    }
  }
  if (!rooms[currentRoomIndex]) return { error: 'The active Dungeon room is invalid.' }
  const nextRoomIndexes = getDungeonNextRoomIndexes(rooms, currentRoomIndex)
  if (nextRoomIndexes.length === 0) return { completeDungeon: dungeon }
  if (instruction.roomIndex !== undefined) {
    if (!nextRoomIndexes.includes(instruction.roomIndex)) {
      return { error: 'That room is not a valid next room in this Dungeon.' }
    }
    return {
      dungeon,
      roomIndex: instruction.roomIndex,
      completed: getDungeonNextRoomIndexes(rooms, instruction.roomIndex).length === 0,
    }
  }
  if (nextRoomIndexes.length > 1) {
    return {
      choiceMode: 'room',
      dungeonCardId: dungeon.id,
      candidateCards: nextRoomIndexes.map((index) => ({
        id: String(index),
        name: `Room ${index + 1}: ${rooms[index].name}`,
        seatId,
      })),
    }
  }
  const roomIndex = nextRoomIndexes[0]
  return {
    dungeon,
    roomIndex,
    completed: getDungeonNextRoomIndexes(rooms, roomIndex).length === 0,
  }
}
