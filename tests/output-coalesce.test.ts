import test from 'node:test'
import assert from 'node:assert/strict'
import { OutputCoalescer } from '../src/core/output-coalesce.ts'

test('visible terminals write immediately so interactive echo is not delayed', () => {
  const writes: string[] = []
  const coalescer = new OutputCoalescer(text => writes.push(text), 20)
  coalescer.push('a')
  coalescer.push('b')
  assert.deepEqual(writes, ['a', 'b'])
  assert.equal(coalescer.writes, 2)
  assert.equal(coalescer.flushes, 0)
})

test('hidden tabs batch output and flush once when the tab becomes visible', async () => {
  const writes: string[] = []
  const acks: number[] = []
  const coalescer = new OutputCoalescer((text, done) => {
    writes.push(text)
    done?.()
  }, 30)
  coalescer.setHidden(true)
  coalescer.push('hello ', () => acks.push(1))
  coalescer.push('world', () => acks.push(2))
  assert.deepEqual(writes, [])
  coalescer.setHidden(false)
  assert.deepEqual(writes, ['hello world'])
  assert.deepEqual(acks, [1, 2])
  assert.equal(coalescer.flushes, 1)
})

test('hidden tabs flush on a timer without waiting for the tab to become active', async () => {
  const writes: string[] = []
  const coalescer = new OutputCoalescer(text => writes.push(text), 15)
  coalescer.setHidden(true)
  coalescer.push('chunk-1')
  coalescer.push('chunk-2')
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.deepEqual(writes, ['chunk-1chunk-2'])
  assert.equal(coalescer.flushes, 1)
})
