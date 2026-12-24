export type Language = 'en' | 'ar';
export type UserRole = 'student' | 'class_rep' | 'admin' | 'super_admin';
export type UserStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
export type GroupCode = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2' | 'D1' | 'D2';
export type StudyShift = 'morning' | 'evening';
export type DayOfWeek = 'sun' | 'mon' | 'tue' | 'wed' | 'thu';

export type AdminPermission =
  | 'manage_students'
  | 'manage_courses'
  | 'manage_files'
  | 'manage_timetable'
  | 'manage_announcements'
  | 'access_admin_chat'
  | 'manage_grades'
  | 'manage_competitions'
  | 'moderate_chats';

export const ALL_GROUPS: GroupCode[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2'];
export const ALL_STAGES = [1, 2, 3, 4] as const;
export const ALL_SEMESTERS = [1, 2] as const;
export const ALL_DAYS: DayOfWeek[] = ['sun', 'mon', 'tue', 'wed', 'thu'];
export const ALL_ADMIN_PERMISSIONS: AdminPermission[] = [
  'manage_students',
  'manage_courses',
  'manage_files',
  'manage_timetable',
  'manage_announcements',
  'access_admin_chat',
  'manage_grades',
  'manage_competitions',
  'moderate_chats',
];

export interface User {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  permissions: AdminPermission[];
  stage: number | null;
  group_code: GroupCode | null;
  section: string | null;
  study_shift: StudyShift;
  academic_year: string;
  status: UserStatus;
  student_id_code: string | null;
  avatar_url: string | null;
  bio: string;
  language: Language;
  email_verified: boolean;
  auth_provider: 'password' | 'google';
  rep_stage: number | null;
  rep_section: string | null;
  rep_shift: StudyShift | null;
  created_at: string;
}

export interface Course {
  id: string;
  stage: number;
  semester: number;
  code: string;
  name_en: string;
  name_ar: string;
  instructor: string;
  credits: number;
  description_en: string;
  description_ar: string;
  created_at: string;
}

export interface LectureItem {
  id: string;
  course_id: string;
  stage: number;
  semester: number;
  group_code: GroupCode | 'ALL';
  title_en: string;
  title_ar: string;
  file_type: 'pdf' | 'summary';
  summary_text_en: string;
  summary_text_ar: string;
  external_url: string | null;
  original_filename: string | null;
  file_size: number;
  has_local_file: number;
  course_code: string;
  course_name_en: string;
  course_name_ar: string;
  created_at: string;
}

export interface TimetableEntry {
  id: string;
  stage: number;
  semester: number;
  group_code: GroupCode | 'ALL';
  day_of_week: DayOfWeek;
  start_time: string;
  end_time: string;
  subject_name_en: string;
  subject_name_ar: string;
  room: string;
  instructor: string;
  created_at: string;
}

export interface TimetableImage {
  id: string;
  stage: number;
  semester: number;
  group_code: GroupCode | 'ALL';
  title_en: string;
  title_ar: string;
  created_at: string;
}

export interface QuizSummary {
  id: string;
  course_id: string;
  stage: number;
  semester: number;
  title_en: string;
  title_ar: string;
  description_en: string;
  description_ar: string;
  time_limit_min: number;
  course_code: string;
  course_name_en: string;
  course_name_ar: string;
  question_count: number;
  best_score: number | null;
  attempt_count: number;
  created_at: string;
}

export interface QuizQuestion {
  id: string;
  question_en: string;
  question_ar: string;
  options_en: string[];
  options_ar: string[];
}

export interface QuizResult {
  attemptId: string;
  score: number;
  total: number;
  review: Array<{
    questionId: string;
    chosenIndex: number;
    correctIndex: number;
    isCorrect: boolean;
    explanation_en: string;
    explanation_ar: string;
  }>;
}

export interface ChatMessage {
  id: string;
  room_id: string;
  sender_id: string;
  sender_name: string;
  sender_role: UserRole;
  sender_group: GroupCode | null;
  sender_avatar: string | null;
  content: string;
  created_at: string;
}

export interface Announcement {
  id: string;
  title_en: string;
  title_ar: string;
  body_en: string;
  body_ar: string;
  target_stage: number | null;
  target_group: GroupCode | null;
  priority: 'normal' | 'important';
  created_at: string;
}

export interface NotificationItem {
  id: string;
  type: 'lecture' | 'message' | 'announcement' | 'timetable' | 'approval';
  title_en: string;
  title_ar: string;
  body_en: string;
  body_ar: string;
  created_at: string;
  is_read: number;
}

export interface AdminOverview {
  pendingStudents: number;
  approvedStudents: number;
  totalCourses: number;
  totalLectures: number;
  totalSummaries: number;
  totalQuizzes: number;
  totalAdmins: number;
}

// ---- StudyHub Expansion Types ----

export interface ConversationLastMessage {
  id: string;
  content: string;
  attachment_original_name: string | null;
  created_at: string;
  is_deleted: number;
  sender_name: string;
}

export interface ConversationSummary {
  id: string;
  type: 'direct' | 'group';
  title_en: string;
  title_ar: string;
  group_kind: 'stage' | 'section' | 'shift' | 'subject' | 'admin' | null;
  stage: number | null;
  section: string | null;
  group_code?: string | null;
  study_shift: StudyShift | null;
  course_id: string | null;
  updated_at: string;
  last_read_at?: string | null;
  member_role?: string;
  member_count?: number;
  peer_id?: string | null;
  peer_name?: string | null;
  peer_role?: UserRole | null;
  peer_avatar?: string | null;
  peer_stage?: number | null;
  peer_group?: GroupCode | null;
  peer_shift?: StudyShift | null;
  is_blocked?: boolean;
  last_message: ConversationLastMessage | null;
  unread_count: number;
}

export interface DmMessage {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_name: string;
  sender_role: UserRole;
  sender_group: GroupCode | null;
  sender_avatar: string | null;
  content: string;
  attachment_original_name: string | null;
  attachment_mime: string | null;
  attachment_size: number;
  is_deleted: number;
  created_at: string;
  read_by_peer?: boolean;
}

export interface ConversationMember {
  id: string;
  full_name: string;
  role: UserRole;
  stage: number | null;
  group_code: GroupCode | null;
  section: string | null;
  study_shift: StudyShift;
  avatar_url: string | null;
  member_role?: string;
}

export interface DirectoryEntry {
  id: string;
  full_name: string;
  role: UserRole;
  stage: number | null;
  group_code: GroupCode | null;
  section: string | null;
  study_shift: StudyShift;
  academic_year: string;
  avatar_url: string | null;
  bio: string;
  total_points: number;
  badge_count: number;
  is_blocked: boolean;
}

export type CompetitionCategory = 'lecture' | 'quiz' | 'skill' | 'creativity' | 'academic';

export interface Competition {
  id: string;
  title_en: string;
  title_ar: string;
  description_en: string;
  description_ar: string;
  category: CompetitionCategory;
  course_id: string | null;
  course_code: string | null;
  course_name_en: string | null;
  course_name_ar: string | null;
  stage: number | null;
  points: number;
  badge_title_en: string;
  badge_title_ar: string;
  verification_mode: 'quiz' | 'admin_verify';
  linked_quiz_id: string | null;
  min_quiz_score: number;
  deadline_at: string | null;
  status: 'active' | 'closed';
  verified_count: number;
  first_winner_name: string | null;
  first_winner_at: string | null;
  my_status: 'pending_verification' | 'verified' | 'rejected' | null;
  my_points: number | null;
  my_is_first: number | null;
  created_at: string;
}

export interface CompetitionSubmission {
  id: string;
  competition_id: string;
  competition_title_en: string;
  competition_title_ar: string;
  points: number;
  user_id: string;
  student_name: string;
  student_stage: number | null;
  student_group: GroupCode | null;
  evidence_note: string;
  status: 'pending_verification' | 'verified' | 'rejected';
  reviewer_note: string;
  is_first: number;
  awarded_points: number;
  submitted_at: string;
  verified_at: string | null;
}

export interface LeaderboardEntry {
  user_id: string;
  full_name: string;
  role: UserRole;
  stage: number | null;
  group_code: GroupCode | null;
  avatar_url: string | null;
  points: number;
  badges: number;
  first_wins: number;
}

export interface Achievement {
  id: string;
  competition_id: string | null;
  title_en: string;
  title_ar: string;
  category: CompetitionCategory;
  points: number;
  is_first: number;
  awarded_at: string;
}

export interface GradeRecord {
  id: string;
  student_id: string;
  student_name?: string;
  course_id: string;
  course_code: string;
  course_name_en: string;
  course_name_ar: string;
  assessment_title: string;
  assessment_type: 'midterm' | 'final' | 'quiz' | 'practical' | 'assignment';
  score: number;
  max_score: number;
  assessment_date: string;
  notes: string;
  recorder_name: string | null;
  created_at: string;
}

export interface AttendanceRecord {
  id: string;
  student_id: string;
  student_name?: string;
  course_id: string;
  course_code: string;
  course_name_en: string;
  course_name_ar: string;
  lecture_date: string;
  session_type: 'lecture' | 'practical' | 'lab';
  status: 'present' | 'absent' | 'late' | 'excused';
  notes: string;
  recorder_name: string | null;
  created_at: string;
}

export interface AttendanceStats {
  total: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  rate: number | null;
}

export interface QuizAttemptSummary {
  id: string;
  score: number;
  total: number;
  created_at: string;
  title_en: string;
  title_ar: string;
}

export interface RadarSnapshot {
  performance: number;
  potential: number;
  contribution: number;
  creativity: number;
  skills: number;
}

export interface RadarData {
  hasData: boolean;
  current: RadarSnapshot;
  previous: RadarSnapshot;
  counts: {
    grades: number;
    quizzes: number;
    attendance: number;
    groupMessages: number;
    achievements: number;
  };
  formulas: Record<keyof RadarSnapshot, { en: string; ar: string }>;
}

export interface UserSessionItem {
  id: string;
  device_label: string;
  ip_masked: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  is_current: boolean;
}

export interface LoginActivityItem {
  id: string;
  event_type: string;
  device_label: string;
  ip_masked: string;
  success: number;
  created_at: string;
}

export interface ContentReport {
  id: string;
  reporter_id: string;
  reporter_name: string;
  target_type: 'message' | 'user';
  target_id: string;
  reason: string;
  status: 'open' | 'reviewed' | 'resolved' | 'dismissed';
  admin_note: string;
  created_at: string;
}

export interface AuditLogItem {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  created_at: string;
}

export interface ClassAchievement {
  id: string;
  title_en: string;
  title_ar: string;
  description_en: string;
  description_ar: string;
  course_id: string | null;
  course_code?: string | null;
  course_name_en?: string | null;
  course_name_ar?: string | null;
  lecture_number: number | null;
  stage: number;
  section: string | null;
  group_code: GroupCode | null;
  study_shift: StudyShift | null;
  min_points: number;
  max_points: number;
  created_by: string;
  creator_name?: string | null;
  award_count?: number;
  my_points?: number | null;
  my_awarded_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AchievementAward {
  id: string;
  achievement_id: string;
  student_id: string;
  student_name: string;
  student_group: GroupCode | null;
  student_section: string | null;
  student_shift: StudyShift | null;
  student_avatar: string | null;
  points_awarded: number;
  note: string;
  awarded_by_name: string | null;
  awarded_at: string;
}

export interface ScopedLeaderboardEntry {
  id: string;
  rank: number;
  full_name: string;
  avatar_url: string | null;
  stage: number | null;
  group_code: GroupCode | null;
  section: string | null;
  study_shift: StudyShift | null;
  total_points: number;
  badge_count: number;
  first_count: number;
}

export interface AiStatus {
  configured: boolean;
  enabled: boolean;
  maxMessagesPerHour: number;
  usedThisHour: number;
  remainingThisHour: number;
}

export interface AiConversation {
  id: string;
  title: string;
  course_id: string | null;
  lecture_id: string | null;
  message_count?: number;
  created_at: string;
  updated_at: string;
}

export interface AiMessage {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant';
  content: string;
  source_mode: 'general' | 'pdf' | 'summary';
  source_lecture_title: string | null;
  created_at: string;
}

export type AppTab =
  | 'home'
  | 'discussions'
  | 'competitions'
  | 'students'
  | 'notifications'
  | 'profile'
  | 'courses'
  | 'timetable'
  | 'quizzes'
  | 'ai'
  | 'admin';
