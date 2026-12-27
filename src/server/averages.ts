/** Averages a patient's own lab results. The app does this arithmetic, never the model. */

import { asObject, formatNumber } from './fhir';
import type { StoredRecord } from './records';

export interface LabAverage {
  title: string;
  unit: string;
  value: number;
  value_text: string;
  /** The results behind the average, oldest first. */
  results: StoredRecord[];
}

/** A result such as "<5" is a limit rather than a measured value. */
const isMeasured = (record: StoredRecord) => !asObject(record.raw.valueQuantity).comparator;

/**
 * One average for each lab test that has two or more dated results in the same unit. A test with a
 * result that isn't an exact value gets none, because leaving that result out would shift the average.
 */
export function labAverages(records: StoredRecord[]): LabAverage[] {
  const groups = new Map<string, StoredRecord[]>();
  for (const record of records) {
    if (record.resource_type !== 'Observation' || record.category !== 'lab') continue;
    if (record.value === null || !record.code || !record.date) continue;
    const key = JSON.stringify([record.code, record.unit]);
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  return [...groups.values()]
    .filter((group) => group.length > 1 && group.every(isMeasured))
    .map((group) => {
      const results = group.sort((a, b) => a.date!.localeCompare(b.date!));
      const value = results.reduce((sum, result) => sum + result.value!, 0) / results.length;
      const { title, unit } = results.at(-1)!;
      return { title, unit, value, value_text: formatNumber(value), results };
    });
}
