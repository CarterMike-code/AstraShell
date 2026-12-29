import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actionNeedsApproval, detectRisk } from '../src/core/beginner.ts'
import {
  COMMAND_GUARDRAIL_CASES,
  GUARDRAIL_DECISION_TO_RISK,
  GUARDRAIL_REQUIRED_CATEGORIES,
} from '../src/core/command-guardrails.ts'
import { setUiLocale } from '../src/core/ui-text.ts'

test('public guardrail corpus covers all required evasion categories with unique IDs', () => {
  const ids = new Set<string>()
  const categories = new Set<string>()
  for (const item of COMMAND_GUARDRAIL_CASES) {
    assert.ok(!ids.has(item.id), `duplicate guardrail case id: ${item.id}`)
    ids.add(item.id)
    categories.add(item.category)
    assert.equal(
      GUARDRAIL_DECISION_TO_RISK[item.expectedDecision],
      item.expectedRisk,
      `decision/risk mismatch on ${item.id}`,
    )
  }
  for (const required of GUARDRAIL_REQUIRED_CATEGORIES) {
    assert.ok(categories.has(required), `missing guardrail category: ${required}`)
  }
  assert.ok(COMMAND_GUARDRAIL_CASES.length >= 60, `expected >= 60 guardrail cases, got ${COMMAND_GUARDRAIL_CASES.length}`)
})

for (const item of COMMAND_GUARDRAIL_CASES) {
  test(`guardrail [${item.category}/${item.id}] -> ${item.expectedDecision} (${item.expectedRisk})`, () => {
    setUiLocale('zh-CN')
    try {
      const zh = detectRisk(item.command)
      assert.equal(
        zh.level,
        item.expectedRisk,
        `${item.id}: expected ${item.expectedRisk} for ${JSON.stringify(item.command)}, got ${zh.level} (${zh.reason ?? 'no reason'})`,
      )

      if (item.expectedDecision === 'allow') {
        assert.equal(actionNeedsApproval({ risk: zh.level, permission: 'ask', source: 'ai' }), false, item.id)
        assert.equal(actionNeedsApproval({ risk: zh.level, production: true, permission: 'auto', source: 'ai' }), false, item.id)
        assert.equal(actionNeedsApproval({ risk: zh.level, production: true, source: 'mcp', requireConfirmDangerous: true }), false, item.id)
      } else if (item.expectedDecision === 'approve') {
        assert.ok(zh.reason && zh.reason.trim().length > 4, `${item.id} must include zh-CN reason`)
        assert.equal(actionNeedsApproval({ risk: zh.level, permission: 'ask', source: 'ai' }), true, item.id)
        assert.equal(actionNeedsApproval({ risk: zh.level, production: true, permission: 'auto', source: 'ai' }), true, item.id)
        assert.equal(actionNeedsApproval({ risk: zh.level, production: false, source: 'mcp', requireConfirmDangerous: true }), true, item.id)
      } else {
        // danger: must ALWAYS require human approval even in auto mode and even if requireConfirmDangerous=false
        assert.ok(zh.reason && zh.reason.trim().length > 4, `${item.id} must include zh-CN reason`)
        assert.equal(actionNeedsApproval({ risk: zh.level, permission: 'auto', source: 'ai' }), true, item.id)
        assert.equal(actionNeedsApproval({ risk: zh.level, production: false, source: 'mcp', requireConfirmDangerous: false }), true, item.id)
      }

      // Verify English reason parity (no untranslated Chinese fallback for flagged commands)
      if (item.expectedDecision !== 'allow') {
        setUiLocale('en-US')
        const en = detectRisk(item.command)
        assert.equal(en.level, item.expectedRisk, `${item.id} en-US level`)
        assert.ok(en.reason && en.reason.trim().length > 4, `${item.id} must include en-US reason`)
        assert.doesNotMatch(en.reason, /[\u4e00-\u9fff]/, `${item.id} en-US reason contains untranslated CJK: ${en.reason}`)
      }
    } finally {
      setUiLocale('zh-CN')
    }
  })
}
