/**
 * Reading test-case / use-case files in the browser, without extra dependencies:
 *  - .csv / .tsv  → rows
 *  - .xlsx        → rows of each sheet (the zip is opened with DecompressionStream)
 *  - .docx        → text (paragraphs; table rows as "a | b | c")
 *  - .txt / .md / anything text → text
 * plus the column guessing and the no-AI "group by column" plan.
 */

export interface Sheet { name: string; rows: string[][]; }
export interface LoadedFile { name: string; kind: 'table' | 'text'; sheets: Sheet[]; text: string; }

export const MAX_FILE_BYTES = 15 * 1024 * 1024;

export async function readCaseFile(file: File): Promise<LoadedFile> {
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than 15 MB.`);
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'xls') throw new Error('Old .xls files aren\'t supported. Save it as .xlsx or .csv and try again.');
  if (ext === 'xlsx' || ext === 'xlsm') {
    const sheets = (await readXlsx(await file.arrayBuffer())).filter(s => s.rows.length);
    if (!sheets.length) throw new Error(`${file.name} has no data.`);
    return { name: file.name, kind: 'table', sheets, text: '' };
  }
  if (ext === 'docx') return { name: file.name, kind: 'text', sheets: [], text: await readDocx(await file.arrayBuffer()) };
  const text = await file.text();
  if (text.includes('\u0000')) throw new Error(`${file.name} isn't a text file. Use .csv, .xlsx, .docx, .txt or .md.`);
  if (ext === 'csv' || ext === 'tsv') {
    const rows = parseDelimited(text, ext === 'tsv' ? '\t' : sniffDelimiter(text));
    return { name: file.name, kind: 'table', sheets: [{ name: file.name, rows }], text: '' };
  }
  return { name: file.name, kind: 'text', sheets: [], text };
}

// ---------- CSV ----------

function sniffDelimiter(text: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map(d => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 1 ? counts[0][0] : ',';
}

/** RFC 4180-ish: quoted fields, doubled quotes, newlines inside quotes. Drops fully empty rows. */
export function parseDelimited(text: string, delim = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.map(r => r.map(v => v.trim())).filter(r => r.some(v => v));
}

// ---------- zip (just enough for .xlsx / .docx) ----------

async function unzip(buf: ArrayBuffer): Promise<Map<string, () => Promise<string>>> {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('The file is damaged or not an Office document.');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const files = new Map<string, () => Promise<string>>();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), extraLen = v.getUint16(p + 30, true), commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const bytes = new Uint8Array(buf, start, size);
    files.set(name, async () => {
      if (method === 0) return dec.decode(bytes);
      if (method !== 8) throw new Error('Unsupported compression in the file.');
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return await new Response(stream).text();
    });
  }
  return files;
}

const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
/** Elements by local name (ignores namespace prefixes). */
const els = (root: Document | Element, local: string) => Array.from(root.getElementsByTagNameNS('*', local));
const childEls = (el: Element, local: string) => Array.from(el.children).filter(c => c.localName === local);

// ---------- .xlsx ----------

async function readXlsx(buf: ArrayBuffer): Promise<Sheet[]> {
  const zip = await unzip(buf);
  const get = async (path: string) => { const f = zip.get(path); return f ? await f() : null; };
  const wb = await get('xl/workbook.xml');
  if (!wb) throw new Error('This doesn\'t look like an Excel workbook.');

  const shared: string[] = [];
  const ss = await get('xl/sharedStrings.xml');
  if (ss) for (const si of els(xml(ss), 'si')) shared.push(els(si, 't').map(t => t.textContent ?? '').join(''));

  const rels = new Map<string, string>();
  const relXml = await get('xl/_rels/workbook.xml.rels');
  if (relXml) for (const r of els(xml(relXml), 'Relationship')) rels.set(r.getAttribute('Id') ?? '', r.getAttribute('Target') ?? '');

  const sheets: Sheet[] = [];
  for (const s of els(xml(wb), 'sheet')) {
    const rid = s.getAttribute('r:id') ?? Array.from(s.attributes).find(a => a.localName === 'id')?.value ?? '';
    const target = rels.get(rid);
    if (!target) continue;
    const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
    const body = await get(path);
    if (body) sheets.push({ name: s.getAttribute('name') ?? path, rows: sheetRows(xml(body), shared) });
  }
  return sheets;
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function sheetRows(doc: Document, shared: string[]): string[][] {
  const rows: string[][] = [];
  for (const r of els(doc, 'row')) {
    const row: string[] = [];
    let next = 0;
    for (const c of childEls(r, 'c')) {
      const ref = c.getAttribute('r');
      const i = ref ? colIndex(ref) : next;
      next = i + 1;
      const t = c.getAttribute('t');
      const v = childEls(c, 'v')[0]?.textContent ?? '';
      let val = '';
      if (t === 's') val = shared[+v] ?? '';
      else if (t === 'inlineStr') val = els(c, 't').map(x => x.textContent ?? '').join('');
      else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
      else val = v;
      while (row.length < i) row.push('');
      row[i] = val.trim();
    }
    if (row.some(x => x)) rows.push(row);
  }
  return rows;
}

// ---------- .docx ----------

async function readDocx(buf: ArrayBuffer): Promise<string> {
  const zip = await unzip(buf);
  const f = zip.get('word/document.xml');
  if (!f) throw new Error('This doesn\'t look like a Word document.');
  const body = els(xml(await f()), 'body')[0];
  if (!body) return '';
  const para = (p: Element) => {
    let out = '';
    p.querySelectorAll('*').forEach(n => {
      if (n.localName === 't') out += n.textContent ?? '';
      else if (n.localName === 'tab') out += '\t';
      else if (n.localName === 'br') out += '\n';
    });
    return out.trim();
  };
  const lines: string[] = [];
  for (const el of Array.from(body.children)) {
    if (el.localName === 'p') lines.push(para(el));
    else if (el.localName === 'tbl') {
      for (const tr of els(el, 'tr')) lines.push(childEls(tr, 'tc').map(tc => childEls(tc, 'p').map(para).filter(Boolean).join(' ')).join(' | '));
      lines.push('');
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- tables ----------

/** Header row = first row with at least two filled cells; data = the rows after it, padded to the header width. */
export function splitHeader(rows: string[][]): { header: string[]; data: string[][] } {
  const h = rows.findIndex(r => r.filter(Boolean).length >= 2);
  if (h < 0) return { header: [], data: [] };
  const header = rows[h].map((c, i) => c || `Column ${i + 1}`);
  const data = rows.slice(h + 1).map(r => header.map((_, i) => r[i] ?? '')).filter(r => r.some(Boolean));
  return { header, data };
}

export interface ColumnGuess { id: number; title: number; group: number; expected: number; steps: number; priority: number; }

/** Best guess at which column is which, by header name (-1 = none). */
export function guessColumns(header: string[]): ColumnGuess {
  const find = (...res: RegExp[]) => {
    for (const re of res) { const i = header.findIndex(h => re.test(h.trim())); if (i >= 0) return i; }
    return -1;
  };
  const id = find(/^(test ?case ?id|tc ?(id|#|no\.?)|case ?id|use ?case ?id|uc ?id|id|key|#|s\.? ?no\.?)$/i, /\bid\b/i);
  const title = find(/^(title|summary|test ?case ?(name|title)|scenario|name|test ?case|use ?case ?name|use ?case)$/i,
    /title|summary|scenario|name/i, /description|objective/i);
  const group = find(/^(module|feature|component|area|epic|requirement|functional ?area|suite|test ?suite|section|category)$/i,
    /module|feature|component|epic|suite|area/i);
  const expected = find(/expected/i, /acceptance|outcome|result/i);
  const steps = find(/steps?/i, /procedure|actions?/i);
  const priority = find(/priority|severity/i);
  return { id, title: title === id ? -1 : title, group: [id, title].includes(group) ? -1 : group, expected, steps, priority };
}

/** The table as text for the AI: one line per row, "Header: value" pairs, empty cells left out. */
export function tableToText(header: string[], data: string[][]): string {
  return [`Columns: ${header.join(' | ')}`, ...data.map((r, n) =>
    `Row ${n + 1} — ` + r.map((v, i) => v ? `${header[i]}: ${v.replace(/\s*\n\s*/g, ' / ')}` : '').filter(Boolean).join(' | '))].join('\n');
}

export function toPriority(v: string | undefined, fallback: 'P0' | 'P1' | 'P2' | 'P3' = 'P2'): 'P0' | 'P1' | 'P2' | 'P3' {
  const s = (v ?? '').trim().toLowerCase();
  if (/^p?[0-3]$/.test(s)) return ('P' + s.replace('p', '')) as 'P0';
  if (/^(blocker|critical|urgent|highest|must)/.test(s)) return 'P0';
  if (/^(high|major|should)/.test(s)) return 'P1';
  if (/^(medium|normal|moderate|could)/.test(s)) return 'P2';
  if (/^(low|minor|trivial|lowest|won)/.test(s)) return 'P3';
  return fallback;
}

// ---------- the no-AI plan ----------

export interface PlanWorkItem {
  title: string; description: string | null; type: string; priority: 'P0' | 'P1' | 'P2' | 'P3';
  estimateHours: number | null; sourceCases: string[];
}
export interface PlanRequirement {
  title: string; description: string | null; priority: 'P0' | 'P1' | 'P2' | 'P3';
  acceptanceCriteria: string[]; sourceCases: string[]; duplicateOf: string | null; duplicateTitle: string | null;
  workItems: PlanWorkItem[];
}

const cut = (s: string, n: number) => s.length <= n ? s : s.slice(0, n - 1).trim() + '…';
const RANK = { P0: 0, P1: 1, P2: 2, P3: 3 } as const;

/**
 * One requirement per value of the group column; acceptance criteria from the expected results (or titles).
 * Work items: one per test case, or one "implement" + one "test" item per requirement.
 */
export function groupPlan(header: string[], data: string[][], cols: ColumnGuess, perCase: boolean, fileName: string, testType: string): PlanRequirement[] {
  const groups = new Map<string, string[][]>();
  const fallback = fileName.replace(/\.[^.]+$/, '') || 'Imported test cases';
  for (const r of data) {
    const g = (cols.group >= 0 ? r[cols.group] : '') || fallback;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(r);
  }
  const caseName = (r: string[], n: number) => {
    const id = cols.id >= 0 ? r[cols.id] : '';
    const title = cols.title >= 0 ? r[cols.title] : '';
    return { id, title: title || id || `Case ${n + 1}`, ref: id || cut(title || `Case ${n + 1}`, 120) };
  };
  return [...groups.entries()].map(([g, rows]) => {
    const names = rows.map(caseName);
    const prios = rows.map(r => toPriority(cols.priority >= 0 ? r[cols.priority] : ''));
    const top = prios.reduce((a, b) => RANK[b] < RANK[a] ? b : a, 'P3' as 'P0' | 'P1' | 'P2' | 'P3');
    const criteria = [...new Set(rows.map((r, n) => cut((cols.expected >= 0 && r[cols.expected]) ? r[cols.expected].replace(/\s*\n\s*/g, '; ') : names[n].title, 500)))].slice(0, 50);
    const details = (r: string[]) => header.map((h, i) => r[i] && i !== cols.group && i !== cols.title && i !== cols.id
      ? `**${h}:** ${r[i].includes('\n') ? '\n' + r[i] : r[i]}` : '').filter(Boolean).join('\n\n') || null;
    const workItems: PlanWorkItem[] = perCase
      ? rows.map((r, n) => ({
          title: cut((names[n].id ? `${names[n].id}: ` : '') + names[n].title, 200), description: details(r), type: testType,
          priority: prios[n], estimateHours: null, sourceCases: [names[n].ref]
        }))
      : [
          { title: cut(`Implement: ${g}`, 200), description: null, type: 'Task', priority: top, estimateHours: null, sourceCases: names.map(x => x.ref) },
          { title: cut(`Test: ${g} (${rows.length} case${rows.length === 1 ? '' : 's'})`, 200), description: null, type: testType, priority: top,
            estimateHours: null, sourceCases: names.map(x => x.ref) }
        ];
    return {
      title: cut(g, 200),
      description: `Imported from ${fileName}: ${rows.length} test case${rows.length === 1 ? '' : 's'}.`,
      priority: top, acceptanceCriteria: criteria, sourceCases: names.map(x => x.ref).slice(0, 100),
      duplicateOf: null, duplicateTitle: null, workItems
    };
  });
}
