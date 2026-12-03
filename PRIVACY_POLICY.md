# Privacy Policy — Pool-chan Discord Bot

**Effective Date / Ngày hiệu lực:** 2026-12-03  
**Language / Ngôn ngữ:** [Tiếng Việt](#tieng-viet) · [English](#english)

---

<a id="tieng-viet"></a>
## Chính sách Quyền riêng tư (Tiếng Việt)

Chính sách này giải thích cách **Pool-chan** ("Bot") thu thập, sử dụng, lưu trữ và xóa dữ liệu khi bạn tương tác với Bot trên Discord.

### 1. Dữ liệu được lưu trữ lâu dài (CSDL SQLite cục bộ & `context.md`)
Khi bạn hoặc quản trị viên máy chủ sử dụng Bot, các dữ liệu sau có thể được lưu trong cơ sở dữ liệu cục bộ (`data/poolchan.db`):
- **Định danh Discord:** User ID, Channel ID, Guild (Server) ID và tên hiển thị/tên người dùng tại thời điểm nhắn tin.
- **Lịch sử tin nhắn tìm kiếm (`message_bank`):** Nội dung văn bản các lượt trò chuyện trực tiếp giữa bạn và Pool-chan (bao gồm câu trả lời của Bot) để hỗ trợ tìm kiếm ngữ cảnh cũ qua công cụ tìm kiếm nội bộ (FTS5), giới hạn tối đa **1.000 tin nhắn gần nhất mỗi người dùng**.
- **Bộ nhớ ghi chú (`user_memory`, `channel_memory`, `guild_memory`):** Thông tin bạn chủ động nhờ Bot ghi nhớ hoặc thiết lập qua lệnh `/memory` (ví dụ biệt danh, sở thích, múi giờ, ghi chú chung của kênh/máy chủ).
- **Trạng thái tương tác (`affection_bond`, `affection_mood`):** Điểm thân thiết (Bond), mốc tương tác gần nhất và trạng thái tâm trạng của Bot.
- **Cấu hình kênh & Tiện ích:** Trạng thái kênh tự động (`/channel`), kênh bỏ qua (`/ignore`), mốc quên lịch sử (`/clear`), danh sách nhắc lịch (`/reminder`), danh sách công việc (`/todo`) của kênh.
- **Ngữ cảnh huấn luyện (`context.md`):** Ghi chú dài hạn do quản trị viên Bot thêm trực tiếp hoặc qua lệnh `/train`.

**Dữ liệu KHÔNG lưu trữ:** Pool-chan **không** thu thập mật khẩu, token Discord của người dùng, thông tin thanh toán, số điện thoại hay API key cá nhân của người dùng.

### 2. Dữ liệu xử lý tạm thời trong bộ nhớ (RAM)
- **Ngữ cảnh kênh gần nhất:** Khi bạn gọi Bot, Bot đọc tối đa ~15 tin nhắn gần nhất trong kênh từ Discord API (tôn trọng mốc `/clear`) để hiểu ngữ cảnh cuộc trò chuyện; các tin nhắn của người khác không hướng tới Bot chỉ đọc tạm thời để dựng ngữ cảnh trả lời.
- **Tệp đính kèm & Liên kết đa phương tiện:** Ảnh, GIF, PDF, âm thanh, video hoặc tệp mã nguồn gửi kèm được tải tạm vào bộ nhớ để chuyển tới mô hình AI phân tích, kèm cache RAM giới hạn ngắn hạn (tối đa 20 mục, tự hết hạn sau 10 phút).
- **Cooldown chống spam:** Mốc thời gian cooldown ngắn hạn theo User ID chỉ nằm trong RAM và không ghi xuống ổ đĩa.

### 3. Mục đích sử dụng dữ liệu
Dữ liệu chỉ được dùng để:
1. Tạo phản hồi hội thoại tự nhiên và hiểu tệp đa phương tiện bạn gửi.
2. Ghi nhớ thông tin bạn yêu cầu, duy trì tính cách/trạng thái cảm xúc và thực hiện nhắc lịch, todo list.
3. Chống spam và đảm bảo hoạt động ổn định của Bot.
4. **Không** bán dữ liệu, **không** dùng cho quảng cáo hoặc theo dõi hành vi ngoài phạm vi Discord.

### 4. Chia sẻ với Bên thứ ba (Third-Party Services)
Để vận hành các tính năng AI và tiện ích, nội dung hội thoại hoặc yêu cầu liên quan có thể được gửi tới:
- **Discord Inc.:** Nền tảng truyền nhận tin nhắn, slash command và tệp đính kèm.
- **Google LLC (Google Gemini API):** Nhà cung cấp AI chính xử lý văn bản, hình ảnh, âm thanh, PDF, video và gọi công cụ.
- **Groq, Inc. (Groq API):** Nhà cung cấp AI dự phòng (nếu người vận hành cấu hình) chỉ được gọi khi toàn bộ pool Gemini hết lượt hoặc tạm thời quá tải, và xử lý chuyển giọng nói thành văn bản (Whisper) trong trường hợp dự phòng.
- **Dịch vụ bên thứ ba theo ngữ cảnh cụ thể:**
  - **DuckDuckGo:** Chỉ khi Bot cần tìm kiếm thông tin web (`web_search`).
  - **Trang web công khai (URL):** Chỉ khi bạn gửi link hoặc Bot gọi `fetch_url` (có lớp chặn địa chỉ mạng nội bộ/SSRF).
  - **Open-Meteo / YouTube / Giphy / Imgur:** Chỉ khi tra thời tiết, xem thông tin video YouTube, phân giải ảnh GIF/meme bạn gửi hoặc tìm GIF phản ứng trong câu trả lời (Giphy).
  - **GitHub:** Chỉ dùng để đồng bộ tệp `context.md` khi quản trị viên Bot bật tính năng `/train` sync.

Việc xử lý dữ liệu bởi các nhà cung cấp trên tuân theo chính sách quyền riêng tư riêng của từng bên.

### 5. Quyền của Bạn & Kiểm soát Dữ liệu
Bạn có toàn quyền kiểm soát dữ liệu của mình thông qua các lệnh ngay trong Discord:
- **`/forgetme`:** Xóa **vĩnh viễn** toàn bộ dữ liệu gắn với User ID của bạn (`user_memory`, `message_bank`, `affection_bond`, `reminders`).
- **`/memory view|set|delete|clear`:** Xem, chỉnh sửa hoặc xóa các mục ghi nhớ cá nhân.
- **`/reminder list|cancel`:** Xem hoặc hủy các nhắc lịch bạn đã tạo.
- **`/clear` & `/ignore`:** Quản trị viên kênh có thể đặt mốc bỏ qua ngữ cảnh cũ hoặc tắt Bot tại kênh cụ thể.

### 6. Lưu trữ & Bảo mật
Dữ liệu được lưu cục bộ trên máy chủ vận hành Bot (SQLite) và bảo vệ bằng phân quyền hệ thống của máy chủ đó. Dữ liệu được giữ cho đến khi bị ghi đè bởi giới hạn bộ đệm (ví dụ giới hạn 1.000 tin nhắn/người dùng), khi bạn chạy `/forgetme`, hoặc khi quản trị viên gỡ Bot và xóa dữ liệu máy chủ.

### 7. Quyền riêng tư của Trẻ em
Bot không hướng tới người dùng dưới độ tuổi tối thiểu được phép sử dụng Discord tại quốc gia cư trú (tối thiểu 13 tuổi). Nếu phát hiện dữ liệu của trẻ em dưới độ tuổi quy định, vui lòng sử dụng `/forgetme` hoặc liên hệ người vận hành để xóa ngay lập tức.

### 8. Thay đổi Chính sách & Liên hệ
Chúng tôi có thể cập nhật Chính sách này khi có thay đổi về tính năng hoặc nhà cung cấp AI.  
- **Kho lưu trữ / Issues:** `https://github.com/chefkozaki/Pool-chan`  
- **Liên hệ người vận hành Bot:** *(Điền Discord tag hoặc email của bạn tại đây trước khi công bố)*

---

<a id="english"></a>
## Privacy Policy (English)

This Privacy Policy explains how **Pool-chan** ("the Bot") collects, processes, stores, and deletes data when you interact with it on Discord.

### 1. Persistent Data Stored (Local SQLite & `context.md`)
When you or a server administrator interact with Pool-chan, the following data may be stored locally in `data/poolchan.db`:
- **Discord Identifiers:** User ID, Channel ID, Guild (Server) ID, and display name/username at the time of interaction.
- **Conversation Search Bank (`message_bank`):** Text content of direct conversation turns with Pool-chan (including Bot replies) indexed with SQLite FTS5 for long-term search, capped at the **1,000 most recent messages per user**.
- **Explicit Memories (`user_memory`, `channel_memory`, `guild_memory`):** Facts you ask the Bot to remember or manage via `/memory` (e.g., nickname, preferences, timezone, channel/server notes).
- **Affection & Mood (`affection_bond`, `affection_mood`):** Bond score, last interaction timestamp, and Bot mood state.
- **Channel Settings & Utilities:** Auto-reply channels (`/channel`), ignored channels (`/ignore`), history checkpoints (`/clear`), scheduled reminders (`/reminder`), and channel todo items (`/todo`).
- **Training Context (`context.md`):** Long-term instructions managed by Bot administrators directly or via `/train`.

**Data NOT Collected:** Pool-chan does **not** collect or store passwords, user Discord tokens, payment details, phone numbers, or personal user API keys.

### 2. Transient In-Memory Processing (RAM Only)
- **Recent Channel History:** When invoked, the Bot fetches recent channel messages (default up to 15, respecting `/clear`) on demand from the Discord API to understand context.
- **Attachments & Media Links:** Images, GIFs, PDFs, audio, video, and text/code files are downloaded into memory to send to the AI model, with a small short-lived in-memory cache (max 20 items, 10-minute TTL).
- **Anti-Spam Cooldowns:** Per-user soft cooldown timestamps are held strictly in memory and never persisted to disk.

### 3. How We Use Data
We use collected data solely to:
1. Generate conversational responses and analyze attachments you submit.
2. Remember user-requested facts, maintain persona continuity, and run reminders/todos.
3. Prevent spam and maintain Bot stability.
4. We do **not** sell your data or use it for advertising or cross-platform tracking.

### 4. Third-Party Data Processors
To deliver AI and utility functionality, relevant prompts or requests may be transmitted to:
- **Discord Inc.:** Platform messaging, slash command interactions, and attachment delivery.
- **Google LLC (Google Gemini API):** Primary AI inference provider for text, multimodal inputs, and tool calls.
- **Groq, Inc. (Groq API):** Optional fallback AI provider (if configured by the operator) used only when the Gemini pool is exhausted or unavailable, including fallback audio transcription (Whisper).
- **Contextual Utility Providers (invoked only when needed):**
  - **DuckDuckGo:** Web search tool (`web_search`).
  - **Public Websites:** Only when you share a URL or trigger `fetch_url` (protected by SSRF checks blocking private/internal addresses).
  - **Open-Meteo / YouTube / Giphy / Imgur:** Weather lookups, YouTube metadata, GIF/image URL resolution, or searching reaction GIFs for replies (Giphy).
  - **GitHub:** Only if the operator enables `/train` GitHub synchronization for `context.md`.

Each third-party service processes data under its own respective privacy policy.

### 5. Your Rights & Data Controls
You can manage or delete your data directly inside Discord:
- **`/forgetme`:** Permanently deletes all data associated with your User ID (`user_memory`, `message_bank`, `affection_bond`, `reminders`).
- **`/memory view|set|delete|clear`:** Inspect, edit, or delete saved personal memories.
- **`/reminder list|cancel`:** View or cancel your scheduled reminders.
- **`/clear` & `/ignore`:** Server moderators can set a history cutoff or ignore specific channels.

### 6. Retention & Security
Data is stored locally on the host running the Bot and protected by host-level access controls. Data is retained until pruned by per-user caps (e.g., 1,000 messages in `message_bank`), deleted via `/forgetme`, or removed by the Bot operator.

### 7. Children's Privacy
Pool-chan is not intended for anyone under the minimum age required to use Discord in their jurisdiction (at least 13 years old). If you believe data from an underage user has been stored, please run `/forgetme` or contact the operator for immediate removal.

### 8. Policy Updates & Contact
We may revise this Privacy Policy as features or providers evolve.  
- **Repository / Issues:** `https://github.com/chefkozaki/Pool-chan`  
- **Operator Contact:** *(Add your Discord handle or contact email here before publishing)*
