CREATE TABLE IF NOT EXISTS clinic_info(
id INTEGER PRIMARY KEY CHECK(id=1),
name TEXT,phone TEXT,address TEXT,
google_map_url TEXT,access TEXT,business_hours TEXT,
mission_html TEXT,line_id TEXT,
transport_html TEXT,parking_html TEXT,
logo_path TEXT,qrcode_path TEXT,
facebook_url TEXT,instagram_url TEXT,line_url TEXT,
updated_at TEXT);
INSERT OR IGNORE INTO clinic_info(id,name,business_hours) VALUES(1,'培力佳診所','週一至週六 09:00-21:00 (週日休診)');


-- =========================
-- News Categories
-- =========================
CREATE TABLE IF NOT EXISTS news_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  color TEXT,
  sort_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  created_at TEXT,
  updated_at TEXT
);

-- =========================
-- News Posts
-- =========================
CREATE TABLE IF NOT EXISTS news_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  category_id INTEGER,
  cover_image_path TEXT,
  excerpt TEXT,
  sort_order INTEGER DEFAULT 0,
  is_published INTEGER DEFAULT 1,
  is_pinned INTEGER DEFAULT 0,
  published_at TEXT,
  created_at TEXT,
  updated_at TEXT,
  FOREIGN KEY(category_id) REFERENCES news_categories(id)
);

CREATE INDEX IF NOT EXISTS idx_news_posts_publish
ON news_posts(is_published, is_pinned, sort_order, published_at);

-- =========================
-- News Post Blocks
-- =========================
CREATE TABLE IF NOT EXISTS news_post_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  block_type TEXT NOT NULL,     -- text / image / embed / video
  data_json TEXT NOT NULL,
  sort_order INTEGER DEFAULT 0,
  is_hidden INTEGER DEFAULT 0,
  created_at TEXT,
  updated_at TEXT,
  FOREIGN KEY(post_id) REFERENCES news_posts(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_news_blocks_post_sort
ON news_post_blocks(post_id, sort_order);

-- =========================
-- News Tags
-- =========================
CREATE TABLE IF NOT EXISTS news_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  sort_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS news_post_tags (
  post_id INTEGER NOT NULL,
  tag_id INTEGER NOT NULL,
  PRIMARY KEY (post_id, tag_id),
  FOREIGN KEY(post_id) REFERENCES news_posts(id) ON DELETE CASCADE,
  FOREIGN KEY(tag_id) REFERENCES news_tags(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_news_post_tags_post ON news_post_tags(post_id);
CREATE INDEX IF NOT EXISTS idx_news_post_tags_tag ON news_post_tags(tag_id);

-- =========================
-- Seed News Categories (預設分類)
-- =========================
INSERT OR IGNORE INTO news_categories
(name, slug, color, sort_order, is_active, created_at, updated_at)
VALUES
('門診公告','clinic','bg-brand-600',1,1,datetime('now'),datetime('now')),
('疫苗資訊','vaccine','bg-orange-400',2,1,datetime('now'),datetime('now')),
('診療資訊','treatment','bg-purple-500',3,1,datetime('now'),datetime('now'));


-- =========================
-- Home Hero Slides (首頁輪播)
-- =========================
CREATE TABLE IF NOT EXISTS hero_slides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT,
  subtitle TEXT,
  image_path TEXT NOT NULL,
  link_type TEXT NOT NULL DEFAULT 'none',   -- none | internal | post | service | external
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
);

CREATE INDEX IF NOT EXISTS idx_hero_slides_active_sort
ON hero_slides(is_active, sort_order, id);

-- =========================
-- Home Quick Links (首頁快速入口：可編輯 desc / icon or photo / featured)
-- titles & href are fixed in code; DB only stores editable fields.
-- =========================
CREATE TABLE IF NOT EXISTS home_quick_links (
  key TEXT PRIMARY KEY,                 -- fixed key, e.g. about/services/hours...
  desc TEXT,                            -- editable text under title
  image_mode TEXT NOT NULL DEFAULT 'icon',  -- icon | photo
  icon_class TEXT,                      -- e.g. fa-solid fa-stethoscope (or your existing icon class)
  photo_path TEXT,                      -- e.g. /images/home-links/services.jpg
  is_featured INTEGER DEFAULT 0,        -- 1 => show in top big cards, 0 => show in "more info"
  sort_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  created_at TEXT,
  updated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_home_quick_links_featured
ON home_quick_links(is_featured, sort_order, key);

-- Seed 8 fixed items (do NOT change key names later unless you also change frontend mapping)
INSERT OR IGNORE INTO home_quick_links
(key, desc, image_mode, icon_class, photo_path, is_featured, sort_order, is_active, created_at, updated_at)
VALUES
('about',    '', 'icon', NULL, NULL, 1, 1, 1, datetime('now'), datetime('now')),
('services', '', 'icon', NULL, NULL, 1, 2, 1, datetime('now'), datetime('now')),
('hours',    '', 'icon', NULL, NULL, 0, 3, 1, datetime('now'), datetime('now')),
('team',     '', 'icon', NULL, NULL, 0, 4, 1, datetime('now'), datetime('now')),
('transport','', 'icon', NULL, NULL, 0, 5, 1, datetime('now'), datetime('now')),
('education','', 'icon', NULL, NULL, 0, 6, 1, datetime('now'), datetime('now')),
('guide',    '', 'icon', NULL, NULL, 0, 7, 1, datetime('now'), datetime('now')),
('contact',  '', 'icon', NULL, NULL, 0, 8, 1, datetime('now'), datetime('now'));

