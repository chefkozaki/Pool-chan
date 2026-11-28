import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import {
  listActiveChannels,
  setActiveChannel,
} from '../../memory/channelConfig.js';
import type { SlashCommand } from './types.js';

export const channelCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('channel')
    .setDescription('Quản lý kênh tự động trò chuyện (Active Channel)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Bật tự động phản hồi trong kênh này (hoặc kênh chỉ định)')
        .addChannelOption((opt) =>
          opt.setName('channel').setDescription('Kênh muốn bật (mặc định: kênh hiện tại)'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Tắt tự động phản hồi trong kênh')
        .addChannelOption((opt) =>
          opt.setName('channel').setDescription('Kênh muốn tắt (mặc định: kênh hiện tại)'),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Xem các kênh đang bật tự động phản hồi'),
    ),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({
        content: 'Trong DM lúc nào mình chẳng trả lời rồi, cần gì lệnh này chứ!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const sub = interaction.options.getSubcommand();
    if (sub === 'list') {
      const list = listActiveChannels(interaction.guildId);
      const text =
        list.length > 0
          ? `Các kênh đang bật tự động trò chuyện (${list.length}): ${list.map((id) => `<#${id}>`).join(', ')}`
          : 'Chưa có kênh nào bật Active Channel. Ở các kênh thường, cứ @mention hoặc reply tin nhắn của mình nhé.';
      await interaction.reply({ content: text, flags: MessageFlags.Ephemeral });
      return;
    }

    const target = interaction.options.getChannel('channel') ?? interaction.channel;
    if (!target) {
      await interaction.reply({
        content: 'Không xác định được kênh.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'add') {
      setActiveChannel(target.id, interaction.guildId, true);
      await interaction.reply({
        content: `Được rồi, mình sẽ để mắt tới kênh <#${target.id}> và tự vào nói chuyện khi hợp lý!`,
      });
      return;
    }

    if (sub === 'remove') {
      setActiveChannel(target.id, interaction.guildId, false);
      await interaction.reply({
        content: `Đã tắt chế độ tự động ở <#${target.id}>. Muốn gọi mình thì nhớ @mention hoặc reply nhé.`,
      });
    }
  },
};
