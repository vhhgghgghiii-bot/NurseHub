import { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  BookOpen,
  ClipboardCheck,
  MessageCircle,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { copy, tRole } from '../i18n.ts';
import { apiRequest } from '../lib/api.ts';
import type {
  AttendanceRecord,
  Course,
  DirectoryEntry,
  GradeRecord,
  Language,
  User,
} from '../types.ts';

interface StudentsViewProps {
  user: User;
  lang: Language;
  onStartDirectChat: (conversationId: string) => void;
}

interface ScopedStudent {
  id: string;
  full_name: string;
  student_id_code: string | null;
  stage: number;
  group_code: string;
  section: string | null;
  study_shift: string;
  avatar_url: string | null;
}

export function StudentsView({ user, lang, onStartDirectChat }: StudentsViewProps) {
  const t = copy[lang];
  const canManageAcademics =
    user.role === 'super_admin' ||
    user.role === 'class_rep' ||
    user.permissions.includes('manage_grades') ||
    user.permissions.includes('manage_students');

  const [tab, setTab] = useState<'directory' | 'academics'>('directory');
  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Scoped academic management state
  const [scopedStudents, setScopedStudents] = useState<ScopedStudent[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [recentGrades, setRecentGrades] = useState<GradeRecord[]>([]);
  const [recentAttendance, setRecentAttendance] = useState<AttendanceRecord[]>([]);
  const [attSummary, setAttSummary] = useState<{ total: number; present: number; absent: number; late: number; excused: number }>({
    total: 0,
    present: 0,
    absent: 0,
    late: 0,
    excused: 0,
  });

  // Forms
  const [attStudentId, setAttStudentId] = useState('');
  const [attCourseId, setAttCourseId] = useState('');
  const [attDate, setAttDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [attType, setAttType] = useState<'lecture' | 'practical' | 'lab'>('lecture');
  const [attStatus, setAttStatus] = useState<'present' | 'absent' | 'late' | 'excused'>('present');
  const [attNotes, setAttNotes] = useState('');

  const [gradeStudentId, setGradeStudentId] = useState('');
  const [gradeCourseId, setGradeCourseId] = useState('');
  const [gradeTitle, setGradeTitle] = useState('');
  const [gradeType, setGradeType] = useState<'midterm' | 'final' | 'quiz' | 'practical' | 'assignment'>('midterm');
  const [gradeScore, setGradeScore] = useState('');
  const [gradeMax, setGradeMax] = useState('100');
  const [gradeDate, setGradeDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [gradeNotes, setGradeNotes] = useState('');

  const loadDirectory = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('q', search.trim());
      if (stageFilter) qs.set('stage', stageFilter);
      const res = await apiRequest<{ users: DirectoryEntry[] }>(`/api/students/directory?${qs.toString()}`);
      setDirectory(res.users || []);
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, [search, stageFilter]);

  const loadAcademics = useCallback(async () => {
    if (!canManageAcademics) return;
    try {
      const [stuRes, cRes, ovRes] = await Promise.all([
        apiRequest<{ students: ScopedStudent[] }>('/api/academic/manage/students'),
        apiRequest<{ courses: Course[] }>('/api/courses'),
        apiRequest<{
          grades: GradeRecord[];
          attendance: AttendanceRecord[];
          attendanceStats: { total: number; present: number; absent: number; late: number; excused: number };
        }>('/api/academic/manage/overview'),
      ]);
      setScopedStudents(stuRes.students || []);
      setCourses(cRes.courses || []);
      setRecentGrades(ovRes.grades || []);
      setRecentAttendance(ovRes.attendance || []);
      setAttSummary(ovRes.attendanceStats || { total: 0, present: 0, absent: 0, late: 0, excused: 0 });
    } catch {
      // ignore
    }
  }, [canManageAcademics]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  useEffect(() => {
    if (tab === 'academics' && canManageAcademics) {
      void loadAcademics();
    }
  }, [tab, canManageAcademics, loadAcademics]);

  async function handleMessage(targetUserId: string) {
    setFeedback(null);
    try {
      const res = await apiRequest<{ conversationId: string }>('/api/conversations/direct', {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      });
      onStartDirectChat(res.conversationId);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Unable to start chat' });
    }
  }

  async function handleToggleBlock(entry: DirectoryEntry) {
    try {
      await apiRequest(`/api/users/${entry.id}/block`, { method: entry.is_blocked ? 'DELETE' : 'POST' });
      void loadDirectory();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Action failed' });
    }
  }

  async function handleAddAttendance(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/academic/attendance', {
        method: 'POST',
        body: JSON.stringify({
          studentId: attStudentId,
          courseId: attCourseId,
          lectureDate: attDate,
          sessionType: attType,
          status: attStatus,
          notes: attNotes,
        }),
      });
      setAttNotes('');
      setFeedback({ type: 'ok', text: lang === 'ar' ? 'تم تسجيل الحضور في السجل.' : 'Attendance recorded and audited.' });
      void loadAcademics();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to record attendance' });
    }
  }

  async function handleAddGrade(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/academic/grades', {
        method: 'POST',
        body: JSON.stringify({
          studentId: gradeStudentId,
          courseId: gradeCourseId,
          assessmentTitle: gradeTitle,
          assessmentType: gradeType,
          score: Number(gradeScore),
          maxScore: Number(gradeMax),
          assessmentDate: gradeDate,
          notes: gradeNotes,
        }),
      });
      setGradeTitle('');
      setGradeScore('');
      setGradeNotes('');
      setFeedback({ type: 'ok', text: lang === 'ar' ? 'تم حفظ الدرجة وتوثيقها.' : 'Grade saved and audited.' });
      void loadAcademics();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save grade' });
    }
  }

  async function handleDeleteAttendance(id: string) {
    try {
      await apiRequest(`/api/academic/attendance/${id}`, { method: 'DELETE' });
      void loadAcademics();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Delete failed' });
    }
  }

  async function handleDeleteGrade(id: string) {
    try {
      await apiRequest(`/api/academic/grades/${id}`, { method: 'DELETE' });
      void loadAcademics();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Delete failed' });
    }
  }

  const attRate =
    attSummary.total > 0
      ? Math.round(((attSummary.present + attSummary.late * 0.8 + attSummary.excused * 0.5) / attSummary.total) * 100)
      : null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-4 md:px-6 md:py-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#F8FAFC] md:text-2xl">{t.navStudents}</h1>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            {lang === 'ar'
              ? 'دليل الطلاب (بدون كشف البريد أو الدرجات للآخرين)'
              : 'Privacy-safe cohort directory — emails, grades & login logs stay private'}
          </p>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="mb-4 flex gap-2">
        <button
          type="button"
          onClick={() => setTab('directory')}
          className={`flex h-10 items-center gap-1.5 rounded-xl border px-4 text-xs font-semibold ${
            tab === 'directory'
              ? 'border-[#D4AF37]/60 bg-[#12213B] text-[#D4AF37]'
              : 'border-[#1E3354] bg-[#0D182C] text-[#94A3B8]'
          }`}
        >
          <Users className="h-3.5 w-3.5" />
          <span>{t.directory}</span>
        </button>
        {canManageAcademics && (
          <button
            type="button"
            onClick={() => setTab('academics')}
            className={`flex h-10 items-center gap-1.5 rounded-xl border px-4 text-xs font-semibold ${
              tab === 'academics'
                ? 'border-[#D4AF37]/60 bg-[#12213B] text-[#D4AF37]'
                : 'border-[#1E3354] bg-[#0D182C] text-[#94A3B8]'
            }`}
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            <span>{t.manageAcademics}</span>
          </button>
        )}
      </div>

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

      {tab === 'directory' ? (
        <>
          <div className="mb-4 flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.searchStudents}
                className="h-11 w-full rounded-xl border border-[#1E3354] bg-[#0D182C] ps-9 pe-3 text-sm text-[#F8FAFC] placeholder-[#64748B] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="h-11 rounded-xl border border-[#1E3354] bg-[#0D182C] px-3 text-xs text-[#F8FAFC]"
            >
              <option value="">{t.allStages}</option>
              <option value="1">{t.stage} 1</option>
              <option value="2">{t.stage} 2</option>
              <option value="3">{t.stage} 3</option>
              <option value="4">{t.stage} 4</option>
            </select>
          </div>

          {loading ? (
            <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-10 text-center text-xs text-[#94A3B8]">
              {lang === 'ar' ? 'جاري التحميل...' : 'Loading directory...'}
            </div>
          ) : directory.length === 0 ? (
            <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-10 text-center text-sm text-[#94A3B8]">
              {lang === 'ar' ? 'لا يوجد مستخدمون مطابقون للبحث.' : 'No matching users found.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {directory.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-col justify-between rounded-2xl border border-[#1E3354] bg-[#0D182C] p-4"
                >
                  <div className="flex items-start gap-3">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#1E3354] bg-[#12213B] text-sm font-bold text-[#D4AF37]">
                      {entry.avatar_url ? (
                        <img src={entry.avatar_url} alt={entry.full_name} className="h-full w-full object-cover" />
                      ) : (
                        entry.full_name.charAt(0).toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-[#F8FAFC]">{entry.full_name}</p>
                      <p className="mt-0.5 text-[11px] text-[#38BDF8]">
                        {tRole(entry.role, lang)}
                        {entry.stage ? ` · ${t.stage} ${entry.stage}` : ''}
                        {entry.group_code ? ` · ${entry.group_code}` : ''}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                        {entry.study_shift === 'evening' ? t.evening : t.morning} ·{' '}
                        <span className="font-mono-num text-[#D4AF37]">
                          {entry.total_points} {t.points}
                        </span>
                      </p>
                    </div>
                  </div>
                  {entry.bio && <p className="mt-2.5 line-clamp-2 text-xs text-[#CBD5E1]">{entry.bio}</p>}
                  <div className="mt-3 flex items-center gap-2 border-t border-[#1E3354] pt-3">
                    <button
                      type="button"
                      disabled={entry.is_blocked}
                      onClick={() => void handleMessage(entry.id)}
                      className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#12213B] text-xs font-semibold text-[#F8FAFC] hover:bg-[#1B3A5C] disabled:opacity-40"
                    >
                      <MessageCircle className="h-3.5 w-3.5 text-[#38BDF8]" />
                      <span>{t.newMessage}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleBlock(entry)}
                      className={`flex h-9 w-9 items-center justify-center rounded-xl border ${
                        entry.is_blocked
                          ? 'border-[#D4AF37] text-[#D4AF37]'
                          : 'border-[#1E3354] text-[#94A3B8] hover:text-[#F87171]'
                      }`}
                      title={entry.is_blocked ? t.unblockUser : t.blockUser}
                    >
                      <Ban className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        /* Scoped Grades & Attendance Management Dashboard */
        <div className="space-y-5">
          {/* Stats */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: lang === 'ar' ? 'نسبة الحضور' : 'Attendance Rate', value: attRate !== null ? `${attRate}%` : '—', color: '#38BDF8' },
              { label: t.present, value: String(attSummary.present), color: '#34D399' },
              { label: t.absent, value: String(attSummary.absent), color: '#F87171' },
              { label: lang === 'ar' ? 'الطلبة ضمن صلاحيتك' : 'Scoped Students', value: String(scopedStudents.length), color: '#D4AF37' },
            ].map((stat) => (
              <div key={stat.label} className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-4">
                <p className="text-[11px] text-[#94A3B8]">{stat.label}</p>
                <p className="font-mono-num mt-1 text-2xl font-bold" style={{ color: stat.color }}>
                  {stat.value}
                </p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Record Attendance */}
            <form
              onSubmit={handleAddAttendance}
              className="space-y-3 rounded-2xl border border-[#1E3354] bg-[#0D182C] p-4"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-[#F8FAFC]">
                <ClipboardCheck className="h-4 w-4 text-[#38BDF8]" />
                <span>{t.recordAttendance}</span>
              </div>
              <select
                required
                value={attStudentId}
                onChange={(e) => setAttStudentId(e.target.value)}
                className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
              >
                <option value="">{lang === 'ar' ? 'اختر الطالب...' : 'Select student...'}</option>
                {scopedStudents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} · S{s.stage} {s.group_code}
                  </option>
                ))}
              </select>
              <select
                required
                value={attCourseId}
                onChange={(e) => setAttCourseId(e.target.value)}
                className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
              >
                <option value="">{lang === 'ar' ? 'اختر المادة...' : 'Select subject...'}</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {lang === 'ar' ? c.name_ar : c.name_en}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="date"
                  required
                  value={attDate}
                  onChange={(e) => setAttDate(e.target.value)}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-2 text-xs text-[#F8FAFC]"
                />
                <select
                  value={attType}
                  onChange={(e) => setAttType(e.target.value as 'lecture' | 'practical' | 'lab')}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-2 text-xs text-[#F8FAFC]"
                >
                  <option value="lecture">Lecture</option>
                  <option value="practical">Practical</option>
                  <option value="lab">Lab</option>
                </select>
                <select
                  value={attStatus}
                  onChange={(e) => setAttStatus(e.target.value as 'present' | 'absent' | 'late' | 'excused')}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-2 text-xs text-[#F8FAFC]"
                >
                  <option value="present">{t.present}</option>
                  <option value="absent">{t.absent}</option>
                  <option value="late">{t.late}</option>
                  <option value="excused">{t.excused}</option>
                </select>
              </div>
              <input
                placeholder={lang === 'ar' ? 'ملاحظات اختيارية' : 'Optional note'}
                value={attNotes}
                onChange={(e) => setAttNotes(e.target.value)}
                className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
              />
              <button
                type="submit"
                className="h-10 w-full rounded-xl bg-[#D4AF37] text-xs font-semibold text-[#070E1A] hover:bg-[#E2C15A]"
              >
                {t.recordAttendance}
              </button>
            </form>

            {/* Enter Grade */}
            <form
              onSubmit={handleAddGrade}
              className="space-y-3 rounded-2xl border border-[#1E3354] bg-[#0D182C] p-4"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-[#F8FAFC]">
                <BookOpen className="h-4 w-4 text-[#D4AF37]" />
                <span>{t.enterGrade}</span>
              </div>
              <select
                required
                value={gradeStudentId}
                onChange={(e) => setGradeStudentId(e.target.value)}
                className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
              >
                <option value="">{lang === 'ar' ? 'اختر الطالب...' : 'Select student...'}</option>
                {scopedStudents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} · S{s.stage} {s.group_code}
                  </option>
                ))}
              </select>
              <select
                required
                value={gradeCourseId}
                onChange={(e) => setGradeCourseId(e.target.value)}
                className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
              >
                <option value="">{lang === 'ar' ? 'اختر المادة...' : 'Select subject...'}</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {lang === 'ar' ? c.name_ar : c.name_en}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  placeholder={lang === 'ar' ? 'عنوان التقييم (مثلاً Midterm 1)' : 'Assessment title'}
                  value={gradeTitle}
                  onChange={(e) => setGradeTitle(e.target.value)}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                />
                <select
                  value={gradeType}
                  onChange={(e) =>
                    setGradeType(e.target.value as 'midterm' | 'final' | 'quiz' | 'practical' | 'assignment')
                  }
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-2 text-xs text-[#F8FAFC]"
                >
                  <option value="midterm">Midterm</option>
                  <option value="final">Final</option>
                  <option value="quiz">Quiz</option>
                  <option value="practical">Practical</option>
                  <option value="assignment">Assignment</option>
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  required
                  min={0}
                  step="0.5"
                  placeholder="Score"
                  value={gradeScore}
                  onChange={(e) => setGradeScore(e.target.value)}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                />
                <input
                  type="number"
                  required
                  min={1}
                  placeholder="Max"
                  value={gradeMax}
                  onChange={(e) => setGradeMax(e.target.value)}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC]"
                />
                <input
                  type="date"
                  required
                  value={gradeDate}
                  onChange={(e) => setGradeDate(e.target.value)}
                  className="h-10 rounded-xl border border-[#1E3354] bg-[#070E1A] px-2 text-xs text-[#F8FAFC]"
                />
              </div>
              <button
                type="submit"
                className="h-10 w-full rounded-xl bg-[#D4AF37] text-xs font-semibold text-[#070E1A] hover:bg-[#E2C15A]"
              >
                {t.enterGrade}
              </button>
            </form>
          </div>

          {/* Recent Audited Records */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-4">
              <h3 className="mb-3 text-sm font-bold text-[#F8FAFC]">{t.attendance}</h3>
              {recentAttendance.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#94A3B8]">—</p>
              ) : (
                <div className="divide-y divide-[#1E3354]/60">
                  {recentAttendance.slice(0, 15).map((a) => (
                    <div key={a.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#F8FAFC]">{a.student_name}</p>
                        <p className="text-[11px] text-[#94A3B8]">
                          {a.course_code} · {a.lecture_date} · {a.session_type}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={`font-semibold ${
                            a.status === 'present'
                              ? 'text-[#34D399]'
                              : a.status === 'absent'
                                ? 'text-[#F87171]'
                                : 'text-[#FBBF24]'
                          }`}
                        >
                          {t[a.status]}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteAttendance(a.id)}
                          className="text-[#64748B] hover:text-[#F87171]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-4">
              <h3 className="mb-3 text-sm font-bold text-[#F8FAFC]">{t.grades}</h3>
              {recentGrades.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#94A3B8]">—</p>
              ) : (
                <div className="divide-y divide-[#1E3354]/60">
                  {recentGrades.slice(0, 15).map((g) => (
                    <div key={g.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#F8FAFC]">{g.student_name}</p>
                        <p className="text-[11px] text-[#94A3B8]">
                          {g.course_code} · {g.assessment_title} · {g.assessment_date}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono-num font-bold text-[#D4AF37]">
                          {g.score}/{g.max_score}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteGrade(g.id)}
                          className="text-[#64748B] hover:text-[#F87171]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
