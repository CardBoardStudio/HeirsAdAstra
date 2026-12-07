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
use crate::{Building, Card, Cost, Phase, Play, Resources, Targets, Unit};

crate::numbers! {
    /// Most Settlers one faction may have on the map.
    settler_limit = 8;
    /// Most Explorers one faction may have on the map.
    explorer_limit = 5;
    /// Most Fleets one faction may have on the map.
    fleet_limit = 10;
    /// Most of one faction's Fleets that may share a hex. Settlers and Explorers
    /// use none of these places.
    fleets_per_hex = 5;
    /// Prestige a held Colony scores.
    colony_prestige = 3;
    /// How much of its resource each world hex a faction owns produces for it each
    /// round.
    hex_yield = 1;
    /// How much of its hex's resource a Harvester produces each round, in all: in
    /// place of the hex's own yield, not on top of it.
    harvester_yield = 2;
    /// How much more of a world hex's resource a faction's Settlers or Fleets on it
    /// produce for that faction each round, however many there are and whoever owns
    /// the hex.
    ship_yield = 1;
    /// Each resource's limit when the game begins: the most of it a faction may
    /// hold until it raises that limit.
    starting_limit = 4;
    /// How far a Settler moves.
    settler_speed = 1;
    /// How far a Fleet moves.
    fleet_speed = 2;
    /// How far an Explorer moves.
    explorer_speed = 3;
    /// Movement Move II adds to a Move order.
    move_two_bonus = 1;
    /// Movement each step to a neighbouring hex costs.
    step_cost = 1;
    /// Movement crossing the corner portal costs, from an entrance to its paired
    /// exit.
    portal_cost = 2;
    /// Hexes from the board's center hex to its rim: the board is a hexagon of this
    /// radius, and no move leaves it.
    board_radius = 10;
    /// Cards each faction draws at Cleanup & draw: its next hand.
    hand_size = 5;
    /// Bonus turns Hourglass of Two Suns grants.
    bonus_turns = 2;
    /// Cards a bonus turn may play. Ordinary turns have no limit.
    bonus_turn_limit = 1;
}

crate::steps! {
    /// A round. Every round runs Produce, Operations, Buy, then Cleanup & draw. In
    /// Produce, everyone collects resources. Then Operations begins: nobody has
    /// passed yet, and the first player takes the first turn.
    Round {
        section: "round",
        effect: |g| {
            for seat in g.seats() {
                g.players[seat].passed = false;
            }
            g.run(StepKind::Produce);
            g.round.phase = Phase::Operations;
            g.start_turn(g.round.first_player, None);
        },
    }

    /// Produce. Every faction collects resources at once. Each world hex you own
    /// produces {hex_yield} of its resource, and a hex with your Harvester
    /// {harvester_yield} in all. Your Settlers or Fleets on any world hex produce
    /// {ship_yield} more of its resource, whoever owns the hex: once per faction per
    /// hex, however many ships. Moons, and Explorers on their own, produce nothing.
    /// Enemy ships never stop your production.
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
                for (&hex, site) in &g.sites {
                    // A moon has no resource.
                    let Some(resource) = site.resource else {
                        continue;
                    };
                    if site.owner == Some(seat) {
                        *gain.get_mut(resource) += match site.building {
                            Some(Building::Harvester) => n.harvester_yield,
                            _ => n.hex_yield,
                        };
                    }
                    if g.units(hex, seat).ships() > 0 {
                        *gain.get_mut(resource) += n.ship_yield;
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
    /// the game ends.
    CleanupDraw {
        section: "cleanup-draw",
        effect: |g| {
            g.round.phase = Phase::Cleanup;
            for seat in g.seats() {
                g.discard_hand_and_play(seat);
            }
            if g.game_over() {
                return;
            }
            for seat in g.seats() {
                g.draw(seat, g.n().hand_size);
            }
            g.round.number += 1;
            g.round.first_player = g.seat_after(g.round.first_player);
            g.run(StepKind::Round);
        },
    }
}

crate::commands! {
    /// End turn. After at least one action, you may end your Operations turn and
    /// stay in Operations: the next faction takes its turn, and you take another
    /// later this round.
    EndTurn {
        section: "operations-actions",
        condition: |g, seat| g.taking_turn(seat) && !g.first_action(),
        effect: |g, _| g.end_turn(),
    }

    /// Pass & buy. At any point in your Operations turn you may pass instead of
    /// another action. You leave Operations for the rest of the round, give up any
    /// bonus turns you have left, and take your Buy turn at once.
    Pass {
        section: "round",
        condition: |g, seat| g.taking_turn(seat),
        effect: |g, seat| {
            g.players[seat].passed = true;
            g.give_up_bonus_turns(seat);
            g.start_buy(seat);
        },
    }

    /// Finish Buy. When your Buy turn is done, play resumes with the next faction
    /// still in Operations. You cannot return to Operations this round.
    FinishBuy {
        section: "buy",
        condition: |g, seat| g.buying(seat),
        effect: |g, _| {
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
        card: Card::Hourglass,
        condition: |g, seat| {
            g.may_act(seat) && g.players[seat].hourglass_round != Some(g.round.number)
        },
        effect: |g, seat| {
            g.players[seat].hourglass_round = Some(g.round.number);
            g.grant_bonus_turns(seat, g.n().bonus_turns);
            g.end_turn();
        },
    }
}

crate::orders! {
    /// Found a Colony. Play {card} on the center hex of a world with no Colony,
    /// where you have a Settler, and pay {cost}. The Settler is used up and the
    /// world is yours: its Colony scores {colony_prestige} Prestige while you hold
    /// it. {card} is trashed after success; a failed attempt keeps it.
    Colonize {
        section: "colonies",
        card: Card::Colonize,
        cost: Cost::FREE.life(3),
        condition: |g, seat, &Play { hex, .. }| {
            g.is_world_center(hex)
                && g.site(hex).is_some_and(|s| s.owner.is_none() && !s.has_building())
                && g.units(hex, seat).settler > 0
        },
        effect: |g, seat, &Play { hex, .. }| {
            g.use_up(hex, seat, Unit::Settler);
            g.found_colony(hex, seat);
            g.trash_played(seat);
        },
    }

    /// Capture a Colony. Play {card} on the center of another faction's Colony,
    /// with no enemy ships or enemy Shipyard there, where you have a Settler and at
    /// least one Fleet, and pay {cost}. The Settler is used up and the Fleet stays.
    /// Only the center changes owner, and it gains a conquest marker: every other
    /// building on the world keeps its owner. The Colony's {colony_prestige}
    /// Prestige is now yours. A Settler alone cannot capture. {card} is trashed
    /// after success.
    Capture {
        section: "colonies",
        card: Card::Colonize,
        cost: Cost::FREE.life(1),
        condition: |g, seat, &Play { hex, .. }| {
            let units = g.units(hex, seat);
            g.is_world_center(hex)
                && g.site(hex).is_some_and(|s| s.owner.is_some_and(|o| o != seat))
                && !g.hostile(hex, seat)
                && units.settler > 0
                && units.fleet > 0
        },
        effect: |g, seat, &Play { hex, .. }| {
            g.use_up(hex, seat, Unit::Settler);
            g.capture_colony(hex, seat);
            g.trash_played(seat);
        },
    }

    /// Build a Harvester. Play {card} and pay {cost}. On a world whose Colony you
    /// hold, build it on an empty, unowned hex next to a hex of that world you
    /// already own; the hex becomes yours. On an empty hex you already own, you may
    /// build too, on any world, even one whose Colony you do not hold. After
    /// capturing a world's Colony you may instead replace another faction's
    /// Harvester anywhere on that world with your own, at the same cost. Never on a
    /// moon. A Harvester produces {harvester_yield} of its hex's resource each round,
    /// in all.
    BuildHarvester {
        section: "building",
        card: Card::Construct,
        cost: Cost::FREE.matter(1).energy(1).data(1),
        condition: |g, seat, &Play { hex, .. }| {
            g.may_build_on_world(hex, seat) || g.enemy_harvester_on_held_world(hex, seat)
        },
        effect: |g, seat, &Play { hex, .. }| g.build(hex, seat, Building::Harvester),
    }

    /// Build a Shipyard. Play {card} and pay {cost}. Build it where you could build
    /// a Harvester, except in place of another faction's Harvester, or on a moon
    /// you have surveyed, where you have a ship, that nobody owns, with no building
    /// and no enemy ships or Shipyard; a moon needs no Colony. The hex becomes yours.
    /// A Shipyard commissions units.
    BuildShipyard {
        section: "building",
        card: Card::Construct,
        cost: Cost::FREE.matter(2).energy(2).data(1),
        condition: |g, seat, &Play { hex, .. }| g.may_build_on_world(hex, seat) || g.may_build_on_moon(hex, seat),
        effect: |g, seat, &Play { hex, .. }| g.build(hex, seat, Building::Shipyard),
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
        effect: |g, seat, &Play { hex, .. }| {
            g.commission(hex, seat, Unit::Settler);
            g.gain(seat, Card::Colonize);
        },
    }

    /// Commission an Explorer. Play {card} and pay {cost} at a Shipyard you own.
    /// The Explorer joins your units on that hex and brings a Probe / Excavate card
    /// into your discard; the price covers it. You may have at most
    /// {explorer_limit} Explorers on the map. If enemy ships are on the hex, the new
    /// Explorer attacks at once.
    CommissionExplorer {
        section: "building",
        card: Card::Construct,
        cost: Cost::FREE.energy(1).data(2),
        condition: |g, seat, &Play { hex, .. }| {
            g.owns_shipyard(hex, seat) && g.count(seat, Unit::Explorer) < g.n().explorer_limit
        },
        effect: |g, seat, &Play { hex, .. }| {
            g.commission(hex, seat, Unit::Explorer);
            g.gain(seat, Card::ProbeExcavate);
        },
    }

    /// Commission a Fleet. Play {card} and pay {cost} at a Shipyard you own. The
    /// Fleet joins your units on that hex and brings no card. You may have at most
    /// {fleet_limit} Fleets on the map, and at most {fleets_per_hex} on one hex. If
    /// enemy ships are on the hex, the new Fleet attacks at once.
    CommissionFleet {
        section: "building",
        card: Card::Construct,
        cost: Cost::FREE.matter(2).energy(2),
        condition: |g, seat, &Play { hex, .. }| {
            g.owns_shipyard(hex, seat)
                && g.count(seat, Unit::Fleet) < g.n().fleet_limit
                && g.units(hex, seat).fleet < g.n().fleets_per_hex
        },
        effect: |g, seat, &Play { hex, .. }| g.commission(hex, seat, Unit::Fleet),
    }

    /// Move a group. Play {card} on a hex where you have units, and choose the group
    /// that moves: any number of your Settlers and Fleets there, or any number of
    /// your Explorers. Explorers never travel with combat ships. Units you leave
    /// behind stay put.
    ///
    /// The group moves at the speed of its slowest unit: Settlers {settler_speed},
    /// Fleets {fleet_speed}, Explorers {explorer_speed}. Move II adds
    /// {move_two_bonus}. Each step to a neighbouring hex costs {step_cost} movement,
    /// and no move leaves the board. The lower-left and upper-right corners are
    /// joined by a portal: crossing from an entrance to its paired exit costs
    /// {portal_cost} movement, and the group may keep moving after it. A group may
    /// also stay where it is, using no movement.
    ///
    /// A hex with enemy ships or an enemy Shipyard is hostile. The group may end its
    /// move there, which starts a battle, but never moves through it. A group that
    /// starts its move on a hostile hex may leave it. A group may cross or stop on a
    /// hex another faction only owns, and pass through your own ships, but at most
    /// {fleets_per_hex} of your Fleets may share the hex where it stops.
    ///
    /// Ending a move on a world or moon surveys it for everyone. Movement must be
    /// your turn's only action: play it first, and your turn ends after it. You
    /// cannot move after any other order on that turn. A turn without a Move may
    /// give any number of other orders, as your cards and resources allow.
    Move {
        section: "movement",
        card: Card::Move,
        cost: Cost::FREE,
        targets: Targets::Groups(|g, card, group| {
            let bonus = if card == Card::MoveTwo {
                g.n().move_two_bonus
            } else {
                0
            };
            g.slowest_speed(group) + bonus
        }),
        condition: |g, seat, &Play { hex, group, .. }| {
            group.is_some_and(|group| {
                g.first_action() && g.fleets_after(seat, group, hex) <= g.n().fleets_per_hex
            })
        },
        effect: |g, seat, &Play { hex, group, .. }| {
            let group = group.expect("a Move names its group");
            g.relocate(seat, group, hex);
            g.survey(hex, seat);
            g.attack_if_hostile(hex, seat);
            g.end_turn();
        },
    }
}
