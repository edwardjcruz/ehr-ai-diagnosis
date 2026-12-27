/** Writes a patient's records as short numbered lines for the model. */

import { labAverages, type LabAverage } from '../averages';
import { details, documentText, resultIds, type Category } from '../fhir';
import { rangeText } from '../presenters';
import type { StoredRecord } from '../records';

const MAX_CHARACTERS = 60_000;
const MAX_DOCUMENT_CHARACTERS = 4_000;

const LABELS: Record<Category, string> = {
  lab: 'Lab results',
  visit: 'Visits',
  medication: 'Medications',
  document: 'Documents',
  vital: 'Vital signs',
  condition: 'Conditions',
  allergy: 'Allergies',
  immunization: 'Immunizations',
  appointment: 'Appointments',
  other: 'Observations',
};
// Most records have one of these. Leaving them out makes each request shorter and cheaper.
const USUAL_STATUSES = ['final', 'finished', 'completed'];
// These lists are short and matter to most questions, so they are never cut first.
const KEEP_FIRST: Category[] = ['condition', 'allergy', 'medication', 'appointment'];

export const AVERAGES_HEADING = 'Averages calculated by Havenchart';

export interface AiContext {
  text: string;
  /** A reference such as "R3", with its record and everything the model reads about it. */
  sources: Map<string, { record: StoredRecord; heading: string; line: string }>;
  /** A reference such as "A1", with an average that the app calculated. */
  averages: Map<string, { average: LabAverage; line: string }>;
  total: number;
}

/** Stop text from closing the tag around it and posing as the app. */
export const withoutTags = (text: string): string => text.replaceAll('<', '‹').replaceAll('>', '›');

const heading = (record: StoredRecord) => `${record.date_text || 'No date'}, ${LABELS[record.category]}`;

/** One record on one line. Its date and category are in the heading above it. */
function describe(record: StoredRecord, usualSource: string): string {
  const parts = [record.value_text ? `${record.title}: ${record.value_text} ${record.unit}`.trim() : record.title];
  const limits = rangeText(record);
  if (limits) parts.push(`range ${limits}`);
  if (record.flag) parts.push(record.flag === 'normal' ? 'within range' : `flagged ${record.flag}`);
  if (record.status && !USUAL_STATUSES.includes(record.status)) parts.push(record.status);
  for (const { label, value } of details(record.raw)) parts.push(`${label.toLowerCase()}: ${value}`);
  if (record.source !== usualSource) parts.push(`from ${record.source}`);
  const text = documentText(record.raw).slice(0, MAX_DOCUMENT_CHARACTERS);
  if (text) parts.push(`text: ${text.split(/\s+/).join(' ')}`);
  return withoutTags(parts.join(' | '));
}

function describeAverage({ title, value_text, unit, results }: LabAverage): string {
  const [first, last] = [results[0]!, results.at(-1)!];
  const value = `average ${value_text} ${unit}`.trim();
  return withoutTags(`${title}: ${value} | ${results.length} results, ${first.date_text} to ${last.date_text}`);
}

function mostCommon(values: string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

/** Number the records under headings, newest first, up to the size limit. */
export function buildContext(records: StoredRecord[]): AiContext {
  // A panel only repeats its results, and claims should point at the result itself.
  const useful = records.filter(
    (record) => record.resource_type !== 'DiagnosticReport' || resultIds(record.raw).length === 0,
  );
  const isFirst = (record: StoredRecord) => KEEP_FIRST.includes(record.category);
  const ordered = [...useful.filter(isFirst), ...useful.filter((record) => !isFirst(record))];
  const usualSource = mostCommon(useful.map((record) => record.source));

  const groups = new Map<string, { record: StoredRecord; line: string }[]>();
  const averages: AiContext['averages'] = new Map(
    labAverages(records).map((average, index) => [`A${index + 1}`, { average, line: describeAverage(average) }]),
  );
  let size = [...averages.values()].reduce((total, { line }) => total + line.length + 40, 0);
  for (const record of ordered) {
    const line = describe(record, usualSource);
    size += line.length + 40;
    if (size > MAX_CHARACTERS) break;
    const group = groups.get(heading(record)) ?? [];
    groups.set(heading(record), [...group, { record, line }]);
  }

  const sources: AiContext['sources'] = new Map();
  const lines = usualSource ? [withoutTags(`From ${usualSource}, unless a line names another source.`)] : [];
  for (const [title, group] of groups) {
    const heading = withoutTags(title);
    lines.push('', heading);
    for (const { record, line } of group) {
      const reference = `R${sources.size + 1}`;
      lines.push(`[${reference}] ${line}`);
      sources.set(reference, { record, heading, line });
    }
  }
  if (averages.size > 0) lines.push('', AVERAGES_HEADING);
  for (const [reference, { line }] of averages) lines.push(`[${reference}] ${line}`);
  return { text: lines.join('\n'), sources, averages, total: useful.length };
}
