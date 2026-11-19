import {
  ApplicationCommandOptionType,
  type Channel,
  type CommandInteraction,
  MessageFlags,
  NewsChannel,
  PermissionFlagsBits,
  TextChannel,
} from "discord.js";
import { Discord, Guard, Slash, SlashGroup, SlashOption } from "discordx";
import { eq } from "drizzle-orm";
import { configTable, reactionRolesMessagesTable } from "@/db/schema.js";
import { GuildOnly } from "@/guards/GuildOnly.js";
import { logger } from "@/logger.js";
import { db } from "@/main.js";
import { ConfigStrings } from "@/utils/constants.js";
import { buildReactionRoleMessage } from "@/utils/reactionRoleMessage.js";

@Discord()
@Guard(GuildOnly)
@SlashGroup({
  name: "roles",
  description: "Manage roles",
  defaultMemberPermissions: PermissionFlagsBits.Administrator,
})
@SlashGroup("roles")
export class Roles {}

@Discord()
@Guard(GuildOnly)
@SlashGroup({
  name: "reaction",
  description: "Manage reaction roles",
  root: "roles",
})
@SlashGroup("reaction", "roles")
export class ReactionRoles {
  @Slash({
    name: "set-channel",
    description: "Set the channel for reaction role messages",
  })
  async setRoleChannel(
    @SlashOption({
      description: "Channel name",
      name: "channel",
      required: true,
      type: ApplicationCommandOptionType.Channel,
    })
    channel: Channel,
    interaction: CommandInteraction,
  ) {
    await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    const value: typeof configTable.$inferInsert = {
      key: ConfigStrings.Roles.RolesChannelId,
      value: channel.id,
    };

    try {
      await db
        .insert(configTable)
        .values(value)
        .onConflictDoUpdate({
          target: configTable.key,
          set: { value: channel.id },
        });

      await interaction.editReply({
        content: `Set reaction roles channel to ${channel}`,
      });
    } catch (error) {
      if (error instanceof Error) {
        logger.error(
          { error, command: "drizzle insert" },
          `Underlying cause: ${error.cause}`,
        );
      }

      await interaction.editReply("Failed to change config value");
    }
  }

  @Slash({
    name: "new-category",
    description: "Create a new blank message in the reaction roles channel",
  })
  async createReactionRoleMessage(
    @SlashOption({
      description: "Embed title",
      name: "title",
      required: true,
      type: ApplicationCommandOptionType.String,
    })
    title: string,
    interaction: CommandInteraction,
  ): Promise<void> {
    await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    const exists = await db
      .select()
      .from(reactionRolesMessagesTable)
      .where(eq(reactionRolesMessagesTable.name, title))
      .get();

    // Hello

    if (exists) {
      await interaction.editReply({
        content: `Reaction role embed with title "${title}" already exists.`,
      });

      return;
    }

    const row = await db
      .select()
      .from(configTable)
      .where(eq(configTable.key, ConfigStrings.Roles.RolesChannelId))
      .get();

    if (!row?.value) {
      await interaction.editReply({
        content: "Reaction roles channel is not set",
      });

      return;
    }

    const channel = await interaction.guild?.channels.fetch(row.value);

    if (!channel) {
      await interaction.editReply({
        content: "Channel id not found in guild",
      });

      return;
    }

    if (channel instanceof TextChannel || channel instanceof NewsChannel) {
      const message = await channel.send({
        embeds: [await buildReactionRoleMessage(title, [])],
      });

      const val: typeof reactionRolesMessagesTable.$inferInsert = {
        id: message.id,
        name: title,
      };

      await db.insert(reactionRolesMessagesTable).values(val);

      await interaction.editReply({ content: "Embed sent." });
    } else {
      await interaction.editReply({
        content: "Channel is not the correct type.",
      });
    }
  }
}
