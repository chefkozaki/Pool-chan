import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { setClearCheckpoint } from '../../memory/channelConfig.js';
import type { SlashCommand } from './types.js';

export const clearCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('clear')
    .setDescription('Đặt mốc quên ngữ cảnh tin nhắn trước thời điểm hiện tại trong kênh này'),

  async execute(interaction) {
    if (
      interaction.guildId &&
      !interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)
    ) {
      await interaction.reply({
        content: 'Cậu cần quyền `Manage Messages` mới được xóa ngữ cảnh chung của kênh chứ!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const now = Date.now();
    setClearCheckpoint(interaction.channelId, interaction.guildId, now, interaction.id);
    const unix = Math.floor(now / 1000);
    await interaction.reply({
      content: `Hmph, được thôi! Mình sẽ bỏ qua toàn bộ tin nhắn trước <t:${unix}:R> trong kênh này nhé.`,
    });
  },
};
