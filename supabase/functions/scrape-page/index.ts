import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey',
}

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

// Rescue provider, set in Supabase: Edge Functions > Secrets. Whichever key is
// present wins, so you can switch vendors without touching this file. Without
// any of them the function still works, it just cannot rescue blocked stores.
const PROVIDERS = [
  { name: 'scrapfly', secret: 'SCRAPFLY_API_KEY' },
  { name: 'scraperapi', secret: 'SCRAPERAPI_KEY' },
  { name: 'zenrows', secret: 'ZENROWS_API_KEY' },
  { name: 'scrapedo', secret: 'SCRAPEDO_API_KEY' },
] as const

type ProviderName = (typeof PROVIDERS)[number]['name']

const ACTIVE = (() => {
  for (const p of PROVIDERS) {
    const key = Deno.env.get(p.secret)
    if (key) return { name: p.name as ProviderName, key }
  }
  return null
})()

// Each vendor spells "use a real browser, from this country, and get past the
// bot wall" differently. Same request, four dialects.
function proxyRequest(provider: ProviderName, key: string, href: string, country: string | null): { url: string; json: boolean } {
  switch (provider) {
    case 'scrapfly': {
      const u = new URL('https://api.scrapfly.io/scrape')
      u.searchParams.set('key', key)
      u.searchParams.set('url', href)
      u.searchParams.set('asp', 'true')
      u.searchParams.set('render_js', 'true')
      if (country) u.searchParams.set('country', country)
      return { url: u.href, json: true }
    }
    case 'scraperapi': {
      const u = new URL('https://api.scraperapi.com/')
      u.searchParams.set('api_key', key)
      u.searchParams.set('url', href)
      u.searchParams.set('ultra_premium', 'true')
      u.searchParams.set('render', 'true')
      if (country) u.searchParams.set('country_code', country)
      return { url: u.href, json: false }
    }
    case 'zenrows': {
      const u = new URL('https://api.zenrows.com/v1/')
      u.searchParams.set('apikey', key)
      u.searchParams.set('url', href)
      u.searchParams.set('js_render', 'true')
      u.searchParams.set('premium_proxy', 'true')
      if (country) u.searchParams.set('proxy_country', country)
      return { url: u.href, json: false }
    }
    case 'scrapedo': {
      const u = new URL('https://api.scrape.do/')
      u.searchParams.set('token', key)
      u.searchParams.set('url', href)
      u.searchParams.set('super', 'true')
      u.searchParams.set('render', 'true')
      if (country) u.searchParams.set('geoCode', country)
      return { url: u.href, json: false }
    }
  }
}

// Text left behind by bot-protection challenge pages. Used only to label the
// reason in logs, never to decide the outcome.
const BLOCK_MARKERS = [
  'please enable js',
  'enable javascript and cookies',
  'access denied',
  'service unavailable',
  'just a moment',
  'attention required',
  'datadome',
  'captcha',
  'are you a robot',
  'unusual traffic',
]

interface ScrapeResult {
  images: string[]
  ogImage: string | null
  productName: string | null
  price: number | null
  currency: string | null
  storeName: string | null
}

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function blockReason(html: string): string | null {
  const head = html.slice(0, 4000).toLowerCase()
  return BLOCK_MARKERS.find((m) => head.includes(m)) ?? null
}

// Titles scraped off challenge pages and reader wrappers are noise, not names.
const JUNK_NAMES = [
  'service unavailable',
  'access denied',
  'just a moment',
  'attention required',
  '403 forbidden',
  '404 not found',
  'undefined',
  'page not found',
]

function cleanName(name: string | null, base: URL): string | null {
  if (!name) return null
  const trimmed = name.replace(/^undefined\s*[|\-–]\s*/i, '').trim()
  if (!trimmed) return null
  const lower = trimmed.toLowerCase()
  if (JUNK_NAMES.some((j) => lower.includes(j))) return null
  // A "name" that is just the domain tells us nothing.
  if (lower === base.hostname.replace(/^www\./, '').toLowerCase()) return null
  return trimmed
}

function parse(html: string, base: URL): ScrapeResult {
  return {
    images: extractImages(html, base),
    ogImage: extractMeta(html, 'og:image', base),
    productName: cleanName(extractProductName(html), base),
    price: extractPrice(html),
    currency: extractCurrency(html),
    storeName: extractStoreName(html, base),
  }
}

function isEmpty(r: ScrapeResult): boolean {
  return r.images.length === 0 && !r.ogImage
}

// Shops localised to a country often refuse foreign IPs. Ask the proxy to come
// from the right place so Portuguese stores behave as they do at home.
function countryFor(base: URL, href: string): string | null {
  if (base.hostname.endsWith('.pt')) return 'pt'
  if (/\/pt(\/|$)/i.test(new URL(href).pathname)) return 'pt'
  if (base.hostname.endsWith('.es')) return 'es'
  if (base.hostname.endsWith('.fr')) return 'fr'
  return null
}

// Fetch the page through the rescue provider, which drives a real browser and
// solves the JS challenge that plain fetch cannot. Only called after a direct
// fetch fails, so ordinary stores never cost a credit.
async function fetchViaProxy(href: string, base: URL): Promise<string | null> {
  if (!ACTIVE) return null

  const { url, json: isJson } = proxyRequest(ACTIVE.name, ACTIVE.key, href, countryFor(base, href))

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 45000)
  try {
    const res = await fetch(url, { signal: controller.signal })
    clearTimeout(timeout)
    if (!res.ok) {
      console.error(`${ACTIVE.name}_http_${res.status}`, await res.text().catch(() => ''))
      return null
    }
    if (!isJson) {
      const text = await res.text()
      return text.length > 0 ? text : null
    }
    const body = await res.json()
    const content = body?.result?.content
    return typeof content === 'string' && content.length > 0 ? content : null
  } catch (err) {
    clearTimeout(timeout)
    console.error(`${ACTIVE.name}_failed`, err instanceof Error ? err.message : err)
    return null
  }
}

// Free, keyless middle stage. Jina's reader renders the page and hands back
// HTML. It clears the softer blocks (Zara Home, CB2) but not the hard ones
// (DataDome), so it is tried before spending a credit, never instead of one.
async function fetchViaReader(href: string): Promise<string | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30000)
  try {
    const res = await fetch('https://r.jina.ai/' + href, {
      signal: controller.signal,
      headers: { 'X-Return-Format': 'html' },
    })
    clearTimeout(timeout)
    if (!res.ok) {
      console.log('reader_http_' + res.status)
      return null
    }
    const text = await res.text()
    return text.length > 0 ? text : null
  } catch (err) {
    clearTimeout(timeout)
    console.log('reader_failed', err instanceof Error ? err.message : err)
    return null
  }
}

async function fetchDirect(href: string): Promise<{ html: string | null; status: number; notHtml: boolean }> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10000)
  try {
    const res = await fetch(href, {
      signal: controller.signal,
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml' },
      redirect: 'follow',
    })
    clearTimeout(timeout)

    const contentType = res.headers.get('content-type') || ''
    if (res.ok && !contentType.includes('text/html') && !contentType.includes('xhtml')) {
      return { html: null, status: res.status, notHtml: true }
    }
    return { html: await res.text(), status: res.status, notHtml: false }
  } catch {
    clearTimeout(timeout)
    return { html: null, status: 0, notHtml: false }
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405)
  }

  try {
    const { url } = await req.json()
    if (!url) return json({ error: 'url is required' }, 400)

    let base: URL
    try {
      base = new URL(url)
    } catch {
      return json({ error: 'invalid_url', images: [], ogImage: null }, 400)
    }

    const direct = await fetchDirect(url)

    if (direct.notHtml) {
      return json({ error: 'not_html', images: [], ogImage: null })
    }

    // A direct fetch counts as a win only if it actually came back with images.
    // Challenge pages are valid HTML with a 200 or 403 and nothing useful in them.
    if (direct.html && direct.status < 400) {
      const result = parse(direct.html, base)
      if (!isEmpty(result)) {
        return json({ ...result, blocked: false, via: 'direct' })
      }
      console.log('direct_empty', base.hostname, blockReason(direct.html) ?? 'no_images')
    } else {
      console.log('direct_failed', base.hostname, 'status=' + direct.status)
    }

    // Blocked. Try the free reader first, then spend a credit only if it fails.
    const viaReader = await fetchViaReader(url)
    if (viaReader) {
      const result = parse(viaReader, base)
      if (!isEmpty(result)) {
        return json({ ...result, blocked: true, via: 'reader' })
      }
    }

    const rescued = await fetchViaProxy(url, base)
    if (rescued) {
      const result = parse(rescued, base)
      if (!isEmpty(result)) {
        return json({ ...result, blocked: true, via: ACTIVE!.name })
      }
    }

    // Still nothing. Say so plainly and keep what we can infer from the URL,
    // so the pin still carries a usable store name.
    return json({
      error: ACTIVE ? 'blocked' : 'blocked_no_fallback',
      images: [],
      ogImage: null,
      productName: null,
      price: null,
      currency: null,
      storeName: extractStoreName('', base),
      blocked: true,
      via: 'direct',
    })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error'
    return json({ error: msg }, 500)
  }
})

function resolveUrl(src: string, base: URL): string | null {
  try {
    if (src.startsWith('data:') || src.startsWith('blob:')) return null
    return new URL(src, base.origin).href
  } catch {
    return null
  }
}

function extractImages(html: string, base: URL): string[] {
  const seen = new Set<string>()
  const images: string[] = []

  // OG image first
  const ogImg = extractMeta(html, 'og:image', base)
  if (ogImg) {
    seen.add(ogImg)
    images.push(ogImg)
  }

  // img tags
  const imgRegex = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi
  let match
  while ((match = imgRegex.exec(html)) !== null) {
    const resolved = resolveUrl(match[1], base)
    if (resolved && !seen.has(resolved)) {
      // Skip tiny images (tracking pixels, icons)
      const widthMatch = match[0].match(/width=["']?(\d+)/)
      const heightMatch = match[0].match(/height=["']?(\d+)/)
      if (widthMatch && parseInt(widthMatch[1]) < 50) continue
      if (heightMatch && parseInt(heightMatch[1]) < 50) continue
      // Skip common non-product patterns
      if (resolved.includes('pixel') || resolved.includes('tracking') || resolved.includes('spacer')) continue

      seen.add(resolved)
      images.push(resolved)
    }
  }

  // srcset images (often higher quality)
  const srcsetRegex = /srcset=["']([^"']+)["']/gi
  while ((match = srcsetRegex.exec(html)) !== null) {
    const entries = match[1].split(',')
    for (const entry of entries) {
      const src = entry.trim().split(/\s+/)[0]
      const resolved = resolveUrl(src, base)
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved)
        images.push(resolved)
      }
    }
  }

  return images.slice(0, 20) // Cap at 20
}

function extractMeta(html: string, property: string, base: URL): string | null {
  const regex = new RegExp(
    `<meta[^>]+(?:property|name)=["']${property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]+content=["']([^"']+)["']`,
    'i'
  )
  const match = html.match(regex)
  if (match) return resolveUrl(match[1], base)

  // Try reverse order (content before property)
  const regex2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`,
    'i'
  )
  const match2 = html.match(regex2)
  if (match2) return resolveUrl(match2[1], base)

  return null
}

function extractJsonLd(html: string): Record<string, unknown> | null {
  const regex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  let match
  while ((match = regex.exec(html)) !== null) {
    try {
      const data = JSON.parse(match[1])
      // Direct Product
      if (data['@type'] === 'Product') return data
      // Array of items
      if (Array.isArray(data)) {
        const product = data.find((d: Record<string, unknown>) => d['@type'] === 'Product')
        if (product) return product
      }
      // Graph
      if (data['@graph'] && Array.isArray(data['@graph'])) {
        const product = data['@graph'].find((d: Record<string, unknown>) => d['@type'] === 'Product')
        if (product) return product
      }
    } catch {
      // Invalid JSON-LD, skip
    }
  }
  return null
}

function extractProductName(html: string): string | null {
  // JSON-LD
  const jsonLd = extractJsonLd(html)
  if (jsonLd?.name) return String(jsonLd.name)

  // OG title
  const ogTitle = extractMetaContent(html, 'og:title')
  if (ogTitle) return ogTitle

  // HTML title
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i)
  if (titleMatch) {
    // Clean up title (remove store name suffix)
    let title = titleMatch[1].trim()
    title = title.replace(/\s*[|\-–]\s*[^|\-–]+$/, '').trim()
    if (title) return title
  }

  return null
}

function extractPrice(html: string): number | null {
  // JSON-LD
  const jsonLd = extractJsonLd(html)
  if (jsonLd?.offers) {
    const offers = jsonLd.offers as Record<string, unknown>
    const price = offers.price || (offers as Record<string, unknown>).lowPrice
    if (price) {
      const num = parseFloat(String(price))
      if (!isNaN(num)) return num
    }
    // Array of offers
    if (Array.isArray(offers)) {
      for (const offer of offers) {
        if (offer.price) {
          const num = parseFloat(String(offer.price))
          if (!isNaN(num)) return num
        }
      }
    }
  }

  // Meta tags
  const priceMeta = extractMetaContent(html, 'product:price:amount')
  if (priceMeta) {
    const num = parseFloat(priceMeta)
    if (!isNaN(num)) return num
  }

  // Common price patterns in HTML
  const pricePatterns = [
    /class=["'][^"']*price[^"']*["'][^>]*>[\s]*[^<]*?([\d.,]+)/i,
    /data-price=["']([\d.,]+)["']/i,
    /itemprop=["']price["'][^>]*content=["']([\d.,]+)["']/i,
  ]
  for (const pattern of pricePatterns) {
    const match = html.match(pattern)
    if (match) {
      // Handle European format (1.234,56) vs US format (1,234.56)
      let priceStr = match[1]
      if (priceStr.includes(',') && priceStr.includes('.')) {
        // Check which is the decimal separator
        if (priceStr.lastIndexOf(',') > priceStr.lastIndexOf('.')) {
          // European: 1.234,56
          priceStr = priceStr.replace(/\./g, '').replace(',', '.')
        } else {
          // US: 1,234.56
          priceStr = priceStr.replace(/,/g, '')
        }
      } else if (priceStr.includes(',')) {
        // Could be European decimal or US thousands
        const parts = priceStr.split(',')
        if (parts[parts.length - 1].length === 2) {
          // Likely European decimal
          priceStr = priceStr.replace(',', '.')
        } else {
          priceStr = priceStr.replace(/,/g, '')
        }
      }
      const num = parseFloat(priceStr)
      if (!isNaN(num) && num > 0 && num < 100000) return num
    }
  }

  return null
}

function extractCurrency(html: string): string | null {
  // JSON-LD
  const jsonLd = extractJsonLd(html)
  if (jsonLd?.offers) {
    const offers = jsonLd.offers as Record<string, unknown>
    if (offers.priceCurrency) return String(offers.priceCurrency).toUpperCase()
    if (Array.isArray(offers) && offers[0]?.priceCurrency) {
      return String(offers[0].priceCurrency).toUpperCase()
    }
  }

  // Meta tag
  const currencyMeta = extractMetaContent(html, 'product:price:currency')
  if (currencyMeta) return currencyMeta.toUpperCase()

  // Infer from symbols near prices
  if (html.match(/[€]\s*[\d.,]+/) || html.match(/[\d.,]+\s*[€]/)) return 'EUR'
  if (html.match(/[$]\s*[\d.,]+/) || html.match(/[\d.,]+\s*[$]/)) return 'USD'

  return null
}

function extractStoreName(html: string, base: URL): string | null {
  // OG site_name
  const siteName = extractMetaContent(html, 'og:site_name')
  if (siteName) return siteName

  // Application name
  const appName = extractMetaContent(html, 'application-name')
  if (appName) return appName

  // Fall back to domain
  const domain = base.hostname.replace(/^www\./, '')
  const parts = domain.split('.')
  if (parts.length >= 2) {
    // Capitalize first part
    return parts[0].charAt(0).toUpperCase() + parts[0].slice(1)
  }

  return domain
}

function extractMetaContent(html: string, name: string): string | null {
  const regex = new RegExp(
    `<meta[^>]+(?:property|name)=["']${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]+content=["']([^"']+)["']`,
    'i'
  )
  const match = html.match(regex)
  if (match) return match[1].trim()

  const regex2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`,
    'i'
  )
  const match2 = html.match(regex2)
  if (match2) return match2[1].trim()

  return null
}
