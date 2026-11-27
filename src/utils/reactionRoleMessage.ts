import { EmbedBuilder, formatEmoji } from "@discordjs/builders";

const SNOWFLAKE_REGEX = /^\d{17,20}$/;

export type ReactionRoleOption = {
  roleName: string;
  roleId: string;
  emojiId: string;
  index: number;
};

function renderEmoji(emoji: string): string {
  return SNOWFLAKE_REGEX.test(emoji) ? formatEmoji(emoji) : emoji;
}

export function sortReactionRoleOptions(
  roles: ReactionRoleOption[],
  alphabetical: boolean,
): ReactionRoleOption[] {
  return [...roles].sort((a, b) => {
    if (!alphabetical && a.index !== b.index) {
      return a.index - b.index;
    }

    return a.roleName.localeCompare(b.roleName, undefined, {
      sensitivity: "base",
    });
  });
}

export function buildReactionRoleMessage(
  title: string,
  roles: ReactionRoleOption[],
  alphabetical: boolean,
): EmbedBuilder {
  const embed = new EmbedBuilder().setTitle(title);

  if (roles.length > 0) {
    embed.setDescription(
      sortReactionRoleOptions(roles, alphabetical)
        .map((role) => `${renderEmoji(role.emojiId)}  - <@&${role.roleId}>`)
        .join("\n"),
    );
  }

  return embed;
}
