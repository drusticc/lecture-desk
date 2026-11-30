const $ = id => document.getElementById(id)
let session
let notebooks = []
let notebookId = localStorage.getItem('lecture-desk-notebook')
let selected = new Map()
let busy = false

function node(tag, text, className) {
  const element = document.createElement(tag)
  if (text) element.textContent = text
  if (className) element.className = className
  return element
}
function notice(text) {
  $('notice').hidden = !text
  $('notice').textContent = text || ''
}
function button(text, handler, style) {
  const item = node('button', text, style)
  item.type = 'button'
  item.addEventListener('click', () => Promise.resolve().then(handler).catch(error => notice(error.message)))
  return item
}
async function request(path, { method = 'GET', body, file } = {}) {
  const headers = { 'X-Lecture-Desk': session?.csrf || '' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(path, { method, headers, body: file ?? (body === undefined ? undefined : JSON.stringify(body)) })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Request failed.')
  return result
}
const api = '/api/notebooks'
const current = () => notebooks.find(item => item.id === notebookId)
const base = (id = notebookId) => api + '/' + id
const getSelection = id => {
  if (!selected.has(id)) selected.set(id, new Set())
  return selected.get(id)
}
function openNotebook(id) {
  notebookId = id
  localStorage.setItem('lecture-desk-notebook', id)
  render()
}
async function refresh(id) {
  notebooks = await request(api)
  notebookId = notebooks.some(item => item.id === id) ? id : notebooks[0]?.id
  if (notebookId) localStorage.setItem('lecture-desk-notebook', notebookId)
  for (const notebook of notebooks) {
    if (!selected.has(notebook.id)) {
      selected.set(notebook.id, new Set(notebook.sources.filter(source => source.searchable).map(source => source.id)))
    }
  }
  render()
}
function render() {
  const notebook = current()
  $('welcome').hidden = Boolean(notebook)
  $('workspace').hidden = !notebook
  $('notebooks').replaceChildren(...notebooks.map(item => {
    const element = button(item.name, () => openNotebook(item.id))
    if (item.id === notebookId) element.setAttribute('aria-current', 'true')
    return element
  }))
  if (!notebook) return
  $('notebook-name').textContent = notebook.name
  const count = notebook.sources.length
  $('subtitle').textContent = count + (count === 1 ? ' source' : ' sources')
  $('source-empty').hidden = Boolean(count)
  const checks = getSelection(notebook.id)
  $('sources').replaceChildren(...notebook.sources.map(source => {
    const row = node('li', '', 'source-row')
    const toggle = node('input')
    toggle.type = 'checkbox'
    toggle.checked = checks.has(source.id)
    toggle.disabled = !source.searchable
    toggle.setAttribute('aria-label', 'Use ' + source.name + ' in study requests')
    toggle.addEventListener('change', () => toggle.checked ? checks.add(source.id) : checks.delete(source.id))
    const name = button(source.name, () => viewSource(notebook.id, source.id), 'source-name')
    name.append(node('small', source.mime.startsWith('audio/') ? 'Recording' : source.derivedFrom ? 'Transcript' :
      source.file ? source.name.split('.').at(-1).toUpperCase() : 'Note'))
    row.append(toggle, name)
    return row
  }))
  $('study-empty').hidden = Boolean(notebook.entries.length)
  $('entries').replaceChildren(...notebook.entries.map(entry => {
    const block = node('article', '', 'entry')
    block.append(node('h3', entry.question), node('p', entry.answer))
    const refs = node('div', '', 'references')
    entry.references.forEach(([id, title], index) => {
      const ref = button('[' + (index + 1) + '] ' + title, () => viewSource(notebook.id, id))
      ref.disabled = !notebook.sources.some(source => source.id === id)
      refs.append(ref)
    })
    block.append(refs)
    return block
  }))
}

async function viewSource(id, sourceId) {
  const endpoint = base(id) + '/sources/' + sourceId
  const source = await request(endpoint)
  $('source-name').textContent = source.name
  const preview = $('source-preview')
  const actions = $('source-actions')
  preview.replaceChildren()
  actions.replaceChildren()
  if (source.mime.startsWith('audio/')) {
    const player = node('audio')
    player.controls = true
    player.preload = 'metadata'
    player.src = endpoint + '/file'
    preview.append(player)
    const existing = notebooks.find(item => item.id === id)?.sources.find(item => item.derivedFrom === sourceId)
    actions.append(existing
      ? button('Open transcript', () => viewSource(id, existing.id))
      : button('Transcribe locally', async () => {
        const trigger = [...actions.querySelectorAll('button')].find(item => item.textContent === 'Transcribe locally')
        trigger.disabled = true
        const progress = node('p', 'Transcribing locally. Long recordings may take several minutes.', 'muted')
        preview.append(progress)
        try {
          const transcript = await request(endpoint + '/transcribe', { method: 'POST' })
          getSelection(id).add(transcript.id)
          await refresh(notebookId)
          notice('Transcript added to your notebook.')
          if ($('source-dialog').open && $('source-name').textContent === source.name) await viewSource(id, transcript.id)
        } catch (error) {
          progress.textContent = error.message
        } finally {
          trigger.disabled = false
        }
      }))
  }
  if (source.issue && !source.mime.startsWith('audio/')) preview.append(node('p', source.issue, 'muted'))
  if (source.text) preview.append(node('pre', source.text, 'source-text'))
  if (source.file) {
    const link = node('a', 'Open original')
    link.href = endpoint + '/file'
    link.target = '_blank'
    link.rel = 'noreferrer'
    actions.append(link)
  } else if (source.text) {
    const link = node('a', 'Download text')
    link.href = endpoint + '/file'
    link.download = source.name.endsWith('.txt') ? source.name : source.name + '.txt'
    actions.append(link)
  }
  actions.append(button('Remove source', async () => {
    if (!confirm('Remove “' + source.name + '” from this notebook?')) return
    await request(endpoint, { method: 'DELETE' })
    getSelection(id).delete(source.id)
    $('source-dialog').close()
    await refresh(notebookId)
  }))
  if (!$('source-dialog').open) $('source-dialog').showModal()
}

async function connect(id) {
  const result = await request('/api/auth/start', { method: 'POST', body: { id } })
  location.assign(result.url)
}
async function loadSession() {
  session = await request('/api/session')
  $('account-button').textContent = session.authorized ? 'ChatGPT connected' : 'Connect ChatGPT'
  $('account-status').textContent = session.email ? session.email + (session.authorized ? ' · Plan enabled' : ' · Plan access disabled') : 'Sign in to use your ChatGPT plan.'
  $('account-button').title = session.email || ''
  $('accounts').replaceChildren(...session.accounts.map(account => {
    const row = node('div', '', 'account-row')
    row.append(node('span', account.email + ' · ' + account.id.slice(-6)))
    if (account.active && account.signedIn) {
      if (!session.authorized) row.append(button('Enable plan usage', () => connect(account.id)))
      row.append(button('Sign out', async () => {
        const result = await request('/api/auth/disconnect', { method: 'POST' })
        await loadSession()
        if (!result.revoked) $('account-status').textContent =
          'Signed out on this device. Remote revocation could not be confirmed. You can disconnect in ChatGPT settings.'
      }))
    } else if (account.signedIn) {
      row.append(button('Switch', async () => {
        await request('/api/auth/use', { method: 'POST', body: { id: account.id } })
        await loadSession()
      }))
    } else {
      row.append(button('Sign in again', () => connect(account.id)))
    }
    return row
  }))
  $('connect').textContent = session.accounts.length ? 'Add another ChatGPT account' : 'Continue with ChatGPT'
  $('model').hidden = true
  $('model').replaceChildren()
  if (!session.authorized) return
  try {
    const models = await request('/api/models')
    $('model').replaceChildren(...models.map(item => new Option(item.name, item.id)))
    $('model').hidden = !models.length
    if (!models.length) notice('No study models are available for this ChatGPT account.')
  } catch (error) {
    notice(error.message)
  }
}
async function ask(mode) {
  if (busy || !current()) return
  if (!session.authorized) {
    $('account-dialog').showModal()
    return
  }
  const id = notebookId
  const model = $('model').value
  const sourceIds = [...getSelection(id)]
  if (!model) return notice('Select an available ChatGPT model first.')
  if (!sourceIds.length) return notice('Select at least one source with text.')
  const question = $('question').value
  const controls = [$('ask'), ...document.querySelectorAll('[data-mode]')]
  busy = true
  controls.forEach(control => { control.disabled = true })
  notice('Working on your study request…')
  try {
    await request(base(id) + '/study', { method: 'POST', body: { mode, model, question, sourceIds } })
    if (!mode && notebookId === id) $('question').value = ''
    await refresh(notebookId)
    notice('')
  } catch (error) {
    notice(error.message)
  } finally {
    busy = false
    controls.forEach(control => { control.disabled = false })
  }
}
function bindForm(id, handler) {
  $(id).addEventListener('submit', async event => {
    event.preventDefault()
    const submit = event.submitter
    if (submit?.disabled) return
    if (submit) submit.disabled = true
    try {
      await handler()
    } catch (error) {
      notice(error.message)
    } finally {
      if (submit) submit.disabled = false
    }
  })
}
for (const item of document.querySelectorAll('[data-close]')) item.onclick = () => item.closest('dialog').close()
$('source-dialog').addEventListener('close', () => $('source-preview').replaceChildren())
$('new-notebook').onclick = $('create-first').onclick = () => $('notebook-dialog').showModal()
$('add-note').onclick = () => $('note-dialog').showModal()
$('add-files').onclick = () => $('files').click()
$('account-button').onclick = () => $('account-dialog').showModal()
$('connect').onclick = () => connect().catch(error => { $('account-status').textContent = error.message })
bindForm('notebook-form', async () => {
  const notebook = await request(api, { method: 'POST', body: { name: $('name').value } })
  $('notebook-form').reset()
  $('notebook-dialog').close()
  await refresh(notebook.id)
})
bindForm('note-form', async () => {
  const id = notebookId
  const source = await request(base(id) + '/notes', { method: 'POST', body: { name: $('note-name').value, text: $('note-text').value } })
  getSelection(id).add(source.id)
  $('note-form').reset()
  $('note-dialog').close()
  await refresh(notebookId)
})
bindForm('question-form', () => ask())
for (const action of document.querySelectorAll('[data-mode]')) action.onclick = () => ask(action.dataset.mode)
$('files').onchange = async () => {
  const id = notebookId
  const input = $('files')
  const picked = [...input.files]
  input.value = ''
  const reports = []
  for (const file of picked) {
    notice('Adding ' + file.name + '…')
    try {
      const source = await request(base(id) + '/upload?name=' + encodeURIComponent(file.name), { method: 'POST', file })
      if (source.searchable) getSelection(id).add(source.id)
    } catch (error) {
      reports.push(file.name + ': ' + error.message)
    }
  }
  await refresh(notebookId)
  notice(reports.join(' '))
}
try {
  await Promise.all([loadSession(), refresh(notebookId)])
  const result = new URLSearchParams(location.search).get('auth')
  if (result) {
    history.replaceState(null, '', '/')
    const outcomes = {
      connected: 'Your ChatGPT plan is connected. Eligible requests use your plan allowance.',
      failed: 'ChatGPT sign-in did not complete. Try again or check the local server output.',
      'no-plan': 'Account connected. Enable ChatGPT plan usage in settings to study with AI.'
    }
    if (outcomes[result]) notice(outcomes[result])
  }
} catch (error) {
  notice(error.message)
}

$('drive-button').onclick = () => $('drive-dialog').showModal()
for (const action of ['push', 'pull']) {
  $('drive-' + action).onclick = async () => {
    const status = $('drive-status')
    $('drive-push').disabled = $('drive-pull').disabled = true
    status.textContent = 'Syncing…'
    try {
      const result = await request('/api/drive', { method: 'POST', body: {
        action, compress: $('drive-compress').checked
      } })
      if (action === 'pull') {
        selected.clear()
        await refresh(notebookId)
      }
      status.textContent = result.message
    } catch (error) {
      status.textContent = error.message
    } finally {
      $('drive-push').disabled = $('drive-pull').disabled = false
    }
  }
}

$('drive-connect').onclick = async () => {
  const control = $('drive-connect')
  const status = $('drive-status')
  const link = $('drive-signin')
  control.disabled = true
  status.textContent = 'Preparing Google sign-in…'
  try {
    let result = await request('/api/drive/connect', { method: 'POST' })
    while (['starting', 'waiting'].includes(result.phase)) {
      if (result.url) {
        link.href = result.url
        link.hidden = false
        status.textContent = 'Approve access in your browser, then return here.'
      }
      await new Promise(resolve => setTimeout(resolve, 900))
      result = await request('/api/drive/connect')
    }
    status.textContent = result.phase === 'connected' ? 'Google Drive connected.' : 'Sign-in did not finish. Try connecting again.'
  } catch (error) {
    status.textContent = error.message
  } finally {
    link.hidden = true
    link.removeAttribute('href')
    control.disabled = false
  }
}
