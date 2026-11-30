import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const names = { claude: 'Claude', gemini: 'Gemini' }
const failure = (status, message) => Object.assign(new Error(message), { status })

function settings(directory) {
  try { return JSON.parse(readFileSync(join(directory, 'providers.json'), 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error }
}

export function connections(directory) {
  return Object.entries(settings(directory)).map(([id, value]) => ({ id, name: names[id], model: value.model }))
}

async function call(id, key, url, body) {
  const headers = id === 'claude'
    ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
    : { 'x-goog-api-key': key }
  let response
  try {
    response = await fetch(url, { method: body ? 'POST' : 'GET', redirect: 'error',
      headers: { ...headers, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(180000) })
  } catch { throw failure(502, names[id] + ' could not be reached. Check your connection.') }
  if (!response.ok) {
    const hints = { 400: 'Check the model and request.', 401: 'Check your API key.', 403: 'Check API key permissions.', 404: 'Check the model ID.', 429: 'Check your quota or try later.' }
    throw failure(response.status === 429 ? 429 : 502, names[id] + ' returned ' + response.status + '. ' + (hints[response.status] || 'Try again later.'))
  }
  return response.json()
}

export async function configure(directory, { provider, model, key }, remove = false) {
  if (!Object.hasOwn(names, provider)) throw failure(400, 'Choose a supported provider.')
  if (!remove) {
    if (typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(model)) throw failure(400, 'Enter a model ID from the provider console.')
    if (typeof key !== 'string' || !/^[!-~]{8,512}$/.test(key)) throw failure(400, 'Enter a valid API key.')
    const url = provider === 'claude' ? 'https://api.anthropic.com/v1/models/' : 'https://generativelanguage.googleapis.com/v1beta/models/'
    await call(provider, key, url + model)
  }
  const config = settings(directory)
  if (remove) delete config[provider]
  else config[provider] = { model, key }
  const path = join(directory, 'providers.json')
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(config), { flag: 'wx', mode: 0o600 })
  renameSync(temp, path)
}

export async function providerReply(directory, selection, messages) {
  const [id, model] = selection.split(':')
  const config = settings(directory)[id]
  if (!Object.hasOwn(names, id) || !config || selection !== id + ':' + config.model) throw failure(400, 'Reconnect or select a configured model.')
  const system = messages.find(m => m.role === 'developer').content
  const prompt = messages.find(m => m.role === 'user').content
  let answer
  if (id === 'claude') {
    const reply = await call(id, config.key, 'https://api.anthropic.com/v1/messages', {
      model, system, max_tokens: 4096, messages: [{ role: 'user', content: prompt }]
    })
    if (reply.stop_reason === 'end_turn' || reply.stop_reason === 'stop_sequence')
      answer = reply.content?.filter(block => block.type === 'text').map(block => block.text).join('\n')
  } else {
    const reply = await call(id, config.key, 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
      systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: prompt }] }]
    })
    const candidate = reply.candidates?.[0]
    if (candidate?.finishReason === 'STOP') answer = candidate.content?.parts?.filter(part => !part.thought && typeof part.text === 'string').map(part => part.text).join('')
  }
  if (!answer?.trim()) throw failure(502, names[id] + ' did not return a complete answer.')
  return answer.trim()
}
