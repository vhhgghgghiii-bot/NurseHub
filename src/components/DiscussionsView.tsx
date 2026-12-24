import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  CheckCheck,
  FileText,
  Flag,
  Lock,
  MessageCircle,
  Moon,
  Paperclip,
  Send,
  Shield,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { copy, tRole } from '../i18n.ts';
import { apiRequest, fetchProtectedBlobUrl, formatBytes, formatRelativeTime } from '../lib/api.ts';
import type {
  ConversationMember,
  ConversationSummary,
  DmMessage,
  Language,
  User,
} from '../types.ts';

interface DiscussionsViewProps {
  user: User;
  lang: Language;
  initialConversationId?: string | null;
  onClearInitial?: () => void;
  incomingMessage: { conversationId: string; message: DmMessage } | null;
  onUnreadChange: (count: number) => void;
}

export function DiscussionsView({
  user,
  lang,
  initialConversationId,
  onClearInitial,
  incomingMessage,
  onUnreadChange,
}: DiscussionsViewProps) {
  const t = copy[lang];
  const isRtl = lang === 'ar';
  const [subTab, setSubTab] = useState<'groups' | 'direct'>('groups');
  const [directList, setDirectList] = useState<ConversationSummary[]>([]);
  const [groupList, setGroupList] = useState<ConversationSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const isRepModerator =
    user.role === 'class_rep' &&
    Boolean(selectedId) &&
    groupList.some(
      (g) =>
        g.id === selectedId &&
        g.group_kind !== 'admin' &&
        g.stage === (user.rep_stage ?? user.stage)
    );
  const canModerate =
    user.role === 'super_admin' ||
    user.permissions.includes('moderate_chats') ||
    isRepModerator;

  const [draft, setDraft] = useState('');
  const [attachment, setAttachment] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showMembers, setShowMembers] = useState(false);
  const [members, setMembers] = useState<ConversationMember[]>([]);
  const [reportTarget, setReportTarget] = useState<{ type: 'message' | 'user'; id: string; label: string } | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reportSent, setReportSent] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const allConversations = useMemo(() => [...groupList, ...directList], [groupList, directList]);
  const activeConv = useMemo(
    () => allConversations.find((c) => c.id === selectedId) || null,
    [allConversations, selectedId]
  );

  const loadConversations = useCallback(async () => {
    try {
      const data = await apiRequest<{
        direct: ConversationSummary[];
        groups: ConversationSummary[];
        totalUnread: number;
      }>('/api/conversations');
      setDirectList(data.direct || []);
      setGroupList(data.groups || []);
      onUnreadChange(data.totalUnread || 0);
    } catch {
      // ignore transient error
    } finally {
      setLoadingList(false);
    }
  }, [onUnreadChange]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  // Open specific conversation when navigated from Student Directory
  useEffect(() => {
    if (initialConversationId) {
      setSelectedId(initialConversationId);
      if (initialConversationId.startsWith('dm-') || directList.some((d) => d.id === initialConversationId)) {
        setSubTab('direct');
      }
      onClearInitial?.();
    }
  }, [initialConversationId, directList, onClearInitial]);

  const openConversation = useCallback(
    async (convId: string) => {
      setSelectedId(convId);
      setShowMembers(false);
      setError(null);
      setLoadingMsgs(true);
      try {
        const data = await apiRequest<{ messages: DmMessage[] }>(`/api/conversations/${convId}/messages`);
        setMessages(data.messages || []);
        await apiRequest(`/api/conversations/${convId}/read`, { method: 'POST' });
        await loadConversations();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load conversation');
      } finally {
        setLoadingMsgs(false);
      }
    },
    [loadConversations]
  );

  useEffect(() => {
    if (selectedId && messages.length === 0 && !loadingMsgs) {
      void openConversation(selectedId);
    }
  }, [selectedId, messages.length, loadingMsgs, openConversation]);

  // Real-time incoming WS message
  useEffect(() => {
    if (!incomingMessage) return;
    if (incomingMessage.conversationId === selectedId) {
      setMessages((prev) => {
        if (prev.some((m) => m.id === incomingMessage.message.id)) return prev;
        return [...prev, incomingMessage.message];
      });
      void apiRequest(`/api/conversations/${selectedId}/read`, { method: 'POST' }).then(() => {
        void loadConversations();
      });
    } else {
      void loadConversations();
    }
  }, [incomingMessage, selectedId, loadConversations]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || (!draft.trim() && !attachment)) return;
    setSending(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('content', draft.trim());
      if (attachment) form.append('attachment', attachment);

      const data = await apiRequest<{ message: DmMessage }>(`/api/conversations/${selectedId}/messages`, {
        method: 'POST',
        body: form,
      });
      setMessages((prev) => (prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]));
      setDraft('');
      setAttachment(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      void loadConversations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setSending(false);
    }
  }

  async function handleLoadMembers() {
    if (!selectedId) return;
    if (showMembers) {
      setShowMembers(false);
      return;
    }
    try {
      const data = await apiRequest<{ members: ConversationMember[] }>(`/api/conversations/${selectedId}/members`);
      setMembers(data.members || []);
      setShowMembers(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load members');
    }
  }

  async function handleOpenAttachment(messageId: string) {
    try {
      const url = await fetchProtectedBlobUrl(`/api/messages/${messageId}/attachment`);
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open attachment');
    }
  }

  async function handleDeleteMessage(messageId: string) {
    try {
      await apiRequest(`/api/messages/${messageId}`, { method: 'DELETE' });
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, is_deleted: 1, content: '', attachment_original_name: null } : m))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete message');
    }
  }

  async function handleToggleBlock(peerId: string, currentlyBlocked: boolean) {
    try {
      await apiRequest(`/api/users/${peerId}/block`, { method: currentlyBlocked ? 'DELETE' : 'POST' });
      await loadConversations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  }

  async function handleSubmitReport(e: React.FormEvent) {
    e.preventDefault();
    if (!reportTarget || reportReason.trim().length < 5) return;
    try {
      await apiRequest('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          targetType: reportTarget.type,
          targetId: reportTarget.id,
          reason: reportReason.trim(),
        }),
      });
      setReportSent(true);
      setTimeout(() => {
        setReportTarget(null);
        setReportReason('');
        setReportSent(false);
      }, 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit report');
    }
  }

  const displayedList = subTab === 'groups' ? groupList : directList;
  const directUnread = directList.reduce((acc, c) => acc + (c.unread_count || 0), 0);
  const groupUnread = groupList.reduce((acc, c) => acc + (c.unread_count || 0), 0);

  const getConvTitle = (c: ConversationSummary) => {
    if (c.type === 'direct') return c.peer_name || (lang === 'ar' ? 'محادثة خاصة' : 'Private Chat');
    return lang === 'ar' ? c.title_ar : c.title_en;
  };

  const getKindLabel = (c: ConversationSummary) => {
    if (c.type === 'direct') {
      const parts: string[] = [];
      if (c.peer_role) parts.push(tRole(c.peer_role, lang));
      if (c.peer_stage) parts.push(`${t.stage} ${c.peer_stage}`);
      if (c.peer_group) parts.push(c.peer_group);
      return parts.join(' · ');
    }
    const kindMap = {
      admin: lang === 'ar' ? 'مشرفون فقط' : 'Admins Only',
      stage: lang === 'ar' ? 'غرفة المرحلة' : 'Stage Room',
      section: c.group_code
        ? lang === 'ar'
          ? `مجموعة ${c.group_code} الخاصة`
          : `${c.group_code} Private`
        : lang === 'ar'
          ? `مشتركة ${c.section || ''}1 + ${c.section || ''}2`
          : `Shared ${c.section || ''}1 + ${c.section || ''}2`,
      shift: c.study_shift === 'evening' ? t.evening : t.morning,
      subject: lang === 'ar' ? 'مناقشة مادة' : 'Subject Room',
    };
    const kind = c.group_kind ? kindMap[c.group_kind] : '';
    return [kind, c.member_count ? `${c.member_count} ${t.members}` : ''].filter(Boolean).join(' · ');
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-4 md:px-6 md:py-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#F8FAFC] md:text-2xl">{t.navDiscussions}</h1>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            {lang === 'ar'
              ? 'مجموعات الكروبات الخاصة والمشتركة والصباحي والمسائي والمحادثات الخاصة'
              : 'Private subgroup rooms, shared section groups, Morning/Evening rooms & 1:1 messages'}
          </p>
        </div>
      </div>

      <div className="grid min-h-[68vh] grid-cols-1 overflow-hidden rounded-2xl border border-[#1E3354] bg-[#0D182C] lg:grid-cols-[340px_1fr]">
        {/* Conversation List Panel */}
        <div
          className={`flex flex-col border-[#1E3354] lg:border-e ${
            selectedId ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Sub-tabs */}
          <div className="grid grid-cols-2 border-b border-[#1E3354] p-2">
            <button
              type="button"
              onClick={() => setSubTab('groups')}
              className={`flex h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition ${
                subTab === 'groups'
                  ? 'bg-[#12213B] text-[#D4AF37]'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>{t.academicGroups}</span>
              {groupUnread > 0 && (
                <span className="font-mono-num rounded-full bg-[#38BDF8] px-1.5 py-0.5 text-[10px] font-bold text-[#070E1A]">
                  {groupUnread > 99 ? '99+' : groupUnread}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('direct')}
              className={`flex h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition ${
                subTab === 'direct'
                  ? 'bg-[#12213B] text-[#D4AF37]'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <MessageCircle className="h-3.5 w-3.5" />
              <span>{t.privateMessages}</span>
              {directUnread > 0 && (
                <span className="font-mono-num rounded-full bg-[#38BDF8] px-1.5 py-0.5 text-[10px] font-bold text-[#070E1A]">
                  {directUnread > 99 ? '99+' : directUnread}
                </span>
              )}
            </button>
          </div>

          {/* Conversations */}
          <div className="flex-1 divide-y divide-[#1E3354]/60 overflow-y-auto">
            {loadingList ? (
              <div className="p-6 text-center text-xs text-[#94A3B8]">
                {lang === 'ar' ? 'جاري التحميل...' : 'Loading conversations...'}
              </div>
            ) : displayedList.length === 0 ? (
              <div className="p-8 text-center">
                <MessageCircle className="mx-auto mb-2 h-8 w-8 text-[#64748B]" />
                <p className="text-xs text-[#94A3B8]">
                  {subTab === 'direct'
                    ? lang === 'ar'
                      ? 'لا توجد محادثات خاصة بعد. افتح تبويب الطلاب لمراسلة زميل أو ممثل الشعبة.'
                      : 'No private messages yet. Open the Students tab to message a classmate or rep.'
                    : lang === 'ar'
                      ? 'لا توجد مجموعات متاحة حالياً.'
                      : 'No academic groups available yet.'}
                </p>
              </div>
            ) : (
              displayedList.map((c) => {
                const isSelected = c.id === selectedId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => void openConversation(c.id)}
                    className={`flex w-full items-center gap-3 px-4 py-3 text-start transition ${
                      isSelected ? 'bg-[#12213B]' : 'hover:bg-[#12213B]/50'
                    }`}
                  >
                    <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#1E3354] bg-[#070E1A]">
                      {c.type === 'direct' && c.peer_avatar ? (
                        <img src={c.peer_avatar} alt={getConvTitle(c)} className="h-full w-full object-cover" />
                      ) : c.group_kind === 'admin' ? (
                        <Lock className="h-4 w-4 text-[#D4AF37]" />
                      ) : c.group_kind === 'shift' && c.study_shift === 'morning' ? (
                        <Sun className="h-4 w-4 text-[#D4AF37]" />
                      ) : c.group_kind === 'shift' && c.study_shift === 'evening' ? (
                        <Moon className="h-4 w-4 text-[#38BDF8]" />
                      ) : c.group_code ? (
                        <span className="font-mono-num text-xs font-bold text-[#D4AF37]">{c.group_code}</span>
                      ) : c.type === 'group' ? (
                        <Users className="h-4 w-4 text-[#38BDF8]" />
                      ) : (
                        <span className="text-sm font-bold text-[#D4AF37]">
                          {getConvTitle(c).charAt(0).toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-semibold text-[#F8FAFC]">{getConvTitle(c)}</p>
                        {c.last_message?.created_at && (
                          <span className="font-mono-num shrink-0 text-[10px] text-[#64748B]">
                            {formatRelativeTime(c.last_message.created_at, lang)}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-[#64748B]">{getKindLabel(c)}</p>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p className="truncate text-xs text-[#94A3B8]">
                          {c.last_message
                            ? c.last_message.is_deleted
                              ? lang === 'ar'
                                ? 'تم حذف هذه الرسالة'
                                : 'Message deleted'
                              : c.last_message.content ||
                                c.last_message.attachment_original_name ||
                                ''
                            : lang === 'ar'
                              ? 'ابدأ المحادثة'
                              : 'Start conversation'}
                        </p>
                        {c.unread_count > 0 && (
                          <span className="font-mono-num shrink-0 rounded-full bg-[#38BDF8] px-1.5 py-0.5 text-[10px] font-bold text-[#070E1A]">
                            {c.unread_count}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Active Thread Panel */}
        <div className={`flex flex-col ${!selectedId ? 'hidden lg:flex' : 'flex'}`}>
          {!activeConv ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#1E3354] bg-[#12213B]">
                <MessageCircle className="h-7 w-7 text-[#D4AF37]" />
              </div>
              <h2 className="text-base font-semibold text-[#F8FAFC]">
                {lang === 'ar' ? 'اختر محادثة للبدء' : 'Select a conversation'}
              </h2>
              <p className="mt-1 max-w-xs text-xs text-[#94A3B8]">
                {lang === 'ar'
                  ? 'جميع المحادثات محمية عبر الخادم ولا يمكن الوصول إليها إلا للمشاركين المصرح لهم.'
                  : 'Conversations are verified on the server — only authorized participants can read or post.'}
              </p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="flex items-center justify-between gap-3 border-b border-[#1E3354] px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#1E3354] bg-[#12213B] text-[#CBD5E1] lg:hidden"
                    aria-label="Back"
                  >
                    {isRtl ? <ArrowRight className="h-4 w-4" /> : <ArrowLeft className="h-4 w-4" />}
                  </button>
                  <div className="min-w-0">
                    <h2 className="truncate text-sm font-bold text-[#F8FAFC]">{getConvTitle(activeConv)}</h2>
                    <p className="truncate text-[11px] text-[#94A3B8]">{getKindLabel(activeConv)}</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {activeConv.type === 'group' && (
                    <button
                      type="button"
                      onClick={() => void handleLoadMembers()}
                      className="flex h-9 items-center gap-1.5 rounded-xl border border-[#1E3354] bg-[#12213B] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#D4AF37]/50"
                    >
                      <Users className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">{t.members}</span>
                    </button>
                  )}
                  {activeConv.type === 'direct' && activeConv.peer_id && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          void handleToggleBlock(activeConv.peer_id!, Boolean(activeConv.is_blocked))
                        }
                        className="flex h-9 items-center gap-1 rounded-xl border border-[#1E3354] bg-[#12213B] px-2.5 text-xs text-[#CBD5E1] hover:border-[#F87171]/60 hover:text-[#F87171]"
                        title={activeConv.is_blocked ? t.unblockUser : t.blockUser}
                      >
                        <Ban className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">
                          {activeConv.is_blocked ? t.unblockUser : t.blockUser}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setReportTarget({
                            type: 'user',
                            id: activeConv.peer_id!,
                            label: getConvTitle(activeConv),
                          })
                        }
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#1E3354] bg-[#12213B] text-[#CBD5E1] hover:text-[#FBBF24]"
                        title={t.report}
                      >
                        <Flag className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Error Bar */}
              {error && (
                <div className="flex items-center justify-between border-b border-[#7F1D1D] bg-[#450A0A]/50 px-4 py-2 text-xs text-[#FCA5A5]">
                  <span>{error}</span>
                  <button type="button" onClick={() => setError(null)}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Members Drawer */}
              {showMembers ? (
                <div className="flex-1 overflow-y-auto p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#F8FAFC]">
                      {t.members} ({members.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowMembers(false)}
                      className="text-xs text-[#38BDF8]"
                    >
                      {t.close}
                    </button>
                  </div>
                  <div className="divide-y divide-[#1E3354]/60 rounded-xl border border-[#1E3354] bg-[#070E1A]">
                    {members.map((m) => (
                      <div key={m.id} className="flex items-center gap-3 px-3 py-2.5">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#12213B] text-xs font-bold text-[#D4AF37]">
                          {m.avatar_url ? (
                            <img src={m.avatar_url} alt={m.full_name} className="h-full w-full object-cover" />
                          ) : (
                            m.full_name.charAt(0).toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-[#F8FAFC]">{m.full_name}</p>
                          <p className="text-[11px] text-[#94A3B8]">
                            {tRole(m.role, lang)}
                            {m.group_code ? ` · ${m.group_code}` : ''}
                            {m.study_shift ? ` · ${m.study_shift === 'evening' ? t.evening : t.morning}` : ''}
                          </p>
                        </div>
                        {(m.role === 'super_admin' || m.role === 'admin' || m.role === 'class_rep') && (
                          <Shield className="h-4 w-4 shrink-0 text-[#D4AF37]" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                /* Messages Feed */
                <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
                  {loadingMsgs ? (
                    <div className="py-12 text-center text-xs text-[#94A3B8]">
                      {lang === 'ar' ? 'جاري تحميل الرسائل...' : 'Loading messages...'}
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="py-12 text-center text-xs text-[#94A3B8]">{t.noMessages}</div>
                  ) : (
                    messages.map((m) => {
                      const isMine = m.sender_id === user.id;
                      const deleted = Boolean(m.is_deleted);
                      return (
                        <div
                          key={m.id}
                          className={`flex items-end gap-2 ${isMine ? 'justify-end' : 'justify-start'}`}
                        >
                          {!isMine && (
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#12213B] text-[10px] font-bold text-[#D4AF37]">
                              {m.sender_avatar ? (
                                <img src={m.sender_avatar} alt={m.sender_name} className="h-full w-full object-cover" />
                              ) : (
                                m.sender_name.charAt(0).toUpperCase()
                              )}
                            </div>
                          )}
                          <div
                            className={`group max-w-[78%] rounded-2xl px-3.5 py-2.5 ${
                              isMine
                                ? 'rounded-be-md bg-[#1B3A5C] text-[#F8FAFC]'
                                : 'rounded-bs-md border border-[#1E3354] bg-[#12213B] text-[#F8FAFC]'
                            }`}
                          >
                            {!isMine && activeConv.type === 'group' && (
                              <p className="mb-1 text-[11px] font-semibold text-[#D4AF37]">
                                {m.sender_name}
                                <span className="ms-1 font-normal text-[#94A3B8]">
                                  · {tRole(m.sender_role, lang)}
                                  {m.sender_group ? ` · ${m.sender_group}` : ''}
                                </span>
                              </p>
                            )}
                            {deleted ? (
                              <p className="text-xs italic text-[#94A3B8]">
                                {lang === 'ar' ? 'تم حذف هذه الرسالة' : 'This message was deleted'}
                              </p>
                            ) : (
                              <>
                                {m.content && (
                                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                                    {m.content}
                                  </p>
                                )}
                                {m.attachment_original_name && (
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenAttachment(m.id)}
                                    className="mt-2 flex items-center gap-2 rounded-xl border border-[#1E3354] bg-[#070E1A]/80 px-3 py-2 text-start text-xs text-[#38BDF8] hover:border-[#38BDF8]"
                                  >
                                    <FileText className="h-4 w-4 shrink-0" />
                                    <span className="truncate">{m.attachment_original_name}</span>
                                    <span className="font-mono-num shrink-0 text-[10px] text-[#94A3B8]">
                                      {formatBytes(m.attachment_size)}
                                    </span>
                                  </button>
                                )}
                              </>
                            )}
                            <div className="mt-1 flex items-center justify-end gap-2">
                              <span className="font-mono-num text-[10px] text-[#94A3B8]">
                                {formatRelativeTime(m.created_at, lang)}
                              </span>
                              {isMine && !deleted && (
                                activeConv.type === 'direct' && m.read_by_peer ? (
                                  <CheckCheck className="h-3.5 w-3.5 text-[#38BDF8]" />
                                ) : (
                                  <Check className="h-3.5 w-3.5 text-[#94A3B8]" />
                                )
                              )}
                              {!deleted && (isMine || canModerate) && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteMessage(m.id)}
                                  className="text-[#64748B] hover:text-[#F87171]"
                                  title={t.delete}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                              {!deleted && !isMine && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReportTarget({
                                      type: 'message',
                                      id: m.id,
                                      label: m.sender_name,
                                    })
                                  }
                                  className="text-[#64748B] hover:text-[#FBBF24]"
                                  title={t.report}
                                >
                                  <Flag className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={endRef} />
                </div>
              )}

              {/* Composer */}
              {!showMembers && (
                <form onSubmit={handleSend} className="border-t border-[#1E3354] p-3">
                  {activeConv.is_blocked ? (
                    <p className="py-2 text-center text-xs text-[#FCA5A5]">
                      {lang === 'ar'
                        ? 'هذه المحادثة محظورة حالياً.'
                        : 'Messaging is disabled because one participant blocked the other.'}
                    </p>
                  ) : (
                    <>
                      {attachment && (
                        <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-[#1E3354] bg-[#12213B] px-3 py-1.5 text-xs text-[#38BDF8]">
                          <span className="truncate">{attachment.name}</span>
                          <button
                            type="button"
                            onClick={() => {
                              setAttachment(null);
                              if (fileInputRef.current) fileInputRef.current.value = '';
                            }}
                          >
                            <X className="h-3.5 w-3.5 text-[#94A3B8]" />
                          </button>
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
                          className="hidden"
                          onChange={(e) => setAttachment(e.target.files?.[0] || null)}
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#1E3354] bg-[#12213B] text-[#CBD5E1] hover:border-[#D4AF37]/50"
                          title={t.attachFile}
                        >
                          <Paperclip className="h-4 w-4" />
                        </button>
                        <input
                          type="text"
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          placeholder={t.chatPlaceholder}
                          className="h-11 flex-1 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3.5 text-sm text-[#F8FAFC] placeholder-[#64748B] focus:border-[#D4AF37] focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={sending || (!draft.trim() && !attachment)}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#D4AF37] text-[#070E1A] transition hover:bg-[#E2C15A] disabled:opacity-40"
                          aria-label={t.send}
                        >
                          <Send className="h-4 w-4" />
                        </button>
                      </div>
                    </>
                  )}
                </form>
              )}
            </>
          )}
        </div>
      </div>

      {/* Report Modal */}
      {reportTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#1E3354] bg-[#0D182C] p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-[#F8FAFC]">{t.report}</h3>
              <button type="button" onClick={() => setReportTarget(null)} className="text-[#94A3B8]">
                <X className="h-5 w-5" />
              </button>
            </div>
            {reportSent ? (
              <p className="py-4 text-center text-sm text-[#34D399]">
                {lang === 'ar' ? 'تم إرسال البلاغ للإدارة للمراجعة.' : 'Report submitted for admin review.'}
              </p>
            ) : (
              <form onSubmit={handleSubmitReport} className="space-y-3">
                <p className="text-xs text-[#94A3B8]">{reportTarget.label}</p>
                <textarea
                  required
                  minLength={5}
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  placeholder={t.reportReason}
                  rows={3}
                  className="w-full rounded-xl border border-[#1E3354] bg-[#070E1A] p-3 text-sm text-[#F8FAFC] placeholder-[#64748B] focus:border-[#D4AF37] focus:outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setReportTarget(null)}
                    className="h-10 rounded-xl border border-[#1E3354] px-4 text-xs text-[#CBD5E1]"
                  >
                    {t.cancel}
                  </button>
                  <button
                    type="submit"
                    className="h-10 rounded-xl bg-[#D4AF37] px-4 text-xs font-semibold text-[#070E1A]"
                  >
                    {t.submitReport}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
