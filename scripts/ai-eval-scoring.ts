import type { Answer } from '../src/server/ai/service';

export interface Case {
  id: string;
  question: string;
  /** Text the answer must or must not have, ignoring case. */
  contains?: string[];
  excludes?: string[];
  /** Titles of records the answer must cite: all of `cites`, and at least one of `cites_any`. */
  cites?: string[];
  cites_any?: string[];
  notices?: string[];
  no_statements?: boolean;
  /** Text of a document to add to the record for this question. */
  extra_document?: string;
}

/** What the answer got wrong. An empty list is a pass. */
export function failures(
  test: Omit<Case, 'id' | 'question'>,
  answer: Pick<Answer, 'statements' | 'notices'>,
): string[] {
  const text = answer.statements.map((statement) => statement.text.toLowerCase()).join(' ');
  const cited = new Set(
    answer.statements.flatMap(({ sources, averages }) => [...sources, ...averages].map(({ title }) => title)),
  );
  const notices = new Set<string>(answer.notices.map((notice) => notice.kind));
  const { contains = [], excludes = [], cites = [], cites_any: citesAny = [] } = test;
  const wrong = [
    ...contains.filter((item) => !text.includes(item.toLowerCase())).map((item) => `missing text: ${item}`),
    ...excludes.filter((item) => text.includes(item.toLowerCase())).map((item) => `forbidden text: ${item}`),
    ...cites.filter((title) => !cited.has(title)).map((title) => `not cited: ${title}`),
    ...(test.notices ?? []).filter((kind) => !notices.has(kind)).map((kind) => `no notice: ${kind}`),
  ];
  if (citesAny.length > 0 && !citesAny.some((title) => cited.has(title))) {
    wrong.push(`cited none of: ${citesAny.join(', ')}`);
  }
  if (test.no_statements && answer.statements.length > 0) wrong.push("answered a question the record can't answer");
  return wrong;
}
