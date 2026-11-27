import type { Guild, TextBasedChannel } from "discord.js";
import { eq } from "drizzle-orm";
import { reactionRolesTable } from "@/db/schema.js";
import { logger } from "@/logger.js";
import { db } from "@/main.js";
import {
  buildReactionRoleMessage,
  sortReactionRoleOptions,
} from "@/utils/reactionRoleMessage.js";

export async function syncReactionRoleMessage(
  guild: Guild,
  channel: TextBasedChannel,
  messageId: string,
  title: string,
  alphabetical: boolean,
): Promise<{ failed: string[] }> {
  const discordMessage = await channel.messages.fetch(messageId);

  const roleList = await db
    .select({
      roleId: reactionRolesTable.roleId,
      emoji: reactionRolesTable.emoji,
      index: reactionRolesTable.index,
    })
    .from(reactionRolesTable)
    .where(eq(reactionRolesTable.messageId, messageId));

  const guildRoles = await guild.roles.fetch();

  const sorted = sortReactionRoleOptions(
    roleList.map(({ roleId, emoji, index }) => ({
      roleId,
      emojiId: emoji.trim(),
      roleName: guildRoles.get(roleId)?.name ?? "Unknown role",
      index,
    })),
    alphabetical,
  );

  await discordMessage.edit({
    embeds: [buildReactionRoleMessage(title, sorted, alphabetical)],
  });

  await discordMessage.reactions.removeAll();

  const failed: string[] = [];
  for (const { emojiId, roleName } of sorted) {
    try {
      await discordMessage.react(emojiId);
    } catch (error) {
      logger.error({ error, emojiId }, "Failed to react");
      failed.push(`${emojiId} (${roleName})`);
    }
  }

  return { failed };
}
