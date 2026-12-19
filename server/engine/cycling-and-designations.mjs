// B20 (round 43): self-contained additive mechanics — cycling cost variants, monarch / dungeon / fight events.
//
// Cycling cost variants (702.29a): the cycling cost printed on the card when the catalog's `keywordCosts` can't carry it —
// a cost with two-color hybrid symbols ("Cycling {R/G}"), "Cycling—Pay N life." and "Cycling—Sacrifice a land.".
// `cyclingCostVariant(card)` returns null for any other cycling cost (the engine's existing generic/colored/X costs).

const COLOR = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }

export function cyclingCostVariant(card) {
  const text = String(card?.oracle_text ?? '')
  const life = /^Cycling—Pay (\d+) life\./m.exec(text)
  if (life) return { life: Number(life[1]) }
  const sacrifice = /^Cycling—Sacrifice an? (land|creature|artifact)\./m.exec(text)
  if (sacrifice) return { sacrifice: sacrifice[1][0].toUpperCase() + sacrifice[1].slice(1) }
  const mana = /^Cycling ((?:\{[^}]+\})+)/m.exec(text)
  if (!mana) return null
  const symbols = [...mana[1].matchAll(/\{([^}]+)\}/g)].map((match) => match[1].toUpperCase())
  if (!symbols.some((symbol) => /^[WUBRG]\/[WUBRG]$/.test(symbol))) return null
  const cost = { hybrid: [] }
  for (const symbol of symbols) {
    if (/^\d+$/.test(symbol)) cost.generic = (cost.generic ?? 0) + Number(symbol)
    else if (COLOR[symbol]) cost[COLOR[symbol]] = (cost[COLOR[symbol]] ?? 0) + 1
    else if (/^[WUBRG]\/[WUBRG]$/.test(symbol)) cost.hybrid.push(symbol.split('/').map((letter) => COLOR[letter]))
    else return null
  }
  return { mana: cost }
}

// "If you were the monarch as the turn began" (Knights of the Black Rose): the monarch as the turn began is kept, for the
// turn, under an enumerable Symbol key of turnState the first time the monarch changes during that turn (snapshot-safe;
// `{ ...turnState }` at each step keeps it). With no change this turn, the monarch as the turn began is the monarch.
const MONARCH_AT_TURN_START = Symbol('b20MonarchAtTurnStart')

export function noteMonarchChange(turnState) {
  if (!turnState || turnState[MONARCH_AT_TURN_START]?.turnNumber === turnState.turnNumber) return
  turnState[MONARCH_AT_TURN_START] = { turnNumber: turnState.turnNumber,
    seatId: Number.isSafeInteger(turnState.monarchSeatId) ? turnState.monarchSeatId : null }
}

// RV43: the player who becomes the monarch or takes the initiative as its holder leaves the game: the active player, or the next
// player in turn order when the active player is leaving too (725.4, 726.4).
export function designationHeirSeatId(seats, activeSeatId) {
  const start = Math.max(0, seats.findIndex((seat) => seat.id === activeSeatId))
  return seats.map((_seat, offset) => seats[(start + offset) % seats.length]).find((seat) => !seat.isEliminated && seat.occupied !== false)?.id ?? null
}

export function monarchAsTurnBegan(turnState) {
  const record = turnState?.[MONARCH_AT_TURN_START]
  return record?.turnNumber === turnState?.turnNumber ? record.seatId : turnState?.monarchSeatId ?? null
}

// "If you haven't completed <dungeon name>" (Acererak the Archlich): the names of the dungeons a player completed this game,
// kept on the seat (309.7).
export function noteCompletedDungeonName(seat, name) {
  if (!seat || typeof name !== 'string' || !name) return
  seat.completedDungeonNames = [...new Set([...(Array.isArray(seat.completedDungeonNames) ? seat.completedDungeonNames : []), name])].slice(0, 10)
}

export function hasCompletedDungeonNamed(seat, name) {
  return Array.isArray(seat?.completedDungeonNames) && seat.completedDungeonNames.includes(name)
}

// Cycling statics (a permanent's static `cycling` field, compiled to the rule definition's `cyclingRules`):
//   { grant: { players: 'you' | 'each', where, cost, search? } } — "Each land card in your hand has cycling {R}", "Each Sliver
//     card in each player's hand has slivercycling {3}" (`search`: the typecycling's library search);
//   { free: { condition? , firstEachTurn? } } — "you may pay {0} rather than pay cycling costs" (as long as the condition
//     holds; or for the first card you cycle each turn).
// The cards cycled this turn, by seat, under an enumerable Symbol key of turnState ("if you cycled two or more cards this turn").
const CYCLED_THIS_TURN = Symbol('b20CycledThisTurn')

// "If you've cycled a card named <name> N or more times this game" (Yidaro): the names of the cards a player cycled this game, with
// a count each, on the seat.
export function cardsCycledNamed(seat, name) {
  const count = seat?.cycledCardNames?.[name]
  return Number.isSafeInteger(count) ? count : 0
}

export function noteCardCycled(turnState, seatId, seat = undefined, name = undefined) {
  if (seat && typeof name === 'string' && name) {
    const names = seat.cycledCardNames && typeof seat.cycledCardNames === 'object' ? seat.cycledCardNames : {}
    if (names[name] !== undefined || Object.keys(names).length < 50) names[name] = Math.min(999, (names[name] ?? 0) + 1)
    seat.cycledCardNames = names
  }
  if (!turnState || !Number.isSafeInteger(seatId)) return
  const record = turnState[CYCLED_THIS_TURN]?.turnNumber === turnState.turnNumber ? turnState[CYCLED_THIS_TURN]
    : (turnState[CYCLED_THIS_TURN] = { turnNumber: turnState.turnNumber, bySeat: {} })
  record.bySeat[seatId] = (record.bySeat[seatId] ?? 0) + 1
}

export function cardsCycledThisTurn(turnState, seatId) {
  const record = turnState?.[CYCLED_THIS_TURN]
  return record?.turnNumber === turnState?.turnNumber ? record.bySeat[seatId] ?? 0 : 0
}

function cyclingRuleEntries(seats, ruleOf) {
  return seats.filter((seat) => !seat.isEliminated).flatMap((seat) => (seat.battlefieldCards ?? []).flatMap((permanent) =>
    (ruleOf(permanent)?.cyclingRules ?? []).map((rule) => ({ rule, permanent, seat }))))
}

// The cycling abilities statics grant to a hand card of `seat`: [{ cost, search?, sourceCardId }].
export function grantedCyclingAbilities(seats, turnState, seat, card, ruleOf, matches) {
  return cyclingRuleEntries(seats, ruleOf).filter(({ rule, permanent, seat: controller }) => rule.grant
    && (rule.grant.players === 'each' || controller.id === seat.id)
    && matches({ seats, turnState, bindings: {}, stackObject: { controllerSeatId: controller.id, sourceCardId: permanent.id } }, card, seat, rule.grant.where ?? {}))
    .map(({ rule, permanent }) => ({ cost: { ...rule.grant.cost }, ...(rule.grant.search ? { search: { ...rule.grant.search } } : {}),
      sourceCardId: permanent.id }))
}

// RV43: the cycling a hand card has that the client can't read off the card itself: granted cycling, a {0} cost, or a printed
// hybrid, life or sacrifice cost (a granted slivercycling is in the keyword summary). { label, ability?, sacrifice?, granted? }, or null. `printed`: the card's own plain cycling;
// `hasSearch`: its own typecycling.
export function cyclingOffer(seats, turnState, seat, card, { printed, hasSearch, ruleOf, matches, holds }) {
  const granted = grantedCyclingAbilities(seats, turnState, seat, card, ruleOf, matches)
  const symbols = (cost) => [...(cost.generic ? [`{${cost.generic}}`] : []),
    ...Object.entries(COLOR).flatMap(([symbol, key]) => Array.from({ length: cost[key] ?? 0 }, () => `{${symbol}}`))].join('') || '{0}'
  if ((printed || hasSearch || granted.length) && freeCyclingApplies(seats, turnState, seat, ruleOf, holds)) return { label: 'Cycle (pay {0} instead of its cost)' }
  const plain = granted.find((entry) => !entry.search)
  if (!printed && !hasSearch && plain) return { label: `Cycle (${symbols(plain.cost)})`, ability: 'cycling' }
  const variant = printed ? cyclingCostVariant(card) : null
  // RV43: the granted cycling beside the card's own cycling or typecycling is another choice.
  const own = variant ? variantOffer(card, variant) : printed ? xCyclingOffer(card) : null
  return plain ? { ...own, granted: { label: `Cycle (${symbols(plain.cost)})`, ability: 'granted-cycling' } } : own
}

// RV47: "Cycling {X}{1}{R}": the client asks for X (`x`); cycleCard reads the cost itself.
function xCyclingOffer(card) {
  const cost = /^Cycling ((?:\{[^}]+\})*\{X\}(?:\{[^}]+\})*)/m.exec(String(card?.oracle_text ?? ''))?.[1]
  return cost ? { label: `Cycle (${cost})`, ability: 'cycling', x: true } : null
}

function variantOffer(card, variant) {
  if (variant.life) return { label: `Cycle (pay ${variant.life} life)`, ability: 'cycling' }
  if (variant.sacrifice) return { label: `Cycle (sacrifice a ${variant.sacrifice.toLocaleLowerCase('en')})`, ability: 'cycling', sacrifice: variant.sacrifice }
  return { label: `Cycle (${/^Cycling ((?:\{[^}]+\})+)/m.exec(card.oracle_text)[1]})`, ability: 'cycling' }
}

// Whether `seat` may pay {0} rather than the cycling cost now.
export function freeCyclingApplies(seats, turnState, seat, ruleOf, holds) {
  return cyclingRuleEntries(seats, ruleOf).some(({ rule, permanent, seat: controller }) => rule.free && controller.id === seat.id
    && (rule.free.firstEachTurn !== true || cardsCycledThisTurn(turnState, seat.id) === 0)
    && (rule.free.condition === undefined || holds(rule.free.condition, controller.id, permanent.id)))
}
