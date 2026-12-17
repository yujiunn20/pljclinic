export const ICONS = [
  ["fa-scale-balanced", "體重管理"], ["fa-syringe", "疫苗"], ["fa-calendar-check", "預約"],
  ["fa-heart-pulse", "健康"], ["fa-file-lines", "表單"], ["fa-stethoscope", "診療"],
  ["fa-link", "一般連結"], ["fa-mobile-screen-button", "行動服務"], ["fa-circle-info", "資訊"]
];

export function validPublicUrl(value) {
  if (typeof value !== "string" || !value || /[\\\u0000-\u0020\u007f]/.test(value)) return false;
  if (value.startsWith("/")) {
    if (value.startsWith("//") || /%2f|%5c/i.test(value)) return false;
    try {
      const u = new URL(value, "https://clinic.invalid");
      return u.origin === "https://clinic.invalid" && !/^\/(admin|portal)(\/|$)/i.test(u.pathname);
    } catch { return false; }
  }
  try {
    const u = new URL(value);
    return /^https:\/\//i.test(value) && u.protocol === "https:" && !!u.hostname && !u.username && !u.password &&
      !/^\/(admin|portal)(\/|$)/i.test(u.pathname);
  } catch { return false; }
}

export function normalizeService(body = {}) {
  const str = (key) => typeof body[key] === "string" ? body[key].trim() : "";
  const item = {
    title: str("title"), description: str("description"), url: str("url"),
    icon_class: str("icon_class"), button_text: str("button_text") || "前往使用",
    sort_order: Number(str("sort_order") || 0), is_active: body.is_active === "1" ? 1 : 0,
    open_new_tab: body.open_new_tab === "1" ? 1 : 0, is_featured: body.is_featured === "1" ? 1 : 0
  };
  const errors = [];
  if (!item.title || item.title.length > 80) errors.push("服務名稱必填，最多 80 字。");
  if (item.description.length > 500) errors.push("服務簡介最多 500 字。");
  if (item.button_text.length > 30) errors.push("按鈕文字最多 30 字。");
  if (!ICONS.some(([key]) => key === item.icon_class)) errors.push("請選擇有效的圖示。");
  if (!Number.isInteger(item.sort_order) || item.sort_order < 0 || item.sort_order > 9999) errors.push("排序須為 0 至 9999 的整數。");
  if (item.url.length > 2048 || (item.url && !validPublicUrl(item.url))) errors.push("網址須為 HTTPS 公開網址或站內路徑，不可使用管理後台路徑。");
  if (item.is_active && !item.url) errors.push("上架前請填入有效的服務網址。");
  return { item, errors };
}
