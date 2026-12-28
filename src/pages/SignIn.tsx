import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import Button from '../components/Button'

const inputClasses =
  'w-full rounded-md border-ghost bg-surface-container-low px-3 py-2.5 font-sans text-base text-on-surface outline-none transition-all duration-200 focus:ring-2 focus:ring-primary/40'

function errorMessage(code: string | undefined, status: number | undefined) {
  if (code === 'invalid_credentials' || status === 400) return "That email and password don't match. Please try again."
  if (status === 429) return 'Too many tries. Please wait a minute, then try again.'
  return "Couldn't sign in. Check your connection and try again."
}

export default function SignIn() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    // On success AuthGate swaps this page out.
    if (error) {
      setError(errorMessage(error.code, error.status))
      setSubmitting(false)
    }
  }

  return (
    <main className="min-h-dvh bg-surface flex items-center justify-center px-6 py-12">
      <div className="w-full max-w-sm animate-fade-in-up">
        <h1 className="font-serif text-3xl text-secondary">Sunset Design</h1>
        <p className="mt-2 font-sans text-sm text-on-surface-variant">
          Sign in with your Tara's Tarot email and password.
        </p>

        <form onSubmit={handleSubmit} className="mt-8 space-y-4">
          <div>
            <label htmlFor="email" className="mb-1 block font-sans text-sm font-semibold text-on-surface">
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="username"
              autoCapitalize="none"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputClasses}
            />
          </div>
          <div>
            <label htmlFor="password" className="mb-1 block font-sans text-sm font-semibold text-on-surface">
              Password
            </label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClasses}
            />
          </div>

          {error && (
            <p role="alert" className="font-sans text-sm text-status-error">
              {error}
            </p>
          )}

          <Button type="submit" disabled={submitting} className="w-full">
            {submitting ? 'Signing in...' : 'Sign in'}
          </Button>
        </form>
      </div>
    </main>
  )
}
