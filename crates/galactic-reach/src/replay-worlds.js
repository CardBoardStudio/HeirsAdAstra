// Observer only, like ../rules/replay-view.js, which archived revisions share and so never changes.
// Rules #victory: ties rank by worlds held, and one Colony may hold several.
const replayViewFactory = createGalacticAdapter;
createGalacticAdapter = e => {
  const adapter = replayViewFactory(e);
  if (!e.worldsHeld) return adapter;
  const view = adapter.replayView;
  adapter.replayView = () => {
    const shown = view(), players = shown.players;
    players.forEach((p, seat) => {
      p.colonies = e.worldsHeld(seat);
      // Rules #military-deck: the battle cards played since the deck was last shuffled, open to all.
      const played = e.state.players[seat].battleDiscard;
      if (played) p.battleDiscard = [...played];
    });
    const above = (a, b) => (a.prestige - b.prestige || a.colonies - b.colonies || a.resourceTotal - b.resourceTotal) > 0;
    players.forEach(p => { p.rank = 1 + players.filter(other => above(other, p)).length; });
    return shown;
  };
  return adapter;
};
