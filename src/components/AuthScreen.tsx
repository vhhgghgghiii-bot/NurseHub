import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  GraduationCap,
  KeyRound,
  MailCheck,
  ShieldCheck,
} from 'lucide-react';
import {
  HERO_CAMPUS_IMAGE,
  NURSING_LOGO_IMAGE,
  UOK_LOGO_IMAGE,
  copy,
} from '../i18n.ts';
import { apiRequest, setAuthToken } from '../lib/api.ts';
import {
  ALL_GROUPS,
  ALL_STAGES,
  type GroupCode,
  type Language,
  type StudyShift,
  type User,
} from '../types.ts';
import { PWAInstallButton } from '../hooks/usePWAInstall.tsx';

interface AuthScreenProps {
  lang: Language;
  onToggleLang: () => void;
  onAuthenticated: (user: User) => void;
  sessionExpiredNotice?: boolean;
}

type Portal = 'student' | 'admin';
type StudentSubMode = 'login' | 'register';
type AdminSubMode = 'login' | 'claim';
type Step = 'auth' | 'verify_email' | 'forgot_password';

function getPasswordStrength(pw: string): number {
  if (!pw) return 0;
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) score += 1;
  return score;
}

function OfficialEmblemPair({ size = 'md', lang }: { size?: 'sm' | 'md'; lang: Language }) {
  const dim = size === 'sm' ? 'h-12 w-12 p-1' : 'h-16 w-16 p-1.5';
  return (
    <div className="flex items-center gap-3">
      <div
        className={`${dim} shrink-0 overflow-hidden rounded-full border border-[#D4AF37]/65 bg-white/95 shadow-lg shadow-slate-950/50`}
      >
        <img
          src={UOK_LOGO_IMAGE}
          alt={lang === 'ar' ? 'شعار جامعة كركوك' : 'University of Kirkuk Emblem'}
          className="h-full w-full object-contain"
        />
      </div>
      <div className="h-8 w-px bg-[#D4AF37]/40" />
      <div
        className={`${dim} shrink-0 overflow-hidden rounded-full border border-[#D4AF37]/65 bg-white/95 shadow-lg shadow-slate-950/50`}
      >
        <img
          src={NURSING_LOGO_IMAGE}
          alt={lang === 'ar' ? 'شعار كلية التمريض' : 'College of Nursing Emblem'}
          className="h-full w-full object-contain"
        />
      </div>
    </div>
  );
}

export function AuthScreen({
  lang,
  onToggleLang,
  onAuthenticated,
  sessionExpiredNotice,
}: AuthScreenProps) {
  const t = copy[lang];

  const [portal, setPortal] = useState<Portal>('student');
  const [studentMode, setStudentMode] = useState<StudentSubMode>('login');
  const [adminMode, setAdminMode] = useState<AdminSubMode>('login');
  const [step, setStep] = useState<Step>('auth');

  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [requiresBootstrapCode, setRequiresBootstrapCode] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  // Form fields (email & password only)
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [fullName, setFullName] = useState('');
  const [stage, setStage] = useState<number>(1);
  const [groupCode, setGroupCode] = useState<GroupCode>('A1');
  const [studyShift, setStudyShift] = useState<StudyShift>('morning');
  const [academicYear, setAcademicYear] = useState('2026-2027');
  const [studentIdCode, setStudentIdCode] = useState('');
  const [bootstrapCode, setBootstrapCode] = useState('');

  // Email verification step (immediately after Student Registration)
  const [pendingUser, setPendingUser] = useState<User | null>(null);
  const [verifyCodeInput, setVerifyCodeInput] = useState('');
  const [previewVerifyCode, setPreviewVerifyCode] = useState<string | null>(null);

  // Forgot password step
  const [resetEmail, setResetEmail] = useState('');
  const [resetCodeSent, setResetCodeSent] = useState(false);
  const [resetPreviewCode, setResetPreviewCode] = useState<string | null>(null);
  const [resetCodeInput, setResetCodeInput] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);

  const isRegistering = portal === 'student' && studentMode === 'register';
  const isClaiming = portal === 'admin' && adminMode === 'claim' && needsAdminSetup;
  const accentColor = portal === 'admin' ? 'amber' : 'sky';
  const pwStrength = getPasswordStrength(password);

  useEffect(() => {
    apiRequest<{ needsAdminSetup: boolean; requiresBootstrapCode: boolean }>(
      '/api/auth/bootstrap-status'
    )
      .then((res) => {
        setNeedsAdminSetup(res.needsAdminSetup);
        setRequiresBootstrapCode(res.requiresBootstrapCode);
        if (res.needsAdminSetup) {
          setPortal('admin');
          setAdminMode('claim');
        }
      })
      .catch(() => {});
  }, []);

  function switchPortal(next: Portal) {
    setPortal(next);
    setError('');
    setInfoMsg('');
    if (next === 'admin') {
      setAdminMode(needsAdminSetup ? 'claim' : 'login');
    } else {
      setStudentMode('login');
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setLoading(true);
    try {
      if (isClaiming) {
        const res = await apiRequest<{ token: string; user: User }>('/api/auth/claim-admin', {
          method: 'POST',
          body: JSON.stringify({ email, password, fullName, bootstrapCode, language: lang }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else if (isRegistering) {
        const res = await apiRequest<{
          token: string;
          user: User;
          verificationCode?: string;
          smtpConfigured?: boolean;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            fullName,
            stage,
            groupCode,
            studyShift,
            academicYear,
            studentIdCode,
            language: lang,
          }),
        });
        setAuthToken(res.token);
        setPendingUser(res.user);
        setPreviewVerifyCode(res.verificationCode || null);
        setStep('verify_email');
      } else {
        const res = await apiRequest<{ token: string; user: User }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            portal,
            rememberMe,
          }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyEmailSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ user: User }>('/api/auth/verify-email/confirm', {
        method: 'POST',
        body: JSON.stringify({ code: verifyCodeInput.trim() }),
      });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code');
    } finally {
      setLoading(false);
    }
  }

  async function handleResendCode() {
    setError('');
    setInfoMsg('');
    try {
      const res = await apiRequest<{
        sent?: boolean;
        smtpConfigured?: boolean;
        verificationCode?: string;
      }>('/api/auth/verify-email/request', { method: 'POST' });
      if (res.verificationCode) setPreviewVerifyCode(res.verificationCode);
      setInfoMsg(
        lang === 'ar'
          ? 'تم إرسال رمز تحقق جديد (صالح لمدة 20 دقيقة).'
          : 'A new 6-digit verification code has been generated (valid for 20 min).'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend code');
    }
  }

  async function handleRequestResetCode(e: FormEvent) {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setLoading(true);
    try {
      const res = await apiRequest<{
        sent?: boolean;
        smtpConfigured?: boolean;
        resetCode?: string;
        message?: string;
      }>('/api/auth/forgot-password/request', {
        method: 'POST',
        body: JSON.stringify({ email: resetEmail.trim() }),
      });
      setResetCodeSent(true);
      setResetPreviewCode(res.resetCode || null);
      setInfoMsg(
        res.message ||
          (lang === 'ar'
            ? 'إذا كان البريد مسجلاً، تم إصدار رمز استعادة مكوّن من 6 أرقام.'
            : 'If an account matches this email, a 6-digit reset code has been generated.')
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request reset code');
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirmResetPassword(e: FormEvent) {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setLoading(true);
    try {
      await apiRequest('/api/auth/forgot-password/confirm', {
        method: 'POST',
        body: JSON.stringify({
          email: resetEmail.trim(),
          code: resetCodeInput.trim(),
          newPassword: resetNewPassword,
        }),
      });
      setEmail(resetEmail.trim());
      setPassword('');
      setResetCodeSent(false);
      setResetPreviewCode(null);
      setResetCodeInput('');
      setResetNewPassword('');
      setStep('auth');
      setInfoMsg(t.resetSuccessMsg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[#070E1A] text-slate-100 lg:grid lg:grid-cols-12">
      {/* Institutional Hero Side (Desktop) */}
      <div className="relative hidden overflow-hidden lg:col-span-6 lg:flex lg:flex-col lg:justify-between xl:col-span-7">
        <img
          src={HERO_CAMPUS_IMAGE}
          alt={`${t.college} - ${t.university}`}
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#070E1A] via-[#070E1A]/80 to-[#070E1A]/60" />

        {/* Dual Official Logos Lockup */}
        <div className="relative z-10 flex items-center justify-between p-10">
          <div className="flex items-center gap-4">
            <OfficialEmblemPair size="md" lang={lang} />
            <div>
              <p className="text-sm font-bold tracking-tight text-white">{t.university}</p>
              <p className="text-xs font-semibold text-[#D4AF37]">{t.college}</p>
              <p className="mt-0.5 text-[11px] text-slate-300/90">NurseHub</p>
            </div>
          </div>
        </div>

        {/* Hero Copy */}
        <div className="relative z-10 max-w-xl p-10 pb-14">
          <p className="text-xs font-semibold tracking-wider text-[#D4AF37] uppercase">
            {lang === 'ar' ? 'البوابة الأكاديمية الرسمية' : 'Official Academic Portal'}
          </p>
          <h1 className="mt-3 text-4xl font-bold leading-tight tracking-tight text-white [text-wrap:balance]">
            {lang === 'ar'
              ? 'منصة كلية التمريض الذكية للطلبة والإدارة'
              : 'Dedicated portals for nursing students and faculty'}
          </h1>
          <p className="mt-4 text-base leading-relaxed text-slate-300">{t.studentHeroSub}</p>
          <div className="mt-8 grid grid-cols-3 gap-6 border-t border-[#D4AF37]/25 pt-6">
            <div>
              <div className="font-mono-num text-2xl font-semibold text-white">4</div>
              <div className="mt-1 text-xs text-slate-300">
                {lang === 'ar' ? 'مراحل دراسية' : 'Academic stages'}
              </div>
            </div>
            <div>
              <div className="font-mono-num text-2xl font-semibold text-white">8</div>
              <div className="mt-1 text-xs text-slate-300">
                {lang === 'ar' ? 'مجموعات (A1–D2)' : 'Groups (A1–D2)'}
              </div>
            </div>
            <div>
              <div className="font-mono-num text-2xl font-semibold text-[#D4AF37]">2</div>
              <div className="mt-1 text-xs text-slate-300">
                {lang === 'ar' ? 'بوابات وصول محمية' : 'Secure portals'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Auth Form Side */}
      <div className="flex min-h-dvh flex-col justify-between px-5 py-6 sm:px-10 lg:col-span-6 lg:px-12 lg:py-8 xl:col-span-5">
        {/* Top Utility Bar */}
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-bold tracking-tight text-[#D4AF37] lg:text-base">
            NurseHub
          </span>
          <div className="flex items-center gap-2">
            <PWAInstallButton lang={lang} />
            <button
              type="button"
              onClick={onToggleLang}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#1E3354] bg-[#0D182C] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#12213B] whitespace-nowrap shrink-0"
            >
              <Globe className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{lang === 'en' ? 'العربية' : 'English'}</span>
            </button>
          </div>
        </div>

        {/* Main Card Container */}
        <div className="mx-auto my-6 w-full max-w-md">
          {/* Mobile Dual Official Logos Banner */}
          <div className="mb-6 flex flex-col items-center text-center lg:hidden">
            <OfficialEmblemPair size="sm" lang={lang} />
            <p className="mt-3 text-sm font-bold text-white">{t.university}</p>
            <p className="text-xs font-semibold text-[#D4AF37]">{t.college}</p>
          </div>

          {sessionExpiredNotice && (
            <div className="mb-4 rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-4 py-3 text-xs text-amber-200">
              {t.sessionExpired}
            </div>
          )}

          {/* STEP 2: Email Verification immediately after Student Registration */}
          {step === 'verify_email' && (
            <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-6 shadow-2xl shadow-slate-950/40">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#38BDF8]/15 text-[#38BDF8]">
                <MailCheck className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-xl font-bold text-white">{t.verifyEmailStepTitle}</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                {t.verifyEmailStepSubtitle}{' '}
                <span className="font-semibold text-slate-200" dir="ltr">
                  {pendingUser?.email || email}
                </span>
              </p>

              {previewVerifyCode && (
                <div className="mt-4 rounded-xl border border-[#D4AF37]/40 bg-[#070E1A] px-3.5 py-2.5">
                  <p className="text-[11px] text-slate-400">
                    {lang === 'ar'
                      ? 'وضع المعاينة (لم يتم إعداد خادم SMTP):'
                      : 'Self-hosted preview code (no SMTP configured):'}
                  </p>
                  <p className="font-mono-num mt-1 text-lg font-bold tracking-[0.25em] text-[#D4AF37]">
                    {previewVerifyCode}
                  </p>
                </div>
              )}

              {error && (
                <div className="mt-4 rounded-xl border border-rose-500/35 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
                  {error}
                </div>
              )}
              {infoMsg && (
                <div className="mt-4 rounded-xl border border-emerald-500/35 bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-200">
                  {infoMsg}
                </div>
              )}

              <form onSubmit={handleVerifyEmailSubmit} className="mt-5 space-y-3">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={verifyCodeInput}
                  onChange={(e) => setVerifyCodeInput(e.target.value.replace(/\D/g, ''))}
                  placeholder="000000"
                  dir="ltr"
                  className="font-mono-num h-12 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-4 text-center text-lg font-bold tracking-[0.35em] text-white focus:border-[#38BDF8] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={loading || verifyCodeInput.length !== 6}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#38BDF8] text-sm font-semibold text-[#070E1A] transition-colors hover:bg-[#7DD3FC] disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{t.verifyEmail}</span>
                </button>
              </form>

              <div className="mt-4 flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => void handleResendCode()}
                  className="font-medium text-[#38BDF8] hover:underline"
                >
                  {t.resendCode}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (pendingUser) onAuthenticated(pendingUser);
                  }}
                  className="font-medium text-slate-400 hover:text-slate-200"
                >
                  {t.skipForNow}
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: Forgot Password Recovery */}
          {step === 'forgot_password' && (
            <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-6 shadow-2xl shadow-slate-950/40">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#D4AF37]/15 text-[#D4AF37]">
                <KeyRound className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-xl font-bold text-white">{t.resetPasswordTitle}</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                {t.resetPasswordSubtitle}
              </p>

              {resetPreviewCode && (
                <div className="mt-4 rounded-xl border border-[#D4AF37]/40 bg-[#070E1A] px-3.5 py-2.5">
                  <p className="text-[11px] text-slate-400">
                    {lang === 'ar'
                      ? 'وضع المعاينة (لم يتم إعداد خادم SMTP):'
                      : 'Self-hosted preview reset code (no SMTP configured):'}
                  </p>
                  <p className="font-mono-num mt-1 text-lg font-bold tracking-[0.25em] text-[#D4AF37]">
                    {resetPreviewCode}
                  </p>
                </div>
              )}

              {error && (
                <div className="mt-4 rounded-xl border border-rose-500/35 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
                  {error}
                </div>
              )}
              {infoMsg && (
                <div className="mt-4 rounded-xl border border-emerald-500/35 bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-200">
                  {infoMsg}
                </div>
              )}

              {!resetCodeSent ? (
                <form onSubmit={handleRequestResetCode} className="mt-5 space-y-3.5">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      {t.email}
                    </label>
                    <input
                      type="email"
                      required
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      dir="ltr"
                      autoComplete="email"
                      placeholder="name@uokirkuk.edu.iq"
                      className="h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3.5 text-sm text-white placeholder-slate-500 focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex h-11 w-full items-center justify-center rounded-xl bg-[#D4AF37] text-sm font-semibold text-[#070E1A] transition-colors hover:bg-[#E2C15A] disabled:opacity-50"
                  >
                    {loading ? '...' : t.sendResetCode}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleConfirmResetPassword} className="mt-5 space-y-3.5">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      {t.resetCodeLabel}
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={resetCodeInput}
                      onChange={(e) => setResetCodeInput(e.target.value.replace(/\D/g, ''))}
                      dir="ltr"
                      placeholder="000000"
                      className="font-mono-num h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3.5 text-center text-base font-bold tracking-[0.3em] text-white focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      {t.newPassword}
                    </label>
                    <div className="relative">
                      <input
                        type={showResetPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={resetNewPassword}
                        onChange={(e) => setResetNewPassword(e.target.value)}
                        dir="ltr"
                        autoComplete="new-password"
                        className="h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] ps-3.5 pe-11 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowResetPassword((v) => !v)}
                        aria-label={showResetPassword ? 'Hide password' : 'Show password'}
                        className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-slate-400 hover:text-slate-200"
                      >
                        {showResetPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={loading || resetCodeInput.length !== 6}
                    className="flex h-11 w-full items-center justify-center rounded-xl bg-[#D4AF37] text-sm font-semibold text-[#070E1A] transition-colors hover:bg-[#E2C15A] disabled:opacity-50"
                  >
                    {loading ? '...' : t.confirmResetBtn}
                  </button>
                </form>
              )}

              <button
                type="button"
                onClick={() => {
                  setStep('auth');
                  setError('');
                  setInfoMsg('');
                  setResetCodeSent(false);
                }}
                className="mt-4 w-full text-center text-xs font-medium text-[#38BDF8] hover:underline"
              >
                {t.backToSignIn}
              </button>
            </div>
          )}

          {/* STEP 1: Dual Portal Email & Password Authentication Card */}
          {step === 'auth' && (
            <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5 shadow-2xl shadow-slate-950/40 sm:p-6">
              {/* Portal Selector: Student vs Administrator */}
              <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[#1E3354] bg-[#070E1A] p-1">
                <button
                  type="button"
                  onClick={() => switchPortal('student')}
                  className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    portal === 'student'
                      ? 'bg-[#38BDF8] text-[#070E1A]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <GraduationCap className="h-4 w-4 shrink-0" />
                  <span>{t.studentPortal}</span>
                </button>
                <button
                  type="button"
                  onClick={() => switchPortal('admin')}
                  className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    portal === 'admin'
                      ? 'bg-[#D4AF37] text-[#070E1A]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>{t.adminPortal}</span>
                </button>
              </div>

              {/* Heading */}
              <div className="mt-5">
                <h2 className="text-xl font-bold tracking-tight text-white">
                  {portal === 'admin'
                    ? isClaiming
                      ? t.claimAdmin
                      : t.adminPortal
                    : isRegistering
                      ? t.registerTitle
                      : t.studentPortal}
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  {portal === 'admin'
                    ? isClaiming
                      ? t.setupNotice
                      : t.adminPortalDesc
                    : isRegistering
                      ? t.registerSubtitle
                      : t.studentPortalDesc}
                </p>
              </div>

              {/* Student Sign In / Register Sub-Tabs */}
              {portal === 'student' && (
                <div className="mt-4 flex border-b border-[#1E3354]">
                  <button
                    type="button"
                    onClick={() => {
                      setStudentMode('login');
                      setError('');
                    }}
                    className={`flex-1 pb-2.5 text-xs font-semibold transition-colors ${
                      studentMode === 'login'
                        ? 'border-b-2 border-[#38BDF8] text-[#38BDF8]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t.signIn}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStudentMode('register');
                      setError('');
                    }}
                    className={`flex-1 pb-2.5 text-xs font-semibold transition-colors ${
                      studentMode === 'register'
                        ? 'border-b-2 border-[#38BDF8] text-[#38BDF8]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t.register}
                  </button>
                </div>
              )}

              {/* Admin First-Run Setup Toggle (only shown when no admin exists) */}
              {portal === 'admin' && needsAdminSetup && (
                <div className="mt-4 flex border-b border-[#1E3354]">
                  <button
                    type="button"
                    onClick={() => {
                      setAdminMode('login');
                      setError('');
                    }}
                    className={`flex-1 pb-2.5 text-xs font-semibold transition-colors ${
                      adminMode === 'login'
                        ? 'border-b-2 border-[#D4AF37] text-[#D4AF37]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t.signIn}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAdminMode('claim');
                      setError('');
                    }}
                    className={`flex-1 pb-2.5 text-xs font-semibold transition-colors ${
                      adminMode === 'claim'
                        ? 'border-b-2 border-[#D4AF37] text-[#D4AF37]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {lang === 'ar' ? 'المشرف الأول' : 'Admin Setup'}
                  </button>
                </div>
              )}

              {error && (
                <div className="mt-4 rounded-xl border border-rose-500/35 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
                  {error}
                </div>
              )}

              {infoMsg && (
                <div className="mt-4 rounded-xl border border-emerald-500/35 bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-200">
                  {infoMsg}
                </div>
              )}

              {/* Email & Password Form */}
              <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
                {(isRegistering || isClaiming) && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      {t.fullName}
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={120}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className={`h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3.5 text-sm text-white placeholder-slate-500 focus:outline-none ${
                        accentColor === 'amber'
                          ? 'focus:border-[#D4AF37]'
                          : 'focus:border-[#38BDF8]'
                      }`}
                      placeholder={
                        lang === 'ar' ? 'مثال: زينب محمد علي' : 'e.g. Zainab Mohammed Ali'
                      }
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    {t.email}
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    dir="ltr"
                    autoComplete="email"
                    className={`h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3.5 text-sm text-white placeholder-slate-500 focus:outline-none ${
                      accentColor === 'amber' ? 'focus:border-[#D4AF37]' : 'focus:border-[#38BDF8]'
                    }`}
                    placeholder={
                      portal === 'admin' ? 'admin@uokirkuk.edu.iq' : 'student@uokirkuk.edu.iq'
                    }
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    {t.password}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={isRegistering || isClaiming ? 8 : 1}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      dir="ltr"
                      autoComplete={
                        isRegistering || isClaiming ? 'new-password' : 'current-password'
                      }
                      className={`h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] ps-3.5 pe-11 text-sm text-white placeholder-slate-500 focus:outline-none ${
                        accentColor === 'amber'
                          ? 'focus:border-[#D4AF37]'
                          : 'focus:border-[#38BDF8]'
                      }`}
                      placeholder={
                        isRegistering || isClaiming
                          ? lang === 'ar'
                            ? '8 أحرف على الأقل'
                            : 'At least 8 characters'
                          : '••••••••'
                      }
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-slate-400 hover:text-slate-200"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>

                  {/* Password strength bar for registration */}
                  {(isRegistering || isClaiming) && password.length > 0 && (
                    <div className="mt-2 grid grid-cols-4 gap-1">
                      {[1, 2, 3, 4].map((lvl) => (
                        <div
                          key={lvl}
                          className={`h-1 rounded-full transition-colors ${
                            pwStrength >= lvl
                              ? pwStrength <= 1
                                ? 'bg-rose-500'
                                : pwStrength <= 2
                                  ? 'bg-amber-400'
                                  : 'bg-emerald-400'
                              : 'bg-[#1E3354]'
                          }`}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* Registration-only academic fields */}
                {isRegistering && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-300">
                          {t.stage}
                        </label>
                        <select
                          value={stage}
                          onChange={(e) => setStage(Number(e.target.value))}
                          className="h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
                        >
                          {ALL_STAGES.map((s) => (
                            <option key={s} value={s}>
                              {t.stage} {s}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-300">
                          {t.group}
                        </label>
                        <select
                          value={groupCode}
                          onChange={(e) => setGroupCode(e.target.value as GroupCode)}
                          className="h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
                        >
                          {ALL_GROUPS.map((g) => (
                            <option key={g} value={g}>
                              {g}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-300">
                          {t.shift}
                        </label>
                        <select
                          value={studyShift}
                          onChange={(e) => setStudyShift(e.target.value as StudyShift)}
                          className="h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
                        >
                          <option value="morning">{t.morning}</option>
                          <option value="evening">{t.evening}</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-300">
                          {t.academicYear}
                        </label>
                        <input
                          type="text"
                          maxLength={20}
                          value={academicYear}
                          onChange={(e) => setAcademicYear(e.target.value)}
                          dir="ltr"
                          className="h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-300">
                        {t.studentId}
                      </label>
                      <input
                        type="text"
                        maxLength={40}
                        value={studentIdCode}
                        onChange={(e) => setStudentIdCode(e.target.value)}
                        dir="ltr"
                        placeholder="KCN-2026-0142"
                        className="h-11 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3.5 text-sm text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                  </>
                )}

                {isClaiming && requiresBootstrapCode && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      {t.setupCode}
                    </label>
                    <input
                      type="password"
                      required
                      value={bootstrapCode}
                      onChange={(e) => setBootstrapCode(e.target.value)}
                      dir="ltr"
                      className="h-11 w-full rounded-xl border border-[#D4AF37]/45 bg-[#070E1A] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                )}

                {/* Keep me signed in (30 days) + Forgot Password row */}
                {!isRegistering && !isClaiming && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300 select-none">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="h-4 w-4 rounded border-[#1E3354] bg-[#070E1A] accent-[#D4AF37]"
                      />
                      <span>{t.keepSignedIn}</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setResetEmail(email);
                        setResetCodeSent(false);
                        setResetPreviewCode(null);
                        setError('');
                        setInfoMsg('');
                        setStep('forgot_password');
                      }}
                      className="text-xs font-medium text-[#38BDF8] hover:underline"
                    >
                      {t.forgotPassword}
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className={`mt-1 flex h-12 w-full items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold transition-colors disabled:opacity-60 ${
                    portal === 'admin'
                      ? 'bg-[#D4AF37] text-[#070E1A] hover:bg-[#E2C15A]'
                      : 'bg-[#38BDF8] text-[#070E1A] hover:bg-[#7DD3FC]'
                  }`}
                >
                  {portal === 'admin' && <ShieldCheck className="h-4 w-4" />}
                  <span>
                    {loading
                      ? lang === 'ar'
                        ? 'جاري المعالجة...'
                        : 'Please wait...'
                      : isClaiming
                        ? t.claimAdmin
                        : isRegistering
                          ? t.register
                          : t.signIn}
                  </span>
                  {!loading && (
                    <ArrowRight className={`h-4 w-4 ${lang === 'ar' ? 'rotate-180' : ''}`} />
                  )}
                </button>
              </form>
            </div>
          )}
        </div>

        <p className="text-center text-[11px] text-slate-500">
          NurseHub · {t.college} · {t.university}
        </p>
      </div>
    </div>
  );
}
