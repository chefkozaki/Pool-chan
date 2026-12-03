# Pool-chan Discord AI Chatbot

**Pool-chan** là bot AI Discord viết bằng **TypeScript + `discord.js` v14 + Google Gemini API**, lấy cảm hứng kiến trúc từ [idoldange/Arona](https://github.com/idoldange/Arona) nhưng được thiết kế gọn nhẹ trên một runtime Node.js duy nhất.

Tính cách mặc định của Pool-chan là **tsundere điển hình** (ngôn ngữ chính tiếng Việt): bề ngoài thẳng thắn, hơi nóng nảy và hay càu nhàu, nhưng bên trong tình cảm, chu đáo và dễ ngại ngùng.

---

## Tính năng chính

- **Trò chuyện tự nhiên trên Discord:**
  - Tự động phản hồi qua **DM**, khi bị **`@mention`**, khi **Reply** vào tin nhắn của bot, hoặc trong các kênh đã bật **`/channel add`**.
  - Tự biết im lặng (`<!-- ignore -->`) nếu mọi người trong Active Channel đang nói chuyện riêng không hướng tới bot.
  - **Gộp tin nhắn gửi dồn (Rapid Follow-up Merging):** Gửi nhiều tin nhắn liên tiếp trong vài giây sẽ hủy lượt đang xử lý cũ và gộp thành một câu hỏi hoàn chỉnh.
- **Đọc hiểu ngữ cảnh & Đa phương tiện (Vision & Media):**
  - Đọc tin nhắn được **Reply**, tin nhắn **Forward** (`messageSnapshots`), **Embed** của người dùng, và lịch sử kênh gần nhất.
  - Xem **hình ảnh** (`PNG`, `JPG`, `WEBP`), tự chuyển **GIF → PNG** bằng `sharp`, tự trích xuất link ảnh **Discord CDN / Giphy / Imgur** dán trong text, và có thể đính kèm GIF phản ứng qua **Giphy API** trong câu trả lời (khi cấu hình `GIPHY_API_KEY`).
  - Đọc trực tiếp file **PDF**, **Audio / Voice Message** và **tệp văn bản / mã nguồn**.
- **Bộ nhớ dài hạn & Hệ thống Cảm xúc (SQLite `node:sqlite` + `context.md`):**
  - Ghi nhớ thông tin theo từng người dùng (`user_memory`), từng kênh (`channel_memory`), từng server (`guild_memory`) và tìm kiếm tin nhắn cũ bằng **FTS5**.
  - Hỗ trợ tệp **`context.md`** (chỉnh sửa trực tiếp hoặc qua **`/train`**) để lưu ngữ cảnh/quy tắc dài hạn, đi kèm **cache 2 tầng** (TTL + `stat` + cache system prompt) và **Thinking thông minh** (`thinkingLevel: "low"`, `INCLUDE_THOUGHT=false`, tự nâng cấp qua `escalate_thinking` khi gặp bài toán khó).
  - Hệ thống **Mood & Bond** (`/affection`) giúp sắc thái tsundere thay đổi tự nhiên theo độ thân thiết và diễn biến cuộc trò chuyện.
- **Pool Key Đa Project, Phân Tải RPM, Fallback Nhiều Model & Groq:**
  - Hỗ trợ mảng nhiều **`GEMINI_API_KEY`** từ nhiều **Google Cloud Project** khác nhau, phân tải **RPM** bằng **round-robin** qua các key còn sống và lưu danh sách key cạn **RPD** theo từng model ra **`STATE_FILE`** (`data/gemini_state.json`) để bỏ qua tới **00:00 giờ Pacific** (PST/PDT).
  - Chuỗi model tốc độ & thông lượng cao: mặc định `DEFAULT_MODEL=gemini-3.5-flash-lite` và `FALLBACK_MODEL=gemini-3.1-flash-lite,gemini-4-hydrogen,gemma-4-31b-it,gemma-4-26b-a4b-it`; tự động fallback sang **Groq** (`GROQ_API_KEYS`) nếu toàn bộ pool Gemini hết lượt hoặc quá tải.
  - Tự động phát hiện **TPM 429** (sau 2 key liên tiếp báo TPM 429) để cắt gọn phần lịch sử lớn/cũ nhất theo 3 tầng: `functionResponse` > 300 ký tự → gỡ `inlineData` cũ → rút gọn text cũ (150 đầu + 150 cuối).
  - Thử lại `DEFAULT_MODEL` **3 lần** khi gặp 503 trước khi hạ sang `FALLBACK_MODEL`, và bắn request mồi / phá prompt cache sau **6 lỗi 503 liên tiếp** (`UNSTICK_ON_503`).
- **Tool Calling & Giảm Request Ẩn:**
  - Core tools gọn nhẹ (`user_memory`, `channel_memory`, `guild_memory`, `web_search`, `fetch_url`, `load_more_history`, `search_past_messages`, `escalate_thinking`) với giới hạn `MAX_FUNCTION_TURNS=5`.
  - Lazy-loaded tool groups (giữ ngữ cảnh gọn với `HISTORY_LIMIT=15`, tự gỡ sau `TTL_MESSAGES=5` tin nhắn): **Nhắc lịch** (`scheduler`), **Todo List** (`todo`), **Thời tiết / YouTube / Tóm tắt kênh** (`utility`).
- **Không Giới Hạn Lượt Dùng + Cooldown Mềm Chống Spam:**
  - Mọi người dùng đều trò chuyện không giới hạn lượt ngày; bảo vệ pool bằng cooldown mềm mỗi người dùng (`USER_COOLDOWN_MS=4000`) kết hợp `FollowupMerger` gộp các tin nhắn gửi dồn thành 1 request duy nhất.
  - Khuyến nghị chỉ bật `/channel add` ở các kênh thực sự cần bot hoạt động để tránh tốn request cho tin nhắn không liên quan.
  - Lệnh **`/ignore pick`** mở menu chọn nhiều kênh trực quan (`ChannelSelectMenu`), kèm `/ignore add|remove|list`, và `/forgetme` xóa toàn bộ dữ liệu cá nhân.

---

## Yêu cầu hệ thống

- **Node.js 22+** (đã kiểm thử với Node.js `v24+`, sử dụng `node:sqlite` tích hợp sẵn).
- Bot Discord trên [Discord Developer Portal](https://discord.com/developers/applications) đã bật **Privileged Gateway Intent: `MESSAGE CONTENT INTENT`**.
- **Gemini API Key** từ [Google AI Studio](https://aistudio.google.com/apikey) (tạo từ nhiều **Google Cloud Project** khác nhau để cộng dồn quota) và tùy chọn **Groq API Key** từ [Groq Console](https://console.groq.com/keys) làm fallback dự phòng.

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
   - `GEMINI_API_KEY` (1 key `AIza...` hoặc mảng JSON / cách nhau bởi dấu `,` để tự xoay vòng và lưu trạng thái qua `STATE_FILE`)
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
   - **Biến môi trường:** Điền các biến bắt buộc (`DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `GEMINI_API_KEY`, ...) vào mục **Startup / Environment Variables** trên Wispbyte, hoặc tạo file `.env` trong **Files**. Khuyên thêm `NODE_OPTIONS=--max-old-space-size=384` để giới hạn heap V8 an toàn trong 512 MB RAM.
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
- **Tự động commit & push `context.md` lên GitHub khi dùng `/train`:** Thêm `GITHUB_TOKEN` (Fine-grained PAT có quyền `Contents: Read and write` cho repo) và `GITHUB_BRANCH=main` vào Environment Variables trên Wispbyte. Khi chạy qua Git clone, bot tự commit & push qua `git`; nếu deploy bằng upload `.zip` (không có `.git`), thêm `GITHUB_REPO=owner/repo` để bot đẩy trực tiếp qua GitHub API.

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
| `/forgetme` | Xóa toàn bộ dữ liệu của bạn khỏi cơ sở dữ liệu |

---

## Pháp lý (Legal)

- [Điều khoản Dịch vụ (Terms of Service)](./TERMS_OF_SERVICE.md)
- [Chính sách Quyền riêng tư (Privacy Policy)](./PRIVACY_POLICY.md)

*(Khi khai báo trên Discord Developer Portal → General Information, bạn có thể dán trực tiếp link GitHub của 2 file trên sau khi push lên repo.)*
