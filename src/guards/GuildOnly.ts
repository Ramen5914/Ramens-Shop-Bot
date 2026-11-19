import { type BaseInteraction, MessageFlags } from "discord.js";
import type { GuardFunction } from "discordx";

export const GuildOnly: GuardFunction<BaseInteraction> = async (
  interaction,
  _client,
  next,
) => {
  if (!interaction.inGuild()) {
    if (interaction.isRepliable()) {
      await interaction.reply({
        content: "Try this command in a server instead.",
        flags: MessageFlags.Ephemeral,
      });
    }
    return;
  }

  await next();
};
