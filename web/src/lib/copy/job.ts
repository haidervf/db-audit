import type { JobDetailView, JobStepView } from '../../api/types';
import { aiBlocks } from './ai';
import type { Block, CopyContext, CopyDocument, Section } from './format';

type Facts = Array<[string, string]>;

/** [label, value] pairs without the ones that have no value. */
function facts(items: Array<[string, string | number | null | undefined]>): Facts {
  return items.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([label, v]) => [label, String(v)]);
}

const yesNo = (v: boolean) => (v ? 'yes' : 'no');

/** Server, credential and target names belong to the steps and executions sections, the owner to the overview. */
function overview(j: JobDetailView, ctx?: CopyContext): Block[] {
  return [
    {
      type: 'facts',
      items: facts([
        ['Job ID', j.jobId],
        ['Connection', ctx?.connectionLabel],
        ['Source', j.source === 'agent' ? 'SQL Server Agent' : 'Elastic Jobs'],
        ['Description', j.description],
        ['Category', j.category],
        ['Owner', j.owner],
        ['Enabled', yesNo(j.enabled)],
        ['Version', j.version],
        ['Last outcome', j.lastRunOutcome],
        ['Last run', j.lastExecution?.startTime],
        ['Next run', j.nextRun],
      ]),
    },
  ];
}

function schedules(j: JobDetailView): Block[] {
  const blocks: Block[] = [];
  if (j.schedules?.length)
    blocks.push({
      type: 'table',
      head: ['Schedule', 'Enabled', 'When', 'Next run'],
      rows: j.schedules.map((s) => [s.name, yesNo(s.enabled), s.text, s.nextRun ?? '']),
    });
  const period = facts([
    ['Starts', j.schedule?.startTime],
    ['Ends', j.schedule?.endTime],
  ]);
  if (period.length) blocks.push({ type: 'facts', items: period });
  return blocks;
}

/** Anything that is not known to be T-SQL is treated as text, so a SQL script never runs it. */
function isTsql(s: JobStepView): boolean {
  return (s.subsystem ?? s.commandType ?? '').toUpperCase() === 'TSQL';
}

function step(s: JobStepView): Block[] {
  const retry = s.retryAttempts === null || s.retryAttempts === undefined ? null : `${s.retryAttempts}${s.retryAttempts && s.retryIntervalMinutes ? ` (every ${s.retryIntervalMinutes} min)` : ''}`;
  const targets = (s.targetMembers ?? []).map(
    (m) => `${m.membershipType} ${m.targetType}${[m.serverName, m.elasticPoolName, m.databaseName].some(Boolean) ? ` ${[m.serverName, m.elasticPoolName, m.databaseName].filter(Boolean).join(' / ')}` : ''}`,
  );
  return [
    { type: 'heading', text: `Step ${s.stepId}: ${s.name}` },
    {
      type: 'facts',
      items: facts([
        ['Subsystem', s.subsystem ?? s.commandType],
        ['Database', s.databaseName],
        ['Target group', s.targetGroupName],
        ['Targets', targets.join('; ')],
        ['Credential', s.credentialName],
        ['Retries', retry],
        ['Timeout (seconds)', s.stepTimeoutSeconds],
        ['Max parallelism', s.maxParallelism],
        ['On success', s.onSuccess],
        ['On failure', s.onFail],
        ['Output file', s.outputFileName],
      ]),
    },
    s.command ? { type: 'code', text: s.command, mode: isTsql(s) ? 'batch' : 'text' } : { type: 'text', text: 'This step has no command.' },
  ];
}

function executions(j: JobDetailView): Block[] {
  if (!j.executions?.length) return [];
  return [
    {
      type: 'table',
      head: ['Status', 'Started', 'Ended', 'Duration (s)', 'Step', 'Target', 'Message'],
      rows: j.executions.map((e) => [
        e.runStatus ?? e.lifecycle,
        e.startTime ?? e.createTime ?? '',
        e.endTime ?? '',
        e.durationSeconds === null || e.durationSeconds === undefined ? '' : String(e.durationSeconds),
        e.stepId ? `${e.stepId} ${e.stepName ?? ''}`.trim() : '(job outcome)',
        [e.targetServerName, e.targetDatabaseName].filter(Boolean).join(' / '),
        e.lastMessage ?? '',
      ]),
    },
  ];
}

export function jobDocument(j: JobDetailView, ctx?: CopyContext): CopyDocument {
  const all: Section[] = [
    { id: 'overview', label: 'Overview', blocks: overview(j, ctx) },
    { id: 'schedules', label: 'Schedules', blocks: schedules(j) },
    { id: 'steps', label: 'Steps', blocks: (j.steps ?? []).flatMap(step) },
    { id: 'executions', label: 'Executions', blocks: executions(j) },
    { id: 'ai', label: 'AI explanation', blocks: aiBlocks(j.ai) },
  ];
  return { title: `Job: ${j.name}`, sections: all.filter((s) => s.blocks.length) };
}
