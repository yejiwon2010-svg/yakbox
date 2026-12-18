// 사이트를 닫아 둬도 알림을 받게 해 주는 파일이에요
importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js");
firebase.initializeApp({
  apiKey: "AIzaSyCqvdq293gCSFAlnS67F2ety8ogxiPIZmA",
  authDomain: "yejiwon2010-8ec82.firebaseapp.com",
  projectId: "yejiwon2010-8ec82",
  storageBucket: "yejiwon2010-8ec82.firebasestorage.app",
  messagingSenderId: "519947727748",
  appId: "1:519947727748:web:2046dc8652ca14b54563d1"
});
firebase.messaging(); // notification이 담긴 메시지는 자동으로 알림으로 떠요
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(clients.openWindow("./"));
});
