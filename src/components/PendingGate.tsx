import { Clock, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { APP_EMBLEM_IMAGE, copy } from '../i18n.ts';
import type { Language, User } from '../types.ts';

interface PendingGateProps {
  user: User;
  lang: Language;
  onRefresh: () => void;
  onSignOut: () => void;
  refreshing: boolean;
}

export function PendingGate({ user, lang, onRefresh, onSignOut, refreshing }: PendingGateProps) {
  const t = copy[lang];
  const isPending = user.status === 'pending';

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[#070E1A] px-5 py-10 text-center">
      <div className="w-full max-w-md rounded-2xl border border-slate-800/80 bg-[#0D182C] p-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#12213B] border border-slate-700/50">
          {isPending ? (
            <Clock className="h-7 w-7 text-amber-300" />
          ) : (
            <ShieldAlert className="h-7 w-7 text-rose-400" />
          )}
        </div>

        <img
          src={APP_EMBLEM_IMAGE}
          alt="NurseHub"
          referrerPolicy="no-referrer"
          className="mx-auto mt-5 h-8 w-8 rounded-lg object-cover opacity-80"
        />

        <h1 className="mt-4 text-xl font-bold text-white">
          {isPending ? t.pendingTitle : t.rejectedTitle}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-400">
          {isPending ? t.pendingDesc : t.rejectedDesc}
        </p>

        <div className="mt-6 border-t border-slate-800 pt-5 text-xs text-slate-300">
          <p className="font-semibold text-white">{user.full_name}</p>
          <p className="mt-1 text-slate-400">
            {t.stage} {user.stage} · {t.group} {user.group_code} · {user.email}
          </p>
        </div>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="flex flex-1 min-h-[44px] items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 text-sm font-semibold text-slate-950 hover:bg-sky-400 transition-colors disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{t.refreshStatus}</span>
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-700/70 px-4 text-sm font-medium text-slate-300 hover:bg-slate-800 transition-colors"
          >
            <LogOut className="h-4 w-4" />
            <span>{t.signOut}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
