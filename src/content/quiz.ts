/**
 * The quiz: nine questions, one per idea in the story. The wording lives in the locale files under
 * quiz.questions.<id>.{q, options.<letter>, explain}; this file only says which letters exist and which one is right.
 * Every answer is something a chapter already shows or proves (see the tests next to the chapters).
 */

export type Letter = 'a' | 'b' | 'c'

export type Question = { id: string; correct: Letter }

export const QUESTIONS: readonly Question[] = [
  { id: 'escape', correct: 'b' },
  { id: 'formation', correct: 'c' },
  { id: 'horizon', correct: 'a' },
  { id: 'lensing', correct: 'b' },
  { id: 'disk', correct: 'c' },
  { id: 'time', correct: 'a' },
  { id: 'falling', correct: 'b' },
  { id: 'hawking', correct: 'c' },
  { id: 'vacuum', correct: 'a' },
]

export const LETTERS: readonly Letter[] = ['a', 'b', 'c']
