import chalk from 'chalk'
import { PingPeerError, assertPeerToolsEnabled, exitCodeForPingPeerError } from '@/modules/pingPeer/pingPeer'
import { sessionGroup, type GroupChange } from '@/modules/sessionControl/sessionGroup'
import { initializeToken } from '@/ui/tokenInit'
import type { CommandDefinition } from './types'

const USAGE = `  hapi group <session>                Show its group
  hapi group join <session> <target>  Move it into the group of <target>
  hapi group leave <session>          Take it out of its group
  hapi group ungroup <session>        Release all members of this leader`

function parse([first, second, third, ...rest]: string[]): { session: string; change: GroupChange | null } | null {
    if (!first || rest.length > 0) return null
    if (first === 'join') return second && third ? { session: second, change: { action: 'join', target: third } } : null
    if (first === 'leave' || first === 'ungroup') return second && !third ? { session: second, change: { action: first } } : null
    return second ? null : { session: first, change: null }
}

export const sessionGroupCommand: CommandDefinition = {
    name: 'group',
    requiresRuntimeAssets: false,
    run: async ({ commandArgs }) => {
        if (commandArgs.includes('--help') || commandArgs.includes('-h')) {
            console.log(`
${chalk.bold('hapi group')} - Show or change the group of a session

${chalk.bold('Usage:')}
${USAGE}

${chalk.bold('Notes:')}
  <session> and <target> are ids or unique id prefixes.
  Groups have two levels. Ungroup a leader with members before it joins another group.
`)
            return
        }
        try {
            const parsed = parse(commandArgs)
            if (!parsed) throw new PingPeerError('bad_args', `usage:\n${USAGE}`)
            assertPeerToolsEnabled()
            await initializeToken()
            console.log((await sessionGroup(parsed.session, parsed.change)).join('\n'))
        } catch (error) {
            console.error(chalk.red('hapi group:'), error instanceof Error ? error.message : 'Unknown error')
            process.exit(error instanceof PingPeerError ? exitCodeForPingPeerError(error) : 1)
        }
    }
}
