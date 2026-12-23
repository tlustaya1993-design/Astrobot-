export type TetiaProfile = {
  skipIntroPopups?: boolean;
  source?: string | null;
  introConversationId?: number | null;
};

export function readTetiaEntry(user: object | null | undefined): {
  skipIntro: boolean;
  conversationId: number | null;
} {
  const profile = (user ?? null) as TetiaProfile | null;
  const skipIntro = profile?.skipIntroPopups === true || profile?.source === 'tetia';
  const id = profile?.introConversationId;
  const conversationId = typeof id === 'number' && Number.isFinite(id) && id > 0 ? id : null;
  return { skipIntro, conversationId };
}
