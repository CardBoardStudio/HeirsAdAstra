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
use crate::{Building, Card, Cost, Unit};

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
    /// How much of its hex's resource a Harvester produces each round. Production
    /// is not ported, so only the rule text uses this number.
    harvester_yield = 2;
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
        condition: |g, seat, hex| {
            g.is_world_center(hex)
                && g.site(hex).is_some_and(|s| s.owner.is_none() && !s.has_building())
                && g.units(hex, seat).settler > 0
        },
        effect: |g, seat, hex| {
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
        condition: |g, seat, hex| {
            let units = g.units(hex, seat);
            g.is_world_center(hex)
                && g.site(hex).is_some_and(|s| s.owner.is_some_and(|o| o != seat))
                && !g.hostile(hex, seat)
                && units.settler > 0
                && units.fleet > 0
        },
        effect: |g, seat, hex| {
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
    /// moon. A Harvester produces {harvester_yield} of its hex's resource each round.
    BuildHarvester {
        section: "building",
        card: Card::Construct,
        cost: Cost::FREE.matter(1).energy(1).data(1),
        condition: |g, seat, hex| {
            g.may_build_on_world(hex, seat) || g.enemy_harvester_on_held_world(hex, seat)
        },
        effect: |g, seat, hex| g.build(hex, seat, Building::Harvester),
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
        condition: |g, seat, hex| g.may_build_on_world(hex, seat) || g.may_build_on_moon(hex, seat),
        effect: |g, seat, hex| g.build(hex, seat, Building::Shipyard),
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
        condition: |g, seat, hex| {
            g.owns_shipyard(hex, seat) && g.count(seat, Unit::Settler) < g.n().settler_limit
        },
        effect: |g, seat, hex| {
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
        condition: |g, seat, hex| {
            g.owns_shipyard(hex, seat) && g.count(seat, Unit::Explorer) < g.n().explorer_limit
        },
        effect: |g, seat, hex| {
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
        condition: |g, seat, hex| {
            g.owns_shipyard(hex, seat)
                && g.count(seat, Unit::Fleet) < g.n().fleet_limit
                && g.units(hex, seat).fleet < g.n().fleets_per_hex
        },
        effect: |g, seat, hex| g.commission(hex, seat, Unit::Fleet),
    }
}
