import { useMemo, useState } from 'react';
import { BookOpen, ExternalLink, FileText, Lock } from 'lucide-react';
import { copy } from '../i18n.ts';
import { formatBytes } from '../lib/api.ts';
import { ALL_SEMESTERS, ALL_STAGES, type Course, type Language, type LectureItem, type User } from '../types.ts';

interface CoursesViewProps {
  user: User;
  lang: Language;
  courses: Course[];
  lectures: LectureItem[];
  onOpenLecture: (lecture: LectureItem) => void;
}

export function CoursesView({ user, lang, courses, lectures, onOpenLecture }: CoursesViewProps) {
  const t = copy[lang];
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  const [selectedStage, setSelectedStage] = useState<number>(isAdmin ? 1 : (user.stage || 1));
  const [selectedSemester, setSelectedSemester] = useState<number>(1);
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);

  const visibleCourses = useMemo(
    () => courses.filter((c) => c.stage === selectedStage && c.semester === selectedSemester),
    [courses, selectedStage, selectedSemester]
  );

  const visibleLectures = useMemo(
    () =>
      lectures.filter(
        (l) =>
          l.stage === selectedStage &&
          l.semester === selectedSemester &&
          (!selectedCourseId || l.course_id === selectedCourseId)
      ),
    [lectures, selectedStage, selectedSemester, selectedCourseId]
  );

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">{t.navCourses}</h1>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-400">
            <Lock className="h-3.5 w-3.5 text-sky-400 shrink-0" />
            <span>
              {isAdmin
                ? t.adminNotice
                : `${t.groupOnlyNotice} (${t.stage} ${user.stage} · ${t.group} ${user.group_code})`}
            </span>
          </p>
        </div>
      </div>

      {/* Stage & Semester Filter Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {isAdmin && (
          <div className="flex items-center gap-1 rounded-xl bg-[#0D182C] p-1 border border-slate-800/80 overflow-x-auto">
            {ALL_STAGES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => { setSelectedStage(st); setSelectedCourseId(null); }}
                className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  selectedStage === st ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                {t.stage} {st}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1 rounded-xl bg-[#0D182C] p-1 border border-slate-800/80 self-start">
          {ALL_SEMESTERS.map((sem) => (
            <button
              key={sem}
              type="button"
              onClick={() => { setSelectedSemester(sem); setSelectedCourseId(null); }}
              className={`min-h-[40px] rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                selectedSemester === sem ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              {t.semester} {sem}
            </button>
          ))}
        </div>
      </div>

      {/* Subject Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {visibleCourses.map((course) => {
          const courseFilesCount = lectures.filter((l) => l.course_id === course.id).length;
          const isSelected = selectedCourseId === course.id;
          return (
            <button
              key={course.id}
              type="button"
              onClick={() => setSelectedCourseId(isSelected ? null : course.id)}
              className={`rounded-2xl border p-5 text-start transition-colors ${
                isSelected
                  ? 'border-sky-400/70 bg-[#12213B]'
                  : 'border-slate-800/80 bg-[#0D182C] hover:bg-[#12213B]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                <span className="font-mono-num text-sky-300 font-medium">{course.code}</span>
                <span>
                  {course.credits} {t.credits} · {courseFilesCount} {lang === 'ar' ? 'ملف' : 'files'}
                </span>
              </div>
              <h3 className="mt-2 text-base font-semibold text-white">
                {lang === 'ar' ? course.name_ar : course.name_en}
              </h3>
              <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-slate-400">
                {lang === 'ar' ? course.description_ar : course.description_en}
              </p>
            </button>
          );
        })}
        {visibleCourses.length === 0 && (
          <div className="col-span-full rounded-2xl border border-slate-800/80 bg-[#0D182C] p-8 text-center text-sm text-slate-400">
            {t.noCourses}
          </div>
        )}
      </div>

      {/* Lectures & Summaries List */}
      <section className="rounded-2xl border border-slate-800/80 bg-[#0D182C]">
        <div className="flex items-center justify-between gap-4 border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpen className="h-4 w-4 text-sky-400 shrink-0" />
            <h2 className="truncate text-base font-semibold text-white">
              {selectedCourseId
                ? lang === 'ar'
                  ? visibleCourses.find((c) => c.id === selectedCourseId)?.name_ar
                  : visibleCourses.find((c) => c.id === selectedCourseId)?.name_en
                : lang === 'ar'
                  ? 'جميع محاضرات وملخصات هذا الفصل'
                  : 'All lectures & summaries for this semester'}
            </h2>
          </div>
          {selectedCourseId && (
            <button
              type="button"
              onClick={() => setSelectedCourseId(null)}
              className="text-xs font-medium text-sky-400 hover:text-sky-300 shrink-0"
            >
              {t.filterAll}
            </button>
          )}
        </div>

        {visibleLectures.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-400">{t.noLectures}</p>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {visibleLectures.map((lec) => (
              <div
                key={lec.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#12213B] text-sky-400">
                    <FileText className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">
                      {lang === 'ar' ? lec.title_ar : lec.title_en}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {lang === 'ar' ? lec.course_name_ar : lec.course_name_en} ·{' '}
                      {lec.group_code === 'ALL' ? t.allGroups : `${t.group} ${lec.group_code}`} ·{' '}
                      {lec.file_type === 'pdf'
                        ? lec.file_size
                          ? formatBytes(lec.file_size)
                          : 'PDF'
                        : t.summaryNote}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenLecture(lec)}
                  className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-sky-500/15 px-4 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  {lec.external_url && !lec.has_local_file && <ExternalLink className="h-3.5 w-3.5" />}
                  <span>
                    {lec.file_type === 'summary'
                      ? t.readSummary
                      : lec.has_local_file
                        ? t.openPdf
                        : t.openLink}
                  </span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
