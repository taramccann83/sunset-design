// Sign-in for the extension. A plain script, so popup.html and confirm.html can
// load it with a script tag and the service worker can import it for its side
// effect. Everything hangs off globalThis.SunsetAuth.
;(() => {
  const SUPABASE_URL = 'https://ijusthxxbsjwetoijhrm.supabase.co'
  const SUPABASE_ANON_KEY = 'sb_publishable_AaJazyqqM66dHWx7ykFS4w_I8-RXmS0'
  const STORAGE_KEY = 'authSession'
  const REFRESH_MARGIN_MS = 60_000

  let refreshing = null

  function authFetch(path, body, token = SUPABASE_ANON_KEY) {
    return fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
      method: 'POST',
      headers: {
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    })
  }

  async function saveSession(data) {
    const session = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + data.expires_in * 1000
    }
    await chrome.storage.local.set({ [STORAGE_KEY]: session })
    return session
  }

  async function signIn(email, password) {
    let res
    try {
      res = await authFetch('token?grant_type=password', { email, password })
    } catch {
      throw new Error("Couldn't sign in. Check your connection and try again.")
    }
    if (res.status === 400) throw new Error("That email and password don't match. Please try again.")
    if (res.status === 429) throw new Error('Too many tries. Please wait a minute, then try again.')
    if (!res.ok) throw new Error("Couldn't sign in. Please try again in a moment.")
    await saveSession(await res.json())
  }

  // scope=local: this Supabase project is shared with other apps, so end only
  // the extension's own session.
  async function signOut() {
    const { [STORAGE_KEY]: session } = await chrome.storage.local.get(STORAGE_KEY)
    await chrome.storage.local.remove([STORAGE_KEY, 'pendingPin'])
    if (session) await authFetch('logout?scope=local', {}, session.accessToken).catch(() => {})
  }

  async function refresh(session) {
    const res = await authFetch('token?grant_type=refresh_token', { refresh_token: session.refreshToken })
    if (res.ok) return saveSession(await res.json())
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      await chrome.storage.local.remove(STORAGE_KEY)
      return null
    }
    throw new Error("Couldn't reach Sunset Design. Please try again in a moment.")
  }

  // A usable access token, or null when a sign-in is needed.
  async function getToken() {
    const { [STORAGE_KEY]: session } = await chrome.storage.local.get(STORAGE_KEY)
    if (!session) return null
    if (session.expiresAt - Date.now() > REFRESH_MARGIN_MS) return session.accessToken
    refreshing ??= refresh(session).finally(() => { refreshing = null })
    return (await refreshing)?.accessToken ?? null
  }

  // Token for a request. Pages show the sign-in form if there isn't one and
  // carry on afterwards; the service worker has no page, so it throws.
  async function requireToken() {
    const token = await getToken()
    if (token) return token
    if (typeof document === 'undefined') throw new Error('Please sign in to Sunset Design first.')
    await showSignIn()
    return getToken()
  }

  function showSignIn() {
    const page = document.querySelector('.popup-container')
    const form = document.createElement('form')
    form.className = 'popup-container'
    form.innerHTML = `
      <header class="popup-header"><h1>Sunset Design</h1></header>
      <p class="signin-hint">Please sign in with your Tara's Tarot email and password.</p>
      <div class="form-group">
        <label for="signinEmail">Email</label>
        <input type="email" id="signinEmail" class="input" autocomplete="username" required>
      </div>
      <div class="form-group">
        <label for="signinPassword">Password</label>
        <input type="password" id="signinPassword" class="input" autocomplete="current-password" required>
      </div>
      <div class="error-state" role="alert" style="display:none"></div>
      <button type="submit" class="btn-primary">Sign in</button>`
    page.style.display = 'none'
    page.before(form)
    form.querySelector('#signinEmail').focus()

    return new Promise((resolve) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault()
        const button = form.querySelector('button')
        const error = form.querySelector('.error-state')
        button.disabled = true
        error.style.display = 'none'
        try {
          await signIn(form.querySelector('#signinEmail').value.trim(), form.querySelector('#signinPassword').value)
          form.remove()
          page.style.display = ''
          resolve()
        } catch (err) {
          error.textContent = err.message
          error.style.display = 'block'
          button.disabled = false
        }
      })
    })
  }

  globalThis.SunsetAuth = { requireToken, signOut }
})()
