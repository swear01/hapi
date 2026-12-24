import { afterEach, describe, expect, it, vi } from 'vitest'
import * as control from '@/modules/sessionControl/sessionControl'
import { initializeToken } from '@/ui/tokenInit'
import { sessionControlCommands } from './sessionControl'

vi.mock('@/ui/tokenInit', () => ({ initializeToken: vi.fn(async () => {}) }))

const run = (name: string, ...commandArgs: string[]) =>
    sessionControlCommands.find((command) => command.name === name)!.run({ args: [], commandArgs })

describe('session control commands', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        vi.mocked(initializeToken).mockClear()
    })

    it('takes flags in any place and everything after -- literally', async () => {
        vi.spyOn(console, 'log').mockImplementation(() => {})
        const archive = vi.spyOn(control, 'archiveSession').mockResolvedValue({ id: 's1', name: 'S', alreadyInactive: false })
        const rename = vi.spyOn(control, 'renameSession').mockResolvedValue({ id: 's1', name: '--help' })
        await run('archive', '--force', 's1')
        expect(archive).toHaveBeenCalledWith('s1', { force: true })
        await run('rename', 's1', '--', '--help')
        expect(rename).toHaveBeenCalledWith('s1', '--help')
    })

    it.each([['archive', 's1', '--nope'], ['group', 'join', 's1'], ['group', 'leave', 's1', 's2'], ['rename', 's1']])(
        'rejects %s %s %s', async (name, ...args) => {
            const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never)
            const error = vi.spyOn(console, 'error').mockImplementation(() => {})
            await run(name, ...args)
            if (!args.includes('--nope')) expect(error.mock.calls[0]?.[1]).toContain(`usage:\n  hapi ${name} `)
            expect(exit).toHaveBeenCalledWith(2)
            // Wrong arguments must not ask for a token first.
            expect(initializeToken).not.toHaveBeenCalled()
        }
    )
})
