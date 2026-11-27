import type {
  MessageReaction,
  PartialMessageReaction,
  PartialUser,
  User,
} from "discord.js";
import { type ArgsOf, Discord, On, Reaction } from "discordx";
import { eq } from "drizzle-orm";
import {
  configTable,
  reactionRolesMessagesTable,
  reactionRolesTable,
} from "@/db/schema.js";
import { db } from "@/main.js";
import { ConfigStrings } from "@/utils/constants.js";

@Discord()
export class Reactions {
  @On({ event: "messageReactionAdd" })
  async onReactionAdd([
    reaction,
    user,
  ]: ArgsOf<"messageReactionAdd">): Promise<void> {
    const roleChannelDb = await db
      .select()
      .from(configTable)
      .where(eq(configTable.key, ConfigStrings.Roles.RolesChannelId))
      .get();

    if (roleChannelDb) {
      if (roleChannelDb.value === reaction.message.channelId) {
        await handleReactionRoleAdd(reaction, user);
      }
    }
  }

  @On({ event: "messageReactionRemove" })
  async onReactionRemove([
    reaction,
    user,
  ]: ArgsOf<"messageReactionRemove">): Promise<void> {
    const configRow = await db
      .select()
      .from(configTable)
      .where(eq(configTable.key, ConfigStrings.Roles.RolesChannelId))
      .get();

    if (configRow) {
      if (configRow.value === reaction.message.channelId) {
        await handleReactionRoleRemove(reaction, user);
      }
    }
  }

  @Reaction({ emoji: "pushpin", remove: true })
  async pin(reaction: MessageReaction): Promise<void> {
    await reaction.message.pin();
    await reaction.message.reactions.removeAll();
  }
}

async function handleReactionRoleAdd(
  reaction: MessageReaction | PartialMessageReaction,
  user: User | PartialUser,
) {
  if (user.bot) return;
  if (reaction.partial) reaction = await reaction.fetch();

  const message = await db
    .select()
    .from(reactionRolesMessagesTable)
    .where(eq(reactionRolesMessagesTable.id, reaction.message.id))
    .get();

  if (!message) {
    reaction.users.remove(user.id);
    return;
  }

  const roles = await db
    .select()
    .from(reactionRolesTable)
    .where(eq(reactionRolesTable.messageId, reaction.message.id));

  const key = reaction.emoji.id ?? reaction.emoji.name;
  const match = roles.find((r) => r.emoji === key);

  if (!match) {
    await reaction.users.remove(user.id);
    return;
  }

  const member = await reaction.message.guild?.members.fetch(user.id);
  await member?.roles.add(match.roleId);
}

async function handleReactionRoleRemove(
  reaction: MessageReaction | PartialMessageReaction,
  user: User | PartialUser,
) {
  if (user.bot) return;
  if (reaction.partial) reaction = await reaction.fetch();

  const message = await db
    .select()
    .from(reactionRolesMessagesTable)
    .where(eq(reactionRolesMessagesTable.id, reaction.message.id))
    .get();

  if (!message) return;

  const roles = await db
    .select()
    .from(reactionRolesTable)
    .where(eq(reactionRolesTable.messageId, reaction.message.id));

  const key = reaction.emoji.id ?? reaction.emoji.name;
  const match = roles.find((r) => r.emoji === key);

  if (!match) return;

  const member = await reaction.message.guild?.members.fetch(user.id);
  await member?.roles.remove(match.roleId);
}
