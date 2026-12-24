import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Crown,
  Gift,
  History,
  Medal,
  Pencil,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, formatRelativeTime } from '../lib/api.ts';
import type {
  AchievementAward,
  ClassAchievement,
  Course,
  GroupCode,
  Language,
  ScopedLeaderboardEntry,
  StudyShift,
  User,
} from '../types.ts';

interface ClassAchievementsPanelProps {
  user: User;
  lang: Language;
  courses: Course[];
}

interface ScopedStudent {
  id: string;
  full_name: string;
  student_id_code: string | null;
  stage: number;
  group_code: GroupCode;
  section: string | null;
  study_shift: StudyShift;
}

export function ClassAchievementsPanel({ user, lang, courses }: ClassAchievementsPanelProps) {
  const isAr = lang === 'ar';
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  const isRep = user.role === 'class_rep';
  const canManage = isAdmin || isRep;

  const [subTab, setSubTab] = useState<'list' | 'leaderboards'>('list');
  const [achievements, setAchievements] = useState<ClassAchievement[]>([]);
  const [bounds, setBounds] = useState({ min: 5, max: 50 });
  const [students, setStudents] = useState<ScopedStudent[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Leaderboards
  const [lbScope, setLbScope] = useState<'B1' | 'B2' | 'B' | 'MORNING' | 'EVENING' | 'ALL'>('B');
  const [lbPeriod, setLbPeriod] = useState<'weekly' | 'monthly' | 'all'>('all');
  const [lbStage, setLbStage] = useState<number>(user.stage || 2);
  const [lbRows, setLbRows] = useState<ScopedLeaderboardEntry[]>([]);

  // Student personal summary
  const [mySummary, setMySummary] = useState<{ totalPoints: number; completedCount: number; stageRank: number | null } | null>(null);

  // Create/Edit modal state
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<ClassAchievement | null>(null);
  const [titleEn, setTitleEn] = useState('');
  const [titleAr, setTitleAr] = useState('');
  const [descEn, setDescEn] = useState('');
  const [descAr, setDescAr] = useState('');
  const [courseId, setCourseId] = useState('');
  const [lectureNumber, setLectureNumber] = useState('');
  const [groupCode, setGroupCode] = useState<string>('');
  const [stage, setStage] = useState<number>(user.rep_stage || user.stage || 2);
  const [studyShift, setStudyShift] = useState<StudyShift>(user.rep_shift || user.study_shift || 'morning');
  const [minPoints, setMinPoints] = useState(10);
  const [maxPoints, setMaxPoints] = useState(25);

  // Award modal state
  const [awardTarget, setAwardTarget] = useState<ClassAchievement | null>(null);
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [awardNote, setAwardNote] = useState('');
  const [awarding, setAwarding] = useState(false);

  // History modal
  const [historyTarget, setHistoryTarget] = useState<ClassAchievement | null>(null);
  const [historyRows, setHistoryRows] = useState<AchievementAward[]>([]);

  const loadData = useCallback(async () => {
    try {
      const [achRes, sumRes] = await Promise.all([
        apiRequest<{ achievements: ClassAchievement[]; bounds: { min: number; max: number } }>(
          '/api/class-achievements'
        ),
        apiRequest<{ totalPoints: number; completedCount: number; stageRank: number | null }>(
          '/api/achievements/me/summary'
        ),
      ]);
      setAchievements(achRes.achievements || []);
      if (achRes.bounds) setBounds(achRes.bounds);
      setMySummary(sumRes);

      if (canManage) {
        const stuRes = await apiRequest<{ students: ScopedStudent[] }>('/api/academic/manage/students');
        setStudents(stuRes.students || []);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, [canManage]);

  const loadLeaderboard = useCallback(async () => {
    try {
      const res = await apiRequest<{ leaderboard: ScopedLeaderboardEntry[] }>(
        `/api/achievements/leaderboards?scope=${lbScope}&stage=${lbStage}&period=${lbPeriod}`
      );
      setLbRows(res.leaderboard || []);
    } catch {
      // non-fatal
    }
  }, [lbScope, lbStage, lbPeriod]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (subTab === 'leaderboards') void loadLeaderboard();
  }, [subTab, loadLeaderboard]);

  function openCreate() {
    setEditing(null);
    setTitleEn('');
    setTitleAr('');
    setDescEn('');
    setDescAr('');
    setCourseId('');
    setLectureNumber('');
    setGroupCode('');
    setStage(user.rep_stage || user.stage || 2);
    setStudyShift(user.rep_shift || user.study_shift || 'morning');
    setMinPoints(Math.max(bounds.min, 10));
    setMaxPoints(Math.min(bounds.max, 25));
    setShowForm(true);
    setError(null);
  }

  function openEdit(a: ClassAchievement) {
    setEditing(a);
    setTitleEn(a.title_en);
    setTitleAr(a.title_ar);
    setDescEn(a.description_en || '');
    setDescAr(a.description_ar || '');
    setCourseId(a.course_id || '');
    setLectureNumber(a.lecture_number ? String(a.lecture_number) : '');
    setGroupCode(a.group_code || '');
    setStage(a.stage);
    setStudyShift(a.study_shift || 'morning');
    setMinPoints(a.min_points);
    setMaxPoints(a.max_points);
    setShowForm(true);
    setError(null);
  }

  async function handleSaveForm(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const payload = {
        titleEn: titleEn.trim(),
        titleAr: titleAr.trim() || titleEn.trim(),
        descriptionEn: descEn.trim(),
        descriptionAr: descAr.trim(),
        courseId: courseId || null,
        lectureNumber: lectureNumber ? Number(lectureNumber) : null,
        stage,
        groupCode: groupCode || null,
        section: groupCode ? groupCode.charAt(0) : (user.rep_section || user.section || 'B'),
        studyShift,
        minPoints: Number(minPoints),
        maxPoints: Number(maxPoints),
      };
      if (editing) {
        await apiRequest(`/api/class-achievements/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setNotice(isAr ? 'تم تحديث الإنجاز بنجاح.' : 'Achievement updated.');
      } else {
        await apiRequest('/api/class-achievements', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setNotice(isAr ? 'تم إنشاء الإنجاز بنجاح.' : 'Achievement created.');
      }
      setShowForm(false);
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save achievement');
    }
  }

  async function handleDelete(a: ClassAchievement) {
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/class-achievements/${a.id}`, { method: 'DELETE' });
      setNotice(isAr ? 'تم حذف الإنجاز.' : 'Achievement deleted.');
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete achievement');
    }
  }

  async function handleAward(e: React.FormEvent) {
    e.preventDefault();
    if (!awardTarget || selectedStudentIds.length === 0) return;
    setAwarding(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        awarded: Array<{ studentId: string; fullName: string; points: number }>;
        skippedDuplicates: Array<{ studentId: string; fullName: string }>;
      }>(`/api/class-achievements/${awardTarget.id}/award`, {
        method: 'POST',
        body: JSON.stringify({ studentIds: selectedStudentIds, note: awardNote.trim() }),
      });
      const summary = res.awarded.map((x) => `${x.fullName} (+${x.points})`).join(', ');
      const dupText =
        res.skippedDuplicates.length > 0
          ? isAr
            ? ` | تم تخطي ${res.skippedDuplicates.length} مكرر`
            : ` | ${res.skippedDuplicates.length} duplicate(s) skipped`
          : '';
      setNotice(
        res.awarded.length > 0
          ? (isAr ? `تم منح النقاط العشوائية: ${summary}${dupText}` : `Random points awarded: ${summary}${dupText}`)
          : isAr
            ? 'جميع الطلاب المحددين حصلوا على هذا الإنجاز مسبقاً.'
            : 'All selected students already received this achievement.'
      );
      setAwardTarget(null);
      setSelectedStudentIds([]);
      setAwardNote('');
      void loadData();
      if (subTab === 'leaderboards') void loadLeaderboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Award failed');
    } finally {
      setAwarding(false);
    }
  }

  async function openHistory(a: ClassAchievement) {
    setHistoryTarget(a);
    setHistoryRows([]);
    try {
      const res = await apiRequest<{ awards: AchievementAward[] }>(
        `/api/class-achievements/${a.id}/awards`
      );
      setHistoryRows(res.awards || []);
    } catch {
      // non-fatal
    }
  }

  const eligibleStudentsForTarget = awardTarget
    ? students.filter((s) => {
        if (s.stage !== awardTarget.stage) return false;
        if (awardTarget.group_code && s.group_code !== awardTarget.group_code) return false;
        if (!awardTarget.group_code && awardTarget.section && (s.section || s.group_code?.charAt(0)) !== awardTarget.section) return false;
        if (awardTarget.study_shift && s.study_shift !== awardTarget.study_shift) return false;
        return true;
      })
    : [];

  return (
    <div className="space-y-4">
      {/* Student Personal Summary */}
      {mySummary && !isAdmin && (
        <div className="grid grid-cols-3 gap-3 rounded-2xl border border-[#D4AF37]/30 bg-[#0D182C] p-4 text-center">
          <div>
            <p className="text-[11px] text-[#94A3B8]">{isAr ? 'مجموع نقاطي' : 'Total Points'}</p>
            <p className="font-mono-num mt-1 text-xl font-bold text-[#D4AF37]">{mySummary.totalPoints}</p>
          </div>
          <div className="border-x border-[#1E3354]">
            <p className="text-[11px] text-[#94A3B8]">{isAr ? 'إنجازاتي' : 'Achievements'}</p>
            <p className="font-mono-num mt-1 text-xl font-bold text-[#38BDF8]">{mySummary.completedCount}</p>
          </div>
          <div>
            <p className="text-[11px] text-[#94A3B8]">{isAr ? 'ترتيبي بالمرحلة' : 'Stage Rank'}</p>
            <p className="font-mono-num mt-1 text-xl font-bold text-[#F8FAFC]">
              {mySummary.stageRank ? `#${mySummary.stageRank}` : '—'}
            </p>
          </div>
        </div>
      )}

      {/* Sub-tabs + Create button */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setSubTab('list')}
            className={`flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold ${
              subTab === 'list'
                ? 'border-[#D4AF37]/60 bg-[#12213B] text-[#D4AF37]'
                : 'border-[#1E3354] bg-[#0D182C] text-[#94A3B8]'
            }`}
          >
            <Award className="h-3.5 w-3.5" />
            <span>{isAr ? 'إنجازات الشعبة' : 'Class Achievements'}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('leaderboards')}
            className={`flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold ${
              subTab === 'leaderboards'
                ? 'border-[#D4AF37]/60 bg-[#12213B] text-[#D4AF37]'
                : 'border-[#1E3354] bg-[#0D182C] text-[#94A3B8]'
            }`}
          >
            <Crown className="h-3.5 w-3.5" />
            <span>{isAr ? 'لوحات الصدارة' : 'Group Leaderboards'}</span>
          </button>
        </div>

        {canManage && subTab === 'list' && (
          <button
            type="button"
            onClick={openCreate}
            className="flex h-9 items-center gap-1.5 rounded-xl bg-[#D4AF37] px-3.5 text-xs font-semibold text-[#070E1A] hover:bg-[#E2C15A]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isAr ? 'إنشاء إنجاز' : 'New Achievement'}</span>
          </button>
        )}
      </div>

      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/35 px-4 py-2.5 text-xs text-emerald-200">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {error && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-950/35 px-4 py-2.5 text-xs text-rose-200">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {subTab === 'list' ? (
        loading ? (
          <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-10 text-center text-xs text-[#94A3B8]">
            {isAr ? 'جاري التحميل...' : 'Loading achievements...'}
          </div>
        ) : achievements.length === 0 ? (
          <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-10 text-center text-xs text-[#94A3B8]">
            {isAr
              ? 'لا توجد إنجازات مضافة حالياً لشعبتك.'
              : 'No class achievements created yet for your class.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {achievements.map((a) => (
              <div
                key={a.id}
                className="flex flex-col justify-between rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-medium text-[#38BDF8]">
                        {isAr ? `المرحلة ${a.stage}` : `Stage ${a.stage}`}
                        {a.group_code ? ` · ${a.group_code}` : a.section ? ` · ${a.section}1+${a.section}2` : ''}
                        {a.study_shift ? ` · ${a.study_shift === 'evening' ? (isAr ? 'مسائي' : 'Evening') : (isAr ? 'صباحي' : 'Morning')}` : ''}
                        {a.course_code ? ` · ${a.course_code}` : ''}
                        {a.lecture_number ? ` · L${a.lecture_number}` : ''}
                      </p>
                      <h3 className="mt-1 text-base font-bold text-[#F8FAFC]">
                        {isAr ? a.title_ar : a.title_en}
                      </h3>
                    </div>
                    <span className="font-mono-num shrink-0 text-xs font-bold text-[#D4AF37]">
                      {a.min_points}–{a.max_points} {isAr ? 'نقطة' : 'pts'}
                    </span>
                  </div>
                  {(a.description_en || a.description_ar) && (
                    <p className="mt-2 text-xs leading-relaxed text-[#CBD5E1]">
                      {isAr ? a.description_ar || a.description_en : a.description_en || a.description_ar}
                    </p>
                  )}
                  {a.my_points != null && (
                    <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/25 px-3 py-2 text-xs text-emerald-200">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>
                        {isAr ? `حصلت على +${a.my_points} نقطة` : `Earned +${a.my_points} random pts`}
                      </span>
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#1E3354] pt-3">
                  <button
                    type="button"
                    onClick={() => void openHistory(a)}
                    className="flex items-center gap-1 text-[11px] font-medium text-[#94A3B8] hover:text-[#38BDF8]"
                  >
                    <History className="h-3.5 w-3.5" />
                    <span className="font-mono-num">
                      {a.award_count || 0} {isAr ? 'طالب' : 'awarded'}
                    </span>
                  </button>

                  {canManage && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setAwardTarget(a);
                          setSelectedStudentIds([]);
                          setAwardNote('');
                        }}
                        className="flex h-8 items-center gap-1 rounded-lg bg-[#D4AF37] px-2.5 text-[11px] font-semibold text-[#070E1A] hover:bg-[#E2C15A]"
                      >
                        <Gift className="h-3 w-3" />
                        <span>{isAr ? 'منح نقاط' : 'Award Points'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(a)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E3354] text-[#CBD5E1] hover:border-[#38BDF8]"
                        title={isAr ? 'تعديل' : 'Edit'}
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(a)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E3354] text-[#94A3B8] hover:text-rose-400"
                        title={isAr ? 'حذف' : 'Delete'}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        /* Separate Leaderboards: B1, B2, B1+B2, Morning, Evening */
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#1E3354] bg-[#0D182C] p-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'B1', label: 'B1' },
                  { id: 'B2', label: 'B2' },
                  { id: 'B', label: 'B1 + B2' },
                  { id: 'MORNING', label: isAr ? 'الصباحي' : 'Morning' },
                  { id: 'EVENING', label: isAr ? 'المسائي' : 'Evening' },
                  { id: 'ALL', label: isAr ? 'الكل' : 'All Stage' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setLbScope(s.id)}
                  className={`h-8 rounded-lg px-2.5 text-[11px] font-semibold ${
                    lbScope === s.id
                      ? 'bg-[#D4AF37] text-[#070E1A]'
                      : 'bg-[#070E1A] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {isAdmin && (
                <select
                  value={lbStage}
                  onChange={(e) => setLbStage(Number(e.target.value))}
                  className="h-8 rounded-lg border border-[#1E3354] bg-[#070E1A] px-2 text-[11px] text-[#F8FAFC]"
                >
                  {[1, 2, 3, 4].map((st) => (
                    <option key={st} value={st}>
                      {isAr ? `المرحلة ${st}` : `Stage ${st}`}
                    </option>
                  ))}
                </select>
              )}
              {(['weekly', 'monthly', 'all'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setLbPeriod(p)}
                  className={`h-8 rounded-lg px-2.5 text-[11px] font-medium ${
                    lbPeriod === p
                      ? 'bg-[#12213B] text-[#38BDF8] border border-[#38BDF8]/40'
                      : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  {p === 'weekly'
                    ? isAr
                      ? 'أسبوعي'
                      : 'Weekly'
                    : p === 'monthly'
                      ? isAr
                        ? 'شهري'
                        : 'Monthly'
                      : isAr
                        ? 'الكل'
                        : 'All-Time'}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-[#1E3354]/60 rounded-2xl border border-[#1E3354] bg-[#0D182C]">
            {lbRows.length === 0 ? (
              <p className="py-10 text-center text-xs text-[#94A3B8]">
                {isAr ? 'لا توجد نقاط مسجلة في هذه الفئة بعد.' : 'No points recorded in this scope yet.'}
              </p>
            ) : (
              lbRows.map((row) => (
                <div key={row.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="font-mono-num flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#12213B] text-xs font-bold text-[#D4AF37]">
                      {row.rank === 1 ? <Medal className="h-4 w-4 text-[#D4AF37]" /> : row.rank}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#F8FAFC]">{row.full_name}</p>
                      <p className="text-[11px] text-[#94A3B8]">
                        {row.group_code || ''} · {row.study_shift === 'evening' ? (isAr ? 'مسائي' : 'Evening') : (isAr ? 'صباحي' : 'Morning')} · {row.badge_count} {isAr ? 'إنجاز' : 'awards'}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono-num text-sm font-bold text-[#38BDF8]">
                    {row.total_points} {isAr ? 'نقطة' : 'pts'}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Create / Edit Achievement Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-[#F8FAFC]">
                {editing
                  ? isAr
                    ? 'تعديل الإنجاز'
                    : 'Edit Achievement'
                  : isAr
                    ? 'إنشاء إنجاز جديد'
                    : 'Create Class Achievement'}
              </h3>
              <button type="button" onClick={() => setShowForm(false)} className="text-[#94A3B8]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveForm} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  required
                  value={titleEn}
                  onChange={(e) => setTitleEn(e.target.value)}
                  placeholder="Title (English)"
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                />
                <input
                  value={titleAr}
                  onChange={(e) => setTitleAr(e.target.value)}
                  placeholder="العنوان (بالعربية)"
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                />
              </div>
              <textarea
                value={descEn}
                onChange={(e) => setDescEn(e.target.value)}
                rows={2}
                placeholder="Description (English)"
                className="w-full rounded-xl border border-[#1E3354] bg-[#070E1A] p-3 text-xs text-[#F8FAFC]"
              />
              <textarea
                value={descAr}
                onChange={(e) => setDescAr(e.target.value)}
                rows={2}
                placeholder="الوصف (بالعربية)"
                className="w-full rounded-xl border border-[#1E3354] bg-[#070E1A] p-3 text-xs text-[#F8FAFC]"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={courseId}
                  onChange={(e) => setCourseId(e.target.value)}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                >
                  <option value="">{isAr ? 'اختر المادة (اختياري)' : 'Course (optional)'}</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} · {isAr ? c.name_ar : c.name_en}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={lectureNumber}
                  onChange={(e) => setLectureNumber(e.target.value)}
                  placeholder={isAr ? 'رقم المحاضرة' : 'Lecture #'}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                />
              </div>
              {!editing && (
                <div className="grid grid-cols-3 gap-2">
                  {isAdmin && (
                    <select
                      value={stage}
                      onChange={(e) => setStage(Number(e.target.value))}
                      className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-2 text-xs text-[#F8FAFC]"
                    >
                      {[1, 2, 3, 4].map((st) => (
                        <option key={st} value={st}>
                          Stage {st}
                        </option>
                      ))}
                    </select>
                  )}
                  <select
                    value={groupCode}
                    onChange={(e) => setGroupCode(e.target.value)}
                    className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-2 text-xs text-[#F8FAFC]"
                  >
                    <option value="">{isAr ? 'كل الشعبة' : 'Whole Section'}</option>
                    {(isAdmin
                      ? ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2']
                      : [`${user.rep_section || user.section || 'B'}1`, `${user.rep_section || user.section || 'B'}2`]
                    ).map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                  {isAdmin && (
                    <select
                      value={studyShift}
                      onChange={(e) => setStudyShift(e.target.value as StudyShift)}
                      className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-2 text-xs text-[#F8FAFC]"
                    >
                      <option value="morning">{isAr ? 'صباحي' : 'Morning'}</option>
                      <option value="evening">{isAr ? 'مسائي' : 'Evening'}</option>
                    </select>
                  )}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] text-[#94A3B8]">
                    {isAr ? `الحد الأدنى (${bounds.min}+)` : `Min points (${bounds.min}+)`}
                  </label>
                  <input
                    type="number"
                    required
                    min={isAdmin ? 1 : bounds.min}
                    max={isAdmin ? 500 : bounds.max}
                    value={minPoints}
                    onChange={(e) => setMinPoints(Number(e.target.value))}
                    className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#94A3B8]">
                    {isAr ? `الحد الأقصى (≤${bounds.max})` : `Max points (≤${bounds.max})`}
                  </label>
                  <input
                    type="number"
                    required
                    min={isAdmin ? 1 : bounds.min}
                    max={isAdmin ? 500 : bounds.max}
                    value={maxPoints}
                    onChange={(e) => setMaxPoints(Number(e.target.value))}
                    className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="h-10 rounded-xl border border-[#1E3354] px-4 text-xs text-[#CBD5E1]"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="h-10 rounded-xl bg-[#D4AF37] px-5 text-xs font-semibold text-[#070E1A]"
                >
                  {isAr ? 'حفظ' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Award Random Points Modal */}
      {awardTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#F8FAFC]">
                  {isAr ? 'منح نقاط عشوائية' : 'Award Random Points'}
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  {isAr ? awardTarget.title_ar : awardTarget.title_en} ·{' '}
                  <span className="font-mono-num text-[#D4AF37]">
                    {awardTarget.min_points}–{awardTarget.max_points} pts
                  </span>
                </p>
              </div>
              <button type="button" onClick={() => setAwardTarget(null)} className="text-[#94A3B8]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleAward} className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1 text-[#CBD5E1]">
                  <Users className="h-3.5 w-3.5" />
                  {isAr ? 'اختر الطلاب' : 'Select students'} ({selectedStudentIds.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedStudentIds(
                      selectedStudentIds.length === eligibleStudentsForTarget.length
                        ? []
                        : eligibleStudentsForTarget.map((s) => s.id)
                    )
                  }
                  className="text-[#38BDF8]"
                >
                  {isAr ? 'تحديد الكل' : 'Toggle all'}
                </button>
              </div>
              <div className="max-h-56 divide-y divide-[#1E3354]/60 overflow-y-auto rounded-xl border border-[#1E3354] bg-[#070E1A]">
                {eligibleStudentsForTarget.length === 0 ? (
                  <p className="p-4 text-center text-xs text-[#94A3B8]">
                    {isAr ? 'لا يوجد طلاب معتمدين ضمن هذا النطاق.' : 'No approved students in this class scope.'}
                  </p>
                ) : (
                  eligibleStudentsForTarget.map((s) => {
                    const checked = selectedStudentIds.includes(s.id);
                    return (
                      <label key={s.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-xs">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedStudentIds((prev) =>
                              checked ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                            )
                          }
                          className="accent-[#D4AF37]"
                        />
                        <span className="flex-1 text-[#F8FAFC]">{s.full_name}</span>
                        <span className="text-[#64748B]">
                          {s.group_code} · {s.study_shift === 'evening' ? 'PM' : 'AM'}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
              <input
                value={awardNote}
                onChange={(e) => setAwardNote(e.target.value)}
                placeholder={isAr ? 'ملاحظة اختيارية' : 'Optional note'}
                className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAwardTarget(null)}
                  className="h-10 rounded-xl border border-[#1E3354] px-4 text-xs text-[#CBD5E1]"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={awarding || selectedStudentIds.length === 0}
                  className="h-10 rounded-xl bg-[#D4AF37] px-5 text-xs font-semibold text-[#070E1A] disabled:opacity-40"
                >
                  {awarding
                    ? isAr
                      ? 'جاري المنح...'
                      : 'Awarding...'
                    : isAr
                      ? 'منح نقاط عشوائية'
                      : 'Award Random Points'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Award History Modal */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#F8FAFC]">
                {isAr ? 'سجل النقاط الممنوحة' : 'Award History'}
              </h3>
              <button type="button" onClick={() => setHistoryTarget(null)} className="text-[#94A3B8]">
                <X className="h-5 w-5" />
              </button>
            </div>
            {historyRows.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#94A3B8]">
                {isAr ? 'لا توجد عمليات منح بعد.' : 'No points awarded yet.'}
              </p>
            ) : (
              <div className="divide-y divide-[#1E3354]/60">
                {historyRows.map((h) => (
                  <div key={h.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                    <div>
                      <p className="font-semibold text-[#F8FAFC]">{h.student_name}</p>
                      <p className="text-[10px] text-[#94A3B8]">
                        {h.student_group} · {formatRelativeTime(h.awarded_at, lang)}
                        {h.note ? ` · ${h.note}` : ''}
                      </p>
                    </div>
                    <span className="font-mono-num font-bold text-[#D4AF37]">+{h.points_awarded}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
