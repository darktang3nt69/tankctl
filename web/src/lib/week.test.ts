import { expect, it } from 'vitest'
import { fit } from './photo'
import { weekTiles } from './week'

it('puts the week into words', () => {
  expect(weekTiles({ fed: 1, on_s: { pump: 90 * 3600 + 1800, light: 1500 }, offline_s: 0 })).toEqual([['Fed', '1 time'], ['Pump on', '91 h'], ['Light on', '25 min'], ['Offline', 'not at all']])
  expect(weekTiles({ fed: 3, on_s: {}, offline_s: 7200 })).toEqual([['Fed', '3 times'], ['Offline', '2 h']])
})
it('shrinks a picture to fit, never grows it', () => {
  expect(fit(4000, 3000, 1280)).toEqual([1280, 960])
  expect(fit(3000, 4000, 1280)).toEqual([960, 1280])
  expect(fit(400, 300, 1280)).toEqual([400, 300])
})
