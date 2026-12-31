// Generated from crates/heirs-rules/src/rules.rs by `cargo run -p heirs-rules -- --interface`.
// Do not edit: change rules.rs and run that command. The map legend reads these
// prices and limits; tests/interface.rs checks this file is fresh, and
// scripts/test-galactic-reach-dialogs.cjs that the engine in app.js agrees.
globalThis.heirsRules = {
  portedFrom: "galactic-reach/39.44+dev.11",
  numbers: {
    // Most Settlers one faction may have on the map.
    settler_limit: 8,
    // Most Explorers one faction may have on the map.
    explorer_limit: 5,
    // Most of one faction's Fleets that may share a hex. Settlers and Explorers use none of these places.
    fleets_per_hex: 5,
    // Prestige each world in a held Colony scores.
    colony_prestige: 3,
    // How much more Prestige an upgraded Colony scores.
    upgrade_prestige: 1,
    // Prestige each full ring around a world in a held Colony scores.
    ring_prestige: 5,
    // Most rings of hexes one world can have.
    most_rings: 3,
    // The Prestige target a table plays to unless it chooses another when the game is created.
    victory_target: 30,
    // The lowest Prestige target a table may choose.
    fewest_target: 20,
    // The highest Prestige target a table may choose.
    most_target: 60,
    // The step between the Prestige targets a table may choose, from the lowest to the highest.
    target_step: 10,
    // The Prestige target of a table saved before tables chose one: the goal it was dealt with.
    legacy_target: 40,
    // Move starters each faction begins with, at level I.
    starting_moves: 3,
    // Construct starters each faction begins with, at level I.
    starting_constructs: 3,
    // Cards each faction draws at setup: its opening hand.
    opening_hand: 5,
    // Life each faction begins with.
    starting_life: 2,
    // Data each faction begins with. A faction begins with no Matter or Energy.
    starting_data: 2,
    // Copies of each Expensive or Moderate design in its row's deck.
    market_copies: 2,
    // Copies of each Upgrade design in the Cheap row's deck.
    utility_copies: 4,
    // Copies of each draw-two design in the Cheap row's deck.
    draw_copies: 5,
    // Copies of each exchange design in the Cheap row's deck.
    exchange_copies: 3,
    // Copies of Strategy Core in its row's deck.
    strategy_core_copies: 8,
    // Copies of each Terraform design in its row's deck.
    terraform_copies: 4,
    // Relics dealt face up to the relic row at setup.
    face_up_relics: 3,
    // How much of its resource each world hex a faction owns produces for it each round.
    hex_yield: 1,
    // How much of its hex's resource a Harvester produces each round, in all: in place of the hex's own yield, not on top of it.
    harvester_yield: 2,
    // How much more of its hex's resource an upgraded Harvester produces each round.
    upgrade_production: 1,
    // How much less a unit costs at an upgraded Shipyard: a Settler in Life, an Explorer in Data and a Fleet in Energy.
    upgrade_ship_discount: 1,
    // Each resource's limit when the game begins: the most of it a faction may hold until it raises that limit.
    starting_limit: 4,
    // How far a Settler moves.
    settler_speed: 1,
    // How far a Fleet moves.
    fleet_speed: 2,
    // How far an Explorer moves.
    explorer_speed: 3,
    // Movement an upgraded Move starter, Move II or Move III, adds to a Move order.
    move_two_bonus: 1,
    // Movement each step to a neighbouring hex costs.
    step_cost: 1,
    // Movement crossing the corner portal costs, from an entrance to its paired exit.
    portal_cost: 2,
    // Hexes from the board's center hex to its rim: the board is a hexagon of this radius, and no move leaves it.
    board_radius: 10,
    // Rim hexes along each side of a portal corner that are entrances to the corner portal, besides the corner hex itself.
    portal_reach: 4,
    // Cards each faction draws at Cleanup & draw: its next hand.
    hand_size: 5,
    // Bonus turns Hourglass of Two Suns grants.
    bonus_turns: 2,
    // Cards a bonus turn may play. Ordinary turns have no limit.
    bonus_turn_limit: 1,
    // Hits that destroy a Fleet.
    fleet_hull: 3,
    // Hits that destroy a Settler.
    settler_hull: 1,
    // Hits that destroy an Explorer.
    explorer_hull: 1,
    // Hits that destroy a Shipyard.
    shipyard_hull: 3,
    // Cards each side draws from its battle deck when a battle begins.
    battle_draw: 4,
    // Most volleys in one battle.
    volleys: 3,
    // Energy each Explorer pays to escape a battle.
    escape_cost: 1,
    // Permanent Prestige a decisive victory scores.
    victory_prestige: 3,
    // Face-up cards in each market row.
    market_slots: 3,
    // Capacity Modules in the supply the table shares.
    module_supply: 20,
    // Of each resource, the price of a Capacity Module.
    module_price: 1,
    // Capacity points a played Capacity Module adds to the limits.
    module_points: 4,
    // The most any resource's limit may reach.
    max_limit: 16,
    // Energy, the price of another level I Move.
    move_price: 1,
    // Matter, the price of another level I Construct.
    construct_price: 1,
    // Of any one resource, the price of upgrading a level I starter to level II.
    upgrade_price: 2,
    // Of any one resource, the price of upgrading a level II starter to level III.
    top_upgrade_price: 3,
    // Of any one resource, the price of trashing a card on your Buy turn.
    trash_price: 3,
    // Of one resource, what the bank takes for one of another.
    bank_rate: 4,
    // Of a resource an exchange card or an upgraded Colony has improved, what the bank takes for one of another.
    exchange_rate: 2,
    // What a level I starter converts to: Energy for a Move, Matter for a Construct.
    conversion_yield: 1,
    // The most of one resource either side of a trade offer may name.
    offer_most: 5,
    // Cards a level III starter draws when its order is played: Move III as it is played, Construct III after its first build or instead of building.
    level_three_draw: 1,
    // Permanent Prestige each relic a faction excavates scores.
    excavation_prestige: 2,
    // Most cards Echoes of the First Dawn returns from in play.
    echoes_returns: 2,
    // How much Folded Warehouse raises each resource's limit.
    warehouse_limits: 1,
    // Cards Folded Warehouse draws.
    warehouse_draw: 2,
    // Cards Omniscient Chorus draws.
    chorus_draw: 1,
    // Farthest Horizon Sail summons a group from, in ordinary hex distance.
    horizon_reach: 6,
    // Farthest Gravity Scepter moves another faction's units, in ordinary hex distance.
    gravity_reach: 3,
    // Resources Keepers' Archive takes off a market card's price, in all.
    keepers_discount: 2,
  },
  orders: {
    Colonize: { title: "Colonize", section: "colonies", cost: { biomass: 3 } },
    Capture: { title: "Capture", section: "colonies", cost: { biomass: 1 } },
    BuildHarvester: { title: "Build Harvester", section: "building", cost: { matter: 1, energy: 1, data: 1 } },
    BuildShipyard: { title: "Build Shipyard", section: "building", cost: { matter: 2, energy: 2, data: 1 } },
    CommissionSettler: { title: "Commission Settler", section: "building", cost: { matter: 1, biomass: 2 } },
    CommissionExplorer: { title: "Commission Explorer", section: "building", cost: { energy: 1, data: 2 } },
    CommissionFleet: { title: "Commission Fleet", section: "building", cost: { matter: 2, energy: 1 } },
    Move: { title: "Move", section: "movement", cost: {} },
    Probe: { title: "Probe", section: "probe", cost: {} },
    Excavate: { title: "Excavate", section: "excavation", cost: {} },
    Worldseed: { title: "Worldseed", section: "relic-targeting", cost: { biomass: 5 } },
    UpgradeBuilding: { title: "Upgrade Building", section: "upgrade-cards", cost: {} },
    Terraform: { title: "Terraform", section: "terraform-cards", cost: {} },
  },
};
