//! The rules, written once. This is the only file a rule change touches.
//!
//! Each order's doc comment is its rulebook text. Quote numbers by name, never as
//! digits: `{cost}` is the order's own cost, `{card}` the card that plays it, and
//! `{settler_limit}` (or any name below) one of the numbers. A digit in the text, or
//! a declaration with no doc comment, does not compile. `cargo run -p heirs-rules`
//! prints the rulebook.
//!
//! Values come from the JavaScript engine on `main` (`prototypes/galactic-reach/app.js`,
//! see [`crate::PORTED_FROM`]). Each order cites the canonical rulebook section it ports.
//!
//! An order is given on a hex unless it names other `targets`: a Move names
//! [`Targets::Groups`], each group of your units and how far it may go.
//!
//! Rounds and turns are two more kinds of rule. A step is something the table does
//! by itself (begin a round, produce, pass the turn on, clean up and draw); a
//! command is a decision on a turn that names no hex (End turn, Pass & buy, Finish
//! Buy, and Hourglass of Two Suns, a relic played as an action).
//!
//! Battles add two more. A battle's steps are in the battles chapter (begin, the
//! opening window, escapes, volleys, losses, the end, a decisive victory and the
//! after-battle window); a decision is what a side chooses in a battle (play a battle
//! relic or carry on, escape, stay, commit a tactic); and each tactic is a rule of its
//! own, quoting its `{attack}`, `{shield}`, `{copies}` and `{prestige}`.
//!
//! The market and trade are decisions too, printed in their own chapter: a deal on
//! resources and cards names its terms, such as the card bought or the resource
//! paid. Each market card's design is a rule of its own, with its price; its row in
//! the market follows from that price, and what playing it gives is printed with it.
//!
//! Cards played on their own terms have a chapter of their own: a market card's
//! effect, Construct II's second build, Construct III's draw, and each relic played
//! as an Operations action. A relic with a choice is a decision; one without, a
//! command; Worldseed, which founds a Colony on a hex, an order beside Probe and
//! Excavate.
use crate::{
    Answer, Building, Card, Chapter, Choice, Cost, Draft, Game, Gives, Hex, Outcome, Phase,
    PieceKind, Play, Relic, Resource, Resources, Role, Row, Stage, Status, Stored, Targets, Terms,
    Then, Unit,
};

crate::numbers! {
    /// Most Settlers one faction may have on the map.
    settler_limit = 8;
    /// Most Explorers one faction may have on the map.
    explorer_limit = 5;
    /// Most of one faction's Fleets that may share a hex. Settlers and Explorers
    /// use none of these places.
    fleets_per_hex = 5;
    /// Prestige each world in a held Colony scores.
    colony_prestige = 3;
    /// How much more Prestige an upgraded Colony scores.
    upgrade_prestige = 1;
    /// Prestige each full ring around a world in a held Colony scores.
    ring_prestige = 5;
    /// Most rings of hexes one world can have.
    most_rings = 3;
    /// The Prestige target a table plays to unless it chooses another when the game
    /// is created.
    victory_target = 30;
    /// The lowest Prestige target a table may choose.
    fewest_target = 20;
    /// The highest Prestige target a table may choose.
    most_target = 60;
    /// The step between the Prestige targets a table may choose, from the lowest to
    /// the highest.
    target_step = 10;
    /// The Prestige target of a table saved before tables chose one: the goal it
    /// was dealt with.
    legacy_target = 40;
    /// Move starters each faction begins with, at level I.
    starting_moves = 3;
    /// Construct starters each faction begins with, at level I.
    starting_constructs = 3;
    /// Cards each faction draws at setup: its opening hand.
    opening_hand = 5;
    /// Life each faction begins with.
    starting_life = 2;
    /// Data each faction begins with. A faction begins with no Matter or Energy.
    starting_data = 2;
    /// Copies of each Expensive or Moderate design in its row's deck.
    market_copies = 2;
    /// Copies of each Upgrade design in the Cheap row's deck.
    utility_copies = 4;
    /// Copies of each draw-two design in the Cheap row's deck.
    draw_copies = 5;
    /// Copies of each exchange design in the Cheap row's deck.
    exchange_copies = 3;
    /// Copies of Strategy Core in its row's deck.
    strategy_core_copies = 8;
    /// Copies of each Terraform design in its row's deck.
    terraform_copies = 4;
    /// Relics dealt face up to the relic row at setup.
    face_up_relics = 3;
    /// How much of its resource each world hex a faction owns produces for it each
    /// round.
    hex_yield = 1;
    /// How much of its hex's resource a Harvester produces each round, in all: in
    /// place of the hex's own yield, not on top of it.
    harvester_yield = 2;
    /// How much more of its hex's resource an upgraded Harvester produces each round.
    upgrade_production = 1;
    /// How much less a unit costs at an upgraded Shipyard: a Settler in Life, an
    /// Explorer in Data and a Fleet in Energy.
    upgrade_ship_discount = 1;
    /// Each resource's limit when the game begins: the most of it a faction may
    /// hold until it raises that limit.
    starting_limit = 4;
    /// How far a Settler moves.
    settler_speed = 1;
    /// How far a Fleet moves.
    fleet_speed = 2;
    /// How far an Explorer moves.
    explorer_speed = 3;
    /// Movement an upgraded Move starter, Move II or Move III, adds to a Move order.
    move_two_bonus = 1;
    /// Movement each step to a neighbouring hex costs.
    step_cost = 1;
    /// Movement crossing the corner portal costs, from an entrance to its paired
    /// exit.
    portal_cost = 2;
    /// Hexes from the board's center hex to its rim: the board is a hexagon of this
    /// radius, and no move leaves it.
    board_radius = 10;
    /// Rim hexes along each side of a portal corner that are entrances to the
    /// corner portal, besides the corner hex itself.
    portal_reach = 4;
    /// Cards each faction draws at Cleanup & draw: its next hand.
    hand_size = 5;
    /// Bonus turns Hourglass of Two Suns grants.
    bonus_turns = 2;
    /// Cards a bonus turn may play. Ordinary turns have no limit.
    bonus_turn_limit = 1;
    /// Hits that destroy a Fleet.
    fleet_hull = 3;
    /// Hits that destroy a Settler.
    settler_hull = 1;
    /// Hits that destroy an Explorer.
    explorer_hull = 1;
    /// Hits that destroy a Shipyard.
    shipyard_hull = 3;
    /// Cards each side draws from its battle deck when a battle begins.
    battle_draw = 4;
    /// Most volleys in one battle.
    volleys = 3;
    /// Energy each Explorer pays to escape a battle.
    escape_cost = 1;
    /// Permanent Prestige a decisive victory scores.
    victory_prestige = 2;
    /// Face-up cards in each market row.
    market_slots = 3;
    /// Capacity Modules in the supply the table shares.
    module_supply = 20;
    /// Of each resource, the price of a Capacity Module.
    module_price = 1;
    /// Capacity points a played Capacity Module adds to the limits.
    module_points = 4;
    /// The most any resource's limit may reach.
    max_limit = 16;
    /// Energy, the price of another level I Move.
    move_price = 2;
    /// Matter, the price of another level I Construct.
    construct_price = 2;
    /// Of any one resource, the price of upgrading a level I starter to level II.
    upgrade_price = 2;
    /// Of any one resource, the price of upgrading a level II starter to level III.
    top_upgrade_price = 3;
    /// Of any one resource, the price of trashing a card on your Buy turn.
    trash_price = 3;
    /// Of one resource, what the bank takes for one of another.
    bank_rate = 4;
    /// Of a resource an exchange card or an upgraded Colony has improved, what the bank
    /// takes for one of another.
    exchange_rate = 2;
    /// What a level I starter converts to: Energy for a Move, Matter for a
    /// Construct.
    conversion_yield = 1;
    /// The most of one resource either side of a trade offer may name.
    offer_most = 5;
    /// Cards a level III starter draws when its order is played: Move III as it is
    /// played, Construct III after its first build or instead of building.
    level_three_draw = 1;
    /// Permanent Prestige each relic a faction excavates scores.
    excavation_prestige = 2;
    /// Most cards Echoes of the First Dawn returns from in play.
    echoes_returns = 2;
    /// How much Folded Warehouse raises each resource's limit.
    warehouse_limits = 1;
    /// Cards Folded Warehouse draws.
    warehouse_draw = 2;
    /// Cards Omniscient Chorus draws.
    chorus_draw = 1;
    /// Farthest Horizon Sail summons a group from, in ordinary hex distance.
    horizon_reach = 6;
    /// Farthest Gravity Scepter moves another faction's units, in ordinary hex
    /// distance.
    gravity_reach = 3;
    /// Resources Keepers' Archive takes off a market card's price, in all.
    keepers_discount = 2;
}

crate::steps! {
    /// Victory. Score Prestige: {colony_prestige} for each world in your Colonies and
    /// {ring_prestige} for each full ring around one while you hold them, which a
    /// capture takes to the captor; {excavation_prestige} for
    /// each relic you excavate; {victory_prestige} for each decisive victory; and what
    /// cards print: a Wonder's when you buy it, Ascendancy Codex's each time you play
    /// it, Genesis Charter's for each Colony it founds or captures, and Victory
    /// Doctrine's in a decisive victory. All of it but a Colony's is permanent. Nothing
    /// else scores.
    ///
    /// Victory is checked only at the end of a round, after cleanup. If anyone has
    /// reached the table's Prestige target, the highest Prestige wins and the game
    /// ends. Reaching the target mid-round locks nothing in, and there is no round
    /// limit. Ties go to the most worlds in Colonies, then the most stored resources, then the
    /// earliest seat. The target is chosen when the game is created, {victory_target}
    /// unless the table chooses another, and never changes. The choices run from
    /// {fewest_target} to {most_target} in steps of {target_step}; a save made before
    /// tables chose a target keeps its original goal of {legacy_target}.
    Victory {
        section: "victory",
        chapter: Chapter::Victory,
        effect: |g| g.winner = g.victor(),
    }

    /// Setup. The board is a hexagon of hexes, {board_radius} from its center hex to
    /// its rim. Each faction's home world touches the rim, with that faction's
    /// Colony at its center. A home world's resource tiles are the same every game,
    /// with Energy on the tile facing the board's center. The neutral worlds are
    /// dealt to the other world places in shuffled order, one of them on the center
    /// hex, and each neutral world's tiles are shuffled. The moons take places at
    /// random, in one of the layouts that keeps them clear of every world and of
    /// each other, with comparable travel from every home. Every world is public
    /// from the start; moons and relic sites start hidden. Each neutral world and
    /// each moon holds one relic site.
    ///
    /// A table may choose the corner portal when it is created; most do not. Without
    /// it the two corner worlds touch the rim. With it they sit one hex in, and the
    /// portal joins the lower-left and upper-right corners: the corner hex and the
    /// {portal_reach} rim hexes along each side of it lead to the matching hex
    /// straight across at the other corner.
    ///
    /// Each faction begins with its Colony, {starting_moves} Move and
    /// {starting_constructs} Construct starters at level I, shuffled into its deck,
    /// and {starting_life} Life and {starting_data} Data, with a limit of
    /// {starting_limit} for each resource: no units, no Shipyard, and no Matter or
    /// Energy. Each faction draws {opening_hand}.
    ///
    /// Each market row's deck holds {market_copies} copies of each design of that
    /// row, normal and military mixed, shuffled, except {strategy_core_copies} of
    /// Strategy Core, {terraform_copies} of each Terraform, {utility_copies} of each
    /// Upgrade, {draw_copies} of each draw-two card and {exchange_copies} of each
    /// exchange card; each row then deals from its deck.
    /// The relic deck holds one card of each relic, shuffled, and {face_up_relics}
    /// lie face up in the relic row. The Capacity Module supply holds
    /// {module_supply}. The first seat is the first player, and the first round
    /// begins.
    Setup {
        section: "setup",
        chapter: Chapter::Setup,
        effect: |g| {
            g.deal_board();
            g.deal_kits();
            g.deal_market_decks();
            g.deal_relics();
            for seat in g.seats() {
                g.draw(seat, g.n().opening_hand);
            }
            g.run(StepKind::Market);
            g.run(StepKind::Round);
        },
    }

    /// A round. Every round runs Produce, Operations, Buy, then Cleanup & draw. In
    /// Produce, everyone collects resources. Then Operations begins: nobody has
    /// passed or offered a trade yet, and the first player takes the first turn.
    Round {
        section: "round",
        effect: |g| {
            for seat in g.seats() {
                let player = &mut g.players[seat];
                player.passed = false;
                player.trade_used = false;
                player.buy_start = Default::default();
            }
            g.run(StepKind::Produce);
            g.round.phase = Phase::Operations;
            g.start_turn(g.round.first_player, None);
        },
    }

    /// Produce. Every faction collects resources at once. Each world hex you own
    /// produces {hex_yield} of its resource, and a hex with your Harvester
    /// {harvester_yield} in all. An upgraded Harvester produces {upgrade_production}
    /// more. Moons, units and hexes nobody owns produce nothing. Enemy ships never stop
    /// your production.
    ///
    /// Each resource has its own limit, {starting_limit} when the game begins. Space
    /// for one resource never holds another. Whatever you gain above a limit is lost
    /// at once, with no prompt.
    Produce {
        section: "resources",
        effect: |g| {
            g.round.phase = Phase::Production;
            let n = *g.n();
            for seat in g.seats() {
                let mut gain = Resources::FREE;
                for site in g.sites.values().filter(|s| s.owner == Some(seat)) {
                    // A moon has no resource.
                    if let Some(resource) = site.resource {
                        *gain.get_mut(resource) += site.owner_yield(&n);
                    }
                }
                g.collect(seat, gain);
            }
        },
    }

    /// Turn order. From the first player, factions take Operations turns in seat
    /// order. A faction that has passed is skipped: play resumes with the next
    /// faction still in Operations. Once every other faction has passed, your turns
    /// follow one another until you pass too. Bonus turns from Hourglass of Two Suns
    /// come first, one after another. When every faction has passed and taken its
    /// Buy turn, the round ends with Cleanup & draw.
    TurnOrder {
        section: "round",
        effect: |g| {
            let seat = g.round.active;
            if g.bonus_turns_left(seat) > 0 {
                g.use_bonus_turn(seat);
                g.start_turn(seat, Some(g.n().bonus_turn_limit));
                return;
            }
            g.give_up_bonus_turns(seat);
            match g.next_in_operations(seat) {
                Some(next) => g.start_turn(next, None),
                None => g.run(StepKind::CleanupDraw),
            }
        },
    }

    /// Cleanup & draw. After the last Buy, hands and cards in play go to discard.
    /// Check victory; if no one has won, everyone draws {hand_size}, and the first
    /// player moves one seat on for the next round. Whenever you must draw from an
    /// empty deck, shuffle your discard pile into a new deck. No hand is drawn after
    /// the game ends. Battle cards trashed this round leave their battle decks as the
    /// next one begins.
    CleanupDraw {
        section: "cleanup-draw",
        effect: |g| {
            g.round.phase = Phase::Cleanup;
            for seat in g.seats() {
                g.discard_hand_and_play(seat);
            }
            g.run(StepKind::Victory);
            if g.game_over() {
                return;
            }
            for seat in g.seats() {
                g.draw(seat, g.n().hand_size);
            }
            g.round.number += 1;
            g.settle_battle_decks();
            g.round.first_player = g.seat_after(g.round.first_player);
            g.run(StepKind::Round);
        },
    }

    /// Automatic turns. The table finishes a turn that has nothing to decide, for the
    /// faction whose turn it is. It waits while a battle is fought, a second build or
    /// hex is open, a Prismatic Reservoir is drafted or the game has ended, and while a
    /// trade offer needs your answer.
    /// On an Operations turn the table also waits when a bank exchange could pay for
    /// an order or relic you could then play. Posting or withdrawing a trade offer,
    /// discarding, and a bank exchange that pays for none of them never hold the
    /// turn open.
    ///
    /// If no Operations card or conversion can be played, the table passes you to
    /// Buy, even if unusable cards remain in hand. Relevant resource choices stay
    /// available. Posting a new trade offer alone does not hold the turn open.
    /// But after an action, if movement is available next turn, your turn ends
    /// instead, without passing for the round.
    ///
    /// After a non-movement action, if only movement action cards remain and
    /// movement is available next turn, your turn ends without passing for the
    /// round. A convertible Move does not hold it open. You keep that card and may
    /// still convert it off turn.
    ///
    /// A Buy turn ends when you cannot buy, upgrade or trash anything, and have no
    /// conversion or Buy effect to use. The table also waits when bank exchanges can
    /// fund a purchase, upgrade or trash payment; an exchange that cannot fund any of
    /// them does not hold Buy open. An exchange card you could play holds your Buy
    /// turn open too.
    AutomaticTurn {
        section: "automatic-turns",
        effect: |g| g.take_automatic_turn(),
    }

    /// A battle. A battle starts when units end a move on a hostile hex, when a Move
    /// with no movement is played on one, when a unit is commissioned at a Shipyard
    /// with enemy ships on it, or when a Shipyard is built on a hex with enemy ships
    /// on it. The faction that arrived attacks; the faction there defends. A
    /// commissioned unit attacks with your other units there. A Shipyard you build
    /// is attacked instead: the faction in the earliest seat with ships there attacks
    /// it, and it defends with your units there. All
    /// your units on the hex attack, not only those the Move took. If more than one
    /// other faction is on the hex, only one defends: the one in the earliest seat
    /// with units there or, with none, the Shipyard's owner. Any other faction's
    /// Shipyard sits the battle out. Play
    /// stops, even on another faction's turn, until the battle is over. Finish the
    /// battle before completing the action that started it: a Move ends the turn; a
    /// Construct counts as one action, and your turn goes on as after any other
    /// order.
    ///
    /// Units fight as pieces, each with its hull: a Fleet has {fleet_hull}, a Settler
    /// {settler_hull} and an Explorer {explorer_hull}. A defending Shipyard fights too:
    /// it counts as one more Fleet, with {shipyard_hull} hull; your own Shipyard sits
    /// out an attack you make from it. Settlers and Explorers deal no hits.
    ///
    /// Each faction has a battle deck: the basic tactics, plus one for each military
    /// card it owns. As the battle begins, each side secretly draws {battle_draw} of
    /// its cards. You can see which cards a rival owns and which it has played, never
    /// which it drew. If fewer than {battle_draw} are left to draw, every card it has
    /// played is shuffled back in first. Then comes the opening window.
    Battle {
        section: "combat",
        chapter: Chapter::Battles,
        effect: |g| {
            g.muster(Role::Attacker);
            g.muster(Role::Defender);
            g.run(StepKind::Opening);
        },
    }

    /// The opening window. Before the escapes, the attacker and then the defender may
    /// play opening relics from their regular hand, one after another, or carry on.
    /// A side is asked only while one is open to it: once it carries on, or has none
    /// to play, its window is closed for the rest of the battle. Crown of the Usurper
    /// and Eclipse Regalia work for either side; Horizon Sail reinforces only the
    /// defender. A battle relic stays in play until cleanup. Once both windows close,
    /// if either side has no pieces left, the battle ends without a volley; otherwise
    /// the escapes begin.
    Opening {
        section: "relic-timing",
        chapter: Chapter::Battles,
        effect: |g| {
            for role in Role::BOTH {
                if g.opening_relics(role).is_empty() {
                    g.battle_mut().side_mut(role).relics_done = true;
                }
            }
            let battle = g.battle();
            if !(battle.attacker.relics_done && battle.defender.relics_done) {
                return;
            }
            if g.side_gone() {
                g.run(StepKind::BattleEnd);
            } else {
                g.battle_mut().stage = Stage::Escapes;
                g.run(StepKind::Escapes);
            }
        },
    }

    /// Escapes. Before the first volley, the attacker and then the defender may
    /// escape with Explorers; a side is asked only when an escape is open to it. If
    /// either side then has no pieces left, the battle ends without a volley: if
    /// every defender escapes and no defending Shipyard remains, the attacker takes
    /// the hex. If neither side has a Fleet or a Shipyard, nothing can be hit, and the
    /// battle ends without a volley too. Otherwise the volleys begin.
    Escapes {
        section: "explorer-escape",
        chapter: Chapter::Battles,
        effect: |g| {
            if g.side_gone() {
                g.run(StepKind::BattleEnd);
                return;
            }
            for role in Role::BOTH {
                if !g.battle().side(role).escape_done && g.escape_routes(role).is_empty() {
                    g.battle_mut().side_mut(role).escape_done = true;
                }
                if !g.battle().side(role).escape_done {
                    return;
                }
            }
            g.battle_mut().stage = Stage::Volleys;
            if g.unarmed() {
                g.run(StepKind::BattleEnd);
            }
        },
    }

    /// A volley. A battle is up to {volleys} volleys. Once both sides have committed a
    /// tactic, both are revealed and set aside for the rest of the battle. A tactic's
    /// hits and blocks are for each of its side's surviving Fleets, a defending
    /// Shipyard counting as one. Each side deals its tactic's hits minus the hits the
    /// opponent's tactic blocks, never below zero; nothing blocks hits that ignore
    /// shields. Both sides deal damage at the same time, with the pieces alive at the
    /// start of the volley, unless exactly one tactic strikes first. Then its hits
    /// land before the opponent's, and Fleets they destroy do not fire, though the
    /// opponent's tactic still blocks in full. A side The Silent Hour protects takes
    /// no damage.
    ///
    /// Hits land on Fleets first, then Settlers, then Explorers, then a Shipyard;
    /// within a kind, on the piece with the least hull left. Damage stays on pieces
    /// between volleys, and survivors repair fully after the battle. No side retreats
    /// between volleys. The battle ends when either side has no pieces left, when
    /// neither has a Fleet or a Shipyard left, or after the last volley.
    Volley {
        section: "volley",
        chapter: Chapter::Battles,
        effect: |g| {
            let [attacking, defending] = Role::BOTH.map(|role| {
                let tactic = g.reveal(role);
                g.rules.tactic(tactic).clone()
            });
            let guns = |g: &Game| Role::BOTH.map(|role| g.battle().side(role).guns());
            let [attackers, defenders] = guns(g);
            let by_attacker = |firing| Game::volley_hits(&attacking, &defending, firing, defenders);
            let by_defender = |firing| Game::volley_hits(&defending, &attacking, firing, attackers);
            let land = |g: &mut Game, role: Role, hits: u32| {
                if !g.battle().side(role).silent {
                    g.hit(role, hits);
                }
            };
            match (attacking.first, defending.first) {
                (true, false) => {
                    land(g, Role::Defender, by_attacker(attackers));
                    let [_, firing] = guns(g);
                    land(g, Role::Attacker, by_defender(firing));
                }
                (false, true) => {
                    land(g, Role::Attacker, by_defender(defenders));
                    let [firing, _] = guns(g);
                    land(g, Role::Defender, by_attacker(firing));
                }
                // Both at once, from the pieces alive before either lands.
                _ => {
                    land(g, Role::Defender, by_attacker(attackers));
                    land(g, Role::Attacker, by_defender(defenders));
                }
            }
            for role in Role::BOTH {
                g.battle_mut().side_mut(role).silent = false;
            }
            g.run(StepKind::Losses);
            g.battle_mut().volleys += 1;
            if g.side_gone() || g.unarmed() || g.battle().volleys >= g.n().volleys {
                g.run(StepKind::BattleEnd);
            }
        },
    }

    /// Losses. A piece whose damage reaches its hull is destroyed, and its unit
    /// leaves the map. Destroying a Shipyard is the only way a battle changes who
    /// owns a hex: remove it and clear its hex's owner, even if both sides were wiped
    /// out. The former owner stops producing there, and anyone meeting the normal
    /// requirements may build there again. The Colony and the hexes around it keep
    /// their owners, and a damaged Shipyard that survives keeps its owner.
    Losses {
        section: "destroyed-shipyards",
        chapter: Chapter::Battles,
        effect: |g| {
            let hex = g.battle().hex;
            for role in Role::BOTH {
                if g.remove_destroyed(role) {
                    let site = g.sites.get_mut(&hex).expect("a Shipyard stands on a site");
                    site.building = None;
                    site.improved = false;
                    site.owner = None;
                }
            }
        },
    }

    /// The end of a battle. If attackers and defenders both survive the last volley,
    /// the attackers must retreat to an adjacent hex free of enemy ships and
    /// Shipyards, their starting hex if possible. If it is not, they take the first
    /// such hex going anticlockwise round the battle hex, starting from the hex to
    /// its right. The whole surviving group goes together, so at most
    /// {fleets_per_hex} of your Fleets may end up on that hex.
    /// If there is no such hex, they are destroyed. No side ever retreats for being
    /// weaker. A retreat is not a Move, but it still surveys a world or moon it
    /// reaches. The tactics played go to their factions' battle discards, and those
    /// drawn but not played go back into the deck. Then a decisive victory is scored,
    /// and the after-battle window opens.
    BattleEnd {
        section: "combat",
        chapter: Chapter::Battles,
        effect: |g| {
            g.discard_tactics();
            g.run(StepKind::Losses);
            let battle = g.battle();
            let (hex, origin, attacker) = (battle.hex, battle.origin, battle.attacker.seat);
            let survivors = g.units(hex, attacker);
            let outcome = if survivors.total() == 0 {
                Outcome::AttackersGone
            } else if !battle.defender.alive() {
                Outcome::AttackerWon
            } else {
                let n = g.n();
                let open = |to: Hex| {
                    hex.neighbours().contains(&to)
                        && to.on_board(n.board_radius)
                        && !g.hostile(to, attacker)
                        && g.units(to, attacker).fleet + survivors.fleet <= n.fleets_per_hex
                };
                let retreat = Some(origin)
                    .filter(|&to| open(to))
                    .or_else(|| hex.neighbours().into_iter().find(|&to| open(to)));
                match retreat {
                    Some(to) => {
                        g.retreat(attacker, hex, to);
                        Outcome::Retreated(to)
                    }
                    None => {
                        g.destroy(Role::Attacker);
                        g.run(StepKind::Losses);
                        Outcome::Destroyed
                    }
                }
            };
            g.run(StepKind::DecisiveVictory);
            let battle = g.battle_mut();
            battle.outcome = Some(outcome);
            battle.stage = Stage::Aftermath;
            g.run(StepKind::Aftermath);
        },
    }

    /// The after-battle window. Once the battle is decided, the attacker and then the
    /// defender may play Phoenix Crucible or carry on, before play resumes; a side is
    /// asked only when it can play it. Then the battle is over, and the action that
    /// started it completes.
    Aftermath {
        section: "relic-timing",
        chapter: Chapter::Battles,
        effect: |g| {
            for role in Role::BOTH {
                if g.aftermath_relics(role).is_empty() {
                    g.battle_mut().side_mut(role).aftermath_done = true;
                }
            }
            let battle = g.battle();
            if battle.attacker.aftermath_done && battle.defender.aftermath_done {
                let outcome = battle.outcome.expect("a decided battle has an outcome");
                g.end_battle(outcome);
            }
        },
    }

    /// A decisive victory. Your side scores {victory_prestige} permanent Prestige
    /// when it survives the battle and destroys every opposing unit that took part,
    /// at least one of them a Fleet, and none escaped or retreated. Opposing
    /// survivors destroyed because they could not retreat count as destroyed.
    /// Attacker or defender can earn it, at most once per battle; nobody does if both
    /// sides are wiped out. Destroying only Settlers, Explorers or a Shipyard scores
    /// nothing. A tactic that scores Prestige in a decisive victory, such as Victory
    /// Doctrine, scores it for each time the winner played it.
    DecisiveVictory {
        section: "combat",
        chapter: Chapter::Battles,
        effect: |g| {
            let battle = g.battle();
            let winner = match (battle.attacker.alive(), battle.defender.alive()) {
                (true, false) => Role::Attacker,
                (false, true) => Role::Defender,
                _ => return,
            };
            let loser = battle.side(winner.other());
            let lost_a_fleet = loser.pieces.iter().any(|p| p.kind == PieceKind::Fleet);
            if !lost_a_fleet || loser.escaped > 0 {
                return;
            }
            let side = battle.side(winner);
            let seat = side.seat;
            let prestige: u32 = side.played.iter().map(|&t| g.rules.tactic(t).prestige).sum();
            g.battle_mut().decisive = Some(seat);
            g.players[seat].combat_victories += 1;
            g.players[seat].card_prestige += prestige;
        },
    }

    /// The market. It has three rows, Expensive, Moderate and Cheap, each with its
    /// own deck, and each deals from its deck until it shows {market_slots} face-up
    /// cards. Each design belongs to one row, whatever its price. A discount changes
    /// what you pay, never a card's row.
    Market {
        section: "market-tiers",
        chapter: Chapter::Market,
        effect: |g| g.fill_market(),
    }
}

crate::commands! {
    /// End turn. After at least one action, you may end your Operations turn and
    /// stay in Operations: the next faction takes its turn, and you take another
    /// later this round.
    EndTurn {
        section: "operations-actions",
        condition: |g, seat| {
            g.taking_turn(seat) && !g.first_action() && !g.action_open()
        },
        effect: |g, _| g.end_turn(),
    }

    /// Pass & buy. At any point in your Operations turn you may pass instead of
    /// another action. You leave Operations for the rest of the round, give up any
    /// bonus turns you have left, and take your Buy turn at once. When the last
    /// faction passes, every open trade offer expires before its Buy turn. Each remaining
    /// level I starter converts before Buy while its resource has room under the limit;
    /// one that would overflow stays in your hand.
    Pass {
        section: "round",
        condition: |g, seat| g.taking_turn(seat) && !g.action_open(),
        effect: |g, seat| {
            if g.convert_on_buy_pass {
                let starters: Vec<_> = g.players[seat]
                    .hand
                    .iter()
                    .filter_map(|held| Some((held.id.clone(), held.card.converts_to()?)))
                    .collect();
                let gain = g.n().conversion_yield;
                for (card, resource) in starters {
                    let player = &g.players[seat];
                    if player.resources.get(resource) + gain <= player.limits.get(resource) {
                        g.convert_card(seat, &card, resource);
                    }
                }
            }
            g.players[seat].passed = true;
            g.give_up_bonus_turns(seat);
            if g.players.iter().all(|p| p.passed) {
                g.expire_offers();
            }
            g.start_buy(seat);
        },
    }

    /// Finish Buy. When your Buy turn is done, play resumes with the next faction
    /// still in Operations. You cannot return to Operations this round. Any bank rate
    /// your exchange cards improved ends with your Buy turn.
    FinishBuy {
        section: "buy",
        condition: |g, seat| g.buying(seat),
        effect: |g, seat| {
            g.players[seat].exchange.clear();
            g.round.phase = Phase::Operations;
            g.end_turn();
        },
    }

    /// Hourglass of Two Suns. Once per round, play {card} as an action on your
    /// Operations turn. It ends your turn, then you take {bonus_turns} bonus turns in
    /// a row, each limited to {bonus_turn_limit} card, though ordinary turns have no
    /// limit. A movement card may be a bonus turn's only action.
    Hourglass {
        section: "relic-chains",
        card: Card::Relic(Relic::HourglassOfTwoSuns),
        condition: |g, seat| {
            g.may_act(seat) && g.players[seat].hourglass_round != Some(g.round.number)
        },
        effect: |g, seat| {
            g.players[seat].hourglass_round = Some(g.round.number);
            g.grant_bonus_turns(seat, g.n().bonus_turns);
            g.end_turn();
        },
    }

    /// Finish building. After Construct II's or III's first build, you may stop
    /// instead of paying for a second, even if you could afford one. The card counts
    /// as one action.
    FinishBuild {
        section: "construct-two-builds",
        chapter: Chapter::Cards,
        condition: |g, seat| g.between_builds(seat),
        effect: |g, _| {
            g.pending_build = None;
            g.complete(Then::CountAction);
        },
    }

    /// Finish terraforming. After Matter Creation's first hex, you may stop instead of
    /// adding a second. The card counts as one action.
    FinishTerraform {
        section: "matter-creation",
        chapter: Chapter::Cards,
        condition: |g, seat| g.between_hexes(seat),
        effect: |g, _| {
            g.pending_hex = None;
            g.complete(Then::CountAction);
        },
    }

    /// Draw with Construct III. On your Operations turn you may play {card} only to
    /// draw {level_three_draw} card: no build, no payment, and no second build. That
    /// spends the card and one action. You draw nothing if your deck and discard are
    /// both empty. No other Construct card has this choice.
    ConstructDraw {
        section: "construct-three-draw",
        chapter: Chapter::Cards,
        card: Card::ConstructThree,
        condition: |g, seat| g.may_act(seat),
        effect: |g, seat| g.draw(seat, g.n().level_three_draw),
    }

    /// Folded Warehouse. As an Operations action, play {card}: raise each resource's
    /// limit by {warehouse_limits}, none above {max_limit}, then draw
    /// {warehouse_draw} cards. It stays in play until cleanup, and you may play it
    /// again in a later round.
    FoldedWarehouse {
        section: "alien-relics",
        chapter: Chapter::Cards,
        card: Card::Relic(Relic::FoldedWarehouse),
        condition: |g, seat| g.may_act(seat),
        effect: |g, seat| {
            g.raise_each_limit(seat, g.n().warehouse_limits);
            g.draw(seat, g.n().warehouse_draw);
        },
    }

    /// Omniscient Chorus. As an Operations action, play {card}: privately locate
    /// every remaining relic, draw {chorus_draw} card, then permanently trash
    /// {card}. Located signals do not survey hidden moons.
    OmniscientChorus {
        section: "alien-relics",
        chapter: Chapter::Cards,
        card: Card::Relic(Relic::OmniscientChorus),
        condition: |g, seat| g.may_act(seat),
        effect: |g, seat| {
            g.trash_played(seat);
            for (cluster, _) in g.remaining_relics() {
                g.locate(seat, cluster);
            }
            g.draw(seat, g.n().chorus_draw);
        },
    }
}

crate::orders! {
    /// Found a Colony. Play {card} on the center hex of a world in nobody's Colony,
    /// where you have a Settler, and pay {cost}. The Settler is used up and the world
    /// is yours: its Colony scores {colony_prestige} Prestige while you hold it. {card}
    /// is trashed after success; a failed attempt keeps it. Genesis Charter gives this
    /// order on its own terms, as its card says.
    Colonize {
        section: "colonies",
        card: Card::Colonize,
        cost: Cost::FREE.life(3),
        condition: |g, seat, &Play { hex, .. }| {
            g.is_world_center(hex)
                && g.site(hex).is_some_and(|s| s.owner.is_none() && !s.has_building())
                && g.units(hex, seat).settler > 0
        },
        effect: |g, seat, &Play { hex, ref card, .. }| {
            let card = g.card_of(seat, card).expect("the card played is in play");
            if !g.keeps_settler(card) {
                g.use_up(hex, seat, Unit::Settler);
            }
            g.award_prestige(seat, g.colony_gain(card));
            g.found_colony(hex, seat);
            if card == Card::Colonize {
                g.trash_played(seat);
            }
        },
    }

    /// Capture a Colony. Play {card} on the center of another faction's Colony, with no
    /// enemy ships or enemy Shipyard there, where you have a Settler and at least one
    /// Fleet, and pay {cost}. The Settler is used up and the Fleet stays. Only the
    /// center changes owner, and it gains a conquest marker: every other building keeps
    /// its owner. The whole Colony is now yours, with every hex and full ring Terraform
    /// added to it, and no part of it can be captured alone. It scores you
    /// {colony_prestige} Prestige. An upgraded Colony loses its upgrade. A faction's
    /// home world can never be captured. A Settler alone cannot capture, and neither can
    /// a card that colonizes on its own terms: Genesis Charter needs the Fleet too.
    /// {card} is trashed after success.
    Capture {
        section: "colonies",
        card: Card::Colonize,
        cost: Cost::FREE.life(1),
        condition: |g, seat, &Play { hex, .. }| {
            let units = g.units(hex, seat);
            g.is_world_center(hex)
                && g.site(hex).is_some_and(|s| {
                    s.owner.is_some_and(|o| o != seat) && !g.clusters[s.cluster].home
                })
                && !g.hostile(hex, seat)
                && units.settler > 0
                && units.fleet > 0
        },
        effect: |g, seat, &Play { hex, ref card, .. }| {
            let card = g.card_of(seat, card).expect("the card played is in play");
            if !g.keeps_settler(card) {
                g.use_up(hex, seat, Unit::Settler);
            }
            g.award_prestige(seat, g.colony_gain(card));
            g.capture_colony(hex, seat);
            if card == Card::Colonize {
                g.trash_played(seat);
            }
        },
    }

    /// Build a Harvester. Play {card} and pay {cost}. Build it on any empty, unowned
    /// hex of a Colony you hold; the hex becomes yours. On an empty hex you already
    /// own, you may build too, even in a Colony you do not hold. After capturing a
    /// Colony you may instead replace another faction's Harvester anywhere in it with
    /// your own, at the same cost. Never on a moon. A Harvester produces
    /// {harvester_yield} of its hex's resource each round, in all.
    BuildHarvester {
        section: "building",
        card: Card::Construct,
        cost: Cost::FREE.matter(1).energy(1).data(1),
        condition: |g, seat, &Play { hex, .. }| {
            g.may_build_on_world(hex, seat) || g.enemy_harvester_on_held_world(hex, seat)
        },
        effect: |g, seat, &Play { hex, ref card, .. }| {
            g.build(hex, seat, Building::Harvester);
            g.built(seat, card);
        },
    }

    /// Build a Shipyard. Play {card} and pay {cost}. Build it where you could build
    /// a Harvester, in place of another faction's Harvester too, or on a moon you
    /// have surveyed, where you have a ship, that nobody owns, with no building and
    /// no enemy ships or Shipyard; a moon needs no Colony. The hex becomes yours.
    /// A Shipyard commissions units. If enemy ships are on the hex, they attack the
    /// new Shipyard at once, and it defends with your units there. If more than one
    /// other faction has ships there, only the one in the earliest seat attacks.
    BuildShipyard {
        section: "building",
        card: Card::Construct,
        cost: Cost::FREE.matter(2).energy(2).data(1),
        condition: |g, seat, &Play { hex, .. }| {
            g.may_build_on_world(hex, seat)
                || g.enemy_harvester_on_held_world(hex, seat)
                || g.may_build_on_moon(hex, seat)
        },
        effect: |g, seat, &Play { hex, ref card, .. }| {
            g.build(hex, seat, Building::Shipyard);
            g.defend_if_hostile(hex, seat);
            g.built(seat, card);
        },
    }

    /// Commission a Settler. Play {card} and pay {cost} at a Shipyard you own. The
    /// Settler joins your units on that hex and brings a Colonize card into your
    /// discard; the price covers it, and it is not a purchase. You may have at most
    /// {settler_limit} Settlers on the map. If enemy ships are on the hex, the new
    /// Settler attacks at once.
    CommissionSettler {
        section: "building",
        card: Card::Construct,
        cost: Cost::FREE.matter(1).life(2),
        condition: |g, seat, &Play { hex, .. }| {
            g.owns_shipyard(hex, seat) && g.count(seat, Unit::Settler) < g.n().settler_limit
        },
        effect: |g, seat, &Play { hex, ref card, .. }| {
            g.commission(hex, seat, Unit::Settler);
            g.gain(seat, Card::Colonize);
            g.built(seat, card);
        },
    }

    /// Commission an Explorer. Play {card} and pay {cost} at a Shipyard you own.
    /// The Explorer joins your units on that hex and brings a Probe / Excavate card
    /// into your discard; the price covers it. You may have at most
    /// {explorer_limit} Explorers on the map, and once the map's last relic is
    /// excavated nobody may commission another. If enemy ships are on the hex, the
    /// new Explorer attacks at once.
    CommissionExplorer {
        section: "building",
        card: Card::Construct,
        cost: Cost::FREE.energy(1).data(2),
        condition: |g, seat, &Play { hex, .. }| {
            g.owns_shipyard(hex, seat)
                && g.count(seat, Unit::Explorer) < g.n().explorer_limit
                && !g.remaining_relics().is_empty()
        },
        effect: |g, seat, &Play { hex, ref card, .. }| {
            g.commission(hex, seat, Unit::Explorer);
            g.gain(seat, Card::ProbeExcavate);
            g.built(seat, card);
        },
    }

    /// Commission a Fleet. Play {card} and pay {cost} at a Shipyard you own. The
    /// Fleet joins your units on that hex and brings no card. You may have any number
    /// of Fleets on the map, and at most {fleets_per_hex} on one hex. If enemy ships
    /// are on the hex, the new Fleet attacks at once.
    CommissionFleet {
        section: "building",
        card: Card::Construct,
        cost: Cost::FREE.matter(2).energy(2),
        condition: |g, seat, &Play { hex, .. }| {
            g.owns_shipyard(hex, seat) && g.units(hex, seat).fleet < g.n().fleets_per_hex
        },
        effect: |g, seat, &Play { hex, ref card, .. }| {
            g.commission(hex, seat, Unit::Fleet);
            g.built(seat, card);
        },
    }

    /// Move a group. Play {card} on a hex where you have units, and choose the group
    /// that moves: any number of your Settlers and Fleets there, or any number of
    /// your Explorers. Explorers never travel with combat ships. Units you leave
    /// behind stay put.
    ///
    /// The group moves at the speed of its slowest unit: Settlers {settler_speed},
    /// Fleets {fleet_speed}, Explorers {explorer_speed}. Move II and Move III add
    /// {move_two_bonus}, and a movement card its printed range. Move III also draws
    /// {level_three_draw} card as you play it, before the units move. Each step to a
    /// neighbouring hex costs {step_cost} movement,
    /// and no move leaves the board. At a table with the corner portal, the
    /// lower-left and upper-right corners are joined: crossing from an entrance to its
    /// paired exit costs {portal_cost} movement, and the group may keep moving after
    /// it. A group may also stay where it is, using no movement.
    ///
    /// A hex with enemy ships or an enemy Shipyard is hostile. The group may end its
    /// move there, which starts a battle, but never moves through it. A group that
    /// starts its move on a hostile hex may leave it. Only a group with a Fleet may enter
    /// a hostile hex: Settlers need one with them, and Explorers cannot go there, though
    /// units already there may stay and fight. A group may cross or stop on a
    /// hex another faction only owns, and pass through your own ships, but at most
    /// {fleets_per_hex} of your Fleets may share the hex where it stops.
    ///
    /// Ending a move on a world or moon surveys it for everyone. Movement must be
    /// your turn's only action: play it first, and your turn ends after it and any
    /// battle it starts. You cannot move after any other order on that turn. A turn
    /// without a Move may give any number of other orders, as your cards and
    /// resources allow.
    Move {
        section: "movement",
        card: Card::Move,
        cost: Cost::FREE,
        targets: Targets::Groups(|g, card, group| g.slowest_speed(group) + g.move_bonus(card)),
        condition: |g, seat, &Play { hex, group, ref card, .. }| {
            let card = g.card_of(seat, card).expect("the card played is in hand");
            group.is_some_and(|group| {
                g.first_action()
                    && g.fleets_after(seat, group, hex) <= g.n().fleets_per_hex
                    && !(g.avoids_hostile(card, group.units)
                        && hex != group.from
                        && g.hostile(hex, seat))
            })
        },
        effect: |g, seat, &Play { hex, group, ref card, .. }| {
            let group = group.expect("a Move names its group");
            let card = g.card_of(seat, card).expect("the card played is in play");
            g.draw(seat, g.starter_draw(card));
            g.relocate(seat, group, hex);
            g.survey(hex, seat);
            g.attack_if_hostile(hex, seat, group.from);
            g.complete(Then::EndTurn);
        },
    }

    /// Probe. Play {card} on a hex where you have an Explorer, anywhere on the map:
    /// you need not reach the world or moon first. It privately locates the nearest
    /// remaining relic you have not located, by ordinary hex distance, with ties
    /// broken in a fixed site order. Sites you already know are skipped, and another
    /// faction's signal is not yours. The Explorer
    /// stays, and {card} stays in play until cleanup. With no relic left for you to
    /// locate, Probe cannot be played: you keep the card and your action.
    Probe {
        section: "probe",
        card: Card::ProbeExcavate,
        cost: Cost::FREE,
        targets: Targets::Units,
        condition: |g, seat, &Play { hex, .. }| {
            g.units(hex, seat).explorer > 0 && g.nearest_unlocated_relic(seat, hex).is_some()
        },
        effect: |g, seat, &Play { hex, .. }| {
            let cluster = g.nearest_unlocated_relic(seat, hex).expect("a relic to locate");
            g.locate(seat, cluster);
        },
    }

    /// Excavate. Play {card} on the exact hex of a relic you have located, where you
    /// have an Explorer. It costs no resources. Choose one of the face-up relics and
    /// put it in your discard pile; its slot in the relic row refills at once from the
    /// relic deck, or with that deck empty, stays empty. The relic leaves the map, you
    /// gain {excavation_prestige} permanent Prestige, one of your Explorers there is
    /// used up, and {card} is trashed. Your other units there stay. Once no relic is
    /// left on the map, the cards still in the row and the deck leave the game.
    Excavate {
        section: "excavation",
        card: Card::ProbeExcavate,
        cost: Cost::FREE,
        targets: Targets::Relics,
        condition: |g, seat, &Play { hex, .. }| {
            g.site(hex).is_some_and(|s| s.relic && g.located(s.cluster, seat))
                && g.units(hex, seat).explorer > 0
        },
        effect: |g, seat, &Play { hex, ref pick, .. }| {
            let relic = pick.as_deref().expect("an Excavate takes a relic");
            g.excavate(seat, hex, relic);
            g.trash_played(seat);
        },
    }

    /// Worldseed. Play {card} on the center hex of a world nobody owns, with no
    /// Colony or building and nobody's units, and pay {cost}, the price of a Colony:
    /// found a Colony there without a Settler. Founding it surveys that world for
    /// everyone. It scores {colony_prestige} Prestige while you hold it. {card} stays
    /// in play until cleanup.
    Worldseed {
        section: "relic-targeting",
        card: Card::Relic(Relic::Worldseed),
        cost: Cost::FREE.life(3),
        condition: |g, _, &Play { hex, .. }| {
            g.is_world_center(hex)
                && g.site(hex).is_some_and(|s| s.owner.is_none() && !s.has_building())
                && g.seats().all(|seat| g.units(hex, seat).total() == 0)
        },
        effect: |g, seat, &Play { hex, .. }| {
            g.found_colony(hex, seat);
            g.survey(hex, seat);
        },
    }

    /// Upgrade a building. Play {card} on a building you own that has no upgrade yet.
    /// A Colony scores {upgrade_prestige} more Prestige, and the bank takes
    /// {exchange_rate} of one resource you choose for one of another, both while you
    /// hold it. Choose a resource none of your Colonies trades yet, while there is one.
    /// A Harvester produces {upgrade_production} more. Each unit you commission at an
    /// upgraded Shipyard costs {upgrade_ship_discount} less: a Settler in Life, an
    /// Explorer in Data, a Fleet in Energy. A building that is captured, destroyed or
    /// replaced loses its upgrade. {card} stays in play until cleanup.
    UpgradeBuilding {
        section: "upgrade-cards",
        card: Card::Design(DesignKind::UpgradeData),
        cost: Cost::FREE,
        targets: Targets::Buildings,
        condition: |g, seat, &Play { hex, .. }| {
            g.site(hex)
                .is_some_and(|s| s.owner == Some(seat) && s.has_building() && !s.improved)
        },
        effect: |g, _, &Play { hex, ref pick, .. }| {
            let named = pick.as_deref();
            let trade = named.and_then(|n| Resource::ALL.into_iter().find(|r| r.name() == n));
            g.improve(hex, trade);
        },
    }

    /// Terraform. Play {card} on an empty space of the board or a moon in the next ring
    /// around any world in your Colonies, whoever has ships there, and choose a
    /// resource: it becomes a hex of that resource in that world's Colony, like any
    /// other. The next ring is the first one around the world that is not full, and any
    /// of its spaces will do, in any order. If a space is in the next ring of two of
    /// your worlds, the one with fewer spaces left in it gets the hex, then the nearer
    /// one. Nothing crosses the corner portal.
    ///
    /// Close a full ring of hexes around a world in your Colony and it scores
    /// {ring_prestige} Prestige while you hold that Colony. The first ring is every
    /// space directly around the hexes of the world, the second every space around the
    /// first, and so on, {most_rings} at most; each full ring scores, and each world has
    /// rings of its own. Every space of a ring on the board, moons included, must be a
    /// hex added to that world. Spaces off the board do not count.
    ///
    /// Worlds never merge: a new hex may touch another world, held or not, and nothing
    /// happens. But another world's hex in a ring, a rival's or your own, ends that ring:
    /// it can no longer be filled, and no ring beyond it opens. Rings already full keep
    /// scoring.
    ///
    /// A terraformed moon keeps its relic, if it has one, for whoever excavates it,
    /// and your Shipyard there stays. You may not terraform a moon with another
    /// faction's Shipyard. A hidden moon in the space you fill is terraformed too, and
    /// surveyed for everyone.
    ///
    /// {card} stays in play until cleanup.
    Terraform {
        section: "terraform-cards",
        card: Card::Design(DesignKind::TerraformEnergy),
        cost: Cost::FREE,
        targets: Targets::Spaces,
        condition: |g, seat, &Play { hex, .. }| g.terraform_world(hex, seat).is_some(),
        effect: |g, seat, &Play { hex, ref card, ref pick, .. }| {
            let named = pick.as_deref().expect("a Terraform names a resource");
            let resource = Resource::ALL.into_iter().find(|r| r.name() == named);
            g.terraform(hex, seat, resource.expect("a resource's name"));
            g.terraformed(seat, card);
        },
    }
}

crate::decisions! {
    /// Escape. In the escapes, a side may move some or all of its Explorers to one
    /// adjacent hex on the map free of enemy ships and Shipyards, paying
    /// {escape_cost} Energy per Explorer. Explorers do not use the places of the
    /// {fleets_per_hex} Fleets a hex may hold. Ships left behind fight. Without the
    /// Energy or a safe hex, your Explorers stay. This is the only paid escape. It
    /// is not a Move, but it still surveys a world or moon it reaches.
    Escape {
        section: "explorer-escape",
        options: |g, seat| match g.deciding(seat, Stage::Escapes) {
            Some(role) => g.escape_routes(role),
            None => vec![],
        },
        effect: |g, seat, choice| {
            if let &Choice::Escape { to, explorers } = choice {
                g.escape(seat, to, explorers);
            }
            g.done_escaping(seat);
        },
    }

    /// Stay. A side that could escape may instead keep all its Explorers in the
    /// battle.
    Stay {
        section: "explorer-escape",
        options: |g, seat| match g.deciding(seat, Stage::Escapes) {
            Some(_) => vec![Choice::Stay],
            None => vec![],
        },
        effect: |g, seat, _| g.done_escaping(seat),
    }

    /// Commit a tactic. Before each volley, each side privately commits one of the
    /// tactics it drew and still holds. Either side may commit first. You can see
    /// whether your opponent has committed, never what. Each tactic is used once in a
    /// battle, unless War-Song of the Hollow Stars recovers it. Once both have
    /// committed, the volley is fought.
    Commit {
        section: "combat-tactics",
        options: |g, seat| match g.deciding(seat, Stage::Volleys) {
            Some(role) => g.tactics_left(role).into_iter().map(Choice::Commit).collect(),
            None => vec![],
        },
        effect: |g, seat, choice| {
            if let &Choice::Commit(tactic) = choice {
                g.commit(seat, tactic);
            }
            if g.both_committed() {
                g.run(StepKind::Volley);
            }
        },
    }

    /// Carry on. In the opening or after-battle window, a side may carry on instead of
    /// playing a relic. It keeps its cards, and its window closes for the battle.
    CarryOn {
        section: "relic-timing",
        options: |g, seat| {
            let open = g.deciding(seat, Stage::Opening).or(g.deciding(seat, Stage::Aftermath));
            open.map(|_| vec![Choice::CarryOn]).unwrap_or_default()
        },
        effect: |g, seat, _| {
            let battle = g.battle_mut();
            let opening = battle.stage == Stage::Opening;
            let role = battle.role_of(seat).expect("the seat fights");
            let side = battle.side_mut(role);
            if opening {
                side.relics_done = true;
                g.run(StepKind::Opening);
            } else {
                side.aftermath_done = true;
                g.run(StepKind::Aftermath);
            }
        },
    }

    /// Crown of the Usurper. In the opening window, attacking or defending, play it to
    /// take one of the enemy's Fleets still fighting: it fights for you, and stays
    /// yours if it survives. You need fewer than {fleets_per_hex} of your Fleets on
    /// the battle hex. Taking it earns no Prestige. Destroying every enemy unit that
    /// remains still earns a decisive victory if one of them is a Fleet.
    CrownOfTheUsurper {
        section: "alien-relics",
        options: |g, seat| match g.deciding(seat, Stage::Opening) {
            Some(role) => g
                .opening_relics(role)
                .into_iter()
                .filter(|c| matches!(c, Choice::Crown { .. }))
                .collect(),
            None => vec![],
        },
        effect: |g, seat, choice| {
            if let Choice::Crown { card } = choice {
                g.into_play(seat, card);
                g.crown(seat);
                g.run(StepKind::Opening);
            }
        },
    }

    /// Eclipse Regalia. In the opening window, play it to look at the tactics the enemy
    /// drew, and take one of them for this battle.
    EclipseRegalia {
        section: "alien-relics",
        options: |g, seat| match g.deciding(seat, Stage::Opening) {
            Some(role) => g
                .opening_relics(role)
                .into_iter()
                .filter(|c| matches!(c, Choice::Eclipse { .. }))
                .collect(),
            None => vec![],
        },
        effect: |g, seat, choice| {
            if let Choice::Eclipse { card } = choice {
                g.into_play(seat, card);
                g.eclipse(seat);
            }
        },
    }

    /// Take a tactic. Once Eclipse Regalia has shown your side the enemy's tactics,
    /// take one copy of any of them. Only your side may commit it this battle, and it
    /// returns after the battle. The battle waits until you choose.
    TakeTactic {
        section: "alien-relics",
        options: |g, seat| {
            let Some(battle) = &g.battle else {
                return vec![];
            };
            match battle.taking {
                Some(role) if battle.side(role).seat == seat => {
                    let held = g.tactics_left(role.other());
                    held.into_iter().map(Choice::Take).collect()
                }
                _ => vec![],
            }
        },
        effect: |g, seat, choice| {
            if let &Choice::Take(tactic) = choice {
                g.take_tactic(seat, tactic);
                g.run(StepKind::Opening);
            }
        },
    }

    /// Horizon Sail in defense. When attacked, in the opening window, the defender
    /// may play Horizon Sail to summon a group of its units to the battle hex from up
    /// to {horizon_reach} hexes away by ordinary hex distance, ignoring routes: any
    /// number of its Settlers and Fleets together, or of its Explorers. They defend
    /// with the rest, and at most {fleets_per_hex} of its Fleets may then stand on the
    /// hex.
    HorizonSailInDefense {
        section: "relic-targeting",
        options: |g, seat| match g.deciding(seat, Stage::Opening) {
            Some(role) => g
                .opening_relics(role)
                .into_iter()
                .filter(|c| matches!(c, Choice::Reinforce { .. }))
                .collect(),
            None => vec![],
        },
        effect: |g, seat, choice| {
            if let &Choice::Reinforce {
                ref card,
                from,
                units,
            } = choice
            {
                g.into_play(seat, card);
                g.reinforce(seat, from, units);
                g.run(StepKind::Opening);
            }
        },
    }

    /// War-Song of the Hollow Stars. Before committing your tactic for a volley, play
    /// it to recover one tactic your side has used this battle, so you may commit it
    /// again. A recovered tactic applies its effect again when replayed, Victory
    /// Doctrine's Prestige included. It stays in play until cleanup.
    WarSongOfTheHollowStars {
        section: "alien-relics",
        options: |g, seat| match g.deciding(seat, Stage::Volleys) {
            Some(role) => g
                .volley_relics(role)
                .into_iter()
                .filter(|c| matches!(c, Choice::WarSong { .. }))
                .collect(),
            None => vec![],
        },
        effect: |g, seat, choice| {
            if let &Choice::WarSong { ref card, tactic } = choice {
                g.into_play(seat, card);
                g.war_song(seat, tactic);
            }
        },
    }

    /// The Silent Hour. Before committing your tactic for a volley, play it: your side
    /// takes no damage that volley, even from hits no tactic blocks or that land first,
    /// and attacks as usual. It stays in play until cleanup.
    TheSilentHour {
        section: "alien-relics",
        options: |g, seat| match g.deciding(seat, Stage::Volleys) {
            Some(role) => g
                .volley_relics(role)
                .into_iter()
                .filter(|c| matches!(c, Choice::Silence { .. }))
                .collect(),
            None => vec![],
        },
        effect: |g, seat, choice| {
            if let Choice::Silence { card } = choice {
                g.into_play(seat, card);
                g.silence(seat);
            }
        },
    }

    /// Phoenix Crucible. After the battle, play it to rebuild any or all of the ships
    /// your side lost in that battle, for free, at one of your Shipyards free of
    /// enemy ships, anywhere on the map. Your unit limits apply, and at most
    /// {fleets_per_hex} of your Fleets may then stand there. Restoring ships is not
    /// commissioning: they bring no cards, and change neither the battle's outcome
    /// nor its score. The ships your side lost are those destroyed fighting on it: a
    /// Fleet you took with Crown of the Usurper counts, and one taken from you does
    /// not.
    PhoenixCrucible {
        section: "alien-relics",
        options: |g, seat| match g.deciding(seat, Stage::Aftermath) {
            Some(role) => g.aftermath_relics(role),
            None => vec![],
        },
        effect: |g, seat, choice| {
            if let &Choice::Phoenix {
                ref card,
                to,
                units,
            } = choice
            {
                g.into_play(seat, card);
                g.phoenix(seat, to, units);
                g.run(StepKind::Aftermath);
            }
        },
    }

    /// Convert a card. Only level I starters convert: a Move gives
    /// {conversion_yield} Energy and a Construct {conversion_yield} Matter, and the
    /// card goes into play. No other card converts. Converting is free: it costs no
    /// action and draws no card. Convert any time in Operations or Buy, even on
    /// another faction's turn, but not while a battle is fought. A card whose resource
    /// does not fit under your limit cannot be converted: it stays in your hand.
    Convert {
        section: "orders",
        chapter: Chapter::Market,
        options: |g, seat| {
            if !g.may_manage(seat) {
                return vec![];
            }
            g.players[seat]
                .hand
                .iter()
                .filter(|h| g.conversion_fits(seat, h.card))
                .map(|h| Choice::Convert { card: h.id.clone() })
                .collect()
        },
        effect: |g, seat, choice| {
            if let Choice::Convert { card } = choice {
                let held = g.players[seat].hand.iter().find(|h| h.id == *card);
                let resource = held.and_then(|h| h.card.converts_to());
                let resource = resource.expect("a convertible card");
                g.convert_card(seat, card, resource);
            }
        },
    }

    /// Trade with the bank. Give {bank_rate} of one resource for one of a different
    /// resource, as often as you can pay; a resource your exchange card improved, or
    /// one your upgraded Colony trades, costs only {exchange_rate}. It is free, any
    /// time in Operations or Buy, even on another faction's turn, but not while a
    /// battle is fought. Whatever you receive above its limit is lost.
    BankExchange {
        section: "trade",
        chapter: Chapter::Market,
        options: |g, seat| {
            if !g.may_manage(seat) {
                return vec![];
            }
            let held = g.players[seat].resources;
            let mut deals = vec![];
            for give in Resource::ALL {
                for get in Resource::ALL.into_iter().filter(|&get| get != give) {
                    if held.get(give) >= g.bank_rate(seat, give) {
                        deals.push(Choice::Bank { give, get });
                    }
                }
            }
            deals
        },
        effect: |g, seat, choice| {
            if let &Choice::Bank { give, get } = choice {
                let rate = g.bank_rate(seat, give);
                *g.players[seat].resources.get_mut(give) -= rate;
                let mut gain = Resources::FREE;
                *gain.get_mut(get) = 1;
                g.collect(seat, gain);
            }
        },
    }

    /// Discard resources. On your own turn in Operations or Buy, you may discard as
    /// many of your resources as you like, one resource at a time, except during a
    /// battle. It costs no action.
    DiscardResources {
        section: "resources",
        chapter: Chapter::Market,
        options: |g, seat| {
            if !g.may_manage(seat) || g.round.active != seat {
                return vec![];
            }
            let held = g.players[seat].resources;
            Resource::ALL
                .into_iter()
                .flat_map(|resource| {
                    (1..=held.get(resource)).map(move |amount| Choice::Discard { resource, amount })
                })
                .collect()
        },
        effect: |g, seat, choice| {
            if let &Choice::Discard { resource, amount } = choice {
                *g.players[seat].resources.get_mut(resource) -= amount;
            }
        },
    }

    /// Buy a market card. On your Buy turn, buy any of the face-up market cards you
    /// can afford, paying each price separately; there is no purchase limit. A
    /// bought card's slot refills at once from the same row's deck, so you may buy
    /// the new card too. When a row's deck is empty, its slot stays empty: no card
    /// moves in from another row. A bought military card joins your military deck when
    /// the next round begins; every other card enters your discard. A Wonder gives its
    /// Prestige the moment you buy it.
    BuyCard {
        section: "market",
        chapter: Chapter::Market,
        options: |g, seat| {
            if !g.buying(seat) {
                return vec![];
            }
            let held = g.players[seat].resources;
            g.market
                .face_up()
                .into_iter()
                .filter(|card| {
                    Game::design_of(card)
                        .is_some_and(|design| held.covers(&g.rules.design(design).cost))
                })
                .map(|card| Choice::Buy {
                    card: card.id.clone(),
                })
                .collect()
        },
        effect: |g, seat, choice| {
            if let Choice::Buy { card } = choice {
                g.buy_card(seat, card);
            }
        },
    }

    /// Buy a Capacity Module. On your Buy turn, buy one from the supply the table
    /// shares, for {module_price} of each resource however many you own; it enters
    /// your discard. Buy several if you can pay. Once all four of your limits are
    /// {max_limit}, you cannot buy more, and once the supply of {module_supply} runs
    /// out, nobody can. A module is not a market card: it uses no market slot and
    /// refills none.
    BuyModule {
        section: "capacity-module",
        chapter: Chapter::Market,
        options: |g, seat| {
            let price = Cost::each(g.n().module_price);
            let may = g.buying(seat)
                && g.room(seat).total() > 0
                && g.market.modules > 0
                && g.players[seat].resources.covers(&price);
            if may { vec![Choice::BuyModule] } else { vec![] }
        },
        effect: |g, seat, _| {
            g.spend(seat, &Cost::each(g.n().module_price));
            g.market.modules -= 1;
            g.gain(seat, Card::CapacityModule);
        },
    }

    /// Buy a starter. On your Buy turn, buy a level I Move for {move_price} Energy or
    /// a level I Construct for {construct_price} Matter, as many as you can pay for;
    /// each enters your discard. They are always for sale: they use no market slot
    /// and never run out. A bought starter converts and upgrades as the ones you
    /// began with do.
    BuyStarter {
        section: "buy",
        chapter: Chapter::Market,
        options: |g, seat| {
            if !g.buying(seat) {
                return vec![];
            }
            let held = g.players[seat].resources;
            g.starter_prices()
                .into_iter()
                .filter(|(_, price)| held.covers(price))
                .map(|(card, _)| Choice::BuyStarter(card))
                .collect()
        },
        effect: |g, seat, choice| {
            if let &Choice::BuyStarter(card) = choice {
                let prices = g.starter_prices();
                let price = prices.iter().find(|(sold, _)| *sold == card);
                let (_, price) = price.expect("a starter for sale");
                g.spend(seat, price);
                g.gain(seat, card);
            }
        },
    }

    /// Play a Capacity Module. On an Operations turn, as your action, split
    /// {module_points} capacity points among your limits, taking none above
    /// {max_limit}. If fewer points fit across all four limits, assign only those.
    /// The module goes to your Storage pile, which is never drawn, discarded or
    /// trashed, and its points last the whole game.
    PlayModule {
        section: "storage-allocation",
        chapter: Chapter::Market,
        options: |g, seat| {
            if !g.may_act(seat) {
                return vec![];
            }
            let splits = g.allocations(seat, g.n().module_points);
            let mut deals = vec![];
            for held in g.players[seat].hand.iter().filter(|h| h.card == Card::CapacityModule) {
                deals.extend(splits.iter().map(|&points| Choice::Expand {
                    card: held.id.clone(),
                    points,
                }));
            }
            deals
        },
        effect: |g, seat, choice| {
            if let &Choice::Expand { ref card, points } = choice {
                g.into_play(seat, card);
                let card = g.players[seat].in_play.pop().expect("the module was played");
                g.players[seat].storage.push(Stored { card, points });
                g.raise_limits(seat, points);
                g.complete(Then::CountAction);
            }
        },
    }

    /// Upgrade a starter. On your Buy turn, pay {upgrade_price} of any one resource
    /// to raise a level I starter to level II, or {top_upgrade_price} to raise a
    /// level II starter to level III. Your starters are your Move and Construct
    /// cards, those you bought included, in your hand, discard or in play. An upgrade
    /// is not a purchase and draws no card, and an upgraded starter never converts.
    Upgrade {
        section: "buy",
        chapter: Chapter::Market,
        options: |g, seat| {
            if !g.buying(seat) {
                return vec![];
            }
            let player = &g.players[seat];
            let mut deals = vec![];
            let starters = player.hand.iter().chain(&player.discard).chain(&player.in_play);
            for held in starters.filter(|h| h.card.upgraded().is_some()) {
                let price = match held.card.level() {
                    Some(1) => g.n().upgrade_price,
                    _ => g.n().top_upgrade_price,
                };
                for pay in Resource::ALL.into_iter().filter(|&r| player.resources.get(r) >= price) {
                    deals.push(Choice::Upgrade {
                        card: held.id.clone(),
                        pay,
                    });
                }
            }
            deals
        },
        effect: |g, seat, choice| {
            if let &Choice::Upgrade { ref card, pay } = choice {
                let n = *g.n();
                let held = g.starter_mut(seat, card).expect("an upgraded starter");
                let price = match held.card.level() {
                    Some(1) => n.upgrade_price,
                    _ => n.top_upgrade_price,
                };
                held.card = held.card.upgraded().expect("a starter below level III");
                *g.players[seat].resources.get_mut(pay) -= price;
            }
        },
    }

    /// Trash a card. On your Buy turn, pay {trash_price} of any one resource to
    /// remove a card from the game, as often as you can pay. It must have been in
    /// your hand, discard or in play when your Buy turn began, and still be there:
    /// not a card you gained, drew or discarded during this Buy turn, or put into
    /// play during it. You may trash your battle cards too, the basic tactics included,
    /// while you keep more than the {battle_draw} a battle draws. A military card bought
    /// during this Buy turn counts toward them, but cannot be trashed yet. A trashed
    /// battle card leaves your battle deck when the next round begins. Your Storage pile
    /// is never trashed.
    Trash {
        section: "buy",
        chapter: Chapter::Market,
        options: |g, seat| {
            if !g.buying(seat) {
                return vec![];
            }
            let held = g.players[seat].resources;
            let price = g.n().trash_price;
            let mut deals = vec![];
            for card in g.trashable(seat) {
                for pay in Resource::ALL.into_iter().filter(|&r| held.get(r) >= price) {
                    deals.push(Choice::Trash {
                        card: card.id.clone(),
                        pay,
                    });
                }
            }
            for tactic in g.trashable_tactics(seat) {
                for pay in Resource::ALL.into_iter().filter(|&r| held.get(r) >= price) {
                    deals.push(Choice::TrashTactic { tactic, pay });
                }
            }
            deals
        },
        effect: |g, seat, choice| {
            let price = g.n().trash_price;
            if let &Choice::Trash { ref card, pay } = choice {
                *g.players[seat].resources.get_mut(pay) -= price;
                g.trash_card(seat, card);
            } else if let &Choice::TrashTactic { tactic, pay } = choice {
                *g.players[seat].resources.get_mut(pay) -= price;
                g.trash_tactic(seat, tactic);
            }
        },
    }

    /// Play an exchange card. Play one from your hand as your Operations action, or
    /// free on your own Buy turn, and choose a resource you have not chosen this turn.
    /// Until your Buy turn ends, the bank takes {exchange_rate} of it for one of a
    /// different resource, also between your Operations actions and off turn. The card
    /// stays in play until cleanup. A second copy needs a different resource, and a
    /// resource your upgraded Colony trades cannot be chosen.
    PlayExchange {
        section: "exchange-orders",
        chapter: Chapter::Market,
        options: |g, seat| {
            let operations = g.round.phase == Phase::Operations && g.may_act(seat);
            if !operations && !g.buying(seat) {
                return vec![];
            }
            let player = &g.players[seat];
            let mut deals = vec![];
            for held in &player.hand {
                let Some(design) = Game::design_of(held) else {
                    continue;
                };
                if g.rules.design(design).exchange() {
                    for resource in Resource::ALL {
                        let improved = player.exchange.contains(&resource);
                        if !improved && !g.colony_trades(seat, resource) {
                            let card = held.id.clone();
                            deals.push(Choice::Exchange { card, resource });
                        }
                    }
                }
            }
            deals
        },
        effect: |g, seat, choice| {
            if let &Choice::Exchange { ref card, resource } = choice {
                g.into_play(seat, card);
                g.players[seat].exchange.push(resource);
                if g.round.phase == Phase::Operations {
                    g.complete(Then::CountAction);
                }
            }
        },
    }

    /// Offer a trade. Once per round, as your Operations action, offer from one up
    /// to {offer_most} of one resource for one up to {offer_most} of a different
    /// resource to the other factions. You must hold what you offer, but it is not
    /// set aside. At least one other faction must still be taking Operations turns,
    /// and a bonus turn from Hourglass of Two Suns cannot offer one.
    Offer {
        section: "trade",
        chapter: Chapter::Market,
        options: |g, seat| {
            let others = g.seats().any(|other| other != seat && !g.players[other].passed);
            if !g.may_act(seat) || g.players[seat].trade_used || g.in_bonus_turn(seat) || !others
            {
                return vec![];
            }
            let most = g.n().offer_most;
            let held = g.players[seat].resources;
            let mut deals = vec![];
            for give in Resource::ALL {
                for get in Resource::ALL.into_iter().filter(|&get| get != give) {
                    for give_amount in 1..=most.min(held.get(give)) {
                        for get_amount in 1..=most {
                            deals.push(Choice::Offer(Terms {
                                give,
                                give_amount,
                                get,
                                get_amount,
                            }));
                        }
                    }
                }
            }
            deals
        },
        effect: |g, seat, choice| {
            if let &Choice::Offer(terms) = choice {
                g.post_offer(seat, terms);
                g.complete(Then::CountAction);
            }
        },
    }

    /// Accept an offer. On your own Operations turn, accept another faction's open
    /// offer of this round that you have not answered. It is free. The first
    /// acceptance settles the trade, as long as both sides still hold what they give
    /// and have room for what they receive. A faction that had passed when the offer
    /// was made cannot answer it.
    Accept {
        section: "trade",
        chapter: Chapter::Market,
        options: |g, seat| {
            g.offers
                .iter()
                .filter(|o| g.may_answer(seat, o) && g.trade_settles(seat, o))
                .map(|o| Choice::Accept(o.id))
                .collect()
        },
        effect: |g, seat, choice| {
            if let &Choice::Accept(id) = choice {
                g.accept_offer(seat, id);
            }
        },
    }

    /// Reject an offer. On your own Operations turn, reject another faction's open
    /// offer of this round that you have not answered. It is free. Once every
    /// faction still in Operations when the offer was made has rejected it, the
    /// offer closes.
    Reject {
        section: "trade",
        chapter: Chapter::Market,
        options: |g, seat| {
            g.offers
                .iter()
                .filter(|o| g.may_answer(seat, o))
                .map(|o| Choice::Reject(o.id))
                .collect()
        },
        effect: |g, seat, choice| {
            if let &Choice::Reject(id) = choice {
                g.reject_offer(seat, id);
                let offer = g.offer_mut(id);
                if offer.status == Status::Open && !offer.answers.contains(&Answer::Pending) {
                    offer.status = Status::Rejected;
                }
            }
        },
    }

    /// Withdraw an offer. On your own Operations turn, withdraw your open offer. You
    /// still cannot offer another that round.
    Withdraw {
        section: "trade",
        chapter: Chapter::Market,
        options: |g, seat| {
            if !g.taking_turn(seat) {
                return vec![];
            }
            g.offers
                .iter()
                .filter(|o| o.from == seat && o.status == Status::Open)
                .map(|o| Choice::Withdraw(o.id))
                .collect()
        },
        effect: |g, _, choice| {
            if let &Choice::Withdraw(id) = choice {
                g.offer_mut(id).status = Status::Withdrawn;
            }
        },
    }

    /// Play a card. As an Operations action, play a market card that has an effect
    /// of its own, as its card says: a draw card, Cargo Expansion, Hyperspace Vaults
    /// or Ascendancy Codex. Raise your limits as it says, none above {max_limit},
    /// gain its Prestige, then draw. It stays in play until cleanup, unless it trashes
    /// itself. Whenever you must draw from an empty deck, shuffle your discard pile
    /// into a new deck; with both empty, draw no more.
    PlayCard {
        section: "cards",
        chapter: Chapter::Cards,
        options: |g, seat| {
            if !g.may_act(seat) {
                return vec![];
            }
            g.players[seat]
                .hand
                .iter()
                .filter(|h| matches!(g.design_gives(h.card), Gives::Effect { .. }))
                .map(|h| Choice::Play { card: h.id.clone() })
                .collect()
        },
        effect: |g, seat, choice| {
            if let Choice::Play { card } = choice {
                let held = g.card_of(seat, card).expect("a played card is in hand");
                let Gives::Effect {
                    limits,
                    prestige,
                    draw,
                    trash,
                } = g.design_gives(held)
                else {
                    return;
                };
                g.into_play(seat, card);
                if trash {
                    g.trash_from_play(seat, card);
                }
                g.raise_each_limit(seat, limits);
                g.award_prestige(seat, prestige);
                g.draw(seat, draw);
                g.complete(Then::CountAction);
            }
        },
    }

    /// Build again. After Construct II's or III's first build, you may pay for one
    /// more: any legal ship, structure and site, even the same Shipyard, at its full
    /// price. A card's discount applies to its first build only. Until you build
    /// again or finish, you may convert, trade with the bank, discard, accept or
    /// reject an offer, or withdraw your own, but take no other action, end your turn
    /// or pass. If the first build starts a battle, the battle is fought before you
    /// choose. Both builds are one action.
    SecondBuild {
        section: "construct-two-builds",
        chapter: Chapter::Cards,
        options: |g, seat| g.second_builds(seat),
        effect: |g, seat, choice| {
            if let &Choice::SecondBuild { order, hex } = choice {
                g.second_build(seat, order, hex);
                g.complete(Then::CountAction);
            }
        },
    }

    /// Terraform again. After Matter Creation's first hex, you may add one more, by the
    /// same rules: if the first fills a ring, the second may start the next. Its
    /// resource may differ. Until you add it or finish, you may convert, trade with the
    /// bank, discard, accept or reject an offer, or withdraw your own, but take no other
    /// action, end your turn or pass. With no space left for a second hex, the card is
    /// finished after one. Both hexes are one action.
    SecondHex {
        section: "matter-creation",
        chapter: Chapter::Cards,
        options: |g, seat| g.second_hexes(seat),
        effect: |g, seat, choice| {
            if let &Choice::SecondHex { hex, resource } = choice {
                g.pending_hex = None;
                g.terraform(hex, seat, resource);
                g.complete(Then::CountAction);
            }
        },
    }

    /// Echoes of the First Dawn. As an Operations action, play it to return up to
    /// {echoes_returns} other cards from your In play pile to your hand, or none.
    /// Upgraded starters and relics may return, never Echoes itself, a card in your
    /// Storage pile or one in your discard. Echoes stays in play. It reaches cards in
    /// play, which no draw can: a level I starter it returns may be converted again.
    EchoesOfTheFirstDawn {
        section: "relic-chains",
        chapter: Chapter::Cards,
        options: |g, seat| {
            if !g.may_act(seat) {
                return vec![];
            }
            let player = &g.players[seat];
            let mut ids: Vec<String> = player.in_play.iter().map(|h| h.id.clone()).collect();
            ids.sort();
            let echoes = Card::Relic(Relic::EchoesOfTheFirstDawn);
            let mut choices = vec![];
            for held in player.hand.iter().filter(|h| h.card == echoes) {
                for returned in Game::choices_of(&ids, g.n().echoes_returns) {
                    choices.push(Choice::Echoes {
                        card: held.id.clone(),
                        returned,
                    });
                }
            }
            choices
        },
        effect: |g, seat, choice| {
            if let Choice::Echoes { card, returned } = choice {
                g.into_play(seat, card);
                for id in returned {
                    g.return_to_hand(seat, id);
                }
                g.complete(Then::CountAction);
            }
        },
    }

    /// Starfarer's Compass. As your turn's only action, play it to move any number of
    /// your Explorers from one hex directly to a remaining relic site you have
    /// located, however far: routes and distance do not matter. Arriving surveys a
    /// world or moon as usual and never excavates. It cannot reach a hostile hex. Your
    /// turn ends after it.
    StarfarersCompass {
        section: "relic-targeting",
        chapter: Chapter::Cards,
        options: |g, seat| {
            if !g.may_act(seat) || !g.first_action() {
                return vec![];
            }
            let sites: Vec<Hex> = g
                .remaining_relics()
                .into_iter()
                .filter(|&(cluster, hex)| g.located(cluster, seat) && !g.hostile(hex, seat))
                .map(|(_, hex)| hex)
                .collect();
            let compass = Card::Relic(Relic::StarfarersCompass);
            let mut choices = vec![];
            for held in g.players[seat].hand.iter().filter(|h| h.card == compass) {
                for (&(from, owner), units) in &g.units {
                    if owner != seat {
                        continue;
                    }
                    for units in units.groups().into_iter().filter(|u| u.explorer > 0) {
                        for &to in sites.iter().filter(|&&to| to != from) {
                            choices.push(Choice::Compass {
                                card: held.id.clone(),
                                from,
                                to,
                                units,
                            });
                        }
                    }
                }
            }
            choices
        },
        effect: |g, seat, choice| {
            if let &Choice::Compass {
                ref card,
                from,
                to,
                units,
            } = choice
            {
                g.into_play(seat, card);
                g.summon(seat, from, to, units);
                g.complete(Then::EndTurn);
            }
        },
    }

    /// Horizon Sail. As your turn's only action, play it to summon a group of your
    /// units to your ships, your Colony or your Shipyard on a world or moon hex,
    /// never your ships in open space, free of enemy ships
    /// and Shipyards. The group is any number of your Settlers and Fleets together,
    /// or of your Explorers, from up to {horizon_reach} hexes away by ordinary hex
    /// distance, ignoring routes and the corner portal; at most {fleets_per_hex} of
    /// your Fleets may then stand where it arrives, and arriving surveys a world or
    /// moon as usual. Your turn ends after it.
    HorizonSail {
        section: "relic-targeting",
        chapter: Chapter::Cards,
        options: |g, seat| {
            if !g.may_act(seat) || !g.first_action() {
                return vec![];
            }
            let hosts: Vec<Hex> = g
                .sites
                .iter()
                .filter(|&(&hex, site)| {
                    let yours = site.owner == Some(seat)
                        && (site.colony || site.building == Some(Building::Shipyard));
                    !g.hostile(hex, seat) && (g.units(hex, seat).total() > 0 || yours)
                })
                .map(|(&hex, _)| hex)
                .collect();
            let reach = g.n().horizon_reach;
            let sail = Card::Relic(Relic::HorizonSail);
            let mut choices = vec![];
            for held in g.players[seat].hand.iter().filter(|h| h.card == sail) {
                for (&(from, owner), units) in &g.units {
                    if owner != seat {
                        continue;
                    }
                    for units in units.groups() {
                        for &to in &hosts {
                            let room = g.units(to, seat).fleet + units.fleet <= g.n().fleets_per_hex;
                            if to != from && from.distance(to) <= reach && room {
                                choices.push(Choice::Horizon {
                                    card: held.id.clone(),
                                    from,
                                    to,
                                    units,
                                });
                            }
                        }
                    }
                }
            }
            choices
        },
        effect: |g, seat, choice| {
            if let &Choice::Horizon {
                ref card,
                from,
                to,
                units,
            } = choice
            {
                g.into_play(seat, card);
                g.summon(seat, from, to, units);
                g.complete(Then::EndTurn);
            }
        },
    }

    /// Gravity Scepter. As your turn's only action, play it to move any of another
    /// faction's units on one hex, of any kinds together, up to {gravity_reach} hexes
    /// by ordinary hex distance, ignoring routes. Land on an empty hex or one
    /// with your units, your Shipyard or both. Other buildings and other factions’
    /// units block the destination. They never change owner, and arriving surveys
    /// a world or moon as usual. Landing on your units or Shipyard starts a battle:
    /// the moved faction attacks, and you defend. Your turn ends after it and any
    /// battle it starts.
    GravityScepter {
        section: "relic-targeting",
        chapter: Chapter::Cards,
        options: |g, seat| {
            if !g.may_act(seat) || !g.first_action() {
                return vec![];
            }
            let (reach, radius) = (g.n().gravity_reach as i32, g.n().board_radius);
            let landing = |to: Hex| {
                to.on_board(radius)
                    && !g.site(to).is_some_and(|site| {
                        site.has_building()
                            && (site.building != Some(Building::Shipyard)
                                || site.owner != Some(seat))
                    })
                    && g.seats().all(|s| s == seat || g.units(to, s).total() == 0)
            };
            let scepter = Card::Relic(Relic::GravityScepter);
            let mut choices = vec![];
            for held in g.players[seat].hand.iter().filter(|h| h.card == scepter) {
                for (&(from, owner), units) in &g.units {
                    if owner == seat {
                        continue;
                    }
                    for dq in -reach..=reach {
                        for dr in -reach..=reach {
                            let to = Hex::new(from.q + dq, from.r + dr);
                            if to == from || from.distance(to) > reach as u32 || !landing(to) {
                                continue;
                            }
                            for units in units.mixed_groups() {
                                if g.units(to, owner).fleet + units.fleet <= g.n().fleets_per_hex {
                                    choices.push(Choice::Gravity {
                                        card: held.id.clone(),
                                        owner,
                                        from,
                                        to,
                                        units,
                                    });
                                }
                            }
                        }
                    }
                }
            }
            choices
        },
        effect: |g, seat, choice| {
            if let &Choice::Gravity {
                ref card,
                owner,
                from,
                to,
                units,
            } = choice
            {
                g.into_play(seat, card);
                g.summon(owner, from, to, units);
                g.complete(Then::EndTurn);
            }
        },
    }

    /// Keepers' Archive. As an Operations action, play it to buy one face-up market
    /// card for {keepers_discount} fewer resources in all, taken from resources in
    /// its price as you choose, none below zero; a card priced below that costs
    /// nothing. The card enters your discard as if bought, a military card joins your
    /// military deck, and a Wonder gives its Prestige; its row refills from its deck.
    KeepersArchive {
        section: "relic-purchases",
        chapter: Chapter::Cards,
        options: |g, seat| {
            if !g.may_act(seat) {
                return vec![];
            }
            let held = g.players[seat].resources;
            let keepers = Card::Relic(Relic::KeepersArchive);
            let mut choices = vec![];
            for card in g.players[seat].hand.iter().filter(|h| h.card == keepers) {
                for offer in Game::one_of_each(g.market.face_up().into_iter()) {
                    let design = Game::design_of(offer).expect("the market holds designs");
                    let price = g.rules.design(design).cost;
                    for discount in Game::discounts(&price, g.n().keepers_discount) {
                        let mut paid = price;
                        for r in Resource::ALL {
                            *paid.get_mut(r) -= discount.get(r);
                        }
                        if held.covers(&paid) {
                            choices.push(Choice::Keepers {
                                card: card.id.clone(),
                                purchase: offer.id.clone(),
                                discount,
                            });
                        }
                    }
                }
            }
            choices
        },
        effect: |g, seat, choice| {
            if let Choice::Keepers {
                card,
                purchase,
                discount,
            } = choice
            {
                g.into_play(seat, card);
                g.acquire(seat, purchase, *discount, false);
                g.complete(Then::CountAction);
            }
        },
    }

    /// Oracle of the Unmade. As an Operations action, play it to search the market
    /// rows' decks and buy one card from them at its printed price, never seeing the
    /// decks' order. Only a design with a copy left in a deck can be bought. A normal
    /// card enters your hand at once; a military card joins your military deck; a
    /// Wonder gives its Prestige.
    OracleOfTheUnmade {
        section: "relic-purchases",
        chapter: Chapter::Cards,
        options: |g, seat| {
            if !g.may_act(seat) {
                return vec![];
            }
            let held = g.players[seat].resources;
            let oracle = Card::Relic(Relic::OracleOfTheUnmade);
            let decks = g.market.decks.values().flatten();
            let designs = Game::one_of_each(decks);
            let mut choices = vec![];
            for card in g.players[seat].hand.iter().filter(|h| h.card == oracle) {
                for offer in &designs {
                    let design = Game::design_of(offer).expect("the market holds designs");
                    if held.covers(&g.rules.design(design).cost) {
                        choices.push(Choice::Oracle {
                            card: card.id.clone(),
                            purchase: offer.id.clone(),
                        });
                    }
                }
            }
            choices
        },
        effect: |g, seat, choice| {
            if let Choice::Oracle { card, purchase } = choice {
                g.into_play(seat, card);
                g.acquire(seat, purchase, Resources::FREE, true);
                g.complete(Then::CountAction);
            }
        },
    }

    /// Prismatic Reservoir. As an Operations action, play it to move capacity between
    /// your limits, keeping their total. You can play it only when at least one limit
    /// is above both {starting_limit} and what you hold of it.
    ///
    /// Draft the change a move at a time, no limit ending below {starting_limit} or
    /// what you hold of it, if more, or above {max_limit}; then confirm, or cancel and
    /// keep the card. Confirming plays it, as your action. Stored Capacity Modules
    /// keep their own splits.
    /// While you draft, play waits: nobody may convert, trade with the bank or discard
    /// until you confirm or cancel.
    PrismaticReservoir {
        section: "relic-capacity",
        chapter: Chapter::Cards,
        options: |g, seat| {
            match &g.draft {
                Some(draft) if draft.seat == seat => {
                    let mut choices = vec![Choice::Confirm, Choice::Cancel];
                    choices.extend(g.shifts(seat));
                    return choices;
                }
                Some(_) => return vec![],
                None => {}
            }
            let player = &g.players[seat];
            let spare = Resource::ALL
                .into_iter()
                .any(|r| player.limits.get(r) > g.reservoir_floor(seat, r));
            if !g.may_act(seat) || !spare {
                return vec![];
            }
            let reservoir = Card::Relic(Relic::PrismaticReservoir);
            player
                .hand
                .iter()
                .filter(|h| h.card == reservoir)
                .map(|h| Choice::Reservoir { card: h.id.clone() })
                .collect()
        },
        effect: |g, seat, choice| match choice {
            Choice::Reservoir { card } => {
                let limits = g.players[seat].limits;
                g.draft = Some(Draft {
                    seat,
                    card: card.clone(),
                    limits,
                });
            }
            &Choice::Shift { give, get, amount } => {
                let draft = g.draft.as_mut().expect("a draft is open");
                *draft.limits.get_mut(give) -= amount;
                *draft.limits.get_mut(get) += amount;
            }
            Choice::Confirm => {
                let draft = g.draft.take().expect("a draft is open");
                g.players[seat].limits = draft.limits;
                g.into_play(seat, &draft.card);
                g.complete(Then::CountAction);
            }
            Choice::Cancel => g.draft = None,
            _ => {}
        },
    }
}

crate::tactics! {
    /// Concentrated Fire. Deal {attack} hits per Fleet. Every battle deck holds
    /// {copies}.
    ConcentratedFire {
        section: "military-deck",
        copies: 2,
        attack: 3,
        shield: 0,
    }

    /// Defensive Screen. Block {shield} hits and deal {attack} hit per Fleet. Every
    /// battle deck holds {copies}.
    DefensiveScreen {
        section: "military-deck",
        copies: 2,
        attack: 1,
        shield: 4,
    }

    /// Flanking Maneuver. Deal {attack} hits per Fleet if the opponent plays Defensive
    /// Screen, which does not block them; otherwise none. Every battle deck holds
    /// {copies}.
    FlankingManeuver {
        section: "military-deck",
        copies: 2,
        attack: 6,
        shield: 0,
        only: DefensiveScreen,
    }

    /// Deflector Grid, a military card. Per Fleet: block {shield}, deal
    /// {attack}.
    DeflectorGrid {
        section: "cards",
        attack: 2,
        shield: 6,
    }

    /// Flak Screen, a military card. Per Fleet: block {shield}, deal
    /// {attack}.
    FlakScreen {
        section: "cards",
        attack: 3,
        shield: 3,
    }

    /// Torpedo Spread, a military card. Deal {attack} hits per Fleet.
    TorpedoSpread {
        section: "cards",
        attack: 6,
        shield: 0,
    }

    /// Hardlight Bulwark, a military card. Per Fleet: block {shield}, deal
    /// {attack}.
    HardlightBulwark {
        section: "cards",
        attack: 3,
        shield: 5,
    }

    /// Phase Lance, a military card. Strikes first. Deal {attack} hits per Fleet that
    /// ignore shields.
    PhaseLance {
        section: "cards",
        attack: 4,
        shield: 0,
        pierce: true,
        first: true,
    }

    /// Nova Barrage, a military card. Strikes first. Deal {attack} hits per Fleet.
    NovaBarrage {
        section: "cards",
        attack: 6,
        shield: 0,
        first: true,
    }

    /// Aegis Lattice, a military card. Per Fleet: block {shield}, deal
    /// {attack}.
    AegisLattice {
        section: "cards",
        attack: 6,
        shield: 6,
    }

    /// Victory Doctrine, a military card. Deal {attack} hits per Fleet. Gain
    /// {prestige} more Prestige for a decisive victory.
    VictoryDoctrine {
        section: "cards",
        attack: 5,
        shield: 0,
        prestige: 2,
    }
}

crate::designs! {
    /// Ion Thrusters, a movement card. Move one group with +{range} range.
    IonThrusters {
        name: "Ion Thrusters",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.energy(4),
        gives: Gives::Move { range: 2, avoids_hostile: false },
    }

    /// Slipstream Charts, a movement card. Move one group with +{range} range. It
    /// cannot enter hostile hexes.
    SlipstreamCharts {
        name: "Slipstream Charts",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.data(3),
        gives: Gives::Move { range: 4, avoids_hostile: true },
    }

    /// Fold-Space Gate, a movement card. Move one group with +{range} range.
    FoldSpaceGate {
        name: "Fold-Space Gate",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.energy(5).data(1),
        gives: Gives::Move { range: 5, avoids_hostile: false },
    }

    /// World Engine, an industry card. Build or commission once at no resource cost,
    /// then draw {draw} card. You must complete the build to draw. The used World
    /// Engine stays in play while you draw. It builds once.
    WorldEngine {
        name: "World Engine",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.matter(5).energy(1).life(1),
        gives: Gives::FreeBuild { draw: 1 },
    }

    /// Genesis Charter, an expansion card. Colonize for {life} Life without
    /// consuming the Settler, and gain {gain} permanent Prestige. You must still bring
    /// the Settler, and a capture still needs your Fleet. It stays in play.
    GenesisCharter {
        name: "Genesis Charter",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.matter(2).life(5).data(1),
        gives: Gives::Colonize { life: 0, keeps_settler: true, prestige: 2 },
    }

    /// Strategy Core, a deckcraft card. Draw {draw} cards.
    StrategyCore {
        name: "Strategy Core",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.energy(1).data(3),
        gives: Gives::Effect { limits: 0, prestige: 0, draw: 3, trash: false },
    }

    /// Command Nexus, a deckcraft card. Draw {draw} cards.
    CommandNexus {
        name: "Command Nexus",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.energy(2).data(5),
        gives: Gives::Effect { limits: 0, prestige: 0, draw: 4, trash: false },
    }

    /// Cargo Expansion, a capacity card. Permanently raise each resource limit by
    /// {limits}, then trash this card.
    CargoExpansion {
        name: "Cargo Expansion",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.matter(1).life(4),
        gives: Gives::Effect { limits: 2, prestige: 0, draw: 0, trash: true },
    }

    /// Hyperspace Vaults, a capacity card. Permanently raise each resource limit by
    /// {limits}, then draw {draw} card. It stays in play, and raises the limits again
    /// each time it is played.
    HyperspaceVaults {
        name: "Hyperspace Vaults",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.matter(2).energy(1).data(5),
        gives: Gives::Effect { limits: 2, prestige: 0, draw: 1, trash: false },
    }

    /// Monument of Accord, a Wonder. When bought, gain {prestige} permanent
    /// Prestige. It enters your discard with no order and never converts; trash it
    /// later to remove it from your deck, and keep its Prestige.
    MonumentOfAccord {
        name: "Monument of Accord",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.matter(6).life(2).data(2),
        prestige: 3,
    }

    /// Dyson Lattice, a Wonder. When bought, gain {prestige} permanent Prestige. It
    /// enters your discard with no order and never converts; trash it later to
    /// remove it from your deck, and keep its Prestige.
    DysonLattice {
        name: "Dyson Lattice",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.matter(4).energy(8).data(2),
        prestige: 5,
    }

    /// Ascendancy Codex, a Prestige card. Gain {gain} permanent Prestige, then draw
    /// {draw} card.
    AscendancyCodex {
        name: "Ascendancy Codex",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.energy(2).life(4).data(8),
        gives: Gives::Effect { limits: 0, prestige: 1, draw: 1, trash: false },
    }

    /// Signal Relay, a deckcraft card. Draw {draw} cards.
    SignalRelay {
        name: "Signal Relay",
        section: "cards",
        row: Row::Cheap,
        cost: Cost::FREE.matter(1).energy(2),
        gives: Gives::Effect { limits: 0, prestige: 0, draw: 2, trash: false },
    }

    /// Survey Network, a deckcraft card. Draw {draw} cards.
    SurveyNetwork {
        name: "Survey Network",
        section: "cards",
        row: Row::Cheap,
        cost: Cost::FREE.energy(1).life(2),
        gives: Gives::Effect { limits: 0, prestige: 0, draw: 2, trash: false },
    }

    /// Tactical Briefing, a deckcraft card. Draw {draw} cards.
    TacticalBriefing {
        name: "Tactical Briefing",
        section: "cards",
        row: Row::Cheap,
        cost: Cost::FREE.matter(1).data(2),
        gives: Gives::Effect { limits: 0, prestige: 0, draw: 2, trash: false },
    }

    /// Logistics Briefing, a deckcraft card. Draw {draw} cards.
    LogisticsBriefing {
        name: "Logistics Briefing",
        section: "cards",
        row: Row::Cheap,
        cost: Cost::FREE.matter(2).energy(1),
        gives: Gives::Effect { limits: 0, prestige: 0, draw: 2, trash: false },
    }

    /// Living Archives, a deckcraft card. Draw {draw} cards.
    LivingArchives {
        name: "Living Archives",
        section: "cards",
        row: Row::Cheap,
        cost: Cost::FREE.matter(1).life(2),
        gives: Gives::Effect { limits: 0, prestige: 0, draw: 2, trash: false },
    }

    /// Exchange Protocol, an exchange card. Play it in Operations or on your own Buy turn,
    /// and choose a resource you have not chosen this turn: until your Buy ends, the
    /// bank takes {exchange_rate} of it for one of another.
    ExchangeProtocol {
        name: "Exchange Protocol",
        section: "cards",
        row: Row::Cheap,
        cost: Cost::FREE.matter(1).life(1),
        gives: Gives::Exchange,
    }

    /// Barter Network, an exchange card. Play it in Operations or on your own Buy turn,
    /// and choose a resource you have not chosen this turn: until your Buy ends, the
    /// bank takes {exchange_rate} of it for one of another.
    BarterNetwork {
        name: "Barter Network",
        section: "cards",
        row: Row::Cheap,
        cost: Cost::FREE.life(1).data(1),
        gives: Gives::Exchange,
    }

    /// Clearing House, an exchange card. Play it in Operations or on your own Buy turn,
    /// and choose a resource you have not chosen this turn: until your Buy ends, the
    /// bank takes {exchange_rate} of it for one of another.
    ClearingHouse {
        name: "Clearing House",
        section: "cards",
        row: Row::Cheap,
        cost: Cost::FREE.energy(1).data(1),
        gives: Gives::Exchange,
    }

    /// Upgrade, an industry card. Upgrade one building you own that has no upgrade yet.
    UpgradeData {
        name: "Upgrade",
        section: "cards",
        row: Row::Cheap,
        cost: Cost::FREE.matter(1).energy(1).data(2),
        gives: Gives::Upgrade,
    }

    /// Upgrade, an industry card. Upgrade one building you own that has no upgrade yet.
    UpgradeEnergy {
        name: "Upgrade",
        section: "cards",
        row: Row::Cheap,
        cost: Cost::FREE.energy(2).life(1).data(1),
        gives: Gives::Upgrade,
    }

    /// Upgrade, an industry card. Upgrade one building you own that has no upgrade yet.
    UpgradeMatter {
        name: "Upgrade",
        section: "cards",
        row: Row::Cheap,
        cost: Cost::FREE.matter(2).life(1).data(1),
        gives: Gives::Upgrade,
    }

    /// Terraform, an expansion card. Add a hex of any resource in the next ring around
    /// one of your worlds.
    TerraformEnergy {
        name: "Terraform",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.matter(1).energy(2).life(2),
        gives: Gives::Terraform { hexes: 1 },
    }

    /// Terraform, an expansion card. Add a hex of any resource in the next ring around
    /// one of your worlds.
    TerraformMatter {
        name: "Terraform",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.matter(2).life(1).data(2),
        gives: Gives::Terraform { hexes: 1 },
    }

    /// Terraform, an expansion card. Add a hex of any resource in the next ring around
    /// one of your worlds.
    TerraformData {
        name: "Terraform",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.energy(2).life(1).data(2),
        gives: Gives::Terraform { hexes: 1 },
    }

    /// Matter Creation, an expansion card. Add a hex of any resource in the next ring
    /// around one of your worlds, {hexes} times.
    MatterCreation {
        name: "Matter Creation",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.matter(5).energy(2).life(2).data(1),
        gives: Gives::Terraform { hexes: 2 },
    }

    /// Deflector Grid, a military card.
    DeflectorGrid {
        name: "Deflector Grid",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.energy(3),
        tactic: TacticKind::DeflectorGrid,
    }

    /// Flak Screen, a military card.
    FlakScreen {
        name: "Flak Screen",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.matter(1).life(3),
        tactic: TacticKind::FlakScreen,
    }

    /// Torpedo Spread, a military card.
    TorpedoSpread {
        name: "Torpedo Spread",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.energy(2).data(1),
        tactic: TacticKind::TorpedoSpread,
    }

    /// Hardlight Bulwark, a military card.
    HardlightBulwark {
        name: "Hardlight Bulwark",
        section: "cards",
        row: Row::Moderate,
        cost: Cost::FREE.matter(4).energy(1),
        tactic: TacticKind::HardlightBulwark,
    }

    /// Phase Lance, a military card.
    PhaseLance {
        name: "Phase Lance",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.energy(5).data(2),
        tactic: TacticKind::PhaseLance,
    }

    /// Nova Barrage, a military card.
    NovaBarrage {
        name: "Nova Barrage",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.life(5).data(3),
        tactic: TacticKind::NovaBarrage,
    }

    /// Aegis Lattice, a military card.
    AegisLattice {
        name: "Aegis Lattice",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.life(3).data(5),
        tactic: TacticKind::AegisLattice,
    }

    /// Victory Doctrine, a military card.
    VictoryDoctrine {
        name: "Victory Doctrine",
        section: "cards",
        row: Row::Expensive,
        cost: Cost::FREE.matter(1).energy(2).data(6),
        tactic: TacticKind::VictoryDoctrine,
    }
}
