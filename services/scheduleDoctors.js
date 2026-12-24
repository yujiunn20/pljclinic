const palette = [
  ["#e8f5ef", "#146449", "#70b89b"],
  ["#eaf2ff", "#244b90", "#8baeea"],
  ["#f4eefe", "#65419b", "#b29adf"],
  ["#fff0e5", "#974713", "#e8ae83"],
  ["#fceaf2", "#92395e", "#dc9eb9"],
  ["#e5f7fa", "#126574", "#7dbfc9"],
  ["#f2f4dc", "#515e17", "#b0bb69"],
  ["#fcebea", "#9b3731", "#e4a19d"],
];
const normalize = value => String(value || "").normalize("NFKC").replace(/\s+/g, "");
const rolePattern = /(?:醫師|醫生|院長|副院長|主任)$/u;
const baseName = value => normalize(value).replace(rolePattern, "");
const isActive = m => Number(m.is_active) === 1;
const validId = m => Number.isSafeInteger(Number(m.id)) && Number(m.id) > 0;

export function resolveScheduleDoctor(item, members) {
  if (item.item_kind !== "doctor") return null;
  if (item.team_member_id != null) {
    return members.find(m => isActive(m) && Number(m.id) === Number(item.team_member_id)) || null;
  }
  const label = normalize(item.item_name);
  const exact = members.filter(m => isActive(m) && label && baseName(m.name) === baseName(label));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;

  // A surname + job title can match only a uniquely identified active member
  // whose stored job title agrees (e.g. 吳院長). Never guess from surname alone.
  const match = label.match(/^([\p{Script=Han}])((?:副)?院長|主任|醫師|醫生)$/u);
  if (!match) return null;
  const [, surname, role] = match;
  const candidates = members.filter(m => {
    if (!isActive(m) || !baseName(m.name).startsWith(surname)) return false;
    const titles = [m.job_title, m.role_title, m.job_type].map(normalize);
    return titles.some(title => title === role || (role === "醫生" && title === "醫師"));
  });
  return candidates.length === 1 ? candidates[0] : null;
}

function color(index) {
  if (index < palette.length) return palette[index];
  const hue = Math.round((index * 137.508) % 360);
  return [`hsl(${hue} 60% 94%)`, `hsl(${hue} 65% 26%)`, `hsl(${hue} 40% 65%)`];
}

export function buildScheduleDoctorDisplay(grid, teamMembers) {
  const members = (teamMembers || []).filter(validId).sort((a,b) => Number(a.id) - Number(b.id));
  const indexes = new Map(members.map((m,i) => [Number(m.id), i]));
  const cells = new Map();
  const legend = new Map();
  const unresolved = [...new Set((grid || []).filter(r => r.item_kind === "doctor" && r.item_name && r.item_style !== "off" && !resolveScheduleDoctor(r, members)).map(r => baseName(r.item_name)))].sort();
  for (const row of grid || []) {
    if (row.item_kind !== "doctor" || !row.item_name || row.item_style === "off") continue;
    const doctor = resolveScheduleDoctor(row, members);
    const key = doctor ? "member:" + doctor.id : "label:" + baseName(row.item_name);
    const index = doctor ? indexes.get(Number(doctor.id)) : members.length + unresolved.indexOf(baseName(row.item_name));
    const [bg, text, border] = color(index);
    const display = {
      name: doctor ? doctor.name : row.item_name,
      href: doctor ? "/team?id=" + Number(doctor.id) : null,
      css: `--doctor-bg:${bg};--doctor-text:${text};--doctor-border:${border}`,
    };
    cells.set(`${row.slot_key}|${row.dow}`, display);
    if (!legend.has(key)) legend.set(key, display);
  }
  return { cells, legend: [...legend.values()] };
}
