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
  $('source-filter').value = ''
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
  const filter = $('source-filter')
  filter.hidden = !count
  const query = filter.value.trim().toLowerCase()
  const visible = notebook.sources.filter(source => source.name.toLowerCase().includes(query))
  const selectionCount = () => {
    $('source-count').textContent = count ? (query ? visible.length + ' matching · ' : '') + checks.size + ' selected for study' : ''
  }
  selectionCount()
  $('sources').replaceChildren(...visible.map(source => {
    const row = node('li', '', 'source-row')
    const toggle = node('input')
    toggle.type = 'checkbox'
    toggle.checked = checks.has(source.id)
    toggle.disabled = !source.searchable
    toggle.setAttribute('aria-label', 'Use ' + source.name + ' in study requests')
    toggle.addEventListener('change', () => { if (toggle.checked) checks.add(source.id); else checks.delete(source.id); selectionCount() })
    const name = button(source.name, () => viewSource(notebook.id, source.id), 'source-name')
    name.append(node('small', source.mime.startsWith('audio/') ? 'Recording' : source.derivedFrom ? 'Transcript' :
      source.file ? source.name.split('.').at(-1).toUpperCase() : 'Note'))
    row.append(toggle, name)
    return row
  }))
  $('study-empty').hidden = Boolean(notebook.entries.length)
  renderFolders(notebook)
  $('entries').replaceChildren(...notebook.entries.filter(entry => entry.mode === 'question').map(entry => {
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
        showJobs([{ name: source.name }])
        try {
          const transcript = await request(endpoint + '/transcribe', { method: 'POST' })
          getSelection(id).add(transcript.id)
          await refresh(notebookId)
          notice('Transcript added to your notebook.')
          if ($('source-dialog').open && $('source-name').textContent === source.name) await viewSource(id, transcript.id)
        } catch (error) {
          notice(error.message)
          progress.textContent = error.message
        } finally {
          pollJobs().catch(() => {})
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
  const folderOption = $('sync-target').querySelector('[value="folder"]')
  folderOption.disabled = !session.folderSync
  folderOption.textContent = session.folderSync ? 'Shared folder' : 'Shared folder (mount required)'
  $('account-button').textContent = 'AI connections'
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
  const models = session.providers.map(p => ({ id: p.id + ':' + p.model, name: p.name + ' · ' + p.model }))
  $('api-connections').replaceChildren(...session.providers.map(p => {
    const row = node('div', '', 'account-row')
    row.append(node('span', p.name + ' · ' + p.model), button('Disconnect', async () => {
      if (!confirm('Remove the saved ' + p.name + ' key from this host?')) return
      await request('/api/providers', { method: 'DELETE', body: { provider: p.id } })
      await loadSession()
    }))
    return row
  }))
  if (session.authorized) {
    try {
      const available = await request('/api/models')
      models.unshift(...available.map(m => ({ id: m.id, name: 'ChatGPT · ' + m.name })))
    } catch (error) { notice(error.message) }
  }
  const picker = $('model')
  const stored = localStorage.getItem('lecture-desk-model')
  picker.replaceChildren(new Option('Choose an AI model', ''), ...models.map(m => new Option(m.name, m.id)))
  picker.hidden = !models.length
  picker.value = models.some(m => m.id === stored) ? stored : (!stored && models.length === 1 && session.authorized && !session.providers.length ? models[0].id : '')
  picker.onchange = () => localStorage.setItem('lecture-desk-model', picker.value)

}
async function ask(mode, location = {}) {
  if (busy || !current()) return
  if ($('model').hidden) {
    $('account-dialog').showModal()
    return
  }
  const id = notebookId
  const model = $('model').value
  const sourceIds = [...getSelection(id)]
  if (!model) return notice('Choose a provider and model in Study first.')
  if (!sourceIds.length) return notice('Select at least one source with text.')
  const question = $('question').value
  const controls = [$('ask'), ...document.querySelectorAll('[data-mode]')]
  busy = true
  controls.forEach(control => { control.disabled = true })
  notice('Working on your study request…')
  try {
    await request(base(id) + '/study', { method: 'POST', body: { mode, model, question, sourceIds, ...location } })
    if (!mode && notebookId === id) $('question').value = ''
    await refresh(notebookId)
    notice(mode ? 'Saved to ' + location.folder + '.' : '')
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
for (const action of document.querySelectorAll('[data-mode]')) action.onclick = () => {
  $('generate-form').dataset.mode = action.dataset.mode
  $('long-option').hidden = action.dataset.mode !== 'quiz'
  $('long-answer').checked = false
  $('generate-title').value = action.textContent + ' — ' + current().name
  $('generate-folder').value = 'Study materials'
  $('generate-dialog').showModal()
}
$('manual-material').onclick = () => {
  if (!$('generate-form').reportValidity()) return
  $('generate-dialog').close()
  const mode = $('generate-form').dataset.mode
  const draft = { mode, longAnswer: $('long-answer').checked, title: $('generate-title').value, folder: $('generate-folder').value, references: [] }
  $('material-heading').textContent = draft.title
  $('material-message').textContent = ''
  $('material-dialog').showModal()
  editMaterial(current(), draft)
}
bindForm('generate-form', async () => {
  $('generate-dialog').close()
  await ask($('generate-form').dataset.mode, { longAnswer: $('long-answer').checked, title: $('generate-title').value.trim(), folder: $('generate-folder').value.trim() })
})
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
    $('sync-target').disabled = $('drive-push').disabled = $('drive-pull').disabled = true
    status.textContent = 'Syncing…'
    try {
      const result = await request('/api/drive', { method: 'POST', body: {
        action, destination: $('sync-target').value, compress: $('drive-compress').checked
      } })
      if (action === 'pull') {
        selected.clear()
        await refresh(notebookId)
      }
      status.textContent = result.message
    } catch (error) {
      status.textContent = error.message
    } finally {
      $('sync-target').disabled = $('drive-push').disabled = $('drive-pull').disabled = false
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

function renderFolders(book) {
  const groups = new Map()
  for (const entry of book.entries.filter(item => item.mode !== 'question')) {
    const folder = entry.folder || 'Study materials'
    if (!groups.has(folder)) groups.set(folder, [])
    groups.get(folder).push(entry)
  }
  $('folder-names').replaceChildren(...[...groups.keys()].map(name => new Option(name, name)))
  const library = $('material-library')
  library.replaceChildren()
  for (const [name, entries] of groups) {
    const folder = node('details', '', 'study-folder')
    folder.open = true
    folder.append(node('summary', name + ' (' + entries.length + ')'))
    for (const entry of entries) {
      folder.append(button(entry.title || entry.question, () => openMaterial(book, entry)))
    }
    library.append(folder)
  }
}

function openMaterial(book, entry) {
  const dialog = $('material-dialog')
  const body = $('material-body')
  const message = $('material-message')
  const title = entry.title || entry.question
  $('material-heading').textContent = title
  body.replaceChildren()
  message.textContent = ''
  if (!dialog.open) dialog.showModal()
  const edit = () => editMaterial(book, entry)
  if (!entry.items?.length) {
    body.append(node('p', entry.answer, 'source-text'), button('Edit material', edit))
    if (entry.mode !== 'summary') body.append(node('p', 'This earlier version is saved as text. Use Edit material to turn it into practice items.'))
  } else {
    const quiz = entry.mode === 'quiz'
    let index = 0
    let flipped = false
    const answers = new Map()
    const drafts = new Map()
    const isRight = (item, i) => item.kind === 'long' ? answers.get(i)?.correct === true : answers.has(i) && answers.get(i) === item.correct
    function practice() {
      body.replaceChildren()
      message.textContent = ''
      if (index === entry.items.length) {
        const score = entry.items.filter(isRight).length
        body.append(node('h3', quiz ? 'Score: ' + score + ' / ' + entry.items.length : 'Deck complete'),
          ...(quiz ? [node('p', (entry.items.length - answers.size) + ' skipped')] : []),
          button('Start again', () => { index = 0; answers.clear(); drafts.clear(); flipped = false; practice() }))
        return
      }
      const item = entry.items[index]
      body.append(node('small', (quiz ? 'Question ' : 'Card ') + (index + 1) + ' of ' + entry.items.length), node('h3', item.front))
      const answered = answers.has(index)
      const right = quiz && isRight(item, index)
      if (quiz && item.kind === 'long') {
        const label = node('label', 'Your written answer')
        const response = node('textarea')
        response.rows = 5
        response.maxLength = 6000
        response.value = drafts.get(index) || ''
        response.readOnly = answered
        label.append(response)
        body.append(label)
        if (answered) {
          const grade = answers.get(index)
          body.append(node('p', (right ? 'Correct. ' : 'Incorrect. ') + grade.feedback, right ? 'answer-correct' : 'answer-wrong'))
        } else {
          const grade = button('Grade with AI (uses provider quota)', async () => {
            if (!$('model').value) {
              message.textContent = 'Select a connected AI model in Study to grade this answer.'
              return
            }
            const position = index
            const status = node('p', 'Grading your answer…')
            body.append(status)
            const controls = [...body.querySelectorAll('button')].filter(control => !control.disabled)
            controls.forEach(control => { control.disabled = true })
            response.readOnly = true
            try {
              const result = await request(base(book.id) + '/grade', { method: 'POST', body: {
                model: $('model').value, entryId: entry.id, index: position, answer: response.value
              } })
              answers.set(position, result)
              if (status.isConnected && dialog.open) practice()
            } catch (error) {
              status.textContent = error.message
              controls.forEach(control => { control.disabled = false })
              response.readOnly = false
            }
          })
          grade.disabled = !response.value.trim()
          response.oninput = () => { drafts.set(index, response.value); grade.disabled = !response.value.trim() }
          body.append(grade)
        }
      } else if (quiz) {
        item.choices.forEach((choice, i) => {
          const option = button(choice, () => { answers.set(index, i); practice() })
          if (answered && i === item.correct) {
            option.className = 'answer-correct'
            option.textContent = 'Correct answer · ' + choice
          } else if (answered && i === answers.get(index)) {
            option.className = 'answer-wrong'
            option.textContent = 'Your answer · ' + choice
          }
          option.disabled = answered
          body.append(option)
        })
        if (answered) body.append(node('p', right ? 'Correct.' : 'Your answer: ' + item.choices[answers.get(index)] + '. Correct answer: ' + item.choices[item.correct] + '.'))
      } else {
        body.append(button(flipped ? 'Hide answer' : 'Show answer', () => { flipped = !flipped; practice() }))
        if (flipped) body.append(node('p', item.back))
      }
      if ((!quiz && flipped) || (quiz && item.kind !== 'long' && answered && !right)) {
        const explain = button(quiz ? 'Ask AI why' : 'Ask AI about this term', async () => {
          if (!$('model').value) {
            message.textContent = 'Select a connected AI model in Study to ask for an explanation.'
            return
          }
          explain.disabled = true
          const reply = node('p', 'Asking your selected model…', 'source-text')
          body.append(reply)
          const question = quiz ? 'Explain why my answer is wrong. Question: ' + item.front + '. My answer: ' +
            item.choices[answers.get(index)] + '. Correct answer: ' + item.choices[item.correct] :
            'Explain this flashcard term: ' + item.front + '. Definition: ' + item.back
          try {
            const result = await request(base(book.id) + '/study', { method: 'POST', body: {
              question: question.slice(0, 2000), model: $('model').value, sourceIds: entry.references.length ? entry.references.map(([id]) => id) : [...getSelection(book.id)]
            } })
            reply.textContent = result.answer
            await refresh(notebookId)
          } catch (error) { reply.textContent = error.message }
          finally { explain.disabled = false }
        })
        body.append(explain)
      }
      const nav = node('footer')
      const previous = button('Previous', () => { index--; flipped = false; practice() })
      previous.disabled = !index
      const next = button(index + 1 === entry.items.length ? 'Finish' : 'Next', () => { index++; flipped = false; practice() })
      next.disabled = quiz && !answered
      nav.append(previous)
      if (quiz && !answered) nav.append(button('Skip', () => { index++; practice() }))
      nav.append(next, button('Edit material', edit))
      body.append(nav)
    }
    practice()
  }
  const refs = node('div', '', 'references')
  for (const [id, name] of entry.references) {
    const link = button(name, () => viewSource(book.id, id))
    link.disabled = !book.sources.some(source => source.id === id)
    refs.append(link)
  }
  body.append(refs)
}

function editMaterial(book, entry) {
  const body = $('material-body')
  body.replaceChildren()
  const form = node('form')
  function input(parent, labelText, value, multiline = false) {
    const label = node('label', labelText)
    const control = node(multiline ? 'textarea' : 'input')
    control.value = value
    control.required = true
    label.append(control)
    parent.append(label)
    return control
  }
  const title = input(form, 'Title', entry.title || entry.question)
  const folder = input(form, 'Folder', entry.folder || 'Study materials')
  folder.setAttribute('list', 'folder-names')
  const rows = node('section')
  form.append(rows)
  const readers = new Map()
  let guide
  const quiz = entry.mode === 'quiz'
  function add(item = {}) {
    const row = node('fieldset')
    row.append(node('legend', quiz ? 'Question' : 'Flashcard'))
    const front = input(row, quiz ? 'Question' : 'Front', item.front || '', true)
    if (quiz && (item.kind === 'long' || (!item.front && (entry.longAnswer || entry.items?.[0]?.kind === 'long')))) {
      const rubric = input(row, 'Grading rubric', item.rubric || '', true)
      readers.set(row, () => ({ kind: 'long', front: front.value, rubric: rubric.value }))
    } else if (quiz) {
      const choices = input(row, 'Answer choices (one per line)', (item.choices || []).join('\n'), true)
      const correct = input(row, 'Correct choice number (starting at 1)', String((item.correct || 0) + 1))
      correct.type = 'number'
      correct.min = '1'
      readers.set(row, () => ({ front: front.value, choices: choices.value.split('\n').map(s => s.trim()), correct: Number(correct.value) - 1 }))
    } else {
      const back = input(row, 'Back', item.back || '', true)
      readers.set(row, () => ({ front: front.value, back: back.value }))
    }
    row.append(button('Remove item', () => { readers.delete(row); row.remove() }))
    rows.append(row)
  }
  if (entry.mode === 'summary') guide = input(form, 'Guide', entry.answer || '', true)
  else {
    if (!entry.items && entry.answer) form.append(node('pre', entry.answer, 'source-text'))
    for (const item of entry.items || [{}]) add(item)
    form.append(button(quiz ? 'Add question' : 'Add flashcard', () => add()))
  }
  const save = node('button', 'Save changes', 'primary')
  const cancel = button('Cancel', () => entry.id ? openMaterial(book, entry) : $('material-dialog').close())
  form.append(cancel, save)
  form.onsubmit = async event => {
    event.preventDefault()
    save.disabled = true
    try {
      const endpoint = base(book.id) + '/materials' + (entry.id ? '/' + entry.id : '')
      const updated = await request(endpoint, { method: entry.id ? 'PUT' : 'POST', body: {
        mode: entry.mode, sourceIds: [...getSelection(book.id)],
        title: title.value, folder: folder.value, answer: guide?.value,
        items: guide ? undefined : [...readers.values()].map(read => read())
      } })
      await refresh(notebookId)
      openMaterial(book, updated)
    } catch (error) { $('material-message').textContent = error.message }
    finally { save.disabled = false }
  }
  body.append(form)
}

function showJobs(jobs) {
  const banner = $('transcription-banner')
  banner.hidden = !jobs.length
  banner.textContent = jobs.map(job => 'Transcribing in the background: ' + job.name).join(' · ')
}
let previousJobCount = 0
async function pollJobs() {
  const jobs = await request('/api/transcriptions')
  showJobs(jobs)
  if (previousJobCount && !jobs.length) await refresh(notebookId)
  previousJobCount = jobs.length
}
async function monitorJobs() {
  try { await pollJobs() } catch { /* Retry when the server is reachable. */ }
  setTimeout(monitorJobs, 3000)
}
monitorJobs()

$('source-filter').oninput = render
function providerHelp() {
  const gemini = $('provider').value === 'gemini'
  $('provider-console').textContent = gemini ? 'Open Google AI Studio' : 'Open Claude Console'
  $('provider-console').href = gemini ? 'https://aistudio.google.com/apikey' : 'https://platform.claude.com/settings/keys'
  $('provider-help').textContent = $('provider').value === 'gemini'
    ? 'Use a Gemini Developer API key. Google may use free-tier inputs to improve its products. Check the terms for your project before sending class content.'
    : 'Use a workspace API key from the Claude Console. API billing is separate from a Claude subscription.'
}
providerHelp()
$('provider').onchange = () => {
  $('provider-key').value = $('provider-model').value = $('provider-status').textContent = ''
  providerHelp()
}
$('account-dialog').addEventListener('close', () => { $('provider-key').value = '' })
$('provider-form').onsubmit = async event => {
  event.preventDefault()
  const submit = event.currentTarget.querySelector('button')
  submit.disabled = true
  $('provider-status').textContent = 'Checking model access…'
  try {
    await request('/api/providers', { method: 'POST', body: {
      provider: $('provider').value, model: $('provider-model').value.trim(), key: $('provider-key').value.trim()
    } })
    $('provider-key').value = ''
    await loadSession()
    $('provider-status').textContent = 'Connection saved. Choose the model in Study.'
  } catch (error) { $('provider-status').textContent = error.message }
  finally { submit.disabled = false }
}
$('backup-file').onchange = () => { $('backup-import').disabled = !$('backup-file').files.length }
$('backup-import').onclick = async () => {
  const file = $('backup-file').files[0]
  if (!file) return
  if (file.size > 4 * 1024 ** 3) { $('backup-status').textContent = 'Choose a ZIP smaller than 4 GiB.'; return }
  $('backup-file').disabled = $('backup-import').disabled = true
  $('backup-status').textContent = 'Checking and importing notebooks…'
  try {
    const result = await request('/api/backup', { method: 'POST', file })
    $('backup-file').value = ''
    await refresh(notebookId)
    $('backup-status').textContent = 'Imported ' + result.imported + ' notebook(s).'
  } catch (error) { $('backup-status').textContent = error.message }
  finally {
    $('backup-file').disabled = false
    $('backup-import').disabled = !$('backup-file').files.length
  }
}

$('sync-target').onchange = () => {
  $('drive-connect').hidden = $('sync-target').value !== 'drive'
  $('drive-status').textContent = ''
}
