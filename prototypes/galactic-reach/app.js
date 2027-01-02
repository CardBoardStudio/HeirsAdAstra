// Browser UI and authoritative adapter share these exact rules.
'use strict';
// Map geometry that never changes, kept between games: a rival's look-ahead opens many tables.
const PARSED_COORDS = new Map(), AI_NEIGHBORS = new Map(), aiBattleCache = new Map();
function createGalacticReach(options = {}) {
  // Catalog mode (card gallery) never touches the DOM, timers or storage.
  const headless = options.headless === true || options.catalog === true;
  // Replay viewer: the live table's renderers over recorded observer states. No rules run.
  const replayMode = options.replay === true;
  // Presentation only: card stock, motion, the inspect view and drag-to-play (card-feel.js).
  const cardFeel = headless || replayMode ? null : globalThis.galacticReachCardFeel || null;
  // Presentation only: on-table guidance and the Learn to play coach marks (guide.js).
  const guide = headless || replayMode ? null : globalThis.galacticReachGuide || null;
  const developmentMode = !headless && !replayMode &&
    (/^(localhost|127\.0\.0\.1)$/.test(globalThis.location?.hostname || '') || /^drawing-board-pr-\d+(?:-[a-z0-9]+)?\.onrender\.com$/.test(globalThis.location?.hostname || '')) &&
    new URLSearchParams(globalThis.location?.search || '').get('dev')==='1';
  let revealEntireMap = false;
  let storage = options.storage;
  if (!headless && !storage) {
    try { storage = globalThis.localStorage; } catch (_) {}
  }
  const clearTimeout = headless ? () => {} : globalThis.clearTimeout.bind(globalThis);

  const SAVE_FORMAT_VERSION = 50;
  const RULES_REVISION = 55;
  // A dev build of main names its own rules in channel.js (docs/release.md#dev-channel).
  // Its saves get their own keys and are stamped with those rules, so a later dev
  // revision never reads them. Headless engines and released pages have no channel.
  const CHANNEL = !headless && globalThis.galacticReachChannel?.channel === 'dev' ? globalThis.galacticReachChannel : null;
  const BASE_RULES_ID = `galactic-reach/${SAVE_FORMAT_VERSION}.${RULES_REVISION}`;
  const RULES_ID = CHANNEL?.rules || BASE_RULES_ID;
  const KEY_SUFFIX = CHANNEL ? `-${RULES_ID.split('/').pop()}` : '';
  // The Learn to play walkthrough (tutorial.js) keeps its game under its own keys, so starting,
  // replaying or leaving a lesson never touches the guest save (docs/rules/tutorial.md).
  const TUTORIAL = !headless && !replayMode && options.tutorial === true;
  if (TUTORIAL && options.tutorialRules !== BASE_RULES_ID) {
    const required = options.tutorialRules?.split('/').pop();
    const message = `This tutorial needs ${required ? `Heirs Ad Astra ${required}` : 'a different version of Heirs Ad Astra'}. This table uses ${SAVE_FORMAT_VERSION}.${RULES_REVISION}. Return home to open the current game.`;
    globalThis.galacticReachLoading?.fail(message);
    throw new Error(message);
  }
  const random = TUTORIAL ? options.tutorialRandom.next : options.random || Math.random;
  const KEY_BASE = TUTORIAL ? 'galactic-reach-tutorial' : 'galactic-reach';
  const SAVE_KEY = `${KEY_BASE}-save-v${SAVE_FORMAT_VERSION}${KEY_SUFFIX}`;
  const TURN_HISTORY_KEY = `${KEY_BASE}-turn-history-v${SAVE_FORMAT_VERSION}${KEY_SUFFIX}`;
  const HISTORY_KEY = `${KEY_BASE}-history-v${SAVE_FORMAT_VERSION}${KEY_SUFFIX}`;
  // table.js seeds a server save under exactly these keys (createGalacticReach.storageKeys).
  if (options.storageKeys === true) return {save:SAVE_KEY,turnHistory:TURN_HISTORY_KEY,history:HISTORY_KEY};
  if (CHANNEL && typeof document !== 'undefined') document.querySelectorAll('.rules-badge').forEach(badge => { badge.textContent = CHANNEL.label; });
  const COLONY_LIFE_COST = 3;
  // What Worldseed pays to found a Colony without a Settler (rules #relic-targeting).
  const WORLDSEED_LIFE_COST = 5;
  // The most any resource's limit may reach (rulebook #storage-pile).
  const MAX_RESOURCE_LIMIT = 16;
  const MAX_FLEETS_PER_GROUP = 5;
  const RESOURCES = ['matter', 'energy', 'biomass', 'data'];
  const RESOURCE_NAMES = { matter: 'Matter', energy: 'Energy', biomass: 'Life', data: 'Data' };
  // Every symbol is one of the twenty-one in icons.js, the set's one source. Symbols drawn under 24 px
  // use its small rendering (solid joins, fuller stars); larger ones its ghost lines. A headless
  // engine (the server, the test harness) has no icon set and draws none.
  const ICON_SET = globalThis.heirsIcons || null;
  // icons.js carries both interfaces' symbols, including static slots and text glyphs.
  const icon = (name, options = {}) => ICON_SET?.svg(name, { small: true, ...options }) || '';
  const RESOURCE_DETAILS = {
    matter: { purpose: 'Build ships and buildings', icon: icon('matter') },
    energy: { purpose: 'Fund Destroyers and card purchases', icon: icon('energy') },
    biomass: { purpose: 'Found colonies and sustain growth', icon: icon('life') },
    data: { purpose: 'Research, buy, and upgrade cards', icon: icon('data') }
  };
  // A card's corner tab sizes its symbols (rules #card-corners), so they carry both renderings.
  const CORNER_RESOURCE_ICONS = { matter: icon('matter', { small: 'auto' }), energy: icon('energy', { small: 'auto' }), biomass: icon('life', { small: 'auto' }), data: icon('data', { small: 'auto' }) };
  const PLAYER_COLORS = ['#55d9f4', '#ff9f6e', '#a58cff', '#f2cf66'];
  const PLAYER_NAMES = ['You', 'Ember Directorate', 'Violet Assembly', 'Helios Compact'];
  // The bots a player can choose (rules #computer-rivals).
  const STRATEGY_NAMES = { warlord: 'Warlord', expansionist: 'Expansionist', terraformer: 'Terraformer', archaeologist: 'Archaeologist' };
  // No longer offered. Reports, tests and studies still play them.
  const RETIRED_STRATEGY_NAMES = { maxbot: 'MaxBot', military: 'Military', militaryFocused: 'Military Focused', economy: 'Economy', expansion: 'Expansion', industrialist: 'Terraformer' };
  // The Industrialist became the Terraformer. A game saved with one keeps its key and plays the same.
  // How well a bot plays (rules #bot-levels) follows its name: warlord-easy, warlord-moderate, and plain warlord for Hard.
  const BOT_LEVELS = { easy: 'Easy', moderate: 'Moderate', hard: 'Hard' };
  const splitStrategy = strategy => { const [,name,level]=/^(.*?)(?:-(easy|moderate))?$/.exec(String(strategy)); return {name:name==='industrialist'?'terraformer':name,level:level||'hard'}; };
  const currentStrategy = strategy => splitStrategy(strategy).name;
  const leveledStrategy = (name, level) => level==='hard' ? name : `${name}-${level}`;
  // Only the bots a player can choose have levels; the rest play one way.
  function strategyName(strategy) {
    const {name,level}=splitStrategy(strategy);
    if(!Object.hasOwn(STRATEGY_NAMES,name))return RETIRED_STRATEGY_NAMES[strategy];
    return level==='hard'?STRATEGY_NAMES[name]:`${BOT_LEVELS[level]} ${STRATEGY_NAMES[name]}`;
  }
  const DEFAULT_BOT_PROFILES = ['warlord', 'terraformer', 'expansionist'];
  function validBotProfiles(profiles) {
    return Array.isArray(profiles) && profiles.length===3 && profiles.every(profile=>typeof profile==='string'&&!!strategyName(profile));
  }
  function configuredBotProfiles() {
    if(validBotProfiles(newGameSettings.botProfiles))return newGameSettings.botProfiles;
    if(validBotProfiles(options.botProfiles))return options.botProfiles;
    // Keep explicit legacy setup options usable; saved games retain their actual profiles.
    if([newGameSettings.militaryFocused,options.militaryFocused,newGameSettings.maxbot,options.maxbot].every(value=>value===undefined))return DEFAULT_BOT_PROFILES;
    return [(newGameSettings.militaryFocused??options.militaryFocused??true)?'militaryFocused':'military',
      (newGameSettings.maxbot??options.maxbot)?'maxbot':'economy','expansion'];
  }
  // Rules #setup: in a solo game the three rival factions are dealt to seats 1-3 at random.
  // Home order maps these logical seats to physical homes. A lineup lists the
  // rival (1-3, by its default seat) in seats 1, 2 and 3; headless games keep [1,2,3].
  const DEFAULT_LINEUP = [1, 2, 3];
  function validLineup(lineup) {
    return Array.isArray(lineup) && lineup.length === 3 && [1,2,3].every(n => lineup.includes(n));
  }
  function rollLineup() {
    const lineup = [...DEFAULT_LINEUP];
    for (let i = lineup.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [lineup[i], lineup[j]] = [lineup[j], lineup[i]]; }
    return lineup;
  }
  const DEFAULT_HOME_ORDER = [0,1,2,3];
  function validHomeOrder(order) {
    return Array.isArray(order) && order.length===4 && DEFAULT_HOME_ORDER.every(n=>order.includes(n));
  }
  function rollHomeOrder() {
    const order=[...DEFAULT_HOME_ORDER];
    for(let i=order.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
    return order;
  }
  function neighborSeat(homeOrder=DEFAULT_HOME_ORDER) {
    return homeOrder.indexOf(homeOrder[0]^1);
  }
  function lineupText(lineup, homeOrder=DEFAULT_HOME_ORDER, profiles=configuredBotProfiles()) {
    const neighbor=neighborSeat(homeOrder);
    const seats=[neighbor,...[1,2,3].filter(id=>id!==neighbor)];
    const [near,...far]=seats.map(id=>{const n=lineup[id-1],strategy=profiles[n-1];return `${strategy==='maxbot'?'MaxBot':options.names?.[id]||PLAYER_NAMES[n]} (${strategyName(strategy)})`;});
    return {neighbor:near,far:far.join(' and ')};
  }
  const BOARD_RADIUS = 10;
  // The corner portal is a new-game option, off by default (rules #corner-portals).
  const PORTAL_MOVEMENT_COST = 2;
  // Straight-across reflection: lower-left (q,r) meets upper-right (r,q).
  const PORTAL_PAIRS = [...Array.from({length:5},(_,i)=>[-10,6+i]),...Array.from({length:4},(_,i)=>[-9+i,10])]
    .map(([q,r])=>[`${q},${r}`,`${r},${q}`]);
  const CORNER_PORTAL_LINKS = Object.fromEntries(PORTAL_PAIRS.flatMap(([a,b])=>[[a,b],[b,a]]));
  const HOME_STARTS = [
    { cluster: 0, owner: 0, colonySector: 0, inwardSector: 1 },
    { cluster: 1, owner: 1, colonySector: 0, inwardSector: 6 },
    { cluster: 2, owner: 2, colonySector: 0, inwardSector: 4 },
    { cluster: 3, owner: 3, colonySector: 0, inwardSector: 3 }
  ];
  const HOME_CLUSTER_OWNERS = HOME_STARTS.map(({ cluster, owner }) => [cluster, owner]);
  const RELIC_SECTORS = [[4,2],[5,5],[6,1],[7,4],[8,6],[9,3],[10,2],[11,5],[12,0]];
  // hull: hits it takes to destroy it. power: 1 for a ship that carries out battle cards (a Shipyard
  // does too), 0 for one that deals no hits (rules #combat).
  const SHIP_STATS = {
    settler: { name: 'Settler', move: 1, power: 0, hull: 1, cost: {"matter": 1, "biomass": 2} },
    explorer: { name: 'Archaeologist', move: 3, power: 0, hull: 1, civilian: true, cost: { energy: 1, data: 2 } },
    fleet: { name: 'Destroyer', move: 2, power: 1, hull: 3, cost: {"matter": 2, "energy": 1} },
  };
  // Battle cards (rules #volley). attack: hits per Destroyer. shield: hits blocked per Destroyer.
  // only: its hits land only against that card, which does not block them. pierce: no card blocks
  // its hits. first: its hits land before the rival's.
  const BASIC_TACTICS = {
    concentratedFire: { name: 'Concentrated Fire', kind: 'Military', military: true, accent: 'var(--military)', attack: 3, shield: 0, text: 'Deal 3 hits per Destroyer.' },
    defensiveScreen: { name: 'Defensive Screen', kind: 'Military', military: true, accent: 'var(--military)', attack: 1, shield: 4, text: 'Per Destroyer: block 4, deal 1.' },
    flankingManeuver: { name: 'Flanking Maneuver', kind: 'Military', military: true, accent: 'var(--military)', attack: 6, shield: 0, only: 'defensiveScreen', text: 'Deal 6 hits per Destroyer if your rival plays Defensive Screen, which it bypasses.' },
  };
  const BASIC_BATTLE_DECK = { concentratedFire: 2, defensiveScreen: 2, flankingManeuver: 2 };
  const BATTLE_DRAW = 4;
  const BATTLE_VOLLEYS = 3;
  const STRUCTURES = {
    harvester: { name: 'Harvester', code: 'H', cost: { matter: 1, energy: 1, data: 1 } },
    starbase: { name: 'Shipyard', code: 'S', cost: {"matter": 2, "energy": 2, "data": 1} },
  };
  const STORAGE_UPGRADE = { capacity: 4 };
  // Rules #storage-allocation: capacity is a card. The table shares one pile of Capacity
  // Modules in the Upgrades tray. A played module joins its owner's permanent Storage pile,
  // and a module always costs 1 of each resource.
  const CAPACITY_SUPPLY = 20;
  const SUPPLY_CARDS = {
    capacityModule: { code: 'U01', name: 'Capacity Module', kind: 'Capacity', accent: 'var(--gold)', order: 'special', tag: 'capacityModule', supply: true, effect: { allocate: STORAGE_UPGRADE.capacity, store: true }, text: 'Raise your resource limits by 4 in total, split as you choose. This card goes to Storage.' }
  };
  // 32.37: a Harvester hex produces 2 of its resource (31.36 and earlier: 1).
  const HARVESTER_YIELD = 2;
  // Base Prestige from each source (rules #victory).
  const COLONY_PRESTIGE = 3;
  // An Upgrade card on a building (rules #upgrade-cards): a Colony scores 1 more and trades one
  // resource of its owner's choice at 2:1 while they hold it, a Harvester makes 1 more, and a
  // Shipyard's ships cost 1 less of the resource named here.
  const UPGRADE_PRESTIGE = 1;
  const UPGRADE_PRODUCTION = 1;
  const UPGRADE_SHIP_DISCOUNT = 1;
  const UPGRADED_SHIP_SAVES = { settler: 'biomass', explorer: 'data', fleet: 'matter' };
  // A ship's price at an upgraded Shipyard.
  function upgradedShipCost(type, cost = SHIP_STATS[type].cost, by = UPGRADE_SHIP_DISCOUNT) {
    const saves = UPGRADED_SHIP_SAVES[type];
    return { ...cost, [saves]: Math.max(0, (cost[saves] || 0) - by) };
  }
  const costWords = cost => RESOURCES.filter(resource => cost[resource]).map(resource => `${cost[resource]} ${RESOURCE_NAMES[resource]}`).join(' ');
  // Each full ring of hexes around a world in a Colony, and the most rings one world can have
  // (rules #terraform-rings).
  const RING_PRESTIGE = 5;
  const MAX_RINGS = 3;
  const EXCAVATED_RELIC_PRESTIGE = 2;
  const COMBAT_VICTORY_PRESTIGE = 3;
  const RELIC_STORAGE_POINTS = 4;
  // What each piece does, one short fact per line (rules #piece-info). A {name} is one of the
  // rules' numbers or an upgraded Shipyard's price, filled in by legendPieces.
  const LEGEND_TOOLTIPS = {
    settler: ['Moves 1', '1 hull, no attack', 'Founds and captures Colonies', 'Comes with a Colonize card'],
    explorer: ['Moves 3', '1 hull, no attack', 'Can escape before a battle for 1 Energy', 'Comes with a Probe / Excavate card'],
    fleet: ['Moves 2', '3 hull', 'Fights with your battle cards', 'At most {fleets_per_hex} per hex'],
    colony: ['Holds its world', '{colony_prestige} Prestige per world'],
    harvester: ['Produces {harvester_yield} of its hex’s resource each round'],
    starbase: ['Constructs ships', `Defends as one Destroyer, with ${SHIP_STATS.fleet.hull} hull`, 'Upgraded: Settler {settler_price}', 'Upgraded: Archaeologist {explorer_price}', 'Upgraded: Destroyer {fleet_price}'],
  };
  // Each piece's name, one and many (a Shipyard is a starbase in saved state).
  const LEGEND_NAMES = { settler: 'Settler', explorer: 'Archaeologist', fleet: 'Destroyer', colony: 'Colony', harvester: 'Harvester', starbase: 'Shipyard' };
  const PIECE_PLURALS = { settler: 'Settlers', explorer: 'Archaeologists', fleet: 'Destroyers', colony: 'Colonies', harvester: 'Harvesters', starbase: 'Shipyards' };
  // Units and buildings by their game keys (a Shipyard is a starbase in saved state).
  const BOARD_ICON_NAMES = { settler: 'settler', explorer: 'explorer', fleet: 'fleet', colony: 'colony', harvester: 'harvester', starbase: 'shipyard' };
  const boardGlyph = (type, small = true) => icon(BOARD_ICON_NAMES[type], { small, className: 'board-glyph' });
  const BOARD_ICONS = Object.fromEntries(Object.keys(BOARD_ICON_NAMES).map(type => [type, boardGlyph(type)]));
  // The cards a unit's commission brings (rules #building): each names its unit in your hand.
  const UNIT_CARDS = { colonize: 'settler', probe: 'explorer', excavate: 'explorer' };
  // A relic site on the map and in the reports: Excavate's diamond.
  const RELIC_ICON = icon('excavate');
  // The Dormant Engine on the map, in the reports and in the score (rules #dormant-engine).
  const ENGINE_ICON = icon('engine');
  // Prestige beside a number ("30★" in the rules' shorthand): the Prestige symbol, named for screen readers.
  const PRESTIGE_MARK = ICON_SET ? ICON_SET.glyphs('★') : '';
  const DIRECTIONS = [[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]];

  const BASIC_CARDS = {
    colonize: { name: 'Colonize', kind: 'Basic', accent: 'var(--biomass)', order: 'colonize', text: `Use up a Settler on a world’s center to found a Colony for ${COLONY_LIFE_COST} Life, or, with a Destroyer there, capture one for 1 Life. Trash this card.` },
    construct: { name: 'Construct', kind: 'Basic', accent: 'var(--matter)', resource: { matter: 1 }, order: 'construct', text: 'Construct one ship or building.', cost: { matter: 1, data: 1 } },
    move: { name: 'Move', kind: 'Basic', accent: 'var(--energy)', resource: { energy: 1 }, order: 'move', text: 'Move combat ships, or Archaeologists, from one hex at the slowest one’s speed.', cost: { energy: 1, data: 1 } },
    probe: { name: 'Probe / Excavate', kind: 'Basic', accent: 'var(--data)', order: 'probe', text: `Probe: locate the relic nearest your Archaeologist. Excavate: use up an Archaeologist on a located relic to gain a relic card and ${EXCAVATED_RELIC_PRESTIGE} Prestige. Trash this card.` },
    excavate: { name: 'Excavate', kind: 'Basic', accent: 'var(--data)', order: 'excavate', text: `Use up an Archaeologist on a located relic to gain a relic card and ${EXCAVATED_RELIC_PRESTIGE} Prestige. Trash this card.` }
  };

  // An Upgrade card's face lists what each building gains, with prices as dots (faceBullets); its text says the same.
  const UPGRADE_BULLETS = [
    `Colony: +${UPGRADE_PRESTIGE} Prestige, 2:1 trades on one resource`,
    `Harvester: makes ${HARVESTER_YIELD + UPGRADE_PRODUCTION}`,
    `Shipyard: ${[['settler','Settler'],['explorer','Archaeologist'],['fleet','Destroyer']].map(([type,name]) => `${name} ${costWords(upgradedShipCost(type))}`).join(', ')}`
  ];
  const UPGRADE_CARD_TEXT = `Upgrade one building, once. ${UPGRADE_BULLETS.join('. ')}.`;

  // Basic cards are not for sale. Cheap supplies draw-two and exchange designs.
  // Tiered market (rules #market): three decks, one for each `row`, each with three
  // face-up slots, listed in table order (the relic row lies above Expensive). Each deck holds
  // `copies` of each of its designs, unless CARD_COPIES gives a design its own count.
  const MARKET_TIERS = [
    { id: 'expensive', name: 'Breakthroughs', tagline: 'High-cost game changers', copies: 2 },
    { id: 'medium', name: 'Enhancements', tagline: 'Mid-cost boosts', copies: 2 },
    { id: 'cheap', name: 'Utilities', tagline: 'Draw, trade and upgrade', copies: 4 }
  ];
  const CARD_COPIES = {
    strategyCore: 8,
    signalRelay: 5, surveyNetwork: 5, tacticalBriefing: 5, logisticsBriefing: 5, livingArchives: 5,
    exchangeProtocol: 3, barterNetwork: 3, clearingHouse: 3,
    terraformEnergy: 4, terraformMatter: 4, terraformData: 4
  };
  const marketCopies = key => CARD_COPIES[key] ?? MARKET_TIERS.find(tier => tier.id === marketTier(key)).copies;
  const MARKET_TIER_SLOTS = 3;
  const MARKET_SIZE = MARKET_TIERS.length * MARKET_TIER_SLOTS;
  const STARTING_LIMIT = 4;
  const DEFAULT_VICTORY_TARGET = 30;
  const VICTORY_TARGET_CHOICES = [20, 30, 40, 50, 60];

  // Normal-deck market cards (codes N01-N41). Field meanings:
  // row: the market row it is dealt to (MARKET_TIERS);
  // range/pathfinder/assault: Move bonuses; buildDiscount 'each'|'free', buildGain and secondBuild
  // (an optional full-price build after the first, like Construct II): Construct;
  // colonyCost/keepSettler/colonyPrestige: Colonize; effect: one-step special order;
  // buyEffect: Buy-turn card; gainPrestige: permanent Prestige when you buy it;
  // order 'improve' (Upgrade) and 'terraform' (Terraform): their own orders on the map; hexes: how many Terraform adds.
  const ADVANCED_CARDS = {
    ionThrusters: { code: 'N01', name: 'Ion Thrusters', kind: 'Movement', accent: 'var(--energy)', row: 'medium', cost: { energy: 4 }, order: 'move', tag: 'ionThrusters', range: 2, text: 'Move one group with +2 range.' },
    slipstreamCharts: { code: 'N02', name: 'Slipstream Charts', kind: 'Movement', accent: 'var(--energy)', row: 'medium', cost: { data: 3 }, order: 'move', tag: 'slipstreamCharts', range: 4, pathfinder: true, text: 'Move one group with +4 range. It cannot enter hostile hexes.' },
    strikeVector: { code: 'N03', name: 'Strike Vector', kind: 'Movement', accent: 'var(--energy)', cost: {"matter": 1, "energy": 4}, order: 'move', tag: 'strikeVector', range: 1, assault: 2, text: 'Move one group with +1 range. If it attacks, add 2 hits to the first volley.' },
    foldSpaceGate: { code: 'N04', name: 'Fold-Space Gate', kind: 'Movement', accent: 'var(--energy)', row: 'medium', cost: {"energy": 5, "data": 1}, order: 'move', tag: 'foldSpaceGate', range: 5, text: 'Move one group with +5 range.' },
    prefabYards: { code: 'N05', name: 'Prefab Yards', kind: 'Industry', accent: 'var(--matter)', cost: {"matter": 4}, order: 'construct', tag: 'prefabYards', buildDiscount: 'each', secondBuild: true, text: 'Build or commission once, paying 1 less of each resource in its cost; then you may build once more at full price.' },
    worldEngine: { code: 'N07', name: 'World Engine', kind: 'Industry', accent: 'var(--matter)', row: 'expensive', cost: { matter: 5, energy: 1, biomass: 1 }, order: 'construct', tag: 'worldEngine', buildDiscount: 'free', orderDraw: 1, text: 'Construct one ship or building for free, then draw one card.' },
    seedArk: { code: 'N08', name: 'Seed Ark', kind: 'Expansion', accent: 'var(--biomass)', cost: {"biomass": 4}, order: 'colonize', tag: 'seedArk', colonyCost: 1, text: 'Colonize with a Settler for 1 Life. The Settler is consumed; Seed Ark stays in your deck.' },
    colonyPods: { code: 'N09', name: 'Colony Pods', kind: 'Expansion', accent: 'var(--biomass)', cost: {"energy": 1, "biomass": 4}, order: 'colonize', tag: 'colonyPods', colonyCost: 1, keepSettler: true, text: 'Colonize for 1 Life without consuming the Settler.' },
    genesisCharter: { code: 'N10', name: 'Genesis Charter', kind: 'Expansion', accent: 'var(--biomass)', row: 'expensive', cost: { matter: 2, biomass: 5, data: 1 }, order: 'colonize', tag: 'genesisCharter', colonyCost: 0, keepSettler: true, colonyPrestige: 2, text: 'Colonize for free, gain 2 Prestige and keep the Settler.' },
    strategyCore: { code: 'N16', name: 'Strategy Core', kind: 'Deckcraft', accent: 'var(--data)', row: 'medium', cost: { energy: 1, data: 3 }, order: 'special', tag: 'strategyCore', effect: { draw: 3 }, text: 'Draw three cards.' },
    archivePurge: { code: 'N17', name: 'Archive Purge', kind: 'Deckcraft', accent: 'var(--data)', cost: { biomass: 1, data: 5 }, order: 'special', tag: 'archivePurge', effect: { trashStarters: 2, draw: 1 }, text: 'Choose up to two level I starter cards in your discard pile and trash them permanently, then draw one card.' },
    commandNexus: { code: 'N18', name: 'Command Nexus', kind: 'Deckcraft', accent: 'var(--data)', row: 'expensive', cost: { energy: 2, data: 5 }, order: 'special', tag: 'commandNexus', effect: { draw: 4 }, text: 'Draw four cards.' },
    cargoExpansion: { code: 'N19', name: 'Cargo Expansion', kind: 'Capacity', accent: 'var(--gold)', row: 'medium', cost: {"matter": 1, "biomass": 4}, order: 'special', tag: 'cargoExpansion', effect: { limits: { matter: 2, energy: 2, biomass: 2, data: 2 }, trashSelf: true }, text: 'Raise each resource limit by 2. Trash this card.' },
    hyperspaceVaults: { code: 'N20', name: 'Hyperspace Vaults', kind: 'Capacity', accent: 'var(--gold)', row: 'expensive', cost: { matter: 2, energy: 1, data: 5 }, order: 'special', tag: 'hyperspaceVaults', effect: { limits: { matter: 2, energy: 2, biomass: 2, data: 2 }, draw: 1 }, text: 'Raise each resource limit by 2. Draw one card.' },
    procurementHub: { code: 'N21', name: 'Procurement Hub', kind: 'Buy', accent: 'var(--gold)', cost: {"biomass": 1, "data": 4}, buyEffect: 'hubDiscount', text: 'Buy turn: your next purchase this Buy costs 1 less of each resource in its cost.' },
    tradeSyndicate: { code: 'N22', name: 'Trade Syndicate', kind: 'Buy', accent: 'var(--gold)', cost: {"energy": 4, "data": 1}, buyEffect: 'discountEach', text: 'Buy turn: your next purchase this Buy costs 1 less of each resource in its cost.' },
    monumentOfAccord: { code: 'N23', name: 'Monument of Accord', kind: 'Wonder', accent: 'var(--gold)', row: 'expensive', cost: { matter: 6, biomass: 2, data: 2 }, gainPrestige: 3, text: 'Gain 3 Prestige when bought. No other effect.' },
    dysonLattice: { code: 'N25', name: 'Dyson Lattice', kind: 'Wonder', accent: 'var(--gold)', row: 'expensive', cost: { matter: 4, energy: 8, data: 2 }, gainPrestige: 5, text: 'Gain 5 Prestige when bought. No other effect.' },
    ascendancyCodex: { code: 'N26', name: 'Ascendancy Codex', kind: 'Prestige', accent: 'var(--gold)', row: 'expensive', cost: { energy: 2, biomass: 4, data: 8 }, order: 'special', tag: 'ascendancyCodex', effect: { prestige: 1, draw: 1 }, text: 'Gain 1 Prestige. Draw one card.' },
    signalRelay: { code:'N27', name:'Signal Relay', kind:'Deckcraft', accent:'var(--data)', row: 'cheap', cost:{"matter": 1, "energy": 2}, order:'special', effect:{draw:2}, text:'Draw two cards.' },
    surveyNetwork: { code:'N28', name:'Survey Network', kind:'Deckcraft', accent:'var(--data)', row: 'cheap', cost:{"energy": 1, "biomass": 2}, order:'special', effect:{draw:2}, text:'Draw two cards.' },
    tacticalBriefing: { code:'N29', name:'Tactical Briefing', kind:'Deckcraft', accent:'var(--data)', row: 'cheap', cost:{"matter": 1, "data": 2}, order:'special', effect:{draw:2}, text:'Draw two cards.' },
    logisticsBriefing: { code:'N33', name:'Logistics Briefing', kind:'Deckcraft', accent:'var(--data)', row: 'cheap', cost:{"matter": 2, "energy": 1}, order:'special', effect:{draw:2}, text:'Draw two cards.' },
    livingArchives: { code:'N34', name:'Living Archives', kind:'Deckcraft', accent:'var(--data)', row: 'cheap', cost:{"matter": 1, "biomass": 2}, order:'special', effect:{draw:2}, text:'Draw two cards.' },
    exchangeProtocol: { code:'N30', name:'Exchange Protocol', kind:'Exchange', accent:'var(--gold)', row: 'cheap', cost: { matter: 1, biomass: 1 }, order:'special', effect:{bankRate:2}, text:'Operations or Buy: trade one resource of your choice at 2:1 until your Buy turn ends.' },
    barterNetwork: { code:'N31', name:'Barter Network', kind:'Exchange', accent:'var(--gold)', row: 'cheap', cost: { biomass: 1, data: 1 }, order:'special', effect:{bankRate:2}, text:'Operations or Buy: trade one resource of your choice at 2:1 until your Buy turn ends.' },
    clearingHouse: { code:'N32', name:'Clearing House', kind:'Exchange', accent:'var(--gold)', row: 'cheap', cost: { energy: 1, data: 1 }, order:'special', effect:{bankRate:2}, text:'Operations or Buy: trade one resource of your choice at 2:1 until your Buy turn ends.' },
    // Three prices each for Upgrade and Terraform (rules #upgrade-cards, #terraform-cards).
    upgradeData: { code:'N35', name:'Upgrade', kind:'Industry', accent:'var(--matter)', row: 'cheap', cost:{ matter: 1, energy: 1, data: 2 }, order:'improve', text:UPGRADE_CARD_TEXT, bullets:UPGRADE_BULLETS },
    upgradeEnergy: { code:'N36', name:'Upgrade', kind:'Industry', accent:'var(--matter)', row: 'cheap', cost:{ energy: 2, biomass: 1, data: 1 }, order:'improve', text:UPGRADE_CARD_TEXT, bullets:UPGRADE_BULLETS },
    upgradeMatter: { code:'N37', name:'Upgrade', kind:'Industry', accent:'var(--matter)', row: 'cheap', cost:{ matter: 2, biomass: 1, data: 1 }, order:'improve', text:UPGRADE_CARD_TEXT, bullets:UPGRADE_BULLETS },
    terraformEnergy: { code:'N38', name:'Terraform', kind:'Expansion', accent:'var(--biomass)', row: 'medium', cost:{ matter: 1, energy: 2, biomass: 2 }, order:'terraform', text:'Fill a space or moon in the next ring around one of your worlds with a hex of any resource.' },
    terraformMatter: { code:'N39', name:'Terraform', kind:'Expansion', accent:'var(--biomass)', row: 'medium', cost:{ matter: 2, biomass: 1, data: 2 }, order:'terraform', text:'Fill a space or moon in the next ring around one of your worlds with a hex of any resource.' },
    terraformData: { code:'N40', name:'Terraform', kind:'Expansion', accent:'var(--biomass)', row: 'medium', cost:{ energy: 2, biomass: 1, data: 2 }, order:'terraform', text:'Fill a space or moon in the next ring around one of your worlds with a hex of any resource.' },
    matterCreation: { code:'N41', name:'Matter Creation', kind:'Expansion', accent:'var(--biomass)', row: 'expensive', cost:{ matter: 5, energy: 2, biomass: 2, data: 1 }, order:'terraform', hexes: 2, text:'Twice: fill a space or moon in the next ring around one of your worlds with a hex of any resource.' },
  };

  // Military-deck market cards (codes M01-M10). Buying one adds it to your battle deck, never your
  // normal deck. Each battle you draw four cards from your battle deck (rules #military-deck).
  const MARKET_MILITARY = {
    railBattery: { code: 'M01', name: 'Rail Battery', kind: 'Military', military: true, accent: 'var(--military)', row: 'medium', cost: { matter: 2 }, attack: 5, shield: 0, text: 'Deal 5 hits per Destroyer.' },
    deflectorGrid: { code: 'M02', name: 'Deflector Grid', kind: 'Military', military: true, accent: 'var(--military)', row: 'medium', cost: { energy: 3 }, attack: 2, shield: 6, text: 'Per Destroyer: block 6, deal 2.' },
    flakScreen: { code: 'M03', name: 'Flak Screen', kind: 'Military', military: true, accent: 'var(--military)', row: 'medium', cost: { matter: 1, biomass: 3 }, attack: 3, shield: 3, text: 'Per Destroyer: block 3, deal 3.' },
    torpedoSpread: { code: 'M05', name: 'Torpedo Spread', kind: 'Military', military: true, accent: 'var(--military)', row: 'medium', cost: { energy: 2, data: 1 }, attack: 6, shield: 0, text: 'Deal 6 hits per Destroyer.' },
    hardlightBulwark: { code: 'M06', name: 'Hardlight Bulwark', kind: 'Military', military: true, accent: 'var(--military)', row: 'medium', cost: { matter: 4, energy: 1 }, attack: 3, shield: 5, text: 'Per Destroyer: block 5, deal 3.' },
    phaseLance: { code: 'M07', name: 'Phase Lance', kind: 'Military', military: true, accent: 'var(--military)', row: 'expensive', cost: { energy: 5, data: 2 }, attack: 4, shield: 0, pierce: true, first: true, text: 'Strikes first. Deal 4 hits per Destroyer that ignore shields.' },
    novaBarrage: { code: 'M08', name: 'Nova Barrage', kind: 'Military', military: true, accent: 'var(--military)', row: 'expensive', cost: { biomass: 5, data: 3 }, attack: 6, shield: 0, first: true, text: 'Strikes first. Deal 6 hits per Destroyer.' },
    aegisLattice: { code: 'M09', name: 'Aegis Lattice', kind: 'Military', military: true, accent: 'var(--military)', row: 'expensive', cost: { biomass: 3, data: 5 }, attack: 6, shield: 6, text: 'Per Destroyer: block 6, deal 6.' },
    victoryDoctrine: { code: 'M10', name: 'Victory Doctrine', kind: 'Military', military: true, accent: 'var(--military)', row: 'expensive', cost: { matter: 1, energy: 2, data: 6 }, attack: 5, shield: 0, victoryPrestige: 2, text: 'Deal 5 hits per Destroyer. Gain 2 more Prestige for a decisive victory.' }
  };
  const RETIRED_MARKET_KEYS = ['strikeVector', 'prefabYards', 'seedArk', 'colonyPods', 'procurementHub', 'tradeSyndicate', 'archivePurge', 'railBattery'];
  const MARKET_CARDS = Object.fromEntries(Object.entries({ ...ADVANCED_CARDS, ...MARKET_MILITARY }).filter(([key]) => !RETIRED_MARKET_KEYS.includes(key)));
  // Rules #market-tiers: a design keeps its printed row whatever its price.
  function marketTier(key) {
    return MARKET_CARDS[key]?.row || 'cheap';
  }
  const MILITARY_CARDS = { ...BASIC_TACTICS, ...MARKET_MILITARY };
  const CARD_BY_TAG = {}; // Filled after the full card catalog below.

  const RETIRED_RELIC_CARDS = {
    "phaseShearDrive": {
        "kind": "Alien Relic",
        "accent": "var(--gold)",
        "name": "Phase-Shear Drive",
        "affinity": "Exploration",
        "order": "move",
        "tag": "alienPhase",
        "text": "Move one group with +3 range. Hostile hexes still stop movement.",
        "lore": "Its makers folded distance into a crystal."
    },
    "firstDawnEchoes": {
        "kind": "Alien Relic",
        "accent": "var(--gold)",
        "name": "Echoes of the First Dawn",
        "affinity": "Exploration",
        "order": "special",
        "tag": "alienEchoes",
        "text": "Draw three cards into your hand.",
        "lore": "A vanished civilization speaks in possible futures."
    },
    "omniscientChorus": {
        "kind": "Alien Relic",
        "accent": "var(--gold)",
        "name": "Omniscient Chorus",
        "affinity": "Exploration",
        "order": "special",
        "tag": "alienSignals",
        "text": "Privately locate every remaining relic, then draw one card. A located signal does not reveal a hidden moon; other players do not see your private signals.",
        "lore": "Twelve dead moons hum the same coordinates."
    },
    "obeliskOfAnnihilation": {
        "kind": "Alien Relic",
        "accent": "var(--gold)",
        "name": "Obelisk of Annihilation",
        "affinity": "Military",
        "order": "move",
        "tag": "alienAssault",
        "text": "Move one group with +2 range. A battle you initiate with a Destroyer gains +2 hits in its first volley.",
        "lore": "Its shadow arrives before its light."
    },
    "aegisOfSilentArchitects": {
        "kind": "Alien Relic",
        "accent": "var(--gold)",
        "name": "Aegis of the Silent Architects",
        "affinity": "Military",
        "reaction": "prevent",
        "strength": 4,
        "text": "Automatic reaction: prevent up to 4 incoming hits in your next combat volley.",
        "lore": "An impossible wall built by hands that never existed."
    },
    "warSongOfHollowStars": {
        "kind": "Alien Relic",
        "accent": "var(--gold)",
        "name": "War-Song of the Hollow Stars",
        "affinity": "Military",
        "reaction": "targeting",
        "strength": 3,
        "requiresFleet": true,
        "text": "Automatic reaction: with a surviving Destroyer, add 3 hits to your next combat volley.",
        "lore": "The weapon is the song. Your fleet is its instrument."
    },
};

  Object.assign(RETIRED_RELIC_CARDS, {
  "starfarersCompass": {
    "kind": "Alien Relic",
    "name": "Starfarer’s Compass",
    "affinity": "Exploration",
    "accent": "var(--gold)",
    "order": "move",
    "tag": "starfarersCompass",
    "text": "Move one group with +2 range, avoiding hostile hexes.",
    "lore": "A fragment of the civilizations that came before.",
    "range": 2,
    "pathfinder": true
  },
  "horizonSail": {
    "kind": "Alien Relic",
    "name": "Horizon Sail",
    "affinity": "Exploration",
    "accent": "var(--gold)",
    "order": "move",
    "tag": "horizonSail",
    "text": "Move one group with +4 range.",
    "lore": "A fragment of the civilizations that came before.",
    "range": 4
  },
  "memoryPrism": {
    "kind": "Alien Relic",
    "name": "Memory Prism",
    "affinity": "Exploration",
    "accent": "var(--gold)",
    "order": "special",
    "tag": "memoryPrism",
    "text": "Draw four cards.",
    "lore": "A fragment of the civilizations that came before.",
    "effect": {
      "draw": 4
    }
  },
  "archiveOfTides": {
    "kind": "Alien Relic",
    "name": "Archive of Tides",
    "affinity": "Exploration",
    "accent": "var(--gold)",
    "order": "special",
    "tag": "archiveOfTides",
    "text": "Trash up to two level I starters from discard, then draw two cards.",
    "lore": "A fragment of the civilizations that came before.",
    "effect": {
      "trashStarters": 2,
      "draw": 2
    }
  },
  "stellarCrucible": {
    "kind": "Alien Relic",
    "name": "Stellar Crucible",
    "affinity": "Settlement",
    "accent": "var(--gold)",
    "order": "construct",
    "tag": "stellarCrucible",
    "text": "Build or commission one ship or structure at no resource cost.",
    "lore": "A fragment of the civilizations that came before.",
    "buildDiscount": "free"
  },
  "evergreenArk": {
    "kind": "Alien Relic",
    "name": "Evergreen Ark",
    "affinity": "Settlement",
    "accent": "var(--gold)",
    "order": "colonize",
    "tag": "evergreenArk",
    "text": "Found or capture a Colony for zero Life without consuming the Settler.",
    "lore": "A fragment of the civilizations that came before.",
    "colonyCost": 0,
    "keepSettler": true
  },
  "foldedWarehouse": {
    "kind": "Alien Relic",
    "name": "Folded Warehouse",
    "affinity": "Settlement",
    "accent": "var(--gold)",
    "order": "special",
    "tag": "foldedWarehouse",
    "text": "Increase all resource capacities by 1 (maximum 20 each), then draw two cards.",
    "lore": "A fragment of the civilizations that came before.",
    "effect": {
      "limits": {
        "matter": 1,
        "energy": 1,
        "biomass": 1,
        "data": 1
      },
      "draw": 2
    }
  },
  "cinderDrive": {
    "kind": "Alien Relic",
    "name": "Cinder Drive",
    "affinity": "Military",
    "accent": "var(--gold)",
    "order": "move",
    "tag": "cinderDrive",
    "text": "Move one group with +1 range; add 3 hits to an attacking first volley.",
    "lore": "A fragment of the civilizations that came before.",
    "range": 1,
    "assault": 3
  },
  "keepersArchive": {
    "kind": "Alien Relic",
    "name": "Keepers’ Archive",
    "affinity": "Exploration",
    "accent": "var(--gold)",
    "order": "special",
    "tag": "keepersArchive",
    "text": "Raise your Data limit by 2, then draw three cards.",
    "lore": "A fragment of the civilizations that came before.",
    "effect": {
      "limits": {
        "data": 2
      },
      "draw": 3
    }
  }
});

  // Active sixteen-card deck. Retired definitions remain readable for historical card receipts.
  const RELIC_CARDS = {
  "firstDawnEchoes": {
    "code": "R02",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Echoes of the First Dawn",
    "affinity": "Exploration",
    "text": "Return up to two other cards in play to your hand.",
    "relicAbility": "echoes",
    "order": "special"
  },
  "omniscientChorus": {
    "code": "R03",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Omniscient Chorus",
    "affinity": "Exploration",
    "text": "Locate every remaining relic and draw one card. Trash this card.",
    "order": "special",
    "tag": "alienSignals"
  },
  "warSongOfHollowStars": {
    "code": "R06",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "War-Song of the Hollow Stars",
    "affinity": "Military",
    "text": "Before you commit a battle card: take back one you used this battle.",
    "relicAbility": "warsong",
    "order": "special",
    "battleRelic": true
  },
  "starfarersCompass": {
    "code": "R07",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Starfarer’s Compass",
    "affinity": "Exploration",
    "text": "Move an Archaeologist group to any relic you have located.",
    "relicAbility": "compass",
    "order": "special"
  },
  "horizonSail": {
    "code": "R08",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Horizon Sail",
    "affinity": "Military",
    "text": "Bring one of your ship groups from up to 6 hexes away to your ships, Colony or Shipyard. Also playable when you are attacked.",
    "relicAbility": "horizon",
    "order": "special"
  },
  "foldedWarehouse": {
    "code": "R13",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Folded Warehouse",
    "affinity": "Settlement",
    "text": "Raise each resource limit by 1. Draw two cards.",
    "order": "special",
    "tag": "foldedWarehouse",
    "effect": {
      "limits": {
        "matter": 1,
        "energy": 1,
        "biomass": 1,
        "data": 1
      },
      "draw": 2
    }
  },
  "keepersArchive": {
    "code": "R15",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Keepers’ Archive",
    "affinity": "Settlement",
    "text": "Buy turn: buy one market card for 3 fewer resources of your choice.",
    "relicAbility": "keepers",
    "order": "special"
  },
  "prismaticReservoir": {
    "code": "R16",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Prismatic Reservoir",
    "affinity": "Settlement",
    "text": "Move capacity between your resource limits. None may drop below 4 or what you hold.",
    "relicAbility": "reservoir",
    "order": "special",
    "newRelic": true
  },
  "hourglassOfTwoSuns": {
    "code": "R17",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Hourglass of Two Suns",
    "affinity": "Exploration",
    "text": "Immediately play two other Operations cards before play passes. Once per round; you may give up the extra actions by passing.",
    "relicAbility": "hourglass",
    "order": "special",
    "newRelic": true
  },
  "crownOfTheUsurper": {
    "code": "R18",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Crown of the Usurper",
    "affinity": "Military",
    "text": "Start of battle: take one enemy Destroyer for good. If you already have 5 here, it is removed instead.",
    "relicAbility": "crown",
    "order": "special",
    "battleRelic": true,
    "newRelic": true
  },
  "phoenixCrucible": {
    "code": "R19",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Phoenix Crucible",
    "affinity": "Military",
    "text": "After a battle: rebuild the ships you lost in it for free, at one of your Shipyards with no enemies. They bring no cards.",
    "relicAbility": "phoenix",
    "order": "special",
    "battleRelic": true,
    "newRelic": true
  },
  "worldseed": {
    "code": "R20",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Worldseed",
    "affinity": "Settlement",
    "text": `Found a Colony on an unoccupied neutral world for ${WORLDSEED_LIFE_COST} Life, without a Settler.`,
    "relicAbility": "worldseed",
    "order": "special",
    "newRelic": true
  },
  "theSilentHour": {
    "code": "R21",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "The Silent Hour",
    "affinity": "Military",
    "text": "Before you commit a battle card: your side takes no damage this volley.",
    "relicAbility": "silent",
    "order": "special",
    "battleRelic": true,
    "newRelic": true
  },
  "gravityScepter": {
    "code": "R22",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Gravity Scepter",
    "affinity": "Military",
    "text": "Move any ships of one enemy group up to 3 hexes, to an empty hex or onto your ships or Shipyard. If onto yours, they attack you.",
    "relicAbility": "gravity",
    "order": "special",
    "newRelic": true
  },
  "eclipseRegalia": {
    "code": "R23",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Eclipse Regalia",
    "affinity": "Military",
    "text": "Start of battle: see your rival’s four cards and take one for this battle.",
    "relicAbility": "eclipse",
    "order": "special",
    "battleRelic": true,
    "newRelic": true
  },
  "oracleOfTheUnmade": {
    "code": "R24",
    "kind": "Alien Relic",
    "accent": "var(--gold)",
    "name": "Oracle of the Unmade",
    "affinity": "Exploration",
    "text": "Buy any one card left in a market deck. It goes to your hand, or joins your military deck next turn.",
    "relicAbility": "oracle",
    "order": "special",
    "newRelic": true
  }
};
  const EXPERIMENT_RELIC_CARDS=Object.fromEntries(Object.entries(RELIC_CARDS).filter(([key])=>key!=='hourglassOfTwoSuns'));
  const LEGACY_KEEPERS_TEXT='During Operations, buy one face-up market card for two fewer resources total. Choose which resource costs to reduce; no cost goes below zero. The card enters discard normally.';
  Object.assign(CARD_BY_TAG,Object.fromEntries([...Object.values(ADVANCED_CARDS),...Object.values(RETIRED_RELIC_CARDS),...Object.values(RELIC_CARDS)].filter(def=>def.tag).map(def=>[def.tag,def])));
  const ALL_CARDS = { ...BASIC_CARDS, ...ADVANCED_CARDS, ...MARKET_MILITARY, ...SUPPLY_CARDS, ...RETIRED_RELIC_CARDS, ...RELIC_CARDS };

  // The card vocabulary: one symbol per idea that recurs in card text (a Miss is a Shield).
  // Card text and the keys draw them small; in a card corner the tab sizes them (styles.css).
  const vocabIcon = (name, kind = '') => `<span class="vocab-icon${kind ? ` vocab-${kind}` : ''}" aria-hidden="true">${icon(name, { small: 'auto' })}</span>`;
  const VOCAB_ICONS = {
    prestige: vocabIcon('prestige', 'star'),
    draw: vocabIcon('draw'),
    hit: vocabIcon('hit', 'hit'),
    miss: vocabIcon('shield', 'miss'),
    colonize: vocabIcon('colonize'),
    build: vocabIcon('build'),
    move: vocabIcon('move', 'move'),
    limit: vocabIcon('limit', 'limit'),
    trade: vocabIcon('trade'),
    excavate: vocabIcon('excavate'),
    probe: vocabIcon('explorer'),
  };
  const VOCAB_LABELS = [['prestige','Prestige'],['draw','Draw a card'],['move','Move'],['hit','Hit'],['miss','Miss'],['limit','Limit'],['colonize','Colonize'],['build','Build']];
  const COUNT_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5 };

  // Card corners (rules #card-corners). Top left: what the card does, as its symbols only;
  // top right: what it converts to, or its price. One symbol per unit, as the map key prints
  // prices; four or more of one symbol print once with their number, so a corner never overflows.
  const CORNER_REPEAT_MAX = 3;
  function cornerRepeat(symbol, count) {
    return count <= CORNER_REPEAT_MAX ? symbol.repeat(count) : `${symbol}<b class="corner-count">${count}</b>`;
  }
  // Print each resource's symbols together in resource order. Four or more print once with their
  // number. The amounts are the accessible name.
  function costClusters(cost) {
    const present = RESOURCES.filter(resource => cost?.[resource] > 0);
    const label = present.map(resource => `${cost[resource]} ${RESOURCE_NAMES[resource]}`).join(', ');
    return `<span class="cost-clusters" role="img" aria-label="${label}">${present.map(resource => `<span class="cost-cluster ${resource}" data-count="${Math.min(cost[resource], CORNER_REPEAT_MAX + 1)}" title="${cost[resource]} ${RESOURCE_NAMES[resource]}">${cornerRepeat(resourceDot(resource), cost[resource])}</span>`).join('')}</span>`;
  }
  // The card's effect values, read from its data (never from its text): the order first, then
  // what comes with it. A card with no value that has a symbol returns none.
  function cardEffectParts(definition, card = {}) {
    const level = card.level === 3 ? 3 : card.upgraded ? 2 : 1, effect = definition.effect || {}, parts = [];
    const add = (key, count, label) => { if (count > 0) parts.push({ key, count, label }); };
    if (definition.order === 'construct') { const n = definition.secondBuild || level > 1 ? 2 : 1; add('build', n, n > 1 ? `Build up to ${n}` : 'Build 1'); }
    if (definition.order === 'move') { const range = (definition.range || 0) + (level > 1 ? 1 : 0); add('move', 1 + range, range ? `Move 1 group, +${range} range` : 'Move 1 group'); }
    if (definition.order === 'colonize') { add('colonize', 1, 'Colonize'); if (level > 1) add('build', 1, 'then build 1'); }
    add('hit', definition.attack, `${definition.attack} ${definition.attack === 1 ? 'hit' : 'hits'} per Destroyer`);
    add('miss', definition.shield, `block ${definition.shield} ${definition.shield === 1 ? 'hit' : 'hits'} per Destroyer`);
    const limit = definition===RELIC_CARDS.foldedWarehouse?0:Math.max(0, ...Object.values(effect.limits || {}));
    add('limit', limit, `+${limit} to each resource limit`);
    const prestige = effect.prestige || definition.colonyPrestige || definition.gainPrestige || 0;
    add('prestige', prestige, `${prestige} Prestige`);
    const draw = (effect.draw || 0) + (definition.orderDraw || 0) + (level === 3 ? 1 : 0);
    add('draw', draw, `draw ${draw}`);
    return parts;
  }
  function cardEffectLabel(parts) {
    const text = parts.map(part => part.label).join(', ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  // #hand-types: sort only the view, never the saved hand or an effect's input order.
  function sortedHand(hand) {
    const types=['Movement','Industry','Expansion','Exploration','Deckcraft','Exchange','Capacity','Prestige','Buy','Alien Relic'];
    const type=def=>def.kind==='Alien Relic'?def.kind:({move:'Movement',construct:'Industry',colonize:'Expansion',probe:'Exploration',excavate:'Exploration'}[def.order]||({Wonder:'Prestige'}[def.kind]||def.kind));
    return [...hand].sort((a,b)=>{
      const x=ALL_CARDS[a.key],y=ALL_CARDS[b.key],xt=type(x),yt=type(y);
      return types.indexOf(xt)-types.indexOf(yt)
        || (xt==='Deckcraft'?(x.effect?.draw||0)-(y.effect?.draw||0):0)
        || x.name.localeCompare(y.name) || starterLevel(a)-starterLevel(b);
    });
  }
  function cardSymbolGroups(parts) {
    return parts.map(part => `<span class="corner-group">${cornerRepeat(VOCAB_ICONS[part.key], part.count)}</span>`).join('');
  }
  // How many symbols wide a corner is (a number counts as most of one, a gap between groups as a
  // quarter), so a hand card's corner tab can size its symbols to fit the card (styles.css).
  function cornerGlyphs(parts) {
    return +(parts.reduce((n, part) => n + (part.count <= CORNER_REPEAT_MAX ? part.count : 1.7), 0) + (parts.length - 1) * .25).toFixed(2);
  }
  // Hand-only cues for effects that the printed number-and-symbol headline cannot express.
  const HAND_RELIC_CUES = {
    firstDawnEchoes: ['draw', 'Return cards from In play'],
    omniscientChorus: ['excavate', 'Locate every relic and draw'],
    warSongOfHollowStars: ['hit', 'Recover a used battle card'],
    starfarersCompass: ['move', 'Jump an Archaeologist group to a relic'],
    horizonSail: ['move', 'Summon a friendly group'],
    keepersArchive: ['trade', 'Buy with a discount during Buy'],
    prismaticReservoir: ['limit', 'Redistribute your storage limits'],
    hourglassOfTwoSuns: ['draw', 'Play two more Operations cards'],
    crownOfTheUsurper: ['hit', 'Take one enemy Destroyer'],
    phoenixCrucible: ['build', 'Rebuild ships after battle'],
    worldseed: ['colonize', 'Found a Colony without a Settler'],
    theSilentHour: ['miss', 'Prevent all damage this volley'],
    gravityScepter: ['move', 'Summon an enemy group'],
    eclipseRegalia: ['hit', 'See the enemy’s cards and take one for this battle'],
    oracleOfTheUnmade: ['trade', 'Search a market tier and buy'],
  };
  function handEffectParts(definition, card) {
    const parts = cardEffectParts(definition, card);
    if (parts.length) return parts;
    if (definition.effect?.allocate) return [{ key: 'limit', count: definition.effect.allocate, label: `Split ${definition.effect.allocate} capacity points` }];
    const cue = HAND_RELIC_CUES[card.key] || (
      definition.order === 'probe' ? ['excavate', 'Probe or excavate a relic'] :
      definition.order === 'excavate' ? ['excavate', 'Excavate a relic'] :
      definition.order === 'improve' ? ['build', 'Upgrade a building'] :
      definition.order === 'terraform' ? ['colonize', definition.hexes ? `Add ${definition.hexes} planet hexes` : 'Add a planet hex'] :
      definition.effect?.bankRate ? ['trade', 'Trade at 2:1'] :
      definition.buyEffect ? ['trade', 'Discount your next purchase'] : ['prestige', definition.text]
    );
    return [{ key: cue[0], count: definition.hexes || 1, label: cue[1] }];
  }
  function cardSymbols(definition, card = {}, parts = cardEffectParts(definition, card)) {
    if (!parts.length) return '';
    const label = esc(cardEffectLabel(parts));
    return `<span class="card-symbols" role="img" aria-label="${label}" title="${label}" style="--glyphs:${cornerGlyphs(parts)}">${cardSymbolGroups(parts)}</span>`;
  }
  // A hand card's corner button says what it does under its symbols (rulebook #card-corners), in the
  // words of the button's own name; screen readers hear that name, so the words are hidden from them.
  const cornerLabel = words => `<span class="corner-label" aria-hidden="true">${words}</span>`;
  // The top-right corner's resources: one symbol per unit, the amount in the accessible name.
  function cornerDots(amounts, prefix = '', marks = {}) {
    const present = RESOURCES.filter(resource => amounts?.[resource]);
    // Market prices keep their "; " list (they may carry a limit note); other amounts read as a list.
    const label = (prefix ? prefix + ' ' : '') + present.map(resource => `${amounts[resource]} ${RESOURCE_NAMES[resource]}${marks[resource]?.label || ''}`).join(Object.keys(marks).length ? '; ' : ', ');
    const repeat = n => n > 1 && n <= CORNER_REPEAT_MAX ? ` data-repeat="${n}"` : '';
    const chips = present.map(resource => `<span class="resource-chip ${resource} ${marks[resource]?.mark || ''}"${repeat(amounts[resource])} title="${marks[resource]?.title || `${amounts[resource]} ${RESOURCE_NAMES[resource]}`}">${cornerRepeat(resourceDot(resource, '', true), amounts[resource])}${marks[resource]?.icon || ''}</span>`).join('');
    return `<span class="resource-dots corner-dots" role="img" aria-label="${label}">${chips}</span>`;
  }

  // ---- The card face (rules #card-face): the printed card, the same wherever a whole card shows.
  // Its picture fills the card; a shade over its foot carries the name, the description and a
  // footer (convert and, on a military card, its type left, price right). card-face.css lays it out on a 63 x 88 mm sheet.
  // Symbols appear only inside the description; the hand's corner buttons are a separate layer.
  // A picture that fails to load is asked for once more by a fresh address; if that fails too (or
  // the card has no picture yet), the picture leaves and the face shows its emblem and its words.
  if (typeof globalThis.document?.addEventListener === 'function' && !document.cardFaceArtWatch) {
    document.cardFaceArtWatch = true;
    document.addEventListener('error', event => {
      const picture = event.target;
      if (!picture?.matches?.('img.cf-art')) return;
      if (!picture.dataset.retried) {
        picture.dataset.retried = 'true';
        const retry = new URL(picture.src);
        retry.searchParams.set('retry', '1');
        picture.src = retry.href;
        return;
      }
      picture.remove();
    }, true);
  }
  const FACE_ART_KEYS = new Map(Object.entries({ ...ALL_CARDS, ...BASIC_TACTICS }).map(([key, def]) => [def, key]));
  // The headline: the card's effect values (the corners' symbols) as one line, each with its number.
  function faceHeadline(parts) {
    const sym = key => `<span class="cf-sym">${VOCAB_ICONS[key]}</span>`;
    return parts.map(({ key, count }) => key === 'move' ? `${sym('move')}${count > 1 ? `+${count - 1}` : ''}`
      : key === 'build' ? `${sym('build')}${count > 1 ? ` up to ${count}` : ''}`
      : key === 'colonize' ? sym('colonize')
      : key === 'miss' || key === 'hit' ? `${count}${sym(key)}` : `+${count}${sym(key)}`).join('<span class="cf-sep" aria-hidden="true">·</span>');
  }
  // The description: two choices on one card ("Probe: … Excavate: …") read as two with an "or"
  // rule between them; any other text is one block. The symbols are iconText's, keeping every rules
  // word ("this volley", "permanent", "then") that the hand's shorter symbol lines leave out.
  // A first sentence that only repeats the headline in symbols ("+2 hits this volley.") is left to
  // the headline, except its rules words, which open the description ("This volley."); the rest of
  // the text follows unchanged.
  const FACE_KEPT_WORDS = [[/\bthis volley\b/i, 'This volley.'], [/\bpermanent Prestige\b/i, 'Permanent @prestige@.']];
  function faceText(text, parts = []) {
    const words = shown => iconText(shown, true);
    const choices = String(text).match(/^(Probe): (.+?) (Excavate): (.+)$/);
    if (!choices) {
      const [first, ...rest] = String(text).split(/(?<=\.) /), tokens = iconTokens(first);
      const said = [...tokens.matchAll(/(\d+) @(\w+)@/g)].map(([, n, key]) => `${n}${key}`).sort().join();
      const repeats = parts.length && !/[a-z]/i.test(tokens.replace(/@\w+@/g, '').replace(/\band\b/g, '')) && said === parts.map(part => `${part.count}${part.key}`).sort().join();
      const shown = repeats ? [...FACE_KEPT_WORDS.filter(([kept]) => kept.test(first)).map(([, line]) => line), ...rest].join(' ') : text;
      return shown ? `<span class="cf-small">${words(shown)}</span>` : '';
    }
    return `<span class="cf-small"><b>${choices[1]}:</b> ${words(choices[2])}</span><span class="cf-or">or</span><span class="cf-small"><b>${choices[3]}:</b> ${words(choices[4])}</span>`;
  }
  // A card whose text is a list: its opening sentence, then a bullet per entry ("Colony: …").
  function faceBullets(text, bullets) {
    const intro = String(text).split(/(?<=\.) /)[0];
    return `<span class="cf-small">${intro}</span><span class="cf-bullets">${bullets.map(bullet => {
      const [name, ...rest] = bullet.split(': ');
      return `<span class="cf-small cf-bullet"><b>${name}:</b> ${amountDots(rest.join(': '))}</span>`;
    }).join('')}</span>`;
  }
  // A price as one disc per resource, its count on a badge when more than one (rules #card-face).
  // marks: per resource { mark: 'short'|'locked', title } for a market price you cannot pay yet.
  function facePrice(cost, marks = {}) {
    const present = RESOURCES.filter(resource => cost?.[resource] > 0);
    if (!present.length) return '<span class="cf-price"></span>';
    const label = present.map(resource => `${cost[resource]} ${RESOURCE_NAMES[resource]}${marks[resource]?.label || ''}`).join(', ');
    return `<span class="cf-price" role="img" aria-label="Price: ${label}">${present.map(resource => `<span class="cf-disc ${resource}${marks[resource]?.mark ? ` ${marks[resource].mark}` : ''}" title="${marks[resource]?.title || `${cost[resource]} ${RESOURCE_NAMES[resource]}`}">${CORNER_RESOURCE_ICONS[resource]}${cost[resource] > 1 ? `<b class="cf-count">${cost[resource]}</b>` : ''}</span>`).join('')}</span>`;
  }
  // A price of N of any one resource you choose (an upgrade, the Trash pile): one disc of all four
  // colours with its count, read as "N of any one" (rules #buy).
  function faceAnyPrice(count, per = '') {
    return `<span class="cf-price cf-price-any" role="img" aria-label="Price: ${count} of any one resource${per ? ` ${per}` : ''}"><span class="cf-any" aria-hidden="true">any one</span><span class="cf-disc any" title="${count} of any one resource${per ? ` ${per}` : ''}"><b class="cf-count">${count}</b></span></span>`;
  }
  const faceEsc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // definition: the card's design; card: the copy (its level, whether it converts).
  // price: the price to show (default the printed market price; none for cards not for sale).
  // convert: the resource it converts to (default: a level I starter's).
  // art: false where the art manifest says the card has no picture yet (the gallery knows).
  // anyPrice: instead of a price, that many of any one resource (an upgrade offer).
  function cardFace(definition, card = {}, { price, priceMarks = {}, anyPrice = 0, convert, hidden = false, art = true, note = '' } = {}) {
    // The gallery passes a copy of the design carrying its key.
    const key = !art ? '' : FACE_ART_KEYS.get(definition) || (FACE_ART_KEYS.has(ALL_CARDS[definition.key] || BASIC_TACTICS[definition.key]) ? definition.key : '');
    const level = starterLevel(card);
    const levelMark = level === 3 ? ' III' : level === 2 ? ' II' : '';
    const text = printedText(definition, card);
    const parts = cardEffectParts(definition, card);
    const shownPrice = price !== undefined ? price : /^[NM]\d/.test(definition.code || '') ? definition.cost : null;
    // A copy converts by its own level (a design in the gallery shows what its level I converts to).
    const gain = convert !== undefined ? convert : card.key ? (canConvertCard(card) ? conversionGain(card) : null) : definition.resource || null;
    const gainResource = RESOURCES.find(resource => gain?.[resource]);
    // Only a military card names its type: it goes to a deck of its own.
    const type = definition.military ? 'Military' : '', small = definition.bullets ? faceBullets(text, definition.bullets) : faceText(text, parts);
    const motif = definition.military || definition.affinity === 'Military' ? 'fleet' : { move: 'fleet', construct: 'starbase', colonize: 'colony', probe: 'explorer', excavate: 'harvester' }[definition.order] || (definition.affinity === 'Settlement' || definition.kind === 'Expansion' ? 'colony' : 'starbase');
    // hidden: the card around it already names and reads the card for screen readers.
    return `<span class="card-face" style="--face-accent:${definition.accent || 'var(--gold)'}"${key ? ` data-art="${key}"` : ''}${hidden ? ' aria-hidden="true"' : ''}><span class="cf-sheet">`
      + `<span class="cf-backdrop" aria-hidden="true">${boardGlyph(motif, false)}</span>`
      + (key ? `<img class="cf-art" src="card-art/${key}.webp" alt="" loading="lazy" decoding="async" draggable="false">` : '')
      + `<span class="cf-shade"><span class="cf-name">${definition.name}${levelMark}</span>`
      + `<span class="cf-text" aria-hidden="true">${parts.length ? `<span class="cf-headline">${faceHeadline(parts)}</span>` : ''}${parts.length && small ? '<span class="cf-rule"></span>' : ''}${small}</span>`
      + `<span class="sr-only cf-said">${faceEsc(text)}</span>`
      + `<span class="cf-foot"><span class="cf-left"><span class="cf-convert${gainResource ? ` ${gainResource}` : ''}"${gainResource ? ` role="img" aria-label="Converts to ${gain[gainResource]} ${RESOURCE_NAMES[gainResource]}" title="Converts to ${gain[gainResource]} ${RESOURCE_NAMES[gainResource]}"` : ''}>${gainResource ? CORNER_RESOURCE_ICONS[gainResource] : ''}</span>${type ? `<span class="cf-type">${type}</span>` : ''}</span>${anyPrice ? faceAnyPrice(anyPrice) : facePrice(shownPrice, priceMarks)}</span>`
      + `</span><span class="cf-frame" aria-hidden="true"></span>${note ? `<span class="card-limit-note">${faceEsc(note)}</span>` : ''}</span></span>`;
  }

  // Each picture's focal point (card-art/manifest.json "focus": [x, y], fractions of the picture;
  // default the centre). The face shows a 63:88 crop of a wider picture: this places the crop so
  // the focal point sits as near its middle as the picture allows, as CSS for every face.
  function cardArtFocusCss(manifest) {
    const place = (focus, picture, box) => Math.min(100, Math.max(0, picture === box ? 50 : (focus * picture - box / 2) / (picture - box) * 100));
    return Object.entries(manifest?.cards || {}).filter(([, work]) => Array.isArray(work.focus)).map(([key, work]) => {
      const [w, h] = work.crop?.output || [2, 1], scale = Math.max(63 / w, 88 / h);
      return `.card-face[data-art="${key}"] .cf-art { --focus-x: ${place(work.focus[0], w * scale, 63).toFixed(1)}%; --focus-y: ${place(work.focus[1], h * scale, 88).toFixed(1)}%; }`;
    }).join('\n');
  }
  function loadCardArtFocus() {
    if (!globalThis.document?.head || !globalThis.fetch || document.querySelector('#card-art-focus')) return;
    fetch('card-art/manifest.json').then(response => response.ok ? response.json() : null).then(manifest => {
      const style = document.createElement('style'); style.id = 'card-art-focus'; style.textContent = cardArtFocusCss(manifest); document.head.append(style);
    }).catch(() => { /* Every picture keeps its centred crop. */ });
  }

  // Card data only, for the card gallery page: no galaxy, state, timers or storage.
  if (options.catalog === true) return {
    rulesVersion: `galactic-reach/${SAVE_FORMAT_VERSION}.${RULES_REVISION}`, MARKET_CARDS, ADVANCED_CARDS, MARKET_MILITARY, BASIC_TACTICS, BASIC_CARDS, RELIC_CARDS:EXPERIMENT_RELIC_CARDS,
    MARKET_SIZE, MARKET_TIERS, MARKET_TIER_SLOTS, marketTier, marketCopies, STARTING_LIMIT, SHIP_STATS, STRUCTURES, COLONY_LIFE_COST, WORLDSEED_LIFE_COST, DEFAULT_VICTORY_TARGET, VICTORY_TARGET_CHOICES, RESOURCES, RESOURCE_NAMES,
    // Shared, state-free presentation for the gallery's costs and card descriptions.
    resourceDots, iconText, BOARD_ICONS, boardGlyph, cardSymbols, cornerDots, costClusters, cardEffectParts, cardEffectLabel, cardFace, cardArtFocusCss, SUPPLY_CARDS, sortedHand
  };


  let cardSerial = 1;
  // Table settings chosen when a game is created (rules #victory). Saved in state.
  let newGameSettings = { ...(options.newGameSettings || {}) };
  // Counts turn starts in this session (not saved). A shared table uses it to keep
  // Undo inside the current turn; replaying the table log reproduces it exactly.
  let turnSerial = 0;
  let state;
  const bankSelection = { give: null, get: null };
  let storageAllocationDraft = null;
  let newGameLineup = null;
  let newGameHomeOrder = null;
  let archivePurgeCardId = null;
  let aiTimer = null;
  let automaticTimer = null;
  let clockReceivedAt = 0;
  function turnClockSeat() {
    if(state.winner!==null||state.pendingCombatReport||!['operations','buy'].includes(state.phase))return null;
    if(state.pendingCombat)return combatActor();
    if(state.pendingRelic)return state.pendingRelic.playerId;
    const overflow=overflowPlayer();
    return overflow>=0?overflow:state.activePlayer;
  }
  function advanceTurnClock(now=options.clockNow?.()??Date.now()) {
    const clock=state.turnClock||{elapsedMs:[0,0,0,0],activeSeat:null,startedAt:now};
    const at=Math.max(now,clock.startedAt);
    if(Number.isInteger(clock.activeSeat)&&clock.activeSeat>=0&&clock.activeSeat<4)
      clock.elapsedMs[clock.activeSeat]+=Math.max(0,at-clock.startedAt);
    clock.activeSeat=turnClockSeat();clock.startedAt=at;state.turnClock=clock;
    return clock;
  }
  function turnTimeMs(id,now=options.clockNow?.()??Date.now()) {
    const clock=state.turnClock;if(!clock)return 0;
    const since=network?clockReceivedAt:clock.startedAt;
    return (clock.elapsedMs[id]||0)+(!replayMode&&(clock.activeSeats??[clock.activeSeat]).includes(id)?Math.max(0,now-since):0);
  }
  function formatTurnTime(ms) {
    const seconds=Math.floor(Math.max(0,ms)/1000),minutes=Math.floor(seconds/60),hours=Math.floor(minutes/60);
    return hours?`${hours}:${String(minutes%60).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`:`${minutes}:${String(seconds%60).padStart(2,'0')}`;
  }
  function turnClockMarkup(id,place='name') {
    return `<time id="turn-clock-${place}-${id}" class="turn-clock" data-turn-clock="${id}" aria-live="off" title="Cumulative time making turn and combat choices">${formatTurnTime(turnTimeMs(id))}</time>`;
  }
  function tickTurnClocks() {
    if(!state)return;
    $$('[data-turn-clock]').forEach(node=>{
      const id=Number(node.dataset.turnClock),time=formatTurnTime(turnTimeMs(id));
      node.textContent=time;node.setAttribute('datetime',`PT${Math.floor(turnTimeMs(id)/1000)}S`);node.setAttribute('aria-label',`${state.players[id].name}: ${time} total turn time`);
      node.classList.toggle('running',!replayMode&&(state.turnClock?.activeSeats??[state.turnClock?.activeSeat]).includes(id));
    });
  }
  function queueTurnAutomation() {
    if(headless||replayMode||network)return;
    clearTimeout(automaticTimer);
    automaticTimer=setTimeout(()=>{
      automaticTimer=null;
      if(!autoPassIfHandEmpty())autoSkipBuy();
    },0);
  }
  let displayingCombatReport = false;
  let turnHistory = { pending: null, undo: null };
  // Browser-only notice for turns the interface finished on the player's behalf
  // (empty hand, or a Buy turn with no possible choice). It stays visible until the
  // player completes their next turn. Rules and legal actions are unchanged.
  let autoNotice = '', autoTurn = false;
  let gameHistory = null;
  let historyPosition = null;
  let historySaveFailed = false;
  let moonLayoutChoices = null;
  // A shared table's browser is a client of the server's table service: it renders
  // its seat's private view and sends that seat's choices. No rule runs here.
  let network = !headless && !replayMode ? options.network || null : null;
  // The seat this browser plays: always 0 for solo play and the headless engine.
  const ME = network ? network.seat : 0;
  // Whose command panels (resources, hand) are shown. Live play shows ME.
  let viewSeat = ME;

  const $ = (selector) => document.querySelector(selector);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  const coordKey = (q, r) => `${q},${r}`;
  const parseCoord = (key) => { let at=PARSED_COORDS.get(key); if (!at) PARSED_COORDS.set(key,at=Object.freeze(key.split(',').map(Number))); return at; };
  const clone = (value) => JSON.parse(JSON.stringify(value));

  function makeCard(key, starter = false) {
    return { key, id: `${key}-${cardSerial++}`, starter, upgraded: false };
  }

  // At a shared table every shuffle comes from the table's hidden-information
  // authority (options.shuffle returns a permutation of 0..n-1), so the table log
  // records it. Solo play and the arena draw from `random` exactly as before.
  function shuffled(array, purpose = 'shuffle') {
    if (options.shuffle) {
      const order = options.shuffle(array.length, purpose);
      if (!Array.isArray(order) || order.length !== array.length || new Set(order).size !== array.length || order.some(i => !Number.isInteger(i) || i < 0 || i >= array.length))
        throw new Error('The table authority returned an invalid shuffle.');
      return order.map(i => array[i]);
    }
    const copy = [...array];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function randomizedMoonPositions(worlds, homes, cornerPortal) {
    // Enumerate the bounded legal space once. Sampling it needs no random retries,
    // including when tests supply a constant RNG. The chosen positions alone save.
    const moonDistance=(a,b)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[0]+a[1]-b[0]-b[1]));
    if (moonLayoutChoices?.cornerPortal !== cornerPortal) {
      const pools = homes.map(()=>[]);
      for (let q=-BOARD_RADIUS;q<=BOARD_RADIUS;q++) for (let r=-BOARD_RADIUS;r<=BOARD_RADIUS;r++) {
        const key=coordKey(q,r);
        if (!boardHas(key) || worlds.some(([a,b])=>moonDistance([q,r],[a,b])<3)) continue;
        const distances=homes.map(([a,b])=>moonDistance([q,r],[a,b])), nearest=Math.min(...distances);
        if (nearest<4 || nearest>7 || distances.filter(d=>d===nearest).length!==1) continue;
        pools[distances.indexOf(nearest)].push({point:[q,r],distance:nearest});
      }
      moonLayoutChoices=Object.assign([],{cornerPortal});
      const choose=(picked,distances)=>{
        if (picked.length===4) {
          const nearest=picked.map((p,i)=>Math.min(...picked.filter((_,j)=>j!==i).map(other=>moonDistance(p,other))));
          const q=picked.reduce((sum,p)=>sum+p[0],0),r=picked.reduce((sum,p)=>sum+p[1],0);
          if (Math.max(...nearest)-Math.min(...nearest)>2 || Math.max(Math.abs(q),Math.abs(r),Math.abs(q+r))>8) return;
          moonLayoutChoices.push([...picked]);return;
        }
        for (const {point,distance} of pools[picked.length]) {
          const nextDistances=[...distances,distance];
          if (Math.max(...nextDistances)-Math.min(...nextDistances)>1 || picked.some(other=>moonDistance(point,other)<6)) continue;
          choose([...picked,point],nextDistances);
        }
      };
      choose([],[]);
      if (!moonLayoutChoices.length) throw new Error('The approved world layout has no balanced moon placements.');
    }
    const choice=options.shuffle ? shuffled(moonLayoutChoices.map((_,i)=>i),'moon-layout')[0] : Math.floor(random()*moonLayoutChoices.length);
    return moonLayoutChoices[choice].map(point=>[...point]);
  }

  function centralTerrainPositions(cornerPortal) {
    // The two corner worlds touch the rim, or sit one hex in when the portal needs the corners.
    const corner=cornerPortal?8:9;
    const slots=[[corner,-corner],[-corner,corner],[6,-3],[3,-6],[-3,-3],[-6,3],[-3,6],[3,3]], edge=BOARD_RADIUS-1;
    const homes=[[-edge,0],[0,-edge],[edge,0],[0,edge]];
    return {worlds:[...shuffled(slots,'world-positions'),[0,0]],moons:randomizedMoonPositions([...homes,...slots,[0,0]],homes,cornerPortal)};
  }

  function generateGalaxy(homeOrder=DEFAULT_HOME_ORDER, cornerPortal=false) {
    // Seven-hex home worlds touch the rim; first AI Shipyards use the inward Energy hex.
    const edge = BOARD_RADIUS - 1;
    const physicalHomes = [[-edge,0],[0,-edge],[edge,0],[0,edge]];
    const homeCenters = homeOrder.map(slot=>physicalHomes[slot]);
    const layout = centralTerrainPositions(cornerPortal);
    const centers = [...homeCenters, ...layout.worlds];
    const names = ['Asterion','Borealis','Cygnus','Draco','Erebus','Fornax','Gemini','Helios','Icarus','Juno','Kepler','Lyra','Meridian'];
    const homes = new Map(HOME_CLUSTER_OWNERS);
    const relicSectors = new Map(RELIC_SECTORS);
    const resourceCycle = ['matter','energy','biomass','data'];
    const numerals = ['I','II','III','IV','V','VI','VII'];
    const planets = {};
    const clusters = [];
    centers.forEach(([q,r], clusterIndex) => {
      const coords = [[q,r], ...DIRECTIONS.map(([dq,dr]) => [q+dq,r+dr])];
      const homeOwner = homes.has(clusterIndex) ? homes.get(clusterIndex) : null;
      const originalStart = HOME_STARTS.find(start => start.cluster === clusterIndex);
      const homeStart = originalStart && {...originalStart,inwardSector:HOME_STARTS[homeOrder[clusterIndex]].inwardSector};
      const types = homeOwner !== null
        ? ['matter','energy','biomass','data','matter','energy','data']
        : shuffled(Array.from({ length: 7 }, (_, index) => resourceCycle[(clusterIndex * 2 + index) % 4]),`world-sectors:${clusterIndex}`);
      if (homeStart && types[homeStart.inwardSector] !== 'energy') {
        const energySector = types.findIndex((type,index) => type === 'energy' && index !== homeStart.colonySector);
        [types[homeStart.inwardSector],types[energySector]] = [types[energySector],types[homeStart.inwardSector]];
      }
      clusters.push({
        id: clusterIndex, kind: 'world', name: names[clusterIndex], center: coordKey(q,r),
        coords: coords.map(([cq,cr]) => coordKey(cq,cr)),
        scannedBy: homeOwner === null ? [] : [0,1,2,3], revealedBy: homeOwner === null ? [] : [0,1,2,3]
      });
      coords.forEach(([cq,cr], planetIndex) => {
        const isHomeColony = Boolean(homeStart && planetIndex === homeStart.colonySector);
        const owner = isHomeColony ? homeOwner : null;
        const type = types[planetIndex];
        planets[coordKey(cq,cr)] = {
          q: cq, r: cr, cluster: clusterIndex, name: `${names[clusterIndex]} ${numerals[planetIndex]}`,
          type, special: relicSectors.get(clusterIndex) === planetIndex ? 'relic' : null,
          owner, originalFounder: isHomeColony ? owner : null, hasColony: isHomeColony,
          upgrade: null, upgradeLevel: 0,
          relicClaimed: false, conquest: owner !== null ? false : null
        };
      });
    });
    layout.moons.forEach(([q,r],index)=>{
      const key=coordKey(q,r), id=clusters.length, name=`Moon ${index+1}`;
      clusters.push({id,kind:'moon',name,center:key,coords:[key],scannedBy:[],revealedBy:[]});
      planets[key]={q,r,cluster:id,name,type:'moon',special:'relic',owner:null,originalFounder:null,
        hasColony:false,upgrade:null,upgradeLevel:0,relicClaimed:false,conquest:null};
    });
    return { planets, clusters, homes };
  }

  function createPlayer(index, lineup = DEFAULT_LINEUP) {
    const deck = [];
    for (let i = 0; i < 3; i += 1) deck.push(makeCard('move',true), makeCard('construct',true));
    const faction = index === 0 ? 0 : lineup[index - 1];
    const strategy=index===0?'human':configuredBotProfiles()[faction-1];
    return {
      id: index, name: strategy==='maxbot'?'MaxBot':options.names?.[index] || PLAYER_NAMES[faction], color: PLAYER_COLORS[faction], strategy,
      resources: { matter: 0, energy: 0, biomass: 2, data: 2 }, deck: shuffled(deck,`deck:${index}`), discard: [], hand: [], inPlay: [],
      resourceLimits: { matter:4, energy:4, biomass:4, data:4 }, storageUpgrades: 0, storagePurchases: 0, storage: [], initialShipyardCoord: null, cardsPurchased: 0, relicsExcavated: 0, combatVictories: 0, passed: false, tradeUsed: false, bought: 0,
      buyDiscountEach: 0, buyHubDiscounts: 0, bankExchangeResources: [], buyStartDiscardIds: [], buyStartInPlayIds: [], buyStartHandIds: [], buyStartMilitaryIds: [], combatBonus: 0, military: [], trashedBattleCards: [], battleDiscard: [], cardPrestige: 0,
      tradesWith: [0,0,0,0], ...(options.controllers ? {controller: options.controllers[index]} : {})
    };
  }

  function newState() {
    cardSerial = 1;
    // Solo positions are shuffled; authority/simulation defaults and the practice game stay fixed.
    const solo = !headless && !network && !replayMode && !TUTORIAL;
    const homeOrder = validHomeOrder(options.homeOrder) ? [...options.homeOrder]
      : validHomeOrder(newGameSettings.homeOrder) ? [...newGameSettings.homeOrder]
      : solo ? rollHomeOrder() : DEFAULT_HOME_ORDER;
    // The practice game keeps the portal: one of its lessons crosses it.
    const cornerPortal = TUTORIAL || (options.cornerPortal ?? newGameSettings.cornerPortal) === true;
    const dormantEngine = !TUTORIAL && (options.dormantEngine ?? newGameSettings.dormantEngine) === true;
    const galaxy = generateGalaxy(homeOrder, cornerPortal);
    // The rival lineup is dealt after the map, so a solo game's galaxy is unchanged by it.
    const lineup = validLineup(options.lineup) ? options.lineup : validLineup(newGameSettings.lineup) ? newGameSettings.lineup
      : headless || options.names ? DEFAULT_LINEUP : rollLineup();
    const players = [0,1,2,3].map(index => createPlayer(index, lineup));
    if (dormantEngine) players.forEach(player => { player.enginePrestige = 0; });
    const fleets = {};
    // Rules #market: one shuffled deck per price tier, each mixing normal-deck and military cards.
    const marketDecks = Object.fromEntries(MARKET_TIERS.map(tier => [tier.id, shuffled(Object.keys(MARKET_CARDS).filter(key => marketTier(key) === tier.id)
      .flatMap(key => Array.from({ length: marketCopies(key) }, () => makeCard(key))), `market-deck:${tier.id}`)]));
    const target = Number(options.victoryTarget ?? newGameSettings.victoryTarget);
    const relicDeck = shuffled(Object.keys(headless&&options.parallelTurns?EXPERIMENT_RELIC_CARDS:RELIC_CARDS).map(key=>makeCard(key)),'relic-deck');
    const relicRow = [relicDeck.pop(),relicDeck.pop(),relicDeck.pop()];
    // Rules #setup: each faction draws its opening five before Round 1 Production.
    players.forEach(player => drawCards(player, 5));
    const initial = {
      version: SAVE_FORMAT_VERSION, round: 1, phase: 'production', firstPlayer: 0, activePlayer: 0, players,
      ...(solo || validHomeOrder(options.homeOrder) ? {homeOrder:[...homeOrder]} : {}),
      portalLinks: cornerPortal ? {...CORNER_PORTAL_LINKS} : {}, ...(dormantEngine ? {dormantEngine} : {}), planets: galaxy.planets, clusters: galaxy.clusters, fleets, marketDecks, market: [], capacitySupply: CAPACITY_SUPPLY,
      selected: null, actionMode: null, actionCardId: null, actionOptions: {}, moveSource: null, reachable: [],
      turnStage: 'waiting', operationsTurn: null, log: [], winner: null,
      lastCombat: null, pendingCombat: null, pendingMove: null, pendingCombatReport: null, relicDeck, relicRow,
      tradeOffers: [], nextTradeOfferId: 1, pendingColonyBuild: null, pendingConstruct: null, pendingTerraform: null, pendingConsortium: null,
      visibilityRevision: 4, rulesRevision: RULES_REVISION, convertOnBuyPass: true, ...(CHANNEL ? {devRules: RULES_ID} : {}),
      ...(headless&&options.parallelTurns ? {parallelTurns:{serial:0}} : {}),
      victoryTarget: VICTORY_TARGET_CHOICES.includes(target) ? target : DEFAULT_VICTORY_TARGET
    };
    if (!headless) {
      gameHistory = {format:1, rulesVersion:`galactic-reach/${SAVE_FORMAT_VERSION}.${RULES_REVISION}`, complete:true, initialState:clone(initial), events:[]};
      historyPosition = auditPosition(initial);
    }
    return initial;
  }

  // The append-only audit is outside state: undo snapshots and arena observations
  // must not duplicate the whole history or reveal private cards to policies.
  function auditPosition(position = state) {
    return {
      round:position.round, phase:position.phase, activePlayer:position.activePlayer, winner:position.winner, operationsTurn:clone(position.operationsTurn||null), turnClock:clone(position.turnClock||null),
      players:position.players.map(player=>({
        resources:clone(player.resources), resourceLimits:clone(player.resourceLimits), prestige:prestigeBreakdown(player.id,position), storageUpgrades:player.storageUpgrades, storagePurchases:player.storagePurchases,
        cardsPurchased:player.cardsPurchased, relicsExcavated:player.relicsExcavated, combatVictories:player.combatVictories, ...(player.enginePrestige===undefined?{}:{enginePrestige:player.enginePrestige}), cardPrestige:player.cardPrestige, cardPrestigeSources:clone(player.cardPrestigeSources||{}), military:clone(player.military),
        passed:player.passed, bought:player.bought, bankExchangeResources:[...(player.bankExchangeResources||[])],
        hand:clone(player.hand), deck:clone(player.deck), discard:clone(player.discard), inPlay:clone(player.inPlay)
      })),
      planets:clone(position.planets), clusters:clone(position.clusters), fleets:clone(position.fleets),
      market:clone(position.market), relicRow:clone(position.relicRow), tradeOffers:clone(position.tradeOffers),
      pendingConstruct:clone(position.pendingConstruct || null), lastCombat:clone(position.lastCombat)
    };
  }

  function auditChanges(before, after, path = [], changes = []) {
    if (JSON.stringify(before) === JSON.stringify(after)) return changes;
    if (before && after && typeof before === 'object' && typeof after === 'object' && !Array.isArray(before) && !Array.isArray(after)) {
      for (const key of new Set([...Object.keys(before),...Object.keys(after)])) auditChanges(before[key],after[key],[...path,key],changes);
    } else if (path.length === 1 && path[0] === 'players') {
      after.forEach((player,id)=>auditChanges(before[id],player,[...path,String(id)],changes));
    } else changes.push({path,before:before ?? null,after:after ?? null});
    return changes;
  }

  function appendHistory(text, detail = {}) {
    if (headless || replayMode || !gameHistory) return;
    const position = auditPosition();
    const changes = auditChanges(historyPosition,position);
    if (!text && !changes.length) return;
    const actor = detail.actor ?? state.players.find(player=>text?.startsWith(player.name) || (player.id===ME && text?.startsWith('You ')))?.id ?? null;
    gameHistory.events.push({seq:gameHistory.events.length+1,round:state.round,phase:state.phase,actor,
      kind:detail.kind || (text?'event':'position'),text:text || 'Position updated.',changes,...detail});
    historyPosition = position;
  }

  function stateSignature(position, version = 2) {
    // Detect an interrupted two-key write or a different game's history. This is
    // an integrity marker, not a security primitive or a seed for the game RNG.
    let hash = 2166136261;
    // Account storage may reorder object keys. Array order (including decks)
    // still matters. Version 1 remains readable for existing browser histories.
    const canonical = value=>Array.isArray(value)?value.map(canonical):value && typeof value==='object'
      ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])) : value;
    const text = JSON.stringify(version===1?position:canonical(position));
    for (let n=0;n<text.length;n++) hash = Math.imul(hash ^ text.charCodeAt(n),16777619) >>> 0;
    return `${text.length}:${hash.toString(16)}`;
  }

  function loadGameHistory() {
    let saved;
    try { saved = JSON.parse(storage.getItem(HISTORY_KEY) || 'null'); } catch (_) {}
    const rulesVersion = `galactic-reach/${SAVE_FORMAT_VERSION}.${RULES_REVISION}`;
    if (saved?.format===1 && saved.rulesVersion===rulesVersion && saved.stateSignature===stateSignature(state,saved.signatureVersion || 1) && Array.isArray(saved.events)) {
      gameHistory = saved;
    } else {
      for (const snapshot of [turnHistory.pending,turnHistory.undo]) if (snapshot) snapshot.historyCursor = null;
      gameHistory = {format:1,rulesVersion,complete:false,initialState:null,
        coverageNote:'Full history was unavailable for this position. Only retained messages and subsequent events are included.',
        events:[...state.log].reverse().map((text,index)=>({seq:index+1,round:Number(/^R(\d+)/.exec(text)?.[1]) || null,phase:null,actor:null,kind:'retained',text,changes:[]}))};
    }
    historyPosition = auditPosition();
  }

  // Keep the practice generator and serials in the same position as the cards they produced.
  function captureTutorialRuntime() {
    if (TUTORIAL) state.tutorialRuntime = { random: options.tutorialRandom.snapshot(), cardSerial, turnSerial };
  }

  function restoreTutorialRuntime() {
    const runtime = state.tutorialRuntime;
    options.tutorialRandom.restore(runtime.random);
    cardSerial = runtime.cardSerial;
    turnSerial = runtime.turnSerial;
  }

  function saveGame() {
    if(!replayMode&&!network&&(!headless||options.clockNow))advanceTurnClock();
    if (headless || replayMode || network) return;
    captureTutorialRuntime();
    appendHistory();
    gameHistory.signatureVersion = 2;
    gameHistory.stateSignature = stateSignature(state);
    historySaveFailed = false;
    try {
      storage.setItem(HISTORY_KEY,JSON.stringify(gameHistory));
      storage.setItem(TURN_HISTORY_KEY,JSON.stringify(turnHistory));
      storage.setItem(SAVE_KEY,JSON.stringify(state));
    } catch (_) { historySaveFailed = true; }
    options.onSave?.({state,turnHistory,gameHistory});
    $$('[data-faction-player]').forEach(button=>button.addEventListener('click',()=>showPrestigeBreakdown(Number(button.dataset.factionPlayer))));
    renderHistoryStatus();
  }

  function saveTurnHistory() {
    saveGame();
  }

  function renderHistoryStatus() {
    if (headless || replayMode) return;
    $('#history-status').textContent = historySaveFailed
      ? 'Browser save unavailable. Keep this page open and export a report to keep your history.'
      : gameHistory?.complete ? 'Full history retained from setup.' : 'Partial history: earlier actions are unavailable.';
  }

  function createGameReport() {
    // A report is a read-only snapshot. Pending deltas belong in this copy only.
    const history = clone(gameHistory);
    const changes = auditChanges(historyPosition,auditPosition());
    if (changes.length) history.events.push({seq:history.events.length+1,round:state.round,phase:state.phase,actor:null,kind:'position',text:'Current position at export.',changes});
    history.signatureVersion = 2;
    history.stateSignature = stateSignature(state);
    const changeText = change=>{
      const path=change.path;
      if (path[0]==='players' && path[2]==='resources') {
        const delta=change.after-change.before;
        return `${state.players[Number(path[1])].name}: ${delta>=0?'+':''}${delta} ${RESOURCE_NAMES[path[3]]}`;
      }
      if (path[0]==='players' && path[2]==='prestige' && path[3]==='total') return `${state.players[Number(path[1])].name}: ${change.after-change.before>=0?'+':''}${change.after-change.before} Prestige (${change.after} total)`;
      return '';
    };
    return {
      reportFormat:'galactic-reach-game-report/1', rulesVersion:history.rulesVersion,
      round:state.round, phase:state.phase, activePlayer:state.activePlayer, winner:state.winner,
      coverage:{complete:history.complete,note:history.coverageNote || 'History retained from setup.',events:history.events.length},
      factions:state.players.map(player=>({id:player.id,name:player.name,controller:player.id===ME?'human':'computer',
        botProfile:player.id===ME?null:{strategy:player.strategy,implementation:'browser-ai',rulesVersion:history.rulesVersion},
        resources:clone(player.resources),resourceLimits:clone(player.resourceLimits),capacity:playerCapacity(player.id),points:prestigeBreakdown(player.id),
        cards:{hand:player.hand.length,deck:player.deck.length,discard:player.discard.length,inPlay:player.inPlay.length,purchased:player.cardsPurchased || 0}})),
      save:{state:clone(state),turnHistory:clone(turnHistory),gameHistory:history},
      logText:[history.complete?'Complete history from setup.':history.coverageNote,...history.events.map(event=>`#${event.seq} R${event.round ?? '?'} ${event.phase || ''} · ${event.text}${event.kind==='undo'?(Number.isInteger(event.undone.from)?` [rolls back #${event.undone.from}–#${event.undone.to}]`:' [earlier event range unavailable]'):''}${event.changes.map(changeText).filter(Boolean).map(text=>' | '+text).join('')}`)].join('\n')
    };
  }

  function downloadGameReport() {
    if (headless || replayMode) return;
    const report = createGameReport();
    const url = URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const link = document.createElement('a');
    link.href = url; link.download = `galactic-reach-${SAVE_FORMAT_VERSION}.${RULES_REVISION}-round-${state.round}-report.json`;
    link.click();
    globalThis.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  function loadTurnHistory() {
    try {
      const raw = storage.getItem(TURN_HISTORY_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        turnHistory.pending = parsed.pending || null;
        turnHistory.undo = parsed.undo || null;
      }
    } catch (_) {
      turnHistory = { pending: null, undo: null };
    }
  }

  function clearTurnHistory() {
    turnHistory = { pending: null, undo: null };
    try { storage.removeItem(TURN_HISTORY_KEY); } catch (_) {}
  }

  function captureHumanTurn(label) {
    if (headless) return;
    captureTutorialRuntime();
    turnHistory.pending = { state: clone(state), cardSerial, label, historyCursor:gameHistory?.events.length || 0 };
    saveTurnHistory();
  }

  function completeHumanTurn() {
    if (!autoTurn) autoNotice = '';
    if (!turnHistory.pending) return;
    turnHistory.undo = turnHistory.pending;
    turnHistory.pending = null;
    saveTurnHistory();
  }

  function undoLastTurn() {
    if (TUTORIAL) return; // Use the tutorial’s Back button to rewind the lesson and the table together.
    if (!turnHistory.undo || state.pendingConstruct || state.pendingTerraform || state.pendingCombatReport || state.pendingCombat || state.pendingMove || overflowPlayer()>=0) return;
    const snapshot = turnHistory.undo;
    const clock=state.turnClock;
    clearTimeout(aiTimer);
    clearTimeout(automaticTimer);
    const lastEvent = gameHistory.events.length;
    state = clone(snapshot.state);
    if(clock)state.turnClock=clock;
    if (TUTORIAL) restoreTutorialRuntime();
    else cardSerial = snapshot.cardSerial;
    turnHistory.undo = null;
    const knownRange = Number.isInteger(snapshot.historyCursor) && snapshot.historyCursor < lastEvent;
    appendHistory(`${snapshot.label} restored with Undo.`,{kind:'undo',actor:0,undone:knownRange?{from:snapshot.historyCursor+1,to:lastEvent}:{from:null,to:null,reason:'Earlier event range unavailable.'}});
    turnHistory.pending = { state: clone(state), cardSerial, label: snapshot.label, historyCursor:gameHistory.events.length };
    saveTurnHistory();
    const messageDialog = $('#message-dialog');
    if (messageDialog.open) messageDialog.close();
    $('#trade-response').textContent = '';
    saveGame();
    render();
    toast(`${snapshot.label} restored.`);
  }

  // A save this engine will not resume is left untouched; the reason goes to the console,
  // because the page itself only says the save could not be loaded.
  function rejectSave(reason) {
    globalThis.console?.warn?.(`Heirs Ad Astra did not load the save at ${SAVE_KEY}: ${reason}`);
    return false;
  }

  function loadGame() {
    try {
      const raw = storage.getItem(SAVE_KEY);
      if (!raw) return options.requireSave ? rejectSave('no save under this key') : false;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== SAVE_FORMAT_VERSION || parsed.rulesRevision !== RULES_REVISION)
        return rejectSave(`it was dealt with rules ${parsed?.version}.${parsed?.rulesRevision}, not ${SAVE_FORMAT_VERSION}.${RULES_REVISION}`);
      if (CHANNEL && parsed.devRules !== RULES_ID) return rejectSave(`it was dealt with dev rules ${parsed.devRules || '(none)'}, not ${RULES_ID}`);
      if (TUTORIAL) {
        const runtime = parsed.tutorialRuntime;
        if (parsed.tutorialRules !== options.tutorialRules || !runtime ||
            !Number.isInteger(runtime.random) || runtime.random < 0 || runtime.random > 0xffffffff ||
            !Number.isSafeInteger(runtime.cardSerial) || runtime.cardSerial < 1 ||
            !Number.isSafeInteger(runtime.turnSerial) || runtime.turnSerial < 0)
          return rejectSave('the practice scenario has been updated');
      }
      // A save from before the tiered market has one market deck; it belongs to the earlier rules.
      if (!parsed.marketDecks) return rejectSave('it has no tiered market decks');
      if (!Array.isArray(parsed.players) || parsed.players.length!==4 || parsed.players.some(p=>!p.resourceLimits || RESOURCES.some(r=>!Number.isSafeInteger(p.resourceLimits[r])||p.resourceLimits[r]<4))) return rejectSave('its players or resource limits are malformed');
      state = parsed;
      if (!Number.isInteger(state.capacitySupply)) state.capacitySupply = CAPACITY_SUPPLY;
      state.players.forEach(p => { if (!Array.isArray(p.storage)) p.storage = []; });
      loadGameHistory();
      if (TUTORIAL) restoreTutorialRuntime();
      else cardSerial = Math.max(1, ...state.players.flatMap(p => [...p.deck, ...p.discard, ...p.hand, ...p.inPlay, ...(p.storage || [])].map(c => Number(String(c.id).split('-').pop()) || 0)), ...state.market.map(c => Number(String(c.id).split('-').pop()) || 0)) + 1;
      if (!state.visibilityRevision) {
        const everyone = [0,1,2,3];
        HOME_CLUSTER_OWNERS.forEach(([clusterIndex]) => {
          state.clusters[clusterIndex].scannedBy = [...everyone];
          state.clusters[clusterIndex].revealedBy = [...everyone];
        });
        state.clusters.forEach(cluster => {
          if (cluster.revealedBy?.length) cluster.revealedBy = [...everyone];
        });
        state.visibilityRevision = 4;
        clearTurnHistory();
        saveGame();
      }
      return true;
    } catch (error) { return rejectSave(`it could not be read (${error?.message || error})`); }
  }

  function logEvent(text) {
    state.log.unshift(`R${state.round} · ${text}`);
    appendHistory(text);
  }

  function getFleet(coord, player) {
    return state.fleets[coord]?.[player] || null;
  }

  function ensureFleet(coord, player) {
    state.fleets[coord] = state.fleets[coord] || {};
    state.fleets[coord][player] = state.fleets[coord][player] || { settler: 0, explorer: 0, fleet: 0 };
    if (state.fleets[coord][player].explorer === undefined) state.fleets[coord][player].explorer = 0;
    return state.fleets[coord][player];
  }

  function fleetCount(fleet) {
    return fleet ? (fleet.settler || 0) + (fleet.explorer || 0) + (fleet.fleet || 0) : 0;
  }

  // Rules #movement: five Destroyers per faction per hex; civilians use no Destroyer places.
  // A stationary Move removes and returns the same ships, rather than adding them twice.
  function canJoinFleet(coord, playerId, units, source = null) {
    return (getFleet(coord,playerId)?.fleet || 0) + (source===coord ? 0 : units?.fleet || 0) <= MAX_FLEETS_PER_GROUP;
  }

  function fleetPower(fleet) {
    return fleet?.fleet || 0;
  }

  function fleetMove(fleet) {
    if (!fleet || !fleetCount(fleet)) return 0;
    return Math.min(...Object.entries(SHIP_STATS)
      .filter(([type]) => fleet[type] > 0).map(([,ship]) => ship.move));
  }

  function combatShipCount(fleet) {
    return fleet ? (fleet.settler || 0) + (fleet.fleet || 0) : 0;
  }

  // Rules #resources: an owned planet hex produces 1; in 32.37 a Harvester hex produces 2, and 3 with an Upgrade.
  function ownerProductionAmount(planet) {
    if (!RESOURCES.includes(planet.type)) return 0;
    const improved=planet.improved && planet.upgrade==='harvester' ? UPGRADE_PRODUCTION : 0;
    return (planet.upgrade==='harvester' ? HARVESTER_YIELD : 1) + improved;
  }

  function fleetGroup(fleet, group = 'all') {
    if (!fleet) return null;
    if (group === 'explorer') return { settler: 0, explorer: fleet.explorer || 0, fleet: 0 };
    if (group === 'ships') return { settler: fleet.settler || 0, explorer: 0, fleet: fleet.fleet || 0 };
    return clone(fleet);
  }

  // Rules #movement (33.38): a Move order moves any chosen units of one faction on one hex.
  // `units` counts each type; without it, `moveGroup` names the whole group (all combat
  // ships, or the Archaeologist team). Ordinary orders keep those groups separate; Gravity
  // Scepter can displace a mixed subset.
  function moveSelection(fleet, options = {}) {
    if (!fleet) return null;
    const requested = options.units || fleetGroup(fleet, options.moveGroup || (combatShipCount(fleet) ? 'ships' : 'explorer'));
    const chosen = { settler: 0, explorer: 0, fleet: 0 };
    for (const type of Object.keys(SHIP_STATS)) {
      const amount = requested[type] ?? 0;
      if (!Number.isInteger(amount) || amount < 0 || amount > (fleet[type] || 0)) return null;
      chosen[type] = amount;
    }
    if (!fleetCount(chosen) || (chosen.explorer && combatShipCount(chosen) && !options.relicDisplacement)) return null;
    return chosen;
  }

  // A Move order is named by what it moves: Archaeologists travel apart from the rest, and the other
  // group is named for the Settlers and Destroyers actually in it.
  function moveOrderLabel(units) {
    if (units?.explorer && !units.settler && !units.fleet) return 'Move Archaeologists';
    if (units?.settler && !units.fleet) return 'Move Settlers';
    if (units?.fleet && !units.settler) return 'Move Destroyers';
    return 'Move Settlers & Destroyers';
  }

  function formatFleet(fleet) {
    if (!fleet || !fleetCount(fleet)) return 'No ships';
    const parts = [];
    if (fleet.settler) parts.push(`${fleet.settler} Settler${fleet.settler === 1 ? '' : 's'}`);
    if (fleet.explorer) parts.push(`${fleet.explorer} Archaeologist${fleet.explorer === 1 ? '' : 's'}`);
    if (fleet.fleet) parts.push(`${fleet.fleet} Destroyer${fleet.fleet === 1 ? '' : 's'}`);
    return parts.join(', ');
  }

  function resourceLimits(playerId) {
    return state.players[playerId].resourceLimits;
  }

  // This sum is report information, never a shared storage allowance.
  function playerCapacity(playerId) {
    return RESOURCES.reduce((sum,r)=>sum+resourceLimits(playerId)[r],0);
  }

  function resourceExcess(playerId, resources = state.players[playerId].resources) {
    return Object.fromEntries(RESOURCES.map(r=>[r,Math.max(0,resources[r]-resourceLimits(playerId)[r])]));
  }

  function totalResourceExcess(playerId) {
    return RESOURCES.reduce((sum,r)=>sum+resourceExcess(playerId)[r],0);
  }

  function storageAllocations(points = STORAGE_UPGRADE.capacity) {
    const options=[];
    for(let matter=0;matter<=points;matter++) for(let energy=0;energy<=points-matter;energy++) for(let biomass=0;biomass<=points-matter-energy;biomass++) options.push({matter,energy,biomass,data:points-matter-energy-biomass});
    return options;
  }

  function validStorageAllocation(allocation, points = STORAGE_UPGRADE.capacity) {
    return allocation && typeof allocation==='object' && !Array.isArray(allocation)
      && Object.keys(allocation).every(r=>RESOURCES.includes(r))
      && RESOURCES.every(r=>Number.isInteger(allocation[r])&&allocation[r]>=0&&allocation[r]<=points)
      && RESOURCES.reduce((sum,r)=>sum+allocation[r],0)===points;
  }

  function capacityPoints(playerId, points) {
    return Math.min(points, RESOURCES.reduce((n,r)=>n+Math.max(0,MAX_RESOURCE_LIMIT-resourceLimits(playerId)[r]),0));
  }
  function validCapacityAllocation(playerId, allocation, points) {
    return validStorageAllocation(allocation,capacityPoints(playerId,points))
      && RESOURCES.every(r=>allocation[r]<=Math.max(0,MAX_RESOURCE_LIMIT-resourceLimits(playerId)[r]));
  }
  function capacityAllocations(playerId, points) {
    return storageAllocations(capacityPoints(playerId,points)).filter(a=>validCapacityAllocation(playerId,a,points));
  }
  function addStorageCapacity(playerId, allocation) {
    RESOURCES.forEach(r=>{resourceLimits(playerId)[r]+=Math.min(allocation[r]||0,Math.max(0,MAX_RESOURCE_LIMIT-resourceLimits(playerId)[r]));});
  }
  function awardCardPrestige(playerId, key, amount) {
    if (!amount) return;
    const p=state.players[playerId];
    p.cardPrestige=(p.cardPrestige||0)+amount;
    p.cardPrestigeSources ||= {};
    p.cardPrestigeSources[key]=(p.cardPrestigeSources[key]||0)+amount;
  }

  function totalResources(player) {
    return RESOURCES.reduce((sum, resource) => sum + player.resources[resource], 0);
  }

  function canAfford(player, cost, discountData = 0, discountMatter = 0, discountEnergy = 0) {
    return RESOURCES.every(resource => {
      let required = cost[resource] || 0;
      if (resource === 'data') required = Math.max(0, required - discountData);
      if (resource === 'matter') required = Math.max(0, required - discountMatter);
      if (resource === 'energy') required = Math.max(0, required - discountEnergy);
      return player.resources[resource] >= required;
    });
  }

  function payCost(player, cost, discountData = 0, discountMatter = 0, discountEnergy = 0) {
    if (!canAfford(player, cost, discountData, discountMatter, discountEnergy)) return false;
    RESOURCES.forEach(resource => {
      let required = cost[resource] || 0;
      if (resource === 'data') required = Math.max(0, required - discountData);
      if (resource === 'matter') required = Math.max(0, required - discountMatter);
      if (resource === 'energy') required = Math.max(0, required - discountEnergy);
      player.resources[resource] -= required;
    });
    return true;
  }

  function resourceDot(resource, className = '', corner = false) {
    return `<span class="resource-symbol ${resource} ${className}" aria-hidden="true">${corner ? CORNER_RESOURCE_ICONS[resource] : RESOURCE_DETAILS[resource].icon}</span>`;
  }

  function resourceDots(cost) {
    const present = RESOURCES.filter(resource => cost?.[resource]);
    if (!present.length) return '<span class="resource-free">Free</span>';
    const label = present.map(resource => `${cost[resource]} ${RESOURCE_NAMES[resource]}`).join(', ');
    const chips = present.map(resource => `<span class="resource-chip ${resource}" title="${cost[resource]} ${RESOURCE_NAMES[resource]}">${resourceDot(resource)}<strong>${cost[resource]}</strong></span>`).join('');
    return `<span class="resource-dots" role="img" aria-label="${label}">${chips}</span>`;
  }

  // A card's effect in the vocabulary: the same sentence with its recurring ideas as glyphs.
  function iconText(text, keepRulesWords = false) {
    return resourceText(iconTokens(text, keepRulesWords)).replace(/@(prestige|draw|hit|miss|build|colonize|move|limit)@/g, (m, key) => VOCAB_ICONS[key]);
  }
  // The same sentence with each recurring idea as an @key@ token, before any markup.
  // keepRulesWords (the printed card face): keep the words the symbols do not say: a hit's
  // "this volley", Prestige's "permanent", a draw's "then" and the whole no-effect sentence.
  function iconTokens(text, keepRulesWords = false) {
    const count = word => COUNT_WORDS[String(word).toLowerCase()] || word, kept = words => keepRulesWords && words ? words : '';
    return String(text)
      .replace(/This card enters discard and has no effect in hand; trash it later to remove it from your deck\./g, m => keepRulesWords ? m : 'No effect in hand.')
      .replace(/When bought, gain (\d+) permanent Prestige\./g, (m, n) => `On purchase: +${n} ${kept('permanent ')}@prestige@.`)
      .replace(/\bgain (\d+) (more )?permanent Prestige/gi, (m, n, more) => `+${n} ${kept(more)}${kept('permanent ')}@prestige@`)
      .replace(/\bgain (\d+) (more )?Prestige/gi, (m, n, more) => `+${n} ${kept(more)}@prestige@`)
      .replace(/\b(then )?draws? (one|two|three|four|five|\d+) cards?/gi, (m, then, w) => `${kept(then)}+${count(w)} @draw@`)
      .replace(/\bdraw (one|two|three|\d+)\b(?! card)/gi, (m, w) => `+${count(w)} @draw@`)
      .replace(/\+(\d+) movement\b/gi, (m, n) => `+${n} @move@`)
      .replace(/\bBuild up to (two|three|\d+)(?: ships or structures)?/g, (m, w) => `@build@ up to ${count(w)}`)
      .replace(/\bdeal (\d+)(?: hits?)?\b/gi, (m, n) => `${n} @hit@`)
      .replace(/\bblock (\d+)(?: hits?)?\b/gi, (m, n) => `${n} @miss@`)
      .replace(/\badd (\d+) hits/gi, (m, n) => `+${n} @hit@`)
      .replace(/\+(\d+) hits?( this volley)?/gi, (m, n, volley) => `+${n} @hit@${kept(volley)}`)
      .replace(/\bprevent (\d+) hits?( this volley)?/gi, (m, n, volley) => `${n} @miss@${kept(volley)}`)
      .replace(/\bMove (one|\d+) groups?/g, (m, w) => `@move@ ${count(w)} group`)
      .replace(/\braise each resource limit by (\d+)/gi, (m, n) => `+${n} @limit@ on each resource`)
      .replace(/\bRaise your (Matter|Energy|Life|Data) limit by (\d+)/g, (m, r, n) => `+${n} ${r} @limit@`)
      .replace(/\bamong your resource limits\b/g, 'among your @limit@')
      .replace(/\bBuild or commission\b/g, '@build@')
      .replace(/\bColonize\b/g, '@colonize@');
  }

  function resourceText(text) {
    return String(text).replace(/\b(Matter|Energy|Life|Data)\b/g, match => {
      const resource = RESOURCES.find(resource => RESOURCE_NAMES[resource] === match);
      return `<span class="inline-resource" role="img" aria-label="${match}" title="${match}">${resourceDot(resource)}</span>`;
    });
  }

  // The same sentence with each amount as that many dots ("2 Matter 1 Energy"), read aloud as "2 Matter, 1 Energy".
  function amountDots(text) {
    const amount = `\\d+ (?:${RESOURCES.map(resource => RESOURCE_NAMES[resource]).join('|')})\\b`;
    return String(text).split(new RegExp(`(${amount}(?:,? ${amount})*)`)).map((part, index) => index % 2 === 0 ? resourceText(part)
      : costClusters(Object.fromEntries([...part.matchAll(/(\d+) (\w+)/g)].map(([, count, name]) => [RESOURCES.find(resource => RESOURCE_NAMES[resource] === name), Number(count)])))).join('');
  }

  function addResources(player, gain, aiReserve = null) {
    const result = {added:{},lost:{},totalAdded:0,totalLost:0};
    for (const resource of RESOURCES) {
      const amount=Math.max(0,Number(gain?.[resource])||0);
      if (!amount) continue;
      const collected=player.resources[resource]+amount;
      const lost=Math.max(0,collected-resourceLimits(player.id)[resource]);
      player.resources[resource]=collected-lost;
      result.added[resource]=amount;result.totalAdded+=amount;
      if(lost){result.lost[resource]=lost;result.totalLost+=lost;}
    }
    if(result.totalLost) logEvent(`${player.name} automatically discarded ${RESOURCES.filter(r=>result.lost[r]).map(r=>`${result.lost[r]} ${RESOURCE_NAMES[r]}`).join(', ')} above the resource limits.`);
    return result;
  }

  // Current gains settle immediately. Retain these API hooks for shared viewers.
  function overflowPlayer() { return -1; }
  function discardOverflow() { return false; }

  function resourceGainTotal(gain) {
    return RESOURCES.reduce((sum,resource) => sum + Math.max(0,Number(gain?.[resource]) || 0),0);
  }

  function remainingResourceCapacity(playerId) {
    return RESOURCES.reduce((sum,r)=>sum+Math.max(0,resourceLimits(playerId)[r]-state.players[playerId].resources[r]),0);
  }

  function trimResourcesToCapacity(playerId, reserve = null) {
    const player = state.players[playerId];
    const amounts=aiOverflowAmounts(player.resources,resourceLimits(playerId),reserve || aiReserves(playerId));
    const removed=RESOURCES.reduce((n,r)=>n+amounts[r],0);
    RESOURCES.forEach(r=>player.resources[r]-=amounts[r]);
    return removed;
  }

  function overflowNote(result) {
    return result.totalLost ? ` ${result.totalLost} overflow resource${result.totalLost === 1 ? '' : 's'} were lost.` : '';
  }

  function movementRange(fleet, cardOrOptions = {}) {
    const tag = cardOrOptions.tag || ALL_CARDS[cardOrOptions.key]?.tag;
    return fleetMove(fleet) + (cardOrOptions.upgraded ? 1 : 0) + (tag === 'alienPhase' ? 3 : tag === 'alienAssault' ? 2 : CARD_BY_TAG[tag]?.range || 0);
  }

  // Rules #movement: which moves cannot enter hostile hexes. Slipstream Charts never can, and
  // neither can a group without a Destroyer.
  function avoidsHostile(tag, moving = null) {
    return Boolean(CARD_BY_TAG[tag]?.pathfinder || moving && !moving.fleet);
  }

  // What a card says at its level: a Move adds to its text, a Construct replaces it.
  function printedText(definition, card = {}) {
    const level = starterLevel(card);
    if (level < 2 && !card.upgraded) return definition.text;
    if (card.key === 'construct') return level === 3 ? 'Construct up to two ships or buildings, and draw one card after the first. Or just draw one card.' : 'Construct up to two ships or buildings.';
    const more = { move: '+1 movement.', colonize: 'After colonizing, optionally pay for one adjacent building.' }[card.key];
    return [definition.text, more, level === 3 && 'Draw one card.'].filter(Boolean).join(' ');
  }

  // resource: 'each' (every type in the cost -1) or 'free' (no cost), as printed on the
  // Construct card used. A single resource type is the archived Construct II discount.
  function discountedCost(cost, resource = null) {
    const result={...cost};
    if (resource==='free') return {};
    if (resource==='each') RESOURCES.forEach(r=>{ if (result[r]) result[r]=Math.max(0,result[r]-1); });
    if (RESOURCES.includes(resource) && result[resource]) result[resource]=Math.max(0,result[resource]-1);
    return result;
  }

  // The discount a Construct card allows: only its printed one (Prefab Yards, Orbital Foundry, World Engine).
  function buildDiscountOptions(card) {
    return [ALL_CARDS[card.key].buildDiscount || null];
  }

  function constructionCost(playerId, coord, kind, resource = null, fullCost = false) {
    const yard=state.planets[coord];
    // Rules #upgrade-cards: an upgraded Shipyard's ships cost 1 less.
    if (SHIP_STATS[kind] && yard?.improved && yard.upgrade==='starbase') return discountedCost(upgradedShipCost(kind),resource);
    return discountedCost({...(SHIP_STATS[kind]?.cost || STRUCTURES[kind]?.cost || {})},resource);
  }

  function constructAt(playerId, coord, kind, resource = null, dryRun = false, fullCost = false) {
    if (state.pendingCombat) return false;
    // 31.36: only a Construct card's printed discount ('each' or 'free') may reduce a cost.
    if (resource!==null && !['each','free'].includes(resource)) return false;
    if (STRUCTURES[kind]) return buildUpgrade(playerId,coord,kind,0,dryRun,resource,fullCost);
    if (SHIP_STATS[kind]) return buildShip(playerId,coord,kind,0,dryRun,resource);
    return false;
  }



  function canSecondConstruct(playerId, coord, kind) {
    return state.pendingConstruct?.playerId===playerId && state.activePlayer===playerId
      && state.phase==='operations' && state.winner===null && !state.pendingCombat
      && constructAt(playerId,coord,kind,null,true);
  }

  function finishConstruct(playerId, coord = null, kind = null) {
    if (coord !== null && !tutorialAllows(playerId, 'build', { coord, kind })) return false;
    if(state.pendingCombat || state.pendingConstruct?.playerId!==playerId || state.activePlayer!==playerId || state.phase!=='operations')return false;
    if(coord!==null) {
      if(!canSecondConstruct(playerId,coord,kind))return false;
      if(state.parallelTurns&&parallelWaitForOrder(playerId,{type:'second_build',coord,kind}))return true;
      if(!constructAt(playerId,coord,kind))return false;
    }
    const message=coord===null?`${state.players[playerId].name} finished ${pendingBuildName()} after one build.`:`${state.players[playerId].name} completed ${pendingBuildName()} with ${STRUCTURES[kind]?.name||SHIP_STATS[kind].name} at ${nameForCoord(coord)}.`;
    state.pendingConstruct=null;
    if(state.pendingCombat){state.pendingBuildOrder={playerId,message};render();saveGame();return true;}
    completeAction(playerId,message);return true;
  }

  // Construct II and market Construct cards printed with a second build (Prefab Yards,
  // Orbital Foundry) open one optional full-price build after the first (rules #construct-two-builds).
  function offersSecondBuild(card) {
    return card.key==='construct' ? !!card.upgraded : !!ALL_CARDS[card.key]?.secondBuild;
  }
  function secondBuildName(card) {
    return card.key==='construct' ? `Construct ${card.level===3?'III':'II'}` : ALL_CARDS[card.key].name;
  }
  function pendingBuildName() {
    return state.pendingConstruct?.cardName || 'Construct II';
  }

  function performConstructOrder(playerId, coord, kind, card) {
    if (!tutorialAllows(playerId, 'build', { coord, kind, card })) return false;
    if(state.pendingCombat || state.pendingConstruct || state.pendingTerraform || state.pendingColonyBuild || state.pendingConsortium
      || state.phase!=='operations' || state.activePlayer!==playerId || state.winner!==null
      || !state.players[playerId].hand.some(c=>c.id===card?.id) || ALL_CARDS[card.key]?.order!=='construct')return false;
    const discount=ALL_CARDS[card.key].buildDiscount||null;
    if(state.parallelTurns&&parallelWaitForOrder(playerId,{type:'build',card:card.id,key:card.key,coord,kind,discountResource:discount}))return true;
    if(!constructAt(playerId,coord,kind,discount))return false;
    applyBuildBonus(playerId,card);
    removeHandCard(state.players[playerId],card.id);
    drawStarterBonus(playerId,card);
    logEvent(`${state.players[playerId].name} built ${STRUCTURES[kind]?.name||SHIP_STATS[kind].name} at ${nameForCoord(coord)}.`);
    if(offersSecondBuild(card)) {
      const cardName=secondBuildName(card);
      clearAction();state.pendingConstruct={playerId,cardId:card.id,cardName};
      state.turnStage='construct-again';state.actionMode='construct';state.actionOptions={cardName};
      logEvent(`${state.players[playerId].name} may pay for one more construction with ${cardName}, or finish after one.`);
      if(state.pendingCombat)state.pendingBuildOrder={playerId,second:true};
      render();saveGame();return true;
    }
    if(state.pendingCombat){state.pendingBuildOrder={playerId,second:false};render();saveGame();return true;}
    completeAction(playerId);return true;
  }

  // #construct-three-draw: this is an alternative to the whole build order.
  function canConstructDraw(playerId, cardId) {
    const player=state.players[playerId],card=player?.hand.find(c=>c.id===cardId);
    return !!card && card.key==='construct' && card.starter && starterLevel(card)===3
      && state.phase==='operations' && state.activePlayer===playerId && !player.passed && state.winner===null
      && !state.pendingCombat && !state.pendingCombatReport && !state.pendingMove && !state.pendingConstruct && !state.pendingTerraform
      && !state.pendingColonyBuild && !state.pendingConsortium && overflowPlayer()<0;
  }

  function useConstructDraw(playerId, cardId) {
    if (TUTORIAL && playerId === ME) return false;
    if(!canConstructDraw(playerId,cardId))return false;
    const player=state.players[playerId],card=removeHandCard(player,cardId),before=player.hand.length;
    drawStarterBonus(playerId,card);
    const drawn=player.hand.length-before;
    completeAction(playerId,`${player.name} played Construct III without building and drew ${drawn} card${drawn===1?'':'s'}.`);
    return true;
  }

  // #seed-ark-choice: commit the card before drawing; this replaces colonizing.
  function canOrderDraw(playerId, cardId) {
    const player=state.players[playerId],card=player?.hand.find(c=>c.id===cardId);
    return !!card && card.key==='seedArk' && ALL_CARDS[card.key].fallbackDraw>0
      && state.phase==='operations' && state.activePlayer===playerId && !player.passed && state.winner===null
      && !state.pendingCombat && !state.pendingCombatReport && !state.pendingMove && !state.pendingConstruct && !state.pendingTerraform
      && !state.pendingColonyBuild && !state.pendingConsortium && overflowPlayer()<0;
  }

  function useOrderDraw(playerId, cardId) {
    if (TUTORIAL && playerId === ME) return false;
    if(!canOrderDraw(playerId,cardId))return false;
    const player=state.players[playerId],card=removeHandCard(player,cardId),before=player.hand.length;
    drawCards(player,ALL_CARDS[card.key].fallbackDraw);
    const drawn=player.hand.length-before;
    completeAction(playerId,`${player.name} played ${ALL_CARDS[card.key].name} to draw ${drawn} card${drawn===1?'':'s'} instead of colonizing.`);
    return true;
  }

  function aiSecondConstruct(playerId) {
    const p=state.players[playerId],build=chooseAiBuild(playerId);
    if(build&&aiUseResources(p,null,constructionCost(playerId,build.coord,build.kind))&&finishConstruct(playerId,build.coord,build.kind))return;
    if(state.parallelTurns?.waits[playerId])return;
    finishConstruct(playerId);
  }

  function canColonyBuild(playerId, coord, kind) {
    const pending=state.pendingColonyBuild;
    return !!pending && pending.playerId===playerId && state.activePlayer===playerId && state.phase==='operations'
      && state.winner===null && !!STRUCTURES[kind]
      && (!state.parallelTurns||clusterHasColony(playerId,state.planets[pending.colony].cluster))
      && adjacentKeys(pending.colony).includes(coord) && canBuildStructureAt(playerId,coord)
      && constructAt(playerId,coord,kind,null,true,true);
  }

  function finishColonyBuild(playerId, coord = null, kind = null) {
    if (state.pendingColonyBuild?.playerId!==playerId || state.activePlayer!==playerId || state.phase!=='operations') return false;
    if (coord!==null) {
      if(!canColonyBuild(playerId,coord,kind))return false;
      if(state.parallelTurns&&parallelWaitForOrder(playerId,{type:'colony_build',coord,kind}))return true;
      if(!constructAt(playerId,coord,kind,null,false,true))return false;
      logEvent(`${state.players[playerId].name} paid for an additional ${STRUCTURES[kind].name} after colonizing.`);
    }
    state.pendingColonyBuild=null;
    const message=coord===null?`${state.players[playerId].name} finished colonizing without an additional building.`:null;
    if(state.pendingCombat){state.pendingBuildOrder={playerId,message};render();saveGame();return true;}
    completeAction(playerId,message);
    return true;
  }

  function aiColonyBuild(playerId) {
    const colony=state.pendingColonyBuild?.colony;
    if (!colony) return;
    if(state.players[playerId].strategy==='militaryFocused') {
      for(const build of aiFocusedMilitaryBuildOptions(playerId).sort((a,b)=>b.score-a.score))
        if(canColonyBuild(playerId,build.coord,build.kind)){finishColonyBuild(playerId,build.coord,build.kind);return;}
      finishColonyBuild(playerId);return;
    }
    const kinds=state.players[playerId].strategy==='military'?['starbase','harvester']:['harvester','starbase'];
    for (const kind of kinds) for (const coord of adjacentKeys(colony)) if (canColonyBuild(playerId,coord,kind)) { finishColonyBuild(playerId,coord,kind); return; }
    finishColonyBuild(playerId);
  }

  // Upgrade and Terraform are played on the map as one Action each and stay in play until cleanup.
  function mapCard(playerId, cardId, order) {
    const player=state.players[playerId],card=player?.hand.find(c=>c.id===cardId);
    return card && ALL_CARDS[card.key].order===order && state.phase==='operations' && state.activePlayer===playerId
      && !player.passed && state.winner===null && operationAllowed(playerId)
      && !state.pendingCombat && !state.pendingCombatReport && !state.pendingMove && !state.pendingRelic && !state.pendingConstruct && !state.pendingTerraform
      && !state.pendingColonyBuild && !state.pendingConsortium && overflowPlayer()<0 ? card : null;
  }

  // Rules #upgrade-cards: any building you hold, once. The upgrade stays with the building, except
  // that a captured Colony loses its own.
  function canImprove(playerId, coord) {
    const planet=state.planets[coord];
    return Boolean(planet && planet.owner===playerId && hasBuilding(planet) && !planet.improved);
  }
  // An upgraded Colony trades one resource at 2:1 for good: one without that rate yet, while any is left.
  function colonyTradeChoices(playerId) {
    const open=RESOURCES.filter(resource=>!hasColonyRate(playerId,resource));
    return open.length ? open : [...RESOURCES];
  }
  // `resource` is the 2:1 resource a Colony's upgrade needs; other buildings take none.
  function improveBuilding(playerId, coord, cardId, dryRun = false, resource = null) {
    if (!mapCard(playerId,cardId,'improve') || !canImprove(playerId,coord)) return false;
    const player=state.players[playerId],planet=state.planets[coord];
    if (resource!==null && !(planet.hasColony && colonyTradeChoices(playerId).includes(resource))) return false;
    if (dryRun) return true;
    if (!tutorialAllows(playerId,'improve',{coord})) return false;
    if (planet.hasColony && resource===null) { if (!headless && playerId===ME) openColonyTrade(coord,cardId); return false; }
    const building=buildingLabel(planet);
    planet.improved=true;
    if (resource!==null) planet.tradeResource=resource;
    removeHandCard(player,cardId);
    completeAction(playerId,`${player.name} upgraded the ${building} at ${planet.name}${resource!==null ? `: 2:1 ${RESOURCE_NAMES[resource]} bank trades` : ''}.`);
    return true;
  }
  function openColonyTrade(coord, cardId) {
    const open=colonyTradeChoices(ME);
    showResourceRates({ title: 'Choose your Colony’s 2:1 resource', help: 'Give two of it for one other resource at the bank, for as long as you hold this Colony. Choosing plays the Upgrade.', open, taken: 'Another of your Colonies already trades it at 2:1' },
      resource=>{ if (!actFromScan(()=>improveBuilding(ME,coord,cardId,false,resource),cardPlayed(cardId))) return; render(); saveGame(); });
  }

  // Whether Terraform can fill `coord`: empty space, or a moon without a rival's Shipyard. A hidden
  // moon never has a Shipyard, so this gives none away.
  function canFill(playerId, coord) {
    const planet=state.planets[coord];
    return boardHas(coord) && (!planet || planet.type==='moon' && (planet.owner===null || planet.owner===playerId));
  }
  // Rules #terraform-rings: another world's hex in a ring, yours or a rival's, ends that ring and those beyond it.
  function ringBlocked(world, ring) {
    return ring.some(key=>{const planet=state.planets[key];return planet && planet.type!=='moon' && colonyId(planet.cluster)!==world.id;});
  }
  // Rules #terraform-cards: the ring Terraform fills now around a world: the first that is not full.
  // A world with every ring full, or whose next ring is blocked, has none.
  function growingRing(world) {
    const ring=ringsAround(world.center).find(ring=>!ring.every(key=>ringFilled(world,key)));
    return ring && !ringBlocked(world,ring) ? ring : [];
  }
  function worldsOf(playerId) {
    return state.clusters.filter(world=>world.kind==='world' && world.center && colonyOwner(world.id)===playerId);
  }
  // The world a new hex at `coord` belongs to, or null if none can be added: the space must be in the ring that one of
  // your worlds fills now. If it is in two, the world with fewer spaces left in its ring gets it, then the nearer one.
  function terraformCluster(playerId, coord, worlds = worldsOf(playerId)) {
    if (!canFill(playerId,coord)) return null;
    const left=world=>growingRing(world).filter(key=>!ringFilled(world,key)).length;
    return worlds.filter(world=>growingRing(world).includes(coord)&&!ringFilled(world,coord))
      .sort((a,b)=>left(a)-left(b)||hexDistance(a.center,coord)-hexDistance(b.center,coord)||a.id-b.id)[0]?.id ?? null;
  }
  function terraformSites(playerId) {
    const worlds=worldsOf(playerId);
    return [...new Set(worlds.flatMap(growingRing))].filter(coord=>terraformCluster(playerId,coord,worlds)!==null).sort();
  }
  // Your other worlds whose next ring a hex of `id` at `coord` would end.
  function ringsEnded(playerId, coord, id) {
    return worldsOf(playerId).filter(world=>world.id!==id && growingRing(world).includes(coord));
  }
  function terraform(playerId, coord, resource, cardId, dryRun = false) {
    if (!RESOURCES.includes(resource) || !mapCard(playerId,cardId,'terraform')) return false;
    if (terraformCluster(playerId,coord)===null) return false;
    if (dryRun) return true;
    if (!tutorialAllows(playerId,'terraform',{coord})) return false;
    const player=state.players[playerId], card=removeHandCard(player,cardId);
    addTerraformHex(playerId,coord,resource);
    if (terraformHexes(card.key)>1 && terraformSites(playerId).length) {
      clearAction();
      state.pendingTerraform={playerId,cardId}; state.turnStage='terraform-again'; state.actionMode='terraform';
      state.actionOptions={cardName:ALL_CARDS[card.key].name};
      if (!headless&&playerId===ME) toast(SECOND_HEX_HELP);
      render();saveGame();
      return true;
    }
    completeAction(playerId);
    return true;
  }
  // Rules #matter-creation: the second hex follows every Terraform rule on the map the first one left.
  const SECOND_HEX_HELP='Choose a space for the second hex, or Stop.';
  function terraformHexes(key) { return ALL_CARDS[key]?.hexes||1; }
  function canSecondTerraform(playerId, coord, resource) {
    return state.pendingTerraform?.playerId===playerId && state.activePlayer===playerId && state.phase==='operations'
      && state.winner===null && !state.pendingCombat && RESOURCES.includes(resource) && terraformCluster(playerId,coord)!==null;
  }
  function finishTerraform(playerId, coord = null, resource = null) {
    if (state.pendingTerraform?.playerId!==playerId || state.activePlayer!==playerId || state.phase!=='operations' || state.pendingCombat) return false;
    if (coord!==null) {
      if (!canSecondTerraform(playerId,coord,resource)) return false;
      addTerraformHex(playerId,coord,resource);
    }
    completeAction(playerId,coord===null?`${state.players[playerId].name} finished ${ALL_CARDS.matterCreation.name} after one hex.`:undefined);
    return true;
  }
  function stopTerraform() { actFromScan(()=>finishTerraform(ME),()=>!state.pendingTerraform); }
  function addTerraformHex(playerId, coord, resource) {
    const player=state.players[playerId], moon=state.planets[coord], id=terraformCluster(playerId,coord);
    const cluster=state.clusters[id], [q,r]=parseCoord(coord);
    const number=1+Object.values(state.planets).filter(planet=>planet.terraformed && planet.cluster===id).length;
    const ringsBefore=fullRings(playerId);
    if (moon) {
      // Everyone sees a hidden moon now. Its relic and your Shipyard there stay where they are.
      revealClusterAt(coord,playerId);
      state.clusters[moon.cluster].joined=id;
      Object.assign(moon,{type:resource,terraformed:true});
    } else state.planets[coord]={q,r,cluster:id,name:`${cluster.name} Hex ${number}`,type:resource,special:null,owner:null,originalFounder:null,
      hasColony:false,upgrade:null,upgradeLevel:0,relicClaimed:false,conquest:null,terraformed:true};
    logEvent(`${player.name} terraformed ${moon?moon.name:coord} into a new ${RESOURCE_NAMES[resource]} hex.`);
    const rings=fullRings(playerId)-ringsBefore;
    if (rings>0) {
      logEvent(`${player.name} completed ${rings===1?'a full ring':`${rings} full rings`} for ${rings*RING_PRESTIGE} Prestige.`);
      if (!headless&&playerId===ME) toast(`Ring complete: +${rings*RING_PRESTIGE} Prestige.`);
    }
  }

  function applyColonizeOrder(playerId, coord, card) {
    if (!tutorialAllows(playerId, 'colonize', { coord, card })) return false;
    if (state.pendingConstruct || state.pendingTerraform || !card || !state.players[playerId].hand.some(c=>c.id===card.id)) return false;
    const founding=state.planets[coord]?.owner===null;
    if (!colonizePlanet(playerId,coord,{tag:ALL_CARDS[card.key].tag})) return false;
    removeHandCard(state.players[playerId],card.id,card.key==='colonize'?'trash':'inPlay');
    if (card.key==='colonize') logEvent(`${state.players[playerId].name} permanently trashed the used Colonize card.`);
    if (!card.upgraded||state.parallelTurns&&!founding) { completeAction(playerId,`${state.players[playerId].name} completed a colonization operation.`); return true; }
    clearAction();
    state.pendingColonyBuild={playerId,colony:coord};
    state.turnStage='bonus-build'; state.actionMode='colony-build';
    state.reachable=adjacentKeys(coord).filter(key=>canBuildStructureAt(playerId,key));
    logEvent(`${state.players[playerId].name} may build once beside its new Colony at full cost.`);
    render(); saveGame();
    if (!headless && playerId!==ME) aiColonyBuild(playerId);
    return true;
  }

  function canConvertCard(card) {
    return card?.starter===true && ['move','construct'].includes(card.key)
      && !card.upgraded && (card.level===undefined || card.level===1);
  }

  // Rules #resources: a starter converts only while its resource has room under the limit.
  function remainingResourceRoom(playerId) {
    const {resources:held,setAside}=state.players[playerId],limits=resourceLimits(playerId);
    return Object.fromEntries(RESOURCES.map(r=>[r,Math.max(0,limits[r]-held[r]-(setAside?.[r]||0))]));
  }
  function conversionFits(playerId, card) {
    const gain=cardResources(card),room=remainingResourceRoom(playerId);
    return canConvertCard(card) && RESOURCES.every(r=>!gain[r]||gain[r]<=room[r]);
  }

  function cardResources(card) {
    return canConvertCard(card) ? { ...BASIC_CARDS[card.key].resource } : {};
  }

  function clusterForCoord(key) {
    const planet = state.planets[key];
    return planet ? state.clusters[planet.cluster] : null;
  }

  // Rules #colonies: where a Colony stands or can be founded. A terraformed moon belongs to the world it was added to.
  function isColonySite(coord) {
    const planet = state.planets[coord], cluster = clusterForCoord(coord);
    return Boolean(planet && planet.type!=='moon' && cluster?.center === coord && cluster.joined === undefined);
  }

  // A colony is one world and the hexes Terraform added to it, moons included. Its id is that world's.
  function colonyId(clusterId) {
    return state.clusters[clusterId]?.joined ?? clusterId;
  }
  function colonyOwner(clusterId) {
    const center = state.planets[state.clusters[colonyId(clusterId)]?.center];
    return center?.hasColony ? center.owner : null;
  }
  function colonyCoords(clusterId) {
    const id = colonyId(clusterId);
    return Object.keys(state.planets).filter(coord => colonyId(state.planets[coord].cluster) === id);
  }
  // A world nobody holds: a Settler may found its Colony.
  function freeWorld(cluster) {
    return cluster?.kind === 'world' && state.planets[cluster.center].owner === null && !hasBuilding(state.planets[cluster.center]);
  }
  // Rules #colonies: a home world, with the hexes added to it, is never captured.
  function canBeCaptured(clusterId) {
    return !HOME_CLUSTER_OWNERS.some(([home]) => home === colonyId(clusterId));
  }

  function clusterRevealed(cluster, playerId = 0) {
    return Boolean(cluster?.revealedBy?.includes(playerId));
  }

  function clusterKnown(cluster, playerId = 0) {
    return Boolean(cluster && (cluster.kind!=='moon' || clusterRevealed(cluster,playerId)));
  }

  function relicKnown(cluster, playerId = 0) {
    return clusterScanned(cluster,playerId);
  }

  function clusterScanned(cluster, playerId = 0) {
    return Boolean(cluster?.scannedBy?.includes(playerId));
  }

  function revealClusterAt(key, playerId) {
    const cluster = clusterForCoord(key);
    if (!cluster) return;
    if (!cluster.revealedBy.includes(playerId)) {
      cluster.revealedBy = [0,1,2,3];
      logEvent(`${state.players[playerId].name} surveyed ${cluster.kind==='moon'?'the moon':'the seven sectors of'} ${cluster.name}. Relic locations remain hidden until located.`);
    }
  }

  function adjacentKeys(key) {
    const [q,r] = parseCoord(key);
    return DIRECTIONS.map(([dq,dr]) => coordKey(q+dq,r+dr)).filter(k => boardHas(k));
  }

  function movementNeighbors(key) {
    return adjacentKeys(key);
  }

  function boardHas(key) {
    const [q,r] = parseCoord(key);
    return q >= -BOARD_RADIUS && q <= BOARD_RADIUS && r >= -BOARD_RADIUS && r <= BOARD_RADIUS && q + r >= -BOARD_RADIUS && q + r <= BOARD_RADIUS;
  }

  function hostileAt(coord, player) {
    const planet = state.planets[coord];
    if (planet?.upgrade==='starbase' && planet.owner!==null && planet.owner!==player) return true;
    const fleets = state.fleets[coord] || {};
    return Object.entries(fleets).some(([owner, fleet]) => Number(owner) !== player && fleetCount(fleet));
  }

  function portalExit(coord) { return state.portalLinks?.[coord] || null; }
  function movementEdges(coord, playerId = null) {
    const physical=playerId===null?movementNeighbors(coord):aiMovementNeighbors(coord,playerId);
    const edges=physical.map(coord=>({coord,cost:1,portal:false})),exit=portalExit(coord);
    if(exit)edges.push({coord:exit,cost:PORTAL_MOVEMENT_COST,portal:true});
    return edges;
  }

  // Positive integer costs: buckets settle the cheapest route before expanding it.
  // A cost-2 portal must never become a one-step shortcut or hide a cheaper route.
  function travelSearch(source, edges, range=Infinity, canEnter=()=>true, canLeave=()=>true) {
    const routes=new Map([[source,{cost:0,previous:null,portals:0}]]),buckets=[[source]];
    for(let cost=0;cost<buckets.length&&cost<=range;cost++) for(const current of buckets[cost]||[]) {
      const route=routes.get(current);
      if(route.cost!==cost||!canLeave(current))continue;
      for(const edge of edges(current)) {
        const nextCost=cost+edge.cost;
        if(nextCost>range||!canEnter(edge.coord)||routes.get(edge.coord)?.cost<=nextCost)continue;
        routes.set(edge.coord,{cost:nextCost,previous:current,portals:route.portals+(edge.portal?1:0)});
        (buckets[nextCost]??=[]).push(edge.coord);
      }
    }
    return routes;
  }
  function movementRoutes(source,player,range,cannotAttack=false) {
    return travelSearch(source,movementEdges,range,next=>!cannotAttack||!hostileAt(next,player),current=>current===source||!hostileAt(current,player));
  }
  function reachableFrom(source,player,range,cannotAttack=false,movingFleet=null) {
    const moving=movingFleet || fleetGroup(getFleet(source,player),'ships');
    return [...movementRoutes(source,player,range,cannotAttack||avoidsHostile(null,moving)).keys()].filter(at=>canJoinFleet(at,player,moving,source));
  }
  // Public travel distance for planning only. Probe keeps ordinary hex distance.
  let travelMetricLinks=null,travelMetricCache=new Map();
  function travelDistance(a,b) {
    if(travelMetricLinks!==state.portalLinks){travelMetricLinks=state.portalLinks;travelMetricCache.clear();}
    const pair=[a,b].sort().join("|");if(travelMetricCache.has(pair))return travelMetricCache.get(pair);
    let best=hexDistance(a,b);
    for(const [entry,exit] of Object.entries(state.portalLinks||{}))best=Math.min(best,hexDistance(a,entry)+PORTAL_MOVEMENT_COST+hexDistance(exit,b));
    travelMetricCache.set(pair,best);return best;
  }

  // Every newly acquired card enters discard; draws and returns of owned cards
  // are separate operations and keep their normal printed timing.
  function gainCard(player, card) {
    player.discard.push(card);
  }

  function drawCards(player, amount, source = null) {
    const arrange = TUTORIAL && player.id === ME && source
      ? count => options.tutorialArrangeDraw?.(state, player, count, source)
      : null;
    if (player.deck.length) arrange?.(amount);
    for (let i = 0; i < amount; i += 1) {
      if (!player.deck.length && player.discard.length) {
        player.deck = shuffled(player.discard,`deck:${player.id}`);
        player.discard = [];
        arrange?.(amount - i);
      }
      if (!player.deck.length) break;
      player.hand.push(player.deck.pop());
    }
  }

  function removeHandCard(player, cardId, destination = 'inPlay') {
    const index = player.hand.findIndex(c => c.id === cardId);
    if (index < 0) return null;
    const [card] = player.hand.splice(index, 1);
    if (destination === 'inPlay') player.inPlay.push(card);
    else if (destination === 'discard') player.discard.push(card);
    return card;
  }

  // Rules #market: the face-up market lists Expensive, Moderate, then Cheap cards, three slots
  // each. Each tier refills only from its own deck; an empty deck leaves its slots empty.
  function fillMarket() {
    MARKET_TIERS.forEach(tier => {
      const deck = state.marketDecks[tier.id];
      while (deck.length && state.market.filter(card => marketTier(card.key) === tier.id).length < MARKET_TIER_SLOTS) {
        const order = MARKET_TIERS.indexOf(tier);
        const at = state.market.filter(card => MARKET_TIERS.findIndex(t => t.id === marketTier(card.key)) <= order).length;
        state.market.splice(at, 0, deck.pop());
      }
    });
  }

  function catalogMarketEnabled() { return options.headless === true && options.simulationCatalogMarket === true && !network && !replayMode; }
  function marketOffers() {
    if (!catalogMarketEnabled()) return state.market;
    const supply=[...state.market,...Object.values(state.marketDecks).flat()];
    return Object.keys(MARKET_CARDS).map(key=>supply.find(card=>card.key===key)).filter(Boolean);
  }
  function marketCopiesRemaining(key) { return [...state.market,...Object.values(state.marketDecks).flat()].filter(card=>card.key===key).length; }

  function controlledPlanets(playerId) {
    const held=[];
    for (const key in state.planets) if (state.planets[key].owner===playerId) held.push([key,state.planets[key]]);
    return held;
  }

  function colonyPlanets(playerId) {
    return controlledPlanets(playerId).filter(([,planet]) => planet.hasColony);
  }

  function hasBuilding(planet) {
    return Boolean(planet && (planet.hasColony || planet.upgrade));
  }

  function clusterHasColony(playerId, clusterId) {
    const ownership=state.parallelTurns?.colonyOwners, id=colonyId(clusterId);
    return ownership ? ownership[id]===playerId || state.parallelTurns.foundedOwners?.[id]===playerId : colonyOwner(id)===playerId;
  }

  function canClaimStructureHex(playerId, coord) {
    const planet = state.planets[coord];
    return Boolean(planet && planet.owner === null && !hasBuilding(planet) && clusterHasColony(playerId,planet.cluster));
  }

  function canBuildStructureAt(playerId, coord, kind = null) {
    const planet = state.planets[coord];
    if (!planet) return false;
    if (planet.type==='moon') return clusterKnown(state.clusters[planet.cluster],playerId) && !!fleetCount(getFleet(coord,playerId)) && planet.owner===null && !hasBuilding(planet) && !hostileAt(coord,playerId);
    // #building: a captured world permits paid replacement of an enemy Harvester, by your own
    // Harvester or a Shipyard, not free transfer.
    if (planet.owner !== null && planet.owner !== playerId && planet.upgrade==='harvester'
      && !planet.hasColony && clusterHasColony(playerId,planet.cluster)) return kind===null || Object.hasOwn(STRUCTURES,kind);
    return (planet.owner === playerId && !hasBuilding(planet)) || canClaimStructureHex(playerId,coord);
  }



  function strongestFleet(playerId) {
    let best = 0;
    Object.values(state.fleets).forEach(group => { best = Math.max(best, fleetPower(group[playerId])); });
    return best;
  }

  // Rules #dormant-engine: a new-game option, off by default. The world in the middle of the map scores
  // for whoever holds its Colony when a round ends; the points stay after the world is lost.
  const ENGINE_COORD = '0,0', ENGINE_PRESTIGE = 1;
  function engineOwner(position = state) {
    const planet=position.planets[ENGINE_COORD];
    return planet?.hasColony ? planet.owner ?? null : null;
  }
  function scoreEngine() {
    const owner=state.dormantEngine ? engineOwner() : null;
    if (owner===null) return;
    const player=state.players[owner];
    player.enginePrestige=(player.enginePrestige||0)+ENGINE_PRESTIGE;
    logEvent(`${player.name} held the Dormant Engine: ${ENGINE_PRESTIGE} Prestige.`);
  }

  function prestigeBreakdown(playerId, position = state) {
    const held = [];
    for (const key in position.planets) { const planet=position.planets[key]; if (planet.hasColony && planet.owner===playerId) held.push(planet); }
    const rings = fullRings(playerId,position);
    const worlds = held.length, upgrades = held.filter(planet=>planet.improved).length;
    const colonies = COLONY_PRESTIGE * worlds + UPGRADE_PRESTIGE * upgrades + RING_PRESTIGE * rings;
    const expansionBonus = 0;
    const relics = EXCAVATED_RELIC_PRESTIGE * (position.players[playerId].relicsExcavated || 0);
    const combat = COMBAT_VICTORY_PRESTIGE * (position.players[playerId].combatVictories || 0);
    const cards = position.players[playerId].cardPrestige || 0;
    // Rules #victory: only qualifying victories are stored in combatVictories.
    const engine = position.players[playerId].enginePrestige;
    return {colonies,founded:worlds,rings,upgrades,expansionBonus,relics,combat,...(engine===undefined?{}:{engine}),cards,total:colonies+relics+combat+(engine||0)+cards};
  }

  // Rules #terraform-rings: the spaces on the map in each of the rings a world can have, from the
  // ring just outside the world outward.
  const RING_CACHE = new Map();
  function ringsAround(center) {
    if (!RING_CACHE.has(center)) {
      const rings=[];
      for (let q=-BOARD_RADIUS;q<=BOARD_RADIUS;q++) for (let r=-BOARD_RADIUS;r<=BOARD_RADIUS;r++) {
        const key=coordKey(q,r);
        if (boardHas(key)) { const d=hexDistance(center,key)-2; if (d>=0 && d<MAX_RINGS) (rings[d]||=[]).push(key); }
      }
      RING_CACHE.set(center,rings);
    }
    return RING_CACHE.get(center);
  }
  // Full rings around the player's worlds. Each space must be a hex Terraform added to that world, so a
  // moon counts once it is terraformed. `added` tests one more hex.
  function ringFilled(world, key, {planets,clusters} = state) {
    const planet=planets[key];
    return Boolean(planet) && (clusters[planet.cluster].joined??planet.cluster)===world.id;
  }
  function fullRings(playerId, position = state, added = null) {
    let count=0;
    for (const world of position.clusters) {
      const center=world.kind==='world' && position.planets[world.center];
      if (!center?.hasColony || center.owner!==playerId) continue;
      for (const ring of ringsAround(world.center)) if (ring.every(key=>key===added?.coord && world.id===added.world || ringFilled(world,key,position))) count++;
    }
    return count;
  }

  function worldsHeld(playerId, position = state) {
    return Object.values(position.planets).filter(planet=>planet.owner===playerId && planet.hasColony).length;
  }

  function victoryTarget(position = state) {
    return position?.victoryTarget || 40; // Legacy saves without a target retain their original goal.
  }

  // A purchase's price after this Buy turn's discounts: one pending Procurement Hub
  // discount (rules #buy), plus a `discountEach` Buy card's. No printed card uses
  // `discountEach` since Trade Syndicate left the market; card-evolution study cards do.
  // Each discount is 1 of each resource.
  function purchaseDiscount(player) {
    return (player.buyDiscountEach > 0 ? 1 : 0) + ((player.buyHubDiscounts || 0) > 0 ? 1 : 0);
  }
  function purchaseCost(player, key) {
    const cost = { ...(ALL_CARDS[key]?.cost || {}) }, discount = purchaseDiscount(player);
    if (discount > 0) RESOURCES.forEach(r => { if (cost[r]) cost[r] = Math.max(0, cost[r] - discount); });
    return cost;
  }

  function calculatePrestige(playerId) {
    return prestigeBreakdown(playerId).total;
  }

  function excavatedRelicCount(playerId) {
    return state.players[playerId].relicsExcavated || 0;
  }

  function homeCoord(playerId) {
    const start = HOME_STARTS.find(({ owner }) => owner === playerId);
    return start ? state.clusters[start.cluster].coords[start.colonySector] : null;
  }

  function canLaunchExplorer(playerId, coord) {
    const planet = state.planets[coord];
    if (!planet || planet.owner !== playerId) return false;
    return planet.upgrade === 'starbase';
  }





  function produceAll() {
    const gains = state.players.map(()=>({ matter: 0, energy: 0, biomass: 0, data: 0 }));
    state.players.forEach((player, playerId) => {
      controlledPlanets(playerId).forEach(([,planet]) => {
        if (RESOURCES.includes(planet.type)) gains[playerId][planet.type] += ownerProductionAmount(planet);
      });
    });
    const overflow = state.players.map((player,playerId)=>addResources(player,gains[playerId])).reduce((sum,result)=>sum+result.totalLost,0);
    logEvent(`Every faction’s planet hexes produced.${overflow ? ` ${overflow} overflow resource${overflow === 1 ? '' : 's'} were lost.` : ''}`);
  }

  function resetRoundFlags() {
    state.players.forEach(player => {
      player.passed = false;
      player.tradeUsed = false;
      player.bought = 0;
      player.buyDiscountEach = 0;
      player.buyHubDiscounts = 0;
      player.buyStartDiscardIds = [];
      player.buyStartInPlayIds = [];
      player.buyStartHandIds = [];
      player.buyStartMilitaryIds = [];
      player.combatBonus = 0;
    });
  }

  // Each seat retains its own turn continuation. Commands temporarily expose that
  // continuation to the existing card and combat rules while sharing one board.
  const turnContextKeys = ['pendingCombat','pendingMove','pendingBuildOrder','pendingConstruct','pendingTerraform',
    'pendingRelic','pendingColonyBuild','pendingConsortium','pendingCombatReport','operationsTurn'];
  const turnProjectionKeys = ['phase','activePlayer','turnStage',...turnContextKeys];
  const parallelOrder = () => state.players.map((_,i)=>(state.firstPlayer+i)%state.players.length);
  const battleSeats = battle => [battle.attackerId,battle.defenderId];
  let projectingParallelTurn = false;

  function startParallelSet() {
    const serial=++turnSerial;
    const previous=state.parallelTurns;
    const emptyLanes=previous.round===state.round?previous.emptyLanes:{};
    // The standings keep each faction's last turn type until it chooses again.
    const lastChoices={...previous.lastChoices,...previous.choices};
    state.parallelTurns={
      serial, round:state.round, number:previous.round===state.round?(previous.number||1)+1:1, emptyLanes, lastChoices, foundedOwners:{}, choices:{}, contexts:{}, moves:[], buys:[], waits:{}, nextWait:0, plans:{}, rewards:[],
      colonyOwners:Object.fromEntries(Object.values(state.planets).filter(p=>p.hasColony).map(p=>[p.cluster,p.owner]))
    };
    state.phase='choose';
    state.activePlayer=null;
    state.operationsTurn=null;
    clearAction();
  }

  function chooseParallelTurn(seat, lane) {
    const turns=state.parallelTurns;
    turns.choices[seat]=lane;
    const begin=id=>{turns.contexts[id]??={operationsTurn:{playerId:id,used:0,limit:null,serial:turns.serial}};};
    // Rules #parallel-early-action: an Action turn starts at once. Nothing else does before the reveal.
    if(lane==='action')begin(seat);
    if(state.players.some(p=>!p.passed&&!turns.choices[p.id]))return;
    const order=parallelOrder();
    turns.revealed=true;
    turns.moves=order.filter(id=>turns.choices[id]==='move');
    turns.buys=order.filter(id=>turns.choices[id]==='buy');
    order.filter(id=>turns.choices[id]).forEach(begin);
    const groups=[['action','Action'],['move','Move'],['buy','Buy']].flatMap(([lane,label])=>{
      const names=order.filter(id=>turns.choices[id]===lane).map(id=>state.players[id].name);
      return names.length?[`${label} · ${names.join(', ')}`]:[];
    });
    logEvent(`Turn choices revealed. ${groups.join(' / ')}.`);
    state.phase='operations';
  }

  function parallelBattleAt(seat) {
    return Object.entries(state.parallelTurns.contexts).find(([,context])=>
      context.pendingCombat&&battleSeats(context.pendingCombat).includes(seat));
  }

  function parallelActionPending(seat) {
    const turns=state.parallelTurns;
    return turns.choices[seat]==='action'&&!turns.contexts[seat]?.finished;
  }

  function parallelSeatStatus(seat) {
    const turns=state.parallelTurns;
    if(!turns||state.winner!==null)return null;
    if(!turns.revealed) {
      if(state.players[seat].passed)return null;
      if(!turns.choices[seat])return 'choose';
      return parallelActionPending(seat)&&!turns.waits[seat]?'action':null;
    }
    const battle=parallelBattleAt(seat);
    if(battle)return 'combat';
    if(turns.repick?.seat===seat)return 'relic';
    const wait=turns.waits[seat];
    if(wait?.combat?.some(id=>parallelBattleAt(id)))return null;
    if(parallelActionPending(seat))return 'action';
    // Rules #parallel-move: Moves run in turn order once every Action turn is over.
    if(!parallelOrder().some(parallelActionPending)&&turns.moves.find(id=>!turns.contexts[id].finished)===seat
      &&!turns.moves.some(id=>turns.contexts[id].pendingCombat))return 'move';
    if(turns.buys.find(id=>!turns.contexts[id].finished)===seat)return 'buy';
    return null;
  }

  // Rules #parallel-queue: a mover or buyer whose turn has not come may line up its choice.
  // Plans stay in `plans` until they run: nothing on the table changes, and only their owner sees them.
  function parallelPlanLane(seat) {
    const turns=state.parallelTurns, lane=turns?.choices[seat];
    if(!['move','buy'].includes(lane)||state.winner!==null||turns.contexts[seat]?.finished||turns.waits[seat]
      ||parallelSeatStatus(seat))return null;
    return lane;
  }
  // A chosen Move, or a Buy turn already ended, only waits. Its owner may still take it back.
  const parallelPlanHeld = seat => {
    const plan=state.parallelTurns?.plans?.[seat];
    return !!(plan?.move||plan?.end);
  };
  // What a lined-up Move depends on: units, buildings, Colonies and Terraform along its way.
  function moveSurroundings({path,destination}) {
    const world=state.clusters[state.planets[destination]?.cluster];
    return JSON.stringify([world?.kind==='world'?colonyOwner(world.id):null,...path.map(coord=>{
      const planet=state.planets[coord], units=state.fleets[coord]||{};
      return [coord,planet?[planet.type,planet.owner,!!planet.hasColony,planet.upgrade||null,planet.upgradeLevel||0,!!planet.improved,!!planet.terraformed,!!planet.relicClaimed]:null,
        Object.keys(units).filter(id=>fleetCount(units[id])).sort().map(id=>[id,units[id].settler||0,units[id].explorer||0,units[id].fleet||0])];
    })]);
  }
  function plannedMovePath(seat, action) {
    if(action.type!=='move')return [action.source,action.destination];
    const card=state.players[seat].hand.find(item=>item.id===action.card);
    const routes=movementRoutes(action.source,seat,movementRange(action.units,card),avoidsHostile(ALL_CARDS[card.key].tag,action.units));
    const path=[];
    for(let at=action.destination;at!=null;at=routes.get(at)?.previous)path.unshift(at);
    return path;
  }
  const plannedPurchase = action => action.type==='buy'&&['market','capacity'].includes(action.source)||action.type==='relic'&&action.ability==='keepers';
  // True when the action only lines something up. Everything else a waiting player may do touches
  // that player alone, so it happens at once.
  function parallelPlans(seat, action) {
    const lane=parallelPlanLane(seat), turns=state.parallelTurns, plan=turns?.plans?.[seat];
    if(!lane)return false;
    if(['end_turn','finish_buy'].includes(action.type))return !turns.revealed||!!plan?.buys?.length;
    return lane==='move'?action.type==='move'||action.type==='relic':plannedPurchase(action);
  }
  function planParallel(seat, action) {
    const turns=state.parallelTurns, plan=(turns.plans||={})[seat]||={};
    delete plan.changed;
    const {plan:_,...chosen}=clone(action);
    if(action.type==='finish_buy')plan.end=true;
    else if(action.type==='end_turn')plan.move={action:chosen};
    else if(turns.choices[seat]==='move') {
      const move={action:chosen,destination:chosen.destination,path:plannedMovePath(seat,chosen)};
      plan.move={...move,seen:moveSurroundings(move)};
    } else {
      const card=action.type==='relic'?action.purchase:action.source==='market'?state.market[action.index].id:null;
      (plan.buys||=[]).push({action:chosen,key:action.key,card});
    }
  }
  function unplanParallel(seat, item) {
    const plan=state.parallelTurns.plans[seat];
    if(item!==undefined)plan.buys.splice(item,1);
    else {delete plan.move;delete plan.end;}
  }
  // A waiting buyer decides with what its lined-up cards leave. The table itself is not touched:
  // `projectPlan` changes the position it is given, and withParallelPlan puts it back.
  function projectPlan(position, seat, plan) {
    const player=position.players[seat];
    // Resources set aside still take up room until the card is bought (conversionFits).
    const setAside=(r,n)=>{player.resources[r]-=n;player.setAside[r]=(player.setAside[r]||0)+n;};
    if(plan?.buys?.length)player.setAside={};
    for(const {action} of plan?.buys||[]) {
      if(action.source==='capacity') {
        position.capacitySupply-=1;
        for(const [r,n] of Object.entries(storageUpgradeCost(seat)))setAside(r,n);
        continue;
      }
      const cost=purchaseCost(player,action.key);
      for(const r of RESOURCES)setAside(r,Math.max(0,(cost[r]||0)-(action.discount?.[r]||0)));
      player.buyDiscountEach=0;
      if(player.buyHubDiscounts>0)player.buyHubDiscounts-=1;
      if(action.type==='relic')player.hand=player.hand.filter(card=>card.id!==action.card);
    }
    const moving=plan?.move?.action.card;
    if(moving)player.hand=player.hand.filter(card=>card.id!==moving);
  }
  function withParallelPlan(seat, callback) {
    const player=state.players[seat],saved={resources:player.resources,hand:player.hand,buyDiscountEach:player.buyDiscountEach,buyHubDiscounts:player.buyHubDiscounts},supply=state.capacitySupply;
    player.resources={...player.resources};
    try {projectPlan(state,seat,state.parallelTurns.plans?.[seat]);return callback();}
    finally {Object.assign(player,saved);delete player.setAside;state.capacitySupply=supply;}
  }
  // The seats a waiting player waits for: every Action turn first, then whoever is ahead in its own queue.
  function parallelWaitingFor(seat) {
    const turns=state.parallelTurns,lane=parallelPlanLane(seat);
    if(!lane||!turns.revealed)return [];
    const acting=lane==='move'?parallelOrder().filter(parallelActionPending):[];
    if(acting.length)return acting;
    const queue=lane==='move'?turns.moves:turns.buys;
    return queue.slice(0,queue.indexOf(seat)).filter(id=>!turns.contexts[id].finished);
  }

  function withParallelSeat(seat, callback, mode=parallelSeatStatus(seat)) {
    if(projectingParallelTurn||!state.parallelTurns||state.winner!==null)return callback();
    if(!state.parallelTurns.revealed&&!['action','plan'].includes(mode))return callback();
    const turns=state.parallelTurns;
    const battle=mode==='combat'?parallelBattleAt(seat):null;
    const owner=battle?Number(battle[0]):seat;
    const context=turns.contexts[owner]||{};
    const previous=Object.fromEntries(turnProjectionKeys.map(key=>[key,state[key]]));
    const temporaryKeys=['actionMode','actionCardId','actionOptions','moveSource','reachable'];
    const selection=Object.fromEntries(temporaryKeys.map(key=>[key,state[key]]));
    Object.assign(state,Object.fromEntries(turnContextKeys.map(key=>[key,context[key]??null])),{
      phase:turns.choices[owner]==='buy'?'buy':'operations',activePlayer:mode&&mode!=='free'?owner:null,
      turnStage:context.pendingConstruct?'construct-again':context.pendingTerraform?'terraform-again':context.pendingColonyBuild?'bonus-build':'prep'
    });
    projectingParallelTurn=true;
    try{return callback();}
    finally {
      for(const key of turnContextKeys)context[key]=state[key]??null;
      Object.assign(state,previous,selection);
      projectingParallelTurn=false;
    }
  }

  function openParallelBuy(seat) {
    const context=state.parallelTurns.contexts[seat], player=state.players[seat];
    if(context.started)return;
    context.started=true;
    if(state.convertOnBuyPass)convertBeforeBuy(seat);
    player.passed=true;
    player.buyStartDiscardIds=player.discard.map(card=>card.id);
    player.buyStartInPlayIds=player.inPlay.map(card=>card.id);
    player.buyStartHandIds=player.hand.map(card=>card.id);
    player.buyStartMilitaryIds=player.military.map(card=>card.id);
    if(state.players.every(p=>p.passed))expireTrades();
  }

  function finishParallelSeat(seat) {
    const turns=state.parallelTurns;
    turns.contexts[seat].finished=true;
    if(turns.choices[seat]!=='buy') {
      if(operationsUsed(seat))delete turns.emptyLanes[seat];
      else turns.emptyLanes[seat]=[...new Set([...(turns.emptyLanes[seat]||[]),turns.choices[seat]])];
    }
    delete turns.waits[seat];
    if(turns.plans)delete turns.plans[seat];
  }

  // A build that starts a battle may have to wait: for the reveal, or for another battle to end.
  function parallelWaitForOrder(seat, action) {
    const turns=state.parallelTurns;
    if(!['build','second_build','colony_build'].includes(action.type))return false;
    const defender=action.kind==='starbase'||SHIP_STATS[action.kind]?findDefender(action.coord,seat):null;
    const queue=reason=>{turns.waits[seat]={...reason,action:clone(action),at:turns.nextWait++};return true;};
    // Nobody is pulled into a battle while choosing a turn (rules #parallel-early-action).
    if(defender!==null&&!turns.revealed)return queue({reveal:true});
    if(defender!==null&&[seat,defender].some(id=>parallelBattleAt(id)))return queue({combat:[seat,defender]});
    delete turns.waits[seat];
    return false;
  }

  // The next choice that can run by itself: {seat, action}, plus `purchase` for a lined-up card.
  function nextParallelOrder() {
    const turns=state.parallelTurns;
    if(state.winner!==null)return null;
    const queued=Object.entries(turns.waits).sort(([,a],[,b])=>a.at-b.at)
      .find(([id,wait])=>wait.action&&['move','action'].includes(parallelSeatStatus(Number(id))));
    if(queued) {
      const [id,wait]=queued;
      delete turns.waits[id];
      return {seat:Number(id),action:wait.action};
    }
    return turns.revealed?nextParallelPlan():null;
  }
  function nextParallelPlan() {
    const turns=state.parallelTurns,acting=parallelOrder().some(parallelActionPending);
    for(const seat of parallelOrder()) {
      const plan=turns.plans?.[seat],status=parallelSeatStatus(seat);
      if(!plan||status==='combat')continue;
      if(plan.move) {
        // Ending without a Move changes nothing for anyone, so it never has to wait.
        if(plan.move.action.type==='end_turn'){delete turns.plans[seat];return {seat,action:plan.move.action};}
        // Rules #parallel-changed: ask as soon as the Action turns are over, not only when the turn comes.
        if(!acting&&moveSurroundings(plan.move)!==plan.move.seen){refuseParallelPlan(seat,plan.move.action);continue;}
        if(status==='move'){delete turns.plans[seat];return {seat,action:plan.move.action};}
      } else if(status==='buy') {
        while(plan.buys?.length) {
          const {action,key,card}=plan.buys.shift();
          const index=card?state.market.findIndex(item=>item.id===card):0;
          if(index>=0)return {seat,purchase:key,action:action.source==='market'?{...action,index}:action};
          refuseParallelPlan(seat,null,key);
        }
        const end=plan.end;
        delete plan.end;
        if(end&&!plan.missed)return {seat,action:{type:'finish_buy'}};
      } else if(!status&&plan.end&&!plan.buys?.length) {
        delete plan.end;
        return {seat,action:{type:'finish_buy'}};
      }
    }
    return null;
  }
  // Something changed: the choice comes back to its player, who has lost nothing.
  function refuseParallelPlan(seat, action, purchase=null) {
    const plan=(state.parallelTurns.plans||={})[seat]||={};
    delete plan.move;
    if(purchase)plan.missed=[...(plan.missed||[]),purchase];
    else plan.changed=clone(action);
  }

  function dealRelicRow() {
    while(state.relicRow.length<3&&state.relicDeck.length)state.relicRow.push(state.relicDeck.pop());
  }

  // Rules #excavation: relics are on display only while the board still has one to excavate.
  function fillRelicRow() {
    if(!remainingRelicSites().length){state.relicRow=[];state.relicDeck=[];return;}
    dealRelicRow();
  }

  function settleParallelRewards() {
    const turns=state.parallelTurns;
    if(parallelOrder().some(parallelActionPending))return;
    turns.rewards.sort((a,b)=>parallelOrder().indexOf(a.seat)-parallelOrder().indexOf(b.seat)||a.number-b.number);
    while(turns.rewards.length) {
      const reward=turns.rewards[0];
      const index=state.relicRow.findIndex(card=>card.id===reward.pick);
      if(index<0) {
        // Rules #parallel-relics: a player whose pick has gone chooses from a full row.
        dealRelicRow();
        const own=state.players[reward.seat].discard.some(card=>card.id===reward.pick);
        turns.repick={seat:reward.seat,...(!own&&reward.key?{taken:reward.key}:{})};
        return;
      }
      const [card]=state.relicRow.splice(index,1);
      gainCard(state.players[reward.seat],card);
      turns.rewards.shift();
      logEvent(`${state.players[reward.seat].name} received ${ALL_CARDS[card.key].name} for excavating.`);
    }
    delete turns.repick;
    fillRelicRow();
  }

  function advanceParallelTurns() {
    const turns=state.parallelTurns;
    if(!turns?.revealed)return;
    settleParallelRewards();
    // Every buyer opens its Buy at once: those further back use what they own, and line up cards.
    for(const id of turns.buys)if(!turns.contexts[id].finished&&!turns.contexts[id].started&&(parallelSeatStatus(id)==='buy'||parallelPlanLane(id)))
      withParallelSeat(id,()=>openParallelBuy(id),'plan');
    if(turns.rewards.length||Object.values(turns.contexts).some(context=>!context.finished||context.pendingCombat))return;
    if(state.players.every(player=>player.passed))cleanupRound();
    else startParallelSet();
  }

  function beginRound() {
    clearTimeout(aiTimer);
    resetRoundFlags();
    state.phase = 'production';
    state.activePlayer = state.firstPlayer;
    state.turnStage = 'waiting';
    produceAll();
    state.phase = 'operations';
    state.activePlayer = state.firstPlayer;
    if(state.parallelTurns)startParallelSet();
    else startOperationsTurn();
  }

  function startOperationsTurn() {
    turnSerial += 1;
    clearAction();
    if (state.players.every(player => player.passed)) {
      logEvent('All factions have passed. Operations are complete.');
      cleanupRound();
      return;
    }
    let guard = 0;
    while (state.players[state.activePlayer].passed && guard < 4) {
      state.activePlayer = (state.activePlayer + 1) % 4;
      guard += 1;
    }
    state.turnStage = state.activePlayer === ME ? 'prep' : 'ai';
    // JSON null means no normal action limit; Hourglass bonus turns allow one card.
    state.operationsTurn = {playerId:state.activePlayer, used:0, limit:state.chainedActions?.playerId===state.activePlayer?1:null, serial:turnSerial};
    appendHistory(`${state.players[state.activePlayer].name} began an Operations turn.`,{kind:'turn',actor:state.activePlayer});
    if (state.activePlayer === ME) {
      captureHumanTurn(`Operations turn in Round ${state.round}`);
      if (!headless) switchTab('hand');
    }
    render();
    saveGame();
    if (state.activePlayer === ME && autoPassIfHandEmpty()) return;
    if (state.activePlayer !== ME) scheduleAiTurn('operations', runAiOperation, 650);
  }

  function operationsUsed(playerId, position=state) {
    return position.operationsTurn?.playerId===playerId?position.operationsTurn.used:0;
  }
  function movementOperation(definition) {
    return definition?.order==='move'||movementRelic(definition?.relicAbility);
  }
  function movementRelic(ability) { return ['compass','horizon','gravity'].includes(ability); }
  function operationAllowed(playerId, movement=false, position=state) {
    const used=operationsUsed(playerId,position),limit=position.operationsTurn?.playerId===playerId?position.operationsTurn.limit:null;
    if(position.parallelTurns) {
      const lane=position.parallelTurns.choices?.[playerId];
      if(lane==='move')return movement&&used===0;
      if(lane==='action'&&movement)return false;
    }
    return (limit===null||used<limit)&&(!movement||used===0);
  }
  function canEndOperationsTurn(playerId) {
    return state.phase==='operations'&&state.activePlayer===playerId&&state.winner===null&&(state.parallelTurns||operationsUsed(playerId)>0)
      &&!state.pendingCombat&&!state.pendingMove&&!state.pendingCombatReport&&!state.pendingRelic&&!state.pendingConstruct&&!state.pendingTerraform&&!state.pendingColonyBuild&&!state.pendingConsortium;
  }
  function endOperationsTurn(playerId) {
    if (!autoTurn && !tutorialAllows(playerId, 'end-turn')) return false;
    if(!canEndOperationsTurn(playerId))return false;
    const used=operationsUsed(playerId);
    logEvent(`${state.players[playerId].name} ended its Operations turn after ${used===1?'one action':`${used} actions`}.`);
    if(playerId===ME)completeHumanTurn();
    clearAction();nextOperationsPlayer();return true;
  }
  function automaticTurnAction() {
    return network?serverHints.auto||null:globalThis.createGalacticAdapter(headlessPort()).automaticTurnAction(ME);
  }
  // The authority distinguishes a dead hand from a Move held for the next turn.
  function autoPassIfHandEmpty() {
    if (headless || replayMode || options.paused?.() || state.phase !== 'operations' || state.activePlayer !== ME || !['prep','action'].includes(state.turnStage)) return false;
    const player = state.players[ME];
    if (player.passed || state.pendingCombat || state.pendingCombatReport || state.pendingRelic || state.pendingMove || state.pendingConstruct || state.pendingTerraform || state.pendingColonyBuild || state.pendingConsortium || overflowPlayer() >= 0 || state.winner !== null) return false;
    const action=automaticTurnAction();
    if(!action||!['pass','end_turn'].includes(action.type))return false;
    autoTurn = true;
    try {
      if(action.type==='end_turn'){
        autoNotice='Movement waits for your next turn.';toast(autoNotice);return endOperationsTurn(ME);
      }
      autoNotice = player.hand.length?'No playable cards: moved to Buy.':'No cards left: moved to Buy.';
      logEvent(player.hand.length?'You had no playable cards, so the table passed you to Buy.':'You had no cards left, so the table passed you to Buy.');
      return passOperations(ME);
    } finally { autoTurn = false; }
  }

  // True when the player's Buy turn offers any choice besides finishing: a card to buy,
  // a starter to upgrade, a Buy effect, a card to trash, capacity, or a bank exchange.
  // Mirrors the Buy section of the adapter's legal actions.
  function humanBuyHasChoice(playerId=ME) {
    const player = state.players[playerId];
    if (relicOperations(playerId).length) return true;
    if (marketOffers().some(card => canAfford(player, purchaseCost(player, card.key)))) return true;
    if ([...player.hand,...player.discard,...player.inPlay].some(card=>card.starter&&starterLevel(card)<3&&RESOURCES.some(r=>player.resources[r]>=upgradePrice(card)))) return true;
    if(player.hand.some(card=>conversionFits(playerId,card))&&canManageResources(playerId))return true;
    if (player.hand.some(card => ALL_CARDS[card.key].buyEffect || canPlayExchange(playerId,card.id))) return true;
    if (RESOURCES.some(resource => player.resources[resource] >= 3) && trashEligibleCards(player).length) return true;
    if (canBuyCapacity(playerId) || Object.keys(STARTER_PRICES).some(key=>canBuyStarter(playerId,key))) return true;
    // Exchanges must lead to an actual payment; a pointless exchange is not a purchase.
    const goals=marketOffers().map(card=>purchaseCost(player,card.key));
    if(state.capacitySupply>0&&capacityPoints(playerId,1)>0)goals.push(storageUpgradeCost(playerId));
    goals.push(...Object.values(STARTER_PRICES));
    for(const card of [...player.hand,...player.discard,...player.inPlay])if(card.starter&&starterLevel(card)<3)
      goals.push(...RESOURCES.map(r=>({[r]:upgradePrice(card)})));
    if(trashEligibleCards(player).length)goals.push(...RESOURCES.map(r=>({[r]:3})));
    return goals.some(cost=>bankPlanForCost(player,cost)!==null);
  }

  function autoSkipBuy() {
    if (TUTORIAL) {
      const step = globalThis.galacticReachTutorial?.progress?.().stepId;
      if (step?.startsWith('buy-overview-') || ['harvester-build-life', 'convert-rest', 'opening-buy', 'first-archives', 'finish-buy'].includes(step)) return false;
    }
    if (headless || replayMode || options.paused?.() || state.phase !== 'buy' || state.activePlayer !== ME || overflowPlayer() >= 0 || state.pendingCombat || state.pendingCombatReport || state.pendingRelic || state.winner !== null || (network?automaticTurnAction()?.type!=='finish_buy':humanBuyHasChoice())) return false;
    const wasAuto = autoTurn;
    autoTurn = true;
    try {
      autoNotice = `${autoNotice ? autoNotice + ' ' : ''}Nothing affordable: Buy finished automatically.`;
      // A payment belongs to this Buy turn's Undo. An untouched Buy keeps the
      // Operations snapshot that led here instead of replacing it with a no-op.
      if(turnHistory.pending&&JSON.stringify(state.players[ME])!==JSON.stringify(turnHistory.pending.state.players[ME]))completeHumanTurn();
      else {turnHistory.pending = null;saveTurnHistory();}
      logEvent('You had nothing to buy, upgrade, trash or fund, so Buy finished automatically.');
      toast(autoNotice);
      nextBuyPlayer();
      return true;
    } finally { autoTurn = wasAuto; }
  }

  function scheduleAiTurn(phase, action, delay) {
    if (headless || state.pendingCombat || state.pendingCombatReport) return;
    clearTimeout(aiTimer);
    if (overflowPlayer() >= 0) return;
    const expectedPlayer = state.activePlayer;
    if (TUTORIAL) delay = Math.min(delay, 350);
    aiTimer = setTimeout(() => {
      aiTimer = null;
      if (state.pendingCombat || state.pendingCombatReport || overflowPlayer() >= 0 || options.paused?.() || state.phase !== phase || state.activePlayer !== expectedPlayer || state.winner !== null) return;
      try {
        action();
      } catch (error) {
        console.error(`AI ${phase} turn failed for player ${expectedPlayer}.`, error);
        if (phase === 'operations') {
          logEvent(`${state.players[expectedPlayer].name} could not complete an action and passed.`);
          passOperations(expectedPlayer);
        } else {
          logEvent(`${state.players[expectedPlayer].name} could not complete its Buy turn.`);
          nextBuyPlayer();
        }
      }
    }, delay);
  }

  function nextOperationsPlayer() {
    if(state.parallelTurns){finishParallelSeat(state.activePlayer);return;}
    const chain=state.chainedActions;
    if(chain?.playerId===state.activePlayer&&chain.remaining>1){chain.remaining--;startOperationsTurn();return;}
    state.chainedActions=null;
    state.activePlayer = (state.activePlayer + 1) % 4;
    startOperationsTurn();
  }

  function passOperations(playerId) {
    if (!autoTurn && !tutorialAllows(playerId, 'pass')) return false;
    if (state.pendingCombat || state.pendingMove || state.pendingRelic || state.phase !== 'operations' || state.activePlayer !== playerId || state.pendingConstruct || state.pendingTerraform || state.pendingColonyBuild || state.pendingConsortium) return false;
    const player = state.players[playerId];
    if (!player || player.passed) return false;
    if(state.parallelTurns){finishParallelSeat(playerId);return true;}
    if (state.convertOnBuyPass) convertBeforeBuy(playerId);
    if (playerId === ME) completeHumanTurn();
    if(state.chainedActions?.playerId===playerId)state.chainedActions=null;
    player.passed = true;
    logEvent(`${player.name} passed for the rest of Operations.`);
    if (playerId === ME) toast(autoTurn ? autoNotice : 'You passed. Take your Buy turn now.');
    if (state.players.every(p => p.passed)) expireTrades();
    startBuyPhase();
    return true;
  }

  function clearAction() {
    if(typeof relicMapDraft!=='undefined')relicMapDraft=null;
    state.actionMode = null;
    state.actionCardId = null;
    state.actionOptions = {};
    state.moveSource = null;
    state.reachable = [];
  }

  function completeAction(playerId, message, movement=false) {
    if (state.pendingCombat || state.pendingMove) return;
    state.pendingColonyBuild = null;
    state.pendingConstruct = null;
    state.pendingTerraform = null;
    if (message) logEvent(message);
    clearAction();
    if(state.operationsTurn?.playerId!==playerId)state.operationsTurn={playerId,used:0,limit:null,serial:turnSerial};
    const turn=state.operationsTurn;turn.used++;
    if(playerId===ME&&turnHistory.pending){turnHistory.undo=clone(turnHistory.pending);saveTurnHistory();}
    if(movement||(turn.limit!==null&&turn.used>=turn.limit)||state.chainedActions?.remaining===3){
      if(playerId===ME)completeHumanTurn();
      if(playerId===ME)state.turnStage='waiting';
      saveGame();nextOperationsPlayer();return;
    }
    state.turnStage=playerId===ME?'prep':'ai';render();saveGame();
    if(playerId===ME&&autoPassIfHandEmpty())return;
    if(playerId!==ME)scheduleAiTurn('operations',runAiOperation,650);
  }

  function conversionGain(card) {
    return cardResources(card);
  }

  function canConvertCards() {
    return canManageResources(ME);
  }

  function conversionFullText(card) {
    return `${RESOURCES.filter(r=>conversionGain(card)[r]).map(r=>RESOURCE_NAMES[r]).join(' and ')} is full. The card stays in your hand.`;
  }

  function convertAllResources() {
    if (TUTORIAL) return;
    if (!canConvertCards()) return;
    const player = state.players[ME];
    let converted = 0;
    for (const card of [...player.hand]) {
      if (playResourceMode(card.id, false)) converted++;
      if (overflowPlayer() >= 0) break;
    }
    if(state.phase==='operations'&&state.activePlayer===ME)autoPassIfHandEmpty();
    toast(`Converted ${converted} card${converted === 1 ? '' : 's'}.`);
    render();
    saveGame();
  }

  function convertCard(playerId,cardId) {
    if (!canManageResources(playerId)) return false;
    const player=state.players[playerId],card=player.hand.find(c=>c.id===cardId);
    if (!conversionFits(playerId,card)) return false;
    const gain=conversionGain(card);
    removeHandCard(player,cardId);
    addResources(player,gain);
    logEvent(`${player.name} converted ${ALL_CARDS[card.key].name} into resources.`);
    queueTurnAutomation();
    return true;
  }
  // Rules #buy: the step into Buy converts every starter whose resource has room (conversionFits).
  // One that would go over the limit stays in hand, to convert once you have spent.
  function convertBeforeBuy(playerId) {
    const player=state.players[playerId];
    for (const card of [...player.hand]) convertCard(playerId,card.id);
  }
  function drawStarterBonus(playerId,card) {
    // Called only after committing an order, before any draw can reshuffle it.
    const amount=card?.starter&&card.level===3?1:ALL_CARDS[card?.key]?.orderDraw||0;
    if(amount)drawCards(state.players[playerId],amount);
  }
  function starterLevel(card) { return card.level===3?3:card.upgraded?2:1; }
  function upgradePrice(card) { return starterLevel(card)===1?2:3; }
  function playResourceMode(cardId, refresh = true) {
    if (!tutorialAllows(ME, 'convert', { card: state.players[ME].hand.find(card => card.id === cardId) })) return false;
    const player = state.players[ME];
    if (!canConvertCards()) return false;
    const card = player.hand.find(item => item.id === cardId);
    if (!canConvertCard(card)) return false;
    if (!conversionFits(ME,card)) { if (refresh) toast(conversionFullText(card)); return false; }
    const definition = ALL_CARDS[card.key];
    const gain = conversionGain(card);
    const canceledSelectedOrder = state.actionCardId === cardId;
    if (canceledSelectedOrder) clearAction();
    if (!convertCard(ME,cardId)) return false;
    if(canceledSelectedOrder)logEvent('The selected order was canceled by conversion.');
    if (refresh) {
      if(state.phase==='operations'&&state.activePlayer===ME)autoPassIfHandEmpty();
      if (canceledSelectedOrder) toast('Order canceled and card converted to resources.');
      render();
      saveGame();
    }
    return true;
  }

  function playOrder(cardId, mode = null) {
    if (!tutorialAllows(ME, 'order', { card: state.players[ME].hand.find(card => card.id === cardId), kind: mode })) return;
    const player = state.players[ME];
    const buyCard = player.hand.find(card=>card.id===cardId);
    if (buyCard && canPlayKeepers(ME,buyCard)) { openRelicChoice(cardId); return; }
    if (state.phase === 'buy' && canPlayExchange(ME,cardId)) {
      const exchange=player.hand.find(card=>card.id===cardId);
      resolveHumanSpecial(exchange,ALL_CARDS[exchange.key],ME);return;
    }
    if (state.pendingCombat || state.pendingMove || state.pendingRelic || state.phase !== 'operations' || state.activePlayer !== ME || !['prep','action'].includes(state.turnStage)) return;
    const card = player.hand.find(item => item.id === cardId);
    if (!card) return;
    if (state.actionCardId === cardId && state.actionMode && (!mode || state.actionMode===mode)) {
      clearAction();
      toast('Order canceled. Choose another order, trade, or pass.');
      render();
      saveGame();
      return;
    }
    relicMapDraft=null;relicChoiceCard=null;
    const baseDefinition = ALL_CARDS[card.key];
    const definition = card.key==='probe' && mode==='excavate' ? {...baseDefinition,order:'excavate'} : baseDefinition;
    if(!operationAllowed(ME,movementOperation(definition))){toast('Movement must be your only action. End this turn to keep it for your next turn.');return;}
    if (definition.reaction || definition.buyEffect) { toast('That card waits for its printed timing.'); return; }
    state.turnStage = 'action';

    if (definition.order === 'special') {
      resolveHumanSpecial(card, definition);
      return;
    }
    state.actionMode = definition.order;
    state.actionCardId = cardId;
    state.actionOptions = { tag: definition.tag || null, cardName: definition.name, upgraded: !!card.upgraded, discountResource: definition.order==='construct' ? definition.buildDiscount || null : null };
    state.moveSource = null;
    state.reachable = [];
    if (definition.order==='improve') {
      const sites=mapCardTargets();
      if (!sites.length) {clearAction();toast('You have no building left to upgrade.');render();return;}
      toast('Select one of your highlighted buildings to upgrade it.');
      render();saveGame();return;
    }
    if (definition.order==='terraform') {
      const sites=mapCardTargets();
      if (!sites.length) {clearAction();toast('No empty space touches a planet hex you control.');render();return;}
      toast('Select a highlighted space, then choose its resource.');
      render();saveGame();return;
    }
    if (definition.order==='probe') {
      const origins=Object.keys(state.fleets).filter(coord=>getFleet(coord,ME)?.explorer);
      const status=network ? state.probeStatus : probeStatus(ME);
      if (origins.length && ['all_discovered','none_remaining'].includes(status)) {clearAction();toast(probeUnavailableMessage());render();return;}
      const origin=origins.includes(state.selected)?state.selected:origins.length===1?origins[0]:null;
      if (origin) {
        if (!probeRelic(ME,origin,cardId)) {clearAction();toast(probeUnavailableMessage());render();}
        return;
      }
    }
    if (definition.order==='excavate') {
      // One Archaeologist on a located relic: that site is the only choice, so go to the relics.
      const sites=Object.keys(state.planets).filter(coord=>{
        const planet=state.planets[coord];
        return planet.special==='relic'&&!planet.relicClaimed&&relicKnown(state.clusters[planet.cluster],ME)&&getFleet(coord,ME)?.explorer;
      });
      if (sites.length===1) state.selected=sites[0];
      if (openExcavationRewards()) {
        toast('Choose a relic to excavate, or cancel to keep the card.');
        render();saveGame();return;
      }
    }
    const moveHint = 'Select a hex with your units, then choose how many to move.';
    toast(definition.order === 'move' ? moveHint : definition.order === 'construct' ? 'Select an empty hex of your Colony, or a Shipyard.' : definition.order === 'probe' ? 'Select one of your Archaeologists anywhere on the map to locate its closest undiscovered relic.' : definition.order === 'excavate' ? 'Select your Archaeologist’s located relic site, then choose a reward in the Relics tab.' : 'Select an eligible planet containing your Settler.');
    render();
    saveGame();
  }

  function hexDistance(a,b) {
    const [aq,ar]=parseCoord(a); const [bq,br]=parseCoord(b);
    return (Math.abs(aq-bq)+Math.abs(ar-br)+Math.abs((aq+ar)-(bq+br)))/2;
  }

  function relicCoordInCluster(cluster) {
    return cluster?.coords.find(coord => state.planets[coord]?.special === 'relic') || null;
  }

  function nearestUnscannedRelicCluster(playerId, revealWorld = false) {
    const origins=[...new Set([
      ...controlledPlanets(playerId).map(([coord])=>coord),
      ...Object.entries(state.fleets).filter(([,group])=>fleetCount(group[playerId])).map(([coord])=>coord)
    ])];
    return state.clusters.filter(cluster=>(!revealWorld||cluster.kind!=='moon')&&relicCoordInCluster(cluster)&&!relicKnown(cluster,playerId)).sort((a,b)=>{
      const da=Math.min(...origins.map(origin=>hexDistance(origin,revealWorld?a.center:relicCoordInCluster(a)||a.center)));
      const db=Math.min(...origins.map(origin=>hexDistance(origin,revealWorld?b.center:relicCoordInCluster(b)||b.center)));
      return da-db||a.id-b.id;
    })[0]||null;
  }

  // Canonical relic commands: UI, shared authority and browser rivals use these same choices.
  function relicGroups(fleet, mixed = false) {
    const groups=[];
    if(mixed) {
      for(let settler=fleet?.settler||0;settler>=0;settler--)for(let ships=fleet?.fleet||0;ships>=0;ships--)for(let explorer=fleet?.explorer||0;explorer>=0;explorer--)
        if(settler+ships+explorer)groups.push({settler,explorer,fleet:ships});
      return groups;
    }
    for(let settler=fleet?.settler||0;settler>=0;settler--)for(let ships=fleet?.fleet||0;ships>=0;ships--)
      if(settler+ships)groups.push({settler,explorer:0,fleet:ships});
    for(let explorer=fleet?.explorer||0;explorer>0;explorer--)groups.push({settler:0,explorer,fleet:0});
    return groups;
  }
  function sameRelicCommand(a,b) {
    const stable=x=>x&&typeof x==='object'?(Array.isArray(x)?x.map(stable):Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])]))):x;
    return JSON.stringify(stable(a))===JSON.stringify(stable(b));
  }
  function canPlayKeepers(seat, card) {
    return !!state.parallelTurns&&card.key==='keepersArchive' && state.phase==='buy' && state.activePlayer===seat
      && state.winner===null && !state.pendingCombat && overflowPlayer()<0;
  }

  function relicOperations(seat, cardId=null, allowFutureMovement=false) {
    const p=state.players[seat];
    if(!p||state.winner!==null||state.activePlayer!==seat||state.pendingCombat||state.pendingRelic||state.pendingConstruct||state.pendingTerraform||state.pendingColonyBuild||state.pendingConsortium||overflowPlayer()>=0)return [];
    if(state.phase!=='buy'&&(state.phase!=='operations'||p.passed))return [];
    const actions=[], coords=Object.keys(state.planets);
    for(const card of p.hand) {
      if(cardId&&card.id!==cardId)continue;
      const def=ALL_CARDS[card.key],ability=def?.relicAbility;
      if(!ability||def.battleRelic)continue;
      if(state.phase==='buy' ? !canPlayKeepers(seat,card) : state.parallelTurns&&['keepers','hourglass'].includes(ability))continue;
      if(!allowFutureMovement&&!operationAllowed(seat,movementOperation(def)))continue;
      const add=choice=>actions.push({type:'relic',card:card.id,ability,...choice});
      if(ability==='echoes') {
        const ids=p.inPlay.filter(c=>c.id!==card.id).map(c=>c.id).sort();
        add({cards:[]});
        ids.forEach((id,i)=>{add({cards:[id]});ids.slice(i+1).forEach(other=>add({cards:[id,other]}));});
      } else if(ability==='hourglass') {
        if(p.hourglassRound!==state.round)add({});
      } else if(ability==='reservoir') {
        if(RESOURCES.some(r=>resourceLimits(seat)[r]>Math.max(STARTING_LIMIT,p.resources[r])))add({});
      } else if(ability==='keepers'||ability==='oracle') {
        const offers=ability==='keepers'?state.market:Object.values(state.marketDecks).flat();
        // Sort before deduplication: neither command order nor ids expose deck order.
        const distinct=[...offers].filter(c=>MARKET_CARDS[c.key]).sort((a,b)=>a.key.localeCompare(b.key)||a.id.localeCompare(b.id)).filter((c,i,a)=>!i||a[i-1].key!==c.key);
        for(const offer of distinct) {
          const cost=purchaseCost(p,offer.key);
          const discounts=ability==='keepers'?storageAllocations(Math.min(state.parallelTurns?3:2,RESOURCES.reduce((n,r)=>n+(cost[r]||0),0))):[Object.fromEntries(RESOURCES.map(r=>[r,0]))];
          for(const discount of discounts)if(RESOURCES.every(r=>discount[r]<=(cost[r]||0))&&canAfford(p,Object.fromEntries(RESOURCES.map(r=>[r,(cost[r]||0)-discount[r]]))))add({purchase:offer.id,key:offer.key,discount});
        }
      } else if(ability==='worldseed') {
        if(canAfford(p,{biomass:WORLDSEED_LIFE_COST}))for(const coord of coords)if(isWorldseedSite(coord))add({destination:coord});
      } else if(ability==='compass'||ability==='horizon') {
        const destinations=ability==='compass'?remainingRelicSites().filter(site=>relicKnown(site.cluster,seat)&&!hostileAt(site.coord,seat)).map(site=>site.coord)
          :coords.filter(at=>!hostileAt(at,seat)&&(fleetCount(getFleet(at,seat))||state.planets[at].owner===seat&&(state.planets[at].hasColony||state.planets[at].upgrade==='starbase')));
        for(const [source,group] of Object.entries(state.fleets))for(const units of relicGroups(group[seat])) {
          if(ability==='compass'&&!units.explorer)continue;
          for(const destination of destinations)if(source!==destination&&(ability==='compass'||hexDistance(source,destination)<=6)&&canJoinFleet(destination,seat,units,source))add({source,destination,units});
        }
      } else if(ability==='gravity') {
        for(const [source,group] of Object.entries(state.fleets))for(const [owner,fleet] of Object.entries(group)) {
          if(+owner===seat||!fleetCount(fleet))continue;
          // Include ordinary space, not just the terrain entries in state.planets.
          const [q,r]=parseCoord(source),destinations=[];
          for(let dq=-3;dq<=3;dq++)for(let dr=-3;dr<=3;dr++) {
            const at=coordKey(q+dq,r+dr);
            const planet=state.planets[at];
            const ownShipyard=planet?.upgrade==='starbase'&&planet.owner===seat;
            if(at!==source&&boardHas(at)&&hexDistance(source,at)<=3&&(!hasBuilding(planet)||ownShipyard)&&!Object.entries(state.fleets[at]||{}).some(([owner,fleet])=>+owner!==seat&&fleetCount(fleet)))destinations.push(at);
          }
          for(const destination of destinations)
            for(const units of relicGroups(fleet,true))if(canJoinFleet(destination,+owner,units,source))add({owner:+owner,source,destination,units});
        }
      }
    }
    return actions;
  }
  function relicDraftActions(seat) {
    const draft=state.pendingRelic,p=state.players[seat];
    if(!draft||draft.playerId!==seat)return [];
    const actions=[{type:'relic_cancel'}];
    if(!p.hand.some(c=>c.id===draft.card)||!draft.limits||Object.keys(draft.limits).length!==RESOURCES.length
      ||!RESOURCES.every(r=>Number.isSafeInteger(draft.limits[r])&&draft.limits[r]>=Math.max(STARTING_LIMIT,p.resources[r])&&draft.limits[r]<=MAX_RESOURCE_LIMIT)
      ||RESOURCES.reduce((sum,r)=>sum+draft.limits[r],0)!==playerCapacity(seat))return actions;
    actions.unshift({type:'relic_confirm'});
    for(const giveType of RESOURCES)for(const getType of RESOURCES)if(giveType!==getType) {
      const max=Math.min(draft.limits[giveType]-Math.max(STARTING_LIMIT,p.resources[giveType]),MAX_RESOURCE_LIMIT-draft.limits[getType]);
      for(let amount=1;amount<=max;amount++)actions.push({type:'relic_shift',giveType,getType,amount});
    }
    return actions;
  }
  function acquireRelicPurchase(seat,action) {
    const p=state.players[seat],pool=action.ability==='keepers'?state.market:state.marketDecks[marketTier(action.key)];
    const index=pool.findIndex(c=>c.id===action.purchase),[card]=pool.splice(index,1),def=ALL_CARDS[card.key];
    const cost=purchaseCost(p,card.key);
    payCost(p,Object.fromEntries(RESOURCES.map(r=>[r,(cost[r]||0)-action.discount[r]])));
    if(action.ability==='keepers')fillMarket();
    if(def.military)gainMilitaryCard(p,card,action.ability==='oracle');else if(action.ability==='oracle')p.hand.push(card);else gainCard(p,card);
    p.cardsPurchased=(p.cardsPurchased||0)+1;p.bought++;
    p.buyDiscountEach=0;if(p.buyHubDiscounts>0)p.buyHubDiscounts--;
    if(def.gainPrestige)awardCardPrestige(seat,card.key,def.gainPrestige);
    logEvent(`${p.name} acquired ${def.name} with ${ALL_CARDS[p.inPlay[p.inPlay.length-1]?.key]?.name||'a relic'}.`);
  }
  function applyRelicAction(seat,action) {
    if (TUTORIAL && seat === ME && action.type !== 'relic_cancel') return false;
    const draft=state.pendingRelic;
    const choices=draft?relicDraftActions(seat):relicOperations(seat);
    if(!choices.some(a=>sameRelicCommand(a,action)))return false;
    const p=state.players[seat];
    if(draft) {
      if(action.type==='relic_shift') {draft.limits[action.giveType]-=action.amount;draft.limits[action.getType]+=action.amount;render();saveGame();return true;}
      state.pendingRelic=null;
      if(action.type==='relic_cancel'){render();saveGame();return true;}
      p.resourceLimits=clone(draft.limits);removeHandCard(p,draft.card);
      completeAction(seat,`${p.name} redistributed its capacity with Prismatic Reservoir.`);render();return true;
    }
    const card=p.hand.find(c=>c.id===action.card),def=ALL_CARDS[card.key];
    if(action.ability==='reservoir'){state.pendingRelic={playerId:seat,card:card.id,limits:clone(resourceLimits(seat))};clearAction();render();saveGame();return true;}
    removeHandCard(p,card.id);
    if(action.ability==='echoes')for(const id of action.cards){const at=p.inPlay.findIndex(c=>c.id===id);p.hand.push(...p.inPlay.splice(at,1));}
    else if(action.ability==='hourglass'){p.hourglassRound=state.round;state.chainedActions={playerId:seat,remaining:3};}
    else if(action.ability==='keepers'||action.ability==='oracle') {
      acquireRelicPurchase(seat,action);
      if(action.ability==='keepers'&&state.parallelTurns){render();saveGame();return true;}
    }
    else if(action.ability==='worldseed') {
      payCost(p,{biomass:WORLDSEED_LIFE_COST});
      Object.assign(state.planets[action.destination],{owner:seat,originalFounder:seat,hasColony:true,conquest:false});
      if(state.parallelTurns)state.parallelTurns.foundedOwners[state.planets[action.destination].cluster]=seat;
      revealClusterAt(action.destination,seat);
    } else if(action.ability==='gravity') {
      state.pendingMove={playerId:seat,source:action.source,destination:action.destination,cardId:card.id,message:`${p.name} used ${def.name} to summon enemy ships.`};
      executeMove(action.owner,action.source,action.destination,{units:action.units,relicDisplacement:true});
      finishMoveOrder();render();saveGame();return true;
    } else if(action.ability==='compass'||action.ability==='horizon') {
      state.pendingMove={playerId:seat,source:action.source,destination:action.destination,cardId:card.id,message:`${p.name} used ${def.name} to bring ${formatFleet(action.units)} to ${nameForCoord(action.destination)}.`};
      executeMove(seat,action.source,action.destination,{units:action.units,moveGroup:action.units.explorer?'explorer':'ships',tag:def.tag});
      finishMoveOrder();render();saveGame();return true;
    }
    completeAction(seat,`${p.name} used ${def.name}.`);render();saveGame();return true;
  }
  function battleRelicActions(seat) {
    const b=state.pendingCombat,side=combatSide(seat),p=state.players[seat];
    if(!b||!side||!p||b.taking)return [];
    const other=side==='attacker'?'defender':'attacker',actions=[];
    for(const card of p.hand) {
      const ability=ALL_CARDS[card.key]?.relicAbility;
      const add=choice=>actions.push({type:'combat_relic',card:card.id,ability,...choice});
      if(b.stage==='opening'&&!b.relicDone?.[side]) {
        if(ability==='crown'&&aliveCombatPieces(b[`${other}Pieces`]).some(piece=>piece.type==='fleet'))add({});
        if(ability==='eclipse')add({});
        if(ability==='horizon'&&side==='defender')for(const [source,group] of Object.entries(state.fleets))if(source!==b.coord&&hexDistance(source,b.coord)<=6)
          for(const units of relicGroups(group[seat]))if(canJoinFleet(b.coord,seat,units,source))add({source,units});
      } else if(b.stage==='tactic'&&b.commitments[side]===null) {
        if(ability==='warsong')for(const tactic of [...new Set(b.used[side])].sort())add({tactic});
        if(ability==='silent'&&!b.silent?.[side])add({});
      } else if(b.stage==='aftermath'&&!b.aftermathDone?.[side]&&ability==='phoenix') {
        const lost=Object.fromEntries(Object.keys(SHIP_STATS).map(type=>[type,b[`${side}Pieces`].filter(piece=>piece.type===type&&piece.damage>=piece.hull).length]));
        const available=type=>Math.min(lost[type],shipRoom(seat,type));
        for(const [destination,planet] of Object.entries(state.planets))if(planet.owner===seat&&planet.upgrade==='starbase'&&!hostileAt(destination,seat))
          for(let fleet=0;fleet<=available('fleet');fleet++)for(let explorer=0;explorer<=available('explorer');explorer++)for(let settler=0;settler<=available('settler');settler++)
            if(fleet+explorer+settler>0&&canJoinFleet(destination,seat,{fleet}))add({destination,units:{settler,explorer,fleet}});
      }
    }
    return actions;
  }
  // Eclipse Regalia's second step: the card joins this side's hand for the battle.
  function takeBattleCard(seat,tactic) {
    const b=state.pendingCombat,side=b.taking,other=side==='attacker'?'defender':'attacker';
    b.hands[other][tactic]--;b.hands[side][tactic]=(b.hands[side][tactic]||0)+1;
    b.taken[side][tactic]=(b.taken[side][tactic]||0)+1;b.taken[other][tactic]=(b.taken[other][tactic]||0)-1;
    b.taking=null;
    b.summary.push(`${state.players[seat].name} took ${MILITARY_CARDS[tactic].name} for this battle.`);
    advanceBattleRelics();
  }
  function advanceBattleRelics() {
    const b=state.pendingCombat;if(!b||b.taking)return;
    const field=b.stage==='opening'?'relicDone':b.stage==='aftermath'?'aftermathDone':null;
    if(!field)return;
    b[field] ||= {attacker:false,defender:false};
    for(const side of ['attacker','defender'])if(!battleRelicActions(b[`${side}Id`]).length)b[field][side]=true;
    if(b[field].attacker&&b[field].defender) {
      if(b.stage==='opening'){if(!aliveCombatPieces(b.attackerPieces).length||!aliveCombatPieces(b.defenderPieces).length)finishCombat();else {b.stage='escape';advanceCombatEscapes();}}else finalizeCombat();
    }
  }
  function useBattleRelic(seat,action) {
    const b=state.pendingCombat,side=combatSide(seat),other=side==='attacker'?'defender':'attacker';
    if(!battleRelicActions(seat).some(a=>sameRelicCommand(a,action)))return false;
    const p=state.players[seat],card=removeHandCard(p,action.card),def=ALL_CARDS[card.key];
    let crownNote=null;
    if(action.ability==='crown') {
      const at=b[`${other}Pieces`].findIndex(piece=>piece.type==='fleet'&&piece.damage<piece.hull);
      const [taken]=b[`${other}Pieces`].splice(at,1);
      // A sixth Destroyer has no room here: it leaves the enemy without joining you. Taking one counts
      // as beating a Destroyer for a decisive victory (rules #relic-timing).
      if(canJoinFleet(b.coord,seat,{fleet:1}))b[`${side}Pieces`].push(taken);
      else crownNote=`${p.name} already had ${MAX_FLEETS_PER_GROUP} Destroyers here, so the one taken was removed.`;
      b.crown=side;(b.crowned ||= {})[side]=true;
      syncCombatPieces(b[`${other}Id`],b.coord,b[`${other}Pieces`]);syncCombatPieces(seat,b.coord,b[`${side}Pieces`]);
    } else if(action.ability==='eclipse') {b.taking=side;b.seen[side]=true;} // #eclipse: the cards are shown, then one is taken.
    else if(action.ability==='warsong') {b.used[side].splice(b.used[side].indexOf(action.tactic),1);b.hands[side][action.tactic]=(b.hands[side][action.tactic]||0)+1;}
    else if(action.ability==='silent'){b.silent ||= {};b.silent[side]=true;}
    else if(action.ability==='horizon') {
      const origin=getFleet(action.source,seat);
      for(const type of Object.keys(SHIP_STATS)){origin[type]-=action.units[type];for(let i=0;i<action.units[type];i++)b[`${side}Pieces`].push({type,hull:SHIP_STATS[type].hull,power:SHIP_STATS[type].power,damage:0});}
      if(!fleetCount(origin)){delete state.fleets[action.source][seat];if(!Object.keys(state.fleets[action.source]).length)delete state.fleets[action.source];}
      syncCombatPieces(seat,b.coord,b[`${side}Pieces`]);
    } else if(action.ability==='phoenix') {
      const fleet=ensureFleet(action.destination,seat);for(const type of Object.keys(SHIP_STATS))fleet[type]+=action.units[type];
      b.aftermathDone[side]=true;
    }
    b.summary.push(`${p.name} played ${def.name}${action.tactic?` (${MILITARY_CARDS[action.tactic].name})`:''}.`);
    if(crownNote)b.summary.push(crownNote);
    appendHistory(b.summary[b.summary.length-1],{kind:'combat-relic',actor:seat,action:clone(action),coordinate:b.coord});
    advanceBattleRelics();
    return true;
  }
  function relicActionLabel(action) {
    const p=state.players[ME],def=action.card&&ALL_CARDS[p?.hand.find(c=>c.id===action.card)?.key];
    const at=coord=>`${nameForCoord(coord)} (${coord})`;
    if(action.type==='relic_shift')return `Move ${action.amount} capacity: ${RESOURCE_NAMES[action.giveType]} → ${RESOURCE_NAMES[action.getType]}`;
    if(action.type==='relic_confirm')return 'Confirm capacity redistribution';
    if(action.type==='relic_cancel')return 'Cancel redistribution';
    if(action.type==='combat_take')return `Take ${MILITARY_CARDS[action.tactic].name}`;
    const title=def?.name||'Relic';
    if(action.ability==='eclipse')return `${title}: see the enemy’s cards and take one`;
    if(action.cards)return `${title}: ${action.cards.length?action.cards.map(id=>{const c=p.inPlay.find(c=>c.id===id);return `${ALL_CARDS[c.key].name}${c.starter&&starterLevel(c)>1?starterLevel(c)===3?' III':' II':''}`;}).join(' + '):'return no cards'}`;
    if(action.purchase){const cost=purchaseCost(p,action.key);return `${title}: ${ALL_CARDS[action.key].name} · pay ${RESOURCES.filter(r=>(cost[r]||0)>action.discount[r]).map(r=>`${cost[r]-action.discount[r]} ${RESOURCE_NAMES[r]}`).join(' + ')||'nothing'}${action.ability==='keepers'?` · reduce ${RESOURCES.filter(r=>action.discount[r]).map(r=>`${action.discount[r]} ${RESOURCE_NAMES[r]}`).join(' + ')}`:''}`;}
    if(action.tactic)return `${title}: ${MILITARY_CARDS[action.tactic].name}`;
    if(action.source)return `${title}: ${action.units?formatFleet(action.units):state.players[action.owner].name} from ${at(action.source)}${action.destination?` → ${at(action.destination)}`:' → this battle'}`;
    if(action.destination)return `${title}: ${action.units?formatFleet(action.units)+' → ':''}${at(action.destination)}`;
    return title;
  }

  function relicDraftPotential(seat,limits) {
    const p=state.players[seat],income=aiIncome(seat),target=aiTargetCard(seat),cost=target?purchaseCost(p,target.key):{};
    return RESOURCES.reduce((n,r)=>n+Math.min(limits[r],Math.max(STARTING_LIMIT,p.resources[r],Math.min(income[r]*2,12),cost[r]||0))*4,0);
  }
  // The center of a free world with no ships on it, which Worldseed can settle (rules #relic-targeting).
  function isWorldseedSite(coord) {
    const planet=state.planets[coord];
    return !!planet&&isColonySite(coord)&&planet.owner===null&&!hasBuilding(planet)&&!Object.values(state.fleets[coord]||{}).some(fleetCount);
  }
  // Worldseed founds a Colony anywhere: prefer a world near the seat's own Colonies, and leave a world its Settler can take next to that Settler.
  function worldseedReach(seat,destination) {
    const near=Math.min(20,...colonyPlanets(seat).map(([at])=>travelDistance(at,destination)));
    const settler=Object.entries(state.fleets).some(([at,groups])=>groups[seat]?.settler&&travelDistance(at,destination)<=3);
    return near+(settler?4:0);
  }
  function relicAiValue(seat,a) {
    const p=state.players[seat];
    if(a.type==='relic_shift') {
      const limits=state.pendingRelic.limits,next={...limits,[a.giveType]:limits[a.giveType]-a.amount,[a.getType]:limits[a.getType]+a.amount};
      return relicDraftPotential(seat,next)-relicDraftPotential(seat,limits);
    }
    if(a.type==='relic_confirm')return .1;
    if(a.type==='relic_cancel')return -1;
    if(a.ability==='echoes')return a.cards.reduce((n,id)=>{const c=p.inPlay.find(c=>c.id===id),d=ALL_CARDS[c.key];return n+(d.relicAbility?12:d.effect?.draw?d.effect.draw*4:d.order==='colonize'?countPlacedShips(seat,'settler')?12:0:d.order==='construct'?8:d.order==='move'?6:1)+(starterLevel(c)===3?3:0);},0);
    if(a.ability==='worldseed')return p.strategy==='militaryFocused'&&aiFocusedMilitaryWorlds(seat).forward?0:65-aiThreat(seat,{settler:0,explorer:0,fleet:0},a.destination)*25-worldseedReach(seat,a.destination);
    if(a.ability==='hourglass')return p.hand.filter(c=>c.id!==a.card&&ALL_CARDS[c.key].order&&!ALL_CARDS[c.key].battleRelic).length>=2?30:0;
    if(a.ability==='keepers'||a.ability==='oracle')return aiCardUtility(seat,a.key)-Object.values(ALL_CARDS[a.key].cost).reduce((n,x)=>n+x,0)*1.5+(a.ability==='keepers'?5:2);
    if(a.ability==='compass')return state.planets[a.source]?.special==='relic'&&relicKnown(state.clusters[state.planets[a.source].cluster],seat)?0:42-a.units.explorer;
    if(a.ability==='horizon') {
      const sourceThreat=aiThreat(seat,a.units,a.source),destinationThreat=aiThreat(seat,a.units,a.destination);
      return (sourceThreat-destinationThreat)*25+(state.planets[a.destination].hasColony?3:0)-hexDistance(a.source,a.destination)*.1;
    }
    if(a.ability==='gravity') {
      const homes=colonyPlanets(seat).map(([at])=>at),distance=at=>Math.min(...homes.map(home=>hexDistance(at,home)),20);
      return Math.max(0,distance(a.destination)-distance(a.source))*5;
    }
    if(a.ability==='reservoir') {
      const limits=resourceLimits(seat),before=relicDraftPotential(seat,limits);
      for(const give of RESOURCES)for(const get of RESOURCES)if(give!==get&&limits[give]>Math.max(STARTING_LIMIT,p.resources[give]))
        if(relicDraftPotential(seat,{...limits,[give]:limits[give]-1,[get]:limits[get]+1})>before)return 12;
    }
    return 0;
  }
  function runAiRelic(seat,draft=false) {
    const actions=draft?relicDraftActions(seat):relicOperations(seat);
    let best=null,value=0;
    for(const a of actions){const score=relicAiValue(seat,a);if(score>value){best=a;value=score;}}
    if(!best||!applyRelicAction(seat,best))return false;
    // Reservoir drafts are several decisions within one action. Local rivals
    // need another timer after opening or shifting, just like headless callers.
    if(state.pendingRelic?.playerId===seat&&seat!==ME)scheduleAiTurn('operations',runAiOperation,650);
    return true;
  }

  let relicChoiceCard=null,relicChoiceBattle=false,relicChoiceChosen=false,reservoirCommitting=false;
  let relicCardPick=null,relicCardReturns=[],relicCardPayment=null;
  let relicMapDraft=null;
  function relicMapTargets() {
    if(!relicMapDraft)return [];
    if(['phoenix','worldseed'].includes(relicMapDraft.ability))return [...new Set(availableRelicChoices().filter(a=>a.card===relicChoiceCard).map(a=>a.destination))];
    const d=relicMapDraft,first=d.ability==='horizon'?'destination':'source',second=first==='source'?'destination':'source';
    const actions=availableRelicChoices();
    return [...new Set(actions.filter(a=>!d.anchor||a[first]===d.anchor).map(a=>a[d.anchor?second:first]))];
  }
  function chooseRelicMapHex(coord) {
    const d=relicMapDraft;if(!d)return false;
    if(!relicMapTargets().includes(coord)){toast('Choose a highlighted hex.');return true;}
    if(['phoenix','worldseed'].includes(d.ability)){d.anchor=coord;d.choice=null;}
    else if(!d.anchor)d.anchor=coord;else d.target=coord;
    render();return true;
  }
  function renderRelicMap() {
    let panel=$('#relic-map-controls');
    if(!panel){panel=document.createElement('section');panel.id='relic-map-controls';panel.className='relic-map-controls';panel.setAttribute('aria-label','Relic map targeting');$('.board-stage').appendChild(panel);}
    panel.hidden=!relicMapDraft;
    if(!relicMapDraft)return;
    if(relicMapDraft.ability==='phoenix'){renderPhoenixMap(panel);return;}
    if(relicMapDraft.ability==='worldseed'){renderWorldseedMap(panel);return;}
    const d=relicMapDraft,first=d.ability==='horizon'?'destination':'source',second=first==='source'?'destination':'source';
    const card=state.players[ME].hand.find(c=>c.id===relicChoiceCard);
    const actions=availableRelicChoices().filter(a=>(!d.anchor||a[first]===d.anchor)&&(!d.target||a[second]===d.target));
    if(!card||!actions.length){relicMapDraft=null;relicChoiceCard=null;panel.hidden=true;return;}
    const help=!d.anchor?d.ability==='compass'?'Choose your Archaeologist group.':d.ability==='gravity'?'Choose a highlighted enemy ship hex.':'Choose the receiving host.':!d.target?d.ability==='compass'?'Choose a highlighted located relic site.':d.ability==='gravity'?'Choose a highlighted destination within three hexes.':'Choose the highlighted group to summon.':'Choose how many ships to move, then confirm.';
    panel.innerHTML=`<strong>${esc(ALL_CARDS[card.key].name)}</strong><span role="status">${help}</span>${d.target?`<select id="relic-map-units" aria-label="Ships to move">${actions.map((a,i)=>`<option value="${i}">${esc(a.units?formatFleet(a.units):formatFleet(getFleet(a.source,a.owner)))}</option>`).join('')}</select><button type="button" class="button button-primary" id="relic-map-confirm">Confirm move</button>`:''}<button type="button" class="button" id="relic-map-reset">Choose again</button><button type="button" class="button" id="relic-map-cancel">Cancel</button>`;
    $('#relic-map-reset').onclick=()=>{d.anchor=null;d.target=null;render();};
    $('#relic-map-cancel').onclick=()=>{relicMapDraft=null;relicChoiceCard=null;clearAction();render();};
    if(d.target)$('#relic-map-confirm').onclick=()=>{const chosen=actions[Number($('#relic-map-units').value)];if(!chosen)return;relicMapDraft=null;relicChoiceCard=null;clearAction();applyRelicAction(ME,chosen);render();};
    if($('#sector-popover')?.matches?.(':popover-open'))$('#sector-popover').hidePopover();
  }
  function renderWorldseedMap(panel) {
    const d=relicMapDraft,actions=availableRelicChoices().filter(a=>a.card===relicChoiceCard);
    if(!actions.length){relicMapDraft=null;relicChoiceCard=null;panel.hidden=true;return;}
    if(d.anchor&&!actions.some(a=>a.destination===d.anchor))d.anchor=null;
    panel.innerHTML=`<strong>Worldseed</strong><span role="status">${d.anchor?`Colonize ${esc(nameForCoord(d.anchor))} (${esc(d.anchor)}) for ${WORLDSEED_LIFE_COST} Life.`:'Choose a highlighted neutral world on the map.'}</span>${d.anchor?'<button type="button" class="button button-primary" id="relic-map-confirm">Found colony</button>':''}<button type="button" class="button" id="relic-map-cancel">Cancel</button>`;
    $('#relic-map-cancel').onclick=()=>{relicMapDraft=null;relicChoiceCard=null;clearAction();render();};
    if(d.anchor){
      $('#relic-map-confirm').onclick=()=>{
        const chosen=availableRelicChoices().find(a=>a.card===relicChoiceCard&&a.destination===d.anchor);
        if(!chosen){d.anchor=null;render();return;}
        relicMapDraft=null;relicChoiceCard=null;clearAction();applyRelicAction(ME,chosen);render();
      };
    }
    if($('#sector-popover')?.matches?.(':popover-open'))$('#sector-popover').hidePopover();
  }
  function renderPhoenixMap(panel) {
    const d=relicMapDraft;
    const actions=availableRelicChoices().filter(a=>a.card===relicChoiceCard&&(!d.anchor||a.destination===d.anchor))
      .sort((a,b)=>fleetCount(b.units)-fleetCount(a.units)||(b.units.fleet-a.units.fleet)||(b.units.settler-a.units.settler));
    if(!actions.length){relicMapDraft=null;relicChoiceCard=null;relicChoiceBattle=false;panel.hidden=true;return;}
    const selected=Math.max(0,actions.findIndex(a=>sameRelicCommand(a,d.choice)));
    panel.innerHTML=`<strong>Phoenix Crucible · After battle</strong><span role="status">${d.anchor?`Rebuild at ${esc(nameForCoord(d.anchor))} (${esc(d.anchor)}). Choose ships, then confirm.`:'Battle finished. Pick a glowing friendly Shipyard hex to rebuild your lost ships.'}</span>${d.anchor?`<label for="relic-map-units">Ships to rebuild</label><select id="relic-map-units" aria-label="Ships to rebuild">${actions.map((a,i)=>`<option value="${i}" ${i===selected?'selected':''}>${esc(formatFleet(a.units))}</option>`).join('')}</select><button type="button" class="button button-primary" id="relic-map-confirm">Rebuild ships</button><button type="button" class="button" id="relic-map-reset">Choose another hex</button>`:''}<button type="button" class="button" id="phoenix-skip">Skip recovery · keep card</button>`;
    const clear=()=>{relicMapDraft=null;relicChoiceCard=null;relicChoiceBattle=false;};
    $('#phoenix-skip').onclick=()=>{clear();applyCombatAction(ME,{type:'combat_continue'});};
    if(d.anchor){
      $('#relic-map-units').onchange=()=>{d.choice=actions[Number($('#relic-map-units').value)];};
      $('#relic-map-reset').onclick=()=>{d.anchor=null;d.choice=null;render();};
      $('#relic-map-confirm').onclick=()=>{const chosen=actions[Number($('#relic-map-units').value)];if(chosen){clear();applyCombatAction(ME,chosen);}};
    }
    if($('#sector-popover')?.matches?.(':popover-open'))$('#sector-popover').hidePopover();
  }
  function relicCardMode(cardId) {
    if(replayMode||state.activePlayer!==ME||!canManageResources(ME))return null;
    const card=state.players[ME].hand.find(c=>c.id===cardId);
    if(!card)return null;
    if(canPlayKeepers(ME,card))return 'keepers';
    const ability=ALL_CARDS[card.key].relicAbility;
    return state.phase==='operations'&&(['oracle','echoes'].includes(ability)||!state.parallelTurns&&ability==='keepers')?ability:null;
  }
  function keeperMarketActive() {
    return relicCardMode(relicChoiceCard)==='keepers';
  }
  function finishKeeperPurchase(action) {
    relicChoiceCard=null;
    relicChoiceBattle=false;
    if($('#keeper-payment-dialog').open)$('#keeper-payment-dialog').close();
    needMarket('keeper-archive',null);
    if(!applyRelicAction(ME,action)||network)renderMarket();
  }
  const keeperDiscountKey = action => RESOURCES.map(resource=>action.discount[resource]).join(',');
  function chooseKeeperOffer(id) {
    const plans=availableRelicChoices().filter(action=>action.purchase===id);
    if(plans.length===1){finishKeeperPurchase(plans[0]);return;}
    if(!plans.length)return;
    const dialog=$('#keeper-payment-dialog'), largest=plan=>Math.max(...RESOURCES.map(r=>plan.discount[r]));
    dialog.dataset.offer=id;
    // Opens on a discount you can pay for, spread as evenly as the price allows.
    keeperDiscount={...[...plans].sort((a,b)=>largest(a)-largest(b))[0].discount};
    renderKeeperPayment();
    if(!dialog.open)dialog.showModal();
  }
  // Keepers' Archive's window (rules #relic-purchases): one tile per resource in the price. − takes
  // one off it and + puts one back; Buy needs the whole discount used and a price you can pay.
  let keeperDiscount=null;
  function renderKeeperPayment() {
    const dialog=$('#keeper-payment-dialog'),plans=availableRelicChoices().filter(action=>action.purchase===dialog.dataset.offer);
    if(!plans.length||!keeperDiscount){dialog.close();return;}
    const total=RESOURCES.reduce((n,r)=>n+plans[0].discount[r],0),left=total-RESOURCES.reduce((n,r)=>n+keeperDiscount[r],0);
    const player=state.players[ME],cost=purchaseCost(player,plans[0].key),price=r=>(cost[r]||0)-keeperDiscount[r];
    const box=$('#keeper-payment-tiles'),focused=document.activeElement?.closest?.('#keeper-payment-tiles')&&document.activeElement.dataset;
    $('#keeper-payment-title').textContent=ALL_CARDS[plans[0].key].name;
    $('#keeper-payment-total').textContent=total;
    $('#keeper-payment-left').textContent=`${left} left to take off`;
    box.innerHTML=RESOURCES.filter(r=>cost[r]).map(r=>`<div class="keeper-tile ${r}" style="--resource:var(--${r})" role="group" aria-label="${RESOURCE_NAMES[r]}: pay ${price(r)} instead of ${cost[r]}"><span class="keeper-tile-name">${resourceDot(r,'',true)}<b>${RESOURCE_NAMES[r]}</b></span><span class="keeper-tile-count"><button type="button" data-keeper-step="-1" data-resource="${r}" aria-label="Take 1 ${RESOURCE_NAMES[r]} off"${left&&price(r)?'':' disabled'}>−</button><span>${keeperDiscount[r]?`<s>${cost[r]}</s>`:''}<strong>${price(r)}</strong></span><button type="button" data-keeper-step="1" data-resource="${r}" aria-label="Put 1 ${RESOURCE_NAMES[r]} back"${keeperDiscount[r]?'':' disabled'}>+</button></span></div>`).join('');
    for(const button of box.querySelectorAll?.('[data-keeper-step]')||[])button.addEventListener('click',()=>{
      keeperDiscount[button.dataset.resource]-=Number(button.dataset.keeperStep);
      renderKeeperPayment();
    });
    const missing=RESOURCES.filter(r=>price(r)>player.resources[r]).map(r=>`${price(r)-player.resources[r]} ${RESOURCE_NAMES[r]}`);
    $('#keeper-payment-need').textContent=!left&&missing.length?`You need ${missing.join(' and ')} more.`:'';
    const due=RESOURCES.filter(price),confirm=$('#keeper-payment-confirm');
    confirm.disabled=!plans.some(plan=>keeperDiscountKey(plan)===keeperDiscountKey({discount:keeperDiscount}));
    confirm.innerHTML=due.length?`<span>Buy for</span>${due.map(r=>`<span class="keeper-due">${resourceDot(r,'',true)}${price(r)}</span>`).join('')}`:'<span>Buy for free</span>';
    confirm.setAttribute('aria-label',due.length?`Buy for ${due.map(r=>`${price(r)} ${RESOURCE_NAMES[r]}`).join(', ')}`:'Buy for free');
    // A button that just ran out hands the keyboard to the other one on its tile.
    if(focused?.resource){
      const tile=step=>box.querySelector(`[data-resource="${focused.resource}"][data-keeper-step="${step}"]:not(:disabled)`);
      (tile(focused.keeperStep)||tile(-focused.keeperStep))?.focus();
    }
  }
  function closeRelicCards() {
    const dialog=$('#relic-card-dialog');
    if(dialog?.open){dialog.dataset.card='';dialog.close();}
  }
  function relicCardAction(mode,actions) {
    if(mode==='echoes') {
      const ids=state.players[ME].inPlay.map(c=>c.id).filter(id=>relicCardReturns.includes(id)).sort();
      return actions.find(a=>a.cards&&a.cards.length===ids.length&&a.cards.every((id,i)=>id===ids[i]));
    }
    return actions.find((a,i)=>a.key===relicCardPick&&(mode==='oracle'||i===relicCardPayment));
  }
  function updateRelicCardSelection() {
    const mode=relicCardMode(relicChoiceCard),actions=availableRelicChoices();
    if(!mode)return;
    const payment=$('#relic-card-payment'),paymentLabel=$('#relic-card-payment-label');
    paymentLabel.hidden=mode!=='keepers'||!relicCardPick;
    if(!paymentLabel.hidden) {
      const plans=actions.map((a,i)=>({a,i})).filter(({a})=>a.key===relicCardPick);
      if(!plans.some(({i})=>i===relicCardPayment))relicCardPayment=plans[0]?.i??null;
      payment.innerHTML=plans.map(({a,i})=>`<option value="${i}">${esc(relicActionLabel(a).replace(/^.*? · pay /,'Pay '))}</option>`).join('');
      payment.value=String(relicCardPayment);
    }
    const action=relicCardAction(mode,actions);
    $('#relic-card-dialog').querySelectorAll('[data-relic-card]').forEach(button=>{
      const chosen=mode==='echoes'?relicCardReturns.includes(button.dataset.relicCard):button.dataset.relicCard===relicCardPick;
      button.setAttribute('aria-pressed',String(chosen));
      button.classList.toggle('card-choice-selected',chosen);
      if(mode==='echoes')button.disabled=!chosen&&relicCardReturns.length>=2;
    });
    $('#relic-card-confirm').disabled=!action;
    $('#relic-card-confirm').textContent=mode==='echoes'?`Return ${relicCardReturns.length} card${relicCardReturns.length===1?'':'s'}`:action?`Buy ${ALL_CARDS[action.key].name}`:'Choose a card';
    $('#relic-card-status').textContent=mode==='echoes'?`${relicCardReturns.length} of 2 selected`:action?relicActionLabel(action):'Select a card, then confirm its purchase. Printed prices stay unchanged.';
  }
  function renderRelicCards(mode,actions) {
    const dialog=$('#relic-card-dialog'),player=state.players[ME],card=player.hand.find(c=>c.id===relicChoiceCard);
    const oldPositions=new Map([...dialog.querySelectorAll('.card-choice-row')].map(row=>[row.dataset.row,row.scrollLeft]));
    dialog.dataset.card=relicChoiceCard;dialog.dataset.mode=mode;
    $('#relic-card-title').textContent=ALL_CARDS[card.key].name;
    $('#relic-card-help').textContent=mode==='oracle'?'Browse designs with a copy left in a market deck. Buy one at normal cost; normal cards enter your hand, and military cards join your military deck next turn.':mode==='keepers'?`Choose a face-up market card, then choose how to reduce its price by ${state.parallelTurns?'three':'two'}.`:'Select up to two other cards In play to return to your hand.';
    const offers=mode==='oracle'?(network?state.oracleMarketKeys||[]:[...new Set(Object.values(state.marketDecks).flat().map(c=>c.key))].sort()).filter(key=>MARKET_CARDS[key]).map(key=>({key})):mode==='keepers'?[...new Map(state.market.map(c=>[c.key,c])).values()]:player.inPlay.filter(c=>c.id!==relicChoiceCard);
    const tiers=mode==='echoes'?[{id:'in-play',name:'In play'}]:MARKET_TIERS;
    $('#relic-card-options').innerHTML=tiers.map(tier=>{
      const cards=offers.filter(c=>mode==='echoes'||marketTier(c.key)===tier.id);
      const markup=cards.map(c=>{
        const cost=mode==='echoes'?null:purchaseCost(player,c.key);
        const legal=actions.filter(a=>mode==='echoes'?a.cards?.includes(c.id):a.key===c.key);
        const enabled=mode==='echoes'||legal.length>0,reason=cost?marketBlockReason(player,cost,true):{};
        const why=enabled?'':reason.card||'No copy remains in the eligible market supply.';
        return marketCardMarkup(c,tier,cost,enabled,why,`data-relic-card="${esc(mode==='echoes'?c.id:c.key)}" aria-pressed="false"`);
      }).join('')||'<p class="card-choice-empty">No cards here.</p>';
      const name=tier.name,id=`relic-cards-${tier.id}`;
      return `<section class="card-choice-tier" aria-label="${name} cards"><span class="card-choice-tier-label">${name}</span><button type="button" class="button card-choice-page" data-card-page="-1" data-card-row="${tier.id}" aria-label="Previous ${name} cards" aria-controls="${id}">‹</button><div class="card-choice-row" data-row="${tier.id}" id="${id}" tabindex="0" role="group" aria-label="${name}: ${cards.length} cards">${markup}</div><button type="button" class="button card-choice-page" data-card-page="1" data-card-row="${tier.id}" aria-label="Next ${name} cards" aria-controls="${id}">›</button></section>`;
    }).join('');
    $$('[data-relic-card]').forEach(button=>button.addEventListener('click',()=>{
      if(mode==='echoes') {
        const id=button.dataset.relicCard;
        relicCardReturns=relicCardReturns.includes(id)?relicCardReturns.filter(v=>v!==id):relicCardReturns.length<2?[...relicCardReturns,id]:relicCardReturns;
      } else {relicCardPick=button.dataset.relicCard;relicCardPayment=null;}
      updateRelicCardSelection();
    }));
    const rows=[...dialog.querySelectorAll('.card-choice-row')];
    const syncPages=()=>dialog.querySelectorAll('[data-card-page]').forEach(button=>{
      const row=rows.find(r=>r.dataset.row===button.dataset.cardRow);
      button.disabled=Number(button.dataset.cardPage)<0?row.scrollLeft<=1:row.scrollLeft+row.clientWidth>=row.scrollWidth-1;
    });
    dialog.querySelectorAll('[data-card-page]').forEach(button=>button.addEventListener('click',()=>{
      const row=rows.find(r=>r.dataset.row===button.dataset.cardRow);
      row.scrollBy({left:Number(button.dataset.cardPage)*(row.clientWidth+12),behavior:'smooth'});
    }));
    rows.forEach(row=>{row.scrollLeft=oldPositions.get(row.dataset.row)||0;row.addEventListener('scroll',syncPages);});
    updateRelicCardSelection();if(!dialog.open)dialog.showModal();if(typeof requestAnimationFrame==='function')requestAnimationFrame(syncPages);
  }
  function availableRelicChoices() {
    if(relicChoiceBattle)return combatActions(ME).filter(a=>a.type==='combat_relic');
    const actions=network?(serverHints.relics||[]):state.pendingRelic?relicDraftActions(ME):relicOperations(ME);
    return state.pendingRelic?actions:actions.filter(a=>a.card===relicChoiceCard);
  }
  function openRelicChoice(cardId=null,battle=false) {
    relicChoiceCard=cardId;relicChoiceBattle=battle;relicChoiceChosen=false;
    relicCardPick=null;relicCardReturns=[];relicCardPayment=null;relicMapDraft=null;
    const input=$('#relic-choice-filter');if(input)input.value='';
    if(!battle&&relicCardMode(cardId)==='echoes') {
      // With two cards or fewer to return, they start picked: click one to leave it in play.
      const returnable=state.players[ME].inPlay.filter(card=>availableRelicChoices().some(action=>action.cards?.includes(card.id)));
      if(returnable.length<=2)relicCardReturns=returnable.map(card=>card.id);
    }
    if(!availableRelicChoices().length&&!relicCardMode(cardId)){relicChoiceCard=null;relicChoiceBattle=false;toast('No eligible choice for this relic right now.');return;}
    renderRelicChoice();
  }
  function renderRelicChoice() {
    if(headless||replayMode)return;
    const dialog=$('#relic-action-dialog');if(!dialog)return;
    const recovery=state.pendingCombat?.stage==='aftermath'?combatActions(ME).find(a=>a.ability==='phoenix'):null;
    if(recovery){
      relicChoiceBattle=true;relicChoiceCard=recovery.card;
      if(relicMapDraft?.ability!=='phoenix')relicMapDraft={ability:'phoenix',anchor:null,choice:null};
      if(dialog.open)dialog.close();closeRelicCards();renderRelicMap();renderBoard();return;
    }
    if(relicMapDraft?.ability==='phoenix'){relicMapDraft=null;relicChoiceCard=null;relicChoiceBattle=false;}
    if(state.pendingRelic?.playerId===ME){relicChoiceCard=state.pendingRelic.card;relicChoiceBattle=false;}
    if(!keeperMarketActive())needMarket('keeper-archive',null);
    if(!relicChoiceBattle&&!relicChoiceCard){relicMapDraft=null;renderRelicMap();if(dialog.open)dialog.close();closeRelicCards();return;}
    const actions=availableRelicChoices();
    const mapCard=state.players[ME].hand.find(c=>c.id===relicChoiceCard),mapAbility=mapCard&&ALL_CARDS[mapCard.key].relicAbility;
    if(!relicChoiceBattle&&['compass','horizon','gravity','worldseed'].includes(mapAbility)) {
      if(dialog.open)dialog.close();closeRelicCards();
      if(!relicMapDraft)relicMapDraft={ability:mapAbility,anchor:null,target:null};
      renderRelicMap();renderBoard();return;
    }
    relicMapDraft=null;renderRelicMap();
    if(keeperMarketActive()){
      if(dialog.open)dialog.close();
      closeRelicCards();
      switchTab('market');
      needMarket('keeper-archive','market');
      renderMarket();
      return;
    }
    const cardMode=!relicChoiceBattle&&relicCardMode(relicChoiceCard);
    if(cardMode){if(dialog.open)dialog.close();renderRelicCards(cardMode,actions);return;}
    closeRelicCards();
    if(!actions.length){relicChoiceCard=null;relicChoiceBattle=false;if(dialog.open)dialog.close();if(storageAllocationDraft?.redistribute)$('#storage-allocation-dialog').close();return;}
    const card=state.players[ME].hand.find(c=>c.id===relicChoiceCard),def=card&&ALL_CARDS[card.key];
    if(!relicChoiceBattle&&def?.relicAbility==='reservoir') {
      if(dialog.open)dialog.close();
      if(!reservoirCommitting) {
        if(storageAllocationDraft?.cardId===card.id&&storageAllocationDraft.redistribute)updateStorageAllocation();
        else openStorageAllocation(card.id);
      }
      return;
    }
    if(storageAllocationDraft?.redistribute){storageAllocationDraft=null;$('#storage-allocation-dialog').close();}
    $('#relic-choice-title').textContent=relicChoiceBattle?'Play a battle relic':def?.name||'Choose a relic action';
    $('#relic-choice-help').textContent=state.pendingRelic?`Capacity draft: ${RESOURCES.map(r=>`${RESOURCE_NAMES[r]} ${state.pendingRelic.limits[r]}`).join(' · ')}. Confirm to play the card, or cancel to keep it.`:def?.text||'Choose a held relic and its target. This does not replace your normal tactic.';
    const filter=$('#relic-choice-filter').value.toLowerCase(),select=$('#relic-choice-options'),previous=relicChoiceChosen?select.value:'';
    select.innerHTML=actions.map((a,index)=>({a,index,label:relicActionLabel(a).replace(def?`${def.name}: `:'\u0000','')})).filter(x=>x.label.toLowerCase().includes(filter)||state.pendingRelic&&['relic_confirm','relic_cancel'].includes(x.a.type)).map(x=>`<option value="${x.index}">${esc(x.label)}</option>`).join('');
    select.selectedIndex=-1;
    if(previous&&[...select.options].some(o=>o.value===previous))select.value=previous;
    else if(actions.length===1&&select.options.length)select.selectedIndex=0;
    $('#relic-choice-confirm').disabled=select.selectedIndex<0;
    $('#relic-choice-confirm').textContent=state.pendingRelic?'Apply choice':'Play relic';
    $('#relic-choice-cancel').textContent=state.pendingRelic?'Cancel redistribution':'Cancel';
    renderRelicChoiceDetail();
    if(!dialog.open)dialog.showModal();
  }
  function renderRelicChoiceDetail() {
    const select=$('#relic-choice-options'),detail=$('#relic-choice-detail'),a=select.selectedIndex<0?null:availableRelicChoices()[Number(select.value)];
    $('#relic-choice-confirm').disabled=!a;
    detail.hidden=!a?.purchase&&!a?.tactic;
    if(a?.purchase){const cost=purchaseCost(state.players[ME],a.key);detail.innerHTML=`<strong>${esc(ALL_CARDS[a.key].name)}</strong> · Pay ${resourceDots(Object.fromEntries(RESOURCES.map(r=>[r,(cost[r]||0)-a.discount[r]])))}<br>${esc(ALL_CARDS[a.key].text)}`;}
    else if(a?.tactic)detail.textContent=MILITARY_CARDS[a.tactic].text;
    else detail.textContent='';
  }
  function cancelRelicChoice() {
    const draft=state.pendingRelic?.playerId===ME, keeper=keeperMarketActive();
    relicChoiceCard=null;relicChoiceBattle=false;$('#relic-action-dialog').close();closeRelicCards();
    if(keeper){
      if($('#keeper-payment-dialog').open)$('#keeper-payment-dialog').close();
      needMarket('keeper-archive',null);renderMarket();
    }
    if(draft)applyRelicAction(ME,{type:'relic_cancel'});
  }

  function resolveAlienSpecial(playerId, card, definition, allocation = null) {
    const player = state.players[playerId];
    if (!['alienSurvey','alienEchoes','alienSignals','alienLoom','alienWorldweaver','alienCradle'].includes(definition.tag) || !player.hand.some(c=>c.id===card.id)) return false;
    if (definition.tag==='alienCradle' && !validCapacityAllocation(playerId,allocation,RELIC_STORAGE_POINTS)) {
      if (!headless && playerId===ME && canManageResources(ME)) openStorageAllocation(card.id);
      return false;
    }
    if (!removeHandCard(player,card.id,definition.tag==='alienSignals'?'trash':'inPlay')) return false;
    if (definition.tag === 'alienSurvey') {
      for (let i=0;i<2;i++) {
        const world=nearestUnscannedRelicCluster(playerId,true);
        if (world) world.scannedBy=[0,1,2,3];
      }
    } else if (definition.tag === 'alienEchoes') drawCards(player,3);
    else if (definition.tag === 'alienSignals') {
      state.clusters.forEach(world=>{
        const coord=relicCoordInCluster(world);
        if (coord && !state.planets[coord].relicClaimed && !world.scannedBy.includes(playerId)) world.scannedBy.push(playerId);
      });
      drawCards(player,1);
    } else if (definition.tag === 'alienLoom') { addResources(player,{matter:4,biomass:2}); drawCards(player,1); }
    else if (definition.tag === 'alienWorldweaver') {
      const planets=controlledPlanets(playerId).filter(([,planet])=>RESOURCES.includes(planet.type)).slice(0,2);
      const gains={};
      planets.forEach(([,planet])=>{gains[planet.type]=(gains[planet.type]||0)+1;});
      addResources(player,gains);drawCards(player,1);
    } else if (definition.tag === 'alienCradle') {
      addStorageCapacity(playerId,allocation);player.storageUpgrades+=1;addResources(player,{biomass:2});drawCards(player,1);
    } else return false;
    completeAction(playerId,`${player.name} awakened ${definition.name}.`);
    return true;
  }

  // Archive Purge (rules #cards): the level I starters in your discard pile it may trash.
  function archivePurgeTargets(playerId) {
    return state.players[playerId].discard.filter(c=>c.starter && !c.upgraded);
  }
  // Every legal Archive Purge choice: up to `max` of those cards, listed in discard order
  // so one choice has exactly one spelling (shared tables match commands field by field).
  function archivePurgeChoices(playerId, max = 2) {
    const ids = archivePurgeTargets(playerId).map(c=>c.id), choices = [[]];
    const extend = (start, picked) => {
      if (picked.length >= max) return;
      for (let i = start; i < ids.length; i += 1) { const next = [...picked, ids[i]]; choices.push(next); extend(i + 1, next); }
    };
    extend(0, []);
    return choices;
  }
  function validArchivePurgeChoice(playerId, trash, max = 2) {
    if (!Array.isArray(trash) || trash.length > max) return false;
    const ids = archivePurgeTargets(playerId).map(c=>c.id), at = trash.map(id=>ids.indexOf(id));
    return at.every((index, i) => index >= 0 && (i === 0 || index > at[i - 1]));
  }
  // Rival choice: trash only surplus starters, keeping at least 3 Move-order and
  // 2 Construct-order cards across all piles (Move and Construct are not sold).
  function aiArchivePurgeChoice(playerId, max = 2) {
    const keep = { move: 3, construct: 2 }, owned = { move: aiOrderCount(playerId,'move'), construct: aiOrderCount(playerId,'construct') };
    const trash = [];
    for (const card of archivePurgeTargets(playerId)) {
      if (trash.length >= max) break;
      if (keep[card.key] !== undefined && owned[card.key] > keep[card.key]) { trash.push(card.id); owned[card.key] -= 1; }
    }
    return trash;
  }

  // One-step special orders of the 31.36 market (rules #cards). Order: limits, trash,
  // production, gains, Prestige, then draws. Archive Purge's trash is the only choice:
  // `choice` lists the chosen discard card ids.
  // #exchange-orders: held exchange cards may also play during their owner's Buy.
  function canPlayExchange(playerId, cardId) {
    const player=state.players[playerId],card=player?.hand.find(c=>c.id===cardId);
    return Boolean(card && ALL_CARDS[card.key]?.effect?.bankRate && state.activePlayer===playerId
      && canManageResources(playerId) && !state.pendingConstruct && !state.pendingTerraform && !state.pendingColonyBuild && !state.pendingMove
      && (state.phase==='buy' || state.phase==='operations'&&!player.passed) && exchangeResources(playerId).length);
  }
  // Each resource can be chosen for a 2:1 exchange once, until your Buy turn ends, and one your
  // upgraded Colony already trades at 2:1 has nothing to gain.
  function exchangeResources(playerId) {
    const chosen=state.players[playerId]?.bankExchangeResources||[];
    return RESOURCES.filter(r=>!chosen.includes(r) && !hasColonyRate(playerId,r));
  }

  function resolveCardEffect(playerId, card, definition, choice = null) {
    const player = state.players[playerId], effect = definition.effect;
    if (state.pendingCombat || !player.hand.some(c=>c.id===card.id)) return false;
    if(effect.bankRate && !canPlayExchange(playerId,card.id))return false;
    if(effect.bankRate && !exchangeResources(playerId).includes(choice)) { if(!headless&&playerId===ME)openExchangeResource(card.id);return false; }
    if (effect.trashStarters && !validArchivePurgeChoice(playerId,choice,effect.trashStarters)) {
      if (!headless && playerId===ME) openArchivePurge(card.id);
      return false;
    }
    // Capacity Module (rules #storage-allocation): `choice` is the chosen split of its points.
    if (effect.allocate && !validCapacityAllocation(playerId,choice,effect.allocate)) {
      if (!headless && playerId===ME && canManageResources(ME)) openStorageAllocation(card.id);
      return false;
    }
    const played = removeHandCard(player,card.id,effect.trashSelf||effect.store?'trash':'inPlay');
    // Capacity Module: the card and its chosen split stay in the permanent Storage pile.
    if (effect.store) player.storage.push({...played, allocation: {...choice}});
    const notes = [];
    if(effect.bankRate){player.bankExchangeResources=[...(player.bankExchangeResources||[]),choice];notes.push(`enabled 2:1 ${RESOURCE_NAMES[choice]} bank exchanges until its Buy ends`);}
    if (effect.allocate) { addStorageCapacity(playerId,choice); player.storageUpgrades += 1; notes.push(`added ${RESOURCES.reduce((n,r)=>n+choice[r],0)} capacity points (${RESOURCES.filter(r=>choice[r]).map(r=>`+${choice[r]} ${RESOURCE_NAMES[r]}`).join(', ')}) and stored the card`); }
    if (effect.limits) { addStorageCapacity(playerId,effect.limits); notes.push(`raised its limits (${RESOURCES.filter(r=>effect.limits[r]).map(r=>`+${effect.limits[r]} ${RESOURCE_NAMES[r]}`).join(', ')})`); }
    if (effect.trashStarters) {
      const targets = choice.map(id=>player.discard.find(c=>c.id===id));
      targets.forEach(target=>player.discard.splice(player.discard.indexOf(target),1));
      notes.push(targets.length ? `trashed ${targets.map(c=>ALL_CARDS[c.key].name).join(' and ')}` : 'trashed no starter');
    }
    if (effect.produce) { const gain = aiIncome(playerId); addResources(player,gain); notes.push('collected its round production again'); }
    if (effect.gain) addResources(player,effect.gain);
    if (effect.prestige) { awardCardPrestige(playerId,card.key,effect.prestige); notes.push(`gained ${effect.prestige} permanent Prestige`); }
    if (effect.draw) drawCards(player, effect.draw, card.key === 'livingArchives' ? 'archives' : null);
    const message=`${player.name} used ${definition.name}${notes.length ? ` and ${notes.join(', ')}` : ''}.`;
    if (effect.bankRate && state.phase==='buy') { logEvent(message);render();saveGame(); }
    else completeAction(playerId,message);
    return true;
  }

  // Construct cards with a printed bonus (Orbital Foundry) pay it after a successful build.
  function applyBuildBonus(playerId, card) {
    const gain = card && ALL_CARDS[card.key]?.buildGain;
    if (gain) addResources(state.players[playerId],gain);
  }

  function resolveHumanSpecial(card, definition, playerId = 0, allocation = null) {
    if (!tutorialAllows(playerId, 'special', { card, units: allocation })) return false;
    if(definition.relicAbility){if(!headless&&playerId===ME)openRelicChoice(card.id);return false;}
    if (state.pendingCombat) return false;
    const player = state.players[playerId];
    if (definition.effect) return resolveCardEffect(playerId,card,definition,allocation);
    if (definition.kind === 'Alien Relic') return resolveAlienSpecial(playerId,card,definition,allocation);
    if (!['surge','foresight','brokerage','uplink','bankTrade'].includes(definition.tag) || !player.hand.some(c=>c.id===card.id)) return false;
    if (definition.tag !== 'bankTrade') removeHandCard(player,card.id);
    if (definition.tag === 'surge') {
      const byCluster = new Map();
      controlledPlanets(playerId).forEach(([key,planet]) => {
          if (!byCluster.has(planet.cluster)) byCluster.set(planet.cluster, []);
        byCluster.get(planet.cluster).push(planet);
      });
      const best = [...byCluster.values()].sort((a,b) => b.length - a.length)[0] || [];
      const gain = {};
      best.slice(0,3).forEach(planet => { gain[planet.type] = (gain[planet.type] || 0) + 1; });
      const result = addResources(player,gain);
      completeAction(playerId, `${player.name} used Industrial Surge on ${Math.min(3,best.length)} planets.${overflowNote(result)}`);
    } else if (definition.tag === 'foresight') {
      drawCards(player, 3);
      if (player.hand.length) player.discard.push(player.hand.shift());
      completeAction(playerId, `${player.name} used Tactical Foresight to reshape ${playerId===ME&&!headless?'your':'its'} hand.`);
    } else if (definition.tag === 'brokerage') {
      const trashTarget = player.discard.find(c => BASIC_CARDS[c.key]);
      if (trashTarget) player.discard.splice(player.discard.indexOf(trashTarget),1);
      drawCards(player,2);
      completeAction(playerId, `${player.name} used Data Brokerage${trashTarget ? ` and removed ${ALL_CARDS[trashTarget.key].name}` : ''}.`);
    } else if (definition.tag === 'uplink') {
      const basic = player.discard.find(c => BASIC_CARDS[c.key]);
      if (basic) {
        player.discard.splice(player.discard.indexOf(basic),1);
        player.hand.push(basic);
      }
      completeAction(playerId, `${player.name} activated Command Uplink${basic ? ` and recovered ${ALL_CARDS[basic.key].name}` : ''}.`);
    } else if (definition.tag === 'bankTrade') {
      if (state.pendingConsortium || state.phase !== 'operations' || state.activePlayer !== playerId || !player.hand.some(c=>c.id===card.id)) return false;
      clearAction();
      state.pendingConsortium = { playerId, cardId: card.id, trades: 0 };
      state.turnStage = 'consortium';
      render(); saveGame(); renderConsortium();
      return true;
    }
  }

  function consortiumPending(playerId) {
    const pending = state.pendingConsortium;
    return !replayMode && state.winner === null && state.phase === 'operations' && state.activePlayer === playerId
      && pending?.playerId === playerId && (pending.trades ? state.players[playerId].inPlay : state.players[playerId].hand).some(c=>c.id===pending.cardId && c.key==='tradeConsortium') ? pending : null;
  }

  function canConsortiumGain(playerId, resource) {
    const pending = consortiumPending(playerId);
    return Boolean(pending && pending.trades === 0 && RESOURCES.includes(resource));
  }

  function canConsortiumExchange(playerId, giveType, getType) {
    const pending = consortiumPending(playerId);
    return Boolean(pending && pending.trades < 2 && RESOURCES.includes(giveType) && RESOURCES.includes(getType)
      && giveType !== getType && state.players[playerId].resources[giveType] >= 2);
  }

  function finishConsortium(playerId, cancel = false) {
    const pending = consortiumPending(playerId);
    if (!pending || (cancel ? pending.trades !== 0 : pending.trades === 0)) return false;
    state.pendingConsortium = null;
    if (!headless && $('#consortium-dialog').open) $('#consortium-dialog').close();
    if (cancel) { state.turnStage = playerId === ME ? 'prep' : 'ai'; render(); saveGame(); }
    else { completeAction(playerId,`${state.players[playerId].name} finished Trade Consortium.`); }
    return true;
  }

  function consortiumGain(playerId, resource) {
    if (!canConsortiumGain(playerId,resource)) return false;
    removeHandCard(state.players[playerId],state.pendingConsortium.cardId);
    addResources(state.players[playerId],{[resource]:1});
    logEvent(`${state.players[playerId].name} used Trade Consortium to gain 1 ${RESOURCE_NAMES[resource]}.`);
    // The first successful choice commits the card before resolving its effect.
    state.pendingConsortium.trades = 1;
    return finishConsortium(playerId);
  }

  function consortiumExchange(playerId, giveType, getType) {
    if (!canConsortiumExchange(playerId,giveType,getType)) return false;
    const player = state.players[playerId];
    if (state.pendingConsortium.trades === 0) removeHandCard(player,state.pendingConsortium.cardId);
    player.resources[giveType] -= 2; addResources(player,{[getType]:1});
    state.pendingConsortium.trades++;
    logEvent(`${player.name} used Trade Consortium: 2 ${RESOURCE_NAMES[giveType]} → 1 ${RESOURCE_NAMES[getType]}.`);
    if (state.pendingConsortium.trades === 2) finishConsortium(playerId);
    else { render(); saveGame(); renderConsortium(); }
    return true;
  }

  function renderConsortium() {
    if (headless || replayMode || !consortiumPending(ME)) return;
    const pending = state.pendingConsortium;
    $('#consortium-status').textContent = pending.trades ? 'One exchange complete. Choose a second exchange, or finish your order.' : 'Choose one resource to gain, OR make up to two exchanges. Nothing changes until you choose.';
    $('#consortium-gains').innerHTML = RESOURCES.map(resource=>`<button type="button" class="button" data-consortium-gain="${resource}" ${canConsortiumGain(ME,resource)?'':'disabled'}>Gain ${resourceDots({[resource]:1})}</button>`).join('');
    $$('[data-consortium-gain]').forEach(button=>button.addEventListener('click',()=>consortiumGain(ME,button.dataset.consortiumGain)));
    const give = $('#consortium-give').value, get = $('#consortium-get').value;
    renderResourceTiles('consortium-give', 'Give 2 of', resource => needMore(resource,2));
    renderResourceTiles('consortium-get', 'Get 1 of', resource => resource === give ? 'You give this' : '');
    $('#consortium-exchange-preview').innerHTML = `${resourceDots({[give]:2})} → ${resourceDots({[get]:1})}`;
    $('#consortium-exchange-button').disabled = !canConsortiumExchange(ME,give,get);
    $('#consortium-finish').hidden = pending.trades === 0;
    $('#consortium-cancel').hidden = pending.trades !== 0;
    if (!$('#consortium-dialog').open) $('#consortium-dialog').showModal();
  }

  function runAiConsortium() {
    const id = state.activePlayer, player = state.players[id];
    if (!consortiumPending(id)) return;
    const scarce = [...RESOURCES].sort((a,b)=>player.resources[a]-player.resources[b])[0];
    if (canConsortiumGain(id,scarce)) consortiumGain(id,scarce);
    else {
      const give = [...RESOURCES].sort((a,b)=>player.resources[b]-player.resources[a]).find(type=>canConsortiumExchange(id,type,scarce));
      if (give) { consortiumExchange(id,give,scarce); if (consortiumPending(id)) finishConsortium(id); }
      else finishConsortium(id,state.pendingConsortium.trades===0);
    }
  }

  function openExcavationRewards() {
    const site=state.planets[state.selected];
    if (headless || replayMode || state.pendingCombat || state.phase!=='operations' || state.activePlayer!==ME || state.actionMode!=='excavate'
      || !site || site.special!=='relic' || site.relicClaimed || !relicKnown(state.clusters[site.cluster],ME) || !getFleet(state.selected,ME)?.explorer) return false;
    switchTab('relics');
    const scan=$('#sector-popover');
    if (scan.matches(':popover-open')) scan.hidePopover();
    $('#console').scrollIntoView?.({block:'nearest'});
    return true;
  }

  // Where the chosen Upgrade or Terraform card can be played now: the hexes the map lights.
  function mapCardTargets() {
    if (state.actionMode==='improve') return Object.keys(state.planets).filter(coord=>canImprove(ME,coord));
    return state.actionMode==='terraform' ? terraformSites(ME) : [];
  }

  function humanSelectHex(key) {
    if(relicMapDraft)return chooseRelicMapHex(key);
    // Clicking away from a Move the table chose for you puts the card back and looks at that hex.
    if (autoMoveCard && state.actionMode === 'move' && state.actionCardId === autoMoveCard && key !== state.moveSource
      && !state.reachable.includes(key) && !fleetCount(getFleet(key,ME))) { autoMoveCard = null; clearAction(); render(); }
    state.selected = key;
    if (startOnlyMove(key)) { render(); saveGame(); return false; }
    let acted = false;
    if (state.phase === 'operations' && state.activePlayer === ME && state.turnStage === 'action' && state.actionMode) {
      if (state.actionMode === 'move') acted = handleHumanMoveSelection(key);
      else if (state.actionMode === 'improve' && !(acted = improveBuilding(ME,key,state.actionCardId)) && !canImprove(ME,key)) toast(state.planets[key]?.owner===ME && state.planets[key].improved ? 'That building is already upgraded.' : 'Select one of your own buildings.');
      else if (state.actionMode === 'probe' && !(acted = probeRelic(ME,key,state.actionCardId))) toast(getFleet(key,ME)?.explorer ? probeUnavailableMessage() : 'Select your Archaeologist’s hex. Probe can locate a relic from empty space, a home world or a Shipyard.');
    }
    const opened=openExcavationRewards();
    // Looking at a hex changes only which hex is marked and what its window says, so the hand,
    // market and map keep their places and are not drawn or fitted again.
    const lookOnly=!opened&&!state.actionMode&&!state.pendingMove&&!state.pendingConstruct&&!state.pendingTerraform&&!state.pendingColonyBuild
      &&!state.pendingCombat&&!state.pendingCombatReport;
    if(lookOnly)renderSelection();
    else render();
    saveGame();
    // The hex you just moved to or probed from has nothing left to answer, so its scan stays shut.
    if (acted) {
      const scan = $('#sector-popover');
      if (scan.matches(':popover-open')) scan.hidePopover();
      return true;
    }
    return opened;
  }

  function handleHumanMoveSelection(key) {
    if (state.moveSource && state.reachable.includes(key)) {
      const card=state.players[ME].hand.find(c=>c.id===state.actionCardId);
      return performMoveOrder(ME,state.moveSource,key,card,state.actionOptions);
    }
    if (state.moveSource===key) return false;
    // Rules #movement: selecting one of your hexes chooses it as the source, with every
    // combat ship ticked (or the Archaeologist team when no combat ship is there).
    if (!fleetCount(getFleet(key,ME))) {
      toast(state.moveSource ? hostileAt(key,ME) && avoidsHostile(null,state.actionOptions.units||{fleet:1}) ? 'Only a group with a Destroyer can enter this hex.' : 'That destination is outside the chosen units’ range.' : 'Select a hex with your ships.');
      return false;
    }
    prepareHumanMove(key);
    return false;
  }

  // Ticks `units` (counts per type, or a whole 'ships'/'explorer' group; default: all
  // combat ships, else the Archaeologist team)
  // at `key` and highlights where they can reach at the slowest chosen unit's speed.
  function prepareHumanMove(key, units = null) {
    if (!tutorialAllows(ME, 'move-source', { coord: key })) return false;
    if (!operationAllowed(ME,true)||state.pendingCombat) return false;
    const fleet = getFleet(key,ME);
    const moving = moveSelection(fleet,typeof units === 'string' ? {moveGroup:units} : units ? {units} : {});
    if (!moving) return false;
    state.moveSource = key;
    state.actionOptions.units = moving;
    state.actionOptions.moveGroup = moving.explorer ? 'explorer' : 'ships';
    const range = movementRange(moving,state.actionOptions);
    state.reachable = reachableFrom(key,ME,range,avoidsHostile(state.actionOptions.tag),moving);
    if (phoneLayout()) {
      // The picker shows the count and speed. A second notice would hide destinations.
      document.querySelector('.toast')?.remove();
    } else {
      toast(`Moving ${formatFleet(moving)} · speed ${range}. Pick a highlighted hex.`);
    }
    render();
    return true;
  }

  // Ticks or unticks one unit type's count in the chosen group. Choosing an Archaeologist
  // clears the combat ships and vice versa: Archaeologists travel as their own team.
  function setMoveUnits(type, amount) {
    const fleet=getFleet(state.moveSource,ME), current=state.actionOptions.units;
    if (!fleet || !current || !SHIP_STATS[type]) return false;
    const active=document.activeElement;
    const focusSelector=active?.dataset?.moveUnit===type ? `[data-move-unit="${type}"]`
      : active?.dataset?.moveCount===type ? `[data-move-count="${type}"]${active.type==='radio'?':checked':''}` : null;
    const restoreFocus=()=>{if(focusSelector)document.querySelector(focusSelector)?.focus();};
    const next={...current,[type]:Math.max(0,Math.min(fleet[type]||0,amount))};
    if (type==='explorer' && next.explorer) { next.settler=0; next.fleet=0; }
    if (type!=='explorer' && next[type]) next.explorer=0;
    if (!fleetCount(next)) { toast('Keep at least one unit ticked, or cancel the order.'); render(); restoreFocus(); return false; }
    const prepared=prepareHumanMove(state.moveSource,next);
    restoreFocus();
    return prepared;
  }

  // Native radio groups keep each count one tap away and support arrow keys.
  function moveCountChoices(type, total, moving) {
    const counts=document.createElement('div');
    counts.className='move-counts';
    counts.style.setProperty('--columns',total>5 ? Math.ceil(total/2) : total);
    for (let n=1;n<=total;n++) {
      const choice=document.createElement('label');
      const input=document.createElement('input');
      input.type='radio';
      input.name=`move-${type}`;
      input.dataset.moveCount=type;
      input.value=String(n);
      input.checked=n===moving;
      input.setAttribute('aria-label',`Move ${n} of ${total} ${SHIP_STATS[type].name}s`);
      input.addEventListener('change',()=>setMoveUnits(type,n));
      choice.append(input,total<=3 ? `Move ${n}` : String(n));
      counts.appendChild(choice);
    }
    return counts;
  }

  // A checkbox changes the whole type. With only one type on the hex there
  // is no legal way to untick it, so offer just the counts.
  function moveUnitPicker(key) {
    const fleet=getFleet(key,ME), chosen=state.actionOptions.units;
    if (!fleet || !chosen) return null;
    const box=document.createElement('fieldset');
    box.className='move-picker';
    const range=movementRange(chosen,state.actionOptions);
    const types=Object.keys(SHIP_STATS).filter(type=>fleet[type]>0);
    const mixed=types.length>1;
    let help=types.some(type=>fleet[type]>1) ? 'Choose how many to move. ' : '';
    if (mixed) help+='Untick a type to leave it here. ';
    if (mixed && fleet.explorer) help+='Archaeologists travel separately. ';
    help+='Pick a highlighted hex.';
    box.innerHTML=`<legend>Units moving · speed ${range}</legend><p class="muted">${help}</p>`;
    for (const type of types) {
      const total=fleet[type];
      const row=document.createElement('div');
      row.className='move-picker-row';
      const name=SHIP_STATS[type].name+(total===1?'':'s');
      if (mixed) {
        const label=document.createElement('label');
        const tick=document.createElement('input');
        tick.type='checkbox';
        tick.checked=chosen[type]>0;
        tick.dataset.moveUnit=type;
        tick.addEventListener('change',()=>setMoveUnits(type,tick.checked?total:0));
        label.append(tick,` ${name} · speed ${SHIP_STATS[type].move}`);
        row.appendChild(label);
      } else row.append(name);
      if (total>1) {
        const left=total-chosen[type];
        const status=document.createElement('span');
        status.className='move-left';
        status.setAttribute('role','status');
        status.textContent=left ? `${left} ${left===1?'stays':'stay'} here` : 'All moving';
        row.append(status,moveCountChoices(type,total,chosen[type]));
      }
      box.appendChild(row);
    }
    return box;
  }

  function discardActionCard(playerId) {
    const player = state.players[playerId];
    if (state.actionCardId) removeHandCard(player,state.actionCardId);
  }

  function nameForCoord(key) {
    return state.planets[key]?.name || 'empty space';
  }

  function executeMove(playerId, source, destination, options = {}) {
    const sourceFleet = getFleet(source,playerId);
    const sourceSnapshot = options.units ? moveSelection(sourceFleet,options) : fleetGroup(sourceFleet,options.moveGroup || 'all');
    if (!sourceSnapshot) return false;
    if (state.pendingCombat || !sourceFleet || !fleetCount(sourceSnapshot) || !canJoinFleet(destination,playerId,sourceSnapshot,source)) return false;
    Object.keys(SHIP_STATS).forEach(type => { sourceFleet[type] = Math.max(0,(sourceFleet[type] || 0) - (sourceSnapshot[type] || 0)); });
    if (!fleetCount(sourceFleet)) {
      delete state.fleets[source][playerId];
      if (!Object.keys(state.fleets[source]).length) delete state.fleets[source];
    }
    const target = ensureFleet(destination,playerId);
    Object.keys(sourceSnapshot).forEach(type => { target[type] += sourceSnapshot[type]; });
    if (fleetCount(sourceSnapshot)) revealClusterAt(destination,playerId);
    if (hostileAt(destination,playerId)) resolveCombat(playerId,destination,source,options);
    return true;
  }

  function combatPieces(playerId, coord, includeStarbase) {
    const pieces = [];
    const fleet = getFleet(coord,playerId);
    if (fleet) Object.keys(SHIP_STATS).forEach(type => {
      for (let i=0;i<fleet[type];i+=1) pieces.push({ type, hull: SHIP_STATS[type].hull, power: SHIP_STATS[type].power, damage: 0 });
    });
    if (includeStarbase) {
      pieces.push({ type:'starbase', hull:SHIP_STATS.fleet.hull, power:SHIP_STATS.fleet.power, damage:0 });
    }
    return pieces;
  }

  function findDefender(coord, attacker) {
    const fleets = state.fleets[coord] || {};
    const fleetOwner = Object.keys(fleets).map(Number).find(owner => owner !== attacker && fleetCount(fleets[owner]));
    if (fleetOwner !== undefined) return fleetOwner;
    const planet = state.planets[coord];
    return planet?.upgrade==='starbase' && planet.owner!==null && planet.owner!==attacker ? planet.owner : null;
  }

  function aliveCombatPieces(pieces) {
    return pieces.filter(piece => piece.damage < piece.hull);
  }

  // Rules #volley: the Destroyers, and the Shipyard, that carry out a side's card.
  function combatPower(pieces) {
    return aliveCombatPieces(pieces).reduce((sum,piece) => sum + (piece.power || 0),0);
  }

  function useReaction(playerId, reaction, pieces = null) {
    const player = state.players[playerId];
    const index = player.hand.findIndex(card => {
      const definition = ALL_CARDS[card.key];
      return definition.reaction === reaction && (!definition.requiresFleet || pieces?.some(p=>p.type==='fleet' && p.damage<p.hull));
    });
    if (index < 0) return null;
    const card = removeHandCard(player,player.hand[index].id);
    return ALL_CARDS[card.key];
  }

  // Rules #volley: what one side's card does against the other's. `guns` are the Destroyers and
  // Shipyard each side starts the volley with; `left(side,hits)` says how many of a side's still
  // stand after that many hits. `silent[side]`: no hits reach that side this volley.
  function volleyHits(cards, guns, left, silent = [false,false]) {
    const enemy=side=>1-side,out=[null,null];
    const strike=(side,firing)=>{
      const card=cards[side],other=cards[enemy(side)],bypass=!!card.pierce||!!card.only&&other===MILITARY_CARDS[card.only];
      const hits=!card.only||other===MILITARY_CARDS[card.only]?firing*card.attack:0,shields=guns[enemy(side)]*other.shield;
      const through=Math.max(0,hits-(bypass?0:shields)),stopped=silent[enemy(side)]?through:0;
      out[side]={count:guns[side],firing,hits,shields,pierce:bypass,first:!!card.first,damage:through-stopped,...(stopped?{preventedByRelic:stopped}:{})};
    };
    const fast=[0,1].filter(side=>cards[side].first);
    if(fast.length===1) {
      const [side]=fast;
      strike(side,guns[side]);
      strike(enemy(side),out[side].damage?left(enemy(side),out[side].damage):guns[enemy(side)]);
    } else for(const side of [0,1])strike(side,guns[side]);
    return out;
  }

  function applyCombatHits(pieces, hits) {
    const order = { fleet:0, settler:1, explorer:2, starbase:3 };
    const destroyed = [];
    for (let i=0;i<hits;i+=1) {
      const alive = aliveCombatPieces(pieces).sort((a,b) => order[a.type]-order[b.type] || (a.hull-a.damage)-(b.hull-b.damage));
      if (!alive.length) break;
      alive[0].damage += 1;
      if (alive[0].damage >= alive[0].hull) destroyed.push(alive[0]);
    }
    return destroyed;
  }

  function syncCombatPieces(playerId, coord, pieces) {
    const fleet = ensureFleet(coord,playerId);
    for (const type of Object.keys(SHIP_STATS)) fleet[type] = pieces.filter(p=>p.type===type && p.damage<p.hull).length;
    if (!fleetCount(fleet)) {
      delete state.fleets[coord][playerId];
      if (!Object.keys(state.fleets[coord]).length) delete state.fleets[coord];
    }
    const planet = state.planets[coord];
    if (planet && planet.owner === playerId && planet.upgrade === 'starbase' && pieces.some(p=>p.type==='starbase') && !pieces.some(p => p.type === 'starbase' && p.damage < p.hull)) {
      planet.upgrade = null;
      delete planet.improved;
      planet.owner = null; // #destroyed-shipyards: ordinary claim/build rules apply again.
    }
  }

  function findRetreat(coord, playerId, preferred = null) {
    const survivors=getFleet(coord,playerId);
    const legal=key=>adjacentKeys(coord).includes(key) && !hostileAt(key,playerId) && canJoinFleet(key,playerId,survivors);
    if (preferred && legal(preferred)) return preferred;
    return adjacentKeys(coord).find(legal) || null;
  }

  function retreatFleet(coord, destination, playerId) {
    const fleet = getFleet(coord,playerId);
    if (!fleet || !destination || !adjacentKeys(coord).includes(destination) || hostileAt(destination,playerId) || !canJoinFleet(destination,playerId,fleet)) return false;
    const target = ensureFleet(destination,playerId);
    Object.keys(SHIP_STATS).forEach(type => { target[type] += fleet[type]; });
    delete state.fleets[coord][playerId];
    if (!Object.keys(state.fleets[coord]).length) delete state.fleets[coord];
    revealClusterAt(destination,playerId);
    return true;
  }

  function combatActor() {
    const battle=state.pendingCombat;
    if (!battle) return null;
    if(battle.taking)return battle[`${battle.taking}Id`];
    if(battle.stage==='opening'||battle.stage==='aftermath'){const field=battle.stage==='opening'?'relicDone':'aftermathDone';const side=['attacker','defender'].find(side=>!battle[field]?.[side]);return side?battle[`${side}Id`]:null;}
    for (const side of ['attacker','defender']) {
      if (battle.stage==='escape' ? !battle.escapeDone[side] : battle.commitments[side]===null) return battle[`${side}Id`];
    }
    return null;
  }

  function combatSide(seat) {
    const battle=state.pendingCombat;
    return battle && (seat===battle.attackerId?'attacker':seat===battle.defenderId?'defender':null);
  }

  // The only combat information supplied to policies and live observations. A pending opponent
  // commitment is never copied into this view, nor the cards an opponent drew (rules #military-deck),
  // unless Eclipse Regalia showed them. `pile` is public: the cards each side drew its four from.
  function combatView(seat) {
    const battle=state.pendingCombat;
    if (!battle) return null;
    const own=combatSide(seat);
    return clone({coord:battle.coord,origin:battle.origin,stage:battle.stage,taking:battle.taking||null,crown:battle.crown||null,volley:battle.volley+1,actor:combatActor(),side:own,
      attackerId:battle.attackerId,defenderId:battle.defenderId,tag:battle.options.tag || null,
      sides:Object.fromEntries(['attacker','defender'].map(side=>[side,{
        playerId:battle[`${side}Id`],pieces:battle[`${side}Pieces`],used:battle.used[side],pile:battle.pile[side],taken:battle.taken[side],
        ...(side===own||own&&battle.seen[own]?{available:battle.hands[side]}:{}),remaining:Object.values(battle.hands[side]).reduce((sum,n)=>sum+n,0),committed:battle.commitments[side]!==null,
        escapeDone:battle.escapeDone[side],...(side===own?{hand:battle.hands[side],choice:battle.commitments[side]}:{})
      }])),summary:battle.summary,volleys:battle.volleys});
  }

  function combatEscapeActions(seat,side) {
    const battle=state.pendingCombat,actions=[];
    const explorers=aliveCombatPieces(battle[`${side}Pieces`]).filter(p=>p.type==='explorer').length;
    for (const destination of adjacentKeys(battle.coord)) {
      if (hostileAt(destination,seat)) continue;
      const max=Math.min(explorers,state.players[seat].resources.energy);
      for (let amount=1;amount<=max;amount++) actions.push({type:'combat_escape',destination,amount});
    }
    return actions;
  }

  // #explorer-escape: a side with no paid escape has no decision to make.
  // Advance in the authority, before either a local UI or a shared observer sees it.
  function advanceCombatEscapes() {
    const battle=state.pendingCombat;
    if(battle?.stage!=='escape')return;
    for(const side of ['attacker','defender']) {
      if(!battle.escapeDone[side]&&!combatEscapeActions(battle[`${side}Id`],side).length)battle.escapeDone[side]=true;
      if(!battle.escapeDone[side])break;
    }
    if(!battle.escapeDone.attacker||!battle.escapeDone.defender)return;
    battle.stage='tactic';
    // With no Destroyer or Shipyard on either side nothing can be hit: the battle is over.
    if(!combatPower(battle.attackerPieces)&&!combatPower(battle.defenderPieces))finishCombat();
  }

  function combatActions(seat) {
    const battle=state.pendingCombat, side=combatSide(seat);
    if (!battle || !side) return [];
    if (battle.taking) return battle.taking===side?Object.keys(MILITARY_CARDS).filter(key=>battle.hands[side==='attacker'?'defender':'attacker'][key]>0).map(tactic=>({type:'combat_take',tactic})):[];
    if (battle.stage==='tactic' ? battle.commitments[side]!==null : combatActor()!==seat) return [];
    if(battle.stage==='opening'||battle.stage==='aftermath')return [...battleRelicActions(seat),{type:'combat_continue'}];
    if (battle.stage==='tactic') return [...battleRelicActions(seat),...Object.keys(MILITARY_CARDS).filter(key=>battle.hands[side][key]>0).map(tactic=>({type:'combat_tactic',tactic}))];
    return [{type:'combat_stay'},...combatEscapeActions(seat,side)];
  }

  function finishMoveOrder() {
    const pending=state.pendingMove;
    if (!pending || state.pendingCombat) return;
    state.pendingMove=null;
    completeAction(pending.playerId,pending.message,true);
  }

  function finishCombat() {
    const b=state.pendingCombat;
    if (!b) return;
    if(b.resolved){advanceBattleRelics();return;}
    const {attackerId,defenderId,coord,origin}=b;
    discardBattleCards(b);
    syncCombatPieces(attackerId,coord,b.attackerPieces);
    syncCombatPieces(defenderId,coord,b.defenderPieces);
    let outcome;
    const attackers=fleetCount(getFleet(coord,attackerId));
    const defenders=aliveCombatPieces(b.defenderPieces).length;
    if (!attackers) outcome=attackerId===ME&&!headless?'You have no attacking ships left on the hex.':`${state.players[attackerId].name} has no attacking ships left on the hex.`;
    else if (!defenders) {
      outcome=`${state.players[attackerId].name} won the battle.`;
    } else {
      const retreat=findRetreat(coord,attackerId,origin);
      if (retreatFleet(coord,retreat,attackerId)) outcome=`${state.players[attackerId].name} retreated to ${nameForCoord(retreat)}.`;
      else {
        b.destroyedCount+=attackers;
        b.attackerPieces.forEach(piece=>{piece.damage=piece.hull;});
        syncCombatPieces(attackerId,coord,b.attackerPieces);
        outcome=`${attackerId===ME&&!headless?'You could not retreat, and your':`${state.players[attackerId].name} could not retreat, and its`} ${attackers} surviving ship${attackers===1?' was':'s were'} destroyed.`;
      }
    }
    let prestigeWinner=null;
    const survivingAttackers=aliveCombatPieces(b.attackerPieces).length;
    const survivingDefenders=aliveCombatPieces(b.defenderPieces).length;
    const winnerSide=survivingAttackers && !survivingDefenders ? 'attacker' : survivingDefenders && !survivingAttackers ? 'defender' : null;
    if (winnerSide) {
      const loserSide=winnerSide==='attacker'?'defender':'attacker';
      const enemyUnits=b[`${loserSide}Pieces`].filter(piece=>SHIP_STATS[piece.type]);
      // Archaeologists that paid to escape have left the battle and do not count (rules #decisive-victory).
      if ((b.crowned?.[winnerSide] || enemyUnits.some(piece=>piece.type==='fleet')) && enemyUnits.every(piece=>piece.damage>=piece.hull)) {
        prestigeWinner=b[`${winnerSide}Id`];
        const player=state.players[prestigeWinner];
        player.combatVictories=(player.combatVictories||0)+1;
        b.summary.push(`${player.name} gained ${COMBAT_VICTORY_PRESTIGE} Prestige for defeating every opposing unit in the battle.`);
      } else b.summary.push('No Prestige: no enemy Destroyer took part.');
    } else b.summary.push(`No Prestige: ${survivingAttackers?'both sides had survivors':'both sides were wiped out'}.`);
    // Military-deck cards with after-battle effects (Boarding Marines, Victory Doctrine).
    for (const side of ['attacker','defender']) {
      const player=state.players[b[`${side}Id`]];
      for (const key of b.played?.[side]||b.used[side]) {
        const tactic=MILITARY_CARDS[key];
        if (tactic.loot) { addResources(player,tactic.loot); b.summary.push(`${player.name} gained ${RESOURCES.filter(r=>tactic.loot[r]).map(r=>`${tactic.loot[r]} ${RESOURCE_NAMES[r]}`).join(' and ')} from ${tactic.name}.`); }
        if (tactic.victoryPrestige && prestigeWinner===b[`${side}Id`]) { awardCardPrestige(b[`${side}Id`],key,tactic.victoryPrestige); b.summary.push(`${player.name} gained ${tactic.victoryPrestige} more Prestige from ${tactic.name}.`); }
      }
    }
    if (b.destroyedCount) for (const id of [attackerId,defenderId]) {
      const salvage=useReaction(id,'salvage');
      if (salvage) addResources(state.players[id],{matter:Math.min(salvage.salvageCap||3,b.destroyedCount),data:salvage.bonusData||0});
    }
    b.resolved=true;b.outcome=outcome;b.prestigeWinner=prestigeWinner;b.stage='aftermath';b.aftermathDone={attacker:false,defender:false};
    advanceBattleRelics();
    if(state.pendingCombat){render();saveGame();scheduleCombatAi();}
  }

  function finalizeCombat() {
    const b=state.pendingCombat;if(!b)return;
    const {attackerId,defenderId,coord,outcome,prestigeWinner}=b;
    // Each side's units at the end, by type, with those destroyed, for the battle report.
    const forces=Object.fromEntries(['attacker','defender'].map(side=>{
      const units={};
      for(const piece of b[`${side}Pieces`]) {
        units[piece.type]||={total:0,lost:0};units[piece.type].total++;
        if(piece.damage>=piece.hull)units[piece.type].lost++;
      }
      return [side,{units,escaped:b.escapedUnits?.[side]||0,...(b.crowned?.[side==='attacker'?'defender':'attacker']?{taken:1}:{})}];
    }));
    state.lastCombat={attackerId,defenderId,coord,summary:b.summary,volleys:b.volleys,outcome,prestigeWinner,forces,system:'battle-deck'};
    if(state.parallelTurns) {
      state.parallelLastCombat??={};
      for(const seat of [attackerId,defenderId])state.parallelLastCombat[seat]=state.lastCombat;
    }
    state.pendingCombat=null;
    if (!headless && (attackerId===ME || defenderId===ME)) state.pendingCombatReport=state.lastCombat;
    logEvent(`${state.players[attackerId].name} attacked ${state.players[defenderId].name} at ${nameForCoord(coord)}. ${outcome}`);
    if (prestigeWinner!==null) logEvent(`${state.players[prestigeWinner].name} gained ${COMBAT_VICTORY_PRESTIGE} Prestige for a decisive combat victory.`);
    if (!headless && $('#combat-dialog').open) $('#combat-dialog').close();
    finishMoveOrder();
    if(state.pendingBuildOrder){const pending=state.pendingBuildOrder;state.pendingBuildOrder=null;if(!pending.second)completeAction(pending.playerId,pending.message);else state.turnStage=pending.playerId===ME?'construct-again':'ai';}
    render();saveGame();
    // Resume an optional second build after a rival-versus-rival commissioning battle.
    // Human battles resume after the report; headless callers drive their own decisions.
    if(!headless && state.pendingConstruct && state.activePlayer!==ME && !state.pendingCombatReport) scheduleAiTurn('operations',runAiOperation,650);
  }

  function resolveCombatVolley() {
    const b=state.pendingCombat, sides=['attacker','defender'];
    b.played ||= {attacker:[...b.used.attacker],defender:[...b.used.defender]};
    const keys=sides.map(side=>b.commitments[side]),pieces=sides.map(side=>b[`${side}Pieces`]);
    keys.forEach((key,i)=>{const side=sides[i];b.hands[side][key]--;b.used[side].push(key);b.played[side].push(key);});
    const hits=volleyHits(keys.map(key=>MILITARY_CARDS[key]),pieces.map(combatPower),(i,n)=>{
      const after=pieces[i].map(piece=>({...piece}));applyCombatHits(after,n);return combatPower(after);
    },sides.map(side=>!!b.silent?.[side]));
    const results=Object.fromEntries(sides.map((side,i)=>[side,{tactic:keys[i],...hits[i]}]));
    b.silent={};
    b.destroyedCount+=applyCombatHits(b.attackerPieces,results.defender.damage).length+applyCombatHits(b.defenderPieces,results.attacker.damage).length;
    const number=b.volley+1;
    b.volleys.push({number,...results});
    b.summary.push(`Volley ${number}: ${sides.map(side=>{const r=results[side],enemy=results[side==='attacker'?'defender':'attacker'];return `${state.players[b[`${side}Id`]].name} revealed ${MILITARY_CARDS[r.tactic].name}: ${r.firing<r.count?`${r.firing} of ${r.count} left to fire, `:''}${r.hits} ${r.hits===1?'hit':'hits'}${r.first&&!enemy.first?' first':''} − ${r.pierce?'0':r.shields} blocked = ${Math.max(0,r.hits-(r.pierce?0:r.shields))-(r.preventedByRelic||0)} damage${r.preventedByRelic?` (${r.preventedByRelic} prevented by The Silent Hour)`: ''}`;}).join('; ')}.`);
    b.volley++;
    syncCombatPieces(b.attackerId,b.coord,b.attackerPieces);syncCombatPieces(b.defenderId,b.coord,b.defenderPieces);
    appendHistory(b.summary[b.summary.length-1],{kind:'combat-volley',coordinate:b.coord,volley:number,results:clone(results)});
    if (!aliveCombatPieces(b.attackerPieces).length || !aliveCombatPieces(b.defenderPieces).length || !combatPower(b.attackerPieces)&&!combatPower(b.defenderPieces) || b.volley>=BATTLE_VOLLEYS) {finishCombat();return;}
    if (b.options.tag!=='overdrive' && combatPower(b.attackerPieces)<combatPower(b.defenderPieces)*.55 && useReaction(b.attackerId,'jump')) {
      b.destroyedCount+=applyCombatHits(b.attackerPieces,1).length;
      b.summary.push(`${state.players[b.attackerId].name} made an Emergency Jump and suffered one extra hit.`);
      finishCombat();return;
    }
    b.commitments={attacker:null,defender:null};
  }

  function applyCombatAction(seat,action) {
    if (!tutorialAllows(seat, 'tactic')) return false;
    const match=combatActions(seat).find(legal=>sameRelicCommand(legal,action));
    if (!match) return false;
    const b=state.pendingCombat, side=combatSide(seat);
    if(action.type==='combat_take'){takeBattleCard(seat,action.tactic);render();saveGame();scheduleCombatAi();return true;}
    if(action.type==='combat_relic'){useBattleRelic(seat,action);render();saveGame();scheduleCombatAi();return true;}
    if(action.type==='combat_continue'){b[b.stage==='opening'?'relicDone':'aftermathDone'][side]=true;advanceBattleRelics();render();saveGame();scheduleCombatAi();return true;}
    appendHistory(`${state.players[seat].name} chose ${action.type==='combat_tactic'?MILITARY_CARDS[action.tactic].name:action.type==='combat_escape'?'Archaeologist escape':'to stay for combat'}.`,{kind:'combat-choice',actor:seat,action:clone(action),coordinate:b.coord,volley:b.volley+1});
    if (action.type==='combat_tactic') {
      b.commitments[side]=action.tactic;
      if (b.commitments.attacker!==null && b.commitments.defender!==null) resolveCombatVolley();
    } else {
      if (action.type==='combat_escape') {
        state.players[seat].resources.energy-=action.amount;
        if (b.escapedUnits) b.escapedUnits[side]+=action.amount;
        let count=action.amount;
        b[`${side}Pieces`]=b[`${side}Pieces`].filter(piece=>!(piece.type==='explorer' && count-->0));
        const destination=ensureFleet(action.destination,seat);destination.explorer+=action.amount;
        syncCombatPieces(seat,b.coord,b[`${side}Pieces`]);revealClusterAt(action.destination,seat);
        b.summary.push(`${state.players[seat].name} paid ${action.amount} Energy to escape with ${action.amount} Archaeologist${action.amount===1?'':'s'} to ${nameForCoord(action.destination)}.`);
      }
      b.escapeDone[side]=true;
      if (!aliveCombatPieces(b.attackerPieces).length || !aliveCombatPieces(b.defenderPieces).length) finishCombat();
      else advanceCombatEscapes();
    }
    render();saveGame();scheduleCombatAi();
    return true;
  }

  // How much owning one copy of a card adds to the chance of winning, in points, averaged over every
  // fight of 1 to 5 Destroyers a side against the six basic cards (from the combat study).
  const AI_CARD_GAIN = { railBattery:5.4, torpedoSpread:7.5, deflectorGrid:7.8, flakScreen:9.8, hardlightBulwark:13, phaseLance:18.1, novaBarrage:20.8, aegisLattice:21.1, victoryDoctrine:5.4 };
  // One side of a battle as the hits it can take, in the order it takes them (applyCombatHits).
  function battleLine(pieces) {
    const alive=aliveCombatPieces(pieces),health=type=>alive.filter(p=>p.type===type).reduce((n,p)=>n+p.hull-p.damage,0);
    const fleet=health('fleet'),yard=health('starbase'),total=fleet+health('settler')+health('explorer')+yard;
    return {total,ships:alive.some(p=>p.type==='fleet'),guns:hits=>Math.ceil(Math.max(0,fleet-hits)/SHIP_STATS.fleet.hull)+(yard&&hits<total?1:0)};
  }
  // A small matrix game solved by fictitious play: the row player's mix and the value to it.
  function solveMatrix(rows, rounds = 120) {
    const m=rows.length,n=rows[0].length,rowPay=Array(m).fill(0),colPay=Array(n).fill(0),rowMix=Array(m).fill(0),colMix=Array(n).fill(0);
    if(m===1&&n===1)return {row:[1],col:[1],value:rows[0][0]};
    let i=0,j=0,total=0;
    for(let t=1;t<=rounds;t++) {
      // Later rounds count more, which settles much sooner than an even average.
      rowMix[i]+=t;colMix[j]+=t;total+=t;
      for(let x=0;x<m;x++)rowPay[x]+=t*rows[x][j];
      for(let y=0;y<n;y++)colPay[y]+=t*rows[i][y];
      i=rowPay.indexOf(Math.max(...rowPay));j=colPay.indexOf(Math.min(...colPay));
    }
    const row=rowMix.map(x=>x/total),col=colMix.map(x=>x/total);
    return {row,col,value:row.reduce((sum,p,x)=>sum+p*rows[x].reduce((v,pay,y)=>v+pay*col[y],0),0)};
  }
  // The best mix of cards for `lines[0]` when `hands[0]` faces `hands[1]`. `bonus` is what winning with Victory Doctrine is worth to line 0. The result has
  // the chance that one side alone is destroyed: `win` for line 1, `loss` for line 0.
  function solveBattle(lines, hands, volleys, bonus = 0) {
    const memo=new Map();
    const end=(a,b,won)=>{
      const win=b>=lines[1].total,loss=a>=lines[0].total;
      return {value:win&&!loss?1+won:loss&&!win?-1:.4*(b/lines[1].total-a/lines[0].total),win:+(win&&!loss),loss:+(loss&&!win)};
    };
    const play=(a,b,mine,theirs,left,won)=>{
      const guns=[lines[0].guns(a),lines[1].guns(b)];
      if(!left||a>=lines[0].total||b>=lines[1].total||!guns[0]&&!guns[1])return end(a,b,won);
      const marker=`${a}|${b}|${mine.join()}|${theirs.join()}|${left}|${won}`;
      if(memo.has(marker))return memo.get(marker);
      const mineKeys=[...new Set(mine)],theirKeys=[...new Set(theirs)],without=(keys,key)=>{const next=[...keys];next.splice(next.indexOf(key),1);return next;};
      const cells=mineKeys.map(x=>theirKeys.map(y=>{
        const hits=volleyHits([MILITARY_CARDS[x],MILITARY_CARDS[y]],guns,(side,n)=>lines[side].guns((side?b:a)+n));
        return play(Math.min(lines[0].total,a+hits[1].damage),Math.min(lines[1].total,b+hits[0].damage),without(mine,x),without(theirs,y),left-1,won||(MILITARY_CARDS[x].victoryPrestige?bonus:0));
      }));
      const {row,col,value}=solveMatrix(cells.map(line=>line.map(cell=>cell.value)));
      const mean=field=>row.reduce((sum,p,x)=>sum+p*cells[x].reduce((v,cell,y)=>v+cell[field]*col[y],0),0);
      const result={value,win:mean('win'),loss:mean('loss'),keys:mineKeys,row,cells};
      memo.set(marker,result);return result;
    };
    return play(0,0,[...hands[0]].sort(),[...hands[1]].sort(),volleys,0);
  }

  // The best mix against a hidden hand: `games` hold one possible rival hand each, equally likely, and
  // the rival answers knowing its own.
  function mixAgainstHands(games, rounds = 240) {
    const keys=games[0].keys,mix=Array(keys.length).fill(0),rowPay=Array(keys.length).fill(0);
    const pays=games.map(game=>game.cells.map(line=>line.map(cell=>cell.value))),colPays=pays.map(pay=>Array(pay[0].length).fill(0));
    let i=0;
    for(let t=1;t<=rounds;t++) {
      mix[i]+=t;
      pays.forEach((pay,g)=>{
        const col=colPays[g];
        for(let y=0;y<col.length;y++)col[y]+=t*pay[i][y];
        const j=col.indexOf(Math.min(...col));
        for(let x=0;x<keys.length;x++)rowPay[x]+=t*pay[x][j];
      });
      i=rowPay.indexOf(Math.max(...rowPay));
    }
    const total=mix.reduce((n,p)=>n+p,0);
    return {keys,row:mix.map(p=>p/total)};
  }

  // This chooser accepts the same sanitized view as an external policy. It cannot consult a hidden
  // opponent commitment, the cards an opponent drew, a regular hand or draw order.
  function chooseCombatAction(view,actions) {
    if (!view || !actions.length) return null;
    const me=view.sides[view.side],enemy=view.sides[view.side==='attacker'?'defender':'attacker'];
    const spread=counts=>Object.entries(counts||{}).flatMap(([key,n])=>Array(Math.max(0,n)).fill(key));
    // What the enemy may still hold: its hand if you saw it, otherwise every card it could have drawn.
    const possible=()=>{
      if(enemy.available)return spread(enemy.available);
      const left={...enemy.pile};
      for(const key of new Set([...enemy.used,...Object.keys(enemy.taken||{})]))left[key]=(left[key]||0)+(enemy.taken?.[key]||0)-enemy.used.filter(k=>k===key).length;
      return spread(left);
    };
    const weight=t=>AI_CARD_GAIN[t]||4;
    const cards=actions.filter(a=>a.type==='combat_tactic'),bestCard=Math.max(0,...cards.map(x=>weight(x.tactic)));
    if(view.taking)return [...actions].sort((a,b)=>weight(b.tactic)-weight(a.tactic))[0];
    const relics=actions.filter(a=>a.type==='combat_relic');
    const worth=a=>a.ability==='crown'?30:a.ability==='horizon'||a.ability==='phoenix'?Object.entries(a.units).reduce((n,[type,count])=>n+count*(type==='fleet'?10:type==='settler'?5:3),0):a.ability==='eclipse'?15:a.ability==='silent'?combatPower(enemy.pieces)>0?20:0:a.ability==='warsong'?weight(a.tactic)-bestCard:0;
    const bestRelic=relics.sort((a,b)=>worth(b)-worth(a))[0];
    if(bestRelic&&worth(bestRelic)>0)return bestRelic;
    if(view.stage==='opening'||view.stage==='aftermath')return actions.find(a=>a.type==='combat_continue');
    const lines=[battleLine(me.pieces),battleLine(enemy.pieces)];
    if (view.stage==='escape') {
      const exits=actions.filter(a=>a.type==='combat_escape');
      if (exits.length && (lines[1].guns(0)*3>=lines[0].total || !lines[0].guns(0))) return exits.sort((a,b)=>b.amount-a.amount)[0];
      return actions.find(a=>a.type==='combat_stay');
    }
    // What Victory Doctrine adds to a win, which counts 1.
    const doctrine=aiPoints(MILITARY_CARDS.victoryDoctrine.victoryPrestige);
    const strategy=state.players[me.playerId]?.strategy,bonus=!lines[1].ships?0:strategy==='militaryFocused'||maxBotPlays(me.playerId)&&maxBot(me.playerId).doctrine?doctrine/4:doctrine/8;
    // Chance here comes from this side's own cards and the battle so far, which a rival cannot see,
    // and never from the game's shuffles.
    let hash=2166136261;
    for(const ch of JSON.stringify([state.round,state.operationsTurn?.serial,view.coord,view.origin,view.volley,view.side,me.available,state.players[me.playerId]?.hand?.map(c=>c.id)]))hash=Math.imul(hash^ch.charCodeAt(0),16777619)>>>0;
    const chance=()=>{hash=hash+0x6D2B79F5>>>0;let x=Math.imul(hash^hash>>>15,hash|1);x^=x+Math.imul(x^x>>>7,x|61);return ((x^x>>>14)>>>0)/4294967296;};
    const pool=possible(),volleys=BATTLE_VOLLEYS+1-view.volley,holding=Math.min(pool.length,enemy.remaining),deals=[];
    if(!holding)return cards[0];
    for(let n=pool.length===holding?1:8;n>0;n--) {
      const left=[...pool];
      deals.push(Array.from({length:holding},()=>left.splice(Math.floor(chance()*left.length),1)[0]));
    }
    const games=deals.map(hand=>solveBattle(lines,[spread(me.available),hand],volleys,bonus));
    if(!games[0].keys)return cards[0];
    const plan=mixAgainstHands(games);
    let roll=chance();
    // A sliver of a mix is noise from the solver.
    const mix=plan.row.map(p=>p<.04?0:p),sum=mix.reduce((n,p)=>n+p,0);
    for(let i=0;i<mix.length;i++) {
      roll-=mix[i]/sum;
      if(roll<0&&mix[i])return cards.find(a=>a.tactic===plan.keys[i])||cards[0];
    }
    return cards.find(a=>a.tactic===plan.keys[mix.indexOf(Math.max(...mix))])||cards[0];
  }

  function runAiCombat(seat) {
    if (seat===null || seat===ME) return;
    const action=chooseCombatAction(combatView(seat),combatActions(seat));
    if (action) applyCombatAction(seat,action);
  }

  function scheduleCombatAi() {
    if (headless || !state.pendingCombat) return;
    clearTimeout(aiTimer);
    const battle=state.pendingCombat,stage=battle.stage,volley=battle.volley;
    const seat=stage==='tactic'
      ? [battle.attackerId,battle.defenderId].find(id=>id!==ME&&battle.commitments[combatSide(id)]===null) ?? null
      : combatActor();
    if (seat===ME || seat===null) return;
    aiTimer=setTimeout(()=>{
      aiTimer=null;
      if (options.paused?.()) {scheduleCombatAi();return;}
      if (state.pendingCombat!==battle || battle.stage!==stage || battle.volley!==volley) return;
      runAiCombat(seat);
    },600);
  }

  // A bought card joins the battle deck next round, or already next turn when Oracle of the Unmade
  // bought it (rules #military-deck).
  function gainMilitaryCard(player, card, nextTurn=false) {
    const turns=state.parallelTurns;
    player.military.push(!turns?card:nextTurn?{...card,availableRound:state.round,availableTurn:(turns.number||1)+1}:{...card,availableRound:state.round+1});
  }

  function militaryCardAvailable(card) {
    if(card.availableRound===undefined||card.availableRound<state.round)return true;
    return card.availableRound===state.round&&(card.availableTurn===undefined||(state.parallelTurns?.number||1)>=card.availableTurn);
  }
  // Oracle's card can fight this round, but like any other bought this round it cannot be trashed yet.
  function militaryBoughtThisRound(card) {
    return card.availableTurn!==undefined&&card.availableRound===state.round;
  }

  // The starting battle cards a faction still has: each copy has an id, and a trashed one is listed
  // in trashedBattleCards (rules #buy).
  function battleStarters(playerId, position = state) {
    const trashed=position.players[playerId]?.trashedBattleCards||[];
    return Object.entries(BASIC_BATTLE_DECK).flatMap(([key,count])=>Array.from({length:count},(_,i)=>({key,id:`battle-${key}-${i+1}`,starter:true}))).filter(card=>!trashed.includes(card.id));
  }
  // Rules #military-deck: cards bought or trashed change the battle deck when the next round begins.
  // Until then a trashed one, kept in leavingBattleCards, can still be drawn.
  function leavingBattleCards(playerId) {
    return (state.players[playerId].leavingBattleCards||[]).filter(card=>card.round===state.round);
  }
  function battleDeck(playerId) {
    return [...battleStarters(playerId),...(state.players[playerId].military||[]).filter(militaryCardAvailable),...leavingBattleCards(playerId)].map(card=>card.key);
  }
  // As a round begins, the trashed cards are gone. A copy still to be drawn goes first, so the
  // played pile never holds more copies than the deck.
  function settleBattleDecks() {
    for(const player of state.players) {
      delete player.leavingBattleCards;
      const left=countCards(battleDeck(player.id));
      if(player.battleDiscard)player.battleDiscard=player.battleDiscard.filter(key=>left[key]>0?(left[key]--,true):false);
    }
  }
  function countCards(keys) {
    const counts={};
    for(const key of keys)counts[key]=(counts[key]||0)+1;
    return counts;
  }
  // The cards left to draw: the battle deck without those played since the last shuffle.
  function battlePile(playerId) {
    const played=countCards(state.players[playerId].battleDiscard||[]);
    return battleDeck(playerId).filter(key=>played[key]>0?(played[key]--,false):true);
  }
  // Too few left to draw: everything is shuffled back in, before the draw.
  function drawBattleCards(playerId) {
    if(battlePile(playerId).length<BATTLE_DRAW)state.players[playerId].battleDiscard=[];
    const pile=battlePile(playerId);
    return {pile:countCards(pile),hand:countCards(shuffled(pile,`battle-deck:${playerId}`).slice(0,BATTLE_DRAW))};
  }
  // A played card goes to its owner's discard, also one Eclipse Regalia took: a side with copies of
  // its own played those first. A card War-Song returned and did not play again stays in the deck.
  function discardBattleCards(b) {
    for(const side of ['attacker','defender']) {
      const other=side==='attacker'?'defender':'attacker';
      for(const [key,played] of Object.entries(countCards(b.used[side]))) {
        const own=Math.min(played,(b.drawn[side][key]||0)+Math.min(0,b.taken[side][key]||0));
        const give=(to,n)=>{const player=state.players[b[`${to}Id`]];(player.battleDiscard||=[]).push(...Array(n).fill(key));};
        give(side,own);give(other,played-own);
      }
    }
  }

  function resolveCombat(attackerId, coord, origin, options = {}, defenderId = findDefender(coord,attackerId)) {
    if (defenderId === null || state.pendingCombat) return;
    const planet=state.planets[coord],attacker=drawBattleCards(attackerId),defender=drawBattleCards(defenderId);
    state.pendingCombat={attackerId,defenderId,coord,origin,options:clone(options),
      attackerPieces:combatPieces(attackerId,coord,false),
      defenderPieces:combatPieces(defenderId,coord,Boolean(planet && planet.owner===defenderId && planet.upgrade==='starbase')),
      pile:{attacker:attacker.pile,defender:defender.pile},drawn:{attacker:attacker.hand,defender:defender.hand},
      hands:{attacker:{...attacker.hand},defender:{...defender.hand}},taken:{attacker:{},defender:{}},seen:{attacker:false,defender:false},taking:null,
      used:{attacker:[],defender:[]},commitments:{attacker:null,defender:null},escapeDone:{attacker:false,defender:false},escapedUnits:{attacker:0,defender:0},
      stage:'opening',relicDone:{attacker:false,defender:false},volley:0,summary:[],volleys:[],destroyedCount:0};
    advanceBattleRelics();
    if (!state.pendingCombat)return;
    if (!state.pendingCombat.attackerPieces.length || !state.pendingCombat.defenderPieces.length) finishCombat();
    else {render();saveGame();scheduleCombatAi();}
  }

  function performMoveOrder(playerId,source,destination,card,options={}) {
    if(!operationAllowed(playerId,true))return false;
    if (state.pendingConstruct || state.pendingTerraform || state.pendingCombat || state.pendingMove || state.phase!=='operations' || state.activePlayer!==playerId || overflowPlayer()>=0 || !state.players[playerId].hand.some(c=>c.id===card?.id) || ALL_CARDS[card.key].order!=='move') return false;
    const moving=moveSelection(getFleet(source,playerId),options);
    if (!moving) return false;
    if (!tutorialAllows(playerId, 'move', { source, coord: destination, card, units: moving })) return false;
    const route=movementRoutes(source,playerId,movementRange(moving,card),avoidsHostile(options.tag,moving)).get(destination);
    if(!route)return false;
    state.pendingMove={playerId,source,destination,cardId:card.id,movementCost:route.cost,portalCrossings:route.portals,message:source===destination?`${state.players[playerId].name} spent Move to stay at ${nameForCoord(source)}${hostileAt(source,playerId)?' and fight again':''}.`:`${state.players[playerId].name} moved ${formatFleet(moving)} from ${nameForCoord(source)} to ${nameForCoord(destination)}${route.portals?' via the corner portal (2 movement to cross)':''}.`};
    removeHandCard(state.players[playerId],card.id);
    drawStarterBonus(playerId,card);
    executeMove(playerId,source,destination,{...options,units:moving});
    finishMoveOrder();
    return true;
  }

  // Life price and Settler use of a colonize order (rules #orders, #cards).
  function colonyTerms(tag, capture) {
    const def = CARD_BY_TAG[tag];
    if (tag === 'alienGenesis') return { biomass: 0, keepSettler: true, prestige: 0 };
    if (def) return { biomass: Math.min(def.colonyCost ?? COLONY_LIFE_COST, capture ? 1 : COLONY_LIFE_COST), keepSettler: !!def.keepSettler, prestige: def.colonyPrestige || 0 };
    return { biomass: capture ? 1 : COLONY_LIFE_COST, keepSettler: false, prestige: 0 };
  }

  // A capture's escort (rules #combat): at least one of your Destroyers on the enemy center.
  function captureFleetAt(coord, playerId) {
    return (getFleet(coord,playerId)?.fleet || 0) > 0;
  }

  // Whether your Settler and Destroyer here could capture this enemy Colony center.
  function canCaptureAt(coord, playerId) {
    const planet = state.planets[coord];
    return !!planet && isColonySite(coord) && canBeCaptured(planet.cluster) && planet.owner !== null && planet.owner !== playerId
      && !hostileAt(coord,playerId) && getFleet(coord,playerId)?.settler > 0 && captureFleetAt(coord,playerId);
  }

  function colonizePlanet(playerId, coord, options = {}, dryRun = false) {
    const player = state.players[playerId];
    const planet = state.planets[coord];
    const fleet = getFleet(coord,playerId);
    if (!planet || !fleet || fleet.settler < 1 || !isColonySite(coord)) return false;
    const capture = planet.owner !== null && planet.owner !== playerId && canBeCaptured(planet.cluster) && !hostileAt(coord,playerId);
    if (planet.owner !== null && !capture) return false;
    // Rules #combat: a capture also needs one of your Destroyers on the center; the Destroyer stays.
    if (capture && !captureFleetAt(coord,playerId)) return false;
    if (planet.owner === null && hasBuilding(planet)) return false;
    const terms = colonyTerms(options.tag, capture);
    const cost = { biomass: terms.biomass };
    if (!canAfford(player,cost)) return false;
    if (dryRun) return true;
    payCost(player,cost);
    if (!terms.keepSettler) fleet.settler -= 1;
    if (terms.prestige) { awardCardPrestige(playerId,Object.keys(ALL_CARDS).find(key=>ALL_CARDS[key]===CARD_BY_TAG[options.tag]),terms.prestige); logEvent(`${player.name} gained ${terms.prestige} permanent Prestige from ${CARD_BY_TAG[options.tag].name}.`); }
    if (!fleetCount(fleet)) {
      delete state.fleets[coord][playerId];
      if (!Object.keys(state.fleets[coord]).length) delete state.fleets[coord];
    }
    if (capture) {
      planet.owner = playerId;
      if (options.tag === 'alienGenesis') addResources(player,{matter:2});
      planet.hasColony = true;
      // Rules #upgrade-cards: a captured Colony loses its upgrade.
      delete planet.improved; delete planet.tradeResource;
      planet.upgrade = null;
      planet.upgradeLevel = 0;
      planet.conquest = true;
      logEvent(`${player.name} captured ${planet.name}.`);
    } else {
      planet.owner = playerId;
      planet.originalFounder = playerId;
      if (options.tag === 'alienGenesis') addResources(player,{matter:2});
      planet.hasColony = true;
      planet.conquest = false;
      if(state.parallelTurns)state.parallelTurns.foundedOwners[planet.cluster]=playerId;
      logEvent(`${player.name} colonized ${planet.name}.`);
    }
    return true;
  }

  function countPlacedShips(playerId,type) {
    return Object.values(state.fleets).reduce((sum,group)=>sum+(group[playerId]?.[type]||0),0);
  }

  // Rules #components: a faction has 8 Colony Ships and 5 Archaeologists. Destroyers have no
  // faction limit; only the five on one hex (canJoinFleet) applies to them.
  const SHIP_LIMITS = { settler:8, explorer:5 };
  function shipRoom(playerId,type) {
    return type in SHIP_LIMITS ? SHIP_LIMITS[type]-countPlacedShips(playerId,type) : Infinity;
  }

  function canPlaceShip(playerId,type) {
    return shipRoom(playerId,type) > 0;
  }

  // Rules #building: an Archaeologist is for sale only while the map still holds a relic. A seat's
  // own view hides the sites it has not located, so a shared table's server says whether any remain.
  function relicsRemain() {
    return network ? state.probeStatus !== 'none_remaining' : remainingRelicSites().length > 0;
  }

  function buildUpgrade(playerId, coord, type, discountMatter = 0, dryRun = false, discountResource = null, fullCost = false) {
    if (!STRUCTURES[type]) return false;
    const player = state.players[playerId];
    const planet = state.planets[coord];
    if (!planet || (planet.type==='moon' && type!=='starbase')) return false;
    if (!canBuildStructureAt(playerId,coord,type)) return false;
    const cost = discountedCost(STRUCTURES[type].cost,discountResource);
    if (!canAfford(player,cost,0,discountMatter)) return false;
    if (dryRun) return true;
    payCost(player,cost,0,discountMatter);
    if (planet.owner !== playerId) {
      planet.owner = playerId;
      planet.originalFounder = null;
      planet.conquest = false;
    }
    planet.hasColony = false;
    delete planet.improved; delete planet.tradeResource;
    planet.upgrade = type;
    planet.upgradeLevel = 1;
    if (type==='starbase' && !player.initialShipyardCoord) player.initialShipyardCoord=coord;
    // Rules #building: enemy ships on the hex attack a new Shipyard at once; it defends.
    if (type==='starbase' && hostileAt(coord,playerId)) resolveCombat(findDefender(coord,playerId),coord,coord,{},playerId);
    return true;
  }

  function remainingRelicSites() {
    return state.clusters.map(cluster=>({cluster,coord:relicCoordInCluster(cluster)}))
      .filter(site=>site.coord&&!state.planets[site.coord].relicClaimed);
  }

  function probeStatus(playerId) {
    const sites=remainingRelicSites();
    if (!sites.length) return 'none_remaining';
    return sites.some(site=>!relicKnown(site.cluster,playerId)) ? 'available' : 'all_discovered';
  }

  function probeUnavailableMessage(playerId = ME) {
    const status=network ? state.probeStatus : probeStatus(playerId);
    return status==='all_discovered' ? 'You have already discovered all remaining relics. Your card and action are kept.'
      : status==='none_remaining' ? 'No relics remain. Your card and action are kept.'
      : 'No new relic can be located right now. Your card and action are kept.';
  }

  function nearestProbeRelic(playerId, source) {
    return remainingRelicSites().filter(site=>!relicKnown(site.cluster,playerId))
      .sort((a,b)=>hexDistance(source,a.coord)-hexDistance(source,b.coord)||a.cluster.id-b.cluster.id)[0]||null;
  }

  let probePulse = null, probePulseTimer = null;
  function pulseProbeSite(coord) {
    clearTimeout(probePulseTimer);
    probePulse = coord;
    probePulseTimer = setTimeout(() => {
      probePulse = null;
      $('.hex.probe-reveal')?.classList.remove('probe-reveal');
    }, 2800);
  }

  function probeRelic(playerId, coord, cardId, dryRun = false) {
    if (!dryRun && !tutorialAllows(playerId, 'probe', { coord, card: state.players[playerId].hand.find(card => card.id === cardId) })) return false;
    const player=state.players[playerId];
    if (!player?.hand.some(c=>c.id===cardId&&c.key==='probe') || !boardHas(coord) || !getFleet(coord,playerId)?.explorer
      || player.passed || state.phase!=='operations' || state.activePlayer!==playerId || state.winner!==null || state.pendingCombat
      || state.pendingConstruct || state.pendingTerraform || state.pendingColonyBuild || state.pendingConsortium || overflowPlayer()>=0) return false;
    const site=nearestProbeRelic(playerId,coord);
    if (!site) { if(!dryRun&&!headless&&playerId===ME)toast(probeUnavailableMessage(playerId)); return false; }
    if (dryRun) return true;
    if(!site.cluster.scannedBy.includes(playerId))site.cluster.scannedBy.push(playerId);
    // 36.41 #orders: Probe keeps the combined card in play; only excavation trashes it.
    removeHandCard(player,cardId);
    if (!headless && playerId===ME) pulseProbeSite(site.coord);
    completeAction(playerId,`${player.name} used Probe from an Archaeologist to privately locate its closest undiscovered relic.`);
    if (!headless&&playerId===ME) toast(`Relic signal located at ${site.coord}.${probeStatus(playerId)==='all_discovered' ? ' You have now discovered all remaining relics.' : ''}`);
    return true;
  }

  function excavate(playerId, coord, cardId, relicId, dryRun = false) {
    if (!dryRun && !tutorialAllows(playerId, 'excavate', { coord, card: state.players[playerId].hand.find(card => card.id === cardId) })) return false;
    const player=state.players[playerId], planet=state.planets[coord];
    const card=player?.hand.find(item=>item.id===cardId && ['probe','excavate'].includes(item.key));
    const index=state.relicRow.findIndex(item=>item.id===relicId);
    if (!card || index<0 || state.phase!=='operations' || state.activePlayer!==playerId || state.winner!==null
      || state.pendingConstruct || state.pendingTerraform || state.pendingColonyBuild || state.pendingConsortium || overflowPlayer()>=0
      || !planet || planet.special!=='relic' || planet.relicClaimed || !relicKnown(state.clusters[planet.cluster],playerId) || !getFleet(coord,playerId)?.explorer) return false;
    const turns=state.parallelTurns;
    const reserved=turns?.rewards?.length??turns?.unawardedRelics??0;
    if(state.pendingCombat||turns&&reserved>=state.relicRow.length+state.relicDeck.length)return false;
    if (dryRun) return true;
    const fleet=getFleet(coord,playerId);
    fleet.explorer-=1;
    if (!fleetCount(fleet)) {
      delete state.fleets[coord][playerId];
      if (!Object.keys(state.fleets[coord]).length) delete state.fleets[coord];
    }
    const relic=state.relicRow[index];
    if(state.parallelTurns) {
      const rewards=state.parallelTurns.rewards;
      rewards.push({seat:playerId,pick:relicId,key:relic.key,number:rewards.length});
    } else {
      state.relicRow.splice(index,1);
      gainCard(player,relic);
      if (state.relicDeck.length) state.relicRow.splice(index,0,state.relicDeck.pop());
    }
    planet.special=null; planet.relicClaimed=true;
    if(!state.parallelTurns) fillRelicRow();
    player.relicsExcavated+=1;
    removeHandCard(player,cardId,'trash');
    completeAction(playerId,`${player.name} excavated a relic at ${planet.name}, ${state.parallelTurns?'submitted a relic pick':`chose ${ALL_CARDS[relic.key].name} for discard`}, and gained ${EXCAVATED_RELIC_PRESTIGE} Prestige.`);
    return true;
  }

  function contextExcavate(coord, relicId) {
    if (state.pendingCombat) return;
    if (state.actionMode!=='excavate') return;
    if (!excavate(ME,coord,state.actionCardId,relicId)) toast('Excavation needs your Archaeologist on a located relic and an available relic card.');
  }

  function buildShip(playerId, coord, type, discountEnergy = 0, dryRun = false, discountResource = null) {
    const player = state.players[playerId];
    const planet = state.planets[coord];
    const fleet = getFleet(coord,playerId);
    if (!planet || planet.owner !== playerId) return false;
    if (type === 'explorer' ? !canLaunchExplorer(playerId,coord) || !relicsRemain() : planet.upgrade !== 'starbase') return false;
    if (!canPlaceShip(playerId,type) || !canJoinFleet(coord,playerId,{[type]:1}) || !canAfford(player,constructionCost(playerId,coord,type,discountResource),0,0,discountEnergy)) return false;
    if (dryRun) return true;
    payCost(player,constructionCost(playerId,coord,type,discountResource),0,0,discountEnergy);
    ensureFleet(coord,playerId)[type] += 1;
    // 36.41: an Archaeologist brings one combined Probe / Excavate card.
    const bundled=type==='settler'?['colonize']:type==='explorer'?['probe']:[];
    for (const key of bundled) gainCard(player,makeCard(key));
    if (hostileAt(coord,playerId)) resolveCombat(playerId,coord,coord);
    if (bundled.length) logEvent(`${player.name} commissioned ${SHIP_STATS[type].name} and gained ${bundled.map(key=>BASIC_CARDS[key].name).join(' and ')} in discard.`);
    return true;
  }

  // Rules #shared-board: an action chosen in the Sector Scan closes it once the action goes through.
  // A shared table answers later, so the scan waits for `done` and stays open if it is refused.
  // `stay` says whether the scan still has something to offer once the action is done.
  let scanAction = null;
  function actFromScan(act, done, stay = () => false) {
    scanAction = { coord: state.selected, done, stay };
    const sent = act();
    if (sent === false) scanAction = null;
    closeDoneScan();
    return sent;
  }
  function closeDoneScan() {
    if (!scanAction) return;
    const scan = $('#sector-popover'), open = scan?.matches?.(':popover-open') && state.selected === scanAction.coord;
    if (open && !scanAction.done()) return;
    const stay = scanAction.stay();
    scanAction = null;
    if (open && !stay) scan.hidePopover();
    renderConstructAgain();
  }
  const cardPlayed = id => () => !state.players[ME].hand.some(card => card.id === id);

  // `directCard` builds straight from the Sector Scan, with no order started first.
  function contextBuild(kind, coord, directCard = null) {
    if (state.pendingCombat || !directCard&&state.actionMode!=='construct' || state.activePlayer!==ME)return;
    if(state.pendingConstruct) {if(!actFromScan(()=>finishConstruct(ME,coord,kind),()=>!state.pendingConstruct))toast('That second construction is not legal or affordable.');return;}
    const card=state.players[ME].hand.find(c=>c.id===(directCard||state.actionCardId));
    // Rules #construct-two-builds: after a ship the hex stays open for the second build.
    const another=()=>!!SHIP_STATS[kind]&&!!state.pendingConstruct&&!state.pendingCombat;
    if(!actFromScan(()=>performConstructOrder(ME,coord,kind,card),cardPlayed(card?.id),another))toast('That construction is not legal or affordable.');
  }
  function stopConstruct() { actFromScan(()=>finishConstruct(ME),()=>!state.pendingConstruct); }

  // Rules #construct-two-builds: with one more build left and no hex open, ask
  // once whether to use it. Yes, Escape or opening a hex answers it; No gives the build up.
  let constructAnswered = null;
  function renderConstructAgain() {
    const box=$('#construct-again');
    if(headless||!box?.showPopover)return;
    const mine=!replayMode&&!network?.initial?.watching&&state.winner===null
      &&state.pendingConstruct?.playerId===ME&&state.activePlayer===ME;
    const pending=mine?state.pendingConstruct:null;
    if(!pending)constructAnswered=null;
    // The scan may be about to close: closeDoneScan asks again once it knows.
    else if(!scanAction&&$('#sector-popover').matches(':popover-open'))constructAnswered=pending.cardId;
    const ask=pending&&!scanAction&&constructAnswered!==pending.cardId&&!state.pendingCombat&&!state.pendingCombatReport
      &&overflowPlayer()<0;
    const open=box.matches(':popover-open');
    if(!ask){if(open)box.hidePopover();return;}
    $('#construct-again-title').textContent=`Construct something else with ${pendingBuildName()}?`;
    if(!open)box.showPopover();
    positionConstructAgain();
    if(!open)$('#construct-again-yes').focus({preventScroll:true});
  }
  function answerConstructAgain() {
    constructAnswered=state.pendingConstruct?.cardId??null;
    renderConstructAgain();
  }
  // Centered on the board, but always whole on the screen.
  function positionConstructAgain() {
    const box=$('#construct-again');
    if(!box?.matches?.(':popover-open'))return;
    const hexes=$$('#galaxy-board .hex').map(tableRect).filter(r=>r.width), view=document.documentElement;
    if(!hexes.length)return;
    const middle=(low,high,size,limit)=>Math.max(size/2+8,Math.min(limit-size/2-8,(low+high)/2));
    box.style.left=`${middle(Math.min(...hexes.map(r=>r.left)),Math.max(...hexes.map(r=>r.right)),box.offsetWidth,view.clientWidth)}px`;
    box.style.top=`${middle(Math.min(...hexes.map(r=>r.top)),Math.max(...hexes.map(r=>r.bottom)),box.offsetHeight,view.clientHeight)}px`;
  }

  function contextColonize(coord) {
    if (state.pendingCombat) return;
    if (state.actionMode !== 'colonize' || state.activePlayer !== ME) return;
    const card=state.players[ME].hand.find(c=>c.id===state.actionCardId);
    if (!actFromScan(()=>applyColonizeOrder(ME,coord,card),cardPlayed(card?.id))) toast('You need an eligible Settler on the world’s center hex and the required resources.');
  }



  // `reserve` (rivals only) steers give-types away from funds kept for the next unit; it never blocks a plan.
  function bankPlanForCost(player, cost, reserve = {}) {
    const resources = {...player.resources}, plan = [];
    if (RESOURCES.some(r=>(cost[r]||0)>player.resourceLimits[r])) return null;
    const spare = type => resources[type] - (cost[type] || 0);
    for (const getType of RESOURCES) {
      while (resources[getType] < (cost[getType] || 0)) {
        const givers = [...RESOURCES].filter(type => type !== getType && spare(type) >= bankTradeRate(player.id,type));
        const keepsReserve = givers.filter(type => spare(type) - (reserve[type] || 0) >= bankTradeRate(player.id,type));
        const giveType = (keepsReserve.length ? keepsReserve : givers)
          .sort((a,b) => bankTradeRate(player.id,a)-bankTradeRate(player.id,b) || spare(b) - (reserve[b] || 0) - (spare(a) - (reserve[a] || 0)) || spare(b) - spare(a))[0];
        if (!giveType) return null;
        resources[giveType] -= bankTradeRate(player.id,giveType); resources[getType]++;
        plan.push({giveType,getType});
      }
    }
    return plan;
  }

  function aiCards(playerId) {
    const p=state.players[playerId];
    // Order inside an owned pile never participates in a policy decision.
    return [...p.hand,...p.deck,...p.discard,...p.inPlay];
  }

  function aiCompareCoords(a, b, playerId) {
    const [hq,hr]=parseCoord(aiHomeCluster(playerId)?.center||'-9,0');
    const orient=key=>{const [q,r]=parseCoord(key);return hq<0?[q,r]:hr<0?[r,q]:hq>0?[-q,-r]:[-r,-q];};
    const [aq,ar]=orient(a),[bq,br]=orient(b);return aq-bq||ar-br;
  }

  function aiOrderCount(playerId, order) {
    return aiCards(playerId).filter(c=>ALL_CARDS[c.key].order===order).length;
  }

  function aiRelicsRemain() {
    return state.relicRow.length>0;
  }

  // The bots' weights and paces were tuned for a game to 30. This turns Prestige into that scale, so
  // it keeps its worth beside resources, cards and ships whatever the numbers printed on the table.
  const aiPoints = prestige => prestige * 30 / DEFAULT_VICTORY_TARGET;
  // How far the leader still is from the target, on the same scale.
  function aiPointsLeft() {
    return aiPoints(victoryTarget()-Math.max(...state.players.map((_,id)=>calculatePrestige(id))));
  }
  // What a decisive victory adds to a hunt's score beyond the 1 point the hunts were tuned for.
  const AI_VICTORY_WORTH = (aiPoints(COMBAT_VICTORY_PRESTIGE)-1)*8;

  function aiInvestmentHorizon() {
    const left=aiPointsLeft(),leader=aiPoints(victoryTarget())-left;
    const pace=Math.max(2,(leader-3)/Math.max(1,state.round-1));
    return Math.max(0,Math.min(6,Math.ceil(left/pace)));
  }

  // Protect a concrete scoring/defense opportunity, rather than reserving a full
  // excavation payment indefinitely for an Archaeologist many turns from any known site.
  function aiNearbySettlement(playerId) {
    const p=state.players[playerId],orders=aiCards(playerId).filter(c=>ALL_CARDS[c.key].order==='colonize');
    if(!orders.length)return null;
    const cost={biomass:Math.min(...orders.map(c=>colonyTerms(ALL_CARDS[c.key].tag,false).biomass))};
    const cards=p.hand.filter(c=>ALL_CARDS[c.key].order==='move'),routes=new Map();
    for(const [source,groups] of Object.entries(state.fleets))if(groups[playerId]?.settler){
      const ships=fleetGroup(groups[playerId],'ships');
      for(const world of state.clusters.filter(freeWorld)){
        if(aiThreat(playerId,ships,world.center,source)>.3)continue;
        if(source===world.center)return cost;
        for(const card of cards){
          const range=movementRange(ships,card);
          if(travelDistance(source,world.center)>range)continue;
          const path=aiPath(source,world.center,playerId,ships,avoidsHostile(ALL_CARDS[card.key].tag,ships),range,routes);
          if(path&&pathMovementCost(source,path)<=range)return cost;
        }
      }
    }
    return null;
  }

  function aiImmediateProtection(playerId) {
    const p=state.players[playerId],keep={matter:0,energy:0,biomass:0,data:0};
    if(p.strategy==='militaryFocused') {
      Object.assign(keep,aiFocusedMilitaryBuildCost(playerId));
      if(findColonizeTarget(playerId)||FOCUSED_MILITARY_POLICY.reserveOpening&&!aiFocusedMilitaryWorlds(playerId).forward&&countPlacedShips(playerId,'settler'))keep.biomass=COLONY_LIFE_COST;
      return keep;
    }
    const colony=findColonizeTarget(playerId);
    if(colony&&aiCards(playerId).some(c=>ALL_CARDS[c.key].order==='colonize'))keep.biomass=state.planets[colony].owner===null?COLONY_LIFE_COST:1;
    const nearby=aiNearbySettlement(playerId);
    if(nearby)keep.biomass=Math.max(keep.biomass,nearby.biomass);
    if(aiColonyDefense(playerId).some(d=>d.needed>0))RESOURCES.forEach(r=>{keep[r]=Math.max(keep[r],SHIP_STATS.fleet.cost[r]||0);});
    if(!controlledPlanets(playerId).some(([,planet])=>planet.upgrade==='starbase')&&!(maxBotPlays(playerId)&&maxBotWantsDraw(playerId)))Object.assign(keep,STRUCTURES.starbase.cost);
    return keep;
  }

  function aiStorageProtection(playerId) {
    if(state.players[playerId].strategy==='militaryFocused')return aiImmediateProtection(playerId);
    if (!controlledPlanets(playerId).some(([,p])=>p.upgrade==='starbase')) return {...STRUCTURES.starbase.cost};
    const settlers=countPlacedShips(playerId,'settler'),explorers=countPlacedShips(playerId,'explorer');
    if (!settlers&&!explorers) return {...SHIP_STATS.settler.cost};
    return {matter:0,energy:0,biomass:settlers?COLONY_LIFE_COST:0,data:0};
  }

  function aiStorageBudget(playerId, extraGain = {}) {
    const left=aiPointsLeft();
    if (left<=0) return null;
    const cost=storageUpgradeCost(playerId),income=aiIncome(playerId),limits=resourceLimits(playerId);
    const production=RESOURCES.reduce((n,r)=>n+income[r],0);
    const pressure=RESOURCES.reduce((n,r)=>n+Math.max(0,state.players[playerId].resources[r]+income[r]+(extraGain[r]||0)-limits[r]),0);
    const horizon=Math.min(4,Math.max(1,Math.ceil(left/4)));
    const value=Math.min(STORAGE_UPGRADE.capacity,pressure)*horizon;
    if (value<=RESOURCES.reduce((n,r)=>n+cost[r],0)) return null;
    return {cost,protection:aiStorageProtection(playerId),production,pressure,horizon,value};
  }

  function aiReserves(playerId) {
    const yards=controlledPlanets(playerId).some(([,p])=>p.upgrade==='starbase');
    const base=state.players[playerId].strategy==='militaryFocused'?aiImmediateProtection(playerId):yards?{matter:2,energy:2,biomass:countPlacedShips(playerId,'settler')?COLONY_LIFE_COST:(SHIP_STATS.settler.cost.biomass||0),data:1}:{matter:6,energy:2,biomass:SHIP_STATS.settler.cost.biomass||0,data:1};
    // Save toward the target market card, up to current limits (31.36 Capacity Cards).
    const target=yards&&state.market?aiTargetCard(playerId):null;
    if (target) {
      const cost=ALL_CARDS[target.key].cost,limits=resourceLimits(playerId),needsRoom=RESOURCES.some(r=>(cost[r]||0)>limits[r]);
      const price=storageUpgradeCost(playerId).matter;
      RESOURCES.forEach(r=>{base[r]=Math.min(limits[r],Math.max(base[r]||0,cost[r]||0,needsRoom?price:0));});
    }
    const plan=aiStorageBudget(playerId);
    if (!plan) return Object.fromEntries(RESOURCES.map(r=>[r,Math.min(base[r]||0,resourceLimits(playerId)[r])]));
    const desired=Object.fromEntries(RESOURCES.map(r=>[r,plan.cost[r]+(plan.protection[r]||0)]));
    const reserve=Object.fromEntries(RESOURCES.map(r=>[r,Math.max(base[r],desired[r])]));
    if (RESOURCES.every(r=>reserve[r]<=resourceLimits(playerId)[r])) return reserve;
    if (RESOURCES.every(r=>desired[r]<=resourceLimits(playerId)[r])) return desired;
    return Object.fromEntries(RESOURCES.map(r=>[r,Math.min(base[r]||0,resourceLimits(playerId)[r])]));
  }

  function aiStorageAllocation(playerId, points, extraGain = {}, payment = {}) {
    const player=state.players[playerId],limits=resourceLimits(playerId),income=aiIncome(playerId),protection=aiStorageProtection(playerId);
    const allocation=Object.fromEntries(RESOURCES.map(r=>[r,0]));
    const nextPrice=storageUpgradeCost(playerId).matter;
    // #rival-prestige-engine: Economy's capacity goes first to the limits its target card's price needs.
    const aim=player.strategy==='economy'&&state.market?aiTargetCard(playerId):null,room=aim?purchaseCost(player,aim.key):{};
    for(let n=0;n<capacityPoints(playerId,points);n++) {
      const score=r=>{
        const limit=limits[r]+allocation[r],need=player.resources[r]-(payment[r]||0)+(extraGain[r]||0)+income[r]*2-limit;
        const nextPayment=Math.max(0,nextPrice+(protection[r]||0)-limit);
        return (nextPayment>0?100:0)+(room[r]>limit?200:0)+Math.min(1,Math.max(0,need))*10+income[r]/(limit+1)+1/(limit+1);
      };
      const resource=RESOURCES.filter(r=>limits[r]+allocation[r]<MAX_RESOURCE_LIMIT).sort((a,b)=>score(b)-score(a)||RESOURCES.indexOf(a)-RESOURCES.indexOf(b))[0];allocation[resource]++;
    }
    return allocation;
  }

  function aiOverflowAmounts(resources, limits) {
    return Object.fromEntries(RESOURCES.map(r=>[r,Math.max(0,resources[r]-limits[r])]));
  }

  function aiFundingPlan(player, exceptCardId, desiredCost) {
    const limits=resourceLimits(player.id);
    if (RESOURCES.some(r=>(desiredCost[r]||0)>limits[r])) return null;
    const held=maxBotHeldMoves(player.id),cards=player.hand.filter(c=>c.id!==exceptCardId&&canConvertCard(c)&&!held.includes(c.id)),gains=cards.map(conversionGain);
    const retention=cards.map(card=>{
      const def=ALL_CARDS[card.key],order=def.order;
      if (def.effect?.draw>=2) return 8;
      if (card.starter && starterLevel(card)===3) return 1;
      if (order==='colonize'&&findColonizeTarget(player.id))return 6;
      if (order==='excavate'||order==='probe')return 3;
      if (order==='move'&&cards.filter(c=>ALL_CARDS[c.key].order==='move').length===1)return 2;
      return 0;
    });
    let frontier=[{funds:{...player.resources},available:cards.map((_,i)=>i),steps:[],penalty:0}];
    const seen=new Set();
    const key=node=>RESOURCES.map(r=>node.funds[r]).join(',')+'|'+node.available.join(',');
    const rank=node=>RESOURCES.reduce((n,r)=>n+Math.max(0,(desiredCost[r]||0)-node.funds[r]),0)*20+node.penalty+node.steps.length*.1;
    for(let depth=0;depth<=cards.length+8 && frontier.length;depth++) {
      const next=[];
      for(const node of frontier) {
        if (canAfford({resources:node.funds},desiredCost)) return {steps:node.steps,cards:node.steps.filter(s=>s.type==='convert').map(s=>s.card),bank:node.steps.filter(s=>s.type==='bank')};
        for(const index of node.available) {
          const funds={...node.funds};RESOURCES.forEach(r=>funds[r]=Math.min(limits[r],funds[r]+(gains[index][r]||0)));
          if(RESOURCES.every(r=>funds[r]===node.funds[r]))continue;
          const candidate={funds,available:node.available.filter(i=>i!==index),steps:[...node.steps,{type:'convert',card:cards[index].id}],penalty:node.penalty+retention[index]};
          const marker=key(candidate);if(!seen.has(marker)){seen.add(marker);next.push(candidate);}
        }
        for(const giveType of RESOURCES) if(node.funds[giveType]>=bankTradeRate(player.id,giveType)) for(const getType of RESOURCES) {
          if(getType===giveType||node.funds[getType]>=(desiredCost[getType]||0)||node.funds[getType]>=limits[getType])continue;
          const funds={...node.funds,[giveType]:node.funds[giveType]-bankTradeRate(player.id,giveType),[getType]:node.funds[getType]+1};
          const candidate={funds,available:node.available,steps:[...node.steps,{type:'bank',giveType,getType}],penalty:node.penalty+bankTradeRate(player.id,giveType)/8};
          const marker=key(candidate);if(!seen.has(marker)){seen.add(marker);next.push(candidate);}
        }
      }
      frontier=next.sort((a,b)=>rank(a)-rank(b)).slice(0,48);
    }
    return null;
  }

  function aiIncome(playerId) {
    const income=Object.fromEntries(RESOURCES.map(r=>[r,0]));
    for (const [,planet] of controlledPlanets(playerId)) if (RESOURCES.includes(planet.type)) income[planet.type]+=ownerProductionAmount(planet);
    return income;
  }

  // The chance that one side alone is destroyed, from public pieces and the six basic cards a side.
  function aiBattleEstimate(attacking, defending, yard = false) {
    const key = JSON.stringify([attacking.settler||0,attacking.explorer||0,attacking.fleet||0,defending.settler||0,defending.explorer||0,defending.fleet||0,yard]);
    if (aiBattleCache.has(key)) return aiBattleCache.get(key);
    const pieces=group=>Object.keys(SHIP_STATS).flatMap(type=>Array.from({length:group[type]||0},()=>({type,power:SHIP_STATS[type].power,hull:SHIP_STATS[type].hull,damage:0})));
    const other=pieces(defending),deck=Object.entries(BASIC_BATTLE_DECK).flatMap(([card,count])=>Array(count).fill(card));
    if (yard) other.push({type:'starbase',power:SHIP_STATS.fleet.power,hull:SHIP_STATS.fleet.hull,damage:0});
    const {win,loss}=solveBattle([battleLine(pieces(attacking)),battleLine(other)],[deck,deck],BATTLE_VOLLEYS);
    const result={win,loss};aiBattleCache.set(key,result);return result;
  }
  // What a side's bought cards add to its chances, from the public battle decks.
  function aiDeckEdge(playerId, rival) {
    const gain=seat=>battleDeck(seat).reduce((n,key)=>n+(AI_CARD_GAIN[key]||0),0)/100;
    return Math.max(-.4,Math.min(.4,gain(playerId)-gain(rival)));
  }

  // The odds a rival takes on: about two Destroyers to one, or three to two.
  const AI_FIGHT = { win:.65, loss:.2 };
  function aiCanFight(playerId, moving, target) {
    const defender=findDefender(target,playerId);
    if (defender===null) return true;
    if (!moving.fleet) return false;
    const other=state.fleets[target]?.[defender]||{},p=state.planets[target];
    const yard=p?.owner===defender&&p.upgrade==='starbase';
    const estimate=aiBattleEstimate(moving,other,yard),edge=estimate.loss||estimate.win<.98?aiDeckEdge(playerId,defender):0;
    // A Settler needs an escort that reliably survives; avoid speculative attacks.
    const odds=maxBotPlays(playerId)&&maxBot(playerId).fight||AI_FIGHT;
    return estimate.win+edge>=odds.win && estimate.loss-edge/2<=odds.loss;
  }

  function aiThreat(playerId, moving, destination, source = null, range = 3) {
    const own={...moving},standing=destination===source?{}:state.fleets[destination]?.[playerId]||{};
    for (const type of Object.keys(SHIP_STATS)) own[type]=(own[type]||0)+(standing[type]||0);
    const p=state.planets[destination],yard=p?.owner===playerId&&p.upgrade==='starbase';
    let risk=0;
    for (const [at,groups] of Object.entries(state.fleets)) for (const [owner,enemy] of Object.entries(groups)) {
      if (+owner===playerId || !enemy.fleet) continue;
      // Move II is public card content, but an opponent's current hand is not.
      // An enemy Destroyer can leave its slower Settlers behind; the caller supplies a public-card range assumption.
      if (travelDistance(at,destination)>range) continue;
      const attacker=fleetGroup(enemy,'ships'),estimate=aiBattleEstimate(attacker,own,yard);
      risk=Math.max(risk,estimate.win);
    }
    return risk;
  }

  // Public approaches to Colony centers, rather than only enemies near a Shipyard.
  function aiColonyDefense(playerId) {
    const landing=maxBotPlays(playerId)?maxBot(playerId).landingReach:3;
    return colonyPlanets(playerId).filter(([,planet])=>canBeCaptured(planet.cluster)).map(([coord])=>{
      let attackers=0;
      for (const [at,groups] of Object.entries(state.fleets)) for (const [owner,enemy] of Object.entries(groups)) {
        if (+owner!==playerId && enemy.fleet && travelDistance(at,coord)<=(enemy.settler?landing:3)) attackers=Math.max(attackers,enemy.fleet);
      }
      const guards=state.fleets[coord]?.[playerId]?.fleet||0;
      return {coord,attackers,guards,needed:attackers?Math.max(0,attackers+1-guards):0};
    });
  }

  function aiPath(source,goal,playerId,moving,cannotAttack,maxStep=Infinity,routeCache=null) {
    // A route tree covers every destination for this exact group and movement rule.
    // The caller owns the cache for one unchanged decision, never across actions.
    const cacheKey=routeCache&&JSON.stringify([source,playerId,...Object.keys(SHIP_STATS).map(type=>moving[type]||0),Boolean(cannotAttack),maxStep]);
    let routes=routeCache?.get(cacheKey);
    if(!routes){
      const open=new Map();
      routes=travelSearch(source,coord=>movementEdges(coord,playerId).filter(edge=>edge.cost<=maxStep),Infinity,
        next=>{if(!open.has(next))open.set(next,!hostileAt(next,playerId)||!cannotAttack&&aiCanFight(playerId,moving,next));return open.get(next);});
      routeCache?.set(cacheKey,routes);
    }
    if(!routes.has(goal))return null;
    const path=[];for(let at=goal;at!==source;at=routes.get(at).previous)path.unshift(at);
    return path;
  }
  function pathMovementCost(source,path) {
    let cost=0,previous=source;
    for(const next of path){cost+=portalExit(previous)===next?PORTAL_MOVEMENT_COST:1;previous=next;}
    return cost;
  }

  function maxBotHeldMoves(playerId) {
    if(!maxBotPlays(playerId)||state.phase==='buy')return [];
    const count=maxBot(playerId).holdMoves;
    if(!count||!(countPlacedShips(playerId,'settler')||countPlacedShips(playerId,'explorer')||maxBotWar(playerId)&&countPlacedShips(playerId,'fleet')>=2))return [];
    return state.players[playerId].hand.filter(c=>ALL_CARDS[c.key].order==='move').sort((a,b)=>starterLevel(b)-starterLevel(a)).slice(0,count).map(c=>c.id);
  }
  function aiStockpile(playerId) {
    const p=state.players[playerId],held=maxBotHeldMoves(playerId);
    const before=new Set(p.hand.map(c=>c.id));
    for (const card of p.hand.filter(card=>conversionFits(playerId,card))) {
      let reserve=aiReserves(playerId);
      const gain=conversionGain(card),def=ALL_CARDS[card.key];
      if (def.reaction || def.buyEffect || held.includes(card.id)) continue;
      // #maxbot: a level I starter with no order left to play becomes a resource while its limit has room.
      if (maxBotPlays(playerId)&&maxBot(playerId).convertAll&&RESOURCES.some(r=>(gain[r]||0)>0&&p.resources[r]<resourceLimits(playerId)[r])) {convertCard(playerId,card.id);continue;}
      if (!RESOURCES.some(r=>(gain[r]||0)>0&&p.resources[r]<reserve[r])) continue;
      aiManageStorage(playerId,gain);reserve=aiReserves(playerId);
      convertCard(playerId,card.id);
      if (overflowPlayer()===playerId) discardOverflow(playerId,aiOverflowAmounts(p.resources,resourceLimits(playerId),reserve));
    }
    return p.hand.some(c=>!before.has(c.id));
  }

  // A concrete trade from held stock; production arriving next round cannot fund it.
  // Public/own information only. A goal is legal except for its payment; no state is changed.
  function aiTradeGoals(playerId) {
    const p=state.players[playerId],goals=[];
    if(!p||state.activePlayer!==playerId||state.winner!==null||state.pendingCombat||state.pendingCombatReport||state.pendingMove||state.pendingColonyBuild||state.pendingConsortium)return goals;
    if(state.phase==='operations'&&!p.passed&&!state.pendingConstruct){
      for(const [coord,planet] of Object.entries(state.planets)){
        const group=getFleet(coord,playerId);if(!group)continue;
        const capture=canCaptureAt(coord,playerId);
        if(group.settler&&(p.strategy!=='militaryFocused'||!aiFocusedMilitaryWorlds(playerId).forward&&!capture)&&(capture||isColonySite(coord)&&freeWorld(state.clusters[planet.cluster]))){
          for(const card of p.hand.filter(c=>ALL_CARDS[c.key].order==='colonize')){
            const terms=colonyTerms(ALL_CARDS[card.key].tag,capture);
            goals.push({kind:'colonize',coord,key:card.key,cost:{biomass:terms.biomass},priority:150+aiPoints(terms.prestige)*3});
          }
        }
      }
    }
    if(state.phase==='operations'&&!p.passed&&(state.pendingConstruct||aiConstructCard(p))){
      const investment=aiBuyInvestment(playerId),settlement=aiNearbySettlement(playerId);
      for(const build of chooseAiBuild(playerId,true).filter(b=>b.score>=28))goals.push({kind:'build',build:build.kind,coord:build.coord,cost:build.cost,keep:build.urgent?undefined:investment?.cost||settlement||undefined,priority:85+Math.min(85,build.score)*.3});
    }
    if(state.pendingConstruct)return goals;
    if(controlledPlanets(playerId).some(([,planet])=>planet.upgrade==='starbase')){
      const keep=aiImmediateProtection(playerId),savings=aiBuyInvestment(playerId);
      for(const card of marketOffers()){
        const value=aiBuyValue(playerId,card.key),def=ALL_CARDS[card.key];
        const protection=savings?.saving&&savings.key!==card.key?Object.fromEntries(RESOURCES.map(r=>[r,Math.max(keep[r]||0,savings.cost[r]||0)])):maxBotCloses(playerId,card.key)?{}:keep;
        goals.push({kind:'market',key:card.key,utility:value,cost:purchaseCost(p,card.key),keep:protection,priority:70+Math.min(60,value)*.25+aiPoints(def.gainPrestige||0)*4});
      }
      if(state.capacitySupply>0&&!aiUnplayedModules(playerId)&&aiInvestmentHorizon()>=3&&(aiStorageBudget(playerId)||(()=>{const target=aiTargetCard(playerId);return target&&RESOURCES.some(r=>(purchaseCost(p,target.key)[r]||0)>resourceLimits(playerId)[r]);})()))goals.push({kind:'capacity',cost:storageUpgradeCost(playerId),keep:savings?.saving?savings.cost:keep,priority:80});
    }
    return goals;
  }

  function aiGoalTradePlan(playerId) {
    const p=state.players[playerId],limits=resourceLimits(playerId),income=aiIncome(playerId),rates=Object.fromEntries(RESOURCES.map(r=>[r,bankTradeRate(playerId,r)]));
    const canEnable=p.hand.some(c=>canPlayExchange(playerId,c.id));
    let best=null;
    for(const goal of aiTradeGoals(playerId)){
      if(goal.kind==='market'&&goal.utility<18)continue;
      const budget=Object.fromEntries(RESOURCES.map(r=>[r,(goal.cost[r]||0)+((goal.cost[r]||0)>0?(goal.keep?.[r]||0):Math.min(goal.keep?.[r]||0,p.resources[r]))]));
      if(RESOURCES.some(r=>budget[r]>limits[r]))continue;
      for(const enable of [null,...(canEnable?exchangeResources(playerId):[])]){
        const funds={...p.resources},plan=[],trial={...rates,...(enable?{[enable]:2}:{})};let lost=0;
        for(const get of RESOURCES){
          while(funds[get]<budget[get]){
            const give=RESOURCES.filter(r=>r!==get&&funds[r]-budget[r]>=trial[r]).sort((a,b)=>trial[a]-trial[b]||Math.max(0,funds[b]+income[b]-limits[b])-Math.max(0,funds[a]+income[a]-limits[a])||funds[b]-budget[b]-(funds[a]-budget[a]))[0];
            if(!give)break;
            funds[give]-=trial[give];funds[get]++;lost+=trial[give]-1;plan.push({giveType:give,getType:get});
          }
        }
        if(RESOURCES.some(r=>funds[r]<budget[r])||enable&&!plan.some(t=>t.giveType===enable))continue;
        const score=goal.priority-lost*1.5-plan.length*2-(enable?3:0);
        if(!best||score>best.score)best={goal,score,enable,steps:plan};
      }
    }
    return best;
  }

  function aiExchangeResource(playerId) {
    return aiGoalTradePlan(playerId)?.enable||null;
  }
  function aiTryExchange(playerId) {
    const card=state.players[playerId].hand.find(c=>ALL_CARDS[c.key].effect?.bankRate),resource=card&&aiExchangeResource(playerId);
    return Boolean(resource&&resolveHumanSpecial(card,ALL_CARDS[card.key],playerId,resource));
  }

  // #maxbot: habits read from Max's own games (docs/rules/maxbot-from-max-games.md). A study may override them.
  const MAXBOT_POLICY = Object.freeze({drawSchedule:[2,6,11],firstDrawValue:25,laterDrawValue:-20,upgradeRound:6,moveFirst:true,convertAll:true,bankOverflow:true,
    repeatPrestige:true,repeatDelay:.2,closer:30,closerEarly:5,bank:0,settlers:1,lateRound:10,lateShare:.65,fleets:8,fleetScore:30,fleetFirst:false,raids:-40,doctrine:true,warehouse:80,lean:0,saveRounds:3,room:2,
    // What the variants change. cards: extra worth of a card, by its key or its group (maxBotCardGroups).
    cards:{},militaryFirst:false,opening:[],
    // Destroyers it keeps from guardRound on, before its late offensive.
    guard:0,guardRound:99,guardScore:30,
    settlerScore:0,settlerExtra:22,explorers:1,explorerScore:48,harvesters:0,harvesterTarget:8,
    // Added to the worth of Moves: a Settler going to a free world, captures, sieges ahead of a Settler, and relic sites. siegeFirst: Destroyers take an enemy
    // Colony's center before there is a Settler, one stays there, and the Settler for it scores siegeSettler.
    settleMove:0,capture:0,siege:0,siegeFirst:false,siegeSettler:62,captureAnyRound:99,relicMove:56,
    mapPlays:6,trimBattle:0,
    // improves: what an Upgrade goes to first. yardWorth: worth of upgrading a Shipyard. favor: extra score for Harvesters on a resource.
    improves:['colony','harvester','starbase'],yardWorth:3,favor:{},
    // raid: changes to how it hunts (FOCUSED_MILITARY_POLICY). fight: the odds it takes on.
    raid:{},fight:null,
    // holdMoves: Move cards it does not convert before its Moves are done, while it has a Settler, an Archaeologist or a late fleet to move.
    // saveFor: groups it saves for as it does for a card with permanent Prestige.
    // militaryFleet: Destroyers it has before it buys battle cards. idle: worth of each resource a card uses that its limits would lose.
    // trashSpent: trashes cards that did all their work when bought. shipUpgrades: upgrades Move only with a ship to move.
    // defense: worth of a Destroyer for a Colony in danger.
    // buyFloor: the least worth of a card it buys with what is left.
    // movesKept, constructsKept: it trashes plain Moves and Constructs down to these.
    // lanes: 1 takes an Action turn for an excavation or a relic it can use now, 2 also for any other card left in hand before it goes to Buy.
    lanes:0,defense:85,buyFloor:0,movesKept:6,constructsKept:2,
    saveFor:[],militaryFleet:0,idle:0,trashSpent:false,shipUpgrades:false,
    look:null,holdMoves:0,affinity:'Settlement',
    // warRound: the round its late offensive starts at the latest. groupMin: the smallest group that hunts. trimFrom: it trashes weak battle cards, three a turn, down to this many.
    // warSettler: worth of a Settler during the offensive. nearFoe: worth of building Destroyers at a Shipyard near enemy ones. noYards: what a Move loses by stopping at an enemy Shipyard without Destroyers.
    // fleetPlan: Destroyers it wants by round. fleetNeed: at most [this many, plus this many for each enemy Destroyer]. steal: extra worth of a capture per Prestige its owner is ahead.
    warRound:99,groupMin:1,trimFrom:0,warSettler:0,nearFoe:0,noYards:0,fleetPlan:null,fleetNeed:null,steal:0,
    // #dormant-engine, used only in a game with the option on. centerPull: extra worth of settling or capturing the center world.
    // center: the same for a bot built around it, once it has a second world or, with pair, two Settlers; near: worth of the closest free world until then.
    // midGuard: Destroyers it keeps on the center world it holds; midHold and midStay: worth of sending and of leaving them there; midBuild: extra worth of building them.
    // afterCenter: habits that change while it holds the center world.
    centerPull:12,center:0,near:0,pair:false,midGuard:1,midHold:70,midStay:30,midBuild:10,afterCenter:null,
    // joinFleet: worth of bringing a Settler and Destroyers together for a capture. finish: buys only what can still count in the last rounds. landingReach: how far away a Settler with Destroyers counts as a threat to a Colony.
    // post: worth of leaving one Destroyer on an open Colony near an enemy Shipyard, from round postFrom.
    landingReach:3,post:0,postFrom:9,joinFleet:0,finish:false,...(options.maxbotPolicy||{})});
  // #maxbot-variants: each variant is MaxBot with other values for the habits its strategy rests on.
  const MAXBOT_VARIANTS = Object.freeze({
    warlord:{finish:true,landingReach:6,post:60,joinFleet:115,drawSchedule:[2,4,8],firstDrawValue:40,laterDrawValue:0,lateShare:0.85,fleets:5,fleetScore:36,raids:-10,saveRounds:2,room:1,militaryFirst:true,explorers:2,harvesters:8,settleMove:20,capture:90,siege:6,relicMove:100,mapPlays:14,trimBattle:2,favor:{matter:6,data:6},raid:{minRaid:3},lanes:1,militaryFleet:1,look:{from:9,actions:8},affinity:'Military',cards:{military:4,victoryDoctrine:45,exchange:-10,move:8,ascendancyCodex:20}},
    expansionist:{finish:true,landingReach:6,post:60,drawSchedule:[2,4,8],firstDrawValue:40,laterDrawValue:0,upgradeRound:5,moveFirst:false,lateRound:11,fleets:5,raids:-70,room:1,settlerScore:12,settlerExtra:25,harvesters:7,settleMove:60,capture:60,siege:4,captureAnyRound:8,relicMove:130,favor:{matter:6,data:6},defense:40,constructsKept:1,militaryFleet:2,trashSpent:true,shipUpgrades:true,look:{from:9,actions:8},affinity:'Exploration',cards:{genesisCharter:50,slipstreamCharts:20,foldSpaceGate:6,worldseed:30,exchange:-10,move:8}},
    archaeologist:{finish:true,landingReach:6,post:60,drawSchedule:[2,4,8],firstDrawValue:40,laterDrawValue:0,upgradeRound:5,moveFirst:false,explorers:2,explorerScore:66,harvesters:8,capture:60,relicMove:130,favor:{matter:6,data:6},lanes:2,movesKept:4,constructsKept:1,militaryFleet:3,look:{from:9,actions:8},affinity:'Exploration',cards:{compass:10,worldseed:10,oracle:10,exchange:-10,genesisCharter:20}},
    terraformer:{finish:true,landingReach:6,post:60,drawSchedule:[2,4,8],laterDrawValue:0,upgradeRound:5,moveFirst:false,closer:45,settlers:0,lateRound:13,fleets:0,raids:null,saveRounds:8,opening:['terraform'],explorerScore:28,harvesters:8,harvesterTarget:7,relicMove:75,favor:{matter:6,data:6},lanes:2,buyFloor:8,movesKept:4,saveFor:['terraform','repeats'],militaryFleet:2,idle:5,trashSpent:true,look:{from:9,actions:8},cards:{closer:15,ascendancyCodex:45,limits:8,improve:4,terraform:25,exchange:-10,strategyCore:10,matterCreation:20,worldseed:15}}
  });
  // #dormant-engine: the Warlord's habits with the option on. It settles its second world early, takes the center and guards it, and hunts Destroyers from round 9.
  const ENGINE_WARLORD = Object.freeze({warRound:9,fleets:99,settlers:2,explorers:1,improves:['colony','starbase','harvester'],yardWorth:12,upgradeRound:5,fleetScore:48,raids:50,
    raid:{minRaid:3,maxRaid:4,immediateSmallRaid:false,distancePenalty:12,nowBonus:60,middle:true,onlyFleets:true,opportunisticMin:2,opportunisticEnemyFleets:1,opportunisticDistance:3},
    groupMin:3,trimFrom:1,trimBattle:1,cards:{victoryDoctrine:60},fleetPlan:{9:1,10:3,11:5,12:7,13:11,14:15,15:20},fleetNeed:[2,.8],harvesterTarget:8,settlerExtra:45,warSettler:58,
    steal:4,captureAnyRound:9,nearFoe:5,noYards:40,center:90,near:140,pair:true,midGuard:2,midHold:110,midStay:60,midBuild:28,
    afterCenter:{explorers:2,explorerScore:66,relicMove:130}});
  // #bot-levels: what an easier bot does differently, whatever its strategy.
  const BOT_LEVEL_HABITS = Object.freeze({
    moderate:{look:null,drawSchedule:[6,12],firstDrawValue:0},
    easy:{look:null,harvesters:0,harvesterTarget:3,drawSchedule:[6,12],firstDrawValue:0,upgradeRound:9,landingReach:0,defense:0,post:0}
  });
  const maxBotPolicies = {};
  // One seat's habits: MaxBot's, then its variant's. A study may override them for a seat (options.seatPolicies).
  function maxBot(playerId) {
    const {name:strategy,level}=splitStrategy(state.players[playerId].strategy),seat=options.seatPolicies?.[playerId],engine=!!state.dormantEngine,held=holdsEngine(playerId);
    const name=`${strategy}:${level}${seat?`:${playerId}`:''}${engine?`:engine${held?':held':''}`:''}`;
    if(maxBotPolicies[name])return maxBotPolicies[name];
    const merge=(all,more)=>({...all,...(more||{}),cards:{...all.cards,...(more?.cards||{})}});
    const habits=[MAXBOT_VARIANTS[strategy],engine&&strategy==='warlord'?ENGINE_WARLORD:null,BOT_LEVEL_HABITS[level],seat].reduce(merge,MAXBOT_POLICY);
    return maxBotPolicies[name]=held?merge(habits,habits.afterCenter):habits;
  }
  function maxBotPlays(playerId) { const strategy=currentStrategy(state.players[playerId].strategy);return strategy==='maxbot'||Object.hasOwn(MAXBOT_VARIANTS,strategy); }
  function maxBotDraws(playerId) { return aiCards(playerId).filter(c=>(ALL_CARDS[c.key].effect?.draw||0)>=2).length; }
  // One draw card once Data is being produced, a second and a third later on (first round for each in drawSchedule).
  function maxBotDrawsDue(playerId) { return maxBot(playerId).drawSchedule.filter(round=>state.round>=round).length-maxBotDraws(playerId); }
  function maxBotWantsDraw(playerId) { return aiIncome(playerId).data>=2&&maxBotDrawsDue(playerId)>0; }
  // Upgrade does not wait for the starter upgrades once there is a Shipyard.
  function maxBotUpgradesEarly(playerId, key) {
    return maxBotPlays(playerId)&&ALL_CARDS[key].order==='improve'&&controlledPlanets(playerId).some(([,planet])=>planet.upgrade==='starbase');
  }
  // Before its first Shipyard or Construct upgrade MaxBot buys only its first draw cards and a card that scores on every use.
  function maxBotOpeningCard(playerId, key) {
    const effect=ALL_CARDS[key].effect||{};
    return maxBotPlays(playerId)&&(maxBotCardGroups(key).some(group=>maxBot(playerId).opening.includes(group))||(effect.draw||0)>=2&&maxBotWantsDraw(playerId)||maxBotUpgradesEarly(playerId,key)||maxBot(playerId).repeatPrestige&&maxBotRepeats(key));
  }
  // A card with permanent Prestige is worth more than the reserve for a relic or a ship, and worth saving for over several rounds.
  function maxBotCloses(playerId, key) {
    return maxBotPlays(playerId)&&maxBot(playerId).saveRounds>0&&Boolean(ALL_CARDS[key]?.gainPrestige||maxBot(playerId).saveFor.length&&maxBotCardGroups(key).some(group=>maxBot(playerId).saveFor.includes(group)));
  }
  function maxBotCloserPlan(playerId) {
    const p=state.players[playerId],target=maxBotPlays(playerId)&&maxBot(playerId).saveRounds>0?aiTargetCard(playerId):null;
    if(!target||!maxBotCloses(playerId,target.key)||aiBuyValue(playerId,target.key)<18)return null;
    const price=purchaseCost(p,target.key),income=aiIncome(playerId),limits=resourceLimits(playerId);
    if(RESOURCES.some(r=>(price[r]||0)>limits[r]))return null;
    const rounds=Math.max(...RESOURCES.map(r=>{const short=(price[r]||0)-p.resources[r];return short<=0?0:income[r]?Math.ceil(short/income[r]):Infinity;}));
    if(rounds===0)return {key:target.key,cost:price};
    if(rounds>maxBot(playerId).saveRounds||rounds>aiInvestmentHorizon())return null;
    return {key:target.key,cost:Object.fromEntries(RESOURCES.map(r=>[r,Math.min(p.resources[r],price[r]||0)])),saving:true};
  }
  // #maxbot: production its limits could not hold even if this Buy turn left only 1 of each resource.
  function aiWastedProduction(playerId) {
    const income=aiIncome(playerId),limits=resourceLimits(playerId);
    return RESOURCES.reduce((n,r)=>n+Math.max(0,income[r]+1-limits[r]),0);
  }
  // What a card's price takes from resources the limits would lose next round.
  function maxBotIdle(playerId, key) {
    const p=state.players[playerId],income=aiIncome(playerId),limits=resourceLimits(playerId),cost=purchaseCost(p,key);
    return RESOURCES.reduce((n,r)=>n+Math.min(cost[r]||0,Math.max(0,p.resources[r]+income[r]-limits[r])),0);
  }
  function maxBotSpent(card) { const def=ALL_CARDS[card.key];return Boolean(def?.gainPrestige&&!def.effect&&!def.order); }
  function aiWantsRoom(playerId) {
    return maxBotPlays(playerId)&&maxBot(playerId).room>0&&state.capacitySupply>0
      &&aiInvestmentHorizon()>=2&&!aiUnplayedModules(playerId)&&aiWastedProduction(playerId)>=maxBot(playerId).room;
  }
  // #maxbot: Upgrade and Terraform are worth what their next plays add, not a flat amount per play.
  // How often one more such card is still played: about once each time the deck comes round.
  function maxBotMapPlays(playerId) {
    const rounds=Math.max(0,Math.min(16-state.round,Math.ceil(aiPointsLeft()/1.8)));
    return {rounds,plays:Math.min(maxBot(playerId).mapPlays,Math.floor(rounds*5/Math.max(8,aiCards(playerId).length+1)))};
  }
  function maxBotCopies(playerId, order) { return aiCards(playerId).filter(c=>ALL_CARDS[c.key].order===order).length; }
  // Upgrade: a Colony's Prestige and lasting 2:1 trade, then Harvester output, then Shipyards. Copies already
  // held use the best buildings first.
  function maxBotUpgradeValue(playerId) {
    const {rounds,plays}=maxBotMapPlays(playerId);
    if(!plays)return -20;
    const trade=colonyTradeChoices(playerId).length?5:0,colony=aiPoints(UPGRADE_PRESTIGE)*9;
    const worth=controlledPlanets(playerId).filter(([coord])=>canImprove(playerId,coord))
      .map(([,planet])=>planet.hasColony?colony+trade:planet.upgrade==='harvester'?Math.min(9,rounds*1.2):maxBot(playerId).yardWorth);
    if(countPlacedShips(playerId,'settler'))worth.push(colony); // the Colony it is about to found
    const from=maxBotCopies(playerId,'improve')*plays;
    return worth.sort((a,b)=>b-a).slice(from,from+plays).reduce((n,v)=>n+v,0);
  }
  // Terraform: what this card's plays add to the plan below, after the copies already held have done their part.
  // Part of a ring counts for less than a full one.
  function maxBotTerraformValue(playerId, key) {
    const {plays}=maxBotMapPlays(playerId),goals=plays?aiTerraformGoals(playerId):[];
    if(!goals.length)return -20;
    const reached=turns=>{
      let value=0;
      for(const goal of goals) {
        const worth=aiPoints(goal.prestige)*9;
        if(turns<goal.hexes)return value+worth*.6*turns/goal.hexes;
        value+=worth;turns-=goal.hexes;
      }
      return value;
    };
    const held=aiCards(playerId).reduce((n,c)=>n+(ALL_CARDS[c.key].order==='terraform'?terraformHexes(c.key):0),0)*plays;
    return (reached(held+plays*terraformHexes(key))-reached(held))||-20;
  }
  // The groups `cards` can name besides a card's own key.
  function maxBotCardGroups(key) {
    const def=ALL_CARDS[key],effect=def.effect||{};
    return [def.relicAbility,def.military?'military':def.order,effect.draw>=2?'draw':'',effect.limits?'limits':'',effect.bankRate?'exchange':'',effect.prestige||def.colonyPrestige?'repeats':'',def.gainPrestige?'closer':''];
  }
  function maxBotCardBonus(playerId, key) {
    const cards=maxBot(playerId).cards;
    return [key,...maxBotCardGroups(key)].reduce((n,name)=>n+(cards[name]||0),0);
  }
  function maxBotRepeats(key) { return Boolean(ALL_CARDS[key]?.effect?.prestige||ALL_CARDS[key]?.colonyPrestige); }

  function maxBotLate(playerId) {
    return maxBotPlays(playerId) && (state.round>=maxBot(playerId).lateRound
      || Math.max(...state.players.map((_,id)=>calculatePrestige(id)))>=victoryTarget()*maxBot(playerId).lateShare);
  }

  function maxBotWar(playerId) { return maxBotLate(playerId)||maxBotPlays(playerId)&&state.round>=maxBot(playerId).warRound; }
  // #dormant-engine: whether this faction holds the center world of a game that scores for it.
  function holdsEngine(playerId) { return !!state.dormantEngine&&engineOwner()===playerId; }
  // Destroyers it keeps on the center world.
  function maxBotMidGuard(playerId) { return maxBotPlays(playerId)&&holdsEngine(playerId)?maxBot(playerId).midGuard:0; }
  // Extra worth of settling or capturing this world: the Dormant Engine's, and the lead of the faction it would take it from.
  function maxBotWorld(playerId, cluster, capture) {
    if(!maxBotPlays(playerId))return 0;
    const habits=maxBot(playerId),atCenter=cluster.center===ENGINE_COORD;
    let worth=0;
    if(state.dormantEngine&&!habits.center&&atCenter)worth+=habits.centerPull;
    if(state.dormantEngine&&habits.center) {
      const held=colonyPlanets(playerId).length,home=aiHomeCluster(playerId),settlers=countPlacedShips(playerId,'settler');
      if(atCenter){if(held>=2||habits.pair&&settlers>=2)worth+=habits.center;}
      else if(!capture&&held<2&&home) {
        const closest=()=>state.clusters.filter(c=>freeWorld(c)&&c.center!==ENGINE_COORD)
          .sort((a,b)=>hexDistance(home.center,a.center)-hexDistance(home.center,b.center)||aiCompareCoords(a.center,b.center,playerId))[0];
        if(habits.pair?closest()===cluster:hexDistance(home.center,cluster.center)<=6)worth+=habits.near;
      }
    }
    const owner=state.planets[cluster.center].owner;
    if(capture&&habits.steal&&owner!==null&&owner!==undefined)worth+=Math.max(-10,Math.min(40,(calculatePrestige(owner)-calculatePrestige(playerId))*habits.steal));
    return worth;
  }
  // Destroyers it wants this round: its plan, but no more than the enemy's fleets call for.
  function maxBotFleets(playerId) {
    const {fleets,fleetPlan,fleetNeed}=maxBot(playerId),plan=fleetPlan?.[Math.min(state.round,15)]??fleets;
    if(!fleetNeed)return plan;
    let enemy=0;
    for(const groups of Object.values(state.fleets))for(const [owner,group] of Object.entries(groups))if(+owner!==playerId)enemy+=group.fleet||0;
    return Math.min(plan,Math.ceil(fleetNeed[0]+fleetNeed[1]*enemy));
  }
  function maxBotWarehouse(playerId) {
    return aiCards(playerId).some(c=>c.key==='foldedWarehouse');
  }

  // Simple play for the two map cards. Upgrade: Colonies first, then Harvesters, then Shipyards.
  // The 2:1 resource for an upgraded Colony: the one this faction makes most of.
  function aiColonyTrade(playerId) {
    const income=aiIncome(playerId);
    return colonyTradeChoices(playerId).sort((a,b)=>income[b]-income[a]||RESOURCES.indexOf(a)-RESOURCES.indexOf(b))[0];
  }
  function chooseAiImprove(playerId) {
    const order=maxBotPlays(playerId)?maxBot(playerId).improves:MAXBOT_POLICY.improves,rank=planet=>-order.indexOf(planet.hasColony?'colony':planet.upgrade);
    return controlledPlanets(playerId).filter(([coord])=>canImprove(playerId,coord))
      .sort(([a,x],[b,y])=>rank(y)-rank(x)||aiCompareCoords(a,b,playerId))[0]?.[0]||null;
  }
  // Terraform: what adding hexes can score, fewest hexes first: for each world the ring it fills now and the
  // one after it, up to its last. A ring with a space that can never be filled is left out.
  function aiTerraformGoals(playerId, sites = terraformSites(playerId)) {
    if(!sites.length)return [];
    const first=coords=>coords.sort((a,b)=>aiCompareCoords(a,b,playerId))[0],goals=[];
    for(const world of worldsOf(playerId)) {
      const rings=ringsAround(world.center),from=rings.indexOf(growingRing(world));
      for(const ring of from<0?[]:rings.slice(from,from+2)) {
        if(ringBlocked(world,ring)||!ring.every(key=>ringFilled(world,key)||canFill(playerId,key)))break;
        const open=ring.filter(key=>!ringFilled(world,key));
        goals.push({hexes:open.length,prestige:RING_PRESTIGE,coord:first(open.filter(key=>sites.includes(key)&&terraformCluster(playerId,key)===world.id))});
      }
    }
    return goals.sort((a,b)=>a.hexes-b.hexes);
  }
  // The next space of the best goal, in the resource this faction makes least of. With no goal left MaxBot
  // still fills a space, so a Terraform in hand is always played; the others do so only without an empty hex to build on.
  function chooseAiTerraform(playerId) {
    const sites=terraformSites(playerId);
    if (!sites.length) return null;
    const income=aiIncome(playerId),resource=[...RESOURCES].sort((a,b)=>income[a]-income[b])[0];
    const goal=aiTerraformGoals(playerId,sites).find(goal=>goal.coord);
    if (goal) return {coord:goal.coord,resource};
    if (!maxBotPlays(playerId) && Object.keys(state.planets).some(key=>canClaimStructureHex(playerId,key))) return null;
    return {coord:sites.sort((a,b)=>aiCompareCoords(a,b,playerId))[0],resource};
  }
  // Matter Creation's second hex is free, so a bot always takes it.
  function aiSecondTerraform(playerId) {
    const income=aiIncome(playerId),site=chooseAiTerraform(playerId)||{coord:terraformSites(playerId).sort((a,b)=>aiCompareCoords(a,b,playerId))[0],
      resource:[...RESOURCES].sort((a,b)=>income[a]-income[b])[0]};
    if (!site.coord||!finishTerraform(playerId,site.coord,site.resource)) finishTerraform(playerId);
  }
  function aiPlayMapCard(playerId) {
    const hand=state.players[playerId].hand,held=order=>hand.find(c=>ALL_CARDS[c.key].order===order);
    const terraforming=held('terraform'),site=terraforming&&chooseAiTerraform(playerId);
    if (site&&terraform(playerId,site.coord,site.resource,terraforming.id)) {
      if (state.pendingTerraform) aiSecondTerraform(playerId);
      return true;
    }
    const upgrade=held('improve'),building=upgrade&&chooseAiImprove(playerId);
    return Boolean(building&&improveBuilding(playerId,building,upgrade.id,false,state.planets[building].hasColony?aiColonyTrade(playerId):null));
  }

  function aiCardUtility(playerId, key) {
    const p=state.players[playerId],def=ALL_CARDS[key],cards=aiCards(playerId),effect=def.effect||{};
    const horizon=Math.max(1,Math.min(5,Math.ceil(aiPointsLeft()/5)));
    const fallbackDraw=def.fallbackDraw||0,draw=Math.max(effect.draw||def.orderDraw||(def.tag==='alienEchoes'?3:0),fallbackDraw),fleets=countPlacedShips(playerId,'fleet');
    const acquisition=Math.min(1,Math.max(0,horizon-Math.ceil(p.deck.length/5))/horizon);
    const drawValue=acquisition*draw*(7+Math.min(cards.length,18)*.25)*Math.min(1,horizon/2);
    const scores=aiPoints(effect.prestige||0);
    let value=6+aiPoints(def.gainPrestige||0)*9+scores*Math.min(4,horizon)*8;
    // Worth its plays over the rest of the game, and the first one most.
    if(aiPrestigeEngine(playerId,key))value+=scores*Math.max(0,Math.min(8,horizon*2)-Math.min(4,horizon))*8+(cards.some(c=>ALL_CARDS[c.key].effect?.prestige)?0:25);
    value+=drawValue;
    if(effect.bankRate){const income=aiIncome(playerId);value-=cards.filter(c=>ALL_CARDS[c.key].effect?.bankRate).length*10;value+=Math.max(...RESOURCES.map(r=>RESOURCES.some(get=>get!==r&&p.resources[get]+income[get]*2<resourceLimits(playerId)[get])?Math.min(3,Math.max(0,Math.min(resourceLimits(playerId)[r],p.resources[r]+income[r]*2)-2)/2):0))*4*Math.min(3,horizon*5/Math.max(5,cards.length));}
    if (effect.limits) value+=RESOURCES.reduce((n,r)=>n+Math.min(2,effect.limits[r]||0),0)*1.5;
    if (def.order==='construct') value+=aiOrderCount(playerId,'construct')<3?15:5;
    if (def.order==='move') value+=countPlacedShips(playerId,'settler')+countPlacedShips(playerId,'explorer')+fleets?aiOrderCount(playerId,'move')<4?12:3:0;
    const uses=Math.min(3,horizon*5/Math.max(5,cards.length));
    // Each play upgrades one more building, or adds to a ring.
    if(def.order==='improve')value+=Math.min(uses,controlledPlanets(playerId).filter(([coord])=>canImprove(playerId,coord)).length)*acquisition*8;
    if(def.order==='terraform') {
      const goal=aiTerraformGoals(playerId)[0],hexes=uses*terraformHexes(key);
      value+=goal?Math.min(1,hexes/goal.hexes)*acquisition*aiPoints(goal.prestige)*8:-10;
    }
    if(def.order==='move')value+=(def.range||0)*2+(fleets?Math.min(4,def.assault||0)*2:0);
    if(def.order==='construct'&&def.buildDiscount)value+=(def.buildDiscount==='free'?8:6)*uses*acquisition+(def.secondBuild?3:0);
    if (def.order==='colonize') {
      const opportunities=state.clusters.some(c=>aiColonyTarget(playerId,c));
      let colonyValue=!opportunities||!countPlacedShips(playerId,'settler')?-15:Math.max(0,16-aiOrderCount(playerId,'colonize')*8);
      if(opportunities&&countPlacedShips(playerId,'settler'))colonyValue+=((def.keepSettler?6:0)+Math.max(0,COLONY_LIFE_COST-(def.colonyCost??COLONY_LIFE_COST))*2+aiPoints(def.colonyPrestige||0)*6)*uses;
      value+=fallbackDraw?Math.max(0,colonyValue-drawValue):colonyValue;
    }
    if(def.buyEffect&&horizon>1){const saving=Math.max(0,...marketOffers().filter(c=>c.key!==key&&!ALL_CARDS[c.key].buyEffect).map(c=>RESOURCES.filter(r=>(ALL_CARDS[c.key].cost[r]||0)>0).length));value+=saving*Math.min(3,(horizon-1)*5/Math.max(5,cards.length))*2;}
    if(effect.limits){const income=aiIncome(playerId),limits=resourceLimits(playerId);value+=RESOURCES.reduce((n,r)=>n+Math.min(effect.limits[r]||0,Math.max(0,p.resources[r]+income[r]*horizon-limits[r]))*2,0)*acquisition;}
    if(effect.trashSelf)value+=4*acquisition;
    if(def.tag==='alienSignals'&&aiRelicsRemain())value+=24;
    if(def.relicAbility){const bonus={echoes:28,warsong:fleets?28:8,compass:countPlacedShips(playerId,'explorer')&&aiRelicsRemain()?28:2,horizon:fleets?24:8,keepers:28,reservoir:12,hourglass:28,crown:fleets?40:12,phoenix:fleets?32:8,worldseed:state.clusters.some(freeWorld)?45:0,silent:fleets?35:8,gravity:24,eclipse:fleets?32:8,oracle:32};value+=(bonus[def.relicAbility]||0)*acquisition;}
    if (def.military) {
      if (maxBotPlays(playerId)&&fleets<maxBot(playerId).militaryFleet) return -40;
      if (!fleets && !(maxBotPlays(playerId)&&maxBot(playerId).militaryFirst) && !(p.strategy==='militaryFocused'&&aiFocusedMilitaryWorlds(playerId).forward)) return -20;
      const power=c=>(AI_CARD_GAIN[c.key]||AI_CARD_GAIN[Object.keys(MARKET_MILITARY).find(k=>MARKET_MILITARY[k]===c)]||0)/2+aiPoints(c.victoryPrestige||0)*1.5;
      const current=p.military.map(c=>power(ALL_CARDS[c.key])).sort((a,b)=>b-a);
      const improvement=power(def)-(current[2]||1);
      value=10+improvement*5+(['military','militaryFocused'].includes(p.strategy)?4:0);
      if (current.length>=3&&improvement<=0) value-=18;
    } else {
      const owned=cards.filter(c=>c.key===key).length;
      value-=owned*(draw>=2?9:12);
      if (!draw&&!def.gainPrestige) value-=Math.max(0,cards.length-10)*1.3;
      if (horizon===1&&!def.gainPrestige) value-=15;
    }
    if(maxBotPlays(playerId)) {
      value+=maxBotCardBonus(playerId,key);
      if(key==='foldedWarehouse'&&!maxBotWarehouse(playerId))value+=maxBot(playerId).warehouse;
      if(def.gainPrestige)value+=maxBotLate(playerId)?maxBot(playerId).closer:maxBot(playerId).closerEarly;
      if(effect.draw>=2)value+=maxBotWantsDraw(playerId)?maxBot(playerId).firstDrawValue:maxBotDrawsDue(playerId)>0?0:maxBot(playerId).laterDrawValue;
      if(maxBot(playerId).repeatPrestige&&effect.prestige)value+=scores*Math.max(0,Math.min(8,horizon*2)-Math.min(4,horizon))*8+(cards.some(c=>maxBotRepeats(c.key))?0:25);
      if(maxBot(playerId).lean&&!def.military&&!draw&&!def.gainPrestige&&!maxBotRepeats(key)&&!effect.bankRate&&!effect.limits)value-=Math.max(0,cards.length-8)*maxBot(playerId).lean;
      if(effect.bankRate)value+=cards.some(c=>ALL_CARDS[c.key].effect?.bankRate)?-25:maxBot(playerId).bank;
    }
    return value;
  }

  // Value useful effects and opportunity cost, not a high price in itself.
  function aiBuyValue(playerId, key) {
    const p=state.players[playerId],def=ALL_CARDS[key];
    if (!def?.cost || !maxBotOpeningCard(playerId,key)&&!controlledPlanets(playerId).some(([,planet])=>planet.upgrade==='starbase')) return -1;
    const income=aiIncome(playerId),limits=resourceLimits(playerId);
    let value=maxBotPlays(playerId)&&def.order==='improve'?maxBotUpgradeValue(playerId)+maxBotCardBonus(playerId,key)
      :maxBotPlays(playerId)&&def.order==='terraform'?maxBotTerraformValue(playerId,key)+maxBotCardBonus(playerId,key):aiCardUtility(playerId,key);
    if(maxBotPlays(playerId)&&maxBot(playerId).idle)value+=maxBot(playerId).idle*maxBotIdle(playerId,key);
    if(p.strategy==='militaryFocused') {
      const effect=def.effect||{};
      if(def.gainPrestige||effect.prestige||def.colonyPrestige)return -1;
      if(!(def.military||Math.max(effect.draw||0,def.fallbackDraw||0)>=2||effect.bankRate||effect.allocate||effect.limits||['move','construct'].includes(def.order)))return -1;
      value+=def.military?12:effect.draw>=2?12:effect.bankRate?14:['move','construct'].includes(def.order)?8:0;
      if(key==='victoryDoctrine'&&countPlacedShips(playerId,'fleet')>=2&&!p.military.some(c=>c.key===key))value+=FOCUSED_MILITARY_POLICY.doctrineBuy;
    }
    value-=RESOURCES.reduce((n,r)=>n+(def.cost[r]||0)*(.5+1/(income[r]+1))+Math.max(0,(def.cost[r]||0)-limits[r])*3,0);
    const favored={market:['Economy','Capacity','Deckcraft','Buy','Industry'],military:['Military','Movement'],militaryFocused:['Military','Movement'],economy:['Economy','Capacity','Deckcraft','Buy','Industry'],expansion:['Expansion','Movement','Capacity']}[p.strategy]||[];
    if (favored.includes(def.kind)) value+=3;
    return value;
  }

  // #rival-prestige-engine: Economy seeks a card that scores every time it is played, and waits and makes room for one.
  function aiPrestigeEngine(playerId, key) { return state.players[playerId].strategy==='economy'&&Boolean(ALL_CARDS[key]?.effect?.prestige); }

  // The market card a rival is saving toward: its best-valued card, if any is worth buying.
  function aiTargetCard(playerId) {
    const p=state.players[playerId],income=aiIncome(playerId),limits=resourceLimits(playerId);
    return marketOffers().map(card=>{
      const cost=purchaseCost(p,card.key),room=RESOURCES.reduce((n,r)=>n+Math.max(0,(cost[r]||0)-limits[r]),0);
      const saving=Math.max(...RESOURCES.map(r=>Math.max(0,(cost[r]||0)-p.resources[r])/Math.max(.5,income[r])));
      const delay=saving+(room?Math.ceil(room/4)*2:0);
      return {card,score:aiBuyValue(playerId,card.key)/(1+delay*(maxBotPlays(playerId)&&maxBot(playerId).repeatPrestige&&maxBotRepeats(card.key)?maxBot(playerId).repeatDelay:aiPrestigeEngine(playerId,card.key)?.2:.55))};
    }).filter(x=>x.score>0)
      .sort((a,b)=>b.score-a.score||a.card.id.localeCompare(b.card.id))[0]?.card||null;
  }

  // Rules #rival-cards: during its own Buy a rival buys a Capacity Module toward the limits
  // its target card needs, unless it already holds an unplayed one.
  function aiCapacityForTarget(playerId) {
    const target=aiTargetCard(playerId);
    if (!target || aiUnplayedModules(playerId) || aiInvestmentHorizon()<3) return false;
    const cost=purchaseCost(state.players[playerId],target.key),limits=resourceLimits(playerId);
    if (!RESOURCES.some(r=>(cost[r]||0)>limits[r])) return false;
    const p=state.players[playerId],moduleCost=storageUpgradeCost(playerId),keep=aiImmediateProtection(playerId);
    return RESOURCES.every(r=>p.resources[r]-(moduleCost[r]||0)>=Math.min(keep[r]||0,p.resources[r]))&&buyCapacity(playerId);
  }

  // #rival-cards: keep an already-payable investment through discretionary builds.
  // Recompute from held stock, public offers and our unordered cards each decision.
  function aiBuyInvestment(playerId) {
    const p=state.players[playerId];
    if(!controlledPlanets(playerId).some(([,planet])=>planet.upgrade==='starbase')
      ||!marketOffers().some(c=>maxBotUpgradesEarly(playerId,c.key)&&aiBuyValue(playerId,c.key)>=18)&&!(maxBotPlays(playerId)&&state.round>=maxBot(playerId).upgradeRound)&&!aiCards(playerId).some(c=>c.starter&&c.key==='construct'&&starterLevel(c)>=2)
      ||p.strategy==='militaryFocused'&&!aiFocusedMilitaryWorlds(playerId).forward)return null;
    const closer=maxBotCloserPlan(playerId);
    if(closer)return closer;
    if(aiWantsRoom(playerId)&&canAfford(p,storageUpgradeCost(playerId)))return {key:'capacityModule',cost:storageUpgradeCost(playerId)};
    const keep=aiImmediateProtection(playerId);
    const budget=cost=>Object.fromEntries(RESOURCES.map(r=>[r,(cost[r]||0)+Math.min(keep[r]||0,p.resources[r])]));
    const card=marketOffers().map(card=>({key:card.key,score:aiBuyValue(playerId,card.key),cost:purchaseCost(p,card.key)}))
      .filter(c=>c.score>=18&&canAfford(p,budget(c.cost))).sort((a,b)=>b.score-a.score)[0];
    if(card)return {key:card.key,cost:budget(card.cost)};
    const target=aiTargetCard(playerId),cost=storageUpgradeCost(playerId);
    if(target&&aiBuyValue(playerId,target.key)>=18&&aiInvestmentHorizon()>=3
      &&state.capacitySupply>0&&!aiUnplayedModules(playerId)
      &&RESOURCES.some(r=>(purchaseCost(p,target.key)[r]||0)>resourceLimits(playerId)[r])
      &&canAfford(p,budget(cost)))return {key:'capacityModule',cost:budget(cost)};
    // A partial payment used to disappear into routine builds/upgrades every round.
    // Forecast one production to choose a goal; reserve only stock actually held.
    if(target&&aiBuyValue(playerId,target.key)>=18) {
      const price=purchaseCost(p,target.key),required=budget(price),income=aiIncome(playerId),limits=resourceLimits(playerId);
      const delay=ALL_CARDS[target.key].gainPrestige?1:2+Math.ceil(p.deck.length/5);
      if(aiInvestmentHorizon()>=delay&&RESOURCES.some(r=>Math.min(p.resources[r],price[r]||0)>0)
        &&RESOURCES.every(r=>required[r]<=limits[r]&&p.resources[r]+income[r]>=required[r])) {
        return {key:target.key,cost:Object.fromEntries(RESOURCES.map(r=>[r,Math.min(p.resources[r],required[r])])),saving:true};
      }
    }
    return null;
  }

  function aiUseResources(player, exceptCardId, desiredCost = {}) {
    const plan=aiFundingPlan(player,exceptCardId,desiredCost);
    if (!plan) return false;
    for (const step of plan.steps) {
      if(step.type==='bank') {if(!bankTrade(player.id,step.giveType,step.getType))return false;continue;}
      const card=player.hand.find(c=>c.id===step.card);
      convertCard(player.id,card.id);
    }
    return canAfford(player,desiredCost);
  }

  // A world this faction could settle, or capture with an escort.
  function aiColonyTarget(playerId, cluster) {
    if (freeWorld(cluster)) return true;
    return cluster.kind==='world' && cluster.joined===undefined && canBeCaptured(cluster.id) && ![null,playerId].includes(state.planets[cluster.center].owner);
  }

  function findColonizeTarget(playerId) {
    const military=state.players[playerId].strategy==='militaryFocused';
    if(military&&aiFocusedMilitaryWorlds(playerId).forward)return null;
    return Object.keys(state.planets).find(coord => {
      const planet = state.planets[coord];
      const fleet = getFleet(coord,playerId);
      if(military&&planet.owner!==null)return false;
      return isColonySite(coord) && fleet?.settler > 0 && ((planet.owner === null && !hasBuilding(planet)) || canCaptureAt(coord,playerId));
    }) || null;
  }

  function aiHomeCluster(playerId) {
    // The original home stays fixed through conquest and is independent of seat order.
    return state.clusters.slice(0,4).find(cluster=>state.planets[cluster.center]?.originalFounder===playerId)
      || state.clusters[HOME_STARTS.find(start=>start.owner===playerId)?.cluster];
  }

  function aiInitialShipyard(playerId) {
    return aiHomeCluster(playerId)?.coords.slice(1).sort((a,b)=>hexDistance(a,'0,0')-hexDistance(b,'0,0'))[0];
  }

  // Fixed browser-policy parameters, also frozen with each simulation candidate.
  const FOCUSED_MILITARY_POLICY = Object.freeze({"minRaid":2,"maxRaid":5,"margin":0,"preferFullGroup":true,"earlyRaidUntil":null,"distancePenalty":8,"countPenalty":0,"maxRisk":1,"productionFloor":0,"doctrineBuy":0,"doctrinePlay":6,"leaderPressure":0.15,"rallyScore":80,"returnScore":75,"openingEconomy":105,"reserveOpening":true,"openingMoves":2,"moveBeforeSettler":true,"deferOpeningBuys":true,"immediateSmallRaid":true,"enemyRange":3,"escapePenalty":40});

  // #military-focused-rival: founding the second Colony ends expansion permanently.
  // originalFounder survives conquest, so this plan needs no hidden policy state.
  function aiFocusedMilitaryWorlds(playerId) {
    const home=aiHomeCluster(playerId);
    const forward=state.clusters.find(c=>c.kind==='world'&&c.id!==home?.id&&state.planets[c.center].hasColony
      &&(state.planets[c.center].originalFounder===playerId||state.planets[c.center].owner===playerId));
    return {home,forward};
  }

  function aiFocusedMilitaryBuildOptions(playerId) {
    const {home,forward}=aiFocusedMilitaryWorlds(playerId),options=[],income=aiIncome(playerId);
    const yards=controlledPlanets(playerId).filter(([,p])=>p.upgrade==='starbase');
    for(const world of [home,forward].filter(Boolean)) {
      if(state.planets[world.center].owner!==playerId)continue;
      const yard=yards.find(([,p])=>p.cluster===world.id);
      const site=!yard&&world.coords.filter(coord=>canBuildStructureAt(playerId,coord,'starbase'))
        .sort((a,b)=>hexDistance(a,'0,0')-hexDistance(b,'0,0')||aiCompareCoords(a,b,playerId))[0];
      if(site)options.push({kind:'starbase',coord:site,score:100,urgent:true});
      for(const coord of colonyCoords(world.id))if(coord!==site&&canBuildStructureAt(playerId,coord,'harvester')) {
        const resource=state.planets[coord].type;
        const supply=forward&&['matter','energy'].includes(resource)&&income[resource]<FOCUSED_MILITARY_POLICY.productionFloor;
        const opening=!forward&&FOCUSED_MILITARY_POLICY.openingEconomy&&['data','biomass'].includes(resource)&&income[resource]===0;
        options.push({kind:'harvester',coord,score:opening?FOCUSED_MILITARY_POLICY.openingEconomy+(resource==='data'?1:0):!forward?25:supply?74:income[resource]===0?72:50+Math.max(0,4-income[resource])*3,urgent:Boolean(opening)});
      }
      if(!yard)continue;
      if(!forward&&!countPlacedShips(playerId,'settler')&&canPlaceShip(playerId,'settler'))options.push({kind:'settler',coord:yard[0],score:90,urgent:true});
      if(world===forward&&canPlaceShip(playerId,'fleet')&&canJoinFleet(yard[0],playerId,{fleet:1})){
        const urgent=aiColonyDefense(playerId).some(d=>d.needed>0&&travelDistance(yard[0],d.coord)<=6&&(state.fleets[yard[0]]?.[playerId]?.fleet||0)<d.attackers+1);
        options.push({kind:'fleet',coord:yard[0],score:68,urgent});
      }
    }
    return options;
  }

  function aiFocusedMilitaryBuildCost(playerId) {
    // Purchase protection covers actual opening/defense needs. A routine future
    // Destroyer is not a second bill added on top of the held card payment.
    const build=aiFocusedMilitaryBuildOptions(playerId).filter(b=>b.urgent).sort((a,b)=>b.score-a.score)[0];
    return build?{...(SHIP_STATS[build.kind]?.cost||STRUCTURES[build.kind].cost)}:{};
  }

  function aiMovementNeighbors(coord, playerId) {
    const home=aiHomeCluster(playerId);
    const [hq,hr]=parseCoord(home?.center || ['-1,0','0,-1','1,0','0,1'][playerId]);
    const physical=hq<0?0:hr<0?1:hq>0?2:3;
    const known=`${physical}|${coord}`;
    if(AI_NEIGHBORS.has(known))return AI_NEIGHBORS.get(known);
    const transform=([q,r])=>physical===0?[q,r]:physical===1?[r,q]:physical===2?[-q,-r]:[-r,-q];
    const [q,r]=parseCoord(coord),neighbors=Object.freeze(DIRECTIONS.map(transform).map(([dq,dr])=>coordKey(q+dq,r+dr)).filter(boardHas));
    AI_NEIGHBORS.set(known,neighbors);
    return neighbors;
  }

  // Best Construct card in hand: a free build, then -1 of each (with a second build), then Construct II.
  function aiConstructCard(player) {
    const rank=c=>({free:3,each:2}[ALL_CARDS[c.key].buildDiscount]||0)+(c.upgraded?1:0)+(c.key==='construct'&&c.starter&&starterLevel(c)===3?.1:0);
    return player.hand.filter(c=>ALL_CARDS[c.key].order==='construct').sort((a,b)=>rank(b)-rank(a))[0]||null;
  }

  // Enemy Colony centers its Destroyers hold, where a Settler would capture the Colony.
  function maxBotSieges(playerId) {
    return state.clusters.filter(world=>world.kind==='world'&&world.joined===undefined&&canBeCaptured(world.id)&&![null,playerId].includes(state.planets[world.center].owner)
      &&!hostileAt(world.center,playerId)&&captureFleetAt(world.center,playerId)).map(world=>world.center);
  }

  function chooseAiBuild(playerId, goalsOnly = false) {
    const p=state.players[playerId],maxbot=maxBotPlays(playerId),habits=maxbot?maxBot(playerId):null,military=p.strategy==='military'||maxBotWar(playerId),economy=maxbot||['economy','market'].includes(p.strategy),expansion=maxbot||p.strategy==='expansion';
    const yards=controlledPlanets(playerId).filter(([,p])=>p.upgrade==='starbase'),income=aiIncome(playerId);
    const horizon=aiInvestmentHorizon(),limits=resourceLimits(playerId);
    const targets={matter:Math.min(limits.matter,5),energy:Math.min(limits.energy,4),biomass:Math.min(limits.biomass,expansion?4:3),data:Math.min(limits.data,3)},options=[];
    if(maxbot)for(const r of RESOURCES)targets[r]=Math.min(limits[r],r==='biomass'?6:8,habits.harvesterTarget);
    const settlers=countPlacedShips(playerId,'settler'),explorers=countPlacedShips(playerId,'explorer'),fleets=countPlacedShips(playerId,'fleet');
    const defense=aiColonyDefense(playerId),enemyFleets=Math.max(0,...Object.values(state.fleets).flatMap(g=>Object.entries(g).filter(([id])=>+id!==playerId).map(([,f])=>f.fleet||0)));
    const colonyGoals=state.clusters.some(c=>aiColonyTarget(playerId,c));
    if(p.strategy==='militaryFocused')options.push(...aiFocusedMilitaryBuildOptions(playerId));
    else {
    for (const [coord,planet] of Object.entries(state.planets)) if (canBuildStructureAt(playerId,coord)) {
      const shortage=Math.max(0,targets[planet.type]-income[planet.type]);
      const useful=Math.min(HARVESTER_YIELD-(planet.owner===playerId?ownerProductionAmount(planet):0),Math.max(0,targets[planet.type]-income[planet.type]));
      const payback=useful*Math.max(0,horizon-1);
      options.push({kind:'harvester',coord,score:planet.type==='data'&&!income.data&&state.round<=2?53:shortage&&payback>=3?(maxbot?28+habits.harvesters+(habits.favor[planet.type]||0):10)+shortage*(maxbot?3:7)+(economy?4:0):maxbot?-1:1});
      const localYard=maxbot&&clusterHasColony(playerId,planet.cluster)&&!yards.some(([,yard])=>colonyId(yard.cluster)===colonyId(planet.cluster));
      const forward=yards.length<2 && colonyOwner(planet.cluster)===playerId && yards.every(([y])=>hexDistance(y,coord)>6);
      if (canBuildStructureAt(playerId,coord,'starbase')) options.push({kind:'starbase',coord,score:!yards.length?50+(!p.initialShipyardCoord&&coord===aiInitialShipyard(playerId)? .1:0):localYard?58:forward?military?15:10:0,urgent:!yards.length});
    }
    for (const [coord] of yards) {
      const group=state.fleets[coord]?.[playerId]||{};
      const sieges=maxbot&&habits.siegeFirst?maxBotSieges(playerId).filter(at=>travelDistance(coord,at)<=10).length:0;
      if (canPlaceShip(playerId,'settler') && !group.settler && colonyGoals && settlers<(maxbot?Math.max(habits.settlers,sieges):expansion?2:1)) options.push({kind:'settler',coord,score:maxbot&&habits.warSettler&&maxBotWar(playerId)?habits.warSettler:maxbot?sieges>settlers?habits.siegeSettler:settlers?habits.settlerExtra:35+habits.settlerScore:settlers?22:32+(expansion?3:0)});
      if (aiRelicsRemain() && canPlaceShip(playerId,'explorer') && !group.explorer && explorers<(maxbot?habits.explorers:1)) options.push({kind:'explorer',coord,score:maxbot&&(!maxBotWarehouse(playerId)||habits.explorerScore>48)?habits.explorerScore:28+(economy?2:0)});
      const urgent=defense.filter(d=>d.needed>0&&travelDistance(coord,d.coord)<=6).sort((a,b)=>travelDistance(coord,a.coord)-travelDistance(coord,b.coord))[0];
      const guarding=maxbot&&!military&&state.round>=habits.guardRound&&fleets<habits.guard;
      const guardMid=maxbot?maxBotMidGuard(playerId):0,needsGuard=guardMid&&fleets<guardMid;
      const nearFoe=()=>Object.entries(state.fleets).some(([at,groups])=>travelDistance(at,coord)<=5&&Object.entries(groups).some(([owner,other])=>+owner!==playerId&&other.fleet));
      const placeWorth=urgent||!maxbot?0:(needsGuard?habits.midBuild:0)+(habits.nearFoe?(nearFoe()?habits.nearFoe:0)+(state.planets[coord].cluster===state.planets[ENGINE_COORD]?.cluster?1:0):0);
      const desired=needsGuard?guardMid:maxbot&&military?maxBotFleets(playerId):guarding?habits.guard:military?5:enemyFleets?Math.min(3,colonyPlanets(playerId).length):0;
      const alreadyStaging=urgent&&(group.fleet||0)>=urgent.attackers+1;
      if (canPlaceShip(playerId,'fleet') && canJoinFleet(coord,playerId,{fleet:1}) && (urgent&&!alreadyStaging||fleets<desired)) options.push({kind:'fleet',coord,score:placeWorth+(urgent&&!alreadyStaging?(maxbot?habits.defense:85)-travelDistance(coord,urgent.coord)*3:maxbot&&military?habits.fleetScore:guarding?habits.guardScore:military?30:27),urgent:Boolean(urgent&&!alreadyStaging&&!(maxbot&&habits.defense<60)||maxbot&&military&&habits.fleetFirst)});
    }
    }
    const card=aiConstructCard(p),fundingByCost=new Map();
    if(goalsOnly)return options.map(build=>({...build,cost:constructionCost(playerId,build.coord,build.kind,!state.pendingConstruct&&card?ALL_CARDS[card.key].buildDiscount||null:null)}));
    for (const build of options) {
      build.discount=!state.pendingConstruct&&card?ALL_CARDS[card.key].buildDiscount||null:null;build.cost=constructionCost(playerId,build.coord,build.kind,build.discount);
      // Player, hand, excluded order, stock and limits stay fixed in this decision.
      const costKey=RESOURCES.map(r=>build.cost[r]||0).join(',');
      if(!fundingByCost.has(costKey))fundingByCost.set(costKey,aiFundingPlan(p,state.pendingConstruct?null:card?.id,build.cost));
      build.funding=fundingByCost.get(costKey);
    }
    const investment=aiBuyInvestment(playerId),settlement=aiNearbySettlement(playerId);
    const keepsInvestment=build=>{
      if(!investment&&!settlement||build.urgent||!build.funding)return true;
      const funds={...p.resources};
      for(const step of build.funding.steps) {
        if(step.type==='bank'){funds[step.giveType]-=bankTradeRate(playerId,step.giveType);funds[step.getType]++;}
        else {const gain=conversionGain(p.hand.find(c=>c.id===step.card));RESOURCES.forEach(r=>{funds[r]=Math.min(limits[r],funds[r]+(gain[r]||0));});}
      }
      RESOURCES.forEach(r=>{funds[r]-=build.cost[r]||0;});
      const payment={...(investment?.cost||{})};
      if(settlement)payment.biomass=Math.max(payment.biomass||0,Math.min(p.resources.biomass,settlement.biomass));
      return canAfford({resources:funds},payment);
    };
    const ranked=options.filter(b=>b.score>2&&keepsInvestment(b)).sort((a,b)=>b.score-a.score||aiCompareCoords(a.coord,b.coord,playerId));
    return (!yards.length?ranked[0]:ranked.find(b=>b.funding)||ranked[0])||null;
  }

  function nearestGoal(source, playerId, military) {
    const queue = [source];
    const came = new Map([[source,null]]);
    let goal = null;
    while (queue.length && !goal) {
      const current = queue.shift();
      const planet = state.planets[current];
      if (current !== source && planet && (military ? planet.owner !== null && planet.owner !== playerId : isColonySite(current) && planet.owner === null && !hasBuilding(planet))) { goal = current; break; }
      for (const next of aiMovementNeighbors(current,playerId)) if (!came.has(next)) { came.set(next,current); queue.push(next); }
    }
    if (!goal) return null;
    const path = [goal];
    while (came.get(path[0]) && came.get(path[0]) !== source) path.unshift(came.get(path[0]));
    return path;
  }

  function pathToCoord(source, goal, playerId) {
    const queue = [source];
    const came = new Map([[source,null]]);
    while (queue.length && !came.has(goal)) {
      const current = queue.shift();
      for (const next of aiMovementNeighbors(current,playerId)) if (!came.has(next)) { came.set(next,current); queue.push(next); }
    }
    if (!came.has(goal)) return null;
    const path = [goal];
    while (came.get(path[0]) && came.get(path[0]) !== source) path.unshift(came.get(path[0]));
    return path;
  }

  function aiLeaderPressure(playerId, owner) {
    if(owner===null||owner===undefined||owner===playerId)return 0;
    const top=Math.max(...state.players.map((_,id)=>calculatePrestige(id)));
    return top>calculatePrestige(playerId)&&calculatePrestige(+owner)===top?24:0;
  }

  function aiFocusedMilitaryMoves(playerId, card, groups, add) {
    const policy=maxBotPlays(playerId)?{...FOCUSED_MILITARY_POLICY,...maxBot(playerId).raid}:FOCUSED_MILITARY_POLICY,{forward}=aiFocusedMilitaryWorlds(playerId),cannotAttack=avoidsHostile(card.tag||ALL_CARDS[card.key]?.tag);
    const yard=forward&&controlledPlanets(playerId).find(([,p])=>p.cluster===forward.id&&p.upgrade==='starbase')?.[0];
    // Pick one rendezvous for incomplete groups; reciprocal merge plans would chase
    // each other. Small groups may still take a safe scoring fight before rallying.
    const partial=groups.filter(([,g])=>g[playerId].fleet%policy.maxRaid).sort((a,b)=>b[1][playerId].fleet%policy.maxRaid-a[1][playerId].fleet%policy.maxRaid
      ||(yard?travelDistance(a[0],yard)-travelDistance(b[0],yard):0)||aiCompareCoords(a[0],b[0],playerId));
    const rally=partial[0]?.[0];
    // #dormant-engine: it gathers at its Shipyard on the center world, if it has one.
    const midYard=policy.middle&&holdsEngine(playerId)?controlledPlanets(playerId).find(([,planet])=>planet.cluster===state.planets[ENGINE_COORD].cluster&&planet.upgrade==='starbase')?.[0]:null;
    for(const [source,g] of groups) {
      const f=g[playerId];
      if(!forward&&f.settler&&!(isColonySite(source)&&state.planets[source].owner===null&&!hasBuilding(state.planets[source]))) {
        for(const world of state.clusters.filter(freeWorld))
          add(source,{settler:f.settler,explorer:0,fleet:0},world.center,120,'ships',true);
      }
      const fleets=f.fleet||0;
      const minimum=policy.earlyRaidUntil===null||state.round<=policy.earlyRaidUntil?policy.minRaid:5;
      const opportunityMinimum=policy.opportunisticMin??Infinity;
      if(fleets>=Math.min(minimum,opportunityMinimum)) {
        for(const [at,other] of Object.entries(state.fleets)) {
          const defender=findDefender(at,playerId),enemy=defender===null?null:other[defender];
          if(!enemy||!fleetCount(enemy))continue;
          const opportunity=fleets>=opportunityMinimum&&(enemy.fleet||0)<=(policy.opportunisticEnemyFleets??0)
            &&(policy.opportunisticDistance===undefined||travelDistance(source,at)<=policy.opportunisticDistance);
          const targetMinimum=opportunity?Math.min(minimum,opportunityMinimum):minimum;
          if(fleets<targetMinimum)continue;
          const planet=state.planets[at],yardDefense=planet?.owner===defender&&planet.upgrade==='starbase';
          const escape=!enemy.fleet&&enemy.explorer&&state.players[defender].resources.energy>=1&&adjacentKeys(at).some(next=>!hostileAt(next,defender));
          const maximum=Math.min(fleets,policy.maxRaid),tried=new Set();
          for(let n=policy.preferFullGroup?maximum:targetMinimum;n<=maximum;n++) {
            const count=Math.min(maximum,n+policy.margin);if(tried.has(count))continue;tried.add(count);
            const hunters={settler:0,explorer:0,fleet:count};
            if(count<5&&policy.immediateSmallRaid&&travelDistance(source,at)>movementRange(hunters,card))continue;
            if(!aiCanFight(playerId,hunters,at))continue;
            const turns=Math.ceil(travelDistance(source,at)/movementRange(hunters,card));
            // #military-focused-rival: civilians alone cannot earn combat Prestige.
            const objective=enemy.fleet?24+AI_VICTORY_WORTH:-12*Math.max(1,turns);
            const value=125+objective-fleetPower(enemy)*12-(yardDefense?12:0)-(escape?(policy.escapePenalty??40):0)+(turns===1&&(enemy.fleet||!policy.onlyFleets)?policy.nowBonus||0:0)-(policy.onlyFleets&&!enemy.fleet?40:0)-turns*policy.distancePenalty-count*policy.countPenalty;
            if(add(source,hunters,at,value,'ships',cannotAttack,policy.maxRisk,count<5&&policy.immediateSmallRaid))break;
          }
        }
      }
      const spare=fleets%policy.maxRaid;
      if(!spare)continue;
      if(midYard) {
        if(source!==midYard)add(source,{settler:0,explorer:0,fleet:spare},midYard,policy.rallyScore,'ships',true);
      } else if(rally&&rally!==source) {
        const waiting=state.fleets[rally][playerId].fleet%policy.maxRaid;
        add(source,{settler:0,explorer:0,fleet:Math.min(spare,policy.maxRaid-waiting)},rally,policy.rallyScore,'ships',true);
      } else if(partial.length===1&&yard&&source!==yard) {
        add(source,{settler:0,explorer:0,fleet:spare},yard,policy.returnScore,'ships',true);
      }
    }
  }

  function chooseAiMove(playerId, card = {}, routeCache = new Map()) {
    if(!operationAllowed(playerId,true))return null;
    const p=state.players[playerId],maxbot=maxBotPlays(playerId),habits=maxbot?maxBot(playerId):MAXBOT_POLICY,military=p.strategy==='military'||maxBotWar(playerId),expansion=maxbot||p.strategy==='expansion',economy=maxbot||['economy','market'].includes(p.strategy);
    const groups=Object.entries(state.fleets).filter(([,g])=>fleetCount(g[playerId]));
    const targets=[],defense=aiColonyDefense(playerId),posting=habits.post && state.round>=habits.postFrom;
    const yards=posting?Object.entries(state.planets).filter(([,q])=>q.owner!==null&&q.owner!==playerId&&q.upgrade==='starbase').map(([at])=>at):[];
    const add=(source,moving,goal,value,moveGroup,cannotAttack,maxRisk=Infinity,immediateOnly=false)=>{
      if (source===goal) return;
      cannotAttack=cannotAttack||avoidsHostile(null,moving);
      // A leader owning and occupying the same hex is one target, not two bonuses.
      value+=moveGroup==='ships'?(p.strategy==='militaryFocused'?FOCUSED_MILITARY_POLICY.leaderPressure:1)*Math.max(aiLeaderPressure(playerId,state.planets[goal]?.owner),0,...Object.keys(state.fleets[goal]||{}).map(owner=>aiLeaderPressure(playerId,+owner))):0;
      const range=movementRange(moving,card),path=aiPath(source,goal,playerId,moving,cannotAttack,range,routeCache);
      if (!path?.length) return;
      const segment=[];let spent=0,previous=source;
      for(const at of path){const cost=portalExit(previous)===at?PORTAL_MOVEMENT_COST:1;if(spent+cost>range)break;segment.push(at);spent+=cost;previous=at;if(hostileAt(at,playerId))break;}
      if(!segment.length)return;
      while(segment.length&&!canJoinFleet(segment.at(-1),playerId,moving,source))segment.pop();
      if(!segment.length)return;
      const destination=segment[segment.length-1],pathCost=pathMovementCost(source,path);
      if(maxbot&&habits.noYards&&moving.fleet&&destination!==goal&&hostileAt(destination,playerId)&&!Object.entries(state.fleets[destination]||{}).some(([owner,other])=>+owner!==playerId&&other.fleet))value-=habits.noYards;
      if(immediateOnly&&(pathCost>range||destination!==goal))return;
      const threatRange=p.strategy==='militaryFocused'?(FOCUSED_MILITARY_POLICY.enemyRange||3):3;
      const risk=moveGroup==='ships'?aiThreat(playerId,moving,destination,source,threatRange):0;
      const current=moveGroup==='ships'?aiThreat(playerId,moving,source,source,threatRange):0;
      if(risk>maxRisk)return;
      if (moving.settler && risk>.6 && risk>=current) return;
      const home=defense.find(d=>d.coord===source&&d.attackers),remaining=(state.fleets[source]?.[playerId]?.fleet||0)-(moving.fleet||0);
      const leaveCenter=maxbot&&source===ENGINE_COORD&&moving.fleet&&remaining<maxBotMidGuard(playerId)?habits.midStay:0;
      const abandon=leaveCenter+(home&&remaining<home.attackers+1&&home.guards>=home.attackers+1?80:0);
      const target={source,destination,moveGroup,units:fleetGroup(moving,moveGroup),score:value-2*Math.ceil(pathCost/range)+(pathCost<=range?4:0)-risk*(moving.settler?55:35)-abandon,goal};
      targets.push(target);return target;
    };
    if(p.strategy==='militaryFocused')aiFocusedMilitaryMoves(playerId,card,groups,add);
    // #maxbot: in its late offensive MaxBot also gathers Destroyers and hunts enemy ones, weighed against its captures.
    if(maxBotWar(playerId)&&maxBot(playerId).raids!==null)aiFocusedMilitaryMoves(playerId,card,groups.filter(([,g])=>g[playerId].fleet&&!g[playerId].settler),(source,moving,goal,value,...rest)=>add(source,moving,goal,value+maxBot(playerId).raids,...rest));
    if(p.strategy!=='militaryFocused')for (const [source,g] of groups) {
      const f=g[playerId],ships=fleetGroup(f,'ships'),explorers=fleetGroup(f,'explorer');
      // 33.38 #movement: Destroyers may leave their Settlers behind, but only Settlers that are
      // safe on their own; with no Settler here the hunters are simply all the Destroyers.
      const settlersSafe=f.settler && f.fleet && aiThreat(playerId,{settler:f.settler,explorer:0,fleet:0},source,source)<=.3;
      // 34.39 #combat: on an enemy center this group can capture, one Destroyer stays with the Settler.
      const guard=f.settler && canCaptureAt(source,playerId) || habits.siegeFirst && f.fleet && maxBotSieges(playerId).includes(source) ? 1 : 0;
      const hunters=f.fleet>guard && (!f.settler || guard || settlersSafe) ? {settler:0,explorer:0,fleet:f.fleet-guard} : null;
      const danger=aiThreat(playerId,ships,source,source);
      if (f.fleet) for (const d of defense.filter(d=>d.needed&&d.coord!==source)) {
        const held=defense.find(x=>x.coord===source&&x.attackers),spare=held?Math.max(0,f.fleet-held.attackers-1):f.fleet;
        if (!spare) continue;
        const reinforcing={settler:0,explorer:0,fleet:Math.min(spare,d.needed)};
        // Use the retreat threshold on the combined defense too. Sending the same
        // insufficient force back after withdrawing only wastes another Move.
        if(aiThreat(playerId,reinforcing,d.coord,source)>.6)continue;
        add(source,reinforcing,d.coord,100,'ships',false);
      }
      // A Settler and a Destroyer can be built and land in one round, so a stack leaves one Destroyer on each open Colony near an enemy Shipyard.
      if (posting && f.fleet>1) for (const d of defense) if (!d.guards && !d.needed && d.coord!==source && yards.some(yard=>travelDistance(yard,d.coord)<=8))
        add(source,{settler:0,explorer:0,fleet:1},d.coord,habits.post,'ships',true);
      // #dormant-engine: Destroyers go to guard the center world it holds.
      if (maxbot && f.fleet && source!==ENGINE_COORD && !hostileAt(ENGINE_COORD,playerId)) {
        const missing=maxBotMidGuard(playerId)-(state.fleets[ENGINE_COORD]?.[playerId]?.fleet||0);
        if(missing>0)add(source,{settler:0,explorer:0,fleet:Math.min(f.fleet,missing)},ENGINE_COORD,habits.midHold,'ships',true);
      }
      if (fleetCount(ships) && danger>.6) {
        // Retreat is a normal Move. Prefer a defended hex or merging with allies.
        for (const destination of reachableFrom(source,playerId,movementRange(ships,card),false,ships)) {
          if (hostileAt(destination,playerId) || aiThreat(playerId,ships,destination,source)>=danger-.3) continue;
          const allied=state.fleets[destination]?.[playerId]?.fleet||0;
          const owned=state.planets[destination]?.owner===playerId;
          add(source,ships,destination,63+allied*3+(owned?3:0),'ships',true);
        }
      }
      if (hunters) for (const [at,other] of groups) {
        const ally=other[playerId];
        if (at===source || !(ally.fleet||ally.settler)) continue;
        const enemies=Object.entries(state.fleets).flatMap(([coord,fs])=>Object.entries(fs).filter(([id,x])=>+id!==playerId&&x.fleet).map(([,x])=>({coord,fleet:x.fleet})));
        const needsMass=enemies.some(x=>x.fleet>=(f.fleet||0));
        const escort=ally.settler && aiThreat(playerId,ally,at,at)>.3;
        if (escort || needsMass && ally.fleet && !ally.settler) add(source,hunters,at,escort?52:military?39:32,'ships',true);
      }
      if (f.settler && !(isColonySite(source) && (state.planets[source].owner===null||canCaptureAt(source,playerId)))) {
        // A Settler without an escort goes to its Destroyers, which come to meet it, for a capture. Founding on a free world is worth more.
        if (habits.joinFleet && !f.fleet) for (const [at,other] of groups) if (other[playerId].fleet) {
          add(source,ships,at,habits.joinFleet,'ships',true);
          add(at,{settler:0,explorer:0,fleet:other[playerId].fleet},source,habits.joinFleet-6,'ships',true);
        }
        for (const c of state.clusters.filter(c=>aiColonyTarget(playerId,c))) {
          const planet=state.planets[c.center];
          const capture=planet.owner!==null;
          // A capture needs a Destroyer on the center too: one moving with the Settler or already waiting there.
          if (capture && !ships.fleet && !captureFleetAt(c.center,playerId)) continue;
          if (capture && !military && state.round<habits.captureAnyRound && !(state.dormantEngine&&c.center===ENGINE_COORD) && !aiLeaderPressure(playerId,planet.owner)&&calculatePrestige(planet.owner)<victoryTarget()*.8 && state.clusters.some(freeWorld)) continue;
          if (groups.some(([at,other])=>at!==source&&other[playerId].settler&&travelDistance(at,c.center)<travelDistance(source,c.center))) continue;
          const plan=add(source,ships,c.center,42+(expansion?5:0)+(capture?(military?8:2)+habits.capture:habits.settleMove)+maxBotWorld(playerId,c,capture),'ships',avoidsHostile(card.tag||ALL_CARDS[card.key]?.tag));
          if(plan){
            const path=aiPath(source,c.center,playerId,ships,avoidsHostile(card.tag||ALL_CARDS[card.key]?.tag,ships),movementRange(ships,card),routeCache);
            const turns=Math.ceil(pathMovementCost(source,path)/movementRange(ships,card));
            plan.colonyCapture=capture;
            if(capture)plan.score-=4*Math.max(0,turns-1);
            else if(plan.destination===c.center&&aiThreat(playerId,ships,c.center,source)<=.3){
              const income=aiIncome(playerId),limits=resourceLimits(playerId);
              const forecast={...p,resources:Object.fromEntries(RESOURCES.map(r=>[r,Math.min(limits[r],p.resources[r]+income[r])]))};
              // This forecast chooses a route only; actual actions still pay from stock.
              plan.readySettlement=p.hand.some(order=>ALL_CARDS[order.key].order==='colonize'&&aiFundingPlan(forecast,card.id,{biomass:colonyTerms(ALL_CARDS[order.key].tag,false).biomass}));
            }
          }
        }
      } else if (hunters && hunters.fleet>=habits.groupMin) {
        for (const [at,other] of Object.entries(state.fleets)) {
          const enemy=Object.entries(other).find(([id,fleet])=>+id!==playerId&&fleetCount(fleet));if (!enemy) continue;
          const [owner,fleet]=enemy,canEscape=fleet.explorer && state.players[owner].resources.energy>=fleet.explorer;
          // Civilians that can leave score nothing; a Destroyer beside them stays and scores.
          if (canEscape && !fleet.fleet || !aiCanFight(playerId,hunters,at)) continue;
          add(source,hunters,at,(military?39:29)+(fleet.fleet?AI_VICTORY_WORTH:0),'ships',avoidsHostile(card.tag||ALL_CARDS[card.key]?.tag));
        }
        if (countPlacedShips(playerId,'settler')||habits.siegeFirst&&military) for (const c of state.clusters.filter(c=>aiColonyTarget(playerId,c)&&!freeWorld(c))) {
          if(habits.siegeFirst&&maxBotSieges(playerId).includes(c.center))continue;
          add(source,hunters,c.center,(military?26:22)+habits.siege+maxBotWorld(playerId,c,true),'ships',avoidsHostile(card.tag||ALL_CARDS[card.key]?.tag));
        }
      }
      if (f.explorer && aiRelicsRemain()) {
        const here=state.planets[source];
        if (here?.special==='relic' && relicKnown(state.clusters[here.cluster],playerId)) continue;
        const known=state.clusters.filter(c=>relicKnown(c,playerId)).map(relicCoordInCluster).filter(Boolean);
        const goals=known;
        for (const goal of goals) {
          if (groups.some(([at,other])=>at!==source&&other[playerId].explorer&&travelDistance(at,goal)<travelDistance(source,goal))) continue;
          add(source,explorers,goal,known.length?(maxbot&&(!maxBotWarehouse(playerId)||habits.relicMove>56)?habits.relicMove:economy?44:39):29,'explorer',true);
        }

      }
    }
    const readySettlement=targets.some(t=>t.readySettlement&&t.score>0);
    return targets.filter(t=>t.score>0&&(!readySettlement||!t.colonyCapture||t.destination===t.goal)).sort((a,b)=>b.score-a.score||aiCompareCoords(a.source,b.source,playerId)||aiCompareCoords(a.goal,b.goal,playerId))[0]||null;
  }

  function aiPlayCard(player, card) {
    removeHandCard(player,card.id);
  }

  // The practice rivals build at home using their own cards and resources, then hand off the turn.
  // Keeping them on their starting worlds leaves the guided neutral world and relic route open.
  function runTutorialRivalOperation(id) {
    if (canEndOperationsTurn(id)) return endOperationsTurn(id);
    const player = state.players[id], home = aiHomeCluster(id);
    const construct = player.hand.find(card => card.key === 'construct');
    if (home && construct) {
      const kinds = home.coords.some(coord => state.planets[coord].upgrade === 'harvester')
        ? ['starbase', 'harvester'] : ['harvester'];
      for (const kind of kinds) {
        if (kind === 'starbase' && home.coords.some(coord => state.planets[coord].upgrade === kind)) continue;
        const cost = STRUCTURES[kind].cost;
        const site = home.coords.find(coord => canBuildStructureAt(id, coord, kind));
        if (site && aiUseResources(player, construct.id, cost) && performConstructOrder(id, site, kind, construct)) return;
      }
    }
    return passOperations(id);
  }

  function aiCanExcavate(seat) {
    return state.relicRow.length>0&&state.players[seat].hand.some(c=>['probe','excavate'].includes(c.key))
      &&Object.entries(state.planets).some(([coord,planet])=>planet.special==='relic'&&state.fleets[coord]?.[seat]?.explorer&&relicKnown(state.clusters[planet.cluster],seat));
  }
  // Where a bot looks for a relic world, once it knows of none.
  function aiProbeOrigin(id, card) {
    return Object.keys(state.fleets).sort((a,b)=>aiCompareCoords(a,b,id)).find(coord=>probeRelic(id,coord,card.id,true)&&!state.clusters.some(c=>relicKnown(c,id)&&relicCoordInCluster(c)));
  }
  function aiPlaysSpecial(card) {
    const def=ALL_CARDS[card.key];
    return !def.relicAbility&&!def.effect?.bankRate&&def.order==='special'&&Boolean(RELIC_CARDS[card.key]||def.effect);
  }
  // The lane a bot picks. Each test matches what runAiOperation then plays, so it never takes a turn it cannot use.
  function parallelBotLane(seat) {
    return withParallelSeat(seat,()=>{
      const player=state.players[seat];
      const construct=aiConstructCard(player);
      const build=construct&&chooseAiBuild(seat);
      const usefulAction=player.hand.some(card=>{
        const def=ALL_CARDS[card.key];
        return def.effect?.draw||def.effect?.allocate||def.effect?.limits||def.effect?.prestige
          ||def.order==='colonize'&&findColonizeTarget(seat)
          ||def.order==='improve'&&chooseAiImprove(seat)
          ||def.order==='terraform'&&chooseAiTerraform(seat)
          ||card.key==='probe'&&aiProbeOrigin(seat,card);
      });
      const skipped=state.parallelTurns.emptyLanes[seat]||[];
      const lanes=maxBotPlays(seat)?maxBot(seat).lanes:0;
      if(!skipped.includes('action')&&(usefulAction||build?.funding||lanes&&(aiCanExcavate(seat)||relicOperations(seat).some(a=>!movementRelic(a.ability)&&relicAiValue(seat,a)>0))))return 'action';
      if(!skipped.includes('move')&&(bestAiMove(seat)||player.hand.some(card=>movementOperation(ALL_CARDS[card.key])&&ALL_CARDS[card.key].relicAbility)))return 'move';
      if(lanes>1&&!skipped.includes('action')&&player.hand.some(card=>player.deck.length+player.discard.length>0&&(canOrderDraw(seat,card.id)||canConstructDraw(seat,card.id))||aiPlaysSpecial(card)))return 'action';
      return 'buy';
    },'action');
  }

  function bestAiMove(id) {
    const plans=new Map(),routes=new Map();
    return state.players[id].hand.filter(card=>ALL_CARDS[card.key].order==='move').map(card=>{
      const key=JSON.stringify([card.key,Boolean(card.upgraded),card.tag||null]);
      if(!plans.has(key))plans.set(key,chooseAiMove(id,card,routes));
      return {card,move:plans.get(key)};
    }).filter(result=>result.move).sort((a,b)=>b.move.score-a.move.score)[0];
  }

  function runParallelAiMove(id) {
    if(runAiRelic(id))return;
    const best=bestAiMove(id);
    if(!best){finishParallelSeat(id);return;}
    if(!performMoveOrder(id,best.move.source,best.move.destination,best.card,{
      tag:ALL_CARDS[best.card.key].tag,moveGroup:best.move.moveGroup,units:best.move.units
    }))finishParallelSeat(id);
  }

  function runAiOperation() {
    if (!headless || options.browserPolicy !== true) {
      if (state.pendingCombat || state.phase !== 'operations' || state.activePlayer === ME || state.winner !== null) return;
    } else if (state.pendingCombat || state.phase !== 'operations' || state.winner !== null) return;
    if (overflowPlayer()>=0) return;
    if (TUTORIAL) { runTutorialRivalOperation(state.activePlayer); return; }
    if (state.pendingRelic) {runAiRelic(state.activePlayer,true);return;}
    if (state.pendingConsortium) {runAiConsortium();return;}
    if (state.pendingConstruct) {aiSecondConstruct(state.activePlayer);return;}
    if (state.pendingTerraform) {aiSecondTerraform(state.activePlayer);return;}
    if (state.pendingColonyBuild) {aiColonyBuild(state.activePlayer);return;}
    const id=state.activePlayer,p=state.players[id];
    aiManageStorage(id);
    if(aiTryExchange(id))return;
    const colonyRank=c=>{const t=colonyTerms(ALL_CARDS[c.key].tag,false);return (t.keepSettler?10:0)+aiPoints(t.prestige)*3-t.biomass;};
    const colonize=p.hand.filter(c=>ALL_CARDS[c.key].order==='colonize').sort((a,b)=>colonyRank(b)-colonyRank(a))[0];
    const target=findColonizeTarget(id);
    if (colonize&&target) {
      const cost={biomass:colonyTerms(ALL_CARDS[colonize.key].tag,state.planets[target].owner!==null).biomass};
      if (aiUseResources(p,colonize.id,cost)&&applyColonizeOrder(id,target,colonize)) return;
    }
    // Pure-gain orders first: permanent Prestige, permanent capacity, and big draws.
    const boost=(maxBotPlays(id)&&p.hand.find(c=>c.key==='foldedWarehouse'))||p.hand.find(c=>{const effect=ALL_CARDS[c.key].effect;return effect&&(effect.prestige||effect.limits||effect.allocate||effect.draw>=2);});
    if (boost&&resolveCardEffect(id,boost,ALL_CARDS[boost.key],ALL_CARDS[boost.key].effect.allocate?aiModuleAllocation(id,ALL_CARDS[boost.key].effect.allocate):null)) return;
    if (aiPlayMapCard(id)) return;
    const excavation=p.hand.find(c=>['probe','excavate'].includes(c.key));
    if (excavation) {
      const site=Object.entries(state.planets).find(([coord,planet])=>planet.special==='relic'&&state.fleets[coord]?.[id]?.explorer&&relicKnown(state.clusters[planet.cluster],id));
      if (site&&state.relicRow.length) {
        const affinity=maxBotPlays(id)?maxBot(id).affinity:p.strategy==='military'?'Military':p.strategy==='expansion'?'Exploration':'Settlement';
        const value=c=>aiCardUtility(id,c.key)+(ALL_CARDS[c.key].affinity===affinity?3:0);
        const reward=[...state.relicRow].sort((a,b)=>value(b)-value(a)||a.id.localeCompare(b.id))[0];
        if (excavate(id,site[0],excavation.id,reward.id)) return;
      }
    }
    const probe=p.hand.find(c=>c.key==='probe');
    if (probe) {
      const origin=aiProbeOrigin(id,probe);
      if (origin && probeRelic(id,origin,probe.id)) return;
    }
    if(runAiRelic(id))return;
    aiRespondToTrades(id);
    const best=operationAllowed(id,true)?bestAiMove(id):null;
    const construct=aiConstructCard(p),build=construct&&chooseAiBuild(id);
    const moveNow=()=>best&&performMoveOrder(id,best.move.source,best.move.destination,best.card,{tag:ALL_CARDS[best.card.key].tag,moveGroup:best.move.moveGroup,units:best.move.units});
    if (best&&(!build?.funding||best.move.score>=build.score)&&moveNow()) return;
    if (build&&aiUseResources(p,construct.id,constructionCost(id,build.coord,build.kind,build.discount))&&performConstructOrder(id,build.coord,build.kind,construct)) {if(state.pendingConstruct)aiSecondConstruct(id);return;}
    if(state.parallelTurns?.waits[id])return;
    if (best&&p.hand.some(c=>c.id===best.card.id)&&moveNow()) return;
    const special=p.hand.find(aiPlaysSpecial);
    if (special) {
      if (ALL_CARDS[special.key].tag==='surge') {
        // Preserve the recorded AI-specific Surge effect while changing policy.
        const gain={};controlledPlanets(id).filter(([,p])=>true).slice(0,3).forEach(([,planet])=>{gain[planet.type]=(gain[planet.type]||0)+1;});
        const result=addResources(p,gain);aiPlayCard(p,special);completeAction(id,`${p.name} triggered an Industrial Surge.${overflowNote(result)}`);
      } else {const def=ALL_CARDS[special.key];resolveHumanSpecial(special,def,id,def.tag==='alienCradle'?aiStorageAllocation(id,RELIC_STORAGE_POINTS,{biomass:2}):def.effect?.allocate?aiModuleAllocation(id,def.effect.allocate):def.effect?.trashStarters?aiArchivePurgeChoice(id,def.effect.trashStarters):null);if (state.pendingConsortium)runAiConsortium();}
      return;
    }
    const alternateDraw=p.hand.find(c=>canOrderDraw(id,c.id));
    if(alternateDraw && p.deck.length+p.discard.length>0 && useOrderDraw(id,alternateDraw.id))return;
    // Use the draw-only order after useful builds and movement, then reassess next turn.
    const drawOnly=p.hand.find(c=>canConstructDraw(id,c.id));
    if(drawOnly && p.deck.length+p.discard.length>0 && useConstructDraw(id,drawOnly.id))return;
    if (aiStockpile(id)) {runAiOperation();return;}
    aiManageStorage(id);
    if (aiOfferTrade(id)) return;
    if(canEndOperationsTurn(id))endOperationsTurn(id);else passOperations(id);
  }

  function startBuyPhase() {
    state.phase = 'buy';
    const player = state.players[state.activePlayer];
    player.buyStartDiscardIds = player.discard.map(card => card.id);
    player.buyStartInPlayIds = player.inPlay.map(card => card.id);
    player.buyStartHandIds = player.hand.map(card => card.id);
    player.buyStartMilitaryIds = player.military.map(card => card.id);
    clearAction();
    startBuyTurn();
  }

  function startBuyTurn() {
    turnSerial += 1;
    const player = state.players[state.activePlayer];
    state.turnStage = state.activePlayer === ME ? 'buy' : 'ai-buy';
    appendHistory(`${player.name} began a Buy turn.`,{kind:'turn',actor:state.activePlayer});
    if (state.activePlayer === ME) {
      captureHumanTurn(`Buy turn in Round ${state.round}`);
      if (!headless) switchTab('market');
    }
    render();
    saveGame();
    if (state.activePlayer === ME && autoSkipBuy()) return;
    if (state.activePlayer !== ME) scheduleAiTurn('buy', runAiBuy, 550);
  }

  function nextBuyPlayer() {
    if (state.phase !== 'buy' || overflowPlayer() >= 0) return;
    state.players[state.activePlayer].bankExchangeResources=[];
    if(state.parallelTurns){finishParallelSeat(state.activePlayer);return;}
    state.phase = 'operations';
    nextOperationsPlayer();
  }

  function buyCard(playerId, source, indexOrKey) {
    if (!tutorialAllows(playerId, 'buy', { kind: source === 'market' ? state.market[indexOrKey]?.key : indexOrKey })) return false;
    const player = state.players[playerId];
    // Besides the market, the Upgrades tray sells Capacity Modules, Move I and Construct I.
    if (source === 'capacity') return indexOrKey === 'capacityModule' && buyCapacity(playerId);
    if (source === 'starter') return buyStarter(playerId,indexOrKey);
    if (!['market','catalog'].includes(source) || source==='catalog'&&!catalogMarketEnabled() || state.phase !== 'buy' || state.activePlayer !== playerId) return false;
    const card = source==='catalog'?marketOffers().find(c=>c.key===indexOrKey):state.market[indexOrKey];
    if (!card) return false;
    const definition = ALL_CARDS[card.key];
    if (!payCost(player,purchaseCost(player,card.key))) return false;
    // Rules #market: the bought slot refills in place from its own tier's deck, or stays empty.
    const refill = state.marketDecks[marketTier(card.key)], visible=state.market.findIndex(c=>c.id===card.id);
    if (visible>=0) { if (refill.length) state.market.splice(visible,1,refill.pop()); else state.market.splice(visible,1); }
    else { const at=refill.findIndex(c=>c.id===card.id); if(at<0)throw Error('Catalog stock changed');refill.splice(at,1); }
    // Rules #buy: a military card joins your military deck; any other card enters discard.
    if (definition.military) gainMilitaryCard(player,card);
    else gainCard(player,card);
    player.bought += 1;
    player.cardsPurchased = (player.cardsPurchased || 0) + 1;
    player.buyDiscountEach = 0;
    if (player.buyHubDiscounts > 0) player.buyHubDiscounts -= 1;
    if (definition.gainPrestige) awardCardPrestige(playerId,card.key,definition.gainPrestige);
    logEvent(`${player.name} acquired ${definition.name}${definition.military ? ' for its military deck' : ''}${definition.gainPrestige ? ` and gained ${definition.gainPrestige} permanent Prestige` : ''}.`);
    queueTurnAutomation();
    return true;
  }

  function applyBuyEffect(player, definition) {
    // #buy: purchases are unlimited; Procurement Hub discounts one purchase.
    if (definition.buyEffect === 'hubDiscount') player.buyHubDiscounts = (player.buyHubDiscounts || 0) + 1;
    if (definition.buyEffect === 'discountEach') player.buyDiscountEach = 1;
  }

  function useBuyEffect(cardId, playerId = 0) {
    if (TUTORIAL && playerId === ME) return false;
    const player = state.players[playerId];
    const card = player.hand.find(c=>c.id===cardId);
    const definition = card && ALL_CARDS[card.key];
    if (!definition?.buyEffect || state.phase !== 'buy' || state.activePlayer !== playerId) return;
    applyBuyEffect(player, definition);
    removeHandCard(player,card.id);
    logEvent(`${player.name} activated ${definition.name} during Buy.`);
    queueTurnAutomation();
    render(); saveGame();
  }

  // Rules #buy: trash a card that was in your hand, discard, battle deck or in play when your Buy turn
  // began and is still there. Cards gained, drawn, discarded or put in play during this
  // Buy are ineligible. Saves from before hand trashing have no buyStartHandIds.
  const TRASH_PILES = ['discard','inPlay','hand'];
  const BUY_START_IDS = { discard: 'buyStartDiscardIds', inPlay: 'buyStartInPlayIds', hand: 'buyStartHandIds' };
  function trashEligible(player, card, pile) {
    return (player[BUY_START_IDS[pile]] || []).includes(card.id);
  }
  // Battle cards can go too, starting ones included, while the faction owns more than a battle's draw.
  // One bought this round counts toward that but cannot go yet; one trashed no longer does.
  function battleTrashBlock(player) {
    return battleStarters(player.id).length + player.military.length <= BATTLE_DRAW ? 'Four card minimum' : '';
  }
  function battleTrashPile(player) {
    return [...battleStarters(player.id), ...player.military.filter(card => militaryCardAvailable(card) && !militaryBoughtThisRound(card) && (player.buyStartMilitaryIds || []).includes(card.id))];
  }
  function trashableBattleCards(player) {
    return battleTrashBlock(player) ? [] : battleTrashPile(player);
  }
  function trashEligibleCards(player) {
    return [...TRASH_PILES.flatMap(pile => player[pile].filter(card => trashEligible(player, card, pile))), ...trashableBattleCards(player)];
  }
  function trashBattleCard(player, card) {
    if (player.military.includes(card)) player.military.splice(player.military.indexOf(card), 1);
    else (player.trashedBattleCards ||= []).push(card.id);
    player.leavingBattleCards = [...leavingBattleCards(player.id), { key: card.key, round: state.round }];
  }
  function decommission(playerId, cardId, resource) {
    if (TUTORIAL && playerId === ME) return false;
    const player = state.players[playerId];
    if (!player || overflowPlayer() >= 0 || !RESOURCES.includes(resource) || state.phase !== 'buy' || state.activePlayer !== playerId || player.resources[resource] < 3) return false;
    const pile = TRASH_PILES.find(name => player[name].some(card => card.id === cardId && trashEligible(player, card, name)));
    const battleCard = pile ? null : trashableBattleCards(player).find(card => card.id === cardId);
    if (!pile && !battleCard) return false;
    const card = battleCard || player[pile].find(card => card.id === cardId);
    if (battleCard) trashBattleCard(player, battleCard);
    else player[pile].splice(player[pile].indexOf(card), 1);
    player.resources[resource] -= 3;
    logEvent(`${player.name} trashed ${(ALL_CARDS[card.key] || MILITARY_CARDS[card.key]).name}${battleCard ? ' from its battle deck' : ''} for 3 ${RESOURCE_NAMES[resource]}.`);
    queueTurnAutomation();
    return true;
  }

  function upgradeStarter(playerId,cardId,resource) {
    const player=state.players[playerId];
    if(!canManageResources(playerId)||state.activePlayer!==playerId||state.phase!=='buy'||!RESOURCES.includes(resource))return false;
    const card=[...player.hand,...player.discard,...player.inPlay].find(c=>c.id===cardId);
    if(!card?.starter||!['move','construct'].includes(card.key)||starterLevel(card)>=3||player.resources[resource]<upgradePrice(card))return false;
    if (!tutorialAllows(playerId, 'upgrade', { card, kind: card.key })) return false;
    const price=upgradePrice(card),level=starterLevel(card)+1;
    player.resources[resource]-=price;card.upgraded=true;card.level=level;
    logEvent(`${player.name} upgraded ${ALL_CARDS[card.key].name} to level ${level===3?'III':'II'} for ${price} ${RESOURCE_NAMES[resource]}.`);
    queueTurnAutomation();
    return true;
  }

  // Once a faction has the Prestige to win, the game ends with this round: only a card that scores at once still counts.
  function aiLastBuy(id) {
    const p=state.players[id];
    for(;;) {
      const choice=marketOffers().map((card,index)=>({index,key:card.key,points:ALL_CARDS[card.key].gainPrestige||0,bank:bankPlanForCost(p,purchaseCost(p,card.key),{})}))
        .filter(x=>x.points>0&&x.bank).sort((a,b)=>b.points-a.points||a.bank.length-b.bank.length)[0];
      if(!choice||!choice.bank.every(t=>bankTrade(id,t.giveType,t.getType))||!buyCard(id,catalogMarketEnabled()?'catalog':'market',catalogMarketEnabled()?choice.key:choice.index))break;
    }
    nextBuyPlayer();
  }
  function runAiBuy() {
    if (TUTORIAL) { nextBuyPlayer(); return; }
    const id=state.activePlayer,p=state.players[id];
    if(maxBotPlays(id)&&maxBot(id).holdMoves)aiStockpile(id);
    while (aiTryExchange(id)) {}
    if(maxBotPlays(id)&&maxBot(id).finish&&aiPointsLeft()<=0){aiLastBuy(id);return;}
    const closing=maxBotPlays(id)&&maxBot(id).finish&&aiInvestmentHorizon()<=1;
    for(const card of p.hand.filter(card=>canPlayKeepers(id,card))) {
      const purchase=relicOperations(id,card.id).sort((a,b)=>aiBuyValue(id,b.key)-aiBuyValue(id,a.key))[0];
      if(purchase)applyRelicAction(id,purchase);
    }
    const reserve=aiReserves(id);
    for (const card of p.hand.filter(c=>ALL_CARDS[c.key].buyEffect)) {applyBuyEffect(p,ALL_CARDS[card.key]);removeHandCard(p,card.id);logEvent(`${p.name} activated ${ALL_CARDS[card.key].name} during Buy.`);}
    const surplus=()=>[...RESOURCES].sort((a,b)=>(p.resources[b]-reserve[b])-(p.resources[a]-reserve[a]));
    const yard=controlledPlanets(id).some(([,p])=>p.upgrade==='starbase');
    // Upgrade the real current level, including II -> III in hand, discard or play.
    const immediate=aiImmediateProtection(id);
    const preservesPayment=choice=>{
      if (!choice.bank) return false;
      const funds={...p.resources},cost=purchaseCost(p,choice.key);
      for (const trade of choice.bank) {funds[trade.giveType]-=bankTradeRate(id,trade.giveType);funds[trade.getType]+=1;}
      const savings=aiBuyInvestment(id);
      const keep=savings?.saving&&savings.key!==choice.key?savings.cost:maxBotCloses(id,choice.key)?{}:immediate;
      return RESOURCES.every(r=>funds[r]-(cost[r]||0)>=Math.min(keep[r]||0,p.resources[r]));
    };
    const marketChoices=()=>marketOffers().map((card,index)=>({source:catalogMarketEnabled()?'catalog':'market',index,key:card.key})).filter(x=>!closing||!ALL_CARDS[x.key].military).map(x=>({...x,score:aiBuyValue(id,x.key),bank:bankPlanForCost(p,purchaseCost(p,x.key),maxBotCloses(id,x.key)?{}:immediate)})).filter(x=>x.score>0&&preservesPayment(x)).sort((a,b)=>b.score-a.score||a.bank.length-b.bank.length);
    const purchase=choice=>choice&&choice.bank.every(t=>bankTrade(id,t.giveType,t.getType))&&buyCard(id,choice.source,choice.source==='catalog'?choice.key:choice.index);
    const horizon=aiPointsLeft();
    for(let n=0;n<2&&!closing&&aiWantsRoom(id)&&!maxBotCloserPlan(id);n++)if(!buyCapacity(id))break;
    const early=marketChoices()[0];
    const established=aiCards(id).some(c=>c.starter&&c.key==='construct'&&starterLevel(c)>=2);
    const openingMoveNeeded=()=>p.strategy==='militaryFocused'&&!aiFocusedMilitaryWorlds(id).forward
      &&(FOCUSED_MILITARY_POLICY.moveBeforeSettler||countPlacedShips(id,'settler')>0)
      &&aiCards(id).filter(c=>c.starter&&c.key==='move'&&starterLevel(c)>=2).length<FOCUSED_MILITARY_POLICY.openingMoves;
    if((yard&&established||early&&maxBotOpeningCard(id,early.key))&&early&&early.score>=18&&!(p.strategy==='militaryFocused'&&FOCUSED_MILITARY_POLICY.deferOpeningBuys&&openingMoveNeeded()))purchase(early);
    if((established||aiPrestigeEngine(id,aiTargetCard(id)?.key)||maxBotPlays(id)&&maxBot(id).repeatPrestige&&maxBotRepeats(aiTargetCard(id)?.key))&&!openingMoveNeeded())aiCapacityForTarget(id);
    for(let n=0;yard&&n<4&&horizon>3&&!(maxBotPlays(id)&&state.round<maxBot(id).upgradeRound);n++) {
      const savings=aiBuyInvestment(id),keep=savings?.saving?savings.cost:immediate;
      const candidates=[...p.hand,...p.discard,...p.inPlay].filter(c=>c.starter&&starterLevel(c)<3&&!(c.key==='move'&&maxBotPlays(id)&&maxBot(id).shipUpgrades&&!Object.keys(SHIP_STATS).some(type=>countPlacedShips(id,type))));
      const rank=c=>maxBotPlays(id)&&maxBot(id).moveFirst?(c.key==='move'?50:20)+(starterLevel(c)===2?10:0):openingMoveNeeded()&&c.key==='move'&&starterLevel(c)===1&&aiCards(id).some(c=>c.key==='construct'&&c.upgraded)?60:starterLevel(c)===2?40:c.key==='construct'&&!aiCards(id).some(c=>c.key==='construct'&&c.upgraded)?45:c.key==='construct'?25:20;
      const upgrade=candidates.sort((a,b)=>rank(b)-rank(a)||a.id.localeCompare(b.id)).find(c=>RESOURCES.some(r=>p.resources[r]>=upgradePrice(c)+(keep[r]||0)));
      if(!upgrade)break;
      const resource=surplus().find(r=>p.resources[r]>=upgradePrice(upgrade)+(keep[r]||0));
      if(!upgradeStarter(id,upgrade.id,resource))break;
    }
    // 31.36: then raise the limits the target market card needs (cheap starter upgrades come first).
    aiCapacityForTarget(id);
    while(state.market.length){while(aiTryExchange(id)){}const choice=marketChoices()[0];if(maxBotPlays(id)&&choice&&choice.score<maxBot(id).buyFloor||!purchase(choice))break;}
    const kept=maxBotPlays(id)?maxBot(id):MAXBOT_POLICY;
    for (let n=0;n<2;n++) {
      const cards=aiCards(id),moves=aiOrderCount(id,'move'),constructs=aiOrderCount(id,'construct'),colonize=aiOrderCount(id,'colonize'),excavateCount=aiOrderCount(id,'excavate');
      // #buy: trash candidates are cards in discard, in play or in hand when Buy began.
      const removable=maxBotPlays(id)&&maxBot(id).trashSpent&&trashEligibleCards(p).find(maxBotSpent)||trashEligibleCards(p).find(c=>BASIC_CARDS[c.key]&&!c.upgraded&&(c.key==='construct'?constructs>kept.constructsKept:c.key==='move'?moves>kept.movesKept:c.key==='colonize'?colonize>Math.max(2,countPlacedShips(id,'settler')+1):c.key==='excavate'?!aiRelicsRemain()||excavateCount>Math.max(1,countPlacedShips(id,'explorer')+1):c.key==='probe'?!aiRelicsRemain()||aiOrderCount(id,'probe')>Math.max(1,countPlacedShips(id,'explorer')+1):false));
      const give=surplus().find(r=>p.resources[r]>=reserve[r]+3);
      if (!removable||!give||cards.length<=8) break;
      if (!decommission(id,removable.id,give)) break;
    }
    if(maxBotPlays(id)&&maxBot(id).trimBattle&&!closing)maxBotTrimBattle(id,reserve,surplus);
    if(maxBotPlays(id)&&maxBot(id).bankOverflow)maxBotBankOverflow(id);
    aiManageStorage(id);nextBuyPlayer();
  }

  // #maxbot-variants: with trimBattle cards of its own bought, it trashes its weakest battle cards down to that many over a battle's draw.
  function maxBotTrimBattle(id, reserve, surplus) {
    const p=state.players[id],worth=c=>(AI_CARD_GAIN[c.key]||0)+(MILITARY_CARDS[c.key].victoryPrestige?100:0);
    for(let n=0;n<(maxBot(id).trimFrom?3:2)&&p.military.length>=(maxBot(id).trimFrom||2)&&battleStarters(id).length+p.military.length>BATTLE_DRAW+maxBot(id).trimBattle-1;n++) {
      const weakest=trashableBattleCards(p).sort((a,b)=>worth(a)-worth(b))[0],give=surplus().find(r=>p.resources[r]>=Math.min(reserve[r],2)+3);
      if(!weakest||!give||worth(weakest)>=100||!decommission(id,weakest.id,give))break;
    }
  }

  function finishHumanBuy() {
    if (!tutorialAllows(ME, 'finish-buy')) return;
    if (state.phase !== 'buy' || state.activePlayer !== ME || overflowPlayer() >= 0) return;
    completeHumanTurn();
    nextBuyPlayer();
  }

  function cleanupRound() {
    state.phase = 'cleanup';
    state.players.forEach(player => {
      player.discard.push(...player.hand,...player.inPlay);
      player.hand = [];
      player.inPlay = [];
    });
    finishRound();
  }



  // The resource directive must be answered before the round can end, so a closed or
  // reloaded dialog reopens instead of leaving the game parked in that phase.
  function resumePendingChoice() {
    if (state.winner !== null) return;
    renderCombat();scheduleCombatAi();
    renderOverflow();
    if (overflowPlayer() < 0 && state.pendingConsortium) renderConsortium();
    queueTurnAutomation();
  }



  // Rules #round: the next hand is drawn during Cleanup, so the step reads "Cleanup & draw".
  function phaseLabel(phase) {
    if (phase === 'cleanup' && state.winner === null) return 'Cleanup & draw';
    return phase[0].toUpperCase()+phase.slice(1);
  }

  function victoryTitle() {
    const name = state.players[state.winner].name;
    return name === 'You' ? 'You win' : `${name} wins`;
  }

  function finishRound() {
    state.phase = 'cleanup';
    scoreEngine();
    const contenders = state.players.map((_,id)=>({id,prestige:calculatePrestige(id),colonies:worldsHeld(id),resources:totalResources(state.players[id])})).filter(p=>p.prestige>=victoryTarget()).sort((a,b)=>b.prestige-a.prestige||b.colonies-a.colonies||b.resources-a.resources);
    if (contenders.length) {
      state.winner = contenders[0].id;
      logEvent(`${state.players[state.winner].name} won with ${contenders[0].prestige} Prestige at the end of Round ${state.round}.`);
      render(); saveGame();
      return;
    }
    // Rules #round, Cleanup & draw: only a continuing game deals the next hands.
    state.players.forEach(player => drawCards(player, 5, 'round'));
    logEvent('Every faction drew its next five cards.');
    state.round += 1;
    settleBattleDecks();
    state.firstPlayer = (state.firstPlayer + 1) % 4;
    logEvent(`Round ${state.round-1} ended. The first-player marker rotated.`);
    beginRound();
  }

  const beforeReveal = () => !headless && !!state.parallelTurns?.planning && !state.parallelTurns.revealed;
  function canManageResources(playerId) {
    if (state.pendingCombat || state.pendingRelic || state.pendingCombatReport || replayMode || overflowPlayer() >= 0 || state.pendingConsortium || state.winner !== null || !state.players[playerId]) return false;
    // Rules #parallel-queue: before the reveal nothing on the table may move, or it would show the choice.
    if (beforeReveal()) return false;
    if (state.phase === 'buy') return true;
    return state.phase === 'operations' && (state.activePlayer!==playerId || headless || playerId!==ME || ['prep','action','bonus-build','construct-again','terraform-again'].includes(state.turnStage));
  }

  function storageUpgradeCost(playerId) {
    // Rules #capacity-module: every module costs 1 of each, regardless of stored modules.
    const price = 1;
    return Object.fromEntries(RESOURCES.map(resource => [resource,price]));
  }

  // Rules #storage-allocation: buy a Capacity Module on your own Buy turn. Market
  // discounts neither apply to it nor get used by it, and it never refills the market.
  // #maxbot: before production would overflow a resource, exchange the excess for what the target card still needs.
  function maxBotBankOverflow(id) {
    const p=state.players[id],target=aiTargetCard(id),cost=target?purchaseCost(p,target.key):{},income=aiIncome(id);
    for(let n=0;n<6;n++) {
      const limits=resourceLimits(id),after=r=>p.resources[r]+income[r];
      const give=RESOURCES.filter(r=>after(r)-limits[r]>=Math.min(2,bankTradeRate(id,r))&&p.resources[r]>=bankTradeRate(id,r)&&after(r)-bankTradeRate(id,r)>=Math.min(cost[r]||0,limits[r])).sort((a,b)=>after(b)-limits[b]-(after(a)-limits[a]))[0];
      const get=RESOURCES.filter(r=>r!==give&&after(r)<limits[r]).sort((a,b)=>Math.max(0,(cost[b]||0)-after(b))-Math.max(0,(cost[a]||0)-after(a))||after(a)-after(b))[0];
      if(!give||!get||!bankTrade(id,give,get))return;
    }
  }

  function canBuyCapacity(playerId) {
    const player = state.players[playerId];
    return !!player && capacityPoints(playerId,1)>0 && state.phase === 'buy' && state.activePlayer === playerId && !replayMode && overflowPlayer() < 0
      && !state.pendingCombat && state.winner === null && (state.capacitySupply || 0) > 0 && canAfford(player,storageUpgradeCost(playerId));
  }

  function buyCapacity(playerId) {
    if (!canBuyCapacity(playerId)) return false;
    const player = state.players[playerId];
    payCost(player,storageUpgradeCost(playerId));
    state.capacitySupply -= 1;
    gainCard(player,makeCard('capacityModule'));
    player.storagePurchases = (player.storagePurchases || 0) + 1;
    player.bought += 1;
    player.cardsPurchased = (player.cardsPurchased || 0) + 1;
    logEvent(`${player.name} bought a Capacity Module (${state.capacitySupply} left in the pile).`);
    queueTurnAutomation();
    return true;
  }

  // Rules #buy: Move I and Construct I are always for sale at a fixed price, in any number. Each
  // bought copy is a level I starter: it converts and upgrades like the ones you began with.
  const STARTER_PRICES = { move: { energy: 1 }, construct: { matter: 1 } };
  function canBuyStarter(playerId, key) {
    const player = state.players[playerId];
    return !!player && Object.hasOwn(STARTER_PRICES,key) && state.phase === 'buy' && state.activePlayer === playerId && !replayMode && overflowPlayer() < 0
      && !state.pendingCombat && state.winner === null && canAfford(player,STARTER_PRICES[key]);
  }

  function buyStarter(playerId, key) {
    if (!canBuyStarter(playerId,key)) return false;
    const player = state.players[playerId];
    payCost(player,STARTER_PRICES[key]);
    gainCard(player,makeCard(key,true));
    player.bought += 1;
    player.cardsPurchased = (player.cardsPurchased || 0) + 1;
    logEvent(`${player.name} bought ${ALL_CARDS[key].name} I.`);
    queueTurnAutomation();
    return true;
  }

  // Capacity Modules a rival owns but has not played yet (hand, deck or discard).
  function aiUnplayedModules(playerId) {
    const player = state.players[playerId];
    return [...player.hand,...player.deck,...player.discard].filter(card=>card.key==='capacityModule').length;
  }

  // A rival buys one Capacity Module when its storage plan is worthwhile and it holds no
  // unplayed module; it plays the module from hand during Operations (runAiOperation).
  function aiManageStorage(playerId, extraGain = {}) {
    if (!canBuyCapacity(playerId) || aiUnplayedModules(playerId)) return false;
    const plan=aiStorageBudget(playerId,extraGain),player=state.players[playerId];
    const savings=plan&&aiBuyInvestment(playerId);
    if (!plan || !RESOURCES.every(r=>player.resources[r]-plan.cost[r]>=Math.min(player.resources[r],Math.max(plan.protection[r]||0,savings?.saving?savings.cost[r]||0:0)))) return false;
    return buyCapacity(playerId);
  }

  // Where a rival puts a played module's points: first toward the limits its target
  // market card needs, then by its usual storage pressure.
  function aiModuleAllocation(playerId, points = STORAGE_UPGRADE.capacity) {
    const target=aiTargetCard(playerId),cost=target?purchaseCost(state.players[playerId],target.key):{},limits=resourceLimits(playerId),income=aiIncome(playerId);
    const score=a=>RESOURCES.reduce((n,r)=>n+Math.min(a[r],Math.max(0,(cost[r]||0)-limits[r]))*20+Math.min(a[r],Math.max(0,state.players[playerId].resources[r]+income[r]*2-limits[r]))*3,0);
    // Many splits tie on that score; prefer the one that leaves the largest shortfalls smallest.
    const short=a=>RESOURCES.reduce((n,r)=>n+Math.max(0,income[r]*2+1-limits[r]-a[r])**2,0);
    return capacityAllocations(playerId,points).sort((a,b)=>score(b)-score(a)||short(a)-short(b))[0];
  }

  function discardResources(playerId, resource, amount) {
    if (TUTORIAL && playerId === ME) return false;
    if (state.activePlayer!==playerId || !canManageResources(playerId) || !RESOURCES.includes(resource) || !Number.isInteger(amount) || amount < 1) return false;
    const player = state.players[playerId];
    if (amount > player.resources[resource]) return false;
    player.resources[resource] -= amount;
    queueTurnAutomation();
    logEvent(`${player.name} discarded ${amount} ${RESOURCE_NAMES[resource]} to free storage.`);
    render(); saveGame();
    return true;
  }

  // Rules #upgrade-cards: an upgraded Colony trades its chosen resource at 2:1 while you hold it.
  function hasColonyRate(playerId, resource, position = state) {
    return position.clusters.some(cluster=>{
      const planet=cluster.center && position.planets[cluster.center];
      return Boolean(planet && planet.owner===playerId && planet.hasColony && planet.improved && planet.tradeResource===resource);
    });
  }
  function bankTradeRate(playerId, resource, position = state) {
    return (position.players[playerId]?.bankExchangeResources||[]).includes(resource) || hasColonyRate(playerId,resource,position) ? 2 : 4;
  }

  function canBankTrade(playerId, giveType, getType) {
    return canManageResources(playerId) && RESOURCES.includes(giveType) && RESOURCES.includes(getType)
      && giveType !== getType && state.players[playerId].resources[giveType] >= bankTradeRate(playerId,giveType)
      && !(state.players[playerId].setAside && remainingResourceRoom(playerId)[getType] < 1);
  }

  function bankTrade(playerId, giveType, getType) {
    if (TUTORIAL && playerId === ME) return false;
    if (!canBankTrade(playerId, giveType, getType)) return false;
    const player = state.players[playerId];
    // Each resource has its own limit; this gain may need an overflow choice.
    const rate=bankTradeRate(playerId,giveType);
    player.resources[giveType] -= rate;
    addResources(player,{[getType]:1});
    logEvent(`${player.name} exchanged ${rate} ${RESOURCE_NAMES[giveType]} for 1 ${RESOURCE_NAMES[getType]} with the bank.`);
    queueTurnAutomation();
    render(); saveGame();
    return true;
  }

  function canOfferTrade(playerId, terms) {
    const p = state.players[playerId];
    return !state.pendingCombat && !state.pendingRelic && state.chainedActions?.playerId!==playerId && !!p && state.winner === null && state.phase === 'operations' && state.activePlayer === playerId
      && !p.passed && !p.tradeUsed && !state.pendingConstruct && !state.pendingTerraform && !state.pendingColonyBuild && !state.pendingConsortium && (headless || playerId !== ME || ['prep','action'].includes(state.turnStage))
      && RESOURCES.includes(terms.giveType) && RESOURCES.includes(terms.getType) && terms.giveType !== terms.getType
      && [terms.giveAmount,terms.getAmount].every(n=>Number.isInteger(n) && n>=1 && n<=5)
      && p.resources[terms.giveType] >= terms.giveAmount
      && state.players.some(other=>other.id!==playerId && !other.passed);
  }

  function offerTrade(playerId, terms) {
    if (TUTORIAL && playerId === ME) return false;
    if (!canOfferTrade(playerId,terms)) return false;
    const offer = {id:state.nextTradeOfferId++,from:playerId,round:state.round,status:'open',
      giveType:terms.giveType,giveAmount:terms.giveAmount,getType:terms.getType,getAmount:terms.getAmount,
      responses:state.players.map(p=>p.id===playerId?'author':p.passed?'passed':'pending')};
    state.tradeOffers.push(offer);
    state.tradeOffers = state.tradeOffers.slice(-40);
    state.players[playerId].tradeUsed = true;
    completeAction(playerId,`${state.players[playerId].name} offered ${offer.giveAmount} ${RESOURCE_NAMES[offer.giveType]} for ${offer.getAmount} ${RESOURCE_NAMES[offer.getType]} to all factions.`);
    return true;
  }

  function tradeResponseAllowed(playerId, offer) {
    return !state.pendingCombat && !state.pendingConsortium && !!offer && state.winner === null && state.phase === 'operations' && state.activePlayer === playerId
      && offer.status === 'open' && offer.round === state.round && offer.from !== playerId
      && offer.responses[playerId] === 'pending' && !state.players[playerId].passed;
  }

  function tradeBlockReason(playerId, offer) {
    if (!tradeResponseAllowed(playerId,offer)) return 'Respond during your Operations turn.';
    const from=state.players[offer.from], to=state.players[playerId];
    if (from.resources[offer.giveType]<offer.giveAmount) return 'The offering faction no longer has those resources.';
    if (to.resources[offer.getType]<offer.getAmount) return `You need ${offer.getAmount} ${RESOURCE_NAMES[offer.getType]} to accept.`;
    const fromAfter={...from.resources,[offer.giveType]:from.resources[offer.giveType]-offer.giveAmount,[offer.getType]:from.resources[offer.getType]+offer.getAmount};
    const toAfter={...to.resources,[offer.getType]:to.resources[offer.getType]-offer.getAmount,[offer.giveType]:to.resources[offer.giveType]+offer.giveAmount};
    if (RESOURCES.some(r=>resourceExcess(offer.from,fromAfter)[r]>0||resourceExcess(playerId,toAfter)[r]>0)) return 'The exchange would exceed a resource’s storage limit.';
    return '';
  }

  function respondTrade(playerId, id, response) {
    if (TUTORIAL && playerId === ME) return false;
    const offer=state.tradeOffers.find(o=>o.id===id);
    if (!tradeResponseAllowed(playerId,offer) || !['accept','reject'].includes(response)) return false;
    if (response==='accept') {
      if (tradeBlockReason(playerId,offer)) return false;
      const from=state.players[offer.from], to=state.players[playerId];
      // Recheck live balances, then settle once before any rendering or turn changes.
      from.resources[offer.giveType]-=offer.giveAmount; to.resources[offer.giveType]+=offer.giveAmount;
      to.resources[offer.getType]-=offer.getAmount; from.resources[offer.getType]+=offer.getAmount;
      offer.status='accepted'; offer.acceptedBy=playerId;
      from.tradesWith[playerId]++; to.tradesWith[offer.from]++;
      logEvent(`${to.name} accepted ${from.name}’s open offer.`);
    } else {
      logEvent(`${state.players[playerId].name} rejected ${state.players[offer.from].name}’s offer.`);
    }
    offer.responses[playerId]=response==='accept'?'accepted':'rejected';
    if (offer.status==='open' && !offer.responses.includes('pending')) offer.status='rejected';
    queueTurnAutomation();
    render(); saveGame();
    return true;
  }

  function cancelTrade(playerId, id) {
    if (TUTORIAL && playerId === ME) return false;
    if (state.pendingCombat) return false;
    const offer=state.tradeOffers.find(o=>o.id===id);
    if (state.pendingConsortium || !offer || offer.from!==playerId || offer.status!=='open' || state.activePlayer!==playerId || state.phase!=='operations') return false;
    offer.status='withdrawn'; logEvent(`${state.players[playerId].name} withdrew an offer.`);
    render(); saveGame(); return true;
  }

  function expireTrades() {
    for (const offer of state.tradeOffers) if (offer.status==='open') offer.status='expired';
  }

  function aiRespondToTrades(id) {
    for (const offer of state.tradeOffers) {
      if (!tradeResponseAllowed(id,offer)) continue;
      const p=state.players[id];
      const fair=offer.giveAmount*(p.resources[offer.giveType]<2?1.45:1)>=offer.getAmount*(p.resources[offer.getType]<2?1.4:1);
      respondTrade(id,offer.id,!tradeBlockReason(id,offer)&&fair?'accept':'reject');
    }
  }

  function aiOfferTrade(id) {
    const p=state.players[id];
    const giveType=RESOURCES.find(r=>p.resources[r]>=3);
    const getType=RESOURCES.find(r=>p.resources[r]<2 && state.players.some(o=>o.id!==id && !o.passed && o.resources[r]>=2));
    return giveType && getType && offerTrade(id,{giveType,getType,giveAmount:1,getAmount:1});
  }

  // Giving and receiving the same resource is never a trade: a new choice to give moves the other side.
  function keepTradeSidesApart(giveId, getId) {
    const give=$(`#${giveId}`), get=$(`#${getId}`);
    if (give.value===get.value) get.value=RESOURCES.find(resource=>resource!==give.value);
  }
  // The Trade panel closes itself once your offer is published or your last answer is in (rules
  // #trades). A shared table answers later, so it waits for `done`.
  let tradeDone = null;
  function closeDoneTrade() {
    if (!tradeDone?.()) return;
    tradeDone = null;
    const drawer = $('#trade-drawer');
    if (!drawer?.classList?.contains?.('open')) return;
    drawer.classList.remove('open');
    $('#open-trade').setAttribute('aria-expanded', 'false');
  }
  function submitTrade(event) {
    event.preventDefault();
    tradeDone=()=>state.players[ME].tradeUsed;
    const terms={giveType:$('#trade-give-type').value,getType:$('#trade-get-type').value,
      giveAmount:Number($('#trade-give-amount').value),getAmount:Number($('#trade-get-amount').value)};
    const published=offerTrade(ME,terms);
    if(!published)tradeDone=null;
    else toast('Offer published. Withdraw it from Trade.');
    $('#trade-response').textContent=published
      ?'Offer published. Other factions can respond on their turns. First acceptance completes the trade.'
      :'Choose different resources and whole amounts from 1 to 5 that you can supply. Publish during your action, once per round.';
  }

  // What only the battle report adds to the shared message window.
  function clearMessageExtras() {
    $('#message-details').innerHTML='';$('#message-more-body').innerHTML='';
    $('#message-more-body').hidden=true;$('#message-more').hidden=true;
    $('#message-dialog').classList.remove('battle-report','battle-won');
  }
  function showMessage(kicker,title,body) {
    if (headless) return;
    clearMessageExtras();
    $('#message-kicker').textContent = kicker;
    $('#message-title').textContent = title;
    $('#message-body').textContent = body;
    const dialog = $('#message-dialog');
    if (!dialog.open) dialog.showModal();
  }

  // The end of the game (rules #victory). Every render asks, because the round that decides the
  // game may be played out by the headless authority or the table service, not by this page.
  let gameEndShown = false;
  function finalStandings() {
    const ranked = state.players.map((player, id) => ({ id, player, points: prestigeBreakdown(id), colonies: worldsHeld(id), resources: totalResources(player) }))
      .sort((a, b) => b.points.total - a.points.total || b.colonies - a.colonies || b.resources - a.resources || a.id - b.id);
    // The recorded winner always leads.
    return [...ranked.filter(row => row.id === state.winner), ...ranked.filter(row => row.id !== state.winner)];
  }
  function gameEndSummary(rows) {
    const [first, second] = rows, mine = rows.findIndex(row => row.id === ME), won = mine === 0;
    const tie = first.points.total !== second.points.total ? ''
      : ` on ${first.colonies !== second.colonies ? 'worlds' : first.resources !== second.resources ? 'stored resources' : 'seat order'}`;
    if (won) return tie ? `You and ${second.player.name} both reached ${first.points.total} Prestige. You won the tie${tie}.`
      : `You reached ${first.points.total} Prestige, ${first.points.total - second.points.total} ahead of ${second.player.name}.`;
    return `${first.player.name} won with ${first.points.total} Prestige${tie && mine === 1 ? `, breaking the tie${tie}` : ''}. You finished ${['first', 'second', 'third', 'fourth'][mine]} with ${rows[mine].points.total}.`;
  }
  // Points from worlds and cards list what they are made of, as on the prestige tracker.
  function gameEndCell({ id, player, points }, key) {
    const [title, rows] = key === 'colonies' ? ['Worlds', worldPrestigeRows(points)] : key === 'cards' ? ['Cards', cardPrestigeRows(id)] : ['', []];
    if (!points[key] || !rows.length) return `<td${points[key] ? '' : ' class="zero"'}>${points[key]}</td>`;
    return `<td class="card-points" tabindex="0" aria-label="${esc(`${points[key]}. ${rows.map(([name, value]) => `${name} ${value}`).join(', ')}`)}">${points[key]}${pointsBox(player, title, rows)}</td>`;
  }
  function openGameEnd() {
    const rows = finalStandings(), won = state.winner === ME;
    const dialog = $('#game-end-dialog');
    dialog.dataset.outcome = won ? 'victory' : 'defeat';
    $('#game-end-title').textContent = won ? 'Victory' : 'Defeat';
    $('#game-end-summary').textContent = gameEndSummary(rows);
    $('#game-end-round').textContent = `Round ${state.round} · Goal ${victoryTarget()}`;
    const name = ({ id, player }) => `${esc(player.name)}${id === ME && player.name !== 'You' ? ' (you)' : ''}`;
    const engine = state.dormantEngine ? [['Engine', ENGINE_ICON]] : [];
    $('#game-end-table').innerHTML = `<thead><tr><th scope="col">Faction</th>${[['Colonies', BOARD_ICONS.colony], ['Relics', RELIC_ICON], ['Battles', VOCAB_ICONS.hit], ...engine, ['Cards', VOCAB_ICONS.draw]]
      .map(([label, icon]) => `<th scope="col"><span class="game-end-source"><span class="game-end-icon" aria-hidden="true">${icon}</span>${label}</span></th>`).join('')}<th scope="col">Prestige</th></tr></thead><tbody>${rows.map((row, rank) =>
      `<tr${row.id === ME ? ' class="mine"' : ''} style="--player:${row.player.color}"><th scope="row"><span class="game-end-faction"><span class="game-end-rank">${rank + 1}</span><i aria-hidden="true"></i><span>${name(row)}</span></span></th>${['colonies', 'relics', 'combat', ...(engine.length ? ['engine'] : []), 'cards']
        .map(key => gameEndCell(row, key)).join('')}<td class="game-end-total">${row.points.total}</td></tr>`).join('')}</tbody>`;
    $('#game-end-new').textContent = options.newTable ? 'Your tables' : 'New game';
    if (!dialog.open) dialog.showModal();
  }
  function renderGameEnd() {
    if (headless || replayMode) return;
    if (state.winner === null) {
      gameEndShown = false;
      if ($('#game-end-dialog').open) $('#game-end-dialog').close();
      return;
    }
    // The last battle's report is read first; closing it renders again.
    if (gameEndShown || state.pendingCombatReport) return;
    gameEndShown = true;
    openGameEnd();
  }

  function toast(message, cost = null, suffix = '') {
    if (headless) return;
    const existing = document.querySelector('.toast');
    if (existing) existing.remove();
    const node = document.createElement('div');
    node.className = 'toast';
    node.setAttribute('role','status');
    if (cost) node.innerHTML = `<span>${message}</span>${resourceDots(cost)}${suffix ? `<span>${suffix}</span>` : ''}`;
    else node.textContent = message;
    document.body.appendChild(node);
    setTimeout(()=>node.remove(),2600);
  }

  // Pieces on the map are small; a battle draws them at 28-42 px, with ghost lines (small = false).
  // A piece on the map names its type, owner and count for its information (pieceInfo).
  function boardIcon(type, count = 1, small = true, owner = null) {
    // Hex labels already announce each unit's type and quantity. Keep the
    // separate visual badges from concatenating into a false label like "22".
    const piece = owner === null ? '' : ` data-piece="${type}" data-owner="${owner}" data-count="${count}"`;
    return `<span class="board-icon"${piece} aria-hidden="true">${boardGlyph(type, small)}${count > 1 ? `<b class="board-icon-count" data-count="${count}"></b>` : ''}</span>`;
  }

  function fleetSymbolsAt(key) {
    return Object.entries(state.fleets[key] || {}).filter(([,fleet]) => fleetCount(fleet)).map(([owner,fleet]) => {
      const symbols = Object.keys(SHIP_STATS).filter(type => fleet[type] > 0).map(type => boardIcon(type,fleet[type],true,Number(owner))).join('');
      return `<span class="hex-fleet-group" style="--fleet-owner:${playerColor(Number(owner))}">${symbols}</span>`;
    }).join('');
  }

  function fleetAriaAt(key) {
    return Object.entries(state.fleets[key] || {}).filter(([,fleet]) => fleetCount(fleet)).map(([owner,fleet]) => {
      const ships = Object.keys(SHIP_STATS).filter(type => fleet[type] > 0).map(type => `${fleet[type]} ${SHIP_STATS[type].name}${fleet[type] === 1 ? '' : 's'}`).join(', ');
      return `${state.players[Number(owner)].name}: ${ships}`;
    }).join('; ');
  }

  function buildingSymbols(planet) {
    if (!planet) return '';
    if (planet.hasColony) return boardIcon('colony', 1, true, planet.owner);
    if (planet.upgrade) return boardIcon(planet.upgrade, 1, true, planet.owner);
    return '';
  }

  function playerColor(playerId) {
    return state.players[playerId]?.color||PLAYER_COLORS[playerId];
  }

  // The Dormant Engine's symbol lies on the center hex, gray until someone holds that world.
  const engineAt = key => !!state.dormantEngine && key === ENGINE_COORD;
  const engineColor = () => engineOwner() === null ? '#d3d7dd' : playerColor(engineOwner());
  const engineWords = () => `Dormant Engine: ${ENGINE_PRESTIGE} Prestige to whoever holds this planet at the end of a round`;

  // The Sector Scan names what a hex holds with the map's own glyphs and owner colours, one
  // symbol per fact that matters; each carries its words as a tooltip and accessible name.
  const PORTAL_GLYPH = '<svg class="board-glyph" viewBox="0 0 100 116" aria-hidden="true" focusable="false"><polygon points="50,3 97,30 97,86 50,113 3,86 3,30" stroke-width="10"></polygon></svg>';
  // A fact whose pieces are buttons (their information, pieceInfo) is a group rather than a picture.
  function scanSymbol(label, html, className, owner = null, role = 'img') {
    const color = owner === null ? '' : ` style="--scan-owner:${playerColor(owner)}"`;
    return `<span class="scan-symbol ${className}" role="${role}" aria-label="${esc(label)}" title="${esc(label)}"${color}>${html}</span>`;
  }
  // Each unit and building in the scan is a button that shows its information (rules #shared-board).
  function scanPiece(type, owner, count, inner, className) {
    const name = count > 1 ? `${count} ${PIECE_PLURALS[type] || LEGEND_NAMES[type]}` : LEGEND_NAMES[type];
    return `<button type="button" class="${className} scan-piece" data-piece="${type}" data-owner="${owner}" data-count="${count}" aria-label="${esc(`${name}: price and details`)}" title="${esc(`${name}: price and details`)}" aria-controls="piece-popover" aria-expanded="false">${inner}</button>`;
  }
  const scanWords = words => `<span class="scan-words">${esc(words)}</span>`;
  function scanFleetSymbols(key) {
    return Object.entries(state.fleets[key] || {}).filter(([,fleet]) => fleetCount(fleet)).map(([owner,fleet]) => {
      const ships = Object.keys(SHIP_STATS).filter(type => fleet[type] > 0).map(type => scanPiece(type, Number(owner), fleet[type], `${BOARD_ICONS[type]}${fleet[type] > 1 ? `<b>${fleet[type]}</b>` : ''}${scanWords(fleet[type] > 1 ? `${fleet[type]} ${PIECE_PLURALS[type]}` : LEGEND_NAMES[type])}`, 'scan-ship')).join('');
      // The ships' owner is named unless the hex's owner, named just above, is the same.
      const named = territoryAt(key) === Number(owner) ? '' : scanWords(state.players[owner].name).replace('scan-words','scan-words scan-owner-name');
      return scanSymbol(`${state.players[owner].name}: ${formatFleet(fleet)}`, named + ships, 'scan-fleet', Number(owner), 'group');
    }).join('');
  }
  // Who controls a hex you can see: its world's Colony, or the building on a moon.
  function territoryAt(key) {
    const cluster = state.clusters[state.planets[key]?.cluster];
    return cluster && knownToViewer(cluster) ? territoryOwner(cluster) : null;
  }
  // The hex enlarged, with the map's own terrain, symbols and counts. Unlike the map, where a world
  // has one outline, the owner's colour goes all the way around.
  function scanHexPicture(key) {
    const planet = state.planets[key], cluster = planet ? state.clusters[planet.cluster] : null;
    const known = Boolean(planet && knownToViewer(cluster)), relic = relicKnownToViewer(planet), owner = territoryAt(key);
    const ring = (points, name) => `<polygon class="${name}" points="${points}"></polygon>`, hexagon = '50,0 100,28.87 100,86.6 50,115.47 0,86.6 0,28.87';
    const pieces = Object.entries(state.fleets[key] || {}).flatMap(([seat,fleet]) => Object.keys(SHIP_STATS).filter(type => fleet[type] > 0).map(type => [boardGlyph(type,true),playerColor(Number(seat)),fleet[type]]));
    if (known && hasBuilding(planet)) pieces.push([boardGlyph(planet.hasColony ? 'colony' : planet.upgrade,true),planet.owner === null ? '#f7fbff' : playerColor(planet.owner),1]);
    if (relic) pieces.push([RELIC_ICON,'var(--gold)',1]);
    if (engineAt(key)) pieces.push([ENGINE_ICON,engineColor(),1]);
    const columns = pieces.length <= 1 ? 1 : pieces.length <= 4 ? 2 : 3;
    const marks = (owner === null ? '' : ring(hexagon,'scan-hex-casing')+ring(hexagon,'scan-hex-owner'))
      + (known && planet.improved ? ring('50,17.32 85,37.53 85,77.94 50,98.15 15,77.94 15,37.53','scan-hex-upgraded') : '')
      + (portalExit(key) ? ring('50,5 95,31 95,84.5 50,110.5 5,84.5 5,31','portal-ring-base')+ring('50,5 95,31 95,84.5 50,110.5 5,84.5 5,31','portal-ring-line') : '');
    return `<div class="scan-hex ${known ? planet.type : relic ? 'fog' : 'space'}${known && planet.improved ? ' improved' : ''}${owner === null ? '' : ' owned'}" data-pieces="${pieces.length}" style="--columns:${columns}${owner === null ? '' : `;--territory:${playerColor(owner)}`}">`
      + `<svg class="scan-hex-marks" viewBox="0 0 100 115.47" focusable="false">${ring(hexagon,'scan-hex-fill')}${marks}</svg>`
      + `<div class="scan-hex-pieces">${pieces.map(([glyph,color,count]) => `<span class="scan-hex-piece" style="color:${color}">${glyph}${count > 1 ? `<b data-count="${count}"></b>` : ''}</span>`).join('')}</div></div>`;
  }
  // Facts for a charted planet: its owner, then its building, or else that a Colony may be founded here.
  function scanPlanetSymbols(key, planet) {
    const parts = [];
    const owner = territoryAt(key) ?? planet.owner;
    if (owner !== null) parts.push(scanSymbol(`Owner: ${state.players[owner].name}`, `<i></i>${scanWords(state.players[owner].name)}`, 'scan-owner', owner));
    if (hasBuilding(planet)) {
      const type = planet.hasColony ? 'colony' : planet.upgrade, label = buildingLabel(planet);
      parts.push(scanSymbol(label, scanPiece(type, planet.owner, 1, BOARD_ICONS[type]+scanWords(label[0].toUpperCase()+label.slice(1)), 'scan-building-piece'), 'scan-building', planet.owner, 'group'));
    }
    else if (isColonySite(key)) parts.push(scanSymbol('Colony site: a Settler can found a Colony here', VOCAB_ICONS.colonize+scanWords('Colony site'), 'scan-site'));
    return parts.join('');
  }

  // Territory belongs to whoever holds the Colony of a world and the hexes added to
  // it, or the building on a moon. Neutral planets have no territory.
  function territoryOwner(cluster) {
    return !cluster ? null : cluster.kind === 'world' || cluster.joined !== undefined ? colonyOwner(cluster.id) : state.planets[cluster.center]?.owner ?? null;
  }

  // Edge i of a pointy-top hex faces DIRECTIONS[i], in the 100×115.47 hex box.
  const HEX_EDGES = [[100,28.87,100,86.6],[50,0,100,28.87],[0,28.87,50,0],[0,86.6,0,28.87],[50,115.47,0,86.6],[100,86.6,50,115.47]];
  const TERRITORY_SWATCH = `<span class="territory-swatch" aria-hidden="true">${PLAYER_COLORS.map(color=>`<i style="--territory:${color}"></i>`).join('')}</span>`;

  // One outline around each world and the hexes added to it, in its owner's colour (rules
  // #ownership-colours). It runs outside the hexes, so it covers none of them. Worlds that touch keep
  // their own: there each line stays on its own side of the gap between the hexes.
  const EDGE_NORMALS = [0,-60,-120,180,120,60].map(angle => [Math.cos(angle*Math.PI/180),Math.sin(angle*Math.PI/180)]);
  const TERRITORY_WIDTH = 7, TERRITORY_CASING = 2.5;
  function territoryPaths(area, beside) {
    const next = new Map(), at = point => point.map(Math.round).join(' ');
    for (const key of area) {
      const [q,r] = parseCoord(key), x = (q+r/2+BOARD_RADIUS)*100, y = (r+BOARD_RADIUS)*86.6;
      HEX_EDGES.forEach(([x1,y1,x2,y2],i) => {
        const other = coordKey(q+DIRECTIONS[i][0],r+DIRECTIONS[i][1]);
        if (!area.has(other)) next.set(at([x+x1,y+y1]),{x:x+x1,y:y+y1,to:at([x+x2,y+y2]),normal:EDGE_NORMALS[i],beside:beside(other)});
      });
    }
    // How far the line's inner and outer sides lie from the hexes' edge.
    const reach = {space:[0,TERRITORY_WIDTH],free:[-2,4],held:[-4,0]}, loops = [];
    while (next.size) {
      const loop = [];
      for (let point = next.keys().next().value; next.has(point);) { const edge = next.get(point); next.delete(point); loop.push(edge); point = edge.to; }
      loops.push(loop);
    }
    const side = distance => loops.map(loop => 'M'+loop.map((edge,i) => {
      const before = loop.at(i-1), [ax,ay] = before.normal, [bx,by] = edge.normal, area = ax*by-ay*bx, a = distance(before), b = distance(edge);
      return `${(edge.x+(a*by-b*ay)/area).toFixed(1)} ${(edge.y+(ax*b-bx*a)/area).toFixed(1)}`;
    }).join('L')+'Z').join('');
    const inner = side(edge => reach[edge.beside][0]);
    return {line:inner+side(edge => reach[edge.beside][1]),casing:inner+side(edge => reach[edge.beside][1]+(edge.beside === 'held' ? 0 : TERRITORY_CASING))};
  }
  function renderTerritory(board, buildWorlds) {
    let svg = board.querySelector?.('.territory-outlines');
    if (!svg) {
      board.insertAdjacentHTML?.('beforeend',`<svg class="territory-outlines" viewBox="0 0 ${(BOARD_RADIUS*2+1)*100} ${BOARD_RADIUS*173.2+115.47}" aria-hidden="true" focusable="false"><g class="territory-casings"></g><g class="territory-lines"></g></svg>`);
      svg = board.querySelector?.('.territory-outlines');
    }
    const [casings,lines] = svg?.children || [];
    if (!lines) return; // a test page without a full DOM
    const areas = new Map();
    for (const [key,planet] of Object.entries(state.planets)) {
      const cluster = state.clusters[planet.cluster];
      if (!cluster || !knownToViewer(cluster)) continue;
      const world = colonyId(cluster.id);
      if (!areas.has(world)) areas.set(world,{owner:territoryOwner(cluster),keys:new Set()});
      areas.get(world).keys.add(key);
    }
    const beside = key => {
      const cluster = state.clusters[state.planets[key]?.cluster];
      return !cluster || !knownToViewer(cluster) ? 'space' : territoryOwner(cluster) === null ? 'free' : 'held';
    };
    // Elements are kept from one drawing to the next, so a world lit while you aim a card stays lit.
    for (const group of [casings,lines]) for (const path of [...group.children]) if (!areas.has(Number(path.dataset.world))) path.remove();
    for (const [world,{owner,keys}] of areas) {
      const shape = territoryPaths(keys,beside);
      for (const [group,name,d] of [[casings,'territory-casing',shape.casing],[lines,'territory-line',shape.line]]) {
        let path = group.querySelector(`[data-world="${world}"]`);
        if (!path) { group.insertAdjacentHTML('beforeend',`<path class="${name}" data-world="${world}" fill-rule="evenodd"></path>`); path = group.lastElementChild; }
        if (path.getAttribute('d') !== d) path.setAttribute('d',d);
        path.classList.toggle('held',owner !== null);
        path.classList.toggle('build-world',buildWorlds.has(world));
        path.style.setProperty('--territory',owner === null ? '' : playerColor(owner));
      }
    }
  }

  // Rules #terraform-cards: a dashed line around each of your worlds and the ring it fills now, while you
  // choose where to add a hex. It is one drawing over the whole map, in the units of HEX_EDGES.
  function ringOutline(world, ring) {
    const rings=ringsAround(world.center),area=new Set([...world.coords,...rings.slice(0,rings.indexOf(ring)+1).flat()]);
    const next=new Map(),at=point=>point.map(Math.round).join(' ');
    for (const key of area) {
      const [q,r]=parseCoord(key),x=(q+r/2+BOARD_RADIUS)*100,y=(r+BOARD_RADIUS)*86.6;
      HEX_EDGES.forEach(([x1,y1,x2,y2],i)=>{
        if (!area.has(coordKey(q+DIRECTIONS[i][0],r+DIRECTIONS[i][1]))) next.set(at([x+x1,y+y1]),at([x+x2,y+y2]));
      });
    }
    const start=next.keys().next().value,points=[start];
    for (let point=next.get(start); point && point!==start && points.length<=next.size; point=next.get(point)) points.push(point);
    return `M${points.join('L')}Z`;
  }
  function renderRingOutlines(board) {
    let svg=board.querySelector?.('.ring-outlines');
    if (!svg) {
      board.insertAdjacentHTML?.('beforeend',`<svg class="ring-outlines" viewBox="0 0 ${(BOARD_RADIUS*2+1)*100} ${BOARD_RADIUS*173.2+115.47}" aria-hidden="true" focusable="false"></svg>`);
      svg=board.querySelector?.('.ring-outlines');
    }
    if (!svg) return; // a test page without a full DOM
    const sites=!replayMode && state.actionMode==='terraform' ? terraformSites(ME) : [];
    const outlines=!sites.length ? [] : worldsOf(ME).map(world=>[world,growingRing(world)])
      .filter(([,ring])=>ring.some(key=>sites.includes(key))).map(([world,ring])=>ringOutline(world,ring));
    svg.innerHTML=['ring-casing','ring-line'].map(name=>outlines.map(d=>`<path class="${name}" d="${d}"></path>`).join('')).join('');
  }

  function buildingLabel(planet) {
    const mark = planet.improved ? 'upgraded ' : '';
    if (planet.hasColony) return `${mark}Colony${planet.improved && planet.tradeResource ? ` (2:1 ${RESOURCE_NAMES[planet.tradeResource]})` : ''}`;
    if (planet.upgrade === 'starbase') return `${mark}Shipyard`;
    if (planet.upgrade) return mark + STRUCTURES[planet.upgrade].name;
    return 'Open site';
  }

  // The map legend's pieces, each with its price and its description, whose {name}s are filled
  // with the rules' numbers. Both come from the rules crate: rules-data.js, which
  // `cargo run -p heirs-rules -- --interface` writes from crates/heirs-rules/src/rules.rs (#220).
  // An engine run without the page's rules data (a test harness, the card gallery) shows its own
  // values instead; test-galactic-reach-dialogs.cjs checks that the two agree.
  const LEGEND_PIECES = [
    ['colony',LEGEND_NAMES.colony,'Colonize'],['harvester',LEGEND_NAMES.harvester,'BuildHarvester'],['starbase',LEGEND_NAMES.starbase,'BuildShipyard'],
    ['settler',LEGEND_NAMES.settler,'CommissionSettler'],['explorer',LEGEND_NAMES.explorer,'CommissionExplorer'],['fleet',LEGEND_NAMES.fleet,'CommissionFleet']
  ];
  function legendRules() {
    const data = globalThis.heirsRules;
    if (data?.orders && data?.numbers) return data;
    const cost = type => type === 'colony' ? { biomass: COLONY_LIFE_COST } : SHIP_STATS[type]?.cost || STRUCTURES[type]?.cost;
    return { numbers: { colony_prestige: COLONY_PRESTIGE, fleets_per_hex: MAX_FLEETS_PER_GROUP, harvester_yield: HARVESTER_YIELD,
        upgrade_prestige: UPGRADE_PRESTIGE, upgrade_production: UPGRADE_PRODUCTION, upgrade_ship_discount: UPGRADE_SHIP_DISCOUNT },
      orders: Object.fromEntries(LEGEND_PIECES.map(([type,,order]) => [order, { cost: cost(type) }])) };
  }
  function legendPieces() {
    const rules = legendRules();
    const price = type => costWords(upgradedShipCost(type, rules.orders[LEGEND_PIECES.find(([piece]) => piece === type)[2]].cost, rules.numbers.upgrade_ship_discount));
    const numbers = { ...rules.numbers, upgraded_yield: rules.numbers.harvester_yield + rules.numbers.upgrade_production,
      settler_price: price('settler'), explorer_price: price('explorer'), fleet_price: price('fleet') };
    return LEGEND_PIECES.map(([type, label, order]) => {
      const facts = LEGEND_TOOLTIPS[type].map(fact => fact.replace(/\{(\w+)\}/g, (_, name) => numbers[name]));
      return { type, label, cost: rules.orders[order].cost, facts };
    });
  }

  // A piece's facts as a bulleted list, prices in resource symbols.
  const factList = facts => facts.map(fact => `<li>${amountDots(fact)}</li>`).join('');
  const legendName = ({type, label}) => `<button type="button" class="legend-cost-name legend-piece-help" data-piece="${type}" aria-controls="piece-popover" aria-expanded="false">${BOARD_ICONS[type]}<b>${label}</b></button>`;

  // A unit's or building's information (rules #shared-board), in place of a map key: its symbol,
  // name and owner, its price as the legend prints it, and what it does. An Archaeologist's adds
  // Excavate's price, which it pays at a relic site (rules #excavation). Every symbol in it is as
  // large as a board hex (--piece-symbol). Prices and numbers come from the rules crate, like the
  // legend's (legendPieces).
  const PIECE_VERBS = { settler: 'Construct', explorer: 'Construct', fleet: 'Construct', colony: 'Colonize', harvester: 'Construct', starbase: 'Construct' };
  function pieceInfo(type, owner = null, count = 1) {
    const piece = legendPieces().find(entry => entry.type === type);
    if (!piece) return null;
    return {
      title: count > 1 ? `${count} ${PIECE_PLURALS[type]}` : piece.label,
      symbol: boardGlyph(type, false),
      owner: owner === null || !state.players[owner] ? '' : state.players[owner].name,
      color: owner === null || !state.players[owner] ? '' : playerColor(owner),
      prices: `<div class="piece-price" data-price="${PIECE_VERBS[type].toLowerCase()}"><span class="piece-price-word">${PIECE_VERBS[type]}</span>${costClusters(piece.cost)}</div>`,
      facts: piece.facts,
    };
  }
  // A resource clock's numbers (rules #resource-numbers), shown for the symbol in its middle.
  function resourceInfo(clock) {
    const { resource, now, limit, rate } = clock.dataset;
    return { title: RESOURCE_NAMES[resource], symbol: resourceDot(resource, '', true), owner: '', color: '', prices: '',
      facts: [`Have ${now}`, `Limit ${limit}`, `Production ${rate} per round`] };
  }
  // Pointing at a clock's symbol, or tapping it, shows them; a drag or tap still trades.
  function setupResourceInfo() {
    const grid = $('#resource-grid'), box = $('#piece-popover');
    if (!grid?.addEventListener || !box) return;
    const clockAt = event => {
      const clock = event.target?.closest?.('.resource-box'), r = clock?.querySelector('.resource-box > .resource-symbol')?.getBoundingClientRect();
      return r && Math.hypot(event.clientX - (r.left + r.right) / 2, event.clientY - (r.top + r.bottom) / 2) <= r.width / 2 ? clock : null;
    };
    const shown = () => box.matches(':popover-open') ? box.dataset.resource : '';
    let pointed = '', touched = false;
    grid.addEventListener('pointermove', event => {
      if (event.pointerType !== 'mouse' || piecePinned) return;
      const clock = event.buttons ? null : clockAt(event), resource = clock?.dataset.resource || '';
      if (resource === pointed) return;
      pointed = resource;
      clearTimeout(pieceHoverTimer);
      if (!clock) { if (shown()) hidePieceInfo(); return; }
      pieceHoverTimer = setTimeout(() => {
        const now = grid.querySelector(`.resource-box[data-resource="${resource}"]`);
        if (now) showPieceInfo(now, now, false);
      }, 150);
    });
    grid.addEventListener('pointerleave', () => { pointed = ''; if (!piecePinned) hidePieceInfo(); });
    grid.addEventListener('pointerdown', event => { touched = event.pointerType !== 'mouse'; if (!touched) hidePieceInfo(); });
    grid.addEventListener('click', event => {
      if (!touched || event.detail === 0) return;
      const clock = clockAt(event), again = clock && shown() === clock.dataset.resource;
      hidePieceInfo();
      if (clock && !again) showPieceInfo(clock, clock, true);
    }, true);
  }
  // The clocks are drawn again as resources change: an open bubble follows its numbers.
  function refreshResourceInfo() {
    const box = $('#piece-popover'), resource = box?.dataset?.resource;
    if (!resource || !box.matches?.(':popover-open')) return;
    const clock = $(`#resource-grid .resource-box[data-resource="${resource}"]`);
    if (!clock) { hidePieceInfo(); return; }
    if (piecePinned) piecePinned = clock;
    $('#piece-text').innerHTML = factList(resourceInfo(clock).facts);
  }
  // Pointing at a piece on the map shows its information beside the hex; it goes when the pointer
  // leaves the piece, and the pointer passes through it. Choosing a piece in the Sector Scan (a
  // click or a tap, on every device) shows it beside the scan until Close, Escape, a click elsewhere
  // or the scan closing. The board's own clicks are untouched: a hex still selects, moves, builds
  // and commissions.
  let pieceHoverTimer = 0, piecePinned = null;
  function showPieceInfo(source, anchor, pinned) {
    const box = $('#piece-popover');
    if (!box?.showPopover || !source?.dataset) return;
    const owner = source.dataset.owner === undefined || source.dataset.owner === '' || source.dataset.owner === 'null' ? null : Number(source.dataset.owner);
    const info = source.dataset.resource ? resourceInfo(source) : pieceInfo(source.dataset.piece, owner, Number(source.dataset.count) || 1);
    if (!info) return;
    $('#piece-symbol').innerHTML = info.symbol;
    $('#piece-title').textContent = info.title;
    $('#piece-owner').textContent = info.owner;
    $('#piece-prices').innerHTML = info.prices;
    $('#piece-text').innerHTML = factList(info.facts);
    box.style.setProperty('--piece-owner', info.color || '#f7f0dd');
    // As large as a hex as the map draws it now, whole pixels up.
    const hex = $('#galaxy-board .hex')?.getBoundingClientRect?.().height || 32;
    box.style.setProperty('--piece-symbol', `${Math.ceil(hex)}px`);
    box.classList.toggle('pinned', Boolean(pinned));
    box.dataset.piece = source.dataset.piece || '';
    box.dataset.resource = source.dataset.resource || '';
    box.dataset.owner = source.dataset.owner ?? '';
    $$('#sector-popover .scan-piece[aria-expanded="true"]').forEach(button => button.setAttribute('aria-expanded', 'false'));
    if (pinned && source.matches('button')) source.setAttribute('aria-expanded', 'true');
    piecePinned = pinned ? source : null;
    // Chosen in the Sector Scan, it lives inside the scan, so a click on it (Close) is a click in the
    // scan and leaves the scan open; pointed at on the map, it lives on the page.
    const home = pinned ? source.closest('#sector-popover') || document.body : document.body;
    if (box.parentElement !== home) { if (box.matches(':popover-open')) box.hidePopover(); home.append(box); }
    if (!box.matches(':popover-open')) box.showPopover();
    // Placed once, beside what it describes and never over it or the key beside the map; it does
    // not move while it is shown.
    globalThis.galacticReachGuide?.anchorBubble?.(box, anchor, $$('#map-legend-corner, #hand-row > .game-card.cf-plays-here, #board-primary:not([hidden]), #gr-coach:not([hidden]), .toast' + (info.prices ? '' : ', #resource-grid .resource-box')));
  }
  function hidePieceInfo() {
    clearTimeout(pieceHoverTimer);
    if (piecePinned?.matches?.('button')) piecePinned.setAttribute('aria-expanded', 'false');
    piecePinned = null;
    const box = $('#piece-popover');
    if (box?.matches?.(':popover-open')) box.hidePopover();
  }
  function setupPieceInfo() {
    const board = $('#galaxy-board'), box = $('#piece-popover'), scan = $('#sector-popover');
    if (!board?.addEventListener || !box || !scan) return;
    const hovering = event => event.pointerType === 'mouse' && !event.buttons && !piecePinned;
    // The pieces let the pointer through to their hex (the hex takes every click), and a crowded
    // hex draws them small, so the piece pointed at is the one whose symbol is nearest the pointer.
    const pieceAt = event => {
      let best = null, near = Infinity;
      for (const piece of event.target?.closest?.('.hex')?.querySelectorAll?.('.hex-pieces [data-piece]') || []) {
        const r = piece.getBoundingClientRect(), d = Math.hypot(event.clientX - (r.left + r.right) / 2, event.clientY - (r.top + r.bottom) / 2);
        if (d < near) { near = d; best = piece; }
      }
      return best;
    };
    let pointed = null;
    board.addEventListener('pointermove', event => {
      if (!hovering(event)) return;
      const piece = pieceAt(event) || null;
      if (piece === pointed) return;
      pointed = piece;
      clearTimeout(pieceHoverTimer);
      if (!piece) { hidePieceInfo(); return; }
      if (box.matches(':popover-open') && box.dataset.anchor === piece.closest('.hex')?.dataset.coord && box.dataset.piece === piece.dataset.piece && box.dataset.owner === piece.dataset.owner) return;
      pieceHoverTimer = setTimeout(() => {
        if (!piece.isConnected) return;
        box.dataset.anchor = piece.closest('.hex')?.dataset.coord || '';
        showPieceInfo(piece, piece.closest('.hex') || piece, false);
      }, 150);
    });
    board.addEventListener('pointerleave', () => { pointed = null; if (!piecePinned) hidePieceInfo(); });
    // A press on the board is a move, a build or a hex's scan: the label steps aside for it.
    board.addEventListener('pointerdown', () => { if (!piecePinned) hidePieceInfo(); });
    scan.addEventListener('click', event => {
      const button = event.target?.closest?.('.scan-piece[data-piece]');
      if (!button) return;
      if (piecePinned && piecePinned.dataset.piece === button.dataset.piece && piecePinned.dataset.owner === button.dataset.owner && box.matches(':popover-open')) { hidePieceInfo(); return; }
      box.dataset.anchor = '';
      showPieceInfo(button, button, true);
      if (event.detail === 0) $('#close-piece-info')?.focus?.();
    });
    $('#close-piece-info')?.addEventListener('click', () => { const from = piecePinned; hidePieceInfo(); if (from?.isConnected) from.focus?.(); });
    // Escape closes it first, before the scan beside it.
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !box.matches(':popover-open')) return;
      const from = piecePinned; hidePieceInfo();
      if (from) { event.stopPropagation(); event.preventDefault(); if (from.isConnected) from.focus?.(); }
    }, true);
    document.addEventListener('pointerdown', event => {
      if (!piecePinned || box.contains(event.target) || event.target?.closest?.('.scan-piece[data-piece], .legend-piece-help, #resource-grid .resource-box')) return;
      hidePieceInfo();
    }, true);
    scan.addEventListener('toggle', () => { if (!scan.matches(':popover-open') && !piecePinned?.matches?.('.legend-piece-help, .resource-box')) hidePieceInfo(); });
    const legend = $('#map-legend-corner');
    const legendButton = event => event.target?.closest?.('.legend-piece-help');
    legend?.addEventListener('pointerover', event => {
      const button = legendButton(event);
      if (button && event.pointerType === 'mouse' && !event.buttons && !piecePinned && !button.contains(event.relatedTarget)) showPieceInfo(button, button, false);
    });
    legend?.addEventListener('pointerout', event => {
      const button = legendButton(event);
      if (button && !piecePinned && !button.contains(event.relatedTarget)) hidePieceInfo();
    });
    legend?.addEventListener('focusin', event => {
      const button = legendButton(event);
      if (button?.matches(':focus-visible') && !piecePinned && !box.contains(event.relatedTarget)) showPieceInfo(button, button, false);
    });
    legend?.addEventListener('focusout', event => {
      if (legendButton(event) && !piecePinned) hidePieceInfo();
    });
    legend?.addEventListener('click', event => {
      const button = legendButton(event);
      if (!button) return;
      if (piecePinned === button) { hidePieceInfo(); return; }
      hidePieceInfo();
      showPieceInfo(button, button, true);
      if (event.detail === 0) $('#close-piece-info')?.focus?.();
    });
    window.addEventListener('resize', hidePieceInfo);
  }

  function renderSymbolLegend() {
    $('#resource-legend').innerHTML = `<strong class="legend-heading">Map key</strong>${RESOURCES.map(resource=>`<span>${resourceDot(resource)}${RESOURCE_NAMES[resource]}</span>`).join('')}<span>${TERRITORY_SWATCH}Owner’s colour rings each held planet and marks its buildings</span><span>${RELIC_ICON}Located relic</span><span>● Gray moon · no production</span><span>Worlds are public · Moons and relics start hidden</span>`;
    const pieces = legendPieces();
    // A short key beside the map, so the board teaches itself without opening the Map key: the four
    // resources, each symbol in its colour with its name, then each piece's price in two sections,
    // Buildings and Units, then the card icons. The Map key dialog opens with the same
    // costs (an upright tablet has no corner key), then the full descriptions.
    const corner = $('#map-legend-corner');
    // One printed resource symbol per unit paid, by the card corners' rule (rules #card-corners).
    const costRow = (piece, interactive) => `<div class="legend-cost-row" data-cost-kind="${piece.type}"><dt>${interactive ? legendName(piece) : `<span class="legend-cost-name">${BOARD_ICONS[piece.type]}<b>${piece.label}</b></span>`}</dt><dd>${costClusters(piece.cost)}</dd></div>`;
    const piece = Object.fromEntries(pieces.map(entry => [entry.type, entry]));
    const section = (key, title, rows) => `<div class="legend-section" data-legend-section="${key}"><strong class="legend-section-title">${title}</strong><dl class="legend-cost-list" aria-label="${title}: costs">${rows}</dl></div>`;
    const costList = interactive => {
      const rows = types => types.map(type => costRow(piece[type], interactive)).join('');
      return section('buildings', 'Buildings', rows(['colony', 'harvester', 'starbase']))
        + section('units', 'Units', rows(['settler', 'explorer', 'fleet']));
    };
    const resourceKey = `<div class="legend-section legend-resource-key" data-legend-section="resources" role="list" aria-label="Resources">${RESOURCES.map(resource => `<span class="legend-resource ${resource}" role="listitem" style="--resource:var(--${resource})">${resourceDot(resource, '', true)}<span>${RESOURCE_NAMES[resource]}</span></span>`).join('')}</div>`;
    if (corner) {
      const opened = corner.querySelector?.('.legend-disclosure')?.open;
      corner.innerHTML = resourceKey + costList(true) + `<details class="legend-disclosure"${opened ? ' open' : ''}><summary>Symbol legend</summary><span class="legend-vocab">${VOCAB_LABELS.map(([key,label]) => `<span>${VOCAB_ICONS[key]}${label}</span>`).join('')}<span class="engine-key"${state?.dormantEngine ? '' : ' hidden'}>${ENGINE_ICON}Dormant Engine</span></span></details>`;
      corner.querySelector?.('.legend-disclosure')?.addEventListener('toggle', () => {
        stackLeft();
        fitMap();
      });
    }
    $('#symbol-legend').innerHTML = `<strong class="legend-heading">Costs</strong>${costList(false)}<strong class="legend-heading">Buildings &amp; units</strong>${pieces.map(({ type, label, tip, facts }) =>
      `<div class="tooltip-anchor symbol-legend-item" role="group" tabindex="0" data-tooltip="${tip}" aria-label="${label}. ${tip}"><span class="symbol-legend-name">${boardGlyph(type, false)}${label}</span><ul class="symbol-legend-description">${factList(facts)}</ul></div>`
    ).join('')}<strong class="legend-heading">Card icons</strong><span class="legend-vocab symbol-vocab">${VOCAB_LABELS.map(([key,label]) => `<span>${VOCAB_ICONS[key]}${label}</span>`).join('')}</span>`;
  }

  // Replays reveal every faction's information, so fog never applies there.
  function knownToViewer(cluster) {
    return replayMode || revealEntireMap || clusterKnown(cluster,viewSeat);
  }

  function relicKnownToViewer(planet) {
    return Boolean(planet?.special==='relic' && (replayMode || revealEntireMap || relicKnown(state.clusters[planet.cluster],viewSeat)));
  }

  // The marks a selected hex carries: its own outline and the portal it leads to (as renderBoard).
  function markSelectedHex() {
    const exit = state.selected ? portalExit(state.selected) : null;
    $$('.hex').forEach(hex => {
      hex.classList.toggle('selected', hex.dataset.coord === state.selected);
      hex.classList.toggle('portal-pair', Boolean(exit) && hex.dataset.coord === exit);
    });
  }
  function renderSelection() {
    if (headless) return;
    drawEach({ markSelectedHex, renderInspector, renderRelicRow, syncPlaysHere, positionSectorScan, settleSectorScan,
      guide: () => guide?.rendered?.(guidePort()) });
  }

  function selectHex(key) {
    if (!replayMode) return humanSelectHex(key);
    state.selected = key;
    options.onSelect?.(key);
    render();
  }

  function renderBoard() {
    const board = $('#galaxy-board');
    const relicTargets=new Set(relicMapTargets());
    // The map key explains the portal only in a game that has one (rules #corner-portals).
    $$('.portal-key').forEach(note=>{note.hidden=!Object.keys(state.portalLinks||{}).length;});
    $$('.engine-key').forEach(note=>{note.hidden=!state.dormantEngine;});
    if (!replayMode && ['improve','terraform'].includes(state.actionMode)) state.reachable = mapCardTargets();
    const buildWorlds = new Set();
    if (!replayMode && state.activePlayer === ME && !state.pendingCombat) {
      if (state.pendingColonyBuild?.playerId === ME) {
        for (const coord of state.reachable) buildWorlds.add(colonyId(state.planets[coord]?.cluster));
      } else if (state.pendingConstruct?.playerId === ME) {
        const kinds = [...Object.keys(STRUCTURES).filter(kind => kind !== 'colony'), ...Object.keys(SHIP_STATS)];
        for (const [coord, planet] of Object.entries(state.planets)) {
          if (kinds.some(kind => canSecondConstruct(ME, coord, kind))) buildWorlds.add(colonyId(planet.cluster));
        }
      }
    }
    if (!board.dataset.built) {
      board.style.setProperty('--hex-width', `${100/(BOARD_RADIUS*2+1)}%`);
      board.style.setProperty('--map-row-height', `${200/((BOARD_RADIUS*2+1)*Math.sqrt(3))}cqw`);
      board.style.setProperty('--row-overlap', `${-100/(BOARD_RADIUS*2+1)*Math.sqrt(3)/6}%`);
      for (let r=-BOARD_RADIUS;r<=BOARD_RADIUS;r+=1) {
        const row = document.createElement('div'); row.className = 'map-row';
        const qMin = Math.max(-BOARD_RADIUS,-BOARD_RADIUS-r); const qMax = Math.min(BOARD_RADIUS,BOARD_RADIUS-r);
        const rowScreenX = qMin + r/2;
        row.style.transform = `translateX(${((rowScreenX+BOARD_RADIUS)/(BOARD_RADIUS*2+1))*100}%)`;
        for (let q=qMin;q<=qMax;q+=1) {
          const key = coordKey(q,r);
          const button = document.createElement('button');
          button.type='button'; button.className='hex'; button.dataset.coord=key;
          button.addEventListener('click',event=>{if(!selectHex(key))showSectorScan(event.detail===0);});
          // Pointing at (or focusing) a hex raises the hand cards that could start an order there.
          button.addEventListener('pointerenter',()=>pointAtHex(key));
          button.addEventListener('focus',()=>pointAtHex(key));
          button.addEventListener('pointerleave',()=>pointAtHex(null,key));
          button.addEventListener('blur',()=>pointAtHex(null,key));
          button.innerHTML='<svg class="portal-ring" viewBox="0 0 100 116" aria-hidden="true" focusable="false"><polygon class="portal-ring-base" points="50,3 97,30 97,86 50,113 3,86 3,30"></polygon><polygon class="portal-ring-line" points="50,3 97,30 97,86 50,113 3,86 3,30"></polygon></svg><span class="hex-pieces"><span class="hex-fleets"></span><span class="hex-buildings"></span><span class="special"></span>'+(key===ENGINE_COORD?'<span class="hex-engine-slot"></span>':'')+'</span>';
          row.appendChild(button);
        }
        board.appendChild(row);
      }
      board.dataset.built='1';
    }
    renderTerritory(board,buildWorlds);
    renderRingOutlines(board);
    // Your lined-up Move shows where it leaves from and where it goes (rules #parallel-queue).
    const queuedMove = replayMode ? null : state.parallelTurns?.plan?.move;
    $$('.hex').forEach(hex => {
      const key = hex.dataset.coord;
      const planet = state.planets[key];
      const cluster = planet ? state.clusters[planet.cluster] : null;
      const known = knownToViewer(cluster);
      const relicSignal = relicKnownToViewer(planet);
      const terrain = planet && known ? planet.type : relicSignal ? 'fog scanned relic-signal' : 'space';
      const pulse = relicSignal && viewSeat===ME && key===probePulse;
      hex.className = `hex ${terrain}${pulse ? ' probe-reveal' : ''}`;
      if (portalExit(key)) hex.classList.add('portal-entry');
      if (state.selected && portalExit(state.selected)===key) hex.classList.add('portal-pair');
      if (state.selected === key) hex.classList.add('selected');
      if (state.moveSource === key) hex.classList.add('source');
      if (queuedMove?.source === key) hex.classList.add('source');
      if (queuedMove?.destination === key) hex.classList.add('queued-target');
      const buildWorld = Boolean(known && planet && buildWorlds.has(colonyId(planet.cluster)));
      hex.classList.toggle('build-world', buildWorld);
      if (known && planet) hex.dataset.world = colonyId(planet.cluster);
      else delete hex.dataset.world;
      if (relicMapDraft ? relicTargets.has(key) : state.reachable.includes(key) && !buildWorld) hex.classList.add('target');
      if(relicMapDraft?.ability==='phoenix'&&relicTargets.has(key))hex.classList.add('phoenix-target');
      const fleets = hex.querySelector('.hex-fleets'); const buildings = hex.querySelector('.hex-buildings'); const special = hex.querySelector('.special');
      const shipMarkers=Object.values(state.fleets[key]||{}).reduce((n,fleet)=>n+Object.keys(SHIP_STATS).filter(type=>fleet[type]>0).length,0);
      const markers=shipMarkers+(planet&&known&&hasBuilding(planet)?1:0)+(relicSignal?1:0)+(engineAt(key)?1:0);
      const columns=markers<=1?1:markers<=4?2:Math.ceil(Math.sqrt(markers));
      hex.dataset.markers=String(markers);
      hex.style.setProperty('--marker-columns',columns);
      hex.style.setProperty('--marker-rows',Math.ceil(markers/columns)||1);
      const builder = known && hasBuilding(planet) && planet.owner !== null ? planet.owner : null;
      buildings.classList.toggle('owned',builder !== null);
      hex.classList.toggle('improved',Boolean(known && planet?.improved)); // a black centre (rules #upgrade-cards)
      buildings.style.setProperty('--building-owner',builder === null ? '' : playerColor(builder));
      fleets.innerHTML = fleetSymbolsAt(key);
      if (planet) {
        buildings.innerHTML = known ? buildingSymbols(planet) : '';
        special.innerHTML = relicSignal ? `<span class="hex-relic${planet.relicClaimed ? ' relic-claimed' : ''}">${RELIC_ICON}</span>` : '';
        const buildingText = hasBuilding(planet) ? `, ${buildingLabel(planet)}` : '';
        const fleetText = fleetAriaAt(key);
        hex.setAttribute('aria-label',known?`${planet.name}, ${planet.type}, ${planet.owner===null?'unclaimed':state.players[planet.owner].name}${buildingText}${fleetText ? `, fleet ${fleetText}` : ''}${relicSignal?', relic site':''}`:relicSignal?`Alien relic signal at ${key}; surrounding terrain unknown${fleetText?', fleet '+fleetText:''}`:`Space ${key}${fleetText?', fleet '+fleetText:''}`);
      } else {
        buildings.innerHTML = ''; special.textContent='';
        const fleetText = fleetAriaAt(key);
        hex.setAttribute('aria-label',`Space ${key}${fleetText?', fleet '+fleetText:''}`);
      }
      if (engineAt(key)) hex.setAttribute('aria-label',`${hex.getAttribute('aria-label')}, ${engineWords()}`);
      if (key === ENGINE_COORD) hex.querySelector('.hex-engine-slot').innerHTML = engineAt(key) ? `<span class="hex-engine" style="--engine:${engineColor()}">${ENGINE_ICON}</span>` : '';
      if (portalExit(key)) hex.setAttribute('aria-label',hex.getAttribute('aria-label')+`, corner portal to ${portalExit(key)}, crossing costs 2 movement`);
      hex.querySelectorAll('.hex-pieces .board-icon').forEach((piece,index)=>{piece.dataset.markerRow=String(Math.floor(index/columns));});
    });
  }

  const STRATEGY_DESCRIPTIONS = {
    militaryFocused: 'Builds a two-world economy, gathers groups of up to five Destroyers, and hunts favourable battles. It does not construct Archaeologists or expand beyond its second Colony.',
    military: 'Constructs and gathers Destroyers, defends its Colonies, and seeks favourable battles and captures while still pursuing other scoring opportunities.',
    economy: 'Favours production, capacity and useful market cards while taking Colony, relic and other scoring opportunities.',
    expansion: 'Favours Settlers, new Colonies and captures, supported by the movement and resources needed to reach them.',
    warlord: 'Builds Destroyers first and buys battle cards. Hunts enemy fleets and captures Colonies.',
    expansionist: 'Sends out the most Settlers and captures weakly defended Colonies.',
    archaeologist: 'Keeps up to 2 Archaeologists at work and picks relics that suit its position.',
    terraformer: 'Builds no Settlers and few Destroyers. Fills rings with Terraform and buys Prestige cards.',
    maxbot: 'Opens with Harvesters and an early draw card, wastes little, sends one Settler at a time, and turns to raids and quick Prestige as the game nears its target.'
  };
  function showPrestigeBreakdown(playerId) {
    const points = prestigeBreakdown(playerId);
    $('#prestige-title').textContent = `${state.players[playerId].name} · ${points.total} Prestige`;
    const player = state.players[playerId], worlds = worldsHeld(playerId);
    const human=player.controller==='human'||(!player.controller&&player.strategy==='human');
    $('#faction-profile-description').hidden=human;
    $('#faction-profile-name').textContent=human?'Human player':`${strategyName(player.strategy)||player.strategy||'Unknown profile'} bot`;
    $('#faction-profile-description').textContent=human?'':STRATEGY_DESCRIPTIONS[currentStrategy(player.strategy)]||'This table records no description for this computer profile.';
    $('#prestige-stats').textContent = `${state.activePlayer===playerId && state.winner===null ? 'Acting' : player.passed ? 'Passed' : 'Ready'} · ${worlds} ${worlds===1?'world':'worlds'} · ${player.cardsPurchased||0} cards bought · ${strongestFleet(playerId)} fleet power`;
    $('#prestige-breakdown').innerHTML = [
      ['Worlds, Terraform and Upgrades',points.colonies],
      [`Excavated relics · ${EXCAVATED_RELIC_PRESTIGE} each`,points.relics],[`Decisive combat victories · ${COMBAT_VICTORY_PRESTIGE} each`,points.combat],
      ...(state.dormantEngine?[['Dormant Engine',points.engine]]:[]),['Card Prestige',points.cards]
    ].map(([label,value],i)=>`<div><dt>${label}</dt><dd>${value}</dd></div>`+(i ? '' : worldPrestigeRows(points).map(([name,value])=>`<div class="prestige-card-source"><dt>${name}</dt><dd>${value}</dd></div>`).join(''))).join('') +
      cardPrestigeRows(playerId).map(([name,value])=>`<div class="prestige-card-source"><dt>${esc(name)}</dt><dd>${value}</dd></div>`).join('');
    const dialog = $('#prestige-dialog');
    if (!dialog.open) dialog.showModal();
  }

  // The score card shows only where each faction's Prestige comes from (rules #victory), one column
  // per source.
  const SCORE_SOURCE_COLUMNS = [
    ['colonies', 'Prestige from worlds', () => VOCAB_ICONS.colonize, `${COLONY_PRESTIGE} per Colony, ${RING_PRESTIGE} per full ring and ${UPGRADE_PRESTIGE} per upgraded Colony`],
    ['relics', 'Prestige from relics', () => `<span class="standings-glyph" aria-hidden="true">${RELIC_ICON}</span>`, `${EXCAVATED_RELIC_PRESTIGE} per relic you excavate`],
    ['combat', 'Prestige from battles', () => VOCAB_ICONS.hit, `${COMBAT_VICTORY_PRESTIGE} per decisive victory`],
    ['cards', 'Prestige from cards', () => VOCAB_ICONS.draw, 'amount shown on each card'],
  ];
  // Where a row of symbols does not fit beside the board, the table wraps into two bands (see
  // fitMap), each a table of its own with a row per faction. The layouts that hold the sources in the
  // race's card (renderScoreboard) are SCORE_ONE_CARD.
  let scoreboardLayout = 'side';
  const SCORE_ONE_CARD = ['side', 'side-slim', 'side-tight'];
  // The Dormant Engine has its column only in a game that plays with it (rules #dormant-engine).
  const ENGINE_COLUMN = ['engine', 'Prestige from the Dormant Engine', () => `<span class="standings-glyph" aria-hidden="true">${ENGINE_ICON}</span>`, `${ENGINE_PRESTIGE} at the end of each round you hold the center planet`];
  const scoreColumns = () => state.dormantEngine ? [...SCORE_SOURCE_COLUMNS.slice(0, 3), ENGINE_COLUMN, SCORE_SOURCE_COLUMNS[3]] : SCORE_SOURCE_COLUMNS;
  // What makes up a faction's points from cards, by named card. Everyone may read it: a card is
  // recorded here only when it awards Prestige, which the whole table sees.
  function cardPrestigeRows(playerId) {
    const player=state.players[playerId],sources=Object.entries(player.cardPrestigeSources||{}).filter(([,value])=>value);
    const rows=sources.map(([key,value])=>[ALL_CARDS[key]?.name||key,value]);
    const unnamed=prestigeBreakdown(playerId).cards-sources.reduce((n,[,value])=>n+value,0);
    if(unnamed>0)rows.push(['Earlier card awards (not recorded)',unnamed]);
    return rows;
  }
  // What makes up a faction's points from its worlds: the worlds, then Terraform and Upgrades.
  function worldPrestigeRows(points) {
    return [['World', 'Worlds', points.founded, COLONY_PRESTIGE],
      ['Full ring from Terraform', 'Full rings from Terraform', points.rings, RING_PRESTIGE], ['Upgraded Colony', 'Upgraded Colonies', points.upgrades, UPGRADE_PRESTIGE]]
      .filter(([,,count])=>count).map(([one,many,count,each])=>[`${count} ${count===1?one:many}`,count*each]);
  }
  // A total that lists what it is made of when you point at it, or tap it.
  function pointsCell(player,key,label,title,points,rows) {
    const said=`${player.name}: ${points} ${label}${rows.length?`. ${rows.map(([name,value])=>`${name} ${value}`).join(', ')}`:''}`;
    return `<span role="cell" class="standings-cell card-points${points?'':' zero'}" data-col="${key}"${points?' tabindex="0"':''} aria-label="${esc(said)}">${points}${points?pointsBox(player,title,rows):''}</span>`;
  }
  function pointsBox(player,title,rows) {
    return `<span class="card-points-box" aria-hidden="true"><strong>${esc(player.name)} · ${title}</strong>${rows.map(([name,value])=>`<span><i>${esc(name)}</i><b>${value}</b></span>`).join('')}</span>`;
  }
  // The score card's table: a row per faction, its Prestige from each source (prestigeBreakdown).
  function scoreSourcesTable(tag) {
    const rows = state.players.map((player, id) => [player, id, prestigeBreakdown(id)]);
    const band = (columns, clocks) => {
      const head = columns.map(([key, label, icon, rate]) => {
        const tooltip = rate ? `${label} · ${rate}` : label;
        return `<span role="columnheader" class="standings-head tooltip-anchor" tabindex="0" data-col="${key}" data-tooltip="${esc(tooltip)}" aria-label="${esc(tooltip)}">${icon()}</span>`;
      }).join('');
      const body = rows.map(([player, id, points]) => `<div role="row" class="standings-row" style="--player:${player.color}"><span role="rowheader" class="standings-faction" title="${esc(player.name)}"><span class="sr-only">${esc(player.name)}</span><b aria-hidden="true">${esc(tag(player, id))}</b>${clocks ? turnClockMarkup(id,'stats') : ''}</span>${columns.map(([key, label]) => key==='cards' ? pointsCell(player,key,label,'Cards',points.cards,cardPrestigeRows(id)) : key==='colonies' ? pointsCell(player,key,label,'Worlds',points.colonies,worldPrestigeRows(points)) : `<span role="cell" class="standings-cell${points[key] ? '' : ' zero'}" data-col="${key}" title="${esc(player.name)}: ${points[key]} ${esc(label)}">${points[key]}</span>`).join('')}</div>`).join('');
      return `<div role="row" class="standings-row standings-header"><span role="columnheader" class="standings-faction"><span class="sr-only">Faction</span></span>${head}</div>${body}`;
    };
    const name = columns => columns.map(([, label]) => label.replace(/^Prestige from /, '').toLowerCase()).join(', ');
    const sources = scoreColumns();
    if (scoreboardLayout.endsWith('bands')) return `<div class="standings-stats score-sources" data-bands="2">${[sources.slice(0, 2), sources.slice(2)].map((columns, i) => `<div class="standings-band" role="table" aria-label="Prestige by source ${i + 1} of 2: ${esc(name(columns))} per faction" style="--stat-cols:${columns.length}">${band(columns, i === 0)}</div>`).join('')}</div>`;
    return `<div class="standings-stats score-sources" role="table" aria-label="Prestige by source: ${esc(name(sources))} per faction" style="--stat-cols:${sources.length}">${band(sources, true)}</div>`;
  }

  // The race to the Prestige goal: one lane per faction, in seat order, so every marker sits exactly
  // at its score. Each marker opens that faction's point breakdown; pointing at it or focusing it
  // shows an overview of its points and stats. The acting faction's marker glows.
  function renderScoreboard() {
    const target = victoryTarget();
    const tag = (player,id) => id===ME && !replayMode ? 'You' : player.name.split(/\s+/).filter(Boolean).map(word => word[0]).join('').slice(0,3).toUpperCase();
    const lanes = state.players.map((player,id) => {
      const active = state.activePlayer===id && state.winner===null;
      const status = active ? 'Acting' : player.passed ? 'Passed' : 'Ready';
      const elo = state.replayElo?.[id];
      const eloText = elo ? ` · Elo ${Math.round(elo.before)} → ${Math.round(elo.after)} (${elo.after>=elo.before?'+':''}${(elo.after-elo.before).toFixed(1)})` : '';
      const worlds = worldsHeld(id), breakdown = prestigeBreakdown(id), points = breakdown.total, at = Math.min(100, points / target * 100);
      const sources = [['Worlds', breakdown.colonies], ['Relics', breakdown.relics], ['Battles', breakdown.combat], ...(state.dormantEngine ? [['Engine', breakdown.engine]] : []), ['Cards', breakdown.cards]];
      const overview = `<div class="score-overview" id="score-overview-${id}" role="tooltip"><strong class="score-overview-title"><span>${esc(player.name)} <i>${status}</i></span><b>${points} of ${target}${PRESTIGE_MARK}</b></strong><dl>${sources.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}${PRESTIGE_MARK}</dd></div>`).join('')}</dl><p>${worlds} ${worlds===1?'world':'worlds'} · ${player.cardsPurchased||0} cards bought · ${strongestFleet(id)} fleet power${eloText}</p></div>`;
      const label = `${esc(player.name)}, ${status}: ${points} of ${target} Prestige. Show point breakdown`;
      return `<div class="prestige-lane${at>70?' flip':''}" style="--player:${player.color};--at:${at}%"><button type="button" class="prestige-marker${active?' acting':''}${replayMode&&id===viewSeat?' viewing':''}" data-score-player="${id}" aria-label="${label}" aria-describedby="score-overview-${id}" aria-haspopup="dialog"><b>${points}</b><span class="prestige-name">${esc(tag(player,id))}</span></button>${overview}</div>`;
    }).join('');
    // Each lane starts with its faction's name (the first word; the full name on hover and in the
    // standings table's row header for screen readers).
    const progress=state.parallelTurns;
    const laneLabels={action:'ACT',move:'MOVE',buy:'BUY'};
    // The label has a place of its own, so the panel keeps its size as labels come and go. It stays
    // until that faction chooses its next turn; a choice not yet revealed leaves the place empty.
    const laneSlot=(player,id)=>{
      const chosen=laneLabels[progress?.choices?.[id]];
      if(!progress)return '';
      const last=!chosen&&(player.passed||!progress.ready?.[id])?laneLabels[progress.lastChoices?.[id]]:'';
      return `<span class="turn-lane${last?' last-turn':''}"${last?' title="Last turn"':''}>${chosen||last||''}</span>`;
    };
    const names = state.players.map((player,id) => `<button type="button" data-faction-player="${id}" aria-label="Inspect ${esc(player.name)}" aria-haspopup="dialog" aria-describedby="turn-clock-name-${id}" class="faction-name-button prestige-lane-name${progress?.done?.[id]?' turn-done':''}${state.activePlayer===id && state.winner===null?' acting':''}" style="--player:${player.color}" title="${esc(player.name)}"><span class="turn-clock-name">${esc(id===ME && !replayMode ? 'You' : player.name.split(/\s+/)[0])}</span>${laneSlot(player,id)}${turnClockMarkup(id)}</button>`).join('');
    // The source counts follow the race lanes in the same panel.
    const goal = `<span class="prestige-track-goal">${target}${PRESTIGE_MARK}</span>`, line = `<div class="prestige-line">${lanes}</div>`, sources = scoreSourcesTable(tag);
    $('#prestige-track').innerHTML = SCORE_ONE_CARD.includes(scoreboardLayout)
      ? `<div class="prestige-race">${goal}<div class="prestige-names">${names}</div>${line}${sources}</div>`
      : `<div class="prestige-race">${goal}<div class="prestige-names">${names}</div>${line}</div>${sources}`;
    $('.app-shell')?.style.setProperty('--lanes', state.players.length);
    $$('[data-score-player]').forEach(button=>button.addEventListener('click',()=>showPrestigeBreakdown(Number(button.dataset.scorePlayer))));
    $$('[data-faction-player]').forEach(button=>button.addEventListener('click',()=>showPrestigeBreakdown(Number(button.dataset.factionPlayer))));
    renderHistoryStatus();
    tickTurnClocks();
  }

  function renderResourceTools() {
    $('#resource-tools').hidden = replayMode;
    if (replayMode) return;
    const enabled = canManageResources(ME);
    const player = state.players[ME];
    $('#resource-tools-help').textContent = enabled ? 'Trade with the bank during Operations or Buy, including off turn.' : 'Available during Operations or Buy, including off turn.';
    for (const side of ['give','get']) for (const resource of RESOURCES) {
      const button = $(`#bank-${side}-${resource}`);
      button.disabled = !enabled;
      button.setAttribute('aria-pressed', String(bankSelection[side] === resource));
      button.setAttribute('aria-label',`${side==='give'?'Give '+bankTradeRate(ME,resource):'Receive 1'} ${RESOURCE_NAMES[resource]}`);
    }
    const {give,get} = bankSelection,rate=bankTradeRate(ME,give);
    $('#bank-give-rate').textContent=`Give ${rate}`;
    $('#bank-exchange-preview').innerHTML = give && get
      ? `${resourceDots({[give]:rate})}<span aria-hidden="true">→</span>${resourceDots({[get]:1})}${give===get?'<span>Choose two different resources.</span>':enabled&&player.resources[give]<rate?`<span>You need ${rate} ${RESOURCE_NAMES[give]}.</span>`:''}`
      : '<span>Choose one resource on each side.</span>';
    $('#bank-exchange-button').disabled = !canBankTrade(ME,give,get);
  }


  let matPick = null;

  // The resource card (rulebook #player-mat): one clock face per resource. A ring of DIAL_SCALE small
  // hexes, the most any limit may reach, counts clockwise from 1 at twelve o'clock. A fine circle runs through their centres. Filled hexes are the
  // stock; outlined ones are next round's production up to the limit; faint ones are the room left,
  // so the limit is where they end. Past the limit there are no hexes, since nothing can be stored
  // there, except production that would pass it: crossed-out hexes show how much
  // will not arrive. Each resource's name runs up the left of its dial. No other number is
  // printed; the face's accessible name carries the exact values.
  const DIAL_SCALE = MAX_RESOURCE_LIMIT;
  const DIAL_BAND = 32; // CSS px from the symbol's box to the face's edge and the ring
  const DIAL_HEX = 6.72; // corner radius, shared by all clock positions
  let cardSymbol = 48; // the symbol's box in CSS px: at least a board hex (sizeResourceCard)
  const dialSize = () => cardSymbol + 2 * DIAL_BAND;
  function dialOverflowCross(x, y, radius) {
    return `<path class="dial-overflow-cross" d="M${x - radius} ${y - radius}L${x + radius} ${y + radius}M${x + radius} ${y - radius}L${x - radius} ${y + radius}"/>`;
  }
  function resourceDial(resource, have, cap, rate, size) {
    const c = size / 2, gain = Math.min(cap, have + rate), beyond = Math.min(DIAL_SCALE, have + rate), f = n => +n.toFixed(2);
    const at = (radius, v) => { const a = (2 * (v - 1) / DIAL_SCALE - 0.5) * Math.PI; return [c + radius * Math.cos(a), c + radius * Math.sin(a)]; };
    const radius = c - 8;
    let hexes = '', holes = '';
    for (let v = 1; v <= Math.max(have, cap, beyond); v++) {
      const [x, y] = at(radius, v);
      const points = [0, 1, 2, 3, 4, 5].map(k => { const a = (k / 3 - 0.5) * Math.PI; return `${f(x + DIAL_HEX * Math.cos(a))},${f(y + DIAL_HEX * Math.sin(a))}`; }).join(' ');
      const part = v <= have ? 'now' : v <= gain ? 'gain' : v <= cap ? 'room' : 'beyond';
      // Named ends, for guidance callouts: the last stock hex, the last gained hex and the limit.
      const names = [v === have && 'now', v > have && v === gain && 'gain', v === cap && 'limit'].filter(Boolean).join(' ');
      if (part !== 'beyond') holes += `M${points}Z`;
      hexes += `<polygon class="dial-${part}"${names ? ` data-dial="${names}"` : ''} points="${points}"/>`;
      if (part === 'beyond') hexes += dialOverflowCross(f(x), f(y), 3);
    }
    return `<svg class="resource-dial" viewBox="0 0 ${size} ${size}" aria-hidden="true" focusable="false"><defs><mask id="dial-guide-${resource}"><rect width="${size}" height="${size}" fill="#fff"/><path d="${holes}" fill="#000"/></mask></defs><g mask="url(#dial-guide-${resource})"><circle class="dial-track" cx="${c}" cy="${c}" r="${radius}"/><path class="dial-crosshair" d="M8 ${c}H${size - 8}M${c} 8V${size - 8}"/></g>${hexes}</svg>`;
  }
  // Each face is a tap and drag target for a bank trade (setupMatTrades) when the seat is yours.
  function resourceCard(player, limits, production, mine) {
    const size = dialSize();
    const legend = [['now', 'Stored'], ['room', 'Room left'], ['gain', 'Next gain'], ['beyond', 'Overflow']];
    const key = `<div class="dial-legend" role="group" aria-label="Resource clock key">${legend.map(([kind, label]) => `<span><svg class="dial-swatch" viewBox="0 0 24 24" aria-hidden="true"><polygon class="dial-${kind}" points="12,2 21,7 21,17 12,22 3,17 3,7"/>${kind === 'beyond' ? dialOverflowCross(12, 12, 4) : ''}</svg>${label}</span>`).join('')}</div>`;
    return key + RESOURCES.map(resource => {
      const have = player.resources[resource], cap = limits[resource], next = production[resource];
      const fill = have > cap ? 'over-cap' : have >= cap ? 'at-cap' : have + next > cap ? 'will-cap' : '';
      const improved = bankTradeRate(player.id, resource) === 2;
      const label = `${RESOURCE_NAMES[resource]}: ${have} of ${cap}, +${next} per round${improved ? ', trades 2:1' : ''}`;
      const trade = mine ? `<button type="button" class="resource-face-trade" data-mat-trade="${resource}" aria-label="${label}. Trade ${bankTradeRate(ME,resource)} ${RESOURCE_NAMES[resource]} with the bank: choose this, then the resource to receive, or Discard"></button>` : '';
      return `<article class="resource-box ${resource} resource-face${matPick === resource ? ' mat-picked' : ''}" style="--resource:var(--${resource})" data-resource="${resource}" data-now="${have}" data-limit="${cap}" data-rate="${next}"${fill ? ` data-fill="${fill}"` : ''} aria-label="${label}${fill === 'over-cap' ? ', above the limit' : fill === 'at-cap' ? ', full' : fill === 'will-cap' ? ', next round would pass the limit' : ''}"><span class="dial-name" aria-hidden="true">${RESOURCE_NAMES[resource]}</span>${improved ? '<span class="dial-exchange" aria-hidden="true">2:1</span>' : ''}${resourceDial(resource, have, cap, next, size)}${resourceDot(resource, '', true)}${trade}</article>`;
    }).join('');
  }
  // A face's symbol is at least as tall as a board hex, rounded up to a whole pixel, and the face
  // adds the band around it. fitMap passes the hex: on the landscape table the hex of the largest
  // map its region could hold, so the card's own footprint (the map is fitted around it) never
  // feeds back into its size; elsewhere the hex as drawn, whose size does not depend on the card.
  // A new size draws the faces again; otherwise nothing is measured or drawn here.
  function sizeResourceCard(hex) {
    const root = globalThis.document?.documentElement?.style;
    if (!(hex > 0) || !root) return;
    const symbol = Math.ceil(hex - 0.01);
    // Under 24 px on screen a symbol shows its small rendering (icons.js), whatever its box's CSS size.
    globalThis.document.documentElement.classList.toggle('card-small-symbols', symbol * (Number(root.getPropertyValue('--table-zoom')) || 1) <= 24);
    if (symbol === cardSymbol && root.getPropertyValue('--card-symbol')) return;
    cardSymbol = symbol;
    root.setProperty('--card-symbol', `${symbol}px`);
    root.setProperty('--card-face', `${dialSize()}px`);
    root.setProperty('--card-symbol-share', String(symbol / dialSize()));
    renderResources();
  }
  function renderResources() {
    const player = state.players[viewSeat];
    const production = aiIncome(viewSeat);
    const stored = totalResources(player);
    renderResourceTools();
    if (replayMode) $('#command-eyebrow').textContent = `${player.name.toUpperCase()} · COMMAND`;
    $('#capacity-value').textContent = `${stored} stored · four separate limits`;
    const limits = resourceLimits(viewSeat);
    const mine = !replayMode && viewSeat === ME;
    $('#resource-grid').classList?.toggle('resource-card', true);
    $('#resource-grid').innerHTML = resourceCard(player, limits, production, mine);
    refreshResourceInfo();
  }

  function availableContextOrders(coord, onlyCard = null) {
    if (state.pendingCombat || replayMode || state.winner !== null || state.phase !== 'operations' || state.activePlayer !== ME
      || !['prep','action'].includes(state.turnStage) || state.pendingColonyBuild || state.pendingConstruct || state.pendingTerraform) return [];
    const planet = state.planets[coord], fleet = getFleet(coord,ME);
    const known = planet && clusterKnown(state.clusters[planet.cluster],ME);
    const relicSignal = planet?.special === 'relic' && relicKnown(state.clusters[planet.cluster],ME);
    const orders = [], seen = new Set();
    for (const card of state.players[ME].hand.filter(item => !onlyCard || item.id === onlyCard)) {
      const def = ALL_CARDS[card.key], signature = ['improve','terraform'].includes(def.order) ? `${def.order}:${def.hexes||1}` : `${card.key}:${starterLevel(card)}`; // their versions differ only in price
      if (seen.has(signature)||!operationAllowed(ME,movementOperation(def))) continue;
      seen.add(signature);
      const name = `${def.name}${starterLevel(card)===3?' III':card.upgraded?' II':''}`;
      const add = (type,label,group=null) => orders.push({card:card.id,type,group,label:label===name?name:`${label} · ${name}`,action:label,name});
      if (def.order === 'move' && fleetCount(fleet)) {
        for (const group of ['ships','explorer']) {
          const moving = fleetGroup(fleet,group);
          if (fleetCount(moving) && reachableFrom(coord,ME,movementRange(moving,card),avoidsHostile(def.tag),moving).length)
            add('move',moveOrderLabel(moving),group);
        }
      }
      const canRecoverHere = relicSignal && !planet.relicClaimed && fleet?.explorer > 0;
      const canBuildHere = known && (canBuildStructureAt(ME,coord)
        || canLaunchExplorer(ME,coord) || planet.owner === ME && planet.upgrade === 'starbase');
      if (def.order === 'construct' && canBuildHere) add('construct',name);
      if (['probe','excavate'].includes(def.order) && canRecoverHere) add('excavate','Excavate relic','excavate');
      if (def.order === 'improve' && improveBuilding(ME,coord,card.id,true)) add('improve',`Upgrade ${buildingLabel(planet)}`);
      if (def.order === 'terraform' && terraformCluster(ME,coord) !== null) add('terraform','Terraform');
      if (def.order === 'probe' && probeRelic(ME,coord,card.id,true)) add('probe','Probe nearest relic','probe');
      if (known && def.order === 'colonize' && isColonySite(coord) && fleet?.settler > 0
        && (planet.owner === null && !hasBuilding(planet) || canCaptureAt(coord,ME)))
        add('colonize',planet.owner === null ? 'Found Colony' : 'Capture Colony');
      if (def.relicAbility === 'worldseed' && isWorldseedSite(coord)) add('worldseed','Found Colony');
    }
    return orders;
  }

  function startContextOrder(cardId, coord, group = null) {
    const order = availableContextOrders(coord,cardId).find(item => item.group === group);
    if (!order) return false;
    state.selected = coord;
    if (order.type === 'worldseed') {
      // Dropped on a world: that world is chosen, and Found colony confirms it.
      openRelicChoice(cardId);
      if (!availableRelicChoices().some(action=>action.destination===coord)) { relicChoiceCard=null; toast(`Worldseed needs ${WORLDSEED_LIFE_COST} Life.`); render(); return false; }
      relicMapDraft={ability:'worldseed',anchor:coord,target:null};
      render();
      return true;
    }
    if (state.actionCardId !== cardId || state.actionMode!==order.type) playOrder(cardId,order.type);
    if (state.actionCardId !== cardId || !state.actionMode) return false;
    if (order.type === 'move') prepareHumanMove(coord,group);
    if (order.type === 'excavate') openExcavationRewards();
    if (order.type === 'probe') probeRelic(ME,coord,cardId);
    if (order.type === 'improve') improveBuilding(ME,coord,cardId);
    render(); saveGame();
    return true;
  }

  // Rules #shared-board: when one Construct card is all you could play on a hex, its Sector Scan
  // lists what to construct at once. The card is played only when one of those is chosen.
  function directConstructCard(coord) {
    if (state.actionMode) return null;
    const orders = availableContextOrders(coord);
    return orders.length === 1 && orders[0].type === 'construct' ? state.players[ME].hand.find(card => card.id === orders[0].card) : null;
  }

  // Founds or captures with this card straight from the Sector Scan, with no order started first.
  function colonizeFromMap(cardId, coord) {
    if (state.pendingCombat || state.activePlayer !== ME) return;
    if (!actFromScan(() => applyColonizeOrder(ME,coord,state.players[ME].hand.find(card => card.id === cardId)), cardPlayed(cardId))) toast('You need an eligible Settler on the world’s center hex and the required resources.');
  }

  // The same for Worldseed, which needs no Settler (rules #relic-targeting).
  function worldseedFromMap(cardId, coord) {
    if (state.pendingCombat || state.activePlayer !== ME) return;
    const chosen = (network ? serverHints.relics||[] : relicOperations(ME)).find(action => action.card === cardId && action.ability === 'worldseed' && action.destination === coord);
    if (!chosen || !actFromScan(() => applyRelicAction(ME,chosen), cardPlayed(cardId))) { toast(`Worldseed needs a free world with no ships and ${WORLDSEED_LIFE_COST} Life.`); return; }
    render(); saveGame();
  }

  // Your Move turn, a hex with your units, and one kind of Move card in hand: that card is chosen
  // for you (rules #shared-board). It is spent only when you choose a destination.
  let autoMoveCard = null;
  function startOnlyMove(coord) {
    if (state.actionMode || state.parallelTurns?.choices?.[ME] !== 'move') return false;
    const hand = state.players[ME].hand.filter(card => ALL_CARDS[card.key].order === 'move');
    if (new Set(hand.map(card => `${card.key}:${starterLevel(card)}`)).size !== 1) return false;
    const orders = availableContextOrders(coord);
    if (!orders.length || orders.some(order => order.type !== 'move')) return false;
    playOrder(orders[0].card,'move');
    if (state.actionCardId !== orders[0].card || state.actionMode !== 'move') return false;
    autoMoveCard = orders[0].card;
    prepareHumanMove(coord,orders[0].group);
    return true;
  }

  function renderContextOrders(actions, coord) {
    if (state.actionMode) return;
    if (directConstructCard(coord)) return;
    const orders = availableContextOrders(coord);
    if (!orders.length) {
      if (network?.tabletop) {
        const note=document.createElement('p'); note.className='tabletop-requirement';
        note.textContent=state.activePlayer!==ME || state.phase!=='operations'
          ? 'Inspect and plan now. Choose map orders on your Operations turn.'
          : 'No order in your hand starts here. Choose a sector with your units or an eligible building site.';
        actions.appendChild(note);
      }
      return;
    }
    const list = document.createElement('div');
    list.className = 'context-order-list';
    const title = document.createElement('strong');
    title.textContent = 'Orders from your hand';
    list.appendChild(title);
    const hand = state.players[ME].hand;
    for (const order of orders) {
      // The card's own picture beside what it does here; choosing it starts the order exactly as
      // Use order or a drag would. Pointing at it raises that card in your hand.
      const def = ALL_CARDS[hand.find(card => card.id === order.card)?.key];
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'button scan-order'; button.dataset.scanOrderCard = order.card;
      button.setAttribute('aria-label', order.label);
      if (def?.accent) button.style.setProperty('--card-accent', def.accent);
      button.innerHTML = `<span class="scan-order-art">${def ? cardIllustration(def) : ''}</span><span class="scan-order-text"><strong>${esc(order.action)}</strong>${order.name===order.action?'':`<small>${esc(order.name)}</small>`}</span>`;
      if (['colonize','worldseed'].includes(order.type)) {
        // Colonizing has nothing more to choose: this button shows the price and founds at once.
        const cost = { biomass: order.type === 'worldseed' ? WORLDSEED_LIFE_COST : colonyTerms(def.tag,state.planets[coord].owner !== null).biomass }, have = state.players[ME].resources.biomass;
        button.classList.add('scan-colonize');
        button.disabled = have < cost.biomass;
        button.setAttribute('aria-label', `${order.label}: ${cost.biomass ? `${cost.biomass} Life` : 'free'}${button.disabled ? `, you have ${have}` : ''}`);
        button.insertAdjacentHTML('beforeend', button.disabled ? `<span class="scan-colonize-price">${resourceDots(cost)}<small>You have ${have}</small></span>` : `<span class="scan-colonize-price">${resourceDots(cost)}</span>`);
        button.addEventListener('click', () => (order.type === 'worldseed' ? worldseedFromMap : colonizeFromMap)(order.card, coord));
      } else button.addEventListener('click', () => {
        // Probe and Upgrade have nothing more to choose, so they are done with this click; the others go on from here.
        if (['probe','improve'].includes(order.type)) actFromScan(() => { startContextOrder(order.card, coord, order.group); }, cardPlayed(order.card));
        else startContextOrder(order.card, coord, order.group);
      });
      for (const type of ['pointerenter', 'focus']) button.addEventListener(type, () => { pointedOrderCard = order.card; syncPlaysHere(); });
      for (const type of ['pointerleave', 'blur']) button.addEventListener(type, () => { if (pointedOrderCard === order.card) { pointedOrderCard = null; syncPlaysHere(); } });
      list.appendChild(button);
    }
    actions.appendChild(list);
  }

  // The board teaches what to play: while you point at, focus or choose a hex, the hand cards whose
  // order can start there rise and glow, as a card does while it aims at hexes (Use order or a
  // drag). Pointing at one of the Sector Scan's orders narrows it to that card. Presentation only.
  let pointedHex = null, pointedOrderCard = null;
  function pointAtHex(key, leaving = null) {
    if (leaving && pointedHex !== leaving) return;
    pointedHex = key;
    syncPlaysHere();
  }
  function syncPlaysHere() {
    if (headless) return;
    const scanOpen = $('#sector-popover')?.matches?.(':popover-open');
    const coord = pointedHex || (scanOpen ? state.selected : null);
    const busy = state.actionMode || state.pendingMove || document.body.classList.contains('cf-drag-active') || document.body.classList.contains('cf-aim-active');
    const ids = new Set();
    if (coord && !busy) {
      if (pointedOrderCard && scanOpen && coord === state.selected) ids.add(pointedOrderCard);
      else for (const card of state.players[ME].hand) if (availableContextOrders(coord, card.id).length) ids.add(card.id);
    }
    for (const card of $$('#hand-row > .game-card')) card.classList.toggle('cf-plays-here', ids.has(card.dataset.cardId));
  }

  function renderInspector() {
    const key = state.selected;
    const title = $('#inspect-title'); const scanKind = $('#inspect-kind'); const detail = $('#inspect-detail'); const facts = $('#inspect-facts'); const actions = $('#context-actions');
    actions.innerHTML=''; scanKind.innerHTML=''; detail.textContent=''; facts.innerHTML=''; $('#inspect-hex').innerHTML=key?scanHexPicture(key):'';
    const close = $('#close-sector-scan');
    const closeLabel = scanCanCancelOrder() ? 'Cancel order' : 'Close';
    close.setAttribute('aria-label',closeLabel);
    close.title=`${closeLabel} (Esc)`;
    if (!key) { title.textContent='Select a hex'; detail.textContent='Choose a planet or space hex to inspect ships, control, and possible actions.'; return; }
    renderContextOrders(actions,key);
    const actualPlanet = state.planets[key];
    const planet = actualPlanet && (knownToViewer(state.clusters[actualPlanet.cluster]) || relicKnownToViewer(actualPlanet)) ? actualPlanet : null;
    const exit=portalExit(key),portalFact=exit?scanSymbol(`Corner portal: aligned exit ${exit}, crossing costs 2 movement`,PORTAL_GLYPH+scanWords('Corner portal'),'scan-portal'):'';
    const relicFact=planet&&relicKnownToViewer(planet)?scanSymbol(knownToViewer(state.clusters[planet.cluster])?'Relic site: available':'Relic site: located privately, available',RELIC_ICON+scanWords('Relic site'),'scan-relic'):'';
    if (planet && !knownToViewer(state.clusters[planet.cluster])) {
      title.textContent = 'Alien relic signal';
      detail.textContent = 'The surrounding terrain remains unknown.';
      facts.innerHTML = relicFact+scanFleetSymbols(key)+portalFact;
      return;
    }
    if (planet) {
      title.textContent=planet.name;
      const kindLabel=planet.type==='moon'?'Gray moon: no production':`${RESOURCE_NAMES[planet.type]} world`;
      scanKind.innerHTML=`<span class="scan-kind-symbol" role="img" aria-label="${kindLabel}" title="${kindLabel}">${planet.type==='moon'?'<b class="scan-moon" aria-hidden="true">●</b>':resourceDot(planet.type,'resource-dot-large')}</span>`;
      facts.innerHTML=scanPlanetSymbols(key,planet)+relicFact+(engineAt(key)?scanSymbol(engineWords(),`<i class="scan-engine-icon" style="--engine:${engineColor()}">${ENGINE_ICON}</i>${scanWords('Dormant Engine')}`,'scan-engine'):'');
    } else {
      // Uncharted terrain reads as space too, so the scan never reveals a hidden moon.
      title.textContent='Empty Space';
    }
    facts.innerHTML+=scanFleetSymbols(key)+portalFact;
    if (replayMode) {
      // Recorded decisions replace the live action buttons.
      const pending = state.pendingColonyBuild;
      const notes = [];
      if (pending && state.reachable.includes(key)) notes.push(['Colonize II', `${esc(state.players[pending.playerId].name)} may build here at full cost`]);
      if (state.replayDecision?.coords?.includes(key)) notes.push(['This decision', esc(state.replayDecision.text)]);
      if (state.lastCombat?.coord === key) notes.push(['Last combat', esc(state.lastCombat.outcome)]);
      detail.insertAdjacentHTML('beforeend', notes.map(([label,text])=>`<div class="fact"><span>${label}</span><strong>${text}</strong></div>`).join(''));
      return;
    }
    if(state.pendingConstruct?.playerId===ME) actions.appendChild(actionButton('Stop',stopConstruct));
    if(state.pendingTerraform?.playerId===ME) actions.appendChild(actionButton('Stop',stopTerraform));
    if(state.pendingColonyBuild?.playerId===ME) {
      for(const kind of Object.keys(STRUCTURES)) {
        if(adjacentKeys(state.pendingColonyBuild.colony).includes(key) && canBuildStructureAt(ME,key))
          actions.appendChild(actionButton(`Construct ${STRUCTURES[kind].name}`,()=>actFromScan(()=>finishColonyBuild(ME,key,kind),()=>!state.pendingColonyBuild),canColonyBuild(ME,key,kind),constructionCost(ME,key,kind,null,true)));
      }
      actions.appendChild(actionButton('Finish without constructing',()=>actFromScan(()=>finishColonyBuild(ME),()=>!state.pendingColonyBuild)));
    }
    const directCard=directConstructCard(key);
    if (!state.pendingCombat && state.phase==='operations' && state.activePlayer===ME && (directCard || ['action','construct-again','terraform-again'].includes(state.turnStage))) {
      if (state.actionMode==='move' && state.moveSource===key) {
        const picker=moveUnitPicker(key);
        if (picker) actions.appendChild(picker);
        if (hostileAt(key,ME)) actions.appendChild(actionButton('Fight again here · use Move',()=>humanSelectHex(key),state.reachable.includes(key)));
        if (exit&&state.reachable.includes(exit)) actions.appendChild(actionButton('Cross portal · 2 movement',()=>{
          const moved=humanSelectHex(exit);
          $(`.hex[data-coord="${exit}"]`)?.scrollIntoView?.({block:'center',inline:'center'});
          if(!moved&&!state.pendingCombat)showSectorScan(true);
        }));
      }
      if ((state.actionMode==='construct' || directCard) && planet) {
        const discount=directCard?ALL_CARDS[directCard.key].buildDiscount||null:!state.pendingConstruct?state.actionOptions.discountResource??null:null;
        const buildButton=(label,kind)=>actionButton(label,()=>contextBuild(kind,key,directCard?.id),constructAt(ME,key,kind,discount,true),constructionCost(ME,key,kind,discount));
        if (directCard && directCard.key!=='construct') {
          const using=document.createElement('p'); using.className='scan-using'; using.textContent=`With ${ALL_CARDS[directCard.key].name}`;
          actions.appendChild(using);
        }
        if (canBuildStructureAt(ME,key)) Object.keys(STRUCTURES).filter(kind=>canBuildStructureAt(ME,key,kind)).forEach(kind=>actions.appendChild(buildButton(`Construct ${STRUCTURES[kind].name}`,kind)));
        // Ships head the hex card (rules #building): "Construct", then one button per
        // ship, named for the unit with its symbol and price; the card it brings is in its name.
        const ships=['settler','explorer','fleet'].filter(kind=>kind==='explorer'?canLaunchExplorer(ME,key):planet.upgrade==='starbase');
        if (ships.length) {
          const group=document.createElement('div'); group.className='commission-group'; group.setAttribute('role','group'); group.setAttribute('aria-label','Construct a ship');
          const title=document.createElement('strong'); title.className='commission-title'; title.textContent='Construct'; title.setAttribute('aria-hidden','true'); group.appendChild(title);
          for (const kind of ships) {
            const button=buildButton(SHIP_STATS[kind].name,kind); button.classList.add('commission-unit');
            const cost=constructionCost(ME,key,kind,discount), price=RESOURCES.filter(r=>cost?.[r]).map(r=>`${cost[r]} ${RESOURCE_NAMES[r]}`).join(', ');
            button.setAttribute('aria-label',`Construct ${SHIP_STATS[kind].name}${kind==='settler'?' + Colonize':kind==='explorer'?' + Probe / Excavate':''}: ${price||'free'}`);
            button.insertAdjacentHTML('afterbegin',boardGlyph(kind,false));
            if (kind==='explorer' && !relicsRemain()) {
              button.title='No relics are left to excavate';
              button.setAttribute('aria-label',`Construct ${SHIP_STATS[kind].name}: no relics are left to excavate`);
              button.insertAdjacentHTML('beforeend','<small class="commission-reason">No relics left</small>');
            }
            group.appendChild(button);
          }
          if (typeof actions.prepend==='function') actions.prepend(group); else actions.appendChild(group);
        }
      }

      if (state.actionMode==='terraform' && terraformCluster(ME,key)!==null) actions.appendChild(terraformChoices(key));

      if (state.actionMode==='colonize' && planet) {
        const capture=canCaptureAt(key,ME);
        const eligible=getFleet(key,ME)?.settler>0&&(capture||isColonySite(key)&&planet.owner===null&&!hasBuilding(planet));
        const colonizeCost={ biomass: colonyTerms(state.actionOptions.tag,capture).biomass };
        if (eligible) actions.appendChild(actionButton(capture?'Capture planet':'Found Colony',()=>contextColonize(key),state.players[ME].resources.biomass>=colonizeCost.biomass,colonizeCost));
      }
    }
  }

  // Rules #terraform-cards: the four resources a new hex can have, and what it does to your rings.
  function terraformChoices(coord) {
    const cardId=state.actionCardId, group=document.createElement('div'), title=document.createElement('strong');
    group.className='terraform-group'; group.setAttribute('role','group'); group.setAttribute('aria-label','Choose the new hex’s resource');
    title.className='commission-title'; title.textContent='New hex'; group.appendChild(title);
    for (const resource of RESOURCES) {
      const button=actionButton(`${resourceDot(resource)}<span>${RESOURCE_NAMES[resource]}</span>`,()=>{
        if (!(state.pendingTerraform ? actFromScan(()=>finishTerraform(ME,coord,resource),()=>!state.pendingTerraform) : actFromScan(()=>terraform(ME,coord,resource,cardId),cardPlayed(cardId)))) toast('That space cannot be terraformed.');
      });
      button.classList.add('terraform-resource'); button.dataset.terraform=resource;
      button.setAttribute('aria-label',`New ${RESOURCE_NAMES[resource]} hex`);
      group.appendChild(button);
    }
    const id=terraformCluster(ME,coord);
    for (const world of ringsEnded(ME,coord,id)) {
      const note=document.createElement('p'); note.className='terraform-reach';
      note.textContent=`Joins ${state.clusters[id].name} and ends the rings around ${world.name}.`;
      group.appendChild(note);
    }
    const rings=fullRings(ME,state,{coord,world:id})-fullRings(ME);
    if (rings>0) {
      const note=document.createElement('p'); note.className='terraform-reach';
      note.textContent=`Completes ${rings===1?'a ring':`${rings} rings`}: +${rings*RING_PRESTIGE} Prestige.`;
      group.appendChild(note);
    }
    return group;
  }

  function actionButton(label,handler,enabled=true,cost=null) {
    const button=document.createElement('button'); button.type='button'; button.className='button'; button.innerHTML=cost?`<span>${label}</span>${resourceDots(cost)}`:label; button.disabled=!enabled;
    if (network?.tabletop && !enabled && cost) {
      const missing=RESOURCES.filter(r=>(cost[r]||0)>state.players[ME].resources[r]).map(r=>`${cost[r]-state.players[ME].resources[r]} ${RESOURCE_NAMES[r]}`);
      const note=document.createElement('small'); note.className='tabletop-requirement';
      note.textContent=missing.length?`Need ${missing.join(', ')}`:'Requires an eligible site or unit.';
      button.appendChild(note);button.title=note.textContent;
    }
    button.addEventListener('click',handler); return button;
  }



  // The comms feed reads at a glance: who acted (faction colour), what kind of event (icon),
  // resource and Prestige amounts as chips, and a divider per round. The full sentence stays
  // in the entry for screen readers and on hover.
  // Comms feed: one drawn symbol per kind of event (checked in order), so entries read at a glance.
  const LOG_KINDS = [
    ['production', /produced|production|harvest/i],
    ['battle', /attack|battle|combat|destroy|captured|retreat|escape|volley/i],
    ['trade', /trade|offer|exchanged|bank/i],
    ['upgrade', /upgraded/i],
    ['trash', /trash|decommission/i],
    ['buy', /bought|acquired|purchase|activated .* during Buy/i],
    ['convert', /converted|discarded .*(Matter|Energy|Life|Biomass|Data)|to free storage/i],
    ['relic', /relic|excavat|probe|surveyed|located/i],
    ['colonize', /coloniz|colony/i],
    ['build', /built|commission|shipyard|starbase|build/i],
    ['move', /moved|move|jump|portal/i],
    ['draw', /drew|draw/i],
    ['prestige', /prestige|won with/i],
    ['pass', /passed|could not/i],
  ];
  // Kinds of event that are one of the twenty-one symbols draw that symbol; the rest keep a line drawing.
  const LOG_STAR_ICONS = { battle: 'hit', trade: 'trade', relic: 'excavate', colonize: 'colonize', build: 'build', move: 'move', draw: 'draw', prestige: 'prestige' };
  const LOG_ICONS = {
    production: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9 18 18M6 18l2.1-2.1M15.9 8.1 18 6"/>',
    upgrade: '<path d="M6 13l6-6 6 6M6 19l6-6 6 6"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v6M14 11v6"/>',
    buy: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M12 8v8M8 12h8"/>',
    convert: '<path d="M19 9a7.5 7.5 0 0 0-13.4-2M5 15a7.5 7.5 0 0 0 13.4 2"/><path d="M5.6 3v4h4M18.4 21v-4h-4"/>',
    pass: '<path d="M9 5v14M15 5v14"/>',
    event: '<circle cx="12" cy="12" r="3.5"/>',
  };
  const logIcon = kind => LOG_STAR_ICONS[kind] && ICON_SET ? icon(LOG_STAR_ICONS[kind]) : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LOG_ICONS[kind] || LOG_ICONS.event}</svg>`;
  const LOG_RESOURCE = { Matter:'matter', Energy:'energy', Life:'biomass', Biomass:'biomass', Data:'data' };
  function logVisual(text) {
    return esc(text)
      .replace(/(\d+) (?:permanent )?Prestige/g, (_, n) => `<span class="log-prestige">${n}${PRESTIGE_MARK}</span>`)
      .replace(/(\d+) (Matter|Energy|Life|Biomass|Data)\b/g, (_, n, name) => `<span class="log-res ${LOG_RESOURCE[name]}">${resourceDot(LOG_RESOURCE[name])}<b>${n}</b></span>`);
  }
  // On the table the log is a small card of the latest LOG_RECENT entries until it is opened.
  const LOG_RECENT = 3;
  // Opened, it goes back to the start of the game, and new entries leave what you are reading in place.
  let drawnLog = null;
  function renderLog() {
    const list = $('#game-log');
    const open = !!$('.log-panel')?.classList?.contains('open') || (typeof document !== 'undefined' && document.body?.dataset?.drawer === 'comms');
    const entries = open ? state.log : state.log.slice(0,18), drawn = `${open}\n${entries.join('\n')}`;
    if (drawn === drawnLog) return;
    const reading = open && drawnLog?.startsWith('true') && list.scrollTop > 0 ? list.scrollHeight - list.scrollTop : null;
    drawnLog = drawn;
    const parts = [];
    let lastRound = null;
    entries.forEach((item,index) => {
      const match = /^R(\d+) · ([\s\S]*)$/.exec(item), round = match ? match[1] : null, text = match ? match[2] : item;
      // A wide table shows two more entries (log-more) on the comms card.
      const recent = index < LOG_RECENT ? ' log-recent' : index < LOG_RECENT + 2 ? ' log-recent log-more' : '';
      if (round && round !== lastRound) { parts.push(`<li class="log-round${recent}" aria-hidden="true"><span>Round ${round}</span></li>`); lastRound = round; }
      const player = state.players.find(candidate => text.startsWith(candidate.name) && !/^[\p{L}\p{N}]/u.test(text.slice(candidate.name.length)));
      const [kind] = LOG_KINDS.find(([,pattern]) => pattern.test(text)) || ['event'];
      const who = player ? `<span class="log-who" style="--player:${player.color}">${esc(player.name.split(/\s+/).filter(Boolean).map(word => word[0]).join('').slice(0,3).toUpperCase())}</span>` : '<span class="log-who log-table">✦</span>';
      parts.push(`<li class="log-entry log-kind-${kind}${index===0?' log-latest':''}${recent}"><span class="sr-only">${esc(item)}</span><span class="log-line" aria-hidden="true">${who}<span class="log-icon">${logIcon(kind)}</span><span class="log-text">${logVisual(player ? text.slice(player.name.length).trimStart() : text)}</span></span></li>`);
    });
    list.innerHTML = parts.join('');
    if (reading !== null) list.scrollTop = list.scrollHeight - reading;
    else if (!open) list.scrollTop = 0;
  }

  // Printed emblems reuse the board's unit vocabulary. They are decorative;
  // the card text and existing action buttons remain the source of its effect.
  // Each card design shows one public-domain artwork from the National Gallery of Art
  // (card-art/<card key>.webp; card-art/manifest.json and the card gallery credit them).
  // Like the emblem, the picture never changes what a card does (rulebook #card-art).
  function cardIllustration(definition) {
    const motif = definition.kind === 'Military' || definition.affinity === 'Military' ? 'fleet'
      : {move:'fleet',construct:'starbase',colonize:'colony',probe:'explorer',excavate:'harvester'}[definition.order]
      || (definition.kind === 'Expansion' || definition.affinity === 'Settlement' ? 'colony' : 'starbase');
    const art = FACE_ART_KEYS.get(definition);
    if (art) return `<span class="card-art has-picture" aria-hidden="true"><img class="card-picture" src="card-art/${art}.webp" alt="" loading="lazy" decoding="async" draggable="false"><span class="card-emblem">${BOARD_ICONS[motif]}</span></span>`;
    return `<span class="card-art" aria-hidden="true"><span class="card-orbit"></span>${boardGlyph(motif, false)}<span class="card-registration">HEIRS AD ASTRA</span></span>`;
  }

  function cardMarkup(card, location) {
    const definition=card.key==='keepersArchive'&&!state.parallelTurns
      ?{...ALL_CARDS[card.key],text:LEGACY_KEEPERS_TEXT}:ALL_CARDS[card.key];
    const isHumanOps=!replayMode&&state.phase==='operations'&&state.activePlayer===ME;
    const canResource=location==='hand'&&canConvertCards()&&conversionFits(ME,card);
    const canStoreCard=overflowPlayer()<0;
    const buyExchange=location==='hand'&&state.phase==='buy'&&canPlayExchange(ME,card.id);
    const buyKeepers=!replayMode&&canPlayKeepers(ME,card);
    const canOrder=location==='hand'&&(buyKeepers||((isHumanOps&&['prep','action'].includes(state.turnStage)||buyExchange)&&definition.order&&!definition.battleRelic&&!definition.reaction&&!definition.buyEffect&&(!state.parallelTurns||definition.relicAbility!=='keepers')&&(buyExchange||operationAllowed(ME,movementOperation(definition)))));
    const isSelectedOrder=canOrder&&state.actionCardId===card.id&&Boolean(state.actionMode);
    const canBuyEffect=location==='hand'&&!replayMode&&state.phase==='buy'&&state.activePlayer===ME&&definition.buyEffect;
    const canTrash=location==='hand'&&!replayMode&&state.phase==='buy'&&state.activePlayer===ME&&card.id&&trashEligible(state.players[ME],card,'hand');
    // The order uses the right tab. Probe / Excavate has a separate left Probe
    // tab where other cards normally show their conversion.
    const inHand=location==='hand', probe=card.key==='probe';
    const parts=inHand ? handEffectParts(definition,card) : cardEffectParts(definition,card);
    const effectLabel=cardEffectLabel(parts);
    const orderTab=inHand && !definition.battleRelic && !definition.reaction && (definition.order || definition.buyEffect);
    const orderCorner=(side, words, label, symbols, enabled, mode='')=>{
      const pressed=isSelectedOrder && (!mode || mode===state.actionMode);
      const action=definition.buyEffect ? `data-buy-effect="${card.id}"` : `data-order-card="${card.id}"${mode ? ` data-order-mode="${mode}"` : ''}`;
      const caption=pressed ? (mode ? `Cancel ${words}` : 'Cancel order') : words;
      const hint=esc(`${caption}: ${label}${enabled ? '' : ' (not now)'}`);
      return `<button type="button" class="${side==='right'?'card-symbols':'card-footer'} corner-button order-corner${pressed?' pressed':''}" style="--glyphs:${cornerGlyphs(symbols)}" ${enabled?action:'disabled'} aria-pressed="${pressed}" aria-label="${hint}" title="${hint}">${cardSymbolGroups(symbols)}${cornerLabel(caption)}</button>`;
    };
    const effectCorner=!orderTab ? cardSymbols(definition,card,parts) : probe
      ? orderCorner('right','Excavate','Excavate a relic',parts,canOrder,'excavate')
      : orderCorner('right',(definition.buyEffect||buyKeepers)?'Use in Buy':buyExchange?'Use 2:1':card.key==='excavate'?'Excavate':'Use order',effectLabel,parts,canOrder||canBuyEffect);
    const gain=canConvertCard(card)?conversionGain(card):null, gainText=gain?RESOURCES.filter(r=>gain[r]).map(r=>`${gain[r]} ${RESOURCE_NAMES[r]}`).join(', '):'';
    const gainTab=gain?RESOURCES.filter(r=>gain[r]).map(r=>` tab-${r}`).join(''):'';
    const convertWait=gain&&inHand&&canConvertCards()&&!canResource?'no room under your limit':'not now';
    const convertCorner=probe&&inHand ? orderCorner('left','Probe','Locate a relic',[{key:'probe',count:1}],canOrder,'probe')
      : !gain?'':canResource?`<button type="button" class="card-footer corner-button${gainTab}" data-resource-card="${card.id}" aria-label="Convert to ${gainText}${canStoreCard?'':' (choose excess resources first)'}" title="${canStoreCard?`Convert to ${gainText}`:'Choose excess resources first'}" ${canStoreCard?'':'disabled'}>${cornerDots(gain,'Converts to')}${cornerLabel('Convert')}</button>`
      :inHand?`<button type="button" class="card-footer corner-button${gainTab}" disabled aria-label="Convert to ${gainText} (${convertWait})" title="Convert to ${gainText} (${convertWait})">${cornerDots(gain,'Converts to')}${cornerLabel('Convert')}</button>`:`<div class="card-footer">${cornerDots(gain,'Converts to')}</div>`;
    const textButtons=!inHand?'':`${canOrder&&canConstructDraw(ME,card.id)?`<button class="button button-primary" data-construct-draw="${card.id}" aria-label="Play Construct III to draw one card without constructing">Draw 1 only</button>`:''}${canOrder&&canOrderDraw(ME,card.id)?`<button class="button button-primary" data-order-draw="${card.id}" aria-label="Play Seed Ark to draw two cards instead of colonizing">Draw 2 instead</button>`:''}${canTrash?`<button class="button" data-trash-hand="${card.id}" aria-label="Trash ${esc(definition.name)}: choose a payment">Trash…</button>`:''}${definition.battleRelic?'<span class="muted">Play during battle</span>':definition.reaction&&isHumanOps?'<span class="muted">Automatic reaction</span>':''}`;
    // A resting card shows its name, art and effect cue. Raising it reveals its full face.
    const name=`${definition.name}${starterLevel(card)===3?' III':card.upgraded?' II':''}`;
    const said=printedText(definition,card);
    // A unit's card (Colonize for a Settler, Probe / Excavate and Excavate for an Archaeologist) names its
    // unit in the hand, with the unit's symbol, and keeps its order buttons on top, where a resting
    // card shows them (rules #card-corners): otherwise such a card shows little or nothing.
    const unit=inHand?UNIT_CARDS[card.key]:null;
    const unitName=unit?`<span class="unit-name" aria-hidden="true">${boardGlyph(unit,false)}<b>${SHIP_STATS[unit].name}</b></span>`:'';
    return `<article class="game-card face-card ${definition.kind==='Alien Relic'?'alien-relic':''} ${card.upgraded?'upgraded':''} ${isSelectedOrder?'order-selected':''}${parts.length?' has-symbols':''}${gain?' has-corner-dots':''}${textButtons?' has-buttons':''}${unit?' unit-card':''}${inHand&&(orderTab||gain)?' right-order':''}${probe&&inHand?' probe-card':''}" style="--card-accent:${definition.accent}"${card.id?` data-card-id="${card.id}"`:''}${inHand&&definition.order?` data-order="${definition.order}"`:''}${unit?` data-unit="${unit}"`:''}>${inHand?`${convertCorner}${effectCorner}<span class="hand-card-name" aria-hidden="true">${esc(name)}</span>`:''}${unitName}<span class="card-name sr-only">${name}${unit?` (${SHIP_STATS[unit].name})`:''}</span><span class="card-said sr-only">${esc(said)}</span>${cardFace(definition,card,{hidden:true})}${textButtons?`<div class="card-buttons">${textButtons}</div>`:''}</article>`;

  }

  function deckContents(player) {
    const groups=new Map();
    for (const card of player.deck) {
      const key=`${card.key}:${starterLevel(card)}:${card.starter?1:0}`;
      if (!groups.has(key)) groups.set(key,{key:card.key,upgraded:!!card.upgraded,level:starterLevel(card),starter:!!card.starter,count:0});
      groups.get(key).count++;
    }
    return [...groups.values()].sort((a,b)=>{
      const an=ALL_CARDS[a.key].name, bn=ALL_CARDS[b.key].name;
      return (an<bn?-1:an>bn?1:0) || Number(a.upgraded)-Number(b.upgraded) || Number(b.starter)-Number(a.starter);
    });
  }

  function renderDeck() {
    const player=state.players[viewSeat];
    $('#deck-button').disabled=replayMode;
    $('#deck-button').title=replayMode?'Replays record deck size only.':'Inspect remaining cards without revealing draw order.';
    if (replayMode) return;
    $('#deck-dialog-count').textContent=player.deck.length;
    $('#deck-row').innerHTML=deckContents(player).map(group=>`<div class="deck-card-group"><strong class="deck-card-count">${group.count}×</strong>${cardMarkup(group,'deck')}</div>`).join('') || '<p class="muted discard-empty">Your draw pile is empty. Discarded cards shuffle in when you next need to draw.</p>';
  }

  // A pile looks like a stack of cards: its edge thickens with the count; discard and in
  // play show their top card face up (a replay knows only the discard's size: face down).
  function renderPile(pile, count, top) {
    const button = $(`#${pile}-button`);
    button.style.setProperty('--depth', `${Math.min(6, Math.ceil(count / 3))}px`);
    button.dataset.empty = String(!count);
    const face = button.querySelector('.pile-card');
    if (!face) return;
    const definition = top && ALL_CARDS[top.key];
    face.classList.toggle('face-up', !!definition);
    face.style.setProperty('--card-accent', definition?.accent || 'transparent');
    const topName = definition ? `${definition.name}${starterLevel(top)===3?' III':top.upgraded?' II':''}` : '';
    // Face up, the top card shows its face (rules #card-face).
    face.innerHTML = !topName ? '' : cardFace(definition, top, { hidden: true });
    button.dataset.title ||= button.title;
    button.title = topName ? `${button.dataset.title}. Top card: ${topName}.` : button.dataset.title;
  }

  // Updates a card already on the table to new markup without replacing it.
  function updateHeldCard(held, next) {
    // The card feel's own properties (its place in the fan) stay on the card.
    for (const {name} of [...held.attributes]) if (name!=='style'&&!next.hasAttribute(name)) held.removeAttribute(name);
    for (const {name,value} of next.attributes) if (name!=='style'&&held.getAttribute(name)!==value) held.setAttribute(name,value);
    for (const name of next.style) held.style.setProperty(name,next.style.getPropertyValue(name));
    held.replaceChildren(...next.childNodes);
  }

  // Draws the hand, but leaves every card that is still in it in place, updated only where it
  // changed: a replaced card would fall flat, swing back into the fan and restart its glow, so the
  // whole hand would blink whenever anyone moves. Returns the cards that needed no change at all,
  // buttons included.
  function drawHand(markups, empty) {
    const row=$('#hand-row'), same=new Set();
    if (typeof CSS==='undefined') { row.innerHTML=markups.join('')||empty; return same; }
    const kept=new Map([...row.querySelectorAll(':scope > .game-card[data-card-id]')].map(card=>[card.dataset.cardId,card]));
    const fresh=document.createElement('template');
    fresh.innerHTML=markups.join('')||empty;
    const cards=[...fresh.content.childNodes].map((next,index)=>{
      const held=next.dataset?.cardId&&kept.get(next.dataset.cardId);
      if (!held) { next.drawnMarkup=markups[index]; return next; }
      if (held.drawnMarkup===markups[index]) same.add(held);
      else { updateHeldCard(held,next); held.drawnMarkup=markups[index]; }
      return held;
    });
    const staying=new Set(cards);
    for (const node of [...row.childNodes]) if (!staying.has(node)) row.removeChild(node);
    // Moving a card in the page also restarts it, so only cards out of order are moved, and the
    // card you point at (or have focused) never is: the others go around it.
    const anchor=cards.findIndex(card=>row.contains(card)&&card.matches?.(':hover, :focus-within'));
    if (anchor>=0) {
      for (let i=anchor-1;i>=0;i--) if (cards[i+1].previousSibling!==cards[i]) cards[i+1].before(cards[i]);
      for (let i=anchor+1;i<cards.length;i++) if (cards[i-1].nextSibling!==cards[i]) cards[i-1].after(cards[i]);
    } else cards.forEach((card,i)=>{if (row.childNodes[i]!==card) row.insertBefore(card,row.childNodes[i]||null);});
    return same;
  }

  // Draws a row of supply cards only when it changed. Returns whether it was drawn, so its
  // buttons need their listeners.
  function drawSupply(row, html, key='') {
    const markup=key+html;
    if (typeof CSS!=='undefined' && row.drawnMarkup===markup) return false;
    row.innerHTML=html;
    row.drawnMarkup=markup;
    return true;
  }

  function renderHand() {
    const player=state.players[viewSeat];
    // Replays record pile sizes, not the order or contents of deck and discard.
    const discardCount=replayMode?player.discardCount:player.discard.length;
    $('#hand-title').dataset.count=player.hand.length;
    $('#deck-count').textContent=replayMode?player.deckCount:player.deck.length;
    renderDeck();
    $('#hand-pile-count').textContent=player.hand.length;
    $('#discard-count').textContent=discardCount;
    $('#in-play-count').textContent=player.inPlay.length;
    // Rules #storage-allocation: the permanent Storage pile beside the mat.
    const stored=player.storage||[];
    $('#storage-pile-count').textContent=stored.length;
    $('#storage-pile').setAttribute('aria-label',`Storage pile: ${stored.length} Capacity Module${stored.length===1?'':'s'}`);
    $('#storage-pile').title=stored.length?`Storage pile: ${stored.map(c=>RESOURCES.filter(r=>c.allocation?.[r]).map(r=>`+${c.allocation[r]} ${RESOURCE_NAMES[r]}`).join(', ')).join(' · ')}.`:'Storage pile: played Capacity Modules stay here.';
    renderPile('deck', replayMode?player.deckCount:player.deck.length, null);
    renderPile('discard', discardCount, replayMode?null:player.discard.at(-1));
    renderPile('in-play', player.inPlay.length, player.inPlay.at(-1));
    $('#in-play-dialog-count').textContent=player.inPlay.length;
    $('#in-play-row').innerHTML=player.inPlay.length?player.inPlay.map(card=>cardMarkup(card,'inPlay')).join(''):'<p class="muted discard-empty">No cards in play. Used cards stay here until the shared round cleanup.</p>';
    $('#discard-dialog-count').textContent=discardCount;
    const keptCards=drawHand(sortedHand(player.hand).map(card=>cardMarkup(card,'hand')),`<p class="muted">${replayMode?`${esc(player.name)}’s hand is empty.`:'Your hand is empty.'}</p>`);
    // Cards kept as they stand already have their listeners.
    const drawn=selector=>$$(selector).filter(button=>!keptCards.has(button.closest?.('#hand-row > .game-card')));
    $('#discard-row').innerHTML=replayMode?'<p class="muted discard-empty">Replays record discard pile size, not its cards.</p>':player.discard.length?[...player.discard].reverse().map(card=>cardMarkup(card,'discard')).join(''):'<p class="muted discard-empty">Your discard pile is empty.</p>';
    drawn('[data-resource-card]').forEach(button=>button.addEventListener('click',()=>playResourceMode(button.dataset.resourceCard)));
    drawn('[data-order-card]').forEach(button=>button.addEventListener('click',()=>{
      playOrder(button.dataset.orderCard,button.dataset.orderMode);
      if (['move','construct','colonize','probe','improve','terraform'].includes(state.actionMode)) $('#table-board')?.scrollIntoView?.({block:'start'});
    }));
    drawn('[data-construct-draw]').forEach(button=>button.addEventListener('click',()=>useConstructDraw(ME,button.dataset.constructDraw)));
    drawn('[data-order-draw]').forEach(button=>button.addEventListener('click',()=>useOrderDraw(ME,button.dataset.orderDraw)));
    drawn('[data-buy-effect]').forEach(button=>button.addEventListener('click',()=>useBuyEffect(button.dataset.buyEffect,ME)));
    drawn('[data-trash-hand]').forEach(button=>button.addEventListener('click',()=>$('#open-trash').click()));
    const prep=state.phase==='operations'&&state.activePlayer===ME&&state.turnStage==='prep';
    const convertAll = $('#convert-all-button');
    // Shown only when it can do something: you may convert now and hold a level I starter.
    convertAll.hidden = !canConvertCards() || !player.hand.some(card => conversionFits(ME, card));
    convertAll.disabled = convertAll.hidden;
    convertAll.innerHTML = `<span>Convert all</span><span class="conversion-symbols" aria-hidden="true">${['matter','energy'].map(resource => resourceDot(resource)).join('')}</span>`;
    $('#finish-construct').hidden=replayMode || !(state.pendingConstruct || state.pendingTerraform) || state.activePlayer!==ME;
    $('#finish-construct').textContent='Stop';
    $('#skip-colony-build').hidden=replayMode || !state.pendingColonyBuild || state.activePlayer!==ME;
    if (replayMode) {
      $('#hand-title').textContent=`${player.name}’s hand`;
      $('#hand-help').textContent=state.pendingColonyBuild?.playerId===viewSeat?'Colonize II: this faction may construct once beside its new Colony at full cost, or finish without constructing.':'Every card this faction holds at this decision. Upgraded starter cards are marked II.';
      return;
    }
    $('#hand-help').textContent=state.pendingTerraform?.playerId===ME?SECOND_HEX_HELP:state.pendingConstruct?.playerId===ME?`${pendingBuildName()}: choose a second full-cost Construct, convert cards if needed, or finish after one.`:state.pendingColonyBuild&&state.activePlayer===ME?'Colonize II: choose an adjacent hex for one building at full cost, convert cards if needed, or finish without building.':prep?'Use an order directly on a card, or convert cards for resources.':state.turnStage==='action'&&state.actionMode?`${state.actionOptions.cardName||'Order'} selected. You may still convert cards, cancel it, trade, or pass.`:state.turnStage==='action'?'Convert cards as needed, play one order card, make a Trade action, or pass.':'Keep Buy cards for your Buy turn and reactions for later attacks. Used cards stay in play; remaining hands and cards in play are discarded at shared round cleanup, then everyone draws five.';
    if(state.phase==='operations'&&state.activePlayer===ME&&['prep','action'].includes(state.turnStage)&&!state.actionMode&&!state.pendingConstruct&&!state.pendingTerraform&&!state.pendingColonyBuild)$('#hand-help').textContent=state.parallelTurns?.status==='action'?'Play non-movement orders, then end your Action turn.':state.parallelTurns?.status==='move'?'Choose one movement order or end your Move turn.':state.operationsTurn?.limit===1?'Hourglass: play one card for this bonus turn.':operationsUsed(ME)?'Keep playing non-movement actions, choose End turn, or End round & buy.':'Play any number of non-movement actions, or one movement alone. Conversions and bank exchanges are free.';
  }

  // The Market and card-selection prompts share the same printed card and cost marks.
  function marketCardMarkup(card,tier,cost,enabled,why,attributes='') {
    const def=ALL_CARDS[card.key],player=state.players[ME],disabled=!enabled;
    const level=card.starter&&starterLevel(card)>1?` ${starterLevel(card)===3?'III':'II'}`:'';
    const note=disabled ? why : '';
    // The market shows each card's face (rules #card-face), its price marked where you cannot pay it yet.
    const limits=cost?resourceLimits(ME):{};
    const priceMarks=Object.fromEntries(RESOURCES.filter(resource=>cost?.[resource]).map(resource=>{const mark=cost[resource]>limits[resource]?'locked':cost[resource]>player.resources[resource]?'short':'';
      return [resource,{mark,label:mark==='locked'?`, above your limit of ${limits[resource]}`:'',title:`${cost[resource]} ${RESOURCE_NAMES[resource]}${mark==='locked'?` · your limit is ${limits[resource]}`:mark==='short'?` · you hold ${player.resources[resource]}`:''}`}];}));
    return `<button type="button" class="game-card face-card ${def.military?'military-market-card':''} ${disabled?'unavailable':''}${cardEffectParts(def,card).length?' has-symbols':''}" style="--card-accent:${def.accent}" ${attributes} ${disabled?'disabled':''} aria-label="${esc(tier.name)}: ${esc(def.code||'')} ${esc(def.name+level)}${def.military?', military deck':''}${cost?`, price ${RESOURCES.filter(r=>cost[r]).map(r=>`${cost[r]} ${RESOURCE_NAMES[r]}${priceMarks[r].label}`).join(', ')}`:''}${disabled?`. Unavailable: ${esc(why)}`:''}"><span class="card-name sr-only">${def.name}${level}</span>${cardFace(def,card,{price:cost||null,priceMarks,hidden:true,note})}</button>`;
  }

  // Rules #market: outside your Buy turn the supply still lights what your resources would buy.
  // Choosing one says why it cannot be bought yet.
  function supplyPreview() {
    return !replayMode && !TUTORIAL && !headless && !myBuyTurn() && state.winner===null && !network?.initial?.watching;
  }
  function notBuyTurn() {
    if (!supplyPreview()) return false;
    toast('Not your buy turn');
    // Shown over the market, where you are looking, rather than in the notices' usual corner.
    const node = document.querySelector('.toast'), market = $('#market-panel')?.getBoundingClientRect?.();
    if (node?.style && market?.width) {
      node.classList.add('market-toast');
      node.style.setProperty('--market-toast-x', `${market.left + market.width / 2}px`);
      node.style.setProperty('--market-toast-y', `${market.top + market.height / 2}px`);
    }
    return true;
  }
  const PREVIEW_OFFER = 'aria-disabled="true" aria-description="Not your buy turn"';

  let trashedCard = null;
  function renderMarket() {
    const humanBuy=!replayMode&&state.phase==='buy'&&state.activePlayer===ME, preview=supplyPreview(), shop=humanBuy||preview;
    const empty=!!state.parallelTurns&&humanBuy&&serverHints.marketAvailable===false;
    $('#market-empty-notice').hidden=!empty;
    $('#market-row').classList.toggle('no-affordable-market',empty);
    const me0=state.players[ME], keeper=keeperMarketActive();
    const keeperOffers=new Set(keeper?availableRelicChoices().map(action=>action.purchase):[]);
    $('#keeper-market-help').hidden=!keeper;
    $('#upgrade-group').classList.toggle('keeper-purchase',keeper&&!!state.parallelTurns);
    $('#market-help').textContent=replayMode?`${state.players[viewSeat].name} purchased ${state.players[viewSeat].cardsPurchased||0} cards.`:`Buy as many cards as you can afford in your Buy turn${purchaseDiscount(me0)?` (${[me0.buyDiscountEach?'Buy card':'',me0.buyHubDiscounts?'Procurement Hub':''].filter(Boolean).join(' + ')}: ${purchaseDiscount(me0)} less of each resource on your next purchase)`:''}; military cards join your military deck. Starter upgrades are paid separately.`;
    $('#basic-market').innerHTML='';
    const labels = $('.market-tier-labels');
    if (labels) labels.innerHTML = replayMode ? '' : MARKET_TIERS.map((tier, index) =>
      `<span class="market-tier-label" data-tier="${tier.id}" style="--tier-row: ${index + 1}"><strong class="market-tier-title">${tier.name}</strong><small class="market-tier-tagline">${tier.tagline}</small></span>`
    ).join('');
    // Rules #market: three slots per tier, most to least expensive. An exhausted deck shows empty slots.
    const slots=MARKET_TIERS.flatMap(tier=>{
      const cards=state.market.map((card,index)=>({card,index,tier})).filter(slot=>marketTier(slot.card.key)===tier.id);
      return [...cards,...Array.from({length:Math.max(0,MARKET_TIER_SLOTS-cards.length)},()=>({tier}))];
    });
    const linedUp=(replayMode?null:state.parallelTurns?.plan?.buys||[])?.map(item=>item.card)||[];
    const marketDrawn=drawSupply($('#market-row'),replayMode?'<p class="muted">Replays record purchases in the game log, not the market row.</p>':slots.map(({card,index,tier})=>{
      if(!card)return `<div class="game-card unavailable market-empty" data-market-tier="${tier.id}" role="note" aria-label="${tier.name} deck empty: this slot stays empty"><span class="card-type">${tier.name}</span><span class="card-name">Deck empty</span></div>`;
      const cost=purchaseCost(me0,card.key);
      // Rules #parallel-buy: a lined-up card stays on display. Choosing it again takes it out.
      const line=!keeper&&!state.parallelTurns?.held?linedUp.indexOf(card.id):-1;
      if(linedUp.includes(card.id))return marketCardMarkup(card,{...tier,name:tier.name+' market'},cost,line>=0,'Lined up',`data-market-tier="${tier.id}" data-card-id="${card.id}" data-lined-up ${line>=0?`data-unplan-market="${line}" aria-pressed="true"`:''}`);
      const enabled=keeper?keeperOffers.has(card.id):shop&&canAfford(me0,cost);
      const reason=marketBlockReason(me0,cost,shop);
      const why=enabled?'':keeper?'No affordable purchase with Keepers’ Archive.':[reason.turn,reason.card].filter(Boolean).join(' ')||'You cannot buy this card now.';
      return marketCardMarkup(card,{...tier,name:tier.name+' market'},cost,enabled,why,`data-buy-market="${index}" data-market-tier="${tier.id}" data-card-id="${card.id}"${preview&&enabled&&!keeper?` ${PREVIEW_OFFER}`:''}`);
    }).join(''),keeper?'keeper ':'');
    if (marketDrawn) $$('[data-buy-market]').forEach(button=>button.addEventListener('click',()=>{
      if(keeper){chooseKeeperOffer(button.dataset.cardId);return;}
      if(notBuyTurn())return;
      if(buyCard(ME,'market',Number(button.dataset.buyMarket))){render();saveGame();}
    }));
    if (marketDrawn) $$('[data-unplan-market]').forEach(button=>button.addEventListener('click',()=>unplanQueued(button.dataset.unplanMarket)));
    $('#finish-buy-button').hidden=!humanBuy;
    $('#hand-finish-buy-button').hidden=!humanBuy;
    for (const id of ['turn-notice','market-notice']) { const notice=$(`#${id}`); notice.hidden=replayMode||!autoNotice; notice.textContent=replayMode?'':autoNotice; }
    if (replayMode) { $('#decommission-area').innerHTML=''; renderUpgradeOffers(false); return; }
    const player=state.players[ME];
    const eligible=trashEligibleCards(player);
    const selectedResource = $('#trash-resource')?.value;
    // Keep the chosen payment while it can still pay; otherwise offer one that can.
    const canPayTrash = resource => player.resources[resource]>=3;
    const trashResource = RESOURCES.includes(selectedResource) && (canPayTrash(selectedResource) || !RESOURCES.some(canPayTrash)) ? selectedResource : RESOURCES.find(canPayTrash) || 'matter';
    const trashOptions = RESOURCES.map(resource =>
      `<option value="${resource}" ${resource===trashResource?'selected':''}>${RESOURCE_NAMES[resource]}</option>`
    ).join('');
    const trashButton = (card, note, blocked) => `<button type="button" class="trash-card-choice${blocked ? ' blocked' : ''}" data-trash="${card.id}" ${!blocked && canPayTrash(trashResource) ? '' : 'disabled'}>
        <span class="sr-only">Trash </span>${cardFace(ALL_CARDS[card.key]||MILITARY_CARDS[card.key],card,{price:null})}
        <small>${note}</small>
      </button>`;
    const trashRow = (id, title, note, cards) => `<section class="trash-row" aria-labelledby="trash-${id}"><div class="trash-row-heading"><h3 id="trash-${id}">${title}</h3>${note ? `<span>${note}</span>` : ''}</div>${cards.length ? `<div class="trash-card-grid">${cards.join('')}</div>` : '<p class="muted">No eligible cards</p>'}</section>`;
    // Battle cards that must stay are shown grayed out, with the reason beside the row's name.
    const battleBlock = battleTrashBlock(player), battlePieces = battleTrashPile(player), battleIds = battlePieces.map(card => card.id);
    const actionButtons = eligible.filter(card => !battleIds.includes(card.id)).map(card =>
      trashButton(card, `${player.inPlay.includes(card) ? 'in play' : player.hand.includes(card) ? 'in hand' : 'in discard'}${card.starter ? ' · starter' : ''}`, false));
    const battleButtons = battlePieces.map(card => trashButton(card, card.starter ? 'starter' : '', battleBlock));
    $('#open-trash').hidden=!humanBuy;
    $('#open-trash').textContent=`Trash a card${eligible.length?` (${eligible.length} eligible)`:''}`;
    // After a trash, the window stays only while you could trash another card.
    const trashed = trashedCard && ![player.hand,player.discard,player.inPlay,player.military,battleStarters(ME)].some(pile=>pile.some(card=>card.id===trashedCard));
    if (trashed) trashedCard = null;
    const trashOver = trashed && !(eligible.length && RESOURCES.some(canPayTrash));
    if ((!humanBuy || trashOver) && $('#trash-dialog').open) $('#trash-dialog').close();
    $('#decommission-area').innerHTML = humanBuy ? `
      <div class="decommission-list">
        <label class="tiles-select">Pay 3 <select id="trash-resource">${trashOptions}</select></label>
        <div id="trash-resource-tiles"></div>
      </div>
${trashRow('action', 'Action deck', '', actionButtons)}${trashRow('military', 'Military deck', battleBlock, battleButtons)}` : '';
    $('#trash-resource')?.addEventListener('change',renderMarket);
    if (humanBuy) renderResourceTiles('trash-resource', 'Pay 3 of', resource => needMore(resource,3));
    $$('[data-trash]').forEach(button=>button.addEventListener('click',()=>{trashedCard=button.dataset.trash;if(decommission(ME,trashedCard,$('#trash-resource').value)){render();saveGame();}}));
    renderUpgradeOffers(humanBuy,preview);
    tierMarket();
  }


  // Why a market card cannot be bought now, read from the same cost, limit and purchase
  // state the engine's buyCard checks: turn is the shared reason, card is this card's own.
  // Market prices mark each resource you cannot pay yet: a padlock where the price is above
  // that resource's limit (raise capacity first), a faded chip where you hold too little.
  const LOCK_ICON = '<svg class="chip-lock" viewBox="0 0 12 14" aria-hidden="true" focusable="false"><path d="M3 6V4.5a3 3 0 0 1 6 0V6" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="1" y="6" width="10" height="7.5" rx="1.6" fill="currentColor"/></svg>';
  function marketCostDots(player,cost) {
    const present=RESOURCES.filter(resource=>cost?.[resource]);
    if (!present.length) return resourceDots(cost);
    const limits=resourceLimits(ME);
    const mark=resource=>cost[resource]>limits[resource]?'locked':cost[resource]>player.resources[resource]?'short':'';
    const marks=Object.fromEntries(present.map(resource=>[resource,{mark:mark(resource),label:mark(resource)==='locked'?`, above your limit of ${limits[resource]}`:'',
      title:`${cost[resource]} ${RESOURCE_NAMES[resource]}${mark(resource)==='locked'?` · your limit is ${limits[resource]}`:mark(resource)==='short'?` · you hold ${player.resources[resource]}`:''}`,icon:mark(resource)==='locked'?LOCK_ICON:''}]));
    return cornerDots(cost,'',marks);
  }
  function marketBlockReason(player,cost,humanBuy) {
    const limits=resourceLimits(ME);
    const turn=!humanBuy?'Buy during your Buy turn.':'';
    const tooSmall=RESOURCES.filter(r=>(cost[r]||0)>limits[r]);
    const short=RESOURCES.filter(r=>(cost[r]||0)>player.resources[r]);
    const card=tooSmall.length?`Raise ${tooSmall.map(r=>`${RESOURCE_NAMES[r]} capacity to ${cost[r]}`).join(' and ')}.`
      :!canAfford(player,cost)&&short.length?`Needs ${short.map(r=>`${cost[r]-player.resources[r]} more ${RESOURCE_NAMES[r]}`).join(' and ')}.`:'';
    const brief=tooSmall.length?`Limit: ${tooSmall.map(r=>`${RESOURCE_NAMES[r]} ${cost[r]}`).join(', ')}`:card;
    return {turn,card,note:brief.replace(/\.$/,'')};
  }
  // Rules #buy: original starters upgrade from hand, discard or in play during your Buy turn.
  // Each starter's next level is offered beside the market like a card; choosing it asks
  // which copy to upgrade and which resource pays. Level I -> II costs 2, II -> III costs 3.
  // Choosing one resource (rules #game-windows): four tiles, each with its colour, symbol, name and
  // the amount you hold. The dropdown they replace stays in the page as the value every caller
  // reads. `why(resource)` says why a resource cannot be chosen.
  function renderResourceTiles(id, label, why = () => '') {
    const box = $(`#${id}-tiles`), select = $(`#${id}`);
    if (!box || !select) return;
    const held = state.players[ME].resources, focused = document.activeElement?.closest?.(`#${id}-tiles`) && document.activeElement.dataset.resourceTile;
    box.innerHTML = `<span class="resource-tiles-label" id="${id}-tiles-label">${label}</span><div class="resource-tiles" role="group" aria-labelledby="${id}-tiles-label">${RESOURCES.map(resource => {
      const reason = why(resource), chosen = select.value === resource;
      return `<button type="button" class="resource-tile ${resource}${reason ? ' cannot' : ''}" style="--resource:var(--${resource})" data-resource-tile="${resource}" aria-pressed="${chosen}" ${reason ? 'disabled' : ''}>${resourceDot(resource, '', true)}<span><b>${RESOURCE_NAMES[resource]}</b><small>${reason || `You have ${held[resource]}`}</small></span></button>`;
    }).join('')}</div>`;
    for (const tile of box.querySelectorAll?.('[data-resource-tile]') || []) tile.addEventListener('click', () => {
      select.value = tile.dataset.resourceTile;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    if (focused) box.querySelector(`[data-resource-tile="${focused}"]`)?.focus();
  }
  const needMore = (resource, amount) => state.players[ME].resources[resource] < amount ? `Need ${amount}, have ${state.players[ME].resources[resource]}` : '';
  let upgradeChoiceKey = null, upgradeChoiceLevel = 2;
  const UPGRADE_STARTERS = ['move','construct'];
  const upgradePile = (player,card) => player.hand.includes(card)?'in hand':player.inPlay.includes(card)?'in play':'in discard';
  function upgradeableStarters(player,key) {
    return [...player.hand,...player.discard,...player.inPlay].filter(card=>card.key===key&&card.starter&&starterLevel(card)<3);
  }
  const LEVEL_NAMES = ['','I','II','III'];
  // Keep each group of three cards or empty slots beside its label, even when narrow
  // drawers wrap a tier onto two lines (rules #market-tiers).
  function tierMarket() {
    [...($('#market-row')?.children || [])].forEach((card, place) => {
      const row = MARKET_TIERS.findIndex(tier => tier.id === card.dataset?.marketTier);
      if (row < 0) return;
      const slot = place % MARKET_TIER_SLOTS;
      card.dataset.tier = MARKET_TIERS[row].id;
      card.style.setProperty('--tier-row', String(row + 1));
      card.style.setProperty('--tier-span', '4');
      card.style.setProperty('--tier-column', String(slot + 2));
      card.style.setProperty('--tier-phone-column', String(slot % 2 + 2));
      card.style.setProperty('--tier-phone-row', String(row * 2 + Math.floor(slot / 2) + 1));
      card.style.setProperty('order', String(place));
    });
  }
  function renderUpgradeOffers(humanBuy, preview = false) {
    const shop=humanBuy||preview;
    const me=state.players[ME], area=$('#upgrade-market');
    area.hidden=replayMode;
    if (replayMode) { area.innerHTML=''; return; }
    const drawn=drawSupply(area,Object.keys(STARTER_PRICES).map(key=>starterOffer(key,shop,preview)).join('')+UPGRADE_STARTERS.flatMap(key=>[2,3].map(level=>{
      // Level II upgrades a level I copy for 2 of one resource; level III a level II copy for 3.
      const def=ALL_CARDS[key], ready=upgradeableStarters(me,key).filter(card=>starterLevel(card)===level-1), price=level===2?2:3;
      const inDeck=me.deck.filter(card=>card.key===key&&card.starter&&starterLevel(card)===level-1).length;
      const note=[ready.length?`${ready.length} ready`:'',inDeck?`${inDeck} in deck`:''].filter(Boolean).join(' · ')||`No level ${LEVEL_NAMES[level-1]} copy`;
      const canPay=RESOURCES.some(resource=>me.resources[resource]>=price);
      const reason=!shop?'Upgrade during your Buy turn.':!ready.length?`No level ${LEVEL_NAMES[level-1]} ${def.name} in hand, discard or in play.`:!canPay?`Needs ${price} of one resource.`:'';
      // The printed text of the copy you get, in the card vocabulary. A card with no conversion box
      // cannot convert, so it says nothing about conversion.
      const copy={key,starter:true,upgraded:true,level}, extraDraw=level===3&&key!=='construct';
      const label=`Upgrade ${esc(def.name)} to level ${LEVEL_NAMES[level]} for ${price} of one resource; does not use a purchase${reason?`. Unavailable: ${reason}`:''}`;
      const payChips=RESOURCES.map(resource=>`<span class="pay-chip ${me.resources[resource]>=price?'can':'cannot'}" data-pay="${resource}" title="Pay ${price} ${RESOURCE_NAMES[resource]}">${resourceDot(resource)}</span>`).join('');
      // The copy you get, as its printed face with "N of any one" as its price; the pay
      // chips beside it choose the resource (rules #card-face).
      return `<button class="game-card upgrade-offer face-card face-offer ${reason?'unavailable':''}" style="--card-accent:${def.accent}" data-upgrade-offer="${key}" data-upgrade-level="${level}" ${reason?`disabled title="${reason}"`:preview?PREVIEW_OFFER:''} aria-label="${label}"><span class="card-name sr-only">${def.name} ${LEVEL_NAMES[level]}</span>${cardFace(def,copy,{anyPrice:price,hidden:true})}<span class="offer-side"><span class="upgrade-price pay-options" aria-hidden="true">${payChips}</span><span class="offer-note">${note}</span></span></button>`;
    })).join('')+capacityOffer(shop,preview)+trashPile(humanBuy));
    if (drawn) {
    $$('[data-upgrade-offer]').forEach(button=>button.addEventListener('click',event=>notBuyTurn()||openUpgradeChoice(button.dataset.upgradeOffer,event.target.closest?.('.pay-chip.can')?.dataset.pay,Number(button.dataset.upgradeLevel))));
    $$('[data-capacity-offer]').forEach(button=>button.addEventListener('click',()=>{if(!notBuyTurn()&&buyCard(ME,'capacity','capacityModule')){render();saveGame();}}));
    $$('[data-starter-offer]').forEach(button=>button.addEventListener('click',()=>{if(!notBuyTurn()&&buyCard(ME,'starter',button.dataset.starterOffer)){render();saveGame();}}));
    $('[data-trash-pile]')?.addEventListener('click',()=>$('#open-trash')?.click());
    $$('#upgrade-market > .face-offer').forEach(button=>['pointerenter','focusin'].forEach(type=>button.addEventListener(type,()=>placeRaisedOffer(button))));
    }
    if ($('#upgrade-dialog').open) renderUpgradeChoice();
  }
  // A raised upgrade face grows leftward from its right edge (card-face.css), clear of its pay chips.
  // Upright it centres on its slot, moved only as far as it must be to stay on screen. The Buy view
  // may be scaled, so the sizes are the face's own and the screen's are divided by its scale.
  function placeRaisedOffer(button) {
    const face=button.querySelector('.card-face');
    if (!face?.getBoundingClientRect||!face.offsetHeight||!globalThis.innerHeight) return;
    const box=face.getBoundingClientRect(), scale=box.height/face.offsetHeight||1, margin=8;
    const raise=parseFloat(getComputedStyle(face).getPropertyValue('--face-raise'))||250;
    const wide=Math.max(Math.min(face.offsetWidth,face.offsetHeight*63/88),raise), tall=wide*88/63;
    const onScreen=top=>Math.min(Math.max(top,(margin-box.top)/scale),(innerHeight-margin-box.top)/scale-tall);
    let top=onScreen((face.offsetHeight-tall)/2), shift=0;
    // A slot at the window's left edge has no room leftward: the face moves right, over its own chips,
    // so it rises clear of its slot instead (above it, or below where there is no room above).
    const spare=box.right-wide*scale-margin;
    if (spare<0) {
      const slot=button.getBoundingClientRect();
      shift=-spare/scale;
      top=slot.top-6-tall*scale>=margin?(slot.top-6-box.top)/scale-tall:onScreen((slot.bottom+6-box.top)/scale);
    }
    button.style.setProperty('--raise-dx',`${Math.round(shift)}px`);
    button.style.setProperty('--raise-dy',`${Math.round(top)}px`);
  }
  // The Trash pile lies with the upgrades: during your Buy turn it opens the trash choice.
  // It is a place on the table, not a card: a dashed outline filling its slot beside the
  // faces, with its price in the faces' form (3 of any one, per card).
  function trashPile(humanBuy) {
    const label=($('#open-trash')?.textContent||'Trash a card').replace('Trash a card','').trim();
    return `<button class="game-card upgrade-offer trash-pile pile-place ${humanBuy?'':'unavailable'}" type="button" data-trash-pile ${humanBuy?'':'disabled title="Trash a card during your Buy turn."'} aria-label="Trash pile: pay 3 of one resource per card to trash from your deck${label?` ${label}`:''}${humanBuy?'':'. Unavailable: during your Buy turn only.'}"><span class="po-face"><span class="po-name">Trash pile</span><span class="po-text">Trash a card for 3 of one resource${label?` ${label}`:''}.</span><span class="po-foot" aria-hidden="true">${faceAnyPrice(3,'per card')}</span></span></button>`;
  }
  // Rules #buy: another level I Move or Construct, at its fixed price. Choosing it buys one.
  function starterOffer(key, shop, preview = false) {
    const me=state.players[ME],def=ALL_CARDS[key],cost=STARTER_PRICES[key],resource=RESOURCES.find(r=>cost[r]),name=`${def.name} I`;
    const price=`${cost[resource]} ${RESOURCE_NAMES[resource]}`,reason=!shop?'Buy during your Buy turn.':!canAfford(me,cost)?`Needs ${price}.`:'';
    const attributes=`style="--card-accent:${def.accent}" data-starter-offer="${key}" ${reason?`disabled title="${reason}"`:preview?PREVIEW_OFFER:''} aria-label="Buy ${esc(name)} for ${price}${reason?`. Unavailable: ${reason}`:''}"`;
    // A short tile above the upgrades; pointing at it raises the whole card.
    const priceMarks={[resource]:{mark:me.resources[resource]<cost[resource]?'short':'',title:price}};
    return `<button class="game-card upgrade-offer starter-offer face-card face-offer ${reason?'unavailable':''}" ${attributes}><span class="card-name sr-only">${name}</span>${cardFace(def,{key,starter:true},{price:cost,priceMarks,hidden:true})}<span class="offer-side" aria-hidden="true"><strong class="starter-name">${name}</strong><span class="starter-price"><b>${cost[resource]}</b>${resourceDot(resource)}</span></span></button>`;
  }
  // Rules #capacity-module: the shared Capacity Module pile lies with the starter upgrades,
  // showing the fixed price (1 of each resource). Choosing it buys one.
  function capacityOffer(shop, preview = false) {
    const me=state.players[ME],def=SUPPLY_CARDS.capacityModule,left=state.capacitySupply||0,cost=storageUpgradeCost(ME),stored=(me.storage||[]).length;
    const reason=!shop?'Buy during your Buy turn.':!left?'The capacity pile is empty.':capacityPoints(ME,1)===0?`All resource limits are at ${MAX_RESOURCE_LIMIT}.`:!canAfford(me,cost)?`Needs ${cost.matter} of each resource.`:'';
    // The module's printed face, its price marked where you hold too little; how many
    // are left and stored beside it.
    const priceMarks=Object.fromEntries(RESOURCES.filter(resource=>cost[resource]).map(resource=>[resource,{mark:me.resources[resource]<cost[resource]?'short':'',title:`${cost[resource]} ${RESOURCE_NAMES[resource]}${me.resources[resource]<cost[resource]?` · you hold ${me.resources[resource]}`:''}`}]));
    return `<button class="game-card upgrade-offer capacity-offer face-card face-offer ${reason?'unavailable':''}" style="--card-accent:${def.accent}" data-capacity-offer="capacityModule" ${reason?`disabled title="${reason}"`:preview?PREVIEW_OFFER:''} aria-label="Buy a Capacity Module for ${cost.matter} of each resource (${stored} in your Storage pile); ${left} left in the pile${reason?`. Unavailable: ${reason}`:''}"><span class="card-name sr-only">${def.name}</span>${cardFace(def,{},{price:cost,priceMarks,hidden:true})}<span class="offer-side"><span class="offer-note">${left} left · ${stored} stored</span></span></button>`;
  }
  function openUpgradeChoice(key, pay, level = 2) {
    if (!tutorialAllows(ME, 'upgrade', { kind: key }) || (TUTORIAL && level !== 2)) return;
    upgradeChoiceKey=key;upgradeChoiceLevel=level;
    const me=state.players[ME], select=$('#upgrade-resource');
    $('#upgrade-pile').value='';
    const price=Math.min(3,...upgradeableStarters(me,key).filter(c=>starterLevel(c)===upgradeChoiceLevel-1).map(upgradePrice));
    if (RESOURCES.includes(pay) && me.resources[pay]>=price) select.value=pay;
    if (!RESOURCES.includes(select.value) || me.resources[select.value]<price) select.value=RESOURCES.find(resource=>me.resources[resource]>=price) || 'matter';
    renderUpgradeChoice();
    if (!$('#upgrade-dialog').open) $('#upgrade-dialog').showModal();
  }
  function renderUpgradeChoice() {
    const key=upgradeChoiceKey, me=state.players[ME];
    if (!key) return;
    const humanBuy=!replayMode&&state.phase==='buy'&&state.activePlayer===ME;
    const resource=$('#upgrade-resource').value, name=ALL_CARDS[key].name;
    const cards=upgradeableStarters(me,key).filter(c=>starterLevel(c)===upgradeChoiceLevel-1);
    const turnReason=!humanBuy?'Upgrade during your Buy turn.':'';
    $('#upgrade-dialog-title').textContent=`Upgrade ${name} to ${LEVEL_NAMES[upgradeChoiceLevel]}`;
    $('#upgrade-dialog-status').textContent=turnReason || `Level ${LEVEL_NAMES[upgradeChoiceLevel-1]} → ${LEVEL_NAMES[upgradeChoiceLevel]} costs ${upgradeChoiceLevel} ${RESOURCE_NAMES[resource]}.`;
    renderResourceTiles('upgrade-resource', `Pay ${upgradeChoiceLevel} of`, type => needMore(type,upgradeChoiceLevel));
    // Only pile placement can distinguish copies of the same starter and level.
    const piles = new Map();
    for (const card of cards) {
      const pile = upgradePile(me,card);
      if (!piles.has(pile)) piles.set(pile,card);
    }
    const pileSelect = $('#upgrade-pile'), selected = pileSelect.value;
    const pile = piles.has(selected) ? selected : piles.keys().next().value;
    pileSelect.innerHTML = [...piles.keys()].map(option=>`<option value="${option}" ${option===pile?'selected':''}>${option}</option>`).join('');
    $('#upgrade-pile-label').hidden = piles.size < 2;
    const choices = [piles.get(pile)].filter(Boolean);
    $('#upgrade-options').innerHTML=choices.length ? choices.map(card=>{
      const price=upgradePrice(card), short=me.resources[resource]<price;
      const label=`Upgrade ${name}`;
      const location=piles.size===1 ? ` <small>${upgradePile(me,card)}</small>` : '';
      return `<button class="button button-primary" type="button" data-upgrade-card="${card.id}" ${turnReason||short?'disabled':''} ${short&&!turnReason?`title="Needs ${price} ${RESOURCE_NAMES[resource]}"`:''}>${label}${location}</button>`;
    }).join('') : `<p class="muted">No upgradeable ${name} is in your hand, discard or in play.</p>`;
    $$('[data-upgrade-card]').forEach(button=>button.addEventListener('click',()=>{
      if (upgradeStarter(ME,button.dataset.upgradeCard,$('#upgrade-resource').value)) { $('#upgrade-dialog').close(); render(); saveGame(); }
    }));
  }
  function battleSideOf(playerId) {
    const battle = state.pendingCombat;
    if (!battle) return null;
    return battle.attackerId === playerId ? 'attacker' : battle.defenderId === playerId ? 'defender' : null;
  }
  function renderMilitaryPile() {
    const button = $('#military-button');
    if (!button) return;
    const player = state.players[viewSeat];
    const side = battleSideOf(viewSeat), left = side ? state.pendingCombat.hands?.[side] : null;
    const counts = countCards(battleDeck(viewSeat)), played = countCards(player.battleDiscard || []);
    const waiting = (player.military || []).filter(card=>!militaryCardAvailable(card)), leaving = leavingBattleCards(viewSeat);
    const nextTurn = waiting.filter(militaryBoughtThisRound), nextRound = waiting.filter(card=>!militaryBoughtThisRound(card)), leavingCounts = countCards(leaving.map(card=>card.key));
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0), toDraw = battlePile(viewSeat).length;
    const unused = left ? Object.values(left).reduce((sum, count) => sum + count, 0) : total;
    $('#military-count').textContent = unused;
    renderPile('military', unused, null);
    button.classList.toggle('in-battle', !!left);
    const who = replayMode ? `${player.name}’s` : 'Your';
    button.setAttribute('aria-label', `${who} military deck: ${total} cards${left ? `, ${unused} in hand in this battle` : ''}. Inspect`);
    $('#military-dialog-count').textContent = total + waiting.length;
    $('#military-dialog-help').textContent = `Draw ${BATTLE_DRAW} each battle, play up to ${BATTLE_VOLLEYS}. ${toDraw} of ${total} left to draw.${nextTurn.length ? ` ${nextTurn.length} available next turn.` : ''}${nextRound.length ? ` ${nextRound.length} available next round.` : ''}${leaving.length ? ` ${leaving.length} trashed, gone next round.` : ''}`;
    $('#military-row').innerHTML = Object.entries(counts).map(([key, count]) => {
      const used = Math.min(count, played[key] || 0), held = left?.[key] || 0;
      const basic = BASIC_TACTICS[key];
      const face = basic ? `<article class="game-card face-card">${cardFace(basic, {}, { price: null })}</article>` : cardMarkup({ key }, 'military');
      const note = [held ? `${held} in hand` : '', used ? `${used} played` : '', leavingCounts[key] ? `${leavingCounts[key]} gone next round` : ''].filter(Boolean).join(' · ');
      return `<div class="deck-card-group${used === count ? ' spent' : ''}"><strong class="deck-card-count">${count}×</strong>${face}${note ? `<small class="military-used">${note}</small>` : ''}</div>`;
    }).join('') + [[nextTurn,'turn'],[nextRound,'round']].flatMap(([cards,when]) => Object.entries(countCards(cards.map(card=>card.key))).map(([key,count]) =>
      `<div class="deck-card-group spent"><strong class="deck-card-count">${count}×</strong>${cardMarkup({key}, 'military')}<small class="military-used">Available next ${when}</small></div>`
    )).join('');
  }

  function renderTrade() {
    ['give','get'].forEach((side,index)=>{
      const select=$(`#trade-${side}-type`);
      if (!select.options.length) {
        select.innerHTML=RESOURCES.map(r=>`<option value="${r}">${RESOURCE_NAMES[r]}</option>`).join('');
        select.value=RESOURCES[index];
      }
    });
    if (!replayMode) {
      const giving=Number($('#trade-give-amount').value)||1;
      renderResourceTiles('trade-give-type', 'You give', resource=>needMore(resource,giving));
      renderResourceTiles('trade-get-type', 'You receive', resource=>resource===$('#trade-give-type').value?'You give this':'');
    }
    $('#trade-form').hidden=replayMode;
    $('#publish-trade').disabled=!(!replayMode&&state.phase==='operations'&&state.activePlayer===ME&&['prep','action'].includes(state.turnStage)&&!state.players[ME].tradeUsed);
    const offers=state.tradeOffers.filter(o=>o.round===state.round || o.status==='open');
    $('#trade-offers').innerHTML=offers.length?[...offers].reverse().map(o=>{
      const canRespond=!replayMode&&tradeResponseAllowed(ME,o), reason=canRespond&&tradeBlockReason(ME,o);
      const status=o.status==='accepted'?`Accepted by ${esc(state.players[o.acceptedBy].name)}`:o.status==='open'?'Open to all factions':o.status[0].toUpperCase()+o.status.slice(1);
      return `<article class="trade-offer"><div class="trade-offer-heading"><strong>${esc(state.players[o.from].name)}</strong><span class="offer-status">${status}</span></div>
        <div class="trade-terms"><span>Offers ${resourceDots({[o.giveType]:o.giveAmount})}</span><span aria-hidden="true">→</span><span>Asks for ${resourceDots({[o.getType]:o.getAmount})}</span></div>
        <p>${o.responses.map((r,id)=>id===o.from?'':`${esc(state.players[id].name)}: ${r==='pending'&&o.status!=='open'?'no response':r}`).filter(Boolean).join(' · ')}</p>
        ${canRespond?`<div class="trade-offer-actions"><button class="button button-primary" data-trade-accept="${o.id}" ${reason?'disabled':''}>Accept offer</button><button class="button button-ghost" data-trade-reject="${o.id}">Reject offer</button></div>${reason?`<p>${reason}</p>`:''}`:''}
        ${!replayMode&&o.from===ME&&o.status==='open'?`<button class="button button-ghost" data-trade-cancel="${o.id}" ${state.activePlayer!==ME?'disabled':''}>Withdraw offer</button>`:''}</article>`;
    }).join(''):'<p class="muted">No offers this round.</p>';
    for (const response of ['accept','reject','cancel']) $$(`[data-trade-${response}]`).forEach(button=>button.addEventListener('click',()=>{
      const id=Number(button.getAttribute(`data-trade-${response}`));
      if (response==='cancel') cancelTrade(ME,id); else {
        tradeDone=()=>!state.tradeOffers.some(o=>o.status==='open'&&o.from!==ME&&o.responses[ME]==='pending');
        if(respondTrade(ME,id,response)===false)tradeDone=null;
      }
    }));
    const pending=state.tradeOffers.filter(o=>o.status==='open'&&(replayMode||o.from!==ME&&o.responses[ME]==='pending')).length;
    $('#open-trade').textContent=pending?`Trade (${pending} open)`:'Trade';
    $('#trade-ledger').innerHTML=state.players.filter(player=>player.id!==viewSeat).map(player=>`<div><span>${esc(player.name)}</span><strong>${state.players[viewSeat].tradesWith[player.id]} completed</strong></div>`).join('');
    closeDoneTrade();
  }

  // Board edges: the round's phases and the primary action.
  // Rules #round: the next hand is drawn at cleanup, so there is no separate Draw step.
  const PLAYER_PHASES = ['operations', 'buy'];
  function renderBoardEdges() {
    $('#stepper-round').textContent = `Round ${state.round}`;
    const steps = $('#phase-stepper-steps');
    const phases = PLAYER_PHASES;
    const current = phases.indexOf(state.phase);
    steps.innerHTML = phases.map((phase, index) => `<li${index === current ? ' class="current" aria-current="step"' : ''}>${phaseLabel(phase)}</li>`).join('');
  }
  // Rules #automatic-turns: with nothing left to play in an Action or Move turn, or to buy in a Buy
  // turn, a large End turn button takes the hand's place and ends the turn after ten seconds,
  // unless you pause it.
  const END_COUNTDOWN = 10;
  let countdown = null;
  function countdownTurn() {
    if (headless || replayMode || TUTORIAL || !network || network.initial?.watching || !serverHints.idle || state.winner !== null
      || !(myBuyTurn() ? overflowPlayer() < 0 : canEndOperationsTurn(ME))) return null;
    return `${state.round}:${state.operationsTurn?.serial ?? ''}:${state.parallelTurns?.choices?.[ME] ?? ''}`;
  }
  // An open window or an order under way is still a choice, so the seconds wait for it.
  const countdownHeld = () => !!(state.actionMode || network?.busy?.() || options.paused?.() || document.querySelector('dialog[open], .trade-drawer.open, html.table-loading-on'));
  function renderEndCountdown() {
    const box = $('#end-countdown');
    if (!box?.style || typeof document.querySelector !== 'function') return;
    const turn = countdownTurn();
    if (turn !== (countdown?.turn ?? null)) {
      clearInterval(countdown?.timer);
      countdown = turn && { turn, left: END_COUNTDOWN, paused: false, last: performance.now(), timer: setInterval(tickEndCountdown, 100) };
      $('#end-countdown-status').textContent = turn ? `Nothing left to ${myBuyTurn() ? 'buy' : 'play'}. Your turn ends in ${END_COUNTDOWN} seconds unless you pause it.` : '';
    }
    document.body.classList.toggle('counting-down', !!countdown);
    box.hidden = !countdown;
    if (countdown) showEndCountdown();
  }
  function showEndCountdown() {
    const box = $('#end-countdown');
    placeEndCountdown(box);
    box.style.setProperty('--left', String(countdown.left / END_COUNTDOWN));
    box.classList.toggle('paused', countdown.paused);
    $('#end-countdown-number').textContent = Math.ceil(countdown.left);
    $('#end-countdown-pause').textContent = countdown.paused ? 'Click to resume' : 'Click to pause';
  }
  // Centered under the board and no taller than the strip below it. The cards you cannot play
  // shrink into what is left of the hand beside the bar.
  function placeEndCountdown(box) {
    const board = $('#galaxy-board')?.getBoundingClientRect?.(), row = $('#hand-row');
    if (!board?.width || !row?.offsetWidth) return;
    box.style.setProperty('--countdown-x', `${board.left + board.width / 2}px`);
    const left = document.querySelector('.pile-stats > button:nth-of-type(3)')?.getBoundingClientRect().right || 0;
    const beside = (board.left + board.width / 2 - left - 12) / (box.offsetWidth / 2);
    box.style.setProperty('--countdown-size', String(Math.max(.6, Math.min(1, (innerHeight - board.bottom) / 134, beside))));
    const cards = [...row.querySelectorAll('.game-card')];
    if (!cards.length) return;
    const zoom = Number(getComputedStyle($('.app-shell')).zoom) || 1, start = cards[0].offsetParent === row ? 0 : row.offsetLeft;
    const offset = card => card.offsetLeft - start, width = cards.at(-1).offsetLeft + cards.at(-1).offsetWidth - cards[0].offsetLeft;
    const room = (box.getBoundingClientRect().left - left - 24) / zoom, size = Math.min(.45, room / width);
    document.body.classList.toggle('no-hand-room', size < .12);
    row.style.setProperty('--idle-size', String(Math.max(.12, size)));
    // Each card moves by itself, so the hand keeps its place and the map its size.
    const from = (left + 12 - row.getBoundingClientRect().left) / zoom;
    for (const card of cards) card.style.setProperty('--idle-x', `${from + (offset(card) - offset(cards[0])) * size - offset(card)}px`);
  }
  function tickEndCountdown() {
    if (!countdown) return;
    const now = performance.now(), passed = (now - countdown.last) / 1000;
    countdown.last = now;
    if (countdown.paused || countdownHeld()) return;
    countdown.left = Math.max(0, countdown.left - passed);
    showEndCountdown();
    if (!countdown.left) endCountedTurn();
  }
  function endCountedTurn() {
    if (!countdown || countdownTurn() !== countdown.turn) return;
    // A refused command leaves the bar there, paused, instead of asking again every tick.
    countdown.left = END_COUNTDOWN; countdown.paused = true;
    if (myBuyTurn()) finishHumanBuy(); else endOperationsTurn(ME);
  }
  function pauseEndCountdown() {
    if (!countdown) return;
    countdown.paused = !countdown.paused; countdown.last = performance.now();
    $('#end-countdown-status').textContent = countdown.paused ? 'Countdown paused.' : `Your turn ends in ${Math.ceil(countdown.left)} seconds.`;
    showEndCountdown();
  }
  function renderBoardPrimary() {
    const primary = $('#board-primary');
    const pass = !$('#pass-button').hidden, finish = !$('#hand-finish-buy-button').hidden, end = !$('#end-turn-button').hidden;
    // After the game the turn's button brings back the final standings.
    if (!replayMode && state.winner !== null) {
      primary.hidden = false;
      primary.innerHTML = '<span class="word">Standings</span>';
      primary.className = 'button board-primary button-primary';
      primary.dataset.target = 'report-button';
      return;
    }
    primary.hidden = replayMode || !(end || pass || finish);
    // Word groups that never break inside, so a narrow layout can stack them (phone.css).
    primary.innerHTML = end ? '<span class="word">End</span> <span class="word">turn</span>' : pass ? '<span class="word">End round &amp;</span> <span class="word">buy</span>' : '<span class="word">Finish</span> <span class="word">Buy</span>';
    primary.className = `button board-primary ${pass ? 'button-danger' : 'button-primary'}`;
    primary.dataset.target = end ? 'end-turn-button' : pass ? 'pass-button' : 'hand-finish-buy-button';
  }

  // Rules #parallel-queue: a bar over the map says what you have lined up, what it waits for, and
  // when a change brought it back to you.
  function queuedTurnText() {
    const turns = state.parallelTurns, plan = turns?.plan, moving = turns?.choices?.[ME] === 'move';
    const names = (turns?.waitingFor || []).map(id => state.players[id].name);
    const ahead = names.length > 1 ? `${names.slice(0,-1).join(', ')} and ${names.at(-1)}` : names[0];
    const waits = !turns?.revealed ? 'everyone to choose' : `${ahead || 'your turn'}${moving && names.length && turns.waitingFor.some(id => turns.choices[id] === 'action') ? ' to finish Action' : ''}`;
    if (turns?.held) return {text:`${moving ? 'Your Move is lined up' : plan?.buys?.length ? 'Your Buy is lined up' : 'Your Buy ends by itself'}. Waiting for ${waits}.`,held:true};
    if (plan?.changed) return {text:serverHints.again ? 'The board changed. Confirm your Move or pick another.' : 'The board changed, so that Move is gone. Pick another.',changed:true};
    if (plan?.missed?.length && !turns.planning) return {text:`${plan.missed.map(key => ALL_CARDS[key].name).join(' and ')} ${plan.missed.length > 1 ? 'were' : 'was'} no longer there. You paid nothing for ${plan.missed.length > 1 ? 'them' : 'it'}.`,changed:true};
    if (turns?.planning) return {text:moving ? `Pick your Move now. It waits for ${waits}.` : `Line up cards now. They wait for ${waits}.`};
    return {text:''};
  }
  function renderQueuedTurn() {
    const bar = $('#queued-turn');
    if (!bar?.style || typeof document.querySelector !== 'function') return;
    const turns = state.parallelTurns, plan = turns?.plan;
    const shown = !replayMode && !!turns && state.winner === null && !state.pendingCombat && !network?.initial?.watching && (turns.planning || turns.held || plan?.changed || plan?.missed?.length);
    const {text = '', held = false, changed = false} = shown ? queuedTurnText() : {};
    const buys = shown ? plan?.buys || [] : [];
    const markup = !shown || !text ? '' : `<span class="queued-turn-text">${esc(text)}</span>${buys.map(({key},item) => {
      const name = ALL_CARDS[key].name;
      return held ? `<span class="queued-card">${name}</span>` : `<button type="button" class="queued-card" data-unplan="${item}" aria-label="Take ${name} out of the line" title="Take it out">${name} <span aria-hidden="true">×</span></button>`;
    }).join('')}${plan?.changed && serverHints.again ? '<button type="button" class="button button-primary" data-again>Move anyway</button>' : ''}${held ? '<button type="button" class="button" data-unplan="">Change</button>' : ''}`;
    if (bar.drawnMarkup !== markup) {
      bar.drawnMarkup = markup;
      bar.innerHTML = markup;
      bar.classList.toggle('changed', changed);
      bar.querySelector('[data-again]')?.addEventListener('click', () => serverHints.again && network.act([serverHints.again]));
      for (const button of bar.querySelectorAll('[data-unplan]')) button.addEventListener('click', () => unplanQueued(button.dataset.unplan));
    }
    bar.hidden = !markup;
    const board = $('#galaxy-board')?.getBoundingClientRect?.();
    if (markup && board?.width) {
      bar.style.setProperty('--queued-x', `${board.left + board.width / 2}px`);
      bar.style.setProperty('--queued-width', `${Math.max(260, board.width - 24)}px`);
      // Just above your hand, over the foot of the map: clear of the standings and the market.
      const hand = $('#hand-row')?.getBoundingClientRect?.();
      bar.style.setProperty('--queued-bottom', `${hand?.height && hand.top > innerHeight / 2 ? innerHeight - hand.top + 10 : 10}px`);
    }
  }
  const unplanQueued = item => network.act([{type:'unplan',...(item === '' ? {} : {item:Number(item)})}]);

  let sunTurn = null;
  function renderHeader() {
    $('#round-value').textContent=state.round;
    $('#phase-value').textContent=phaseLabel(state.phase);
    $('#active-value').textContent=state.winner!==null?'Game over':state.players[state.activePlayer]?.name||'Waiting';
    renderBoardEdges();
    if (replayMode) { renderReplayDecision(); return; }
    const humanTurn=state.activePlayer===ME&&state.winner===null;
    // On your turn your hand glows and gently pulses instead of a 'Your turn' banner; the turn title
    // stays for screen readers.
    document.body?.classList?.toggle('my-turn', humanTurn && !replayMode);
    // The serial distinguishes consecutive Operations turns for the same seat.
    const turn = humanTurn && !network?.initial?.watching && (state.phase === 'operations' || state.phase === 'buy')
      ? `${state.round}:${state.phase}:${state.operationsTurn?.serial ?? ''}` : null;
    if (turn !== sunTurn) {
      sunTurn = turn;
      document.body?.classList?.toggle('turn-sun-pulse', turn !== null);
    }
    const otherHuman=state.players[state.activePlayer]?.controller==='human';
    $('#turn-dot').style.background=state.players[state.activePlayer]?.color||'var(--cyan)';
    $('#turn-title').textContent=state.winner!==null?`${state.players[state.winner].name} won`:humanTurn?'Your turn':state.players[state.activePlayer]?`${state.players[state.activePlayer].name} is acting`:'Waiting for the other factions';
    let instruction='';
    if(state.phase==='operations')instruction=humanTurn?(state.operationsTurn?.limit===1?'Hourglass: play one card for this bonus turn.':state.turnStage==='prep'?operationsUsed(ME)?'Keep playing non-movement actions, or End turn to keep movement for next turn.':'Take any number of non-movement actions, or one movement alone.':'Take any number of non-movement actions, or one movement alone.'):otherHuman?`${state.players[state.activePlayer].name} is choosing an order…`:'Computer rival is evaluating the board…';
    else if(state.phase==='buy')instruction=humanTurn?'Buy now, upgrade or trash cards, then finish to let remaining factions continue.':otherHuman?`${state.players[state.activePlayer].name} is shopping the market…`:'Computer rival is shopping the market…';
    else instruction='Resolving automatic bookkeeping…';
    const parallel=state.parallelTurns;
    document.body.classList.toggle('parallel-play',!!parallel);
    if(parallel) {
      const status=parallel.status;
      instruction=status==='action'?'Play non-movement actions, then end your turn.'
        :parallel.planning||parallel.held?queuedTurnText().text
        :status==='move'?'Take one Move, or end your turn.'
        :status==='choose'?'Choose your turn in secret.'
        :status==='relic'?'Choose a remaining relic reward.'
        :parallel.revealWait?'Your order starts a battle, so it waits until everyone has chosen a turn.'
        :status==='buy'?instruction
        :!parallel.revealed&&TURN_LABELS[parallel.choices?.[ME]]&&!parallel.done?.[ME]?`${TURN_LABELS[parallel.choices[ME]]} chosen. Waiting for the others to choose.`
        :'Waiting for the other factions.';
    }
    if(state.winner!==null)instruction='The game is over.';
    $('#report-button').hidden=state.winner===null&&(!state.lastCombat || !!state.pendingCombat);
    $('#report-button').textContent=state.winner!==null?'Standings':'Combat report';
    $('#turn-instruction').textContent=state.pendingTerraform?.playerId===ME?SECOND_HEX_HELP:state.pendingConstruct?.playerId===ME?`${pendingBuildName()}: construct one more thing at full cost, or finish after one.`:state.pendingCombat?'Battle pending: finish escape and secret card choices.':state.pendingConsortium?'Choose your Trade Consortium gain or exchanges.':state.pendingColonyBuild?.playerId===ME?'Colonize II: choose an adjacent building at full cost, or finish without building.':instruction;
    $('#pass-button').hidden=!!state.parallelTurns||!!state.pendingCombat || !(state.phase==='operations'&&humanTurn&&(state.turnStage==='prep'||state.turnStage==='action'));
    $('#end-turn-button').hidden=!canEndOperationsTurn(ME)||!humanTurn;
    $('#pass-rest-button').hidden=!!state.parallelTurns||$('#end-turn-button').hidden;
    const undoButton=$('#undo-turn-button');
    undoButton.disabled=!!state.pendingConstruct || !!state.pendingTerraform || !!state.pendingCombatReport || !!state.pendingCombat || !turnHistory.undo;
    undoButton.title=turnHistory.undo?`Restore the start of your ${turnHistory.undo.label}`:'Available after you complete a turn';
    if (network) {
      // Shared tables: the table service decides how far back this turn can go.
      undoButton.hidden=!!state.parallelTurns&&(!serverUndo.host||$('#table-menu-button').getAttribute('aria-expanded')!=='true');
      if(state.parallelTurns)undoButton.textContent='Undo turn';
      undoButton.disabled=!serverUndo.available || network.busy();
      if(state.parallelTurns) {
        undoButton.title=serverUndo.available
          ? `Restore the start of ${serverUndo.previous?'the last':'this'} turn for everyone.`
          : serverUndo.reason || 'Available after a player chooses a turn.';
      } else {
        undoButton.title=serverUndo.available
          ? (serverUndo.stop ? `Take back your choices since ${serverUndo.stop} (Undo cannot go back past that).` : 'Restore your latest turn and any later bot turns, until another human acts.')
          : serverUndo.reason || 'Available until another human acts.';
      }
    }
  }

  // Names a recorded decision with the same labels as the live table's buttons.
  // `before` is the replay observer state the decision was made from.
  function describeDecision(seat, action, before, names) {
    const place = coord => `${before.planets[coord]?.name || 'Empty space'} (${coord})`;
    const amount = (n, type) => `${n} ${RESOURCE_NAMES[type]}`;
    const gains = gain => RESOURCES.filter(type => gain?.[type]).map(type => amount(gain[type],type)).join(', ');
    const held = before.players[seat]?.hand?.find(card => card.id === action.card);
    const cardName = (fallback) => held ? `${ALL_CARDS[held.key].name}${held.upgraded ? ' II' : ''}` : ALL_CARDS[action.key]?.name || fallback;
    const order = `Use order · ${cardName('Order')}`;
    const offer = before.tradeOffers?.find(o => o.id === action.offer);
    switch (action.type) {
      case 'combat_tactic': return {text:`Commit ${MILITARY_CARDS[action.tactic].name}`,coords:[before.pendingCombat?.coord].filter(Boolean)};
      case 'combat_stay': return {text:'Keep Archaeologists in battle'};
      case 'combat_escape': return {text:`Pay ${action.amount} Energy: escape with ${action.amount} Archaeologists to ${place(action.destination)}`,coords:[action.destination]};
      case 'pass': return { text: 'End round & buy' };
      case 'consortium_gain': return { text: `Trade Consortium · Gain ${amount(1,action.resource)}` };
      case 'consortium_exchange': return { text: `Trade Consortium · ${amount(2,action.giveType)} → ${amount(1,action.getType)}` };
      case 'finish_consortium': return { text: 'Finish Trade Consortium after one exchange' };
      case 'cancel_consortium': return { text: 'Cancel Trade Consortium without using the card' };
      case 'bank_trade': return { text: `Bank exchange · ${amount(bankTradeRate(seat,action.giveType,before),action.giveType)} → ${amount(1,action.getType)}` };
      case 'increase_storage': return { text: `Buy 4 capacity points · ${RESOURCES.filter(r=>action.allocation?.[r]).map(r=>`+${action.allocation[r]} ${RESOURCE_NAMES[r]}`).join(', ')}` };
      case 'discard_resources': return { text: `Discard ${amount(action.amount,action.resource)} to free storage` };
      case 'resource': return { text: `Convert to resources · ${cardName('Card')} → ${gains(action.gain)}` };
      case 'move': return { text: `${order} · ${action.units ? moveOrderLabel(action.units) : action.moveGroup === 'explorer' ? 'Move Archaeologists' : 'Move Settlers & Destroyers'} from ${place(action.source)} to ${place(action.destination)}`, coords: [action.source, action.destination], source: action.source };
      case 'build': {
        const planet = before.planets[action.coord];
        const label = STRUCTURES[action.kind] ? `Construct ${STRUCTURES[action.kind].name}`
          : `Construct ${SHIP_STATS[action.kind]?.name || action.kind}`;
        const discount = action.discountResource === 'free' ? ' · No resource cost' : action.discountResource === 'each' ? ' · −1 of each resource' : '';
        return { text: `${order} · ${label} at ${place(action.coord)}${discount}`, coords: [action.coord] };
      }
      case 'colonize': {
        const planet = before.planets[action.coord];
        const capture = planet?.owner !== null && planet?.owner !== undefined && planet.owner !== seat;
        return { text: `${order} · ${capture ? 'Capture planet' : 'Found Colony'} at ${place(action.coord)}`, coords: [action.coord] };
      }
      case 'colony_build': return { text: `Colonize II · Construct ${STRUCTURES[action.kind]?.name || action.kind} at ${place(action.coord)} at full cost`, coords: [action.coord] };
      case 'improve': return { text: `${order} · Upgrade ${before.planets[action.coord] ? buildingLabel(before.planets[action.coord]) : 'building'} at ${place(action.coord)}${action.resource ? `, 2:1 ${RESOURCE_NAMES[action.resource]}` : ''}`, coords: [action.coord] };
      case 'terraform': return { text: `${order} · New ${RESOURCE_NAMES[action.resource]} hex at ${action.coord}`, coords: [action.coord] };
      case 'second_terraform': return { text: `Matter Creation · Second ${RESOURCE_NAMES[action.resource]} hex at ${action.coord}`, coords: [action.coord] };
      case 'finish_terraform': return { text: 'Finish Matter Creation after one hex' };
      case 'construct_draw': return {text:'Construct III · Draw 1 without constructing'};
      case 'order_draw': return {text:'Seed Ark · Draw 2 instead of colonizing'};
      case 'finish_construct': return {text:`Finish ${before.pendingConstruct?.cardName||'Construct II'} after one`};
      case 'second_build': return {text:`${before.pendingConstruct?.cardName||'Construct II'} · Construct ${STRUCTURES[action.kind]?.name||SHIP_STATS[action.kind]?.name} at ${place(action.coord)}`,coords:[action.coord]};
      case 'finish_colony_build': return { text: 'Colonize II · Finish without constructing' };
      case 'probe': return { text: `${order} · Probe ${place(action.coord)} for a private relic location`, coords:[action.coord] };
      case 'excavate': return { text: `${order} · Excavate at ${place(action.coord)} · Choose ${ALL_CARDS[before.relicRow?.find(card=>card.id===action.relic)?.key]?.name || 'alien relic'}`, coords:[action.coord] };
      case 'special': return { text: `${order}${action.resource?' · 2:1 '+RESOURCE_NAMES[action.resource]+' until Buy ends':''}${action.allocation?' · '+RESOURCES.filter(r=>action.allocation[r]).map(r=>`+${action.allocation[r]} ${RESOURCE_NAMES[r]} capacity`).join(', '):''}${action.trash?' · Trash '+(action.trash.map(id=>ALL_CARDS[before.players[seat]?.discard?.find(c=>c.id===id)?.key]?.name||'a starter').join(' and ')||'nothing'):''}` };
      case 'trade_offer': return { text: `Publish open offer · Offers ${amount(action.giveAmount,action.giveType)} → Asks for ${amount(action.getAmount,action.getType)}` };
      case 'trade_accept': return { text: `Accept offer${offer ? ` from ${names[offer.from]}` : ''}` };
      case 'trade_reject': return { text: `Reject offer${offer ? ` from ${names[offer.from]}` : ''}` };
      case 'trade_cancel': return { text: 'Withdraw offer' };
      case 'buy': return { text: `Buy ${ALL_CARDS[action.key]?.name || 'a card'}${action.source === 'market' ? ' from the market' : action.source === 'starter' ? ' I' : ''}` };
      case 'end_turn': return { text: 'End Operations turn; stay in the round' };
      case 'finish_buy': return { text: 'Finish Buy' };
      case 'upgrade': return { text: `Upgrade starter · ${cardName('a starter card')} → II · ${amount(2,action.resource)}` };
      case 'buy_effect': return { text: `Use in Buy · ${cardName('Card')}` };
      case 'decommission': { const p = before.players[seat], trashed = [...(p?.hand||[]), ...(p?.discard||[]), ...(p?.inPlay||[]), ...(p?.military||[]), ...battleStarters(seat,before)].find(card => card.id === action.card); return { text: `Trash ${trashed ? `${(ALL_CARDS[trashed.key]||MILITARY_CARDS[trashed.key]).name}${trashed.upgraded ? ' II' : ''}` : 'a card'} · ${amount(3,action.resource)}` }; }
      case 'discard_overflow': return { text: `Discard excess resources · ${amount(action.amount,action.resource)}` };

      default: return { text: String(action.type || 'Decision') };
    }
  }

  // Fills the live state shape from a recorded observer state. Fields replays do not
  // record (market, deck order, military decks) stay empty and their panels say so.
  function replayState(view, extra) {
    const pending = extra.pendingColonyBuild || null;
    const decision = extra.decision || null;
    state = {
      operationsTurn:view.operationsTurn||null,turnClock:view.turnClock||null, round: view.round, phase: view.phase, activePlayer: view.active ?? 0, winner: view.winner ?? null, firstPlayer: 0, victoryTarget: view.victoryTarget, ...(view.dormantEngine ? { dormantEngine: true } : {}),
      players: view.players.map((p, id) => ({ ...p, id, inPlay:p.inPlay || [], military:p.military || [], name: extra.names[id], color: PLAYER_COLORS[id], cardsPurchased: extra.cardsPurchased[id], tradesWith: extra.tradesWith[id] })),
      planets: view.planets, clusters: view.clusters, fleets: view.fleets, relicRow: view.relicRow || [], relicDeck: [], relicDeckCount: view.relicDeckCount || 0, pendingConsortium: view.pendingConsortium || null,
      pendingCombat: view.pendingCombat || null, log: view.log || [], lastCombat: view.lastCombat || null, tradeOffers: view.tradeOffers || [], market: [],
      selected: extra.selected || null, actionMode: null, actionOptions: {}, turnStage: 'waiting', pendingColonyBuild: pending, pendingConstruct: view.pendingConstruct || extra.pendingConstruct || null, pendingTerraform: view.pendingTerraform || null,
      moveSource: decision?.source || null, reachable: [], replayDecision: decision, replayElo: extra.elo || null
    };
    if (pending) state.reachable = adjacentKeys(pending.colony).filter(key => canBuildStructureAt(pending.playerId,key));
    else if (decision?.coords) state.reachable = decision.coords.filter(key => key !== decision.source);
    return state;
  }

  function renderReplayDecision() {
    const decision = state.replayDecision;
    const seat = decision ? decision.seat : state.activePlayer;
    $('#turn-dot').style.background = state.players[seat]?.color || 'var(--cyan)';
    $('#turn-title').textContent = state.winner !== null ? `${state.players[state.winner].name} won` : decision ? state.players[decision.seat].name : 'Opening position';
    const pending = state.pendingColonyBuild ? ` Colonize II: ${state.players[state.pendingColonyBuild.playerId].name} may build once beside its new Colony at full cost.` : '';
    $('#turn-instruction').textContent = `${decision ? decision.text : 'Before the first decision.'}${pending}`;
    $('#pass-button').hidden = true;
    const report = $('#report-button');
    report.hidden = !(state.winner !== null || decision?.combat);
    report.textContent = state.winner !== null ? 'Final standings' : 'Combat report';
  }

  function showReplayReport() {
    if (!replayMode && state.winner !== null) { openGameEnd(); return; }
    if (state.winner === null) {
      const combat = state.lastCombat;
      if (combat) showMessage('COMBAT REPORT', nameForCoord(combat.coord), [...combat.summary,combat.outcome].join(' '));
      return;
    }
    const standings = state.players.map((player,id) => ({ player, id, prestige: calculatePrestige(id), colonies: worldsHeld(id), resources: totalResources(player) }))
      .sort((a,b) => b.prestige-a.prestige || b.colonies-a.colonies || b.resources-a.resources);
    showMessage('GAME COMPLETE', victoryTitle(), standings.map(({player,id,prestige,colonies,resources},rank) => {
      const elo = state.replayElo?.[id];
      return `${rank+1}. ${player.name}: ${prestige} Prestige · ${colonies} ${colonies===1?'world':'worlds'} · ${resources} stored resources${elo ? ` · Elo ${Math.round(elo.before)} → ${Math.round(elo.after)}` : ''}`;
    }).join('\n'));
  }

  function storageAllocationValues() {
    return Object.fromEntries(RESOURCES.map(r=>{const value=$(`#storage-points-${r}`).value;return [r,value===''?NaN:Number(value)];}));
  }
  // Use the existing start/shift/confirm commands, including at shared tables.
  // This is a different way to choose the same legal redistribution, not a new action.
  function reservoirCommands(limits) {
    const pending=state.pendingRelic,p=state.players[ME],base=resourceLimits(ME);
    if(!RESOURCES.every(r=>Number.isSafeInteger(limits[r])&&limits[r]>=Math.max(STARTING_LIMIT,p.resources[r])&&limits[r]<=MAX_RESOURCE_LIMIT)
      ||RESOURCES.reduce((n,r)=>n+limits[r]-base[r],0)!==0)return null;
    const actions=network?(serverHints.relics||[]):pending?relicDraftActions(ME):relicOperations(ME);
    const commands=[];
    if(pending) {
      if(pending.playerId!==ME||pending.card!==storageAllocationDraft?.cardId||!actions.some(a=>a.type==='relic_confirm'))return null;
    } else {
      const start=actions.find(a=>a.ability==='reservoir'&&a.card===storageAllocationDraft?.cardId);
      if(!start)return null;
      commands.push(start);
    }
    const current=pending?.limits||base,remaining=Object.fromEntries(RESOURCES.map(r=>[r,limits[r]-current[r]]));
    for(const giveType of RESOURCES)for(const getType of RESOURCES) {
      if(remaining[giveType]>=0||remaining[getType]<=0)continue;
      const amount=Math.min(-remaining[giveType],remaining[getType]);
      commands.push({type:'relic_shift',giveType,getType,amount});
      remaining[giveType]+=amount;remaining[getType]-=amount;
    }
    commands.push({type:'relic_confirm'});
    return commands;
  }
  function commitReservoirAllocation(commands) {
    reservoirCommitting=true;
    try {
      for(const command of commands)if(!applyRelicAction(ME,command))return false;
      return true;
    } finally {reservoirCommitting=false;render();}
  }
  // One resource's row: symbol and name, its points between - and +, its limit as a bar on a
  // scale of 0 to 16, then the limit now and the limit it would become.
  function capacityRow(r,{min,max,value,label}) {
    const name=RESOURCE_NAMES[r];
    const step=(by,sign,words)=>`<button type="button" class="button capacity-step" id="storage-${by<0?'less':'more'}-${r}" data-capacity-step="${by}" data-capacity-resource="${r}" aria-label="${words} ${name}">${sign}</button>`;
    return `<div class="storage-allocation-option capacity-row" style="--resource:var(--${r})"><span class="capacity-name">${resourceDot(r)}<span>${name}</span></span><span class="capacity-points">${step(-1,'−','One point less for')}<input id="storage-points-${r}" aria-label="${name} ${label}" aria-describedby="storage-limit-${r}" type="number" min="${min}" max="${max}" step="1" value="${value}" required>${step(1,'+','One point more for')}</span><span class="capacity-bar" id="storage-bar-${r}" aria-hidden="true"><i class="capacity-kept"></i><i class="capacity-change"></i></span><span class="capacity-limit" id="storage-limit-${r}"></span></div>`;
  }
  function wireCapacityRows() {
    RESOURCES.forEach(r=>$(`#storage-points-${r}`).addEventListener('input',updateStorageAllocation));
    $$('[data-capacity-step]').forEach(button=>button.addEventListener('click',()=>{
      const input=$(`#storage-points-${button.dataset.capacityResource}`),next=(Number(input.value)||0)+Number(button.dataset.capacityStep);
      if(next<Number(input.min)||next>Number(input.max))return;
      input.value=String(next);updateStorageAllocation();
    }));
  }
  function showCapacityRow(r,now,change,left) {
    const next=Number.isSafeInteger(change)?now+change:NaN,known=Number.isSafeInteger(next),input=$(`#storage-points-${r}`);
    $(`#storage-limit-${r}`).innerHTML=`<span class="sr-only">Current </span>${now} → <b${known&&next!==now?' class="changed"':''}>${known?next:'—'}</b>`;
    const bar=$(`#storage-bar-${r}`),share=n=>`${Math.max(0,Math.min(MAX_RESOURCE_LIMIT,n))/MAX_RESOURCE_LIMIT*100}%`,to=known?next:now;
    bar.style?.setProperty?.('--kept',share(Math.min(now,to)));bar.style?.setProperty?.('--reach',share(Math.max(now,to)));
    bar.classList.toggle('shrinks',to<now);
    $(`#storage-less-${r}`).disabled=(Number(input.value)||0)<=Number(input.min);
    $(`#storage-more-${r}`).disabled=(Number(input.value)||0)>=Number(input.max)||left<=0;
  }
  function updateStorageAllocation() {
    if (!storageAllocationDraft) return;
    const allocation=storageAllocationValues();
    const total=RESOURCES.reduce((n,r)=>n+allocation[r],0);
    if(storageAllocationDraft.redistribute) {
      const base=storageAllocationDraft.base,limits=Object.fromEntries(RESOURCES.map(r=>[r,base[r]+allocation[r]]));
      RESOURCES.forEach(r=>showCapacityRow(r,base[r],allocation[r],1));
      const sameBase=RESOURCES.every(r=>base[r]===resourceLimits(ME)[r]);
      const valid=sameBase&&!!reservoirCommands(limits);
      $('#storage-allocation-status').textContent=!Number.isSafeInteger(total)?'Enter whole-number changes.':`Net change: ${total>0?'+':''}${total}${valid?' · Balanced':total!==0?' · Must be 0':' · Keep every limit at least 4 and high enough for your resources.'}`;
      $('#storage-allocation-confirm').disabled=!valid;
      return;
    }
    const assigned=Number.isFinite(total)?total:0,left=storageAllocationDraft.points-assigned;
    RESOURCES.forEach(r=>showCapacityRow(r,resourceLimits(ME)[r],allocation[r],left));
    $('#storage-allocation-status').textContent=`${assigned} of ${storageAllocationDraft.points} points assigned${left>0?` · ${left} left`:left<0?` · ${-left} too many`:''}`;
    const data = storageAllocationDraft.tutorialData;
    $('#storage-allocation-confirm').disabled = !validCapacityAllocation(ME, allocation, storageAllocationDraft.points)
      || (data != null && allocation.data !== data);
  }

  function openStorageAllocation(cardId = null) {
    if (headless || replayMode) return false;
    const card=cardId?state.players[ME].hand.find(c=>c.id===cardId):null;
    // Rules #storage-allocation: a played Capacity Module or Cradle of Lost Suns chooses a split.
    const definition=card&&ALL_CARDS[card.key],cradle=definition?.tag==='alienCradle';
    const redistribute=definition?.relicAbility==='reservoir';
    if(!canManageResources(ME)&&!(redistribute&&state.pendingRelic?.playerId===ME&&state.pendingRelic.card===cardId))return false;
    if (state.phase!=='operations'||!card||!(cradle||definition.effect?.allocate||redistribute)) return false;
    if(redistribute) {
      const base=clone(resourceLimits(ME)),p=state.players[ME],total=RESOURCES.reduce((n,r)=>n+base[r],0);
      storageAllocationDraft={cardId,redistribute:true,base};
      $('#storage-allocation-title').textContent='Redistribute capacity';
      $('#storage-allocation-help').textContent='Changes must add up to zero.';
      $('#storage-allocation-points-label').textContent='Change';
      $('#storage-allocation-confirm').textContent='Play Prismatic Reservoir';
      $('#storage-allocation-options').innerHTML=RESOURCES.map(r=>{
        const min=Math.max(STARTING_LIMIT,p.resources[r])-base[r],max=Math.min(MAX_RESOURCE_LIMIT,total-RESOURCES.filter(other=>other!==r).reduce((n,other)=>n+Math.max(STARTING_LIMIT,p.resources[other]),0))-base[r];
        const value=(state.pendingRelic?.limits[r]??base[r])-base[r];
        return capacityRow(r,{min,max,value,label:'capacity change'});
      }).join('');
      RESOURCES.forEach(r=>{const input=$(`#storage-points-${r}`);input.value=String((state.pendingRelic?.limits[r]??base[r])-base[r]);});wireCapacityRows();
      updateStorageAllocation();$('#storage-allocation-dialog').showModal();return true;
    }
    storageAllocationDraft={cardId,points:capacityPoints(ME,cradle?RELIC_STORAGE_POINTS:definition.effect.allocate)};
    if (TUTORIAL && card.key === 'capacityModule') storageAllocationDraft.tutorialData = Math.min(4, MAX_RESOURCE_LIMIT - resourceLimits(ME).data);
    $('#storage-allocation-title').textContent='Allocate capacity';
    const points=storageAllocationDraft.points;
    $('#storage-allocation-points-label').textContent='Points';
    $('#storage-allocation-help').textContent=`Assign ${points===1?'your 1 point':`all ${points} points`}.${cradle?' Playing the relic also gains 2 Life and draws one card.':''}`;
    $('#storage-allocation-confirm').textContent=cradle?'Play relic and add capacity':'Play Capacity Module';
    $('#storage-allocation-options').innerHTML=RESOURCES.map(r=>capacityRow(r,{min:0,max:Math.min(points,Math.max(0,MAX_RESOURCE_LIMIT-resourceLimits(ME)[r])),value:0,label:'capacity points'})).join('');
    const options = capacityAllocations(ME, storageAllocationDraft.points);
    const initial = storageAllocationDraft.tutorialData != null ? {} : options.find(allocation => RESOURCES.every(resource => allocation[resource] === 1)) || options[0];
    RESOURCES.forEach(r=>{const input=$(`#storage-points-${r}`);input.value=String(initial[r] ?? 0);});wireCapacityRows();
    updateStorageAllocation();$('#storage-allocation-dialog').showModal();return true;
  }



  // Rules #solo-seating: name the rival sharing your physical half of the map.
  function logNeighbor() {
    const seat=neighborSeat(state.homeOrder||DEFAULT_HOME_ORDER);
    const [neighbor,...far]=[seat,...[1,2,3].filter(id=>id!==seat)].map(id=>{const p=state.players[id];return `${p.name} (${strategyName(p.strategy)||p.strategy})`;});
    logEvent(`Your neighbor this game is ${neighbor}, sharing your half of the map. Across the map: ${far.join(' and ')}.`);
  }

  // Archive Purge (rules #cards): choose up to two level I starters in your discard pile.
  // With none to choose, the card resolves at once and only draws.
  function openExchangeResource(cardId) {
    const card=state.players[ME].hand.find(c=>c.id===cardId);
    if(!canPlayExchange(ME,cardId))return false;
    showResourceRates({ title: 'Choose your exchange resource', help: 'Choose the resource to trade at 2:1.', open: exchangeResources(ME), taken: 'Already trades at 2:1' },
      resource=>resolveHumanSpecial(card,ALL_CARDS[card.key],ME,resource));
    return true;
  }
  // One button per resource to trade at 2:1; `open` lists those you may choose.
  function showResourceRates({ title, help, open, taken }, choose) {
    $('#exchange-resource-title').textContent=title;
    $('#exchange-resource-help').textContent=help;
    $('#exchange-resource-options').innerHTML=RESOURCES.map(r=>`<button type="button" class="button" data-exchange-resource="${r}" ${open.includes(r)?'':`disabled title="${taken}"`}><span>Give 2 ${RESOURCE_NAMES[r]} for 1 other</span><span class="exchange-resource-icons" aria-hidden="true">${resourceDot(r)}${resourceDot(r)} <b>→ ?</b></span></button>`).join('');
    $$('[data-exchange-resource]').forEach(button=>button.addEventListener('click',()=>{const resource=button.dataset.exchangeResource;$('#exchange-resource-dialog').close();choose(resource);}));
    $('#exchange-resource-dialog').showModal();
  }
  function openArchivePurge(cardId) {
    if (headless || replayMode) return false;
    const card=state.players[ME].hand.find(c=>c.id===cardId), max=card&&ALL_CARDS[card.key].effect?.trashStarters;
    if (!max) return false;
    const targets=archivePurgeTargets(ME);
    if (!targets.length) return resolveHumanSpecial(card,ALL_CARDS[card.key],ME,[]);
    archivePurgeCardId=cardId;
    $('#archive-purge-options').innerHTML=targets.map((c,i)=>`<label class="archive-purge-option" for="archive-purge-${i}"><input type="checkbox" id="archive-purge-${i}" value="${esc(c.id)}"><span>${esc(ALL_CARDS[c.key].name)}<small>Level I starter · converts for ${RESOURCES.filter(r=>cardResources(c)[r]).map(r=>`${cardResources(c)[r]} ${RESOURCE_NAMES[r]}`).join(', ')}</small></span></label>`).join('');
    $('#archive-purge-options').querySelectorAll('input').forEach(input=>input.addEventListener('change',()=>updateArchivePurge(max)));
    updateArchivePurge(max);$('#archive-purge-dialog').showModal();return true;
  }
  function archivePurgeSelection() {
    return [...$('#archive-purge-options').querySelectorAll('input:checked')].map(input=>input.value);
  }
  function updateArchivePurge(max) {
    const chosen=archivePurgeSelection().length;
    $('#archive-purge-options').querySelectorAll('input').forEach(input=>{input.disabled=!input.checked&&chosen>=max;});
    $('#archive-purge-status').textContent=chosen?`${chosen} of ${max} chosen.`:`None chosen: Archive Purge will only draw a card. You may choose up to ${max}.`;
    $('#archive-purge-confirm').textContent=chosen?`Trash ${chosen} and draw`:'Trash none and draw';
  }

  function renderCombatReport() {
    if (headless || replayMode || !state.pendingCombatReport || state.pendingCombat || overflowPlayer()>=0) return;
    const report=state.pendingCombatReport;
    displayingCombatReport=true;
    const {title,award,result,why,rows,volleys,notes}=combatReportParts(report);
    const place=state.planets[report.coord]?`Battle at ${nameForCoord(report.coord)}`:'Battle in empty space';
    // The report is a drawing, with the volleys on request.
    showMessage(place, title, [report.outcome, ...report.summary].join('\n\n'));
    $('#message-dialog').classList.add('battle-report');
    $('#message-dialog').classList.toggle('battle-won', report.prestigeWinner===ME);
    $('#message-details').innerHTML=`${award?`<p class="report-award">${icon('prestige')}<span>+${award} Prestige</span></p>`:`<p class="report-result">${esc([result,why].filter(Boolean).join(' '))}</p>`}${rows.length?`<div class="report-forces">${rows.join('')}</div>`:''}`;
    const more=$('#message-more'), body=$('#message-more-body');
    body.innerHTML=`${volleys}${notes.map(line=>`<p>${esc(line)}</p>`).join('')}`;
    const show=open=>{combatReportOpen=open;body.hidden=!open;more.setAttribute('aria-expanded',String(open));more.textContent=`${open?'Hide':'Show'} ${report.volleys?.length?'volleys':'details'}`;};
    more.hidden=!volleys&&!notes.length;
    more.onclick=()=>show(!combatReportOpen);
    show(combatReportOpen);
  }

  // What the battle report says, from the saved report. Reports saved before units were counted have no rows.
  let combatReportOpen = false;
  function combatReportParts(report) {
    const mine=report.attackerId===ME?'attacker':'defender', sides=[mine,mine==='attacker'?'defender':'attacker'];
    const seat=side=>report[`${side}Id`], name=side=>state.players[seat(side)].name;
    const winner=Number.isInteger(report.prestigeWinner)?report.prestigeWinner:null;
    const winnerSide=winner===null?null:winner===report.attackerId?'attacker':'defender';
    const bonuses=winnerSide?(report.volleys||[]).map(volley=>MILITARY_CARDS[volley[winnerSide]?.tactic]).filter(card=>card?.victoryPrestige):[];
    const total=winnerSide?COMBAT_VICTORY_PRESTIGE+bonuses.reduce((n,card)=>n+card.victoryPrestige,0):0;
    // A battle can be won without Prestige: the report says so, and why.
    const alive=side=>Object.values(report.forces?.[side]?.units||{}).some(({total:n=0,lost=0})=>n>lost);
    const victor=winner!==null?winner:!report.forces||alive(sides[0])===alive(sides[1])?null:seat(sides.find(alive));
    const why=winner===null?(report.summary||[]).find(line=>line.startsWith('No Prestige: '))||'':'';
    const title=victor===null?'Battle ended':victor===ME?'You won the battle':'You lost the battle';
    // The title already says who won.
    const result=victor!==null&&why?'':winner===null?report.outcome:`${state.players[winner].name} gains ${total} Prestige`;
    const rows=!report.forces?[]:sides.map(side=>{
      const {units,escaped,taken}=report.forces[side], pieces=['fleet','settler','explorer','starbase'].flatMap(type=>{
        const {total:n=0,lost=0}=units[type]||{};
        return Array.from({length:n},(_,index)=>({type,lost:index>=n-lost}));
      });
      const left=pieces.filter(piece=>!piece.lost).length;
      return `<div class="report-force" style="--force:${playerColor(seat(side))}"><strong>${seat(side)===ME?'You':esc(name(side))}</strong><div class="report-units${pieces.length>4?' many':''}" aria-hidden="true">${pieces.map(piece=>`<span class="report-unit${piece.lost?' lost':''}">${boardGlyph(piece.type,false)}</span>`).join('')}</div><span class="report-left"><b${left?'':' class="none"'}>${left}</b> of ${pieces.length} left${escaped?`<small>${escaped} escaped</small>`:''}${taken?`<small>${taken} taken</small>`:''}</span></div>`;
    });
    const cell=result=>`<td><b>${result.damage}</b> ${esc(MILITARY_CARDS[result.tactic]?.name||'')}</td>`;
    const volleys=report.volleys?.length?`<table class="report-volleys"><thead><tr><th scope="col"><span class="sr-only">Volley</span></th>${sides.map(side=>`<th scope="col">${seat(side)===ME?'Your':esc(name(side))} damage</th>`).join('')}</tr></thead><tbody>${report.volleys.map(volley=>`<tr><th scope="row"><span class="sr-only">Volley </span>${volley.number}</th>${sides.map(side=>cell(volley[side])).join('')}</tr>`).join('')}</tbody></table>`:'';
    // Everything else the battle did: relics, escapes, an Emergency Jump, gains. The volleys and the Prestige are shown above.
    const notes=(report.summary||[]).filter(line=>!/^Volley \d+:/.test(line)&&!/ gained \d+ (more )?Prestige /.test(line)&&line!==why);
    if(winnerSide)notes.push(`Prestige: ${COMBAT_VICTORY_PRESTIGE} for defeating the whole enemy fleet${bonuses.map(card=>`, ${card.victoryPrestige} from ${card.name}`).join('')}.`);
    return {title,award:winner===ME?total:0,result,why,rows,volleys,notes};
  }

  function acknowledgeCombatReport() {
    if (!displayingCombatReport) return;
    clearMessageExtras();combatReportOpen=false;
    displayingCombatReport=false;state.pendingCombatReport=null;saveGame();render();
    queueTurnAutomation();
    if (state.pendingCombat) scheduleCombatAi();
    else if (state.activePlayer!==ME && state.phase==='operations') scheduleAiTurn('operations',runAiOperation,650);
    else if (state.activePlayer!==ME && state.phase==='buy') scheduleAiTurn('buy',runAiBuy,650);
  }

  // Presentation only (#combat-table), drawn from combatView.
  let combatTableUi = { key: null, tactic: null, copy: 0, inspect: null, escape: 0, possible: false };
  // Your cards and any you can see are what the side holds; a hidden hand is every card it could have
  // drawn (rules #military-deck), so nothing here narrows down what a rival is holding.
  function combatTableInventory(force) {
    const counts = {}, used = countCards(force.used);
    if (force.available) for (const key of Object.keys(MILITARY_CARDS)) counts[key] = (force.available[key] || 0) + (used[key] || 0);
    else for (const key of Object.keys(MILITARY_CARDS)) counts[key] = (force.pile[key] || 0) + (force.taken[key] || 0);
    return Object.entries(counts).filter(([,count])=>count>0).map(([key, count]) => ({ key, count, used: used[key] || 0, left: Math.max(0, count - (used[key] || 0)) }));
  }

  function combatTableUnits(force) {
    return `<div class="combat-units">${force.pieces.map(piece => {
      const name = SHIP_STATS[piece.type]?.name || 'Shipyard', hull = Math.max(0, piece.hull - piece.damage), destroyed = hull === 0;
      const label = `${name}: ${destroyed ? 'destroyed' : `${piece.power ? '' : 'deals no hits, '}${hull}/${piece.hull} hull`}`;
      return `<figure class="combat-unit${destroyed ? ' destroyed' : ''}" aria-label="${esc(label)}">${boardIcon(piece.type, 1, false)}<figcaption><strong>${esc(name)}</strong><span>${destroyed ? 'Destroyed' : `<b>${hull}/${piece.hull}</b> hull${piece.power ? '' : ' · no hits'}`}</span></figcaption><span class="combat-hull" aria-hidden="true"><span style="width:${100 * hull / piece.hull}%"></span></span></figure>`;
    }).join('') || '<p class="muted">No units remain.</p>'}</div>`;
  }

  // What Crown of the Usurper and Eclipse Regalia took, in view for the whole battle.
  function combatTakenLines(view) {
    const enemy = view.side === 'attacker' ? 'defender' : 'attacker', rival = state.players[view.sides[enemy].playerId].name;
    const line = (side, mine, theirs, relic) => side === view.side ? `You took ${theirs} with ${RELIC_CARDS[relic].name}` : `${rival} took ${mine} with ${RELIC_CARDS[relic].name}`;
    return [...(view.crown ? [line(view.crown, 'one of your Destroyers', `one of ${rival}’s Destroyers`, 'crownOfTheUsurper')] : []),
      ...[enemy, view.side].flatMap(side => Object.entries(view.sides[side].taken).filter(([, count]) => count > 0)
        .map(([key]) => line(side, `your ${MILITARY_CARDS[key].name}`, `${rival}’s ${MILITARY_CARDS[key].name}`, 'eclipseRegalia')))];
  }

  // Cards you can see lie side by side, one tile for each copy.
  function combatTableTiles(force) {
    return combatTableInventory(force).flatMap(card => Array.from({ length: card.count }, (_, copy) => ({ key: card.key, copy, left: copy < card.left ? 1 : 0 })));
  }

  function combatTableCards(force, own, actions) {
    const open = !!force.available, inventory = combatTableInventory(force);
    const face = (card, count) => {
      const definition = MILITARY_CARDS[card.key], selected = own && !!card.left && (force.committed ? force.choice : combatTableUi.tactic) === card.key && combatTableUi.copy === card.copy;
      const legal = own && actions.some(action => action.type === 'combat_tactic' && action.tactic === card.key);
      const stats = [definition.shield ? `Block ${definition.shield}` : '', definition.attack ? `${definition.attack} hit${definition.attack === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
      const extra = [definition.first ? 'Strikes first' : '', definition.pierce ? 'Ignores shields' : '', definition.only ? `Only against ${MILITARY_CARDS[definition.only].name}` : '', definition.victoryPrestige ? `Decisive win: +${definition.victoryPrestige} Prestige` : ''].filter(Boolean).join(' · ');
      const label = `${definition.name}: ${count}. ${definition.text}`;
      return `<button type="button" class="combat-tactic${!card.left ? ' spent' : ''}${selected ? ' selected' : ''}" style="--tactic-accent:${definition.shield ? 'var(--cyan)' : 'var(--red)'}" ${own ? `data-combat-tactic="${card.key}" data-combat-copy="${card.copy}" aria-pressed="${selected}" ${legal && card.left ? '' : 'disabled'}` : `data-combat-inspect="${card.key}" data-combat-copy="${card.copy || 0}"`} aria-label="${esc(label)}"><strong>${esc(definition.name)}</strong><span class="combat-tactic-stats">${esc(stats)}${extra ? ` · ${esc(extra)}` : ''}</span><span class="combat-tactic-count">${selected ? 'Selected' : count === 'In hand' ? '' : count}</span></button>`;
    };
    const heading = (title, note) => `<div class="combat-hand-heading"><h3>${title}</h3><span>${note}</span></div>`;
    if (open) return `<div class="combat-hand">${heading(own ? 'Your cards' : 'Enemy cards', `${force.remaining} in hand`)}<div class="combat-card-row">${combatTableTiles(force).map(card => face(card, card.left ? 'In hand' : 'Played')).join('')}</div></div>`;
    // A hidden hand is face-down cards, each turned over once it is played. What they may be is one
    // press away, in the same place, so the window never grows past the screen.
    const possible = combatTableUi.possible;
    const toggle = `<button type="button" class="button combat-possible-toggle" data-combat-possible="toggle" aria-pressed="${possible}">${possible ? 'Back to their hand' : 'What might they have?'}</button>`;
    const cards = possible
      ? inventory.map(card => face(card, card.left ? `Up to ${Math.min(card.left, force.remaining)} in hand${card.used ? ` · ${card.used} played` : ''}` : 'Played')).join('')
      : force.used.map(key => face({ key, left: 0 }, 'Played')).join('') + `<span class="combat-tactic combat-card-back" aria-hidden="true"><i></i>${boardIcon('fleet', 1, false)}<i></i></span>`.repeat(force.remaining);
    return `<div class="combat-hand">${heading(possible ? 'Cards the enemy could have drawn' : 'Enemy cards', `${force.remaining} face down ${toggle}`)}<div class="combat-card-row">${cards}</div></div>`;
  }
  // A card's whole effect for the Destroyers a side has now.
  function cardForFleet(key, pieces) {
    const card = MILITARY_CARDS[key], ships = combatPower(pieces);
    if (!ships) return `${card.name}: no effect without a Destroyer or Shipyard.`;
    const total = [card.shield ? `blocks ${card.shield * ships}` : '', card.attack ? `deals ${card.attack * ships}` : ''].filter(Boolean).join(' and ');
    return `${card.name}: ${card.text}${ships > 1 ? ` With ${ships} it ${total}.` : ''}`;
  }

  function combatTableSide(view, side, own, actions) {
    const force = view.sides[side], player = state.players[force.playerId];
    const units = `<div class="combat-fleet"><header><div class="combat-faction"><span class="combat-faction-dot" aria-hidden="true"></span><h3>${esc(player.name)}</h3></div><span class="combat-role">${own ? 'You' : 'Enemy'} · ${side === 'attacker' ? 'Attacking' : 'Defending'}</span><span class="combat-power" title="Each card counts once for each Destroyer, and a Shipyard counts as one">Cards count <b>${combatPower(force.pieces)}</b>×</span></header>${combatTableUnits(force)}</div>`;
    const cards = combatTableCards(force, own, actions);
    return `<section class="combat-side ${own ? 'combat-own' : 'combat-enemy'}" style="--combat-owner:${playerColor(force.playerId)}" aria-label="${own ? 'Your' : 'Enemy'} forces and cards">${own ? units + cards : cards + units}</section>`;
  }

  function renderCombat() {
    if (headless || replayMode) return;
    const dialog=$('#combat-dialog'),b=state.pendingCombat;
    if (!b || (b.attackerId!==ME && b.defenderId!==ME)) {combatTableUi.key=null;combatTableUi.possible=false;if(dialog.open)dialog.close();return;}
    if(b.stage==='aftermath'){combatTableUi.key=null;combatTableUi.possible=false;if(dialog.open)dialog.close();return;}
    const view=combatView(ME),actor=combatActor(),actions=combatActions(ME),mine=view.sides[view.side],enemy=view.sides[view.side==='attacker'?'defender':'attacker'];
    const key = [state.round, b.coord, b.origin, b.attackerId, b.defenderId, b.volley, b.stage].join(':');
    if (combatTableUi.key !== key) combatTableUi = { key, tactic: null, copy: 0, inspect: null, escape: 0, possible: combatTableUi.possible };
    if (combatTableUi.tactic && !actions.some(action => action.type==='combat_tactic' && action.tactic===combatTableUi.tactic)) combatTableUi.tactic=null;
    dialog.classList.add('card-table-battle');
    dialog.classList.toggle('combat-many-ships',Math.max(mine.pieces.length,enemy.pieces.length)>8);
    dialog.classList.toggle('combat-dense', Math.max(combatTableTiles(mine).length, enemy.available ? combatTableTiles(enemy).length : combatTableUi.possible ? combatTableInventory(enemy).length : 0)>6);
    $('#combat-volley').hidden=false;
    $('#combat-volley').textContent=view.stage==='opening'?'Opening relics':view.stage==='aftermath'?'After battle':view.stage==='escape'?'Before combat':`Volley ${view.volley} of 3`;
    $('#combat-title').textContent=state.planets[b.coord]?`Battle at ${nameForCoord(b.coord)}`:'Battle in empty space';
    $('#combat-status').textContent=['opening','aftermath'].includes(view.stage)?view.taking&&actor===ME?'Take one of the enemy’s cards for this battle.':actor===ME?'Choose a relic or continue.':'Waiting for the other faction’s relic decision.':view.stage==='escape' ? actor===ME?'Escape with Archaeologists or stay and fight.':'Waiting for the enemy’s escape decision.' : mine.committed?'Your card is committed. Waiting for the enemy.':'Choose a card, then commit.';
    const enemySide=view.side==='attacker'?'defender':'attacker';
    const commitment=force=>['opening','aftermath'].includes(view.stage)?'Relic decisions':view.stage==='escape'?(force.escapeDone?'Ready':'Escape decision pending'):(force.committed?'Committed · face down':'Not committed');
    const taken=combatTakenLines(view);
    $('#combat-forces').innerHTML=(taken.length?`<div class="combat-taken">${taken.map(line=>`<p>${esc(line)}</p>`).join('')}</div>`:'')+combatTableSide(view,enemySide,false,actions)+`<div class="combat-table-divider"><span>Enemy: ${commitment(enemy)}</span><span>${view.stage==='escape'?'Prepare for combat':'Reveal together'}</span><span>You: ${commitment(mine)}</span></div>`+combatTableSide(view,view.side,true,actions);
    const inspected=MILITARY_CARDS[combatTableUi.inspect || combatTableUi.tactic];
    $('#combat-help').textContent=inspected?cardForFleet(combatTableUi.inspect || combatTableUi.tactic,(combatTableUi.inspect?enemy:mine).pieces):view.taking?'It returns to the enemy after the battle.':view.stage==='opening'?'Battle relics are played before the first volley.':view.stage==='tactic'?'':'1 Energy per Archaeologist.';
    const listed=actions.filter(a=>a.type==='combat_relic'&&a.source);
    if(view.stage==='opening'&&actions.length) {
      // One button per choice: Crown of the Usurper, Eclipse Regalia, each card it can take, and Continue.
      // Horizon Sail can have dozens of groups to bring, so those stay in a list.
      $('#combat-options').innerHTML=actions.map((a,i)=>a.type==='combat_continue'?`<button class="button button-primary" type="button" data-combat-action="${i}">Continue</button>`:a.source?'':`<button class="button combat-relic-action" type="button" data-combat-action="${i}">${esc(relicActionLabel(a))}</button>`).join('')
        +(listed.length?`<label class="combat-escape-picker" for="battle-relic-option">Reinforcements<select id="battle-relic-option">${listed.map(a=>`<option value="${actions.indexOf(a)}">${esc(relicActionLabel(a))}</option>`).join('')}</select></label><button class="button" id="battle-relic-confirm" type="button">Bring them</button>`:'');
      $('#battle-relic-confirm')?.addEventListener('click',()=>{const a=actions[Number($('#battle-relic-option').value)];if(a)applyCombatAction(ME,a);});
    } else if(['opening','aftermath'].includes(view.stage)&&actions.length){
      $('#combat-options').innerHTML=`<label class="combat-escape-picker" for="battle-relic-option">Relic action<select id="battle-relic-option">${actions.map((a,i)=>`<option value="${i}">${esc(a.type==='combat_continue'?view.stage==='opening'?'Continue to escapes':'Finish recovery':relicActionLabel(a))}</option>`).join('')}</select></label><button class="button button-primary" id="battle-relic-confirm" type="button">Confirm choice</button>`;
      $('#battle-relic-confirm').addEventListener('click',()=>{const a=actions[Number($('#battle-relic-option').value)];if(a)applyCombatAction(ME,a);});
    } else if (view.stage==='escape' && actions.length) {
      const label=action=>action.type==='combat_stay'?'Stay and fight':`Escape ${action.amount} Archaeologist${action.amount===1?'':'s'} → ${nameForCoord(action.destination)} (${action.destination}) · ${action.amount} Energy`;
      if (!actions[combatTableUi.escape]) combatTableUi.escape=0;
      $('#combat-options').innerHTML=`${actions.length>1?`<label class="combat-escape-picker" for="combat-escape-option">Archaeologists<select id="combat-escape-option">${actions.map((action,index)=>`<option value="${index}" ${index===combatTableUi.escape?'selected':''}>${esc(label(action))}</option>`).join('')}</select></label>`:'<span class="combat-action-note">No paid escape is available.</span>'}<button class="button button-primary" type="button" data-combat-action="${combatTableUi.escape}">${actions[combatTableUi.escape].type==='combat_stay'?'Stay and fight':'Confirm escape'}</button>`;
      if (actions.length>1) $('#combat-escape-option').addEventListener('change',event=>{combatTableUi.escape=Number(event.target.value);renderCombat();$('#combat-escape-option').focus();});
    } else if (actions.length) {
      const index=actions.findIndex(action=>action.type==='combat_tactic'&&action.tactic===combatTableUi.tactic);
      $('#combat-options').innerHTML=`<span class="combat-action-note">${index<0?'Choose one of your cards above.':'Your card stays face down until both commit.'}</span><button class="button button-primary" type="button" data-combat-action="${index}" ${index<0?'disabled':''}>${index<0?'Select a card':`Commit ${esc(MILITARY_CARDS[combatTableUi.tactic].name)}`}</button>`;
    } else $('#combat-options').innerHTML='<span class="combat-action-note">Waiting for the other faction. Your choices are saved.</span>';
    if(view.stage==='tactic')$('#combat-options').insertAdjacentHTML('afterbegin',actions.map((a,i)=>a.type==='combat_relic'?`<button class="button combat-relic-action" type="button" data-combat-action="${i}">${esc(relicActionLabel(a))}</button>`:'').join(''));
    const historyOpen=$('#combat-history').querySelector('details')?.open;
    $('#combat-history').innerHTML=view.summary.length?`<details ${historyOpen?'open':''}><summary>Previous volleys (${view.volleys.length})</summary>${view.summary.map(line=>`<p>${esc(line)}</p>`).join('')}</details>`:'';
    $$('[data-combat-tactic]').forEach(button=>button.addEventListener('click',()=>{combatTableUi.tactic=button.dataset.combatTactic;combatTableUi.copy=Number(button.dataset.combatCopy)||0;combatTableUi.inspect=null;renderCombat();$(`[data-combat-tactic="${combatTableUi.tactic}"][data-combat-copy="${combatTableUi.copy}"]`)?.focus();}));
    $$('[data-combat-possible]').forEach(button=>button.addEventListener('click',()=>{combatTableUi.possible=!combatTableUi.possible;combatTableUi.inspect=null;renderCombat();$('[data-combat-possible]')?.focus();}));
    $$('[data-combat-inspect]').forEach(button=>button.addEventListener('click',()=>{combatTableUi.inspect=button.dataset.combatInspect;const copy=button.dataset.combatCopy;renderCombat();$(`[data-combat-inspect="${combatTableUi.inspect}"][data-combat-copy="${copy}"]`)?.focus();}));
    $$('[data-combat-action]').forEach(button=>button.addEventListener('click',()=>{
      const action=actions[Number(button.dataset.combatAction)];
      if(action && tutorialAllows(ME, 'tactic')) {button.disabled=true;applyCombatAction(ME,action);}
    }));
    // The Sector Scan that started the move must not lie over the battle's cards.
    if (!dialog.open) { if ($('#sector-popover')?.matches?.(':popover-open')) $('#sector-popover').hidePopover(); dialog.showModal(); }
  }

  function renderOverflow() {}

  let relicRowMarkup = null;
  // A relic you may take is its own control, as a market card is: pointing at it raises it to
  // reading size, and one click (or Enter) chooses it. A finger cannot point, so there the first
  // tap raises the relic to read and the next one chooses it.
  function relicChoiceAttributes(relic, allowed = true) {
    return `role="button" tabindex="0" ${allowed?'':'aria-disabled="true" '}aria-label="Choose ${esc(ALL_CARDS[relic.key].name)}. ${esc(ALL_CARDS[relic.key].text)}" title="Click to choose"`;
  }
  let relicClick = null;
  function onRelicChosen(element, id, choose) {
    let touch = false;
    const take = () => { relicClick = null; if (element.getAttribute('aria-disabled') !== 'true') choose(); };
    element.addEventListener('pointerdown', event => { touch = event.pointerType === 'touch'; });
    element.addEventListener('click', () => {
      if (!touch || relicClick === id) return take();
      relicClick = id;
    });
    element.addEventListener('keydown', event => {
      if (event.repeat || !['Enter',' '].includes(event.key)) return;
      event.preventDefault();
      take();
    });
  }

  function renderRelicRow() {
    const row=$('#relic-row');
    const choosing=!replayMode && !state.pendingCombat && state.phase==='operations' && state.activePlayer===ME && state.actionMode==='excavate';
    // Your paid picks stay in the row until the Action turns finish (rules #parallel-relics).
    const picks=state.parallelTurns?.relicPicks||[], onlyPicked=state.relicRow.every(relic=>picks.includes(relic.id));
    const markup=state.relicRow.map(relic=>{
      const picked=picks.includes(relic.id);
      const allowed=choosing && (!picked||onlyPicked) && excavate(ME,state.selected,state.actionCardId,relic.id,true);
      return `<div${picked?' class="relic-picked"':''}${choosing?` ${relicChoiceAttributes(relic,allowed)} data-excavate-relic="${relic.id}"`:''}>${cardMarkup(relic,'relic-row')}${picked?'<span class="relic-picked-label">Selected</span>':''}</div>`;
    }).join('') || '<p class="muted">No relics remain on the board.</p>';
    // Other players can send updates between your two clicks. Keep the same controls
    // mounted as long as the displayed rewards and their legality have not changed.
    if (markup !== relicRowMarkup) {
      row.innerHTML=markup;
      relicRowMarkup=markup;
      $$('[data-excavate-relic]').forEach(relic=>onRelicChosen(relic,relic.dataset.excavateRelic,()=>contextExcavate(state.selected,relic.dataset.excavateRelic)));
    }
    const relicDeck=replayMode?state.relicDeckCount:state.relicDeck.length;
    $('#relic-deck-count').textContent=`${relicDeck} in deck`;
    $('#relic-deck-count').dataset.count=relicDeck;
    $('#cancel-excavate').hidden=!choosing;
    const site=state.planets[state.selected],atSite=site?.special==='relic' && relicKnown(state.clusters[site.cluster],viewSeat) && !site.relicClaimed && getFleet(state.selected,ME)?.explorer;
    $('#relic-row-help').textContent=!state.relicRow.length?'Every relic has been excavated.':!choosing?'':!atSite?'Select your Archaeologist on a located relic.':'Choose a relic.';
  }

  // Card feel (card-feel.js) animates what changed between renders, so it sees the table
  // just before and just after each one. It never changes the game state itself.
  function cardFeelView() {
    const player=state.players[viewSeat];
    const producers=replayMode?[]:Object.entries(state.planets).filter(([coord,planet])=>RESOURCES.includes(planet.type)
      && knownToViewer(state.clusters[planet.cluster]) && planet.owner===viewSeat).map(([coord,planet])=>({coord,resource:planet.type}));
    return { replay: replayMode, round: state.round, phase: state.phase, resources: {...player.resources}, limits: resourceLimits(viewSeat),
      deck: replayMode?player.deckCount:player.deck.length, discard: replayMode?player.discardCount:player.discard.length,
      inPlay: player.inPlay.length, military: player.military?.length||0, producers };
  }

  // Relics played only inside or just after a battle, never on a turn of your own.
  const BATTLE_RELICS=['crown','eclipse','silent','warsong','phoenix'];
  const TURN_LABELS={action:'Action',move:'Move',buy:'End round & buy'};
  // A choice on its way to the table service: its menu closes at once, and opens again only
  // if the table did not accept it.
  let choiceSent=false;
  let dismissedChoiceSet=null;
  function positionTurnChoice() {
    const button = $('#reopen-turn-choice');
    if (!button || button.hidden || !tableLayout()) return;
    const height = button.offsetHeight;
    if (!height) return;
    const preferredWidth = 280, minimumWidth = 230;
    const viewport = document.documentElement;
    const preferredX = viewport.clientWidth * .70;
    const preferredY = viewport.clientHeight * .20;
    const padding = 12;
    const minY = height / 2 + padding, maxY = viewport.clientHeight - minY;
    const panels = '#resource-grid, #market-handles, #prestige-track, #hand-panel, .topbar, #market-panel, #relics-panel, #upgrade-group';
    const occupied = [...document.querySelectorAll(`#galaxy-board .hex, ${panels}`)]
      .map(tableRect).filter(box => box.width && box.height)
      .sort((a, b) => a.left - b.left);
    let closest;
    for (let y = minY; y <= maxY; y += 8) {
      let left = padding;
      const gaps = [];
      for (const box of occupied) {
        if (box.bottom + padding <= y - height / 2 || box.top - padding >= y + height / 2) continue;
        if (box.left - padding > left) gaps.push([left, box.left - padding]);
        left = Math.max(left, box.right + padding);
      }
      gaps.push([left, viewport.clientWidth - padding]);
      for (const [start, end] of gaps) {
        const width = Math.min(preferredWidth, end - start);
        if (width < minimumWidth) continue;
        const x = (start + end) / 2 - Math.min(16, (end - start - width) / 2);
        const distance = Math.hypot(x - preferredX, y - preferredY) + (preferredWidth - width) * .25;
        if (!closest || distance < closest.distance) closest = {x, y, width, distance};
      }
    }
    button.style.setProperty('--reopen-width', `${Math.floor(closest?.width ?? preferredWidth)}px`);
    button.style.setProperty('--reopen-x', `${closest?.x ?? preferredX}px`);
    button.style.setProperty('--reopen-y', `${closest?.y ?? preferredY}px`);
    const breathe = element => element?.getAnimations?.().find(animation => animation.animationName === 'hand-breathe');
    const chooserPulse = breathe(button);
    const handPulse = breathe($('#hand-row > .game-card'));
    if (chooserPulse && typeof handPulse?.currentTime === 'number') chooserPulse.currentTime = handPulse.currentTime;
  }

  function dismissTurnChoice() {
    const dialog=$('#parallel-turn-dialog');
    if(!dialog.open || state.parallelTurns?.status!=='choose')return;
    dismissedChoiceSet=state.parallelTurns.serial;
    dialog.close();
    renderParallelChoice();
    $('#reopen-turn-choice').focus();
  }

  function renderParallelChoice() {
    const dialog=$('#parallel-turn-dialog');
    if(!dialog)return;
    const commands=!replayMode&&!network?.initial?.watching
      ?(serverHints.parallel||[]).filter(action=>action.type!=='end_turn'):[];
    const choosing=commands[0]?.type==='choose_turn';
    if(!choosing || dismissedChoiceSet!==state.parallelTurns?.serial) dismissedChoiceSet=null;
    if(!network?.busy())choiceSent=false;
    const blocked=choiceSent || !!state.pendingCombatReport || !!state.pendingCombat || overflowPlayer()>=0;
    const deferred=!blocked&&choosing&&dismissedChoiceSet!==null;
    $('#reopen-turn-choice').hidden=!deferred;
    if(blocked||!commands.length||deferred){if(dialog.open)dialog.close();if(deferred)positionTurnChoice();return;}
    $('#close-turn-choice').hidden=!choosing;
    dialog.classList.toggle('turn-picker',choosing);
    $('#parallel-turn-help').hidden=false;
    dialog.classList.toggle('relic-picker',!choosing);
    const taken=!choosing&&ALL_CARDS[state.parallelTurns?.takenRelic]?.name;
    if(!choosing)$('#parallel-turn-help').textContent=taken?`${taken} was claimed first, choose another:`:'Click a relic to choose it.';
    $('#parallel-turn-help').classList.toggle('relic-taken',!!taken);
    if(choosing)$('#parallel-turn-help').textContent=`Round ${state.round}, Turn ${state.parallelTurns.number||1}`;
    $('#parallel-turn-title').textContent=choosing?'Choose your turn':'Choose a relic';
    const choices=$('#parallel-turn-choices');
    const undo=$('#undo-last-set');
    const undoFocused=document.activeElement===undo;
    undo.hidden=!choosing||!serverUndo.host||!serverUndo.available||!serverUndo.previous;
    undo.disabled=!!network?.busy();
    // A turn you hold no card for is grayed out (rules #parallel-turns-experiment); ending the round never is.
    const held=state.players[ME].hand.map(card=>ALL_CARDS[card.key]);
    const lanes={
      move:held.some(movementOperation),
      action:held.some(card=>!movementOperation(card)&&!card.reaction&&!card.buyEffect&&!BATTLE_RELICS.includes(card.relicAbility)),
      buy:true
    };
    const key=JSON.stringify([commands, choosing&&lanes]);
    if(choices.dataset.commands!==key){
      choices.dataset.commands=key;
      choices.innerHTML=commands.map((action,index)=>{
        const relic=state.relicRow.find(card=>card.id===action.relic);
        const label=choosing?TURN_LABELS[action.lane]:'Relic';
        if(choosing){
          const tileLabel = action.lane === 'buy'
            ? 'End round <br>&amp;&nbsp;buy'
            : esc(label);
          const none = lanes[action.lane] ? '' : ` disabled title="${action.lane === 'move' ? 'You have no Move cards left' : 'You have no Action cards left'}"`;
          return `<button class="turn-choice-tile" type="button" data-parallel-choice="${index}"${none}><span class="turn-choice-art ${esc(action.lane)}" aria-hidden="true"></span><span>${tileLabel}</span></button>`;
        }
        if(relic)return `<div class="relic-choice" ${relicChoiceAttributes(relic)} data-parallel-choice="${index}">${cardMarkup(relic,'relic-row')}</div>`;
        return `<button class="button button-primary" type="button" data-parallel-choice="${index}">${esc(label)}</button>`;
      }).join('');
      $$('[data-parallel-choice]').forEach(button=>{
        const commit=()=>{
          if(network.busy()||network.act([commands[Number(button.dataset.parallelChoice)]])===false||!network.busy())return;
          choiceSent=true;
          renderParallelChoice();
        };
        const relic=commands[Number(button.dataset.parallelChoice)].relic;
        if(!choosing&&relic){onRelicChosen(button,relic,commit);return;}
        button.addEventListener('click',commit);
        button.addEventListener('keydown',event=>{
          if(event.repeat||!['Enter',' '].includes(event.key))return;
          event.preventDefault();
          commit();
        });
      });
    }
    if(!dialog.open||undoFocused&&undo.hidden) {
      if(!dialog.open)dialog.showModal();
      if(choosing)choices.querySelector('button:not(:disabled)')?.focus();
      else $('#parallel-turn-title').focus?.();
    }
  }

  function render() {
    if (headless) return;
    fitTable();
    drawEach({ 'card feel (before)': () => cardFeel?.beforeRender?.() });
    const targetText=$('#victory-target-text');
    if (targetText) targetText.textContent=`${victoryTarget()} Prestige`;
    $('#round-goal').textContent=`${victoryTarget()} Prestige`;
    // Each part of the table draws on its own: one failing part must never blank the market,
    // the relics or the turn's buttons. Failures are logged, shown once, and fail the checks.
    drawEach({renderHeader, renderScoreboard, renderBoard, renderResources, renderInspector, renderLog, renderHand, renderMarket, renderMilitaryPile, renderTrade, renderRelicRow, renderOverflow, renderCombat, renderCombatReport, renderRelicChoice, renderBoardPrimary, renderEndCountdown, renderQueuedTurn, renderParallelChoice, renderConstructAgain, renderGameEnd});
    drawEach({fitMarket, stackLeft, fitMap});
    settleFit();
    drawEach({syncPlaysHere, positionSectorScan, settleSectorScan});
    drawEach({ 'card feel': () => cardFeel?.rendered?.(cardFeelView()), drawers: followTurnWithDrawer, guide: () => guide?.rendered?.(guidePort()) });
  }

  // Guidance (guide.js) is presentation only: it reads the table through these questions,
  // the same ones the hand, Sector Scan and market ask, and never changes the game. Only the
  // Learn to play walkthrough may stage a lesson's position, under its own save keys.
  function tutorialAllows(playerId, type, details) {
    if (!TUTORIAL || playerId !== ME || headless || globalThis.galacticReachTutorial?.allows(state, type, details)) return true;
    toast('Follow the current tutorial instruction, or choose Back or Skip lesson.');
    return false;
  }

  let guidePortCache = null;
  function guidePort() {
    if (guidePortCache) return guidePortCache;
    const me = () => state.players[ME];
    guidePortCache = {
      get state() { return state; }, me: ME, tutorial: TUTORIAL, cards: ALL_CARDS, resources: RESOURCES, ships: SHIP_STATS, structures: STRUCTURES,
      colonyCost: COLONY_LIFE_COST, colonyTerms, turnSerial: () => turnSerial,
      ordersAt: (coord, cardId = null) => availableContextOrders(coord, cardId),
      canAfford: cost => canAfford(me(), cost), purchaseCost: key => purchaseCost(me(), key),
      canConvertCards, canConvertCard: card => conversionFits(ME, card), canBuyCapacity: () => canBuyCapacity(ME), capacityCost: () => storageUpgradeCost(ME),
      relicsRemain, starterLevel, upgradePrice, canBankTrade: (give, get) => canBankTrade(ME, give, get), overflow: () => overflowPlayer(),
      limits: () => resourceLimits(ME), maxLimit: MAX_RESOURCE_LIMIT, prestige: id => calculatePrestige(id), prestigeBreakdown, victoryTarget, trashEligible: () => trashEligibleCards(me()),
      relicKnown: cluster => relicKnown(cluster, ME), clusterKnown: cluster => clusterKnown(cluster, ME), canConstructDraw: card => canConstructDraw(ME, card),
      captureCheckpoint: TUTORIAL ? () => {
        captureTutorialRuntime();
        return { state: clone(state), cursor: gameHistory.events.length, scan: $('#sector-popover').matches(':popover-open') };
      } : null,
      restoreCheckpoint: TUTORIAL ? checkpoint => {
        clearTimeout(aiTimer);
        clearTimeout(automaticTimer);
        displayingCombatReport = false;
        for (const dialog of $$('dialog[open]')) {
          if (dialog.id !== 'message-dialog' || !checkpoint.state.pendingCombatReport) dialog.close();
        }
        const scan = $('#sector-popover');
        if (scan.matches(':popover-open')) scan.hidePopover();
        state = clone(checkpoint.state);
        restoreTutorialRuntime();
        gameHistory.events.length = Math.min(checkpoint.cursor, gameHistory.events.length);
        historyPosition = auditPosition();
        clearTurnHistory();
        combatTableUi = { key: null, tactic: null, inspect: null, escape: 0, possible: false };
        $('#trade-response').textContent = '';
        saveGame();
        render();
        if (checkpoint.scan && state.selected) showSectorScan();
        resumePendingChoice();
        if (state.activePlayer !== ME && state.phase === 'operations') scheduleAiTurn('operations', runAiOperation, 650);
        if (state.activePlayer !== ME && state.phase === 'buy') scheduleAiTurn('buy', runAiBuy, 550);
      } : null,
      stage: TUTORIAL ? (change, message) => {
        if (state.pendingCombat || state.pendingCombatReport) return false;
        change({ ...headlessPort(), state, makeCard, ensureFleet, drawCards, logEvent, revealClusterAt, clusterForCoord, homeCoord });
        if (message) logEvent(message);
        clearTurnHistory(); saveGame(); render();
        return true;
      } : null
    };
    return guidePortCache;
  }

  // Bank trades on the mat: drag from one resource's Now row onto another resource (4 for 1, the
  // same bankTrade the bank form used). Tap or Enter on a Now row, then on the target, does the
  // same without dragging. Legality is exactly bankTrade's.
  function matTradeCheck(give, get) {
    const me = state.players[ME];
    if (!canManageResources(ME)) return { ok: false, text: 'Trade with the bank during Operations or Buy' };
    if (!get || get === give) return { ok: false, text: '' };
    if (me.resources[give] < bankTradeRate(ME,give)) return { ok: false, text: `Needs ${bankTradeRate(ME,give)} ${RESOURCE_NAMES[give]} (you have ${me.resources[give]})` };
    const full = me.resources[get] >= resourceLimits(ME)[get];
    return { ok: canBankTrade(ME, give, get), text: `${bankTradeRate(ME,give)} ${RESOURCE_NAMES[give]} → 1 ${RESOURCE_NAMES[get]}${full ? ` · ${RESOURCE_NAMES[get]} is full, so the 1 would be discarded` : ''}`, warn: full };
  }
  function matTradeDo(give, get) {
    const check = matTradeCheck(give, get);
    if (!check.ok) { if (check.text) toast(check.text); return false; }
    return bankTrade(ME, give, get);
  }
  function matTargetAt(x, y) {
    const hit = document.elementFromPoint(x, y);
    return hit?.closest('#resource-grid .resource-box')?.dataset.resource || null;
  }
  function matMarkTargets(give) {
    $$('#resource-grid .resource-box').forEach(box => {
      const check = matTradeCheck(give, box.dataset.resource);
      box.classList.toggle('mat-target', box.dataset.resource !== give && check.ok);
      box.classList.toggle('mat-blocked', box.dataset.resource !== give && !check.ok);
    });
  }
  function matClear() {
    $$('#resource-grid .mat-target, #resource-grid .mat-blocked, #resource-grid .mat-hover, #resource-grid .mat-picked').forEach(el => el.classList.remove('mat-target', 'mat-blocked', 'mat-hover', 'mat-picked'));
    document.querySelector('.mat-trade-label')?.remove();
    document.querySelector('.mat-trade-ghost')?.remove();
    matPick = null;
  }
  function matLabel(text, x, y) {
    let label = document.querySelector('.mat-trade-label');
    if (!label) { label = document.createElement('div'); label.className = 'mat-trade-label'; label.setAttribute('role', 'status'); document.body.append(label); }
    label.textContent = text; label.hidden = !text;
    if (x != null) { label.style.left = `${Math.max(8, Math.min(innerWidth - label.offsetWidth - 8, x + 14))}px`; label.style.top = `${Math.max(8, y - 40)}px`; }
    return label;
  }
  function setupMatTrades() {
    const grid = $('#resource-grid');
    if (!grid?.addEventListener) return;
    let press = null, dragging = false;
    grid.addEventListener('pointerdown', event => {
      const row = event.target.closest?.('[data-mat-trade]');
      if (!row || event.button > 0) return;
      press = { give: row.dataset.matTrade, x: event.clientX, y: event.clientY, id: event.pointerId };
      dragging = false;
    });
    document.addEventListener('pointermove', event => {
      if (!press || event.pointerId !== press.id) return;
      if (!dragging && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 8) return;
      if (!dragging) {
        dragging = true; matClear(); matPick = press.give;
        $(`#resource-grid .resource-box[data-resource="${press.give}"]`)?.classList.add('mat-picked');
        matMarkTargets(press.give);
        const ghost = document.createElement('div'); ghost.className = 'mat-trade-ghost'; ghost.style.setProperty('--resource', `var(--${press.give})`); ghost.innerHTML = '<i></i>'.repeat(bankTradeRate(ME,press.give)); document.body.append(ghost);
      }
      const ghost = document.querySelector('.mat-trade-ghost');
      if (ghost) ghost.style.transform = `translate(${event.clientX - 14}px, ${event.clientY - 30}px)`;
      const target = matTargetAt(event.clientX, event.clientY);
      $$('#resource-grid .mat-hover').forEach(el => el.classList.remove('mat-hover'));
      (target ? $(`#resource-grid .resource-box[data-resource="${target}"]`) : null)?.classList.add('mat-hover');
      matLabel(target && target !== press.give ? matTradeCheck(press.give, target).text : '', event.clientX, event.clientY);
    });
    const finish = event => {
      if (!press || event.pointerId !== press.id) return;
      const give = press.give; press = null;
      if (!dragging) return;
      dragging = false;
      const target = matTargetAt(event.clientX, event.clientY);
      matClear();
      if (target && target !== give) matTradeDo(give, target);
      grid.dataset.dragged = '1';
    };
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', () => { press = null; if (dragging) { dragging = false; matClear(); } });
    // Tap or keyboard: choose a Now row, then the resource to receive.
    grid.addEventListener('click', event => {
      if (grid.dataset.dragged) { delete grid.dataset.dragged; return; }
      const row = event.target.closest?.('[data-mat-trade]');
      // Once a resource is chosen, a tap anywhere on another resource's band receives it.
      const band = event.target.closest?.('#resource-grid .resource-box');
      if (!row && matPick && band && band.dataset.resource !== matPick) { const from = matPick; matClear(); matTradeDo(from, band.dataset.resource); return; }
      if (row) {
        const give = row.dataset.matTrade;
        if (!matPick) { matPick = give; row.closest('.resource-box').classList.add('mat-picked'); matMarkTargets(give); matLabel(`Trade from ${RESOURCE_NAMES[give]}: choose the resource to receive`); return; }
        if (matPick === give) { matClear(); return; }
        const from = matPick; matClear(); matTradeDo(from, give); return;
      }
    });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && matPick) matClear(); });
  }

  // Phone drawers (Hand, Supply, Mat, Comms, Table). Your Buy turn opens the Supply drawer and
  // your Operations turn the Hand drawer, once each time the phase changes.
  const phoneLayout = () => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 599px), (max-height: 599px)').matches;
  let drawerPhase = null;
  // The phone rail opens the Supply drawer from two handles, Market and Relics (data-supply), each
  // on its own panel.
  const railSupply = button => button?.dataset?.supply;
  function pressDrawers() {
    const name = document.body.dataset.drawer, tab = $('.console-tab.active')?.dataset?.tab;
    $$('.phone-drawers [data-drawer]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.drawer === name && (!railSupply(button) || railSupply(button) === tab))));
  }
  function setDrawer(name, supply) {
    if (typeof document === 'undefined' || !document.body?.dataset) return;
    document.body.dataset.drawer = name || '';
    if (name === 'supply' && supply) switchTab(supply);
    if (name === 'comms') renderLog();
    pressDrawers();
  }
  function setupLogCard() {
    const panel = $('.log-panel'), toggle = $('#log-toggle'), handle = $('#open-comms');
    if (!panel?.addEventListener || !toggle?.addEventListener || typeof document === 'undefined') return;
    document.body.classList.add('comms-tab-ready');
    const show = open => {
      panel.classList.toggle('open', open);
      handle?.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-expanded', String(open));
      toggle.querySelector('small').textContent = open ? 'Show less' : 'Show all';
      renderLog();
    };
    toggle.addEventListener('click', event => { event.stopPropagation(); show(!panel.classList.contains('open')); });
    handle?.addEventListener('click', event => { event.stopPropagation(); show(!panel.classList.contains('open')); });
    panel.addEventListener('click', () => { if (!panel.classList.contains('open')) show(true); });
    document.addEventListener('click', event => { if (panel.classList.contains('open') && !panel.contains(event.target)) show(false); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && panel.classList.contains('open')) { show(false); (handle?.getClientRects?.().length ? handle : toggle).focus(); } });
  }
  // Trade pulls out from the table's left edge: its handle opens and tucks it back, as do Close
  // and Escape. It is not modal, so the map stays in play beside it.
  function setupTradeDrawer() {
    const drawer = $('#trade-drawer'), handle = $('#open-trade');
    if (!drawer?.classList || !handle?.addEventListener) return;
    // Kept dev engines still open #trade-dialog against this shared markup.
    // Only the current engine moves its controls into the non-modal drawer.
    const panel = $('#trade-panel'), dialog = $('#trade-dialog');
    if (panel?.append && dialog?.childNodes) panel.append(...dialog.childNodes);
    drawer.classList.add('ready');
    handle.setAttribute('aria-controls', 'trade-panel');
    handle.removeAttribute?.('aria-haspopup');
    // The open-offer count can make the vertical Trade tab taller.
    if (typeof ResizeObserver === 'function') {
      const sizeCommsGap = () => drawer.style.setProperty('--trade-h', `${handle.getBoundingClientRect().height}px`);
      new ResizeObserver(sizeCommsGap).observe(handle);
    }
    const show = open => {
      if (open) renderTrade();
      drawer.classList.toggle('open', open);
      handle.setAttribute('aria-expanded', String(open));
    };
    handle.addEventListener('click', () => show(!drawer.classList.contains('open')));
    $('#close-trade').addEventListener('click', () => { show(false); handle.focus?.(); });
    if (typeof document !== 'undefined') document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && drawer.classList.contains('open') && !document.querySelector?.('dialog[open]')) { show(false); handle.focus?.(); }
    });
  }
  function setupPhoneCardSheet() {
    const row = $('#hand-row');
    if (!row?.addEventListener || typeof document === 'undefined' || !document.createElement || typeof document.body?.append !== 'function') return;
    const sheet = document.createElement('div');
    sheet.className = 'phone-card-sheet'; sheet.hidden = true; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-label', 'Card');
    document.body.append(sheet);
    const close = () => { sheet.hidden = true; sheet.innerHTML = ''; };
    row.addEventListener('click', event => {
      if (!phoneLayout() || event.target.closest('button')) return;
      const card = event.target.closest('.game-card');
      // Learn to play may keep this card in the hand, its lit corner pressable (guide.js keepCardInHand).
      if (!card || card.classList.contains('gr-card-stays')) return;
      sheet.innerHTML = `<button type="button" class="phone-card-close" aria-label="Close">×</button>${card.outerHTML}`;
      sheet.hidden = false;
      sheet.querySelector('.phone-card-close').focus();
    });
    sheet.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || button.classList.contains('phone-card-close')) { if (button || event.target === sheet) close(); return; }
      const keys = [...button.attributes].filter(attr => attr.name.startsWith('data-')).map(attr => `[${attr.name}="${CSS.escape(attr.value)}"]`).join('');
      const original = keys && $(`#hand-row ${keys}`);
      close();
      original?.click();
    });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && !sheet.hidden) close(); });
  }
  function followTurnWithDrawer() {
    const key = `${state.round}:${state.phase}:${state.activePlayer}`;
    if (phoneLayout() && !replayMode && key !== drawerPhase) {
      drawerPhase = key;
      // A drawer a note has open stays open; the hand comes back when the note is over.
      if (state.activePlayer === ME && state.phase === 'operations') { if (drawerNeeds.size) drawerNeedFrom = 'hand'; else setDrawer('hand'); }
    }
    // Choosing a relic for Excavate needs the relics on screen.
    needMarket('excavate', !replayMode && state.phase === 'operations' && state.activePlayer === ME && state.actionMode === 'excavate' ? 'relics' : null);
    showMarket();
  }

  // The market drawer (rules #shared-board). The supply is closed by default. Two handles on the
  // table's right edge open it as a card laid over the map, which never moves or resizes the map:
  // Market shows the market and the Upgrades as whole cards ('full'), Relics shows the face-up
  // relics and what they do ('relics'). The choice stays until you change it. Your Buy turn brings
  // the market forward (the handle still closes it), and when the turn ends it is back as you left
  // it. A task outside your Buy turn that needs the supply (choosing a relic for Excavate, a note
  // about a supply card) opens it while the task lasts, unless you close it yourself. On an upright
  // table each card is a band laid over the foot of the map (market-drawer.css). On a phone the same
  // rules move the Market and Relics drawers.
  const MARKET_VIEWS = ['closed', 'full', 'relics'], MARKET_SHEETS = ['full', 'relics'], MARKET_PREF = 'galactic-reach-market-view', MARKET_MOVE_MS = 200;
  let marketPref = 'closed', marketBuyKey = null, marketBuyView = null, marketShown = null, marketStep = 0;
  let phoneMarket = null, phoneMarketFrom = '';
  const marketNeeds = new Map(), marketDeclined = new Set();
  if (!headless && typeof window !== 'undefined') try { const saved = window.localStorage?.getItem(MARKET_PREF); if (MARKET_VIEWS.includes(saved)) marketPref = saved; } catch { /* storage blocked: closed */ }
  const marketDrawerOn = () => !headless && typeof window !== 'undefined' && !!document.documentElement?.classList && tableLayout();
  const myBuyTurn = () => !replayMode && state.winner === null && state.phase === 'buy' && state.activePlayer === ME;
  // need: 'relics' (the Relics card), 'market' (the market) or null (done).
  function needMarket(reason, need) {
    if (!need) { if (marketNeeds.delete(reason) | marketDeclined.delete(reason)) showMarket(); return; }
    if (marketDeclined.has(reason) || marketNeeds.get(reason) === need) return;
    marketNeeds.set(reason, need);
    showMarket();
  }
  function marketTarget() {
    const key = myBuyTurn() ? `${state.round}` : null;
    if (key !== marketBuyKey) { marketBuyKey = key; marketBuyView = key ? 'full' : null; }
    let view = key ? marketBuyView : marketPref;
    const needs = [...marketNeeds.values()];
    if (needs.includes('relics')) view = 'relics';
    else if (needs.includes('market') && view !== 'full') view = 'full';
    return view;
  }
  // The player's own choice: it outranks any task's need until that task is over.
  function chooseMarketView(view) {
    if(view!=='full'&&keeperMarketActive())cancelRelicChoice();
    for (const reason of marketNeeds.keys()) marketDeclined.add(reason);
    marketNeeds.clear();
    if (marketBuyKey) marketBuyView = view;
    else { marketPref = view; try { window.localStorage?.setItem(MARKET_PREF, view); } catch { /* not kept */ } }
    showMarket();
  }
  function labelMarketHandles(view) {
    const handle = $('#market-handle'), relics = $('#relics-handle');
    if (!handle?.setAttribute || !relics?.setAttribute) return;
    const market = view === 'full';
    handle.setAttribute('aria-expanded', String(market));
    handle.setAttribute('aria-label', market ? 'Close the market' : 'Open the market');
    handle.title = market ? 'Close the market' : marketBuyKey ? 'Open the market: your Buy turn' : 'Open the market';
    handle.dataset.buying = String(Boolean(marketBuyKey));
    relics.setAttribute('aria-expanded', String(view === 'relics'));
    relics.setAttribute('aria-label', view === 'relics' ? 'Close the relics' : 'Open the relics');
    relics.title = view === 'relics' ? 'Close the relics' : 'Open the relics: what each one does';
    const gallery=$('#market-gallery');
    if(gallery)gallery.hidden=!market;
  }
  function refitMarketTable() { supplyExtra = 0; fitMarket(); stackLeft(); fitMap(); balanceSupply(); settleFit(); }
  function showMarket() {
    if (typeof document === 'undefined' || !document.documentElement?.classList || !document.body?.classList) return;
    if (phoneLayout()) followMarketOnPhone();
    const root = document.documentElement, handles = $('#market-handles');
    if (!marketDrawerOn()) {
      if (handles) handles.hidden = true;
      if (!root.classList.contains('market-drawer')) return;
      clearTimeout(marketStep);
      root.classList.remove('market-drawer', 'market-closed', 'market-full', 'market-relics', 'market-in', 'market-out', 'market-moving', 'market-no-column');
      marketShown = null;
      refitMarketTable();
      return;
    }
    root.classList.add('market-drawer', 'market-no-column');
    if (handles) handles.hidden = false;
    const view = marketTarget();
    labelMarketHandles(view);
    if (view === marketShown) return;
    const from = marketShown;
    marketShown = view;
    clearTimeout(marketStep);
    root.classList.remove('market-in', 'market-out');
    // The cards lie over the map, so the map stays where it is (fitMap).
    const place = next => {
      root.classList.remove('market-closed', 'market-full', 'market-relics');
      root.classList.add(`market-${next}`);
      fitMarket(); stackLeft(); fitMap(); settleFit();
    };
    // Notes and the guide wait for this: nothing on the table is placed against a moving panel.
    const settled = () => { root.classList.remove('market-moving', 'market-in', 'market-out'); window.dispatchEvent(new Event('gr-market-settled')); };
    const still = from === null || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    root.classList.add('market-moving');
    if (still) { place(view); settled(); return; }
    if (view === 'closed') {
      // Roll it back to the edge first (from the clip it has while moving); the column closes, and
      // the map re-fits, once it has gone.
      void root.offsetWidth;
      requestAnimationFrame(() => root.classList.add('market-out'));
      marketStep = setTimeout(() => { place(view); requestAnimationFrame(() => requestAnimationFrame(settled)); }, MARKET_MOVE_MS + 34);
      return;
    }
    place(view);
    root.classList.add('market-in');
    void root.offsetWidth;
    requestAnimationFrame(() => root.classList.remove('market-in'));
    marketStep = setTimeout(settled, MARKET_MOVE_MS + 34);
  }
  // Phones: your Buy turn opens the Market drawer and its end returns the drawer you had; a task
  // that needs the supply opens the Market or Relics drawer the same way.
  function followMarketOnPhone() {
    if (replayMode) return;
    const needs = [...marketNeeds.values()], want = myBuyTurn() ? 'buy' : needs.length ? needs.includes('relics') ? 'relics' : 'market' : null;
    if (want === phoneMarket) return;
    const was = phoneMarket;
    phoneMarket = want;
    // A phone held sideways shows your Buy turn's market wide (phone.css).
    document.body.classList.toggle('phone-buy', want === 'buy');
    if (want) {
      if (!was) phoneMarketFrom = document.body.dataset.drawer || '';
      setDrawer('supply', want === 'relics' ? 'relics' : 'market');
    } else if (document.body.dataset.drawer === 'supply') setDrawer(phoneMarketFrom);
  }
  // A note about a part in a closed drawer (your mat, the score track, the comms log) opens that
  // drawer while the note lasts, on a phone held sideways (guide.js); when it is over the drawer
  // you had comes back. Choosing a drawer yourself ends it.
  const drawerNeeds = new Map();
  let drawerNeedFrom = null;
  function needDrawer(reason, name) {
    if (typeof document === 'undefined' || !document.body?.dataset) return;
    if (name) drawerNeeds.set(reason, name); else drawerNeeds.delete(reason);
    const want = [...drawerNeeds.values()].at(-1) || null;
    if (want) {
      if (drawerNeedFrom === null) drawerNeedFrom = document.body.dataset.drawer || '';
      if (document.body.dataset.drawer !== want) setDrawer(want);
    } else if (drawerNeedFrom !== null) { setDrawer(drawerNeedFrom); drawerNeedFrom = null; }
  }
  function setupMarketDrawer() {
    const handle = $('#market-handle'), relics = $('#relics-handle');
    if (!handle?.addEventListener || !relics?.addEventListener || typeof document === 'undefined') return;
    handle.addEventListener('click', () => chooseMarketView(marketShown === 'full' ? 'closed' : 'full'));
    relics.addEventListener('click', () => chooseMarketView(marketShown === 'relics' ? 'closed' : 'relics'));

    // Escape from inside the open market (or on its handles) closes it and returns to the handle.
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !marketShown || marketShown === 'closed' || document.querySelector?.('dialog[open]')) return;
      if (!event.target?.closest?.('#relics-panel, #market-panel, #upgrade-group, #market-handles')) return;
      const opener = marketShown === 'relics' ? relics : handle;
      chooseMarketView('closed'); opener.focus?.();
    });
    // On a phone, choosing another drawer is the player's own choice too.
    $$('.phone-drawers [data-drawer]').forEach(button => button.addEventListener('click', () => {
      drawerNeeds.clear(); drawerNeedFrom = null;
      if (!phoneMarket || button.dataset.drawer === 'supply') return;
      for (const reason of marketNeeds.keys()) marketDeclined.add(reason);
      marketNeeds.clear();
      phoneMarket = myBuyTurn() ? 'buy' : null;
    }));
    window.addEventListener('resize', () => { mapFitFor = null; showMarket(); });
    globalThis.galacticReachMarket = { need: needMarket, view: () => marketShown, drawer: needDrawer };
    // Retry a failed image once. If it still fails, keep the card's text and emblem
    // without a broken-image box.
    document.addEventListener('error', event => {
      const picture = event.target;
      if (!picture?.matches?.('img.card-picture')) return;
      if (!picture.dataset.retried) {
        picture.dataset.retried = 'true';
        const retry = new URL(picture.src);
        retry.searchParams.set('retry', '1');
        picture.src = retry.href;
        return;
      }
      picture.parentElement?.classList.remove('has-picture');
      picture.remove();
    }, true);
  }
  const renderErrors = [];
  function drawEach(parts) {
    const failed = [];
    for (const [name, draw] of Object.entries(parts)) {
      try { draw(); } catch (error) { failed.push([name, error]); }
    }
    if (!failed.length) return;
    for (const [name, error] of failed) {
      console.error(`Heirs Ad Astra could not draw ${name}:`, error);
      const message = `${name}: ${error?.message || error}`;
      if (!renderErrors.includes(message)) { renderErrors.push(message); toast(`Part of the table failed to draw (${message}). Please report it with an exported game report.`); }
    }
    if (typeof window !== 'undefined') window.galacticReachRenderErrors = renderErrors;
    // Under Node (the test suites) a drawing failure is still a test failure.
    if (typeof window === 'undefined' || globalThis.process?.versions?.node) throw failed[0][1];
  }

  // The desktop table is laid out at one logical size, 1600 units wide by at least 900 tall, and
  // the whole table is scaled uniformly to the window: every component keeps one physical scale.
  // A wide window lays the table out 1600 units wide; a squarer one (an iPad in landscape) 1300;
  // a portrait window (an iPad held upright) 1000, with the table arranged in a column.
  const tableSize = (width, height) => height > width ? [1000, 1300] : width / height >= 1.55 ? [1600, 900] : [1300, 900];
  let tableRectScale = 1;
  function tableRect(element) {
    const box = element?.getBoundingClientRect?.();
    // This fixed row cancels the table zoom in CSS and already uses viewport pixels.
    if (!box || tableRectScale === 1 || !element.closest?.('.app-shell') ||
        element.closest?.('body.parallel-play .market-handles')) return box;
    return new DOMRect(box.x * tableRectScale, box.y * tableRectScale,
      box.width * tableRectScale, box.height * tableRectScale);
  }
  function fitTable() {
    if (typeof document === 'undefined' || !document.documentElement?.style) return;
    const root = document.documentElement, shell = document.querySelector('.app-shell');
    if (!tableLayout() || !shell) { tableRectScale = 1; ['--table-zoom','--table-w','--table-h'].forEach(name => root.style.removeProperty(name)); root.classList.remove('table-wide'); return; }
    // A redrawn supply can briefly widen an iPad’s overflow viewport. Fit to the layout viewport,
    // which keeps the actual device dimensions.
    const width = root.clientWidth || window.innerWidth;
    const availableHeight = (root.clientHeight || window.innerHeight) - Math.max(0, tableRect(shell).top);
    if (tableLayout() && (document.hidden || !(width > 0 && availableHeight > 0))) return;
    const height = Math.max(1, availableHeight);
    const [tableW, tableH] = tableSize(width, height);
    // Wide tables have room for supply cards in real card proportions; squarer ones keep wider
    // cards so the map stays big.
    root.classList.toggle('table-wide', tableW === 1600);
    // The pieces keep their natural size in CSS pixels and only shrink when the window is too
    // small to hold the table; they never grow to fill a large window. So browser zoom works:
    // zooming in makes the pieces larger and leaves the map (which fills what is left) smaller,
    // and zooming out does the reverse.
    let zoom = Math.min(1, width / tableW, height / tableH), layoutW = width / zoom;
    const apply = () => {
      root.style.setProperty('--table-zoom', String(zoom));
      root.style.setProperty('--table-w', `${layoutW}px`);
      root.style.setProperty('--table-h', `${height / zoom}px`);
    };
    apply();
    // Whatever the window's shape or the content, the table never runs past the window's width:
    // if something would, the same layout is scaled down until its widest part fits.
    for (let pass = 0; pass < 2; pass++) {
      const wide = shell.scrollWidth;
      if (!(wide > shell.clientWidth + 1)) break;
      zoom = Math.min(zoom, width / wide);
      apply();
    }
    // Older WebKit reports table units for CSS zoom, even though fixed controls and
    // the viewport use CSS pixels. Detect the geometry behavior at the applied zoom.
    tableRectScale = tableLayout() && zoom < 1 &&
      Math.abs(shell.getBoundingClientRect().width - layoutW) < 1 ? zoom : 1;
  }

  // The map fills the space the other pieces leave: on a landscape table it may reach into the
  // left strip, as long as no hex runs under the Prestige track, the round's phases, the comms
  // card, the fleets, the map tools or the map key (with any notice over it), which lie in the
  // hexagon's empty corners.
  // Hex positions scale with the map's width, so they are measured once and the largest width
  // that clears every corner piece is found by scanning down from the largest.
  let fitMapLog = null;
  let fitMapFrom = 0, mapFitFor = null;
  // fitMap sizes the map on a landscape table, unless the map is zoomed.
  const mapFitsTable = () => tableLayout() && window.matchMedia?.('(orientation: landscape)').matches && !$('.board-stage.map-zoomed');
  // Elsewhere the map's size does not depend on the resource card, so a drawn hex sizes the card's
  // symbols. It is measured once per window size and again when the board changes size (wireUi),
  // never on every render; a zoomed map keeps the last size.
  let cardHexFor = '';
  function measureCardHex() {
    if (typeof document === 'undefined' || mapFitsTable() || $('.board-stage.map-zoomed')) return;
    const key = `${window.innerWidth}x${window.innerHeight}`;
    if (key === cardHexFor) return;
    const hex = tableRect($('#galaxy-board .hex'));
    if (!hex?.height) return;
    cardHexFor = key;
    sizeResourceCard(hex.height / (Number(document.documentElement.style.getPropertyValue('--table-zoom')) || 1));
    placePhoneCard();
  }
  // Where a scrolling map starts, as on a phone, whose board is larger than its window. The theme
  // says (--map-start in the stylesheets, #220): `centre` puts the board's centre in the middle of
  // the screen, with equal overhang on both sides, as the table centres its board; it still starts
  // at the top. Otherwise the map starts at its top left. Placed once per window and
  // map-window size, and never again in this window once the player has touched or scrolled the
  // map. Not while the page is still loading. Phones play sideways; an upright window keeps the map's top-left start.
  let mapStartFor = '', mapTouchedIn = '';
  function placeMapStart() {
    const region = $('.board-map-region'), board = $('#galaxy-board');
    if (document.readyState === 'loading' || !window.matchMedia?.('(orientation: landscape)').matches || !region?.getBoundingClientRect || !board?.getBoundingClientRect || $('.board-stage.map-zoomed')) return;
    if (getComputedStyle(document.body).getPropertyValue('--map-start').trim() !== 'centre') return;
    const r = tableRect(region), b = tableRect(board), screen = `${window.innerWidth}x${window.innerHeight}`;
    const key = `${screen} ${Math.round(r.width)}x${Math.round(r.height)}`;
    if (!b.width || key === mapStartFor || mapTouchedIn === screen) return;
    mapStartFor = key;
    region.scrollLeft += (b.left + b.right - window.innerWidth) / 2;
  }
  // A sideways phone shows the card's line along the top edge only where it fits between the rail
  // and both the guidance note's column (measured by .card-room, phone.css) and the map tools;
  // otherwise the card stays in the Mat drawer (.card-in-drawer). The line's gap and padding are
  // phone.css's; the faces' size is this file's.
  function placePhoneCard() {
    const root = document.documentElement, body = document.body;
    if (!window.matchMedia?.('(max-height: 599px) and (orientation: landscape)').matches || !body) { root.classList.remove('card-in-drawer'); return; }
    let room = $('.card-room');
    if (!room) { room = document.createElement('div'); room.className = 'card-room'; room.setAttribute('aria-hidden', 'true'); body.append(room); }
    const edge = name => parseFloat(getComputedStyle(body).getPropertyValue(name)) || 0;
    const scale = edge('--card-scale') || 1;
    const line = 4 * (dialSize() * scale + edge('--card-label-w')) + 3 * edge('--card-edge-gap') + 2 * edge('--card-edge-pad') + 2 * scale;
    const r = tableRect(room), tools = tableRect($('.map-tools'));
    root.classList.toggle('card-in-drawer', line > r.width || (tools?.width > 0 && r.left + line > tools.left - 4));
  }
  function alignSupplyHandles() {
    const handles = $('#market-handles');
    if (!handles || handles.hidden || !tableLayout() ||
        !document.body.matches('.parallel-play')) return;
    const tracker = tableRect($('#resource-grid.resource-card'));
    if (!tracker?.width) return;
    handles.style.setProperty('--supply-left', `${tracker.left}px`);
    handles.style.setProperty('--supply-bottom', `${tracker.top}px`);
    handles.style.setProperty('--supply-width', `${tracker.width}px`);
    // Card gallery stands at the foot of the market's own label column, clear of every card.
    const labels = tableRect($('.market-tier-labels'));
    if (labels?.width) {
      handles.style.setProperty('--gallery-left', `${labels.left - tracker.left}px`);
      handles.style.setProperty('--gallery-bottom', `${tracker.top - labels.bottom}px`);
      handles.style.setProperty('--gallery-width', `${labels.width}px`);
    }
  }
  // Your resource card when it stands at the right of the map (a landscape table,
  // styles.css): its box on screen, or null where it lies elsewhere (the band, a drawer).
  function resourceColumn() {
    if (!window.matchMedia?.('(min-width: 600px) and (min-height: 600px) and (orientation: landscape)').matches) return null;
    const box = tableRect($('#resource-grid.resource-card'));
    return box?.width ? box : null;
  }
  // The scoreboard's layout follows the board's hex size (--score-symbol, rules #shared-board).
  // Its icons leave a small gap in their slots. On the table it lies clear of the board and
  // fits around the map’s corner. The count columns follow the race lanes.
  // In a narrower corner the lanes and columns close up; each faction always keeps one line.
  const SCOREBOARD_LAYOUTS = SCORE_ONE_CARD;
  let scoreboardFit = null;
  function setScoreboard(layout, symbol) {
    // Unchanged values are left alone: each write restyles the whole table.
    const root = document.documentElement;
    if (root.style.getPropertyValue('--score-symbol') !== `${symbol}px`) root.style.setProperty('--score-symbol', `${symbol}px`);
    if (root.dataset.scoreboard !== layout) root.dataset.scoreboard = layout;
    if (layout !== scoreboardLayout) { scoreboardLayout = layout; renderScoreboard(); }
  }
  // Off the landscape table the board does not make room for the scoreboard: on a portrait table it
  // lies in the room above the board, its layout the first that keeps clear of every hex and the map
  // tools; a phone's Table drawer sizes the same card itself (styles.css).
  function fitScoreboardOffTable() {
    if (typeof document === 'undefined' || $('.board-stage.map-zoomed')) return;
    const hex = tableRect($('#galaxy-board .hex'));
    if (!hex?.height) return;
    const symbol = Math.ceil(hex.height / (Number(document.documentElement.style.getPropertyValue('--table-zoom')) || 1));
    if (!tableLayout()) { setScoreboard('side', symbol); return; }
    const hexes = [...document.querySelectorAll('#galaxy-board .hex')].map(tableRect);
    const tools = [...document.querySelectorAll('.map-tools > :not([hidden])')].map(tableRect).filter(r => r.width);
    const meets = (a, z) => a.left < z.right + 6 && a.right > z.left - 6 && a.top < z.bottom + 6 && a.bottom > z.top - 6;
    for (const layout of SCOREBOARD_LAYOUTS) {
      setScoreboard(layout, symbol);
      const cards = [...document.querySelectorAll('#prestige-track :is(.prestige-race, .standings-stats)')].map(tableRect).filter(r => r.width);
      if (!cards.some(card => card.right > window.innerWidth || hexes.some(h => meets(card, h)) || tools.some(t => meets(card, t)))) {
        // In portrait the standings extend past their panel. Keep notices such as
        // the current Move count below the actual last row of player buttons.
        setRootPlace('--portrait-notice-top', `${Math.ceil(Math.max(0, ...cards.map(card => card.bottom))) + 6}px`);
        return;
      }
    }
  }
  function fitMap() {
    if (typeof document === 'undefined' || !document.documentElement?.style) return;
    const root = document.documentElement, region = $('.board-map-region'), board = $('#galaxy-board');
    if (tableLayout() && document.hidden) return;
    alignSupplyHandles();
    const landscape = mapFitsTable();
    if (!landscape || !region?.getBoundingClientRect || !board) { ['--map-w', '--map-top'].forEach(name => root.style.removeProperty(name)); measureCardHex(); placeMapStart(); alignSupplyHandles(); fitScoreboardOffTable(); return; }
    // The market's and the relics' cards lie over the map: it keeps the place it has (see
    // showMarket), fitted once at the table's current size.
    const sheet = root.classList.contains('market-drawer') && MARKET_SHEETS.some(view => root.classList.contains(`market-${view}`));
    const fitKey = r => `${Math.round(r.width)}x${Math.round(r.height)}`;
    if (sheet && mapFitFor === fitKey(tableRect(region))) return;
    const zoom = Number(root.style.getPropertyValue('--table-zoom')) || 1;
    const box = tableRect(region), b = tableRect(board);
    if (!b.width || !box.width || (tableLayout() && (!b.height || !box.height))) return;
    const hexes = [...board.querySelectorAll('.hex')].map(hex => { const r = tableRect(hex); return [(r.left - b.left) / b.width, (r.top - b.top) / b.width, (r.right - b.left) / b.width, (r.bottom - b.top) / b.width]; });
    // The outermost hexes are the ones that meet a panel, so they are tried first: most sizes fail
    // on the first few hexes instead of after hundreds.
    hexes.sort((a, z) => Math.hypot(z[0] + z[2] - 1, (z[1] + z[3]) / 2 - b.height / b.width / 2) - Math.hypot(a[0] + a[2] - 1, (a[1] + a[3]) / 2 - b.height / b.width / 2));
    const ratio = b.height / b.width, gap = 6 * zoom;
    const hexH = Math.max(...hexes.map(([, top, , bottom]) => bottom - top));
    const rect = (element, [l, t, r, bottom] = [0, 0, 0, 0]) => { const e = tableRect(element); return e && e.width ? [e.left - l * zoom, e.top - t * zoom, e.right + r * zoom, e.bottom + bottom * zoom] : null; };
    // The scoreboard is sized to lie clear of the map (below), so the map is fitted without it.
    const scoreBlocks = () => [...document.querySelectorAll('#prestige-track :is(.prestige-race, .standings-stats)')].map(e => rect(e));
    // An open comms log lies over the map on purpose; the map keeps clear of the closed card.
    const log = () => { if (document.body.classList.contains('comms-tab-ready')) return null; if (!$('.log-panel.open')) fitMapLog = rect($('.log-panel')); return fitMapLog; };
    // The bottom band's pieces too: the map reaches down between your hand, piles, buttons and mat.
    const fixedBlocks = () => [log(), rect($('.phase-stepper')), rect($('.map-tools')), rect($('#map-legend-corner')), sheet ? null : rect($('#market-handles')),
      ...[...document.querySelectorAll('.pile-stats > button[id], .table-menu-button')].map(e => rect(e))].filter(Boolean);
    const handBlocks = () => [...document.querySelectorAll('#hand-row, #resource-grid, #hand-panel .hand-tools > :not([hidden])')].map(e => rect(e)).filter(Boolean);
    let fixed = fixedBlocks();
    const clear = (blocks, width, top, left) => hexes.every(([l, t, r, bottom]) => blocks.every(([bl, bt, br, bb]) => left + r * width <= bl - gap || left + l * width >= br + gap || top + bottom * width <= bt - gap || top + t * width >= bb + gap));
    // The board is centred and symmetric in the middle of the screen (#220), and
    // grows until either side meets a panel. With the market drawer (see showMarket) its centre is
    // the window's.
    // The drawer never takes a column, so the board never lies against one. A map shorter than its
    // space may also slide up or down (centred first) so its empty corners take the panels above
    // and below.
    const drawer = root.classList.contains('market-drawer');
    const fits = (blocks, width) => {
      const slack = box.height - width * ratio, tops = [slack / 2, ...Array.from({ length: 33 }, (_, i) => slack * i / 32)];
      const left = drawer ? (root.clientWidth - width) / 2 : box.left + (box.width - width) / 2;
      const dy = tops.find(dy => clear(blocks, width, box.top + dy, left));
      return dy === undefined ? undefined : { dy, dx: left - box.left };
    };
    // Hexes are discrete, so a corner piece can clear a larger map and touch a smaller one: scan
    // down from the largest size in 1% steps and take the first that fits.
    const high = Math.min(box.width, box.height / ratio);
    const widest = (blocks, cap = high) => Array.from({ length: 61 }, (_, step) => high * (1 - step / 100)).find(w => w <= cap + 0.5 && fits(blocks, w) !== undefined);
    // The resource card's symbols take the hex of the map fitted around every piece but the card and
    // those its size places (the hand and the turn's buttons): that map is at least as large as the
    // final one, and the card's own size never feeds back into it (sizeResourceCard).
    if ($('#resource-grid.resource-card')) {
      const open = widest(fixed);
      if (open) sizeResourceCard(hexH * open / zoom);
      stackLeft();
      alignSupplyHandles();
    }
    // A new card size can move the card and the map tools (styles.css): measure them again.
    fixed = fixedBlocks();
    let blocks = [...fixed, ...handBlocks()];
    // The scoreboard's symbols take the hex of the map fitted around every other piece (its height
    // moves the comms card and the map key down the column, so that map is fitted again, a few
    // passes, until it settles). The first layout that leaves the map the size and place it has
    // with no scoreboard at all wins; a window where none does takes the layout that leaves the
    // largest map, whose hex is then no larger than the symbols. One search per window and region
    // size.
    let last = null;
    const tryLayout = (layout, width) => {
      last = { layout, width };
      setScoreboard(layout, Math.ceil(hexH * width / zoom));
      root.classList.remove('left-tight', 'left-tighter');
      stackLeft();
      blocks = [...fixedBlocks(), ...handBlocks()];
      // No map is wider than the one with no scoreboard at all, so the scans start there.
      const cap = reference?.width || high, all = [...blocks, ...scoreBlocks().filter(Boolean)], free = widest(blocks, cap) || 0, fitted = widest(all, cap) || 0;
      const kept = Boolean(reference) && fitted >= reference.width - 0.5 && Math.abs(fits(all, fitted).dy - reference.dy) < 0.5;
      // A map wider than the try would have a hex larger than the symbols: that try does not hold.
      return { free, fitted: fitted <= width + 0.5 ? fitted : 0, kept: kept && fitted <= width + 0.5 };
    };
    let reference = null;
    const key = [fitKey(box), zoom, state.players.length, sheet].join();
    // A later fit in the same window keeps the layout found (the column was stacked around it).
    // While the table or its fonts are still loading, the panels have no settled size: the
    // scoreboard takes the current map's hex and waits for the search until they do.
    if (scoreboardFit?.key === key) setScoreboard(scoreboardFit.layout, Math.ceil(hexH * scoreboardFit.width / zoom));
    else if (root.classList.contains('table-loading-on') || document.fonts?.status === 'loading') setScoreboard(scoreboardLayout, Math.ceil(hexH * (widest(blocks) || high) / zoom));
    else {
      scoreboardFit = null;
      root.dataset.scoreboard = 'none';
      root.classList.remove('left-tight', 'left-tighter');
      stackLeft();
      blocks = [...fixedBlocks(), ...handBlocks()];
      const bare = widest(blocks);
      reference = bare ? { width: bare, dy: fits(blocks, bare).dy } : null;
      // 'side' is one card whose left edge is the column's, like the others (see styles.css).
      for (const layout of SCOREBOARD_LAYOUTS) {
        let width = bare || high, tried = tryLayout(layout, width);
        for (let pass = 0; pass < 3 && tried.free && Math.abs(tried.free - width) >= 1; pass++) { width = Math.max(width, tried.free); tried = tryLayout(layout, width); }
        // Notes and the market's cards share the top edge: the wide card leaves them the middle of the
        // window (at least 150px each side of it, guide.js noteHome), or the narrow one is used.
        if (layout === 'side' && Math.max(...scoreBlocks().filter(Boolean).map(b => b[2])) > root.clientWidth / 2 - 160) continue;
        if (tried.fitted > (scoreboardFit?.fitted || 0) + 0.5 || (tried.kept && !scoreboardFit?.kept)) scoreboardFit = { key, layout, width, fitted: tried.fitted, kept: tried.kept };
        if (tried.kept) break;
      }
      const chosen = { layout: scoreboardFit?.layout || SCOREBOARD_LAYOUTS.at(-1), width: scoreboardFit?.width || bare || high };
      if (last?.layout !== chosen.layout || last?.width !== chosen.width) tryLayout(chosen.layout, chosen.width);
    }
    blocks = [...blocks, ...scoreBlocks().filter(Boolean)];
    const fullWidth = widest(blocks);
    if (!fullWidth) { ['--map-w', '--map-top', '--map-left'].forEach(name => root.style.removeProperty(name)); return; }
    const scale = Number(getComputedStyle(document.body).getPropertyValue('--map-fit-scale')) || 1;
    let width = fullWidth * scale;
    let place = fits(blocks, width);
    if (!place) {
      width = widest(blocks, width) || fullWidth;
      place = fits(blocks, width);
    }
    // Leave a hex's height above the map where a lower placement clears the controls.
    const firstHexTop = Math.min(...hexes.map(([, top]) => top));
    const preferred = Math.min(box.height - width * ratio, (hexH - firstHexTop) * width - box.top);
    if (preferred > place.dy) {
      const lower = Array.from({ length: 16 }, (_, step) => preferred - (preferred - place.dy) * step / 16)
        .find(dy => clear(blocks, width, box.top + dy, box.left + place.dx));
      place.dy = lower ?? place.dy;
    }
    setRootPlace('--map-w', `${Math.floor(width / zoom)}px`);
    setRootPlace('--map-top', `${Math.floor(place.dy / zoom)}px`);
    if (drawer) setRootPlace('--map-left', `${Math.floor(place.dx / zoom)}px`); else root.style.removeProperty('--map-left');
    fitMapFrom = b.width;
    mapFitFor = fitKey(box);
  }

  // On the table the supply is six rows of three cards, all one size: the relics, the market's
  // expensive, medium and cheap rows, then the Upgrades (Move II, Construct II, Add capacity /
  // Move III, Construct III, Trash), filling the supply column's height. A card is at least
  // CARD_MIN_W wide, so names and effects wrap between words, and has about CARD_TEXT_AREA square
  // units to show its name, cost and effect whole, so the shorter a card, the wider it is; cards
  // keep real card proportions (63:88) where that already leaves them that room (tall windows).
  // The column's width follows from the card size.
  // On a wide table the map is as tall as the window allows and the width left over would be bare
  // felt between the left-hand panels and the map: balanceSupply hands it to the supply instead
  // (wider cards, more of their pictures), up to cards 1.5 times as wide as tall, and the map,
  // which lies against the supply, moves left into the space.
  let supplyExtra = 0, supplyRoom = 0;
  function balanceSupply() {
    if (typeof window === 'undefined' || !document.documentElement?.style || !tableLayout() || !window.matchMedia?.('(orientation: landscape)').matches || $('.board-stage.map-zoomed')) return;
    if (document.documentElement.classList.contains('market-drawer')) return;
    const board = tableRect($('#galaxy-board'));
    if (!board?.width) return;
    const zoom = Number(document.documentElement.style.getPropertyValue('--table-zoom')) || 1;
    const right = Math.max(0, ...['#prestige-track', '.phase-stepper', '.log-panel:not(.open)', '#map-legend-corner'].map(sel => tableRect($(sel))).filter(r => r?.width).map(r => r.right));
    const slack = (board.left - right) / zoom - 16;
    const next = Math.max(0, Math.min(supplyRoom, supplyExtra + Math.floor(slack / 3)));
    if (Math.abs(next - supplyExtra) < 3) return;
    supplyExtra = next;
    fitMarket(); stackLeft(); fitMap();
  }
  const CARD_GAP = 6, SUPPLY_ROWS = 6, CARD_MIN_W = 150, CARD_TEXT_AREA = 170 * 127;
  function fitMarket() {
    if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') return;
    const root = typeof document !== 'undefined' ? document.documentElement : null, shell = $('.app-shell');
    const landscape = tableLayout() && window.matchMedia?.('(orientation: landscape)').matches;
    if (!root?.style || !shell?.getBoundingClientRect || !landscape) { ['--card-h', '--card-w', '--supply-w'].forEach(name => root?.style?.removeProperty?.(name)); fitMarketRows(); return; }
    $('#market-row')?.style?.removeProperty?.('--mrow-h');
    const zoom = Number(root.style.getPropertyValue('--table-zoom')) || 1, box = tableRect(shell);
    const front = parseFloat(getComputedStyle(shell).getPropertyValue('--band-h')) || 178;
    const pad = parseFloat(getComputedStyle(shell).paddingTop) || 8;
    const height = box.height / zoom - 2 * pad - front - 12;
    if (height < 200) return;
    const cardH = Math.floor((height - (SUPPLY_ROWS - 1) * CARD_GAP) / SUPPLY_ROWS), baseW = Math.max(Math.floor(cardH * 63 / 88), CARD_MIN_W, Math.ceil(CARD_TEXT_AREA / cardH));
    supplyRoom = Math.max(0, Math.floor(cardH * 1.5) - baseW);
    // The market drawer (see showMarket): the supply has no column; its cards lie on a sheet over the map.
    const drawer = root.classList.contains('market-drawer'), sheet = drawer && MARKET_SHEETS.some(view => root.classList.contains(`market-${view}`));
    if (!drawer) supplyExtra = Math.min(supplyExtra, supplyRoom); else supplyExtra = 0;
    const cardW = baseW + supplyExtra;
    root.style.setProperty('--card-h', `${cardH}px`);
    root.style.setProperty('--card-w', `${cardW}px`);
    root.style.setProperty('--supply-w', drawer ? '0px' : `${cardW * 3 + CARD_GAP * 2}px`);
    if (sheet) fitMarketSheet(box.width / zoom, height + front);
  }
  // The whole-card sheet: the market's three rows of three cards in real card proportions (63:88)
  // as tall as the column allows, the Upgrades in two columns beside them; on a narrower table the
  // cards shrink so the sheet leaves the left-hand column and a strip of the map uncovered.
  // The sheet is just as wide as its cards (--sheet-w), at the table's right edge, so the cards
  // use all of it. Notes can use the clear strip beside the lower left column.
  // The sheet's label column includes the gap between each label and its cards.
  const SHEET_PAD = 12, SHEET_SPLIT = 18, SHEET_GAP = 8, SHEET_TIER = 160;
  function fitMarketSheet(tableW, height) {
    const root = document.documentElement, shell = $('.app-shell'), style = getComputedStyle(shell);
    const left = parseFloat(style.getPropertyValue('--left-w')) || 250, side = parseFloat(style.paddingRight) || 16, gapX = parseFloat(style.columnGap) || 14;
    const zoom = Number(root.style.getPropertyValue('--table-zoom')) || 1;
    // Leave a band for the tutorial's top-center dialogue when the card banks are open.
    const dialogueBand = parseFloat(style.getPropertyValue('--tutorial-supply-band')) || 0;
    const dialogueOffset = Math.ceil(dialogueBand / zoom);
    setRootPlace('--tutorial-supply-offset', `${dialogueOffset}px`);
    // The sheet's room starts right of the left-hand panels (the map key and comms card are wider
    // than their column); inset is that distance into the map's column.
    const start = tableRect(shell).left + (side + left + gapX) * zoom;
    const reach = Math.max(0, ...['#prestige-track', '.phase-stepper', '.log-panel:not(.open)', '#map-legend-corner'].map(sel => tableRect($(sel))).filter(r => r?.width).map(r => r.right));
    const inset = Math.max(0, Math.ceil((reach - start) / zoom) + 10);
    // Your resources stay at the table's right (styles.css): the sheet ends left of them.
    const card = resourceColumn(), reserve = card ? Math.max(0, Math.ceil((tableRect(shell).right - card.left) / zoom) - side + gapX) : 0;
    root.style.setProperty('--sheet-right', `${reserve}px`);
    const room = tableW - 2 * side - left - gapX - inset - reserve, frame = 2 * SHEET_PAD + SHEET_SPLIT + 3 * SHEET_GAP + SHEET_TIER;
    let cardH = Math.floor((height - dialogueOffset - 2 * SHEET_PAD - 2 * SHEET_GAP) / 3), cardW = Math.floor(cardH * 63 / 88);
    const fitW = Math.min(cardW, Math.floor((room - frame) / 5));
    if (fitW < cardW) { cardW = fitW; cardH = Math.floor(cardW * 88 / 63); }
    const strip = (room - 5 * cardW - frame) * zoom;
    root.style.setProperty('--sheet-note-w', `${Math.max(174, Math.min(320, Math.floor(strip - 24)))}px`);
    root.style.setProperty('--card-h', `${cardH}px`);
    root.style.setProperty('--card-w', `${cardW}px`);
    root.style.setProperty('--card-gap', `${SHEET_GAP}px`);
    root.style.setProperty('--sheet-pad', `${SHEET_PAD}px`);
    root.style.setProperty('--tier-w', `${SHEET_TIER}px`);
    root.style.setProperty('--sheet-split', `${SHEET_SPLIT}px`);
    root.style.setProperty('--sheet-w', `${5 * cardW + 3 * SHEET_GAP + SHEET_SPLIT + 2 * SHEET_PAD + SHEET_TIER}px`);
  }
  // On a portrait table the market's three cost rows share the market panel's height (each row's
  // own height follows its cards, so the space is measured down to the panel's bottom).
  function fitMarketRows() {
    const row = $('#market-row'), root = document.documentElement;
    if (!row?.getBoundingClientRect || !tableLayout()) { row?.style?.removeProperty?.('--mrow-h'); return; }
    const zoom = Number(root.style.getPropertyValue('--table-zoom')) || 1, box = tableRect(row);
    // The market drawer's band lies above the Upgrades (market-drawer.css).
    const upgrades = tableRect($('#upgrade-group'));
    root.style.setProperty('--upgrade-h', `${Math.ceil((upgrades?.height || 0) / zoom)}px`);
    const panel = tableRect(row.closest('#market-panel')) || box;
    const height = (panel.bottom - box.top) / zoom - 2, gap = 5;
    if (height < 60) return;
    row.style.setProperty('--mrow-h', `${Math.floor((height - 2 * gap) / 3)}px`);
  }
  // The map key's place follows the stack and can land a frame after a fit, so fit the map once
  // more on the next frame (one pending pass at a time).
  let settleFrame = 0;
  function settleFit() {
    if (typeof requestAnimationFrame !== 'function' || typeof document === 'undefined') return;
    cancelAnimationFrame(settleFrame);
    settleFrame = requestAnimationFrame(() => { stackLeft(); fitMap(); positionTurnChoice(); positionConstructAgain(); });
  }
  // A place on the root is inherited by the whole table, so an unchanged one is not written again.
  const setRootPlace = (name, value) => { const root = document.documentElement; if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value); };
  function stackLeft(depth = 0) {
    if (typeof window === 'undefined' || typeof getComputedStyle !== 'function' || !document.documentElement?.style) return;
    const landscape = tableLayout() && window.matchMedia?.('(orientation: landscape)').matches;
    const zoom = Number(document.documentElement?.style?.getPropertyValue('--table-zoom')) || 1;
    const board = $('#prestige-track');
    if (board?.style && board.getBoundingClientRect && board.matches) {
      if (landscape) board.style.setProperty('--stack-top', '0px'); else board.style.removeProperty('--stack-top');
    }
    const root = document.documentElement, legend = $('#map-legend-corner'), last = board;
    legend?.setAttribute('aria-hidden', String(!landscape));
    // The scoreboard's counts may lie at the foot of the column, just above your piles and hand
    // (fitMap); the map key then takes the free height above them.
    const piles = Math.min(...[...document.querySelectorAll('#hand-row, .pile-stats > button[id]')].map(tableRect).filter(r => r.height).map(r => r.top));
    const scores = $('#prestige-track'), counts = scores?.querySelector?.('.standings-stats'), atFoot = landscape && Boolean(root.dataset.scoreboard?.startsWith('corner'));
    if (atFoot && counts && Number.isFinite(piles)) {
      const box = tableRect(scores), h = tableRect(counts).height;
      scores.style.setProperty('--score-corner-top', `${Math.floor((piles - 8 * zoom - h - box.top) / zoom)}px`);
    } else scores?.style?.removeProperty?.('--score-corner-top');
    // The round tracker follows the standings, with the build legend beneath it.
    const phase = $('.phase-stepper');
    const end = tableRect(last), track = tableRect($('#prestige-track')), keyBox = tableRect(legend);
    const corner = atFoot ? tableRect(counts) : null;
    const floor = corner?.height ? Math.min(piles, corner.top) : piles;
    // When the stack and the map key cannot both fit above your piles and hand, tighten the column
    // and stack again. At most two steps, whatever the class list reports.
    // This is decided before the places below are written: each write restyles the whole table.
    const step = ['left-tight', 'left-tighter'].find(name => !root.classList.contains(name));
    const stackEnd = tableRect(last), keyNow = tableRect(legend);
    if (depth < 2 && landscape && step && stackEnd?.height && keyNow?.height && Number.isFinite(floor)
      && stackEnd.bottom + 16 * zoom + keyNow.height + (tableRect(phase).height || 0) > floor - 4 * zoom) { root.classList.add(step); stackLeft(depth + 1); return; }
    if (landscape && end?.height && track?.height && Number.isFinite(floor)) {
      const areaTop = track.top - 4 * zoom, top = end.bottom + 8 * zoom;
      phase?.style.setProperty('--round-panel-width', `${(keyBox?.width || track.width) / zoom}px`);
      phase?.style.setProperty('--stack-top', `${Math.round((top - areaTop) / zoom)}px`);
      const phaseHeight = tableRect(phase).height || 0;
      setRootPlace('--legend-top', `${Math.round((top + phaseHeight + 8 * zoom - areaTop) / zoom)}px`);
    } else {
      root.style.removeProperty('--legend-top');
      phase?.style.removeProperty('--stack-top');
      phase?.style.removeProperty('--round-panel-width');
    }
    // Notices lie over the top of the map key (reference text the map keeps clear of), at the
    // table's scale so they never run past it.
    const key = landscape ? tableRect(legend) : null;
    if (key?.height) setRootPlace('--notice-top', `${Math.round(key.top)}px`);
    else root.style.removeProperty('--notice-top');
    root.style.removeProperty('--trade-top');
  }

  // On a desktop window the market and relics lie on the table together.
  const tableLayout = () => typeof window !== 'undefined' && !!window.matchMedia?.('(min-width: 600px) and (min-height: 600px)').matches;
  function switchTab(name) {
    // The hand is always on the board and Trade is a dialog, so their old tabs show the market.
    if (name==='hand' || name==='trade' || name==='fleet') name='market';
    $$('.console-tab[data-tab]').forEach(tab=>{const active=tab.dataset.tab===name;tab.classList.toggle('active',active);tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;});
    $$('.tab-panel').forEach(panel=>{const active=panel.dataset.panel===name;panel.classList.toggle('active',active);panel.hidden=!active;});
    if(typeof document!=='undefined'&&document.body?.dataset)pressDrawers();
  }

  function positionSectorScan() {
    const panel=$('#sector-popover');
    if (!panel?.matches(':popover-open') || !state.selected) return;
    const hex=$(`.hex[data-coord="${state.selected}"]`);
    if (!hex) return;
    // The guide's bubble: beside the hex with its arrow aimed at it, never over it. It also stays
    // clear of a Move's reachable hexes (#movement keeps them clickable), the raised hand cards
    // this hex lights up, the turn’s main button, a guide note and a notice (toast).
    const choices=panel.querySelector?.('.commission-group');
    if (choices && holdShipChoices(panel, hex, choices)) return;
    const room=choices && shipThenStop() ? choices.querySelector('.button').offsetHeight+6 : 0;
    globalThis.galacticReachGuide?.anchorBubble?.(panel, hex, $$('#hand-row > .game-card.cf-plays-here, #board-primary:not([hidden]), #gr-coach:not([hidden]), .toast'), {room});
    heldChoices=room ? {coord:state.selected, view:`${innerWidth},${innerHeight}`, left:choices.getBoundingClientRect().left, top:choices.getBoundingClientRect().top} : null;
  }
  // Rules #construct-two-builds: between the two builds the ship choices stay where they were, and
  // Stop appears below them, in room kept for it when the window was first placed.
  let heldChoices = null;
  function shipThenStop() {
    if (state.pendingConstruct) return false;
    const card=directConstructCard(state.selected) || state.actionMode==='construct' && state.players[ME].hand.find(c=>c.id===state.actionCardId);
    return !!card && offersSecondBuild(card);
  }
  function holdShipChoices(panel, hex, choices) {
    if (state.pendingConstruct?.playerId!==ME || heldChoices?.coord!==state.selected || heldChoices.view!==`${innerWidth},${innerHeight}`) return false;
    const now=choices.getBoundingClientRect(), box=panel.getBoundingClientRect(), at=hex.getBoundingClientRect();
    const left=Math.max(10,Math.min(innerWidth-10-box.width,box.left+heldChoices.left-now.left)), top=box.top+heldChoices.top-now.top;
    panel.style.left=`${Math.round(left)}px`; panel.style.top=`${Math.round(top)}px`;
    const across=['top','bottom'].includes(panel.dataset.side), size=across?box.width:box.height;
    const aim=across?(at.left+at.right)/2-left:(at.top+at.bottom)/2-top;
    panel.querySelector('.gr-coach-arrow')?.style.setProperty('--along',`${Math.round(Math.max(14,Math.min(size-14,aim)))}px`);
    return true;
  }
  // The map refits just after a render and may move the hex: follow it for a few frames.
  // Weighing every place it could take is slow on a full table, so it is placed again only in a
  // frame where something it is laid against has moved, appeared or gone.
  let scanSettling = 0, scanSettledAt = '';
  function scanLayoutKey() {
    const panel = $('#sector-popover');
    if (!panel?.matches(':popover-open') || !state.selected) return '';
    const around = $$(`.hex[data-coord="${state.selected}"], #galaxy-board, #hand-row, #hand-row > .game-card, .pile-stats > button, #board-primary:not([hidden]), #gr-coach:not([hidden]), .toast, #resource-grid, #open-trade, #prestige-track, #map-legend-corner, .market-sheet`)
      .map(element => { const r = element.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(); });
    return [state.selected, innerWidth, innerHeight, panel.offsetWidth, panel.offsetHeight, $$('.hex.target, .hex.cf-drop-target').length,
      $$('#hand-row > .game-card.cf-plays-here').map(card => card.dataset.cardId).join(), ...around].join('|');
  }
  function settleSectorScan() {
    const already = scanSettling > 0;
    scanSettling = 20;
    scanSettledAt = '';
    if (already || typeof requestAnimationFrame !== 'function') return;
    const step = () => {
      const key = scanLayoutKey();
      if (!key || key !== scanSettledAt) { scanSettledAt = key; positionSectorScan(); }
      if (--scanSettling > 0) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function scanCanCancelOrder() {
    return !replayMode &&
      state.phase==='operations' && state.activePlayer===ME && state.turnStage==='action' &&
      Boolean(state.actionCardId && state.actionMode) &&
      !state.pendingCombat && !state.pendingMove && !state.pendingConstruct && !state.pendingTerraform && !state.pendingColonyBuild;
  }

  function dismissSectorScan() {
    const scan = $('#sector-popover');
    if (scan.matches(':popover-open')) scan.hidePopover();
    const excavation = state.actionMode === 'excavate';
    clearAction();
    if (excavation) switchTab('hand');
    render();
    saveGame();
  }

  function showSectorScan(keyboard=false) {
    const panel=$('#sector-popover');
    // A move that started a battle opens the battle window: the scan must not reopen over it.
    if (document.querySelector('dialog[open]:modal')) return;
    if (!panel.matches(':popover-open')) panel.showPopover();
    renderConstructAgain();
    syncPlaysHere();
    positionSectorScan(); settleSectorScan();
    if (keyboard) $('#close-sector-scan').focus();
  }

  function wireUi() {
    document.addEventListener('click', event => {
      if (event.isTrusted) document.body?.classList?.remove('turn-sun-pulse');
    }, { capture: true });
    $('#development-tools').hidden=!developmentMode;
    // Drag a hand card onto the map: the same context orders the Sector Scan offers.
    cardFeel?.attach?.({
      tableRect,
      dropTargets(cardId) {
        if (replayMode) return [];
        return $$('.hex').flatMap(hex => {
          const orders = availableContextOrders(hex.dataset.coord, cardId);
          return orders.length ? [{ coord: hex.dataset.coord, type: orders[0].type, label: orders[0].label }] : [];
        });
      },
      // The hand card whose chosen order waits for its first hex (Use order clicked, nothing chosen
      // on the map yet): the card feel aims it exactly as a drag would.
      aimCard() {
        if (replayMode || !['move','construct','colonize','improve','terraform'].includes(state.actionMode) || state.moveSource || state.pendingMove || state.pendingConstruct || state.pendingTerraform) return null;
        return state.actionCardId || null;
      },
      playAt(cardId, coord) {
        const order = availableContextOrders(coord, cardId)[0];
        if (!order || !startContextOrder(cardId, coord, order.group)) return false;
        // A dropped Move shows its units in the Sector Scan too, as choosing the hex after Use order does.
        if (['construct','colonize','move','terraform'].includes(order.type)) showSectorScan(false);
        return true;
      },
    });
    $('#reveal-entire-map').addEventListener('change',event=>{
      if (!developmentMode) return;
      revealEntireMap=event.target.checked;
      render();
    });
    for (const side of ['give','get']) {
      $(`#bank-${side}-options`).innerHTML = RESOURCES.map(resource => `<button class="bank-resource-button" id="bank-${side}-${resource}" type="button" style="--resource:var(--${resource})" aria-label="${side==='give'?'Give 4':'Receive 1'} ${RESOURCE_NAMES[resource]}" aria-pressed="false">${resourceDot(resource)}<span>${RESOURCE_NAMES[resource]}</span></button>`).join('');
      for (const resource of RESOURCES) $(`#bank-${side}-${resource}`).addEventListener('click',()=>{
        bankSelection[side] = resource;
        renderResourceTools();
      });
    }
    setupMatTrades();
    setupPhoneCardSheet();
    loadCardArtFocus();
    setupLogCard();
    setupTradeDrawer();
    setupMarketDrawer();
    $('#bank-trade-form').addEventListener('submit',event => {
      event.preventDefault();
      bankTrade(ME,bankSelection.give,bankSelection.get);
    });
    // The map refits after this listener runs: follow it, so the scan stays off a Move's hexes.
    window.addEventListener('resize',()=>{positionSectorScan();settleSectorScan();});
    $('#close-sector-scan').addEventListener('click',event=>{if(scanCanCancelOrder()){event.preventDefault();dismissSectorScan();}});
    document.addEventListener('keydown',event=>{
      if (event.key==='Escape' && $('#sector-popover').matches(':popover-open') && scanCanCancelOrder()) {
        event.preventDefault();
        dismissSectorScan();
      } else if (event.key==='Escape' && $('#construct-again').matches(':popover-open')) {
        event.preventDefault();
        answerConstructAgain();
      }
    });
    // Light-dismiss and programmatic closes just lower the cards the scan raised.
    $('#sector-popover').addEventListener('toggle',()=>{ pointedOrderCard=null; syncPlaysHere(); });
    fitTable();
    window.addEventListener('resize',fitTable);
    window.addEventListener('resize',()=>{
      if(state.pendingRelic||storageAllocationDraft?.redistribute||relicCardMode(relicChoiceCard))renderRelicChoice();
      if(state.pendingCombat)renderCombat();
    });
    window.addEventListener('resize',fitMarket);
    // A resized window starts the column untightened, so a window that grows gets it back.
    window.addEventListener('resize',() => { document.documentElement.classList.remove('left-tight', 'left-tighter'); stackLeft(); });
    window.addEventListener('resize',() => fitMap());
    // A resized window balances the supply afresh, from its narrowest cards.
    window.addEventListener('resize',() => { supplyExtra = 0; fitMarket(); stackLeft(); fitMap(); balanceSupply(); settleFit(); });
    // Late layout re-fits the market and map on the next frame. A fit can change
    // an observed panel; never write layout inside ResizeObserver delivery.
    if (typeof ResizeObserver === 'function') {
      let refitFrame = 0;
      const queueRefit = () => { if (!refitFrame) refitFrame = requestAnimationFrame(() => { refitFrame = 0; fitMarket(); stackLeft(); fitMap(); balanceSupply(); settleFit(); }); };
      const refit = new ResizeObserver(queueRefit);
      ['.app-shell', '#market-panel', '#relics-panel', '.board-map-region'].forEach(sel => { const el = $(sel); if (el) refit.observe(el); });
      // A desktop table already gets its follow-up fit from settleFit. Observing the
      // fitted board as an input as well can keep scheduling its own fit in WebKit.
      const board = $('#galaxy-board');
      if (board) new ResizeObserver(() => { const now = board.getBoundingClientRect().width; if (!tableLayout() && fitMapFrom && Math.abs(now - fitMapFrom) > 0.02 * fitMapFrom) queueRefit(); }).observe(board);
      // Off the landscape table a board of a new size measures its hex again for the resource card.
      let cardHexFrame = 0;
      if (board) new ResizeObserver(() => { cardHexFor = ''; if (!cardHexFrame) cardHexFrame = requestAnimationFrame(() => { cardHexFrame = 0; measureCardHex(); }); }).observe(board);
    }
    let resumeFitFrame = 0;
    const refitOnReturn = () => {
      if (!tableLayout() || document.hidden || resumeFitFrame) return;
      resumeFitFrame = requestAnimationFrame(() => {
        resumeFitFrame = 0;
        if (document.hidden) return;
        fitTable();
        fitMarket(); stackLeft(); fitMap(); settleFit();
      });
    };
    window.addEventListener('focus', refitOnReturn);
    document.addEventListener('visibilitychange', refitOnReturn);
    document.fonts?.ready?.then?.(() => { fitMarket(); stackLeft(); fitMap(); balanceSupply(); settleFit(); });
    document.addEventListener('scroll',event=>{if(!$('#sector-popover').contains(event.target))positionSectorScan();},true);
    // Once the player touches or scrolls the map, placeMapStart leaves it where they put it.
    ['pointerdown', 'wheel'].forEach(type => $('.board-map-region')?.addEventListener(type, () => { mapTouchedIn = `${window.innerWidth}x${window.innerHeight}`; }, { passive: true }));
    $('#open-map-key').addEventListener('click',()=>$('#map-key-dialog').showModal());
    $('#close-map-key').addEventListener('click',()=>$('#map-key-dialog').close());
    $('#map-zoom').addEventListener('click',()=>{
      const stage=$('.board-stage'); const zoomed=stage.classList.toggle('map-zoomed'); fitMap();
      $('#map-zoom').textContent=zoomed?'Fit map':'Zoom map';
      $('#map-zoom').setAttribute('aria-pressed',String(zoomed));
      if (zoomed) {
        const hex=$(`.hex[data-coord="${state.selected||state.clusters[0].center}"]`);
        const region=$('.board-map-region');
        const viewport=region && region.scrollWidth>region.clientWidth ? region : stage;
        const a=viewport.getBoundingClientRect(), b=hex.getBoundingClientRect();
        viewport.scrollLeft+=b.left-a.left-viewport.clientWidth/2; viewport.scrollTop+=b.top-a.top-viewport.clientHeight/2;
      }
    });
    renderSymbolLegend();
    setupPieceInfo();
    setupResourceInfo();
    $('#export-game-report').hidden=replayMode;
    $('#export-game-report').addEventListener('click',()=>downloadGameReport());
    $('#close-prestige').addEventListener('click',()=>$('#prestige-dialog').close());
    $('#undo-turn-button').addEventListener('click',()=>undoLastTurn());
    $('#undo-last-set').addEventListener('click',()=>undoLastTurn());
    $('#parallel-turn-dialog')?.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&event.repeat)event.preventDefault();
    });
    $('#parallel-turn-dialog')?.addEventListener('cancel',event=>{
      event.preventDefault();
      if(state.parallelTurns?.status==='choose')dismissTurnChoice();
    });
    $('#close-turn-choice').addEventListener('click',dismissTurnChoice);
    $('#reopen-turn-choice').addEventListener('click',()=>{dismissedChoiceSet=null;renderParallelChoice();});
    $('#rules-button').addEventListener('click',()=>{
      if(state.parallelTurns) {
        $('#quick-turn-rule').textContent='Choose Action (any number of cards), Move (one card) or End round & buy.';
        $('#quick-round-rule').textContent='Produce, take turns until everyone has bought, then discard and draw five.';
      }
      $('#rules-dialog').showModal();
    });
    $('#close-rules').addEventListener('click',()=>$('#rules-dialog').close());
    $('#message-continue').addEventListener('click',()=>$('#message-dialog').close());
    $('#message-dialog').addEventListener('close',acknowledgeCombatReport);
    $('#report-button').addEventListener('click',showReplayReport);
    $('#game-end-board').addEventListener('click',()=>$('#game-end-dialog').close());
    $('#game-end-export').addEventListener('click',()=>downloadGameReport());
    $('#game-end-new').addEventListener('click',()=>{$('#game-end-dialog').close();$('#new-game-button').click();});
    $('#deck-button').addEventListener('click',()=>{if(!replayMode){renderDeck();$('#deck-dialog').showModal();}});
    $('#close-deck').addEventListener('click',()=>$('#deck-dialog').close());
    $('#discard-button').addEventListener('click',()=>$('#discard-dialog').showModal());
    $('#close-discard').addEventListener('click',()=>$('#discard-dialog').close());
    $('#in-play-button').addEventListener('click',()=>$('#in-play-dialog').showModal());
    $('#military-button').addEventListener('click',()=>{renderMilitaryPile();$('#military-dialog').showModal();});
    $('#close-military').addEventListener('click',()=>$('#military-dialog').close());
    $('#storage-pile').addEventListener('click',()=>toast($('#storage-pile').title));
    $('#close-in-play').addEventListener('click',()=>$('#in-play-dialog').close());
    $('#new-game-button').addEventListener('click',()=>{
      if (options.newTable) { options.newTable(); return; }
      const select=$('#new-game-target');
      select.innerHTML=VICTORY_TARGET_CHOICES.map(n=>`<option value="${n}" ${n===victoryTarget()?'selected':''}>${n} Prestige${n===DEFAULT_VICTORY_TARGET?' (default)':''}</option>`).join('');
      // Rules #solo-seating: deal physical homes and preview the rival sharing your half.
      newGameLineup=validLineup(options.lineup) ? [...options.lineup] : rollLineup();
      newGameHomeOrder=validHomeOrder(options.homeOrder) ? [...options.homeOrder] : TUTORIAL ? [...DEFAULT_HOME_ORDER] : rollHomeOrder();
      $('#new-game-rivals').hidden=false;
      $('#new-game-legacy-rivals').hidden=true;
      $('#new-game-portal-option').hidden=false;
      $('#new-game-portal').checked=Object.keys(state.portalLinks||{}).length>0;
      $('#new-game-engine-option').hidden=false;
      $('#new-game-engine').checked=!!state.dormantEngine;
      DEFAULT_LINEUP.forEach(faction=>{
        const select=$(`#new-game-rival-${faction}`);
        const current=state.players.find(p=>p.id!==ME&&p.color===PLAYER_COLORS[faction])?.strategy;
        const {name:profile,level}=[current,configuredBotProfiles()[faction-1],DEFAULT_BOT_PROFILES[faction-1]].map(splitStrategy).find(({name})=>Object.hasOwn(STRATEGY_NAMES,name));
        select.innerHTML=Object.entries(STRATEGY_NAMES).map(([value,label])=>`<option value="${value}"${value===profile?' selected':''}>${label}</option>`).join('');
        select.value=profile;
        $(`#new-game-about-${faction}`).textContent=STRATEGY_DESCRIPTIONS[profile];
        const levels=$(`#new-game-level-${faction}`);
        levels.dataset.level=level;
        levels.innerHTML=Object.entries(BOT_LEVELS).map(([value,label])=>`<label><input type="radio" name="new-game-level-${faction}" value="${value}"${value===level?' checked':''}><span>${label}</span></label>`).join('');
      });
      const {neighbor}=lineupText(newGameLineup,newGameHomeOrder,selectedRivalProfiles());
      $('#new-game-neighbor').innerHTML=`<strong>Your neighbor: ${esc(neighbor)}.</strong>`;
      $('#new-game-dialog').showModal();
    });
    const selectedRivalProfiles=()=>DEFAULT_LINEUP.map(faction=>leveledStrategy($(`#new-game-rival-${faction}`).value,$(`#new-game-level-${faction}`).dataset.level));
    const previewRivals=()=>{
      const {neighbor}=lineupText(newGameLineup,newGameHomeOrder,selectedRivalProfiles());
      $('#new-game-neighbor').textContent=`Your neighbor: ${neighbor}.`;
    };
    DEFAULT_LINEUP.forEach(faction=>{
      const select=$(`#new-game-rival-${faction}`),levels=$(`#new-game-level-${faction}`);
      select.addEventListener('change',()=>{$(`#new-game-about-${faction}`).textContent=STRATEGY_DESCRIPTIONS[select.value]||'';previewRivals();});
      levels.addEventListener('change',event=>{levels.dataset.level=event.target.value;previewRivals();});
    });
    $('#new-game-dialog').addEventListener('close',()=>{
      if ($('#new-game-dialog').returnValue!=='start') return;
      const botProfiles=selectedRivalProfiles();
      if(!validBotProfiles(botProfiles))return;
      newGameSettings={victoryTarget:Number($('#new-game-target').value),lineup:newGameLineup,homeOrder:newGameHomeOrder,botProfiles,cornerPortal:$('#new-game-portal').checked,dormantEngine:$('#new-game-engine').checked};
      if(network?.newGame){network.newGame();return;}
      if(options.parallelTurns&&!TUTORIAL) {
        network=makeLocalParallelTable();
        installNetworkClient();
        adoptServerView(network.initial);
        network.start();
        return;
      }
      clearTurnHistory();
      state=newState(); fillMarket(); logEvent(`The four factions entered the Reach and drew their opening five cards. First to ${victoryTarget()} Prestige at a round's end wins.`); logNeighbor(); saveGame(); render(); beginRound();
    });
    $('#finish-construct').addEventListener('click',()=>state.pendingTerraform?stopTerraform():stopConstruct());
    $('#construct-again-yes').addEventListener('click',answerConstructAgain);
    $('#construct-again-no').addEventListener('click',stopConstruct);
    $('#skip-colony-build').addEventListener('click',()=>finishColonyBuild(ME));
    $('#finish-buy-button').addEventListener('click',()=>finishHumanBuy());
    $('#hand-finish-buy-button').addEventListener('click',()=>finishHumanBuy());
    $('#end-turn-button').addEventListener('click',()=>endOperationsTurn(ME));
    $('#end-countdown-bar').addEventListener('click',endCountedTurn);
    $('#end-countdown-pause').addEventListener('click',pauseEndCountdown);
    $('#pass-rest-button').addEventListener('click',()=>passOperations(ME));
    $('#pass-button').addEventListener('click',()=>{
      passOperations(ME);
      if (state.phase==='buy' && state.activePlayer===ME) $('#console').scrollIntoView?.({block:'start'});
    });
    $('#open-relic-catalog').addEventListener('click',()=>{
      $('#relic-catalog-grid').innerHTML=Object.keys(state.parallelTurns?EXPERIMENT_RELIC_CARDS:RELIC_CARDS).map(key=>cardMarkup({key},'catalog')).join('');
      $('#relic-catalog-dialog').showModal();
    });
    $('#close-relic-catalog').addEventListener('click',()=>$('#relic-catalog-dialog').close());
    $('#cancel-excavate').addEventListener('click',()=>{if(state.actionMode!=='excavate' || state.pendingCombat)return;clearAction();switchTab('hand');render();saveGame();});
    $('#storage-allocation-cancel').addEventListener('click',()=>$('#storage-allocation-dialog').close());
    $('#storage-allocation-dialog').addEventListener('close',()=>{
      const draft=storageAllocationDraft;storageAllocationDraft=null;
      if(draft?.redistribute) {
        relicChoiceCard=null;relicChoiceBattle=false;
        if(state.pendingRelic?.playerId===ME&&state.pendingRelic.card===draft.cardId)applyRelicAction(ME,{type:'relic_cancel'});
      }
    });
    $('#exchange-resource-cancel').addEventListener('click',()=>$('#exchange-resource-dialog').close());
    $('#archive-purge-cancel').addEventListener('click',()=>$('#archive-purge-dialog').close());
    $('#archive-purge-dialog').addEventListener('close',()=>{archivePurgeCardId=null;});
    $('#archive-purge-form').addEventListener('submit',event=>{
      event.preventDefault();
      const card=state.players[ME].hand.find(c=>c.id===archivePurgeCardId);
      if(!card)return;
      // Keep discard order, the single spelling a shared table accepts.
      const picked=new Set(archivePurgeSelection()),trash=archivePurgeTargets(ME).map(c=>c.id).filter(id=>picked.has(id));
      $('#archive-purge-dialog').close();
      resolveHumanSpecial(card,ALL_CARDS[card.key],ME,trash);
    });
    $('#storage-allocation-form').addEventListener('submit',event=>{
      event.preventDefault();if(!storageAllocationDraft)return;
      const allocation=storageAllocationValues();
      if(storageAllocationDraft.redistribute) {
        const base=storageAllocationDraft.base;
        if(!RESOURCES.every(r=>base[r]===resourceLimits(ME)[r])||network?.busy())return;
        const commands=reservoirCommands(Object.fromEntries(RESOURCES.map(r=>[r,base[r]+allocation[r]])));
        if(!commands)return;
        storageAllocationDraft=null;relicChoiceCard=null;relicChoiceBattle=false;
        $('#storage-allocation-dialog').close();
        if(!commitReservoirAllocation(commands))toast('The table changed. Choose your limit changes again.');
        return;
      }
      if(!validCapacityAllocation(ME,allocation,storageAllocationDraft.points)||!canManageResources(ME))return;
      const card=state.players[ME].hand.find(c=>c.id===storageAllocationDraft.cardId);
      if(!card || !tutorialAllows(ME, 'special', { card, units: allocation }))return;
      storageAllocationDraft=null;$('#storage-allocation-dialog').close();
      resolveHumanSpecial(card,ALL_CARDS[card.key],ME,allocation);
    });
    $('#convert-all-button').addEventListener('click',convertAllResources);
    $('#trade-form').addEventListener('submit',submitTrade);
    $('#relic-choice-filter').addEventListener('input',renderRelicChoice);
    $('#relic-choice-options').addEventListener('change',()=>{relicChoiceChosen=true;renderRelicChoiceDetail();});
    $('#relic-choice-cancel').addEventListener('click',cancelRelicChoice);
    $('#keeper-market-cancel').addEventListener('click',cancelRelicChoice);
    $('#keeper-payment-back').addEventListener('click',()=>$('#keeper-payment-dialog').close());
    $('#keeper-payment-confirm').addEventListener('click',()=>{
      if(!keeperMarketActive())return;
      const plans=availableRelicChoices().filter(action=>action.purchase===$('#keeper-payment-dialog').dataset.offer);
      const action=keeperDiscount&&plans.find(plan=>keeperDiscountKey(plan)===keeperDiscountKey({discount:keeperDiscount}));
      if(action)finishKeeperPurchase(action);
    });
    $('#relic-card-close').addEventListener('click',cancelRelicChoice);
    $('#relic-card-dialog').addEventListener('close',()=>{
      if(relicChoiceCard===$('#relic-card-dialog').dataset.card){relicChoiceCard=null;relicChoiceBattle=false;}
    });
    $('#relic-card-payment').addEventListener('change',()=>{relicCardPayment=Number($('#relic-card-payment').value);updateRelicCardSelection();});
    $('#relic-card-confirm').addEventListener('click',()=>{
      const mode=relicCardMode(relicChoiceCard),action=mode&&relicCardAction(mode,availableRelicChoices());
      if(!action)return;
      relicChoiceCard=null;relicChoiceBattle=false;closeRelicCards();applyRelicAction(ME,action);
    });
    $('#relic-action-dialog').addEventListener('cancel',event=>{event.preventDefault();cancelRelicChoice();});
    $('#relic-choice-confirm').addEventListener('click',()=>{const a=availableRelicChoices()[Number($('#relic-choice-options').value)];if(!a)return;const battle=relicChoiceBattle;relicChoiceCard=null;relicChoiceBattle=false;relicChoiceChosen=false;$('#relic-action-dialog').close();if(battle)applyCombatAction(ME,a);else applyRelicAction(ME,a);});
    $('#battle-reference-close').addEventListener('click',()=>$('#battle-reference-dialog').close());
    const combatDialog=$('#combat-dialog');
    combatDialog.addEventListener('cancel',event=>event.preventDefault());
    combatDialog.addEventListener('close',renderCombat);


    const consortiumDialog = $('#consortium-dialog');
    consortiumDialog.addEventListener('cancel',event=>event.preventDefault());
    consortiumDialog.addEventListener('close',()=>renderConsortium());
    for (const [selector,initial] of [['#consortium-give','matter'],['#consortium-get','data']]) {
      $(selector).innerHTML = RESOURCES.map(type=>`<option value="${type}">${RESOURCE_NAMES[type]}</option>`).join('');
      $(selector).value = initial;
      $(selector).addEventListener('change',()=>{keepTradeSidesApart('consortium-give','consortium-get');renderConsortium();});
    }
    $('#trade-give-type').addEventListener('change',()=>{keepTradeSidesApart('trade-give-type','trade-get-type');renderTrade();});
    $('#trade-get-type').addEventListener('change',()=>renderTrade());
    $('#trade-give-amount').addEventListener('input',()=>renderTrade());
    $('#upgrade-resource').innerHTML = RESOURCES.map(type=>`<option value="${type}">${RESOURCE_NAMES[type]}</option>`).join('');
    $('#upgrade-resource').addEventListener('change',renderUpgradeChoice);
    $('#upgrade-pile').addEventListener('change',renderUpgradeChoice);
    $('#upgrade-dialog').addEventListener('close',()=>{upgradeChoiceKey=null;});
    $('#open-trash').addEventListener('click',()=>{renderMarket();if(!$('#trash-dialog').open)$('#trash-dialog').showModal();});
    $('#close-trash').addEventListener('click',()=>$('#trash-dialog').close());
    $('#close-upgrade').addEventListener('click',()=>$('#upgrade-dialog').close());
    const menuButton=$('#table-menu-button');
    const setMenu=open=>{
      document.body.classList.toggle('menu-open',open);
      menuButton.setAttribute('aria-expanded',String(open));
      if(state?.parallelTurns)$('#undo-turn-button').hidden=!open||!serverUndo.host;
    };
    menuButton.addEventListener('click',()=>setMenu(!document.body.classList.contains('menu-open')));
    document.addEventListener('keydown',event=>{if(event.key==='Escape'&&document.body.classList.contains('menu-open')){setMenu(false);menuButton.focus();}});
    document.addEventListener('click',event=>{if(document.body.classList.contains('menu-open')&&!event.target.closest('.topbar, .playtest-changes, .personal-report, #table-menu-button'))setMenu(false);});
    $$('.topbar .header-actions').forEach(actions=>actions.addEventListener('click',event=>{if(event.target.closest('button, a'))setMenu(false);}));
    $('#board-primary').addEventListener('click',()=>{ const target=$(`#${$('#board-primary').dataset.target}`); if (target && !target.hidden) target.click(); });
    $('#consortium-form').addEventListener('submit',event=>{event.preventDefault();consortiumExchange(ME,$('#consortium-give').value,$('#consortium-get').value);});
    $('#consortium-cancel').addEventListener('click',()=>finishConsortium(ME,true));
    $('#consortium-finish').addEventListener('click',()=>finishConsortium(ME));
    const consoleTabs=$$('.console-tab[data-tab]');
    consoleTabs.forEach((tab,index)=>{
      tab.addEventListener('click',()=>switchTab(tab.dataset.tab));
      tab.addEventListener('keydown',event=>{
        if(tableLayout())return;
        let next=index;
        if(event.key==='ArrowRight')next=(index+1)%consoleTabs.length;
        else if(event.key==='ArrowLeft')next=(index-1+consoleTabs.length)%consoleTabs.length;
        else if(event.key==='Home')next=0;
        else if(event.key==='End')next=consoleTabs.length-1;
        else return;
        event.preventDefault();
        switchTab(consoleTabs[next].dataset.tab);
        consoleTabs[next].focus();
      });
    });
    // On a phone the map fills the screen and the rest of the table slides up in drawers.
    $$('.phone-drawers [data-drawer]').forEach(button=>button.addEventListener('click',()=>setDrawer(button.getAttribute('aria-pressed')==='true'?'':button.dataset.drawer,railSupply(button))));
    setDrawer(phoneMarket ? 'supply' : 'hand');
    // At the table the bank lies open at the foot of the comms feed; its heading is a label.
    const bankTools=$('#resource-tools'), bankLabel=bankTools?.querySelector('summary');
    if(bankTools&&bankLabel&&tableLayout()){bankTools.open=true;bankLabel.tabIndex=-1;bankLabel.addEventListener('click',event=>{if(tableLayout())event.preventDefault();});}
  }

  // Shared table client. The server's table service owns the game; each human
  // choice below becomes one seat command (an object the adapter lists as legal),
  // and every seat then receives its own private view through adoptServerView.
  // Locally the engine only renders and runs the dry-run checks the controls use.
  let serverHints = {}, lastSharedRender = null;
  let serverUndo = {available: false};
  let autoSentAt = null;
  function installNetworkClient() {
    const send = (...intents) => intents.length > 0 && network.act(intents) !== false;
    const mine = id => id === ME;
    const checkExcavate = excavate;
    endOperationsTurn = id => mine(id) && canEndOperationsTurn(id) && send({type:'end_turn'});
    passOperations = id => mine(id) && state.phase === 'operations' && state.activePlayer === ME && send({type:'pass'});
    finishHumanBuy = () => { if (state.phase === 'buy' && state.activePlayer === ME && overflowPlayer() < 0) send({type:'finish_buy'}); };
    nextBuyPlayer = () => state.phase === 'buy' && state.activePlayer === ME && send({type:'finish_buy'});
    playResourceMode = cardId => canConvertCards() && state.players[ME].hand.some(c => c.id === cardId&&conversionFits(ME,c)) && send({type:'resource',card:cardId});
    convertAllResources = () => { 
      if (!canConvertCards()) return;
      // Name only the cards that fit together, in hand order (rules #resources).
      const room = remainingResourceRoom(ME);
      const fits = state.players[ME].hand.filter(card => {
        if (!canConvertCard(card)) return false;
        const gain = conversionGain(card);
        if (RESOURCES.some(r => (gain[r]||0) > room[r])) return false;
        RESOURCES.forEach(r => { room[r] -= gain[r]||0; });
        return true;
      });
      if (fits.length) send(...fits.map(c => ({type:'resource',card:c.id})));
    };
    resolveHumanSpecial = (card, definition, id = ME, allocation = null) => {
      if(definition.relicAbility){if(mine(id))openRelicChoice(card.id);return false;}
      if (!mine(id) || !card || state.pendingCombat) return false;
      if(definition.effect?.bankRate){if(!canPlayExchange(id,card.id))return false;if(!RESOURCES.includes(allocation)){openExchangeResource(card.id);return false;}return send({type:'special',card:card.id,resource:allocation});}
      if (definition.tag === 'alienCradle' || definition.effect?.allocate) {
        if (!validStorageAllocation(allocation,definition.effect?.allocate || RELIC_STORAGE_POINTS)) { if (canManageResources(ME)) openStorageAllocation(card.id); return false; }
        return send({type:'special',card:card.id,allocation});
      }
      if (definition.effect?.trashStarters) {
        if (!validArchivePurgeChoice(ME,allocation,definition.effect.trashStarters)) { openArchivePurge(card.id); return false; }
        return send({type:'special',card:card.id,trash:allocation});
      }
      return send({type:'special',card:card.id});
    };
    // Locating the closest unknown relic needs hidden relic sectors. The server
    // sends legal origins and a private availability status, never a target.
    probeRelic = (id, coord, cardId, dryRun = false) => {
      const legal = mine(id) && (serverHints.probe || []).some(p => p.coord === coord && p.card === cardId);
      return dryRun || !legal ? legal : send({type:'probe',card:cardId,coord});
    };
    excavate = (id, coord, cardId, relicId, dryRun = false) => {
      const legal = mine(id) && checkExcavate(id,coord,cardId,relicId,true);
      return dryRun || !legal ? legal : send({type:'excavate',card:cardId,coord,relic:relicId});
    };
    // 33.38 #movement: the chosen units travel with the command (rules #shared-tables).
    performMoveOrder = (id, source, destination, card, opts = {}) => {
      const units = mine(id) && !!card && moveSelection(getFleet(source,ME),opts);
      return !!units && send({type:'move',card:card.id,source,destination,moveGroup:units.explorer?'explorer':'ships',units});
    };
    performConstructOrder = (id, coord, kind, card) => mine(id) && !!card && !state.pendingConstruct && constructAt(ME,coord,kind,buildDiscountOptions(card)[0],true)
      && send({type:'build',card:card.id,coord,kind});
    useConstructDraw = (id,cardId) => mine(id) && canConstructDraw(id,cardId) && send({type:'construct_draw',card:cardId,key:'construct'});
    useOrderDraw = (id,cardId) => mine(id) && canOrderDraw(id,cardId) && send({type:'order_draw',card:cardId,key:'seedArk'});
    finishConstruct = (id, coord = null, kind = null) => mine(id) && state.pendingConstruct?.playerId === ME
      && (coord === null ? send({type:'finish_construct'}) : canSecondConstruct(ME,coord,kind) && send({type:'second_build',coord,kind}));
    const checkImprove = improveBuilding, checkTerraform = terraform;
    improveBuilding = (id, coord, cardId, dryRun = false, resource = null) => {
      const legal = mine(id) && checkImprove(id,coord,cardId,true,resource);
      if (dryRun || !legal) return legal;
      if (state.planets[coord].hasColony && resource === null) { openColonyTrade(coord,cardId); return false; }
      return send({type:'improve',card:cardId,coord,...(resource === null ? {} : {resource})});
    };
    terraform = (id, coord, resource, cardId, dryRun = false) => {
      const legal = mine(id) && checkTerraform(id,coord,resource,cardId,true);
      return dryRun || !legal ? legal : send({type:'terraform',card:cardId,coord,resource});
    };
    finishTerraform = (id, coord = null, resource = null) => mine(id) && state.pendingTerraform?.playerId === ME
      && (coord === null ? send({type:'finish_terraform'}) : canSecondTerraform(ME,coord,resource) && send({type:'second_terraform',coord,resource}));
    applyColonizeOrder = (id, coord, card) => mine(id) && !!card && colonizePlanet(ME,coord,{tag:ALL_CARDS[card.key].tag},true) && send({type:'colonize',card:card.id,coord});
    finishColonyBuild = (id, coord = null, kind = null) => mine(id) && state.pendingColonyBuild?.playerId === ME
      && (coord === null ? send({type:'finish_colony_build'}) : canColonyBuild(ME,coord,kind) && send({type:'colony_build',coord,kind}));
    consortiumGain = (id, resource) => canConsortiumGain(id,resource) && send({type:'consortium_gain',resource});
    consortiumExchange = (id, giveType, getType) => canConsortiumExchange(id,giveType,getType) && send({type:'consortium_exchange',giveType,getType});
    finishConsortium = (id, cancel = false) => !!consortiumPending(id) && send({type:cancel ? 'cancel_consortium' : 'finish_consortium'});
    discardResources = (id, resource, amount) => mine(id) && canManageResources(ME) && send({type:'discard_resources',resource,amount});
    bankTrade = (id, giveType, getType) => mine(id) && canBankTrade(ME,giveType,getType) && send({type:'bank_trade',giveType,getType});
    offerTrade = (id, terms) => mine(id) && canOfferTrade(ME,terms) && send({type:'trade_offer',giveType:terms.giveType,getType:terms.getType,giveAmount:terms.giveAmount,getAmount:terms.getAmount});
    respondTrade = (id, offer, response) => mine(id) && send({type:response === 'accept' ? 'trade_accept' : 'trade_reject',offer});
    cancelTrade = (id, offer) => mine(id) && send({type:'trade_cancel',offer});
    buyCard = (id, source, indexOrKey) => mine(id) && (source !== 'starter' || revealed()) && send(source === 'market' ? {type:'buy',source,index:indexOrKey} : {type:'buy',source,key:indexOrKey});
    const revealed = () => { if (beforeReveal()) toast('Wait until everyone has chosen a turn.'); return !beforeReveal(); };
    upgradeStarter = (id, card, resource) => mine(id) && revealed() && send({type:'upgrade',card,resource});
    useBuyEffect = (card, id = ME) => { if (mine(id) && revealed()) send({type:'buy_effect',card}); };
    decommission = (id, card, resource) => mine(id) && revealed() && send({type:'decommission',card,resource});
    applyRelicAction = (id, action) => mine(id) && send(action);
    commitReservoirAllocation = commands => send(...commands);
    applyCombatAction = (id, action) => mine(id) && send(action);
    // Shared-table Undo: the server rolls the whole table back and every seat refreshes.
    undoLastTurn = () => {
      if (!serverUndo.available || network.busy()) return;
      dismissedChoiceSet=null;
      network.undo();
    };
    scheduleAiTurn = () => {};
    scheduleCombatAi = () => {};
    captureHumanTurn = () => {};
    renderHistoryStatus = () => {
      $('#history-status').textContent = network.local
        ? 'Download the saved position and decision history for this playtest.'
        : 'The table service keeps the full history. The game report opens when the game ends.';
    };
    downloadGameReport = () => network.report?.();
  }

  // Drawing the table again replaces its buttons, and a button replaced between
  // press and release never gets its click. So while you press, another player's step waits, a second
  // at most. A touch's click comes a moment after its release.
  let pressing = false, heldView = null, pressTimer = 0;
  function holdViewsWhilePressed() {
    const release = () => { clearTimeout(pressTimer); pressing = false; if (heldView) adoptServerView(heldView); };
    const releaseIn = ms => { clearTimeout(pressTimer); pressTimer = setTimeout(release, ms); };
    document.addEventListener('pointerdown', event => { if (event.isPrimary !== false) { pressing = true; releaseIn(1000); } }, true);
    document.addEventListener('pointerup', event => { if (event.pointerType === 'mouse') pressing = false; releaseIn(event.pointerType === 'mouse' ? 0 : 60); }, true);
    document.addEventListener('pointercancel', () => releaseIn(0), true);
    document.addEventListener('click', () => { pressing = false; releaseIn(0); }, true);
  }

  // Replaces the local position with the server's private view for this seat,
  // keeping only interface choices (selected hex, a half-chosen order) that still apply.
  function adoptServerView(view) {
    if (pressing) { heldView = view; return; }
    heldView = null;
    const previous = state, next = view.state;
    clockReceivedAt=options.clockNow?.()??Date.now();
    serverHints = view.hints || {};
    serverUndo = view.undo || {available: false};
    // A reconnect can deliver the same table again with newer clock totals.
    // Keep the existing DOM and its geometry when the rendered state is unchanged.
    if (!network.local && tableLayout() && Number.isInteger(view.seq)) {
      const {turnClock, ...position} = next;
      // A live update can arrive while the same command is still in flight.
      // Refresh disabled controls once its response clears the busy flag.
      const snapshot = JSON.stringify([position,serverHints,serverUndo,network.busy()]);
      if (lastSharedRender?.seq === view.seq && lastSharedRender.snapshot === snapshot) {
        state.turnClock = turnClock;
        tickTurnClocks();
        renderParallelChoice();
        return;
      }
      lastSharedRender = {seq:view.seq,snapshot};
    }
    // What a lined-up choice sets aside is already gone from your own mat and hand (rules #parallel-queue).
    if (next.parallelTurns?.plan) projectPlan(next,ME,next.parallelTurns.plan.move ? {...next.parallelTurns.plan,move:{action:next.parallelTurns.plan.move}} : next.parallelTurns.plan);
    const myTurn = next.winner === null && next.activePlayer === ME;
    const sameTurn = !!previous && myTurn && previous.winner === null && previous.activePlayer === ME && previous.phase === next.phase && previous.round === next.round && previous.operationsTurn?.serial===next.operationsTurn?.serial;
    const keepOrder = sameTurn && !!previous.actionCardId && previous.turnStage === 'action' && !next.pendingConsortium && !next.pendingColonyBuild && !next.pendingConstruct && !next.pendingTerraform
      && next.players[ME].hand.some(card => card.id === previous.actionCardId && operationAllowed(ME,movementOperation(ALL_CARDS[card.key]),next));
    next.selected = previous?.selected ?? null;
    for (const key of ['actionMode','actionCardId','actionOptions','moveSource','reachable']) next[key] = keepOrder ? previous[key] : null;
    next.actionOptions = next.actionOptions || {};
    next.reachable = next.reachable || [];
    const combat = next.lastCombat && previous && JSON.stringify(next.lastCombat) !== JSON.stringify(previous.lastCombat)
      && [next.lastCombat.attackerId,next.lastCombat.defenderId].includes(ME);
    // Undo brings back an older battle as the latest one: it has been reported already.
    const was = previous?.parallelTurns, now = next.parallelTurns;
    const rewound = !!was && !!now && (now.serial < was.serial || now.serial === was.serial && was.revealed && !now.revealed);
    next.pendingCombatReport = rewound ? null : combat ? next.lastCombat : previous?.pendingCombatReport || null;
    next.turnStage = !myTurn ? 'waiting' : next.phase === 'buy' ? 'buy' : next.pendingConsortium ? 'consortium'
      : next.pendingConstruct?.playerId === ME ? 'construct-again'
      : next.pendingTerraform?.playerId === ME ? 'terraform-again'
      : next.pendingColonyBuild?.playerId === ME ? 'bonus-build' : keepOrder ? 'action' : 'prep';
    // The authority only sends relic coordinates visible to this seat. Match
    // a newly located signal to a Probe that just moved from hand to play.
    if (previous?.players?.[ME] && next.players[ME].inPlay.some(card =>
      card.key==='probe' && previous.players[ME].hand.some(item=>item.id===card.id))) {
      const site=Object.keys(next.planets).find(coord=>{
        const planet=next.planets[coord], prior=previous.planets[coord];
        return planet.special==='relic' && relicKnown(next.clusters[planet.cluster],ME)
          && !(prior?.special==='relic' && relicKnown(previous.clusters[prior.cluster],ME));
      });
      if (site) pulseProbeSite(site);
    }
    state = next;
    if (state.turnStage === 'construct-again') { state.actionMode = 'construct'; state.actionOptions = {cardName:pendingBuildName()}; }
    if (state.turnStage === 'terraform-again') { state.actionMode = 'terraform'; state.actionOptions = {cardName:ALL_CARDS.matterCreation.name}; if (previous?.turnStage !== 'terraform-again') toast(SECOND_HEX_HELP); }
    if (state.turnStage === 'bonus-build') {
      state.actionMode = 'colony-build';
      state.reachable = adjacentKeys(state.pendingColonyBuild.colony).filter(key => canBuildStructureAt(ME,key));
    }
    if (myTurn && !sameTurn) {
      switchTab(state.phase === 'buy' ? 'market' : 'hand');
      if (!autoTurn) autoNotice = '';
    }
    closeDoneScan();
    if (!keepOrder && $('#consortium-dialog').open && !state.pendingConsortium) $('#consortium-dialog').close();
    render();
    resumePendingChoice();
    if (previous?.probeStatus==='available' && next.probeStatus==='all_discovered') toast('You have now discovered all remaining relics.');
    // The same interface automation as solo play: an empty hand passes, an empty Buy finishes.
    if (myTurn && autoSentAt !== view.seq && !network.busy()) {
      autoSentAt = view.seq;
      if (!autoPassIfHandEmpty()) autoSkipBuy();
    }
  }

  // The rule primitives the headless adapter (adapter.js) works through.
  function headlessPort() {
    return {
      get state() { return state; }, get turnSerial() { return turnSerial; }, get cardSerial() { return cardSerial; },
      // Looking ahead (adapter.js): a private copy of this table on its own dice, whose rivals do not look ahead.
      lookahead: options.looking||!options.rivalsLookAhead ? null : (resume,dice)=>{const look={dice};return createGalacticReach({...options,headless:true,browserPolicy:true,resume,random:()=>look.dice(),looking:look,
        network:null,storage:null,clockNow:undefined,paused:undefined,onSave:undefined,tutorial:false,replay:undefined,catalog:false,simulationArchive:undefined,simulationArchiveEvent:undefined,studyMetrics:undefined});},
      restore: (saved,dice)=>{options.looking.dice=dice;state=saved.state;cardSerial=saved.cardSerial;turnSerial=saved.turnSerial;keeperDiscount=null;},
      boardKeys: ()=>{const keys=[];for(let q=-BOARD_RADIUS;q<=BOARD_RADIUS;q++)for(let r=-BOARD_RADIUS;r<=BOARD_RADIUS;r++)if(boardHas(coordKey(q,r)))keys.push(coordKey(q,r));return keys;},
      lookFor: seat=>maxBotPlays(seat)?maxBot(seat).look:null,
      withParallelSeat, parallelSeatStatus, chooseParallelTurn, advanceParallelTurns, parallelWaitForOrder,
      parallelPlanLane, parallelPlanHeld, parallelPlans, planParallel, unplanParallel, withParallelPlan, parallelWaitingFor, refuseParallelPlan,
      parallelBotLane, runParallelAiMove, nextParallelOrder,
      parallelOrder, runAiOperation, runAiBuy, chooseCombatAction, aiIncome, relicOperations, relicDraftActions, applyRelicAction,
      operationAllowed, operationsUsed, movementOperation, canEndOperationsTurn, endOperationsTurn, humanBuyHasChoice, bankPlanForCost,
      advanceTurnClock, turnClockSeat, turnTimeMs, formatTurnTime,
      clone, deckContents, canPlayExchange, canImprove, exchangeResources, colonyTradeChoices, COLONY_LIFE_COST, WORLDSEED_LIFE_COST, RING_PRESTIGE, MAX_RINGS, fullRings, colonyTerms, colonyId, colonyOwner, canBuildStructureAt, worldsHeld, aiTradeGoals, aiGoalTradePlan, aiExchangeResource, aiTryExchange, catalogMarketEnabled, marketOffers, marketCopiesRemaining, bankTradeRate, ALL_CARDS, MARKET_TIERS, marketTier, BASIC_CARDS, RELIC_CARDS, STRUCTURES, SHIP_STATS, RESOURCES, STORAGE_UPGRADE, RELIC_STORAGE_POINTS, CAPACITY_SUPPLY, SUPPLY_CARDS, storageUpgradeCost, nearestProbeRelic,
      canAfford, canConvertCard, conversionFits, cardResources, resourceGainTotal, remainingResourceCapacity, addResources,
      removeHandCard, passOperations, completeAction, nextBuyPlayer, buyCard, upgradeStarter,
      decommission, trashEligibleCards, excavatedRelicCount, useBuyEffect, resolveHumanSpecial,
      colonizePlanet, buildUpgrade, probeStatus, probeRelic, excavate, buildShip, getFleet, fleetCount,
      BOARD_RADIUS, MAX_FLEETS_PER_GROUP, canJoinFleet, findRetreat, retreatFleet, PORTAL_MOVEMENT_COST, portalExit, movementRoutes, travelDistance, fleetGroup, moveSelection, fleetMove, fleetPower, reachableFrom, executeMove, performMoveOrder, combatActor, combatView, combatActions, applyCombatAction, nearestUnscannedRelicCluster,
      clusterKnown, clusterRevealed, clusterScanned, relicKnown, relicCoordInCluster, calculatePrestige, colonyPlanets,
      totalResources, playerCapacity, resourceLimits, resourceExcess, totalResourceExcess, storageAllocations, validStorageAllocation, capacityPoints, capacityAllocations, validCapacityAllocation, MAX_RESOURCE_LIMIT, aiLeaderPressure, overflowPlayer, discardOverflow,
      canConsortiumGain, canConsortiumExchange, consortiumGain, consortiumExchange, finishConsortium,
      canOrderDraw, useOrderDraw, canConstructDraw, useConstructDraw, performConstructOrder, canSecondConstruct, finishConstruct, movementRange, constructionCost, constructAt, applyColonizeOrder, canColonyBuild, finishColonyBuild, improveBuilding, terraform, canSecondTerraform, finishTerraform, growingRing, aiTerraformGoals, terraformSites,
      canBuyCapacity, buyCapacity, STARTER_PRICES, canBuyStarter, canManageResources, convertCard, drawStarterBonus, starterLevel, upgradePrice, discardResources, canBankTrade, bankTrade,
      canOfferTrade, offerTrade, tradeResponseAllowed, tradeBlockReason, respondTrade, cancelTrade,
      purchaseCost, buildDiscountOptions, avoidsHostile, applyBuildBonus, victoryTarget, battleDeck, battlePile, drawBattleCards, volleyHits, aiBattleEstimate, solveBattle, battleLine, AI_FIGHT, BATTLE_DRAW, BATTLE_VOLLEYS, MARKET_CARDS, marketCopies, HARVESTER_YIELD,
      archivePurgeChoices, MILITARY_CARDS, COMBAT_VICTORY_PRESTIGE, prestigeBreakdown
    };
  }

  // A shared table resumes from its stored snapshot, as a solo save loads: any
  // save-compatible build of these rules can continue it (docs/shared-tables.md).
  if (headless && options.resume) {
    const saved = options.resume;
    if (saved.state?.version !== SAVE_FORMAT_VERSION || saved.state?.rulesRevision !== RULES_REVISION)
      throw new Error('This snapshot belongs to other rules.');
    state = clone(saved.state);
    cardSerial = saved.cardSerial;
    turnSerial = saved.turnSerial;
    const port = headlessPort();
    return createGalacticAdapter(port);
  }

  if (headless) {
    state = newState();
    fillMarket();
    logEvent('Every faction drew its opening five cards.');
    beginRound();
    return createGalacticAdapter(headlessPort());
  }

  if (replayMode) {
    wireUi();
    // Stepping from the replay toolbar must not dismiss the Sector Scan.
    const scan = $('#sector-popover');
    scan.popover = 'manual';
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && scan.matches(':popover-open')) scan.hidePopover(); });
    return {
      describe: describeDecision,
      show(view, extra) { viewSeat = extra.viewSeat ?? 0; replayState(view, extra); render(); }
    };
  }

  // What turns snapshot `from` into `to`, both plain JSON: null when they match, [value] to
  // replace it whole, or the changed children, plus the key order (an array's length) if that
  // changed. The rules walk some objects in key order, so a restored position must keep it.
  function snapshotDiff(from, to) {
    if(from===to)return null;
    const nested=value=>value!==null&&typeof value==='object';
    if(!nested(from)||!nested(to)||Array.isArray(from)!==Array.isArray(to))return [to];
    // The comms feed keeps the whole game, newest first: an earlier feed is the end of a later one.
    const drop=Array.isArray(to)?from.length-to.length:0;
    if(drop>0&&to.length&&to.every((value,index)=>typeof value==='string'&&value===from[index+drop]))return {drop};
    const keys=Object.keys(to), changed={};
    for(const key of keys) {
      const change=Object.hasOwn(from,key)?snapshotDiff(from[key],to[key]):[to[key]];
      if(change)changed[key]=change;
    }
    const order=Array.isArray(to)?(to.length===from.length?null:to.length)
      :Object.keys(from).join('\n')===keys.join('\n')?null:keys;
    return order===null&&!Object.keys(changed).length?null:{changed,...(order===null?{}:{order})};
  }
  function snapshotPatch(from, diff) {
    if(!diff)return from;
    if(Array.isArray(diff))return diff[0];
    if(diff.drop)return from.slice(diff.drop);
    const child=key=>Object.hasOwn(diff.changed,key)?snapshotPatch(from[key],diff.changed[key]):from[key];
    if(Array.isArray(from))return Array.from({length:diff.order??from.length},(_,index)=>child(String(index)));
    return Object.fromEntries((diff.order??Object.keys(from)).map(key=>[key,child(key)]));
  }

  function makeLocalParallelTable(saved) {
    let authority, seed, initial, checkpoint, checkpointSeed, past=[], serial, seq=0, timer, events=[], turnClock;
    const create = resume => createGalacticReach({
      headless:true, parallelTurns:true, browserPolicy:true, rivalsLookAhead:true, controllers:['human','ai','ai','ai'],
      lineup:newGameSettings.lineup, homeOrder:newGameSettings.homeOrder,
      victoryTarget:newGameSettings.victoryTarget, cornerPortal:newGameSettings.cornerPortal, dormantEngine:newGameSettings.dormantEngine, newGameSettings, resume,
      random:()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32)
    });
    const humanPlayed = () => events.some(event=>event.serial===serial&&event.seat===0);
    // Rules #parallel-close: Undo goes back one more set each time, into earlier rounds too.
    // Until you choose in the open set it returns to the last one you played.
    function undoTarget() {
      const played=events.filter(event=>event.seat===0).map(event=>event.serial).reverse();
      const known=at=>at===serial||past.some(set=>set.serial===at);
      const earlier=authority.undoMark().unchosen.includes(0)&&played.find(at=>at!==serial&&known(at));
      return earlier||(humanPlayed()?serial:played.find(known))||null;
    }
    // `past` holds the start of every earlier set, each as its difference from the next one:
    // whole positions would outgrow the browser's storage within one game.
    function rememberSet() {
      if(authority.undoMark().turn===serial)return;
      const snapshot=authority.snapshotState();
      if(checkpoint)past.push({serial,seed:checkpointSeed,back:snapshotDiff(snapshot,checkpoint)});
      serial=snapshot.state.parallelTurns.serial;
      checkpoint=snapshot;
      checkpointSeed=seed;
    }
    function sampleClock() {
      const now=options.clockNow?.()??Date.now();
      turnClock??={elapsedMs:[0,0,0,0],activeSeats:[],startedAt:now};
      const at=Math.max(now,turnClock.startedAt);
      for(const id of turnClock.activeSeats||[])turnClock.elapsedMs[id]+=at-turnClock.startedAt;
      turnClock.startedAt=at;
      turnClock.activeSeats=authority.undoMark().clockSeats;
    }
    function view() {
      sampleClock();
      const position=authority.privateState(0), target=undoTarget();
      return {seq,state:{...position,turnClock:clone(turnClock)},hints:authority.hints(0),
        undo:{host:true,previous:target!==null&&target!==serial,available:position.winner===null&&target!==null}};
    }
    function persist() {
      const snapshot=authority.snapshotState();
      sampleClock();
      const saved={...snapshot.state,turnClock,...(CHANNEL?{devRules:RULES_ID}:{}),parallelLocal:{
        turnSerial:snapshot.turnSerial,cardSerial:snapshot.cardSerial,seed,initial,checkpoint,checkpointSeed,past,events
      }};
      const turnHistory={pending:null,undo:null};
      try {
        storage?.setItem(SAVE_KEY,JSON.stringify(saved));
        storage?.setItem(TURN_HISTORY_KEY,JSON.stringify(turnHistory));
        storage?.setItem(HISTORY_KEY,'null');
      } catch (_) { /* The in-memory game is still playable. */ }
      options.onSave?.({state:saved,turnHistory,gameHistory:null});
    }
    function publish() {
      rememberSet();
      seq++;
      persist();
      adoptServerView(view());
      renderHistoryStatus();
      schedule();
    }
    function schedule() {
      clearTimeout(timer);
      const seat=authority.activeSeat();
      if(seat===null||seat===0)return;
      // A rival that looks ahead does so in short slices during the pause before its step, so the page never stalls.
      // Whatever changes the table starts it over.
      const due=Date.now()+250,strategy=authority.snapshotState().state.players[seat].strategy;
      let search=null;
      const think=()=>{
        if(options.paused?.())return;
        search||=authority.lookSearch(seat,strategy);
        const step=search.next();
        if(!step.done){timer=setTimeout(think,0);return;}
        timer=setTimeout(()=>{
          if(options.paused?.())return;
          authority.browserStep(seat,strategy,step.value);
          events.push({serial,seat,type:'browser_policy',strategy,...(step.value?{looked:step.value}:{})});
          publish();
        },Math.max(0,due-Date.now()));
      };
      timer=setTimeout(think,0);
    }
    function fresh() {
      seed=Math.floor(random()*2**32);
      checkpoint=null;past=[];serial=null;events=[];turnClock=null;
      newGameSettings.homeOrder ||= rollHomeOrder();
      newGameSettings.lineup ||= rollLineup();
      authority=create();
      initial={snapshot:authority.snapshotState(),seed};
      rememberSet();
    }
    if(saved?.parallelLocal) {
      const {parallelLocal:runtime,...position}=saved;
      if(position.devRules&&position.devRules!==RULES_ID)throw new Error('This save belongs to another playtest.');
      ({seed,initial,checkpoint,checkpointSeed,past=[],events}=runtime);
      turnClock=position.turnClock;
      if(turnClock)turnClock.startedAt=options.clockNow?.()??Date.now();
      authority=create({state:position,turnSerial:runtime.turnSerial,cardSerial:runtime.cardSerial});
      serial=position.parallelTurns.serial;
      rememberSet();
    } else fresh();
    return {
      local:true, seat:0, rules:RULES_ID, initial:view(), busy:()=>!!options.paused?.(),
      start(){persist();renderHistoryStatus();schedule();},
      newGame(){fresh();publish();},
      act(intents) {
        if(options.paused?.())return false;
        let applied=false;
        for(const intent of intents) {
          const matches=authority.legalActions(0).filter(action=>Object.entries(intent)
            .every(([key,value])=>JSON.stringify(action[key])===JSON.stringify(value)));
          if(matches.length!==1)break;
          authority.applyAction(0,matches[0]);
          events.push({serial,seat:0,action:matches[0]});
          rememberSet();
          applied=true;
        }
        if(!applied)return false;
        publish();
        return true;
      },
      report(){
        const data={reportFormat:'galactic-reach-parallel-solo/1',rules:RULES_ID,initial,events,
          final:authority.snapshotState()};
        const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
        const link=document.createElement('a');
        link.href=url;link.download='heirs-ad-astra-parallel-report.json';link.click();
        URL.revokeObjectURL(url);
      },
      undo(){
        if(!view().undo.available||options.paused?.())return;
        const target=undoTarget();
        while(serial!==target) {
          const set=past.pop();
          checkpoint=snapshotPatch(checkpoint,set.back);
          ({serial,seed:checkpointSeed}=set);
        }
        seed=checkpointSeed;
        authority=create(checkpoint);
        events=events.filter(event=>event.serial<serial);
        publish();
      }
    };
  }

  if(!network&&options.parallelTurns&&!TUTORIAL) {
    let saved;
    try { saved=JSON.parse(storage?.getItem(SAVE_KEY)||'null'); } catch (_) {}
    if(saved?.parallelLocal||!saved&&!options.requireSave)network=makeLocalParallelTable(saved);
  }

  if (network) {
    if (network.rules !== RULES_ID)
      throw new Error(`This shared table plays rules ${network.rules}, which this page cannot show.`);
    installNetworkClient();
    holdViewsWhilePressed();
    wireUi();
    globalThis.setInterval?.(tickTurnClocks,1000);
    $('#new-game-button').hidden = !network.local;
    adoptServerView(network.initial);
    network.start?.();
    return {
      sync: adoptServerView, seat: ME,
      inspectSector(coord) {
        if (!boardHas(coord) || state.actionMode || state.pendingCombat) return false;
        state.selected=coord;render();showSectorScan(true);return true;
      },
      selectedSector:()=>state.selected,
      cardName(id) { const card=state.players[ME].hand.find(c=>c.id===id);return card?`${ALL_CARDS[card.key].name}${starterLevel(card)>1?' '+starterLevel(card):''}`:'Card no longer in hand'; },
    };
  }

  wireUi();
  if(!replayMode)globalThis.setInterval?.(tickTurnClocks,1000);
  loadTurnHistory();
  if (!loadGame()) {
    if (options.requireSave) throw new Error("The saved table could not be loaded. Your server save has been preserved.");
    clearTurnHistory();
    state=newState();
    fillMarket();
    logEvent(`The four factions entered the Reach and drew their opening five cards. First to ${victoryTarget()} Prestige at a round's end wins.`);
    logNeighbor();
    saveGame();
    render();
    beginRound();
  } else {
    fillMarket();
    render();
    resumePendingChoice();
    if (state.phase === 'buy' && state.activePlayer === ME) switchTab('market');
    else openExcavationRewards();
    scheduleCombatAi();
    if (state.winner === null && state.activePlayer !== ME && state.phase === 'operations') scheduleAiTurn('operations', runAiOperation, 650);
    if (state.winner === null && state.activePlayer !== ME && state.phase === 'buy') scheduleAiTurn('buy', runAiBuy, 650);
  }
 }
// The browser storage keys this engine reads and writes on this page (dev pages add their
// revision, docs/release.md#dev-channel). Builds no game, so it touches no DOM or storage.
createGalacticReach.storageKeys = () => createGalacticReach({storageKeys:true});
if (typeof module !== 'undefined' && module.exports) module.exports = createGalacticReach;
else if (typeof document !== 'undefined' && !globalThis.drawingBoardTableBoot) createGalacticReach({parallelTurns:true,...globalThis.galacticReachTutorial?.engineOptions?.()});
