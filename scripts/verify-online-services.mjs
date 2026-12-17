import test from "node:test";
import assert from "node:assert/strict";
import { validPublicUrl, normalizeService } from "../services/onlineServiceValidation.js";

test("public link validation", () => {
  for (const url of ["https://example.org/login","https://example.org/flu","/consult","/services#weight"]) assert.equal(validPublicUrl(url), true, url);
  for (const url of ["javascript:alert(1)","http://example.org","//example.org","/\\evil.org","https://user:pass@example.org","/admin","/portal","https://example.org/admin/vaccine","/foo/../admin","/%2fexample.org","https://example.org/a b"]) assert.equal(validPublicUrl(url), false, url);
});
test("draft without URL remains valid but publishing needs a link", () => {
  const body = {title:"疫苗預約",icon_class:"fa-syringe",sort_order:"20",url:""};
  assert.deepEqual(normalizeService(body).errors,[]);
  assert.ok(normalizeService({...body,is_active:"1"}).errors.length);
  const result = normalizeService({...body,is_active:"1",url:"https://example.org/flu",is_featured:"1"});
  assert.deepEqual(result.errors,[]);
  assert.equal(result.item.is_featured,1);
});
test("invalid input is rejected", () => {
  assert.ok(normalizeService({title:"",icon_class:"bad",sort_order:"-1",url:"javascript:alert(1)"}).errors.length >= 4);
});
