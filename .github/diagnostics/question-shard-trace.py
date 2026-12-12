"""Instrument only this runner's disposable app and test checkouts before the shared APK build."""
from pathlib import Path


def replace_once(source, old, new):
    assert source.count(old) == 1, old
    return source.replace(old, new)


app = Path("android/app/src/main/kotlin/app/hapi/companion/feature/chat/blocks/ToolBodies.kt")
test = Path("android/app/src/androidTest/kotlin/app/hapi/companion/feature/chat/QuestionDetailsTest.kt")
body = replace_once(
    app.read_text(),
    """                val prepared = withContext(Dispatchers.Default) { prettyJson(input) }
                withContext(Dispatchers.Main.immediate) { value = prepared }
            }
            text?.let { ToolTextContent(code = it, language = "json") }""",
    """                val trace = input is JsonObject && "questions" in input
                if (trace) QuestionSourceTrace.mark("prepare")
                val prepared = withContext(Dispatchers.Default) { prettyJson(input) }
                if (trace) QuestionSourceTrace.mark("prepared")
                withContext(Dispatchers.Main.immediate) {
                    value = prepared
                    if (trace) QuestionSourceTrace.mark("published")
                }
            }
            text?.let {
                ToolTextContent(code = it, language = "json")
                if (input is JsonObject && "questions" in input) {
                    androidx.compose.runtime.SideEffect { QuestionSourceTrace.mark("composed") }
                }
            }""",
)
# The clock is monotonic. No I/O runs on the critical path.
body += """
object QuestionSourceTrace {
    private val events = java.util.concurrent.ConcurrentLinkedQueue<String>()
    fun reset() = events.clear()
    fun mark(name: String) {
        val nanos = android.os.SystemClock.elapsedRealtimeNanos()
        events.add("$name=$nanos")
    }
    fun snapshot(): String = events.joinToString(" ")
}
"""
app.write_text(body)
source = replace_once(
    test.read_text(),
    "import androidx.compose.ui.test.performClick",
    """import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.printToLog
import androidx.compose.ui.test.performClick
import app.hapi.companion.feature.chat.blocks.QuestionSourceTrace""",
)
signature = "    @Test fun detailsFollowLiveAnswersWithoutActionsAndKeepSourceAndErrorsAccessible() {"
source = replace_once(
    source,
    signature,
    signature + """
        val args = androidx.test.platform.app.InstrumentationRegistry.getArguments()
        val variant = requireNotNull(args.getString("hapiVariant"))
        check(variant == "control" || variant == "scroll")
        QuestionSourceTrace.reset()
        try {
            runLiveAnswersScenario(variant)
            android.util.Log.i("HapiTrace", "variant=$variant ok " + QuestionSourceTrace.snapshot())
        } catch (failure: Throwable) {
            QuestionSourceTrace.mark("failed")
            android.util.Log.e("HapiTrace", "variant=$variant error " + QuestionSourceTrace.snapshot())
            runCatching { compose.onRoot().printToLog("HapiMerged") }
                .onFailure { android.util.Log.e("HapiMerged", "snapshot failed", it) }
            runCatching { compose.onRoot(useUnmergedTree = true).printToLog("HapiRaw") }
                .onFailure { android.util.Log.e("HapiRaw", "snapshot failed", it) }
            throw failure
        }
    }

    private fun runLiveAnswersScenario(variant: String) {""",
)
source = replace_once(
    source,
    """        compose.onNodeWithText("Source").performScrollTo().assertIsDisplayed().performClick()
        compose.onNodeWithText("Input").assertExists()""",
    """        QuestionSourceTrace.mark("opening")
        compose.onNodeWithText("Source").performScrollTo().assertIsDisplayed().performClick()
        val inputSection = compose.onNodeWithText("Input").assertExists()
        QuestionSourceTrace.mark("input")
        if (variant == "scroll") inputSection.performScrollTo().assertIsDisplayed()
        QuestionSourceTrace.mark("waiting")""",
)
source = replace_once(
    source,
    '        compose.onNodeWithText("Answers").performScrollTo().assertIsDisplayed()',
    '''        QuestionSourceTrace.mark("json")
        compose.onNodeWithText("Answers").performScrollTo().assertIsDisplayed()''',
)
assert source.count('compose.waitUntil("expanded source JSON appears", 10_000)') == 1
assert source.count('createComposeRule()') == 1
assert 'repeat(8)' not in source
test.write_text(source)
