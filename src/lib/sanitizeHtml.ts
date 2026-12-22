/**
 * Defense-in-depth HTML sanitizer for blog post content rendered via dangerouslySetInnerHTML.
 * Preserves legitimate editorial HTML (headings, paragraphs, tables, lists, links, blockquotes)
 * while stripping executable tags, inline event handlers, and dangerous URL schemes.
 */
export function sanitizeBlogHtmlForRender(html: string | null | undefined): string {
  if (!html) return '';
  let out = String(html);

  // Strip executable / embedded / metadata container tags with their contents
  out = out.replace(
    /<\s*(script|iframe|object|style|form)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
    ''
  );
  // Strip dangling/self-closing dangerous tags
  out = out.replace(
    /<\s*\/?\s*(script|iframe|object|embed|style|form|meta|base|link)\b[^>]*>/gi,
    ''
  );

  // Strip inline event handler attributes (e.g. onclick=..., onerror=...)
  out = out.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Neutralize dangerous schemes inside href / src / xlink:href attributes
  out = out.replace(
    /\b(href|src|xlink:href)\s*=\s*(["'])\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"']*\2/gi,
    '$1=$2#$2'
  );
  out = out.replace(
    /\b(href|src|xlink:href)\s*=\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^\s>]*/gi,
    '$1="#"'
  );

  return out;
}
