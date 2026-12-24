import { useEffect, useMemo, useState } from 'react';
import { Calendar, Clock, Image as ImageIcon, MapPin, X } from 'lucide-react';
import { copy, tDay } from '../i18n.ts';
import { fetchProtectedBlobUrl } from '../lib/api.ts';
import {
  ALL_DAYS,
  ALL_SEMESTERS,
  ALL_STAGES,
  type DayOfWeek,
  type Language,
  type TimetableEntry,
  type TimetableImage,
  type User,
} from '../types.ts';

interface TimetableViewProps {
  user: User;
  lang: Language;
  entries: TimetableEntry[];
  images: TimetableImage[];
}

function ProtectedTimetableCard({ image, lang, onExpand }: { image: TimetableImage; lang: Language; onExpand: (src: string, title: string) => void }) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const title = lang === 'ar' ? image.title_ar : image.title_en;

  useEffect(() => {
    let active = true;
    let created: string | null = null;
    fetchProtectedBlobUrl(`/api/timetable/images/${image.id}/file`)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        created = url;
        setBlobUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [image.id]);

  return (
    <button
      type="button"
      onClick={() => blobUrl && onExpand(blobUrl, title)}
      className="overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0D182C] text-start transition-colors hover:border-sky-400/50"
    >
      <div className="relative h-48 w-full bg-[#12213B]">
        {blobUrl ? (
          <img src={blobUrl} alt={title} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-slate-500">
            <ImageIcon className="h-8 w-8" />
          </div>
        )}
      </div>
      <div className="p-4">
        <p className="text-sm font-semibold text-white">{title}</p>
        <p className="mt-1 text-xs text-slate-400">
          {copy[lang].stage} {image.stage} · {copy[lang].semester} {image.semester} · {image.group_code === 'ALL' ? copy[lang].allGroups : `${copy[lang].group} ${image.group_code}`}
        </p>
      </div>
    </button>
  );
}

export function TimetableView({ user, lang, entries, images }: TimetableViewProps) {
  const t = copy[lang];
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  const [selectedStage, setSelectedStage] = useState<number>(isAdmin ? 1 : (user.stage || 1));
  const [selectedSemester, setSelectedSemester] = useState<number>(1);
  const [selectedDay, setSelectedDay] = useState<DayOfWeek>('sun');
  const [zoomedImage, setZoomedImage] = useState<{ src: string; title: string } | null>(null);

  const dayEntries = useMemo(
    () =>
      entries.filter(
        (e) =>
          e.stage === selectedStage &&
          e.semester === selectedSemester &&
          e.day_of_week === selectedDay
      ),
    [entries, selectedStage, selectedSemester, selectedDay]
  );

  const stageImages = useMemo(
    () => images.filter((i) => i.stage === selectedStage && i.semester === selectedSemester),
    [images, selectedStage, selectedSemester]
  );

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">{t.navTimetable}</h1>
        <p className="mt-1 text-sm text-slate-400">
          {isAdmin
            ? t.adminNotice
            : `${t.stage} ${user.stage} · ${t.group} ${user.group_code} · ${t.semester} ${selectedSemester}`}
        </p>
      </div>

      {/* Stage / Semester Controls */}
      <div className="flex flex-wrap items-center gap-3">
        {isAdmin && (
          <div className="flex items-center gap-1 rounded-xl bg-[#0D182C] p-1 border border-slate-800/80 overflow-x-auto">
            {ALL_STAGES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setSelectedStage(st)}
                className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  selectedStage === st ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                {t.stage} {st}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1 rounded-xl bg-[#0D182C] p-1 border border-slate-800/80">
          {ALL_SEMESTERS.map((sem) => (
            <button
              key={sem}
              type="button"
              onClick={() => setSelectedSemester(sem)}
              className={`min-h-[40px] rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                selectedSemester === sem ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              {t.semester} {sem}
            </button>
          ))}
        </div>
      </div>

      {/* Day Selector Carousel */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {ALL_DAYS.map((day) => {
          const count = entries.filter(
            (e) => e.stage === selectedStage && e.semester === selectedSemester && e.day_of_week === day
          ).length;
          const active = selectedDay === day;
          return (
            <button
              key={day}
              type="button"
              onClick={() => setSelectedDay(day)}
              className={`flex min-h-[56px] min-w-[92px] flex-col items-center justify-center rounded-2xl border px-4 py-2 transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-sky-400 bg-sky-500 text-slate-950'
                  : 'border-slate-800/80 bg-[#0D182C] text-slate-300 hover:bg-[#12213B]'
              }`}
            >
              <span className="text-sm font-semibold">{tDay(day, lang)}</span>
              <span className={`font-mono-num text-[11px] mt-0.5 ${active ? 'text-slate-900/80' : 'text-slate-500'}`}>
                {count} {lang === 'ar' ? 'حصص' : 'slots'}
              </span>
            </button>
          );
        })}
      </div>

      {/* Day Entries */}
      <section className="rounded-2xl border border-slate-800/80 bg-[#0D182C] divide-y divide-slate-800/70">
        {dayEntries.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <Calendar className="h-7 w-7 text-slate-500" />
            <p className="mt-3 text-sm text-slate-400">{t.noSchedule}</p>
          </div>
        ) : (
          dayEntries.map((slot) => (
            <div key={slot.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-4 min-w-0">
                <div className="flex min-w-[96px] shrink-0 flex-col rounded-xl bg-[#12213B] px-3 py-2 text-center font-mono-num">
                  <span className="text-sm font-semibold text-sky-300">{slot.start_time}</span>
                  <span className="text-[11px] text-slate-400">{slot.end_time}</span>
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-white">
                    {lang === 'ar' ? slot.subject_name_ar : slot.subject_name_en}
                  </h3>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" />
                      {slot.room || t.college}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {slot.group_code === 'ALL' ? t.allGroups : `${t.group} ${slot.group_code}`}
                    </span>
                    {slot.instructor && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{slot.instructor}</span>
                      </>
                    )}
                  </p>
                </div>
              </div>
            </div>
          ))
        )}
      </section>

      {/* Official Timetable Images */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-white">{t.timetableImages}</h2>
        {stageImages.length === 0 ? (
          <div className="rounded-2xl border border-slate-800/80 bg-[#0D182C] px-6 py-10 text-center text-sm text-slate-400">
            {lang === 'ar'
              ? 'لم يتم رفع صور جداول رسمية لهذه المرحلة بعد.'
              : 'No official timetable images uploaded for this stage yet.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {stageImages.map((img) => (
              <ProtectedTimetableCard
                key={img.id}
                image={img}
                lang={lang}
                onExpand={(src, title) => setZoomedImage({ src, title })}
              />
            ))}
          </div>
        )}
      </section>

      {/* Image Zoom Lightbox */}
      {zoomedImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4 backdrop-blur-sm"
          onClick={() => setZoomedImage(null)}
        >
          <div className="relative max-h-[90vh] max-w-5xl w-full overflow-hidden rounded-2xl border border-slate-700 bg-[#0D182C]" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-4 border-b border-slate-800 px-5 py-3">
              <p className="truncate text-sm font-semibold text-white">{zoomedImage.title}</p>
              <button
                type="button"
                onClick={() => setZoomedImage(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[78vh] overflow-auto p-3 flex items-center justify-center">
              <img src={zoomedImage.src} alt={zoomedImage.title} className="max-w-full rounded-lg" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
