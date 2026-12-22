import '@testing-library/jest-dom/vitest'
import { createElement } from 'react'
import { vi } from 'vitest'

// NumberFlow draws its digits in a shadow root that jsdom cannot show: tests get the plain number instead
vi.mock('@number-flow/react', () => ({
  default: ({ value, format, locales, prefix = '', trend: _, ...props }: { value: number; format?: Intl.NumberFormatOptions; locales?: string; prefix?: string; trend?: number }) =>
    createElement('span', props, prefix + new Intl.NumberFormat(locales ?? 'en-US', format).format(value)),
}))

// jsdom has none; popovers and tooltips use it to follow their button
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
// jsdom has none; pop-ups ask it for the system theme
globalThis.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia
