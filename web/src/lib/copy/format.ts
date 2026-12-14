/**
 * Building blocks of the copy feature: a section is a list of format-neutral blocks, and the two writers below
 * turn blocks into Markdown or SQL text. No React / DOM here, so it also runs under node:test.
 */

export type CopyFormat = 'markdown' | 'sql';

export interface CopySection {
  id: string;
  label: string;
  /** why the section has no real content, e.g. the definition is encrypted */
  note?: string;
}

export interface CopyContext {
  connectionLabel?: string;
}

/**
 * How a code block goes into a SQL script:
 * 'module'  raw; GO before it when comments precede (else they become part of the stored definition), GO after it when anything follows
 * 'batch'   raw, always followed by GO
 * 'script'  raw, already has its own GO separators
 * 'text'    not T-SQL: commented out
 */
export type CodeMode = 'module' | 'batch' | 'script' | 'text';

/**
 * All text is literal: Markdown inside it (AI text, names, messages) is escaped. `options`: SET options, which become SET statements in SQL.
 */
export type Block =
  | { type: 'facts'; items: Array<[label: string, value: string]>; options?: Array<[option: string, on: boolean]> }
  | { type: 'table'; head: string[]; rows: string[][] }
  | { type: 'list'; items: Array<{ text: string; depth?: number }> }
  | { type: 'text'; text: string }
  | { type: 'heading'; text: string }
  | { type: 'code'; text: string; mode: CodeMode };

export interface Section extends CopySection {
  blocks: Block[];
}

export interface CopyDocument {
  title: string;
  sections: Section[];
}

/** Everything an editor may treat as a line break, now or when it normalizes line endings. */
const NEWLINE = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/;

export function splitLines(s: string): string[] {
  return s.split(NEWLINE);
}

/** Collapses a value to one line (titles, warnings). */
export function oneLine(s: string): string {
  return splitLines(s).join(' ');
}

/** Every line of `s` as a SQL line comment; nothing in `s` can get out of the comment. */
export function commentLines(s: string): string[] {
  return splitLines(s).map((l) => `-- ${l}`);
}

/**
 * 1-based inclusive line range; lines are split on '\n' like the analyzer does. Line endings inside the range stay as
 * they are, but the '\r' of a CRLF after the last line goes with its '\n'.
 */
export function sliceLines(definition: string, startLine: number, endLine: number): string {
  const lines = definition.split('\n');
  const clamp = (n: number, fallback: number) => (Number.isNaN(n) ? fallback : Math.min(Math.max(Math.trunc(n), 1), lines.length));
  return lines
    .slice(clamp(startLine, 1) - 1, clamp(endLine, lines.length))
    .join('\n')
    .replace(/\r$/, '');
}

/** Drops table columns that are empty in every row. */
function compactTable(head: string[], rows: string[][]): { head: string[]; rows: string[][] } {
  const keep = head.map((_, i) => rows.some((r) => r[i]));
  const pick = (r: string[]) => r.filter((_, i) => keep[i]);
  return { head: pick(head), rows: rows.map(pick) };
}

/* ------------------------------------------------------------------ Markdown */

/**
 * Escapes what makes images, links and link definitions: "!" before "[", and "]" before "[", "(" or ":". A renderer that
 * links bare URLs takes a backslash in "https://host/\](...)" as part of the URL, so there it is a character reference.
 */
function escapeLinks(s: string): string {
  return s.replace(/[^ \t\n]+/g, (word) => {
    const url = word.search(/[/?#]|www\./i);
    return word.replace(/!(?=\[)|\](?=[[(:])/g, (c, at: number) => (url >= 0 && at > url ? `&#${c.charCodeAt(0)};` : `\\${c}`));
  });
}

/**
 * Plain text as Markdown, on one line: it cannot make an image, link or HTML, newlines become <br>. Safe in table cells.
 * `<` is always &lt;, for the same reason as in escapeLinks.
 */
export function mdText(s: string, newline = '<br>'): string {
  const text = splitLines(s)
    .join('\n')
    .replace(/[\\`*|]/g, '\\$&')
    .replace(/(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g, '\\_')
    .replace(/&(?=#?\w+;)/g, '\\&')
    .replace(/</g, '&lt;');
  return escapeLinks(text).replace(/\n/g, newline);
}

/**
 * mdText where a block or list item starts: the text cannot begin a heading, quote, fence, list, rule, task box or
 * indented code there. It stays on one line, so nothing after its start can.
 */
function mdParagraph(s: string): string {
  return mdText(s, '\n')
    .trimStart()
    .replace(/^(?=#{1,6}(?:\s|$)|>|~{3}|[-+](?:\s|$)|-[-\s]*$|=+\s*$|\[[\sxX]\]\s)/, '\\')
    .replace(/^(\d+)(?=[.)](?:\s|$))/, '$1\\')
    .replace(/\n/g, '<br>');
}

export function mdFence(code: string, lang: string): string {
  const longest = (code.match(/`+/g) ?? []).reduce((n, run) => Math.max(n, run.length), 0);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${code}${code.endsWith('\n') ? '' : '\n'}${fence}`;
}

function mdBlock(b: Block): string {
  switch (b.type) {
    case 'facts':
      return [...b.items, ...(b.options ?? []).map(([option, on]) => [option, on ? 'ON' : 'OFF'])].map(([label, value]) => `- **${label}:** ${mdText(value)}`).join('\n');
    case 'table': {
      const t = compactTable(b.head, b.rows);
      const row = (cells: string[]) => `| ${cells.join(' | ')} |`;
      return [row(t.head), row(t.head.map(() => '---')), ...t.rows.map((r) => row(r.map((c) => mdText(c))))].join('\n');
    }
    case 'list':
      return b.items
        .map(({ text, depth = 0 }) => `${'  '.repeat(depth)}- ${mdParagraph(text)}`)
        .join('\n');
    case 'text':
      return mdParagraph(b.text);
    case 'heading':
      return `### ${mdText(b.text, ' ')}`;
    case 'code':
      return mdFence(b.text, b.mode === 'text' ? '' : 'sql');
  }
}

function markdownDocument(doc: CopyDocument): string {
  const parts = [`# ${mdText(doc.title, ' ')}`];
  for (const s of doc.sections) parts.push(`## ${s.label}`, ...s.blocks.map(mdBlock));
  return parts.join('\n\n');
}

/* ------------------------------------------------------------------ SQL */

const MAX_PAD = 40;

/** Writes a script in which real code is raw and every other line is a comment, GO or SET. */
class SqlWriter {
  private parts: string[] = [];
  /** last character so far; checking it on one growing string takes seconds for a copy of many objects */
  private last = '';
  /** the last thing written is module code that still needs its GO if anything follows */
  private openModule = false;
  private commentsInBatch = false;
  private optionsOff = new Set<string>();

  private append(text: string): void {
    if (this.openModule) {
      this.openModule = false;
      this.append('GO');
    }
    if (this.last && this.last !== '\n') {
      this.parts.push('\n');
      this.last = '\n';
    }
    this.parts.push(text);
    if (text) this.last = text[text.length - 1];
  }

  private go(): void {
    this.append('GO');
    this.commentsInBatch = false;
  }

  comment(text: string): void {
    for (const l of commentLines(text)) this.append(l);
    this.commentsInBatch = true;
  }

  option(option: string, on: boolean): void {
    this.append(`SET ${option} ${on ? 'ON' : 'OFF'}`);
    this.go();
    if (on) this.optionsOff.delete(option);
    else this.optionsOff.add(option);
  }

  /** A SET ... OFF belongs to one object: put the defaults back before the next one. */
  restoreOptions(): void {
    for (const o of [...this.optionsOff]) this.option(o, true);
  }

  code(text: string, mode: CodeMode): void {
    if (mode === 'text') {
      this.comment(text);
      return;
    }
    if (mode === 'module' && this.commentsInBatch) this.go();
    this.append(text);
    this.commentsInBatch = false;
    if (mode === 'module') this.openModule = true;
    if (mode === 'batch') this.go();
  }

  block(b: Block): void {
    switch (b.type) {
      case 'facts':
        for (const [label, value] of b.items) this.comment(`${label}: ${value}`);
        for (const [option, on] of b.options ?? []) this.option(option, on);
        return;
      case 'table': {
        const t = compactTable(b.head, b.rows);
        const all = [t.head, ...t.rows];
        const widths = t.head.map((_, i) => Math.min(MAX_PAD, Math.max(...all.map((r) => r[i].length))));
        for (const r of all) this.comment(r.map((c, i) => c.padEnd(widths[i])).join(' | ').trimEnd());
        return;
      }
      case 'list':
        for (const { text, depth = 0 } of b.items) this.comment(`${'  '.repeat(depth)}- ${text}`);
        return;
      case 'text':
        this.comment(b.text);
        return;
      case 'heading':
        this.comment(`\n--- ${b.text} ---`);
        return;
      case 'code':
        this.code(b.text, b.mode);
    }
  }

  document(doc: CopyDocument): void {
    this.comment(doc.title);
    for (const s of doc.sections) {
      this.comment(`\n=== ${s.label} ===`);
      for (const b of s.blocks) this.block(b);
    }
  }

  toString(): string {
    return this.parts.join('');
  }
}

/* ------------------------------------------------------------------ documents */

export function renderDocuments(docs: CopyDocument[], format: CopyFormat): string {
  if (format === 'markdown') return docs.map(markdownDocument).join('\n\n');
  const w = new SqlWriter();
  docs.forEach((doc, i) => {
    if (i) {
      w.restoreOptions();
      w.comment('');
    }
    w.document(doc);
  });
  return w.toString();
}
