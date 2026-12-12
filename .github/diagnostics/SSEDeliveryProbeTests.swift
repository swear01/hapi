import Foundation
import HapiProtocol
import Testing
@testable import HapiClient

/// Diagnostic only. Run with swift test --filter SSEDeliveryProbeTests.
struct SSEDeliveryProbeTests {
    @Test(.serialized, arguments: 0..<64)
    func observeCursorBeforeCollection(_ sample: Int) async throws {
        let delayMs = sample.isMultiple(of: 2) ? 0 : 25
        let first = SyncEvent.sessionRemoved(namespace: "ns", sessionId: "s-1")
        let second = SyncEvent.messagesInvalidated(namespace: nil, sessionId: "s-2")
        let tokens = TokenSource(["tok-1"])
        let transport = FakeTransport()
        let client = SSEClient(
            configuration: SSEClientConfiguration(
                baseUrl: URL(string: "https://hub.test")!,
                tokenProvider: { tokens.next() },
                scope: .global,
                visibility: "visible",
                jitterMs: { 0 }
            ),
            transport: transport,
            clock: ManualClock()
        )
        let stream = await client.start()
        let box = EventBox()
        let drained = Flag()
        let collector = Task {
            for await event in stream {
                // Only the final consumer append is delayed. Never delay the producer.
                if delayMs > 0, event == .event(second) {
                    try? await Task.sleep(for: .milliseconds(delayMs))
                }
                box.append(event)
            }
            drained.set()
        }
        let connection = try #require(await transport.nextConnection())
        connection.open()
        connection.sendHandshake()
        connection.sendEvent(
            "{\"type\":\"session-removed\",\"namespace\":\"ns\",\"sessionId\":\"s-1\"}",
            id: "good-1"
        )
        #expect(await waitUntil { await client.lastEventId == "good-1" })
        connection.sendEvent("{\"type\":\"session-removed\",\"namespace\":\"ns\"}", id: "bad-1")
        let moved = await waitUntil(timeoutMs: 300) { await client.lastEventId == "bad-1" }
        #expect(!moved)
        connection.sendEvent("{\"type\":\"messages-invalidated\",\"sessionId\":\"s-2\"}", id: "good-2")
        #expect(await waitUntil { await client.lastEventId == "good-2" })

        // Record the original assertion point before any extra suspension.
        let oldCount = box.syncEvents.count
        let cursor = await client.lastEventId
        let state = await client.state
        #expect(cursor == "good-2")
        #expect(state == .connected)
        #expect(await waitUntil { box.syncEvents.last == second })
        let delivered = box.syncEvents
        #expect(delivered.count == 2)
        #expect(delivered == [first, second])
        #expect(await client.state == .connected)

        await client.stop()
        let finished = await waitUntil { drained.isSet }
        #expect(finished)
        if !finished { collector.cancel() }
        let final = box.syncEvents
        #expect(final == [first, second])
        print("SSE_PROBE sample=\(sample) delay_ms=\(delayMs) old_count=\(oldCount) "
            + "cursor=\(cursor ?? "none") state=\(state) moved=\(moved) "
            + "delivered_count=\(delivered.count) drained=\(finished) final_count=\(final.count)")
    }
}
