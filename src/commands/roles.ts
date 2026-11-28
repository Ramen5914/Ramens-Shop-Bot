import assert from "node:assert";
import {
  ApplicationCommandOptionType,
  type AutocompleteInteraction,
  type Channel,
  type CommandInteraction,
  MessageFlags,
  NewsChannel,
  PermissionFlagsBits,
  type Role,
  TextChannel,
} from "discord.js";
import { Discord, Guard, Slash, SlashGroup, SlashOption } from "discordx";
import { and, eq } from "drizzle-orm";
import {
  configTable,
  reactionRolesMessagesTable,
  reactionRolesTable,
} from "@/db/schema.js";
import { GuildOnly } from "@/guards/GuildOnly.js";
import { logger } from "@/logger.js";
import { db } from "@/main.js";
import { ConfigStrings } from "@/utils/constants.js";
import { buildReactionRoleMessage } from "@/utils/reactionRoleMessage.js";
import { syncReactionRoleMessage } from "@/utils/syncReactionRoleMessage.js";

const UNICODE_EMOJI_REGEX = /\p{RGI_Emoji}/gv;
const CUSTOM_EMOJI_REGEX = /^<(a?):(\w{2,32}):(\d{17,20})>$/;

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
        embeds: [buildReactionRoleMessage(title, [], true)],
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

  @Slash({
    name: "new-option",
    description: "Add a new option to an existing reaction role message",
  })
  async addNewReactionRoleOption(
    @SlashOption({
      description: "Reaction role message title",
      name: "reaction-group",
      required: true,
      type: ApplicationCommandOptionType.String,
      autocomplete: async (interaction: AutocompleteInteraction) => {
        const query = interaction.options.getFocused().toLowerCase();

        const messages = await db
          .select({
            title: reactionRolesMessagesTable.name,
          })
          .from(reactionRolesMessagesTable);

        const choices = messages
          .filter((message) => message.title.toLowerCase().includes(query))
          .slice(0, 25)
          .map((message) => ({ name: message.title, value: message.title }));

        await interaction.respond(choices);
      },
    })
    title: string,
    @SlashOption({
      description: "Emoji to use for the reaction",
      name: "emoji",
      required: true,
      type: ApplicationCommandOptionType.String,
    })
    emoji: string,
    @SlashOption({
      description: "Name of option to add",
      name: "name",
      required: false,
      type: ApplicationCommandOptionType.String,
    })
    name: string | undefined,
    @SlashOption({
      description: "Role to assign",
      name: "role",
      required: false,
      type: ApplicationCommandOptionType.Role,
    })
    role: Role | undefined,
    interaction: CommandInteraction,
  ): Promise<void> {
    await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });
    assert(interaction.guild);

    if (!name && !role) {
      await interaction.editReply({
        content: "You must define either 'name' or 'role'",
      });

      return;
    }

    if (name && role) {
      await interaction.editReply({
        content: "You must only define 'name' or 'role', not both",
      });

      return;
    }

    const message = await db
      .select()
      .from(reactionRolesMessagesTable)
      .where(eq(reactionRolesMessagesTable.name, title))
      .get();

    if (!message) {
      await interaction.editReply({
        content: `Reaction role embed with id "${title}" does not exist`,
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

    const trimmedEmoji = emoji.trim();
    const customEmojiMatch = trimmedEmoji.match(CUSTOM_EMOJI_REGEX);

    if (customEmojiMatch) {
      let guildEmojiIds: Set<string>;

      try {
        const guildEmojis = await interaction.guild.emojis.fetch();
        guildEmojiIds = new Set(guildEmojis.keys());
      } catch (error) {
        logger.error(
          { error, command: "guild emoji fetch" },
          "Failed to refresh guild emojis",
        );
        await interaction.editReply({
          content: "Failed to refresh this server's emojis. Please try again.",
        });
        return;
      }

      if (!guildEmojiIds.has(customEmojiMatch[3])) {
        await interaction.editReply({
          content:
            "You cannot use a custom emoji that comes from another server",
        });
        return;
      }
    } else if (!trimmedEmoji.match(UNICODE_EMOJI_REGEX)) {
      await interaction.editReply({
        content: "You must use a public emoji or an emoji from this server",
      });

      return;
    }

    let targetRole: Role | null;

    try {
      if (role) {
        targetRole = await interaction.guild.roles.fetch(role.id);
      } else {
        assert(name);
        targetRole = await interaction.guild.roles.create({
          name,
          reason: `Reaction role created by ${interaction.user.tag}`,
        });
      }
    } catch (error) {
      logger.error(
        { error, command: "role create/fetch" },
        "Failed to create or fetch role",
      );
      await interaction.editReply({
        content:
          "Failed to create or fetch the role. Check that I have the Manage Roles permission and that my role is above the target role.",
      });
      return;
    }

    if (!targetRole) {
      await interaction.editReply({ content: "Role not found in this server" });
      return;
    }

    await db.insert(reactionRolesTable).values({
      roleId: targetRole.id,
      emoji: customEmojiMatch ? customEmojiMatch[3] : trimmedEmoji,
      messageId: message.id,
    });

    if (!channel.isTextBased()) {
      await interaction.editReply({
        content: "Channel is not a text based channel",
      });
      return;
    }

    try {
      const { failed } = await syncReactionRoleMessage(
        interaction.guild,
        channel,
        message.id,
        title,
        message.alphabetical,
      );

      await interaction.editReply({
        content: failed.length
          ? `Updated "${title}", but failed to react with: ${failed.join(", ")}`
          : `Updated reaction role message for ${title}`,
      });
    } catch (error) {
      logger.error(
        { error, command: "new-option sync" },
        "Failed to sync message",
      );
      await interaction.editReply({
        content:
          "The option was saved, but updating the message failed. Check my Manage Messages, Add Reactions and Read Message History permissions, then run /roles reaction refresh.",
      });
    }

    await interaction.editReply({
      content: `Updated reaction role message for ${title}`,
    });
  }

  @Slash({
    name: "remove-option",
    description: "Remove an option from a reaction role message",
  })
  async removeReactionRoleOption(
    @SlashOption({
      description: "Reaction role message title",
      name: "reaction-group",
      required: true,
      type: ApplicationCommandOptionType.String,
      autocomplete: async (interaction: AutocompleteInteraction) => {
        const query = interaction.options.getFocused().toLowerCase();

        const messages = await db
          .select({ title: reactionRolesMessagesTable.name })
          .from(reactionRolesMessagesTable);

        await interaction.respond(
          messages
            .filter((message) => message.title.toLowerCase().includes(query))
            .slice(0, 25)
            .map((message) => ({ name: message.title, value: message.title })),
        );
      },
    })
    title: string,
    @SlashOption({
      description: "Role assigned by the option to remove",
      name: "role",
      required: true,
      type: ApplicationCommandOptionType.Role,
    })
    role: Role,
    interaction: CommandInteraction,
  ): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    assert(interaction.guild);

    const message = await db
      .select()
      .from(reactionRolesMessagesTable)
      .where(eq(reactionRolesMessagesTable.name, title))
      .get();

    if (!message) {
      await interaction.editReply({
        content: `Reaction role message "${title}" does not exist`,
      });
      return;
    }

    const option = await db
      .select()
      .from(reactionRolesTable)
      .where(
        and(
          eq(reactionRolesTable.messageId, message.id),
          eq(reactionRolesTable.roleId, role.id),
        ),
      )
      .get();

    if (!option) {
      await interaction.editReply({
        content: `${role} is not an option in "${title}"`,
      });
      return;
    }

    const config = await db
      .select()
      .from(configTable)
      .where(eq(configTable.key, ConfigStrings.Roles.RolesChannelId))
      .get();

    if (!config?.value) {
      await interaction.editReply({
        content: "Reaction roles channel is not set",
      });
      return;
    }

    const channel = await interaction.guild.channels.fetch(config.value);

    if (!channel?.isTextBased()) {
      await interaction.editReply({
        content: "Reaction roles channel is missing or not text based",
      });
      return;
    }

    await db
      .delete(reactionRolesTable)
      .where(eq(reactionRolesTable.id, option.id));

    try {
      const { failed } = await syncReactionRoleMessage(
        interaction.guild,
        channel,
        message.id,
        title,
        message.alphabetical,
      );

      await interaction.editReply({
        content: failed.length
          ? `Removed ${role} from "${title}", but failed to react with: ${failed.join(", ")}`
          : `Removed ${role} from "${title}"`,
      });
    } catch (error) {
      logger.error(
        { error, command: "remove-option sync" },
        "Failed to sync message after removing an option",
      );
      await interaction.editReply({
        content: `Removed ${role} from "${title}", but updating the message failed. Run /roles reaction refresh to sync it.`,
      });
    }
  }

  @Slash({
    name: "remove-message",
    description: "Remove an entire reaction role message",
  })
  async removeReactionRoleMessage(
    @SlashOption({
      description: "Reaction role message title",
      name: "reaction-group",
      required: true,
      type: ApplicationCommandOptionType.String,
      autocomplete: async (interaction: AutocompleteInteraction) => {
        const query = interaction.options.getFocused().toLowerCase();

        const messages = await db
          .select({ title: reactionRolesMessagesTable.name })
          .from(reactionRolesMessagesTable);

        await interaction.respond(
          messages
            .filter((message) => message.title.toLowerCase().includes(query))
            .slice(0, 25)
            .map((message) => ({ name: message.title, value: message.title })),
        );
      },
    })
    title: string,
    interaction: CommandInteraction,
  ): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    assert(interaction.guild);

    const message = await db
      .select()
      .from(reactionRolesMessagesTable)
      .where(eq(reactionRolesMessagesTable.name, title))
      .get();

    if (!message) {
      await interaction.editReply({
        content: `Reaction role message "${title}" does not exist`,
      });
      return;
    }

    const config = await db
      .select()
      .from(configTable)
      .where(eq(configTable.key, ConfigStrings.Roles.RolesChannelId))
      .get();

    if (!config?.value) {
      await interaction.editReply({
        content: "Reaction roles channel is not set",
      });
      return;
    }

    const channel = await interaction.guild.channels.fetch(config.value);

    if (!channel?.isTextBased()) {
      await interaction.editReply({
        content: "Reaction roles channel is missing or not text based",
      });
      return;
    }

    try {
      const discordMessage = await channel.messages.fetch(message.id);
      await discordMessage.delete();
    } catch (error) {
      if (
        typeof error !== "object" ||
        error === null ||
        !("code" in error) ||
        error.code !== 10008
      ) {
        logger.error(
          { error, command: "remove-message delete" },
          "Failed to delete reaction role message",
        );
        await interaction.editReply({
          content: "Failed to delete the reaction role message from Discord",
        });
        return;
      }
    }

    try {
      await db
        .delete(reactionRolesTable)
        .where(eq(reactionRolesTable.messageId, message.id));
      await db
        .delete(reactionRolesMessagesTable)
        .where(eq(reactionRolesMessagesTable.id, message.id));
    } catch (error) {
      logger.error(
        { error, command: "remove-message database cleanup" },
        "Failed to remove reaction role message from the database",
      );
      await interaction.editReply({
        content:
          "The Discord message was deleted, but removing its database records failed.",
      });
      return;
    }

    await interaction.editReply({
      content: `Removed reaction role message "${title}"`,
    });
  }

  @Slash({
    name: "refresh",
    description:
      "Clear and re-add reactions using the message's sorting setting",
  })
  async refreshReactions(
    @SlashOption({
      description: "Reaction role message title",
      name: "reaction-group",
      required: true,
      type: ApplicationCommandOptionType.String,
      autocomplete: async (interaction: AutocompleteInteraction) => {
        const query = interaction.options.getFocused().toLowerCase();

        const messages = await db
          .select({ title: reactionRolesMessagesTable.name })
          .from(reactionRolesMessagesTable);

        const choices = messages
          .filter((m) => m.title.toLowerCase().includes(query))
          .slice(0, 25)
          .map((m) => ({ name: m.title, value: m.title }));

        await interaction.respond(choices);
      },
    })
    title: string,
    interaction: CommandInteraction,
  ): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    assert(interaction.guild);

    const message = await db
      .select()
      .from(reactionRolesMessagesTable)
      .where(eq(reactionRolesMessagesTable.name, title))
      .get();

    if (!message) {
      await interaction.editReply({
        content: `Reaction role embed "${title}" does not exist`,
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

    const channel = await interaction.guild.channels.fetch(row.value);

    if (!channel?.isTextBased()) {
      await interaction.editReply({
        content: "Reaction roles channel is missing or not text based",
      });
      return;
    }

    try {
      const { failed } = await syncReactionRoleMessage(
        interaction.guild,
        channel,
        message.id,
        title,
        message.alphabetical,
      );

      await interaction.editReply({
        content: failed.length
          ? `Refreshed "${title}", but failed to react with: ${failed.join(", ")}`
          : `Refreshed reactions for "${title}"`,
      });
    } catch (error) {
      logger.error(
        { error, command: "refresh" },
        "Failed to refresh reactions",
      );
      await interaction.editReply({
        content:
          "Failed to refresh reactions. Check that I have Manage Messages, Add Reactions and Read Message History permissions.",
      });
    }
  }
}
