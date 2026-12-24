import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bot,
  FileText,
  History,
  Layers,
  ListChecks,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, formatRelativeTime } from '../lib/api.ts';
import type {
  AiConversation,
  AiMessage,
  AiStatus,
  Course,
  Language,
  LectureItem,
  User,
} from '../types.ts';

interface NurseHubAIViewProps {
  user: User;
  lang: Language;
  courses: Course[];
  lectures: LectureItem[];
}

type AiMode = 'chat' | 'summarize' | 'mcqs' | 'flashcards' | 'terminology' | 'revision';

export function NurseHubAIView({ user, lang, courses, lectures }: NurseHubAIViewProps) {
  const isAr = lang === 'ar';
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [selectedLectureId, setSelectedLectureId] = useState<string>('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement>(null);

  const availableCourses = useMemo(() => {
    if (user.role === 'admin' || user.role === 'super_admin' || !user.stage) return courses;
    return courses.filter((c) => c.stage === user.stage);
  }, [courses, user.role, user.stage]);

  const availableLectures = useMemo(() => {
    const base = selectedCourseId
      ? lectures.filter((l) => l.course_id === selectedCourseId)
      : lectures;
    return base;
  }, [lectures, selectedCourseId]);

  const selectedLecture = useMemo(
    () => lectures.find((l) => l.id === selectedLectureId) || null,
    [lectures, selectedLectureId]
  );

  const loadMeta = useCallback(async () => {
    try {
      const [sRes, cRes] = await Promise.all([
        apiRequest<AiStatus>('/api/ai/status'),
        apiRequest<{ conversations: AiConversation[] }>('/api/ai/conversations'),
      ]);
      setStatus(sRes);
      setConversations(cRes.conversations || []);
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  async function openConversation(convId: string) {
    setActiveConvId(convId);
    setShowHistory(false);
    setError(null);
    setLoadingMsgs(true);
    try {
      const res = await apiRequest<{ conversation: AiConversation; messages: AiMessage[] }>(
        `/api/ai/conversations/${convId}/messages`
      );
      setMessages(res.messages || []);
      if (res.conversation.course_id) setSelectedCourseId(res.conversation.course_id);
      if (res.conversation.lecture_id) setSelectedLectureId(res.conversation.lecture_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load conversation');
    } finally {
      setLoadingMsgs(false);
    }
  }

  function startNewChat() {
    setActiveConvId(null);
    setMessages([]);
    setError(null);
    setShowHistory(false);
  }

  async function handleDeleteConversation(convId: string) {
    try {
      await apiRequest(`/api/ai/conversations/${convId}`, { method: 'DELETE' });
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      if (activeConvId === convId) {
        startNewChat();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete conversation');
    }
  }

  async function sendPrompt(promptText: string, mode: AiMode = 'chat') {
    const clean = promptText.trim();
    if (!clean || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await apiRequest<{
        conversationId: string;
        userMessage: AiMessage;
        message: AiMessage;
        remainingThisHour: number;
      }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: activeConvId,
          prompt: clean,
          mode,
          courseId: selectedCourseId || null,
          lectureId: selectedLectureId || null,
          lang,
        }),
      });
      setActiveConvId(res.conversationId);
      setMessages((prev) => [...prev, res.userMessage, res.message]);
      setDraft('');
      setStatus((prev) => (prev ? { ...prev, remainingThisHour: res.remainingThisHour } : prev));
      void loadMeta();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذّر الاتصال بمساعد NurseHub AI.'
            : 'Unable to reach NurseHub AI.'
      );
    } finally {
      setSending(false);
    }
  }

  const quickActions: Array<{
    mode: AiMode;
    label: string;
    prompt: string;
    icon: typeof Sparkles;
  }> = [
    {
      mode: 'summarize',
      label: isAr ? 'تلخيص المحاضرة' : 'Summarize Lecture',
      prompt: selectedLecture
        ? isAr
          ? `لخّص هذه المحاضرة: ${selectedLecture.title_ar}`
          : `Summarize this lecture: ${selectedLecture.title_en}`
        : isAr
          ? 'قدّم ملخصاً أكاديمياً منظماً لأهم أولويات التمريض الأساسية للامتحان.'
          : 'Provide a structured academic summary of core nursing exam priorities.',
      icon: FileText,
    },
    {
      mode: 'mcqs',
      label: isAr ? 'توليد أسئلة MCQ' : 'Generate MCQs',
      prompt: selectedLecture
        ? isAr
          ? `أنشئ أسئلة اختيار من متعدد من محاضرة: ${selectedLecture.title_ar}`
          : `Generate MCQs from lecture: ${selectedLecture.title_en}`
        : isAr
          ? 'أنشئ 5 أسئلة اختيار من متعدد في التمريض مع الإجابات والتوضيح.'
          : 'Generate 5 university nursing MCQs with answers and rationales.',
      icon: ListChecks,
    },
    {
      mode: 'flashcards',
      label: isAr ? 'بطاقات مراجعة' : 'Flashcards',
      prompt: selectedLecture
        ? isAr
          ? `أنشئ بطاقات مراجعة تعليمية من محاضرة: ${selectedLecture.title_ar}`
          : `Create study flashcards from lecture: ${selectedLecture.title_en}`
        : isAr
          ? 'أنشئ بطاقات مراجعة سريعة لأهم المصطلحات والعلامات الحيوية في التمريض.'
          : 'Create quick study flashcards for essential nursing vital signs and priorities.',
      icon: Layers,
    },
    {
      mode: 'terminology',
      label: isAr ? 'المصطلحات الطبية' : 'Medical Terms',
      prompt: selectedLecture
        ? isAr
          ? `اشرح المصطلحات الطبية الأساسية في محاضرة: ${selectedLecture.title_ar}`
          : `Explain the key medical terms in lecture: ${selectedLecture.title_en}`
        : isAr
          ? 'اشرح أهم المصطلحات التمريضية الأساسية بالعربية والإنكليزية.'
          : 'Explain essential nursing and clinical terms with Arabic meanings.',
      icon: BookOpen,
    },
    {
      mode: 'revision',
      label: isAr ? 'مراجعة امتحان' : 'Exam Prep',
      prompt: selectedLecture
        ? isAr
          ? `أعد ورقة مراجعة للامتحان من محاضرة: ${selectedLecture.title_ar}`
          : `Prepare an exam revision guide from lecture: ${selectedLecture.title_en}`
        : isAr
          ? 'أعد ورقة مراجعة مركزة للامتحان في تخصص التمريض.'
          : 'Prepare a focused nursing exam revision sheet.',
      icon: Sparkles,
    },
  ];

  const isUnavailable = status && (!status.configured || (!status.enabled && user.role !== 'admin' && user.role !== 'super_admin'));

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-4 md:px-6 md:py-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D4AF37]/30 bg-[#0D182C] p-4 md:p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#D4AF37]/40 bg-[#12213B] text-[#D4AF37]">
            <Sparkles className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-[#F8FAFC] md:text-xl">NurseHub AI</h1>
            <p className="text-xs text-[#94A3B8]">
              {isAr
                ? 'المساعد الأكاديمي لكلية التمريض · جامعة كركوك'
                : 'Academic Nursing Study Assistant · University of Kirkuk'}
              {user.stage ? ` · ${isAr ? `المرحلة ${user.stage}` : `Stage ${user.stage}`}` : ''}
              {user.group_code ? ` · ${user.group_code}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {status && status.configured && (
            <span className="font-mono-num text-[11px] text-[#94A3B8]">
              {isAr
                ? `المتبقي: ${status.remainingThisHour}/ساعة`
                : `${status.remainingThisHour}/hr left`}
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="flex h-9 items-center gap-1.5 rounded-xl border border-[#1E3354] bg-[#12213B] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#D4AF37]/50"
          >
            <History className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span className="hidden sm:inline">{isAr ? 'المحادثات' : 'History'}</span>
          </button>
          <button
            type="button"
            onClick={startNewChat}
            className="flex h-9 items-center gap-1.5 rounded-xl bg-[#D4AF37] px-3 text-xs font-semibold text-[#070E1A] hover:bg-[#E2C15A]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isAr ? 'جديد' : 'New'}</span>
          </button>
        </div>
      </div>

      {/* Course & Lecture Context Selector */}
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#1E3354] bg-[#0D182C] p-4 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[#94A3B8]">
            {isAr ? 'المادة الدراسية (اختياري)' : 'Course Context (optional)'}
          </label>
          <select
            value={selectedCourseId}
            onChange={(e) => {
              setSelectedCourseId(e.target.value);
              setSelectedLectureId('');
            }}
            className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC] focus:border-[#D4AF37] focus:outline-none"
          >
            <option value="">{isAr ? 'كل المواد المتاحة' : 'All available courses'}</option>
            {availableCourses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {isAr ? c.name_ar : c.name_en}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[#94A3B8]">
            {isAr ? 'محاضرة PDF / ملخص مرفوع (اختياري)' : 'Uploaded PDF / Summary (optional)'}
          </label>
          <select
            value={selectedLectureId}
            onChange={(e) => setSelectedLectureId(e.target.value)}
            className="h-10 w-full rounded-xl border border-[#1E3354] bg-[#070E1A] px-3 text-xs text-[#F8FAFC] focus:border-[#D4AF37] focus:outline-none"
          >
            <option value="">{isAr ? 'بدون ملف محدد (سؤال عام)' : 'No file selected (general Q&A)'}</option>
            {availableLectures.map((l) => (
              <option key={l.id} value={l.id}>
                [{l.file_type === 'pdf' ? 'PDF' : isAr ? 'ملخص' : 'Summary'}] {isAr ? l.title_ar : l.title_en}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* History Drawer */}
      {showHistory && (
        <div className="rounded-2xl border border-[#1E3354] bg-[#0D182C] p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#F8FAFC]">
              {isAr ? 'سجل جلسات الدراسة' : 'Saved Study Sessions'}
            </h2>
            <button type="button" onClick={() => setShowHistory(false)} className="text-[#94A3B8]">
              <X className="h-4 w-4" />
            </button>
          </div>
          {conversations.length === 0 ? (
            <p className="py-4 text-center text-xs text-[#94A3B8]">
              {isAr ? 'لا توجد محادثات سابقة بعد.' : 'No saved sessions yet.'}
            </p>
          ) : (
            <div className="max-h-56 space-y-1.5 overflow-y-auto">
              {conversations.map((c) => (
                <div
                  key={c.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                    c.id === activeConvId
                      ? 'border-[#D4AF37]/50 bg-[#12213B] text-[#F8FAFC]'
                      : 'border-[#1E3354] bg-[#070E1A] text-[#CBD5E1]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void openConversation(c.id)}
                    className="min-w-0 flex-1 text-start"
                  >
                    <p className="truncate font-medium">{c.title}</p>
                    <p className="font-mono-num text-[10px] text-[#64748B]">
                      {formatRelativeTime(c.updated_at, lang)} · {c.message_count || 0} {isAr ? 'رسائل' : 'msgs'}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteConversation(c.id)}
                    className="p-1 text-[#64748B] hover:text-[#F87171]"
                    title={isAr ? 'حذف' : 'Delete'}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Unavailable Warning */}
      {isUnavailable && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/40 bg-amber-950/30 p-4 text-xs text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            {!status.configured
              ? isAr
                ? 'خدمة NurseHub AI غير مهيأة حالياً على الخادم. يرجى التواصل مع الإدارة لتفعيل الخدمة.'
                : 'NurseHub AI is not configured on the server yet. Please contact the administrator.'
              : isAr
                ? 'تم إيقاف المساعد الذكي مؤقتاً من قبل الإدارة.'
                : 'NurseHub AI is temporarily paused by the administrator.'}
          </div>
        </div>
      )}

      {/* Quick Study Actions */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {quickActions.map((qa) => {
          const Icon = qa.icon;
          return (
            <button
              key={qa.mode}
              type="button"
              disabled={sending || Boolean(isUnavailable)}
              onClick={() => void sendPrompt(qa.prompt, qa.mode)}
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[#1E3354] bg-[#0D182C] px-3 text-xs font-medium text-[#CBD5E1] transition hover:border-[#D4AF37]/50 hover:text-[#D4AF37] disabled:opacity-40"
            >
              <Icon className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{qa.label}</span>
            </button>
          );
        })}
      </div>

      {/* Chat Thread Container */}
      <div className="flex min-h-[50vh] flex-col overflow-hidden rounded-2xl border border-[#1E3354] bg-[#0D182C]">
        <div className="flex-1 space-y-4 overflow-y-auto p-4 md:p-5">
          {loadingMsgs ? (
            <div className="flex items-center justify-center py-12 text-xs text-[#94A3B8]">
              <Loader2 className="me-2 h-4 w-4 animate-spin text-[#D4AF37]" />
              {isAr ? 'جاري تحميل المحادثة...' : 'Loading session...'}
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#D4AF37]/30 bg-[#12213B] text-[#D4AF37]">
                <Bot className="h-7 w-7" />
              </div>
              <h2 className="text-base font-semibold text-[#F8FAFC]">
                {isAr ? 'كيف أساعدك في دراستك اليوم؟' : 'How can I help you study today?'}
              </h2>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#94A3B8]">
                {isAr
                  ? 'اختر محاضرة PDF مرفوعة لتلخيصها أو إنشاء أسئلة MCQ وبطاقات مراجعة، أو اطرح أي سؤال تمريضي بالعربية أو الإنكليزية.'
                  : 'Select an uploaded PDF lecture to summarize or generate MCQs and flashcards, or ask any nursing academic question in Arabic or English.'}
              </p>
            </div>
          ) : (
            messages.map((m) => {
              const isUser = m.role === 'user';
              return (
                <div key={m.id} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[80%] ${
                      isUser
                        ? 'rounded-be-md bg-[#1B3A5C] text-[#F8FAFC]'
                        : 'rounded-bs-md border border-[#1E3354] bg-[#070E1A] text-[#E2E8F0]'
                    }`}
                  >
                    {!isUser && (
                      <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="font-semibold text-[#D4AF37]">NurseHub AI</span>
                        {m.source_mode !== 'general' && m.source_lecture_title && (
                          <span className="text-[#38BDF8]">
                            · {m.source_mode === 'pdf' ? 'PDF' : isAr ? 'ملخص' : 'Summary'}: {m.source_lecture_title}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="whitespace-pre-wrap break-words">{m.content}</div>
                    <div className="mt-1.5 text-end font-mono-num text-[10px] text-[#64748B]">
                      {formatRelativeTime(m.created_at, lang)}
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {sending && (
            <div className="flex justify-start">
              <div className="flex items-center gap-2 rounded-2xl rounded-bs-md border border-[#1E3354] bg-[#070E1A] px-4 py-3 text-xs text-[#94A3B8]">
                <Loader2 className="h-4 w-4 animate-spin text-[#D4AF37]" />
                <span>{isAr ? 'جاري التحليل وصياغة الإجابة...' : 'Analyzing and preparing study response...'}</span>
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {error && (
          <div className="flex items-center justify-between border-t border-rose-500/40 bg-rose-950/40 px-4 py-2 text-xs text-rose-200">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendPrompt(draft, 'chat');
          }}
          className="border-t border-[#1E3354] p-3"
        >
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={sending || Boolean(isUnavailable)}
              placeholder={
                isAr
                  ? 'اكتب سؤالك الأكاديمي بالعربية أو الإنكليزية...'
                  : 'Ask a nursing question in English or Arabic...'
              }
              className="h-11 flex-1 rounded-xl border border-[#1E3354] bg-[#070E1A] px-3.5 text-sm text-[#F8FAFC] placeholder-[#64748B] focus:border-[#D4AF37] focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim() || Boolean(isUnavailable)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#D4AF37] text-[#070E1A] transition hover:bg-[#E2C15A] disabled:opacity-40"
              aria-label={isAr ? 'إرسال' : 'Send'}
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </form>
      </div>

      {/* Educational Disclaimer */}
      <p className="text-center text-[11px] leading-relaxed text-[#64748B]">
        {isAr
          ? 'تنويه أكاديمي: مساعد NurseHub AI مخصص للدراسة الجامعية والمراجعة فقط، ولا يغني عن إشراف التدريسيين أو التقييم السريري الفعلي للمرضى.'
          : 'Academic notice: NurseHub AI is strictly an educational study aid and does not replace faculty instruction or supervised clinical decision-making.'}
      </p>
    </div>
  );
}
