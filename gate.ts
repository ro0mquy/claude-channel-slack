/**
 * Pure access-policy helpers for the Slack channel plugin.
 *
 * Extracted from server.ts so the policy decisions can be unit-tested
 * without spinning up the Slack/MCP runtime. server.ts imports these.
 */

export type ChannelPolicy = {
  requireMention: boolean
  allowFrom: string[]
}

/**
 * Decide whether a channel message passes the channel-level access policy.
 *
 * FAIL-CLOSED for everyone. Both humans and bots require an explicit entry in
 * `allowFrom` to be delivered:
 *
 *   - Humans (Slack user ids, "U…") are default-DENY. The sender's id must be
 *     listed in `allowFrom`. An empty `allowFrom` admits nobody — opting a
 *     channel in does nothing until you populate its `allowFrom`.
 *
 *     (Upstream made humans default-ALLOW: an empty `allowFrom` on an opted-in
 *     channel let ANY human in the channel trigger the agent via @mention. Next
 *     to a `--dangerously-skip-permissions` agent with Slack/Asana/filesystem
 *     access, an empty allowlist must mean "no one", not "everyone".)
 *
 *   - Bots (Slack bot ids, "B…") are default-deny, unchanged from upstream. The
 *     bot's id must be explicitly listed in `allowFrom` for delivery.
 *
 * Both senders still respect `requireMention`.
 */
export function decideChannelPolicy(
  policy: ChannelPolicy | undefined,
  senderId: string,
  isMention: boolean,
  isBot: boolean,
): 'deliver' | 'drop' {
  if (!policy) return 'drop'
  const allowFrom = policy.allowFrom ?? []
  // Fail-closed for both humans and bots: explicit allowFrom membership required.
  if (!allowFrom.includes(senderId)) return 'drop'
  if (policy.requireMention && !isMention) return 'drop'
  return 'deliver'
}

/**
 * Bots may only reach the bot through opted-in channels. Bot DMs are
 * unconditionally dropped; the access skill cannot opt a bot into DMs.
 */
export function isBotDMBlocked(channelType: 'im' | 'channel', isBot: boolean): boolean {
  return isBot && channelType === 'im'
}
