import { z } from 'zod'
import { SESSION_ID_PREFIX_PARAM_DESCRIPTION } from '@hapi/protocol/sessionCitation'
import type { ApiSessionClient } from '@/api/apiSession'
import { ANSWER_PEER_PERMISSION_TOOL_NAME, DELETE_PEER_TOOL_NAME } from '@/modules/common/peerTools'
import { requireHumanApproval } from './humanApproval'
import { preparePermissionAnswer, prepareSessionDelete, type PreparedPeerAction } from './sessionControl'

const USER_APPROVAL_NOTE = 'Outside YOLO mode the call waits until the user approves it. '

export const ANSWER_PEER_PERMISSION_TOOL_DESCRIPTION = 'Approve or deny one pending permission request of another HAPI session. '
    + 'Read it with inspect_peer first and judge what it would do. '
    + USER_APPROVAL_NOTE
    + 'Not for questions or this session\'s own requests.'
export const DELETE_PEER_TOOL_DESCRIPTION = 'Permanently delete an inactive HAPI session and its history. `hapi archive <id>` only stops it. '
    + USER_APPROVAL_NOTE
    + 'Delete only sessions you started or the user named.'

const answerInput = z.object({
    sessionIdPrefix: z.string().trim().min(1).describe(SESSION_ID_PREFIX_PARAM_DESCRIPTION),
    requestId: z.string().min(1).describe('Id of the pending request, as shown by inspect_peer'),
    approve: z.boolean().describe('true approves this one request, false denies it')
})
const deleteInput = z.object({
    sessionId: z.string().trim().min(1).describe('Full session id (not a prefix) of an inactive session')
})

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError: boolean }
type ApprovalClient = Parameters<typeof requireHumanApproval>[0] & Pick<ApiSessionClient, 'sessionId'>

const result = (text: string, isError = false): ToolResult => ({ content: [{ type: 'text', text }], isError })

async function runWithApproval(
    client: ApprovalClient,
    tool: string,
    prepare: () => Promise<PreparedPeerAction>,
    signal: AbortSignal | undefined
): Promise<ToolResult> {
    try {
        const action = await prepare()
        const approval = await requireHumanApproval(client, { tool: `mcp__hapi__${tool}`, arguments: action.details, signal })
        if (!approval.approved) return result(`Not done: ${approval.reason}`, true)
        await action.run()
        return result(`Done: ${String(action.details.action)} for ${action.session.id} (${action.session.name})`)
    } catch (error) {
        return result(`Failed: ${error instanceof Error ? error.message : String(error)}`, true)
    }
}

export const PEER_ACTION_TOOLS = [
    {
        name: ANSWER_PEER_PERMISSION_TOOL_NAME,
        config: {
            title: 'Answer Peer Permission',
            description: ANSWER_PEER_PERMISSION_TOOL_DESCRIPTION,
            inputSchema: answerInput as z.ZodTypeAny
        },
        run: (client: ApprovalClient, args: unknown, signal?: AbortSignal) => runWithApproval(
            client,
            ANSWER_PEER_PERMISSION_TOOL_NAME,
            async () => {
                const { sessionIdPrefix, requestId, approve } = answerInput.parse(args)
                return preparePermissionAnswer(sessionIdPrefix, requestId, approve, { callerSessionId: client.sessionId })
            },
            signal
        )
    },
    {
        name: DELETE_PEER_TOOL_NAME,
        config: {
            title: 'Delete Peer Session',
            description: DELETE_PEER_TOOL_DESCRIPTION,
            inputSchema: deleteInput as z.ZodTypeAny
        },
        run: (client: ApprovalClient, args: unknown, signal?: AbortSignal) => runWithApproval(
            client,
            DELETE_PEER_TOOL_NAME,
            async () => prepareSessionDelete(deleteInput.parse(args).sessionId, { callerSessionId: client.sessionId }),
            signal
        )
    }
] as const
