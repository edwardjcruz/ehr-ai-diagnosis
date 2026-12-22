import { describe, expect, test } from 'vitest';
import { documentText, parsePatient, parseRecord, resultIds, type Json } from '@/server/fhir';

const observation = (fields: Json = {}): Json => ({
  resourceType: 'Observation',
  id: 'o1',
  status: 'final',
  category: [{ coding: [{ code: 'laboratory' }] }],
  code: { coding: [{ system: 'http://loinc.org', code: '18262-6' }], text: 'LDL Cholesterol' },
  effectiveDateTime: '2026-08-02T23:30:00-05:00',
  ...fields,
});
const mg = (value: number) => ({ value, unit: 'mg/dL' });

describe('results', () => {
  test('reads a lab result', () => {
    const record = parseRecord(observation({ valueQuantity: mg(134.27), referenceRange: [{ high: mg(129) }] }));

    expect(record).toMatchObject({
      category: 'lab',
      code: '18262-6',
      // The calendar day is the one the lab wrote, not the UTC day.
      date: '2026-08-02',
      value: 134.27,
      value_text: '134.3',
      unit: 'mg/dL',
      range_low: null,
      range_high: 129,
      flag: 'high',
    });
  });

  test.each([
    [69, 'low'],
    [70, 'normal'],
    [99, 'normal'],
    [100, 'high'],
  ])('range limits count as normal: %d is %s', (value, flag) => {
    const referenceRange = [{ low: mg(70), high: mg(99) }];

    expect(parseRecord(observation({ valueQuantity: mg(value), referenceRange }))?.flag).toBe(flag);
  });

  test("the lab's own interpretation wins", () => {
    const record = parseRecord(
      observation({
        valueQuantity: mg(90),
        referenceRange: [{ low: mg(70), high: mg(99) }],
        interpretation: [{ coding: [{ code: 'H' }] }],
      }),
    );

    expect(record?.flag).toBe('high');
  });

  test('no range means no flag', () => {
    expect(parseRecord(observation({ valueQuantity: mg(134) }))?.flag).toBe('');
  });

  test('ignores a range in another unit', () => {
    const referenceRange = [{ high: { value: 3.3, unit: 'mmol/L' } }];

    expect(parseRecord(observation({ valueQuantity: mg(134), referenceRange }))).toMatchObject({
      range_high: null,
      flag: '',
    });
  });

  test('ignores a range that is not the normal one', () => {
    const referenceRange = [{ high: mg(100), type: { coding: [{ code: 'treatment' }] } }];

    expect(parseRecord(observation({ valueQuantity: mg(134), referenceRange }))?.flag).toBe('');
  });

  test('reads blood pressure components', () => {
    const record = parseRecord(
      observation({
        category: [{ coding: [{ code: 'vital-signs' }] }],
        component: [
          { code: { coding: [{ code: '8462-4' }] }, valueQuantity: { value: 76 } },
          { code: { coding: [{ code: '8480-6' }] }, valueQuantity: { value: 118 } },
        ],
      }),
    );

    expect(record).toMatchObject({ category: 'vital', value_text: '118/76', value: 118 });
  });

  test('reads a coded result', () => {
    const record = parseRecord(observation({ valueCodeableConcept: { text: 'Negative' } }));

    expect(record).toMatchObject({ value: null, value_text: 'Negative' });
  });
});

test.each([
  ['2019', '2019-01-01'],
  ['2019-03', '2019-03-01'],
  ['2019-02-31', null],
  ['x', null],
])('reads the date %s as %s', (written, date) => {
  const record = parseRecord({ resourceType: 'Condition', id: 'c', onsetDateTime: written });

  expect(record?.date).toBe(date);
  expect(record?.date_text).toBe(date ? written : '');
});

test.each([
  null,
  [],
  { resourceType: 'Observation' },
  { resourceType: 'Claim', id: '1' },
  observation({ status: 'entered-in-error' }),
  { resourceType: 'Condition', id: 'c', verificationStatus: { coding: [{ code: 'entered-in-error' }] } },
])('skips what the app should not show: %j', (resource) => {
  expect(parseRecord(resource)).toBeNull();
});

test.each([[null], ['text'], [5], [[]], [[null]], [{ coding: 'x' }], [{ coding: [5] }]])(
  'odd shapes do not crash: %j',
  (junk) => {
    const kinds = [
      'Observation', 'DiagnosticReport', 'Encounter', 'MedicationRequest', 'DocumentReference', 'Condition',
      'AllergyIntolerance', 'Immunization', 'Appointment',
    ]; // prettier-ignore
    const fields = [
      'status', 'code', 'category', 'type', 'period', 'referenceRange', 'valueQuantity', 'component', 'content',
      'clinicalStatus', 'effectiveDateTime', 'result',
    ]; // prettier-ignore
    for (const resourceType of kinds) {
      const resource = { resourceType, id: '1', ...Object.fromEntries(fields.map((field) => [field, junk])) };

      expect(parseRecord(resource)?.title).toBeTruthy();
    }
  },
);

test('finds the results of a report', () => {
  const result = [
    { reference: 'Observation/a' },
    { reference: 'https://ehr.example/fhir/Observation/b/_history/1' },
    { reference: 'Specimen/c' },
  ];

  expect(resultIds({ result })).toEqual(['a', 'b']);
});

describe('documents', () => {
  const attachment = (contentType: string, text: string): Json => ({
    content: [{ attachment: { contentType, data: Buffer.from(text).toString('base64') } }],
  });

  test('HTML becomes plain text', () => {
    const html =
      '<style>p{}</style><p>Feels <b>well</b> &amp; rested.</p><script>alert(1)</script><p>No pain.</p>';

    expect(documentText(attachment('text/html; charset=utf-8', html))).toBe('Feels well & rested.\nNo pain.');
  });

  test('unreadable documents are empty', () => {
    expect(documentText({ content: [{ attachment: { contentType: 'text/plain', data: '%%%' } }] })).toBe('');
    expect(documentText(attachment('application/pdf', 'x'))).toBe('');
  });
});

test('reads a patient', () => {
  const patient = parsePatient({
    name: [
      { use: 'maiden', given: ['Maya'], family: 'Shah' },
      { use: 'official', given: ['Maya', 'R.'], family: 'Patel' },
    ],
    birthDate: '1986-04-01',
  });

  expect(patient).toMatchObject({ given_name: 'Maya R.', family_name: 'Patel', birth_date: '1986-04-01' });
  expect(parsePatient({}).given_name).toBe('Unnamed patient');
});
