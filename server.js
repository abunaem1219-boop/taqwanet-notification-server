// TaqwaNet পুশ সার্ভার (Render ফ্রি টিয়ারে চলে)
// অ্যাপ বার্তা পাঠানোর পর /notify-তে (chatId, messageId) জানায়; সার্ভার যাচাই করে শুধু প্রাপকের ফোনে FCM পাঠায়।
const express = require("express");
const admin = require("firebase-admin");

admin.initializeApp({
  credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)),
});
const db = admin.firestore();

const app = express();
app.use(express.json({ limit: "10kb" }));

app.get("/", (_req, res) => res.send("TaqwaNet push server OK"));
app.get("/health", (_req, res) => res.json({ ok: true }));

// সরল রেট লিমিট: প্রতি ইউজার মিনিটে সর্বোচ্চ ৬০ অনুরোধ
const hits = new Map();
function limited(uid) {
  const now = Date.now();
  const arr = (hits.get(uid) || []).filter((t) => now - t < 60000);
  arr.push(now);
  hits.set(uid, arr);
  return arr.length > 60;
}

app.post("/notify", async (req, res) => {
  try {
    const h = req.headers.authorization || "";
    const idToken = h.startsWith("Bearer ") ? h.slice(7) : null;
    if (!idToken) return res.status(401).json({ error: "no token" });

    const uid = (await admin.auth().verifyIdToken(idToken)).uid;
    if (limited(uid)) return res.status(429).json({ error: "too many" });

    const { chatId, messageId } = req.body || {};
    if (!chatId || !messageId) return res.status(400).json({ error: "bad request" });

    const chatRef = db.collection("chats").doc(chatId);
    const [chatSnap, msgSnap] = await Promise.all([
      chatRef.get(),
      chatRef.collection("messages").doc(messageId).get(),
    ]);
    if (!chatSnap.exists || !msgSnap.exists) return res.status(404).json({ error: "not found" });

    const msg = msgSnap.data();
    const participants = chatSnap.get("participantIds") || [];
    // শুধু এই বার্তার প্রেরকই পুশ চালাতে পারবে
    if (!participants.includes(uid) || msg.senderId !== uid) {
      return res.status(403).json({ error: "forbidden" });
    }
    if (msg.isDeleted || msg.pushSentAt) return res.json({ sent: 0 });
    await msgSnap.ref.update({ pushSentAt: Date.now() });

    const recipientId = participants.find((id) => id !== uid);
    if (!recipientId) return res.json({ sent: 0 });

    // প্রাপক ব্লক করে থাকলে পাঠানো হবে না
    const rSnap = await db.collection("users").doc(recipientId).get();
    const blocked = (rSnap.exists && rSnap.get("blockedUsers")) || [];
    if (blocked.includes(uid)) return res.json({ sent: 0 });

    const tokenSnap = await db.collection("fcm_tokens").where("uid", "==", recipientId).get();
    const tokens = tokenSnap.docs.map((d) => d.id);
    if (tokens.length === 0) return res.json({ sent: 0 });

    const text =
      msg.type === "IMAGE" && msg.imageUrl
        ? msg.text ? `📷 ${msg.text}` : "📷 ছবি পাঠিয়েছেন"
        : String(msg.text || "").slice(0, 300);
    const photos = chatSnap.get("participantPhotos") || {};
    const names = chatSnap.get("participantNames") || {};

    const resp = await admin.messaging().sendEachForMulticast({
      tokens,
      data: {
        type: "chat",
        chatId,
        messageId,
        senderId: uid,
        recipientId,
        senderName: String(msg.senderName || names[uid] || "ইউজার"),
        senderPhoto: String(photos[uid] || ""),
        text,
        timestamp: String(msg.timestamp || Date.now()),
      },
      android: { priority: "high", ttl: 3600 * 1000 },
    });

    // মৃত টোকেন পরিষ্কার
    const dead = [];
    resp.responses.forEach((r, i) => {
      const code = r.error && r.error.code;
      if (!r.success && (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token")) {
        dead.push(tokens[i]);
      }
    });
    if (dead.length) {
      const b = db.batch();
      dead.forEach((t) => b.delete(db.collection("fcm_tokens").doc(t)));
      await b.commit();
    }
    res.json({ sent: resp.successCount });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server error" });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log("listening on " + port));
