export function buildSandboxedEmailHtml(rawHtml: string, allowExternalImages: boolean): string {
  // Remove dangerous tags and attributes
  let cleanedHtml = rawHtml
    // Remove script tags and their contents
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    // Remove base tags
    .replace(/<base\b[^>]*>/gi, '')
    // Remove iframe tags
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    // Remove object tags
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, '')
    // Remove embed tags
    .replace(/<embed\b[^>]*>/gi, '')
    // Remove form tags
    .replace(/<form\b[^<]*(?:(?!<\/form>)<[^<]*)*<\/form>/gi, '')
    // Remove any href attributes that start with javascript:
    .replace(/href\s*=\s*["']javascript:[^"']*["']/gi, 'href="#"')
    // Remove any action attributes that start with javascript: (for forms)
    .replace(/action\s*=\s*["']javascript:[^"']*["']/gi, 'action="#"');

  // Build CSP meta tag
  const cspContent = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src ${allowExternalImages ? '*' : 'data:'};`;
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${cspContent}">`;

  // Return a minimal HTML document with the cleaned body and CSP in head
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${cspMeta}<style>body{font-family:system-ui,-apple-system,sans-serif;font-size:14px;color:#ececec;background:#18181b;line-height:1.6;margin:0;padding:12px;}a{color:#60a5fa;}img{${!allowExternalImages ? "display:none !important;" : ""}}</style></head><body>${cleanedHtml}</body></html>`;
}