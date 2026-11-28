import {
  ActionRowBuilder,
  ButtonBuilder,
  type ButtonInteraction,
  ButtonStyle,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';
import { forgetAllUserData } from '../../memory/memoryStore.js';
import type { SlashCommand } from './types.js';

export const FORGETME_CONFIRM_ID = 'forgetme_confirm';
export const FORGETME_CANCEL_ID = 'forgetme_cancel';

export const forgetmeCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('forgetme')
    .setDescription('Xóa vĩnh viễn toàn bộ dữ liệu Pool-chan lưu về bạn (memory, bond, lịch sử, API key)'),

  async execute(interaction) {
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${FORGETME_CONFIRM_ID}:${interaction.user.id}`)
        .setLabel('Xác nhận xóa hết')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`${FORGETME_CANCEL_ID}:${interaction.user.id}`)
        .setLabel('Thôi không xóa nữa')
        .setStyle(ButtonStyle.Secondary),
    );

    await interaction.reply({
      content:
        'C-cậu chắc chưa đấy?! Xóa xong là mình quên sạch ghi nhớ cá nhân, điểm thân thiết (Bond), nhắc lịch và cả API key cậu đã lưu luôn đó!',
      components: [row],
      flags: MessageFlags.Ephemeral,
    });
  },
};

export async function handleForgetMeButton(interaction: ButtonInteraction): Promise<void> {
  const [action, ownerId] = interaction.customId.split(':');
  if (ownerId && ownerId !== interaction.user.id) {
    await interaction.reply({
      content: 'Này, nút này đâu phải dành cho cậu bấm!',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (action === FORGETME_CANCEL_ID) {
    await interaction.update({
      content: 'Hmph... biết ngay cậu chẳng nỡ mà. Dữ liệu vẫn còn nguyên đấy.',
      components: [],
    });
    return;
  }

  if (action === FORGETME_CONFIRM_ID) {
    forgetAllUserData(interaction.user.id);
    await interaction.update({
      content: 'Được rồi... mình đã xóa sạch mọi dữ liệu liên quan đến cậu rồi đấy. Chúng ta coi như mới gặp lại từ đầu nhé.',
      components: [],
    });
  }
}
