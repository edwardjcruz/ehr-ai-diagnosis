/** Writes a patient's records as short numbered lines for the model. */

import { details, documentText, resultIds, type Category } from '../fhir';
import { rangeText } from '../presenters';
import type { StoredRecord } from '../records';

const MAX_CHARACTERS = 60_000;
const MAX_DOCUMENT_CHARACTERS = 4_000;

const LABELS: Record<Category, string> = {
  lab: 'Lab result',
  visit: 'Visit',
  medication: 'Medication',
  document: 'Document',
  vital: 'Vital sign',
  condition: 'Condition',
  allergy: 'Allergy',
  immunization: 'Immunization',
  appointment: 'Appointment',
  other: 'Observation',
};
// These lists are short and matter to most questions, so they are never cut first.
const KEEP_FIRST: Category[] = ['condition', 'allergy', 'medication', 'appointment'];

export interface AiContext {
  text: string;
  /** A reference such as "R3", with the record it stands for and the line the model sees. */
  sources: Map<string, { record: StoredRecord; line: string }>;
  total: number;
}

/** Stop text from closing the tag around it and posing as the app. */
export const withoutTags = (text: string): string => text.replaceAll('<', '‹').replaceAll('>', '›');

function describe(record: StoredRecord): string {
  const parts = [record.date_text || 'no date', LABELS[record.category], record.title];
  if (record.status) parts.push(`status: ${record.status}`);
  if (record.value_text) parts.push(`result: ${record.value_text} ${record.unit}`.trim());
  const limits = rangeText(record);
  if (limits) parts.push(`reference range: ${limits} ${record.unit}`.trim());
  if (record.flag) parts.push(record.flag === 'normal' ? 'within range' : `flagged ${record.flag}`);
  for (const { label, value } of details(record.raw)) parts.push(`${label.toLowerCase()}: ${value}`);
  parts.push(`from: ${record.source}`);
  const text = documentText(record.raw).slice(0, MAX_DOCUMENT_CHARACTERS);
  if (text) parts.push(`text: ${text.split(/\s+/).join(' ')}`);
  return withoutTags(parts.join(' | '));
}

/** Number the records, newest first, up to the size limit. */
export function buildContext(records: StoredRecord[]): AiContext {
  // A panel only repeats its results, and claims should point at the result itself.
  const useful = records.filter(
    (record) => record.resource_type !== 'DiagnosticReport' || resultIds(record.raw).length === 0,
  );
  const isFirst = (record: StoredRecord) => KEEP_FIRST.includes(record.category);
  const ordered = [...useful.filter(isFirst), ...useful.filter((record) => !isFirst(record))];

  const sources: AiContext['sources'] = new Map();
  let size = 0;
  for (const record of ordered) {
    const line = describe(record);
    size += line.length + 10;
    if (size > MAX_CHARACTERS) break;
    sources.set(`R${sources.size + 1}`, { record, line });
  }
  const text = [...sources].map(([reference, { line }]) => `[${reference}] ${line}`).join('\n');
  return { text, sources, total: useful.length };
}
