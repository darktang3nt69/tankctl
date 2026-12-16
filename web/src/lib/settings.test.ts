import { describe, expect, it } from 'vitest'
import { ago } from './status'
import { backupLabel, backupNudge, bytes, passwordProblem, setupSteps, tokenProblem, uptimeText } from './settings'

describe('passwordProblem', () => {
  it('needs all three fields', () => expect(passwordProblem('', 'abcdefgh', 'abcdefgh')).toBe('Enter your current password.'))
  it('short', () => expect(passwordProblem('old', 'short', 'short')).toBe('Use at least 8 characters.'))
  it('mismatch', () => expect(passwordProblem('old', 'abcdefgh', 'abcdefgx')).toBe('The two new passwords are different.'))
  it('same as old', () => expect(passwordProblem('abcdefgh', 'abcdefgh', 'abcdefgh')).toBe('Choose a password you have not used just now.'))
  it('fine', () => expect(passwordProblem('old-password', 'abcdefgh', 'abcdefgh')).toBeNull())
})

describe('tokenProblem', () => {
  it('empty', () => expect(tokenProblem('  ', [])).toBe('Give the token a name.'))
  it('duplicate', () => expect(tokenProblem('laptop', ['laptop'])).toBe('A token with that name exists already.'))
  it('too odd', () => expect(tokenProblem('a/b', [])).toBe('Use letters, numbers, dash or underscore.'))
  it('fine', () => expect(tokenProblem('laptop-1', ['phone'])).toBeNull())
})

describe('bytes', () => {
  it('sizes', () => { expect(bytes(0)).toBe('0 B'); expect(bytes(1536)).toBe('1.5 kB'); expect(bytes(5_242_880)).toBe('5.0 MB') })
})

describe('uptimeText', () => {
  it('units', () => { expect(uptimeText(30)).toBe('under a minute'); expect(uptimeText(300)).toBe('5 min'); expect(uptimeText(3 * 3600 + 120)).toBe('3 h 2 min'); expect(uptimeText(2 * 86400 + 5 * 3600)).toBe('2 d 5 h') })
})

describe('ago', () => {
  it('days', () => expect(ago(3 * 86400)).toBe('3 d ago'))
})

describe('backupLabel', () => {
  it('automatic', () => expect(backupLabel({ name: 'hub-20261215.db', at: 0, bytes: 2_097_152 })).toBe('Automatic, 15 Dec 2026 (2.0 MB)'))
  it('safety copy follows the 12 hour clock', () => expect(backupLabel({ name: 'before-restore-20261215-143205.db', at: 0, bytes: 1024 }, '12h')).toBe('Saved before a restore, 15 Dec 2026 2:32 pm (1.0 kB)'))
  it('safety copy', () => expect(backupLabel({ name: 'before-restore-20261215-143205.db', at: 0, bytes: 1024 })).toBe('Saved before a restore, 15 Dec 2026 14:32 (1.0 kB)'))
  it('anything else keeps its name', () => expect(backupLabel({ name: 'odd.db', at: 0, bytes: 10 })).toBe('odd.db (10 B)'))
})

describe('backupNudge', () => {
  const D = 86400, now = 1_800_000_000, about = (ago: number | null) => ({ backup: { latest: 'x', at: ago == null ? null : now - ago * D, count: 1 } }) as never
  it('says nothing when a copy is recent and one was downloaded lately', () => expect(backupNudge(about(0.5), now - 2 * D, now)).toBeNull())
  it('notices automatic backups that stopped', () => expect(backupNudge(about(5), now - D, now)).toMatch(/stopped.*5 days/))
  it('asks for a first download', () => expect(backupNudge(about(0.5), null, now)).toMatch(/Download a backup/))
  it('asks again when the downloaded copy is old', () => expect(backupNudge(about(0.5), now - 40 * D, now)).toMatch(/40 days old/))
  it('says nothing while about is still loading', () => expect(backupNudge(undefined, null, now)).toBeNull())
})

describe('setupSteps', () => {
  it('lists what is left, in order', () => expect(setupSteps({ tanks: 0, targets: 0, downloaded: false }).map((s) => [s.key, s.done])).toEqual([['tank', false], ['alerts', false], ['backup', false]]))
  it('is complete when all are done', () => expect(setupSteps({ tanks: 1, targets: 1, downloaded: true }).every((s) => s.done)).toBe(true))
})
