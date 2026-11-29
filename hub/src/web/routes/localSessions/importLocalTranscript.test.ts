import { afterEach, describe, expect, it } from 'bun:test'
import type { LocalTranscript } from '@hapi/protocol/localTranscript'
import { INCLUSIVE_INPUT_TOKEN_USAGE_MARKER } from '@hapi/protocol/usage'
import type { Machine, SyncEngine } from '../../../sync/syncEngine'
import { Store } from '../../../store'
import { OPENCODE_LOCAL_SESSION_SOURCE, PI_LOCAL_SESSION_SOURCE, CODEX_LOCAL_SESSION_SOURCE, CLAUDE_LOCAL_SESSION_SOURCE } from './sources'
import { importLocalTranscript } from './importLocalTranscript'

function machine(id = 'm-1'): Machine {
    return {
        id,
        namespace: 'default',
        seq: 1,
        createdAt: 1,
        updatedAt: 1,
        active: true,
        activeAt: 1,
        metadata: { host: `${id}.local`, platform: 'darwin', happyCliVersion: 'test', workspaceRoots: ['/tmp/project'] },
        metadataVersion: 1,
        runnerState: null,
        runnerStateVersion: 1,
        health: null
    }
}

function userContent(text: string) {
    return { role: 'user', content: { type: 'text', text }, meta: { sentFrom: 'cli' } } as const
}

function codexAgentContent(data: unknown) {
    return {
        role: 'agent',
        content: { type: 'codex', data },
        meta: { sentFrom: 'cli' }
    } as const
}

function agentContent(id: string, message: string) {
    return codexAgentContent({ type: 'message', message, id })
}

function opencodeTranscript(id: string, texts: string[]): LocalTranscript {
    return {
        flavor: 'opencode',
        id,
        title: `OpenCode ${id}`,
        lastUserMessage: texts.at(-1) ?? null,
        cwd: '/tmp/project',
        file: '/tmp/opencode.db',
        modifiedAt: 1_000,
        messages: texts.map((text, index) => ({
            id: `opencode:${id}:msg-${index}:part-1`,
            createdAt: 1_100 + index,
            content: index % 2 === 0 ? userContent(text) : agentContent(`part-${index}`, text)
        }))
    }
}

function codexTranscript(id: string, contents: unknown[]): LocalTranscript {
    return {
        flavor: 'codex',
        id,
        title: `Codex ${id}`,
        lastUserMessage: 'run the tests',
        cwd: '/tmp/project',
        file: '/tmp/thread.jsonl',
        modifiedAt: 1_000,
        messages: contents.map((content, index) => ({
            id: `codex-desktop:${id}:${index}`,
            content: content as LocalTranscript['messages'][number]['content']
        }))
    }
}

function harness() {
    const store = new Store(':memory:')
    const events: unknown[] = []
    const appliedConfigs: Array<Record<string, unknown>> = []
    const engine = {
        recordSessionActivity: (sessionId: string, updatedAt: number) => {
            store.sessions.touchSessionUpdatedAt(sessionId, updatedAt, 'default')
        },
        handleRealtimeEvent: (event: unknown) => events.push(event),
        applySessionConfig: async (_sessionId: string, config: Record<string, unknown>) => {
            appliedConfigs.push(config)
        },
        getSessionsByNamespace: () => [],
        getOnlineMachinesByNamespace: () => [machine()]
    } as unknown as SyncEngine
    return { store, engine, events, appliedConfigs }
}

describe('generic local import', () => {
    const stores: Store[] = []
    afterEach(() => {
        for (const store of stores.splice(0)) store.close()
    })

    it('creates a session with lifecycle metadata and appends the transcript', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const outcome = await importLocalTranscript({
            store,
            engine,
            namespace: 'default',
            source: OPENCODE_LOCAL_SESSION_SOURCE,
            transcript: opencodeTranscript('ses-1', ['fix the bug', 'on it']),
            machine: machine()
        })
        expect(outcome).toMatchObject({ sessionId: 'ses-1', action: 'created', appended: 2 })
        const session = store.sessions.getSessionsByNamespace('default')
            .find((candidate) => candidate.metadata && (candidate.metadata as Record<string, unknown>).opencodeSessionId === 'ses-1')
        expect(session).toBeDefined()
        const metadata = session!.metadata as Record<string, unknown>
        expect(metadata).toMatchObject({
            flavor: 'opencode',
            opencodeSessionId: 'ses-1',
            machineId: 'm-1',
            host: 'm-1.local',
            os: 'darwin',
            lifecycleState: 'archived',
            archivedBy: 'opencode-import',
            archiveReason: 'Imported from local OpenCode history'
        })
        expect(store.messages.getAllMessages(session!.id)).toHaveLength(2)
    })

    it('is idempotent: the second import reports unchanged', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const transcript = opencodeTranscript('ses-1', ['fix the bug', 'on it'])
        const first = await importLocalTranscript({
            store, engine, namespace: 'default', source: OPENCODE_LOCAL_SESSION_SOURCE, transcript, machine: machine()
        })
        const second = await importLocalTranscript({
            store, engine, namespace: 'default', source: OPENCODE_LOCAL_SESSION_SOURCE, transcript, machine: machine()
        })
        expect(first.action).toBe('created')
        expect(second).toMatchObject({ action: 'unchanged', appended: 0 })
    })

    it('appends only the delta when the transcript grows', async () => {
        const { store, engine } = harness()
        stores.push(store)
        await importLocalTranscript({
            store, engine, namespace: 'default', source: OPENCODE_LOCAL_SESSION_SOURCE,
            transcript: opencodeTranscript('ses-1', ['fix the bug']), machine: machine()
        })
        const outcome = await importLocalTranscript({
            store, engine, namespace: 'default', source: OPENCODE_LOCAL_SESSION_SOURCE,
            transcript: opencodeTranscript('ses-1', ['fix the bug', 'on it']), machine: machine()
        })
        expect(outcome).toMatchObject({ action: 'updated', appended: 1 })
    })

    it('rolls the whole import back when a message insert fails', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const transcript = opencodeTranscript('ses-1', ['one', 'two'])
        const original = store.messages.addImportedMessage.bind(store.messages)
        let calls = 0
        ;(store.messages as { addImportedMessage: typeof original }).addImportedMessage = (
            (sessionId: string, content: unknown, localId: string, createdAt: number) => {
                calls += 1
                if (calls === 2) throw new Error('boom')
                return original(sessionId, content, localId, createdAt)
            }
        ) as typeof original
        const outcome = await importLocalTranscript({
            store, engine, namespace: 'default', source: OPENCODE_LOCAL_SESSION_SOURCE, transcript, machine: machine()
        })
        expect(outcome.error).toMatchObject({ code: 'import_failed' })
        // The session creation rolled back with the failed insert.
        expect(store.sessions.getSessionsByNamespace('default')).toHaveLength(0)
    })

    it('rolls a failing append back for an existing session', async () => {
        const { store, engine } = harness()
        stores.push(store)
        await importLocalTranscript({
            store, engine, namespace: 'default', source: OPENCODE_LOCAL_SESSION_SOURCE,
            transcript: opencodeTranscript('ses-1', ['one']), machine: machine()
        })
        const session = store.sessions.getSessionsByNamespace('default')[0]!
        const original = store.messages.addImportedMessage.bind(store.messages)
        let calls = 0
        ;(store.messages as { addImportedMessage: typeof original }).addImportedMessage = (
            (sessionId: string, content: unknown, localId: string, createdAt: number) => {
                calls += 1
                if (calls === 1) throw new Error('boom')
                return original(sessionId, content, localId, createdAt)
            }
        ) as typeof original
        const outcome = await importLocalTranscript({
            store, engine, namespace: 'default', source: OPENCODE_LOCAL_SESSION_SOURCE,
            transcript: opencodeTranscript('ses-1', ['one', 'two']), machine: machine()
        })
        expect(outcome.error).toMatchObject({ code: 'import_failed' })
        expect(store.messages.getAllMessages(session.id)).toHaveLength(1)
    })

    it('serializes concurrent imports of one contentPrefix thread', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const transcript = codexTranscript('thread-1', [userContent('hello'), agentContent('a', 'running')])
        const [first, second] = await Promise.all([
            importLocalTranscript({ store, engine, namespace: 'default', source: CODEX_LOCAL_SESSION_SOURCE, transcript, machine: machine() }),
            importLocalTranscript({ store, engine, namespace: 'default', source: CODEX_LOCAL_SESSION_SOURCE, transcript, machine: machine() })
        ])
        expect(first).toMatchObject({ action: 'created', appended: 2 })
        expect(second).toMatchObject({ action: 'unchanged', appended: 0 })
        const codexSessions = store.sessions.getSessionsByNamespace('default')
            .filter((candidate) => (candidate.metadata as Record<string, unknown>).flavor === 'codex')
        expect(codexSessions).toHaveLength(1)
        expect(codexSessions[0]!.tag).toBeTruthy()
    })

    it('appends after a shorter duplicate run without reusing a stored Codex row id', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const duplicate = agentContent('a-1', 'same reply')
        // A runner that keeps same-source duplicates stores [A, B, B, C]
        // under ids 0..3; a runner that collapses them later converts the
        // grown thread to [A, B, C, D], where D's position is 3 again.
        const first = await importLocalTranscript({
            store, engine, namespace: 'default', source: CODEX_LOCAL_SESSION_SOURCE,
            transcript: codexTranscript('thread-shrink', [userContent('A'), duplicate, duplicate, userContent('C')]),
            machine: machine()
        })
        expect(first).toMatchObject({ action: 'created', appended: 4 })

        const outcome = await importLocalTranscript({
            store, engine, namespace: 'default', source: CODEX_LOCAL_SESSION_SOURCE,
            transcript: codexTranscript('thread-shrink', [userContent('A'), duplicate, userContent('C'), userContent('D')]),
            machine: machine()
        })
        expect(outcome).toMatchObject({ hapiSessionId: first.hapiSessionId, action: 'updated', appended: 1 })
        const rows = store.messages.getAllMessages(first.hapiSessionId!)
        expect(rows).toHaveLength(5)
        expect(rows.at(-1)!.content).toMatchObject({ role: 'user', content: { text: 'D' } })
        expect(new Set(rows.map((row) => row.localId)).size).toBe(5)
    })

    it('reuses a Codex session when the synced history omits inherited compaction rows', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const threadId = 'thread-fork'
        const question = userContent('check the tests')
        const answer = agentContent('a', 'running')
        const boundary = {
            role: 'agent',
            content: { type: 'codex', data: { type: 'context_compacted', flavor: 'codex' } }
        }
        const summary = {
            role: 'agent',
            content: { type: 'codex', data: { type: 'compact-summary', summary: 'The tests are running' } }
        }
        const afterCompaction = agentContent('b', 'all tests passed')
        const next = userContent('check the logs')
        const first = await importLocalTranscript({
            store, engine, namespace: 'default', source: CODEX_LOCAL_SESSION_SOURCE,
            transcript: codexTranscript(threadId, [question, answer]), machine: machine()
        })
        expect(first).toMatchObject({ action: 'created', appended: 2 })
        const sessionId = first.hapiSessionId!
        store.messages.addMessage(sessionId, boundary)
        store.messages.addMessage(sessionId, summary)
        store.messages.addMessage(sessionId, afterCompaction)

        const outcome = await importLocalTranscript({
            store, engine, namespace: 'default', source: CODEX_LOCAL_SESSION_SOURCE,
            transcript: {
                ...codexTranscript(threadId, [question, answer, afterCompaction, next]),
                historyMode: 'paginated'
            },
            machine: machine()
        })

        expect(outcome).toMatchObject({ hapiSessionId: sessionId, action: 'updated', appended: 1 })
        expect(store.sessions.getSessionsByNamespace('default')).toHaveLength(1)
        expect(store.messages.getAllMessages(sessionId).map((row) => row.content))
            .toEqual([question, answer, boundary, summary, afterCompaction, next])
    })

    it('matches a live Codex turn and appends the new history only once', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const threadId = 'thread-live-reply'
        const prompt = userContent('check the tests')
        const snapshot = { inputTokens: 100, outputTokens: 20, cachedInputTokens: 10 }
        const info = { total: snapshot, last: snapshot, modelContextWindow: 1000 }
        const importedUsage = codexAgentContent({
            type: 'token_count', info: { total: { inputTokens: 80, outputTokens: 10 } }, id: 'imported-usage'
        })
        const liveUsage = codexAgentContent({
            type: 'token_count', info, id: 'live-usage', ...INCLUSIVE_INPUT_TOKEN_USAGE_MARKER,
            flavor: 'codex', turn_id: 'turn-1', model: 'gpt-5', thread_id: threadId, scope_role: 'parent',
            scope: { role: 'parent', threadId },
        })
        const reasoning = codexAgentContent({ type: 'reasoning', message: 'Inspecting test results', turn_id: 'turn-1' })
        const liveReply = codexAgentContent({ type: 'message', message: 'all tests passed', id: 'live-reply', turn_id: 'turn-1' })
        const duration = codexAgentContent({ type: 'turn_duration', flavor: 'codex', turn_id: 'turn-1', durationMs: 1000 })
        const inheritedSnapshot = { input_tokens: 100, output_tokens: 20, cached_input_tokens: 10 }
        const inheritedUsage = codexAgentContent({
            type: 'token_count', id: 'inherited-usage',
            info: { total_token_usage: inheritedSnapshot, last_token_usage: inheritedSnapshot, model_context_window: 1000 }
        })
        const next = userContent('check the logs')
        const trailingUsage = codexAgentContent({
            type: 'token_count', info: { total: { inputTokens: 200, outputTokens: 30 } }, id: 'trailing-usage'
        })
        const options = { store, engine, namespace: 'default', source: CODEX_LOCAL_SESSION_SOURCE, machine: machine() }
        const first = await importLocalTranscript({ ...options, transcript: codexTranscript(threadId, [prompt, importedUsage]) })
        expect(first).toMatchObject({ action: 'created', appended: 2 })
        const sessionId = first.hapiSessionId!
        store.messages.addMessage(sessionId, liveUsage)
        store.messages.addMessage(sessionId, reasoning)
        store.messages.addMessage(sessionId, liveReply)
        store.messages.addMessage(sessionId, duration)

        const transcript = codexTranscript(threadId, [
            prompt, importedUsage, agentContent('imported-reply', 'all tests passed'), inheritedUsage, next, trailingUsage
        ])
        const synced = await importLocalTranscript({ ...options, transcript })
        const syncedAgain = await importLocalTranscript({ ...options, transcript })

        expect(synced).toMatchObject({ hapiSessionId: sessionId, action: 'updated', appended: 2 })
        expect(syncedAgain).toMatchObject({ hapiSessionId: sessionId, action: 'unchanged', appended: 0 })
        expect(store.sessions.getSessionsByNamespace('default')).toHaveLength(1)
        expect(store.messages.getAllMessages(sessionId).map((row) => row.content))
            .toEqual([prompt, importedUsage, liveUsage, reasoning, liveReply, duration, next, trailingUsage])
    })

    it('matches inherited Codex shell executions using the native result id', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const threadId = 'thread-shell'
        const callId = 'exec-982066ca-0d8f-4330-89bc-7146ba869593'
        const prompt = userContent('check the working directory')
        const reply = agentContent('reply', 'the project is in /tmp/project')
        const call = { type: 'tool-call', name: 'CodexBash', callId }
        const begin = { type: 'exec_command_begin', call_id: callId, command: 'pwd', cwd: '/tmp/project' }
        const result = { type: 'tool-call-result', callId, is_error: false }
        const end = { type: 'exec_command_end', call_id: callId, exit_code: 0 }
        const liveCall = codexAgentContent({
            ...call, id: 'live-call', turn_id: 'turn-1',
            input: { ...begin, command_source: 'unified_exec_startup', started_at_ms: 1000 }
        })
        const liveResult = codexAgentContent({
            ...result, id: 'live-result', turn_id: 'turn-1',
            output: { ...end, command: 'pwd', output: '/tmp/project\n', stdout: '/tmp/project\n', duration_ms: 50 }
        })
        const resultMarker = (id: string, processId?: string, exitCode?: number) => codexAgentContent({
            type: 'tool-call-result', callId: id, codexImportedComparisonOnly: true,
            output: { type: 'exec_command_end', call_id: id, process_id: processId, exit_code: exitCode }
        })
        const rawCall = (id: string) => codexAgentContent({
            type: 'tool-call', name: 'exec_command', callId: id, input: { cmd: 'pwd' }
        })
        const rawResult = (id: string) => codexAgentContent({
            type: 'tool-call-result', callId: id, output: '/tmp/project\n'
        })
        const rawPoll = (id: string) => codexAgentContent({
            type: 'tool-call', name: 'write_stdin', callId: id, input: { session_id: 34712, chars: '' }
        })
        const terminalResult = (id: string) => codexAgentContent({
            type: 'tool-call-result', callId: id,
            output: 'Chunk ID: a1\nWall time: 0.0020 seconds\nProcess exited with code 0\nOriginal token count: 0\nOutput:\n'
        })
        const pollId = 'model-poll-call'
        const terminalPollId = 'model-terminal-poll'
        const inherited = [
            prompt, rawCall(callId), rawResult(callId), rawPoll(pollId), resultMarker(callId, '34712', 0),
            rawResult(pollId), rawPoll(terminalPollId), terminalResult(terminalPollId)
        ]
        const options = { store, engine, namespace: 'default', source: CODEX_LOCAL_SESSION_SOURCE, machine: machine() }
        const first = await importLocalTranscript({ ...options, transcript: codexTranscript(threadId, [prompt]) })
        const sessionId = first.hapiSessionId!
        store.messages.addMessage(sessionId, liveCall)
        store.messages.addMessage(sessionId, liveResult)
        const sameTurn = await importLocalTranscript({ ...options, transcript: codexTranscript(threadId, inherited) })
        expect(sameTurn).toMatchObject({ hapiSessionId: sessionId, action: 'unchanged', appended: 0 })

        const next = userContent('check the logs')
        const nextReply = agentContent('next-reply', 'the logs look clean')
        const nextMarker = resultMarker('exec-7ad275a1-45fc-4ecc-af72-369c380d946c')
        const otherCall = rawCall('unrelated-model-call-id')
        const otherResult = rawResult('unrelated-model-call-id')
        const fakeExitPoll = rawPoll('fake-exit-poll-call')
        const fakeExitResult = codexAgentContent({
            type: 'tool-call-result', callId: 'fake-exit-poll-call',
            output: 'Wall time: 0.0000 seconds\nOutput:\nProcess exited with code 0\n'
        })
        const latePoll = rawPoll('late-poll-call')
        const latePollResult = terminalResult('late-poll-call')
        const transcript = codexTranscript(threadId, [
            ...inherited, fakeExitPoll, fakeExitResult, reply, next, otherCall, nextMarker,
            otherResult, latePoll, latePollResult, nextReply
        ])
        const synced = await importLocalTranscript({ ...options, transcript })
        const syncedAgain = await importLocalTranscript({ ...options, transcript })

        expect(synced).toMatchObject({ hapiSessionId: sessionId, action: 'updated', appended: 9 })
        expect(syncedAgain).toMatchObject({ hapiSessionId: sessionId, action: 'unchanged', appended: 0 })
        expect(store.sessions.getSessionsByNamespace('default')).toHaveLength(1)
        expect(store.messages.getAllMessages(sessionId).map((row) => row.content))
            .toEqual([
                prompt, liveCall, liveResult, fakeExitPoll, fakeExitResult,
                reply, next, otherCall, otherResult, latePoll, latePollResult, nextReply
            ])

        const newTranscript = codexTranscript('thread-new-shell', [...inherited, reply])
        const fresh = await importLocalTranscript({ ...options, transcript: newTranscript })
        const freshAgain = await importLocalTranscript({ ...options, transcript: newTranscript })
        expect(fresh).toMatchObject({ action: 'created', appended: 8 })
        expect(freshAgain).toMatchObject({ hapiSessionId: fresh.hapiSessionId, action: 'unchanged', appended: 0 })
        expect(store.messages.getAllMessages(fresh.hapiSessionId!).map((row) => row.content))
            .toEqual([
                prompt, rawCall(callId), rawResult(callId), rawPoll(pollId), rawResult(pollId),
                rawPoll(terminalPollId), terminalResult(terminalPollId), reply
            ])
    })

    it('matches interleaved live Codex MCP calls by completion without dropping changed results', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const threadId = 'thread-mcp'
        const prompt = userContent('check both projects')
        const progress = agentContent('progress', 'checking both')
        const reply = agentContent('reply', 'one project is ready')
        const next = userContent('check the logs')
        const turn_id = 'turn-1'
        const toolA = 'mcp__projects__status'
        const toolB = 'mcp__docs__status'
        const beginA = { type: 'tool-call', callId: 'call-a', name: toolA, input: { project: 'A' } }
        const beginB = { type: 'tool-call', callId: 'call-b', name: toolB, input: { project: 'B' } }
        const content = [{ type: 'text', text: 'ready' }]
        const marker = (callId: string, tool: string, output: unknown, is_error: boolean) => codexAgentContent({
            type: 'tool-call-result', callId, output, is_error,
            codexImportedComparisonOnly: true, codexImportedMcpTool: tool
        })
        const liveRows = [
            codexAgentContent({ ...beginA, turn_id }), progress, codexAgentContent({ ...beginB, turn_id }),
            codexAgentContent({
                type: 'tool-call-result', callId: 'call-b', turn_id, is_error: true, output: { message: 'unavailable' }
            }),
            codexAgentContent({
                type: 'tool-call-result', callId: 'call-a', turn_id, is_error: false,
                output: { content, structuredContent: { status: 'ready' }, _meta: null }
            }),
            reply
        ]
        const rawA = codexAgentContent(beginA)
        const rawB = codexAgentContent(beginB)
        const rawResultA = codexAgentContent({ type: 'tool-call-result', callId: 'call-a', output: 'ready' })
        const rawResultB = codexAgentContent({ type: 'tool-call-result', callId: 'call-b', output: 'unavailable' })
        const markerA = marker('call-a', toolA, { content, structured_content: { status: 'ready' } }, false)
        const markerB = marker('call-b', toolB, 'unavailable', true)
        const prefix = [prompt, rawA, progress, rawB, markerB, rawResultB, rawResultA]
        const options = { store, engine, namespace: 'default', source: CODEX_LOCAL_SESSION_SOURCE, machine: machine() }
        const first = await importLocalTranscript({ ...options, transcript: codexTranscript(threadId, [prompt]) })
        const sessionId = first.hapiSessionId!
        for (const row of liveRows) store.messages.addMessage(sessionId, row)
        const transcript = {
            ...codexTranscript(threadId, [...prefix, markerA, reply, next]), historyMode: 'paginated' as const
        }

        const synced = await importLocalTranscript({ ...options, transcript })
        const syncedAgain = await importLocalTranscript({ ...options, transcript })
        expect(synced).toMatchObject({ hapiSessionId: sessionId, action: 'updated', appended: 1 })
        expect(syncedAgain).toMatchObject({ hapiSessionId: sessionId, action: 'unchanged', appended: 0 })
        expect(store.messages.getAllMessages(sessionId).map((row) => row.content)).toEqual([prompt, ...liveRows, next])

        const changed = marker('call-a', toolA, { content, structured_content: { status: 'changed' } }, false)
        const divergent = await importLocalTranscript({
            ...options,
            transcript: { ...codexTranscript(threadId, [...prefix, changed, reply, next]), historyMode: 'paginated' }
        })
        expect(divergent).toMatchObject({ hapiSessionId: sessionId, error: { code: 'transcript_diverged' } })
        expect(store.sessions.getSessionsByNamespace('default')).toHaveLength(1)

        const freshTranscript = codexTranscript('thread-mcp-fresh', [...prefix, markerA, reply])
        const fresh = await importLocalTranscript({ ...options, transcript: freshTranscript })
        const freshAgain = await importLocalTranscript({ ...options, transcript: freshTranscript })
        expect(fresh).toMatchObject({ action: 'created', appended: 7 })
        expect(freshAgain).toMatchObject({ hapiSessionId: fresh.hapiSessionId, action: 'unchanged', appended: 0 })
        expect(store.messages.getAllMessages(fresh.hapiSessionId!).map((row) => row.content))
            .toEqual([prompt, rawA, progress, rawB, rawResultB, rawResultA, reply])
    })

    it('stamps the codex lifecycle as imported and writes both id keys', async () => {
        const { store, engine } = harness()
        stores.push(store)
        await importLocalTranscript({
            store, engine, namespace: 'default', source: CODEX_LOCAL_SESSION_SOURCE,
            transcript: codexTranscript('thread-1', [userContent('hello')]), machine: machine()
        })
        const metadata = store.sessions.getSessionsByNamespace('default')[0]!.metadata as Record<string, unknown>
        expect(metadata).toMatchObject({
            flavor: 'codex',
            codexSessionId: 'thread-1',
            codexSourceSessionId: 'thread-1',
            lifecycleState: 'imported'
        })
        expect(metadata.archivedBy).toBeUndefined()
    })

    it('applies the five request launch keys through session config', async () => {
        const { store, engine, appliedConfigs } = harness()
        stores.push(store)
        const outcome = await importLocalTranscript({
            store, engine, namespace: 'default', source: OPENCODE_LOCAL_SESSION_SOURCE,
            transcript: opencodeTranscript('ses-1', ['one']),
            machine: machine(),
            request: {
                launch: {
                    model: 'gpt-5.6',
                    modelReasoningEffort: 'high',
                    permissionMode: 'default',
                    serviceTier: 'fast',
                    collaborationMode: 'plan'
                }
            }
        })
        expect(outcome.error).toBeUndefined()
        expect(appliedConfigs).toEqual([{
            model: 'gpt-5.6',
            modelReasoningEffort: 'high',
            permissionMode: 'default',
            serviceTier: 'fast',
            collaborationMode: 'plan'
        }])
    })

    it('ignores a permission mode that the flavor does not allow', async () => {
        const { store, engine, appliedConfigs } = harness()
        stores.push(store)
        await importLocalTranscript({
            store, engine, namespace: 'default', source: OPENCODE_LOCAL_SESSION_SOURCE,
            transcript: opencodeTranscript('ses-1', ['one']),
            machine: machine(),
            request: { launch: { permissionMode: 'read-only' as never } }
        })
        expect(appliedConfigs).toEqual([])
    })

    it('applies transcript launch hints (Pi model and thinking level)', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const piTranscript: LocalTranscript = {
            flavor: 'pi',
            id: 'pi-1',
            title: 'Pi session',
            cwd: '/tmp/project',
            file: '/tmp/pi.jsonl',
            modifiedAt: 1,
            launch: { model: 'gemini-3.8-flash', effort: 'low' },
            messages: [
                { id: 'pi:pi-1:e1:user', createdAt: 1, content: userContent('hello'), anchor: 'e1', historyPoint: 'e1' }
            ],
            anchorOrder: ['e1'],
            cursor: 'e1'
        }
        const outcome = await importLocalTranscript({
            store, engine, namespace: 'default', source: PI_LOCAL_SESSION_SOURCE, transcript: piTranscript, machine: machine()
        })
        expect(outcome.action).toBe('created')
        const session = store.sessions.getSessionsByNamespace('default')[0]!
        expect(session.model).toBe('gemini-3.8-flash')
        expect(session.effort).toBe('low')
        const metadata = session.metadata as Record<string, unknown>
        expect(metadata.piHistoryLeafEntryId).toBe('e1')
        expect(metadata.conversationHistoryEntryIds).toMatchObject({ 'pi:pi-1:e1:user': 'e1' })
        expect((metadata.piImportState as Record<string, unknown>).state).toBe('complete')
    })

    it('marks a diverged import on the pi import state', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const base: LocalTranscript = {
            flavor: 'pi',
            id: 'pi-1',
            title: 'Pi session',
            cwd: '/tmp/project',
            file: '/tmp/pi.jsonl',
            modifiedAt: 1,
            messages: [
                { id: 'pi:pi-1:e1:user', createdAt: 1, content: userContent('one'), anchor: 'e1', historyPoint: 'e1' }
            ],
            anchorOrder: ['e1'],
            cursor: 'e1'
        }
        await importLocalTranscript({ store, engine, namespace: 'default', source: PI_LOCAL_SESSION_SOURCE, transcript: base, machine: machine() })
        const session = store.sessions.getSessionsByNamespace('default')[0]!
        const changed: LocalTranscript = {
            ...base,
            messages: [{
                id: 'pi:pi-1:e1:user',
                createdAt: 1,
                content: userContent('rewritten'),
                anchor: 'e1',
                historyPoint: 'e1'
            }],
            cursor: 'e1'
        }
        const outcome = await importLocalTranscript({
            store, engine, namespace: 'default', source: PI_LOCAL_SESSION_SOURCE, transcript: changed, machine: machine()
        })
        expect(outcome.error).toMatchObject({ code: 'transcript_diverged' })
        const metadata = store.sessions.getSessionByNamespace(session.id, 'default')!.metadata as Record<string, unknown>
        expect((metadata.piImportState as Record<string, unknown>).state).toBe('diverged')
    })

    it('does not reapply transcript launch hints over a HAPI-side model change on re-import', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const piTranscript: LocalTranscript = {
            flavor: 'pi',
            id: 'pi-hints',
            title: 'Pi hints session',
            cwd: '/tmp/project',
            file: '/tmp/pi-hints.jsonl',
            modifiedAt: 1,
            launch: { model: 'gemini-3.8-flash', effort: 'low' },
            messages: [
                { id: 'pi:pi-hints:e1:user', createdAt: 1, content: userContent('hello'), anchor: 'e1', historyPoint: 'e1' }
            ],
            anchorOrder: ['e1'],
            cursor: 'e1'
        }
        await importLocalTranscript({ store, engine, namespace: 'default', source: PI_LOCAL_SESSION_SOURCE, transcript: piTranscript, machine: machine() })
        const session = store.sessions.getSessionsByNamespace('default')[0]!
        store.sessions.setSessionModel(session.id, 'user-choice', 'default', { touchUpdatedAt: false })

        const extended: LocalTranscript = {
            ...piTranscript,
            messages: [
                ...piTranscript.messages,
                { id: 'pi:pi-hints:e2:user', createdAt: 2, content: userContent('a later turn'), anchor: 'e2', historyPoint: 'e2' }
            ],
            anchorOrder: ['e1', 'e2'],
            cursor: 'e2'
        }
        const outcome = await importLocalTranscript({ store, engine, namespace: 'default', source: PI_LOCAL_SESSION_SOURCE, transcript: extended, machine: machine() })
        expect(outcome.action).toBe('updated')
        const updated = store.sessions.getSessionByNamespace(session.id, 'default')!
        expect(updated.model).toBe('user-choice')
    })

    it('stamps already_in_hapi as failed instead of diverged', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const created = store.sessions.getOrCreateSession('hapi-native-pi', {
            machineId: 'm-1',
            flavor: 'pi',
            piSessionId: 'pi-native'
        }, {}, 'default')
        store.messages.addImportedMessage(created.id, userContent('typed in HAPI'), 'local-1', 1)
        const transcript: LocalTranscript = {
            flavor: 'pi',
            id: 'pi-native',
            title: 'Pi native session',
            cwd: '/tmp/project',
            file: '/tmp/pi-native.jsonl',
            modifiedAt: 1,
            messages: [
                { id: 'pi:pi-native:e1:user', createdAt: 1, content: userContent('hello from pi'), anchor: 'e1', historyPoint: 'e1' },
                { id: 'pi:pi-native:e2:user', createdAt: 2, content: userContent('a newer turn'), anchor: 'e2', historyPoint: 'e2' }
            ],
            anchorOrder: ['e1', 'e2'],
            cursor: 'e2'
        }
        const outcome = await importLocalTranscript({ store, engine, namespace: 'default', source: PI_LOCAL_SESSION_SOURCE, transcript, machine: machine() })
        expect(outcome.error).toMatchObject({ code: 'already_in_hapi' })
        const metadata = store.sessions.getSessionByNamespace(created.id, 'default')!.metadata as Record<string, unknown>
        expect((metadata.piImportState as Record<string, unknown>).state).toBe('failed')
    })

    it('preserves a custom HAPI session name on re-import', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const transcript = opencodeTranscript('ses-1', ['one'])
        await importLocalTranscript({ store, engine, namespace: 'default', source: OPENCODE_LOCAL_SESSION_SOURCE, transcript, machine: machine() })
        const session = store.sessions.getSessionsByNamespace('default')[0]!
        store.sessions.updateSessionMetadata(session.id, { ...(session.metadata as Record<string, unknown>), name: 'My custom name' }, session.metadataVersion, 'default')
        await importLocalTranscript({
            store, engine, namespace: 'default', source: OPENCODE_LOCAL_SESSION_SOURCE,
            transcript: opencodeTranscript('ses-1', ['one', 'two']), machine: machine()
        })
        const renamed = store.sessions.getSessionByNamespace(session.id, 'default')!
        expect((renamed.metadata as Record<string, unknown>).name).toBe('My custom name')
    })

    it('reports already_in_hapi for a HAPI-created session bound to the native id', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const created = store.sessions.getOrCreateSession('live-tag', { flavor: 'opencode', opencodeSessionId: 'ses-1', machineId: 'm-1' }, null, 'default')
        store.messages.addImportedMessage(created.id, userContent('hello from hapi'), 'local-1', 1)
        const outcome = await importLocalTranscript({
            store, engine, namespace: 'default', source: OPENCODE_LOCAL_SESSION_SOURCE,
            transcript: opencodeTranscript('ses-1', ['native history']), machine: machine()
        })
        expect(outcome).toMatchObject({
            hapiSessionId: created.id,
            error: { code: 'already_in_hapi' }
        })
    })

    it('re-imports a rotated Claude transcript into the original session', async () => {
        const { store, engine } = harness()
        stores.push(store)
        const claudeTranscript = (id: string, entries: Array<{ uuid: string; role: 'user' | 'agent'; text: string }>): LocalTranscript => ({
            flavor: 'claude',
            id,
            title: `Claude ${id}`,
            lastUserMessage: entries.filter((entry) => entry.role === 'user').at(-1)?.text ?? null,
            cwd: '/tmp/project',
            file: `/tmp/.claude/projects/p/${id}.jsonl`,
            modifiedAt: 1_000,
            messages: entries.map((entry) => ({
                id: `claude:${entry.uuid}`,
                createdAt: 1_100,
                content: entry.role === 'user'
                    ? userContent(entry.text)
                    : {
                        role: 'agent',
                        content: { type: 'output', data: { type: 'assistant', uuid: entry.uuid } },
                        meta: { sentFrom: 'cli' }
                    },
                anchor: entry.uuid
            }))
        })
        const first = await importLocalTranscript({
            store, engine, namespace: 'default', source: CLAUDE_LOCAL_SESSION_SOURCE,
            transcript: claudeTranscript('session-a', [
                { uuid: 'u1', role: 'user', text: 'hello' },
                { uuid: 'u2', role: 'agent', text: 'hi there' }
            ]),
            machine: machine()
        })
        expect(first).toMatchObject({ action: 'created', appended: 2 })
        const session = store.sessions.getSessionsByNamespace('default')[0]!
        const metadata = session.metadata as Record<string, unknown>
        expect(metadata.claudeSessionId).toBe('session-a')
        // The import never writes the current id into the history array; the
        // live rotation machinery owns it ("history never contains the
        // current id").
        expect(metadata.claudeSessionIdHistory).toBeUndefined()
        // Row ids carry the uuid only, so a rotated transcript still lines up.
        expect(store.messages.getAllMessages(session.id).map((message) => message.localId)).toEqual(['claude:u1', 'claude:u2'])

        // The live machinery rotates the primary id and moves the old one
        // into the history ("history never contains the current id").
        store.sessions.updateSessionMetadata(
            session.id,
            { ...metadata, claudeSessionId: 'session-b', claudeSessionIdHistory: ['session-a'] },
            session.metadataVersion,
            'default'
        )

        // Re-importing the pre-rotation file matches through the history
        // alias and reports unchanged instead of creating a duplicate.
        const again = await importLocalTranscript({
            store, engine, namespace: 'default', source: CLAUDE_LOCAL_SESSION_SOURCE,
            transcript: claudeTranscript('session-a', [
                { uuid: 'u1', role: 'user', text: 'hello' },
                { uuid: 'u2', role: 'agent', text: 'hi there' }
            ]),
            machine: machine()
        })
        expect(again).toMatchObject({ hapiSessionId: session.id, action: 'unchanged', appended: 0 })

        // Resumed transcript: new session id, copied uuids, one new turn.
        const resumed = await importLocalTranscript({
            store, engine, namespace: 'default', source: CLAUDE_LOCAL_SESSION_SOURCE,
            transcript: claudeTranscript('session-b', [
                { uuid: 'u1', role: 'user', text: 'hello' },
                { uuid: 'u2', role: 'agent', text: 'hi there' },
                { uuid: 'u3', role: 'user', text: 'and one more' }
            ]),
            machine: machine()
        })
        expect(resumed).toMatchObject({ hapiSessionId: session.id, action: 'updated', appended: 1 })
        expect(store.sessions.getSessionsByNamespace('default')
            .filter((candidate) => (candidate.metadata as Record<string, unknown>).flavor === 'claude'))
            .toHaveLength(1)
    })
})