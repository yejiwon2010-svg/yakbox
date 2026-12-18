// 10분마다 모든 사람의 약을 확인해요.
// 1) 정해 둔 먹을 시간이 되면 "먹을 시간이에요" 알림 (이미 먹었다고 체크했으면 안 보내요)
// 2) 아침 9시가 지나면 하루 한 번, 버릴 날이 오늘·내일인 약 알림
// GitHub Actions가 실행해요. 관리자 키는 GitHub 비밀(FIREBASE_SERVICE_ACCOUNT)에서만 읽어요.
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";

const SITE = "https://yejiwon2010-svg.github.io/yakbox/";
const DRY = process.env.DRY_RUN === "1";
const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || "").trim();
if (!raw) { console.error("FIREBASE_SERVICE_ACCOUNT 비밀이 비어 있어요. GitHub → Settings → Secrets and variables → Actions → Repository secrets에 넣어 주세요."); process.exit(1); }
let key; try { key = JSON.parse(raw); } catch { console.error("FIREBASE_SERVICE_ACCOUNT 내용이 JSON 모양이 아니에요. .json 파일 내용을 처음 { 부터 마지막 } 까지 전부 붙여 넣어 주세요."); process.exit(1); }
initializeApp({ credential: cert(key) });
const db = getFirestore(), fcm = getMessaging();

// 사이트(index.html)의 limit()과 같은 계산이에요. TZ=Asia/Seoul로 실행해요.
const parse = s => { if (!s) return null; const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
function endOf(m) {
  let end = parse(m.exp);
  const op = parse(m.opened), days = Number(m.days) || 0;
  if (op && days > 0) { const o = new Date(op); o.setDate(o.getDate() + days - 1); if (!end || o < end) end = o; }
  const tm = Number(m.term) || 0, from = parse(m.estFrom || m.opened);
  if (tm > 0 && from) { const o = new Date(from); o.setMonth(o.getMonth() + tm); o.setDate(o.getDate() - 1); if (!end || o < end) end = o; }
  return end;
}
const now = new Date();
const today = new Date(now); today.setHours(0, 0, 0, 0);
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const tKey = ymd(today);
const SLOTS = [{ id: "morning", name: "아침", h: 8 }, { id: "lunch", name: "점심", h: 12 }, { id: "dinner", name: "저녁", h: 18 }, { id: "bed", name: "자기 전", h: 22 }];
const slotAt = (m, s) => m.at?.[s.id] || String(s.h).padStart(2, "0") + ":00";
const WINDOW = 60; // 정한 시간부터 60분 안에 한 번 보내요 (GitHub 실행이 조금 늦어도 괜찮게)
const short = n => String(n).replace(/\(.*?\)/g, "").trim();
const cut = new Date(today); cut.setDate(cut.getDate() - 3); const cutKey = ymd(cut);

async function push(tokSnap, title, body, tag) {
  const tokens = tokSnap.docs.map(d => d.data().token).filter(Boolean);
  if (DRY) { console.log("[DRY]", tokens.length, "기기:", title, "/", body); return 0; }
  const res = await fcm.sendEachForMulticast({
    tokens,
    notification: { title, body },
    webpush: { fcmOptions: { link: SITE }, notification: { icon: SITE + "icon-192.png", tag } },
  });
  // 더 이상 안 쓰는 기기는 지워요
  await Promise.all(res.responses.map((r, i) =>
    !r.success && /registration-token-not-registered|invalid-argument|invalid-registration-token/.test(r.error?.code || "")
      ? tokSnap.docs[i].ref.delete() : null));
  return res.successCount;
}

let sent = 0, users = 0;
for (const userRef of await db.collection("users").listDocuments()) {
  const tokSnap = await userRef.collection("tokens").get();
  if (tokSnap.empty) continue;
  users++;
  const meds = (await userRef.collection("meds").get()).docs.map(d => d.data());
  const sentCol = userRef.collection("sent");
  const was = new Set((await sentCol.where("d", ">=", cutKey).get()).docs.map(d => d.id));
  const mark = id => DRY ? null : sentCol.doc(id).set({ d: tKey, at: Date.now() });

  // 1) 먹을 시간
  const due = new Map(); // 시간 이름 → 약 이름들
  const marks = [];
  for (const m of meds) {
    if (!Array.isArray(m.times) || !m.times.length || !m.id) continue;
    if (m.doseUntil && m.doseUntil < tKey) continue;
    const e = endOf(m); if (e && e < today) continue; // 버릴 날이 지난 약은 빼요
    const taken = m.taken?.[tKey] || [];
    for (const s of SLOTS) {
      if (!m.times.includes(s.id) || taken.includes(s.id)) continue;
      const [h, mi] = slotAt(m, s).split(":").map(Number);
      const at = new Date(today); at.setHours(h, mi || 0, 0, 0);
      const late = (now - at) / 6e4;
      const id = `${tKey}_${m.id}_${s.id}`;
      if (late < 0 || late >= WINDOW || was.has(id)) continue;
      const k = s.name;
      due.set(k, [...(due.get(k) || []), short(m.name) + (m.dose ? ` ${m.dose}` : "")]);
      marks.push(id);
    }
  }
  if (due.size) {
    const body = [...due].map(([k, ns]) => `${k}: ${ns.join(", ")}`).join("\n") + "\n먹고 나서 사이트에서 체크해 주세요.";
    sent += await push(tokSnap, "💊 약 먹을 시간이에요", body, "dose-" + tKey);
    await Promise.all(marks.map(mark));
  }

  // 2) 버릴 날 (아침 9시 이후 하루 한 번)
  const expId = `${tKey}_exp`;
  if (now.getHours() >= 9 && !was.has(expId)) {
    const soon = [], nowL = [];
    for (const m of meds) {
      const e = endOf(m); if (!e) continue;
      const left = Math.round((e - today) / 864e5);
      if (left === 1) soon.push(m.name); else if (left === 0) nowL.push(m.name);
    }
    if (soon.length || nowL.length) {
      const j = a => a.map(short).join(", ");
      const body = [nowL.length && `오늘까지: ${j(nowL)}`, soon.length && `내일까지: ${j(soon)}`].filter(Boolean).join("\n")
        + "\n폐의약품 수거함에 버려 주세요.";
      sent += await push(tokSnap, "💊 약 버릴 날 알림", body, "exp-" + tKey);
    }
    await mark(expId);
  }

  // 오래된 기록 지우기
  if (!DRY) {
    const old = await sentCol.where("d", "<", cutKey).limit(200).get();
    await Promise.all(old.docs.map(d => d.ref.delete()));
  }
}
console.log(`${now.toLocaleString("ko-KR")} · 알림 켠 사람 ${users}명, 보낸 알림 ${sent}개`);
