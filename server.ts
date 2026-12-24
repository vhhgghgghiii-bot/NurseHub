import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  ADMIN_PERMISSIONS,
  AVATARS_DIR,
  LECTURES_DIR,
  TIMETABLES_DIR,
  db,
  hashPassword,
  hashToken,
  initSchema,
  verifyPassword,
  writeAuditLog,
  type AdminPermission,
} from './server/db.ts';
import {
  SESSION_COOKIE_NAME,
  USER_SELECT_COLS,
  announcementSchema,
  claimAdminSchema,
  clearSessionCookie,
  courseSchema,
  deriveSectionFromGroup,
  getUserFromToken,
  hasPermission,
  isAdmin,
  isSafeHttpUrl,
  loginSchema,
  maskIp,
  parseCookieHeader,
  parseDeviceLabel,
  quizSchema,
  registerSchema,
  requireAdmin,
  requireApproved,
  requireAuth,
  requireSuperAdmin,
  resolveSafeFile,
  serializeUser,
  setSessionCookie,
  timetableSchema,
  type AuthUser,
  type AuthedRequest,
  type RawUserRow,
} from './server/auth.ts';
import { canUserAccessConversation, createStudyHubRouter } from './server/studyhub.ts';
import { createAiRouter } from './server/ai.ts';
import { z } from 'zod';

initSchema();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

// Minimal security headers without breaking AI Studio iframe embedding
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// ---- Multer disk storage with safe random filenames & strict MIME checks ----
function makeUploader(destDir: string, allowedMimes: string[], maxBytes: number, fallbackExt: Record<string, string>) {
  return multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, destDir),
      filename: (_req, file, cb) => {
        const ext = fallbackExt[file.mimetype] || '.bin';
        cb(null, `${crypto.randomUUID()}${ext}`);
      },
    }),
    limits: { fileSize: maxBytes },
    fileFilter: (_req, file, cb) => {
      if (allowedMimes.includes(file.mimetype)) {
        cb(null, true);
      } else {
        cb(new Error(`Unsupported file type: ${file.mimetype}`));
      }
    },
  });
}

const uploadPdf = makeUploader(
  LECTURES_DIR,
  ['application/pdf'],
  25 * 1024 * 1024,
  { 'application/pdf': '.pdf' }
);

const uploadTimetableImage = makeUploader(
  TIMETABLES_DIR,
  ['image/png', 'image/jpeg', 'image/webp'],
  8 * 1024 * 1024,
  { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' }
);

const uploadAvatar = makeUploader(
  AVATARS_DIR,
  ['image/png', 'image/jpeg', 'image/webp'],
  4 * 1024 * 1024,
  { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' }
);

// ---- WebSocket real-time hub ----
interface WsClient {
  ws: WebSocket;
  user: AuthUser;
}

const wsClients = new Set<WsClient>();

function broadcastChatMessage(roomId: string, payload: unknown): void {
  const encoded = JSON.stringify({ type: 'chat:message', roomId, message: payload });
  for (const client of wsClients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    const u = client.user;
    if (roomId === 'admin-private') {
      if (hasPermission(u, 'access_admin_chat')) {
        client.ws.send(encoded);
      }
    } else if (roomId.startsWith('stage-')) {
      const stageNum = Number(roomId.replace('stage-', ''));
      if (isAdmin(u) || (u.status === 'approved' && u.stage === stageNum)) {
        client.ws.send(encoded);
      }
    }
  }
}

function emitConversationMessage(conversationId: string, payload: unknown, participantIds: string[]): void {
  const encoded = JSON.stringify({ type: 'conv:message', conversationId, message: payload });
  const conv = db
    .prepare('SELECT id, type, title_en, title_ar, group_kind, stage, section, group_code, study_shift, course_id, updated_at FROM conversations WHERE id = ?')
    .get(conversationId) as
    | {
        id: string;
        type: 'direct' | 'group';
        title_en: string;
        title_ar: string;
        group_kind: 'stage' | 'section' | 'shift' | 'subject' | 'admin' | null;
        stage: number | null;
        section: string | null;
        group_code: string | null;
        study_shift: 'morning' | 'evening' | null;
        course_id: string | null;
        updated_at: string;
      }
    | undefined;
  if (!conv) return;

  for (const client of wsClients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    const u = client.user;
    if (conv.type === 'direct') {
      if (participantIds.includes(u.id)) {
        client.ws.send(encoded);
      }
    } else if (canUserAccessConversation(u, conv)) {
      client.ws.send(encoded);
    }
  }
}

function broadcastNotification(notif: {
  id: string;
  user_id: string | null;
  target_stage: number | null;
  target_group: string | null;
  role_scope: 'all' | 'student' | 'admin';
  type: string;
  title_en: string;
  title_ar: string;
  body_en: string;
  body_ar: string;
  created_at: string;
}): void {
  const encoded = JSON.stringify({ type: 'notification:new', notification: { ...notif, is_read: 0 } });
  for (const client of wsClients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    const u = client.user;
    if (notif.user_id && notif.user_id !== u.id) continue;
    if (notif.role_scope === 'admin' && !isAdmin(u)) continue;
    if (notif.role_scope === 'student' && u.role !== 'student' && u.role !== 'class_rep') continue;
    if (notif.target_stage && (u.role === 'student' || u.role === 'class_rep') && u.stage !== notif.target_stage) continue;
    if (notif.target_group && (u.role === 'student' || u.role === 'class_rep') && u.group_code !== notif.target_group) continue;
    if ((u.role === 'student' || u.role === 'class_rep') && u.status !== 'approved' && notif.type !== 'approval') continue;
    client.ws.send(encoded);
  }
}

function createNotification(params: {
  user_id?: string | null;
  target_stage?: number | null;
  target_group?: string | null;
  role_scope?: 'all' | 'student' | 'admin';
  type: 'lecture' | 'message' | 'announcement' | 'timetable' | 'approval';
  title_en: string;
  title_ar: string;
  body_en: string;
  body_ar: string;
}): void {
  const id = crypto.randomUUID();
  const created_at = new Date().toISOString();
  const notif = {
    id,
    user_id: params.user_id ?? null,
    target_stage: params.target_stage ?? null,
    target_group: params.target_group ?? null,
    role_scope: params.role_scope ?? 'all',
    type: params.type,
    title_en: params.title_en,
    title_ar: params.title_ar,
    body_en: params.body_en,
    body_ar: params.body_ar,
    created_at,
  };
  db.prepare(`
    INSERT INTO notifications (id, user_id, target_stage, target_group, role_scope, type, title_en, title_ar, body_en, body_ar, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    notif.id,
    notif.user_id,
    notif.target_stage,
    notif.target_group,
    notif.role_scope,
    notif.type,
    notif.title_en,
    notif.title_ar,
    notif.body_en,
    notif.body_ar,
    notif.created_at
  );
  broadcastNotification(notif);
}

function logLoginActivity(
  userId: string,
  req: Request,
  success: boolean,
  eventType: string
): void {
  try {
    const ua = String(req.headers['user-agent'] || '').slice(0, 240);
    const deviceLabel = parseDeviceLabel(ua);
    const ipMasked = maskIp(req.ip);
    db.prepare(`
      INSERT INTO login_activity (id, user_id, event_type, device_label, user_agent, ip_masked, success, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), userId, eventType, deviceLabel, ua, ipMasked, success ? 1 : 0, new Date().toISOString());
  } catch {
    // non-fatal
  }
}

function createSession(
  userId: string,
  req: Request,
  eventType = 'login_password',
  persistent = true
): string {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const ttlMs = persistent ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const expires = new Date(now.getTime() + ttlMs);
  const ua = String(req.headers['user-agent'] || '').slice(0, 240);
  const deviceLabel = parseDeviceLabel(ua);
  const ipMasked = maskIp(req.ip);

  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at, device_label, user_agent, ip_masked, last_seen_at, is_persistent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    tokenHash,
    userId,
    expires.toISOString(),
    now.toISOString(),
    deviceLabel,
    ua,
    ipMasked,
    now.toISOString(),
    persistent ? 1 : 0
  );

  logLoginActivity(userId, req, true, eventType);
  return rawToken;
}

function checkPortalMatch(role: string, portal: 'student' | 'admin' | undefined): string | null {
  if (!portal) return null;
  const isAdm = role === 'admin' || role === 'super_admin';
  if (portal === 'admin' && !isAdm) {
    return 'This account does not have administrator access. Please sign in through the Student Portal.';
  }
  if (portal === 'student' && isAdm) {
    return 'Administrator accounts must sign in through the Administrator Portal.';
  }
  return null;
}

function getAdminCount(): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS count FROM users WHERE role IN ('admin', 'super_admin')`)
    .get() as { count: number };
  return row.count;
}

function canUserAccessRoom(user: AuthUser, roomId: string): boolean {
  if (roomId === 'admin-private') {
    return hasPermission(user, 'access_admin_chat');
  }
  if (roomId === 'stage-1' || roomId === 'stage-2' || roomId === 'stage-3' || roomId === 'stage-4') {
    if (isAdmin(user)) return true;
    if (user.status !== 'approved' || !user.stage) return false;
    return roomId === `stage-${user.stage}`;
  }
  return false;
}

// =========================================================================
// AUTH & PROFILE ROUTES
// =========================================================================

app.get('/api/auth/bootstrap-status', (_req, res) => {
  const adminCount = getAdminCount();
  const requiresBootstrapCode = Boolean(process.env.ADMIN_BOOTSTRAP_CODE?.trim());
  res.json({
    needsAdminSetup: adminCount === 0,
    requiresBootstrapCode,
  });
});

app.post('/api/auth/claim-admin', (req, res) => {
  const parsed = claimAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input details' });
    return;
  }

  if (getAdminCount() > 0) {
    res.status(403).json({ error: 'Initial administrator has already been configured' });
    return;
  }

  const configuredCode = process.env.ADMIN_BOOTSTRAP_CODE?.trim() || '';
  if (configuredCode) {
    const provided = parsed.data.bootstrapCode || '';
    const a = Buffer.from(configuredCode);
    const b = Buffer.from(provided);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(403).json({ error: 'Invalid administrator setup code' });
      return;
    }
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(parsed.data.email);
  if (existing) {
    res.status(409).json({ error: 'Email is already registered' });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const hash = hashPassword(parsed.data.password);

  db.prepare(`
    INSERT INTO users (id, email, password_hash, full_name, role, permissions_json, status, language, approved_at, created_at)
    VALUES (?, ?, ?, ?, 'super_admin', ?, 'approved', ?, ?, ?)
  `).run(id, parsed.data.email.toLowerCase(), hash, parsed.data.fullName, JSON.stringify([...ADMIN_PERMISSIONS]), parsed.data.language, now, now);

  const rawToken = createSession(id, req, 'admin_setup', true);
  setSessionCookie(res, rawToken, req, true);
  const row = db.prepare(`SELECT ${USER_SELECT_COLS} FROM users WHERE id = ?`).get(id) as unknown as RawUserRow;

  res.status(201).json({ token: rawToken, user: serializeUser(row) });
});

app.post('/api/auth/register', (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete all required registration fields (password min 8 chars)' });
    return;
  }

  const emailLower = parsed.data.email.toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(emailLower);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const hash = hashPassword(parsed.data.password);
  const section = deriveSectionFromGroup(parsed.data.groupCode);

  db.prepare(`
    INSERT INTO users (id, email, password_hash, full_name, role, permissions_json, stage, group_code, section, study_shift, academic_year, status, student_id_code, language, created_at)
    VALUES (?, ?, ?, ?, 'student', '[]', ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
  `).run(
    id,
    emailLower,
    hash,
    parsed.data.fullName,
    parsed.data.stage,
    parsed.data.groupCode,
    section,
    parsed.data.studyShift,
    parsed.data.academicYear,
    parsed.data.studentIdCode || null,
    parsed.data.language,
    now
  );

  // Immediately generate initial 6-digit email verification code
  const rawCode = crypto.randomInt(100000, 999999).toString();
  const codeHash = crypto.createHash('sha256').update(`${id}:${rawCode}`).digest('hex');
  const expiresAt = new Date(Date.now() + 20 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO email_verifications (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    codeHash,
    id,
    expiresAt,
    now
  );

  createNotification({
    role_scope: 'admin',
    type: 'approval',
    title_en: 'New Student Registration',
    title_ar: 'تسجيل طالب جديد',
    body_en: `${parsed.data.fullName} requested access to Stage ${parsed.data.stage} · Group ${parsed.data.groupCode}.`,
    body_ar: `طلب ${parsed.data.fullName} الانضمام إلى المرحلة ${parsed.data.stage} · المجموعة ${parsed.data.groupCode}.`,
  });

  const rawToken = createSession(id, req, 'register_password', true);
  setSessionCookie(res, rawToken, req, true);
  const row = db.prepare(`SELECT ${USER_SELECT_COLS} FROM users WHERE id = ?`).get(id) as unknown as RawUserRow;
  const smtpConfigured = Boolean(process.env['SMTP_HOST']?.trim());

  res.status(201).json({
    token: rawToken,
    user: serializeUser(row),
    verificationCode: smtpConfigured ? undefined : rawCode,
    smtpConfigured,
  });
});

app.post('/api/auth/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email and password' });
    return;
  }

  const row = db
    .prepare(`SELECT ${USER_SELECT_COLS}, password_hash FROM users WHERE email = ?`)
    .get(parsed.data.email.toLowerCase()) as (RawUserRow & { password_hash: string }) | undefined;

  if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
    if (row) logLoginActivity(row.id, req, false, 'login_failed');
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  const portalError = checkPortalMatch(row.role, parsed.data.portal);
  if (portalError) {
    logLoginActivity(row.id, req, false, 'wrong_portal');
    res.status(403).json({ error: portalError });
    return;
  }

  const persistent = parsed.data.rememberMe !== false;
  const rawToken = createSession(row.id, req, 'login_password', persistent);
  setSessionCookie(res, rawToken, req, persistent);
  res.json({ token: rawToken, user: serializeUser(row), persistent });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  if (req.tokenHash) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.tokenHash);
  }
  clearSessionCookie(res, req);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

app.patch('/api/auth/profile', requireAuth, (req: AuthedRequest, res) => {
  const schema = z.object({
    fullName: z.string().trim().min(3).max(120).optional(),
    studentIdCode: z.string().trim().max(40).optional(),
    language: z.enum(['en', 'ar']).optional(),
    bio: z.string().trim().max(400).optional(),
    studyShift: z.enum(['morning', 'evening']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !req.user) {
    res.status(400).json({ error: 'Invalid profile update' });
    return;
  }

  const newName = parsed.data.fullName ?? req.user.full_name;
  const newLang = parsed.data.language ?? req.user.language;
  const newCode = parsed.data.studentIdCode !== undefined ? parsed.data.studentIdCode || null : req.user.student_id_code;
  const newBio = parsed.data.bio !== undefined ? parsed.data.bio : req.user.bio;
  const newShift = parsed.data.studyShift ?? req.user.study_shift;

  db.prepare('UPDATE users SET full_name = ?, language = ?, student_id_code = ?, bio = ?, study_shift = ? WHERE id = ?').run(
    newName,
    newLang,
    newCode,
    newBio,
    newShift,
    req.user.id
  );

  const row = db.prepare(`SELECT ${USER_SELECT_COLS} FROM users WHERE id = ?`).get(req.user.id) as unknown as RawUserRow;
  res.json({ user: serializeUser(row) });
});

app.post('/api/auth/avatar', requireAuth, (req: AuthedRequest, res) => {
  uploadAvatar.single('avatar')(req, res, (err) => {
    if (err || !req.file || !req.user) {
      res.status(400).json({ error: err?.message || 'Please upload a valid PNG, JPG, or WEBP image (max 4 MB)' });
      return;
    }
    const avatarUrl = `/api/media/avatars/${req.file.filename}`;
    db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(avatarUrl, req.user.id);

    const row = db.prepare(`SELECT ${USER_SELECT_COLS} FROM users WHERE id = ?`).get(req.user.id) as unknown as RawUserRow;
    res.json({ user: serializeUser(row) });
  });
});

app.get('/api/media/avatars/:filename', (req, res) => {
  const safePath = resolveSafeFile(AVATARS_DIR, String(req.params.filename || ''));
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).end();
    return;
  }
  res.sendFile(safePath);
});

// =========================================================================
// COURSES (4 STAGES × 2 SEMESTERS)
// =========================================================================

app.get('/api/courses', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const user = req.user!;
  const reqStage = req.query.stage ? Number(req.query.stage) : null;
  const reqSem = req.query.semester ? Number(req.query.semester) : null;

  const params: Array<string | number> = [];
  const clauses: string[] = [];

  if (!isAdmin(user)) {
    clauses.push('stage = ?');
    params.push(user.stage!);
  } else if (reqStage && reqStage >= 1 && reqStage <= 4) {
    clauses.push('stage = ?');
    params.push(reqStage);
  }

  if (reqSem && (reqSem === 1 || reqSem === 2)) {
    clauses.push('semester = ?');
    params.push(reqSem);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const courses = db
    .prepare(`SELECT * FROM courses ${where} ORDER BY stage ASC, semester ASC, code ASC`)
    .all(...params);

  res.json({ courses });
});

app.post('/api/courses', requireAuth, requireAdmin('manage_courses'), (req, res) => {
  const parsed = courseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid course fields' });
    return;
  }
  const d = parsed.data;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO courses (id, stage, semester, code, name_en, name_ar, instructor, credits, description_en, description_ar, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, d.stage, d.semester, d.code, d.nameEn, d.nameAr, d.instructor, d.credits, d.descriptionEn, d.descriptionAr, now);

  const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(id);
  res.status(201).json({ course });
});

app.delete('/api/courses/:id', requireAuth, requireAdmin('manage_courses'), (req, res) => {
  db.prepare('DELETE FROM courses WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// =========================================================================
// LECTURES, PDFS & SUMMARIES (STRICT GROUP ISOLATION)
// =========================================================================

app.get('/api/lectures', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const user = req.user!;
  const courseId = req.query.courseId ? String(req.query.courseId) : null;
  const fileType = req.query.fileType === 'pdf' || req.query.fileType === 'summary' ? req.query.fileType : null;
  const reqStage = req.query.stage ? Number(req.query.stage) : null;
  const reqSem = req.query.semester ? Number(req.query.semester) : null;
  const reqGroup = req.query.groupCode ? String(req.query.groupCode) : null;

  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (!isAdmin(user)) {
    // STRICT ISOLATION: Students and Class Reps ONLY see files assigned to their exact group OR stage-wide summaries marked 'ALL'
    clauses.push('l.stage = ?');
    params.push(user.stage!);
    clauses.push(`(l.group_code = ? OR (l.file_type = 'summary' AND l.group_code = 'ALL'))`);
    params.push(user.group_code!);
  } else {
    if (reqStage && reqStage >= 1 && reqStage <= 4) {
      clauses.push('l.stage = ?');
      params.push(reqStage);
    }
    if (reqGroup && ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'ALL'].includes(reqGroup)) {
      clauses.push('l.group_code = ?');
      params.push(reqGroup);
    }
  }

  if (reqSem && (reqSem === 1 || reqSem === 2)) {
    clauses.push('l.semester = ?');
    params.push(reqSem);
  }
  if (courseId) {
    clauses.push('l.course_id = ?');
    params.push(courseId);
  }
  if (fileType) {
    clauses.push('l.file_type = ?');
    params.push(fileType);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const lectures = db
    .prepare(`
      SELECT l.id, l.course_id, l.stage, l.semester, l.group_code, l.title_en, l.title_ar,
             l.file_type, l.summary_text_en, l.summary_text_ar, l.external_url,
             l.original_filename, l.file_size, l.created_at,
             CASE WHEN l.stored_filename IS NOT NULL THEN 1 ELSE 0 END AS has_local_file,
             c.code AS course_code, c.name_en AS course_name_en, c.name_ar AS course_name_ar
      FROM lectures l
      JOIN courses c ON c.id = l.course_id
      ${where}
      ORDER BY l.created_at DESC
      LIMIT 120
    `)
    .all(...params);

  res.json({ lectures });
});

app.post('/api/lectures', requireAuth, requireAdmin('manage_files'), (req: AuthedRequest, res) => {
  uploadPdf.single('file')(req, res, (err) => {
    if (err) {
      res.status(400).json({ error: err.message || 'Invalid PDF upload (max 25 MB)' });
      return;
    }

    const schema = z.object({
      courseId: z.string().trim().min(1),
      groupCode: z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'ALL']),
      titleEn: z.string().trim().min(2).max(160),
      titleAr: z.string().trim().min(2).max(160),
      fileType: z.enum(['pdf', 'summary']).default('pdf'),
      summaryTextEn: z.string().trim().max(4000).optional().default(''),
      summaryTextAr: z.string().trim().max(4000).optional().default(''),
      externalUrl: z.string().trim().max(500).optional().default(''),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      if (req.file) fs.unlink(req.file.path, () => {});
      res.status(400).json({ error: 'Please complete all required lecture fields' });
      return;
    }

    const d = parsed.data;
    const course = db.prepare('SELECT id, stage, semester, name_en, name_ar FROM courses WHERE id = ?').get(d.courseId) as
      | { id: string; stage: number; semester: number; name_en: string; name_ar: string }
      | undefined;

    if (!course) {
      if (req.file) fs.unlink(req.file.path, () => {});
      res.status(404).json({ error: 'Course not found' });
      return;
    }

    if (d.fileType === 'pdf' && d.groupCode === 'ALL') {
      if (req.file) fs.unlink(req.file.path, () => {});
      res.status(400).json({ error: 'PDF lectures must be assigned to a specific group (A1–D2)' });
      return;
    }

    let safeExternalUrl: string | null = null;
    if (d.externalUrl) {
      if (!isSafeHttpUrl(d.externalUrl)) {
        if (req.file) fs.unlink(req.file.path, () => {});
        res.status(400).json({ error: 'External link must start with http:// or https://' });
        return;
      }
      safeExternalUrl = d.externalUrl;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO lectures (
        id, course_id, stage, semester, group_code, title_en, title_ar,
        file_type, summary_text_en, summary_text_ar, external_url,
        stored_filename, original_filename, file_size, uploaded_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      course.id,
      course.stage,
      course.semester,
      d.groupCode,
      d.titleEn,
      d.titleAr,
      d.fileType,
      d.summaryTextEn,
      d.summaryTextAr,
      safeExternalUrl,
      req.file ? req.file.filename : null,
      req.file ? req.file.originalname : null,
      req.file ? req.file.size : 0,
      req.user!.id,
      now
    );

    createNotification({
      target_stage: course.stage,
      target_group: d.groupCode === 'ALL' ? null : d.groupCode,
      role_scope: 'student',
      type: 'lecture',
      title_en: d.fileType === 'pdf' ? `New Lecture (${d.groupCode})` : 'New Study Summary',
      title_ar: d.fileType === 'pdf' ? `محاضرة جديدة (${d.groupCode})` : 'ملخص دراسي جديد',
      body_en: `${d.titleEn} — ${course.name_en}`,
      body_ar: `${d.titleAr} — ${course.name_ar}`,
    });

    const created = db.prepare('SELECT * FROM lectures WHERE id = ?').get(id);
    res.status(201).json({ lecture: created });
  });
});

app.get('/api/files/:id/download', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const user = req.user!;
  const row = db
    .prepare('SELECT id, stage, group_code, stored_filename, original_filename FROM lectures WHERE id = ?')
    .get(String(req.params.id)) as
    | { id: string; stage: number; group_code: string; stored_filename: string | null; original_filename: string | null }
    | undefined;

  if (!row || !row.stored_filename) {
    res.status(404).json({ error: 'File not found' });
    return;
  }

  // Server-side group isolation enforcement
  if (!isAdmin(user)) {
    if (row.stage !== user.stage || (row.group_code !== user.group_code && row.group_code !== 'ALL')) {
      res.status(403).json({ error: 'You do not have permission to access another group file' });
      return;
    }
  }

  const safePath = resolveSafeFile(LECTURES_DIR, row.stored_filename);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'File missing on server' });
    return;
  }

  const safeDownloadName = (row.original_filename || 'lecture.pdf').replace(/[^\w.\- ()\u0600-\u06FF]/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
  res.sendFile(safePath);
});

app.delete('/api/lectures/:id', requireAuth, requireAdmin('manage_files'), (req, res) => {
  const row = db.prepare('SELECT stored_filename FROM lectures WHERE id = ?').get(String(req.params.id)) as
    | { stored_filename: string | null }
    | undefined;
  if (row?.stored_filename) {
    const safePath = resolveSafeFile(LECTURES_DIR, row.stored_filename);
    if (safePath && fs.existsSync(safePath)) {
      fs.unlink(safePath, () => {});
    }
  }
  db.prepare('DELETE FROM lectures WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// =========================================================================
// WEEKLY TIMETABLE & IMAGES
// =========================================================================

app.get('/api/timetable', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const user = req.user!;
  const reqStage = req.query.stage ? Number(req.query.stage) : null;
  const reqSem = req.query.semester ? Number(req.query.semester) : null;
  const reqGroup = req.query.groupCode ? String(req.query.groupCode) : null;

  const entryClauses: string[] = [];
  const entryParams: Array<string | number> = [];

  if (!isAdmin(user)) {
    entryClauses.push('stage = ?');
    entryParams.push(user.stage!);
    entryClauses.push(`(group_code = ? OR group_code = 'ALL')`);
    entryParams.push(user.group_code!);
  } else {
    if (reqStage && reqStage >= 1 && reqStage <= 4) {
      entryClauses.push('stage = ?');
      entryParams.push(reqStage);
    }
    if (reqGroup && ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'ALL'].includes(reqGroup)) {
      entryClauses.push(`(group_code = ? OR group_code = 'ALL')`);
      entryParams.push(reqGroup);
    }
  }

  if (reqSem && (reqSem === 1 || reqSem === 2)) {
    entryClauses.push('semester = ?');
    entryParams.push(reqSem);
  }

  const where = entryClauses.length ? `WHERE ${entryClauses.join(' AND ')}` : '';
  const entries = db
    .prepare(`SELECT * FROM timetable_entries ${where} ORDER BY CASE day_of_week WHEN 'sun' THEN 1 WHEN 'mon' THEN 2 WHEN 'tue' THEN 3 WHEN 'wed' THEN 4 WHEN 'thu' THEN 5 END, start_time ASC`)
    .all(...entryParams);

  const images = db
    .prepare(`SELECT id, stage, semester, group_code, title_en, title_ar, created_at FROM timetable_images ${where} ORDER BY created_at DESC LIMIT 20`)
    .all(...entryParams);

  res.json({ entries, images });
});

app.post('/api/timetable', requireAuth, requireAdmin('manage_timetable'), (req, res) => {
  const parsed = timetableSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid timetable entry' });
    return;
  }
  const d = parsed.data;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO timetable_entries (id, stage, semester, group_code, day_of_week, start_time, end_time, subject_name_en, subject_name_ar, room, instructor, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, d.stage, d.semester, d.groupCode, d.dayOfWeek, d.startTime, d.endTime, d.subjectNameEn, d.subjectNameAr, d.room, d.instructor, now);

  createNotification({
    target_stage: d.stage,
    target_group: d.groupCode === 'ALL' ? null : d.groupCode,
    role_scope: 'student',
    type: 'timetable',
    title_en: 'Timetable Updated',
    title_ar: 'تحديث الجدول الأسبوعي',
    body_en: `${d.subjectNameEn} (${d.startTime}–${d.endTime}) added for Stage ${d.stage} ${d.groupCode === 'ALL' ? 'all groups' : `Group ${d.groupCode}`}.`,
    body_ar: `تمت إضافة ${d.subjectNameAr} (${d.startTime}–${d.endTime}) للمرحلة ${d.stage}.`,
  });

  const entry = db.prepare('SELECT * FROM timetable_entries WHERE id = ?').get(id);
  res.status(201).json({ entry });
});

app.delete('/api/timetable/:id', requireAuth, requireAdmin('manage_timetable'), (req, res) => {
  db.prepare('DELETE FROM timetable_entries WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

app.post('/api/timetable/images', requireAuth, requireAdmin('manage_timetable'), (req: AuthedRequest, res) => {
  uploadTimetableImage.single('image')(req, res, (err) => {
    if (err || !req.file) {
      res.status(400).json({ error: err?.message || 'Please upload a valid PNG, JPG, or WEBP timetable image (max 8 MB)' });
      return;
    }

    const schema = z.object({
      stage: z.coerce.number().int().min(1).max(4),
      semester: z.coerce.number().int().min(1).max(2),
      groupCode: z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'ALL']),
      titleEn: z.string().trim().min(2).max(120),
      titleAr: z.string().trim().min(2).max(120),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      fs.unlink(req.file.path, () => {});
      res.status(400).json({ error: 'Invalid timetable image metadata' });
      return;
    }

    const d = parsed.data;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO timetable_images (id, stage, semester, group_code, title_en, title_ar, stored_filename, uploaded_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, d.stage, d.semester, d.groupCode, d.titleEn, d.titleAr, req.file.filename, req.user!.id, now);

    createNotification({
      target_stage: d.stage,
      target_group: d.groupCode === 'ALL' ? null : d.groupCode,
      role_scope: 'student',
      type: 'timetable',
      title_en: 'New Timetable Image Posted',
      title_ar: 'تم نشر صورة جدول جديدة',
      body_en: d.titleEn,
      body_ar: d.titleAr,
    });

    res.status(201).json({ image: { id, stage: d.stage, semester: d.semester, group_code: d.groupCode, title_en: d.titleEn, title_ar: d.titleAr, created_at: now } });
  });
});

app.get('/api/timetable/images/:id/file', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const user = req.user!;
  const row = db
    .prepare('SELECT stage, group_code, stored_filename FROM timetable_images WHERE id = ?')
    .get(String(req.params.id)) as { stage: number; group_code: string; stored_filename: string } | undefined;

  if (!row) {
    res.status(404).end();
    return;
  }
  if (!isAdmin(user) && (row.stage !== user.stage || (row.group_code !== user.group_code && row.group_code !== 'ALL'))) {
    res.status(403).end();
    return;
  }
  const safePath = resolveSafeFile(TIMETABLES_DIR, row.stored_filename);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).end();
    return;
  }
  res.sendFile(safePath);
});

app.delete('/api/timetable/images/:id', requireAuth, requireAdmin('manage_timetable'), (req, res) => {
  const row = db.prepare('SELECT stored_filename FROM timetable_images WHERE id = ?').get(String(req.params.id)) as
    | { stored_filename: string }
    | undefined;
  if (row?.stored_filename) {
    const safePath = resolveSafeFile(TIMETABLES_DIR, row.stored_filename);
    if (safePath && fs.existsSync(safePath)) {
      fs.unlink(safePath, () => {});
    }
  }
  db.prepare('DELETE FROM timetable_images WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// =========================================================================
// MCQ QUIZZES
// =========================================================================

app.get('/api/quizzes', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const user = req.user!;
  const reqStage = req.query.stage ? Number(req.query.stage) : null;
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (!isAdmin(user)) {
    clauses.push('q.stage = ?');
    params.push(user.stage!);
  } else if (reqStage && reqStage >= 1 && reqStage <= 4) {
    clauses.push('q.stage = ?');
    params.push(reqStage);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const quizzes = db
    .prepare(`
      SELECT q.*, c.code AS course_code, c.name_en AS course_name_en, c.name_ar AS course_name_ar,
             (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id) AS question_count,
             (SELECT MAX(score) FROM quiz_attempts qa WHERE qa.quiz_id = q.id AND qa.user_id = ?) AS best_score,
             (SELECT COUNT(*) FROM quiz_attempts qa WHERE qa.quiz_id = q.id AND qa.user_id = ?) AS attempt_count
      FROM quizzes q
      JOIN courses c ON c.id = q.course_id
      ${where}
      ORDER BY q.stage ASC, q.semester ASC, q.created_at DESC
    `)
    .all(user.id, user.id, ...params);

  res.json({ quizzes });
});

app.get('/api/quizzes/:id', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const user = req.user!;
  const quiz = db
    .prepare(`
      SELECT q.*, c.code AS course_code, c.name_en AS course_name_en, c.name_ar AS course_name_ar
      FROM quizzes q
      JOIN courses c ON c.id = q.course_id
      WHERE q.id = ?
    `)
    .get(String(req.params.id)) as { id: string; stage: number } | undefined;

  if (!quiz) {
    res.status(404).json({ error: 'Quiz not found' });
    return;
  }
  if (!isAdmin(user) && quiz.stage !== user.stage) {
    res.status(403).json({ error: 'This quiz is for another academic stage' });
    return;
  }

  const rawQuestions = db
    .prepare('SELECT id, sort_order, question_en, question_ar, options_en_json, options_ar_json FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC')
    .all(quiz.id) as Array<{
    id: string;
    sort_order: number;
    question_en: string;
    question_ar: string;
    options_en_json: string;
    options_ar_json: string;
  }>;

  const questions = rawQuestions.map((q) => ({
    id: q.id,
    question_en: q.question_en,
    question_ar: q.question_ar,
    options_en: JSON.parse(q.options_en_json) as string[],
    options_ar: JSON.parse(q.options_ar_json) as string[],
  }));

  res.json({ quiz, questions });
});

app.post('/api/quizzes/:id/submit', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const user = req.user!;
  const quiz = db.prepare('SELECT id, stage FROM quizzes WHERE id = ?').get(String(req.params.id)) as
    | { id: string; stage: number }
    | undefined;
  if (!quiz) {
    res.status(404).json({ error: 'Quiz not found' });
    return;
  }
  if (!isAdmin(user) && quiz.stage !== user.stage) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  const schema = z.object({
    answers: z.record(z.string(), z.number().int().min(0).max(5)),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid answers payload' });
    return;
  }

  const questions = db
    .prepare('SELECT id, correct_index, explanation_en, explanation_ar FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC')
    .all(quiz.id) as Array<{ id: string; correct_index: number; explanation_en: string; explanation_ar: string }>;

  let score = 0;
  const review = questions.map((q) => {
    const chosen = parsed.data.answers[q.id];
    const correct = chosen === q.correct_index;
    if (correct) score += 1;
    return {
      questionId: q.id,
      chosenIndex: chosen ?? -1,
      correctIndex: q.correct_index,
      isCorrect: correct,
      explanation_en: q.explanation_en,
      explanation_ar: q.explanation_ar,
    };
  });

  const attemptId = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO quiz_attempts (id, quiz_id, user_id, score, total, answers_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(attemptId, quiz.id, user.id, score, questions.length, JSON.stringify(parsed.data.answers), now);

  res.json({ attemptId, score, total: questions.length, review });
});

app.post('/api/quizzes', requireAuth, requireAdmin('manage_courses'), (req: AuthedRequest, res) => {
  const parsed = quizSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid quiz data' });
    return;
  }
  const d = parsed.data;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO quizzes (id, course_id, stage, semester, title_en, title_ar, description_en, description_ar, time_limit_min, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, d.courseId, d.stage, d.semester, d.titleEn, d.titleAr, d.descriptionEn, d.descriptionAr, d.timeLimitMin, req.user!.id, now);

  const insertQ = db.prepare(`
    INSERT INTO quiz_questions (id, quiz_id, sort_order, question_en, question_ar, options_en_json, options_ar_json, correct_index, explanation_en, explanation_ar)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  d.questions.forEach((q, idx) => {
    insertQ.run(
      crypto.randomUUID(),
      id,
      idx,
      q.questionEn,
      q.questionAr,
      JSON.stringify(q.optionsEn),
      JSON.stringify(q.optionsAr),
      Math.min(q.correctIndex, q.optionsEn.length - 1),
      q.explanationEn,
      q.explanationAr
    );
  });

  createNotification({
    target_stage: d.stage,
    role_scope: 'student',
    type: 'lecture',
    title_en: 'New MCQ Quiz Available',
    title_ar: 'اختبار MCQ جديد متاح',
    body_en: d.titleEn,
    body_ar: d.titleAr,
  });

  res.status(201).json({ id });
});

app.delete('/api/quizzes/:id', requireAuth, requireAdmin('manage_courses'), (req, res) => {
  db.prepare('DELETE FROM quizzes WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// =========================================================================
// REAL-TIME CHAT (STAGE ROOMS + PRIVATE ADMIN CHAT)
// =========================================================================

app.get('/api/chat/:roomId/messages', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const roomId = String(req.params.roomId);
  if (!canUserAccessRoom(req.user!, roomId)) {
    res.status(403).json({ error: 'You do not have access to this chat room' });
    return;
  }

  const messages = db
    .prepare(`
      SELECT m.id, m.room_id, m.sender_id, m.content, m.created_at,
             u.full_name AS sender_name, u.role AS sender_role, u.group_code AS sender_group, u.avatar_url AS sender_avatar
      FROM messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.room_id = ?
      ORDER BY m.created_at DESC
      LIMIT 80
    `)
    .all(roomId)
    .reverse();

  res.json({ roomId, messages });
});

app.post('/api/chat/:roomId/messages', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const roomId = String(req.params.roomId);
  const user = req.user!;
  if (!canUserAccessRoom(user, roomId)) {
    res.status(403).json({ error: 'You do not have access to this chat room' });
    return;
  }

  const schema = z.object({ content: z.string().trim().min(1).max(1500) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Message cannot be empty' });
    return;
  }

  const id = crypto.randomUUID();
  const created_at = new Date().toISOString();

  db.prepare(`INSERT INTO messages (id, room_id, sender_id, content, created_at) VALUES (?, ?, ?, ?, ?)`).run(
    id,
    roomId,
    user.id,
    parsed.data.content,
    created_at
  );

  const payload = {
    id,
    room_id: roomId,
    sender_id: user.id,
    sender_name: user.full_name,
    sender_role: user.role,
    sender_group: user.group_code,
    sender_avatar: user.avatar_url,
    content: parsed.data.content,
    created_at,
  };

  broadcastChatMessage(roomId, payload);

  if (roomId === 'admin-private') {
    createNotification({
      role_scope: 'admin',
      type: 'message',
      title_en: `Admin Chat · ${user.full_name}`,
      title_ar: `دردشة الإدارة · ${user.full_name}`,
      body_en: parsed.data.content.slice(0, 100),
      body_ar: parsed.data.content.slice(0, 100),
    });
  } else {
    const stageNum = Number(roomId.replace('stage-', ''));
    if (stageNum >= 1 && stageNum <= 4) {
      createNotification({
        target_stage: stageNum,
        role_scope: 'student',
        type: 'message',
        title_en: `Stage ${stageNum} Chat · ${user.full_name}`,
        title_ar: `دردشة المرحلة ${stageNum} · ${user.full_name}`,
        body_en: parsed.data.content.slice(0, 100),
        body_ar: parsed.data.content.slice(0, 100),
      });
    }
  }

  res.status(201).json({ message: payload });
});

// =========================================================================
// ANNOUNCEMENTS & NOTIFICATIONS
// =========================================================================

app.get('/api/announcements', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const user = req.user!;
  if (!isAdmin(user)) {
    const announcements = db
      .prepare(`
        SELECT * FROM announcements
        WHERE (target_stage IS NULL OR target_stage = ?)
          AND (target_group IS NULL OR target_group = ?)
        ORDER BY created_at DESC
        LIMIT 30
      `)
      .all(user.stage!, user.group_code!);
    res.json({ announcements });
    return;
  }
  const announcements = db.prepare('SELECT * FROM announcements ORDER BY created_at DESC LIMIT 50').all();
  res.json({ announcements });
});

app.post('/api/announcements', requireAuth, requireAdmin('manage_announcements'), (req: AuthedRequest, res) => {
  const parsed = announcementSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid announcement fields' });
    return;
  }
  const d = parsed.data;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO announcements (id, title_en, title_ar, body_en, body_ar, target_stage, target_group, priority, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, d.titleEn, d.titleAr, d.bodyEn, d.bodyAr, d.targetStage, d.targetGroup, d.priority, req.user!.id, now);

  createNotification({
    target_stage: d.targetStage,
    target_group: d.targetGroup,
    role_scope: 'all',
    type: 'announcement',
    title_en: d.titleEn,
    title_ar: d.titleAr,
    body_en: d.bodyEn.slice(0, 140),
    body_ar: d.bodyAr.slice(0, 140),
  });

  const announcement = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id);
  res.status(201).json({ announcement });
});

app.delete('/api/announcements/:id', requireAuth, requireAdmin('manage_announcements'), (req, res) => {
  db.prepare('DELETE FROM announcements WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  let notifications: unknown[] = [];

  if (isAdmin(user)) {
    notifications = db
      .prepare(`
        SELECT n.*,
               CASE WHEN nr.notification_id IS NOT NULL THEN 1 ELSE 0 END AS is_read
        FROM notifications n
        LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.user_id = ?
        WHERE (n.user_id IS NULL OR n.user_id = ?)
          AND n.role_scope IN ('all', 'admin')
        ORDER BY n.created_at DESC
        LIMIT 50
      `)
      .all(user.id, user.id);
  } else {
    notifications = db
      .prepare(`
        SELECT n.*,
               CASE WHEN nr.notification_id IS NOT NULL THEN 1 ELSE 0 END AS is_read
        FROM notifications n
        LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.user_id = ?
        WHERE (n.user_id = ? OR (
          n.user_id IS NULL
          AND n.role_scope IN ('all', 'student')
          AND (n.target_stage IS NULL OR n.target_stage = ?)
          AND (n.target_group IS NULL OR n.target_group = ?)
        ))
        ORDER BY n.created_at DESC
        LIMIT 40
      `)
      .all(user.id, user.id, user.stage!, user.group_code!);
  }

  res.json({ notifications });
});

app.post('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
  const now = new Date().toISOString();
  db.prepare(`INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)`).run(
    String(req.params.id),
    req.user!.id,
    now
  );
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const now = new Date().toISOString();
  const rows = isAdmin(user)
    ? (db.prepare(`SELECT id FROM notifications WHERE role_scope IN ('all', 'admin') LIMIT 100`).all() as Array<{ id: string }>)
    : (db
        .prepare(
          `SELECT id FROM notifications WHERE role_scope IN ('all', 'student') AND (user_id = ? OR ((target_stage IS NULL OR target_stage = ?) AND (target_group IS NULL OR target_group = ?))) LIMIT 100`
        )
        .all(user.id, user.stage!, user.group_code!) as Array<{ id: string }>);

  const stmt = db.prepare(`INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)`);
  for (const r of rows) {
    stmt.run(r.id, user.id, now);
  }
  res.json({ ok: true });
});

// =========================================================================
// ADMIN DASHBOARD & ROLE-BASED PERMISSIONS
// =========================================================================

app.get('/api/admin/overview', requireAuth, requireAdmin(), (_req, res) => {
  const pendingStudents = (db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role IN ('student', 'class_rep') AND status = 'pending'`).get() as { c: number }).c;
  const approvedStudents = (db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role IN ('student', 'class_rep') AND status = 'approved'`).get() as { c: number }).c;
  const totalCourses = (db.prepare(`SELECT COUNT(*) AS c FROM courses`).get() as { c: number }).c;
  const totalLectures = (db.prepare(`SELECT COUNT(*) AS c FROM lectures WHERE file_type = 'pdf'`).get() as { c: number }).c;
  const totalSummaries = (db.prepare(`SELECT COUNT(*) AS c FROM lectures WHERE file_type = 'summary'`).get() as { c: number }).c;
  const totalQuizzes = (db.prepare(`SELECT COUNT(*) AS c FROM quizzes`).get() as { c: number }).c;
  const totalAdmins = getAdminCount();

  res.json({
    pendingStudents,
    approvedStudents,
    totalCourses,
    totalLectures,
    totalSummaries,
    totalQuizzes,
    totalAdmins,
  });
});

app.get('/api/admin/students', requireAuth, requireAdmin('manage_students'), (req, res) => {
  const statusFilter = req.query.status ? String(req.query.status) : '';
  const stageFilter = req.query.stage ? Number(req.query.stage) : 0;

  const clauses = [`role IN ('student', 'class_rep')`];
  const params: Array<string | number> = [];

  if (['pending', 'approved', 'rejected', 'suspended'].includes(statusFilter)) {
    clauses.push('status = ?');
    params.push(statusFilter);
  }
  if (stageFilter >= 1 && stageFilter <= 4) {
    clauses.push('stage = ?');
    params.push(stageFilter);
  }

  const rows = db
    .prepare(
      `SELECT ${USER_SELECT_COLS}
       FROM users WHERE ${clauses.join(' AND ')}
       ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC
       LIMIT 200`
    )
    .all(...params) as unknown as RawUserRow[];

  res.json({ students: rows.map(serializeUser) });
});

app.patch('/api/admin/students/:id', requireAuth, requireAdmin('manage_students'), (req: AuthedRequest, res) => {
  const schema = z.object({
    status: z.enum(['pending', 'approved', 'rejected', 'suspended']).optional(),
    stage: z.coerce.number().int().min(1).max(4).optional(),
    groupCode: z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid student update' });
    return;
  }

  const targetId = String(req.params.id);
  const existing = db
    .prepare(`SELECT id, full_name, status, stage, group_code, role FROM users WHERE id = ? AND role IN ('student', 'class_rep')`)
    .get(targetId) as { id: string; full_name: string; status: string; stage: number; group_code: string; role: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Student not found' });
    return;
  }

  const newStatus = parsed.data.status ?? existing.status;
  const newStage = parsed.data.stage ?? existing.stage;
  const newGroup = parsed.data.groupCode ?? existing.group_code;
  const newSection = deriveSectionFromGroup(newGroup);
  const now = new Date().toISOString();

  db.prepare(`UPDATE users SET status = ?, stage = ?, group_code = ?, section = ?, approved_by = ?, approved_at = ? WHERE id = ?`).run(
    newStatus,
    newStage,
    newGroup,
    newSection,
    newStatus === 'approved' ? req.user!.id : null,
    newStatus === 'approved' ? now : null,
    targetId
  );

  writeAuditLog({
    actorId: req.user!.id,
    action: 'student.update',
    entityType: 'user',
    entityId: targetId,
    targetUserId: targetId,
    summary: `Updated ${existing.full_name}: ${existing.status}/${existing.stage}/${existing.group_code} -> ${newStatus}/${newStage}/${newGroup}`,
    before: { status: existing.status, stage: existing.stage, group: existing.group_code },
    after: { status: newStatus, stage: newStage, group: newGroup },
  });

  if (existing.status !== 'approved' && newStatus === 'approved') {
    createNotification({
      user_id: targetId,
      role_scope: 'student',
      type: 'approval',
      title_en: 'Account Approved',
      title_ar: 'تمت الموافقة على حسابك',
      body_en: `Welcome! You now have full access to Stage ${newStage} · Group ${newGroup}.`,
      body_ar: `مرحباً بك! تم تفعيل حسابك للمرحلة ${newStage} · المجموعة ${newGroup}.`,
    });
  }

  const updated = db.prepare(`SELECT ${USER_SELECT_COLS} FROM users WHERE id = ?`).get(targetId) as unknown as RawUserRow;
  res.json({ student: serializeUser(updated) });
});

app.get('/api/admin/admins', requireAuth, requireAdmin(), (_req, res) => {
  const rows = db
    .prepare(`SELECT ${USER_SELECT_COLS} FROM users WHERE role IN ('admin', 'super_admin') ORDER BY role DESC, created_at ASC`)
    .all() as unknown as RawUserRow[];
  res.json({ admins: rows.map(serializeUser) });
});

app.post('/api/admin/admins', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const schema = z.object({
    email: z.string().trim().email().max(160),
    password: z.string().min(8).max(128),
    fullName: z.string().trim().min(3).max(120),
    permissions: z.array(z.enum(ADMIN_PERMISSIONS)).min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid administrator details' });
    return;
  }

  const emailLower = parsed.data.email.toLowerCase();
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(emailLower)) {
    res.status(409).json({ error: 'Email already exists' });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const hash = hashPassword(parsed.data.password);
  const uniquePerms = Array.from(new Set(parsed.data.permissions)) as AdminPermission[];

  db.prepare(`
    INSERT INTO users (id, email, password_hash, full_name, role, permissions_json, status, language, approved_by, approved_at, created_at)
    VALUES (?, ?, ?, ?, 'admin', ?, 'approved', 'en', ?, ?, ?)
  `).run(id, emailLower, hash, parsed.data.fullName, JSON.stringify(uniquePerms), req.user!.id, now, now);

  const created = db.prepare(`SELECT ${USER_SELECT_COLS} FROM users WHERE id = ?`).get(id) as unknown as RawUserRow;
  res.status(201).json({ admin: serializeUser(created) });
});

app.patch('/api/admin/admins/:id', requireAuth, requireSuperAdmin, (req, res) => {
  const schema = z.object({
    permissions: z.array(z.enum(ADMIN_PERMISSIONS)).optional(),
    status: z.enum(['approved', 'suspended']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid admin update' });
    return;
  }

  const target = db.prepare(`SELECT id, role FROM users WHERE id = ? AND role = 'admin'`).get(String(req.params.id)) as
    | { id: string; role: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Administrator not found' });
    return;
  }

  if (parsed.data.permissions) {
    db.prepare('UPDATE users SET permissions_json = ? WHERE id = ?').run(JSON.stringify(Array.from(new Set(parsed.data.permissions))), target.id);
  }
  if (parsed.data.status) {
    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(parsed.data.status, target.id);
  }

  const updated = db.prepare(`SELECT ${USER_SELECT_COLS} FROM users WHERE id = ?`).get(target.id) as unknown as RawUserRow;
  res.json({ admin: serializeUser(updated) });
});

app.delete('/api/admin/admins/:id', requireAuth, requireSuperAdmin, (req, res) => {
  db.prepare(`DELETE FROM users WHERE id = ? AND role = 'admin'`).run(String(req.params.id));
  res.json({ ok: true });
});

// Mount StudyHub Social & Academic Expansion Router
app.use(
  '/api',
  createStudyHubRouter({
    emitConversationMessage,
    notify: createNotification,
  })
);
app.use('/api', createAiRouter());

// =========================================================================
// VITE DEV MIDDLEWARE / PRODUCTION STATIC & WEBSOCKET SERVER
// =========================================================================

async function startServer(): Promise<void> {
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    let clientRecord: WsClient | null = null;

    // Auto-authenticate via persistent HttpOnly session cookie if present
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies[SESSION_COOKIE_NAME]) {
      const found = getUserFromToken(cookies[SESSION_COOKIE_NAME]);
      if (found) {
        clientRecord = { ws, user: found.user };
        wsClients.add(clientRecord);
        ws.send(JSON.stringify({ type: 'auth:ok', userId: found.user.id }));
      }
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string; token?: string };
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          const found = getUserFromToken(msg.token);
          if (!found) {
            ws.send(JSON.stringify({ type: 'auth:error' }));
            ws.close();
            return;
          }
          if (clientRecord) wsClients.delete(clientRecord);
          clientRecord = { ws, user: found.user };
          wsClients.add(clientRecord);
          ws.send(JSON.stringify({ type: 'auth:ok', userId: found.user.id }));
        }
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on('close', () => {
      if (clientRecord) wsClients.delete(clientRecord);
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((req: Request, res: Response, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NurseHub server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NurseHub server:', err);
  process.exit(1);
});
