// Effects on a player that last for a while, by rules kind rather than by
// card: "you can't cast more spells this turn", "the next artifact spell you
// cast this turn has sunburst", ... Kept in `turnState.playerEffects` as
// { kind, seatId, expires, createdTurnNumber, sourceCardId?, amount?, subtype?,
// controllerSeatId?, spells?, next? }.
//
// `expires`:
// - 'endOfTurn': at the end of the turn it was created in;
// - 'endOfSeatTurn': at the end of a turn of `seatId` (through their next turn);
// - 'endOfTurnOrUse': at the end of the turn, or when used (`consumePlayerEffect`);
// - 'untilUsed': until used (EF1: "during your next untap step");
// - 'game': for the rest of the game (EM1);
// - 'untilControllerNextTurn': until the next turn of `controllerSeatId` (the
//   effect's controller) begins (NC1: "until your next turn");
// - 'endOfControllerNextTurn': at the end of the next turn of `controllerSeatId`
//   after the one it was created in (NC1: "until the end of your next turn").
// Both also end when their controller has left the game (800.4k).
//
// `spells` (NC1, `cantCastSpells` only): an object filter (engine/filters.mjs);
// the player can't cast the spells it matches. Without it, no spells.
// DC1: the spell cost changes take `spells` too (the spells they apply to),
// and `next`: the effect applies to the next such spell only and is used up
// when that spell is cast.

export const PLAYER_EFFECT_KINDS = new Set([
  // P6.4E: Shaman's Trance & The Last Agni Kai.
  'shamansTrancePlayOtherGraveyards',
  'shamansTranceBlockOwnGraveyard',
  'keepUnspentRedManaThisTurn',
  // The player can't cast spells (those `spells` matches, if given).
  'cantCastSpells',
  // B6: the player can't search libraries ("players can't search libraries this turn").
  'cantSearchLibraries',
  // The player can't play lands (EF1).
  'cantPlayLands',
  // Lands the player controls don't untap during their next untap step (EF1;
  // 'untilUsed', used up by that untap step).
  'landsDontUntapNextUntapStep',
  // RV38S (CR 611.2c): Creatures the player controls don't untap during their next untap step ('untilUsed').
  'creaturesDontUntapNextUntapStep',
  // RV45S: "creatures don't untap during target player's next untap step": everybody's creatures.
  'allCreaturesDontUntapNextUntapStep',
  // RV38S (CR 611.2c): Creatures the player controls attack this turn if able ('endOfTurn').
  'creaturesMustAttackThisTurn',
  // The player may cast the top instant or sorcery of their graveyard
  // (`sourceCardId`: the permission's source).
  'mayCastTopGraveyardSpell',
  // The player's next draw is replaced by a card they own from outside the game.
  'drawFromOutsideGame',
  // P6.1B (Wish): the player may play a card they own from outside the game this turn.
  'playFromOutsideGame',
  // Creatures the player controls have haste.
  'controlledCreaturesHaveHaste',
  // The player's next artifact spell has sunburst.
  'nextArtifactSunburst',
  // The player gets `amount` rad counters whenever they cast a spell.
  'radCountersOnSpellCast',
  // The player's next creature spell with `subtype` enters with an additional
  // +1/+1 counter (one effect per counter).
  'nextSubtypeCreatureEntersWithCounter',
  // Watcher: the player drew in their draw step this turn.
  'drewInDrawStep',
  // The player can't gain life (DP1: "players can't gain life this turn").
  'cantGainLife',
  // Damage can't be prevented, for every player (DP1); `seatId` is the
  // controller of the effect's source.
  'damageCantBePrevented',
  // MZ5: the player skips their next untap step, draw step or combat phase
  // (614.10; 'untilUsed', one effect per skip: two effects skip two).
  'skipNextUntapStep',
  // D1: Lumbering Laundry: until end of turn, you may look at face-down creatures you don't control any time.
  'lookAtOpponentsFaceDownCreatures',
  'skipNextDrawStep',
  'skipNextCombatPhase',
  // B23: the player skips all combat phases of their next turn ('untilUsed'; engine/b23-control-turns.mjs).
  'skipCombatPhasesNextTurn',
  // DC1: the player's spells (`spells` matches) cost `amount` generic mana
  // less / more ("spells you cast this turn cost {1} less to cast", "the next
  // spell you cast this turn costs {1} less", "spells your opponents cast cost
  // {1} more").
  'spellCostReduction',
  'spellCostIncrease',
  // AF1: the player may cast spells (`spells` matches) as though they had
  // flash; with `next`, the next such spell only.
  'castWithFlash',
  // SK1: the spells (`spells` matches; with `fromHand`, cast from their hand)
  // the player casts have `keywords` (Storm, Cascade, Convoke).
  'spellKeywords',
  // EM1: the player has no maximum hand size ('game': for the rest of the game).
  'noMaximumHandSize',
  // A2A: the player has hexproof (read by `getPlayerStatics`; "you gain hexproof until end of turn").
  'hexproof',
  'shroud',
  // A5B: turn-level player rules ("damage can't reduce your life below 1", "players can't lose life / lose / win the game this turn").
  'damageCantReduceLifeBelowOne',
  'cantLoseLife',
  // P6.1D: "until end of turn, any time you could activate a mana ability, you may pay 1 life. If you do, add {C}."
  'payLifeForColorlessMana',
  // P6.3C: False Dawn ("colored mana becomes white; spend white as any color").
  'coloredManaToWhite',
  'spendWhiteAsAnyColor',
  // P6.3C: Fatespinner ("skips each instance of the chosen step or phase this turn").
  'skipAllDrawStepsThisTurn',
  'skipAllMainPhasesThisTurn',
  'skipAllCombatPhasesThisTurn',
  'lifeTotalCantChange',
  'maximumHandSizeReducedBy',
  'cantLoseGame',
  'cantWinGame',
  // A9: combat attack/block restriction & evasion player effects.
  'creaturesCantBeBlocked',
  'creaturesCantAttackThisCombat',
  'maxBlockersThisCombat',
  'blockTax',
  'attackTax',
  'creaturesMustAttackOtherThan',
  'cantAttackSeat',
  'creaturesMustAttackSeat',
  'creaturesCantAttackExcept',
  // A11: "Creatures can't attack this turn" (Festival).
  'creaturesCantAttackThisTurn',
  'attackingDoesntTapWhileSourceUntapped',
  // B9: turn-scoped / until-your-next-turn "<permanents> enter tapped" rules (Due Respect, Cone of Cold, Nahiri's Lithoforming).
  'permanentsEnterTapped',
  // B12: player hexproof-from and protection-from effects (Veil of Summer, Seht's Tiger, Eon Frolicker).
  'hexproofFrom',
  'protectionFrom',
  // B14A: "until end of turn, you may play lands and cast spells from your graveyard" (read by getPlayerStatics) and
  // "if a card would be put into your graveyard from anywhere this turn, exile that card instead" (graveyard-moves.mjs).
  'playFromGraveyard',
  'graveyardEntryExile',
  'battlefieldGraveyardExileReturn',
  // P6.2C: Urabrask ch. III ("cast instant and sorcery spells from any graveyard... exile it instead") and
  // The Tomb of Aclazotz ("cast a creature spell from your graveyard... finality counter + Vampire").
  'castInstantSorceryFromAnyGraveyardExile',
  'castCreatureFromGraveyardFinalityVampire',
  // A13: "you can't become the monarch this turn" (engine/a13-additive.mjs).
  'cantBecomeMonarch',
  // A13: "they can't attack you this combat" (cleared at end of combat, engine/combat-restrictions.mjs).
  'cantAttackSeatThisCombat',
  // P6.2B: loyalty activation rules (Oath of Teferi / Urza Assembles the Titans, Teferi's Talent / Jace's Machinations)
  // and emblem-backed exile play permissions (Tibalt, Cosmic Impostor).
  'loyaltyActivationsPerTurn',
  'instantLoyaltyActivation',
  'exilePlayPermission',
  // P6.2A: emblem / player-scoped rules for single-face Planeswalkers.
  'freeCastFromHand',
  'graveyardCast',
  'playLandsFromGraveyard',
  'retraceInstantsSorceries',
  'uncounterableSpells',
  'untapPermanentLimit',
  'attackOnlyNearestDirection',
  'cantAttackPlaneswalkerSubtype',
  'lifeAttackTax',
  'creaturesMustAttackPermanentNextTurn',
  // P6.2D: cast spells (not lands) from graveyard (Forgotten Cellar), prevent loyalty activations (Revel in Silence),
  // other spells you control can't be countered this turn (Determined).
  'castSpellsFromGraveyard',
  'cantActivateLoyaltyAbilities',
  'otherSpellsCantBeCountered',
  // P6.3B: blocker/attacker chooser override (Melee, Odric, Master Warcraft, Berserker's Frenzy) & Predatory Focus.
  'chooseBlockersOverride',
  'chooseAttackersOverride',
  'assignDamageAsUnblockedThisTurn',
  // P6.3E: Savor the Moment extra-turn untap skip, Hallowed Moonlight non-cast exile, Stromgald Spy revealed hand, Court of Locthwain.
  'skipExtraTurnUntapStep',
  'exileNonCastEnteringCreatures',
  'playWithHandRevealedWhileSourceOnBattlefield',
  'courtOfLocthwainFreeCast',
  // P6.3F: Piracy, Gather Specimens, Perch Protection.
  'tapOpponentLandsForMana',
  'stealOpponentEnteringCreatures',
  'lifeTotalCantChange',
  // P6.4A: Liara exile cost reduction, World War Hulk free cast, Veil of Summer & Autumn's Veil shields.
  'exileCastCostReduction',
  'nextSpellFreeCast',
  'hexproofFromColors',
  'uncounterableByColorSpells',
  'creaturesCantBeTargetedByColorSpells',
  // P6.4B: Irencrag Feat, Avatar's Wrath, Academic Probation, Azor, Gwenom, Marshland Bloodcaster, Dynaheir, Osteomancer Adept.
  'castLimitRestOfTurn',
  'cantCastNonHand',
  'cantCastNamedSpell',
  'cantCastInstantOrSorceryNextTurn',
  'topLibraryPlayPayLife',
  'nextSpellPayLifeForManaValue',
  'copyNextNonManaAbility4PlusMana',
  'graveyardCreatureCastForageFinality',
  // P6.4F: Mistcaller, Don't Blink, Stunning Reversal, Bamboozling Beeble.
  'exileNonCastNontokenCreatures',
  'shuffleExileEnteringCreatures',
  'stunningReversalNextLoss',
  'nextDieRollExtraIgnore',
  'playOpponentLibraryTop',
  // P6.5B: Chainer, Nightmare Adept graveyard creature cast permission.
  'chainerGraveyardCreatureCast',
])
// SK1: the keywords a 'spellKeywords' effect may give.
export const EFFECT_SPELL_KEYWORDS = new Set(['Storm', 'Cascade', 'Convoke', 'Undaunted'])
// The kinds that take a spell filter (`spells`) and `next`.
const SPELL_FILTER_KINDS = new Set(['cantCastSpells', 'cantPlayLands', 'spellCostReduction', 'spellCostIncrease', 'castWithFlash', 'spellKeywords', 'permanentsEnterTapped', 'freeCastFromHand', 'graveyardCast', 'uncounterableSpells'])
const NEXT_SPELL_KINDS = new Set(['spellCostReduction', 'spellCostIncrease', 'castWithFlash', 'spellKeywords'])

const CONTROLLER_EXPIRES = new Set(['untilControllerNextTurn', 'endOfControllerNextTurn'])
const LASTING = new Set(['endOfSeatTurn', 'untilSeatNextTurn', 'untilUsed', 'game', ...CONTROLLER_EXPIRES])
const EXPIRES = new Set(['endOfTurn', 'endOfTurnOrUse', 'endOfCombat', ...LASTING])
const MAX_EFFECTS = 200
const MAX_FILTER_LENGTH = 4000

function active(turnState, effect) {
  return LASTING.has(effect.expires) || effect.createdTurnNumber === turnState.turnNumber
}

// Add an effect. With `unique`, an active effect of the same kind for the
// same player is not added twice.
export function addPlayerEffect(turnState, effect, { unique = false } = {}) {
  if (!PLAYER_EFFECT_KINDS.has(effect.kind) || !Number.isSafeInteger(effect.seatId)) return
  const list = turnState.playerEffects ??= []
  // NC1: only an effect that is the same in every respect counts as a duplicate.
  if (unique && findPlayerEffects(turnState, effect.kind, effect.seatId).some((other) => other.expires === effect.expires
    && other.controllerSeatId === effect.controllerSeatId
    && JSON.stringify(other.spells) === JSON.stringify(effect.spells)
    && JSON.stringify(other.condition) === JSON.stringify(effect.condition))) return
  list.push({ ...effect, createdTurnNumber: Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 0 })
  if (list.length > MAX_EFFECTS) list.splice(0, list.length - MAX_EFFECTS)
}

// The active effects of this kind for this player.
export function findPlayerEffects(turnState, kind, seatId) {
  return (turnState.playerEffects ?? []).filter((effect) => effect.kind === kind && effect.seatId === seatId
    && active(turnState, effect))
}

export function hasPlayerEffect(turnState, kind, seatId) {
  return findPlayerEffects(turnState, kind, seatId).length > 0
}

// DP1: "Damage can't be prevented this turn" applies to all damage, whoever
// created it (615.12).
// SN6: or a permanent's static ability (a continuous effect `damageCantBePrevented`
// of the battlefield's rule effects): all damage, combat damage only
// (`combatOnly`), or the damage its source would deal (`fromSource`), read
// from `damage` ({ sourceCardId, combatDamage }).
export function damageCantBePrevented(turnState, damage = {}) {
  return (turnState?.playerEffects ?? []).some((effect) => effect.kind === 'damageCantBePrevented'
    && active(turnState, effect)
    && (effect.extraTurnId === undefined || effect.extraTurnId === turnState?.currentExtraTurnId))
    || (turnState?.continuousEffects ?? []).some((effect) => effect.operation?.type === 'damageCantBePrevented'
      && (effect.operation.combatOnly !== true || damage.combatDamage === true)
      && (effect.operation.fromSource !== true || damage.sourceCardId === effect.sourceCardId))
}

// Use up the active effects of this kind for this player (all of them, or
// the first `count`). Returns the removed effects.
export function consumePlayerEffects(turnState, kind, seatId, count = Infinity) {
  const removed = findPlayerEffects(turnState, kind, seatId).slice(0, count)
  if (removed.length > 0) turnState.playerEffects = turnState.playerEffects.filter((effect) => !removed.includes(effect))
  return removed
}

// At the end of a turn: drop the turn's effects, those lasting through the
// ending player's turn, those lasting until `nextSeatId`'s turn begins, and
// those of a controller no longer in `liveSeatIds` (when given).
export function expirePlayerEffects(turnState, endingSeatId, nextSeatId, liveSeatIds) {
  turnState.playerEffects = (turnState.playerEffects ?? []).filter((effect) => {
    if (CONTROLLER_EXPIRES.has(effect.expires)) {
      if (Array.isArray(liveSeatIds) && !liveSeatIds.includes(effect.controllerSeatId)) return false
      if (effect.expires === 'untilControllerNextTurn') return effect.controllerSeatId !== nextSeatId
      return !(effect.controllerSeatId === endingSeatId && turnState.turnNumber > effect.createdTurnNumber)
    }
    return ['untilUsed', 'game'].includes(effect.expires)
      || (effect.expires === 'endOfSeatTurn' && effect.seatId !== endingSeatId)
      || (effect.expires === 'untilSeatNextTurn' && effect.seatId !== nextSeatId)
  })
}

// DC1: the active cost changes of this kind for the player that apply to a
// spell (`matches(filter)` tests it), and the total generic amount.
export function spellCostChanges(turnState, kind, seatId, matches) {
  const effects = findPlayerEffects(turnState, kind, seatId)
    .filter((effect) => Number.isSafeInteger(effect.amount) && (effect.spells === undefined || matches(effect.spells)))
  return { effects, amount: effects.reduce((total, effect) => total + effect.amount, 0) }
}

// DC1: use up the "next spell" effects that applied to a spell just cast.
export function useNextSpellEffects(turnState, effects) {
  const used = effects.filter((effect) => effect.next === true)
  if (used.length) turnState.playerEffects = (turnState.playerEffects ?? []).filter((effect) => !used.includes(effect))
}

// NC1: whether a `cantCastSpells` effect forbids this spell; `matches(filter)`
// tests the spell against the effect's filter.
export function playerEffectForbidsSpell(effect, matches) {
  return effect.spells === undefined || matches(effect.spells)
}

function validFilter(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  try {
    return JSON.stringify(value).length <= MAX_FILTER_LENGTH
  } catch {
    return false
  }
}

// Persistence check.
export function sanitizePlayerEffects(value) {
  if (!Array.isArray(value)) return []
  return value.filter((effect) => effect && PLAYER_EFFECT_KINDS.has(effect.kind)
    && Number.isSafeInteger(effect.seatId) && EXPIRES.has(effect.expires)
    && Number.isSafeInteger(effect.createdTurnNumber)
    && (effect.sourceCardId === undefined || (typeof effect.sourceCardId === 'string' && effect.sourceCardId.length <= 64))
    && (effect.amount === undefined || (Number.isSafeInteger(effect.amount) && effect.amount >= 0 && effect.amount <= 100))
    && (effect.subtype === undefined || (typeof effect.subtype === 'string' && effect.subtype.length <= 40))
    && (CONTROLLER_EXPIRES.has(effect.expires) ? Number.isSafeInteger(effect.controllerSeatId)
      : effect.controllerSeatId === undefined || Number.isSafeInteger(effect.controllerSeatId))
    && (effect.spells === undefined || SPELL_FILTER_KINDS.has(effect.kind) && validFilter(effect.spells))
    && (effect.condition === undefined || validFilter(effect.condition))
    && (effect.next === undefined || NEXT_SPELL_KINDS.has(effect.kind) && effect.next === true)
    && (effect.kind !== 'spellKeywords' || Array.isArray(effect.keywords) && effect.keywords.length >= 1
      && effect.keywords.length <= 4 && effect.keywords.every((keyword) => EFFECT_SPELL_KEYWORDS.has(keyword)))
    && (effect.fromHand === undefined || effect.kind === 'spellKeywords' && effect.fromHand === true)
    && (effect.targetSeatId === undefined || Number.isSafeInteger(effect.targetSeatId))
    && (effect.permanents === undefined || effect.permanents === true)
    && (effect.planeswalkers === undefined || effect.planeswalkers === true)
    && (effect.sourceExits === undefined || Number.isSafeInteger(effect.sourceExits))
    && (effect.linkedToSource === undefined || typeof effect.linkedToSource === 'boolean')
    && (effect.allowLandPlay === undefined || typeof effect.allowLandPlay === 'boolean')
    && (effect.anyColorMana === undefined || typeof effect.anyColorMana === 'boolean'))
    .slice(-MAX_EFFECTS)
    .map((effect) => ({ kind: effect.kind, seatId: effect.seatId, expires: effect.expires,
      createdTurnNumber: effect.createdTurnNumber,
      ...(effect.sourceCardId !== undefined ? { sourceCardId: effect.sourceCardId } : {}),
      ...(effect.sourceExits !== undefined ? { sourceExits: effect.sourceExits } : {}),
      ...(effect.linkedToSource === true ? { linkedToSource: true } : {}),
      ...(effect.allowLandPlay === true ? { allowLandPlay: true } : {}),
      ...(effect.anyColorMana === true ? { anyColorMana: true } : {}),
      ...(effect.amount !== undefined ? { amount: effect.amount } : {}),
      ...(effect.subtype !== undefined ? { subtype: effect.subtype } : {}),
      ...(effect.controllerSeatId !== undefined ? { controllerSeatId: effect.controllerSeatId } : {}),
      ...(effect.spells !== undefined ? { spells: structuredClone(effect.spells) } : {}),
      ...(effect.condition !== undefined ? { condition: structuredClone(effect.condition) } : {}),
      ...(effect.next === true ? { next: true } : {}),
      ...(effect.kind === 'spellKeywords' ? { keywords: [...effect.keywords] } : {}),
      ...(effect.fromHand === true ? { fromHand: true } : {}),
      ...(effect.targetSeatId !== undefined ? { targetSeatId: effect.targetSeatId } : {}),
      ...(effect.permanents === true ? { permanents: true } : {}),
      ...(effect.planeswalkers === true ? { planeswalkers: true } : {}) }))
}

// The cleanup step: "until end of turn" effects end; effects lasting through
// a player's turn stay until that turn ends.
export function endTurnPlayerEffects(turnState) {
  turnState.playerEffects = (turnState.playerEffects ?? []).filter((effect) => LASTING.has(effect.expires))
}

export function endCombatPlayerEffects(turnState) {
  turnState.playerEffects = (turnState.playerEffects ?? []).filter((effect) => effect.expires !== 'endOfCombat')
}
