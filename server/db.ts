import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
export const LECTURES_DIR = path.join(UPLOADS_DIR, 'lectures');
export const TIMETABLES_DIR = path.join(UPLOADS_DIR, 'timetables');
export const AVATARS_DIR = path.join(UPLOADS_DIR, 'avatars');
export const CHAT_FILES_DIR = path.join(UPLOADS_DIR, 'chat');

for (const dir of [DATA_DIR, UPLOADS_DIR, LECTURES_DIR, TIMETABLES_DIR, AVATARS_DIR, CHAT_FILES_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'nursehub.sqlite');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export const STAGES = [1, 2, 3, 4] as const;
export const SEMESTERS = [1, 2] as const;
export const GROUPS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2'] as const;
export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu'] as const;

export const ADMIN_PERMISSIONS = [
  'manage_students',
  'manage_courses',
  'manage_files',
  'manage_timetable',
  'manage_announcements',
  'access_admin_chat',
  'manage_grades',
  'manage_competitions',
  'moderate_chats',
] as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];
export type UserRole = 'student' | 'class_rep' | 'admin' | 'super_admin';
export type UserStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('student', 'admin', 'super_admin')) DEFAULT 'student',
      permissions_json TEXT NOT NULL DEFAULT '[]',
      stage INTEGER CHECK (stage IN (1, 2, 3, 4)),
      group_code TEXT CHECK (group_code IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2')),
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')) DEFAULT 'pending',
      student_id_code TEXT,
      avatar_url TEXT,
      language TEXT NOT NULL CHECK (language IN ('en', 'ar')) DEFAULT 'en',
      approved_by TEXT,
      approved_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY,
      stage INTEGER NOT NULL CHECK (stage IN (1, 2, 3, 4)),
      semester INTEGER NOT NULL CHECK (semester IN (1, 2)),
      code TEXT NOT NULL,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      instructor TEXT NOT NULL DEFAULT '',
      credits INTEGER NOT NULL DEFAULT 2,
      description_en TEXT NOT NULL DEFAULT '',
      description_ar TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lectures (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL,
      stage INTEGER NOT NULL CHECK (stage IN (1, 2, 3, 4)),
      semester INTEGER NOT NULL CHECK (semester IN (1, 2)),
      group_code TEXT NOT NULL CHECK (group_code IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'ALL')),
      title_en TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      file_type TEXT NOT NULL CHECK (file_type IN ('pdf', 'summary')) DEFAULT 'pdf',
      summary_text_en TEXT NOT NULL DEFAULT '',
      summary_text_ar TEXT NOT NULL DEFAULT '',
      external_url TEXT,
      stored_filename TEXT,
      original_filename TEXT,
      file_size INTEGER NOT NULL DEFAULT 0,
      uploaded_by TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS timetable_entries (
      id TEXT PRIMARY KEY,
      stage INTEGER NOT NULL CHECK (stage IN (1, 2, 3, 4)),
      semester INTEGER NOT NULL CHECK (semester IN (1, 2)),
      group_code TEXT NOT NULL CHECK (group_code IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'ALL')),
      day_of_week TEXT NOT NULL CHECK (day_of_week IN ('sun', 'mon', 'tue', 'wed', 'thu')),
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      subject_name_en TEXT NOT NULL,
      subject_name_ar TEXT NOT NULL,
      room TEXT NOT NULL DEFAULT '',
      instructor TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS timetable_images (
      id TEXT PRIMARY KEY,
      stage INTEGER NOT NULL CHECK (stage IN (1, 2, 3, 4)),
      semester INTEGER NOT NULL CHECK (semester IN (1, 2)),
      group_code TEXT NOT NULL CHECK (group_code IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'ALL')),
      title_en TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      stored_filename TEXT NOT NULL,
      uploaded_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quizzes (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL,
      stage INTEGER NOT NULL CHECK (stage IN (1, 2, 3, 4)),
      semester INTEGER NOT NULL CHECK (semester IN (1, 2)),
      title_en TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      description_en TEXT NOT NULL DEFAULT '',
      description_ar TEXT NOT NULL DEFAULT '',
      time_limit_min INTEGER NOT NULL DEFAULT 15,
      created_by TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS quiz_questions (
      id TEXT PRIMARY KEY,
      quiz_id TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      question_en TEXT NOT NULL,
      question_ar TEXT NOT NULL,
      options_en_json TEXT NOT NULL,
      options_ar_json TEXT NOT NULL,
      correct_index INTEGER NOT NULL,
      explanation_en TEXT NOT NULL DEFAULT '',
      explanation_ar TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS quiz_attempts (
      id TEXT PRIMARY KEY,
      quiz_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      score INTEGER NOT NULL,
      total INTEGER NOT NULL,
      answers_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL CHECK (room_id IN ('stage-1', 'stage-2', 'stage-3', 'stage-4', 'admin-private')),
      sender_id TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id TEXT PRIMARY KEY,
      title_en TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      body_en TEXT NOT NULL,
      body_ar TEXT NOT NULL,
      target_stage INTEGER CHECK (target_stage IN (1, 2, 3, 4)),
      target_group TEXT CHECK (target_group IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2')),
      priority TEXT NOT NULL CHECK (priority IN ('normal', 'important')) DEFAULT 'normal',
      created_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      target_stage INTEGER CHECK (target_stage IN (1, 2, 3, 4)),
      target_group TEXT CHECK (target_group IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2')),
      role_scope TEXT NOT NULL CHECK (role_scope IN ('all', 'student', 'admin')) DEFAULT 'all',
      type TEXT NOT NULL CHECK (type IN ('lecture', 'message', 'announcement', 'timetable', 'approval')),
      title_en TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      body_en TEXT NOT NULL,
      body_ar TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notification_reads (
      notification_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      read_at TEXT NOT NULL,
      PRIMARY KEY (notification_id, user_id),
      FOREIGN KEY (notification_id) REFERENCES notifications(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_courses_stage_sem ON courses(stage, semester);
    CREATE INDEX IF NOT EXISTS idx_lectures_stage_group ON lectures(stage, semester, group_code);
    CREATE INDEX IF NOT EXISTS idx_timetable_stage_group ON timetable_entries(stage, semester, group_code);
    CREATE INDEX IF NOT EXISTS idx_messages_room_time ON messages(room_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_time ON notifications(created_at);
  `);

  seedAcademicCatalog();
  runStudyHubMigrations();
}

function getTableColumns(table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((r) => r.name);
}

function ensureColumn(table: string, col: string, definition: string): void {
  const cols = getTableColumns(table);
  if (!cols.includes(col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition};`);
  }
}

export function writeAuditLog(params: {
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  targetUserId?: string | null;
  summary: string;
  before?: unknown;
  after?: unknown;
}): void {
  db.prepare(`
    INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, target_user_id, summary, before_json, after_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    params.actorId,
    params.action,
    params.entityType,
    params.entityId,
    params.targetUserId ?? null,
    params.summary,
    params.before !== undefined ? JSON.stringify(params.before) : null,
    params.after !== undefined ? JSON.stringify(params.after) : null,
    new Date().toISOString()
  );
}

function runStudyHubMigrations(): void {
  // 1) Safely upgrade users table CHECK constraint to support 'class_rep' while preserving ALL existing rows
  const usersMeta = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='users'`).get() as { sql: string } | undefined;
  if (usersMeta && !usersMeta.sql.includes('class_rep')) {
    const existingCols = getTableColumns('users');
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN TRANSACTION;');
    try {
      db.exec(`
        CREATE TABLE users_new (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          full_name TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('student', 'class_rep', 'admin', 'super_admin')) DEFAULT 'student',
          permissions_json TEXT NOT NULL DEFAULT '[]',
          stage INTEGER CHECK (stage IN (1, 2, 3, 4)),
          group_code TEXT CHECK (group_code IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2')),
          section TEXT,
          study_shift TEXT NOT NULL DEFAULT 'morning' CHECK (study_shift IN ('morning', 'evening')),
          academic_year TEXT NOT NULL DEFAULT '2026-2027',
          status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')) DEFAULT 'pending',
          student_id_code TEXT,
          avatar_url TEXT,
          bio TEXT NOT NULL DEFAULT '',
          language TEXT NOT NULL CHECK (language IN ('en', 'ar')) DEFAULT 'en',
          email_verified INTEGER NOT NULL DEFAULT 0,
          auth_provider TEXT NOT NULL DEFAULT 'password' CHECK (auth_provider IN ('password', 'google')),
          google_sub TEXT,
          rep_stage INTEGER CHECK (rep_stage IN (1, 2, 3, 4)),
          rep_section TEXT,
          rep_shift TEXT CHECK (rep_shift IN ('morning', 'evening')),
          approved_by TEXT,
          approved_at TEXT,
          created_at TEXT NOT NULL
        );
      `);
      const sharedCols = existingCols.filter((c) =>
        [
          'id', 'email', 'password_hash', 'full_name', 'role', 'permissions_json',
          'stage', 'group_code', 'status', 'student_id_code', 'avatar_url',
          'language', 'approved_by', 'approved_at', 'created_at',
        ].includes(c)
      );
      const colList = sharedCols.join(', ');
      db.exec(`INSERT INTO users_new (${colList}) SELECT ${colList} FROM users;`);
      db.exec('DROP TABLE users;');
      db.exec('ALTER TABLE users_new RENAME TO users;');
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  } else {
    ensureColumn('users', 'section', 'TEXT');
    ensureColumn('users', 'study_shift', "TEXT NOT NULL DEFAULT 'morning'");
    ensureColumn('users', 'academic_year', "TEXT NOT NULL DEFAULT '2026-2027'");
    ensureColumn('users', 'bio', "TEXT NOT NULL DEFAULT ''");
    ensureColumn('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn('users', 'auth_provider', "TEXT NOT NULL DEFAULT 'password'");
    ensureColumn('users', 'google_sub', 'TEXT');
    ensureColumn('users', 'rep_stage', 'INTEGER');
    ensureColumn('users', 'rep_section', 'TEXT');
    ensureColumn('users', 'rep_shift', 'TEXT');
  }

  // Backfill section from existing group_code where missing
  db.exec(`UPDATE users SET section = UPPER(SUBSTR(group_code, 1, 1)) WHERE section IS NULL AND group_code IS NOT NULL;`);

  // 2) Extend sessions table with device tracking metadata
  ensureColumn('sessions', 'device_label', "TEXT NOT NULL DEFAULT 'Unknown device'");
  ensureColumn('sessions', 'user_agent', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('sessions', 'ip_masked', "TEXT NOT NULL DEFAULT 'hidden'");
  ensureColumn('sessions', 'last_seen_at', 'TEXT');
  ensureColumn('sessions', 'is_persistent', 'INTEGER NOT NULL DEFAULT 1');

  // 3) Create StudyHub Expansion tables (idempotent, never touches existing data)
  db.exec(`
    CREATE TABLE IF NOT EXISTS login_activity (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      device_label TEXT NOT NULL DEFAULT 'Unknown device',
      user_agent TEXT NOT NULL DEFAULT '',
      ip_masked TEXT NOT NULL DEFAULT 'hidden',
      success INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS email_verifications (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('direct', 'group')),
      title_en TEXT NOT NULL DEFAULT '',
      title_ar TEXT NOT NULL DEFAULT '',
      group_kind TEXT CHECK (group_kind IN ('stage', 'section', 'shift', 'subject', 'admin')),
      stage INTEGER CHECK (stage IN (1, 2, 3, 4)),
      section TEXT,
      study_shift TEXT CHECK (study_shift IN ('morning', 'evening')),
      course_id TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversation_members (
      conversation_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      member_role TEXT NOT NULL DEFAULT 'member' CHECK (member_role IN ('member', 'moderator', 'admin')),
      last_read_at TEXT,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (conversation_id, user_id),
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS dm_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      attachment_filename TEXT,
      attachment_original_name TEXT,
      attachment_mime TEXT,
      attachment_size INTEGER NOT NULL DEFAULT 0,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_by TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_blocks (
      blocker_id TEXT NOT NULL,
      blocked_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id),
      FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS content_reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL,
      target_user_id TEXT,
      conversation_id TEXT,
      message_id TEXT,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed')),
      reviewed_by TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS competitions (
      id TEXT PRIMARY KEY,
      title_en TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      description_en TEXT NOT NULL DEFAULT '',
      description_ar TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'academic' CHECK (category IN ('lecture', 'quiz', 'skill', 'creativity', 'academic')),
      course_id TEXT,
      lecture_id TEXT,
      stage INTEGER CHECK (stage IN (1, 2, 3, 4)),
      section TEXT,
      study_shift TEXT CHECK (study_shift IN ('morning', 'evening')),
      points INTEGER NOT NULL DEFAULT 25,
      badge_title_en TEXT NOT NULL DEFAULT '',
      badge_title_ar TEXT NOT NULL DEFAULT '',
      verification_mode TEXT NOT NULL DEFAULT 'admin_verify' CHECK (verification_mode IN ('quiz', 'admin_verify')),
      linked_quiz_id TEXT,
      min_quiz_score INTEGER NOT NULL DEFAULT 70,
      deadline_at TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
      created_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS competition_completions (
      id TEXT PRIMARY KEY,
      competition_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_verification' CHECK (status IN ('pending_verification', 'verified', 'rejected')),
      evidence_note TEXT NOT NULL DEFAULT '',
      quiz_attempt_id TEXT,
      is_first INTEGER NOT NULL DEFAULT 0,
      awarded_points INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT NOT NULL,
      verified_at TEXT,
      verified_by TEXT,
      UNIQUE (competition_id, user_id),
      FOREIGN KEY (competition_id) REFERENCES competitions(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS achievements (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      competition_id TEXT,
      title_en TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'academic',
      points INTEGER NOT NULL DEFAULT 0,
      badge_key TEXT NOT NULL DEFAULT 'star',
      awarded_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS attendance_records (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      course_id TEXT NOT NULL,
      stage INTEGER NOT NULL CHECK (stage IN (1, 2, 3, 4)),
      section TEXT,
      study_shift TEXT NOT NULL DEFAULT 'morning' CHECK (study_shift IN ('morning', 'evening')),
      lecture_date TEXT NOT NULL,
      session_type TEXT NOT NULL DEFAULT 'theory' CHECK (session_type IN ('theory', 'practical', 'lab')),
      status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'excused', 'late')),
      note TEXT NOT NULL DEFAULT '',
      recorded_by TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS grade_records (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      course_id TEXT NOT NULL,
      stage INTEGER NOT NULL CHECK (stage IN (1, 2, 3, 4)),
      section TEXT,
      study_shift TEXT NOT NULL DEFAULT 'morning' CHECK (study_shift IN ('morning', 'evening')),
      assessment_type TEXT NOT NULL CHECK (assessment_type IN ('quiz', 'midterm', 'practical', 'final', 'assignment')),
      title TEXT NOT NULL,
      score REAL NOT NULL,
      max_score REAL NOT NULL DEFAULT 100,
      assessment_date TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      recorded_by TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      target_user_id TEXT,
      summary TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_dm_messages_conv ON dm_messages(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_conv_members_user ON conversation_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_login_activity_user ON login_activity(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_attendance_student ON attendance_records(student_id, lecture_date);
    CREATE INDEX IF NOT EXISTS idx_grades_student ON grade_records(student_id, assessment_date);
    CREATE INDEX IF NOT EXISTS idx_comp_completions_comp ON competition_completions(competition_id, status);
    CREATE INDEX IF NOT EXISTS idx_achievements_user ON achievements(user_id, awarded_at);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_time ON audit_logs(created_at);
  `);

  // 3b) Upgrade NurseHub Complete Upgrade schema (idempotent, zero data loss)
  ensureColumn('conversations', 'group_code', 'TEXT');

  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS class_achievements (
      id TEXT PRIMARY KEY,
      title_en TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      description_en TEXT NOT NULL DEFAULT '',
      description_ar TEXT NOT NULL DEFAULT '',
      course_id TEXT,
      lecture_number INTEGER,
      stage INTEGER NOT NULL CHECK (stage IN (1, 2, 3, 4)),
      section TEXT,
      group_code TEXT,
      study_shift TEXT CHECK (study_shift IN ('morning', 'evening')),
      min_points INTEGER NOT NULL DEFAULT 5,
      max_points INTEGER NOT NULL DEFAULT 25,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS achievement_awards (
      id TEXT PRIMARY KEY,
      achievement_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      points_awarded INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      awarded_by TEXT NOT NULL,
      awarded_at TEXT NOT NULL,
      UNIQUE (achievement_id, student_id),
      FOREIGN KEY (achievement_id) REFERENCES class_achievements(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT 'New Study Session',
      course_id TEXT,
      lecture_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      source_mode TEXT NOT NULL DEFAULT 'general',
      source_lecture_title TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_class_ach_stage ON class_achievements(stage, section, study_shift);
    CREATE INDEX IF NOT EXISTS idx_ach_awards_student ON achievement_awards(student_id, awarded_at);
    CREATE INDEX IF NOT EXISTS idx_ach_awards_ach ON achievement_awards(achievement_id);
    CREATE INDEX IF NOT EXISTS idx_ai_conv_user ON ai_conversations(user_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_ai_msg_conv ON ai_messages(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_msg_user_time ON ai_messages(user_id, created_at);
  `);

  // Seed default Super Admin configurable settings idempotently
  const nowSetting = new Date().toISOString();
  const seedSetting = db.prepare(`INSERT OR IGNORE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)`);
  seedSetting.run('achievement_points_bounds', JSON.stringify({ min: 5, max: 50 }), nowSetting);
  seedSetting.run('ai_settings', JSON.stringify({ enabled: true, maxMessagesPerHour: 30 }), nowSetting);

  // 4) Seed official academic discussion groups idempotently (no fake student accounts or fake activity)
  seedOfficialDiscussionGroups();
  // 5) Seed official challenge templates (zero unverified points awarded)
  seedOfficialCompetitions();
}

function seedOfficialDiscussionGroups(): void {
  const now = new Date().toISOString();
  const upsert = db.prepare(`
    INSERT OR IGNORE INTO conversations (id, type, title_en, title_ar, group_kind, stage, section, group_code, study_shift, course_id, created_at, updated_at)
    VALUES (?, 'group', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  upsert.run('grp-admin', 'Administrators & Faculty', 'المشرفون والهيئة الإدارية', 'admin', null, null, null, null, null, now, now);

  const sections = ['A', 'B', 'C', 'D'] as const;
  for (const stage of STAGES) {
    // Keep existing stage room row safely in DB (hidden from default organized student view)
    upsert.run(`grp-stage-${stage}`, `Stage ${stage} General`, `مناقشة المرحلة ${stage}`, 'stage', stage, null, null, null, null, now, now);

    // Morning & Evening shift groups per stage
    upsert.run(`grp-stage-${stage}-morning`, `Stage ${stage} Morning Group`, `كروب صباحي المرحلة ${stage}`, 'shift', stage, null, null, 'morning', null, now, now);
    upsert.run(`grp-stage-${stage}-evening`, `Stage ${stage} Evening Group`, `كروب مسائي المرحلة ${stage}`, 'shift', stage, null, null, 'evening', null, now, now);

    // Update existing section/shift room titles cleanly for clarity (idempotent, preserves messages)
    db.prepare(`UPDATE conversations SET title_en = ?, title_ar = ? WHERE id = ?`).run(
      `Stage ${stage} Morning Group`,
      `كروب صباحي المرحلة ${stage}`,
      `grp-stage-${stage}-morning`
    );
    db.prepare(`UPDATE conversations SET title_en = ?, title_ar = ? WHERE id = ?`).run(
      `Stage ${stage} Evening Group`,
      `كروب مسائي المرحلة ${stage}`,
      `grp-stage-${stage}-evening`
    );

    // Shared section rooms (e.g., B1 + B2 Shared Group) + Private subgroup rooms (B1, B2, etc.)
    for (const sec of sections) {
      const sharedId = `grp-stage-${stage}-sec-${sec}`;
      const sharedEn = `${sec}1 + ${sec}2 Shared Group`;
      const sharedAr = `مجموعة ${sec}1 + ${sec}2 المشتركة`;
      upsert.run(sharedId, sharedEn, sharedAr, 'section', stage, sec, null, null, null, now, now);
      db.prepare(`UPDATE conversations SET title_en = ?, title_ar = ?, group_code = NULL WHERE id = ?`).run(sharedEn, sharedAr, sharedId);

      for (const num of ['1', '2'] as const) {
        const gCode = `${sec}${num}`;
        const subId = `grp-stage-${stage}-grp-${gCode}`;
        const subEn = `${gCode} Private Group`;
        const subAr = `مجموعة ${gCode} الخاصة`;
        upsert.run(subId, subEn, subAr, 'section', stage, sec, gCode, null, null, now, now);
        db.prepare(`UPDATE conversations SET title_en = ?, title_ar = ?, group_code = ? WHERE id = ?`).run(subEn, subAr, gCode, subId);
      }
    }
  }
}

function seedOfficialCompetitions(): void {
  const count = (db.prepare('SELECT COUNT(*) AS c FROM competitions').get() as { c: number }).c;
  if (count > 0) return;

  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT OR IGNORE INTO competitions (
      id, title_en, title_ar, description_en, description_ar, category,
      course_id, stage, points, badge_title_en, badge_title_ar,
      verification_mode, linked_quiz_id, min_quiz_score, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
  `);

  insert.run(
    'cmp-micro-l1',
    'Complete Microbiology Lecture 1',
    'إكمال محاضرة الأحياء المجهرية الأولى',
    'Complete the verified microbiology introductory study task and submit your summary note for representative or admin verification.',
    'أكمل دراسة محاضرة الأحياء المجهرية الأولى وأرسل ملاحظة التلخيص لاعتمادها من الممثل أو المشرف. أول طالب يكمل المهمة يحصل على شارة السبق.',
    'lecture',
    'c-1-2-micro',
    1,
    50,
    'First Responder Scholar',
    'سبّاق المحاضرة الأولى',
    'admin_verify',
    null,
    70,
    now
  );

  insert.run(
    'cmp-fund-quiz',
    'Fundamentals Vital Signs Mastery Challenge',
    'تحدي إتقان العلامات الحيوية',
    'Score at least 70% on the Fundamentals Check MCQ quiz. Points are verified automatically by the server from your graded quiz attempt.',
    'احصل على 70% على الأقل في اختبار أساسيات التمريض (العلامات الحيوية). يتم التحقق ومنح النقاط تلقائياً عبر الخادم.',
    'quiz',
    'c-1-1-fund',
    1,
    40,
    'Clinical Precision',
    'الدقة السريرية',
    'quiz',
    'q-1-fund',
    70,
    now
  );

  insert.run(
    'cmp-pharm-safety',
    'Safe Medication Pass Challenge',
    'تحدي سلامة إعطاء الأدوية',
    'Score at least 70% on the Pharmacology Safety Essentials quiz. Verified automatically upon grading.',
    'احصل على 70% على الأقل في اختبار أساسيات سلامة الأدوية. يُعتمد تلقائياً بعد التصحيح.',
    'skill',
    'c-2-1-pharm',
    2,
    45,
    'Medication Safety Leader',
    'قائد سلامة الدواء',
    'quiz',
    'q-2-pharm',
    70,
    now
  );
}

function seedAcademicCatalog(): void {
  const existingCount = (db.prepare('SELECT COUNT(*) AS count FROM courses').get() as { count: number }).count;
  if (existingCount > 0) return;

  const now = new Date().toISOString();

  // Official-style BSc Nursing curriculum across 4 stages × 2 semesters (University of Kirkuk, College of Nursing)
  const curriculum: Array<{
    id: string;
    stage: number;
    semester: number;
    code: string;
    name_en: string;
    name_ar: string;
    instructor: string;
    credits: number;
    desc_en: string;
    desc_ar: string;
  }> = [
    // Stage 1
    { id: 'c-1-1-anat', stage: 1, semester: 1, code: 'NUR101', name_en: 'Human Anatomy', name_ar: 'التشريح البشري', instructor: 'College Faculty', credits: 3, desc_en: 'Structural organization of human organ systems and surface landmarks.', desc_ar: 'التركيب الهيكلي لأجهزة جسم الإنسان والمعالم التشريحية السطحية.' },
    { id: 'c-1-1-fund', stage: 1, semester: 1, code: 'NUR102', name_en: 'Fundamentals of Nursing I', name_ar: 'أساسيات التمريض 1', instructor: 'College Faculty', credits: 4, desc_en: 'Core nursing process, vital signs, infection control, and patient safety.', desc_ar: 'العملية التمريضية الأساسية، العلامات الحيوية، مكافحة العدوى وسلامة المريض.' },
    { id: 'c-1-1-bio', stage: 1, semester: 1, code: 'NUR103', name_en: 'Medical Biochemistry', name_ar: 'الكيمياء الحياتية الطبية', instructor: 'College Faculty', credits: 2, desc_en: 'Biomolecules, enzymes, acid-base balance, and metabolic pathways.', desc_ar: 'الجزيئات الحيوية، الإنزيمات، التوازن الحمضي القاعدي والمسارات الأيضية.' },
    { id: 'c-1-2-phys', stage: 1, semester: 2, code: 'NUR104', name_en: 'Human Physiology', name_ar: 'علم وظائف الأعضاء', instructor: 'College Faculty', credits: 3, desc_en: 'Cardiovascular, respiratory, renal, and endocrine regulation.', desc_ar: 'تنظيم الجهاز القلبي الوعائي والتنفسي والكلوي والغدد الصماء.' },
    { id: 'c-1-2-fund2', stage: 1, semester: 2, code: 'NUR105', name_en: 'Fundamentals of Nursing II', name_ar: 'أساسيات التمريض 2', instructor: 'College Faculty', credits: 4, desc_en: 'Medication administration, wound care, oxygenation, and clinical skills.', desc_ar: 'إعطاء الأدوية، العناية بالجروح، الأوكسجين والمهارات السريرية.' },
    { id: 'c-1-2-micro', stage: 1, semester: 2, code: 'NUR106', name_en: 'Medical Microbiology', name_ar: 'الأحياء المجهرية الطبية', instructor: 'College Faculty', credits: 2, desc_en: 'Pathogenic bacteria, viruses, sterilization, and hospital-acquired infections.', desc_ar: 'البكتيريا والفيروسات الممرضة، التعقيم وعدوى المستشفيات.' },

    // Stage 2
    { id: 'c-2-1-medsurg1', stage: 2, semester: 1, code: 'NUR201', name_en: 'Adult Health Nursing I', name_ar: 'تمريض صحة البالغين 1', instructor: 'College Faculty', credits: 5, desc_en: 'Medical-surgical care for cardiovascular, respiratory, and endocrine disorders.', desc_ar: 'الرعاية التمريضية الباطنية الجراحية لأمراض القلب والتنفس والغدد الصماء.' },
    { id: 'c-2-1-pharm', stage: 2, semester: 1, code: 'NUR202', name_en: 'Clinical Pharmacology', name_ar: 'علم الأدوية السريري', instructor: 'College Faculty', credits: 3, desc_en: 'Drug classifications, pharmacokinetics, dosage safety, and adverse effects.', desc_ar: 'تصنيفات الأدوية، الحركية الدوائية، سلامة الجرعات والتأثيرات الجانبية.' },
    { id: 'c-2-1-assess', stage: 2, semester: 1, code: 'NUR203', name_en: 'Health Assessment', name_ar: 'التقييم الصحي', instructor: 'College Faculty', credits: 3, desc_en: 'Systematic history taking and head-to-toe physical examination.', desc_ar: 'أخذ التاريخ المرضي المنهجي والفحص السريري الشامل.' },
    { id: 'c-2-2-medsurg2', stage: 2, semester: 2, code: 'NUR204', name_en: 'Adult Health Nursing II', name_ar: 'تمريض صحة البالغين 2', instructor: 'College Faculty', credits: 5, desc_en: 'Perioperative care, gastrointestinal, renal, and neurological nursing.', desc_ar: 'الرعاية قبل وأثناء وبعد الجراحة وتمريض الهضمي والكلوي والعصبي.' },
    { id: 'c-2-2-path', stage: 2, semester: 2, code: 'NUR205', name_en: 'Pathophysiology', name_ar: 'علم الأمراض السريري', instructor: 'College Faculty', credits: 3, desc_en: 'Mechanisms of cellular injury, inflammation, shock, and organ failure.', desc_ar: 'آليات إصابة الخلايا، الالتهاب، الصدمة وفشل الأعضاء.' },
    { id: 'c-2-2-nutr', stage: 2, semester: 2, code: 'NUR206', name_en: 'Clinical Nutrition', name_ar: 'التغذية السريرية', instructor: 'College Faculty', credits: 2, desc_en: 'Therapeutic diets, enteral/parenteral nutrition, and metabolic care.', desc_ar: 'الحميات العلاجية، التغذية الأنبوبية والوريدية والرعاية الأيضية.' },

    // Stage 3
    { id: 'c-3-1-mat', stage: 3, semester: 1, code: 'NUR301', name_en: 'Maternity & Newborn Nursing', name_ar: 'تمريض الأمومة والوليد', instructor: 'College Faculty', credits: 4, desc_en: 'Antenatal, intrapartum, postpartum, and immediate newborn care.', desc_ar: 'الرعاية التمريضية قبل الولادة وأثنائها وبعدها ورعاية حديثي الولادة.' },
    { id: 'c-3-1-ped', stage: 3, semester: 1, code: 'NUR302', name_en: 'Pediatric Nursing', name_ar: 'تمريض الأطفال', instructor: 'College Faculty', credits: 4, desc_en: 'Growth and development, immunizations, and acute pediatric conditions.', desc_ar: 'النمو والتطور، اللقاحات والحالات الحادة لدى الأطفال.' },
    { id: 'c-3-1-ethics', stage: 3, semester: 1, code: 'NUR303', name_en: 'Nursing Ethics & Law', name_ar: 'أخلاقيات وقوانين التمريض', instructor: 'College Faculty', credits: 2, desc_en: 'Patient advocacy, informed consent, confidentiality, and clinical ethics.', desc_ar: 'الدفاع عن حقوق المريض، الموافقة المستنيرة والسرية المهنية.' },
    { id: 'c-3-2-mental', stage: 3, semester: 2, code: 'NUR304', name_en: 'Psychiatric & Mental Health Nursing', name_ar: 'تمريض الصحة النفسية والعقلية', instructor: 'College Faculty', credits: 4, desc_en: 'Therapeutic communication, mood disorders, crisis intervention, and safety.', desc_ar: 'التواصل العلاجي، اضطرابات المزاج والتدخل في الأزمات.' },
    { id: 'c-3-2-comm', stage: 3, semester: 2, code: 'NUR305', name_en: 'Community Health Nursing', name_ar: 'تمريض صحة المجتمع', instructor: 'College Faculty', credits: 3, desc_en: 'Epidemiology, primary healthcare centers, and preventive health education.', desc_ar: 'الوبائيات، مراكز الرعاية الصحية الأولية والتثقيف الوقائي.' },
    { id: 'c-3-2-biostat', stage: 3, semester: 2, code: 'NUR306', name_en: 'Biostatistics', name_ar: 'الإحصاء الحياتي', instructor: 'College Faculty', credits: 2, desc_en: 'Descriptive statistics, hypothesis testing, and clinical data interpretation.', desc_ar: 'الإحصاء الوصفي، اختبار الفرضيات وتفسير البيانات السريرية.' },

    // Stage 4
    { id: 'c-4-1-crit', stage: 4, semester: 1, code: 'NUR401', name_en: 'Critical Care & Emergency Nursing', name_ar: 'تمريض العناية المركزة والطوارئ', instructor: 'College Faculty', credits: 4, desc_en: 'ICU monitoring, mechanical ventilation, triage, and ACLS protocols.', desc_ar: 'مراقبة العناية المركزة، التهوية الميكانيكية، الفرز وبروتوكولات الإنعاش.' },
    { id: 'c-4-1-res', stage: 4, semester: 1, code: 'NUR402', name_en: 'Nursing Research Methodology', name_ar: 'منهجية البحث التمريضي', instructor: 'College Faculty', credits: 3, desc_en: 'Evidence-based practice, study design, literature appraisal, and graduation thesis.', desc_ar: 'الممارسة المبنية على الدليل، تصميم الدراسات ومشروع التخرج.' },
    { id: 'c-4-1-elder', stage: 4, semester: 1, code: 'NUR403', name_en: 'Geriatric Nursing', name_ar: 'تمريض المسنين', instructor: 'College Faculty', credits: 2, desc_en: 'Age-related changes, polypharmacy, fall prevention, and dignity in care.', desc_ar: 'التغيرات المرتبطة بالعمر، تعدد الأدوية والوقاية من السقوط.' },
    { id: 'c-4-2-lead', stage: 4, semester: 2, code: 'NUR404', name_en: 'Nursing Leadership & Management', name_ar: 'القيادة والإدارة التمريضية', instructor: 'College Faculty', credits: 3, desc_en: 'Staffing models, quality assurance, patient handoff, and unit leadership.', desc_ar: 'نماذج التوزيع، ضمان الجودة، تسليم المناوبات وقيادة الوحدات.' },
    { id: 'c-4-2-trend', stage: 4, semester: 2, code: 'NUR405', name_en: 'Trends & Issues in Nursing', name_ar: 'الاتجاهات والقضايا المعاصرة في التمريض', instructor: 'College Faculty', credits: 2, desc_en: 'Digital health records, global nursing standards, and professional development.', desc_ar: 'السجلات الصحية الرقمية، المعايير العالمية والتطوير المهني.' },
    { id: 'c-4-2-proj', stage: 4, semester: 2, code: 'NUR406', name_en: 'Graduation Research Project', name_ar: 'بحث التخرج', instructor: 'College Faculty', credits: 4, desc_en: 'Guided clinical nursing research study and defense.', desc_ar: 'دراسة بحثية تمريضية تطبيقية بإشراف أكاديمي ومناقشة علمية.' },
  ];

  const insertCourse = db.prepare(`
    INSERT INTO courses (id, stage, semester, code, name_en, name_ar, instructor, credits, description_en, description_ar, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const c of curriculum) {
    insertCourse.run(c.id, c.stage, c.semester, c.code, c.name_en, c.name_ar, c.instructor, c.credits, c.desc_en, c.desc_ar, now);
  }

  // Academic summary notes (stage-wide reading summaries)
  const insertLecture = db.prepare(`
    INSERT INTO lectures (id, course_id, stage, semester, group_code, title_en, title_ar, file_type, summary_text_en, summary_text_ar, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'summary', ?, ?, ?)
  `);

  insertLecture.run(
    'sum-1-1-vs',
    'c-1-1-fund',
    1, 1, 'ALL',
    'Vital Signs Reference Ranges Summary',
    'ملخص المعدلات الطبيعية للعلامات الحيوية',
    'Adult baseline ranges:\n• Temperature (oral): 36.5 – 37.5 °C\n• Heart Rate (pulse): 60 – 100 beats/min\n• Respiratory Rate: 12 – 20 breaths/min\n• Blood Pressure: < 120 / 80 mmHg\n• SpO2 (oxygen saturation): 95 – 100% on room air\n\nAlways reassess abnormal values, check cuff size accuracy, and document trend changes rather than isolated readings.',
    'المعدلات الطبيعية للبالغين:\n• درجة الحرارة (عن طريق الفم): 36.5 – 37.5 م°\n• معدل النبض: 60 – 100 نبضة/دقيقة\n• معدل التنفس: 12 – 20 نفس/دقيقة\n• ضغط الدم: أقل من 120 / 80 ملم زئبق\n• نسبة الأوكسجين SpO2: بين 95 – 100%\n\nأعد تقييم القيم غير الطبيعية دائماً وتحقق من مقاس الكفة وتابع التغيرات الزمنية.'
    , now
  );

  insertLecture.run(
    'sum-2-1-rights',
    'c-2-1-pharm',
    2, 1, 'ALL',
    'Rights of Safe Medication Administration',
    'ملخص الحقوق الأساسية لإعطاء الأدوية بأمان',
    'Verify before every medication pass:\n1. Right Patient (two identifiers)\n2. Right Drug (check generic + brand)\n3. Right Dose (double-check high-alert drugs)\n4. Right Route (PO, IV, IM, SC)\n5. Right Time (therapeutic window)\n6. Right Documentation (after administration)\n7. Right Reason & Right Response (assess effect)',
    'تحقق قبل إعطاء كل دواء من:\n1. المريض الصحيح (معرفان)\n2. الدواء الصحيح\n3. الجرعة الصحيحة (خاصة للأدوية عالية الخطورة)\n4. طريقة الإعطاء الصحيحة\n5. الوقت الصحيح\n6. التوثيق الصحيح بعد الإعطاء\n7. السبب الصحيح ومتابعة استجابة المريض'
    , now
  );

  insertLecture.run(
    'sum-3-1-apgar',
    'c-3-1-mat',
    3, 1, 'ALL',
    'APGAR Newborn Scoring Quick Guide',
    'دليل مقياس أبغار السريع لتقييم الوليد',
    'Assessed at 1 minute and 5 minutes after birth (0–2 points each, max 10):\n• A — Appearance (skin color)\n• P — Pulse (heart rate; <100 = 1, ≥100 = 2)\n• G — Grimace (reflex irritability)\n• A — Activity (muscle tone)\n• R — Respiration (breathing effort)\n\nScore 7–10: normal transition. Score 4–6: moderate support. Score 0–3: immediate resuscitation.',
    'يُقاس بعد الولادة بدقيقة وخمس دقائق (0–2 لكل عنصر، المجموع 10):\n• Appearance: لون الجلد\n• Pulse: معدل نبض القلب\n• Grimace: الاستجابة الانعكاسية\n• Activity: التوتر العضلي\n• Respiration: التنفس\n\n7–10 طبيعي، 4–6 يحتاج دعماً متوسطاً، 0–3 يتطلب إنعاشاً فورياً.'
    , now
  );

  insertLecture.run(
    'sum-4-1-abg',
    'c-4-1-crit',
    4, 1, 'ALL',
    'ABG Rapid Interpretation Framework',
    'ملخص تفسير غازات الدم الشرياني ABG',
    'Normal values:\n• pH: 7.35 – 7.45\n• PaCO2: 35 – 45 mmHg (respiratory)\n• HCO3-: 22 – 26 mEq/L (metabolic)\n\nROME method: Respiratory Opposite, Metabolic Equal. Identify acidosis (<7.35) vs alkalosis (>7.45), match primary driver, then check compensation.',
    'القيم الطبيعية:\n• pH: من 7.35 إلى 7.45\n• PaCO2: من 35 إلى 45 ملم زئبق (تنفسي)\n• HCO3-: من 22 إلى 26 ملي مكافئ/لتر (أيضي)\n\nحدد أولاً الحماض أو القلاء، ثم حدد المسبب التنفسي أو الأيضي، وتحقق من درجة المعاوضة.'
    , now
  );

  // Sample weekly timetable entries (ALL groups baseline, admins can customize per group A1–D2)
  const insertTT = db.prepare(`
    INSERT INTO timetable_entries (id, stage, semester, group_code, day_of_week, start_time, end_time, subject_name_en, subject_name_ar, room, instructor, created_at)
    VALUES (?, ?, ?, 'ALL', ?, ?, ?, ?, ?, ?, 'College Faculty', ?)
  `);
  const sampleTT = [
    ['tt-1-sun-1', 1, 1, 'sun', '08:30', '10:30', 'Human Anatomy', 'التشريح البشري', 'Hall 1'],
    ['tt-1-sun-2', 1, 1, 'sun', '10:45', '12:45', 'Fundamentals of Nursing I', 'أساسيات التمريض 1', 'Skills Lab A'],
    ['tt-1-mon-1', 1, 1, 'mon', '09:00', '11:00', 'Medical Biochemistry', 'الكيمياء الحياتية الطبية', 'Hall 2'],
    ['tt-1-tue-1', 1, 1, 'tue', '08:30', '10:30', 'Fundamentals of Nursing I (Lab)', 'مختبر أساسيات التمريض', 'Lab 1'],
    ['tt-1-wed-1', 1, 1, 'wed', '09:00', '11:00', 'Human Anatomy (Practical)', 'التشريح العملي', 'Anatomy Lab'],
    ['tt-1-thu-1', 1, 1, 'thu', '08:30', '10:00', 'Medical Terminology Seminar', 'حلقة المصطلحات الطبية', 'Hall 1'],

    ['tt-2-sun-1', 2, 1, 'sun', '08:30', '10:30', 'Adult Health Nursing I', 'تمريض صحة البالغين 1', 'Hall 3'],
    ['tt-2-mon-1', 2, 1, 'mon', '09:00', '11:00', 'Clinical Pharmacology', 'علم الأدوية السريري', 'Hall 3'],
    ['tt-2-tue-1', 2, 1, 'tue', '08:00', '12:00', 'Clinical Hospital Training', 'التدريب السريري في المستشفى', 'Azadi Hospital'],
    ['tt-2-wed-1', 2, 1, 'wed', '08:30', '10:30', 'Health Assessment Lab', 'مختبر التقييم الصحي', 'Skills Lab B'],
    ['tt-2-thu-1', 2, 1, 'thu', '09:00', '11:00', 'Adult Health Case Review', 'مناقشة حالات البالغين', 'Hall 2'],

    ['tt-3-sun-1', 3, 1, 'sun', '08:30', '10:30', 'Maternity & Newborn Nursing', 'تمريض الأمومة والوليد', 'Hall 4'],
    ['tt-3-mon-1', 3, 1, 'mon', '08:30', '10:30', 'Pediatric Nursing', 'تمريض الأطفال', 'Hall 4'],
    ['tt-3-tue-1', 3, 1, 'tue', '08:00', '12:00', 'Pediatric Ward Practice', 'تدريب ردهات الأطفال', 'Pediatric Hospital'],
    ['tt-3-wed-1', 3, 1, 'wed', '09:00', '11:00', 'Nursing Ethics & Law', 'أخلاقيات وقوانين التمريض', 'Hall 1'],
    ['tt-3-thu-1', 3, 1, 'thu', '08:30', '12:00', 'Maternity Clinical Rotation', 'التدريب السريري للأمومة', 'Maternity Unit'],

    ['tt-4-sun-1', 4, 1, 'sun', '08:30', '10:30', 'Critical Care & Emergency', 'العناية المركزة والطوارئ', 'Hall 5'],
    ['tt-4-mon-1', 4, 1, 'mon', '08:00', '12:30', 'ICU Clinical Rotation', 'التدريب السريري للعناية المركزة', 'ICU Ward'],
    ['tt-4-tue-1', 4, 1, 'tue', '09:00', '11:00', 'Nursing Research Methodology', 'منهجية البحث التمريضي', 'Seminar Room'],
    ['tt-4-wed-1', 4, 1, 'wed', '08:30', '10:30', 'Geriatric Nursing', 'تمريض المسنين', 'Hall 5'],
    ['tt-4-thu-1', 4, 1, 'thu', '09:00', '11:30', 'Research Supervision Session', 'جلسة إشراف بحث التخرج', 'Dept. Office'],
  ] as const;

  for (const row of sampleTT) {
    insertTT.run(row[0], row[1], row[2], row[3], row[4], row[5], row[6], row[7], row[8], now);
  }

  // Sample MCQ Quizzes with clinical explanations
  const insertQuiz = db.prepare(`
    INSERT INTO quizzes (id, course_id, stage, semester, title_en, title_ar, description_en, description_ar, time_limit_min, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertQuestion = db.prepare(`
    INSERT INTO quiz_questions (id, quiz_id, sort_order, question_en, question_ar, options_en_json, options_ar_json, correct_index, explanation_en, explanation_ar)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertQuiz.run('q-1-fund', 'c-1-1-fund', 1, 1, 'Fundamentals Check: Vital Signs & Safety', 'اختبار الأساسيات: العلامات الحيوية والسلامة', 'Review core nursing baseline ranges and infection control priorities.', 'مراجعة المعدلات الأساسية وأولويات مكافحة العدوى.', 10, now);
  const q1Items = [
    {
      id: 'qq-1-1',
      en: 'What is the normal resting adult respiratory rate range?',
      ar: 'ما هو المعدل الطبيعي للتنفس لدى الشخص البالغ في حالة الراحة؟',
      oen: ['8–10 breaths/min', '12–20 breaths/min', '24–30 breaths/min', '32–40 breaths/min'],
      oar: ['8–10 نفس/دقيقة', '12–20 نفس/دقيقة', '24–30 نفس/دقيقة', '32–40 نفس/دقيقة'],
      ans: 1,
      exen: 'A normal resting adult respiratory rate is 12 to 20 breaths per minute.',
      exar: 'المعدل الطبيعي للتنفس عند البالغين وقت الراحة هو بين 12 و20 نفساً في الدقيقة.',
    },
    {
      id: 'qq-1-2',
      en: 'Which action is the single most effective method to prevent healthcare-associated infection?',
      ar: 'ما هو الإجراء الأكثر فعالية لمنع انتقال العدوى داخل المستشفى؟',
      oen: ['Wearing double gloves', 'Proper hand hygiene', 'Placing masks on all visitors', 'Daily room fogging'],
      oar: ['ارتداء قفازين', 'غسل وتطهير اليدين بالطريقة الصحيحة', 'وضع كمامة لجميع الزوار', 'تبخير الغرفة يومياً'],
      ans: 1,
      exen: 'Hand hygiene before and after patient contact remains the gold standard for infection control.',
      exar: 'تنظيف اليدين قبل وبعد ملامسة المريض هو المعيار الذهبي الأول لمكافحة العدوى.',
    },
    {
      id: 'qq-1-3',
      en: 'When taking an adult blood pressure reading with a cuff that is too narrow, what error occurs?',
      ar: 'عند قياس ضغط الدم بكفة ضيقة أكثر من اللازم، ماذا يحدث للقراءة؟',
      oen: ['Falsely low reading', 'Falsely high reading', 'No effect on reading', 'Only diastolic drops'],
      oar: ['قراءة منخفضة خاطئة', 'قراءة مرتفعة خاطئة', 'لا يوجد تأثير', 'ينخفض الضغط الانبساطي فقط'],
      ans: 1,
      exen: 'An undersized cuff requires more pressure to occlude the artery, producing a falsely elevated reading.',
      exar: 'الكفة الضيقة تحتاج ضغطاً أعلى لغلق الشريان مما يعطي قراءة مرتفعة غير دقيقة.',
    },
  ];
  q1Items.forEach((q, idx) => insertQuestion.run(q.id, 'q-1-fund', idx, q.en, q.ar, JSON.stringify(q.oen), JSON.stringify(q.oar), q.ans, q.exen, q.exar));

  insertQuiz.run('q-2-pharm', 'c-2-1-pharm', 2, 1, 'Pharmacology Safety Essentials', 'أساسيات سلامة الأدوية السريرية', 'Practice high-alert medication checks and autonomic pharmacology.', 'تدرب على فحوصات الأدوية عالية الخطورة وعلم الأدوية.', 10, now);
  const q2Items = [
    {
      id: 'qq-2-1',
      en: 'Which vital sign MUST be assessed before administering digoxin to an adult patient?',
      ar: 'ما هي العلامة الحيوية التي يجب قياسها قبل إعطاء دواء الديجوكسين للبالغ؟',
      oen: ['Temperature', 'Apical pulse for 1 full minute', 'Blood glucose', 'Peak expiratory flow'],
      oar: ['درجة الحرارة', 'النبض القمي لمدة دقيقة كاملة', 'سكر الدم', 'ذروة التدفق الزفيري'],
      ans: 1,
      exen: 'Digoxin slows AV conduction; hold the dose and notify the physician if apical pulse is < 60 bpm in adults.',
      exar: 'الديجوكسين يبطئ نبض القلب، لذا يُقاس النبض القمي دقيقة كاملة ويُوقف إذا قل عن 60 نبضة/دقيقة.',
    },
    {
      id: 'qq-2-2',
      en: 'Which antidote reverses acute opioid-induced respiratory depression?',
      ar: 'ما هو الترياق المستخدم لعكس تثبيط التنفس الناتج عن الأفيونات؟',
      oen: ['Vitamin K', 'Naloxone', 'Protamine sulfate', 'Flumazenil'],
      oar: ['فيتامين K', 'النالوكسون', 'كبريتات البروتامين', 'فلومازينيل'],
      ans: 1,
      exen: 'Naloxone is a competitive opioid receptor antagonist that rapidly reverses respiratory depression.',
      exar: 'النالوكسون هو المضاد النوعي لمستقبلات الأفيونات ويعكس تثبيط التنفس بسرعة.',
    },
  ];
  q2Items.forEach((q, idx) => insertQuestion.run(q.id, 'q-2-pharm', idx, q.en, q.ar, JSON.stringify(q.oen), JSON.stringify(q.oar), q.ans, q.exen, q.exar));

  insertQuiz.run('q-3-mat', 'c-3-1-mat', 3, 1, 'Maternity & Newborn Quick Quiz', 'اختبار سريع في تمريض الأمومة والوليد', 'Key clinical concepts for APGAR scoring and postpartum monitoring.', 'مفاهيم سريرية رئيسية لمقياس أبغار ومراقبة ما بعد الولادة.', 10, now);
  insertQuestion.run(
    'qq-3-1', 'q-3-mat', 0,
    'A newborn has a heart rate of 120 bpm, slow irregular cry, flexed extremities, grimace on suctioning, and pink body with blue hands/feet. What is the APGAR score?',
    'وليد لديه نبض قلب 120/دقيقة، بكاء ضعيف غير منتظم، أطراف مثنية، تجهم عند الشفط، جسم وردي وأطراف مزرقة. كم تكون درجة أبغار؟',
    JSON.stringify(['6', '7', '8', '9']),
    JSON.stringify(['6', '7', '8', '9']),
    1,
    'Appearance 1 + Pulse 2 + Grimace 1 + Activity 2 + Respiration 1 = 7.',
    'اللون 1 + النبض 2 + الانعكاس 1 + النشاط 2 + التنفس 1 = 7.'
  );

  insertQuiz.run('q-4-crit', 'c-4-1-crit', 4, 1, 'Critical Care ABG & Triage Review', 'مراجعة العناية المركزة وغازات الدم والفرز', 'Interpret acid-base imbalances and emergency priorities.', 'تفسير اضطرابات الحمض والقاعدة وأولويات الطوارئ.', 10, now);
  insertQuestion.run(
    'qq-4-1', 'q-4-crit', 0,
    'ABG results show pH 7.28, PaCO2 58 mmHg, HCO3- 24 mEq/L. What is the primary imbalance?',
    'أظهرت نتائج غازات الدم pH=7.28 و PaCO2=58 و HCO3-=24. ما هو الاضطراب الأساسي؟',
    JSON.stringify(['Metabolic acidosis', 'Respiratory acidosis (uncompensated)', 'Respiratory alkalosis', 'Metabolic alkalosis']),
    JSON.stringify(['حماض أيضي', 'حماض تنفسي غير معاوض', 'قلاء تنفسي', 'قلاء أيضي']),
    1,
    'Low pH (<7.35) with elevated PaCO2 (>45) and normal HCO3- indicates uncompensated respiratory acidosis.',
    'انخفاض pH مع ارتفاع PaCO2 وطبيعية HCO3- يدل على حماض تنفسي غير معاوض.'
  );

  // Welcome announcement
  db.prepare(`
    INSERT INTO announcements (id, title_en, title_ar, body_en, body_ar, target_stage, target_group, priority, created_at)
    VALUES (?, ?, ?, ?, ?, NULL, NULL, 'important', ?)
  `).run(
    'ann-welcome',
    'Welcome to NurseHub — College of Nursing, University of Kirkuk',
    'مرحباً بكم في NurseHub — كلية التمريض، جامعة كركوك',
    'All academic resources are organized by stage, semester, and group (A1–D2). Once your student account is approved by an administrator, your group lectures, timetable, quizzes, and stage chat room will unlock automatically.',
    'جميع المصادر الدراسية منظمة حسب المرحلة والفصل الدراسي والمجموعة (A1–D2). بعد موافقة الإدارة على حسابك، ستفتح محاضرات مجموعتك والجدول والاختبارات وغرفة محادثة مرحلتك تلقائياً.',
    now
  );
}
