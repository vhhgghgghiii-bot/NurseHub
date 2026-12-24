import { useCallback, useEffect, useState } from 'react';
import { Award, CheckCircle2, Clock, Crown, Medal, Plus, Trophy, X } from 'lucide-react';
import { copy, tRole } from '../i18n.ts';
import { apiRequest, formatRelativeTime } from '../lib/api.ts';
import { ClassAchievementsPanel } from './ClassAchievementsPanel.tsx';
import type {
  Achievement,
  Competition,
  CompetitionCategory,
  CompetitionSubmission,
  Course,
  Language,
  LeaderboardEntry,
  QuizSummary,
  User,
} from '../types.ts';

interface CompetitionsViewProps {
  user: User;
  lang: Language;
  courses?: Course[];
  onNavigateTab?: (tab: 'quizzes') => void;
}

export function CompetitionsView({ user, lang, courses: initialCourses = [], onNavigateTab }: CompetitionsViewProps) {
  const t = copy[lang];
  const canManage =
    user.role === 'super_admin' ||
    user.role === 'class_rep' ||
    user.permissions.includes('manage_competitions') ||
    user.permissions.includes('manage_grades');

  const [tab, setTab] = useState<'class_achievements' | 'challenges' | 'leaderboard' | 'achievements' | 'verify'>('class_achievements');
  const [period, setPeriod] = useState<'weekly' | 'monthly' | 'all'>('weekly');
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [achievements, setAchievements] = useState<Achievement[]>([]);
  const [submissions, setSubmissions] = useState<CompetitionSubmission[]>([]);
  const [courses, setCourses] = useState<Course[]>(initialCourses);
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);

  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [evidenceTarget, setEvidenceTarget] = useState<Competition | null>(null);
  const [evidenceNote, setEvidenceNote] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  // Create form state
  const [titleEn, setTitleEn] = useState('');
  const [titleAr, setTitleAr] = useState('');
  const [descEn, setDescEn] = useState('');
  const [descAr, setDescAr] = useState('');
  const [category, setCategory] = useState<CompetitionCategory>('lecture');
  const [points, setPoints] = useState(30);
  const [verificationMode, setVerificationMode] = useState<'quiz' | 'admin_verify'>('admin_verify');
  const [linkedQuizId, setLinkedQuizId] = useState('');
  const [courseId, setCourseId] = useState('');
  const [stageFilter, setStageFilter] = useState<string>(user.stage ? String(user.stage) : '');

  const loadAll = useCallback(async () => {
    try {
      const [compRes, boardRes, achRes] = await Promise.all([
        apiRequest<{ competitions: Competition[] }>('/api/competitions'),
        apiRequest<{ rankings?: LeaderboardEntry[]; leaderboard?: Array<Record<string, unknown>> }>(
          `/api/competitions/leaderboard?period=${period}`
        ),
        apiRequest<{ achievements: Achievement[] }>('/api/achievements/me'),
      ]);
      setCompetitions(compRes.competitions || []);
      const normalizedRows: LeaderboardEntry[] = boardRes.rankings
        ? boardRes.rankings
        : (boardRes.leaderboard || []).map((r) => ({
            user_id: String(r.id || r.user_id || ''),
            full_name: String(r.full_name || ''),
            role: (r.role as User['role']) || 'student',
            stage: (r.stage as number | null) ?? null,
            group_code: (r.group_code as LeaderboardEntry['group_code']) ?? null,
            avatar_url: (r.avatar_url as string | null) ?? null,
            points: Number(r.total_points ?? r.points ?? 0),
            badges: Number(r.badge_count ?? r.badges ?? 0),
            first_wins: Number(r.first_count ?? r.first_wins ?? 0),
          }));
      setLeaderboard(normalizedRows);
      setAchievements(achRes.achievements || []);

      if (canManage) {
        const [subRes, cRes, qRes] = await Promise.all([
          apiRequest<{ submissions: CompetitionSubmission[] }>('/api/competitions/submissions'),
          apiRequest<{ courses: Course[] }>('/api/courses'),
          apiRequest<{ quizzes: QuizSummary[] }>('/api/quizzes'),
        ]);
        setSubmissions(subRes.submissions || []);
        setCourses(cRes.courses || []);
        setQuizzes(qRes.quizzes || []);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, [period, canManage]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleQuizVerify(comp: Competition) {
    setFeedback(null);
    try {
      const res = await apiRequest<{ status: string; awardedPoints?: number; isFirst?: boolean }>(
        `/api/competitions/${comp.id}/submit`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      setFeedback({
        type: 'ok',
        text: res.isFirst
          ? lang === 'ar'
            ? `أنت الأول! تم توثيق الإنجاز ومنحك ${res.awardedPoints} نقطة.`
            : `First to complete! Verified and awarded ${res.awardedPoints} pts.`
          : lang === 'ar'
            ? `تم التحقق ومنحك ${res.awardedPoints} نقطة.`
            : `Verified and awarded ${res.awardedPoints} pts.`,
      });
      void loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Verification failed',
      });
    }
  }

  async function handleEvidenceSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!evidenceTarget) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/competitions/${evidenceTarget.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ evidenceNote }),
      });
      setEvidenceTarget(null);
      setEvidenceNote('');
      setFeedback({
        type: 'ok',
        text:
          lang === 'ar'
            ? 'تم إرسال الدليل للمراجعة والتوثيق. لا تُمنح النقاط إلا بعد التحقق.'
            : 'Evidence sent for review. Points are awarded only after verification.',
      });
      void loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Submission failed',
      });
    }
  }

  async function handleVerifyDecision(submissionId: string, decision: 'verified' | 'rejected') {
    setFeedback(null);
    try {
      await apiRequest(`/api/competitions/submissions/${submissionId}`, {
        method: 'PATCH',
        body: JSON.stringify({ decision }),
      });
      setFeedback({
        type: 'ok',
        text:
          decision === 'verified'
            ? lang === 'ar'
              ? 'تم التوثيق ومنح النقاط بنجاح.'
              : 'Submission verified and points awarded.'
            : lang === 'ar'
              ? 'تم رفض الطلب.'
              : 'Submission rejected.',
      });
      void loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Decision failed',
      });
    }
  }

  async function handleCreateCompetition(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/competitions', {
        method: 'POST',
        body: JSON.stringify({
          titleEn,
          titleAr,
          descriptionEn: descEn,
          descriptionAr: descAr,
          category,
          points: Number(points),
          verificationMode,
          linkedQuizId: verificationMode === 'quiz' ? linkedQuizId || null : null,
          courseId: courseId || null,
          stage: stageFilter ? Number(stageFilter) : null,
        }),
      });
      setShowCreate(false);
      setTitleEn('');
      setTitleAr('');
      setDescEn('');
      setDescAr('');
      setFeedback({ type: 'ok', text: lang === 'ar' ? 'تم إنشاء التحدي.' : 'Challenge created.' });
      void loadAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Creation failed' });
    }
  }

  const pendingVerifyCount = submissions.filter((s) => s.status === 'pending_verification').length;
  const totalMyPoints = achievements.reduce((s, a) => s + a.points, 0);

  return (
    <div className="mx-auto max-w-6xl px-4 py-4 md:px-6 md:py-6">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#F8FAFC] md:text-2xl">{t.navCompetitions}</h1>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            {lang === 'ar'
              ? `مجموع نقاطك الموثّقة: ${totalMyPoints} ${t.points} · ${achievements.length} ${t.achievements}`
              : `Verified total: ${totalMyPoints} ${t.points} · ${achievements.length} ${t.achievements}`}
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="flex h-10 items-center gap-1.5 rounded-xl bg-[#D4AF37] px-4 text-xs font-semibold text-[#070E1A] hover:bg-[#E2C15A]"
          >
            <Plus className="h-4 w-4" />
            <span>{lang === 'ar' ? 'تحدي جديد' : 'New Challenge'}</span>
          </button>
        )}
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`mb-4 flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs ${
            feedback.type === 'ok'
              ? 'border-[#065F46] bg-[#064E3B]/40 text-[#6EE7B7]'
              : 'border-[#7F1D1D] bg-[#450A0A]/40 text-[#FCA5A5]'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="mb-5 flex gap-2 overflow-x-auto pb-1">
        {[
          {
            key: 'class_achievements' as const,
            label: lang === 'ar' ? 'الإنجازات والنقاط' : 'Class Points',
            icon: Award,
          },
          { key: 'challenges' as const, label: t.challenges, icon: Trophy },
          { key: 'leaderboard' as const, label: t.leaderboard, icon: Crown },
          { key: 'achievements' as const, label: t.achievements, icon: Medal },
          ...(canManage
            ? [
                {
                  key: 'verify' as const,
                  label: `${t.verifyQueue}${pendingVerifyCount ? ` (${pendingVerifyCount})` : ''}`,
                  icon: CheckCircle2,
                },
              ]
            : []),
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition ${
                active
                  ? 'border-[#D4AF37]/60 bg-[#12213B] text-[#D4AF37]'
                  : 'border-[#1E3354] bg-[#0D182C] text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'class_achievements' ? (
        <ClassAchievementsPanel user={user} lang={lang} courses={courses.length > 0 ? courses : initialCourses} />
      ) : loading ? (
        <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-12 text-center text-xs text-[#94A3B8]">
          {lang === 'ar' ? 'جاري التحميل...' : 'Loading competitions...'}
        </div>
      ) : tab === 'challenges' ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {competitions.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-[#1E3354] bg-[#0D182C] p-10 text-center text-sm text-[#94A3B8]">
              {lang === 'ar' ? 'لا توجد تحديات نشطة حالياً.' : 'No active challenges yet.'}
            </div>
          ) : (
            competitions.map((comp) => (
              <div
                key={comp.id}
                className="flex flex-col justify-between rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-medium text-[#38BDF8]">
                        {comp.category.toUpperCase()} · {comp.stage ? `${t.stage} ${comp.stage}` : t.allStages}
                        {comp.course_code ? ` · ${comp.course_code}` : ''}
                      </p>
                      <h3 className="mt-1 text-base font-bold text-[#F8FAFC]">
                        {lang === 'ar' ? comp.title_ar : comp.title_en}
                      </h3>
                    </div>
                    <span className="font-mono-num shrink-0 text-sm font-bold text-[#D4AF37]">
                      +{comp.points} {t.points}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#CBD5E1]">
                    {lang === 'ar' ? comp.description_ar : comp.description_en}
                  </p>

                  {comp.first_winner_name && (
                    <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#D4AF37]/30 bg-[#12213B] px-3 py-2 text-xs text-[#F8FAFC]">
                      <Crown className="h-4 w-4 shrink-0 text-[#D4AF37]" />
                      <span className="truncate">
                        {t.firstWinner}: <strong>{comp.first_winner_name}</strong>
                      </span>
                      {comp.first_winner_at && (
                        <span className="font-mono-num ms-auto shrink-0 text-[10px] text-[#94A3B8]">
                          {formatRelativeTime(comp.first_winner_at, lang)}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#1E3354] pt-3">
                  <span className="font-mono-num text-[11px] text-[#94A3B8]">
                    {comp.verified_count} {t.verified}
                  </span>

                  {comp.my_status === 'verified' ? (
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[#34D399]">
                      <CheckCircle2 className="h-4 w-4" />
                      {t.verified} (+{comp.my_points || comp.points})
                      {comp.my_is_first ? ` · #1` : ''}
                    </span>
                  ) : comp.my_status === 'pending_verification' ? (
                    <span className="flex items-center gap-1.5 text-xs font-medium text-[#FBBF24]">
                      <Clock className="h-4 w-4" />
                      {t.pendingVerification}
                    </span>
                  ) : comp.verification_mode === 'quiz' ? (
                    <div className="flex items-center gap-2">
                      {onNavigateTab && (
                        <button
                          type="button"
                          onClick={() => onNavigateTab('quizzes')}
                          className="h-9 rounded-xl border border-[#1E3354] px-3 text-xs text-[#CBD5E1] hover:border-[#38BDF8]"
                        >
                          {t.navQuizzes}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleQuizVerify(comp)}
                        className="h-9 rounded-xl bg-[#D4AF37] px-3.5 text-xs font-semibold text-[#070E1A] hover:bg-[#E2C15A]"
                      >
                        {t.verifyWithQuiz}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setEvidenceTarget(comp)}
                      className="h-9 rounded-xl bg-[#D4AF37] px-3.5 text-xs font-semibold text-[#070E1A] hover:bg-[#E2C15A]"
                    >
                      {t.submitCompletion}
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      ) : tab === 'leaderboard' ? (
        <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-4 md:p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#F8FAFC]">{t.leaderboard}</h2>
            <div className="flex gap-1.5">
              {(['weekly', 'monthly', 'all'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  className={`h-8 rounded-lg px-3 text-xs font-medium ${
                    period === p
                      ? 'bg-[#D4AF37] text-[#070E1A]'
                      : 'border border-[#1E3354] bg-[#070E1A] text-[#94A3B8]'
                  }`}
                >
                  {p === 'weekly' ? t.weekly : p === 'monthly' ? t.monthly : t.allTime}
                </button>
              ))}
            </div>
          </div>

          {leaderboard.length === 0 ? (
            <p className="py-10 text-center text-xs text-[#94A3B8]">
              {lang === 'ar'
                ? 'لا توجد نقاط موثّقة في هذه الفترة بعد.'
                : 'No verified points recorded for this period yet.'}
            </p>
          ) : (
            <div className="divide-y divide-[#1E3354]/60">
              {leaderboard.map((row, idx) => (
                <div key={row.user_id} className="flex items-center gap-3 py-3">
                  <span
                    className={`font-mono-num flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                      idx === 0
                        ? 'bg-[#D4AF37] text-[#070E1A]'
                        : idx === 1
                          ? 'bg-[#CBD5E1] text-[#070E1A]'
                          : idx === 2
                            ? 'bg-[#B45309] text-[#F8FAFC]'
                            : 'bg-[#12213B] text-[#94A3B8]'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#12213B] text-xs font-bold text-[#D4AF37]">
                    {row.avatar_url ? (
                      <img src={row.avatar_url} alt={row.full_name} className="h-full w-full object-cover" />
                    ) : (
                      row.full_name.charAt(0).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[#F8FAFC]">{row.full_name}</p>
                    <p className="text-[11px] text-[#94A3B8]">
                      {tRole(row.role, lang)}
                      {row.stage ? ` · ${t.stage} ${row.stage}` : ''}
                      {row.group_code ? ` · ${row.group_code}` : ''}
                    </p>
                  </div>
                  <div className="text-end">
                    <p className="font-mono-num text-sm font-bold text-[#D4AF37]">
                      {row.points} {t.points}
                    </p>
                    <p className="font-mono-num text-[10px] text-[#94A3B8]">
                      {row.badges} {t.achievements}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : tab === 'achievements' ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {achievements.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-[#1E3354] bg-[#0D182C] p-10 text-center text-sm text-[#94A3B8]">
              {lang === 'ar'
                ? 'أكمل أول تحدي موثّق للحصول على شارتك الأولى.'
                : 'Complete a verified challenge to earn your first badge.'}
            </div>
          ) : (
            achievements.map((a) => (
              <div
                key={a.id}
                className="flex items-start gap-3 rounded-2xl border border-[#1E3354] bg-[#0D182C] p-4"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#12213B] text-[#D4AF37]">
                  <Medal className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-bold text-[#F8FAFC]">
                    {lang === 'ar' ? a.title_ar : a.title_en}
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[#38BDF8]">
                    {a.category} · +{a.points} {t.points}
                    {a.is_first ? ` · #1` : ''}
                  </p>
                  <p className="font-mono-num mt-1 text-[10px] text-[#64748B]">
                    {formatRelativeTime(a.awarded_at, lang)}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-4">
          {submissions.length === 0 ? (
            <p className="py-10 text-center text-xs text-[#94A3B8]">
              {lang === 'ar' ? 'لا توجد طلبات توثيق.' : 'No submissions to review.'}
            </p>
          ) : (
            <div className="divide-y divide-[#1E3354]/60">
              {submissions.map((s) => (
                <div key={s.id} className="flex flex-col gap-3 py-3 md:flex-row md:items-center md:justify-between">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#F8FAFC]">
                      {s.student_name}{' '}
                      <span className="font-normal text-[#94A3B8]">
                        · {s.student_group || ''} · {lang === 'ar' ? s.competition_title_ar : s.competition_title_en}
                      </span>
                    </p>
                    <p className="mt-1 text-xs text-[#CBD5E1]">{s.evidence_note}</p>
                    <p className="font-mono-num mt-1 text-[10px] text-[#64748B]">
                      {formatRelativeTime(s.submitted_at, lang)} · {s.status}
                    </p>
                  </div>
                  {s.status === 'pending_verification' && (
                    <div className="flex shrink-0 gap-2">
                      <button
                        type="button"
                        onClick={() => void handleVerifyDecision(s.id, 'verified')}
                        className="h-9 rounded-xl bg-[#059669] px-3 text-xs font-semibold text-white hover:bg-[#10B981]"
                      >
                        {t.approve}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleVerifyDecision(s.id, 'rejected')}
                        className="h-9 rounded-xl border border-[#7F1D1D] px-3 text-xs text-[#FCA5A5] hover:bg-[#450A0A]/50"
                      >
                        {t.reject}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Submit Evidence Modal */}
      {evidenceTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-[#F8FAFC]">{t.submitCompletion}</h3>
              <button type="button" onClick={() => setEvidenceTarget(null)} className="text-[#94A3B8]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mb-3 text-xs text-[#94A3B8]">
              {lang === 'ar' ? evidenceTarget.title_ar : evidenceTarget.title_en}
            </p>
            <form onSubmit={handleEvidenceSubmit} className="space-y-3">
              <textarea
                required
                minLength={10}
                value={evidenceNote}
                onChange={(e) => setEvidenceNote(e.target.value)}
                rows={4}
                placeholder={
                  lang === 'ar'
                    ? 'اكتب ملخص الإنجاز أو رابط/ملاحظة التحقق (10 أحرف على الأقل)...'
                    : 'Describe your completed task or verification proof (min 10 chars)...'
                }
                className="w-full rounded-xl border border-[#1E3354] bg-[#070E1A] p-3 text-sm text-[#F8FAFC] placeholder-[#64748B] focus:border-[#D4AF37] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEvidenceTarget(null)}
                  className="h-10 rounded-xl border border-[#1E3354] px-4 text-xs text-[#CBD5E1]"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="h-10 rounded-xl bg-[#D4AF37] px-4 text-xs font-semibold text-[#070E1A]"
                >
                  {t.send}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Competition Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-[#F8FAFC]">
                {lang === 'ar' ? 'إنشاء تحدي جديد' : 'Create Verified Challenge'}
              </h3>
              <button type="button" onClick={() => setShowCreate(false)} className="text-[#94A3B8]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreateCompetition} className="space-y-3">
              <input
                required
                placeholder="Title (English)"
                value={titleEn}
                onChange={(e) => setTitleEn(e.target.value)}
                className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-sm text-[#F8FAFC]"
              />
              <input
                required
                placeholder="العنوان (عربي)"
                value={titleAr}
                onChange={(e) => setTitleAr(e.target.value)}
                className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-sm text-[#F8FAFC]"
              />
              <textarea
                placeholder="Description (English)"
                value={descEn}
                onChange={(e) => setDescEn(e.target.value)}
                rows={2}
                className="w-full rounded-xl border border-[#1E3354] bg-[#070E1A] p-3 text-sm text-[#F8FAFC]"
              />
              <textarea
                placeholder="الوصف (عربي)"
                value={descAr}
                onChange={(e) => setDescAr(e.target.value)}
                rows={2}
                className="w-full rounded-xl border border-[#1E3354] bg-[#070E1A] p-3 text-sm text-[#F8FAFC]"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as CompetitionCategory)}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                >
                  <option value="lecture">Lecture</option>
                  <option value="quiz">Quiz</option>
                  <option value="skill">Skill</option>
                  <option value="creativity">Creativity</option>
                  <option value="academic">Academic</option>
                </select>
                <input
                  type="number"
                  min={5}
                  max={500}
                  value={points}
                  onChange={(e) => setPoints(Number(e.target.value))}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={verificationMode}
                  onChange={(e) => setVerificationMode(e.target.value as 'quiz' | 'admin_verify')}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                >
                  <option value="admin_verify">Admin / Rep Verify</option>
                  <option value="quiz">Auto-Verify Quiz</option>
                </select>
                <select
                  value={stageFilter}
                  onChange={(e) => setStageFilter(e.target.value)}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                >
                  <option value="">All Stages</option>
                  <option value="1">Stage 1</option>
                  <option value="2">Stage 2</option>
                  <option value="3">Stage 3</option>
                  <option value="4">Stage 4</option>
                </select>
              </div>
              {verificationMode === 'quiz' ? (
                <select
                  required
                  value={linkedQuizId}
                  onChange={(e) => setLinkedQuizId(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                >
                  <option value="">Select linked quiz...</option>
                  {quizzes.map((q) => (
                    <option key={q.id} value={q.id}>
                      {lang === 'ar' ? q.title_ar : q.title_en}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={courseId}
                  onChange={(e) => setCourseId(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                >
                  <option value="">Optional linked subject...</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} · {lang === 'ar' ? c.name_ar : c.name_en}
                    </option>
                  ))}
                </select>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="h-10 rounded-xl border border-[#1E3354] px-4 text-xs text-[#CBD5E1]"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="h-10 rounded-xl bg-[#D4AF37] px-4 text-xs font-semibold text-[#070E1A]"
                >
                  {t.create}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
