import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { SlashCommand } from './types.js';

export const helpCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Xem hướng dẫn trò chuyện và danh sách lệnh của Pool-chan'),

  async execute(interaction) {
    const embed = new EmbedBuilder()
      .setTitle('Pool-chan — Hướng dẫn sử dụng')
      .setColor(0xff7eb6)
      .setDescription(
        'Hmph, không biết dùng thì đọc kỹ vào đấy! Mình có thể trò chuyện tự nhiên, đọc ảnh/GIF/Tenor/PDF/code, nhớ thông tin dài hạn, tìm kiếm web, xem thời tiết và đặt nhắc lịch.',
      )
      .addFields(
        {
          name: 'Cách gọi Pool-chan',
          value:
            '• Nhắn tin trực tiếp (DM)\n• `@Pool-chan` hoặc **Reply** vào tin nhắn của mình\n• Nhắn trong kênh đã bật `/channel add`',
        },
        {
          name: 'Quản lý kênh (Admin / Manage Channels)',
          value:
            '• `/ignore pick` — Chọn trực quan nhiều kênh để bỏ qua\n• `/ignore add|remove|list` — Bỏ qua / gỡ bỏ qua kênh\n• `/channel add|remove|list` — Bật / tắt tự động trò chuyện\n• `/clear` — Đặt mốc quên lịch sử trước hiện tại',
        },
        {
          name: 'Bộ nhớ, Cảm xúc & Tiện ích',
          value:
            '• `/memory view|set|delete|clear` — Quản lý ghi nhớ về bạn\n• `/train add|view|remove|clear|reload` — Huấn luyện ngữ cảnh dài hạn (`context.md`)\n• `/affection` — Xem tâm trạng & độ thân thiết (Bond)\n• `/reminder list|cancel` — Xem / hủy nhắc lịch\n• `/apikey add|list|remove|quota` — Tự gắn Groq API key\n• `/forgetme` — Xóa toàn bộ dữ liệu của bạn',
        },
      );

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};
