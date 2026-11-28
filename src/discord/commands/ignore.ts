import {
  ActionRowBuilder,
  ChannelSelectMenuBuilder,
  type ChannelSelectMenuInteraction,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import {
  listIgnoredChannels,
  replaceGuildIgnoredChannels,
  setIgnoredChannel,
} from '../../memory/channelConfig.js';
import type { SlashCommand } from './types.js';

export const IGNORE_PICKER_CUSTOM_ID = 'ignore_channel_picker';

export function buildIgnorePickerMessage(guildId: string) {
  const currentIgnored = listIgnoredChannels(guildId);
  const select = new ChannelSelectMenuBuilder()
    .setCustomId(IGNORE_PICKER_CUSTOM_ID)
    .setPlaceholder('Chọn các kênh để Pool-chan bỏ qua...')
    .setMinValues(0)
    .setMaxValues(25)
    .setChannelTypes([
      ChannelType.GuildText,
      ChannelType.GuildAnnouncement,
      ChannelType.PublicThread,
      ChannelType.PrivateThread,
      ChannelType.GuildVoice,
    ]);

  if (currentIgnored.length > 0) {
    select.setDefaultChannels(currentIgnored.slice(0, 25));
  }

  const row = new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(select);
  const summary =
    currentIgnored.length > 0
      ? `Hiện đang ignore **${currentIgnored.length}** kênh: ${currentIgnored.map((id) => `<#${id}>`).join(', ')}`
      : 'Hiện chưa có kênh nào bị ignore trong server này.';

  return {
    content: `${summary}\nChọn hoặc bỏ chọn các kênh bên dưới rồi đóng menu để lưu nhé:`,
    components: [row],
  };
}

export async function handleIgnorePickerInteraction(
  interaction: ChannelSelectMenuInteraction,
): Promise<void> {
  if (!interaction.guildId) {
    await interaction.reply({
      content: 'Lệnh này chỉ dùng được trong server thôi.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)) {
    await interaction.reply({
      content: 'Hmph! Cậu cần quyền `Manage Channels` mới được chỉnh danh sách ignore đấy.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const selectedIds = interaction.values;
  replaceGuildIgnoredChannels(interaction.guildId, selectedIds);

  const updatedText =
    selectedIds.length > 0
      ? `Đã cập nhật! Pool-chan sẽ bỏ qua **${selectedIds.length}** kênh: ${selectedIds.map((id) => `<#${id}>`).join(', ')}`
      : 'Đã cập nhật! Không còn kênh nào bị ignore trong server này nữa.';

  await interaction.update({
    content: updatedText,
    components: [],
  });
}

export const ignoreCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('ignore')
    .setDescription('Quản lý danh sách kênh Pool-chan bỏ qua (không đọc/trả lời)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addSubcommand((sub) =>
      sub
        .setName('pick')
        .setDescription('Mở menu chọn nhiều kênh để ignore / bỏ ignore trực quan'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Thêm một kênh vào danh sách ignore')
        .addChannelOption((opt) =>
          opt.setName('channel').setDescription('Kênh muốn bỏ qua (mặc định: kênh hiện tại)'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Gỡ một kênh khỏi danh sách ignore')
        .addChannelOption((opt) =>
          opt.setName('channel').setDescription('Kênh muốn gỡ bỏ (mặc định: kênh hiện tại)'),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Xem danh sách kênh đang bị ignore trong server'),
    ),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({
        content: 'Lệnh `/ignore` chỉ dùng trong server thôi, đừng có dùng trong DM chứ!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const sub = interaction.options.getSubcommand();

    if (sub === 'pick') {
      const payload = buildIgnorePickerMessage(interaction.guildId);
      await interaction.reply({
        ...payload,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'list') {
      const ignored = listIgnoredChannels(interaction.guildId);
      const text =
        ignored.length > 0
          ? `Các kênh đang bị ignore (${ignored.length}): ${ignored.map((id) => `<#${id}>`).join(', ')}`
          : 'Chưa có kênh nào bị ignore trong server này.';
      await interaction.reply({ content: text, flags: MessageFlags.Ephemeral });
      return;
    }

    const target = interaction.options.getChannel('channel') ?? interaction.channel;
    if (!target) {
      await interaction.reply({
        content: 'Không xác định được kênh mục tiêu.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'add') {
      setIgnoredChannel(target.id, interaction.guildId, true);
      await interaction.reply({
        content: `Hmph, được rồi! Từ giờ mình sẽ lờ tịt kênh <#${target.id}> đi cho vừa lòng cậu.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'remove') {
      setIgnoredChannel(target.id, interaction.guildId, false);
      await interaction.reply({
        content: `Đã gỡ <#${target.id}> khỏi danh sách ignore rồi nhé.`,
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
