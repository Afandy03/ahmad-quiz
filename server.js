const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3000;

// DATA_DIR: เมื่อ deploy บน Railway ให้ตั้งค่า DATA_DIR=/data (persistent volume)
// เมื่อ dev ใน local จะใช้ path ปกติ
const DATA_DIR = process.env.DATA_DIR || null;
const uploadsDir = DATA_DIR ? path.join(DATA_DIR, 'uploads') : path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const DB_PATH = DATA_DIR ? path.join(DATA_DIR, 'quiz.db') : path.join(__dirname, 'quiz.db');
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ===== SCHEMA =====
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'student',
    points INTEGER NOT NULL DEFAULT 0,
    total_points_earned INTEGER NOT NULL DEFAULT 0,
    avatar_color TEXT NOT NULL DEFAULT '#7c6fc4',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS subjects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT '📚',
    color TEXT NOT NULL DEFAULT '#7c6fc4',
    bg_color TEXT NOT NULL DEFAULT '#ede9f7',
    description TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS quiz_sets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    cooldown_hours INTEGER NOT NULL DEFAULT 24,
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject_id INTEGER NOT NULL,
    quiz_set_id INTEGER,
    question_text TEXT NOT NULL,
    image_path TEXT,
    options TEXT NOT NULL,
    correct_answer INTEGER NOT NULL,
    explanation TEXT,
    points_correct INTEGER NOT NULL DEFAULT 5,
    points_wrong INTEGER NOT NULL DEFAULT -2,
    min_answer_seconds INTEGER NOT NULL DEFAULT 5,
    difficulty TEXT NOT NULL DEFAULT 'medium',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
    FOREIGN KEY (quiz_set_id) REFERENCES quiz_sets(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS quiz_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    subject_id INTEGER NOT NULL,
    quiz_set_id INTEGER,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    finished_at DATETIME,
    total_questions INTEGER NOT NULL DEFAULT 0,
    correct_count INTEGER NOT NULL DEFAULT 0,
    wrong_count INTEGER NOT NULL DEFAULT 0,
    points_earned INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (subject_id) REFERENCES subjects(id),
    FOREIGN KEY (quiz_set_id) REFERENCES quiz_sets(id)
  );

  CREATE TABLE IF NOT EXISTS quiz_answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    question_id INTEGER NOT NULL,
    selected_answer INTEGER,
    is_correct INTEGER NOT NULL DEFAULT 0,
    time_taken_seconds REAL NOT NULL DEFAULT 0,
    points_change INTEGER NOT NULL DEFAULT 0,
    answered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (session_id) REFERENCES quiz_sessions(id),
    FOREIGN KEY (question_id) REFERENCES questions(id)
  );

  CREATE TABLE IF NOT EXISTS rewards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    image_path TEXT,
    points_cost INTEGER NOT NULL,
    quantity INTEGER NOT NULL DEFAULT -1,
    is_available INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS redemptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    reward_id INTEGER NOT NULL,
    points_spent INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    redeemed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (reward_id) REFERENCES rewards(id)
  );

  CREATE TABLE IF NOT EXISTS monthly_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    subject_id INTEGER NOT NULL,
    month_year TEXT NOT NULL,
    correct_count INTEGER NOT NULL DEFAULT 0,
    wrong_count INTEGER NOT NULL DEFAULT 0,
    total_answered INTEGER NOT NULL DEFAULT 0,
    points_earned INTEGER NOT NULL DEFAULT 0,
    UNIQUE(user_id, subject_id, month_year),
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (subject_id) REFERENCES subjects(id)
  );
`);

// Migrations for existing DBs
['ALTER TABLE questions ADD COLUMN quiz_set_id INTEGER REFERENCES quiz_sets(id)',
 'ALTER TABLE quiz_sessions ADD COLUMN quiz_set_id INTEGER REFERENCES quiz_sets(id)']
  .forEach(sql => { try { db.exec(sql); } catch(e) {} });

// Seed default data
const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
if (userCount === 0) {
  const adminHash = bcrypt.hashSync('admin1234', 10);
  const studentHash = bcrypt.hashSync('student123', 10);
  db.prepare(`INSERT INTO users (username, password_hash, display_name, role, avatar_color) VALUES (?, ?, ?, ?, ?)`).run('admin', adminHash, 'แอดมิน', 'admin', '#e07b54');
  db.prepare(`INSERT INTO users (username, password_hash, display_name, role, avatar_color) VALUES (?, ?, ?, ?, ?)`).run('ahmad', studentHash, 'อะหมัด', 'student', '#7c6fc4');

  const subjects = [
    ['คณิตศาสตร์', '🔢', '#4a90d9', '#e8f2fd', 'เลขคณิต พีชคณิต เรขาคณิต', 1],
    ['ภาษาไทย', '📖', '#e07b54', '#fdf0ea', 'การอ่าน การเขียน ไวยากรณ์', 2],
    ['วิทยาศาสตร์', '🔬', '#5bb85b', '#edf7ed', 'ฟิสิกส์ เคมี ชีววิทยา', 3],
    ['สังคมศึกษา', '🌏', '#9b59b6', '#f4eef9', 'ประวัติศาสตร์ ภูมิศาสตร์ หน้าที่พลเมือง', 4],
    ['ภาษาอังกฤษ', '🌐', '#e74c3c', '#fdecea', 'Grammar Vocabulary Reading', 5],
    ['ศิลปะ', '🎨', '#f39c12', '#fef9e7', 'ทัศนศิลป์ ดนตรี นาฏศิลป์', 6],
  ];
  const insertSubject = db.prepare(`INSERT INTO subjects (name, icon, color, bg_color, description, sort_order) VALUES (?, ?, ?, ?, ?, ?)`);
  subjects.forEach(s => insertSubject.run(...s));
}

// Multer
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${Math.random().toString(36).substr(2, 9)}${ext}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 }, fileFilter: (req, file, cb) => cb(null, /jpeg|jpg|png|gif|webp/.test(file.mimetype)) });

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// ถ้าใช้ DATA_DIR (production) ให้ serve uploads จาก DATA_DIR ก่อน
if (DATA_DIR) {
  app.use('/uploads', express.static(uploadsDir));
}
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({
  secret: process.env.SESSION_SECRET || 'ahmad-quiz-secret-local-dev',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000 } // 7 วัน
}));

const requireAuth = (req, res, next) => { if (!req.session.userId) return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบ' }); next(); };
const requireAdmin = (req, res, next) => { if (!req.session.userId || req.session.role !== 'admin') return res.status(403).json({ error: 'ไม่มีสิทธิ์' }); next(); };

function updateMonthlyStats(userId, subjectId, isCorrect, points) {
  const monthYear = new Date().toISOString().slice(0, 7);
  db.prepare(`INSERT INTO monthly_stats (user_id, subject_id, month_year, correct_count, wrong_count, total_answered, points_earned) VALUES (?, ?, ?, ?, ?, 1, ?) ON CONFLICT(user_id, subject_id, month_year) DO UPDATE SET correct_count=correct_count+?,wrong_count=wrong_count+?,total_answered=total_answered+1,points_earned=points_earned+?`)
    .run(userId, subjectId, monthYear, isCorrect?1:0, isCorrect?0:1, points, isCorrect?1:0, isCorrect?0:1, points);
}

// ===== AUTH =====
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) return res.status(401).json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
  req.session.userId = user.id; req.session.role = user.role; req.session.displayName = user.display_name;
  res.json({ role: user.role, displayName: user.display_name, points: user.points });
});
app.post('/api/logout', (req, res) => { req.session.destroy(); res.json({ ok: true }); });
app.get('/api/me', requireAuth, (req, res) => {
  const user = db.prepare('SELECT id, username, display_name, role, points, total_points_earned, avatar_color FROM users WHERE id = ?').get(req.session.userId);
  res.json(user);
});

// ===== MIND MAP =====
app.get('/api/mindmap', requireAuth, (req, res) => {
  const subjects = db.prepare('SELECT * FROM subjects WHERE is_active = 1 ORDER BY sort_order').all();
  const userId = req.session.userId;
  const isStudent = req.session.role === 'student';

  subjects.forEach(subj => {
    const sets = db.prepare('SELECT * FROM quiz_sets WHERE subject_id = ? AND is_active = 1 ORDER BY sort_order, id').all(subj.id);
    sets.forEach(set => {
      set.question_count = db.prepare('SELECT COUNT(*) as c FROM questions WHERE quiz_set_id = ? AND is_active = 1').get(set.id)?.c || 0;
      if (isStudent) {
        const last = db.prepare('SELECT finished_at FROM quiz_sessions WHERE user_id = ? AND quiz_set_id = ? AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1').get(userId, set.id);
        if (last?.finished_at) {
          const expires = new Date(new Date(last.finished_at).getTime() + set.cooldown_hours * 3600000);
          set.cooldown_expires_at = expires > new Date() ? expires.toISOString() : null;
        } else {
          set.cooldown_expires_at = null;
        }
        set.is_available = !set.cooldown_expires_at && set.question_count > 0;
      } else {
        set.cooldown_expires_at = null;
        set.is_available = set.question_count > 0;
      }
    });
    subj.quiz_sets = sets;
  });
  res.json(subjects);
});

// ===== SUBJECTS =====
app.get('/api/subjects', requireAuth, (req, res) => {
  const subjects = db.prepare('SELECT * FROM subjects WHERE is_active = 1 ORDER BY sort_order').all();
  res.json(subjects);
});
app.get('/api/subjects/all', requireAdmin, (req, res) => res.json(db.prepare('SELECT * FROM subjects ORDER BY sort_order').all()));
app.post('/api/subjects', requireAdmin, (req, res) => {
  const { name, icon, color, bg_color, description } = req.body;
  const maxOrder = db.prepare('SELECT MAX(sort_order) as m FROM subjects').get().m || 0;
  const result = db.prepare(`INSERT INTO subjects (name, icon, color, bg_color, description, sort_order) VALUES (?, ?, ?, ?, ?, ?)`).run(name, icon||'📚', color||'#7c6fc4', bg_color||'#ede9f7', description||'', maxOrder+1);
  res.json({ id: result.lastInsertRowid });
});
app.put('/api/subjects/:id', requireAdmin, (req, res) => {
  const { name, icon, color, bg_color, description, is_active } = req.body;
  db.prepare(`UPDATE subjects SET name=?,icon=?,color=?,bg_color=?,description=?,is_active=? WHERE id=?`).run(name, icon, color, bg_color, description, is_active?1:0, req.params.id);
  res.json({ ok: true });
});
app.delete('/api/subjects/:id', requireAdmin, (req, res) => { db.prepare('DELETE FROM subjects WHERE id=?').run(req.params.id); res.json({ ok: true }); });

// ===== QUIZ SETS =====
app.get('/api/quizsets', requireAdmin, (req, res) => {
  const { subject_id } = req.query;
  let q = `SELECT qs.*, s.name as subject_name, s.icon as subject_icon, (SELECT COUNT(*) FROM questions WHERE quiz_set_id=qs.id AND is_active=1) as question_count FROM quiz_sets qs JOIN subjects s ON qs.subject_id=s.id`;
  const params = [];
  if (subject_id) { q += ' WHERE qs.subject_id=?'; params.push(subject_id); }
  q += ' ORDER BY s.sort_order, qs.sort_order, qs.id';
  res.json(db.prepare(q).all(...params));
});

app.get('/api/quizsets/subject/:subjectId', requireAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM quiz_sets WHERE subject_id=? AND is_active=1 ORDER BY sort_order, id').all(req.params.subjectId));
});

app.post('/api/quizsets', requireAdmin, (req, res) => {
  const { subject_id, name, description, cooldown_hours } = req.body;
  const maxOrder = db.prepare('SELECT MAX(sort_order) as m FROM quiz_sets WHERE subject_id=?').get(subject_id)?.m || 0;
  const result = db.prepare('INSERT INTO quiz_sets (subject_id, name, description, cooldown_hours, sort_order) VALUES (?,?,?,?,?)').run(subject_id, name, description||'', cooldown_hours||24, maxOrder+1);
  res.json({ id: result.lastInsertRowid });
});

app.put('/api/quizsets/:id', requireAdmin, (req, res) => {
  const { name, description, cooldown_hours, is_active } = req.body;
  db.prepare('UPDATE quiz_sets SET name=?,description=?,cooldown_hours=?,is_active=? WHERE id=?').run(name, description||'', cooldown_hours||24, is_active?1:0, req.params.id);
  res.json({ ok: true });
});

app.delete('/api/quizsets/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM quiz_sets WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ===== QUESTIONS =====
app.get('/api/questions', requireAdmin, (req, res) => {
  const { subject_id, quiz_set_id } = req.query;
  let q = `SELECT qn.*, s.name as subject_name, qs.name as quiz_set_name FROM questions qn JOIN subjects s ON qn.subject_id=s.id LEFT JOIN quiz_sets qs ON qn.quiz_set_id=qs.id`;
  const wheres = []; const params = [];
  if (subject_id) { wheres.push('qn.subject_id=?'); params.push(subject_id); }
  if (quiz_set_id) { wheres.push('qn.quiz_set_id=?'); params.push(quiz_set_id); }
  if (wheres.length) q += ' WHERE ' + wheres.join(' AND ');
  q += ' ORDER BY qn.created_at DESC';
  res.json(db.prepare(q).all(...params));
});

app.post('/api/questions', requireAdmin, upload.single('image'), (req, res) => {
  const { subject_id, quiz_set_id, question_text, options, correct_answer, explanation, points_correct, points_wrong, min_answer_seconds, difficulty } = req.body;
  const image_path = req.file ? `/uploads/${req.file.filename}` : null;
  const result = db.prepare(`INSERT INTO questions (subject_id, quiz_set_id, question_text, image_path, options, correct_answer, explanation, points_correct, points_wrong, min_answer_seconds, difficulty) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(subject_id, quiz_set_id||null, question_text, image_path, options, correct_answer, explanation||'', points_correct||5, points_wrong||-2, min_answer_seconds||5, difficulty||'medium');
  res.json({ id: result.lastInsertRowid });
});

app.put('/api/questions/:id', requireAdmin, upload.single('image'), (req, res) => {
  const { question_text, options, correct_answer, explanation, points_correct, points_wrong, min_answer_seconds, difficulty, is_active, quiz_set_id, subject_id } = req.body;
  const existing = db.prepare('SELECT image_path FROM questions WHERE id=?').get(req.params.id);
  const image_path = req.file ? `/uploads/${req.file.filename}` : existing?.image_path;
  db.prepare(`UPDATE questions SET question_text=?,image_path=?,options=?,correct_answer=?,explanation=?,points_correct=?,points_wrong=?,min_answer_seconds=?,difficulty=?,is_active=?,quiz_set_id=?,subject_id=? WHERE id=?`).run(question_text, image_path, options, correct_answer, explanation||'', points_correct, points_wrong, min_answer_seconds, difficulty, is_active?1:0, quiz_set_id||null, subject_id, req.params.id);
  res.json({ ok: true });
});

app.delete('/api/questions/:id', requireAdmin, (req, res) => { db.prepare('DELETE FROM questions WHERE id=?').run(req.params.id); res.json({ ok: true }); });

// ===== QUIZ =====
app.post('/api/quiz/start', requireAuth, (req, res) => {
  try {
    const { quiz_set_id, count } = req.body;
    if (req.session.role !== 'student') return res.status(403).json({ error: 'เฉพาะนักเรียนเท่านั้น' });
    if (!quiz_set_id) return res.status(400).json({ error: 'ไม่ได้ระบุชุดข้อสอบ' });

    const set = db.prepare('SELECT * FROM quiz_sets WHERE id=? AND is_active=1').get(quiz_set_id);
    if (!set) return res.status(404).json({ error: 'ไม่พบชุดข้อสอบ' });

    // Cooldown check
    const last = db.prepare('SELECT finished_at FROM quiz_sessions WHERE user_id=? AND quiz_set_id=? AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1').get(req.session.userId, quiz_set_id);
    if (last?.finished_at) {
      const expires = new Date(new Date(last.finished_at).getTime() + set.cooldown_hours * 3600000);
      if (expires > new Date()) return res.status(429).json({ error: 'ยังอยู่ในช่วงคูลดาวน์', expires_at: expires.toISOString() });
    }

    const safeCount = Math.max(1, Math.min(parseInt(count) || 10, 100));
    const questions = db.prepare(`SELECT id, question_text, image_path, options, points_correct, points_wrong, min_answer_seconds, difficulty FROM questions WHERE quiz_set_id=? AND is_active=1 ORDER BY RANDOM() LIMIT ?`).all(quiz_set_id, safeCount);
    if (questions.length === 0) return res.status(400).json({ error: 'ยังไม่มีข้อสอบในชุดนี้' });

    const questions_shuffled = questions.map(q => {
      const opts = JSON.parse(q.options);
      const shuffled = opts.map((o, i) => ({ text: o, originalIndex: i })).sort(() => Math.random() - 0.5);
      return { ...q, options: shuffled.map(o => o.text), shuffleMap: shuffled.map(o => o.originalIndex) };
    });

    const sessionRow = db.prepare(`INSERT INTO quiz_sessions (user_id, subject_id, quiz_set_id, total_questions) VALUES (?,?,?,?)`).run(req.session.userId, set.subject_id, quiz_set_id, questions_shuffled.length);

    req.session.quizSession = { sessionId: sessionRow.lastInsertRowid, subjectId: set.subject_id, quizSetId: quiz_set_id, questions: questions_shuffled, currentIndex: 0, answeredIds: [] };

    res.json({ sessionId: sessionRow.lastInsertRowid, totalQuestions: questions_shuffled.length, setName: set.name, firstQuestion: { index: 0, total: questions_shuffled.length, ...stripAnswer(questions_shuffled[0]) } });
  } catch(err) {
    console.error('quiz/start error:', err);
    res.status(500).json({ error: 'เกิดข้อผิดพลาดในเซิร์ฟเวอร์: ' + err.message });
  }
});

function stripAnswer(q) { const s = {...q}; delete s.correct_answer; return s; }

app.post('/api/quiz/answer', requireAuth, (req, res) => {
  const { questionId, selectedAnswer, timeTaken } = req.body;
  const qs = req.session.quizSession;
  if (!qs) return res.status(400).json({ error: 'ไม่มีเซสชั่น' });
  if (qs.answeredIds.includes(questionId)) return res.status(400).json({ error: 'ตอบไปแล้ว' });

  const currentQ = qs.questions[qs.currentIndex];
  if (currentQ.id !== questionId) return res.status(400).json({ error: 'คำถามไม่ตรงกัน' });

  const orig = db.prepare('SELECT correct_answer, explanation, points_correct, points_wrong, min_answer_seconds FROM questions WHERE id=?').get(questionId);
  const mappedAnswer = currentQ.shuffleMap ? currentQ.shuffleMap[selectedAnswer] : selectedAnswer;
  const isCorrect = mappedAnswer === orig.correct_answer;
  const isTooFast = timeTaken < orig.min_answer_seconds;

  let pointsChange = 0;
  if (!isTooFast && selectedAnswer !== null) {
    pointsChange = isCorrect ? orig.points_correct : orig.points_wrong;
  }

  db.prepare(`INSERT INTO quiz_answers (session_id, question_id, selected_answer, is_correct, time_taken_seconds, points_change) VALUES (?,?,?,?,?,?)`).run(qs.sessionId, questionId, mappedAnswer, isCorrect?1:0, timeTaken, pointsChange);

  if (!isTooFast && pointsChange !== 0) {
    db.prepare('UPDATE users SET points=MAX(0,points+?), total_points_earned=total_points_earned+MAX(0,?) WHERE id=?').run(pointsChange, pointsChange, req.session.userId);
    updateMonthlyStats(req.session.userId, qs.subjectId, isCorrect, pointsChange);
  }
  if (!isTooFast) {
    db.prepare(`UPDATE quiz_sessions SET correct_count=correct_count+?,wrong_count=wrong_count+?,points_earned=points_earned+MAX(0,?) WHERE id=?`).run(isCorrect?1:0, isCorrect?0:1, pointsChange, qs.sessionId);
  }

  qs.answeredIds.push(questionId);
  qs.currentIndex++;

  const currentUser = db.prepare('SELECT points FROM users WHERE id=?').get(req.session.userId);
  let nextQuestion = null;
  if (qs.currentIndex < qs.questions.length) {
    nextQuestion = { index: qs.currentIndex, total: qs.questions.length, ...stripAnswer(qs.questions[qs.currentIndex]) };
  } else {
    db.prepare('UPDATE quiz_sessions SET finished_at=CURRENT_TIMESTAMP WHERE id=?').run(qs.sessionId);
    delete req.session.quizSession;
  }

  res.json({ isCorrect, isTooFast, pointsChange: isTooFast?0:pointsChange, currentPoints: currentUser.points, correctAnswer: orig.correct_answer, explanation: orig.explanation, nextQuestion });
});

// ===== REWARDS =====
app.get('/api/rewards', requireAuth, (req, res) => res.json(db.prepare('SELECT * FROM rewards WHERE is_available=1 ORDER BY points_cost').all()));
app.get('/api/rewards/all', requireAdmin, (req, res) => res.json(db.prepare('SELECT * FROM rewards ORDER BY created_at DESC').all()));
app.post('/api/rewards', requireAdmin, upload.single('image'), (req, res) => {
  const { name, description, points_cost, quantity } = req.body;
  const image_path = req.file ? `/uploads/${req.file.filename}` : null;
  const result = db.prepare(`INSERT INTO rewards (name, description, image_path, points_cost, quantity) VALUES (?,?,?,?,?)`).run(name, description||'', image_path, points_cost, quantity||-1);
  res.json({ id: result.lastInsertRowid });
});
app.put('/api/rewards/:id', requireAdmin, upload.single('image'), (req, res) => {
  const { name, description, points_cost, quantity, is_available } = req.body;
  const existing = db.prepare('SELECT image_path FROM rewards WHERE id=?').get(req.params.id);
  const image_path = req.file ? `/uploads/${req.file.filename}` : existing?.image_path;
  db.prepare(`UPDATE rewards SET name=?,description=?,image_path=?,points_cost=?,quantity=?,is_available=? WHERE id=?`).run(name, description, image_path, points_cost, quantity, is_available?1:0, req.params.id);
  res.json({ ok: true });
});
app.delete('/api/rewards/:id', requireAdmin, (req, res) => { db.prepare('DELETE FROM rewards WHERE id=?').run(req.params.id); res.json({ ok: true }); });
app.post('/api/rewards/:id/redeem', requireAuth, (req, res) => {
  if (req.session.role !== 'student') return res.status(403).json({ error: 'เฉพาะนักเรียน' });
  const reward = db.prepare('SELECT * FROM rewards WHERE id=? AND is_available=1').get(req.params.id);
  if (!reward) return res.status(404).json({ error: 'ไม่พบของรางวัล' });
  const user = db.prepare('SELECT points FROM users WHERE id=?').get(req.session.userId);
  if (user.points < reward.points_cost) return res.status(400).json({ error: 'แต้มไม่เพียงพอ' });
  if (reward.quantity === 0) return res.status(400).json({ error: 'ของรางวัลหมดแล้ว' });
  db.prepare('UPDATE users SET points=points-? WHERE id=?').run(reward.points_cost, req.session.userId);
  if (reward.quantity > 0) db.prepare('UPDATE rewards SET quantity=quantity-1 WHERE id=?').run(reward.id);
  db.prepare('INSERT INTO redemptions (user_id, reward_id, points_spent) VALUES (?,?,?)').run(req.session.userId, reward.id, reward.points_cost);
  const updated = db.prepare('SELECT points FROM users WHERE id=?').get(req.session.userId);
  res.json({ ok: true, currentPoints: updated.points });
});
app.get('/api/redemptions', requireAuth, (req, res) => {
  const q = req.session.role === 'admin'
    ? `SELECT r.*, u.display_name, rw.name as reward_name, rw.image_path FROM redemptions r JOIN users u ON r.user_id=u.id JOIN rewards rw ON r.reward_id=rw.id ORDER BY r.redeemed_at DESC`
    : `SELECT r.*, rw.name as reward_name, rw.image_path FROM redemptions r JOIN rewards rw ON r.reward_id=rw.id WHERE r.user_id=? ORDER BY r.redeemed_at DESC`;
  res.json(req.session.role === 'admin' ? db.prepare(q).all() : db.prepare(q).all(req.session.userId));
});
app.put('/api/redemptions/:id/status', requireAdmin, (req, res) => { db.prepare('UPDATE redemptions SET status=? WHERE id=?').run(req.body.status, req.params.id); res.json({ ok: true }); });

// ===== STATS =====
app.get('/api/stats/monthly', requireAuth, (req, res) => {
  const userId = req.session.role === 'admin' && req.query.userId ? req.query.userId : req.session.userId;
  const monthYear = req.query.month || new Date().toISOString().slice(0, 7);
  res.json(db.prepare(`SELECT ms.*, s.name as subject_name, s.icon, s.color FROM monthly_stats ms JOIN subjects s ON ms.subject_id=s.id WHERE ms.user_id=? AND ms.month_year=? ORDER BY ms.total_answered DESC`).all(userId, monthYear));
});
app.get('/api/stats/overview', requireAuth, (req, res) => {
  const userId = req.session.role === 'admin' && req.query.userId ? req.query.userId : req.session.userId;
  const user = db.prepare('SELECT points, total_points_earned FROM users WHERE id=?').get(userId);
  const totalSessions = db.prepare('SELECT COUNT(*) as c FROM quiz_sessions WHERE user_id=? AND finished_at IS NOT NULL').get(userId).c;
  const totalCorrect = db.prepare('SELECT SUM(correct_count) as s FROM quiz_sessions WHERE user_id=?').get(userId).s || 0;
  const totalWrong = db.prepare('SELECT SUM(wrong_count) as s FROM quiz_sessions WHERE user_id=?').get(userId).s || 0;
  const redemptionCount = db.prepare('SELECT COUNT(*) as c FROM redemptions WHERE user_id=?').get(userId).c;
  res.json({ ...user, totalSessions, totalCorrect, totalWrong, redemptionCount });
});

// ===== ADMIN DASHBOARD =====
app.get('/api/admin/dashboard', requireAdmin, (req, res) => {
  const students = db.prepare("SELECT COUNT(*) as c FROM users WHERE role='student'").get().c;
  const questions = db.prepare('SELECT COUNT(*) as c FROM questions WHERE is_active=1').get().c;
  const sets = db.prepare('SELECT COUNT(*) as c FROM quiz_sets WHERE is_active=1').get().c;
  const sessions = db.prepare('SELECT COUNT(*) as c FROM quiz_sessions WHERE finished_at IS NOT NULL').get().c;
  const correct = db.prepare('SELECT SUM(correct_count) as s FROM quiz_sessions WHERE finished_at IS NOT NULL').get().s || 0;
  const redemptions = db.prepare('SELECT COUNT(*) as c FROM redemptions').get().c;
  res.json({ students, questions, sets, sessions, correct, redemptions });
});

// ===== LEADERBOARD =====
app.get('/api/leaderboard', requireAuth, (req, res) => {
  const students = db.prepare(`
    SELECT u.id, u.display_name, u.avatar_color, u.points, u.total_points_earned,
      (SELECT COUNT(*) FROM quiz_sessions qs WHERE qs.user_id=u.id AND qs.finished_at IS NOT NULL) as total_sessions,
      (SELECT SUM(qs.correct_count) FROM quiz_sessions qs WHERE qs.user_id=u.id) as total_correct
    FROM users u WHERE u.role='student'
    ORDER BY u.total_points_earned DESC, u.points DESC
    LIMIT 20
  `).all();
  res.json(students);
});

// ===== ADMIN =====
app.get('/api/admin/students', requireAdmin, (req, res) => res.json(db.prepare("SELECT id, username, display_name, points, total_points_earned, avatar_color, created_at FROM users WHERE role='student'").all()));
app.post('/api/admin/students', requireAdmin, (req, res) => {
  const { username, password, display_name, avatar_color } = req.body;
  try {
    const result = db.prepare('INSERT INTO users (username, password_hash, display_name, role, avatar_color) VALUES (?,?,?,"student",?)').run(username, bcrypt.hashSync(password, 10), display_name, avatar_color||'#7c6fc4');
    res.json({ id: result.lastInsertRowid });
  } catch(e) { res.status(400).json({ error: 'ชื่อผู้ใช้นี้มีอยู่แล้ว' }); }
});
app.put('/api/admin/students/:id/points', requireAdmin, (req, res) => { db.prepare('UPDATE users SET points=MAX(0,points+?) WHERE id=?').run(req.body.points, req.params.id); res.json({ ok: true }); });
app.delete('/api/admin/students/:id/cooldown', requireAdmin, (req, res) => {
  const { quiz_set_id } = req.body;
  if (quiz_set_id) {
    db.prepare('UPDATE quiz_sessions SET finished_at=NULL WHERE user_id=? AND quiz_set_id=? AND finished_at IS NOT NULL').run(req.params.id, quiz_set_id);
  } else {
    db.prepare('UPDATE quiz_sessions SET finished_at=NULL WHERE user_id=? AND finished_at IS NOT NULL').run(req.params.id);
  }
  res.json({ ok: true });
});
app.get('/api/admin/students/:id/history', requireAdmin, (req, res) => {
  const sessions = db.prepare(`
    SELECT qs.*, s.name as subject_name, s.icon as subject_icon, qset.name as set_name
    FROM quiz_sessions qs
    JOIN subjects s ON qs.subject_id=s.id
    LEFT JOIN quiz_sets qset ON qs.quiz_set_id=qset.id
    WHERE qs.user_id=? AND qs.finished_at IS NOT NULL
    ORDER BY qs.finished_at DESC LIMIT 30
  `).all(req.params.id);
  res.json(sessions);
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => {
  console.log(`\n🎓 เว็บข้อสอบอะหมัด พร้อมใช้งานที่ http://localhost:${PORT}`);
  console.log(`🗄️  Database: ${DB_PATH}`);
  console.log(`📁 Uploads:  ${uploadsDir}`);
  console.log(`👤 Admin:   admin / admin1234`);
  console.log(`👦 Student: ahmad / student123\n`);
});
