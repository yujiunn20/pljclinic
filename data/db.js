import path from "path";
import fs from "fs";
import sqlite3 from "sqlite3";
import { open } from "sqlite";

const DB_PATH = path.join(process.cwd(), "data", "clinic.db");

let _dbPromise;

/**
 * Get (and initialize) the sqlite database connection.
 */
export async function getDb() {
  if (_dbPromise) return _dbPromise;

  // Ensure folder exists
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

  _dbPromise = open({
    filename: DB_PATH,
    driver: sqlite3.Database,
  });

  const db = await _dbPromise;
  await initSchema(db);
  return db;
}

async function initSchema(db) {
  // ===== Page Views =====
  await db.exec(`
    CREATE TABLE IF NOT EXISTS page_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      page_type TEXT NOT NULL,   -- 'news' / 'health'
      page_id INTEGER,
      slug TEXT,
      path TEXT,
      view_date TEXT,            -- YYYY-MM-DD
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_page_views_type_date
    ON page_views(page_type, view_date);

    CREATE INDEX IF NOT EXISTS idx_page_views_slug
    ON page_views(slug);
  `);  

  // 1) Create table (new installs)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS clinic_info (
      id INTEGER PRIMARY KEY CHECK (id = 1),

      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      address TEXT NOT NULL,

      google_map_url TEXT,
      access TEXT,
      business_hours TEXT,
      show_live_progress INTEGER NOT NULL DEFAULT 1,

      mission_html TEXT,
      line_id TEXT,
      transport_html TEXT,
      parking_html TEXT,

      logo_path TEXT,
      qrcode_path TEXT,

      facebook_url TEXT,
      instagram_url TEXT,
      line_url TEXT,

      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    INSERT OR IGNORE INTO clinic_info (id, name, phone, address, business_hours)
    VALUES (1, '培力佳診所', '', '', '週一至週六 09:00-21:00 (週日休診)');  
  `);

  // --- Home Quick Links ---
  await db.exec(`
    CREATE TABLE IF NOT EXISTS home_quick_links (
      key TEXT PRIMARY KEY,
      desc TEXT,
      image_mode TEXT NOT NULL DEFAULT 'icon',
      icon_class TEXT,
      photo_path TEXT,
      is_featured INTEGER DEFAULT 0,
      sort_order INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT,
      updated_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_home_quick_links_featured
    ON home_quick_links(is_featured, sort_order, key);

    INSERT OR IGNORE INTO home_quick_links
    (key, desc, image_mode, icon_class, photo_path, is_featured, sort_order, is_active, created_at, updated_at)
    VALUES
    ('services',     '', 'icon', 'fa-stethoscope',     NULL, 1, 1, 1, datetime('now'), datetime('now')),
    ('clinic-time',  '', 'icon', 'fa-calendar-days',   NULL, 0, 2, 1, datetime('now'), datetime('now')),
    ('consult',      '', 'icon', 'fa-calendar-check',  NULL, 0, 3, 1, datetime('now'), datetime('now')),
    ('team',         '', 'icon', 'fa-user-doctor',     NULL, 0, 4, 1, datetime('now'), datetime('now')),
    ('news',         '', 'icon', 'fa-bullhorn',        NULL, 0, 5, 1, datetime('now'), datetime('now')),
    ('health-info',  '', 'icon', 'fa-notes-medical',   NULL, 0, 6, 1, datetime('now'), datetime('now')),
    ('qas',          '', 'icon', 'fa-circle-question', NULL, 0, 7, 1, datetime('now'), datetime('now')),
    ('clinic',       '', 'icon', 'fa-circle-info',     NULL, 0, 8, 1, datetime('now'), datetime('now')),
    ('online-services', '', 'icon', 'fa-link', NULL, 0, 9, 1, datetime('now'), datetime('now'));
  `);

  // --- Home Empower Section ---
  await db.exec(`
    CREATE TABLE IF NOT EXISTS home_empower_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      title TEXT,
      subtitle TEXT,
      updated_at TEXT
    );

    INSERT OR IGNORE INTO home_empower_settings (id, title, subtitle, updated_at)
    VALUES (
      1,
      '培力佳 H.O.M.E. 賦能醫學',
      '從根本改善，找回身與心的主導權',
      datetime('now')
    );

    CREATE TABLE IF NOT EXISTS home_empower_cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT,
      icon_class TEXT,
      service_id INTEGER,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT,
      updated_at TEXT,
      FOREIGN KEY(service_id) REFERENCES services(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_home_empower_cards_sort
    ON home_empower_cards(is_active, sort_order, id);
  `);  

  // 2) Migration for existing DBs: add business_hours if missing
  const cols = await db.all(`PRAGMA table_info(clinic_info)`);
  const colNames = cols.map((c) => c.name);

  if (!colNames.includes("business_hours")) {
    await db.exec(`ALTER TABLE clinic_info ADD COLUMN business_hours TEXT;`);
  }

  if (!colNames.includes("mission_html")) {
    await db.exec(`ALTER TABLE clinic_info ADD COLUMN mission_html TEXT;`);
  }
  if (!colNames.includes("line_id")) {
    await db.exec(`ALTER TABLE clinic_info ADD COLUMN line_id TEXT;`);
  }
  if (!colNames.includes("transport_html")) {
    await db.exec(`ALTER TABLE clinic_info ADD COLUMN transport_html TEXT;`);
  }
  if (!colNames.includes("parking_html")) {
    await db.exec(`ALTER TABLE clinic_info ADD COLUMN parking_html TEXT;`);
  }
  if (!colNames.includes("consult_intro_html")) {
    await db.exec(`ALTER TABLE clinic_info ADD COLUMN consult_intro_html TEXT;`);
  }
  if (!colNames.includes("services_intro")) {
    await db.exec(`ALTER TABLE clinic_info ADD COLUMN services_intro TEXT;`);
  }
  if (!colNames.includes("health_info_intro")) {
    await db.exec(`ALTER TABLE clinic_info ADD COLUMN health_info_intro TEXT;`);
  }
  if (!colNames.includes("hero_height")) {
    await db.exec(`ALTER TABLE clinic_info ADD COLUMN hero_height TEXT;`);
  }
  if (!colNames.includes("show_live_progress")) {
    await db.exec(`ALTER TABLE clinic_info ADD COLUMN show_live_progress INTEGER NOT NULL DEFAULT 1;`);
  }

  // 3) Backfill default if empty

  const empowerCountRow = await db.get(`SELECT COUNT(*) AS c FROM home_empower_cards`);
  const empowerCount = Number(empowerCountRow?.c || 0);

  if (empowerCount === 0) {
    await db.run(
      `INSERT INTO home_empower_cards
       (title, body, icon_class, service_id, sort_order, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'))`,
      ["減重賦能", "減重藥物能有效幫助減身，但如何打破復胖難關？我們陪您建立專屬計畫，維持長效健康體態。", "fa-scale-balanced", null, 1]
    );

    await db.run(
      `INSERT INTO home_empower_cards
       (title, body, icon_class, service_id, sort_order, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'))`,
      ["疼痛賦能", "身體疼痛總是反覆發作？讓我們陪您從根本找原因、改善動作與預防復發。", "fa-wave-square", null, 2]
    );

    await db.run(
      `INSERT INTO home_empower_cards
       (title, body, icon_class, service_id, sort_order, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'))`,
      ["高齡賦能", "增進未來的照護韌性，我們協助您找回健康自主權，迎接更安心的高齡生活。", "fa-heart-circle-check", null, 3]
    );
  }  

  await db.run(`
    UPDATE clinic_info
    SET business_hours = '週一至週六 09:00-21:00 (週日休診)'
    WHERE id = 1 AND (business_hours IS NULL OR business_hours = '')
  `);

  await db.run(`
    UPDATE clinic_info
    SET show_live_progress = 1
    WHERE id = 1 AND show_live_progress IS NULL
  `);  

}

export async function getClinicInfo() {
  const db = await getDb();
  return db.get("SELECT * FROM clinic_info WHERE id = 1");
}

export async function updateClinicInfo(patch) {
  const db = await getDb();

  // read current
  const cur = await getClinicInfo();

  const next = {
    name: patch.name ?? cur?.name ?? "培力佳診所",
    phone: patch.phone ?? cur?.phone ?? "",
    address: patch.address ?? cur?.address ?? "",
    google_map_url: patch.google_map_url ?? cur?.google_map_url ?? "",
    access: patch.access ?? cur?.access ?? "",

    // ✅ 關鍵：保留換行
    business_hours: patch.business_hours ?? cur?.business_hours ?? "",
    show_live_progress: patch.show_live_progress ?? cur?.show_live_progress ?? 1,
    services_intro: patch.services_intro ?? cur?.services_intro ?? "",
    health_info_intro: patch.health_info_intro ?? cur?.health_info_intro ?? "",

    // Rich text / extra fields
    mission_html: patch.mission_html ?? cur?.mission_html ?? "",
    line_id: patch.line_id ?? cur?.line_id ?? "",
    transport_html: patch.transport_html ?? cur?.transport_html ?? "",
    parking_html: patch.parking_html ?? cur?.parking_html ?? "",
    consult_intro_html: patch.consult_intro_html ?? cur?.consult_intro_html ?? "",

    logo_path: patch.logo_path ?? cur?.logo_path ?? "",
    qrcode_path: patch.qrcode_path ?? cur?.qrcode_path ?? "",
    facebook_url: patch.facebook_url ?? cur?.facebook_url ?? "",
    instagram_url: patch.instagram_url ?? cur?.instagram_url ?? "",
    line_url: patch.line_url ?? cur?.line_url ?? "",

    hero_height: patch.hero_height ?? cur?.hero_height ?? "medium",
  };

  await db.run(
    `UPDATE clinic_info
     SET name = ?, phone = ?, address = ?, google_map_url = ?, access = ?,
         business_hours = ?,
         show_live_progress = ?,
         services_intro = ?,         
         health_info_intro = ?,
         mission_html = ?, line_id = ?, transport_html = ?, parking_html = ?, consult_intro_html = ?,
         logo_path = ?, qrcode_path = ?,
         facebook_url = ?, instagram_url = ?, line_url = ?, hero_height = ?,
         updated_at = datetime('now')
     WHERE id = 1`,
    [
      next.name,
      next.phone,
      next.address,
      next.google_map_url,
      next.access,

      next.business_hours, // ✅ 新增
      next.show_live_progress,
      next.services_intro,
      next.health_info_intro,
      next.mission_html,
      next.line_id,
      next.transport_html,
      next.parking_html,
      next.consult_intro_html,
      next.logo_path,
      next.qrcode_path,
      next.facebook_url,
      next.instagram_url,
      next.line_url,
      next.hero_height,
    ]
  );

  return next;
}

// ===============================
// Schedule (clinic_time) - Weeks/Slots/Items/Cells
// ===============================

export async function listScheduleWeeks() {
  const db = await getDb();
  return db.all(
    `SELECT * FROM clinic_schedule_weeks ORDER BY start_date DESC`
  );
}

export async function getActiveScheduleWeek() {
  const db = await getDb();
  return db.get(
    `SELECT * FROM clinic_schedule_weeks
     WHERE is_active = 1
     ORDER BY start_date DESC
     LIMIT 1`
  );
}

export async function getScheduleWeekById(weekId) {
  const db = await getDb();
  return db.get(`SELECT * FROM clinic_schedule_weeks WHERE id = ?`, [weekId]);
}

export async function setActiveScheduleWeek(weekId) {
  const db = await getDb();
  await db.run(`UPDATE clinic_schedule_weeks SET is_active = 0 WHERE is_active = 1`);
  await db.run(`UPDATE clinic_schedule_weeks SET is_active = 1 WHERE id = ?`, [weekId]);
}

// 建立一週：同時建立預設 slots + 21 格空 cell
export async function createScheduleWeek(startDate, { copyFromWeekId = null } = {}) {
  const db = await getDb();

  // 1) 建 week
  const r = await db.run(
    `INSERT INTO clinic_schedule_weeks(start_date, is_active) VALUES(?, 1)`,
    [startDate]
  );
  const weekId = r.lastID;

  // 2) 預設 slots（若 copyFromWeekId 有值就複製）
  if (copyFromWeekId) {
    const srcSlots = await db.all(
      `SELECT slot_key, label, start_time, end_time, sort_order
       FROM clinic_schedule_slots WHERE week_id = ?
       ORDER BY sort_order, slot_key`,
      [copyFromWeekId]
    );
    for (const s of srcSlots) {
      await db.run(
        `INSERT INTO clinic_schedule_slots(week_id, slot_key, label, start_time, end_time, sort_order)
         VALUES(?,?,?,?,?,?)`,
        [weekId, s.slot_key, s.label, s.start_time, s.end_time, s.sort_order ?? 0]
      );
    }
  } else {
    const defaults = [
      { slot_key: "morning",   label: "早診", start_time: "08:30", end_time: "12:00", sort_order: 1 },
      { slot_key: "afternoon", label: "午診", start_time: "15:00", end_time: "18:00", sort_order: 2 },
      { slot_key: "evening",   label: "晚診", start_time: "18:00", end_time: "21:00", sort_order: 3 },
    ];
    for (const s of defaults) {
      await db.run(
        `INSERT INTO clinic_schedule_slots(week_id, slot_key, label, start_time, end_time, sort_order)
         VALUES(?,?,?,?,?,?)`,
        [weekId, s.slot_key, s.label, s.start_time, s.end_time, s.sort_order]
      );
    }
  }

  // 3) cells：copy 或建立 21 格空白
  if (copyFromWeekId) {
    const srcCells = await db.all(
      `SELECT slot_key, dow, item_id, override_note
       FROM clinic_schedule_cells
       WHERE week_id = ?`,
      [copyFromWeekId]
    );
    for (const c of srcCells) {
      await db.run(
        `INSERT INTO clinic_schedule_cells(week_id, slot_key, dow, item_id, override_note)
         VALUES(?,?,?,?,?)`,
        [weekId, c.slot_key, c.dow, c.item_id ?? null, c.override_note ?? null]
      );
    }
  } else {
    const slots = ["morning", "afternoon", "evening"];
    for (const slot_key of slots) {
      for (let dow = 1; dow <= 7; dow++) {
        await db.run(
          `INSERT INTO clinic_schedule_cells(week_id, slot_key, dow, item_id, override_note)
           VALUES(?,?,?,?,?)`,
          [weekId, slot_key, dow, null, null]
        );
      }
    }
  }

  return weekId;
}

export async function getScheduleSlots(weekId) {
  const db = await getDb();
  return db.all(
    `SELECT * FROM clinic_schedule_slots
     WHERE week_id = ?
     ORDER BY sort_order, slot_key`,
    [weekId]
  );
}

export async function upsertScheduleSlots(weekId, slots) {
  const db = await getDb();
  // slots: [{slot_key,label,start_time,end_time,sort_order}]
  for (const s of slots) {
    await db.run(
      `INSERT INTO clinic_schedule_slots(week_id, slot_key, label, start_time, end_time, sort_order, updated_at)
       VALUES(?,?,?,?,?,?, datetime('now'))
       ON CONFLICT(week_id, slot_key) DO UPDATE SET
         label=excluded.label,
         start_time=excluded.start_time,
         end_time=excluded.end_time,
         sort_order=excluded.sort_order,
         updated_at=datetime('now')`,
      [weekId, s.slot_key, s.label, s.start_time, s.end_time, s.sort_order ?? 0]
    );
  }
}

export async function listScheduleItems({ includeInactive = false } = {}) {
  const db = await getDb();
  if (includeInactive) {
    return db.all(
      `SELECT * FROM clinic_schedule_items ORDER BY is_active DESC, sort_order, id`
    );
  }
  return db.all(
    `SELECT * FROM clinic_schedule_items
     WHERE is_active = 1
     ORDER BY sort_order, id`
  );
}

export async function createScheduleItem({ name, note = null, kind = "service", style = "normal", sort_order = 0, team_member_id = null }) {
  const db = await getDb();
  const r = await db.run(
    `INSERT INTO clinic_schedule_items(name, note, kind, style, is_active, sort_order, team_member_id, created_at, updated_at)
     VALUES(?,?,?,?,1,?,?, datetime('now'), datetime('now'))`,
    [name, note, kind, style, sort_order, kind === "doctor" ? team_member_id : null]
  );
  return r.lastID;
}

export async function updateScheduleItem(id, patch) {
  const db = await getDb();
  const cur = await db.get(`SELECT * FROM clinic_schedule_items WHERE id = ?`, [id]);
  if (!cur) throw new Error("Schedule item not found");

  const next = {
    name: patch.name ?? cur.name,
    note: patch.note !== undefined ? patch.note : cur.note,
    kind: patch.kind ?? cur.kind,
    team_member_id: patch.team_member_id !== undefined ? patch.team_member_id : cur.team_member_id,
    style: patch.style ?? cur.style,
    is_active: patch.is_active ?? cur.is_active,
    sort_order: patch.sort_order ?? cur.sort_order,
  };

  await db.run(
    `UPDATE clinic_schedule_items
     SET name=?, note=?, kind=?, style=?, is_active=?, sort_order=?, team_member_id=?, updated_at=datetime('now')
     WHERE id=?`,
    [next.name, next.note, next.kind, next.style, next.is_active, next.sort_order, next.kind === "doctor" ? next.team_member_id : null, id]
  );
}

export async function upsertScheduleCells(weekId, cells) {
  const db = await getDb();
  // cells: [{slot_key,dow,item_id,override_note}]
  for (const c of cells) {
    await db.run(
      `INSERT INTO clinic_schedule_cells(week_id, slot_key, dow, item_id, override_note, updated_at)
       VALUES(?,?,?,?,?, datetime('now'))
       ON CONFLICT(week_id, slot_key, dow) DO UPDATE SET
         item_id=excluded.item_id,
         override_note=excluded.override_note,
         updated_at=datetime('now')`,
      [weekId, c.slot_key, c.dow, c.item_id ?? null, c.override_note ?? null]
    );
  }
}

// 前台/後台都好用：把 cells join items 回來
export async function getScheduleGrid(weekId) {
  const db = await getDb();
  return db.all(
    `SELECT
        c.week_id, c.slot_key, c.dow, c.item_id, c.override_note,
        i.name AS item_name, i.note AS item_note, i.kind AS item_kind, i.style AS item_style, i.team_member_id
     FROM clinic_schedule_cells c
     LEFT JOIN clinic_schedule_items i ON i.id = c.item_id
     WHERE c.week_id = ?
     ORDER BY
       CASE c.slot_key
         WHEN 'morning' THEN 1
         WHEN 'afternoon' THEN 2
         WHEN 'evening' THEN 3
         ELSE 99
       END,
       c.dow`,
    [weekId]
  );
}

export async function deleteScheduleWeek(weekId) {
  const db = await getDb();

  const cntRow = await db.get(`SELECT COUNT(*) AS cnt FROM clinic_schedule_weeks`);
  const cnt = cntRow?.cnt ?? 0;
  if (cnt <= 1) {
    throw new Error("Cannot delete the last remaining schedule week.");
  }

  const target = await db.get(`SELECT * FROM clinic_schedule_weeks WHERE id = ?`, [weekId]);
  if (!target) return;

  const wasActive = target.is_active === 1;

  // SQLite transaction
  await db.exec("BEGIN");
  try {
    await db.run(`DELETE FROM clinic_schedule_weeks WHERE id = ?`, [weekId]);
    // ON DELETE CASCADE 會自動刪 slots / cells

    if (wasActive) {
      // 把最新一週設為 active（start_date 最大）
      const next = await db.get(
        `SELECT * FROM clinic_schedule_weeks ORDER BY start_date DESC LIMIT 1`
      );
      if (next) {
        await db.run(`UPDATE clinic_schedule_weeks SET is_active = 0`);
        await db.run(`UPDATE clinic_schedule_weeks SET is_active = 1 WHERE id = ?`, [next.id]);
      }
    }

    await db.exec("COMMIT");
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}

// ===============================
// Clinic Time Notes (掛號注意事項)
// ===============================

export async function listClinicTimeNotes() {
  const db = await getDb();
  return db.all(
    `SELECT * FROM clinic_time_notes ORDER BY sort_order, id`
  );
}

export async function createClinicTimeNote({ text, is_important = 0, sort_order = 0 }) {
  const db = await getDb();
  const r = await db.run(
    `INSERT INTO clinic_time_notes(text, is_important, sort_order, created_at, updated_at)
     VALUES(?,?,?, datetime('now'), datetime('now'))`,
    [text, is_important ? 1 : 0, Number(sort_order || 0)]
  );
  return r.lastID;
}

export async function updateClinicTimeNote(id, patch) {
  const db = await getDb();
  const cur = await db.get(`SELECT * FROM clinic_time_notes WHERE id = ?`, [id]);
  if (!cur) throw new Error("Clinic time note not found");

  const next = {
    text: patch.text ?? cur.text,
    is_important: patch.is_important ?? cur.is_important,
    sort_order: patch.sort_order ?? cur.sort_order,
  };

  await db.run(
    `UPDATE clinic_time_notes
     SET text=?, is_important=?, sort_order=?, updated_at=datetime('now')
     WHERE id=?`,
    [next.text, next.is_important ? 1 : 0, Number(next.sort_order || 0), id]
  );
}

export async function deleteClinicTimeNote(id) {
  const db = await getDb();
  await db.run(`DELETE FROM clinic_time_notes WHERE id = ?`, [id]);
}

  // ============================
  // Team schema
  // ============================
export async function migrateTeamSchema(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS team_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      role_title TEXT,
      subtitle TEXT,
      job_type TEXT,
      job_title TEXT,

      fb_url TEXT,
      ig_url TEXT,
      threads_url TEXT,
      youtube_url TEXT,

      quote TEXT,
      intro_title TEXT NOT NULL DEFAULT '醫師介紹',
      intro_html TEXT,
      photo_path TEXT NOT NULL DEFAULT '/images/team/default-avatar.svg',
      show_expertise INTEGER NOT NULL DEFAULT 1,
      show_career INTEGER NOT NULL DEFAULT 1,
      show_column INTEGER NOT NULL DEFAULT 1,
      column_title TEXT NOT NULL DEFAULT '專欄',
      is_featured INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS team_member_expertise (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      detail TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_hidden INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(member_id) REFERENCES team_members(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS team_member_career (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL,
      category TEXT,
      text TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_hidden INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(member_id) REFERENCES team_members(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS team_member_columns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL,
      health_post_id INTEGER NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_hidden INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(member_id, health_post_id),
      FOREIGN KEY(member_id) REFERENCES team_members(id) ON DELETE CASCADE,
      FOREIGN KEY(health_post_id) REFERENCES health_posts(id) ON DELETE CASCADE
    );
  `);
    // db.js inside migrateTeamSchema(db), after CREATE TABLEs
    const cols = await db.all(`PRAGMA table_info(team_members)`);
    const names = cols.map((c) => c.name);

    // 職種/職稱分開存（保留 role_title 讓前台先不用動）
    if (!names.includes("job_type")) await db.exec(`ALTER TABLE team_members ADD COLUMN job_type TEXT;`);
    if (!names.includes("job_title")) await db.exec(`ALTER TABLE team_members ADD COLUMN job_title TEXT;`);

    // 社群連結（後台先存起來，前台之後再顯示）
    if (!names.includes("fb_url")) await db.exec(`ALTER TABLE team_members ADD COLUMN fb_url TEXT;`);
    if (!names.includes("ig_url")) await db.exec(`ALTER TABLE team_members ADD COLUMN ig_url TEXT;`);
    if (!names.includes("threads_url")) await db.exec(`ALTER TABLE team_members ADD COLUMN threads_url TEXT;`);
    if (!names.includes("youtube_url")) await db.exec(`ALTER TABLE team_members ADD COLUMN youtube_url TEXT;`);
}

  // ============================
// Team helpers
// ============================

export async function listTeamMembers() {
  const db = await getDb();
  return db.all(`
    SELECT *
    FROM team_members
    ORDER BY sort_order ASC, updated_at DESC, id DESC
  `);
}

export async function getTeamMember(id) {
  const db = await getDb();
  return db.get(`SELECT * FROM team_members WHERE id = ?`, [id]);
}

export async function createTeamMember(payload) {
  const db = await getDb();
  const data = {
    name: payload.name?.trim() || "",
    role_title: payload.role_title?.trim() || "",
    job_type: payload.job_type?.trim() || "",
    job_title: payload.job_title?.trim() || "",
    fb_url: payload.fb_url?.trim() || "",
    ig_url: payload.ig_url?.trim() || "",
    threads_url: payload.threads_url?.trim() || "",
    youtube_url: payload.youtube_url?.trim() || "",
    subtitle: payload.subtitle?.trim() || "",
    quote: payload.quote?.trim() || "",
    intro_title: payload.intro_title?.trim() || "醫師介紹",
    intro_html: payload.intro_html ?? "",
    photo_path: payload.photo_path || "/images/team/default-avatar.svg",
    show_expertise: payload.show_expertise ? 1 : 0,
    show_career: payload.show_career ? 1 : 0,
    show_column: payload.show_column ? 1 : 0,
    column_title: payload.column_title?.trim() || "專欄",
    is_featured: 0,
    is_active: payload.is_active === 0 ? 0 : 1,
    sort_order: Number(payload.sort_order || 0),
  };

  const r = await db.run(
    `INSERT INTO team_members
     (name, role_title, job_type, job_title, fb_url, ig_url, threads_url, youtube_url, subtitle, quote, intro_title, intro_html, photo_path,
      show_expertise, show_career, show_column, column_title,
      is_featured, is_active, sort_order, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, datetime('now'))`,
    [
      data.name,
      data.role_title,
      data.job_type,
      data.job_title,
      data.fb_url,
      data.ig_url,
      data.threads_url,
      data.youtube_url,
      data.subtitle,
      data.quote,
      data.intro_title,
      data.intro_html,
      data.photo_path,
      data.show_expertise,
      data.show_career,
      data.show_column,
      data.column_title,
      data.is_active,
      data.sort_order,
    ]
  );

  return r.lastID;
}

export async function updateTeamMember(id, patch) {
  const db = await getDb();
  const cur = await db.get(`SELECT * FROM team_members WHERE id = ?`, [id]);
  if (!cur) throw new Error("Team member not found");

  const next = {
    name: patch.name ?? cur.name,
    role_title: patch.role_title ?? cur.role_title,
    job_type: patch.job_type ?? cur.job_type,
    job_title: patch.job_title ?? cur.job_title,
    fb_url: patch.fb_url ?? cur.fb_url,
    ig_url: patch.ig_url ?? cur.ig_url,
    threads_url: patch.threads_url ?? cur.threads_url,
    youtube_url: patch.youtube_url ?? cur.youtube_url,
    subtitle: patch.subtitle ?? cur.subtitle,
    quote: patch.quote ?? cur.quote,
    intro_title: patch.intro_title ?? cur.intro_title,
    intro_html: patch.intro_html ?? cur.intro_html,
    photo_path: patch.photo_path ?? cur.photo_path,

    show_expertise: patch.show_expertise ?? cur.show_expertise,
    show_career: patch.show_career ?? cur.show_career,

    show_column: patch.show_column ?? cur.show_column,
    column_title: patch.column_title ?? cur.column_title,

    is_active: patch.is_active ?? cur.is_active,
    sort_order: patch.sort_order ?? cur.sort_order,
  };

  await db.run(
    `UPDATE team_members
     SET name=?, role_title=?, job_type=?, job_title=?, fb_url=?, ig_url=?, threads_url=?, youtube_url=?, subtitle=?, quote=?,
         intro_title=?, intro_html=?, photo_path=?,
         show_expertise=?, show_career=?,
         show_column=?, column_title=?,
         is_active=?, sort_order=?,
         updated_at=datetime('now')
     WHERE id=?`,
    [
      (next.name || "").trim(),
      (next.role_title || "").trim(),
      (next.job_type || "").trim(),
      (next.job_title || "").trim(),
      (next.fb_url || "").trim(),
      (next.ig_url || "").trim(),
      (next.threads_url || "").trim(),
      (next.youtube_url || "").trim(),
      (next.subtitle || "").trim(),
      (next.quote || "").trim(),
      (next.intro_title || "醫師介紹").trim(),
      next.intro_html ?? "",
      next.photo_path || "/images/team/default-avatar.svg",
      Number(next.show_expertise ? 1 : 0),
      Number(next.show_career ? 1 : 0),
      Number(next.show_column ? 1 : 0),
      (next.column_title || "專欄").trim(),
      Number(next.is_active ? 1 : 0),
      Number(next.sort_order || 0),
      id,
    ]
  );
}

export async function deleteTeamMember(id) {
  const db = await getDb();
  await db.run(`DELETE FROM team_members WHERE id = ?`, [id]);
}

export async function setFeaturedTeamMember(id) {
  const db = await getDb();
  await db.exec("BEGIN");
  try {
    await db.run(`UPDATE team_members SET is_featured=0`);
    await db.run(
      `UPDATE team_members
       SET is_featured=1, is_active=1, updated_at=datetime('now')
       WHERE id=?`,
      [id]
    );
    await db.exec("COMMIT");
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}

export async function listMemberExpertise(member_id) {
  const db = await getDb();
  return db.all(
    `SELECT * FROM team_member_expertise
     WHERE member_id=?
     ORDER BY sort_order ASC, id DESC`,
    [member_id]
  );
}

export async function addMemberExpertise(memberId, payload) {
  const db = await getDb();
  const so = Number(payload.sort_order);
  const sort_order = Number.isFinite(so) ? so : await nextSortOrder(db, "team_member_expertise", memberId);

  await db.run(
    `INSERT INTO team_member_expertise(member_id, title, detail, sort_order, is_hidden, created_at, updated_at)
     VALUES(?,?,?,?,0, datetime('now'), datetime('now'))`,
    [memberId, payload.title?.trim() || "", payload.detail?.trim() || "", sort_order]
  );
}

export async function toggleMemberExpertise(id) {
  const db = await getDb();
  await db.run(
    `UPDATE team_member_expertise
     SET is_hidden = CASE WHEN is_hidden=1 THEN 0 ELSE 1 END,
         updated_at=datetime('now')
     WHERE id=?`,
    [id]
  );
}

export async function deleteMemberExpertise(id) {
  const db = await getDb();
  await db.run(`DELETE FROM team_member_expertise WHERE id=?`, [id]);
}


export async function moveMemberExpertise(member_id, expertise_id, dir) {
  const db = await getDb();
  const cur = await db.get(
    `SELECT id, sort_order FROM team_member_expertise WHERE id=? AND member_id=?`,
    [expertise_id, member_id]
  );
  if (!cur) return;

  const op = dir === "up" ? "<" : ">";
  const ord = dir === "up" ? "DESC" : "ASC";

  const neighbor = await db.get(
    `SELECT id, sort_order
     FROM team_member_expertise
     WHERE member_id=? AND sort_order ${op} ?
     ORDER BY sort_order ${ord}, id ${ord}
     LIMIT 1`,
    [member_id, cur.sort_order]
  );
  if (!neighbor) return;

  await db.exec("BEGIN");
  try {
    await db.run(`UPDATE team_member_expertise SET sort_order=?, updated_at=datetime('now') WHERE id=?`, [neighbor.sort_order, cur.id]);
    await db.run(`UPDATE team_member_expertise SET sort_order=?, updated_at=datetime('now') WHERE id=?`, [cur.sort_order, neighbor.id]);
    await db.exec("COMMIT");
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}

export async function updateMemberExpertise(id, patch) {
  const db = await getDb();
  const cur = await db.get(
    `SELECT * FROM team_member_expertise WHERE id=?`,
    [id]
  );
  if (!cur) throw new Error("Expertise not found");

  const next = {
    title: patch.title ?? cur.title,
    detail: patch.detail ?? cur.detail,
    sort_order: patch.sort_order ?? cur.sort_order,
    is_hidden: patch.is_hidden ?? cur.is_hidden,
  };

  await db.run(
    `UPDATE team_member_expertise
     SET title=?, detail=?, sort_order=?, is_hidden=?, updated_at=datetime('now')
     WHERE id=?`,
    [
      (next.title || "").trim(),
      (next.detail || "").trim(),
      Number(next.sort_order || 0),
      Number(next.is_hidden ? 1 : 0),
      id,
    ]
  );
}

export async function listMemberCareer(member_id) {
  const db = await getDb();
  return db.all(
    `SELECT * FROM team_member_career
     WHERE member_id=?
     ORDER BY sort_order ASC, id DESC`,
    [member_id]
  );
}

export async function addMemberCareer(member_id, payload) {
  const db = await getDb();
  const text = (payload.text || "").trim();
  if (!text) throw new Error("Career text required");

  const category = (payload.category || "").trim();
  const so = Number(payload.sort_order);
  const sort_order = Number.isFinite(so) ? so : await nextSortOrder(db, "team_member_career", member_id);

  const r = await db.run(
    `INSERT INTO team_member_career (member_id, category, text, sort_order, is_hidden, updated_at)
     VALUES (?, ?, ?, ?, 0, datetime('now'))`,
    [member_id, category, text, sort_order]
  );
  return r.lastID;
}

export async function toggleMemberCareer(id) {
  const db = await getDb();
  await db.run(
    `UPDATE team_member_career
     SET is_hidden = CASE WHEN is_hidden=1 THEN 0 ELSE 1 END,
         updated_at=datetime('now')
     WHERE id=?`,
    [id]
  );
}

export async function deleteMemberCareer(id) {
  const db = await getDb();
  await db.run(`DELETE FROM team_member_career WHERE id=?`, [id]);
}


export async function moveMemberCareer(member_id, career_id, dir) {
  const db = await getDb();
  const cur = await db.get(
    `SELECT id, sort_order FROM team_member_career WHERE id=? AND member_id=?`,
    [career_id, member_id]
  );
  if (!cur) return;

  const op = dir === "up" ? "<" : ">";
  const ord = dir === "up" ? "DESC" : "ASC";

  const neighbor = await db.get(
    `SELECT id, sort_order
     FROM team_member_career
     WHERE member_id=? AND sort_order ${op} ?
     ORDER BY sort_order ${ord}, id ${ord}
     LIMIT 1`,
    [member_id, cur.sort_order]
  );
  if (!neighbor) return;

  await db.exec("BEGIN");
  try {
    await db.run(`UPDATE team_member_career SET sort_order=?, updated_at=datetime('now') WHERE id=?`, [neighbor.sort_order, cur.id]);
    await db.run(`UPDATE team_member_career SET sort_order=?, updated_at=datetime('now') WHERE id=?`, [cur.sort_order, neighbor.id]);
    await db.exec("COMMIT");
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}

export async function updateMemberCareer(id, patch) {
  const db = await getDb();
  const cur = await db.get(
    `SELECT * FROM team_member_career WHERE id=?`,
    [id]
  );
  if (!cur) throw new Error("Career not found");

  const next = {
    category: patch.category ?? cur.category,
    text: patch.text ?? cur.text,
    sort_order: patch.sort_order ?? cur.sort_order,
    is_hidden: patch.is_hidden ?? cur.is_hidden,
  };

  await db.run(
    `UPDATE team_member_career
     SET category=?, text=?, sort_order=?, is_hidden=?, updated_at=datetime('now')
     WHERE id=?`,
    [
      (next.category || "").trim(),
      (next.text || "").trim(),
      Number(next.sort_order || 0),
      Number(next.is_hidden ? 1 : 0),
      id,
    ]
  );
}


export async function listMemberColumns(member_id) {
  const db = await getDb();
  return db.all(
    `SELECT mc.*, 
     p.title AS post_title, 
     p.slug AS post_slug,
     p.cover_image_path AS post_cover_image_path
     FROM team_member_columns mc
     JOIN health_posts p ON p.id = mc.health_post_id
     WHERE mc.member_id=?
     ORDER BY mc.sort_order ASC, mc.id DESC`,
    [member_id]
  );
}

export async function addMemberColumn(member_id, payload) {
  const db = await getDb();
  const health_post_id = Number(payload.health_post_id);
  if (!health_post_id) throw new Error("health_post_id required");
  const sort_order = Number(payload.sort_order || 0);

  await db.run(
    `INSERT OR IGNORE INTO team_member_columns (member_id, health_post_id, sort_order, is_hidden, updated_at)
     VALUES (?, ?, ?, 0, datetime('now'))`,
    [member_id, health_post_id, sort_order]
  );
}

export async function toggleMemberColumn(id) {
  const db = await getDb();
  await db.run(
    `UPDATE team_member_columns
     SET is_hidden = CASE WHEN is_hidden=1 THEN 0 ELSE 1 END,
         updated_at=datetime('now')
     WHERE id=?`,
    [id]
  );
}

export async function deleteMemberColumn(id) {
  const db = await getDb();
  await db.run(`DELETE FROM team_member_columns WHERE id=?`, [id]);
}

export async function nextSortOrder(db, table, memberId) {
  const row = await db.get(`SELECT COALESCE(MAX(sort_order), 0) AS mx FROM ${table} WHERE member_id = ?`, [memberId]);
  return Number(row?.mx || 0) + 10; // 用 10 留間距，以後好插隊
}

// 文章選擇器（後台用）
export async function searchHealthPostsForPicker(q, limit = 50) {
  const db = await getDb();
  const kw = (q || "").trim();
  if (!kw) {
    return db.all(
      `SELECT id, title
       FROM health_posts
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`,
      [limit]
    );
  }
  return db.all(
    `SELECT id, title
     FROM health_posts
     WHERE title LIKE ?
     ORDER BY updated_at DESC, id DESC
     LIMIT ?`,
    [`%${kw}%`, limit]
  );
}

export async function listHomeQuickLinks() {
  const db = await getDb();
  return db.all(`
    SELECT key, desc, image_mode, icon_class, photo_path, is_featured, sort_order, is_active
    FROM home_quick_links
    ORDER BY sort_order ASC, key ASC
  `);
}

export async function upsertHomeQuickLinks(items) {
  const db = await getDb();
  await db.exec("BEGIN");
  try {
    for (const it of items) {
      await db.run(
        `
        INSERT INTO home_quick_links
          (key, desc, image_mode, icon_class, photo_path, is_featured, sort_order, is_active, created_at, updated_at)
        VALUES
          (?,   ?,    ?,         ?,         ?,          ?,           ?,          1,        datetime('now'), datetime('now'))
        ON CONFLICT(key) DO UPDATE SET
          desc=excluded.desc,
          image_mode=excluded.image_mode,
          icon_class=excluded.icon_class,
          photo_path=excluded.photo_path,
          is_featured=excluded.is_featured,
          sort_order=excluded.sort_order,
          updated_at=datetime('now')
        `,
        [
          it.key,
          it.desc ?? "",
          it.image_mode ?? "icon",
          it.icon_class ?? null,
          it.photo_path ?? null,
          it.is_featured ? 1 : 0,
          Number.isFinite(it.sort_order) ? it.sort_order : 0,
        ]
      );
    }
    await db.exec("COMMIT");
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}

export async function getHomeEmpowerSettings() {
  const db = await getDb();
  return db.get(`SELECT * FROM home_empower_settings WHERE id = 1`);
}

export async function updateHomeEmpowerSettings(patch) {
  const db = await getDb();
  const cur = await getHomeEmpowerSettings();

  const next = {
    title: patch.title ?? cur?.title ?? "",
    subtitle: patch.subtitle ?? cur?.subtitle ?? "",
  };

  await db.run(
    `UPDATE home_empower_settings
     SET title = ?, subtitle = ?, updated_at = datetime('now')
     WHERE id = 1`,
    [next.title, next.subtitle]
  );

  return next;
}

export async function listHomeEmpowerCards() {
  const db = await getDb();
  return db.all(`
    SELECT c.*, s.title AS service_title, s.slug AS service_slug
    FROM home_empower_cards c
    LEFT JOIN services s ON s.id = c.service_id
    ORDER BY c.sort_order ASC, c.id ASC
  `);
}

export async function upsertHomeEmpowerCards(items) {
  const db = await getDb();
  await db.exec("BEGIN");
  try {
    for (const it of items) {
      const id = Number(it.id || 0);

      if (id > 0) {
        await db.run(
          `UPDATE home_empower_cards
           SET title = ?,
               body = ?,
               icon_class = ?,
               service_id = ?,
               sort_order = ?,
               is_active = ?,
               updated_at = datetime('now')
           WHERE id = ?`,
          [
            it.title ?? "",
            it.body ?? "",
            it.icon_class ?? null,
            it.service_id ?? null,
            Number(it.sort_order || 0),
            it.is_active ? 1 : 0,
            id,
          ]
        );
      } else {
        await db.run(
          `INSERT INTO home_empower_cards
           (title, body, icon_class, service_id, sort_order, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
          [
            it.title ?? "",
            it.body ?? "",
            it.icon_class ?? null,
            it.service_id ?? null,
            Number(it.sort_order || 0),
            it.is_active ? 1 : 0,
          ]
        );
      }
    }

    await db.exec("COMMIT");
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}

export async function deleteHomeEmpowerCard(id) {
  const db = await getDb();
  await db.run(`DELETE FROM home_empower_cards WHERE id = ?`, [id]);
}
