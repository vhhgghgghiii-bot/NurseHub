import { ArrowRight, BookOpen, Calendar, FileText, MessageSquare, Megaphone, Shield, Sparkles } from 'lucide-react';
import { CLINICAL_LAB_IMAGE, HERO_CAMPUS_IMAGE, copy, tDay } from '../i18n.ts';
import { formatBytes, formatRelativeTime } from '../lib/api.ts';
import type { Announcement, AppTab, Language, LectureItem, QuizSummary, TimetableEntry, User } from '../types.ts';

interface HomeViewProps {
  user: User;
  lang: Language;
  lectures: LectureItem[];
  announcements: Announcement[];
  timetable: TimetableEntry[];
  quizzes: QuizSummary[];
  onNavigate: (tab: AppTab) => void;
  onOpenLecture: (lecture: LectureItem) => void;
}

export function HomeView({
  user,
  lang,
  lectures,
  announcements,
  timetable,
  quizzes,
  onNavigate,
  onOpenLecture,
}: HomeViewProps) {
  const t = copy[lang];
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  const pdfCount = lectures.filter((l) => l.file_type === 'pdf').length;
  const summaryCount = lectures.filter((l) => l.file_type === 'summary').length;

  return (
    <div className="space-y-8 pb-8">
      {/* Campus Hero Anchor */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-800/80">
        <img
          src={HERO_CAMPUS_IMAGE}
          alt={t.college}
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#070E1A] via-[#070E1A]/80 to-[#070E1A]/45" />
        <div className="relative z-10 p-6 sm:p-8 lg:p-10">
          <p className="text-xs font-medium text-amber-300/95">
            {t.college} · {t.university}
          </p>
          <h1 className="mt-2 max-w-2xl text-2xl font-bold tracking-tight text-white sm:text-3xl [text-wrap:balance]">
            {lang === 'ar' ? `أهلاً ${user.full_name}` : `Welcome back, ${user.full_name}`}
          </h1>
          <p className="mt-2 text-sm text-slate-300">
            {isAdmin
              ? `${user.role === 'super_admin' ? t.roleSuperAdmin : t.roleAdmin} · ${t.adminNotice}`
              : `${user.role === 'class_rep' ? `${t.roleClassRep} · ` : ''}${t.stage} ${user.stage} · ${t.group} ${user.group_code} · ${t.groupOnlyNotice}`}
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate(isAdmin ? 'admin' : 'courses')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-sky-500 px-5 text-sm font-semibold text-slate-950 hover:bg-sky-400 transition-colors"
            >
              {isAdmin ? <Shield className="h-4 w-4" /> : <BookOpen className="h-4 w-4" />}
              <span>{isAdmin ? t.navAdmin : t.navCourses}</span>
              <ArrowRight className={`h-4 w-4 ${lang === 'ar' ? 'rotate-180' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('discussions')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-400/30 bg-[#070E1A]/60 px-5 text-sm font-medium text-white backdrop-blur-sm hover:bg-[#0D182C]/80 transition-colors"
            >
              <MessageSquare className="h-4 w-4 text-sky-300" />
              <span>{t.navDiscussions}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ai')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#D4AF37]/50 bg-[#070E1A]/75 px-5 text-sm font-semibold text-[#D4AF37] backdrop-blur-sm hover:bg-[#12213B] transition-colors"
            >
              <Sparkles className="h-4 w-4" />
              <span>NurseHub AI</span>
            </button>
          </div>
        </div>
      </section>

      {/* Clean KPI Row (tabular numerals, single level elevation) */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        <button
          type="button"
          onClick={() => onNavigate('courses')}
          className="rounded-2xl border border-slate-800/80 bg-[#0D182C] p-4 text-start transition-colors hover:bg-[#12213B]"
        >
          <p className="text-xs text-slate-400">{lang === 'ar' ? 'محاضرات PDF' : 'PDF Lectures'}</p>
          <p className="font-mono-num mt-2 text-2xl font-bold text-white">{pdfCount}</p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('courses')}
          className="rounded-2xl border border-slate-800/80 bg-[#0D182C] p-4 text-start transition-colors hover:bg-[#12213B]"
        >
          <p className="text-xs text-slate-400">{lang === 'ar' ? 'الملخصات' : 'Summaries'}</p>
          <p className="font-mono-num mt-2 text-2xl font-bold text-white">{summaryCount}</p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('timetable')}
          className="rounded-2xl border border-slate-800/80 bg-[#0D182C] p-4 text-start transition-colors hover:bg-[#12213B]"
        >
          <p className="text-xs text-slate-400">{lang === 'ar' ? 'حصص الجدول' : 'Class Slots'}</p>
          <p className="font-mono-num mt-2 text-2xl font-bold text-white">{timetable.length}</p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('quizzes')}
          className="rounded-2xl border border-slate-800/80 bg-[#0D182C] p-4 text-start transition-colors hover:bg-[#12213B]"
        >
          <p className="text-xs text-slate-400">{lang === 'ar' ? 'اختبارات MCQ' : 'MCQ Quizzes'}</p>
          <p className="font-mono-num mt-2 text-2xl font-bold text-white">{quizzes.length}</p>
        </button>
      </section>

      {/* Main 2-Column Content Split */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Announcements & Latest Files */}
        <div className="space-y-8 lg:col-span-7">
          <section>
            <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-3">
              <h2 className="text-lg font-semibold text-white">{t.announcements}</h2>
              <span className="text-xs text-slate-400 font-mono-num">{announcements.length}</span>
            </div>
            {announcements.length === 0 ? (
              <p className="py-6 text-sm text-slate-400">{t.noAnnouncements}</p>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {announcements.slice(0, 3).map((ann) => (
                  <article key={ann.id} className="py-4">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <Megaphone className={`h-3.5 w-3.5 ${ann.priority === 'important' ? 'text-amber-300' : 'text-sky-400'}`} />
                      <span className={ann.priority === 'important' ? 'text-amber-300 font-medium' : ''}>
                        {ann.priority === 'important' ? t.important : t.normal}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {ann.target_stage ? `${t.stage} ${ann.target_stage}` : t.allStages}
                        {ann.target_group ? ` / ${ann.target_group}` : ''}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatRelativeTime(ann.created_at, lang)}</span>
                    </div>
                    <h3 className="mt-1.5 text-base font-semibold text-white">
                      {lang === 'ar' ? ann.title_ar : ann.title_en}
                    </h3>
                    <p className="mt-1 text-sm leading-relaxed text-slate-300">
                      {lang === 'ar' ? ann.body_ar : ann.body_en}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section>
            <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-3">
              <h2 className="text-lg font-semibold text-white">{t.recentLectures}</h2>
              <button
                type="button"
                onClick={() => onNavigate('courses')}
                className="text-xs font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap"
              >
                {t.viewAll}
              </button>
            </div>
            {lectures.length === 0 ? (
              <p className="py-6 text-sm text-slate-400">{t.noLectures}</p>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {lectures.slice(0, 5).map((lec) => (
                  <button
                    key={lec.id}
                    type="button"
                    onClick={() => onOpenLecture(lec)}
                    className="flex w-full min-h-[64px] items-center justify-between gap-4 py-3 text-start transition-colors hover:bg-[#0D182C]/70 px-2 -mx-2 rounded-xl"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0D182C] border border-slate-800 text-sky-400">
                        <FileText className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-white">
                          {lang === 'ar' ? lec.title_ar : lec.title_en}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-slate-400">
                          {lang === 'ar' ? lec.course_name_ar : lec.course_name_en} · {lec.group_code === 'ALL' ? t.allGroups : `${t.group} ${lec.group_code}`} · {lec.file_type === 'pdf' ? (lec.file_size ? formatBytes(lec.file_size) : 'PDF') : t.summaryNote}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-xs font-medium text-sky-400">
                      {lec.file_type === 'pdf' ? t.openPdf : t.readSummary}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right: Lab Visual + Schedule Snapshot + Practice Quiz */}
        <div className="space-y-6 lg:col-span-5">
          <div className="overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0D182C]">
            <img
              src={CLINICAL_LAB_IMAGE}
              alt={t.quickQuizzes}
              referrerPolicy="no-referrer"
              className="h-44 w-full object-cover"
            />
            <div className="p-5">
              <h3 className="text-base font-semibold text-white">{t.quickQuizzes}</h3>
              <p className="mt-1 text-sm text-slate-400">
                {lang === 'ar'
                  ? 'اختبر فهمك السريري بأسئلة اختيار من متعدد مع شرح علمي فوري.'
                  : 'Test your clinical recall with stage-specific MCQs and instant explanations.'}
              </p>
              <button
                type="button"
                onClick={() => onNavigate('quizzes')}
                className="mt-4 inline-flex min-h-[42px] items-center gap-2 text-sm font-semibold text-sky-400 hover:text-sky-300"
              >
                <span>{t.viewAll}</span>
                <ArrowRight className={`h-4 w-4 ${lang === 'ar' ? 'rotate-180' : ''}`} />
              </button>
            </div>
          </div>

          <section className="rounded-2xl border border-slate-800/80 bg-[#0D182C] p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-white">{t.todayClasses}</h3>
              <button
                type="button"
                onClick={() => onNavigate('timetable')}
                className="text-xs font-medium text-sky-400 hover:text-sky-300"
              >
                {t.viewAll}
              </button>
            </div>
            <div className="mt-4 divide-y divide-slate-800/70">
              {timetable.slice(0, 4).map((slot) => (
                <div key={slot.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-white">
                      {lang === 'ar' ? slot.subject_name_ar : slot.subject_name_en}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {tDay(slot.day_of_week, lang)} · {slot.room || t.college}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 font-mono-num text-xs text-sky-300 shrink-0">
                    <Calendar className="h-3.5 w-3.5" />
                    <span>{slot.start_time}</span>
                  </div>
                </div>
              ))}
              {timetable.length === 0 && (
                <p className="py-4 text-sm text-slate-400">{t.noSchedule}</p>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
