import {
  ApplicationCommandOptionType,
  type AutocompleteInteraction,
  ChannelType,
  type CommandInteraction,
  type GuildTextBasedChannel,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  type ModalSubmitInteraction,
  PermissionFlagsBits,
  type Role,
  type Snowflake,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import {
  Discord,
  Guard,
  ModalComponent,
  Slash,
  SlashGroup,
  SlashOption,
} from "discordx";
import { GuildOnly } from "@/guards/GuildOnly.js";
import { logger } from "@/logger.js";
import { listTrackedStreamers } from "@/services/database.js";
import { twitchApi } from "@/services/twitchApi.js";
import {
  addTwitchNotification,
  getConfiguredNotificationChannel,
  removeTwitchNotification,
  setNotificationChannel,
  updateTwitchNotification,
} from "@/services/twitchNotifications.js";
import { buildTwitchLiveMessage } from "@/utils/twitchMessage.js";

const addModalId = "twitch-add-modal";
const editModalId = "twitch-edit-modal";

@Discord()
@Guard(GuildOnly)
@SlashGroup({
  description: "Manage Twitch streamer notifications",
  name: "twitch",
  defaultMemberPermissions: PermissionFlagsBits.Administrator,
})
@SlashGroup("twitch")
export class Twitch {
  @Slash({
    name: "list",
    description: "List tracked Twitch streamers",
  })
  async list(interaction: CommandInteraction): Promise<void> {
    try {
      const notifications = await listTrackedStreamers();
      const content =
        notifications.length > 0
          ? `Tracked Twitch streamers:\n${notifications
              .map(
                (notification) =>
                  `- **${notification.displayName}**${
                    notification.message ? ` — ${notification.message}` : ""
                  }`,
              )
              .join("\n")}`
          : "No Twitch streamers are currently tracked.";

      await interaction.reply({ content, flags: MessageFlags.Ephemeral });
    } catch (error) {
      logger.error(
        { error, command: "twitch list" },
        "Failed to list Twitch notifications",
      );
      await interaction.reply({
        content: "Couldn't load the tracked streamers.",
        flags: MessageFlags.Ephemeral,
      });
    }
  }

  @Slash({
    name: "channel",
    description: "Set the global Twitch notification channel",
  })
  async channel(
    @SlashOption({
      name: "channel",
      description: "Where all Twitch live notifications should be sent",
      type: ApplicationCommandOptionType.Channel,
      channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement],
      required: true,
    })
    destination: GuildTextBasedChannel,
    interaction: CommandInteraction,
  ): Promise<void> {
    const channel = await interaction.client.channels.fetch(destination.id);

    if (
      !channel ||
      (channel.type !== ChannelType.GuildText &&
        channel.type !== ChannelType.GuildAnnouncement) ||
      channel.guildId !== interaction.guildId
    ) {
      await interaction.reply({
        content: "Choose a text or announcement channel in this server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    try {
      await setNotificationChannel(channel.id);
      await interaction.reply({
        content: `All Twitch notifications will be sent to <#${channel.id}>.`,
        flags: MessageFlags.Ephemeral,
      });
    } catch (error) {
      logger.error(
        { error, command: "twitch channel" },
        "Failed to set Twitch notification channel",
      );
      await interaction.reply({
        content: "Couldn't save the notification channel.",
        flags: MessageFlags.Ephemeral,
      });
    }
  }

  @Slash({
    name: "add",
    description: "Add a Twitch streamer notification",
  })
  async add(
    @SlashOption({
      name: "role",
      description: "Optional role to mention when the streamer goes live",
      type: ApplicationCommandOptionType.Role,
      required: false,
    })
    role: Role | undefined,
    interaction: CommandInteraction,
  ): Promise<void> {
    const modal = new ModalBuilder()
      .setCustomId(`${addModalId}:${role?.id ?? "none"}`)
      .setTitle("Add Twitch notification")
      .addLabelComponents(
        new LabelBuilder()
          .setLabel("Twitch streamer username")
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId("streamer")
              .setPlaceholder("ramen5914")
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setMaxLength(25),
          ),
        new LabelBuilder()
          .setLabel("Notification message")
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId("message")
              .setPlaceholder("A streamer you follow is live!")
              .setStyle(TextInputStyle.Paragraph)
              .setRequired(false)
              .setMaxLength(2000),
          ),
      );

    await interaction.showModal(modal);
  }

  @ModalComponent({ id: new RegExp(`^${addModalId}:.+$`) })
  async submitAdd(interaction: ModalSubmitInteraction): Promise<void> {
    const login = interaction.fields
      .getTextInputValue("streamer")
      .trim()
      .toLowerCase();
    const message = interaction.fields.getTextInputValue("message").trim();
    const roleId = interaction.customId.split(":")[1];
    const selectedRoleId: Snowflake | null = roleId === "none" ? null : roleId;

    if (!/^[a-z0-9_]{1,25}$/.test(login)) {
      await interaction.reply({
        content: "Enter a Twitch username, not a full URL.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const user = await twitchApi.users.getUserByName(login);
      if (!user) {
        await interaction.editReply(`Twitch user "${login}" was not found.`);
        return;
      }
      if (
        selectedRoleId &&
        !(await interaction.guild?.roles.fetch(selectedRoleId))
      ) {
        await interaction.editReply("The selected Discord role was not found.");
        return;
      }

      const added = await addTwitchNotification({
        displayName: user.displayName,
        message,
        roleId: selectedRoleId,
      });
      await interaction.editReply(
        added
          ? `Notifications for **${user.displayName}** were added.`
          : `Notifications for **${user.displayName}** are already configured.`,
      );
    } catch (error) {
      logger.error(
        { error, command: "twitch add" },
        "Failed to add Twitch notification",
      );
      await interaction.editReply(
        "Couldn't save that notification. Check the bot logs for details.",
      );
    }
  }

  @Slash({
    name: "remove",
    description: "Remove a tracked Twitch streamer",
  })
  async remove(
    @SlashOption({
      name: "streamer",
      description: "Tracked Twitch streamer to remove",
      type: ApplicationCommandOptionType.String,
      required: true,
      autocomplete: streamerAutocomplete,
    })
    streamer: string,
    interaction: CommandInteraction,
  ): Promise<void> {
    try {
      const removed = await removeTwitchNotification(streamer);
      await interaction.reply({
        content: removed
          ? `Stopped tracking **${streamer}**.`
          : `**${streamer}** is not currently tracked.`,
        flags: MessageFlags.Ephemeral,
      });
    } catch (error) {
      logger.error(
        { error, command: "twitch remove" },
        "Failed to remove Twitch notification",
      );
      await interaction.reply({
        content: "Couldn't remove that streamer.",
        flags: MessageFlags.Ephemeral,
      });
    }
  }

  @Slash({
    name: "edit",
    description: "Edit a Twitch stream start message",
  })
  async edit(
    @SlashOption({
      name: "streamer",
      description: "Tracked Twitch streamer",
      type: ApplicationCommandOptionType.String,
      required: true,
      autocomplete: streamerAutocomplete,
    })
    streamer: string,
    @SlashOption({
      name: "role",
      description: "Optional replacement role to mention when live",
      type: ApplicationCommandOptionType.Role,
      required: false,
    })
    role: Role | undefined,
    interaction: CommandInteraction,
  ): Promise<void> {
    const login = streamer.trim().toLowerCase();
    const tracked = (await listTrackedStreamers()).find(
      (notification) => notification.displayName.toLowerCase() === login,
    );

    if (!tracked) {
      await interaction.reply({
        content: "Choose a streamer from the tracked streamer suggestions.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId(
        `${editModalId}:${login}:${role?.id ?? tracked.roleId ?? "none"}`,
      )
      .setTitle(`Edit ${login} message`)
      .addLabelComponents(
        new LabelBuilder()
          .setLabel("Stream start message")
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId("message")
              .setStyle(TextInputStyle.Paragraph)
              .setRequired(false)
              .setMaxLength(2000)
              .setValue(tracked.message),
          ),
      );

    await interaction.showModal(modal);
  }

  @ModalComponent({ id: /^twitch-edit-modal:.+$/ })
  async submitEdit(interaction: ModalSubmitInteraction): Promise<void> {
    const [, login, selectedRole] = interaction.customId.split(":");
    const message = interaction.fields.getTextInputValue("message").trim();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const roleId = selectedRole === "none" ? null : selectedRole;
      if (roleId && !(await interaction.guild?.roles.fetch(roleId))) {
        await interaction.editReply("The selected Discord role was not found.");
        return;
      }

      const updated = await updateTwitchNotification(login, message, roleId);
      await interaction.editReply(
        updated
          ? `Updated the stream start message for **${login}**.`
          : `**${login}** is no longer tracked.`,
      );
    } catch (error) {
      logger.error(
        { error, command: "twitch edit" },
        "Failed to update Twitch notification",
      );
      await interaction.editReply(
        "Couldn't update that notification. Check the bot logs for details.",
      );
    }
  }

  @Slash({
    name: "test",
    description: "Send a test Twitch live notification",
  })
  async test(
    @SlashOption({
      name: "streamer",
      description: "Tracked Twitch streamer username",
      type: ApplicationCommandOptionType.String,
      required: true,
      autocomplete: streamerAutocomplete,
    })
    streamer: string,
    interaction: CommandInteraction,
  ): Promise<void> {
    const login = streamer.trim().toLowerCase();
    const trackedStreamer = (await listTrackedStreamers()).find(
      (tracked) => tracked.displayName.toLowerCase() === login,
    );

    if (!trackedStreamer) {
      await interaction.reply({
        content: "Choose a streamer from the tracked streamer suggestions.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const user = await twitchApi.users.getUserByName(login);
      if (!user) {
        await interaction.editReply(`Twitch user "${login}" was not found.`);
        return;
      }

      const stream = await twitchApi.streams.getStreamByUserName(login);
      const imageUrl = stream
        ? stream.getThumbnailUrl(1280, 720)
        : user.profilePictureUrl;
      const channelId = await getConfiguredNotificationChannel();
      if (!channelId) {
        await interaction.editReply(
          "Configure a global channel first with /twitch channel.",
        );
        return;
      }

      const channel = await interaction.client.channels.fetch(channelId);
      if (
        !channel ||
        (channel.type !== ChannelType.GuildText &&
          channel.type !== ChannelType.GuildAnnouncement) ||
        channel.guildId !== interaction.guildId
      ) {
        await interaction.editReply(
          "The configured Twitch channel must be a text or announcement channel in this server.",
        );
        return;
      }

      await channel.send(
        buildTwitchLiveMessage({
          login,
          displayName: user.displayName,
          message: trackedStreamer.message,
          roleId: trackedStreamer.roleId,
          title: "Test stream - checking my Twitch notification!",
          gameName: "Just Chatting",
          imageUrl,
        }),
      );
      await interaction.editReply(
        `Test notification sent to <#${channel.id}>.`,
      );
    } catch (error) {
      logger.error(
        { error, command: "twitch test" },
        "Failed to send Twitch test notification",
      );
      await interaction.editReply(
        "Couldn't send the test. Check that I have View Channel, " +
          "Send Messages, and Embed Links permissions in that channel.",
      );
    }
  }
}

async function streamerAutocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  const query =
    interaction.options.getString("streamer")?.trim().toLowerCase() ?? "";
  const streamers = await listTrackedStreamers();

  await interaction.respond(
    streamers
      .filter((streamer) => streamer.displayName.toLowerCase().includes(query))
      .slice(0, 25)
      .map((streamer) => ({
        name: streamer.displayName,
        value: streamer.displayName,
      })),
  );
}
