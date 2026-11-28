import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import {
  cancelUserReminder,
  listUserReminders,
} from '../../services/schedulerService.js';
import type { SlashCommand } from './types.js';

export const reminderCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('reminder')
    .setDescription('Xem hoặc hủy các nhắc lịch của bạn')
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Xem danh sách nhắc lịch đang chờ'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('cancel')
        .setDescription('Hủy một nhắc lịch theo ID')
        .addIntegerOption((opt) =>
          opt.setName('id').setDescription('ID nhắc lịch').setRequired(true),
        ),
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const userId = interaction.user.id;

    if (sub === 'list') {
      const list = listUserReminders(userId);
      if (list.length === 0) {
        await interaction.reply({
          content: 'Cậu chưa đặt nhắc lịch nào cả. Muốn đặt thì cứ bảo trực tiếp trong chat với mình là được!',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const lines = list.map((r) => {
        const unix = Math.floor(r.run_at / 1000);
        const loop = r.interval_sec ? ` (lặp mỗi ${Math.round(r.interval_sec / 60)} phút)` : '';
        return `- **#${r.id}**: ${r.message} — <t:${unix}:R>${loop}`;
      });
      await interaction.reply({
        content: `Nhắc lịch của cậu nè:\n${lines.join('\n')}`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'cancel') {
      const id = interaction.options.getInteger('id', true);
      const ok = cancelUserReminder(userId, id);
      await interaction.reply({
        content: ok ? `Đã hủy nhắc lịch **#${id}** rồi nhé.` : `Không thấy nhắc lịch **#${id}** nào đang chờ của cậu.`,
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
