import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ejs from "ejs";
import { preserveEditableHtmlLines } from "../services/displayText.js";

const samples = [
  [
    "第一行\n第二行\r\n第三行\r第四行",
    "第一行<br>第二行<br>第三行<br>第四行"
  ],
  [
    "A\n\nB",
    "A<br><br>B"
  ],
  [
    "<strong>重要</strong>\n下一行",
    "<strong>重要</strong><br>下一行"
  ],
  [
    "A<br>\nB",
    "A<br>B"
  ],
  [
    "A\n<br>B",
    "A<br>B"
  ],
  [
    "<p>第一行</p>\n<p>第二行</p>",
    "<p>第一行</p>\n<p>第二行</p>"
  ],
  [
    "<a title=\"a\nb\">連結</a>\n下一行",
    "<a title=\"a\nb\">連結</a><br>下一行"
  ],
  [
    "&lt;script&gt;\n文字",
    "&lt;script&gt;<br>文字"
  ]
];
for (const [input, expected] of samples) {
  assert.equal(preserveEditableHtmlLines(input), expected);
}
assert.equal(preserveEditableHtmlLines(null), "");
assert.equal(preserveEditableHtmlLines("<ul>\n<li>項目</li>\n</ul>"), "<ul>\n<li>項目</li>\n</ul>");

const q = { title: "測試\n問題", category: "測試" };
const renderQas = (layout, data) => ejs.renderFile(path.resolve("views/qas", layout + ".ejs"), {q, data, preserveEditableHtmlLines});
const simple = await renderQas("simple", {body_html:"第一行\r\n第二行",footer_html:"提醒\n備註"});
assert.match(simple,/第一行<br>第二行/);
assert.match(simple,/提醒<br>備註/);
const list = await renderQas("list", {intro_html:"前言\n下一行",items:[{label:"項目",html:"內容\n下一行"}]});
assert.match(list,/前言<br>下一行/);
assert.match(list,/內容<br>下一行/);
const notice = await renderQas("notice", {main_html:"注意\n下一行",notice:{title:"提醒",items:["一\n二"]}});
assert.match(notice,/注意<br>下一行/);
assert.match(notice,/class="whitespace-pre-line">一\n二/);
const pricing = await renderQas("pricing", {intro_html:"前言\n說明",rows:[{name:"項目",price:"100",note:"附註\n下一行"}],pricing_note_html:"費用\n說明",footnote_html:"備註\n說明"});
assert.match(pricing,/前言<br>說明/);
assert.match(pricing,/費用<br>說明/);
assert.match(pricing,/備註<br>說明/);
assert.match(pricing,/whitespace-pre-line">附註\n下一行/);
const templates = ["views/pages/clinic.ejs","views/pages/clinic_time.ejs","views/pages/consult.ejs","views/pages/health_info.ejs","views/pages/health_post.ejs","views/pages/index.ejs","views/pages/news.ejs","views/pages/news_post.ejs","views/pages/service-detail.ejs","views/pages/services.ejs","views/pages/team.ejs","views/layouts/layout.ejs"];
for (const template of templates) {
  const filename = path.resolve(template);
  ejs.compile(fs.readFileSync(filename,"utf8"),{filename});
}
const escaped = ejs.render('<span class="whitespace-pre-line"><%= text %></span>',{text:"<script>\n文字"});
assert.ok(escaped.includes("&lt;script&gt;\n文字"));
console.log("Text line-break verification passed.");
