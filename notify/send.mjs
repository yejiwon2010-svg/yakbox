// 매일 아침 모든 사람의 약을 확인해서, 버릴 날이 내일이거나 오늘이면 휴대폰으로 알림을 보내요.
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
const today = new Date(); today.setHours(0, 0, 0, 0);

let sent = 0, users = 0;
for (const userRef of await db.collection("users").listDocuments()) {
  const tokSnap = await userRef.collection("tokens").get();
  if (tokSnap.empty) continue;
  users++;
  const meds = (await userRef.collection("meds").get()).docs.map(d => d.data());
  const soon = [], now = [];
  for (const m of meds) {
    const e = endOf(m); if (!e) continue;
    const left = Math.round((e - today) / 864e5);
    if (left === 1) soon.push(m.name); else if (left === 0) now.push(m.name);
  }
  if (!soon.length && !now.length) continue;
  const short = a => a.map(n => n.replace(/\(.*?\)/g, "").trim()).join(", ");
  const body = [now.length && `오늘까지: ${short(now)}`, soon.length && `내일까지: ${short(soon)}`].filter(Boolean).join("\n")
    + "\n폐의약품 수거함에 버려 주세요.";
  const tokens = tokSnap.docs.map(d => d.data().token).filter(Boolean);
  if (DRY) { console.log("[DRY]", tokens.length, "기기에 보낼 내용:", body); continue; }
  const res = await fcm.sendEachForMulticast({
    tokens,
    notification: { title: "💊 약 버릴 날 알림", body },
    webpush: { fcmOptions: { link: SITE }, notification: { icon: SITE + "icon-192.png" } },
  });
  sent += res.successCount;
  // 더 이상 안 쓰는 기기는 지워요
  await Promise.all(res.responses.map((r, i) =>
    !r.success && /registration-token-not-registered|invalid-argument|invalid-registration-token/.test(r.error?.code || "")
      ? tokSnap.docs[i].ref.delete() : null));
}
console.log(`알림 켠 사람 ${users}명, 보낸 알림 ${sent}개`);
