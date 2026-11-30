import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildContext, readResponse } from '../study.mjs'

test('study context ranks matching text and ignores recordings with no transcript', () => {
  const result = buildContext([
    { id: 'recording', name: 'lecture.m4a', text: '' },
    { id: 'unrelated', name: 'other.txt', text: 'Database indexes' },
    { id: 'correct', name: 'graphs.txt', text: 'Kruskal chooses the next cheapest edge.' }
  ], 'How does Kruskal work?')
  assert.equal(result[0].id, 'correct')
  assert.equal(result.length, 2)
})

test('text events can span chunks and must end with a completed event', async () => {
  const delta = 'data: {"type":"response.output_text.delta","delta":"One [1]"}\r\n\r\n'
  const done = 'data: {"type":"response.completed"}\n\n'
  assert.equal(await readResponse([Buffer.from(delta.slice(0, 25)), Buffer.from(delta.slice(25) + done)]), 'One [1]')
  await assert.rejects(readResponse([Buffer.from(delta)]), /no complete answer/)
})

test('notebook creation, upload, playback ranges, and sign-in start work locally', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'lecture-desk-'))
  const listener = createServer()
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve))
  const { port } = listener.address()
  await new Promise(resolve => listener.close(resolve))
  const mock = join(folder, 'openai.mjs')
  await writeFile(mock, String.raw`
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const issuer = 'https://auth.openai.com'
const jwks = issuer + '/.well-known/jwks.json'
const encode = item => Buffer.from(JSON.stringify(item)).toString('base64url')
globalThis.fetch = async (url, options) => {
  if (url === issuer + '/.well-known/openid-configuration') {
    return Response.json({ issuer, jwks_uri: jwks })
  }
  if (url === jwks) return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test' }] })
  if (url === issuer + '/api/accounts/oauth/token') {
    const body = options.body
    const [nonce, challenge] = body.get('code').split('.')
    assert.equal(body.get('resource'), 'https://api.openai.com/v1')
    assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), challenge)
    const jwt = encode({ kid: 'test', alg: 'RS256' }) + '.' + encode({
      nonce, iss: issuer, aud: body.get('client_id'), exp: Date.now() / 1000 + 100, sub: 'sample'
    })
    return Response.json({
      token_type: 'Bearer', access_token: 'test-access', refresh_token: 'test-refresh',
      scope: 'chatgpt.tokens.use.direct resource.invoke', expires_in: 3600,
      id_token: jwt + '.' + sign('RSA-SHA256', Buffer.from(jwt), privateKey).toString('base64url')
    })
  }
  if (url === 'https://api.openai.com/v1/responses') {
    assert.equal(options.headers.Authorization, 'Bearer test-access')
    const request = JSON.parse(options.body)
    assert.equal(request.stream, true)
    assert.equal(request.store, false)
    const { excerpts } = JSON.parse(request.input[1].content)
    assert.equal(excerpts[0].title, 'lecture transcript.txt')
    return new Response(
      'data: {"type":"response.output_text.delta","delta":"Kruskal chooses edges in order. [1]"}\n\n' +
      'data: {"type":"response.completed"}\n\n'
    )
  }
  throw new Error('Unexpected upstream request')
}
`)
  const child = spawn(process.execPath, ['--import', mock, 'server.mjs'], {
    env: { ...process.env, PORT: String(port), LECTURE_DESK_DATA: folder }, stdio: ['ignore', 'pipe', 'inherit']
  })
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = new Promise(resolve => child.once('close', resolve))
      child.kill()
      await exit
    }
    await rm(folder, { recursive: true, force: true })
  })
  await new Promise((resolve, reject) => {
    child.stdout.once('data', resolve)
    child.once('error', reject)
    child.once('exit', () => reject(new Error('Local app exited before starting.')))
  })
  const origin = 'http://127.0.0.1:' + port
  const base = origin + '/api/notebooks'
  const session = await fetch(origin + '/api/session').then(res => res.json())
  const headers = { 'X-Lecture-Desk': session.csrf, Origin: origin }
  const denied = await fetch(base, { method: 'POST', body: '{"name":"COSC"}' })
  assert.equal(denied.status, 403)
  const created = await fetch(base, { method: 'POST', headers, body: '{"name":"COSC"}' })
  assert.equal(created.status, 201)
  const { id } = await created.json()
  const upload = name => base + '/' + id + '/upload?name=' + encodeURIComponent(name)
  const txt = await fetch(upload('lecture transcript.txt'), { method: 'POST', headers, body: 'Kruskal chooses edges in order.' })
  assert.equal(txt.status, 201)
  const transcript = await txt.json()
  assert.equal(transcript.searchable, true)
  const recording = await fetch(upload('lecture.m4a'), { method: 'POST', headers, body: 'test recording bytes' })
  assert.equal(recording.status, 201)
  const audio = await recording.json()
  assert.equal(audio.searchable, false)
  const range = await fetch(base + '/' + id + '/sources/' + audio.id + '/file', { headers: { Range: 'bytes=0-3' } })
  assert.equal(range.status, 206)
  assert.equal(await range.text(), 'test')
  const records = JSON.parse(await readFile(join(folder, 'notebooks.json'), 'utf8'))
  assert.equal(records[0].sources.length, 2)
  assert.equal((await fetch(origin + '/api/models')).status, 403)
  const materials = base + '/' + id + '/materials'
  const draft = { mode: 'quiz', folder: 'Graphs', title: 'Quiz one', sourceIds: [transcript.id],
    items: [{ front: 'Which algorithm finds a minimum spanning tree?', choices: ['Kruskal', 'Dijkstra'], correct: 0 }] }
  const local = await fetch(materials, { method: 'POST', headers, body: JSON.stringify(draft) })
  assert.equal(local.status, 201)
  const saved = await local.json()
  assert.equal(saved.folder, 'Graphs')
  draft.items[0].correct = 20
  const edit = (data) => fetch(materials + '/' + saved.id, { method: 'PUT', headers, body: JSON.stringify(data) })
  assert.equal((await edit(draft)).status, 400)
  draft.items[0].correct = 0
  draft.folder = 'Final review'
  assert.equal((await edit(draft)).status, 200)
  const reopened = await fetch(base + '/' + id).then(response => response.json())
  assert.equal(reopened.entries[0].folder, 'Final review')
  assert.deepEqual(reopened.entries[0].items, draft.items)
  assert.deepEqual(await fetch(origin + '/api/transcriptions').then(response => response.json()), [])

  const login = await fetch(origin + '/api/auth/start', { method: 'POST', headers, body: '{}' })
  assert.equal(login.status, 200)
  const authorize = new URL((await login.json()).url)
  assert.equal(authorize.origin, 'https://auth.openai.com')
  assert.equal(authorize.searchParams.get('redirect_uri'), origin + '/auth/callback')
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256')
  assert.match(authorize.searchParams.get('scope'), /chatgpt.tokens.use.direct/)
  const invalidCallback = await fetch(origin + '/auth/callback?state=invalid', { redirect: 'manual' })
  assert.equal(invalidCallback.headers.get('location'), '/?auth=failed')

  const callback = new URL(authorize.searchParams.get('redirect_uri'))
  callback.search = new URLSearchParams({
    state: authorize.searchParams.get('state'), client_id: 'oaiapp_test',
    code: authorize.searchParams.get('nonce') + '.' + authorize.searchParams.get('code_challenge')
  })
  const connected = await fetch(callback, { redirect: 'manual' })
  assert.equal(connected.headers.get('location'), '/?auth=connected')
  const authenticated = await fetch(origin + '/api/session').then(response => response.json())
  assert.equal(authenticated.authorized, true)
  assert.equal(JSON.stringify(authenticated).includes('test-access'), false)
  const answer = await fetch(base + '/' + id + '/study', {
    method: 'POST', headers, body: JSON.stringify({
      question: 'What does Kruskal do?', model: 'test-model', sourceIds: [transcript.id, audio.id]
    })
  })
  assert.equal(answer.status, 201)
  const entry = await answer.json()
  assert.match(entry.answer, /\[1\]/)
  assert.deepEqual(entry.references, [[transcript.id, transcript.name]])
  assert.equal((await fetch(base + '/' + id).then(response => response.json())).entries.length, 2)
})
