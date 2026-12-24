import { renderOnlineServices } from "./onlineServices.routes.js";
import { listOnlineServices } from "../data/onlineServices.js";
import { Router } from "express";
import {
  getDb,
  getActiveScheduleWeek,
  getScheduleSlots,
  getScheduleGrid,
  listClinicTimeNotes,
  listTeamMembers,
  listMemberExpertise,
  listMemberCareer,
  listMemberColumns,
  getClinicInfo,
  getHomeEmpowerSettings,
  listHomeEmpowerCards
} from "../data/db.js";

import { buildScheduleDoctorDisplay } from "../services/scheduleDoctors.js";

const router = Router();

async function dbGet(db, sql, params = []) {
  // callback 版：db.get(sql, params, cb)
  if (typeof db.get === "function" && db.get.length >= 2) {
    return await new Promise((resolve, reject) => {
      const cb = (err, row) => (err ? reject(err) : resolve(row));
      try {
        if (db.get.length >= 3) db.get(sql, params, cb);
        else db.get(sql, cb);
      } catch (e) {
        reject(e);
      }
    });
  }
  // promise 版
  return await db.get(sql, params);
}

async function dbAll(db, sql, params = []) {
  // callback 版：db.all(sql, params, cb)
  if (typeof db.all === "function" && db.all.length >= 2) {
    return await new Promise((resolve, reject) => {
      const cb = (err, rows) => (err ? reject(err) : resolve(rows));
      try {
        if (db.all.length >= 3) db.all(sql, params, cb);
        else db.all(sql, cb);
      } catch (e) {
        reject(e);
      }
    });
  }
  // promise 版
  return await db.all(sql, params);
}


router.get("/online-services", renderOnlineServices);

router.get("/", async (req, res, next) => {
  try {
    const db = await getDb();

    const today = new Date().toISOString().slice(0, 10);

    await db.run(
      `INSERT INTO page_views (page_type, page_id, slug, path, view_date)
       VALUES (?, ?, ?, ?, ?)`,
      [
        "home",
        null,
        "home",
        req.originalUrl,
        today
      ]
    );

    // 只撈上架，並支援（可選）start_at / end_at 排程
    const rows = await dbAll(
      db,
      `SELECT *
       FROM hero_slides
       WHERE is_active=1
         AND (start_at IS NULL OR start_at='' OR start_at <= datetime('now'))
         AND (end_at   IS NULL OR end_at=''   OR end_at   >= datetime('now'))
       ORDER BY sort_order ASC, id DESC`
    );

    // 把 post/service 類型轉成真正 href
    const postIds = rows.filter(r => r.link_type === "post" && r.link_value).map(r => Number(r.link_value)).filter(Boolean);
    const serviceIds = rows.filter(r => r.link_type === "service" && r.link_value).map(r => Number(r.link_value)).filter(Boolean);

    const postSlugMap = {};
    if (postIds.length) {
      const qs = postIds.map(() => "?").join(",");
      const ps = await dbAll(db, `SELECT id, slug FROM health_posts WHERE id IN (${qs})`, postIds);
      (ps || []).forEach(p => { postSlugMap[p.id] = p.slug; });
    }

    const serviceSlugMap = {};
    if (serviceIds.length) {
      const qs = serviceIds.map(() => "?").join(",");
      const ss = await dbAll(db, `SELECT id, slug FROM services WHERE id IN (${qs})`, serviceIds);
      (ss || []).forEach(s => { serviceSlugMap[s.id] = s.slug; });
    }

    const slides = (rows || []).map(s => {
      let href = "";
      let targetBlank = Number(s.open_new_tab) === 1;

      if (s.link_type === "internal") {
        href = (s.link_value || "").trim();
      } else if (s.link_type === "external") {
        href = (s.link_value || "").trim();
      } else if (s.link_type === "post") {
        const slug = postSlugMap[Number(s.link_value)];
        if (slug) href = `/health-info/${slug}`;
      } else if (s.link_type === "service") {
        const slug = serviceSlugMap[Number(s.link_value)];
        if (slug) href = `/services#${slug}`;   // ✅ 你 services 頁目前就是用 slug 當錨點
      } // none => 不連結

      return { ...s, href, targetBlank };
    });

    const homeEmpowerSettings = await getHomeEmpowerSettings();
    const homeEmpowerCards = await listHomeEmpowerCards();

    // ❸ 抓首頁快速入口（後台可編輯）
    const homeLinks = await dbAll(
      db,
      `SELECT key, desc, image_mode, icon_class, photo_path, is_featured, sort_order, is_active
       FROM home_quick_links
       WHERE is_active=1
       ORDER BY sort_order ASC, key ASC`
    );

    res.render("pages/index", {
      title: "培力佳診所",
      active: "home",
      slides,
      homeEmpowerSettings,
      homeEmpowerCards,
      homeLinks,
      featuredOnlineServices: await listOnlineServices({ publicOnly: true, featuredOnly: true }),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/clinic", async (req, res, next) => {
  try {
    const db = await getDb();

    // 1) 基本資料 / 關於我們（你說後台已經有存）
    const info = await getClinicInfo();

    // 2) 關於我們頁面：hero/settings + blocks + core values items
    const settings = await dbGet(db, `SELECT * FROM clinic_page_settings WHERE id=1`);

    const blocks = await dbAll(
      db,
      `SELECT *
       FROM clinic_blocks
       WHERE is_active=1
       ORDER BY sort_order ASC, id ASC`
    );

    const coreBlock = (blocks || []).find((b) => b.type === "core_values");
    let coreItems = [];
    if (coreBlock) {
      coreItems = await dbAll(
        db,
        `SELECT *
         FROM clinic_core_value_items
         WHERE block_id=? AND is_active=1
         ORDER BY sort_order ASC, id ASC`,
        [coreBlock.id]
      );
    }

    res.render("pages/clinic", {
      title: "關於我們 - 培力佳診所",
      active: "clinic",
      info,
      settings,
      blocks,
      coreItems,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/team", async (req, res) => {
  const membersAll = await listTeamMembers();
  const members = (membersAll || []).filter((m) => Number(m.is_active) === 1);

  // 沒有任何成員就先給空畫面（避免炸）
  if (!members.length) {
    return res.render("pages/team", {
      title: "醫療團隊 - 培力佳診所",
      active: "team",
      member: null,
      expertise: [],
      career: [],
      columns: [],
      otherMembers: [],
    });
  }

  const qid = Number(req.query.id);
  const picked =
    (Number.isFinite(qid) && members.find((m) => m.id === qid)) ||
    members.find((m) => Number(m.is_featured) === 1) ||
    members[0];

  const member = picked;

  const [expertiseRaw, careerRaw, columnsRaw] = await Promise.all([
    listMemberExpertise(member.id),
    listMemberCareer(member.id),
    listMemberColumns(member.id),
  ]);

  const expertise = (expertiseRaw || []).filter((x) => Number(x.is_hidden) !== 1);
  const career = (careerRaw || []).filter((x) => Number(x.is_hidden) !== 1);
  const columns = (columnsRaw || []).filter((x) => Number(x.is_hidden) !== 1);

  const otherMembers = members.filter((m) => m.id !== member.id);

  res.render("pages/team", {
    title: "醫療團隊 - 培力佳診所",
    active: "team",
    member,
    expertise,
    career,
    columns,
    otherMembers,
  });
});

router.get("/services", async (req, res) => {
  const db = await getDb();
  const clinicInfo = await getClinicInfo();

  const q = (req.query.q ?? "").trim();

  let rows;

  if (!q) {

    rows = await db.all(`
    SELECT *
    FROM services
    WHERE is_published=1
    ORDER BY sort_order ASC, id ASC
    `);

  } else {

    rows = await db.all(`
    SELECT DISTINCT s.*
    FROM services s
    LEFT JOIN service_items si ON si.service_id = s.id
    LEFT JOIN service_blocks sb ON sb.service_id = s.id
    WHERE s.is_published=1
    AND (
      s.title LIKE ?
      OR s.desc LIKE ?
      OR si.label LIKE ?
      OR si.detail LIKE ?
      OR sb.data_json LIKE ?
    )
    ORDER BY s.sort_order ASC, s.id ASC
    `, [`%${q}%`,`%${q}%`,`%${q}%`,`%${q}%`,`%${q}%`]);

  }

  const services = [];
  for (const s of rows) {
    const items = await db.all(
      `SELECT label, detail
       FROM service_items
       WHERE service_id=? AND is_hidden=0
       ORDER BY sort_order ASC, id ASC`,
      [s.id]
    );

    services.push({
      id: s.slug,               // 讓舊 template 若還用 id 當錨點不會壞
      slug: s.slug,
      title: s.title,
      subtitle: s.subtitle,
      desc: s.desc,
      featured: !!s.is_featured,
      icon: s.icon,
      items
    });
  }

  res.render("pages/services", {
    title: "診療項目 - 培力佳診所",
    active: "services",
    services,
    servicesIntro: clinicInfo?.services_intro || "",
    q
  });
});

router.get("/services/:slug", async (req, res) => {
  const db = await getDb();
  const slug = (req.params.slug ?? "").trim();

  const service = await db.get(
    `SELECT * FROM services
     WHERE slug=? AND is_published=1
     LIMIT 1`,
    [slug]
  );

  if (!service) return res.status(404).send("找不到診療項目（slug 不存在或未發佈）");

  const items = await db.all(
    `SELECT label, detail
     FROM service_items
     WHERE service_id=? AND is_hidden=0
     ORDER BY sort_order ASC, id ASC`,
    [service.id]
  );

  let blocks = await db.all(
    `SELECT * FROM service_blocks
     WHERE service_id=?
     ORDER BY sort_order ASC, id ASC`,
    [service.id]
  );

  blocks = (blocks || []).map(b => {
    let data = {};
    try { data = JSON.parse(b.data_json || "{}"); } catch {}
    return { ...b, data };
  });

  res.render("pages/service-detail", {
    title: `${service.title} - 培力佳診所`,
    active: "services",
    service,
    items,
    blocks
  });
});

// ===== 最新消息列表（支援 category / q / tag + 分頁）=====
router.get("/news", async (req, res) => {
  const db = await getDb();

  const category = (req.query.category ?? "").trim();
  const q = (req.query.q ?? "").trim();
  const tag = (req.query.tag ?? "").trim();

  const pageSize = 9; // ✅ 照我們說的：9 張/頁
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const offset = (page - 1) * pageSize;

  const categories = await dbAll(
    db,
    `SELECT c.*,
            (SELECT COUNT(1)
             FROM news_posts p
             WHERE p.is_published=1 AND p.category_id=c.id) AS post_count
     FROM news_categories c
     WHERE c.is_active=1
     ORDER BY c.sort_order ASC, c.id DESC`
  );

  const where = [];
  const params = [];

  where.push("p.is_published=1");

  if (category) {
    where.push("c.slug=?");
    params.push(category);
  }
  if (q) {
    where.push("(p.title LIKE ? OR p.excerpt LIKE ?)");
    params.push(`%${q}%`, `%${q}%`);
  }
  if (tag) {
    where.push(`EXISTS (
      SELECT 1
      FROM news_post_tags pt
      JOIN news_tags t ON t.id=pt.tag_id
      WHERE pt.post_id=p.id AND t.slug=? AND t.is_active=1
    )`);
    params.push(tag);
  }

  const whereSql = where.length ? "WHERE " + where.join(" AND ") : "";

  // ✅ 先算總筆數
  const totalRow = await dbGet(
    db,
    `SELECT COUNT(1) AS total
     FROM news_posts p
     LEFT JOIN news_categories c ON c.id=p.category_id
     ${whereSql}`,
    params
  );
  const total = Number(totalRow?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const safeOffset = (safePage - 1) * pageSize;

  // ✅ 再撈當頁資料
  const posts = await dbAll(
    db,
    `SELECT p.*,
            c.name AS category_name,
            c.slug AS category_slug,
            c.color AS category_color
     FROM news_posts p
     LEFT JOIN news_categories c ON c.id=p.category_id
     ${whereSql}
     ORDER BY p.is_pinned DESC, COALESCE(p.published_at, p.created_at) DESC, p.id DESC
     LIMIT ? OFFSET ?`,
    [...params, pageSize, safeOffset]
  );

  const popularTags = await dbAll(
    db,
    `SELECT t.name, t.slug, COUNT(1) AS post_count
     FROM news_post_tags pt
     JOIN news_tags t ON t.id=pt.tag_id
     JOIN news_posts p ON p.id=pt.post_id AND p.is_published=1
     WHERE t.is_active=1
     GROUP BY t.id
     ORDER BY post_count DESC, t.name ASC
     LIMIT 12`
  );

  res.render("pages/news", {
    title: "最新消息 - 培力佳診所",
    active: "news",
    categories,
    posts,
    q,
    category,
    tag,
    popularTags,
    pagination: {
      page: safePage,
      pageSize,
      total,
      totalPages,
    },
  });
});
// ===== 單篇最新消息 =====
router.get("/news/:slug", async (req, res) => {
  const db = await getDb();
  const slug = (req.params.slug ?? "").trim();

  const post = await db.get(
    `SELECT p.*,
            c.name AS category_name,
            c.slug AS category_slug,
            c.color AS category_color
     FROM news_posts p
     LEFT JOIN news_categories c ON c.id=p.category_id
     WHERE p.slug=? AND p.is_published=1
     LIMIT 1`,
    [slug]
  );

  if (!post) {
    return res.status(404).send("找不到最新消息（slug 不存在或未發佈）");
  }

  const today = new Date().toISOString().slice(0, 10);

  await db.run(
    `INSERT INTO page_views (page_type, page_id, slug, path, view_date)
     VALUES (?, ?, ?, ?, ?)`,
    [
      "news",
      post.id,
      post.slug,
      req.originalUrl,
      today
    ]
  );

  // blocks
  let blocks = await db.all(
    `SELECT *
     FROM news_post_blocks
     WHERE post_id=? AND is_hidden=0
     ORDER BY sort_order ASC, id ASC`,
    [post.id]
  );

  blocks = blocks.map(b => {
    let data = {};
    try { data = JSON.parse(b.data_json || "{}"); } catch {}
    return { ...b, data };
  });

  // sidebar categories（可選，但我建議跟 health_post 一樣保留）
  const categories = await db.all(
    `SELECT c.*,
            (SELECT COUNT(1) FROM news_posts p WHERE p.is_published=1 AND p.category_id=c.id) AS post_count
     FROM news_categories c
     WHERE c.is_active=1
     ORDER BY c.sort_order ASC, c.id DESC`
  );

  // tags
  const tags = await db.all(
    `SELECT t.name, t.slug
     FROM news_post_tags pt
     JOIN news_tags t ON t.id=pt.tag_id
     WHERE pt.post_id=? AND t.is_active=1
     ORDER BY t.name ASC`,
    [post.id]
  );

  res.render("pages/news_post", {
    title: post.title,
    active: "news",
    post,
    blocks,
    categories,
    tags,
    category: post.category_slug || "",
    q: "",
  });
});

// ===== 衛教列表（支援 category / q / tag + 分頁）=====
router.get("/health-info", async (req, res) => {
  const db = await getDb();

  const category = (req.query.category ?? "").trim();
  const q = (req.query.q ?? "").trim();
  const tag = (req.query.tag ?? "").trim();

  const pageSize = 8; // ✅ 照我們說的：8 張/頁
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const offset = (page - 1) * pageSize;
  const clinicInfo = await getClinicInfo();

  const categories = await db.all(
    `SELECT c.*,
            (SELECT COUNT(1)
             FROM health_posts p
             WHERE p.is_published=1 AND p.category_id=c.id) AS post_count
     FROM health_categories c
     WHERE c.is_active=1
     ORDER BY c.sort_order ASC, c.id DESC`
  );

  const where = [];
  const params = [];
  where.push("p.is_published=1");

  if (category) {
    where.push("c.slug=?");
    params.push(category);
  }
  if (q) {
    where.push("(p.title LIKE ? OR p.excerpt LIKE ? OR p.author LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (tag) {
    where.push(`EXISTS (
      SELECT 1
      FROM health_post_tags pt
      JOIN health_tags t ON t.id=pt.tag_id
      WHERE pt.post_id=p.id AND t.slug=? AND t.is_active=1
    )`);
    params.push(tag);
  }

  const whereSql = where.length ? "WHERE " + where.join(" AND ") : "";

  const totalRow = await dbGet(
    db,
    `SELECT COUNT(1) AS total
     FROM health_posts p
     LEFT JOIN health_categories c ON c.id=p.category_id
     ${whereSql}`,
    params
  );
  const total = Number(totalRow?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const safeOffset = (safePage - 1) * pageSize;

  const posts = await db.all(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.color AS category_color
     FROM health_posts p
     LEFT JOIN health_categories c ON c.id=p.category_id
     ${whereSql}
     ORDER BY p.sort_order ASC, p.updated_at DESC, p.id DESC
     LIMIT ? OFFSET ?`,
    [...params, pageSize, safeOffset]
  );

  const popularTags = await db.all(
    `SELECT t.name, t.slug, COUNT(1) AS post_count
     FROM health_post_tags pt
     JOIN health_tags t ON t.id=pt.tag_id
     JOIN health_posts p ON p.id=pt.post_id AND p.is_published=1
     WHERE t.is_active=1
     GROUP BY t.id
     ORDER BY post_count DESC, t.name ASC
     LIMIT 12`
  );

  res.render("pages/health_info", {
    title: "衛教專欄 - 培力佳診所",
    active: "health",
    categories,
    posts,
    q,
    category,
    tag,
    popularTags,
    healthInfoIntro: clinicInfo?.health_info_intro || "",
    pagination: {
      page: safePage,
      pageSize,
      total,
      totalPages,
    },
  });
});
// ===== 單篇文章（支援 sidebar categories + tags 顯示）=====
router.get("/health-info/:slug", async (req, res) => {
  const db = await getDb();
  const slug = (req.params.slug ?? "").trim();

  // ✅ 只顯示已發佈文章，順便帶出分類資訊
  const post = await db.get(
    `SELECT p.*,
            c.name AS category_name,
            c.slug AS category_slug,
            c.color AS category_color
     FROM health_posts p
     LEFT JOIN health_categories c ON c.id=p.category_id
     WHERE p.slug=? AND p.is_published=1
     LIMIT 1`,
    [slug]
  );

  if (!post) {
    return res.status(404).send("找不到文章（slug 不存在或未發佈）");
  }
  
  const today = new Date().toISOString().slice(0, 10);
  const pageType = (post.is_external_link && post.external_url)
    ? "health_external"
    : "health";
  
  await db.run(
    `INSERT INTO page_views (page_type, page_id, slug, path, view_date)
     VALUES (?, ?, ?, ?, ?)`,
    [
      pageType,
      post.id,
      post.slug,
      req.originalUrl,
      today
    ]
  );
  
  // ✅ 外部連結：記錄完再跳轉
  if (post.is_external_link && post.external_url) {
    return res.redirect(post.external_url);
  }

  // ✅ 內容區塊（只取未隱藏）
  let blocks = await db.all(
    `SELECT *
     FROM health_post_blocks
     WHERE post_id=? AND is_hidden=0
     ORDER BY sort_order ASC, id ASC`,
    [post.id]
  );

  // ✅ 把 data_json parse 好，template 乾淨
  blocks = blocks.map(b => {
    let data = {};
    try { data = JSON.parse(b.data_json || "{}"); } catch {}
    return { ...b, data };
  });

  // ✅ sidebar 分類（health_post.ejs 會用到）
  const categories = await db.all(
    `SELECT c.*,
            (SELECT COUNT(1) FROM health_posts p WHERE p.is_published=1 AND p.category_id=c.id) AS post_count
     FROM health_categories c
     WHERE c.is_active=1
     ORDER BY c.sort_order ASC, c.id DESC`
  );

  // ✅ 該篇 tags（文章頁顯示用）
  const tags = await db.all(
    `SELECT t.name, t.slug
     FROM health_post_tags pt
     JOIN health_tags t ON t.id=pt.tag_id
     WHERE pt.post_id=? AND t.is_active=1
     ORDER BY t.name ASC`,
    [post.id]
  );

  res.render("pages/health_post", {
    title: post.title,
    active: "health",
    post,
    blocks,
    categories,
    tags,
    category: post.category_slug || "", // ✅ sidebar 高亮用
    q: "",
  });
});

router.get("/qas", async (req, res) => {
  const db = await getDb();

  const q = (req.query.q ?? "").trim();
  const category = (req.query.category ?? "").trim();

  const pageSize = 6;                 // ✅ 每頁 6 筆
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const offset = (page - 1) * pageSize;

  const where = ["is_published=1"];
  const params = [];

  if (q) {
    where.push("(title LIKE ? OR content LIKE ?)");
    params.push(`%${q}%`, `%${q}%`);
  }

  if (category) {
    where.push("category = ?");
    params.push(category);
  }

  const whereSql = where.join(" AND ");

  // ✅ 總筆數
  const totalRow = await dbGet(
    db,
    `SELECT COUNT(*) AS total FROM qas WHERE ${whereSql}`,
    params
  );
  const total = Number(totalRow?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);

  // ✅ 當頁資料
  const qas = await dbAll(
    db,
    `SELECT *
     FROM qas
     WHERE ${whereSql}
     ORDER BY sort_order ASC, id DESC
     LIMIT ? OFFSET ?`,
    [...params, pageSize, (safePage - 1) * pageSize]
  );

  // sidebar 分類（不分頁）
  const categories = await dbAll(
    db,
    `SELECT category, COUNT(*) AS count
     FROM qas
     WHERE is_published=1
     GROUP BY category
     ORDER BY category ASC`
  );

  res.render("pages/qas", {
    title: "常見 Q&A - 培力佳診所",
    active: "qas",
    qas,
    keyword: q,
    currentCategory: category,
    categories,
    pagination: {
      page: safePage,
      pageSize,
      total,
      totalPages,
    },
  });
});

router.get("/clinic-time", async (req, res, next) => {
  try {
    const week = await getActiveScheduleWeek();
    const clinicInfo = await getClinicInfo();
    const showLiveProgress = Number(clinicInfo?.show_live_progress ?? 1) === 1;

    // 1) schedule
    let weekTitle = "門診時刻表";
    let slots = [];
    let gridBySlot = { morning: {}, afternoon: {}, evening: {} };

    if (week) {
      slots = await getScheduleSlots(week.id);
      const grid = await getScheduleGrid(week.id);
      const { cells: doctorCells, legend: doctorLegend } = buildScheduleDoctorDisplay(grid, await listTeamMembers());

      const sd = new Date(week.start_date + "T00:00:00");
      const ed = new Date(sd);
      ed.setDate(sd.getDate() + 6);

      const fmt = (d) => {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, "0");
        const dd = String(d.getDate()).padStart(2, "0");
        return `${y}/${m}/${dd}`;
      };
      weekTitle = `${fmt(sd)}-${fmt(ed)}`;

      // cell.note：override_note 優先，否則用 item.note
      for (const r of grid) {
        gridBySlot[r.slot_key][r.dow] = {
          name: r.item_name || null,
          note: (r.override_note || r.item_note || null),
          style: (r.item_style || "normal"), // normal/special/off
          doctor: doctorCells.get(`${r.slot_key}|${r.dow}`) || null,
        };
      }

      // 2) announcement (only if has images)
      const db = await getDb();
      const ann = await dbGet(
        db,
        `SELECT * FROM clinic_week_announcements WHERE week_id=? AND is_published=1`,
        [week.id]
      );

      let annImages = [];
      if (ann) {
        annImages = await dbAll(
          db,
          `SELECT * FROM clinic_week_announcement_images
           WHERE announcement_id=?
           ORDER BY sort_order, id`,
          [ann.id]
        );
      }

      // 3) notes
      const notes = await listClinicTimeNotes();

      return res.render("pages/clinic_time", {
        title: "門診時間",
        weekTitle,      // 'YYYY/MM/DD-YYYY/MM/DD'
        startDate: week.start_date,
        slots,
        gridBySlot,
        doctorLegend,
        announcement: ann && annImages.length ? ann : null,
        announcementImages: annImages,
        notes,
        showLiveProgress,
      });
    }

    // 沒有 week 的 fallback
    const notes = await listClinicTimeNotes();
    res.render("pages/clinic_time", {
      title: "門診時間",
      weekTitle,
      startDate: null,
      slots,
      gridBySlot,
      doctorLegend: [],
      announcement: null,
      announcementImages: [],
      notes,
      showLiveProgress,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/consult", async (req, res) => {
  const clinic = await getClinicInfo();

  const clinicName = clinic?.name || "培力佳診所";
  const lineId = clinic?.line_id || "@pljclinic";
  const lineUrl =
    clinic?.line_url ||
    (lineId ? `https://page.line.me/${String(lineId).replace(/^@/, "")}` : "https://page.line.me/pljclinic");

  res.render("pages/consult", {
    title: `預約諮詢 - ${clinicName}`,
    active: "consult",
    clinicName,
    lineId,
    lineUrl,
    consultIntroHtml: clinic?.consult_intro_html || "",
  });
});

export default router;
