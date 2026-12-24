import crypto from 'node:crypto';
import fs from 'node:fs';
import express, { type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { LECTURES_DIR, db } from './db.ts';
import {
  isAdmin,
  requireApproved,
  requireAuth,
  resolveSafeFile,
  type AuthUser,
  type AuthedRequest,
} from './auth.ts';

export interface AiSettings {
  enabled: boolean;
  maxMessagesPerHour: number;
}

export function getAiSettings(): AiSettings {
  const row = db.prepare(`SELECT value_json FROM app_settings WHERE key = 'ai_settings'`).get() as
    | { value_json: string }
    | undefined;
  if (!row) return { enabled: true, maxMessagesPerHour: 30 };
  try {
    const parsed = JSON.parse(row.value_json) as Partial<AiSettings>;
    return {
      enabled: parsed.enabled !== false,
      maxMessagesPerHour:
        typeof parsed.maxMessagesPerHour === 'number' && parsed.maxMessagesPerHour >= 1 && parsed.maxMessagesPerHour <= 200
          ? Math.floor(parsed.maxMessagesPerHour)
          : 30,
    };
  } catch {
    return { enabled: true, maxMessagesPerHour: 30 };
  }
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) return null;
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

function canUserAccessLecture(
  user: AuthUser,
  lec: { stage: number; group_code: string }
): boolean {
  if (isAdmin(user)) return true;
  if (user.stage !== lec.stage) return false;
  return lec.group_code === 'ALL' || lec.group_code === user.group_code;
}

function buildSystemInstruction(user: AuthUser, lang: 'en' | 'ar', hasSourceFile: boolean, sourceTitle: string | null): string {
  const studentContext = [
    `Student Name: ${user.full_name}`,
    `Role: ${user.role}`,
    user.stage ? `Academic Stage: Stage ${user.stage}` : null,
    user.section ? `Section: ${user.section}` : null,
    user.group_code ? `Group: ${user.group_code}` : null,
    user.study_shift ? `Study Shift: ${user.study_shift === 'evening' ? 'Evening' : 'Morning'}` : null,
  ]
    .filter(Boolean)
    .join(' | ');

  const languageRule =
    lang === 'ar'
      ? 'Respond primarily in clear, accurate academic Arabic (with English medical/nursing terms in parentheses where helpful).'
      : 'Respond clearly in academic English (and switch to Arabic naturally whenever the student writes in Arabic).';

  const groundingRule = hasSourceFile && sourceTitle
    ? `An uploaded lecture resource ("${sourceTitle}") is attached/provided. Ground your answers strictly in this resource first. ALWAYS clearly separate sections using headings: "From the uploaded lecture" / "من المحاضرة المرفوعة" vs "Additional academic explanation" / "شرح إضافي للتوضيح". Never invent citations, page numbers, or claims not supported by the source.`
    : 'No lecture PDF is attached to this turn. Give accurate, university-level nursing academic explanations, and do not invent page numbers or claim you read an uploaded PDF file.';

  return [
    'You are NurseHub AI, the official academic nursing study assistant for the College of Nursing, University of Kirkuk, Iraq.',
    `Authenticated student academic context: ${studentContext}.`,
    languageRule,
    groundingRule,
    'Capabilities: explain nursing lectures, summarize uploaded PDFs, generate structured MCQs (with correct answer key & concise clinical rationale), create flashcards (Q/A pairs), define medical terminology, and prepare revision questions.',
    'Safety rule: Always remain strictly educational. Remind students concisely when relevant that AI explanations support academic study only and do not replace faculty guidance or supervised clinical judgment for real patients.',
  ].join('\n');
}

const MODE_PREFIX: Record<string, { en: string; ar: string }> = {
  chat: { en: '', ar: '' },
  summarize: {
    en: 'Provide a crisp, structured academic summary with key takeaways, core nursing priorities, and exam-relevant facts.',
    ar: 'قدّم ملخصاً أكاديمياً منظماً يتضمن أهم النقاط، والأولويات التمريضية الأساسية، والمعلومات المهمة للامتحان.',
  },
  mcqs: {
    en: 'Generate 5 high-yield university nursing Multiple-Choice Questions (MCQs) with 4 options (A–D), followed by an Answer Key and brief clinical rationales.',
    ar: 'أنشئ 5 أسئلة اختيار من متعدد (MCQs) جامعية مع 4 خيارات (A–D)، يتبعها مفتاح الإجابات مع تفسير سريري مختصر لكل سؤال.',
  },
  flashcards: {
    en: 'Create 6 concise nursing study flashcards formatted clearly as **Front (Question/Term)** and **Back (Answer/Explanation)**.',
    ar: 'أنشئ 6 بطاقات تعليمية (Flashcards) للمراجعة بصيغة واضحة: **الوجه (السؤال/المصطلح)** و**الخلف (الإجابة/التوضيح)**.',
  },
  terminology: {
    en: 'Explain the key medical and nursing terms clearly with English term, Arabic meaning, pronunciation hint if useful, and a brief clinical example.',
    ar: 'اشرح المصطلحات الطبية والتمريضية الأساسية بوضوح مع المصطلح الإنكليزي ومعناه بالعربية ومثال سريري مبسط.',
  },
  revision: {
    en: 'Create a focused exam revision sheet with key definitions, must-know numbers/ranges, common mistakes, and 4 short-answer review questions.',
    ar: 'أعد ورقة مراجعة مركزة للامتحان تتضمن التعريفات الأساسية والأرقام المهمة والأخطاء الشائعة و4 أسئلة مراجعة قصيرة.',
  },
};

function getHourlyUsage(userId: string): number {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM ai_messages WHERE user_id = ? AND role = 'user' AND created_at >= ?`)
    .get(userId, since) as { cnt: number };
  return row.cnt;
}

export function createAiRouter() {
  const router = express.Router();

  router.get('/ai/status', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const settings = getAiSettings();
    const configured = Boolean(process.env.GEMINI_API_KEY?.trim());
    const usedThisHour = getHourlyUsage(req.user!.id);
    res.json({
      configured,
      enabled: settings.enabled,
      maxMessagesPerHour: settings.maxMessagesPerHour,
      usedThisHour,
      remainingThisHour: Math.max(0, settings.maxMessagesPerHour - usedThisHour),
    });
  });

  router.get('/ai/conversations', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare(`
        SELECT c.id, c.title, c.course_id, c.lecture_id, c.created_at, c.updated_at,
               (SELECT COUNT(*) FROM ai_messages m WHERE m.conversation_id = c.id) AS message_count
        FROM ai_conversations c
        WHERE c.user_id = ?
        ORDER BY c.updated_at DESC
        LIMIT 30
      `)
      .all(req.user!.id);
    res.json({ conversations: rows });
  });

  router.post('/ai/conversations', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      title: z.string().trim().max(120).optional(),
      courseId: z.string().trim().max(80).nullable().optional(),
      lectureId: z.string().trim().max(80).nullable().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid conversation data' });
      return;
    }
    const id = `ai-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO ai_conversations (id, user_id, title, course_id, lecture_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      req.user!.id,
      parsed.data.title || 'New Study Session',
      parsed.data.courseId || null,
      parsed.data.lectureId || null,
      now,
      now
    );
    res.status(201).json({
      conversation: {
        id,
        title: parsed.data.title || 'New Study Session',
        course_id: parsed.data.courseId || null,
        lecture_id: parsed.data.lectureId || null,
        created_at: now,
        updated_at: now,
        message_count: 0,
      },
    });
  });

  router.get('/ai/conversations/:id/messages', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const conv = db
      .prepare(`SELECT id, title, course_id, lecture_id, created_at, updated_at FROM ai_conversations WHERE id = ? AND user_id = ?`)
      .get(String(req.params.id), req.user!.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const messages = db
      .prepare(`
        SELECT id, conversation_id, role, content, source_mode, source_lecture_title, created_at
        FROM ai_messages
        WHERE conversation_id = ? AND user_id = ?
        ORDER BY created_at ASC
        LIMIT 200
      `)
      .all(String(req.params.id), req.user!.id);
    res.json({ conversation: conv, messages });
  });

  router.delete('/ai/conversations/:id', requireAuth, requireApproved, (req: AuthedRequest, res: Response) => {
    const id = String(req.params.id);
    const info = db.prepare(`DELETE FROM ai_conversations WHERE id = ? AND user_id = ?`).run(id, req.user!.id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/ai/chat', requireAuth, requireApproved, async (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      conversationId: z.string().trim().max(80).optional().nullable(),
      prompt: z.string().trim().min(1).max(3000),
      mode: z.enum(['chat', 'summarize', 'mcqs', 'flashcards', 'terminology', 'revision']).optional().default('chat'),
      courseId: z.string().trim().max(80).optional().nullable(),
      lectureId: z.string().trim().max(80).optional().nullable(),
      lang: z.enum(['en', 'ar']).optional().default('en'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid question or prompt.' });
      return;
    }

    const me = req.user!;
    const settings = getAiSettings();
    if (!settings.enabled && !isAdmin(me)) {
      res.status(503).json({
        error: parsed.data.lang === 'ar'
          ? 'تم إيقاف المساعد الذكي مؤقتاً من قبل الإدارة.'
          : 'NurseHub AI is temporarily disabled by the administrator.',
      });
      return;
    }

    const client = getAiClient();
    if (!client) {
      res.status(503).json({
        error: parsed.data.lang === 'ar'
          ? 'خدمة NurseHub AI غير مهيأة حالياً. يرجى ضبط مفتاح الخادم عبر البيئة الآمنة.'
          : 'NurseHub AI is not configured on the server yet. Please configure GEMINI_API_KEY in the server environment.',
      });
      return;
    }

    const usedThisHour = getHourlyUsage(me.id);
    if (!isAdmin(me) && usedThisHour >= settings.maxMessagesPerHour) {
      res.status(429).json({
        error: parsed.data.lang === 'ar'
          ? `لقد وصلت إلى الحد الأقصى (${settings.maxMessagesPerHour} رسالة/ساعة). يرجى المحاولة بعد قليل.`
          : `Hourly limit reached (${settings.maxMessagesPerHour} messages/hour). Please try again shortly.`,
      });
      return;
    }

    const { prompt, mode, courseId, lectureId, lang } = parsed.data;
    const now = new Date().toISOString();

    // Ensure or create conversation belonging to authenticated user
    let convId = parsed.data.conversationId || '';
    if (convId) {
      const owns = db
        .prepare(`SELECT id FROM ai_conversations WHERE id = ? AND user_id = ?`)
        .get(convId, me.id) as { id: string } | undefined;
      if (!owns) {
        res.status(404).json({ error: 'Conversation not found' });
        return;
      }
    } else {
      convId = `ai-${crypto.randomUUID()}`;
      const autoTitle = prompt.slice(0, 60) + (prompt.length > 60 ? '…' : '');
      db.prepare(`
        INSERT INTO ai_conversations (id, user_id, title, course_id, lecture_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(convId, me.id, autoTitle, courseId || null, lectureId || null, now, now);
    }

    // Optional uploaded lecture/PDF context with strict group-isolation check
    let sourceMode: 'general' | 'pdf' | 'summary' = 'general';
    let sourceLectureTitle: string | null = null;
    let pdfBase64: string | null = null;
    let summaryContext: string | null = null;

    if (lectureId) {
      const lec = db
        .prepare(`
          SELECT id, stage, group_code, title_en, title_ar, file_type, stored_filename, summary_text_en, summary_text_ar
          FROM lectures WHERE id = ?
        `)
        .get(lectureId) as
        | {
            id: string;
            stage: number;
            group_code: string;
            title_en: string;
            title_ar: string;
            file_type: string;
            stored_filename: string | null;
            summary_text_en: string;
            summary_text_ar: string;
          }
        | undefined;

      if (!lec) {
        res.status(404).json({ error: 'Selected lecture not found' });
        return;
      }
      if (!canUserAccessLecture(me, lec)) {
        res.status(403).json({ error: 'You do not have permission to analyze another group’s lecture' });
        return;
      }

      sourceLectureTitle = lang === 'ar' ? lec.title_ar : lec.title_en;

      if (lec.stored_filename) {
        const safePath = resolveSafeFile(LECTURES_DIR, lec.stored_filename);
        if (safePath && fs.existsSync(safePath)) {
          const stat = fs.statSync(safePath);
          // Safe inline limit for base64 PDF input
          if (stat.size <= 10 * 1024 * 1024) {
            pdfBase64 = fs.readFileSync(safePath).toString('base64');
            sourceMode = 'pdf';
          }
        }
      }

      if (!pdfBase64) {
        const txt = (lang === 'ar' ? lec.summary_text_ar || lec.summary_text_en : lec.summary_text_en || lec.summary_text_ar).trim();
        if (txt) {
          summaryContext = txt.slice(0, 12000);
          sourceMode = 'summary';
        }
      }
    }

    // Load recent conversation history for continuity (text only)
    const historyRows = db
      .prepare(`
        SELECT role, content FROM ai_messages
        WHERE conversation_id = ? AND user_id = ?
        ORDER BY created_at DESC
        LIMIT 8
      `)
      .all(convId, me.id) as Array<{ role: 'user' | 'assistant'; content: string }>;
    historyRows.reverse();

    const modeInstruction = MODE_PREFIX[mode]?.[lang] || '';
    const historyTranscript =
      historyRows.length > 0
        ? `Previous study context:\n${historyRows
            .map((h) => `${h.role === 'user' ? 'Student' : 'NurseHub AI'}: ${h.content.slice(0, 800)}`)
            .join('\n')}\n\n`
        : '';

    const courseNote = courseId
      ? (() => {
          const c = db.prepare('SELECT code, name_en, name_ar FROM courses WHERE id = ?').get(courseId) as
            | { code: string; name_en: string; name_ar: string }
            | undefined;
          return c ? `Selected Course: ${c.code} — ${lang === 'ar' ? c.name_ar : c.name_en}\n` : '';
        })()
      : '';

    const summaryBlock = summaryContext
      ? `\n\n--- UPLOADED LECTURE SUMMARY (${sourceLectureTitle}) ---\n${summaryContext}\n--- END LECTURE SUMMARY ---\n\n`
      : '';

    const composedText = `${historyTranscript}${courseNote}${modeInstruction ? modeInstruction + '\n\n' : ''}${summaryBlock}Student request:\n${prompt}`;

    const systemInstruction = buildSystemInstruction(me, lang, sourceMode !== 'general', sourceLectureTitle);

    // Build Interactions API input (multimodal PDF document block when PDF available)
    const inputPayload = pdfBase64
      ? [
          { type: 'document' as const, mime_type: 'application/pdf', data: pdfBase64 },
          { type: 'text' as const, text: composedText },
        ]
      : composedText;

    try {
      const interaction = await client.interactions.create({
        model: 'gemini-helium',
        input: inputPayload,
        system_instruction: systemInstruction,
        store: false,
      });

      const assistantText = (interaction.output_text || '').trim();
      if (!assistantText) {
        throw new Error('Empty response returned by AI model.');
      }

      const userMsgId = crypto.randomUUID();
      const assistantMsgId = crypto.randomUUID();
      const replyTime = new Date(Date.now() + 5).toISOString();

      const insertMsg = db.prepare(`
        INSERT INTO ai_messages (id, conversation_id, user_id, role, content, source_mode, source_lecture_title, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertMsg.run(userMsgId, convId, me.id, 'user', prompt, sourceMode, sourceLectureTitle, now);
      insertMsg.run(assistantMsgId, convId, me.id, 'assistant', assistantText, sourceMode, sourceLectureTitle, replyTime);

      db.prepare(`UPDATE ai_conversations SET updated_at = ?, course_id = COALESCE(?, course_id), lecture_id = COALESCE(?, lecture_id) WHERE id = ?`).run(
        replyTime,
        courseId || null,
        lectureId || null,
        convId
      );

      res.json({
        conversationId: convId,
        userMessage: {
          id: userMsgId,
          conversation_id: convId,
          role: 'user',
          content: prompt,
          source_mode: sourceMode,
          source_lecture_title: sourceLectureTitle,
          created_at: now,
        },
        message: {
          id: assistantMsgId,
          conversation_id: convId,
          role: 'assistant',
          content: assistantText,
          source_mode: sourceMode,
          source_lecture_title: sourceLectureTitle,
          created_at: replyTime,
        },
        sourceUsed: sourceMode,
        sourceLectureTitle,
        remainingThisHour: Math.max(0, settings.maxMessagesPerHour - (usedThisHour + 1)),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI service request failed';
      console.error('NurseHub AI error:', msg);
      res.status(502).json({
        error:
          lang === 'ar'
            ? 'تعذّر الحصول على رد من NurseHub AI حالياً. يرجى المحاولة مرة أخرى.'
            : 'NurseHub AI could not complete this request right now. Please try again.',
      });
    }
  });

  return router;
}
