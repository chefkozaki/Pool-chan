import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import type { SlashCommand } from './types.js';

function renderBar(value: number, total = 10): string {
  const filled = Math.max(0, Math.min(total, Math.round((value / 100) * total)));
  return '█'.repeat(filled) + '░'.repeat(total - filled);
}

export const affectionCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('affection')
    .setDescription('Xem tâm trạng hiện tại của Pool-chan và mức độ thân thiết với bạn'),

  async execute(interaction, ctx) {
    const snap = ctx.affection.getSnapshot(interaction.user.id);
    const bar = renderBar(snap.bond);

    const embed = new EmbedBuilder()
      .setTitle('Trạng thái của Pool-chan')
      .setColor(snap.valence >= 18 ? 0xff7eb6 : snap.valence < -18 ? 0x64748b : 0x60a5fa)
      .addFields(
        {
          name: 'Tâm trạng hiện tại',
          value: `**${snap.moodLabel}** (${snap.valence}/100)\n${snap.moodDescription}`,
        },
        {
          name: 'Độ thân thiết (Bond)',
          value: `\`${bar}\` **${snap.bond.toFixed(1)}/100**\nCấp bậc: **${snap.rankViName}** (${snap.rankName})`,
        },
      )
      .setFooter({ text: 'Đ-đừng có nhìn chằm chằm vào chỉ số này nữa, xấu hổ chết đi được!' });

    await interaction.reply({ embeds: [embed] });
  },
};
