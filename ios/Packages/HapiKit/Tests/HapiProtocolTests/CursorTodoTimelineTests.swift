import HapiProtocol
import Testing

@Suite("Cursor todo timeline")
struct CursorTodoTimelineTests {
    private func plan(_ id: String, time: Int, tasks: [String] = [], partial: Bool? = nil) throws -> NormalizedMessage {
        var data: [String: JSONValue] = [
            "type": .string("plan"),
            "entries": .array(tasks.map { .object(["content": .string($0)]) }),
        ]
        if let partial { data["partial"] = .bool(partial) }
        return try #require(normalizeDecryptedMessage(DecryptedMessage(
            id: id,
            content: .object([
                "role": .string("agent"),
                "content": .object(["type": .string("codex"), "data": .object(data)]),
            ]),
            createdAt: time
        )))
    }

    @Test func emptyFullSnapshotHasNoCardWithoutAnEarlierPlan() throws {
        let reply = NormalizedMessage(
            id: "reply", createdAt: 1, content: .agent([.text(.init(text: "Finished", uuid: "reply"))])
        )
        let clear = try plan("clear", time: 2, partial: false)
        let blocks = reduceChatBlocks([reply, clear], agentState: nil).blocks
        #expect(blocks.count == 1)
        #expect(blocks.first?.asAgentText?.text == "Finished")
    }

    @Test func partialSnapshotStaysVisibleUntilTheCardGetsAFullReplacement() throws {
        let partial = try plan("partial", time: 1, partial: true)
        let partialBlocks = reduceChatBlocks([partial], agentState: nil).blocks
        let partialPayload: JSONValue = .object(["plan": .array([]), "source": .string("cursor"), "partial": .bool(true)])
        #expect(partialBlocks.count == 1)
        #expect(partialBlocks.first?.asToolCall?.tool.input == partialPayload)
        #expect(partialBlocks.first?.asToolCall?.tool.result == partialPayload)

        let clear = try plan("clear", time: 2)
        let clearedBlocks = reduceChatBlocks([partial, clear], agentState: nil).blocks
        let fullPayload: JSONValue = .object(["plan": .array([]), "source": .string("cursor")])
        #expect(clearedBlocks.count == 1)
        #expect(clearedBlocks.first?.asToolCall?.tool.input == fullPayload)
        #expect(clearedBlocks.first?.asToolCall?.tool.result == fullPayload)
    }
}
