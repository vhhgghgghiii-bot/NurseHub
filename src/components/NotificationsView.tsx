import { Bell, Calendar, CheckCheck, FileText, Megaphone, MessageCircle, UserCheck } from 'lucide-react';
import { copy } from '../i18n.ts';
import { formatRelativeTime } from '../lib/api.ts';
import type { Language, NotificationItem } from '../types.ts';

interface NotificationsViewProps {
  lang: Language;
  notifications: NotificationItem[];
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
}

export function NotificationsView({
  lang,
  notifications,
  onMarkRead,
  onMarkAllRead,
}: NotificationsViewProps) {
  const t = copy[lang];
  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const iconFor = (type: NotificationItem['type']) => {
    switch (type) {
      case 'lecture':
        return <FileText className="h-4 w-4 text-[#38BDF8]" />;
      case 'message':
        return <MessageCircle className="h-4 w-4 text-[#D4AF37]" />;
      case 'timetable':
        return <Calendar className="h-4 w-4 text-[#38BDF8]" />;
      case 'approval':
        return <UserCheck className="h-4 w-4 text-[#34D399]" />;
      default:
        return <Megaphone className="h-4 w-4 text-[#D4AF37]" />;
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-4 md:px-6 md:py-6">
      <div className="mb-5 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#F8FAFC] md:text-2xl">{t.notifications}</h1>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            {unreadCount > 0
              ? lang === 'ar'
                ? `${unreadCount} إشعار غير مقروء`
                : `${unreadCount} unread`
              : lang === 'ar'
                ? 'أنت مطّلع على كل جديد'
                : 'You are all caught up'}
          </p>
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={onMarkAllRead}
            className="flex h-9 items-center gap-1.5 rounded-xl border border-[#1E3354] bg-[#0D182C] px-3 text-xs font-semibold text-[#38BDF8] hover:border-[#38BDF8]/50"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            <span>{t.markAllRead}</span>
          </button>
        )}
      </div>

      {notifications.length === 0 ? (
        <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-12 text-center">
          <Bell className="mx-auto mb-2 h-8 w-8 text-[#64748B]" />
          <p className="text-sm text-[#94A3B8]">{t.noNotifications}</p>
        </div>
      ) : (
        <div className="divide-y divide-[#1E3354]/70 overflow-hidden rounded-2xl border border-[#1E3354] bg-[#0D182C]">
          {notifications.map((item) => {
            const unread = !item.is_read;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => unread && onMarkRead(item.id)}
                className={`flex w-full items-start gap-3 px-4 py-4 text-start transition ${
                  unread ? 'bg-[#12213B]/75 hover:bg-[#12213B]' : 'hover:bg-[#12213B]/35'
                }`}
              >
                <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#1E3354] bg-[#070E1A]">
                  {iconFor(item.type)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className={`text-sm ${unread ? 'font-bold text-[#F8FAFC]' : 'font-medium text-[#CBD5E1]'}`}>
                      {lang === 'ar' ? item.title_ar : item.title_en}
                    </p>
                    <span className="font-mono-num shrink-0 text-[10px] text-[#64748B]">
                      {formatRelativeTime(item.created_at, lang)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
                    {lang === 'ar' ? item.body_ar : item.body_en}
                  </p>
                </div>
                {unread && <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-[#38BDF8]" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
