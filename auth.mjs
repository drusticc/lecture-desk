import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'

const issuer = 'https://auth.openai.com'
const api = 'https://api.openai.com/v1'
const planScope = 'chatgpt.tokens.use.direct'
const initialClient = 'dynamic_agent_client'
const secret = () => randomBytes(32).toString('base64url')
const hasPlan = account => account?.scopes?.includes(planScope) && account.scopes.includes('resource.invoke')
const timeout = () => AbortSignal.timeout(20_000)

export function createAuth(directory, origin) {
  const filename = join(directory, 'auth.json')
  let settings
  try {
    settings = JSON.parse(readFileSync(filename, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    settings = { host: 'urn:uuid:' + randomUUID(), active: null, accounts: {} }
  }
  const pending = new Map()
  let refresh
  let discovery
  const callback = origin + '/auth/callback'
  const active = () => settings.accounts[settings.active]
  function persist() {
    const temporary = filename + '.' + randomUUID()
    writeFileSync(temporary, JSON.stringify(settings), { mode: 0o600, flag: 'wx' })
    renameSync(temporary, filename)
  }

  async function metadata() {
    if (discovery) return discovery
    const result = await fetch(issuer + '/.well-known/openid-configuration', { signal: timeout(), redirect: 'error' })
    if (!result.ok) throw new Error('Could not read OpenAI sign-in metadata.')
    const data = await result.json()
    if (data.issuer !== issuer) throw new Error('Unexpected sign-in issuer.')
    discovery = data
    return data
  }

  async function verifyIdentity(token, client, nonce) {
    if (typeof token !== 'string') throw new Error('OpenAI did not return an identity token.')
    const parts = token.split('.')
    if (parts.length !== 3) throw new Error('Invalid identity token.')
    const [header, claims, signature] = parts
    const decode = value => JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
    const { kid, alg } = decode(header)
    if (alg !== 'RS256' || !kid) throw new Error('Unexpected identity token signature.')
    const info = await metadata()
    if (new URL(info.jwks_uri).origin !== issuer) throw new Error('Unexpected signing-key location.')
    const response = await fetch(info.jwks_uri, { signal: timeout(), redirect: 'error' })
    if (!response.ok) throw new Error('Could not verify the ChatGPT account.')
    const { keys } = await response.json()
    const key = keys.find(entry => entry.kid === kid && entry.kty === 'RSA')
    if (!key || !verify('RSA-SHA256', Buffer.from(header + '.' + claims),
      createPublicKey({ key, format: 'jwk' }), Buffer.from(signature, 'base64url'))) {
      throw new Error('Could not verify the ChatGPT account signature.')
    }
    const identity = decode(claims)
    const audience = [].concat(identity.aud ?? [])
    if (identity.iss !== issuer || !audience.includes(client) ||
        ((audience.length > 1 || identity.azp) && identity.azp !== client) ||
        !Number.isFinite(identity.exp) || identity.exp <= Date.now() / 1000 ||
        identity.nonce !== nonce || typeof identity.sub !== 'string' || !identity.sub) {
      throw new Error('ChatGPT returned an unexpected account identity.')
    }
    return identity
  }

  async function exchange(params) {
    const response = await fetch(issuer + '/api/accounts/oauth/token', {
      method: 'POST',
      body: new URLSearchParams({ ...params, resource: api }),
      redirect: 'error',
      signal: timeout()
    })
    const tokens = await response.json()
    if (!response.ok || !tokens.access_token || tokens.token_type?.toLowerCase() !== 'bearer') {
      const code = typeof tokens.error === 'string' ? tokens.error : tokens.error?.code
      throw Object.assign(new Error('ChatGPT sign-in request failed (' + (code || response.status) + ').'), { code })
    }
    return tokens
  }

  function saveTokens(previous, tokens) {
    return {
      ...previous,
      access: tokens.access_token,
      refresh: tokens.refresh_token ?? previous.refresh,
      expires: Date.now() + Number(tokens.expires_in || 3600) * 1000,
      scopes: typeof tokens.scope === 'string' ? tokens.scope.split(/\s+/) : previous.scopes ?? []
    }
  }

  return {
    status() {
      return {
        authorized: Boolean(active()?.access && hasPlan(active())),
        email: active()?.email ?? null,
        accounts: Object.entries(settings.accounts).map(([id, item]) => ({
          id, email: item.email, signedIn: Boolean(item.access), active: id === settings.active
        }))
      }
    },
    start(id) {
      if (refresh) throw new Error('Wait for the current ChatGPT request to finish.')
      for (const [state, attempt] of pending) {
        if (attempt.expires < Date.now()) pending.delete(state)
      }
      if (pending.size >= 12) throw new Error('Too many pending sign-in attempts.')
      const account = id && Object.hasOwn(settings.accounts, id) ? settings.accounts[id] : null
      const state = secret()
      const nonce = secret()
      const verifier = secret()
      const client = account?.client ?? initialClient
      pending.set(state, { client, nonce, verifier, account, expires: Date.now() + 600_000 })
      persist()
      const params = new URLSearchParams({
        client_id: client, ext_agent_host_id: settings.host, response_type: 'code',
        redirect_uri: callback, scope: 'openid profile email offline_access resource.invoke ' + planScope,
        resource: api, state, nonce, code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url')
      })
      if (!account) params.set('agent_name_hint', 'Lecture Desk')
      if (account?.email) params.set('login_hint', account.email)
      if (account && !hasPlan(account)) params.set('prompt', 'consent')
      return issuer + '/api/accounts/authorize?' + params
    },
    async finish(params) {
      const state = params.get('state')
      const attempt = pending.get(state)
      pending.delete(state)
      if (!attempt || attempt.expires < Date.now()) throw new Error('This sign-in request has expired. Try again.')
      if (params.has('error')) throw new Error('ChatGPT sign-in was declined or could not be completed.')
      const client = params.get('client_id') || attempt.client
      const code = params.get('code')
      if (!code || !/^oaiapp_[\w-]+$/.test(client) || (attempt.account && client !== attempt.client)) {
        throw new Error('ChatGPT did not return a valid registration.')
      }
      const tokens = await exchange({
        grant_type: 'authorization_code', client_id: client, code,
        redirect_uri: callback, code_verifier: attempt.verifier
      })
      const identity = await verifyIdentity(tokens.id_token, client, attempt.nonce)
      if (attempt.account && attempt.account.subject !== identity.sub) {
        throw new Error('This login belongs to a different ChatGPT account.')
      }
      settings.accounts[client] = saveTokens({
        client, subject: identity.sub, email: identity.email || 'ChatGPT account', idToken: tokens.id_token
      }, tokens)
      settings.active = client
      persist()
      return Boolean(hasPlan(active()))
    },
    async useAccount(id) {
      if (refresh) await refresh.catch(() => {})
      if (!Object.hasOwn(settings.accounts, id) || !settings.accounts[id].access) {
        throw new Error('Sign in to that account first.')
      }
      settings.active = id
      persist()
    },
    async disconnect() {
      if (refresh) await refresh.catch(() => {})
      const account = active()
      if (!account) return true
      const { client, subject, email, scopes } = account
      settings.accounts[client] = { client, subject, email, scopes }
      settings.active = null
      persist()
      if (!account.refresh) return false
      try {
        const info = await metadata()
        if (!info.revocation_endpoint || new URL(info.revocation_endpoint).origin !== issuer) return false
        const response = await fetch(info.revocation_endpoint, {
          method: 'POST', body: new URLSearchParams({
            token: account.refresh, token_type_hint: 'refresh_token', client_id: client
          }),
          signal: timeout(), redirect: 'error'
        })
        return response.ok
      } catch {
        return false
      }
    },
    async access() {
      const account = active()
      if (!account?.access || !hasPlan(account)) throw new Error('Connect an eligible ChatGPT plan first.')
      if (Date.now() < account.expires - 30_000) return account.access
      if (refresh) return refresh
      if (!account.refresh) throw new Error('Your ChatGPT session expired. Sign in again.')
      refresh = (async () => {
        try {
          const tokens = await exchange({
            grant_type: 'refresh_token', client_id: account.client, refresh_token: account.refresh
          })
          const renewed = saveTokens(account, tokens)
          settings.accounts[account.client] = renewed
          persist()
          if (!hasPlan(renewed)) throw new Error('Grant ChatGPT plan usage to continue.')
          return renewed.access
        } catch (error) {
          if (['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused'].includes(error.code)) {
            const { client, subject, email, scopes, idToken } = account
            settings.accounts[client] = { client, subject, email, scopes, idToken }
            persist()
            throw new Error('Your ChatGPT session expired. Sign in again.')
          }
          throw error
        } finally {
          refresh = undefined
        }
      })()
      return refresh
    }
  }
}
