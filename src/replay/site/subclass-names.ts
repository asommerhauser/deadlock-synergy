// Names of the game's unit, crate and pickup definitions (the keys of scripts/npc_units.vdata, misc.vdata and
// generic_data.vdata in the game's pak01), read from the game files on 2026-12-22. An entity in a demo only says
// which one it is by m_nSubclassID, the MurmurHash2 of the name (subclassId below); this list turns the number
// back into the name, which is how a camp creep's size or a pickup's buff is known. A name missing here just
// leaves that object without its `sub` (lib/game-state.ts falls back on the entity's class).
export const SUBCLASS_NAMES = [
  "alt_npc_boss_tier1", "alt_npc_boss_tier2", "alt_npc_boss_tier2_weak", "alt_npc_boss_tier3", "ammo_permanent_pickup", "ammo_permanent_pickup_lv2",
  "ammo_permanent_pickup_lv3", "big_gold_pickup", "bulletresist_permanent_pickup", "bulletresist_permanent_pickup_lv2", "bulletresist_permanent_pickup_lv3",
  "casting_pickup", "casting_powerup_pickup", "cd_permanent_pickup", "cd_permanent_pickup_lv2", "cd_permanent_pickup_lv3", "change_team_powerup_pickup",
  "citadel_breakable_bell_chinatown", "citadel_breakable_item_container", "citadel_breakable_jar_01", "citadel_breakable_lion_statue", "citadel_breakable_prop",
  "citadel_breakable_prop_base", "citadel_breakable_prop_box_multi", "citadel_breakable_prop_candy_cauldron", "citadel_breakable_prop_drop_gold",
  "citadel_breakable_prop_drop_powerups", "citadel_breakable_prop_parade_float_box", "citadel_breakable_prop_pumpkin01", "citadel_breakable_prop_pumpkin02",
  "citadel_breakable_prop_pumpkin03", "citadel_breakable_prop_pumpkin04", "citadel_breakable_prop_punchable_troll", "citadel_breakable_prop_tough_crate",
  "citadel_breakable_prop_tough_crate_xmaspresent", "citadel_breakable_prop_vase", "citadel_breakable_prop_wooden_crate", "citadel_breakable_prop_xmaspresent01",
  "citadel_breakable_prop_xmaspresent02", "citadel_breakable_prop_xmaspresent03", "citadel_breakable_sake_barrel", "citadel_breakable_wooden_crate_02",
  "citadel_breakable_wooden_crate_03", "citadel_item_koth_spawner", "citadel_item_pickup", "citadel_item_pickup_idol", "citadel_item_pickup_rejuv",
  "citadel_item_powerup_spawner", "citadel_item_powerup_spawner_bounty_runes", "citadel_koth_cashin", "citadel_pickup_gold", "citadel_pickup_modifier",
  "destroyable_building", "dropped_soul_orb", "firerate_permanent_pickup", "firerate_permanent_pickup_lv2", "firerate_permanent_pickup_lv3", "gun_powerup_pickup",
  "gunpower_pickup", "hp_permanent_pickup", "hp_permanent_pickup_lv2", "hp_permanent_pickup_lv3", "modifier_permanent_pickup", "movement_pickup",
  "movement_powerup_pickup", "movespeed_permanent_pickup", "movespeed_permanent_pickup_lv2", "movespeed_permanent_pickup_lv3", "neutral_barrel_01_normal",
  "neutral_barrel_01_strong", "neutral_barrel_01_weak", "neutral_barrel_02_normal", "neutral_barrel_02_strong", "neutral_barrel_02_weak", "neutral_camp_strong",
  "neutral_camp_weak", "neutral_dock_creature_normal", "neutral_dock_creature_strong", "neutral_dock_creature_weak", "neutral_drain_creature_normal",
  "neutral_drain_creature_strong", "neutral_drain_creature_weak", "neutral_lantern_normal", "neutral_lantern_strong", "neutral_lantern_weak", "neutral_library_normal",
  "neutral_library_strong", "neutral_library_weak", "neutral_mushroom_normal", "neutral_mushroom_strong", "neutral_mushroom_weak", "neutral_park_watcher_normal",
  "neutral_park_watcher_strong", "neutral_park_watcher_weak", "neutral_plant_normal", "neutral_plant_strong", "neutral_plant_weak", "neutral_rooftop_pigeon_normal",
  "neutral_rooftop_pigeon_strong", "neutral_rooftop_pigeon_weak", "neutral_sinners_sacrifice", "neutral_specimen_normal", "neutral_specimen_strong",
  "neutral_specimen_weak", "neutral_street_trash_normal", "neutral_street_trash_strong", "neutral_street_trash_weak", "neutral_theater_normal", "neutral_theater_strong",
  "neutral_theater_weak", "neutral_trooper_normal", "neutral_trooper_strong", "neutral_trooper_weak", "neutral_underground_normal", "neutral_underground_strong",
  "neutral_underground_weak", "npc_barrack_boss", "npc_barrack_boss_amber", "npc_barrack_boss_sapphire", "npc_base_defense_sentry", "npc_boss_tier1", "npc_boss_tier2",
  "npc_boss_tier2_weak", "npc_boss_tier3", "npc_neutral_sinners_sacrifice", "npc_super_neutral", "npc_trooper", "npc_trooper_boss", "npc_trooper_neutral",
  "range_permanent_pickup", "range_permanent_pickup_lv2", "range_permanent_pickup_lv3", "refresh_powerup_pickup", "small_gold_pickup", "souls_powerup_pickup",
  "spirit_permanent_pickup", "spirit_permanent_pickup_lv2", "spirit_permanent_pickup_lv3", "spiritresist_permanent_pickup", "spiritresist_permanent_pickup_lv2",
  "spiritresist_permanent_pickup_lv3", "survival_pickup", "survival_powerup_pickup", "trooper_medic", "trooper_melee", "trooper_normal", "wp_permanent_pickup",
  "wp_permanent_pickup_lv2", "wp_permanent_pickup_lv3",
];

/** Valve's CUtlStringToken: MurmurHash2 of the lower-cased name, seed 0x31415926. */
export function subclassId(name: string): number {
  const data = new TextEncoder().encode(name.toLowerCase());
  const m = 0x5bd1e995;
  let h = (0x31415926 ^ data.length) >>> 0;
  let i = 0;
  for (; i + 4 <= data.length; i += 4) {
    let k = (data[i]! | (data[i + 1]! << 8) | (data[i + 2]! << 16) | (data[i + 3]! << 24)) >>> 0;
    k = Math.imul(k, m) >>> 0;
    k ^= k >>> 24;
    k = Math.imul(k, m) >>> 0;
    h = (Math.imul(h, m) ^ k) >>> 0;
  }
  const left = data.length - i;
  if (left === 3) h ^= data[i + 2]! << 16;
  if (left >= 2) h ^= data[i + 1]! << 8;
  if (left >= 1) h = Math.imul((h ^ data[i]!) >>> 0, m) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, m) >>> 0;
  h ^= h >>> 15;
  return h >>> 0;
}

const BY_ID = new Map(SUBCLASS_NAMES.map((name) => [subclassId(name), name]));

export const subclassName = (id: unknown): string | undefined => (typeof id === "number" ? BY_ID.get(id >>> 0) : undefined);
