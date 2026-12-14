import type {
  ColumnInfo,
  Dependency,
  FunctionDetails,
  IndexInfo,
  ModuleSettings,
  ObjectDetailView,
  OutlineNode,
  ParameterInfo,
  TableDetails,
  TriggerDetails,
  UsageEdge,
  ViewDetails,
} from '../../api/types';
import { DATABASE_SCOPE_SCHEMA, displayOps, KIND_META, objectNodeId, opLabel, RELATION_LABEL } from '../kinds';
import { aiBlocks } from './ai';
import { generateCreateTable } from './createTable';
import type { Block, CopyContext, CopyDocument, CopySection, Section } from './format';

/** Every possible object section, in page order. */
export const OBJECT_SECTION_CATALOG: CopySection[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'settings', label: 'Module settings' },
  { id: 'parameters', label: 'Parameters' },
  { id: 'columns', label: 'Columns' },
  { id: 'returnColumns', label: 'Returned columns' },
  { id: 'code', label: 'Code' },
  { id: 'create-table', label: 'CREATE TABLE script (generated)' },
  { id: 'indexes', label: 'Indexes' },
  { id: 'foreignKeys', label: 'Foreign keys' },
  { id: 'referencedByForeignKeys', label: 'Referenced by foreign keys' },
  { id: 'checkConstraints', label: 'Check constraints' },
  { id: 'outline', label: 'Outline' },
  { id: 'uses', label: 'Uses' },
  { id: 'usedBy', label: 'Used by' },
  { id: 'jobsUsing', label: 'Jobs using this object' },
  { id: 'analyzerNotes', label: 'Analyzer notes' },
  { id: 'ai', label: 'AI explanation' },
];

/** The kind-specific details as the cache may really hold them: any field can be missing or null. */
type AllDetails = Omit<TableDetails, 'kind'> & Omit<ViewDetails, 'kind'> & Omit<FunctionDetails, 'kind'> & Omit<TriggerDetails, 'kind'>;
type AnyDetails = { [K in keyof AllDetails]?: AllDetails[K] | null };

/** Same as refLabel in components/ObjectChip.tsx (not imported: JSX). */
export function objectLabel(o: { schema: string; name: string }): string {
  return o.schema === DATABASE_SCOPE_SCHEMA ? o.name : `${o.schema}.${o.name}`;
}

const yesNo = (v: boolean) => (v ? 'yes' : 'no');
const joined = (parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(', ');

/** Same reasons as definitionMessage in pages/ObjectDetailRoute.tsx (not imported: JSX). */
function definitionReason(d: ObjectDetailView): string {
  const st = (d.details as AnyDetails | null)?.definitionStatus;
  if (st === 'encrypted' || d.isEncrypted) return 'This module is WITH ENCRYPTION; its definition cannot be read or analyzed.';
  if (st === 'no-permission') return 'The definition is not visible to this login. GRANT VIEW DEFINITION to read it.';
  if (st === 'clr') return 'This is a CLR module; it has no T-SQL definition.';
  return 'No definition cached for this object. Try refreshing it.';
}

/* ------------------------------------------------------------------ section content */

const FUNCTION_TYPE: Record<string, string> = {
  scalar: 'scalar function',
  'inline-tvf': 'inline table-valued function',
  'multi-tvf': 'multi-statement table-valued function',
};

function overview(d: ObjectDetailView, det: AnyDetails, ctx?: CopyContext): Block[] {
  const items: Array<[string, string]> = [
    ['Name', objectLabel(d)],
    ['Kind', d.typeCode === 'DDLTR' ? 'DDL trigger' : KIND_META[d.kind].label],
  ];
  const add = (label: string, value: string | number | null | undefined) => {
    if (value !== null && value !== undefined && value !== '') items.push([label, String(value)]);
  };
  add('Connection', ctx?.connectionLabel);
  add('Created', d.createDate);
  add('Modified', d.modifyDate);
  add('Fetched', d.fetchedAt);
  if (d.isEncrypted) add('Encrypted', 'yes');
  if (d.kind === 'table') {
    const source = det.rowCountSource === 'dm_db_partition_stats' ? ' (exact, dm_db_partition_stats)' : det.rowCountSource ? ' (approx., sys.partitions)' : '';
    const rows = det.rowCount ?? d.rowCount;
    if (rows !== null && rows !== undefined) add('Rows', `${rows}${source}`);
    if (det.reservedKb !== null && det.reservedKb !== undefined) add('Reserved size', `${det.reservedKb} KB`);
    if (det.temporalType !== 'NON_TEMPORAL_TABLE') add('Temporal type', det.temporalType);
    if (det.isMemoryOptimized) add('Memory-optimized', 'yes');
  }
  if (d.kind === 'function') {
    if (det.functionType) add('Function type', FUNCTION_TYPE[det.functionType] ?? det.functionType);
    add('Returns', det.returnType);
  }
  if (d.kind === 'trigger') {
    if (det.triggerType) add('Trigger type', det.triggerType === 'ddl-database' ? 'database DDL trigger' : `DML trigger, ${det.isInsteadOf ? 'INSTEAD OF' : 'AFTER'}`);
    if (det.parent) add('Parent', `${det.parent.schema}.${det.parent.name} (${det.parent.kind})`);
    add('Events', det.events?.join(', '));
    if (typeof det.isDisabled === 'boolean') add('Disabled', yesNo(det.isDisabled));
  }
  if (det.isClr) add('CLR', 'yes');
  return [{ type: 'facts', items }];
}

function settings(m: ModuleSettings | null | undefined): Block[] {
  // CLR modules have no sys.sql_modules row: every flag is null and executeAs says nothing
  if (!m || (typeof m.usesAnsiNulls !== 'boolean' && typeof m.usesQuotedIdentifier !== 'boolean' && typeof m.isSchemaBound !== 'boolean' && !m.executeAs)) return [];
  const facts: Array<[string, string]> = [];
  if (typeof m.isSchemaBound === 'boolean') facts.push(['Schema bound', yesNo(m.isSchemaBound)]);
  facts.push(['Execute as', m.executeAs ?? 'CALLER']);
  const options: Array<[string, boolean]> = [];
  if (typeof m.usesAnsiNulls === 'boolean') options.push(['ANSI_NULLS', m.usesAnsiNulls]);
  if (typeof m.usesQuotedIdentifier === 'boolean') options.push(['QUOTED_IDENTIFIER', m.usesQuotedIdentifier]);
  return [{ type: 'facts', items: facts, options }];
}

function table(head: string[], rows: string[][]): Block[] {
  return rows.length ? [{ type: 'table', head, rows }] : [];
}

function parameters(d: ObjectDetailView, params: ParameterInfo[]): Block[] {
  const parsed = new Map((d.analysis?.header?.parameters ?? []).map((p) => [p.name.toLowerCase(), p.default]));
  return table(
    ['#', 'Parameter', 'Type', 'Default', 'Notes'],
    params.map((p) => [
      String(p.ordinal),
      p.name,
      p.type,
      p.default ?? parsed.get(p.name.toLowerCase()) ?? '',
      joined([p.isOutput && 'OUTPUT', p.isReadOnly && 'READONLY', p.isTableType && 'table type']),
    ]),
  );
}

function columns(cols: ColumnInfo[], det: AnyDetails): Block[] {
  const pk = new Set(det.primaryKey?.columns ?? []);
  const fk = new Set((det.foreignKeys ?? []).flatMap((f) => (f.columns ?? []).map((c) => c.from)));
  return table(
    ['#', 'Column', 'Type', 'Nullable', 'Default / computed', 'Default name', 'Collation', 'Notes'],
    cols.map((c) => [
      String(c.ordinal),
      c.name,
      c.type,
      c.nullable ? 'null' : 'not null',
      (c.isComputed ? c.computedDefinition : c.defaultDefinition) ?? '',
      c.defaultName ?? '',
      c.collation ?? '',
      joined([
        pk.has(c.name) && 'PK',
        fk.has(c.name) && 'FK',
        c.isIdentity && `identity(${c.identitySeed ?? '?'}, ${c.identityIncrement ?? '?'})`,
        c.isComputed && (c.isPersisted ? 'computed, persisted' : 'computed'),
      ]),
    ]),
  );
}

function indexes(list: IndexInfo[]): Block[] {
  return table(
    ['Index', 'Type', 'Key columns', 'Included columns', 'Filter', 'Notes'],
    list.map((i) => [
      i.name,
      i.type,
      (i.keyColumns ?? []).map((k) => `${k.name}${k.descending ? ' DESC' : ''}`).join(', '),
      (i.includedColumns ?? []).join(', '),
      i.filter ?? (i.hasFilter ? '(not available)' : ''),
      joined([i.isPrimaryKey && 'primary key', i.isUniqueConstraint && 'unique constraint', i.isUnique && !i.isPrimaryKey && !i.isUniqueConstraint && 'unique', i.isDisabled && 'disabled']),
    ]),
  );
}

function outline(nodes: OutlineNode[]): Block[] {
  const items: Array<{ text: string; depth: number }> = [];
  const walk = (list: OutlineNode[], depth: number) => {
    for (const n of list) {
      const lines = n.startLine === n.endLine ? `L${n.startLine}` : `L${n.startLine}-${n.endLine}`;
      items.push({ depth, text: `${lines} ${n.kind}: ${n.summary || n.text}` });
      walk(n.children ?? [], depth + 1);
    }
  };
  walk(nodes, 0);
  return items.length ? [{ type: 'list', items }] : [];
}

/* Same fallback as depToUsage / usesOf / usedByOf in components/Usage.tsx (not imported: JSX). */
function depToUsage(d: Dependency, direction: 'in' | 'out'): UsageEdge {
  const other = direction === 'out' ? d.to : { ...d.from, server: null, database: null };
  const relation: UsageEdge['relation'] = d.isUpdated ? 'writes' : d.isSelected ? 'reads' : other.kind === 'procedure' ? 'calls' : 'references';
  const label = [other.server, other.database, other.schema, other.name].filter(Boolean).join('.');
  const local = other.kind !== 'external' && other.kind !== 'unknown' && other.schema;
  return {
    nodeId: local ? objectNodeId(other.kind, other.schema, other.name) : `${other.kind}:${label}`,
    kind: other.kind,
    label,
    relation,
    ops: [],
    origin: ['server'],
    direction,
  };
}

const RELATION_ORDER: Array<UsageEdge['relation']> = ['writes', 'reads', 'calls', 'references', 'trigger-on', 'fk', 'has-step'];

function usage(d: ObjectDetailView, edges: UsageEdge[]): Block[] {
  return table(
    ['Relation', 'Object', 'Kind', 'Operations', 'Found by'],
    edges
      // the foreign keys of a table have their own sections
      .filter((e) => d.kind !== 'table' || e.relation !== 'fk')
      .sort((a, b) => RELATION_ORDER.indexOf(a.relation) - RELATION_ORDER.indexOf(b.relation) || a.label.localeCompare(b.label))
      .map((e) => [
        RELATION_LABEL[e.relation] ?? e.relation,
        e.label,
        KIND_META[e.kind]?.label ?? e.kind,
        displayOps(e.ops ?? []).map(opLabel).join(', '),
        (e.origin ?? []).map((o) => (o === 'static' ? 'static analysis' : 'server dependencies')).join(', '),
      ]),
  );
}

/* ------------------------------------------------------------------ object -> sections */

export function objectDocument(d: ObjectDetailView, ctx?: CopyContext): CopyDocument {
  const det = (d.details ?? {}) as AnyDetails;
  const isTable = d.kind === 'table';
  const reason = isTable || d.definition ? undefined : definitionReason(d);
  const blocks: Record<string, Block[]> = {
    overview: overview(d, det, ctx),
    settings: settings(det.module),
    parameters: parameters(d, det.parameters ?? []),
    columns: columns(det.columns ?? [], det),
    returnColumns: columns(det.returnColumns ?? [], {}),
    code: isTable ? [] : [reason === undefined ? { type: 'code', text: d.definition!, mode: 'module' } : { type: 'text', text: reason }],
    'create-table': isTable && det.columns?.length ? [{ type: 'code', text: generateCreateTable(d).sql, mode: 'script' }] : [],
    indexes: indexes(det.indexes ?? []),
    foreignKeys: table(
      ['Foreign key', 'Columns', 'References', 'On delete', 'On update', 'Notes'],
      (det.foreignKeys ?? []).map((f) => [
        f.name,
        (f.columns ?? []).map((c) => c.from).join(', '),
        `${f.references.schema}.${f.references.name} (${(f.columns ?? []).map((c) => c.to).join(', ')})`,
        (f.onDelete ?? '').replace(/_/g, ' '),
        (f.onUpdate ?? '').replace(/_/g, ' '),
        joined([f.isNotTrusted && 'not trusted', f.isDisabled && 'disabled']),
      ]),
    ),
    referencedByForeignKeys: table(
      ['Foreign key', 'From', 'References columns'],
      (det.referencedByForeignKeys ?? []).map((f) => [
        f.name,
        `${f.from.schema}.${f.from.name} (${(f.columns ?? []).map((c) => c.from).join(', ')})`,
        (f.columns ?? []).map((c) => c.to).join(', '),
      ]),
    ),
    checkConstraints: table(
      ['Constraint', 'Column', 'Definition', 'Notes'],
      (det.checkConstraints ?? []).map((c) => [c.name, c.column ?? '', c.definition || '(text not available)', c.isDisabled ? 'disabled' : '']),
    ),
    outline: outline(d.analysis?.outline ?? []),
    uses: usage(d, d.uses ?? (d.references ?? []).map((r) => depToUsage(r, 'out'))),
    usedBy: usage(d, d.usedBy ?? (d.referencedBy ?? []).map((r) => depToUsage(r, 'in'))),
    jobsUsing: table(
      ['Job', 'Step', 'Source', 'Found by'],
      (d.jobsUsing ?? []).map((j) => [j.jobName, String(j.stepId), j.source === 'agent' ? 'Agent' : j.source === 'elastic' ? 'Elastic' : '', j.via ?? '']),
    ),
    analyzerNotes: d.analysis?.warnings?.length
      ? [{ type: 'list', items: d.analysis.warnings.map((w) => ({ text: `${w.line ? `L${w.line}: ` : ''}${w.message}` })) }]
      : [],
    ai: aiBlocks(d.ai),
  };
  const sections = OBJECT_SECTION_CATALOG.flatMap((s): Section[] => {
    const b = blocks[s.id];
    if (!b.length) return [];
    return [{ ...s, ...(s.id === 'code' && reason !== undefined ? { note: reason } : {}), blocks: b }];
  });
  return { title: objectLabel(d), sections };
}
