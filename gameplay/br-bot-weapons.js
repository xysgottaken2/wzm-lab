// Called by Lab when it creates a local lobby. Use the server's game clock.
function installBattleRoyaleBotWeapons(base, maxClients = 32) {
  const at = offset => base.add(offset);
  const bind = (offset, result, args) => new NativeFunction(at(offset), result, args);
  const weaponMap = bind(0x3f97164, 'pointer', []);
  const weaponHandler = bind(0x3ee98fc, 'pointer', []);
  const grant = bind(0x40ee7c0, 'int', ['pointer', 'pointer', 'pointer', 'int', 'int', 'int']);
  const giveAmmo = bind(0x40ab14c, 'void', ['pointer', 'pointer', 'int', 'int']);
  const equip = bind(0x45a4bfc, 'void', ['pointer', 'pointer', 'pointer', 'pointer']);
  const ammo = bind(0x45b9f58, 'int', ['pointer', 'pointer', 'pointer', 'int']);
  const findSlot = bind(0x45a3d08, 'int', ['pointer', 'pointer', 'pointer']);
  const weaponClass = bind(0x46c5720, 'int', ['pointer', 'int']);
  const resolveWeapon = bind(0x3cf84c4, 'int', ['pointer', 'pointer', 'pointer']);
  const weaponResolver = at(0x566a038);
  const weapon = Memory.alloc(0x60);
  const starterPistol = Memory.allocUtf8String('iw9_pi_golf17_mp');
  const starterGuns = [
    'iw9_pi_golf18_mp', 'iw9_pi_swhiskey_mp', 'iw9_pi_papa220_mp', 'iw9_pi_decho_mp',
    'iw9_ar_mike4_mp', 'iw9_ar_golf3_mp', 'iw9_sm_beta_mp', 'iw9_sm_mpapa5_mp', 'iw9_sm_alpha57_mp'
  ].map(ref => ({ref, name: Memory.allocUtf8String(ref)}));
  const level = at(0x5657e08).readPointer();
  const entities = at(0x56579d0).readPointer();
  const serverClients = at(0x5657e70).readPointer();
  const weaponMapLimit = at(0x5657ea8).readPointer();
  const catalogLimit = at(0xe0aabd0);
  const firearmClasses = new Set([1, 2, 3, 4, 5, 6]);
  const matchMaps = new Set(['mp_mgl_escape4', 'mp_mgl_verdansk']);
  const delay = 15000;
  const weaponStride = 96;
  const inventorySlots = 15;
  const groundedSince = Memory.alloc(maxClients * 4);
  const clearedGroundTimes = new Int32Array(maxClients).fill(-1);
  const settled = Memory.alloc(maxClients);
  const slotConfig = Memory.alloc(Process.pointerSize);
  const starterId = Memory.alloc(4);
  const lastClock = Memory.alloc(4);
  const nextGrant = Memory.alloc(4);
  const commandCopies = Memory.alloc(maxClients * 0x258);
  const clearedSlots = new Uint8Array(maxClients);
  slotConfig.writePointer(NULL);
  let nextCatalogCheck = 0;
  let choices = [];

  function inventoryWeapon(entries, handle) {
    return entries.add(handle * weaponStride + 2);
  }

  function isFirearm(w) {
    const id = w.readU16();
    return id > 0 && id <= catalogLimit.readU32() && firearmClasses.has(weaponClass(w, 0));
  }

  function alreadyArmed(ps, entries) {
    const starterPistolId = starterId.readU32();
    for (let i = 0; i < inventorySlots; i++) {
      const handle = ps.add(0x964 + 2 * i).readU16();
      if (!handle || handle >= weaponMapLimit.readU16()) continue;
      const owned = inventoryWeapon(entries, handle);
      if (owned.readU16() !== starterPistolId && isFirearm(owned)) return true;
    }
    return false;
  }

  function availableWeapons(now) {
    if (choices.length) return choices;
    if (now < nextCatalogCheck) return choices;
    nextCatalogCheck = now + 1000;
    const resolver = weaponResolver.readPointer();
    if (resolver.isNull()) return choices;
    if (resolveWeapon(starterPistol, weapon, resolver)) starterId.writeU32(weapon.readU16());
    // Ask the engine for descriptors directly. Verdansk can load weapon assets
    // before any loot has added those weapons to the server's live weapon map.
    for (const {ref, name} of starterGuns) {
      if (!resolveWeapon(name, weapon, resolver) || !isFirearm(weapon)) continue;
      choices.push({id: weapon.readU16(), ref, descriptor: weapon.readByteArray(0x5e)});
    }
    return choices;
  }

  function clear() {
    groundedSince.writeByteArray(clearedGroundTimes.buffer);
    settled.writeByteArray(clearedSlots);
    choices = [];
    starterId.writeU32(0);
    lastClock.writeS32(-1);
    nextGrant.writeS32(0);
    nextCatalogCheck = 0;
  }

  const resetSchedule = new NativeCallback(clear, 'void', []);
  const grantStarter = new NativeCallback((id, now, ps) => {
    try {
      const map = weaponMap();
      if (map.isNull()) return;
      const entries = map.add(8).readPointer();
      if (entries.isNull()) return;
      const guns = availableWeapons(now);
      if (!guns.length) {
        nextGrant.writeS32(nextCatalogCheck);
        return;
      }
      if (alreadyArmed(ps, entries)) {
        settled.add(id).writeU8(1);
        return;
      }

      const pick = guns[Math.floor(Math.random() * guns.length)];
      // Distribute weapon grants over separate server ticks.
      nextGrant.writeS32(now + 50);
      weapon.writeByteArray(pick.descriptor);
      settled.add(id).writeU8(1);
      if (!grant(ps, ptr(0), weapon, 0, 0, 0) || findSlot(map, ps, weapon) < 0) {
        log('br-bot-starter-rejected', {id, weapon:pick.ref});
        return;
      }
      giveAmmo(ps, weapon, 0, 0);
      equip(map, ps, weapon, weaponHandler());
      const currentEntries = map.add(8).readPointer();
      const activeHandle = ps.add(0xcb8).readU16();
      log('br-bot-starter-weapon', {id, weapon:pick.ref, arsenal:guns.length,
        delayMs:now-groundedSince.add(id * 4).readS32(),
        equipped:inventoryWeapon(currentEntries, activeHandle).readU16() === pick.id,
        rounds:ammo(map, ps, weapon, 0)});
    } catch (error) {
      slotConfig.writePointer(NULL);
      log('br-bot-starter-error', {error:String(error)});
    }
  }, 'void', ['int', 'int', 'pointer']);

  const hooks = new CModule(`
    #include <gum/guminterceptor.h>
    extern const unsigned int *squad_config;
    extern unsigned char settled_slots[];
    extern unsigned char command_copies[];
    extern unsigned int starter_id, catalog_limit;
    extern unsigned short map_limit;
    extern unsigned char *entity_table;
    extern const unsigned char *server_clients[];
    extern int clock_ms, last_clock, next_grant, grounded_since[];
    extern void grant_starter(int, int, unsigned char *);
    extern void reset_schedule(void);
    extern unsigned char *weapon_map(void);
    extern int weapon_class(const unsigned char *, int);
    extern int ammo_count(const void *, const void *, const unsigned char *, int);
    extern void *copy_bytes(void *, const void *, unsigned long);

    static int eligible(const unsigned int *cfg, int id) {
      return cfg && cfg[0] && id > 0 && id < ${maxClients} && (unsigned int)id < cfg[3];
    }

    void on_grant(GumInvocationContext *ic) {
      const unsigned int *cfg = squad_config;
      int id = (int)(long)gum_invocation_context_get_nth_argument(ic, 0);
      if (!eligible(cfg, id)) return;
      int now = clock_ms;
      if (now < last_clock) reset_schedule();
      last_clock = now;
      if (settled_slots[id] || !entity_table) return;
      unsigned int placement = cfg[16 + 8 * id];
      if (placement != 3 && placement != 4) return;

      const unsigned char *entity = entity_table + id * 0x6d8;
      unsigned char *ps = *(unsigned char *const *)(entity + 0x168);
      const unsigned char *client = server_clients[id];
      if (!ps || !client || (placement == 4 && *(const unsigned short *)(ps + 0x3aa) >= 2047) ||
          client[8] < 6 || *(const int *)(entity + 0x1d0) <= 0 ||
          *(const int *)(ps + 0x10) != 0 || ps[0x8824]) {
        grounded_since[id] = -1;
        return;
      }
      if (grounded_since[id] < 0) grounded_since[id] = now;
      if (now - grounded_since[id] >= ${delay} && now >= next_grant) grant_starter(id, now, ps);
    }

    void on_command(GumInvocationContext *ic) {
      const unsigned int *cfg = squad_config;
      if (!cfg) return;
      const unsigned char *entity = gum_invocation_context_get_nth_argument(ic, 0);
      int id = *(const short *)entity;
      if (!eligible(cfg, id) || !settled_slots[id]) return;
      const unsigned char *ps = *(const unsigned char **)(entity + 0x168);
      if (!ps || *(const int *)(entity + 0x1d0) <= 0 || *(const int *)(ps + 0x10) != 0 || ps[0x8824]) return;

      // Preserve valid stock weapon choices. Substitute a carried firearm
      // when the bot requests fists in its normal server command.
      const unsigned char *cmd = gum_invocation_context_get_nth_argument(ic, 1);
      unsigned int requested = *(const unsigned short *)(cmd + 0x38);
      if (requested && (requested > catalog_limit || weapon_class(cmd + 0x38, 0) != 15)) return;
      const unsigned char *map = weapon_map();
      const unsigned char *entries = map ? *(const unsigned char **)(map + 8) : 0;
      if (!entries) return;

      const unsigned char *gun = 0;
      for (int slot = 0; slot < ${inventorySlots}; slot++) {
        unsigned int handle = *(const unsigned short *)(ps + 0x964 + 2 * slot);
        if (!handle || handle >= map_limit) continue;
        const unsigned char *owned = entries + handle * ${weaponStride} + 2;
        unsigned int wid = *(const unsigned short *)owned;
        if (!wid || wid > catalog_limit) continue;
        int type = weapon_class(owned, 0);
        if (type < 1 || type > 6 || ammo_count(map, ps, owned, 0) <= 0) continue;
        gun = owned;
        if (wid != starter_id) break;
      }
      if (!gun) return;
      unsigned char *copy = command_copies + id * 0x258;
      copy_bytes(copy, cmd, 0x258);
      copy_bytes(copy + 0x38, gun, 0x5e);
      gum_invocation_context_replace_nth_argument(ic, 1, copy);
    }
  `, {
    squad_config:slotConfig, settled_slots:settled, command_copies:commandCopies,
    starter_id:starterId, catalog_limit:catalogLimit, map_limit:weaponMapLimit,
    entity_table:entities, server_clients:serverClients, clock_ms:level.add(0x74),
    last_clock:lastClock, next_grant:nextGrant, grounded_since:groundedSince,
    reset_schedule:resetSchedule, grant_starter:grantStarter,
    weapon_map:at(0x3f97164), weapon_class:at(0x46c5720),
    ammo_count:at(0x45b9f58), copy_bytes:Process.getModuleByName('libc.so').getExportByName('memcpy')
  });
  Interceptor.attach(at(0x4070928), {onEnter: hooks.on_grant});
  Interceptor.attach(at(0x4070b64), {onEnter: hooks.on_command});
  return {
    native: {hooks, grantStarter, resetSchedule, commandCopies},
    reset(map, placements) {
      clear();
      slotConfig.writePointer(matchMaps.has(map) && placements.readU32() === 1 ? placements : NULL);
    }
  };
}
