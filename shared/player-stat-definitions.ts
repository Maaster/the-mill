// Single source of truth for counter-based player statistics.
// Adding a new simple stat here automatically wires:
//   - Per-game seat accumulation (`server/engine/player-stats.mjs`)
//   - Profile persistence, sanitization & backward compatibility (`server/table/player-profiles.mjs`)
//   - Shared TypeScript types (`shared/types/game-state.ts`)
//   - Player Statistics dialog UI (`src/features/player-stats-dialog.ts`)

export const PLAYER_STAT_GROUPS = [
  'DAMAGE',
  'LIFE',
  'BOARD',
  'SPELLS & CARDS',
  'MILL',
  'COUNTERSPELLS',
] as const

export type PlayerStatGroup = (typeof PLAYER_STAT_GROUPS)[number]

export const PLAYER_STAT_DEFINITIONS = [
  { profileKey: 'totalDamageDealt', gameKey: 'damageDealt', group: 'DAMAGE', label: 'Dealt' },
  { profileKey: 'combatDamageDealt', gameKey: 'combatDamageDealt', group: 'DAMAGE', label: 'Combat dealt' },
  { profileKey: 'totalDamageReceived', gameKey: 'damageReceived', group: 'DAMAGE', label: 'Received' },

  { profileKey: 'totalLifeGained', gameKey: 'lifeGained', group: 'LIFE', label: 'Gained' },
  { profileKey: 'totalLifeLost', gameKey: 'lifeLost', group: 'LIFE', label: 'Lost' },

  { profileKey: 'creaturesDestroyed', gameKey: 'creaturesDestroyed', group: 'BOARD', label: 'Creatures destroyed' },
  { profileKey: 'boardwipesPlayed', gameKey: 'boardwipesPlayed', group: 'BOARD', label: 'Boardwipes played' },
  { profileKey: 'tokensCreated', gameKey: 'tokensCreated', group: 'BOARD', label: 'Tokens created' },
  { profileKey: 'permanentsSacrificed', gameKey: 'permanentsSacrificed', group: 'BOARD', label: 'Sacrificed' },
  { profileKey: 'attacksDeclared', gameKey: 'attacksDeclared', group: 'BOARD', label: 'Attacks declared' },

  { profileKey: 'spellsCast', gameKey: 'spellsCast', group: 'SPELLS & CARDS', label: 'Spells cast' },
  { profileKey: 'commanderCasts', gameKey: 'commanderCasts', group: 'SPELLS & CARDS', label: 'Commander casts' },
  { profileKey: 'landsPlayed', gameKey: 'landsPlayed', group: 'SPELLS & CARDS', label: 'Lands played' },
  { profileKey: 'cardsDrawn', gameKey: 'cardsDrawn', group: 'SPELLS & CARDS', label: 'Cards drawn' },
  { profileKey: 'cardsDiscarded', gameKey: 'cardsDiscarded', group: 'SPELLS & CARDS', label: 'Cards discarded' },
  { profileKey: 'librariesSearched', gameKey: 'librariesSearched', group: 'SPELLS & CARDS', label: 'Tutors / searches' },

  { profileKey: 'cardsMilledSelf', gameKey: 'cardsMilledSelf', group: 'MILL', label: 'Milled self' },
  { profileKey: 'cardsMilledOpponents', gameKey: 'cardsMilledOpponents', group: 'MILL', label: 'Milled opponents' },

  { profileKey: 'spellsCountered', gameKey: 'spellsCountered', group: 'COUNTERSPELLS', label: 'Spells countered' },
  { profileKey: 'spellsHadCountered', gameKey: 'spellsHadCountered', group: 'COUNTERSPELLS', label: 'Had countered' },
] as const

export type PlayerStatDefinition = (typeof PLAYER_STAT_DEFINITIONS)[number]
export type PlayerStatProfileKey = PlayerStatDefinition['profileKey']
export type PlayerStatGameKey = PlayerStatDefinition['gameKey']
