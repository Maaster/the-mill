import { describe, expect, it } from 'vitest'
import { compileOracleCardDefinition, diagnoseOracleCard } from '../server/card-scripts/oracle-compiler/index.mjs'
import {
  parseActivatedManaCost,
  parseManaCostWithOptionalX,
  parsePlainManaCost,
  parseSmallInt,
  parseSpellManaCost,
} from '../server/card-scripts/oracle-compiler/mana.mjs'
import { parseObjectFilter, parseTargetPhrase } from '../server/card-scripts/oracle-compiler/filters.mjs'
import { tryParseKeywordLine } from '../server/card-scripts/oracle-compiler/keywords.mjs'
import { tryParseActivatedLine } from '../server/card-scripts/oracle-compiler/activated.mjs'
import { tryParseChapterAt, tryParseTriggerAt } from '../server/card-scripts/oracle-compiler/triggers.mjs'
import {
  normalizeSelfRef,
  parsePTMod,
  parseQuantity,
  parseStaticCondition,
  parseStaticKeywordList,
  stripAbilityWord,
  tryParseStaticOrFactLine,
} from '../server/card-scripts/oracle-compiler/statics.mjs'
import { compileEffectBlock, compileModalBlock } from '../server/card-scripts/oracle-compiler/effects.mjs'
import { parseTokenSpec } from '../server/card-scripts/oracle-compiler/effects/tokens-counters.mjs'

function makeCtx(overrides = {}) {
  return {
    card: { name: 'Test Card', type_line: 'Creature — Human', oracle_text: '' },
    cardName: 'Test Card',
    typeLine: 'Creature — Human',
    isPermanent: true,
    isInstantOrSorcery: false,
    permanentType: 'creature',
    isSecondFace: false,
    hasX: false,
    permanentSpell: { permanentType: 'creature', manaCost: { generic: 2 } },
    spellExtras: {},
    abilities: [],
    catalogKeywords: [],
    parseGrantedAbility: null,
    ...overrides,
  }
}

function makeSpellCtx(overrides = {}) {
  return makeCtx({
    card: { name: 'Test Spell', type_line: 'Instant', oracle_text: '' },
    cardName: 'Test Spell',
    typeLine: 'Instant',
    isPermanent: false,
    isInstantOrSorcery: true,
    permanentType: null,
    permanentSpell: {},
    spellExtras: { manaCost: { generic: 1, red: 1 } },
    ...overrides,
  })
}

describe('clean-room oracle compiler', () => {
  describe('end-to-end card compilation', () => {
    it('compiles keyword-only and entry-fact creatures cleanly', () => {
      const def = compileOracleCardDefinition({
        name: 'Test Vanguard',
        type_line: 'Creature — Human Knight',
        mana_cost: '{2}{W}',
        oracle_text: 'Flying, first strike\nThis creature enters tapped.\nThis creature enters with two +1/+1 counters on it.',
        keywords: ['Flying', 'First strike'],
      })
      expect(def).not.toBeNull()
      expect(def.face.permanentSpell).toEqual({
        permanentType: 'creature',
        manaCost: { generic: 2, white: 1 },
        entersTapped: true,
        entryCounters: [{ counterType: '+1/+1', amount: 2 }],
      })
    })

    it('compiles simple Auras with static buffs and keyword grants', () => {
      const def = compileOracleCardDefinition({
        name: 'Test Blessing',
        type_line: 'Enchantment — Aura',
        mana_cost: '{1}{W}',
        oracle_text: 'Enchant creature\nEnchanted creature gets +2/+2 and has flying and vigilance.',
        keywords: ['Enchant'],
      })
      expect(def).not.toBeNull()
      expect(def.face.permanentSpell.enchant).toBe('creature')
      expect(def.face.abilities).toEqual([
        { kind: 'static', affected: 'attached', power: 2, toughness: 2, keywords: ['Flying', 'Vigilance'] },
      ])
    })

    it('fails closed when any line is unparsed', () => {
      const res = diagnoseOracleCard({
        name: 'Test Complex',
        type_line: 'Creature — Wizard',
        mana_cost: '{U}',
        oracle_text: 'Flying\nWhenever you roll a planar die, flip seventeen coins.',
        keywords: ['Flying'],
      })
      expect(res.definition).toBeNull()
      expect(res.reason).toBe('unparsed-lines')
      expect(res.unparsed).toHaveLength(1)
    })
  })

  describe('mana.mjs', () => {
    it('parses plain, X, hybrid, Phyrexian, and snow mana costs', () => {
      expect(parseSpellManaCost('{2}{W}{U}')).toEqual({ manaCost: { generic: 2, white: 1, blue: 1 } })
      expect(parseSpellManaCost('{X}{R}')).toEqual({ manaCost: { generic: 0, red: 1 }, variableManaCost: true })
      expect(parseSpellManaCost('{X}{X}{G}')).toEqual({
        manaCost: { generic: 0, green: 1 },
        variableManaCost: true,
        variableManaCostMultiplier: 2,
      })
      expect(parseSpellManaCost('{W/U}{2/B}')).toEqual({
        manaCost: { generic: 0 },
        hybridMana: [
          { options: ['white', 'blue'] },
          { options: ['black'], genericAmount: 2 },
        ],
      })
      expect(parseSpellManaCost('{1}{G/P}')).toEqual({
        manaCost: { generic: 1, green: 1 },
        phyrexianMana: { green: 1 },
      })
      expect(parsePlainManaCost('{3}{S}')).toEqual({ generic: 3, snow: 1 })
      expect(parsePlainManaCost('{X}{R}')).toBeNull()
    })

    it('parses activated mana costs, optional X costs, and small integers', () => {
      expect(parseActivatedManaCost('{2}{B}')).toEqual({ manaCost: { generic: 2, black: 1 } })
      expect(parseActivatedManaCost('{X}{U}')).toEqual({ manaCost: { generic: 0, blue: 1 }, manaX: true })
      expect(parseManaCostWithOptionalX('{1}{R}')).toEqual({ manaCost: { generic: 1, red: 1 }, hasX: false })
      expect(parseManaCostWithOptionalX('{X}{G}')).toEqual({ manaCost: { generic: 0, green: 1 }, hasX: true })
      expect(parseSmallInt('three', { min: 1, max: 10 })).toBe(3)
      expect(parseSmallInt('12', { min: 1, max: 10 })).toBeNull()
    })
  })

  describe('filters.mjs', () => {
    it('parses battlefield and card object filters with colors, types, controllers, and stats', () => {
      expect(parseObjectFilter('nonland permanent you control')).toEqual({
        not: { types: ['Land'] },
        controller: 'you',
      })
      expect(parseObjectFilter('tapped white creature an opponent controls')).toEqual({
        tapped: true,
        hasColor: 'W',
        types: ['Creature'],
        controller: 'opponents',
      })
      expect(parseObjectFilter('creature with power 3 or less')).toEqual({
        types: ['Creature'],
        power: { lte: 3 },
      })
      expect(parseObjectFilter('instant or sorcery', { allowCardWord: true })).toEqual({
        anyTypes: ['Instant', 'Sorcery'],
      })
    })

    it('parses target phrases for battlefield, anyDamage, player, stack, graveyard, and counted targets', () => {
      const bf = parseTargetPhrase('target creature an opponent controls', { slotIndex: 0 })
      expect(bf?.kind).toBe('card')
      expect(bf?.decl).toMatchObject({ cardId: 'targetCard', requireCreature: true, requireOpponentControlled: true })

      const any = parseTargetPhrase('any target', { slotIndex: 0 })
      expect(any?.kind).toBe('anyDamage')
      expect(any?.decl).toMatchObject({ cardId: 'targetCard', seatId: 'targetSeat', requireAnyDamageTarget: true })

      const seat = parseTargetPhrase('target opponent', { slotIndex: 1 })
      expect(seat?.kind).toBe('seat')
      expect(seat?.seatSlot).toBe('secondTargetSeat')

      const stack = parseTargetPhrase('target noncreature spell', { slotIndex: 0 })
      expect(stack?.kind).toBe('stack')
      expect(stack?.decl).toMatchObject({ zone: 'stack' })

      const gy = parseTargetPhrase('target creature card from your graveyard', { slotIndex: 0 })
      expect(gy?.kind).toBe('card')
      expect(gy?.zone).toBe('graveyard')

      const multi = parseTargetPhrase('up to two target creatures', { slotIndex: 0 })
      expect(multi?.kind).toBe('card')
      expect(multi?.multi).toBe(true)
      expect(multi?.decl).toMatchObject({ minTargets: 0, maxTargets: 2 })
    })
  })

  describe('keywords.mjs & activated.mjs', () => {
    it('parses keyword lists, keyword costs (kicker, equip, ward, cycling, flashback), and enchant', () => {
      const ctx: any = makeCtx({ typeLine: 'Artifact — Equipment', permanentType: 'artifact', permanentSpell: { permanentType: 'artifact', manaCost: { generic: 2 } } })
      expect(tryParseKeywordLine('Equip {2}', ctx)).toBe(true)
      expect(ctx.abilities.some((a) => a.kind === 'equip')).toBe(true)

      const kCtx: any = makeCtx()
      expect(tryParseKeywordLine('Flying, vigilance, lifelink', kCtx)).toBe(true)
      expect(tryParseKeywordLine('Ward {2}', kCtx)).toBe(true)
      expect(tryParseKeywordLine('Kicker {1}{R}', kCtx)).toBe(true)
      expect(kCtx.permanentSpell.optionalCosts).toEqual([{ id: 'kicker', parts: [{ mana: { generic: 1, red: 1 } }] }])

      const sCtx: any = makeSpellCtx()
      expect(tryParseKeywordLine('Flashback {3}{U}', sCtx)).toBe(true)
      expect(sCtx.spellExtras.flashbackCost).toEqual({ generic: 3, blue: 1 })
      expect(tryParseKeywordLine('Cycling {2}', sCtx)).toBe(true)
      expect(sCtx.catalogKeywords).toContain('cycling')

      const aCtx: any = makeCtx({ typeLine: 'Enchantment — Aura', permanentType: 'enchantment' })
      expect(tryParseKeywordLine('Enchant creature', aCtx)).toBe(true)
      expect(aCtx.permanentSpell.enchant).toBe('creature')
    })

    it('parses activated mana and non-mana abilities', () => {
      const ctx: any = makeCtx()
      const manaAct = tryParseActivatedLine('{T}: Add {G}.', ctx)
      expect(manaAct).toEqual({ kind: 'activated', cost: { tap: true }, mana: { colors: ['green'], amount: 1 } })

      const anyColorAct = tryParseActivatedLine('{T}: Add one mana of any color.', ctx)
      expect(anyColorAct).toEqual({
        kind: 'activated',
        cost: { tap: true },
        mana: { colors: ['white', 'blue', 'black', 'red', 'green'], amount: 1 },
      })

      const drawAct = tryParseActivatedLine('{2}, {T}, Sacrifice this creature: Draw a card.', ctx)
      expect(drawAct).toMatchObject({ kind: 'activated' })
      expect(drawAct.cost).toMatchObject({ tap: true, sacrificeSelf: true, manaCost: { generic: 2 } })
    })
  })

  describe('statics/ (cost-statics, entry-facts, pt-keyword-statics)', () => {
    it('parses cost statics (cantBeCountered, alternativeCost, self cost reduction, additional costs, static tax/reduction)', () => {
      const sCtx: any = makeSpellCtx()
      expect(tryParseStaticOrFactLine("This spell can't be countered.", sCtx)).toBe(true)
      expect(sCtx.spellExtras.cantBeCountered).toBe(true)
      expect(tryParseStaticOrFactLine("You may pay {W}{U}{B}{R}{G} rather than pay this spell's mana cost.", sCtx)).toBe(true)
      expect(sCtx.spellExtras.alternativeCosts).toHaveLength(1)
      expect(tryParseStaticOrFactLine('This spell costs {2} less to cast if you control a Dragon.', sCtx)).toBe(true)
      expect(sCtx.spellExtras.costReductions).toHaveLength(1)
      expect(tryParseStaticOrFactLine('As an additional cost to cast this spell, sacrifice a creature.', sCtx)).toBe(true)
      expect(sCtx.spellExtras.additionalCosts).toHaveLength(1)

      const pCtx: any = makeCtx()
      expect(tryParseStaticOrFactLine('Noncreature spells cost {1} more to cast.', pCtx)).toBe(true)
      expect(tryParseStaticOrFactLine('Instant and sorcery spells you cast cost {1} less to cast.', pCtx)).toBe(true)
      expect(tryParseStaticOrFactLine('Spells your opponents cast that target this creature cost {2} more to cast.', pCtx)).toBe(true)
      expect(pCtx.abilities).toHaveLength(3)
      expect(pCtx.abilities[0].spellCostIncrease).toMatchObject({ generic: 1, scope: 'all' })
      expect(pCtx.abilities[1].spellCostReduction).toMatchObject({ spellType: 'instantOrSorcery', generic: 1 })
      expect(pCtx.abilities[2].spellCostIncrease).toMatchObject({ targetsSource: true, generic: 2, scope: 'opponents' })
    })

    it('parses entry-facts, player statics (PS1), and replacement effects', () => {
      const ctx: any = makeCtx({ permanentSpell: { permanentType: 'creature', manaCost: { generic: 0 }, variableManaCost: true } })
      expect(tryParseStaticOrFactLine('This creature enters tapped.', ctx)).toBe(true)
      expect(tryParseStaticOrFactLine('This creature enters with X +1/+1 counters on it.', ctx)).toBe(true)
      expect(tryParseStaticOrFactLine('You may play an additional land on each of your turns.', ctx)).toBe(true)
      expect(tryParseStaticOrFactLine('You have no maximum hand size.', ctx)).toBe(true)
      expect(tryParseStaticOrFactLine("Your opponents can't gain life.", ctx)).toBe(true)
      expect(tryParseStaticOrFactLine('If you would gain life, you gain twice that much life instead.', ctx)).toBe(true)
      expect(tryParseStaticOrFactLine('If one or more tokens would be created under your control, twice that many of those tokens are created instead.', ctx)).toBe(true)

      expect(ctx.permanentSpell.entersTapped).toBe(true)
      expect(ctx.permanentSpell.entryCounterFromX).toEqual({ counterType: '+1/+1' })
      expect(ctx.abilities.filter((a) => a.kind === 'static')).toHaveLength(3)
      expect(ctx.abilities.filter((a) => a.kind === 'replacement')).toHaveLength(2)
    })

    it('parses P/T, keyword, lord, combat-restriction, conditional, and CDA statics', () => {
      expect(parsePTMod('+2/-1')).toEqual({ power: 2, toughness: -1 })
      expect(parseStaticKeywordList('flying, first strike, and lifelink')).toEqual(['Flying', 'First Strike', 'Lifelink'])
      expect(stripAbilityWord('Threshold — This creature gets +2/+2.')).toBe('This creature gets +2/+2.')
      expect(normalizeSelfRef('Test Card attacks each combat if able.', makeCtx({ cardName: 'Test Card' }))).toBe('this permanent attacks each combat if able.')

      const ctx: any = makeCtx()
      expect(tryParseStaticOrFactLine('Other Goblin creatures you control get +1/+1 and have haste.', ctx)).toBe(true)
      expect(tryParseStaticOrFactLine("This creature can't be blocked by creatures with power 2 or less.", ctx)).toBe(true)
      expect(tryParseStaticOrFactLine("As long as it's your turn, this creature has first strike.", ctx)).toBe(true)
      expect(tryParseStaticOrFactLine("This creature's power and toughness are each equal to the number of cards in your hand.", ctx)).toBe(true)
      expect(tryParseStaticOrFactLine('Nonbasic lands are Mountains.', ctx)).toBe(true)

      expect(ctx.abilities[0]).toMatchObject({ kind: 'static', power: 1, toughness: 1, keywords: ['Haste'] })
      expect(ctx.abilities[1]).toMatchObject({ kind: 'static', affected: 'self', blockerRestrictions: { powerAtMost: 2 } })
      expect(ctx.abilities[2]).toMatchObject({ kind: 'static', affected: 'self', keywords: ['First Strike'], condition: { fact: 'yourTurn' } })
      expect(ctx.abilities[3]).toMatchObject({ kind: 'static', affected: 'self', cdaPower: { handSize: 'you' }, cdaToughness: { handSize: 'you' } })
      expect(ctx.abilities[4]).toMatchObject({ kind: 'static', setBasicLandSubtype: 'Mountain' })
    })

    it('parses quantities and static conditions directly', () => {
      expect(parseQuantity('twice the number of cards in your graveyard')).toEqual({ times: [2, { graveyardSize: 'you' }] })
      expect(parseQuantity('number of basic land types among lands you control')).toEqual({ domain: 'you' })
      expect(parseStaticCondition('you control three or more artifacts')).toEqual({
        compare: { count: { types: ['Artifact'], controller: 'you' } },
        is: 'gte',
        to: 3,
      })
      expect(parseStaticCondition("it's your turn and you have 10 or more life")).toEqual({
        all: [{ fact: 'yourTurn' }, { compare: { lifeTotal: 'you' }, is: 'gte', to: 10 }],
      })
    })
  })

  describe('triggers.mjs', () => {
    it('parses ETB, dies, attacks, upkeep, spell-cast, landfall, and combat damage triggers', () => {
      const ctx: any = makeCtx()
      const etb = tryParseTriggerAt(['When this creature enters, draw a card.'], 0, ctx)
      expect(etb?.consumed).toBe(1)
      expect(etb?.abilities[0]).toMatchObject({ kind: 'triggered', trigger: 'selfEnters' })

      const dies = tryParseTriggerAt(['When this creature dies, each opponent loses 2 life.'], 0, ctx)
      expect(dies?.abilities[0]).toMatchObject({ kind: 'triggered', trigger: 'selfDies' })

      const atk = tryParseTriggerAt(['Whenever this creature attacks, create a 1/1 white Soldier creature token.'], 0, ctx)
      expect(atk?.abilities[0]).toMatchObject({ kind: 'triggered', trigger: 'selfAttacks' })

      const upkeep = tryParseTriggerAt(['At the beginning of your upkeep, you gain 1 life.'], 0, ctx)
      expect(upkeep?.abilities[0]).toMatchObject({ kind: 'triggered', trigger: 'yourUpkeep' })

      const cast = tryParseTriggerAt(['Whenever you cast an instant or sorcery spell, scry 1.'], 0, ctx)
      expect(cast?.abilities[0]).toMatchObject({ kind: 'triggered', trigger: 'youCastInstantOrSorcery' })

      const landfall = tryParseTriggerAt(['Landfall — Whenever a land you control enters, put a +1/+1 counter on this creature.'], 0, ctx)
      expect(landfall?.abilities[0]).toMatchObject({ kind: 'triggered', trigger: 'landfall' })

      const dmg = tryParseTriggerAt(['Whenever this creature deals combat damage to a player, draw a card.'], 0, ctx)
      expect(dmg?.abilities[0]).toMatchObject({ kind: 'triggered', trigger: 'selfCombatDamagesPlayer' })
    })

    it('parses Saga chapter abilities', () => {
      const sagaCtx = makeCtx({ typeLine: 'Enchantment — Saga', permanentType: 'enchantment' })
      const ch = tryParseChapterAt(['I — Draw a card.', 'II — Create a Treasure token.'], 0, sagaCtx)
      expect(ch?.consumed).toBe(1)
      expect(ch?.abilities[0]).toMatchObject({ kind: 'chapter', chapters: [1] })
    })
  })

  describe('effects/ submodules & compileEffectBlock / compileModalBlock', () => {
    it('compiles damage-life clauses (any target, divided, fight, life gain/loss, prevent, poison, mana)', () => {
      const bolt = compileEffectBlock('This spell deals 3 damage to any target.', makeSpellCtx())
      expect(bolt?.targets).toHaveLength(1)
      expect(bolt?.effect[0].program[0]).toMatchObject({ op: 'dealDamage', amount: 3 })

      const divided = compileEffectBlock('This spell deals 4 damage divided as you choose among any number of targets.', makeSpellCtx())
      expect(divided?.targets?.[0]).toMatchObject({ divideAmount: 4, minTargets: 1, maxTargets: 4 })

      const fight = compileEffectBlock('Target creature you control fights target creature an opponent controls.', makeSpellCtx())
      expect(fight?.effect[0].program[0]).toMatchObject({ op: 'fight' })
      expect(fight?.effect[0].requireAllTargets).toBe(true)

      const life = compileEffectBlock('You gain 3 life and each opponent loses 3 life.', makeSpellCtx())
      expect(life?.effect[0].program.map((s) => s.op)).toEqual(['gainLife', 'loseLife'])

      const fog = compileEffectBlock('Prevent all combat damage that would be dealt this turn.', makeSpellCtx())
      expect(fog?.effect[0].program[0]).toEqual({ op: 'preventDamageThisTurn', combatOnly: true })

      const poison = compileEffectBlock('Each opponent gets two poison counters.', makeSpellCtx())
      expect(poison?.effect[0].program[0]).toEqual({ op: 'addPoison', players: 'opponents', amount: 2 })

      const ritual = compileEffectBlock('Add {B}{B}{B}.', makeSpellCtx())
      expect(ritual?.effect[0].program[0]).toEqual({ op: 'addMana', color: 'black', amount: 3 })
    })

    it('compiles zones-movement clauses (destroy, exile, blink, sacrifice, bounce, tap/untap, counterspell, transform)', () => {
      const doom = compileEffectBlock("Destroy target nonblack creature. It can't be regenerated.", makeSpellCtx())
      expect(doom?.effect[0].program[0]).toMatchObject({ op: 'destroy', cantBeRegenerated: true })

      const blink = compileEffectBlock('Exile target creature you control, then return it to the battlefield under your control.', makeSpellCtx())
      expect(blink?.effect[0].program[0]).toMatchObject({ op: 'blink' })

      const edict = compileEffectBlock('Target opponent sacrifices a creature.', makeSpellCtx())
      expect(edict?.effect[0].program.map((s) => s.op ?? s.do)).toEqual(['chooseObjects', 'sacrifice'])

      const bounce = compileEffectBlock("Return target creature to its owner's hand.", makeSpellCtx())
      expect(bounce?.effect[0].program[0]).toMatchObject({ op: 'move', to: 'hand' })

      const tapOpt = compileEffectBlock('You may tap or untap target permanent.', makeSpellCtx())
      expect(tapOpt?.effect[0].program[0]).toMatchObject({ do: 'chooseMode' })
      expect(tapOpt?.effect[0].program[0].modes).toHaveLength(3)

      const counter = compileEffectBlock('Counter target spell unless its controller pays {2}.', makeSpellCtx())
      expect(counter?.effect[0].program[0]).toMatchObject({ do: 'payCost', mana: { generic: 2 } })

      const transform = compileEffectBlock('Transform this creature.', makeCtx())
      expect(transform?.effect[0].program[0]).toEqual({ op: 'transform', objects: { source: true } })
    })

    it('compiles tokens-counters clauses (parseTokenSpec, create tokens, counters, connive, amass, bolster, monstrosity)', () => {
      const tokSpec = parseTokenSpec('two 1/1 white Soldier creature tokens with vigilance', makeSpellCtx())
      expect(tokSpec).toMatchObject({
        amount: 2,
        token: { name: 'Soldier', power: 1, toughness: 1, colors: ['W'], keywords: ['Vigilance'] },
      })
      const treasureSpec = parseTokenSpec('a tapped Treasure token', makeSpellCtx())
      expect(treasureSpec).toMatchObject({ amount: 1, tapped: true, token: { name: 'Treasure' } })

      const create = compileEffectBlock('Create two 2/2 black Zombie creature tokens.', makeSpellCtx())
      expect(create?.effect[0].program[0]).toMatchObject({ op: 'createTokens', amount: 2 })

      const counters = compileEffectBlock('Put two +1/+1 counters on target creature.', makeSpellCtx())
      expect(counters?.effect[0].program[0]).toMatchObject({ op: 'addCounters', counterType: '+1/+1', amount: 2 })

      const connive = compileEffectBlock('This creature connives.', makeCtx())
      expect(connive?.effect[0].program.map((s) => s.op)).toEqual(['draw', 'discard', 'mark'])

      const amass = compileEffectBlock('Amass Orcs 2.', makeSpellCtx())
      expect(amass?.effect[0].program[1].then[0]).toMatchObject({ op: 'mark', mark: 'amassed', data: { amount: 2, armySubtype: 'Orc' } })

      const monstrosity = compileEffectBlock('Monstrosity 3.', makeCtx())
      expect(monstrosity?.effect[0].program[0]).toMatchObject({ do: 'if' })
    })

    it('compiles library-dig clauses (draw, scry, surveil, mill, discard, ramp, dig sequence, hand disruption)', () => {
      const opt = compileEffectBlock('Scry 1. Draw a card.', makeSpellCtx())
      expect(opt?.effect).toHaveLength(2)
      expect(opt?.effect[0].program[0]).toMatchObject({ op: 'inspectLibrary', mode: 'scry', count: 1 })
      expect(opt?.effect[1].program[0]).toMatchObject({ op: 'draw', amount: 1 })

      const cultivate = compileEffectBlock('Search your library for up to two basic land cards, reveal them, put one onto the battlefield tapped and the other into your hand, then shuffle.', makeSpellCtx())
      expect(cultivate?.effect[0].program[0]).toMatchObject({
        op: 'searchLibrary',
        spec: { searchKind: 'basic-land', searchCount: 2, searchDestinations: ['battlefieldTapped', 'hand'] },
      })

      const dig = compileEffectBlock(
        'Look at the top three cards of your library. Put one of them into your hand and the rest on the bottom of your library in a random order.',
        makeSpellCtx()
      )
      expect(dig?.effect[0].program.at(-1)).toMatchObject({ op: 'digResolve', to: 'hand', rest: 'libraryBottomRandom' })

      const duress = compileEffectBlock(
        'Target opponent reveals their hand. You choose a noncreature, nonland card from it. That player discards that card.',
        makeSpellCtx()
      )
      expect(duress?.targets).toHaveLength(1)
      expect(duress?.effect[0].program[0]).toMatchObject({ op: 'mark', mark: 'handRevealed' })
    })

    it('compiles modifiers-control clauses (pump, X-pump, animate, cantBlock, optional cost/reward) & modal blocks', () => {
      const pump = compileEffectBlock('Target creature gets +3/+3 and gains trample until end of turn.', makeSpellCtx())
      expect(pump?.effect[0].program[0]).toMatchObject({
        op: 'modify',
        power: 3,
        toughness: 3,
        addKeywords: ['Trample'],
        duration: 'untilEndOfTurn',
      })

      const xPump = compileEffectBlock('Target creature gets +X/+0 until end of turn.', makeSpellCtx({ hasX: true }))
      expect(xPump?.effect[0].program[0]).toMatchObject({
        op: 'modify',
        power: { stackX: { max: 999 } },
        toughness: 0,
      })

      const animate = compileEffectBlock("Target land becomes a 3/3 green Elemental creature with haste until end of turn. It's still a land.", makeSpellCtx())
      expect(animate?.effect[0].program[0]).toMatchObject({
        op: 'modify',
        addCardTypes: ['Creature'],
        addSubtypes: ['Elemental'],
        basePower: 3,
        baseToughness: 3,
        addKeywords: ['Haste'],
      })

      const optCost = compileEffectBlock('You may pay {2}. If you do, draw a card.', makeCtx())
      expect(optCost?.effect[0].program[0]).toMatchObject({
        do: 'payCost',
        mana: { generic: 2 },
        then: [{ op: 'draw', players: 'you', amount: 1 }],
      })

      const modal = compileModalBlock([
        'Choose one —',
        '• Destroy target artifact.',
        '• This spell deals 3 damage to target creature.',
      ], makeSpellCtx(), { isSpell: true })
      expect(modal?.modes).toHaveLength(2)
      expect(modal?.modes[0].effect[0].program[0]).toMatchObject({ op: 'destroy' })
      expect(modal?.modes[1].effect[0].program[0]).toMatchObject({ op: 'dealDamage', amount: 3 })
    })

    it('compiles multi-sentence block patterns (impulse draw, exile-if-would-die, controller bind, coin flip)', () => {
      const impulse = compileEffectBlock('Exile the top card of your library. Until end of turn, you may play that card.', makeSpellCtx())
      expect(impulse?.effect[0].program[0]).toMatchObject({ op: 'exileTopForPlay', duration: 'endOfCurrentTurn', permission: 'play' })

      const pillar = compileEffectBlock('This spell deals 2 damage to any target. If a creature dealt damage this way would die this turn, exile it instead.', makeSpellCtx())
      expect(pillar?.effect[0].program[0]).toMatchObject({ op: 'dealDamage', amount: 2 })
      expect(pillar?.effect[0].program[1]).toMatchObject({ do: 'if' })

      const beast = compileEffectBlock('Destroy target permanent. Its controller creates a 3/3 green Beast creature token.', makeSpellCtx())
      expect(beast?.effect[0].program[0]).toMatchObject({ op: 'bindPlayer' })
      expect(beast?.effect[0].program[1]).toMatchObject({ op: 'destroy' })
      expect(beast?.effect[0].program[2]).toMatchObject({ op: 'createTokens', amount: 1 })

      const flip = compileEffectBlock('Flip a coin. If you win the flip, draw a card.', makeSpellCtx())
      expect(flip?.effect[0].program[0]).toMatchObject({ op: 'flipCoin' })
    })
  })

  describe('negative / guard-rail tests', () => {
    it('returns null for unrecognized effect clauses and modal blocks instead of miscompiling', () => {
      expect(compileEffectBlock('Exile all cards from your sideboard face down and sing a song.', makeSpellCtx())).toBeNull()
      expect(compileEffectBlock("It can't be regenerated.", makeSpellCtx())).toBeNull()
      expect(compileModalBlock(['Choose one —', '• Draw a card.'], makeSpellCtx())).toBeNull()
      expect(compileModalBlock(['Choose three —', '• Draw a card.', '• Scry 1.'], makeSpellCtx())).toBeNull()
    })

    it('returns false/null for unsupported static, trigger, and keyword lines', () => {
      const ctx: any = makeCtx()
      expect(tryParseStaticOrFactLine('Whenever a player speaks loudly, skip the next three phases.', ctx)).toBe(false)
      expect(tryParseKeywordLine('Banding with other Dinosaurs', ctx)).toBe(false)
      expect(tryParseTriggerAt(['Whenever you win a subgame, draw seven cards.'], 0, ctx)).toBeNull()
      expect(parseObjectFilter('card from outside the game with an odd collector number')).toBeNull()
    })

    it('rejects excluded card types (Lands, Tokens) and complex replacement effects safely', () => {
      expect(compileOracleCardDefinition({
        name: 'Basic Forest',
        type_line: 'Basic Land — Forest',
        mana_cost: '',
        oracle_text: '{T}: Add {G}.',
      })).toBeNull()

      expect(compileOracleCardDefinition({
        name: 'Soldier',
        type_line: 'Token Creature — Soldier',
        mana_cost: '',
        oracle_text: '',
        isToken: true,
      })).toBeNull()

      const complex = diagnoseOracleCard({
        name: 'Wild Replacement',
        type_line: 'Enchantment',
        mana_cost: '{2}{U}',
        oracle_text: 'If a player would draw a card, instead that player puts the bottom card of their library into their graveyard and exiles the top three cards of each opponent\'s library.',
      })
      expect(complex.definition).toBeNull()
      expect(complex.reason).toBe('unparsed-lines')
    })
  })
})
