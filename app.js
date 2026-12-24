import express from "express";
import path from "path";
import expressLayouts from "express-ejs-layouts";
import session from "express-session";

import webRoutes from "./routes/web.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import { getClinicInfo, getDb, migrateTeamSchema } from "./data/db.js";
import liveProgressRouter from "./routes/liveProgress.js";
import { migrateOnlineServices } from "./data/onlineServices.js";
import { randomBytes } from "node:crypto";
import { preserveEditableHtmlLines } from "./services/displayText.js";

const app = express();
app.set("trust proxy", true);
const PORT = process.env.PORT || 3000;

// 讓錯誤不會「悄悄結束」
process.on("unhandledRejection", (err) => {
  console.error("[unhandledRejection]", err);
});
process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err);
});

/** ---------- View engine ---------- */
app.set("view engine", "ejs");
app.set("views", path.join(process.cwd(), "views"));

/** ---------- Layouts ---------- */
app.use(expressLayouts);
app.set("layout", "layouts/layout");

/** ---------- Parsers ---------- */
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

/** ---------- Session ---------- */
app.use(
  session({
    secret: process.env.CLINIC_SESSION_SECRET || randomBytes(32).toString("hex"),
    name: "pljclinic.sid",
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "lax", secure: "auto" }
  })
);

app.use((req, res, next) => {
  res.locals.isAdmin = !!req.session?.isAdmin;
  next();
});

/** ---------- Static assets ---------- */
app.use(express.static(path.join(process.cwd(), "public")));

/* 爬蟲，抓候診資訊 */
app.use(liveProgressRouter);

/** ---------- DB helpers (支援 callback / promise 兩種介面) ---------- */
async function dbAll(db, sql, params = []) {
  // callback 版：db.all(sql, params, cb)
  if (typeof db.all === "function" && db.all.length >= 2) {
    return await new Promise((resolve, reject) => {
      // 有些實作是 (sql, cb) / (sql, params, cb)
      const cb = (err, rows) => (err ? reject(err) : resolve(rows));
      try {
        if (db.all.length >= 3) db.all(sql, params, cb);
        else db.all(sql, cb);
      } catch (e) {
        reject(e);
      }
    });
  }

  // promise 版：db.all(sql, params?) -> Promise<rows>
  return await db.all(sql, params);
}

async function dbRun(db, sql, params = []) {
  // callback 版：db.run(sql, params, cb)
  if (typeof db.run === "function" && db.run.length >= 2) {
    return await new Promise((resolve, reject) => {
      const cb = (err) => (err ? reject(err) : resolve());
      try {
        if (db.run.length >= 3) db.run(sql, params, cb);
        else db.run(sql, cb);
      } catch (e) {
        reject(e);
      }
    });
  }

  // promise 版：db.run(sql, params?) -> Promise
  return await db.run(sql, params);
}

/** ---------- Migration (方案 B) ---------- */
async function migrateClinicInfoBusinessHours() {
  const db = await getDb();

  // 1) 查欄位是否存在
  const rows = await dbAll(db, "PRAGMA table_info(clinic_info)");
  const cols = (rows || []).map((r) => r.name);

  // 2) 沒有 business_hours 才加
  if (!cols.includes("business_hours")) {
    await dbRun(db, "ALTER TABLE clinic_info ADD COLUMN business_hours TEXT");
  }

  // 3) 預設值（只在空值時補）
  await dbRun(
    db,
    `
    UPDATE clinic_info
    SET business_hours = '週一至週六 09:00-21:00 (週日休診)'
    WHERE id = 1 AND (business_hours IS NULL OR business_hours = '')
    `
  );
}

/* ----------Q&A Table Migration---------- */
async function migrateQasTable() {
  const db = await getDb();

  await db.run(`
    CREATE TABLE IF NOT EXISTS qas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT,
      title TEXT,
      layout_type TEXT,
      content TEXT,
      sort_order INTEGER DEFAULT 0,
      is_published INTEGER DEFAULT 1,
      updated_at TEXT
    )
  `);
}

/* ---------- News Tables Migration ---------- */
async function migrateNewsTables() {
  const db = await getDb();

  await db.run(`
    CREATE TABLE IF NOT EXISTS news_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      sort_order INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      color TEXT,
      created_at TEXT,
      updated_at TEXT
    )
  `);

  await db.run(`
    CREATE TABLE IF NOT EXISTS news_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      slug TEXT UNIQUE,
      category_id INTEGER,
      cover_image_path TEXT,
      excerpt TEXT,
      sort_order INTEGER DEFAULT 0,
      is_pinned INTEGER DEFAULT 0,
      is_published INTEGER DEFAULT 1,
      published_at TEXT,
      created_at TEXT,
      updated_at TEXT,
      FOREIGN KEY(category_id) REFERENCES news_categories(id)
    )
  `);

  await db.run(`
    CREATE TABLE IF NOT EXISTS news_post_blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      block_type TEXT NOT NULL,
      data_json TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0,
      is_hidden INTEGER DEFAULT 0,
      created_at TEXT,
      updated_at TEXT,
      FOREIGN KEY(post_id) REFERENCES news_posts(id)
    )
  `);

  await db.run(`CREATE INDEX IF NOT EXISTS idx_news_blocks_post_sort ON news_post_blocks(post_id, sort_order)`);

  await db.run(`
    CREATE TABLE IF NOT EXISTS news_tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      sort_order INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT,
      updated_at TEXT
    )
  `);

  await db.run(`
    CREATE TABLE IF NOT EXISTS news_post_tags (
      post_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL,
      PRIMARY KEY (post_id, tag_id),
      FOREIGN KEY(post_id) REFERENCES news_posts(id) ON DELETE CASCADE,
      FOREIGN KEY(tag_id) REFERENCES news_tags(id) ON DELETE CASCADE
    )
  `);

  await db.run(`CREATE INDEX IF NOT EXISTS idx_news_post_tags_post ON news_post_tags(post_id)`);
  await db.run(`CREATE INDEX IF NOT EXISTS idx_news_post_tags_tag ON news_post_tags(tag_id)`);

  // 預設分類（可選）
  const now = new Date().toISOString();
  await db.run(
    `INSERT OR IGNORE INTO news_categories (name, slug, sort_order, is_active, color, created_at, updated_at)
     VALUES
     ('診所公告','clinic',1,1,'bg-blue-600',?,?),
     ('活動資訊','events',2,1,'bg-purple-600',?,?),
     ('門診異動','schedule',3,1,'bg-rose-600',?,?)`,
    [now, now, now, now, now, now]
  );
}

/* ---------- Health Info Tables Migration ---------- */
async function migrateHealthInfoTables() {
  const db = await getDb();

  await db.run(`
    CREATE TABLE IF NOT EXISTS health_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      sort_order INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT,
      updated_at TEXT
    )
  `);

  // --- add column: color (tailwind class or hex) ---
  const cols = await db.all(`PRAGMA table_info(health_categories)`);
  const hasColor = cols.some(c => c.name === "color");
  if (!hasColor) {
    await db.run(`ALTER TABLE health_categories ADD COLUMN color TEXT`);
  }

  await db.run(`
    CREATE TABLE IF NOT EXISTS health_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      category_id INTEGER,
      author TEXT,
      cover_image_path TEXT,
      excerpt TEXT,
      sort_order INTEGER DEFAULT 0,
      is_published INTEGER DEFAULT 1,
      published_at TEXT,
      created_at TEXT,
      updated_at TEXT,
      is_external_link INTEGER DEFAULT 0,
      external_url TEXT,
      FOREIGN KEY(category_id) REFERENCES health_categories(id)
    )
  `);
  
  const postCols = await db.all(`PRAGMA table_info(health_posts)`);
  const postColNames = postCols.map(c => c.name);
    
  if (!postColNames.includes("is_external_link")) {
    await db.run(`ALTER TABLE health_posts ADD COLUMN is_external_link INTEGER DEFAULT 0`);
  }
  if (!postColNames.includes("external_url")) {
    await db.run(`ALTER TABLE health_posts ADD COLUMN external_url TEXT`);
  }

  await db.run(`
    CREATE TABLE IF NOT EXISTS health_post_blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      block_type TEXT NOT NULL,      -- text / image / embed / video / gallery...
      data_json TEXT NOT NULL,       -- JSON string
      sort_order INTEGER DEFAULT 0,
      is_hidden INTEGER DEFAULT 0,
      created_at TEXT,
      updated_at TEXT,
      FOREIGN KEY(post_id) REFERENCES health_posts(id)
    )
  `);

  await db.run(`CREATE INDEX IF NOT EXISTS idx_health_blocks_post_sort ON health_post_blocks(post_id, sort_order)`);

  // ===== Tags =====
  await db.run(`
    CREATE TABLE IF NOT EXISTS health_tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      sort_order INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT,
      updated_at TEXT
    )
  `);

  await db.run(`
    CREATE TABLE IF NOT EXISTS health_post_tags (
      post_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL,
      PRIMARY KEY (post_id, tag_id),
      FOREIGN KEY(post_id) REFERENCES health_posts(id) ON DELETE CASCADE,
      FOREIGN KEY(tag_id) REFERENCES health_tags(id) ON DELETE CASCADE
    )
  `);

  await db.run(`CREATE INDEX IF NOT EXISTS idx_health_post_tags_post ON health_post_tags(post_id)`);
  await db.run(`CREATE INDEX IF NOT EXISTS idx_health_post_tags_tag ON health_post_tags(tag_id)`);


  // 預設分類（可改）
  const now = new Date().toISOString();
  await db.run(
    `INSERT OR IGNORE INTO health_categories (name, slug, sort_order, is_active, created_at, updated_at)
     VALUES
     ('健康新知','health-news',1,1,?,?),
     ('慢性病管理','chronic',2,1,?,?),
     ('減重塑身','weight',3,1,?,?)`,
    [now, now, now, now, now, now]
  );
}

/* ---------- Clinic Time Tables Migration ---------- */
async function migrateScheduleTables() {
  const db = await getDb();

  await db.run(`
    CREATE TABLE IF NOT EXISTS clinic_schedule_weeks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      start_date TEXT NOT NULL UNIQUE, -- 'YYYY-MM-DD'
      is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  await db.run(`
    CREATE TABLE IF NOT EXISTS clinic_schedule_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      week_id INTEGER NOT NULL,
      slot_key TEXT NOT NULL CHECK(slot_key IN ('morning','afternoon','evening')),
      label TEXT NOT NULL,
      start_time TEXT NOT NULL, -- 'HH:MM'
      end_time TEXT NOT NULL,   -- 'HH:MM'
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(week_id, slot_key),
      FOREIGN KEY(week_id) REFERENCES clinic_schedule_weeks(id) ON DELETE CASCADE
    )
  `);

  await db.run(`
    CREATE INDEX IF NOT EXISTS idx_css_week_sort
    ON clinic_schedule_slots(week_id, sort_order, slot_key)
  `);

  await db.run(`
    CREATE TABLE IF NOT EXISTS clinic_schedule_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      note TEXT,
      kind TEXT NOT NULL DEFAULT 'service'
        CHECK(kind IN ('doctor','service','status','other')),
      style TEXT NOT NULL DEFAULT 'normal'
        CHECK(style IN ('normal','special','off')),
      is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // Optional link to an existing medical-team profile (safe for existing databases).
  const itemColumns = await db.all("PRAGMA table_info(clinic_schedule_items)");
  if (!itemColumns.some(column => column.name === "team_member_id")) {
    await db.run("ALTER TABLE clinic_schedule_items ADD COLUMN team_member_id INTEGER REFERENCES team_members(id) ON DELETE SET NULL");
  }

  await db.run(`
    CREATE INDEX IF NOT EXISTS idx_csi_active_sort
    ON clinic_schedule_items(is_active, sort_order, id)
  `);

  await db.run(`
    CREATE TABLE IF NOT EXISTS clinic_schedule_cells (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      week_id INTEGER NOT NULL,
      slot_key TEXT NOT NULL CHECK(slot_key IN ('morning','afternoon','evening')),
      dow INTEGER NOT NULL CHECK(dow BETWEEN 1 AND 7), -- 1=Mon ... 7=Sun
      item_id INTEGER, -- NULL = 空格
      override_note TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(week_id, slot_key, dow),
      FOREIGN KEY(week_id) REFERENCES clinic_schedule_weeks(id) ON DELETE CASCADE,
      FOREIGN KEY(item_id) REFERENCES clinic_schedule_items(id) ON DELETE SET NULL
    )
  `);

  await db.run(`
    CREATE INDEX IF NOT EXISTS idx_csc_week
    ON clinic_schedule_cells(week_id, slot_key, dow)
  `);
}

async function migrateClinicTimeNotes() {
  const db = await getDb();

  await db.run(`
    CREATE TABLE IF NOT EXISTS clinic_time_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      is_important INTEGER NOT NULL DEFAULT 0 CHECK(is_important IN (0,1)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  await db.run(`
    CREATE INDEX IF NOT EXISTS idx_ctn_sort
    ON clinic_time_notes(sort_order, id)
  `);
}

async function migrateClinicWeekAnnouncements() {
  const db = await getDb();

  await dbRun(db, `
    CREATE TABLE IF NOT EXISTS clinic_week_announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      week_id INTEGER NOT NULL UNIQUE,
      title TEXT,
      is_published INTEGER NOT NULL DEFAULT 1 CHECK(is_published IN (0,1)),
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(week_id) REFERENCES clinic_schedule_weeks(id) ON DELETE CASCADE
    )
  `);

  await dbRun(db, `
    CREATE TABLE IF NOT EXISTS clinic_week_announcement_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      announcement_id INTEGER NOT NULL,
      image_path TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(announcement_id) REFERENCES clinic_week_announcements(id) ON DELETE CASCADE
    )
  `);

  await dbRun(db, `
    CREATE INDEX IF NOT EXISTS idx_cwai_ann_sort
    ON clinic_week_announcement_images(announcement_id, sort_order, id)
  `);
}


/** ---------- Helpers / Default template locals ---------- */
app.use(async (req, res, next) => {
  res.locals.title = "培力佳診所";
  res.locals.description = "";
  res.locals.active = "";
  res.locals.scripts = "";
  res.locals.headExtra = "";
  res.locals.bodyExtra = "";
  res.locals.footerExtra = "";

  res.locals.preserveEditableHtmlLines = preserveEditableHtmlLines;

  // 安全版 nl2br：先 escape，再把換行轉 <br>
  res.locals.nl2br = (s = "") => {
    const text = String(s ?? "");
    const escaped = text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
    return escaped.replace(/\r\n|\r|\n/g, "<br>");
  };

    // Load clinic basic info for frontend/footer/header
  try {
    res.locals.clinic = await getClinicInfo();
  } catch {
    res.locals.clinic = null;
  }

  // ✅ 全站通用：診所名 / LINE（layout、consult 都可直接用）
  res.locals.clinicName = res.locals.clinic?.name || "培力佳診所";
  res.locals.lineId = res.locals.clinic?.line_id || "@pljclinic";
  res.locals.lineUrl =
    res.locals.clinic?.line_url ||
    (res.locals.lineId
      ? `https://page.line.me/${String(res.locals.lineId).replace(/^@/, "")}`
      : "https://page.line.me/pljclinic");

  // ✅ 如果路由沒特別給 title，就用診所名當預設
  res.locals.title = res.locals.title || res.locals.clinicName;
  next();
});


/** ---------- Migration: Services（診療項目 + 詳細頁 blocks） ---------- */
async function migrateServices() {
  const db = await getDb();

  await dbRun(db, `
    CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      subtitle TEXT,
      desc TEXT,
      icon TEXT,
      is_featured INTEGER NOT NULL DEFAULT 0 CHECK(is_featured IN (0,1)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_published INTEGER NOT NULL DEFAULT 1 CHECK(is_published IN (0,1)),
      cover_image_path TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  await dbRun(db, `
    CREATE TABLE IF NOT EXISTS service_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_id INTEGER NOT NULL,
      label TEXT NOT NULL,
      detail TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_hidden INTEGER NOT NULL DEFAULT 0 CHECK(is_hidden IN (0,1)),
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(service_id) REFERENCES services(id) ON DELETE CASCADE
    )
  `);

  await dbRun(db, `
    CREATE TABLE IF NOT EXISTS service_blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_id INTEGER NOT NULL,
      block_type TEXT NOT NULL CHECK(block_type IN ('text','image','embed')),
      data_json TEXT NOT NULL DEFAULT '{}',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(service_id) REFERENCES services(id) ON DELETE CASCADE
    )
  `);

  await dbRun(db, `CREATE INDEX IF NOT EXISTS idx_services_pub_sort ON services(is_published, sort_order, id)`);
  await dbRun(db, `CREATE INDEX IF NOT EXISTS idx_service_items_srv_sort ON service_items(service_id, sort_order, id)`);
  await dbRun(db, `CREATE INDEX IF NOT EXISTS idx_service_blocks_srv_sort ON service_blocks(service_id, sort_order, id)`);

  // ✅ Seed：如果 services 目前是空的，就把原本 services.ejs 的預設卡片塞進去（讓前台長相不變）
  const cntRow = await db.get(`SELECT COUNT(1) AS c FROM services`, []);
  const cnt = Number(cntRow?.c ?? 0);
  if (cnt === 0) {
    const seed = [
  {
    "id": "home",
    "title": "H.O.M.E 動態賦能醫學",
    "subtitle": "從內到外全人評估，解決身體的疼痛",
    "desc": "結合生理代謝、結構透視、動態評估與賦能處方的全方位治療方案。",
    "featured": true,
    "items": [
      {
        "label": "H (Holistic)",
        "detail": "生理代謝與體重管理"
      },
      {
        "label": "O (Osteo)",
        "detail": "結構透視與身體檢查"
      },
      {
        "label": "M (Movement)",
        "detail": "動態評估與姿勢矯正"
      },
      {
        "label": "E (Empowerment)",
        "detail": "精準治療與賦能處方"
      }
    ],
    "icon": "fa-bolt"
  },
  {
    "id": "chronic",
    "title": "慢性病管理",
    "subtitle": "長期照護與追蹤",
    "desc": "提供專業的慢性疾病監控、用藥調整與生活型態衛教。",
    "items": [
      {
        "label": "三高管理",
        "detail": "高血壓、糖尿病、血脂異常"
      },
      {
        "label": "代謝疾病",
        "detail": "高尿酸、甲狀腺疾病"
      },
      {
        "label": "情緒與其他",
        "detail": "焦慮症、攝護腺肥大、過敏性鼻炎"
      },
      {
        "label": "消化系統",
        "detail": "胃食道逆流、腸躁症、慢性肝炎"
      },
      {
        "label": "骨骼系統",
        "detail": "骨關節炎"
      }
    ],
    "icon": "fa-heart-pulse"
  },
  {
    "id": "acute",
    "title": "常見急性疾病",
    "subtitle": "即時診斷與緩解",
    "desc": "快速舒緩身體不適，提供精準的藥物治療。",
    "items": [
      {
        "label": "呼吸道",
        "detail": "感冒、鼻竇炎、中耳炎"
      },
      {
        "label": "腸胃道",
        "detail": "腸胃不適"
      },
      {
        "label": "皮膚症狀",
        "detail": "濕疹、青春痘、各類皮膚炎、病毒疣、灰指甲"
      },
      {
        "label": "疼痛與其他",
        "detail": "肌肉痠痛、泌尿道感染、痛風"
      },
      {
        "label": "身心狀況",
        "detail": "失眠、焦慮、恐慌"
      }
    ],
    "icon": "fa-temperature-high"
  },
  {
    "id": "elderly",
    "title": "高齡照護整合門診",
    "subtitle": "銀髮族專屬照護",
    "desc": "針對高齡長者設計的一站式整合醫療服務。",
    "items": [
      {
        "label": "疾病整合",
        "detail": "常見老年疾病、用藥整合"
      },
      {
        "label": "篩檢服務",
        "detail": "失智症篩檢、尿失禁篩檢"
      },
      {
        "label": "轉介服務",
        "detail": "長照機構雙向轉介"
      }
    ],
    "icon": "fa-user-group"
  },
  {
    "id": "weight",
    "title": "減重門診",
    "subtitle": "找回輕盈與自信",
    "desc": "科學化的體重管理，不只減重，更找回健康。",
    "items": [
      {
        "label": "藥物治療",
        "detail": "減重針劑療程"
      },
      {
        "label": "專業諮詢",
        "detail": "體重管理諮詢與規劃"
      }
    ],
    "icon": "fa-weight-scale"
  },
  {
    "id": "checkup",
    "title": "健康檢查",
    "subtitle": "預防勝於治療",
    "desc": "依年齡與風險提供健檢建議與結果解讀。",
    "items": [
      {
        "label": "成人健檢",
        "detail": "基本檢查、慢性病風險評估"
      },
      {
        "label": "報告解讀",
        "detail": "檢查結果說明與追蹤計畫"
      }
    ],
    "icon": "fa-stethoscope"
  },
  {
    "id": "vaccine",
    "title": "疫苗注射",
    "subtitle": "守護您與家人的防護力",
    "desc": "提供成人/兒童常見疫苗諮詢與施打。",
    "items": [
      {
        "label": "流感疫苗",
        "detail": "季節性流感預防"
      },
      {
        "label": "肺炎鏈球菌",
        "detail": "高風險族群建議接種"
      },
      {
        "label": "其他疫苗",
        "detail": "依院內公告與庫存為主"
      }
    ],
    "icon": "fa-syringe"
  }
];

    // 用 sort_order 依序插入
    for (let i = 0; i < seed.length; i++) {
      const s = seed[i];
      const slug = (s.id || "").trim();
      const title = s.title || "";
      const subtitle = s.subtitle || "";
      const desc = s.desc || "";
      const icon = s.icon || "";
      const is_featured = s.featured ? 1 : 0;

      const r = await dbRun(
        db,
        `INSERT INTO services (slug, title, subtitle, desc, icon, is_featured, sort_order, is_published)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
        [slug, title, subtitle, desc, icon, is_featured, i]
      );
      const serviceId = r?.lastID;

      const items = Array.isArray(s.items) ? s.items : [];
      for (let j = 0; j < items.length; j++) {
        const it = items[j] || {};
        await dbRun(
          db,
          `INSERT INTO service_items (service_id, label, detail, sort_order, is_hidden)
           VALUES (?, ?, ?, ?, 0)`,
          [serviceId, it.label || "", it.detail || "", j]
        );
      }
    }
  }
}

/* ---------- Home Hero Slides (Carousel) ---------- */
async function migrateHeroSlides() {
  const db = await getDb();

  await db.run(`
    CREATE TABLE IF NOT EXISTS hero_slides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT,
      subtitle TEXT,
      image_path TEXT NOT NULL,
      link_type TEXT NOT NULL DEFAULT 'none',
      link_value TEXT,
      open_new_tab INTEGER DEFAULT 0,
      sort_order INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      start_at TEXT,
      end_at TEXT,
      desktop_bg_size TEXT DEFAULT 'cover',
      desktop_bg_position TEXT DEFAULT 'center center',
      created_at TEXT,
      updated_at TEXT
    )
  `);

  await db.run(`
    CREATE INDEX IF NOT EXISTS idx_hero_slides_active_sort
    ON hero_slides(is_active, sort_order, id)
  `);

  const cols = await db.all(`PRAGMA table_info(hero_slides)`);
  const colNames = (cols || []).map(c => c.name);

  if (!colNames.includes("desktop_bg_size")) {
    await db.run(`ALTER TABLE hero_slides ADD COLUMN desktop_bg_size TEXT DEFAULT 'cover'`);
  }

  if (!colNames.includes("desktop_bg_position")) {
    await db.run(`ALTER TABLE hero_slides ADD COLUMN desktop_bg_position TEXT DEFAULT 'center center'`);
  }

  await db.run(`
    UPDATE hero_slides
    SET desktop_bg_size = 'cover'
    WHERE desktop_bg_size IS NULL OR desktop_bg_size = ''
  `);

  await db.run(`
    UPDATE hero_slides
    SET desktop_bg_position = 'center center'
    WHERE desktop_bg_position IS NULL OR desktop_bg_position = ''
  `);
}

/** ---------- Routes ---------- */
app.use("/", webRoutes);
function getClientIp(req) {
  let ip = req.socket?.remoteAddress || "";
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  if (ip === "::1") ip = "127.0.0.1";
  return ip;
}

function isPrivateIp(ip) {
  if (!ip) return false;

  // localhost
  if (ip === "127.0.0.1") return true;

  // 192.168.0.0/16
  if (ip.startsWith("192.168.")) return true;

  // 10.0.0.0/8
  if (ip.startsWith("10.")) return true;

  // 172.16.0.0 ~ 172.31.255.255
  const m = ip.match(/^172\.(\d+)\./);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }

  return false;
}

function isTailscaleIp(ip) {
  if (!ip) return false;

  // Tailscale CGNAT range: 100.64.0.0/10
  const m = ip.match(/^100\.(\d+)\./);
  if (!m) return false;

  const second = Number(m[1]);
  return second >= 64 && second <= 127;
}

function adminNetworkOnly(req, res, next) {
  const ip = getClientIp(req);

  // Do not trust forwarded client addresses for this direct LAN/Tailscale-only admin.
  const proxied = ["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "forwarded", "cf-connecting-ip", "cf-ray"].some(key => req.headers[key] !== undefined);
  if (!proxied && (isPrivateIp(ip) || isTailscaleIp(ip) || /^fd7a:115c:a1e0:/i.test(ip))) {
    return next();
  }

  console.warn("[ADMIN BLOCKED]", ip, req.method, req.originalUrl);
  return res.status(403).send("Forbidden");
}
app.use("/admin", adminNetworkOnly, adminRoutes);

app.get("/author", (req, res) => {
  res.type("text/plain").send(
    "作者：張淯竣 (CHANG YU CHUN)"
  );
});

/** ---------- 404 ---------- */
app.use((req, res) => {
  res.status(404).render("pages/404", {
    title: "找不到頁面 - 培力佳診所",
    active: ""
  });
});

/** ---------- Bootstrap (避免 top-level await) ---------- */
async function bootstrap() {
  console.log("[BOOT] start");

  const db = await getDb();
  await migrateOnlineServices(db);
  console.log("[BOOT] db ready");

  await migrateClinicInfoBusinessHours();
  console.log("[BOOT] migration done");

  await migrateTeamSchema(await getDb());
  console.log("[BOOT] team tables ready");

  await migrateNewsTables();
  console.log("[BOOT] news tables ready");

  await migrateHealthInfoTables();
  console.log("[BOOT] health info tables ready");

  await migrateQasTable();
  console.log("[BOOT] qas table ready");

  await migrateScheduleTables();
  console.log("[BOOT] schedule tables ready");

  await migrateClinicTimeNotes();
  console.log("[BOOT] clinic time notes ready");

  await migrateClinicWeekAnnouncements();
  console.log("[BOOT] clinic week announcements ready");

  await migrateServices();
  console.log("[BOOT] services tables ready");

  await migrateHeroSlides();
  console.log("[BOOT] hero slides tables ready");

  await migrateClinicPageBlocks();
  console.log("[BOOT] clinic page tables ready");

  app.listen(PORT, () => {
    console.log(`[BOOT] listening http://localhost:${PORT}`);
  });
}

async function migrateClinicPageBlocks() {
  const db = await getDb();
  // ===== Migration: allow new image_frame_style 'pill_shadow' =====
  const tbl = await db.get(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='clinic_blocks'`
  );

  // 舊表存在且還沒包含 pill_shadow → 重建表以更新 CHECK constraint
  if (tbl?.sql && !tbl.sql.includes("pill_shadow")) {
    console.log("[MIGRATE] clinic_blocks: add image_frame_style 'pill_shadow'");

    await db.exec(`
      PRAGMA foreign_keys=OFF;
      BEGIN;

      CREATE TABLE clinic_blocks_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL CHECK(type IN ('content','core_values')),
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),

        block_title TEXT,
        block_subtitle TEXT,
        content_html TEXT,

        image_path TEXT,
        image_alt TEXT,
        image_position TEXT DEFAULT 'left' CHECK(image_position IN ('left','right')),
        image_frame_style TEXT DEFAULT 'rounded'
          CHECK(image_frame_style IN ('none','rounded','rounded_border','shadow','circle','pill_shadow')),
        image_ratio TEXT DEFAULT '4:3' CHECK(image_ratio IN ('1:1','4:3','16:9')),

        caption_title TEXT,
        caption_subtitle TEXT,
        caption_position TEXT DEFAULT 'bottom-right'
          CHECK(caption_position IN ('bottom-right','bottom-left','top-right','top-left','below')),

        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      );

      INSERT INTO clinic_blocks_new (
        id, type, sort_order, is_active,
        block_title, block_subtitle, content_html,
        image_path, image_alt, image_position, image_frame_style, image_ratio,
        caption_title, caption_subtitle, caption_position,
        created_at, updated_at
      )
      SELECT
        id, type, sort_order, is_active,
        block_title, block_subtitle, content_html,
        image_path, image_alt, image_position, image_frame_style, image_ratio,
        caption_title, caption_subtitle, caption_position,
        created_at, updated_at
      FROM clinic_blocks;

      DROP TABLE clinic_blocks;
      ALTER TABLE clinic_blocks_new RENAME TO clinic_blocks;

      COMMIT;
      PRAGMA foreign_keys=ON;
    `);
  }

  // Page-level settings (Hero etc.)
  await dbRun(db, `
    CREATE TABLE IF NOT EXISTS clinic_page_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      hero_title TEXT,
      hero_subtitle TEXT,
      hero_image_path TEXT,
      hero_image_alt TEXT,
      hero_height TEXT DEFAULT 'medium',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // Upgrade existing databases before any statement references hero_height.
  const cpsCols = await db.all(`PRAGMA table_info(clinic_page_settings)`);
  if (!cpsCols.some(r => r.name === "hero_height")) {
    await db.exec(`ALTER TABLE clinic_page_settings ADD COLUMN hero_height TEXT DEFAULT 'medium'`);
  }

  // Blocks (content blocks + a core_values block that contains multiple items)
  await dbRun(db, `
    CREATE TABLE IF NOT EXISTS clinic_blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK(type IN ('content','core_values')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),

      block_title TEXT,
      block_subtitle TEXT,
      content_html TEXT,

      image_path TEXT,
      image_alt TEXT,
      image_position TEXT DEFAULT 'left' CHECK(image_position IN ('left','right')),
      image_frame_style TEXT DEFAULT 'rounded' CHECK(image_frame_style IN ('none','rounded','rounded_border','shadow','circle', 'pill_shadow')),
      image_ratio TEXT DEFAULT '4:3' CHECK(image_ratio IN ('1:1','4:3','16:9')),

      caption_title TEXT,
      caption_subtitle TEXT,
      caption_position TEXT DEFAULT 'bottom-right' CHECK(caption_position IN ('bottom-right','bottom-left','top-right','top-left','below')),

      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  await dbRun(db, `
    CREATE TABLE IF NOT EXISTS clinic_core_value_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      block_id INTEGER NOT NULL,
      badge_text TEXT,
      title TEXT NOT NULL,
      body TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(block_id) REFERENCES clinic_blocks(id) ON DELETE CASCADE
    )
  `);

  // Seed defaults (match current template) if empty
  const existing = await db.get(`SELECT COUNT(*) AS c FROM clinic_blocks`);
  if (!existing || existing.c === 0) {
    // Hero seed (page settings)
    await db.run(
      `INSERT OR IGNORE INTO clinic_page_settings(id, hero_title, hero_subtitle, hero_image_path, hero_image_alt, hero_height, created_at, updated_at)
       VALUES(1, ?, ?, ?, ?, 'medium', datetime('now'), datetime('now'))`,
      [
        '培力佳診所',
        '打造「家」與「力量」結合的友善空間與專業服務',
        '/images/clinic/hero.jpg',
        '診所形象主視覺'
      ]
    );

    // 1) Director-style content block
    await db.run(
      `INSERT INTO clinic_blocks(type, sort_order, is_active, block_title, block_subtitle, content_html,
        image_path, image_alt, image_position, image_frame_style, image_ratio,
        caption_title, caption_subtitle, caption_position, created_at, updated_at)
       VALUES('content', 10, 1, ?, NULL, ?, ?, ?, 'left', 'rounded', '4:3', ?, ?, 'bottom-right', datetime('now'), datetime('now'))`,
      [
        '院長致詞',
        `<p>醫師是治療者，同時也是陪伴者。我們希望在這裡，你能感受到更安心、更被理解的照護。</p>
         <p><span style="color:#72bdb2;font-weight:700">專業</span>與<span style="color:#72bdb2;font-weight:700">溫度</span>並行，讓每一次就診都更接近你想要的生活品質。</p>`,
        '/images/clinic/director.jpg',
        '院長照片',
        '王培力 院長',
        '復健科專科醫師'
      ]
    );

    // 2) Philosophy-style content block
    await db.run(
      `INSERT INTO clinic_blocks(type, sort_order, is_active, block_title, block_subtitle, content_html,
        image_path, image_alt, image_position, image_frame_style, image_ratio,
        caption_title, caption_subtitle, caption_position, created_at, updated_at)
       VALUES('content', 20, 1, ?, 'Our Philosophy', ?, ?, ?, 'right', 'rounded', '4:3', NULL, NULL, 'below', datetime('now'), datetime('now'))`,
      [
        '家與力量結合',
        `<p>在培力佳，我們把診所當成「家」：不只治療症狀，也重視你在生活中的恢復與支持。</p>
         <p>我們相信「力量」來自持續的復健、正確的訓練、以及被好好對待的過程。</p>`,
        '/images/clinic/philosophy.jpg',
        '理念照片'
      ]
    );

    // 3) Core values block + items
    const core = await db.run(
      `INSERT INTO clinic_blocks(type, sort_order, is_active, block_title, block_subtitle, content_html,
        image_path, image_alt, image_position, image_frame_style, image_ratio,
        caption_title, caption_subtitle, caption_position, created_at, updated_at)
       VALUES('core_values', 30, 1, '核心價值', 'Our Core Values', NULL, NULL, NULL, 'left', 'none', '4:3', NULL, NULL, 'below', datetime('now'), datetime('now'))`
    );

    const coreBlockId = core.lastID;

    const items = [
      { badge: '培', title: '培養專業', body: '以實證為本，持續精進每一項治療與照護。', order: 10 },
      { badge: '力', title: '力量復能', body: '強化身體機能，回到你想要的生活節奏。', order: 20 },
      { badge: '佳', title: '佳的體驗', body: '友善溝通與同理，讓就診更安心有效。', order: 30 },
    ];
    for (const it of items) {
      await db.run(
        `INSERT INTO clinic_core_value_items(block_id, badge_text, title, body, sort_order, is_active, created_at, updated_at)
         VALUES(?,?,?,?,?,1, datetime('now'), datetime('now'))`,
        [coreBlockId, it.badge, it.title, it.body, it.order]
      );
    }

  }

  // Ensure singleton settings row exists
  await dbRun(db, `
    INSERT OR IGNORE INTO clinic_page_settings(id, hero_height, created_at, updated_at)
    VALUES(1, 'medium', datetime('now'), datetime('now'))
  `);

  // Preserve existing custom values; only repair missing values.
  await db.run(`
    UPDATE clinic_page_settings
    SET hero_height = 'medium'
    WHERE id = 1 AND hero_height IS NULL
  `);
}

bootstrap().catch((err) => {
  console.error("[BOOT] Failed to start server:", err);
});
