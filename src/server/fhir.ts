/**
 * Reads the FHIR R4 resources this app shows.
 *
 * Input comes from systems we don't control, so every reader accepts missing or odd fields.
 */

import { Parser } from 'htmlparser2';

export const CATEGORIES = [
  'lab', 'visit', 'medication', 'document', 'vital', 'condition', 'allergy', 'immunization', 'appointment', 'other',
] as const; // prettier-ignore
export type Category = (typeof CATEGORIES)[number];
export type Flag = '' | 'normal' | 'high' | 'low' | 'abnormal';
export type Json = Record<string, unknown>;

export interface ParsedRecord {
  resource_type: string;
  fhir_id: string;
  category: Category;
  title: string;
  code: string;
  status: string;
  /** A full date for sorting. */
  date: string | null;
  /** The date with the precision that was written. */
  date_text: string;
  value: number | null;
  value_text: string;
  unit: string;
  range_low: number | null;
  range_high: number | null;
  flag: Flag;
  raw: Json;
}

export interface ParsedPatient {
  given_name: string;
  family_name: string;
  birth_date: string | null;
  gender: string;
}

const MAX_DOCUMENT_CHARACTERS = 20_000;

export function asObject(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

export function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return value === undefined || value === null ? [] : [value];
}

export const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export const formatNumber = (value: number): string => String(Number(value.toFixed(Math.abs(value) < 10 ? 2 : 1)));

const codings = (concept: unknown): Json[] => asList(asObject(concept).coding).map(asObject);

function conceptText(concept: unknown): string {
  const text = asText(asObject(concept).text);
  return (
    text ||
    codings(concept)
      .map((coding) => asText(coding.display))
      .find(Boolean) ||
    ''
  );
}

const conceptCode = (concept: unknown): string =>
  codings(concept)
    .map((coding) => asText(coding.code))
    .find(Boolean) ?? '';

/** Every code in a list of CodeableConcepts. */
const codes = (concepts: unknown): string[] =>
  asList(concepts).flatMap((concept) => codings(concept).map((coding) => asText(coding.code)));

/** Drop terminology notation, such as "(disorder)" or "[Mass/volume]". */
function tidyTitle(text: string): string {
  return text
    .replace(/\s*\((?:disorder|procedure|finding|situation)\)$/, '')
    .replace(/\s*\[[^\]]*\]/g, '')
    .replace(/\s+by Automated count$/, '')
    .trim()
    .slice(0, 300);
}

function parseDate(value: unknown): { date: string | null; text: string } {
  const text = asText(value).slice(0, 10);
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(text);
  if (match) {
    const date = `${match[1]}-${match[2] ?? '01'}-${match[3] ?? '01'}`;
    const parsed = new Date(`${date}T00:00:00Z`);
    // JavaScript turns February 31 into March 3, so compare with what was written.
    const isReal = !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
    if (isReal && match[1] !== '0000') return { date, text };
  }
  return { date: null, text: '' };
}

const display = (reference: unknown): string => asText(asObject(reference).display);

export function parsePatient(resource: Json): ParsedPatient {
  const names = asList(resource.name).map(asObject);
  const name = names.find((item) => item.use === 'official') ?? names[0] ?? {};
  let given = asList(name.given).map(asText).filter(Boolean).join(' ');
  const family = asText(name.family);
  if (!given && !family) given = asText(name.text) || 'Unnamed patient';
  return {
    given_name: given.slice(0, 200),
    family_name: family.slice(0, 200),
    birth_date: parseDate(resource.birthDate).date,
    gender: asText(resource.gender).slice(0, 20),
  };
}

function quantity(value: unknown): { number: number | null; unit: string } {
  const { value: number, unit, code } = asObject(value);
  return { number: asNumber(number), unit: asText(unit) || asText(code) };
}

/** The two parts of a blood pressure, or null when either is missing. */
export function bloodPressure(resource: Json): { systolic: number; diastolic: number } | null {
  let systolic: number | null = null;
  let diastolic: number | null = null;
  for (const component of asList(resource.component).map(asObject)) {
    const componentCodes = codes(component.code);
    const { number } = quantity(component.valueQuantity);
    if (componentCodes.includes('8480-6')) systolic = number ?? systolic;
    if (componentCodes.includes('8462-4')) diastolic = number ?? diastolic;
  }
  return systolic === null || diastolic === null ? null : { systolic, diastolic };
}

/** The normal range and its position, only when its unit matches the result's unit. */
export function readRange(resource: Json, unit: string): { low: number | null; high: number | null; index: number } {
  for (const [index, item] of asList(resource.referenceRange).map(asObject).entries()) {
    const kind = codes(item.type);
    if (kind.length > 0 && !kind.includes('normal')) continue;
    const low = quantity(item.low);
    const high = quantity(item.high);
    if ([low.unit, high.unit].some((other) => other && unit && other !== unit)) continue;
    if (low.number !== null || high.number !== null) return { low: low.number, high: high.number, index };
  }
  return { low: null, high: null, index: -1 };
}

export const INTERPRETATIONS = new Map<string, Flag>([
  ['N', 'normal'],
  ['H', 'high'],
  ['HH', 'high'],
  ['HU', 'high'],
  ['L', 'low'],
  ['LL', 'low'],
  ['LU', 'low'],
  ['A', 'abnormal'],
  ['AA', 'abnormal'],
]);

/** Prefer the lab's own interpretation, then compare with the range on the result. */
function readFlag(resource: Json, value: number | null, low: number | null, high: number | null): Flag {
  for (const code of codes(resource.interpretation)) {
    const flag = INTERPRETATIONS.get(code);
    if (flag) return flag;
  }
  if (value === null || (low === null && high === null)) return '';
  if (low !== null && value < low) return 'low';
  if (high !== null && value > high) return 'high';
  return 'normal';
}

interface Fields extends Partial<ParsedRecord> {
  category: Category;
  dateSource: unknown;
}

function observationFields(resource: Json): Fields {
  const categories = codes(resource.category);
  const category = categories.includes('laboratory') ? 'lab' : categories.includes('vital-signs') ? 'vital' : 'other';
  const dateSource = resource.effectiveDateTime || asObject(resource.effectivePeriod).start;

  const pressure = bloodPressure(resource);
  if (pressure) {
    return {
      category,
      dateSource,
      value: pressure.systolic,
      value_text: `${Math.round(pressure.systolic)}/${Math.round(pressure.diastolic)}`,
      unit: 'mmHg',
    };
  }

  const { number: value, unit } = quantity(resource.valueQuantity);
  const { low, high } = readRange(resource, unit);
  const text =
    value === null ? conceptText(resource.valueCodeableConcept) || asText(resource.valueString) : formatNumber(value);
  return {
    category,
    dateSource,
    value,
    value_text: text.slice(0, 300),
    unit: unit.slice(0, 60),
    range_low: low,
    range_high: high,
    flag: readFlag(resource, value, low, high),
  };
}

/** The columns for one resource, or null for a type the app doesn't show. */
function fieldsFor(resource: Json): (Fields & { title: string; codeSource: unknown }) | null {
  const { code } = resource;
  const title = conceptText(code);

  switch (resource.resourceType) {
    case 'Observation':
      return { title, codeSource: code, ...observationFields(resource) };
    case 'DiagnosticReport': {
      const isLab = codes(resource.category).includes('LAB') || asList(resource.result).length > 0;
      return {
        title,
        codeSource: code,
        category: isLab ? 'lab' : 'document',
        dateSource: resource.effectiveDateTime || asObject(resource.effectivePeriod).start || resource.issued,
      };
    }
    case 'Encounter': {
      const type = asList(resource.type)[0];
      return {
        title: conceptText(type) || 'Visit',
        codeSource: type,
        category: 'visit',
        dateSource: asObject(resource.period).start,
      };
    }
    case 'MedicationRequest':
      return {
        title: conceptText(resource.medicationCodeableConcept) || display(resource.medicationReference),
        codeSource: resource.medicationCodeableConcept,
        category: 'medication',
        dateSource: resource.authoredOn,
      };
    case 'DocumentReference':
      return {
        title: asText(resource.description) || conceptText(resource.type),
        codeSource: resource.type,
        category: 'document',
        dateSource: resource.date,
      };
    case 'Condition':
    case 'AllergyIntolerance':
      return {
        title,
        codeSource: code,
        category: resource.resourceType === 'Condition' ? 'condition' : 'allergy',
        dateSource: resource.onsetDateTime || resource.recordedDate,
        status: conceptCode(resource.clinicalStatus),
      };
    case 'Immunization':
      return {
        title: conceptText(resource.vaccineCode),
        codeSource: resource.vaccineCode,
        category: 'immunization',
        dateSource: resource.occurrenceDateTime,
      };
    case 'Appointment': {
      const service = asList(resource.serviceType)[0];
      return {
        title: asText(resource.description) || conceptText(service) || 'Appointment',
        codeSource: service,
        category: 'appointment',
        dateSource: resource.start,
      };
    }
    default:
      return null;
  }
}

/** Turn a FHIR resource into columns, or null if the app should not show it. */
export function parseRecord(input: unknown): ParsedRecord | null {
  const resource = asObject(input);
  const fhirId = asText(resource.id);
  if (!fhirId || fhirId.length > 64) return null;
  if (resource.status === 'entered-in-error') return null;
  if (codes(resource.verificationStatus).includes('entered-in-error')) return null;
  const fields = fieldsFor(resource);
  if (!fields) return null;
  const { dateSource, codeSource, title, status, ...columns } = fields;
  const { date, text } = parseDate(dateSource);
  return {
    value: null,
    value_text: '',
    unit: '',
    range_low: null,
    range_high: null,
    flag: '',
    ...columns,
    resource_type: resource.resourceType as string,
    fhir_id: fhirId,
    title: tidyTitle(title) || 'Untitled record',
    code: conceptCode(codeSource).slice(0, 100),
    status: (status ?? asText(resource.status)).slice(0, 40),
    date,
    date_text: text,
    raw: resource,
  };
}

/** Ids of the observations that a DiagnosticReport contains. */
export function resultIds(report: Json): string[] {
  return asList(report.result).flatMap((reference) => {
    const target = asText(asObject(reference).reference);
    const match = /(?:^|\/)Observation\/([^/]+)/.exec(target);
    return match ? [match[1]!] : [];
  });
}

const BLOCKS = new Set(['p', 'div', 'br', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function htmlToText(html: string): string {
  let text = '';
  let hidden = 0;
  const parser = new Parser({
    onopentagname(name) {
      if (name === 'script' || name === 'style') hidden += 1;
      else if (BLOCKS.has(name)) text += '\n';
    },
    onclosetag(name) {
      if (name === 'script' || name === 'style') hidden -= 1;
    },
    ontext(part) {
      if (hidden === 0) text += part;
    },
  });
  parser.end(html);
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** The text of a document or report, when the resource carries it inline. */
export function documentText(resource: Json): string {
  const attachments = [
    ...asList(resource.content).map((content) => asObject(asObject(content).attachment)),
    ...asList(resource.presentedForm).map(asObject),
  ];
  for (const { contentType, data } of attachments) {
    const kind = asText(contentType).split(';')[0]!;
    if (kind !== 'text/plain' && kind !== 'text/html') continue;
    if (typeof data !== 'string' || !data || !BASE64.test(data)) continue;
    const decoded = Buffer.from(data, 'base64').toString('utf8').replaceAll('\0', '');
    const text = kind === 'text/html' ? htmlToText(decoded) : decoded;
    return text.trim().slice(0, MAX_DOCUMENT_CHARACTERS);
  }
  return asText(resource.conclusion).slice(0, MAX_DOCUMENT_CHARACTERS);
}

/** Label and value pairs that describe a record in plain words. */
export function details(resource: Json): { label: string; value: string }[] {
  const join = (parts: string[]) => parts.filter(Boolean).join(', ');
  const people = (role: string) => join(asList(resource.participant).map((item) => display(asObject(item)[role])));
  const firstOf = (value: unknown) => asList(value)[0];

  const rows: [string, string][] = [];
  switch (resource.resourceType) {
    case 'Encounter':
      rows.push(['Clinician', people('individual')]);
      rows.push(['Location', display(resource.serviceProvider)]);
      rows.push(['Reason', join(asList(resource.reasonCode).map((reason) => tidyTitle(conceptText(reason))))]);
      break;
    case 'MedicationRequest':
      rows.push(['Instructions', asText(asObject(firstOf(resource.dosageInstruction)).text)]);
      rows.push(['Prescribed by', display(resource.requester)]);
      rows.push(['Reason', conceptText(firstOf(resource.reasonCode)) || display(firstOf(resource.reasonReference))]);
      break;
    case 'DocumentReference':
      rows.push(['Author', display(firstOf(resource.author))]);
      rows.push(['Type', conceptText(resource.type)]);
      break;
    case 'Condition':
      rows.push(['Ended', parseDate(resource.abatementDateTime).text]);
      break;
    case 'AllergyIntolerance': {
      const manifestations = asList(resource.reaction).flatMap((item) => asList(asObject(item).manifestation));
      rows.push(['Reaction', join(manifestations.map(conceptText))]);
      rows.push(['Criticality', asText(resource.criticality)]);
      break;
    }
    case 'DiagnosticReport':
      rows.push(['Performed by', display(firstOf(resource.performer))]);
      break;
    case 'Appointment':
      rows.push(['With', people('actor')]);
      break;
  }
  return rows.filter(([, value]) => value).map(([label, value]) => ({ label, value }));
}
