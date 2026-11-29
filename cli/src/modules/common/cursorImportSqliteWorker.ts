import { evaluateCursorImportSqliteTask, type CursorImportSqliteTask } from './cursorImportSessions'

declare const self: Pick<Worker, 'onmessage' | 'postMessage'>

self.onmessage = (event: MessageEvent<CursorImportSqliteTask>) => {
    try {
        self.postMessage(evaluateCursorImportSqliteTask(event.data))
    } catch (error) {
        self.postMessage({ error: error instanceof Error ? error.message : String(error) })
    }
}
