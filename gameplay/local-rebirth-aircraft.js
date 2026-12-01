function installLocalDeploymentAircraft(base, map) {
  const owners = base.add(0x56579d0).readPointer();
  const localClients = base.add(0x5657898).readPointer();
  const level = base.add(0x5657e08).readPointer();
  const utilsOwner = base.add(0x5658050).readPointer();
  const lookup = new NativeFunction(base.add(0xfd08f0), 'pointer', ['int', 'uint64', 'int']);
  const setModel = new NativeFunction(base.add(0x3fb2e58), 'void', ['pointer', 'pointer']);
  const verdansk = map === 'mp_mgl_verdansk';
  const label = verdansk ? 'verdansk' : 'rebirth';
  const maxFlightMs = verdansk ? 95000 : 35000;
  const model = verdansk ? {
    hash: uint64('0x24ff97d056097c19'),
    name: 'veh9_mil_air_cargo_plane_wm'
  } : {
    hash: uint64('0x5d7b61c224b8f6fe'),
    name: 'veh9_mil_air_heli_palfa_doors_open_vehphys_mp_exfil'
  };
  const modelName = Memory.allocUtf8String(model.name);
  const empty = Memory.allocUtf8String('');
  let binding;
  let detached = false;
  let cleanupTask;
  let hooksRemoved = false;
  let updateDObj;
  let utils;
  let handsHidden = false;
  const effectsMoved = new Set();

  function mover(entities, id) {
    if (id < 1 || id >= 2047) return null;
    const entity = entities.add(id * 0x6d8);
    return entity.readU16() === id && entity.add(8).readU16() === 6 ? entity : null;
  }

  function inDeployment(player, aircraft, entities) {
    if (player.add(0x10).readU32() !== 1 || player.add(0x50a8).readU8() !== 0 ||
        player.add(0x818).readU32() !== 1023 || player.add(0x3aa).readU16() !== 2047) return false;
    const link = player.add(0x3d4).readU16();
    if (link === aircraft) return true;
    const marker = mover(entities, link);
    return marker !== null && [0x148, 0x14c, 0x150].every(offset => marker.add(offset).readFloat() === 0);
  }

  const submitViewModel = base.add(0x4210e80);
  const originalSubmit = new NativeFunction(submitViewModel, 'void', ['int']);
  function hideHands(localClient) {
    if (localClient !== 0 || detached || !binding || globalThis.lab310MatchMap !== map) return false;
    const client = localClients.readPointer();
    const entities = owners.readPointer();
    return !client.isNull() && !entities.isNull() && inDeployment(client.add(0x107a70), binding.id, entities);
  }

  const draw = new NativeCallback(localClient => {
    let hide = false;
    try { hide = hideHands(localClient); } catch (_) {}
    if (localClient === 0 && handsHidden !== hide) {
      handsHidden = hide;
      log(`${label}-deployment-hand-visibility`, {hidden: hide, clock: level.add(0x74).readS32()});
    }
    if (!hide) originalSubmit(localClient);
  }, 'void', ['int']);

  Interceptor.replace(submitViewModel, draw);

  // These particle attachment routines return positions in world space. The
  // particle renderer also uses these positions for the animated hand trails.
  const attachmentHooks = [
    { entry: 0x257cbe4, caller: 0x12dd28c, batch: true },
    { entry: 0x255a4ec, batch: false }
  ].map(({ entry, caller, batch }) => Interceptor.attach(base.add(entry), {
    onEnter(args) {
      if (caller !== undefined && !this.returnAddress.equals(base.add(caller))) return;
      const handle = args[1].toUInt32();
      if (handle !== 0x800 && handle !== 0x801) return;
      try {
        if (!hideHands(args[0].toInt32())) return;
        const count = batch ? args[2].toInt32() : 1;
        const positions = batch ? args[5] : args[3];
        if (count < 1 || count > 256 || positions.isNull()) return;
        this.positions = positions;
        this.count = count;
      } catch (_) {}
    },
    onLeave(result) {
      if (detached || !this.positions || (!batch && result.toUInt32() !== 1)) return;
      try {
        for (let i = 0; i < this.count; i++) {
          const height = this.positions.add(i * 12 + 8);
          const value = height.readFloat();
          if (Number.isFinite(value) && Math.abs(value) < 100000) {
            height.writeFloat(value + 32768);
          }
        }
        if (!effectsMoved.has(entry)) {
          effectsMoved.add(entry);
          log(`${label}-deployment-particle-position`, { batch, clock: level.add(0x74).readS32() });
        }
      } catch (_) {}
    }
  }));

  function clearModel(entities, clock, reason) {
    if (binding && mover(entities, binding.id)?.equals(binding.entity) &&
        binding.entity.add(0x498).readU16() === binding.index) {
      setModel(binding.entity, empty);
      updateDObj(utils, binding.entity, 1);
      log(`${label}-outro-aircraft-cleared`, {
        id: binding.id, clock, reason, modelIndex: binding.entity.add(0x498).readU16()
      });
    }
    binding = null;
  }

  function detach() {
    if (hooksRemoved) return;
    detached = true;
    if (cleanupTask !== undefined) {
      clearImmediate(cleanupTask);
      cleanupTask = undefined;
    }
    listener.detach();
    for (const hook of attachmentHooks) hook.detach();
    Interceptor.revert(submitViewModel);
    hooksRemoved = true;
    const clock = level.add(0x74).readS32();
    if (handsHidden) {
      handsHidden = false;
      log(`${label}-deployment-hand-visibility`, {hidden: false, clock});
    }
    log(`${label}-deployment-hooks-detached`, {clock});
  }

  function detachAfterClientThink() {
    detached = true;
    cleanupTask = setImmediate(() => {
      cleanupTask = undefined;
      detach();
    });
  }

  const listener = Interceptor.attach(base.add(0x4070b64), {
    onEnter(args) {
      if (detached || globalThis.lab310MatchMap !== map || args[0].readU16() !== 0) return;
      const player = args[0].add(0x168).readPointer();
      const entities = owners.readPointer();
      if (player.isNull() || entities.isNull()) return;
      const clock = level.add(0x74).readS32();
      try {
        const link = player.add(0x3d4).readU16();
        const phase = player.add(0x10).readU32();
        const anchor = mover(entities, link);
        const beforeJump = phase === 1 && player.add(0x50a8).readU8() === 0 &&
          player.add(0x818).readU32() === 1023 && player.add(0x3aa).readU16() === 2047;
        if (binding) {
          if (!inDeployment(player, binding.id, entities) ||
              clock > binding.clock + maxFlightMs || clock < binding.clock) {
            clearModel(entities, clock, 'deployment ended');
            detachAfterClientThink();
          }
          return;
        }
        if (!beforeJump || !anchor || anchor.add(0x150).readFloat() < 7000) return;
        const currentModel = anchor.add(0x498).readU16();
        if (currentModel !== 0) {
          log(`${label}-outro-aircraft-stock-model`, {link, currentModel, clock});
          detachAfterClientThink();
          return;
        }
        const asset = lookup(9, model.hash, 0);
        if (asset.isNull() || asset.add(8).readPointer().readCString() !== model.name) {
          log(`${label}-outro-aircraft-model-unavailable`, {clock, model: model.name});
          detachAfterClientThink();
          return;
        }
        utils = utilsOwner.readPointer();
        if (utils.isNull()) throw new Error('Game model utilities unavailable');
        const update = utils.readPointer().add(0xc0).readPointer();
        if (!Process.findModuleByAddress(update)?.base.equals(base)) {
          throw new Error('Unexpected model update routine');
        }
        updateDObj = new NativeFunction(update, 'void', ['pointer', 'pointer', 'int']);
        setModel(anchor, modelName);
        const index = anchor.add(0x498).readU16();
        if (!index) throw new Error('Could not assign the aircraft model');
        binding = {id: link, entity: anchor, index, clock};
        updateDObj(utils, anchor, 1);
        log(`${label}-outro-aircraft-bound`, {clock, link, index, model: model.name});
      } catch (error) {
        if (binding) {
          try { clearModel(entities, clock, 'model update failed'); } catch (_) {}
        }
        log(`${label}-outro-aircraft-binding-error`, {error: String(error)});
        detachAfterClientThink();
      }
    }
  });
  return {detach};
}
