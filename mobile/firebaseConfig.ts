import { initializeApp, getApps } from "firebase/app";
import { initializeAuth, getAuth, getReactNativePersistence, browserLocalPersistence, type Auth } from "firebase/auth";
import { Platform } from "react-native";
import { getFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";
import AsyncStorage from "@react-native-async-storage/async-storage";

const firebaseConfig = {
  apiKey: "AIzaSyB9GTfq9JbEEH3f-UXZRtd6zhyDjevCad8",
  authDomain: "lost-and-found-smsu.firebaseapp.com",
  projectId: "lost-and-found-smsu",
  storageBucket: "lost-and-found-smsu.firebasestorage.app",
  messagingSenderId: "947873684973",
  appId: "1:947873684973:web:bf752fe08e923b05899be4",
};

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);

let auth: Auth;
try {
  auth = initializeAuth(app, {
    // Web uses the browser's storage; iOS/Android keep the session in AsyncStorage.
    persistence: Platform.OS === "web" ? browserLocalPersistence : getReactNativePersistence(AsyncStorage),
  });
} catch (error: unknown) {
  const code = typeof error === "object" && error && "code" in error ? (error as { code?: string }).code : undefined;
  if (code === "auth/already-initialized") {
    auth = getAuth(app);
  } else {
    console.error("Firebase Auth initialization error:", error);
    throw error;
  }
}

const db = getFirestore(app);
const storage = getStorage(app);

export { auth, db, storage };
