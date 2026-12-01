function installLocalDeploymentView(base, map) {
  const localClients = base.add(0x5657898).readPointer();
  const entityTable = base.add(0x56579d0).readPointer();
  const anglesToAxis = new NativeFunction(base.add(0x48436ec), 'void', ['pointer', 'pointer']);
  const angles = Memory.alloc(12);
  const coordinateBits = new DataView(new ArrayBuffer(4));
  const entitySize = 0x6d8;
  const verdansk = map === 'mp_mgl_verdansk';
  const label = verdansk ? 'verdansk' : 'rebirth';
  const distance = verdansk ? 2200 : 1850;
  const elevation = verdansk ? 1350 : 980;
  const revealDuration = verdansk ? 1450 : 900;
  const revealDistance = verdansk ? 380 : 200;
  const revealElevation = verdansk ? 680 : 0;
  const revealYaw = verdansk ? 0 : 15;
  let aircraft = null;
  let detached = false;
  let reportedLink = null;
  let firstViewAt;
  let viewStartedAt;

  function scriptMover(entities, id) {
    if (id <= 0 || id >= 2047) return null;
    const entity = entities.add(id * entitySize);
    return entity.readU16() === id && entity.add(8).readU16() === 6 ? entity : null;
  }

  // The renderer stores each view-origin float with an address-dependent mask.
  function originMask(view, offset) {
    const key = view.add(0x68).readU32() ^ view.add(offset).toUInt32();
    return Math.imul(key, key + 2);
  }

  function detach() {
    if (detached) return;
    detached = true;
    listener.detach();
  }

  const listener = Interceptor.attach(base.add(0x43f6ed4), {
    onEnter(args) {
      if (detached || globalThis.lab310MatchMap !== map) return;
      const client = localClients.readPointer();
      if (!client.isNull() && args[0].equals(client)) this.client = client;
    },
    onLeave() {
      if (detached || !this.client) return;
      try {
        const ps = this.client.add(0x107a70);
        if (ps.add(0x10).readU32() !== 1) {
          if (aircraft !== null) detach();
          return;
        }
        // When a scripted camera exists, leave the deployment view to the game.
        if (ps.add(0x818).readU32() !== 1023 || ps.add(0x3aa).readU16() !== 2047) return;
        const entities = entityTable.readPointer();
        if (entities.isNull()) return;
        const link = ps.add(0x3d4).readU16();
        const anchor = scriptMover(entities, link);
        if (anchor === null) return;
        const anchorZ = anchor.add(0x150).readFloat();
        if (aircraft === null && anchorZ >= 7000) aircraft = link;
        if (aircraft === null) return;
        // Keep following the aircraft during the handoff to the origin marker.
        if (link !== aircraft && (anchorZ !== 0 ||
            anchor.add(0x148).readFloat() !== 0 || anchor.add(0x14c).readFloat() !== 0)) return;
        const moving = scriptMover(entities, aircraft);
        if (moving === null) return;
        const x = moving.add(0x148).readFloat();
        const y = moving.add(0x14c).readFloat();
        const z = moving.add(0x150).readFloat();
        const yaw = moving.add(0x158).readFloat();
        if (![x, y, z, yaw].every(Number.isFinite) || z < 7000) return;
        const now = Date.now();
        // Verdansk fades in near the handoff to the origin marker.
        const startReveal = !verdansk || link !== aircraft || now - (firstViewAt ?? now) >= 2000;
        const elapsed = viewStartedAt === undefined ? 0 : now - viewStartedAt;
        const progress = Math.max(0, Math.min(1, elapsed / revealDuration));
        const remaining = 1 - progress * progress * (3 - 2 * progress);
        const viewYaw = yaw + revealYaw * remaining;
        const viewDistance = distance - revealDistance * remaining;
        // Start behind the plane and rise into the wider flight view.
        const viewElevation = elevation - revealElevation * remaining;
        const heading = viewYaw * Math.PI / 180;
        const origin = [x - viewDistance * Math.cos(heading), y - viewDistance * Math.sin(heading), z + viewElevation];
        const view = this.client.add(0x115d10);
        const positions = origin.map((coordinate, axis) => {
          const offset = axis * 4;
          const field = view.add(offset);
          const mask = originMask(view, offset);
          coordinateBits.setUint32(0, (field.readU32() ^ mask) >>> 0, true);
          const previous = coordinateBits.getFloat32(0, true);
          coordinateBits.setFloat32(0, coordinate, true);
          const encoded = (coordinateBits.getUint32(0, true) ^ mask) >>> 0;
          return {field, previous, encoded};
        });
        if (!positions.every(({previous}) => Number.isFinite(previous) && Math.abs(previous) < 150000)) return;

        if (firstViewAt === undefined) firstViewAt = now;
        if (viewStartedAt === undefined && startReveal) viewStartedAt = now;
        angles.writeFloat(Math.atan2(viewElevation, viewDistance) * 180 / Math.PI);
        angles.add(4).writeFloat(viewYaw);
        angles.add(8).writeFloat(0);
        anglesToAxis(angles, view.add(0x0c));
        for (const {field, encoded} of positions) field.writeU32(encoded);
        if (reportedLink !== link) {
          reportedLink = link;
          log(`${label}-deployment-render-view`, {aircraft, link});
        }
      } catch (error) {
        detach();
        log(`${label}-deployment-view-error`, {error: String(error)});
      }
    }
  });
  return {detach};
}
