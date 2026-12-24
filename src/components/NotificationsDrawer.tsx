import { Bell, Calendar, CheckCheck, FileText, Megaphone, MessageSquare, UserCheck, X } from 'lucide-react';
import { copy } from '../i18n.ts';
import { formatRelativeTime } from '../lib/api.ts';
import type { Language, NotificationItem } from '../types.ts';

interface NotificationsDrawerProps {
  open: boolean;
  lang: Language;
  notifications: NotificationItem[];
  onClose: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
}

function getNotifIcon(type: NotificationItem['type']) {
  switch (type) {
    case 'lecture':
      return FileText;
    case 'message':
      return MessageSquare;
    case 'announcement':
      return Megaphone;
    case 'timetable':
      return Calendar;
    case 'approval':
      return UserCheck;
    default:
      return Bell;
  }
}

export function NotificationsDrawer({
  open,
  lang,
  notifications,
  onClose,
  onMarkRead,
  onMarkAllRead,
}: NotificationsDrawerProps) {
  if (!open) return null;
  const t = copy[lang];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/70 backdrop-blur-sm" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-md flex-col border-s border-slate-800 bg-[#0D182C] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-800 px-5 py-4">
          <h2 className="text-lg font-semibold text-white">{t.notifications}</h2>
          <div className="flex items-center gap-2">
            {notifications.some((n) => !n.is_read) && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-sky-400 hover:bg-[#12213B]"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>{t.markAllRead}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label={t.close}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
          {notifications.length === 0 ? (
            <p className="px-6 py-14 text-center text-sm text-slate-400">{t.noNotifications}</p>
          ) : (
            notifications.map((item) => {
              const Icon = getNotifIcon(item.type);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onMarkRead(item.id)}
                  className={`flex w-full items-start gap-3 px-5 py-4 text-start transition-colors hover:bg-[#12213B] ${
                    item.is_read ? 'opacity-70' : 'bg-sky-500/5'
                  }`}
                >
                  <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                    item.is_read ? 'bg-[#12213B] text-slate-400' : 'bg-sky-500/15 text-sky-300'
                  }`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-semibold text-white">
                        {lang === 'ar' ? item.title_ar : item.title_en}
                      </p>
                      <span className="shrink-0 text-[11px] text-slate-500">
                        {formatRelativeTime(item.created_at, lang)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-400">
                      {lang === 'ar' ? item.body_ar : item.body_en}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
