/** Checks that don't rely on the model. */

import type { LabAverage } from '../averages';
import type { StoredRecord } from '../records';
import type { AiContext } from './context';

// Phrases that may describe an emergency. A match adds the emergency notice and never blocks the
// answer, so a false match costs little.
const URGENT = new RegExp(
  [
    'chest (?:pain|pressure|tightness)|heart attack|stroke\\b',
    "(?:can(?:'|’)?t|cannot|trouble|difficulty|hard to|struggling to) breath",
    'short(?:ness)? of breath|overdos|suicid|kill myself|end my life|hurt(?:ing)? myself',
    'self[- ]harm|want to die|passed out|fainted|unconscious|seizure|severe bleeding',
    "(?:won(?:'|’)?t|can(?:'|’)?t) stop bleeding|cough(?:ing)? (?:up )?blood|vomit(?:ing)? blood",
    'throat (?:is )?(?:closing|swelling)|anaphyla|face (?:is )?droop|slurred speech',
    'sudden(?:ly)? (?:numb|weak|vision|confus)|worst headache',
  ].join('|'),
  'i',
);

export const mentionsEmergency = (question: string): boolean => URGENT.test(question);

const numbers = (text: string): number[] => (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

export interface SupportedStatement {
  text: string;
  sources: StoredRecord[];
  averages: LabAverage[];
}

// "Average blood sugar" is how people explain an A1c result, so it doesn't claim an average.
const claimsAverage = (text: string): boolean =>
  /\baverag/i.test(text.replace(/average blood (?:sugar|glucose)/gi, '')) && /\d/.test(text);

/** Why a statement was dropped. */
export type DropReason = 'empty' | 'source' | 'number' | 'average';

/**
 * Keep statements whose sources exist and contain every number in the statement.
 *
 * An average must be one that the app calculated, or one that a cited record mentions.
 */
export function checkStatements(
  statements: { text: string; sources: string[] }[],
  context: AiContext,
): { supported: SupportedStatement[]; dropped: DropReason[] } {
  const supported: SupportedStatement[] = [];
  const dropped: DropReason[] = [];
  for (const statement of statements) {
    const result = check(statement, context);
    if (typeof result === 'string') dropped.push(result);
    else supported.push(result);
  }
  return { supported, dropped };
}

function check(statement: { text: string; sources: string[] }, context: AiContext): SupportedStatement | DropReason {
  const text = statement.text.trim();
  const references = [...new Set(statement.sources)];
  if (!text) return 'empty';
  if (references.length === 0) return 'source';
  if (!references.every((reference) => context.sources.has(reference) || context.averages.has(reference))) {
    return 'source';
  }
  const sources = references.flatMap((reference) => context.sources.get(reference) ?? []);
  const averages = references.flatMap((reference) => context.averages.get(reference) ?? []);

  const evidence = [...sources.map(({ heading, line }) => `${heading} ${line}`), ...averages.map(({ line }) => line)];
  const known = new Set(evidence.flatMap(numbers));
  const stated = numbers(text);
  if (!stated.every((number) => known.has(number))) return 'number';
  // Otherwise a single result could be presented as the average.
  if (!averages.every(({ average }) => stated.includes(Number(average.value_text)))) return 'average';
  if (claimsAverage(text) && !evidence.some((item) => /\baverag/i.test(item))) return 'average';
  return { text, sources: sources.map((source) => source.record), averages: averages.map((item) => item.average) };
}
