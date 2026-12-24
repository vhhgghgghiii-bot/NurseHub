import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  Calendar,
  ExternalLink,
  FileCheck2,
  Globe,
  Home,
  MessageCircle,
  Shield,
  Sparkles,
  Trophy,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { APP_EMBLEM_IMAGE, NURSING_LOGO_IMAGE, UOK_LOGO_IMAGE, copy, tRole } from './i18n.ts';
import {
  apiRequest,
  fetchProtectedBlobUrl,
  getAuthToken,
  getSavedLanguage,
  saveLanguage,
  setAuthToken,
  setUnauthorizedHandler,
} from './lib/api.ts';
import { OfflineIndicator, PWAInstallButton } from './hooks/usePWAInstall.tsx';
import { WelcomeIntro } from './components/WelcomeIntro.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { PendingGate } from './components/PendingGate.tsx';
import { HomeView } from './components/HomeView.tsx';
import { CoursesView } from './components/CoursesView.tsx';
import { TimetableView } from './components/TimetableView.tsx';
import { QuizzesView } from './components/QuizzesView.tsx';
import { DiscussionsView } from './components/DiscussionsView.tsx';
import { CompetitionsView } from './components/CompetitionsView.tsx';
import { StudentsView } from './components/StudentsView.tsx';
import { NotificationsView } from './components/NotificationsView.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { NotificationsDrawer } from './components/NotificationsDrawer.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { NurseHubAIView } from './components/NurseHubAIView.tsx';
import type {
  Announcement,
  AppTab,
  Course,
  DmMessage,
  Language,
  LectureItem,
  NotificationItem,
  QuizSummary,
  TimetableEntry,
  TimetableImage,
  User,
} from './types.ts';

export default function App() {
  const [lang, setLang] = useState<Language>(() => getSavedLanguage() || 'en');
  const [user, setUser] = useState<User | null>(null);
  const [restoringSession, setRestoringSession] = useState(true);
  const [showWelcome, setShowWelcome] = useState(true);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [notifOpen, setNotifOpen] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);

  // Domain data loaded from the server
  const [courses, setCourses] = useState<Course[]>([]);
  const [lectures, setLectures] = useState<LectureItem[]>([]);
  const [timetable, setTimetable] = useState<TimetableEntry[]>([]);
  const [timetableImages, setTimetableImages] = useState<TimetableImage[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [toastNotification, setToastNotification] = useState<NotificationItem | null>(null);
  const [incomingDm, setIncomingDm] = useState<{ conversationId: string; message: DmMessage } | null>(null);
  const [openConvId, setOpenConvId] = useState<string | null>(null);

  // Summary / PDF viewer modal
  const [openSummary, setOpenSummary] = useState<LectureItem | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{ title: string; url: string } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);

  // Sync HTML dir & lang and persist UI language preference ONLY (never auth tokens)
  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
    saveLanguage(lang);
  }, [lang]);

  // Global 401 handler — cleanly returns to login if session was revoked on another device
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setUser(null);
      setUnreadMessages(0);
      setActiveTab('home');
      setShowWelcome(false);
      setSessionExpiredNotice(true);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // Restore persistent HttpOnly session automatically on app load / reopen
  useEffect(() => {
    apiRequest<{ user: User }>('/api/auth/me')
      .then((res) => {
        if (res.user) {
          setUser(res.user);
          if (!getSavedLanguage() && res.user.language) {
            setLang(res.user.language);
          }
        }
      })
      .catch(() => {
        // Not signed in yet
      })
      .finally(() => {
        setRestoringSession(false);
      });
  }, []);

  const toggleLang = useCallback(() => {
    setLang((prev) => (prev === 'en' ? 'ar' : 'en'));
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [cRes, lRes, tRes, aRes, qRes, nRes, convRes] = await Promise.all([
        apiRequest<{ courses: Course[] }>('/api/courses'),
        apiRequest<{ lectures: LectureItem[] }>('/api/lectures'),
        apiRequest<{ entries: TimetableEntry[]; images: TimetableImage[] }>('/api/timetable'),
        apiRequest<{ announcements: Announcement[] }>('/api/announcements'),
        apiRequest<{ quizzes: QuizSummary[] }>('/api/quizzes'),
        apiRequest<{ notifications: NotificationItem[] }>('/api/notifications'),
        apiRequest<{ totalUnread: number }>('/api/conversations'),
      ]);
      setCourses(cRes.courses);
      setLectures(lRes.lectures);
      setTimetable(tRes.entries);
      setTimetableImages(tRes.images);
      setAnnouncements(aRes.announcements);
      setQuizzes(qRes.quizzes);
      setNotifications(nRes.notifications);
      setUnreadMessages(convRes.totalUnread || 0);
    } catch {
      // Pending users receive 403 on workspace endpoints — handled by PendingGate
    }
  }, []);

  // Connect real-time WebSocket (cookie-authenticated automatically + Bearer fallback)
  useEffect(() => {
    const isApproved =
      user && ((user.role !== 'student' && user.role !== 'class_rep') || user.status === 'approved');
    if (!user || !isApproved) {
      wsRef.current?.close();
      wsRef.current = null;
      return;
    }

    let closedByCleanup = false;
    let reconnectTimer: number | null = null;
    let toastTimer: number | null = null;

    const connect = () => {
      if (closedByCleanup) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        const token = getAuthToken();
        if (token) {
          ws.send(JSON.stringify({ type: 'auth', token }));
        }
      };

      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(String(ev.data)) as {
            type?: string;
            conversationId?: string;
            message?: DmMessage;
            notification?: NotificationItem;
          };
          if (data.type === 'conv:message' && data.conversationId && data.message) {
            setIncomingDm({ conversationId: data.conversationId, message: data.message });
            if (data.message.sender_id !== user.id) {
              setUnreadMessages((prev) => prev + 1);
            }
          }
          if (data.type === 'notification:new' && data.notification) {
            const incoming = data.notification;
            setNotifications((prev) => {
              if (prev.some((n) => n.id === incoming.id)) return prev;
              return [incoming, ...prev].slice(0, 50);
            });
            setToastNotification(incoming);
            if (toastTimer) window.clearTimeout(toastTimer);
            toastTimer = window.setTimeout(() => setToastNotification(null), 5000);
          }
        } catch {
          // Ignore invalid WS payloads
        }
      };

      ws.onclose = () => {
        if (!closedByCleanup) {
          reconnectTimer = window.setTimeout(connect, 3000);
        }
      };
    };

    connect();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (toastTimer) window.clearTimeout(toastTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [user?.id, user?.status, user?.role]);

  useEffect(() => {
    const isApproved =
      user && ((user.role !== 'student' && user.role !== 'class_rep') || user.status === 'approved');
    if (isApproved) {
      void loadWorkspaceData();
    }
  }, [user?.id, user?.status, user?.role, loadWorkspaceData]);

  async function handleRefreshStatus() {
    setRefreshingStatus(true);
    try {
      const res = await apiRequest<{ user: User }>('/api/auth/me');
      setUser(res.user);
    } finally {
      setRefreshingStatus(false);
    }
  }

  async function handleSignOut() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    }
    setAuthToken(null);
    wsRef.current?.close();
    setUser(null);
    setUnreadMessages(0);
    setActiveTab('home');
    setShowWelcome(false);
  }

  async function handleOpenLecture(lec: LectureItem) {
    if (lec.file_type === 'summary' && !lec.has_local_file) {
      setOpenSummary(lec);
      return;
    }
    if (lec.has_local_file) {
      try {
        const blobUrl = await fetchProtectedBlobUrl(`/api/files/${lec.id}/download`);
        setPdfPreview({ title: lang === 'ar' ? lec.title_ar : lec.title_en, url: blobUrl });
      } catch {
        setOpenSummary(lec);
      }
      return;
    }
    if (lec.external_url) {
      setOpenSummary(lec);
    }
  }

  async function handleMarkRead(id: string) {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
    await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' }).catch(() => {});
  }

  async function handleMarkAllRead() {
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    await apiRequest('/api/notifications/read-all', { method: 'POST' }).catch(() => {});
  }

  function handleStartDirectChat(conversationId: string) {
    setOpenConvId(conversationId);
    setActiveTab('discussions');
  }

  // Brief Navy splash while checking persistent session
  if (restoringSession) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-[#070E1A] text-slate-100">
        <div className="flex items-center gap-3">
          <div className="h-14 w-14 overflow-hidden rounded-full border border-[#D4AF37]/65 bg-white/95 p-1">
            <img src={UOK_LOGO_IMAGE} alt="University of Kirkuk" className="h-full w-full object-contain" />
          </div>
          <div className="h-8 w-px bg-[#D4AF37]/40" />
          <div className="h-14 w-14 overflow-hidden rounded-full border border-[#D4AF37]/65 bg-white/95 p-1">
            <img src={NURSING_LOGO_IMAGE} alt="College of Nursing" className="h-full w-full object-contain" />
          </div>
        </div>
        <p className="mt-4 text-sm font-bold text-[#D4AF37]">NurseHub</p>
        <p className="mt-0.5 text-xs text-slate-400">
          {lang === 'ar' ? 'كلية التمريض · جامعة كركوك' : 'College of Nursing · University of Kirkuk'}
        </p>
      </div>
    );
  }

  // Unauthenticated view: finish WelcomeIntro completely BEFORE showing AuthScreen
  if (!user) {
    if (showWelcome) {
      return (
        <>
          <WelcomeIntro lang={lang} onComplete={() => setShowWelcome(false)} />
          <OfflineIndicator lang={lang} />
        </>
      );
    }
    return (
      <>
        <AuthScreen
          lang={lang}
          onToggleLang={toggleLang}
          sessionExpiredNotice={sessionExpiredNotice}
          onAuthenticated={(authedUser) => {
            setSessionExpiredNotice(false);
            setUser(authedUser);
            if (!getSavedLanguage() && authedUser.language) {
              setLang(authedUser.language);
            }
            const nextTab =
              authedUser.role === 'admin' || authedUser.role === 'super_admin' ? 'admin' : 'home';
            setActiveTab(nextTab);
          }}
        />
        <OfflineIndicator lang={lang} />
      </>
    );
  }

  // Pending / rejected / suspended gate for students & class reps
  if ((user.role === 'student' || user.role === 'class_rep') && user.status !== 'approved') {
    return (
      <>
        <PendingGate
          user={user}
          lang={lang}
          refreshing={refreshingStatus}
          onRefresh={handleRefreshStatus}
          onSignOut={handleSignOut}
        />
        <OfflineIndicator lang={lang} />
      </>
    );
  }

  const t = copy[lang];
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  const unreadNotifCount = notifications.filter((n) => !n.is_read).length;

  // Fixed 6-item Facebook-inspired bottom navigation bar (matches attached reference)
  const mobileNavItems: Array<{
    id: AppTab;
    label: string;
    icon: typeof Home;
    badge?: number;
  }> = [
    { id: 'home', label: t.navHome, icon: Home },
    { id: 'discussions', label: t.navDiscussions, icon: MessageCircle, badge: unreadMessages },
    { id: 'competitions', label: t.navCompetitions, icon: Trophy },
    { id: 'students', label: t.navStudents, icon: Users },
    { id: 'notifications', label: t.navNotifications, icon: Bell, badge: unreadNotifCount },
    { id: 'profile', label: t.navProfile, icon: UserIcon },
  ];

  const desktopNavItems: Array<{ id: AppTab; label: string; icon: typeof Home; badge?: number }> = [
    { id: 'home', label: t.navHome, icon: Home },
    { id: 'discussions', label: t.navDiscussions, icon: MessageCircle, badge: unreadMessages },
    { id: 'competitions', label: t.navCompetitions, icon: Trophy },
    { id: 'students', label: t.navStudents, icon: Users },
    { id: 'notifications', label: t.navNotifications, icon: Bell, badge: unreadNotifCount },
    { id: 'courses', label: t.navCourses, icon: BookOpen },
    { id: 'timetable', label: t.navTimetable, icon: Calendar },
    { id: 'quizzes', label: t.navQuizzes, icon: FileCheck2 },
    { id: 'ai', label: 'NurseHub AI', icon: Sparkles },
    ...(isAdmin ? [{ id: 'admin' as AppTab, label: t.navAdmin, icon: Shield }] : []),
    { id: 'profile', label: t.navProfile, icon: UserIcon },
  ];

  return (
    <div className="min-h-dvh bg-[#070E1A] text-slate-100 lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-e lg:border-slate-800/80 lg:bg-[#091222]">
        <div className="flex items-center gap-3 border-b border-slate-800/70 px-6 py-5">
          <img
            src={APP_EMBLEM_IMAGE}
            alt="StudyHub"
            referrerPolicy="no-referrer"
            className="h-9 w-9 rounded-xl border border-[#D4AF37]/30 object-cover"
          />
          <div className="min-w-0">
            <span className="block truncate text-lg font-bold tracking-tight text-white">{t.brand}</span>
            <span className="block truncate text-[10px] text-[#D4AF37]">{t.college}</span>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {desktopNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl px-3.5 text-sm font-medium whitespace-nowrap transition-colors ${
                  active ? 'bg-[#12213B] text-[#D4AF37]' : 'text-slate-300 hover:bg-[#0D182C] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.badge && item.badge > 0 ? (
                  <span className="font-mono-num rounded-full bg-[#38BDF8] px-1.5 py-0.5 text-[10px] font-bold text-[#070E1A]">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-slate-800/70 p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#D4AF37]/30 bg-[#12213B] text-xs font-bold text-[#D4AF37]">
              {user.avatar_url ? (
                <img src={user.avatar_url} alt={user.full_name} className="h-full w-full object-cover" />
              ) : (
                user.full_name.slice(0, 1).toUpperCase()
              )}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">{user.full_name}</p>
              <p className="truncate text-xs text-slate-400">
                {tRole(user.role, lang)}
                {!isAdmin && user.stage ? ` · S${user.stage} ${user.group_code || ''}` : ''}
              </p>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            {t.college} · {t.university}
          </p>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
        {/* Compact Top Bar */}
        <header className="sticky top-0 z-30 flex h-[54px] items-center justify-between gap-3 border-b border-slate-800/80 bg-[#070E1A]/90 px-4 pt-safe backdrop-blur-md lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <img
              src={APP_EMBLEM_IMAGE}
              alt="StudyHub"
              referrerPolicy="no-referrer"
              className="h-7 w-7 rounded-lg border border-[#D4AF37]/30 object-cover lg:hidden"
            />
            <span className="truncate text-base font-bold tracking-tight text-white lg:text-lg">
              {t.brand}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('ai')}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap ${
                activeTab === 'ai'
                  ? 'border-[#D4AF37]/70 bg-[#12213B] text-[#D4AF37]'
                  : 'border-[#D4AF37]/35 bg-[#0D182C] text-[#D4AF37] hover:bg-[#12213B]'
              }`}
              aria-label="NurseHub AI"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>AI</span>
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold lg:hidden ${
                  activeTab === 'admin'
                    ? 'border-[#D4AF37]/60 bg-[#12213B] text-[#D4AF37]'
                    : 'border-slate-800 bg-[#0D182C] text-slate-200'
                }`}
                aria-label={t.navAdmin}
              >
                <Shield className="h-3.5 w-3.5 text-[#D4AF37]" />
                <span>{t.navAdmin}</span>
              </button>
            )}
            <div className="hidden sm:block">
              <PWAInstallButton lang={lang} />
            </div>
            <button
              type="button"
              onClick={toggleLang}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0D182C] px-2.5 text-xs font-medium text-slate-200 whitespace-nowrap hover:bg-[#12213B]"
            >
              <Globe className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{lang === 'en' ? 'AR' : 'EN'}</span>
            </button>
            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              className="relative hidden h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-[#0D182C] text-slate-200 hover:bg-[#12213B] lg:flex"
              aria-label={t.notifications}
            >
              <Bell className="h-4 w-4" />
              {unreadNotifCount > 0 && (
                <span className="font-mono-num absolute top-1 end-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#38BDF8] px-1 text-[10px] font-bold text-[#070E1A]">
                  {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Body — generous bottom padding so 6-item bottom nav never overlaps */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-0 pt-2 pb-28 lg:px-6 lg:pt-5 lg:pb-10">
          {activeTab === 'home' && (
            <div className="px-4 lg:px-0">
              <HomeView
                user={user}
                lang={lang}
                lectures={lectures}
                announcements={announcements}
                timetable={timetable}
                quizzes={quizzes}
                onNavigate={setActiveTab}
                onOpenLecture={handleOpenLecture}
              />
            </div>
          )}
          {activeTab === 'discussions' && (
            <DiscussionsView
              user={user}
              lang={lang}
              initialConversationId={openConvId}
              onClearInitial={() => setOpenConvId(null)}
              incomingMessage={incomingDm}
              onUnreadChange={setUnreadMessages}
            />
          )}
          {activeTab === 'competitions' && (
            <CompetitionsView user={user} lang={lang} courses={courses} onNavigateTab={setActiveTab} />
          )}
          {activeTab === 'ai' && (
            <NurseHubAIView user={user} lang={lang} courses={courses} lectures={lectures} />
          )}
          {activeTab === 'students' && (
            <StudentsView user={user} lang={lang} onStartDirectChat={handleStartDirectChat} />
          )}
          {activeTab === 'notifications' && (
            <NotificationsView
              lang={lang}
              notifications={notifications}
              onMarkRead={handleMarkRead}
              onMarkAllRead={handleMarkAllRead}
            />
          )}
          {activeTab === 'courses' && (
            <div className="px-4 lg:px-0">
              <CoursesView
                user={user}
                lang={lang}
                courses={courses}
                lectures={lectures}
                onOpenLecture={handleOpenLecture}
              />
            </div>
          )}
          {activeTab === 'timetable' && (
            <div className="px-4 lg:px-0">
              <TimetableView
                user={user}
                lang={lang}
                entries={timetable}
                images={timetableImages}
              />
            </div>
          )}
          {activeTab === 'quizzes' && (
            <div className="px-4 lg:px-0">
              <QuizzesView
                user={user}
                lang={lang}
                quizzes={quizzes}
                onRefreshQuizzes={() => void loadWorkspaceData()}
              />
            </div>
          )}
          {activeTab === 'admin' && isAdmin && (
            <div className="px-4 lg:px-0">
              <AdminDashboard
                user={user}
                lang={lang}
                courses={courses}
                lectures={lectures}
                timetable={timetable}
                timetableImages={timetableImages}
                announcements={announcements}
                quizzes={quizzes}
                onRefreshAll={() => void loadWorkspaceData()}
              />
            </div>
          )}
          {activeTab === 'profile' && (
            <ProfileView
              user={user}
              lang={lang}
              onUserUpdated={setUser}
              onLanguageChange={(next) => setLang(next)}
              onSignOut={handleSignOut}
            />
          )}
        </main>
      </div>

      {/* Fixed 6-Item Facebook-Inspired Bottom Navigation Bar (iPhone safe-area aware) */}
      <nav
        aria-label="Primary"
        className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-6 items-center border-t border-[#1E3354] bg-[#091222]/96 px-1 pt-1.5 backdrop-blur-md pb-safe lg:hidden"
      >
        {mobileNavItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`relative flex h-14 flex-col items-center justify-center gap-0.5 rounded-xl transition-colors ${
                active ? 'text-[#38BDF8]' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              {active && (
                <span className="absolute top-0 h-0.5 w-8 rounded-full bg-[#D4AF37]" />
              )}
              <span className="relative">
                <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.4 : 1.9} />
                {item.badge && item.badge > 0 ? (
                  <span className="font-mono-num absolute -top-1.5 -end-2.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#D4AF37] px-1 text-[9px] font-bold text-[#070E1A]">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                ) : null}
              </span>
              <span className="max-w-[58px] truncate text-[10px] font-medium">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Desktop Notifications Drawer */}
      <NotificationsDrawer
        open={notifOpen}
        lang={lang}
        notifications={notifications}
        onClose={() => setNotifOpen(false)}
        onMarkRead={handleMarkRead}
        onMarkAllRead={handleMarkAllRead}
      />

      {/* Study Summary / External Link Modal */}
      {openSummary && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/75 p-4 backdrop-blur-sm sm:items-center"
          onClick={() => setOpenSummary(null)}
        >
          <div
            className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-700/70 bg-[#0D182C] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs text-slate-400">
                  {openSummary.course_code} ·{' '}
                  {openSummary.group_code === 'ALL' ? t.allGroups : `${t.group} ${openSummary.group_code}`}
                </p>
                <h3 className="mt-1 text-lg font-bold text-white">
                  {lang === 'ar' ? openSummary.title_ar : openSummary.title_en}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOpenSummary(null)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {(openSummary.summary_text_en || openSummary.summary_text_ar) && (
              <div className="mt-5 whitespace-pre-wrap border-t border-slate-800 pt-4 text-sm leading-relaxed text-slate-200">
                {lang === 'ar' ? openSummary.summary_text_ar : openSummary.summary_text_en}
              </div>
            )}
            {openSummary.external_url && (
              <a
                href={openSummary.external_url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-6 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-400"
              >
                <ExternalLink className="h-4 w-4" />
                <span>{t.openLink}</span>
              </a>
            )}
          </div>
        </div>
      )}

      {/* Protected PDF Viewer Modal */}
      {pdfPreview && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-slate-950/92 p-4 backdrop-blur-sm"
          onClick={() => {
            URL.revokeObjectURL(pdfPreview.url);
            setPdfPreview(null);
          }}
        >
          <div
            className="mx-auto flex h-full w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#0D182C]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-slate-800 px-5 py-3">
              <p className="truncate text-sm font-semibold text-white">{pdfPreview.title}</p>
              <div className="flex items-center gap-2">
                <a
                  href={pdfPreview.url}
                  download={`${pdfPreview.title}.pdf`}
                  className="inline-flex min-h-[36px] items-center rounded-lg bg-sky-500 px-3 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                >
                  {lang === 'ar' ? 'تنزيل' : 'Download'}
                </a>
                <button
                  type="button"
                  onClick={() => {
                    URL.revokeObjectURL(pdfPreview.url);
                    setPdfPreview(null);
                  }}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <iframe src={pdfPreview.url} title={pdfPreview.title} className="h-full w-full flex-1 bg-slate-900" />
          </div>
        </div>
      )}

      {/* Live Real-Time Notification Toast */}
      {toastNotification && (
        <div className="pointer-events-none fixed top-[66px] start-4 end-4 z-50 flex justify-center sm:start-auto sm:end-6 sm:w-96">
          <div className="pointer-events-auto flex w-full items-start gap-3 rounded-2xl border border-[#38BDF8]/35 bg-[#0D182C]/95 p-4 shadow-2xl backdrop-blur-md">
            <button
              type="button"
              onClick={() => {
                setToastNotification(null);
                setActiveTab('notifications');
              }}
              className="flex min-w-0 flex-1 items-start gap-3 text-start"
            >
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#38BDF8]/15 text-[#38BDF8]">
                <Bell className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-white">
                  {lang === 'ar' ? toastNotification.title_ar : toastNotification.title_en}
                </p>
                <p className="mt-0.5 line-clamp-2 text-xs text-slate-300">
                  {lang === 'ar' ? toastNotification.body_ar : toastNotification.body_en}
                </p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setToastNotification(null)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label={t.close}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <OfflineIndicator lang={lang} />
    </div>
  );
}
