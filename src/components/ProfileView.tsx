import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  Camera,
  CheckCircle2,
  KeyRound,
  Laptop,
  LogOut,
  MailCheck,
  Shield,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { copy, tRole } from '../i18n.ts';
import { apiRequest, formatRelativeTime } from '../lib/api.ts';
import { RadarChart } from './RadarChart.tsx';
import type {
  Achievement,
  AttendanceRecord,
  AttendanceStats,
  GradeRecord,
  Language,
  LoginActivityItem,
  QuizAttemptSummary,
  RadarData,
  StudyShift,
  User,
  UserSessionItem,
} from '../types.ts';

interface ProfileViewProps {
  user: User;
  lang: Language;
  onUserUpdated: (user: User) => void;
  onLanguageChange: (lang: Language) => void;
  onSignOut: () => void;
}

export function ProfileView({
  user,
  lang,
  onUserUpdated,
  onLanguageChange,
  onSignOut,
}: ProfileViewProps) {
  const t = copy[lang];
  const fileRef = useRef<HTMLInputElement>(null);

  const [fullName, setFullName] = useState(user.full_name);
  const [studentIdCode, setStudentIdCode] = useState(user.student_id_code || '');
  const [bio, setBio] = useState(user.bio || '');
  const [studyShift, setStudyShift] = useState<StudyShift>(user.study_shift || 'morning');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Academic & security data
  const [grades, setGrades] = useState<GradeRecord[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [attStats, setAttStats] = useState<AttendanceStats | null>(null);
  const [quizAttempts, setQuizAttempts] = useState<QuizAttemptSummary[]>([]);
  const [achievements, setAchievements] = useState<Achievement[]>([]);
  const [stageRank, setStageRank] = useState<number | null>(null);
  const [radar, setRadar] = useState<RadarData | null>(null);

  const [sessions, setSessions] = useState<UserSessionItem[]>([]);
  const [loginHistory, setLoginHistory] = useState<LoginActivityItem[]>([]);
  const [verifyCodeInput, setVerifyCodeInput] = useState('');
  const [pendingCodePreview, setPendingCodePreview] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [revokeOthersOnChange, setRevokeOthersOnChange] = useState(true);
  const [pwSaving, setPwSaving] = useState(false);

  const loadExtended = useCallback(async () => {
    try {
      const [acad, ach, rad, sess, hist] = await Promise.all([
        apiRequest<{
          grades: GradeRecord[];
          attendance: AttendanceRecord[];
          attendanceStats: AttendanceStats;
          quizAttempts: QuizAttemptSummary[];
        }>('/api/academic/me'),
        apiRequest<{ achievements: Achievement[]; stageRank: number | null }>('/api/achievements/me/summary'),
        apiRequest<RadarData>('/api/students/me/radar'),
        apiRequest<{ sessions: UserSessionItem[] }>('/api/auth/sessions'),
        apiRequest<{ activity: LoginActivityItem[] }>('/api/auth/login-activity'),
      ]);
      setGrades(acad.grades || []);
      setAttendance(acad.attendance || []);
      setAttStats(acad.attendanceStats || null);
      setQuizAttempts(acad.quizAttempts || []);
      setAchievements(ach.achievements || []);
      setStageRank(ach.stageRank ?? null);
      setRadar(rad);
      setSessions(sess.sessions || []);
      setLoginHistory(hist.activity || []);
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void loadExtended();
  }, [loadExtended]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    setError(null);
    try {
      const res = await apiRequest<{ user: User }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ fullName, studentIdCode, bio, studyShift, language: lang }),
      });
      onUserUpdated(res.user);
      setFeedback(t.saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile');
    } finally {
      setSaving(false);
    }
  }

  async function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('avatar', file);
      const res = await apiRequest<{ user: User }>('/api/auth/avatar', { method: 'POST', body: form });
      onUserUpdated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleRevokeSession(prefix: string) {
    try {
      await apiRequest(`/api/auth/sessions/${prefix}`, { method: 'DELETE' });
      void loadExtended();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke session');
    }
  }

  async function handleRevokeOthers() {
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; revokedCount: number }>(
        '/api/auth/sessions/revoke-others',
        { method: 'POST' }
      );
      setFeedback(
        lang === 'ar'
          ? `تم إنهاء ${res.revokedCount} جلسة على الأجهزة الأخرى.`
          : `Signed out ${res.revokedCount} other device session(s).`
      );
      void loadExtended();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign out other devices');
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwSaving(true);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, revokeOtherSessions: revokeOthersOnChange }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setFeedback(t.passwordUpdated);
      void loadExtended();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password');
    } finally {
      setPwSaving(false);
    }
  }

  async function handleRequestEmailVerification() {
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        sent?: boolean;
        alreadyVerified?: boolean;
        smtpConfigured?: boolean;
        verificationCode?: string;
      }>('/api/auth/verify-email/request', { method: 'POST' });
      if (res.alreadyVerified) {
        onUserUpdated({ ...user, email_verified: true });
        setFeedback(t.emailVerified);
        return;
      }
      if (res.verificationCode) setPendingCodePreview(res.verificationCode);
      setFeedback(
        res.smtpConfigured
          ? lang === 'ar'
            ? 'تم إرسال رمز التحقق إلى بريدك الإلكتروني.'
            : 'Verification code sent to your email.'
          : lang === 'ar'
            ? 'تم إنشاء رمز تحقق (وضع المعاينة).'
            : 'Verification code generated (preview mode).'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request code');
    }
  }

  async function handleConfirmEmailVerification(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ user: User }>('/api/auth/verify-email/confirm', {
        method: 'POST',
        body: JSON.stringify({ code: verifyCodeInput.trim() }),
      });
      if (res.user) {
        onUserUpdated(res.user);
        setPendingCodePreview(null);
        setVerifyCodeInput('');
        setFeedback(t.emailVerified);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code');
    }
  }

  const totalPoints = achievements.reduce((s, a) => s + a.points, 0);

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-4 md:px-6 md:py-6">
      {/* Header Identity Card */}
      <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
          <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-full border-2 border-[#D4AF37]/70 bg-[#12213B]">
            {user.avatar_url ? (
              <img src={user.avatar_url} alt={user.full_name} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-2xl font-bold text-[#D4AF37]">
                {user.full_name.charAt(0).toUpperCase()}
              </div>
            )}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleAvatarChange} />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="absolute bottom-0 end-0 flex h-8 w-8 items-center justify-center rounded-full bg-[#D4AF37] text-[#070E1A] shadow"
              title={t.changePhoto}
            >
              <Camera className="h-4 w-4" />
            </button>
          </div>

          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold text-[#F8FAFC]">{user.full_name}</h1>
            <p className="mt-0.5 text-xs text-[#38BDF8]">
              {tRole(user.role, lang)}
              {user.stage ? ` · ${t.stage} ${user.stage}` : ''}
              {user.section ? ` · ${t.section} ${user.section}` : ''}
              {user.group_code ? ` · ${user.group_code}` : ''}
            </p>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              {user.study_shift === 'evening' ? t.evening : t.morning} · {user.academic_year}
              {user.student_id_code ? ` · ID: ${user.student_id_code}` : ''}
            </p>
            {uploading && <p className="mt-1 text-[11px] text-[#D4AF37]">{t.uploading}</p>}
          </div>

          <div className="flex shrink-0 gap-3 text-center">
            <div className="rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 py-2">
              <p className="font-mono-num text-lg font-bold text-[#D4AF37]">{totalPoints}</p>
              <p className="text-[10px] text-[#94A3B8]">{t.points}</p>
            </div>
            <div className="rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 py-2">
              <p className="font-mono-num text-lg font-bold text-[#38BDF8]">
                {attStats?.rate !== null && attStats?.rate !== undefined ? `${attStats.rate}%` : '—'}
              </p>
              <p className="text-[10px] text-[#94A3B8]">{t.attendance}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Dynamic 5-Axis Radar Chart */}
      {radar && <RadarChart data={radar} lang={lang} />}

      {/* Personal Profile Editor */}
      <form onSubmit={handleSave} className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-bold text-[#F8FAFC]">{t.profileTitle}</h2>
          <div className="flex gap-1.5">
            {(['en', 'ar'] as const).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => onLanguageChange(l)}
                className={`h-8 rounded-lg px-3 text-xs font-semibold ${
                  lang === l
                    ? 'bg-[#D4AF37] text-[#070E1A]'
                    : 'border border-[#1E3354] bg-[#070E1A] text-[#94A3B8]'
                }`}
              >
                {l === 'en' ? 'EN' : 'العربية'}
              </button>
            ))}
          </div>
        </div>

        {feedback && <p className="mb-3 rounded-xl bg-[#064E3B]/40 px-3 py-2 text-xs text-[#6EE7B7]">{feedback}</p>}
        {error && <p className="mb-3 rounded-xl bg-[#450A0A]/40 px-3 py-2 text-xs text-[#FCA5A5]">{error}</p>}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">{t.fullName}</label>
            <input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-sm text-[#F8FAFC]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">{t.studentId}</label>
            <input
              value={studentIdCode}
              onChange={(e) => setStudentIdCode(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-sm text-[#F8FAFC]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">{t.shift}</label>
            <select
              value={studyShift}
              onChange={(e) => setStudyShift(e.target.value as StudyShift)}
              className="h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-sm text-[#F8FAFC]"
            >
              <option value="morning">{t.morning}</option>
              <option value="evening">{t.evening}</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">{t.bio}</label>
            <input
              maxLength={400}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-sm text-[#F8FAFC]"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="mt-4 h-10 rounded-xl bg-[#D4AF37] px-5 text-xs font-semibold text-[#070E1A] hover:bg-[#E2C15A] disabled:opacity-50"
        >
          {saving ? '...' : t.save}
        </button>
      </form>

      {/* Personal Grades & Attendance (read-only for students!) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
          <h2 className="mb-3 text-sm font-bold text-[#F8FAFC]">{t.grades}</h2>
          {grades.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#94A3B8]">
              {lang === 'ar' ? 'لا توجد درجات مسجلة بعد.' : 'No verified grades recorded yet.'}
            </p>
          ) : (
            <div className="divide-y divide-[#1E3354]/60">
              {grades.map((g) => (
                <div key={g.id} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-[#F8FAFC]">{g.assessment_title}</p>
                    <p className="text-[11px] text-[#94A3B8]">
                      {g.course_code} · {g.assessment_type} · {g.assessment_date}
                    </p>
                  </div>
                  <span className="font-mono-num font-bold text-[#D4AF37]">
                    {g.score}/{g.max_score}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#F8FAFC]">{t.attendance}</h2>
            {attStats && (
              <span className="font-mono-num text-[11px] text-[#94A3B8]">
                {t.present}: {attStats.present} · {t.absent}: {attStats.absent}
              </span>
            )}
          </div>
          {attendance.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#94A3B8]">
              {lang === 'ar' ? 'لا توجد سجلات حضور بعد.' : 'No attendance records yet.'}
            </p>
          ) : (
            <div className="divide-y divide-[#1E3354]/60">
              {attendance.slice(0, 12).map((a) => (
                <div key={a.id} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-[#F8FAFC]">
                      {lang === 'ar' ? a.course_name_ar : a.course_name_en}
                    </p>
                    <p className="text-[11px] text-[#94A3B8]">
                      {a.lecture_date} · {a.session_type}
                    </p>
                  </div>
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
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Achievements & Recent Quiz Activity */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#F8FAFC]">
              <Award className="h-4 w-4 text-[#D4AF37]" />
              <span>{t.achievements}</span>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="font-mono-num font-bold text-[#D4AF37]">
                {totalPoints} {lang === 'ar' ? 'نقطة' : 'pts'}
              </span>
              {stageRank !== null && (
                <span className="font-mono-num text-[#38BDF8]">
                  #{stageRank}
                </span>
              )}
            </div>
          </div>
          {achievements.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#94A3B8]">
              {lang === 'ar' ? 'لا توجد شارات بعد.' : 'No badges earned yet.'}
            </p>
          ) : (
            <div className="space-y-2">
              {achievements.slice(0, 8).map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-2 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#F8FAFC]">{lang === 'ar' ? a.title_ar : a.title_en}</p>
                    <p className="font-mono-num text-[10px] text-[#64748B]">
                      {new Date(a.awarded_at).toLocaleDateString()}
                    </p>
                  </div>
                  <span className="font-mono-num shrink-0 font-bold text-[#D4AF37]">+{a.points}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
          <h2 className="mb-3 text-sm font-bold text-[#F8FAFC]">
            {lang === 'ar' ? 'النشاط الأكاديمي الأخير' : 'Recent Quiz Activity'}
          </h2>
          {quizAttempts.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#94A3B8]">
              {lang === 'ar' ? 'لم تكمل أي اختبار بعد.' : 'No quiz attempts yet.'}
            </p>
          ) : (
            <div className="divide-y divide-[#1E3354]/60">
              {quizAttempts.slice(0, 6).map((q) => (
                <div key={q.id} className="flex items-center justify-between py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#F8FAFC]">
                      {lang === 'ar' ? q.title_ar : q.title_en}
                    </p>
                    <p className="font-mono-num text-[10px] text-[#64748B]">
                      {formatRelativeTime(q.created_at, lang)}
                    </p>
                  </div>
                  <span className="font-mono-num font-bold text-[#38BDF8]">
                    {q.score}/{q.total}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Account Security */}
      <div className="space-y-4 rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-[#D4AF37]" />
            <h2 className="text-base font-bold text-[#F8FAFC]">{t.accountSecurity}</h2>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="flex h-9 items-center gap-1.5 rounded-xl border border-[#7F1D1D] px-3 text-xs font-semibold text-[#FCA5A5] hover:bg-[#450A0A]/50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{t.signOut}</span>
          </button>
        </div>

        {/* Email verification */}
        <div className="rounded-xl border border-[#1E3354] bg-[#070E1A] p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {user.email_verified ? (
                <CheckCircle2 className="h-4 w-4 text-[#34D399]" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-[#FBBF24]" />
              )}
              <span className="text-xs font-bold text-[#F8FAFC]">
                {user.email_verified ? t.emailVerified : t.emailUnverified}
              </span>
            </div>
            {!user.email_verified && (
              <button
                type="button"
                onClick={() => void handleRequestEmailVerification()}
                className="flex h-8 items-center gap-1 rounded-lg bg-[#12213B] px-2.5 text-[11px] font-semibold text-[#38BDF8]"
              >
                <MailCheck className="h-3.5 w-3.5" />
                <span>{t.verifyEmail}</span>
              </button>
            )}
          </div>
          <p className="mt-1 truncate text-xs text-[#94A3B8]" dir="ltr">{user.email}</p>
          {pendingCodePreview && (
            <p className="font-mono-num mt-2 rounded-lg bg-[#12213B] px-2.5 py-1.5 text-[11px] text-[#D4AF37]">
              {lang === 'ar' ? `رمز التحقق (وضع المعاينة): ${pendingCodePreview}` : `Preview code (no SMTP configured): ${pendingCodePreview}`}
            </p>
          )}
          {!user.email_verified && (
            <form onSubmit={handleConfirmEmailVerification} className="mt-2.5 flex gap-2">
              <input
                value={verifyCodeInput}
                onChange={(e) => setVerifyCodeInput(e.target.value)}
                placeholder="6-digit code"
                maxLength={6}
                dir="ltr"
                className="font-mono-num h-9 flex-1 rounded-lg border border-[#1E3354] bg-[#0D182C] px-2.5 text-xs text-[#F8FAFC]"
              />
              <button
                type="submit"
                className="h-9 rounded-lg bg-[#D4AF37] px-3 text-xs font-semibold text-[#070E1A]"
              >
                {t.verified}
              </button>
            </form>
          )}
        </div>

        {/* Change Password */}
        <form
          onSubmit={handleChangePassword}
          className="rounded-xl border border-[#1E3354] bg-[#070E1A] p-4"
        >
          <div className="mb-3 flex items-center gap-2 text-xs font-bold text-[#F8FAFC]">
            <KeyRound className="h-4 w-4 text-[#D4AF37]" />
            <span>{t.changePassword}</span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder={t.currentPassword}
              dir="ltr"
              className="h-10 rounded-lg border border-[#1E3354] bg-[#0D182C] px-3 text-xs text-[#F8FAFC] placeholder-slate-500"
            />
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={t.newPassword}
              dir="ltr"
              className="h-10 rounded-lg border border-[#1E3354] bg-[#0D182C] px-3 text-xs text-[#F8FAFC] placeholder-slate-500"
            />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={revokeOthersOnChange}
                onChange={(e) => setRevokeOthersOnChange(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#D4AF37]"
              />
              <span>{t.revokeOthersOnChange}</span>
            </label>
            <button
              type="submit"
              disabled={pwSaving}
              className="h-9 rounded-lg bg-[#D4AF37] px-4 text-xs font-semibold text-[#070E1A] hover:bg-[#E2C15A] disabled:opacity-50"
            >
              {pwSaving ? '...' : t.changePassword}
            </button>
          </div>
        </form>

        {/* Active Devices & Sessions */}
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-bold text-[#CBD5E1]">
              <Laptop className="h-4 w-4 text-[#38BDF8]" />
              <span>{t.activeSessions}</span>
            </h3>
            {sessions.length > 1 && (
              <button
                type="button"
                onClick={() => void handleRevokeOthers()}
                className="text-[11px] font-semibold text-[#FCA5A5] hover:underline"
              >
                {t.signOutOtherDevices}
              </button>
            )}
          </div>
          <div className="divide-y divide-[#1E3354]/60 rounded-xl border border-[#1E3354] bg-[#070E1A]">
            {sessions.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                <div>
                  <p className="font-semibold text-[#F8FAFC]">
                    {s.device_label}{' '}
                    {s.is_current && (
                      <span className="ms-1 text-[10px] font-medium text-[#34D399]">
                        ({lang === 'ar' ? 'الجهاز الحالي' : 'Current'})
                      </span>
                    )}
                  </p>
                  <p className="font-mono-num text-[10px] text-[#64748B]">
                    {s.ip_masked} · {formatRelativeTime(s.last_seen_at || s.created_at, lang)}
                  </p>
                </div>
                {!s.is_current && (
                  <button
                    type="button"
                    onClick={() => void handleRevokeSession(s.id)}
                    className="flex h-8 items-center gap-1 rounded-lg border border-[#7F1D1D] px-2.5 text-[11px] text-[#FCA5A5]"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>{t.revoke}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Login Activity */}
        <div>
          <h3 className="mb-2 text-xs font-bold text-[#CBD5E1]">{t.loginHistory}</h3>
          <div className="divide-y divide-[#1E3354]/60 rounded-xl border border-[#1E3354] bg-[#070E1A]">
            {loginHistory.slice(0, 8).map((h) => (
              <div key={h.id} className="flex items-center justify-between px-3 py-2 text-xs">
                <div>
                  <p className="text-[#F8FAFC]">
                    {h.device_label} · <span className="font-mono-num text-[#94A3B8]">{h.ip_masked}</span>
                  </p>
                  <p className="font-mono-num text-[10px] text-[#64748B]">
                    {formatRelativeTime(h.created_at, lang)} · {h.event_type.replace(/_/g, ' ')}
                  </p>
                </div>
                <span className={`text-[11px] font-semibold ${h.success ? 'text-[#34D399]' : 'text-[#F87171]'}`}>
                  {h.success ? 'OK' : 'Failed'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
