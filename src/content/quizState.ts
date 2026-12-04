/** Quiz progress as a small reducer: one pick per question, then a results screen. Pure, so it is easy to test. */

import { QUESTIONS, type Letter } from './quiz'

export type QuizState = { index: number; picks: (Letter | null)[]; done: boolean }

export type QuizAction = { type: 'pick'; letter: Letter } | { type: 'next' } | { type: 'restart' }

export const initialQuiz = (): QuizState => ({ index: 0, picks: QUESTIONS.map(() => null), done: false })

export function quizReducer(state: QuizState, action: QuizAction): QuizState {
  switch (action.type) {
    case 'pick':
      if (state.done || state.picks[state.index] !== null) return state // the first answer counts
      return { ...state, picks: state.picks.map((p, i) => (i === state.index ? action.letter : p)) }
    case 'next':
      if (state.done || state.picks[state.index] === null) return state // answer first
      return state.index + 1 >= QUESTIONS.length ? { ...state, done: true } : { ...state, index: state.index + 1 }
    case 'restart':
      return initialQuiz()
  }
}

export const score = (state: QuizState) => state.picks.filter((p, i) => p === QUESTIONS[i].correct).length
