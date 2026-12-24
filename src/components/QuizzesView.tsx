import { useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock, FileCheck2, XCircle } from 'lucide-react';
import { copy } from '../i18n.ts';
import { apiRequest } from '../lib/api.ts';
import { ALL_STAGES, type Language, type QuizQuestion, type QuizResult, type QuizSummary, type User } from '../types.ts';

interface QuizzesViewProps {
  user: User;
  lang: Language;
  quizzes: QuizSummary[];
  onRefreshQuizzes: () => void;
}

export function QuizzesView({ user, lang, quizzes, onRefreshQuizzes }: QuizzesViewProps) {
  const t = copy[lang];
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  const [stageFilter, setStageFilter] = useState<number>(isAdmin ? 0 : (user.stage || 1));

  const [activeQuiz, setActiveQuiz] = useState<QuizSummary | null>(null);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<QuizResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const filtered = quizzes.filter((q) => stageFilter === 0 || q.stage === stageFilter);

  async function startQuiz(quiz: QuizSummary) {
    setError('');
    setLoading(true);
    setResult(null);
    setAnswers({});
    try {
      const data = await apiRequest<{ quiz: QuizSummary; questions: QuizQuestion[] }>(`/api/quizzes/${quiz.id}`);
      setActiveQuiz(data.quiz);
      setQuestions(data.questions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load quiz');
    } finally {
      setLoading(false);
    }
  }

  async function submitQuiz() {
    if (!activeQuiz) return;
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<QuizResult>(`/api/quizzes/${activeQuiz.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ answers }),
      });
      setResult(res);
      onRefreshQuizzes();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit quiz');
    } finally {
      setLoading(false);
    }
  }

  if (activeQuiz) {
    const title = lang === 'ar' ? activeQuiz.title_ar : activeQuiz.title_en;
    const allAnswered = questions.length > 0 && questions.every((q) => answers[q.id] !== undefined);

    return (
      <div className="mx-auto max-w-3xl space-y-6 pb-8">
        <button
          type="button"
          onClick={() => { setActiveQuiz(null); setResult(null); setQuestions([]); }}
          className="inline-flex min-h-[40px] items-center gap-2 text-sm font-medium text-sky-400 hover:text-sky-300"
        >
          <ArrowLeft className={`h-4 w-4 ${lang === 'ar' ? 'rotate-180' : ''}`} />
          <span>{t.backToQuizzes}</span>
        </button>

        <div className="rounded-2xl border border-slate-800/80 bg-[#0D182C] p-6">
          <p className="text-xs text-slate-400">
            {activeQuiz.course_code} · {t.stage} {activeQuiz.stage} · {t.semester} {activeQuiz.semester}
          </p>
          <h1 className="mt-1 text-2xl font-bold text-white">{title}</h1>
          <p className="mt-1 text-sm text-slate-400">
            {lang === 'ar' ? activeQuiz.description_ar : activeQuiz.description_en}
          </p>

          {result && (
            <div className="mt-6 rounded-xl border border-sky-500/40 bg-[#12213B] p-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs text-sky-300 font-medium">
                    {lang === 'ar' ? 'النتيجة النهائية' : 'Quiz Score'}
                  </p>
                  <p className="font-mono-num mt-1 text-3xl font-bold text-white">
                    {result.score} / {result.total}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => startQuiz(activeQuiz)}
                  className="min-h-[42px] rounded-xl bg-sky-500 px-4 text-sm font-semibold text-slate-950 hover:bg-sky-400 transition-colors"
                >
                  {t.retakeQuiz}
                </button>
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">{error}</div>
        )}

        <div className="space-y-4">
          {questions.map((q, idx) => {
            const opts = lang === 'ar' ? q.options_ar : q.options_en;
            const review = result?.review.find((r) => r.questionId === q.id);

            return (
              <div key={q.id} className="rounded-2xl border border-slate-800/80 bg-[#0D182C] p-5">
                <p className="font-mono-num text-xs text-slate-400">
                  {lang === 'ar' ? `السؤال ${idx + 1} من ${questions.length}` : `Question ${idx + 1} of ${questions.length}`}
                </p>
                <h3 className="mt-2 text-base font-semibold leading-snug text-white">
                  {lang === 'ar' ? q.question_ar : q.question_en}
                </h3>

                <div className="mt-4 space-y-2.5">
                  {opts.map((opt, optIdx) => {
                    const selected = answers[q.id] === optIdx;
                    let cls = 'border-slate-700/70 bg-[#12213B]/60 text-slate-200 hover:border-slate-500';
                    if (review) {
                      if (optIdx === review.correctIndex) {
                        cls = 'border-emerald-400/70 bg-emerald-950/40 text-emerald-200';
                      } else if (selected && !review.isCorrect) {
                        cls = 'border-rose-400/70 bg-rose-950/40 text-rose-200';
                      } else {
                        cls = 'border-slate-800 bg-[#070E1A]/40 text-slate-400';
                      }
                    } else if (selected) {
                      cls = 'border-sky-400 bg-sky-500/15 text-sky-100';
                    }

                    return (
                      <button
                        key={optIdx}
                        type="button"
                        disabled={!!result}
                        onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: optIdx }))}
                        className={`flex w-full min-h-[48px] items-center justify-between gap-3 rounded-xl border px-4 py-3 text-start text-sm transition-colors ${cls}`}
                      >
                        <span>{opt}</span>
                        {review && optIdx === review.correctIndex && <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />}
                        {review && selected && !review.isCorrect && <XCircle className="h-4 w-4 text-rose-400 shrink-0" />}
                      </button>
                    );
                  })}
                </div>

                {review && (review.explanation_en || review.explanation_ar) && (
                  <p className="mt-4 border-t border-slate-800 pt-3 text-xs leading-relaxed text-slate-300">
                    <span className="font-semibold text-sky-300">{t.explanation}: </span>
                    {lang === 'ar' ? review.explanation_ar : review.explanation_en}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {!result && questions.length > 0 && (
          <button
            type="button"
            disabled={!allAnswered || loading}
            onClick={submitQuiz}
            className="w-full min-h-[48px] rounded-xl bg-sky-500 px-6 text-sm font-semibold text-slate-950 hover:bg-sky-400 transition-colors disabled:opacity-50"
          >
            {loading ? (lang === 'ar' ? 'جاري التصحيح...' : 'Grading...') : t.submitQuiz}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">{t.navQuizzes}</h1>
        <p className="mt-1 text-sm text-slate-400">
          {lang === 'ar'
            ? 'اختبارات اختيار من متعدد مرتبطة بالمناهج الدراسية مع تصحيح فوري عبر الخادم.'
            : 'Curriculum-aligned MCQ quizzes graded on the server with instant explanations.'}
        </p>
      </div>

      {isAdmin && (
        <div className="flex items-center gap-1 rounded-xl bg-[#0D182C] p-1 border border-slate-800/80 overflow-x-auto self-start w-fit max-w-full">
          <button
            type="button"
            onClick={() => setStageFilter(0)}
            className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold whitespace-nowrap ${
              stageFilter === 0 ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
            }`}
          >
            {t.allStages}
          </button>
          {ALL_STAGES.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStageFilter(st)}
              className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold whitespace-nowrap ${
                stageFilter === st ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              {t.stage} {st}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">{error}</div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-800/80 bg-[#0D182C] p-10 text-center text-sm text-slate-400">
          {t.noQuizzes}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((q) => (
            <div key={q.id} className="flex flex-col justify-between rounded-2xl border border-slate-800/80 bg-[#0D182C] p-5">
              <div>
                <p className="text-xs text-slate-400">
                  <span className="font-mono-num text-sky-300">{q.course_code}</span> · {t.stage} {q.stage} · {t.semester} {q.semester}
                </p>
                <h3 className="mt-2 text-lg font-semibold text-white">
                  {lang === 'ar' ? q.title_ar : q.title_en}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                  {lang === 'ar' ? q.description_ar : q.description_en}
                </p>
              </div>

              <div className="mt-5 flex items-center justify-between gap-4 border-t border-slate-800 pt-4">
                <div className="flex items-center gap-3 text-xs text-slate-400 font-mono-num">
                  <span className="inline-flex items-center gap-1">
                    <FileCheck2 className="h-3.5 w-3.5 text-sky-400" />
                    {q.question_count} {t.questions}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    {q.time_limit_min} {t.minutes}
                  </span>
                  {q.best_score !== null && (
                    <span className="text-amber-300">
                      {t.bestScore}: {q.best_score}/{q.question_count}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => startQuiz(q)}
                  className="min-h-[40px] rounded-xl bg-sky-500 px-4 text-xs font-semibold text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0"
                >
                  {lang === 'ar' ? 'ابدأ الاختبار' : 'Start'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
