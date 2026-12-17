import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { FileInput } from './FileInput'

it('shows the chosen file name and passes the change on', () => {
  const onChange = vi.fn()
  render(<FileInput aria-label="Firmware file" onChange={onChange} />)
  expect(screen.getByText('Choose a file')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Firmware file'), { target: { files: [new File(['x'], 'tank.bin')] } })
  expect(screen.getByText('tank.bin')).toBeInTheDocument()
  expect(onChange).toHaveBeenCalledOnce()
})
