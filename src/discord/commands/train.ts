import path from 'node:path';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  type ChatInputCommandInteraction,
  MessageFlags,
  ModalBuilder,
  type ModalSubmitInteraction,
  PermissionFlagsBits,
  type PermissionsBitField,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { env } from '../../config/env.js';
import { getContextStore } from '../../memory/contextStore.js';
import {
  type GitHubSyncResult,
  isGitHubSyncEnabled,
  syncContextToGitHub,
} from '../../services/githubSyncService.js';
import type { SlashCommand } from './types.js';

export const TRAIN_MODAL_ID = 'train_add_modal';

export function canManageTraining(interaction: {
  user: { id: string };
  guildId: string | null;
  memberPermissions: Readonly<PermissionsBitField> | null;
}): boolean {
  if (env.adminIds.has(interaction.user.id)) {
    return true;
  }
  if (!interaction.guildId) {
    return false;
  }
  return Boolean(
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ||
      interaction.memberPermissions?.has(PermissionFlagsBits.Administrator),
  );
}

function truncatePreview(text: string, maxLen = 140): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, maxLen - 1)}…`;
}

function formatSyncStatusLine(result: GitHubSyncResult): string {
  if (result.status === 'synced') {
    const shortSha = result.commitSha ? result.commitSha.slice(0, 7) : 'ok';
    const branch = result.branch || env.githubBranch;
    const methodLabel = result.method ?? 'git';
    return `\n🔄 Đã tự động commit & push lên GitHub (\`${branch}\` • \`${shortSha}\` qua ${methodLabel}).`;
  }
  if (result.status === 'noop') {
    const branch = result.branch || env.githubBranch;
    return `\n🔄 GitHub (\`${branch}\`) đã đồng bộ sẵn.`;
  }
  if (result.status === 'error') {
    return `\n⚠️ Đã lưu cục bộ nhưng chưa push lên GitHub được: ${result.message}`;
  }
  return '';
}

async function respondEphemeral(
  interaction: ChatInputCommandInteraction | ModalSubmitInteraction,
  content: string,
): Promise<void> {
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({ content });
  } else {
    await interaction.reply({ content, flags: MessageFlags.Ephemeral });
  }
}

async function addEntryAndBuildReply(
  content: string,
  topic: string | undefined,
  author: string,
): Promise<string> {
  const store = getContextStore();
  const entry = store.addEntry(content, { topic, author });
  const snap = store.getSnapshot();
  const syncResult = await syncContextToGitHub({
    filePath: snap.filePath,
    content: snap.rawContent,
    commitMessage: `chore(train): add context #${entry.id} (${entry.topic})`,
  });
  const truncatedNote = snap.truncated
    ? `\n⚠️ Context đã vượt ngưỡng ${snap.stats.maxPromptChars} ký tự và đang bị cắt bớt khi gửi AI.`
    : '';
  return (
    `Hmph, được rồi! Mình đã ghi nhớ mục **#${entry.id}** (${entry.topic}) vào \`${path.basename(snap.filePath)}\`.\n` +
    `Cache đã cập nhật ngay (v${snap.version} • ${snap.promptContent.length}/${snap.stats.maxPromptChars} ký tự).${truncatedNote}${formatSyncStatusLine(syncResult)}`
  );
}

export const trainCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('train')
    .setDescription('Huấn luyện context dài hạn vào context.md để Pool-chan trả lời phù hợp hơn')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Thêm ngữ cảnh mới vào context.md (bỏ trống content để mở khung nhập dài)')
        .addStringOption((opt) =>
          opt
            .setName('content')
            .setDescription('Nội dung kiến thức / quy tắc muốn Pool-chan ghi nhớ lâu dài')
            .setRequired(false)
            .setMaxLength(2000),
        )
        .addStringOption((opt) =>
          opt
            .setName('topic')
            .setDescription('Tiêu đề ngắn cho mục context này (tùy chọn)')
            .setRequired(false)
            .setMaxLength(100),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('view').setDescription('Xem các mục context dài hạn hiện tại và trạng thái cache'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Xóa một mục /train theo ID')
        .addIntegerOption((opt) =>
          opt
            .setName('id')
            .setDescription('ID mục context từ /train view')
            .setRequired(true)
            .setMinValue(1),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('clear').setDescription('Xóa toàn bộ nội dung trong context.md về mặc định'),
    )
    .addSubcommand((sub) =>
      sub.setName('reload').setDescription('Đọc lại context.md từ đĩa và làm mới bộ nhớ đệm (cache)'),
    ),

  async execute(interaction) {
    if (!canManageTraining(interaction)) {
      await interaction.reply({
        content: 'Hmph! Cậu cần quyền `Manage Server` (hoặc là Admin của bot) mới được huấn luyện `context.md` đấy.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const store = getContextStore();

    if (sub === 'add') {
      const content = interaction.options.getString('content');
      const topic = interaction.options.getString('topic') ?? undefined;

      if (!content || !content.trim()) {
        const modal = new ModalBuilder()
          .setCustomId(TRAIN_MODAL_ID)
          .setTitle('Thêm Context Dài Hạn (context.md)');

        const topicInput = new TextInputBuilder()
          .setCustomId('topic')
          .setLabel('Chủ đề / Tiêu đề (tùy chọn)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(100);

        if (topic) {
          topicInput.setValue(topic);
        }

        const contentInput = new TextInputBuilder()
          .setCustomId('content')
          .setLabel('Nội dung context dài hạn (Markdown)')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(4000);

        modal.addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(topicInput),
          new ActionRowBuilder<TextInputBuilder>().addComponents(contentInput),
        );
        await interaction.showModal(modal);
        return;
      }

      const syncEnabled = isGitHubSyncEnabled();
      if (syncEnabled) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      }

      try {
        const replyMsg = await addEntryAndBuildReply(
          content,
          topic,
          interaction.user.username,
        );
        await respondEphemeral(interaction, replyMsg);
      } catch (err) {
        await respondEphemeral(
          interaction,
          `Không thêm được context: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`,
        );
      }
      return;
    }

    if (sub === 'view') {
      const snap = store.getSnapshot();
      const syncStatusLine = isGitHubSyncEnabled()
        ? `🔄 GitHub Auto-Sync: **Bật** (\`${env.githubBranch}\`, mode \`${env.githubSyncMode}\`)`
        : '🔄 GitHub Auto-Sync: **Tắt**';

      if (snap.entries.length === 0 && !snap.promptContent) {
        await interaction.reply({
          content: `\`${path.basename(snap.filePath)}\` hiện chưa có ngữ cảnh dài hạn nào đâu. Dùng \`/train add\` để thêm hoặc sửa trực tiếp file nhé.\n${syncStatusLine}`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const headerLines = [
        `📄 **${path.basename(snap.filePath)}** — **${snap.entries.length}** mục \`/train\``,
        `📏 Độ dài prompt: **${snap.promptContent.length}/${snap.stats.maxPromptChars}** ký tự${snap.truncated ? ' *(đã cắt bớt)*' : ''}`,
        `⚡ Cache: **v${snap.version}** (hits: **${snap.stats.cacheHits}**, disk reads: **${snap.stats.diskReads}**)`,
        syncStatusLine,
      ];

      const entryLines = snap.entries.map(
        (e) => `• **#${e.id}** \`${e.topic}\`: ${truncatePreview(e.content)}`,
      );

      let body = `${headerLines.join('\n')}`;
      if (entryLines.length > 0) {
        body += `\n\n${entryLines.join('\n')}`;
      } else {
        body += `\n\n*(Nội dung được nhập thủ công trực tiếp trong \`${path.basename(snap.filePath)}\` — xem tệp đính kèm bên dưới.)*`;
      }

      const needsAttachment =
        body.length > 1850 || (snap.promptContent.length > 0 && snap.entries.length === 0) || snap.entries.length > 0;

      if (body.length > 1850) {
        body = `${body.slice(0, 1800)}\n...(xem đầy đủ trong tệp đính kèm bên dưới)`;
      }

      const files = needsAttachment
        ? [
            new AttachmentBuilder(Buffer.from(snap.rawContent, 'utf8'), {
              name: path.basename(snap.filePath),
            }),
          ]
        : [];

      await interaction.reply({
        content: body,
        files,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'remove') {
      const id = interaction.options.getInteger('id', true);
      if (isGitHubSyncEnabled()) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      }
      const removed = store.removeEntry(id);
      if (!removed) {
        await respondEphemeral(
          interaction,
          `Không tìm thấy mục context **#${id}** nào trong \`${path.basename(store.filePath)}\` cả.`,
        );
        return;
      }
      const snap = store.getSnapshot();
      const syncResult = await syncContextToGitHub({
        filePath: snap.filePath,
        content: snap.rawContent,
        commitMessage: `chore(train): remove context #${id}`,
      });
      await respondEphemeral(
        interaction,
        `Đã xóa mục context **#${id}** khỏi \`${path.basename(store.filePath)}\` và làm mới cache rồi nhé.${formatSyncStatusLine(syncResult)}`,
      );
      return;
    }

    if (sub === 'clear') {
      if (isGitHubSyncEnabled()) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      }
      const count = store.clearEntries();
      if (count <= 0) {
        await respondEphemeral(
          interaction,
          `\`${path.basename(store.filePath)}\` vốn đã trống sẵn rồi mà!`,
        );
        return;
      }
      const snap = store.getSnapshot();
      const syncResult = await syncContextToGitHub({
        filePath: snap.filePath,
        content: snap.rawContent,
        commitMessage: 'chore(train): clear context.md',
      });
      await respondEphemeral(
        interaction,
        `Đã xóa sạch **${count}** mục/nội dung và đưa \`${path.basename(store.filePath)}\` về trạng thái trống rồi đấy.${formatSyncStatusLine(syncResult)}`,
      );
      return;
    }

    if (sub === 'reload') {
      const snap = store.reload();
      await interaction.reply({
        content:
          `Đã đọc lại \`${path.basename(snap.filePath)}\` từ đĩa và làm mới cache!\n` +
          `• Mục \`/train\`: **${snap.entries.length}** | Prompt: **${snap.promptContent.length}** ký tự | Cache: **v${snap.version}** (disk reads: **${snap.stats.diskReads}**)`,
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};

export async function handleTrainModal(interaction: ModalSubmitInteraction): Promise<void> {
  if (!canManageTraining(interaction)) {
    await interaction.reply({
      content: 'Hmph! Cậu cần quyền `Manage Server` (hoặc là Admin của bot) mới được huấn luyện `context.md` đấy.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const topic = interaction.fields.getTextInputValue('topic').trim() || undefined;
  const content = interaction.fields.getTextInputValue('content').trim();

  if (isGitHubSyncEnabled()) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }

  try {
    const replyMsg = await addEntryAndBuildReply(content, topic, interaction.user.username);
    await respondEphemeral(interaction, replyMsg);
  } catch (err) {
    await respondEphemeral(
      interaction,
      `Không lưu được context: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`,
    );
  }
}
