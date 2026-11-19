import { EmbedBuilder } from "@discordjs/builders";

export async function buildReactionRoleMessage(
  title: string,
  roles: { name: string; emoji: string }[],
): Promise<EmbedBuilder> {
  const embed = new EmbedBuilder().setTitle(title);

  if (roles.length > 0) {
    embed.setDescription(
      roles.map((role) => `${role.emoji} ${role.name}`).join("\n"),
    );
  }

  return embed;
}
