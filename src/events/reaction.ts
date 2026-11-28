import type {
  MessageReaction,
  PartialMessageReaction,
  PartialUser,
  User,
} from "discord.js";
import { type ArgsOf, Discord, On, Reaction } from "discordx";
import { and, eq } from "drizzle-orm";
import {
  configTable,
  reactionRolesMessagesTable,
  reactionRolesTable,
} from "@/db/schema.js";
import { db } from "@/main.js";
import { ConfigStrings } from "@/utils/constants.js";

const reactionRoleAddQueues = new Map<string, Promise<void>>();
const latestReactionRoleChoices = new Map<string, number>();
let reactionRoleChoiceSequence = 0;

@Discord()
export class Reactions {
  @On({ event: "messageReactionAdd" })
  async onReactionAdd([
    reaction,
    user,
  ]: ArgsOf<"messageReactionAdd">): Promise<void> {
    await enqueueReactionRoleAdd(reaction, user);
  }

  @On({ event: "messageReactionRemove" })
  async onReactionRemove([
    reaction,
    user,
  ]: ArgsOf<"messageReactionRemove">): Promise<void> {
    await handleReactionRoleRemove(reaction, user);
  }

  @Reaction({ emoji: "pushpin", remove: true })
  async pin(reaction: MessageReaction): Promise<void> {
    await reaction.message.pin();
  }
}

async function enqueueReactionRoleAdd(
  reaction: MessageReaction | PartialMessageReaction,
  user: User | PartialUser,
): Promise<void> {
  if (user.bot) return;

  const queueKey = `${reaction.message.id}:${user.id}`;
  const sequence = ++reactionRoleChoiceSequence;
  latestReactionRoleChoices.set(queueKey, sequence);

  const previous = reactionRoleAddQueues.get(queueKey) ?? Promise.resolve();
  const process = () =>
    handleReactionRoleAdd(
      reaction,
      user,
      () => latestReactionRoleChoices.get(queueKey) === sequence,
    );
  const queued = previous.then(process, process);
  reactionRoleAddQueues.set(queueKey, queued);

  const cleanup = () => {
    if (reactionRoleAddQueues.get(queueKey) === queued) {
      reactionRoleAddQueues.delete(queueKey);
      latestReactionRoleChoices.delete(queueKey);
    }
  };

  void queued.then(cleanup, cleanup);
  await queued;
}

async function handleReactionRoleAdd(
  reaction: MessageReaction | PartialMessageReaction,
  user: User | PartialUser,
  isLatestChoice: () => boolean,
) {
  if (user.bot) return;
  if (reaction.partial) reaction = await reaction.fetch();

  const rows = await getReactionRoleRows(
    reaction.message.id,
    reaction.message.channelId,
  );

  if (rows.length === 0) {
    await reaction.users.remove(user.id);
    return;
  }

  const roles = rows.flatMap((row) =>
    row.reactionRoleId === null || row.roleId === null || row.emoji === null
      ? []
      : [{ id: row.reactionRoleId, roleId: row.roleId, emoji: row.emoji }],
  );

  const key = reaction.emoji.id ?? reaction.emoji.name;
  const match = roles.find((r) => r.emoji === key);

  if (!match) {
    await reaction.users.remove(user.id);
    return;
  }

  if (!isLatestChoice()) return;

  const member = await getReactionRoleMember(reaction, user.id);
  if (!isLatestChoice()) return;

  if (!rows[0].allowMultipleChoices) {
    const otherRoleIds = roles
      .filter((role) => role.id !== match.id)
      .map((role) => role.roleId);

    if (member && otherRoleIds.length > 0) {
      await member.roles.remove(otherRoleIds);
    }

    for (const otherReaction of reaction.message.reactions.cache.values()) {
      if (!isLatestChoice()) return;

      if ((otherReaction.emoji.id ?? otherReaction.emoji.name) !== key) {
        await otherReaction.users.remove(user.id);
      }
    }
  }

  if (!isLatestChoice()) return;
  await member?.roles.add(match.roleId);
}

async function handleReactionRoleRemove(
  reaction: MessageReaction | PartialMessageReaction,
  user: User | PartialUser,
) {
  if (user.bot) return;
  if (reaction.partial) reaction = await reaction.fetch();

  const rows = await getReactionRoleRows(
    reaction.message.id,
    reaction.message.channelId,
  );

  const roles = rows.flatMap((row) =>
    row.reactionRoleId === null || row.roleId === null || row.emoji === null
      ? []
      : [{ roleId: row.roleId, emoji: row.emoji }],
  );

  const key = reaction.emoji.id ?? reaction.emoji.name;
  const match = roles.find((r) => r.emoji === key);

  if (!match) return;

  const member = await getReactionRoleMember(reaction, user.id);
  await member?.roles.remove(match.roleId);
}

function getReactionRoleRows(messageId: string, channelId: string) {
  return db
    .select({
      allowMultipleChoices: reactionRolesMessagesTable.allowMultipleChoices,
      reactionRoleId: reactionRolesTable.id,
      roleId: reactionRolesTable.roleId,
      emoji: reactionRolesTable.emoji,
    })
    .from(reactionRolesMessagesTable)
    .innerJoin(
      configTable,
      and(
        eq(configTable.key, ConfigStrings.Roles.RolesChannelId),
        eq(configTable.value, channelId),
      ),
    )
    .leftJoin(
      reactionRolesTable,
      eq(reactionRolesTable.messageId, reactionRolesMessagesTable.id),
    )
    .where(eq(reactionRolesMessagesTable.id, messageId));
}

async function getReactionRoleMember(
  reaction: MessageReaction | PartialMessageReaction,
  userId: string,
) {
  const guild = reaction.message.guild;
  if (!guild) return undefined;

  return guild.members.cache.get(userId) ?? guild.members.fetch(userId);
}
