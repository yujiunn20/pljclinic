import { Router } from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { onlineServicesAdmin } from "./onlineServices.routes.js";
import path from "path";
import fs from "fs";
import multer from "multer";
import sanitizeHtml from "sanitize-html";
import slugify from "slugify";
import { getClinicInfo, updateClinicInfo, getDb } from "../data/db.js";
import { listScheduleWeeks, getActiveScheduleWeek, getScheduleWeekById, createScheduleWeek, setActiveScheduleWeek, getScheduleSlots, upsertScheduleSlots, listScheduleItems, getScheduleGrid, upsertScheduleCells, createScheduleItem, updateScheduleItem, deleteScheduleWeek } from "../data/db.js";
import { listClinicTimeNotes, createClinicTimeNote, updateClinicTimeNote, deleteClinicTimeNote } from "../data/db.js";
import { listTeamMembers, getTeamMember, createTeamMember, updateTeamMember, deleteTeamMember, setFeaturedTeamMember, listMemberExpertise, addMemberExpertise, toggleMemberExpertise, deleteMemberExpertise, moveMemberExpertise, listMemberCareer, addMemberCareer, toggleMemberCareer, deleteMemberCareer, moveMemberCareer, listMemberColumns, addMemberColumn, toggleMemberColumn, deleteMemberColumn, updateMemberExpertise, updateMemberCareer, searchHealthPostsForPicker } from "../data/db.js";
import { listHomeQuickLinks, upsertHomeQuickLinks } from "../data/db.js";
import { getHomeEmpowerSettings, updateHomeEmpowerSettings, listHomeEmpowerCards, upsertHomeEmpowerCards, deleteHomeEmpowerCard} from "../data/db.js";

const router = Router();

const upload = multer({ storage: multer.memoryStorage() });

function requireAdmin(req, res, next) {
  if (!req.session || !req.session.isAdmin) {
    return res.redirect("/admin/login");
  }
  next();
}

router.get("/login", (req, res) =>
  res.render("admin/login", {
    layout: "layouts/admin-layout",
    title: "後台登入",
    active: "login",
    error: null,
  })
);

router.post("/login", (req, res) => {
  const { username, password } = req.body;

  const expectedUser = process.env.CLINIC_ADMIN_USERNAME || "admin";
  const expectedPassword = process.env.CLINIC_ADMIN_PASSWORD;
  const equal = (a,b) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
  if (!expectedPassword) {
    return res.status(503).render("admin/login", {
      layout: "layouts/admin-layout", title: "後台登入", active: "login",
      error: "請先在主機設定 CLINIC_ADMIN_PASSWORD，再重新啟動。"
    });
  }
  if (typeof username === "string" && typeof password === "string" && equal(username,expectedUser) && equal(password,expectedPassword)) {
    return req.session.regenerate(err => {
      if (err) return res.status(500).send("登入失敗，請再試一次。");
      req.session.isAdmin = true;
      req.session.save(err => err ? res.status(500).send("登入失敗，請再試一次。") : res.redirect("/admin"));
    });
  }

  return res.render("admin/login", {
    layout: "layouts/admin-layout",
    title: "後台登入",
    active: "login",
    error: "帳號或密碼錯誤",
  });
});

router.get("/logout", (req, res) => {
  req.session.destroy(() => {
    res.redirect("/admin/login");
  });
});

// login / logout 之後，其他全部都要登入
router.use(requireAdmin);
router.use("/online-services", onlineServicesAdmin);

router.get("/", async (req, res) => {
  const homeLinks = await listHomeQuickLinks();
  const homeEmpowerSettings = await getHomeEmpowerSettings();
  const homeEmpowerCards = await listHomeEmpowerCards();

  const db = await getDb();
  const services = await dbAll(
    db,
    `SELECT id, title, slug
     FROM services
     WHERE is_published = 1
     ORDER BY sort_order ASC, id ASC`
  );

  res.render("admin/dashboard", {
    layout: "layouts/admin-layout",
    title: "後台總覽",
    active: "dashboard",
    homeLinks,
    homeEmpowerSettings,
    homeEmpowerCards,
    services,
    saved: req.query.saved === "1",
  });
});

router.post("/home-links", async (req, res) => {
  const keys = ["services", "clinic-time", "consult", "team", "news", "health-info", "qas", "clinic", "online-services",];

  const items = keys.map((key, idx) => ({
    key,
    desc: (req.body[`desc_${key}`] || "").trim(),
    image_mode: req.body[`image_mode_${key}`] || "icon",
    icon_class: (req.body[`icon_class_${key}`] || "").trim() || null,
    photo_path: (req.body[`photo_path_${key}`] || "").trim() || null,
    is_featured: req.body[`is_featured_${key}`] === "1",
    sort_order: idx + 1,
  }));

  await upsertHomeQuickLinks(items);
  res.redirect("/admin?saved=1");
});

router.post("/home-empower", async (req, res) => {
  await updateHomeEmpowerSettings({
    title: (req.body.section_title || "").trim(),
    subtitle: (req.body.section_subtitle || "").trim(),
  });

  const rawIds = req.body.card_id || [];
  const ids = Array.isArray(rawIds) ? rawIds : [rawIds];

  const items = ids.map((id, idx) => ({
    id: Number(id || 0),
    title: (req.body[`card_title_${id}`] || "").trim(),
    body: String(req.body[`card_body_${id}`] || "").replace(/\r\n/g, "\n"),
    icon_class: (req.body[`card_icon_${id}`] || "").trim() || null,
    service_id: Number(req.body[`card_service_${id}`] || 0) || null,
    sort_order: Number(req.body[`card_sort_${id}`] || idx + 1),
    is_active: req.body[`card_active_${id}`] === "1",
  }));

  await upsertHomeEmpowerCards(items);
  res.redirect("/admin?saved=1");
});

router.post("/home-empower/cards/:id/delete", async (req, res) => {
  await deleteHomeEmpowerCard(Number(req.params.id));
  res.redirect("/admin?saved=1");
});

// ===== 基本資料管理 =====
router.get("/info", async (req, res) => {
  const info = await getClinicInfo();
  res.render("admin/info", {
    layout: "layouts/admin-layout",
    title: "管理：基本資料",
    active: "info",
    info,
    saved: req.query.saved === "1",
  });
});

router.post("/info",
  upload.fields([
    { name: "logo", maxCount: 1 },
    { name: "qrcode", maxCount: 1 },
  ]),
  async (req, res) => {
    const patch = {
      name: req.body.name?.trim(),
      phone: req.body.phone?.trim(),
      address: req.body.address?.trim(),
      google_map_url: req.body.google_map_url?.trim(),
      access: req.body.access ?? "",
      business_hours: req.body.business_hours ?? "",

      // extra fields
      line_id: req.body.line_id?.trim(),
      mission_html: req.body.mission_html ?? "",
      transport_html: req.body.transport_html ?? "",
      parking_html: req.body.parking_html ?? "",
      consult_intro_html: req.body.consult_intro_html ?? "",
      facebook_url: req.body.facebook_url?.trim(),
      instagram_url: req.body.instagram_url?.trim(),
      line_url: req.body.line_url?.trim(),
    };
  // sanitize rich text (Quill) — allow basic formatting + safe inline styles
  const sanitizeRich = (html) =>
    sanitizeHtml(html || "", {
      allowedTags: [
        "p","br","strong","b","em","i","u","s",
        "h1","h2","h3","blockquote","pre","code",
        "ul","ol","li","a","span","div"
      ],
      allowedAttributes: {
        a: ["href", "target", "rel"],
        span: ["class", "style"],
        div: ["class", "style"],
        p: ["class", "style"],
        h1: ["class", "style"],
        h2: ["class", "style"],
        h3: ["class", "style"],
        "*": ["class"]
      },
      allowedStyles: {
        "*": {
          color: [/^#[0-9a-fA-F]{3,8}$/, /^rgb\(/, /^rgba\(/],
          "background-color": [/^#[0-9a-fA-F]{3,8}$/, /^rgb\(/, /^rgba\(/],
          "font-size": [/^\d+(px|em|rem|%)$/],
          "font-weight": [/^\d+$/, /^bold$/],
          "text-align": [/^left$|^right$|^center$|^justify$/]
        }
      },
      allowedSchemes: ["http", "https", "mailto", "tel"],
      allowProtocolRelative: false,
      transformTags: {
        a: (tagName, attribs) => {
          const href = attribs.href || "";
          const target = attribs.target || "_blank";
          return {
            tagName,
            attribs: {
              ...attribs,
              href,
              target,
              rel: "noopener noreferrer",
            },
          };
        },
      },
    });

    // apply sanitize to rich fields
    patch.mission_html = sanitizeRich(patch.mission_html);
    patch.transport_html = sanitizeRich(patch.transport_html);
    patch.parking_html = sanitizeRich(patch.parking_html);
    patch.consult_intro_html = sanitizeRich(patch.consult_intro_html);

    // Save images to fixed locations
    const publicImages = path.join(process.cwd(), "public", "images");
    fs.mkdirSync(publicImages, { recursive: true });

    const files = req.files || {};

    const logoFile = files.logo?.[0];
    if (logoFile && logoFile.buffer) {
      const logoPath = path.join(publicImages, "logo.jpg");
      fs.writeFileSync(logoPath, logoFile.buffer);
      patch.logo_path = "/images/logo.jpg";
    }

    const qrFile = files.qrcode?.[0];
    if (qrFile && qrFile.buffer) {
      const qrPath = path.join(publicImages, "line-qr.jpg");
      fs.writeFileSync(qrPath, qrFile.buffer);
      patch.qrcode_path = "/images/line-qr.jpg";
    }

    await updateClinicInfo(patch);
    res.redirect("/admin/info?saved=1");
  }
);

// =====================================================
// ================== News 專欄 ========================
// =====================================================

// ===== helpers（news 專用，不共用 health）=====
function sanitizeContentBlockHtml(html) {
  const quillClasses = [
    "ql-size-small",
    "ql-size-large",
    "ql-size-huge",
    "ql-font-serif",
    "ql-font-monospace",
    "ql-align-center",
    "ql-align-right",
    "ql-align-justify",
  ];

  return sanitizeHtml(html || "", {
    allowedTags: [
      "p", "br", "strong", "b", "em", "i", "u", "s",
      "h1", "h2", "h3", "blockquote",
      "ul", "ol", "li",
      "a", "span", "div",
    ],
    allowedAttributes: {
      a: ["href", "target", "rel"],
      span: ["class", "style"],
      div: ["class", "style"],
      p: ["class", "style"],
      h1: ["class", "style"],
      h2: ["class", "style"],
      h3: ["class", "style"],
      li: ["class", "style"],
      strong: ["style"],
      b: ["style"],
      em: ["style"],
      i: ["style"],
      u: ["style"],
      s: ["style"],
    },
    allowedClasses: {
      "*": quillClasses,
    },
    allowedStyles: {
      "*": {
        color: [/^#[0-9a-fA-F]{3,8}$/, /^rgb\(/, /^rgba\(/, /^[a-zA-Z]+$/],
        "background-color": [/^#[0-9a-fA-F]{3,8}$/, /^rgb\(/, /^rgba\(/, /^[a-zA-Z]+$/],
        "font-family": [/^[a-zA-Z0-9\s"',-]+$/],
        "font-size": [/^\d+(\.\d+)?(px|em|rem|%)$/],
        "font-weight": [/^\d+$/, /^bold$/],
        "text-align": [/^left$|^right$|^center$|^justify$/],
      },
    },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: {
          ...attribs,
          target: attribs.target || "_blank",
          rel: "noopener noreferrer",
        },
      }),
    },
  });
}

async function ensureUniqueNewsSlug(db, baseSlug, excludeId = null) {
  let slug = baseSlug;
  let i = 2;
  while (true) {
    const row = await dbGet(
      db,
      `SELECT id FROM news_posts WHERE slug=? ${excludeId ? "AND id<>?" : ""} LIMIT 1`,
      excludeId ? [slug, excludeId] : [slug]
    );
    if (!row) return slug;
    slug = `${baseSlug}-${i++}`;
  }
}

async function ensureUniqueNewsCategorySlug(db, baseSlug, excludeId = null) {
  let slug = baseSlug;
  let i = 2;
  while (true) {
    const row = await dbGet(
      db,
      `SELECT id FROM news_categories WHERE slug=? ${excludeId ? "AND id<>?" : ""} LIMIT 1`,
      excludeId ? [slug, excludeId] : [slug]
    );
    if (!row) return slug;
    slug = `${baseSlug}-${i++}`;
  }
}

async function ensureUniqueNewsTagSlug(db, baseSlug, excludeId = null) {
  let slug = baseSlug;
  let i = 2;
  while (true) {
    const row = await dbGet(
      db,
      `SELECT id FROM news_tags WHERE slug=? ${excludeId ? "AND id<>?" : ""} LIMIT 1`,
      excludeId ? [slug, excludeId] : [slug]
    );
    if (!row) return slug;
    slug = `${baseSlug}-${i++}`;
  }
}

// tags utilities
async function upsertNewsTagsByNames(db, names) {
  const now = new Date().toISOString();
  const tagIds = [];
  for (const name of names) {
    const existing = await dbGet(db, "SELECT id FROM news_tags WHERE name=? LIMIT 1", [name]);
    if (existing?.id) { tagIds.push(existing.id); continue; }
    const baseSlug = slugify(name, { lower: true, strict: true }) || "tag";
    const slug = await ensureUniqueNewsTagSlug(db, baseSlug);
    const r = await dbRun(
      db,
      `INSERT INTO news_tags (name, slug, sort_order, is_active, created_at, updated_at)
       VALUES (?, ?, 0, 1, ?, ?)`,
      [name, slug, now, now]
    );
    tagIds.push(r.lastID);
  }
  return tagIds;
}

async function setNewsPostTags(db, postId, tagIds) {
  await dbRun(db, "DELETE FROM news_post_tags WHERE post_id=?", [postId]);
  for (const tid of tagIds) {
    await dbRun(db, "INSERT OR IGNORE INTO news_post_tags (post_id, tag_id) VALUES (?, ?)", [postId, tid]);
  }
}

async function shiftNewsPostSortOrders(db, desiredOrder, excludeId = null) {
  await dbRun(
    db,
    `UPDATE news_posts SET sort_order = sort_order + 1
     WHERE sort_order >= ? ${excludeId ? "AND id<>?" : ""}`,
    excludeId ? [desiredOrder, excludeId] : [desiredOrder]
  );
}

function safeUnlink(absPath) {
  try { fs.unlinkSync(absPath); } catch (_) {}
}

function resolveClinicTimeAnnouncementImagePath(imagePath) {
  const publicRoot = path.resolve(process.cwd(), "public");
  const imageRoot = path.resolve(publicRoot, "images", "clinic-time-announcements");
  const rel = String(imagePath || "").replace(/^\/+/, "");
  const abs = path.resolve(publicRoot, rel);
  return abs.startsWith(imageRoot + path.sep) ? abs : null;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

// ===== News 分類 =====
router.get("/news-categories", async (req, res) => {
  const db = await getDb();
  const categories = await dbAll(db, "SELECT * FROM news_categories ORDER BY sort_order ASC, id DESC");
  res.render("admin/news-categories", {
    layout: "layouts/admin-layout",
    title: "管理：最新消息分類",
    active: "news",
    categories,
    saved: req.query.saved === "1",
  });
});

router.post("/news-categories", async (req, res) => {
  const db = await getDb();
  const now = new Date().toISOString();
  const name = (req.body.name ?? "").trim();
  if (!name) return res.redirect("/admin/news-categories");
  const baseSlug = slugify(name, { lower: true, strict: true }) || "category";
  const slug = await ensureUniqueNewsCategorySlug(db, baseSlug);
  const color = (req.body.color ?? "").trim() || null;
  const sort_order = Number(req.body.sort_order ?? 0) || 0;
  const is_active = req.body.is_active ? 1 : 0;

  await dbRun(
    db,
    `INSERT INTO news_categories (name, slug, color, sort_order, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [name, slug, color, sort_order, is_active, now, now]
  );
  res.redirect("/admin/news-categories?saved=1");
});

// ✅ 更新 News 分類
router.post("/news-categories/:id", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);
  const now = new Date().toISOString();

  const name = (req.body.name ?? "").trim();
  if (!name) return res.redirect("/admin/news-categories");

  const color = (req.body.color ?? "").trim() || null;
  const sort_order = Number(req.body.sort_order ?? 0) || 0;
  const is_active = req.body.is_active ? 1 : 0;

  // slug 需要唯一（更新時要排除自己）
  const baseSlug = slugify(name, { lower: true, strict: true }) || "category";
  const slug = await ensureUniqueNewsCategorySlug(db, baseSlug, id);

  await dbRun(
    db,
    `UPDATE news_categories
     SET name=?, slug=?, color=?, sort_order=?, is_active=?, updated_at=?
     WHERE id=?`,
    [name, slug, color, sort_order, is_active, now, id]
  );

  res.redirect("/admin/news-categories?saved=1");
});

// ✅ 刪除 News 分類（若已有 news_posts 使用 → 改成停用）
router.post("/news-categories/:id/delete", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const used = await dbGet(
    db,
    "SELECT 1 FROM news_posts WHERE category_id=? LIMIT 1",
    [id]
  );

  if (used) {
    await dbRun(
      db,
      "UPDATE news_categories SET is_active=0, updated_at=? WHERE id=?",
      [new Date().toISOString(), id]
    );
    return res.redirect("/admin/news-categories?saved=1");
  }

  await dbRun(db, "DELETE FROM news_categories WHERE id=?", [id]);
  res.redirect("/admin/news-categories?saved=1");
});

// ===== News 列表（20/頁分頁）=====
router.get("/news", async (req, res) => {
  const db = await getDb();

  const pageSize = 20;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const offset = (page - 1) * pageSize;

  const categories = await dbAll(
    db,
    "SELECT * FROM news_categories WHERE is_active=1 ORDER BY sort_order ASC"
  );

  // 總筆數
  const totalRow = await dbGet(db, "SELECT COUNT(*) AS total FROM news_posts");
  const total = Number(totalRow?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);

  // 當頁資料
  const posts = await dbAll(
    db,
    `SELECT p.*, c.name AS category_name, c.color AS category_color
     FROM news_posts p
     LEFT JOIN news_categories c ON c.id=p.category_id
     ORDER BY p.is_pinned DESC, p.sort_order ASC, p.published_at DESC, p.id DESC
     LIMIT ? OFFSET ?`,
    [pageSize, (safePage - 1) * pageSize]
  );

  res.render("admin/news-posts", {
    layout: "layouts/admin-layout",
    title: "管理：最新消息",
    active: "news",
    posts,
    categories,
    saved: req.query.saved === "1",
    pagination: {
      page: safePage,
      pageSize,
      total,
      totalPages,
    },
  });
});

// ===== 新增 News =====
router.get("/news/new", async (req, res) => {
  const db = await getDb();
  const categories = await dbAll(db, "SELECT * FROM news_categories WHERE is_active=1 ORDER BY sort_order ASC");
  res.render("admin/news-post-form", {
    layout: "layouts/admin-layout",
    title: "新增最新消息",
    active: "news",
    mode: "new",
    post: null,
    categories,
    blocks: [],
    saved: req.query.saved === "1",
    headExtra: `<link href="https://cdn.jsdelivr.net/npm/quill@1.3.7/dist/quill.snow.css" rel="stylesheet">`,
    scripts: `
      <script src="https://cdn.jsdelivr.net/npm/quill@1.3.7/dist/quill.min.js"></script>
      <script src="/js/admin-health-post.js"></script>
    `,
  });
});

// ===== 建立 News（含封面、tags）=====
router.post(
  "/news",
  upload.fields([{ name: "cover", maxCount: 1 }]),
  async (req, res) => {
    const db = await getDb();
    const now = new Date().toISOString();

    const title = (req.body.title ?? "").trim();
    if (!title) return res.redirect("/admin/news/new");

    const baseSlug = slugify((req.body.slug ?? "").trim() || title, { lower: true, strict: true });
    const slug = await ensureUniqueNewsSlug(db, baseSlug);

    const category_id = Number(req.body.category_id ?? "") || null;
    const excerpt = (req.body.excerpt ?? "").trim();
    const sort_order = Number(req.body.sort_order ?? 0) || 0;
    const is_published = req.body.is_published ? 1 : 0;
    const is_pinned = req.body.is_pinned ? 1 : 0;

    await shiftNewsPostSortOrders(db, sort_order);

    const r = await dbRun(
      db,
      `INSERT INTO news_posts
       (title, slug, category_id, excerpt, sort_order, is_published, is_pinned, published_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [title, slug, category_id, excerpt, sort_order, is_published, is_pinned, now, now, now]
    );

    const postId = r.lastID;

    // tags
    const tagNames = parseTagNames(req.body.tags);
    const tagIds = await upsertNewsTagsByNames(db, tagNames);
    await setNewsPostTags(db, postId, tagIds);

    // cover
    const coverFile = req.files?.cover?.[0];
    if (coverFile?.buffer) {
      const dir = path.join(process.cwd(), "public", "images", "news");
      fs.mkdirSync(dir, { recursive: true });
      const filename = `${postId}-${Date.now()}.jpg`;
      fs.writeFileSync(path.join(dir, filename), coverFile.buffer);
      await dbRun(db, "UPDATE news_posts SET cover_image_path=? WHERE id=?", [`/images/news/${filename}`, postId]);
    }

    res.redirect(`/admin/news/${postId}/edit?saved=1`);
  }
);

// ===== 編輯頁 =====
router.get("/news/:id/edit", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const post = await dbGet(db, "SELECT * FROM news_posts WHERE id=?", [id]);
  if (!post) return res.status(404).send("News not found");

  const tagRows = await dbAll(
    db,
    `SELECT t.name
     FROM news_post_tags pt
     JOIN news_tags t ON t.id=pt.tag_id
     WHERE pt.post_id=?`,
    [id]
  );
  post.tags_text = tagRows.map(r => r.name).join(", ");

  const categories = await dbAll(db, "SELECT * FROM news_categories WHERE is_active=1 ORDER BY sort_order ASC");
  const blocks = await dbAll(db, "SELECT * FROM news_post_blocks WHERE post_id=? ORDER BY sort_order ASC, id ASC", [id]);

  res.render("admin/news-post-form", {
    layout: "layouts/admin-layout",
    title: "編輯最新消息",
    active: "news",
    mode: "edit",
    post,
    categories,
    blocks,
    saved: req.query.saved === "1",
    headExtra: `<link href="https://cdn.jsdelivr.net/npm/quill@1.3.7/dist/quill.snow.css" rel="stylesheet">`,
    scripts: `
      <script src="https://cdn.jsdelivr.net/npm/quill@1.3.7/dist/quill.min.js"></script>
      <script src="/js/admin-health-post.js"></script>
    `,
  });
});

// ===== 更新 News =====
router.post(
  "/news/:id",
  upload.fields([{ name: "cover", maxCount: 1 }]),
  async (req, res) => {
    const db = await getDb();
    const id = Number(req.params.id);
    const now = new Date().toISOString();

    const title = (req.body.title ?? "").trim();
    let baseSlug = slugify((req.body.slug ?? "").trim() || title, { lower: true, strict: true });
    if (!baseSlug) baseSlug = `news-${id}`;          // ✅ 更新時固定用 id
    const slug = await ensureUniqueNewsSlug(db, baseSlug, id);

    const category_id = Number(req.body.category_id ?? "") || null;
    const excerpt = (req.body.excerpt ?? "").trim();
    const sort_order = Number(req.body.sort_order ?? 0) || 0;
    const is_published = req.body.is_published ? 1 : 0;
    const is_pinned = req.body.is_pinned ? 1 : 0;

    await dbRun(
      db,
      `UPDATE news_posts
       SET title=?, slug=?, category_id=?, excerpt=?, sort_order=?, is_published=?, is_pinned=?, updated_at=?
       WHERE id=?`,
      [title, slug, category_id, excerpt, sort_order, is_published, is_pinned, now, id]
    );

    const tagNames = parseTagNames(req.body.tags);
    const tagIds = await upsertNewsTagsByNames(db, tagNames);
    await setNewsPostTags(db, id, tagIds);

    const coverFile = req.files?.cover?.[0];
    if (coverFile?.buffer) {
      const dir = path.join(process.cwd(), "public", "images", "news");
      fs.mkdirSync(dir, { recursive: true });
      const filename = `${id}-${Date.now()}.jpg`;
      fs.writeFileSync(path.join(dir, filename), coverFile.buffer);
      await dbRun(db, "UPDATE news_posts SET cover_image_path=? WHERE id=?", [`/images/news/${filename}`, id]);
    }

    res.redirect(`/admin/news/${id}/edit?saved=1`);
  }
);

// ===== 刪除 News =====
router.post("/news/:id/delete", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  await dbRun(db, "DELETE FROM news_post_blocks WHERE post_id=?", [id]);
  await dbRun(db, "DELETE FROM news_posts WHERE id=?", [id]);

  res.redirect("/admin/news?saved=1");
});

// ===== News Blocks（新增 / 編輯）=====
router.post("/news/:id/blocks", upload.single("image"), async (req, res) => {
  const db = await getDb();
  const post_id = Number(req.params.id);
  const now = new Date().toISOString();

  const block_type = (req.body.block_type ?? "text").trim();
  const block_id = Number(req.body.block_id ?? 0) || null;

  let data = {};

  if (block_type === "text") {
    const html = String(req.body.html ?? "");
    const clean = sanitizeContentBlockHtml(html);
    data = { html: clean };
  } else if (block_type === "image") {
    const caption = (req.body.caption ?? "").trim();
    const alt = (req.body.alt ?? "").trim();
    const file = req.file;

    if (file?.buffer) {
      const dir = path.join(process.cwd(), "public", "images", "news", "blocks");
      fs.mkdirSync(dir, { recursive: true });
      const filename = `${post_id}-${Date.now()}.jpg`;
      fs.writeFileSync(path.join(dir, filename), file.buffer);
      data = { src: `/images/news/blocks/${filename}`, alt, caption };
    } else {
      data = { src: req.body.src ?? "", alt, caption };
    }

  } else if (block_type === "embed") {
    data = { url: (req.body.url ?? "").trim(), aspect: (req.body.aspect ?? "16:9").trim() };

  } else if (block_type === "video") {
    data = { embed_url: (req.body.embed_url ?? "").trim() };
  }

  if (block_id) {
    await dbRun(
      db,
      "UPDATE news_post_blocks SET data_json=?, updated_at=? WHERE id=? AND post_id=?",
      [JSON.stringify(data), now, block_id, post_id]
    );
    return res.redirect(`/admin/news/${post_id}/edit?saved=1`);
  }

  const row = await dbGet(db, "SELECT COALESCE(MAX(sort_order), -1) AS m FROM news_post_blocks WHERE post_id=?", [post_id]);
  const sort_order = (row?.m ?? -1) + 1;

  await dbRun(
    db,
    `INSERT INTO news_post_blocks
     (post_id, block_type, data_json, sort_order, is_hidden, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)`,
    [post_id, block_type, JSON.stringify(data), sort_order, now, now]
  );

  res.redirect(`/admin/news/${post_id}/edit?saved=1`);
});

// ===== 刪除 Block =====
router.post("/news/:id/blocks/:blockId/delete", async (req, res) => {
  const db = await getDb();
  await dbRun(db, "DELETE FROM news_post_blocks WHERE id=? AND post_id=?", [
    Number(req.params.blockId),
    Number(req.params.id),
  ]);
  res.redirect(`/admin/news/${req.params.id}/edit?saved=1`);
});

// ===== Block 移動 =====
router.post("/news/:id/blocks/:blockId/move", async (req, res) => {
  const db = await getDb();
  const post_id = Number(req.params.id);
  const blockId = Number(req.params.blockId);
  const dir = req.body.dir;

  const blocks = await dbAll(db, "SELECT id, sort_order FROM news_post_blocks WHERE post_id=? ORDER BY sort_order ASC", [post_id]);
  const idx = blocks.findIndex(b => b.id === blockId);
  const swap = dir === "up" ? idx - 1 : idx + 1;
  if (swap < 0 || swap >= blocks.length) return res.redirect(`/admin/news/${post_id}/edit`);

  const a = blocks[idx], b = blocks[swap];
  await dbRun(db, "UPDATE news_post_blocks SET sort_order=? WHERE id=?", [b.sort_order, a.id]);
  await dbRun(db, "UPDATE news_post_blocks SET sort_order=? WHERE id=?", [a.sort_order, b.id]);

  res.redirect(`/admin/news/${post_id}/edit`);
});


// =====================================================
// ===== 衛教專欄：分類管理 =====
// =====================================================

async function ensureUniqueSlug(db, baseSlug, excludeId = null) {
  let slug = baseSlug;
  let i = 2;

  while (true) {
    const row = await dbGet(
      db,
      `SELECT id FROM health_posts WHERE slug = ? ${excludeId ? "AND id <> ?" : ""} LIMIT 1`,
      excludeId ? [slug, excludeId] : [slug]
    );
    if (!row) return slug;
    slug = `${baseSlug}-${i++}`;
  }
}

async function ensureUniqueCategorySlug(db, baseSlug, excludeId = null) {
  let slug = baseSlug;
  let i = 2;

  while (true) {
    const row = await dbGet(
      db,
      `SELECT id FROM health_categories WHERE slug = ? ${excludeId ? "AND id <> ?" : ""} LIMIT 1`,
      excludeId ? [slug, excludeId] : [slug]
    );
    if (!row) return slug;
    slug = `${baseSlug}-${i++}`;
  }
}

async function ensureUniqueTagSlug(db, baseSlug, excludeId = null) {
  let slug = baseSlug;
  let i = 2;

  while (true) {
    const row = await dbGet(
      db,
      `SELECT id FROM health_tags WHERE slug=? ${excludeId ? "AND id <> ?" : ""} LIMIT 1`,
      excludeId ? [slug, excludeId] : [slug]
    );
    if (!row) return slug;
    slug = `${baseSlug}-${i++}`;
  }
}

// 把 "流感, 高血壓  糖尿病" → ["流感","高血壓","糖尿病"]
function parseTagNames(s = "") {
  return String(s)
    .split(/[,，\n]/g)
    .map(x => x.trim())
    .filter(Boolean)
    .slice(0, 20); // 避免一次塞爆
}

async function upsertTagsByNames(db, names) {
  const now = new Date().toISOString();
  const tagIds = [];

  for (const name of names) {
    // 已存在就取出
    const existing = await dbGet(db, "SELECT id FROM health_tags WHERE name=? LIMIT 1", [name]);
    if (existing?.id) {
      tagIds.push(existing.id);
      continue;
    }

    // 新增
    let baseSlug = slugify(name, { lower: true, strict: true }) || "tag";
    const slug = await ensureUniqueTagSlug(db, baseSlug);

    const r = await dbRun(
      db,
      `INSERT INTO health_tags (name, slug, sort_order, is_active, created_at, updated_at)
       VALUES (?, ?, 0, 1, ?, ?)`,
      [name, slug, now, now]
    );
    tagIds.push(r.lastID);
  }

  return tagIds;
}

async function setPostTags(db, postId, tagIds) {
  await dbRun(db, "DELETE FROM health_post_tags WHERE post_id=?", [postId]);
  for (const tid of tagIds) {
    await dbRun(db, "INSERT OR IGNORE INTO health_post_tags (post_id, tag_id) VALUES (?, ?)", [postId, tid]);
  }
}


async function shiftCategorySortOrders(db, desiredOrder, excludeId = null) {
  await dbRun(
    db,
    `UPDATE health_categories
     SET sort_order = sort_order + 1
     WHERE sort_order >= ?
       ${excludeId ? "AND id <> ?" : ""}`,
    excludeId ? [desiredOrder, excludeId] : [desiredOrder]
  );
}

router.get("/health-categories", async (req, res) => {
  const db = await getDb();
  const categories = await dbAll(db, "SELECT * FROM health_categories ORDER BY sort_order ASC, id DESC");
  res.render("admin/health-categories", {
    layout: "layouts/admin-layout",
    title: "管理：衛教分類",
    active: "health",
    categories,
    saved: req.query.saved === "1",
  });
});

router.post("/health-categories", async (req, res) => {
  const db = await getDb();
  const now = new Date().toISOString();
  const name = (req.body.name ?? "").trim();
  if (!name) return res.redirect("/admin/health-categories");

  const baseSlug = slugify(name, { lower: true, strict: true }) || "category";
  const slug = await ensureUniqueCategorySlug(db, baseSlug);
  const color = (req.body.color ?? "").trim() || null;

  const sort_order = Number(req.body.sort_order ?? 0) || 0;
  await shiftCategorySortOrders(db, sort_order);
  const is_active = req.body.is_active ? 1 : 0;

  await dbRun(
    db,
    `INSERT INTO health_categories (name, slug, color, sort_order, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [name, slug, color, sort_order, is_active, now, now]
  );
  res.redirect("/admin/health-categories?saved=1");
});

router.post("/health-categories/:id", async (req, res) => {

  const db = await getDb();
  const id = Number(req.params.id);

  const name = (req.body.name ?? "").trim();
  const sort_order = Number(req.body.sort_order ?? 0) || 0;
  const is_active = req.body.is_active ? 1 : 0;
  const now = new Date().toISOString();

  const baseSlug = slugify(name, { lower: true, strict: true }) || "category";
  const slug = await ensureUniqueCategorySlug(db, baseSlug, id);
  const color = (req.body.color ?? "").trim() || null;

  // 先查舊排序，做插入式移動，避免重複
  const existing = await dbGet(db, "SELECT sort_order FROM health_categories WHERE id=?", [id]);
  const oldOrder = existing?.sort_order ?? 0;

  if (sort_order !== oldOrder) {
    if (sort_order < oldOrder) {
      await dbRun(
        db,
        `UPDATE health_categories
         SET sort_order = sort_order + 1
         WHERE sort_order >= ? AND sort_order < ? AND id <> ?`,
        [sort_order, oldOrder, id]
      );
    } else {
      await dbRun(
        db,
        `UPDATE health_categories
         SET sort_order = sort_order - 1
         WHERE sort_order > ? AND sort_order <= ? AND id <> ?`,
        [oldOrder, sort_order, id]
      );
    }
  }

  await dbRun(
    db,
    `UPDATE health_categories
     SET name=?, slug=?, color=?, sort_order=?, is_active=?, updated_at=?
     WHERE id=?`,
    [name, slug, color, sort_order, is_active, now, id]
  );

  res.redirect("/admin/health-categories?saved=1");
});

router.post("/health-categories/:id/delete", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const used = await dbGet(
    db,
    "SELECT 1 FROM health_posts WHERE category_id=? LIMIT 1",
    [id]
  );

  if (used) {
    // 有文章使用 → 只停用
    await dbRun(
      db,
      "UPDATE health_categories SET is_active=0, updated_at=? WHERE id=?",
      [new Date().toISOString(), id]
    );
    return res.redirect("/admin/health-categories?saved=1");
  }

  await dbRun(db, "DELETE FROM health_categories WHERE id=?", [id]);
  res.redirect("/admin/health-categories?saved=1");
});

// ===== 衛教標籤管理 =====
router.get("/health-tags", async (req, res) => {
  const db = await getDb();
  const tags = await dbAll(
    db,
    `SELECT t.*,
            (SELECT COUNT(1)
             FROM health_post_tags pt
             JOIN health_posts p ON p.id=pt.post_id AND p.is_published=1
             WHERE pt.tag_id=t.id) AS post_count
     FROM health_tags t
     ORDER BY t.sort_order ASC, t.id DESC`
  );

  res.render("admin/health-tags", {
    layout: "layouts/admin-layout",
    title: "管理：衛教標籤",
    active: "health",
    tags,
    saved: req.query.saved === "1",
  });
});

router.post("/health-tags", async (req, res) => {
  const db = await getDb();
  const now = new Date().toISOString();
  const name = (req.body.name ?? "").trim();
  if (!name) return res.redirect("/admin/health-tags");

  const baseSlug = slugify(name, { lower: true, strict: true }) || "tag";
  const slug = await ensureUniqueTagSlug(db, baseSlug);

  const sort_order = Number(req.body.sort_order ?? 0) || 0;
  const is_active = req.body.is_active ? 1 : 0;

  await dbRun(
    db,
    `INSERT INTO health_tags (name, slug, sort_order, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [name, slug, sort_order, is_active, now, now]
  );

  res.redirect("/admin/health-tags?saved=1");
});

router.post("/health-tags/:id", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);
  const now = new Date().toISOString();

  const name = (req.body.name ?? "").trim();
  const baseSlug = slugify(name, { lower: true, strict: true }) || "tag";
  const slug = await ensureUniqueTagSlug(db, baseSlug, id);

  const sort_order = Number(req.body.sort_order ?? 0) || 0;
  const is_active = req.body.is_active ? 1 : 0;

  await dbRun(
    db,
    `UPDATE health_tags
     SET name=?, slug=?, sort_order=?, is_active=?, updated_at=?
     WHERE id=?`,
    [name, slug, sort_order, is_active, now, id]
  );

  res.redirect("/admin/health-tags?saved=1");
});

router.post("/health-tags/:id/delete", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const used = await dbGet(db, "SELECT 1 FROM health_post_tags WHERE tag_id=? LIMIT 1", [id]);
  if (used) {
    await dbRun(db, "UPDATE health_tags SET is_active=0, updated_at=? WHERE id=?", [new Date().toISOString(), id]);
    return res.redirect("/admin/health-tags?saved=1");
  }

  await dbRun(db, "DELETE FROM health_tags WHERE id=?", [id]);
  res.redirect("/admin/health-tags?saved=1");
});


// ===== 衛教專欄：文章列表（20/頁分頁）=====
router.get("/health-info", async (req, res) => {
  const db = await getDb();

  const pageSize = 20;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const info = await getClinicInfo();
  const healthInfoIntro = (info?.health_info_intro || "").trim();
  const categories = await dbAll(
    db,
    `SELECT *
     FROM health_categories
     WHERE is_active=1
     ORDER BY sort_order ASC, id DESC`
  );

  // 總筆數
  const totalRow = await dbGet(db, "SELECT COUNT(*) AS total FROM health_posts");
  const total = Number(totalRow?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);

  // 當頁資料
  const posts = await dbAll(
    db,
    `SELECT p.*,
            c.name AS category_name,
            c.color AS category_color
     FROM health_posts p
     LEFT JOIN health_categories c ON c.id = p.category_id
     ORDER BY p.sort_order ASC, p.updated_at DESC, p.id DESC
     LIMIT ? OFFSET ?`,
    [pageSize, (safePage - 1) * pageSize]
  );

  res.render("admin/health-posts", {
    layout: "layouts/admin-layout",
    title: "管理：衛教專欄",
    active: "health",
    posts,
    categories,
    healthInfoIntro,
    saved: req.query.saved === "1",
    pagination: {
      page: safePage,
      pageSize,
      total,
      totalPages,
    },
  });
});

// ===== 新增文章頁 =====

async function shiftPostSortOrders(db, desiredOrder, excludePostId = null) {
  // 把 sort_order >= desiredOrder 的文章全部 +1（排除自己）
  await dbRun(
    db,
    `UPDATE health_posts
     SET sort_order = sort_order + 1
     WHERE sort_order >= ?
       ${excludePostId ? "AND id <> ?" : ""}`,
    excludePostId ? [desiredOrder, excludePostId] : [desiredOrder]
  );
}

router.get("/health-info/new", async (req, res) => {
  const db = await getDb();
  const categories = await dbAll(db, "SELECT * FROM health_categories WHERE is_active=1 ORDER BY sort_order ASC");

  res.render("admin/health-post-form", {
    layout: "layouts/admin-layout",
    title: "新增衛教文章",
    active: "health",
    mode: "new",
    post: null,
    categories,
    blocks: [],
    saved: req.query.saved === "1",
    // 給 Quill 用（你在 admin-layout 已經有 headExtra/scripts slot :contentReference[oaicite:6]{index=6}）
    headExtra: `
      <link href="https://cdn.jsdelivr.net/npm/quill@1.3.7/dist/quill.snow.css" rel="stylesheet">
    `,
    scripts: `
      <script src="https://cdn.jsdelivr.net/npm/quill@1.3.7/dist/quill.min.js"></script>
      <script src="/js/admin-health-post.js"></script>
    `,
  });
});

// ===== Site Settings: 衛教資訊頁面介紹文字 =====
router.post("/site-settings/health-info-intro", async (req, res) => {
  const value = (req.body.value || "").trim();

  await updateClinicInfo({
    health_info_intro: value,
  });

  res.redirect("/admin/health-info?saved=1");
});


// ===== 建立文章（含封面圖）=====
router.post("/health-info",
  upload.fields([{ name: "cover", maxCount: 1 }]),
  async (req, res) => {
    const db = await getDb();
    const now = new Date().toISOString();

    const title = (req.body.title ?? "").trim();
    if (!title) return res.redirect("/admin/health-info/new");

    const baseSlug = (req.body.slug ?? "").trim()
      ? slugify(req.body.slug.trim(), { lower: true, strict: true })
      : slugify(title, { lower: true, strict: true });

    const slug = await ensureUniqueSlug(db, baseSlug);

    const category_id = Number(req.body.category_id ?? "") || null;
    const author = (req.body.author ?? "").trim();
    const excerpt = (req.body.excerpt ?? "").trim();
    const sort_order = Number(req.body.sort_order ?? 0) || 0;
    await shiftPostSortOrders(db, sort_order);
    const is_published = req.body.is_published ? 1 : 0;

    const is_external_link = req.body.is_external_link ? 1 : 0;
    const external_url = normalizeExternalUrl(req.body.external_url);

    if (is_external_link === 1) {
      if (!external_url) {
        return res.status(400).send("已啟用外部連結，但未填寫網址");
      }
      if (!isValidExternalUrl(external_url)) {
        return res.status(400).send("外部連結格式錯誤，請以 http:// 或 https:// 開頭");
      }
    }

    // 先插入文章拿到 id
    const r = await dbRun(
      db,
      `INSERT INTO health_posts
       (title, slug, category_id, author, excerpt, sort_order, is_published, created_at, updated_at, is_external_link, external_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [title, slug, category_id, author, excerpt, sort_order, is_published, now, now, is_external_link, is_external_link ? external_url : null]
    );

    const postId = r.lastID;
    // ===== ⭐ 新增：處理 tags =====
    const tagNames = parseTagNames(req.body.tags);
    const tagIds = await upsertTagsByNames(db, tagNames);
    await setPostTags(db, postId, tagIds);
    // ===== ⭐ tags end =====

    // 封面圖儲存（跟你 info 那段類似 :contentReference[oaicite:7]{index=7}）
    const coverFile = (req.files?.cover?.[0]) || null;
    if (coverFile?.buffer) {
      const dir = path.join(process.cwd(), "public", "images", "health");
      fs.mkdirSync(dir, { recursive: true });
      const filename = `${postId}-${Date.now()}.jpg`;
      fs.writeFileSync(path.join(dir, filename), coverFile.buffer);
      await dbRun(db, `UPDATE health_posts SET cover_image_path=? WHERE id=?`, [`/images/health/${filename}`, postId]);
    }

    res.redirect(`/admin/health-info/${postId}/edit?saved=1`);
  }
);

// ===== 編輯文章（含 blocks）=====
router.get("/health-info/:id/edit", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const post = await dbGet(
    db,
    "SELECT * FROM health_posts WHERE id=?",
    [id]
  );
  if (!post) return res.status(404).send("Post not found");
  
  // ===== ⭐【就在這裡】抓該文章的 tags，組成 tags_text =====
  const tagRows = await dbAll(
    db,
    `SELECT t.name
     FROM health_post_tags pt
     JOIN health_tags t ON t.id = pt.tag_id
     WHERE pt.post_id = ?
     ORDER BY t.name ASC`,
    [id]
  );
  
  // 變成後台表單可用的字串（"流感, 疫苗"）
  post.tags_text = tagRows.map(r => r.name).join(", ");
  // ===== ⭐ tags end =====

  const categories = await dbAll(db, "SELECT * FROM health_categories WHERE is_active=1 ORDER BY sort_order ASC");
  const blocks = await dbAll(db, "SELECT * FROM health_post_blocks WHERE post_id=? ORDER BY sort_order ASC, id ASC", [id]);

  res.render("admin/health-post-form", {
    layout: "layouts/admin-layout",
    title: "編輯衛教文章",
    active: "health",
    mode: "edit",
    post,
    categories,
    blocks,
    saved: req.query.saved === "1",
    headExtra: `
      <link href="https://cdn.jsdelivr.net/npm/quill@1.3.7/dist/quill.snow.css" rel="stylesheet">
    `,
    scripts: `
      <script src="https://cdn.jsdelivr.net/npm/quill@1.3.7/dist/quill.min.js"></script>
      <script src="/js/admin-health-post.js"></script>
    `,
  });
});

// ===== 更新文章（基本欄位 + 封面）=====
router.post("/health-info/:id",
  upload.fields([{ name: "cover", maxCount: 1 }]),
  async (req, res) => {
    const db = await getDb();
    const id = Number(req.params.id);
    const now = new Date().toISOString();

    const title = (req.body.title ?? "").trim();
    const baseSlug = slugify((req.body.slug ?? "").trim() || title, { lower: true, strict: true });
    const slug = await ensureUniqueSlug(db, baseSlug, id);
    const category_id = Number(req.body.category_id ?? "") || null;
    const author = (req.body.author ?? "").trim();
    const excerpt = (req.body.excerpt ?? "").trim();
    const sort_order = Number(req.body.sort_order ?? 0) || 0;
    const is_published = req.body.is_published ? 1 : 0;

    const is_external_link = req.body.is_external_link ? 1 : 0;
    const external_url = normalizeExternalUrl(req.body.external_url);

    if (is_external_link === 1) {
      if (!external_url) {
        return res.status(400).send("已啟用外部連結，但未填寫網址");
      }
      if (!isValidExternalUrl(external_url)) {
        return res.status(400).send("外部連結格式錯誤，請以 http:// 或 https:// 開頭");
      }
    }

    const existing = await dbGet(db, "SELECT sort_order FROM health_posts WHERE id=?", [id]);
    const oldOrder = existing?.sort_order ?? 0;

    if (sort_order !== oldOrder) {
      if (sort_order < oldOrder) {
        // 往前插
        await dbRun(
          db,
          `UPDATE health_posts
           SET sort_order = sort_order + 1
           WHERE sort_order >= ? AND sort_order < ? AND id <> ?`,
          [sort_order, oldOrder, id]
        );
      } else {
        // 往後移
        await dbRun(
          db,
          `UPDATE health_posts
           SET sort_order = sort_order - 1
           WHERE sort_order > ? AND sort_order <= ? AND id <> ?`,
          [oldOrder, sort_order, id]
        );
      }
    }

    // 最後再更新自己
    await dbRun(
      db,
      `UPDATE health_posts SET sort_order=? WHERE id=?`,
      [sort_order, id]
    );

    await dbRun(
      db,
      `UPDATE health_posts
       SET title=?, slug=?, category_id=?, author=?, excerpt=?, sort_order=?, is_published=?, is_external_link=?, external_url=?,updated_at=?
       WHERE id=?`,
      [title, slug, category_id, author, excerpt, sort_order, is_published, is_external_link, is_external_link ? external_url : null, now, id]
    );

    // ===== ⭐ 更新：處理 tags（你新增文章有做，但更新文章沒做）=====
    const tagNames = parseTagNames(req.body.tags);
    const tagIds = await upsertTagsByNames(db, tagNames);
    await setPostTags(db, id, tagIds);
    // ===== ⭐ tags end =====

    const coverFile = (req.files?.cover?.[0]) || null;
    if (coverFile?.buffer) {
      const dir = path.join(process.cwd(), "public", "images", "health");
      fs.mkdirSync(dir, { recursive: true });
      const filename = `${id}-${Date.now()}.jpg`;
      fs.writeFileSync(path.join(dir, filename), coverFile.buffer);
      await dbRun(db, `UPDATE health_posts SET cover_image_path=? WHERE id=?`, [`/images/health/${filename}`, id]);
    }

    res.redirect(`/admin/health-info/${id}/edit?saved=1`);
  }
);

// ===== 刪除文章（連 blocks 一起刪）=====
function normalizeExternalUrl(raw) {
  return String(raw ?? "").trim();
}

function isValidExternalUrl(url) {
  return /^https?:\/\/.+/i.test(url);
}

router.post("/health-info/:id/delete", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  await dbRun(db, "DELETE FROM health_post_blocks WHERE post_id=?", [id]);
  await dbRun(db, "DELETE FROM health_posts WHERE id=?", [id]);

  res.redirect("/admin/health-info?saved=1");
});

// ===== 新增 block =====
router.post("/health-info/:id/blocks", upload.single("image"), async (req, res) => {
  const db = await getDb();
  const post_id = Number(req.params.id);
  const now = new Date().toISOString();

  const block_type = (req.body.block_type ?? "text").trim(); // text/image/embed/video...
  const block_id = Number(req.body.block_id ?? 0) || null;

  let data = {};

  if (block_type === "text") {
    // 後端白名單清洗，避免 XSS
    const html = String(req.body.html ?? "");
    const clean = sanitizeContentBlockHtml(html);
    data = { html: clean };
    } else if (block_type === "image") {
      const caption = (req.body.caption ?? "").trim();
      const alt = (req.body.alt ?? "").trim();
    
      // 允許：新增時一定要有檔案；編輯時可不換檔（只改 caption/alt）
      const file = req.file || null;
    
      // 如果有上傳檔案，就存到 public/images/health/blocks
      if (file?.buffer) {
        const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
        if (!allowed.has(file.mimetype)) {
          return res.redirect(`/admin/health-info/${post_id}/edit?err=bad_image_type`);
        }
      
        const ext =
          file.mimetype === "image/png" ? ".png" :
          file.mimetype === "image/webp" ? ".webp" :
          file.mimetype === "image/gif" ? ".gif" :
          ".jpg";
      
        const dir = path.join(process.cwd(), "public", "images", "health", "blocks");
        fs.mkdirSync(dir, { recursive: true });
      
        const filename = `${post_id}-${Date.now()}${ext}`;
        fs.writeFileSync(path.join(dir, filename), file.buffer);
      
        data = {
          src: `/images/health/blocks/${filename}`,
          alt,
          caption,
        };
      } else {
        // 沒有檔案：只允許在「編輯 block」時更新文字資訊
        data = {
          src: (req.body.src ?? "").trim(), // 讓編輯時可帶回原本 src（前端可不提供也行）
          alt,
          caption,
        };
      }
    
    } else if (block_type === "embed") {
      data = { url: (req.body.url ?? "").trim(), aspect: (req.body.aspect ?? "16:9").trim() };
    } else {
      data = { raw: req.body.raw ?? "" };
    }

  if (block_id) {
    await dbRun(
      db,
      `UPDATE health_post_blocks
       SET data_json=?, updated_at=?
       WHERE id=? AND post_id=?`,
      [JSON.stringify(data), now, block_id, post_id]
    );
    return res.redirect(`/admin/health-info/${post_id}/edit?saved=1`);
  }

  // sort_order = 目前最大+1
  const row = await dbGet(db, "SELECT COALESCE(MAX(sort_order), -1) AS m FROM health_post_blocks WHERE post_id=?", [post_id]);
  const sort_order = (row?.m ?? -1) + 1;

  await dbRun(
    db,
    `INSERT INTO health_post_blocks (post_id, block_type, data_json, sort_order, is_hidden, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)`,
    [post_id, block_type, JSON.stringify(data), sort_order, now, now]
  );

  res.redirect(`/admin/health-info/${post_id}/edit?saved=1`);
});

// ===== 刪除 block =====
router.post("/health-info/:id/blocks/:blockId/delete", async (req, res) => {
  const db = await getDb();
  const post_id = Number(req.params.id);
  const blockId = Number(req.params.blockId);

  await dbRun(db, "DELETE FROM health_post_blocks WHERE id=? AND post_id=?", [blockId, post_id]);
  res.redirect(`/admin/health-info/${post_id}/edit?saved=1`);
});

// ===== block 上移 / 下移 =====
router.post("/health-info/:id/blocks/:blockId/move", async (req, res) => {
  const db = await getDb();
  const post_id = Number(req.params.id);
  const blockId = Number(req.params.blockId);
  const dir = (req.body.dir ?? "up").trim(); // up / down

  const blocks = await dbAll(db, "SELECT id, sort_order FROM health_post_blocks WHERE post_id=? ORDER BY sort_order ASC, id ASC", [post_id]);
  const idx = blocks.findIndex(b => b.id === blockId);
  if (idx === -1) return res.redirect(`/admin/health-info/${post_id}/edit`);

  const swapWith = dir === "up" ? idx - 1 : idx + 1;
  if (swapWith < 0 || swapWith >= blocks.length) return res.redirect(`/admin/health-info/${post_id}/edit`);

  const a = blocks[idx];
  const b = blocks[swapWith];

  // 交換 sort_order
  await dbRun(db, "UPDATE health_post_blocks SET sort_order=? WHERE id=?", [b.sort_order, a.id]);
  await dbRun(db, "UPDATE health_post_blocks SET sort_order=? WHERE id=?", [a.sort_order, b.id]);

  res.redirect(`/admin/health-info/${post_id}/edit`);
});

router.get("/qas", async (req, res) => {
  const db = await getDb();

  const pageSize = 20;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);

  // 總筆數
  const totalRow = await dbGet(db, "SELECT COUNT(*) AS total FROM qas");
  const total = Number(totalRow?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);

  // 當頁資料
  const qas = await dbAll(
    db,
    `SELECT *
     FROM qas
     ORDER BY sort_order ASC, updated_at DESC, id DESC
     LIMIT ? OFFSET ?`,
    [pageSize, (safePage - 1) * pageSize]
  );

  res.render("admin/qas", {
    layout: "layouts/admin-layout",
    title: "管理：Q&A",
    active: "qas",
    qas,
    pagination: {
      page: safePage,
      pageSize,
      total,
      totalPages,
    },
    saved: req.query.saved === "1",
  });
});
// 新增 Q&A 頁
router.get("/qas/new", (req, res) => {
  res.render("admin/qas-form", {
    layout: "layouts/admin-layout",
    title: "新增 Q&A",
    active: "qas",
    mode: "new",
    qa: null,
  });
});

async function dbGet(db, sql, params = []) {
  if (typeof db.get === "function" && db.get.length >= 2) {
    return await new Promise((resolve, reject) => {
      const cb = (err, row) => (err ? reject(err) : resolve(row));
      try {
        if (db.get.length >= 3) db.get(sql, params, cb);
        else db.get(sql, cb);
      } catch (e) { reject(e); }
    });
  }
  return await db.get(sql, params);
}

async function dbAll(db, sql, params = []) {
  if (typeof db.all === "function" && db.all.length >= 2) {
    return await new Promise((resolve, reject) => {
      const cb = (err, rows) => (err ? reject(err) : resolve(rows));
      try {
        if (db.all.length >= 3) db.all(sql, params, cb);
        else db.all(sql, cb);
      } catch (e) { reject(e); }
    });
  }
  return await db.all(sql, params);
}

async function dbRun(db, sql, params = []) {
  if (typeof db.run === "function" && db.run.length >= 2) {
    return await new Promise((resolve, reject) => {
      const cb = function (err) {
        if (err) return reject(err);
        resolve(this); // sqlite3: this.lastID / this.changes
      };
      try {
        if (db.run.length >= 3) db.run(sql, params, cb);
        else db.run(sql, cb);
      } catch (e) { reject(e); }
    });
  }
  return await db.run(sql, params);
}


// ---- QAS sanitize helpers ----
function sanitizeRich(html) {
  return sanitizeHtml(html || "", {
    allowedTags: [
      "p","br","strong","b","em","i","u","s",
      "h1","h2","h3","blockquote","pre","code",
      "ul","ol","li","a","span"
    ],
    allowedAttributes: {
      a: ["href", "target", "rel"],
      "*": ["class"],
    },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => {
        const href = attribs.href || "";
        const target = attribs.target || "_blank";
        return {
          tagName,
          attribs: {
            ...attribs,
            href,
            target,
            rel: "noopener noreferrer",
          },
        };
      },
    },
  });
}

function sanitizeQaContent(raw) {
  let obj = {};
  try { obj = typeof raw === "string" ? JSON.parse(raw) : (raw || {}); } catch { obj = {}; }

  const walk = (node) => {
    if (!node) return node;
    if (Array.isArray(node)) return node.map(walk);
    if (typeof node === "object") {
      const out = {};
      for (const [k, v] of Object.entries(node)) {
        if (typeof v === "string" && (k.endsWith("_html") || k === "html" || k === "footer_html")) {
          out[k] = sanitizeRich(v);
        } else {
          out[k] = walk(v);
        }
      }
      return out;
    }
    return node;
  };

  obj = walk(obj);

  // normalize known string fields that should stay plain text
  if (obj.mediaKey) obj.mediaKey = String(obj.mediaKey).trim();
  return JSON.stringify(obj);
}

router.post("/qas", async (req, res) => {
  const db = await getDb();

  const now = new Date().toISOString();
  const title = (req.body.title ?? "").trim();
  const category = (req.body.category ?? "").trim();
  const layout_type = (req.body.layout_type ?? "simple").trim();
  const content = sanitizeQaContent(req.body.content ?? "{}");
  const sort_order = Number(req.body.sort_order ?? 0) || 0;
  const is_published = req.body.is_published ? 1 : 0;

  const r = await dbRun(
    db,
    `INSERT INTO qas (category, title, layout_type, content, sort_order, is_published, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [category, title, layout_type, content, sort_order, is_published, now]
  );

  // 儲存後停留在同一筆編輯頁（並顯示已儲存提示）
  res.redirect(`/admin/qas/${r.lastID}/edit?saved=1#top`);
});

router.get("/qas/:id/edit", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const qa = await dbGet(db, "SELECT * FROM qas WHERE id = ?", [id]);
  if (!qa) return res.status(404).send("Q&A not found");

  res.render("admin/qas-form", {
    layout: "layouts/admin-layout",
    title: "編輯 Q&A",
    active: "qas",
    mode: "edit",
    qa,
    saved: req.query.saved === "1",
  });
});

router.post("/qas/:id", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const now = new Date().toISOString();
  const title = (req.body.title ?? "").trim();
  const category = (req.body.category ?? "").trim();
  const layout_type = (req.body.layout_type ?? "simple").trim();
  const content = sanitizeQaContent(req.body.content ?? "{}");
  const sort_order = Number(req.body.sort_order ?? 0) || 0;
  const is_published = req.body.is_published ? 1 : 0;

  await dbRun(
    db,
    `UPDATE qas
     SET category=?, title=?, layout_type=?, content=?, sort_order=?, is_published=?, updated_at=?
     WHERE id=?`,
    [category, title, layout_type, content, sort_order, is_published, now, id]
  );

  res.redirect(`/admin/qas/${id}/edit?saved=1#top`);
});

router.post("/qas/:id/delete", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  await dbRun(db, "DELETE FROM qas WHERE id = ?", [id]);
  res.redirect("/admin/qas?saved=1");
});

router.post("/qas/:id/toggle", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  await dbRun(
    db,
    `UPDATE qas
     SET is_published = CASE WHEN is_published=1 THEN 0 ELSE 1 END,
         updated_at = ?
     WHERE id = ?`,
    [new Date().toISOString(), id]
  );

  res.redirect("/admin/qas");
});


// ===============================
// Admin: Clinic Time (Schedule)
// ===============================

// 門診時間主編輯頁
router.get("/clinic-time", async (req, res, next) => {
  try {
    const weeks = await listScheduleWeeks();
    const info = await getClinicInfo();
    let week = await getActiveScheduleWeek();

    // 若還沒有任何週：給一個預設（本週一）
    if (!week) {
      const now = new Date();
      const day = now.getDay(); // 0 Sun ... 6 Sat
      const diffToMon = (day + 6) % 7; // Mon=0
      const mon = new Date(now);
      mon.setDate(now.getDate() - diffToMon);
      const startDate = mon.toISOString().slice(0, 10);

      const newWeekId = await createScheduleWeek(startDate);
      week = await getScheduleWeekById(newWeekId);
      // 重新拉 weeks
      weeks.splice(0, weeks.length, ...(await listScheduleWeeks()));
    }

    const slots = await getScheduleSlots(week.id);
    const items = await listScheduleItems({ includeInactive: false });
    const grid = await getScheduleGrid(week.id);

    // end_date = start_date + 6
    const sd = new Date(week.start_date + "T00:00:00");
    const ed = new Date(sd);
    ed.setDate(sd.getDate() + 6);
    const notes = await listClinicTimeNotes();

    res.render("admin/clinic-time", {
      layout: "layouts/admin-layout",
      title: "門診時間",
      active: "clinic_time",
      weeks,
      week,
      startDate: week.start_date,
      endDate: ed.toISOString().slice(0, 10),
      slots,
      items,
      grid,
      notes,
      show_live_progress: info?.show_live_progress ?? 1,
    });
  } catch (err) {
    next(err);
  }
});

// 建立新的一週（可選擇複製上一週）
router.post("/clinic-time/weeks", async (req, res, next) => {
  try {
    const { start_date, copy_from_week_id } = req.body;

    const copyFrom = copy_from_week_id ? Number(copy_from_week_id) : null;
    await createScheduleWeek(start_date, { copyFromWeekId: copyFrom });

    // 新建後直接設為 active（createScheduleWeek 已 is_active=1，保險起見）
    const week = await getActiveScheduleWeek();
    await setActiveScheduleWeek(week.id);

    res.redirect("/admin/clinic-time");
  } catch (err) {
    next(err);
  }
});

router.post("/clinic-time/weeks/:id/delete", async (req, res, next) => {
  try {
    const weekId = Number(req.params.id);
    await deleteScheduleWeek(weekId);
    res.redirect("/admin/clinic-time");
  } catch (err) {
    // 你也可以改成 flash message，先簡單回錯誤
    res.status(400).send(err.message || "Delete failed");
  }
});

// 切換 active week
router.post("/clinic-time/active", async (req, res, next) => {
  try {
    const { week_id } = req.body;
    await setActiveScheduleWeek(Number(week_id));
    res.redirect("/admin/clinic-time");
  } catch (err) {
    next(err);
  }
});

// 更新：時段（早午晚起訖）＋ 21格內容（用下拉選）
router.post("/clinic-time/save", async (req, res, next) => {
  try {
    const week = await getActiveScheduleWeek();
    if (!week) return res.redirect("/admin/clinic-time");

    const rawShowLiveProgress = req.body.show_live_progress;
    const showLiveProgress =
      Array.isArray(rawShowLiveProgress)
        ? rawShowLiveProgress.includes("1")
        : rawShowLiveProgress === "1";

    await updateClinicInfo({
      show_live_progress: showLiveProgress ? 1 : 0,
    });

    // slots
    const slots = [
      {
        slot_key: "morning",
        label: req.body.slot_label_morning || "早診",
        start_time: req.body.slot_start_morning,
        end_time: req.body.slot_end_morning,
        sort_order: 1,
      },
      {
        slot_key: "afternoon",
        label: req.body.slot_label_afternoon || "午診",
        start_time: req.body.slot_start_afternoon,
        end_time: req.body.slot_end_afternoon,
        sort_order: 2,
      },
      {
        slot_key: "evening",
        label: req.body.slot_label_evening || "晚診",
        start_time: req.body.slot_start_evening,
        end_time: req.body.slot_end_evening,
        sort_order: 3,
      },
    ];
    await upsertScheduleSlots(week.id, slots);

    // cells
    const slotKeys = ["morning", "afternoon", "evening"];
    const cells = [];
    for (const slot of slotKeys) {
      for (let dow = 1; dow <= 7; dow++) {
        const key = `cell_${slot}_${dow}`;
        const noteKey = `note_${slot}_${dow}`;

        const raw = req.body[key];
        const item_id = raw ? Number(raw) : null;
        const override_note = (req.body[noteKey] || "").trim() || null;

        cells.push({ slot_key: slot, dow, item_id, override_note });
      }
    }
    await upsertScheduleCells(week.id, cells);

    res.redirect("/admin/clinic-time");
  } catch (err) {
    next(err);
  }
});

router.post("/clinic-time/notes", async (req, res, next) => {
  try {
    const { text, is_important, sort_order } = req.body;
    const t = (text || "").trim();
    if (!t) return res.redirect("/admin/clinic-time");

    await createClinicTimeNote({
      text: t,
      is_important: is_important ? 1 : 0,
      sort_order: Number(sort_order || 0),
    });

    res.redirect("/admin/clinic-time");
  } catch (err) {
    next(err);
  }
});

router.post("/clinic-time/notes/:id/update", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { text, is_important, sort_order } = req.body;

    await updateClinicTimeNote(id, {
      text: (text || "").trim(),
      is_important: is_important ? 1 : 0,
      sort_order: Number(sort_order || 0),
    });

    res.redirect("/admin/clinic-time");
  } catch (err) {
    next(err);
  }
});

router.post("/clinic-time/notes/:id/delete", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    await deleteClinicTimeNote(id);
    res.redirect("/admin/clinic-time");
  } catch (err) {
    next(err);
  }
});

// ===============================
// Admin: Schedule Items (可選內容管理)
// ===============================

// Only existing team members can be assigned to a doctor schedule item.
async function scheduleTeamMemberId(kind, rawId) {
  if (kind !== "doctor" || rawId == null || rawId === "") return null;
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id < 1 || !(await getTeamMember(id))) {
    throw new Error("無效的醫療團隊成員");
  }
  return id;
}

router.get("/clinic-time/items", async (req, res, next) => {
  try {
    const items = await listScheduleItems({ includeInactive: true });
    const teamMembers = await listTeamMembers();
    res.render("admin/clinic-time-items", {
      layout: "layouts/admin-layout",
      title: "門診內容選項",
      active: "clinic_time",
      items,
      teamMembers,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/clinic-time/items", async (req, res, next) => {
  try {
    const { name, note, kind, style, sort_order, team_member_id } = req.body;
    await createScheduleItem({
      team_member_id: await scheduleTeamMemberId(kind, team_member_id),
      name: (name || "").trim(),
      note: (note || "").trim() || null,
      kind: kind || "service",
      style: style || "normal",
      sort_order: Number(sort_order || 0),
    });
    res.redirect("/admin/clinic-time/items");
  } catch (err) {
    next(err);
  }
});

router.post("/clinic-time/items/:id/update", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { name, note, kind, style, sort_order, is_active, team_member_id } = req.body;

    await updateScheduleItem(id, {
      team_member_id: await scheduleTeamMemberId(kind, team_member_id),
      name: (name || "").trim(),
      note: (note || "").trim() || null,
      kind,
      style,
      sort_order: Number(sort_order || 0),
      is_active: is_active ? 1 : 0,
    });

    res.redirect("/admin/clinic-time/items");
  } catch (err) {
    next(err);
  }
});

router.get("/clinic-time/announcement", async (req, res, next) => {
  try {
    const db = await getDb();

    const weeks = await listScheduleWeeks();
    if (!weeks.length) return res.redirect("/admin/clinic-time");

    // 允許用 query 指定要編輯哪一週；沒給就用 active 週
    const activeWeek = await getActiveScheduleWeek();
    const weekId = Number(req.query.week_id) || activeWeek?.id || weeks[0].id;
    const week = await getScheduleWeekById(weekId);

    // 找/建 announcement（一週一筆）
    let ann = await dbGet(db, `SELECT * FROM clinic_week_announcements WHERE week_id=?`, [weekId]);
    if (!ann) {
      const now = new Date().toISOString();
      const r = await dbRun(
        db,
        `INSERT INTO clinic_week_announcements(week_id, title, is_published, created_at, updated_at)
         VALUES(?, ?, 1, ?, ?)`,
        [weekId, "本週門診異動公告", now, now]
      );
      ann = await dbGet(db, `SELECT * FROM clinic_week_announcements WHERE id=?`, [r.lastID]);
    }

    const images = await dbAll(
      db,
      `SELECT * FROM clinic_week_announcement_images
       WHERE announcement_id=?
       ORDER BY sort_order ASC, id ASC`,
      [ann.id]
    );

    res.render("admin/clinic-time-announcement", {
      layout: "layouts/admin-layout",
      title: "管理：異動公告",
      active: "clinic_time_announcement",
      weeks,
      week,
      ann,
      images,
      saved: req.query.saved === "1",
    });
  } catch (err) {
    next(err);
  }
});

router.post("/clinic-time/announcement/save", async (req, res, next) => {
  try {
    const db = await getDb();
    const { week_id, title } = req.body;
    const weekId = Number(week_id);
    const now = new Date().toISOString();
    const is_published = req.body.is_published ? 1 : 0;

    // 確保存在
    let ann = await dbGet(db, `SELECT * FROM clinic_week_announcements WHERE week_id=?`, [weekId]);
    if (!ann) {
      const r = await dbRun(
        db,
        `INSERT INTO clinic_week_announcements(week_id, title, is_published, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?)`,
        [weekId, (title || "").trim() || "本週門診異動公告", is_published, now, now]
      );
      ann = await dbGet(db, `SELECT * FROM clinic_week_announcements WHERE id=?`, [r.lastID]);
    } else {
      await dbRun(
        db,
        `UPDATE clinic_week_announcements
         SET title=?, is_published=?, updated_at=?
         WHERE id=?`,
        [(title || "").trim() || "本週門診異動公告", is_published, now, ann.id]
      );
    }

    res.redirect(`/admin/clinic-time/announcement?week_id=${weekId}&saved=1`);
  } catch (err) {
    next(err);
  }
});

router.post("/clinic-time/announcement/upload",
  upload.array("images", 10),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const weekId = Number(req.body.week_id);
      const now = new Date().toISOString();

      let ann = await dbGet(db, `SELECT * FROM clinic_week_announcements WHERE week_id=?`, [weekId]);
      if (!ann) {
        const r = await dbRun(
          db,
          `INSERT INTO clinic_week_announcements(week_id, title, is_published, created_at, updated_at)
           VALUES(?, ?, 1, ?, ?)`,
          [weekId, "本週門診異動公告", now, now]
        );
        ann = await dbGet(db, `SELECT * FROM clinic_week_announcements WHERE id=?`, [r.lastID]);
      }

      const files = req.files || [];
      if (!files.length) return res.redirect(`/admin/clinic-time/announcement?week_id=${weekId}`);

      const dir = path.join(process.cwd(), "public", "images", "clinic-time-announcements", String(ann.id));
      ensureDir(dir);

      let baseSort = 0;
      const maxRow = await dbGet(
        db,
        `SELECT MAX(sort_order) AS m FROM clinic_week_announcement_images WHERE announcement_id=?`,
        [ann.id]
      );
      baseSort = Number(maxRow?.m || 0);

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (!f?.buffer) continue;

        const filename = `${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`;
        const abs = path.join(dir, filename);
        fs.writeFileSync(abs, f.buffer);

        const publicPath = `/images/clinic-time-announcements/${ann.id}/${filename}`;

        await dbRun(
          db,
          `INSERT INTO clinic_week_announcement_images(announcement_id, image_path, sort_order, created_at)
           VALUES(?, ?, ?, datetime('now'))`,
          [ann.id, publicPath, baseSort + (i + 1)]
        );
      }

      res.redirect(`/admin/clinic-time/announcement?week_id=${weekId}&saved=1`);
    } catch (err) {
      next(err);
    }
  }
);

router.post("/clinic-time/announcement/images/:id/delete", async (req, res, next) => {
  try {
    const db = await getDb();
    const imgId = Number(req.params.id);
    const weekId = Number(req.body.week_id);

    const row = await dbGet(
      db,
      `SELECT i.*, a.id AS announcement_id, a.week_id
       FROM clinic_week_announcement_images i
       JOIN clinic_week_announcements a ON a.id=i.announcement_id
       WHERE i.id=?`,
      [imgId]
    );

    await dbRun(db, `DELETE FROM clinic_week_announcement_images WHERE id=?`, [imgId]);

    if (row?.image_path) {
      const remaining = await dbGet(
        db,
        `SELECT COUNT(*) AS cnt FROM clinic_week_announcement_images WHERE image_path=?`,
        [row.image_path]
      );
      const abs = resolveClinicTimeAnnouncementImagePath(row.image_path);
      if (abs && Number(remaining?.cnt || 0) === 0) {
        safeUnlink(abs);
      }
    }

    res.redirect(`/admin/clinic-time/announcement?week_id=${weekId || row?.week_id || ""}&saved=1`);
  } catch (err) {
    next(err);
  }
});


// =====================================================
// ================== 診療項目 Services =================
// =====================================================

// ===== helpers（services 專用）=====
async function ensureUniqueServiceSlug(db, baseSlug, excludeId = null) {
  let slug = baseSlug;
  let i = 2;
  while (true) {
    const row = await dbGet(
      db,
      `SELECT id FROM services WHERE slug=? ${excludeId ? "AND id<>?" : ""} LIMIT 1`,
      excludeId ? [slug, excludeId] : [slug]
    );
    if (!row) return slug;
    slug = `${baseSlug}-${i++}`;
  }
}

function isSafeServicesImagePath(src) {
  // 只允許刪 public/images/services/... 底下的檔
  if (!src) return false;
  // src 可能是 "/images/services/blocks/xxx.jpg" 或 "images/services/blocks/xxx.jpg"
  const s = src.startsWith("/") ? src.slice(1) : src;
  return s.startsWith("images/services/");
}

function toDiskPathFromPublicSrc(src) {
  const s = src.startsWith("/") ? src.slice(1) : src;
  return path.join(process.cwd(), "public", s);
}

async function deleteServiceImageIfUnused(db, src) {
  if (!isSafeServicesImagePath(src)) return;

  // ✅ 安全檢查：如果其他 block 仍引用同一張圖，就不刪檔
  const row = await dbGet(
    db,
    `SELECT COUNT(1) AS c
     FROM service_blocks
     WHERE block_type='image' AND data_json LIKE ?`,
    [`%${src.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`]
  );
  const c = Number(row?.c ?? 0);
  if (c > 1) return; // 還有人在用（至少不只一個）

  const disk = toDiskPathFromPublicSrc(src);
  try {
    if (fs.existsSync(disk)) fs.unlinkSync(disk);
  } catch (e) {
    console.warn("[services] failed to unlink:", disk, e);
  }
}

// ===== 列表 =====
router.get("/services", async (req, res) => {
  const db = await getDb();

  const services = await dbAll(
    db,
    `SELECT *
     FROM services
     ORDER BY sort_order ASC, updated_at DESC, id DESC`
  );
  const info = await getClinicInfo();

  res.render("admin/services", {
    layout: "layouts/admin-layout",
    title: "管理：診療項目",
    active: "services",
    servicesIntro: info?.services_intro || "",
    services,
    saved: req.query.saved === "1",
  });
});

// ===== 新增 =====
router.get("/services/new", async (req, res) => {
  res.render("admin/service-form", {
    layout: "layouts/admin-layout",
    title: "新增：診療項目",
    active: "services",
    service: null,
    blocks: [],
    saved: false,
    err: req.query.err || "",
  });
});

router.post("/services/new", async (req, res) => {
  const db = await getDb();

  const title = (req.body.title ?? "").trim();
  let slug = (req.body.slug ?? "").trim();
  const subtitle = (req.body.subtitle ?? "").trim();
  const desc = String(req.body.desc ?? "").replace(/\r\n/g, "\n").trim();
  const icon = (req.body.icon ?? "").trim();
  const is_featured = req.body.is_featured ? 1 : 0;
  const is_published = req.body.is_published ? 1 : 0;
  const sort_order = Number(req.body.sort_order ?? 0) || 0;

  if (!title) return res.redirect("/admin/services/new?err=missing_title");

  // slug：若空就用 title slugify（英文/數字/連字號）
  if (!slug) slug = slugify(title, { lower: true, strict: true });
  slug = slugify(slug, { lower: true, strict: true });
  if (!slug) return res.redirect("/admin/services/new?err=bad_slug");

  slug = await ensureUniqueServiceSlug(db, slug);

  const r = await dbRun(
    db,
    `INSERT INTO services (slug, title, subtitle, desc, icon, is_featured, is_published, sort_order, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    [slug, title, subtitle, desc, icon, is_featured, is_published, sort_order]
  );

  res.redirect(`/admin/services/${r.lastID}/edit?saved=1`);
});

// ===== 編輯 =====
router.get("/services/:id/edit", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const service = await dbGet(db, `SELECT * FROM services WHERE id=? LIMIT 1`, [id]);
  if (!service) return res.redirect("/admin/services?err=not_found");

  const blocks = await dbAll(
    db,
    `SELECT * FROM service_blocks
     WHERE service_id=?
     ORDER BY sort_order ASC, id ASC`,
    [id]
  );

  // parse data_json
  const blocksParsed = (blocks || []).map((b) => {
    let data = {};
    try { data = JSON.parse(b.data_json || "{}"); } catch {}
    return { ...b, data };
  });

  res.render("admin/service-form", {
    layout: "layouts/admin-layout",
    title: `編輯：${service.title}`,
    active: "services",
    service,
    blocks: blocksParsed,
    saved: req.query.saved === "1",
    err: req.query.err || "",
  });
});

router.post("/services/:id/edit", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const exists = await dbGet(db, `SELECT id FROM services WHERE id=? LIMIT 1`, [id]);
  if (!exists) return res.redirect("/admin/services?err=not_found");

  const title = (req.body.title ?? "").trim();
  let slug = (req.body.slug ?? "").trim();
  const subtitle = (req.body.subtitle ?? "").trim();
  const desc = String(req.body.desc ?? "").replace(/\r\n/g, "\n").trim();
  const icon = (req.body.icon ?? "").trim();
  const is_featured = req.body.is_featured ? 1 : 0;
  const is_published = req.body.is_published ? 1 : 0;
  const sort_order = Number(req.body.sort_order ?? 0) || 0;

  if (!title) return res.redirect(`/admin/services/${id}/edit?err=missing_title`);

  slug = slugify(slug || title, { lower: true, strict: true });
  if (!slug) return res.redirect(`/admin/services/${id}/edit?err=bad_slug`);

  slug = await ensureUniqueServiceSlug(db, slug, id);

  await dbRun(
    db,
    `UPDATE services
     SET slug=?, title=?, subtitle=?, desc=?, icon=?,
         is_featured=?, is_published=?, sort_order=?,
         updated_at=datetime('now')
     WHERE id=?`,
    [slug, title, subtitle, desc, icon, is_featured, is_published, sort_order, id]
  );

  res.redirect(`/admin/services/${id}/edit?saved=1`);
});

// ===== 刪除（含刪實體檔）=====
router.post("/services/:id/delete", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const blocks = await dbAll(
    db,
    `SELECT * FROM service_blocks WHERE service_id=?`,
    [id]
  );

  await dbRun(db, "BEGIN");
  try {
    // 先刪 blocks（順便清理圖片）
    for (const b of blocks || []) {
      if (b.block_type === "image") {
        let data = {};
        try { data = JSON.parse(b.data_json || "{}"); } catch {}
        const src = data?.src || "";
        await dbRun(db, `DELETE FROM service_blocks WHERE id=?`, [b.id]);
        await deleteServiceImageIfUnused(db, src);
      }
    }

    // 再刪其餘 blocks/items/service
    await dbRun(db, `DELETE FROM service_blocks WHERE service_id=?`, [id]);
    await dbRun(db, `DELETE FROM service_items WHERE service_id=?`, [id]);
    await dbRun(db, `DELETE FROM services WHERE id=?`, [id]);

    await dbRun(db, "COMMIT");
  } catch (e) {
    await dbRun(db, "ROLLBACK");
    console.error("[services] delete failed:", e);
    return res.redirect("/admin/services?err=delete_failed");
  }

  res.redirect("/admin/services?saved=1");
});

// =====================================================
// ===== Service Items（卡片小方塊）子頁（較嚴謹版）=====
// =====================================================
router.get("/services/:id/items", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const service = await dbGet(db, `SELECT * FROM services WHERE id=? LIMIT 1`, [id]);
  if (!service) return res.redirect("/admin/services?err=not_found");

  const items = await dbAll(
    db,
    `SELECT * FROM service_items
     WHERE service_id=?
     ORDER BY sort_order ASC, id ASC`,
    [id]
  );

  res.render("admin/service-items", {
    layout: "layouts/admin-layout",
    title: `管理小方塊：${service.title}`,
    active: "services",
    service,
    items,
    saved: req.query.saved === "1",
  });
});

router.post("/services/:id/items/new", async (req, res) => {
  const db = await getDb();
  const service_id = Number(req.params.id);

  const label = (req.body.label ?? "").trim();
  const detail = (req.body.detail ?? "").trim();
  if (!label) return res.redirect(`/admin/services/${service_id}/items?err=missing_label`);

  const maxRow = await dbGet(
    db,
    `SELECT COALESCE(MAX(sort_order), -1) AS m FROM service_items WHERE service_id=?`,
    [service_id]
  );
  const nextOrder = Number(maxRow?.m ?? -1) + 1;

  await dbRun(
    db,
    `INSERT INTO service_items (service_id, label, detail, sort_order, is_hidden, updated_at)
     VALUES (?, ?, ?, ?, 0, datetime('now'))`,
    [service_id, label, detail, nextOrder]
  );

  res.redirect(`/admin/services/${service_id}/items?saved=1`);
});

router.post("/services/:id/items/:itemId/edit", async (req, res) => {
  const db = await getDb();
  const service_id = Number(req.params.id);
  const itemId = Number(req.params.itemId);

  const label = (req.body.label ?? "").trim();
  const detail = (req.body.detail ?? "").trim();
  const is_hidden = req.body.is_hidden ? 1 : 0;
  const sort_order = Number(req.body.sort_order ?? 0) || 0;

  if (!label) return res.redirect(`/admin/services/${service_id}/items?err=missing_label`);

  await dbRun(
    db,
    `UPDATE service_items
     SET label=?, detail=?, is_hidden=?, sort_order=?, updated_at=datetime('now')
     WHERE id=? AND service_id=?`,
    [label, detail, is_hidden, sort_order, itemId, service_id]
  );

  res.redirect(`/admin/services/${service_id}/items?saved=1`);
});

router.post("/services/:id/items/:itemId/delete", async (req, res) => {
  const db = await getDb();
  const service_id = Number(req.params.id);
  const itemId = Number(req.params.itemId);

  await dbRun(db, `DELETE FROM service_items WHERE id=? AND service_id=?`, [itemId, service_id]);
  res.redirect(`/admin/services/${service_id}/items?saved=1`);
});

// ↑↓ move（像 blocks 一樣）
router.post("/services/:id/items/:itemId/move", async (req, res) => {
  const db = await getDb();
  const service_id = Number(req.params.id);
  const itemId = Number(req.params.itemId);
  const dir = (req.body.dir ?? "").trim(); // up / down

  const cur = await dbGet(
    db,
    `SELECT id, sort_order FROM service_items WHERE id=? AND service_id=? LIMIT 1`,
    [itemId, service_id]
  );
  if (!cur) return res.redirect(`/admin/services/${service_id}/items?err=not_found`);

  const neighbor = await dbGet(
    db,
    `SELECT id, sort_order
     FROM service_items
     WHERE service_id=?
       AND sort_order ${dir === "up" ? "<" : ">" } ?
     ORDER BY sort_order ${dir === "up" ? "DESC" : "ASC" }, id ${dir === "up" ? "DESC" : "ASC" }
     LIMIT 1`,
    [service_id, cur.sort_order]
  );
  if (!neighbor) return res.redirect(`/admin/services/${service_id}/items?saved=1`);

  await dbRun(db, "BEGIN");
  try {
    await dbRun(db, `UPDATE service_items SET sort_order=? WHERE id=?`, [neighbor.sort_order, cur.id]);
    await dbRun(db, `UPDATE service_items SET sort_order=? WHERE id=?`, [cur.sort_order, neighbor.id]);
    await dbRun(db, "COMMIT");
  } catch (e) {
    await dbRun(db, "ROLLBACK");
    console.error("[services] item move failed:", e);
  }

  res.redirect(`/admin/services/${service_id}/items?saved=1`);
});

// =====================================================
// ===== Service Blocks（詳細頁內容，像 health/news）=====
// =====================================================

// 新增 text block
router.post("/services/:id/blocks/text", async (req, res) => {
  const db = await getDb();
  const service_id = Number(req.params.id);

  const rawHtml = req.body.html ?? "";
  const html = sanitizeHtml(rawHtml, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img", "h1", "h2", "h3"]),
    allowedAttributes: {
      ...sanitizeHtml.defaults.allowedAttributes,
      a: ["href", "name", "target", "rel"],
      img: ["src", "alt"],
      "*": ["style", "class"],
    },
  });

  const maxRow = await dbGet(
    db,
    `SELECT COALESCE(MAX(sort_order), -1) AS m FROM service_blocks WHERE service_id=?`,
    [service_id]
  );
  const nextOrder = Number(maxRow?.m ?? -1) + 1;

  await dbRun(
    db,
    `INSERT INTO service_blocks (service_id, block_type, data_json, sort_order, updated_at)
     VALUES (?, 'text', ?, ?, datetime('now'))`,
    [service_id, JSON.stringify({ html }), nextOrder]
  );

  res.redirect(`/admin/services/${service_id}/edit?saved=1`);
});

// 新增 image block
router.post("/services/:id/blocks/image", upload.single("image"), async (req, res) => {
  const db = await getDb();
  const service_id = Number(req.params.id);

  const caption = (req.body.caption ?? "").trim();
  const alt = (req.body.alt ?? "").trim();
  const file = req.file || null;

  if (!file?.buffer) return res.redirect(`/admin/services/${service_id}/edit?err=missing_image`);

  const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
  if (!allowed.has(file.mimetype)) {
    return res.redirect(`/admin/services/${service_id}/edit?err=bad_image_type`);
  }

  const ext =
    file.mimetype === "image/png" ? ".png" :
    file.mimetype === "image/webp" ? ".webp" :
    file.mimetype === "image/gif" ? ".gif" :
    ".jpg";

  const dir = path.join(process.cwd(), "public", "images", "services", "blocks");
  fs.mkdirSync(dir, { recursive: true });

  const filename = `${service_id}-${Date.now()}${ext}`;
  fs.writeFileSync(path.join(dir, filename), file.buffer);

  const data = {
    src: `/images/services/blocks/${filename}`,
    alt,
    caption,
  };

  const maxRow = await dbGet(
    db,
    `SELECT COALESCE(MAX(sort_order), -1) AS m FROM service_blocks WHERE service_id=?`,
    [service_id]
  );
  const nextOrder = Number(maxRow?.m ?? -1) + 1;

  await dbRun(
    db,
    `INSERT INTO service_blocks (service_id, block_type, data_json, sort_order, updated_at)
     VALUES (?, 'image', ?, ?, datetime('now'))`,
    [service_id, JSON.stringify(data), nextOrder]
  );

  res.redirect(`/admin/services/${service_id}/edit?saved=1`);
});

// 新增 embed block
router.post("/services/:id/blocks/embed", async (req, res) => {
  const db = await getDb();
  const service_id = Number(req.params.id);

  const url = (req.body.url ?? "").trim();
  const aspect = (req.body.aspect ?? "16:9").trim();

  if (!url) return res.redirect(`/admin/services/${service_id}/edit?err=missing_url`);

  const data = { url, aspect: (aspect === "4:3" ? "4:3" : "16:9") };

  const maxRow = await dbGet(
    db,
    `SELECT COALESCE(MAX(sort_order), -1) AS m FROM service_blocks WHERE service_id=?`,
    [service_id]
  );
  const nextOrder = Number(maxRow?.m ?? -1) + 1;

  await dbRun(
    db,
    `INSERT INTO service_blocks (service_id, block_type, data_json, sort_order, updated_at)
     VALUES (?, 'embed', ?, ?, datetime('now'))`,
    [service_id, JSON.stringify(data), nextOrder]
  );

  res.redirect(`/admin/services/${service_id}/edit?saved=1`);
});

// ===== 更新既有 block（text/image/embed）=====
router.post("/services/:id/blocks/:blockId/edit", upload.single("image"), async (req, res) => {
  const db = await getDb();
  const service_id = Number(req.params.id);
  const blockId = Number(req.params.blockId);

  const row = await dbGet(
    db,
    `SELECT * FROM service_blocks WHERE id=? AND service_id=? LIMIT 1`,
    [blockId, service_id]
  );
  if (!row) return res.redirect(`/admin/services/${service_id}/edit?err=block_not_found`);

  const block_type = (req.body.block_type ?? row.block_type ?? "").trim();

  // 讀舊 data_json
  let data = {};
  try { data = JSON.parse(row.data_json || "{}"); } catch {}

  if (block_type === "text") {
    const html = (req.body.html ?? "").toString();
    data.html = html;
  }

  if (block_type === "embed") {
    const url = (req.body.url ?? "").trim();
    const aspect = (req.body.aspect ?? data.aspect ?? "16:9").trim();
    if (url) data.url = url;
    data.aspect = (aspect === "4:3" ? "4:3" : "16:9");
  }

  if (block_type === "image") {
    // 允許更新 alt/caption；若有新圖就換圖
    data.alt = (req.body.alt ?? data.alt ?? "").trim();
    data.caption = (req.body.caption ?? data.caption ?? "").trim();

    if (req.file) {
      // 存新圖（沿用你現有 image block 的存法：/public/images/services/blocks）
      const path = await import("path");
      const fs = await import("fs");
      const ext = (req.file.originalname.match(/\.[a-zA-Z0-9]+$/)?.[0] ?? "").toLowerCase() || ".jpg";
      const dir = path.join(process.cwd(), "public", "images", "services", "blocks");
      fs.mkdirSync(dir, { recursive: true });

      const filename = `${service_id}-${Date.now()}${ext}`;
      fs.writeFileSync(path.join(dir, filename), req.file.buffer);

      const oldSrc = data.src || "";
      data.src = `/images/services/blocks/${filename}`;

      // 舊圖若沒被其他 block 用到就刪（你原本就有這支 helper）
      if (oldSrc) await deleteServiceImageIfUnused(db, oldSrc);
    }
  }

  await dbRun(
    db,
    `UPDATE service_blocks
     SET block_type=?, data_json=?, updated_at=datetime('now')
     WHERE id=? AND service_id=?`,
    [block_type, JSON.stringify(data), blockId, service_id]
  );

  res.redirect(`/admin/services/${service_id}/edit?saved=1`);
});

// move block up/down
router.post("/services/:id/blocks/:blockId/move", async (req, res) => {
  const db = await getDb();
  const service_id = Number(req.params.id);
  const blockId = Number(req.params.blockId);
  const dir = (req.body.dir ?? "").trim(); // up/down

  const cur = await dbGet(
    db,
    `SELECT id, sort_order FROM service_blocks WHERE id=? AND service_id=? LIMIT 1`,
    [blockId, service_id]
  );
  if (!cur) return res.redirect(`/admin/services/${service_id}/edit?err=not_found`);

  const neighbor = await dbGet(
    db,
    `SELECT id, sort_order
     FROM service_blocks
     WHERE service_id=?
       AND sort_order ${dir === "up" ? "<" : ">" } ?
     ORDER BY sort_order ${dir === "up" ? "DESC" : "ASC" }, id ${dir === "up" ? "DESC" : "ASC" }
     LIMIT 1`,
    [service_id, cur.sort_order]
  );
  if (!neighbor) return res.redirect(`/admin/services/${service_id}/edit?saved=1`);

  await dbRun(db, "BEGIN");
  try {
    await dbRun(db, `UPDATE service_blocks SET sort_order=? WHERE id=?`, [neighbor.sort_order, cur.id]);
    await dbRun(db, `UPDATE service_blocks SET sort_order=? WHERE id=?`, [cur.sort_order, neighbor.id]);
    await dbRun(db, "COMMIT");
  } catch (e) {
    await dbRun(db, "ROLLBACK");
    console.error("[services] block move failed:", e);
  }

  res.redirect(`/admin/services/${service_id}/edit?saved=1`);
});

// delete block（含刪實體檔 + 安全檢查）
router.post("/services/:id/blocks/:blockId/delete", async (req, res) => {
  const db = await getDb();
  const service_id = Number(req.params.id);
  const blockId = Number(req.params.blockId);

  const b = await dbGet(
    db,
    `SELECT * FROM service_blocks WHERE id=? AND service_id=? LIMIT 1`,
    [blockId, service_id]
  );
  if (!b) return res.redirect(`/admin/services/${service_id}/edit?err=not_found`);

  let src = "";
  if (b.block_type === "image") {
    let data = {};
    try { data = JSON.parse(b.data_json || "{}"); } catch {}
    src = data?.src || "";
  }

  await dbRun(db, `DELETE FROM service_blocks WHERE id=? AND service_id=?`, [blockId, service_id]);

  if (src) {
    await deleteServiceImageIfUnused(db, src);
  }

  res.redirect(`/admin/services/${service_id}/edit?saved=1`);
});

// ===== Site Settings: 診療項目頁面介紹文字 =====
router.post("/site-settings/services-intro", async (req, res) => {
  const value = (req.body.value || "").trim();

  // 存進 clinic_info 的一個欄位（新增一個 key 用）
  // 不影響你現有欄位
  await updateClinicInfo({
    services_intro: value,
  });

  res.redirect("/admin/services?saved=1");
});


// ============================
// Team (醫療團隊) 管理
// ============================

router.get("/team", async (req, res) => {
  const members = await listTeamMembers();
  res.render("admin/team-list", {
    layout: "layouts/admin-layout",
    title: "管理：醫療團隊",
    active: "team",
    members,
    saved: req.query.saved === "1",
  });
});

router.get("/team/new", async (req, res) => {
  res.render("admin/team-form", {
    layout: "layouts/admin-layout",
    title: "新增成員",
    active: "team",
    member: {
      name: "",
      role_title: "",
      subtitle: "",
      quote: "",
      intro_title: "醫師介紹",
      intro_html: "",
      photo_path: "/images/team/default-avatar.svg",
      show_expertise: 1,
      show_career: 1,
      show_column: 1,
      column_title: "專欄",
      is_active: 1,
      sort_order: 0,
      is_featured: 0,
    },
    expertise: [],
    careers: [],
    columns: [],
    pickerPosts: await searchHealthPostsForPicker(""),
    q: "",
    isNew: true,
    saved: req.query.saved === "1",
    error: null,
  });
});

router.post("/team/new", upload.single("photo"), async (req, res) => {
  try {
    // 圖片：先用預設，若有上傳再覆蓋
    let photo_path = "/images/team/default-avatar.svg";
    if (req.file && req.file.buffer?.length) {
      // 存到 public/images/team
      const ts = Date.now();
      const ext = (req.file.originalname || "").toLowerCase().endsWith(".png")
        ? "png"
        : "jpg";
      const filename = `tmp-${ts}.${ext}`;
      const dir = path.join(process.cwd(), "public", "images", "team");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, filename), req.file.buffer);
      photo_path = `/images/team/${filename}`;
    }

    const job_type = (req.body.job_type || "").trim();
    const job_title = (req.body.job_title || "").trim();
    const role_title = (req.body.role_title || "").trim() || [job_type, job_title].filter(Boolean).join(" ");

    const id = await createTeamMember({
      role_title,
      ...req.body,
      photo_path,
      show_expertise: req.body.show_expertise === "1",
      show_career: req.body.show_career === "1",
      show_column: req.body.show_column === "1",
      is_active: req.body.is_active !== "0",
    });

    res.redirect(`/admin/team/${id}/edit?saved=1`);
  } catch (e) {
    res.status(400).render("admin/team-form", {
      layout: "layouts/admin-layout",
      title: "新增成員",
      active: "team",
      member: { ...req.body },
      expertise: [],
      careers: [],
      columns: [],
      pickerPosts: await searchHealthPostsForPicker(""),
      q: "",
      isNew: true,
      saved: false,
      error: e?.message || "新增失敗",
    });
  }
});

router.get("/team/:id/edit", async (req, res) => {
  const id = Number(req.params.id);
  const member = await getTeamMember(id);
  if (!member) return res.status(404).send("Not found");

  const expertise = await listMemberExpertise(id);
  const careers = await listMemberCareer(id);
  const columns = await listMemberColumns(id);

  const q = (req.query.q || "").trim();
  const pickerPosts = await searchHealthPostsForPicker(q);

  res.render("admin/team-form", {
    layout: "layouts/admin-layout",
    title: "編輯成員",
    active: "team",
    member,
    expertise,
    careers,
    columns,
    pickerPosts,
    q,
    isNew: false,
    saved: req.query.saved === "1",
    error: null,
  });
});

router.post("/team/:id", upload.single("photo"), async (req, res) => {
  const id = Number(req.params.id);
  const member = await getTeamMember(id);
  if (!member) return res.status(404).send("Not found");

  try {
    let photo_path = member.photo_path;

    // 勾選刪除 → 回預設
    if (req.body.delete_photo === "1") {
      photo_path = "/images/team/default-avatar.svg";
    }

    // 上傳新圖 → 覆蓋
    if (req.file && req.file.buffer?.length) {
      const ts = Date.now();
      const ext = (req.file.originalname || "").toLowerCase().endsWith(".png")
        ? "png"
        : "jpg";
      const filename = `${id}-${ts}.${ext}`;
      const dir = path.join(process.cwd(), "public", "images", "team");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, filename), req.file.buffer);
      photo_path = `/images/team/${filename}`;
    }

    const job_type = (req.body.job_type || "").trim();
    const job_title = (req.body.job_title || "").trim();
    const role_title = (req.body.role_title || "").trim() || [job_type, job_title].filter(Boolean).join(" ");

    await updateTeamMember(id, {
      role_title,
      ...req.body,
      photo_path,
      show_expertise: req.body.show_expertise === "1" ? 1 : 0,
      show_career: req.body.show_career === "1" ? 1 : 0,
      show_column: req.body.show_column === "1" ? 1 : 0,
      is_active: req.body.is_active === "1" ? 1 : 0,
      sort_order: Number(req.body.sort_order || 0),
    });

    res.redirect(`/admin/team/${id}/edit?saved=1`);
  } catch (e) {
    const expertise = await listMemberExpertise(id);
    const careers = await listMemberCareer(id);
    const columns = await listMemberColumns(id);

    res.status(400).render("admin/team-form", {
      layout: "layouts/admin-layout",
      title: "編輯成員",
      active: "team",
      member: { ...member, ...req.body },
      expertise,
      careers,
      columns,
      pickerPosts: await searchHealthPostsForPicker(""),
      q: "",
      isNew: false,
      error: e?.message || "更新失敗",
    });
  }
});

router.post("/team/:id/delete", async (req, res) => {
  const id = Number(req.params.id);
  await deleteTeamMember(id);
  res.redirect(`/admin/team?saved=1`);
});

router.post("/team/:id/feature", async (req, res) => {
  const id = Number(req.params.id);
  await setFeaturedTeamMember(id);
  res.redirect(`/admin/team?saved=1`);
});

router.post("/team/:id/toggle", async (req, res) => {
  const id = Number(req.params.id);
  const member = await getTeamMember(id);
  if (!member) return res.status(404).send("Not found");
  await updateTeamMember(id, { is_active: member.is_active ? 0 : 1 });
  res.redirect(`/admin/team?saved=1`);
});

// ---- expertise ----
router.post("/team/:id/expertise/add", async (req, res) => {
  const member_id = Number(req.params.id);
  await addMemberExpertise(member_id, req.body);
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

router.post("/team/:id/expertise/:eid/toggle", async (req, res) => {
  const member_id = Number(req.params.id);
  const eid = Number(req.params.eid);
  await toggleMemberExpertise(eid);
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

router.post("/team/:id/expertise/:eid/move/:dir", async (req, res) => {
  const member_id = Number(req.params.id);
  const eid = Number(req.params.eid);
  const dir = String(req.params.dir || "");
  if (dir !== "up" && dir !== "down") return res.redirect(`/admin/team/${member_id}/edit`);
  await moveMemberExpertise(member_id, eid, dir);
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

router.post("/team/:id/expertise/:eid/update", async (req, res) => {
  const member_id = Number(req.params.id);
  const eid = Number(req.params.eid);

  const title = (req.body.title || "").trim();
  const detail = (req.body.detail || "").trim();

  if (!title) return res.redirect(`/admin/team/${member_id}/edit?err=專長標題不可空白`);

  await updateMemberExpertise(eid, { title, detail });
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

router.post("/team/:id/expertise/:eid/delete", async (req, res) => {
  const member_id = Number(req.params.id);
  const eid = Number(req.params.eid);
  await deleteMemberExpertise(eid);
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

// ---- career ----
router.post("/team/:id/career/add", async (req, res) => {
  const member_id = Number(req.params.id);
  await addMemberCareer(member_id, req.body);
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

router.post("/team/:id/career/:cid/toggle", async (req, res) => {
  const member_id = Number(req.params.id);
  const cid = Number(req.params.cid);
  await toggleMemberCareer(cid);
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

router.post("/team/:id/career/:cid/move/:dir", async (req, res) => {
  const member_id = Number(req.params.id);
  const cid = Number(req.params.cid);
  const dir = String(req.params.dir || "");
  if (dir !== "up" && dir !== "down") return res.redirect(`/admin/team/${member_id}/edit`);
  await moveMemberCareer(member_id, cid, dir);
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

router.post("/team/:id/career/:cid/update", async (req, res) => {
  const member_id = Number(req.params.id);
  const cid = Number(req.params.cid);

  const category = (req.body.category || "").trim();
  const text = (req.body.text || "").trim();

  if (!text) return res.redirect(`/admin/team/${member_id}/edit?err=學經歷內容不可空白`);

  await updateMemberCareer(cid, { category, text });
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

router.post("/team/:id/career/:cid/delete", async (req, res) => {
  const member_id = Number(req.params.id);
  const cid = Number(req.params.cid);
  await deleteMemberCareer(cid);
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

// ---- columns (pick from health_posts) ----
router.post("/team/:id/columns/add", async (req, res) => {
  const member_id = Number(req.params.id);
  await addMemberColumn(member_id, req.body);
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

router.post("/team/:id/columns/:cid/toggle", async (req, res) => {
  const member_id = Number(req.params.id);
  const cid = Number(req.params.cid);
  await toggleMemberColumn(cid);
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

router.post("/team/:id/columns/:cid/delete", async (req, res) => {
  const member_id = Number(req.params.id);
  const cid = Number(req.params.cid);
  await deleteMemberColumn(cid);
  res.redirect(`/admin/team/${member_id}/edit?saved=1`);
});

// =====================================================
// ================== 首頁輪播 Slides ==================
// =====================================================

const SLIDE_LINK_TYPES = new Set(["none", "internal", "post", "service", "external"]);

function extFromMime(mime = "") {
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  return "jpg";
}

// 列表
router.get("/slides", async (req, res) => {
  const db = await getDb();

  const slides = await dbAll(
    db,
    `SELECT *
     FROM hero_slides
     ORDER BY sort_order ASC, id DESC`
  );

  res.render("admin/slides", {
    layout: "layouts/admin-layout",
    title: "管理：首頁輪播",
    active: "slides",
    slides,
    saved: req.query.saved === "1",
    err: req.query.err || "",
  });
});

// 新增頁
router.get("/slides/new", async (req, res) => {
  const db = await getDb();

  const services = await dbAll(db, `SELECT id, title FROM services ORDER BY sort_order ASC, id ASC`);
  const posts = await dbAll(
    db,
    `SELECT id, title
     FROM health_posts
     WHERE is_published=1
     ORDER BY published_at DESC, id DESC
     LIMIT 200`
  );

  res.render("admin/slide-form", {
    layout: "layouts/admin-layout",
    title: "新增：首頁輪播",
    active: "slides",
    mode: "new",
    slide: null,
    services,
    posts,
    saved: false,
    err: req.query.err || "",
  });
});

// 新增動作
router.post("/slides/new", upload.single("image"), async (req, res) => {
  const db = await getDb();

  const title = (req.body.title ?? "").trim();
  const subtitle = (req.body.subtitle ?? "").trim();
  const link_type = (req.body.link_type ?? "none").trim();
  const link_value_raw = (req.body.link_value ?? "").trim();
  const open_new_tab = req.body.open_new_tab ? 1 : 0;
  const sort_order = Number(req.body.sort_order ?? 0) || 0;
  const is_active = req.body.is_active ? 1 : 0;

  const allowedBgSizes = new Set(["cover", "contain", "100% auto", "auto 100%", "110% auto"]);
  const allowedBgPositions = new Set([
    "center center",
    "top center",
    "bottom center",
    "left center",
    "right center",
    "top left",
    "top right",
    "bottom left",
    "bottom right",
  ]);

  const desktop_bg_size = allowedBgSizes.has(req.body.desktop_bg_size)
    ? req.body.desktop_bg_size
    : "cover";

  const desktop_bg_position = allowedBgPositions.has(req.body.desktop_bg_position)
    ? req.body.desktop_bg_position
    : "center center";

  if (!SLIDE_LINK_TYPES.has(link_type)) return res.redirect("/admin/slides/new?err=bad_link_type");
  if (!req.file?.buffer) return res.redirect("/admin/slides/new?err=missing_image");

  let link_value = link_value_raw;
  if (link_type === "none") link_value = "";
  if (link_type === "post" || link_type === "service") {
    const n = Number(link_value_raw);
    if (!Number.isFinite(n) || n <= 0) return res.redirect("/admin/slides/new?err=bad_link_value");
    link_value = String(n);
  }
  if (link_type === "external" && link_value_raw) {
    if (!/^https?:\/\//i.test(link_value_raw)) return res.redirect("/admin/slides/new?err=bad_url");
  }

  const now = new Date().toISOString();

  const r = await dbRun(
    db,
    `INSERT INTO hero_slides
     (title, subtitle, image_path, link_type, link_value, open_new_tab, sort_order, is_active, desktop_bg_size, desktop_bg_position, created_at, updated_at)
     VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [title, subtitle, link_type, link_value, open_new_tab, sort_order, is_active, desktop_bg_size, desktop_bg_position, now, now]
  );

  const id = r.lastID;

  // 存圖：public/images/slides
  const dir = path.join(process.cwd(), "public", "images", "slides");
  fs.mkdirSync(dir, { recursive: true });

  const ext = extFromMime(req.file.mimetype);
  const filename = `${id}-${Date.now()}.${ext}`;
  fs.writeFileSync(path.join(dir, filename), req.file.buffer);

  await dbRun(db, `UPDATE hero_slides SET image_path=? WHERE id=?`, [`/images/slides/${filename}`, id]);

  res.redirect(`/admin/slides/${id}/edit?saved=1`);
});

// 編輯頁
router.get("/slides/:id/edit", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const slide = await dbGet(db, `SELECT * FROM hero_slides WHERE id=?`, [id]);
  if (!slide) return res.redirect("/admin/slides?err=not_found");

  const services = await dbAll(db, `SELECT id, title FROM services ORDER BY sort_order ASC, id ASC`);
  const posts = await dbAll(
    db,
    `SELECT id, title
     FROM health_posts
     WHERE is_published=1
     ORDER BY published_at DESC, id DESC
     LIMIT 200`
  );

  res.render("admin/slide-form", {
    layout: "layouts/admin-layout",
    title: "編輯：首頁輪播",
    active: "slides",
    mode: "edit",
    slide,
    services,
    posts,
    saved: req.query.saved === "1",
    err: req.query.err || "",
  });
});

// 編輯動作（可換圖）
router.post("/slides/:id/edit", upload.single("image"), async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const slide = await dbGet(db, `SELECT * FROM hero_slides WHERE id=?`, [id]);
  if (!slide) return res.redirect("/admin/slides?err=not_found");

  const title = (req.body.title ?? "").trim();
  const subtitle = (req.body.subtitle ?? "").trim();
  const link_type = (req.body.link_type ?? "none").trim();
  const link_value_raw = (req.body.link_value ?? "").trim();
  const open_new_tab = req.body.open_new_tab ? 1 : 0;
  const sort_order = Number(req.body.sort_order ?? 0) || 0;
  const is_active = req.body.is_active ? 1 : 0;

  const allowedBgSizes = new Set(["cover", "contain", "100% auto", "auto 100%", "110% auto"]);
  const allowedBgPositions = new Set([
    "center center",
    "top center",
    "bottom center",
    "left center",
    "right center",
    "top left",
    "top right",
    "bottom left",
    "bottom right",
  ]);

  const desktop_bg_size = allowedBgSizes.has(req.body.desktop_bg_size)
    ? req.body.desktop_bg_size
    : "cover";

  const desktop_bg_position = allowedBgPositions.has(req.body.desktop_bg_position)
    ? req.body.desktop_bg_position
    : "center center";  

  if (!SLIDE_LINK_TYPES.has(link_type)) return res.redirect(`/admin/slides/${id}/edit?err=bad_link_type`);

  let link_value = link_value_raw;
  if (link_type === "none") link_value = "";
  if (link_type === "post" || link_type === "service") {
    const n = Number(link_value_raw);
    if (!Number.isFinite(n) || n <= 0) return res.redirect(`/admin/slides/${id}/edit?err=bad_link_value`);
    link_value = String(n);
  }
  if (link_type === "external" && link_value_raw) {
    if (!/^https?:\/\//i.test(link_value_raw)) return res.redirect(`/admin/slides/${id}/edit?err=bad_url`);
  }

  await dbRun(
    db,
    `UPDATE hero_slides
     SET title=?, subtitle=?, link_type=?, link_value=?, open_new_tab=?, sort_order=?, is_active=?, desktop_bg_size=?, desktop_bg_position=?, updated_at=?
     WHERE id=?`,
    [title, subtitle, link_type, link_value, open_new_tab, sort_order, is_active, desktop_bg_size, desktop_bg_position, new Date().toISOString(), id]
  );

  // 換圖（可選）
  if (req.file?.buffer) {
    const dir = path.join(process.cwd(), "public", "images", "slides");
    fs.mkdirSync(dir, { recursive: true });

    const ext = extFromMime(req.file.mimetype);
    const filename = `${id}-${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(dir, filename), req.file.buffer);

    await dbRun(db, `UPDATE hero_slides SET image_path=? WHERE id=?`, [`/images/slides/${filename}`, id]);
  }

  res.redirect(`/admin/slides/${id}/edit?saved=1`);
});

// 上下架切換
router.post("/slides/:id/toggle", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  await dbRun(
    db,
    `UPDATE hero_slides
     SET is_active=CASE WHEN is_active=1 THEN 0 ELSE 1 END,
         updated_at=datetime('now')
     WHERE id=?`,
    [id]
  );

  res.redirect(`/admin/slides?saved=1`);
});

// 刪除（同時刪檔）
router.post("/slides/:id/delete", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);

  const slide = await dbGet(db, `SELECT * FROM hero_slides WHERE id=?`, [id]);
  if (slide?.image_path) {
    const abs = path.join(process.cwd(), "public", slide.image_path.replace(/^\/+/, ""));
    safeUnlink(abs);
  }

  await dbRun(db, `DELETE FROM hero_slides WHERE id=?`, [id]);

  res.redirect(`/admin/slides?saved=1`);
});


/* ---------- Clinic Page Blocks ---------- */

// Rich-text sanitization for clinic page blocks (allows bold/color/size/link/list, but disallows scripts/events)
function sanitizeClinicHtml(html) {
  return sanitizeHtml(html || "", {
    allowedTags: [
      "p","br","strong","b","em","i","u",
      "ul","ol","li",
      "a","span",
      "h2","h3","h4",
      "blockquote"
    ],
    allowedAttributes: {
      a: ["href","target","rel"],
      span: ["style"],
      p: ["style"],
      h2: ["style"],
      h3: ["style"],
      h4: ["style"]
    },
    allowedSchemes: ["http","https","mailto"],
    transformTags: {
      a: (tagName, attribs) => {
        const href = attribs.href || "#";
        // Force safe rel on external links
        return {
          tagName: "a",
          attribs: {
            href,
            target: attribs.target || "_blank",
            rel: "noopener noreferrer",
          },
        };
      },
    },
    allowedStyles: {
      span: {
        color: [/^#[0-9a-fA-F]{3,8}$/, /^rgb\(/, /^rgba\(/, /^[a-zA-Z]+$/],
        "font-weight": [/^\d{3}$/, /^bold$/],
        "font-size": [/^\d+(\.\d+)?(px|rem|em|%)$/],
        "text-decoration": [/^none$/, /^underline$/, /^line-through$/],
        "background-color": [/^#[0-9a-fA-F]{3,8}$/, /^rgb\(/, /^rgba\(/, /^[a-zA-Z]+$/],
      },
      p: {
        "text-align": [/^left$/, /^right$/, /^center$/, /^justify$/],
        "font-size": [/^\d+(\.\d+)?(px|rem|em|%)$/],
      },
      h2: { "font-size": [/^\d+(\.\d+)?(px|rem|em|%)$/] },
      h3: { "font-size": [/^\d+(\.\d+)?(px|rem|em|%)$/] },
      h4: { "font-size": [/^\d+(\.\d+)?(px|rem|em|%)$/] },
    },
  });
}

router.get("/clinic-page", async (req, res) => {
  const db = await getDb();

  const settings = await dbGet(db, `SELECT * FROM clinic_page_settings WHERE id=1`);
  const blocks = await dbAll(
    db,
    `SELECT *
     FROM clinic_blocks
     ORDER BY sort_order ASC, id ASC`
  );

  const coreBlock = blocks.find((b) => b.type === "core_values");
  let coreItems = [];
  if (coreBlock) {
    coreItems = await dbAll(
      db,
      `SELECT *
       FROM clinic_core_value_items
       WHERE block_id=?
       ORDER BY sort_order ASC, id ASC`,
      [coreBlock.id]
    );
  }

  const headExtra = `
    <link href="https://cdn.quilljs.com/1.3.7/quill.snow.css" rel="stylesheet">
    <style>
      .ql-toolbar.ql-snow { border-radius: 0.75rem 0.75rem 0 0; }
      .ql-container.ql-snow { border-radius: 0 0 0.75rem 0.75rem; min-height: 160px; }
      /* size 下拉顯示文字 */
      .ql-snow .ql-picker.ql-size .ql-picker-item[data-value="0.75em"]::before,
      .ql-snow .ql-picker.ql-size .ql-picker-label[data-value="0.75em"]::before { content:"Small"; }

      .ql-snow .ql-picker.ql-size .ql-picker-item[data-value="1.5em"]::before,
      .ql-snow .ql-picker.ql-size .ql-picker-label[data-value="1.5em"]::before { content:"Large"; }

      .ql-snow .ql-picker.ql-size .ql-picker-item[data-value="2.5em"]::before,
      .ql-snow .ql-picker.ql-size .ql-picker-label[data-value="2.5em"]::before { content:"Huge"; }

    </style>
  `;

const scripts = `
  <script src="https://cdn.quilljs.com/1.3.7/quill.js"></script>
  <script>
    (function () {
      const editors = [];

      function bakeQuillClassesToInlineStyle(root){
        // color / background -> inline style
        root.querySelectorAll('[class*="ql-color-"], [class*="ql-bg-"]').forEach(el => {
          const cs = window.getComputedStyle(el);
          if (cs.color) el.style.color = cs.color;
          if (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)") {
            el.style.backgroundColor = cs.backgroundColor;
          }
          el.className = (el.className || "")
            .split(/\s+/)
            .filter(c => !c.startsWith("ql-color-") && !c.startsWith("ql-bg-"))
            .join(" ")
            .trim();
          if (!el.className) el.removeAttribute("class");
        });
          
      // size -> font-size（不要靠 computedStyle，直接 mapping 最穩）
      const sizeMap = {
        "ql-size-small": "0.75em",
        "ql-size-large": "1.5em",
        "ql-size-huge":  "2.5em",
      };

        root.querySelectorAll('[class*="ql-size-"]').forEach(el => {
          const matched = Object.keys(sizeMap).find(c => el.classList.contains(c));
          if (matched) el.style.fontSize = sizeMap[matched];

          el.className = (el.className || "")
            .split(/\s+/)
            .filter(c => !c.startsWith("ql-size-"))
            .join(" ")
            .trim();
          if (!el.className) el.removeAttribute("class");
        });
      
        // align -> text-align
        root.querySelectorAll('[class*="ql-align-"]').forEach(el => {
          const cs = window.getComputedStyle(el);
          if (cs.textAlign) el.style.textAlign = cs.textAlign;
          el.className = (el.className || "")
            .split(/\s+/)
            .filter(c => !c.startsWith("ql-align-"))
            .join(" ")
            .trim();
          if (!el.className) el.removeAttribute("class");
        });

        // 把 strong/b/em/i/u 上的 style 搬到內層 span，避免後端把 strong 的 style 砍掉
        root.querySelectorAll("strong[style], b[style], em[style], i[style], u[style]").forEach(el => {
          const css = el.getAttribute("style");
          if (!css) return;

          const span = document.createElement("span");
          span.setAttribute("style", css);

          while (el.firstChild) span.appendChild(el.firstChild);
          el.removeAttribute("style");
          el.appendChild(span);
        });
      }
      function initEditor(el) {
        const inputId = el.dataset.input;
        const hidden = document.getElementById(inputId);
        if (!hidden) return;
        // ✅ 讓 Quill：
        // 1) 工具列 size（small/large/huge）可以用（class size）
        // 2) 已存的 inline font-size（0.75em/1.5em/2.5em）載入時不會被吃掉（style size）

        const SizeStyle = Quill.import("attributors/style/size");
        SizeStyle.whitelist = ["0.75em", "1em", "1.5em", "2.5em"];
        Quill.register(SizeStyle, true);

        const q = new Quill(el, {
          theme: "snow",
          modules: {
            toolbar: [
              ["bold", "italic", "underline"],
              [{ color: [] }, { background: [] }],
              [{ size: ["0.75em", false, "1.5em", "2.5em"] }],
              [{ align: [] }],
              [{ list: "ordered" }, { list: "bullet" }],
              ["link"],
              ["clean"]
            ]
          }
          // formats 不寫也行；想更嚴謹可以加 formats: [...]
        });

        q.clipboard.dangerouslyPasteHTML(hidden.value || "");
        hidden.value = q.root.innerHTML;

        q.on("text-change", function () {
          hidden.value = q.root.innerHTML;
        });

        editors.push({ q, hidden });
      }
      function stripTrailingEmptyParagraphs(root) {
        while (root.lastElementChild && root.lastElementChild.tagName === "P") {
          const html = (root.lastElementChild.innerHTML || "").replace(/\u200B/g, "").trim().toLowerCase();
          if (html === "" || html === "<br>" || html === "<br/>" || html === "<br />") {
            root.lastElementChild.remove();
            continue;
          }
          break;
        }
      }

      document.querySelectorAll(".js-quill").forEach(initEditor);

      // 送出表單前：把 Quill class 烤成 inline style，避免後端 sanitize 把 class 清掉
      document.addEventListener("submit", () => {
        if (!editors.length) return;
        for (const { q, hidden } of editors) {
          bakeQuillClassesToInlineStyle(q.root);
          stripTrailingEmptyParagraphs(q.root);
          hidden.value = q.root.innerHTML;
        }
      }, true);
    })();
  </script>
`;

  res.render("admin/clinic-page", {
    layout: "layouts/admin-layout",
    title: "管理：關於我們",
    active: "clinic-page",
    settings,
    blocks,
    coreItems,
    saved: req.query.saved === "1",
    headExtra,
    scripts,
  });
});

// Update hero settings
router.post("/clinic-page/settings",
  upload.fields([{ name: "hero_image", maxCount: 1 }]),
  async (req, res) => {
    const db = await getDb();

    const patch = {
      hero_title: req.body.hero_title?.trim() || null,
      hero_subtitle: req.body.hero_subtitle?.trim() || null,
      hero_image_alt: req.body.hero_image_alt?.trim() || null,
      hero_height: req.body.hero_height || "medium",
    };

    if (req.files?.hero_image?.[0]) {
      const f = req.files.hero_image[0];
      const ext = path.extname(f.originalname || "").toLowerCase() || ".jpg";
      const rel = "/images/clinic/hero" + ext;
      const abs = path.join(process.cwd(), "public", rel.replace(/^\/+/, ""));
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, f.buffer);
      patch.hero_image_path = rel;
    }

    await dbRun(
      db,
      `UPDATE clinic_page_settings
       SET hero_title=?, hero_subtitle=?, hero_image_path=COALESCE(?, hero_image_path), hero_image_alt=?, hero_height = ?, updated_at=datetime('now')
       WHERE id=1`,
      [patch.hero_title, patch.hero_subtitle, patch.hero_image_path || null, patch.hero_image_alt, patch.hero_height, ]
    );

    res.redirect("/admin/clinic-page?saved=1");
  }
);

// Create a new content block
router.post("/clinic-page/blocks/new", async (req, res) => {
  const db = await getDb();
  const type = (req.body.type || "content").trim();
  if (!["content", "core_values"].includes(type)) {
    return res.redirect("/admin/clinic-page");
  }

  // Core values should be singleton; if exists, just redirect
  if (type === "core_values") {
    const exists = await dbGet(db, `SELECT id FROM clinic_blocks WHERE type='core_values' LIMIT 1`);
    if (exists) return res.redirect("/admin/clinic-page");
  }

  const maxSort = await dbGet(db, `SELECT COALESCE(MAX(sort_order),0) AS m FROM clinic_blocks`);
  const nextSort = (maxSort?.m || 0) + 10;

  const r = await db.run(
    `INSERT INTO clinic_blocks(type, sort_order, is_active, block_title, block_subtitle, content_html,
      image_path, image_alt, image_position, image_frame_style, image_ratio,
      caption_title, caption_subtitle, caption_position, created_at, updated_at)
     VALUES(?, ?, 1, '', NULL, NULL, NULL, NULL, 'left', 'rounded', '4:3', NULL, NULL, 'bottom-right', datetime('now'), datetime('now'))`,
    [type, nextSort]
  );

  res.redirect(`/admin/clinic-page#block-${r.lastID}`);
});

// Update a block (with optional image upload)
router.post(
  "/clinic-page/blocks/:id",
  upload.fields([{ name: "image", maxCount: 1 }]),
  async (req, res) => {
    const db = await getDb();
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.redirect("/admin/clinic-page");

    const block = await dbGet(db, `SELECT * FROM clinic_blocks WHERE id=?`, [id]);
    if (!block) return res.redirect("/admin/clinic-page");

    const is_active = req.body.is_active === "1" ? 1 : 0;

    const block_title = req.body.block_title?.trim() || null;
    const block_subtitle = req.body.block_subtitle?.trim() || null;

    const content_html = sanitizeClinicHtml(req.body.content_html || "");

    const image_position = (req.body.image_position || "left").trim();
    const image_frame_style = (req.body.image_frame_style || "rounded").trim();
    const image_ratio = (req.body.image_ratio || "4:3").trim();

    const caption_title = req.body.caption_title?.trim() || null;
    const caption_subtitle = req.body.caption_subtitle?.trim() || null;
    const caption_position = (req.body.caption_position || "bottom-right").trim();

    const image_alt = req.body.image_alt?.trim() || null;

    let image_path = null;
    if (req.files?.image?.[0]) {
      const f = req.files.image[0];
      const ext = path.extname(f.originalname || "").toLowerCase() || ".jpg";
      const rel = `/images/clinic/block-${id}${ext}`;
      const abs = path.join(process.cwd(), "public", rel.replace(/^\/+/, ""));
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, f.buffer);
      image_path = rel;
    }

    await dbRun(
      db,
      `UPDATE clinic_blocks
       SET is_active=?,
           block_title=?,
           block_subtitle=?,
           content_html=?,
           image_path=COALESCE(?, image_path),
           image_alt=?,
           image_position=?,
           image_frame_style=?,
           image_ratio=?,
           caption_title=?,
           caption_subtitle=?,
           caption_position=?,
           updated_at=datetime('now')
       WHERE id=?`,
      [
        is_active,
        block_title,
        block_subtitle,
        content_html,
        image_path,
        image_alt,
        image_position,
        image_frame_style,
        image_ratio,
        caption_title,
        caption_subtitle,
        caption_position,
        id,
      ]
    );

    res.redirect(`/admin/clinic-page?saved=1#block-${id}`);
  }
);

// Move block up/down by swapping sort_order with neighbor
router.post("/clinic-page/blocks/:id/move", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);
  const dir = (req.body.dir || "").trim();
  if (!Number.isFinite(id) || !["up", "down"].includes(dir)) return res.redirect("/admin/clinic-page");

  const cur = await dbGet(db, `SELECT id, sort_order FROM clinic_blocks WHERE id=?`, [id]);
  if (!cur) return res.redirect("/admin/clinic-page");

  let neighbor;
  if (dir === "up") {
    neighbor = await dbGet(
      db,
      `SELECT id, sort_order FROM clinic_blocks
       WHERE sort_order < ?
       ORDER BY sort_order DESC, id DESC
       LIMIT 1`,
      [cur.sort_order]
    );
  } else {
    neighbor = await dbGet(
      db,
      `SELECT id, sort_order FROM clinic_blocks
       WHERE sort_order > ?
       ORDER BY sort_order ASC, id ASC
       LIMIT 1`,
      [cur.sort_order]
    );
  }
  if (!neighbor) return res.redirect("/admin/clinic-page");

  await dbRun(db, `UPDATE clinic_blocks SET sort_order=?, updated_at=datetime('now') WHERE id=?`, [neighbor.sort_order, cur.id]);
  await dbRun(db, `UPDATE clinic_blocks SET sort_order=?, updated_at=datetime('now') WHERE id=?`, [cur.sort_order, neighbor.id]);

  res.redirect(`/admin/clinic-page#block-${id}`);
});

router.post("/clinic-page/blocks/:id/delete", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.redirect("/admin/clinic-page");
  await dbRun(db, `DELETE FROM clinic_blocks WHERE id=?`, [id]);
  res.redirect("/admin/clinic-page?saved=1");
});

/* ---------- Core Values Items ---------- */

router.post("/clinic-page/core-values/:blockId/items/new", async (req, res) => {
  const db = await getDb();
  const blockId = Number(req.params.blockId);
  if (!Number.isFinite(blockId)) return res.redirect("/admin/clinic-page");

  const maxSort = await dbGet(
    db,
    `SELECT COALESCE(MAX(sort_order),0) AS m FROM clinic_core_value_items WHERE block_id=?`,
    [blockId]
  );
  const nextSort = (maxSort?.m || 0) + 10;

  const badge_text = (req.body.badge_text || "").trim() || null;
  const title = (req.body.title || "").trim();
  const body = String(req.body.body || "").replace(/\r\n/g, "\n").trim() || null;

  if (!title) return res.redirect("/admin/clinic-page");

  await dbRun(
    db,
    `INSERT INTO clinic_core_value_items(block_id, badge_text, title, body, sort_order, is_active, created_at, updated_at)
     VALUES(?,?,?,?,?,1, datetime('now'), datetime('now'))`,
    [blockId, badge_text, title, body, nextSort]
  );

  res.redirect(`/admin/clinic-page#core-values`);
});

router.post("/clinic-page/core-values/items/:id", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.redirect("/admin/clinic-page");

  const badge_text = (req.body.badge_text || "").trim() || null;
  const title = (req.body.title || "").trim();
  const body = String(req.body.body || "").replace(/\r\n/g, "\n").trim() || null;
  const is_active = req.body.is_active === "1" ? 1 : 0;
  const sort_order = Number(req.body.sort_order);
  const so = Number.isFinite(sort_order) ? sort_order : 0;

  if (!title) return res.redirect("/admin/clinic-page");

  await dbRun(
    db,
    `UPDATE clinic_core_value_items
     SET badge_text=?, title=?, body=?, is_active=?, sort_order=?, updated_at=datetime('now')
     WHERE id=?`,
    [badge_text, title, body, is_active, so, id]
  );

  res.redirect(`/admin/clinic-page?saved=1#core-values`);
});

router.post("/clinic-page/core-values/items/:id/delete", async (req, res) => {
  const db = await getDb();
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.redirect("/admin/clinic-page");
  await dbRun(db, `DELETE FROM clinic_core_value_items WHERE id=?`, [id]);
  res.redirect("/admin/clinic-page?saved=1#core-values");
});

router.get("/analytics", async (req, res) => {
  const db = await getDb();

  const homeTotal = await db.get(`
    SELECT COUNT(*) AS c
    FROM page_views
    WHERE page_type='home'
  `);

  const homeLast7 = await db.get(`
    SELECT COUNT(*) AS c
    FROM page_views
    WHERE page_type='home'
      AND view_date >= date('now', '-6 days')
  `);

  const todayTotal = await db.get(`
    SELECT COUNT(*) AS c
    FROM page_views
    WHERE view_date = date('now')
  `);

  const allLast7 = await db.get(`
    SELECT COUNT(*) AS c
    FROM page_views
    WHERE view_date >= date('now', '-6 days')
  `);

  const externalHealthTotal = await db.get(`
    SELECT COUNT(*) AS c
    FROM page_views
    WHERE page_type='health_external'
  `);

  const topNews = await db.all(`
    SELECT p.slug, np.title, COUNT(*) AS views
    FROM page_views p
    LEFT JOIN news_posts np ON np.id = p.page_id
    WHERE p.page_type='news'
    GROUP BY p.page_id, p.slug, np.title
    ORDER BY views DESC, p.slug ASC
    LIMIT 10
  `);

  const topHealth = await db.all(`
    SELECT p.slug, hp.title, COUNT(*) AS views
    FROM page_views p
    LEFT JOIN health_posts hp ON hp.id = p.page_id
    WHERE p.page_type='health'
    GROUP BY p.page_id, p.slug, hp.title
    ORDER BY views DESC, p.slug ASC
    LIMIT 10
  `);

  const topExternalHealth = await db.all(`
    SELECT p.slug, hp.title, COUNT(*) AS views
    FROM page_views p
    LEFT JOIN health_posts hp ON hp.id = p.page_id
    WHERE p.page_type='health_external'
    GROUP BY p.page_id, p.slug, hp.title
    ORDER BY views DESC, p.slug ASC
    LIMIT 10
  `);

  const dailyViews = await db.all(`
    SELECT view_date, COUNT(*) AS views
    FROM page_views
    WHERE view_date >= date('now', '-6 days')
    GROUP BY view_date
    ORDER BY view_date ASC
  `);

  res.render("admin/analytics", {
    layout: "layouts/admin-layout",
    title: "瀏覽統計",
    active: "analytics",
    homeTotal: Number(homeTotal?.c || 0),
    homeLast7: Number(homeLast7?.c || 0),
    todayTotal: Number(todayTotal?.c || 0),
    allLast7: Number(allLast7?.c || 0),
    externalHealthTotal: Number(externalHealthTotal?.c || 0),
    topNews,
    topHealth,
    topExternalHealth,
    dailyViews
  });
});

export default router;
