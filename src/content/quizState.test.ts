import { describe, expect, it } from 'vitest'
import { LETTERS, QUESTIONS } from './quiz'
import { initialQuiz, quizReducer, score, type QuizState } from './quizState'
import en from '../locales/en.json'
import ja from '../locales/ja.json'

const answerAll = (picker: (i: number) => (typeof LETTERS)[number]): QuizState => {
  let s = initialQuiz()
  QUESTIONS.forEach((_, i) => {
    s = quizReducer(s, { type: 'pick', letter: picker(i) })
    s = quizReducer(s, { type: 'next' })
  })
  return s
}

describe('quiz reducer', () => {
  it('starts at the first question with nothing answered', () => {
    const s = initialQuiz()
    expect(s).toMatchObject({ index: 0, done: false })
    expect(s.picks.every((p) => p === null)).toBe(true)
  })
  it('keeps the first answer to a question', () => {
    let s = quizReducer(initialQuiz(), { type: 'pick', letter: 'a' })
    s = quizReducer(s, { type: 'pick', letter: 'b' })
    expect(s.picks[0]).toBe('a')
  })
  it('will not move on before an answer is given', () => {
    expect(quizReducer(initialQuiz(), { type: 'next' }).index).toBe(0)
  })
  it('scores all-correct as the full count and all-wrong as 0 (when no wrong letter is right)', () => {
    expect(score(answerAll((i) => QUESTIONS[i].correct))).toBe(QUESTIONS.length)
    const allWrong = answerAll((i) => LETTERS.find((l) => l !== QUESTIONS[i].correct)!)
    expect(score(allWrong)).toBe(0)
    expect(allWrong.done).toBe(true)
  })
  it('restart goes back to the start', () => {
    expect(
      quizReducer(
        answerAll(() => 'a'),
        { type: 'restart' },
      ),
    ).toEqual(initialQuiz())
  })
})

describe('quiz text', () => {
  for (const [lang, dict] of [
    ['en', en],
    ['ja', ja],
  ] as const) {
    it(`${lang}: every question has text, three options and an explanation`, () => {
      const q = dict.quiz.questions as Record<string, { q: string; options: Record<string, string>; explain: string }>
      for (const { id } of QUESTIONS) {
        expect(q[id]?.q, id).toBeTruthy()
        expect(q[id]?.explain, id).toBeTruthy()
        for (const l of LETTERS) expect(q[id]?.options[l], `${id}.${l}`).toBeTruthy()
      }
    })
  }
  it('the correct answers are spread over the letters (not always the same one)', () => {
    expect(new Set(QUESTIONS.map((q) => q.correct)).size).toBe(3)
  })
})
