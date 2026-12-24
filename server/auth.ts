import type { NextFunction, Request, Response } from 'express';
import path from 'node:path';
import { z } from 'zod';
import { ADMIN_PERMISSIONS, db, hashToken, type AdminPermission, type UserRole, type UserStatus } from './db.ts';

export const SESSION_COOKIE_NAME = 'studyhub_sid';

export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  permissions: AdminPermission[];
  stage: number | null;
  group_code: string | null;
  section: string | null;
  study_shift: 'morning' | 'evening';
  academic_year: string;
  status: UserStatus;
  student_id_code: string | null;
  avatar_url: string | null;
  bio: string;
  language: 'en' | 'ar';
  email_verified: boolean;
  auth_provider: 'password' | 'google';
  rep_stage: number | null;
  rep_section: string | null;
  rep_shift: 'morning' | 'evening' | null;
  created_at: string;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  tokenHash?: string;
  authSource?: 'bearer' | 'cookie';
}

export interface RawUserRow {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  permissions_json: string;
  stage: number | null;
  group_code: string | null;
  section?: string | null;
  study_shift?: string | null;
  academic_year?: string | null;
  status: UserStatus;
  student_id_code: string | null;
  avatar_url: string | null;
  bio?: string | null;
  language: 'en' | 'ar';
  email_verified?: number | null;
  auth_provider?: string | null;
  rep_stage?: number | null;
  rep_section?: string | null;
  rep_shift?: string | null;
  created_at: string;
}

export const USER_SELECT_COLS = `id, email, full_name, role, permissions_json, stage, group_code, section, study_shift, academic_year, status, student_id_code, avatar_url, bio, language, email_verified, auth_provider, rep_stage, rep_section, rep_shift, created_at`;

export function deriveSectionFromGroup(groupCode: string | null | undefined): string | null {
  if (!groupCode) return null;
  const first = groupCode.charAt(0).toUpperCase();
  return ['A', 'B', 'C', 'D'].includes(first) ? first : null;
}

export function serializeUser(row: RawUserRow): AuthUser {
  let permissions: AdminPermission[] = [];
  try {
    const parsed = JSON.parse(row.permissions_json);
    if (Array.isArray(parsed)) {
      permissions = parsed.filter((p): p is AdminPermission =>
        (ADMIN_PERMISSIONS as readonly string[]).includes(p)
      );
    }
  } catch {
    permissions = [];
  }
  if (row.role === 'super_admin') {
    permissions = [...ADMIN_PERMISSIONS];
  }
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
    permissions,
    stage: row.stage,
    group_code: row.group_code,
    section: row.section || deriveSectionFromGroup(row.group_code),
    study_shift: row.study_shift === 'evening' ? 'evening' : 'morning',
    academic_year: row.academic_year || '2026-2027',
    status: row.status,
    student_id_code: row.student_id_code,
    avatar_url: row.avatar_url,
    bio: row.bio || '',
    language: row.language === 'ar' ? 'ar' : 'en',
    email_verified: Boolean(row.email_verified),
    auth_provider: row.auth_provider === 'google' ? 'google' : 'password',
    rep_stage: row.rep_stage ?? null,
    rep_section: row.rep_section ?? null,
    rep_shift: row.rep_shift === 'morning' || row.rep_shift === 'evening' ? row.rep_shift : null,
    created_at: row.created_at,
  };
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function isSecureCookieRequest(req?: Request): boolean {
  if (!req) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (req.secure || proto.includes('https')) return true;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  // Only allow non-Secure Lax cookies for plain local HTTP dev/testing
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) {
    return false;
  }
  return true;
}

export function resolveRequestAppUrl(req: Request, fallbackPort = 3000): string {
  const configured = (process.env['APP_URL'] || `http://localhost:${fallbackPort}`).replace(/\/+$/, '');
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (rawHost) {
    const isTrustedHost =
      /^[a-z0-9-]+(\.[a-z0-9-]+)*\.run\.app$/i.test(rawHost) ||
      /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHost);
    if (isTrustedHost) {
      const proto = isSecureCookieRequest(req) ? 'https' : 'http';
      return `${proto}://${rawHost}`;
    }
  }
  return configured;
}

function isCrossSiteIframe(req?: Request): boolean {
  if (!req) return true;
  const dest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  return dest === 'iframe' || site === 'cross-site';
}

export function setSessionCookie(
  res: Response,
  rawToken: string,
  req?: Request,
  persistent = true
): void {
  const secure = isSecureCookieRequest(req);
  const maxAgeSec = 30 * 24 * 60 * 60;
  const expiresUtc = new Date(Date.now() + maxAgeSec * 1000).toUTCString();
  const maxAgePart = persistent ? `Max-Age=${maxAgeSec}; Expires=${expiresUtc}; ` : '';
  const usePartitionedNone = secure && isCrossSiteIframe(req);
  const flags = secure
    ? usePartitionedNone
      ? `Path=/; ${maxAgePart}HttpOnly; Secure; SameSite=None; Partitioned`
      : `Path=/; ${maxAgePart}HttpOnly; Secure; SameSite=Lax`
    : `Path=/; ${maxAgePart}HttpOnly; SameSite=Lax`;
  res.append('Set-Cookie', `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}; ${flags}`);
}

export function clearSessionCookie(res: Response, req?: Request): void {
  const secure = isSecureCookieRequest(req);
  const pastUtc = new Date(0).toUTCString();
  const usePartitionedNone = secure && isCrossSiteIframe(req);
  const flags = secure
    ? usePartitionedNone
      ? `Path=/; Max-Age=0; Expires=${pastUtc}; HttpOnly; Secure; SameSite=None; Partitioned`
      : `Path=/; Max-Age=0; Expires=${pastUtc}; HttpOnly; Secure; SameSite=Lax`
    : `Path=/; Max-Age=0; Expires=${pastUtc}; HttpOnly; SameSite=Lax`;
  res.append('Set-Cookie', `${SESSION_COOKIE_NAME}=; ${flags}`);
}

export function parseDeviceLabel(userAgent: string | undefined): string {
  const ua = (userAgent || '').toLowerCase();
  let os = 'Desktop';
  if (ua.includes('iphone')) os = 'iPhone';
  else if (ua.includes('ipad')) os = 'iPad';
  else if (ua.includes('android')) os = 'Android';
  else if (ua.includes('mac os')) os = 'macOS';
  else if (ua.includes('windows')) os = 'Windows';
  else if (ua.includes('linux')) os = 'Linux';

  let browser = 'Browser';
  if (ua.includes('edg/')) browser = 'Edge';
  else if (ua.includes('chrome') && !ua.includes('edg/')) browser = 'Chrome';
  else if (ua.includes('safari') && !ua.includes('chrome')) browser = 'Safari';
  else if (ua.includes('firefox')) browser = 'Firefox';

  return `${os} · ${browser}`;
}

export function maskIp(ip: string | undefined): string {
  if (!ip) return 'hidden';
  const clean = ip.replace(/^::ffff:/, '').trim();
  const parts = clean.split('.');
  if (parts.length === 4) {
    return `${parts[0]}.${parts[1]}.*.*`;
  }
  if (clean.includes(':')) {
    return clean.split(':').slice(0, 2).join(':') + '::*';
  }
  return 'hidden';
}

export function getUserFromToken(
  rawToken: string | undefined
): { user: AuthUser; tokenHash: string; expiresAt: string; isPersistent: boolean } | null {
  if (!rawToken || rawToken.length < 20) return null;
  const tokenHash = hashToken(rawToken);
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.full_name, u.role, u.permissions_json, u.stage, u.group_code,
              u.section, u.study_shift, u.academic_year, u.status, u.student_id_code, u.avatar_url,
              u.bio, u.language, u.email_verified, u.auth_provider, u.rep_stage, u.rep_section, u.rep_shift, u.created_at,
              s.expires_at AS session_expires_at, s.is_persistent AS session_is_persistent
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .get(tokenHash, nowIso) as unknown as
    | (RawUserRow & { session_expires_at: string; session_is_persistent: number | null })
    | undefined;

  if (!row) return null;
  return {
    user: serializeUser(row),
    tokenHash,
    expiresAt: row.session_expires_at,
    isPersistent: row.session_is_persistent !== 0,
  };
}

export function extractAuthToken(req: Request): { token: string; source: 'bearer' | 'cookie' } | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const t = header.slice(7).trim();
    if (t) return { token: t, source: 'bearer' };
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], source: 'cookie' };
  }
  return null;
}

export function extractBearerToken(req: Request): string | undefined {
  return extractAuthToken(req)?.token;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const extracted = extractAuthToken(req);
  if (!extracted) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  // CSRF check for cookie-authenticated state-changing requests
  if (
    extracted.source === 'cookie' &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())
  ) {
    const requestedWith = req.headers['x-requested-with'];
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
    let originOk = false;
    if (origin && host) {
      try {
        originOk = new URL(origin).host === host;
      } catch {
        originOk = false;
      }
    }
    if (!originOk && requestedWith !== 'StudyHub') {
      res.status(403).json({ error: 'Invalid request origin' });
      return;
    }
  }

  const found = getUserFromToken(extracted.token);
  if (!found) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  req.user = found.user;
  req.tokenHash = found.tokenHash;
  req.authSource = extracted.source;

  // Update session last seen gently and slide persistent session expiration
  try {
    const nowMs = Date.now();
    const expMs = new Date(found.expiresAt).getTime();
    if (found.isPersistent && expMs - nowMs < 25 * 24 * 60 * 60 * 1000) {
      const nextExpires = new Date(nowMs + 30 * 24 * 60 * 60 * 1000).toISOString();
      db.prepare(`UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?`).run(
        new Date(nowMs).toISOString(),
        nextExpires,
        found.tokenHash
      );
      if (extracted.source === 'cookie') {
        setSessionCookie(res, extracted.token, req, true);
      }
    } else {
      db.prepare(`UPDATE sessions SET last_seen_at = ? WHERE token_hash = ? AND (last_seen_at IS NULL OR last_seen_at < ?)`).run(
        new Date(nowMs).toISOString(),
        found.tokenHash,
        new Date(nowMs - 5 * 60 * 1000).toISOString()
      );
    }
  } catch {
    // non-fatal
  }

  next();
}

export function requireApproved(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if ((req.user.role === 'student' || req.user.role === 'class_rep') && req.user.status !== 'approved') {
    res.status(403).json({ error: 'Your account is awaiting administrator approval', status: req.user.status });
    return;
  }
  if (req.user.status === 'suspended' || req.user.status === 'rejected') {
    res.status(403).json({ error: 'Account access is restricted', status: req.user.status });
    return;
  }
  next();
}

export function isAdmin(user: AuthUser): boolean {
  return (user.role === 'admin' || user.role === 'super_admin') && user.status === 'approved';
}

export function isClassRep(user: AuthUser): boolean {
  return user.role === 'class_rep' && user.status === 'approved';
}

export function isRepOrAdmin(user: AuthUser): boolean {
  return isAdmin(user) || isClassRep(user);
}

export function hasPermission(user: AuthUser, perm: AdminPermission): boolean {
  if (!isAdmin(user)) return false;
  if (user.role === 'super_admin') return true;
  return user.permissions.includes(perm);
}

export function canManageStudentScope(
  actor: AuthUser,
  student: { stage: number | null; group_code: string | null; section?: string | null; study_shift?: string | null }
): boolean {
  if (actor.role === 'super_admin' && actor.status === 'approved') return true;
  if (isAdmin(actor) && (hasPermission(actor, 'manage_grades') || hasPermission(actor, 'manage_students'))) return true;
  if (isClassRep(actor)) {
    const repStage = actor.rep_stage ?? actor.stage;
    const repSection = actor.rep_section ?? deriveSectionFromGroup(actor.group_code);
    const repShift = actor.rep_shift ?? actor.study_shift;
    const stuSection = student.section ?? deriveSectionFromGroup(student.group_code);
    if (repStage && student.stage !== repStage) return false;
    if (repSection && stuSection !== repSection) return false;
    if (repShift && student.study_shift && student.study_shift !== repShift) return false;
    return true;
  }
  return false;
}

export function requireAdmin(perm?: AdminPermission) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user || !isAdmin(req.user)) {
      res.status(403).json({ error: 'Administrator access required' });
      return;
    }
    if (perm && !hasPermission(req.user, perm)) {
      res.status(403).json({ error: 'Insufficient administrator permission' });
      return;
    }
    next();
  };
}

export function requireAcademicManager(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (isAdmin(req.user) && (hasPermission(req.user, 'manage_grades') || hasPermission(req.user, 'manage_students') || req.user.role === 'super_admin')) {
    next();
    return;
  }
  if (isClassRep(req.user)) {
    next();
    return;
  }
  res.status(403).json({ error: 'Class representative or administrator access required' });
}

export function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'super_admin' || req.user.status !== 'approved') {
    res.status(403).json({ error: 'Super administrator access required' });
    return;
  }
  next();
}

export function isSafeHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function resolveSafeFile(baseDir: string, filename: string): string | null {
  if (!filename || filename.includes('\0') || filename.includes('/') || filename.includes('\\')) {
    return null;
  }
  const safeBase = path.resolve(baseDir);
  const resolved = path.resolve(safeBase, path.basename(filename));
  if (!resolved.startsWith(safeBase + path.sep)) {
    return null;
  }
  return resolved;
}

export const registerSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
  fullName: z.string().trim().min(3).max(120),
  stage: z.coerce.number().int().min(1).max(4),
  groupCode: z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2']),
  studyShift: z.enum(['morning', 'evening']).optional().default('morning'),
  academicYear: z.string().trim().max(20).optional().default('2026-2027'),
  studentIdCode: z.string().trim().max(40).optional().default(''),
  language: z.enum(['en', 'ar']).optional().default('en'),
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(128),
  portal: z.enum(['student', 'admin']).optional(),
  rememberMe: z.boolean().optional().default(true),
});

export const claimAdminSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
  fullName: z.string().trim().min(3).max(120),
  bootstrapCode: z.string().trim().max(128).optional().default(''),
  language: z.enum(['en', 'ar']).optional().default('en'),
});

export const courseSchema = z.object({
  stage: z.coerce.number().int().min(1).max(4),
  semester: z.coerce.number().int().min(1).max(2),
  code: z.string().trim().min(2).max(20),
  nameEn: z.string().trim().min(2).max(120),
  nameAr: z.string().trim().min(2).max(120),
  instructor: z.string().trim().max(120).optional().default(''),
  credits: z.coerce.number().int().min(1).max(8).optional().default(2),
  descriptionEn: z.string().trim().max(600).optional().default(''),
  descriptionAr: z.string().trim().max(600).optional().default(''),
});

export const timetableSchema = z.object({
  stage: z.coerce.number().int().min(1).max(4),
  semester: z.coerce.number().int().min(1).max(2),
  groupCode: z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'ALL']),
  dayOfWeek: z.enum(['sun', 'mon', 'tue', 'wed', 'thu']),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  subjectNameEn: z.string().trim().min(2).max(120),
  subjectNameAr: z.string().trim().min(2).max(120),
  room: z.string().trim().max(80).optional().default(''),
  instructor: z.string().trim().max(120).optional().default(''),
});

export const announcementSchema = z.object({
  titleEn: z.string().trim().min(2).max(140),
  titleAr: z.string().trim().min(2).max(140),
  bodyEn: z.string().trim().min(2).max(1500),
  bodyAr: z.string().trim().min(2).max(1500),
  targetStage: z.coerce.number().int().min(1).max(4).nullable().optional().default(null),
  targetGroup: z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2']).nullable().optional().default(null),
  priority: z.enum(['normal', 'important']).optional().default('normal'),
});

export const quizSchema = z.object({
  courseId: z.string().trim().min(1).max(80),
  stage: z.coerce.number().int().min(1).max(4),
  semester: z.coerce.number().int().min(1).max(2),
  titleEn: z.string().trim().min(2).max(140),
  titleAr: z.string().trim().min(2).max(140),
  descriptionEn: z.string().trim().max(500).optional().default(''),
  descriptionAr: z.string().trim().max(500).optional().default(''),
  timeLimitMin: z.coerce.number().int().min(1).max(180).optional().default(15),
  questions: z
    .array(
      z.object({
        questionEn: z.string().trim().min(2).max(500),
        questionAr: z.string().trim().min(2).max(500),
        optionsEn: z.array(z.string().trim().min(1).max(200)).min(2).max(5),
        optionsAr: z.array(z.string().trim().min(1).max(200)).min(2).max(5),
        correctIndex: z.coerce.number().int().min(0).max(4),
        explanationEn: z.string().trim().max(500).optional().default(''),
        explanationAr: z.string().trim().max(500).optional().default(''),
      })
    )
    .min(1)
    .max(50),
});
