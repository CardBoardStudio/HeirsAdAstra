//! Setup and the table's random stream: the board, each faction's starting kit, the
//! market's and the relic decks (`newState`, `generateGalaxy`, `createPlayer` in
//! `app.js`), and every shuffle the table makes (`shuffled`).
//!
//! The board's layout is data here, as in `app.js`: the places of the worlds, the
//! tiles of a home world, which hex of each neutral world holds its relic, and how
//! moons are placed. The Setup step in `rules.rs` states the rule and quotes its
//! numbers.
use crate::{
    Card, Cluster, DesignKind, Game, HeldCard, Hex, Relic, Resource, Resources, Row, Ruleset, Seat,
    Site, StepKind,
};

/// Where a table's hidden information comes from: the JavaScript engine's random
/// stream (`random`, in a solo game or an arena match), or a shared table's
/// hidden-information authority (`options.shuffle`), which names each shuffle's
/// order itself.
///
/// A table dealt from the same stream as the JavaScript engine's deals the same
/// board and decks, and reshuffles every discard pile the same way: this crate
/// draws from it exactly where `app.js` does, and nowhere else.
pub trait Stream: std::fmt::Debug {
    /// The stream's next number, at least zero and below one (`random`).
    fn random(&mut self) -> f64;
    /// The order of a shuffle of `n` things (`shuffled`): a permutation of `0..n`,
    /// whose first entry is the index of the thing that comes first. `purpose`
    /// names the shuffle as `app.js` does, such as `deck:2` or `relic-deck`. By
    /// default, `app.js`'s own shuffle: Fisher–Yates from the last place down, each
    /// place swapped with one at or before it, picked by one number of the stream.
    fn shuffle(&mut self, n: usize, purpose: &str) -> Vec<usize> {
        let _ = purpose;
        let mut order: Vec<usize> = (0..n).collect();
        for i in (1..n).rev() {
            let j = (self.random() * (i + 1) as f64).floor() as usize;
            order.swap(i, j);
        }
        order
    }
    /// One of `n` choices (`randomizedMoonPositions`). By default one number of the
    /// stream picks it; an authority picks the first of a shuffle of them.
    fn pick(&mut self, n: usize, purpose: &str) -> usize {
        let _ = purpose;
        (self.random() * n as f64).floor() as usize
    }
    /// A copy that goes on from here, as this one does.
    fn boxed(&self) -> Box<dyn Stream>;
}

impl Clone for Box<dyn Stream> {
    fn clone(&self) -> Self {
        self.boxed()
    }
}

/// This crate's own stream (xorshift64*), for a table that was not dealt from the
/// JavaScript engine's: one rebuilt from a saved state, or set up by hand.
#[derive(Clone, Debug)]
pub struct Xorshift(pub u64);

impl Stream for Xorshift {
    fn random(&mut self) -> f64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        let bits = self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11;
        bits as f64 / (1u64 << 53) as f64
    }
    fn boxed(&self) -> Box<dyn Stream> {
        Box::new(self.clone())
    }
}

/// The stream an observation holds in place of the table's, which is secret. It
/// gives only zero, so nothing that plays an observation on learns the table's
/// shuffles from it.
#[derive(Clone, Debug)]
pub struct Withheld;

impl Stream for Withheld {
    fn random(&mut self) -> f64 {
        0.0
    }
    fn boxed(&self) -> Box<dyn Stream> {
        Box::new(Withheld)
    }
}

/// The neutral worlds' places, in the order `centralTerrainPositions` lists them
/// (`slots`): two corner worlds touching the rim, then the ring of six around
/// the center. The neutral worlds are dealt to them in shuffled order, and one more
/// neutral world takes the board's center hex.
const NEUTRAL_PLACES: [(i32, i32); 8] = [
    (9, -9),
    (-9, 9),
    (6, -3),
    (3, -6),
    (-3, -3),
    (-6, 3),
    (-3, 6),
    (3, 3),
];

/// A home world's tiles, its center first, then its six neighbouring hexes in the
/// order [`Hex::neighbours`] lists them (`generateGalaxy`).
const HOME_TILES: [Resource; 7] = [
    Resource::Matter,
    Resource::Energy,
    Resource::Life,
    Resource::Data,
    Resource::Matter,
    Resource::Energy,
    Resource::Data,
];

/// Of each home world, by seat, the tile facing the board's center
/// (`HOME_STARTS`' `inwardSector`), counted as in [`HOME_TILES`]. It holds Energy:
/// the other Energy tile swaps with it if it does not.
const HOME_INWARD: [usize; 4] = [1, 6, 4, 3];

/// Of each neutral world, in the order they are numbered, the tile that holds its
/// relic site (`RELIC_SECTORS`), counted as in [`HOME_TILES`].
const RELIC_TILES: [usize; 9] = [2, 5, 1, 4, 6, 3, 2, 5, 0];

/// A moon lies at least this many hexes from every world's center
/// (`randomizedMoonPositions`).
const MOON_CLEARANCE: u32 = 3;
/// A moon belongs to the one home world nearest it, which lies at least this many
/// hexes away…
const MOON_NEAREST_HOME: u32 = 4;
/// …and at most this many.
const MOON_FARTHEST_HOME: u32 = 7;
/// The moons' distances to their home worlds differ by at most this much.
const MOON_HOME_SPREAD: u32 = 1;
/// Two moons lie at least this many hexes apart.
const MOON_SPACING: u32 = 6;
/// Each moon's distance to its nearest other moon differs from the others' by at
/// most this much.
const MOON_SPACING_SPREAD: u32 = 2;
/// The moons' places, added together, lie at most this far from the board's
/// center.
const MOON_BALANCE: u32 = 8;

impl Row {
    /// The key the JavaScript engine names the row by (`MARKET_TIERS`).
    pub const fn key(self) -> &'static str {
        match self {
            Row::Expensive => "expensive",
            Row::Moderate => "medium",
            Row::Cheap => "cheap",
        }
    }
}

impl Ruleset {
    /// The Prestige targets a table may choose when the game is created, lowest
    /// first (`VICTORY_TARGET_CHOICES`).
    pub fn targets(&self) -> Vec<u32> {
        let n = &self.numbers;
        (n.fewest_target..=n.most_target)
            .step_by(n.target_step.max(1) as usize)
            .collect()
    }
    /// The target a new table plays to (`newState`): the one it chose, if that is
    /// one of the choices, and `victory_target` otherwise.
    pub fn target(&self, chosen: Option<u32>) -> u32 {
        chosen
            .filter(|target| self.targets().contains(target))
            .unwrap_or(self.numbers.victory_target)
    }
    /// The target of a table restored from a save (`victoryTarget`): the one it
    /// saved, or `legacy_target` for a save made before tables chose one.
    pub fn saved_target(&self, saved: Option<u32>) -> u32 {
        saved
            .filter(|&target| target > 0)
            .unwrap_or(self.numbers.legacy_target)
    }
}

/// Setup (`newState`).
impl Game {
    /// A table dealt as the JavaScript engine deals one, from `stream`: a seat for
    /// each home world, playing to `target` if it is one of the choices and to
    /// `victory_target` otherwise. Setup runs, then the first round begins: its
    /// production is collected and the first player is on its Operations turn.
    pub fn deal(rules: Ruleset, target: Option<u32>, stream: Box<dyn Stream>) -> Game {
        let mut game = Game::new(rules, HOME_INWARD.len());
        game.stream = stream;
        game.target = game.rules.target(target);
        game.run(StepKind::Setup);
        game
    }

    /// `makeCard`: a new card, named by its key and the table's next serial.
    pub fn make_card(&mut self, card: Card) -> HeldCard {
        let id = format!("{}-{}", card.key(), self.next_card);
        self.next_card += 1;
        HeldCard { id, card }
    }

    /// `shuffled`: the cards in the order the table's stream shuffles them to.
    pub fn shuffled(&mut self, cards: Vec<HeldCard>, purpose: &str) -> Vec<HeldCard> {
        let order = self.stream.shuffle(cards.len(), purpose);
        assert_eq!(order.len(), cards.len(), "a shuffle orders every card");
        let mut slots: Vec<Option<HeldCard>> = cards.into_iter().map(Some).collect();
        order
            .into_iter()
            .map(|i| slots[i].take().expect("a shuffle names each card once"))
            .collect()
    }

    /// The home worlds' centers, by seat (`generateGalaxy`): each touches the rim,
    /// a hex in from it, on the left, the upper left, the right and the lower right.
    pub fn homes(&self) -> Vec<Hex> {
        let edge = self.n().board_radius as i32 - 1;
        [(-edge, 0), (0, -edge), (edge, 0), (0, edge)]
            .into_iter()
            .take(self.players.len())
            .map(|(q, r)| Hex::new(q, r))
            .collect()
    }

    /// `generateGalaxy`: the worlds and moons, numbered as the JavaScript engine
    /// numbers them. The home worlds, by seat, each with its owner's Colony at its
    /// center; then the neutral worlds, in shuffled places, the last at the board's
    /// center; then the moons. Every world but a home has its tiles shuffled; every
    /// neutral world and moon holds a relic site.
    pub fn deal_board(&mut self) {
        let homes = self.homes();
        let places: Vec<Hex> = NEUTRAL_PLACES
            .iter()
            .map(|&(q, r)| match (q, r) {
                // The portal needs the corners: its two worlds sit a hex further in.
                (9, -9) | (-9, 9) if self.rules.corner_portal => {
                    Hex::new(q - q.signum(), r - r.signum())
                }
                _ => Hex::new(q, r),
            })
            .collect();
        let order = self.stream.shuffle(places.len(), "world-positions");
        let mut centers = homes.clone();
        centers.extend(order.iter().map(|&i| places[i]));
        centers.push(Hex::new(0, 0));
        let mut worlds = homes.clone();
        worlds.extend(&places);
        worlds.push(Hex::new(0, 0));
        let moons = self.moon_places(&homes, &worlds);
        let everyone: Vec<Seat> = self.seats().collect();
        for (cluster, &center) in centers.iter().enumerate() {
            let home = cluster < homes.len();
            let tiles = if home {
                let mut tiles = HOME_TILES;
                let inward = HOME_INWARD[cluster];
                if tiles[inward] != Resource::Energy {
                    let energy = (1..tiles.len())
                        .find(|&i| tiles[i] == Resource::Energy)
                        .expect("a home world has an Energy tile off its center");
                    tiles.swap(inward, energy);
                }
                tiles.to_vec()
            } else {
                let cycle: Vec<Resource> = (0..HOME_TILES.len())
                    .map(|i| Resource::ALL[(cluster * 2 + i) % Resource::ALL.len()])
                    .collect();
                let order = self
                    .stream
                    .shuffle(cycle.len(), &format!("world-sectors:{cluster}"));
                order.into_iter().map(|i| cycle[i]).collect()
            };
            let known = if home { everyone.clone() } else { vec![] };
            self.clusters.push(Cluster {
                center,
                moon: false,
                home,
                joined: None,
                surveyed_by: known.clone(),
                located_by: known,
            });
            let relic = cluster
                .checked_sub(homes.len())
                .and_then(|neutral| RELIC_TILES.get(neutral).copied());
            let hexes = std::iter::once(center).chain(center.neighbours());
            for (tile, hex) in hexes.enumerate() {
                let owner = (home && tile == 0).then_some(cluster);
                self.sites.insert(
                    hex,
                    Site {
                        cluster,
                        resource: Some(tiles[tile]),
                        owner,
                        colony: owner.is_some(),
                        building: None,
                        conquest: owner.map(|_| false),
                        original_founder: owner,
                        relic: relic == Some(tile),
                        improved: false,
                        trade: None,
                    },
                );
            }
        }
        if self.rules.corner_portal {
            self.deal_portal();
        }
        for center in moons {
            let cluster = self.clusters.len();
            self.clusters.push(Cluster {
                center,
                moon: true,
                home: false,
                joined: None,
                surveyed_by: vec![],
                located_by: vec![],
            });
            self.sites.insert(
                center,
                Site {
                    cluster,
                    resource: None,
                    owner: None,
                    colony: false,
                    building: None,
                    conquest: None,
                    original_founder: None,
                    relic: true,
                    improved: false,
                    trade: None,
                },
            );
        }
    }

    /// The corner portal (`CORNER_PORTAL_LINKS`): the lower-left corner hex and the
    /// rim hexes along each side of it, each joined both ways to the hex straight
    /// across at the upper-right corner, its coordinates swapped.
    pub fn deal_portal(&mut self) {
        let radius = self.n().board_radius as i32;
        let reach = self.n().portal_reach as i32;
        let side = (0..=reach).map(|k| Hex::new(-radius, radius - k));
        let other = (1..=reach).map(|k| Hex::new(-radius + k, radius));
        for entrance in side.chain(other) {
            let exit = Hex::new(entrance.r, entrance.q);
            self.portals.insert(entrance, exit);
            self.portals.insert(exit, entrance);
        }
    }

    /// `randomizedMoonPositions`: one moon for each home world, in one of the
    /// balanced layouts, picked by the stream. Every layout is listed in a fixed
    /// order, so the pick needs one number. A moon keeps clear of every world, has
    /// one home world nearest it, neither too near nor too far, and lies apart from
    /// the other moons; the layout gives every home comparable travel and stays
    /// near the board's middle.
    fn moon_places(&mut self, homes: &[Hex], worlds: &[Hex]) -> Vec<Hex> {
        let radius = self.n().board_radius as i32;
        let mut pools: Vec<Vec<(Hex, u32)>> = vec![vec![]; homes.len()];
        for q in -radius..=radius {
            for r in -radius..=radius {
                let hex = Hex::new(q, r);
                if !hex.on_board(radius as u32)
                    || worlds.iter().any(|&w| hex.distance(w) < MOON_CLEARANCE)
                {
                    continue;
                }
                let distances: Vec<u32> = homes.iter().map(|&h| hex.distance(h)).collect();
                let nearest = *distances.iter().min().expect("a home world");
                let ties = distances.iter().filter(|&&d| d == nearest).count();
                if !(MOON_NEAREST_HOME..=MOON_FARTHEST_HOME).contains(&nearest) || ties != 1 {
                    continue;
                }
                let home = distances.iter().position(|&d| d == nearest).unwrap();
                pools[home].push((hex, nearest));
            }
        }
        let mut layouts = vec![];
        layouts_from(&pools, &mut vec![], &mut vec![], &mut layouts);
        assert!(
            !layouts.is_empty(),
            "the world layout has no balanced moon placements"
        );
        let pick = self.stream.pick(layouts.len(), "moon-layout");
        layouts[pick].clone()
    }

    /// `createPlayer`: each faction's starting stock and its starters, shuffled into
    /// its deck. Its limits are already the starting limit ([`Game::new`]).
    pub fn deal_kits(&mut self) {
        let n = *self.n();
        for seat in self.seats() {
            let mut deck = vec![];
            for i in 0..n.starting_moves.max(n.starting_constructs) {
                if i < n.starting_moves {
                    deck.push(self.make_card(Card::Move));
                }
                if i < n.starting_constructs {
                    deck.push(self.make_card(Card::Construct));
                }
            }
            let deck = self.shuffled(deck, &format!("deck:{seat}"));
            let player = &mut self.players[seat];
            player.deck = deck;
            player.resources = Resources::FREE.life(n.starting_life).data(n.starting_data);
        }
    }

    /// `newState`'s market decks: for each row, every design of that row, so many
    /// copies of each (`copies_of`), in the order the designs are declared, shuffled.
    pub fn deal_market_decks(&mut self) {
        for row in Row::ALL {
            let mut cards = vec![];
            for &design in DesignKind::ALL {
                if self.row_of(design) == row {
                    let copies = self.rules.copies_of(design);
                    for _ in 0..copies {
                        cards.push(self.make_card(Card::Design(design)));
                    }
                }
            }
            let deck = self.shuffled(cards, &format!("market-deck:{}", row.key()));
            self.market.decks.insert(row, deck);
            self.market.rows.entry(row).or_default();
        }
    }

    /// `newState`'s relic deck: one card of each relic, shuffled, and the relic
    /// row dealt from its top.
    pub fn deal_relics(&mut self) {
        let cards = Relic::ALL
            .iter()
            .map(|&relic| self.make_card(Card::Relic(relic)))
            .collect();
        let mut deck = self.shuffled(cards, "relic-deck");
        let mut row = vec![];
        for _ in 0..self.n().face_up_relics {
            row.extend(deck.pop());
        }
        self.relics = crate::Relics { row, deck };
    }
}

/// Every balanced moon layout, in the order `randomizedMoonPositions` lists them:
/// one moon from each home's pool in turn, each pool in board order.
fn layouts_from(
    pools: &[Vec<(Hex, u32)>],
    picked: &mut Vec<Hex>,
    distances: &mut Vec<u32>,
    layouts: &mut Vec<Vec<Hex>>,
) {
    if picked.len() == pools.len() {
        let nearest: Vec<u32> = picked
            .iter()
            .enumerate()
            .map(|(i, moon)| {
                picked
                    .iter()
                    .enumerate()
                    .filter(|&(j, _)| j != i)
                    .map(|(_, other)| moon.distance(*other))
                    .min()
                    .expect("another moon")
            })
            .collect();
        let spread = nearest.iter().max().unwrap() - nearest.iter().min().unwrap();
        let q: i32 = picked.iter().map(|m| m.q).sum();
        let r: i32 = picked.iter().map(|m| m.r).sum();
        if spread > MOON_SPACING_SPREAD || Hex::new(q, r).distance(Hex::new(0, 0)) > MOON_BALANCE {
            return;
        }
        layouts.push(picked.clone());
        return;
    }
    for &(moon, distance) in &pools[picked.len()] {
        distances.push(distance);
        let spread = distances.iter().max().unwrap() - distances.iter().min().unwrap();
        if spread <= MOON_HOME_SPREAD
            && picked
                .iter()
                .all(|other| moon.distance(*other) >= MOON_SPACING)
        {
            picked.push(moon);
            layouts_from(pools, picked, distances, layouts);
            picked.pop();
        }
        distances.pop();
    }
}
