import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { auth } from "./firebase-config.js";

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export function watchAuthState(onChange, onError) {
  if (!auth) {
    onError?.(new Error("Firebase 尚未完成設定。"));
    return () => {};
  }
  return onAuthStateChanged(auth, onChange, onError);
}

export async function signInWithGoogle() {
  if (!auth) throw new Error("Firebase 尚未完成設定，暫時無法登入。");
  return signInWithPopup(auth, googleProvider);
}

export async function signOutUser() {
  if (!auth) return;
  await signOut(auth);
}
