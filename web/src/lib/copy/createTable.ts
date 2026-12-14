import type { ColumnInfo, IndexInfo, ObjectDetailView, TableDetails } from '../../api/types';
import { commentLines, oneLine } from './format';

const GENERAL_WARNING =
  'Not captured, so not scripted: partitioning, compression, filegroups, index options, masking, sparse columns, check-constraint trust and similar settings.';

const ROWSTORE = new Set(['CLUSTERED', 'NONCLUSTERED']);
const CHARACTER_TYPE = /^(n?(var)?char(\(.*)?|n?text|sysname)$/i;
const FK_ACTION: Record<string, string> = { NO_ACTION: '', CASCADE: 'CASCADE', SET_NULL: 'SET NULL', SET_DEFAULT: 'SET DEFAULT' };

/** [name], with ] doubled. */
function quote(name: string): string {
  return `[${name.replace(/]/g, ']]')}]`;
}

/** One token each: string, quoted identifier, bracketed identifier, comment, parenthesis. Only for matchAll, which leaves lastIndex alone. */
const TOKEN = /'(?:[^']|'')*'|"(?:[^"]|"")*"|\[(?:[^\]]|\]\])*\]|--[^\r\n]*|\/\*[\s\S]*?\*\/|[()]/g;

const blank = (s: string | null | undefined): boolean => !s?.trim();

/** SQL Server stores expressions as "(...)"; adds the parentheses only when one pair does not already enclose it all. */
function parenthesized(expr: string): string {
  const t = expr.trim();
  let depth = 0;
  for (const m of t.matchAll(TOKEN)) {
    if (m[0] === '(') depth++;
    else if (m[0] === ')' && --depth === 0) return t.startsWith('(') && m.index === t.length - 1 ? t : `(${t})`;
  }
  return `(${t})`;
}

/** Whether an expression names the column, as [name] or "name"; text in strings, comments and longer names does not count. */
function usesColumn(expr: string, name: string): boolean {
  const forms = [quote(name), `"${name.replace(/"/g, '""')}"`].map((s) => s.toLowerCase());
  return [...expr.matchAll(TOKEN)].some((m) => forms.includes(m[0].toLowerCase()));
}

/**
 * CREATE TABLE script from cached catalog metadata. What the cache cannot express is left out and listed in
 * `warnings`, which are also comments at the top of the script.
 */
export function generateCreateTable(d: ObjectDetailView): { sql: string; warnings: string[] } {
  if (d.kind !== 'table') return { sql: '', warnings: ['Only tables have a CREATE TABLE script.'] };
  const t = d.details as unknown as Partial<TableDetails>;
  const table = `${quote(d.schema)}.${quote(d.name)}`;
  const indexes = t.indexes ?? [];
  const warnings: string[] = [];
  const warn = (w: string) => void warnings.push(oneLine(w));

  if (t.temporalType && t.temporalType !== 'NON_TEMPORAL_TABLE')
    warn(`This is a temporal table (${t.temporalType}); PERIOD FOR SYSTEM_TIME, GENERATED ALWAYS and SYSTEM_VERSIONING are not scripted, so this creates an ordinary table.`);
  if (t.isMemoryOptimized) warn('This is a memory-optimized table; MEMORY_OPTIMIZED and DURABILITY are not scripted, so this creates a disk-based table.');

  /* ---- columns */

  const omitted: string[] = [];
  /** The first omitted column that a constraint or index needs. */
  const missingColumn = (names: string[], expr?: string | null): string | undefined =>
    omitted.find((o) => names.includes(o) || usesColumn(expr ?? '', o));

  function columnType(c: ColumnInfo): string {
    const dot = c.type.indexOf('.');
    if (dot < 0) return c.type;
    if (c.type.indexOf('.', dot + 1) >= 0) warn(`Type ${c.type} of column ${quote(c.name)} has more than one dot; the part before the first dot is taken as the schema.`);
    return `${quote(c.type.slice(0, dot))}.${quote(c.type.slice(dot + 1))}`;
  }

  function column(c: ColumnInfo): string | null {
    const name = quote(c.name);
    if (c.isComputed) {
      if (blank(c.computedDefinition)) {
        warn(`Computed column ${name} is omitted: its expression is not available.`);
        return null;
      }
      return `${name} AS ${parenthesized(c.computedDefinition!)}${c.isPersisted ? ` PERSISTED${c.nullable ? '' : ' NOT NULL'}` : ''}`;
    }
    // the extractor turns an unreadable type into the text 'null'
    if (blank(c.type) || c.type === 'null') {
      warn(`Column ${name} is omitted: its type is not available.`);
      return null;
    }
    if (/^vector$/i.test(c.type)) warn(`The dimensions of vector column ${name} are not captured; add them before running the script.`);
    const parts = [name, columnType(c)];
    if (!blank(c.collation)) {
      if (CHARACTER_TYPE.test(c.type)) parts.push(`COLLATE ${c.collation}`);
      // SQL Server rejects COLLATE on an alias type (Msg 452)
      else if (c.type.includes('.')) warn(`Collation ${c.collation} of column ${name} is not scripted: COLLATE is not allowed on the alias type ${c.type}, so the column gets the default collation of the database.`);
    }
    if (c.isIdentity) {
      if (blank(c.identitySeed) || blank(c.identityIncrement)) warn(`The identity seed or increment of column ${name} is not available; 1 is used.`);
      parts.push(`IDENTITY(${c.identitySeed || 1}, ${c.identityIncrement || 1})`);
    }
    parts.push(c.nullable ? 'NULL' : 'NOT NULL');
    if (!blank(c.defaultDefinition)) parts.push(`${c.defaultName ? `CONSTRAINT ${quote(c.defaultName)} ` : ''}DEFAULT ${c.defaultDefinition}`);
    else if (c.defaultName || typeof c.defaultDefinition === 'string')
      warn(`The default constraint${c.defaultName ? ` ${quote(c.defaultName)}` : ''} of column ${name} is omitted: its text is not available.`);
    return parts.join(' ');
  }

  const tableItems: string[] = [];
  for (const c of t.columns ?? []) {
    const sql = column(c);
    if (sql === null) omitted.push(c.name);
    else tableItems.push(sql);
  }

  /* ---- keys and indexes */

  const statements: string[] = [];
  const disable: string[] = [];
  const filterUnknown: string[] = [];
  const keyList = (i: IndexInfo) => i.keyColumns.map((k) => `${quote(k.name)} ${k.descending ? 'DESC' : 'ASC'}`).join(', ');

  if (t.primaryKey && !indexes.some((i) => i.isPrimaryKey)) warn(`Primary key ${quote(t.primaryKey.name)} is omitted: its index is not in the cached metadata.`);
  for (const i of indexes) {
    const what = `${i.isPrimaryKey ? 'Primary key' : i.isUniqueConstraint ? 'Unique constraint' : 'Index'} ${quote(i.name)}`;
    const included = i.includedColumns ?? [];
    const missing = missingColumn([...(i.keyColumns ?? []).map((k) => k.name), ...included], i.filter);
    if (!ROWSTORE.has(i.type)) {
      warn(`${what} is omitted: ${i.type} indexes are not supported by this generator.`);
      continue;
    }
    if (!i.keyColumns?.length || missing !== undefined) {
      warn(`${what} is omitted: ${missing === undefined ? 'its key columns are not available' : `it uses the omitted column ${quote(missing)}`}.`);
      continue;
    }
    if (i.hasFilter && blank(i.filter)) {
      warn(`${what} is omitted: it is a filtered index and its predicate is not available.`);
      continue;
    }
    if (i.isPrimaryKey || i.isUniqueConstraint) {
      tableItems.push(`CONSTRAINT ${quote(i.name)} ${i.isPrimaryKey ? 'PRIMARY KEY' : 'UNIQUE'} ${i.type} (${keyList(i)})`);
    } else {
      const include = included.length ? ` INCLUDE (${included.map(quote).join(', ')})` : '';
      if (i.hasFilter === undefined && blank(i.filter) && i.type === 'NONCLUSTERED') filterUnknown.push(quote(i.name));
      const where = blank(i.filter) ? '' : ` WHERE ${i.filter}`;
      statements.push(`CREATE ${i.isUnique ? 'UNIQUE ' : ''}${i.type} INDEX ${quote(i.name)} ON ${table} (${keyList(i)})${include}${where};`);
    }
    // clustered last: once it is disabled the table cannot be altered any more
    if (i.isDisabled) disable[i.type === 'CLUSTERED' ? 'push' : 'unshift'](`ALTER INDEX ${quote(i.name)} ON ${table} DISABLE;`);
  }

  if (filterUnknown.length)
    warn(`Scripted without a filter, but the cached metadata is too old to tell whether they have one: ${filterUnknown.join(', ')}. Run a full refresh to be sure.`);

  /* ---- check constraints and foreign keys */

  const addConstraint = (name: string, body: string, noCheck: boolean, isDisabled: boolean) => {
    statements.push(`ALTER TABLE ${table}${noCheck ? ' WITH NOCHECK' : ''} ADD CONSTRAINT ${quote(name)} ${body};`);
    if (isDisabled) statements.push(`ALTER TABLE ${table} NOCHECK CONSTRAINT ${quote(name)};`);
  };
  for (const c of t.checkConstraints ?? []) {
    const missing = missingColumn([], c.definition);
    if (blank(c.definition)) warn(`Check constraint ${quote(c.name)} is omitted: its text is not available.`);
    else if (missing !== undefined) warn(`Check constraint ${quote(c.name)} is omitted: it uses the omitted column ${quote(missing)}.`);
    else addConstraint(c.name, `CHECK ${parenthesized(c.definition)}`, c.isDisabled, c.isDisabled);
  }
  for (const f of t.foreignKeys ?? []) {
    const missing = missingColumn((f.columns ?? []).map((c) => c.from));
    if (!f.columns?.length || missing !== undefined) {
      warn(`Foreign key ${quote(f.name)} is omitted: ${missing === undefined ? 'its columns are not available' : `it uses the omitted column ${quote(missing)}`}.`);
      continue;
    }
    const action = (event: string, value: string) => {
      const sql = FK_ACTION[value || 'NO_ACTION'];
      if (sql === undefined) warn(`Foreign key ${quote(f.name)}: ${event} action ${value} is not known and is omitted.`);
      return sql ? ` ON ${event} ${sql}` : '';
    };
    const body =
      `FOREIGN KEY (${f.columns.map((c) => quote(c.from)).join(', ')}) REFERENCES ${quote(f.references.schema)}.${quote(f.references.name)} (${f.columns.map((c) => quote(c.to)).join(', ')})` +
      action('DELETE', f.onDelete) +
      action('UPDATE', f.onUpdate);
    addConstraint(f.name, body, f.isNotTrusted || f.isDisabled, f.isDisabled);
  }

  /* ---- script */

  const scriptable = (t.columns?.length ?? 0) > omitted.length;
  if (!scriptable) warn('No CREATE TABLE statement: the cached metadata has no usable columns.');
  warnings.push(GENERAL_WARNING);
  const header = [`Generated by db-audit from cached metadata at ${d.fetchedAt ?? '(unknown time)'}. This is not the original script.`, ...warnings].flatMap(commentLines);
  // sqlcmd connects with QUOTED_IDENTIFIER OFF, which fails for filtered and computed-column indexes
  const batches = scriptable ? ['SET ANSI_NULLS ON', 'SET QUOTED_IDENTIFIER ON', `CREATE TABLE ${table} (\n    ${tableItems.join(',\n    ')}\n);`, ...statements, ...disable] : [];
  return { sql: `${[...header, ...batches.map((b) => `${b}\nGO`)].join('\n')}\n`, warnings };
}
