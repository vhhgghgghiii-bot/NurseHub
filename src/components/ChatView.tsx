import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Lock, Send, Shield, Users } from 'lucide-react';
import { copy } from '../i18n.ts';
import { apiRequest, formatRelativeTime } from '../lib/api.ts';
import type { ChatMessage, Language, User } from '../types.ts';

interface ChatViewProps {
  user: User;
  lang: Language;
  incomingMessage: { roomId: string; message: ChatMessage } | null;
}

export function ChatView({ user, lang, incomingMessage }: ChatViewProps) {
  const t = copy[lang];
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  const canAdminChat =
    user.role === 'super_admin' || (isAdmin && user.permissions.includes('access_admin_chat'));

  const availableRooms = isAdmin
    ? [
        ...(canAdminChat ? [{ id: 'admin-private', label: t.adminPrivateChat, isPrivate: true }] : []),
        { id: 'stage-1', label: `${t.stage} 1`, isPrivate: false },
        { id: 'stage-2', label: `${t.stage} 2`, isPrivate: false },
        { id: 'stage-3', label: `${t.stage} 3`, isPrivate: false },
        { id: 'stage-4', label: `${t.stage} 4`, isPrivate: false },
      ]
    : [{ id: `stage-${user.stage || 1}`, label: `${t.stageChat} · ${t.stage} ${user.stage || 1}`, isPrivate: false }];

  const [roomId, setRoomId] = useState<string>(availableRooms[0]?.id || `stage-${user.stage || 1}`);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    apiRequest<{ messages: ChatMessage[] }>(`/api/chat/${roomId}/messages`)
      .then((res) => {
        if (!cancelled) setMessages(res.messages);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load messages');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  useEffect(() => {
    if (!incomingMessage || incomingMessage.roomId !== roomId) return;
    setMessages((prev) => {
      if (prev.some((m) => m.id === incomingMessage.message.id)) return prev;
      return [...prev, incomingMessage.message];
    });
  }, [incomingMessage, roomId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError('');
    try {
      const res = await apiRequest<{ message: ChatMessage }>(`/api/chat/${roomId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: text }),
      });
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send message');
    } finally {
      setSending(false);
    }
  }

  const activeRoomMeta = availableRooms.find((r) => r.id === roomId);

  return (
    <div className="flex h-[calc(100dvh-11rem)] flex-col gap-4 lg:h-[calc(100dvh-7rem)]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-white">
            {activeRoomMeta?.isPrivate ? (
              <Lock className="h-5 w-5 text-amber-300" />
            ) : (
              <Users className="h-5 w-5 text-sky-400" />
            )}
            <span>{activeRoomMeta?.label || t.navChat}</span>
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {activeRoomMeta?.isPrivate
              ? lang === 'ar'
                ? 'غرفة مشفرة الوصول مخصصة حصراً للمشرفين المخولين.'
                : 'Restricted exclusively to authorized NurseHub administrators.'
              : lang === 'ar'
                ? 'غرفة محادثة مشتركة ومباشرة لجميع طلبة هذه المرحلة.'
                : 'One real-time shared room for all approved students in this stage.'}
          </p>
        </div>
      </div>

      {/* Room Switcher (Admins see private admin room + all 4 stage rooms) */}
      {availableRooms.length > 1 && (
        <div className="flex items-center gap-1 rounded-xl bg-[#0D182C] p-1 border border-slate-800/80 overflow-x-auto shrink-0">
          {availableRooms.map((rm) => (
            <button
              key={rm.id}
              type="button"
              onClick={() => setRoomId(rm.id)}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                roomId === rm.id
                  ? rm.isPrivate
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {rm.isPrivate && <Shield className="h-3.5 w-3.5" />}
              <span>{rm.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Messages Window */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0D182C]">
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">{error}</div>
          )}

          {loading ? (
            <p className="py-10 text-center text-sm text-slate-400">
              {lang === 'ar' ? 'جاري تحميل الرسائل...' : 'Loading conversation...'}
            </p>
          ) : messages.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">{t.noMessages}</p>
          ) : (
            messages.map((msg) => {
              const mine = msg.sender_id === user.id;
              const isSenderAdmin = msg.sender_role === 'admin' || msg.sender_role === 'super_admin';
              return (
                <div key={msg.id} className={`flex items-end gap-2.5 ${mine ? 'flex-row-reverse' : ''}`}>
                  <div className="h-8 w-8 shrink-0 overflow-hidden rounded-full bg-[#12213B] border border-slate-700/60 flex items-center justify-center text-xs font-semibold text-sky-300">
                    {msg.sender_avatar ? (
                      <img src={msg.sender_avatar} alt={msg.sender_name} className="h-full w-full object-cover" />
                    ) : (
                      msg.sender_name.slice(0, 1).toUpperCase()
                    )}
                  </div>

                  <div className={`max-w-[78%] rounded-2xl px-4 py-2.5 ${
                    mine
                      ? 'bg-sky-500 text-slate-950'
                      : 'bg-[#12213B] text-slate-100 border border-slate-700/50'
                  }`}>
                    <div className={`flex items-center gap-1.5 text-[11px] ${mine ? 'text-slate-900/75' : 'text-slate-400'}`}>
                      <span className="font-semibold">{msg.sender_name}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {isSenderAdmin
                          ? msg.sender_role === 'super_admin'
                            ? t.roleSuperAdmin
                            : t.roleAdmin
                          : `${t.group} ${msg.sender_group || ''}`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatRelativeTime(msg.created_at, lang)}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">{msg.content}</p>
                  </div>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        <form onSubmit={handleSend} className="flex items-center gap-2 border-t border-slate-800 p-3 bg-[#091222]">
          <input
            type="text"
            maxLength={1500}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={activeRoomMeta?.isPrivate ? t.adminChatPlaceholder : t.chatPlaceholder}
            className="flex-1 min-h-[44px] rounded-xl border border-slate-700/70 bg-[#0D182C] px-4 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 text-sm font-semibold text-slate-950 hover:bg-sky-400 transition-colors disabled:opacity-50 shrink-0"
            aria-label={t.send}
          >
            <Send className={`h-4 w-4 ${lang === 'ar' ? 'rotate-180' : ''}`} />
            <span className="hidden sm:inline">{t.send}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
