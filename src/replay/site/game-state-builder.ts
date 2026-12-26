// Builds a match's game-state timeline (packages/shared game-state.ts) from its demo packets: the
// same broadcast fragments lib/broadcast-dem.ts turns into a .dem, or a .dem's own records.
// lib/demo-entities.ts decodes the entities; this watches the few classes that matter and keeps only
// what the map viewer needs, in the compact shapes the shared file describes.
//
// What the game sends, as read from real matches (2026-12, builds 6861 and later):
// - CCitadelGameRulesProxy: the clock (m_flGameStartTime, pauses), the winner, the minimap bounds and,
//   per jungle camp, its position and the game's own respawn timer (m_vecNeutralCampTimerOrigins,
//   m_vecNeutralCampNextSpawnTimes: -1 while the camp is up). Sinner's Sacrifices and the mid boss have
//   a slot there too.
// - CCitadelPlayerController: souls, K/D/A, level, health. CCitadelPlayerPawn: position and facing.
// - Farm: CNPC_TrooperNeutral (camp creeps; the subclass name ends _weak, _normal or _strong),
//   CNPC_Neutral_SinnersSacrifice, CCitadel_BreakableProp (wooden crates, tough crates and the golden
//   statues, "item containers"). Each is an entity while it is on the map and gone once taken; a
//   crate comes back at the same spot about three minutes later as a new entity.
// - Objectives: CNPC_TrooperBoss (guardian), CNPC_Boss_Tier2 (walker), CNPC_BarrackBoss (base
//   guardian), CCitadel_Destroyable_Building (shrine), CNPC_Boss_Tier3 (patron), CNPC_MidBoss.
// - Pickups: CCitadel_PickupItemSpawner (the two bridge buff spots, with m_tNextDropTime) and the buff
//   itself (CCitadel_Pickup_Modifier, *_powerup_pickup), the urn (CCitadelItemPickupIdol), the rift it
//   opens (CCitadelItemKothSpawner, CCitadel_KothCashIn) and rejuvenator crystals.
// - CNPC_Trooper: lane troopers, grouped here into the waves they spawn in.
// - CCitadelZipLineNode: the points of each lane's zip line, in order by m_flCumulativeDistance from Hidden
//   King's base. The lane troopers' place along it is how far the lane is pushed.
// - CItemXP: soul orbs in the air. A deny is m_iDenies going up on the very tick the orb is gone; the orb
//   carries the team of the trooper it came from, which is the denier's.
// - Souls by source: the controller's own counters for it (m_iCreepGold and its kin) are never filled in a
//   replay, so every change of m_iGoldNetWorth is matched to what happened around the player just before.
//   What makes that possible: m_iLastHits goes up on the very tick the trooper or camp creep dies, so whose
//   kill it was is exact; the souls follow within a known time (measured on Dec 2026 replays, 64 ticks a
//   second): a camp creep pays inside 12 ticks, a crate inside 40 (many crates hold nothing, and a golden
//   statue gives a buff, never souls), a hero kill or an objective inside 10, a trooper
//   pays its kill half and its orb half 60 to 180 ticks later. A Sinner's Sacrifice throws an orb each time
//   it is struck and each pays as it is caught, then the rest when it breaks. Every player also gets a
//   steady few souls a second from the seventh minute or so, tied to nothing on the map: those stay "other".
// - Fog of war: each side's CCitadelTeam lists what is on its minimap (m_vecFOWEntities), one entry per player,
//   tower and so on, with whether that side sees it right now (m_bVisibleOnMap). Its own players always are;
//   an enemy's entry turns off when they drop out of sight. Camps, towers and troopers read the same for both.
// - Items and abilities: the controller lists the items a player holds (m_vecUpgrades), each ability with a bit
//   per point put in it (m_vecAbilityUpgradeState, bit 16 the unlock, 17 to 19 the tiers) and what is imbued on
//   what (m_vecImbuements). An item built from another takes its place at once, so one that goes as another
//   comes was built into it, and one that just goes was sold.
// - The post-match details (net message 316): the metadata the game hands out after a match, with the running
//   totals no entity carries (damage mitigated, shields, healing prevented, shots). It comes a moment after the
//   Patron falls, so a recording cut short of that has none.
import {
  GAME_STATE_VERSION,
  GS_POST,
  GS_SOURCES,
  GS_STATS,
  alongPath,
  delta,
  pathLengths,
  type GameState,
  type GsCamp,
  type GsDeny,
  type GsGain,
  type GsImbue,
  type GsItem,
  type GsKind,
  type GsLane,
  type GsObject,
  type GsPlayer,
  type GsPost,
  type GsSkill,
  type GsSource,
  type GsSpawner,
  type GsStat,
  type GsTeam,
  type GsTrooper,
  type GsWave,
} from "./game-state";
import { DEM, readBroadcastFragment } from "./broadcast-dem";
import { EntityDecoder, position, type Entity } from "./demo-entities";
import { protoFields } from "./string-tables";
import { subclassName } from "./subclass-names";

const BODY = ["CBodyComponent.m_cellX", "CBodyComponent.m_cellY", "CBodyComponent.m_cellZ", "CBodyComponent.m_vecX", "CBodyComponent.m_vecY", "CBodyComponent.m_vecZ"];
const UNIT = [...BODY, "m_iHealth", "m_iMaxHealth", "m_iTeamNum", "m_lifeState", "m_nSubclassID", "m_iLane"];

/** What to keep of each class; anything else is decoded and dropped. */
const WANT: Record<string, string[]> = {
  CCitadelGameRulesProxy: ["m_pGameRules"],
  CCitadelPlayerController: [
    "m_iTeamNum",
    "m_steamID",
    "m_iszPlayerName",
    "m_nHeroID",
    "m_hHeroPawn",
    "m_nAssignedLane",
    "m_nOriginalLaneAssignment",
    "m_unLobbyPlayerSlot",
    "m_iGold",
    "m_iGoldNetWorth",
    "m_vecUpgrades",
    "m_vecAbilityUpgradeState",
    "m_vecImbuements",
    "m_iPlayerKills",
    "m_iDeaths",
    "m_iPlayerAssists",
    "m_iLastHits",
    "m_iDenies",
    "m_iLevel",
    "m_iHealth",
    "m_iHealthMax",
    "m_bAlive",
    "m_iHeroDamage",
    "m_iHeroHealing",
    "m_iObjectiveDamage",
  ],
  CCitadelPlayerPawn: [...BODY, "m_angEyeAngles", "m_iTeamNum", "m_lifeState"],
  CCitadelTeam: ["m_iTeamNum", "m_vecFOWEntities"],
  CNPC_Trooper: UNIT,
  CCitadelZipLineNode: [...BODY, "m_iPrimaryLane", "m_flCumulativeDistance"],
  CItemXP: [...BODY, "m_iTeamNum"],
  CNPC_TrooperNeutral: UNIT,
  CNPC_Neutral_SinnersSacrifice: UNIT,
  CNPC_TrooperBoss: UNIT,
  CNPC_Boss_Tier2: UNIT,
  CNPC_BarrackBoss: UNIT,
  CNPC_Boss_Tier3: UNIT,
  CNPC_MidBoss: UNIT,
  CCitadel_Destroyable_Building: UNIT,
  CCitadel_BreakableProp: [...BODY, "m_nSubclassID"],
  CCitadel_Pickup_Modifier: [...BODY, "m_nSubclassID"],
  CCitadel_PickupItemSpawner: [...BODY, "m_tNextDropTime", "m_bPowerupActive"],
  CCitadelItemPickupIdol: BODY,
  CCitadelItemPickupRejuv: BODY,
  CCitadelItemKothSpawner: [...BODY, "m_nSubclassID"],
  CCitadel_KothCashIn: [...BODY, "m_nSubclassID"],
};

interface Tracking {
  kind: GsKind;
  /** Keep health change points. */
  hp?: boolean;
  /** It is gone when m_lifeState leaves 0 (or health reaches 0), which comes before the entity is removed. */
  dies?: boolean;
}

/** How each class is tracked; a function when the subclass decides (null: not tracked). */
const TRACK: Record<string, Tracking | ((sub: string | undefined) => Tracking | null)> = {
  CNPC_TrooperNeutral: { kind: "neutral", dies: true },
  CNPC_Neutral_SinnersSacrifice: { kind: "sinner", dies: true },
  CNPC_TrooperBoss: { kind: "guardian", hp: true, dies: true },
  CNPC_Boss_Tier2: { kind: "walker", hp: true, dies: true },
  CNPC_BarrackBoss: { kind: "base_guardian", hp: true, dies: true },
  CNPC_Boss_Tier3: { kind: "patron", hp: true },
  CNPC_MidBoss: { kind: "mid_boss", hp: true, dies: true },
  CCitadel_Destroyable_Building: { kind: "shrine", hp: true, dies: true },
  CCitadelItemPickupIdol: { kind: "urn" },
  CCitadelItemPickupRejuv: { kind: "rejuv" },
  CCitadelItemKothSpawner: { kind: "rift" },
  CCitadel_KothCashIn: { kind: "rift" },
  CCitadel_BreakableProp: (sub) => {
    // No name: a crate type added since lib/subclass-names.ts was read; still a crate.
    if (!sub) return { kind: "crate" };
    if (sub.includes("bell") || sub.includes("troll")) return null;
    if (sub.includes("tough_crate")) return { kind: "tough_crate" };
    if (sub.includes("item_container") || sub.includes("statue")) return { kind: "statue" };
    return { kind: "crate" };
  },
};

/** A hero this close (world units) when something is taken is put down as its taker. */
const TAKER_RANGE = 1600;

const SOURCE = Object.fromEntries(GS_SOURCES.map((s, i) => [s, i])) as Record<GsSource, number>;
/**
 * How a soul gain is matched to what paid it. `ticks`: how long after the event its souls can land. `range`: how
 * near the event the player must be to share in it when the last hit wasn't theirs. `once`: it pays each player
 * one time, so a later gain is something else's.
 */
const PAYS: Record<"camp" | "box" | "orb" | "deny" | "sinner" | "trooper", { ticks: number; range: number; once: boolean }> = {
  camp: { ticks: 12, range: 1800, once: true },
  box: { ticks: 40, range: 1000, once: true },
  orb: { ticks: 14, range: 1800, once: true },
  deny: { ticks: 10, range: 2500, once: true },
  sinner: { ticks: 120, range: 1800, once: false },
  trooper: { ticks: 200, range: 3000, once: false },
};
/** A hero kill, an assist or a fallen objective pays within this many ticks. */
const BOUNTY_TICKS = 10;
/** Nothing on the map pays a player this little: it is the steady trickle. */
const TRICKLE = 10;
/** A gain this big that most of a side gets at once is a shared reward (the urn, the mid boss, a walker). */
const SHARED_MIN = 31;
const SHARED_TICKS = 12;

/** Something that pays souls to the players around it. */
interface Payer {
  pays: keyof typeof PAYS;
  source: number;
  tick: number;
  x: number;
  y: number;
  /** The side that is paid; null when either can be. */
  team: GsTeam | null;
  by: PlayerRec | null;
  paid: Set<PlayerRec>;
  /** Its part of a sum paid for several things at once: a heavy crate holds about four crates' worth. */
  weight: number;
  /** Where its souls are added up. */
  life?: [number, number | null, PlayerRec | null, number];
  trooper?: TrooperRec;
}

interface TrooperRec {
  entity: Entity;
  wave: WaveRec;
  up: boolean;
  tick: number;
  x: number;
  y: number;
  by: PlayerRec | null;
  souls: number;
}

/** A unit that fell in the packet being read, until it is known whose last hit it was. */
interface Fallen {
  x: number;
  y: number;
  /** The side it stood on; null for what stands on neither. */
  team: GsTeam | null;
  payer: Payer;
  taken: boolean;
}
/** Troopers of a lane made within this many seconds of each other are one wave. */
const WAVE_WINDOW_S = 8;

interface PlayerRec {
  key: string;
  team: GsTeam;
  account: number;
  name: string;
  hero: number;
  lane: number;
  slot: number;
  /** Entity index of their controller. */
  seat: number;
  from: number;
  x: number[];
  y: number[];
  z: number[];
  yaw: number[];
  stats: Record<GsStat, number[]>;
  dead: [number, number | null][];
  alive: boolean;
  /** Entity index of their hero; -1 before it is known. */
  pawn: number;
  seen: [number, number | null][];
  /** m_iDenies when last read; null before the first reading. */
  denied: number | null;
  lastHits: number | null;
  worth: number | null;
  kills: number | null;
  /** Kills and assists not yet paid, by the tick each came on. */
  bounties: number[];
  /** Fallen objectives not yet paid, by tick. */
  rewards: number[];
  gains: GsGain[];
  items: GsItem[];
  skills: GsSkill[];
  imbues: GsImbue[];
  /** Last known position, for takers. */
  at: [number, number, number] | null;
}

interface ObjRec {
  kind: GsKind;
  sub?: string;
  team?: GsTeam;
  lane?: number;
  x: number;
  y: number;
  z: number;
  lives: [number, number | null, PlayerRec | null, number][];
  hp: [number, number, number][];
  track: Tracking;
}

interface Live {
  obj: ObjRec;
  entity: Entity;
  open: boolean;
  lastHp: number | null;
  lastMax: number | null;
}

interface SpawnerRec {
  entity: Entity;
  x: number;
  y: number;
  z: number;
  next: [number, number][];
  lastNext: number | null;
  drops: [number, number | null, string, PlayerRec | null][];
  active: boolean;
}

interface LaneRec {
  lane: number;
  /** Zip line points by their distance along it. */
  nodes: Map<number, [number, number]>;
  path: [number, number][];
  lengths: number[];
  front: number[];
  at: number;
}

interface WaveRec {
  team: GsTeam;
  lane: number;
  made: number;
  from: number | null;
  members: Entity[];
  x: number[];
  y: number[];
  n: number[];
}

const STAT_FIELD: Record<GsStat, string> = {
  souls: "m_iGoldNetWorth",
  kills: "m_iPlayerKills",
  deaths: "m_iDeaths",
  assists: "m_iPlayerAssists",
  last_hits: "m_iLastHits",
  denies: "m_iDenies",
  level: "m_iLevel",
  hp: "m_iHealth",
  max_hp: "m_iHealthMax",
  hero_damage: "m_iHeroDamage",
  healing: "m_iHeroHealing",
  objective_damage: "m_iObjectiveDamage",
  unspent: "m_iGold",
};

/** An item gone this many seconds after it was bought, with nothing in its place, was a purchase undone. */
const UNDO_S = 10;

const POST_MATCH_DETAILS = 316;
/** Where each number stands in the post-match details' stats rows, read off matches whose metadata deadlock-api names the fields of. */
const POST_FIELD: Record<GsPost, number> = {
  clock: 1,
  hero_damage: 21,
  healing: 25,
  mitigated: 42,
  shielding: 34,
  heal_prevented: 38,
  damage_taken: 28,
  creep_kills: 17,
  neutral_kills: 18,
  shots_hit: 32,
  shots_missed: 33,
  bullets_hit: 36,
  headshots: 37,
  weapon_power: 30,
  spirit_power: 31,
};

/** Each player's rows of GS_POST, by account and by lobby slot (a bot has no account): details { 2: match info { 4: player { 1 account, 2 slot, 5: stats row } } }. */
function readPostMatch(body: Uint8Array): Map<string, number[][]> {
  const inner = (b: Uint8Array | undefined, field: number) => (b ? protoFields(b).filter((f) => f.field === field && f.bytes).map((f) => f.bytes!) : []);
  const out = new Map<string, number[][]>();
  for (const details of inner(body, 1)) {
    for (const player of inner(inner(details, 2)[0], 4)) {
      const value = (field: number) => protoFields(player).find((f) => f.field === field)?.varint ?? 0;
      const rows = inner(player, 5).map((row) => {
        const values = new Map(protoFields(row).map((f) => [f.field, f.varint ?? 0]));
        return GS_POST.map((k) => values.get(POST_FIELD[k]) ?? 0);
      });
      const account = value(1);
      out.set(account ? `a${account}` : `s${value(2)}`, rows.sort((a, b) => a[0]! - b[0]!));
    }
  }
  return out;
}

const num = (v: unknown, fallback = 0) => (typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : fallback);
const teamOf = (v: unknown): GsTeam | null => (v === 2 ? 0 : v === 3 ? 1 : null);

/** The names of an entry's fields in a side's fog of war list, each made once: they are asked for eight times a second. */
const SIGHT_FIELDS = { m_nEntIndex: [] as string[], m_bVisibleOnMap: [] as string[] };
const sightField = (i: number, field: keyof typeof SIGHT_FIELDS) => (SIGHT_FIELDS[field][i] ??= `m_vecFOWEntities.${i}.${field}`);

export interface GameStateOptions {
  matchId?: number | null;
  /** Ticks between movement samples (default 8: eight a second). */
  step?: number;
}

/**
 * Feed it a recording in order (`fragment` for broadcast fragments, `record` for a .dem's records),
 * then `finish()`. Throws when the packets can't be decoded: a game update can change how a field is
 * packed, and a wrong timeline is worse than none.
 */
export class GameStateBuilder {
  readonly decoder: EntityDecoder;
  private readonly step: number;
  private readonly tps = 64;
  private first: number | null = null;
  private last = 0;
  private moves = 0;
  private seconds = 0;
  private rules: Entity | null = null;
  private controllers = new Set<Entity>();
  private players = new Map<string, PlayerRec>();
  /** Each side's own entity, with what it sees. */
  private teams = new Set<Entity>();
  private objects = new Map<string, ObjRec>();
  private live = new Map<number, Live>();
  private hpWatch = new Set<Live>();
  private tracking = new Map<number, Tracking | ((sub: string | undefined) => Tracking | null) | null>();
  private spawners = new Map<number, SpawnerRec>();
  private spawnerList: SpawnerRec[] = [];
  /** The buff pickups on the map (CCitadel_Pickup_Modifier); the one on a spawner says which buff dropped. */
  private pickups = new Set<Entity>();
  private waves = new Map<number, WaveRec>();
  private openWaves = new Set<WaveRec>();
  private waveList: WaveRec[] = [];
  private lanes = new Map<number, LaneRec>();
  /** Soul orbs that went in the packet being read. */
  private popped: { team: GsTeam | null; x: number; y: number }[] = [];
  private denies: { tick: number; by: PlayerRec; x: number; y: number }[] = [];
  private troopers = new Map<number, TrooperRec>();
  private trooperList: TrooperRec[] = [];
  /** What fell in the packet being read. */
  private fallen: Fallen[] = [];
  /** What can still pay souls, oldest first. */
  private payers: Payer[] = [];
  /** The orbs in the air that a Sinner's Sacrifice threw, with the life of it they came from. */
  private sinnerOrbs = new Map<number, { entity: Entity; life: Payer["life"] & {} }>();
  private campTimes: (number | null)[] = [];
  private campTimers: [number, number][][] = [];
  private pauses: [number, number][] = [];
  private pausedAt: number | null = null;
  private started = false;
  private post = new Map<string, number[][]>();

  constructor(private readonly options: GameStateOptions = {}) {
    this.step = options.step ?? 8;
    this.decoder = new EntityDecoder({
      want: (name) => WANT[name] ?? false,
      created: (e) => this.created(e),
      deleted: (e) => this.deleted(e),
      updated: (e) => this.updated(e),
      messages: {
        [POST_MATCH_DETAILS]: (body) => {
          // The timeline stands without it: a change to the message costs what it alone tells.
          try {
            this.post = readPostMatch(body);
          } catch (err) {
            console.error("Post-match details not read", err);
          }
        },
      },
    });
  }

  /** One broadcast fragment: the setup, a full snapshot or a delta. */
  fragment(bytes: Uint8Array) {
    for (const r of readBroadcastFragment(bytes)) this.record(r.command, r.body);
  }

  /** One demo record. Packet bodies are the raw packet bits (a .dem's CDemoPacket.data). */
  record(command: number, body: Uint8Array) {
    if (command === DEM.SendTables) this.decoder.sendTables(body);
    else if (command === DEM.ClassInfo) this.decoder.classInfo(body);
    else if (command === DEM.Packet || command === DEM.SignonPacket) {
      this.decoder.packet(body);
      if (command === DEM.Packet) this.afterPacket();
    }
  }

  // ---- entities coming and going

  private trackingOf(e: Entity): Tracking | null {
    let t = this.tracking.get(e.classId);
    if (t === undefined) {
      t = TRACK[e.className] ?? null;
      this.tracking.set(e.classId, t);
    }
    if (!t) return null;
    return typeof t === "function" ? t(subclassName(e.state.get("m_nSubclassID"))) : t;
  }

  private created(e: Entity) {
    switch (e.className) {
      case "CCitadelGameRulesProxy":
        this.rules = e;
        return;
      case "CCitadelPlayerController":
        this.controllers.add(e);
        return;
      case "CCitadelTeam":
        this.teams.add(e);
        return;
      case "CNPC_Trooper":
        this.trooper(e);
        return;
      case "CCitadelZipLineNode":
        this.zipNode(e);
        return;
      case "CCitadel_PickupItemSpawner": {
        const at = position(e.state);
        if (!at) return;
        const rec: SpawnerRec = { entity: e, x: Math.round(at[0]), y: Math.round(at[1]), z: Math.round(at[2]), next: [], lastNext: null, drops: [], active: false };
        this.spawners.set(e.index, rec);
        this.spawnerList.push(rec);
        this.spawner(rec);
        return;
      }
      case "CCitadel_Pickup_Modifier":
        this.pickups.add(e);
        return;
      case "CItemXP": {
        const at = position(e.state);
        if (!at) return;
        for (const live of this.live.values()) {
          const o = live.obj;
          if (o.kind !== "sinner" || !live.open || Math.abs(o.x - at[0]) > 200 || Math.abs(o.y - at[1]) > 200) continue;
          this.sinnerOrbs.set(e.index, { entity: e, life: o.lives[o.lives.length - 1]! });
          break;
        }
        return;
      }
    }
    const track = this.trackingOf(e);
    if (!track) return;
    const at = position(e.state);
    if (!at) return;
    const sub = subclassName(e.state.get("m_nSubclassID"));
    const x = Math.round(at[0]);
    const y = Math.round(at[1]);
    const z = Math.round(at[2]);
    // A box spot is its place alone: what stands on it can change from one respawn to the next (the winter
    // event's three presents take turns on every crate spot), and it is still the one spot with the one timer.
    const box = track.kind === "crate" || track.kind === "tough_crate" || track.kind === "statue";
    const key = box ? `${track.kind}|${x},${y},${z}` : `${track.kind}|${sub ?? e.className}|${x},${y},${z}`;
    let obj = this.objects.get(key);
    if (!obj) {
      obj = { kind: track.kind, x, y, z, lives: [], hp: [], track };
      if (sub) obj.sub = sub;
      const team = teamOf(e.state.get("m_iTeamNum"));
      if (team !== null) obj.team = team;
      const lane = num(e.state.get("m_iLane"));
      if (lane > 0) obj.lane = lane;
      this.objects.set(key, obj);
    }
    const live: Live = { obj, entity: e, open: false, lastHp: null, lastMax: null };
    this.live.set(e.index, live);
    if (track.hp) this.hpWatch.add(live);
    // A full snapshot after a gap lists what is already there: the same life goes on.
    const lastLife = obj.lives[obj.lives.length - 1];
    if (lastLife && lastLife[1] === this.decoder.tick) {
      lastLife[1] = null;
      lastLife[2] = null;
      live.open = true;
    } else if (this.isUp(e)) {
      obj.lives.push([this.decoder.tick, null, null, 0]);
      live.open = true;
    }
  }

  private isUp(e: Entity) {
    const life = e.state.get("m_lifeState");
    return life === undefined || life === 0;
  }

  /** A bridge buff spot: a drop starts when m_bPowerupActive turns on and ends when someone takes it. */
  private spawner(s: SpawnerRec) {
    const active = s.entity.state.get("m_bPowerupActive") === true;
    if (active === s.active) return;
    s.active = active;
    const tick = this.decoder.tick;
    if (!active) {
      const drop = s.drops[s.drops.length - 1];
      if (drop && drop[1] === null) {
        drop[1] = tick;
        drop[2] ||= this.buffOn(s);
        drop[3] = this.nearest(s);
      }
      return;
    }
    s.drops.push([tick, null, this.buffOn(s), null]);
  }

  /** Which buff sits on a spot: the pickup standing there, whose subclass is "<buff>_powerup_pickup". */
  private buffOn(s: SpawnerRec) {
    let buff = "";
    for (const p of this.pickups) {
      const at = position(p.state);
      if (!at || Math.abs(at[0] - s.x) > 200 || Math.abs(at[1] - s.y) > 200) continue;
      buff = subclassName(p.state.get("m_nSubclassID"))?.replace(/_powerup_pickup$/, "") ?? buff;
    }
    return buff;
  }

  private updated(e: Entity) {
    const live = this.live.get(e.index);
    if (!live) {
      const spawner = this.spawners.get(e.index);
      if (spawner?.entity === e) this.spawner(spawner);
      else if (e.className === "CNPC_Trooper") this.trooperFell(e, false);
      return;
    }
    if (live.entity !== e || !live.obj.track.dies) return;
    const up = this.isUp(e) && !(live.obj.track.hp && num(e.state.get("m_iHealth"), 1) <= 0);
    if (up === live.open) return;
    if (up) live.obj.lives.push([this.decoder.tick, null, null, 0]);
    else this.close(live);
    live.open = up;
  }

  private deleted(e: Entity) {
    if (e.className === "CItemXP") {
      const at = position(e.state);
      if (at) this.popped.push({ team: teamOf(e.state.get("m_iTeamNum")), x: Math.round(at[0]), y: Math.round(at[1]) });
      const thrown = this.sinnerOrbs.get(e.index);
      if (thrown?.entity === e) {
        this.sinnerOrbs.delete(e.index);
        if (at) this.payers.push({ pays: "orb", source: SOURCE.sinner, tick: this.decoder.tick, x: Math.round(at[0]), y: Math.round(at[1]), team: null, by: null, paid: new Set(), weight: 1, life: thrown.life });
      }
      return;
    }
    if (e === this.rules) this.rules = null;
    if (this.controllers.delete(e) || this.pickups.delete(e) || this.teams.delete(e)) return;
    if (e.className === "CNPC_Trooper") {
      this.trooperFell(e, true);
      return;
    }
    const spawner = this.spawners.get(e.index);
    if (spawner?.entity === e) this.spawners.delete(e.index);
    const live = this.live.get(e.index);
    if (!live || live.entity !== e) return;
    if (live.open) this.close(live);
    this.live.delete(e.index);
    this.hpWatch.delete(live);
  }

  private close(live: Live) {
    const life = live.obj.lives[live.obj.lives.length - 1];
    if (!life || life[1] !== null) return;
    const tick = this.decoder.tick;
    life[1] = tick;
    life[2] = this.nearest(live.obj);
    live.open = false;
    const o = live.obj;
    const farm = o.kind === "neutral" || o.kind === "sinner";
    if (farm || o.kind === "crate" || o.kind === "tough_crate") {
      // A camp creep's tier is in its name; the camp it stands in is only worked out at the end.
      const source = o.kind === "neutral" ? (o.sub?.endsWith("_strong") ? SOURCE.camp3 : o.sub?.endsWith("_normal") ? SOURCE.camp2 : SOURCE.camp1) : SOURCE[o.kind as GsSource];
      const payer: Payer = { pays: o.kind === "sinner" ? "sinner" : farm ? "camp" : "box", source, tick, x: o.x, y: o.y, team: null, by: farm ? null : life[2], paid: new Set(), weight: o.kind === "tough_crate" ? 4 : 1, life };
      this.payers.push(payer);
      // A creep's taker is whoever's last hit it was, found once this packet's last hits are read; nobody's until then.
      if (farm) {
        life[2] = null;
        this.fallen.push({ x: o.x, y: o.y, team: null, payer, taken: false });
      }
    } else if (o.team !== undefined && o.kind !== "patron" && this.started) {
      for (const p of this.players.values()) if (p.team !== o.team) p.rewards.push(tick);
    }
  }

  /** A lane trooper that is down, or gone from the map while it stood. */
  private trooperFell(e: Entity, gone: boolean) {
    const t = this.troopers.get(e.index);
    if (!t || t.entity !== e) return;
    if (gone) this.troopers.delete(e.index);
    if (!t.up || (!gone && this.isUp(e))) return;
    t.up = false;
    const at = position(e.state);
    if (!at) return;
    t.tick = this.decoder.tick;
    t.x = Math.round(at[0]);
    t.y = Math.round(at[1]);
    this.trooperList.push(t);
    const team = (1 - t.wave.team) as GsTeam;
    const payer: Payer = { pays: "trooper", source: SOURCE.trooper, tick: t.tick, x: t.x, y: t.y, team, by: null, paid: new Set(), weight: 1, trooper: t };
    this.fallen.push({ x: t.x, y: t.y, team: t.wave.team, payer, taken: false });
  }

  /** The living hero nearest a spot, within TAKER_RANGE. A guess at who took it, not something the game states. */
  private nearest(at: { x: number; y: number; z: number }): PlayerRec | null {
    let best: PlayerRec | null = null;
    let bestD = TAKER_RANGE * TAKER_RANGE;
    for (const p of this.players.values()) {
      if (!p.at || !p.alive) continue;
      const d = (p.at[0] - at.x) ** 2 + (p.at[1] - at.y) ** 2 + (p.at[2] - at.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  private zipNode(e: Entity) {
    const lane = num(e.state.get("m_iPrimaryLane"));
    const at = position(e.state);
    if (lane <= 0 || !at) return;
    let rec = this.lanes.get(lane);
    if (!rec) this.lanes.set(lane, (rec = { lane, nodes: new Map(), path: [], lengths: [], front: new Array<number>(this.seconds).fill(-1), at: -1 }));
    const along = Math.round(num(e.state.get("m_flCumulativeDistance")));
    if (rec.nodes.has(along)) return;
    rec.nodes.set(along, [Math.round(at[0]), Math.round(at[1])]);
    rec.path = []; // laid out again when next asked for
  }

  /** Moves each lane's front: the foremost trooper of a side pushes it on, and it holds until the other side's push it back. */
  private sampleLanes() {
    for (const l of this.lanes.values()) {
      if (!l.path.length) {
        l.path = [...l.nodes].sort(([a], [b]) => a - b).map(([, at]) => at);
        if (l.path[0]![1] > l.path[l.path.length - 1]![1]) l.path.reverse();
        l.lengths = pathLengths(l.path);
      }
      let south = -1;
      let north = Infinity;
      for (const wave of this.openWaves) {
        if (wave.lane !== l.lane) continue;
        for (const e of wave.members) {
          if (this.decoder.entities.get(e.index) !== e || !this.isUp(e)) continue;
          const at = position(e.state);
          if (!at) continue;
          const d = alongPath(l.path, l.lengths, at[0], at[1]);
          if (wave.team === 0) south = Math.max(south, d);
          else north = Math.min(north, d);
        }
      }
      if (south >= 0 || north < Infinity) {
        if (l.at < 0) l.at = l.lengths[l.lengths.length - 1]! / 2;
        if (south >= north) l.at = (south + north) / 2;
        else l.at = Math.min(north, Math.max(south, l.at));
      }
      l.front.push(Math.round(l.at));
    }
  }

  private trooper(e: Entity) {
    const team = teamOf(e.state.get("m_iTeamNum"));
    const lane = num(e.state.get("m_iLane"));
    if (team === null || lane <= 0) return;
    const key = team * 64 + lane;
    let wave = this.waves.get(key);
    if (!wave || this.decoder.tick - wave.made > WAVE_WINDOW_S * this.tps) {
      wave = { team, lane, made: this.decoder.tick, from: null, members: [], x: [], y: [], n: [] };
      this.waves.set(key, wave);
      this.openWaves.add(wave);
      this.waveList.push(wave);
    }
    wave.members.push(e);
    this.troopers.set(e.index, { entity: e, wave, up: true, tick: 0, x: 0, y: 0, by: null, souls: 0 });
  }

  // ---- sampling

  private afterPacket() {
    const tick = this.decoder.tick;
    if (tick <= 0) return;
    this.first ??= tick;
    if (tick < this.last) return;
    this.last = tick;
    const popped = this.popped;
    this.popped = [];

    const rules = this.rules?.state;
    const paused = rules?.get("m_pGameRules.m_bGamePaused") === true;
    if (paused && this.pausedAt === null) this.pausedAt = tick;
    else if (!paused && this.pausedAt !== null) {
      this.pauses.push([this.pausedAt, tick]);
      this.pausedAt = null;
    }

    // Deaths, denies and last hits, to the tick.
    const fallen = this.fallen;
    this.fallen = [];
    const seen = new Set<PlayerRec>();
    for (const c of this.controllers) {
      const p = this.playerOf(c);
      if (!p || seen.has(p)) continue;
      seen.add(p);
      const far = (o: { x: number; y: number }) => (p.at ? (o.x - p.at[0]) ** 2 + (o.y - p.at[1]) ** 2 : 0);
      const denied = num(c.state.get("m_iDenies"));
      if (p.denied !== null && denied > p.denied) {
        const orbs = popped.filter((o) => o.team === p.team).sort((a, b) => far(a) - far(b));
        for (let i = 0; i < denied - p.denied; i++) {
          const at = orbs[i] ?? (p.at ? { x: Math.round(p.at[0]), y: Math.round(p.at[1]) } : null);
          if (!at) continue;
          this.denies.push({ tick, by: p, x: at.x, y: at.y });
          this.payers.push({ pays: "deny", source: SOURCE.deny, tick, x: at.x, y: at.y, team: p.team, by: p, paid: new Set(), weight: 1 });
        }
      }
      p.denied = denied;
      // A last hit lands on the tick its unit falls: the nearest of this packet's that could be theirs.
      const lastHits = num(c.state.get("m_iLastHits"));
      if (p.lastHits !== null && lastHits > p.lastHits) {
        const theirs = fallen.filter((f) => !f.taken && f.team !== p.team).sort((a, b) => far(a) - far(b));
        for (let i = 0; i < lastHits - p.lastHits && i < theirs.length; i++) {
          const f = theirs[i]!;
          f.taken = true;
          f.payer.by = p;
          if (f.payer.life) f.payer.life[2] = p;
          else if (f.payer.trooper) {
            f.payer.trooper.by = p;
            this.payers.push(f.payer);
          }
        }
      }
      p.lastHits = lastHits;
      const kills = num(c.state.get("m_iPlayerKills")) + num(c.state.get("m_iPlayerAssists"));
      if (p.kills !== null) for (let i = p.kills; i < kills; i++) p.bounties.push(tick);
      p.kills = kills;
      const worth = num(c.state.get("m_iGoldNetWorth"));
      if (p.worth !== null && worth !== p.worth && this.started) this.gained(p, worth - p.worth, tick);
      p.worth = worth;
      const alive = c.state.get("m_bAlive") !== false;
      if (alive === p.alive) continue;
      p.alive = alive;
      if (!this.started) continue;
      if (!alive) p.dead.push([tick, null]);
      else {
        const open = p.dead[p.dead.length - 1];
        if (open && open[1] === null) open[1] = tick;
      }
    }

    const move = Math.floor((tick - this.first) / this.step);
    if (this.moves <= move) {
      while (this.moves <= move) this.sampleMoves(this.moves++);
      this.sampleSight(tick);
    }
    const second = Math.floor((tick - this.first) / this.tps);
    while (this.seconds <= second) this.sampleSecond(this.seconds++, tick);
  }

  /**
   * Files a change of a player's net worth under what paid it: a kill or assist of theirs, an objective their
   * side felled, or whatever nearby is still paying out (the latest first, a camp or crate before a trooper).
   */
  private gained(p: PlayerRec, souls: number, tick: number) {
    if (souls < 0) {
      p.gains.push([tick, souls, SOURCE.death]);
      return;
    }
    if (souls <= TRICKLE) {
      p.gains.push([tick, souls, SOURCE.other]);
      return;
    }
    const due = (ticks: number[]) => {
      while (ticks.length && tick - ticks[0]! > BOUNTY_TICKS) ticks.shift();
      return ticks.length > 0;
    };
    // A bounty is far more than a trooper pays, so a small gain next to one is left for what follows.
    if (due(p.rewards) && souls >= 50) {
      p.rewards.shift();
      p.gains.push([tick, souls, SOURCE.objective]);
      return;
    }
    if (due(p.bounties) && souls >= 50) {
      p.bounties.shift();
      p.gains.push([tick, souls, SOURCE.kill]);
      return;
    }
    while (this.payers.length && tick - this.payers[0]!.tick > PAYS.trooper.ticks) this.payers.shift();
    let found: Payer[] = [];
    let rank = Infinity;
    for (let i = this.payers.length - 1; i >= 0; i--) {
      const e = this.payers[i]!;
      const rule = PAYS[e.pays];
      if (tick - e.tick > rule.ticks || (e.team !== null && e.team !== p.team) || (rule.once && e.paid.has(p))) continue;
      const near = p.at ? Math.hypot(p.at[0] - e.x, p.at[1] - e.y) <= rule.range : false;
      if (e.by ? e.by !== p && (e.by.team !== p.team || !near) : !near) continue;
      // What pays at once comes before what pays over a second or two; among those, each of the same kind.
      const r = rule.once ? 0 : 1;
      if (r < rank) {
        rank = r;
        found = [e];
      } else if (r === rank && rule.once && e.pays === found[0]!.pays) found.push(e);
    }
    if (!found.length) {
      p.gains.push([tick, souls, SOURCE.other]);
      return;
    }
    // Several creeps or crates that went together are paid in one sum: shared out by weight.
    const weight = found.reduce((n, e) => n + e.weight, 0);
    const bySource = new Map<number, number>();
    for (const e of found) {
      const each = (souls * e.weight) / weight;
      e.paid.add(p);
      if (e.life) e.life[3] += each;
      if (e.trooper) e.trooper.souls += each;
      bySource.set(e.source, (bySource.get(e.source) ?? 0) + each);
    }
    let left = souls;
    const sources = [...bySource];
    sources.forEach(([source, part], i) => {
      const n = i === sources.length - 1 ? left : Math.round(part);
      left -= n;
      p.gains.push([tick, n, source]);
    });
  }

  private playerOf(c: Entity): PlayerRec | null {
    const team = teamOf(c.state.get("m_iTeamNum"));
    if (team === null) return null;
    const steam = c.state.get("m_steamID");
    const account = typeof steam === "bigint" ? Number(steam & 0xffffffffn) : num(steam) % 4294967296;
    const slot = num(c.state.get("m_unLobbyPlayerSlot"));
    // Bots have no Steam ID; their lobby slot tells them apart.
    const key = account ? `a${account}` : `s${slot}`;
    let p = this.players.get(key);
    if (!p) {
      const stats = {} as Record<GsStat, number[]>;
      for (const s of GS_STATS) stats[s] = new Array<number>(this.seconds).fill(0);
      p = { key, team, account, name: "", hero: 0, lane: 0, slot, seat: c.index, from: this.moves, x: [], y: [], z: [], yaw: [], stats, dead: [], alive: true, pawn: -1, seen: [], denied: null, lastHits: null, worth: null, kills: null, bounties: [], rewards: [], gains: [], items: [], skills: [], imbues: [], at: null };
      this.players.set(key, p);
    }
    p.team = team;
    p.slot = slot;
    p.seat = c.index;
    const name = c.state.get("m_iszPlayerName");
    if (typeof name === "string" && name) p.name = name;
    const hero = num(c.state.get("m_nHeroID"));
    if (hero) p.hero = hero;
    const lane = num(c.state.get("m_nOriginalLaneAssignment")) || num(c.state.get("m_nAssignedLane"));
    if (lane > 0) p.lane = lane;
    return p;
  }

  private sampleMoves(index: number) {
    for (const c of this.controllers) {
      const p = this.playerOf(c);
      if (!p) continue;
      this.sampleBuild(p, c.state);
      // A handle is the entity index in its low 14 bits, a serial number above (0xFFFFFF: none).
      const pawn = this.decoder.entities.get(num(c.state.get("m_hHeroPawn"), 0x3fff) & 0x3fff);
      const at = pawn?.className === "CCitadelPlayerPawn" ? position(pawn.state) : null;
      if (at) {
        p.at = at;
        p.pawn = pawn!.index;
        const angles = pawn!.state.get("m_angEyeAngles");
        const yaw = Array.isArray(angles) ? (((num(angles[1]) % 360) + 360) % 360) : 0;
        if (!p.x.length) p.from = index;
        p.x.push(Math.round(at[0]));
        p.y.push(Math.round(at[1]));
        p.z.push(Math.round(at[2]));
        p.yaw.push(Math.round((yaw * 256) / 360) & 255);
      } else if (p.x.length) {
        // No pawn for a moment (a reconnect): stay put.
        const i = p.x.length - 1;
        p.x.push(p.x[i]!);
        p.y.push(p.y[i]!);
        p.z.push(p.z[i]!);
        p.yaw.push(p.yaw[i]!);
      }
    }
    // A player whose controller is gone (left the match) keeps their last spot too.
    for (const p of this.players.values()) {
      const want = index + 1 - p.from;
      while (p.x.length && p.x.length < want) {
        const i = p.x.length - 1;
        p.x.push(p.x[i]!);
        p.y.push(p.y[i]!);
        p.z.push(p.z[i]!);
        p.yaw.push(p.yaw[i]!);
      }
    }
  }

  /** Files who came into or went out of the other side's view since last looked at. */
  private sampleSight(tick: number) {
    const inView = new Set<PlayerRec>();
    const byPawn = new Map<number, PlayerRec>();
    for (const p of this.players.values()) if (p.pawn >= 0) byPawn.set(p.pawn, p);
    for (const e of this.teams) {
      const team = teamOf(e.state.get("m_iTeamNum"));
      if (team === null) continue;
      for (let i = 0, n = num(e.state.get("m_vecFOWEntities")); i < n; i++) {
        // The index comes as a signed number would, doubled (-1: nothing).
        const p = byPawn.get(num(e.state.get(sightField(i, "m_nEntIndex")), 1) / 2);
        if (p && p.team !== team && p.alive && e.state.get(sightField(i, "m_bVisibleOnMap")) === true) inView.add(p);
      }
    }
    for (const p of this.players.values()) {
      const last = p.seen[p.seen.length - 1];
      const open = last !== undefined && last[1] === null;
      if (inView.has(p) === open) continue;
      if (open) last[1] = tick;
      else p.seen.push([tick, null]);
    }
  }

  /** Files what changed in a player's items and abilities since last looked at. */
  private sampleBuild(p: PlayerRec, state: Entity["state"]) {
    const tick = this.decoder.tick;
    const held = new Set<number>();
    for (let i = 0, n = num(state.get("m_vecUpgrades")); i < n; i++) {
      const id = num(state.get(`m_vecUpgrades.${i}`));
      if (id) held.add(id);
    }
    const had = p.items.filter((i) => i[1] === null);
    let come = [...held].filter((id) => !had.some((i) => i[2] === id));
    for (const item of had) {
      if (held.has(item[2])) continue;
      // A purchase taken back in the shop never was: what it was built from is held again, or it is gone within seconds.
      const from = p.items.filter((i) => i[3] === item[2] && i[1] === item[0] && come.includes(i[2]));
      if (from.length || (!come.length && tick - item[0] < UNDO_S * this.tps)) {
        p.items.splice(p.items.indexOf(item), 1);
        for (const i of from) [i[1], i[3]] = [null, 0];
        come = come.filter((id) => !from.some((i) => i[2] === id));
        continue;
      }
      item[1] = tick;
      item[3] = come[0] ?? 0;
    }
    for (const id of come) p.items.push([tick, null, id, 0]);

    for (let i = 0, n = num(state.get("m_vecAbilityUpgradeState")); i < n; i++) {
      const id = num(state.get(`m_vecAbilityUpgradeState.${i}.m_ItemID`));
      const bits = (num(state.get(`m_vecAbilityUpgradeState.${i}.m_nUpgradeInfo`)) >>> 16) & 15;
      for (let tier = 0; tier < 4; tier++) if (id && bits & (1 << tier) && !p.skills.some((s) => s[1] === id && s[2] === tier)) p.skills.push([tick, id, tier]);
    }
    // The list's own length reads 0 here whatever is in it, so its entries are read until they stop.
    for (let i = 0; ; i++) {
      const item = num(state.get(`m_vecImbuements.${i}.m_SourceItemID`));
      const ability = num(state.get(`m_vecImbuements.${i}.m_vecImbuedAbilities.0`));
      if (!item || !ability) break;
      const last = p.imbues.filter((x) => x[1] === item).at(-1);
      if (last?.[2] !== ability) p.imbues.push([tick, item, ability]);
    }
  }

  private sampleSecond(index: number, tick: number) {
    const rules = this.rules?.state;
    if (rules) {
      const start = num(rules.get("m_pGameRules.m_flGameStartTime"));
      if (start > 0 && tick / this.tps >= start) this.started = true;
      const camps = num(rules.get("m_pGameRules.m_vecNeutralCampNextSpawnTimes"));
      for (let i = 0; i < camps; i++) {
        const v = rules.get(`m_pGameRules.m_vecNeutralCampNextSpawnTimes.${i}`);
        if (typeof v !== "number" || v === this.campTimes[i]) continue;
        this.campTimes[i] = v;
        (this.campTimers[i] ??= []).push([tick, v]);
      }
    }

    const seen = new Set<PlayerRec>();
    for (const c of this.controllers) {
      const p = this.playerOf(c);
      if (!p || seen.has(p)) continue;
      seen.add(p);
      for (const s of GS_STATS) p.stats[s].push(num(c.state.get(STAT_FIELD[s])));
    }
    for (const p of this.players.values()) {
      if (seen.has(p)) continue;
      for (const s of GS_STATS) p.stats[s].push(p.stats[s][index - 1] ?? 0);
    }

    for (const live of this.hpWatch) {
      if (!live.open) continue;
      const hp = num(live.entity.state.get("m_iHealth"));
      const max = num(live.entity.state.get("m_iMaxHealth"));
      if (hp === live.lastHp && max === live.lastMax) continue;
      live.lastHp = hp;
      live.lastMax = max;
      live.obj.hp.push([tick, hp, max]);
    }

    for (const s of this.spawners.values()) {
      const next = s.entity.state.get("m_tNextDropTime");
      if (typeof next === "number" && next !== s.lastNext) {
        s.lastNext = next;
        s.next.push([tick, next]);
      }
      // The buff's subclass can land a moment after the spot turns on.
      const drop = s.drops[s.drops.length - 1];
      if (drop && drop[1] === null && !drop[2]) drop[2] = this.buffOn(s);
    }

    this.sampleLanes();
    for (const wave of this.openWaves) {
      let x = 0;
      let y = 0;
      let n = 0;
      for (const e of wave.members) {
        if (this.decoder.entities.get(e.index) !== e || !this.isUp(e)) continue;
        const at = position(e.state);
        if (!at) continue;
        x += at[0];
        y += at[1];
        n++;
      }
      if (n === 0) {
        if (tick - wave.made > WAVE_WINDOW_S * this.tps) this.openWaves.delete(wave);
        if (wave.from !== null) wave.n.push(0), wave.x.push(wave.x[wave.x.length - 1]!), wave.y.push(wave.y[wave.y.length - 1]!);
        continue;
      }
      wave.from ??= tick;
      wave.x.push(Math.round(x / n));
      wave.y.push(Math.round(y / n));
      wave.n.push(n);
    }
  }

  // ---- the file

  finish(): GameState {
    if (this.first === null) throw new Error("The recording has no game packets.");
    const tick = this.last;
    if (this.pausedAt !== null) this.pauses.push([this.pausedAt, tick]);
    const rules = this.rules?.state;
    const startTime = num(rules?.get("m_pGameRules.m_flGameStartTime"));
    const startClock = this.started && startTime > 0 ? startTime : null;
    const toClock = (time: number) => (time < 0 ? -1 : Math.round((time - (startClock ?? 0)) * 10) / 10);
    const mins = rules?.get("m_pGameRules.m_vMinimapMins");
    const maxs = rules?.get("m_pGameRules.m_vMinimapMaxs");
    const bounds: GameState["bounds"] = Array.isArray(mins) && Array.isArray(maxs) ? [num(mins[0]), num(mins[1]), num(maxs[0]), num(maxs[1])] : [-10752, -10752, 10752, 10752];

    const players = [...this.players.values()].filter((p) => p.x.length > 0).sort((a, b) => a.team - b.team || a.slot - b.slot);
    // What matched nothing but came to most of a side at one moment was a reward they shared.
    for (const team of [0, 1]) {
      const loose = players.flatMap((p) => (p.team === team ? p.gains.filter((g) => g[2] === SOURCE.other && g[1] >= SHARED_MIN).map((gain) => ({ p, gain })) : [])).sort((a, b) => a.gain[0] - b.gain[0]);
      let from = 0;
      loose.forEach((g, i) => {
        while (g.gain[0] - loose[from]!.gain[0] > SHARED_TICKS) from++;
        const with_ = new Set<PlayerRec>();
        for (let j = from; j < loose.length && loose[j]!.gain[0] - g.gain[0] <= SHARED_TICKS; j++) with_.add(loose[j]!.p);
        if (with_.size >= 4) (g as { shared?: boolean }).shared = true;
        void i;
      });
      for (const g of loose) if ((g as { shared?: boolean }).shared) g.gain[2] = SOURCE.objective;
    }
    const slot = new Map(players.map((p, i) => [p, i]));
    const outPlayers: GsPlayer[] = players.map((p) => {
      const stats = {} as Record<GsStat, number[]>;
      for (const s of GS_STATS) stats[s] = delta(p.stats[s]);
      return { team: p.team, account_id: p.account, name: p.name, hero_id: p.hero, lane: p.lane, seat: p.seat, from: p.from, x: delta(p.x), y: delta(p.y), z: delta(p.z), yaw: delta(p.yaw), stats, dead: p.dead, seen: p.seen, gains: p.gains, items: p.items, skills: p.skills, imbues: p.imbues, post: this.post.get(p.key) ?? [] };
    });

    // Camps: the game's timer slots, each with the creeps that stand nearest it.
    const campCount = num(rules?.get("m_pGameRules.m_vecNeutralCampTimerOrigins"));
    const camps: (GsCamp & { used: boolean })[] = [];
    for (let i = 0; i < campCount; i++) {
      const at = rules?.get(`m_pGameRules.m_vecNeutralCampTimerOrigins.${i}`);
      if (!Array.isArray(at)) continue;
      const mid = rules?.get(`m_pGameRules.m_vecNeutralCampTimerIsMidBoss.${i}`) === true;
      // Unlike the other timers these already count on the match clock (a camp cleared at 10:14 reads 914 for 15:14).
      const timer = (this.campTimers[i] ?? []).map(([t, v]): [number, number] => [t, v < 0 ? -1 : Math.round(v * 10) / 10]);
      camps.push({ x: Math.round(num(at[0])), y: Math.round(num(at[1])), z: Math.round(num(at[2])), tier: mid ? "mid" : 1, timer, used: mid && timer.length > 0 });
    }
    const campNear = (o: ObjRec) => {
      let best = -1;
      let bestD = 900 * 900;
      camps.forEach((c, i) => {
        if (c.tier === "mid") return;
        const d = (c.x - o.x) ** 2 + (c.y - o.y) ** 2 + ((c.z - o.z) * 2) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      return best;
    };

    const objects: GsObject[] = [];
    for (const o of this.objects.values()) {
      if (!o.lives.length) continue;
      const out: GsObject = { kind: o.kind, x: o.x, y: o.y, z: o.z, lives: o.lives.map(([from, to, by, souls]) => [from, to, by ? (slot.get(by) ?? -1) : -1, Math.round(souls)]) };
      if (o.sub) out.sub = o.sub;
      if (o.team !== undefined) out.team = o.team;
      if (o.lane !== undefined) out.lane = o.lane;
      if (o.track.hp && o.hp.length) out.hp = o.hp;
      if (o.kind === "neutral" || o.kind === "sinner") {
        const camp = campNear(o);
        if (camp >= 0) {
          out.camp = camp;
          const c = camps[camp]!;
          c.used = true;
          const tier = o.kind === "sinner" ? "vault" : o.sub?.endsWith("_strong") ? 3 : o.sub?.endsWith("_normal") ? 2 : 1;
          if (tier === "vault" || c.tier === "vault") c.tier = "vault";
          else if (typeof c.tier === "number" && tier > c.tier) c.tier = tier;
        }
      }
      objects.push(out);
    }
    // Drop the timer slots nothing ever stood at, and point the objects at what is left.
    const campIndex = new Map<number, number>();
    const outCamps: GsCamp[] = [];
    camps.forEach((c, i) => {
      if (!c.used) return;
      campIndex.set(i, outCamps.length);
      outCamps.push({ x: c.x, y: c.y, z: c.z, tier: c.tier, timer: c.timer });
    });
    for (const o of objects) if (o.camp !== undefined) o.camp = campIndex.get(o.camp)!;

    const kept = this.waveList.filter((w) => w.from !== null && w.n.length > 1);
    const waves: GsWave[] = kept.map((w) => ({ team: w.team, lane: w.lane, from: w.from!, x: delta(w.x), y: delta(w.y), n: delta(w.n) }));
    const waveIndex = new Map(kept.map((w, i) => [w, i]));
    const troopers = this.trooperList.filter((t) => waveIndex.has(t.wave)).map((t): GsTrooper => [t.tick, waveIndex.get(t.wave)!, t.x, t.y, t.by ? (slot.get(t.by) ?? -1) : -1, Math.round(t.souls)]);
    const spawners: GsSpawner[] = this.spawnerList.map((s) => ({
      x: s.x,
      y: s.y,
      z: s.z,
      next: s.next.map(([t, v]): [number, number] => [t, toClock(v)]),
      drops: s.drops.map(([from, to, buff, by]) => [from, to, buff, by ? (slot.get(by) ?? -1) : -1]),
    }));

    const lanes: GsLane[] = [...this.lanes.values()].filter((l) => l.path.length > 1).sort((a, b) => a.lane - b.lane).map((l) => ({ lane: l.lane, path: l.path, front: delta(l.front) }));
    const denies = this.denies.filter((d) => slot.has(d.by)).map((d): GsDeny => [d.tick, slot.get(d.by)!, d.x, d.y]);

    return {
      v: GAME_STATE_VERSION,
      match_id: this.options.matchId ?? (num(rules?.get("m_pGameRules.m_unMatchID")) || null),
      map: "dl_midtown",
      bounds,
      tps: this.tps,
      first: this.first,
      last: tick,
      start_clock: startClock,
      pauses: this.pauses,
      winner: teamOf(rules?.get("m_pGameRules.m_iWinningTeam")),
      step: this.step,
      players: outPlayers,
      objects,
      camps: outCamps,
      spawners,
      waves,
      lanes,
      denies,
      troopers,
    };
  }
}
