import { expect, it } from 'vitest'
import { newer } from './BoardLine'

it('compares versions by number, not as text', () => {
  expect([newer('3.0.10', '3.0.9'), newer('3.0.9', '3.0.10'), newer('3.1.0', '3.1.0'), newer('4.0.0', '3.9.9')]).toEqual([true, false, false, true])
})
