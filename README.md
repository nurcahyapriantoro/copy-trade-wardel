# CopyTradeWardel — Realtime Bybit Copy-Trade & Portfolio Dashboard

Sistem **Copy-Trade Futures Realtime** yang memantau portfolio master di `https://trade.syahbintang.site/` dan mengeksekusi posisi secara otomatis di akun **Bybit V5 Linear Perpetual Futures** milik Anda, lengkap dengan **Dashboard Web** (`http://localhost:3000`) untuk memantau saldo, posisi aktif, perbandingan 1:1 Master vs Akun Anda, serta berita koin relevan.

> **Keamanan & Mode Default:** Sistem berjalan dalam mode **`PAPER` (simulasi)** secara default sampai Anda mengisi Bybit API Key dan mengganti mode ke **`LIVE`** secara manual di Dashboard. Jangan pernah mengaktifkan izin **Withdrawal** pada API Key Bybit Anda.

---

## Fitur Utama

- **Realtime Watcher & Auto Re-Login** (`engine/src/wardell-watcher.ts`): Memantau `/api/portfolio` secara berkala (default `2.5` detik) dengan auto-login dan rolling session cookie.
- **Exact TP / SL Synchronization** (`engine/src/copy-engine.ts`): Angka **Take Profit** dan **Stop Loss** disinkronkan sama persis (`tickSize` presisi) dengan posisi master, termasuk saat master mengubah atau menghapus TP/SL.
- **Manajemen Margin & Risiko untuk Modal Kecil/Berbeda** (`engine/src/risk-sizer.ts`):
  - **USDT-Only Collateral Rule**: Hanya menggunakan **sisa saldo `USDT`** sebagai 100% kapasitas trading (aset koin lain seperti BTC/ETH di Unified Trading Account tidak ikut tersentuh).
  - **Proportional Margin Ratio** (mengikuti persentase margin futures master), **Risk-Based to Stop Loss**, atau **Fixed Margin USDT**.
  - **Min-Order Fallback**: Jika hasil scaling proporsional lebih kecil dari batas minimum kontrak Bybit, otomatis naik ke minimum order terkecil yang valid selama sisa USDT mencukupi.
  - **Price Deviation Guard** & **Daily Drawdown Kill Switch**.
- **Scoped DNS-over-HTTPS (DoH)** (`engine/src/env.ts`): Menyelesaikan domain Bybit (`api.bybit.com`, dll.) melalui DoH langsung di dalam proses aplikasi jika DNS ISP lokal memblokir Bybit—tanpa mengubah pengaturan DNS Windows maupun IP publik Anda (tetap lolos IP Whitelist Bybit).
- **Pembaca Berita Koin Relevan & Bybit Announcements** (`engine/src/news-service.ts`): Menarik Bybit Announcements (`/v5/announcements/index`) serta feed berita kripto (CoinTelegraph, CoinDesk, Decrypt, The Block) dan menyaring berita yang relevan dengan koin yang sedang di-entry.
- **Auto-Start Silent 24/7 Watchdog (Windows)** (`scripts/`): Menyalakan engine + dashboard secara hidden saat laptop menyala dan langsung membuka browser ke `http://localhost:3000`.

---

## Prasyarat

- **Node.js v24+** (menggunakan `node:sqlite` bawaan dan `--experimental-strip-types`)
- **npm v10+**
- Akun login `trade.syahbintang.site`
- Akun **Bybit Unified Trading / Contract** (API Key hanya dengan izin **Contract / Unified Trading — Orders & Positions**, **TANPA Withdrawal**)

---

## Cara Instalasi & Menjalankan (Cepat)

### 1. Clone & Install Dependencies
```bash
git clone <URL_REPO_ANDA>
cd CopyTradeWardel
npm run install:all
```

### 2. Buat File `.env` dari `.env.example`
Di PowerShell / Terminal:
```powershell
Copy-Item .env.example .env
```
Lalu isi `.env` dengan kredensial Anda:
```env
WARDELL_BASE_URL=https://trade.syahbintang.site
WARDELL_EMAIL=email_anda@gmail.com
WARDELL_PASSWORD=password_anda

TRADING_MODE=PAPER

BYBIT_API_KEY=
BYBIT_API_SECRET=
BYBIT_BASE_URL=https://api.bybit.com
BYBIT_TESTNET=false
```
> **Penting:** File `.env` sudah masuk di `.gitignore` dan **tidak akan ikut ter-push ke GitHub**.

### 3. Build & Uji Unit Test
```bash
npm run build
npm test
```

### 4. Jalankan Sistem
```bash
npm run start
```
Atau mode development:
```bash
npm run dev
```
Buka **`http://localhost:3000`** di browser Anda.

---

## Auto-Start Silent 24/7 di Windows (Opsional)

Jika ingin engine + dashboard otomatis menyala di background setiap kali laptop dinyalakan dan langsung membuka `http://localhost:3000`:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-autostart.ps1
```

Untuk menjalankan sekarang secara silent:
```powershell
wscript.exe .\scripts\start-hidden.vbs
```

Untuk menghentikan background service secara manual:
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\stop-all.ps1
```

---

## Struktur Project

```text
CopyTradeWardel/
├── shared/               # Kontrak tipe data bersama (Portfolio, Settings, News)
├── engine/               # Backend Copy-Trade Engine, Bybit V5 Client, SQLite & SSE (:4001)
│   ├── src/
│   └── tests/            # Unit & integration tests (node --test)
├── web/                  # Dashboard Next.js App Router (:3000)
├── scripts/              # Watchdog 24/7 & launcher silent Windows
├── .env.example          # Template konfigurasi (aman untuk GitHub)
└── .gitignore            # Melindungi .env, database SQLite, dan log lokal
```

---

## Disclaimer

Trading futures dengan leverage memiliki risiko tinggi. Selalu uji terlebih dahulu dalam mode **`PAPER`** atau **Bybit Testnet** sebelum mengaktifkan mode **`LIVE`**.
