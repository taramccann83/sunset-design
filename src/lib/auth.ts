import { supabase } from './supabase'

// This Supabase project is shared with other apps, so sign out of this device
// only. The default scope would end the session in every app and browser.
export async function signOut() {
  await supabase.auth.signOut({ scope: 'local' })
  await clearSavedData()
}

// The service worker keeps offline copies of photos. Drop them on sign-out,
// along with any shared item still waiting to be saved.
async function clearSavedData() {
  if (!('caches' in window)) return
  try {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        const { pathname } = new URL(request.url)
        if (pathname.includes('/storage/v1/') || pathname === '/share-target-data') {
          await cache.delete(request)
        }
      }
    }
  } catch (err) {
    console.warn('[Sunset] Could not clear saved data:', err)
  }
}
