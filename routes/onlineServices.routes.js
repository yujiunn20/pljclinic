import { Router } from "express";
import { randomBytes } from "node:crypto";
import { listOnlineServices, saveOnlineService, deleteOnlineService } from "../data/onlineServices.js";
import { ICONS, normalizeService } from "../services/onlineServiceValidation.js";

export async function renderOnlineServices(req, res, next) {
  try {
    res.render("pages/online-services", {
      title: "線上服務 - 培力佳診所", active: "online-services",
      description: "培力佳診所線上服務入口", onlineServices: await listOnlineServices({ publicOnly: true })
    });
  } catch (err) { next(err); }
}

export const onlineServicesAdmin = Router();
async function renderAdmin(req, res, { errors = [], draft = null, editId = null, status = 200 } = {}) {
  req.session.onlineServicesCsrf ||= randomBytes(32).toString("hex");
  const onlineServices = await listOnlineServices();
  res.status(status).render("admin/online-services", {
    layout: "layouts/admin-layout", title: "線上服務管理", active: "online-services",
    onlineServices, icons: ICONS, csrfToken: req.session.onlineServicesCsrf,
    saved: req.query.saved === "1", errors, draft, editId
  });
}
onlineServicesAdmin.use((req,res,next) => {
  res.set("Cache-Control", "no-store");
  if (req.method === "POST" && (!req.session.onlineServicesCsrf || req.body?._csrf !== req.session.onlineServicesCsrf)) {
    return res.status(403).send("表單驗證失敗，請重新整理後再試。");
  }
  next();
});
onlineServicesAdmin.get("/", async (req,res,next) => {
  try { await renderAdmin(req,res); } catch (err) { next(err); }
});
function parseId(value) {
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
}
async function save(req,res,next,id = null) {
  try {
    const { item, errors } = normalizeService(req.body);
    if (errors.length) return await renderAdmin(req,res,{ errors, draft:item, editId:id, status:400 });
    const result = await saveOnlineService(id,item);
    if (id !== null && !result.changes) return res.status(404).send("找不到服務");
    res.redirect("/admin/online-services?saved=1");
  } catch (err) { next(err); }
}
onlineServicesAdmin.post("/", (req,res,next) => save(req,res,next));
onlineServicesAdmin.post("/:id", (req,res,next) => {
  const id = parseId(req.params.id);
  if (id === null) return res.status(404).send("找不到服務");
  return save(req,res,next,id);
});
onlineServicesAdmin.post("/:id/delete", async (req,res,next) => {
  try {
    const id = parseId(req.params.id);
    if (id === null) return res.status(404).send("找不到服務");
    const result = await deleteOnlineService(id);
    if (!result.changes) return res.status(404).send("找不到服務");
    res.redirect("/admin/online-services?saved=1");
  } catch (err) { next(err); }
});
