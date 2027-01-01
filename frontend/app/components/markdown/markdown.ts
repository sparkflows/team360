/**
 * A small GitHub-flavoured Markdown renderer.
 *
 * Safe by construction: the source is HTML-escaped before any markup is added, so only the tags produced here can
 * appear in the output, and link/image URLs are limited to http(s), mailto and in-app paths. The result may therefore
 * be bound with bypassSecurityTrustHtml (Angular's sanitizer would otherwise strip the task-list checkboxes).
 *
 * Supports: headings, paragraphs (single newlines become line breaks), bold, italic, strikethrough, inline code,
 * fenced code blocks, links, autolinks, images, blockquotes, nested bullet/numbered lists, task lists, tables and rules.
 *
 * `![alt](attachment:NAME)` is an image attached to the same item, by (encoded) file name. Its bytes need a signed-in
 * request, so it renders as a labelled placeholder unless the caller passes the loaded images (name -> object URL).
 */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** `url` is already escaped. Returns it if it's a scheme we allow, else null. */
function safeUrl(url: string): string | null {
  const u = url.trim();
  const probe = u.replace(/&amp;/g, '&').replace(/[\u0000- ]/g, '').toLowerCase();
  if (/^(https?:|mailto:)/.test(probe) || (/^[/#?]/.test(probe) && !probe.startsWith('//'))) return u;
  return null;
}

const FENCE = /^\s{0,3}(```|~~~)\s*([\w+-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** The Markdown for an attached image. Brackets and quotes are encoded too, since they would end the link early. */
export function attachmentImage(fileName: string): string {
  const alt = fileName.replace(/\.\w+$/, '').replace(/[\[\]`\\]/g, '') || 'image';
  return `![${alt}](attachment:${encodeURIComponent(fileName).replace(/[()'*~!]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())})`;
}

const PLACEHOLDER = /<span class="md-att" data-attachment="([^"]*)">([^<]*)<\/span>/g;
function attachmentName(escaped: string): string {
  const raw = escaped.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/** File names of the attached images that appear inside the text. */
export function attachedImageNames(src: string | null | undefined): Set<string> {
  return new Set(Array.from(renderMarkdown(src).matchAll(PLACEHOLDER), m => attachmentName(m[1])));
}

/** Inline markup on one block of text (not yet escaped). */
function inline(text: string): string {
  const slots: string[] = [];
  const hold = (html: string) => `\u0000${slots.push(html) - 1}\u0000`;
  let s = esc(text);

  s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, __, code: string) => hold(`<code>${code.trim()}</code>`));
  s = s.replace(/!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\s*\)/g, (m, alt: string, url: string) => {
    if (url.startsWith('attachment:')) return hold(`<span class="md-att" data-attachment="${url.slice(11)}">${alt}</span>`);
    const u = safeUrl(url);
    return u && /^https?:/i.test(u) ? hold(`<img src="${u}" alt="${alt}" loading="lazy">`) : m;
  });
  s = s.replace(/\[([^\]]+)\]\(\s*([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\s*\)/g, (m, label: string, url: string) => {
    const u = safeUrl(url);
    return u ? hold(`<a href="${u}" target="_blank" rel="noopener noreferrer">${label}</a>`) : label;
  });
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<]+[^\s<.,:;!?)\]'"])/g, (_, pre: string, url: string) =>
    pre + hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`));

  s = s.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '<strong>$2</strong>');
  s = s.replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/(^|[^_\w])_(?=\S)([^_]*?\S)_(?![_\w])/g, '$1<em>$2</em>');
  s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
  s = s.replace(/\n/g, '<br>');
  // Restore held fragments (repeat: a link label can contain held code).
  for (let i = 0; i < 3 && s.includes('\u0000'); i++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => slots[+n]);
  return s;
}

const indentOf = (line: string) => line.replace(/\t/g, '    ').match(/^ */)![0].length;
const dedent = (line: string, n: number) => line.replace(/\t/g, '    ').replace(new RegExp(`^ {0,${n}}`), '');
const startsBlock = (line: string) => FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || LIST_ITEM.test(line);

function splitRow(row: string): string[] {
  return row.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
}

function blocks(lines: string[]): string {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const fence = line.match(FENCE);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s{0,3}${fence[1]}\\s*$`).test(lines[i])) body.push(lines[i++]);
      i++; // closing fence (or end of text)
      const lang = fence[2] ? ` class="language-${esc(fence[2])}"` : '';
      out.push(`<pre><code${lang}>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }

    const h = line.match(HEADING);
    if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }

    if (RULE.test(line)) { out.push('<hr>'); i++; continue; }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && lines[i].trim() && (QUOTE.test(lines[i]) || !startsBlock(lines[i]))) {
        const q = lines[i].match(QUOTE);
        body.push(q ? q[1] : lines[i]);
        i++;
      }
      out.push(`<blockquote>${blocks(body)}</blockquote>`);
      continue;
    }

    if (LIST_ITEM.test(line)) { i = list(lines, i, out); continue; }

    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map(c => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : '');
      const cell = (tag: string, c: string, n: number) => `<${tag}${align[n] ? ` style="text-align:${align[n]}"` : ''}>${inline(c)}</${tag}>`;
      let html = `<table><thead><tr>${head.map((c, n) => cell('th', c, n)).join('')}</tr></thead><tbody>`;
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = splitRow(lines[i++]);
        html += `<tr>${head.map((_, n) => cell('td', cells[n] ?? '', n)).join('')}</tr>`;
      }
      out.push(html + '</tbody></table>');
      continue;
    }

    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !(para.length && startsBlock(lines[i]))) para.push(lines[i++].trim());
    out.push(`<p>${inline(para.join('\n'))}</p>`);
  }
  return out.join('\n');
}

/** A list starting at lines[start]; appends its HTML to out and returns the index after it. */
function list(lines: string[], start: number, out: string[]): number {
  const first = lines[start].match(LIST_ITEM)!;
  const base = indentOf(lines[start]);
  const ordered = /\d/.test(first[2]);
  const items: string[][] = [];
  let i = start, contentIndent = 0;
  while (i < lines.length) {
    const line = lines[i];
    const m = line.match(LIST_ITEM);
    if (m && indentOf(line) <= base + 1 && /\d/.test(m[2]) === ordered) {
      items.push([m[3]]);
      contentIndent = indentOf(line) + m[2].length + 1;
      i++;
      continue;
    }
    if (!line.trim()) {
      // A blank line continues the list only if more of it follows.
      const next = lines[i + 1];
      if (next !== undefined && (indentOf(next) >= contentIndent || (LIST_ITEM.test(next) && indentOf(next) <= base + 1))) { items[items.length - 1].push(''); i++; continue; }
      break;
    }
    if (indentOf(line) > base) { items[items.length - 1].push(dedent(line, contentIndent)); i++; continue; }
    if (m || startsBlock(line)) break;
    items[items.length - 1].push(line.trim()); // lazy continuation
    i++;
  }

  let anyTask = false;
  const lis = items.map(body => {
    let html = blocks(body);
    // A one-paragraph item renders without the <p>, like GitHub's tight lists.
    if (/^<p>/.test(html) && html.indexOf('<p>', 1) < 0) html = html.replace(/^<p>([\s\S]*?)<\/p>/, '$1');
    const task = html.match(/^\[([ xX])\]\s+/);
    if (!task) return `<li>${html}</li>`;
    anyTask = true;
    const done = task[1] !== ' ';
    return `<li class="task"><input type="checkbox" disabled${done ? ' checked' : ''}> ${html.slice(task[0].length)}</li>`;
  });
  const startAttr = ordered && parseInt(first[2], 10) !== 1 ? ` start="${parseInt(first[2], 10)}"` : '';
  const cls = anyTask ? ' class="tasks"' : '';
  out.push(ordered ? `<ol${startAttr}${cls}>${lis.join('')}</ol>` : `<ul${cls}>${lis.join('')}</ul>`);
  return i;
}

export function renderMarkdown(src: string | null | undefined, images?: ReadonlyMap<string, string> | null): string {
  if (!src || !src.trim()) return '';
  const html = blocks(src.replace(/\r\n?/g, '\n').split('\n'));
  if (!images?.size) return html;
  return html.replace(PLACEHOLDER, (m, name: string, alt: string) => {
    const url = images.get(attachmentName(name));
    return url ? `<button type="button" class="md-shot" title="Show full size"><img src="${esc(url)}" alt="${alt}"></button>` : m;
  });
}

/** Plain text for one-line previews (lists, search snippets): drops Markdown syntax. */
export function markdownToText(src: string | null | undefined): string {
  if (!src) return '';
  return src
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|\W)[*_](\S[^*_]*?)[*_](?=\W|$)/g, '$1$2')
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, ' ')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Description as plain text, one entry per non-empty source line, so a list can show its first few lines. */
export function markdownPreviewLines(src: string | null | undefined): string {
  if (!src) return '';
  return src.replace(/```[\s\S]*?(```|$)/g, ' ').split(/\r?\n/)
    .map(l => markdownToText(l)).filter(Boolean).join('\n');
}
