// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { answerLabel, createActivationDialog, stepError } from '../src/ui/prompt-dialog.ts'

// The activation dialog: each choice of an activation asked in turn, with
// Continue enabled only for a valid answer.

describe('activation dialog answers', () => {
  it('checks each kind of step', () => {
    const one = { kind: 'one' as const, question: 'Choose a mode:', options: ['A', 'B'] }
    expect(stepError(one, 1)).toBeNull()
    expect(stepError(one, -1)).not.toBeNull()
    expect(stepError({ ...one, noneLabel: 'No target' }, -1)).toBeNull()
    const many = { kind: 'many' as const, question: 'Choose', options: ['A', 'B', 'C'], min: 2, max: 2 }
    expect(stepError(many, [0, 2])).toBeNull()
    expect(stepError(many, [0])).toBe('Choose exactly 2.')
    expect(stepError({ ...many, check: (indexes: number[]) => indexes.includes(1) ? 'Not B.' : null }, [0, 1])).toBe('Not B.')
    const number = { kind: 'number' as const, question: 'X', min: 1, max: 5 }
    expect(stepError(number, 5)).toBeNull()
    expect(stepError(number, 0)).not.toBeNull()
    expect(stepError(number, 2.5)).not.toBeNull()
    const colors = { kind: 'colors' as const, question: 'Colors', colors: [{ id: 'red', label: 'Red' }, { id: 'blue', label: 'Blue' }],
      count: 2, distinct: true }
    expect(stepError(colors, ['red', 'blue'])).toBeNull()
    expect(stepError(colors, ['red', 'red'])).toBe('Choose different colors.')
    expect(stepError({ ...colors, distinct: false }, ['red', 'red'])).toBeNull()
    expect(stepError({ kind: 'text', question: 'Name' }, '  ')).not.toBeNull()
    const divide = { kind: 'divide' as const, question: 'Divide', amount: 3, labels: ['Bear', 'Seat 2'] }
    expect(stepError(divide, [2, 1])).toBeNull()
    expect(stepError(divide, [3, 0])).not.toBeNull()
    expect(stepError(divide, [1, 1])).toBe('The shares add up to 2, not 3.')
    const counters = { kind: 'counters' as const, question: 'Remove', types: [{ label: '+1/+1', max: 2 }, { label: 'charge', max: 1 }], total: 2 }
    expect(stepError(counters, [1, 1])).toBeNull()
    expect(stepError(counters, [0, 2])).not.toBeNull()
    expect(answerLabel(counters, [1, 1])).toBe('1 +1/+1, 1 charge')
    expect(answerLabel(divide, [2, 1])).toBe('Bear: 2, Seat 2: 1')
  })
})

describe('activation dialog', () => {
  const setup = () => {
    document.body.replaceChildren()
    const dialog = createActivationDialog(document)
    const element = document.querySelector('dialog')!
    return { dialog, element }
  }

  it('answers a choose-one step with one click and lists the answer', async () => {
    const { dialog, element } = setup()
    dialog.open("Siege-Gang Commander's ability")
    const answer = dialog.ask({ kind: 'one', question: 'Choose a target:', options: ['Grizzly Bears — Seat 2', 'Seat 2 — player'] })
    const buttons = [...element.querySelectorAll<HTMLButtonElement>('.rules-cast-target')]
    expect(buttons.map((button) => button.textContent)).toEqual(['Grizzly Bears — Seat 2', 'Seat 2 — player'])
    buttons[1].click()
    expect(await answer).toBe(1)
    expect(element.querySelector('.rules-activate-answers')?.textContent).toContain('Choose a target: Seat 2 — player')
  })

  it('enables Continue only once the checked count is right', async () => {
    const { dialog, element } = setup()
    dialog.open('Tradewind Rider')
    const answer = dialog.ask({ kind: 'many', question: 'Tap two untapped creatures you control: choose 2.',
      options: ['Grizzly Bears', 'Llanowar Elves', 'Goblin Piker'], min: 2, max: 2 })
    const boxes = [...element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    const submit = element.querySelector<HTMLButtonElement>('.rules-activate-continue')!
    expect(submit.disabled).toBe(true)
    boxes[0].checked = true
    boxes[0].dispatchEvent(new Event('change'))
    expect(submit.disabled).toBe(true)
    expect(element.querySelector('.rules-activate-status')?.textContent).toBe('Choose exactly 2.')
    boxes[2].checked = true
    boxes[2].dispatchEvent(new Event('change'))
    expect(submit.disabled).toBe(false)
    element.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(await answer).toEqual([0, 2])
  })

  it('reads a number, colors and divided shares', async () => {
    const { dialog, element } = setup()
    dialog.open('Test')
    const x = dialog.ask({ kind: 'number', question: 'Choose X.', min: 0, max: 5, initial: 1 })
    const input = element.querySelector<HTMLInputElement>('input[type="number"]')!
    input.value = '7'
    input.dispatchEvent(new Event('input'))
    expect(element.querySelector<HTMLButtonElement>('.rules-activate-continue')!.disabled).toBe(true)
    input.value = '4'
    input.dispatchEvent(new Event('input'))
    element.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(await x).toBe(4)

    const pair = dialog.ask({ kind: 'colors', question: 'Choose two different colors:', count: 2, distinct: true,
      colors: [{ id: 'white', label: 'White' }, { id: 'blue', label: 'Blue' }, { id: 'red', label: 'Red' }] })
    const selects = [...element.querySelectorAll<HTMLSelectElement>('select')]
    selects[1].value = 'red'
    selects[1].dispatchEvent(new Event('change'))
    element.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(await pair).toEqual(['white', 'red'])

    const shares = dialog.ask({ kind: 'divide', question: 'Divide 3:', amount: 3, labels: ['Bear', 'Seat 2'] })
    expect([...element.querySelectorAll<HTMLInputElement>('input[type="number"]')].map((field) => field.value)).toEqual(['2', '1'])
    element.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(await shares).toEqual([2, 1])
    expect(element.querySelectorAll('.rules-activate-answers li')).toHaveLength(3)
  })

  it('resolves null when cancelled, and starts empty when opened again', async () => {
    const { dialog, element } = setup()
    dialog.open('Test')
    const answer = dialog.ask({ kind: 'text', question: 'Choose a card name:' })
    element.querySelector<HTMLButtonElement>('.dialog-close')!.click()
    expect(await answer).toBeNull()
    dialog.open('Again')
    expect(element.querySelectorAll('.rules-activate-answers li')).toHaveLength(0)
    expect(element.querySelector('h2')?.textContent).toBe('Again')
  })
})
