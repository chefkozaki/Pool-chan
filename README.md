# Pool-chan Discord AI Chatbot

**Pool-chan** là bot AI Discord viết bằng **TypeScript + `discord.js` v14 + Groq AI API**, lấy cảm hứng kiến trúc từ [idoldange/Arona](https://github.com/idoldange/Arona) nhưng được thiết kế gọn nhẹ trên một runtime Node.js duy nhất.

Tính cách mặc định của Pool-chan là **tsundere điển hình** (ngôn ngữ chính tiếng Việt): bề ngoài thẳng thắn, hơi nóng nảy và hay càu nhàu, nhưng bên trong tình cảm, chu đáo và dễ ngại ngùng.

---

## Tính năng chính

- **Trò chuyện tự nhiên trên Discord:**
  - Tự động phản hồi qua **DM**, khi bị **`@mention`**, khi **Reply** vào tin nhắn của bot, hoặc trong các kênh đã bật **`/channel add`**.
  - Tự biết im lặng (`<!-- ignore -->`) nếu mọi người trong Active Channel đang nói chuyện riêng không hướng tới bot.
  - **Gộp tin nhắn gửi dồn (Rapid Follow-up Merging):** Gửi nhiều tin nhắn liên tiếp trong vài giây sẽ hủy lượt đang xử lý cũ và gộp thành một câu hỏi hoàn chỉnh.
- **Đọc hiểu ngữ cảnh & Đa phương tiện (Vision & Media):**
  - Đọc tin nhắn được **Reply**, tin nhắn **Forward** (`messageSnapshots`), **Embed** của người dùng, và lịch sử kênh gần nhất.
  - Xem **hình ảnh** (`PNG`, `JPG`, `WEBP`), tự chuyển **GIF → PNG** bằng `sharp`, tự trích xuất link ảnh **Discord CDN / Tenor / Giphy / Imgur** dán trong text.
  - Đọc trực tiếp file **PDF**, **Audio / Voice Message** và **tệp văn bản / mã nguồn**.
- **Bộ nhớ dài hạn & Hệ thống Cảm xúc (SQLite `node:sqlite` + `context.md`):**
  - Ghi nhớ thông tin theo từng người dùng (`user_memory`), từng kênh (`channel_memory`), từng server (`guild_memory`) và tìm kiếm tin nhắn cũ bằng **FTS5**.
  - Hỗ trợ tệp **`context.md`** (chỉnh sửa trực tiếp hoặc qua **`/train`**) để lưu ngữ cảnh/quy tắc dài hạn, đi kèm **cache 2 tầng** (TTL + `stat` + cache system prompt) và sắp xếp tiền tố thân thiện với **Groq Prompt Caching** để phản hồi nhanh.
  - Hệ thống **Mood & Bond** (`/affection`) giúp sắc thái tsundere thay đổi tự nhiên theo độ thân thiết và diễn biến cuộc trò chuyện.
- **Tool Calling & Tiện ích mở rộng:**
  - Core tools: `user_memory`, `channel_memory`, `guild_memory`, `web_search` (DuckDuckGo), `fetch_url` (có chặn SSRF), `load_more_history`, `search_past_messages`.
  - Lazy-loaded tool groups: **Nhắc lịch** (`scheduler`), **Todo List** (`todo`), **Thời tiết / YouTube / Tóm tắt kênh** (`utility`).
- **Quản lý kênh & BYOK:**
  - Lệnh **`/ignore pick`** mở menu chọn nhiều kênh trực quan (`ChannelSelectMenu`), kèm `/ignore add|remove|list`.
  - Hỗ trợ gắn Groq API key cá nhân mã hóa AES-256-GCM (`/apikey add`) và xóa toàn bộ dữ liệu cá nhân (`/forgetme`).

---

## Yêu cầu hệ thống

- **Node.js 22+** (đã kiểm thử với Node.js `v24+`, sử dụng `node:sqlite` tích hợp sẵn).
- Bot Discord trên [Discord Developer Portal](https://discord.com/developers/applications) đã bật **Privileged Gateway Intent: `MESSAGE CONTENT INTENT`**.
- **Groq API Key** từ [Groq Console](https://console.groq.com/keys).

---

## Cài đặt & Chạy bot

1. Cài đặt thư viện:
   ```bash
   npm install
   ```
   *(Trên Windows PowerShell nếu bị chặn script `npm.ps1`, dùng `npm.cmd install`.)*

2. Tạo tệp `.env` từ `.env.example` và điền thông tin:
   ```bash
   cp .env.example .env
   ```
   Các biến bắt buộc:
   - `DISCORD_TOKEN`
   - `DISCORD_CLIENT_ID`
   - `GROQ_API_KEYS` (1 key `gsk_...` hoặc nhiều key cách nhau bởi dấu `,` để tự xoay vòng khi quá tải)
   - Tuỳ chọn deploy slash command: mặc định bot deploy theo từng server (`COMMAND_DEPLOY_SCOPE=guild`) để cập nhật lệnh tức thì (có thể đặt `DISCORD_GUILD_IDS` để giới hạn server, hoặc đổi sang `global` nếu muốn dùng slash command trong DM).

3. Kiểm tra & build:
   ```bash
   npm run typecheck
   npm run build
   npm test
   ```

4. Chạy bot:
   - Chế độ phát triển: `npm run dev`
   - Chế độ production: `npm start`

---

## Deploy lên Wispbyte (Free Plan 512 MB RAM / 1 GB Disk)

Bot đã được tối ưu sẵn cho container Wispbyte (`sharp.cache(false)`, `sharp.concurrency(1)`, giới hạn media cache ≤ 20 mục, heap cap `--max-old-space-size=384`, và file `index.js` tự kiểm tra Node.js ≥ 22.13 cũng như tự build lại khi cập nhật code từ Git).

### Cách 1: Upload gói build gọn nhẹ (Khuyên dùng — nhanh & tiết kiệm Disk)
1. Trên máy của bạn, build sẵn bản JS:
   ```bash
   npm run build
   ```
   *(Trên Windows PowerShell dùng `npm.cmd run build`.)*
2. Nén thành 1 file `.zip` (ví dụ `pool-chan-wispbyte.zip`) chỉ gồm **4 mục sau** (*KHÔNG nén `node_modules/` của Windows và KHÔNG nén `data/` nếu muốn chạy sạch*):
   - `dist/`
   - `index.js`
   - `package.json`
   - `package-lock.json`
3. Trên panel **Wispbyte**:
   - **Create Server:** Chọn runtime **Node.js**.
   - **Startup → Docker Image:** Chọn **Node.js 22** (≥ 22.13) hoặc **Node.js 24** *(bắt buộc cho `node:sqlite`)*.
   - **Startup → Main file:** Giữ mặc định `index.js`.
   - **Files:** Upload file `.zip` lên `/home/container/` rồi bấm **Unarchive** (giải nén), xóa file `.zip` sau khi giải nén để tiết kiệm dung lượng.
   - **Biến môi trường:** Điền các biến bắt buộc (`DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `GROQ_API_KEYS`, ...) vào mục **Startup / Environment Variables** trên Wispbyte, hoặc tạo file `.env` trong **Files**. Khuyên thêm `NODE_OPTIONS=--max-old-space-size=384` để giới hạn heap V8 an toàn trong 512 MB RAM.
   - Bấm **Start** — Wispbyte tự phát hiện `package.json`, cài `node_modules` bản Linux và khởi chạy bot qua `index.js`.

### Cách 2: Deploy qua GitHub trên Wispbyte
1. Push code lên GitHub (nhớ **không** commit `.env`).
2. Trên panel **Wispbyte → Startup**:
   - Chọn **Docker Image:** **Node.js 22** hoặc **Node.js 24**.
   - Điền **Git Repo Address** (và bật **Auto Update** nếu muốn tự kéo code mới khi restart).
   - **Main file:** `index.js`.
3. Điền biến môi trường trong **Startup / Environment Variables** (hoặc tạo file `.env` trong **Files**).
4. Bấm **Start** — Wispbyte tự chạy `npm install`, sau đó `index.js` tự chạy `npm run build` lần đầu và mỗi khi `src/` có thay đổi mới hơn `dist/`.

### Lưu ý khi dùng Wispbyte Free Plan
- **1 Bot / 1 Server:** Wispbyte chỉ cho phép chạy 1 Discord bot trên mỗi server instance.
- **Duy trì uptime 24/7:** Đăng nhập vào panel Wispbyte ít nhất **1 lần mỗi 2 tuần** để server miễn phí không bị tạm dừng.

---

## Danh sách Slash Commands

| Lệnh | Mô tả |
|---|---|
| `/help` | Xem hướng dẫn sử dụng nhanh |
| `/ignore pick` | Mở menu chọn trực quan nhiều kênh để bỏ qua |
| `/ignore add` / `remove` / `list` | Thêm, gỡ hoặc xem danh sách kênh bị bỏ qua |
| `/channel add` / `remove` / `list` | Bật/tắt chế độ tự động trò chuyện trong kênh |
| `/clear` | Đặt mốc quên ngữ cảnh tin nhắn trước thời điểm hiện tại |
| `/memory view` / `set` / `delete` / `clear` | Xem hoặc sửa thông tin Pool-chan nhớ về bạn |
| `/train add` / `view` / `remove` / `clear` / `reload` | Thêm/quản lý ngữ cảnh dài hạn trong `context.md` (có cache) |
| `/affection` | Xem tâm trạng hiện tại và độ thân thiết (Bond) |
| `/reminder list` / `cancel` | Xem hoặc hủy nhắc lịch |
| `/apikey add` / `list` / `remove` / `quota` | Quản lý Groq API key cá nhân & lượt dùng |
| `/forgetme` | Xóa toàn bộ dữ liệu của bạn khỏi cơ sở dữ liệu |
