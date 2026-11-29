package app.hapi.companion.feature.chat

import app.hapi.protocol.catalog.PermissionMode
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Cursor confirmations outlive chat navigation, but never the active hub. */
class CursorPermissionChanges(private val scope: CoroutineScope) {
    private val pending = MutableStateFlow<Map<String, PermissionMode>>(emptyMap())

    fun modeFor(sessionId: String): PermissionMode? = pending.value[sessionId]

    fun observe(sessionId: String) = pending.map { it[sessionId] }.distinctUntilChanged()

    fun start(sessionId: String, mode: PermissionMode, apply: suspend () -> Unit): Boolean {
        while (true) {
            val current = pending.value
            if (sessionId in current) return false
            if (pending.compareAndSet(current, current + (sessionId to mode))) break
        }
        scope.launch {
            try {
                apply()
            } finally {
                pending.update { it - sessionId }
            }
        }
        return true
    }
}
