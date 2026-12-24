import crypto from 'node:crypto';
import fs from 'node:fs';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  CHAT_FILES_DIR,
  db,
  hashPassword,
  verifyPassword,
  writeAuditLog,
  type UserRole,
} from './db.ts';
import {
  USER_SELECT_COLS,
  canManageStudentScope,
  deriveSectionFromGroup,
  hasPermission,
  isAdmin,
  isClassRep,
  requireAcademicManager,
  requireAdmin,
  requireApproved,
  requireAuth,
  requireSuperAdmin,
  resolveSafeFile,
  serializeUser,
  type AuthUser,
  type AuthedRequest,
  type RawUserRow,
} from './auth.ts';

export interface StudyHubHooks {
  emitConversationMessage: (conversationId: string, payload: unknown, participantIds: string[]) => void;
  notify: (params: {
    user_id?: string | null;
    target_stage?: number | null;
    target_group?: string | null;
    role_scope?: 'all' | 'student' | 'admin';
    type: 'lecture' | 'message' | 'announcement' | 'timetable' | 'approval';
    title_en: string;
    title_ar: string;
    body_en: string;
    body_ar: string;
  }) => void;
}

const chatUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, CHAT_FILES_DIR),
    filename: (_req, file, cb) => {
      const extMap: Record<string, string> = {
        'application/pdf': '.pdf',
        'image/png': '.png',
        'image/jpeg': '.jpg',
        'image/webp': '.webp',
        'text/plain': '.txt',
      };
      cb(null, `${crypto.randomUUID()}${extMap[file.mimetype] || '.bin'}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error(`Unsupported attachment type: ${file.mimetype}`));
  },
});

interface ConvRow {
  id: string;
  type: 'direct' | 'group';
  title_en: string;
  title_ar: string;
  group_kind: 'stage' | 'section' | 'shift' | 'subject' | 'admin' | null;
  stage: number | null;
  section: string | null;
  group_code?: string | null;
  study_shift: 'morning' | 'evening' | null;
  course_id: string | null;
  updated_at: string;
}

export function canUserAccessConversation(user: AuthUser, conv: ConvRow): boolean {
  if (conv.type === 'direct') {
    const member = db
      .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(conv.id, user.id);
    return Boolean(member);
  }
  if (isAdmin(user)) {
    if (conv.group_kind === 'admin') return hasPermission(user, 'access_admin_chat');
    return true;
  }
  if (user.status !== 'approved') return false;
  if (conv.group_kind === 'admin') return false;
  if (conv.group_kind === 'subject') return false;
  if (conv.stage && user.stage !== conv.stage) return false;
  // Private subgroup room (e.g., B1 Private Group, B2 Private Group)
  if (conv.group_code) {
    return (user.group_code || '').toUpperCase() === conv.group_code.toUpperCase();
  }
  // Shared section room (e.g., B1 + B2 Shared Group)
  if (conv.group_kind === 'section' && conv.section) {
    const userSec = (user.section || deriveSectionFromGroup(user.group_code) || '').toUpperCase();
    return userSec === conv.section.toUpperCase();
  }
  // Morning / Evening shift room
  if (conv.group_kind === 'shift' && conv.study_shift) {
    return user.study_shift === conv.study_shift;
  }
  return true;
}

function isBlockedBetween(userA: string, userB: string): boolean {
  const row = db
    .prepare('SELECT 1 AS hit FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1')
    .get(userA, userB, userB, userA);
  return Boolean(row);
}

export function createStudyHubRouter(hooks: StudyHubHooks) {
  const router = express.Router();

  // =========================================================================
  // 1) ACCOUNT SECURITY: SESSIONS, LOGIN ACTIVITY, EMAIL VERIFICATION
  // =========================================================================

  router.get('/auth/sessions', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const rows = db
      .prepare(`SELECT token_hash, device_label, ip_masked, created_at, last_seen_at, expires_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_seen_at, created_at) DESC`)
      .all(user.id, new Date().toISOString()) as Array<{
      token_hash: string;
      device_label: string;
      ip_masked: string;
      created_at: string;
      last_seen_at: string | null;
      expires_at: string;
    }>;

    const sessions = rows.map((r) => ({
      id: r.token_hash.slice(0, 16),
      device_label: r.device_label,
      ip_masked: r.ip_masked,
      created_at: r.created_at,
      last_seen_at: r.last_seen_at || r.created_at,
      expires_at: r.expires_at,
      is_current: r.token_hash === req.tokenHash,
    }));

    res.json({ sessions });
  });

  router.delete('/auth/sessions/:sessionPrefix', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const prefix = String(req.params.sessionPrefix || '');
    if (prefix.length < 10) {
      res.status(400).json({ error: 'Invalid session id' });
      return;
    }
    const rows = db
      .prepare('SELECT token_hash FROM sessions WHERE user_id = ?')
      .all(user.id) as Array<{ token_hash: string }>;
    const match = rows.find((r) => r.token_hash.startsWith(prefix));
    if (!match) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    db.prepare('DELETE FROM sessions WHERE token_hash = ? AND user_id = ?').run(match.token_hash, user.id);
    res.json({ ok: true, revokedCurrent: match.token_hash === req.tokenHash });
  });

  router.get('/auth/login-activity', requireAuth, (req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare(`SELECT id, event_type, device_label, ip_masked, success, created_at FROM login_activity WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`)
      .all(req.user!.id);
    res.json({ activity: rows });
  });

  router.post('/auth/verify-email/request', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (user.email_verified) {
      res.json({ alreadyVerified: true });
      return;
    }
    const rawCode = crypto.randomInt(100000, 999999).toString();
    const tokenHash = crypto.createHash('sha256').update(`${user.id}:${rawCode}`).digest('hex');
    const now = new Date();
    const expires = new Date(now.getTime() + 20 * 60 * 1000);
    db.prepare('DELETE FROM email_verifications WHERE user_id = ?').run(user.id);
    db.prepare('INSERT INTO email_verifications (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
      tokenHash,
      user.id,
      expires.toISOString(),
      now.toISOString()
    );
    // Note: No paid SMTP provider configured, so return verification code cleanly in API response for self-hosted preview
    const smtpConfigured = Boolean(process.env.SMTP_HOST?.trim());
    res.json({
      sent: true,
      smtpConfigured,
      verificationCode: smtpConfigured ? undefined : rawCode,
      expiresAt: expires.toISOString(),
    });
  });

  router.post('/auth/verify-email/confirm', requireAuth, (req: AuthedRequest, res: Response) => {
    const schema = z.object({ code: z.string().trim().regex(/^\d{6}$/) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter the 6-digit verification code' });
      return;
    }
    const user = req.user!;
    const tokenHash = crypto.createHash('sha256').update(`${user.id}:${parsed.data.code}`).digest('hex');
    const row = db
      .prepare('SELECT token_hash FROM email_verifications WHERE token_hash = ? AND user_id = ? AND expires_at > ?')
      .get(tokenHash, user.id, new Date().toISOString());
    if (!row) {
      res.status(400).json({ error: 'Invalid or expired verification code' });
      return;
    }
    db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(user.id);
    db.prepare('DELETE FROM email_verifications WHERE user_id = ?').run(user.id);
    const updated = db.prepare(`SELECT ${USER_SELECT_COLS} FROM users WHERE id = ?`).get(user.id) as unknown as RawUserRow;
    res.json({ user: serializeUser(updated) });
  });

  router.post('/auth/sessions/revoke-others', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const result = db
      .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
      .run(user.id, req.tokenHash || '');
    res.json({ ok: true, revokedCount: Number(result.changes || 0) });
  });

  router.post('/auth/change-password', requireAuth, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      currentPassword: z.string().min(1).max(128),
      newPassword: z.string().min(8).max(128),
      revokeOtherSessions: z.boolean().optional().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'New password must be at least 8 characters' });
      return;
    }
    const user = req.user!;
    const row = db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(user.id) as { password_hash: string } | undefined;
    if (!row || !verifyPassword(parsed.data.currentPassword, row.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect' });
      return;
    }
    const newHash = hashPassword(parsed.data.newPassword);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, user.id);
    if (parsed.data.revokeOtherSessions) {
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(user.id, req.tokenHash || '');
    }
    res.json({ ok: true });
  });

  router.post('/auth/forgot-password/request', (req: Request, res: Response) => {
    const schema = z.object({ email: z.string().trim().email().max(180) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid email address' });
      return;
    }
    const emailLower = parsed.data.email.toLowerCase();
    const userRow = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(emailLower) as { id: string } | undefined;
    const smtpConfigured = Boolean(process.env.SMTP_HOST?.trim());

    // Always return neutral response if account does not exist (prevents email enumeration)
    if (!userRow) {
      res.json({
        sent: true,
        smtpConfigured,
        message: 'If an account matches this email, a 6-digit reset code has been generated.',
      });
      return;
    }

    const rawCode = crypto.randomInt(100000, 999999).toString();
    const tokenHash = crypto.createHash('sha256').update(`${userRow.id}:${rawCode}`).digest('hex');
    const now = new Date();
    const expires = new Date(now.getTime() + 15 * 60 * 1000);
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(userRow.id);
    db.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
      tokenHash,
      userRow.id,
      expires.toISOString(),
      now.toISOString()
    );
    try {
      db.prepare(
        `INSERT INTO login_activity (id, user_id, event_type, device_label, user_agent, ip_masked, success, created_at)
         VALUES (?, ?, 'password_reset_requested', ?, ?, ?, 1, ?)`
      ).run(
        crypto.randomUUID(),
        userRow.id,
        'Password Reset',
        String(req.headers['user-agent'] || '').slice(0, 240),
        'hidden',
        now.toISOString()
      );
    } catch {
      // non-fatal
    }

    res.json({
      sent: true,
      smtpConfigured,
      resetCode: smtpConfigured ? undefined : rawCode,
      expiresAt: expires.toISOString(),
      message: 'If an account matches this email, a 6-digit reset code has been generated.',
    });
  });

  router.post('/auth/forgot-password/confirm', (req: Request, res: Response) => {
    const schema = z.object({
      email: z.string().trim().email().max(180),
      code: z.string().trim().regex(/^\d{6}$/),
      newPassword: z.string().min(8).max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter your email, 6-digit reset code, and a new password (min 8 chars)' });
      return;
    }
    const emailLower = parsed.data.email.toLowerCase();
    const userRow = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(emailLower) as { id: string } | undefined;
    if (!userRow) {
      res.status(400).json({ error: 'Invalid or expired reset code' });
      return;
    }

    const tokenHash = crypto.createHash('sha256').update(`${userRow.id}:${parsed.data.code}`).digest('hex');
    const row = db
      .prepare('SELECT token_hash FROM password_resets WHERE token_hash = ? AND user_id = ? AND expires_at > ?')
      .get(tokenHash, userRow.id, new Date().toISOString());
    if (!row) {
      res.status(400).json({ error: 'Invalid or expired reset code' });
      return;
    }

    const newHash = hashPassword(parsed.data.newPassword);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, userRow.id);
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(userRow.id);
    // Revoke all existing sessions after a password reset
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userRow.id);
    try {
      db.prepare(
        `INSERT INTO login_activity (id, user_id, event_type, device_label, user_agent, ip_masked, success, created_at)
         VALUES (?, ?, 'password_reset_completed', ?, ?, ?, 1, ?)`
      ).run(
        crypto.randomUUID(),
        userRow.id,
        'Password Reset',
        String(req.headers['user-agent'] || '').slice(0, 240),
        'hidden',
        new Date().toISOString()
      );
    } catch {
      // non-fatal
    }

    res.json({ ok: true });
  });

  // =========================================================================
  // 2) STUDENTS DIRECTORY (PRIVACY-SAFE — NO EMAIL, NO GRADES, NO LOGIN DATA)
  // =========================================================================

  router.get('/students/directory', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const stageFilter = req.query.stage ? Number(req.query.stage) : null;
    const search = req.query.q ? String(req.query.q).trim().toLowerCase() : '';

    const clauses = [`status = 'approved'`];
    const params: Array<string | number> = [];

    if (!isAdmin(me)) {
      // Students see classmates in their own stage plus class reps / admins for messaging
      clauses.push(`(stage = ? OR role IN ('class_rep', 'admin', 'super_admin'))`);
      params.push(me.stage!);
    } else if (stageFilter && stageFilter >= 1 && stageFilter <= 4) {
      clauses.push(`stage = ?`);
      params.push(stageFilter);
    }

    if (search) {
      clauses.push(`(LOWER(full_name) LIKE ? OR LOWER(COALESCE(student_id_code, '')) LIKE ?)`);
      params.push(`%${search}%`, `%${search}%`);
    }

    // Strict privacy: NEVER expose email, login activity, IP, grades, or attendance in directory
    const rows = db
      .prepare(`
        SELECT u.id, u.full_name, u.role, u.stage, u.group_code, u.section, u.study_shift,
               u.academic_year, u.student_id_code, u.avatar_url, u.bio,
               u.rep_stage, u.rep_section, u.rep_shift,
               COALESCE((SELECT SUM(a.points) FROM achievements a WHERE a.user_id = u.id), 0) AS points,
               CASE WHEN EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = ? AND b.blocked_id = u.id) THEN 1 ELSE 0 END AS is_blocked
        FROM users u
        WHERE ${clauses.join(' AND ')}
        ORDER BY CASE u.role WHEN 'super_admin' THEN 1 WHEN 'admin' THEN 2 WHEN 'class_rep' THEN 3 ELSE 4 END, u.full_name ASC
        LIMIT 200
      `)
      .all(me.id, ...params);

    res.json({ directory: rows });
  });

  // =========================================================================
  // 3) MESSENGER-STYLE PRIVATE CONVERSATIONS & ACADEMIC GROUP DISCUSSIONS
  // =========================================================================

  router.get('/conversations', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const unreadOnly = req.query.unreadOnly === '1';

    // Direct conversations user participates in
    const directRows = db
      .prepare(`
        SELECT c.id, c.type, c.title_en, c.title_ar, c.group_kind, c.stage, c.section, c.study_shift, c.course_id, c.updated_at,
               cm.last_read_at, cm.member_role,
               other.id AS peer_id, other.full_name AS peer_name, other.role AS peer_role,
               other.avatar_url AS peer_avatar, other.stage AS peer_stage, other.group_code AS peer_group,
               other.study_shift AS peer_shift
        FROM conversations c
        JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
        LEFT JOIN conversation_members cm2 ON cm2.conversation_id = c.id AND cm2.user_id != ?
        LEFT JOIN users other ON other.id = cm2.user_id
        WHERE c.type = 'direct'
        ORDER BY c.updated_at DESC
      `)
      .all(user.id, user.id) as Array<Record<string, unknown>>;

    const allGroups = db
      .prepare(`
        SELECT * FROM conversations
        WHERE type = 'group'
          AND group_kind IN ('admin', 'section', 'shift')
        ORDER BY
          CASE group_kind WHEN 'admin' THEN 0 WHEN 'section' THEN 1 WHEN 'shift' THEN 2 ELSE 3 END,
          stage ASC,
          CASE WHEN group_code IS NOT NULL THEN 0 ELSE 1 END,
          group_code ASC,
          study_shift ASC,
          title_en ASC
      `)
      .all() as unknown as ConvRow[];

    const allowedGroups = allGroups.filter((g) => canUserAccessConversation(user, g));

    const getLastMsg = db.prepare(`
      SELECT m.id, m.content, m.attachment_original_name, m.created_at, m.is_deleted, u.full_name AS sender_name
      FROM dm_messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ?
      ORDER BY m.created_at DESC
      LIMIT 1
    `);

    const getUnread = db.prepare(`
      SELECT COUNT(*) AS cnt FROM dm_messages
      WHERE conversation_id = ? AND sender_id != ? AND is_deleted = 0
        AND (? IS NULL OR created_at > ?)
    `);

    const getMemberMeta = db.prepare(`SELECT last_read_at, member_role FROM conversation_members WHERE conversation_id = ? AND user_id = ?`);

    const direct = directRows.map((d) => {
      const convId = String(d.id);
      const lastRead = (d.last_read_at as string | null) ?? null;
      const lastMsg = getLastMsg.get(convId) as Record<string, unknown> | undefined;
      const unread = (getUnread.get(convId, user.id, lastRead, lastRead) as { cnt: number }).cnt;
      return {
        ...d,
        last_message: lastMsg || null,
        unread_count: unread,
        is_blocked: d.peer_id ? isBlockedBetween(user.id, String(d.peer_id)) : false,
      };
    });

    const groups = allowedGroups.map((g) => {
      const meta = getMemberMeta.get(g.id, user.id) as { last_read_at: string | null; member_role: string } | undefined;
      const lastRead = meta?.last_read_at ?? null;
      const lastMsg = getLastMsg.get(g.id) as Record<string, unknown> | undefined;
      const unread = (getUnread.get(g.id, user.id, lastRead, lastRead) as { cnt: number }).cnt;
      // Count eligible members accurately
      let memberCount = 0;
      if (g.group_kind === 'admin') {
        memberCount = (db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role IN ('admin', 'super_admin') AND status = 'approved'`).get() as { c: number }).c;
      } else if (g.group_code && g.stage) {
        memberCount = (db.prepare(`SELECT COUNT(*) AS c FROM users WHERE status = 'approved' AND stage = ? AND UPPER(group_code) = ?`).get(g.stage, g.group_code.toUpperCase()) as { c: number }).c;
      } else if (g.group_kind === 'section' && g.stage && g.section) {
        memberCount = (db.prepare(`SELECT COUNT(*) AS c FROM users WHERE status = 'approved' AND stage = ? AND (section = ? OR UPPER(SUBSTR(group_code,1,1)) = ?)`).get(g.stage, g.section, g.section) as { c: number }).c;
      } else if (g.group_kind === 'shift' && g.stage && g.study_shift) {
        memberCount = (db.prepare(`SELECT COUNT(*) AS c FROM users WHERE status = 'approved' AND stage = ? AND study_shift = ?`).get(g.stage, g.study_shift) as { c: number }).c;
      } else if (g.stage) {
        memberCount = (db.prepare(`SELECT COUNT(*) AS c FROM users WHERE status = 'approved' AND stage = ?`).get(g.stage) as { c: number }).c;
      }
      return {
        ...g,
        member_role: meta?.member_role || (isAdmin(user) ? 'admin' : isClassRep(user) && g.stage === user.stage ? 'moderator' : 'member'),
        member_count: memberCount,
        last_message: lastMsg || null,
        unread_count: unread,
      };
    });

    const totalUnread = [...direct, ...groups].reduce((acc, item) => acc + Number(item.unread_count || 0), 0);

    res.json({
      direct: unreadOnly ? direct.filter((d) => d.unread_count > 0) : direct,
      groups: unreadOnly ? groups.filter((g) => g.unread_count > 0) : groups,
      totalUnread,
    });
  });

  router.post('/conversations/direct', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const schema = z.object({ targetUserId: z.string().trim().min(1).max(80) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Target user is required' });
      return;
    }
    const me = req.user!;
    const targetId = parsed.data.targetUserId;
    if (targetId === me.id) {
      res.status(400).json({ error: 'Cannot start a conversation with yourself' });
      return;
    }
    const target = db.prepare(`SELECT id, full_name, status, role FROM users WHERE id = ? AND status = 'approved'`).get(targetId) as
      | { id: string; full_name: string; status: string; role: string }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Recipient not found or not approved' });
      return;
    }
    if (isBlockedBetween(me.id, targetId)) {
      res.status(403).json({ error: 'Messaging is unavailable due to block settings' });
      return;
    }

    // Reuse existing 1:1 conversation if found
    const existing = db
      .prepare(`
        SELECT c.id FROM conversations c
        JOIN conversation_members m1 ON m1.conversation_id = c.id AND m1.user_id = ?
        JOIN conversation_members m2 ON m2.conversation_id = c.id AND m2.user_id = ?
        WHERE c.type = 'direct'
        LIMIT 1
      `)
      .get(me.id, targetId) as { id: string } | undefined;

    if (existing) {
      res.json({ conversationId: existing.id });
      return;
    }

    const id = `dm-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO conversations (id, type, title_en, title_ar, created_by, created_at, updated_at) VALUES (?, 'direct', '', '', ?, ?, ?)`).run(id, me.id, now, now);
    const addMember = db.prepare(`INSERT INTO conversation_members (conversation_id, user_id, member_role, last_read_at, joined_at) VALUES (?, ?, 'member', ?, ?)`);
    addMember.run(id, me.id, now, now);
    addMember.run(id, targetId, null, now);

    res.status(201).json({ conversationId: id });
  });

  router.get('/conversations/:id/members', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(String(req.params.id)) as unknown as ConvRow | undefined;
    if (!conv || !canUserAccessConversation(req.user!, conv)) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    let members: unknown[] = [];
    if (conv.type === 'direct') {
      members = db
        .prepare(`SELECT u.id, u.full_name, u.role, u.avatar_url, u.stage, u.group_code, u.study_shift, cm.member_role FROM conversation_members cm JOIN users u ON u.id = cm.user_id WHERE cm.conversation_id = ?`)
        .all(conv.id);
    } else if (conv.group_kind === 'admin') {
      members = db
        .prepare(`SELECT id, full_name, role, avatar_url, stage, group_code, study_shift, 'admin' AS member_role FROM users WHERE role IN ('admin', 'super_admin') AND status = 'approved' ORDER BY full_name ASC`)
        .all();
    } else if (conv.group_code && conv.stage) {
      members = db
        .prepare(`SELECT id, full_name, role, avatar_url, stage, group_code, study_shift, CASE WHEN role IN ('admin','super_admin') THEN 'admin' WHEN role='class_rep' THEN 'moderator' ELSE 'member' END AS member_role FROM users WHERE status = 'approved' AND (role IN ('admin','super_admin') OR (stage = ? AND UPPER(group_code) = ?)) ORDER BY role DESC, full_name ASC`)
        .all(conv.stage, conv.group_code.toUpperCase());
    } else if (conv.group_kind === 'section' && conv.stage && conv.section) {
      members = db
        .prepare(`SELECT id, full_name, role, avatar_url, stage, group_code, study_shift, CASE WHEN role IN ('admin','super_admin') THEN 'admin' WHEN role='class_rep' THEN 'moderator' ELSE 'member' END AS member_role FROM users WHERE status = 'approved' AND (role IN ('admin','super_admin') OR (stage = ? AND (section = ? OR UPPER(SUBSTR(group_code,1,1)) = ?))) ORDER BY role DESC, full_name ASC`)
        .all(conv.stage, conv.section, conv.section);
    } else if (conv.group_kind === 'shift' && conv.stage && conv.study_shift) {
      members = db
        .prepare(`SELECT id, full_name, role, avatar_url, stage, group_code, study_shift, CASE WHEN role IN ('admin','super_admin') THEN 'admin' WHEN role='class_rep' THEN 'moderator' ELSE 'member' END AS member_role FROM users WHERE status = 'approved' AND (role IN ('admin','super_admin') OR (stage = ? AND study_shift = ?)) ORDER BY role DESC, full_name ASC`)
        .all(conv.stage, conv.study_shift);
    } else if (conv.stage) {
      members = db
        .prepare(`SELECT id, full_name, role, avatar_url, stage, group_code, study_shift, CASE WHEN role IN ('admin','super_admin') THEN 'admin' WHEN role='class_rep' THEN 'moderator' ELSE 'member' END AS member_role FROM users WHERE status = 'approved' AND (role IN ('admin','super_admin') OR stage = ?) ORDER BY role DESC, full_name ASC`)
        .all(conv.stage);
    }

    res.json({ members });
  });

  router.get('/conversations/:id/messages', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(String(req.params.id)) as unknown as ConvRow | undefined;
    if (!conv || !canUserAccessConversation(me, conv)) {
      res.status(403).json({ error: 'You do not have permission to view this conversation' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO conversation_members (conversation_id, user_id, member_role, last_read_at, joined_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at
    `).run(conv.id, me.id, isAdmin(me) ? 'admin' : isClassRep(me) ? 'moderator' : 'member', now, now);

    // Get peer read status for 1:1 read receipts
    let peerLastRead: string | null = null;
    if (conv.type === 'direct') {
      const peer = db
        .prepare('SELECT last_read_at FROM conversation_members WHERE conversation_id = ? AND user_id != ? LIMIT 1')
        .get(conv.id, me.id) as { last_read_at: string | null } | undefined;
      peerLastRead = peer?.last_read_at ?? null;
    }

    const messages = db
      .prepare(`
        SELECT m.id, m.conversation_id, m.sender_id, m.content, m.attachment_original_name, m.attachment_mime,
               m.attachment_size, m.is_deleted, m.created_at,
               CASE WHEN m.attachment_filename IS NOT NULL THEN 1 ELSE 0 END AS has_attachment,
               u.full_name AS sender_name, u.role AS sender_role, u.group_code AS sender_group, u.avatar_url AS sender_avatar
        FROM dm_messages m
        JOIN users u ON u.id = m.sender_id
        WHERE m.conversation_id = ?
        ORDER BY m.created_at DESC
        LIMIT 100
      `)
      .all(conv.id)
      .reverse();

    res.json({ conversation: conv, messages, peerLastRead });
  });

  router.post('/conversations/:id/read', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(String(req.params.id)) as unknown as ConvRow | undefined;
    if (!conv || !canUserAccessConversation(me, conv)) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO conversation_members (conversation_id, user_id, member_role, last_read_at, joined_at)
      VALUES (?, ?, 'member', ?, ?)
      ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at
    `).run(conv.id, me.id, now, now);
    res.json({ ok: true });
  });

  router.post('/conversations/:id/messages', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    chatUpload.single('attachment')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'Invalid attachment' });
        return;
      }
      const me = req.user!;
      const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(String(req.params.id)) as unknown as ConvRow | undefined;
      if (!conv || !canUserAccessConversation(me, conv)) {
        if (req.file) fs.unlink(req.file.path, () => {});
        res.status(403).json({ error: 'You do not have permission to send messages here' });
        return;
      }

      if (conv.type === 'direct') {
        const peer = db
          .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ? LIMIT 1')
          .get(conv.id, me.id) as { user_id: string } | undefined;
        if (peer && isBlockedBetween(me.id, peer.user_id)) {
          if (req.file) fs.unlink(req.file.path, () => {});
          res.status(403).json({ error: 'Cannot send message to a blocked conversation' });
          return;
        }
      }

      const content = typeof req.body?.content === 'string' ? req.body.content.trim().slice(0, 2000) : '';
      if (!content && !req.file) {
        res.status(400).json({ error: 'Message text or attachment is required' });
        return;
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO dm_messages (
          id, conversation_id, sender_id, content,
          attachment_filename, attachment_original_name, attachment_mime, attachment_size, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        conv.id,
        me.id,
        content,
        req.file ? req.file.filename : null,
        req.file ? req.file.originalname : null,
        req.file ? req.file.mimetype : null,
        req.file ? req.file.size : 0,
        now
      );

      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, conv.id);
      db.prepare(`
        INSERT INTO conversation_members (conversation_id, user_id, member_role, last_read_at, joined_at)
        VALUES (?, ?, 'member', ?, ?)
        ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at
      `).run(conv.id, me.id, now, now);

      const payload = {
        id,
        conversation_id: conv.id,
        sender_id: me.id,
        sender_name: me.full_name,
        sender_role: me.role,
        sender_group: me.group_code,
        sender_avatar: me.avatar_url,
        content,
        attachment_original_name: req.file ? req.file.originalname : null,
        attachment_mime: req.file ? req.file.mimetype : null,
        attachment_size: req.file ? req.file.size : 0,
        has_attachment: req.file ? 1 : 0,
        is_deleted: 0,
        created_at: now,
      };

      const participants = (db
        .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
        .all(conv.id) as Array<{ user_id: string }>).map((r) => r.user_id);

      hooks.emitConversationMessage(conv.id, payload, participants);

      if (conv.type === 'direct') {
        const peerId = participants.find((pid) => pid !== me.id);
        if (peerId) {
          hooks.notify({
            user_id: peerId,
            role_scope: 'all',
            type: 'message',
            title_en: `New message · ${me.full_name}`,
            title_ar: `رسالة جديدة · ${me.full_name}`,
            body_en: content ? content.slice(0, 100) : 'Sent an attachment',
            body_ar: content ? content.slice(0, 100) : 'أرسل مرفقاً',
          });
        }
      } else if (conv.group_kind === 'admin') {
        hooks.notify({
          role_scope: 'admin',
          type: 'message',
          title_en: `Admin Discussion · ${me.full_name}`,
          title_ar: `مناقشة الإدارة · ${me.full_name}`,
          body_en: content ? content.slice(0, 100) : 'Attachment',
          body_ar: content ? content.slice(0, 100) : 'مرفق',
        });
      }

      res.status(201).json({ message: payload });
    });
  });

  router.get('/messages/:messageId/attachment', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const row = db
      .prepare('SELECT conversation_id, attachment_filename, attachment_original_name, attachment_mime FROM dm_messages WHERE id = ? AND is_deleted = 0')
      .get(String(req.params.messageId)) as
      | { conversation_id: string; attachment_filename: string | null; attachment_original_name: string | null; attachment_mime: string | null }
      | undefined;
    if (!row || !row.attachment_filename) {
      res.status(404).end();
      return;
    }
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(row.conversation_id) as unknown as ConvRow | undefined;
    if (!conv || !canUserAccessConversation(req.user!, conv)) {
      res.status(403).end();
      return;
    }
    const safePath = resolveSafeFile(CHAT_FILES_DIR, row.attachment_filename);
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', row.attachment_mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${(row.attachment_original_name || 'file').replace(/[^\w.\- ()\u0600-\u06FF]/g, '_')}"`);
    res.sendFile(safePath);
  });

  router.delete('/messages/:messageId', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const msg = db
      .prepare('SELECT id, conversation_id, sender_id, content FROM dm_messages WHERE id = ?')
      .get(String(req.params.messageId)) as { id: string; conversation_id: string; sender_id: string; content: string } | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(msg.conversation_id) as unknown as ConvRow | undefined;
    const isRepModerator =
      Boolean(conv) &&
      conv!.type === 'group' &&
      conv!.group_kind !== 'admin' &&
      isClassRep(me) &&
      conv!.stage === (me.rep_stage ?? me.stage) &&
      (!conv!.section || !me.rep_section || conv!.section.toUpperCase() === me.rep_section.toUpperCase()) &&
      (!conv!.study_shift || !me.rep_shift || conv!.study_shift === me.rep_shift);
    const canModerate = (isAdmin(me) && (hasPermission(me, 'moderate_chats') || me.role === 'super_admin')) || isRepModerator;
    if (msg.sender_id !== me.id && !canModerate) {
      res.status(403).json({ error: 'Insufficient permission to remove message' });
      return;
    }
    db.prepare('UPDATE dm_messages SET is_deleted = 1, content = "", deleted_by = ? WHERE id = ?').run(me.id, msg.id);
    if (canModerate && msg.sender_id !== me.id) {
      writeAuditLog({
        actorId: me.id,
        action: 'delete_message',
        entityType: 'dm_message',
        entityId: msg.id,
        targetUserId: msg.sender_id,
        summary: `Moderated message in ${msg.conversation_id}`,
      });
    }
    res.json({ ok: true });
  });

  // Block / Unblock / Report
  router.post('/users/:targetId/block', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const targetId = String(req.params.targetId);
    if (targetId === me.id) {
      res.status(400).json({ error: 'Cannot block yourself' });
      return;
    }
    db.prepare('INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(
      me.id,
      targetId,
      new Date().toISOString()
    );
    res.json({ blocked: true });
  });

  router.delete('/users/:targetId/block', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    db.prepare('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?').run(req.user!.id, String(req.params.targetId));
    res.json({ blocked: false });
  });

  router.post('/reports', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      targetUserId: z.string().trim().max(80).optional(),
      conversationId: z.string().trim().max(80).optional(),
      messageId: z.string().trim().max(80).optional(),
      reason: z.string().trim().min(5).max(500),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a clear reason (at least 5 characters)' });
      return;
    }
    const id = crypto.randomUUID();
    db.prepare(`
      INSERT INTO content_reports (id, reporter_id, target_user_id, conversation_id, message_id, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.user!.id, parsed.data.targetUserId || null, parsed.data.conversationId || null, parsed.data.messageId || null, parsed.data.reason, new Date().toISOString());

    hooks.notify({
      role_scope: 'admin',
      type: 'announcement',
      title_en: 'New Moderation Report',
      title_ar: 'بلاغ جديد للمراجعة',
      body_en: parsed.data.reason.slice(0, 120),
      body_ar: parsed.data.reason.slice(0, 120),
    });
    res.status(201).json({ id });
  });

  router.get('/admin/reports', requireAuth, requireAdmin('moderate_chats'), (_req, res: Response) => {
    const reports = db
      .prepare(`
        SELECT r.*, rep.full_name AS reporter_name, tgt.full_name AS target_name
        FROM content_reports r
        JOIN users rep ON rep.id = r.reporter_id
        LEFT JOIN users tgt ON tgt.id = r.target_user_id
        ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, r.created_at DESC
        LIMIT 100
      `)
      .all();
    res.json({ reports });
  });

  router.patch('/admin/reports/:id', requireAuth, requireAdmin('moderate_chats'), (req: AuthedRequest, res: Response) => {
    const schema = z.object({ status: z.enum(['open', 'reviewed', 'dismissed']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }
    const id = String(req.params.id);
    db.prepare('UPDATE content_reports SET status = ?, reviewed_by = ? WHERE id = ?').run(parsed.data.status, req.user!.id, id);
    writeAuditLog({
      actorId: req.user!.id,
      action: 'review_report',
      entityType: 'content_report',
      entityId: id,
      summary: `Marked report as ${parsed.data.status}`,
    });
    res.json({ ok: true });
  });

  // =========================================================================
  // 4) STUDENT COMPETITIONS, VERIFIED COMPLETIONS, ACHIEVEMENTS & RANKINGS
  // =========================================================================

  router.get('/competitions', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const rows = db
      .prepare(`
        SELECT cmp.*,
               c.code AS course_code, c.name_en AS course_name_en, c.name_ar AS course_name_ar,
               (SELECT COUNT(*) FROM competition_completions cc WHERE cc.competition_id = cmp.id AND cc.status = 'verified') AS verified_count,
               (SELECT u.full_name FROM competition_completions cc JOIN users u ON u.id = cc.user_id WHERE cc.competition_id = cmp.id AND cc.status = 'verified' AND cc.is_first = 1 LIMIT 1) AS first_winner_name,
               (SELECT cc.verified_at FROM competition_completions cc WHERE cc.competition_id = cmp.id AND cc.status = 'verified' AND cc.is_first = 1 LIMIT 1) AS first_winner_at,
               (SELECT cc.status FROM competition_completions cc WHERE cc.competition_id = cmp.id AND cc.user_id = ? LIMIT 1) AS my_status,
               (SELECT cc.awarded_points FROM competition_completions cc WHERE cc.competition_id = cmp.id AND cc.user_id = ? LIMIT 1) AS my_points,
               (SELECT cc.is_first FROM competition_completions cc WHERE cc.competition_id = cmp.id AND cc.user_id = ? LIMIT 1) AS my_is_first
        FROM competitions cmp
        LEFT JOIN courses c ON c.id = cmp.course_id
        WHERE (? = 1 OR cmp.stage IS NULL OR cmp.stage = ?)
        ORDER BY CASE cmp.status WHEN 'active' THEN 0 ELSE 1 END, cmp.created_at DESC
      `)
      .all(me.id, me.id, me.id, isAdmin(me) ? 1 : 0, me.stage || 1);

    res.json({ competitions: rows });
  });

  router.post('/competitions', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      titleEn: z.string().trim().min(3).max(160),
      titleAr: z.string().trim().min(3).max(160),
      descriptionEn: z.string().trim().max(800).optional().default(''),
      descriptionAr: z.string().trim().max(800).optional().default(''),
      category: z.enum(['lecture', 'quiz', 'skill', 'creativity', 'academic']).default('academic'),
      courseId: z.string().trim().optional().nullable(),
      stage: z.coerce.number().int().min(1).max(4).optional().nullable(),
      points: z.coerce.number().int().min(5).max(500).default(30),
      badgeTitleEn: z.string().trim().max(80).optional().default(''),
      badgeTitleAr: z.string().trim().max(80).optional().default(''),
      verificationMode: z.enum(['quiz', 'admin_verify']).default('admin_verify'),
      linkedQuizId: z.string().trim().optional().nullable(),
      minQuizScore: z.coerce.number().int().min(50).max(100).default(70),
      deadlineAt: z.string().trim().optional().nullable(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid competition fields' });
      return;
    }
    const d = parsed.data;
    const me = req.user!;
    const enforcedStage = isClassRep(me) ? (me.rep_stage ?? me.stage) : (d.stage ?? null);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO competitions (
        id, title_en, title_ar, description_en, description_ar, category, course_id, stage,
        points, badge_title_en, badge_title_ar, verification_mode, linked_quiz_id, min_quiz_score, deadline_at, status, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
    `).run(
      id, d.titleEn, d.titleAr, d.descriptionEn, d.descriptionAr, d.category,
      d.courseId || null, enforcedStage, d.points, d.badgeTitleEn, d.badgeTitleAr,
      d.verificationMode, d.linkedQuizId || null, d.minQuizScore, d.deadlineAt || null, me.id, now
    );

    writeAuditLog({
      actorId: me.id,
      action: 'create_competition',
      entityType: 'competition',
      entityId: id,
      summary: `Created competition: ${d.titleEn} (${d.points} pts)`,
    });

    hooks.notify({
      target_stage: enforcedStage,
      role_scope: 'student',
      type: 'announcement',
      title_en: `New Challenge · ${d.points} pts`,
      title_ar: `تحدي جديد · ${d.points} نقطة`,
      body_en: d.titleEn,
      body_ar: d.titleAr,
    });

    res.status(201).json({ id });
  });

  // Submit completion — NEVER awards points for unverified button clicks!
  router.post('/competitions/:id/submit', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const compId = String(req.params.id);
    const comp = db.prepare('SELECT * FROM competitions WHERE id = ?').get(compId) as Record<string, unknown> | undefined;
    if (!comp || comp.status !== 'active') {
      res.status(404).json({ error: 'Competition not found or closed' });
      return;
    }

    const existing = db
      .prepare('SELECT id, status FROM competition_completions WHERE competition_id = ? AND user_id = ?')
      .get(compId, me.id) as { id: string; status: string } | undefined;
    if (existing && existing.status === 'verified') {
      res.status(409).json({ error: 'You already earned verified credit for this challenge' });
      return;
    }

    const now = new Date().toISOString();

    // MODE 1: Automatic server-side verification against a real graded quiz attempt
    if (comp.verification_mode === 'quiz' && comp.linked_quiz_id) {
      const attempt = db
        .prepare(`SELECT id, score, total, created_at FROM quiz_attempts WHERE quiz_id = ? AND user_id = ? AND total > 0 ORDER BY (CAST(score AS REAL) / total) DESC, created_at ASC LIMIT 1`)
        .get(String(comp.linked_quiz_id), me.id) as { id: string; score: number; total: number; created_at: string } | undefined;

      if (!attempt) {
        res.status(400).json({ error: 'Complete the linked MCQ quiz first so the server can verify your score.' });
        return;
      }
      const pct = Math.round((attempt.score / attempt.total) * 100);
      const minPct = Number(comp.min_quiz_score || 70);
      if (pct < minPct) {
        res.status(400).json({ error: `Your best quiz score is ${pct}%. Minimum required for verification is ${minPct}%.` });
        return;
      }

      const firstExists = db
        .prepare(`SELECT id FROM competition_completions WHERE competition_id = ? AND status = 'verified' AND is_first = 1 LIMIT 1`)
        .get(compId);
      const isFirst = firstExists ? 0 : 1;
      const basePts = Number(comp.points || 25);
      const awardedPoints = basePts + (isFirst ? 15 : 0);
      const completionId = existing?.id || crypto.randomUUID();

      db.prepare(`
        INSERT INTO competition_completions (id, competition_id, user_id, status, evidence_note, quiz_attempt_id, is_first, awarded_points, submitted_at, verified_at, verified_by)
        VALUES (?, ?, ?, 'verified', ?, ?, ?, ?, ?, ?, 'system-quiz-verifier')
        ON CONFLICT(competition_id, user_id) DO UPDATE SET
          status='verified', quiz_attempt_id=excluded.quiz_attempt_id, is_first=excluded.is_first,
          awarded_points=excluded.awarded_points, verified_at=excluded.verified_at, verified_by='system-quiz-verifier'
      `).run(completionId, compId, me.id, `Verified quiz score ${pct}%`, attempt.id, isFirst, awardedPoints, now, now);

      db.prepare(`
        INSERT INTO achievements (id, user_id, competition_id, title_en, title_ar, category, points, badge_key, awarded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        me.id,
        compId,
        String(comp.badge_title_en || comp.title_en),
        String(comp.badge_title_ar || comp.title_ar),
        String(comp.category || 'quiz'),
        awardedPoints,
        isFirst ? 'first_place' : 'verified',
        now
      );

      res.json({ verified: true, isFirst: Boolean(isFirst), awardedPoints, quizPercent: pct });
      return;
    }

    // MODE 2: Evidence submission requiring admin or class rep verification before points are awarded
    const note = typeof req.body?.evidenceNote === 'string' ? req.body.evidenceNote.trim().slice(0, 600) : '';
    if (note.length < 10) {
      res.status(400).json({ error: 'Please include a brief verification note (at least 10 characters) describing your completed task.' });
      return;
    }

    const id = existing?.id || crypto.randomUUID();
    db.prepare(`
      INSERT INTO competition_completions (id, competition_id, user_id, status, evidence_note, submitted_at)
      VALUES (?, ?, ?, 'pending_verification', ?, ?)
      ON CONFLICT(competition_id, user_id) DO UPDATE SET status='pending_verification', evidence_note=excluded.evidence_note, submitted_at=excluded.submitted_at
    `).run(id, compId, me.id, note, now);

    hooks.notify({
      role_scope: 'admin',
      type: 'approval',
      title_en: 'Challenge Submission Pending Verification',
      title_ar: 'مهمة تحدٍ بانتظار التحقق',
      body_en: `${me.full_name} submitted: ${String(comp.title_en)}`,
      body_ar: `أرسل ${me.full_name}: ${String(comp.title_ar)}`,
    });

    res.status(202).json({ verified: false, pendingVerification: true, id });
  });

  router.get('/competitions/submissions', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare(`
        SELECT cc.*, cmp.title_en, cmp.title_ar, cmp.points, cmp.category, cmp.badge_title_en, cmp.badge_title_ar,
               u.full_name AS student_name, u.stage AS student_stage, u.group_code AS student_group, u.section AS student_section, u.study_shift AS student_shift
        FROM competition_completions cc
        JOIN competitions cmp ON cmp.id = cc.competition_id
        JOIN users u ON u.id = cc.user_id
        ORDER BY CASE cc.status WHEN 'pending_verification' THEN 0 ELSE 1 END, cc.submitted_at ASC
        LIMIT 100
      `)
      .all() as Array<Record<string, unknown>>;

    const scoped = rows.filter((r) =>
      canManageStudentScope(req.user!, {
        stage: (r.student_stage as number) ?? null,
        group_code: (r.student_group as string) ?? null,
        section: (r.student_section as string) ?? null,
        study_shift: (r.student_shift as string) ?? null,
      })
    );
    res.json({ submissions: scoped });
  });

  router.patch('/competitions/submissions/:id', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const schema = z.object({ action: z.enum(['verify', 'reject']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid action' });
      return;
    }
    const me = req.user!;
    const subId = String(req.params.id);
    const sub = db
      .prepare(`
        SELECT cc.*, cmp.title_en, cmp.title_ar, cmp.points, cmp.category, cmp.badge_title_en, cmp.badge_title_ar,
               u.stage AS student_stage, u.group_code AS student_group, u.section AS student_section, u.study_shift AS student_shift
        FROM competition_completions cc
        JOIN competitions cmp ON cmp.id = cc.competition_id
        JOIN users u ON u.id = cc.user_id
        WHERE cc.id = ?
      `)
      .get(subId) as Record<string, unknown> | undefined;

    if (!sub) {
      res.status(404).json({ error: 'Submission not found' });
      return;
    }
    if (!canManageStudentScope(me, {
      stage: (sub.student_stage as number) ?? null,
      group_code: (sub.student_group as string) ?? null,
      section: (sub.student_section as string) ?? null,
      study_shift: (sub.student_shift as string) ?? null,
    })) {
      res.status(403).json({ error: 'Out of your assigned section scope' });
      return;
    }

    const now = new Date().toISOString();
    if (parsed.data.action === 'reject') {
      db.prepare(`UPDATE competition_completions SET status = 'rejected', verified_at = ?, verified_by = ? WHERE id = ?`).run(now, me.id, subId);
      writeAuditLog({ actorId: me.id, action: 'reject_submission', entityType: 'competition_completion', entityId: subId, targetUserId: String(sub.user_id), summary: `Rejected submission for ${String(sub.title_en)}` });
      res.json({ ok: true, status: 'rejected' });
      return;
    }

    if (sub.status === 'verified') {
      res.json({ ok: true, status: 'verified' });
      return;
    }

    const firstExists = db
      .prepare(`SELECT id FROM competition_completions WHERE competition_id = ? AND status = 'verified' AND is_first = 1 LIMIT 1`)
      .get(String(sub.competition_id));
    const isFirst = firstExists ? 0 : 1;
    const awardedPoints = Number(sub.points || 25) + (isFirst ? 15 : 0);

    db.prepare(`UPDATE competition_completions SET status = 'verified', is_first = ?, awarded_points = ?, verified_at = ?, verified_by = ? WHERE id = ?`).run(
      isFirst,
      awardedPoints,
      now,
      me.id,
      subId
    );

    db.prepare(`
      INSERT INTO achievements (id, user_id, competition_id, title_en, title_ar, category, points, badge_key, awarded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      String(sub.user_id),
      String(sub.competition_id),
      String(sub.badge_title_en || sub.title_en),
      String(sub.badge_title_ar || sub.title_ar),
      String(sub.category || 'academic'),
      awardedPoints,
      isFirst ? 'first_place' : 'verified',
      now
    );

    writeAuditLog({
      actorId: me.id,
      action: 'verify_submission',
      entityType: 'competition_completion',
      entityId: subId,
      targetUserId: String(sub.user_id),
      summary: `Verified completion (${awardedPoints} pts${isFirst ? ', First!' : ''}) for ${String(sub.title_en)}`,
    });

    hooks.notify({
      user_id: String(sub.user_id),
      role_scope: 'student',
      type: 'approval',
      title_en: isFirst ? 'First Verified Completion!' : 'Challenge Verified!',
      title_ar: isFirst ? 'أول إنجاز معتمد!' : 'تم اعتماد التحدي!',
      body_en: `You earned ${awardedPoints} pts for ${String(sub.title_en)}.`,
      body_ar: `حصلت على ${awardedPoints} نقطة في ${String(sub.title_ar)}.`,
    });

    res.json({ ok: true, status: 'verified', isFirst: Boolean(isFirst), awardedPoints });
  });

  router.get('/competitions/leaderboard', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const period = req.query.period === 'weekly' ? 'weekly' : req.query.period === 'monthly' ? 'monthly' : 'all';
    const since =
      period === 'weekly'
        ? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
        : period === 'monthly'
          ? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
          : '1970-01-01T00:00:00.000Z';

    const rows = db
      .prepare(`
        SELECT u.id, u.full_name, u.avatar_url, u.stage, u.group_code, u.section, u.study_shift,
               SUM(a.points) AS total_points,
               COUNT(a.id) AS badge_count,
               SUM(CASE WHEN a.badge_key = 'first_place' THEN 1 ELSE 0 END) AS first_count
        FROM achievements a
        JOIN users u ON u.id = a.user_id
        WHERE a.awarded_at >= ? AND u.status = 'approved'
        GROUP BY u.id
        ORDER BY total_points DESC, first_count DESC, badge_count DESC
        LIMIT 50
      `)
      .all(since);

    res.json({ period, leaderboard: rows });
  });

  router.get('/achievements/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const items = db
      .prepare('SELECT * FROM achievements WHERE user_id = ? ORDER BY awarded_at DESC LIMIT 100')
      .all(req.user!.id);
    const totalPoints = (db.prepare('SELECT COALESCE(SUM(points), 0) AS pts FROM achievements WHERE user_id = ?').get(req.user!.id) as { pts: number }).pts;
    res.json({ achievements: items, totalPoints });
  });

  // =========================================================================
  // 5) GRADES, ATTENDANCE & AUDIT LOGS (STRICT RBAC — STUDENTS READ-ONLY!)
  // =========================================================================

  router.get('/academic/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const grades = db
      .prepare(`
        SELECT g.*, c.code AS course_code, c.name_en AS course_name_en, c.name_ar AS course_name_ar,
               u.full_name AS recorder_name
        FROM grade_records g
        JOIN courses c ON c.id = g.course_id
        LEFT JOIN users u ON u.id = g.recorded_by
        WHERE g.student_id = ?
        ORDER BY g.assessment_date DESC, g.created_at DESC
      `)
      .all(me.id);

    const attendance = db
      .prepare(`
        SELECT a.*, c.code AS course_code, c.name_en AS course_name_en, c.name_ar AS course_name_ar,
               u.full_name AS recorder_name
        FROM attendance_records a
        JOIN courses c ON c.id = a.course_id
        LEFT JOIN users u ON u.id = a.recorded_by
        WHERE a.student_id = ?
        ORDER BY a.lecture_date DESC, a.created_at DESC
      `)
      .all(me.id) as Array<{ status: string }>;

    const totalSessions = attendance.length;
    const presentCount = attendance.filter((a) => a.status === 'present').length;
    const lateCount = attendance.filter((a) => a.status === 'late').length;
    const absentCount = attendance.filter((a) => a.status === 'absent').length;
    const excusedCount = attendance.filter((a) => a.status === 'excused').length;

    const quizAttempts = db
      .prepare(`
        SELECT qa.id, qa.score, qa.total, qa.created_at, q.title_en, q.title_ar
        FROM quiz_attempts qa
        JOIN quizzes q ON q.id = qa.quiz_id
        WHERE qa.user_id = ?
        ORDER BY qa.created_at DESC
        LIMIT 20
      `)
      .all(me.id);

    res.json({
      grades,
      attendance,
      attendanceStats: {
        total: totalSessions,
        present: presentCount,
        late: lateCount,
        absent: absentCount,
        excused: excusedCount,
        rate: totalSessions > 0 ? Math.round(((presentCount + lateCount * 0.8 + excusedCount * 0.5) / totalSessions) * 100) : null,
      },
      quizAttempts,
    });
  });

  // Dynamic 5-Axis Radar Chart computed strictly from verified DB records (zero fake numbers!)
  router.get('/students/me/radar', requireAuth, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const cutoffIso = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();

    const grades = db
      .prepare('SELECT score, max_score, assessment_type, assessment_date, created_at FROM grade_records WHERE student_id = ? ORDER BY assessment_date ASC')
      .all(me.id) as Array<{ score: number; max_score: number; assessment_type: string; assessment_date: string; created_at: string }>;

    const quizzes = db
      .prepare('SELECT score, total, created_at FROM quiz_attempts WHERE user_id = ? AND total > 0 ORDER BY created_at ASC')
      .all(me.id) as Array<{ score: number; total: number; created_at: string }>;

    const attendance = db
      .prepare('SELECT status, session_type, lecture_date, created_at FROM attendance_records WHERE student_id = ? ORDER BY lecture_date ASC')
      .all(me.id) as Array<{ status: string; session_type: string; lecture_date: string; created_at: string }>;

    const msgCountAll = (db
      .prepare(`SELECT COUNT(*) AS c FROM dm_messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.sender_id = ? AND c.type = 'group' AND m.is_deleted = 0`)
      .get(me.id) as { c: number }).c;
    const msgCountPrev = (db
      .prepare(`SELECT COUNT(*) AS c FROM dm_messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.sender_id = ? AND c.type = 'group' AND m.is_deleted = 0 AND m.created_at < ?`)
      .get(me.id, cutoffIso) as { c: number }).c;

    const achievementsAll = db
      .prepare('SELECT category, points, awarded_at FROM achievements WHERE user_id = ?')
      .all(me.id) as Array<{ category: string; points: number; awarded_at: string }>;

    const calcSnapshot = (
      gList: typeof grades,
      qList: typeof quizzes,
      aList: typeof attendance,
      groupMsgs: number,
      achList: typeof achievementsAll
    ) => {
      const gradePct = gList.length > 0
        ? (gList.reduce((sum, g) => sum + Math.min(1, Math.max(0, g.score / (g.max_score || 100))), 0) / gList.length) * 100
        : null;
      const quizPct = qList.length > 0
        ? (qList.reduce((sum, q) => sum + Math.min(1, Math.max(0, q.score / q.total)), 0) / qList.length) * 100
        : null;

      let performance = 0;
      if (gradePct !== null && quizPct !== null) performance = Math.round(gradePct * 0.7 + quizPct * 0.3);
      else if (gradePct !== null) performance = Math.round(gradePct);
      else if (quizPct !== null) performance = Math.round(quizPct);

      const attRate = aList.length > 0
        ? (aList.reduce((s, a) => s + (a.status === 'present' ? 1 : a.status === 'late' ? 0.8 : a.status === 'excused' ? 0.6 : 0), 0) / aList.length) * 100
        : null;

      const scoresSeq = [
        ...gList.map((g) => (g.score / (g.max_score || 100)) * 100),
        ...qList.map((q) => (q.score / q.total) * 100),
      ];
      let growthBonus = 0;
      if (scoresSeq.length >= 2) {
        const mid = Math.floor(scoresSeq.length / 2);
        const early = scoresSeq.slice(0, mid).reduce((a, b) => a + b, 0) / mid;
        const late = scoresSeq.slice(mid).reduce((a, b) => a + b, 0) / (scoresSeq.length - mid);
        growthBonus = Math.max(0, Math.min(100, 60 + (late - early) * 1.5));
      } else if (scoresSeq.length === 1) {
        growthBonus = Math.round(scoresSeq[0] * 0.85);
      }

      const potential =
        attRate !== null && scoresSeq.length > 0
          ? Math.round(attRate * 0.5 + growthBonus * 0.5)
          : attRate !== null
            ? Math.round(attRate)
            : Math.round(growthBonus);

      const verifiedCount = achList.length;
      const contribution = Math.min(100, Math.round(Math.min(60, groupMsgs * 4) + Math.min(40, verifiedCount * 20)));

      const creativeAchievements = achList.filter((a) => a.category === 'creativity' || a.category === 'academic' || a.category === 'lecture').length;
      const creativity = Math.min(100, Math.round(creativeAchievements * 30 + Math.min(40, verifiedCount * 15)));

      const practicalAtt = aList.filter((a) => a.session_type === 'practical' || a.session_type === 'lab');
      const pracAttRate = practicalAtt.length > 0
        ? (practicalAtt.reduce((s, a) => s + (a.status === 'present' ? 1 : a.status === 'late' ? 0.8 : 0), 0) / practicalAtt.length) * 100
        : null;
      const pracGrades = gList.filter((g) => g.assessment_type === 'practical');
      const pracGradePct = pracGrades.length > 0
        ? (pracGrades.reduce((s, g) => s + (g.score / (g.max_score || 100)), 0) / pracGrades.length) * 100
        : null;
      const skillBadges = achList.filter((a) => a.category === 'skill' || a.category === 'quiz').length;

      let skills = 0;
      if (pracAttRate !== null && pracGradePct !== null) {
        skills = Math.min(100, Math.round(pracAttRate * 0.45 + pracGradePct * 0.35 + Math.min(20, skillBadges * 20)));
      } else if (pracAttRate !== null) {
        skills = Math.min(100, Math.round(pracAttRate * 0.8 + Math.min(20, skillBadges * 20)));
      } else if (pracGradePct !== null) {
        skills = Math.min(100, Math.round(pracGradePct * 0.8 + Math.min(20, skillBadges * 20)));
      } else {
        skills = Math.min(100, Math.round(skillBadges * 35 + (quizPct !== null ? quizPct * 0.35 : 0)));
      }

      return { performance, potential, contribution, creativity, skills };
    };

    const current = calcSnapshot(grades, quizzes, attendance, msgCountAll, achievementsAll);
    const previous = calcSnapshot(
      grades.filter((g) => g.created_at < cutoffIso),
      quizzes.filter((q) => q.created_at < cutoffIso),
      attendance.filter((a) => a.created_at < cutoffIso),
      msgCountPrev,
      achievementsAll.filter((a) => a.awarded_at < cutoffIso)
    );

    const totalRecords = grades.length + quizzes.length + attendance.length + achievementsAll.length + msgCountAll;

    res.json({
      hasData: totalRecords > 0,
      current,
      previous,
      counts: {
        grades: grades.length,
        quizzes: quizzes.length,
        attendance: attendance.length,
        groupMessages: msgCountAll,
        achievements: achievementsAll.length,
      },
      formulas: {
        performance: {
          en: '70% verified subject grades + 30% graded MCQ quiz average.',
          ar: '70% من الدرجات المعتمدة + 30% من معدل اختبارات MCQ المصححة.',
        },
        potential: {
          en: '50% attendance consistency + 50% academic improvement trend.',
          ar: '50% من الالتزام بالحضور + 50% من مسار التحسن الأكاديمي.',
        },
        contribution: {
          en: 'Verified academic discussion participation + completed challenges.',
          ar: 'المشاركة الفعلية في المناقشات الأكاديمية + التحديات المعتمدة.',
        },
        creativity: {
          en: 'Verified academic, lecture, and creativity challenge badges.',
          ar: 'الشارات المعتمدة في التحديات الإبداعية والمهام الأكاديمية.',
        },
        skills: {
          en: 'Lab/practical attendance + practical grades + skill challenge badges.',
          ar: 'حضور المختبرات والعملي + درجات العملي + شارات المهارات.',
        },
      },
    });
  });

  // Academic Management Endpoints (Admin / Class Rep ONLY — strictly scoped!)
  router.get('/academic/manage/students', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const rows = db
      .prepare(`SELECT id, full_name, student_id_code, stage, group_code, section, study_shift, avatar_url FROM users WHERE status = 'approved' AND role IN ('student', 'class_rep') ORDER BY stage ASC, group_code ASC, full_name ASC`)
      .all() as Array<{ id: string; stage: number; group_code: string; section: string | null; study_shift: string | null }>;

    const scoped = rows.filter((s) => canManageStudentScope(me, s));
    res.json({ students: scoped });
  });

  router.get('/academic/manage/overview', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const grades = db
      .prepare(`SELECT g.*, u.full_name AS student_name, u.stage AS student_stage, u.group_code AS student_group, u.section AS student_section, u.study_shift AS student_shift, c.code AS course_code, c.name_en AS course_name_en, c.name_ar AS course_name_ar FROM grade_records g JOIN users u ON u.id = g.student_id JOIN courses c ON c.id = g.course_id ORDER BY g.assessment_date DESC, g.created_at DESC LIMIT 150`)
      .all() as Array<Record<string, unknown>>;

    const attendance = db
      .prepare(`SELECT a.*, u.full_name AS student_name, u.stage AS student_stage, u.group_code AS student_group, u.section AS student_section, u.study_shift AS student_shift, c.code AS course_code, c.name_en AS course_name_en, c.name_ar AS course_name_ar FROM attendance_records a JOIN users u ON u.id = a.student_id JOIN courses c ON c.id = a.course_id ORDER BY a.lecture_date DESC, a.created_at DESC LIMIT 150`)
      .all() as Array<Record<string, unknown>>;

    const scopedGrades = grades.filter((r) => canManageStudentScope(me, {
      stage: r.student_stage as number, group_code: r.student_group as string, section: r.student_section as string, study_shift: r.student_shift as string,
    }));
    const scopedAtt = attendance.filter((r) => canManageStudentScope(me, {
      stage: r.student_stage as number, group_code: r.student_group as string, section: r.student_section as string, study_shift: r.student_shift as string,
    }));

    const total = scopedAtt.length;
    const present = scopedAtt.filter((a) => a.status === 'present').length;
    const absent = scopedAtt.filter((a) => a.status === 'absent').length;

    res.json({
      grades: scopedGrades,
      attendance: scopedAtt,
      stats: { totalSessions: total, present, absent, attendanceRate: total > 0 ? Math.round((present / total) * 100) : 0 },
    });
  });

  router.post('/academic/attendance', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      studentId: z.string().trim().min(1),
      courseId: z.string().trim().min(1),
      lectureDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      sessionType: z.enum(['theory', 'practical', 'lab']).default('theory'),
      status: z.enum(['present', 'absent', 'excused', 'late']),
      note: z.string().trim().max(300).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid attendance record' });
      return;
    }
    const me = req.user!;
    const d = parsed.data;
    const stu = db.prepare(`SELECT id, full_name, stage, group_code, section, study_shift FROM users WHERE id = ?`).get(d.studentId) as
      | { id: string; full_name: string; stage: number; group_code: string; section: string | null; study_shift: string }
      | undefined;
    if (!stu) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }
    if (!canManageStudentScope(me, stu)) {
      res.status(403).json({ error: 'You can only record attendance for your assigned section' });
      return;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO attendance_records (id, student_id, course_id, stage, section, study_shift, lecture_date, session_type, status, note, recorded_by, updated_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, stu.id, d.courseId, stu.stage, stu.section || deriveSectionFromGroup(stu.group_code), stu.study_shift || 'morning', d.lectureDate, d.sessionType, d.status, d.note, me.id, now, now);

    writeAuditLog({
      actorId: me.id,
      action: 'record_attendance',
      entityType: 'attendance',
      entityId: id,
      targetUserId: stu.id,
      summary: `Recorded ${d.status} (${d.sessionType}) for ${stu.full_name} on ${d.lectureDate}`,
      after: d,
    });

    if (d.status === 'absent') {
      hooks.notify({
        user_id: stu.id,
        role_scope: 'student',
        type: 'timetable',
        title_en: 'Absence Recorded',
        title_ar: 'تسجيل غياب',
        body_en: `Absence logged on ${d.lectureDate}. Check your academic profile for details.`,
        body_ar: `تم تسجيل غياب بتاريخ ${d.lectureDate}. راجع ملفك الأكاديمي.`,
      });
    }

    res.status(201).json({ id });
  });

  router.delete('/academic/attendance/:id', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const id = String(req.params.id);
    const existing = db.prepare(`SELECT a.*, u.stage AS ss, u.group_code AS sg, u.section AS ssec, u.study_shift AS sshift FROM attendance_records a JOIN users u ON u.id = a.student_id WHERE a.id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Record not found' });
      return;
    }
    if (!canManageStudentScope(me, { stage: existing.ss as number, group_code: existing.sg as string, section: existing.ssec as string, study_shift: existing.sshift as string })) {
      res.status(403).json({ error: 'Out of your assigned section scope' });
      return;
    }
    db.prepare('DELETE FROM attendance_records WHERE id = ?').run(id);
    writeAuditLog({ actorId: me.id, action: 'delete_attendance', entityType: 'attendance', entityId: id, targetUserId: String(existing.student_id), summary: `Deleted attendance record on ${String(existing.lecture_date)}`, before: existing });
    res.json({ ok: true });
  });

  router.post('/academic/grades', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      studentId: z.string().trim().min(1),
      courseId: z.string().trim().min(1),
      assessmentType: z.enum(['quiz', 'midterm', 'practical', 'final', 'assignment']),
      title: z.string().trim().min(2).max(120),
      score: z.coerce.number().min(0).max(500),
      maxScore: z.coerce.number().min(1).max(500).default(100),
      assessmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      note: z.string().trim().max(300).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || parsed.data.score > parsed.data.maxScore) {
      res.status(400).json({ error: 'Invalid grade entry (score must not exceed max score)' });
      return;
    }
    const me = req.user!;
    const d = parsed.data;
    const stu = db.prepare(`SELECT id, full_name, stage, group_code, section, study_shift FROM users WHERE id = ?`).get(d.studentId) as
      | { id: string; full_name: string; stage: number; group_code: string; section: string | null; study_shift: string }
      | undefined;
    if (!stu) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }
    if (!canManageStudentScope(me, stu)) {
      res.status(403).json({ error: 'You can only enter grades for your assigned section' });
      return;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO grade_records (id, student_id, course_id, stage, section, study_shift, assessment_type, title, score, max_score, assessment_date, note, recorded_by, updated_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, stu.id, d.courseId, stu.stage, stu.section || deriveSectionFromGroup(stu.group_code), stu.study_shift || 'morning', d.assessmentType, d.title, d.score, d.maxScore, d.assessmentDate, d.note, me.id, now, now);

    writeAuditLog({
      actorId: me.id,
      action: 'record_grade',
      entityType: 'grade',
      entityId: id,
      targetUserId: stu.id,
      summary: `Entered ${d.title}: ${d.score}/${d.maxScore} for ${stu.full_name}`,
      after: d,
    });

    hooks.notify({
      user_id: stu.id,
      role_scope: 'student',
      type: 'lecture',
      title_en: 'New Grade Posted',
      title_ar: 'تم رصد درجة جديدة',
      body_en: `${d.title}: ${d.score}/${d.maxScore}`,
      body_ar: `${d.title}: ${d.score}/${d.maxScore}`,
    });

    res.status(201).json({ id });
  });

  router.delete('/academic/grades/:id', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const id = String(req.params.id);
    const existing = db.prepare(`SELECT g.*, u.stage AS ss, u.group_code AS sg, u.section AS ssec, u.study_shift AS sshift FROM grade_records g JOIN users u ON u.id = g.student_id WHERE g.id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Record not found' });
      return;
    }
    if (!canManageStudentScope(me, { stage: existing.ss as number, group_code: existing.sg as string, section: existing.ssec as string, study_shift: existing.sshift as string })) {
      res.status(403).json({ error: 'Out of your assigned section scope' });
      return;
    }
    db.prepare('DELETE FROM grade_records WHERE id = ?').run(id);
    writeAuditLog({ actorId: me.id, action: 'delete_grade', entityType: 'grade', entityId: id, targetUserId: String(existing.student_id), summary: `Deleted grade ${String(existing.title)}`, before: existing });
    res.json({ ok: true });
  });

  // Super Admin / Admin: Assign Class Representative role
  router.patch('/admin/users/:id/role', requireAuth, requireSuperAdmin, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      role: z.enum(['student', 'class_rep']),
      repStage: z.coerce.number().int().min(1).max(4).nullable().optional(),
      repSection: z.enum(['A', 'B', 'C', 'D']).nullable().optional(),
      repShift: z.enum(['morning', 'evening']).nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role assignment' });
      return;
    }
    const targetId = String(req.params.id);
    const target = db.prepare(`SELECT id, full_name, role, stage, section, study_shift FROM users WHERE id = ? AND role IN ('student', 'class_rep')`).get(targetId) as
      | { id: string; full_name: string; role: UserRole; stage: number | null; section: string | null; study_shift: string | null }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Student account not found' });
      return;
    }
    const d = parsed.data;
    db.prepare(`UPDATE users SET role = ?, rep_stage = ?, rep_section = ?, rep_shift = ? WHERE id = ?`).run(
      d.role,
      d.role === 'class_rep' ? (d.repStage ?? target.stage) : null,
      d.role === 'class_rep' ? (d.repSection ?? target.section) : null,
      d.role === 'class_rep' ? (d.repShift ?? target.study_shift) : null,
      targetId
    );
    writeAuditLog({
      actorId: req.user!.id,
      action: 'assign_role',
      entityType: 'user',
      entityId: targetId,
      targetUserId: targetId,
      summary: `Changed ${target.full_name} role from ${target.role} to ${d.role}`,
      before: { role: target.role },
      after: d,
    });
    const updated = db.prepare(`SELECT ${USER_SELECT_COLS} FROM users WHERE id = ?`).get(targetId) as unknown as RawUserRow;
    res.json({ user: serializeUser(updated) });
  });

  // Audit Log viewer (Super Admin & Admin)
  router.get('/admin/audit-logs', requireAuth, requireAdmin(), (_req, res: Response) => {
    const logs = db
      .prepare(`
        SELECT a.*, actor.full_name AS actor_name, tgt.full_name AS target_name
        FROM audit_logs a
        LEFT JOIN users actor ON actor.id = a.actor_id
        LEFT JOIN users tgt ON tgt.id = a.target_user_id
        ORDER BY a.created_at DESC
        LIMIT 120
      `)
      .all();
    res.json({ logs });
  });

  // =========================================================================
  // 6) APP SETTINGS (SUPER ADMIN) & CLASS ACHIEVEMENTS WITH RANDOM POINTS
  // =========================================================================

  function getPointBounds(): { min: number; max: number } {
    const row = db.prepare(`SELECT value_json FROM app_settings WHERE key = 'achievement_points_bounds'`).get() as
      | { value_json: string }
      | undefined;
    if (!row) return { min: 5, max: 50 };
    try {
      const p = JSON.parse(row.value_json) as { min?: number; max?: number };
      const min = Math.max(1, Math.floor(Number(p.min ?? 5)));
      const max = Math.max(min, Math.min(500, Math.floor(Number(p.max ?? 50))));
      return { min, max };
    } catch {
      return { min: 5, max: 50 };
    }
  }

  function getAiSettingsJson(): { enabled: boolean; maxMessagesPerHour: number } {
    const row = db.prepare(`SELECT value_json FROM app_settings WHERE key = 'ai_settings'`).get() as
      | { value_json: string }
      | undefined;
    if (!row) return { enabled: true, maxMessagesPerHour: 30 };
    try {
      const p = JSON.parse(row.value_json) as { enabled?: boolean; maxMessagesPerHour?: number };
      return {
        enabled: p.enabled !== false,
        maxMessagesPerHour: Math.max(1, Math.min(200, Math.floor(Number(p.maxMessagesPerHour ?? 30)))),
      };
    } catch {
      return { enabled: true, maxMessagesPerHour: 30 };
    }
  }

  function canManageAchievementRow(
    user: AuthUser,
    ach: { stage: number; section: string | null; group_code: string | null; study_shift: string | null }
  ): boolean {
    if (isAdmin(user)) return true;
    if (!isClassRep(user)) return false;
    const repStage = user.rep_stage ?? user.stage;
    const repSec = (user.rep_section ?? user.section ?? deriveSectionFromGroup(user.group_code) ?? '').toUpperCase();
    const repShift = user.rep_shift ?? user.study_shift;
    if (repStage !== ach.stage) return false;
    if (repSec && ach.section && ach.section.toUpperCase() !== repSec) return false;
    if (repSec && ach.group_code && !ach.group_code.toUpperCase().startsWith(repSec)) return false;
    if (repShift && ach.study_shift && ach.study_shift !== repShift) return false;
    return true;
  }

  router.get('/settings/public', requireAuth, (_req: AuthedRequest, res: Response) => {
    res.json({
      achievementBounds: getPointBounds(),
      ai: getAiSettingsJson(),
    });
  });

  router.patch('/admin/settings', requireAuth, requireSuperAdmin, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      achievementBounds: z
        .object({
          min: z.coerce.number().int().min(1).max(200),
          max: z.coerce.number().int().min(1).max(500),
        })
        .optional(),
      ai: z
        .object({
          enabled: z.boolean(),
          maxMessagesPerHour: z.coerce.number().int().min(1).max(200),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settings payload' });
      return;
    }
    const now = new Date().toISOString();
    if (parsed.data.achievementBounds) {
      const { min, max } = parsed.data.achievementBounds;
      if (min > max) {
        res.status(400).json({ error: 'Minimum points cannot exceed maximum points' });
        return;
      }
      db.prepare(`
        INSERT INTO app_settings (key, value_json, updated_by, updated_at)
        VALUES ('achievement_points_bounds', ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      `).run(JSON.stringify({ min, max }), req.user!.id, now);
    }
    if (parsed.data.ai) {
      db.prepare(`
        INSERT INTO app_settings (key, value_json, updated_by, updated_at)
        VALUES ('ai_settings', ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      `).run(JSON.stringify(parsed.data.ai), req.user!.id, now);
    }

    writeAuditLog({
      actorId: req.user!.id,
      action: 'update_settings',
      entityType: 'app_settings',
      entityId: 'global',
      summary: 'Updated global achievement bounds / AI configuration',
      after: parsed.data,
    });

    res.json({
      achievementBounds: getPointBounds(),
      ai: getAiSettingsJson(),
    });
  });

  // List class achievements visible to current user
  router.get('/class-achievements', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const rows = db
      .prepare(`
        SELECT ca.*,
               c.code AS course_code, c.name_en AS course_name_en, c.name_ar AS course_name_ar,
               creator.full_name AS creator_name,
               (SELECT COUNT(*) FROM achievement_awards aa WHERE aa.achievement_id = ca.id) AS award_count,
               (SELECT aa.points_awarded FROM achievement_awards aa WHERE aa.achievement_id = ca.id AND aa.student_id = ? LIMIT 1) AS my_points,
               (SELECT aa.awarded_at FROM achievement_awards aa WHERE aa.achievement_id = ca.id AND aa.student_id = ? LIMIT 1) AS my_awarded_at
        FROM class_achievements ca
        LEFT JOIN courses c ON c.id = ca.course_id
        LEFT JOIN users creator ON creator.id = ca.created_by
        ORDER BY ca.created_at DESC
        LIMIT 200
      `)
      .all(me.id, me.id) as Array<Record<string, unknown>>;

    const visible = rows.filter((r) => {
      if (isAdmin(me)) return true;
      if (isClassRep(me)) {
        return canManageAchievementRow(me, {
          stage: Number(r.stage),
          section: (r.section as string | null) ?? null,
          group_code: (r.group_code as string | null) ?? null,
          study_shift: (r.study_shift as string | null) ?? null,
        });
      }
      if (me.stage !== Number(r.stage)) return false;
      const mySec = (me.section || deriveSectionFromGroup(me.group_code) || '').toUpperCase();
      if (r.group_code && String(r.group_code).toUpperCase() !== (me.group_code || '').toUpperCase()) return false;
      if (!r.group_code && r.section && String(r.section).toUpperCase() !== mySec) return false;
      if (r.study_shift && String(r.study_shift) !== me.study_shift) return false;
      return true;
    });

    res.json({
      achievements: visible,
      bounds: getPointBounds(),
    });
  });

  router.post('/class-achievements', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      titleEn: z.string().trim().min(2).max(160),
      titleAr: z.string().trim().min(2).max(160),
      descriptionEn: z.string().trim().max(800).optional().default(''),
      descriptionAr: z.string().trim().max(800).optional().default(''),
      courseId: z.string().trim().max(80).nullable().optional(),
      lectureNumber: z.coerce.number().int().min(1).max(200).nullable().optional(),
      stage: z.coerce.number().int().min(1).max(4).optional(),
      section: z.enum(['A', 'B', 'C', 'D']).nullable().optional(),
      groupCode: z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2']).nullable().optional(),
      studyShift: z.enum(['morning', 'evening']).nullable().optional(),
      minPoints: z.coerce.number().int().min(1).max(500),
      maxPoints: z.coerce.number().int().min(1).max(500),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid achievement fields' });
      return;
    }

    const me = req.user!;
    const d = parsed.data;
    const bounds = getPointBounds();

    if (d.minPoints > d.maxPoints) {
      res.status(400).json({ error: 'Minimum points cannot exceed maximum points' });
      return;
    }
    if (!isAdmin(me) && (d.minPoints < bounds.min || d.maxPoints > bounds.max)) {
      res.status(400).json({
        error: `Points range must stay within Super Admin limits (${bounds.min}–${bounds.max}).`,
      });
      return;
    }

    const enforcedStage = isClassRep(me) ? (me.rep_stage ?? me.stage ?? 1) : (d.stage ?? 2);
    const enforcedSection = isClassRep(me)
      ? (me.rep_section ?? me.section ?? deriveSectionFromGroup(me.group_code))
      : (d.groupCode ? deriveSectionFromGroup(d.groupCode) : (d.section ?? null));
    const enforcedShift = isClassRep(me) ? (me.rep_shift ?? me.study_shift ?? null) : (d.studyShift ?? null);

    if (d.groupCode && enforcedSection && !d.groupCode.startsWith(enforcedSection)) {
      res.status(403).json({ error: 'You cannot create an achievement for another section group' });
      return;
    }

    const id = `ach-${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO class_achievements (
        id, title_en, title_ar, description_en, description_ar, course_id, lecture_number,
        stage, section, group_code, study_shift, min_points, max_points, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      d.titleEn,
      d.titleAr,
      d.descriptionEn,
      d.descriptionAr,
      d.courseId || null,
      d.lectureNumber ?? null,
      enforcedStage,
      enforcedSection,
      d.groupCode || null,
      enforcedShift,
      d.minPoints,
      d.maxPoints,
      me.id,
      now,
      now
    );

    writeAuditLog({
      actorId: me.id,
      action: 'create_class_achievement',
      entityType: 'class_achievement',
      entityId: id,
      summary: `Created achievement "${d.titleEn}" (${d.minPoints}–${d.maxPoints} pts) for Stage ${enforcedStage} ${d.groupCode || enforcedSection || ''}`,
      after: { ...d, enforcedStage, enforcedSection, enforcedShift },
    });

    const created = db.prepare('SELECT * FROM class_achievements WHERE id = ?').get(id);
    res.status(201).json({ id, achievement: created });
  });

  router.patch('/class-achievements/:id', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM class_achievements WHERE id = ?').get(id) as
      | {
          id: string;
          stage: number;
          section: string | null;
          group_code: string | null;
          study_shift: string | null;
          min_points: number;
          max_points: number;
          title_en: string;
        }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Achievement not found' });
      return;
    }
    if (!canManageAchievementRow(me, existing)) {
      res.status(403).json({ error: 'You cannot edit another class representative’s achievement' });
      return;
    }

    const schema = z.object({
      titleEn: z.string().trim().min(2).max(160).optional(),
      titleAr: z.string().trim().min(2).max(160).optional(),
      descriptionEn: z.string().trim().max(800).optional(),
      descriptionAr: z.string().trim().max(800).optional(),
      courseId: z.string().trim().max(80).nullable().optional(),
      lectureNumber: z.coerce.number().int().min(1).max(200).nullable().optional(),
      minPoints: z.coerce.number().int().min(1).max(500).optional(),
      maxPoints: z.coerce.number().int().min(1).max(500).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid achievement update' });
      return;
    }
    const d = parsed.data;
    const nextMin = d.minPoints ?? existing.min_points;
    const nextMax = d.maxPoints ?? existing.max_points;
    const bounds = getPointBounds();
    if (nextMin > nextMax) {
      res.status(400).json({ error: 'Minimum points cannot exceed maximum points' });
      return;
    }
    if (!isAdmin(me) && (nextMin < bounds.min || nextMax > bounds.max)) {
      res.status(400).json({ error: `Points range must stay within ${bounds.min}–${bounds.max}.` });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE class_achievements
      SET title_en = COALESCE(?, title_en),
          title_ar = COALESCE(?, title_ar),
          description_en = COALESCE(?, description_en),
          description_ar = COALESCE(?, description_ar),
          course_id = CASE WHEN ? THEN ? ELSE course_id END,
          lecture_number = CASE WHEN ? THEN ? ELSE lecture_number END,
          min_points = ?,
          max_points = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      d.titleEn ?? null,
      d.titleAr ?? null,
      d.descriptionEn ?? null,
      d.descriptionAr ?? null,
      d.courseId !== undefined ? 1 : 0,
      d.courseId ?? null,
      d.lectureNumber !== undefined ? 1 : 0,
      d.lectureNumber ?? null,
      nextMin,
      nextMax,
      now,
      id
    );

    writeAuditLog({
      actorId: me.id,
      action: 'update_class_achievement',
      entityType: 'class_achievement',
      entityId: id,
      summary: `Updated achievement "${d.titleEn || existing.title_en}"`,
      before: existing,
      after: d,
    });

    const updated = db.prepare('SELECT * FROM class_achievements WHERE id = ?').get(id);
    res.json({ achievement: updated });
  });

  router.delete('/class-achievements/:id', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM class_achievements WHERE id = ?').get(id) as
      | { id: string; title_en: string; stage: number; section: string | null; group_code: string | null; study_shift: string | null }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Achievement not found' });
      return;
    }
    if (!canManageAchievementRow(me, existing)) {
      res.status(403).json({ error: 'You cannot delete another class representative’s achievement' });
      return;
    }
    db.prepare('DELETE FROM class_achievements WHERE id = ?').run(id);
    writeAuditLog({
      actorId: me.id,
      action: 'delete_class_achievement',
      entityType: 'class_achievement',
      entityId: id,
      summary: `Deleted achievement "${existing.title_en}"`,
      before: existing,
    });
    res.json({ ok: true });
  });

  // Award random server-generated points to selected students (duplicate protected!)
  router.post('/class-achievements/:id/award', requireAuth, requireAcademicManager, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      studentIds: z.array(z.string().trim().min(1)).min(1).max(200),
      note: z.string().trim().max(300).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select at least one student to award' });
      return;
    }

    const me = req.user!;
    const achId = String(req.params.id);
    const ach = db.prepare('SELECT * FROM class_achievements WHERE id = ?').get(achId) as
      | {
          id: string;
          title_en: string;
          title_ar: string;
          stage: number;
          section: string | null;
          group_code: string | null;
          study_shift: string | null;
          min_points: number;
          max_points: number;
        }
      | undefined;

    if (!ach) {
      res.status(404).json({ error: 'Achievement not found' });
      return;
    }
    if (!canManageAchievementRow(me, ach)) {
      res.status(403).json({ error: 'You can only award points within your assigned class scope' });
      return;
    }

    const now = new Date().toISOString();
    const awarded: Array<{ studentId: string; fullName: string; points: number }> = [];
    const skippedDuplicates: Array<{ studentId: string; fullName: string }> = [];
    const forbidden: Array<{ studentId: string }> = [];

    const uniqueIds = Array.from(new Set(parsed.data.studentIds));
    for (const studentId of uniqueIds) {
      const stu = db
        .prepare(`SELECT id, full_name, stage, group_code, section, study_shift, status FROM users WHERE id = ?`)
        .get(studentId) as
        | { id: string; full_name: string; stage: number; group_code: string; section: string | null; study_shift: string | null; status: string }
        | undefined;
      if (!stu || stu.status !== 'approved') {
        forbidden.push({ studentId });
        continue;
      }
      if (!canManageStudentScope(me, stu)) {
        forbidden.push({ studentId });
        continue;
      }

      const dup = db
        .prepare(`SELECT id FROM achievement_awards WHERE achievement_id = ? AND student_id = ?`)
        .get(achId, stu.id);
      if (dup) {
        skippedDuplicates.push({ studentId: stu.id, fullName: stu.full_name });
        continue;
      }

      // Server-side cryptographically random points within [min_points, max_points]
      const minP = Math.max(1, Math.floor(ach.min_points));
      const maxP = Math.max(minP, Math.floor(ach.max_points));
      const randomPts = crypto.randomInt(minP, maxP + 1);
      const awardId = crypto.randomUUID();

      db.prepare(`
        INSERT INTO achievement_awards (id, achievement_id, student_id, points_awarded, note, awarded_by, awarded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(awardId, achId, stu.id, randomPts, parsed.data.note, me.id, now);

      // Sync into unified achievements ledger so Profile, Directory, & RadarChart update automatically
      db.prepare(`
        INSERT INTO achievements (id, user_id, competition_id, title_en, title_ar, category, points, badge_key, awarded_at)
        VALUES (?, ?, ?, ?, ?, 'academic', ?, 'star', ?)
      `).run(crypto.randomUUID(), stu.id, achId, ach.title_en, ach.title_ar, randomPts, now);

      awarded.push({ studentId: stu.id, fullName: stu.full_name, points: randomPts });

      hooks.notify({
        user_id: stu.id,
        role_scope: 'student',
        type: 'approval',
        title_en: `Achievement Awarded · +${randomPts} pts`,
        title_ar: `إنجاز جديد · +${randomPts} نقطة`,
        body_en: `${ach.title_en} — randomly awarded ${randomPts} points.`,
        body_ar: `${ach.title_ar} — حصلت على ${randomPts} نقطة عشوائية.`,
      });
    }

    if (awarded.length === 0 && forbidden.length > 0 && skippedDuplicates.length === 0) {
      res.status(403).json({ error: 'Selected students are outside your assigned class scope' });
      return;
    }

    if (awarded.length > 0) {
      writeAuditLog({
        actorId: me.id,
        action: 'award_class_achievement',
        entityType: 'class_achievement',
        entityId: achId,
        summary: `Awarded random points (${ach.min_points}–${ach.max_points}) to ${awarded.length} student(s) for "${ach.title_en}"`,
        after: { awarded, skippedDuplicates: skippedDuplicates.length },
      });
    }

    res.json({ awarded, skippedDuplicates, forbiddenCount: forbidden.length });
  });

  router.get('/class-achievements/:id/awards', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const achId = String(req.params.id);
    const ach = db.prepare('SELECT * FROM class_achievements WHERE id = ?').get(achId) as
      | { id: string; stage: number; section: string | null; group_code: string | null; study_shift: string | null }
      | undefined;
    if (!ach) {
      res.status(404).json({ error: 'Achievement not found' });
      return;
    }
    const awards = db
      .prepare(`
        SELECT aa.id, aa.achievement_id, aa.student_id, aa.points_awarded, aa.note, aa.awarded_at,
               u.full_name AS student_name, u.group_code AS student_group, u.section AS student_section,
               u.study_shift AS student_shift, u.avatar_url AS student_avatar,
               rep.full_name AS awarded_by_name
        FROM achievement_awards aa
        JOIN users u ON u.id = aa.student_id
        LEFT JOIN users rep ON rep.id = aa.awarded_by
        WHERE aa.achievement_id = ?
        ORDER BY aa.awarded_at DESC
      `)
      .all(achId) as Array<Record<string, unknown>>;

    // Students only see their own award transaction inside an achievement; managers see scoped class
    const visible = isAdmin(me) || canManageAchievementRow(me, ach)
      ? awards
      : awards.filter((a) => String(a.student_id) === me.id);

    res.json({ awards: visible });
  });

  // Separate leaderboards: B1, B2, B (B1+B2 shared), Morning, Evening (+ All)
  router.get('/achievements/leaderboards', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const scope = String(req.query.scope || 'all').toUpperCase();
    const stage = req.query.stage ? Number(req.query.stage) : (isAdmin(me) ? 2 : (me.stage || 2));
    const period = req.query.period === 'weekly' ? 'weekly' : req.query.period === 'monthly' ? 'monthly' : 'all';

    const since =
      period === 'weekly'
        ? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
        : period === 'monthly'
          ? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
          : '1970-01-01T00:00:00.000Z';

    const clauses = [`u.status = 'approved'`, `u.role IN ('student', 'class_rep')`, `a.awarded_at >= ?`];
    const params: Array<string | number> = [since];

    if (stage >= 1 && stage <= 4) {
      clauses.push(`u.stage = ?`);
      params.push(stage);
    }

    if (['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2'].includes(scope)) {
      clauses.push(`UPPER(u.group_code) = ?`);
      params.push(scope);
    } else if (['A', 'B', 'C', 'D'].includes(scope)) {
      clauses.push(`(UPPER(u.section) = ? OR UPPER(SUBSTR(u.group_code, 1, 1)) = ?)`);
      params.push(scope, scope);
    } else if (scope === 'MORNING') {
      clauses.push(`u.study_shift = 'morning'`);
    } else if (scope === 'EVENING') {
      clauses.push(`u.study_shift = 'evening'`);
    }

    const rows = db
      .prepare(`
        SELECT u.id, u.full_name, u.avatar_url, u.stage, u.group_code, u.section, u.study_shift,
               COALESCE(SUM(a.points), 0) AS total_points,
               COUNT(a.id) AS badge_count,
               SUM(CASE WHEN a.badge_key = 'first_place' THEN 1 ELSE 0 END) AS first_count
        FROM achievements a
        JOIN users u ON u.id = a.user_id
        WHERE ${clauses.join(' AND ')}
        GROUP BY u.id
        ORDER BY total_points DESC, first_count DESC, badge_count DESC, u.full_name ASC
        LIMIT 50
      `)
      .all(...params) as Array<Record<string, unknown>>;

    const ranked = rows.map((r, idx) => ({ ...r, rank: idx + 1 }));
    res.json({ scope, stage, period, leaderboard: ranked });
  });

  // Personal student achievement profile summary with rank & completed awards
  router.get('/achievements/me/summary', requireAuth, (req: AuthedRequest, res: Response) => {
    const me = req.user!;
    const items = db
      .prepare(`SELECT * FROM achievements WHERE user_id = ? ORDER BY awarded_at DESC LIMIT 100`)
      .all(me.id) as Array<{ id: string; title_en: string; title_ar: string; points: number; badge_key: string; awarded_at: string; category: string }>;

    const totalPoints = items.reduce((sum, x) => sum + Number(x.points || 0), 0);

    // Compute rank within student's stage
    let stageRank: number | null = null;
    if (me.stage) {
      const peers = db
        .prepare(`
          SELECT u.id, COALESCE(SUM(a.points), 0) AS pts
          FROM users u
          LEFT JOIN achievements a ON a.user_id = u.id
          WHERE u.status = 'approved' AND u.role IN ('student', 'class_rep') AND u.stage = ?
          GROUP BY u.id
          ORDER BY pts DESC, u.full_name ASC
        `)
        .all(me.stage) as Array<{ id: string; pts: number }>;
      const idx = peers.findIndex((p) => p.id === me.id);
      if (idx >= 0) stageRank = idx + 1;
    }

    const recentTransactions = db
      .prepare(`
        SELECT aa.id, aa.points_awarded, aa.note, aa.awarded_at,
               ca.title_en, ca.title_ar, ca.lecture_number,
               c.code AS course_code,
               rep.full_name AS awarded_by_name
        FROM achievement_awards aa
        JOIN class_achievements ca ON ca.id = aa.achievement_id
        LEFT JOIN courses c ON c.id = ca.course_id
        LEFT JOIN users rep ON rep.id = aa.awarded_by
        WHERE aa.student_id = ?
        ORDER BY aa.awarded_at DESC
        LIMIT 50
      `)
      .all(me.id);

    res.json({
      totalPoints,
      completedCount: items.length,
      stageRank,
      achievements: items,
      transactions: recentTransactions,
    });
  });

  return router;
}
