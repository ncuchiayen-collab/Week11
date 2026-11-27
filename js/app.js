import { appCheckInitError, firebaseAiAvailable, firebaseConfigMessage, firebaseConfigReady, firebaseInitError, firebaseReady } from "./firebase-config.js";
import { signInWithGoogle, signOutUser, watchAuthState } from "./auth.js";
import { createEvent, EVENT_CATEGORIES, listEvents, removeEvent, updateEvent } from "./firestore.js";
import { askAssistant, purgeConversations, readConversation } from "./ai-assistant.js";

const $ = (selector) => document.querySelector(selector);
const authPanel = $("#auth-panel"), workspacePanel = $("#workspace-panel");
const signInButton = $("#sign-in-button"), signInLabel = $("#sign-in-label"), signOutButton = $("#sign-out-button");
const authMessage = $("#auth-message"), accountLabel = $("#account-label"), userName = $("#user-name"), userInitial = $("#user-initial");
const workspaceStatus = $("#workspace-status"), eventsStatus = $("#events-status");
const calendarView = $("#calendar-view"), listView = $("#list-view"), calendarToolbar = $("#calendar-toolbar");
const eventDialog = $("#event-dialog"), eventForm = $("#event-form"), formError = $("#event-form-error");
const detailDialog = $("#detail-dialog"), detailError = $("#detail-error");
let detailEvent = null;
const aiLog = $("#ai-log"), aiForm = $("#ai-form"), aiQuestion = $("#ai-question"), aiStatus = $("#ai-status");
let aiSequence = 0;
const AI_UNAVAILABLE = "此網站目前未開放 AI 提問（尚未完成 App Check 設定），不會傳送任何行程資料。行程功能可正常使用。";
function setAiBusy(busy) { $("#ai-send-button").disabled = busy || !firebaseAiAvailable; for (const chip of document.querySelectorAll(".ai-chip")) chip.disabled = busy || !firebaseAiAvailable; aiQuestion.disabled = !firebaseAiAvailable; $("#ai-clear-button").disabled = false; aiLog.setAttribute("aria-busy", String(busy)); }
function aiMessage(role, text) {
  const item = document.createElement("div"); item.className = role === "user" ? "ai-message is-user" : "ai-message";
  const author = document.createElement("strong"); author.textContent = role === "user" ? "你" : "小幫手";
  const body = document.createElement("span"); body.textContent = text;
  item.append(author, body); return item;
}
function renderConversation(uid) {
  aiLog.replaceChildren(...(uid ? readConversation(uid) : []).map((message) => aiMessage(message.role, message.text)));
  aiLog.scrollTop = aiLog.scrollHeight;
}
// 清掉畫面上的對話與進行中的提問；keepUid 以外的暫存對話一併刪除。
function resetAssistant(keepUid = null) {
  aiSequence += 1; aiController?.abort(); aiController = null; purgeConversations(keepUid); aiForm.reset(); aiStatus.textContent = firebaseAiAvailable ? "" : AI_UNAVAILABLE; setAiBusy(false); renderConversation(keepUid);
}
let currentUid = null, authReady = false, events = [], activeEventId = null;
let displayMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let selectedDate = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
let viewMode = "calendar", loading = false, loadError = "";
// session：登入身分每次清除就遞增；loadSequence／formToken 用來丟棄過期的非同步結果。
let session = 0, loadSequence = 0, formToken = 0;
let renderedDay = new Date().toDateString();
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const COUNT_DURATION_MS = 600, SLIDE_DURATION_MS = 300, EASE_EMPHASIZED = "cubic-bezier(.16, 1, .3, 1)";
const metricFrames = new Map();
// 進場：工作區區塊依序淡入上移，總長 0.4 秒內；僅登入後首次播放。
const ENTER_DURATION_MS = 200, STAGGER_MS = 50, MAX_STAGGER_STEPS = 4;
let entrancePlayed = false, entrance = [], aiController = null;
function playEntrance() {
  if (entrancePlayed || reducedMotion.matches || document.hidden) return;
  entrancePlayed = true;
  entrance = [...document.querySelectorAll(".workspace-heading, .metric-card, .planner-toolbar, .planner-panel")].map((node, index) => node.animate(
    [{ opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "translateY(0)" }],
    { duration: ENTER_DURATION_MS, delay: Math.min(index, MAX_STAGGER_STEPS) * STAGGER_MS, easing: EASE_EMPHASIZED, fill: "backwards" }));
}

function setMessage(message, tone = "error") { authMessage.textContent = message; authMessage.dataset.tone = tone; }
function setFormBusy(busy) { for (const button of [eventForm.querySelector("[type=submit]"), $("#delete-event-button"), $("#detail-edit-button"), $("#detail-delete-button")]) button.disabled = busy; }
function clearFieldError(control) { control.removeAttribute("aria-invalid"); control.removeAttribute("aria-describedby"); }
function markFieldError(name) {
  const control = name && eventForm.elements[name]; if (!control) return;
  control.setAttribute("aria-invalid", "true"); control.setAttribute("aria-describedby", formError.id); control.focus();
}
function clearFieldErrors() { Array.from(eventForm.elements).forEach(clearFieldError); }
function fillDetail(event) {
  detailEvent = event; detailError.textContent = "";
  $("#detail-title").textContent = event?.title || "";
  $("#detail-category").textContent = event?.category || "";
  $("#detail-time").textContent = event ? eventRange(event) : "";
  $("#detail-location").textContent = event ? event.location || "未填寫" : "";
  $("#detail-description").textContent = event ? event.description || "未填寫" : "";
}
// 讓對話框由觸發它的按鈕位置展開；沒有觸發按鈕時從略下方出現。
function setDialogOrigin(dialog) {
  const trigger = document.activeElement, rect = trigger instanceof HTMLButtonElement ? trigger.getBoundingClientRect() : null;
  dialog.style.setProperty("--from-x", rect ? `${Math.round(rect.left + rect.width / 2 - window.innerWidth / 2)}px` : "0px");
  dialog.style.setProperty("--from-y", rect ? `${Math.round(rect.top + rect.height / 2 - window.innerHeight / 2)}px` : "16px");
}
function openDetail(event) {
  setDialogOrigin(detailDialog);
  formToken += 1; setFormBusy(false); $("#action-status").textContent = "";
  fillDetail(event); detailDialog.showModal(); $("#close-detail-dialog").focus();
}
function clearUidState(uid) {
  session += 1; loadSequence += 1; formToken += 1;
  events = []; loading = false; loadError = ""; activeEventId = null;
  if (eventDialog.open) eventDialog.close();
  if (detailDialog.open) detailDialog.close();
  fillDetail(null);
  eventForm.reset(); clearFieldErrors(); formError.textContent = ""; setFormBusy(false);
  $("#event-search").value = ""; $("#category-filter").value = ""; $("#action-status").textContent = "";
  userName.textContent = ""; userInitial.textContent = ""; accountLabel.textContent = "";
  resetAssistant();
  const now = new Date();
  displayMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  selectedDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  viewMode = "calendar";
  resetMotion();
  if (uid) {
    try { for (let i = sessionStorage.length - 1; i >= 0; i -= 1) if (sessionStorage.key(i)?.includes(uid)) sessionStorage.removeItem(sessionStorage.key(i)); } catch { /* UI data is still cleared. */ }
  }
  renderEvents();
}
function renderSignedOut() {
  authPanel.hidden = false; workspacePanel.hidden = true; signOutButton.hidden = true;
  accountLabel.textContent = "尚未登入"; signInLabel.textContent = "使用 Google 帳號登入";
  signInButton.disabled = !firebaseReady || !authReady;
}
function friendlyError(error) {
  const code = error?.code || "";
  if (code === "permission-denied") return "Firestore 拒絕這項操作。請確認帳號與安全規則設定。";
  if (code === "unavailable" || code === "failed-precondition") return "Firestore 目前無法連線，請稍後重試。";
  return error?.message || "行程操作失敗，請稍後再試。";
}
function renderSignedIn(user) {
  authPanel.hidden = true; workspacePanel.hidden = false; signOutButton.hidden = false;
  accountLabel.textContent = user.email || "已登入";
  userName.textContent = user.displayName || user.email || "已登入";
  userInitial.textContent = (user.displayName || user.email || "U").trim().charAt(0).toUpperCase();
  playEntrance();
  // 登入前的空畫面不算「看過」，登入後的第一個空狀態仍播放插畫動畫。
  delete listView.dataset.emptyKey; delete $("#day-agenda").dataset.emptyKey;
  workspaceStatus.textContent = appCheckInitError && firebaseAiAvailable ? `${appCheckInitError} Firestore 資料功能不依賴 App Check。` : "";
}
function monthStart(date) { return new Date(date.getFullYear(), date.getMonth(), 1); }
function overlaps(event, start, end) { const a = event.startAt?.toDate?.() || new Date(event.startAt); const b = event.endAt?.toDate?.() || new Date(event.endAt); return a < end && b > start; }
function dateLabel(date, options = { year: "numeric", month: "long", day: "numeric", weekday: "short" }) { return new Intl.DateTimeFormat("zh-TW", options).format(date); }
function eventStart(event) { return event.startAt?.toDate?.() || new Date(event.startAt); }
function eventEnd(event) { return event.endAt?.toDate?.() || new Date(event.endAt); }
function localInputValue(date) { const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60000); return shifted.toISOString().slice(0, 16); }
function localDateValue(date) { return localInputValue(date).slice(0, 10); }
function addDays(date, days) { const next = new Date(date); next.setDate(next.getDate() + days); return next; }
function timeLabel(date) { return new Intl.DateTimeFormat("zh-TW", { hour: "2-digit", minute: "2-digit" }).format(date); }
function eventRange(event) {
  const start = eventStart(event), end = eventEnd(event);
  const short = (date) => dateLabel(date, { month: "numeric", day: "numeric", weekday: "short" });
  // 全天行程的 endAt 是不包含的下一日 00:00，顯示時退回最後一天。
  const lastDay = new Date(end.getTime() - 1);
  const sameDay = start.toDateString() === lastDay.toDateString();
  if (event.allDay) return sameDay ? `${short(start)} 全天` : `${short(start)} – ${short(lastDay)} 全天`;
  if (start.toDateString() === end.toDateString()) return `${short(start)} ${timeLabel(start)} – ${timeLabel(end)}`;
  return `${short(start)} ${timeLabel(start)} – ${short(end)} ${timeLabel(end)}`;
}
function hasFilters() { return Boolean($("#event-search").value || $("#category-filter").value); }
function clearFilters() { $("#event-search").value = ""; $("#category-filter").value = ""; renderEvents(); $("#event-search").focus(); }
function filteredEvents() {
  const needle = $("#event-search").value.trim().toLocaleLowerCase();
  const category = $("#category-filter").value;
  return events.filter((event) => (!category || event.category === category) && (!needle || [event.title, event.location, event.description].some((value) => String(value || "").toLocaleLowerCase().includes(needle))));
}
function updateMetrics() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
  const weekStart = new Date(today); weekStart.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const weekEnd = new Date(weekStart); weekEnd.setDate(weekEnd.getDate() + 7);
  const monthStartDate = new Date(today.getFullYear(), today.getMonth(), 1);
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  const count = (start, end) => (loading || loadError) ? null : events.filter((event) => overlaps(event, start, end)).length;
  setMetric("month", count(monthStartDate, monthEnd));
  setMetric("week", count(weekStart, weekEnd));
  setMetric("today", count(today, tomorrow));
}
function stopMetric(name) { const running = metricFrames.get(name); if (running) { cancelAnimationFrame(running.frame); clearTimeout(running.timer); metricFrames.delete(name); } }
// 畫面數字滾動到新值（僅供視覺）；輔助技術讀取旁邊的最終值。value 為 null 代表載入中或失敗。
function setMetric(name, value) {
  const visual = $(`#metric-${name}`), text = $(`#metric-${name}-text`), card = visual.closest(".metric-card");
  if (value === null) { stopMetric(name); visual.textContent = text.textContent = "–"; return; }
  text.textContent = value;
  if (metricFrames.get(name)?.target === value) return;
  stopMetric(name);
  const known = visual.dataset.value !== undefined, from = known ? Number(visual.dataset.value) : 0;
  visual.dataset.value = value;
  if (known && from !== value) { card.classList.remove("is-updated"); void card.offsetWidth; card.classList.add("is-updated"); }
  if (from === value || reducedMotion.matches || document.hidden) { visual.textContent = value; return; }
  const finish = () => { stopMetric(name); visual.textContent = value; };
  const running = { target: value, frame: 0, timer: setTimeout(finish, COUNT_DURATION_MS + 100) };
  metricFrames.set(name, running);
  const startedAt = performance.now();
  const step = (now) => {
    const progress = Math.min(1, Math.max(0, (now - startedAt) / COUNT_DURATION_MS));
    if (progress === 1) { finish(); return; }
    visual.textContent = Math.round(from + (value - from) * (1 - (1 - progress) ** 3));
    running.frame = requestAnimationFrame(step);
  };
  visual.textContent = from; running.frame = requestAnimationFrame(step);
}
function clearSlide() { for (const ghost of document.querySelectorAll(".stage-ghost")) ghost.remove(); for (const node of [calendarView, listView, $("#calendar-month-title")]) node.getAnimations().forEach((animation) => animation.cancel()); }
// 換帳號或登出：停止動畫，且不從前一帳號的數字開始滾動。
function resetMotion() {
  clearSlide(); entrance.forEach((animation) => animation.cancel()); entrance = []; entrancePlayed = false;
  for (const name of ["month", "week", "today"]) { stopMetric(name); const visual = $(`#metric-${name}`); delete visual.dataset.value; visual.closest(".metric-card").classList.remove("is-updated"); }
}
// 切換月份：舊畫面往反方向淡出，新畫面依時間方向滑入。
function changeMonth(month, date) {
  const direction = Math.sign(monthStart(month) - monthStart(displayMonth));
  clearSlide();
  const view = viewMode === "calendar" ? calendarView : listView;
  const animate = direction !== 0 && !reducedMotion.matches && view.offsetParent !== null;
  let ghost = null;
  if (animate) {
    ghost = view.cloneNode(true); ghost.removeAttribute("id"); ghost.classList.add("stage-ghost"); ghost.inert = true; ghost.setAttribute("aria-hidden", "true");
  }
  displayMonth = monthStart(month); selectedDate = date; renderEvents();
  if (!animate) return;
  view.after(ghost);
  const timing = { duration: SLIDE_DURATION_MS, easing: EASE_EMPHASIZED };
  ghost.animate([{ opacity: 1, transform: "translateX(0)" }, { opacity: 0, transform: `translateX(${-40 * direction}%)` }], { ...timing, fill: "forwards" }).finished.then(() => ghost.remove(), () => ghost.remove());
  view.animate([{ opacity: 0, transform: `translateX(${40 * direction}%)` }, { opacity: 1, transform: "translateX(0)" }], timing);
  $("#calendar-month-title").animate([{ opacity: 0, transform: `translateY(${12 * direction}px)` }, { opacity: 1, transform: "translateY(0)" }], timing);
}
function shiftMonth(offset) { const month = new Date(displayMonth.getFullYear(), displayMonth.getMonth() + offset, 1); changeMonth(month, month); }
function eventButton(event, compact = false) {
  const button = document.createElement("button"); button.type = "button"; button.className = compact ? "calendar-event-item" : "event-card";
  const time = event.allDay ? "全天" : timeLabel(eventStart(event));
  const title = document.createElement("strong"); title.textContent = event.title;
  const meta = document.createElement("span"); meta.textContent = `${time} · ${event.category}`;
  button.append(title, meta); button.setAttribute("aria-label", `${event.title}，${time}，${event.category}`); button.addEventListener("click", () => openDetail(event)); return button;
}
function renderCalendar(items) {
  calendarView.replaceChildren();
  const weekdays = ["一", "二", "三", "四", "五", "六", "日"];
  for (const day of weekdays) { const label = document.createElement("span"); label.className = "calendar-weekday"; label.textContent = day; calendarView.append(label); }
  const first = monthStart(displayMonth), offset = (first.getDay() + 6) % 7;
  const start = new Date(first); start.setDate(first.getDate() - offset);
  for (let i = 0; i < 42; i += 1) {
    const date = new Date(start); date.setDate(start.getDate() + i);
    const cell = document.createElement("div"); cell.className = "calendar-day";
    if (date.getMonth() !== displayMonth.getMonth()) cell.classList.add("is-outside-month");
    if (date.toDateString() === selectedDate.toDateString()) cell.classList.add("is-selected");
    const number = document.createElement("button"); number.type = "button"; number.className = "calendar-day-number"; number.textContent = date.getDate();
    number.setAttribute("aria-label", dateLabel(date)); number.setAttribute("aria-pressed", String(date.toDateString() === selectedDate.toDateString()));
    const head = document.createElement("div"); head.className = "calendar-day-head"; head.append(number); cell.append(head);
    // 滑鼠捷徑：與常駐的「在這天新增」功能相同，因此不進入 Tab 順序與輔助技術。
    const quick = document.createElement("button"); quick.type = "button"; quick.className = "calendar-quick-add"; quick.textContent = "+"; quick.title = "在這天新增"; quick.tabIndex = -1; quick.setAttribute("aria-hidden", "true");
    quick.addEventListener("click", (clickEvent) => { clickEvent.stopPropagation(); selectDate(date); openEvent(); });
    cell.append(quick);
    const isToday = date.toDateString() === new Date().toDateString();
    if (isToday) { cell.classList.add("is-today"); number.setAttribute("aria-current", "date"); const label = document.createElement("span"); label.className = "calendar-today-label"; label.textContent = "今天"; label.setAttribute("aria-hidden", "true"); head.append(label); }
    const dayEvents = items.filter((event) => overlaps(event, date, addDays(date, 1)));
    number.setAttribute("aria-label", `${dateLabel(date)}${isToday ? "，今天" : ""}，${dayEvents.length} 筆行程`);
    dayEvents.slice(0, 3).forEach((event) => cell.append(eventButton(event, true)));
    if (dayEvents.length > 3) { const more = document.createElement("span"); more.className = "calendar-more"; more.textContent = `+${dayEvents.length - 3} 筆`; cell.append(more); }
    // 整格都可點選（觸控）；鍵盤使用日期按鈕。行程按鈕保留自己的點擊行為。
    cell.addEventListener("click", (clickEvent) => { if (!clickEvent.target.closest(".calendar-event-item")) selectDate(date); });
    calendarView.append(cell);
  }
  $("#calendar-month-title").textContent = dateLabel(displayMonth, { year: "numeric", month: "long" });
}
function selectDate(date) {
  changeMonth(date, date);
  const number = calendarView.querySelector(".is-selected .calendar-day-number");
  number?.focus();
  if (reducedMotion.matches) return;
  const timing = { duration: SLIDE_DURATION_MS, easing: EASE_EMPHASIZED };
  number?.animate([{ transform: "scale(.8)" }, { transform: "scale(1.05)", offset: .65 }, { transform: "scale(1)" }], timing);
  $("#day-agenda").animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }], timing);
}
function eventRow(event) {
  const card = document.createElement("article"); card.className = "event-list-row"; card.append(eventButton(event));
  const time = document.createElement("span"); time.textContent = eventRange(event); card.append(time); return card;
}
// 空狀態插畫只在內容第一次變成這個空狀態時播放，打字搜尋等重繪不重播。
function emptyState(container, key, text, action) {
  const empty = document.createElement("div"); empty.className = "empty-state";
  if (container.dataset.emptyKey !== key && !container.hidden) { empty.classList.add("is-animated"); container.dataset.emptyKey = key; }
  const message = document.createElement("p"); message.textContent = text;
  empty.append($("#empty-art").content.cloneNode(true), message);
  if (action) { const button = document.createElement("button"); button.type = "button"; button.className = "button button-quiet"; button.textContent = action.label; button.addEventListener("click", action.run); empty.append(button); }
  return empty;
}
function renderSection(container, title, items, emptyText, action) {
  container.replaceChildren();
  const heading = document.createElement("h2"); heading.textContent = title; container.append(heading);
  if (!items.length && !loading && !loadError) container.append(emptyState(container, `${title}|${emptyText}`, emptyText, action));
  else if (items.length) delete container.dataset.emptyKey;
  items.forEach((event) => container.append(eventRow(event)));
}
function renderList(items) {
  const monthEnd = new Date(displayMonth.getFullYear(), displayMonth.getMonth() + 1, 1);
  const monthItems = items.filter((event) => overlaps(event, monthStart(displayMonth), monthEnd));
  const filtering = hasFilters();
  renderSection(listView, `${dateLabel(displayMonth, { year: "numeric", month: "long" })}行程`, monthItems, filtering ? "本月沒有符合目前條件的行程。" : "本月還沒有行程。",
    filtering ? { label: "清除條件", run: clearFilters } : { label: "新增行程", run: () => openEvent() });
  return monthItems;
}
function renderEvents() {
  renderedDay = new Date().toDateString();
  calendarView.hidden = viewMode !== "calendar"; $("#day-agenda").hidden = viewMode !== "calendar"; $("#day-actions").hidden = viewMode !== "calendar"; listView.hidden = viewMode !== "list";
  updateMetrics(); const items = filteredEvents(); renderCalendar(items); const monthItems = renderList(items);
  const dayItems = items.filter((event) => overlaps(event, selectedDate, addDays(selectedDate, 1)));
  renderSection($("#day-agenda"), `${dateLabel(selectedDate)} 的行程`, dayItems, hasFilters() ? "這一天沒有符合目前條件的行程。" : "這一天還沒有行程。", hasFilters() ? { label: "清除條件", run: clearFilters } : null);
  $("#add-on-day-button").setAttribute("aria-label", `在${dateLabel(selectedDate)}新增行程`);
  calendarToolbar.hidden = false;
  $("#calendar-view-button").classList.toggle("is-active", viewMode === "calendar"); $("#calendar-view-button").setAttribute("aria-pressed", String(viewMode === "calendar"));
  $("#list-view-button").classList.toggle("is-active", viewMode === "list"); $("#list-view-button").setAttribute("aria-pressed", String(viewMode === "list"));
  eventsStatus.textContent = loading ? "正在載入行程…" : loadError ? `讀取失敗：${loadError}` : events.length === 0 ? "目前沒有行程，使用「新增行程」建立第一筆安排。" : items.length === 0 ? "沒有符合搜尋或分類條件的行程。" : `本月 ${monthItems.length} 筆符合條件的行程（全部月份共 ${items.length} 筆）。`;
  $("#retry-load-button").hidden = !loadError;
  $("#view-switch").dataset.view = viewMode;
  $("#clear-filters-button").hidden = !hasFilters();
}
async function reloadEvents(uid) {
  const sequence = ++loadSequence;
  loading = true; loadError = ""; renderEvents();
  try { const result = await listEvents(uid); if (sequence !== loadSequence || currentUid !== uid) return; events = result; }
  catch (error) { if (sequence !== loadSequence || currentUid !== uid) return; events = []; loadError = friendlyError(error); }
  loading = false; renderEvents();
}
// 全天行程改用日期欄位（結束日含當日）；有時間行程使用日期時間欄位。
function setDateFields(allDay, startValue, endValue) {
  const { startAt, endAt } = eventForm.elements;
  startAt.type = endAt.type = allDay ? "date" : "datetime-local";
  startAt.value = startValue; endAt.value = endValue;
  $("#start-label").textContent = allDay ? "開始日期" : "開始";
  $("#end-label").textContent = allDay ? "結束日期（含當日）" : "結束";
}
function toggleAllDay() {
  const { allDay, startAt, endAt } = eventForm.elements;
  const startDay = startAt.value.slice(0, 10), endDay = endAt.value.slice(0, 10);
  if (allDay.checked) {
    // 結束時間剛好是午夜時，該日不算在行程內。
    const lastDay = endAt.value.endsWith("T00:00") && endDay > startDay ? localDateValue(addDays(new Date(`${endDay}T00:00`), -1)) : endDay;
    setDateFields(true, startDay, lastDay);
  } else setDateFields(false, startDay && `${startDay}T09:00`, endDay && `${endDay}T10:00`);
}
function openEvent(event = null) {
  formToken += 1; activeEventId = event?.id || null; eventForm.reset(); clearFieldErrors(); formError.textContent = ""; setFormBusy(false);
  $("#action-status").textContent = "";
  $("#event-dialog-title").textContent = event ? "編輯行程" : "新增行程"; $("#delete-event-button").hidden = !event;
  const start = event ? eventStart(event) : new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate(), 9, 0);
  const end = event ? eventEnd(event) : new Date(start.getTime() + 60 * 60 * 1000);
  const allDay = Boolean(event?.allDay);
  eventForm.elements.title.value = event?.title || ""; eventForm.elements.category.value = event?.category || EVENT_CATEGORIES[0];
  eventForm.elements.allDay.checked = allDay;
  if (allDay) setDateFields(true, localDateValue(start), localDateValue(new Date(end.getTime() - 1)));
  else setDateFields(false, localInputValue(start), localInputValue(end));
  eventForm.elements.location.value = event?.location || ""; eventForm.elements.description.value = event?.description || "";
  setDialogOrigin(eventDialog); eventDialog.showModal(); eventForm.elements.title.focus();
}
function collectForm() {
  const allDay = eventForm.elements.allDay.checked;
  // 僅有日期的字串會被當成 UTC，需補上 T00:00 才是本地午夜。
  const parse = (value) => new Date(allDay && value ? `${value}T00:00` : value);
  const startAt = parse(eventForm.elements.startAt.value);
  let endAt = parse(eventForm.elements.endAt.value);
  if (allDay) endAt = addDays(endAt, 1);
  return { title: eventForm.elements.title.value, category: eventForm.elements.category.value, startAt, endAt, allDay, location: eventForm.elements.location.value, description: eventForm.elements.description.value };
}
// 執行一次寫入；若期間換了帳號就丟棄結果，若使用者已開啟另一個對話框就不關閉它。
async function runWrite(operation, successMessage, dialog = eventDialog, errorOutput = formError) {
  const uid = currentUid, startedSession = session, token = formToken;
  errorOutput.textContent = ""; clearFieldErrors();
  if (navigator.onLine === false) { errorOutput.textContent = "目前沒有網路連線，資料尚未送出。"; return; }
  setFormBusy(true);
  try {
    await operation(uid);
    if (session !== startedSession) return;
    if (token === formToken && dialog.open) dialog.close();
    $("#action-status").textContent = successMessage;
    await reloadEvents(uid);
    // 原本觸發表單的行程按鈕已重繪時，把鍵盤焦點放回穩定的入口。
    if (session === startedSession && !eventDialog.open && !detailDialog.open && document.activeElement === document.body) $("#add-event-button").focus();
  } catch (error) {
    if (session !== startedSession) return;
    if (token === formToken && dialog.open) { errorOutput.textContent = friendlyError(error); setFormBusy(false); markFieldError(error.field); }
    else $("#action-status").textContent = `操作失敗：${friendlyError(error)}`;
  } finally { if (session === startedSession && token === formToken) setFormBusy(false); }
}

signInButton.addEventListener("click", async () => {
  if (!firebaseConfigReady) { setMessage(firebaseConfigMessage); return; }
  signInButton.disabled = true; signInLabel.textContent = "正在開啟 Google 登入…"; setMessage("請在開啟的視窗中選擇 Google 帳號。", "info");
  try { await signInWithGoogle(); }
  catch (error) { const messages = { "auth/popup-closed-by-user": "登入視窗已關閉，尚未登入。你可以再試一次。", "auth/cancelled-popup-request": "登入請求已取消，請稍後再試。", "auth/unauthorized-domain": "此網域尚未加入 Firebase Authentication 授權網域。", "auth/popup-blocked": "瀏覽器封鎖了登入視窗，請允許彈出視窗後重試。" }; setMessage(messages[error.code] || "登入失敗，請確認網路與 Firebase 設定後重試。"); signInLabel.textContent = "使用 Google 帳號登入"; signInButton.disabled = false; }
});
signOutButton.addEventListener("click", async () => { signOutButton.disabled = true; try { await signOutUser(); setMessage(""); } catch { setMessage("登出時發生問題，請再試一次。"); } finally { signOutButton.disabled = false; } });
$("#add-event-button").addEventListener("click", () => openEvent()); $("#close-event-dialog").addEventListener("click", () => eventDialog.close());
$("#calendar-view-button").addEventListener("click", () => { clearSlide(); viewMode = "calendar"; renderEvents(); }); $("#list-view-button").addEventListener("click", () => { clearSlide(); viewMode = "list"; renderEvents(); });
$("#previous-month").addEventListener("click", () => shiftMonth(-1));
$("#next-month").addEventListener("click", () => shiftMonth(1));
$("#today-button").addEventListener("click", () => { const now = new Date(); changeMonth(now, new Date(now.getFullYear(), now.getMonth(), now.getDate())); });
$("#clear-filters-button").addEventListener("click", clearFilters);
$("#add-on-day-button").addEventListener("click", () => openEvent());
for (const chip of document.querySelectorAll(".ai-chip")) chip.addEventListener("click", () => {
  // 只填入問題；是否把行程送給 Gemini 由使用者按「送出問題」決定。
  aiQuestion.value = chip.dataset.question; aiQuestion.focus(); aiStatus.textContent = "已填入問題，確認後按「送出問題」。";
});
$("#event-search").addEventListener("input", renderEvents); $("#category-filter").addEventListener("change", renderEvents);
eventForm.elements.allDay.addEventListener("change", toggleAllDay);
eventForm.addEventListener("input", (inputEvent) => clearFieldError(inputEvent.target));
eventForm.addEventListener("submit", async (event) => {
  event.preventDefault(); if (!currentUid) { formError.textContent = "登入狀態已失效，請重新登入。"; return; }
  const value = collectForm(), eventId = activeEventId;
  await runWrite((uid) => eventId ? updateEvent(uid, eventId, value) : createEvent(uid, value), eventId ? "行程已更新。" : "行程已新增。");
});
$("#close-detail-dialog").addEventListener("click", () => detailDialog.close());
$("#detail-edit-button").addEventListener("click", () => { const event = detailEvent; if (!currentUid || !event) return; detailDialog.close(); openEvent(event); });
$("#detail-delete-button").addEventListener("click", async () => {
  const eventId = detailEvent?.id;
  if (!currentUid || !eventId || !window.confirm("確定刪除這筆行程？此操作無法復原。")) return;
  await runWrite((uid) => removeEvent(uid, eventId), "行程已刪除。", detailDialog, detailError);
});
$("#delete-event-button").addEventListener("click", async () => {
  const eventId = activeEventId;
  if (!currentUid || !eventId || !window.confirm("確定刪除這筆行程？此操作無法復原。")) return;
  await runWrite((uid) => removeEvent(uid, eventId), "行程已刪除。");
});
aiForm.addEventListener("submit", async (submitEvent) => {
  submitEvent.preventDefault();
  const uid = currentUid, question = aiQuestion.value.trim();
  if (!uid || !firebaseAiAvailable || $("#ai-send-button").disabled) return;
  if (!question) { aiStatus.textContent = "請先輸入問題。"; aiQuestion.focus(); return; }
  if (navigator.onLine === false) { aiStatus.textContent = "目前沒有網路連線，尚未送出。"; return; }
  const sequence = ++aiSequence, startedSession = session;
  const isCurrent = () => sequence === aiSequence && session === startedSession && currentUid === uid;
  const pending = aiMessage("user", question);
  // 產生中的回覆不給輔助技術逐段朗讀，完成後才換成正式訊息。
  const draft = aiMessage("model", ""); draft.setAttribute("aria-hidden", "true");
  const draftBody = draft.querySelector("span"), dots = document.createElement("span");
  dots.className = "ai-dots"; dots.append(document.createElement("i"), document.createElement("i"), document.createElement("i")); draft.append(dots);
  aiLog.append(pending, draft); aiLog.scrollTop = aiLog.scrollHeight;
  const controller = new AbortController(); aiController = controller;
  setAiBusy(true); aiStatus.textContent = "小幫手正在整理回答，最多約需一分鐘…";
  const onChunk = (text) => {
    if (!isCurrent()) return;
    const atBottom = aiLog.scrollHeight - aiLog.scrollTop - aiLog.clientHeight < 40;
    dots.remove(); draftBody.textContent = text;
    if (atBottom) aiLog.scrollTop = aiLog.scrollHeight;
  };
  try {
    const answer = await askAssistant({ uid, question, loadEvents: listEvents, isCurrent, onChunk, signal: controller.signal });
    if (answer === null || !isCurrent()) return;
    aiQuestion.value = ""; aiStatus.textContent = ""; draft.replaceWith(aiMessage("model", answer)); aiLog.scrollTop = aiLog.scrollHeight;
  } catch (error) {
    if (!isCurrent()) return;
    pending.remove(); draft.remove(); aiStatus.textContent = error.message;
  } finally { if (isCurrent()) setAiBusy(false); }
});
$("#ai-clear-button").addEventListener("click", () => { if (currentUid) { resetAssistant(); if (firebaseAiAvailable) { aiStatus.textContent = "已清除對話。"; aiQuestion.focus(); } } });
// ── 背景景觀偏好（只存於本機瀏覽器，不含個人資料）與導覽列狀態 ──
const SCENERY_KEY = "scenery", SCENERY_MODES = ["full", "still", "off"], scenerySelect = $("#scenery-select");
function applyScenery(mode) {
  const value = SCENERY_MODES.includes(mode) ? mode : "still";
  document.documentElement.dataset.scenery = value; scenerySelect.value = value;
}
function describeMotionPreference() {
  scenerySelect.options[0].textContent = reducedMotion.matches ? "背景：完整動態（系統已減少動態）" : "背景：完整動態";
}
let storedScenery = null;
try { storedScenery = localStorage.getItem(SCENERY_KEY); } catch { /* 無法存取時使用預設值 */ }
applyScenery(storedScenery); describeMotionPreference();
reducedMotion.addEventListener("change", describeMotionPreference);
scenerySelect.addEventListener("change", () => {
  applyScenery(scenerySelect.value);
  try { localStorage.setItem(SCENERY_KEY, scenerySelect.value); } catch { /* 本次工作階段仍套用 */ }
});
const topbar = $(".topbar");
new IntersectionObserver(([entry]) => topbar.classList.toggle("is-scrolled", !entry.isIntersecting)).observe($("#scroll-sentinel"));
document.addEventListener("visibilitychange", () => document.documentElement.toggleAttribute("data-hidden", document.hidden));

$("#retry-load-button").addEventListener("click", () => { if (currentUid) reloadEvents(currentUid); });
// 頁面跨過午夜時重算今日／本週／本月摘要。
setInterval(() => { if (currentUid && renderedDay !== new Date().toDateString() && !eventDialog.open && !detailDialog.open) renderEvents(); }, 60000);

if (!firebaseReady) { accountLabel.textContent = firebaseConfigReady ? "Firebase 初始化失敗" : "Firebase 尚未設定"; setMessage(firebaseConfigMessage || firebaseInitError); signInButton.disabled = true; }
else {
  setMessage("正在確認登入狀態…", "info");
  watchAuthState((user) => {
    authReady = true; const nextUid = user?.uid || null;
    if (currentUid && currentUid !== nextUid) clearUidState(currentUid);
    currentUid = nextUid; document.documentElement.dataset.authenticated = nextUid ? "true" : "false";
    if (user) { renderSignedIn(user); setMessage(""); resetAssistant(user.uid); reloadEvents(user.uid); }
    else { clearUidState(null); renderSignedOut(); setMessage("使用 Google 帳號登入以開始管理個人行程。", "info"); }
  }, () => { clearUidState(currentUid); currentUid = null; authReady = true; document.documentElement.dataset.authenticated = "false"; renderSignedOut(); setMessage("無法取得登入狀態，請重新整理頁面後再試。"); });
}
