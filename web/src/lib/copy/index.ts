/**
 * Copyable text (Markdown or SQL) for object and job details. Pure string building, no React / DOM.
 *
 * In SQL format only real code is raw; everything else is a comment, GO or SET. A single selected `code` or
 * `create-table` section of one object is returned as is, without any wrapping.
 */
import type { JobDetailView, ObjectDetailView } from '../../api/types';
import { generateCreateTable } from './createTable';
import { renderDocuments, type CopyContext, type CopyDocument, type CopyFormat, type CopySection } from './format';
import { jobDocument } from './job';
import { OBJECT_SECTION_CATALOG, objectDocument } from './object';

export { generateCreateTable } from './createTable';
export { sliceLines } from './format';
export type { CopyContext, CopyFormat, CopySection } from './format';
export { OBJECT_SECTION_CATALOG } from './object';

function sectionList(doc: CopyDocument): CopySection[] {
  return doc.sections.map(({ id, label, note }) => (note === undefined ? { id, label } : { id, label, note }));
}

function render(docs: CopyDocument[], ids: ReadonlySet<string>, format: CopyFormat): string {
  const selected = docs.map((doc) => ({ ...doc, sections: doc.sections.filter((s) => ids.has(s.id)) })).filter((doc) => doc.sections.length);
  return selected.length ? renderDocuments(selected, format) : '';
}

/** Sections that have content for this object, in page order. */
export function objectSections(d: ObjectDetailView): CopySection[] {
  return sectionList(objectDocument(d));
}

/** The sections that at least one object has, from the objectSections of each, in page order. */
export function unionSections(lists: ReadonlyArray<readonly CopySection[]>): CopySection[] {
  return OBJECT_SECTION_CATALOG.flatMap((c) => {
    const found = lists.flatMap((l) => l.filter((s) => s.id === c.id));
    if (!found.length) return [];
    const notes = found.filter((s) => s.note !== undefined);
    if (!notes.length) return [c];
    return [{ ...c, note: found.length === 1 ? notes[0].note : `Not available for ${notes.length} of ${found.length} objects; the copy says why.` }];
  });
}

/** '' when none of `ids` applies to the object. */
export function renderObject(d: ObjectDetailView, ids: Iterable<string>, format: CopyFormat, ctx?: CopyContext): string {
  return renderObjects([d], ids, format, ctx);
}

/** Several objects in one text; ids that do not apply to an object are skipped, and so is an object without any. */
export function renderObjects(list: ObjectDetailView[], ids: Iterable<string>, format: CopyFormat, ctx?: CopyContext): string {
  const selected = new Set(ids);
  if (list.length === 1 && selected.size === 1) {
    const d = list[0];
    if (selected.has('code') && d.kind !== 'table' && d.definition) return d.definition;
    if (selected.has('create-table') && d.kind === 'table') return generateCreateTable(d).sql;
  }
  return render(list.map((d) => objectDocument(d, ctx)), selected, format);
}

export function jobSections(j: JobDetailView): CopySection[] {
  return sectionList(jobDocument(j));
}

/** '' when none of `ids` applies to the job. */
export function renderJob(j: JobDetailView, ids: Iterable<string>, format: CopyFormat, ctx?: CopyContext): string {
  return render([jobDocument(j, ctx)], new Set(ids), format);
}
