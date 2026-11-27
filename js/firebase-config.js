import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {
  CustomProvider,
  initializeAppCheck,
  ReCaptchaEnterpriseProvider
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js";

// Firebase Web App config is public client configuration, not a secret.
// Never place service account credentials or App Check secret keys in this file.
const firebaseConfig = Object.freeze({
  apiKey: "AIzaSyBnTI1xdNWvdZm6ReasQ4SVeDqDvO0uiWo",
  authDomain: "week11-1e49a.firebaseapp.com",
  projectId: "week11-1e49a",
  storageBucket: "week11-1e49a.firebasestorage.app",
  messagingSenderId: "226838333227",
  appId: "1:226838333227:web:0fc8b15f1b98658eb5e76e",
  appCheckProdSiteKey: "REPLACE_WITH_PRODUCTION_RECAPTCHA_ENTERPRISE_SITE_KEY"
});

const isLocalDevelopment = ["localhost", "127.0.0.1", "::1"].includes(location.hostname);
// 本機開發使用 App Check 官方 debug provider：SDK 會在瀏覽器主控台印出 debug token，
// 需由專案擁有者登錄到 Firebase Console 才有效。不要把 token 寫進程式或提交版本庫。
if (isLocalDevelopment) {
  self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
}
// Production Enterprise key is intentionally deferred: the school account
// cannot provision it. Do not place localhost on a future production key.
const appCheckSiteKey = firebaseConfig.appCheckProdSiteKey;
const appCheckKeyReady = Boolean(appCheckSiteKey && !appCheckSiteKey.startsWith("REPLACE_WITH_"));

const requiredFirebaseValues = [
  firebaseConfig.apiKey,
  firebaseConfig.authDomain,
  firebaseConfig.projectId,
  firebaseConfig.messagingSenderId,
  firebaseConfig.appId
];

export const firebaseConfigReady = requiredFirebaseValues.every(
  (value) => value && !value.startsWith("REPLACE_WITH_")
);
export const firebaseConfigMessage = firebaseConfigReady
  ? ""
  : "Firebase Web App 設定尚未完成，請檢查 js/firebase-config.js。";

let app = null;
let auth = null;
let db = null;
let appCheck = null;
let firebaseInitError = "";
let appCheckInitError = "";

if (firebaseConfigReady) {
  try {
    app = initializeApp({
      apiKey: firebaseConfig.apiKey,
      authDomain: firebaseConfig.authDomain,
      projectId: firebaseConfig.projectId,
      storageBucket: firebaseConfig.storageBucket,
      messagingSenderId: firebaseConfig.messagingSenderId,
      appId: firebaseConfig.appId
    });

    if (appCheckKeyReady || isLocalDevelopment) {
      try {
        // When configured, initialize App Check before creating service clients.
        // debug 模式下 SDK 以 debug token 換取憑證，不會呼叫下面的占位 provider。
        appCheck = initializeAppCheck(app, {
          provider: isLocalDevelopment
            ? new CustomProvider({ getToken: () => Promise.reject(new Error("debug-provider-only")) })
            : new ReCaptchaEnterpriseProvider(appCheckSiteKey),
          isTokenAutoRefreshEnabled: true
        });
      } catch (error) {
        appCheckInitError = "App Check 初始化失敗。請檢查 reCAPTCHA key 與 Firebase App Check 註冊。";
        console.error("App Check initialization failed:", error?.code || "unknown-error");
      }
    } else {
      appCheckInitError = "正式 App Check site key 尚未設定；部署驗收前需完成 Enterprise provider 設定。";
    }

    auth = getAuth(app);
    db = getFirestore(app);
  } catch (error) {
    firebaseInitError = "Firebase 初始化失敗。請檢查 Web App 設定與瀏覽器連線。";
    console.error("Firebase initialization failed:", error?.code || "unknown-error");
  }
}

export const firebaseReady = Boolean(app && auth && db);
export const firebaseAppCheckReady = Boolean(appCheck);
// AI Logic 強制檢查 App Check；沒有可用的 provider 時不開放提問，避免行程資料送出後被拒絕。
export const firebaseAiAvailable = Boolean(appCheck);
export { app, auth, db, appCheck, firebaseConfig, firebaseInitError, appCheckInitError };
