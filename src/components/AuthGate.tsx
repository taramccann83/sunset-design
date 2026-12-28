import { useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../lib/supabase'
import SignIn from '../pages/SignIn'

type AuthState = 'checking' | 'signed-in' | 'signed-out'

// Holds back the whole app until there is a session. The URL is left alone, so
// links into /share keep their details through sign-in.
export default function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>('checking')

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setState(session ? 'signed-in' : 'signed-out')
    })
    return () => data.subscription.unsubscribe()
  }, [])

  if (state === 'checking') return <div className="min-h-dvh bg-surface" />
  if (state === 'signed-out') return <SignIn />
  return children
}
