const dns = require('node:dns');
dns.setDefaultResultOrder('ipv4first');

require("dotenv").config();

const express = require("express");
const api = require("./api");

const {
  initDatabase,
  closeDatabase
} = require("./database");

const {
  startBot,
  autorankRouter
} = require("./bot");

const app = express();

app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(
  express.json({
    limit: "10kb"
  })
);

app.get("/", (req, res) => {
  res.json({
    status: "online",
    service: "Vanderlinde Studios Whitelist API"
  });
});

app.get("/debug/discord", async (req, res) => {
  try {
    const response = await fetch("https://discord.com/api/v10/gateway");
    const contentType = response.headers.get("content-type");
    const text = await response.text();

    console.log("[DISCORD TEST] Status:", response.status);
    console.log("[DISCORD TEST] Content-Type:", contentType);
    console.log("[DISCORD TEST] Body:", text.slice(0, 1000));

    res.status(200).json({
      success: true,
      status: response.status,
      contentType,
      bodyPreview: text.slice(0, 1000)
    });
  } catch (error) {
    console.error("[DISCORD TEST] Hata:", error);

    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

app.use(api);
app.use(autorankRouter);

const PORT = Number(process.env.PORT) || 3000;
let server;

async function start() {
  try {
    if (!process.env.API_KEY) {
      throw new Error("API_KEY eksik.");
    }

    server = app.listen(PORT, "0.0.0.0", () => {
      console.log(`✅ API çalışıyor: ${PORT}`);
    });

    console.log("🗄️ Veritabanı başlatılıyor...");
    await initDatabase();
    console.log("✅ Veritabanı hazır.");

    console.log("🤖 Discord bot başlatılıyor...");

    startBot()
      .then(() => {
        console.log("✅ Discord bot sistemi başlatıldı.");
      })
      .catch(error => {
        console.error("❌ Discord bot başlatılamadı:", error);
      });

  } catch (error) {
    console.error("❌ Başlatma hatası:", error);
    process.exit(1);
  }
}

async function shutdown(signal) {
  console.log(`${signal} alındı, sunucu kapatılıyor...`);

  if (server) {
    server.close();
  }

  try {
    await closeDatabase();
  } catch (error) {
    console.error("Veritabanı kapatma hatası:", error);
  }

  process.exit(0);
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));

start();
