/** Checks that don't rely on the model. */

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
}

/** Keep statements whose sources exist and contain every number in the statement. */
export function supportedStatements(
  statements: { text: string; sources: string[] }[],
  context: AiContext,
): SupportedStatement[] {
  return statements.flatMap((statement) => {
    const text = statement.text.trim();
    const sources = [...new Set(statement.sources)].map((reference) => context.sources.get(reference));
    if (!text || sources.length === 0) return [];
    if (!sources.every((source) => source !== undefined)) return [];
    const evidence = new Set(sources.flatMap((source) => numbers(source.evidence)));
    if (!numbers(text).every((number) => evidence.has(number))) return [];
    return [{ text, sources: sources.map((source) => source.record) }];
  });
}
