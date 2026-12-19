// B27: keyword and alternative-cost pieces of round 45 (Power-up, Entwine, Forecast, Gift, Ninjutsu, alternative costs).

const declaresTargets = (mode) => (mode?.instructions ?? []).some((instruction) => instruction?.type === 'effectProgram'
  && Array.isArray(instruction.targets) && instruction.targets.length > 0)

// Entwine (702.42) on a "choose one" spell whose modes each declare a target ("Tap target permanent." / "Untap target permanent."):
// paid, every mode is chosen and each has its own target, named as `choices.modeTargets[index]` (as with a mode count), each
// checked on its own as the spell resolves (608.2b).
export function entwinesModeTargets(definition, choices) {
  return choices?.entwine === true && !definition?.modeCount && Array.isArray(definition?.modes)
    && definition.modes.filter(declaresTargets).length >= 2
}

// "Entwine—Sacrifice three lands." (702.42a, a cost that isn't mana): the spell's optional cost `entwine` (its parts), with an
// entwine cost of {0}. Paying Entwine (`choices.entwine`) and paying that optional cost are the same choice, made either way.
export function withEntwineCostParts(definition, choices) {
  if (!choices || !(definition?.cost?.optional ?? []).some((cost) => cost.id === 'entwine')) return choices
  const optional = Array.isArray(choices.costs?.optional) ? choices.costs.optional : []
  if (choices.entwine !== true && !optional.includes('entwine')) return choices
  return { ...choices, entwine: true, costs: { ...(choices.costs ?? {}), optional: optional.includes('entwine') ? optional : [...optional, 'entwine'] } }
}

// ---- Power-up rules of permanents (a static's `keywordActionCostRule`, the rule definition's `keywordActionCostRules`):
//   { firstPowerUpFree: true } — "You may pay {0} rather than pay the power-up cost of the first power-up ability you activate during each
//     of your turns." (Advancing the Spirit; paying {0} is never worse, so it is applied, as Forge Anew's first equip).
//   { powerUpCostReduction: N } — "Power-up abilities of other creatures you control cost {N} less to activate." (Hulk, Gamma Goliath).
//   { powerUpAdditionalTime: true } — "Each power-up ability of permanents you control can be activated an additional time." (Wonder Man).
const POWER_UP_RULES = {
  firstPowerUpFree: (value) => value === true ? null : 'expected true',
  powerUpCostReduction: (value) => Number.isSafeInteger(value) && value >= 1 && value <= 20 ? null : 'expected 1-20',
  powerUpAdditionalTime: (value) => value === true ? null : 'expected true',
  // { grantNinjutsu: <mana cost> } — "Each creature card in your hand has ninjutsu {2}{U}{B}." (Satoru Umezawa).
  grantNinjutsu: (value) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0
    && Object.entries(value).every(([key, amount]) => ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless'].includes(key)
      && Number.isSafeInteger(amount) && amount >= 0 && amount <= 20) ? null : 'expected a mana cost',
  // { ninjutsuCostReduction: N } — "Ninjutsu abilities you activate cost {N} less to activate." (Silver-Fur Master).
  ninjutsuCostReduction: (value) => Number.isSafeInteger(value) && value >= 1 && value <= 20 ? null : 'expected 1-20',
  // A15: { exhaustCostReduction: N } — "Exhaust abilities of other permanents you control cost {N} less to activate." (Boom Scholar).
  exhaustCostReduction: (value) => Number.isSafeInteger(value) && value >= 1 && value <= 20 ? null : 'expected 1-20',
  // A15: { exhaustReuse: true } — "During your turn, as long as you haven't activated an exhaust ability this turn, you may activate
  // exhaust abilities as though they haven't been activated." (Elvish Refueler).
  exhaustReuse: (value) => value === true ? null : 'expected true',
}
export function keywordActionCostRuleError(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected an object'
  const keys = Object.keys(value)
  if (keys.length !== 1 || !Object.hasOwn(POWER_UP_RULES, keys[0])) return `expected one of ${Object.keys(POWER_UP_RULES).join(', ')}`
  return POWER_UP_RULES[keys[0]](value[keys[0]])
}

const yourRules = (seats, seatId, ruleOf, kind) => (seats.find((seat) => seat.id === seatId)?.battlefieldCards ?? [])
  .flatMap((permanent) => (ruleOf(permanent)?.keywordActionCostRules ?? []).filter((rule) => rule?.[kind] !== undefined).map((rule) => ({ rule, permanent })))

// Power-up abilities each player activated this turn (an enumerable Symbol key of turnState: kept across step changes, not in snapshots).
const POWER_UPS = Symbol.for('b27.powerUpsActivatedThisTurn')
export function powerUpsActivatedThisTurn(turnState, seatId) {
  const tracker = turnState[POWER_UPS]
  return tracker && tracker.turnNumber === turnState.turnNumber ? tracker.counts[seatId] ?? 0 : 0
}
function recordPowerUpActivated(turnState, seatId) {
  const tracker = turnState[POWER_UPS]?.turnNumber === turnState.turnNumber ? turnState[POWER_UPS] : { turnNumber: turnState.turnNumber, counts: {} }
  tracker.counts[seatId] = (tracker.counts[seatId] ?? 0) + 1
  turnState[POWER_UPS] = tracker
}

// The power-up cost after this player's rules: {N} less for another creature's, then {0} for the first during their own turn.
export function powerUpActivationCost(seats, turnState, actorSeatId, card, cost, ruleOf, isCreatureCard) {
  if (turnState.activeSeatId === actorSeatId && powerUpsActivatedThisTurn(turnState, actorSeatId) === 0
    && yourRules(seats, actorSeatId, ruleOf, 'firstPowerUpFree').length > 0) return { generic: 0 }
  const reduction = isCreatureCard ? yourRules(seats, actorSeatId, ruleOf, 'powerUpCostReduction')
    .filter(({ permanent }) => permanent.id !== card.id).reduce((total, { rule }) => total + rule.powerUpCostReduction, 0) : 0
  return reduction > 0 ? { ...cost, generic: Math.max(0, (cost.generic ?? 0) - reduction) } : cost
}

// Whether this permanent's power-up ability may be activated again: once, and one more time for each "additional time" rule.
// The extra uses are kept with the object they were made by (its battlefield exits), so a permanent that left and came back is new (400.7).
const extraUses = (card) => card.powerUpExtraUses?.exits === (card.battlefieldExits ?? 0) ? card.powerUpExtraUses.count : 0
export function powerUpAvailable(seats, actorSeatId, card, ruleOf, turnState = null) {
  if (turnState?.currentExtraTurnId
    && (turnState.playerEffects ?? []).some((e) => e?.kind === 'noPowerUpDuringExtraTurn' && e.extraTurnId === turnState.currentExtraTurnId)) {
    return false
  }
  return card.powerUpUsed !== true || extraUses(card) < yourRules(seats, actorSeatId, ruleOf, 'powerUpAdditionalTime').length
}
export function recordPowerUpUse(turnState, actorSeatId, card) {
  recordPowerUpActivated(turnState, actorSeatId)
  if (card.powerUpUsed === true) card.powerUpExtraUses = { exits: card.battlefieldExits ?? 0, count: extraUses(card) + 1 }
  card.powerUpUsed = true
}

// Ninjutsu a creature card in its owner's hand has from a permanent that player controls (the first such grant), or null.
export function grantedNinjutsu(seats, card, ruleOf) {
  const owner = (seats ?? []).find((seat) => (seat.handCards ?? []).some((item) => item.id === card?.id))
  if (!owner || !/\bCreature\b/.test(String(card.type_line ?? '').split('//', 1)[0])) return null
  const [grant] = yourRules(seats, owner.id, ruleOf, 'grantNinjutsu')
  return grant ? { keyword: 'Ninjutsu', sourceZone: 'hand', manaCost: { ...grant.rule.grantNinjutsu } } : null
}
// "Ninjutsu abilities you activate cost {1} less" (the generic part).
export function reducedNinjutsuCost(seats, actorSeatId, cost, ruleOf) {
  const reduction = yourRules(seats, actorSeatId, ruleOf, 'ninjutsuCostReduction').reduce((total, { rule }) => total + rule.ninjutsuCostReduction, 0)
  return reduction > 0 ? { ...cost, generic: Math.max(0, (cost.generic ?? 0) - reduction) } : cost
}

// ---- Exhaust rules of permanents (`keywordActionCostRules`).
// Exhaust abilities each player activated this turn (an enumerable Symbol key of turnState: kept across step changes, not in snapshots).
const EXHAUSTS = Symbol.for('a15.exhaustsActivatedThisTurn')
export function exhaustsActivatedThisTurn(turnState, seatId) {
  const tracker = turnState[EXHAUSTS]
  return tracker && tracker.turnNumber === turnState.turnNumber ? tracker.counts[seatId] ?? 0 : 0
}
export function recordExhaustActivated(turnState, seatId) {
  const tracker = turnState[EXHAUSTS]?.turnNumber === turnState.turnNumber ? turnState[EXHAUSTS] : { turnNumber: turnState.turnNumber, counts: {} }
  tracker.counts[seatId] = (tracker.counts[seatId] ?? 0) + 1
  turnState[EXHAUSTS] = tracker
}
// Whether an exhaust ability that was already activated may be activated again: during its activator's turn, before they activated an
// exhaust ability this turn, with an "exhaustReuse" rule of a permanent they control.
export function exhaustReusable(seats, turnState, actorSeatId, ruleOf) {
  return turnState.activeSeatId === actorSeatId && exhaustsActivatedThisTurn(turnState, actorSeatId) === 0
    && yourRules(seats, actorSeatId, ruleOf, 'exhaustReuse').length > 0
}
// "Exhaust abilities of other permanents you control cost {N} less" (the generic part).
export function reducedExhaustCost(seats, actorSeatId, card, cost, ruleOf) {
  const reduction = yourRules(seats, actorSeatId, ruleOf, 'exhaustCostReduction').filter(({ permanent }) => permanent.id !== card.id)
    .reduce((total, { rule }) => total + rule.exhaustCostReduction, 0)
  return reduction > 0 ? { ...cost, generic: Math.max(0, (cost.generic ?? 0) - reduction) } : cost
}
