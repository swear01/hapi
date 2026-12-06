import Foundation
import HapiClient
import Testing

@Suite("DiffReviewStore")
@MainActor
struct DiffReviewStoreTests {
    private func makeIsolatedDefaults() -> (UserDefaults, String) {
        let suiteName = "hapi.diffReview.tests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        return (defaults, suiteName)
    }

    @Test func upsertsReplacesPersistsAndClearsComments() {
        let (defaults, suiteName) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let store = DiffReviewStore(scope: "hub-a", defaults: defaults)
        let first = DiffReviewComment(
            path: "src/app.swift",
            staged: false,
            lineNumber: 12,
            lineKind: .addition,
            snippet: "+ let x = 1",
            comment: "  Rename x to count  "
        )
        store.upsert(first, sessionId: "s1")

        #expect(store.comments(forSession: "s1").count == 1)
        #expect(store.comments(forSession: "s1").first?.comment == "Rename x to count")
        #expect(store.commentedLineKeys(forSession: "s1", path: "src/app.swift", staged: false) == ["12:addition"])

        // Same line replaces rather than duplicating.
        let updated = DiffReviewComment(
            path: "src/app.swift",
            staged: false,
            lineNumber: 12,
            lineKind: .addition,
            snippet: "+ let x = 1",
            comment: "Use itemCount"
        )
        store.upsert(updated, sessionId: "s1")
        #expect(store.comments(forSession: "s1").count == 1)
        #expect(store.comments(forSession: "s1").first?.comment == "Use itemCount")

        // Survives reload from UserDefaults.
        let reloaded = DiffReviewStore(scope: "hub-a", defaults: defaults)
        #expect(reloaded.comments(forSession: "s1").count == 1)
        #expect(reloaded.comments(forSession: "s1").first?.comment == "Use itemCount")

        // Blank comment removes the line entry.
        var cleared = updated
        cleared.comment = "   \n "
        reloaded.upsert(cleared, sessionId: "s1")
        #expect(reloaded.comments(forSession: "s1").isEmpty)
    }

    @Test func formatsGroupedReviewPromptWithDiffSnippets() {
        let comments = [
            DiffReviewComment(
                path: "Sources/A.swift",
                staged: false,
                lineNumber: 40,
                lineKind: .addition,
                snippet: "  func f() {\n+     fatalError()\n  }",
                comment: "Throw an error instead of crashing."
            ),
            DiffReviewComment(
                path: "Sources/B.swift",
                staged: true,
                lineNumber: 8,
                lineKind: .deletion,
                snippet: "- guard ok else { return }",
                comment: "Keep this guard."
            ),
            DiffReviewComment(
                path: "Sources/A.swift",
                staged: false,
                lineNumber: 10,
                lineKind: .context,
                snippet: "  let timeout = 5",
                comment: "Make timeout configurable."
            ),
        ]

        let prompt = DiffReviewStore.formatReviewPrompt(comments)
        #expect(prompt.contains("### `Sources/A.swift`"))
        #expect(prompt.contains("### `Sources/B.swift`"))
        #expect(prompt.contains("**Line 10** (context):"))
        #expect(prompt.contains("**Line 40** (added):"))
        #expect(prompt.contains("**Line 8** (staged, removed):"))
        #expect(prompt.contains("```diff\n  func f() {\n+     fatalError()\n  }\n```"))
        // Line 10 should sort before line 40 within Sources/A.swift.
        let r10 = prompt.range(of: "**Line 10**")!.lowerBound
        let r40 = prompt.range(of: "**Line 40**")!.lowerBound
        #expect(r10 < r40)
    }

    @Test func senderKeepsDraftsEditedWhileSendIsInFlight() async {
        let (defaults, suiteName) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let store = DiffReviewStore(scope: "hub-edit", defaults: defaults)
        let original = DiffReviewComment(
            id: "c1",
            path: "Sources/A.swift",
            staged: false,
            lineNumber: 12,
            lineKind: .addition,
            snippet: "+ let x = 1",
            comment: "Rename x"
        )
        store.upsert(original, sessionId: "s1")

        let sender = DiffReviewSender()
        let delivered = await sender.send(sessionId: "s1", store: store) { _ in
            var edited = original
            edited.comment = "Rename x to count"
            store.upsert(edited, sessionId: "s1")
        }
        #expect(delivered)
        #expect(store.comments(forSession: "s1").map(\.comment) == ["Rename x to count"])
    }

    @Test func senderPreservesDraftsOnFailureAndClearsSentIdsOnRetrySuccess() async {
        let (defaults, suiteName) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let store = DiffReviewStore(scope: "hub-send", defaults: defaults)
        let first = DiffReviewComment(
            id: "c1",
            path: "Sources/A.swift",
            staged: false,
            lineNumber: 12,
            lineKind: .addition,
            snippet: "+ let x = 1",
            comment: "Rename x"
        )
        store.upsert(first, sessionId: "s1")

        let sender = DiffReviewSender()
        var attempts = 0
        let firstAttempt = await sender.send(sessionId: "s1", store: store) { _ in
            attempts += 1
            throw APIError(status: 503, code: "CLI is offline")
        }
        #expect(!firstAttempt)
        #expect(attempts == 1)
        #expect(!sender.isSending(sessionId: "s1"))
        #expect(sender.errorMessage(forSession: "s1") == "HTTP 503 (CLI is offline)")
        #expect(store.comments(forSession: "s1").map(\.id) == ["c1"])

        // Non-LocalizedError falls back to the localized notice key.
        let nonLocalizedAttempt = await sender.send(sessionId: "s1", store: store) { _ in
            attempts += 1
            throw URLError(.notConnectedToInternet)
        }
        #expect(!nonLocalizedAttempt)
        #expect(sender.errorMessage(forSession: "s1") == DiffReviewSender.fallbackErrorMessage)
        #expect(store.comments(forSession: "s1").map(\.id) == ["c1"])

        // Retry succeeds: clears sent draft while preserving any draft added mid-flight,
        // and blocks overlapping sends for the same session.
        var deliveredPrompt: String?
        let secondAttempt = await sender.send(sessionId: "s1", store: store) { prompt in
            #expect(sender.isSending(sessionId: "s1"))
            let concurrent = await sender.send(sessionId: "s1", store: store) { _ in
                Issue.record("Overlapping send must be ignored while in flight")
            }
            #expect(!concurrent)

            store.upsert(
                DiffReviewComment(
                    id: "c2",
                    path: "Sources/B.swift",
                    staged: false,
                    lineNumber: 4,
                    lineKind: .context,
                    snippet: "  let y = 2",
                    comment: "Added while sending"
                ),
                sessionId: "s1"
            )
            deliveredPrompt = prompt
        }
        #expect(secondAttempt)
        #expect(deliveredPrompt?.contains("Rename x") == true)
        #expect(sender.errorMessage(forSession: "s1") == nil)
        #expect(!sender.isSending(sessionId: "s1"))
        #expect(store.comments(forSession: "s1").map(\.id) == ["c2"])
    }
}
