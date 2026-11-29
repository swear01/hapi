package app.hapi.companion.feature.chat

import androidx.annotation.MainThread
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.res.stringResource
import app.hapi.companion.R
import app.hapi.data.api.ChatSessionApi
import app.hapi.data.store.SessionDetailStore
import app.hapi.protocol.wire.ModelError
import app.hapi.protocol.wire.Session
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

internal data class ModelErrorRecoveryState(
    val error: ModelError? = null,
    val canBridge: Boolean = false,
    val busy: Boolean = false,
    val bridging: Boolean = false,
    val failureReason: String? = null,
    @StringRes val fallbackResource: Int? = null,
)

/** The rendered event ID is checked again against the live detail at click time. */
internal class ModelErrorRecovery(
    private val sessionId: String,
    private val api: ChatSessionApi,
    private val store: SessionDetailStore,
    private val scope: CoroutineScope,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    private val mutableState = MutableStateFlow(ModelErrorRecoveryState())
    val state = mutableState.asStateFlow()

    private class Request(val eventId: String, val bridge: Boolean) {
        var started = false
    }
    private var request: Request? = null
    private var pendingBridge: Request? = null
    private var idleReconciliation: Job? = null
    private data class Failure(val request: Request, val reason: String?, @StringRes val fallback: Int)
    private var failure: Failure? = null

    init {
        scope.launch { store.sessionDetail(sessionId).collect { render() } }
    }

    private fun render(session: Session? = store.currentDetail(sessionId)) {
        val error = session?.metadata?.lastModelError?.takeIf { it.recoveryStatus != null }
        val eventId = error?.eventId
        val retryUnsettled = error?.recoveryStatus == ModelErrorStatus.Unrecovered &&
            error.supersededByUserTurn != true && session?.active == true
        if (pendingBridge?.eventId != eventId || !retryUnsettled) {
            pendingBridge = null
        }
        request?.let {
            if (it.eventId != eventId || (it.bridge && session?.active != true)) request = null
        }
        if (session?.thinking == true) activeBridge()?.started = true
        val failedRequest = failure?.request
        if (failedRequest?.eventId != eventId ||
            (failedRequest?.bridge == true && error?.recoveryStatus == ModelErrorStatus.Recovered)
        ) failure = null
        mutableState.value = ModelErrorRecoveryState(
            error = error,
            canBridge = error?.isBridgeable == true &&
                session?.active == true && !session.thinking && session.metadata?.flavor == "cursor",
            busy = request != null,
            bridging = retryUnsettled && activeBridge() != null,
            failureReason = failure?.reason,
            fallbackResource = failure?.fallback,
        )
        reconcileIdleRetry(pendingBridge?.takeIf { it.started && session?.thinking == false })
    }

    private fun activeBridge(): Request? = pendingBridge ?: request?.takeIf { it.bridge }

    private fun reconcileIdleRetry(attempt: Request?) {
        if (attempt == null) {
            idleReconciliation?.cancel()
            idleReconciliation = null
            return
        }
        if (idleReconciliation != null) return
        idleReconciliation = scope.launch {
            delay(5_000) // Recovery metadata can arrive after the turn goes idle.
            try {
                withTimeoutOrNull(3_000) { withContext(io) { store.refreshSessionMetadata(sessionId) } }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // No confirmed outcome was read. The current event still controls the banner.
            }
            idleReconciliation = null
            val detail = store.currentDetail(sessionId)
            val error = detail?.metadata?.lastModelError
            if (pendingBridge === attempt && detail?.active == true && !detail.thinking &&
                error?.eventId == attempt.eventId && error.recoveryStatus == ModelErrorStatus.Unrecovered &&
                error.supersededByUserTurn != true) {
                pendingBridge = null
                fail(attempt, null, R.string.model_error_bridge_unconfirmed)
            }
            render(detail)
        }
    }

    @MainThread fun bridge(eventId: String) = submit(eventId, bridge = true)
    @MainThread fun dismiss(eventId: String) = submit(eventId, bridge = false)

    @MainThread fun captureAbort(): () -> Unit {
        val attempt = activeBridge()
        return {
            if (attempt != null && activeBridge() === attempt) {
                if (pendingBridge === attempt) pendingBridge = null
                if (request === attempt) request = null
                render()
            }
        }
    }

    private fun submit(eventId: String, bridge: Boolean) {
        render()
        val current = state.value
        if (eventId.isBlank() || current.error?.eventId != eventId || current.busy) return
        if (bridge && (!current.canBridge || current.bridging)) return
        val operation = Request(eventId, bridge)
        request = operation
        failure = null
        render()
        scope.launch {
            try {
                if (request === operation) perform(operation)
            } finally {
                if (request === operation) request = null
                render()
            }
        }
    }

    private suspend fun perform(operation: Request) {
        val eventId = operation.eventId
        val bridge = operation.bridge
        var bridgeResponseLost = false
        try {
            if (bridge) {
                val result = withContext(io) { api.bridgeModelError(sessionId, eventId) }
                if (request === operation) {
                    if (result.ok) {
                        pendingBridge = operation
                        render()
                    } else fail(operation, result.reason ?: "not_bridgeable")
                }
            } else {
                withContext(io) { api.acknowledgeModelError(sessionId, eventId) }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            bridgeResponseLost = bridge && e is IOException
            if (request === operation) fail(operation, e.message)
        }
        // A lost response can hide an accepted write; a stale-event rejection can
        // also mean a newer error replaced it. Refresh without sending the action again.
        val readbackError = try {
            store.scheduleRefresh()
            withTimeoutOrNull(3_000) { withContext(io) { store.refreshSessionMetadata(sessionId) } }
            null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            e
        }
        if (request !== operation) return
        if (bridge) {
            if (!bridgeResponseLost) return
            if (!store.currentDetail(sessionId).showsRunningBridge(eventId)) {
                withTimeoutOrNull(3_000) {
                    store.sessionDetail(sessionId).first {
                        request !== operation || it.showsRunningBridge(eventId)
                    }
                }
            }
            if (request === operation && store.currentDetail(sessionId).showsRunningBridge(eventId)) {
                // Either SSE or readback can show that the previously open gate was consumed.
                operation.started = true
                pendingBridge = operation
                failure = null
            }
        } else if (failure == null) {
            val observed = store.currentDetail(sessionId)?.metadata?.lastModelError
            if (readbackError != null) fail(operation, readbackError.message)
            else if (observed?.eventId == eventId && observed.recoveryStatus != null) {
                fail(operation, null, R.string.model_error_ack_unconfirmed)
            }
        }
    }

    private fun Session?.showsRunningBridge(eventId: String): Boolean {
        val error = this?.metadata?.lastModelError
        return this?.active == true && thinking && metadata?.flavor == "cursor" &&
            error?.eventId == eventId && error.recoveryStatus == ModelErrorStatus.Unrecovered &&
            error.supersededByUserTurn != true && error.bridgeable == false
    }

    private fun fail(request: Request, message: String?, @StringRes resource: Int = R.string.model_error_action_failed) {
        failure = Failure(request, message?.takeIf { it.isNotBlank() }, resource)
    }
}

@Composable
internal fun ChatModelErrorRecovery(controller: ModelErrorRecovery) {
    val state by controller.state.collectAsState()
    ModelErrorBanner(
        error = state.error,
        canBridge = state.canBridge,
        bridging = state.bridging,
        busy = state.busy,
        failureReason = state.failureReason ?: state.fallbackResource?.let { stringResource(it) },
        onBridge = controller::bridge,
        onDismiss = controller::dismiss,
    )
}
