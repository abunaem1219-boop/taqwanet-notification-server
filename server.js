const express = require('express');
const admin = require('firebase-admin');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Firebase Service Account সেটআপ (Render এর Environment Variable থেকে নিবে)
try {
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });
  console.log("Firebase Admin Initialized Successfully!");
} catch (error) {
  console.error("Firebase Initialization Error:", error.message);
}

// নোটিফিকেশন পাঠানোর API Endpoint
app.post('/send-notification', async (req, res) => {
  const { title, body, imageUrl, target, type } = req.body;

  if (!title || !body) {
    return res.status(400).json({ success: false, message: "Title and Body are required!" });
  }

  // Android এর জন্য হাই প্রায়োরিটি ও ছবি সহ পেলোড
  const message = {
    notification: {
      title: title,
      body: body,
      imageUrl: imageUrl || undefined
    },
    android: {
      priority: 'high',
      notification: {
        imageUrl: imageUrl || undefined,
        channelId: 'high_importance_channel', // অ্যাপের চ্যানেলের সাথে মিল থাকতে হবে
        sound: 'default',
        priority: 'max',
        defaultVibrateTimings: true
      }
    },
    data: {
      title: title,
      body: body,
      imageUrl: imageUrl || ""
    }
  };

  // নির্দিষ্ট টোকেন নাকি টপিকে পাঠাবে তা নির্ধারণ
  if (type === 'token') {
    message.token = target;
  } else {
    // ডিফল্টভাবে সব ইউজারের জন্য 'all_users' টপিক
    message.topic = target || 'all_users';
  }

  try {
    const response = await admin.messaging().send(message);
    res.json({ success: true, messageId: response });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
