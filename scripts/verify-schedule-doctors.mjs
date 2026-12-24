import assert from "node:assert/strict";
import { buildScheduleDoctorDisplay, resolveScheduleDoctor } from "../services/scheduleDoctors.js";
import ejs from "ejs";
import path from "node:path";

const members = [
  {id:1,name:"吳小明",job_title:"院長",is_active:1},
  {id:2,name:"林小美",job_type:"醫師",is_active:1},
  {id:3,name:"陳小華",job_title:"醫師",is_active:0},
];
const row = (name, dow, extra = {}) => ({slot_key:"morning",dow,item_name:name,item_kind:"doctor",item_style:"normal",...extra});
const grid = [
  row("吳院長",1,{item_style:"special"}), row("吳小明醫師",2), row("林小美",3,{item_style:"special"}),
  row("代診",4,{team_member_id:2}), row("休診",5,{item_style:"off"}),
  row("全自費診療",6,{item_kind:"service",item_style:"special"}), row("陳小華",7,{team_member_id:3}),
];
const {cells,legend} = buildScheduleDoctorDisplay(grid,members);
assert.equal(cells.get("morning|1").href,"/team?id=1");
assert.equal(cells.get("morning|1").css,cells.get("morning|2").css);
assert.notEqual(cells.get("morning|1").css,cells.get("morning|3").css);
assert.equal(cells.get("morning|3").css,cells.get("morning|4").css);
assert.equal(cells.get("morning|7").href,null);
assert.equal(cells.has("morning|5"),false);
assert.equal(cells.has("morning|6"),false);
assert.equal(legend.length,3);
assert.equal(resolveScheduleDoctor(row("吳院長",1), [...members,{id:4,name:"吳小華",job_title:"院長",is_active:1}]),null);
assert.equal(resolveScheduleDoctor(row("吳小明",1,{team_member_id:999}),members),null);
assert.equal(resolveScheduleDoctor(row("吳小明",1,{item_kind:"service"}),members),null);
const gridBySlot={morning:{},afternoon:{},evening:{}};
for(const r of grid) gridBySlot[r.slot_key][r.dow]={name:r.item_name,style:r.item_style,doctor:cells.get(r.slot_key+"|"+r.dow),note:""};
const renderSchedule=()=>ejs.renderFile(path.resolve("views/pages/clinic_time.ejs"),{
  announcement:null,announcementImages:[],weekTitle:"測試",startDate:"2026-12-21",
  slots:[],gridBySlot,doctorLegend:legend,notes:[],showLiveProgress:false
});
const html=await renderSchedule();
assert.match(html,/href="\/team\?id=1"/);
assert.match(html,/href="\/team\?id=2"/);
assert.doesNotMatch(html,/href="\/team\?id=3"/);
assert.match(html,/查看醫師介紹/);
// The special style controls appearance, not the medical service description.
assert.doesNotMatch(html,/特殊門診/);
assert.match(html,/全自費診療/);
// A note explicitly entered in the admin interface must still be displayed.
gridBySlot.morning[1].note="特殊門診\n請先預約";
const withNote=await renderSchedule();
assert.equal((withNote.match(/特殊門診/g)||[]).length,1);
assert.match(withNote,/特殊門診\n請先預約/);
assert.match(html,/休診/);
console.log("Schedule doctor verification passed.");
