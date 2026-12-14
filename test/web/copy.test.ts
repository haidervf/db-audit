/**
 * Copy library (web/src/lib/copy): sections, Markdown and SQL rendering, CREATE TABLE generation.
 * Synthetic details only; nothing here comes from a real database.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeModule } from '../../server/analyze/tsql/index';
import type { ColumnInfo, ForeignKeyInfo, IndexInfo, JobDetailView, JobStepView, ObjectDetailView, ObjectKind } from '../../web/src/api/types';
import { generateCreateTable, jobSections, OBJECT_SECTION_CATALOG, objectSections, renderJob, renderObject, renderObjects, sliceLines, unionSections } from '../../web/src/lib/copy/index';

/* ------------------------------------------------------------------ builders */

function object(kind: ObjectKind, name: string, extra: Partial<ObjectDetailView> = {}): ObjectDetailView {
  return {
    kind,
    schema: 'dbo',
    name,
    createDate: '2024-01-02T03:04:05.000Z',
    modifyDate: '2024-02-03T04:05:06.000Z',
    hasDefinition: extra.definition != null,
    isEncrypted: false,
    referencesCount: 0,
    referencedByCount: 0,
    definition: null,
    details: {},
    references: [],
    referencedBy: [],
    jobsUsing: [],
    uses: [],
    usedBy: [],
    analysis: null,
    ai: null,
    fetchedAt: '2024-03-04T05:06:07.000Z',
    ...extra,
  };
}

const MODULE = { usesAnsiNulls: true, usesQuotedIdentifier: false, isSchemaBound: false, executeAs: null };

/** A module object with a real analysis of its definition. */
function moduleObject(kind: ObjectKind, name: string, definition: string, details: Record<string, unknown> = {}, extra: Partial<ObjectDetailView> = {}): ObjectDetailView {
  return object(kind, name, {
    definition,
    details: { kind, module: MODULE, definitionStatus: 'ok', ...details },
    analysis: { ...analyzeModule(definition), resolved: {}, analyzedAt: '', definitionSha256: '' },
    ...extra,
  });
}

function column(name: string, type: string, extra: Partial<ColumnInfo> = {}): ColumnInfo {
  return {
    ordinal: 1,
    name,
    type,
    nullable: false,
    isIdentity: false,
    identitySeed: null,
    identityIncrement: null,
    isComputed: false,
    computedDefinition: null,
    isPersisted: false,
    defaultName: null,
    defaultDefinition: null,
    collation: null,
    ...extra,
  };
}

function index(name: string, keys: string[], extra: Partial<IndexInfo> = {}): IndexInfo {
  return {
    name,
    type: 'NONCLUSTERED',
    isUnique: false,
    isPrimaryKey: false,
    isUniqueConstraint: false,
    keyColumns: keys.map((k) => ({ name: k.replace(/ DESC$/, ''), descending: k.endsWith(' DESC') })),
    includedColumns: [],
    hasFilter: !!extra.filter,
    filter: null,
    isDisabled: false,
    ...extra,
  };
}

function foreignKey(name: string, from: string, table: string, to: string, extra: Partial<ForeignKeyInfo> = {}): ForeignKeyInfo {
  return {
    name,
    columns: [{ from, to }],
    references: { schema: 'dbo', name: table },
    onDelete: 'NO_ACTION',
    onUpdate: 'NO_ACTION',
    isDisabled: false,
    isNotTrusted: false,
    ...extra,
  };
}

function table(name: string, details: Record<string, unknown>, extra: Partial<ObjectDetailView> = {}): ObjectDetailView {
  return object('table', name, {
    details: { kind: 'table', columns: [column('Id', 'int')], primaryKey: null, foreignKeys: [], indexes: [], checkConstraints: [], rowCount: 12, rowCountSource: 'sys.partitions', reservedKb: null, temporalType: 'NON_TEMPORAL_TABLE', isMemoryOptimized: false, ...details },
    ...extra,
  });
}

const AI = {
  model: 'test-model',
  effort: 'low',
  promptVersion: '1',
  createdAt: '2024-05-06T07:08:09.000Z',
  definitionSha256: 'x',
  stale: false,
  usage: null,
  content: {
    summary: 'Does `things`.\n# not a heading',
    purpose: 'Testing',
    steps: [{ lines: '1-2', title: 'Start', explanation: 'begins' }],
    dataAccess: [{ object: 'dbo.T', access: 'read', why: 'lookup' }],
    calls: [],
    risks: ['NOLOCK'],
    notes: [],
  },
};

function jobStep(stepId: number, name: string, subsystem: string, command: string, extra: Partial<JobStepView> = {}): JobStepView {
  return {
    stepId,
    name,
    commandType: subsystem,
    commandSource: 'Inline',
    command,
    credentialName: null,
    targetGroupName: null,
    targetMembers: [],
    retryAttempts: 2,
    stepTimeoutSeconds: null,
    maxParallelism: null,
    targetsThisDb: true,
    analysis: null,
    subsystem,
    databaseName: 'DemoDb',
    onSuccess: 'Go to next step',
    onFail: 'Quit reporting failure',
    retryIntervalMinutes: 5,
    outputFileName: null,
    analyzable: subsystem === 'TSQL',
    ...extra,
  };
}

function job(extra: Partial<JobDetailView> = {}): JobDetailView {
  return {
    jobId: 'JOB-1',
    source: 'agent',
    category: 'Maintenance',
    owner: 'OWNER_LOGIN',
    lastRunOutcome: 'Succeeded',
    nextRun: '2024-06-01T00:00:00.000Z',
    name: 'Nightly',
    description: 'Runs nightly',
    enabled: true,
    version: 3,
    scheduleText: 'Daily',
    stepCount: 2,
    targetsThisDb: true,
    lastExecution: null,
    schedule: { intervalType: null, intervalCount: null, startTime: null, endTime: null },
    schedules: [{ name: 'Every night', enabled: true, text: 'Daily at 01:00', nextRun: null }],
    steps: [
      jobStep(1, 'Load', 'TSQL', 'EXEC dbo.usp_Load;'),
      jobStep(2, 'Copy files', 'CmdExec', 'copy a b\r\nGO\rDROP TABLE x\n*/ del c', { credentialName: 'CRED_NAME', outputFileName: 'C:\\out.txt' }),
    ],
    executions: [
      {
        jobExecutionId: '1',
        jobName: 'Nightly',
        stepId: null,
        stepName: '(Job outcome)',
        lifecycle: 'Succeeded',
        isActive: false,
        createTime: null,
        startTime: '2024-05-31T01:00:00.000Z',
        endTime: '2024-05-31T01:00:09.000Z',
        lastMessage: 'line one\r\nline | two',
        targetServerName: 'SERVER_NAME',
        targetDatabaseName: null,
        currentAttempts: 0,
        runStatus: 'Succeeded',
        durationSeconds: 9,
      },
    ],
    ai: null,
    ...extra,
  };
}

/** Lines of a SQL script that are not a comment, GO or SET: the only code that would run. */
function runnable(sql: string): string[] {
  return sql.split(/\r\n|\n|\r/).filter((l) => !l.startsWith('-- ') && l !== 'GO' && !/^SET (ANSI_NULLS|QUOTED_IDENTIFIER) (ON|OFF)$/.test(l));
}

/* ------------------------------------------------------------------ objects */

const ids = (d: Parameters<typeof objectSections>[0]) => objectSections(d).map((s) => s.id);
const ALL = OBJECT_SECTION_CATALOG.map((s) => s.id);

const PROC_SQL = 'CREATE PROCEDURE dbo.usp_Load @Id int = 5, @Out int OUTPUT AS\r\nBEGIN\r\n  IF @Id > 0\r\n    SELECT * FROM dbo.Orders;\r\nEND -- done';
const param = (ordinal: number, name: string, isOutput = false) => ({ ordinal, name, type: 'int', isOutput, isReadOnly: false, isTableType: false, default: null });
const proc = moduleObject('procedure', 'usp_Load', PROC_SQL, { parameters: [param(1, '@Id'), param(2, '@Out', true)] }, {
  jobsUsing: [{ jobId: 'J', jobName: 'Nightly', stepId: 1, source: 'agent', via: 'analysis' }],
  uses: [{ nodeId: 'table:dbo.Orders', kind: 'table', label: 'dbo.Orders', relation: 'reads', ops: ['select'], origin: ['static'], direction: 'out' }],
});
const orders = table(
  'Orders',
  {
    columns: [column('Id', 'int', { isIdentity: true, identitySeed: '1', identityIncrement: '1' }), column('a|b\\c\nd', 'varchar(5)', { ordinal: 2, nullable: true })],
    primaryKey: { name: 'PK_Orders', columns: ['Id'] },
    indexes: [index('PK_Orders', ['Id'], { type: 'CLUSTERED', isPrimaryKey: true, isUnique: true }), index('IX_F', ['Id DESC'], { includedColumns: ['Total'], filter: '([Total]>(0))' })],
    foreignKeys: [foreignKey('FK_C', 'CustomerId', 'Customers', 'Id', { onDelete: 'SET_NULL', isNotTrusted: true })],
    referencedByForeignKeys: [{ name: 'FK_L', from: { schema: 'dbo', name: 'Lines' }, columns: [{ from: 'OrderId', to: 'Id' }] }],
    checkConstraints: [{ name: 'CK', column: null, definition: '([Id]>(0))', isDisabled: true }],
    reservedKb: 72,
  },
  { usedBy: [
    { nodeId: 'table:dbo.Lines', kind: 'table', label: 'dbo.Lines', relation: 'fk', ops: [], origin: ['server'], direction: 'in' },
    { nodeId: 'procedure:dbo.usp_Load', kind: 'procedure', label: 'dbo.usp_Load', relation: 'reads', ops: ['SELECT'], origin: ['static'], direction: 'in' },
  ] },
);

describe('copy: sections per kind', () => {
  it('lists only sections with content, in page order', () => {
    assert.deepEqual(ids(proc), ['overview', 'settings', 'parameters', 'code', 'outline', 'uses', 'jobsUsing']);
    assert.deepEqual(ids(orders), ['overview', 'columns', 'create-table', 'indexes', 'foreignKeys', 'referencedByForeignKeys', 'checkConstraints', 'usedBy']);
    const view = moduleObject('view', 'vOrders', 'CREATE VIEW dbo.vOrders AS SELECT 1 AS x', { columns: [column('x', 'int')], indexes: [index('IX_V', ['x'])] });
    assert.deepEqual(ids(view), ['overview', 'settings', 'columns', 'code', 'indexes', 'outline']);
    const fn = moduleObject('function', 'fnList', 'CREATE FUNCTION dbo.fnList() RETURNS TABLE AS RETURN SELECT 1 AS x', { functionType: 'inline-tvf', returnType: 'TABLE', parameters: [], returnColumns: [column('x', 'int')] });
    assert.ok(ids(fn).includes('returnColumns') && !ids(fn).includes('columns') && !ids(fn).includes('parameters'));
    assert.match(renderObject(fn, ['overview'], 'markdown'), /inline table-valued function[\s\S]*\*\*Returns:\*\* TABLE/);
  });

  it('every listed section is in the catalog, in the same order and with the same label', () => {
    for (const d of [proc, orders]) {
      const listed = objectSections(d);
      assert.deepEqual(listed, OBJECT_SECTION_CATALOG.filter((s) => listed.some((l) => l.id === s.id)));
    }
  });

  it('tolerates details without any field', () => {
    for (const kind of ['procedure', 'table', 'view', 'function', 'trigger'] as const) {
      for (const details of [{}, { columns: null, parameters: null, indexes: null, module: null, events: null, foreignKeys: null }]) {
        const d = object(kind, 'x', { details, uses: undefined, usedBy: undefined });
        assert.deepEqual(ids(d), kind === 'table' ? ['overview'] : ['overview', 'code']);
        for (const f of ['markdown', 'sql'] as const) assert.ok(renderObject(d, ALL, f));
      }
    }
  });

  it('trigger facts: parent, events, instead-of, disabled; DDL triggers have no schema prefix', () => {
    const tr = moduleObject('trigger', 'trgX', 'CREATE TRIGGER dbo.trgX ON dbo.Orders INSTEAD OF INSERT AS RETURN', { triggerType: 'dml', parent: { kind: 'table', schema: 'dbo', name: 'Orders' }, events: ['INSERT'], isInsteadOf: true, isDisabled: true });
    const md = renderObject(tr, ['overview'], 'markdown');
    for (const s of ['DML trigger, INSTEAD OF', 'dbo.Orders (table)', '**Events:** INSERT', '**Disabled:** yes']) assert.ok(md.includes(s), md);
    const ddl = moduleObject('trigger', 'trgDdl', 'CREATE TRIGGER trgDdl ON DATABASE FOR DROP_TABLE AS RETURN', { triggerType: 'ddl-database', parent: null, events: ['DROP_TABLE'] }, { schema: '(database)', typeCode: 'DDLTR' });
    assert.match(renderObject(ddl, ['overview'], 'markdown'), /^# trgDdl\n[\s\S]*\*\*Kind:\*\* DDL trigger/);
  });

  it('parameter defaults come from the analysis header when details have none', () => {
    assert.match(renderObject(proc, ['parameters'], 'markdown'), /\| 1 \| @Id \| int \| 5 \|  \|\n\| 2 \| @Out \| int \|  \| OUTPUT \|/);
  });

  it('uses / usedBy fall back to server dependencies; AI shows only when cached and says when stale', () => {
    const dep = { from: { kind: 'procedure' as const, schema: 'dbo', name: 'p' }, to: { server: null, database: 'Other', schema: 'dbo', name: 'X', kind: 'external' as const, resolved: false }, isSelected: true, isUpdated: null, isAmbiguous: false, source: [] };
    const d = { ...proc, uses: undefined, usedBy: undefined, references: [dep], referencedBy: [dep], ai: { ...AI, stale: true } };
    assert.match(renderObject(d, ['uses'], 'markdown'), /\| Reads \| Other\.dbo\.X \| External \|/);
    assert.match(renderObject(d, ['usedBy'], 'markdown'), /\| Reads \| dbo\.p \| Procedure \|/);
    const ai = renderObject(d, ['ai'], 'markdown');
    assert.match(ai, /STALE/);
    assert.match(ai, /Does \\`things\\`\.<br># not a heading/);
    assert.doesNotMatch(renderObject({ ...d, ai: AI }, ['ai'], 'markdown'), /STALE/);
    assert.ok(!ids(proc).includes('ai'));
    assert.deepEqual(runnable(renderObject(d, ['ai'], 'sql')), []);
  });

  it('outline is indented and has line ranges', () => {
    assert.match(renderObject(proc, ['outline'], 'sql'), /-- - L2-5 BLOCK.*\n-- {3}- L3-4 IF.*\n-- {5}- L4 SELECT/);
  });
});

describe('copy: code', () => {
  it('a CRLF definition is copied unchanged as a whole; a line range ends without the line ending', () => {
    const crlf = 'CREATE PROCEDURE dbo.p\r\nAS\r\nBEGIN\r\n  SELECT 1;\r\nEND\r\n';
    for (const f of ['markdown', 'sql'] as const) assert.equal(renderObject({ ...proc, definition: crlf }, ['code'], f), crlf);
    assert.equal(sliceLines(crlf, 3, 4), 'BEGIN\r\n  SELECT 1;');
  });

  it('code only: the definition byte for byte in both formats', () => {
    for (const def of [PROC_SQL, 'CREATE VIEW v AS SELECT 1 -- ```\r\n\r\n', '\n\tcreate proc x as\rselect 1\n']) {
      const d = { ...proc, definition: def };
      assert.equal(renderObject(d, ['code'], 'markdown'), def);
      assert.equal(renderObject(d, new Set(['code']), 'sql'), def);
      assert.equal(renderObjects([d], ['code'], 'sql'), def);
    }
  });

  it('a null definition gives the reason, as section note and as output', () => {
    const cases: Array<[string, boolean, RegExp]> = [
      ['encrypted', true, /WITH ENCRYPTION/],
      ['no-permission', false, /VIEW DEFINITION/],
      ['clr', false, /CLR module/],
    ];
    for (const [definitionStatus, isEncrypted, re] of cases) {
      const d = object('procedure', 'p', { isEncrypted, details: { module: MODULE, definitionStatus } });
      assert.match(objectSections(d).find((s) => s.id === 'code')!.note!, re);
      for (const sel of [['code'], ALL]) {
        assert.match(renderObject(d, sel, 'markdown'), re);
        assert.doesNotMatch(renderObject(d, sel, 'markdown'), /```/);
        assert.match(renderObject(d, sel, 'sql'), re);
        assert.deepEqual(runnable(renderObject(d, sel, 'sql')), []);
      }
    }
  });

  it('Markdown fences are longer than any backtick run in the code', () => {
    const d = { ...proc, definition: "SELECT '````', '```'" };
    assert.ok(renderObject(d, ['overview', 'code'], 'markdown').endsWith("\n`````sql\nSELECT '````', '```'\n`````"));
  });

  it('SQL: SET options with GO before the code, GO after it only when something follows', () => {
    assert.equal(
      renderObject(proc, ['settings', 'code'], 'sql'),
      `-- dbo.usp_Load\n-- \n-- === Module settings ===\n-- Schema bound: no\n-- Execute as: CALLER\nSET ANSI_NULLS ON\nGO\nSET QUOTED_IDENTIFIER OFF\nGO\n-- \n-- === Code ===\nGO\n${PROC_SQL}`,
    );
    const more = renderObject(proc, ['code', 'uses'], 'sql');
    assert.ok(more.includes(`${PROC_SQL}\nGO\n-- \n-- === Uses ===`), more);
    assert.deepEqual(runnable(renderObject(proc, ALL, 'sql')), PROC_SQL.split('\r\n'));
  });
});

describe('copy: formats', () => {
  it('Markdown table cells escape pipes, backslashes and newlines', () => {
    assert.ok(renderObject(orders, ['columns'], 'markdown').includes('| 2 | a\\|b\\\\c<br>d | varchar(5) | null |'));
  });

  it('Markdown cannot turn SQL text into markup', () => {
    const d = table('T', { columns: [column('C', 'int', { isComputed: true, computedDefinition: '([dbo].[fn](1)*[a]*(2))' })] });
    assert.ok(renderObject(d, ['columns'], 'markdown').includes('([dbo].[fn\\](1)\\*[a]\\*(2))'));
  });

  it('index and foreign key details: filter, included columns, actions, state', () => {
    const md = renderObject(orders, ['indexes', 'foreignKeys', 'referencedByForeignKeys'], 'markdown');
    assert.ok(md.includes('| IX_F | NONCLUSTERED | Id DESC | Total | ([Total]>(0)) |  |'), md);
    assert.ok(md.includes('| FK_C | CustomerId | dbo.Customers (Id) | SET NULL | NO ACTION | not trusted |'), md);
    assert.ok(md.includes('| FK_L | dbo.Lines (OrderId) | Id |'), md);
    assert.doesNotMatch(renderObject(orders, ['usedBy'], 'markdown'), /Lines/);
  });

  it('SQL: no value gets out of a comment', () => {
    const evil = 'x\rDROP TABLE a\nDROP TABLE b\r\nDROP TABLE c */ DROP TABLE d /*';
    const d = table(evil, {
      columns: [column(evil, evil, { defaultName: evil })],
      indexes: [index(evil, [evil], { type: 'XML' })],
      checkConstraints: [{ name: evil, column: evil, definition: '', isDisabled: false }],
      foreignKeys: [foreignKey(evil, evil, evil, evil)],
    }, { schema: evil, ai: { ...AI, content: { ...AI.content, summary: evil, risks: [evil] } }, jobsUsing: [{ jobName: evil, stepId: 1 }], fetchedAt: evil });
    const sections = ids(d).filter((i) => i !== 'create-table');
    assert.ok(sections.length >= 7);
    assert.deepEqual(runnable(renderObject(d, sections, 'sql', { connectionLabel: evil })), []);
    const p = object('procedure', evil, { details: { definitionStatus: 'clr', parameters: [{ ...param(1, evil), type: evil }] }, analysis: { ...proc.analysis!, warnings: [{ line: 1, message: evil }] } });
    assert.deepEqual(runnable(renderObject(p, ALL, 'sql')), []);
  });

  it('dates are the stored ISO values; the connection label is in the overview only', () => {
    const ctx = { connectionLabel: 'Demo connection' };
    const md = renderObject(orders, ['overview'], 'markdown', ctx);
    for (const s of ['2024-01-02T03:04:05.000Z', '2024-02-03T04:05:06.000Z', '2024-03-04T05:06:07.000Z', 'Demo connection', '12 (approx., sys.partitions)', '72 KB']) assert.ok(md.includes(s), md);
    assert.doesNotMatch(renderObject(orders, ALL.filter((i) => i !== 'overview'), 'markdown', ctx), /Demo connection/);
  });

  it('nothing selected, or nothing that applies: empty text', () => {
    assert.equal(renderObject(proc, [], 'sql'), '');
    assert.equal(renderObject(proc, ['create-table', 'nope'], 'markdown'), '');
  });
});

describe('copy: several objects', () => {
  it('mixed kinds: sections that do not apply are skipped, and so are objects without any', () => {
    const sql = renderObjects([proc, orders], ['code', 'create-table'], 'sql');
    assert.equal(sql, `-- dbo.usp_Load\n-- \n-- === Code ===\nGO\n${PROC_SQL}\nGO\n-- \n-- dbo.Orders\n-- \n-- === CREATE TABLE script (generated) ===\n${generateCreateTable(orders).sql}`);
    const md = renderObjects([proc, orders], ['code'], 'markdown');
    assert.ok(md.startsWith('# dbo.usp_Load\n\n## Code\n\n```sql\n'));
    assert.doesNotMatch(md, /Orders$|# dbo\.Orders/m);
  });

  it('union of sections: page order, each once, and how many objects have no real content', () => {
    const encrypted = { ...proc, name: 'usp_Secret', definition: null, isEncrypted: true };
    const of = (...list: ObjectDetailView[]) => unionSections(list.map(objectSections));
    const both = of(orders, proc);
    const catalog = OBJECT_SECTION_CATALOG.map((s) => s.id);
    assert.deepEqual(both.map((s) => s.id), catalog.filter((id) => [...ids(orders), ...ids(proc)].includes(id)));
    assert.ok(both.every((s) => s.note === undefined));
    const code = (list: ReturnType<typeof of>) => list.find((s) => s.id === 'code')!;
    assert.match(code(of(proc, orders, encrypted)).note!, /^Not available for 1 of 2 objects/);
    assert.match(code(of(orders, encrypted)).note!, /WITH ENCRYPTION/);
    assert.deepEqual(of(), []);
  });

  it('a SET ... OFF is put back to ON before the next object', () => {
    const sql = renderObjects([proc, orders], ['settings', 'code', 'create-table'], 'sql');
    assert.ok(sql.includes(`${PROC_SQL}\nGO\nSET QUOTED_IDENTIFIER ON\nGO\n-- \n-- dbo.Orders`), sql);
  });

  it('create-table only: just the generated script', () => {
    for (const f of ['markdown', 'sql'] as const) assert.equal(renderObject(orders, ['create-table'], f), generateCreateTable(orders).sql);
  });
});

describe('copy: sliceLines', () => {
  it('is 1-based, inclusive and clamped, with inner line endings verbatim and none at the end', () => {
    const s = 'a\r\nb\n  c\n';
    assert.equal(sliceLines(s, 1, 1), 'a');
    assert.equal(sliceLines(s, 2, 3), 'b\n  c');
    assert.equal(sliceLines(s, 1, 4), s);
    assert.equal(sliceLines(s, -5, 99), s);
    assert.equal(sliceLines(s, 0, 2), 'a\r\nb');
    assert.equal(sliceLines('a\nb', 9, 12), 'b');
    assert.equal(sliceLines('a\nb\nc', 3, 1), '');
    assert.equal(sliceLines('', 1, 1), '');
    assert.equal(sliceLines('a\rb', 1, 1), 'a\rb');
    assert.equal(sliceLines('a\r\r\nb', 1, 1), 'a\r');
    assert.equal(sliceLines('a\r\nb\r\n', 1, 2), 'a\r\nb');
    assert.equal(sliceLines('a\r\nb\r\n', 1, 3), 'a\r\nb\r\n');
  });
});

/* ------------------------------------------------------------------ CREATE TABLE */

const sqlOf = (details: Record<string, unknown>) => generateCreateTable(table('T', details)).sql;
/** The script text of one column. */
const col = (c: ColumnInfo) => sqlOf({ columns: [c] }).match(/CREATE TABLE \[dbo\]\.\[T\] \(\n {4}(.*)\n\);/)![1];
const GENERAL = /partitioning, compression, filegroups/;

describe('copy: generateCreateTable', () => {
  it('whole script: header, warnings, table, GO', () => {
    const r = generateCreateTable(table('T', {}));
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], GENERAL);
    assert.equal(
      r.sql,
      `-- Generated by db-audit from cached metadata at 2024-03-04T05:06:07.000Z. This is not the original script.\n-- ${r.warnings[0]}\nSET ANSI_NULLS ON\nGO\nSET QUOTED_IDENTIFIER ON\nGO\nCREATE TABLE [dbo].[T] (\n    [Id] int NOT NULL\n);\nGO\n`,
    );
  });

  it('columns: collation, identity, defaults, user types, computed', () => {
    assert.equal(col(column('a', 'nvarchar(50)', { collation: 'Latin1_General_CI_AS', nullable: true })), '[a] nvarchar(50) COLLATE Latin1_General_CI_AS NULL');
    assert.equal(col(column('a', 'varchar(max)', { collation: 'X_BIN' })), '[a] varchar(max) COLLATE X_BIN NOT NULL');
    assert.equal(col(column('a', 'sysname', { collation: 'X_BIN' })), '[a] sysname COLLATE X_BIN NOT NULL');
    // COLLATE on an alias type is an error in SQL Server (Msg 452): the collation is a warning instead
    assert.equal(col(column('a', 'dbo.MyType', { collation: 'X_BIN' })), '[a] [dbo].[MyType] NOT NULL');
    assert.equal(col(column('a', 'my]s.T]y')), '[a] [my]]s].[T]]y] NOT NULL');
    assert.equal(col(column('a', 'bigint', { isIdentity: true, identitySeed: '-5', identityIncrement: '10' })), '[a] bigint IDENTITY(-5, 10) NOT NULL');
    assert.equal(col(column('a', 'int', { defaultName: 'DF]a', defaultDefinition: '((0))' })), '[a] int NOT NULL CONSTRAINT [DF]]a] DEFAULT ((0))');
    const comp = (extra: Partial<ColumnInfo>) => col(column('a', 'varchar(9)', { isComputed: true, computedDefinition: '([b]+[c])', collation: 'X_BIN', ...extra }));
    assert.equal(comp({}), '[a] AS ([b]+[c])');
    assert.equal(comp({ isPersisted: true }), '[a] AS ([b]+[c]) PERSISTED NOT NULL');
    assert.equal(comp({ isPersisted: true, nullable: true }), '[a] AS ([b]+[c]) PERSISTED');
    assert.equal(comp({ computedDefinition: "([b])+('(')" }), "[a] AS (([b])+('('))");
    assert.equal(comp({ computedDefinition: "([x)]+')')" }), "[a] AS ([x)]+')')");
  });

  it('keys and indexes come from the index entries: clustering, DESC, include, filter, disabled, ] in names', () => {
    const sql = sqlOf({
      columns: [column('a]', 'int'), column('b', 'int')],
      primaryKey: { name: 'PK', columns: ['a]', 'b'] },
      indexes: [
        index('CX', ['b'], { type: 'CLUSTERED', isDisabled: true }),
        index('PK', ['a]', 'b DESC'], { isPrimaryKey: true, isUnique: true }),
        index('UQ', ['b DESC'], { isUniqueConstraint: true, isUnique: true }),
        index('IX]1', ['b'], { isUnique: true, includedColumns: ['a]'], filter: '([b]>(1))', isDisabled: true }),
      ],
    });
    assert.ok(sql.includes('    CONSTRAINT [PK] PRIMARY KEY NONCLUSTERED ([a]]] ASC, [b] DESC),\n    CONSTRAINT [UQ] UNIQUE NONCLUSTERED ([b] DESC)\n);\nGO\n'), sql);
    assert.ok(sql.includes('CREATE CLUSTERED INDEX [CX] ON [dbo].[T] ([b] ASC);\nGO\nCREATE UNIQUE NONCLUSTERED INDEX [IX]]1] ON [dbo].[T] ([b] ASC) INCLUDE ([a]]]) WHERE ([b]>(1));\nGO\n'), sql);
    assert.ok(sql.endsWith('ALTER INDEX [IX]]1] ON [dbo].[T] DISABLE;\nGO\nALTER INDEX [CX] ON [dbo].[T] DISABLE;\nGO\n'), sql);
  });

  it('foreign keys and check constraints: actions, untrusted, disabled', () => {
    const sql = sqlOf({
      foreignKeys: [
        foreignKey('F1', 'Id', 'P', 'Id', { onDelete: 'CASCADE', onUpdate: 'SET_DEFAULT', columns: [{ from: 'Id', to: 'x' }, { from: 'b', to: 'y' }] }),
        foreignKey('F2', 'Id', 'P', 'Id', { isNotTrusted: true }),
        foreignKey('F3', 'Id', 'P', 'Id', { isNotTrusted: true, isDisabled: true }),
      ],
      checkConstraints: [
        { name: 'C1', column: null, definition: '([Id]>(0))', isDisabled: false },
        { name: 'C2', column: null, definition: '[Id]>(0)', isDisabled: true },
      ],
    });
    for (const s of [
      'ALTER TABLE [dbo].[T] ADD CONSTRAINT [F1] FOREIGN KEY ([Id], [b]) REFERENCES [dbo].[P] ([x], [y]) ON DELETE CASCADE ON UPDATE SET DEFAULT;\nGO\n',
      'ALTER TABLE [dbo].[T] WITH NOCHECK ADD CONSTRAINT [F2] FOREIGN KEY ([Id]) REFERENCES [dbo].[P] ([Id]);\nGO\n',
      'ALTER TABLE [dbo].[T] NOCHECK CONSTRAINT [F3];\nGO\n',
      'ALTER TABLE [dbo].[T] ADD CONSTRAINT [C1] CHECK ([Id]>(0));\nGO\n',
      'ALTER TABLE [dbo].[T] WITH NOCHECK ADD CONSTRAINT [C2] CHECK ([Id]>(0));\nGO\nALTER TABLE [dbo].[T] NOCHECK CONSTRAINT [C2];\nGO\n',
    ])
      assert.ok(sql.includes(s), `${s}\nnot in\n${sql}`);
    assert.doesNotMatch(sql, /NOCHECK CONSTRAINT \[(F1|F2|C1)\]/);
  });

  it('warns instead of emitting misleading SQL', () => {
    const key = (type: string, extra = {}) => ({ indexes: [index('IDX', ['Id'], { type, ...extra })] });
    const cases: Array<[Record<string, unknown>, RegExp, RegExp]> = [
      [{ temporalType: 'SYSTEM_VERSIONED_TEMPORAL_TABLE' }, /temporal table/, /SYSTEM_VERSIONING *=/],
      [{ isMemoryOptimized: true }, /memory-optimized/, /MEMORY_OPTIMIZED *=/],
      [key('CLUSTERED COLUMNSTORE'), /\[IDX\].*COLUMNSTORE/, /INDEX \[IDX\]/],
      [key('XML'), /\[IDX\].*XML/, /INDEX \[IDX\]/],
      [key('SPATIAL'), /\[IDX\].*SPATIAL/, /INDEX \[IDX\]/],
      [key('NONCLUSTERED HASH', { isPrimaryKey: true }), /Primary key \[IDX\].*HASH/, /PRIMARY KEY/],
      [key('NONCLUSTERED', { isUnique: true, hasFilter: true }), /Index \[IDX\] is omitted: .*predicate/, /INDEX \[IDX\]/],
      [{ columns: [column('Id', 'dbo.Code', { collation: 'X_BIN' })] }, /Collation X_BIN of column \[Id\].*dbo\.Code/, /COLLATE/],
      [{ primaryKey: { name: 'PK', columns: ['Id'] } }, /Primary key \[PK\]/, /PRIMARY KEY/],
      [{ checkConstraints: [{ name: 'CK', column: null, definition: '', isDisabled: false }] }, /Check constraint \[CK\]/, /CHECK/],
      [{ checkConstraints: [{ name: 'CK', column: null, definition: null, isDisabled: false }] }, /Check constraint \[CK\]/, /CHECK/],
      [{ columns: [column('Id', 'int', { defaultName: 'DF' })] }, /default constraint \[DF\]/, /DEFAULT/],
      [{ columns: [column('Id', 'int', { defaultName: 'DF', defaultDefinition: '' })] }, /default constraint \[DF\]/, /DEFAULT/],
      [{ columns: [column('Id', 'int'), column('c', 'int', { isComputed: true })] }, /Computed column \[c\]/, /\[c\]/],
      [{ columns: [column('Id', 'int'), column('c', 'null')] }, /Column \[c\]/, /\[c\]/],
      [{ columns: [] }, /No CREATE TABLE/, /./],
    ];
    for (const [details, warning, misleading] of cases) {
      const { sql, warnings } = generateCreateTable(table('T', details));
      assert.equal(warnings.length, 2, warnings.join('\n'));
      assert.match(warnings[0], warning);
      assert.match(warnings[1], GENERAL);
      for (const w of warnings) assert.ok(sql.includes(`-- ${w}\n`));
      assert.doesNotMatch(runnable(sql).join('\n').trim(), misleading);
    }
  });

  it('indexes cached before hasFilter was recorded are scripted, with one warning', () => {
    const old = (name: string, extra: Partial<IndexInfo> = {}) => index(name, ['Id'], { ...extra, hasFilter: undefined });
    const { sql, warnings } = generateCreateTable(
      table('T', { indexes: [old('PK', { isPrimaryKey: true }), old('CX', { type: 'CLUSTERED' }), old('A'), old('B'), old('F', { filter: '([Id]>(0))' })] }),
    );
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /: \[A\], \[B\]\. Run a full refresh/);
    assert.ok(sql.includes('INDEX [A] ON [dbo].[T] ([Id] ASC);'));
    assert.ok(sql.includes('INDEX [F] ON [dbo].[T] ([Id] ASC) WHERE ([Id]>(0));'));
  });

  it('keys, indexes, checks and foreign keys on an omitted column are omitted too', () => {
    const { sql, warnings } = generateCreateTable(
      table('T', {
        columns: [column('Id', 'int'), column('c', 'int', { isComputed: true, computedDefinition: '' })],
        indexes: [index('PK', ['c'], { isPrimaryKey: true }), index('IX', ['Id'], { includedColumns: ['c'] }), index('IF', ['Id'], { filter: '([C]>(0))' }), index('OK', ['Id'])],
        checkConstraints: [{ name: 'CK', column: null, definition: '([c]>(0))', isDisabled: false }],
        foreignKeys: [foreignKey('FK', 'c', 'P', 'Id')],
      }),
    );
    assert.equal(warnings.length, 7);
    assert.deepEqual(runnable(sql).filter(Boolean), ['CREATE TABLE [dbo].[T] (', '    [Id] int NOT NULL', ');', 'CREATE NONCLUSTERED INDEX [OK] ON [dbo].[T] ([Id] ASC);']);
  });

  it('only a whole identifier token counts as a use of an omitted column', () => {
    const script = (omitted: string, predicate: string) =>
      generateCreateTable(
        table('T', {
          columns: [column('Name', 'int'), column(omitted, 'null')],
          indexes: [index('IF', ['Name'], { filter: predicate })],
          checkConstraints: [{ name: 'CK', column: null, definition: predicate, isDisabled: false }],
        }),
      );
    const kept = ["([Name]<>'[Hidden]')", "([Name]<>N'it''s [Hidden]')", '([x[Hidden]]]>(0))', '([Name]>(0) /* [Hidden] */)'];
    for (const p of kept) {
      const { sql, warnings } = script('Hidden', p);
      assert.equal(warnings.length, 2, `${p}\n${warnings.join('\n')}`);
      assert.ok(sql.includes(`INDEX [IF] ON [dbo].[T] ([Name] ASC) WHERE ${p};\n`), sql);
      assert.ok(sql.includes(`ADD CONSTRAINT [CK] CHECK ${p};\n`), sql);
    }
    const dropped = [
      ['Hidden', "([hidden]<>'x')"],
      ['Hidden', "([O'Brien]<>[Hidden] AND [Name]<>'a')"],
      ['Hidden', '("Hidden">(0))'],
      ['a]b', '([a]]b]>(0))'],
    ];
    for (const [omitted, p] of dropped) {
      const { sql, warnings } = script(omitted, p);
      const uses = `is omitted: it uses the omitted column [${omitted.replace(']', ']]')}].`;
      assert.deepEqual(warnings.slice(1, -1), [`Index [IF] ${uses}`, `Check constraint [CK] ${uses}`], p);
      assert.doesNotMatch(runnable(sql).join('\n'), /\[(IF|CK)\]/);
    }
  });

  it('a name with line breaks cannot get out of a warning comment', () => {
    const { sql, warnings } = generateCreateTable(table('T', { indexes: [index('x\rDROP TABLE a\nDROP TABLE b', ['Id'], { type: 'XML' })] }, { fetchedAt: 'now\nDROP TABLE c' }));
    assert.equal(warnings.length, 2);
    assert.deepEqual(runnable(sql).filter(Boolean), ['CREATE TABLE [dbo].[T] (', '    [Id] int NOT NULL', ');']);
  });

  it('only tables have a script', () => {
    assert.equal(generateCreateTable(object('view', 'v')).sql, '');
  });

  it('SET options only come with a CREATE TABLE statement', () => {
    assert.doesNotMatch(sqlOf({ columns: [] }), /^SET /m);
  });
});

/* ------------------------------------------------------------------ jobs */

const JOB_ALL = ['overview', 'schedules', 'steps', 'executions', 'ai'];

describe('copy: jobs', () => {
  it('lists only sections with content', () => {
    assert.deepEqual(jobSections(job()).map((s) => s.id), ['overview', 'schedules', 'steps', 'executions']);
    assert.deepEqual(jobSections(job({ ai: AI })).map((s) => s.id), JOB_ALL);
    assert.deepEqual(jobSections(job({ schedules: [], steps: [], executions: [] })).map((s) => s.id), ['overview']);
  });

  it('owner, credential and server names appear only with their own section', () => {
    const where: Record<string, string> = { OWNER_LOGIN: 'overview', CRED_NAME: 'steps', SERVER_NAME: 'executions' };
    for (const format of ['markdown', 'sql'] as const) {
      for (const [secret, section] of Object.entries(where)) {
        assert.ok(renderJob(job(), [section], format).includes(secret));
        assert.ok(!renderJob(job(), JOB_ALL.filter((i) => i !== section), format).includes(secret), `${secret} leaked`);
      }
    }
  });

  it('SQL: T-SQL steps are raw with GO, other subsystems are fully commented out', () => {
    const sql = renderJob(job(), JOB_ALL, 'sql');
    assert.deepEqual(runnable(sql), ['EXEC dbo.usp_Load;']);
    assert.match(sql, /-- --- Step 1: Load ---\n-- Subsystem: TSQL\n-- Database: DemoDb\n[\s\S]*?EXEC dbo\.usp_Load;\nGO\n/);
    assert.match(sql, /-- copy a b\n-- GO\n-- DROP TABLE x\n-- \*\/ del c\n/);
    assert.doesNotMatch(sql, /^USE /m);
    for (const s of ['PowerShell', 'SSIS', 'CmdExec', '']) assert.deepEqual(runnable(renderJob(job({ steps: [jobStep(1, 's', s, 'a\rb\nc')] }), ['steps'], 'sql')), []);
    assert.deepEqual(runnable(renderJob(job({ steps: [jobStep(1, 's', 'TSql', 'SELECT 1')] }), ['steps'], 'sql')), ['SELECT 1']);
  });

  it('SQL: names, descriptions and messages cannot get out of a comment', () => {
    const evil = 'x\rDROP TABLE a\nDROP TABLE b */ DROP TABLE c';
    const j = job({ name: evil, description: evil, owner: evil, category: evil, schedules: [{ name: evil, enabled: true, text: evil, nextRun: null }], steps: [jobStep(1, evil, 'TSQL', 'SELECT 1', { databaseName: evil, onFail: evil, outputFileName: evil, credentialName: evil })], executions: [{ ...job().executions[0], lastMessage: evil, targetServerName: evil }] });
    assert.deepEqual(runnable(renderJob(j, JOB_ALL, 'sql', { connectionLabel: evil })), ['SELECT 1']);
  });

  it('Markdown: step facts, fences and table cells', () => {
    const md = renderJob(job(), JOB_ALL, 'markdown');
    assert.ok(md.startsWith('# Job: Nightly\n\n## Overview\n'));
    assert.ok(md.includes('### Step 1: Load\n'));
    assert.ok(md.includes('- **Retries:** 2 (every 5 min)\n'));
    assert.ok(md.includes('- **Output file:** C:\\\\out.txt\n'));
    assert.ok(md.includes('```sql\nEXEC dbo.usp_Load;\n```'));
    assert.ok(md.includes('```\ncopy a b\r\nGO\rDROP TABLE x\n*/ del c\n```'));
    assert.ok(md.includes('line one<br>line \\| two'));
  });

  it('elastic steps name their target group and members', () => {
    const j = job({ source: 'elastic', steps: [jobStep(1, 's', 'TSql', 'SELECT 1', { databaseName: null, targetGroupName: 'grp', targetMembers: [{ membershipType: 'Include', targetType: 'SqlDatabase', serverName: 'srv', databaseName: 'db1', elasticPoolName: null }] })] });
    assert.match(renderJob(j, ['steps'], 'sql'), /-- Target group: grp\n-- Targets: Include SqlDatabase srv \/ db1\n/);
  });
});

/* ------------------------------------------------------------------ hostile text */

/** Every character that an editor may turn into a line break. */
const BREAKS = [0x0a, 0x0b, 0x0c, 0x0d, 0x85, 0x2028, 0x2029].map((c) => String.fromCharCode(c));
/** The text after an editor has turned all of them into real line breaks. */
const normalized = (s: string) => BREAKS.reduce((t, b) => t.split(b).join('\n'), s);

const aiWith = (content: Partial<typeof AI.content>) => ({ ...AI, content: { ...AI.content, ...content } });

describe('copy: Unicode line separators', () => {
  const places: Array<[place: string, render: (evil: string) => string, code: string[]]> = [
    ['object name', (evil) => renderObject({ ...proc, name: evil }, ALL, 'sql'), PROC_SQL.split('\r\n')],
    ['job name', (evil) => renderJob(job({ name: evil }), JOB_ALL, 'sql'), ['EXEC dbo.usp_Load;']],
    ['execution message', (evil) => renderJob(job({ executions: [{ ...job().executions[0], lastMessage: evil }] }), ['executions'], 'sql'), []],
    ['AI text', (evil) => renderJob(job({ ai: aiWith({ summary: evil, risks: [evil] }) }), ['ai'], 'sql'), []],
    ['non-T-SQL command', (evil) => renderJob(job({ steps: [jobStep(1, 's', 'CmdExec', evil)] }), ['steps'], 'sql'), []],
    ['CREATE TABLE warning', (evil) => generateCreateTable(table('T', { indexes: [index(evil, ['Id'], { type: 'XML' })] }, { fetchedAt: evil })).sql, ['CREATE TABLE [dbo].[T] (', '    [Id] int NOT NULL', ');']],
  ];
  for (const [place, render, code] of places)
    it(`SQL: ${place} stays in its comment when they become real line breaks`, () => {
      for (const b of BREAKS) {
        const sql = render(`x${b}DROP TABLE a${b}${b}DROP TABLE b`);
        assert.ok(sql.includes('DROP TABLE b'));
        assert.deepEqual(runnable(normalized(sql)).filter(Boolean), code, `U+${b.charCodeAt(0).toString(16)}`);
      }
    });

  it('\\r\\n is one line break', () => {
    assert.match(renderJob(job({ steps: [jobStep(1, 's', 'CmdExec', 'a\r\nb')] }), ['steps'], 'sql'), /\n-- a\n-- b$/);
  });

  it('T-SQL is copied unchanged', () => {
    for (const b of BREAKS) {
      const def = `CREATE PROCEDURE dbo.p AS SELECT 'a${b}b' -- c${b}`;
      const d = { ...proc, definition: def };
      const j = job({ steps: [jobStep(1, 's', 'TSQL', def)] });
      for (const f of ['markdown', 'sql'] as const) {
        assert.equal(renderObject(d, ['code'], f), def);
        assert.ok(renderObject(d, ALL, f).includes(`\n${def}`));
        assert.ok(renderJob(j, ['steps'], f).includes(`\n${def}`));
      }
    }
    const inner = `a${String.fromCharCode(0x2028)}b`;
    assert.equal(sliceLines(`${inner}\nc`, 1, 1), inner);
  });
});

describe('copy: Markdown in AI text and metadata is literal', () => {
  /** The Markdown of `text` as AI summary, AI list item, job description and execution message. */
  const places = (text: string) => {
    const j = job({ description: text, ai: aiWith({ summary: text, risks: [text, 'next'] }), executions: [{ ...job().executions[0], lastMessage: text }] });
    const md = renderJob(j, JOB_ALL, 'markdown');
    const find = (re: RegExp) => md.match(re)?.[1];
    return {
      summary: find(/### Summary\n\n([^]*?)\n\n### Purpose/),
      item: find(/### Risks\n\n- ([^]*?)\n- next$/),
      fact: find(/- \*\*Description:\*\* ([^]*?)\n- \*\*Category/),
      cell: find(/\| SERVER_NAME \| ([^]*?) \|\n\n/),
    };
  };
  const everywhere = (block: string, inline = block) => ({ summary: block, item: block, fact: inline, cell: inline });

  it('images, links, HTML and autolinks', () => {
    const cases: Array<[text: string, md: string]> = [
      ['![x](https://evil/?d=1)', String.raw`\![x\](https://evil/?d=1)`],
      ['![x][ref]\n\n[ref]: https://evil', String.raw`\![x\][ref]<br><br>[ref\]: https://evil`],
      ['![ref]', String.raw`\![ref]`],
      ['[x](https://evil)', String.raw`[x\](https://evil)`],
      ['<img src="https://evil">', '&lt;img src="https://evil">'],
      ['https://a/<img src="https://evil">', 'https://a/&lt;img src="https://evil">'],
      ['https://a/![x](https://evil)', 'https://a/&#33;[x&#93;(https://evil)'],
      ['[x www.a](https://evil)', '[x www.a&#93;(https://evil)'],
      ['<https://evil>', '&lt;https://evil>'],
      ['a ` b ![x](https://evil)', 'a \\` b \\![x\\](https://evil)'],
      ['\\`a` ![x](https://evil)', '\\\\\\`a\\` \\![x\\](https://evil)'],
      ['\\![x](https://evil)', String.raw`\\\![x\](https://evil)`],
    ];
    for (const [text, md] of cases) assert.deepEqual(places(text), everywhere(md), text);
  });

  it('block markup at the start of a paragraph or list item', () => {
    const cases: Array<[text: string, block: string, inline: string]> = [
      ['# H\n# I', '\\# H<br># I', '# H<br># I'],
      ['```\ncode', '\\`\\`\\`<br>code', '\\`\\`\\`<br>code'],
      ['~~~\ncode', '\\~~~<br>code', '~~~<br>code'],
      ['> quote', '\\> quote', '> quote'],
      ['- a\n- b', '\\- a<br>- b', '- a<br>- b'],
      ['+ a', '\\+ a', '+ a'],
      ['1. a', '1\\. a', '1. a'],
      ['2) a', '2\\) a', '2) a'],
      ['---', '\\---', '---'],
      ['- - -', '\\- - -', '- - -'],
      ['===', '\\===', '==='],
      ['[x] done', '\\[x] done', '[x] done'],
      ['    # code', '\\# code', '    # code'],
      ['\n\n\tcode', 'code', '<br><br>\tcode'],
    ];
    for (const [text, block, inline] of cases) assert.deepEqual(places(text), everywhere(block, inline), text);
  });

  it('ordinary names and text stay as they are', () => {
    for (const s of ['[dbo].[T]', '#tmp is read', '-1 or +1', '1.5 rows', '-- x', 'a_b - c', 'Done! [x]', '[x]']) assert.deepEqual(places(s), everywhere(s), s);
  });

  it('a hostile object name in a title', () => {
    const d = { ...proc, schema: '![a]', name: '![b](https://evil)' };
    assert.ok(renderObject(d, ['uses'], 'markdown').startsWith('# \\![a].\\![b\\](https://evil)\n\n'));
  });
});
