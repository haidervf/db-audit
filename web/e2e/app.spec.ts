import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * End-to-end walk through the UI against a real backend + the local Docker SQL Server (dev seed).
 * Connections are created through the form; refreshes are started from the UI.
 * Fails on any browser console error or uncaught exception.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = process.env.E2E_SCREENSHOT_DIR ?? path.join(here, '..', 'test-results', 'screens');
fs.mkdirSync(SHOTS, { recursive: true });

function devEnv(): Record<string, string> {
  const file = path.resolve(here, '../../dev/.env.dev');
  const out: Record<string, string> = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}
const env = { ...devEnv(), ...process.env } as Record<string, string | undefined>;
const DB_HOST = env.DB_AUDIT_MSSQL_HOST ?? 'localhost';
const DB_PORT = env.DB_AUDIT_MSSQL_PORT ?? '14340';
const FULL_PW = env.DB_AUDIT_FULL_PASSWORD ?? '';
const READER_PW = env.DB_AUDIT_READER_PASSWORD ?? '';

const DEMO = 'AuditDemo (audit_full)';
const ARCHIVE = 'AuditArchive (audit_reader)';

test.describe.configure({ mode: 'serial' });

let page: Page;
const problems: string[] = [];

async function shot(name: string) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

async function waitForGraph() {
  await expect(page.getByTestId('graph-canvas').first()).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(page.getByTestId('graph-node').first()).toBeVisible();
}

/** Clicks a copy button, waits for its confirmation and returns the clipboard. */
async function copied(testId: string) {
  const button = page.getByTestId(testId);
  await button.click();
  await expect(button).toHaveAttribute('data-state', 'copied');
  return page.evaluate(() => navigator.clipboard.readText());
}

/** The detail the open object or job page was built from. */
async function detailFromApi(path: string) {
  const connId = /\/c\/([^/]+)/.exec(page.url())![1];
  return (await page.request.get(`/api/connections/${connId}/${path}`)).json();
}

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console.error: ${m.text()} @ ${m.location().url}`);
  });
  page.on('pageerror', (e) => problems.push(`uncaught: ${e.message}`));
});

test.afterEach(() => {
  const found = problems.splice(0);
  expect(found, 'browser console errors / uncaught exceptions').toEqual([]);
});

test.afterAll(async () => {
  await page.context().close();
});

async function fillConnection(o: { name: string; database: string; user: string; password: string; jobsDb?: string }) {
  const form = page.getByTestId('connection-form');
  await expect(form).toBeVisible();
  await form.getByTestId('f-name').fill(o.name);
  await form.getByTestId('f-server').fill(DB_HOST);
  await form.getByTestId('f-database').fill(o.database);
  await form.getByTestId('f-port').fill(DB_PORT);
  await form.getByTestId('f-mode').selectOption('sql');
  await form.getByTestId('f-user').fill(o.user);
  await form.getByTestId('f-password').fill(o.password);
  await form.getByTestId('f-trust').check();
  if (o.jobsDb) {
    await form.getByTestId('f-jobs-toggle').click();
    await form.getByTestId('f-jobs-enabled').check();
    await form.getByTestId('f-jobs-server').fill(DB_HOST);
    await form.getByTestId('f-jobs-database').fill(o.jobsDb);
    await form.getByTestId('f-jobs-port').fill(DB_PORT);
  }
}

async function runRefreshFromDialog(mode: 'Full' | 'Incremental' = 'Full') {
  const dialog = page.getByTestId('refresh-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('segment-analysis')).toBeChecked();
  await page.getByRole('group', { name: 'Refresh mode' }).getByRole('button', { name: mode }).click();
  await page.getByTestId('refresh-run').click();
  const run = dialog.getByTestId('refresh-run-view');
  await expect(run).toBeVisible();
  await expect(run).toHaveAttribute('data-status', /succeeded|partial/, { timeout: 150_000 });
}

test('onboarding, then create the AuditDemo connection through the form and test it', async () => {
  expect(FULL_PW, 'DB_AUDIT_FULL_PASSWORD (dev/.env.dev)').not.toBe('');
  await page.goto('/');
  await expect(page).toHaveURL(/\/connections$/);
  await expect(page.getByTestId('onboarding')).toBeVisible();
  await shot('01-onboarding-light');

  await page.getByTestId('add-connection').click();
  await fillConnection({ name: DEMO, database: 'AuditDemo', user: 'audit_full', password: FULL_PW, jobsDb: 'AuditJobs' });
  await shot('02-connection-form-light');
  await page.getByTestId('f-test').click();

  const result = page.getByTestId('test-result');
  await expect(result).toBeVisible({ timeout: 60_000 });
  const target = result.getByTestId('endpoint-result').first();
  await expect(target.getByTestId('engine-edition')).toContainText(/EngineEdition \d+/);
  const perms = target.getByTestId('permission-list');
  await expect(perms.locator('[data-perm="viewDefinition"]')).toHaveAttribute('data-state', 'ok');
  await expect(perms.locator('[data-perm="expressionDependencies"]')).toHaveAttribute('data-state', 'ok');
  await expect(perms.locator('[data-perm="agentJobs"]')).toHaveAttribute('data-state', 'ok');
  // the Elastic Jobs database is probed separately
  await expect(result.getByTestId('endpoint-result').nth(1).locator('[data-perm="jobsViews"]')).toHaveAttribute('data-state', 'ok');
  await shot('03-connection-test-full-light');
});

test('create the AuditArchive connection (audit_reader) and see the permission fix hints', async () => {
  expect(READER_PW, 'DB_AUDIT_READER_PASSWORD (dev/.env.dev)').not.toBe('');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByTestId('add-connection').click();
  await fillConnection({ name: ARCHIVE, database: 'AuditArchive', user: 'audit_reader', password: READER_PW });
  await page.getByTestId('f-test').click();
  const result = page.getByTestId('test-result');
  await expect(result).toBeVisible({ timeout: 60_000 });
  const perms = result.getByTestId('permission-list').first();
  await expect(perms.locator('[data-perm="viewDefinition"]')).toHaveAttribute('data-state', 'ok');
  // audit_reader lacks SELECT on sys.sql_expression_dependencies -> red with the GRANT to fix it
  const dep = perms.locator('[data-perm="expressionDependencies"]');
  await expect(dep).toHaveAttribute('data-state', 'bad');
  await expect(dep).toContainText('GRANT SELECT ON sys.sql_expression_dependencies');
  await shot('04-connection-test-reader-light');

  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByTestId('connection-card')).toHaveCount(2);
  await shot('05-connections-list-light');
});

test('open AuditDemo and run a full refresh from the UI', async () => {
  await page.locator(`[data-testid="connection-card"][data-name="${DEMO}"]`).getByTestId('open-connection').click();
  await expect(page).toHaveURL(/\/c\/[a-z0-9]+\/overview$/);
  await expect(page.getByTestId('first-refresh')).toBeVisible();
  await page.getByTestId('first-refresh-button').click();
  await runRefreshFromDialog('Full');
  await shot('06-refresh-done-light');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByTestId('refresh-dialog')).toHaveCount(0);
});

test('overview shows counts, last refresh, warnings and insights', async () => {
  await expect(page.getByTestId('overview-page')).toBeVisible();
  await expect(page.getByTestId('count-procedure').locator('.stat-value')).not.toHaveText('0');
  await expect(page.getByTestId('count-table').locator('.stat-value')).not.toHaveText('0');
  await expect(page.getByTestId('count-job').locator('.stat-value')).not.toHaveText('0');
  await expect(page.getByTestId('last-refresh')).toContainText(/succeeded|partial/);
  await expect(page.getByTestId('insight-most-referenced-tables').getByTestId('insight-item').first()).toContainText(/\d+ refs?$/);
  await expect(page.getByTestId('insight-failing-jobs')).toBeVisible();
  await expect(page.getByTestId('insight-orphan-procedures')).toBeVisible();
  await expect(page.getByTestId('recent-runs')).toBeVisible();
  await shot('07-overview-light');
});

test('audit insights: grouped by category, stale module linked to its Dependencies tab, zero-findings line', async () => {
  const cats = page.locator('[data-testid^="insight-category-"]');
  await expect(cats).toHaveCount(5);
  expect(await cats.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))).toEqual([
    'insight-category-usage',
    'insight-category-code-risk',
    'insight-category-dependency-health',
    'insight-category-schema-health',
    'insight-category-jobs-ops',
  ]);
  await expect(page.getByTestId('insight-category-usage').getByTestId('insight-most-referenced-tables')).toBeVisible();
  await expect(page.getByTestId('insight-category-jobs-ops').getByTestId('insight-failing-jobs')).toBeVisible();
  const zero = page.getByTestId('insights-zero').first();
  await expect(zero).toContainText(/^No findings: \S/);

  const stale = page.getByTestId('insight-category-dependency-health').getByTestId('insight-stale-modules');
  await expect(stale.locator('.badge').first()).toHaveText('high');
  const link = stale.getByTestId('insight-object').filter({ hasText: 'dbo.usp_Stale' });
  await expect(link).toHaveAttribute('data-linked', 'true');
  await expect(link).toHaveAttribute('href', /\/procedures\/dbo\/usp_Stale\?tab=deps$/);
  await page.getByTestId('insight-category-usage').scrollIntoViewIfNeeded();
  await shot('07c-insights-light');

  await link.click();
  await expect(page).toHaveURL(/\/procedures\/dbo\/usp_Stale\?tab=deps$/);
  await expect(page.getByRole('tab', { name: /Dependencies/ })).toHaveAttribute('aria-selected', 'true');
  await page.goBack();
  await expect(page.getByTestId('overview-page')).toBeVisible();
});

test('insights AI analysis: Ask AI preselects without running, Analyze, copy (AI endpoints mocked; nothing is sent to Anthropic)', async () => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('**/api/ai/status', (r) =>
    r.fulfill({ json: { configured: true, keySource: 'settings', model: 'claude-opus-5-5', effort: 'medium' } }),
  );
  const gets: string[] = [];
  await page.route(/\/insights\/analysis\?/, (r) => {
    gets.push(new URL(r.request().url()).searchParams.get('categories') ?? '');
    return r.fulfill({ status: 200, contentType: 'application/json', body: 'null' }); // no analysis yet (same as the server)
  });
  const posts: unknown[] = [];
  await page.route(/\/insights\/analyze$/, async (r) => {
    posts.push(r.request().postDataJSON());
    await new Promise((res) => setTimeout(res, 800));
    await r.fulfill({
      json: {
        model: 'claude-opus-5-5',
        effort: 'medium',
        promptVersion: 'test',
        createdAt: new Date().toISOString(),
        definitionSha256: 'x',
        stale: false,
        usage: { inputTokens: 4321, outputTokens: 654 },
        categories: ['code-risk'],
        content: {
          summary: 'Two code-risk patterns need attention.',
          findings: [
            { title: 'A cursor in a hot path', severity: 'low', category: 'code-risk', insightIds: ['cursors'], explanation: 'Uses a cursor.', objects: [], recommendation: 'Rewrite it set-based.' },
            {
              title: 'Dynamic SQL in usp_Stale',
              severity: 'high',
              category: 'code-risk',
              insightIds: ['dynamic-sql'],
              explanation: 'Builds SQL from strings.',
              objects: [
                { kind: 'procedure', schema: 'dbo', name: 'usp_Stale' },
                { kind: 'table', schema: 'dbo', name: 'OrderLog' },
              ],
              recommendation: 'Use sp_executesql with parameters.',
            },
          ],
          quickWins: ['Parameterize the dynamic SQL.'],
          notes: ['Static analysis only.'],
        },
      },
    });
  });
  await page.evaluate(() => localStorage.removeItem('dbaudit.aiConsent'));
  await page.reload();
  const panel = page.getByTestId('insights-ai');
  const analyze = panel.getByTestId('insights-ai-analyze');
  await expect(analyze).toBeEnabled();
  await expect(panel.getByTestId('insights-ai-all')).toBeChecked();

  // "Ask AI" on a code-risk card: selects only that category, focuses Analyze, does not run
  await page.getByTestId('insight-category-code-risk').getByTestId('insight-ask-ai').first().click();
  await expect(panel.getByTestId('insights-ai-cat-code-risk')).toBeChecked();
  for (const other of ['usage', 'dependency-health', 'schema-health', 'jobs-ops']) await expect(panel.getByTestId(`insights-ai-cat-${other}`)).not.toBeChecked();
  await expect(analyze).toBeFocused();
  await expect.poll(() => gets).toContain('code-risk');
  await expect(panel).toContainText('No analysis for this selection yet');
  expect(posts).toHaveLength(0);

  await analyze.click();
  const consent = page.getByRole('dialog', { name: 'Send the insights report to Anthropic?' });
  await expect(consent).toBeVisible();
  expect(posts).toHaveLength(0);
  await consent.getByRole('button', { name: 'I understand, continue' }).click();
  await expect(panel.getByTestId('insights-ai-loading')).toBeVisible();
  await expect(panel.getByTestId('insights-ai-result')).toBeVisible();
  expect(posts).toEqual([{ categories: ['code-risk'], force: false }]);

  const findings = panel.getByTestId('insights-ai-finding');
  await expect(findings).toHaveCount(2);
  await expect(findings.first()).toHaveAttribute('data-severity', 'high'); // high before low
  const procChip = findings.first().getByTestId('insights-ai-object').filter({ hasText: 'dbo.usp_Stale' });
  await expect(procChip).toHaveAttribute('data-linked', 'true');
  await expect(procChip).toHaveAttribute('href', /\/procedures\/dbo\/usp_Stale\?tab=deps$/);
  await expect(findings.first().getByTestId('insights-ai-object').filter({ hasText: 'dbo.OrderLog' })).toHaveAttribute('href', /\/tables\/dbo\/OrderLog$/);

  // an insight link scrolls to and highlights the insight
  await findings.first().getByTestId('insights-ai-insight-link').click();
  await expect(page.getByTestId('insight-dynamic-sql')).toHaveClass(/insight-flash/);

  await panel.scrollIntoViewIfNeeded();
  await shot('07d-insights-ai-light');
  const copy = panel.getByTestId('insights-ai-copy');
  await copy.click();
  await expect(copy).toHaveAttribute('data-state', 'copied');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toBe(
    [
      '# AI analysis of audit insights (Code risk)',
      '',
      '## Summary',
      'Two code-risk patterns need attention.',
      '',
      '## Findings',
      '### [high] Dynamic SQL in usp_Stale',
      'Category: Code risk · Insights: Dynamic SQL',
      'Builds SQL from strings.',
      'Recommendation: Use sp_executesql with parameters.',
      'Objects:',
      '- procedure dbo.usp_Stale',
      '- table dbo.OrderLog',
      '',
      '### [low] A cursor in a hot path',
      'Category: Code risk · Insights: Cursors',
      'Uses a cursor.',
      'Recommendation: Rewrite it set-based.',
      '',
      '## Quick wins',
      '- Parameterize the dynamic SQL.',
      '',
      '## Notes',
      '- Static analysis only.',
    ].join('\n'),
  );
  expect(posts).toHaveLength(1);

  await page.unroute('**/api/ai/status');
  await page.unroute(/\/insights\/analysis\?/);
  await page.unroute(/\/insights\/analyze$/);
  await page.reload(); // drop the mocked AI status / analysis from the client cache
  await expect(page.getByTestId('overview-page')).toBeVisible();
});

test('refresh history: expand the latest run, open a warning object chip, copy a warning', async () => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByTestId('nav-refreshes').click();
  await expect(page).toHaveURL(/\/c\/[a-z0-9]+\/refreshes$/);
  await expect(page.getByTestId('breadcrumb')).toContainText('Refresh history');
  const latest = page.getByTestId('run-row').first();
  await expect(latest).toHaveAttribute('data-status', /succeeded|partial/);
  const runId = (await latest.getAttribute('data-run-id'))!;
  await latest.click();
  const runUrl = new RegExp(`/refreshes\\?run=${runId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  await expect(page).toHaveURL(runUrl);
  const stale = page.getByTestId('run-detail').getByTestId('warning').filter({ hasText: 'Stale module' }).filter({ hasText: 'usp_Stale' }).first();
  const chip = stale.getByTestId('warning-object').filter({ hasText: 'dbo.usp_Stale' });
  await expect(chip).toHaveAttribute('data-linked', 'true');
  await shot('07b-refresh-history-light');

  await chip.click();
  await expect(page).toHaveURL(/\/procedures\/dbo\/usp_Stale\?tab=deps$/);
  await expect(page.getByTestId('detail-title')).toContainText('usp_Stale');
  await expect(page.getByRole('tab', { name: /Dependencies/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('deps-tab')).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(runUrl);
  const copy = stale.getByTestId('warning-copy');
  await copy.click();
  await expect(copy).toHaveAttribute('data-state', 'copied');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toMatch(/^Stale module \(binding error, would fail to compile\): dbo\.usp_Stale: [^\n]+\nprocedure dbo\.usp_Stale$/);
});

test('procedures list -> procedure detail; outline click moves the code highlight', async () => {
  await page.getByTestId('nav-procedures').click();
  const table = page.getByTestId('object-table');
  await expect(table.locator('tbody tr').nth(3)).toBeVisible();
  await shot('08-procedures-light');
  await page.getByPlaceholder('Filter procedures…').fill('PlaceOrder');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await table.locator('tbody tr').first().click();
  await expect(page.getByTestId('detail-title')).toContainText('usp_PlaceOrder');

  const noAnalysis = page.getByTestId('explain-no-analysis');
  const outline = page.getByTestId('explain-outline');
  await expect(noAnalysis.or(outline)).toBeVisible();
  if (await noAnalysis.isVisible()) {
    // Backend without static analysis: graceful message instead of the outline.
    await expect(noAnalysis).toContainText('Analysis not available — run a refresh');
    test.info().annotations.push({ type: 'note', description: 'analysis null: graceful fallback asserted' });
    await shot('09-procedure-explain-light');
    return;
  }

  const code = page.getByTestId('explain-code');
  const pick = async (text: string) => {
    const node = outline.getByTestId('outline-node').filter({ hasText: text }).first();
    const lines = (await node.getAttribute('data-lines'))!;
    await node.click();
    await expect(code).toHaveAttribute('data-highlight', lines);
    const [from, to] = lines.split('-').map(Number);
    const gutter = code.locator('.cm-lineNumbers .cm-gutterElement.cm-hl-gutter');
    await expect(gutter).toHaveCount(to - from + 1);
    await expect(gutter.first()).toHaveText(String(from));
    await expect(gutter.last()).toHaveText(String(to));
    await expect(code.locator('.cm-line.cm-hl-selected')).toHaveCount(to - from + 1);
    return lines;
  };
  const first = await pick('UPDATE dbo.Member_Card');
  const second = await pick('INSERT INTO dbo.OrderLog');
  expect(second).not.toBe(first);

  // hovering a "Touches" chip highlights the statements that touch the table
  await page.getByTestId('touch-chip').filter({ hasText: 'OrderLog' }).hover();
  await expect(code.locator('.cm-line.cm-hl-hover').first()).toBeVisible();
  await shot('09-procedure-explain-light');
  await page.mouse.move(5, 5);

  await page.getByRole('tab', { name: /Dependencies/ }).click();
  await expect(page.getByTestId('uses')).toContainText('OrderLog');
  await expect(page.getByTestId('used-by')).toContainText('usp_Checkout');
  await shot('10-procedure-dependencies-light');

  await page.getByRole('tab', { name: 'Diagram' }).click();
  await waitForGraph();
  await shot('11-procedure-diagram-light');

  await page.getByRole('tab', { name: 'AI explanation' }).click();
  await expect(page.getByText('AI not configured — add a key in Settings')).toBeVisible();
});

test('copy on a procedure page: sections, format, code, outline range, text selection', async () => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('tab', { name: 'Explain' }).click();
  const { definition } = (await detailFromApi('objects/procedure/dbo/usp_PlaceOrder')) as { definition: string };
  expect(definition).toContain('UPDATE dbo.Member_Card');

  // keyboard: Enter opens, Tab reaches the checkboxes, Space toggles, Escape closes and gives the focus back
  const button = page.getByTestId('copy-menu-button');
  const menu = page.getByRole('dialog', { name: 'Copy sections' });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  const overview = page.getByTestId('copy-section-overview');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  await expect(overview).toBeFocused();
  await page.keyboard.press('Space');
  await expect(overview).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();

  // "Copy all" ignores the ticks
  await button.click();
  await expect(overview).not.toBeChecked();
  await shot('09b-copy-menu-light');
  const all = await copied('copy-all');
  expect(all).toMatch(/^# dbo\.usp_PlaceOrder\n\n## Overview\n/);
  expect(all).toContain(`\`\`\`sql\n${definition}`);
  for (const label of ['Parameters', 'Outline', 'Uses', 'Used by']) expect(all).toContain(`\n## ${label}\n`);

  await menu.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByTestId('copy-selected')).toBeDisabled();
  await page.getByTestId('copy-section-parameters').check();
  await page.getByTestId('copy-section-uses').check();
  const subset = await copied('copy-selected');
  expect(subset).toMatch(/^# dbo\.usp_PlaceOrder\n\n## Parameters\n/);
  expect(subset.match(/^## .*/gm)).toEqual(['## Parameters', '## Uses']);
  expect(subset).not.toContain('CREATE PROCEDURE');

  // the format is remembered
  await menu.getByRole('button', { name: 'SQL', exact: true }).click();
  await page.reload();
  await button.click();
  await expect(menu.getByRole('button', { name: 'SQL', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(overview).toBeChecked();
  const sql = await copied('copy-all');
  expect(sql).toMatch(/^-- dbo\.usp_PlaceOrder\n/);
  expect(sql).toContain(`\nGO\n${definition}`);
  await menu.getByRole('button', { name: 'Markdown' }).click();
  await page.mouse.click(5, 600);
  await expect(menu).toHaveCount(0);

  expect(await copied('copy-code')).toBe(definition);

  const partial = page.getByTestId('copy-partial');
  await expect(partial).toHaveCount(0);
  const node = page.getByTestId('explain-outline').getByTestId('outline-node').filter({ hasText: 'UPDATE dbo.Member_Card' }).first();
  const [from, to] = (await node.getAttribute('data-lines'))!.split('-').map(Number);
  expect(to).toBeGreaterThan(from);
  await node.click();
  await expect(partial).toHaveText(`Copy L${from}–${to}`);
  const block = await copied('copy-partial');
  expect(block).toBe(definition.split('\n').slice(from - 1, to).join('\n'));
  expect(block).toContain('UPDATE dbo.Member_Card');

  // a text selection wins over the range, survives the copy button, and the native shortcut still works
  await page.getByTestId('explain-code').locator('.cm-line', { hasText: 'UPDATE dbo.Member_Card' }).getByText('Member_Card').dblclick();
  await expect(partial).toHaveText('Copy selection');
  expect(await copied('copy-partial')).toBe('Member_Card');
  expect(await copied('copy-code')).toBe(definition);
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Member_Card');
  await shot('09c-code-selection-light');

  // picking a range again drops the text selection; Clear removes the partial action
  await node.click();
  await expect(partial).toHaveText(`Copy L${from}–${to}`);
  await page.locator('.code-panel-header').getByRole('button', { name: 'Clear' }).click();
  await expect(partial).toHaveCount(0);
});

test('AI explanation rendering (AI endpoints mocked in the browser; nothing is sent to Anthropic)', async () => {
  const url = page.url();
  await page.route('**/api/ai/status', (r) =>
    r.fulfill({ json: { configured: true, keySource: 'settings', model: 'claude-opus-5-5', effort: 'medium' } }),
  );
  let describeCalls = 0;
  await page.route('**/describe', async (r) => {
    describeCalls++;
    await new Promise((res) => setTimeout(res, 800));
    await r.fulfill({
      json: {
        model: 'claude-opus-5-5',
        effort: 'medium',
        promptVersion: 'test',
        createdAt: new Date().toISOString(),
        definitionSha256: 'x',
        stale: false,
        usage: { inputTokens: 1234, outputTokens: 456 },
        content: {
          summary: 'Places a bookshop order: credits loyalty points to the member card and logs the order, inside one transaction.',
          purpose: 'Core order placement.',
          steps: [
            { lines: '17-19', title: 'Update the card', explanation: 'Adds loyalty points to an active member card.' },
            { lines: '21-22', title: 'Log the order', explanation: 'Inserts a row into OrderLog.' },
          ],
          dataAccess: [{ object: 'dbo.Member_Card', access: 'UPDATE', why: 'points change' }],
          calls: [{ object: 'dbo.usp_WriteAudit', why: 'audit trail' }],
          risks: ['Errors are re-thrown after logging; callers must handle them.'],
          notes: ['Uses NEXT VALUE FOR dbo.seq_OrderRef.'],
        },
      },
    });
  });
  await page.goto(url.replace(/\?.*$/, '') + '?tab=ai');
  await page.evaluate(() => localStorage.removeItem('dbaudit.aiConsent'));
  await page.reload();
  await page.getByTestId('ai-describe').click();
  // in-app consent dialog, never window.confirm
  const consent = page.getByRole('dialog', { name: 'Send code to Anthropic?' });
  await expect(consent).toBeVisible();
  await shot('12-ai-consent-light');
  await consent.getByRole('button', { name: 'I understand, continue' }).click();
  await expect(page.getByTestId('ai-loading')).toBeVisible();
  await expect(page.getByTestId('ai-result')).toBeVisible();
  await expect(page.getByTestId('ai-result')).toContainText('Update the card');
  expect(describeCalls).toBe(1);
  await shot('13-ai-result-light');
  // clicking a step's line range switches to Explain and highlights those lines
  await page.getByTestId('ai-result').getByRole('button', { name: 'L17-19' }).click();
  await expect(page.getByTestId('explain-code')).toHaveAttribute('data-highlight', '17-19');
  await page.unroute('**/api/ai/status');
  await page.unroute('**/describe');
  await page.reload(); // drop the mocked AI status from the client cache
  await expect(page.getByTestId('detail-title')).toBeVisible();
});

test('table detail with Used by (writers / readers)', async () => {
  await page.getByTestId('nav-tables').click();
  await page.getByPlaceholder('Filter tables…').fill('OrderLog');
  await page.getByTestId('object-table').locator('tbody tr').filter({ hasText: 'OrderLog' }).filter({ hasNotText: 'Archive' }).first().click();
  await expect(page.getByTestId('detail-title')).toContainText('OrderLog');
  await expect(page.getByTestId('columns-table').locator('tbody tr').first()).toBeVisible();
  const usedBy = page.getByTestId('table-used-by');
  await expect(usedBy).toContainText(/Writers \([1-9]/);
  await expect(usedBy).toContainText('usp_PlaceOrder');
  await shot('14-table-detail-light');

  // the generated CREATE TABLE alone is copied as a plain script
  await page.getByTestId('copy-menu-button').click();
  await expect(page.getByTestId('copy-section-code')).toHaveCount(0);
  await page.getByTestId('copy-menu').getByRole('button', { name: 'Clear' }).click();
  await page.getByTestId('copy-section-create-table').check();
  await shot('14b-table-copy-menu-light');
  const script = await copied('copy-selected');
  expect(script).toMatch(/^-- Generated by db-audit from cached metadata/);
  expect(script).toContain('\nSET ANSI_NULLS ON\nGO\nSET QUOTED_IDENTIFIER ON\nGO\nCREATE TABLE [dbo].[OrderLog] (\n');
  expect(script).toMatch(/\nGO\n$/);
  await page.keyboard.press('Escape');
});

/** Filters the open object list and ticks one object of it. */
async function tick(filter: string, name: string) {
  await page.getByPlaceholder(/^Filter /).fill(filter);
  await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
}

/** Ticks dbo.usp_PlaceOrder, dbo.OrderLog and dbo.Member_Card, on two list pages. */
async function tickThree() {
  await page.getByTestId('nav-tables').click();
  await tick('OrderLog', 'dbo.OrderLog');
  await tick('Member', 'dbo.Member_Card');
  await page.getByTestId('nav-procedures').click();
  await tick('PlaceOrder', 'dbo.usp_PlaceOrder');
}

test('object lists: select all follows the filter, a tick does not open the object', async () => {
  await page.getByTestId('nav-procedures').click();
  const rows = page.getByTestId('object-table').locator('tbody tr');
  const bar = page.getByTestId('selection-bar');
  const all = page.getByTestId('select-all');
  await expect(rows.nth(3)).toBeVisible();
  const total = await rows.count();
  await expect(bar).toHaveCount(0);

  await page.getByPlaceholder('Filter procedures…').fill('Archive');
  await expect.poll(() => rows.count()).toBeLessThan(total);
  const matching = await rows.count();
  expect(matching).toBeGreaterThan(1);
  await all.check();
  await expect(page).toHaveURL(/\/procedures\?q=Archive$/);
  await expect(bar).toContainText(`${matching} selected: ${matching} procedures`);
  await expect(bar).not.toContainText('in this list');

  // without the filter the same ones are ticked, and only part of the list is
  await page.getByPlaceholder('Filter procedures…').fill('');
  await expect(rows).toHaveCount(total);
  await expect(page.getByTestId('select-object').and(page.locator(':checked'))).toHaveCount(matching);
  expect(await all.evaluate((el: HTMLInputElement) => el.indeterminate && !el.checked)).toBe(true);

  // one more from another filter; clearing that filter's rows keeps the rest
  await tick('PlaceOrder', 'dbo.usp_PlaceOrder');
  await expect(page).toHaveURL(/\/procedures\?q=PlaceOrder$/);
  await expect(bar).toContainText(`${matching + 1} selected`);
  await expect(bar).toContainText(`${matching} not in this list`);
  await all.uncheck();
  await expect(bar).toContainText(`${matching} selected`);
  await expect(bar).toContainText('none in this list');

  // the whole cell belongs to the tick box, the rest of the row opens the object
  await rows.first().locator('td').first().click({ position: { x: 3, y: 3 } });
  await expect(bar).toContainText(`${matching + 1} selected`);
  await expect(page).toHaveURL(/\/procedures\?q=PlaceOrder$/);
  await rows.first().locator('td').nth(2).click();
  await expect(page.getByTestId('detail-title')).toContainText('usp_PlaceOrder');
  await page.goBack();
  await expect(bar).toContainText(`${matching + 1} selected`);
  await page.getByTestId('selection-clear').click();
  await expect(bar).toHaveCount(0);
});

test('copy several objects from different lists, in both formats', async () => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await tickThree();
  const bar = page.getByTestId('selection-bar');
  const menu = page.getByTestId('copy-menu');
  await expect(bar).toContainText('3 selected: 1 procedure, 2 tables');
  await expect(bar).toContainText('2 not in this list');
  const { definition } = (await detailFromApi('objects/procedure/dbo/usp_PlaceOrder')) as { definition: string };

  await page.getByTestId('copy-menu-button').click();
  await expect(page.getByTestId('copy-all')).toBeEnabled();
  await expect(page.getByTestId('copy-section-code')).toBeChecked();
  await expect(page.getByTestId('copy-section-create-table')).toBeChecked();
  await shot('14c-multi-copy-menu-light');
  const md = await copied('copy-all');
  expect(md.match(/^# .*/gm)!.filter((l) => l.startsWith('# dbo.'))).toEqual(['# dbo.usp_PlaceOrder', '# dbo.Member_Card', '# dbo.OrderLog']);
  expect(md).toContain(`\`\`\`sql\n${definition}`);
  expect(md.match(/^- \*\*Connection:\*\* .*AuditDemo$/gm)).toHaveLength(3);

  await menu.getByRole('button', { name: 'SQL', exact: true }).click();
  const sql = await copied('copy-all');
  expect(sql).toContain(`\nGO\n${definition}`);
  const at = ['\n-- \n-- === Code ===', '\n-- dbo.Member_Card\n', 'CREATE TABLE [dbo].[Member_Card]', '\n-- dbo.OrderLog\n', 'CREATE TABLE [dbo].[OrderLog]'].map((t) => sql.indexOf(t));
  expect(sql).toMatch(/^-- dbo\.usp_PlaceOrder\n/);
  expect(Math.min(...at)).toBeGreaterThan(0);
  expect(at).toEqual([...at].sort((a, b) => a - b));

  // only code and CREATE TABLE; a section that only some have says how many objects are copied
  await menu.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByTestId('copy-selected')).toBeDisabled();
  await page.getByTestId('copy-section-code').check();
  await expect(page.getByTestId('copy-selected')).toHaveText('Copy selected (1 of 3)');
  await page.getByTestId('copy-section-create-table').check();
  await expect(page.getByTestId('copy-selected')).toHaveText('Copy selected');
  const script = await copied('copy-selected');
  expect(script.match(/^-- === .* ===$/gm)).toEqual(['-- === Code ===', '-- === CREATE TABLE script (generated) ===', '-- === CREATE TABLE script (generated) ===']);
  expect(script).toContain(definition);
  expect(script).not.toContain('=== Overview ===');
  await menu.getByRole('button', { name: 'Markdown' }).click();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('a failing detail is named, can be retried, and the rest can still be copied', async () => {
  await page.reload(); // drops the selection and the cached details
  await expect(page.getByTestId('selection-bar')).toHaveCount(0);
  await tickThree();
  const requests: string[] = [];
  let fail = true;
  await page.route(/\/objects\/[a-z]+\/dbo\//, (r) => {
    const url = r.request().url();
    requests.push(url);
    return fail && url.endsWith('/table/dbo/OrderLog') ? r.fulfill({ status: 500, json: { error: 'cache is locked' } }) : r.continue();
  });
  expect(requests).toEqual([]);
  await page.getByTestId('copy-menu-button').click();
  const failed = page.getByTestId('copy-failed');
  await expect(failed).toContainText('1 of 3 could not be loaded');
  await expect(failed).toContainText('dbo.OrderLog: cache is locked');
  expect(requests).toHaveLength(3);
  await expect(page.getByTestId('copy-all')).toHaveText('Copy all (2 of 3)');
  await shot('14d-multi-copy-failed-light');
  const some = await copied('copy-all');
  expect(some.match(/^# dbo\..*/gm)).toEqual(['# dbo.usp_PlaceOrder', '# dbo.Member_Card']);
  // Chromium logs the failed response itself
  expect(problems.splice(0).every((p) => p.includes('status of 500') && p.endsWith('/table/dbo/OrderLog'))).toBe(true);

  fail = false;
  await page.getByTestId('copy-retry').click();
  await expect(page.getByTestId('copy-all')).toHaveText('Copy all');
  await expect(failed).toHaveCount(0);
  expect(requests).toHaveLength(4); // only the failed one again
  const all = await copied('copy-all');
  expect(all.match(/^# dbo\..*/gm)).toEqual(['# dbo.usp_PlaceOrder', '# dbo.Member_Card', '# dbo.OrderLog']);
  await page.unroute(/\/objects\/[a-z]+\/dbo\//);
  await page.keyboard.press('Escape');
});

test('copying many objects: progress, limited concurrency, closing stops it, cap of 200 (responses mocked)', async () => {
  const summary = (i: number) => ({
    kind: 'procedure',
    schema: 'bulk',
    name: `usp_${String(i).padStart(3, '0')}`,
    createDate: '2024-01-01T00:00:00Z',
    modifyDate: '2024-01-01T00:00:00Z',
    hasDefinition: true,
    isEncrypted: false,
    referencesCount: 0,
    referencedByCount: 0,
  });
  let running = 0;
  let most = 0;
  let requests = 0;
  await page.route(/\/api\/connections\/[^/]+\/objects$/, (r) => r.fulfill({ json: Array.from({ length: 201 }, (_, i) => summary(i)) }));
  await page.route(/\/objects\/procedure\/bulk\//, async (r) => {
    requests++;
    most = Math.max(most, ++running);
    await new Promise((res) => setTimeout(res, 60));
    running--;
    const name = /usp_\d+$/.exec(r.request().url())![0];
    const detail = { ...summary(Number(name.slice(4))), definition: `CREATE PROCEDURE bulk.${name} AS\nSELECT 1;`, details: {}, references: [], referencedBy: [], jobsUsing: [], analysis: null, ai: null, fetchedAt: null };
    await r.fulfill({ json: detail });
  });
  await page.reload();
  const bar = page.getByTestId('selection-bar');
  const button = page.getByTestId('copy-menu-button');
  await page.getByPlaceholder('Filter procedures…').fill('');
  await page.getByTestId('select-all').check();
  await expect(bar).toContainText('201 selected: 201 procedures');
  await expect(bar).toContainText('the limit is 200 objects');
  await expect(button).toBeDisabled();
  await shot('14e-multi-copy-cap-light');

  await page.getByRole('checkbox', { name: 'Select bulk.usp_000' }).uncheck();
  await expect(bar).not.toContainText('limit');
  expect(requests).toBe(0); // ticking loads nothing
  await button.click();
  await expect(page.getByTestId('copy-loading')).toContainText(/Loading [1-9]\d* of 200/);
  await expect(page.getByTestId('copy-all')).toBeDisabled();
  await shot('14f-multi-copy-loading-light');

  await page.keyboard.press('Escape');
  await page.waitForTimeout(200); // the ones in flight
  const stopped = requests;
  expect(stopped).toBeLessThan(200);
  await page.waitForTimeout(300);
  expect(requests).toBe(stopped);

  await button.click();
  await expect(page.getByTestId('copy-all')).toBeEnabled();
  await expect(page.getByTestId('copy-all')).toHaveText('Copy all');
  expect(requests).toBe(200); // the cached ones are not loaded again
  expect(most).toBeLessThanOrEqual(6);
  const text = await copied('copy-all');
  expect(text.match(/^# bulk\.usp\\?_\d+$/gm)).toHaveLength(200);

  await page.unroute(/\/api\/connections\/[^/]+\/objects$/);
  await page.unroute(/\/objects\/procedure\/bulk\//);
  await page.reload();
  await expect(bar).toHaveCount(0);
});

/**
 * Opens the copy menu for three mocked procedures while a mocked run is running. `end` ends the run and changes the
 * definitions from 'old' to 'new'; detail responses of the `held` version (with 'new' also the object list) wait for
 * `release`.
 */
async function openMenuDuringRun(held: 'old' | 'new') {
  const names = ['usp_a', 'usp_b', 'usp_c'];
  const summary = (name: string) => ({
    kind: 'procedure',
    schema: 'bulk',
    name,
    createDate: '2024-01-01T00:00:00Z',
    modifyDate: '2024-01-01T00:00:00Z',
    hasDefinition: true,
    isEncrypted: false,
    referencesCount: 0,
    referencedByCount: 0,
  });
  const run = {
    id: 'mocked-run',
    connectionId: 'mocked',
    startedAt: '2024-01-01T00:00:00Z',
    request: { segments: 'all', mode: 'full' },
    counts: {},
    warnings: [],
    warningDetails: [],
  };
  const finished = { ...run, status: 'succeeded', finishedAt: '2024-01-01T00:01:00Z', progress: { phase: 'done', done: 1, total: 1 } };
  const running = { ...run, status: 'running', finishedAt: null, progress: { phase: 'procedures', done: 1, total: 3 } };
  let ended = false;
  let listed = false;
  let invalidations = 0;
  let release = () => {};
  const released = new Promise<void>((res) => (release = res));
  const requests: string[] = [];
  await page.route(/\/api\/connections\/[^/]+\/objects$/, async (r) => {
    if (ended) invalidations++;
    if (ended && held === 'new') await released;
    await r.fulfill({ json: names.map(summary) });
  });
  await page.route(/\/api\/connections\/[^/]+\/refresh$/, (r) => r.fulfill({ json: [listed ? finished : running] }));
  // asked by the refresh dialog only
  await page.route(/\/refresh\/mocked-run$/, async (r) => {
    const last = ended; // `end` may be called while this response is on its way
    await r.fulfill({ json: last ? finished : running });
    if (last) listed = true;
  });
  await page.route(/\/objects\/procedure\/bulk\//, async (r) => {
    const name = /usp_\w+$/.exec(r.request().url())![0];
    const version = ended ? 'new' : 'old';
    requests.push(`${version} ${name}`);
    if (version === held) await released;
    await r.fulfill({
      json: { ...summary(name), definition: `CREATE PROCEDURE bulk.${name} AS\nSELECT '${version} ${name}';`, details: {}, references: [], referencedBy: [], jobsUsing: [], analysis: null, ai: null, fetchedAt: null },
    });
  });
  await page.reload();
  await expect(page.getByTestId('refresh-button')).toContainText('Refreshing');
  await page.getByTestId('select-all').check();
  await page.getByTestId('copy-menu-button').click();
  return {
    requests,
    /** since the end of the run; each one requests the object list again */
    invalidations: () => invalidations,
    /** `inDialog`: the refresh dialog is open and sees the end of the run before the list of runs has it */
    end: (inDialog = false) => {
      ended = true;
      listed = !inDialog;
    },
    release,
    /** copies everything: only new definitions, and each new detail was requested `times` times */
    expectNewCopied: async (times = 1) => {
      const text = await copied('copy-all');
      for (const n of names) expect(text).toContain(`SELECT 'new ${n}';`);
      expect(text).not.toContain("SELECT 'old");
      await page.waitForTimeout(500);
      expect([...requests].sort()).toEqual([...names.flatMap((n) => Array(times).fill(`new ${n}`)), ...names.map((n) => `old ${n}`)]);
    },
    cleanUp: async () => {
      await page.unroute(/\/api\/connections\/[^/]+\/objects$/);
      await page.unroute(/\/api\/connections\/[^/]+\/refresh$/);
      await page.unroute(/\/refresh\/mocked-run$/);
      await page.unroute(/\/objects\/procedure\/bulk\//);
      await page.reload();
      await expect(page.getByTestId('selection-bar')).toHaveCount(0);
    },
  };
}

test('a refresh that ends while the copy menu is open: the new details are loaded and copied (responses mocked)', async () => {
  const { requests, end, release, expectNewCopied, cleanUp } = await openMenuDuringRun('new');
  const all = page.getByTestId('copy-all');
  await expect(all).toBeEnabled();
  expect(await copied('copy-all')).toContain("SELECT 'old usp_a';");
  expect([...requests].sort()).toEqual(['old usp_a', 'old usp_b', 'old usp_c']);

  // the next poll of the runs sees the end of the run; the menu stays open
  end();
  await expect(page.getByTestId('copy-loading')).toContainText('Loading 0 of 3');
  await expect(all).toBeDisabled();
  await expect(page.getByTestId('copy-selected')).toBeDisabled();
  release();
  await expect(all).toBeEnabled();
  await expectNewCopied();
  await cleanUp();
});

test('a refresh that ends after the copy menu was closed while loading: late old details are not reused (responses mocked)', async () => {
  const { requests, end, release, expectNewCopied, cleanUp } = await openMenuDuringRun('old');
  await expect.poll(() => requests.length).toBe(3);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('copy-menu')).toHaveCount(0);

  const refetched = page.waitForRequest(/\/api\/connections\/[^/]+\/objects$/); // the end of the run was seen
  end();
  await refetched;
  release();
  await page.waitForTimeout(200); // the old responses arrive
  await page.getByTestId('copy-menu-button').click();
  await expect(page.getByTestId('copy-all')).toBeEnabled();
  await expectNewCopied();
  await cleanUp();
});

test('two invalidations while the details load again: no failures, only new details are copied (responses mocked)', async () => {
  const { invalidations, end, release, expectNewCopied, cleanUp } = await openMenuDuringRun('new');
  const menu = page.getByTestId('copy-menu');
  await expect(page.getByTestId('copy-all')).toBeEnabled();
  // with the keyboard, the copy menu stays open behind the dialog
  await page.getByTestId('refresh-button').press('Enter');
  await expect(page.getByTestId('refresh-run-view')).toHaveAttribute('data-status', 'running');
  await expect(menu).toBeVisible();
  // also notices a failure that is only shown for a moment
  await page.evaluate(() => {
    const look = () => {
      if (document.querySelector('[data-testid="copy-failed"]')) document.body.dataset.copyFailed = 'true';
    };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
  });

  // the dialog and then the list of runs see the end, and both invalidate
  end(true);
  await expect.poll(invalidations).toBe(2);
  await expect(page.getByTestId('copy-loading')).toContainText('Loading 0 of 3');
  release();
  await expect(page.getByTestId('copy-all')).toBeEnabled();
  await page.getByRole('button', { name: 'Close', exact: true }).press('Enter');
  await expect(page.getByTestId('refresh-dialog')).toHaveCount(0);
  await expectNewCopied(2);
  await expect(page.locator('body')).not.toHaveAttribute('data-copy-failed');
  await cleanUp();
});

test('jobs list -> Agent job detail with steps and executions', async () => {
  await page.getByTestId('nav-jobs').click();
  const table = page.getByTestId('jobs-table');
  await expect(table.locator('tbody tr').first()).toBeVisible();
  await shot('15-jobs-light');
  await table.locator('tbody tr').filter({ hasText: 'AuditDemo - Nightly Maintenance' }).first().click();
  await expect(page.getByTestId('detail-title')).toHaveText('AuditDemo - Nightly Maintenance');
  await expect(page.getByTestId('step-card')).toHaveCount(2);
  await expect(page.getByTestId('step-flow')).toContainText('on success');
  await shot('16-job-steps-light');
  const { steps } = (await detailFromApi(`jobs/${/\/jobs\/([^/?]+)/.exec(page.url())![1]}`)) as { steps: Array<{ name: string; command: string }> };
  await page.getByTestId('copy-menu-button').click();
  const all = await copied('copy-all');
  expect(all).toMatch(/^# Job: AuditDemo - Nightly Maintenance\n\n## Overview\n/);
  for (const [i, st] of steps.entries()) {
    expect(all).toContain(`### Step ${i + 1}: `);
    expect(all).toContain(st.command);
  }
  expect(all).toContain('\n## Executions\n');
  await page.keyboard.press('Escape');
  expect(await copied('copy-code')).toBe(steps[0].command); // only the first step is open
  await page.getByRole('tab', { name: /Executions/ }).click();
  const ex = page.getByTestId('executions-table');
  await expect(ex.locator('tbody tr').first()).toBeVisible();
  await ex.locator('tbody tr.clickable').first().click();
  await expect(page.getByTestId('execution-message')).toBeVisible();
  await shot('17-job-executions-light');
});

test('graph page: nodes render, clicking a node opens the side panel, focus search', async () => {
  await page.getByTestId('nav-graph').click();
  await waitForGraph();
  await page.getByTestId('graph-focus-search').fill('usp_NightlyBatch');
  await page.getByRole('option', { name: /usp_NightlyBatch/ }).first().click();
  await expect(page.getByTestId('graph-focus-chip')).toContainText('usp_NightlyBatch');
  await waitForGraph();
  await page.getByTestId('graph-node').filter({ hasText: 'usp_ArchiveOrders' }).first().click();
  const side = page.getByTestId('graph-side-panel');
  await expect(side).toBeVisible();
  await expect(side).toContainText('usp_ArchiveOrders');
  await expect(side.getByRole('link', { name: 'Open details' })).toBeVisible();
  await shot('18-graph-focus-light');
});

test('quick search jumps to an object', async () => {
  await page.locator('body').click({ position: { x: 5, y: 600 } });
  await page.keyboard.press('/');
  const input = page.getByTestId('quick-search-input');
  await expect(input).toBeFocused();
  await input.fill('nightbatch');
  await expect(page.getByTestId('quick-search-item').first()).toContainText('usp_NightlyBatch');
  await shot('19-quick-search-light');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toContainText('usp_NightlyBatch');
});

test('switch to AuditArchive with the switcher, refresh it and see its data', async () => {
  await page.getByTestId('nav-tables').click();
  await tick('OrderLog', 'dbo.OrderLog');
  await expect(page.getByTestId('selection-bar')).toContainText('1 selected: 1 table');
  await page.getByTestId('conn-switcher').click();
  await page.getByTestId('conn-option').filter({ hasText: ARCHIVE }).click();
  await expect(page.getByTestId('breadcrumb')).toContainText(ARCHIVE);
  await page.getByTestId('nav-overview').click();
  await expect(page.getByTestId('first-refresh')).toBeVisible();
  await page.getByTestId('first-refresh-button').click();
  await runRefreshFromDialog('Incremental');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByTestId('overview-page')).toBeVisible();
  await expect(page.getByTestId('conn-switcher')).toContainText('AuditArchive');
  await page.getByTestId('nav-tables').click();
  await expect(page.getByTestId('object-table').locator('tbody tr').first()).toBeVisible();
  await shot('20-archive-tables-light');
  // the selection belongs to one connection
  await expect(page.getByTestId('selection-bar')).toHaveCount(0);
  await page.getByTestId('select-object').first().check();
  await expect(page.getByTestId('selection-bar')).toContainText('1 selected');
  // and back
  await page.getByTestId('conn-switcher').click();
  await page.getByTestId('conn-option').filter({ hasText: DEMO }).click();
  await expect(page.getByTestId('breadcrumb')).toContainText(DEMO);
  await expect(page.getByTestId('object-table').locator('tbody tr').first()).toBeVisible();
  await expect(page.getByTestId('selection-bar')).toHaveCount(0);
});

test('settings page', async () => {
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('ai-settings')).toBeVisible();
  await expect(page.getByTestId('ai-settings')).toContainText('not configured');
  await expect(page.getByTestId('ai-model')).toHaveValue(/claude/);
  await shot('21-settings-light');
});

test('dark mode toggle (persisted)', async () => {
  await page.getByTestId('theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await shot('22-settings-dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByTestId('nav-overview').click();
  await expect(page.getByTestId('overview-page')).toBeVisible();
  await shot('23-overview-dark');
  await page.getByTestId('nav-procedures').click();
  await page.getByPlaceholder('Filter procedures…').fill('PlaceOrder');
  await page.getByTestId('object-table').locator('tbody tr').first().click();
  await expect(page.getByTestId('explain-code')).toBeVisible();
  const node = page.getByTestId('explain-outline').getByTestId('outline-node').filter({ hasText: 'UPDATE dbo.Member_Card' }).first();
  if (await node.count()) await node.click();
  await shot('24-procedure-explain-dark');
  await page.getByTestId('nav-graph').click();
  await page.getByTestId('graph-focus-search').fill('usp_NightlyBatch');
  await page.getByRole('option', { name: /usp_NightlyBatch/ }).first().click();
  await waitForGraph();
  await shot('25-graph-dark');
  await page.getByTestId('nav-jobs').click();
  await page.getByTestId('jobs-table').locator('tbody tr').filter({ hasText: 'AuditDemo - Nightly Maintenance' }).first().click();
  await expect(page.getByTestId('step-card').first()).toBeVisible();
  await shot('26-job-dark');
});
