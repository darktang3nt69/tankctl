import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { TempCard } from './TempCard'

it('rolls the temperature reading', () => {
  const { container } = render(<TempCard value={27.4} limits={null} />)
  expect(container.querySelector('[data-slot="number-flow"]')?.textContent).toBe('27.4')
})
