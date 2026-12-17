import { getDb } from "./db.js";
import { validPublicUrl } from "../services/onlineServiceValidation.js";

export async function migrateOnlineServices(db) {
  await db.exec("BEGIN IMMEDIATE");
  try {
    const existing = await db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='online_services'");
    await db.exec(`
      CREATE TABLE IF NOT EXISTS online_services (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL DEFAULT '', icon_class TEXT NOT NULL DEFAULT 'fa-link',
        button_text TEXT NOT NULL DEFAULT '前往使用', sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 0 CHECK(is_active IN (0,1)),
        open_new_tab INTEGER NOT NULL DEFAULT 0 CHECK(open_new_tab IN (0,1)),
        is_featured INTEGER NOT NULL DEFAULT 0 CHECK(is_featured IN (0,1)),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_online_services_active_sort ON online_services(is_active, sort_order, id);
    `);
    if (!existing) {
      await db.run("INSERT INTO online_services(title, description, icon_class, button_text, sort_order) VALUES (?,?,?,?,?)",
        ["減重管理系統", "個案登入、每日賦能日誌及健康紀錄。", "fa-scale-balanced", "個案登入", 10]);
      await db.run("INSERT INTO online_services(title, description, icon_class, button_text, sort_order) VALUES (?,?,?,?,?)",
        ["疫苗預約", "線上預約疫苗接種、查詢及取消預約。", "fa-syringe", "進入預約", 20]);
    }
    await db.exec("COMMIT");
  } catch (err) {
    await db.exec("ROLLBACK");
    throw err;
  }
}

export async function listOnlineServices({ publicOnly = false, featuredOnly = false } = {}) {
  const db = await getDb();
  const where = publicOnly ? "WHERE is_active=1" + (featuredOnly ? " AND is_featured=1" : "") : "";
  const rows = await db.all("SELECT * FROM online_services " + where + " ORDER BY sort_order ASC, id ASC");
  return publicOnly ? rows.filter(row => validPublicUrl(row.url)) : rows;
}

const fields = ["title","description","url","icon_class","button_text","sort_order","is_active","open_new_tab","is_featured"];
export async function saveOnlineService(id, item) {
  const db = await getDb();
  const values = fields.map(key => item[key]);
  if (id == null) {
    return db.run("INSERT INTO online_services (" + fields.join(",") + ") VALUES (" + fields.map(() => "?").join(",") + ")", values);
  }
  return db.run("UPDATE online_services SET " + fields.map(key => key + "=?").join(",") + ",updated_at=datetime('now') WHERE id=?", [...values,id]);
}
export async function deleteOnlineService(id) {
  const db = await getDb();
  return db.run("DELETE FROM online_services WHERE id=?", [id]);
}
