import { createContext } from 'react';
import type { Answer } from './api';

export interface TracedAnswer {
  request: string;
  answer: Answer;
}

/** Chooses the answer that the "How this works" page explains. */
export const AnswerTrace = createContext<(traced: TracedAnswer) => void>(() => {});
