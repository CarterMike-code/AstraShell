import type { DesktopEvent } from '../src/core/types'
import type { RemoteConnection } from './connection'
import type { SessionLogs } from './session-log'
import type { TextWatch } from './watch-text'
import type { DragOut } from './drag-out'

/** Pause recording and auto-upload watchers across reconnect; stop them only when the session ends. */
export function applySessionContinuity(
  event: DesktopEvent,
  sessions: Map<string, RemoteConnection>,
  logs: SessionLogs,
  watch: TextWatch,
  drag: DragOut,
) {
  if (event.kind === 'reconnecting') {
    const active = sessions.get(event.sessionId)
    if (active) watch.pause(active)
    if (logs.has(event.sessionId)) logs.pause(event.sessionId)
    void drag.clear(event.sessionId)
    return
  }
  if (event.kind === 'reconnected') {
    const active = sessions.get(event.sessionId)
    if (logs.has(event.sessionId)) logs.resume(event.sessionId)
    if (active) void watch.resume(active)
    return
  }
  if (event.kind === 'closed') {
    const active = sessions.get(event.sessionId)
    if (active) watch.stop(active)
    if (logs.has(event.sessionId)) void logs.stop(event.sessionId)
    void drag.clear(event.sessionId)
  }
}
