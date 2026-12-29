// Pure Magic CR 510 multi-blocker combat exchange simulator, evasion/protection/landwalk
// blocker eligibility checks, and precomputed combatant profiles (#28).
import {
  getEffectivePower,
  getEffectiveToughness,
  hasKeyword,
  isArtifact,
  isCreature,
  isEnchantment,
  isLand,
  isPlaneswalker,
  isUntapped,
} from './ai-card-helpers.mjs'
import { evaluatePermanentThreat } from './heuristics-policy.mjs'
const COLOR_WORD_TO_CODE = {
  w: 'W',
  white: 'W',
  u: 'U',
  blue: 'U',
  b: 'B',
  black: 'B',
  r: 'R',
  red: 'R',
  g: 'G',
  green: 'G',
}
const CODE_TO_COLOR_WORD = {
  W: 'white',
  U: 'blue',
  B: 'black',
  R: 'red',
  G: 'green',
}
const LANDWALK_CHECKS = [
  { keyword: 'Plainswalk', subtypeRe: /\bPlains\b/i },
  { keyword: 'Islandwalk', subtypeRe: /\bIsland\b/i },
  { keyword: 'Swampwalk', subtypeRe: /\bSwamp\b/i },
  { keyword: 'Mountainwalk', subtypeRe: /\bMountain\b/i },
  { keyword: 'Forestwalk', subtypeRe: /\bForest\b/i },
]
export function escapeRegExp(str) {
  return String(str ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
export function getOracleText(card) {
  if (!card) return ''
  const base = String(card.oracle_text ?? '')
  if (!Array.isArray(card.card_faces) || card.card_faces.length === 0) return base
  const faces = card.card_faces.map((f) => f?.oracle_text ?? '').join('\n')
  return base ? `${base}\n${faces}` : faces
}
export function getCardColors(card) {
  const colors = new Set()
  if (!card || hasKeyword(card, 'Devoid')) return colors
  const rawList = Array.isArray(card.derivedColors)
    ? card.derivedColors
    : Array.isArray(card.colors)
      ? card.colors
      : Array.isArray(card.color_indicator)
        ? card.color_indicator
        : null
  if (rawList) {
    for (const entry of rawList) {
      const code = COLOR_WORD_TO_CODE[String(entry ?? '').trim().toLowerCase()]
      if (code) colors.add(code)
    }
    if (colors.size > 0 || (rawList.length === 0 && card.colors !== undefined && !card.mana_cost)) {
      return colors
    }
  }
  const manaCost = String(card.mana_cost ?? card.card_faces?.[0]?.mana_cost ?? '')
  if (manaCost) {
    for (const ch of ['W', 'U', 'B', 'R', 'G']) {
      if (manaCost.includes(ch)) colors.add(ch)
    }
  }
  return colors
}
export function parseToxicValue(card, text) {
  if (!card) return 0
  if (typeof card.toxicValue === 'number' && card.toxicValue > 0) return card.toxicValue
  for (const kw of card.keywords ?? []) {
    const m = /^(?:toxic|poisonous)\s+(\d+)$/i.exec(String(kw).trim())
    if (m) return Number(m[1])
  }
  const m = /\b(?:toxic|poisonous)\s+(\d+)\b/i.exec(text)
  return m ? Number(m[1]) : 0
}
export function isCommanderCard(card, seat = null) {
  if (!card) return false
  if (card.isCommander === true || Number.isSafeInteger(card.commanderSeatId)) return true
  if (!seat) return false
  if (seat.commanderCard?.id && card.id === seat.commanderCard.id) return true
  if (seat.partnerCommanderCard?.id && card.id === seat.partnerCommanderCard.id) return true
  if (seat.commanderCard?.name && card.name === seat.commanderCard.name) return true
  if (seat.partnerCommanderCard?.name && card.name === seat.partnerCommanderCard.name) return true
  if (Array.isArray(seat.commanderNames) && seat.commanderNames.includes(card.name)) return true
  return false
}
export function getExistingCommanderDamage(defendingSeat, attackerCard, attackingSeat = null) {
  if (!defendingSeat || !attackerCard) return 0
  if (!isCommanderCard(attackerCard, attackingSeat)) return 0
  if (attackerCard.id && typeof defendingSeat.commanderDamageByCardId?.[attackerCard.id] === 'number') {
    return Math.max(0, defendingSeat.commanderDamageByCardId[attackerCard.id])
  }
  const cd = defendingSeat.commanderDamage
  if (!cd) return Number(attackerCard.commanderDamageTo?.[defendingSeat.id] ?? 0)
  if (Array.isArray(cd)) {
    for (const entry of cd) {
      if (!entry) continue
      if ((attackerCard.id && (entry.cardId === attackerCard.id || entry.commanderId === attackerCard.id))
        || (attackerCard.name && entry.name === attackerCard.name)
        || (attackingSeat && entry.seatId === attackingSeat.id && !entry.cardId && !entry.name)) {
        return Math.max(0, Number(entry.damage ?? entry.amount ?? 0))
      }
    }
    return 0
  }
  if (typeof cd === 'object') {
    const isPartnerSlot = attackingSeat && (
      attackingSeat.partnerCommanderCard?.id === attackerCard.id
      || (attackingSeat.commanderCard?.id !== attackerCard.id
        && Array.isArray(attackingSeat.commanderIds)
        && attackingSeat.commanderIds[1] === attackerCard.id)
    )
    const slotKey = isPartnerSlot ? 'partner' : 'commander'
    const directKeys = [
      attackerCard.id,
      attackerCard.name,
      attackingSeat ? `${attackingSeat.id}:${attackerCard.id}` : null,
      attackingSeat ? `${attackingSeat.id}:${attackerCard.name}` : null,
      attackingSeat ? String(attackingSeat.id) : null,
    ].filter(Boolean)
    for (const key of directKeys) {
      const val = cd[key]
      if (typeof val === 'number' && Number.isFinite(val)) return Math.max(0, val)
      if (val && typeof val === 'object') {
        const nested = val[attackerCard.id] ?? val[attackerCard.name] ?? val[slotKey] ?? val.commander ?? val.primary ?? val.damage
        if (typeof nested === 'number' && Number.isFinite(nested)) return Math.max(0, nested)
      }
    }
  }
  return 0
}
export function getPoisonCounters(seat) {
  if (!seat) return 0
  return Math.max(0, Number(seat.poisonCounters ?? seat.poison ?? seat.counters?.poison ?? 0))
}
function extractProtectionQualities(card, text) {
  const qualities = []
  const addQuality = (raw) => {
    const q = String(raw ?? '').trim().toLowerCase().replace(/[.;,)]+$/, '')
    if (q && !qualities.includes(q)) qualities.push(q)
  }
  if (Array.isArray(card?.protectionFrom)) {
    for (const q of card.protectionFrom) addQuality(q)
  }
  for (const kw of card?.keywords ?? []) {
    const m = /^protection from (.+)$/i.exec(String(kw).trim())
    if (m) {
      for (const part of m[1].split(/\s+and\s+from\s+|\s*,\s*from\s+/i)) addQuality(part)
    }
  }
  const re = /\bprotection from ([^\n.;(]+)/gi
  let match
  while ((match = re.exec(text)) !== null) {
    const clause = match[1].replace(/\bthis turn\b.*$/i, '').trim()
    for (const part of clause.split(/\s+and\s+from\s+|\s*,\s*from\s+/i)) addQuality(part)
  }
  return qualities
}
function cardMatchesProtectionQuality(quality, targetCard, targetSeat = null) {
  if (!quality || !targetCard) return false
  if (quality === 'everything') return true
  const colors = getCardColors(targetCard)
  if (quality === 'all colors' || quality === 'colored' || quality === 'each color') return colors.size > 0
  if (quality === 'colorless') return colors.size === 0
  if (quality === 'monocolored') return colors.size === 1
  if (quality === 'multicolored') return colors.size >= 2
  for (const [code, word] of Object.entries(CODE_TO_COLOR_WORD)) {
    if ((quality === word || quality.startsWith(`${word} `)) && colors.has(code)) return true
  }
  if ((quality === 'artifacts' || quality === 'artifact' || quality === 'artifact creatures') && isArtifact(targetCard)) return true
  if ((quality === 'enchantments' || quality === 'enchantment') && isEnchantment(targetCard)) return true
  if ((quality === 'creatures' || quality === 'creature') && isCreature(targetCard)) return true
  if ((quality === 'planeswalkers' || quality === 'planeswalker') && isPlaneswalker(targetCard)) return true
  if ((quality === 'lands' || quality === 'land') && isLand(targetCard)) return true
  if ((quality === 'tokens' || quality === 'token') && (targetCard.isToken === true || /\bToken\b/i.test(targetCard.type_line ?? ''))) return true
  if ((quality === 'commanders' || quality === 'commander') && isCommanderCard(targetCard, targetSeat)) return true
  const typeLine = String(targetCard.type_line ?? '').toLowerCase()
  if (typeLine) {
    const singular = quality.endsWith('ves')
      ? `${quality.slice(0, -3)}f`
      : quality.endsWith('s') && quality.length > 3
        ? quality.slice(0, -1)
        : quality
    if (singular.length >= 3 && new RegExp(`\\b${escapeRegExp(singular)}\\b`, 'i').test(typeLine)) {
      return true
    }
  }
  return false
}
export function hasProtectionFromCard(protectedCard, protectedText, otherCard, otherSeat = null) {
  const qualities = extractProtectionQualities(protectedCard, protectedText)
  if (qualities.length === 0) return false
  return qualities.some((q) => cardMatchesProtectionQuality(q, otherCard, otherSeat))
}
export function isSelfCantBlock(blocker, turnState = null) {
  if (!blocker) return true
  if (blocker.cantBlock === true) return true
  const turnNumber = turnState?.turnNumber
  if (Number.isSafeInteger(turnNumber) && (
    blocker.cantBlockTurnNumber === turnNumber
    || blocker.cantBlockThisTurnTurnNumber === turnNumber
  )) {
    return true
  }
  if (hasKeyword(blocker, 'Decayed') || hasKeyword(blocker, "Can't block")) return true
  const text = getOracleText(blocker)
  if (!text || !/can't block/i.test(text)) return false
  const namePart = blocker.name ? `|${escapeRegExp(blocker.name)}` : ''
  const selfRe = new RegExp(
    `(?:^|[.\\n])\\s*(?:this creature|it${namePart})\\s+can't block\\b(?!\\s+(?:alone|unless|creatures\\b|except\\b))`,
    'i',
  )
  return selfRe.test(text)
}
function isAttackerUnblockable(attacker, blocker, context = {}) {
  const turnNumber = context.turnState?.turnNumber
  if (attacker.unblockable === true || attacker.cantBeBlocked === true) return true
  if (Number.isSafeInteger(turnNumber) && (
    attacker.cantBeBlockedTurnNumber === turnNumber
    || attacker.cantBeBlockedThisTurnTurnNumber === turnNumber
    || attacker.unblockableTurnNumber === turnNumber
  )) {
    return true
  }
  if (hasKeyword(attacker, 'Unblockable') || hasKeyword(attacker, "Can't be blocked")) return true
  const text = getOracleText(attacker)
  if (!text || !/can't be blocked/i.test(text)) return false
  const namePart = attacker.name ? `|${escapeRegExp(attacker.name)}` : ''
  const unconditionalRe = new RegExp(
    `(?:^|[.\\n])\\s*(?:this creature|it${namePart})\\s+can't be blocked(?=\\s*(?:this turn)?\\s*(?:[.\\n(]|$))`,
    'i',
  )
  if (unconditionalRe.test(text)) return true
  if (blocker) {
    if (/\bcan't be blocked by walls\b/i.test(text) && /\bWall\b/i.test(blocker.type_line ?? '')) return true
    const maxPow = /\bcan't be blocked by creatures with power (\d+) or greater\b/i.exec(text)
    if (maxPow && getEffectivePower(blocker) >= Number(maxPow[1])) return true
    const minPow = /\bcan't be blocked by creatures with power (\d+) or less\b/i.exec(text)
    if (minPow && getEffectivePower(blocker) <= Number(minPow[1])) return true
  }
  return false
}
function hasActiveLandwalk(attacker, attackerText, defendingSeat) {
  if (!defendingSeat) return false
  const lands = (defendingSeat.battlefieldCards ?? []).filter((c) => isLand(c))
  if (lands.length === 0) return false
  for (const { keyword, subtypeRe } of LANDWALK_CHECKS) {
    if (hasKeyword(attacker, keyword) && lands.some((l) => subtypeRe.test(l.type_line ?? '') || subtypeRe.test(l.name ?? ''))) {
      return true
    }
  }
  if ((hasKeyword(attacker, 'Nonbasic landwalk') || /\bnonbasic landwalk\b/i.test(attackerText))
    && lands.some((l) => !/\bBasic\b/i.test(l.type_line ?? ''))) {
    return true
  }
  if ((hasKeyword(attacker, 'Legendary landwalk') || /\blegendary landwalk\b/i.test(attackerText))
    && lands.some((l) => /\bLegendary\b/i.test(l.type_line ?? ''))) {
    return true
  }
  return false
}
export function canCreatureBlockAttacker(attacker, blocker, context = {}) {
  if (!attacker || !blocker || !isCreature(blocker)) return false
  if (!context.ignoreTapState && !isUntapped(blocker)) return false
  if (isSelfCantBlock(blocker, context.turnState ?? null)) return false
  if (isAttackerUnblockable(attacker, blocker, context)) return false
  const attackerText = getOracleText(attacker)
  const blockerText = getOracleText(blocker)
  if (hasActiveLandwalk(attacker, attackerText, context.defendingSeat ?? null)) return false
  if (hasKeyword(attacker, 'Flying')
    && !hasKeyword(blocker, 'Flying')
    && !hasKeyword(blocker, 'Reach')
    && !/\bcan block (?:creatures with flying|as though it had reach)\b/i.test(blockerText)) {
    return false
  }
  const attackerShadow = hasKeyword(attacker, 'Shadow')
  const blockerShadow = hasKeyword(blocker, 'Shadow')
  if (attackerShadow && !blockerShadow && !/\bcan block creatures with shadow\b/i.test(blockerText)) return false
  if (!attackerShadow && blockerShadow) return false
  if (hasKeyword(attacker, 'Horsemanship') && !hasKeyword(blocker, 'Horsemanship')) return false
  if (hasKeyword(attacker, 'Fear') || /\bcan't be blocked except by artifact creatures and\/or black creatures\b/i.test(attackerText)) {
    if (!isArtifact(blocker) && !getCardColors(blocker).has('B')) return false
  }
  if (hasKeyword(attacker, 'Intimidate') && !isArtifact(blocker)) {
    const aColors = getCardColors(attacker)
    const bColors = getCardColors(blocker)
    let shares = false
    for (const c of aColors) {
      if (bColors.has(c)) {
        shares = true
        break
      }
    }
    if (!shares) return false
  }
  if (hasKeyword(attacker, 'Skulk') && getEffectivePower(blocker) > getEffectivePower(attacker)) return false
  if (hasProtectionFromCard(attacker, attackerText, blocker, context.defendingSeat ?? null)) return false
  return true
}
export function buildCombatantProfile(card, index, seat = null, opponentSeat = null) {
  const text = getOracleText(card)
  const pow = getEffectivePower(card)
  const tou = getEffectiveToughness(card)
  const ds = hasKeyword(card, 'Double strike')
  const fs = ds || hasKeyword(card, 'First strike')
  const reg = ds || !fs
  const dt = hasKeyword(card, 'Deathtouch')
  const trample = hasKeyword(card, 'Trample')
  const ind = hasKeyword(card, 'Indestructible')
  const lifelink = hasKeyword(card, 'Lifelink')
  const infect = hasKeyword(card, 'Infect')
  const wither = infect || hasKeyword(card, 'Wither')
  const toxic = parseToxicValue(card, text)
  const menace = hasKeyword(card, 'Menace')
  const vigilance = hasKeyword(card, 'Vigilance')
  const threat = evaluatePermanentThreat(card, seat)
  const isToken = card?.isToken === true || /\bToken\b/i.test(card?.type_line ?? '')
  const isExpendableToken = isToken && pow <= 2 && tou <= 2
  const lossCost = threat * 2.6 * (isExpendableToken ? 0.42 : 1)
  const id = card?.id != null ? String(card.id) : `${card?.name ?? 'creature'}-${index}`
  const isCommander = isCommanderCard(card, seat)
  const existingCmdrDmg = isCommander && opponentSeat ? getExistingCommanderDamage(opponentSeat, card, seat) : 0
  return {
    card,
    id,
    index,
    text,
    pow,
    tou,
    strikePow: ds ? pow * 2 : pow,
    markedInitial: Math.max(0, Number(card?.damageMarked ?? card?.damage ?? 0)),
    fs,
    ds,
    reg,
    dt,
    trample,
    ind,
    lifelink,
    infect,
    wither,
    toxic,
    menace,
    vigilance,
    threat,
    isToken,
    isExpendableToken,
    lossCost,
    isCommander,
    existingCmdrDmg,
    protQualities: extractProtectionQualities(card, text),
    cantBlockAlone: /\bcan't block alone\b/i.test(text),
  }
}
function simulateOrderedProfiles(aProf, orderedBlockers, protMask) {
  let aWither = 0
  let aMarked = aProf.markedInitial
  let aDtHit = false
  let aAlive = aProf.tou > 0 && (aProf.ind || aMarked < aProf.tou)
  const n = orderedBlockers.length
  const bWither = new Int32Array(n)
  const bMarked = new Int32Array(n)
  const bDtHit = new Uint8Array(n)
  const bAlive = new Uint8Array(n)
  for (let i = 0; i < n; i += 1) {
    const bp = orderedBlockers[i]
    bMarked[i] = bp.markedInitial
    bAlive[i] = (bp.tou > 0 && (bp.ind || bp.markedInitial < bp.tou)) ? 1 : 0
  }
  let trampleDamage = 0
  let attackerLifeGained = 0
  let defenderLifeGained = 0
  let poisonDealt = 0
  const runDamageStep = (isFirstStrikeStep) => {
    const aStrikes = isFirstStrikeStep ? aProf.fs : aProf.reg
    let anyBlockerStrikes = false
    let livingCount = 0
    for (let i = 0; i < n; i += 1) {
      if (bAlive[i]) {
        livingCount += 1
        if (isFirstStrikeStep ? orderedBlockers[i].fs : orderedBlockers[i].reg) anyBlockerStrikes = true
      }
    }
    if (!(aStrikes && aAlive) && !anyBlockerStrikes) return
    let stepAttackerDealt = 0
    let stepTrample = 0
    let pendingAWither = 0
    const pendingBWither = new Int32Array(n)
    if (aStrikes && aAlive) {
      const curAPow = Math.max(0, aProf.pow - aWither)
      let rem = curAPow
      if (n === 0) {
        stepTrample = rem
        rem = 0
      } else if (livingCount === 0) {
        if (aProf.trample) stepTrample = rem
        rem = 0
      } else if (rem > 0) {
        const assigned = new Int32Array(n)
        let lastLivingIdx = -1
        for (let i = 0; i < n; i += 1) {
          if (!bAlive[i]) continue
          lastLivingIdx = i
          if (rem <= 0) continue
          const bp = orderedBlockers[i]
          const curBTou = Math.max(0, bp.tou - bWither[i])
          const alreadyLethal = bDtHit[i] === 1 || bMarked[i] >= curBTou
          let lethalNeeded = 0
          if (!alreadyLethal && curBTou > 0) {
            if (aProf.dt && !(aProf.wither && bp.ind && !aProf.trample)) lethalNeeded = 1
            else lethalNeeded = Math.max(0, curBTou - bMarked[i])
          }
          const give = Math.min(rem, lethalNeeded)
          assigned[i] += give
          rem -= give
        }
        if (rem > 0) {
          if (aProf.trample) {
            stepTrample = rem
          } else if (lastLivingIdx >= 0) {
            let sinkIdx = lastLivingIdx
            if (aProf.wither) {
              for (let i = 0; i < n; i += 1) {
                if (!bAlive[i] || !orderedBlockers[i].ind) continue
                const needed = Math.max(0, orderedBlockers[i].tou - bWither[i] - assigned[i])
                if (needed > 0 && needed <= rem) {
                  sinkIdx = i
                  break
                }
              }
            }
            assigned[sinkIdx] += rem
          }
        }
        for (let i = 0; i < n; i += 1) {
          const dmg = assigned[i]
          if (dmg <= 0) continue
          if ((protMask[i] & 1) === 0) {
            stepAttackerDealt += dmg
            if (aProf.wither) pendingBWither[i] += dmg
            else bMarked[i] += dmg
            if (aProf.dt) bDtHit[i] = 1
          }
        }
      }
      if (stepTrample > 0) {
        trampleDamage += stepTrample
        stepAttackerDealt += stepTrample
        if (aProf.infect) poisonDealt += stepTrample
        if (aProf.toxic > 0) poisonDealt += aProf.toxic
      }
      if (aProf.lifelink && stepAttackerDealt > 0) attackerLifeGained += stepAttackerDealt
    }
    // Simultaneous blocker combat damage uses pre-step power (CR 510.2) before this step's wither applies!
    if (aAlive && anyBlockerStrikes) {
      for (let i = 0; i < n; i += 1) {
        if (!bAlive[i]) continue
        const bp = orderedBlockers[i]
        if (!(isFirstStrikeStep ? bp.fs : bp.reg)) continue
        const curBPow = Math.max(0, bp.pow - bWither[i])
        if (curBPow <= 0 || (protMask[i] & 2) !== 0) continue
        if (bp.lifelink) defenderLifeGained += curBPow
        if (bp.wither) pendingAWither += curBPow
        else aMarked += curBPow
        if (bp.dt) aDtHit = true
      }
    }
    aWither += pendingAWither
    for (let i = 0; i < n; i += 1) bWither[i] += pendingBWither[i]
    if (aAlive) {
      const curATou = aProf.tou - aWither
      if (curATou <= 0 || (!aProf.ind && (aDtHit || aMarked >= curATou))) aAlive = false
    }
    for (let i = 0; i < n; i += 1) {
      if (!bAlive[i]) continue
      const bp = orderedBlockers[i]
      const curBTou = bp.tou - bWither[i]
      if (curBTou <= 0 || (!bp.ind && (bDtHit[i] === 1 || bMarked[i] >= curBTou))) bAlive[i] = 0
    }
  }
  runDamageStep(true)
  runDamageStep(false)
  const deadBlockerIds = []
  const survivingBlockerIds = []
  let killedBlockerThreat = 0
  let deadBlockerLossCost = 0
  for (let i = 0; i < n; i += 1) {
    const bp = orderedBlockers[i]
    if (bAlive[i] === 0) {
      deadBlockerIds.push(bp.id)
      killedBlockerThreat += bp.threat
      deadBlockerLossCost += bp.lossCost
    } else {
      survivingBlockerIds.push(bp.id)
    }
  }
  const lifeLossToDefender = aProf.infect ? 0 : trampleDamage
  return {
    attackerDies: !aAlive,
    deadBlockerIds,
    survivingBlockerIds,
    trampleDamage: n === 0 ? (aProf.trample ? trampleDamage : 0) : trampleDamage,
    unblockedDamage: n === 0 ? trampleDamage : 0,
    lifeLossToDefender,
    attackerLifeGained,
    defenderLifeGained,
    poisonDealt,
    optimalBlockerOrder: orderedBlockers.map((b) => b.id),
    killedBlockerThreat,
    deadBlockerLossCost,
  }
}
function scoreAttackerOrderOutcome(res, aProf, options) {
  const defLife = options?.defenderLifeTotal
  const defPoison = options?.defenderPoisonCounters ?? 0
  const cmdrDmg = aProf.existingCmdrDmg ?? options?.existingCommanderDamage ?? 0
  const isCmdr = aProf.isCommander || options?.attackerIsCommander === true
  const netLifeLoss = res.lifeLossToDefender - res.defenderLifeGained
  const killsLife = typeof defLife === 'number' && netLifeLoss >= defLife
  const killsPoison = res.poisonDealt > 0 && (defPoison + res.poisonDealt >= 10)
  const killsCmdr = isCmdr && res.lifeLossToDefender > 0 && (cmdrDmg + res.lifeLossToDefender >= 21)
  let score = res.killedBlockerThreat * 10
  if (res.attackerDies) score -= aProf.threat * 11.5
  if (killsLife || killsPoison || killsCmdr) score += 10000 + res.trampleDamage * 10
  score += res.lifeLossToDefender * (typeof defLife === 'number' && defLife <= 12 ? 4.2 : 1.7)
  score += res.poisonDealt * 3.6
  score += (res.attackerLifeGained - res.defenderLifeGained) * 0.8
  return score
}
function generateCandidateOrders(blockerProfiles, aProf) {
  const k = blockerProfiles.length
  if (k <= 1) return [blockerProfiles]
  if (k <= 4) {
    const perms = []
    const used = new Uint8Array(k)
    const cur = new Array(k)
    const dfs = (depth) => {
      if (depth === k) {
        perms.push(cur.slice())
        return
      }
      for (let i = 0; i < k; i += 1) {
        if (used[i]) continue
        used[i] = 1
        cur[depth] = blockerProfiles[i]
        dfs(depth + 1)
        used[i] = 0
      }
    }
    dfs(0)
    return perms
  }
  const lethalCost = (bp) => (aProf.dt ? 1 : Math.max(1, bp.tou))
  const byFsDangerThenRatio = blockerProfiles.slice().sort((a, b) => {
    const aKillFirst = aProf.fs && !a.fs && a.pow > 0 ? 1 : 0
    const bKillFirst = aProf.fs && !b.fs && b.pow > 0 ? 1 : 0
    if (aKillFirst !== bKillFirst) return bKillFirst - aKillFirst
    return (b.threat / lethalCost(b)) - (a.threat / lethalCost(a))
  })
  const byRatio = blockerProfiles.slice().sort((a, b) => (b.threat / lethalCost(b)) - (a.threat / lethalCost(a)))
  const byLowestToughness = blockerProfiles.slice().sort((a, b) => lethalCost(a) - lethalCost(b) || b.threat - a.threat)
  const byHighestThreat = blockerProfiles.slice().sort((a, b) => b.threat - a.threat)
  return [blockerProfiles, byFsDangerThenRatio, byRatio, byLowestToughness, byHighestThreat]
}
export function simulateProfilesWithOptimalOrder(aProf, blockerProfiles, options = {}) {
  if (blockerProfiles.length === 0) {
    const strike = aProf.strikePow
    const poison = (aProf.infect ? strike : 0)
      + (aProf.toxic > 0 && strike > 0 ? (aProf.ds ? aProf.toxic * 2 : aProf.toxic) : 0)
    return {
      attackerDies: false,
      deadBlockerIds: [],
      survivingBlockerIds: [],
      trampleDamage: aProf.trample ? strike : 0,
      unblockedDamage: strike,
      lifeLossToDefender: aProf.infect ? 0 : strike,
      attackerLifeGained: aProf.lifelink ? strike : 0,
      defenderLifeGained: 0,
      poisonDealt: poison,
      optimalBlockerOrder: [],
      killedBlockerThreat: 0,
      deadBlockerLossCost: 0,
    }
  }
  const orders = options.respectOrder === true || blockerProfiles.length === 1
    ? [blockerProfiles]
    : generateCandidateOrders(blockerProfiles, aProf)
  let protCache = null
  const anyProt = aProf.protQualities.length > 0 || blockerProfiles.some((bp) => bp.protQualities.length > 0)
  if (anyProt) {
    protCache = new Map()
    for (const bp of blockerProfiles) {
      let bits = 0
      if (bp.protQualities.some((q) => cardMatchesProtectionQuality(q, aProf.card, options.attackingSeat ?? null))) bits |= 1
      if (aProf.protQualities.some((q) => cardMatchesProtectionQuality(q, bp.card, options.defendingSeat ?? null))) bits |= 2
      protCache.set(bp, bits)
    }
  }
  const emptyMask = new Uint8Array(blockerProfiles.length)
  if (orders.length === 1) {
    const protMask = protCache
      ? Uint8Array.from(orders[0], (bp) => protCache.get(bp) ?? 0)
      : emptyMask
    return simulateOrderedProfiles(aProf, orders[0], protMask)
  }
  let bestRes = null
  let bestScore = -Infinity
  for (const order of orders) {
    let protMask = emptyMask
    if (protCache) {
      protMask = new Uint8Array(order.length)
      for (let i = 0; i < order.length; i += 1) protMask[i] = protCache.get(order[i]) ?? 0
    }
    const res = simulateOrderedProfiles(aProf, order, protMask)
    const sc = scoreAttackerOrderOutcome(res, aProf, options)
    if (sc > bestScore) {
      bestScore = sc
      bestRes = res
    }
  }
  return bestRes
}
export function simulateMultiBlockExchange(attacker, blockers = [], options = {}) {
  if (!attacker) {
    return {
      attackerDies: false,
      deadBlockerIds: [],
      survivingBlockerIds: [],
      trampleDamage: 0,
      attackerLifeGained: 0,
      defenderLifeGained: 0,
      poisonDealt: 0,
      optimalBlockerOrder: [],
    }
  }
  const aProf = buildCombatantProfile(attacker, 0, options.attackingSeat ?? null, options.defendingSeat ?? null)
  if (typeof options.existingCommanderDamage === 'number') aProf.existingCmdrDmg = options.existingCommanderDamage
  if (options.attackerIsCommander === true) aProf.isCommander = true
  const list = Array.isArray(blockers) ? blockers.filter(Boolean) : []
  const seenNames = new Map()
  for (const b of list) {
    if (b?.name) seenNames.set(b.name, (seenNames.get(b.name) ?? 0) + 1)
  }
  const bProfiles = list.map((b, idx) => {
    const prof = buildCombatantProfile(b, idx, options.defendingSeat ?? null, null)
    if (b?.id == null && b?.name && seenNames.get(b.name) === 1) prof.id = String(b.name)
    return prof
  })
  const res = simulateProfilesWithOptimalOrder(aProf, bProfiles, options)
  return {
    attackerDies: res.attackerDies,
    deadBlockerIds: res.deadBlockerIds,
    survivingBlockerIds: res.survivingBlockerIds,
    trampleDamage: res.trampleDamage,
    attackerLifeGained: res.attackerLifeGained,
    defenderLifeGained: res.defenderLifeGained,
    poisonDealt: res.poisonDealt,
    optimalBlockerOrder: res.optimalBlockerOrder,
  }
}

export function isCardForcedToAttack(card, turnState, failedKeys) {
  if (!card) return false
  return card.mustAttackTurnNumber === turnState?.turnNumber
    || card.mustAttackThisTurnTurnNumber === turnState?.turnNumber
    || card.mustAttackCombat === true
    || card.mustAttack === true
    || card.goaded === true
    || Boolean(card.mustAttackPlayer)
    || (Array.isArray(card.goadedBySeatIds) && card.goadedBySeatIds.length > 0)
    || /\battacks each (?:combat|turn) if able\b/i.test(getOracleText(card))
    || Boolean(turnState?.attackerCorrectionRequired)
    || failedKeys.has('pass-priority:combat-decl')
}

export function isFragileDorkOrEngine(prof) {
  const card = prof.card
  const text = prof.text
  if ((card?.landManaAbilityOptions?.length ?? 0) > 0 && prof.pow <= 1) return true
  if ((card?.landActivatedAbilities ?? []).some((a) => a?.manaAbility === true) && prof.pow <= 1) return true
  if (/\{T\}:\s*Add\b/i.test(text) && prof.pow <= 1) return true
  if (/\{T\}:\s*(?:Create|Draw|Destroy|Exile|Search|Put|Return)\b/i.test(text) && prof.pow <= 3) return true
  const hasAttackTrigger = /\bwhenever (?:this creature|it|[A-Z][^,\n]{1,35}) attacks\b/i.test(text)
  return !hasAttackTrigger && prof.pow <= 1 && prof.tou <= 2 && (/\bwhenever\b|\bat the beginning of\b/i.test(text) || /\{T\}:/i.test(text))
}

export function estimateCrackBackRisk(seats, turnState, mySeatId, tappedAttackerIds = [], options = {}) {
  const mySeat = seats.find((s) => s.id === mySeatId)
  if (!mySeat) {
    return {
      myLife: 0, availableBlockerIds: [], availableBlockerCount: 0, rawOpponentPower: 0,
      expectedCrackBackDamage: 0, maxSingleOpponentDamage: 0, expectedCrackBackPoison: 0,
      commanderLethalRisk: false, poisonLethalRisk: false,
      isLethalCrackBack: false, isNearLethalCrackBack: false, perOpponent: [],
    }
  }
  const eliminatedSet = options.eliminatedOpponentIds ?? new Set()
  const deadOppCards = options.deadOpponentCardIds ?? null
  const myLife = Math.max(0, (mySeat.lifeTotal ?? 40) + (options.lifeDelta ?? 0))
  const myPoison = getPoisonCounters(mySeat)
  const tappedSet = new Set(tappedAttackerIds)
  const myAvailableBlockers = (mySeat.battlefieldCards ?? []).filter((c) => {
    if (!isCreature(c) || isSelfCantBlock(c, null)) return false
    return tappedSet.has(c.id) ? (hasKeyword(c, 'Vigilance') && isUntapped(c)) : isUntapped(c)
  })
  const opponents = seats.filter(
    (s) => s.occupied !== false && !s.isEliminated && s.id !== mySeatId && !eliminatedSet.has(s.id),
  )
  let rawOpponentPower = 0, maxSingleOpponentDamage = 0, otherOpponentsDamageSum = 0, maxSinglePoison = 0
  let commanderLethalRisk = false, poisonLethalRisk = false
  const perOpponent = []
  for (const opp of opponents) {
    const oppAttackers = (opp.battlefieldCards ?? [])
      .filter((c) => {
        if (!isCreature(c) || hasKeyword(c, 'Defender') || deadOppCards?.has(c.id)) return false
        if (!isUntapped(c) && ((c.counters?.stun ?? 0) > 0 || c.doesNotUntapNextUntapStep === true)) return false
        return getEffectivePower(c) > 0 || parseToxicValue(c, getOracleText(c)) > 0
      })
      .map((c, idx) => buildCombatantProfile(c, idx, opp, mySeat))
      .sort((a, b) => b.strikePow - a.strikePow)
    const oppRaw = oppAttackers.reduce((s, p) => s + p.strikePow, 0)
    rawOpponentPower += oppRaw
    const usedBlockerIds = new Set()
    let oppDamageThrough = 0, oppPoisonThrough = 0, oppCmdrLethal = false
    for (const atkProf of oppAttackers) {
      const legalBlockers = myAvailableBlockers.filter(
        (b) => !usedBlockerIds.has(b.id) && canCreatureBlockAttacker(atkProf.card, b, {
          defendingSeat: mySeat, attackingSeat: opp, turnState, ignoreTapState: true,
        }),
      )
      const needed = atkProf.menace ? 2 : 1
      if (legalBlockers.length < needed) {
        if (!atkProf.infect) oppDamageThrough += atkProf.strikePow
        else oppPoisonThrough += atkProf.strikePow
        if (atkProf.toxic > 0 && atkProf.strikePow > 0) oppPoisonThrough += atkProf.ds ? atkProf.toxic * 2 : atkProf.toxic
        if (atkProf.isCommander && !atkProf.infect && atkProf.existingCmdrDmg + atkProf.strikePow >= 21) oppCmdrLethal = true
      } else {
        legalBlockers.sort((a, b) => getEffectiveToughness(b) - getEffectiveToughness(a))
        let absorbed = 0
        for (const cb of legalBlockers.slice(0, needed)) {
          usedBlockerIds.add(cb.id)
          absorbed += atkProf.dt ? 1 : Math.max(1, getEffectiveToughness(cb))
        }
        const trampleOver = atkProf.trample ? Math.max(0, atkProf.strikePow - absorbed) : 0
        if (trampleOver > 0) {
          if (!atkProf.infect) oppDamageThrough += trampleOver
          else oppPoisonThrough += trampleOver
          if (atkProf.toxic > 0) oppPoisonThrough += atkProf.toxic
          if (atkProf.isCommander && !atkProf.infect && atkProf.existingCmdrDmg + trampleOver >= 21) oppCmdrLethal = true
        }
      }
    }
    if (oppDamageThrough >= maxSingleOpponentDamage) {
      otherOpponentsDamageSum += maxSingleOpponentDamage
      maxSingleOpponentDamage = oppDamageThrough
    } else otherOpponentsDamageSum += oppDamageThrough
    if (oppPoisonThrough > maxSinglePoison) maxSinglePoison = oppPoisonThrough
    if (oppCmdrLethal) commanderLethalRisk = true
    if (myPoison + oppPoisonThrough >= 10) poisonLethalRisk = true
    perOpponent.push({
      seatId: opp.id, rawPower: oppRaw, unblockedDamage: oppDamageThrough,
      poisonThrough: oppPoisonThrough, commanderLethal: oppCmdrLethal,
    })
  }
  const expectedCrackBackDamage = Math.round((maxSingleOpponentDamage + otherOpponentsDamageSum * 0.55) * 10) / 10
  const isLethalCrackBack = opponents.length > 0 && (
    maxSingleOpponentDamage >= myLife || expectedCrackBackDamage >= myLife || commanderLethalRisk || poisonLethalRisk
  )
  const isNearLethalCrackBack = isLethalCrackBack || (
    opponents.length > 0 && expectedCrackBackDamage > 0 && (myLife - expectedCrackBackDamage <= 4)
  )
  return {
    myLife, availableBlockerIds: myAvailableBlockers.map((b) => b.id),
    availableBlockerCount: myAvailableBlockers.length, rawOpponentPower,
    expectedCrackBackDamage, maxSingleOpponentDamage, expectedCrackBackPoison: maxSinglePoison,
    commanderLethalRisk, poisonLethalRisk, isLethalCrackBack, isNearLethalCrackBack, perOpponent,
  }
}
