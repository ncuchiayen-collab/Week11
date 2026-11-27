import {
  addDoc, collection, deleteDoc, doc, getDocsFromServer, serverTimestamp, updateDoc
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { db } from "./firebase-config.js";


export const EVENT_CATEGORIES = Object.freeze(["工作", "個人", "健康", "學習", "家庭", "其他"]);
const MAX_TITLE = 120;
const MAX_LOCATION = 200;
const MAX_DESCRIPTION = 4000;

function userEvents(uid) {
  if (!db) throw new Error("Firestore 尚未初始化。");
  if (!uid || typeof uid !== "string") throw new Error("登入狀態已失效，請重新登入。");
  return collection(db, "users", uid, "events");
}

// field 供表單把錯誤訊息關聯到對應欄位。
function invalid(field, message) { return Object.assign(new Error(message), { field }); }

function validateEvent(input, uid) {
  const title = String(input.title || "").trim();
  const location = String(input.location || "").trim();
  const description = String(input.description || "").trim();
  const startAt = input.startAt instanceof Date ? input.startAt : new Date(input.startAt);
  const endAt = input.endAt instanceof Date ? input.endAt : new Date(input.endAt);
  if (!title || title.length > MAX_TITLE) throw invalid("title", `標題需為 1–${MAX_TITLE} 個字元。`);
  if (!EVENT_CATEGORIES.includes(input.category)) throw invalid("category", "請選擇有效的行程分類。");
  if (Number.isNaN(startAt.getTime())) throw invalid("startAt", "請輸入有效的開始時間。");
  if (Number.isNaN(endAt.getTime())) throw invalid("endAt", "請輸入有效的結束時間。");
  if (endAt <= startAt) throw invalid("endAt", "結束時間必須晚於開始時間。");
  if (location.length > MAX_LOCATION) throw invalid("location", `地點不可超過 ${MAX_LOCATION} 個字元。`);
  if (description.length > MAX_DESCRIPTION) throw invalid("description", `描述不可超過 ${MAX_DESCRIPTION} 個字元。`);
  return {
    title, category: input.category, startAt, endAt, allDay: Boolean(input.allDay),
    location, description, ownerId: uid
  };
}

export async function listEvents(uid) {
  // 首版不支援離線模式：強制向伺服器讀取，連線失敗才不會被當成「沒有行程」。
  const snapshot = await getDocsFromServer(userEvents(uid));
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
    .sort((a, b) => a.startAt.toMillis() - b.startAt.toMillis());
}

export async function createEvent(uid, input) {
  const data = validateEvent(input, uid);
  const ref = await addDoc(userEvents(uid), {
    ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp()
  });
  return ref.id;
}

export async function updateEvent(uid, eventId, input) {
  if (!eventId) throw new Error("找不到要更新的行程。");
  const data = validateEvent(input, uid);
  delete data.ownerId;
  await updateDoc(doc(userEvents(uid), eventId), {
    ...data, updatedAt: serverTimestamp()
  });
}

export async function removeEvent(uid, eventId) {
  if (!eventId) throw new Error("找不到要刪除的行程。");
  await deleteDoc(doc(userEvents(uid), eventId));
}
