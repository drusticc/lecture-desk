const common = new Set('what when where which from have this that about with does into will would should explain describe please give the and for are you how can was were some these those'.split(' '))

export function buildContext(sources, query) {
  const terms = new Set((query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(word => !common.has(word)))
  const queues = sources.filter(source => source.text.trim()).map(source => {
    const chunks = []
    for (let start = 0; start < source.text.length; start += 3300) {
      const text = source.text.slice(start, start + 3600)
      const words = text.toLowerCase()
      const score = [...terms].filter(term => words.includes(term)).length
      chunks.push({ source, text, score })
    }
    return chunks.sort((left, right) => right.score - left.score)
  })
  const candidates = queues.flat().sort((left, right) => right.score - left.score)
  const selected = terms.size ? candidates.slice(0, 22) : []
  if (!terms.size) {
    while (selected.length < 22 && queues.some(queue => queue.length)) {
      for (const queue of queues) {
        if (queue.length && selected.length < 22) selected.push(queue.shift())
      }
    }
  }
  return selected.map(({ source, text }) => ({ id: source.id, document: source.name, excerpt: text }))
}

export async function readResponse(stream) {
  const decoder = new TextDecoder()
  let pending = ''
  let answer = ''
  let completed = false
  function handle(block) {
    const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
    if (!data || data === '[DONE]') return
    const event = JSON.parse(data)
    if (event.type === 'response.output_text.delta') answer += event.delta
    if (event.type === 'response.completed') completed = true
    if (['response.failed', 'response.incomplete', 'error'].includes(event.type)) {
      const code = event.response?.error?.code ?? event.code ?? event.response?.incomplete_details?.reason
      throw new Error(code ? 'ChatGPT request failed (' + code + ').' : 'ChatGPT did not finish the request.')
    }
  }
  for await (const chunk of stream) {
    pending += decoder.decode(chunk, { stream: true })
    const blocks = pending.split(/\r?\n\r?\n/)
    pending = blocks.pop()
    blocks.forEach(handle)
  }
  pending += decoder.decode()
  if (pending.trim()) handle(pending)
  if (!completed || !answer.trim()) throw new Error('ChatGPT returned no complete answer.')
  return answer
}
