// Shared client-server socket protocol and API response types.

import type { ManaColor } from './card-abilities.ts'
import type { LibrarySearchCard, ScryfallCard } from './cards.ts'
import type {
  AiDifficulty,
  AiPolicyId,
  InspectionResolution,
  PendingCascade,
  PendingDiscover,
  PendingMadness,
  PriorityPassTarget,
  RulesStackObject,
  SeatSnapshot,
  TableSnapshot,
  TurnState,
} from './game-state.ts'

export type { AiDifficulty, AiPolicyId }

export type TableStatus = 'active' | 'paused' | 'completed'

export type TableSeatSummary = {
  id: number
  occupied: boolean
  isAi: boolean
  aiDifficulty?: AiDifficulty | null
  playerName: string | null
  commanderName: string | null
  lifeTotal: number
  isEliminated: boolean
}

export type TableSummary = {
  id: string
  name: string
  status: TableStatus
  createdAt: string
  updatedAt: string
  pausedAt: string | null
  completedAt: string | null
  rulesEnabled: boolean
  planechaseEnabled: boolean
  turnNumber: number
  gameStarted: boolean
  gameOver: boolean
  winnerSeatId: number | null
  winnerName: string | null
  seats: TableSeatSummary[]
}

export type CreateTablePayload = {
  id?: string
  name?: string
  rulesEnabled?: boolean
  planechaseEnabled?: boolean
}

export type JoinTablePayload = {
  tableId: string
}

export type TableSyncPayload = TableSnapshot & {
  stateSeq: number
  tableId?: string
  tableMeta?: TableSummary
}

export type GameLogEntry = {
  id: string
  message: string
  kind: 'life' | 'card'
  timestamp: number
  turnNumber: number
}

export type ZoneViewerEntry = {
  viewerSeatId: number
  targetSeatId: number
  zone: 'library' | 'graveyard' | 'exile'
}

export type JudgeScope = 'private' | 'public'

export type JudgeCitation = {
  id: string
  text: string
}

export type JudgeEntry = {
  id: string
  scope: JudgeScope
  seatId: number | null
  askedByName: string
  question: string
  focusCardId?: string
  focusCardName?: string | null
  answer: string
  citations: JudgeCitation[]
  toolsUsed: string[]
  mode: 'llm' | 'diagnostics-only'
  timestamp: string
}

export type JudgeStatus = {
  configured: boolean
  mode: 'llm' | 'diagnostics-only'
  model: string | null
  compRulesAvailable?: boolean
}

export type JudgeFocusTarget = {
  cardId?: string
  stackObjectId?: string
  name: string
  isHiddenZone?: boolean
}

export type JudgeAskPayload = {
  question: string
  scope: JudgeScope
  focusCardId?: string
  focusStackObjectId?: string
}

export type JudgeAskResponse = {
  ok: boolean
  error?: string
  scope?: JudgeScope
  entry?: JudgeEntry
  answer?: string
  citations?: JudgeCitation[]
  toolsUsed?: string[]
  mode?: 'llm' | 'diagnostics-only'
}

export type CardImageSyncStatus = {
  enabled: boolean
  catalogReady?: boolean
  cachedCount: number
  totalCatalogImages: number | null
  syncing: boolean
  cancelled: boolean
  reason?: string
  setCodes: string[]
  total: number
  processed: number
  downloaded: number
  skipped: number
  failed: number
  bytesDownloaded: number
  lastError: string | null
}

export type ServerVersionPayload = {
  backendVersion?: string
  testMode?: boolean
}

export type CardCatalogProgressPayload = {
  cardCount: number
}

export type CardCatalogCompletePayload = {
  cardCount: number
  addedCardCount?: number
  updatedImageCardCount?: number
  autoSyncingImages?: boolean
  updatedAt?: string | null
  imageSyncStarted?: boolean
}

export type ResetBoardVoteRequestedPayload = {
  voteId: string
  initiatorSeatId: number
  initiatorName: string
  approvedCount: number
  requiredCount: number
}

export type ResetBoardVoteResolvedPayload = {
  voteId: string
  approved: boolean
  declinedBySeatId?: number
  declinedByName?: string
}

export type CardCatalogFailedPayload = {
  error: string
}

export type ScryfallCollectionResponse = {
  data: ScryfallCard[]
  not_found: { name?: string; set?: string; collectorNumber?: string; collector_number?: string }[]
  results?: Array<ScryfallCard | null>
}

export type TargetGroupChoice = {
  index: number
  total: number
  listKey?: 'cardIds' | 'seatIds' | 'stackObjectIds'
  min: number
  max: number
  // "N damage divided as you choose among ...": the amount to divide when more than one is chosen.
  divideAmount?: number
  candidates: { value: { cardId?: string; seatId?: number; stackObjectId?: string }; name: string; seatId: number }[]
  modeIndex?: number
  modeLabel?: string
}

export type AttackSacrificeChoice = {
  options: { id: string; name: string }[]
  chosenCardIds: string[]
}

export type CombatResultSummary = {
  lifeChanges: { seatId: number; delta: number }[]
  destroyedCards: { seatId: number; name: string; isToken: boolean }[]
  eliminatedSeatIds: number[]
  gameOver: boolean
  winnerSeatId: number | null
  turnEnded?: boolean
}

export type StackResolutionSummary = {
  label: string
  queuedTriggerCount: number
  events: { type: string }[]
}

export type SpecialActionKind =
  | 'leonin-arbiter'
  | 'circling-vultures'
  | 'quenchable-fire'
  | 'guardian-angel'
  | 'camouflage'

export type TakeSpecialActionPayload =
  | { kind: 'leonin-arbiter'; cardId?: string; arbiterCardId?: string }
  | { kind: 'circling-vultures'; cardId: string }
  | { kind: 'quenchable-fire'; entryId?: string }
  | { kind: 'guardian-angel'; actionId?: string }
  | { kind: 'camouflage'; piles: string[][] }

export type ServerResponse = {
  ok: boolean
  error?: string
  kind?: SpecialActionKind
  neededManaCost?: Partial<Record<ManaColor | 'generic' | 'snow', number>>
  manaShortfall?: Partial<Record<ManaColor | 'generic' | 'snow', number>>
  usableRestrictedMana?: Partial<Record<ManaColor, number>>
  applicableSpellRestrictions?: string[]
  preventedAmount?: number
  actionId?: string
  assigned?: Array<{ cardId: string; attackerId: string; seatId: number }>
  order?: string[]
  allowAnyColor?: boolean
  allowAnyType?: boolean
  lockedIn?: boolean
  allLockedIn?: boolean
  turnStarted?: boolean
  // The next target group of the spell being cast; the chosen values go into `targetGroups` of the cast request.
  targetGroupChoice?: TargetGroupChoice
  // The attack needs a permanent sacrificed ("can't attack unless you sacrifice a land"): what can be chosen next.
  attackSacrificeChoice?: AttackSacrificeChoice
  warning?: string
  tappedCreatureName?: string
  combatResult?: CombatResultSummary
  stackResolution?: StackResolutionSummary
  stackObject?: Pick<RulesStackObject, 'id' | 'kind' | 'label'>
  queuedTriggerCount?: number
  playerName?: string | null
  playerId?: string | null
  autoPassEnabled?: boolean
  priorityPassTarget?: PriorityPassTarget | null
  decklist?: string
  deckName?: string
  savedDeckId?: string
  resumeToken?: string
  mode?: 'scry' | 'surveil'
  found?: boolean
  moreChoices?: boolean
  exiledCount?: number
  pendingDiscover?: PendingDiscover
  pendingCascade?: PendingCascade
  pendingMadness?: PendingMadness
  pendingReplacementOrder?: boolean
  pendingKeywordChoice?: boolean
  face?: 'planeswalk' | 'chaos' | 'blank' | string
  waitingForChoice?: boolean
  destination?: 'hand' | 'battlefield' | 'graveyard' | 'library' | 'exile'
  cardName?: string
  cardId?: string
  ability?: string
  faceUp?: boolean
  counteredCardName?: string
  manaColor?: ManaColor
  manaColors?: ManaColor[]
  pendingPayment?: boolean
  paid?: boolean
  manaProduced?: boolean
  sourceCardName?: string
  lifePaid?: number
  lifeGained?: number
  damageAmount?: number
  revealedCardName?: string
  entersTapped?: boolean
  imageUrl?: string
  cards?: LibrarySearchCard[]
  votePending?: boolean
  voteId?: string
  approved?: boolean
}

export type SocketAck<TResponse = ServerResponse> = (response: TResponse) => void

export interface ServerToClientEvents {
  'tables-list-updated': (tables: TableSummary[]) => void
  'table-meta': (meta: TableSummary) => void
  'table-deleted': (payload: { tableId: string }) => void
  'table-notice': (payload: { message: string; state?: 'error' | 'success' }) => void
  'server-version': (payload: ServerVersionPayload) => void
  'table-sync': (payload: TableSyncPayload) => void
  'table-state': (seats: SeatSnapshot[]) => void
  'turn-state': (state: TurnState) => void
  'game-log-history': (entries: GameLogEntry[]) => void
  'game-log-entry': (entry: GameLogEntry) => void
  'game-log-cleared': () => void
  'judge-status': (status: JudgeStatus) => void
  'judge-public-history': (entries: JudgeEntry[]) => void
  'judge-public-message': (entry: JudgeEntry) => void
  'judge-public-cleared': () => void
  'zone-viewers': (viewers: ZoneViewerEntry[]) => void
  'board-reset': () => void
  'reset-board-vote-requested': (payload: ResetBoardVoteRequestedPayload) => void
  'reset-board-vote-resolved': (payload: ResetBoardVoteResolvedPayload) => void
  'card-catalog-progress': (payload: CardCatalogProgressPayload) => void
  'card-catalog-complete': (payload: CardCatalogCompletePayload) => void
  'card-catalog-failed': (payload: CardCatalogFailedPayload) => void
  'card-images-progress': (status: CardImageSyncStatus) => void
  'card-images-complete': (status: CardImageSyncStatus) => void
  'card-images-failed': (payload: CardCatalogFailedPayload) => void
}

export interface ClientToServerEvents {
  'list-tables': (acknowledge: SocketAck<ServerResponse & { tables?: TableSummary[] }>) => void
  'create-table': (payload: CreateTablePayload, acknowledge: SocketAck<ServerResponse & { table?: TableSummary }>) => void
  'delete-table': (payload: { tableId: string }, acknowledge: SocketAck<ServerResponse & { tableId?: string }>) => void
  'join-table': (payload: JoinTablePayload | string, acknowledge: SocketAck<ServerResponse & { table?: TableSummary }>) => void
  'leave-table': (acknowledge?: SocketAck) => void
  'pause-table': (payload: { tableId?: string }, acknowledge: SocketAck<ServerResponse & { table?: TableSummary }>) => void
  'resume-table': (payload: { tableId?: string }, acknowledge: SocketAck<ServerResponse & { table?: TableSummary }>) => void
  'complete-table': (payload: { tableId?: string }, acknowledge: SocketAck<ServerResponse & { table?: TableSummary }>) => void
  'zone-view': (payload: { zone: 'library' | 'graveyard' | 'exile'; targetSeatId: number; active: boolean }) => void
  'ask-judge': (payload: JudgeAskPayload, acknowledge: SocketAck<JudgeAskResponse>) => void
  'clear-judge-chat': (payload: { scope: JudgeScope }, acknowledge: SocketAck) => void
  'claim-seat': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'set-player-name': (payload: { playerName: string }, acknowledge: SocketAck) => void
  'set-auto-pass': (payload: { enabled: boolean }, acknowledge: SocketAck) => void
  'set-priority-pass-target': (payload: { targetPhase: string | null }, acknowledge: SocketAck) => void
  'resume-seat': (resumeToken: string, acknowledge: SocketAck) => void
  'leave-seat': (acknowledge: SocketAck) => void
  'import-card-catalog': (payload: { replaceExisting?: boolean }, acknowledge: SocketAck) => void
  'sync-card-images': (payload: { setCodes?: string[] }, acknowledge: SocketAck) => void
  'cancel-card-images-sync': (acknowledge: SocketAck) => void
  'fetch-moxfield-deck': (payload: { url: string }, acknowledge: SocketAck) => void
  'fetch-archidekt-deck': (payload: { url: string }, acknowledge: SocketAck) => void
  'import-deck': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'update-sideboard': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'add-ai-seat': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'remove-ai-seat': (payload: { seatId: number }, acknowledge: SocketAck) => void
  'reset-board': (acknowledge: SocketAck) => void
  'respond-reset-board-vote': (payload: { voteId: string; approve: boolean }, acknowledge: SocketAck) => void
  'start-game': (...args: [SocketAck] | [Record<string, unknown>, SocketAck]) => void
  'end-turn': (acknowledge: SocketAck) => void
  'toggle-combat-rules': (enabled: boolean, acknowledge: SocketAck) => void
  'toggle-planechase': (payload: { enabled: boolean; sharedDeck?: boolean }, acknowledge: SocketAck) => void
  'roll-planar-die': (acknowledge: SocketAck) => void
  'concede-subgame': (acknowledge: SocketAck) => void
  'advance-combat-step': (...args: [SocketAck] | [Record<string, unknown>, SocketAck]) => void
  'pass-priority': (acknowledge: SocketAck) => void
  'undo-last-action': (acknowledge: SocketAck<ServerResponse & { actionLabel?: string }>) => void
  'resolve-combat-damage': (acknowledge: SocketAck) => void
  'declare-attacker': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'declare-blocker': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'unassign-blocker': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'order-combat-blockers': (payload: { attackerId: string; blockerIds: string[] }, acknowledge: SocketAck) => void
  'tap-land-for-mana': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'activate-land-ability': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'play-land': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'cast-rule-spell': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'cast-companion': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'activate-keyword-ability': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'cycle-card': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'take-special-action': (payload: TakeSpecialActionPayload, acknowledge: SocketAck) => void
  'discard-card': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'resolve-keyword-choice': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'resolve-landcycling': (payload: { cardId?: string | null; declineSearch?: boolean }, acknowledge: SocketAck) => void
  'resolve-ward-payment': (pay: boolean, acknowledge: SocketAck) => void
  'resolve-madness': (choice: 'cast' | 'graveyard', acknowledge: SocketAck) => void
  'resolve-cascade': (choice: 'cast' | 'bottom', acknowledge: SocketAck) => void
  'resolve-discover': (choice: 'cast' | 'hand', acknowledge: SocketAck) => void
  'discover': (payload: { manaValue: number }, acknowledge: SocketAck) => void
  'cascade': (payload: { manaValue: number }, acknowledge: SocketAck) => void
  'adjust-life': (delta: number, acknowledge: SocketAck) => void
  'adjust-command-counter': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'adjust-mana-counter': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'adjust-commander-damage': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'adjust-plus-one-counters': (payload: { cardId: string; delta: number }, acknowledge: SocketAck) => void
  'adjust-card-number-counter': (payload: { cardId: string; delta: number }, acknowledge: SocketAck) => void
  'adjust-card-power-toughness': (payload: { cardId: string; stat: 'power' | 'toughness'; delta: number }, acknowledge: SocketAck) => void
  'toggle-card-counters': (cardId: string, acknowledge: SocketAck) => void
  'toggle-card-number-counter': (cardId: string, acknowledge: SocketAck) => void
  'toggle-card-power-toughness': (cardId: string, acknowledge: SocketAck) => void
  'denote-token': (cardId: string, acknowledge: SocketAck) => void
  'make-token-copy': (cardId: string, acknowledge: SocketAck) => void
  'transform-card': (cardId: string, acknowledge: SocketAck) => void
  'flip-card': (cardId: string, acknowledge: SocketAck) => void
  'rotate-card': (cardId: string, direction: number, acknowledge: SocketAck) => void
  'delete-card': (cardId: string, acknowledge: SocketAck) => void
  'create-token': (payload: { cardId: string; tokenIds: string[] }, acknowledge: SocketAck) => void
  'copy-card-to-battlefield': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'change-card-printing': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'play-card': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'reorder-hand': (cardIds: string[], acknowledge: SocketAck) => void
  'sort-hand-by-mana-value': (payload: { cmcById: { id: string; cmc: number }[] }, acknowledge: SocketAck) => void
  'move-card-to-hand': (payload: { id: string }, acknowledge: SocketAck) => void
  'move-sideboard-card': (payload: Record<string, string | number>, acknowledge: SocketAck) => void
  'move-card-to-battlefield': (payload: Record<string, string | number>, acknowledge: SocketAck) => void
  'move-card-to-command-zone': (payload: Record<string, string | number>, acknowledge: SocketAck) => void
  'move-card-to-graveyard': (payload: Record<string, string | number>, acknowledge: SocketAck) => void
  'move-card-to-library': (payload: Record<string, string | number>, acknowledge: SocketAck) => void
  'move-top-card-to-battlefield': (payload: Record<string, string | number>, acknowledge: SocketAck) => void
  'add-supplemental-card': (payload: Record<string, string | number>, acknowledge: SocketAck) => void
  'set-dungeon-room': (payload: Record<string, string | number>, acknowledge: SocketAck) => void
  'draw-card': (...args: [SocketAck] | [string, SocketAck]) => void
  'draw-bottom-card': (acknowledge: SocketAck) => void
  'draw-supplemental-card': (payload: { pile: 'attraction' | 'contraption' }, acknowledge: SocketAck) => void
  'search-library': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
  'shuffle-library': (acknowledge: SocketAck) => void
  'fetch-basic-land': (payload: { landType: string }, acknowledge: SocketAck) => void
  'mill-card': (acknowledge: SocketAck) => void
  'inspect-top-card': (mode: string, acknowledge: SocketAck) => void
  'inspect-one-more': (acknowledge: SocketAck) => void
  'resolve-inspection': (resolution: InspectionResolution, acknowledge: SocketAck) => void
  'mulligan': (acknowledge: SocketAck) => void
  'lock-in-opening-hand': (acknowledge: SocketAck) => void
  'serum-powder-mulligan': (acknowledge: SocketAck) => void
  'untap-battlefield': (acknowledge: SocketAck) => void
  'set-conspiracy-agenda': (payload: { cardId?: string; type: 'hidden' | 'double'; chosenNames: string[] }, acknowledge: SocketAck) => void
  'reveal-conspiracy-agenda': (payload: Record<string, unknown>, acknowledge: SocketAck) => void
}
