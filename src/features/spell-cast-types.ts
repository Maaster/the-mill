// Shared types and zone constants for the spell-casting feature modules.
// Kept dependency-free of sibling spell-cast-*.ts modules to prevent circular imports.

import type { CastCostPart, KeywordManaCosts, SeatSnapshot, TurnState } from '../models.ts'
import type { PromptDialog } from '../ui/prompt-dialog.ts'
import type { TargetGalleryPreview } from '../ui/target-gallery.ts'
import type { SeatDisplayNameFn } from './action-declaration-pipeline.ts'
import type { TargetGroupValue } from './target-group-prompt.ts'

export type SpellSourceZone =
  | 'hand' | 'commander' | 'exile' | 'graveyard' | 'graveyardPermission'
  | 'whispersteelDagger' | 'aftermath' | 'escape' | 'jumpStart' | 'retrace'
  | 'harmonize' | 'beamMeUp' | 'disturb' | 'madness' | 'cascade' | 'discover'
  | 'foretell' | 'warp' | 'landImpulse' | 'ubaMask' | 'airbend' | 'tabletDiscovery'
  | 'mayhem' | 'libraryTop' | 'effect' | 'sideboard'

export const ALT_COST_CLIENT_ZONES = new Set<SpellSourceZone>([
  'hand', 'commander', 'libraryTop', 'graveyard', 'graveyardPermission',
  'exile', 'landImpulse', 'ubaMask', 'tabletDiscovery', 'whispersteelDagger', 'effect', 'sideboard',
])

export const MODAL_BACK_FACE_CLIENT_ZONES = new Set<SpellSourceZone>([
  'hand', 'commander', 'effect', 'landImpulse', 'ubaMask', 'airbend',
])

export type ModeTarget = {
  stackObjectId?: string
  targetCardId?: string
  targetSeatId?: number
  targetCardIds?: string[]
  targetGroups?: TargetGroupValue[]
}

// Indentation preserved for tests/p5-rv-03.test.ts (RV44 cast-request option check).
  export type SpellCastOptions = {
    sourceZone: SpellSourceZone
    costs?: { additionalChoice?: number; alternative?: number; optional?: string[]; lifeCosts?: string[]; payments: { cardIds: string[]; seatId?: number }[] }
    // RV44: the permanent whose alternative cost is paid, or false for none of them.
    useFreeCastStatic?: string | false
    darksteelMonolithFreeCast?: boolean
    fistOfSunsAlternativeCost?: boolean
    roomDoorIndex?: number
    adventureFaceIndex?: number
    splitFaceIndex?: number
    modalBackFace?: boolean
    kicker?: boolean
    replicateCount?: number
    multikickerCount?: number
    offspring?: boolean
    squadCount?: number
    bestow?: boolean
    assistPayments?: { seatId: number; amount: number }[]
    mutate?: boolean
    mutateTop?: boolean
    spliceCardIds?: string[]
    prototype?: boolean
    morph?: boolean
    moreThanMeetsTheEye?: boolean
    disguise?: boolean
    overload?: boolean
    xValue?: number
    giftPromised?: boolean
    giftTargetSeatId?: number
    evoke?: boolean
    blitz?: boolean
    dash?: boolean
    spectacle?: boolean
    surge?: boolean
    freerunning?: boolean
    prowl?: boolean
    sneak?: boolean
    // ED6: the unblocked attacker returned for Sneak.
    sneakReturnCardId?: string
    readAheadChapter?: number
    entwine?: boolean
    fuse?: boolean
    cleave?: boolean
    modeIndexes?: number[]
    modeTargets?: Record<number, ModeTarget | ModeTarget[]>
    teamworkCardIds?: string[]
    buyback?: boolean
    emergeSacrificeCardId?: string
    bargainSacrificeCardId?: string
    offeringSacrificeCardId?: string
    convokeCardIds?: string[]
    delveCardIds?: string[]
    improviseCardIds?: string[]
    escapeCardIds?: string[]
    escapeCostChoice?: 'printed' | 'confessionDial' | 'grimCaptain'
    discardCardId?: string
    awaken?: boolean
    // ED2: the Awaken land of a spell with targets of its own.
    awakenTargetCardId?: string
    // ED3: the creature tapped to reduce a Harmonize cost.
    harmonizeTapCardId?: string
    // TRK (CR 702.196): the creature returned to its owner's hand for Beam me up.
    beamMeUpReturnCardId?: string
    casualtySacrificeCardId?: string
    conspireCardIds?: string[]
    warp?: boolean
    impending?: boolean
    webSlinging?: boolean
    phyrexianLifePayments?: Partial<Record<'white' | 'blue' | 'black' | 'red' | 'green', number>>
    hybridManaPayments?: string[]
    forgerFoundryExile?: boolean
    askTargetGroups?: boolean
  }

export type CastDialogShell = {
  dialog: HTMLDialogElement
  title: HTMLHeadingElement
  prompt: HTMLElement
  optionsContainer: HTMLDivElement
  targets: HTMLDivElement
  status: HTMLOutputElement
  closeButton: HTMLButtonElement
}

export type DynamicCastControls = {
  darksteelMonolith?: HTMLInputElement
  fistOfSuns?: HTMLInputElement
  kicker?: HTMLInputElement
  warp?: HTMLInputElement
  replicateCount?: HTMLInputElement
  multikickerCount?: HTMLInputElement
  offspring?: HTMLInputElement
  squadCount?: HTMLInputElement
  bestow?: HTMLInputElement
  assistPlayers?: HTMLDivElement
  mutate?: HTMLInputElement
  mutatePosition?: HTMLSelectElement
  spliceCards?: HTMLDivElement
  prototype?: HTMLInputElement
  morph?: HTMLInputElement
  moreThanMeetsTheEye?: HTMLInputElement
  disguise?: HTMLInputElement
  overload?: HTMLInputElement
  xValueOption?: HTMLLabelElement
  xValue?: HTMLInputElement
  gift?: HTMLInputElement
  giftRecipient?: HTMLSelectElement
  awaken?: HTMLInputElement
  awakenLand?: HTMLSelectElement
  harmonizeCreature?: HTMLSelectElement
  beamMeUpCreature?: HTMLSelectElement
  casualtyCreature?: HTMLSelectElement
  conspireCreatures?: HTMLDivElement
  evoke?: HTMLInputElement
  blitz?: HTMLInputElement
  dash?: HTMLInputElement
  spectacle?: HTMLInputElement
  surge?: HTMLInputElement
  freerunning?: HTMLInputElement
  prowl?: HTMLInputElement
  sneak?: HTMLInputElement
  sneakReturn?: HTMLSelectElement
  readAheadChapter?: HTMLSelectElement
  impending?: HTMLInputElement
  webSlinging?: HTMLInputElement
  hybridPayments?: HTMLDivElement
  phyrexianPayments?: HTMLDivElement
  entwine?: HTMLInputElement
  modes?: HTMLFieldSetElement
  modeOptions?: HTMLDivElement
  teamworkCreatures?: HTMLDivElement
  fuse?: HTMLInputElement
  cleave?: HTMLInputElement
  buyback?: HTMLInputElement
  emergeCreature?: HTMLSelectElement
  offeringCreature?: HTMLSelectElement
  bargainPermanent?: HTMLSelectElement
  additionalCosts?: HTMLFieldSetElement
  costAlternative?: HTMLDivElement
  costChoice?: HTMLDivElement
  costOptional?: HTMLDivElement
  costParts?: HTMLDivElement
  convokeCreatures?: HTMLDivElement
  delveCards?: HTMLDivElement
  improviseArtifacts?: HTMLDivElement
  escapeCards?: HTMLDivElement
  escapeCostChoice?: HTMLSelectElement
  discardCard?: HTMLSelectElement
}

export type SpellCastCostContext = {
  shell: CastDialogShell
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat: () => SeatSnapshot | undefined
  getSeatDisplayName: SeatDisplayNameFn
  getActiveCastSourceZone: () => SpellSourceZone
  setCostPartList: (parts: CastCostPart[]) => void
  getCostPartList: () => CastCostPart[]
  cardPreview?: TargetGalleryPreview
}

export type SpellCostFlags = {
  effectiveReplicateCost: KeywordManaCosts | undefined
  multikickerCost: KeywordManaCosts | undefined
  hasReplicateCost: boolean
  hasMultikickerCost: boolean
  hasWarpCost: boolean
  hasDarksteelMonolithFreeCast: boolean
  hasFistOfSunsAlternativeCost: boolean
  hasGrantedConvoke: boolean
  hasOptionalCosts: boolean
  hasGraveyardCostChoice: boolean
}

export type SpellCastTargets = {
  stackObjectId?: string
  targetCardId?: string
  secondTargetCardId?: string
  secondTargetSeatId?: number
  thirdTargetCardId?: string
  thirdTargetSeatId?: number
  targetSeatId?: number
  targetCardIds?: string[]
  targetSeatIds?: number[]
  divisions?: number[]
}

export type SpellTargetChoice = {
  label: string
  targets: SpellCastTargets
  mutate?: boolean
}

export type SpellTargetDeps = {
  shell: CastDialogShell
  controls: DynamicCastControls
  promptDialog: PromptDialog
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat: () => SeatSnapshot | undefined
  getSeatDisplayName: SeatDisplayNameFn
  showTableNotice: (message: string, state?: 'error' | 'success') => void
}
