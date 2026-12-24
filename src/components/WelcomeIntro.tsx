import { useCallback, useEffect, useRef, useState } from 'react';
import type { Language } from '../types.ts';

interface WelcomeIntroProps {
  lang: Language;
  onComplete: () => void;
}

const WELCOME_MESSAGES: readonly string[] = [
  'مرحباً بك 👋',
  'في تطبيق NurseHub',
  'جامعة كركوك – كلية التمريض',
  'رحلتك العلمية تبدأ من هنا',
  'معاً نحو التميز والإبداع في مهنة التمريض',
];

type Phase = 'in' | 'hold' | 'out' | 'gap';

export function WelcomeIntro({ lang, onComplete }: WelcomeIntroProps) {
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>('in');
  const [exitingAll, setExitingAll] = useState(false);
  const finishedRef = useRef(false);

  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setExitingAll(true);
    window.setTimeout(() => {
      onComplete();
    }, 320);
  }, [onComplete]);

  useEffect(() => {
    if (finishedRef.current) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const FADE_IN_MS = prefersReduced ? 120 : 620;
    const HOLD_MS = prefersReduced ? 650 : 1250;
    const FADE_OUT_MS = prefersReduced ? 100 : 520;
    const GAP_MS = prefersReduced ? 60 : 180;

    let timer: number;

    if (phase === 'in') {
      timer = window.setTimeout(() => setPhase('hold'), FADE_IN_MS);
    } else if (phase === 'hold') {
      timer = window.setTimeout(() => setPhase('out'), HOLD_MS);
    } else if (phase === 'out') {
      if (index >= WELCOME_MESSAGES.length - 1) {
        timer = window.setTimeout(() => finish(), FADE_OUT_MS);
      } else {
        timer = window.setTimeout(() => setPhase('gap'), FADE_OUT_MS);
      }
    } else {
      timer = window.setTimeout(() => {
        setIndex((i) => i + 1);
        setPhase('in');
      }, GAP_MS);
    }

    return () => window.clearTimeout(timer);
  }, [index, phase, finish]);

  return (
    <div
      dir="rtl"
      role="region"
      aria-label="مقدمة الترحيب بتطبيق NurseHub"
      className={`fixed inset-0 z-50 flex min-h-dvh flex-col justify-between overflow-hidden bg-[#070E1A] px-6 py-8 pt-safe pb-safe transition-opacity duration-300 ${
        exitingAll ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {/* Subtle Champagne-Gold ambient hairline glow (pure CSS, zero images/video) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 48%, rgba(212, 175, 55, 0.08) 0%, rgba(13, 24, 44, 0.35) 38%, rgba(7, 14, 26, 0) 70%)',
        }}
      />

      {/* Top Skip control */}
      <div className="relative z-10 flex items-center justify-between">
        <span className="h-px w-10 bg-gradient-to-l from-[#D4AF37]/60 to-transparent" />
        <button
          type="button"
          onClick={finish}
          className="inline-flex min-h-[40px] items-center rounded-xl border border-[#D4AF37]/30 bg-[#0D182C]/70 px-4 text-xs font-semibold text-[#D4AF37] backdrop-blur-sm transition-colors hover:border-[#D4AF37]/60 hover:bg-[#12213B] hover:text-[#F3DA86]"
        >
          {lang === 'en' ? 'Skip' : 'تخطي'}
        </button>
      </div>

      {/* Centered Animated Text Message */}
      <main className="relative z-10 flex flex-1 flex-col items-center justify-center text-center">
        <div className="mb-8 h-px w-16 bg-gradient-to-r from-transparent via-[#D4AF37]/75 to-transparent" />

        <div className="flex min-h-[120px] max-w-2xl items-center justify-center px-2">
          <p
            key={index}
            style={{
              fontFamily: "'Cairo', system-ui, sans-serif",
            }}
            className={`text-balance font-bold tracking-tight ${
              index === 1
                ? 'text-3xl text-[#D4AF37] sm:text-5xl'
                : 'text-2xl text-[#F8FAFC] sm:text-4xl'
            } ${
              phase === 'gap'
                ? 'opacity-0'
                : phase === 'out' || exitingAll
                  ? 'nh-welcome-out'
                  : 'nh-welcome-in'
            }`}
          >
            {WELCOME_MESSAGES[index]}
          </p>
        </div>

        <div className="mt-8 h-px w-16 bg-gradient-to-r from-transparent via-[#D4AF37]/75 to-transparent" />
      </main>

      {/* Subtle Bottom Hairline Progress Dots */}
      <footer className="relative z-10 flex flex-col items-center gap-3 pb-2">
        <div className="flex items-center gap-2" aria-hidden="true">
          {WELCOME_MESSAGES.map((_, i) => (
            <span
              key={i}
              className={`h-1 rounded-full transition-all duration-500 ${
                i === index
                  ? 'w-7 bg-[#D4AF37]'
                  : i < index
                    ? 'w-2 bg-[#D4AF37]/45'
                    : 'w-2 bg-slate-700/80'
              }`}
            />
          ))}
        </div>
      </footer>
    </div>
  );
}
