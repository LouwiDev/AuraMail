import DOMPurify from 'dompurify';

const TRANSPARENT_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const EMAIL_FORBID_TAGS = [
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'link',
  'meta',
  'base',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
];

const EMAIL_FORBID_ATTR = ['srcdoc', 'formaction', 'action', 'ping', 'srcset'];

const SAFE_URL = /^(https?:|mailto:|data:image\/|cid:|#)/i;
const REMOTE_URL_IN_CSS_RE = /url\(\s*(['"]?)\s*(?:https?:|\/\/)[^)]*\1\s*\)/gi;

function isRemoteImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^(data:|cid:|blob:|#)/i.test(trimmed)) return false;
  return /^(https?:|\/\/)/i.test(trimmed);
}

/**
 * Returns `true` if the HTML fragment references at least one external image URL
 * (`http://`, `https://`, or protocol-relative `//`) in `<img>`, `[background]`, or CSS `url(...)`.
 */
export function hasRemoteImagesInHtml(html: string): boolean {
  if (!html) return false;
  const template = document.createElement('template');
  template.innerHTML = html;

  for (const img of template.content.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '';
    const srcset = img.getAttribute('srcset') ?? '';
    if (isRemoteImageUrl(src) || srcset.split(',').some(part => isRemoteImageUrl(part.trim().split(/\s+/)[0] ?? ''))) {
      return true;
    }
  }
  for (const node of template.content.querySelectorAll('[background]')) {
    if (isRemoteImageUrl(node.getAttribute('background') ?? '')) {
      return true;
    }
  }
  for (const node of template.content.querySelectorAll('[style]')) {
    const style = node.getAttribute('style') ?? '';
    REMOTE_URL_IN_CSS_RE.lastIndex = 0;
    if (REMOTE_URL_IN_CSS_RE.test(style)) {
      return true;
    }
  }
  for (const styleTag of template.content.querySelectorAll('style')) {
    const css = styleTag.textContent ?? '';
    REMOTE_URL_IN_CSS_RE.lastIndex = 0;
    if (REMOTE_URL_IN_CSS_RE.test(css)) {
      return true;
    }
  }
  return false;
}

function hardenLinks(root: ParentNode) {
  root.querySelectorAll('a').forEach(link => {
    const href = (link.getAttribute('href') ?? '').trim();
    if (href && !SAFE_URL.test(href)) {
      link.removeAttribute('href');
    }
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer nofollow');
  });
}

/**
 * Sanitizes an HTML email body before it is injected into the sandboxed reader iframe.
 * Remote images are replaced when the user has not explicitly allowed them, so opening
 * a message never leaks the reader's IP address to the sender.
 */
export function sanitizeEmailHtml(html: string, allowRemoteImages = false): string {
  if (!html) return '';

  const clean = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: EMAIL_FORBID_TAGS,
    FORBID_ATTR: EMAIL_FORBID_ATTR,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    ALLOW_DATA_ATTR: false,
    KEEP_CONTENT: true,
  });

  const template = document.createElement('template');
  template.innerHTML = clean;

  hardenLinks(template.content);

  if (!allowRemoteImages) {
    template.content.querySelectorAll('img').forEach(image => {
      const src = (image.getAttribute('src') ?? '').trim();
      if (!src || !/^(data:|cid:|blob:)/i.test(src)) {
        image.setAttribute('src', TRANSPARENT_PIXEL);
      }
      image.removeAttribute('srcset');
    });
    template.content.querySelectorAll('[background]').forEach(node => {
      const background = (node.getAttribute('background') ?? '').trim();
      if (!/^(data:|cid:|blob:)/i.test(background)) node.removeAttribute('background');
    });
    template.content.querySelectorAll('[style]').forEach(node => {
      const style = node.getAttribute('style') ?? '';
      if (style) {
        REMOTE_URL_IN_CSS_RE.lastIndex = 0;
        const cleanedStyle = style.replace(REMOTE_URL_IN_CSS_RE, 'none');
        node.setAttribute('style', cleanedStyle);
      }
    });
  }

  return template.innerHTML;
}

/** Sanitizes model-generated markdown before rendering it in the Copilot conversation. */
export function sanitizeChatHtml(html: string): string {
  if (!html) return '';
  const clean = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'iframe', 'frame', 'object', 'embed', 'form', 'input', 'link', 'meta', 'base', 'style'],
    FORBID_ATTR: ['srcdoc', 'formaction', 'action'],
    ALLOW_UNKNOWN_PROTOCOLS: false,
    ALLOW_DATA_ATTR: false,
  });

  const template = document.createElement('template');
  template.innerHTML = clean;
  hardenLinks(template.content);
  return template.innerHTML;
}
