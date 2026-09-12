# iPhone Shortcut: Save to Sunset Design

Most large retailers now block server-side scraping, so the app cannot fetch
their product pages from Supabase. This Shortcut sidesteps the problem: your own
Safari has already loaded the page, so the Shortcut reads the product details
straight out of it and hands them to `/share` prefilled. No scraping service, no
API key, nothing leaves your phone except the values you are about to save.

## Building it (one time, about five minutes)

1. Open the **Shortcuts** app, tap **+** to make a new shortcut.
2. Tap the shortcut name at the top, choose **Rename**, and call it
   **Save to Sunset Design**.
3. Tap the name again, choose **Details**, and turn on **Show in Share Sheet**.
   Under *Share Sheet Types*, leave only **Safari web pages** selected.
4. Add the action **Run JavaScript on Web Page**. Tap the script area and paste
   the script below, replacing the placeholder text.
5. Add the action **Open URLs**. It should automatically take the result of the
   JavaScript action as its input. If it does not, tap its input field and pick
   **JavaScript Result**.
6. Done. There is no save button, Shortcuts saves as you go.

## Using it

While looking at a product in Safari, tap the share icon, scroll to
**Save to Sunset Design**, tap it. The app opens with the photo, product name,
store, price and currency already filled in. Pick the room, add tags, Save Pin.

## The script

```javascript
const meta = (s) => document.querySelector(s)?.getAttribute('content') || '';
let name = '', price = '', currency = '', image = '', store = '';

// Structured product data is the most reliable source when a store publishes it
for (const el of document.querySelectorAll('script[type="application/ld+json"]')) {
  try {
    const raw = JSON.parse(el.textContent);
    const list = Array.isArray(raw) ? raw : (raw['@graph'] || [raw]);
    const prod = list.find(d => d && d['@type'] === 'Product');
    if (prod) {
      name = prod.name || name;
      const offer = Array.isArray(prod.offers) ? prod.offers[0] : prod.offers;
      if (offer) { price = offer.price || ''; currency = offer.priceCurrency || ''; }
      const img = Array.isArray(prod.image) ? prod.image[0] : prod.image;
      if (img) image = typeof img === 'string' ? img : (img.url || '');
      break;
    }
  } catch (e) {}
}

// Fall back to the social preview tags, then to the page itself
image = image || meta('meta[property="og:image"]') || '';
name = name || meta('meta[property="og:title"]') || document.title;
price = price || meta('meta[property="product:price:amount"]') || '';
currency = currency || meta('meta[property="product:price:currency"]') || '';
store = meta('meta[property="og:site_name"]') || (() => {
  const d = location.hostname.replace(/^www\./, '').split('.')[0];
  return d.charAt(0).toUpperCase() + d.slice(1);
})();

// Last resort: the largest image actually rendered on the page
if (!image) {
  let best = null, area = 0;
  for (const img of document.images) {
    const a = img.naturalWidth * img.naturalHeight;
    if (a > area && img.naturalWidth > 200) { area = a; best = img.currentSrc || img.src; }
  }
  image = best || '';
}

const p = new URLSearchParams();
p.set('url', location.href);
if (image) p.set('image', new URL(image, location.href).href);
if (name) p.set('name', String(name).trim());
if (store) p.set('store', store);
if (price) p.set('price', String(price));
if (currency === 'EUR' || currency === 'USD') p.set('currency', currency);

completion('https://sunset-design.netlify.app/share?' + p.toString());
```

## How the app receives it

`ShareTarget.tsx` checks `window.location.search` before anything else. If a
`url` parameter is present it fills the form from the parameters and skips the
scrape entirely. If the Shortcut could not find an image it still passes the URL,
and the app falls back to scraping as usual.

Accepted parameters: `url` (required), `image`, `name`, `store`, `price`,
`currency` (`EUR` or `USD`).

## Verified against

Maisons du Monde, September 2026. The script pulled the name, 1099, EUR and the
product image from a page that returns HTTP 403 to any server-side fetch.
