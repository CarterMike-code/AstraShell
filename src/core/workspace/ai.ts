import { uiText } from '../ui-text'
import type { AppControlController } from '../ai-app-control'
import { exportMemoriesJson, importMemoriesJson } from '../ai-memory'
import { executeFleetRunbook, type FleetRunReport, type OpsRunbook } from '../ai-runbook'
import type { Session } from '../session'
import type { Workspace } from '../workspace'
import { buildAppController } from './ai-app-controller'
import { aiMemoryExtMethods } from './ai-memory-ext'
import { aiChatMethods } from './ai-chat'
import { aiBridgeMethods } from './ai-bridge'

const coreAiEntryMethods = {
  get appController(): AppControlController {
    return buildAppController(this)
  },

  exportMemoriesText(): string {
    return exportMemoriesJson(this.memoryBank, this.memoryScope)
  },

  importMemoriesText(raw: string): number {
    const res = importMemoriesJson(raw, this.memoryScope, this.memoryBank)
    this.memoryBank = res.merged
    this.persist('aiMemories', this.memoryBank)
    this.update()
    return res.added
  },

  async runFleetRunbook(
    runbook: OpsRunbook,
    sessionIds: string[],
    approve: (req: { target: { sessionId: string; hostId: string; hostName: string; production?: boolean }; step: { id: string; title: string; command: string }; risk: string; reason: string }) => Promise<boolean>,
  ): Promise<FleetRunReport> {
    const targets = sessionIds
      .map(sid => this.connected.find(s => s.id === sid && !s.isLocal))
      .filter((s): s is Session => Boolean(s))
      .map(s => ({ sessionId: s.id, hostId: s.host.id, hostName: s.host.name, production: s.host.production }))
    return executeFleetRunbook(runbook, targets, {
      token: this.aiStatus.token,
      exec: async (sid, command, timeoutMs) => {
        const s = this.connected.find(item => item.id === sid)
        if (!s) throw new Error(uiText('workspace.targetSessionDisconnected'))
        return s.execCommand(command, timeoutMs)
      },
      approve,
    })
  },
} satisfies ThisType<Workspace>

type AiMethods = typeof aiMemoryExtMethods & typeof coreAiEntryMethods & typeof aiChatMethods & typeof aiBridgeMethods

const combined = {} as AiMethods
for (const part of [aiMemoryExtMethods, coreAiEntryMethods, aiChatMethods, aiBridgeMethods]) {
  Object.defineProperties(combined, Object.getOwnPropertyDescriptors(part))
}

export const aiMethods: AiMethods = combined
