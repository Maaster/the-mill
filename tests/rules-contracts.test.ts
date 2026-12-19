import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { PENDING_KEYWORD_CHOICE_KINDS } from '../shared/pending-choice-kinds.ts'
import { getPendingRulesChoiceForSeat, getPublicStackObject, getPublicTurnState } from '../server/table-view.mjs'

function getServerModulePaths(directory: string): string[] {
  return readdirSync(resolve(process.cwd(), directory), { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (directory === 'server' && entry.name === 'card-scripts') return []
        return getServerModulePaths(path)
      }
      return entry.isFile() && entry.name.endsWith('.mjs') ? [path] : []
    })
}

const choiceSourceFiles = ['server.mjs', ...getServerModulePaths('server')]

function getStaticPropertyName(name: ts.PropertyName | undefined) {
  if (name && (ts.isIdentifier(name) || ts.isStringLiteral(name))) return name.text
  return null
}

function getObjectProperty(object: ts.Expression, propertyName: string) {
  if (!ts.isObjectLiteralExpression(object)) return undefined
  return object.properties.find((property) =>
    ts.isPropertyAssignment(property)
    && getStaticPropertyName(property.name) === propertyName)
}

function addChoiceObjectExpression(
  generatedKinds: Set<string>,
  unresolvedProducers: string[],
  expression: ts.Expression | undefined,
  sourceFile: ts.SourceFile,
) {
  if (!expression) {
    unresolvedProducers.push(`${sourceFile.fileName}: missing choice object`)
  } else if (ts.isParenthesizedExpression(expression)
    || ts.isAsExpression(expression)
    || ts.isSatisfiesExpression(expression)) {
    addChoiceObjectExpression(generatedKinds, unresolvedProducers, expression.expression, sourceFile)
  } else if (ts.isConditionalExpression(expression)) {
    addChoiceObjectExpression(generatedKinds, unresolvedProducers, expression.whenTrue, sourceFile)
    addChoiceObjectExpression(generatedKinds, unresolvedProducers, expression.whenFalse, sourceFile)
  } else if (ts.isObjectLiteralExpression(expression)) {
    const kind = getObjectProperty(expression, 'kind')
    if (kind && ts.isPropertyAssignment(kind)) {
      addKindExpression(generatedKinds, unresolvedProducers, kind.initializer, sourceFile)
    } else if (!expression.properties.some(ts.isSpreadAssignment)) {
      unresolvedProducers.push(`${sourceFile.fileName}: ${expression.getText(sourceFile)}`)
    }
  } else {
    unresolvedProducers.push(`${sourceFile.fileName}: ${expression.getText(sourceFile)}`)
  }
}

function addKindExpression(
  generatedKinds: Set<string>,
  unresolvedProducers: string[],
  expression: ts.Expression | undefined,
  sourceFile: ts.SourceFile,
) {
  if (!expression) {
    unresolvedProducers.push(`${sourceFile.fileName}: missing choice kind`)
    return
  }
  if (ts.isParenthesizedExpression(expression)
    || ts.isAsExpression(expression)
    || ts.isSatisfiesExpression(expression)) {
    addKindExpression(generatedKinds, unresolvedProducers, expression.expression, sourceFile)
  } else if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
    generatedKinds.add(expression.text)
  } else if (ts.isConditionalExpression(expression)) {
    addKindExpression(generatedKinds, unresolvedProducers, expression.whenTrue, sourceFile)
    addKindExpression(generatedKinds, unresolvedProducers, expression.whenFalse, sourceFile)
  } else {
    unresolvedProducers.push(`${sourceFile.fileName}: ${expression.getText(sourceFile)}`)
  }
}

function collectGeneratedChoiceKinds(sources: Iterable<{ path: string; source: string }>) {
  const generatedKinds = new Set<string>()
  const unresolvedProducers: string[] = []
  for (const { path, source } of sources) {
    if (!/\b(?:pendingChoice|beginKeywordChoice|pendingKeywordChoice)\b/.test(source)) continue
    const sourceFile = ts.createSourceFile(
      path,
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS,
    )
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const callee = ts.isIdentifier(node.expression)
          ? node.expression.text
          : ts.isPropertyAccessExpression(node.expression)
            ? node.expression.name.text
            : null
        if (callee === 'pendingChoice') {
          addKindExpression(generatedKinds, unresolvedProducers, node.arguments[2], sourceFile)
        } else if (callee === 'beginKeywordChoice') {
          addChoiceObjectExpression(
            generatedKinds,
            unresolvedProducers,
            node.arguments[1],
            sourceFile,
          )
        }
      } else if (ts.isBinaryExpression(node)
        && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isPropertyAccessExpression(node.left)
        && node.left.name.text === 'pendingKeywordChoice'
        && (ts.isObjectLiteralExpression(node.right) || ts.isConditionalExpression(node.right))) {
        addChoiceObjectExpression(generatedKinds, unresolvedProducers, node.right, sourceFile)
      } else if (ts.isPropertyAssignment(node)
        && getStaticPropertyName(node.name) === 'pendingKeywordChoice') {
        if (ts.isObjectLiteralExpression(node.initializer)
          || ts.isConditionalExpression(node.initializer)) {
          addChoiceObjectExpression(generatedKinds, unresolvedProducers, node.initializer, sourceFile)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
  }
  return { generatedKinds, unresolvedProducers }
}

function getUnregisteredChoiceKinds(generatedKinds: Iterable<string>) {
  const registeredKinds = new Set<string>(PENDING_KEYWORD_CHOICE_KINDS)
  return [...generatedKinds]
    .filter((kind) => !registeredKinds.has(kind))
    .sort()
}

function getRegisteredInstructionTypes() {
  const sourceFile = ts.createSourceFile(
    'rules-instructions.mjs',
    readFileSync(resolve(process.cwd(), 'server', 'rules-instructions.mjs'), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  )
  let instructionTypes: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.name.text === 'INSTRUCTION_TYPES'
      && node.initializer
      && ts.isNewExpression(node.initializer)
      && node.initializer.arguments?.[0]
      && ts.isArrayLiteralExpression(node.initializer.arguments[0])) {
      instructionTypes = node.initializer.arguments[0].elements.map((entry) =>
        ts.isStringLiteral(entry) ? entry.text : entry.getText(sourceFile))
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return instructionTypes
}

function getResolutionInstructionDispatchTypes() {
  const sourceFile = ts.createSourceFile(
    'rules-resolution.mjs',
    readFileSync(resolve(process.cwd(), 'server', 'rules-resolution.mjs'), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  )
  const instructionTypes = new Set<string>()
  const isInstructionTypeAccess = (expression: ts.Expression) =>
    ts.isPropertyAccessExpression(expression)
    && expression.name.text === 'type'
    && ts.isIdentifier(expression.expression)
    && expression.expression.text === 'instruction'
  const visit = (node: ts.Node) => {
    if (ts.isBinaryExpression(node)
      && (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
        || node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken
        || node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken
        || node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsToken)) {
      if (isInstructionTypeAccess(node.left)
        && (ts.isStringLiteral(node.right) || ts.isNoSubstitutionTemplateLiteral(node.right))) {
        instructionTypes.add(node.right.text)
      } else if (isInstructionTypeAccess(node.right)
        && (ts.isStringLiteral(node.left) || ts.isNoSubstitutionTemplateLiteral(node.left))) {
        instructionTypes.add(node.left.text)
      }
    } else if (ts.isSwitchStatement(node) && isInstructionTypeAccess(node.expression)) {
      for (const clause of node.caseBlock.clauses) {
        if (ts.isCaseClause(clause)
          && (ts.isStringLiteral(clause.expression)
            || ts.isNoSubstitutionTemplateLiteral(clause.expression))) {
          instructionTypes.add(clause.expression.text)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return [...instructionTypes].sort()
}

function getConcreteInstructionTypes() {
  const sourceFile = ts.createSourceFile(
    'models.ts',
    readFileSync(resolve(process.cwd(), 'src', 'models.ts'), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  )
  const instructionTypes: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isTypeAliasDeclaration(node)
      && node.name.text === 'RulesEffectInstruction') {
      const members = ts.isUnionTypeNode(node.type) ? node.type.types : [node.type]
      for (const member of members) {
        if (!ts.isTypeLiteralNode(member)) continue
        const typeProperty = member.members.find((property) =>
          ts.isPropertySignature(property)
          && getStaticPropertyName(property.name) === 'type')
        if (!typeProperty || !ts.isPropertySignature(typeProperty) || !typeProperty.type) continue
        const types = ts.isUnionTypeNode(typeProperty.type)
          ? typeProperty.type.types
          : [typeProperty.type]
        for (const type of types) {
          if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) {
            instructionTypes.push(type.literal.text)
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return instructionTypes
}

describe('rules contracts', () => {
  it('keeps the persistence registry aligned with its TypeScript kind contract', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'shared', 'pending-choice-kinds.ts'),
      'utf8',
    )
    expect(source).toMatch(/export type PendingKeywordChoiceKind\s*=\s*\(typeof PENDING_KEYWORD_CHOICE_KINDS\)\[number\]/)
    expect(PENDING_KEYWORD_CHOICE_KINDS.length).toBeGreaterThan(0)
    expect(new Set(PENDING_KEYWORD_CHOICE_KINDS).size).toBe(PENDING_KEYWORD_CHOICE_KINDS.length)
  })

  it('keeps the registered instruction discriminants unique', () => {
    const instructionTypes = getRegisteredInstructionTypes()
    expect(instructionTypes.length).toBeGreaterThan(0)
    expect(new Set(instructionTypes).size).toBe(instructionTypes.length)
  })

  it('does not dispatch instruction types rejected by the runtime registry', () => {
    const registeredTypes = new Set(getRegisteredInstructionTypes())
    const unregisteredTypes = getResolutionInstructionDispatchTypes()
      .filter((type) => !registeredTypes.has(type))
    expect(unregisteredTypes).toEqual([])
  })

  it('does not model instruction discriminants that the runtime rejects', () => {
    const registeredTypes = new Set(getRegisteredInstructionTypes())
    const staleTypes = getConcreteInstructionTypes()
      .filter((type) => !registeredTypes.has(type))
    expect(staleTypes).toEqual([])
  })

  it('registers every statically generated pending-choice kind for persistence', () => {
    const { generatedKinds, unresolvedProducers } = collectGeneratedChoiceKinds(
      choiceSourceFiles.map((path) => ({
        path,
        source: readFileSync(resolve(process.cwd(), path), 'utf8'),
      })),
    )
    expect(unresolvedProducers).toEqual([])
    expect([...generatedKinds].sort()).toEqual([...PENDING_KEYWORD_CHOICE_KINDS].sort())
    expect(getUnregisteredChoiceKinds(generatedKinds)).toEqual([])
    // It parses every choice source file (about 5 s alone); under a full
    // parallel run the 45 s limit was hit under heavy 8-worker CPU load.
  }, 90_000)

  it('detects unregistered choices generated in nested choice domains', () => {
    const unregisteredNestedKind = collectGeneratedChoiceKinds([
      {
        path: 'server/rules-choice-domains/nested-fixture.mjs',
        source: "pendingChoice(turnState, stackObject, 'unregistered-nested-choice', chooserSeatId, {})",
      },
    ])
    expect(getUnregisteredChoiceKinds(unregisteredNestedKind.generatedKinds))
      .toContain('unregistered-nested-choice')

    const dynamicNestedKind = collectGeneratedChoiceKinds([
      {
        path: 'server/rules-choice-domains/dynamic-fixture.mjs',
        source: 'pendingChoice(turnState, stackObject, choiceKind, chooserSeatId, {})',
      },
    ])
    expect(dynamicNestedKind.unresolvedProducers).toEqual([
      'server/rules-choice-domains/dynamic-fixture.mjs: choiceKind',
    ])
  })

  it('keeps pending choices private to their eligible chooser', () => {
    const choice = {
      kind: 'effect-decision',
      chooserSeatId: 1,
      decision: { type: 'chooseObjects', prompt: 'Choose a card',
        options: [{ value: 'hidden-card', label: 'Hidden Card' }] },
    }
    const inaccessibleSeat = { id: 1 }
    const otherSeat = { id: 2 }
    const eligibleSeat = { id: 1 }
    const canActForSeat = (seat: { id: number }) => seat === eligibleSeat

    expect(getPendingRulesChoiceForSeat(
      inaccessibleSeat, choice, canActForSeat,
    )).toBeNull()
    expect(getPendingRulesChoiceForSeat(
      otherSeat, choice, canActForSeat,
    )).toBeNull()
    expect(getPendingRulesChoiceForSeat(
      eligibleSeat, choice, canActForSeat,
    )).toBe(choice)

    const publicState = getPublicTurnState({
      pendingKeywordChoice: choice,
      prioritySeatId: 1,
    })
    expect(publicState).toEqual({ prioritySeatId: 1 })
  })

  it("keeps a paused effect's decision and bindings off the public stack", () => {
    const paused = { id: 'stack-1', kind: 'activatedAbility', instructions: [
      { type: 'lookAtTopCardsSelectToHand', amount: 3,
        effectContinuation: { pending: { type: 'chooseObjects' }, bindings: { looked: [{ cardId: 'hidden-card' }] } } },
      { type: 'drawCards', count: 1 },
    ] }
    const shown = getPublicStackObject(paused)
    expect(JSON.stringify(shown)).not.toContain('hidden-card')
    expect(shown.instructions).toEqual([{ type: 'lookAtTopCardsSelectToHand', amount: 3 }, { type: 'drawCards', count: 1 }])
    // The server's own stack object is unchanged.
    expect(paused.instructions[0].effectContinuation).toBeDefined()
    const plain = { id: 'stack-2', instructions: [{ type: 'drawCards', count: 1 }] }
    expect(getPublicStackObject(plain)).toBe(plain)
  })

})
