import React, { useEffect, useState, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ScrollView,
  FlatList,
  Image,
  ActivityIndicator,
  Modal,
  Platform,
  RefreshControl,
  KeyboardAvoidingView,
} from "react-native";

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  sendPasswordResetEmail,
  User,
} from "firebase/auth";

import {
  addDoc,
  collection,
  serverTimestamp,
  getDocs,
  query,
  where,
  orderBy,
  updateDoc,
  deleteDoc,
  doc,
  onSnapshot,
  Timestamp,
  getDoc,
} from "firebase/firestore";

import { auth, db, storage } from "./firebaseConfig";
import * as ImagePicker from "expo-image-picker";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import NativeDateTimePicker from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";

// ---- Web support (npx expo start --web) ----
// react-native-web has no Alert dialogs and no native date picker, so the web build
// uses the browser's alert/confirm and an HTML date input. iOS/Android are unchanged.
if (Platform.OS === "web") {
  const w = globalThis as any;
  (Alert as any).alert = (title: string, message?: string, buttons?: { text?: string; style?: string; onPress?: () => void }[]) => {
    const text = message ? `${title}\n\n${message}` : title;
    const actions = (buttons || []).filter((b) => b.style !== "cancel");
    if (actions.length === 0) { w.alert(text); return; }
    const gallery = actions.find((b) => (b.text || "").includes("Gallery"));
    if (gallery) { gallery.onPress?.(); return; } // photo choice: the browser opens a file picker
    const choice = actions[actions.length - 1];
    if ((buttons || []).length === 1) { w.alert(text); choice.onPress?.(); return; }
    if (w.confirm(text)) choice.onPress?.();
  };
}

type DatePickerProps = { value: Date; maximumDate?: Date; onChange?: (event: any, date?: Date) => void; [key: string]: any };
const DateTimePicker = (props: DatePickerProps) => {
  if (Platform.OS !== "web") return <NativeDateTimePicker {...props} />;
  const toIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return React.createElement("input", {
    type: "date",
    defaultValue: toIso(props.value || new Date()),
    max: props.maximumDate ? toIso(props.maximumDate) : undefined,
    style: { fontSize: 16, padding: 10, marginBottom: 12, borderRadius: 10, border: "1px solid #cbd5e1" },
    onChange: (e: any) => {
      const v: string = e.target.value;
      if (!v) return;
      const [y, m, d] = v.split("-").map(Number);
      props.onChange?.({ type: "set" }, new Date(y, m - 1, d));
    },
  });
};

const COLORS = {
  primary: "#1E3A8A",
  accent: "#F5B700",
  success: "#16A34A",
  danger: "#DC2626",
  background: "#F4F6FB",
  card: "#FFFFFF",
  text: "#0F172A",
  muted: "#64748B",
};

type IconName = React.ComponentProps<typeof Ionicons>["name"];

type Item = {
  id: string;
  type: "LOST" | "FOUND";
  title: string;
  description: string;
  category: string;
  location: string;
  dateLost?: string;
  dateFound?: string;
  status: string;
  userId: string;
  userEmail: string;
  imageUrl?: string;
  hidden?: boolean;
};

type Message = { id: string; senderId: string; receiverId: string; text: string; createdAt?: any };
type Conversation = { id: string; itemId: string; itemTitle: string; participants: string[]; lastMessage?: string; lastMessageTime?: any; otherUserEmail?: string; otherUserId?: string };
type Notification = { id: string; userId: string; title: string; message: string; type: "MATCH" | "MESSAGE" | "STATUS"; read: boolean; itemId?: string; conversationId?: string; createdAt?: any };

const CATEGORIES = ["Electronics", "Clothing", "Books", "Bags & Backpacks", "Keys", "Wallet & Cards", "Jewelry", "Sports Equipment", "Water Bottles", "Headphones", "Glasses", "Umbrella", "Other"];
const CAMPUS_EMAIL_DOMAIN = "smsu.edu";
const ADMIN_EMAILS = ["lostandfound@smsu.edu"];
const isCampusEmail = (value: string) => value.trim().toLowerCase().endsWith(`@${CAMPUS_EMAIL_DOMAIN}`);
const isAllowedEmail = (value: string) => {
  const email = value.trim().toLowerCase();
  return isCampusEmail(email) || email.endsWith("@gmail.com");
};
const isAdminEmail = (value?: string | null) => !!value && ADMIN_EMAILS.includes(value.trim().toLowerCase());
const PRIVACY_TEXT = "Campus Lost & Found is for SMSU students and staff. Reports, photos, and your campus email are visible to signed-in campus users so items can be identified and returned. Private chats are only visible to the two people in the conversation. Do not post IDs, passwords, or sensitive personal data in photos or descriptions. Moderators may hide or remove posts that are inappropriate or not related to lost-and-found. This is a student project and is not an official SMSU record. Contact lostandfound@smsu.edu with concerns.";

const formatMessageTime = (timestamp: any) => {
  if (!timestamp) return "";
  let date: Date;
  if (timestamp instanceof Timestamp) date = timestamp.toDate();
  else if (timestamp.seconds) date = new Date(timestamp.seconds * 1000);
  else date = new Date(timestamp);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  if (days === 0) return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  else if (days === 1) return "Yesterday";
  else if (days < 7) return date.toLocaleDateString([], { weekday: "short" });
  else return date.toLocaleDateString([], { month: "short", day: "numeric" });
};

const formatDate = (date: Date) => {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const year = date.getFullYear();
  return `${month.toString().padStart(2, "0")}/${day.toString().padStart(2, "0")}/${year}`;
};

const getMatchScore = (lostItem: Item, foundItem: Item) => {
  let score = 0;
  const category1 = (lostItem.category || "").trim().toLowerCase();
  const category2 = (foundItem.category || "").trim().toLowerCase();
  if (category1 && category2 && category1 === category2) score += 40;
  const location1 = (lostItem.location || "").trim().toLowerCase();
  const location2 = (foundItem.location || "").trim().toLowerCase();
  if (location1 && location2) {
    if (location1 === location2) score += 25;
    else if (location1.includes(location2) || location2.includes(location1)) score += 15;
    else {
      const words1 = location1.split(/\s+/);
      const words2 = location2.split(/\s+/);
      if (words1.some((word) => word.length > 2 && words2.includes(word))) score += 10;
    }
  }
  const stopWords = new Set(["the", "a", "an", "and", "with", "my", "is", "this", "item", "found", "lost", "near", "has", "was", "to", "of", "in", "at", "on", "for", "small"]);
  const makeWords = (text: string) => text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((word) => word.length > 2 && !stopWords.has(word));
  const lostWords = makeWords(`${lostItem.title || ""} ${lostItem.description || ""}`);
  const foundWords = makeWords(`${foundItem.title || ""} ${foundItem.description || ""}`);
  const commonWords = [...new Set(lostWords)].filter((word) => foundWords.includes(word));
  if (commonWords.length >= 3) score += 20;
  else if (commonWords.length === 2) score += 15;
  else if (commonWords.length === 1) score += 8;
  const parseDate = (value?: string) => {
    if (!value) return NaN;
    const parts = value.split("/");
    if (parts.length === 3) {
      const month = Number(parts[0]);
      const day = Number(parts[1]);
      const year = Number(parts[2]);
      if (month && day && year) return new Date(year, month - 1, day).getTime();
    }
    return new Date(value).getTime();
  };
  const lostDate = parseDate(lostItem.dateLost);
  const foundDate = parseDate(foundItem.dateFound);
  if (!Number.isNaN(lostDate) && !Number.isNaN(foundDate)) {
    const daysApart = Math.abs(lostDate - foundDate) / (1000 * 60 * 60 * 24);
    if (daysApart <= 1) score += 15;
    else if (daysApart <= 3) score += 10;
    else if (daysApart <= 7) score += 5;
  }
  return Math.min(score, 100);
};

const getMatchBreakdown = (lostItem: Item, foundItem: Item) => {
  const category1 = (lostItem.category || "").trim().toLowerCase();
  const category2 = (foundItem.category || "").trim().toLowerCase();
  const location1 = (lostItem.location || "").trim().toLowerCase();
  const location2 = (foundItem.location || "").trim().toLowerCase();
  const stopWords = new Set(["the", "a", "an", "and", "with", "my", "is", "this", "item", "found", "lost", "near", "has", "was", "to", "of", "in", "at", "on", "for", "small"]);
  const makeWords = (text: string) => text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((word) => word.length > 2 && !stopWords.has(word));
  const lostWords = makeWords(`${lostItem.title || ""} ${lostItem.description || ""}`);
  const foundWords = makeWords(`${foundItem.title || ""} ${foundItem.description || ""}`);
  const commonWords = [...new Set(lostWords)].filter((word) => foundWords.includes(word));
  const parseDate = (value?: string) => {
    if (!value) return NaN;
    const parts = value.split("/");
    if (parts.length === 3) {
      const month = Number(parts[0]);
      const day = Number(parts[1]);
      const year = Number(parts[2]);
      if (month && day && year) return new Date(year, month - 1, day).getTime();
    }
    return new Date(value).getTime();
  };
  const lostDate = parseDate(lostItem.dateLost);
  const foundDate = parseDate(foundItem.dateFound);
  const daysApart = !Number.isNaN(lostDate) && !Number.isNaN(foundDate) ? Math.abs(lostDate - foundDate) / (1000 * 60 * 60 * 24) : Infinity;
  return {
    category: category1 && category1 === category2,
    location: location1 === location2 || (location1 && location2 && (location1.includes(location2) || location2.includes(location1))),
    keywords: commonWords.length > 0,
    date: daysApart <= 7,
  };
};

const getMatchLabel = (score: number) => {
  if (score >= 75) return "Strong Possible Match";
  if (score >= 50) return "Possible Match";
  return "Low Match";
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const isModerator = isAdminEmail(user?.email) && !!user?.emailVerified;
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [privacyAgreed, setPrivacyAgreed] = useState(false);
  const [screen, setScreen] = useState("home");
  const [loading, setLoading] = useState(false);
  const [lostTitle, setLostTitle] = useState("");
  const [lostDescription, setLostDescription] = useState("");
  const [lostCategory, setLostCategory] = useState("");
  const [lostLocation, setLostLocation] = useState("");
  const [dateLost, setDateLost] = useState("");
  const [lostImage, setLostImage] = useState<string | null>(null);
  const [showLostDatePicker, setShowLostDatePicker] = useState(false);
  const [lostDateObj, setLostDateObj] = useState(new Date());
  const [showLostCategoryModal, setShowLostCategoryModal] = useState(false);
  const [foundTitle, setFoundTitle] = useState("");
  const [foundDescription, setFoundDescription] = useState("");
  const [foundCategory, setFoundCategory] = useState("");
  const [foundLocation, setFoundLocation] = useState("");
  const [dateFound, setDateFound] = useState("");
  const [foundImage, setFoundImage] = useState<string | null>(null);
  const [showFoundDatePicker, setShowFoundDatePicker] = useState(false);
  const [foundDateObj, setFoundDateObj] = useState(new Date());
  const [showFoundCategoryModal, setShowFoundCategoryModal] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editDateObj, setEditDateObj] = useState(new Date());
  const [showEditDatePicker, setShowEditDatePicker] = useState(false);
  const [showEditCategoryModal, setShowEditCategoryModal] = useState(false);
  const [editImage, setEditImage] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [selectedItem, setSelectedItem] = useState<Item | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messageText, setMessageText] = useState("");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [chatOtherUserId, setChatOtherUserId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [matchResults, setMatchResults] = useState<{ lostItem: Item; foundItem: Item; score: number }[]>([]);
  const [searchText, setSearchText] = useState("");
  const [typeFilter, setTypeFilter] = useState<"ALL" | "LOST" | "FOUND">("ALL");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [sortBy, setSortBy] = useState<"newest" | "oldest" | "az" | "za">("newest");
  const [detailsBackScreen, setDetailsBackScreen] = useState("browse");
  const messageListRef = useRef<FlatList<Message>>(null);

  const onRefreshBrowse = async () => { setRefreshing(true); await loadItems(); setRefreshing(false); };
  const onRefreshConversations = async () => { setRefreshing(true); await loadConversations(); setRefreshing(false); };
  const onRefreshProfile = async () => { setRefreshing(true); await loadItems(); setRefreshing(false); };
  const onRefreshNotifications = async () => { setRefreshing(true); await loadNotifications(); await loadItems(); setRefreshing(false); };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (currentUser && !isAllowedEmail(currentUser.email || "")) {
        Alert.alert("Email not allowed", "Use your @smsu.edu email, or Gmail while testing.");
        signOut(auth);
        setUser(null);
        return;
      }
      setUser(currentUser);
      if (currentUser) setScreen("home");
    });
    return unsubscribe;
  }, []);
  useEffect(() => {
    if (!user) return;
    loadItems();
    const notifQuery = query(collection(db, "notifications"), where("userId", "==", user.uid), orderBy("createdAt", "desc"));
    const unsubNotifs = onSnapshot(notifQuery, (snapshot) => {
      const loadedNotifs: Notification[] = [];
      let unread = 0;
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        loadedNotifs.push({ id: docSnap.id, userId: data.userId, title: data.title, message: data.message, type: data.type, read: data.read || false, itemId: data.itemId, conversationId: data.conversationId, createdAt: data.createdAt });
        if (!data.read) unread++;
      });
      setNotifications(loadedNotifs);
      setUnreadCount(unread);
    }, (error) => { console.log("Error loading notifications:", error.message); });
    const convoQuery = query(collection(db, "conversations"), where("participants", "array-contains", user.uid), orderBy("updatedAt", "desc"));
    const unsubConvos = onSnapshot(convoQuery, (snapshot) => {
      const loadedConvos: Conversation[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const participants: string[] = data.participants || [];
        const otherUserId = participants.find((id) => id !== user.uid) || "";
        const emails = data.participantEmails || {};
        loadedConvos.push({
          id: docSnap.id,
          itemId: data.itemId,
          itemTitle: data.itemTitle,
          participants,
          lastMessage: data.lastMessage || "",
          lastMessageTime: data.updatedAt,
          otherUserId,
          otherUserEmail: emails[otherUserId] || data.otherUserEmail || "User",
        });
      });
      setConversations(loadedConvos);
    }, (error) => { console.log("Error loading conversations:", error.message); });
    return () => { unsubNotifs(); unsubConvos(); };
  }, [user]);
  useEffect(() => { if (!conversationId) return; const messagesRef = collection(db, "conversations", conversationId, "messages"); const messagesQuery = query(messagesRef, orderBy("createdAt", "asc")); const unsubscribe = onSnapshot(messagesQuery, (snapshot) => { const loadedMessages: Message[] = []; snapshot.forEach((d) => { loadedMessages.push({ id: d.id, ...(d.data() as Omit<Message, "id">) }); }); setMessages(loadedMessages); }); return () => unsubscribe(); }, [conversationId]);

  const loadNotifications = async () => {
    if (!user) return;
    try {
      const notifRef = collection(db, "notifications");
      const notifQuery = query(notifRef, where("userId", "==", user.uid), orderBy("createdAt", "desc"));
      const snapshot = await getDocs(notifQuery);
      const loadedNotifs: Notification[] = [];
      let unread = 0;
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        loadedNotifs.push({ id: docSnap.id, userId: data.userId, title: data.title, message: data.message, type: data.type, read: data.read || false, itemId: data.itemId, conversationId: data.conversationId, createdAt: data.createdAt });
        if (!data.read) unread++;
      });
      setNotifications(loadedNotifs);
      setUnreadCount(unread);
    } catch (error: any) { console.log("Error loading notifications:", error.message); }
  };

  const loadConversations = async () => {
    if (!user) return;
    try {
      const convoRef = collection(db, "conversations");
      const convoQuery = query(convoRef, where("participants", "array-contains", user.uid), orderBy("updatedAt", "desc"));
      const snapshot = await getDocs(convoQuery);
      const loadedConvos: Conversation[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const participants: string[] = data.participants || [];
        const otherUserId = participants.find((id) => id !== user.uid) || "";
        const emails = data.participantEmails || {};
        loadedConvos.push({
          id: docSnap.id,
          itemId: data.itemId,
          itemTitle: data.itemTitle,
          participants,
          lastMessage: data.lastMessage || "",
          lastMessageTime: data.updatedAt,
          otherUserId,
          otherUserEmail: emails[otherUserId] || data.otherUserEmail || "User",
        });
      });
      setConversations(loadedConvos);
    } catch (error: any) { console.log("Error loading conversations:", error.message); }
  };

  const mapItemDocs = (snapshot: Awaited<ReturnType<typeof getDocs>>): Item[] => {
    const loaded: Item[] = [];
    snapshot.forEach((d) => { loaded.push({ id: d.id, ...(d.data() as Omit<Item, "id">) }); });
    return loaded;
  };

  const fetchItems = async (): Promise<Item[]> => {
    if (!user) return [];
    if (isModerator) {
      return mapItemDocs(await getDocs(collection(db, "items")));
    }
    const visibleSnap = await getDocs(query(collection(db, "items"), where("hidden", "==", false)));
    const mineSnap = await getDocs(query(collection(db, "items"), where("userId", "==", user.uid)));
    const byId = new Map<string, Item>();
    for (const item of [...mapItemDocs(visibleSnap), ...mapItemDocs(mineSnap)]) {
      byId.set(item.id, item);
    }
    return Array.from(byId.values());
  };

  const loadItems = async () => {
    try {
      setItems(await fetchItems());
    } catch (error: any) { console.log("Error loading items:", error.message); }
  };

  const markNotificationRead = async (notifId: string) => {
    try {
      await updateDoc(doc(db, "notifications", notifId), { read: true });
      setNotifications((prev) => prev.map((n) => (n.id === notifId ? { ...n, read: true } : n)));
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch (error: any) { console.log("Error marking notification read:", error.message); }
  };

  const markAllNotificationsRead = async () => {
    try {
      const unreadNotifs = notifications.filter((n) => !n.read);
      for (const notif of unreadNotifs) { await updateDoc(doc(db, "notifications", notif.id), { read: true }); }
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
    } catch (error: any) { Alert.alert("Error", error.message); }
  };

  const createNotification = async (targetUserId: string, title: string, message: string, type: "MATCH" | "MESSAGE" | "STATUS", itemId?: string, conversationId?: string) => {
    try { await addDoc(collection(db, "notifications"), { userId: targetUserId, title, message, type, read: false, itemId, conversationId: conversationId || null, createdAt: serverTimestamp() }); }
    catch (error: any) { console.log("Error creating notification:", error.message); }
  };

  const notifyMatchesForNewItem = async (newItem: Item) => {
    const isLost = newItem.type === "LOST";
    const candidates = items.filter((item) => {
      if (!item.userId || item.userId === newItem.userId || item.hidden) return false;
      if (isLost) return (item.type || "").toUpperCase() === "FOUND" && (item.status || "").toUpperCase() === "FOUND";
      return (item.type || "").toUpperCase() === "LOST" && (item.status || "").toUpperCase() === "LOST";
    });
    for (const other of candidates) {
      const lostItem = isLost ? newItem : other;
      const foundItem = isLost ? other : newItem;
      const score = getMatchScore(lostItem, foundItem);
      if (score < 40) continue;
      await createNotification(
        other.userId,
        "Possible Match",
        `A new ${isLost ? "lost" : "found"} item may match "${other.title}" (${score}%)`,
        "MATCH",
        newItem.id
      );
    }
  };

  const notifyItemRecovered = async (item: Item) => {
    if (!user) return;
    try {
      const snapshot = await getDocs(query(collection(db, "conversations"), where("itemId", "==", item.id), where("participants", "array-contains", user.uid)));
      const notified = new Set<string>();
      snapshot.forEach((docSnap) => {
        const participants: string[] = docSnap.data().participants || [];
        participants.forEach((id) => {
          if (id && id !== user.uid) notified.add(id);
        });
      });
      for (const targetId of notified) {
        await createNotification(targetId, "Item Recovered", `"${item.title}" was marked as recovered.`, "STATUS", item.id);
      }
    } catch (error: any) {
      console.log("Error notifying recovered status:", error.message);
    }
  };

  const handleForgotPassword = async () => {
    if (!email) { Alert.alert("Enter Email", "Please enter your email address first."); return; }
    if (!isAllowedEmail(email)) { Alert.alert("Email not allowed", "Use your @smsu.edu email, or Gmail while testing."); return; }
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, email);
      Alert.alert("Email Sent! 📧", "Check your inbox for a password reset link.", [{ text: "OK" }]);
    } catch (error: any) { Alert.alert("Error", error.message); }
    setLoading(false);
  };

  const handleAuth = async () => {
    if (!email || !password) { Alert.alert("Error", "Please enter email and password."); return; }
    if (!isAllowedEmail(email)) { Alert.alert("Email not allowed", "Use your @smsu.edu email, or Gmail while testing."); return; }
    if (isRegister && !privacyAgreed) { Alert.alert("Privacy Notice", "Please read and agree to the privacy note before creating an account."); return; }
    setLoading(true);
    try {
      if (isRegister) { await createUserWithEmailAndPassword(auth, email, password); Alert.alert("Success", "Your account has been created!"); }
      else { await signInWithEmailAndPassword(auth, email, password); }
      setEmail(""); setPassword(""); setPrivacyAgreed(false);
    } catch (error: any) { Alert.alert("Authentication Error", error.message); }
    setLoading(false);
  };

  const handleLogout = async () => {
    try { await signOut(auth); setScreen("home"); setNotifications([]); setUnreadCount(0); setConversations([]); setItems([]); setConversationId(null); setChatOtherUserId(null); setMessages([]); setEditImage(null); }
    catch (error: any) { Alert.alert("Error", error.message); }
  };

  const pickImage = async (type: "lost" | "found" | "edit") => {
    Alert.alert("Add Photo 📷", "How would you like to add a photo?", [
      {
        text: "Take Photo with Camera",
        onPress: async () => {
          const permission = await ImagePicker.requestCameraPermissionsAsync();
          if (!permission.granted) { Alert.alert("Permission needed", "Please allow camera access in settings."); return; }
          const result = await ImagePicker.launchCameraAsync({ allowsEditing: true, aspect: [4, 3], quality: 0.8 });
          if (!result.canceled && result.assets[0]?.uri) {
            if (type === "lost") setLostImage(result.assets[0].uri);
            else if (type === "found") setFoundImage(result.assets[0].uri);
            else setEditImage(result.assets[0].uri);
          }
        },
      },
      {
        text: "Choose from Gallery",
        onPress: async () => {
          const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
          if (!permission.granted) { Alert.alert("Permission needed", "Please allow photo library access in settings."); return; }
          const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [4, 3], quality: 0.8 });
          if (!result.canceled && result.assets[0]?.uri) {
            if (type === "lost") setLostImage(result.assets[0].uri);
            else if (type === "found") setFoundImage(result.assets[0].uri);
            else setEditImage(result.assets[0].uri);
          }
        },
      },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const uploadImage = async (uri: string, oduserId: string) => {
    if (!storage) { throw new Error("Firebase Storage is not initialized."); }
    const response = await fetch(uri);
    if (!response.ok) { throw new Error("Could not read the selected image."); }
    const blob = await response.blob();
    if (!blob) { throw new Error("The selected image could not be prepared for upload."); }
    const filePath = `item-images/${oduserId}/${Date.now()}.jpg`;
    const fileRef = ref(storage, filePath);
    await uploadBytes(fileRef, blob, { contentType: "image/jpeg" });
    const downloadUrl = await getDownloadURL(fileRef);
    return downloadUrl;
  };

  const handleSubmitLostItem = async () => {
    if (!lostTitle || !lostDescription || !lostCategory || !lostLocation || !dateLost) { Alert.alert("Missing Information", "Please fill in all fields."); return; }
    if (!user) return;
    setLoading(true);
    try {
      const imageUrl = lostImage ? await uploadImage(lostImage, user.uid) : "";
      const docRef = await addDoc(collection(db, "items"), { type: "LOST", title: lostTitle, description: lostDescription, category: lostCategory, location: lostLocation, dateLost: dateLost, status: "LOST", userId: user.uid, userEmail: user.email, imageUrl, hidden: false, createdAt: serverTimestamp() });
      await notifyMatchesForNewItem({ id: docRef.id, type: "LOST", title: lostTitle, description: lostDescription, category: lostCategory, location: lostLocation, dateLost, status: "LOST", userId: user.uid, userEmail: user.email || "", imageUrl, hidden: false });
      Alert.alert("Success", "Lost item reported successfully!");
      setLostTitle(""); setLostDescription(""); setLostCategory(""); setLostLocation(""); setDateLost(""); setLostImage(null);
      await loadItems(); setScreen("home");
    } catch (error: any) { Alert.alert("Upload Error", error?.message || "Could not submit the lost item."); }
    setLoading(false);
  };

  const handleSubmitFoundItem = async () => {
    if (!foundTitle || !foundDescription || !foundCategory || !foundLocation || !dateFound) { Alert.alert("Missing Information", "Please fill in all fields."); return; }
    if (!user) return;
    setLoading(true);
    try {
      const imageUrl = foundImage ? await uploadImage(foundImage, user.uid) : "";
      const docRef = await addDoc(collection(db, "items"), { type: "FOUND", title: foundTitle, description: foundDescription, category: foundCategory, location: foundLocation, dateFound: dateFound, status: "FOUND", userId: user.uid, userEmail: user.email, imageUrl, hidden: false, createdAt: serverTimestamp() });
      await notifyMatchesForNewItem({ id: docRef.id, type: "FOUND", title: foundTitle, description: foundDescription, category: foundCategory, location: foundLocation, dateFound, status: "FOUND", userId: user.uid, userEmail: user.email || "", imageUrl, hidden: false });
      Alert.alert("Success", "Found item reported successfully!");
      setFoundTitle(""); setFoundDescription(""); setFoundCategory(""); setFoundLocation(""); setDateFound(""); setFoundImage(null);
      await loadItems(); setScreen("home");
    } catch (error: any) { Alert.alert("Upload Error", error?.message || "Could not submit the found item."); }
    setLoading(false);
  };

  const handleDeleteItem = async (item: Item) => {
    const admin = isModerator;
    if (!user || (item.userId !== user.uid && !admin)) { Alert.alert("Error", "You can only delete your own items."); return; }
    Alert.alert("Delete Item?", `Are you sure you want to delete "${item.title}"?`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: async () => {
        setLoading(true);
        try { await deleteDoc(doc(db, "items", item.id)); setItems((current) => current.filter((i) => i.id !== item.id)); Alert.alert("Deleted", "Item has been deleted."); setScreen(admin && item.userId !== user.uid ? "moderate" : "profile"); }
        catch (error: any) { Alert.alert("Error", error.message); }
        setLoading(false);
      }}
    ]);
  };

  const toggleHiddenItem = async (item: Item) => {
    if (!isModerator) { Alert.alert("Error", "Only moderators can hide posts."); return; }
    const hidden = !item.hidden;
    try {
      await updateDoc(doc(db, "items", item.id), { hidden });
      const updated = { ...item, hidden };
      setSelectedItem(updated);
      setItems((current) => current.map((x) => (x.id === item.id ? updated : x)));
      Alert.alert("Updated", hidden ? "This post is now hidden from browse and matching." : "This post is visible again.");
    } catch (error: any) { Alert.alert("Error", error.message); }
  };

  const openEditScreen = (item: Item) => {
    setEditTitle(item.title); setEditDescription(item.description); setEditCategory(item.category); setEditLocation(item.location);     setEditDate(item.dateLost || item.dateFound || "");
    setEditImage(item.imageUrl || null);
    const dateStr = item.dateLost || item.dateFound || "";
    if (dateStr) { const parts = dateStr.split("/"); if (parts.length === 3) { const month = parseInt(parts[0]) - 1; const day = parseInt(parts[1]); const year = parseInt(parts[2]); setEditDateObj(new Date(year, month, day)); } }
    setScreen("edit");
  };

  const handleSaveEdit = async () => {
    if (!selectedItem || !user) return;
    if (!editTitle || !editDescription || !editCategory || !editLocation || !editDate) { Alert.alert("Missing Information", "Please fill in all fields."); return; }
    setLoading(true);
    try {
      const updateData: any = { title: editTitle, description: editDescription, category: editCategory, location: editLocation };
      if (selectedItem.type === "LOST") { updateData.dateLost = editDate; } else { updateData.dateFound = editDate; }
      if (editImage && editImage !== selectedItem.imageUrl && !editImage.startsWith("http")) {
        updateData.imageUrl = await uploadImage(editImage, user.uid);
      } else if (editImage) {
        updateData.imageUrl = editImage;
      }
      await updateDoc(doc(db, "items", selectedItem.id), updateData);
      const updatedItem = { ...selectedItem, ...updateData };
      setSelectedItem(updatedItem);
      setItems((current) => current.map((i) => (i.id === selectedItem.id ? updatedItem : i)));
      Alert.alert("Success", "Item updated successfully!");
      setScreen("details");
    } catch (error: any) { Alert.alert("Error", error.message); }
    setLoading(false);
  };

  const markAsRecovered = async (item: Item) => {
    if (!user || item.userId !== user.uid) return;
    Alert.alert("Mark as Recovered?", "This will remove the item from smart matching.", [
      { text: "Cancel", style: "cancel" },
      { text: "Yes, Recovered", onPress: async () => {
        try { await updateDoc(doc(db, "items", item.id), { status: "RECOVERED" }); const updated = { ...item, status: "RECOVERED" }; setSelectedItem(updated); setItems((current) => current.map((x) => (x.id === item.id ? updated : x))); await notifyItemRecovered(item); Alert.alert("Updated", "Your item is now marked as recovered."); }
        catch (error: any) { Alert.alert("Error", error.message); }
      }}
    ]);
  };

  const openBrowseItems = async () => { setLoading(true); await loadItems(); setLoading(false); setScreen("browse"); };

  const filteredItems = items
    .filter((item) => !item.hidden)
    .filter((item) => {
      const search = searchText.toLowerCase();
      const matchesSearch = item.title?.toLowerCase().includes(search) || item.description?.toLowerCase().includes(search) || item.category?.toLowerCase().includes(search) || item.location?.toLowerCase().includes(search);
      const matchesType = typeFilter === "ALL" || item.type === typeFilter;
      const matchesCategory = !categoryFilter || item.category?.toLowerCase().includes(categoryFilter.toLowerCase());
      const matchesLocation = !locationFilter || item.location?.toLowerCase().includes(locationFilter.toLowerCase());
      return matchesSearch && matchesType && matchesCategory && matchesLocation;
    })
    .sort((a, b) => {
      if (sortBy === "newest") { const dateA = a.dateLost || a.dateFound || ""; const dateB = b.dateLost || b.dateFound || ""; return dateB.localeCompare(dateA); }
      if (sortBy === "oldest") { const dateA = a.dateLost || a.dateFound || ""; const dateB = b.dateLost || b.dateFound || ""; return dateA.localeCompare(dateB); }
      if (sortBy === "az") { return (a.title || "").localeCompare(b.title || ""); }
      if (sortBy === "za") { return (b.title || "").localeCompare(a.title || ""); }
      return 0;
    });

  const clearFilters = () => { setSearchText(""); setTypeFilter("ALL"); setCategoryFilter(""); setLocationFilter(""); setSortBy("newest"); };

  const openConversation = async () => {
    if (!user || !selectedItem) return;
    if (selectedItem.userId === user.uid) { Alert.alert("Notice", "You cannot message yourself."); return; }
    setLoading(true);
    try {
      const conversationsRef = collection(db, "conversations");
      const existingQuery = query(conversationsRef, where("itemId", "==", selectedItem.id), where("participants", "array-contains", user.uid));
      const snapshot = await getDocs(existingQuery);
      let existingConversationId: string | null = null;
      snapshot.forEach((d) => { const data = d.data(); if (Array.isArray(data.participants) && data.participants.includes(selectedItem.userId)) { existingConversationId = d.id; } });
      if (!existingConversationId) {
        const newConversation = await addDoc(conversationsRef, {
          itemId: selectedItem.id,
          itemTitle: selectedItem.title,
          participants: [user.uid, selectedItem.userId],
          participantEmails: {
            [user.uid]: user.email || "User",
            [selectedItem.userId]: selectedItem.userEmail || "User",
          },
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        existingConversationId = newConversation.id;
      }
      setConversationId(existingConversationId);
      setChatOtherUserId(selectedItem.userId);
      setScreen("messages");
    } catch (error: any) { Alert.alert("Messaging Error", error.message); }
    setLoading(false);
  };

  const openConversationFromList = async (convo: Conversation) => {
    setLoading(true);
    try {
      const item = items.find((i) => i.id === convo.itemId);
      if (item) { setSelectedItem(item); }
      else { setSelectedItem({ id: convo.itemId, title: convo.itemTitle, type: "LOST", description: "", category: "", location: "", status: "", userId: convo.otherUserId || "", userEmail: convo.otherUserEmail || "" }); }
      setConversationId(convo.id);
      setChatOtherUserId(convo.otherUserId || convo.participants.find((id) => id !== user?.uid) || null);
      setScreen("messages");
    } catch (error: any) { Alert.alert("Error", error.message); }
    setLoading(false);
  };

  const openNotification = async (notif: Notification) => {
    await markNotificationRead(notif.id);
    if (notif.type === "MESSAGE" && notif.conversationId) {
      const existing = conversations.find((c) => c.id === notif.conversationId);
      if (existing) {
        await openConversationFromList(existing);
        return;
      }
      try {
        const convoSnap = await getDoc(doc(db, "conversations", notif.conversationId));
        if (convoSnap.exists()) {
          const data = convoSnap.data();
          const participants: string[] = data.participants || [];
          const otherUserId = participants.find((id) => id !== user?.uid) || "";
          const emails = data.participantEmails || {};
          await openConversationFromList({
            id: convoSnap.id,
            itemId: data.itemId,
            itemTitle: data.itemTitle,
            participants,
            lastMessage: data.lastMessage || "",
            lastMessageTime: data.updatedAt,
            otherUserId,
            otherUserEmail: emails[otherUserId] || data.otherUserEmail || "User",
          });
          return;
        }
      } catch (error: any) {
        console.log("Error opening conversation from notification:", error.message);
      }
    }
    if (notif.itemId) {
      const foundItem = items.find((i) => i.id === notif.itemId);
      if (foundItem) {
        setDetailsBackScreen("notifications");
        setSelectedItem(foundItem);
        setScreen("details");
      }
    }
  };

  const sendMessage = async () => {
    if (!user || !conversationId || !selectedItem || !messageText.trim()) return;
    const receiverId = chatOtherUserId || selectedItem.userId;
    if (!receiverId || receiverId === user.uid) { Alert.alert("Notice", "You cannot message yourself."); return; }
    const text = messageText.trim();
    setMessageText("");
    try {
      await addDoc(collection(db, "conversations", conversationId, "messages"), { senderId: user.uid, receiverId, text: text, createdAt: serverTimestamp() });
      await updateDoc(doc(db, "conversations", conversationId), { lastMessage: text, updatedAt: serverTimestamp() });
      await createNotification(receiverId, "New Message", `Someone messaged you about "${selectedItem.title}"`, "MESSAGE", selectedItem.id, conversationId);
    } catch (error: any) { Alert.alert("Error", error.message); }
  };

  const calculateMatches = async () => {
    setLoading(true);
    try {
      const allItems = await fetchItems();
      setItems(allItems);
      const lostItems = allItems.filter((item) => !item.hidden && (item.type || "").toUpperCase() === "LOST" && (item.status || "").toUpperCase() === "LOST");
      const foundItems = allItems.filter((item) => !item.hidden && (item.type || "").toUpperCase() === "FOUND" && (item.status || "").toUpperCase() === "FOUND");
      const results: { lostItem: Item; foundItem: Item; score: number }[] = [];
      lostItems.forEach((lostItem) => { foundItems.forEach((foundItem) => { const score = getMatchScore(lostItem, foundItem); if (score >= 40) { results.push({ lostItem, foundItem, score }); } }); });
      results.sort((a, b) => b.score - a.score);
      setMatchResults(results);
      setScreen("matches");
    } catch (error: any) { Alert.alert("Matching Error", error.message); }
    setLoading(false);
  };

  const greetingName = (user?.email || "there").split("@")[0];

  const BackLink = ({ label, onPress }: { label: string; onPress: () => void }) => (
    <TouchableOpacity onPress={onPress} style={styles.backButton}>
      <Ionicons name="chevron-back" size={22} color={COLORS.primary} />
      <Text style={styles.backText}>{label}</Text>
    </TouchableOpacity>
  );

  const Btn = ({ label, onPress, variant = "primary", icon, disabled, busy }: { label: string; onPress: () => void; variant?: "primary" | "secondary" | "danger" | "success" | "edit"; icon: IconName; disabled?: boolean; busy?: boolean }) => (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled || busy}
      style={[
        styles.btn,
        variant === "primary" && styles.btnPrimary,
        variant === "secondary" && styles.btnSecondary,
        variant === "danger" && styles.btnDanger,
        variant === "success" && styles.btnSuccess,
        variant === "edit" && styles.btnEdit,
      ]}
    >
      {busy ? <ActivityIndicator color={variant === "secondary" ? COLORS.primary : "#fff"} /> : (
        <View style={styles.btnInner}>
          <Ionicons name={icon} size={20} color={variant === "secondary" ? COLORS.primary : variant === "danger" ? COLORS.danger : variant === "edit" ? COLORS.primary : "#fff"} />
          <Text style={[styles.buttonText, variant === "secondary" && styles.secondaryButtonText, variant === "danger" && styles.deleteButtonText, variant === "edit" && styles.editButtonText]}>{label}</Text>
        </View>
      )}
    </TouchableOpacity>
  );

  const TypePill = ({ type }: { type: string }) => {
    const lost = (type || "").toUpperCase() === "LOST";
    return (
      <View style={[styles.typePill, lost ? styles.lostPill : styles.foundPill]}>
        <Text style={[styles.typePillText, lost ? styles.lostPillText : styles.foundPillText]}>{type}</Text>
      </View>
    );
  };

  const ItemPhoto = ({ uri, tall }: { uri?: string; tall?: boolean }) => (
    uri ? <Image source={{ uri }} style={tall ? styles.detailImage : styles.cardImage} /> : (
      <View style={[styles.photoPlaceholder, tall && styles.detailPlaceholder]}>
        <Ionicons name="image-outline" size={tall ? 48 : 36} color={COLORS.muted} />
      </View>
    )
  );

  const InfoRow = ({ icon, text }: { icon: IconName; text?: string }) => (
    <View style={styles.infoRow}>
      <Ionicons name={icon} size={16} color={COLORS.muted} />
      <Text style={styles.infoRowText}>{text}</Text>
    </View>
  );

  const StatusPill = ({ status }: { status: string }) => {
    const recovered = status === "RECOVERED";
    return (
      <View style={[styles.statusPill, recovered && styles.statusPillOk]}>
        {recovered ? <Ionicons name="checkmark-circle" size={14} color={COLORS.success} /> : null}
        <Text style={[styles.statusPillText, recovered && styles.recoveredText]}>{status}</Text>
      </View>
    );
  };

  const EmptyState = ({ icon, title, line }: { icon: IconName; title: string; line: string }) => (
    <View style={styles.emptyState}>
      <Ionicons name={icon} size={56} color={COLORS.muted} />
      <Text style={styles.emptyStateTitle}>{title}</Text>
      <Text style={styles.emptyStateLine}>{line}</Text>
    </View>
  );

  const CategoryPickerModal = ({ visible, onClose, onSelect, selectedCategory }: { visible: boolean; onClose: () => void; onSelect: (category: string) => void; selectedCategory: string }) => (
    <Modal visible={visible} transparent animationType="slide">
      <View style={styles.modalOverlay}>
        <View style={styles.modalContent}>
          <Text style={styles.modalTitle}>Select Category</Text>
          <ScrollView style={styles.categoryList}>
            {CATEGORIES.map((cat) => (
              <TouchableOpacity key={cat} style={[styles.categoryOption, selectedCategory === cat && styles.categorySelected]} onPress={() => { onSelect(cat); onClose(); }}>
                <Text style={[styles.categoryOptionText, selectedCategory === cat && styles.categorySelectedText]}>{cat}</Text>
                {selectedCategory === cat && <Ionicons name="checkmark" size={18} color={COLORS.primary} />}
              </TouchableOpacity>
            ))}
          </ScrollView>
          <TouchableOpacity style={styles.modalCloseButton} onPress={onClose}><Text style={styles.modalCloseText}>Cancel</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  // PRIVACY SCREEN (also available before login)
  if (screen === "privacy") {
    return (
      <ScrollView style={styles.container}>
        <BackLink label="Back" onPress={() => setScreen(user ? "profile" : "home")} />
        <Text style={styles.pageTitle}>Privacy Notice</Text>
        <View style={styles.privacyCard}>
          <Text style={styles.privacyBody}>{PRIVACY_TEXT}</Text>
        </View>
      </ScrollView>
    );
  }

  // LOGIN SCREEN
  if (!user) {
    return (
      <View style={styles.authShell}>
        <View style={styles.authHeader}>
          <Ionicons name="search-circle" size={84} color="#fff" />
          <Text style={styles.authBrand}>Campus Lost & Found</Text>
          <Text style={styles.authCampus}>SMSU Campus Lost & Found</Text>
        </View>
        <ScrollView contentContainerStyle={styles.authScroll} keyboardShouldPersistTaps="handled">
          <View style={styles.authCard}>
            <Text style={styles.subtitle}>{isRegister ? "Create your account" : "Welcome back"}</Text>
            <Text style={styles.campusHint}>Sign in with your SMSU email.</Text>
            <TextInput style={styles.input} placeholder="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" placeholderTextColor={COLORS.muted} />
            <TextInput style={styles.input} placeholder="Password" value={password} onChangeText={setPassword} secureTextEntry placeholderTextColor={COLORS.muted} />
            {isRegister && (
              <TouchableOpacity style={styles.privacyCheckRow} onPress={() => setPrivacyAgreed(!privacyAgreed)}>
                <View style={[styles.checkbox, privacyAgreed && styles.checkboxChecked]}>{privacyAgreed ? <Ionicons name="checkmark" size={16} color="#fff" /> : null}</View>
                <Text style={styles.privacyCheckText}>I agree to the privacy notice</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={() => setScreen("privacy")} style={styles.linkButton}>
              <Text style={styles.linkText}>Read privacy notice</Text>
            </TouchableOpacity>
            <Btn label={isRegister ? "Create Account" : "Login"} icon={isRegister ? "person-add" : "log-in"} onPress={handleAuth} disabled={loading} busy={loading} />
            <TouchableOpacity onPress={() => setIsRegister(!isRegister)} style={styles.linkButton}>
              <Text style={styles.linkText}>{isRegister ? "Already have an account? Login" : "Don't have an account? Register"}</Text>
            </TouchableOpacity>
            {!isRegister && (
              <TouchableOpacity onPress={handleForgotPassword} style={styles.forgotButton}>
                <Text style={styles.forgotText}>Forgot Password?</Text>
              </TouchableOpacity>
            )}
          </View>
        </ScrollView>
      </View>
    );
  }

  // EDIT SCREEN
  if (screen === "edit" && selectedItem) {
    return (
      <ScrollView style={styles.container}>
        <BackLink label="Cancel" onPress={() => setScreen("details")} />
        <Text style={styles.pageTitle}>Edit Item</Text>
        <Text style={styles.fieldLabel}>Item Name</Text>
        <TextInput style={styles.input} placeholder="Item name" value={editTitle} onChangeText={setEditTitle} placeholderTextColor={COLORS.muted} />
        <Text style={styles.fieldLabel}>Description</Text>
        <TextInput style={[styles.input, styles.textArea]} placeholder="Description" value={editDescription} onChangeText={setEditDescription} multiline placeholderTextColor={COLORS.muted} />
        <Text style={styles.fieldLabel}>Category</Text>
        <TouchableOpacity style={styles.pickerButton} onPress={() => setShowEditCategoryModal(true)}>
          <View style={styles.pickerLeft}><Ionicons name="pricetag" size={18} color={COLORS.muted} /><Text style={editCategory ? styles.pickerText : styles.pickerPlaceholder}>{editCategory || "Select a category"}</Text></View>
          <Ionicons name="chevron-down" size={18} color={COLORS.muted} />
        </TouchableOpacity>
        <CategoryPickerModal visible={showEditCategoryModal} onClose={() => setShowEditCategoryModal(false)} onSelect={setEditCategory} selectedCategory={editCategory} />
        <Text style={styles.fieldLabel}>Location</Text>
        <View style={styles.inputIconWrap}><Ionicons name="location" size={18} color={COLORS.muted} /><TextInput style={styles.inputFlex} placeholder="Location" value={editLocation} onChangeText={setEditLocation} placeholderTextColor={COLORS.muted} /></View>
        <Text style={styles.fieldLabel}>Date {selectedItem.type === "LOST" ? "Lost" : "Found"}</Text>
        <TouchableOpacity style={styles.pickerButton} onPress={() => setShowEditDatePicker(true)}>
          <View style={styles.pickerLeft}><Ionicons name="calendar" size={18} color={COLORS.muted} /><Text style={editDate ? styles.pickerText : styles.pickerPlaceholder}>{editDate || "Select date"}</Text></View>
        </TouchableOpacity>
        {showEditDatePicker && (<DateTimePicker value={editDateObj} mode="date" display={Platform.OS === "ios" ? "spinner" : "default"} onChange={(event, selectedDate) => { setShowEditDatePicker(Platform.OS === "ios"); if (selectedDate) { setEditDateObj(selectedDate); setEditDate(formatDate(selectedDate)); } }} />)}
        <ItemPhoto uri={editImage || undefined} />
        <Btn label={editImage ? "Change Photo" : "Add Photo (Optional)"} icon="camera" variant="secondary" onPress={() => pickImage("edit")} />
        <Btn label="Save Changes" icon="create" onPress={handleSaveEdit} disabled={loading} busy={loading} />
        <Btn label="Delete Item" icon="trash" variant="danger" onPress={() => handleDeleteItem(selectedItem)} />
      </ScrollView>
    );
  }

  // CONVERSATIONS SCREEN
  if (screen === "conversations") {
    return (
      <View style={styles.container}>
        <BackLink label="Home" onPress={() => setScreen("home")} />
        <Text style={styles.pageTitle}>My Messages</Text>
        {loading ? (<ActivityIndicator size="large" color={COLORS.primary} style={{ marginTop: 40 }} />) : (
          <FlatList
            data={conversations}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefreshConversations} colors={[COLORS.primary]} tintColor={COLORS.primary} />}
            renderItem={({ item }) => (
              <TouchableOpacity style={styles.convoCard} onPress={() => openConversationFromList(item)}>
                <View style={styles.convoIcon}><Ionicons name="chatbubbles" size={22} color={COLORS.primary} /></View>
                <View style={styles.convoContent}>
                  <Text style={styles.convoTitle} numberOfLines={1}>{item.itemTitle}</Text>
                  <Text style={styles.convoLastMessage} numberOfLines={1}>{item.otherUserEmail || "User"}</Text>
                  <Text style={styles.convoLastMessage} numberOfLines={1}>{item.lastMessage || "No messages yet"}</Text>
                </View>
                <Text style={styles.convoTime}>{formatMessageTime(item.lastMessageTime)}</Text>
              </TouchableOpacity>
            )}
            ListEmptyComponent={<EmptyState icon="chatbubbles-outline" title="No conversations yet" line="Start a conversation by messaging someone about their item." />}
          />
        )}
      </View>
    );
  }

  // NOTIFICATIONS SCREEN
  if (screen === "notifications") {
    return (
      <View style={styles.container}>
        <BackLink label="Home" onPress={() => setScreen("home")} />
        <View style={styles.notifHeader}>
          <Text style={styles.pageTitle}>Notifications</Text>
          {unreadCount > 0 && (<TouchableOpacity onPress={markAllNotificationsRead}><Text style={styles.markAllRead}>Mark all read</Text></TouchableOpacity>)}
        </View>
        <FlatList
          data={notifications}
          keyExtractor={(item) => item.id}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefreshNotifications} colors={[COLORS.primary]} tintColor={COLORS.primary} />}
          renderItem={({ item }) => {
            const icon: IconName = item.type === "MATCH" ? "git-compare" : item.type === "MESSAGE" ? "chatbubbles" : "checkmark-circle";
            const tint = item.type === "MATCH" ? COLORS.accent : item.type === "MESSAGE" ? COLORS.primary : COLORS.success;
            return (
              <TouchableOpacity style={[styles.notifCard, !item.read && styles.notifUnread]} onPress={() => openNotification(item)}>
                <View style={[styles.notifIconContainer, { backgroundColor: `${tint}22` }]}><Ionicons name={icon} size={22} color={tint} /></View>
                <View style={styles.notifContent}>
                  <Text style={styles.notifTitle}>{item.title}</Text>
                  <Text style={styles.notifMessage}>{item.message}</Text>
                  {!item.read && <View style={styles.unreadDot} />}
                </View>
              </TouchableOpacity>
            );
          }}
          ListEmptyComponent={<EmptyState icon="notifications-outline" title="No notifications yet" line="You'll be notified about messages, possible matches, and recovered items." />}
        />
      </View>
    );
  }

  // DETAILS SCREEN
  if (screen === "details" && selectedItem) {
    return (
      <ScrollView style={styles.container}>
        <BackLink label="Back" onPress={() => setScreen(detailsBackScreen)} />
        <ItemPhoto uri={selectedItem.imageUrl} tall />
        <View style={styles.detailTitleRow}>
          <Text style={styles.pageTitle}>{selectedItem.title}</Text>
          <TypePill type={selectedItem.type} />
        </View>
        <View style={styles.detailCard}>
          <View style={styles.detailInfoRow}><Ionicons name="pricetag" size={18} color={COLORS.muted} /><View><Text style={styles.detailLabel}>Category</Text><Text style={styles.detailValue}>{selectedItem.category}</Text></View></View>
          <View style={styles.detailInfoRow}><Ionicons name="document-text-outline" size={18} color={COLORS.muted} /><View style={{ flex: 1 }}><Text style={styles.detailLabel}>Description</Text><Text style={styles.detailValue}>{selectedItem.description}</Text></View></View>
          <View style={styles.detailInfoRow}><Ionicons name="location" size={18} color={COLORS.muted} /><View><Text style={styles.detailLabel}>Location</Text><Text style={styles.detailValue}>{selectedItem.location}</Text></View></View>
          <View style={styles.detailInfoRow}><Ionicons name="calendar" size={18} color={COLORS.muted} /><View><Text style={styles.detailLabel}>Date</Text><Text style={styles.detailValue}>{selectedItem.dateLost || selectedItem.dateFound}</Text></View></View>
          <View style={styles.detailInfoRow}><Ionicons name="checkmark-circle" size={18} color={COLORS.muted} /><View><Text style={styles.detailLabel}>Status</Text><StatusPill status={selectedItem.status} /></View></View>
          {selectedItem.hidden ? <Text style={styles.hiddenBanner}>This post is hidden by a moderator.</Text> : null}
        </View>
        {selectedItem.userId === user?.uid ? (
          <>
            <View style={styles.ownerNotice}><Text style={styles.ownerNoticeText}>This is your own report.</Text></View>
            <Btn label="Edit Item" icon="create" variant="edit" onPress={() => openEditScreen(selectedItem)} />
            {selectedItem.status !== "RECOVERED" ? (
              <Btn label="Mark as Recovered" icon="checkmark-circle" variant="success" onPress={() => markAsRecovered(selectedItem)} />
            ) : (
              <View style={styles.recoveredNotice}><Ionicons name="checkmark-circle" size={18} color={COLORS.success} /><Text style={styles.recoveredNoticeText}>This item has been recovered.</Text></View>
            )}
            <Btn label="Delete Item" icon="trash" variant="danger" onPress={() => handleDeleteItem(selectedItem)} />
            {isModerator ? (
              <Btn label={selectedItem.hidden ? "Unhide Post" : "Hide Post"} icon={selectedItem.hidden ? "eye" : "eye-off"} variant="edit" onPress={() => toggleHiddenItem(selectedItem)} />
            ) : null}
          </>
        ) : (
          <>
            <Btn label="Message Owner" icon="chatbubbles" onPress={openConversation} disabled={loading} busy={loading} />
            {isModerator ? (
              <>
                <Btn label={selectedItem.hidden ? "Unhide Post" : "Hide Post"} icon={selectedItem.hidden ? "eye" : "eye-off"} variant="edit" onPress={() => toggleHiddenItem(selectedItem)} />
                <Btn label="Delete as Moderator" icon="trash" variant="danger" onPress={() => handleDeleteItem(selectedItem)} />
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    );
  }

  // MATCHES SCREEN
  if (screen === "matches") {
    return (
      <ScrollView style={styles.container}>
        <BackLink label="Home" onPress={() => setScreen("home")} />
        <Text style={styles.pageTitle}>Possible Matches</Text>
        <Text style={styles.matchIntro}>Matches are based on category, location, keywords, and date.</Text>
        {matchResults.length === 0 ? (
          <EmptyState icon="git-compare-outline" title="No possible matches yet" line="Add detailed lost and found reports to improve matching." />
        ) : (
          matchResults.map((match, index) => {
            const reasons = getMatchBreakdown(match.lostItem, match.foundItem);
            const scoreColor = match.score >= 75 ? COLORS.success : match.score >= 50 ? COLORS.accent : COLORS.muted;
            return (
              <View key={`${match.lostItem.id}-${match.foundItem.id}-${index}`} style={styles.matchCard}>
                <View style={[styles.matchScoreCircle, { backgroundColor: `${scoreColor}22`, borderColor: scoreColor }]}><Text style={[styles.matchScore, { color: scoreColor }]}>{match.score}%</Text></View>
                <Text style={[styles.matchLabel, { color: scoreColor }]}>{getMatchLabel(match.score)}</Text>
                <Text style={styles.matchReasonTitle}>Why this matches</Text>
                <View style={styles.reasonBox}>
                  {([
                    ["Category", reasons.category],
                    ["Location", reasons.location],
                    ["Keywords", reasons.keywords],
                    ["Date", reasons.date],
                  ] as const).map(([label, ok]) => (
                    <View key={label} style={styles.reasonChip}>
                      <Ionicons name={ok ? "checkmark-circle" : "ellipse-outline"} size={16} color={ok ? COLORS.success : COLORS.muted} />
                      <Text style={styles.reasonText}>{label}</Text>
                    </View>
                  ))}
                </View>
                <View style={styles.matchPair}>
                  <View style={styles.matchMini}>
                    <TypePill type="LOST" />
                    <Text style={styles.matchItemTitle}>{match.lostItem.title}</Text>
                    <InfoRow icon="pricetag" text={match.lostItem.category} />
                    <InfoRow icon="location" text={match.lostItem.location} />
                    <InfoRow icon="calendar" text={match.lostItem.dateLost} />
                  </View>
                  <Ionicons name="arrow-forward" size={20} color={COLORS.muted} />
                  <View style={styles.matchMini}>
                    <TypePill type="FOUND" />
                    <Text style={styles.matchItemTitle}>{match.foundItem.title}</Text>
                    <InfoRow icon="pricetag" text={match.foundItem.category} />
                    <InfoRow icon="location" text={match.foundItem.location} />
                    <InfoRow icon="calendar" text={match.foundItem.dateFound} />
                  </View>
                </View>
                <Btn label="View Found Item" icon="cube" onPress={() => { setSelectedItem(match.foundItem); setDetailsBackScreen("matches"); setScreen("details"); }} />
              </View>
            );
          })
        )}
      </ScrollView>
    );
  }

  // MESSAGES SCREEN
  if (screen === "messages" && selectedItem && conversationId) {
    return (
      <KeyboardAvoidingView style={styles.messageContainer} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? 10 : 0}>
        <BackLink label="Back to Messages" onPress={() => setScreen("conversations")} />
        <View style={styles.messageItemHeader}>
          <Text style={styles.messageItemTitle}>{selectedItem.title}</Text>
          <Text style={styles.messageItemSubtitle}>{selectedItem.type} • {selectedItem.location}</Text>
        </View>
        <FlatList
          ref={messageListRef}
          style={styles.messageList}
          data={messages}
          keyExtractor={(item) => item.id}
          onContentSizeChange={() => messageListRef.current?.scrollToEnd({ animated: true })}
          onLayout={() => messageListRef.current?.scrollToEnd({ animated: false })}
          renderItem={({ item }) => {
            const isMine = item.senderId === user?.uid;
            return (
              <View style={[styles.messageBubble, isMine ? styles.myMessage : styles.theirMessage]}>
                <Text style={isMine ? styles.myMessageText : styles.theirMessageText}>{item.text}</Text>
                <Text style={[styles.messageTime, isMine ? styles.myMessageTime : styles.theirMessageTime]}>{formatMessageTime(item.createdAt)}</Text>
              </View>
            );
          }}
          ListEmptyComponent={<EmptyState icon="chatbubbles-outline" title="No messages yet" line="Start the conversation!" />}
        />
        <View style={styles.messageInputRow}>
          <TextInput style={styles.messageInput} placeholder="Type a message..." value={messageText} onChangeText={setMessageText} multiline placeholderTextColor={COLORS.muted} />
          <TouchableOpacity style={styles.sendButton} onPress={sendMessage}><Ionicons name="send" size={18} color="#fff" /></TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    );
  }

  // LOST ITEM SCREEN
  if (screen === "lost") {
    return (
      <ScrollView style={styles.container}>
        <BackLink label="Back" onPress={() => setScreen("home")} />
        <Text style={styles.pageTitle}>Report Lost Item</Text>
        <Text style={styles.fieldLabel}>Item Name</Text>
        <TextInput style={styles.input} placeholder="e.g., Black Backpack" value={lostTitle} onChangeText={setLostTitle} placeholderTextColor={COLORS.muted} />
        <Text style={styles.fieldLabel}>Description</Text>
        <TextInput style={[styles.input, styles.textArea]} placeholder="Describe your item in detail..." value={lostDescription} onChangeText={setLostDescription} multiline placeholderTextColor={COLORS.muted} />
        <Text style={styles.fieldLabel}>Category</Text>
        <TouchableOpacity style={styles.pickerButton} onPress={() => setShowLostCategoryModal(true)}>
          <View style={styles.pickerLeft}><Ionicons name="pricetag" size={18} color={COLORS.muted} /><Text style={lostCategory ? styles.pickerText : styles.pickerPlaceholder}>{lostCategory || "Select a category"}</Text></View>
          <Ionicons name="chevron-down" size={18} color={COLORS.muted} />
        </TouchableOpacity>
        <CategoryPickerModal visible={showLostCategoryModal} onClose={() => setShowLostCategoryModal(false)} onSelect={setLostCategory} selectedCategory={lostCategory} />
        <Text style={styles.fieldLabel}>Location</Text>
        <View style={styles.inputIconWrap}><Ionicons name="location" size={18} color={COLORS.muted} /><TextInput style={styles.inputFlex} placeholder="e.g., Library, Building A" value={lostLocation} onChangeText={setLostLocation} placeholderTextColor={COLORS.muted} /></View>
        <Text style={styles.fieldLabel}>Date Lost</Text>
        <TouchableOpacity style={styles.pickerButton} onPress={() => setShowLostDatePicker(true)}>
          <View style={styles.pickerLeft}><Ionicons name="calendar" size={18} color={COLORS.muted} /><Text style={dateLost ? styles.pickerText : styles.pickerPlaceholder}>{dateLost || "Select date"}</Text></View>
        </TouchableOpacity>
        {showLostDatePicker && (<DateTimePicker value={lostDateObj} mode="date" display={Platform.OS === "ios" ? "spinner" : "default"} maximumDate={new Date()} onChange={(event, selectedDate) => { setShowLostDatePicker(Platform.OS === "ios"); if (selectedDate) { setLostDateObj(selectedDate); setDateLost(formatDate(selectedDate)); } }} />)}
        {Platform.OS === "ios" && showLostDatePicker && (<TouchableOpacity style={styles.datePickerDone} onPress={() => setShowLostDatePicker(false)}><Text style={styles.datePickerDoneText}>Done</Text></TouchableOpacity>)}
        <ItemPhoto uri={lostImage || undefined} />
        <Btn label={lostImage ? "Change Photo" : "Add Photo (Optional)"} icon="camera" variant="secondary" onPress={() => pickImage("lost")} />
        <Btn label="Submit Lost Item" icon="search" onPress={handleSubmitLostItem} disabled={loading} busy={loading} />
      </ScrollView>
    );
  }

  const renderItemCard = (item: Item, onPress: () => void, extra?: React.ReactNode) => (
    <TouchableOpacity style={styles.itemCard} onPress={onPress}>
      <ItemPhoto uri={item.imageUrl} />
      <View style={styles.itemBody}>
        <View style={styles.itemHeader}>
          <Text style={styles.itemTitle}>{item.title}</Text>
          <TypePill type={item.type} />
        </View>
        <InfoRow icon="pricetag" text={item.category} />
        <InfoRow icon="location" text={item.location} />
        <InfoRow icon="calendar" text={item.dateLost || item.dateFound} />
        <StatusPill status={item.status} />
        {extra}
      </View>
    </TouchableOpacity>
  );

  // FOUND ITEM SCREEN
  if (screen === "found") {
    return (
      <ScrollView style={styles.container}>
        <BackLink label="Back" onPress={() => setScreen("home")} />
        <Text style={styles.pageTitle}>Report Found Item</Text>
        <Text style={styles.fieldLabel}>Item Name</Text>
        <TextInput style={styles.input} placeholder="e.g., Blue Water Bottle" value={foundTitle} onChangeText={setFoundTitle} placeholderTextColor={COLORS.muted} />
        <Text style={styles.fieldLabel}>Description</Text>
        <TextInput style={[styles.input, styles.textArea]} placeholder="Describe the item in detail..." value={foundDescription} onChangeText={setFoundDescription} multiline placeholderTextColor={COLORS.muted} />
        <Text style={styles.fieldLabel}>Category</Text>
        <TouchableOpacity style={styles.pickerButton} onPress={() => setShowFoundCategoryModal(true)}>
          <View style={styles.pickerLeft}><Ionicons name="pricetag" size={18} color={COLORS.muted} /><Text style={foundCategory ? styles.pickerText : styles.pickerPlaceholder}>{foundCategory || "Select a category"}</Text></View>
          <Ionicons name="chevron-down" size={18} color={COLORS.muted} />
        </TouchableOpacity>
        <CategoryPickerModal visible={showFoundCategoryModal} onClose={() => setShowFoundCategoryModal(false)} onSelect={setFoundCategory} selectedCategory={foundCategory} />
        <Text style={styles.fieldLabel}>Location</Text>
        <View style={styles.inputIconWrap}><Ionicons name="location" size={18} color={COLORS.muted} /><TextInput style={styles.inputFlex} placeholder="e.g., Cafeteria, Room 101" value={foundLocation} onChangeText={setFoundLocation} placeholderTextColor={COLORS.muted} /></View>
        <Text style={styles.fieldLabel}>Date Found</Text>
        <TouchableOpacity style={styles.pickerButton} onPress={() => setShowFoundDatePicker(true)}>
          <View style={styles.pickerLeft}><Ionicons name="calendar" size={18} color={COLORS.muted} /><Text style={dateFound ? styles.pickerText : styles.pickerPlaceholder}>{dateFound || "Select date"}</Text></View>
        </TouchableOpacity>
        {showFoundDatePicker && (<DateTimePicker value={foundDateObj} mode="date" display={Platform.OS === "ios" ? "spinner" : "default"} maximumDate={new Date()} onChange={(event, selectedDate) => { setShowFoundDatePicker(Platform.OS === "ios"); if (selectedDate) { setFoundDateObj(selectedDate); setDateFound(formatDate(selectedDate)); } }} />)}
        {Platform.OS === "ios" && showFoundDatePicker && (<TouchableOpacity style={styles.datePickerDone} onPress={() => setShowFoundDatePicker(false)}><Text style={styles.datePickerDoneText}>Done</Text></TouchableOpacity>)}
        <ItemPhoto uri={foundImage || undefined} />
        <Btn label={foundImage ? "Change Photo" : "Add Photo (Optional)"} icon="camera" variant="secondary" onPress={() => pickImage("found")} />
        <Btn label="Submit Found Item" icon="cube" onPress={handleSubmitFoundItem} disabled={loading} busy={loading} />
      </ScrollView>
    );
  }

  // BROWSE SCREEN
  if (screen === "browse") {
    return (
      <View style={styles.container}>
        <BackLink label="Home" onPress={() => setScreen("home")} />
        <Text style={styles.pageTitle}>Browse Items</Text>
        <TextInput style={styles.input} placeholder="Search items..." value={searchText} onChangeText={setSearchText} placeholderTextColor={COLORS.muted} />
        <View style={styles.segment}>
          {(["ALL", "LOST", "FOUND"] as const).map((t) => (
            <TouchableOpacity key={t} style={[styles.segmentBtn, typeFilter === t && styles.segmentBtnOn]} onPress={() => setTypeFilter(t)}>
              <Text style={typeFilter === t ? styles.segmentTextOn : styles.segmentText}>{t === "ALL" ? "All" : t === "LOST" ? "Lost" : "Found"}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <TextInput style={styles.input} placeholder="Filter by category" value={categoryFilter} onChangeText={setCategoryFilter} placeholderTextColor={COLORS.muted} />
        <TextInput style={styles.input} placeholder="Filter by location" value={locationFilter} onChangeText={setLocationFilter} placeholderTextColor={COLORS.muted} />
        <TouchableOpacity style={styles.clearButton} onPress={clearFilters}><Text style={styles.clearText}>Clear Filters</Text></TouchableOpacity>
        <Text style={styles.sortLabel}>Sort by</Text>
        <View style={styles.sortRow}>
          {([["newest", "Newest"], ["oldest", "Oldest"], ["az", "A-Z"], ["za", "Z-A"]] as const).map(([key, label]) => (
            <TouchableOpacity key={key} style={[styles.chip, sortBy === key && styles.chipOn]} onPress={() => setSortBy(key)}>
              <Text style={sortBy === key ? styles.chipTextOn : styles.chipText}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <Text style={styles.resultText}>{filteredItems.length} item(s) found</Text>
        <FlatList
          data={filteredItems}
          keyExtractor={(item) => item.id}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefreshBrowse} colors={[COLORS.primary]} tintColor={COLORS.primary} />}
          renderItem={({ item }) => renderItemCard(item, () => { setSelectedItem(item); setDetailsBackScreen("browse"); setScreen("details"); })}
          ListEmptyComponent={<EmptyState icon="search-outline" title="No items yet" line="No items yet. Be the first to report one." />}
        />
      </View>
    );
  }

  // PROFILE SCREEN
  if (screen === "profile") {
    const myItems = items.filter((item) => item.userId === user?.uid);
    const lostCount = myItems.filter((item) => item.type === "LOST").length;
    const foundCount = myItems.filter((item) => item.type === "FOUND").length;
    const recoveredCount = myItems.filter((item) => item.status === "RECOVERED").length;
    return (
      <ScrollView style={styles.container} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefreshProfile} colors={[COLORS.primary]} tintColor={COLORS.primary} />}>
        <BackLink label="Home" onPress={() => setScreen("home")} />
        <Text style={styles.pageTitle}>My Profile</Text>
        <View style={styles.profileCard}>
          <View style={styles.profileIconWrap}><Ionicons name="person" size={32} color={COLORS.primary} /></View>
          <Text style={styles.profileLabel}>Email</Text>
          <Text style={styles.profileEmail}>{user?.email}</Text>
          <Text style={styles.profileHint}>SMSU Campus Lost & Found</Text>
        </View>
        <Text style={styles.sectionTitle}>My Reports</Text>
        <View style={styles.statsRow}>
          <View style={styles.statCard}><Text style={styles.statNumber}>{myItems.length}</Text><Text style={styles.statLabel}>Total</Text></View>
          <View style={styles.statCard}><Text style={styles.statNumber}>{lostCount}</Text><Text style={styles.statLabel}>Lost</Text></View>
          <View style={styles.statCard}><Text style={styles.statNumber}>{foundCount}</Text><Text style={styles.statLabel}>Found</Text></View>
          <View style={styles.statCard}><Text style={[styles.statNumber, { color: COLORS.success }]}>{recoveredCount}</Text><Text style={styles.statLabel}>Recovered</Text></View>
        </View>
        <Text style={styles.sectionTitle}>My Reported Items</Text>
        {myItems.length === 0 ? (<EmptyState icon="person-outline" title="No reports yet" line="You haven't reported any items yet." />) : (
          myItems.map((item) => (
            <View key={item.id}>
              {renderItemCard(item, () => { setSelectedItem(item); setDetailsBackScreen("profile"); setScreen("details"); })}
            </View>
          ))
        )}
        <Btn label="Privacy Notice" icon="document-text-outline" variant="secondary" onPress={() => setScreen("privacy")} />
        <TouchableOpacity onPress={handleLogout} style={styles.logoutTextBtn}><Text style={styles.logoutText}>Logout</Text></TouchableOpacity>
      </ScrollView>
    );
  }

  // MODERATION SCREEN
  if (screen === "moderate") {
    if (!isModerator) {
      return (
        <View style={styles.container}>
          <BackLink label="Home" onPress={() => setScreen("home")} />
          <Text style={styles.pageTitle}>Moderation</Text>
          <EmptyState icon="shield-checkmark-outline" title="Not a moderator" line="You are not a moderator." />
        </View>
      );
    }
    return (
      <View style={styles.container}>
        <BackLink label="Home" onPress={() => setScreen("home")} />
        <Text style={styles.pageTitle}>Moderation</Text>
        <Text style={styles.matchIntro}>Hide posts that are inappropriate or not related to lost-and-found. Hidden posts leave browse and matching.</Text>
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefreshProfile} colors={[COLORS.primary]} tintColor={COLORS.primary} />}
          renderItem={({ item }) => renderItemCard(item, () => { setSelectedItem(item); setDetailsBackScreen("moderate"); setScreen("details"); }, (
            <>
              <Text style={styles.reportedBy}>Reported by {item.userEmail}</Text>
              {item.hidden ? <Text style={styles.hiddenBanner}>Hidden</Text> : <Text style={styles.statusText}>Visible</Text>}
            </>
          ))}
          ListEmptyComponent={<EmptyState icon="shield-checkmark-outline" title="Nothing to review" line="No items to review." />}
        />
      </View>
    );
  }

  // HOME SCREEN WITH DASHBOARD
  return (
    <ScrollView style={styles.homeScroll} contentContainerStyle={{ paddingBottom: 40 }}>
      <View style={styles.homeNavy}>
        <View>
          <Text style={styles.homeHello}>Hello,</Text>
          <Text style={styles.homeName}>{greetingName}</Text>
        </View>
        <TouchableOpacity style={styles.notifBell} onPress={() => setScreen("notifications")}>
          <Ionicons name="notifications" size={26} color="#fff" />
          {unreadCount > 0 && (<View style={styles.bellBadge}><Text style={styles.bellBadgeText}>{unreadCount > 9 ? "9+" : unreadCount}</Text></View>)}
        </TouchableOpacity>
      </View>
      <View style={styles.homeBody}>
        <View style={styles.statsGrid}>
          <View style={styles.statMini}><Ionicons name="search" size={18} color={COLORS.danger} /><Text style={styles.statMiniNumber}>{items.filter((i) => !i.hidden && i.type === "LOST" && i.status !== "RECOVERED").length}</Text><Text style={styles.statMiniLabel}>Lost</Text></View>
          <View style={styles.statMini}><Ionicons name="cube" size={18} color={COLORS.success} /><Text style={styles.statMiniNumber}>{items.filter((i) => !i.hidden && i.type === "FOUND" && i.status !== "RECOVERED").length}</Text><Text style={styles.statMiniLabel}>Found</Text></View>
          <View style={styles.statMini}><Ionicons name="checkmark-circle" size={18} color={COLORS.success} /><Text style={[styles.statMiniNumber, { color: COLORS.success }]}>{items.filter((i) => !i.hidden && i.status === "RECOVERED").length}</Text><Text style={styles.statMiniLabel}>Recovered</Text></View>
          <View style={styles.statMini}><Ionicons name="create" size={18} color={COLORS.primary} /><Text style={styles.statMiniNumber}>{items.filter((i) => i.userId === user?.uid).length}</Text><Text style={styles.statMiniLabel}>My Reports</Text></View>
          <View style={styles.statMini}><Ionicons name="chatbubbles" size={18} color={COLORS.primary} /><Text style={styles.statMiniNumber}>{conversations.length}</Text><Text style={styles.statMiniLabel}>Chats</Text></View>
          <View style={styles.statMini}><Ionicons name="notifications" size={18} color={unreadCount > 0 ? COLORS.danger : COLORS.muted} /><Text style={[styles.statMiniNumber, unreadCount > 0 ? { color: COLORS.danger } : null]}>{unreadCount}</Text><Text style={styles.statMiniLabel}>Unread</Text></View>
        </View>
        <View style={styles.tileGrid}>
          <TouchableOpacity style={styles.tile} onPress={() => setScreen("lost")}><Ionicons name="search" size={28} color={COLORS.primary} /><Text style={styles.tileLabel}>Report Lost</Text></TouchableOpacity>
          <TouchableOpacity style={styles.tile} onPress={() => setScreen("found")}><Ionicons name="cube" size={28} color={COLORS.primary} /><Text style={styles.tileLabel}>Report Found</Text></TouchableOpacity>
          <TouchableOpacity style={styles.tile} onPress={calculateMatches}><Ionicons name="git-compare" size={28} color={COLORS.primary} /><Text style={styles.tileLabel}>Matches</Text></TouchableOpacity>
          <TouchableOpacity style={styles.tile} onPress={openBrowseItems}><Ionicons name="search" size={28} color={COLORS.primary} /><Text style={styles.tileLabel}>Browse</Text></TouchableOpacity>
        </View>
        <TouchableOpacity style={styles.navRow} onPress={async () => { setLoading(true); await loadItems(); await loadConversations(); setLoading(false); setScreen("conversations"); }}>
          <Ionicons name="chatbubbles" size={22} color={COLORS.primary} /><Text style={styles.navRowText}>Messages</Text><Ionicons name="chevron-forward" size={18} color={COLORS.muted} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.navRow} onPress={async () => { await loadItems(); setScreen("profile"); }}>
          <Ionicons name="person" size={22} color={COLORS.primary} /><Text style={styles.navRowText}>Profile</Text><Ionicons name="chevron-forward" size={18} color={COLORS.muted} />
        </TouchableOpacity>
        {isModerator ? (
          <TouchableOpacity style={styles.navRow} onPress={async () => { await loadItems(); setScreen("moderate"); }}>
            <Ionicons name="shield-checkmark" size={22} color={COLORS.primary} /><Text style={styles.navRowText}>Moderation</Text><Ionicons name="chevron-forward" size={18} color={COLORS.muted} />
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity onPress={handleLogout} style={styles.logoutTextBtn}><Text style={styles.logoutText}>Logout</Text></TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background, paddingHorizontal: 20, paddingTop: 55, paddingBottom: 24 },
  homeScroll: { flex: 1, backgroundColor: COLORS.background },
  homeNavy: { backgroundColor: COLORS.primary, paddingTop: 62, paddingHorizontal: 20, paddingBottom: 28, flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", borderBottomLeftRadius: 24, borderBottomRightRadius: 24 },
  homeHello: { color: "rgba(255,255,255,0.8)", fontSize: 15 },
  homeName: { color: "#fff", fontSize: 26, fontWeight: "bold", marginTop: 4 },
  homeBody: { paddingHorizontal: 20, paddingTop: 20 },
  statsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 20 },
  statMini: { width: "31%", backgroundColor: COLORS.card, borderRadius: 16, padding: 14, alignItems: "flex-start", shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  statMiniNumber: { fontSize: 22, fontWeight: "bold", color: COLORS.text, marginTop: 8 },
  statMiniLabel: { fontSize: 12, color: COLORS.muted, marginTop: 2 },
  tileGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginBottom: 16 },
  tile: { width: "47.5%", backgroundColor: COLORS.card, borderRadius: 16, padding: 20, minHeight: 120, justifyContent: "space-between", shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  tileLabel: { fontSize: 16, fontWeight: "600", color: COLORS.text, marginTop: 16 },
  navRow: { flexDirection: "row", alignItems: "center", backgroundColor: COLORS.card, borderRadius: 16, padding: 16, marginBottom: 10, gap: 12, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  navRowText: { flex: 1, fontSize: 16, fontWeight: "600", color: COLORS.text },
  logoutTextBtn: { alignItems: "center", paddingVertical: 18, marginTop: 8 },
  logoutText: { color: COLORS.muted, fontSize: 15, fontWeight: "600" },
  notifBell: { position: "relative", padding: 8 },
  bellBadge: { position: "absolute", top: 2, right: 2, backgroundColor: COLORS.danger, borderRadius: 10, minWidth: 18, height: 18, alignItems: "center", justifyContent: "center" },
  bellBadgeText: { color: "#fff", fontSize: 11, fontWeight: "bold" },
  authShell: { flex: 1, backgroundColor: COLORS.background },
  authHeader: { backgroundColor: COLORS.primary, paddingTop: 72, paddingBottom: 56, alignItems: "center" },
  authBrand: { color: "#fff", fontSize: 26, fontWeight: "bold", marginTop: 12 },
  authCampus: { color: "rgba(255,255,255,0.85)", fontSize: 15, marginTop: 6 },
  authScroll: { paddingHorizontal: 20, paddingBottom: 40 },
  authCard: { backgroundColor: COLORS.card, borderRadius: 16, padding: 20, marginTop: -36, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  subtitle: { fontSize: 18, fontWeight: "600", color: COLORS.text, textAlign: "center", marginBottom: 8 },
  campusHint: { textAlign: "center", color: COLORS.muted, marginBottom: 18, fontSize: 15 },
  pageTitle: { fontSize: 26, fontWeight: "bold", color: COLORS.text, marginBottom: 18 },
  sectionTitle: { fontSize: 18, fontWeight: "600", color: COLORS.text, marginBottom: 12, marginTop: 8 },
  fieldLabel: { fontSize: 15, fontWeight: "600", color: COLORS.text, marginBottom: 6, marginTop: 10 },
  input: { backgroundColor: COLORS.card, borderRadius: 14, padding: 14, marginBottom: 12, fontSize: 15, color: COLORS.text, shadowColor: "#000", shadowOpacity: 0.04, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  textArea: { height: 110, textAlignVertical: "top" },
  inputIconWrap: { flexDirection: "row", alignItems: "center", backgroundColor: COLORS.card, borderRadius: 14, paddingHorizontal: 12, marginBottom: 12, gap: 8 },
  inputFlex: { flex: 1, paddingVertical: 14, fontSize: 15, color: COLORS.text },
  pickerButton: { backgroundColor: COLORS.card, borderRadius: 14, padding: 14, marginBottom: 12, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  pickerLeft: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
  pickerText: { fontSize: 15, color: COLORS.text },
  pickerPlaceholder: { fontSize: 15, color: COLORS.muted },
  datePickerDone: { alignSelf: "flex-end", backgroundColor: COLORS.primary, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 14, marginBottom: 12 },
  datePickerDoneText: { color: "#fff", fontWeight: "bold" },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-end" },
  modalContent: { backgroundColor: COLORS.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, maxHeight: "70%" },
  modalTitle: { fontSize: 18, fontWeight: "600", textAlign: "center", marginBottom: 15, color: COLORS.text },
  categoryList: { maxHeight: 350 },
  categoryOption: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 16 },
  categorySelected: { backgroundColor: "#EEF2FF" },
  categoryOptionText: { fontSize: 15, color: COLORS.text },
  categorySelectedText: { color: COLORS.primary, fontWeight: "bold" },
  modalCloseButton: { backgroundColor: COLORS.background, padding: 16, borderRadius: 14, alignItems: "center", marginTop: 15 },
  modalCloseText: { color: COLORS.muted, fontSize: 16, fontWeight: "bold" },
  btn: { height: 52, borderRadius: 14, alignItems: "center", justifyContent: "center", marginBottom: 12 },
  btnPrimary: { backgroundColor: COLORS.primary },
  btnSecondary: { backgroundColor: COLORS.card, borderWidth: 1.5, borderColor: COLORS.primary },
  btnDanger: { backgroundColor: "#FEE2E2" },
  btnSuccess: { backgroundColor: COLORS.success },
  btnEdit: { backgroundColor: "#EEF2FF" },
  btnInner: { flexDirection: "row", alignItems: "center", gap: 8 },
  buttonText: { color: "#fff", fontSize: 16, fontWeight: "bold" },
  secondaryButtonText: { color: COLORS.primary, fontSize: 16, fontWeight: "bold" },
  deleteButtonText: { color: COLORS.danger, fontSize: 16, fontWeight: "bold" },
  editButtonText: { color: COLORS.primary, fontSize: 16, fontWeight: "bold" },
  privacyCard: { backgroundColor: COLORS.card, borderRadius: 16, padding: 16, marginBottom: 20, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  privacyBody: { fontSize: 15, color: COLORS.text, lineHeight: 24 },
  privacyCheckRow: { flexDirection: "row", alignItems: "center", marginBottom: 8, gap: 10 },
  checkbox: { width: 24, height: 24, borderWidth: 2, borderColor: COLORS.primary, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  checkboxChecked: { backgroundColor: COLORS.primary },
  privacyCheckText: { flex: 1, color: COLORS.text, fontSize: 15 },
  hiddenBanner: { color: "#B45309", fontWeight: "bold", marginTop: 8 },
  linkButton: { alignItems: "center", marginTop: 8, marginBottom: 8 },
  linkText: { color: COLORS.primary, fontSize: 15, fontWeight: "600" },
  forgotButton: { alignItems: "center", marginTop: 8 },
  forgotText: { color: COLORS.danger, fontSize: 15, fontWeight: "600" },
  backButton: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", paddingVertical: 8, marginBottom: 8, gap: 2 },
  backText: { color: COLORS.primary, fontSize: 16, fontWeight: "600" },
  typePill: { alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  lostPill: { backgroundColor: "#FEE2E2" },
  foundPill: { backgroundColor: "#DCFCE7" },
  typePillText: { fontWeight: "bold", fontSize: 12 },
  lostPillText: { color: COLORS.danger },
  foundPillText: { color: COLORS.success },
  cardImage: { width: "100%", height: 160, backgroundColor: "#E2E8F0" },
  detailImage: { width: "100%", height: 240, borderRadius: 16, marginBottom: 16, backgroundColor: "#E2E8F0" },
  photoPlaceholder: { width: "100%", height: 160, backgroundColor: "#EEF2FF", alignItems: "center", justifyContent: "center" },
  detailPlaceholder: { height: 200, borderRadius: 16, marginBottom: 16 },
  itemCard: { backgroundColor: COLORS.card, borderRadius: 16, marginBottom: 14, overflow: "hidden", shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  itemBody: { padding: 16 },
  itemHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 8 },
  itemTitle: { fontSize: 18, fontWeight: "600", color: COLORS.text, flex: 1 },
  infoRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
  infoRowText: { fontSize: 15, color: COLORS.text, flex: 1 },
  statusPill: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: COLORS.background, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, marginTop: 6 },
  statusPillOk: { backgroundColor: "#DCFCE7" },
  statusPillText: { fontSize: 13, color: COLORS.muted, fontWeight: "600" },
  recoveredText: { color: COLORS.success, fontWeight: "bold" },
  statusText: { color: COLORS.muted, marginTop: 6, fontSize: 15 },
  emptyState: { alignItems: "center", padding: 40 },
  emptyStateTitle: { fontSize: 18, fontWeight: "600", color: COLORS.text, marginTop: 12, marginBottom: 6 },
  emptyStateLine: { color: COLORS.muted, textAlign: "center", fontSize: 15, lineHeight: 22 },
  detailTitleRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 8 },
  detailCard: { backgroundColor: COLORS.card, borderRadius: 16, padding: 16, marginBottom: 20, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  detailInfoRow: { flexDirection: "row", alignItems: "flex-start", gap: 12, marginBottom: 14 },
  detailLabel: { fontSize: 13, color: COLORS.muted, marginBottom: 2, fontWeight: "600" },
  detailValue: { fontSize: 15, color: COLORS.text },
  ownerNotice: { backgroundColor: "#EEF2FF", padding: 16, borderRadius: 14, alignItems: "center", marginBottom: 14 },
  ownerNoticeText: { color: COLORS.primary, fontWeight: "600" },
  recoveredNotice: { backgroundColor: "#DCFCE7", padding: 16, borderRadius: 14, alignItems: "center", marginBottom: 14, flexDirection: "row", justifyContent: "center", gap: 8 },
  recoveredNoticeText: { color: "#166534", fontWeight: "bold" },
  matchIntro: { color: COLORS.muted, lineHeight: 22, marginBottom: 18, fontSize: 15 },
  matchCard: { backgroundColor: COLORS.card, borderRadius: 16, padding: 16, marginBottom: 16, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  matchScoreCircle: { alignSelf: "center", width: 76, height: 76, borderRadius: 38, alignItems: "center", justifyContent: "center", marginBottom: 8, borderWidth: 3 },
  matchScore: { fontSize: 20, fontWeight: "bold" },
  matchLabel: { textAlign: "center", fontSize: 16, fontWeight: "600", marginBottom: 14 },
  matchReasonTitle: { fontSize: 15, fontWeight: "600", marginBottom: 8, color: COLORS.text },
  reasonBox: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 16 },
  reasonChip: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: COLORS.background, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 20 },
  reasonText: { fontSize: 13, color: COLORS.text },
  matchPair: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 14 },
  matchMini: { flex: 1, backgroundColor: COLORS.background, borderRadius: 14, padding: 12 },
  matchItemTitle: { fontSize: 15, fontWeight: "600", color: COLORS.text, marginVertical: 8 },
  messageContainer: { flex: 1, backgroundColor: COLORS.background, paddingHorizontal: 20, paddingTop: 55 },
  messageItemHeader: { backgroundColor: COLORS.card, padding: 14, borderRadius: 16, marginBottom: 12 },
  messageItemTitle: { fontSize: 18, fontWeight: "600", color: COLORS.text },
  messageItemSubtitle: { color: COLORS.muted, marginTop: 4, fontSize: 15 },
  messageList: { flex: 1 },
  messageBubble: { maxWidth: "80%", padding: 12, borderRadius: 18, marginBottom: 8 },
  myMessage: { alignSelf: "flex-end", backgroundColor: COLORS.primary },
  theirMessage: { alignSelf: "flex-start", backgroundColor: COLORS.card },
  myMessageText: { color: "#fff", fontSize: 15 },
  theirMessageText: { color: COLORS.text, fontSize: 15 },
  messageTime: { fontSize: 11, marginTop: 4 },
  myMessageTime: { color: "rgba(255,255,255,0.7)", textAlign: "right" },
  theirMessageTime: { color: COLORS.muted },
  messageInputRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, paddingTop: 10, paddingBottom: 20 },
  messageInput: { flex: 1, backgroundColor: COLORS.card, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 12, maxHeight: 100, fontSize: 15, color: COLORS.text },
  sendButton: { width: 48, height: 48, borderRadius: 24, backgroundColor: COLORS.primary, alignItems: "center", justifyContent: "center" },
  profileCard: { backgroundColor: COLORS.card, borderRadius: 16, padding: 24, alignItems: "center", marginBottom: 24, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  profileIconWrap: { width: 64, height: 64, borderRadius: 32, backgroundColor: "#EEF2FF", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  profileLabel: { color: COLORS.muted, fontSize: 14 },
  profileEmail: { fontSize: 17, fontWeight: "bold", marginTop: 5, color: COLORS.text },
  profileHint: { color: COLORS.muted, fontSize: 13, marginTop: 8 },
  statsRow: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 24 },
  statCard: { flex: 1, minWidth: "22%", backgroundColor: COLORS.card, padding: 14, borderRadius: 16, alignItems: "center", shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  statNumber: { fontSize: 22, fontWeight: "bold", color: COLORS.primary },
  statLabel: { color: COLORS.muted, marginTop: 4, fontSize: 12 },
  notifHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  markAllRead: { color: COLORS.primary, fontWeight: "bold" },
  notifCard: { flexDirection: "row", backgroundColor: COLORS.card, padding: 16, borderRadius: 16, marginBottom: 10, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  notifUnread: { backgroundColor: "#FFF8E1" },
  notifIconContainer: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", marginRight: 12 },
  notifContent: { flex: 1, position: "relative" },
  notifTitle: { fontSize: 16, fontWeight: "600", marginBottom: 4, color: COLORS.text },
  notifMessage: { color: COLORS.muted, fontSize: 14 },
  unreadDot: { position: "absolute", top: 4, right: 0, width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.accent },
  convoCard: { flexDirection: "row", backgroundColor: COLORS.card, padding: 16, borderRadius: 16, marginBottom: 10, alignItems: "center", shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  convoIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: "#EEF2FF", alignItems: "center", justifyContent: "center", marginRight: 12 },
  convoContent: { flex: 1 },
  convoTitle: { fontSize: 16, fontWeight: "600", marginBottom: 4, color: COLORS.text },
  convoLastMessage: { color: COLORS.muted, fontSize: 14 },
  convoTime: { color: COLORS.muted, fontSize: 12 },
  segment: { flexDirection: "row", backgroundColor: COLORS.card, borderRadius: 14, padding: 4, marginBottom: 12 },
  segmentBtn: { flex: 1, paddingVertical: 10, alignItems: "center", borderRadius: 12 },
  segmentBtnOn: { backgroundColor: COLORS.primary },
  segmentText: { color: COLORS.muted, fontWeight: "600", fontSize: 14 },
  segmentTextOn: { color: "#fff", fontWeight: "bold", fontSize: 14 },
  clearButton: { alignItems: "center", padding: 8, marginBottom: 8 },
  clearText: { color: COLORS.primary, fontWeight: "bold" },
  sortLabel: { fontSize: 15, fontWeight: "600", color: COLORS.text, marginBottom: 8 },
  sortRow: { flexDirection: "row", gap: 8, marginBottom: 14, flexWrap: "wrap" },
  chip: { backgroundColor: COLORS.card, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20 },
  chipOn: { backgroundColor: COLORS.primary },
  chipText: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
  chipTextOn: { color: "#fff", fontSize: 13, fontWeight: "bold" },
  resultText: { color: COLORS.muted, marginBottom: 10, fontSize: 15 },
  reportedBy: { color: COLORS.muted, fontSize: 13, marginTop: 8 },
});
