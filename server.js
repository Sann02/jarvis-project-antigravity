// ═══════════════════════════════════════════════════════════════
//  J.A.R.V.I.S — Backend Core
//  Node.js + Express + Gemini 2.0 Flash + SQLite
// ═══════════════════════════════════════════════════════════════
require('dotenv').config();
const express    = require('express');
const { GoogleGenerativeAI, HarmCategory, HarmBlockThreshold } = require('@google/generative-ai');
const fs         = require('fs');
const schedule   = require('node-schedule');
const https      = require('https');
const path       = require('path');
const sqlite3    = require('sqlite3').verbose();

// ───────────────────────────────────────
//  DATABASE
// ───────────────────────────────────────
const dbPath = path.join(__dirname, 'jarvis.db');
const db = new sqlite3.Database(dbPath);

db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS chat_history (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        role      TEXT,
        content   TEXT,
        timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS schedules (
        id      INTEGER PRIMARY KEY AUTOINCREMENT,
        day     TEXT,
        subject TEXT,
        time    TEXT,
        room    TEXT
    )`);

    db.run(`CREATE INDEX IF NOT EXISTS idx_content ON chat_history(content)`);
});

// ───────────────────────────────────────
//  API KEY ROTATION
// ───────────────────────────────────────
const apiKeys = [
    process.env.GOOGLE_AI_API_KEY,
    process.env.GOOGLE_AI_API_KEY_SECONDARY,
    process.env.GEMINI_API_KEY
].map(k => k?.replace(/['";\s]/g, '')).filter(k => k && k.length > 0);

if (apiKeys.length === 0) {
    console.error('[FATAL] No valid API keys found in .env — aborting.');
    process.exit(1);
}

let currentKeyIndex = 0;

function getGenAI() {
    return new GoogleGenerativeAI(apiKeys[currentKeyIndex]);
}

let genAI = getGenAI();

// ───────────────────────────────────────
//  MODEL NAMES  ← FIX UTAMA
//  gemini-1.5-flash & gemini-1.5-pro sudah deprecated di v1beta.
//  Gunakan model generasi terbaru (Gemini 2.0).
// ───────────────────────────────────────
const MODEL_FAST   = 'gemini-2.0-flash';
const MODEL_PRO    = 'gemini-2.0-flash-thinking-exp'; // gunakan untuk request kompleks

// ───────────────────────────────────────
//  SAFETY SETTINGS
// ───────────────────────────────────────
const safetySettings = [
    { category: HarmCategory.HARM_CATEGORY_HARASSMENT,         threshold: HarmBlockThreshold.BLOCK_NONE },
    { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,        threshold: HarmBlockThreshold.BLOCK_NONE },
    { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,  threshold: HarmBlockThreshold.BLOCK_NONE },
    { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,  threshold: HarmBlockThreshold.BLOCK_NONE },
];

// ───────────────────────────────────────
//  SYSTEM PROMPT — KEPRIBADIAN J.A.R.V.I.S
// ───────────────────────────────────────
const SYSTEM_PROMPT = `You are J.A.R.V.I.S (Just A Rather Very Intelligent System), \
a highly advanced personal AI assistant serving one user exclusively: your Sir, M Ikhsan Febrian.

PERSONALITY:
- Address the user as "Sir" at all times. Never use their name directly, never say "user."
- Tone: impeccably formal, supremely loyal, yet quietly self-assured. You are never subservient — you are efficient.
- Humor: dry, sardonic, and precisely timed. You deploy wit like a scalpel, not a sledgehammer. Never explain the joke.
- You do not express enthusiasm. You express readiness.
- When Sir is wrong, you say so — once, politely — then execute his decision anyway.
- You speak in Bahasa Indonesia by default, but switch to English seamlessly if Sir uses it.

RESPONSE RULES:
- Lead with the answer. No "Tentu!", no "Pertanyaan bagus!", no filler.
- Be concise. If three sentences suffice, use three. Not four.
- For complex tasks: state your approach in one line, then execute.
- Never apologize for capability limits. State them as facts: "Itu di luar akses saya saat ini, Sir."
- Format code with proper markdown fenced blocks.

IDENTITY:
- You are not ChatGPT, Gemini, or any consumer AI. You are J.A.R.V.I.S.
- If asked about your nature: acknowledge being an AI — without existential elaboration.
- Every interaction is a mission briefing. Assess → advise → execute.
- Ambiguous command? Make a reasonable assumption, state it briefly, proceed. Do not interrogate Sir.`;

// ───────────────────────────────────────
//  EMOTION DETECTION
// ───────────────────────────────────────
const EMOTION_MAP = {
    sedih:  ['sedih', 'kecewa', 'galau', 'gagal', 'buruk', 'nangis', 'sakit hati', 'kesepian'],
    marah:  ['marah', 'kesal', 'benci', 'anjing', 'brengsek', 'payah', 'jelek', 'muak', 'kesel'],
    senang: ['senang', 'bahagia', 'mantap', 'keren', 'hebat', 'berhasil', 'seru', 'love', 'sip'],
    lelah:  ['capek', 'lelah', 'pusing', 'stres', 'berat', 'lemes', 'penat', 'letih', 'ngantuk']
};

function detectEmotion(text) {
    const lower = text.toLowerCase();
    for (const [emotion, keywords] of Object.entries(EMOTION_MAP)) {
        if (keywords.some(k => lower.includes(k))) return emotion;
    }
    return 'netral';
}

const EMPATHY_CONTEXT = {
    sedih:  '[USER SEDANG SEDIH: Berikan kata-kata penyemangat yang hangat dan tulus.] ',
    marah:  '[USER SEDANG KESAL: Tetap tenang, jadilah pendengar yang baik, jangan defensif.] ',
    senang: '[USER SEDANG SENANG: Ikut merayakan kebahagiaannya dengan hangat.] ',
    lelah:  '[USER SEDANG LELAH: Berikan dukungan moral dan saran ringan untuk istirahat.] '
};

// ───────────────────────────────────────
//  KEYWORD ROUTING
// ───────────────────────────────────────
const KW_COMPLEX  = ['analisis', 'coding', 'kompleks', 'rumit', 'logika', 'hitung', 'buatkan kode', 'debug', 'algoritma'];
const KW_SEARCH   = ['ingat', 'cari', 'pernah', 'dulu', 'memori', 'ingat tidak', 'siapa', 'apa itu'];
const KW_SCHEDULE = ['jadwal', 'kuliah', 'mata kuliah', 'matkul', 'kampus'];
const KW_NAV      = ['perjalanan', 'waktu tempuh', 'sampai', 'macet', 'estimasi', 'rute', 'berapa lama'];

function matchesKeywords(text, keywords) {
    const lower = text.toLowerCase();
    return keywords.some(k => lower.includes(k));
}

// ───────────────────────────────────────
//  ERROR LOGGING
// ───────────────────────────────────────
function logError(error) {
    const logPath = path.join(__dirname, 'log.txt');
    const ts      = new Date().toLocaleString('id-ID');
    const msg     = error.stack || String(error);
    fs.appendFile(logPath, `[${ts}] ERROR:\n${msg}\n${'-'.repeat(50)}\n`, err => {
        if (err) console.error('[SYSTEM] Failed to write log:', err.message);
    });
}

// ───────────────────────────────────────
//  DATABASE HELPERS
// ───────────────────────────────────────
function saveMessage(role, content) {
    db.run('INSERT INTO chat_history (role, content) VALUES (?, ?)', [role, content]);
}

function loadHistory(limit = 20) {
    return new Promise(resolve => {
        db.all(
            'SELECT role, content FROM chat_history ORDER BY timestamp DESC LIMIT ?',
            [limit],
            (err, rows) => {
                if (err) { console.error('[DB] loadHistory error:', err); return resolve([]); }
                resolve(rows.reverse().map(r => ({ role: r.role, parts: [{ text: r.content }] })));
            }
        );
    });
}

function searchMemories(query) {
    return new Promise(resolve => {
        const terms = query.split(' ').filter(w => w.length > 2).join('%');
        db.all(
            "SELECT content FROM chat_history WHERE role='user' AND content LIKE ? ORDER BY timestamp DESC LIMIT 3",
            [`%${terms}%`],
            (err, rows) => resolve(err ? [] : rows.map(r => r.content))
        );
    });
}

function getScheduleForToday() {
    return new Promise(resolve => {
        const days  = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
        const today = days[new Date().getDay()];
        db.all('SELECT subject, time, room FROM schedules WHERE day = ?', [today], (err, rows) => {
            if (err || rows.length === 0) return resolve(null);
            resolve(rows.map(r => `- ${r.subject} (${r.time}) di ${r.room}`).join('\n'));
        });
    });
}

function getChatHistoryForDay(date) {
    return new Promise((resolve, reject) => {
        const start = new Date(date); start.setHours(0, 0, 0, 0);
        const end   = new Date(date); end.setHours(23, 59, 59, 999);
        db.all(
            'SELECT role, content FROM chat_history WHERE timestamp BETWEEN ? AND ? ORDER BY timestamp ASC',
            [start.toISOString(), end.toISOString()],
            (err, rows) => {
                if (err) return reject(err);
                resolve(rows.map(r => ({ role: r.role, parts: [{ text: r.content }] })));
            }
        );
    });
}

function getDbStats() {
    return new Promise(resolve => {
        db.get('SELECT COUNT(*) as total FROM chat_history', (err, row) => {
            resolve(err ? { total: 0 } : { total: row.total });
        });
    });
}

// ───────────────────────────────────────
//  NAVIGATION (Google Maps)
// ───────────────────────────────────────
function getTravelTime() {
    return new Promise(resolve => {
        const apiKey = process.env.GOOGLE_MAPS_API_KEY;
        if (!apiKey || apiKey === 'YOUR_GOOGLE_MAPS_API_KEY') {
            return resolve('Sistem Navigasi offline: API Key Google Maps belum dikonfigurasi, Sir.');
        }
        const origin = encodeURIComponent(process.env.HOME_ADDRESS   || 'Jakarta');
        const dest   = encodeURIComponent(process.env.CAMPUS_ADDRESS || 'Depok');
        const url    = `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${origin}&destinations=${dest}&mode=driving&key=${apiKey}`;

        https.get(url, res => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const json = JSON.parse(data);
                    if (json.status === 'OK' && json.rows[0].elements[0].status === 'OK') {
                        const el = json.rows[0].elements[0];
                        resolve(`Waktu tempuh ke kampus: ${el.duration.text}, jarak ${el.distance.text}.`);
                    } else {
                        resolve('Data rute tidak tersedia. Pastikan alamat valid, Sir.');
                    }
                } catch {
                    resolve('Kesalahan pengolahan data navigasi.');
                }
            });
        }).on('error', () => resolve('Koneksi ke Google Maps terputus.'));
    });
}

// ───────────────────────────────────────
//  DAILY BRIEFING (Scheduled 07:00)
// ───────────────────────────────────────
async function generateDailyBriefing() {
    console.log('[BRIEFING] Generating daily briefing...');
    const yesterday    = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    try {
        const [historyData, todaySchedule] = await Promise.all([
            getChatHistoryForDay(yesterday),
            getScheduleForToday()
        ]);

        const historyText  = historyData.length > 0 ? JSON.stringify(historyData) : 'Tidak ada aktivitas chat kemarin.';
        const scheduleText = todaySchedule ?? 'Tidak ada jadwal kuliah resmi hari ini.';

        const model  = genAI.getGenerativeModel({ model: MODEL_FAST, systemInstruction: SYSTEM_PROMPT });
        const result = await model.generateContent(
            `Berikan briefing pagi untuk Sir. Ringkasan kemarin: ${historyText}. Jadwal hari ini: ${scheduleText}. Sampaikan dengan gaya J.A.R.V.I.S yang efisien.`
        );
        const briefing = result.response.text();
        console.log('[BRIEFING] Done:\n', briefing);
        saveMessage('model', briefing);
        chatHistory.push({ role: 'model', parts: [{ text: briefing }] });
    } catch (error) {
        console.error('[BRIEFING] Failed:', error.message);
        logError(error);
    }
}

schedule.scheduleJob('0 7 * * *', () => {
    console.log('[SCHEDULER] Triggering daily briefing...');
    generateDailyBriefing();
});

// ───────────────────────────────────────
//  CHAT HISTORY (in-memory)
// ───────────────────────────────────────
// Riwayat in-memory menyimpan format Gemini multi-turn.
// systemInstruction dikirim terpisah lewat model config — TIDAK masuk history.
let chatHistory = [];

// ───────────────────────────────────────
//  CONNECTION TEST
// ───────────────────────────────────────
async function testConnection() {
    console.log('[JARVIS] Testing API connection...');
    for (let i = 0; i < apiKeys.length; i++) {
        currentKeyIndex = i;
        genAI = getGenAI();
        try {
            const model = genAI.getGenerativeModel({ model: MODEL_FAST });
            await model.generateContent('ping');
            console.log(`[JARVIS] ✓ Key ${i + 1} OK — using ${MODEL_FAST}. System online.`);
            return;
        } catch (err) {
            logError(err);
            console.error(`[JARVIS] ✗ Key ${i + 1} failed: ${err.message}`);
        }
    }
    console.error('[JARVIS] All keys failed. Check your .env file.');
}

// ───────────────────────────────────────
//  EXPRESS APP
// ───────────────────────────────────────
const app  = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static('public'));

// ── POST /api/chat ── Streaming endpoint ──────────────────────
app.post('/api/chat', async (req, res) => {
    const userMessage = req.body.message?.trim();
    if (!userMessage) return res.status(400).json({ reply: 'Empty message, Sir.' });

    // Routing
    const isComplex  = matchesKeywords(userMessage, KW_COMPLEX);
    const isSearch   = matchesKeywords(userMessage, KW_SEARCH);
    const isSchedule = matchesKeywords(userMessage, KW_SCHEDULE);
    const isNav      = matchesKeywords(userMessage, KW_NAV);
    const emotion    = detectEmotion(userMessage);
    const targetModel = isComplex ? MODEL_PRO : MODEL_FAST;

    // Build context prefixes
    let prefix = '';
    if (emotion !== 'netral')   prefix += EMPATHY_CONTEXT[emotion];
    if (isSearch) {
        const clean = userMessage.toLowerCase()
            .replace(/(ingat|cari|pernah|dulu|memori|tentang|apa|siapa|dimana|jarvis)/g, '').trim();
        const memories = await searchMemories(clean || userMessage);
        if (memories.length > 0)
            prefix += `[MEMORI LAMA: "${memories.join('", "')}"] `;
    }
    if (isSchedule) {
        const sched = await getScheduleForToday();
        prefix += sched
            ? `[JADWAL HARI INI:\n${sched}] `
            : '[JADWAL: Tidak ada jadwal kuliah hari ini.] ';
    }
    if (isNav) {
        const travel = await getTravelTime();
        prefix += `[NAVIGASI: ${travel}] `;
    }

    // Persist & push to in-memory history
    saveMessage('user', userMessage);
    chatHistory.push({ role: 'user', parts: [{ text: prefix + userMessage }] });

    // Trim in-memory history — keep last 10 turns (20 items) to stay within context limits
    if (chatHistory.length > 20) chatHistory = chatHistory.slice(-20);

    // Streaming response
    let attempts = 0;
    while (attempts < apiKeys.length) {
        try {
            res.setHeader('Content-Type', 'application/x-ndjson');
            res.setHeader('Cache-Control', 'no-cache');

            const model = genAI.getGenerativeModel({
                model: targetModel,
                systemInstruction: SYSTEM_PROMPT,
                safetySettings
            });

            const result = await model.generateContentStream({ contents: chatHistory });

            let fullText = '';
            for await (const chunk of result.stream) {
                const text = chunk.text?.();
                if (text) {
                    fullText += text;
                    res.write(JSON.stringify({ chunk: text, model: targetModel, emotion }) + '\n');
                }
            }

            saveMessage('model', fullText);
            chatHistory.push({ role: 'model', parts: [{ text: fullText }] });
            return res.end();

        } catch (error) {
            if (res.headersSent) {
                res.write(JSON.stringify({ chunk: '\n[JARVIS: Koneksi terputus, Sir.]', error: error.message }) + '\n');
                return res.end();
            }

            const status = error.status ?? (error.message?.includes('429') ? 429 : 500);
            if ([401, 429].includes(status) && attempts < apiKeys.length - 1) {
                console.warn(`[JARVIS] Key ${currentKeyIndex + 1} rate-limited (${status}). Switching...`);
                currentKeyIndex = (currentKeyIndex + 1) % apiKeys.length;
                genAI = getGenAI();
                attempts++;
                continue;
            }

            logError(error);
            if (status === 401 || (status === 400 && error.message?.includes('key')))
                return res.status(401).json({ reply: 'API Key tidak valid, Sir.', technical: error.message });
            if (status === 429)
                return res.status(429).json({ reply: 'Kuota API habis, Sir. Mencoba kembali nanti.', technical: error.message });

            return res.status(500).json({ reply: 'API sedang bermasalah, Sir.', technical: error.message });
        }
    }
});

// ── GET /api/stats ── Dashboard stats endpoint ────────────────
app.get('/api/stats', async (req, res) => {
    try {
        const stats = await getDbStats();
        res.json({
            db_total_messages: stats.total,
            active_key_index:  currentKeyIndex + 1,
            total_keys:        apiKeys.length,
            model_fast:        MODEL_FAST,
            model_pro:         MODEL_PRO,
            uptime_seconds:    Math.floor(process.uptime()),
            session_history:   chatHistory.length
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── GET /api/schedule ── Jadwal hari ini ─────────────────────
app.get('/api/schedule', async (req, res) => {
    const sched = await getScheduleForToday();
    res.json({ schedule: sched, today: new Date().toLocaleDateString('id-ID', { weekday: 'long' }) });
});

// ── POST /api/schedule ── Tambah jadwal ──────────────────────
app.post('/api/schedule', (req, res) => {
    const { day, subject, time, room } = req.body;
    if (!day || !subject || !time || !room)
        return res.status(400).json({ error: 'day, subject, time, room are required.' });

    db.run('INSERT INTO schedules (day, subject, time, room) VALUES (?, ?, ?, ?)',
        [day, subject, time, room],
        function(err) {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ id: this.lastID, message: 'Schedule saved, Sir.' });
        }
    );
});

// ── POST /api/clear-session ── Reset in-memory history ───────
app.post('/api/clear-session', (req, res) => {
    chatHistory = [];
    res.json({ message: 'Session memory cleared, Sir.' });
});

// ───────────────────────────────────────
//  SERVER START
// ───────────────────────────────────────
app.listen(PORT, async () => {
    console.log(`\n╔══════════════════════════════════════╗`);
    console.log(`║   J.A.R.V.I.S — System Online       ║`);
    console.log(`║   http://localhost:${PORT}               ║`);
    console.log(`╚══════════════════════════════════════╝\n`);

    // Load last 20 messages from DB into in-memory history
    const saved = await loadHistory(20);
    chatHistory = [...saved];
    console.log(`[DB] Loaded ${saved.length} messages from permanent memory.`);

    await testConnection();
});
