// P6.1C: CR 103.6 pregame actions (opening-hand battlefield entry, Gemstone Caverns luck-counter
// entry, opening-hand reveal delayed triggers, and commander pregame color choice) plus static
// rule flag support for Leyline of Mutation ({W}{U}{B}{R}{G} alternative cost).
import { validateProgram } from '../interpreter.mjs'

const REVEAL_TRIGGERS = new Set([
  'firstUpkeep',
  'yourFirstUpkeep',
  'yourFirstMainPhase',
  'eachOpponentFirstSpell',
])

function pregameActionError(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected a pregame action object'
  const { kind, ...rest } = value
  if (kind === 'beginOnBattlefield' || kind === 'beginOnBattlefieldWithLuckCounter' || kind === 'commanderChooseColor' || kind === 'circleTwoColors') {
    return Object.keys(rest).length === 0 ? null : `unexpected fields on ${kind} pregame action`
  }
  if (kind === 'revealFromOpeningHand') {
    const { trigger, label, program, ...extra } = rest
    if (Object.keys(extra).length > 0) return 'unexpected fields on revealFromOpeningHand pregame action'
    if (!REVEAL_TRIGGERS.has(trigger)) return `expected trigger in ${[...REVEAL_TRIGGERS].join(' | ')}`
    if (typeof label !== 'string' || !label.trim() || label.length > 200) return 'expected non-empty label (<=200 chars)'
    if (!Array.isArray(program) || program.length === 0) return 'expected non-empty program'
    return validateProgram(program)
  }
  return 'expected beginOnBattlefield | beginOnBattlefieldWithLuckCounter | revealFromOpeningHand | commanderChooseColor'
}

const boolTrue = (value) => (value === true ? null : 'expected true')

export default {
  static: {
    pregameAction: pregameActionError,
    allowsAlternativeCostOfWubrg: boolTrue,
    // Player-rule, choice, game-loss, and miscellaneous statics (P6.4F).
    exileNonCastNontokenCreatures: boolTrue,
    opponentsCantCauseSacrifice: boolTrue,
    corneredMarketLock: boolTrue,
    shapeshifterPt: boolTrue,
    exquisiteArchangelGameLoss: boolTrue,
    opponentLifeLossDoubleYourTurn: boolTrue,
    enchantedPlayerLifeLossDouble: boolTrue,
    unownedCreaturesCantBeSacrificed: boolTrue,
    flyingCreaturesCantActivateTapAbilities: boolTrue,
    leaderSuperGeniusConniveDraw: boolTrue,
  },
  triggers: [
    'wildPairCreatureEnters',
    'kodamaOtherPermanentEnters',
    'twilightDivinerGraveyardEnterBatch',
    'yourSagaFinalChapterResolves',
    'youPlayCardMatchingLinkedExile',
    'youActivateNonManaAbilityPayingLife',
    'youCastConvokeSpell',
    'yourPermanentWithCountersLeavesBattlefield',
    'youPutCountersOnCreature',
    'yourCreaturesBecomeTappedBatch',
    'selfReachesFourthPlanCounter',
    'youAttackWithOpponentOwnedCreature',
  ],
}
