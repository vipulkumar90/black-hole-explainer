/**
 * Quiz page: nine multiple-choice questions, one at a time. Picking an answer locks it and shows the explanation;
 * "Next" moves on (and gets focus, so keyboard and screen-reader users continue without hunting). The end screen shows
 * the score and the explanations for the questions you missed. State lives in content/quizState.ts.
 */

import { useEffect, useReducer, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { LETTERS, QUESTIONS } from '../content/quiz'
import { initialQuiz, quizReducer, score } from '../content/quizState'
import './Pages.css'
import './QuizPage.css'

export function QuizPage() {
  const { t } = useTranslation()
  const [state, dispatch] = useReducer(quizReducer, undefined, initialQuiz)
  const next = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const question = QUESTIONS[state.index]
  const pick = state.picks[state.index]
  const total = QUESTIONS.length

  useEffect(() => {
    if (pick !== null) next.current?.focus()
  }, [pick])
  // Focus the heading when the question changes, the results appear, or the quiz restarts (the focused button is gone).
  const wasDone = useRef(false)
  useEffect(() => {
    if (state.done || state.index > 0 || wasDone.current) heading.current?.focus()
    wasDone.current = state.done
  }, [state.done, state.index])

  if (state.done) {
    const points = score(state)
    const missed = QUESTIONS.filter((q, i) => state.picks[i] !== q.correct)
    return (
      <article className="doc quiz">
        <h1 ref={heading} tabIndex={-1} className="doc__title">
          {t('quiz.resultTitle', { n: points, total })}
        </h1>
        <p className="doc__lede">
          {t(`quiz.band.${points === total ? 'perfect' : points >= total / 2 ? 'good' : 'start'}`)}
        </p>
        {missed.length > 0 && (
          <section aria-labelledby="quiz-missed">
            <h2 id="quiz-missed" className="doc__h2">
              {t('quiz.missed')}
            </h2>
            <ul className="quiz__review">
              {missed.map((q) => (
                <li key={q.id}>
                  <strong>{t(`quiz.questions.${q.id}.q`)}</strong>
                  <span>
                    {t('quiz.answer')} {t(`quiz.questions.${q.id}.options.${q.correct}`)}
                  </span>
                  <span className="quiz__why">{t(`quiz.questions.${q.id}.explain`)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="doc__actions">
          <button type="button" className="btn" onClick={() => dispatch({ type: 'restart' })}>
            {t('quiz.again')}
          </button>
          <Link className="doc__link" to="/">
            {t('quiz.backToStory')}
          </Link>
        </div>
      </article>
    )
  }

  const base = `quiz.questions.${question.id}`
  return (
    <article className="doc quiz">
      <p className="quiz__progress" aria-live="polite">
        {t('quiz.progress', { n: state.index + 1, total })}
      </p>
      <h1 ref={heading} tabIndex={-1} className="quiz__q" id="quiz-q">
        {t(`${base}.q`)}
      </h1>
      <div role="group" aria-labelledby="quiz-q" className="quiz__options">
        {LETTERS.map((l) => {
          const status = pick === null ? '' : l === question.correct ? 'is-correct' : l === pick ? 'is-wrong' : 'is-dim'
          return (
            <button
              key={l}
              type="button"
              className={`quiz__option ${status}`}
              aria-disabled={pick !== null}
              aria-pressed={pick === l}
              onClick={() => dispatch({ type: 'pick', letter: l })}
            >
              <span className="quiz__mark" aria-hidden="true">
                {pick === null ? '' : l === question.correct ? '✓' : l === pick ? '✗' : ''}
              </span>
              {t(`${base}.options.${l}`)}
            </button>
          )
        })}
      </div>
      {pick !== null && (
        <div className="quiz__feedback" role="status">
          <p>
            <strong>{t(pick === question.correct ? 'quiz.correct' : 'quiz.incorrect')}</strong> {t(`${base}.explain`)}
          </p>
          <button ref={next} type="button" className="btn" onClick={() => dispatch({ type: 'next' })}>
            {t(state.index + 1 >= total ? 'quiz.finish' : 'quiz.next')}
          </button>
        </div>
      )}
    </article>
  )
}
