import chalk from 'chalk'
import { stripTerminalControls } from '@hapi/protocol/peerDisplayTitle'
import { initializeToken } from '@/ui/tokenInit'
import { HAPI_SESSION_ID_ENV } from '@/agent/hapiSessionEnv'
import { PingPeerError, exitCodeForPingPeerError, formatRequestArguments } from '@/modules/pingPeer/pingPeer'
import {
    archiveSession,
    assertShellMayDecide,
    changeSessionGroup,
    getSessionGroup,
    listPeerRequests,
    preparePermissionAnswer,
    prepareSessionDelete,
    renameSession,
    setSessionEffort,
    setSessionModel,
    type SessionRef
} from '@/modules/sessionControl/sessionControl'
import type { CommandDefinition } from './types'

type Spec = {
    name: string
    summary: string
    usage: string[]
    notes: string[]
    flags?: string[]
    fullId?: boolean
    /** Returns the action, which returns the lines to print, or null when the arguments do not fit. */
    parse: (args: string[], flags: Set<string>) => (() => Promise<string[]>) | null
}

const label = (session: SessionRef): string => `${session.id} (${session.name})`

/** Output can quote arguments and hub data. Line breaks stay. */
const printable = (text: string): string => text.split('\n').map((line) => stripTerminalControls(line)).join('\n')

const callerSessionId = (): string | undefined => process.env[HAPI_SESSION_ID_ENV]?.trim() || undefined
const YOLO_NOTE = 'A shell inside an agent session may do this only in YOLO mode.'

function permissionSpec(name: 'approve' | 'deny'): Spec {
    return {
        name,
        summary: `${name === 'approve' ? 'Approve' : 'Deny'} a permission request of a session`,
        usage: [
            `hapi ${name} <session>               List its pending requests`,
            `hapi ${name} <session> <request-id>  ${name === 'approve' ? 'Approve' : 'Deny'} one request`
        ],
        notes: ['Listing works everywhere. Answering in a shell inside an agent session needs YOLO mode.'],
        parse: ([target, requestId, ...rest]) => {
            if (!target || rest.length > 0) return null
            if (!requestId) {
                return async () => {
                    const { session, requests } = await listPeerRequests(target)
                    if (requests.length === 0) return [`${label(session)} has no pending requests`]
                    return requests.map((request) =>
                        `${request.id}  ${JSON.stringify(request.tool)} ${formatRequestArguments(request.arguments)}`)
                }
            }
            return async () => {
                const options = { callerSessionId: callerSessionId() }
                await assertShellMayDecide('answer_peer_permission', options)
                const action = await preparePermissionAnswer(target, requestId, name === 'approve', options)
                await action.run()
                return [`${name === 'approve' ? 'approved' : 'denied'} ${requestId} in ${label(action.session)}`]
            }
        }
    }
}

const SPECS: Spec[] = [
    {
        name: 'group',
        summary: 'Show or change the group of a session',
        usage: [
            'hapi group <session>                  Show its group',
            'hapi group join <session> <target>    Move it into the group of <target>',
            'hapi group leave <session>            Take it out of its group',
            'hapi group promote <session>          Make this member the leader'
        ],
        notes: [
            'Groups have two levels: a leader and its members. A leader that joins',
            'another group brings its members along. No session is stopped.',
            '<target> is an id or a unique id prefix too.'
        ],
        parse: ([first, second, third, ...rest]) => {
            if (!first || rest.length > 0) return null
            if (first === 'join') {
                if (!second || !third) return null
                return async () => [`${label(await changeSessionGroup(second, { action: 'join', target: third }))} joined the group`]
            }
            if (first === 'leave' || first === 'promote') {
                if (!second || third) return null
                return async () => [
                    `${label(await changeSessionGroup(second, { action: first }))} ${first === 'leave' ? 'left its group' : 'is now the group leader'}`
                ]
            }
            if (second) return null
            return async () => {
                const { session, group } = await getSessionGroup(first)
                if (!group) return [`${label(session)} is not in a group`]
                return [`leader  ${label(group.leader)}`, ...group.members.map((member) => `member  ${label(member)}`)]
            }
        }
    },
    {
        name: 'archive',
        summary: 'Stop a session and keep its history',
        usage: ['hapi archive <session> [--force]'],
        notes: ['Refuses a session that is working, has background tasks or waits for an answer, unless --force.'],
        flags: ['--force'],
        parse: ([session, ...rest], flags) => {
            if (!session || rest.length > 0) return null
            return async () => {
                const result = await archiveSession(session, { force: flags.has('--force') })
                return [`${label(result)} ${result.alreadyInactive ? 'was already inactive' : 'archived'}`]
            }
        }
    },
    {
        name: 'rename',
        summary: 'Change the title of a session',
        usage: ['hapi rename <session> <title>'],
        notes: ['Quote a title that contains spaces. Put -- before one that starts with a dash.'],
        parse: ([session, title, ...rest]) => {
            if (!session || !title || rest.length > 0) return null
            return async () => [label(await renameSession(session, title))]
        }
    },
    {
        name: 'set-model',
        summary: 'Change the model of a running session',
        usage: ['hapi set-model <session> <model> [effort]'],
        notes: [
            "Use `default` for the agent's own default. Pi models are provider/model.",
            'Without an effort the session keeps its current one. Claude and Antigravity can',
            'change it in the same step, for a model that does not offer the current effort.'
        ],
        parse: ([session, model, effort, ...rest]) => {
            if (!session || !model || rest.length > 0) return null
            return async () => [`${label(await setSessionModel(session, model, effort))} now uses ${model}${effort ? ` with effort ${effort}` : ''}`]
        }
    },
    {
        name: 'set-effort',
        summary: 'Change the reasoning effort of a running session',
        usage: ['hapi set-effort <session> <effort>'],
        notes: ["Use `default` for the agent's own default. The levels depend on the agent and model."],
        parse: ([session, effort, ...rest]) => {
            if (!session || !effort || rest.length > 0) return null
            return async () => [`${label(await setSessionEffort(session, effort))} now uses effort ${effort}`]
        }
    },
    permissionSpec('approve'),
    permissionSpec('deny'),
    {
        name: 'delete',
        summary: 'Permanently delete an inactive session',
        usage: ['hapi delete <full-session-id>'],
        fullId: true,
        notes: ['This cannot be undone. Needs the full id. Archive a running session first.', YOLO_NOTE],
        parse: ([session, ...rest]) => {
            if (!session || rest.length > 0) return null
            return async () => {
                const options = { callerSessionId: callerSessionId() }
                await assertShellMayDecide('delete_peer', options)
                const action = await prepareSessionDelete(session, options)
                await action.run()
                return [`${label(action.session)} deleted`]
            }
        }
    }
]

function help(spec: Spec): string {
    return `
${chalk.bold(`hapi ${spec.name}`)} - ${spec.summary}

${chalk.bold('Usage:')}
${spec.usage.map((line) => `  ${line}`).join('\n')}

${chalk.bold('Notes:')}
${[...spec.notes, ...(spec.fullId ? [] : ['<session> is an id or a unique id prefix.'])].map((line) => `  ${line}`).join('\n')}
`
}

async function runSessionControl(spec: Spec, args: string[]): Promise<void> {
    // A title may start with a dash after `--`.
    const separator = args.indexOf('--')
    const beforeSeparator = separator < 0 ? args : args.slice(0, separator)
    if (beforeSeparator.includes('--help') || beforeSeparator.includes('-h')) {
        console.log(help(spec))
        return
    }
    const flags = new Set(beforeSeparator.filter((arg) => arg.startsWith('-')))
    const unknown = [...flags].find((flag) => !spec.flags?.includes(flag))
    if (unknown) throw new PingPeerError('bad_args', `unexpected flag: ${unknown}`)
    const positional = beforeSeparator.filter((arg) => !arg.startsWith('-'))
        .concat(separator < 0 ? [] : args.slice(separator + 1))
        .map((arg) => arg.trim())

    const action = spec.parse(positional, flags)
    if (!action) throw new PingPeerError('bad_args', `usage:\n${spec.usage.map((line) => `  ${line}`).join('\n')}`)
    await initializeToken()
    console.log(printable((await action()).join('\n')))
}

export const sessionControlCommands: CommandDefinition[] = SPECS.map((spec) => ({
    name: spec.name,
    requiresRuntimeAssets: false,
    run: async ({ commandArgs }) => {
        try {
            await runSessionControl(spec, commandArgs)
        } catch (error) {
            console.error(chalk.red(`hapi ${spec.name}:`), printable(error instanceof Error ? error.message : 'Unknown error'))
            process.exit(error instanceof PingPeerError ? exitCodeForPingPeerError(error) : 1)
        }
    }
}))
