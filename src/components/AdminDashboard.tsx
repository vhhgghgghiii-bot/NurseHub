import { useEffect, useState, type FormEvent } from 'react';
import { Check, FileUp, Image as ImageIcon, Plus, Shield, Trash2, Upload, UserCheck, UserX } from 'lucide-react';
import { copy, tDay, tPermission } from '../i18n.ts';
import { apiRequest, formatBytes } from '../lib/api.ts';
import {
  ALL_ADMIN_PERMISSIONS,
  ALL_DAYS,
  ALL_GROUPS,
  ALL_SEMESTERS,
  ALL_STAGES,
  type AdminOverview,
  type AdminPermission,
  type Announcement,
  type AuditLogItem,
  type ContentReport,
  type Course,
  type DayOfWeek,
  type GroupCode,
  type Language,
  type LectureItem,
  type QuizSummary,
  type TimetableEntry,
  type TimetableImage,
  type User,
} from '../types.ts';

interface AdminDashboardProps {
  user: User;
  lang: Language;
  courses: Course[];
  lectures: LectureItem[];
  timetable: TimetableEntry[];
  timetableImages: TimetableImage[];
  announcements: Announcement[];
  quizzes: QuizSummary[];
  onRefreshAll: () => void;
}

type AdminTab = 'overview' | 'students' | 'admins' | 'files' | 'courses' | 'timetable' | 'announcements' | 'quizzes' | 'reports' | 'audit' | 'settings';

export function AdminDashboard({
  user,
  lang,
  courses,
  lectures,
  timetable,
  timetableImages,
  announcements,
  quizzes,
  onRefreshAll,
}: AdminDashboardProps) {
  const t = copy[lang];
  const can = (p: AdminPermission) => user.role === 'super_admin' || user.permissions.includes(p);

  const [tab, setTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [students, setStudents] = useState<User[]>([]);
  const [admins, setAdmins] = useState<User[]>([]);
  const [reports, setReports] = useState<ContentReport[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [studentFilter, setStudentFilter] = useState<string>('all');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Super Admin Settings (points bounds & AI controls — NO API key field!)
  const [ptsMin, setPtsMin] = useState(5);
  const [ptsMax, setPtsMax] = useState(50);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [aiHourlyLimit, setAiHourlyLimit] = useState(30);

  // Form states — Add Admin
  const [admName, setAdmName] = useState('');
  const [admEmail, setAdmEmail] = useState('');
  const [admPass, setAdmPass] = useState('');
  const [admPerms, setAdmPerms] = useState<AdminPermission[]>(['manage_students', 'manage_files', 'access_admin_chat']);

  // Form states — Add Course
  const [cStage, setCStage] = useState(1);
  const [cSem, setCSem] = useState(1);
  const [cCode, setCCode] = useState('');
  const [cNameEn, setCNameEn] = useState('');
  const [cNameAr, setCNameAr] = useState('');
  const [cCredits, setCCredits] = useState(3);
  const [cDescEn, setCDescEn] = useState('');
  const [cDescAr, setCDescAr] = useState('');

  // Form states — Upload PDF / Summary
  const [lCourseId, setLCourseId] = useState(courses[0]?.id || '');
  const [lGroup, setLGroup] = useState<GroupCode | 'ALL'>('A1');
  const [lType, setLType] = useState<'pdf' | 'summary'>('pdf');
  const [lTitleEn, setLTitleEn] = useState('');
  const [lTitleAr, setLTitleAr] = useState('');
  const [lExtUrl, setLExtUrl] = useState('');
  const [lSumEn, setLSumEn] = useState('');
  const [lSumAr, setLSumAr] = useState('');
  const [lFile, setLFile] = useState<File | null>(null);

  // Form states — Timetable slot & image
  const [ttStage, setTtStage] = useState(1);
  const [ttSem, setTtSem] = useState(1);
  const [ttGroup, setTtGroup] = useState<GroupCode | 'ALL'>('A1');
  const [ttDay, setTtDay] = useState<DayOfWeek>('sun');
  const [ttStart, setTtStart] = useState('08:30');
  const [ttEnd, setTtEnd] = useState('10:30');
  const [ttSubEn, setTtSubEn] = useState('');
  const [ttSubAr, setTtSubAr] = useState('');
  const [ttRoom, setTtRoom] = useState('');
  const [ttImgTitleEn, setTtImgTitleEn] = useState('');
  const [ttImgTitleAr, setTtImgTitleAr] = useState('');
  const [ttImgFile, setTtImgFile] = useState<File | null>(null);

  // Form states — Announcement
  const [anTitleEn, setAnTitleEn] = useState('');
  const [anTitleAr, setAnTitleAr] = useState('');
  const [anBodyEn, setAnBodyEn] = useState('');
  const [anBodyAr, setAnBodyAr] = useState('');
  const [anStage, setAnStage] = useState<string>('');
  const [anGroup, setAnGroup] = useState<string>('');
  const [anPriority, setAnPriority] = useState<'normal' | 'important'>('normal');

  // Form states — Quiz Builder
  const [qzCourseId, setQzCourseId] = useState(courses[0]?.id || '');
  const [qzTitleEn, setQzTitleEn] = useState('');
  const [qzTitleAr, setQzTitleAr] = useState('');
  const [qzDescEn, setQzDescEn] = useState('');
  const [qzDescAr, setQzDescAr] = useState('');
  const [qzQuestions, setQzQuestions] = useState([
    {
      questionEn: '',
      questionAr: '',
      optionsEn: ['', '', '', ''],
      optionsAr: ['', '', '', ''],
      correctIndex: 0,
      explanationEn: '',
      explanationAr: '',
    },
  ]);

  useEffect(() => {
    if (!lCourseId && courses[0]) setLCourseId(courses[0].id);
    if (!qzCourseId && courses[0]) setQzCourseId(courses[0].id);
  }, [courses, lCourseId, qzCourseId]);

  async function loadAdminData() {
    try {
      const ov = await apiRequest<AdminOverview>('/api/admin/overview');
      setOverview(ov);
    } catch {
      // ignore
    }
    if (can('manage_students')) {
      try {
        const res = await apiRequest<{ students: User[] }>('/api/admin/students');
        setStudents(res.students);
      } catch {
        // ignore
      }
    }
    try {
      const res = await apiRequest<{ admins: User[] }>('/api/admin/admins');
      setAdmins(res.admins);
    } catch {
      // ignore
    }
    try {
      const sRes = await apiRequest<{
        achievementBounds: { min: number; max: number };
        ai: { enabled: boolean; maxMessagesPerHour: number };
      }>('/api/settings/public');
      if (sRes.achievementBounds) {
        setPtsMin(sRes.achievementBounds.min);
        setPtsMax(sRes.achievementBounds.max);
      }
      if (sRes.ai) {
        setAiEnabled(sRes.ai.enabled);
        setAiHourlyLimit(sRes.ai.maxMessagesPerHour);
      }
    } catch {
      // ignore
    }
    if (can('moderate_chats')) {
      try {
        const res = await apiRequest<{ reports: ContentReport[] }>('/api/admin/reports');
        setReports(res.reports || []);
      } catch {
        // ignore
      }
    }
    try {
      const res = await apiRequest<{ logs: AuditLogItem[] }>('/api/admin/audit-logs');
      setAuditLogs(res.logs || []);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void loadAdminData();
  }, [tab]);

  function flash(msg: string) {
    setNotice(msg);
    setError('');
    setTimeout(() => setNotice(''), 3500);
  }

  async function handleStudentAction(studentId: string, body: { status?: string; stage?: number; groupCode?: GroupCode }) {
    try {
      await apiRequest(`/api/admin/students/${studentId}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      flash(t.saved);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    }
  }

  async function handleToggleClassRep(st: User) {
    const nextRole = st.role === 'class_rep' ? 'student' : 'class_rep';
    try {
      await apiRequest(`/api/admin/users/${st.id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({
          role: nextRole,
          repStage: st.stage,
          repSection: st.section || st.group_code?.charAt(0) || 'A',
          repShift: st.study_shift || 'morning',
        }),
      });
      flash(t.saved);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Role update failed');
    }
  }

  async function handleReportAction(reportId: string, status: 'reviewed' | 'resolved' | 'dismissed') {
    try {
      await apiRequest(`/api/admin/reports/${reportId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      flash(t.saved);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update report');
    }
  }

  async function handleCreateAdmin(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/admin/admins', {
        method: 'POST',
        body: JSON.stringify({ fullName: admName, email: admEmail, password: admPass, permissions: admPerms }),
      });
      setAdmName('');
      setAdmEmail('');
      setAdmPass('');
      flash(t.saved);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create admin');
    }
  }

  async function handleDeleteAdmin(id: string) {
    try {
      await apiRequest(`/api/admin/admins/${id}`, { method: 'DELETE' });
      flash(t.saved);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete admin');
    }
  }

  async function handleCreateCourse(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/courses', {
        method: 'POST',
        body: JSON.stringify({
          stage: cStage,
          semester: cSem,
          code: cCode,
          nameEn: cNameEn,
          nameAr: cNameAr,
          credits: cCredits,
          descriptionEn: cDescEn,
          descriptionAr: cDescAr,
        }),
      });
      setCCode('');
      setCNameEn('');
      setCNameAr('');
      setCDescEn('');
      setCDescAr('');
      flash(t.saved);
      onRefreshAll();
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add subject');
    }
  }

  async function handleUploadLecture(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const form = new FormData();
      form.append('courseId', lCourseId);
      form.append('groupCode', lType === 'pdf' && lGroup === 'ALL' ? 'A1' : lGroup);
      form.append('fileType', lType);
      form.append('titleEn', lTitleEn);
      form.append('titleAr', lTitleAr);
      if (lExtUrl) form.append('externalUrl', lExtUrl);
      if (lSumEn) form.append('summaryTextEn', lSumEn);
      if (lSumAr) form.append('summaryTextAr', lSumAr);
      if (lFile && lType === 'pdf') form.append('file', lFile);

      await apiRequest('/api/lectures', { method: 'POST', body: form });
      setLTitleEn('');
      setLTitleAr('');
      setLExtUrl('');
      setLSumEn('');
      setLSumAr('');
      setLFile(null);
      flash(t.saved);
      onRefreshAll();
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    }
  }

  async function handleAddTimetableSlot(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/timetable', {
        method: 'POST',
        body: JSON.stringify({
          stage: ttStage,
          semester: ttSem,
          groupCode: ttGroup,
          dayOfWeek: ttDay,
          startTime: ttStart,
          endTime: ttEnd,
          subjectNameEn: ttSubEn,
          subjectNameAr: ttSubAr,
          room: ttRoom,
        }),
      });
      setTtSubEn('');
      setTtSubAr('');
      setTtRoom('');
      flash(t.saved);
      onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add slot');
    }
  }

  async function handleUploadTimetableImage(e: FormEvent) {
    e.preventDefault();
    if (!ttImgFile) {
      setError(lang === 'ar' ? 'يرجى اختيار صورة أولاً.' : 'Please choose an image file first.');
      return;
    }
    setError('');
    try {
      const form = new FormData();
      form.append('stage', String(ttStage));
      form.append('semester', String(ttSem));
      form.append('groupCode', ttGroup);
      form.append('titleEn', ttImgTitleEn);
      form.append('titleAr', ttImgTitleAr);
      form.append('image', ttImgFile);
      await apiRequest('/api/timetable/images', { method: 'POST', body: form });
      setTtImgTitleEn('');
      setTtImgTitleAr('');
      setTtImgFile(null);
      flash(t.saved);
      onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload timetable image');
    }
  }

  async function handlePostAnnouncement(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/announcements', {
        method: 'POST',
        body: JSON.stringify({
          titleEn: anTitleEn,
          titleAr: anTitleAr,
          bodyEn: anBodyEn,
          bodyAr: anBodyAr,
          targetStage: anStage ? Number(anStage) : null,
          targetGroup: anGroup || null,
          priority: anPriority,
        }),
      });
      setAnTitleEn('');
      setAnTitleAr('');
      setAnBodyEn('');
      setAnBodyAr('');
      flash(t.saved);
      onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post announcement');
    }
  }

  async function handleCreateQuiz(e: FormEvent) {
    e.preventDefault();
    setError('');
    const course = courses.find((c) => c.id === qzCourseId);
    if (!course) return;
    try {
      await apiRequest('/api/quizzes', {
        method: 'POST',
        body: JSON.stringify({
          courseId: course.id,
          stage: course.stage,
          semester: course.semester,
          titleEn: qzTitleEn,
          titleAr: qzTitleAr,
          descriptionEn: qzDescEn,
          descriptionAr: qzDescAr,
          timeLimitMin: 15,
          questions: qzQuestions.map((q) => {
            const cleanedEn = q.optionsEn.map((o) => o.trim());
            const cleanedAr = q.optionsAr.map((o, i) => o.trim() || cleanedEn[i] || '');
            const validPairs = cleanedEn
              .map((en, i) => ({ en, ar: cleanedAr[i] }))
              .filter((p) => p.en.length > 0);
            return {
              ...q,
              optionsEn: validPairs.map((p) => p.en),
              optionsAr: validPairs.map((p) => p.ar),
            };
          }),
        }),
      });
      setQzTitleEn('');
      setQzTitleAr('');
      setQzDescEn('');
      setQzDescAr('');
      setQzQuestions([
        {
          questionEn: '',
          questionAr: '',
          optionsEn: ['', '', '', ''],
          optionsAr: ['', '', '', ''],
          correctIndex: 0,
          explanationEn: '',
          explanationAr: '',
        },
      ]);
      flash(t.saved);
      onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create quiz');
    }
  }

  const tabs: Array<{ id: AdminTab; label: string; visible: boolean }> = [
    { id: 'overview', label: t.tabOverview, visible: true },
    { id: 'students', label: t.tabStudents, visible: can('manage_students') },
    { id: 'admins', label: t.tabAdmins, visible: true },
    { id: 'files', label: t.tabFiles, visible: can('manage_files') },
    { id: 'courses', label: t.tabCurriculum, visible: can('manage_courses') },
    { id: 'timetable', label: t.tabManageTimetable, visible: can('manage_timetable') },
    { id: 'announcements', label: t.tabManageAnnouncements, visible: can('manage_announcements') },
    { id: 'quizzes', label: t.tabManageQuizzes, visible: can('manage_courses') },
    { id: 'reports', label: t.tabReports, visible: can('moderate_chats') },
    { id: 'audit', label: t.tabAuditLogs, visible: true },
    { id: 'settings', label: lang === 'ar' ? 'الإعدادات' : 'Settings', visible: user.role === 'super_admin' },
  ];

  const filteredStudents = students.filter((s) => studentFilter === 'all' || s.status === studentFilter);

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-white">
          <Shield className="h-5 w-5 text-amber-300" />
          <span>{t.navAdmin}</span>
        </h1>
        <p className="mt-1 text-sm text-slate-400">{t.adminNotice}</p>
      </div>

      {/* Scrollable Admin Navigation Tabs */}
      <div className="flex items-center gap-1 rounded-xl bg-[#0D182C] p-1 border border-slate-800/80 overflow-x-auto">
        {tabs
          .filter((x) => x.visible)
          .map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => { setTab(item.id); setError(''); setNotice(''); }}
              className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                tab === item.id ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-950/35 px-4 py-3 text-sm text-emerald-200">
          <Check className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">{error}</div>
      )}

      {/* OVERVIEW */}
      {tab === 'overview' && overview && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {[
            { label: lang === 'ar' ? 'طلبات بانتظار الموافقة' : 'Pending Approvals', val: overview.pendingStudents, tone: 'text-amber-300' },
            { label: lang === 'ar' ? 'الطلبة المعتمدون' : 'Approved Students', val: overview.approvedStudents, tone: 'text-white' },
            { label: lang === 'ar' ? 'المواد الدراسية' : 'Subjects', val: overview.totalCourses, tone: 'text-white' },
            { label: lang === 'ar' ? 'ملفات PDF المرفوعة' : 'PDF Lectures', val: overview.totalLectures, tone: 'text-sky-300' },
            { label: lang === 'ar' ? 'الملخصات الدراسية' : 'Summaries', val: overview.totalSummaries, tone: 'text-white' },
            { label: lang === 'ar' ? 'اختبارات MCQ' : 'MCQ Quizzes', val: overview.totalQuizzes, tone: 'text-white' },
            { label: lang === 'ar' ? 'المشرفون' : 'Administrators', val: overview.totalAdmins, tone: 'text-white' },
          ].map((k) => (
            <div key={k.label} className="rounded-2xl border border-slate-800/80 bg-[#0D182C] p-5">
              <p className="text-xs text-slate-400">{k.label}</p>
              <p className={`font-mono-num mt-2 text-3xl font-bold ${k.tone}`}>{k.val}</p>
            </div>
          ))}
        </div>
      )}

      {/* STUDENTS */}
      {tab === 'students' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[#0D182C] p-1 border border-slate-800/80 w-fit">
            {['all', 'pending', 'approved', 'rejected', 'suspended'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStudentFilter(st)}
                className={`min-h-[38px] rounded-lg px-3 text-xs font-semibold capitalize whitespace-nowrap ${
                  studentFilter === st ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                {st === 'all'
                  ? t.filterAll
                  : st === 'pending'
                    ? t.statusPending
                    : st === 'approved'
                      ? t.statusApproved
                      : st === 'rejected'
                        ? t.statusRejected
                        : t.statusSuspended}
              </button>
            ))}
          </div>

          <div className="rounded-2xl border border-slate-800/80 bg-[#0D182C] divide-y divide-slate-800/70">
            {filteredStudents.length === 0 ? (
              <p className="px-6 py-10 text-center text-sm text-slate-400">
                {lang === 'ar' ? 'لا يوجد طلبة مسجلون في هذا التصنيف حالياً.' : 'No registered students in this filter yet.'}
              </p>
            ) : (
              filteredStudents.map((st) => (
                <div key={st.id} className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <p className="text-base font-semibold text-white">{st.full_name}</p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {st.email} · {t.stage} {st.stage} · {t.group} {st.group_code} ·{' '}
                      <span
                        className={
                          st.status === 'approved'
                            ? 'text-emerald-300'
                            : st.status === 'pending'
                              ? 'text-amber-300'
                              : 'text-rose-300'
                        }
                      >
                        {st.status === 'approved'
                          ? t.statusApproved
                          : st.status === 'pending'
                            ? t.statusPending
                            : st.status === 'rejected'
                              ? t.statusRejected
                              : t.statusSuspended}
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={st.stage || 1}
                      onChange={(e) => handleStudentAction(st.id, { stage: Number(e.target.value) })}
                      className="min-h-[38px] rounded-lg border border-slate-700 bg-[#070E1A] px-2.5 text-xs text-slate-100"
                    >
                      {ALL_STAGES.map((n) => (
                        <option key={n} value={n}>{t.stage} {n}</option>
                      ))}
                    </select>
                    <select
                      value={st.group_code || 'A1'}
                      onChange={(e) => handleStudentAction(st.id, { groupCode: e.target.value as GroupCode })}
                      className="min-h-[38px] rounded-lg border border-slate-700 bg-[#070E1A] px-2.5 text-xs text-slate-100"
                    >
                      {ALL_GROUPS.map((g) => (
                        <option key={g} value={g}>{g}</option>
                      ))}
                    </select>
                    {st.status !== 'approved' && (
                      <button
                        type="button"
                        onClick={() => handleStudentAction(st.id, { status: 'approved' })}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        <span>{t.approve}</span>
                      </button>
                    )}
                    {st.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => handleStudentAction(st.id, { status: 'rejected' })}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 text-xs font-semibold text-rose-300 hover:bg-rose-950/40"
                      >
                        <UserX className="h-3.5 w-3.5" />
                        <span>{t.reject}</span>
                      </button>
                    )}
                    {st.status === 'approved' && (
                      <>
                        {user.role === 'super_admin' && (
                          <button
                            type="button"
                            onClick={() => void handleToggleClassRep(st)}
                            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${
                              st.role === 'class_rep'
                                ? 'border-amber-400/60 bg-amber-400/15 text-amber-300'
                                : 'border-slate-700 text-slate-300 hover:border-amber-400/40'
                            }`}
                          >
                            {st.role === 'class_rep' ? t.roleClassRep : `+ ${t.roleClassRep}`}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleStudentAction(st.id, { status: 'suspended' })}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 px-3 text-xs font-medium text-slate-300 hover:bg-slate-800"
                        >
                          {t.suspend}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ADMINS */}
      {tab === 'admins' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7 rounded-2xl border border-slate-800/80 bg-[#0D182C] divide-y divide-slate-800/70">
            {admins.map((adm) => (
              <div key={adm.id} className="flex items-start justify-between gap-4 p-5">
                <div className="min-w-0">
                  <p className="text-base font-semibold text-white">
                    {adm.full_name} ·{' '}
                    <span className="text-xs font-medium text-amber-300">
                      {adm.role === 'super_admin' ? t.roleSuperAdmin : t.roleAdmin}
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">{adm.email}</p>
                  <p className="mt-2 text-xs leading-relaxed text-slate-300">
                    {adm.permissions.map((p) => tPermission(p, lang)).join(' · ')}
                  </p>
                </div>
                {user.role === 'super_admin' && adm.role !== 'super_admin' && (
                  <button
                    type="button"
                    onClick={() => handleDeleteAdmin(adm.id)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-rose-400 hover:bg-rose-950/50"
                    aria-label={t.delete}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {user.role === 'super_admin' && (
            <form onSubmit={handleCreateAdmin} className="lg:col-span-5 rounded-2xl border border-slate-800/80 bg-[#0D182C] p-5 space-y-4">
              <h3 className="text-base font-semibold text-white">{t.addAdmin}</h3>
              <input
                type="text"
                required
                placeholder={t.fullName}
                value={admName}
                onChange={(e) => setAdmName(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3.5 text-sm text-white"
              />
              <input
                type="email"
                required
                dir="ltr"
                placeholder={t.email}
                value={admEmail}
                onChange={(e) => setAdmEmail(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3.5 text-sm text-white"
              />
              <input
                type="password"
                required
                minLength={8}
                dir="ltr"
                placeholder={t.password}
                value={admPass}
                onChange={(e) => setAdmPass(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3.5 text-sm text-white"
              />
              <div className="space-y-2 pt-1">
                {ALL_ADMIN_PERMISSIONS.map((perm) => (
                  <label key={perm} className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={admPerms.includes(perm)}
                      onChange={(e) =>
                        setAdmPerms((prev) =>
                          e.target.checked ? [...prev, perm] : prev.filter((x) => x !== perm)
                        )
                      }
                      className="rounded border-slate-600 accent-sky-500"
                    />
                    <span>{tPermission(perm, lang)}</span>
                  </label>
                ))}
              </div>
              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-sky-500 text-sm font-semibold text-slate-950 hover:bg-sky-400"
              >
                {t.addAdmin}
              </button>
            </form>
          )}
        </div>
      )}

      {/* FILES & SUMMARIES */}
      {tab === 'files' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleUploadLecture} className="lg:col-span-5 rounded-2xl border border-slate-800/80 bg-[#0D182C] p-5 space-y-3.5">
            <h3 className="flex items-center gap-2 text-base font-semibold text-white">
              <FileUp className="h-4 w-4 text-sky-400" />
              <span>{t.addLecture}</span>
            </h3>

            <div className="flex gap-1 rounded-lg bg-[#070E1A] p-1">
              <button
                type="button"
                onClick={() => { setLType('pdf'); if (lGroup === 'ALL') setLGroup('A1'); }}
                className={`flex-1 min-h-[36px] rounded-md text-xs font-semibold ${lType === 'pdf' ? 'bg-sky-500 text-slate-950' : 'text-slate-300'}`}
              >
                {t.pdfFile}
              </button>
              <button
                type="button"
                onClick={() => setLType('summary')}
                className={`flex-1 min-h-[36px] rounded-md text-xs font-semibold ${lType === 'summary' ? 'bg-sky-500 text-slate-950' : 'text-slate-300'}`}
              >
                {t.summaryNote}
              </button>
            </div>

            <select
              value={lCourseId}
              onChange={(e) => setLCourseId(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white"
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  S{c.stage} · Sem {c.semester} · {lang === 'ar' ? c.name_ar : c.name_en}
                </option>
              ))}
            </select>

            <select
              value={lGroup}
              onChange={(e) => setLGroup(e.target.value as GroupCode | 'ALL')}
              className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white"
            >
              {lType === 'summary' && <option value="ALL">{t.allGroups}</option>}
              {ALL_GROUPS.map((g) => (
                <option key={g} value={g}>{t.group} {g}</option>
              ))}
            </select>

            <input
              type="text"
              required
              placeholder="Title (English)"
              value={lTitleEn}
              onChange={(e) => setLTitleEn(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3.5 text-sm text-white"
            />
            <input
              type="text"
              required
              dir="rtl"
              placeholder="العنوان (بالعربية)"
              value={lTitleAr}
              onChange={(e) => setLTitleAr(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3.5 text-sm text-white"
            />

            {lType === 'pdf' ? (
              <>
                <label className="flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-600 bg-[#070E1A] px-4 text-xs text-slate-300 hover:border-sky-400">
                  <Upload className="h-4 w-4 text-sky-400" />
                  <span>{lFile ? lFile.name : t.attachPdfOptional}</span>
                  <input type="file" accept="application/pdf" className="sr-only" onChange={(e) => setLFile(e.target.files?.[0] || null)} />
                </label>
                <input
                  type="url"
                  dir="ltr"
                  placeholder={t.externalLinkOptional}
                  value={lExtUrl}
                  onChange={(e) => setLExtUrl(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3.5 text-sm text-white"
                />
              </>
            ) : (
              <>
                <textarea
                  rows={3}
                  placeholder="Summary notes (English)"
                  value={lSumEn}
                  onChange={(e) => setLSumEn(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-[#070E1A] p-3 text-sm text-white"
                />
                <textarea
                  rows={3}
                  dir="rtl"
                  placeholder="نص الملخص (بالعربية)"
                  value={lSumAr}
                  onChange={(e) => setLSumAr(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-[#070E1A] p-3 text-sm text-white"
                />
              </>
            )}

            <button
              type="submit"
              className="w-full min-h-[44px] rounded-xl bg-sky-500 text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              {t.upload}
            </button>
          </form>

          <div className="lg:col-span-7 rounded-2xl border border-slate-800/80 bg-[#0D182C] divide-y divide-slate-800/70 max-h-[600px] overflow-y-auto">
            {lectures.map((lec) => (
              <div key={lec.id} className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">
                    {lang === 'ar' ? lec.title_ar : lec.title_en}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    S{lec.stage} · Sem {lec.semester} · {lec.group_code === 'ALL' ? t.allGroups : `${t.group} ${lec.group_code}`} ·{' '}
                    {lec.file_type === 'pdf' ? (lec.file_size ? formatBytes(lec.file_size) : 'PDF') : t.summaryNote}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/api/lectures/${lec.id}`, { method: 'DELETE' });
                    onRefreshAll();
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-rose-400 hover:bg-rose-950/50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* COURSES */}
      {tab === 'courses' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleCreateCourse} className="lg:col-span-5 rounded-2xl border border-slate-800/80 bg-[#0D182C] p-5 space-y-3">
            <h3 className="text-base font-semibold text-white">{t.addCourse}</h3>
            <div className="grid grid-cols-3 gap-2">
              <select value={cStage} onChange={(e) => setCStage(Number(e.target.value))} className="min-h-[40px] rounded-lg border border-slate-700 bg-[#070E1A] px-2 text-xs text-white">
                {ALL_STAGES.map((s) => <option key={s} value={s}>S{s}</option>)}
              </select>
              <select value={cSem} onChange={(e) => setCSem(Number(e.target.value))} className="min-h-[40px] rounded-lg border border-slate-700 bg-[#070E1A] px-2 text-xs text-white">
                {ALL_SEMESTERS.map((s) => <option key={s} value={s}>Sem {s}</option>)}
              </select>
              <input type="number" min={1} max={8} value={cCredits} onChange={(e) => setCCredits(Number(e.target.value))} className="min-h-[40px] rounded-lg border border-slate-700 bg-[#070E1A] px-2 text-xs text-white" placeholder="Credits" />
            </div>
            <input required placeholder="Code (e.g. NUR207)" value={cCode} onChange={(e) => setCCode(e.target.value)} dir="ltr" className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
            <input required placeholder="Subject name (English)" value={cNameEn} onChange={(e) => setCNameEn(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
            <input required dir="rtl" placeholder="اسم المادة (بالعربية)" value={cNameAr} onChange={(e) => setCNameAr(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
            <input placeholder="Description (English)" value={cDescEn} onChange={(e) => setCDescEn(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
            <input dir="rtl" placeholder="وصف مختصر (بالعربية)" value={cDescAr} onChange={(e) => setCDescAr(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
            <button type="submit" className="w-full min-h-[44px] rounded-xl bg-sky-500 text-sm font-semibold text-slate-950 hover:bg-sky-400">{t.addCourse}</button>
          </form>

          <div className="lg:col-span-7 rounded-2xl border border-slate-800/80 bg-[#0D182C] divide-y divide-slate-800/70 max-h-[560px] overflow-y-auto">
            {courses.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">
                    <span className="font-mono-num text-sky-300 me-2">{c.code}</span>
                    {lang === 'ar' ? c.name_ar : c.name_en}
                  </p>
                  <p className="text-xs text-slate-400">{t.stage} {c.stage} · {t.semester} {c.semester} · {c.credits} {t.credits}</p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/api/courses/${c.id}`, { method: 'DELETE' });
                    onRefreshAll();
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-rose-400 hover:bg-rose-950/50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TIMETABLE */}
      {tab === 'timetable' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <form onSubmit={handleAddTimetableSlot} className="rounded-2xl border border-slate-800/80 bg-[#0D182C] p-5 space-y-3">
              <h3 className="text-base font-semibold text-white">{t.addScheduleSlot}</h3>
              <div className="grid grid-cols-3 gap-2">
                <select value={ttStage} onChange={(e) => setTtStage(Number(e.target.value))} className="min-h-[40px] rounded-lg border border-slate-700 bg-[#070E1A] px-2 text-xs text-white">
                  {ALL_STAGES.map((s) => <option key={s} value={s}>{t.stage} {s}</option>)}
                </select>
                <select value={ttSem} onChange={(e) => setTtSem(Number(e.target.value))} className="min-h-[40px] rounded-lg border border-slate-700 bg-[#070E1A] px-2 text-xs text-white">
                  {ALL_SEMESTERS.map((s) => <option key={s} value={s}>{t.semester} {s}</option>)}
                </select>
                <select value={ttGroup} onChange={(e) => setTtGroup(e.target.value as GroupCode | 'ALL')} className="min-h-[40px] rounded-lg border border-slate-700 bg-[#070E1A] px-2 text-xs text-white">
                  <option value="ALL">{t.allGroups}</option>
                  {ALL_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <select value={ttDay} onChange={(e) => setTtDay(e.target.value as DayOfWeek)} className="min-h-[40px] rounded-lg border border-slate-700 bg-[#070E1A] px-2 text-xs text-white">
                  {ALL_DAYS.map((d) => <option key={d} value={d}>{tDay(d, lang)}</option>)}
                </select>
                <input type="time" value={ttStart} onChange={(e) => setTtStart(e.target.value)} className="min-h-[40px] rounded-lg border border-slate-700 bg-[#070E1A] px-2 text-xs text-white font-mono-num" />
                <input type="time" value={ttEnd} onChange={(e) => setTtEnd(e.target.value)} className="min-h-[40px] rounded-lg border border-slate-700 bg-[#070E1A] px-2 text-xs text-white font-mono-num" />
              </div>
              <input required placeholder="Lecture name (English)" value={ttSubEn} onChange={(e) => setTtSubEn(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
              <input required dir="rtl" placeholder="اسم المحاضرة (بالعربية)" value={ttSubAr} onChange={(e) => setTtSubAr(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
              <input placeholder="Hall / Hospital Ward" value={ttRoom} onChange={(e) => setTtRoom(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
              <button type="submit" className="w-full min-h-[44px] rounded-xl bg-sky-500 text-sm font-semibold text-slate-950 hover:bg-sky-400">{t.addScheduleSlot}</button>
            </form>

            <form onSubmit={handleUploadTimetableImage} className="rounded-2xl border border-slate-800/80 bg-[#0D182C] p-5 space-y-3">
              <h3 className="flex items-center gap-2 text-base font-semibold text-white">
                <ImageIcon className="h-4 w-4 text-sky-400" />
                <span>{t.uploadTimetableImage}</span>
              </h3>
              <p className="text-xs text-slate-400">
                {lang === 'ar'
                  ? `سيتم ربط الصورة بالمرحلة ${ttStage} · الفصل ${ttSem} · ${ttGroup === 'ALL' ? 'جميع المجموعات' : ttGroup}.`
                  : `Uses selected Stage ${ttStage} · Semester ${ttSem} · ${ttGroup === 'ALL' ? 'All Groups' : ttGroup}.`}
              </p>
              <input required placeholder="Image title (English)" value={ttImgTitleEn} onChange={(e) => setTtImgTitleEn(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
              <input required dir="rtl" placeholder="عنوان صورة الجدول (بالعربية)" value={ttImgTitleAr} onChange={(e) => setTtImgTitleAr(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
              <label className="flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-600 bg-[#070E1A] px-4 text-xs text-slate-300 hover:border-sky-400">
                <Upload className="h-4 w-4 text-sky-400" />
                <span>{ttImgFile ? ttImgFile.name : 'PNG / JPG / WEBP (max 8 MB)'}</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => setTtImgFile(e.target.files?.[0] || null)} />
              </label>
              <button type="submit" className="w-full min-h-[44px] rounded-xl bg-sky-500 text-sm font-semibold text-slate-950 hover:bg-sky-400">{t.uploadTimetableImage}</button>

              {timetableImages.length > 0 && (
                <div className="pt-3 border-t border-slate-800 space-y-2">
                  {timetableImages.map((img) => (
                    <div key={img.id} className="flex items-center justify-between text-xs text-slate-300">
                      <span className="truncate">{lang === 'ar' ? img.title_ar : img.title_en}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/timetable/images/${img.id}`, { method: 'DELETE' });
                          onRefreshAll();
                        }}
                        className="text-rose-400 hover:text-rose-300 px-2"
                      >
                        {t.delete}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </form>
          </div>

          <div className="rounded-2xl border border-slate-800/80 bg-[#0D182C] divide-y divide-slate-800/70 max-h-[400px] overflow-y-auto">
            {timetable.map((slot) => (
              <div key={slot.id} className="flex items-center justify-between gap-4 p-4">
                <div>
                  <p className="text-sm font-semibold text-white">{lang === 'ar' ? slot.subject_name_ar : slot.subject_name_en}</p>
                  <p className="text-xs text-slate-400 font-mono-num">
                    S{slot.stage} · Sem {slot.semester} · {slot.group_code} · {tDay(slot.day_of_week, lang)} · {slot.start_time}–{slot.end_time}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/api/timetable/${slot.id}`, { method: 'DELETE' });
                    onRefreshAll();
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-rose-400 hover:bg-rose-950/50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ANNOUNCEMENTS */}
      {tab === 'announcements' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handlePostAnnouncement} className="lg:col-span-5 rounded-2xl border border-slate-800/80 bg-[#0D182C] p-5 space-y-3">
            <h3 className="text-base font-semibold text-white">{t.postAnnouncement}</h3>
            <div className="grid grid-cols-3 gap-2">
              <select value={anStage} onChange={(e) => setAnStage(e.target.value)} className="min-h-[40px] rounded-lg border border-slate-700 bg-[#070E1A] px-2 text-xs text-white">
                <option value="">{t.allStages}</option>
                {ALL_STAGES.map((s) => <option key={s} value={s}>{t.stage} {s}</option>)}
              </select>
              <select value={anGroup} onChange={(e) => setAnGroup(e.target.value)} className="min-h-[40px] rounded-lg border border-slate-700 bg-[#070E1A] px-2 text-xs text-white">
                <option value="">{t.allGroups}</option>
                {ALL_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
              <select value={anPriority} onChange={(e) => setAnPriority(e.target.value as 'normal' | 'important')} className="min-h-[40px] rounded-lg border border-slate-700 bg-[#070E1A] px-2 text-xs text-white">
                <option value="normal">{t.normal}</option>
                <option value="important">{t.important}</option>
              </select>
            </div>
            <input required placeholder="Title (English)" value={anTitleEn} onChange={(e) => setAnTitleEn(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
            <input required dir="rtl" placeholder="العنوان (بالعربية)" value={anTitleAr} onChange={(e) => setAnTitleAr(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
            <textarea required rows={3} placeholder="Announcement text (English)" value={anBodyEn} onChange={(e) => setAnBodyEn(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-[#070E1A] p-3 text-sm text-white" />
            <textarea required rows={3} dir="rtl" placeholder="نص الإعلان (بالعربية)" value={anBodyAr} onChange={(e) => setAnBodyAr(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-[#070E1A] p-3 text-sm text-white" />
            <button type="submit" className="w-full min-h-[44px] rounded-xl bg-sky-500 text-sm font-semibold text-slate-950 hover:bg-sky-400">{t.postAnnouncement}</button>
          </form>

          <div className="lg:col-span-7 rounded-2xl border border-slate-800/80 bg-[#0D182C] divide-y divide-slate-800/70">
            {announcements.map((a) => (
              <div key={a.id} className="flex items-start justify-between gap-4 p-4">
                <div>
                  <p className="text-sm font-semibold text-white">{lang === 'ar' ? a.title_ar : a.title_en}</p>
                  <p className="mt-1 text-xs text-slate-400">{lang === 'ar' ? a.body_ar : a.body_en}</p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/api/announcements/${a.id}`, { method: 'DELETE' });
                    onRefreshAll();
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-rose-400 hover:bg-rose-950/50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* QUIZZES */}
      {tab === 'quizzes' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleCreateQuiz} className="lg:col-span-7 rounded-2xl border border-slate-800/80 bg-[#0D182C] p-5 space-y-4">
            <h3 className="text-base font-semibold text-white">{t.createQuiz}</h3>
            <select value={qzCourseId} onChange={(e) => setQzCourseId(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white">
              {courses.map((c) => <option key={c.id} value={c.id}>S{c.stage} · {lang === 'ar' ? c.name_ar : c.name_en}</option>)}
            </select>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input required placeholder="Quiz Title (EN)" value={qzTitleEn} onChange={(e) => setQzTitleEn(e.target.value)} className="min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
              <input required dir="rtl" placeholder="عنوان الاختبار (AR)" value={qzTitleAr} onChange={(e) => setQzTitleAr(e.target.value)} className="min-h-[42px] rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white" />
            </div>

            {qzQuestions.map((q, idx) => (
              <div key={idx} className="rounded-xl border border-slate-800 bg-[#070E1A]/60 p-4 space-y-3">
                <p className="text-xs font-semibold text-sky-300">Q{idx + 1}</p>
                <input required placeholder="Question (EN)" value={q.questionEn} onChange={(e) => {
                  const next = [...qzQuestions]; next[idx].questionEn = e.target.value; setQzQuestions(next);
                }} className="w-full min-h-[40px] rounded-lg border border-slate-700 bg-[#0D182C] px-3 text-xs text-white" />
                <input required dir="rtl" placeholder="السؤال (AR)" value={q.questionAr} onChange={(e) => {
                  const next = [...qzQuestions]; next[idx].questionAr = e.target.value; setQzQuestions(next);
                }} className="w-full min-h-[40px] rounded-lg border border-slate-700 bg-[#0D182C] px-3 text-xs text-white" />
                <div className="grid grid-cols-2 gap-2">
                  {[0, 1, 2, 3].map((optIdx) => (
                    <input
                      key={`en-${optIdx}`}
                      required={optIdx < 2}
                      placeholder={`${t.optionLabel} ${optIdx + 1} (EN)`}
                      value={q.optionsEn[optIdx]}
                      onChange={(e) => {
                        const next = [...qzQuestions];
                        next[idx].optionsEn[optIdx] = e.target.value;
                        setQzQuestions(next);
                      }}
                      className="min-h-[38px] rounded-lg border border-slate-700 bg-[#0D182C] px-2.5 text-xs text-white"
                    />
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {[0, 1, 2, 3].map((optIdx) => (
                    <input
                      key={`ar-${optIdx}`}
                      dir="rtl"
                      placeholder={`${t.optionLabel} ${optIdx + 1} (AR)`}
                      value={q.optionsAr[optIdx]}
                      onChange={(e) => {
                        const next = [...qzQuestions];
                        next[idx].optionsAr[optIdx] = e.target.value;
                        setQzQuestions(next);
                      }}
                      className="min-h-[38px] rounded-lg border border-slate-700 bg-[#0D182C] px-2.5 text-xs text-white"
                    />
                  ))}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    placeholder={`${t.explanation} (EN)`}
                    value={q.explanationEn}
                    onChange={(e) => {
                      const next = [...qzQuestions];
                      next[idx].explanationEn = e.target.value;
                      setQzQuestions(next);
                    }}
                    className="min-h-[38px] rounded-lg border border-slate-700 bg-[#0D182C] px-2.5 text-xs text-white"
                  />
                  <input
                    dir="rtl"
                    placeholder={`${t.explanation} (AR)`}
                    value={q.explanationAr}
                    onChange={(e) => {
                      const next = [...qzQuestions];
                      next[idx].explanationAr = e.target.value;
                      setQzQuestions(next);
                    }}
                    className="min-h-[38px] rounded-lg border border-slate-700 bg-[#0D182C] px-2.5 text-xs text-white"
                  />
                </div>
                <select value={q.correctIndex} onChange={(e) => {
                  const next = [...qzQuestions]; next[idx].correctIndex = Number(e.target.value); setQzQuestions(next);
                }} className="min-h-[38px] rounded-lg border border-slate-700 bg-[#0D182C] px-3 text-xs text-white">
                  <option value={0}>{t.correctOption}: 1</option>
                  <option value={1}>{t.correctOption}: 2</option>
                  <option value={2}>{t.correctOption}: 3</option>
                  <option value={3}>{t.correctOption}: 4</option>
                </select>
              </div>
            ))}

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() =>
                  setQzQuestions((prev) => [
                    ...prev,
                    { questionEn: '', questionAr: '', optionsEn: ['', '', '', ''], optionsAr: ['', '', '', ''], correctIndex: 0, explanationEn: '', explanationAr: '' },
                  ])
                }
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-700 px-4 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t.addQuestion}</span>
              </button>
              <button type="submit" className="min-h-[42px] rounded-xl bg-sky-500 px-6 text-sm font-semibold text-slate-950 hover:bg-sky-400">
                {t.createQuiz}
              </button>
            </div>
          </form>

          <div className="lg:col-span-5 rounded-2xl border border-slate-800/80 bg-[#0D182C] divide-y divide-slate-800/70">
            {quizzes.map((q) => (
              <div key={q.id} className="flex items-center justify-between gap-4 p-4">
                <div>
                  <p className="text-sm font-semibold text-white">{lang === 'ar' ? q.title_ar : q.title_en}</p>
                  <p className="text-xs text-slate-400">S{q.stage} · {q.question_count} {t.questions}</p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/api/quizzes/${q.id}`, { method: 'DELETE' });
                    onRefreshAll();
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-rose-400 hover:bg-rose-950/50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MODERATION REPORTS */}
      {tab === 'reports' && (
        <div className="rounded-2xl border border-slate-800/80 bg-[#0D182C] divide-y divide-slate-800/70">
          {reports.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-slate-400">
              {lang === 'ar' ? 'لا توجد بلاغات حالياً.' : 'No moderation reports right now.'}
            </p>
          ) : (
            reports.map((r) => (
              <div key={r.id} className="flex flex-col gap-3 p-5 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">
                    {r.target_type.toUpperCase()} · <span className="text-amber-300">{r.status}</span>
                  </p>
                  <p className="mt-1 text-xs text-slate-300">{r.reason}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {r.reporter_name} · {new Date(r.created_at).toLocaleString()}
                  </p>
                </div>
                {r.status === 'open' && (
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      onClick={() => void handleReportAction(r.id, 'resolved')}
                      className="min-h-[36px] rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-slate-950"
                    >
                      Resolve
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleReportAction(r.id, 'dismissed')}
                      className="min-h-[36px] rounded-lg border border-slate-700 px-3 text-xs text-slate-300"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* AUDIT LOGS */}
      {tab === 'audit' && (
        <div className="rounded-2xl border border-slate-800/80 bg-[#0D182C] divide-y divide-slate-800/70">
          {auditLogs.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-slate-400">
              {lang === 'ar' ? 'لا توجد سجلات تعديل بعد.' : 'No audit log entries yet.'}
            </p>
          ) : (
            auditLogs.map((log) => (
              <div key={log.id} className="flex flex-col gap-1 p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-sky-300">{log.action}</span>
                  <span className="font-mono-num text-[11px] text-slate-500">
                    {new Date(log.created_at).toLocaleString()}
                  </span>
                </div>
                <p className="text-slate-200">{log.summary}</p>
                <p className="text-[11px] text-slate-500">
                  {log.actor_name || log.actor_id || 'system'} ({log.actor_role || ''}) · {log.entity_type}
                </p>
              </div>
            ))
          )}
        </div>
      )}

      {/* SUPER ADMIN SETTINGS (NO API KEY INPUT) */}
      {tab === 'settings' && user.role === 'super_admin' && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError('');
            setNotice('');
            try {
              await apiRequest('/api/admin/settings', {
                method: 'PATCH',
                body: JSON.stringify({
                  achievementBounds: { min: Number(ptsMin), max: Number(ptsMax) },
                  ai: { enabled: aiEnabled, maxMessagesPerHour: Number(aiHourlyLimit) },
                }),
              });
              flash(lang === 'ar' ? 'تم حفظ الإعدادات بنجاح.' : 'Settings saved successfully.');
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Failed to save settings');
            }
          }}
          className="space-y-6 rounded-2xl border border-slate-800/80 bg-[#0D182C] p-6"
        >
          <div>
            <h2 className="text-base font-bold text-white">
              {lang === 'ar' ? 'حدود نقاط الإنجازات العشوائية' : 'Achievement Random Points Limits'}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {lang === 'ar'
                ? 'تحدد هذه القيم الحد الأدنى والأقصى المسموح به لممثلي الشعب عند إنشاء الإنجازات.'
                : 'Controls the allowed minimum and maximum points range for class representatives.'}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-4 max-w-md">
              <div>
                <label className="mb-1 block text-xs text-slate-300">
                  {lang === 'ar' ? 'الحد الأدنى' : 'Min Points'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={ptsMin}
                  onChange={(e) => setPtsMin(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">
                  {lang === 'ar' ? 'الحد الأقصى' : 'Max Points'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={ptsMax}
                  onChange={(e) => setPtsMax(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white"
                />
              </div>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-5">
            <h2 className="text-base font-bold text-white">
              {lang === 'ar' ? 'إعدادات مساعد NurseHub AI' : 'NurseHub AI Controls'}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {lang === 'ar'
                ? 'تفعيل أو إيقاف المساعد الذكي وتحديد حد الاستخدام بالساعة لكل طالب.'
                : 'Enable or pause the AI academic assistant and configure the per-student hourly limit.'}
            </p>
            <div className="mt-4 space-y-4 max-w-md">
              <label className="flex items-center gap-3 text-sm text-slate-200">
                <input
                  type="checkbox"
                  checked={aiEnabled}
                  onChange={(e) => setAiEnabled(e.target.checked)}
                  className="h-4 w-4 accent-[#D4AF37]"
                />
                <span>{lang === 'ar' ? 'تفعيل NurseHub AI للطلاب' : 'Enable NurseHub AI for students'}</span>
              </label>
              <div>
                <label className="mb-1 block text-xs text-slate-300">
                  {lang === 'ar' ? 'الحد الأقصى للرسائل / ساعة' : 'Max messages per hour (per student)'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={aiHourlyLimit}
                  onChange={(e) => setAiHourlyLimit(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-slate-700 bg-[#070E1A] px-3 text-sm text-white"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="h-10 rounded-xl bg-[#D4AF37] px-6 text-xs font-semibold text-[#070E1A] hover:bg-[#E2C15A]"
          >
            {lang === 'ar' ? 'حفظ الإعدادات' : 'Save Settings'}
          </button>
        </form>
      )}
    </div>
  );
}
