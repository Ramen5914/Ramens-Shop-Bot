import {
  ApplicationCommandOptionType,
  type AutocompleteInteraction,
  ChannelType,
  type CommandInteraction,
  DiscordAPIError,
  type Guild,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
} from "discord.js";
import {
  Discord,
  Guard,
  Slash,
  SlashChoice,
  SlashGroup,
  SlashOption,
} from "discordx";
import { eq } from "drizzle-orm";
import { minecraftModsTable } from "@/db/schema.js";
import { GuildOnly } from "@/guards/GuildOnly.js";
import { logger } from "@/logger.js";
import { db } from "@/main.js";
import { listInstallationRepos } from "@/services/githubApi.js";
import { refreshSingleModMessage } from "@/services/minecraftModsScheduler.js";

@Discord()
@Guard(GuildOnly)
@SlashGroup({
  description: "Create base mod channels info message",
  name: "mod",
  defaultMemberPermissions: PermissionFlagsBits.Administrator,
})
@SlashGroup("mod")
export class Mod {
  @Slash({
    name: "create",
    description:
      "Create category, channels, and info message for a Minecraft mod",
  })
  async createMcMod(
    @SlashOption({
      description: "Repo name",
      name: "repo",
      required: true,
      type: ApplicationCommandOptionType.String,
      autocomplete: async (interaction: AutocompleteInteraction) => {
        const query = interaction.options.getFocused().toLowerCase();

        const repos = await listInstallationRepos(true);

        const choices = repos
          .filter((repo) => repo.toLowerCase().includes(query))
          .slice(0, 25)
          .map((repo) => ({ name: repo, value: repo }));

        await interaction.respond(choices);
      },
    })
    repo: string,
    @SlashOption({
      description: "Role name for channel permissions",
      name: "role-name",
      required: false,
      type: ApplicationCommandOptionType.String,
    })
    roleName: string | undefined,
    interaction: CommandInteraction,
  ): Promise<void> {
    const guild = interaction.guild as Guild;

    interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    if (!roleName) {
      roleName = repo;
    }

    const role = await guild.roles.create({ name: roleName });
    const collaboratorRole = await guild.roles.create({
      name: `${roleName} Collaborator`,
    });
    const updatesRole = await guild.roles.create({
      name: `${roleName} Updates`,
    });

    const category = await guild.channels.create({
      name: roleName,
      type: ChannelType.GuildCategory,
      permissionOverwrites: [
        {
          id: guild.roles.everyone.id,
          deny: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
          ],
        },
        {
          id: role.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.ReadMessageHistory,
          ],
        },
      ],
    });

    const infoChannel = await guild.channels.create({
      name: "info",
      type: ChannelType.GuildText,
      parent: category.id,
    });
    await infoChannel.lockPermissions();

    const announcementsChannel = await guild.channels.create({
      name: "announcements",
      type: ChannelType.GuildAnnouncement,
      parent: category.id,
    });
    await announcementsChannel.lockPermissions();
    await announcementsChannel.permissionOverwrites.edit(collaboratorRole, {
      ViewChannel: true,
      ReadMessageHistory: true,
      SendMessages: true,
    });

    const githubUpdatesChannel = await guild.channels.create({
      name: "github-updates",
      type: ChannelType.GuildText,
      parent: category.id,
    });
    await githubUpdatesChannel.lockPermissions();

    const collaboratorChannel = await guild.channels.create({
      name: "collaborator-chat",
      type: ChannelType.GuildText,
      parent: category.id,
    });
    await collaboratorChannel.lockPermissions();
    await collaboratorChannel.permissionOverwrites.edit(collaboratorRole, {
      ViewChannel: true,
      ReadMessageHistory: true,
      SendMessages: true,
    });

    const chatChannel = await guild.channels.create({
      name: "chat",
      type: ChannelType.GuildText,
      parent: category.id,
    });
    await chatChannel.lockPermissions();
    await chatChannel.permissionOverwrites.edit(role, {
      SendMessages: true,
    });

    const suggestionsChannel = await guild.channels.create({
      name: "suggestions",
      type: ChannelType.GuildForum,
      parent: category.id,
    });
    await suggestionsChannel.lockPermissions();
    await suggestionsChannel.permissionOverwrites.edit(role, {
      SendMessages: true,
      SendMessagesInThreads: true,
    });

    const supportChannel = await guild.channels.create({
      name: "support",
      type: ChannelType.GuildForum,
      parent: category.id,
    });
    await supportChannel.lockPermissions();
    await supportChannel.permissionOverwrites.edit(role, {
      SendMessages: true,
      SendMessagesInThreads: true,
    });

    const orderedChannels = [
      infoChannel,
      announcementsChannel,
      githubUpdatesChannel,
      collaboratorChannel,
      chatChannel,
      suggestionsChannel,
      supportChannel,
    ];

    await guild.channels.setPositions(
      orderedChannels.map((channel, position) => ({
        channel: channel.id,
        position,
      })),
    );

    const mod: typeof minecraftModsTable.$inferInsert = {
      homepageUrlType: "github",
      gitRepo: repo,
      channelCategory: category.id,
      infoChannel: infoChannel.id,
      announcementsChannel: announcementsChannel.id,
      updatesRole: updatesRole.id,
      githubUpdatesChannel: githubUpdatesChannel.id,
      collaboratorChannel: collaboratorChannel.id,
      collaboratorRole: collaboratorRole.id,
      chatChannel: chatChannel.id,
      suggestionsChannel: suggestionsChannel.id,
      supportChannel: supportChannel.id,
      role: role.id,
    };

    try {
      const t = await db.insert(minecraftModsTable).values(mod);

      interaction.editReply({
        content: `\`\`\`json\n${JSON.stringify(t)}\n\`\`\``,
      });
    } catch (error) {
      console.dir(error, { depth: null });

      if (error instanceof Error) {
        logger.error(
          { error, command: "drizzle insert" },
          `Underlying cause: ${error.cause}`,
        );
      }

      throw error;
    }
  }

  @Slash({
    name: "delete",
    description: "Delete category, channels, and roles for a Minecraft mod",
  })
  async deleteMcMod(
    @SlashOption({
      description: "Mod repo name",
      name: "repo",
      required: true,
      type: ApplicationCommandOptionType.String,
      autocomplete: async (interaction: AutocompleteInteraction) => {
        const query = interaction.options.getFocused().toLowerCase();

        const mods = await db
          .select({
            repo: minecraftModsTable.gitRepo,
          })
          .from(minecraftModsTable);

        const choices = mods
          .filter((mod) => mod.repo.toLowerCase().includes(query))
          .slice(0, 25)
          .map((mod) => ({ name: mod.repo, value: mod.repo }));

        await interaction.respond(choices);
      },
    })
    gitRepo: string,
    interaction: CommandInteraction,
  ): Promise<void> {
    await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    const guild = interaction.guild as Guild;

    try {
      const mod = await db
        .select()
        .from(minecraftModsTable)
        .where(eq(minecraftModsTable.gitRepo, gitRepo))
        .get();

      if (!mod) {
        await interaction.editReply({
          content: `No Minecraft mod found for gitRepo: ${gitRepo}`,
        });
        return;
      }

      const reason = `Deleting Minecraft mod: ${mod.gitRepo}`;

      const deleteChannel = async (channelId: string): Promise<void> => {
        try {
          await guild.channels.delete(channelId, reason);
        } catch (error) {
          if (
            error instanceof DiscordAPIError &&
            error.code === RESTJSONErrorCodes.UnknownChannel
          ) {
            return; // Already deleted.
          }

          throw error;
        }
      };

      const deleteRole = async (roleId: string): Promise<void> => {
        try {
          await guild.roles.delete(roleId, reason);
        } catch (error) {
          if (
            error instanceof DiscordAPIError &&
            error.code === RESTJSONErrorCodes.UnknownRole
          ) {
            return; // Already deleted.
          }

          throw error;
        }
      };

      const channelIds = [
        mod.infoChannel,
        mod.announcementsChannel,
        mod.githubUpdatesChannel,
        mod.collaboratorChannel,
        mod.chatChannel,
        mod.suggestionsChannel,
        mod.supportChannel,
      ];

      const roleIds = [mod.role, mod.updatesRole, mod.collaboratorRole];

      // Delete the individually tracked channels.
      for (const channelId of channelIds) {
        await deleteChannel(channelId);
      }

      // Delete the individually tracked roles.
      for (const roleId of roleIds) {
        await deleteRole(roleId);
      }

      // Delete the category after its tracked channels.
      await deleteChannel(mod.channelCategory);

      // Remove the row only after all Discord deletions succeed
      // (or the resources are confirmed to already be gone).
      await db
        .delete(minecraftModsTable)
        .where(eq(minecraftModsTable.id, mod.id));

      await interaction.editReply({
        content: `Deleted channels, roles, category, and database entry for ${mod.gitRepo}.`,
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.error(`Failed to delete Minecraft mod ${gitRepo}:`, error);

      await interaction.editReply({
        content:
          `Cleanup for ${gitRepo} failed. Some resources may already have been deleted. ` +
          "Check the bot logs before retrying.",
        allowedMentions: { parse: [] },
      });
    }
  }

  @Slash({
    name: "edit",
    description: "Edit links, modrinth/cf project IDs and slugs, and color",
  })
  async editMcMod(
    @SlashOption({
      description: "Mod repo name",
      name: "repo",
      required: true,
      type: ApplicationCommandOptionType.String,
      autocomplete: async (interaction: AutocompleteInteraction) => {
        const query = interaction.options.getFocused().toLowerCase();

        const mods = await db
          .select({
            gitRepo: minecraftModsTable.gitRepo,
          })
          .from(minecraftModsTable);

        const choices = mods
          .filter((mod) => mod.gitRepo.toLowerCase().includes(query))
          .slice(0, 25)
          .map((mod) => ({ name: mod.gitRepo, value: mod.gitRepo }));

        await interaction.respond(choices);
      },
    })
    gitRepo: string,
    @SlashChoice(
      { name: "GitHub", value: "github" },
      { name: "CurseForge", value: "curseforge" },
      { name: "Modrinth", value: "modrinth" },
      { name: "Other", value: "other" },
    )
    @SlashOption({
      description: "Homepage Link Type",
      name: "homepage-link-type",
      required: false,
      type: ApplicationCommandOptionType.String,
    })
    homepageUrlType: "github" | "curseforge" | "modrinth" | "other" | undefined,
    @SlashOption({
      description: "Modrinth Slug",
      name: "modrinth-slug",
      required: false,
      type: ApplicationCommandOptionType.String,
    })
    modrinthSlug: string | undefined,
    @SlashOption({
      description: "Curseforge Slug",
      name: "curseforge-slug",
      required: false,
      type: ApplicationCommandOptionType.String,
    })
    curseForgeSlug: string | undefined,
    @SlashOption({
      description: "Modrinth Project ID",
      name: "modrinth-id",
      required: false,
      type: ApplicationCommandOptionType.String,
    })
    modrinthProjectId: string | undefined,
    @SlashOption({
      description: "Curseforge Project ID",
      name: "curseforge-id",
      required: false,
      type: ApplicationCommandOptionType.Integer,
    })
    curseForgeProjectId: number | undefined,
    @SlashOption({
      description: "Wiki Link",
      name: "wiki-url",
      required: false,
      type: ApplicationCommandOptionType.String,
    })
    wikiUrl: string | undefined,
    @SlashOption({
      description: "Issues Link",
      name: "issues-url",
      required: false,
      type: ApplicationCommandOptionType.String,
    })
    issuesUrl: string | undefined,
    @SlashOption({
      description: "Project Board Link",
      name: "project-board-url",
      required: false,
      type: ApplicationCommandOptionType.String,
    })
    projectBoardUrl: string | undefined,
    @SlashOption({
      description: "Other Project Link",
      name: "other-url",
      required: false,
      type: ApplicationCommandOptionType.String,
    })
    otherUrl: string | undefined,
    @SlashOption({
      description: "Maven Link",
      name: "maven-url",
      required: false,
      type: ApplicationCommandOptionType.String,
    })
    mavenUrl: string | undefined,
    @SlashOption({
      description: "Embed color as a decimal integer",
      name: "color",
      required: false,
      type: ApplicationCommandOptionType.Integer,
    })
    color: number | undefined,
    interaction: CommandInteraction,
  ): Promise<void> {
    await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    const mod = await db
      .select()
      .from(minecraftModsTable)
      .where(eq(minecraftModsTable.gitRepo, gitRepo))
      .get();

    if (!mod) {
      await interaction.editReply({
        content: `No mod found with name ${gitRepo}`,
      });

      return;
    }

    const updates = Object.fromEntries(
      Object.entries({
        homepageUrlType,
        modrinthSlug,
        curseForgeSlug,
        modrinthProjectId,
        curseForgeProjectId,
        wikiUrl,
        issuesUrl,
        projectBoardUrl,
        otherUrl,
        mavenUrl,
        color,
      }).filter(([, value]) => value !== undefined),
    );

    if (Object.keys(updates).length > 0) {
      await db
        .update(minecraftModsTable)
        .set(updates)
        .where(eq(minecraftModsTable.id, mod.id));

      Object.assign(mod, updates);
    }

    await refreshSingleModMessage(mod);

    await interaction.editReply({
      content: `\`\`\`json\n${JSON.stringify(mod, null, 2)}\n\`\`\``,
    });
  }

  @Slash({
    name: "update",
    description:
      "Immediately update the mod's info message in it's respective channel",
  })
  async updateMcMod(
    @SlashOption({
      description: "Mod repo name",
      name: "repo",
      required: true,
      type: ApplicationCommandOptionType.String,
      autocomplete: async (interaction: AutocompleteInteraction) => {
        const query = interaction.options.getFocused().toLowerCase();

        const mods = await db
          .select({
            gitRepo: minecraftModsTable.gitRepo,
          })
          .from(minecraftModsTable);

        const choices = mods
          .filter((mod) => mod.gitRepo.toLowerCase().includes(query))
          .slice(0, 25)
          .map((mod) => ({ name: mod.gitRepo, value: mod.gitRepo }));

        await interaction.respond(choices);
      },
    })
    gitRepo: string,
    interaction: CommandInteraction,
  ): Promise<void> {
    await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    const mod = await db
      .select()
      .from(minecraftModsTable)
      .where(eq(minecraftModsTable.gitRepo, gitRepo))
      .get();

    if (!mod) {
      await interaction.editReply({
        content: `No mod found with name ${gitRepo}`,
      });

      return;
    }

    refreshSingleModMessage(mod);

    await interaction.editReply({
      content: `Updated mod info message`,
    });
  }
}
