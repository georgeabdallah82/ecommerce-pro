// Right-sized storefront images through Cloudflare Image Transformations (docs/speed-images-2026-12.md).
//
// Photos are stored once, at most 1600px wide (lib/optimize-image.ts shrinks uploads; imported photos keep their size).
// A product card on a phone is shown about 175px wide, so the phone downloaded several times the pixels it needs.
// Cloudflare can resize on the fly at /cdn-cgi/image/<options>/<path>: the browser picks the smallest copy that is
// still sharp from `srcset` + `sizes`, and `format=auto` sends AVIF or WebP to browsers that take them.
//
// Image Transformations must be switched on for the domain (Cloudflare dashboard: Images > Transformations > enable
// for yallahaul.com). It was switched on in December 2026 and checked live (/cdn-cgi/image answered 200 with AVIF).
// If it is ever switched off, /cdn-cgi/image answers 404 and RESIZE_FALLBACK_SCRIPT loads each original photo instead;
// set this to false to stop asking for resized copies at all.
export const IMAGE_RESIZING_ENABLED = true

// Only the store's own photos: uploads served from the media bucket and the bundled stock photos. Not SVGs (already
// small, and not resized), not other websites' images (those go through /api/image-proxy), not data: or blob: URLs.
const RESIZABLE = /^\/(?:api\/media\/[A-Za-z0-9._-]+|stock\/[A-Za-z0-9._-]+)\.(?:png|jpe?g|webp|avif)$/i

export type ImageKind = 'card' | 'gallery' | 'hero' | 'thumb' | 'icon'
// Widths offered for each use, and how wide each use is shown (CSS px), for the browser to choose with.
export const IMAGE_KINDS: Record<ImageKind, { widths: number[]; sizes: string }> = {
  card: { widths: [240, 360, 480, 640], sizes: '(max-width: 749px) 48vw, 300px' },
  gallery: { widths: [480, 720, 960, 1280], sizes: '(max-width: 749px) 92vw, 600px' },
  hero: { widths: [640, 960, 1280, 1600], sizes: '100vw' },
  thumb: { widths: [120, 200], sizes: '80px' },
  icon: { widths: [96, 160], sizes: '64px' },
}

export function isResizable(src: string | null | undefined) {
  return !!src && RESIZABLE.test(src)
}

// One resized copy: never larger than the original (fit=scale-down), AVIF/WebP where the browser takes them.
export function resizedUrl(src: string, width: number) {
  return `/cdn-cgi/image/width=${Math.round(width)},quality=80,format=auto,fit=scale-down${src}`
}

// When a resized copy cannot be loaded (resizing switched off in Cloudflare, an outage), the image drops its resized
// copies and loads the original file instead of showing as broken. This runs as a tiny script in the page's <head>
// (app/layout.tsx, only while resizing is on), listening for image errors from the very start: images rendered on the
// server can fail before React is running, so an onError handler in a component would miss them.
export const RESIZE_FALLBACK_SCRIPT = "document.addEventListener('error',function(e){var i=e.target;if(!i||i.tagName!=='IMG')return;var r=function(v){return !!v&&v.indexOf('/cdn-cgi/image/')>-1},p=i.parentElement,h=false;if(p&&p.tagName==='PICTURE'){var s=p.querySelectorAll('source');for(var k=0;k<s.length;k++)if(r(s[k].getAttribute('srcset'))){s[k].remove();h=true}}if(r(i.getAttribute('srcset'))){i.removeAttribute('srcset');i.removeAttribute('sizes');h=true}if(h&&i.getAttribute('src'))i.src=i.getAttribute('src')},true)"

// The srcset/sizes pair for an image, or nothing when resizing is off or the image is not one of ours. The plain
// `src` stays as it is, as the fallback.
export function responsiveImage(src: string | null | undefined, kind: ImageKind, enabled = IMAGE_RESIZING_ENABLED): { srcSet?: string; sizes?: string } {
  if (!enabled || !src || !isResizable(src)) return {}
  const { widths, sizes } = IMAGE_KINDS[kind]
  return { srcSet: widths.map(w => `${resizedUrl(src, w)} ${w}w`).join(', '), sizes }
}
