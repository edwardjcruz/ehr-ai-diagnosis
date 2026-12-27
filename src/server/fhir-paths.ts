/**
 * Shows where each field on a record page came from in its FHIR resource.
 *
 * The parser in fhir.ts decides what the app shows. This follows the same order of preference, and
 * the tests compare the two for every demo record.
 */

import {
  asList, asObject, asText, bloodPressure, documentText, INTERPRETATIONS, readRange, resultIds, type Json,
} from './fhir'; // prettier-ignore
import type { StoredRecord } from './records';

export interface FieldSource {
  label: string;
  /** What the app shows. */
  shown: string;
  /** Where it is in the resource, such as "code.coding[0].display". Empty when the app worked it out. */
  path: string;
  /** What the resource holds there. */
  raw: string;
  note: string;
}

const MAX_RAW_CHARACTERS = 60;

/** The value at a path such as "code.coding[0].display". */
export function valueAt(resource: Json, path: string): unknown {
  return path.split('.').reduce<unknown>((parent, step) => {
    const [, name, index] = /^(\w+)(?:\[(\d+)\])?$/.exec(step)!;
    const value = asObject(parent)[name!];
    return index === undefined ? value : asList(value)[Number(index)];
  }, resource);
}

/** The first path that holds text. */
const firstText = (resource: Json, paths: string[]): string =>
  paths.find((path) => asText(valueAt(resource, path))) ?? '';

const codingPaths = (resource: Json, concept: string, field: 'code' | 'display'): string[] =>
  asList(asObject(valueAt(resource, concept)).coding).map((_, index) => `${concept}.coding[${index}].${field}`);

const conceptPaths = (resource: Json, concept: string): string[] => [
  `${concept}.text`,
  ...codingPaths(resource, concept, 'display'),
];

/** The concept that names each type of resource, and the paths of its title and date. */
function naming(resource: Json): { concept: string; title: string[]; date: string[] } {
  const named = (concept: string, date: string[], before: string[] = [], after: string[] = []) => ({
    concept,
    title: [...before, ...conceptPaths(resource, concept), ...after],
    date,
  });
  switch (resource.resourceType) {
    case 'Observation':
      return named('code', ['effectiveDateTime', 'effectivePeriod.start']);
    case 'DiagnosticReport':
      return named('code', ['effectiveDateTime', 'effectivePeriod.start', 'issued']);
    case 'Encounter':
      return named('type[0]', ['period.start']);
    case 'MedicationRequest':
      return named('medicationCodeableConcept', ['authoredOn'], [], ['medicationReference.display']);
    case 'DocumentReference':
      return named('type', ['date'], ['description']);
    case 'Immunization':
      return named('vaccineCode', ['occurrenceDateTime']);
    case 'Appointment':
      return named('serviceType[0]', ['start'], ['description']);
    default:
      return named('code', ['onsetDateTime', 'recordedDate']);
  }
}

export function fieldSources(record: StoredRecord): FieldSource[] {
  const { raw: resource } = record;
  const fields: FieldSource[] = [];
  const add = (label: string, shown: string, path: string, note = '') => {
    if (!shown || (!path && !note)) return;
    const raw = path ? String(valueAt(resource, path)) : '';
    const short = raw.length > MAX_RAW_CHARACTERS ? `${raw.slice(0, MAX_RAW_CHARACTERS)}…` : raw;
    fields.push({ label, shown, path, raw: short, note });
  };

  const { concept, title, date } = naming(resource);
  add('Title', record.title, firstText(resource, title));
  add('Code', record.code, firstText(resource, codingPaths(resource, concept, 'code')));
  add('Date', record.date_text, firstText(resource, date));
  const hasClinicalStatus = ['Condition', 'AllergyIntolerance'].includes(record.resource_type);
  add('Status', record.status, firstText(resource, hasClinicalStatus ? codingPaths(resource, 'clinicalStatus', 'code') : ['status'])); // prettier-ignore

  if (record.resource_type === 'Observation') addResult(record, add);
  add('Instructions', asText(valueAt(resource, 'dosageInstruction[0].text')), 'dosageInstruction[0].text');
  const results = resultIds(resource).length;
  if (record.resource_type === 'DiagnosticReport' && results > 0) {
    add('Results', String(results), 'result[0].reference', 'Each reference names one Observation in the panel.');
  }
  if (record.resource_type === 'DocumentReference' && documentText(resource)) {
    const index = asList(resource.content).findIndex((item) => documentText({ content: [item] }));
    if (index >= 0) add('Text', 'Document text', `content[${index}].attachment.data`, 'Decoded from Base64.');
  }
  return fields;
}

/** The value, range and flag of one Observation. */
function addResult(record: StoredRecord, add: (label: string, shown: string, path: string, note?: string) => void) {
  const { raw: resource } = record;
  const pressure = bloodPressure(resource);
  if (pressure) {
    const component = (code: string) =>
      asList(resource.component).findLastIndex((item) =>
        asList(asObject(asObject(item).code).coding).some((coding) => asObject(coding).code === code),
      );
    add('Systolic', `${Math.round(pressure.systolic)}`, `component[${component('8480-6')}].valueQuantity.value`);
    add('Diastolic', `${Math.round(pressure.diastolic)}`, `component[${component('8462-4')}].valueQuantity.value`);
    return;
  }

  const isNumber = record.value !== null;
  const text = firstText(resource, [...conceptPaths(resource, 'valueCodeableConcept'), 'valueString']);
  add('Value', record.value_text, isNumber ? 'valueQuantity.value' : text);
  add('Unit', record.unit, firstText(resource, ['valueQuantity.unit', 'valueQuantity.code']));

  const { index } = readRange(resource, record.unit);
  if (record.range_low !== null) add('Range starts at', String(record.range_low), `referenceRange[${index}].low.value`);
  if (record.range_high !== null)
    add('Range ends at', String(record.range_high), `referenceRange[${index}].high.value`);

  const interpretation = asList(resource.interpretation)
    .flatMap((_, item) => codingPaths(resource, `interpretation[${item}]`, 'code'))
    .find((path) => INTERPRETATIONS.has(asText(valueAt(resource, path))));
  add('Flag', record.flag, interpretation ?? '', interpretation ? '' : 'The app compared the value with the range.');
}
