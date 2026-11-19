import {
  ApplicationCommandOptionType,
  ChannelType,
  type CommandInteraction,
  type Guild,
  MessageFlags,
  PermissionFlagsBits,
} from "discord.js";
import { Discord, Guard, Slash, SlashGroup, SlashOption } from "discordx";
import { configTable } from "@/db/schema.js";
import { GuildOnly } from "@/guards/GuildOnly.js";
import { db } from "@/main.js";
import { listVoiceChatGenerators } from "@/services/database.js";
import {
  registerVoiceChatGenerator,
  unregisterVoiceChatGenerator,
} from "@/services/voiceChat.js";
import { ConfigStrings } from "@/utils/constants.js";

@Discord()
@Guard(GuildOnly)
@SlashGroup({
  description: "Manage temporary voice chat generators",
  name: "voice-chat",
  defaultMemberPermissions: PermissionFlagsBits.Administrator,
})
@SlashGroup("voice-chat")
export class VoiceChat {
  @Slash({
    name: "list",
    description: "List temporary voice chat generators",
  })
  async list(interaction: CommandInteraction): Promise<void> {
    const generators = await listVoiceChatGenerators();
    const content =
      generators.length > 0
        ? generators
            .map(
              (generator) =>
                `- <#${generator.channelId}> in <#${generator.categoryId}>`,
            )
            .join("\n")
        : "No voice chat generators are configured.";

    await interaction.reply({
      content,
      flags: MessageFlags.Ephemeral,
    });
  }

  @Slash({
    name: "create",
    description: "Create a temporary voice chat generator",
  })
  async create(
    @SlashOption({
      name: "category-id",
      description: "Category ID where temporary channels will be created",
      type: ApplicationCommandOptionType.String,
      required: true,
    })
    categoryId: string,
    interaction: CommandInteraction,
  ): Promise<void> {
    const guild = interaction.guild as Guild;
    const category = await guild.channels.fetch(categoryId.trim());

    if (!category || category.type !== ChannelType.GuildCategory) {
      await interaction.reply({
        content: "That ID does not belong to a category in this server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const generator = await guild.channels.create({
      name: "Voice chat",
      type: ChannelType.GuildVoice,
      parent: category.id,
    });
    const added = await registerVoiceChatGenerator({
      channelId: generator.id,
      categoryId: category.id,
    });

    if (!added) {
      await generator.delete("Duplicate voice chat generator");
      await interaction.reply({
        content: "That voice chat generator is already configured.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.reply({
      content: `Created a voice chat generator <#${generator.id}> in <#${category.id}>.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  @Slash({
    name: "delete",
    description: "Delete a temporary voice chat generator",
  })
  async delete(
    @SlashOption({
      name: "channel-id",
      description: "Voice chat generator channel ID",
      type: ApplicationCommandOptionType.String,
      required: true,
    })
    channelId: string,
    interaction: CommandInteraction,
  ): Promise<void> {
    const removed = await unregisterVoiceChatGenerator(
      interaction.guildId as string,
      channelId.trim(),
    );

    await interaction.reply({
      content: removed
        ? "The voice chat generator was deleted."
        : "No voice chat generator was found with that channel ID.",
      flags: MessageFlags.Ephemeral,
    });
  }

  @Slash({
    name: "config",
    description: "Edit category IDs for temporary voice chats",
  })
  async config(
    @SlashOption({
      name: "base-category",
      description: "Category ID where temporary channels will be created",
      type: ApplicationCommandOptionType.String,
      required: true,
    })
    baseCategoryId: string,
    @SlashOption({
      name: "sized-category",
      description: "Category ID where sized temporary channels will be created",
      type: ApplicationCommandOptionType.String,
      required: true,
    })
    sizedCategoryId: string,
    interaction: CommandInteraction,
  ): Promise<void> {
    await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    const baseCategory = await db
      .insert(configTable)
      .values({
        key: ConfigStrings.Voice.BaseChannelId,
        value: baseCategoryId,
      })
      .returning()
      .get();
    const sizedCategory = await db
      .insert(configTable)
      .values({
        key: ConfigStrings.Voice.SizedChannelId,
        value: sizedCategoryId,
      })
      .returning()
      .get();

    await interaction.editReply({
      content: `Base Category: ${baseCategory.value}\nSized Category: ${sizedCategory.value}`,
    });
  }
}
