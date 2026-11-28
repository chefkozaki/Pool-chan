import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import {
  clearUserMemory,
  deleteUserMemoryKey,
  getUserMemory,
  setUserMemoryKey,
} from '../../memory/memoryStore.js';
import type { SlashCommand } from './types.js';

export const memoryCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('memory')
    .setDescription('Xem hoặc chỉnh sửa thông tin cá nhân Pool-chan đang nhớ về bạn')
    .addSubcommand((sub) =>
      sub.setName('view').setDescription('Xem các ghi nhớ của Pool-chan về bạn'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Thêm hoặc cập nhật một ghi nhớ cá nhân')
        .addStringOption((opt) => opt.setName('key').setDescription('Tên mục').setRequired(true))
        .addStringOption((opt) => opt.setName('value').setDescription('Nội dung').setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Xóa một mục ghi nhớ theo key')
        .addStringOption((opt) => opt.setName('key').setDescription('Tên mục').setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub.setName('clear').setDescription('Xóa toàn bộ ghi nhớ key-value của bạn'),
    ),

  async execute(interaction) {
    const userId = interaction.user.id;
    const sub = interaction.options.getSubcommand();

    if (sub === 'view') {
      const mem = getUserMemory(userId);
      const entries = Object.entries(mem);
      if (entries.length === 0) {
        await interaction.reply({
          content: 'Mình chưa lưu ghi chú riêng nào về cậu cả đâu nhé.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const lines = entries.map(([k, v]) => `- **${k}**: ${v}`);
      await interaction.reply({
        content: `Những thứ mình nhớ về cậu nè:\n${lines.join('\n')}`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'set') {
      const key = interaction.options.getString('key', true);
      const value = interaction.options.getString('value', true);
      setUserMemoryKey(userId, key, value);
      await interaction.reply({
        content: `Đã nhớ **${key}** = \`${value}\` rồi nhé. Đừng tưởng mình bận tâm đâu!`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'delete') {
      const key = interaction.options.getString('key', true);
      const ok = deleteUserMemoryKey(userId, key);
      await interaction.reply({
        content: ok ? `Đã xóa mục \`${key}\` rồi.` : `Không thấy mục \`${key}\` nào cả.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'clear') {
      const count = clearUserMemory(userId);
      await interaction.reply({
        content: `Đã xóa sạch ${count} ghi nhớ cá nhân của cậu rồi đấy.`,
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
