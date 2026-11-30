import { type Client, Events, MessageFlags } from 'discord.js';
import type { AffectionManager } from '../../affection/manager.js';
import { logger } from '../../utils/logger.js';
import { APIKEY_MODAL_ID, handleApiKeyModal } from '../commands/apikey.js';
import {
  FORGETME_CANCEL_ID,
  FORGETME_CONFIRM_ID,
  handleForgetMeButton,
} from '../commands/forgetme.js';
import {
  IGNORE_PICKER_CUSTOM_ID,
  handleIgnorePickerInteraction,
} from '../commands/ignore.js';
import { COMMAND_MAP } from '../commands/index.js';
import { TRAIN_MODAL_ID, handleTrainModal } from '../commands/train.js';

export function registerInteractionCreateHandler(
  client: Client,
  deps: { affection: AffectionManager },
): void {
  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isChatInputCommand()) {
        const command = COMMAND_MAP.get(interaction.commandName);
        if (!command) return;
        await command.execute(interaction, { affection: deps.affection });
        return;
      }

      if (interaction.isChannelSelectMenu()) {
        if (interaction.customId === IGNORE_PICKER_CUSTOM_ID) {
          await handleIgnorePickerInteraction(interaction);
        }
        return;
      }

      if (interaction.isButton()) {
        if (
          interaction.customId.startsWith(`${FORGETME_CONFIRM_ID}:`) ||
          interaction.customId.startsWith(`${FORGETME_CANCEL_ID}:`)
        ) {
          await handleForgetMeButton(interaction);
        }
        return;
      }

      if (interaction.isModalSubmit()) {
        if (interaction.customId === APIKEY_MODAL_ID) {
          await handleApiKeyModal(interaction);
        } else if (interaction.customId === TRAIN_MODAL_ID) {
          await handleTrainModal(interaction);
        }
      }
    } catch (err) {
      logger.error({ err, interactionId: interaction.id }, 'Interaction handler error');
      if (interaction.isRepliable()) {
        const msg = 'Ưm... có lỗi xảy ra khi xử lý lệnh này rồi.';
        if (interaction.replied || interaction.deferred) {
          await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
        } else {
          await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
        }
      }
    }
  });
}
