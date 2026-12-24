import { useState } from 'react';
import { Info } from 'lucide-react';
import { copy } from '../i18n.ts';
import type { Language, RadarData, RadarSnapshot } from '../types.ts';

interface RadarChartProps {
  data: RadarData;
  lang: Language;
}

const AXES: Array<{
  key: keyof RadarSnapshot;
  labelKey: 'radarPerformance' | 'radarPotential' | 'radarContribution' | 'radarCreativity' | 'radarSkills';
}> = [
  { key: 'performance', labelKey: 'radarPerformance' },
  { key: 'potential', labelKey: 'radarPotential' },
  { key: 'contribution', labelKey: 'radarContribution' },
  { key: 'creativity', labelKey: 'radarCreativity' },
  { key: 'skills', labelKey: 'radarSkills' },
];

function polarPoint(cx: number, cy: number, radius: number, index: number, total: number) {
  const angle = -Math.PI / 2 + (index * 2 * Math.PI) / total;
  return {
    x: cx + Math.cos(angle) * radius,
    y: cy + Math.sin(angle) * radius,
  };
}

export function RadarChart({ data, lang }: RadarChartProps) {
  const t = copy[lang];
  const [selectedAxis, setSelectedAxis] = useState<keyof RadarSnapshot>('performance');

  const size = 340;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 112;
  const levels = [0.2, 0.4, 0.6, 0.8, 1];

  const makePolygon = (snap: RadarSnapshot) =>
    AXES.map((axis, idx) => {
      const value = Math.max(0, Math.min(100, snap[axis.key] || 0));
      const p = polarPoint(cx, cy, (value / 100) * maxR, idx, AXES.length);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }).join(' ');

  const currentPts = makePolygon(data.current);
  const previousPts = makePolygon(data.previous);

  return (
    <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-[#F8FAFC]">{t.radarTitle}</h3>
          <p className="text-xs text-[#94A3B8]">
            {lang === 'ar'
              ? 'محسوب مباشرة من سجلاتك الأكاديمية الموثّقة'
              : 'Computed live from your verified academic records'}
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-medium">
          <span className="flex items-center gap-1.5 text-[#D4AF37]">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#D4AF37]" />
            {t.radarCurrent}
          </span>
          <span className="flex items-center gap-1.5 text-[#38BDF8]">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#38BDF8]" />
            {t.radarPrevious}
          </span>
        </div>
      </div>

      {!data.hasData ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#1E3354] bg-[#070E1A]/60 px-6 py-10 text-center">
          <Info className="mb-2 h-6 w-6 text-[#38BDF8]" />
          <p className="text-sm font-semibold text-[#F8FAFC]">
            {lang === 'ar' ? 'لا توجد سجلات موثّقة بعد' : 'No verified records yet'}
          </p>
          <p className="mt-1 max-w-sm text-xs text-[#94A3B8]">
            {lang === 'ar'
              ? 'يتم رسم الرادار فقط من بيانات حقيقية (درجات، حضور، اختبارات، تحديات ومناقشات). لا تُستخدم أرقام تجريبية.'
              : 'Your radar updates automatically once verified grades, quizzes, attendance, discussions, or challenges are recorded.'}
          </p>
        </div>
      ) : null}

      <div className="mt-3 flex flex-col items-center gap-4 md:flex-row">
        <div className="mx-auto w-full max-w-[320px] shrink-0">
          <svg
            viewBox={`0 0 ${size} ${size}`}
            className="h-auto w-full select-none"
            role="img"
            aria-label={t.radarTitle}
          >
            {/* Concentric pentagon grid */}
            {levels.map((lvl) => {
              const pts = AXES.map((_, idx) => {
                const p = polarPoint(cx, cy, maxR * lvl, idx, AXES.length);
                return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
              }).join(' ');
              return (
                <polygon
                  key={lvl}
                  points={pts}
                  fill="none"
                  stroke="#1E3354"
                  strokeWidth={lvl === 1 ? 1.5 : 1}
                />
              );
            })}

            {/* Axis spokes */}
            {AXES.map((axis, idx) => {
              const end = polarPoint(cx, cy, maxR, idx, AXES.length);
              return (
                <line
                  key={axis.key}
                  x1={cx}
                  y1={cy}
                  x2={end.x}
                  y2={end.y}
                  stroke="#1E3354"
                  strokeWidth={1}
                />
              );
            })}

            {/* Previous period polygon (Sky Blue) */}
            <polygon
              points={previousPts}
              fill="rgba(56, 189, 248, 0.14)"
              stroke="#38BDF8"
              strokeWidth={2}
              strokeDasharray="4 3"
            />
            {AXES.map((axis, idx) => {
              const val = Math.max(0, Math.min(100, data.previous[axis.key] || 0));
              const pt = polarPoint(cx, cy, (val / 100) * maxR, idx, AXES.length);
              return <circle key={`prev-${axis.key}`} cx={pt.x} cy={pt.y} r={3.5} fill="#38BDF8" />;
            })}

            {/* Current period polygon (Champagne Gold) */}
            <polygon
              points={currentPts}
              fill="rgba(212, 175, 55, 0.22)"
              stroke="#D4AF37"
              strokeWidth={2.5}
            />
            {AXES.map((axis, idx) => {
              const val = Math.max(0, Math.min(100, data.current[axis.key] || 0));
              const pt = polarPoint(cx, cy, (val / 100) * maxR, idx, AXES.length);
              const active = selectedAxis === axis.key;
              return (
                <circle
                  key={`cur-${axis.key}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={active ? 6 : 4.5}
                  fill="#D4AF37"
                  stroke="#070E1A"
                  strokeWidth={1.5}
                  className="cursor-pointer"
                  onClick={() => setSelectedAxis(axis.key)}
                />
              );
            })}

            {/* Interactive axis labels */}
            {AXES.map((axis, idx) => {
              const pt = polarPoint(cx, cy, maxR + 30, idx, AXES.length);
              const active = selectedAxis === axis.key;
              return (
                <g
                  key={`lbl-${axis.key}`}
                  onClick={() => setSelectedAxis(axis.key)}
                  className="cursor-pointer"
                >
                  <text
                    x={pt.x}
                    y={pt.y - 4}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill={active ? '#D4AF37' : '#CBD5E1'}
                    fontSize={12}
                    fontWeight={active ? 700 : 500}
                  >
                    {t[axis.labelKey]}
                  </text>
                  <text
                    x={pt.x}
                    y={pt.y + 11}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="#38BDF8"
                    fontSize={11}
                    fontWeight={600}
                  >
                    {data.current[axis.key]}%
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Formula & breakdown panel */}
        <div className="w-full flex-1 space-y-2.5">
          <div className="rounded-xl border border-[#D4AF37]/35 bg-[#12213B] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-[#D4AF37]">
                {t[AXES.find((a) => a.key === selectedAxis)!.labelKey]}
              </span>
              <span className="font-mono-num text-sm font-bold text-[#F8FAFC]">
                {data.current[selectedAxis]}%{' '}
                <span className="text-xs font-normal text-[#38BDF8]">
                  ({lang === 'ar' ? 'السابق' : 'prev'} {data.previous[selectedAxis]}%)
                </span>
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#CBD5E1]">
              {data.formulas[selectedAxis][lang]}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {AXES.map((axis) => (
              <button
                key={axis.key}
                type="button"
                onClick={() => setSelectedAxis(axis.key)}
                className={`rounded-xl border p-2.5 text-start transition ${
                  selectedAxis === axis.key
                    ? 'border-[#D4AF37]/60 bg-[#12213B]'
                    : 'border-[#1E3354] bg-[#070E1A] hover:border-[#38BDF8]/50'
                }`}
              >
                <p className="text-[11px] text-[#94A3B8]">{t[axis.labelKey]}</p>
                <p className="font-mono-num mt-0.5 text-base font-bold text-[#F8FAFC]">
                  {data.current[axis.key]}%
                </p>
              </button>
            ))}
          </div>

          <p className="font-mono-num text-[11px] text-[#64748B]">
            {lang === 'ar'
              ? `السجلات: ${data.counts.grades} درجات · ${data.counts.quizzes} اختبارات · ${data.counts.attendance} حضور · ${data.counts.groupMessages} مشاركات · ${data.counts.achievements} شارات`
              : `Records: ${data.counts.grades} grades · ${data.counts.quizzes} quizzes · ${data.counts.attendance} attendance · ${data.counts.groupMessages} posts · ${data.counts.achievements} badges`}
          </p>
        </div>
      </div>
    </div>
  );
}
