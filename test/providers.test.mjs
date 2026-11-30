import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { configure, connections, providerReply } from '../providers.mjs'

test('connections expose model IDs only and route requests to the selected provider', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lecture-desk-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, ...options })
    if (options.method === 'GET') return Response.json({})
    return Response.json(url.includes('anthropic.com')
      ? { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Claude answer' }] }
      : { candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'hidden' }, { text: 'Gemini answer' }] } }] })
  })
  const messages = [{ role: 'developer', content: 'Study' }, { role: 'user', content: 'Question' }]
  for (const [provider, name] of [['claude', 'Claude'], ['gemini', 'Gemini']]) {
    await configure(directory, { provider, model: 'test-model', key: 'test-secret' })
    assert.equal(await providerReply(directory, provider + ':test-model', messages), name + ' answer')
    const request = requests.at(-1)
    assert.equal(request.headers[provider === 'claude' ? 'x-api-key' : 'x-goog-api-key'], 'test-secret')
    assert.equal(request.url.includes('test-secret'), false)
    assert.equal(JSON.stringify(connections(directory)).includes('test-secret'), false)
    await configure(directory, { provider }, true)
    await assert.rejects(providerReply(directory, provider + ':test-model', messages))
  }
})
