import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  type ModalSubmitInteraction,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { env } from '../../config/env.js';
import {
  addUserKey,
  getQuotaStatus,
  listUserKeys,
  removeUserKey,
} from '../../memory/apiKeyStore.js';
import type { SlashCommand } from './types.js';

export const APIKEY_MODAL_ID = 'apikey_add_modal';

export const apikeyCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('apikey')
    .setDescription('Quản lý Gemini API key cá nhân (BYOK) và kiểm tra lượt dùng mỗi ngày')
    .addSubcommand((sub) =>
      sub.setName('add').setDescription('Mở hộp thoại nhập Gemini API key cá nhân (mã hóa AES-256)'),
    )
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Xem danh sách API key bạn đã lưu (chỉ mình bạn thấy)'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Xóa một API key đã lưu theo ID')
        .addIntegerOption((opt) =>
          opt.setName('id').setDescription('ID key từ /apikey list').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('quota').setDescription('Kiểm tra lượt sử dụng miễn phí hôm nay'),
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const userId = interaction.user.id;

    if (sub === 'add') {
      if (!env.apiKeyEncryptSecret || env.apiKeyEncryptSecret.length < 8) {
        await interaction.reply({
          content: 'Chủ bot chưa cấu hình `APIKEY_ENCRYPT_SECRET` nên tính năng lưu BYOK key đang tạm khóa nhé.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const modal = new ModalBuilder()
        .setCustomId(APIKEY_MODAL_ID)
        .setTitle('Thêm Gemini API Key');

      const keyInput = new TextInputBuilder()
        .setCustomId('api_key')
        .setLabel('Gemini API Key (AIza...)')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

      const labelInput = new TextInputBuilder()
        .setCustomId('label')
        .setLabel('Tên gợi nhớ (tùy chọn)')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(keyInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(labelInput),
      );
      await interaction.showModal(modal);
      return;
    }

    if (sub === 'list') {
      const keys = listUserKeys(userId);
      if (keys.length === 0) {
        await interaction.reply({
          content: 'Cậu chưa lưu API key cá nhân nào đâu.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const lines = keys.map(
        (k) => `- ID **${k.id}**: \`${k.masked}\`${k.label ? ` (${k.label})` : ''}`,
      );
      await interaction.reply({
        content: `Danh sách API key của cậu:\n${lines.join('\n')}`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'remove') {
      const id = interaction.options.getInteger('id', true);
      const removed = removeUserKey(userId, id);
      await interaction.reply({
        content: removed ? `Đã xóa key ID **${id}** rồi.` : `Không tìm thấy key ID **${id}** của cậu.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'quota') {
      const status = getQuotaStatus(userId);
      const keys = listUserKeys(userId);
      if (keys.length > 0) {
        await interaction.reply({
          content: `Cậu đang có **${keys.length}** API key riêng nên không bị giới hạn lượt miễn phí đâu nhé!`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const msg =
        status.limit <= 0
          ? `Hôm nay cậu đã nhắn **${status.used}** lượt (hiện không giới hạn lượt miễn phí).`
          : `Lượt miễn phí hôm nay: **${status.used}/${status.limit}** (còn **${status.remaining}** lượt).`;
      await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
    }
  },
};

export async function handleApiKeyModal(interaction: ModalSubmitInteraction): Promise<void> {
  const apiKey = interaction.fields.getTextInputValue('api_key').trim();
  const label = interaction.fields.getTextInputValue('label').trim();

  try {
    const id = addUserKey(interaction.user.id, apiKey, label);
    await interaction.reply({
      content: `Đã mã hóa và lưu API key (ID **${id}**) rồi nhé! Giờ cậu dùng thoải mái hơn rồi đấy.`,
      flags: MessageFlags.Ephemeral,
    });
  } catch (err) {
    await interaction.reply({
      content: `Lỗi khi lưu key: ${err instanceof Error ? err.message : 'Không xác định'}`,
      flags: MessageFlags.Ephemeral,
    });
  }
}
